#!/usr/bin/env node
// Сборка мода «Эфир»: каталог станций и страница звукового движка вклеиваются в efir.js,
// исходники Panorama компилируются (tools/s2) и складываются в dist/pak77_dir.vpk.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { compileTree } from './s2/panorama.mjs';
import { writeVpk } from './s2/vpk.mjs';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const ADDON = 'efir';
export const MARKER = 'efir_radio_marker';
export const OUT = path.join(ROOT, 'dist', 'pak77_dir.vpk');

// Кодек потока одной буквой: так его понимает страница движка (mod/engine/engine.html).
const CODEC = { mp3: 'm', aac: 'a', ogg: 'o', vorbis: 'o', opus: 'p', flac: 'f', hls: 'h' };

export function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

/**
 * Сжимает stations/stations.ru.json до того, что читает efir.js:
 * { g: [[key, title], ...], s: [[id, name, [genreIndex, ...], city, [stream, ...]], ...] },
 * stream = [url, codecChar, bitrate, titles ('i' | 's' | ''), metaint | statusUrl, mount, httpUrl],
 * пустые значения в конце потока отрезаются.
 */
export function compactCatalog(catalog) {
  const genres = (catalog.genres || []).map((g) => [String(g.key), String(g.title)]);
  const index = new Map(genres.map((g, i) => [g[0], i]));
  const stations = [];
  const seen = new Set();
  for (const s of catalog.stations || []) {
    if (!s || !s.id || !s.name || seen.has(s.id)) continue;
    const streams = [];
    for (const x of s.streams || []) {
      if (!x || !x.url) continue;
      const row = [x.url, CODEC[String(x.codec || '').toLowerCase()] || '', x.bitrate | 0];
      if (x.titles === 'icy') {
        row.push('i', x.metaint | 0, '');
      } else if (x.titles === 'status' && x.statusUrl) {
        row.push('s', x.statusUrl, x.mount || '');
      } else {
        row.push('', 0, '');
      }
      row.push(x.httpUrl || '');
      while (row.length > 2 && (row[row.length - 1] === '' || row[row.length - 1] === 0)) row.pop();
      streams.push(row);
      if (streams.length === 4) break;
    }
    if (!streams.length) continue;
    seen.add(s.id);
    const g = (s.genres || []).map((k) => index.get(k)).filter((i) => i !== undefined);
    stations.push([s.id, s.name, g, s.city || '', streams]);
  }
  return { g: genres, s: stations };
}

/** Убирает отступы, пустые строки и строки-комментарии: страница едет в data:-адресе. */
export function minifyHtml(html) {
  return html
    .split('\n')
    .map((line) => line.replace(/^\s+/, '').replace(/\s+$/, ''))
    .filter((line) => line && !line.startsWith('//'))
    .join('\n');
}

/** Строковый литерал JS, безопасный внутри <script> и для V8 Panorama. */
export function jsString(text) {
  const separators = new RegExp(`[${String.fromCharCode(0x2028, 0x2029)}]`, 'g');
  return JSON.stringify(text).replace(separators, (c) => `\\u${c.charCodeAt(0).toString(16)}`);
}

/** Скрипт движка без обёртки HTML: его отдаёт GitHub Pages как engine.js. */
export function engineScript(engineHtml) {
  const m = /<script>([\s\S]*?)<\/script>/.exec(engineHtml);
  if (!m) throw new Error('в engine.html нет <script>');
  return m[1].trim() + '\n';
}

/** Маленькая data:-страница: те же элементы, что в engine.html, а скрипт подтягивается с Pages. */
export function bootHtml(engineHtml, version) {
  const style = /<style>([\s\S]*?)<\/style>/.exec(engineHtml);
  return '<!doctype html><html><head><meta charset="utf-8"><meta name="referrer" content="no-referrer"><title>efir</title>' +
    (style ? `<style>${style[1]}</style>` : '') +
    '</head><body><audio id="a" preload="none"></audio><div id="d">efir: загрузка скрипта</div>' +
    `<script src="https://iselinnn.github.io/deadlock/engine.js?v=${encodeURIComponent(version)}"></script></body></html>`;
}

export function bundleScript(source, { catalogText, engineHtml, version }) {
  const subs = {
    '"__EFIR_CATALOG__"': jsString(catalogText),
    '"__EFIR_ENGINE__"': jsString(engineHtml),
    '"__EFIR_BOOT__"': jsString(bootHtml(engineHtml, version)),
    '"__EFIR_VERSION__"': jsString(version),
  };
  let out = source;
  for (const [key, value] of Object.entries(subs)) {
    if (!out.includes(key)) throw new Error(`в efir.js нет заглушки ${key}`);
    out = out.split(key).join(value);
  }
  return out;
}

export function buildFiles({ version } = {}) {
  const pkg = readJson(path.join(ROOT, 'package.json'));
  version = version || pkg.version;
  const catalog = readJson(path.join(ROOT, 'stations', 'stations.ru.json'));
  const compact = compactCatalog(catalog);
  const engine = minifyHtml(fs.readFileSync(path.join(ROOT, 'mod', 'engine', 'engine.html'), 'utf8'));
  const src = path.join(ROOT, 'mod', 'src', 'panorama');
  const script = bundleScript(fs.readFileSync(path.join(src, 'scripts', 'efir.js'), 'utf8'), {
    catalogText: JSON.stringify(compact),
    engineHtml: engine,
    version,
  });
  const files = new Map();
  files.set('panorama/layout/base_hud.xml', fs.readFileSync(path.join(src, 'layout', 'base_hud.xml')));
  files.set('panorama/styles/efir.css', fs.readFileSync(path.join(src, 'styles', 'efir.css')));
  files.set('panorama/scripts/efir.js', Buffer.from(script, 'utf8'));
  return { files, script, engine, compact, version, stations: compact.s.length };
}

export function buildVpk(options) {
  const built = buildFiles(options);
  const compiled = compileTree(built.files, { addon: ADDON });
  const entries = [{
    path: `${MARKER}.txt`,
    data: `${MARKER} v${built.version}\nЭфир: радио для Deadlock. https://github.com/Iselinnn/deadlock\n`,
  }];
  for (const [file, data] of compiled) entries.push({ path: file, data });
  return { ...built, compiled, vpk: writeVpk(entries) };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = buildVpk();
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, result.vpk);
  fs.writeFileSync(path.join(ROOT, 'dist', 'efir.bundle.js'), result.script);
  // Та же страница движка на GitHub Pages: запасной вариант, если data:-адрес в игре не отвечает.
  fs.writeFileSync(path.join(ROOT, 'docs', 'engine.html'), result.engine);
  fs.writeFileSync(path.join(ROOT, 'docs', 'engine.js'), engineScript(result.engine));
  const names = [...result.compiled.keys()].join(', ');
  console.log(`${path.relative(ROOT, OUT)}: ${result.vpk.length} байт, версия ${result.version}, станций ${result.stations}`);
  console.log(`файлы: ${MARKER}.txt, ${names}`);
}
