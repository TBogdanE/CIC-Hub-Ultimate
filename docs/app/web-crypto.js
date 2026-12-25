'use strict';

/**
 * Browser & Node compatible crypto and license format helpers for CIC Hub Web.
 * Mirrors src/main/license-crypto.js (CLIC 152-byte binary format + VIN17 validation).
 */
(function initWebCrypto(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  if (root && typeof root === 'object') {
    root.CicWebCrypto = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function buildWebCrypto() {
  const VIN17_RE = /^[A-HJ-NPR-Z0-9]{17}$/;
  const LICENSE_MAGIC = new Uint8Array([0x43, 0x4c, 0x49, 0x43]); // "CLIC"
  const LICENSE_TOTAL_LEN = 152;

  function normalizeVin17(raw) {
    const clean = String(raw || '')
      .trim()
      .toUpperCase()
      .replace(/[\s-]+/g, '');
    if (!VIN17_RE.test(clean)) {
      throw new Error('VIN must be exactly 17 characters (A-Z excluding I, O, Q, and digits 0-9).');
    }
    return clean;
  }

  function bytesToHex(bytes) {
    const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    let hex = '';
    for (let i = 0; i < data.length; i++) {
      hex += data[i].toString(16).padStart(2, '0');
    }
    return hex;
  }

  async function sha256Hex(input) {
    const data = input instanceof Uint8Array ? input : new Uint8Array(input);
    const subtle = globalThis.crypto && globalThis.crypto.subtle;
    if (!subtle) {
      throw new Error('Web Crypto API (HTTPS context) is required for SHA-256 verification.');
    }
    const digest = await subtle.digest('SHA-256', data);
    return bytesToHex(new Uint8Array(digest));
  }

  function base64ToBytes(b64) {
    const clean = String(b64 || '').trim();
    if (!clean) return new Uint8Array(0);
    if (typeof atob === 'function') {
      const bin = atob(clean);
      const out = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
      return out;
    }
    if (typeof Buffer === 'function') {
      return new Uint8Array(Buffer.from(clean, 'base64'));
    }
    throw new Error('Base64 decoder unavailable.');
  }

  function validateLicenseBytes(input) {
    const bytes = input instanceof Uint8Array ? input : new Uint8Array(input || 0);
    if (bytes.byteLength !== LICENSE_TOTAL_LEN) return false;
    for (let i = 0; i < 4; i++) {
      if (bytes[i] !== LICENSE_MAGIC[i]) return false;
    }
    return true;
  }

  return {
    VIN17_RE,
    LICENSE_MAGIC,
    LICENSE_TOTAL_LEN,
    normalizeVin17,
    bytesToHex,
    sha256Hex,
    base64ToBytes,
    validateLicenseBytes,
  };
});
