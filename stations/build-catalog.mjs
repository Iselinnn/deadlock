#!/usr/bin/env node
// Deadlock Radio: builds stations.ru.json (catalog of Russian internet radio streams).
//
//   node stations/build-catalog.mjs                 full run, rewrites stations.ru.json + REPORT.md next to this file
//   node stations/build-catalog.mjs --limit 60      smoke run on the 60 most voted entries (writes to a temp dir)
//   node stations/build-catalog.mjs --concurrency 20
//   node stations/build-catalog.mjs --probe URL     debug: probe one stream URL and print everything we learn
//
// Other options: --out-dir DIR, --cache-dir DIR (keep/reuse raw source responses), --refresh (ignore that cache),
//                --dump FILE (full probe data as JSON), --reuse-probes FILE (dev only: skip probing, reuse a dump),
//                --per-ip N (parallel requests per server IP, default 6).
//
// No dependencies: Node >= 22 built-ins only. Sources: radio-browser.info (countrycode RU) and radiorecord.ru API.

import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import dns from 'node:dns';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const T0 = Date.now();
const HERE = path.dirname(fileURLToPath(import.meta.url));
const log = (...a) => console.log(...a);
function fatal(msg) { console.error(msg); process.exit(2); }

// ------------------------------------------------------------------------------------------------ config

const API_UA = 'DeadlockRadioCatalog/0.1 (station catalog builder for a game radio mod)';
// The player is an embedded Chromium, so streams are probed with a browser-like User-Agent.
const STREAM_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
const RB_MIRRORS = ['de1.api.radio-browser.info', 'de2.api.radio-browser.info', 'fi1.api.radio-browser.info', 'all.api.radio-browser.info'];
const RB_PATH = '/json/stations/bycountrycodeexact/RU?hidebroken=false&limit=100000'; // without limit the API returns only 1000
const RR_URL = 'https://www.radiorecord.ru/api/stations/';

const TMO = { connect: 8000, headers: 8000, firstByte: 8000, body: 6000, bodyMeta: 14000, vConnect: 5000, vHeaders: 6000 };
const MIN_AUDIO = 16384;      // bytes of audio we want for sniffing
const SOFT_AUDIO = 4096;      // ...but slow streams may stop here after SOFT_MS
const SOFT_MS = 2500;
const MAX_TEXT = 65536;
const MAX_META_READ = 140000; // hard cap when icy-metaint is large
const MAX_REDIRECTS = 5;
const MAX_STREAMS_PER_STATION = 4;

const GENRES = [
  ['pop', 'Поп'], ['rock', 'Рок'], ['metal', 'Метал'], ['chanson', 'Шансон'], ['retro', 'Ретро'],
  ['dance', 'Танцевальная и электроника'], ['rap', 'Рэп и хип-хоп'], ['jazz', 'Джаз и блюз'], ['classical', 'Классика'],
  ['relax', 'Релакс и лаунж'], ['talk', 'Разговорное и новости'], ['kids', 'Детское'], ['folk', 'Народная и этника'],
  ['humor', 'Юмор'], ['religion', 'Религия'], ['sport', 'Спорт'], ['soundtrack', 'Саундтреки и игры'],
  ['regional', 'Региональные'], ['other', 'Разное'],
];

const ARGS = parseArgs(process.argv.slice(2));

function parseArgs(argv) {
  const o = { limit: 0, concurrency: 40, perIp: 6, outDir: '', cacheDir: '', dump: '', reuse: '', probe: '', refresh: false, help: false };
  const flat = [];
  for (const a of argv) { const m = /^(--[a-z-]+)=(.*)$/s.exec(a); if (m) flat.push(m[1], m[2]); else flat.push(a); }
  for (let i = 0; i < flat.length; i++) {
    const a = flat[i];
    const val = () => { if (i + 1 >= flat.length) fatal(`Missing value for ${a}`); return flat[++i]; };
    const int = () => { const n = Number.parseInt(val(), 10); if (!Number.isFinite(n) || n < 0) fatal(`Bad number for ${a}`); return n; };
    switch (a) {
      case '--limit': o.limit = int(); break;
      case '--concurrency': o.concurrency = Math.max(1, int()); break;
      case '--per-ip': o.perIp = Math.max(1, int()); break;
      case '--out-dir': o.outDir = val(); break;
      case '--cache-dir': o.cacheDir = val(); break;
      case '--dump': o.dump = val(); break;
      case '--reuse-probes': o.reuse = val(); break;
      case '--probe': o.probe = val(); break;
      case '--refresh': o.refresh = true; break;
      case '-h': case '--help': o.help = true; break;
      default: fatal(`Unknown argument: ${a}`);
    }
  }
  return o;
}

// ------------------------------------------------------------------------------------------------ small utils

const EMPTY = Buffer.alloc(0);
const DEC_UTF8 = new TextDecoder('utf-8', { fatal: true });
const DEC_1251 = new TextDecoder('windows-1251');
function decodeBytes(buf) { try { return DEC_UTF8.decode(buf); } catch { return DEC_1251.decode(buf); } }
function fixHeaderText(v) { return v ? decodeBytes(Buffer.from(String(v), 'latin1')).replace(/\s+/g, ' ').trim() : ''; }
function num(v) { const n = Number(v); return Number.isFinite(n) ? n : 0; }
function fnv(s) { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); } return h >>> 0; }
function countBy(arr, f) { const m = new Map(); for (const x of arr) { const k = f(x); if (k === undefined || k === null) continue; m.set(k, (m.get(k) || 0) + 1); } return m; }
function fmtHist(m, order) {
  const e = [...m.entries()];
  if (order) e.sort((a, b) => order.indexOf(a[0]) - order.indexOf(b[0])); else e.sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0])));
  return e.map(([k, v]) => `${k} ${v}`).join(', ') || '-';
}
function stripBrackets(h) { return h.startsWith('[') && h.endsWith(']') ? h.slice(1, -1) : h; }
function hostOf(href) { try { return stripBrackets(new URL(href).hostname.toLowerCase()); } catch { return ''; } }
function safeDecode(s) { try { return decodeURIComponent(s); } catch { return s; } }

class Sem {
  constructor(n) { this.n = n; this.q = []; }
  acquire() { if (this.n > 0) { this.n--; return Promise.resolve(); } return new Promise((r) => this.q.push(r)); }
  release() { const r = this.q.shift(); if (r) r(); else this.n++; }
}

async function pool(items, n, worker) {
  let i = 0;
  const run = async () => {
    while (i < items.length) {
      const idx = i++;
      try { await worker(items[idx], idx); } catch (e) { STATS.workerErrors++; log(`  ! worker error: ${e && e.stack ? e.stack : e}`); }
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(n, items.length)) }, run));
}

function withTimeout(p, ms, onTimeout) {
  let t;
  return Promise.race([p, new Promise((res) => { t = setTimeout(() => res(onTimeout()), ms); })]).finally(() => clearTimeout(t));
}

const STATS = { requests: 0, rawFallbacks: 0, workerErrors: 0, inflight: 0 };
const PROBED = new Set(); // every URL we issued a stream GET for in this run

// ------------------------------------------------------------------------------------------------ URL handling

const SLD2 = new Set(['com.ru', 'net.ru', 'org.ru', 'pp.ru', 'msk.ru', 'spb.ru', 'co.uk', 'org.uk', 'com.ua', 'in.ua', 'org.ua', 'com.br', 'com.au', 'co.jp', 'com.tr', 'com.cn', 'co.il', 'co.za', 'com.mx', 'com.ar', 'co.nz', 'com.pl', 'co.in', 'com.kz']);
function regDomain(host) {
  host = String(host || '').toLowerCase();
  if (!host || net.isIP(host)) return host;
  const p = host.split('.');
  if (p.length <= 2) return host;
  const last2 = p.slice(-2).join('.');
  return SLD2.has(last2) ? p.slice(-3).join('.') : last2;
}

// Query parameters that are cache busters, trackers or expiring tokens (not part of the stream identity).
const JUNK_KEYS = new Set(['_', 'rnd', 'rand', 'random', 'nocache', 'no-cache', 'cache', 'cache-ignore', 'cachebuster', 'cb', 'ts', 'time', 'timestamp',
  '_ga', '_gl', 'ref', 'referrer', 'utm_source', 'utm_medium', 'utm_campaign', 'fbclid',
  'token', 'md5', 'expires', 'exp', 'sig', 'sign', 'signature', 'hash', 'zs', 'zt', 't302', 'uuid', 'auth', 'jwt', 'session', 'sessionid', 'date', 'start']);
const JUNK_IF_NUMERIC = new Set(['t', 'x', 'v', 'n', 'r', 'e', 's']);
const TOKEN_KEYS = new Set(['token', 'md5', 'e', 'expires', 'exp', 'sig', 'sign', 'signature', 'hash', 'zs', 'zt', 't302', 'uuid', 'auth', 'jwt', 'session', 'sessionid']);
function splitQuery(search) {
  const kept = []; let tokenized = false; let removed = false;
  for (const part of String(search || '').replace(/^\?/, '').split('&')) {
    if (!part) continue;
    const eq = part.indexOf('=');
    const k = (eq < 0 ? part : part.slice(0, eq)).toLowerCase();
    const v = eq < 0 ? '' : part.slice(eq + 1);
    let junk = false;
    if (v === '') junk = true;                                   // bare "?1712236441774", "?5c80d70c"
    else if (JUNK_KEYS.has(k)) junk = true;
    else if (JUNK_IF_NUMERIC.has(k) && /^[0-9a-f._-]{4,}$/i.test(v)) junk = true;
    if (junk) { removed = true; if (TOKEN_KEYS.has(k) || /^eyJ/.test(v)) tokenized = true; } else kept.push(part);
  }
  return { kept, tokenized, removed };
}

// Returns { orig, clean, tokenized } or null when the URL is not a usable http(s) stream URL.
function normalizeUrl(raw) {
  let s = String(raw || '').trim().replace(/&amp;/gi, '&');
  if (!s) return null;
  let u;
  try { u = new URL(s); } catch { return null; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  if (u.username || u.password || !u.hostname) return null;
  u.hash = '';
  const orig = u.href;
  const q = splitQuery(u.search);
  let clean = orig;
  if (q.removed) { const c = new URL(orig); c.search = q.kept.length ? '?' + q.kept.join('&') : ''; clean = c.href; }
  return { orig, clean, tokenized: q.tokenized };
}

// Identity of a stream URL for dedup: ignores scheme, default ports, trailing ";", "/" and junk query parameters.
function streamKey(href) {
  let u;
  try { u = new URL(href); } catch { return String(href); }
  const host = stripBrackets(u.hostname.toLowerCase()).replace(/^www\./, '');
  const port = u.port && u.port !== '80' && u.port !== '443' ? ':' + u.port : '';
  const p = u.pathname.replace(/;[^/]*$/, '').replace(/\/{2,}/g, '/').replace(/\/+$/, '');
  const q = splitQuery(u.search).kept.slice().sort().join('&');
  return host + port + p + (q ? '?' + q : '');
}

// host:port + mount with bitrate/codec suffixes removed ("/nashe-128.mp3" and "/nashe-256" are one station).
const BITRATES = '(?:16|24|32|40|48|56|64|80|96|112|128|160|192|224|256|320)';
function mountStemKey(href) {
  let u;
  try { u = new URL(href); } catch { return ''; }
  const segs = u.pathname.split('/');
  let last = safeDecode(segs.pop() || '').toLowerCase();
  if (!last || last.startsWith(';')) return '';
  last = last.replace(/\.(mp3|aac|aacp|ogg|oga|opus|flac|m3u8?)$/, '');
  const suffix = new RegExp(`[-_.]?(?:${BITRATES}(?:k|kbps|kbit)?|mp3|aacp?|aacplus|ogg|opus|flac|hi|med|low|lo|hq|lq|high|mobile)$`);
  for (let i = 0; i < 3; i++) { const t = last.replace(suffix, ''); if (t === last) break; last = t; }
  if ((last.match(/\p{L}/gu) || []).length < 3) return '';
  const port = u.port && u.port !== '80' && u.port !== '443' ? ':' + u.port : '';
  return stripBrackets(u.hostname.toLowerCase()) + port + segs.join('/') + '/' + last;
}

// ------------------------------------------------------------------------------------------------ DNS + request layer

const resolver = new dns.promises.Resolver({ timeout: 3000, tries: 2 });
const dnsCache = new Map();
function resolveHost(host) {
  const v = net.isIP(host);
  if (v) return Promise.resolve({ addrs: [{ address: host, family: v }] });
  let p = dnsCache.get(host);
  if (!p) { p = doResolve(host); dnsCache.set(host, p); }
  return p;
}
async function doResolve(host) {
  let temporary = false;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const a = await resolver.resolve4(host);
      if (a.length) return { addrs: a.map((address) => ({ address, family: 4 })) };
      break;
    } catch (e) {
      if (e.code === 'ENOTFOUND') return { addrs: [], temporary: false, code: 'ENOTFOUND' };
      if (e.code === 'ENODATA') {
        try { const a6 = await resolver.resolve6(host); if (a6.length) return { addrs: a6.map((address) => ({ address, family: 6 })) }; } catch { /* no AAAA either */ }
        return { addrs: [], temporary: false, code: 'ENODATA' };
      }
      temporary = true; // ETIMEOUT, ESERVFAIL, EREFUSED...
    }
  }
  try { // last resort: the OS resolver
    const r = await dns.promises.lookup(host, { all: true });
    if (r.length) return { addrs: r.map(({ address, family }) => ({ address, family })) };
  } catch (e) {
    if (e.code === 'ENOTFOUND' && !temporary) return { addrs: [], temporary: false, code: 'ENOTFOUND' };
  }
  return { addrs: [], temporary: true, code: 'EAI_AGAIN' };
}

const ipSems = new Map();
function ipSem(ip) { let s = ipSems.get(ip); if (!s) { s = new Sem(ARGS.perIp); ipSems.set(ip, s); } return s; }

const FIRST_ONLY = new Set(['content-type', 'location', 'server', 'icy-name', 'icy-genre', 'icy-br', 'icy-metaint', 'icy-url', 'icy-description', 'content-length']);
function headerMap(raw) {
  const h = {};
  for (let i = 0; i + 1 < raw.length; i += 2) {
    const k = String(raw[i]).toLowerCase(); const v = String(raw[i + 1]).trim();
    if (k in h) { if (!FIRST_ONLY.has(k)) h[k] += ', ' + v; } else h[k] = v;
  }
  return h;
}

// One HTTP(S) exchange through node:http(s). Never rejects. `o.plan(R)` decides how much body to read.
function httpRequestOnce(u, addr, o) {
  return new Promise((resolve) => {
    const isHttps = u.protocol === 'https:';
    const R = { status: 0, statusText: '', headers: {}, body: EMPTY, error: null, tls: null, icyStatusLine: false, lenient: false, ended: false, ip: addr.address };
    const chunks = []; let total = 0; let done = false; let timer = null; let phase = 'connect'; let req = null; let tFirst = 0;
    const finish = (err) => {
      if (done) return; done = true; clearTimeout(timer);
      R.body = chunks.length ? Buffer.concat(chunks, total) : EMPTY;
      if (err) R.error = err;
      try { if (req) req.destroy(); } catch { /* ignore */ }
      resolve(R);
    };
    const arm = (ms, code) => { clearTimeout(timer); timer = setTimeout(() => finish({ code, phase }), ms); };
    const options = {
      protocol: u.protocol, hostname: stripBrackets(u.hostname), port: u.port ? Number(u.port) : (isHttps ? 443 : 80),
      path: (u.pathname || '/') + u.search, method: o.method || 'GET', headers: o.headers, agent: false,
      insecureHTTPParser: true, autoSelectFamily: false,
      lookup: (h, opts, cb) => { if (opts && opts.all) cb(null, [{ address: addr.address, family: addr.family }]); else cb(null, addr.address, addr.family); },
    };
    if (isHttps) options.rejectUnauthorized = false; // liveness only; validity is recorded in R.tls
    try { req = (isHttps ? https : http).request(options); } catch (e) { return finish({ code: e.code || 'EREQUEST', message: e.message, phase }); }
    arm(o.connectMs, 'ETIMEDOUT_CONNECT');
    req.on('socket', (sock) => {
      if (isHttps) {
        sock.on('secureConnect', () => {
          const err = sock.authorizationError;
          R.tls = { ok: sock.authorized === true, error: sock.authorized === true ? null : String((err && err.code) || err || 'UNAUTHORIZED') };
          phase = 'headers'; arm(o.headerMs, 'ETIMEDOUT_HEADERS');
        });
      } else {
        sock.on('connect', () => { phase = 'headers'; arm(o.headerMs, 'ETIMEDOUT_HEADERS'); });
      }
    });
    req.on('response', (res) => {
      phase = 'body';
      R.status = res.statusCode || 0; R.statusText = res.statusMessage || ''; R.headers = headerMap(res.rawHeaders || []);
      const plan = o.plan ? o.plan(R) : { mode: 'none' };
      res.on('error', () => finish(null));
      if (plan.mode === 'none') return finish(null);
      arm(plan.firstByteMs, 'ETIMEDOUT_BODY');
      res.on('data', (c) => {
        chunks.push(c); total += c.length;
        if (!tFirst) { tFirst = Date.now(); arm(plan.totalMs, 'ETIMEDOUT_BODY'); }
        if (total >= plan.need) return finish(null);
        if (plan.softNeed && total >= plan.softNeed && Date.now() - tFirst >= plan.softMs) return finish(null);
      });
      res.on('end', () => { R.ended = true; finish(null); });
      res.on('close', () => finish(null));
    });
    req.on('error', (e) => finish({ code: e.code || 'EREQUEST', message: e.message, phase }));
    req.end();
  });
}

function parseRawHead(text) {
  const lines = text.split(/\r?\n/);
  const first = (lines.shift() || '').trim();
  const m = /^(ICY|HTTP\/\d(?:\.\d)?)\s+(\d{3})\s*(.*)$/i.exec(first);
  if (!m) return null;
  const raw = [];
  for (const l of lines) { const i = l.indexOf(':'); if (i > 0) raw.push(l.slice(0, i).trim(), l.slice(i + 1).trim()); }
  return { icy: m[1].toUpperCase() === 'ICY', status: Number(m[2]), statusText: m[3], headers: headerMap(raw) };
}

// Raw-socket HTTP/1.0 GET for servers whose reply node's parser rejects (SHOUTcast v1 "ICY 200 OK"). Plain http only.
function rawRequestOnce(u, addr, o) {
  return new Promise((resolve) => {
    const R = { status: 0, statusText: '', headers: {}, body: EMPTY, error: null, tls: null, icyStatusLine: false, lenient: false, ended: false, ip: addr.address, viaRaw: true };
    const chunks = []; let total = 0; let done = false; let timer = null; let phase = 'connect'; let tFirst = 0;
    let headBuf = EMPTY; let headDone = false; let plan = null; let sock = null;
    const finish = (err) => {
      if (done) return; done = true; clearTimeout(timer);
      R.body = chunks.length ? Buffer.concat(chunks, total) : EMPTY;
      if (err) R.error = err;
      try { if (sock) sock.destroy(); } catch { /* ignore */ }
      resolve(R);
    };
    const arm = (ms, code) => { clearTimeout(timer); timer = setTimeout(() => finish({ code, phase }), ms); };
    const onBody = (c) => {
      if (!c.length) return;
      chunks.push(c); total += c.length;
      if (!tFirst) { tFirst = Date.now(); arm(plan.totalMs, 'ETIMEDOUT_BODY'); }
      if (total >= plan.need) return finish(null);
      if (plan.softNeed && total >= plan.softNeed && Date.now() - tFirst >= plan.softMs) return finish(null);
    };
    try { sock = net.connect({ host: addr.address, port: u.port ? Number(u.port) : 80, family: addr.family }); } catch (e) { return finish({ code: e.code || 'EREQUEST', message: e.message, phase }); }
    arm(o.connectMs, 'ETIMEDOUT_CONNECT');
    sock.on('connect', () => {
      phase = 'headers'; arm(o.headerMs, 'ETIMEDOUT_HEADERS');
      const lines = [`${o.method || 'GET'} ${(u.pathname || '/') + u.search} HTTP/1.0`, `Host: ${u.host}`];
      for (const [k, v] of Object.entries(o.headers || {})) lines.push(`${k}: ${v}`);
      sock.write(lines.join('\r\n') + '\r\n\r\n');
    });
    sock.on('data', (c) => {
      if (headDone) return onBody(c);
      headBuf = headBuf.length ? Buffer.concat([headBuf, c]) : c;
      let idx = headBuf.indexOf('\r\n\r\n'); let sep = 4;
      if (idx < 0) { idx = headBuf.indexOf('\n\n'); sep = 2; }
      if (idx < 0) { if (headBuf.length > 32768) finish({ code: 'EBADRESPONSE', phase }); return; }
      const parsed = parseRawHead(headBuf.subarray(0, idx).toString('latin1'));
      if (!parsed) return finish({ code: 'EBADRESPONSE', phase });
      headDone = true; phase = 'body';
      R.status = parsed.status; R.statusText = parsed.statusText; R.headers = parsed.headers; R.icyStatusLine = parsed.icy; R.lenient = !parsed.icy;
      plan = o.plan ? o.plan(R) : { mode: 'none' };
      if (plan.mode === 'none') return finish(null);
      arm(plan.firstByteMs, 'ETIMEDOUT_BODY');
      onBody(headBuf.subarray(idx + sep));
    });
    sock.on('end', () => { if (headDone) { R.ended = true; finish(null); } else finish({ code: headBuf.length ? 'EBADRESPONSE' : 'ECONNRESET', phase }); });
    sock.on('close', () => { if (headDone) finish(null); else finish({ code: 'ECONNRESET', phase }); });
    sock.on('error', (e) => finish(headDone ? null : { code: e.code || 'EREQUEST', message: e.message, phase }));
  });
}

async function requestUrl(u, o) {
  const host = stripBrackets(u.hostname);
  const res = await resolveHost(host);
  if (!res.addrs.length) return { status: 0, headers: {}, body: EMPTY, tls: null, error: { code: res.temporary ? 'EDNS_TEMPORARY' : 'EDNS_NOTFOUND', phase: 'dns' } };
  const addr = res.addrs[(fnv(host) + (o.ipShift || 0)) % res.addrs.length];
  const sem = ipSem(addr.address);
  await sem.acquire();
  STATS.requests++; STATS.inflight++;
  try {
    let r = await httpRequestOnce(u, addr, o);
    if (!r.status && r.error && /^HPE_/.test(String(r.error.code || '')) && u.protocol === 'http:') {
      STATS.rawFallbacks++;
      r = await rawRequestOnce(u, addr, o);
    }
    return r;
  } finally { STATS.inflight--; sem.release(); }
}

// ------------------------------------------------------------------------------------------------ audio sniffing

const MPA_BR = {
  v1l1: [0, 32, 64, 96, 128, 160, 192, 224, 256, 288, 320, 352, 384, 416, 448],
  v1l2: [0, 32, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384],
  v1l3: [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],
  v2l1: [0, 32, 48, 56, 64, 80, 96, 112, 128, 144, 160, 176, 192, 224, 256],
  v2l23: [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
};
const MPA_SR = { 3: [44100, 48000, 32000], 2: [22050, 24000, 16000], 0: [11025, 12000, 8000] };
const ADTS_SR = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];

function mpaFrame(b, i) {
  if (i + 4 > b.length || b[i] !== 0xff || (b[i + 1] & 0xe0) !== 0xe0) return null;
  const ver = (b[i + 1] >> 3) & 3; const lay = (b[i + 1] >> 1) & 3;
  if (ver === 1 || lay === 0) return null;
  const bri = b[i + 2] >> 4; const sri = (b[i + 2] >> 2) & 3;
  if (bri === 0 || bri === 15 || sri === 3) return null;
  const pad = (b[i + 2] >> 1) & 1; const sr = MPA_SR[ver][sri];
  let br; let len;
  if (lay === 3) { br = (ver === 3 ? MPA_BR.v1l1 : MPA_BR.v2l1)[bri]; len = (Math.floor((12 * br * 1000) / sr) + pad) * 4; }
  else if (lay === 2) { br = (ver === 3 ? MPA_BR.v1l2 : MPA_BR.v2l23)[bri]; len = Math.floor((144 * br * 1000) / sr) + pad; }
  else { br = (ver === 3 ? MPA_BR.v1l3 : MPA_BR.v2l23)[bri]; len = Math.floor(((ver === 3 ? 144 : 72) * br * 1000) / sr) + pad; }
  if (len < 24) return null;
  return { len, br, sr, sig: `${ver}/${lay}/${sr}`, layer: 4 - lay };
}
function adtsFrame(b, i) {
  if (i + 7 > b.length || b[i] !== 0xff || (b[i + 1] & 0xf6) !== 0xf0) return null;
  const sri = (b[i + 2] >> 2) & 0xf;
  if (sri > 12) return null;
  const len = ((b[i + 3] & 3) << 11) | (b[i + 4] << 3) | (b[i + 5] >> 5);
  if (len < 8) return null;
  return { len, br: 0, sr: ADTS_SR[sri], sig: `adts/${sri}/${(b[i + 2] >> 6) & 3}`, layer: 0 };
}
function frameChain(b, i, fn) {
  let n = 0; let pos = i; let first = null; let sum = 0; let reachedEnd = false;
  while (n < 16) {
    if (pos + 7 > b.length) { reachedEnd = true; break; }
    const f = fn(b, pos);
    if (!f || (first && f.sig !== first.sig)) break;
    if (!first) first = f;
    n++; sum += f.len; pos += f.len;
  }
  return { n, first, avg: n ? sum / n : 0, reachedEnd };
}
function nearestBitrate(kbps) {
  const std = [8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
  let best = std[0];
  for (const s of std) if (Math.abs(s - kbps) < Math.abs(best - kbps)) best = s;
  return best;
}
function sniffOgg(b, off) {
  const win = b.subarray(off, Math.min(b.length, off + 8192)).toString('latin1');
  if (win.includes('OpusHead')) return { codec: 'ogg', detail: 'opus', br: 0 };
  const vi = win.indexOf('\x01vorbis');
  if (vi >= 0) {
    let br = 0;
    const p = off + vi + 20;
    if (p + 4 <= b.length) { const nominal = b.readInt32LE(p); if (nominal > 8000 && nominal < 1000000) br = Math.round(nominal / 1000); }
    return { codec: 'ogg', detail: 'vorbis', br };
  }
  if (win.includes('\x7fFLAC')) return { codec: 'flac', detail: 'ogg-flac', br: 0 };
  if (win.includes('\x80theora')) return { codec: 'unknown', detail: 'ogg-theora', br: 0 };
  if (win.includes('Speex   ')) return { codec: 'unknown', detail: 'ogg-speex', br: 0 };
  return { codec: 'ogg', detail: 'ogg', br: 0 };
}
// Returns { codec, detail, br } or null when the bytes do not look like any known audio.
function sniffAudio(b, ct) {
  if (!b || b.length < 4) return null;
  let off = 0;
  if (b.length >= 10 && b[0] === 0x49 && b[1] === 0x44 && b[2] === 0x33) {
    off = 10 + (((b[6] & 0x7f) << 21) | ((b[7] & 0x7f) << 14) | ((b[8] & 0x7f) << 7) | (b[9] & 0x7f));
    if (off >= b.length - 16) return { codec: /aac/.test(ct) ? 'aac' : 'mp3', detail: 'id3-only', br: 0 };
  }
  const magic = b.toString('latin1', off, off + 4);
  if (magic === 'OggS') return sniffOgg(b, off);
  if (magic === 'fLaC') return { codec: 'flac', detail: 'flac', br: 0 };
  if (b.length > off + 8 && b.toString('latin1', off + 4, off + 8) === 'ftyp') return { codec: 'unknown', detail: 'mp4', br: 0 };
  if (magic === 'RIFF') return { codec: 'unknown', detail: 'wav', br: 0 };
  if (magic.startsWith('FLV')) return { codec: 'unknown', detail: 'flv', br: 0 };
  if (b.length > off + 377 && b[off] === 0x47 && b[off + 188] === 0x47 && b[off + 376] === 0x47) return { codec: 'unknown', detail: 'mpegts', br: 0 };
  const scanEnd = Math.min(b.length - 7, off + 12000);
  for (let i = off; i < scanEnd; i++) {
    if (b[i] !== 0xff || (b[i + 1] & 0xe0) !== 0xe0) continue;
    const isAdts = (b[i + 1] & 0x06) === 0;
    const ch = frameChain(b, i, isAdts ? adtsFrame : mpaFrame);
    if (ch.n >= 3 || (ch.n >= 2 && ch.reachedEnd)) {
      if (isAdts) return { codec: 'aac', detail: 'adts', br: nearestBitrate((ch.avg * 8 * ch.first.sr) / 1024 / 1000) };
      if (ch.first.layer === 3) return { codec: 'mp3', detail: 'mp3', br: ch.first.br };
      return { codec: 'unknown', detail: 'mp' + ch.first.layer, br: ch.first.br };
    }
  }
  const og = b.indexOf('OggS', off, 'latin1');
  if (og >= 0 && og < 8192) return sniffOgg(b, og);
  return null;
}
function codecFromCt(ct) {
  if (/audio\/(mpeg|mp3|x-mpeg|x-mp3)/.test(ct)) return 'mp3';
  if (/audio\/(aac|aacp|x-aac|mp4a-latm|x-hx-aac-adts)/.test(ct)) return 'aac';
  if (/ogg|opus|vorbis/.test(ct)) return 'ogg';
  if (/flac/.test(ct)) return 'flac';
  return '';
}
function looksText(b) {
  const n = Math.min(b.length, 512);
  if (!n) return false;
  let bad = 0;
  for (let i = 0; i < n; i++) { const c = b[i]; if (c === 0 || (c < 9) || (c > 13 && c < 32)) bad++; }
  return bad === 0;
}

// ------------------------------------------------------------------------------------------------ stream probing

const STREAM_HEADERS = { 'User-Agent': STREAM_UA, Accept: '*/*', 'Accept-Encoding': 'identity', 'Icy-MetaData': '1', Origin: 'null', Connection: 'close' };
const PLAIN_HEADERS = { 'User-Agent': STREAM_UA, Accept: '*/*', 'Accept-Encoding': 'identity', Origin: 'null', Connection: 'close' };
const REDIRECTS = new Set([301, 302, 303, 307, 308]);

function ctOf(h) { return String(h['content-type'] || '').split(';')[0].trim().toLowerCase(); }
function metaintOf(h) { const n = Number.parseInt(h['icy-metaint'] || '', 10); return Number.isFinite(n) && n > 0 ? n : 0; }
function icyBitrate(h) {
  const raw = h['icy-br'] || h['ice-bitrate'] || (/bitrate=(\d+)/.exec(h['ice-audio-info'] || '') || [])[1] || '';
  let n = Number.parseInt(String(raw), 10);
  if (!Number.isFinite(n)) return 0;
  if (n >= 8000) n = Math.round(n / 1000);
  return n >= 8 && n <= 2000 ? n : 0;
}
function ctKind(ct, pathname) {
  if (/mpegurl|scpls|x-pls|pls\+xml/.test(ct)) return 'text';
  if (/^text\/|json|xml|html/.test(ct)) return 'text';
  if (!ct || ct === 'application/octet-stream') return /\.(m3u8?|pls)$/i.test(pathname) ? 'text' : 'audio';
  return 'audio';
}
function streamPlan(R, u) {
  if (R.status !== 200 && R.status !== 206) return { mode: 'none' };
  if (ctKind(ctOf(R.headers), u.pathname) === 'text') return { mode: 'body', need: MAX_TEXT, firstByteMs: TMO.firstByte, totalMs: 5000 };
  const mi = metaintOf(R.headers);
  if (mi > 0 && mi + 4100 <= MAX_META_READ) return { mode: 'body', need: Math.max(MIN_AUDIO, mi + 4100), firstByteMs: TMO.firstByte, totalMs: TMO.bodyMeta };
  return { mode: 'body', need: MIN_AUDIO, softNeed: SOFT_AUDIO, softMs: SOFT_MS, firstByteMs: TMO.firstByte, totalMs: TMO.body };
}
function failFromError(err) {
  const c = String((err && err.code) || ''); const msg = String((err && err.message) || '');
  if (c === 'EDNS_NOTFOUND') return ['dns', false, c];
  if (c === 'EDNS_TEMPORARY') return ['dns-temporary', true, c];
  if (c.startsWith('ETIMEDOUT')) return ['timeout', true, `${c}/${err.phase || ''}`];
  if (c === 'ECONNREFUSED') return ['refused', true, c];
  if (c === 'ECONNRESET' || c === 'EPIPE' || c === 'ECONNABORTED' || /socket hang up/i.test(msg)) return ['reset', true, c || msg];
  if (c === 'EHOSTUNREACH' || c === 'ENETUNREACH' || c === 'EADDRNOTAVAIL') return ['unreachable', true, c];
  if (c.startsWith('ERR_SSL') || c.startsWith('ERR_TLS') || c === 'EPROTO' || /\b(ssl|tls)\b/i.test(msg)) return ['tls-handshake', false, c || msg];
  if (c.startsWith('HPE_') || c === 'EBADRESPONSE') return ['bad-response', false, c];
  return ['error', true, `${c} ${msg}`.trim()];
}
function failFromStatus(s) {
  if (s === 404 || s === 410) return [`http-${s}`, false, String(s)];
  if (s === 403 || s === 451 || s === 429) return [`http-${s}`, true, String(s)];
  if (s >= 500 && s <= 599) return ['http-5xx', true, String(s)];
  if (s >= 400 && s <= 499) return ['http-4xx', false, String(s)];
  return ['http-other', false, String(s)];
}
function failP(out, kind, soft, detail) { out.alive = false; out.fail = { kind, soft: !!soft, detail: detail || '' }; return out; }
function looksHtml(ct, head) { return /html/.test(ct) || /^<(!doctype html|html|head|body|\?xml[^>]*>\s*<(!doctype html|html))/i.test(head) || /<html[\s>]/i.test(head); }
function firstPlaylistUrl(text, base) {
  for (const raw of text.split(/\r?\n/)) {
    let l = raw.trim();
    if (!l || l.startsWith('#') || l.startsWith('[')) continue;
    const m = /^file\d*\s*=\s*(.+)$/i.exec(l);
    if (m) l = m[1].trim();
    else if (/^(numberofentries|title\d*|length\d*|version)\s*=/i.test(l)) continue;
    try { const u = new URL(l, base); if (u.protocol === 'http:' || u.protocol === 'https:') return u.href; } catch { /* next line */ }
  }
  return '';
}

async function fetchText(href, maxBytes, hops = 3) {
  let cur;
  try { cur = new URL(href); } catch { return { ok: false, why: 'bad-url' }; }
  for (let i = 0; i <= hops; i++) {
    const u = cur;
    const r = await requestUrl(u, { method: 'GET', headers: PLAIN_HEADERS, connectMs: TMO.connect, headerMs: TMO.headers,
      plan: (R) => (R.status === 200 ? { mode: 'body', need: maxBytes, firstByteMs: TMO.firstByte, totalMs: 6000 } : { mode: 'none' }) });
    if (!r.status) return { ok: false, why: failFromError(r.error)[0], soft: failFromError(r.error)[1] };
    if (REDIRECTS.has(r.status) && r.headers.location) { try { cur = new URL(r.headers.location, u); continue; } catch { return { ok: false, why: 'bad-redirect' }; } }
    if (r.status !== 200) return { ok: false, why: 'http-' + r.status, soft: failFromStatus(r.status)[1] };
    return { ok: true, text: decodeBytes(r.body), headers: r.headers, url: u.href };
  }
  return { ok: false, why: 'redirects' };
}

async function checkHls(text, base) {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  for (let i = 0; i < lines.length; i++) {
    if (!/^#EXT-X-STREAM-INF/i.test(lines[i])) continue;
    const next = lines.slice(i + 1).find((l) => !l.startsWith('#'));
    if (!next) break;
    const bw = /[:,]BANDWIDTH=(\d+)/i.exec(lines[i]); const cd = /CODECS="([^"]*)"/i.exec(lines[i]);
    let vu;
    try { vu = new URL(next, base); } catch { return { ok: false, why: 'bad-variant-uri' }; }
    const r = await fetchText(vu.href, MAX_TEXT);
    if (!r.ok) return { ok: false, soft: !!r.soft, why: 'variant-' + r.why };
    if (!/#EXTINF|#EXT-X-TARGETDURATION/i.test(r.text)) return { ok: false, why: 'variant-not-media' };
    return { ok: true, bitrate: bw ? Math.round(Number(bw[1]) / 1000) : 0, codecs: cd ? cd[1] : '' };
  }
  if (/#EXTINF|#EXT-X-TARGETDURATION/i.test(text)) return { ok: true, bitrate: 0, codecs: '' };
  return { ok: false, why: 'no-segments' };
}

function newProbe(inputUrl) {
  return { inputUrl, playUrl: inputUrl, finalUrl: inputUrl, hops: [], status: 0, alive: false, fail: null, codec: 'unknown', codecDetail: '', bitrate: 0,
    contentType: '', server: '', icy: { name: '', genre: '', br: '', metaint: 0 }, icyStatusLine: false, lenientHttp: false, tlsAllOk: null, allHttps: false,
    playlistFrom: '', rescued: false, bytes: 0, meta: null };
}

// Probes one URL like the game would: follows redirects, resolves playlists, sniffs the codec, extracts ICY metadata.
async function probeStream(inputUrl, opt = {}) {
  const out = newProbe(inputUrl);
  let cur;
  try { cur = new URL(inputUrl); } catch { return failP(out, 'bad-url', false); }
  if ((cur.protocol !== 'http:' && cur.protocol !== 'https:') || cur.username || cur.password) return failP(out, 'bad-url', false, cur.protocol);
  PROBED.add(cur.href); PROBED.add(inputUrl);
  const tmo = opt.variant ? { connectMs: TMO.vConnect, headerMs: TMO.vHeaders } : { connectMs: TMO.connect, headerMs: TMO.headers };
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const u = cur;
    PROBED.add(u.href); // redirect targets are requested by us too
    const r = await requestUrl(u, { method: 'GET', headers: STREAM_HEADERS, ...tmo, plan: (R) => streamPlan(R, u), ipShift: opt.attempt || 0 });
    const h = r.headers || {};
    const hopRec = { url: u.href, status: r.status || 0, acao: h['access-control-allow-origin'] ?? null, acac: h['access-control-allow-credentials'] ?? null,
      tls: u.protocol === 'https:' ? (r.tls ? (r.tls.ok ? 'ok' : r.tls.error || 'invalid') : 'none') : null };
    out.hops.push(hopRec);
    const https_ = out.hops.filter((x) => x.tls !== null);
    out.tlsAllOk = https_.length ? https_.every((x) => x.tls === 'ok') : null;
    out.allHttps = https_.length === out.hops.length;
    if (!r.status) return failP(out, ...failFromError(r.error));
    if (REDIRECTS.has(r.status)) {
      if (!h.location) return failP(out, 'bad-redirect', false, 'no location');
      let next;
      try { next = new URL(h.location, u); } catch { return failP(out, 'bad-redirect', false, 'bad location'); }
      if (next.protocol !== 'http:' && next.protocol !== 'https:') return failP(out, 'bad-redirect', false, next.protocol);
      hopRec.location = next.href; cur = next; continue;
    }
    return finishProbe(out, u, r, opt);
  }
  return failP(out, 'bad-redirect', false, 'too many redirects');
}

async function finishProbe(out, u, r, opt) {
  const h = r.headers;
  out.finalUrl = u.href; out.status = r.status; out.contentType = ctOf(h); out.server = h.server || '';
  out.icyStatusLine = !!r.icyStatusLine; out.lenientHttp = !!r.lenient;
  out.icy = { name: fixHeaderText(h['icy-name']), genre: fixHeaderText(h['icy-genre']), br: h['icy-br'] || '', metaint: metaintOf(h) };
  out.cors = { acao: h['access-control-allow-origin'] ?? null, acac: h['access-control-allow-credentials'] ?? null, aceh: h['access-control-expose-headers'] ?? null };
  if (r.status !== 200 && r.status !== 206) return failP(out, ...failFromStatus(r.status));
  const body = r.body; const ct = out.contentType;
  out.bytes = body.length;
  const head = body.subarray(0, 1024).toString('latin1').replace(/^\xef\xbb\xbf/, '').trimStart();
  const m3uHead = /^#EXTM3U/i.test(head); const plsHead = /^\[playlist\]/i.test(head);
  const playlistish = /mpegurl|scpls|x-pls|pls\+xml/.test(ct) || /\.(m3u8?|pls)$/i.test(u.pathname);
  if (m3uHead || plsHead || (playlistish && body.length && looksText(body) && !looksHtml(ct, head))) {
    const text = decodeBytes(body);
    if (/#EXT-X-/i.test(text)) {
      const v = await checkHls(text, u);
      if (!v.ok) return failP(out, 'hls-' + v.why, !!v.soft);
      out.alive = true; out.codec = 'hls'; out.codecDetail = v.codecs || 'hls'; out.bitrate = v.bitrate || 0;
      choosePlayUrl(out);
      return out;
    }
    const inner = firstPlaylistUrl(text, u);
    if (!inner) return failP(out, 'playlist-empty', false);
    if ((opt.depth || 0) >= 2) return failP(out, 'playlist-depth', false);
    const ip = await probeStream(inner, { ...opt, depth: (opt.depth || 0) + 1 });
    ip.playlistFrom = out.inputUrl; ip.inputUrl = out.inputUrl;
    return ip;
  }
  if (looksHtml(ct, head)) {
    // SHOUTcast serves its HTML status page at "/" to browsers; the stream itself lives at "/;".
    if (!opt.noRescue && (u.pathname === '/' || u.pathname === '') && !u.search) {
      const ru = new URL(u.href); ru.pathname = '/;';
      const rp = await probeStream(ru.href, { ...opt, noRescue: true });
      if (rp.alive) { rp.rescued = true; rp.inputUrl = out.inputUrl; return rp; }
    }
    return failP(out, 'html', false);
  }
  if (!body.length) return failP(out, r.ended ? 'empty-body' : 'no-data', !r.ended);
  const mi = out.icy.metaint;
  const audio = mi > 0 && body.length > mi ? body.subarray(0, mi) : body;
  const sn = sniffAudio(audio, ct);
  if (sn) { out.codec = sn.codec; out.codecDetail = sn.detail; out.bitrate = icyBitrate(h) || sn.br || 0; }
  else {
    if (looksText(body) || (r.ended && body.length < 2048)) return failP(out, 'not-audio', false, `${ct || 'no content-type'} (text or tiny body)`);
    if (!/^audio\/|^application\/ogg|^video\//.test(ct)) return failP(out, 'not-audio', false, ct || 'no content-type');
    out.codec = codecFromCt(ct) || 'unknown'; out.codecDetail = 'content-type-only'; out.bitrate = icyBitrate(h);
  }
  if (mi > 0) {
    out.meta = { metaint: mi, found: false, title: '', reached: false, blockLen: -1 };
    if (body.length > mi) {
      const len = body[mi] * 16; out.meta.blockLen = len;
      if (body.length >= mi + 1 + len) {
        out.meta.reached = true;
        if (len > 0) {
          const txt = decodeBytes(body.subarray(mi + 1, mi + 1 + len)).replace(/\0+$/, '');
          const m = /StreamTitle='([\s\S]*?)';/.exec(txt);
          if (m) { out.meta.found = true; out.meta.title = m[1].replace(/\s+/g, ' ').trim(); }
        }
      }
    }
  }
  out.alive = true;
  choosePlayUrl(out);
  return out;
}

// Which URL the player should be given: the entry URL (stable), unless the redirect chain is a plain
// http->https upgrade of the same URL or consists of permanent redirects only.
function choosePlayUrl(out) {
  out.playUrl = out.inputUrl;
  const chain = out.hops.slice(0, -1);
  if (!chain.length) { out.playUrl = out.hops.length ? out.hops[0].url : out.inputUrl; return; }
  let a; let b;
  try { a = new URL(out.hops[0].url); b = new URL(out.finalUrl); } catch { return; }
  const upgrade = chain.length === 1 && a.protocol === 'http:' && b.protocol === 'https:' && a.hostname === b.hostname && a.pathname === b.pathname && a.search === b.search && (!b.port || b.port === a.port);
  const permanent = chain.every((x) => x.status === 301 || x.status === 308) && !splitQuery(b.search).tokenized;
  out.playUrl = upgrade || permanent ? out.finalUrl : out.hops[0].url;
}

const probeCache = new Map();
function probeCached(href, opt) {
  let p = probeCache.get(href);
  if (!p) { p = probeStream(href, opt); probeCache.set(href, p); }
  return p;
}

// ------------------------------------------------------------------------------------------------ https variant, CORS, titles

function normIcy(s) {
  const t = String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  if (/^(no name|unspecified name|my station name|default stream|stream|radio|n a|this is my server name|auto ?dj|live|untitled|unnamed server|icecast|shoutcast)?$/.test(t)) return '';
  return t;
}
function sameAudio(a, b, strict) {
  if (a.codec !== b.codec) return false;
  if (a.bitrate && b.bitrate && Math.abs(a.bitrate - b.bitrate) > Math.max(8, 0.15 * a.bitrate)) return false;
  const na = normIcy(a.icy.name); const nb = normIcy(b.icy.name);
  if (na && nb && na !== nb) return false;
  if (strict && (!na || !nb)) return false;
  return true;
}
async function findHttpsVariant(pr) {
  const u = new URL(pr.playUrl);
  const cands = [];
  const v1 = new URL(u.href); v1.protocol = 'https:'; cands.push({ href: v1.href, via: 'same-port', strict: false });
  // Extension: an explicit non-TLS port often has an https twin on 443; accepted only with a matching icy-name.
  if (u.port) { const v2 = new URL(v1.href); v2.port = ''; cands.push({ href: v2.href, via: 'port-443', strict: true }); }
  for (const c of cands) {
    const r = await probeCached(c.href, { variant: true });
    if (r.alive && r.tlsAllOk === true && r.allHttps && sameAudio(pr, r, c.strict)) return { pr: r, via: c.via };
  }
  return null;
}
async function findHttpVariant(pr) {
  const u = new URL(pr.playUrl);
  const v = new URL(u.href); v.protocol = 'http:';
  const r = await probeCached(v.href, { variant: true });
  return r.alive && sameAudio(pr, r, false) ? r : null;
}

function acaoOk(v) { if (v === null || v === undefined) return false; const t = String(v).trim(); return t === '*' || t === 'null'; }

const preflightCache = new Map();
function preflightCached(href) {
  let p = preflightCache.get(href);
  if (!p) { p = preflight(href); preflightCache.set(href, p); }
  return p;
}
// What Chromium sends before fetch(url, {headers: {'Icy-MetaData': '1'}}) from an opaque origin.
async function preflight(href) {
  const u = new URL(href);
  const r = await requestUrl(u, { method: 'OPTIONS', connectMs: TMO.connect, headerMs: TMO.headers, plan: () => ({ mode: 'none' }),
    headers: { 'User-Agent': STREAM_UA, Accept: '*/*', Origin: 'null', 'Access-Control-Request-Method': 'GET', 'Access-Control-Request-Headers': 'icy-metadata', Connection: 'close' } });
  if (!r.status) return { ok: false, why: 'preflight-' + failFromError(r.error)[0] };
  if (r.icyStatusLine) return { ok: false, why: 'preflight-icy-status-line' };
  if (r.status < 200 || r.status > 299) return { ok: false, why: 'preflight-http-' + r.status };
  if (!acaoOk(r.headers['access-control-allow-origin'])) return { ok: false, why: 'preflight-no-acao' };
  const allowed = String(r.headers['access-control-allow-headers'] || '').toLowerCase().split(',').map((s) => s.trim());
  if (!allowed.includes('icy-metadata') && !allowed.includes('*')) return { ok: false, why: 'preflight-header-not-allowed' };
  return { ok: true, why: '' };
}

const statusCache = new Map();
function statusCached(origin) {
  let p = statusCache.get(origin);
  if (!p) { p = fetchStatus(origin); statusCache.set(origin, p); }
  return p;
}
async function fetchStatus(origin) {
  const u = new URL('/status-json.xsl', origin);
  const r = await requestUrl(u, { method: 'GET', headers: PLAIN_HEADERS, connectMs: TMO.connect, headerMs: TMO.headers,
    plan: (R) => (R.status === 200 && !metaintOf(R.headers) && !/^(audio|video)\//.test(ctOf(R.headers)) ? { mode: 'body', need: 1 << 20, firstByteMs: TMO.firstByte, totalMs: 8000 } : { mode: 'none' }) });
  if (!r.status) return { ok: false, why: 'status-' + failFromError(r.error)[0] };
  if (r.icyStatusLine) return { ok: false, why: 'status-icy-status-line' };
  if (r.status !== 200) return { ok: false, why: 'status-http-' + r.status };
  let json;
  try { json = JSON.parse(decodeBytes(r.body)); } catch { return { ok: false, why: 'status-not-json' }; }
  let src = json && json.icestats && json.icestats.source;
  if (!src) return { ok: false, why: 'status-no-sources' };
  if (!Array.isArray(src)) src = [src];
  const sources = [];
  for (const s of src) {
    if (!s || typeof s !== 'object') continue;
    let p = '';
    try { p = safeDecode(new URL(String(s.listenurl || '')).pathname); } catch { continue; }
    const str = (x) => (typeof x === 'string' || typeof x === 'number' ? String(x).trim() : '');
    const t = str(s.title); const a = str(s.artist);
    sources.push({ path: p, title: t ? (a ? `${a} - ${t}` : t) : '' });
  }
  return { ok: true, cors: acaoOk(r.headers['access-control-allow-origin']), url: u.href, sources };
}

// Which track-title method would work in a browser from an opaque ("null") origin.
async function checkTitles(pr) {
  const info = { method: 'none', icy: false, icyWhy: '', status: false, statusWhy: '', sample: '', statusSample: '', statusUrl: '', mount: '' };
  const hops = pr.playUrl === pr.finalUrl ? pr.hops.slice(-1) : pr.hops;
  if (pr.codec === 'hls') info.icyWhy = 'hls';
  else if (!pr.icy.metaint) info.icyWhy = 'no-metaint';
  else if (!pr.meta || !pr.meta.reached) info.icyWhy = 'metadata-block-not-reached';
  else if (!pr.meta.found) info.icyWhy = 'no-streamtitle-in-first-block';
  else if (!pr.meta.title) info.icyWhy = 'empty-streamtitle';
  else if (pr.icyStatusLine) info.icyWhy = 'icy-status-line';
  else if (!hops.every((x) => acaoOk(x.acao))) info.icyWhy = 'no-acao-on-get';
  else {
    for (const x of hops) { const pf = await preflightCached(x.url); if (!pf.ok) { info.icyWhy = pf.why; break; } }
    info.icy = !info.icyWhy;
  }
  if (pr.meta && pr.meta.title) info.sample = pr.meta.title.slice(0, 140);
  if (pr.codec === 'hls') info.statusWhy = 'hls';
  else if (pr.icyStatusLine) info.statusWhy = 'icy-status-line';
  else {
    const fu = new URL(pr.finalUrl);
    const st = await statusCached(fu.origin);
    if (!st.ok) info.statusWhy = st.why;
    else if (!st.cors) info.statusWhy = 'status-no-acao';
    else {
      const src = st.sources.find((s) => s.path === safeDecode(fu.pathname));
      if (!src) info.statusWhy = 'status-mount-not-listed';
      else if (!src.title) info.statusWhy = 'status-empty-title';
      else { info.status = true; info.statusUrl = st.url; info.mount = fu.pathname; info.statusSample = src.title.slice(0, 140); }
    }
  }
  info.method = info.icy ? 'icy' : info.status ? 'status' : 'none';
  return info;
}

const finalizeCache = new Map();
function finalizeCached(pr) {
  let p = finalizeCache.get(pr.playUrl);
  if (!p) { p = finalize(pr); finalizeCache.set(pr.playUrl, p); }
  return p;
}
// Turns a live probe into a catalog stream record (https twin, titles method, dedup keys).
async function finalize(pr) {
  let chosen = pr; let httpUrl = ''; let via = ''; let invalidHttps = '';
  const pu = new URL(pr.playUrl);
  const named = !net.isIP(stripBrackets(pu.hostname));
  if (pu.protocol === 'http:' && named && !pr.icyStatusLine) {
    const v = await findHttpsVariant(pr);
    if (v) { chosen = v.pr; httpUrl = pr.playUrl; via = v.via; }
  } else if (pu.protocol === 'https:' && pr.tlsAllOk === false) {
    const v = await findHttpVariant(pr);
    if (v) { chosen = v; via = 'http-fallback'; invalidHttps = pr.playUrl; }
  }
  const t = await checkTitles(chosen);
  const urls = [pr.playUrl, pr.finalUrl, pr.inputUrl, pr.playlistFrom, chosen.playUrl, chosen.finalUrl].filter(Boolean);
  const cu = new URL(chosen.playUrl);
  const tlsBad = cu.protocol === 'https:' && chosen.tlsAllOk === false;
  return {
    url: chosen.playUrl, httpUrl, finalUrl: chosen.finalUrl, codec: chosen.codec, codecDetail: chosen.codecDetail, bitrate: chosen.bitrate || 0, verified: true,
    httpsValid: cu.protocol === 'https:' && chosen.tlsAllOk === true && chosen.allHttps, tlsBad, tlsError: tlsBad ? (chosen.hops.find((x) => x.tls && x.tls !== 'ok') || {}).tls || '' : '',
    icyStatusLine: chosen.icyStatusLine, lenientHttp: chosen.lenientHttp, rescued: chosen.rescued, playlistFrom: chosen.playlistFrom || pr.playlistFrom || '',
    redirects: chosen.hops.length - 1, httpsVia: via, invalidHttps,
    titles: t.method, metaint: chosen.meta ? chosen.meta.metaint : 0, statusUrl: t.statusUrl, mount: t.mount, titlesInfo: t,
    icyName: chosen.icy.name, icyGenre: chosen.icy.genre, contentType: chosen.contentType, server: chosen.server,
    keys: [...new Set(urls.map(streamKey))], stems: [...new Set(urls.map(mountStemKey).filter(Boolean))],
    domains: [...new Set(urls.map((x) => regDomain(hostOf(x))).filter(Boolean))],
  };
}

// ------------------------------------------------------------------------------------------------ name cleaning

const CYR = { а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'yo', ж: 'zh', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u',
  ф: 'f', х: 'kh', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'shch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya', і: 'i', ї: 'yi', є: 'ye', ґ: 'g', ў: 'u', қ: 'k', ң: 'n', ғ: 'g', ү: 'u', ұ: 'u', һ: 'h', ә: 'a', ө: 'o' };
function translit(s) { return String(s).toLowerCase().replace(/[\u{400}-\u{4ff}]/gu, (c) => (c in CYR ? CYR[c] : '')); }
function slugify(name) {
  let s = translit(name).normalize('NFKD').replace(/\p{M}/gu, '');
  s = s.replace(/&/g, ' and ').replace(/\+/g, ' plus ').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  if (s.length > 40) s = s.slice(0, 40).replace(/-+$/g, '');
  return s || 'station';
}

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', laquo: '«', raquo: '»', ndash: '–', mdash: '—' };
function decodeEntities(s) {
  return s.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, e) => {
    if (e[0] === '#') { const n = e[1].toLowerCase() === 'x' ? Number.parseInt(e.slice(2), 16) : Number.parseInt(e.slice(1), 10); return Number.isFinite(n) && n > 31 && n < 0x110000 ? String.fromCodePoint(n) : ' '; }
    const k = e.toLowerCase();
    return k in ENT ? ENT[k] : m;
  });
}
const TECH_WORD = /^(?:mp3|aac|aacp|aac\+|aacplus|he-?aac(?:v2)?|ogg|opus|vorbis|flac|hq|hd|lq|sd|hifi|hi-?fi|hi-?res|stereo|mono|stream|kbps|kbit|kbs|kb|кбит|kbit\/s|kb\/s|кбит\/с|k|bitrate|quality|high|low|hdr|lossless|\d{1,4}(?:k|kb|kbps|kbit|kbs|кбит)?)$/i;
function isTechGroup(inner) {
  const toks = inner.split(/[\s,;:|_+-]+/).filter(Boolean);
  return toks.length > 0 && toks.every((t) => TECH_WORD.test(t));
}
const BR_ALT = '(?:16|24|32|40|48|56|64|80|96|112|128|160|192|224|256|320)';
const TRAIL_TECH = new RegExp(
  '(?:^|[\\s\\-–—,/:@]+)(?:' +
  '\\d{2,4}\\s*(?:kbps|kbit(?:/s)?|kbs|kb/s|kb|k|кбит(?:/с)?|кб/с)\\.?' +                                                      // "128 kbps", "64k"
  `|(?:${BR_ALT}\\s*k?\\s*)?(?:mp3|aac\\+|aacp|aac|he-?aac(?:\\s*v2)?|ogg|opus|flac|hq|hd|hifi|hi-fi|lossless)\\+?(?:\\s*${BR_ALT}\\s*(?:kbps|kbit|kb|k)?)?` + // "AAC 64", "128 mp3", "HQ"
  '|(?:128|192|256|320)' +                                                                                                     // bare common bitrates
  ')\\s*$', 'i');

function cleanName(raw) {
  let s = decodeEntities(String(raw ?? '')).normalize('NFKC');
  s = s.replace(/[\u{0}-\u{1f}\u{7f}-\u{9f}\u{ad}\u{200b}-\u{200f}\u{2028}-\u{202f}\u{2060}-\u{2064}\u{feff}\u{fe00}-\u{fe0f}]/gu, ' ');
  s = s.replace(/\p{Extended_Pictographic}/gu, ' ');
  s = s.replace(/[\u{1F1E6}-\u{1F1FF}\u{1F3FB}-\u{1F3FF}\u{E0020}-\u{E007F}\u{20E3}]/gu, ' ');
  s = s.replace(/[\u{2190}-\u{21ff}\u{2300}-\u{23ff}\u{2460}-\u{27bf}\u{2900}-\u{2bff}\u{3000}-\u{303f}]/gu, ' ');
  s = s.replace(/_/g, ' ').replace(/\s*\|+\s*/g, ' - ');
  s = s.replace(/[(\[{]([^()\[\]{}]*)[)\]}]/g, (m, inner) => (isTechGroup(inner) || !inner.trim() ? ' ' : m));
  s = s.replace(/[=~*•·^`<>]+/g, ' ');
  s = s.replace(/\.{2,}|:{2,}|-{2,}|!{2,}/g, (m) => (m[0] === '!' ? '!' : ' '));
  s = s.replace(/\s+/g, ' ').trim();
  for (let i = 0; i < 4; i++) { const t = s.replace(TRAIL_TECH, '').trim(); if (!t || t === s || !/\p{L}/u.test(t)) break; s = t; }
  const open = (s.match(/[(\[]/g) || []).length; const close = (s.match(/[)\]]/g) || []).length;
  if (open !== close) s = s.replace(/[()\[\]]/g, ' ');
  s = s.replace(/^[\s\-–—:;,.|/\\+@]+/, '').replace(/[\s\-–—:;,.|/\\+@]+$/, '');
  const q = /^["'«“„]\s*([^"'«»“”„]+?)\s*["'»”]$/.exec(s);
  if (q) s = q[1];
  s = s.replace(/\s+([,;:!?])/g, '$1').replace(/\s+/g, ' ').trim();
  if (s.length > 64) {
    const cut = s.slice(0, 64);
    const sep = Math.max(cut.lastIndexOf(' - '), cut.lastIndexOf(' ('), cut.lastIndexOf(', '));
    s = (sep > 14 ? cut.slice(0, sep) : cut.slice(0, cut.lastIndexOf(' ') > 20 ? cut.lastIndexOf(' ') : 64)).replace(/[\s\-–—:;,.(]+$/, '');
  }
  return s;
}
function isUrlName(s) { return /^(?:https?:\/\/|www\.)\S+$/i.test(s) || /^[\w.-]+\.[a-z]{2,8}(?::\d+)?\/\S*$/i.test(s) || /^\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?(?:\/\S*)?$/.test(s); }
function isShouting(s) { return /\p{L}/u.test(s) && !/\p{Ll}/u.test(s); }

// ------------------------------------------------------------------------------------------------ brands, cities, name keys

// id | canonical name ('' = keep the source name) | genres | strong aliases | weak aliases (single generic words:
// they only identify the network on a known network CDN host).
const BRAND_SRC = [
  'europaplus|Европа Плюс|pop|европа плюс;europa plus;europaplus;европаплюс;europe plus;evropa plus;evropa plyus;europapplus|',
  'rusradio|Русское Радио|pop|русское радио;russkoe radio;russkoye radio;rusradio;русскоерадио;russkoeradio|',
  'loveradio|Love Radio|pop|love radio;loveradio;лав радио|',
  'hitfm|Хит FM|pop|хит fm;хит фм;хитфм;hit fm;hitfm|',
  'nashe|Наше Радио|rock|наше радио;nashe radio;нашерадио;nasheradio|наше;nashe',
  'maximum|Радио Maximum|rock|radio maximum;радио maximum;радио максимум;maximum radio;максимум радио|maximum;максимум',
  'rockfm|Rock FM|rock|rock fm;rockfm;рок fm;рок фм|',
  'ultra|Радио Ultra|rock,metal|radio ultra;радио ultra;радио ультра;ultra radio|ultra;ультра',
  'chanson|Радио Шансон|chanson|радио шансон;шансон радио;radio shanson;radio chanson;chanson radio;shanson radio|шансон;chanson;shanson',
  'dacha|Радио Дача|retro,pop|радио дача;radio dacha;дача радио|дача;dacha',
  'retrofm|Ретро FM|retro|ретро fm;ретро фм;ретрофм;retro fm;retrofm|',
  'dorognoe|Дорожное радио|pop,retro|дорожное радио;dorognoe radio;dorozhnoe radio;dorojnoe radio;дорожное;dorognoe;dorozhnoe|',
  'avtoradio|Авторадио|pop,retro|авторадио;avtoradio;autoradio;авто радио|',
  'dfm|DFM|dance|dfm;дфм|',
  'record|Radio Record|dance|radio record;радио рекорд;радио record;record radio;рекорд радио;radiorecord|record;рекорд',
  'energy|Радио Energy|dance,pop|radio energy;радио energy;радио энерджи;nrj;energy fm;энерджи fm|energy;энерджи',
  'vestifm|Вести FM|talk|вести fm;вести фм;vesti fm;vestifm;вестифм|',
  'bfm|Бизнес FM|talk|бизнес fm;бизнес фм;business fm;bfm;бизнесфм|',
  'kp|Комсомольская правда|talk|комсомольская правда;komsomolskaya pravda;радио кп;radio kp;kp radio;кп радио|кп;kp',
  'mayak|Радио Маяк|talk|радио маяк;radio mayak;маяк радио;радиостанция маяк;mayak fm;маяк fm;маяк фм;mayakfm|маяк;mayak',
  'radiorossii|Радио России|talk|радио россии;radio rossii;radiorossii|',
  'kommersant|Коммерсантъ FM|talk|коммерсантъ fm;коммерсант fm;коммерсантъ;коммерсант;комерсант;kommersant fm;kommersant|',
  'govoritmoskva|Говорит Москва|talk|говорит москва;govorit moskva|',
  'zvezda|Радио Звезда|talk|радио звезда;radio zvezda;звезда fm;звезда фм;zvezda fm|звезда;zvezda',
  'sputnik|Радио Sputnik|talk|радио sputnik;radio sputnik;sputnik radio;радио спутник;спутник fm|sputnik;спутник',
  'silver|Серебряный Дождь|talk,pop|серебряный дождь;silver rain;serebryany dozhd;serebryaniy dozhd|',
  'kultura|Радио Культура|talk,classical|радио культура;radio kultura|культура;kultura',
  'mir|Радио Мир|pop,talk|радио мир;radio mir|мир;mir',
  'detskoe|Детское радио|kids|детское радио;detskoe radio;detskoye radio;детиfm;дети fm;дети фм;deti fm;detifm|',
  'humorfm|Юмор FM|humor|юмор fm;юмор фм;humor fm;yumor fm;юморфм;humorfm|',
  'comedy|Comedy Radio|humor|comedy radio;камеди радио;comedy club radio|',
  'vera|Радио Вера|religion|радио вера;radio vera;вера fm|вера;vera',
  'radonezh|Радонеж|religion|радонеж;radonezh;radonej|',
  'sportfm|Спорт FM|sport|спорт fm;спорт фм;sport fm;sportfm;спортфм|',
  'relaxfm|Relax FM|relax|relax fm;релакс fm;релакс фм;relaxfm|',
  'montecarlo|Радио Монте-Карло|relax,pop|монте карло;monte carlo;montecarlo;монтекарло|',
  'jazz|Радио Jazz|jazz|радио jazz;radio jazz;радио джаз;jazz fm;джаз fm;jazz radio|jazz;джаз',
  'orfey|Радио Орфей|classical|радио орфей;орфей;radio orpheus;orpheus;orfey;orphey|',
  'radio7|Радио 7 на семи холмах|pop,retro|радио 7 на семи холмах;на семи холмах;радио 7;radio 7;radio7;радио7|',
  'novoe|Новое Радио|pop|новое радио;novoe radio;novoye radio;newradio|',
  'vanya|Радио Ваня|pop,retro|радио ваня;radio vanya|ваня;vanya',
  'mv|Милицейская волна|pop,retro|милицейская волна;militseyskaya volna|',
  'kniga|Радио Книга|talk|радио книга;radio kniga|',
  'marusya|Маруся ФМ|pop|маруся fm;маруся фм;marusya fm|',
  'likefm|Like FM|pop,dance|like fm;likefm;лайк fm;лайк фм|',
  'vostokfm|Восток FM|pop,folk|восток fm;восток фм;vostok fm|',
  'studio21|Studio 21|rap|studio 21;studio21;студия 21|',
  'chocolate|Радио Шоколад|pop,relax|радио шоколад;radio chocolate;radio shokolad|шоколад',
  'eldoradio|Эльдорадио|pop,retro|эльдорадио;eldoradio|',
  'taxifm|Такси FM|pop|такси fm;такси фм;taxi fm|',
  'kazakfm|Казак FM|folk|казак fm;казак фм;kazak fm|',
  'echo||talk|эхо москвы;echo moskvy;ekho moskvy;echo of moscow|эхо;echo;echofm;ekho',
  'rodnyhdorog|Радио Родных Дорог|pop,retro|радио родных дорог;родных дорог;rodnyh dorog;rodnykh dorog|',
  'romantika|Радио Romantika|pop|radio romantika;радио romantika;радио романтика|romantika;романтика',
  'bestfm|Best FM|pop|best fm;бест fm;bestfm|',
  'rushit|Русский Хит|pop|русский хит;russkiy hit;ruhit|',
  'megapolis|Мегаполис FM|dance|мегаполис fm;мегаполис фм;megapolis fm|',
  'capitalfm|Capital FM|pop|capital fm|',
  'kissfm||dance|kiss fm;kissfm|',
  'pioneer|Pioneer FM|retro,pop|pioneer fm;пионер fm;пионер фм|',
  'maria|Радио Мария|religion|radio maria;радио мария|',
  'svoboda|Радио Свобода|talk|радио свобода;radio svoboda;radio liberty|',
  'staroe|Старое Радио|talk,retro|старое радио;staroe radio;staroeradio|',
  'caprice|||radio caprice;radcap;радио каприз;radiocaprice|',
  'getradio|||get radio|',
];
const BRANDS = BRAND_SRC.map((line) => {
  const [id, name, genres, strong, weak] = line.split('|');
  const seqs = (s) => String(s || '').split(';').map((x) => x.trim()).filter(Boolean).map((x) => x.split(' ')).sort((a, b) => b.length - a.length);
  return { id, name, genres: genres ? genres.split(',') : [], strong: seqs(strong), weak: seqs(weak) };
});
const NETWORK_CDN = new Set(['hostingradio.ru', 'streamr.ru', 'emgsound.ru', 'gpmradio.ru', '101.ru', 'cdnvideo.ru', 'fmplay.ru', 'radiorecord.ru', 'rusradio.ru', 'dfm.ru', 'hitfm.ru', 'europaplus.ru', 'nashe.ru', 'rockfm.ru']);
const KEY_NOISE = new Set(['радио', 'radio', 'fm', 'фм', 'радиостанция', 'online', 'онлайн']);
const BRAND_NOISE = new Set([...KEY_NOISE, 'radiostation', 'станция', 'station', 'the', 'official', 'live', 'эфир', 'air', 'stream', 'mhz', 'мгц', 'россия', 'russia', 'рф', 'rus', 'ru',
  'москва', 'moscow', 'moskva', 'msk', 'мск', 'main', 'основной', 'канал', 'channel', 'www', 'com', 'net', 'org', 'i', 'и']);
const TECH_TOKEN = /^(?:mp3|aac|aacp|aacplus|heaac|ogg|opus|flac|kbps|kbit|kbs|кбит|hq|hd|stereo|\d{2,3}k(?:bps|bit|bs|b)?)$/;

// canonical | extra spellings (";"-separated; "~" = ambiguous word, needs a frequency or a network name next to it).
// "^" marks regions. The transliteration of the canonical name is added automatically.
const CITY_SRC = `
Москва|moscow;moskva;мск;msk
Санкт-Петербург|петербург;спб;питер;saint petersburg;st petersburg;sankt peterburg;sankt petersburg;petersburg;peterburg;spb;piter
Новосибирск|
Екатеринбург|yekaterinburg;екб;ekb
Казань|
Нижний Новгород|nizhny novgorod;nizhni novgorod;nizhnij novgorod
Челябинск|cheliabinsk
Самара|
Омск|
Ростов-на-Дону|ростов;rostov;rostov on don;rostov na donu
Уфа|
Красноярск|
Воронеж|
Пермь|
Волгоград|
Краснодар|
Саратов|
Тюмень|tumen
Тольятти|togliatti
Ижевск|
Барнаул|
Ульяновск|
Иркутск|
Хабаровск|habarovsk
Ярославль|
Владивосток|
Махачкала|
Томск|
Оренбург|
Кемерово|
Новокузнецк|
Рязань|
Астрахань|
Набережные Челны|челны;chelny
Пенза|
Липецк|
Киров|
Чебоксары|
Тула|
Калининград|
Курск|
Улан-Удэ|ulan ude
Ставрополь|
Сочи|
Тверь|
Магнитогорск|
Иваново|
Брянск|
Белгород|
Сургут|
Владимир|~владимир;~vladimir
Нижний Тагил|nizhny tagil
Архангельск|arhangelsk
Чита|
Калуга|
Смоленск|
Волжский|
Курган|
Череповец|
Орёл|~орел;~orel;oryol
Саранск|
Вологда|
Якутск|
Владикавказ|
Подольск|
Грозный|grozny
Мурманск|
Тамбов|
Стерлитамак|
Петрозаводск|
Кострома|
Нижневартовск|
Новороссийск|novorossiisk
Йошкар-Ола|yoshkar ola
Химки|
Таганрог|
Комсомольск-на-Амуре|komsomolsk on amur
Сыктывкар|
Нальчик|
Шахты|
Дзержинск|
Орск|
Братск|
Благовещенск|
Энгельс|
Ангарск|
Великий Новгород|veliky novgorod
Старый Оскол|stary oskol
Псков|
Бийск|
Прокопьевск|
Рыбинск|
Балаково|
Армавир|
Южно-Сахалинск|yuzhno sakhalinsk;сахалин;sakhalin
Северодвинск|
Абакан|
Петропавловск-Камчатский|petropavlovsk kamchatsky;камчатка;kamchatka
Норильск|
Сызрань|
Волгодонск|
Новочеркасск|
Каменск-Уральский|
Златоуст|
Уссурийск|
Находка|
Салават|
Миасс|
Альметьевск|
Керчь|
Симферополь|
Севастополь|
Ялта|
Копейск|
Рубцовск|
Пятигорск|
Майкоп|maikop
Березники|
Коломна|
Кисловодск|
Нефтеюганск|
Новый Уренгой|novy urengoy
Ноябрьск|
Салехард|
Ханты-Мансийск|khanty mansiysk
Нижнекамск|
Черкесск|
Элиста|
Кызыл|
Магадан|
Анадырь|
Биробиджан|
Горно-Алтайск|
Назрань|
Дербент|
Геленджик|
Анапа|
Туапсе|
Ейск|yeysk
Обнинск|
Дубна|
Серпухов|
Муром|
Ковров|
Арзамас|
Саров|
Елец|yelets
Тобольск|
Ухта|
Воркута|
Великие Луки|
Выборг|
Гатчина|
Первоуральск|
Минеральные Воды|
Донецк|
Луганск|luhansk
Мариуполь|
Зеленоград|
Люберцы|
Балашиха|
Мытищи|
Электросталь|
Железногорск|
Ачинск|
Канск|
Минусинск|
Усть-Илимск|
Бугульма|
Елабуга|
Глазов|
Сарапул|
Воткинск|
Кумертау|
Нефтекамск|
Белорецк|
Бузулук|
Димитровград|
Камышин|
Невинномысск|
Ессентуки|
Лабинск|
Тихорецк|
Апатиты|
Котлас|
Усинск|
Нягань|
Когалым|
Лангепас|
Губкин|
Шадринск|
Чайковский|~чайковский
Кунгур|
Соликамск|
Лысьва|
Жигулёвск|жигулевск
Новотроицк|
Бердск|
Искитим|
Междуреченск|
Ленинск-Кузнецкий|
Юрга|
Белово|
Северск|
Стрежевой|
Сосновый Бор|
Кингисепп|
Тихвин|
Волхов|
Кириши|
Клин|~клин
Кубань|^кубань;kuban
Крым|^crimea;krym
Татарстан|^tatarstan
Башкортостан|^башкирия;bashkiria
Чувашия|^chuvashia
Удмуртия|^udmurtia
Карелия|^karelia
Якутия|^yakutia
Дагестан|^dagestan
Чечня|^chechnya
Алтай|^altai;altay
Урал|^ural
Сибирь|^siberia
Югра|^ugra
Ямал|^yamal
Кузбасс|^
Подмосковье|^
Приморье|^
Тыва|^тува;tuva
Бурятия|^buryatia
Хакасия|^khakassia
Калмыкия|^kalmykia
Мордовия|^mordovia
Марий Эл|^mari el
Адыгея|^adygea
Осетия|^ossetia
Ингушетия|^ingushetia
`;
const CITY_INDEX = new Map();
for (const line of CITY_SRC.trim().split('\n')) {
  const bar = line.indexOf('|');
  const name = line.slice(0, bar).trim(); let rest = line.slice(bar + 1).trim();
  const region = rest.startsWith('^');
  if (region) rest = rest.slice(1);
  const base = tokensOf(name).join(' ');
  const variants = [base, translit(base), ...rest.split(';').map((x) => x.trim()).filter(Boolean)];
  for (let v of new Set(variants)) {
    const amb = v.startsWith('~');
    if (amb) v = v.slice(1);
    const seq = v.split(' ').filter(Boolean);
    if (!seq.length) continue;
    const explicitAmb = rest.split(';').some((x) => x.trim() === '~' + v);
    const item = { seq, name, amb: amb || (explicitAmb && seq.length === 1), region };
    const list = CITY_INDEX.get(seq[0]) || [];
    list.push(item); list.sort((a, b) => b.seq.length - a.seq.length);
    CITY_INDEX.set(seq[0], list);
  }
}
// For ambiguous city words the auto-generated base spelling is ambiguous too.
for (const list of CITY_INDEX.values()) for (const it of list) if (!it.amb && it.seq.length === 1 && list.some((o) => o.name === it.name && o.amb)) { /* keep explicit flags only */ }

function tokensOf(s) { return String(s).toLowerCase().replace(/ё/g, 'е').split(/[^\p{L}\p{N}]+/u).filter(Boolean); }

function findCity(toks, skip, allowAmb) {
  let regionHit = null;
  for (let i = 0; i < toks.length; i++) {
    if (skip[i]) continue;
    const cands = CITY_INDEX.get(toks[i]);
    if (!cands) continue;
    for (const c of cands) {
      if (c.amb && !allowAmb) continue;
      if (i + c.seq.length > toks.length) continue;
      let ok = true;
      for (let j = 1; j < c.seq.length; j++) if (toks[i + j] !== c.seq[j] || skip[i + j]) { ok = false; break; }
      if (!ok) continue;
      const hit = { name: c.name, from: i, len: c.seq.length, region: c.region };
      if (!c.region) return hit;
      if (!regionHit) regionHit = hit;
      break;
    }
  }
  return regionHit;
}
function cityFromState(state) {
  if (!state) return '';
  const toks = tokensOf(state);
  const hit = findCity(toks, toks.map(() => false), true);
  if (!hit) return '';
  const regionish = /област|\bобл\b|oblast|kra[iy]\b|край|region|район|республик|republic|округ|okrug|district/i.test(state);
  if (regionish && !hit.region) return '';
  return hit.name;
}

function matchBrand(toks) {
  let best = null;
  for (const b of BRANDS) {
    const cov = new Array(toks.length).fill(false);
    let strong = 0; let weak = 0;
    const mark = (seqs, isStrong) => {
      for (const seq of seqs) {
        for (let i = 0; i + seq.length <= toks.length; i++) {
          let ok = true;
          for (let j = 0; j < seq.length; j++) if (toks[i + j] !== seq[j] || cov[i + j]) { ok = false; break; }
          if (!ok) continue;
          for (let j = 0; j < seq.length; j++) cov[i + j] = true;
          if (isStrong) strong++; else weak++;
        }
      }
    };
    mark(b.strong, true); mark(b.weak, false);
    if (!strong && !weak) continue;
    const score = strong * 100 + cov.filter(Boolean).length * 10 + weak;
    if (!best || score > best.score) best = { brand: b, cov, strong, weak, score };
  }
  return best;
}

// Name analysis: network (brand) match, city, merge key.
// kind: 'exact' (the network's main channel), 'regional' (network + city), 'family' (network sub-channel), 'hint' (weak lookalike), ''.
function analyzeName(display, hosts) {
  let s = String(display).toLowerCase().replace(/ё/g, 'е');
  let hasFreq = false;
  s = s.replace(/(?<![\d.,])\d{2,3}[.,]\d{1,2}(?!\d)/g, () => { hasFreq = true; return ' '; });
  let toks = s.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  toks = toks.map((t) => t.replace(/^(\p{L}{3,}?)(?:32|48|64|96|128|192|256|320)$/u, '$1')).filter((t) => !TECH_TOKEN.test(t));
  const bm = matchBrand(toks);
  const cdn = hosts.some((h) => NETWORK_CDN.has(regDomain(h)));
  const isFreqTok = (t) => /^(?:8[7-9]|9\d|10[0-8])$/.test(t);
  let kind = ''; let brand = null; let keyed = false;
  const skip = toks.map(() => false);
  if (bm) {
    const noise = toks.map((t, i) => !bm.cov[i] && (BRAND_NOISE.has(t) || isFreqTok(t)));
    const restIdx = toks.map((_, i) => i).filter((i) => !bm.cov[i] && !noise[i]);
    const trusted = bm.strong > 0 || cdn;
    if (trusted) {
      brand = bm.brand; keyed = true;
      for (let i = 0; i < toks.length; i++) if (bm.cov[i] || noise[i]) skip[i] = true;
      if (!restIdx.length) kind = 'exact';
      else {
        const sk = skip.slice(); let onlyCities = true; let guard = 0;
        while (guard++ < 4) { const c = findCity(toks, sk, true); if (!c) break; for (let j = 0; j < c.len; j++) sk[c.from + j] = true; }
        for (const i of restIdx) if (!sk[i]) onlyCities = false;
        kind = onlyCities ? 'regional' : 'family';
      }
    } else if (!restIdx.length) { brand = bm.brand; kind = 'hint'; }
  }
  if (toks.some(isFreqTok) && /fm|фм|mhz|мгц/.test(s)) hasFreq = true;
  const city = findCity(toks, skip, !!brand || hasFreq);
  const cityCov = toks.map(() => false);
  if (city) for (let j = 0; j < city.len; j++) cityCov[city.from + j] = true;
  const parts = [];
  for (let i = 0; i < toks.length; i++) {
    let p;
    if (keyed && bm.cov[i]) p = '@' + brand.id;
    else if (cityCov[i]) p = '#' + slugify(city.name);
    else if (skip[i] || KEY_NOISE.has(toks[i])) continue;
    else p = translit(toks[i]).normalize('NFKD').replace(/[^a-z0-9]/g, '');
    if (p && parts[parts.length - 1] !== p && !(p[0] === '@' && parts.includes(p)) && !(p[0] === '#' && parts.includes(p))) parts.push(p);
  }
  return { key: parts.join(' '), brand, kind, keyed, city: city ? city.name : '', cityFromName: city ? city.name : '', hasFreq };
}

function analyzeEntry(e) {
  const hosts = [];
  for (const r of e.streams) { hosts.push(hostOf(r.url)); if (r.finalUrl) hosts.push(hostOf(r.finalUrl)); }
  const a = e.nameless ? { key: '', brand: null, kind: '', keyed: false, city: '', cityFromName: '', hasFreq: false } : analyzeName(e.name, hosts);
  const st = cityFromState(e.state);
  a.stateCity = st;
  if (a.kind === 'exact' && a.hasFreq && st && st !== 'Москва' && st !== 'Санкт-Петербург') { a.kind = 'regional'; a.key += ' #' + slugify(st); a.city = st; }
  if (!a.city) a.city = st;
  e.an = a;
}

// ------------------------------------------------------------------------------------------------ genres

const RX_B = '(?<![a-zа-я0-9])'; const RX_E = '(?![a-zа-я0-9])';
const rx = (s) => new RegExp(RX_B + '(?:' + s.replace(/%/g, '[a-zа-я]*') + ')' + RX_E, 'i');
const GENRE_RULES = [
  ['metal', 1, rx('metal%|метал%|thrash%|grindcore|deathcore|metalcore|хэви|heavy|djent|sludge|stoner')],
  ['rock', 1, rx("rock%|рок|рока|рок-н-ролл%|rock'n'roll|рокабилли|рокер%|punk%|панк%|grunge|гранж|alternative|альтернатив%|indie|инди|ska|emo|britpop|shoegaze|psychedelic|хард-рок|пост-панк")],
  ['chanson', 1, rx('chanson%|шансон%|shanson%|блатн%|бард%|bard|bards|авторск% песн%|романс%|дворов%|застольн%')],
  ['retro', 1, rx("retro%|ретро%|oldies|oldie|old ?school|[5-9]0s|[5-9]0's|[5-9]0-?[еыхx]|[5-9]0 х|(?:19)?[5-9]0-е|19[5-9]0%|00s|2000s|00-х|нулевые|нулевых|ссср|ussr|совет%|soviet|ностальг%|nostalg%|sixties|seventies|eighties|nineties|виа|vintage|gold|golden|золот%|старые песни|старое|старых|evergreen%|flashback|classic hits|legend%|легенд%|нафталин%|дискач%")],
  ['retro', 0.7, rx('disco%|диско%|дискотек%|eurodance|евродэнс|italo%')],
  ['dance', 0.7, rx('disco%|диско%|дискотек%|eurodance|евродэнс|italo%')],
  ['dance', 1, rx("dance%|дэнс|танцевальн%|танцы|танец|electro%|электро%|house|хаус|techno%|техно|trance%|транс|edm|club%|клуб%|dnb|d&b|d'n'b|drum ?(?:and|n|&|'n') ?bass|драм%|dubstep|дабстеп|breakbeat|breaks|hardstyle|hardcore|jungle|rave|рейв%|synth%|синт%|dj|диджей%|remix%|ремикс%|idm|minimal|deep|psytrance|psy|goa|bass|big room|mashup|megamix|uplifting|party|пати|вечеринк%|workout|фитнес|gabber|chillstep|liquid|neuro%|uk garage|2-?step|electronica|ibiza|tropical|moombahton|complextro|tecktonik|dancecore")],
  ['rap', 1, rx("rap|рэп%|реп|hip[ -]?hop|хип[ -]?хоп%|r ?& ?b|rnb|r'n'b|urban|trap|трэп|phonk|фонк|grime|black music|gangsta")],
  ['jazz', 1, rx('jazz%|джаз%|blues%|блюз%|soul|соул|funk%|фанк|swing|свинг|bossa%|босса%|bebop|dixieland|big band|ragtime|fusion')],
  ['classical', 1, rx('classical|классика|классик|классики|классическ%|symphon%|симфон%|opera|опера|оперы|оперн%|baroque|барокко|orchestr%|оркестр%|chamber|камерн%|piano|фортепиан%|пианино|орфей|orpheus|neoclassic%|неоклассик%|choral|хоров%|органн%|violin|скрипк%|cello')],
  ['relax', 1, rx('relax%|релакс%|lounge|лаунж%|chill%|чилл%|чил|ambient|эмбиент|easy listening|new ?age|нью-?эйдж|meditat%|медитац%|sleep%|сон|сна|спокойн%|downtempo|nature|природ%|spa|yoga|йога|calm|smooth|instrumental%|инструментал%|asmr|drone|trip[ -]?hop|lo-?fi|лоуфай|zen|дзен|healing|mellow|тишин%|background|медляк%')],
  ['talk', 1, rx('talk%|разговор%|news|новост%|информац%|information|business|бизнес|politic%|полит%|speech|spoken|interview%|интервью|audiobook%|аудиокниг%|книг%|literatur%|литератур%|культур%|culture|histor%|истори%|educat%|образован%|public radio|общественн%|podcast%|подкаст%|вести|спектакл%|radio drama|радиотеатр|радиоспектакл%|театр%|lectur%|лекци%|poetry|поэзи%|стихи|science|наук%|научн%|аналитик%|ток-шоу|рассказ%|проза|фантастик%|детектив%|психолог%|философ%')],
  ['kids', 1, rx('kid|kids|children%|детск%|дети|детям|детей|малыш%|сказк%|колыбельн%|baby|мульт%|cartoon%|lullab%|nursery|школьн%|ребят%')],
  ['folk', 1, rx('folk%|фолк%|народн%|этно%|этнич%|ethnic|ethno%|world music|татар%|tatar%|башкир%|bashkir%|кавказ%|caucas%|kavkaz%|чечен%|осетин%|дагестан%|казач%|казак%|cossack%|country|кантри|celtic|кельт%|latin%|латин%|reggae%|регги|рэгги|balkan%|oriental|восточн%|армян%|armenian|грузин%|georgian|азербайдж%|узбек%|uzbek%|таджик%|киргиз%|кыргыз%|казах%|еврейск%|jewish|klezmer|цыган%|gypsy|flamenco|фламенко|indian|bollywood|индийск%|национальн%|якут%|бурят%|чуваш%|марий%|удмурт%|мордов%|тувин%|калмы%|адыг%|кабард%|черкес%|ингуш%|аварск%|лезгин%|african|afro%|salsa|bachata|tango|танго|irish|medieval|средневеков%|bluegrass|гармон%|балалайк%|частушк%')],
  ['humor', 1, rx('humor%|humour|юмор%|comedy|камеди|комеди%|смех%|анекдот%|прикол%|сатир%|funny|stand-?up|стендап')],
  ['religion', 1, rx('religio%|религи%|christian%|христиан%|православ%|orthodox%|gospel|церк%|church|ислам%|islam%|muslim%|мусульман%|quran|коран%|bible|библи%|духовн%|spiritual|радонеж|catholic%|католи%|worship|молитв%|prayer|евангел%|проповед%|храм%|buddh%|будд%|krishna|кришн%|богослужен%|намаз|нашид%|nasheed|епарх%|монастыр%|adventist|адвентист%|baptist%|баптист%|jesus|иисус|господ%|божи%|teos|теос|maria|благовест%')],
  ['sport', 1, rx('sport|sports|спорт|спорта|спортивн%|футбол%|football|soccer|hockey|хоккей%|чемпионат%')],
  ['soundtrack', 1, rx('soundtrack%|саундтрек%|ost|game|games|gaming|gamer%|игров%|chiptune%|8[ -]?bit|16[ -]?bit|anime|аниме|film music|movie%|кино|киномузык%|cinema|gta|keygen%|vgm|video ?game%|musical%|мюзикл%|demoscene|tracker|nintendo|sega|commodore|amiga|c64|vocaloid|otaku|touhou|minecraft|fallout|cyberpunk|warcraft')],
  ['pop', 1, rx('pop|pops|поп|попса|поп-музык%|pop ?music|europop|euro ?pop|k-?pop|j-?pop|top ?40|top ?100|charts?|чарт%|хит-парад%|adult contemporary|hot ac|chr|эстрад%|popular|популярн%|mainstream|шлягер%|schlager|synthpop')],
  ['pop', 0.5, rx('hit|hits|хит|хиты|хитов|хита|top|топ|современн%|contemporary')],
];
const GENRE_PRIO = ['metal', 'rock', 'chanson', 'rap', 'jazz', 'classical', 'kids', 'humor', 'religion', 'sport', 'soundtrack', 'folk', 'talk', 'relax', 'dance', 'retro', 'pop'];
const RR_GENRE = { HOUSE: 'dance', TECHNO: 'dance', TRANCE: 'dance', DRUM: 'dance', BASS: 'dance', BREAKS: 'dance', HARD: 'dance', CHILL: 'relax', POP: 'pop', 'RAP/URBAN': 'rap', OLDSCHOOL: 'retro', 'Сон': 'relax', 'Прикол': 'humor', 'Эпохи': 'retro' };
function scoreText(text, mult, add) {
  const t = String(text || '').toLowerCase().replace(/ё/g, 'е');
  if (!t) return;
  for (const [g, w, re] of GENRE_RULES) if (re.test(t)) add(g, w * mult);
}
function classifyStation(id, members, streams) {
  const an = id.an;
  if (an.brand && (an.kind === 'exact' || an.kind === 'regional') && an.brand.genres.length) return an.brand.genres.slice(0, 2);
  const sc = {};
  const add = (g, w) => { sc[g] = (sc[g] || 0) + w; };
  const capped = (cap) => { const loc = {}; return { add: (g, w) => { loc[g] = Math.min(cap, (loc[g] || 0) + w); }, flush: () => { for (const g of Object.keys(loc)) add(g, loc[g]); } }; };
  scoreText(id.name, 3, add);
  const names = capped(1.5); const seen = new Set([id.name.toLowerCase()]);
  for (const m of members) { const n = (m.name || '').toLowerCase(); if (m.nameless || !n || seen.has(n)) continue; seen.add(n); scoreText(m.name, 0.75, names.add); }
  names.flush();
  const tags = capped(3); const tagSet = new Set();
  for (const m of members) for (const t of m.tags || []) tagSet.add(t);
  for (const t of [...tagSet].sort()) scoreText(t, 1.5, tags.add);
  tags.flush();
  const icy = capped(1.5); const icySet = new Set();
  for (const s of streams) if (s.icyGenre) icySet.add(s.icyGenre.toLowerCase());
  for (const t of [...icySet].sort()) scoreText(t, 1, icy.add);
  icy.flush();
  for (const m of members) for (const g of m.rrGenres || []) if (RR_GENRE[g]) add(RR_GENRE[g], 2);
  if (an.brand && an.brand.genres.length) { add(an.brand.genres[0], 1.5); if (an.brand.genres[1]) add(an.brand.genres[1], 0.6); }
  if (streams.some((s) => /(^|\.)gtaradio\.net$/.test(hostOf(s.url)) || (/(^|\.)turbo-stream\.ru$/.test(hostOf(s.url)) && /\/gta-/.test(s.url)))) add('soundtrack', 3);
  const ranked = Object.entries(sc).filter(([, v]) => v >= 0.7).sort((a, b) => b[1] - a[1] || GENRE_PRIO.indexOf(a[0]) - GENRE_PRIO.indexOf(b[0]));
  if (ranked.length) {
    const out = [ranked[0][0]];
    if (ranked[1] && ranked[1][1] >= 0.5 * ranked[0][1] && ranked[1][1] >= 1.2) out.push(ranked[1][0]);
    return out;
  }
  const regional = an.cityFromName || (an.city && an.city !== 'Москва' && an.city !== 'Санкт-Петербург');
  return [regional ? 'regional' : 'other'];
}

// ------------------------------------------------------------------------------------------------ sources

async function fetchJson(url, timeoutMs = 60000) {
  const r = await fetch(url, { headers: { 'User-Agent': API_UA, Accept: 'application/json' }, signal: AbortSignal.timeout(timeoutMs), redirect: 'follow' });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}
function cacheRead(name) {
  if (!ARGS.cacheDir || ARGS.refresh) return null;
  const f = path.join(ARGS.cacheDir, name);
  try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; }
}
function cacheWrite(name, data) {
  if (!ARGS.cacheDir) return;
  fs.mkdirSync(ARGS.cacheDir, { recursive: true });
  fs.writeFileSync(path.join(ARGS.cacheDir, name), JSON.stringify(data));
}
async function loadRadioBrowser() {
  const cached = cacheRead('radio-browser-ru.json');
  if (Array.isArray(cached)) return { list: cached, from: 'cache' };
  let lastErr = null;
  for (const host of RB_MIRRORS) {
    try {
      const list = await fetchJson(`https://${host}${RB_PATH}`);
      if (!Array.isArray(list) || list.length < 50) throw new Error('unexpected payload');
      cacheWrite('radio-browser-ru.json', list);
      return { list, from: host };
    } catch (e) { lastErr = e; log(`  radio-browser mirror ${host} failed: ${e.message}`); }
  }
  throw new Error(`all Radio Browser mirrors failed: ${lastErr && lastErr.message}`);
}
async function loadRadioRecord() {
  const cached = cacheRead('radiorecord.json');
  if (Array.isArray(cached)) return { list: cached, from: 'cache' };
  try {
    const j = await fetchJson(RR_URL, 30000);
    const list = j && j.result && j.result.stations;
    if (!Array.isArray(list)) throw new Error('unexpected payload');
    cacheWrite('radiorecord.json', list);
    return { list, from: 'radiorecord.ru' };
  } catch (e) { log(`  radiorecord.ru API failed (${e.message}); continuing without it`); return { list: [], from: 'failed' }; }
}

function rbCodecKey(codec, hls) {
  if (hls) return 'hls';
  const c = String(codec || '').toUpperCase();
  if (c === 'MP3') return 'mp3';
  if (c.startsWith('AAC') && !c.includes(',')) return 'aac';
  if (c === 'OGG') return 'ogg';
  if (c === 'FLAC') return 'flac';
  return 'unknown';
}
function buildGroup(rawUrls, resolvedRaw) {
  const cands = []; const seen = new Set();
  const push = (href, volatile) => { if (href && !seen.has(href)) { seen.add(href); cands.push({ href, volatile }); } };
  const norm = rawUrls.map(normalizeUrl).filter(Boolean);
  for (const n of norm) push(n.clean, false);
  for (const n of norm) push(n.orig, n.tokenized);
  const res = normalizeUrl(resolvedRaw);
  return { cands, resolvedHref: res ? res.clean : (cands[0] ? cands[0].href : ''), stream: null, fails: [] };
}
function rbEntries(list) {
  const out = [];
  for (const s of list) {
    if (String(s.countrycode || '').toUpperCase() !== 'RU') continue;
    const name = cleanName(s.name);
    const e = {
      key: 'rb:' + s.stationuuid, source: 'rb', rawName: String(s.name || ''), name, nameless: !name || isUrlName(name) || !/[\p{L}\p{N}]/u.test(name),
      votes: num(s.votes), clicks: num(s.clickcount),
      tags: String(s.tags || '').split(',').map((t) => t.trim().toLowerCase()).filter(Boolean),
      state: String(s.state || '').trim(), homepage: String(s.homepage || '').trim(), lastcheckok: num(s.lastcheckok) ? 1 : 0,
      rbCodec: rbCodecKey(s.codec, num(s.hls)), rbBitrate: num(s.bitrate), rrGenres: [],
      groups: [buildGroup([s.url, s.url_resolved], s.url_resolved || s.url)], streams: [], drops: [],
    };
    out.push(e);
  }
  return out;
}
function rrEntries(list) {
  const out = [];
  list.forEach((s, idx) => {
    const title = cleanName(s.title || '');
    if (!title) return;
    const isMain = s.prefix === 'record' || /^(?:radio\s+)?record$/i.test(title);
    const name = isMain ? 'Radio Record' : (/record|рекорд/i.test(title) ? title : `Record ${title}`);
    const urls = [...new Set([s.stream_128, s.stream_320, s.stream_64, s.stream_hls].filter((x) => typeof x === 'string' && x.trim()))];
    const e = {
      key: 'rr:' + s.id, source: 'rr', rawName: String(s.title || ''), name, nameless: false, votes: 0, clicks: 0, tags: [], state: '',
      homepage: typeof s.shareUrl === 'string' ? s.shareUrl : '', lastcheckok: -1, rbCodec: 'unknown', rbBitrate: 0, rrOrder: idx,
      rrGenres: Array.isArray(s.genre) ? s.genre.map((g) => String((g && g.name) || '')).filter(Boolean) : [],
      rrTooltip: String(s.tooltip || ''),
      groups: urls.map((x) => buildGroup([x], x)).filter((g) => g.cands.length), streams: [], drops: [],
    };
    out.push(e);
  });
  return out;
}

// ------------------------------------------------------------------------------------------------ probing all entries

async function resolveGroup(g, attempt) {
  g.fails = []; g.stream = null;
  for (const c of g.cands) {
    const pr = await probeCached(c.href, { attempt });
    if (pr.alive) {
      const rec = await finalizeCached(pr);
      g.stream = rec; g.volatile = !!c.volatile && streamKey(rec.url) !== streamKey(c.href) ? false : !!c.volatile;
      return;
    }
    g.fails.push({ url: c.href, kind: pr.fail ? pr.fail.kind : 'error', soft: pr.fail ? pr.fail.soft : true, detail: pr.fail ? pr.fail.detail : '' });
  }
}
async function resolveEntry(e, attempt) {
  for (const g of e.groups) {
    if (g.stream) continue;
    await withTimeout(resolveGroup(g, attempt), 150000, () => { if (!g.stream) g.fails.push({ url: g.cands[0] ? g.cands[0].href : '', kind: 'watchdog', soft: true, detail: '' }); });
  }
}
const unverifiedCache = new Map();
function unverifiedRec(e, g, f) {
  const k = g.resolvedHref;
  let rec = unverifiedCache.get(k);
  if (!rec) {
    const urls = [k, ...g.cands.map((c) => c.href)];
    rec = { url: k, httpUrl: '', finalUrl: k, codec: e.rbCodec, codecDetail: 'radio-browser', bitrate: e.rbBitrate > 0 && e.rbBitrate <= 2000 ? e.rbBitrate : 0, verified: false,
      httpsValid: false, tlsBad: false, tlsError: '', icyStatusLine: false, lenientHttp: false, rescued: false, playlistFrom: '', redirects: 0, httpsVia: '', invalidHttps: '',
      titles: 'none', metaint: 0, statusUrl: '', mount: '', titlesInfo: { method: 'none', icyWhy: 'unverified', statusWhy: 'unverified' }, icyName: '', icyGenre: '', contentType: '', server: '',
      failKind: f.kind, failDetail: f.detail,
      keys: [...new Set(urls.map(streamKey))], stems: [...new Set(urls.map(mountStemKey).filter(Boolean))], domains: [...new Set(urls.map((x) => regDomain(hostOf(x))).filter(Boolean))] };
    unverifiedCache.set(k, rec);
  }
  return rec;
}
function settleEntry(e) {
  e.streams = []; e.drops = [];
  for (const g of e.groups) {
    if (g.stream) { e.streams.push(g.stream); continue; }
    const f = g.fails.find((x) => x.url === g.resolvedHref) || g.fails[g.fails.length - 1] || { kind: 'bad-url', soft: false, detail: '' };
    if (e.source === 'rb' && e.lastcheckok === 1 && f.soft && g.resolvedHref) e.streams.push(unverifiedRec(e, g, f));
    else e.drops.push(f.soft ? `${f.kind} (${e.source === 'rb' ? 'Radio Browser lastcheckok=0' : 'not in Radio Browser'})` : f.kind);
  }
}

// ------------------------------------------------------------------------------------------------ merge + assemble

const CODEC_RANK = { mp3: 0, ogg: 1, aac: 2, flac: 3, hls: 4, unknown: 5 };
function bitrateDistance(b) { if (!b) return 1000; if (b >= 128 && b <= 192) return 0; return b < 128 ? 128 - b : b - 192; }
function streamOrder(a, b) {
  const va = a.verified ? (a.tlsBad ? 1 : 0) : 2; const vb = b.verified ? (b.tlsBad ? 1 : 0) : 2;
  if (va !== vb) return va - vb;
  const ca = CODEC_RANK[a.codec] ?? 5; const cb = CODEC_RANK[b.codec] ?? 5;
  if (ca !== cb) return ca - cb;
  const ha = a.httpsValid || (!a.verified && a.url.startsWith('https:')) ? 0 : 1; const hb = b.httpsValid || (!b.verified && b.url.startsWith('https:')) ? 0 : 1;
  if (ha !== hb) return ha - hb;
  const da = bitrateDistance(a.bitrate); const db = bitrateDistance(b.bitrate);
  if (da !== db) return da - db;
  if (a.bitrate !== b.bitrate) return b.bitrate - a.bitrate;
  const ta = { icy: 0, status: 1, none: 2 }[a.titles]; const tb = { icy: 0, status: 1, none: 2 }[b.titles];
  if (ta !== tb) return ta - tb;
  if ((a.srcVotes || 0) !== (b.srcVotes || 0)) return (b.srcVotes || 0) - (a.srcVotes || 0);
  return a.url < b.url ? -1 : a.url > b.url ? 1 : 0;
}
function cleanHomepage(h) {
  const s = String(h || '').trim();
  if (!s) return '';
  try { const u = new URL(s); if ((u.protocol === 'http:' || u.protocol === 'https:') && u.hostname.includes('.') && !u.username) return u.href.length <= 200 ? u.href : ''; } catch { /* not a URL */ }
  return '';
}

function buildStations(entries, stats) {
  const kept = entries.filter((e) => e.streams.length > 0);
  for (const e of kept) analyzeEntry(e);
  kept.sort((a, b) => (b.source === 'rr') - (a.source === 'rr') || (a.nameless - b.nameless) || b.votes - a.votes || b.clicks - a.clicks || (a.rrOrder ?? 0) - (b.rrOrder ?? 0) || (a.key < b.key ? -1 : 1));
  const parent = kept.map((_, i) => i);
  const find = (i) => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
  const union = (a, b) => { a = find(a); b = find(b); if (a !== b) parent[Math.max(a, b)] = Math.min(a, b); };
  // 1. identical streams. An entry that reuses the stream of a better-ranked entry under another name becomes
  //    an alias: it adds its popularity to that station but can no longer pull other entries in by name.
  const byKey = new Map();
  kept.forEach((e, i) => {
    for (const r of e.streams) for (const k of r.keys) {
      if (!byKey.has(k)) { byKey.set(k, i); continue; }
      const j = byKey.get(k);
      if (j === i) continue;
      if (kept[j].an.key !== e.an.key) e.alias = true;
      union(i, j);
    }
  });
  // 2. names
  const byName = new Map();
  kept.forEach((e, i) => {
    if (e.alias || e.nameless || !e.an.key) return;
    const key = e.an.key; const ks = new Set();
    for (const r of e.streams) for (const d of r.domains) ks.add(`D|${key}|${d}`);                       // same name + same registrable domain
    if (e.an.keyed) ks.add(`B|${key}`);                                                                  // same network channel on any host
    if (key.length >= 16 && key.split(' ').length >= 3) ks.add(`L|${key}`);                              // long, specific names on any host
    if (key.length >= 4) for (const r of e.streams) { const n = normIcy(r.icyName); if (n.length >= 4) ks.add(`I|${key}|${n}`); }  // same name + same icy-name
    for (const r of e.streams) for (const s of r.stems) ks.add(`M|${s}`);                                // same server, same mount stem (bitrate variants)
    for (const k of [...ks].sort()) { if (byName.has(k)) union(i, byName.get(k)); else byName.set(k, i); }
  });
  const clusters = new Map();
  kept.forEach((e, i) => { const r = find(i); if (!clusters.has(r)) clusters.set(r, []); clusters.get(r).push(e); });
  stats.entriesWithStreams = kept.length; stats.clusters = clusters.size; stats.aliases = kept.filter((e) => e.alias).length;

  const stations = []; let namelessClusters = 0; let cappedStreams = 0;
  for (const members of clusters.values()) {
    const named = members.filter((m) => !m.nameless);
    if (!named.length) { namelessClusters++; continue; }
    const id = named.find((m) => !m.alias) || named[0];
    let name = id.name;
    if (id.source !== 'rr' && id.an.brand && id.an.kind === 'exact' && id.an.brand.name) name = id.an.brand.name;
    else if (id.source !== 'rr' && isShouting(name)) {
      const alt = named.find((m) => !m.alias && m.an.key === id.an.key && !isShouting(m.name));
      if (alt) name = alt.name;
    }
    // streams
    const byUrl = new Map();
    for (const m of members) for (const r of m.streams) {
      const k = streamKey(r.url) + (r.url.startsWith('https:') ? '|s' : '|p');
      const prev = byUrl.get(k);
      const votes = Math.max(m.votes, prev ? prev.srcVotes || 0 : 0);
      if (!prev || (r.verified && !prev.verified) || (r.verified === prev.verified && (r.httpUrl && !prev.httpUrl))) byUrl.set(k, r);
      byUrl.get(k).srcVotes = votes;
    }
    // an https stream and its plain-http twin are one stream (the http one becomes httpUrl)
    const list = [...byUrl.values()];
    const httpsKeys = new Map(list.filter((r) => r.url.startsWith('https:') && r.verified && r.httpsValid).map((r) => [streamKey(r.url), r]));
    const streams = [];
    for (const r of list) {
      if (r.url.startsWith('http:')) {
        const twin = httpsKeys.get(streamKey(r.url));
        if (twin && twin !== r && r.verified && twin.codec === r.codec) { if (!twin.httpUrl) twin.httpUrl = r.url; continue; }
      }
      streams.push(r);
    }
    streams.sort(streamOrder);
    if (streams.length > MAX_STREAMS_PER_STATION) { cappedStreams += streams.length - MAX_STREAMS_PER_STATION; streams.length = MAX_STREAMS_PER_STATION; }
    const genres = classifyStation(Object.assign({}, id, { name }), members, streams);
    const votes = Math.max(...members.map((m) => m.votes));
    const clicks = members.reduce((a, m) => a + m.clicks, 0);
    const byVotes = members.slice().sort((a, b) => b.votes - a.votes);
    let city = id.an.city;
    if (!city) { const c = byVotes.find((m) => !m.alias && m.an.key === id.an.key && m.an.city); if (c) city = c.an.city; }
    let homepage = '';
    for (const m of [id, ...byVotes.filter((x) => !x.alias), ...byVotes]) { homepage = cleanHomepage(m.homepage); if (homepage) break; }
    stations.push({ name, genres, city, votes, clicks, homepage, streams, _id: id, _members: members });
  }
  stats.namelessClusters = namelessClusters; stats.cappedStreams = cappedStreams;
  stations.sort((a, b) => b.votes - a.votes || b.clicks - a.clicks || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0) || (a.streams[0].url < b.streams[0].url ? -1 : 1));
  const used = new Map();
  for (const st of stations) {
    const base = slugify(st.name);
    const n = (used.get(base) || 0) + 1; used.set(base, n);
    let id = n === 1 ? base : `${base.slice(0, 40 - String(n).length - 1).replace(/-+$/g, '')}-${n}`;
    while (used.has(id) && id !== base) id += 'x';
    if (id !== base) used.set(id, 1);
    st.id = id;
  }
  return stations;
}

function publicStream(r) {
  const o = { url: r.url };
  if (r.httpUrl) o.httpUrl = r.httpUrl;
  o.codec = r.codec;
  if (r.bitrate > 0) o.bitrate = r.bitrate;
  o.verified = !!r.verified;
  o.titles = r.titles;
  if (r.titles === 'icy' && r.metaint) o.metaint = r.metaint;
  if (r.titles === 'status') { o.statusUrl = r.statusUrl; o.mount = r.mount; }
  if (r.tlsBad) o.tlsOk = false;
  return o;
}
function publicStation(st) {
  const o = { id: st.id, name: st.name, genres: st.genres };
  if (st.city) o.city = st.city;
  o.votes = st.votes; o.clicks = st.clicks;
  if (st.homepage) o.homepage = st.homepage;
  o.streams = st.streams.map(publicStream);
  return o;
}
function writeCatalog(file, cat) {
  const L = ['{', ` "generatedAt": ${JSON.stringify(cat.generatedAt)},`, ` "sources": ${JSON.stringify(cat.sources)},`, ' "genres": ['];
  cat.genres.forEach((g, i) => L.push(`  ${JSON.stringify(g)}${i < cat.genres.length - 1 ? ',' : ''}`));
  L.push(' ],', ' "stations": [');
  cat.stations.forEach((s, i) => L.push(`  ${JSON.stringify(s)}${i < cat.stations.length - 1 ? ',' : ''}`));
  L.push(' ]', '}');
  fs.writeFileSync(file, L.join('\n') + '\n');
}

// ------------------------------------------------------------------------------------------------ report

function buildReport(ctx) {
  const { stations, stats, entries, generatedAt, runtimeSec, sources } = ctx;
  const prim = stations.map((s) => s.streams[0]);
  const all = stations.flatMap((s) => s.streams);
  const pct = (n, d) => (d ? `${((100 * n) / d).toFixed(1)}%` : '0%');
  const codecOrder = ['mp3', 'ogg', 'aac', 'flac', 'hls', 'unknown'];
  const gPrim = countBy(stations, (s) => s.genres[0]); const gAny = new Map();
  for (const s of stations) for (const g of s.genres) gAny.set(g, (gAny.get(g) || 0) + 1);
  const dropHist = new Map();
  for (const e of entries) if (!e.streams.length) { const k = e.drops[0] || 'no usable URL'; dropHist.set(k, (dropHist.get(k) || 0) + 1); }
  const whyNotIcy = countBy(prim.filter((r) => r.verified && r.titles !== 'icy'), (r) => r.titlesInfo.icyWhy || 'unknown');
  const unverKinds = countBy(all.filter((r) => !r.verified), (r) => r.failKind || 'unknown');
  const oggDetail = countBy(all.filter((r) => r.codec === 'ogg'), (r) => r.codecDetail || 'ogg');
  const httpsPrim = prim.filter((r) => r.url.startsWith('https:') && !r.tlsBad).length;
  const L = [];
  L.push('# Deadlock Radio: каталог станций (RU), отчёт сборки', '');
  L.push(`Сгенерировано ${generatedAt} скриптом \`build-catalog.mjs\`${ARGS.limit ? ` (ПРОБНЫЙ запуск --limit ${ARGS.limit})` : ''}; время работы ${runtimeSec} с; HTTP-запросов ${STATS.requests}; параллельность ${ARGS.concurrency}.`);
  L.push(`Источники: ${sources.join(', ')}. Проверка шла с сервера вне России, заголовки как у браузера (User-Agent Chrome, \`Origin: null\`, \`Icy-MetaData: 1\`).`, '');
  L.push('## Этапы', '');
  L.push(`- Сырые записи: Radio Browser (countrycode RU) ${stats.rbRaw} (lastcheckok=1: ${stats.rbOk}, =0: ${stats.rbRaw - stats.rbOk}); Radio Record API ${stats.rrRaw} станций (${stats.rrUrls} адресов потоков).`);
  L.push(`- Записи без пригодного имени (имя-ссылка и т.п., могут только добавить поток чужой станции): ${stats.nameless}.`);
  L.push(`- Уникальных адресов, по которым сделан запрос потока: ${stats.probedUrls}.`);
  L.push(`- Записи с хотя бы одним потоком: ${stats.entriesWithStreams} (живой поток подтверждён: ${stats.entriesVerified}; только неподтверждённые: ${stats.entriesUnverifiedOnly}); записи отброшены: ${stats.entriesDropped}.`);
  L.push(`- После склейки дублей: ${stats.clusters} групп, из них ${stats.namelessClusters} без имени отброшено -> **${stations.length} станций**.`);
  L.push(`- Потоков в каталоге: ${all.length} (проверены вживую ${all.filter((r) => r.verified).length}, непроверенные ${all.filter((r) => !r.verified).length}); отрезано лимитом ${MAX_STREAMS_PER_STATION} потока на станцию: ${stats.cappedStreams}.`);
  L.push(`- Станций с проверенным первым потоком: ${prim.filter((r) => r.verified).length}; только с непроверенными: ${prim.filter((r) => !r.verified).length}.`, '');
  L.push('## Первый поток станции (его игра пробует первым)', '');
  L.push(`- https: ${httpsPrim} (${pct(httpsPrim, prim.length)}); только http: ${prim.filter((r) => r.url.startsWith('http:')).length}; https с недействительным сертификатом (\`tlsOk:false\`): ${prim.filter((r) => r.tlsBad).length}.`);
  L.push(`- Кодек: ${fmtHist(countBy(prim, (r) => r.codec), codecOrder)}.`);
  L.push(`- Названия треков: icy ${prim.filter((r) => r.titles === 'icy').length}, status ${prim.filter((r) => r.titles === 'status').length}, none ${prim.filter((r) => r.titles === 'none').length}.`);
  L.push(`- Станций, где названия доступны хотя бы на одном потоке: ${stations.filter((s) => s.streams.some((r) => r.titles !== 'none')).length}.`);
  L.push(`- Почему не icy (первые потоки, проверенные): ${fmtHist(whyNotIcy)}.`, '');
  L.push('## Все потоки', '');
  L.push(`- Кодек: ${fmtHist(countBy(all, (r) => r.codec), codecOrder)} (ogg: ${fmtHist(oggDetail)}).`);
  L.push(`- https: ${all.filter((r) => r.url.startsWith('https:')).length}, http: ${all.filter((r) => r.url.startsWith('http:')).length}; с запасным \`httpUrl\`: ${all.filter((r) => r.httpUrl).length} (https-двойник найден на том же порту: ${all.filter((r) => r.httpsVia === 'same-port').length}, на 443: ${all.filter((r) => r.httpsVia === 'port-443').length}).`);
  L.push(`- Названия: icy ${all.filter((r) => r.titles === 'icy').length}, status ${all.filter((r) => r.titles === 'status').length}, none ${all.filter((r) => r.titles === 'none').length}.`);
  L.push(`- Ответ SHOUTcast v1 (\`ICY 200 OK\`, Chromium видит его как HTTP/0.9, названия недоступны): ${all.filter((r) => r.icyStatusLine).length}; адрес исправлен на \`/;\` (корень отдавал HTML): ${all.filter((r) => r.rescued).length}; адрес взят из плейлиста m3u/pls: ${all.filter((r) => r.playlistFrom).length}.`);
  L.push(`- Непроверенные (наш запрос не прошёл, но Radio Browser считает поток рабочим): ${fmtHist(unverKinds)}.`, '');
  L.push('## Жанры (основной / с учётом второго)', '');
  L.push('| жанр | основной | любой |', '|---|---:|---:|');
  for (const [k, t] of GENRES) L.push(`| ${k} (${t}) | ${gPrim.get(k) || 0} | ${gAny.get(k) || 0} |`);
  L.push('', '## Что отброшено', '');
  L.push(`- Записи без единого потока, по причине: ${fmtHist(dropHist)}.`);
  L.push(`- Дубли: ${stats.entriesWithStreams - stats.clusters} записей слиты в существующие станции (из них ${stats.aliases} с другим именем на том же потоке).`, '');
  L.push('## Оговорки', '');
  L.push('- Воспроизведение внутри игры не проверялось: проверены ответ сервера, первые килобайты аудио и заголовки. Кодек определён по байтам потока.');
  L.push('- Проверка шла не из России: поток с геоблокировкой может быть помечен `verified:false` или отброшен, а часть CDN отдаёт иностранцам другой контент.');
  L.push('- `titles` отражает состояние на момент проверки: `icy` только если прошли preflight `OPTIONS`, CORS на GET и в первом блоке метаданных был непустой `StreamTitle`; `status` только если `status-json.xsl` отдал CORS, валидный JSON и непустой заголовок для этой точки.');
  L.push('- Сертификаты проверялись хранилищем Node.js; Chromium может отличаться (например, сам докачивает промежуточные сертификаты).');
  L.push('- `votes`/`clicks` взяты из Radio Browser (clicks за сутки); у каналов, которых там нет (часть Radio Record), они равны 0, поэтому такие каналы в конце списка.');
  L.push('- Отклонения от исходных правил: каналы сетей склеиваются по имени сети и между разными хостами; каналы Radio Record названы по официальному API («Record …»); `codec:"ogg"` покрывает Vorbis и Opus; https-двойник ищется также на порту 443 (только при совпавшем icy-name).');
  L.push('- Жанры присвоены эвристикой по имени, тегам Radio Browser и icy-genre; у нишевых станций возможны ошибки. Города берутся из имени или поля state.');
  return L.join('\n') + '\n';
}

// ------------------------------------------------------------------------------------------------ main

async function debugProbe(url) {
  const n = normalizeUrl(url);
  if (!n) fatal('Not a usable http(s) URL');
  log('normalized:', n);
  const pr = await probeStream(n.clean);
  log('probe:', JSON.stringify(pr, null, 1));
  if (pr.alive) { const rec = await finalize(pr); log('stream record:', JSON.stringify(rec, null, 1)); log('catalog form:', JSON.stringify(publicStream(rec))); }
  log(`requests: ${STATS.requests}, raw fallbacks: ${STATS.rawFallbacks}, ${Date.now() - T0} ms`);
}

async function main() {
  if (ARGS.help) { log(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(1, 12).map((l) => l.replace(/^\/\/ ?/, '')).join('\n')); return; }
  if (ARGS.probe) { await debugProbe(ARGS.probe); return; }
  const outDir = ARGS.outDir || (ARGS.limit ? path.join(os.tmpdir(), 'deadlock-radio-smoke') : HERE);
  fs.mkdirSync(outDir, { recursive: true });
  const stats = {};

  log('[1/5] sources');
  const rb = await loadRadioBrowser();
  const rr = await loadRadioRecord();
  log(`  radio-browser: ${rb.list.length} entries (${rb.from}); radiorecord: ${rr.list.length} stations (${rr.from})`);
  let rbE = rbEntries(rb.list); let rrE = rrEntries(rr.list);
  stats.rbRaw = rbE.length; stats.rbOk = rbE.filter((e) => e.lastcheckok === 1).length; stats.rrRaw = rrE.length;
  if (ARGS.limit) {
    rbE = rbE.slice().sort((a, b) => b.votes - a.votes || (a.key < b.key ? -1 : 1)).slice(0, ARGS.limit);
    rrE = rrE.slice(0, Math.min(5, ARGS.limit));
    stats.rbRaw = rbE.length; stats.rbOk = rbE.filter((e) => e.lastcheckok === 1).length; stats.rrRaw = rrE.length;
  }
  const entries = [...rbE, ...rrE];
  stats.rrUrls = rrE.reduce((a, e) => a + e.groups.length, 0);
  stats.nameless = entries.filter((e) => e.nameless).length;
  const sources = ['radio-browser.info']; if (rrE.length) sources.push('radiorecord.ru');

  if (ARGS.reuse) {
    log(`[2/5] DEV: reusing probe results from ${ARGS.reuse} (nothing is probed; do not ship this output)`);
    const dump = JSON.parse(fs.readFileSync(ARGS.reuse, 'utf8'));
    const by = new Map(dump.entries.map((e) => [e.key, e]));
    for (const e of entries) { const d = by.get(e.key); if (d) { e.streams = d.streams; e.drops = d.drops; e.reused = true; } }
    for (const e of entries) for (const r of e.streams) { PROBED.add(r.url); if (r.httpUrl) PROBED.add(r.httpUrl); }
  } else {
    const hosts = new Set();
    for (const e of entries) for (const g of e.groups) for (const c of g.cands) hosts.add(hostOf(c.href));
    log(`[2/5] DNS: resolving ${hosts.size} hosts`);
    await pool([...hosts], 64, (h) => resolveHost(h));
    const order = entries.slice().sort((a, b) => fnv(a.key) - fnv(b.key));
    let done = 0;
    const tick = setInterval(() => log(`  ... ${done}/${order.length} entries, ${STATS.requests} requests, ${STATS.inflight} in flight, ${Math.round((Date.now() - T0) / 1000)} s`), 10000);
    log(`[3/5] probing ${order.length} entries (concurrency ${ARGS.concurrency}, ${ARGS.perIp} per IP)`);
    await pool(order, ARGS.concurrency, async (e) => { await resolveEntry(e, 0); done++; });
    const retry = order.filter((e) => e.groups.some((g) => !g.stream && g.fails.some((f) => f.soft)));
    const retryN = Math.max(10, Math.round(ARGS.concurrency / 2));
    log(`[4/5] retrying ${retry.length} entries with network-looking failures (concurrency ${retryN})`);
    for (const e of retry) for (const g of e.groups) if (!g.stream) for (const c of g.cands) probeCache.delete(c.href);
    done = 0; order.length = 0; order.push(...retry);
    await pool(retry, retryN, async (e) => { await resolveEntry(e, 1); done++; });
    clearInterval(tick);
    for (const e of entries) settleEntry(e);
    // probe results are saved before merging, so a later failure does not lose the network work
    if (ARGS.dump) fs.writeFileSync(ARGS.dump + '.probes.json', JSON.stringify({ entries: entries.map((e) => ({ key: e.key, streams: e.streams, drops: e.drops })) }));
  }
  stats.probedUrls = PROBED.size;
  stats.entriesVerified = entries.filter((e) => e.streams.some((r) => r.verified)).length;
  stats.entriesUnverifiedOnly = entries.filter((e) => e.streams.length && !e.streams.some((r) => r.verified)).length;
  stats.entriesDropped = entries.filter((e) => !e.streams.length).length;

  log('[5/5] merging, classifying, writing');
  const stations = buildStations(entries, stats);
  const generatedAt = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
  const cat = { generatedAt, sources, genres: GENRES.map(([key, title]) => ({ key, title })), stations: stations.map(publicStation) };

  // self-checks
  const problems = [];
  const ids = new Set(); const prims = new Set();
  for (const s of cat.stations) {
    if (ids.has(s.id)) problems.push(`duplicate id ${s.id}`); ids.add(s.id);
    if (!/^[a-z0-9-]{1,40}$/.test(s.id)) problems.push(`bad id ${s.id}`);
    const pk = streamKey(s.streams[0].url);
    if (prims.has(pk)) problems.push(`duplicate primary stream ${s.streams[0].url}`); prims.add(pk);
    for (const r of s.streams) { if (!PROBED.has(r.url)) problems.push(`stream URL was not probed: ${r.url}`); if (r.httpUrl && !PROBED.has(r.httpUrl)) problems.push(`httpUrl was not probed: ${r.httpUrl}`); }
    if (!s.genres.length || s.genres.some((g) => !GENRES.some(([k]) => k === g))) problems.push(`bad genres for ${s.id}`);
  }
  if (problems.length) { log(`  ! ${problems.length} self-check problems:`); for (const p of problems.slice(0, 30)) log('    ' + p); }

  const catFile = path.join(outDir, 'stations.ru.json');
  writeCatalog(catFile, cat);
  const runtimeSec = Math.round((Date.now() - T0) / 1000);
  const report = buildReport({ stations, stats, entries, generatedAt, runtimeSec, sources });
  fs.writeFileSync(path.join(outDir, 'REPORT.md'), report);
  if (ARGS.dump) {
    fs.mkdirSync(path.dirname(path.resolve(ARGS.dump)), { recursive: true });
    const slim = entries.map((e) => ({ key: e.key, source: e.source, rawName: e.rawName, name: e.name, nameless: e.nameless, votes: e.votes, clicks: e.clicks, tags: e.tags, state: e.state, lastcheckok: e.lastcheckok,
      an: e.an ? { key: e.an.key, brand: e.an.brand ? e.an.brand.id : '', kind: e.an.kind, city: e.an.city } : null, alias: !!e.alias, streams: e.streams, drops: e.drops, fails: e.groups.flatMap((g) => g.fails) }));
    const st = stations.map((s) => ({ id: s.id, name: s.name, genres: s.genres, city: s.city, votes: s.votes, clicks: s.clicks, identity: s._id.key, members: s._members.map((m) => m.key), streams: s.streams }));
    fs.writeFileSync(ARGS.dump, JSON.stringify({ generatedAt, stats, requests: STATS.requests, entries: slim, stations: st }));
    log(`  dump: ${ARGS.dump}`);
  }
  log('');
  log(report.split('\n').slice(4, 30).join('\n'));
  log('Top 30 by popularity:');
  cat.stations.slice(0, 30).forEach((s, i) => log(`  ${String(i + 1).padStart(2)}. ${s.name} [${s.genres.join(',')}] votes ${s.votes} ${s.streams[0].codec}${s.streams[0].bitrate ? '/' + s.streams[0].bitrate : ''} ${s.streams[0].url}`));
  log('');
  log(`wrote ${catFile} (${cat.stations.length} stations) and REPORT.md in ${runtimeSec} s, ${STATS.requests} requests${problems.length ? `, ${problems.length} SELF-CHECK PROBLEMS` : ''}`);
  if (ARGS.reuse) log('NOTE: built from reused probe data (--reuse-probes): not a shippable catalog.');
}

process.on('uncaughtException', (e) => { STATS.workerErrors++; log(`  ! uncaught exception: ${e && e.stack ? e.stack : e}`); });
process.on('unhandledRejection', (e) => { STATS.workerErrors++; log(`  ! unhandled rejection: ${e && e.stack ? e.stack : e}`); });
main().then(() => process.exit(process.exitCode || 0), (e) => { console.error(e && e.stack ? e.stack : e); process.exit(1); });
