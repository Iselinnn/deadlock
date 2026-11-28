// Small pieces of Go's standard library that the modlock port leans on, so
// that names sort, quote and split here exactly as they do there.
//
// Written for this port after the documented behaviour of Go 1.27.3
// (https://github.com/golang/go, BSD-3-Clause, see LICENSE-go.txt): path.Ext,
// path.Clean, string comparison, utf8.DecodeRune and strconv.Quote.

/**
 * Go's path.Ext: the suffix of the last slash-separated element that starts
 * at its final dot, or '' when it has none.
 *
 * @param {string} name
 * @returns {string}
 */
export function pathExt(name) {
  for (let i = name.length - 1; i >= 0 && name[i] !== '/'; i--) {
    if (name[i] === '.') return name.slice(i);
  }
  return '';
}

/**
 * Go's path.Clean: the shortest equivalent slash-separated path, without
 * repeated slashes, '.' elements, or '..' elements that can be resolved.
 *
 * @param {string} name
 * @returns {string}
 */
export function pathClean(name) {
  const rooted = name.startsWith('/');
  const out = [];
  for (const part of name.split('/')) {
    if (part === '' || part === '.') continue;
    if (part !== '..') out.push(part);
    else if (out.length && out[out.length - 1] !== '..') out.pop();
    else if (!rooted) out.push('..');
  }
  if (rooted) return '/' + out.join('/');
  return out.join('/') || '.';
}

/**
 * Compares two strings as Go does, by their UTF-8 bytes.
 *
 * @param {string} a
 * @param {string} b
 * @returns {number} negative, zero or positive
 */
export function compareStrings(a, b) {
  return Buffer.compare(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

/**
 * Go's utf8.DecodeRune on bytes[at:end]: the code point and its length in
 * bytes, or [0xFFFD, 1] for a byte that starts no valid encoding (overlong
 * forms, surrogates and values above U+10FFFF are invalid).
 *
 * @param {ArrayLike<number>} bytes
 * @param {number} at
 * @param {number} end
 * @returns {[number, number]}
 */
export function decodeRune(bytes, at, end) {
  const b0 = bytes[at];
  if (b0 < 0x80) return [b0, 1];
  let size;
  let low = 0x80;
  let high = 0xbf;
  if (b0 >= 0xc2 && b0 <= 0xdf) {
    size = 2;
  } else if (b0 >= 0xe0 && b0 <= 0xef) {
    size = 3;
    if (b0 === 0xe0) low = 0xa0;
    if (b0 === 0xed) high = 0x9f;
  } else if (b0 >= 0xf0 && b0 <= 0xf4) {
    size = 4;
    if (b0 === 0xf0) low = 0x90;
    if (b0 === 0xf4) high = 0x8f;
  } else {
    return [0xfffd, 1];
  }
  if (end - at < size) return [0xfffd, 1];
  const b1 = bytes[at + 1];
  if (b1 < low || b1 > high) return [0xfffd, 1];
  if (size === 2) return [((b0 & 0x1f) << 6) | (b1 & 0x3f), 2];
  const b2 = bytes[at + 2];
  if (b2 < 0x80 || b2 > 0xbf) return [0xfffd, 1];
  if (size === 3) return [((b0 & 0x0f) << 12) | ((b1 & 0x3f) << 6) | (b2 & 0x3f), 3];
  const b3 = bytes[at + 3];
  if (b3 < 0x80 || b3 > 0xbf) return [0xfffd, 1];
  return [((b0 & 0x07) << 18) | ((b1 & 0x3f) << 12) | ((b2 & 0x3f) << 6) | (b3 & 0x3f), 4];
}

const SHORT_ESCAPES = new Map([
  [0x07, '\\a'], [0x08, '\\b'], [0x0c, '\\f'], [0x0a, '\\n'], [0x0d, '\\r'], [0x09, '\\t'], [0x0b, '\\v'],
  [0x22, '\\"'], [0x5c, '\\\\'],
]);

// Go prints a rune as it is when unicode.IsPrint holds: letters, marks,
// numbers, punctuation, symbols and the ASCII space. The classes below are
// those of this Node.js's Unicode version, which may differ from Go's for
// recently assigned characters.
const PRINTABLE = /^[\p{L}\p{M}\p{N}\p{P}\p{S} ]$/u;

/**
 * Go's strconv.Quote (the %q verb): the text in double quotes, with quotes,
 * backslashes, control characters, unprintable characters and invalid UTF-8
 * bytes escaped.
 *
 * @param {string | Uint8Array} text a string, or the raw bytes of one
 * @returns {string}
 */
export function quote(text) {
  const bytes = typeof text === 'string' ? Buffer.from(text, 'utf8') : text;
  let out = '"';
  for (let at = 0; at < bytes.length; ) {
    const [rune, size] = decodeRune(bytes, at, bytes.length);
    if (rune === 0xfffd && size === 1) {
      out += '\\x' + bytes[at].toString(16).padStart(2, '0');
    } else if (SHORT_ESCAPES.has(rune)) {
      out += SHORT_ESCAPES.get(rune);
    } else if (PRINTABLE.test(String.fromCodePoint(rune))) {
      out += String.fromCodePoint(rune);
    } else if (rune < 0x80) {
      out += '\\x' + rune.toString(16).padStart(2, '0');
    } else if (rune < 0x10000) {
      out += '\\u' + rune.toString(16).padStart(4, '0');
    } else {
      out += '\\U' + rune.toString(16).padStart(8, '0');
    }
    at += size;
  }
  return out + '"';
}
