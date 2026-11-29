// Страницы движка и памяти в настоящем Chromium. Нужен путь к браузеру:
//   EFIR_BROWSER=/путь/к/chrome npm test
// Без него эти проверки пропускаются. Chromium в игре свой (встроенный в Steam), так что
// это проверка логики страниц, а не самой игры.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { buildFiles, ROOT } from '../build.mjs';
import { browserPath, hash, launch, serve, sleep, wav } from './chromium.mjs';

const skip = browserPath() ? false : 'не задан EFIR_BROWSER';
const SHOTS = process.env.EFIR_SHOTS || '';
const IDLE = { k: '', u: [], v: 0.5, m: false, p: false };

function silentTsSegment() {
  const frame = Buffer.from('fff1508001bffc211004608c1c', 'hex');
  const frames = Buffer.concat(Array.from({ length: 86 }, () => frame));
  const pes = Buffer.concat([Buffer.from('000001c000008080052100010001', 'hex'), frames]);
  const pkts = [];
  let cc = 0;
  for (let off = 0; off < pes.length; ) {
    const pkt = Buffer.alloc(188, 0xff);
    pkt[0] = 0x47;
    pkt[1] = off === 0 ? 0x41 : 0x01;
    pkt[2] = 0x00;
    const rem = pes.length - off;
    if (rem >= 184) {
      pkt[3] = 0x10 | (cc++ & 0x0f);
      pes.copy(pkt, 4, off, off + 184);
      off += 184;
    } else {
      const pad = 184 - rem;
      pkt[3] = 0x30 | (cc++ & 0x0f);
      pkt[4] = pad - 1;
      if (pad > 1) pkt[5] = 0x00;
      pes.copy(pkt, 4 + pad, off, pes.length);
      off = pes.length;
    }
    pkts.push(pkt);
  }
  return Buffer.concat(pkts);
}

async function site() {
  const built = buildFiles();
  const late = { on: false };
  const tone = wav(60);
  const shortTone = wav(1);
  const playlist = Buffer.from(JSON.stringify({
    station: 'Test CP2077',
    tracks: [
      { artist: 'Samurai', name: 'Chippin In', file: 'a.wav' },
      { artist: 'IBDY', name: 'Likewise', file: 'b.wav' },
    ],
  }), 'utf8');
  const server = await serve({
    '/engine.html': Buffer.from(built.engine, 'utf8'),
    '/store.html': fs.readFileSync(path.join(ROOT, 'docs', 'store.html')),
    '/stream.wav': tone,
    '/late.wav': () => (late.on ? tone : null),
    '/playlists/test.json': playlist,
    '/mp3/a.wav': shortTone,
    '/mp3/b.wav': shortTone,
    '/hls/master.m3u8': Buffer.from('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=128000,CODECS="mp4a.40.2"\n128k.m3u8\n'),
    '/hls/128k.m3u8': Buffer.from('#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:2\n#EXTINF:2.0,\nseg0.ts\n#EXT-X-ENDLIST\n'),
    '/hls/seg0.ts': silentTsSegment(),
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  return {
    built, late, server, base,
    page: `${base}/engine.html?v=test`,
    store: `${base}/store.html?v=test`,
    stream: [{ u: `${base}/stream.wav`, c: '' }],
    playlist: [{ u: `${base}/playlists/test.json`, c: 'l' }],
    hls: [{ u: `${base}/hls/master.m3u8`, c: 'h' }],
  };
}

test('страница движка в Chromium: команды в хеше, звук только после клика', { skip }, async (t) => {
  const s = await site();
  const b = await launch('document-user-activation-required');
  t.after(async () => {
    await b.close();
    s.server.close();
  });
  const pv = /var PAGE = '([^']+)'/.exec(s.built.engine)[1];
  const audio = (expr) => b.run(`document.getElementById('a').${expr}`);

  // Первая команда приезжает в адресе при загрузке
  await b.goto(s.page + hash(1, IDLE));
  let st = await b.until('первый ответ страницы', (x) => x.a === 1);
  assert.equal(st.q, 'h');
  assert.equal(st.s, 'idle');
  assert.equal(st.pv, pv);
  assert.equal(st.cl, 0);
  assert.ok(st.c.length > 0, `страница не назвала форматы: ${JSON.stringify(st)}`);
  const boot = st.b;

  // Проба автозапуска: без клика нельзя, страница показывает кнопку на всю полосу
  st = await b.until('результат пробы автозапуска', (x) => x.g !== 2);
  assert.equal(st.g, 1);
  assert.equal(await b.run('document.body.className'), 'ask');
  if (SHOTS) await b.shot(path.join(SHOTS, 'engine-ask.png'));

  // Команда сменой хеша: страница не перезагружается, станцию без клика включить нельзя
  await b.goto(s.page + hash(2, { k: 'st:1:1', u: s.stream, v: 0.5, m: false, p: true }));
  st = await b.until('команда 2 принята', (x) => x.a === 2);
  assert.equal(st.b, boot, 'страница перезагрузилась от смены хеша');
  assert.ok(st.q === 'c' || st.q === 'p', `команда пришла путём ${st.q}`);
  st = await b.until('страница просит клик', (x) => x.s === 'locked');
  assert.equal(st.g, 1);
  assert.equal(st.e, 'autoplay');
  assert.equal(st.cl, 0);
  assert.equal(await audio('paused'), true);

  // Настоящий клик по полосе: станция включается, кнопка пропадает
  await b.click(300, 30);
  st = await b.until('звук после клика', (x) => x.s === 'playing');
  assert.equal(st.g, 0);
  assert.equal(st.cl, 1);
  assert.equal(st.k, 'st:1:1');
  assert.equal(st.b, boot);
  assert.equal(await b.run('document.body.className'), '');
  const t1 = await audio('currentTime');
  await sleep(600);
  assert.ok((await audio('currentTime')) > t1, 'звук не идёт');
  if (SHOTS) await b.shot(path.join(SHOTS, 'engine-playing.png'));

  // Паузу поставили извне (так делает фоновый режим браузера Steam): страница продолжает сама
  await audio('pause()');
  await sleep(700);
  assert.equal(await audio('paused'), false);
  st = await b.state();
  assert.match(st.d, /пауз1/);

  // Громкость и «без звука» меняются без перезапуска потока
  await b.goto(s.page + hash(3, { k: 'st:1:1', u: s.stream, v: 0.3, m: true, p: true }));
  st = await b.until('команда 3 принята', (x) => x.a === 3);
  assert.equal(st.s, 'playing');
  await sleep(700);
  assert.ok(Math.abs((await audio('volume')) - 0.09) < 0.005, `громкость ${await audio('volume')}`);
  assert.equal(await audio('muted'), true);

  // Команда со старым номером не применяется
  await b.goto(s.page + hash(2, IDLE));
  await sleep(600);
  st = await b.state();
  assert.equal(st.a, 3);
  assert.equal(st.s, 'playing');

  // Стоп
  await b.goto(s.page + hash(4, IDLE));
  st = await b.until('стоп', (x) => x.a === 4 && x.s === 'idle');
  assert.equal(await audio('paused'), true);

  // Право на звук после клика остаётся: следующая станция включается сама
  await b.goto(s.page + hash(5, { k: 'st:2:2', u: s.stream, v: 0.5, m: false, p: true }));
  st = await b.until('вторая станция без клика', (x) => x.a === 5 && x.s === 'playing');
  assert.equal(st.g, 0);
  assert.equal(st.b, boot);

  // Поток не открылся: страница ждёт и пробует снова, а клик по полосе запускает попытку сразу
  await b.goto(s.page + hash(6, { k: 'st:3:3', u: [{ u: `${s.base}/late.wav`, c: '' }], v: 0.5, m: false, p: true }));
  st = await b.until('повтор после сбоя потока', (x) => x.a === 6 && x.s === 'retry');
  assert.ok(st.w >= 3, `до повтора осталось ${st.w} с`);
  const clicks = st.cl;
  s.late.on = true;
  await b.click(300, 30);
  st = await b.until('клик по полосе включает станцию', (x) => x.s === 'playing', 3000);
  assert.equal(st.cl, clicks + 1);
  assert.equal(st.k, 'st:3:3');
});

test('страница движка в Chromium: звук без клика, если браузер разрешает', { skip }, async (t) => {
  const s = await site();
  const http = await import('node:http');
  const noCorsSrv = http.createServer((req, res) => {
    const body = wav(30);
    res.writeHead(200, { 'Content-Type': 'audio/wav', 'Content-Length': body.length, 'Cache-Control': 'no-store' });
    res.end(body);
  });
  await new Promise((r) => noCorsSrv.listen(0, '127.0.0.1', r));
  const noCorsUrl = `http://127.0.0.1:${noCorsSrv.address().port}/nocors.wav`;
  const b = await launch('no-user-gesture-required');
  t.after(async () => {
    await b.close();
    s.server.close();
    noCorsSrv.close();
  });

  // Станция прямо в адресе при загрузке: так мод продолжает радио после смены карты
  await b.goto(s.page + hash(1, { k: 'st:1:1', u: s.stream, v: 0.5, m: false, p: true }));
  const st = await b.until('станция из адреса при загрузке', (x) => x.s === 'playing');
  assert.equal(st.a, 1);
  assert.equal(st.q, 'h');
  assert.equal(st.g, 0);
  assert.equal(st.cl, 0);
  assert.equal(await b.run('document.body.className'), '');

  // Команда в параметре c= тоже принимается при загрузке
  await b.goto(`${s.base}/engine.html?v=test&c=${hash(7, IDLE).slice(1)}`);
  const st2 = await b.until('команда из параметра c=', (x) => x.a === 7);
  assert.equal(st2.q, 'q');
  assert.equal(st2.s, 'idle');
  assert.notEqual(st2.b, st.b);

  // Плейлист треков (Cyberpunk 2077): играет трек, показывает название и переходит к следующему
  await b.goto(s.page + hash(8, { k: 'pl:1:1', u: s.playlist, v: 0.5, m: false, p: true }));
  const pl1 = await b.until('первый трек плейлиста', (x) => x.a === 8 && x.s === 'playing' && x.t);
  assert.ok(pl1.t === 'Samurai - Chippin In' || pl1.t === 'IBDY - Likewise', pl1.t);
  const pl2 = await b.until('переход ко второму треку плейлиста', (x) => x.s === 'playing' && x.t && x.t !== pl1.t, 6000);
  assert.ok(pl2.t === 'Samurai - Chippin In' || pl2.t === 'IBDY - Likewise', pl2.t);

  // HLS через MediaSource (GTA VI): разбирает MPEG-TS/AAC и воспроизводит звук
  await b.goto(s.page + hash(9, { k: 'hls:1:1', u: s.hls, v: 0.5, m: false, p: true }));
  const h1 = await b.until('HLS играет', (x) => x.a === 9 && x.s === 'playing', 8000);
  assert.ok(h1.c.includes('h'), `в caps нет h: ${h1.c}`);
  const ht1 = await b.run("document.getElementById('a').currentTime");
  await sleep(900);
  const ht2 = await b.run("document.getElementById('a').currentTime");
  assert.ok(ht2 > ht1, `HLS звук не идёт: ${ht1} -> ${ht2}`);

  // Переключение языка на странице движка обновляет подсказку без перезагрузки страницы
  await b.goto(s.page + hash(10, { k: 'hls:1:1', u: s.hls, v: 0.5, m: false, p: true, lg: 'en' }));
  const lgEn = await b.until('язык en на движке', (x) => x.a === 10);
  assert.equal(lgEn.b, h1.b);
  assert.ok((await b.run("document.getElementById('b').textContent")).includes('ENABLE AUDIO'));
  assert.ok((await b.run("document.getElementById('h').textContent")).includes('No sound?'));

  // Эквалайзер Web Audio (EQify): работает поверх HLS (blob) и прямых потоков
  const eqCfg = { on: true, p: 4, b: [10, 12, 8, 4, 0, 0, 0, 0, 2, 2, 2] };
  await b.goto(s.page + hash(11, { k: 'hls:1:1', u: s.hls, v: 0.5, m: false, p: true, eq: eqCfg }));
  const eqHls = await b.until('EQ на HLS', (x) => x.a === 11 && x.s === 'playing' && x.eq === 'on', 8000);
  assert.equal(eqHls.eq, 'on');
  const eqT1 = await b.run("document.getElementById('aeq').currentTime");
  await sleep(600);
  const eqT2 = await b.run("document.getElementById('aeq').currentTime");
  assert.ok(eqT2 > eqT1, `EQ звук на aeq не идёт: ${eqT1} -> ${eqT2}`);

  // Поток без CORS при включённом EQ автоматически откатывается на обычный <audio id="a">
  await b.goto(s.page + hash(12, { k: 'nc:1:1', u: [{ u: noCorsUrl, c: '' }], v: 0.5, m: false, p: true, eq: eqCfg }));
  const nc = await b.until('откат без CORS', (x) => x.a === 12 && x.s === 'playing', 8000);
  assert.equal(nc.eq, 'nocors');
  const ncPaused = await b.run("document.getElementById('a').paused");
  assert.equal(ncPaused, false);
});

/** Собирает сообщения страницы памяти из заголовков так же, как это делает efir.js. */
function storeMessages(titles) {
  const out = [];
  const parts = {};
  const done = {};
  for (const title of titles) {
    if (title.indexOf('EFIRS') === 0) {
      out.push(JSON.parse(title.substring(5)));
      continue;
    }
    const m = /^EFIRC(\d+):(\d+):(\d+):([\s\S]*)$/.exec(title);
    if (!m || done[m[1]]) continue;
    const total = parseInt(m[3], 10);
    const slot = parts[m[1]] || (parts[m[1]] = { got: 0, a: [] });
    if (slot.a[m[2]] === undefined) slot.got++;
    slot.a[m[2]] = m[4];
    if (slot.got === total) {
      done[m[1]] = 1;
      out.push(JSON.parse(slot.a.join('')));
    }
  }
  return out;
}

test('страница памяти в Chromium: сохранить, прочитать, длинные данные по частям', { skip }, async (t) => {
  const s = await site();
  const b = await launch('no-user-gesture-required');
  const titles = [];
  let watching = true;
  // Игра узнаёт о каждой смене заголовка; здесь заголовок опрашивается чаще, чем страница его меняет
  const watcher = (async () => {
    let prev = null;
    while (watching) {
      const now = await b.title();
      if (now !== prev) {
        prev = now;
        titles.push(now);
      }
      await sleep(25);
    }
  })();
  t.after(async () => {
    watching = false;
    await watcher;
    await b.close();
    s.server.close();
  });
  const reply = async (what, pred, ms = 15000) => {
    const end = Date.now() + ms;
    for (;;) {
      const hit = storeMessages(titles).find(pred);
      if (hit) return hit;
      if (Date.now() > end) throw new Error(`не дождались: ${what}; заголовки: ${JSON.stringify(titles.slice(-4)).slice(0, 400)}`);
      await sleep(50);
    }
  };

  // При загрузке страница сама отдаёт то, что хранит: пока пусто
  await b.goto(s.store);
  let msg = await reply('данные при загрузке', (x) => x.t === 'data');
  assert.equal(msg.v, null);
  assert.equal(msg.a, 0);
  assert.ok(msg.n > 0);

  // Сохранить и прочитать
  const small = { v: 1, vol: 30, muted: false, last: 'dfm', fav: ['dfm', 'Радио №1'], rec: [], cat: 'all', auto: true, ts: 7 };
  await b.goto(s.store + hash(1, { t: 'set', d: small }));
  msg = await reply('сохранение подтверждено', (x) => x.t === 'saved' && x.a === 1);
  await b.goto(s.store + hash(2, { t: 'get' }));
  msg = await reply('данные по запросу', (x) => x.t === 'data' && x.a === 2);
  assert.deepEqual(JSON.parse(msg.v), small);

  // Много избранного: ответ длиннее одного заголовка и приходит частями
  const big = { ...small, fav: Array.from({ length: 400 }, (_, i) => `станция-${i}-${'x'.repeat(i % 7)}`) };
  await b.goto(s.store + hash(3, { t: 'set', d: big }));
  await reply('большое сохранение подтверждено', (x) => x.t === 'saved' && x.a === 3);
  await b.goto(s.store + hash(4, { t: 'get' }));
  msg = await reply('большие данные по запросу', (x) => x.t === 'data' && x.a === 4);
  assert.deepEqual(JSON.parse(msg.v), big);
  assert.ok(titles.some((x) => x.indexOf('EFIRC') === 0), 'длинный ответ должен прийти частями');
  assert.ok(titles.every((x) => x.length <= 4096), 'заголовок длиннее, чем принимает Chromium');

  // Непонятная команда: страница отвечает ошибкой, а не молчит
  await b.goto(`${s.store}#5.AAAA`);
  msg = await reply('ответ на непонятную команду', (x) => x.t === 'err' && x.a === 5);

  // После перезагрузки страницы данные на месте, а номера сообщений не повторяют прежние
  const seen = new Set(storeMessages(titles).map((x) => x.n));
  const count = storeMessages(titles).length;
  await b.goto(`${s.base}/store.html?v=test2`);
  const end = Date.now() + 15000;
  let fresh = null;
  while (!fresh) {
    fresh = storeMessages(titles).slice(count).find((x) => x.t === 'data');
    assert.ok(Date.now() < end, 'страница не отдала данные после перезагрузки');
    if (!fresh) await sleep(50);
  }
  assert.deepEqual(JSON.parse(fresh.v), big);
  assert.equal(fresh.a, 0);
  assert.ok(!seen.has(fresh.n), 'номер сообщения повторился после перезагрузки');
});
