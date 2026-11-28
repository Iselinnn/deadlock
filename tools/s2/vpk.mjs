// Valve archives (VPK), the packages Source 2 games mount their resources
// from: a writer for version 1 and a reader for single-file archives of
// versions 1 and 2.
//
// Ported from modlock (MIT, see LICENSE-modlock.txt),
// https://github.com/paralin/modlock, commit
// d09f6ddf5c25f5b759207952ab5453ea096b44b0: source2/vpk/write.go and paths.go.
//
// Layout: u32 signature 0x55aa1234, u32 version, u32 size of the directory
// tree (version 2 adds four u32 section sizes), the tree, then the files'
// data. The tree groups files by extension, then directory, then name, each a
// NUL-terminated string and each list ended by an empty string; " " stands
// for no extension and for the root directory. An 18-byte record follows each
// name: u32 CRC-32 of the file, u16 count of preload bytes kept right after
// the record, u16 archive index (0x7fff: this file), u32 offset of the data
// counted from the end of the tree, u32 size of the data, u16 0xffff.

import zlib from 'node:zlib';
import { compareStrings, pathClean, pathExt } from './go-compat.mjs';

const SIGNATURE = 0x55aa1234;
const EMBEDDED = 0x7fff;
const MAX_TREE = 64 << 20;
const TRUNCATED = 'The VPK directory is truncated';

/**
 * Packs files into one version 1 archive, byte for byte as modlock's
 * vpk.Write does: no preload bytes, files ordered by extension, directory and
 * name (compared as bytes), and each file's data stored after the directory
 * in that order. Equal sets of files pack to equal bytes whatever their order
 * in entries. Paths keep their case; the game reads lowercase resource names.
 *
 * Paths are slash-separated and relative, as in Go's fs.FS: no empty, "." or
 * ".." element. Stricter than modlock: a path the archive could not give back
 * under its own name is refused (modlock stores "notes." as "notes"), and so
 * are a path listed twice and one with a backslash or a NUL character.
 *
 * @param {Iterable<{ path: string, data: Uint8Array | string }>} entries
 *   a string is stored as UTF-8
 * @returns {Buffer}
 */
export function writeVpk(entries) {
  // Split each path into the extension, directory and name the tree groups it
  // by, and checksum its bytes.
  const members = [];
  const seen = new Set();
  for (const { path, data } of entries) {
    if (typeof path !== 'string' || !validPath(path)) {
      throw new Error(`${JSON.stringify(path)} is not a relative slash-separated path`);
    }
    if (seen.has(path)) throw new Error(`${path} is listed twice`);
    seen.add(path);
    const member = newMember(path, bytesOf(data));
    if (member.name === '') throw new Error(`${path} has no name before its extension`);
    if (memberPath(member.extension, member.directory, member.name) !== path) {
      throw new Error(`${path} cannot be stored in a VPK under its own name`);
    }
    members.push(member);
  }
  members.sort(
    (a, b) =>
      compareStrings(a.extension, b.extension) ||
      compareStrings(a.directory, b.directory) ||
      compareStrings(a.name, b.name),
  );

  // Encode the tree: each member after the group it opens, pointing at the
  // next data offset.
  const tree = [];
  let offset = 0;
  members.forEach((file, index) => {
    const previous = members[index - 1];
    if (index === 0) {
      tree.push(Buffer.from(`${file.extension}\0${file.directory}\0`));
    } else if (file.extension !== previous.extension) {
      tree.push(Buffer.from(`\0\0${file.extension}\0${file.directory}\0`));
    } else if (file.directory !== previous.directory) {
      tree.push(Buffer.from(`\0${file.directory}\0`));
    }
    if (offset + file.data.length > 0xffffffff) throw new Error('archive data exceeds 4 GiB');
    const record = Buffer.alloc(18);
    record.writeUInt32LE(zlib.crc32(file.data), 0);
    record.writeUInt16LE(EMBEDDED, 6);
    record.writeUInt32LE(offset, 8);
    record.writeUInt32LE(file.data.length, 12);
    record.writeUInt16LE(0xffff, 16);
    tree.push(Buffer.from(`${file.name}\0`), record);
    offset += file.data.length;
  });

  // End the last name and directory lists, then the extensions.
  tree.push(Buffer.from(members.length ? '\0\0\0' : '\0'));
  const directory = Buffer.concat(tree);

  // Write the header, the tree and each file's data in tree order.
  const header = Buffer.alloc(12);
  header.writeUInt32LE(SIGNATURE, 0);
  header.writeUInt32LE(1, 4);
  header.writeUInt32LE(directory.length, 8);
  return Buffer.concat([header, directory, ...members.map((file) => file.data)]);
}

/**
 * Reads every file of a single-file archive of version 1 or 2, in directory
 * order, as modlock's vpk.Files does: preload bytes are joined with the data
 * that follows the directory tree, and an archive split across numbered parts
 * is refused. A file's data is a view of the buffer given when it has no
 * preload bytes.
 *
 * Differences from modlock: paths keep the case they are stored in (modlock
 * lowercases them), a path stored twice is returned twice, each file's CRC-32
 * is returned, and it is checked against the file's bytes unless verify is
 * false (modlock does not read it).
 *
 * @param {Uint8Array} archive
 * @param {{ verify?: boolean }} [options]
 * @returns {{ path: string, data: Buffer, crc: number }[]}
 */
export function readVpk(archive, { verify = true } = {}) {
  const buffer = Buffer.isBuffer(archive)
    ? archive
    : Buffer.from(archive.buffer, archive.byteOffset, archive.byteLength);

  // Read the header; version 2 adds four section sizes.
  if (buffer.length < 12) throw new Error(TRUNCATED);
  if (buffer.readUInt32LE(0) !== SIGNATURE) throw new Error('invalid VPK signature');
  const version = buffer.readUInt32LE(4);
  if (version !== 1 && version !== 2) throw new Error('unsupported VPK version');
  const headerSize = version === 2 ? 28 : 12;
  if (buffer.length < headerSize) throw new Error(TRUNCATED);
  const size = buffer.readUInt32LE(8);
  if (size === 0 || size > MAX_TREE) throw new Error('VPK directory exceeds the supported 64 MiB limit');
  const tree = buffer.subarray(headerSize, Math.min(buffer.length, headerSize + size));
  const dataStart = headerSize + size;

  // The tree's records are grouped by extension, directory and name.
  let at = 0;
  const readString = () => {
    const end = tree.indexOf(0, at);
    if (end < 0) throw new Error(TRUNCATED);
    const text = tree.toString('utf8', at, end);
    at = end + 1;
    return text;
  };
  const records = [];
  for (let extension; (extension = readString()) !== ''; ) {
    for (let directory; (directory = readString()) !== ''; ) {
      for (let name; (name = readString()) !== ''; ) {
        // Read the record and its preload bytes.
        if (at + 18 > tree.length) throw new Error(TRUNCATED);
        const record = tree.subarray(at, at + 18);
        if (record.readUInt16LE(16) !== 0xffff) throw new Error('invalid VPK directory record');
        const preload = tree.subarray(at + 18, at + 18 + record.readUInt16LE(4));
        if (preload.length !== record.readUInt16LE(4)) throw new Error(TRUNCATED);
        at += 18 + preload.length;

        // Name the file by its cleaned path inside the content directory.
        const path = pathClean(memberPath(extension, directory, name).replaceAll('\\', '/'));
        if (path === '..' || path.startsWith('../') || path.startsWith('/')) {
          throw new Error('VPK resource name escapes its content directory');
        }
        records.push({
          path,
          preload,
          crc: record.readUInt32LE(0),
          archive: record.readUInt16LE(6),
          offset: record.readUInt32LE(8),
          length: record.readUInt32LE(12),
        });
      }
    }
  }

  // An archive stores each file's bytes once, so its records claim no more
  // bytes than it holds.
  let claimed = 0;
  for (const file of records) claimed += file.preload.length + file.length;
  if (claimed > buffer.length) throw new Error('VPK records claim more bytes than the archive holds');

  // Join each file's preload bytes and its embedded data.
  return records.map((file) => {
    let data = file.preload;
    if (file.length !== 0) {
      if (file.archive !== EMBEDDED) throw new Error(`${file.path} is stored in a separate archive part`);
      const start = dataStart + file.offset;
      const end = start + file.length;
      if (end > buffer.length) throw new Error(`${file.path} runs past the end of the archive`);
      const rest = buffer.subarray(start, end);
      data = file.preload.length ? Buffer.concat([file.preload, rest]) : rest;
    }
    if (verify && zlib.crc32(data) !== file.crc) {
      throw new Error(`${file.path} does not match its checksum ${hex(file.crc)}: its bytes sum to ${hex(zlib.crc32(data))}`);
    }
    return { path: file.path, data, crc: file.crc };
  });
}

/** Splits a path into the extension, directory and name the tree groups it by. */
function newMember(path, data) {
  // The archive writes " " for an empty directory or extension.
  const slash = path.lastIndexOf('/');
  const directory = path.slice(0, Math.max(slash, 0)) || ' ';
  let name = path.slice(slash + 1);
  const extension = pathExt(name).slice(1);
  if (name.endsWith('.' + extension)) name = name.slice(0, name.length - extension.length - 1);
  return { extension: extension || ' ', directory, name, data };
}

/** Joins a tree's extension, directory and name into the path a reader gives the file. */
function memberPath(extension, directory, name) {
  if (extension !== ' ') name += '.' + extension;
  if (directory !== ' ') name = directory + '/' + name;
  return name;
}

/** Reports whether path is a relative slash-separated path without empty, "." or ".." elements. */
function validPath(path) {
  if (path.includes('\0') || path.includes('\\')) return false;
  return path.split('/').every((part) => part !== '' && part !== '.' && part !== '..');
}

/** Returns a file's bytes as a Buffer. */
function bytesOf(data) {
  if (typeof data === 'string') return Buffer.from(data, 'utf8');
  if (Buffer.isBuffer(data)) return data;
  if (data instanceof Uint8Array) return Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  throw new TypeError('A file is a Buffer, a Uint8Array or a string');
}

/** Formats a checksum as eight hex digits. */
function hex(value) {
  return value.toString(16).padStart(8, '0');
}
