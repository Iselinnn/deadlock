"use strict";

/*
 * Эфир: радио для Deadlock.
 *
 * Скрипт подключается из base_hud.xml и делает три вещи:
 *  1. добавляет пункт «РАДИО» в меню по Esc;
 *  2. рисует окно со станциями, жанрами, поиском, избранным и громкостью;
 *  3. управляет звуковым движком: веб-страницей с тегом <audio> в панели CitadelHTMLPanel.
 *
 * Строки "__EFIR_...__" подставляет сборка (tools/build.mjs).
 */
(function () {
    var VERSION = "__EFIR_VERSION__";
    var CATALOG = "__EFIR_CATALOG__";
    var SITE = "https://iselinnn.github.io/deadlock/";
    var ENGINE_URL = SITE + "engine.html?v=" + encodeURIComponent(VERSION);
    var STORE_URL = SITE + "store.html?v=" + encodeURIComponent(VERSION);
    var KEY = "efir.v1";
    var PAGE = 60;
    var RESUME_MS = 10 * 60 * 1000;

    var G = (typeof globalThis !== "undefined") ? globalThis : {};
    G.__efirGen = (G.__efirGen || 0) + 1;
    var GEN = G.__efirGen;

    var GENRE_EN = {
        pop: "Pop", rock: "Rock", metal: "Metal", chanson: "Chanson", retro: "Retro",
        dance: "Dance & Electronic", rap: "Rap & Hip-Hop", jazz: "Jazz & Blues",
        classical: "Classical", relax: "Chill & Lounge", talk: "Talk & News",
        kids: "Kids", folk: "Folk & Ethnic", humor: "Comedy", religion: "Religion",
        sport: "Sports", soundtrack: "Soundtracks & Games", regional: "Regional", other: "Other"
    };

    var STR = {
        ru: {
            askLabel: "ЧТОБЫ ВКЛЮЧИТЬ ЗВУК, НАЖМИТЕ НА ЗЕЛЁНУЮ ПОЛОСУ НИЖЕ",
            askStatus: "Нажмите на зелёную полосу выше: без клика игра не включает звук",
            diagHint: "Нет звука: кликните по полосе ниже. Не помогло: приложите снимок этого окна к сообщению об ошибке. ",
            escClick: "нужен клик в окне радио",
            sub: function (n) { return "радио · " + n + " станций"; },
            searchHint: "Поиск станции или города",
            searchHead: "ПОИСК",
            random: "СЛУЧАЙНАЯ",
            muted: "ВЫКЛ",
            autoOn: "Включать при входе в игру: да",
            autoOff: "Включать при входе в игру: нет",
            more: function (n) { return "ПОКАЗАТЬ ЕЩЁ (осталось " + n + ")"; },
            catAll: "Все станции",
            catFav: "Избранное",
            catRec: "Недавние",
            emptyNoCat: "Каталог станций пуст",
            emptySearch: "Ничего не найдено",
            emptyFav: "Нажмите на звезду слева от станции, и она появится здесь",
            emptyRec: "Здесь появятся станции, которые вы включали",
            emptyOther: "Здесь пока пусто",
            stPick: "Выберите станцию из списка",
            stStopped: "Остановлено",
            stNoHttps: "Станция недоступна: игра открывает только https-потоки",
            stEngFail: "Звуковой движок не создан",
            stStarting: "Запуск...",
            stLoadFail: "Страница движка не загружается: нужен интернет и доступ к github.io",
            stLoading: function (s) { return "Загрузка страницы движка, " + s + " с"; },
            stResend: "Движок не отвечает на команды, пробую ещё раз",
            stConnecting: "Подключение...",
            stOnAir: "В эфире",
            stBuffering: "Буферизация...",
            stErrFormat: "Поток не открылся: станция недоступна или формат не подходит",
            stErrDown: "Станция не отвечает",
            stRetryIn: function (s) { return ", повтор через " + s + " с"; },
            storeNone: "нет",
            storeNoReply: "нет ответа",
            storeFail: "сбой ",
            storeOk: "ок",
            storePending: function (a, b) { return "не подтверждено " + a + "/" + b; },
            storeErrDefault: "ошибка",
            storeTooBig: "слишком много данных",
            engFailHud: "нет панели HUD",
            seenOther: "прочее",
            seenEmpty: "(пусто)",
            badResp: function (n) { return "ответ не разобран, знаков " + n; },
            retryNoResp: function (s, seen) { return "нет ответа " + s + " с (" + (seen || "заголовков нет") + ")"; },
            retryBlank: "пустая страница вместо движка",
            retryNoAck: function (seq, ack) { return "команда " + seq + " без ответа, принято " + ack; },
            diagHead: "движок: ",
            diagNotCreated: "не создан",
            diagNotStarted: "не запущен",
            diagNoTitles: "заголовков нет",
            diagTitles: "заголовки: ",
            diagLoading: function (s, t) { return "страница грузится " + s + " с, " + t; },
            diagPage: function (pv, age) { return "страница " + pv + ", " + age + " с"; },
            diagCmds: function (seq, ack, via) { return "; команд " + seq + ", принято " + ack + (via ? " (" + via + ")" : ""); },
            diagAudioAllow: "разрешён",
            diagAudioClick: "нужен клик",
            diagAudioCheck: "проверка",
            diagAudio: function (g, cl) { return "; звук: " + g + ", кликов " + cl; },
            diagFormats: function (c, http) { return "; форматы " + c + (http ? "" : ", без http"); },
            diagAgo: function (s) { return "; ответ " + s + " с назад"; },
            diagLoads: function (l, b) { return "; загрузок " + l + "/" + b; },
            diagFail: "; сбой: ",
            diagEarlier: "; раньше: ",
            diagMemory: "; память: ",
            diagPanel: "; панель: ",
            diagMod: "; мод "
        },
        en: {
            askLabel: "TO ENABLE AUDIO, CLICK THE GREEN BAR BELOW",
            askStatus: "Click the green bar above: the game requires a click for audio",
            diagHint: "No audio: click the bar below. Still silent? Attach a screenshot of this window to a bug report. ",
            escClick: "click in radio window",
            sub: function (n) { return "radio · " + n + (n === 1 ? " station" : " stations"); },
            searchHint: "Search station or city",
            searchHead: "SEARCH",
            random: "RANDOM",
            muted: "MUTED",
            autoOn: "Auto-play on launch: on",
            autoOff: "Auto-play on launch: off",
            more: function (n) { return "SHOW MORE (" + n + " left)"; },
            catAll: "All stations",
            catFav: "Favorites",
            catRec: "Recent",
            emptyNoCat: "Station catalog is empty",
            emptySearch: "Nothing found",
            emptyFav: "Click the star next to a station to add it to favorites",
            emptyRec: "Stations you play will appear here",
            emptyOther: "Nothing here yet",
            stPick: "Select a station from the list",
            stStopped: "Stopped",
            stNoHttps: "Station unavailable: game only allows https streams",
            stEngFail: "Audio engine failed to start",
            stStarting: "Starting...",
            stLoadFail: "Engine page failed to load: check internet and access to github.io",
            stLoading: function (s) { return "Loading audio engine, " + s + "s"; },
            stResend: "Engine not responding, retrying...",
            stConnecting: "Connecting...",
            stOnAir: "On air",
            stBuffering: "Buffering...",
            stErrFormat: "Stream failed: station offline or unsupported format",
            stErrDown: "Station not responding",
            stRetryIn: function (s) { return ", retry in " + s + "s"; },
            storeNone: "none",
            storeNoReply: "no reply",
            storeFail: "error ",
            storeOk: "ok",
            storePending: function (a, b) { return "pending " + a + "/" + b; },
            storeErrDefault: "error",
            storeTooBig: "data too large",
            engFailHud: "no HUD panel",
            seenOther: "other",
            seenEmpty: "(empty)",
            badResp: function (n) { return "unparsed reply, len " + n; },
            retryNoResp: function (s, seen) { return "no reply " + s + "s (" + (seen || "no titles") + ")"; },
            retryBlank: "blank page instead of engine",
            retryNoAck: function (seq, ack) { return "cmd " + seq + " unacked, acked " + ack; },
            diagHead: "engine: ",
            diagNotCreated: "not created",
            diagNotStarted: "not started",
            diagNoTitles: "no titles",
            diagTitles: "titles: ",
            diagLoading: function (s, t) { return "page loading " + s + "s, " + t; },
            diagPage: function (pv, age) { return "page " + pv + ", " + age + "s"; },
            diagCmds: function (seq, ack, via) { return "; cmds " + seq + ", acked " + ack + (via ? " (" + via + ")" : ""); },
            diagAudioAllow: "allowed",
            diagAudioClick: "click needed",
            diagAudioCheck: "checking",
            diagAudio: function (g, cl) { return "; audio: " + g + ", clicks " + cl; },
            diagFormats: function (c, http) { return "; formats " + c + (http ? "" : ", no http"); },
            diagAgo: function (s) { return "; reply " + s + "s ago"; },
            diagLoads: function (l, b) { return "; loads " + l + "/" + b; },
            diagFail: "; fail: ",
            diagEarlier: "; earlier: ",
            diagMemory: "; memory: ",
            diagPanel: "; panel: ",
            diagMod: "; mod "
        }
    };

    function defaultLang() {
        try {
            if (typeof $.Language === "function") {
                var l = String($.Language() || "").toLowerCase();
                if (l) { return l === "russian" ? "ru" : "en"; }
            }
        } catch (e) {}
        return "ru";
    }

    function tr(key, a, b, c) {
        var pack = STR[S && S.lang === "en" ? "en" : "ru"];
        var v = pack[key];
        return typeof v === "function" ? v(a, b, c) : v;
    }

    function genreTitle(g) {
        if (!g) { return ""; }
        return (S && S.lang === "en" && GENRE_EN[g.key]) ? GENRE_EN[g.key] : g.title;
    }

    // ------------------------------------------------------------------
    // Мелочи
    // ------------------------------------------------------------------
    function alive() {
        return G.__efirGen === GEN;
    }

    function log(msg) {
        try { $.Msg("[Efir] " + msg + "\n"); } catch (e) {}
    }

    function valid(p) {
        try {
            return !!p && (typeof p.IsValid !== "function" || p.IsValid());
        } catch (e) {
            return false;
        }
    }

    function later(sec, fn) {
        try {
            return $.Schedule(sec, function () {
                if (!alive()) { return; }
                try { fn(); } catch (e) { log("ошибка: " + e); }
            });
        } catch (e2) {
            return null;
        }
    }

    function mk(type, parent, id, classes) {
        var p = $.CreatePanel(type, parent, id || "");
        if (classes) {
            var a = classes.split(" ");
            for (var i = 0; i < a.length; i++) {
                if (a[i]) { p.AddClass(a[i]); }
            }
        }
        return p;
    }

    function on(p, ev, fn) {
        try {
            p.SetPanelEvent(ev, function () {
                if (!alive()) { return; }
                try { fn(); } catch (e) { log("ошибка в " + ev + ": " + e); }
            });
        } catch (e2) {}
    }

    function cls(p, name, flag) {
        if (!valid(p)) { return; }
        try {
            if (flag) { p.AddClass(name); } else { p.RemoveClass(name); }
        } catch (e) {}
    }

    // Текст для Label: "#..." движок считает ключом локализации, "{...}" переменной диалога.
    function clean(s) {
        return String(s === null || s === undefined ? "" : s)
            .replace(/[\u0000-\u001f]/g, " ")
            .replace(/[{}]/g, "")
            .replace(/^[#\s]+/, "");
    }

    function text(p, t) {
        if (!valid(p)) { return; }
        t = clean(t);
        try {
            if (p.text !== t) { p.text = t; }
        } catch (e) {}
    }

    function norm(s) {
        return String(s || "").toLowerCase().replace(/ё/g, "е")
            .replace(/[^a-z0-9а-я]+/g, " ").replace(/^ +| +$/g, "");
    }

    // UTF-8 + base64url. В Panorama нет btoa, а в хеш адреса безопасно класть только такой алфавит.
    var B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

    function utf8(str) {
        var out = [];
        for (var i = 0; i < str.length; i++) {
            var c = str.charCodeAt(i);
            if (c < 0x80) {
                out.push(c);
            } else if (c < 0x800) {
                out.push(0xC0 | (c >> 6), 0x80 | (c & 63));
            } else if (c >= 0xD800 && c <= 0xDBFF && i + 1 < str.length) {
                var d = str.charCodeAt(++i);
                c = 0x10000 + ((c - 0xD800) << 10) + (d - 0xDC00);
                out.push(0xF0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
            } else {
                out.push(0xE0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
            }
        }
        return out;
    }

    function b64(str) {
        var b = utf8(str);
        var o = "";
        for (var i = 0; i < b.length; i += 3) {
            var n = (b[i] << 16) | ((b[i + 1] || 0) << 8) | (b[i + 2] || 0);
            o += B64.charAt(n >> 18) + B64.charAt((n >> 12) & 63);
            if (i + 1 < b.length) { o += B64.charAt((n >> 6) & 63); }
            if (i + 2 < b.length) { o += B64.charAt(n & 63); }
        }
        return o;
    }

    // ------------------------------------------------------------------
    // Каталог
    // ------------------------------------------------------------------
    var GENRES = [];
    var STATIONS = [];
    var BY_ID = {};

    (function () {
        var c = null;
        try { c = JSON.parse(CATALOG); } catch (e) { log("каталог не прочитан: " + e); }
        if (!c || !c.s || !c.g) { return; }
        var i;
        for (i = 0; i < c.g.length; i++) {
            GENRES.push({ key: c.g[i][0], title: c.g[i][1] });
        }
        for (i = 0; i < c.s.length; i++) {
            var r = c.s[i];
            var raw = r[4] || [];
            var streams = [];
            for (var j = 0; j < raw.length; j++) {
                var x = raw[j];
                if (!x || !x[0]) { continue; }
                var s = { u: x[0], c: x[1] || "" };
                if (x[3] === "i") {
                    s.t = "i";
                    if (x[4]) { s.m = x[4]; }
                } else if (x[3] === "s" && x[4]) {
                    s.t = "s";
                    s.s = x[4];
                    s.o = x[5] || "";
                }
                if (x[6]) { s.h = x[6]; }
                streams.push(s);
            }
            if (!streams.length || BY_ID[r[0]]) { continue; }
            var st = {
                id: String(r[0]),
                name: clean(r[1]),
                g: r[2] || [],
                city: clean(r[3] || ""),
                streams: streams,
                ok: true
            };
            st.hay = norm(st.name + " " + st.city + " " + st.id.replace(/-/g, " "));
            if (st.hay.indexOf("cyberpunk") >= 0) { st.hay += " киберпанк"; }
            if (st.hay.indexOf("gta vi") >= 0) { st.hay += " gta 6 гта 6 гта"; }
            else if (st.hay.indexOf("gta") >= 0) { st.hay += " гта"; }
            STATIONS.push(st);
            BY_ID[st.id] = st;
        }
    })();

    // Станцию можно включить: она есть в каталоге и у неё есть поток, который откроет движок.
    function playable(id) {
        var st = BY_ID[id];
        return !!st && st.ok;
    }

    // ------------------------------------------------------------------
    // Состояние и сохранение
    // ------------------------------------------------------------------
    var S = { vol: 50, muted: false, on: false, last: "", fav: [], rec: [], cat: "all", auto: false, lang: defaultLang(), ts: 0 };
    var hadLocal = false;
    var touched = false;
    var langTouched = false;
    var bootAt = Date.now();

    function idList(a, max) {
        var out = [];
        var seen = {};
        if (!a || !a.length) { return out; }
        for (var i = 0; i < a.length && out.length < max; i++) {
            var v = a[i];
            if (typeof v === "string" && v && v.length < 80 && !seen[v]) {
                seen[v] = 1;
                out.push(v);
            }
        }
        return out;
    }

    function absorb(o) {
        if (!o || typeof o !== "object") { return false; }
        if (typeof o.vol === "number" && o.vol >= 0 && o.vol <= 100) { S.vol = Math.round(o.vol / 5) * 5; }
        if (typeof o.muted === "boolean") { S.muted = o.muted; }
        if (typeof o.last === "string") { S.last = o.last; }
        S.fav = idList(o.fav, 500);
        S.rec = idList(o.rec, 12);
        if (typeof o.cat === "string") { S.cat = o.cat; }
        if (typeof o.auto === "boolean") { S.auto = o.auto; }
        if (o.lang === "ru" || o.lang === "en") { S.lang = o.lang; }
        if (typeof o.ts === "number") { S.ts = o.ts; }
        return true;
    }

    function snapshot() {
        return { v: 1, vol: S.vol, muted: S.muted, last: S.last, fav: S.fav, rec: S.rec, cat: S.cat, auto: S.auto, lang: S.lang, ts: S.ts };
    }

    // localStorage в Panorama живёт, пока запущена игра: этого хватает, чтобы пережить смену карты.
    function loadLocal() {
        try {
            if (typeof localStorage === "undefined" || !localStorage) { return; }
            var raw = localStorage.getItem(KEY);
            if (!raw) { return; }
            var o = JSON.parse(raw);
            if (!absorb(o)) { return; }
            hadLocal = true;
            if (o.on === true && typeof o.hb === "number" && Math.abs(Date.now() - o.hb) < RESUME_MS && playable(S.last)) {
                S.on = true;
            }
        } catch (e) {}
    }

    function saveLocal() {
        try {
            if (typeof localStorage === "undefined" || !localStorage) { return; }
            var o = snapshot();
            o.on = S.on;
            o.hb = Date.now();
            localStorage.setItem(KEY, JSON.stringify(o));
        } catch (e) {}
    }

    var saveSeq = 0;

    function changed() {
        touched = true;
        S.ts = Date.now();
        saveLocal();
        var n = ++saveSeq;
        later(2.0, function () {
            if (n === saveSeq) { storeSave(); }
        });
    }

    // ------------------------------------------------------------------
    // Долгая память: крошечная https-страница, у которой есть свой localStorage
    // ------------------------------------------------------------------
    // Команды странице едут в хеше её адреса, как и движку (см. ниже): "#<номер>.<base64url JSON>".
    var store = {
        panel: null, ready: false, created: 0, seq: 0, acked: 0, sentJson: "", sentAt: 0,
        tries: 0, asks: 0, parts: {}, done: {}, err: ""
    };

    function storeInit() {
        try {
            var ctx = $.GetContextPanel();
            if (!ctx) { return; }
            var p = $.CreatePanel("CitadelHTMLPanel", ctx, "EfirStore");
            p.style.width = "0px";
            p.style.height = "0px";
            p.style.visibility = "collapse";
            p.hittest = false;
            store.panel = p;
            store.created = Date.now();
            $.RegisterEventHandler("HTMLTitle", p, function (x, y) {
                if (!alive() || p !== store.panel) { return; }
                var t = typeof y === "string" ? y : (typeof x === "string" ? x : "");
                try { onStoreTitle(t); } catch (e) { log("хранилище: " + e); }
            });
            // Адрес задаём не сразу: панели нужен кадр, чтобы завести встроенный браузер.
            later(0.5, function () {
                if (p !== store.panel || !valid(p)) { return; }
                try { p.SetURL(STORE_URL); } catch (e) { store.err = String(e); }
            });
        } catch (e2) {
            store.err = String(e2);
            log("хранилище недоступно: " + e2);
        }
    }

    function onStoreTitle(title) {
        if (title.indexOf("EFIRS") === 0) {
            onStoreMessage(title.substring(5));
            return;
        }
        var m = /^EFIRC(\d+):(\d+):(\d+):([\s\S]*)$/.exec(title);
        if (!m) { return; }
        var id = m[1];
        var total = parseInt(m[3], 10);
        var idx = parseInt(m[2], 10);
        // Событие заголовка приходит дважды: уже собранное сообщение второй раз не собираем.
        if (store.done[id] || !(total > 0 && total <= 64 && idx >= 0 && idx < total)) { return; }
        var slot = store.parts[id];
        if (!slot) { slot = store.parts[id] = { got: 0, a: [] }; }
        if (slot.a[idx] === undefined) { slot.got++; }
        slot.a[idx] = m[4];
        if (slot.got === total) {
            delete store.parts[id];
            store.done[id] = 1;
            onStoreMessage(slot.a.join(""));
        }
    }

    function onStoreMessage(json) {
        var msg = null;
        try { msg = JSON.parse(json); } catch (e) { return; }
        if (!msg || typeof msg !== "object") { return; }
        var a = msg.a | 0;
        if (a > store.acked) { store.acked = a; }
        if (msg.t === "err") {
            store.err = clean(msg.e || tr("storeErrDefault")).slice(0, 60);
            return;
        }
        if (msg.t === "saved") {
            if (store.acked >= store.seq) { store.err = ""; }
            return;
        }
        if (msg.t !== "data") { return; }
        if (msg.e) { store.err = clean(msg.e).slice(0, 60); }
        var first = !store.ready;
        store.ready = true;
        if (!first) { return; }
        var o = null;
        try { o = msg.v ? JSON.parse(msg.v) : null; } catch (e2) { o = null; }
        if (o && typeof o === "object") {
            if (!touched && (!hadLocal || (typeof o.ts === "number" && o.ts > S.ts))) {
                var wasOn = S.on;
                absorb(o);
                S.on = wasOn;
                if (!hadLocal && S.auto && playable(S.last) && Date.now() - bootAt < 60000) {
                    resume();
                }
                saveLocal();
                refreshAll();
                engineSync(false);
            } else if (touched && !hadLocal) {
                S.fav = idList(idList(o.fav, 500).concat(S.fav), 500);
                S.rec = idList(S.rec.concat(idList(o.rec, 12)), 12);
                if (!langTouched && (o.lang === "ru" || o.lang === "en")) { S.lang = o.lang; }
                saveLocal();
                refreshAll();
                engineSync(false);
            }
        }
        storeSave();
    }

    function storeCommand(o) {
        var url = STORE_URL + "#" + (store.seq + 1) + "." + b64(JSON.stringify(o));
        // Слишком длинный адрес игра может не принять: лучше не сохранить, чем сломать страницу.
        if (url.length > 28000) {
            store.err = tr("storeTooBig");
            return false;
        }
        store.seq++;
        store.sentAt = Date.now();
        try {
            store.panel.SetURL(url);
        } catch (e) {
            store.err = String(e);
            return false;
        }
        return true;
    }

    function storeSave() {
        if (!store.ready || !valid(store.panel)) { return; }
        var snap = snapshot();
        var json = JSON.stringify(snap);
        if (json === store.sentJson) { return; }
        if (storeCommand({ t: "set", d: snap })) {
            store.sentJson = json;
            store.tries = 0;
        }
    }

    // Раз в пару секунд: страница молчит — просим данные ещё раз; сохранение не подтверждено — повторяем.
    function storeWatch(now) {
        if (!valid(store.panel)) { return; }
        if (!store.ready) {
            if (store.asks < 3 && now - Math.max(store.created, store.sentAt) > 10000) {
                store.asks++;
                storeCommand({ t: "get" });
            }
            return;
        }
        if (store.sentJson && store.acked < store.seq && store.tries < 3 && now - store.sentAt > ACK_MS) {
            store.tries++;
            var snap = snapshot();
            if (storeCommand({ t: "set", d: snap })) { store.sentJson = JSON.stringify(snap); }
        }
    }

    function storeText() {
        if (!valid(store.panel)) { return tr("storeNone") + (store.err ? " (" + store.err + ")" : ""); }
        if (!store.ready) { return tr("storeNoReply"); }
        if (store.err) { return tr("storeFail") + store.err; }
        return store.acked >= store.seq ? tr("storeOk") : tr("storePending", store.acked, store.seq);
    }

    // ------------------------------------------------------------------
    // Звуковой движок
    // ------------------------------------------------------------------
    // С обновления Deadlock 1 октября 2026 года SetURL открывает только https-адреса: javascript:,
    // data: и http: превращаются в about:blank. Поэтому страница движка лежит на GitHub Pages
    // (mod/engine/engine.html), а команды едут в хеше её адреса: "#<номер>.<base64url JSON>".
    // Смена хеша страницу не перезагружает. Страница отвечает через document.title (событие
    // HTMLTitle) и в каждом ответе называет номер последней принятой команды.
    var LOAD_MS = [15000, 30000, 60000];
    var ACK_MS = 4000;
    var GAP_MS = 150;
    var PING_MS = 30000;
    var eng = {
        panel: null, ready: false, created: 0, loads: 0, tries: 0, fail: "", api: "", inWindow: false,
        seq: 0, sentJson: "", sentAt: 0, resent: 0, queued: 0, acked: 0,
        boot: "", boots: 0, n: 0, lastMsg: 0, via: "", gate: 2, clicks: 0, note: "", pv: "",
        seen: {}, blank: false, log: [],
        k: "", st: "idle", title: "", err: "", w: 0, caps: null, http: false
    };
    var playSeq = 0;
    var desiredKey = "";
    var nudgeSeq = 0;

    function newKey(id) {
        playSeq++;
        return id + ":" + playSeq + ":" + (Date.now() % 1000000);
    }

    function seenText() {
        var a = [];
        var k;
        for (k in eng.seen) { a.push(k + "×" + eng.seen[k]); }
        return a.join(", ");
    }

    // Что панель браузера умеет сверх обычной панели: пригодится, если понадобится другой способ.
    function apiOf(p, plain) {
        var base = {};
        var out = [];
        var k;
        try {
            for (k in plain) { base[k] = 1; }
            for (k in p) {
                if (!base[k]) { out.push(k); }
            }
        } catch (e) {}
        out.sort();
        return out.join(" ").slice(0, 300);
    }

    // Встроенный браузер может не перерисовать страницу, пока его не тронуть (на это жалуются
    // авторы других модов): несколько раз чуть меняем прозрачность панели. Размер не трогаем.
    function nudgeStep(n, value) {
        return function () {
            if (n !== nudgeSeq || !isOpen || !eng.inWindow || !valid(eng.panel)) { return; }
            try { eng.panel.style.opacity = value; } catch (e) {}
        };
    }

    function nudge() {
        var n = ++nudgeSeq;
        var times = [0.05, 0.3, 0.8, 1.6];
        for (var i = 0; i < times.length; i++) {
            later(times[i], nudgeStep(n, i % 2 ? "1" : "0.99"));
        }
    }

    // После неудачи со встроенным браузером следующую попытку откладываем, с каждым разом дальше.
    function engineDue(now) {
        return !eng.fail || now - eng.created > Math.min(60000, 3000 * Math.pow(2, eng.tries));
    }

    // Панель со страницей живёт в полосе внутри окна радио: там видно её состояние, и по ней можно
    // кликнуть, если игра не даёт включить звук без клика. Пока окно закрыто, страница работает
    // невидимой. Размер панели не меняем никогда: после смены размера страница остаётся пустой.
    function engineCreate() {
        eng.created = Date.now();
        try {
            build();
            var inWindow = valid(ui.screen);
            var parent = inWindow ? ui.screen : $.GetContextPanel();
            if (!parent) {
                eng.fail = tr("engFailHud");
                eng.tries++;
                return;
            }
            if (valid(eng.panel)) {
                try { eng.panel.DeleteAsync(0); } catch (e) {}
            }
            eng.panel = null;
            eng.ready = false;
            eng.loads++;
            eng.fail = "";
            eng.sentJson = "";
            eng.sentAt = 0;
            eng.resent = 0;
            eng.queued = 0;
            eng.acked = 0;
            eng.boot = "";
            eng.n = 0;
            eng.lastMsg = 0;
            eng.via = "";
            eng.gate = 2;
            eng.clicks = 0;
            eng.note = "";
            eng.seen = {};
            eng.blank = false;
            eng.k = "";
            eng.st = "idle";
            eng.title = "";
            eng.err = "";
            var p = $.CreatePanel("CitadelHTMLPanel", parent, "EfirEngine");
            if (inWindow) {
                p.AddClass("EfirEngine");
                p.hittest = true;
            } else {
                p.style.width = "64px";
                p.style.height = "64px";
                p.style.opacity = "0";
                p.hittest = false;
            }
            eng.panel = p;
            eng.inWindow = inWindow;
            eng.api = apiOf(p, parent);
            $.RegisterEventHandler("HTMLTitle", p, function (x, y) {
                if (!alive() || p !== eng.panel) { return; }
                var t = typeof y === "string" ? y : (typeof x === "string" ? x : "");
                try { onEngineTitle(t); } catch (e) { log("движок: " + e); }
            });
            // Адрес задаём не сразу: панели нужен кадр, чтобы завести встроенный браузер. Первая
            // команда едет прямо в нём: слать её отдельно, пока страница грузится, нельзя, новый
            // адрес оборвал бы загрузку.
            later(0.5, function () {
                if (p !== eng.panel || !valid(p)) { return; }
                engineSend();
            });
        } catch (e3) {
            eng.fail = String(e3);
            eng.tries++;
            log("движок не создан: " + e3);
        }
        refreshNow();
    }

    function engineEnsure() {
        if (!valid(eng.panel) && engineDue(Date.now())) { engineCreate(); }
    }

    function engineRetry(why) {
        eng.log.push(why);
        if (eng.log.length > 4) { eng.log.shift(); }
        eng.tries++;
        engineCreate();
    }

    // Потоки, которые страница на https сможет открыть: остальные незачем возить в адресе.
    function streamsFor(st) {
        var out = [];
        for (var i = 0; i < st.streams.length; i++) {
            var x = st.streams[i];
            if (eng.http || /^https:/i.test(x.u) || /^https:/i.test(x.h || "")) { out.push(x); }
        }
        return out.length ? out : st.streams;
    }

    function desired() {
        var st = S.on ? BY_ID[S.last] : null;
        return {
            k: st ? desiredKey : "",
            u: st ? streamsFor(st) : [],
            v: S.vol / 100,
            m: !!S.muted,
            p: !!st,
            lg: S.lang
        };
    }

    function engineSend() {
        if (!valid(eng.panel)) { return; }
        var json = JSON.stringify(desired());
        eng.seq++;
        eng.sentJson = json;
        eng.sentAt = Date.now();
        eng.queued = 0;
        try {
            eng.panel.SetURL(ENGINE_URL + "#" + eng.seq + "." + b64(json));
        } catch (e) {
            eng.fail = String(e);
        }
    }

    function engineSync(force) {
        if (S.on) { engineEnsure(); }
        // До первого ответа страницы ничего не шлём: новый адрес оборвал бы её загрузку.
        if (!valid(eng.panel) || !eng.ready) { return; }
        if (!force && JSON.stringify(desired()) === eng.sentJson) { return; }
        var gap = Date.now() - eng.sentAt;
        if (gap >= 0 && gap < GAP_MS) {
            // Частые команды (громкость) придерживаем: следом уйдёт одно, самое свежее состояние.
            var first = !eng.queued;
            eng.queued = (force || eng.queued === 2) ? 2 : 1;
            if (first) {
                later((GAP_MS - gap) / 1000 + 0.02, function () {
                    var again = eng.queued;
                    eng.queued = 0;
                    if (again) { engineSync(again === 2); }
                });
            }
            return;
        }
        engineSend();
    }

    // Заголовки, которые не стали ответом страницы, считаем для строки диагностики.
    function sawTitle(key) {
        var kinds = 0;
        var k;
        for (k in eng.seen) { kinds++; }
        if (eng.seen[key] === undefined && kinds >= 6) { key = tr("seenOther"); }
        eng.seen[key] = (eng.seen[key] || 0) + 1;
        refreshNow();
    }

    function onEngineTitle(t) {
        if (t.indexOf("EFIR{") !== 0) {
            // Чужой заголовок: имя страницы, пока она грузится, или about:blank, если игра не пустила
            // адрес.
            if (t === "about:blank" && eng.ready) { eng.blank = true; }
            sawTitle(t.slice(0, 24) || tr("seenEmpty"));
            return;
        }
        var m = null;
        try { m = JSON.parse(t.substring(4)); } catch (e) { m = null; }
        if (!m || typeof m !== "object") {
            // Ответ страницы не разобрался: похоже, заголовок дошёл до игры не целиком.
            sawTitle(tr("badResp", t.length));
            return;
        }
        var b = String(m.b || "");
        var n = m.n | 0;
        eng.lastMsg = Date.now();
        eng.blank = false;
        // Событие приходит дважды на один заголовок, а старый ответ может догнать новый.
        if (eng.ready && b === eng.boot && n <= eng.n) { return; }
        var fresh = !eng.ready || b !== eng.boot;
        var wasGate = eng.gate;
        var wasClicks = fresh ? 0 : eng.clicks;
        if (fresh) { eng.boots++; }
        eng.ready = true;
        eng.tries = 0;
        eng.boot = b;
        eng.n = n;
        eng.acked = m.a | 0;
        eng.via = clean(m.q || "").slice(0, 4);
        eng.gate = m.g === 0 ? 0 : (m.g === 1 ? 1 : 2);
        eng.clicks = m.cl | 0;
        eng.note = clean(m.d || "").slice(0, 120);
        eng.pv = clean(m.pv || "").slice(0, 24);
        eng.k = String(m.k || "");
        eng.st = String(m.s || "idle");
        eng.title = clean(m.t || "");
        eng.err = String(m.e || "");
        eng.w = m.w | 0;
        if (eng.acked >= eng.seq) { eng.resent = 0; }
        var http = !!m.x;
        if ((typeof m.c === "string" && m.c !== eng.caps) || http !== eng.http) {
            if (typeof m.c === "string") { eng.caps = m.c; }
            eng.http = http;
            applyCaps();
        }
        if (fresh) {
            // Страница загрузилась заново: первая команда была в её адресе. Если она её не увидела
            // или состояние с тех пор изменилось, шлём ещё раз.
            if (eng.acked < eng.seq || JSON.stringify(desired()) !== eng.sentJson) { engineSync(true); }
            nudge();
        }
        if (isOpen && (eng.clicks > wasClicks || (wasGate === 1 && eng.gate === 0))) {
            // Клик по странице забирает клавиатуру себе: возвращаем её окну, чтобы работал Esc.
            later(0.05, function () {
                try {
                    if (isOpen && valid(ui.win)) { ui.win.SetFocus(); }
                } catch (e2) {}
            });
        }
        refreshNow();
    }

    // Какие станции показывать. Страница движка открыта по https, поэтому у станции должен быть
    // хотя бы один https-поток, а когда страница сообщит, какие форматы умеет, ещё и понятный формат.
    function applyCaps() {
        var caps = (typeof eng.caps === "string" && eng.caps.indexOf("m") >= 0) ? eng.caps : null;
        var dirty = false;
        for (var i = 0; i < STATIONS.length; i++) {
            var st = STATIONS[i];
            var ok = false;
            for (var j = 0; j < st.streams.length; j++) {
                var c = st.streams[j].c;
                var secure = /^https:/i.test(st.streams[j].u) || /^https:/i.test(st.streams[j].h || "");
                if ((!caps || !c || caps.indexOf(c) >= 0) && (eng.http || secure)) { ok = true; break; }
            }
            if (st.ok !== ok) { st.ok = ok; dirty = true; }
        }
        if (dirty) { refreshAll(); }
    }

    // Раз в две секунды: страница не загрузилась — создаём панель заново (всё реже); команда не
    // подтверждена — повторяем под новым номером, потом пересоздаём панель; давно тихо — проверяем
    // связь командой. По молчанию страницу мёртвой не считаем: у невидимой страницы таймеры редкие,
    // а подтверждение команды от таймеров не зависит.
    function watch() {
        var now = Date.now();
        var need = S.on || isOpen;
        if (!valid(eng.panel)) {
            if (need && engineDue(now)) { engineCreate(); }
        } else if (!eng.ready) {
            if (need && now - eng.created > LOAD_MS[Math.min(eng.tries, LOAD_MS.length - 1)]) {
                engineRetry(tr("retryNoResp", Math.round((now - eng.created) / 1000), seenText()));
            }
        } else if (eng.blank) {
            if (need) { engineRetry(tr("retryBlank")); }
        } else {
            engineSync(false);
            if (eng.acked < eng.seq) {
                if (now - eng.sentAt > ACK_MS) {
                    if (eng.resent < 2) {
                        eng.resent++;
                        engineSend();
                    } else if (isOpen || !isLive()) {
                        engineRetry(tr("retryNoAck", eng.seq, eng.acked));
                    }
                }
            } else if (need && now - Math.max(eng.lastMsg, eng.sentAt) > (isOpen ? 10000 : PING_MS)) {
                engineSend();
            }
        }
        storeWatch(now);
        later(2.0, watch);
    }

    function beat() {
        if (S.on) { saveLocal(); }
        later(20.0, beat);
    }

    // ------------------------------------------------------------------
    // Действия
    // ------------------------------------------------------------------
    function resume() {
        if (!playable(S.last)) { return; }
        S.on = true;
        desiredKey = newKey(S.last);
        engineSync(false);
    }

    function play(id) {
        var st = BY_ID[id];
        if (!st) { return; }
        S.last = id;
        S.on = true;
        desiredKey = newKey(id);
        var rec = [id];
        for (var i = 0; i < S.rec.length && rec.length < 12; i++) {
            if (S.rec[i] !== id) { rec.push(S.rec[i]); }
        }
        S.rec = rec;
        changed();
        engineSync(false);
        refreshCounts();
        markRows();
        refreshNow();
    }

    function stop() {
        if (!S.on) { return; }
        S.on = false;
        changed();
        engineSync(false);
        markRows();
        refreshNow();
    }

    function toggle() {
        if (S.on) {
            stop();
        } else if (playable(S.last)) {
            play(S.last);
        } else {
            random();
        }
    }

    function step(delta) {
        var list = view.length ? view : stationsOf("all");
        if (!list.length) { return; }
        var at = -1;
        for (var i = 0; i < list.length; i++) {
            if (list[i].id === S.last) { at = i; break; }
        }
        var next = at < 0 ? 0 : (at + delta + list.length) % list.length;
        play(list[next].id);
    }

    function random() {
        var list = view.length > 1 ? view : stationsOf("all");
        if (!list.length) { return; }
        var st = list[Math.floor(Math.random() * list.length)];
        if (list.length > 1 && st.id === S.last) {
            st = list[(list.indexOf(st) + 1) % list.length];
        }
        play(st.id);
    }

    function setVol(v) {
        v = Math.max(0, Math.min(100, Math.round(v / 5) * 5));
        if (v === S.vol && !S.muted) { return; }
        S.vol = v;
        S.muted = false;
        changed();
        engineSync(false);
        refreshVol();
    }

    function toggleMute() {
        S.muted = !S.muted;
        changed();
        engineSync(false);
        refreshVol();
    }

    function isFav(id) {
        return S.fav.indexOf(id) >= 0;
    }

    function toggleFav(id) {
        var at = S.fav.indexOf(id);
        if (at >= 0) {
            S.fav.splice(at, 1);
        } else {
            S.fav.unshift(id);
        }
        changed();
        refreshCounts();
        if (S.cat === "fav") {
            renderList();
        } else {
            cls(rows[id], "EfirFav", at < 0);
        }
    }

    function toggleAuto() {
        S.auto = !S.auto;
        changed();
        refreshAuto();
    }

    function setCat(id) {
        if (S.cat === id) { return; }
        S.cat = id;
        changed();
        markCats();
        renderList();
    }

    function setLang(l) {
        if (l !== "ru" && l !== "en") { return; }
        langTouched = true;
        if (S.lang === l) { return; }
        S.lang = l;
        changed();
        buildCats();
        refreshAll();
        engineSync(false);
    }

    // ------------------------------------------------------------------
    // Списки
    // ------------------------------------------------------------------
    var ui = {};
    var isOpen = false;
    var openedAt = 0;
    var escSeen = false;
    var view = [];
    var shown = 0;
    var rows = {};
    var marked = "";
    var query = "";
    var cats = [];

    function stationsOf(cat) {
        var out = [];
        var i;
        var st;
        if (cat === "fav" || cat === "rec") {
            var a = cat === "fav" ? S.fav : S.rec;
            for (i = 0; i < a.length; i++) {
                st = BY_ID[a[i]];
                if (st && st.ok) { out.push(st); }
            }
            return out;
        }
        var gi = cat.charAt(0) === "g" ? parseInt(cat.substring(1), 10) : -1;
        for (i = 0; i < STATIONS.length; i++) {
            st = STATIONS[i];
            if (!st.ok) { continue; }
            if (gi < 0 || st.g.indexOf(gi) >= 0) { out.push(st); }
        }
        return out;
    }

    function buildCats() {
        var counts = [];
        var total = 0;
        var i;
        for (i = 0; i < GENRES.length; i++) { counts.push(0); }
        for (i = 0; i < STATIONS.length; i++) {
            var st = STATIONS[i];
            if (!st.ok) { continue; }
            total++;
            for (var j = 0; j < st.g.length; j++) {
                if (counts[st.g[j]] !== undefined) { counts[st.g[j]]++; }
            }
        }
        cats = [
            { id: "all", title: tr("catAll"), n: total },
            { id: "fav", title: tr("catFav"), n: stationsOf("fav").length },
            { id: "rec", title: tr("catRec"), n: stationsOf("rec").length }
        ];
        for (i = 0; i < GENRES.length; i++) {
            if (counts[i] > 0) { cats.push({ id: "g" + i, title: genreTitle(GENRES[i]), n: counts[i] }); }
        }
        var known = false;
        for (i = 0; i < cats.length; i++) {
            if (cats[i].id === S.cat) { known = true; }
        }
        if (!known) { S.cat = "all"; }
    }

    function catTitle(id) {
        for (var i = 0; i < cats.length; i++) {
            if (cats[i].id === id) { return cats[i].title; }
        }
        return "";
    }

    function computeView() {
        var base = stationsOf(S.cat);
        var q = norm(query);
        if (!q) {
            view = base;
            return;
        }
        var a = [];
        var b = [];
        var c = [];
        for (var i = 0; i < base.length; i++) {
            var st = base[i];
            var p = st.hay.indexOf(q);
            if (p < 0) { continue; }
            if (p === 0) { a.push(st); } else if (st.hay.charAt(p - 1) === " ") { b.push(st); } else { c.push(st); }
        }
        view = a.concat(b, c);
    }

    function metaOf(st) {
        var g = st.g.length && GENRES[st.g[0]] ? genreTitle(GENRES[st.g[0]]) : "";
        if (st.city && g) { return st.city + " · " + g; }
        return st.city || g;
    }

    function renderCats() {
        if (!valid(ui.cats)) { return; }
        buildCats();
        ui.cats.RemoveAndDeleteChildren();
        ui.catBtns = {};
        ui.catCounts = {};
        for (var i = 0; i < cats.length; i++) {
            (function (c, n) {
                if (n === 3) { mk("Panel", ui.cats, "", "EfirCatSep"); }
                var b = mk("Button", ui.cats, "", "EfirCat");
                text(mk("Label", b, "", "EfirCatName"), c.title);
                var cnt = mk("Label", b, "", "EfirCatCount");
                text(cnt, String(c.n));
                on(b, "onactivate", function () { setCat(c.id); });
                ui.catBtns[c.id] = b;
                ui.catCounts[c.id] = cnt;
            })(cats[i], i);
        }
        markCats();
    }

    function markCats() {
        if (!ui.catBtns) { return; }
        for (var id in ui.catBtns) {
            cls(ui.catBtns[id], "EfirCatOn", id === S.cat);
        }
    }

    function refreshCounts() {
        if (!ui.catCounts) { return; }
        text(ui.catCounts.fav, String(stationsOf("fav").length));
        text(ui.catCounts.rec, String(stationsOf("rec").length));
    }

    function emptyText() {
        if (!STATIONS.length) { return tr("emptyNoCat"); }
        if (norm(query)) { return tr("emptySearch"); }
        if (S.cat === "fav") { return tr("emptyFav"); }
        if (S.cat === "rec") { return tr("emptyRec"); }
        return tr("emptyOther");
    }

    function addRow(st) {
        var row = mk("Panel", ui.list, "", "EfirRow");
        var star = mk("Button", row, "", "EfirStar");
        mk("Panel", star, "", "EfirStarIcon");
        var main = mk("Button", row, "", "EfirRowMain");
        text(mk("Label", main, "", "EfirRowName"), st.name);
        text(mk("Label", main, "", "EfirRowMeta"), metaOf(st));
        if (isFav(st.id)) { row.AddClass("EfirFav"); }
        on(star, "onactivate", function () { toggleFav(st.id); });
        on(main, "onactivate", function () {
            if (S.on && S.last === st.id) { stop(); } else { play(st.id); }
        });
        rows[st.id] = row;
    }

    function addRows(n) {
        if (valid(ui.more)) {
            try { ui.more.DeleteAsync(0); } catch (e) {}
        }
        ui.more = null;
        var end = Math.min(view.length, shown + n);
        for (; shown < end; shown++) { addRow(view[shown]); }
        if (shown < view.length) {
            ui.more = mk("Button", ui.list, "", "EfirMore");
            text(mk("Label", ui.more, "", "EfirMoreLabel"), tr("more", view.length - shown));
            on(ui.more, "onactivate", function () { addRows(PAGE * 2); markRows(); });
        }
    }

    function renderList() {
        if (!valid(ui.list)) { return; }
        computeView();
        ui.list.RemoveAndDeleteChildren();
        rows = {};
        shown = 0;
        marked = "";
        ui.more = null;
        text(ui.head, (norm(query) ? tr("searchHead") : catTitle(S.cat).toUpperCase()) + ": " + view.length);
        if (!view.length) {
            text(mk("Label", ui.list, "", "EfirEmpty"), emptyText());
            return;
        }
        addRows(PAGE);
        markRows();
        try { ui.list.ScrollToTop(); } catch (e) {}
    }

    function markRows() {
        if (marked && rows[marked]) {
            cls(rows[marked], "EfirRowOn", false);
            cls(rows[marked], "EfirRowLast", false);
        }
        marked = S.last;
        if (rows[marked]) {
            cls(rows[marked], "EfirRowOn", S.on);
            cls(rows[marked], "EfirRowLast", !S.on);
        }
    }

    function onSearch() {
        if (!valid(ui.search)) { return; }
        var t = "";
        try { t = String(ui.search.text || ""); } catch (e) {}
        if (t === query) { return; }
        var was = norm(query);
        query = t;
        cls(ui.searchBox, "EfirHasQuery", !!t);
        if (norm(t) === was) { return; }
        if (!was && S.cat !== "all") {
            S.cat = "all";
            markCats();
        }
        renderList();
    }

    // ------------------------------------------------------------------
    // Статус и обновление интерфейса
    // ------------------------------------------------------------------
    function statusText() {
        var st = BY_ID[S.last];
        if (!st) { return tr("stPick"); }
        if (!S.on) { return st.ok ? tr("stStopped") : tr("stNoHttps"); }
        if (!valid(eng.panel)) { return eng.fail ? tr("stEngFail") : tr("stStarting"); }
        if (!eng.ready) {
            if (eng.tries > 0) { return tr("stLoadFail"); }
            return tr("stLoading", Math.round((Date.now() - eng.created) / 1000));
        }
        if (eng.gate === 1) { return tr("askStatus"); }
        if (eng.k !== desiredKey) {
            return eng.resent > 0 ? tr("stResend") : tr("stConnecting");
        }
        if (eng.st === "playing") { return eng.title || tr("stOnAir"); }
        if (eng.st === "buffering") { return tr("stBuffering"); }
        if (eng.st === "retry") {
            // Отказ в самом начале браузер не различает: станция недоступна или формат не тот.
            return tr(eng.err === "format" ? "stErrFormat" : "stErrDown") + tr("stRetryIn", Math.max(1, eng.w));
        }
        return tr("stConnecting");
    }

    function isLive() {
        return S.on && eng.ready && eng.k === desiredKey && eng.st === "playing";
    }

    // Игра не даёт странице включить звук, пока по ней не кликнут.
    function needClick() {
        return eng.ready && eng.gate === 1;
    }

    // Строка для отчёта о неполадке: по ней видно, на каком шаге остановился звук.
    function diagText() {
        var now = Date.now();
        var age = Math.round((now - eng.created) / 1000);
        var seen = seenText();
        var s = tr("diagHead");
        if (!valid(eng.panel)) {
            s += tr(eng.fail ? "diagNotCreated" : "diagNotStarted");
        } else if (!eng.ready) {
            s += tr("diagLoading", age, seen ? tr("diagTitles") + seen : tr("diagNoTitles"));
        } else {
            var audioGate = eng.gate === 0 ? tr("diagAudioAllow") : (eng.gate === 1 ? tr("diagAudioClick") : tr("diagAudioCheck"));
            s += tr("diagPage", eng.pv || "?", age) +
                tr("diagCmds", eng.seq, eng.acked, eng.via) +
                tr("diagAudio", audioGate, eng.clicks) +
                "; " + eng.st + (eng.err ? " [" + eng.err + "]" : "") +
                tr("diagFormats", eng.caps || "?", eng.http) +
                "; " + (eng.note || "-") +
                tr("diagAgo", Math.round((now - eng.lastMsg) / 1000));
            if (seen && seen !== "efir×1") { s += "; " + tr("diagTitles") + seen; }
        }
        if (eng.loads > 1 || eng.boots > 1) { s += tr("diagLoads", eng.loads, eng.boots); }
        if (eng.fail) { s += tr("diagFail") + eng.fail; }
        if (eng.log.length) { s += tr("diagEarlier") + eng.log.join(" | "); }
        s += tr("diagMemory") + storeText();
        if (eng.api && (!eng.ready || eng.gate === 1)) { s += tr("diagPanel") + eng.api; }
        return s + tr("diagMod") + VERSION;
    }

    function refreshNow() {
        var st = BY_ID[S.last];
        var live = isLive();
        var ask = needClick();
        if (valid(ui.esc)) {
            cls(ui.esc, "EfirOn", S.on && !!st);
            cls(ui.esc, "EfirLive", live);
            text(ui.escStation, S.on && st ? (ask ? tr("escClick") : st.name) : "");
        }
        if (!valid(ui.root)) { return; }
        if (ask !== ui.ask) {
            ui.ask = ask;
            cls(ui.win, "EfirAsk", ask);
            nudge();
        }
        text(ui.nowName, st ? st.name : "DL Radio");
        text(ui.nowStatus, statusText());
        text(ui.diag, tr("diagHint") + diagText());
        cls(ui.foot, "EfirOn", S.on && !!st);
        cls(ui.foot, "EfirLive", live);
        cls(ui.foot, "EfirHint", S.on && ask);
        cls(ui.foot, "EfirTrouble", S.on && !ask && (eng.st === "retry" || (!eng.ready && eng.tries > 0)));
    }

    function refreshVol() {
        if (!valid(ui.root)) { return; }
        try { ui.volFill.style.width = (S.muted ? 0 : S.vol) + "%"; } catch (e) {}
        text(ui.volLabel, S.muted ? tr("muted") : S.vol + "%");
        cls(ui.vol, "EfirMuted", S.muted || S.vol === 0);
    }

    function refreshAuto() {
        text(ui.autoLabel, tr(S.auto ? "autoOn" : "autoOff"));
        cls(ui.auto, "EfirAutoOn", S.auto);
    }

    function refreshLang() {
        if (!valid(ui.root)) { return; }
        cls(ui.langRu, "EfirLangOn", S.lang === "ru");
        cls(ui.langEn, "EfirLangOn", S.lang === "en");
        text(ui.searchHint, tr("searchHint"));
        text(ui.askLabel, tr("askLabel"));
        text(ui.randomLabel, tr("random"));
    }

    function refreshAll() {
        if (!valid(ui.root)) { refreshNow(); return; }
        refreshLang();
        text(ui.sub, tr("sub", stationsOf("all").length));
        renderCats();
        renderList();
        refreshVol();
        refreshAuto();
        refreshNow();
    }

    // ------------------------------------------------------------------
    // Окно
    // ------------------------------------------------------------------
    function iconButton(parent, classes, iconClass, fn) {
        var b = mk("Button", parent, "", classes);
        mk("Panel", b, "", iconClass);
        on(b, "onactivate", fn);
        return b;
    }

    function textButton(parent, classes, label, fn) {
        var b = mk("Button", parent, "", classes);
        var l = mk("Label", b, "", "EfirBtnLabel");
        text(l, label);
        on(b, "onactivate", fn);
        return { btn: b, label: l };
    }

    function langButton(parent, label, code) {
        var b = mk("Button", parent, code === "ru" ? "EfirLangRu" : "EfirLangEn", "EfirLangBtn");
        text(mk("Label", b, "", "EfirLangLabel"), label);
        on(b, "onactivate", function () { setLang(code); });
        return b;
    }

    function stepButton(parent, plus, fn) {
        var b = mk("Button", parent, "", "EfirStep");
        mk("Panel", b, "", "EfirStepH").hittest = false;
        if (plus) { mk("Panel", b, "", "EfirStepV").hittest = false; }
        on(b, "onactivate", fn);
        return b;
    }

    function build() {
        if (valid(ui.root)) { return; }
        var ctx = $.GetContextPanel();
        if (!ctx) { return; }

        var root = mk("Panel", ctx, "EfirRoot", "EfirRoot");
        root.style.visibility = "collapse";
        root.hittest = true;

        var back = mk("Panel", root, "EfirBackdrop", "EfirBackdrop");
        back.hittest = true;
        on(back, "onactivate", close);
        on(back, "oncancel", close);

        var win = mk("Panel", root, "EfirWindow", "EfirWindow");
        win.hittest = true;
        try { win.canfocus = true; } catch (e) {}
        on(win, "onactivate", function () {
            try { win.SetFocus(); } catch (e) {}
        });
        on(win, "oncancel", close);
        on(root, "oncancel", close);
        try {
            $.RegisterEventHandler("Cancelled", win, function () { if (alive()) { close(); } });
            $.RegisterEventHandler("Cancelled", root, function () { if (alive()) { close(); } });
        } catch (e2) {}
        try {
            if (typeof $.RegisterKeyBind === "function") {
                $.RegisterKeyBind(win, "key_escape", function () { if (alive() && isOpen) { close(); } });
            }
        } catch (e3) {}

        // Шапка
        var head = mk("Panel", win, "", "EfirHeader");
        text(mk("Label", head, "", "EfirTitle"), "DL Radio");
        var sub = mk("Label", head, "", "EfirSubtitle");
        mk("Panel", head, "", "EfirSpacer");
        var langBox = mk("Panel", head, "EfirLang", "EfirLang");
        var langRu = langButton(langBox, "RU", "ru");
        var langEn = langButton(langBox, "EN", "en");
        mk("Panel", head, "", "EfirSpacer");
        var searchBox = mk("Panel", head, "", "EfirSearchBox");
        mk("Panel", searchBox, "", "EfirSearchIcon");
        var search = null;
        var hint = null;
        try {
            search = $.CreatePanel("TextEntry", searchBox, "EfirSearch");
            search.AddClass("EfirSearch");
            try { search.SetMaxChars(40); } catch (e4) {}
            on(search, "oncancel", close);
            on(search, "ontextentrychange", onSearch);
            hint = mk("Label", searchBox, "", "EfirSearchHint");
            hint.hittest = false;
            iconButton(searchBox, "EfirSearchClear", "EfirSearchClearIcon", function () {
                try { search.text = ""; } catch (e) {}
                onSearch();
            });
        } catch (e5) {
            log("поле поиска не создано: " + e5);
            search = null;
        }
        iconButton(head, "EfirClose", "EfirCloseIcon", close);

        // Середина
        var body = mk("Panel", win, "", "EfirBody");
        var left = mk("Panel", body, "", "EfirLeft");
        var catsPanel = mk("Panel", left, "", "EfirCats");
        var auto = mk("Button", left, "", "EfirAuto");
        mk("Panel", auto, "", "EfirAutoBox");
        var autoLabel = mk("Label", auto, "", "EfirAutoLabel");
        on(auto, "onactivate", toggleAuto);
        var right = mk("Panel", body, "", "EfirRight");
        var listHead = mk("Label", right, "", "EfirListHead");
        var list = mk("Panel", right, "EfirList", "EfirList");

        // Строка диагностики, под ней полоса движка: страница пишет в ней своё состояние, а если
        // игра не даёт включить звук без клика, становится большой зелёной кнопкой. Полоса стоит
        // прямо над подвалом, чтобы не двигаться, когда строка диагностики меняет высоту.
        var diag = mk("Label", win, "", "EfirDiag");
        var askLabel = mk("Label", win, "", "EfirAskLabel");
        var screen = mk("Panel", win, "", "EfirScreen");

        // Подвал
        var foot = mk("Panel", win, "", "EfirFooter");
        iconButton(foot, "EfirPlay", "EfirPlayIcon", toggle);
        var now = mk("Panel", foot, "", "EfirNow");
        var nowName = mk("Label", now, "", "EfirNowName");
        var nowStatus = mk("Label", now, "", "EfirNowStatus");
        var nav = mk("Panel", foot, "", "EfirNav");
        iconButton(nav, "EfirNavBtn", "EfirPrevIcon", function () { step(-1); });
        iconButton(nav, "EfirNavBtn", "EfirNextIcon", function () { step(1); });
        var randBtn = textButton(nav, "EfirRandom", tr("random"), random);
        var vol = mk("Panel", foot, "", "EfirVol");
        iconButton(vol, "EfirMute", "EfirMuteIcon", toggleMute);
        stepButton(vol, false, function () { setVol((S.muted ? 0 : S.vol) - 5); });
        var track = mk("Panel", vol, "", "EfirVolTrack");
        var volFill = mk("Panel", track, "", "EfirVolFill");
        var slices = mk("Panel", track, "", "EfirVolSlices");
        for (var i = 0; i < 20; i++) {
            (function (n) {
                var s = mk("Panel", slices, "", "EfirVolSlice");
                on(s, "onactivate", function () { setVol((n + 1) * 5); });
            })(i);
        }
        stepButton(vol, true, function () { setVol((S.muted ? 0 : S.vol) + 5); });
        var volLabel = mk("Label", vol, "", "EfirVolLabel");

        ui.root = root;
        ui.win = win;
        ui.sub = sub;
        ui.langRu = langRu;
        ui.langEn = langEn;
        ui.searchBox = searchBox;
        ui.search = search;
        ui.searchHint = hint;
        ui.cats = catsPanel;
        ui.auto = auto;
        ui.autoLabel = autoLabel;
        ui.diag = diag;
        ui.askLabel = askLabel;
        ui.screen = screen;
        ui.head = listHead;
        ui.list = list;
        ui.foot = foot;
        ui.nowName = nowName;
        ui.nowStatus = nowStatus;
        ui.randomLabel = randBtn.label;
        ui.vol = vol;
        ui.volFill = volFill;
        ui.volLabel = volLabel;

        refreshAll();
    }

    function topRoot() {
        var root = $.GetContextPanel();
        for (var i = 0; i < 40 && root && root.GetParent && root.GetParent(); i++) {
            root = root.GetParent();
        }
        return root;
    }

    function escMenuOpen() {
        try {
            var root = topRoot();
            if (!valid(ui.escMenu) && root && root.FindChildTraverse) {
                ui.escMenu = root.FindChildTraverse("EscapeMenu");
            }
            var p = valid(ui.escMenu) ? ui.escMenu : null;
            if (!p) { return false; }
            for (var i = 0; p && i < 16; i++) {
                if (p.BHasClass && p.BHasClass("ShowEscapeMenu")) {
                    escSeen = true;
                    return true;
                }
                p = p.GetParent ? p.GetParent() : null;
            }
        } catch (e) {}
        return false;
    }

    function setEscapeBackground(active) {
        try {
            var root = topRoot();
            var bg = root && root.FindChildTraverse ? root.FindChildTraverse("EscapeBackground") : null;
            if (bg) { bg.SetAttributeString("hittest", active ? "true" : "false"); }
        } catch (e) {}
    }

    function poll() {
        if (!isOpen) { return; }
        if (Date.now() - openedAt > 300) {
            var open = escMenuOpen();
            if (!open && escSeen) {
                close();
                return;
            }
        }
        onSearch();
        refreshNow();
        later(0.25, poll);
    }

    function open() {
        build();
        if (!valid(ui.root)) { return; }
        isOpen = true;
        openedAt = Date.now();
        escSeen = false;
        escMenuOpen();
        ui.root.style.visibility = "visible";
        ui.root.AddClass("EfirOpen");
        ui.root.hittest = true;
        setEscapeBackground(false);
        try { ui.win.SetFocus(); } catch (e) {}
        engineEnsure();
        if (eng.ready) {
            // Проверяем связь со страницей сразу, а не когда игрок уже выбрал станцию.
            eng.resent = 0;
            engineSend();
        }
        nudge();
        markRows();
        refreshVol();
        refreshNow();
        poll();
    }

    function close() {
        if (!isOpen) { return; }
        isOpen = false;
        if (valid(ui.root)) {
            ui.root.style.visibility = "collapse";
            ui.root.RemoveClass("EfirOpen");
            ui.root.hittest = false;
        }
        setEscapeBackground(true);
        try {
            if (valid(ui.esc)) { ui.esc.SetFocus(); }
        } catch (e) {}
    }

    // ------------------------------------------------------------------
    // Пункт «РАДИО» в меню по Esc
    // ------------------------------------------------------------------
    function ensureEscButton() {
        if (valid(ui.esc)) { return; }
        var root = topRoot();
        if (!root || !root.FindChildTraverse) { return; }
        var stale = root.FindChildTraverse("EfirEscBtn");
        if (stale) {
            try { stale.DeleteAsync(0); } catch (e) {}
            return;
        }
        var menu = root.FindChildTraverse("EscapeMenu") || root;
        var sub = menu.FindChildTraverse("SubOptions");
        var settings = sub ? sub.FindChildTraverse("settings") : null;
        var row = settings && settings.GetParent ? settings.GetParent() : null;
        var parent = row || sub || menu.FindChildTraverse("Menu");
        if (!parent) { return; }

        var btn = mk("Button", parent, "EfirEscBtn", "nav_menu_item minor EfirEscBtn");
        if (!row) { btn.AddClass("EfirEscAlone"); }
        var eq = mk("Panel", btn, "EfirEq", "EfirEq");
        mk("Panel", eq, "", "EfirEqBar EfirEqA");
        mk("Panel", eq, "", "EfirEqBar EfirEqB");
        mk("Panel", eq, "", "EfirEqBar EfirEqC");
        text(mk("Label", btn, "EfirEscLabel", "menuButtonLabel EfirEscLabel"), "DL Radio");
        var station = mk("Label", btn, "EfirEscStation", "EfirEscStation");
        on(btn, "onactivate", function () {
            if (isOpen) { close(); } else { open(); }
        });
        if (!row && sub) {
            try {
                var quit = sub.FindChildTraverse("quit");
                if (quit) { sub.MoveChildBefore(btn, quit); }
            } catch (e2) {}
        }
        ui.esc = btn;
        ui.escStation = station;
        refreshNow();
        log("пункт «DL Radio» добавлен в меню");
    }

    function escLoop() {
        try { ensureEscButton(); } catch (e) { log("кнопка: " + e); }
        later(1.5, escLoop);
    }

    // ------------------------------------------------------------------
    // Запуск
    // ------------------------------------------------------------------
    function sweep() {
        var names = ["EfirRoot", "EfirEngine", "EfirStore", "EfirEscBtn"];
        try {
            var root = topRoot();
            if (!root || !root.FindChildTraverse) { return; }
            for (var i = 0; i < names.length; i++) {
                var p = root.FindChildTraverse(names[i]);
                if (p) { p.DeleteAsync(0); }
            }
        } catch (e) {}
    }

    function boot() {
        sweep();
        applyCaps();
        loadLocal();
        buildCats();
        if (S.on) {
            desiredKey = newKey(S.last);
            later(1.0, function () { engineSync(false); });
        }
        later(0.3, storeInit);
        later(0.5, escLoop);
        later(2.0, watch);
        later(20.0, beat);
        log("версия " + VERSION + ", станций: " + STATIONS.length);
    }

    G.__efir = {
        version: VERSION,
        state: S,
        engine: eng,
        store: store,
        ui: function () { return ui; },
        view: function () { return view; },
        cats: function () { return cats; },
        stations: STATIONS,
        b64: b64,
        norm: norm,
        open: open,
        close: close,
        isOpen: function () { return isOpen; },
        play: play,
        stop: stop,
        toggle: toggle,
        step: step,
        random: random,
        setVol: setVol,
        toggleMute: toggleMute,
        toggleFav: toggleFav,
        setCat: setCat,
        setLang: setLang,
        desired: desired,
        statusText: statusText
    };

    try {
        boot();
    } catch (e) {
        log("запуск не удался: " + e);
    }
})();
