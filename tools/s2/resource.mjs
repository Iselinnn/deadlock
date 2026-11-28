// The container of a Source 2 compiled resource, such as a .vxml_c layout: a
// header and a table of tagged blocks, each holding one part of the resource.
//
// Ported from modlock (MIT, see LICENSE-modlock.txt),
// https://github.com/paralin/modlock, commit
// d09f6ddf5c25f5b759207952ab5453ea096b44b0: source2/resource/resource.go.
//
// Layout: u32 file size, u16 header version (12), u16 type version, u32 offset
// of the block table counted from this field (8), u32 block count; then one
// 12-byte entry per block: four tag letters, u32 offset of the block counted
// from this field, u32 block size. Each block starts on a 16-byte boundary.

const HEADER_VERSION = 12;
const TRUNCATED = 'The resource is truncated';

/**
 * @typedef {object} Block
 * @property {string} tag four letters, such as "DATA" or "RED2"
 * @property {Buffer} data the block's contents
 */

/**
 * Reads the container of a compiled resource: its versions and its blocks in
 * table order. Each block's data is a view of the buffer given, not a copy.
 * Throws when the table or a block runs past the end.
 *
 * modlock's resource.Read returns only the blocks; the two versions and the
 * stored file size are read here in addition, without checks.
 *
 * @param {Uint8Array} resource
 * @returns {{ headerVersion: number, typeVersion: number, fileSize: number, blocks: Block[] }}
 */
export function readResource(resource) {
  const buffer = Buffer.isBuffer(resource)
    ? resource
    : Buffer.from(resource.buffer, resource.byteOffset, resource.byteLength);

  // The block table follows its offset field, and each entry counts its
  // block's offset from the entry's own offset field.
  if (buffer.length < 16) throw new Error(TRUNCATED);
  const table = 8 + buffer.readUInt32LE(8);
  const count = buffer.readUInt32LE(12);
  if (count > Math.floor(buffer.length / 12)) throw new Error(TRUNCATED);
  const blocks = [];
  for (let index = 0; index < count; index++) {
    const at = table + index * 12;
    if (at + 12 > buffer.length) throw new Error(TRUNCATED);
    const start = at + 4 + buffer.readUInt32LE(at + 4);
    const size = buffer.readUInt32LE(at + 8);
    if (start + size > buffer.length) throw new Error(TRUNCATED);
    blocks.push({ tag: buffer.toString('latin1', at, at + 4), data: buffer.subarray(start, start + size) });
  }
  return {
    headerVersion: buffer.readUInt16LE(4),
    typeVersion: buffer.readUInt16LE(6),
    fileSize: buffer.readUInt32LE(0),
    blocks,
  };
}

/**
 * Returns the contents of the first block tagged tag, or undefined.
 *
 * @param {Block[]} blocks
 * @param {string} tag
 * @returns {Buffer | undefined}
 */
export function findBlock(blocks, tag) {
  return blocks.find((block) => block.tag === tag)?.data;
}

/**
 * Encodes blocks as a resource of the given type version, byte for byte as
 * modlock's resource.Write does: header version 12, the table right after the
 * header, each block on a 16-byte boundary after the table, zeros between, and
 * no padding after the last block.
 *
 * @param {number} typeVersion
 * @param {Block[]} blocks
 * @returns {Buffer}
 */
export function writeResource(typeVersion, blocks) {
  // Place each block after the table.
  const align = (offset) => Math.ceil(offset / 16) * 16;
  const offsets = [];
  let end = align(16 + blocks.length * 12);
  let size = 16;
  for (const block of blocks) {
    if (typeof block.tag !== 'string' || !/^[\x00-\xff]{4}$/.test(block.tag)) {
      throw new Error(`Block tag ${JSON.stringify(block.tag)} is not four letters`);
    }
    offsets.push(end);
    size = end + block.data.length;
    end = align(size);
  }

  // Write the header: the size, the header and type versions, and where the
  // block table starts.
  const out = Buffer.alloc(size);
  out.writeUInt32LE(size, 0);
  out.writeUInt16LE(HEADER_VERSION, 4);
  out.writeUInt16LE(typeVersion, 6);
  out.writeUInt32LE(8, 8);
  out.writeUInt32LE(blocks.length, 12);

  // Write the table, whose offsets count from each offset field, then the
  // blocks.
  blocks.forEach((block, index) => {
    const at = 16 + index * 12;
    out.write(block.tag, at, 'latin1');
    out.writeUInt32LE(offsets[index] - (at + 4), at + 4);
    out.writeUInt32LE(block.data.length, at + 8);
    Buffer.from(block.data.buffer, block.data.byteOffset, block.data.byteLength).copy(out, offsets[index]);
  });
  return out;
}
