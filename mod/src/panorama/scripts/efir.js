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
            hdrBinds: "Бинды",
            hdrEq: "Эквалайзер",
            backStations: "← К станциям",
            bindsTitle: "КЛАВИШИ УПРАВЛЕНИЯ",
            bindClearAll: "Сбросить бинды",
            bindNone: "Не назначено",
            bindWait: "Нажмите клавишу...",
            bindPrompt: function (name) { return "Нажмите любую клавишу (или выберите ниже) для «" + name + "» · Esc — отмена"; },
            bindNote: "Назначение работает нажатием клавиши с клавиатуры/мыши или кликом по кнопке быстрого выбора. При первом включении радио после входа в игру всё равно нужен 1 клик по зелёной полосе.",
            bPlayTitle: "Воспроизведение / Стоп",
            bPlayDesc: "Включает и выключает текущую станцию одной клавишей",
            bRandTitle: "Случайная станция",
            bRandDesc: "Переключает на случайную станцию из текущего списка",
            bVolUpTitle: "Громкость +5%",
            bVolUpDesc: "Увеличивает громкость радио",
            bVolDownTitle: "Громкость -5%",
            bVolDownDesc: "Уменьшает громкость радио",
            eqTitle: "ЭКВАЛАЙЗЕР",
            eqOn: "EQ: ВКЛ",
            eqOff: "EQ: ВЫКЛ",
            eqPre: "Усил.",
            eqNameHint: "Название пресета",
            eqSave: "+ Сохранить",
            eqDel: "- Удалить",
            eqReset: "Сброс (0 dB)",
            eqCorsWarn: "Сервер станции запрещает CORS — играет без EQ",
            eqActive: "Web Audio активен",
            eqPreFlat: "Ровный",
            eqPreBass: "Бас",
            eqPreHeavy: "Басс+",
            eqPreElectro: "Электро",
            eqPreRock: "Рок",
            eqPreVocal: "Вокал",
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
            hdrBinds: "Binds",
            hdrEq: "EQ",
            backStations: "← Stations",
            bindsTitle: "KEYBINDS",
            bindClearAll: "Reset Binds",
            bindNone: "Unbound",
            bindWait: "Press a key...",
            bindPrompt: function (name) { return "Press any key (or click a key below) for \"" + name + "\" · Esc to cancel"; },
            bindNote: "Assign a bind by pressing a keyboard/mouse key or clicking a quick-pick button. First audio playback in a session still requires 1 click on the green bar.",
            bPlayTitle: "Play / Stop",
            bPlayDesc: "Toggle radio playback on the same key",
            bRandTitle: "Random station",
            bRandDesc: "Switch to a random station in current list",
            bVolUpTitle: "Volume +5%",
            bVolUpDesc: "Increase radio volume",
            bVolDownTitle: "Volume -5%",
            bVolDownDesc: "Decrease radio volume",
            eqTitle: "EQUALIZER",
            eqOn: "EQ: ON",
            eqOff: "EQ: OFF",
            eqPre: "Preamp",
            eqNameHint: "Preset name",
            eqSave: "+ Save",
            eqDel: "- Delete",
            eqReset: "Reset (0 dB)",
            eqCorsWarn: "Station blocks CORS — playing directly without EQ",
            eqActive: "Web Audio active",
            eqPreFlat: "Flat",
            eqPreBass: "Bass Boost",
            eqPreHeavy: "Heavy Bass",
            eqPreElectro: "Electronic",
            eqPreRock: "Rock",
            eqPreVocal: "Vocal",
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

    var EQ_HZ = ["20", "40", "80", "160", "320", "640", "1.2k", "2.5k", "5.1k", "10k", "20k"];
    var EQ_PRESETS = [
        { id: "flat", nameKey: "eqPreFlat", p: 0, b: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
        { id: "bass", nameKey: "eqPreBass", p: 0, b: [10, 12, 8, 4, 0, 0, 0, 0, 2, 2, 2] },
        { id: "heavy", nameKey: "eqPreHeavy", p: 0, b: [14, 14, 10, 4, -2, -2, 0, 2, 4, 6, 4] },
        { id: "electro", nameKey: "eqPreElectro", p: 0, b: [8, 10, 6, 0, -2, 2, 0, 4, 6, 8, 6] },
        { id: "rock", nameKey: "eqPreRock", p: 0, b: [6, 6, 4, 0, -2, -2, 2, 4, 6, 6, 4] },
        { id: "vocal", nameKey: "eqPreVocal", p: 0, b: [-6, -4, -2, 0, 4, 6, 6, 4, 2, 0, -2] }
    ];
    var BIND_ACTIONS = [
        { id: "play", titleKey: "bPlayTitle", descKey: "bPlayDesc" },
        { id: "random", titleKey: "bRandTitle", descKey: "bRandDesc" },
        { id: "volUp", titleKey: "bVolUpTitle", descKey: "bVolUpDesc" },
        { id: "volDown", titleKey: "bVolDownTitle", descKey: "bVolDownDesc" }
    ];
    var KEYS = (function () {
        var map = {
            key_space: "Space", key_insert: "Insert", key_delete: "Delete", key_home: "Home", key_end: "End",
            key_pageup: "Page Up", key_pagedown: "Page Down", key_up: "Up", key_down: "Down",
            key_left: "Left", key_right: "Right", key_lbracket: "[", key_rbracket: "]",
            key_semicolon: ";", key_apostrophe: "'", key_comma: ",", key_period: ".",
            key_slash: "/", key_backslash: "\\", key_minus: "-", key_equal: "=", key_backquote: "`",
            key_pad_plus: "Num +", key_pad_minus: "Num -", key_pad_multiply: "Num *",
            key_pad_divide: "Num /", key_pad_decimal: "Num .", key_pad_enter: "Num Enter",
            mouse_4: "Mouse 4", mouse_5: "Mouse 5",
            key_media_play_pause: "Media Play/Pause", key_media_stop: "Media Stop",
            key_media_next_track: "Media Next", key_media_prev_track: "Media Prev",
            key_volume_up: "Media Vol +", key_volume_down: "Media Vol -", key_volume_mute: "Media Mute"
        };
        var i;
        for (i = 1; i <= 19; i++) { map["key_f" + i] = "F" + i; }
        for (i = 0; i <= 9; i++) {
            map["key_" + i] = String(i);
            map["key_pad_" + i] = "Num " + i;
        }
        var az = "abcdefghijklmnopqrstuvwxyz";
        for (i = 0; i < az.length; i++) { map["key_" + az.charAt(i)] = az.charAt(i).toUpperCase(); }
        return map;
    })();
    var QUICK_KEYS = [
        "key_f5", "key_f6", "key_f7", "key_f8", "key_f9", "key_f10", "key_f11", "key_f12",
        "key_pad_plus", "key_pad_minus", "key_pad_0",
        "mouse_4", "mouse_5",
        "key_media_play_pause", "key_media_next_track"
    ];

    function clampInt(v, lo, hi, stepVal) {
        var n = Number(v);
        if (isNaN(n)) { return 0; }
        n = Math.round(n / stepVal) * stepVal;
        return Math.max(lo, Math.min(hi, n));
    }

    function eqBandsNorm(arr) {
        var out = [];
        for (var i = 0; i < 11; i++) {
            out.push(clampInt(Array.isArray(arr) ? arr[i] : 0, -16, 16, 2));
        }
        return out;
    }

    function eqDefault() {
        return { on: false, p: 0, b: eqBandsNorm(null), saved: [] };
    }

    function eqNorm(o) {
        var out = eqDefault();
        if (!o || typeof o !== "object") { return out; }
        out.on = !!o.on;
        out.p = clampInt(o.p, -12, 12, 2);
        out.b = eqBandsNorm(o.b);
        if (Array.isArray(o.saved)) {
            for (var i = 0; i < o.saved.length && out.saved.length < 6; i++) {
                var s = o.saved[i];
                if (!s || typeof s.n !== "string") { continue; }
                var name = clean(s.n).slice(0, 24);
                if (!name) { continue; }
                out.saved.push({ n: name, p: clampInt(s.p, -12, 12, 2), b: eqBandsNorm(s.b) });
            }
        }
        return out;
    }

    function bindsDefault() {
        return { play: "", random: "", volUp: "", volDown: "" };
    }

    function bindsNorm(o) {
        var out = bindsDefault();
        if (!o || typeof o !== "object") { return out; }
        for (var i = 0; i < BIND_ACTIONS.length; i++) {
            var id = BIND_ACTIONS[i].id;
            if (typeof o[id] === "string" && KEYS[o[id]]) { out[id] = o[id]; }
        }
        return out;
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
    var S = {
        vol: 50, muted: false, on: false, last: "", fav: [], rec: [], cat: "all",
        lang: defaultLang(), binds: bindsDefault(), eq: eqDefault(), ts: 0
    };
    var hadLocal = false;
    var touched = false;
    var langTouched = false;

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
        if (typeof o.vol === "number" && o.vol >= 0 && o.vol <= 100) { S.vol = Math.round(o.vol); }
        if (typeof o.muted === "boolean") { S.muted = o.muted; }
        if (typeof o.last === "string") { S.last = o.last; }
        S.fav = idList(o.fav, 500);
        S.rec = idList(o.rec, 12);
        if (typeof o.cat === "string") { S.cat = o.cat; }
        if (o.lang === "ru" || o.lang === "en") { S.lang = o.lang; }
        if (o.binds && typeof o.binds === "object") { S.binds = bindsNorm(o.binds); }
        if (o.eq && typeof o.eq === "object") { S.eq = eqNorm(o.eq); }
        if (typeof o.ts === "number") { S.ts = o.ts; }
        return true;
    }

    function snapshot() {
        return {
            v: 1, vol: S.vol, muted: S.muted, last: S.last, fav: S.fav, rec: S.rec,
            cat: S.cat, lang: S.lang, binds: S.binds, eq: S.eq, ts: S.ts
        };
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
                syncGlobalBinds();
                saveLocal();
                refreshAll();
                engineSync(false);
            } else if (touched && !hadLocal) {
                S.fav = idList(idList(o.fav, 500).concat(S.fav), 500);
                S.rec = idList(S.rec.concat(idList(o.rec, 12)), 12);
                if (!langTouched && (o.lang === "ru" || o.lang === "en")) { S.lang = o.lang; }
                syncGlobalBinds();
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
        k: "", st: "idle", title: "", err: "", w: 0, caps: null, http: false, eqMode: ""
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
            eng.eqMode = "";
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
        var out = {
            k: st ? desiredKey : "",
            u: st ? streamsFor(st) : [],
            v: S.vol / 100,
            m: !!S.muted,
            p: !!st,
            lg: S.lang
        };
        if (S.eq && S.eq.on) {
            out.eq = { on: true, p: S.eq.p, b: S.eq.b };
        }
        return out;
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
        eng.eqMode = String(m.eq || "");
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

    function setVol(v, exact) {
        var n = Number(v);
        if (isNaN(n)) { return; }
        v = Math.max(0, Math.min(100, exact ? Math.round(n) : Math.round(n / 5) * 5));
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

    // Бинды и эквалайзер
    var viewMode = "radio";
    var capturing = "";
    var boundGlobal = {};
    var catcherReady = false;
    var activePreset = "";
    var syncingSliders = false;
    var draggingSlider = null;

    function allowFocus(p, flag) {
        if (!valid(p)) { return; }
        try { if (typeof p.SetAcceptsFocus === "function") { p.SetAcceptsFocus(!!flag); } } catch (e) {}
        try { if (typeof p.SetAcceptsInput === "function") { p.SetAcceptsInput(!!flag); } } catch (e2) {}
    }

    function hideBindCatcher() {
        if (!valid(ui.bindCatcher)) { return; }
        try { ui.bindCatcher.style.visibility = "collapse"; } catch (e1) {}
        try { ui.bindCatcher.hittest = false; } catch (e2) {}
        allowFocus(ui.bindCatcher, false);
    }

    function syncCaptureFocus(expectAction) {
        if (!alive() || !isOpen || viewMode !== "binds" || capturing !== expectAction) { return; }
        if (!valid(ui.bindCatcher)) { return; }
        allowFocus(ui.bindCatcher, true);
        try { ui.bindCatcher.SetFocus(); } catch (e) {}
    }

    function sliderRatio(sl) {
        if (!valid(sl)) { return 0; }
        var lo = Number(sl.min);
        var hi = Number(sl.max);
        var v = Number(sl.value);
        if (isNaN(lo)) { lo = 0; }
        if (isNaN(hi) || hi === lo) { hi = lo + 1; }
        if (isNaN(v)) { return 0; }
        return Math.max(0, Math.min(1, (v - lo) / (hi - lo)));
    }

    function setSlider(sl, v) {
        if (!valid(sl) || sl === draggingSlider) { return; }
        syncingSliders = true;
        try {
            if (typeof sl.SetValueNoEvents === "function") {
                sl.SetValueNoEvents(v);
            } else {
                sl.value = v;
            }
        } catch (e) {
            try { sl.value = v; } catch (e2) {}
        } finally {
            syncingSliders = false;
        }
    }

    function setSliderRatio(sl, ratio) {
        if (!valid(sl) || sl === draggingSlider) { return; }
        var lo = Number(sl.min);
        var hi = Number(sl.max);
        if (isNaN(lo)) { lo = 0; }
        if (isNaN(hi) || hi === lo) { hi = lo + 1; }
        setSlider(sl, lo + Math.max(0, Math.min(1, ratio)) * (hi - lo));
    }

    function bindSlider(sl, fn) {
        if (!valid(sl)) { return; }
        function fire() {
            if (!alive() || syncingSliders) { return; }
            draggingSlider = sl;
            try { fn(sliderRatio(sl)); } catch (e) { log("слайдер: " + e); }
            finally { draggingSlider = null; }
        }
        on(sl, "onvaluechanged", fire);
        try {
            if (typeof $.RegisterEventHandler === "function") {
                $.RegisterEventHandler("SliderValueChanged", sl, function () { fire(); });
            }
        } catch (e) {}
    }

    function makeSlider(parent, id, clsName, dir, minVal, maxVal, curVal, fn) {
        var sl = null;
        try {
            sl = $.CreatePanel("Slider", parent, id || "", {
                direction: dir,
                min: String(minVal),
                max: String(maxVal),
                value: String(curVal)
            });
            if (clsName) {
                var a = clsName.split(" ");
                for (var i = 0; i < a.length; i++) {
                    if (a[i]) { sl.AddClass(a[i]); }
                }
            }
            if (typeof sl.SetDirection === "function") {
                // В C++ CSlider::SetDirection принимает int enum (0 = vertical, 1 = horizontal), а не строку.
                sl.SetDirection(dir === "horizontal" ? 1 : 0);
            }
            if (dir === "horizontal") { sl.AddClass("Horizontal"); }
            try { sl.min = minVal; } catch (e1) {}
            try { sl.max = maxVal; } catch (e2) {}
            setSlider(sl, curVal);
            bindSlider(sl, fn);
        } catch (e3) {
            log("слайдер: " + e3);
        }
        return sl;
    }

    function makeVolSlider(parent, curVal, fn) {
        var sl = null;
        try {
            var host = mk("Panel", parent, "EfirVolSnippetHost", "EfirVolSnippetHost");
            var ok = typeof host.BLoadLayoutSnippet === "function" && host.BLoadLayoutSnippet("EfirVolSnippet");
            if (ok) { sl = host.FindChildTraverse("EfirVolSlider"); }
            if (valid(sl)) {
                try { sl.min = 0; } catch (e1) {}
                try { sl.max = 100; } catch (e2) {}
                setSliderRatio(sl, curVal / 100);
                bindSlider(sl, fn);
                return sl;
            }
        } catch (e3) {
            log("слайдер громкости: " + e3);
        }
        return makeSlider(parent, "EfirVolSlider", "EfirVolSlider HorizontalSlider", "horizontal", 0, 100, curVal, fn);
    }

    function isFocused(p) {
        try { return valid(p) && typeof p.BHasKeyFocus === "function" && p.BHasKeyFocus(); } catch (e) { return false; }
    }

    function isTyping() {
        return isFocused(ui.search) || isFocused(ui.eqName);
    }

    function onGlobalKey(key) {
        if (!alive() || capturing || isTyping()) { return; }
        if (S.binds.play === key) { toggle(); return; }
        if (S.binds.random === key) { random(); return; }
        if (S.binds.volUp === key) { setVol((S.muted ? 0 : S.vol) + 5); return; }
        if (S.binds.volDown === key) { setVol((S.muted ? 0 : S.vol) - 5); }
    }

    function ensureGlobalKey(key) {
        if (!key || boundGlobal[key] || !KEYS[key]) { return; }
        boundGlobal[key] = 1;
        try {
            if (typeof $.RegisterKeyBind === "function") {
                $.RegisterKeyBind("", key, function () { onGlobalKey(key); });
            }
        } catch (e) {}
    }

    function syncGlobalBinds() {
        for (var i = 0; i < BIND_ACTIONS.length; i++) {
            ensureGlobalKey(S.binds[BIND_ACTIONS[i].id]);
        }
    }

    function ensureBindCatcher() {
        if (catcherReady || !valid(ui.bindCatcher)) { return; }
        catcherReady = true;
        if (typeof $.RegisterKeyBind !== "function") { return; }
        try {
            $.RegisterKeyBind(ui.bindCatcher, "key_escape", function () {
                if (alive() && capturing) { cancelCapture(); }
            });
        } catch (e0) {}
        for (var k in KEYS) {
            (function (key) {
                try {
                    $.RegisterKeyBind(ui.bindCatcher, key, function () {
                        if (!alive() || !capturing) { return; }
                        setBind(capturing, key);
                    });
                } catch (e) {}
            })(k);
        }
    }

    function setBind(action, key) {
        if (!S.binds || S.binds[action] === undefined) { return; }
        if (key && !KEYS[key]) { return; }
        capturing = "";
        for (var i = 0; i < BIND_ACTIONS.length; i++) {
            var id = BIND_ACTIONS[i].id;
            if (id !== action && key && S.binds[id] === key) { S.binds[id] = ""; }
        }
        S.binds[action] = key || "";
        ensureGlobalKey(S.binds[action]);
        changed();
        refreshBinds();
        try { if (isOpen && valid(ui.win)) { allowFocus(ui.win, true); ui.win.SetFocus(); } } catch (e) {}
    }

    function startCapture(action) {
        if (capturing === action) { cancelCapture(); return; }
        ensureBindCatcher();
        capturing = action;
        refreshBinds();
        syncCaptureFocus(action);
        later(0.03, function () { syncCaptureFocus(action); });
        later(0.12, function () { syncCaptureFocus(action); });
    }

    function cancelCapture() {
        if (!capturing) { return; }
        capturing = "";
        refreshBinds();
        try { if (isOpen && valid(ui.win)) { allowFocus(ui.win, true); ui.win.SetFocus(); } } catch (e) {}
    }

    function clearBinds() {
        capturing = "";
        S.binds = bindsDefault();
        changed();
        refreshBinds();
    }

    function eqChanged(resetPreset) {
        if (resetPreset) { activePreset = ""; }
        changed();
        refreshEq();
        engineSync(false);
    }

    function toggleEq() {
        S.eq.on = !S.eq.on;
        eqChanged(false);
    }

    function setEqPreamp(db) {
        var v = clampInt(db, -12, 12, 2);
        if (v === S.eq.p && S.eq.on) { return; }
        S.eq.p = v;
        S.eq.on = true;
        eqChanged(true);
    }

    function setEqBand(idx, db) {
        if (idx < 0 || idx >= 11) { return; }
        var v = clampInt(db, -16, 16, 2);
        if (v === S.eq.b[idx] && S.eq.on) { return; }
        S.eq.b[idx] = v;
        S.eq.on = true;
        eqChanged(true);
    }

    function applyPreset(p, key) {
        if (!p) { return; }
        S.eq.p = clampInt(p.p, -12, 12, 2);
        S.eq.b = eqBandsNorm(p.b);
        S.eq.on = key !== "flat";
        activePreset = key || "";
        eqChanged(false);
    }

    function resetEq() {
        S.eq.p = 0;
        S.eq.b = eqBandsNorm(null);
        S.eq.on = false;
        activePreset = "flat";
        eqChanged(false);
    }

    function savePreset(customName) {
        var name = clean(customName !== undefined ? customName : (valid(ui.eqName) ? ui.eqName.text : "")).slice(0, 24);
        if (!name) { return; }
        var idx = -1;
        for (var i = 0; i < S.eq.saved.length; i++) {
            if (S.eq.saved[i].n.toLowerCase() === name.toLowerCase()) { idx = i; break; }
        }
        var entry = { n: name, p: S.eq.p, b: eqBandsNorm(S.eq.b) };
        if (idx >= 0) {
            S.eq.saved[idx] = entry;
        } else {
            if (S.eq.saved.length >= 6) { S.eq.saved.shift(); }
            idx = S.eq.saved.push(entry) - 1;
        }
        S.eq.on = true;
        activePreset = "custom:" + idx;
        try { if (valid(ui.eqName)) { ui.eqName.text = ""; } } catch (e) {}
        changed();
        renderEqSaved();
        refreshEq();
        engineSync(false);
    }

    function deletePreset() {
        if (activePreset.indexOf("custom:") !== 0) { return; }
        var idx = parseInt(activePreset.substring(7), 10);
        if (isNaN(idx) || idx < 0 || idx >= S.eq.saved.length) { return; }
        S.eq.saved.splice(idx, 1);
        activePreset = "";
        changed();
        renderEqSaved();
        refreshEq();
    }

    function setView(mode) {
        if (mode !== "radio" && mode !== "binds" && mode !== "eq") { mode = "radio"; }
        if (mode !== "radio" && viewMode === mode) { mode = "radio"; }
        if (mode !== "binds" && capturing) {
            capturing = "";
            hideBindCatcher();
        }
        viewMode = mode;
        refreshView();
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
        if (t && viewMode !== "radio") { setView("radio"); }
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
        if (viewMode === "eq") { refreshEqStatus(); }
    }

    function refreshVol() {
        if (!valid(ui.root)) { return; }
        var shownVol = S.muted ? 0 : S.vol;
        try { ui.volFill.style.width = shownVol + "%"; } catch (e) {}
        setSliderRatio(ui.volSlider, shownVol / 100);
        text(ui.volLabel, S.muted ? tr("muted") : S.vol + "%");
        cls(ui.vol, "EfirMuted", S.muted || S.vol === 0);
    }

    function refreshView() {
        if (!valid(ui.root)) { return; }
        var showRadio = viewMode === "radio";
        var showBinds = viewMode === "binds";
        var showEq = viewMode === "eq";
        try { ui.body.style.visibility = showRadio ? "visible" : "collapse"; } catch (e) {}
        try { ui.bindsView.style.visibility = showBinds ? "visible" : "collapse"; } catch (e2) {}
        try { ui.eqView.style.visibility = showEq ? "visible" : "collapse"; } catch (e3) {}
        cls(ui.bindsBtn, "EfirHdrBtnOn", showBinds);
        cls(ui.eqBtn, "EfirHdrBtnOn", showEq);
        if (showBinds) { refreshBinds(); } else { hideBindCatcher(); }
        if (showEq) { refreshEq(); }
    }

    function refreshBinds() {
        if (!valid(ui.root) || !ui.bindRows) { return; }
        text(ui.bindsTitle, tr("bindsTitle"));
        text(ui.bindsBackLabel, tr("backStations"));
        text(ui.bindsClearLabel, tr("bindClearAll"));
        text(ui.bindNote, tr("bindNote"));
        var capTitle = "";
        for (var i = 0; i < BIND_ACTIONS.length; i++) {
            var a = BIND_ACTIONS[i];
            var row = ui.bindRows[a.id];
            if (!row) { continue; }
            var titleStr = tr(a.titleKey);
            text(row.title, titleStr);
            text(row.desc, tr(a.descKey));
            var wait = capturing === a.id;
            if (wait) { capTitle = titleStr; }
            var k = S.binds[a.id];
            text(row.keyLabel, wait ? tr("bindWait") : (k && KEYS[k] ? KEYS[k] : tr("bindNone")));
            cls(row.keyBtn, "EfirBindWait", wait);
        }
        if (valid(ui.bindCatcher)) {
            if (capturing) {
                try { ui.bindCatcher.style.visibility = "visible"; } catch (ec1) {}
                try { ui.bindCatcher.hittest = true; } catch (ec2) {}
                allowFocus(ui.bindCatcher, true);
                text(ui.bindPrompt, tr("bindPrompt", capTitle));
            } else {
                hideBindCatcher();
            }
        }
    }

    function setTrackSlider(sl, idx, zeroIdx, stepPx, dotOffset) {
        if (!sl) { return; }
        var dotTop = dotOffset + idx * stepPx;
        var fillTop = 92;
        var fillH = 0;
        if (idx < zeroIdx) {
            fillTop = 7 + idx * stepPx + Math.floor(stepPx / 2);
            fillH = (zeroIdx - idx) * stepPx;
        } else if (idx > zeroIdx) {
            fillTop = 92;
            fillH = (idx - zeroIdx) * stepPx;
        }
        try {
            sl.dot.style.marginTop = dotTop + "px";
            sl.fill.style.marginTop = fillTop + "px";
            sl.fill.style.height = fillH + "px";
        } catch (e) {}
    }

    function onEqName() {
        if (!valid(ui.eqName)) { return; }
        var t = "";
        try { t = String(ui.eqName.text || ""); } catch (e) {}
        cls(ui.eqNameBox, "EfirHasQuery", !!t);
    }

    function renderEqSaved() {
        if (!valid(ui.eqSaved)) { return; }
        ui.eqSaved.RemoveAndDeleteChildren();
        ui.eqSavedChips = [];
        for (var i = 0; i < S.eq.saved.length; i++) {
            (function (idx, item) {
                var key = "custom:" + idx;
                var b = mk("Button", ui.eqSaved, "", "EfirEqPreset");
                var l = mk("Label", b, "", "EfirEqPresetLabel");
                text(l, item.n);
                on(b, "onactivate", function () { applyPreset(item, key); });
                ui.eqSavedChips.push({ key: key, btn: b });
            })(i, S.eq.saved[i]);
        }
    }

    function refreshEqStatus() {
        if (!valid(ui.eqStatus)) { return; }
        var warn = S.eq.on && eng.eqMode === "nocors";
        cls(ui.eqStatus, "EfirEqCorsWarn", warn);
        if (warn) {
            text(ui.eqStatus, tr("eqCorsWarn"));
        } else if (S.eq.on && eng.eqMode === "on") {
            text(ui.eqStatus, tr("eqActive"));
        } else {
            text(ui.eqStatus, "");
        }
    }

    function refreshEq() {
        if (!valid(ui.root) || !ui.eqCols) { return; }
        text(ui.eqTitle, tr("eqTitle"));
        text(ui.eqBackLabel, tr("backStations"));
        text(ui.eqToggleLabel, tr(S.eq.on ? "eqOn" : "eqOff"));
        cls(ui.eqToggle, "EfirEqOn", !!S.eq.on);
        text(ui.eqNameHint, tr("eqNameHint"));
        text(ui.eqSaveLabel, tr("eqSave"));
        text(ui.eqDelLabel, tr("eqDel"));
        text(ui.eqResetLabel, tr("eqReset"));
        try {
            ui.eqDelBtn.style.visibility = activePreset.indexOf("custom:") === 0 ? "visible" : "collapse";
        } catch (e) {}
        var i;
        if (ui.eqPre) {
            var pVal = S.eq.p | 0;
            text(ui.eqPre.val, (pVal > 0 ? "+" : "") + pVal);
            text(ui.eqPre.hz, tr("eqPre"));
            setTrackSlider(ui.eqPre, (12 - pVal) / 2, 6, 13, 7);
            setSlider(ui.eqPre.sl, pVal);
        }
        for (i = 0; i < 11; i++) {
            var col = ui.eqCols[i];
            var db = S.eq.b[i] | 0;
            text(col.val, (db > 0 ? "+" : "") + db);
            setTrackSlider(col, (16 - db) / 2, 8, 10, 5);
            setSlider(col.sl, db);
        }
        for (i = 0; i < EQ_PRESETS.length; i++) {
            var pr = EQ_PRESETS[i];
            var pUi = ui.eqPresetBtns[pr.id];
            if (pUi) {
                text(pUi.label, tr(pr.nameKey));
                cls(pUi.btn, "EfirEqPresetOn", activePreset === pr.id);
            }
        }
        for (i = 0; i < ui.eqSavedChips.length; i++) {
            var ch = ui.eqSavedChips[i];
            cls(ch.btn, "EfirEqPresetOn", activePreset === ch.key);
        }
        refreshEqStatus();
        onEqName();
    }

    function refreshLang() {
        if (!valid(ui.root)) { return; }
        cls(ui.langRu, "EfirLangOn", S.lang === "ru");
        cls(ui.langEn, "EfirLangOn", S.lang === "en");
        text(ui.bindsBtnLabel, tr("hdrBinds"));
        text(ui.eqBtnLabel, tr("hdrEq"));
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
        renderEqSaved();
        refreshView();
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

        function handleCancel() {
            if (!alive()) { return; }
            if (capturing) { cancelCapture(); return; }
            close();
        }

        var back = mk("Panel", root, "EfirBackdrop", "EfirBackdrop");
        back.hittest = true;
        on(back, "onactivate", close);
        on(back, "oncancel", handleCancel);

        var win = $.CreatePanel("Panel", root, "EfirWindow", {
            acceptsfocus: "true",
            acceptsinput: "true",
            tabindex: "0"
        });
        win.AddClass("EfirWindow");
        win.hittest = true;
        allowFocus(win, true);
        on(win, "onactivate", function () {
            if (capturing && valid(ui.bindCatcher)) {
                syncCaptureFocus(capturing);
                return;
            }
            try { win.SetFocus(); } catch (e) {}
        });
        on(win, "oncancel", handleCancel);
        on(root, "oncancel", handleCancel);
        try {
            $.RegisterEventHandler("Cancelled", win, handleCancel);
            $.RegisterEventHandler("Cancelled", root, handleCancel);
        } catch (e2) {}
        try {
            if (typeof $.RegisterKeyBind === "function") {
                $.RegisterKeyBind(win, "key_escape", function () {
                    if (!alive() || !isOpen) { return; }
                    if (capturing) { cancelCapture(); } else { close(); }
                });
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
        var bindsBtn = mk("Button", head, "EfirBindsBtn", "EfirHdrBtn");
        var bindsBtnLabel = mk("Label", bindsBtn, "", "EfirHdrBtnLabel");
        on(bindsBtn, "onactivate", function () { setView("binds"); });
        var eqBtn = mk("Button", head, "EfirEqBtn", "EfirHdrBtn");
        var eqBtnLabel = mk("Label", eqBtn, "", "EfirHdrBtnLabel");
        on(eqBtn, "onactivate", function () { setView("eq"); });
        mk("Panel", head, "", "EfirSpacer");
        var searchBox = mk("Panel", head, "", "EfirSearchBox");
        mk("Panel", searchBox, "", "EfirSearchIcon");
        var search = null;
        var hint = null;
        try {
            search = $.CreatePanel("TextEntry", searchBox, "EfirSearch");
            search.AddClass("EfirSearch");
            try { search.SetMaxChars(40); } catch (e4) {}
            on(search, "oncancel", handleCancel);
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

        // Середина: список станций
        var body = mk("Panel", win, "", "EfirBody");
        var left = mk("Panel", body, "", "EfirLeft");
        var catsPanel = mk("Panel", left, "", "EfirCats");
        var right = mk("Panel", body, "", "EfirRight");
        var listHead = mk("Label", right, "", "EfirListHead");
        var list = mk("Panel", right, "EfirList", "EfirList");

        // Подокно биндов
        var bindsView = mk("Panel", win, "EfirBindsView", "EfirSubView");
        bindsView.style.visibility = "collapse";
        on(bindsView, "onactivate", function () {
            if (capturing) { syncCaptureFocus(capturing); }
        });
        var bindsTop = mk("Panel", bindsView, "", "EfirSubTop");
        var bindsTitle = mk("Label", bindsTop, "", "EfirSubTitle");
        mk("Panel", bindsTop, "", "EfirSpacer");
        var bindsBack = textButton(bindsTop, "EfirSubBack", "", function () { setView("radio"); });
        var bindCatcher = $.CreatePanel("Panel", bindsView, "EfirBindCatcher", {
            acceptsfocus: "true",
            acceptsinput: "true",
            tabindex: "0"
        });
        bindCatcher.AddClass("EfirBindCatcher");
        bindCatcher.style.visibility = "collapse";
        bindCatcher.hittest = false;
        allowFocus(bindCatcher, false);
        on(bindCatcher, "onactivate", function () {
            if (capturing) { syncCaptureFocus(capturing); }
        });
        var bindPrompt = mk("Label", bindCatcher, "EfirBindPrompt", "EfirBindPrompt");
        var bindQuick = mk("Panel", bindCatcher, "EfirBindQuick", "EfirBindQuick");
        for (var qi = 0; qi < QUICK_KEYS.length; qi++) {
            (function (qk) {
                var qb = mk("Button", bindQuick, "EfirBindPick_" + qk, "EfirBindPick");
                var ql = mk("Label", qb, "", "EfirBindPickLabel");
                text(ql, KEYS[qk] || qk);
                on(qb, "onactivate", function () {
                    if (capturing) { setBind(capturing, qk); }
                });
            })(QUICK_KEYS[qi]);
        }
        var bindsList = mk("Panel", bindsView, "", "EfirBindsList");
        var bindRows = {};
        for (var bi = 0; bi < BIND_ACTIONS.length; bi++) {
            (function (act) {
                var row = mk("Panel", bindsList, "", "EfirBindRow");
                var info = mk("Panel", row, "", "EfirBindInfo");
                var bTitle = mk("Label", info, "", "EfirBindTitle");
                var bDesc = mk("Label", info, "", "EfirBindDesc");
                var keyBtn = mk("Button", row, "EfirBind_" + act.id, "EfirBindKey");
                var keyLabel = mk("Label", keyBtn, "", "EfirBindKeyLabel");
                on(keyBtn, "onactivate", function () { startCapture(act.id); });
                var clrBtn = iconButton(row, "EfirBindClear", "EfirSearchClearIcon", function () { setBind(act.id, ""); });
                bindRows[act.id] = { title: bTitle, desc: bDesc, keyBtn: keyBtn, keyLabel: keyLabel, clr: clrBtn };
            })(BIND_ACTIONS[bi]);
        }
        var bindFoot = mk("Panel", bindsView, "", "EfirBindFoot");
        var bindNote = mk("Label", bindFoot, "", "EfirBindNote");
        var bindsClear = textButton(bindFoot, "EfirEqAction", "", clearBinds);

        // Подокно эквалайзера (EQify)
        var eqView = mk("Panel", win, "EfirEqView", "EfirSubView");
        eqView.style.visibility = "collapse";
        var eqTop = mk("Panel", eqView, "", "EfirSubTop");
        var eqTitle = mk("Label", eqTop, "", "EfirSubTitle");
        var eqToggle = textButton(eqTop, "EfirEqToggle", "", toggleEq);
        var eqPresetsRow = mk("Panel", eqTop, "", "EfirEqPresets");
        var eqPresetBtns = {};
        for (var pi = 0; pi < EQ_PRESETS.length; pi++) {
            (function (pr) {
                var pb = mk("Button", eqPresetsRow, "EfirEqPreset_" + pr.id, "EfirEqPreset");
                var pl = mk("Label", pb, "", "EfirEqPresetLabel");
                on(pb, "onactivate", function () { applyPreset(pr, pr.id); });
                eqPresetBtns[pr.id] = { btn: pb, label: pl };
            })(EQ_PRESETS[pi]);
        }
        var eqStatus = mk("Label", eqTop, "", "EfirEqStatus");
        mk("Panel", eqTop, "", "EfirSpacer");
        var eqBack = textButton(eqTop, "EfirSubBack", "", function () { setView("radio"); });

        var eqGraph = mk("Panel", eqView, "", "EfirEqGraph");
        function makeEqColumn(parent, clsName, colId, stepVal, maxDb, curDb, isEdge, onPick, onResetCol) {
            var col = mk("Panel", parent, "", clsName + (isEdge ? " EfirEqColEdge" : ""));
            var val = mk("Label", col, "", "EfirEqVal");
            var box = mk("Panel", col, "", "EfirEqTrackBox");
            mk("Panel", box, "", "EfirEqTrack").hittest = false;
            mk("Panel", box, "", "EfirEqZero").hittest = false;
            var fill = mk("Panel", box, "", "EfirEqFill");
            fill.hittest = false;
            var dot = mk("Panel", box, "", "EfirEqDot");
            dot.hittest = false;
            var sl = makeSlider(box, colId, "EfirEqSlider", "vertical", -maxDb, maxDb, curDb, function (r) {
                var rawDb = -maxDb + r * (2 * maxDb);
                onPick(clampInt(rawDb, -maxDb, maxDb, stepVal));
            });
            var hzBtn = mk("Button", col, "", "EfirEqHzBtn");
            var hz = mk("Label", hzBtn, "", "EfirEqHz");
            on(hzBtn, "onactivate", onResetCol);
            return { val: val, fill: fill, dot: dot, sl: sl, hz: hz };
        }
        var eqPre = makeEqColumn(eqGraph, "EfirEqPreCol", "EfirPreSlider", 2, 12, S.eq.p, false, setEqPreamp, function () { setEqPreamp(0); });
        var eqScale = mk("Panel", eqGraph, "", "EfirEqScale");
        var scaleVals = ["+16", "+8", "0", "-8", "-16"];
        for (var sci = 0; sci < scaleVals.length; sci++) {
            text(mk("Label", eqScale, "", "EfirEqScaleNum"), scaleVals[sci]);
        }
        var eqColsPanel = mk("Panel", eqGraph, "", "EfirEqCols");
        var eqCols = [];
        for (var ci = 0; ci < 11; ci++) {
            (function (bandIdx) {
                var cUi = makeEqColumn(eqColsPanel, "EfirEqCol", "EfirEqSlider" + bandIdx, 2, 16, S.eq.b[bandIdx], bandIdx === 0 || bandIdx === 10,
                    function (db) { setEqBand(bandIdx, db); },
                    function () { setEqBand(bandIdx, 0); });
                text(cUi.hz, EQ_HZ[bandIdx]);
                eqCols.push(cUi);
            })(ci);
        }

        var eqBottom = mk("Panel", eqView, "", "EfirEqBottom");
        var eqNameBox = mk("Panel", eqBottom, "", "EfirEqNameBox");
        var eqName = null;
        var eqNameHint = null;
        try {
            eqName = $.CreatePanel("TextEntry", eqNameBox, "EfirEqName");
            eqName.AddClass("EfirEqName");
            try { eqName.SetMaxChars(24); } catch (en1) {}
            on(eqName, "ontextentrychange", onEqName);
            eqNameHint = mk("Label", eqNameBox, "", "EfirEqNameHint");
            eqNameHint.hittest = false;
        } catch (en2) { eqName = null; }
        var eqSaveBtn = textButton(eqBottom, "EfirEqAction", "", function () { savePreset(); });
        var eqSaved = mk("Panel", eqBottom, "", "EfirEqSaved");
        var eqDelBtn = textButton(eqBottom, "EfirEqAction", "", deletePreset);
        var eqResetBtn = textButton(eqBottom, "EfirEqAction", "", resetEq);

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
        var volHost = mk("Panel", vol, "", "EfirVolHost");
        var track = mk("Panel", volHost, "", "EfirVolTrack");
        track.hittest = false;
        var volFill = mk("Panel", track, "", "EfirVolFill");
        volFill.hittest = false;
        var volSlider = makeVolSlider(volHost, S.muted ? 0 : S.vol, function (r) {
            setVol(Math.round(r * 100), true);
        });
        stepButton(vol, true, function () { setVol((S.muted ? 0 : S.vol) + 5); });
        var volLabel = mk("Label", vol, "", "EfirVolLabel");

        ui.root = root;
        ui.win = win;
        ui.sub = sub;
        ui.langRu = langRu;
        ui.langEn = langEn;
        ui.bindsBtn = bindsBtn;
        ui.bindsBtnLabel = bindsBtnLabel;
        ui.eqBtn = eqBtn;
        ui.eqBtnLabel = eqBtnLabel;
        ui.searchBox = searchBox;
        ui.search = search;
        ui.searchHint = hint;
        ui.body = body;
        ui.cats = catsPanel;
        ui.bindsView = bindsView;
        ui.bindCatcher = bindCatcher;
        ui.bindPrompt = bindPrompt;
        ui.bindsTitle = bindsTitle;
        ui.bindsBackLabel = bindsBack.label;
        ui.bindsClearLabel = bindsClear.label;
        ui.bindRows = bindRows;
        ui.bindNote = bindNote;
        ui.eqView = eqView;
        ui.eqTitle = eqTitle;
        ui.eqToggle = eqToggle.btn;
        ui.eqToggleLabel = eqToggle.label;
        ui.eqPresetBtns = eqPresetBtns;
        ui.eqStatus = eqStatus;
        ui.eqBackLabel = eqBack.label;
        ui.eqPre = eqPre;
        ui.eqCols = eqCols;
        ui.eqNameBox = eqNameBox;
        ui.eqName = eqName;
        ui.eqNameHint = eqNameHint;
        ui.eqSaveLabel = eqSaveBtn.label;
        ui.eqSaved = eqSaved;
        ui.eqSavedChips = [];
        ui.eqDelBtn = eqDelBtn.btn;
        ui.eqDelLabel = eqDelBtn.label;
        ui.eqResetLabel = eqResetBtn.label;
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
        ui.volSlider = volSlider;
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
        onEqName();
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
        capturing = "";
        hideBindCatcher();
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
        syncGlobalBinds();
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
        setView: setView,
        toggleEq: toggleEq,
        setEqPreamp: setEqPreamp,
        setEqBand: setEqBand,
        applyPreset: applyPreset,
        savePreset: savePreset,
        deletePreset: deletePreset,
        resetEq: resetEq,
        setBind: setBind,
        clearBinds: clearBinds,
        desired: desired,
        statusText: statusText
    };

    try {
        boot();
    } catch (e) {
        log("запуск не удался: " + e);
    }
})();
