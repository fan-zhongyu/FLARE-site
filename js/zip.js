// A small reader for zip archives, enough for a zipped report bundle.
//
// It reads the central directory, then inflates single entries on request
// with the decompressor that browsers ship (DecompressionStream), so the site
// needs no third-party library to open a report. Archives in the zip64 format
// (more than 65,535 entries or parts above 4 GB) and encrypted archives are
// refused with a message; a report bundle is far from either.

const END_OF_DIRECTORY = 0x06054b50;
const DIRECTORY_ENTRY = 0x02014b50;
const LOCAL_ENTRY = 0x04034b50;

export async function inflate(bytes, format) {
  if (typeof DecompressionStream === "undefined") {
    throw new Error("This browser cannot unpack compressed files. Please use a current " +
                    "version of Chrome, Edge, Firefox or Safari.");
  }
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream(format));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export const gunzip = (bytes) => inflate(bytes, "gzip");

export function isGzip(bytes) {
  return bytes.length > 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
}

// Returns a Map from entry name to { method, offset, compressedSize, size }.
export function readZipDirectory(buffer) {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const decoder = new TextDecoder("utf-8");

  // The end record sits at the very end, before an optional comment.
  let end = -1;
  const lowest = Math.max(0, bytes.length - 22 - 0xffff);
  for (let i = bytes.length - 22; i >= lowest; i--) {
    if (view.getUint32(i, true) === END_OF_DIRECTORY) { end = i; break; }
  }
  if (end < 0) throw new Error("This file is not a zip archive.");

  const count = view.getUint16(end + 10, true);
  const directorySize = view.getUint32(end + 12, true);
  let offset = view.getUint32(end + 16, true);
  if (count === 0xffff || directorySize === 0xffffffff || offset === 0xffffffff) {
    throw new Error("This zip archive uses the zip64 format, which the viewer does not read. " +
                    "Open the unpacked report folder instead.");
  }

  const entries = new Map();
  for (let n = 0; n < count; n++) {
    if (offset + 46 > bytes.length || view.getUint32(offset, true) !== DIRECTORY_ENTRY) {
      throw new Error("The zip archive is damaged (its directory cannot be read).");
    }
    const flags = view.getUint16(offset + 8, true);
    const method = view.getUint16(offset + 10, true);
    const compressedSize = view.getUint32(offset + 20, true);
    const size = view.getUint32(offset + 24, true);
    const nameLength = view.getUint16(offset + 28, true);
    const extraLength = view.getUint16(offset + 30, true);
    const commentLength = view.getUint16(offset + 32, true);
    const localOffset = view.getUint32(offset + 42, true);
    const name = decoder.decode(bytes.subarray(offset + 46, offset + 46 + nameLength));
    offset += 46 + nameLength + extraLength + commentLength;
    if (name.endsWith("/")) continue;               // a folder, not a file
    entries.set(name, { method, encrypted: (flags & 1) === 1, offset: localOffset, compressedSize, size });
  }
  return { bytes, view, entries };
}

export async function readZipEntry(zip, name) {
  const entry = zip.entries.get(name);
  if (!entry) return null;
  if (entry.encrypted) throw new Error(`"${name}" in the zip archive is encrypted.`);
  const { view, bytes } = zip;
  if (view.getUint32(entry.offset, true) !== LOCAL_ENTRY) {
    throw new Error(`The zip archive is damaged (entry "${name}").`);
  }
  const start = entry.offset + 30 + view.getUint16(entry.offset + 26, true) +
                view.getUint16(entry.offset + 28, true);
  const data = bytes.subarray(start, start + entry.compressedSize);
  if (entry.method === 0) return data;
  if (entry.method === 8) return inflate(data, "deflate-raw");
  throw new Error(`"${name}" in the zip archive uses a compression method the viewer does not read.`);
}
