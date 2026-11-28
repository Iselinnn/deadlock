/*
* Эфир: звуковой движок. Страница живёт в скрытой CitadelHTMLPanel (встроенный в игру Chromium).
* Команды приходят из Panorama как javascript:-адреса (E.set), ответы уходят через document.title.
* Каждое сообщение — полный снимок состояния, поэтому потеря отдельного сообщения ничего не ломает.
*/
(function () {
'use strict';
var a = document.getElementById('a');
var want = { k: '', u: [], v: 0.5, m: false, p: false };
var st = 'idle';
var idx = -1;
var useHttp = false;
var title = '';
var err = '';
var seq = 0;
var gen = 0;
var fails = 0;
var played = false;
var again = 0;
var playSince = 0;
var lastT = -1;
var lastAdv = 0;
var retryAt = 0;
var fade = 1;
var tConn = 0;
var tRetry = 0;
var tTitle = 0;
var tFade = 0;
var titleCtl = null;
var dirty = false;
var lastSent = 0;
var d = document.getElementById('d');
var HTTP = String(location.protocol) !== 'https:';
function usable(s) {
return !!s && !!s.u && can(s.c) && (HTTP || /^https:/i.test(s.u) || /^https:/i.test(s.h || ''));
}
function show() {
try {
d.textContent = 'efir ' + st + (err ? ' [' + err + ']' : '') + ' | ' + (want.k || '-') +
(title ? ' | ' + title : '') + ' | caps ' + caps() + (HTTP ? '' : ' (без http)') +
' | ' + String(navigator.userAgent).replace(/^.*(Chrome\/\S+).*$/, '$1');
} catch (e) {}
}
var MIME = {
m: 'audio/mpeg',
a: 'audio/aac',
o: 'audio/ogg; codecs="vorbis"',
p: 'audio/ogg; codecs="opus"',
f: 'audio/flac',
h: 'application/vnd.apple.mpegurl'
};
function can(c) {
var m = MIME[c];
if (!m) { return true; }
try { return a.canPlayType(m) !== ''; } catch (e) { return true; }
}
function caps() {
var s = '';
var k;
for (k in MIME) { if (can(k)) { s += k; } }
return s;
}
function send() {
dirty = false;
lastSent = Date.now();
seq++;
var left = st === 'retry' ? Math.max(0, Math.round((retryAt - lastSent) / 1000)) : 0;
try {
document.title = 'EFIR' + JSON.stringify({
n: seq, k: want.k, s: st, i: idx, h: useHttp ? 1 : 0,
t: title, e: err, w: left, c: caps(), x: HTTP ? 1 : 0
});
} catch (e) {}
show();
}
function post() {
if (Date.now() - lastSent > 100) { send(); } else { dirty = true; }
}
setInterval(function () {
if (dirty || Date.now() - lastSent > 4000 || st === 'retry') { send(); }
}, 250);
function setVol() {
var v = Math.max(0, Math.min(1, want.v));
try {
a.volume = Math.max(0, Math.min(1, v * v * fade));
a.muted = !!want.m;
} catch (e) {}
}
function fadeIn() {
clearInterval(tFade);
fade = 0;
setVol();
tFade = setInterval(function () {
fade = Math.min(1, fade + 0.1);
setVol();
if (fade >= 1) { clearInterval(tFade); }
}, 50);
}
function stopTitle() {
clearInterval(tTitle);
tTitle = 0;
if (titleCtl) { try { titleCtl.abort(); } catch (e) {} titleCtl = null; }
}
function clearTimers() {
clearTimeout(tConn);
clearTimeout(tRetry);
clearInterval(tFade);
fade = 1;
}
function silence() {
try { a.pause(); } catch (e) {}
try { a.removeAttribute('src'); a.load(); } catch (e2) {}
}
function nextPlayable(from) {
var i;
for (i = from; i < want.u.length; i++) {
if (usable(want.u[i])) { return i; }
}
return -1;
}
function firstPlayable() {
var n = nextPlayable(0);
return n < 0 ? 0 : n;
}
function start(i, http, keep) {
gen++;
var g = gen;
clearTimers();
stopTitle();
if (!keep) { played = false; again = 0; }
idx = i;
useHttp = !!http;
title = '';
err = '';
var s = want.u[i];
if (!s || !s.u) { idx = -1; fail('empty'); return; }
st = 'connecting';
post();
lastT = -1;
lastAdv = Date.now();
try {
a.src = (useHttp && s.h) ? s.h : s.u;
fade = 1;
setVol();
var p = a.play();
if (p && p.then) {
p.then(null, function (e) {
if (g !== gen) { return; }
if (e && e.name === 'AbortError') { return; }
fail(e && e.name === 'NotAllowedError' ? 'autoplay' : (e && e.name === 'NotSupportedError' ? 'format' : 'play'));
});
}
} catch (e3) {
fail('play');
return;
}
tConn = setTimeout(function () {
if (g === gen && st === 'connecting') { fail('timeout'); }
}, 12000);
}
function fail(why) {
if (!want.p) { return; }
clearTimers();
stopTitle();
var s = want.u[idx];
if (s && played && again < 2) {
again++;
start(idx, useHttp, true);
return;
}
if (s && s.h && !useHttp && s.h !== s.u && (HTTP || /^https:/i.test(s.h))) {
start(idx, true, false);
return;
}
var n = idx >= 0 ? nextPlayable(idx + 1) : -1;
if (n >= 0) {
start(n, false, false);
return;
}
fails++;
var wait = Math.min(60, 4 * Math.pow(2, Math.min(fails - 1, 4)));
gen++;
var g = gen;
st = 'retry';
err = why || 'error';
idx = -1;
title = '';
retryAt = Date.now() + wait * 1000;
silence();
post();
tRetry = setTimeout(function () {
if (g === gen && want.p) { start(firstPlayable(), false, false); }
}, wait * 1000);
}
a.addEventListener('playing', function () {
if (!want.p) { return; }
clearTimeout(tConn);
lastAdv = Date.now();
if (st !== 'playing') {
var first = st === 'connecting';
st = 'playing';
err = '';
fails = 0;
if (first) {
played = true;
playSince = Date.now();
fadeIn();
startTitle();
}
post();
}
});
a.addEventListener('waiting', function () {
if (want.p && st === 'playing') { st = 'buffering'; post(); }
});
a.addEventListener('error', function () {
if (!a.error || !want.p) { return; }
if (st === 'idle' || st === 'retry') { return; }
fail(a.error.code === 4 ? 'format' : 'network');
});
a.addEventListener('ended', function () {
if (want.p && st !== 'idle' && st !== 'retry') { fail('ended'); }
});
setInterval(function () {
if (!want.p || (st !== 'playing' && st !== 'buffering')) { return; }
var now = Date.now();
var t = a.currentTime;
if (t !== lastT) {
lastT = t;
lastAdv = now;
if (st === 'buffering') { st = 'playing'; post(); }
if (now - playSince > 20000) { again = 0; }
return;
}
if (now - lastAdv > 12000) { fail('stall'); return; }
if (now - lastAdv > 2500 && st === 'playing') { st = 'buffering'; post(); }
if (a.paused) {
try { var p = a.play(); if (p && p.then) { p.then(null, function () {}); } } catch (e) {}
}
}, 1000);
/* ---------- название трека ---------- */
function setTitle(t) {
t = String(t || '').replace(/\s+/g, ' ').replace(/^[\s\-–—|:.]+|[\s\-–—|:]+$/g, '');
if (t.length > 140) { t = t.slice(0, 139) + '…'; }
if (/^(unknown|untitled|no name|n\/a|null|undefined)$/i.test(t)) { t = ''; }
if (t !== title) { title = t; post(); }
}
function decode(b) {
var n = b.length;
while (n > 0 && b[n - 1] === 0) { n--; }
b = b.subarray(0, n);
try { return new TextDecoder('utf-8', { fatal: true }).decode(b); } catch (e) {}
try { return new TextDecoder('windows-1251').decode(b); } catch (e2) {}
return '';
}
function parseIcy(b) {
var m = /StreamTitle='([\s\S]*?)';/.exec(decode(b));
return m ? m[1] : '';
}
function icy(s, g) {
if (!window.fetch || !window.AbortController || !window.TextDecoder) { return; }
if (titleCtl) { try { titleCtl.abort(); } catch (e) {} }
var ctl = new AbortController();
titleCtl = ctl;
var kill = setTimeout(function () { try { ctl.abort(); } catch (e) {} }, 15000);
var done = function (b) {
clearTimeout(kill);
try { ctl.abort(); } catch (e) {}
if (g === gen && b) { setTitle(parseIcy(b)); }
};
fetch((useHttp && s.h) ? s.h : s.u, {
headers: { 'Icy-MetaData': '1' }, signal: ctl.signal, cache: 'no-store', credentials: 'omit'
}).then(function (r) {
var mi = parseInt(r.headers.get('icy-metaint') || '', 10) || s.m || 0;
if (!mi || !r.body || !r.body.getReader) { done(null); return null; }
var rd = r.body.getReader();
var need = mi;
var len = -1;
var buf = null;
var got = 0;
var blocks = 0;
var pump = function () {
return rd.read().then(function (x) {
if (x.done) { done(null); return null; }
var c = x.value;
var p = 0;
var k;
while (p < c.length) {
if (need > 0) {
k = Math.min(need, c.length - p);
need -= k;
p += k;
} else if (len < 0) {
len = c[p] * 16;
p++;
if (len === 0) {
blocks++;
if (blocks >= 3) { done(null); return null; }
need = mi;
len = -1;
} else {
buf = new Uint8Array(len);
got = 0;
}
} else {
k = Math.min(len - got, c.length - p);
buf.set(c.subarray(p, p + k), got);
got += k;
p += k;
if (got === len) { done(buf); return null; }
}
}
return pump();
});
};
return pump();
}).then(null, function () { clearTimeout(kill); });
}
function status(s, g) {
if (!window.fetch || !s.s) { return; }
fetch(s.s, { cache: 'no-store', credentials: 'omit' }).then(function (r) {
return r.json();
}).then(function (j) {
if (g !== gen) { return; }
var src = j && j.icestats && j.icestats.source;
if (!src) { return; }
if (!Array.isArray(src)) { src = [src]; }
var mount = String(s.o || '');
var i;
for (i = 0; i < src.length; i++) {
var lu = String(src[i].listenurl || '');
if (mount && lu.slice(-mount.length) === mount) {
var t = String(src[i].title || '');
if (src[i].artist && t) { t = src[i].artist + ' - ' + t; }
setTitle(t);
return;
}
}
}).then(null, function () {});
}
function startTitle() {
stopTitle();
var s = want.u[idx];
if (!s || !s.t) { return; }
var g = gen;
var run = function () {
if (g !== gen || !want.p) { return; }
if (s.t === 'i') { icy(s, g); } else if (s.t === 's') { status(s, g); }
};
setTimeout(run, 1500);
tTitle = setInterval(run, 25000);
}
/* ---------- команды из игры ---------- */
function b64d(s) {
s = String(s).replace(/-/g, '+').replace(/_/g, '/');
while (s.length % 4) { s += '='; }
var bin = atob(s);
var n = bin.length;
var bytes = new Uint8Array(n);
var i;
for (i = 0; i < n; i++) { bytes[i] = bin.charCodeAt(i); }
return new TextDecoder('utf-8').decode(bytes);
}
function apply(o) {
var k = String(o.k || '');
var p = !!o.p;
var restart = p && (k !== want.k || !want.p);
want = { k: k, u: Array.isArray(o.u) ? o.u : [], v: +o.v || 0, m: !!o.m, p: p };
setVol();
if (!p) {
gen++;
clearTimers();
stopTitle();
silence();
st = 'idle';
idx = -1;
title = '';
err = '';
fails = 0;
send();
return;
}
if (restart) {
fails = 0;
start(firstPlayable(), false, false);
} else {
send();
}
}
window.E = {
set: function (b) {
var o;
try { o = JSON.parse(b64d(b)); } catch (e) { return; }
if (o) { apply(o); }
},
ping: function () { send(); }
};
send();
})();
