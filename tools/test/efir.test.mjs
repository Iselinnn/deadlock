import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { buildFiles, buildVpk, compactCatalog, MARKER, ROOT } from '../build.mjs';
import { readVpk } from '../s2/vpk.mjs';
import { makePanorama } from './panorama-mock.mjs';

const SITE = 'https://iselinnn.github.io/deadlock/';
const COMMAND = /^https:\/\/iselinnn\.github\.io\/deadlock\/(engine|store)\.html\?v=[^#?&]+#(\d+)\.([A-Za-z0-9_-]+)$/;
const PV = '0.0.0-abc123';
const BAD_LOG = /ошибка|не создан|не удался|не прочитан/;

/** Команды, которые панель получила в хеше адреса: [{ seq, o }, ...]. */
function sent(panel, page) {
  const out = [];
  for (const u of panel.urls) {
    if (!u.includes('#')) continue;
    const m = COMMAND.exec(u);
    assert.ok(m && m[1] === page, `адрес в неожиданном виде: ${u.slice(0, 90)}`);
    out.push({ seq: Number(m[2]), o: JSON.parse(Buffer.from(m[3], 'base64url').toString('utf8')) });
  }
  return out;
}

function last(panel, page) {
  const a = sent(panel, page);
  assert.ok(a.length, `панель не получила ни одной команды (${page})`);
  return a[a.length - 1];
}

function start(lang) {
  const built = buildFiles();
  const P = makePanorama();
  if (lang !== undefined) P.$.Language = () => lang;
  const ctx = vm.createContext({ $: P.$, Date: P.Date });
  vm.runInContext(built.script, ctx, { filename: 'efir.js' });
  const api = ctx.__efir;
  assert.ok(api, 'скрипт не выставил __efir');
  return { built, P, api };
}

const engineOf = (P) => P.hud.FindChildTraverse('EfirEngine');

function openWindow(P) {
  const btn = P.row.FindChild('EfirEscBtn');
  assert.ok(btn, 'кнопка РАДИО не добавлена в SettingsRow');
  P.esc.AddClass('ShowEscapeMenu');
  btn.fire('onactivate');
  const root = P.hud.FindChild('EfirRoot');
  assert.ok(root, 'окно не создано');
  return { btn, root, win: root.FindChild('EfirWindow'), diag: root.byClass('EfirDiag')[0] };
}

/**
 * Страница движка понарошку: шлёт заголовки так же, как mod/engine/engine.html.
 * Если не сказано иное, подтверждает последнюю команду, которую получила панель.
 */
function fakePage(P, boot) {
  let n = 0;
  const s = { g: 2, cl: 0, k: '', s: 'idle', t: '', e: '' };
  return {
    say(extra = {}) {
      const { a, q, ...rest } = extra;
      Object.assign(s, rest);
      const panel = engineOf(P);
      const cmds = sent(panel, 'engine');
      const acked = a !== undefined ? a : (cmds.length ? cmds[cmds.length - 1].seq : 0);
      P.title(panel, 'EFIR' + JSON.stringify({
        n: ++n, a: acked, b: boot, q: q === undefined ? 'c' : q, g: s.g, cl: s.cl,
        k: s.k, s: s.s, i: 0, h: 0, t: s.t, e: s.e, w: 0, c: 'ma', x: 0,
        d: 'cr126 act0 vis net00', pv: PV, eq: s.eq || '',
      }));
    },
  };
}

test('каталог сжимается в формат efir.js', () => {
  const compact = compactCatalog({
    genres: [{ key: 'rock', title: 'Рок' }, { key: 'pop', title: 'Поп' }],
    stations: [
      { id: 'a', name: 'A', genres: ['pop', 'nope'], city: 'Омск', streams: [
        { url: 'https://a/1.mp3', codec: 'mp3', bitrate: 128, titles: 'icy', metaint: 16000 },
        { url: 'http://a/2.aac', codec: 'aac', bitrate: 64, titles: 'status', statusUrl: 'http://a/status-json.xsl', mount: '/2.aac', httpUrl: 'http://a/2b.aac' },
        { url: 'https://a/3.m3u8', codec: 'hls', bitrate: 0, titles: 'none' },
        { url: 'https://a/4.json', codec: 'playlist', bitrate: 192, titles: 'none' },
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
    ['https://a/4.json', 'l', 192],
  ]]]);
});

test('страница движка: синтаксис, метка сборки, копия в docs/', () => {
  const { engine, version } = buildFiles();
  const m = /<script>([\s\S]*?)<\/script>/.exec(engine);
  assert.ok(m, 'в engine.html нет <script>');
  assert.doesNotThrow(() => new vm.Script(m[1], { filename: 'engine.html' }));
  assert.ok(engine.includes('<audio'));
  assert.ok(!engine.includes('__EFIR_PAGE__'), 'метка страницы не подставлена');
  assert.match(engine, new RegExp(`var PAGE = '${version.replace(/\./g, '\\.')}-[0-9a-f]{6}';`));
  // Эту страницу раздаёт GitHub Pages из docs/: после правки исходника нужен npm run build.
  const hosted = fs.readFileSync(path.join(ROOT, 'docs', 'engine.html'), 'utf8');
  assert.equal(hosted, engine, 'docs/engine.html устарел: запустите npm run build');
  assert.ok(!fs.existsSync(path.join(ROOT, 'docs', 'engine.js')), 'docs/engine.js больше не нужен');
});

test('страница памяти: синтаксис', () => {
  const html = fs.readFileSync(path.join(ROOT, 'docs', 'store.html'), 'utf8');
  const m = /<script>([\s\S]*?)<\/script>/.exec(html);
  assert.ok(m, 'в store.html нет <script>');
  assert.doesNotThrow(() => new vm.Script(m[1], { filename: 'store.html' }));
});

test('efir.js в мок-Panorama: кнопка, окно, движок, поиск, избранное, подсказка про клик', () => {
  const { built, P, api } = start();
  assert.ok(built.stations >= 500, `мало станций: ${built.stations}`);
  assert.equal(api.version, built.version);
  assert.equal(api.stations.length, built.stations);

  // base64url совпадает с Node
  const sample = 'Привет, мир! {"k":"a:1"} \u{1F642}';
  assert.equal(api.b64(sample), Buffer.from(sample, 'utf8').toString('base64url'));

  // Кнопка в меню Esc и панель долгой памяти появляются сами
  P.advance(0.6);
  const btn = P.row.FindChild('EfirEscBtn');
  assert.ok(btn, 'кнопка DL Radio не добавлена в SettingsRow');
  assert.ok(btn.BHasClass('nav_menu_item') && btn.BHasClass('minor') && btn.BHasClass('EfirEscBtn'));
  assert.equal(btn.FindChildTraverse('EfirEscLabel').text, 'DL Radio');
  assert.ok(!btn.BHasClass('EfirOn'));
  const store = P.hud.FindChild('EfirStore');
  assert.ok(store, 'панель хранилища не создана');
  assert.equal(store.style.visibility, 'collapse');
  assert.equal(store.urls.length, 0, 'адрес хранилища задан до первого кадра');
  P.advance(0.3);
  assert.deepEqual(store.urls, [`${SITE}store.html?v=${built.version}`]);
  assert.ok(!engineOf(P), 'движок создан раньше времени');

  // Открытие окна
  const { root, win, diag } = openWindow(P);
  assert.equal(root.byClass('EfirTitle')[0].text, 'DL Radio');
  assert.equal(root.byClass('EfirNowName')[0].text, 'DL Radio');
  assert.equal(root.style.visibility, 'visible');
  assert.ok(root.BHasClass('EfirOpen'));
  assert.equal(P.bg.attrs.hittest, 'false');
  assert.equal(root.byClass('EfirRow').length, 60);
  assert.equal(root.byClass('EfirMore').length, 1);
  const cats = root.byClass('EfirCat');
  assert.ok(cats.length >= 10, `категорий: ${cats.length}`);
  assert.equal(cats[0].byClass('EfirCatName')[0].text, 'Все станции');
  assert.ok(cats[0].BHasClass('EfirCatOn'));
  const volSlider = root.FindChildTraverse('EfirVolSlider');
  assert.ok(volSlider, 'слайдер громкости не создан');
  assert.equal(volSlider.direction, 'horizontal');
  assert.ok(volSlider.BHasClass('Horizontal'));
  assert.equal(volSlider.min, 0);
  assert.equal(volSlider.max, 100);
  assert.equal(volSlider.value, 50);
  assert.equal(root.byClass('EfirVolFill')[0].style.width, '50%');

  // Игра открывает только https: станции без https-потока скрыты с самого начала
  const secure = api.stations
    .filter((s) => s.streams.some((x) => /^https:/i.test(x.u) || /^https:/i.test(x.h || ''))).length;
  assert.ok(secure >= 400 && secure < built.stations, `станций с https: ${secure} из ${built.stations}`);
  assert.equal(cats[0].byClass('EfirCatCount')[0].text, String(secure));

  // Движок: панель в полосе окна, размер из таблицы стилей; адрес задаётся через полсекунды
  // и сразу несёт первую команду
  const eng = engineOf(P);
  assert.ok(eng, 'движок не создан при открытии окна');
  assert.ok(eng.parent.BHasClass('EfirScreen'), 'движок не внутри полосы окна');
  assert.ok(eng.BHasClass('EfirEngine') && eng.hittest === true);
  assert.equal(eng.style.width, undefined, 'размер панели движка задаёт только таблица стилей');
  assert.equal(eng.style.height, undefined, 'размер панели движка задаёт только таблица стилей');
  assert.ok(diag.text.includes('движок: страница грузится'), diag.text);
  assert.equal(eng.urls.length, 0, 'адрес задан до первого кадра');
  P.advance(0.6);
  assert.equal(eng.urls.length, 1);
  assert.ok(eng.urls[0].startsWith(`${SITE}engine.html?v=${built.version}#1.`), eng.urls[0].slice(0, 90));
  assert.deepEqual(last(eng, 'engine'), { seq: 1, o: { k: '', u: [], v: 0.5, m: false, p: false, lg: 'ru' } });

  // Чужой заголовок до ответа страницы виден в строке диагностики
  P.title(eng, 'about:blank');
  assert.ok(diag.text.includes('about:blank×1'), diag.text);

  // Ответ страницы, который дошёл не целиком, ответом не считается, но в диагностике виден
  const cut = 'EFIR{"n":1,"a":1,"b":"b1","q":"h","g":2';
  P.title(eng, cut);
  assert.ok(diag.text.includes('движок: страница грузится'), diag.text);
  assert.ok(diag.text.includes(`ответ не разобран, знаков ${cut.length}×1`), diag.text);

  // Первый ответ страницы: команда из адреса принята, слать больше нечего
  const page = fakePage(P, 'b1');
  page.say({ q: 'h' });
  assert.equal(eng.urls.length, 1, 'состояние не менялось: вторая команда не нужна');
  assert.ok(diag.text.includes(`страница ${PV}`), diag.text);
  assert.ok(diag.text.includes('команд 1, принято 1 (h)'), diag.text);
  assert.ok(diag.text.includes('звук: проверка, кликов 0'), diag.text);
  assert.ok(diag.text.endsWith(`мод ${built.version}`), diag.text);

  // Станции без понятного игре потока скрыты, счётчик обновлён
  const hlsOnly = api.stations.filter((s) => s.streams.every((x) => x.c === 'h'));
  assert.ok(hlsOnly.length > 0 && hlsOnly.every((s) => !s.ok));
  const visible = api.stations.filter((s) => s.ok).length;
  assert.ok(visible > 0 && visible <= secure);
  assert.equal(root.byClass('EfirCat')[0].byClass('EfirCatCount')[0].text, String(visible));

  // Клик по станции: команда под новым номером, только https-потоки, состояние, кнопка в меню
  P.advance(0.5);
  const rows = root.byClass('EfirRow');
  rows[0].byClass('EfirRowMain')[0].fire('onactivate');
  const play = last(eng, 'engine');
  const cmd = play.o;
  assert.equal(play.seq, 2);
  assert.equal(cmd.p, true);
  assert.equal(cmd.v, 0.5);
  assert.equal(cmd.m, false);
  assert.ok(cmd.u.length >= 1);
  for (const x of cmd.u) {
    assert.ok(/^https:/.test(x.u) || /^https:/.test(x.h || ''), `в команде поток без https: ${x.u}`);
  }
  assert.equal(api.state.on, true);
  assert.equal(api.state.last, cmd.k.split(':')[0]);
  assert.deepEqual([...api.state.rec], [api.state.last]);
  assert.ok(btn.BHasClass('EfirOn'));
  assert.ok(rows[0].BHasClass('EfirRowOn'));
  assert.equal(api.statusText(), 'Подключение...');

  // Страница отчиталась: играет, есть название трека
  const station = api.stations.find((s) => s.id === api.state.last);
  page.say({ k: cmd.k, s: 'playing', t: 'Кино - Группа крови', g: 0 });
  assert.ok(btn.BHasClass('EfirLive'));
  assert.equal(btn.FindChildTraverse('EfirEscStation').text, station.name);
  assert.equal(api.statusText(), 'Кино - Группа крови');
  assert.equal(root.byClass('EfirNowName')[0].text, station.name);
  assert.equal(root.byClass('EfirNowStatus')[0].text, 'Кино - Группа крови');
  assert.ok(root.byClass('EfirFooter')[0].BHasClass('EfirLive'));
  assert.ok(diag.text.includes('звук: разрешён'), diag.text);

  // Громкость: команда уходит сразу, а частые команды склеиваются в одну, самую свежую
  P.advance(0.3);
  api.setVol(30);
  assert.equal(last(eng, 'engine').o.v, 0.3);
  assert.equal(root.byClass('EfirVolFill')[0].style.width, '30%');
  assert.equal(root.byClass('EfirVolLabel')[0].text, '30%');
  const before = sent(eng, 'engine').length;
  api.setVol(35);
  api.setVol(40);
  assert.equal(sent(eng, 'engine').length, before, 'частые команды должны подождать');
  P.advance(0.2);
  assert.equal(sent(eng, 'engine').length, before + 1);
  assert.equal(last(eng, 'engine').o.v, 0.4);
  page.say();
  P.advance(0.3);
  api.toggleMute();
  assert.equal(last(eng, 'engine').o.m, true);
  assert.equal(root.byClass('EfirVolLabel')[0].text, 'ВЫКЛ');
  P.advance(0.3);
  api.toggleMute();
  assert.equal(last(eng, 'engine').o.m, false);
  page.say();

  // Избранное
  rows[0].byClass('EfirStar')[0].fire('onactivate');
  assert.deepEqual([...api.state.fav], [station.id]);
  assert.ok(rows[0].BHasClass('EfirFav'));
  assert.equal(root.byClass('EfirCat')[1].byClass('EfirCatCount')[0].text, '1');

  // Поиск: список пересобирается по опросу поля
  const search = root.FindChildTraverse('EfirSearch');
  assert.ok(search);
  // Киберпанк и GTA VI доступны только в тесте ниже; возвращаем поиск как был
  search.text = 'радио';
  P.advance(0.3);
  assert.match(root.byClass('EfirListHead')[0].text, /^ПОИСК: \d+$/);
  const found = root.byClass('EfirRow').length;
  assert.ok(found > 0 && found < visible, `найдено ${found}`);
  for (const name of root.byClass('EfirRowName').slice(0, 5)) {
    assert.match(name.text.toLowerCase(), /радио|radio/);
  }
  search.text = '';
  P.advance(0.3);
  assert.equal(root.byClass('EfirRow').length, 60);

  // Закрытие по фону; при открытии мод сразу проверяет связь со страницей; закрытие вместе с меню Esc
  root.FindChild('EfirBackdrop').fire('onactivate');
  assert.equal(root.style.visibility, 'collapse');
  assert.equal(P.bg.attrs.hittest, 'true');
  const pings = sent(eng, 'engine').length;
  btn.fire('onactivate');
  assert.equal(root.style.visibility, 'visible');
  assert.equal(sent(eng, 'engine').length, pings + 1, 'при открытии окна должна уйти проверочная команда');
  page.say();
  P.esc.RemoveClass('ShowEscapeMenu');
  P.advance(1.0);
  assert.equal(root.style.visibility, 'collapse');

  // Игра не даёт включить звук без клика: окно просит нажать на полосу
  P.esc.AddClass('ShowEscapeMenu');
  btn.fire('onactivate');
  assert.ok(!win.BHasClass('EfirAsk'));
  page.say({ g: 1, s: 'locked', e: 'autoplay', t: '' });
  assert.ok(win.BHasClass('EfirAsk'));
  assert.ok(root.byClass('EfirAskLabel')[0].text.includes('НАЖМИТЕ НА ЗЕЛЁНУЮ ПОЛОСУ'));
  assert.ok(root.byClass('EfirFooter')[0].BHasClass('EfirHint'));
  assert.ok(!btn.BHasClass('EfirLive'));
  assert.equal(btn.FindChildTraverse('EfirEscStation').text, 'нужен клик в окне радио');
  assert.match(api.statusText(), /^Нажмите на зелёную полосу/);
  assert.ok(diag.text.includes('звук: нужен клик, кликов 0'), diag.text);

  // Клик дошёл до страницы: подсказка уходит, клавиатура возвращается окну (иначе не работает Esc)
  win.focused = false;
  page.say({ g: 0, cl: 1, s: 'playing', e: '' });
  assert.ok(!win.BHasClass('EfirAsk'));
  assert.ok(!root.byClass('EfirFooter')[0].BHasClass('EfirHint'));
  P.advance(0.1);
  assert.equal(win.focused, true);
  assert.equal(api.statusText(), 'В эфире');
  assert.ok(diag.text.includes('звук: разрешён, кликов 1'), diag.text);

  // Стоп
  P.advance(0.3);
  api.stop();
  assert.equal(last(eng, 'engine').o.p, false);
  assert.ok(!btn.BHasClass('EfirOn'));
  page.say({ k: '', s: 'idle' });

  // Номера команд идут подряд и не повторяются: одинаковый адрес игра приняла бы за перезагрузку
  const seqs = sent(eng, 'engine').map((x) => x.seq);
  assert.deepEqual(seqs, seqs.map((_, i) => i + 1));
  assert.equal(new Set(eng.urls).size, eng.urls.length);

  // Окно закрыто, радио выключено: мод ничего не шлёт и не пересоздаёт
  root.FindChild('EfirBackdrop').fire('onactivate');
  P.advance(120);
  assert.equal(engineOf(P), eng);
  assert.equal(sent(eng, 'engine').length, seqs.length);
  assert.deepEqual(P.log.filter((l) => BAD_LOG.test(l)), []);
});

test('efir.js: страница не грузится, не подтверждает команды, пропала или перезагрузилась', () => {
  const { P, api } = start();
  P.advance(1.0);
  const { btn, root, diag } = openWindow(P);
  const first = engineOf(P);

  // Станцию выбрали, пока панель только создаётся: команда уедет в адресе страницы
  const id = api.view()[0].id;
  api.play(id);
  assert.equal(first.urls.length, 0);
  P.advance(0.6);
  assert.equal(first.urls.length, 1);
  const k = last(first, 'engine').o.k;
  assert.equal(last(first, 'engine').o.p, true);
  assert.equal(k.split(':')[0], id);
  assert.match(api.statusText(), /^Загрузка страницы движка/);

  // Ответа нет: пока страница грузится, новых адресов не шлём (они оборвали бы загрузку),
  // а потом создаём панель заново
  P.advance(17);
  const second = engineOf(P);
  assert.ok(second && second !== first && !first.IsValid(), 'панель движка не пересоздана');
  assert.equal(first.urls.length, 1);
  assert.equal(last(second, 'engine').seq, 2);
  assert.equal(last(second, 'engine').o.k, k);
  assert.equal(api.statusText(), 'Страница движка не загружается: нужен интернет и доступ к github.io');
  assert.ok(root.byClass('EfirFooter')[0].BHasClass('EfirTrouble'));
  assert.match(diag.text, /раньше: нет ответа \d+ с \(заголовков нет\)/);

  // Вторая загрузка удалась
  fakePage(P, 'b2').say({ q: 'h', k, s: 'playing', g: 0 });
  assert.equal(api.statusText(), 'В эфире');
  assert.ok(!root.byClass('EfirFooter')[0].BHasClass('EfirTrouble'));

  // Команда без подтверждения: два повтора под новыми номерами, потом панель создаётся заново
  P.advance(0.5);
  api.setVol(70);
  P.advance(20);
  const third = engineOf(P);
  assert.ok(third !== second && !second.IsValid(), 'панель не пересоздана после команд без ответа');
  assert.deepEqual(sent(second, 'engine').map((x) => x.seq), [2, 3, 4, 5]);
  assert.deepEqual(sent(second, 'engine').slice(1).map((x) => x.o.v), [0.7, 0.7, 0.7]);
  assert.ok(diag.text.includes('команда 5 без ответа, принято 2'), diag.text);
  assert.equal(last(third, 'engine').seq, 6);
  fakePage(P, 'b3').say({ q: 'h', k, s: 'playing', g: 0 });

  // Вместо страницы пришла пустая: панель создаётся заново
  P.title(third, 'about:blank');
  P.advance(2.1);
  const fourth = engineOf(P);
  assert.ok(fourth !== third && !third.IsValid(), 'панель не пересоздана после about:blank');
  assert.ok(diag.text.includes('пустая страница вместо движка'), diag.text);
  assert.equal(last(fourth, 'engine').seq, 7);
  fakePage(P, 'b4').say({ q: 'h', k, s: 'playing', g: 0 });

  // Страница перезагрузилась сама и команду не видела: состояние уходит ещё раз
  P.advance(0.5);
  const page = fakePage(P, 'b5');
  page.say({ a: 0, q: '', k: '', s: 'idle' });
  assert.equal(last(fourth, 'engine').seq, 8);
  assert.equal(last(fourth, 'engine').o.k, k);
  page.say({ k, s: 'playing', g: 0 });
  assert.ok(btn.BHasClass('EfirLive'));

  // Окно закрыто, радио играет, страница замолчала: проверяем связь, но панель не трогаем.
  // У невидимой страницы таймеры редкие, и молчание ещё не значит, что звук пропал.
  root.FindChild('EfirBackdrop').fire('onactivate');
  P.advance(120);
  assert.equal(engineOf(P), fourth);
  assert.deepEqual(sent(fourth, 'engine').map((x) => x.seq), [7, 8, 9, 10, 11]);

  // Окно открыли: теперь молчание в ответ на команды значит, что страницу надо создать заново
  btn.fire('onactivate');
  P.advance(20);
  const fifth = engineOf(P);
  assert.ok(fifth !== fourth && !fourth.IsValid(), 'панель не пересоздана при открытом окне');
  assert.deepEqual(P.log.filter((l) => BAD_LOG.test(l)), []);
});

test('efir.js: долгая память через хеш адреса', () => {
  const { built, P, api } = start();
  P.advance(1.0);
  const store = P.hud.FindChild('EfirStore');
  assert.deepEqual(store.urls, [`${SITE}store.html?v=${built.version}`]);

  // Страница отдала сохранённое по частям (длинный заголовок режется), а событие заголовка
  // игра присылает дважды
  const saved = JSON.stringify({ v: 1, vol: 80, muted: false, last: '', fav: ['nashe-radio', 'dfm'], rec: [], cat: 'all', auto: false, ts: 5 });
  const msg = JSON.stringify({ t: 'data', v: saved, e: '', n: 7001, a: 0 });
  const parts = [msg.slice(0, 40), msg.slice(40, 90), msg.slice(90)];
  parts.forEach((part, i) => {
    P.title(store, `EFIRC7001:${i}:${parts.length}:${part}`);
    P.title(store, `EFIRC7001:${i}:${parts.length}:${part}`);
  });
  assert.equal(api.state.vol, 80);
  assert.deepEqual([...api.state.fav], ['nashe-radio', 'dfm']);
  assert.deepEqual(sent(store, 'store').map((x) => [x.seq, x.o.t]), [[1, 'set']]);
  assert.equal(last(store, 'store').o.d.vol, 80);
  P.title(store, 'EFIRS' + JSON.stringify({ t: 'saved', n: 7002, a: 1 }));
  assert.equal(api.store.acked, 1);

  // Игрок поменял громкость: через пару секунд уходит сохранение под новым номером
  api.setVol(30);
  P.advance(2.5);
  assert.equal(last(store, 'store').seq, 2);
  assert.equal(last(store, 'store').o.d.vol, 30);

  // Подтверждения нет: три повтора, каждый под новым номером, и на этом всё
  P.advance(60);
  assert.deepEqual(sent(store, 'store').map((x) => x.seq), [1, 2, 3, 4, 5]);
  assert.deepEqual(sent(store, 'store').slice(1).map((x) => x.o.d.vol), [30, 30, 30, 30]);
  assert.equal(new Set(store.urls).size, store.urls.length);

  // Состояние памяти видно в строке диагностики
  const { diag } = openWindow(P);
  assert.ok(diag.text.includes('память: не подтверждено 1/5'), diag.text);
  P.title(store, 'EFIRS' + JSON.stringify({ t: 'saved', n: 7003, a: 5 }));
  P.advance(0.3);
  assert.ok(diag.text.includes('память: ок'), diag.text);
  P.title(store, 'EFIRS' + JSON.stringify({ t: 'err', e: 'QuotaExceededError', n: 7004, a: 5 }));
  P.advance(0.3);
  assert.ok(diag.text.includes('память: сбой QuotaExceededError'), diag.text);
  assert.deepEqual(P.log.filter((l) => BAD_LOG.test(l)), []);
});

test('efir.js: страница памяти молчит, игрок успел поменять настройки', () => {
  const { P, api } = start();
  P.advance(0.6);
  const store = P.hud.FindChild('EfirStore');
  api.toggleFav('dfm');
  P.advance(60);
  // Три просьбы прислать данные, сохранять вслепую нельзя: затёрли бы то, что там лежит
  assert.deepEqual(sent(store, 'store').map((x) => [x.seq, x.o.t]), [[1, 'get'], [2, 'get'], [3, 'get']]);
  assert.ok(!engineOf(P), 'пока радио выключено и окно закрыто, движок не нужен');

  // Данные пришли поздно: избранное сливается, остальное остаётся как выбрал игрок
  P.title(store, 'EFIRS' + JSON.stringify({ t: 'data', v: JSON.stringify({ v: 1, vol: 80, fav: ['nashe-radio'], rec: [], ts: 5 }), e: '', n: 9001, a: 3 }));
  assert.deepEqual([...api.state.fav].sort(), ['dfm', 'nashe-radio']);
  assert.equal(api.state.vol, 50);
  const save = last(store, 'store');
  assert.equal(save.seq, 4);
  assert.equal(save.o.t, 'set');
  assert.deepEqual([...save.o.d.fav].sort(), ['dfm', 'nashe-radio']);
  assert.deepEqual(P.log.filter((l) => BAD_LOG.test(l)), []);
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
  for (const tok of ['EfirVolSnippet', 'EfirVolSlider', 'HorizontalSlider', 'horizontal']) {
    assert.ok(layout.includes(Buffer.from(tok)), `в base_hud.vxml_c нет ${tok}`);
  }
  const script = Buffer.from(files.find((f) => f.path === 'panorama/scripts/efir.vjs_c').data);
  assert.ok(script.includes(Buffer.from('"use strict"')));
  assert.ok(script.includes(Buffer.from(`${SITE}`)), 'в скрипте нет адреса страницы движка');
  for (const mark of ['"__EFIR_CATALOG__"', '"__EFIR_VERSION__"']) {
    assert.ok(!script.includes(Buffer.from(mark)), `в скрипте осталась неподставленная заглушка ${mark}`);
  }
  const styles = Buffer.from(files.find((f) => f.path === 'panorama/styles/efir.vcss_c').data);
  for (const name of ['.EfirScreen', '.EfirEngine', '.EfirAskLabel', '.EfirWindow.EfirAsk', '.EfirLang', '.EfirHdrBtn', '.EfirStepH', '.EfirStepV', '.EfirVolHost', '.EfirVolSnippetHost', '.EfirVolSlider', '.EfirSubView', '.EfirBindRow', '.EfirBindPick', '.EfirEqDot', '.EfirEqSlider']) {
    assert.ok(styles.includes(Buffer.from(name)), `в стилях нет ${name}`);
  }
});

test('efir.js: Cyberpunk 2077 и GTA VI в категории Саундтреки и игры и в поиске', () => {
  const { P, api } = start();
  P.advance(1.0);
  const { root } = openWindow(P);
  const eng = engineOf(P);
  P.advance(0.6);
  P.title(eng, 'EFIR' + JSON.stringify({
    n: 1, a: 1, b: 'b1', q: 'h', g: 0, cl: 0,
    k: '', s: 'idle', i: 0, h: 0, t: '', e: '', w: 0, c: 'maopfhl', x: 0,
    d: 'cr126', pv: PV,
  }));

  const search = root.FindChildTraverse('EfirSearch');
  search.text = 'киберпанк';
  P.advance(0.3);
  const cpNames = root.byClass('EfirRowName').map((x) => x.text);
  assert.ok(cpNames.some((n) => n.includes('Morro Rock')), 'нет Morro Rock по запросу киберпанк');
  assert.ok(cpNames.some((n) => n.includes('Sprawl FM')), 'нет Sprawl FM по запросу киберпанк');

  search.text = 'гта 6';
  P.advance(0.3);
  const gtaNames = root.byClass('EfirRowName').map((x) => x.text);
  assert.ok(gtaNames.some((n) => n.includes('Flash FM')), 'нет Flash FM по запросу гта 6');

  search.text = '';
  P.advance(0.3);
  const soundtrackCat = api.cats().find((c) => c.title === 'Саундтреки и игры');
  assert.ok(soundtrackCat, 'нет категории Саундтреки и игры');
  api.setCat(soundtrackCat.id);
  const viewNames = api.view().map((s) => s.name);
  assert.ok(viewNames.some((n) => n.includes('[Cyberpunk 2077]')), 'Cyberpunk 2077 не попал в Саундтреки и игры');
  assert.ok(viewNames.some((n) => n.includes('[GTA VI]')), 'GTA VI не попал в Саундтреки и игры');
});

test('efir.js: переключение языка RU/EN, сохранение и кнопки -/+ громкости', () => {
  const { built, P, api } = start();
  P.advance(1.0);
  const { root, diag } = openWindow(P);
  const eng = engineOf(P);
  P.advance(0.6);
  const page = fakePage(P, 'b1');
  page.say({ q: 'h' });

  const btnRu = root.FindChildTraverse('EfirLangRu');
  const btnEn = root.FindChildTraverse('EfirLangEn');
  assert.ok(btnRu && btnEn, 'переключатель RU/EN не добавлен в шапку');
  assert.equal(btnRu.BHasClass('EfirLangOn'), true);
  assert.equal(btnEn.BHasClass('EfirLangOn'), false);

  // Кнопки громкости -/+ через центрированные панели (без перекоса шрифтовых глифов)
  const steps = root.byClass('EfirStep');
  assert.equal(steps.length, 2);
  assert.equal(steps[0].byClass('EfirStepH').length, 1);
  assert.equal(steps[0].byClass('EfirStepV').length, 0);
  assert.equal(steps[1].byClass('EfirStepH').length, 1);
  assert.equal(steps[1].byClass('EfirStepV').length, 1);
  steps[1].fire('onactivate');
  assert.equal(api.state.vol, 55);
  steps[0].fire('onactivate');
  assert.equal(api.state.vol, 50);

  // Переключаемся на английский
  btnEn.fire('onactivate');
  page.say();
  assert.equal(api.state.lang, 'en');
  assert.equal(btnEn.BHasClass('EfirLangOn'), true);
  assert.equal(btnRu.BHasClass('EfirLangOn'), false);
  assert.match(root.byClass('EfirSubtitle')[0].text, /^radio · \d+ stations$/);
  assert.equal(root.byClass('EfirAuto').length, 0);
  assert.equal(root.byClass('EfirRandom')[0].byClass('EfirBtnLabel')[0].text, 'RANDOM');
  assert.ok(api.cats().some((c) => c.title === 'Soundtracks & Games'), 'жанр не перевёлся на EN');
  assert.ok(diag.text.includes('engine: '), diag.text);
  assert.ok(diag.text.endsWith(`mod ${built.version}`), diag.text);

  root.byClass('EfirMute')[0].fire('onactivate');
  assert.equal(root.byClass('EfirVolLabel')[0].text, 'MUTED');

  const search = root.FindChildTraverse('EfirSearch');
  search.text = 'cyberpunk';
  P.advance(0.3);
  assert.match(root.byClass('EfirListHead')[0].text, /^SEARCH: \d+$/);
  assert.equal(last(eng, 'engine').o.lg, 'en');

  // Сохраняется в EfirStore
  P.advance(2.5);
  const store = P.hud.FindChildTraverse('EfirStore');
  P.title(store, 'EFIRS' + JSON.stringify({ t: 'data', a: 0, v: '' }));
  const saved = sent(store, 'store').find((m) => m.o.t === 'set');
  assert.ok(saved && saved.o.d.lang === 'en', 'lang не сохранился в store');

  // Возврат на русский
  btnRu.fire('onactivate');
  assert.equal(api.state.lang, 'ru');
  assert.ok(api.cats().some((c) => c.title === 'Саундтреки и игры'));
  assert.equal(root.byClass('EfirVolLabel')[0].text, 'ВЫКЛ');
  assert.match(root.byClass('EfirListHead')[0].text, /^ПОИСК: \d+$/);

  // Автовыбор английского языка при нерусской локали игры
  const enBoot = start('english');
  enBoot.P.advance(1.0);
  assert.equal(enBoot.api.state.lang, 'en');
  assert.ok(enBoot.api.cats().some((c) => c.title === 'All stations'));
});

test('efir.js: глобальные бинды (play/random/громкость) и эквалайзер (EQify) с пресетами', () => {
  const { P, api } = start();
  P.advance(1.0);
  const { root } = openWindow(P);
  const eng = engineOf(P);
  P.advance(0.6);
  const page = fakePage(P, 'b1');
  page.say({ q: 'h' });

  // Переключение вкладок в шапке
  const bindsBtn = root.FindChildTraverse('EfirBindsBtn');
  const eqBtn = root.FindChildTraverse('EfirEqBtn');
  assert.ok(bindsBtn && eqBtn, 'кнопки Бинды / EQ не найдены в шапке');

  bindsBtn.fire('onactivate');
  assert.equal(root.FindChildTraverse('EfirBindsView').style.visibility, 'visible');
  assert.equal(root.byClass('EfirBody')[0].style.visibility, 'collapse');

  // Захват клавиши через EfirBindCatcher: фокус и видимость включаются только во время захвата, Esc отменяет
  const catcher = root.FindChildTraverse('EfirBindCatcher');
  const playBindBtn = root.FindChildTraverse('EfirBind_play');
  const randBindBtn = root.FindChildTraverse('EfirBind_random');
  assert.equal(catcher.BAcceptsFocus(), false);
  assert.equal(catcher.style.visibility, 'collapse');
  playBindBtn.fire('onactivate');
  assert.ok(playBindBtn.BHasClass('EfirBindWait'));
  assert.equal(catcher.BAcceptsFocus(), true);
  assert.equal(catcher.style.visibility, 'visible');
  assert.equal(catcher.focused, true);
  P.handlers.find((h) => h.panel === catcher && h.event === 'key:key_escape').fn();
  assert.equal(playBindBtn.BHasClass('EfirBindWait'), false);
  assert.equal(catcher.BAcceptsFocus(), false);
  assert.equal(catcher.style.visibility, 'collapse');

  playBindBtn.fire('onactivate');
  P.handlers.find((h) => h.panel === catcher && h.event === 'key:key_f8').fn();
  assert.equal(api.state.binds.play, 'key_f8');
  assert.equal(catcher.BAcceptsFocus(), false);

  // Кнопки быстрого выбора в баннере захвата (включая Mouse 4)
  randBindBtn.fire('onactivate');
  root.FindChildTraverse('EfirBindPick_mouse_4').fire('onactivate');
  assert.equal(api.state.binds.random, 'mouse_4');
  assert.equal(catcher.BAcceptsFocus(), false);

  api.setBind('random', 'key_f9');
  api.setBind('volUp', 'key_pad_plus');
  api.setBind('volDown', 'key_pad_minus');

  // Плавное перетаскивание ползунка громкости (значения до 1% через onvaluechanged и SliderValueChanged)
  const volSlider = root.FindChildTraverse('EfirVolSlider');
  volSlider.value = 37;
  volSlider.fire('onvaluechanged');
  assert.equal(api.state.vol, 37);
  assert.equal(root.byClass('EfirVolFill')[0].style.width, '37%');
  assert.equal(root.byClass('EfirVolLabel')[0].text, '37%');
  volSlider.value = 50;
  P.handlers.find((h) => h.panel === volSlider && h.event === 'SliderValueChanged').fn();
  assert.equal(api.state.vol, 50);

  // Закрываем окно и жмём глобальные бинды ("" namespace)
  api.close();
  assert.equal(api.isOpen(), false);
  const fireGlobal = (key) => {
    const h = P.handlers.find((x) => x.panel === '' && x.event === `key:${key}`);
    assert.ok(h, `не зарегистрирован глобальный бинд ${key}`);
    h.fn();
  };
  fireGlobal('key_pad_plus');
  assert.equal(api.state.vol, 55);
  fireGlobal('key_pad_minus');
  assert.equal(api.state.vol, 50);
  fireGlobal('key_f9');
  assert.equal(api.state.on, true);
  const randId = api.state.last;
  assert.ok(randId);
  fireGlobal('key_f8');
  assert.equal(api.state.on, false);
  fireGlobal('key_f8');
  assert.equal(api.state.on, true);
  assert.equal(api.state.last, randId);

  // Во время ввода в поиске бинд не должен срабатывать
  api.open();
  const search = root.FindChildTraverse('EfirSearch');
  search.BHasKeyFocus = () => true;
  fireGlobal('key_f8');
  assert.equal(api.state.on, true);
  search.BHasKeyFocus = () => false;

  // Эквалайзер: вкладка, вертикальные слайдеры (перетаскивание Preamp и полос), пресеты и отправка в engine
  eqBtn.fire('onactivate');
  assert.equal(root.FindChildTraverse('EfirEqView').style.visibility, 'visible');
  assert.equal(root.byClass('EfirEqCol').length, 11);
  assert.equal(root.byClass('EfirEqPreCol').length, 1);

  const preSlider = root.FindChildTraverse('EfirPreSlider');
  const eqBand2 = root.FindChildTraverse('EfirEqSlider2');
  assert.equal(preSlider.direction, 'vertical');
  assert.equal(preSlider.min, -12);
  assert.equal(preSlider.max, 12);
  assert.equal(eqBand2.direction, 'vertical');
  assert.equal(eqBand2.min, -16);
  assert.equal(eqBand2.max, 16);

  preSlider.value = 6;
  preSlider.fire('onvaluechanged');
  assert.equal(api.state.eq.p, 6);
  assert.equal(api.state.eq.on, true);
  eqBand2.value = -10;
  P.handlers.find((h) => h.panel === eqBand2 && h.event === 'SliderValueChanged').fn();
  assert.equal(api.state.eq.b[2], -10);
  api.resetEq();
  assert.equal(preSlider.value, 0);
  assert.equal(eqBand2.value, 0);

  assert.equal(api.desired().eq, undefined, 'когда EQ выключен, поле eq не должно лишний раз слаться');
  root.FindChildTraverse('EfirEqPreset_bass').fire('onactivate');
  assert.equal(api.state.eq.on, true);
  assert.equal(api.state.eq.b[1], 12);
  P.advance(0.2);
  const sentEq = last(eng, 'engine').o.eq;
  assert.equal(sentEq.on, true);
  assert.equal(sentEq.b[1], 12);

  // Предупреждение о CORS от движка видно в UI
  page.say({ eq: 'nocors' });
  assert.ok(root.byClass('EfirEqStatus')[0].BHasClass('EfirEqCorsWarn'));

  // Сохранение и удаление пользовательского пресета
  api.setEqPreamp(4);
  api.setEqBand(0, 14);
  api.savePreset('MyBass');
  assert.equal(api.state.eq.saved.length, 1);
  assert.equal(api.state.eq.saved[0].n, 'MyBass');
  assert.equal(api.state.eq.saved[0].b[0], 14);

  api.resetEq();
  assert.equal(api.state.eq.on, false);
  assert.equal(api.state.eq.b[0], 0);

  // Пресет остаётся и применяется обратно, а потом удаляется
  root.byClass('EfirEqSaved')[0].byClass('EfirEqPreset')[0].fire('onactivate');
  assert.equal(api.state.eq.b[0], 14);
  assert.equal(api.state.eq.on, true);
  api.deletePreset();
  assert.equal(api.state.eq.saved.length, 0);
  api.savePreset('MyBass');

  // Сохраняются binds и eq в EfirStore
  P.advance(2.5);
  const store = P.hud.FindChildTraverse('EfirStore');
  P.title(store, 'EFIRS' + JSON.stringify({ t: 'data', a: 0, v: '' }));
  const saved = sent(store, 'store').find((m) => m.o.t === 'set');
  assert.equal(saved.o.d.binds.play, 'key_f8');
  assert.equal(saved.o.d.eq.saved[0].n, 'MyBass');
});
