'use strict';

/**
 * Self-contained, zero-dependency ZIP reader & writer for browsers and Node.js.
 * - Enforces anti-ZIP-slip path validation and zip-bomb size/entry limits.
 * - Verifies CRC-32 on every extracted entry.
 * - Supports STORE (method 0) and DEFLATE (method 8 via native Web Streams).
 */
(function initZipCodec(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  if (root && typeof root === 'object') {
    root.CicZipCodec = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function buildZipCodec() {
  const SIG_LOCAL = 0x04034b50;
  const SIG_CENTRAL = 0x02014b50;
  const SIG_EOCD = 0x06054b50;
  const FLAG_UTF8 = 0x0800;

  const textEncoder = new TextEncoder();
  const textDecoder = new TextDecoder('utf-8', { fatal: false });

  // Precomputed IEEE 802.3 CRC-32 table
  const CRC_TABLE = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    CRC_TABLE[i] = c >>> 0;
  }

  function crc32(bytes) {
    const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    let c = 0xffffffff;
    for (let i = 0; i < data.length; i++) {
      c = CRC_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
    }
    return (c ^ 0xffffffff) >>> 0;
  }

  function sanitizeZipPath(rawName, { allowDirectory = false } = {}) {
    const normalized = String(rawName || '').replace(/\\/g, '/');
    const isDir = normalized.endsWith('/');
    const trimmed = isDir ? normalized.slice(0, -1) : normalized;
    if (!trimmed) {
      if (allowDirectory && isDir) return { path: '', isDirectory: true };
      throw new Error(`Unsafe ZIP entry blocked: ${rawName}`);
    }
    if (trimmed.startsWith('/') || /^[A-Za-z]:/.test(trimmed)) {
      throw new Error(`Unsafe ZIP entry blocked: ${rawName}`);
    }
    if (/[\x00-\x1f\x7f]/.test(trimmed)) {
      throw new Error(`Unsafe ZIP entry blocked: ${rawName}`);
    }
    const parts = trimmed.split('/');
    for (const seg of parts) {
      if (!seg || seg === '.' || seg === '..') {
        throw new Error(`Unsafe ZIP entry blocked: ${rawName}`);
      }
    }
    return { path: parts.join('/'), isDirectory: isDir };
  }

  async function runStreamTransform(data, StreamCtor, format) {
    const stream = new StreamCtor(format);
    const writer = stream.writable.getWriter();
    const writePromise = writer
      .write(data)
      .then(() => writer.close())
      .catch((err) => ({ __writeErr: err }));
    const reader = stream.readable.getReader();
    const chunks = [];
    let total = 0;
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        chunks.push(value);
        total += value.byteLength;
      }
      const writeRes = await writePromise;
      if (writeRes && writeRes.__writeErr) {
        throw writeRes.__writeErr;
      }
    } catch (err) {
      await writePromise;
      throw err;
    } finally {
      reader.releaseLock();
    }
    const out = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      out.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return out;
  }

  async function inflateRaw(compressed) {
    if (typeof DecompressionStream !== 'function') {
      throw new Error('This browser does not support Web DecompressionStream (update your browser).');
    }
    return await runStreamTransform(compressed, DecompressionStream, 'deflate-raw');
  }

  async function deflateRaw(raw) {
    if (typeof CompressionStream !== 'function') {
      return null;
    }
    return await runStreamTransform(raw, CompressionStream, 'deflate-raw');
  }

  function findEocdOffset(view, length) {
    const minOffset = Math.max(0, length - 65557);
    for (let i = length - 22; i >= minOffset; i--) {
      if (view.getUint32(i, true) === SIG_EOCD) {
        const commentLen = view.getUint16(i + 20, true);
        if (i + 22 + commentLen === length) {
          return i;
        }
      }
    }
    return -1;
  }

  /**
   * Parses and extracts a ZIP archive in memory with strict safety checks.
   * Returns Array<{ name: string, isDirectory: boolean, data: Uint8Array }>.
   */
  async function readZip(input, { maxEntries = 2000, maxTotalBytes = 256 * 1024 * 1024 } = {}) {
    const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
    if (bytes.byteLength < 22) {
      throw new Error('Invalid ZIP archive (file too small).');
    }
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const eocdOffset = findEocdOffset(view, bytes.byteLength);
    if (eocdOffset < 0) {
      throw new Error('Invalid ZIP archive (End of Central Directory not found).');
    }

    const totalEntries = view.getUint16(eocdOffset + 10, true);
    const cdSize = view.getUint32(eocdOffset + 12, true);
    const cdOffset = view.getUint32(eocdOffset + 16, true);

    if (totalEntries > maxEntries) {
      throw new Error(`ZIP archive has too many entries (${totalEntries} > ${maxEntries}).`);
    }
    if (cdOffset + cdSize > bytes.byteLength) {
      throw new Error('Invalid ZIP archive (Central Directory out of bounds).');
    }

    const entries = [];
    let totalExtractedBytes = 0;
    let cursor = cdOffset;

    for (let i = 0; i < totalEntries; i++) {
      if (cursor + 46 > bytes.byteLength || view.getUint32(cursor, true) !== SIG_CENTRAL) {
        throw new Error('Invalid ZIP archive (corrupt Central Directory header).');
      }

      const flags = view.getUint16(cursor + 8, true);
      const method = view.getUint16(cursor + 10, true);
      const expectedCrc = view.getUint32(cursor + 16, true);
      const compSize = view.getUint32(cursor + 20, true);
      const uncompSize = view.getUint32(cursor + 24, true);
      const nameLen = view.getUint16(cursor + 28, true);
      const extraLen = view.getUint16(cursor + 30, true);
      const commentLen = view.getUint16(cursor + 32, true);
      const localOffset = view.getUint32(cursor + 42, true);

      if (flags & 0x0001) {
        throw new Error('Encrypted ZIP archives are not supported.');
      }

      const nameStart = cursor + 46;
      const nameEnd = nameStart + nameLen;
      if (nameEnd + extraLen + commentLen > bytes.byteLength) {
        throw new Error('Invalid ZIP archive (entry metadata out of bounds).');
      }
      const rawName = textDecoder.decode(bytes.subarray(nameStart, nameEnd));
      cursor = nameEnd + extraLen + commentLen;

      const { path: cleanPath, isDirectory } = sanitizeZipPath(rawName, { allowDirectory: true });
      if (isDirectory) {
        if (cleanPath) {
          entries.push({ name: cleanPath, isDirectory: true, data: new Uint8Array(0) });
        }
        continue;
      }

      totalExtractedBytes += uncompSize;
      if (totalExtractedBytes > maxTotalBytes) {
        throw new Error('ZIP archive exceeds maximum allowed uncompressed size.');
      }

      if (localOffset + 30 > bytes.byteLength || view.getUint32(localOffset, true) !== SIG_LOCAL) {
        throw new Error(`Invalid ZIP archive (corrupt local header for ${cleanPath}).`);
      }
      const localNameLen = view.getUint16(localOffset + 26, true);
      const localExtraLen = view.getUint16(localOffset + 28, true);
      const dataStart = localOffset + 30 + localNameLen + localExtraLen;
      const dataEnd = dataStart + compSize;
      if (dataEnd > bytes.byteLength) {
        throw new Error(`Invalid ZIP archive (compressed data truncated for ${cleanPath}).`);
      }

      const compSlice = bytes.subarray(dataStart, dataEnd);
      let fileData;
      if (method === 0) {
        fileData = compSlice.slice();
      } else if (method === 8) {
        fileData = await inflateRaw(compSlice);
      } else {
        throw new Error(`Unsupported ZIP compression method ${method} for ${cleanPath}.`);
      }

      if (fileData.byteLength !== uncompSize) {
        throw new Error(`ZIP size mismatch for ${cleanPath}.`);
      }
      const actualCrc = crc32(fileData);
      if (actualCrc !== expectedCrc) {
        throw new Error(`ZIP CRC-32 mismatch for ${cleanPath}.`);
      }

      entries.push({ name: cleanPath, isDirectory: false, data: fileData });
    }

    return entries;
  }

  function encodeDosDateTime(date = new Date()) {
    const year = Math.max(1980, Math.min(2107, date.getFullYear()));
    const dosDate = ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
    const dosTime = (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1);
    return { dosDate, dosTime };
  }

  function isLikelyExecutable(relPath) {
    const base = relPath.split('/').pop() || '';
    return /\.sh$/i.test(base) || /^(cap|telem)/i.test(base) || base === 'collector';
  }

  /**
   * Builds a standard ZIP archive from Array<{ name: string, data: Uint8Array }>.
   * Uses DEFLATE when smaller (via native CompressionStream), falling back cleanly to STORE.
   */
  async function writeZip(files, { compress = true, mtime = new Date() } = {}) {
    if (!Array.isArray(files) || files.length === 0) {
      throw new Error('Cannot build an empty ZIP archive.');
    }

    const { dosDate, dosTime } = encodeDosDateTime(mtime);
    const seen = new Set();
    const prepared = [];

    for (const item of files) {
      const { path: cleanPath, isDirectory } = sanitizeZipPath(item.name, { allowDirectory: false });
      if (isDirectory) continue;
      if (seen.has(cleanPath)) {
        throw new Error(`Duplicate ZIP entry: ${cleanPath}`);
      }
      seen.add(cleanPath);

      const rawData = item.data instanceof Uint8Array ? item.data : new Uint8Array(item.data);
      const nameBytes = textEncoder.encode(cleanPath);
      const crc = crc32(rawData);

      let method = 0;
      let payload = rawData;
      if (compress && rawData.byteLength >= 64) {
        try {
          const deflated = await deflateRaw(rawData);
          if (deflated && deflated.byteLength < rawData.byteLength) {
            method = 8;
            payload = deflated;
          }
        } catch {
          // Fall back cleanly to STORE
        }
      }

      prepared.push({
        cleanPath,
        nameBytes,
        method,
        crc,
        rawSize: rawData.byteLength,
        compSize: payload.byteLength,
        payload,
      });
    }

    // Calculate total output size
    let localTotal = 0;
    let cdTotal = 0;
    for (const e of prepared) {
      localTotal += 30 + e.nameBytes.byteLength + e.compSize;
      cdTotal += 46 + e.nameBytes.byteLength;
    }
    const out = new Uint8Array(localTotal + cdTotal + 22);
    const view = new DataView(out.buffer);

    let offset = 0;
    const localOffsets = [];

    // 1. Local file headers + file data
    for (const e of prepared) {
      localOffsets.push(offset);
      view.setUint32(offset, SIG_LOCAL, true);
      view.setUint16(offset + 4, 20, true); // version needed 2.0
      view.setUint16(offset + 6, FLAG_UTF8, true);
      view.setUint16(offset + 8, e.method, true);
      view.setUint16(offset + 10, dosTime, true);
      view.setUint16(offset + 12, dosDate, true);
      view.setUint32(offset + 14, e.crc, true);
      view.setUint32(offset + 18, e.compSize, true);
      view.setUint32(offset + 22, e.rawSize, true);
      view.setUint16(offset + 26, e.nameBytes.byteLength, true);
      view.setUint16(offset + 28, 0, true);
      out.set(e.nameBytes, offset + 30);
      offset += 30 + e.nameBytes.byteLength;
      out.set(e.payload, offset);
      offset += e.compSize;
    }

    // 2. Central Directory
    const cdStart = offset;
    for (let i = 0; i < prepared.length; i++) {
      const e = prepared[i];
      const extAttr = (isLikelyExecutable(e.cleanPath) ? 0o100755 : 0o100644) << 16;
      view.setUint32(offset, SIG_CENTRAL, true);
      view.setUint16(offset + 4, (3 << 8) | 20, true); // Unix + 2.0
      view.setUint16(offset + 6, 20, true);
      view.setUint16(offset + 8, FLAG_UTF8, true);
      view.setUint16(offset + 10, e.method, true);
      view.setUint16(offset + 12, dosTime, true);
      view.setUint16(offset + 14, dosDate, true);
      view.setUint32(offset + 16, e.crc, true);
      view.setUint32(offset + 20, e.compSize, true);
      view.setUint32(offset + 24, e.rawSize, true);
      view.setUint16(offset + 28, e.nameBytes.byteLength, true);
      view.setUint16(offset + 30, 0, true);
      view.setUint16(offset + 32, 0, true);
      view.setUint16(offset + 34, 0, true);
      view.setUint16(offset + 36, 0, true);
      view.setUint32(offset + 38, extAttr >>> 0, true);
      view.setUint32(offset + 42, localOffsets[i], true);
      out.set(e.nameBytes, offset + 46);
      offset += 46 + e.nameBytes.byteLength;
    }

    // 3. End of Central Directory
    view.setUint32(offset, SIG_EOCD, true);
    view.setUint16(offset + 4, 0, true);
    view.setUint16(offset + 6, 0, true);
    view.setUint16(offset + 8, prepared.length, true);
    view.setUint16(offset + 10, prepared.length, true);
    view.setUint32(offset + 12, cdTotal, true);
    view.setUint32(offset + 16, cdStart, true);
    view.setUint16(offset + 20, 0, true);

    return out;
  }

  return {
    crc32,
    sanitizeZipPath,
    readZip,
    writeZip,
  };
});
