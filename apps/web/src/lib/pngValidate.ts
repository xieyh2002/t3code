const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;
const CHUNK_HEADER_BYTES = 8;
const CHUNK_CRC_BYTES = 4;

let crcTable: Uint32Array | null = null;

function crc32Table(): Uint32Array {
  if (crcTable !== null) return crcTable;
  const table = new Uint32Array(256);
  for (let index = 0; index < 256; index += 1) {
    let value = index;
    for (let bit = 0; bit < 8; bit += 1) {
      value = (value & 1) !== 0 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    }
    table[index] = value >>> 0;
  }
  crcTable = table;
  return table;
}

function crc32(bytes: Uint8Array): number {
  const table = crc32Table();
  let crc = 0xffffffff;
  for (let index = 0; index < bytes.length; index += 1) {
    crc = table[(crc ^ bytes[index]!) & 0xff]! ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function readUint32(bytes: Uint8Array, offset: number): number {
  return (
    (((bytes[offset]! << 24) | (bytes[offset + 1]! << 16) | (bytes[offset + 2]! << 8)) +
      bytes[offset + 3]!) >>>
    0
  );
}

function chunkType(bytes: Uint8Array, offset: number): string {
  return String.fromCharCode(
    bytes[offset]!,
    bytes[offset + 1]!,
    bytes[offset + 2]!,
    bytes[offset + 3]!,
  );
}

/**
 * A clipboard PNG is only trusted when every chunk's CRC matches and IEND is the last chunk.
 * A truncated or bit-flipped paste keeps a valid header, so the signature alone is not proof.
 */
export function isValidPng(bytes: Uint8Array): boolean {
  if (bytes.length < PNG_SIGNATURE.length + CHUNK_HEADER_BYTES + CHUNK_CRC_BYTES) return false;
  for (let index = 0; index < PNG_SIGNATURE.length; index += 1) {
    if (bytes[index] !== PNG_SIGNATURE[index]) return false;
  }

  let offset = PNG_SIGNATURE.length;
  while (offset + CHUNK_HEADER_BYTES + CHUNK_CRC_BYTES <= bytes.length) {
    const dataLength = readUint32(bytes, offset);
    const dataStart = offset + CHUNK_HEADER_BYTES;
    const crcStart = dataStart + dataLength;
    if (dataLength > bytes.length || crcStart + CHUNK_CRC_BYTES > bytes.length) return false;
    if (crc32(bytes.subarray(offset + 4, crcStart)) !== readUint32(bytes, crcStart)) return false;
    const type = chunkType(bytes, offset + 4);
    offset = crcStart + CHUNK_CRC_BYTES;
    if (type === "IEND") return dataLength === 0 && offset === bytes.length;
  }
  return false;
}
