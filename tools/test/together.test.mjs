// Мод и его страницы вместе: efir.js работает в мини-Panorama, страницы движка и памяти в настоящем
// Chromium. Адреса, которые мод отдаёт в SetURL, открываются в браузере, а заголовки вкладок
// возвращаются моду событием HTMLTitle. Нужен EFIR_BROWSER, как и для browser.test.mjs.
//   EFIR_LIVE=1 добавляет проверку выложенных страниц (GitHub Pages) на настоящей станции.
// Игру это не заменяет: её Panorama и встроенный в Steam Chromium здесь не участвуют.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { buildFiles, ROOT } from '../build.mjs';
import { makePanorama } from './panorama-mock.mjs';
import { browserPath, launch, serve, sleep, wav } from './chromium.mjs';

const skip = browserPath() ? false : 'не задан EFIR_BROWSER';
const skipLive = skip || (process.env.EFIR_LIVE ? false : 'не задан EFIR_LIVE');
const SITE = 'https://iselinnn.github.io/deadlock/';
const BAD_LOG = /ошибка|не создан|не удался|не прочитан/;

function startMod(built) {
  const P = makePanorama();
  const ctx = vm.createContext({ $: P.$, Date: P.Date });
  vm.runInContext(built.script, ctx, { filename: 'efir.js' });
  assert.ok(ctx.__efir, 'скрипт не выставил __efir');
  return { P, api: ctx.__efir };
}

/** Что мод сам пишет о своём состоянии: попадает в текст ошибки, если проверка чего-то не дождалась. */
function about(api) {
  const ui = api.ui();
  const s = api.store;
  return `${ui.diag ? ui.diag.text : 'окно не создано'} | память: готова ${s.ready}, команд ${s.seq}, принято ${s.acked}, сбой "${s.err}"`;
}

/**
 * Связывает мод со страницами: links = [{ id панели, b вкладка, map(адрес) }]. Часы мини-Panorama
 * идут вместе с настоящими. Новая панель в игре это новый браузер, поэтому перед первым адресом
 * новой панели вкладка уходит на about:blank. Событие заголовка, как в игре, приходит дважды.
 */
function bridge(P, api, links) {
  let on = true;
  let failure = null;
  const state = links.map(() => ({ panel: null, done: 0, prev: null }));
  const loop = (async () => {
    let at = Date.now();
    while (on) {
      const now = Date.now();
      P.advance((now - at) / 1000);
      at = now;
      for (let i = 0; i < links.length; i++) {
        const { id, b, map } = links[i];
        const s = state[i];
        const panel = P.hud.FindChildTraverse(id);
        if (panel !== s.panel) {
          s.panel = panel;
          s.done = 0;
          s.prev = null;
          if (panel) await b.goto('about:blank');
        }
        if (!panel) continue;
        while (s.done < panel.urls.length) await b.goto(map(panel.urls[s.done++]));
        if (!s.done) continue;
        const title = await b.tabTitle();
        if (title !== s.prev) {
          s.prev = title;
          P.title(panel, title);
          P.title(panel, title);
        }
      }
      await sleep(25);
    }
  })().catch((e) => { failure = e; });
  return {
    /** Ждёт, пока условие не станет истинным. Условие может быть асинхронным (вопрос к странице). */
    async wait(what, pred, ms = 15000) {
      const end = Date.now() + ms;
      for (;;) {
        if (failure) throw failure;
        const v = await pred();
        if (v) return v;
        if (Date.now() > end) throw new Error(`не дождались: ${what}; ${about(api)}`);
        await sleep(40);
      }
    },
    async stop() {
      on = false;
      await loop;
    },
  };
}

test('мод и страницы вместе: клик включает звук, настройки переживают перезапуск', { skip }, async (t) => {
  const built = buildFiles();
  const server = await serve({
    '/engine.html': Buffer.from(built.engine, 'utf8'),
    '/store.html': fs.readFileSync(path.join(ROOT, 'docs', 'store.html')),
    '/stream.wav': wav(60),
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const map = (u) => {
    assert.ok(u.startsWith(SITE), `мод открыл адрес вне своего сайта: ${u.slice(0, 80)}`);
    return `${base}/${u.slice(SITE.length)}`;
  };
  const eb = await launch('document-user-activation-required');
  const sb = await launch('no-user-gesture-required');
  const links = [{ id: 'EfirEngine', b: eb, map }, { id: 'EfirStore', b: sb, map }];
  let m = startMod(built);
  let link = bridge(m.P, m.api, links);
  t.after(async () => {
    await link.stop();
    await eb.close();
    await sb.close();
    server.close();
  });
  const pv = /var PAGE = '([^']+)'/.exec(built.engine)[1];
  const audio = (expr) => eb.run(`document.getElementById('a').${expr}`);
  const { api, P } = m;
  const eng = api.engine;

  // Страница памяти отвечает сама, как только загрузилась
  await link.wait('страница памяти ответила', () => api.store.ready);

  // Игрок открывает меню по Esc и жмёт DL Radio: мод создаёт панель движка и грузит страницу
  const btn = await link.wait('кнопка DL Radio', () => P.row.FindChild('EfirEscBtn'));
  P.esc.AddClass('ShowEscapeMenu');
  btn.fire('onactivate');
  assert.equal(api.isOpen(), true);
  await link.wait('страница движка ответила и проверила автозапуск', () => eng.ready && eng.gate !== 2);
  assert.equal(eng.pv, pv);
  assert.equal(eng.gate, 1, 'этот браузер запущен с запретом звука без клика');
  assert.equal(eng.http, true);
  assert.ok(eng.caps, 'страница не назвала форматы');
  assert.ok(api.ui().win.BHasClass('EfirAsk'), 'окно не просит кликнуть по полосе');

  // Станция с потоком на локальном сервере: без клика страница её не включает
  const st = api.stations[0];
  st.streams = [{ u: `${base}/stream.wav`, c: '' }];
  api.play(st.id);
  await link.wait('мод узнал, что нужен клик', () => eng.st === 'locked' && eng.acked >= eng.seq);
  assert.match(api.statusText(), /зелёную полосу/);
  assert.equal(await audio('paused'), true);

  // Клик по полосе: звук пошёл, окно больше не просит клик
  await eb.click(300, 30);
  await link.wait('станция играет', () => eng.st === 'playing' && eng.gate === 0 && eng.k === api.desired().k);
  assert.equal(eng.clicks, 1);
  assert.equal(api.statusText(), 'В эфире');
  assert.ok(!api.ui().win.BHasClass('EfirAsk'));
  const t1 = await audio('currentTime');
  await sleep(600);
  assert.ok((await audio('currentTime')) > t1, 'звук не идёт');

  // Громкость из окна доходит до тега audio
  api.setVol(30);
  await link.wait('громкость дошла до страницы', async () => Math.abs((await audio('volume')) - 0.09) < 0.005);

  // Избранное: много станций, чтобы ответ страницы памяти не влез в один заголовок
  const favs = Array.from(api.stations).slice(0, 300).map((x) => x.id);
  for (const id of favs) api.toggleFav(id);
  const fav = Array.from(api.state.fav);
  assert.equal(fav.length, 300);
  await link.wait('настройки сохранены', () => {
    const s = api.store;
    return s.sentJson && JSON.parse(s.sentJson).fav.length === 300 && s.acked >= s.seq;
  }, 20000);
  const saved = JSON.parse(await sb.run("localStorage.getItem('efir.v1')"));
  assert.equal(saved.vol, 30);
  assert.equal(saved.last, st.id);
  assert.deepEqual(saved.fav, fav);

  // Окно закрыли: мод движок не трогает, станция играет дальше
  api.close();
  assert.equal(api.isOpen(), false);
  const t2 = await audio('currentTime');
  await sleep(1200);
  assert.ok((await audio('currentTime')) > t2, 'после закрытия окна звук остановился');
  assert.equal(eng.st, 'playing');

  // Стоп
  api.stop();
  await link.wait('стоп дошёл до страницы', () => eng.st === 'idle' && eng.acked >= eng.seq);
  assert.equal(await audio('paused'), true);
  await link.wait('последнее сохранение подтверждено', () => api.store.acked >= api.store.seq);

  // За весь сценарий страница загрузилась один раз, ни одну команду не пришлось повторять
  assert.equal(eng.loads, 1);
  assert.equal(eng.boots, 1);
  assert.deepEqual(Array.from(eng.log), []);
  assert.ok(!P.log.some((x) => BAD_LOG.test(x)), `в журнале мода ошибка: ${P.log.join(' | ')}`);

  // Игру перезапустили: новый мод, новые панели, а страница памяти та же и отдаёт настройки частями
  await link.stop();
  m = startMod(built);
  link = bridge(m.P, m.api, links);
  await link.wait('настройки вернулись после перезапуска', () => m.api.store.ready);
  assert.ok(Object.keys(m.api.store.done).length > 0, 'ответ страницы памяти должен был прийти частями');
  assert.equal(m.api.state.vol, 30);
  assert.equal(m.api.state.last, st.id);
  assert.deepEqual(Array.from(m.api.state.fav), fav);
  assert.equal(m.api.state.on, false);
});

// EFIR_LIVE=local берёт страницы из исходников (с локального сервера), а станцию всё равно настоящую:
// так страницу можно проверить на живом потоке до того, как она выложена.
test('выложенные страницы и настоящая станция', { skip: skipLive }, async (t) => {
  const built = buildFiles();
  const local = process.env.EFIR_LIVE === 'local';
  const server = local ? await serve({
    '/engine.html': Buffer.from(built.engine, 'utf8'),
    '/store.html': fs.readFileSync(path.join(ROOT, 'docs', 'store.html')),
  }) : null;
  const map = (u) => (local ? `http://127.0.0.1:${server.address().port}/${u.slice(SITE.length)}` : u);
  const eb = await launch('no-user-gesture-required');
  const sb = await launch('no-user-gesture-required');
  const { P, api } = startMod(built);
  const link = bridge(P, api, [{ id: 'EfirEngine', b: eb, map }, { id: 'EfirStore', b: sb, map }]);
  t.after(async () => {
    await link.stop();
    await eb.close();
    await sb.close();
    if (server) server.close();
  });
  const pv = /var PAGE = '([^']+)'/.exec(built.engine)[1];
  const audio = (expr) => eb.run(`document.getElementById('a').${expr}`);
  const eng = api.engine;

  await link.wait('страница памяти ответила', () => api.store.ready, 30000);
  api.open();
  await link.wait('страница движка ответила', () => eng.ready && eng.gate !== 2, 30000);
  assert.equal(eng.pv, pv, 'GitHub Pages раздаёт не ту страницу движка, что собрана из исходников');
  assert.equal(eng.http, local);
  assert.equal(eng.gate, 0);

  // Станции из списка мода: у каждой есть https-поток в формате, который умеет этот браузер.
  // Отдельная станция может молчать, поэтому пробуем несколько подряд.
  const list = Array.from(api.view()).slice(0, 8);
  assert.ok(list.length > 0, 'список станций пуст');
  let playing = null;
  const tried = [];
  for (const st of list) {
    api.play(st.id);
    const key = api.desired().k;
    const end = Date.now() + 25000;
    while (Date.now() < end && !(eng.k === key && (eng.st === 'playing' || eng.st === 'retry'))) await sleep(100);
    tried.push(`${st.id}: ${eng.k === key ? eng.st : 'нет ответа'}${eng.err ? ` [${eng.err}]` : ''}`);
    if (eng.k === key && eng.st === 'playing') {
      playing = st;
      break;
    }
  }
  t.diagnostic(`станции: ${tried.join(', ')}; форматы браузера: ${eng.caps}`);
  assert.ok(playing, `ни одна станция не заиграла: ${tried.join(', ')}`);
  const t1 = await audio('currentTime');
  await sleep(3000);
  const t2 = await audio('currentTime');
  assert.ok(t2 > t1 + 1, `звук не идёт: ${t1} -> ${t2}`);
  t.diagnostic(`играет ${playing.name} (${await audio('currentSrc')}), название трека: ${eng.title || 'нет'}`);

  // Выложенная страница памяти сохраняет настройки
  api.toggleFav(playing.id);
  await link.wait('настройки сохранены', () => {
    const s = api.store;
    return s.sentJson && JSON.parse(s.sentJson).fav.length === 1 && s.acked >= s.seq;
  }, 20000);
  const saved = JSON.parse(await sb.run("localStorage.getItem('efir.v1')"));
  assert.deepEqual(saved.fav, [playing.id]);

  api.stop();
  await link.wait('стоп дошёл до страницы', () => eng.st === 'idle' && eng.acked >= eng.seq);
  assert.equal(await audio('paused'), true);
  assert.equal(eng.loads, 1);
  assert.equal(eng.boots, 1);
});
