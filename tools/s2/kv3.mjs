// Binary KeyValues3, the format Source 2 compiled resources keep their data
// in: an encoder for version 5 and a decoder for versions 4 and 5.
//
// Ported from modlock (MIT, see LICENSE-modlock.txt),
// https://github.com/paralin/modlock, commit
// d09f6ddf5c25f5b759207952ab5453ea096b44b0:
// source2/kv3/encode.go, decode.go and decoder.go. The LZ4 block decoder is
// written here from the block format and accepts and rejects the same blocks as
// the decoder modlock calls (github.com/pierrec/lz4/v4).
//
// How values map between JavaScript and KeyValues3
//
//   JavaScript value                 written as (type byte)
//   null                             null (1)
//   true, false                      true (13), false (14)
//   string                           string id (6); '' is id -1, others are
//                                    numbered by first use and stored as UTF-8
//   number with an integral value    the narrowest of int32 (11), uint32 (12)
//                                    and int64 (3) that holds it
//   bigint                           the same, and uint64 (4) above 2^63-1
//   any other number (1.5, NaN, ..)  double (5)
//   new KV3Double(1)                 double (5), for a double with an integral
//                                    value
//   Array                            array (8)
//   plain object                     object (9), members in Object.keys order
//   Map with string keys             object (9), members in insertion order
//
// Object.keys lists integer-like keys ("0", "12") first, in numeric order, so
// an object that must keep such keys in another order has to be a Map.
// modlock's Go map[string]any, which it writes with sorted keys, has no
// counterpart here: sort the keys yourself when you want that.
//
// The decoder returns null, booleans, strings, numbers, arrays and plain
// objects (members in file order). An integer that a number cannot hold
// exactly is returned as a bigint. A double is returned as a number, so 1.0
// reads back as 1; pass { wrapDoubles: true } to get every double as a
// KV3Double instead. A binary blob is returned as a KV3Blob.

import zlib from 'node:zlib';

const MAGIC_5 = 0x4b563305;
const MAGIC_4 = 0x4b563304;
const HEADER_5 = 120;
const HEADER_4 = 72;
const END_MARKER = 0xffeedd00;
const FRAME_SIZE = 16384;
const MAX_DEPTH = 256;
const MAX_VALUES = 1 << 22;
const MAX_BUFFER = 1 << 30;
const COMPRESSION_NONE = 0;
const COMPRESSION_LZ4 = 1;
const COMPRESSION_ZSTD = 2;
const TRUNCATED = 'KeyValues3 data is truncated';
const TOO_MANY = 'KeyValues3 data holds too many values';
const LZ4_ERROR = 'lz4: invalid source or destination buffer too short';

// The generic KeyValues3 format GUID 7412167c-06e9-4698-aff2-e63eb59037e7, in
// the byte order the header stores it.
const GENERIC_FORMAT = Buffer.from('7c161274e9069846aff2e63eb59037e7', 'hex');

/** A double, for values whose type must survive a round trip (see the header comment). */
export class KV3Double {
  /** @param {number} value */
  constructor(value) {
    this.value = Number(value);
  }

  valueOf() {
    return this.value;
  }

  toJSON() {
    return this.value;
  }
}

/** A binary blob: its size, and its bytes, or null when the payload could not be read. */
export class KV3Blob {
  /**
   * @param {number} size
   * @param {Buffer | null} data
   */
  constructor(size, data) {
    this.size = size;
    this.data = data;
  }

  toJSON() {
    return this.size;
  }
}

// ---------------------------------------------------------------- encoding

/**
 * Writes a value as binary KeyValues3 version 5 the way modlock's kv3.Encode
 * does, byte for byte: the generic format GUID, both buffers as one LZ4 block
 * of literals each (whatever their size), strings numbered by first use.
 * The header comment of this file says which JavaScript value becomes which
 * KeyValues3 type.
 *
 * Differences from modlock: a string that holds a NUL character is refused
 * (modlock writes it and the string table then reads back differently), and a
 * lone surrogate is written as U+FFFD.
 *
 * @param {unknown} value
 * @returns {Buffer}
 */
export function encodeKV3(value) {
  // Walk the value into the typed lanes.
  const e = new Encoder();
  e.walk(value, 0);

  // The first buffer holds the strings, then their count.
  const strings = Buffer.from(e.order.map((text) => text + '\0').join(''), 'utf8');
  const first = Buffer.alloc(align(strings.length, 4) + 4);
  strings.copy(first);
  first.writeUInt32LE(e.order.length, first.length - 4);

  // The second holds the object sizes, then each lane at its alignment, then
  // the types and the end marker.
  const fours = e.lengths.length * 4 + e.fours.length * 4;
  const eightsAt = e.eights.length ? align(fours, 8) : fours;
  const typesAt = eightsAt + e.eights.length * 8;
  const second = Buffer.alloc(typesAt + e.types.length + 4);
  let at = 0;
  for (const length of e.lengths) at = second.writeUInt32LE(length, at);
  for (const four of e.fours) at = second.writeUInt32LE(four, at);
  at = eightsAt;
  for (const eight of e.eights) at += eight.copy(second, at);
  for (const type of e.types) at = second.writeUInt8(type, at);
  second.writeUInt32LE(END_MARKER, at);

  // Write the format, the compression and its frame size, then the sizes and
  // counts in the order version 5 declares them: no blobs, no one- or two-byte
  // values, and one compressed block per buffer.
  const packedFirst = lz4Literals(first);
  const packedSecond = lz4Literals(second);
  const header = Buffer.alloc(HEADER_5);
  header.writeUInt32LE(MAGIC_5, 0);
  GENERIC_FORMAT.copy(header, 4);
  header.writeUInt32LE(COMPRESSION_LZ4, 20);
  header.writeUInt16LE(0, 24);
  header.writeUInt16LE(FRAME_SIZE, 26);
  header.writeUInt32LE(strings.length, 28);
  header.writeUInt32LE(1, 32);
  header.writeUInt32LE(0, 36);
  header.writeUInt32LE(e.types.length, 40);
  header.writeUInt16LE(e.objects & 0xffff, 44);
  header.writeUInt16LE(e.arrays & 0xffff, 46);
  const fields = [
    first.length + second.length,
    packedFirst.length + packedSecond.length,
    0, 0, 0, 0,
    first.length, packedFirst.length, second.length, packedSecond.length,
    0, 0, e.fours.length, e.eights.length,
    0, e.objects, e.arrays, 0,
  ];
  fields.forEach((field, index) => header.writeUInt32LE(field, 48 + index * 4));

  // The compressed buffers follow the header.
  return Buffer.concat([header, packedFirst, packedSecond]);
}

/** Accumulates the lanes of one value walk. */
class Encoder {
  /** @type {Map<string, number>} each distinct string's id, by first use */
  strings = new Map();
  /** @type {string[]} the strings by id */
  order = [];
  /** @type {number[]} the type of each value in walk order */
  types = [];
  /** @type {number[]} the member count of each object */
  lengths = [];
  /** @type {number[]} the four-byte values, as unsigned numbers */
  fours = [];
  /** @type {Buffer[]} the eight-byte values */
  eights = [];
  objects = 0;
  arrays = 0;

  /** Appends value and everything it holds. */
  walk(value, depth) {
    if (depth > MAX_DEPTH) throw new Error('KeyValues3 value nests too deeply');
    if (value === null) {
      this.types.push(1);
    } else if (typeof value === 'boolean') {
      this.types.push(value ? 13 : 14);
    } else if (typeof value === 'string') {
      this.types.push(6);
      this.fours.push(this.text(value) >>> 0);
    } else if (typeof value === 'number') {
      if (!Number.isInteger(value)) {
        this.double(value);
      } else if (!Number.isSafeInteger(value)) {
        throw new Error(`KeyValues3 cannot hold the number ${value} exactly; pass a bigint or a KV3Double`);
      } else {
        this.integer(value);
      }
    } else if (typeof value === 'bigint') {
      this.integer(value);
    } else if (value instanceof KV3Double) {
      this.double(value.value);
    } else if (Array.isArray(value)) {
      this.types.push(8);
      this.arrays++;
      this.fours.push(value.length);
      for (const item of value) this.walk(item, depth + 1);
    } else if (value instanceof Map) {
      this.object([...value], depth);
    } else if (isPlainObject(value)) {
      this.object(Object.entries(value), depth);
    } else {
      throw new Error(`KeyValues3 cannot hold a ${typeName(value)}`);
    }
  }

  /** Appends an object's members in the order given. */
  object(members, depth) {
    this.types.push(9);
    this.objects++;
    this.lengths.push(members.length);
    for (const [key, member] of members) {
      if (typeof key !== 'string') throw new Error(`KeyValues3 object keys are strings, not a ${typeName(key)}`);
      this.fours.push(this.text(key) >>> 0);
      this.walk(member, depth + 1);
    }
  }

  /** Appends an integer as int32, uint32, int64 or, above every signed type, uint64. */
  integer(value) {
    if (value >= -0x80000000 && value <= 0x7fffffff) {
      this.types.push(11);
      this.fours.push(Number(value) >>> 0);
    } else if (value >= 0 && value <= 0xffffffff) {
      this.types.push(12);
      this.fours.push(Number(value));
    } else if (value >= -(2n ** 63n) && value < 2n ** 63n) {
      const eight = Buffer.alloc(8);
      eight.writeBigInt64LE(BigInt(value));
      this.types.push(3);
      this.eights.push(eight);
    } else if (value >= 0 && value < 2n ** 64n) {
      const eight = Buffer.alloc(8);
      eight.writeBigUInt64LE(BigInt(value));
      this.types.push(4);
      this.eights.push(eight);
    } else {
      throw new Error(`KeyValues3 cannot hold the integer ${value}`);
    }
  }

  /** Appends a double. */
  double(value) {
    const eight = Buffer.alloc(8);
    eight.writeDoubleLE(value);
    this.types.push(5);
    this.eights.push(eight);
  }

  /** Returns the id of a string, numbering it on first use; the empty string is -1. */
  text(value) {
    if (value === '') return -1;
    const text = value.toWellFormed();
    if (text.includes('\0')) throw new Error('KeyValues3 cannot hold a string with a NUL character');
    let id = this.strings.get(text);
    if (id === undefined) {
      id = this.order.length;
      this.strings.set(text, id);
      this.order.push(text);
    }
    return id;
  }
}

/** Reports whether value is an object literal or a null-prototype object. */
function isPlainObject(value) {
  if (typeof value !== 'object' || value === null) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/** Names a value's type for an error message. */
function typeName(value) {
  if (value === undefined) return 'undefined';
  if (typeof value === 'object') return value.constructor?.name ?? 'object';
  return typeof value;
}

/** Rounds offset up to a multiple of width. */
function align(offset, width) {
  return Math.ceil(offset / width) * width;
}

/**
 * Encodes data as one LZ4 block of literals. Every LZ4 decoder reads it: the
 * token holds the literal length up to 15, longer lengths continue in bytes of
 * 255 and a remainder.
 */
function lz4Literals(data) {
  const head = [Math.min(data.length, 15) << 4];
  if (data.length >= 15) {
    let rest = data.length - 15;
    for (; rest >= 255; rest -= 255) head.push(255);
    head.push(rest);
  }
  return Buffer.concat([Buffer.from(head), data]);
}

// ---------------------------------------------------------------- decoding

/**
 * Reads binary KeyValues3 version 4 or 5: uncompressed, LZ4 or Zstandard,
 * with typed and auxiliary arrays, flag bytes (dropped) and blobs, as
 * modlock's kv3.Decode does. Malformed data throws an Error; a value budget
 * bounds the work one buffer can demand. The header comment of this file says
 * what each KeyValues3 type becomes.
 *
 * Differences from modlock: an object keeps its members in file order (Go
 * returns an unordered map; as there, the last of two equal keys wins), and
 * strings are decoded as UTF-8, invalid bytes becoming U+FFFD.
 *
 * @param {Uint8Array} data
 * @param {{ wrapDoubles?: boolean }} [options] wrapDoubles returns every
 *   double as a KV3Double, so integers and doubles stay distinguishable.
 * @returns {unknown}
 */
export function decodeKV3(data, { wrapDoubles = false } = {}) {
  const buffer = asBuffer(data);

  // Check the format.
  if (buffer.length >= 4 && buffer.readUInt32LE(0) === MAGIC_4) return decode4(buffer, wrapDoubles);
  if (buffer.length < HEADER_5) throw new Error(TRUNCATED);
  if (buffer.readUInt32LE(0) !== MAGIC_5) throw new Error('Expected binary KeyValues3 version 4 or 5');

  // Read the compression and the lane counts of both buffers.
  const field = (at) => buffer.readInt32LE(at);
  const compression = field(20);
  const counts1 = [field(28), field(64), field(32), field(36)];
  const typeCount = field(40);
  const frame = buffer.readUInt16LE(26);
  const blobs = field(56);
  const blobSize = field(60);
  const size1 = field(72);
  const size2 = field(80);
  let packed1 = field(76);
  let packed2 = field(84);
  const counts2 = [field(88), field(92), field(96), field(100)];
  const objectCount = field(108);

  // Unpack both buffers, which follow the header.
  if (compression === COMPRESSION_NONE) [packed1, packed2] = [size1, size2];
  if (packed1 < 0 || packed2 < 0 || HEADER_5 + packed1 + packed2 > buffer.length) throw new Error(TRUNCATED);
  const first = unpack(compression, buffer.subarray(HEADER_5, HEADER_5 + packed1), size1);
  const second = unpack(compression, buffer.subarray(HEADER_5 + packed1, HEADER_5 + packed1 + packed2), size2);

  // The first buffer holds the auxiliary lanes, whose 1-byte lane starts with
  // the strings and whose 4-byte lane starts with their count.
  const d = new Decoder(MAX_VALUES + first.length + second.length, wrapDoubles);
  const auxiliary = lanes(first, 0, counts1);
  if (!auxiliary) throw new Error(TRUNCATED);
  d.current = auxiliary.lanes;
  d.readStrings(d.u32() | 0);

  // The second buffer starts with the object sizes and the main lanes.
  if (objectCount < 0 || objectCount * 4 > second.length) throw new Error(TRUNCATED);
  d.objects = { buffer: second, at: 0, end: objectCount * 4 };
  const main = lanes(second, objectCount * 4, counts2);
  if (!main) throw new Error(TRUNCATED);

  // The types and the blob sizes follow, then the end marker.
  const typesAt = main.end;
  const endAt = typesAt + typeCount + 4 * blobs;
  if (typeCount < 0 || blobs < 0 || endAt + 4 > second.length) throw new Error(TRUNCATED);
  if (second.readUInt32LE(endAt) !== END_MARKER) throw new Error('KeyValues3 data has no end marker');
  d.types = { buffer: second, at: typesAt, end: typesAt + typeCount };
  d.blobs = { buffer: second, at: typesAt + typeCount, end: endAt };

  // The blobs' bytes follow both buffers; an LZ4 payload's block sizes follow
  // the end marker.
  if (blobs > 0) {
    const packed = buffer.subarray(HEADER_5 + packed1 + packed2);
    d.payload = blobPayload(compression, packed, blobSize, frame, second.subarray(endAt + 4));
  }

  // Read the root value from the main lanes.
  return d.root(main.lanes, auxiliary.lanes);
}

/**
 * Reads binary KeyValues3 version 4, which older resources still use. Its one
 * buffer holds the lanes, then the strings and the types, whose length
 * together the header names, then the blob sizes and the end marker; an
 * object's size is the next value of its 4-byte lane.
 */
function decode4(buffer, wrapDoubles) {
  // Read the compression, the lane counts and the buffer's sizes.
  if (buffer.length < HEADER_4) throw new Error(TRUNCATED);
  const field = (at) => buffer.readInt32LE(at);
  const compression = field(20);
  const counts = [field(28), field(64), field(32), field(36)];
  const tail = field(40);
  const size = field(48);
  let packed = field(52);
  const frame = buffer.readUInt16LE(26);
  const blobs = field(56);
  const blobSize = field(60);
  if (compression === COMPRESSION_NONE) packed = size;
  if (packed < 0 || HEADER_4 + packed > buffer.length) throw new Error(TRUNCATED);

  // A Zstandard frame holds the blobs' bytes right after the buffer.
  let whole = size;
  if (compression === COMPRESSION_ZSTD && blobSize > 0) whole += blobSize;
  const unpacked = unpack(compression, buffer.subarray(HEADER_4, HEADER_4 + packed), whole);
  if (size < 0 || size > unpacked.length) throw new Error(TRUNCATED);
  const body = unpacked.subarray(0, size);
  let payload = unpacked.subarray(size);

  // The 4-byte lane starts with the string count, and the strings follow the
  // lanes at an 8-byte boundary, even when the 8-byte lane is empty.
  const d = new Decoder(MAX_VALUES + body.length + payload.length, wrapDoubles);
  d.inlineObjects = true;
  const main = lanes(body, 0, counts);
  if (!main) throw new Error(TRUNCATED);
  const stringsAt = align(main.end, 8);
  if (stringsAt > body.length) throw new Error(TRUNCATED);
  d.current = main.lanes;
  const stringCount = d.u32() | 0;
  const rest = { buffer: body, at: [stringsAt, 0, 0, 0], end: [body.length, 0, 0, 0] };
  d.current = rest;
  d.readStrings(stringCount);

  // The types fill the rest of the tail, then the blob sizes and the end
  // marker follow.
  const typesAt = rest.at[0];
  const typesEnd = stringsAt + tail;
  const endAt = typesEnd + 4 * blobs;
  if (tail < 0 || blobs < 0 || typesEnd < typesAt || endAt + 4 > body.length) throw new Error(TRUNCATED);
  if (body.readUInt32LE(endAt) !== END_MARKER) throw new Error('KeyValues3 data has no end marker');
  d.types = { buffer: body, at: typesAt, end: typesEnd };
  d.blobs = { buffer: body, at: typesEnd, end: endAt };

  // Otherwise the blobs' bytes follow the buffer, as in version 5.
  d.payload = payload;
  if (blobs > 0 && compression !== COMPRESSION_ZSTD) {
    payload = buffer.subarray(HEADER_4 + packed);
    d.payload = blobPayload(compression, payload, blobSize, frame, body.subarray(endAt + 4));
  }

  // Read the root value; version 4 has no auxiliary lanes.
  return d.root(main.lanes, main.lanes);
}

/**
 * Unpacks every blob's bytes, size in all, from packed, which ends with an end
 * marker: stored as they are, as one Zstandard frame, or as LZ4 blocks of at
 * most frame bytes each whose packed sizes are the 2-byte entries of chunks.
 * Each LZ4 block may refer back into the bytes before it. Returns null when
 * the payload cannot be read, so the blobs keep only their sizes.
 */
function blobPayload(compression, packed, size, frame, chunks) {
  // Stored and Zstandard payloads unpack like a buffer.
  if (packed.length >= 4 && packed.readUInt32LE(packed.length - 4) === END_MARKER) {
    packed = packed.subarray(0, packed.length - 4);
  }
  if (compression !== COMPRESSION_LZ4) {
    try {
      const out = unpack(compression, packed, size);
      return out.length < size ? null : out.subarray(0, size);
    } catch {
      return null;
    }
  }

  // LZ4 blocks follow one another, each decoded with up to 64 KiB of the bytes
  // before it as its dictionary.
  if (size < 0 || size > MAX_BUFFER) return null;
  if (frame <= 0) frame = size;
  const out = Buffer.alloc(size);
  let length = 0;
  for (; chunks.length >= 2; chunks = chunks.subarray(2)) {
    const n = chunks.readUInt16LE(0);
    if (n > packed.length) return null;
    try {
      length = lz4Block(packed.subarray(0, n), out, length, Math.min(size, length + frame), Math.max(0, length - 65536));
    } catch {
      return null;
    }
    packed = packed.subarray(n);
  }
  return length === size ? out : null;
}

/** Decompresses one buffer into size bytes. */
function unpack(compression, packed, size) {
  if (size < 0 || size > MAX_BUFFER) throw new Error(TRUNCATED);
  switch (compression) {
    case COMPRESSION_NONE:
      // An uncompressed buffer is its own bytes.
      return packed;
    case COMPRESSION_LZ4: {
      const out = Buffer.alloc(size);
      let end;
      try {
        end = lz4Block(packed, out, 0, size, 0);
      } catch (error) {
        throw new Error(`Decompress KeyValues3 data: ${error.message}`);
      }
      if (end !== size) throw new Error(TRUNCATED);
      return out;
    }
    case COMPRESSION_ZSTD: {
      if (typeof zlib.zstdDecompressSync !== 'function') {
        throw new Error('Decompress KeyValues3 data: this Node.js has no Zstandard support (zlib.zstdDecompressSync)');
      }
      let out = Buffer.alloc(0);
      if (packed.length !== 0) {
        try {
          out = zlib.zstdDecompressSync(packed, { maxOutputLength: size + 1 });
        } catch (error) {
          if (error.code === 'ERR_BUFFER_TOO_LARGE') throw new Error(TRUNCATED);
          throw new Error(`Decompress KeyValues3 data: ${error.message}`);
        }
      }
      if (out.length !== size) throw new Error(TRUNCATED);
      return out;
    }
    default:
      throw new Error(`Unknown KeyValues3 compression ${compression}`);
  }
}

/**
 * Splits a buffer's 1-, 2-, 4- and 8-byte lanes from offset, each aligned to
 * its width when it holds values, and returns them with their end, or null
 * when they do not fit. A lane is the range [at[i], end[i]) of the buffer.
 */
function lanes(buffer, offset, counts) {
  const at = [];
  const end = [];
  for (let index = 0; index < 4; index++) {
    const count = counts[index];
    const width = 1 << index;
    if (count < 0 || count > buffer.length) return null;
    if (count > 0) offset = align(offset, width);
    if (offset + count * width > buffer.length) return null;
    at.push(offset);
    end.push(offset + count * width);
    offset += count * width;
  }
  return { lanes: { buffer, at, end }, end: offset };
}

/** Thrown inside a value walk to leave it at the first error. */
const STOP = Symbol('stop');

/**
 * Reads one KeyValues3 buffer's values in order. The first read past the end
 * of a lane records the error; while the header is being read the walk goes on
 * with a zero, as modlock's does, so that the errors of later header checks
 * keep their precedence.
 */
class Decoder {
  /** @type {string[]} the buffer's strings, indexed by id */
  strings = [];
  /** the lanes scalar values read from: main, or auxiliary inside an auxiliary array */
  current = null;
  /** the lanes that hold string ids, container lengths and most scalars */
  main = null;
  /** the lanes an auxiliary array reads its scalar items from */
  auxiliary = null;
  /** the remaining object sizes */
  objects = null;
  /** version 4 reads each object's size from the 4-byte lane instead */
  inlineObjects = false;
  /** the remaining type bytes */
  types = null;
  /** the remaining blob sizes */
  blobs = null;
  /** @type {Buffer | null} the remaining blob bytes, or null when unreadable */
  payload = null;
  /** @type {Error | null} the first error the walk met */
  error = null;
  walking = false;

  constructor(budget, wrapDoubles) {
    this.budget = budget;
    this.wrapDoubles = wrapDoubles;
  }

  /** Records the first error, and leaves the value walk when one is running. */
  fail(message) {
    this.error ??= new Error(message);
    if (this.walking) throw STOP;
  }

  /** Reads the root value from the main lanes. */
  root(main, auxiliary) {
    this.current = main;
    this.main = main;
    this.auxiliary = auxiliary;
    this.walking = true;
    let value;
    try {
      if (this.error) throw STOP;
      value = this.value(this.kind(), 0);
    } catch (error) {
      if (error !== STOP) throw error;
    }
    if (this.error) throw this.error;
    return value;
  }

  /** Reads count null-terminated strings from the current 1-byte lane. */
  readStrings(count) {
    const lane = this.current;
    while (this.strings.length < count) {
      const end = lane.buffer.subarray(lane.at[0], lane.end[0]).indexOf(0);
      if (end < 0) throw new Error(TRUNCATED);
      this.strings.push(lane.buffer.toString('utf8', lane.at[0], lane.at[0] + end));
      lane.at[0] += end + 1;
    }
  }

  /** Returns where the next value of the current lane with the given index starts, or -1 once it runs out. */
  take(index) {
    const lane = this.current;
    const width = 1 << index;
    if (lane.end[index] - lane.at[index] < width) {
      this.fail(TRUNCATED);
      return -1;
    }
    const at = lane.at[index];
    lane.at[index] += width;
    return at;
  }

  u8() {
    const at = this.take(0);
    return at < 0 ? 0 : this.current.buffer.readUInt8(at);
  }

  u16() {
    const at = this.take(1);
    return at < 0 ? 0 : this.current.buffer.readUInt16LE(at);
  }

  u32() {
    const at = this.take(2);
    return at < 0 ? 0 : this.current.buffer.readUInt32LE(at);
  }

  /** Reads a string id or container length, which always come from the main lanes. */
  length(short) {
    const saved = this.current;
    this.current = this.main;
    const length = short ? this.u8() : this.u32() | 0;
    this.current = saved;
    return length;
  }

  /** Takes the next 4-byte size from a table such as the object or blob sizes. */
  pop(table) {
    if (table.end - table.at < 4) {
      this.fail(TRUNCATED);
      return 0;
    }
    const size = table.buffer.readInt32LE(table.at);
    table.at += 4;
    return size;
  }

  /** Reads the next blob's size and takes its bytes from the payload. */
  blob() {
    const size = this.pop(this.blobs);
    if (size < 0 || size > (this.payload?.length ?? 0)) return new KV3Blob(size, null);
    const data = (this.payload ?? Buffer.alloc(0)).subarray(0, size);
    if (this.payload) this.payload = this.payload.subarray(size);
    return new KV3Blob(size, data);
  }

  /** Reads the next type, skipping its flag and reserved bytes. */
  kind() {
    // Each type is one byte; a set high bit adds a flag byte and the next bit
    // a reserved byte.
    const types = this.types;
    if (types.at >= types.end) {
      this.fail(TRUNCATED);
      return 0;
    }
    const kind = types.buffer[types.at];
    const skip = 1 + (kind & 0x80 ? 1 : 0) + (kind & 0x40 ? 1 : 0);
    if (types.end - types.at < skip) {
      this.fail(TRUNCATED);
      return 0;
    }
    types.at += skip;
    return kind & 0x3f;
  }

  /** Resolves a string id; -1 names the empty string. */
  text(id) {
    if (id === -1) return '';
    if (id < 0 || id >= this.strings.length) {
      this.fail(`KeyValues3 data names missing string ${id}`);
      return '';
    }
    return this.strings[id];
  }

  /** Returns an integer as a number when a number holds it exactly. */
  integer(value) {
    return value >= Number.MIN_SAFE_INTEGER && value <= Number.MAX_SAFE_INTEGER ? Number(value) : value;
  }

  double(value) {
    return this.wrapDoubles ? new KV3Double(value) : value;
  }

  /** Reads one value of kind at the given nesting depth. */
  value(kind, depth) {
    // Stop past the nesting bound or past the budget.
    if (depth > MAX_DEPTH) this.fail('KeyValues3 data nests too deeply');
    if (--this.budget < 0) this.fail(TOO_MANY);

    // Read the scalar or container the type names.
    switch (kind) {
      case 1:
        return null;
      case 2:
        return this.u8() === 1;
      case 3: {
        const at = this.take(3);
        return this.integer(this.current.buffer.readBigInt64LE(at));
      }
      case 4: {
        const at = this.take(3);
        return this.integer(this.current.buffer.readBigUInt64LE(at));
      }
      case 5: {
        const at = this.take(3);
        return this.double(this.current.buffer.readDoubleLE(at));
      }
      case 6:
        return this.text(this.length(false));
      case 7:
        return this.blob();
      case 8:
        return this.items(this.length(false), 0, depth, this.main);
      case 9:
        return this.object(depth);
      case 10: {
        const length = this.length(false);
        return this.items(length, this.kind(), depth, this.main);
      }
      case 11:
        return this.u32() | 0;
      case 12:
        return this.u32();
      case 13:
        return true;
      case 14:
        return false;
      case 15:
      case 26:
        return 0;
      case 16:
      case 27:
        return 1;
      case 17:
        return this.double(0);
      case 18:
        return this.double(1);
      case 19: {
        const at = this.take(2);
        return this.double(this.current.buffer.readFloatLE(at));
      }
      case 20:
        return (this.u16() << 16) >> 16;
      case 21:
        return this.u16();
      case 22:
        return (this.u8() << 24) >> 24;
      case 23:
        return this.u8();
      case 24: {
        const length = this.length(true);
        return this.items(length, this.kind(), depth, this.main);
      }
      case 25: {
        // An auxiliary array reads its scalar items from the auxiliary lanes;
        // their strings and containers still read from the main ones.
        const length = this.length(true);
        return this.items(length, this.kind(), depth, this.auxiliary);
      }
      default:
        this.fail(`Unknown KeyValues3 type ${kind}`);
        return null;
    }
  }

  /**
   * Reads an array of length values, each of the type item, or each with its
   * own type when item is zero, reading their scalars from lanes.
   */
  items(length, item, depth, lanes) {
    if (length < 0 || length > this.budget) this.fail(TOO_MANY);
    const saved = this.current;
    const items = [];
    for (let index = 0; index < length; index++) {
      const kind = item === 0 ? this.kind() : item;
      this.current = lanes;
      items.push(this.value(kind, depth + 1));
    }
    this.current = saved;
    return items;
  }

  /**
   * Reads an object, whose size comes from the object size table, or from the
   * 4-byte lane in version 4, and whose keys are string ids.
   */
  object(depth) {
    // The size must fit the value budget.
    const length = this.inlineObjects ? this.length(false) : this.pop(this.objects);
    if (length < 0 || length > this.budget) this.fail(TOO_MANY);

    // Each member is a type, a key and a value, read from the main lanes.
    const saved = this.current;
    const object = {};
    for (let index = 0; index < length; index++) {
      this.current = this.main;
      const kind = this.kind();
      const key = this.text(this.length(false));
      const value = this.value(kind, depth + 1);
      if (key === '__proto__') {
        Object.defineProperty(object, key, { value, enumerable: true, writable: true, configurable: true });
      } else {
        object[key] = value;
      }
    }
    this.current = saved;
    return object;
  }
}

/** Returns a Buffer over the same bytes as a typed array. */
function asBuffer(data) {
  if (Buffer.isBuffer(data)) return data;
  if (data instanceof Uint8Array) return Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  throw new TypeError('Expected a Buffer or Uint8Array');
}

// ---------------------------------------------------------------- LZ4

/**
 * Decodes one LZ4 block into exactly size bytes, as KeyValues3 buffers store
 * them. Throws on a malformed block, on one that needs more room, and on one
 * that fills less than size bytes.
 *
 * @param {Uint8Array} block
 * @param {number} size
 * @returns {Buffer}
 */
export function decodeLZ4Block(block, size) {
  const out = Buffer.alloc(size);
  if (lz4Block(asBuffer(block), out, 0, size, 0) !== size) throw new Error(LZ4_ERROR);
  return out;
}

/**
 * Decodes one LZ4 block from src into dst[start:limit] and returns where the
 * decoded bytes end. A match may reach back as far as dst[floor], so the bytes
 * dst[floor:start] act as the block's dictionary. An empty block decodes to
 * nothing.
 */
function lz4Block(src, dst, start, limit, floor) {
  let si = 0;
  let di = start;
  while (si < src.length) {
    // The token holds the literal length and the match length, four bits each.
    const token = src[si++];

    // Copy the literals; a length of 15 continues in bytes that end with the
    // first one below 255.
    let literals = token >> 4;
    if (literals === 15) {
      let more;
      do {
        if (si >= src.length) throw new Error(LZ4_ERROR);
        more = src[si++];
        literals += more;
      } while (more === 255);
    }
    if (si + literals > src.length || di + literals > limit) throw new Error(LZ4_ERROR);
    src.copy(dst, di, si, si + literals);
    si += literals;
    di += literals;

    // The last sequence of a block is literals only.
    let match = token & 15;
    if (si === src.length && match === 0) break;
    if (si + 2 > src.length) throw new Error(LZ4_ERROR);

    // Read the match: its distance back, then its length from 4 up.
    const offset = src[si] | (src[si + 1] << 8);
    si += 2;
    if (offset === 0) throw new Error(LZ4_ERROR);
    match += 4;
    if (match === 19) {
      let more;
      do {
        if (si >= src.length) throw new Error(LZ4_ERROR);
        more = src[si++];
        match += more;
      } while (more === 255);
    }

    // Copy the match, which may overlap the bytes it writes.
    let from = di - offset;
    if (from < floor || di + match > limit) throw new Error(LZ4_ERROR);
    if (offset >= match) {
      dst.copy(dst, di, from, from + match);
      di += match;
    } else {
      for (const end = di + match; di < end; ) dst[di++] = dst[from++];
    }
  }
  return di;
}
