"use strict";

/*
 * Эфир: радио для Deadlock.
 *
 * Скрипт подключается из base_hud.xml и делает три вещи:
 *  1. добавляет пункт «РАДИО» в меню по Esc;
 *  2. рисует окно со станциями, жанрами, поиском, избранным и громкостью;
 *  3. управляет звуковым движком: скрытой веб-страницей (CitadelHTMLPanel) с тегом <audio>.
 *
 * Строки "__EFIR_...__" подставляет сборка (tools/build.mjs).
 */
(function () {
    var VERSION = "__EFIR_VERSION__";
    var CATALOG = "__EFIR_CATALOG__";
    var ENGINE = "__EFIR_ENGINE__";
    var STORE_URL = "https://iselinnn.github.io/deadlock/store.html";
    var KEY = "efir.v1";
    var PAGE = 60;
    var RESUME_MS = 10 * 60 * 1000;

    var G = (typeof globalThis !== "undefined") ? globalThis : {};
    G.__efirGen = (G.__efirGen || 0) + 1;
    var GEN = G.__efirGen;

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

    // UTF-8 + base64url. В Panorama нет btoa, а в javascript:-адрес безопасно класть только такой алфавит.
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
            STATIONS.push(st);
            BY_ID[st.id] = st;
        }
    })();

    // ------------------------------------------------------------------
    // Состояние и сохранение
    // ------------------------------------------------------------------
    var S = { vol: 50, muted: false, on: false, last: "", fav: [], rec: [], cat: "all", auto: false, ts: 0 };
    var hadLocal = false;
    var touched = false;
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
        if (typeof o.ts === "number") { S.ts = o.ts; }
        return true;
    }

    function snapshot() {
        return { v: 1, vol: S.vol, muted: S.muted, last: S.last, fav: S.fav, rec: S.rec, cat: S.cat, auto: S.auto, ts: S.ts };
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
            if (o.on === true && typeof o.hb === "number" && Math.abs(Date.now() - o.hb) < RESUME_MS && BY_ID[S.last]) {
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
    var store = { panel: null, ready: false, sent: "", parts: {} };

    function storeInit() {
        try {
            var ctx = $.GetContextPanel();
            if (!ctx) { return; }
            store.panel = $.CreatePanel("CitadelHTMLPanel", ctx, "EfirStore");
            store.panel.style.width = "0px";
            store.panel.style.height = "0px";
            store.panel.style.visibility = "collapse";
            store.panel.hittest = false;
            $.RegisterEventHandler("HTMLTitle", store.panel, function (p, title) {
                if (!alive()) { return; }
                try { onStoreTitle(title); } catch (e) { log("хранилище: " + e); }
            });
            store.panel.SetURL(STORE_URL + "?v=" + encodeURIComponent(VERSION));
        } catch (e2) {
            log("хранилище недоступно: " + e2);
        }
    }

    function onStoreTitle(title) {
        if (typeof title !== "string") { return; }
        if (title.indexOf("EFIRS") === 0) {
            onStoreMessage(title.substring(5));
            return;
        }
        var m = /^EFIRC(\d+):(\d+):(\d+):([\s\S]*)$/.exec(title);
        if (!m) { return; }
        var total = parseInt(m[3], 10);
        var idx = parseInt(m[2], 10);
        if (!(total > 0 && total <= 64 && idx >= 0 && idx < total)) { return; }
        var slot = store.parts[m[1]];
        if (!slot) { slot = store.parts[m[1]] = { got: 0, a: [] }; }
        if (slot.a[idx] === undefined) { slot.got++; }
        slot.a[idx] = m[4];
        if (slot.got === total) {
            delete store.parts[m[1]];
            onStoreMessage(slot.a.join(""));
        }
    }

    function onStoreMessage(json) {
        var msg = null;
        try { msg = JSON.parse(json); } catch (e) { return; }
        if (!msg || msg.t !== "data") { return; }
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
                if (!hadLocal && S.auto && BY_ID[S.last] && Date.now() - bootAt < 60000) {
                    resume();
                }
                saveLocal();
                refreshAll();
            } else if (touched && !hadLocal) {
                S.fav = idList(idList(o.fav, 500).concat(S.fav), 500);
                S.rec = idList(S.rec.concat(idList(o.rec, 12)), 12);
                saveLocal();
                refreshAll();
            }
        }
        storeSave();
    }

    function storeSave() {
        if (!store.ready || !valid(store.panel)) { return; }
        var json = JSON.stringify(snapshot());
        if (json === store.sent) { return; }
        store.sent = json;
        try {
            store.panel.SetURL("javascript:S.set('" + b64(json) + "');void(0)");
        } catch (e) {}
    }

    // ------------------------------------------------------------------
    // Звуковой движок
    // ------------------------------------------------------------------
    var BOOT = "__EFIR_BOOT__";
    var ENGINE_URL = "data:text/html;charset=utf-8," + encodeURIComponent(ENGINE);
    var BOOT_URL = "data:text/html;charset=utf-8," + encodeURIComponent(BOOT);
    var ENGINE_HOSTED = "https://iselinnn.github.io/deadlock/engine.html?v=" + encodeURIComponent(VERSION);
    var PROBE_URL = "https://store.steampowered.com/app/1422450/";
    // Способы загрузить страницу движка, по очереди, пока один не ответит: маленькая data:-страница,
    // которая подтягивает скрипт с GitHub Pages; та же страница целиком на Pages; полная data:-страница;
    // адрес атрибутом при создании; проба со страницей Steam (только чтобы понять, грузится ли хоть что-то).
    var MODES = ["boot", "https", "data", "attr", "steam"];
    var PROBE_MS = 9000;
    var eng = {
        panel: null, ready: false, created: 0, lastMsg: 0, tries: 0, mode: 0, log: [], seen: {},
        sent: "", sentAt: 0, cmds: 0, msgs: 0, raw: "", fail: "",
        k: "", st: "idle", title: "", err: "", w: 0, caps: null, http: true
    };

    function modeName() {
        return MODES[eng.mode % MODES.length];
    }

    function modeUrl(mode) {
        if (mode === "boot") { return BOOT_URL; }
        if (mode === "data") { return ENGINE_URL; }
        if (mode === "steam") { return PROBE_URL; }
        return ENGINE_HOSTED;
    }

    function seenText() {
        var a = [];
        var k;
        for (k in eng.seen) { a.push(k + "×" + eng.seen[k]); }
        return a.length ? a.join(", ") : "ответов нет";
    }
    var playSeq = 0;
    var desiredKey = "";

    function newKey(id) {
        playSeq++;
        return id + ":" + playSeq + ":" + (Date.now() % 1000000);
    }

    // Страница движка живёт внутри окна (как у Lockify) и показывает своё состояние; до первого
    // открытия окна она невидимая под корнем HUD. Ответы не обязательны: команды шлём и вслепую.
    function engineCreate() {
        try {
            var parent = valid(ui.screen) ? ui.screen : $.GetContextPanel();
            if (!parent) { return; }
            if (valid(eng.panel)) {
                try { eng.panel.DeleteAsync(0); } catch (e) {}
            }
            var mode = modeName();
            var url = modeUrl(mode);
            eng.ready = false;
            eng.sent = "";
            eng.sentAt = 0;
            eng.cmds = 0;
            eng.msgs = 0;
            eng.raw = "";
            eng.fail = "";
            eng.seen = {};
            eng.k = "";
            eng.st = "idle";
            eng.title = "";
            eng.created = Date.now();
            eng.lastMsg = 0;
            var p = null;
            if (mode === "attr") {
                try { p = $.CreatePanel("CitadelHTMLPanel", parent, "EfirEngine", { url: url }); } catch (e1) { p = null; }
            }
            if (!p) { p = $.CreatePanel("CitadelHTMLPanel", parent, "EfirEngine"); }
            if (valid(ui.screen)) {
                p.AddClass("EfirEngine");
            } else {
                p.style.width = "32px";
                p.style.height = "32px";
                p.style.opacity = "0";
            }
            p.hittest = false;
            eng.panel = p;
            $.RegisterEventHandler("HTMLTitle", p, function (x, y) {
                if (!alive() || p !== eng.panel) { return; }
                var t = typeof y === "string" ? y : (typeof x === "string" ? x : "");
                var key = t.slice(0, 20);
                eng.msgs++;
                eng.raw = t;
                eng.seen[key] = (eng.seen[key] || 0) + 1;
                try { onEngineTitle(t); } catch (e) { log("движок: " + e); }
                refreshNow();
            });
            // Адрес задаём не сразу: панели нужен кадр, чтобы завести встроенный браузер.
            if (mode !== "attr") {
                later(0.5, function () {
                    if (p !== eng.panel || !valid(p)) { return; }
                    try { p.SetURL(url); } catch (e2) { eng.fail = String(e2); }
                });
            }
        } catch (e3) {
            eng.fail = String(e3);
            log("движок не создан: " + e3);
        }
    }

    function engineEnsure() {
        if (!valid(eng.panel)) { engineCreate(); }
    }

    function desired() {
        var st = S.on ? BY_ID[S.last] : null;
        return {
            k: st ? desiredKey : "",
            u: st ? st.streams : [],
            v: S.vol / 100,
            m: !!S.muted,
            p: !!st
        };
    }

    function engineSync(force) {
        if (S.on) { engineEnsure(); }
        // Команды только после ответа страницы: javascript:-адрес до загрузки сбивает саму загрузку.
        if (!valid(eng.panel) || !eng.ready) { return; }
        var json = JSON.stringify(desired());
        if (!force && json === eng.sent) { return; }
        eng.sent = json;
        eng.sentAt = Date.now();
        eng.cmds++;
        try {
            eng.panel.SetURL("javascript:E.set('" + b64(json) + "');void(0)");
        } catch (e) {}
    }

    function onEngineTitle(title) {
        if (typeof title !== "string" || title.indexOf("EFIR{") !== 0) { return; }
        var m = null;
        try { m = JSON.parse(title.substring(4)); } catch (e) { return; }
        if (!m) { return; }
        var first = !eng.ready;
        eng.ready = true;
        eng.tries = 0;
        eng.lastMsg = Date.now();
        eng.k = String(m.k || "");
        eng.st = String(m.s || "idle");
        eng.title = clean(m.t || "");
        eng.err = String(m.e || "");
        eng.w = m.w | 0;
        var http = m.x === undefined ? true : !!m.x;
        if ((typeof m.c === "string" && m.c !== eng.caps) || http !== eng.http) {
            eng.caps = typeof m.c === "string" ? m.c : eng.caps;
            eng.http = http;
            applyCaps();
        }
        var want = desired();
        if (first) {
            engineSync(true);
        } else if ((eng.k !== want.k || (want.p && eng.st === "idle")) && Date.now() - eng.sentAt > 1500) {
            engineSync(true);
        }
        refreshNow();
    }

    // Станции, у которых нет ни одного потока в понятном игре формате, убираем из списков.
    function applyCaps() {
        var caps = eng.caps;
        if (typeof caps !== "string" || caps.indexOf("m") < 0) { return; }
        var dirty = false;
        for (var i = 0; i < STATIONS.length; i++) {
            var st = STATIONS[i];
            var ok = false;
            for (var j = 0; j < st.streams.length; j++) {
                var c = st.streams[j].c;
                var secure = /^https:/i.test(st.streams[j].u) || /^https:/i.test(st.streams[j].h || "");
                if ((!c || caps.indexOf(c) >= 0) && (eng.http || secure)) { ok = true; break; }
            }
            if (st.ok !== ok) { st.ok = ok; dirty = true; }
        }
        if (dirty) { refreshAll(); }
    }

    // Если страница из data:-адреса молчит 25 с, пробуем ту же страницу с GitHub Pages (там нет
    // http-потоков), потом возвращаемся к data: и дальше работаем вслепую, повторяя команду.
    function watch() {
        if (S.on || valid(eng.panel)) {
            var now = Date.now();
            if (!valid(eng.panel)) {
                engineCreate();
            } else if (!eng.ready) {
                if (now - eng.created > PROBE_MS && eng.tries < MODES.length * 2) {
                    eng.log.push(modeName() + " " + Math.round((now - eng.created) / 1000) + " с: " + seenText());
                    if (eng.log.length > 6) { eng.log.shift(); }
                    eng.tries++;
                    eng.mode++;
                    engineCreate();
                }
            } else if (now - eng.lastMsg > 30000) {
                engineCreate();
            } else {
                engineSync(false);
                if (S.on && eng.sentAt > 0 && eng.k !== desiredKey && now - eng.sentAt > 4000) {
                    engineSync(true);
                }
            }
        }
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
        if (!BY_ID[S.last]) { return; }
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
        } else if (BY_ID[S.last]) {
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
            { id: "all", title: "Все станции", n: total },
            { id: "fav", title: "Избранное", n: stationsOf("fav").length },
            { id: "rec", title: "Недавние", n: stationsOf("rec").length }
        ];
        for (i = 0; i < GENRES.length; i++) {
            if (counts[i] > 0) { cats.push({ id: "g" + i, title: GENRES[i].title, n: counts[i] }); }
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
        var g = st.g.length && GENRES[st.g[0]] ? GENRES[st.g[0]].title : "";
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
        if (!STATIONS.length) { return "Каталог станций пуст"; }
        if (norm(query)) { return "Ничего не найдено"; }
        if (S.cat === "fav") { return "Нажмите на звезду слева от станции, и она появится здесь"; }
        if (S.cat === "rec") { return "Здесь появятся станции, которые вы включали"; }
        return "Здесь пока пусто";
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
            text(mk("Label", ui.more, "", "EfirMoreLabel"), "ПОКАЗАТЬ ЕЩЁ (осталось " + (view.length - shown) + ")");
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
        text(ui.head, (norm(query) ? "ПОИСК" : catTitle(S.cat).toUpperCase()) + ": " + view.length);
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
        if (!BY_ID[S.last]) { return "Выберите станцию из списка"; }
        if (!S.on) { return "Остановлено"; }
        if (!eng.ready) {
            if (!valid(eng.panel)) { return eng.fail ? "Звуковой движок не создан" : "Запуск..."; }
            if (eng.tries >= MODES.length * 2) { return "Страница движка не загружается ни одним способом"; }
            return "Запуск движка, способ " + modeName() + ", " + Math.round((Date.now() - eng.created) / 1000) + " с";
        }
        if (eng.k !== desiredKey) { return "Подключение..."; }
        if (eng.st === "playing") { return eng.title || "В эфире"; }
        if (eng.st === "buffering") { return "Буферизация..."; }
        if (eng.st === "retry") {
            if (eng.err === "format") { return "Игра не умеет играть этот поток"; }
            return "Станция не отвечает, повтор через " + Math.max(1, eng.w) + " с";
        }
        return "Подключение...";
    }

    function isLive() {
        return S.on && eng.ready && eng.k === desiredKey && eng.st === "playing";
    }

    // Строка для отчёта об ошибке: что с движком, сколько команд ушло и ответов пришло.
    function diagText() {
        var s = "движок: ";
        if (valid(eng.panel)) {
            s += modeName() + " " + Math.round((Date.now() - eng.created) / 1000) + " с, " + seenText();
        } else {
            s += "нет";
        }
        if (eng.fail) { s += ", ошибка " + eng.fail; }
        s += "; команд " + eng.cmds;
        if (eng.log.length) { s += "; раньше: " + eng.log.join(" | "); }
        return s + "; v" + VERSION;
    }

    function refreshNow() {
        var st = BY_ID[S.last];
        var live = isLive();
        if (valid(ui.esc)) {
            cls(ui.esc, "EfirOn", S.on && !!st);
            cls(ui.esc, "EfirLive", live);
            text(ui.escStation, S.on && st ? st.name : "");
        }
        if (!valid(ui.root)) { return; }
        text(ui.nowName, st ? st.name : "Эфир");
        text(ui.nowStatus, statusText());
        text(ui.diag, diagText());
        cls(ui.foot, "EfirOn", S.on && !!st);
        cls(ui.foot, "EfirLive", live);
        cls(ui.foot, "EfirTrouble", S.on && eng.st === "retry");
    }

    function refreshVol() {
        if (!valid(ui.root)) { return; }
        try { ui.volFill.style.width = (S.muted ? 0 : S.vol) + "%"; } catch (e) {}
        text(ui.volLabel, S.muted ? "ВЫКЛ" : S.vol + "%");
        cls(ui.vol, "EfirMuted", S.muted || S.vol === 0);
    }

    function refreshAuto() {
        text(ui.autoLabel, "Включать при входе в игру: " + (S.auto ? "да" : "нет"));
        cls(ui.auto, "EfirAutoOn", S.auto);
    }

    function refreshAll() {
        if (!valid(ui.root)) { refreshNow(); return; }
        text(ui.sub, "радио · " + stationsOf("all").length + " станций");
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
        text(mk("Label", b, "", "EfirBtnLabel"), label);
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
        text(mk("Label", head, "", "EfirTitle"), "ЭФИР");
        var sub = mk("Label", head, "", "EfirSubtitle");
        mk("Panel", head, "", "EfirSpacer");
        var searchBox = mk("Panel", head, "", "EfirSearchBox");
        mk("Panel", searchBox, "", "EfirSearchIcon");
        var search = null;
        try {
            search = $.CreatePanel("TextEntry", searchBox, "EfirSearch");
            search.AddClass("EfirSearch");
            try { search.SetMaxChars(40); } catch (e4) {}
            on(search, "oncancel", close);
            on(search, "ontextentrychange", onSearch);
            var hint = mk("Label", searchBox, "", "EfirSearchHint");
            text(hint, "Поиск станции или города");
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
        var diag = mk("Label", left, "", "EfirDiag");
        var right = mk("Panel", body, "", "EfirRight");
        var listHead = mk("Label", right, "", "EfirListHead");
        var list = mk("Panel", right, "EfirList", "EfirList");

        // Экран движка: страница сама пишет своё состояние, это видно при разборе проблем
        var screen = mk("Panel", win, "", "EfirScreen");
        screen.hittest = false;

        // Подвал
        var foot = mk("Panel", win, "", "EfirFooter");
        iconButton(foot, "EfirPlay", "EfirPlayIcon", toggle);
        var now = mk("Panel", foot, "", "EfirNow");
        var nowName = mk("Label", now, "", "EfirNowName");
        var nowStatus = mk("Label", now, "", "EfirNowStatus");
        var nav = mk("Panel", foot, "", "EfirNav");
        iconButton(nav, "EfirNavBtn", "EfirPrevIcon", function () { step(-1); });
        iconButton(nav, "EfirNavBtn", "EfirNextIcon", function () { step(1); });
        textButton(nav, "EfirRandom", "СЛУЧАЙНАЯ", random);
        var vol = mk("Panel", foot, "", "EfirVol");
        iconButton(vol, "EfirMute", "EfirMuteIcon", toggleMute);
        textButton(vol, "EfirStep", "-", function () { setVol((S.muted ? 0 : S.vol) - 5); });
        var track = mk("Panel", vol, "", "EfirVolTrack");
        var volFill = mk("Panel", track, "", "EfirVolFill");
        var slices = mk("Panel", track, "", "EfirVolSlices");
        for (var i = 0; i < 20; i++) {
            (function (n) {
                var s = mk("Panel", slices, "", "EfirVolSlice");
                on(s, "onactivate", function () { setVol((n + 1) * 5); });
            })(i);
        }
        textButton(vol, "EfirStep", "+", function () { setVol((S.muted ? 0 : S.vol) + 5); });
        var volLabel = mk("Label", vol, "", "EfirVolLabel");

        ui.root = root;
        ui.win = win;
        ui.sub = sub;
        ui.searchBox = searchBox;
        ui.search = search;
        ui.cats = catsPanel;
        ui.auto = auto;
        ui.autoLabel = autoLabel;
        ui.diag = diag;
        ui.screen = screen;
        ui.head = listHead;
        ui.list = list;
        ui.foot = foot;
        ui.nowName = nowName;
        ui.nowStatus = nowStatus;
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
        text(mk("Label", btn, "EfirEscLabel", "menuButtonLabel EfirEscLabel"), "РАДИО");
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
        log("пункт «РАДИО» добавлен в меню");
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
        desired: desired,
        statusText: statusText
    };

    try {
        boot();
    } catch (e) {
        log("запуск не удался: " + e);
    }
})();
