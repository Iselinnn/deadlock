// A compiler for Panorama sources: layouts (.xml), scripts (.js) and style
// sheets (.css) become the compiled resources the game loads (.vxml_c,
// .vjs_c, .vcss_c), without Valve's resource compiler.
//
// Ported from modlock (MIT, see LICENSE-modlock.txt),
// https://github.com/paralin/modlock, commit
// d09f6ddf5c25f5b759207952ab5453ea096b44b0: source2/panorama/compile.go,
// layout.go, style.go, image.go and tree.go. The output is meant to be modlock's
// byte for byte. Not ported: decompile.go and DecompileStyle, which turn
// compiled resources back into XML and CSS.
//
// What each resource holds:
//   layout  RED2 (edit record), DATA (u32 CRC-32 of the source, u16 0),
//           LaCo (the layout tree, KeyValues3)
//   script  RED2, DATA (the source as it is)
//   style   RED2, DATA (u32 CRC-32 of the source, u16 image count, one entry
//           per image: name, NUL, u16 width, u16 height, u32 CRC-32 of the
//           image's source; then the minified sheet), SrMa (the source map,
//           KeyValues3)
//
// What a layout keeps, which is what modlock keeps:
//   - <root>, <styles>, <scripts>, <snippets>, <snippet name>, <include src>
//     and <script> become their own node types; attributes they do not use
//     are dropped. Every other element is a panel with all its attributes, in
//     source order.
//   - Text is kept inside <script> only. The text between the tags of any
//     other element, <Label>hello</Label> included, is dropped: write
//     <Label text="hello" />.
//   - src="s2r://x" keeps x as written. src="file://{resources}/x.css" names
//     the compiled panorama/x.vcss (.xml, .js, .svg likewise; .png gives
//     x_png.vtex), except a .webm, which stays a file. No _c is added.
//   - Each node records the line and the column of its element's name, both
//     1-based, the column counted in bytes.

import zlib from 'node:zlib';
import { compareStrings, pathExt, quote } from './go-compat.mjs';
import { decodeKV3, encodeKV3 } from './kv3.mjs';
import { findBlock, readResource, writeResource } from './resource.mjs';
import { XmlDecoder } from './xml.mjs';

/**
 * @typedef {object} CompileOptions
 * @property {string} addon the addon's name, as in citadel_addons/<addon>
 * @property {string} path the source's path inside the addon, such as
 *   panorama/layout/hud.xml
 */

/**
 * @callback ReadResource
 * @param {string} path a compiled resource's path, such as
 *   panorama/images/x_png.vtex_c
 * @returns {Uint8Array | null | undefined} its bytes, or nothing when there
 *   is no such resource
 */

// ------------------------------------------------------------------ names

/**
 * Returns the name the game gives the resource a Panorama source compiles
 * to, without the _c every compiled file ends with: x.xml gives x.vxml, x.js
 * x.vjs, x.css x.vcss, x.svg x.vsvg, and x.png (.jpg, .jpeg, .tga, .psd)
 * x_png.vtex. Any other name is returned as it is. This is the name a
 * reference inside a layout or a sheet holds; see compiledPath for the file's.
 *
 * @param {string} name
 * @returns {string}
 */
export function compiledName(name) {
  const extension = pathExt(name);
  const base = name.slice(0, name.length - extension.length);
  const lower = extension.replace(/[A-Z]/g, (letter) => letter.toLowerCase());
  switch (lower) {
    case '.xml':
    case '.js':
    case '.css':
    case '.svg':
      return `${base}.v${lower.slice(1)}`;
    case '.png':
    case '.jpg':
    case '.jpeg':
    case '.tga':
    case '.psd':
      return `${base}_${lower.slice(1)}.vtex`;
    default:
      return name;
  }
}

/**
 * Returns the path of the file the game loads for a source this compiler
 * builds, such as panorama/layout/hud.vxml_c for panorama/layout/hud.xml, or
 * null for any other file (modlock's Compiled). Only the lowercase extensions
 * .xml, .js and .css count.
 *
 * @param {string} source
 * @returns {string | null}
 */
export function compiledPath(source) {
  const extension = pathExt(source);
  if (extension !== '.xml' && extension !== '.js' && extension !== '.css') return null;
  return `${compiledName(source)}_c`;
}

// ---------------------------------------------------------------- compile

/**
 * Compiles one source by its path's ending: .xml as a layout, .js as a script
 * and .css as a style sheet (modlock's Compile). Throws for any other path.
 *
 * @param {Uint8Array | string} source a string is compiled as UTF-8
 * @param {CompileOptions & { readImage?: ReadResource }} options
 * @returns {Buffer}
 */
export function compile(source, options) {
  const { path } = named(options);
  if (path.endsWith('.xml')) return compileLayout(source, options);
  if (path.endsWith('.js')) return compileScript(source, options);
  if (path.endsWith('.css')) return compileStyle(source, options);
  throw new Error(`${path} is not a Panorama layout, script or style sheet`);
}

/**
 * Compiles a script to its .vjs_c resource, which stores the text as it is.
 *
 * @param {Uint8Array | string} jsSource a string is stored as UTF-8
 * @param {CompileOptions} options
 * @returns {Buffer}
 */
export function compileScript(jsSource, options) {
  const { addon, path } = named(options);
  const source = bytesOf(jsSource);
  const red2 = editInfo(
    [
      dependency(addon, path, zlib.crc32(source), true),
      dependency(addon, `${trimSuffix(path, '.js')}.vjs`, 0, false),
    ],
    'CompileJavaScript',
    'JavaScript Compiler Version',
    4,
  );
  return writeResource(4, [
    { tag: 'RED2', data: red2 },
    { tag: 'DATA', data: source },
  ]);
}

/**
 * Compiles a layout to its .vxml_c resource, which stores the parsed layout
 * tree. Throws "<path>: <what is wrong>" for a layout that is not well-formed
 * XML with one root element; an XML error names its line. The header comment
 * of this file says what a layout keeps.
 *
 * @param {Uint8Array | string} xmlSource a string is compiled as UTF-8
 * @param {CompileOptions} options
 * @returns {Buffer}
 */
export function compileLayout(xmlSource, options) {
  const { addon, path } = named(options);
  const source = bytesOf(xmlSource);

  // Parse the tree first, so a malformed layout names its error.
  let root;
  try {
    root = parseLayout(source);
  } catch (error) {
    throw new Error(`${path}: ${error.message}`, { cause: error });
  }
  const tree = encodeKV3({ m_AST: { m_pRoot: root } });

  // Record the source's checksum in the edit record and the data block.
  const crc = zlib.crc32(source);
  const red2 = editInfo(
    [dependency(addon, `${trimSuffix(path, '.xml')}.vxml`, 0, false), dependency(addon, path, crc, true)],
    'CompilePanorama',
    'Panorama Layout Compiler Version',
    14,
  );
  const data = Buffer.alloc(6);
  data.writeUInt32LE(crc, 0);
  return writeResource(3, [
    { tag: 'RED2', data: red2 },
    { tag: 'DATA', data },
    { tag: 'LaCo', data: tree },
  ]);
}

/**
 * Compiles a style sheet to its .vcss_c resource: the minified text with each
 * url() rewritten to the compiled resource the game loads, a table of the
 * images it names, and a source map from the text back to the sheet's lines.
 * Throws "<path>: line N: <what is wrong>" for a sheet the minifier cannot
 * read (see minifyStyle).
 *
 * readImage returns a compiled image by its path, from the mod's files or the
 * game's, so that the sheet records the image's size and checksum; an image
 * it does not return, or whose resource cannot be read, gets no entry, which
 * the game accepts. Without readImage the table is empty. Different from
 * modlock: what readImage throws is not caught.
 *
 * @param {Uint8Array | string} cssSource a string is compiled as UTF-8
 * @param {CompileOptions & { readImage?: ReadResource }} options
 * @returns {Buffer}
 */
export function compileStyle(cssSource, options) {
  const { addon, path } = named(options);
  const source = bytesOf(cssSource);

  // Minify the sheet, collecting the images it names.
  let sheet;
  try {
    sheet = minify(source.toString('latin1'));
  } catch (error) {
    throw new Error(`${path}: ${error.message}`, { cause: error });
  }

  // The data block holds the source's checksum, then an entry for each image
  // the sheet names that can be read, then the text.
  const table = [];
  let count = 0;
  for (const name of sheet.images) {
    const entry = findImage(options.readImage, utf8(name));
    if (!entry) continue;
    const sizes = Buffer.alloc(9);
    sizes.writeUInt16LE(entry.width, 1);
    sizes.writeUInt16LE(entry.height, 3);
    sizes.writeUInt32LE(entry.crc, 5);
    table.push(Buffer.from(name, 'latin1'), sizes);
    count++;
  }
  const crc = zlib.crc32(source);
  const head = Buffer.alloc(6);
  head.writeUInt32LE(crc, 0);
  head.writeUInt16LE(count & 0xffff, 4);
  const data = Buffer.concat([head, ...table, Buffer.from(sheet.text, 'latin1')]);

  // The source map holds, for each selector and declaration, its offset in
  // the text and its line and column in the source.
  const sourceMap = encodeKV3({ DBITSLC: sheet.spans.length ? sheet.spans : null });

  // The edit record names the sheet's source and compiled resource.
  const red2 = editInfo(
    [dependency(addon, path, crc, true), dependency(addon, `${trimSuffix(path, '.css')}.vcss`, 0, false)],
    'CompilePanorama',
    'Panorama Style Compiler Version',
    11,
  );
  return writeResource(3, [
    { tag: 'RED2', data: red2 },
    { tag: 'DATA', data },
    { tag: 'SrMa', data: sourceMap },
  ]);
}

/** Checks that the options name the addon and the source, and returns them. */
function named(options) {
  if (typeof options?.addon !== 'string' || typeof options?.path !== 'string') {
    throw new TypeError('The compiler needs the addon name and the source path: { addon, path }');
  }
  return options;
}

/** Returns one input file of a resource's edit record. */
function dependency(addon, path, crc, exists) {
  return {
    m_RelativeFilename: path,
    m_SearchPath: `citadel_addons/${addon}`,
    m_nFileCRC: crc,
    m_bOptional: !exists,
    m_bFileExists: exists,
    m_bIsGameFile: false,
  };
}

/**
 * Encodes the RED2 block recording what a compiled resource was built from,
 * by which compiler.
 */
function editInfo(inputs, compiler, name, version) {
  const special = (text, fingerprint) => ({
    m_String: text,
    m_CompilerIdentifier: compiler,
    m_nFingerprint: fingerprint,
    m_nUserData: 0,
  });
  return encodeKV3({
    m_InputDependencies: inputs,
    m_AdditionalInputDependencies: [],
    m_ArgumentDependencies: [
      {
        m_ParameterName: '___OverrideInputData___',
        m_ParameterType: 'BinaryBlobArg',
        m_nFingerprint: 0,
        m_nFingerprintDefault: 0,
      },
    ],
    m_SpecialDependencies: [special(name, version), special('Panorama Preprocessor Presence/Version', 0)],
    m_SpecialInputDependencies: [],
    m_AdditionalRelatedFiles: [],
    m_ChildResourceList: [],
    m_WeakReferenceList: [],
    m_SearchableUserData: { IsChildResource: 0 },
    m_SubassetReferences: null,
    m_SubassetDefinitions: null,
  });
}

// ----------------------------------------------------------------- layout

// An attribute value that names a resource.
const REFERENCE = /^(s2r|file):\/\//;

// A file in the layout's own resources: everything up to the last dot, then
// the extension. Go's "." stops at a line feed only, hence [^\n].
const RESOURCES = /^file:\/\/\{resources\}\/([^\n]*)\.(\w+)$/;

/**
 * Parses a layout into the tree its .vxml_c stores: the value of
 * m_AST.m_pRoot in the LaCo block, as plain objects. Comments, declarations
 * and text outside inline scripts are ignored, and HTML entities such as
 * &nbsp; are accepted. Throws for XML that is not well formed and for a
 * layout without exactly one root element.
 *
 * A node is { eType, name?, child? | vecChildren?, sourceLineColumn }: one
 * child is stored as child and several as vecChildren. A panel's attributes
 * come before its child elements, each as
 * { eType: 'PANEL_ATTRIBUTE', name, child: value }.
 *
 * @param {Uint8Array | string} xmlSource a string is parsed as UTF-8
 * @returns {object}
 */
export function parseLayout(xmlSource) {
  // Read the XML, tracking each token's position.
  const source = bytesOf(xmlSource);
  const decoder = new XmlDecoder(source);
  const at = position(source);

  // Read elements, keeping the stack of open ones under a holder for the
  // root.
  const holder = { name: '', attributes: [], children: [], text: '', line: 0, column: 0 };
  const stack = [holder];
  for (;;) {
    const offset = decoder.inputOffset();
    const token = decoder.token();
    if (token === null) break;
    const top = stack[stack.length - 1];
    if (token.type === 'start') {
      // The name follows the opening bracket.
      const [line, column] = at(offset + 1);
      const attributes = token.attrs.map((attribute) => ({ name: qualified(attribute.name), value: attribute.value }));
      const child = { name: qualified(token.name), attributes, children: [], text: '', line, column };
      top.children.push(child);
      stack.push(child);
    } else if (token.type === 'end') {
      stack.pop();
    } else if (token.type === 'chardata' && top.name === 'script') {
      top.text += token.text;
    }
  }
  if (stack.length !== 1) throw new Error(`<${stack[stack.length - 1].name}> is not closed`);
  if (holder.children.length !== 1) throw new Error('A layout has exactly one root element');
  return node(holder.children[0]);
}

/** Returns a name with its namespace when it has one: its URL if declared, else its prefix. */
function qualified(name) {
  return name.space === '' ? name.local : `${name.space}:${name.local}`;
}

/**
 * Returns a function that gives the 1-based line and column of increasing
 * byte offsets in source.
 */
function position(source) {
  let line = 1;
  let lineStart = 0;
  let counted = 0;
  return (offset) => {
    offset = Math.min(offset, source.length);
    for (; counted < offset; counted++) {
      if (source[counted] === 0x0a) {
        line++;
        lineStart = counted + 1;
      }
    }
    return [line, offset - lineStart + 1];
  };
}

/**
 * Converts an element to its layout tree node. A node holds one child as
 * child and several as vecChildren.
 */
function node(element) {
  // Convert the child elements, then name the node by its element.
  const children = element.children.map(node);
  const at = [element.line, element.column];
  switch (element.name) {
    case 'root':
      return withChildren({ eType: 'ROOT' }, children, []);
    case 'styles':
    case 'scripts':
    case 'snippets':
      return withChildren({ eType: element.name.toUpperCase() }, children, at);
    case 'snippet':
      return withChildren({ eType: 'SNIPPET', name: attribute(element, 'name') }, children, at);
    case 'include':
      return { eType: 'INCLUDE', child: reference(attribute(element, 'src')), sourceLineColumn: at };
    case 'script':
      return { eType: 'SCRIPT_BODY', name: element.text, sourceLineColumn: at };
  }

  // A panel holds its attributes before its children. An empty value has no
  // name.
  const attributes = element.attributes.map(({ name, value }) => {
    let child = { eType: 'PANEL_ATTRIBUTE_VALUE' };
    if (REFERENCE.test(value)) child = reference(value);
    else if (value !== '') child.name = value;
    return { eType: 'PANEL_ATTRIBUTE', name, child };
  });
  return withChildren({ eType: 'PANEL', name: element.name }, [...attributes, ...children], at);
}

/** Returns the value of an element's first attribute of the given name, or ''. */
function attribute(element, name) {
  return element.attributes.find((item) => item.name === name)?.value ?? '';
}

/** Appends a node's children and source position to its fields. */
function withChildren(fields, children, at) {
  if (children.length === 1) fields.child = children[0];
  else if (children.length > 1) fields.vecChildren = children;
  fields.sourceLineColumn = at;
  return fields;
}

/**
 * Converts an include or attribute path to its compiled reference. A file
 * under {resources} is compiled with the layout, so it is named by its
 * compiled resource; a video plays from its own file.
 */
function reference(value) {
  if (value.startsWith('s2r://')) return { eType: 'REFERENCE_COMPILED', name: value.slice(6) };
  const match = RESOURCES.exec(value);
  if (match && match[2] !== 'webm') {
    return { eType: 'REFERENCE_COMPILED', name: compiledName(`panorama/${match[1]}.${match[2]}`) };
  }
  return { eType: 'REFERENCE_PASSTHROUGH', name: trimPrefix(value, 'file://') };
}

// ------------------------------------------------------------------ style

/**
 * Minifies a style sheet as compileStyle stores it: comments and the
 * whitespace between rules and declarations are removed, other whitespace
 * outside strings collapses to one space, the spaces around the commas of a
 * selector list go, and each url() is rewritten to the compiled resource. A
 * rule or declaration keeps its text otherwise.
 *
 * url() accepts s2r:// and panel:// as written, file://{images}/x.png (which
 * becomes s2r://panorama/images/x_png.vtex) and file://{resources}/x; any
 * other target, a relative one included, is an error. Errors read
 * "line N: <what is wrong>".
 *
 * @param {Uint8Array | string} cssSource a string is read as UTF-8
 * @returns {{ text: Buffer, images: string[], spans: [number, number, number][] }}
 *   text is the minified sheet; images are the .vtex and .vsvg resources its
 *   url()s name, without s2r://, in order of first use; spans give, for each
 *   selector and declaration, its byte offset in text and its 1-based line
 *   and 0-based byte column in the source.
 */
export function minifyStyle(cssSource) {
  const sheet = minify(bytesOf(cssSource).toString('latin1'));
  return { text: Buffer.from(sheet.text, 'latin1'), images: sheet.images.map(utf8), spans: sheet.spans };
}

/**
 * Minifies a sheet given as a string with one character per byte, and returns
 * its text and image names in the same form, so that no byte changes.
 */
function minify(source) {
  const m = new Minifier(source);
  m.block(0);
  return { text: m.text.join(''), images: m.images, spans: m.spans };
}

/** Reads a sheet from the front, tracking its position. */
class Minifier {
  /** the offset of the next byte to read */
  at = 0;
  /** its 1-based line */
  line = 1;
  /** its 0-based column */
  column = 0;
  /** @type {string[]} the pieces of the minified sheet */
  text = [];
  /** the length of the minified sheet so far */
  size = 0;
  /** @type {string[]} the images its url()s name, in order of first use */
  images = [];
  /** @type {[number, number, number][]} */
  spans = [];

  constructor(source) {
    this.source = source;
  }

  /** Returns an error at a line of the source. */
  syntaxError(line, message) {
    return new Error(`line ${line}: ${message}`);
  }

  /** Appends to the minified sheet. */
  write(piece) {
    this.text.push(piece);
    this.size += piece.length;
  }

  /** Moves past n bytes. */
  advance(n) {
    for (; n > 0; n--) {
      if (this.source[this.at] === '\n') {
        this.line++;
        this.column = 0;
      } else {
        this.column++;
      }
      this.at++;
    }
  }

  /** Moves past whitespace and comments. */
  skipSpace() {
    while (this.at < this.source.length) {
      if (isSpace(this.source[this.at])) {
        this.advance(1);
      } else if (this.source.startsWith('/*', this.at)) {
        const end = this.source.indexOf('*/', this.at + 2);
        if (end < 0) throw this.syntaxError(this.line, 'the comment is not closed');
        this.advance(end + 2 - this.at);
      } else {
        return;
      }
    }
  }

  /**
   * Reads rules and declarations up to the end of the sheet at depth 0, or up
   * to the closing brace of a block, which it leaves to the caller.
   */
  block(depth) {
    for (;;) {
      this.skipSpace();
      if (this.at === this.source.length) {
        if (depth !== 0) throw this.syntaxError(this.line, 'a block is not closed with }');
        return;
      }
      if (this.source[this.at] === '}') {
        if (depth === 0) throw this.syntaxError(this.line, '} closes no block');
        return;
      }

      // Read one item up to the brace or semicolon that ends it.
      const { line, column } = this;
      const [item, end] = this.item();
      this.spans.push([this.size, line, column]);
      if (end === '{') {
        this.write(`${selector(item)}{`);
        this.advance(1);
        this.block(depth + 1);
        this.write('}');
        this.advance(1);
      } else if (depth === 0 && !item.startsWith('@')) {
        throw this.syntaxError(line, `${quote(Buffer.from(item, 'latin1'))} is outside a rule`);
      } else {
        this.write(`${this.urls(line, item)};`);
        if (end === ';') this.advance(1);
      }
    }
  }

  /**
   * Reads the text up to the next {, ; or } outside strings, with comments
   * removed and whitespace collapsed, and returns it with the character that
   * ends it, which it does not consume, or '' at the end of the sheet.
   */
  item() {
    const { source, line } = this;
    let out = '';
    let space = false;
    while (this.at < source.length) {
      const c = source[this.at];
      if (c === '"' || c === "'") {
        // A string keeps its text.
        let end = this.at + 1;
        while (end < source.length && source[end] !== c && source[end] !== '\n') {
          if (source[end] === '\\') end++;
          end++;
        }
        if (end >= source.length || source[end] !== c) throw this.syntaxError(this.line, 'the string is not closed');
        if (space && out !== '') out += ' ';
        out += source.slice(this.at, end + 1);
        space = false;
        this.advance(end + 1 - this.at);
        continue;
      }
      if (isSpace(c) || source.startsWith('/*', this.at)) {
        this.skipSpace();
        space = true;
        continue;
      }
      if (c === '{' || c === ';' || c === '}') {
        // Space before a semicolon stays, as Valve's compiler keeps it.
        if (c === ';' && space && out !== '') out += ' ';
        return [out, c];
      }
      if (space && out !== '') out += ' ';
      out += c;
      space = false;
      this.advance(1);
    }
    if (out === '') throw this.syntaxError(line, 'the sheet ends early');
    return [out, ''];
  }

  /**
   * Rewrites each url() in a declaration or @import to the compiled resource
   * the game loads, and adds each image it names to the sheet's.
   */
  urls(line, text) {
    let out = '';
    for (;;) {
      const start = text.indexOf('url(');
      if (start < 0) return out + text;
      const end = text.indexOf(')', start);
      if (end < 0) throw this.syntaxError(line, 'url( is not closed');
      const target = trimSpace(text.slice(start + 4, end)).replace(/^["']+/, '').replace(/["']+$/, '');
      let compiled;
      try {
        compiled = compiledURL(target);
      } catch (error) {
        throw this.syntaxError(line, error.message);
      }
      out += `${text.slice(0, start)}url("${compiled}")`;
      const name = compiled.startsWith('s2r://') ? compiled.slice(6) : null;
      if (name !== null && isImage(name) && !this.images.includes(name)) this.images.push(name);
      text = text.slice(end + 1);
    }
  }
}

/** Returns a rule's selector without the spaces around the commas of a selector list. */
function selector(text) {
  return text.split(',').map(trimSpace).join(',');
}

/**
 * Returns the URL the game loads for a sheet's url(): a compiled resource as
 * s2r://, or another panel as panel://. A source file under {images} or
 * {resources} names the resource it compiles to. A sheet reads only the
 * game's files, never the network or the disk.
 */
function compiledURL(target) {
  const cut = target.indexOf('://');
  const scheme = cut < 0 ? target : target.slice(0, cut);
  const rest = cut < 0 ? '' : target.slice(cut + 3);
  if (rest.split('/').includes('..')) throw new Error(`${utf8(target)} leaves the game's files`);
  switch (scheme) {
    case 's2r':
    case 'panel':
      return target;
    case 'file':
      if (rest.startsWith('{images}/')) return `s2r://${compiledName(`panorama/images/${rest.slice(9)}`)}`;
      if (rest.startsWith('{resources}/')) return `s2r://${compiledName(`panorama/${rest.slice(12)}`)}`;
      throw new Error(`${utf8(target)} is outside {images} and {resources}`);
    default:
      throw new Error(`${utf8(target)} is not a game file; use s2r://, file://{images}/ or file://{resources}/`);
  }
}

/** Reports whether c is CSS whitespace. */
function isSpace(c) {
  return c === ' ' || c === '\t' || c === '\n' || c === '\r' || c === '\f';
}

// Unicode's white space, as Go's strings.TrimSpace trims it, spelled as the
// UTF-8 bytes of each character because the minifier's strings hold one
// character per byte.
const SPACE =
  '(?:[\\t\\n\\v\\f\\r ]|\\xc2[\\x85\\xa0]|\\xe1\\x9a\\x80|\\xe2\\x80[\\x80-\\x8a\\xa8\\xa9\\xaf]|\\xe2\\x81\\x9f|\\xe3\\x80\\x80)+';
const LEADING_SPACE = new RegExp(`^${SPACE}`);
const TRAILING_SPACE = new RegExp(`${SPACE}$`);

/** Removes the white space at both ends of a string that holds one character per byte. */
function trimSpace(text) {
  return text.replace(LEADING_SPACE, '').replace(TRAILING_SPACE, '');
}

/** Reads a string that holds one character per byte as UTF-8. */
function utf8(text) {
  return Buffer.from(text, 'latin1').toString('utf8');
}

// ----------------------------------------------------------------- images

/**
 * Reports whether a compiled resource name, such as
 * panorama/images/x_png.vtex, is an image a sheet's table lists.
 */
function isImage(name) {
  return name.endsWith('.vtex') || name.endsWith('.vsvg');
}

/**
 * Returns what a sheet records about the image name: its size and the
 * checksum of its source file, read from its compiled resource, or null when
 * read does not return the resource or it cannot be parsed.
 */
function findImage(read, name) {
  if (typeof read !== 'function') return null;
  const compiled = read(`${name}_c`);
  if (compiled === null || compiled === undefined) return null;
  const resource = bytesOf(compiled);
  try {
    return describeImage(name, resource);
  } catch {
    return null;
  }
}

/**
 * Reads the entry for the image name from its compiled resource: a texture's
 * size from its header, zero for a vector image, and the checksum its edit
 * record gives its source file.
 */
function describeImage(name, compiled) {
  // A texture's data block opens with its version, flags and four floats of
  // reflectivity, then its width and height.
  const { blocks } = readResource(compiled);
  const entry = { width: 0, height: 0, crc: 0 };
  if (name.endsWith('.vtex')) {
    const data = findBlock(blocks, 'DATA');
    if (!data || data.length < 24 || data.readUInt16LE(0) !== 1) {
      throw new Error(`${name} has no texture header this compiler reads`);
    }
    entry.width = data.readUInt16LE(20);
    entry.height = data.readUInt16LE(22);
  }

  // The source is the first input the edit record lists as present: a vector
  // image's .svg, or the .png a texture was built from.
  const red2 = findBlock(blocks, 'RED2');
  if (!red2) throw new Error(`${name} has no edit record`);
  const record = decodeKV3(red2, { wrapDoubles: true });
  for (const key of ['m_InputDependencies', 'm_AdditionalInputDependencies']) {
    const inputs = member(record, key);
    if (!Array.isArray(inputs)) continue;
    for (const input of inputs) {
      if (member(input, 'm_bFileExists') !== true) continue;
      const crc = member(input, 'm_nFileCRC');
      if (typeof crc === 'number' || typeof crc === 'bigint') entry.crc = Number(BigInt.asUintN(32, BigInt(crc)));
      return entry;
    }
  }
  throw new Error(`${name} names no source file`);
}

/** Returns a member of a decoded KeyValues3 object, or undefined for anything else. */
function member(value, key) {
  if (typeof value !== 'object' || value === null || Object.getPrototypeOf(value) !== Object.prototype) return undefined;
  return Object.hasOwn(value, key) ? value[key] : undefined;
}

// ------------------------------------------------------------------- tree

/**
 * Returns the layout modlock's build writes beside the style sheet at name:
 * panorama/layout/<dir>/hud.css.xml for panorama/styles/<dir>/hud.css, with
 * its source, or null when name is not a sheet in a directory under
 * panorama/styles/. The layout includes the sheet and draws nothing, so
 * loading it into a panel styles the panels a script adds beneath it.
 *
 * @param {string} name
 * @returns {{ path: string, source: string } | null}
 */
export function sheetLayout(name) {
  if (!name.startsWith('panorama/styles/')) return null;
  const rest = name.slice('panorama/styles/'.length);
  if (!rest.endsWith('.css') || !rest.includes('/')) return null;
  return {
    path: `panorama/layout/${rest}.xml`,
    source: `<root>\n  <styles>\n    <include src="file://{resources}/styles/${rest}" />\n  </styles>\n  <Panel />\n</root>\n`,
  };
}

/**
 * Compiles an addon's content tree into its game files, as modlock's
 * CompileTree does: each .xml, .js and .css under panorama/ becomes its
 * compiled resource (see compiledPath), and every other file is kept as it
 * is, so already compiled resources, such as images, ship beside them. No
 * image is compiled: an .svg or .png is copied like any other file.
 *
 * Each style sheet in a directory under panorama/styles/ also gets its sheet
 * layout (see sheetLayout), panorama/layout/<dir>/<name>.css.vxml_c, unless
 * sheetLayouts is false. A sheet's image table is filled from the tree's own
 * compiled images, then from readGameFile. Files are compiled in the order
 * Go walks a directory tree, and the first error stops the build. Throws when
 * two files would get the same name.
 *
 * @param {Map<string, Uint8Array | string> | Record<string, Uint8Array | string>} files
 *   each file's bytes by its slash-separated path in the addon's content
 *   directory, such as panorama/layout/hud.xml
 * @param {{ addon: string, readGameFile?: ReadResource, sheetLayouts?: boolean }} options
 *   readGameFile reads a compiled resource of the game itself
 * @returns {Map<string, Buffer>} each game file's bytes by its path, in the
 *   order the sources were read
 */
export function compileTree(files, { addon, readGameFile, sheetLayouts = true } = {}) {
  if (typeof addon !== 'string') throw new TypeError('The compiler needs the addon name: { addon }');

  // Check the paths: relative, slash-separated, and no file inside a file.
  const tree = new Map();
  for (const [name, data] of files instanceof Map ? files : Object.entries(files)) {
    const parts = typeof name === 'string' ? name.split('/') : [''];
    if (name.includes?.('\\') || parts.some((part) => part === '' || part === '.' || part === '..')) {
      throw new Error(`${JSON.stringify(name)} is not a relative slash-separated path`);
    }
    tree.set(name, bytesOf(data));
  }
  for (const name of tree.keys()) {
    for (let slash = name.indexOf('/'); slash >= 0; slash = name.indexOf('/', slash + 1)) {
      if (tree.has(name.slice(0, slash))) throw new Error(`${name.slice(0, slash)} is both a file and a directory`);
    }
  }

  // A sheet's images are the addon's own compiled images, then the game's.
  const readImage = (name) => tree.get(name) ?? readGameFile?.(name);

  // Collect the output, refusing a name written twice.
  const out = new Map();
  const add = (name, data) => {
    if (out.has(name)) throw new Error(`${name} is both compiled from source and present as a file`);
    out.set(name, data);
  };
  for (const name of [...tree.keys()].sort(walkOrder)) {
    // Keep everything outside Panorama's sources as it is.
    const compiled = compiledPath(name);
    if (!name.startsWith('panorama/') || compiled === null) {
      add(name, tree.get(name));
      continue;
    }

    // Compile the source, and a sheet's layout beside a sheet.
    add(compiled, compile(tree.get(name), { addon, path: name, readImage }));
    const wrapper = sheetLayouts ? sheetLayout(name) : null;
    if (wrapper) add(compiledPath(wrapper.path), compile(wrapper.source, { addon, path: wrapper.path, readImage }));
  }
  return out;
}

/** Orders two paths as Go's fs.WalkDir visits them: element by element, each compared as bytes. */
function walkOrder(a, b) {
  const x = a.split('/');
  const y = b.split('/');
  for (let index = 0; index < x.length && index < y.length; index++) {
    const order = compareStrings(x[index], y[index]);
    if (order !== 0) return order;
  }
  return x.length - y.length;
}

// ---------------------------------------------------------------- helpers

/** Returns a source's bytes; a string is encoded as UTF-8. */
function bytesOf(data) {
  if (typeof data === 'string') return Buffer.from(data, 'utf8');
  if (Buffer.isBuffer(data)) return data;
  if (data instanceof Uint8Array) return Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  throw new TypeError('A source is a Buffer, a Uint8Array or a string');
}

function trimSuffix(text, suffix) {
  return text.endsWith(suffix) ? text.slice(0, text.length - suffix.length) : text;
}

function trimPrefix(text, prefix) {
  return text.startsWith(prefix) ? text.slice(prefix.length) : text;
}
