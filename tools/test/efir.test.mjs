import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { buildFiles, buildVpk, compactCatalog, MARKER } from '../build.mjs';
import { readVpk } from '../s2/vpk.mjs';
import { makePanorama } from './panorama-mock.mjs';

const CMD = /^javascript:(E|S)\.set\('([A-Za-z0-9_-]+)'\);void\(0\)$/;

function lastCommand(panel, who) {
  const u = panel.urls.filter((x) => x.startsWith(`javascript:${who}.set(`)).pop();
  assert.ok(u, `панель не получила команду ${who}.set`);
  const m = CMD.exec(u);
  assert.ok(m, `команда в неожиданном виде: ${u.slice(0, 60)}`);
  return JSON.parse(Buffer.from(m[2], 'base64url').toString('utf8'));
}

test('каталог сжимается в формат efir.js', () => {
  const compact = compactCatalog({
    genres: [{ key: 'rock', title: 'Рок' }, { key: 'pop', title: 'Поп' }],
    stations: [
      { id: 'a', name: 'A', genres: ['pop', 'nope'], city: 'Омск', streams: [
        { url: 'https://a/1.mp3', codec: 'mp3', bitrate: 128, titles: 'icy', metaint: 16000 },
        { url: 'http://a/2.aac', codec: 'aac', bitrate: 64, titles: 'status', statusUrl: 'http://a/status-json.xsl', mount: '/2.aac', httpUrl: 'http://a/2b.aac' },
        { url: 'https://a/3.m3u8', codec: 'hls', bitrate: 0, titles: 'none' },
      ] },
      { id: 'b', name: 'B', genres: ['rock'], streams: [] },
      { id: 'a', name: 'dup', genres: [], streams: [{ url: 'x', codec: 'mp3' }] },
    ],
  });
  assert.deepEqual(compact.g, [['rock', 'Рок'], ['pop', 'Поп']]);
  assert.deepEqual(compact.s, [['a', 'A', [1], 'Омск', [
    ['https://a/1.mp3', 'm', 128, 'i', 16000],
    ['http://a/2.aac', 'a', 64, 's', 'http://a/status-json.xsl', '/2.aac', 'http://a/2b.aac'],
    ['https://a/3.m3u8', 'h'],
  ]]]);
});

test('страница движка: синтаксис и протокол', () => {
  const { engine } = buildFiles();
  const m = /<script>([\s\S]*?)<\/script>/.exec(engine);
  assert.ok(m, 'в engine.html нет <script>');
  assert.doesNotThrow(() => new vm.Script(m[1], { filename: 'engine.html' }));
  assert.ok(engine.includes('window.E'));
  assert.ok(engine.includes('<audio'));
});

test('efir.js в мок-Panorama: кнопка, окно, движок, поиск, хранилище', () => {
  const built = buildFiles();
  assert.ok(built.stations >= 500, `мало станций: ${built.stations}`);
  const P = makePanorama();
  const ctx = vm.createContext({ $: P.$, Date: P.Date });
  vm.runInContext(built.script, ctx, { filename: 'efir.js' });
  const api = ctx.__efir;
  assert.ok(api, 'скрипт не выставил __efir');
  assert.equal(api.version, built.version);
  assert.equal(api.stations.length, built.stations);

  // base64url совпадает с Node
  const sample = 'Привет, мир! {"k":"a:1"} \u{1F642}';
  assert.equal(api.b64(sample), Buffer.from(sample, 'utf8').toString('base64url'));

  // Кнопка в меню Esc и панель долгой памяти появляются сами
  P.advance(0.6);
  const btn = P.row.FindChild('EfirEscBtn');
  assert.ok(btn, 'кнопка РАДИО не добавлена в SettingsRow');
  assert.ok(btn.BHasClass('nav_menu_item') && btn.BHasClass('minor') && btn.BHasClass('EfirEscBtn'));
  assert.equal(btn.FindChildTraverse('EfirEscLabel').text, 'РАДИО');
  assert.ok(!btn.BHasClass('EfirOn'));
  const store = P.hud.FindChild('EfirStore');
  assert.ok(store, 'панель хранилища не создана');
  assert.match(store.urls[0], /^https:\/\/iselinnn\.github\.io\/deadlock\/store\.html\?v=/);
  assert.equal(store.style.visibility, 'collapse');
  assert.ok(!P.hud.FindChildTraverse('EfirEngine'), 'движок создан раньше времени');

  // Открытие окна
  P.esc.AddClass('ShowEscapeMenu');
  btn.fire('onactivate');
  const win = P.hud.FindChild('EfirRoot');
  assert.ok(win, 'окно не создано');
  assert.equal(win.style.visibility, 'visible');
  assert.ok(win.BHasClass('EfirOpen'));
  assert.equal(P.bg.attrs.hittest, 'false');
  assert.equal(win.byClass('EfirRow').length, 60);
  assert.ok(win.byClass('EfirMore').length === 1);
  const cats = win.byClass('EfirCat');
  assert.ok(cats.length >= 10, `категорий: ${cats.length}`);
  assert.equal(cats[0].byClass('EfirCatName')[0].text, 'Все станции');
  assert.equal(cats[0].byClass('EfirCatCount')[0].text, String(built.stations));
  assert.ok(cats[0].BHasClass('EfirCatOn'));
  assert.equal(win.byClass('EfirVolSlice').length, 20);
  assert.equal(win.byClass('EfirVolFill')[0].style.width, '50%');

  // Движок создаётся при открытии и получает состояние после первого ответа
  const eng = P.hud.FindChildTraverse('EfirEngine');
  assert.ok(eng, 'движок не создан при открытии окна');
  assert.ok(eng.parent.BHasClass('EfirScreen'), 'движок не внутри экрана окна');
  assert.ok(win.byClass('EfirDiag')[0].text.startsWith('движок: boot'), win.byClass('EfirDiag')[0].text);
  assert.equal(eng.urls.length, 0, 'адрес задан до первого кадра');
  P.advance(0.6);
  assert.ok(eng.urls[0].startsWith('data:text/html;charset=utf-8,'));
  const page = decodeURIComponent(eng.urls[0].slice('data:text/html;charset=utf-8,'.length));
  assert.ok(page.includes('<audio') && page.includes('https://iselinnn.github.io/deadlock/engine.js?v='));
  assert.ok(page.length < 1200, `загрузочная страница слишком большая: ${page.length}`);
  P.title(eng, 'about:blank');
  assert.ok(win.byClass('EfirDiag')[0].text.includes('about:blank×1'));
  P.title(eng, 'EFIR' + JSON.stringify({ n: 1, k: '', s: 'idle', c: 'ma' }));
  assert.equal(lastCommand(eng, 'E').p, false);

  // Станции без понятного игре потока скрыты, счётчик обновлён
  const hlsOnly = api.stations.filter((s) => s.streams.every((x) => x.c === 'h'));
  assert.ok(hlsOnly.length > 0 && hlsOnly.every((s) => !s.ok));
  const visible = api.stations.filter((s) => s.ok).length;
  assert.equal(win.byClass('EfirCat')[0].byClass('EfirCatCount')[0].text, String(visible));

  // Клик по станции: команда движку, состояние, кнопка в меню
  const rows = win.byClass('EfirRow');
  rows[0].byClass('EfirRowMain')[0].fire('onactivate');
  const cmd = lastCommand(eng, 'E');
  assert.equal(cmd.p, true);
  assert.equal(cmd.v, 0.5);
  assert.equal(cmd.m, false);
  assert.ok(cmd.u.length >= 1 && cmd.u[0].u.startsWith('http'));
  assert.equal(api.state.on, true);
  assert.equal(api.state.last, cmd.k.split(':')[0]);
  assert.deepEqual([...api.state.rec], [api.state.last]);
  assert.ok(btn.BHasClass('EfirOn'));
  assert.ok(rows[0].BHasClass('EfirRowOn'));
  assert.equal(api.statusText(), 'Подключение...');

  // Движок отчитался: играет, есть название трека
  const station = api.stations.find((s) => s.id === api.state.last);
  P.title(eng, 'EFIR' + JSON.stringify({ n: 2, k: cmd.k, s: 'playing', t: 'Кино - Группа крови', c: 'ma' }));
  assert.ok(btn.BHasClass('EfirLive'));
  assert.equal(btn.FindChildTraverse('EfirEscStation').text, station.name);
  assert.equal(api.statusText(), 'Кино - Группа крови');
  assert.equal(win.byClass('EfirNowName')[0].text, station.name);
  assert.equal(win.byClass('EfirNowStatus')[0].text, 'Кино - Группа крови');

  // Громкость и звук
  api.setVol(30);
  assert.equal(lastCommand(eng, 'E').v, 0.3);
  assert.equal(win.byClass('EfirVolFill')[0].style.width, '30%');
  assert.equal(win.byClass('EfirVolLabel')[0].text, '30%');
  api.toggleMute();
  assert.equal(lastCommand(eng, 'E').m, true);
  assert.equal(win.byClass('EfirVolLabel')[0].text, 'ВЫКЛ');
  api.toggleMute();

  // Избранное
  rows[0].byClass('EfirStar')[0].fire('onactivate');
  assert.deepEqual([...api.state.fav], [station.id]);
  assert.ok(rows[0].BHasClass('EfirFav'));
  assert.equal(win.byClass('EfirCat')[1].byClass('EfirCatCount')[0].text, '1');

  // Поиск: список пересобирается по опросу поля
  const search = win.FindChildTraverse('EfirSearch');
  assert.ok(search);
  search.text = 'радио';
  P.advance(0.3);
  const head = win.byClass('EfirListHead')[0];
  assert.match(head.text, /^ПОИСК: \d+$/);
  const found = win.byClass('EfirRow').length;
  assert.ok(found > 0 && found < visible, `найдено ${found}`);
  for (const name of win.byClass('EfirRowName').slice(0, 5)) {
    assert.match(name.text.toLowerCase(), /радио|radio/);
  }
  search.text = '';
  P.advance(0.3);
  assert.equal(win.byClass('EfirRow').length, 60);

  // Закрытие по фону и по исчезновению меню Esc
  win.FindChild('EfirBackdrop').fire('onactivate');
  assert.equal(win.style.visibility, 'collapse');
  assert.equal(P.bg.attrs.hittest, 'true');
  btn.fire('onactivate');
  assert.equal(win.style.visibility, 'visible');
  P.esc.RemoveClass('ShowEscapeMenu');
  P.advance(1.0);
  assert.equal(win.style.visibility, 'collapse');

  // Хранилище ответило после того, как игрок уже что-то менял: избранное сливается, громкость своя
  P.title(store, 'EFIRS' + JSON.stringify({ t: 'data', n: 1, v: JSON.stringify({ v: 1, vol: 80, fav: ['nashe-radio'], rec: [], ts: 5 }) }));
  assert.ok(api.state.fav.includes('nashe-radio') && api.state.fav.includes(station.id));
  assert.equal(api.state.vol, 30);
  const saved = lastCommand(store, 'S');
  assert.equal(saved.vol, 30);
  assert.ok(saved.fav.includes(station.id));

  // Стоп
  api.stop();
  assert.equal(lastCommand(eng, 'E').p, false);
  assert.ok(!btn.BHasClass('EfirOn'));

  // Долгая работа без ошибок в колбэках
  P.advance(120);
  const bad = P.log.filter((l) => /ошибка|не создан|не удался|не прочитан/.test(l));
  assert.deepEqual(bad, []);
});

test('VPK: маркер в начале, имена файлов, ссылки из layout', () => {
  const r = buildVpk();
  assert.ok(r.vpk.subarray(0, 65536).includes(Buffer.from(MARKER, 'ascii')));
  const files = readVpk(r.vpk);
  const names = files.map((f) => f.path);
  for (const n of [`${MARKER}.txt`, 'panorama/layout/base_hud.vxml_c', 'panorama/styles/efir.vcss_c', 'panorama/scripts/efir.vjs_c']) {
    assert.ok(names.includes(n), `в VPK нет ${n}: ${names.join(', ')}`);
  }
  const layout = Buffer.from(files.find((f) => f.path === 'panorama/layout/base_hud.vxml_c').data);
  assert.ok(layout.includes(Buffer.from('panorama/styles/efir.vcss')), 'layout не ссылается на efir.vcss');
  assert.ok(layout.includes(Buffer.from('panorama/scripts/efir.vjs')), 'layout не ссылается на efir.vjs');
  const script = Buffer.from(files.find((f) => f.path === 'panorama/scripts/efir.vjs_c').data);
  assert.ok(script.includes(Buffer.from('"use strict"')));
  for (const key of ['"__EFIR_CATALOG__"', '"__EFIR_ENGINE__"', '"__EFIR_BOOT__"', '"__EFIR_VERSION__"']) {
    assert.ok(!script.includes(Buffer.from(key)), `заглушка ${key} не подставлена`);
  }
});
