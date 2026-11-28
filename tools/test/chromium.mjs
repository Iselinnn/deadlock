// Настоящий Chromium для проверки страниц движка и памяти: запуск без окна и управление
// по протоколу DevTools (WebSocket из Node 22, без зависимостей).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Путь к браузеру из переменной EFIR_BROWSER. Без неё проверки в браузере пропускаются. */
export function browserPath() {
  const p = process.env.EFIR_BROWSER || '';
  return p && fs.existsSync(p) && typeof WebSocket !== 'undefined' ? p : '';
}

/** Команда в том виде, в каком её шлёт мод: "#<номер>.<base64url JSON>". */
export function hash(seq, o) {
  return `#${seq}.${Buffer.from(JSON.stringify(o), 'utf8').toString('base64url')}`;
}

/** Тихий тон 440 Гц в WAV: «радиостанция» для проверок. */
export function wav(seconds) {
  const rate = 8000;
  const n = rate * seconds;
  const b = Buffer.alloc(44 + n);
  b.write('RIFF', 0, 'ascii');
  b.writeUInt32LE(36 + n, 4);
  b.write('WAVEfmt ', 8, 'ascii');
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24);
  b.writeUInt32LE(rate, 28);
  b.writeUInt16LE(1, 32);
  b.writeUInt16LE(8, 34);
  b.write('data', 36, 'ascii');
  b.writeUInt32LE(n, 40);
  for (let i = 0; i < n; i++) b[44 + i] = 128 + Math.round(20 * Math.sin((i * 2 * Math.PI * 440) / rate));
  return b;
}

/** Локальный сайт: { '/путь': Buffer | () => Buffer | null }. Ответа нет — 404. */
export function serve(pages) {
  const server = http.createServer((req, res) => {
    const name = new URL(req.url, 'http://x').pathname;
    let body = pages[name];
    if (typeof body === 'function') body = body();
    if (!body) {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('нет');
      return;
    }
    res.writeHead(200, {
      'Content-Type': name.endsWith('.wav') ? 'audio/wav' : 'text/html; charset=utf-8',
      'Content-Length': body.length,
      'Cache-Control': 'no-store',
    });
    res.end(body);
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

/**
 * Запускает браузер с заданным правилом автозапуска звука (--autoplay-policy) и окном размером
 * с полосу движка в окне радио. Возвращает управление одной вкладкой.
 */
export async function launch(policy, { width = 1072, height = 64 } = {}) {
  const exe = browserPath();
  if (!exe) throw new Error('не задан EFIR_BROWSER');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'efir-chromium-'));
  const errors = [];
  const child = spawn(exe, [
    '--headless=new', '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage', '--mute-audio',
    '--no-first-run', '--no-default-browser-check', `--autoplay-policy=${policy}`,
    '--remote-debugging-port=0', `--user-data-dir=${dir}`, 'about:blank',
  ], { stdio: ['ignore', 'ignore', 'pipe'] });
  child.stderr.on('data', (d) => {
    errors.push(String(d));
    if (errors.length > 20) errors.shift();
  });
  let exited = false;
  child.on('exit', () => { exited = true; });
  const stop = async () => {
    if (!exited) child.kill('SIGKILL');
    for (let i = 0; i < 60 && !exited; i++) await sleep(50);
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
  };

  // Порт отладки браузер пишет в файл в папке своего профиля.
  let port = 0;
  for (let i = 0; i < 200 && !port && !exited; i++) {
    await sleep(100);
    try {
      port = parseInt(fs.readFileSync(path.join(dir, 'DevToolsActivePort'), 'utf8').split('\n')[0], 10) || 0;
    } catch {}
  }
  if (!port) {
    await stop();
    throw new Error(`Chromium не запустился: ${errors.join('').slice(-600)}`);
  }

  let ws;
  try {
    const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    const target = targets.find((x) => x.type === 'page');
    if (!target) throw new Error('у браузера нет вкладки');
    ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      ws.onopen = resolve;
      ws.onerror = () => reject(new Error('нет связи с браузером'));
    });
  } catch (e) {
    await stop();
    throw e;
  }

  let id = 0;
  const waiting = new Map();
  ws.onmessage = (ev) => {
    const m = JSON.parse(String(ev.data));
    const w = m.id ? waiting.get(m.id) : null;
    if (!w) return;
    waiting.delete(m.id);
    if (m.error) w.reject(new Error(m.error.message)); else w.resolve(m.result);
  };
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    waiting.set(++id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });

  const b = {
    send,
    /** Выполняет выражение на странице. Права на звук это не даёт (не считается действием игрока). */
    async run(expression) {
      const r = await send('Runtime.evaluate', { expression, returnByValue: true });
      if (r.exceptionDetails) throw new Error(`ошибка на странице: ${r.exceptionDetails.text}`);
      return r.result.value;
    },
    /** Переход по адресу: так же делает SetURL в игре. Смена одного хеша страницу не перезагружает. */
    async goto(url) {
      const r = await send('Page.navigate', { url });
      if (r.errorText) throw new Error(`страница не открылась: ${r.errorText}`);
    },
    async title() {
      try { return String(await b.run('document.title')); } catch { return ''; }
    },
    /** Заголовок вкладки, как его видит сам браузер: его же получает игра в событии HTMLTitle. */
    async tabTitle() {
      try { return String((await send('Target.getTargetInfo')).targetInfo.title); } catch { return ''; }
    },
    /** Состояние из заголовка страницы движка: то, что получает мод в игре. */
    async state() {
      const t = await b.title();
      if (t.indexOf('EFIR{') !== 0) return null;
      try { return JSON.parse(t.slice(4)); } catch { return null; }
    },
    async until(what, pred, ms = 15000) {
      const end = Date.now() + ms;
      for (;;) {
        const s = await b.state();
        if (s && pred(s)) return s;
        if (Date.now() > end) throw new Error(`не дождались: ${what}; последнее состояние: ${JSON.stringify(s)}`);
        await sleep(50);
      }
    },
    /** Настоящий клик мышью: такой браузер считает действием игрока. */
    async click(x, y) {
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
      await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
      await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
    },
    async shot(file) {
      const r = await send('Page.captureScreenshot', { format: 'png' });
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, Buffer.from(r.data, 'base64'));
    },
    async close() {
      try { ws.close(); } catch {}
      await stop();
    },
  };
  return b;
}
