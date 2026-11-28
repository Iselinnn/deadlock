// The XML tokenizer modlock reads layouts with: Go's encoding/xml Decoder in
// its default strict mode, ported so that the same input gives the same
// tokens, the same input offsets and the same errors on the same lines.
//
// Ported from Go 1.27.3, the version modlock builds with
// (https://github.com/golang/go, src/encoding/xml/xml.go, BSD-3-Clause, see
// LICENSE-go.txt), for the port of modlock (MIT, see LICENSE-modlock.txt),
// https://github.com/paralin/modlock, commit
// d09f6ddf5c25f5b759207952ab5453ea096b44b0.
//
// What the tokenizer does, as Go's does:
//   - reads bytes, not characters: offsets and columns count UTF-8 bytes;
//   - an element <a/> gives a start token, then an end token;
//   - text and attribute values have \r\n and \r rewritten to \n, and their
//     entities replaced: &lt; &gt; &amp; &apos; &quot;, numeric ones such as
//     &#160; and &#xA0;, and the names of the entity map (HTML's by default
//     here, as modlock sets it); any other entity is an error;
//   - a prefix declared with xmlns:p="url" is replaced by its URL in the names
//     of the element's subtree, an undeclared prefix is kept as the name's
//     space, and xmlns="url" gives unprefixed element names that space;
//   - an attribute repeated in one element is not an error;
//   - nothing checks that the document has one root, or any.
//
// Not ported: the non-strict mode, AutoClose, CharsetReader (an encoding other
// than UTF-8 in the XML declaration is an error, as in Go without one) and
// the unmarshalling half of the package.

import { decodeRune, quote } from './go-compat.mjs';
import { FIRST, HTML_ENTITY, SECOND } from './xml-tables.mjs';

const XML_URL = 'http://www.w3.org/XML/1998/namespace';

// The end of the input, kept in the decoder's error slot as Go keeps io.EOF.
const EOF = Symbol('EOF');

// Kinds of stack record: an open element, or a namespace binding to restore
// when the element above it closes.
const START = 0;
const NAMESPACE = 1;

const BUILT_IN = { __proto__: null, lt: '<', gt: '>', amp: '&', apos: "'", quot: '"' };

/** A syntax error, with the line the tokenizer was on when it met it. */
export class XmlSyntaxError extends Error {
  /**
   * @param {string} message what is wrong, without the line
   * @param {number} line the 1-based line
   */
  constructor(message, line) {
    super(`XML syntax error on line ${line}: ${message}`);
    this.name = 'XmlSyntaxError';
    this.msg = message;
    this.line = line;
  }
}

/**
 * @typedef {{ space: string, local: string }} XmlName
 * @typedef {{ type: 'start', name: XmlName, attrs: { name: XmlName, value: string }[] }
 *   | { type: 'end', name: XmlName }
 *   | { type: 'chardata', text: string }
 *   | { type: 'comment', data: Buffer }
 *   | { type: 'procinst', target: string, data: Buffer }
 *   | { type: 'directive', data: Buffer }} XmlToken
 */

/** Reads XML tokens from a buffer, one per call of token(). */
export class XmlDecoder {
  /**
   * @param {Uint8Array | string} source the document; a string is read as UTF-8
   * @param {{ entity?: Record<string, string> }} [options] entity maps entity
   *   names beyond the five XML defines to their text; HTML's by default.
   */
  constructor(source, { entity = HTML_ENTITY } = {}) {
    this.source = typeof source === 'string' ? Buffer.from(source, 'utf8') : source;
    this.entity = entity;
    /** where the next unread byte of source is */
    this.at = 0;
    /** a byte given back by ungetc, or -1 */
    this.nextByte = -1;
    this.line = 1;
    /** how many bytes the tokens returned so far span */
    this.offset = 0;
    /** null, EOF or the Error every later read returns @type {null | typeof EOF | Error} */
    this.err = null;
    /** set after a self-closing element, whose end token comes next */
    this.needClose = false;
    /** @type {XmlName | null} */
    this.toClose = null;
    /** @type {{ kind: number, name: XmlName, ok?: boolean }[]} */
    this.stack = [];
    /** @type {Map<string, string>} the namespace URL of each prefix in scope */
    this.ns = new Map();
    /** @type {number[]} the bytes of the token being read */
    this.buf = [];
  }

  /**
   * The byte offset of the end of the token returned last, which is where the
   * next one starts (Go's Decoder.InputOffset).
   *
   * @returns {number}
   */
  inputOffset() {
    return this.offset;
  }

  /**
   * Returns the next token, or null at the end of the input. Start and end
   * tokens are matched and nested: an end tag that closes another element, or
   * an input that ends inside an element, is an error. Throws the error a
   * malformed document gives, an XmlSyntaxError in most cases.
   *
   * @returns {XmlToken | null}
   */
  token() {
    const t = this.rawToken();
    if (t === null) {
      if (this.err !== EOF) throw this.err;
      if (this.stack.length !== 0) throw this.syntaxError('unexpected EOF');
      return null;
    }
    if (t.type === 'start') {
      // The translations an element's attributes declare apply to its own
      // name and to its other attributes, so record them first.
      for (const a of t.attrs) {
        if (a.name.space === 'xmlns') {
          this.pushNamespace(a.name.local);
          this.ns.set(a.name.local, a.value);
        }
        if (a.name.space === '' && a.name.local === 'xmlns') {
          // The default space of unprefixed names.
          this.pushNamespace('');
          this.ns.set('', a.value);
        }
      }
      this.stack.push({ kind: START, name: { ...t.name } });
      this.translate(t.name, true);
      for (const a of t.attrs) this.translate(a.name, false);
    } else if (t.type === 'end') {
      if (!this.popElement(t)) throw this.err;
    }
    return t;
  }

  /** Records that the binding of a prefix is about to change, with its old value. */
  pushNamespace(prefix) {
    const ok = this.ns.has(prefix);
    this.stack.push({ kind: NAMESPACE, name: { space: ok ? this.ns.get(prefix) : '', local: prefix }, ok });
  }

  /**
   * Replaces a name's prefix by the namespace bound to it. The default space
   * applies to element names only.
   */
  translate(n, isElementName) {
    if (n.space === 'xmlns') return;
    if (n.space === '' && !isElementName) return;
    if (n.space === 'xml') n.space = XML_URL;
    else if (n.space === '' && n.local === 'xmlns') return;
    if (this.ns.has(n.space)) n.space = this.ns.get(n.space);
  }

  /** Returns a syntax error at the current line. */
  syntaxError(message) {
    return new XmlSyntaxError(message, this.line);
  }

  /**
   * Closes the element on top of the stack, whose name must be the end tag's,
   * and restores the namespace bindings recorded beneath it.
   */
  popElement(t) {
    const s = this.stack.pop();
    const name = t.name;
    if (!s || s.kind !== START) {
      this.err = this.syntaxError(`unexpected end element </${name.local}>`);
      return false;
    }
    if (s.name.local !== name.local) {
      this.err = this.syntaxError(`element <${s.name.local}> closed by </${name.local}>`);
      return false;
    }
    if (s.name.space !== name.space) {
      const space = name.space === '' ? '""' : name.space;
      this.err = this.syntaxError(
        `element <${s.name.local}> in space ${s.name.space} closed by </${name.local}> in space ${space}`,
      );
      return false;
    }
    this.translate(t.name, true);
    while (this.stack.length !== 0 && this.stack[this.stack.length - 1].kind !== START) {
      const record = this.stack.pop();
      if (record.ok) this.ns.set(record.name.local, record.name.space);
      else this.ns.delete(record.name.local);
    }
    return true;
  }

  /**
   * Reads the next token without matching tags or translating prefixes.
   * Returns null with the reason left in this.err.
   */
  rawToken() {
    if (this.err !== null) return null;
    if (this.needClose) {
      // The last element was self-closing and only its start was returned.
      this.needClose = false;
      return { type: 'end', name: this.toClose };
    }

    let b = this.getc();
    if (b < 0) return null;
    if (b !== 0x3c) {
      // Text.
      this.ungetc(b);
      const data = this.text(-1, false);
      if (data === null) return null;
      return { type: 'chardata', text: data.toString('utf8') };
    }

    if ((b = this.mustgetc()) < 0) return null;
    switch (b) {
      case 0x2f: {
        // </: an end tag.
        const name = this.nsname();
        if (name === null) return this.fail('expected element name after </');
        this.space();
        if ((b = this.mustgetc()) < 0) return null;
        if (b !== 0x3e) return this.setError(`invalid characters between </${name.local} and >`);
        return { type: 'end', name };
      }

      case 0x3f: {
        // <?: a processing instruction.
        const target = this.name();
        if (target === null) return this.fail('expected target name after <?');
        this.space();
        this.buf = [];
        for (let b0 = 0; ; b0 = b) {
          if ((b = this.mustgetc()) < 0) return null;
          this.buf.push(b);
          if (b0 === 0x3f && b === 0x3e) break;
        }
        const data = Buffer.from(this.buf.slice(0, -2));
        if (target === 'xml') {
          // Go reads the declaration's pseudo-attributes from a string of its
          // bytes, which the Latin-1 reading here stands for byte by byte.
          const content = data.toString('latin1');
          const version = procInst('version', content);
          if (version !== '' && version !== '1.0') {
            this.err = new Error(
              `xml: unsupported version ${quote(Buffer.from(version, 'latin1'))}; only version 1.0 is supported`,
            );
            return null;
          }
          const encoding = procInst('encoding', content);
          if (encoding !== '' && !equalFold(encoding, 'utf-8')) {
            this.err = new Error(
              `xml: encoding ${quote(Buffer.from(encoding, 'latin1'))} declared but Decoder.CharsetReader is nil`,
            );
            return null;
          }
        }
        return { type: 'procinst', target, data };
      }

      case 0x21: {
        // <!: a comment, a CDATA section or a directive.
        if ((b = this.mustgetc()) < 0) return null;
        if (b === 0x2d) {
          // <!-: probably <!-- for a comment.
          if ((b = this.mustgetc()) < 0) return null;
          if (b !== 0x2d) return this.setError('invalid sequence <!- not part of <!--');
          this.buf = [];
          for (let b0 = 0, b1 = 0; ; b0 = b1, b1 = b) {
            if ((b = this.mustgetc()) < 0) return null;
            this.buf.push(b);
            if (b0 === 0x2d && b1 === 0x2d) {
              if (b !== 0x3e) return this.setError('invalid sequence "--" not allowed in comments');
              break;
            }
          }
          return { type: 'comment', data: Buffer.from(this.buf.slice(0, -3)) };
        }
        if (b === 0x5b) {
          // <![: probably <![CDATA[.
          for (const expected of Buffer.from('CDATA[')) {
            if ((b = this.mustgetc()) < 0) return null;
            if (b !== expected) return this.setError('invalid <![ sequence');
          }
          const data = this.text(-1, true);
          if (data === null) return null;
          return { type: 'chardata', text: data.toString('utf8') };
        }
        return this.directive(b);
      }
    }

    // An open element such as <a href="foo">.
    this.ungetc(b);
    const name = this.nsname();
    if (name === null) return this.fail('expected element name after <');
    const attrs = [];
    let empty = false;
    for (;;) {
      this.space();
      if ((b = this.mustgetc()) < 0) return null;
      if (b === 0x2f) {
        empty = true;
        if ((b = this.mustgetc()) < 0) return null;
        if (b !== 0x3e) return this.setError('expected /> in element');
        break;
      }
      if (b === 0x3e) break;
      this.ungetc(b);

      const attrName = this.nsname();
      if (attrName === null) return this.fail('expected attribute name in element');
      this.space();
      if ((b = this.mustgetc()) < 0) return null;
      if (b !== 0x3d) return this.setError('attribute name without = in element');
      this.space();
      const data = this.attrval();
      if (data === null) return null;
      attrs.push({ name: attrName, value: data.toString('utf8') });
    }
    if (empty) {
      this.needClose = true;
      this.toClose = { ...name };
    }
    return { type: 'start', name, attrs };
  }

  /**
   * Reads a directive such as <!DOCTYPE ...> after its first byte. Quoted
   * angle brackets do not nest, and a comment inside becomes a space.
   */
  directive(first) {
    this.buf = [first];
    let inquote = 0;
    let depth = 0;
    for (;;) {
      let b = this.mustgetc();
      if (b < 0) return null;
      if (inquote === 0 && b === 0x3e && depth === 0) break;
      for (let again = true; again; ) {
        again = false;
        this.buf.push(b);
        if (b === inquote) {
          inquote = 0;
        } else if (inquote !== 0) {
          // In quotes: nothing special.
        } else if (b === 0x27 || b === 0x22) {
          inquote = b;
        } else if (b === 0x3e) {
          depth--;
        } else if (b === 0x3c) {
          // Look for <!-- to begin a comment.
          const opening = [0x21, 0x2d, 0x2d];
          let matched = 0;
          while (matched < 3) {
            if ((b = this.mustgetc()) < 0) return null;
            if (b !== opening[matched]) break;
            matched++;
          }
          if (matched < 3) {
            // No comment: keep what matched and handle this byte in turn.
            this.buf.push(...opening.slice(0, matched));
            depth++;
            again = true;
            continue;
          }

          // Drop the < written above, skip to the comment's end, and leave a
          // space for it.
          this.buf.pop();
          for (let b0 = 0, b1 = 0; ; b0 = b1, b1 = b) {
            if ((b = this.mustgetc()) < 0) return null;
            if (b0 === 0x2d && b1 === 0x2d && b === 0x3e) break;
          }
          this.buf.push(0x20);
        }
      }
    }
    return { type: 'directive', data: Buffer.from(this.buf) };
  }

  /** Records a syntax error unless a read already left one, and returns null. */
  fail(message) {
    if (this.err === null) this.err = this.syntaxError(message);
    return null;
  }

  /** Records a syntax error and returns null. */
  setError(message) {
    this.err = this.syntaxError(message);
    return null;
  }

  /** Reads a quoted attribute value. */
  attrval() {
    const b = this.mustgetc();
    if (b < 0) return null;
    if (b === 0x22 || b === 0x27) return this.text(b, false);
    return this.setError('unquoted or missing attribute value in element');
  }

  /** Skips spaces, tabs and line ends. */
  space() {
    for (;;) {
      const b = this.getc();
      if (b < 0) return;
      if (b !== 0x20 && b !== 0x0d && b !== 0x0a && b !== 0x09) {
        this.ungetc(b);
        return;
      }
    }
  }

  /** Reads one byte, counting lines; returns -1 and leaves the reason in this.err when there is none. */
  getc() {
    if (this.err !== null) return -1;
    let b;
    if (this.nextByte >= 0) {
      b = this.nextByte;
      this.nextByte = -1;
    } else {
      if (this.at >= this.source.length) {
        this.err = EOF;
        return -1;
      }
      b = this.source[this.at++];
    }
    if (b === 0x0a) this.line++;
    this.offset++;
    return b;
  }

  /** Reads one byte that has to be there: the end of the input is a syntax error. */
  mustgetc() {
    const b = this.getc();
    if (b < 0 && this.err === EOF) this.err = this.syntaxError('unexpected EOF');
    return b;
  }

  /** Gives one byte back to be read again. */
  ungetc(b) {
    if (b === 0x0a) this.line--;
    this.nextByte = b;
    this.offset--;
  }

  /**
   * Reads character data: up to the closing quote when quote is one, up to
   * ]]> inside a CDATA section, and up to the next < otherwise. Returns null
   * with the reason in this.err on failure.
   */
  text(quote, cdata) {
    let b0 = 0;
    let b1 = 0;
    let trunc = 0;
    const buf = (this.buf = []);
    for (;;) {
      let b = this.getc();
      if (b < 0) {
        if (cdata) {
          if (this.err === EOF) this.err = this.syntaxError('unexpected EOF in CDATA section');
          return null;
        }
        break;
      }

      // A CDATA section ends with ]]>, which ordinary text may not hold but a
      // quoted string may.
      if (quote < 0 && b0 === 0x5d && b1 === 0x5d && b === 0x3e) {
        if (cdata) {
          trunc = 2;
          break;
        }
        return this.setError('unescaped ]]> not in CDATA section');
      }

      // Text stops at a <.
      if (b === 0x3c && !cdata) {
        if (quote >= 0) return this.setError('unescaped < inside quoted string');
        this.ungetc(0x3c);
        break;
      }
      if (quote >= 0 && b === quote) break;
      if (b === 0x26 && !cdata) {
        // Read an entity up to its semicolon.
        const before = buf.length;
        buf.push(0x26);
        let text = null;
        if ((b = this.mustgetc()) < 0) return null;
        if (b === 0x23) {
          buf.push(b);
          if ((b = this.mustgetc()) < 0) return null;
          let base = 10;
          if (b === 0x78) {
            base = 16;
            buf.push(b);
            if ((b = this.mustgetc()) < 0) return null;
          }
          const start = buf.length;
          while (
            (b >= 0x30 && b <= 0x39) ||
            (base === 16 && b >= 0x61 && b <= 0x66) ||
            (base === 16 && b >= 0x41 && b <= 0x46)
          ) {
            buf.push(b);
            if ((b = this.mustgetc()) < 0) return null;
          }
          if (b !== 0x3b) {
            this.ungetc(b);
          } else {
            const rune = codePoint(Buffer.from(buf.slice(start)).toString('latin1'), base);
            buf.push(0x3b);
            // A number without digits, or past the last code point, is no
            // character; a surrogate becomes U+FFFD.
            if (rune >= 0) text = rune >= 0xd800 && rune <= 0xdfff ? '�' : String.fromCodePoint(rune);
          }
        } else {
          this.ungetc(b);
          if (!this.readName() && this.err !== null) return null;
          if ((b = this.mustgetc()) < 0) return null;
          if (b !== 0x3b) {
            this.ungetc(b);
          } else {
            const name = buf.slice(before + 1);
            buf.push(0x3b);
            if (isName(name)) {
              const key = Buffer.from(name).toString('utf8');
              if (key in BUILT_IN) text = BUILT_IN[key];
              else if (this.entity && Object.hasOwn(this.entity, key)) text = String(this.entity[key]);
            }
          }
        }

        if (text !== null) {
          buf.length = before;
          buf.push(...Buffer.from(text, 'utf8'));
          b0 = 0;
          b1 = 0;
          continue;
        }
        let entity = Buffer.from(buf.slice(before)).toString('utf8');
        if (buf[buf.length - 1] !== 0x3b) entity += ' (no semicolon)';
        return this.setError(`invalid character entity ${entity}`);
      }

      // An unescaped \r or \r\n becomes \n.
      if (b === 0x0d) buf.push(0x0a);
      else if (!(b1 === 0x0d && b === 0x0a)) buf.push(b);
      b0 = b1;
      b1 = b;
    }
    const data = Buffer.from(buf.slice(0, buf.length - trunc));

    // Each character has to be valid UTF-8 and one XML allows.
    for (let at = 0; at < data.length; ) {
      const [rune, size] = decodeRune(data, at, data.length);
      if (rune === 0xfffd && size === 1) return this.setError('invalid UTF-8');
      at += size;
      if (!isInCharacterRange(rune)) {
        return this.setError(`illegal character code U+${rune.toString(16).toUpperCase().padStart(4, '0')}`);
      }
    }
    return data;
  }

  /**
   * Reads a name that may have a prefix before one colon. Returns null without
   * an error for a missing name or one with several colons, so that the caller
   * says what it expected.
   */
  nsname() {
    const s = this.name();
    if (s === null) return null;
    const colon = s.indexOf(':');
    if (colon !== s.lastIndexOf(':')) return null;
    if (colon <= 0 || colon === s.length - 1) return { space: '', local: s };
    return { space: s.slice(0, colon), local: s.slice(colon + 1) };
  }

  /** Reads a name. Returns null, without an error when no name starts here. */
  name() {
    this.buf = [];
    if (!this.readName()) return null;
    if (!isName(this.buf)) {
      return this.setError(`invalid XML name: ${Buffer.from(this.buf).toString('utf8')}`);
    }
    return Buffer.from(this.buf).toString('utf8');
  }

  /**
   * Appends a name's bytes to the token buffer, up to the first ASCII byte no
   * name holds; the caller checks the bytes beyond ASCII. Reports whether a
   * name was read: the end of the input inside a name is an error.
   */
  readName() {
    let b = this.mustgetc();
    if (b < 0) return false;
    if (b < 0x80 && !isNameByte(b)) {
      this.ungetc(b);
      return false;
    }
    this.buf.push(b);
    for (;;) {
      if ((b = this.mustgetc()) < 0) return false;
      if (b < 0x80 && !isNameByte(b)) {
        this.ungetc(b);
        break;
      }
      this.buf.push(b);
    }
    return true;
  }
}

/**
 * Reads the digits of a numeric entity as a code point. Returns -1 for no
 * digits and for a number above U+10FFFF, however long.
 */
function codePoint(digits, base) {
  const significant = digits.replace(/^0+/, '');
  if (digits === '' || significant.length > 8) return -1;
  const value = significant === '' ? 0 : parseInt(significant, base);
  return value <= 0x10ffff ? value : -1;
}

/** Reports whether a code point is one XML text may hold (the Char production). */
function isInCharacterRange(r) {
  return (
    r === 0x09 ||
    r === 0x0a ||
    r === 0x0d ||
    (r >= 0x20 && r <= 0xd7ff) ||
    (r >= 0xe000 && r <= 0xfffd) ||
    (r >= 0x10000 && r <= 0x10ffff)
  );
}

function isNameByte(c) {
  return (
    (c >= 0x41 && c <= 0x5a) ||
    (c >= 0x61 && c <= 0x7a) ||
    (c >= 0x30 && c <= 0x39) ||
    c === 0x5f ||
    c === 0x3a ||
    c === 0x2e ||
    c === 0x2d
  );
}

/** Reports whether bytes spell an XML name: a first character, then name characters. */
function isName(bytes) {
  if (bytes.length === 0) return false;
  for (let at = 0; at < bytes.length; ) {
    const [rune, size] = decodeRune(bytes, at, bytes.length);
    if (rune === 0xfffd && size === 1) return false;
    if (!inTable(FIRST, rune) && (at === 0 || !inTable(SECOND, rune))) return false;
    at += size;
  }
  return true;
}

/** Reports whether a code point is in a sorted table of [low, high, stride] ranges. */
function inTable(table, rune) {
  for (const [low, high, stride] of table) {
    if (rune < low) return false;
    if (rune <= high) return (rune - low) % stride === 0;
  }
  return false;
}

/** Reports whether two ASCII strings are equal without regard to case. */
function equalFold(a, b) {
  return a.length === b.length && a.toLowerCase() === b.toLowerCase();
}

/**
 * Finds the value of param="..." or param='...' in the text of an XML
 * declaration, or '' when it has none (Go's procInst, quirks included).
 */
function procInst(param, s) {
  param += '=';
  let i = 0;
  let sep = '';
  while (i < s.length) {
    const sub = s.slice(i);
    const k = sub.indexOf(param);
    if (k < 0 || param.length + k >= sub.length) return '';
    i += param.length + k + 1;
    const c = sub[param.length + k];
    if (c === "'" || c === '"') {
      sep = c;
      break;
    }
  }
  if (sep === '') return '';
  const j = s.indexOf(sep, i);
  if (j < 0) return '';
  return s.slice(i, j);
}
