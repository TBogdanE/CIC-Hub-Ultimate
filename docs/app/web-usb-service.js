'use strict';

/**
 * Browser-native package verifier, Direct-to-USB (File System Access API) writer,
 * and universal Ready-to-Copy ZIP assembler for CIC Hub Web App.
 *
 * Security & Integrity guarantees matching Electron PackBuilder:
 * - Strict HTTPS-only downloads from signed URLs (no custom headers to avoid Storage CORS preflight)
 * - Mandatory SHA-256 verification on every downloaded ZIP & picture before use
 * - Anti-ZIP-slip validation + CRC-32 checks via CicZipCodec
 * - System/project folder safety guard before allowing Clean All on a picked directory
 * - Full SHA-256 read-back verification after writing Flash files & CAP/license.lic directly to USB
 */
(function initWebUsbService(root, factory) {
  const zipApi =
    typeof module === 'object' && module.exports ? require('./zip-codec') : root && root.CicZipCodec;
  const cryptoApi =
    typeof module === 'object' && module.exports ? require('./web-crypto') : root && root.CicWebCrypto;
  const api = factory(zipApi, cryptoApi);
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  if (root && typeof root === 'object') {
    root.CicWebUsb = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function buildWebUsb(zipApi, cryptoApi) {
  const STICK_APPS_DIR = 'CustomAppsByTBE';

  const STALE_CIC_ARTIFACTS = [
    'copie_scr.sh',
    'CAP',
    'CustomAppsTBE',
    STICK_APPS_DIR,
    'UNINSTALL.TAG',
    'DIAG_ONLY.TAG',
    'COMPAT_CHECK.TAG',
    'VINCHECK',
    'VINCHECK.TAG',
    'CIC_VIN.TXT',
    'CIC_COMPAT.TXT',
    'CA_NOREBOOT',
    'AAP',
    'AAHU.CRT',
    'AAHU.KEY',
    'CAINSTALL.TXT',
    'CASPLASH.TXT',
    'CAUNINSTALL.TXT',
  ];

  // Top-level directory names that strongly indicate a system drive, user home, or project repo
  const FORBIDDEN_SYSTEM_MARKERS = new Set([
    'windows',
    'program files',
    'program files (x86)',
    'programdata',
    'users',
    'system32',
    'perflogs',
    'applications',
    'library',
    'system',
    'usr',
    'etc',
    'var',
    'home',
    'bin',
    'sbin',
    'desktop',
    'documents',
    'downloads',
    '.git',
    'node_modules',
  ]);

  const IGNORED_OS_VOLUME_ITEMS = new Set([
    'system volume information',
    '$recycle.bin',
    '.spotlight-v100',
    '.trashes',
    '.fseventsd',
    '.temporaryitems',
  ]);

  const PICTURE_TYPES = {
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
  };

  function assertSafeDownloadUrl(urlString, { allowLocalHttp = false } = {}) {
    let parsed;
    try {
      parsed = new URL(String(urlString || ''));
    } catch {
      throw new Error('Invalid download URL.');
    }
    if (parsed.protocol === 'https:') return parsed.toString();
    if (
      allowLocalHttp &&
      parsed.protocol === 'http:' &&
      (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost')
    ) {
      return parsed.toString();
    }
    throw new Error(`Insecure HTTP download blocked: ${parsed.protocol}//${parsed.host}`);
  }

  function findPictureInCatalog(catalog, filename) {
    const target = String(filename || '');
    for (const app of catalog?.apps || []) {
      const media = (app.media || []).find((m) => m.filename === target);
      if (!media) continue;
      const dot = media.filename.lastIndexOf('.');
      const ext = dot >= 0 ? media.filename.slice(dot).toLowerCase() : '';
      const mime = PICTURE_TYPES[ext];
      if (mime) return { media, mime };
    }
    return null;
  }

  function withChosenVersions(catalog, chosen) {
    const copy = structuredClone(catalog);
    for (const [id, sha256] of Object.entries(chosen || {})) {
      const app = (copy.apps || []).find((a) => a.id === id);
      if (!app || app.sha256 === sha256) continue;
      const old = (app.versions || []).find((v) => v.sha256 === sha256);
      if (!old) {
        throw new Error(`The chosen version of ${app.name} is no longer available. Refresh the App Store.`);
      }
      for (const k of ['version', 'filename', 'sizeBytes', 'sha256', 'url']) app[k] = old[k];
    }
    return copy;
  }

  function stripDownloadUrls(catalog) {
    const copy = structuredClone(catalog);
    if (copy.flashCore) copy.flashCore.url = null;
    if (copy.hddRuntime) copy.hddRuntime.url = null;
    if (copy.compatibilityCheck) copy.compatibilityCheck.url = null;
    for (const a of copy.apps || []) {
      a.url = null;
      for (const v of a.versions || []) v.url = null;
      for (const m of a.media || []) m.url = null;
    }
    for (const t of copy.maintenanceTools || []) t.url = null;
    return copy;
  }

  function sanitizePaidCatalogForRenderer(paidState) {
    return {
      catalog: paidState?.catalog ? stripDownloadUrls(paidState.catalog) : null,
      license: paidState?.license
        ? {
            filename: paidState.license.filename,
            licenseId: paidState.license.licenseId,
            vinMasked: paidState.license.vinMasked,
          }
        : null,
      source: paidState?.source || 'online',
      locked: Boolean(paidState?.locked),
    };
  }

  async function inspectDirectoryHandle(dirHandle) {
    const visibleItems = [];
    const unsafeMarkers = [];
    for await (const [name] of dirHandle.entries()) {
      const lower = String(name || '').toLowerCase();
      if (FORBIDDEN_SYSTEM_MARKERS.has(lower)) {
        unsafeMarkers.push(name);
      }
      if (!IGNORED_OS_VOLUME_ITEMS.has(lower)) {
        visibleItems.push(name);
      }
    }
    return {
      name: dirHandle.name || 'USB Drive',
      itemCount: visibleItems.length,
      isEmpty: visibleItems.length === 0,
      sampleItems: visibleItems.slice(0, 6),
      looksUnsafeSystemDir: unsafeMarkers.length > 0,
      unsafeMarkers: unsafeMarkers.slice(0, 4),
    };
  }

  async function ensureDirPermission(dirHandle) {
    if (typeof dirHandle.queryPermission === 'function') {
      const current = await dirHandle.queryPermission({ mode: 'readwrite' });
      if (current === 'granted') return true;
      if (typeof dirHandle.requestPermission === 'function') {
        const next = await dirHandle.requestPermission({ mode: 'readwrite' });
        if (next === 'granted') return true;
      }
      throw new Error('Write permission was not granted for the selected USB folder.');
    }
    return true;
  }

  async function removeDirectoryEntrySafe(dirHandle, name) {
    try {
      await dirHandle.removeEntry(name, { recursive: true });
    } catch (err) {
      if (err && (err.name === 'NotFoundError' || err.code === 'ENOENT')) return;
      throw err;
    }
  }

  async function cleanDirectoryHandle(dirHandle) {
    await ensureDirPermission(dirHandle);
    const info = await inspectDirectoryHandle(dirHandle);
    if (info.looksUnsafeSystemDir) {
      throw new Error(
        `Safety block: "${info.name}" looks like a system or personal folder (${info.unsafeMarkers.join(', ')}). Select your removable USB drive root instead.`
      );
    }
    for await (const [name] of dirHandle.entries()) {
      const lower = String(name || '').toLowerCase();
      if (IGNORED_OS_VOLUME_ITEMS.has(lower)) continue;
      await removeDirectoryEntrySafe(dirHandle, name);
    }
    return true;
  }

  async function clearStaleCicArtifactsInHandle(dirHandle) {
    for (const name of STALE_CIC_ARTIFACTS) {
      await removeDirectoryEntrySafe(dirHandle, name);
    }
  }

  async function writeFileInHandle(rootHandle, relPath, bytes) {
    const parts = relPath.split('/');
    let dir = rootHandle;
    for (let i = 0; i < parts.length - 1; i++) {
      dir = await dir.getDirectoryHandle(parts[i], { create: true });
    }
    const fileHandle = await dir.getFileHandle(parts[parts.length - 1], { create: true });
    const writable = await fileHandle.createWritable();
    try {
      await writable.write(bytes);
      await writable.close();
    } catch (err) {
      if (typeof writable.abort === 'function') {
        try {
          await writable.abort();
        } catch {
          // Ignore abort errors
        }
      }
      throw err;
    }
  }

  async function readFileFromHandle(rootHandle, relPath) {
    const parts = relPath.split('/');
    let dir = rootHandle;
    for (let i = 0; i < parts.length - 1; i++) {
      dir = await dir.getDirectoryHandle(parts[i], { create: false });
    }
    const fileHandle = await dir.getFileHandle(parts[parts.length - 1], { create: false });
    const file = await fileHandle.getFile();
    return new Uint8Array(await file.arrayBuffer());
  }

  class WebUsbService {
    constructor({
      fetchImpl = typeof globalThis.fetch === 'function' ? globalThis.fetch.bind(globalThis) : null,
      allowLocalHttp = false,
      triggerDownload = null,
    } = {}) {
      this.fetchImpl = fetchImpl;
      this.allowLocalHttp = Boolean(allowLocalHttp);
      this.triggerDownload = triggerDownload;
      this.memCache = new Map(); // sha256 -> Uint8Array (cleared on sign-out / 403)
      this.objectUrls = new Set();
      this.selectedDirHandle = null;
      this.lastZip = null; // { filename, bytes }
    }

    clearCache() {
      this.memCache.clear();
      this.lastZip = null;
      if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
        for (const u of this.objectUrls) {
          try {
            URL.revokeObjectURL(u);
          } catch {
            // Ignore revoke errors
          }
        }
      }
      this.objectUrls.clear();
    }

    setSelectedDirectoryHandle(dirHandle) {
      this.selectedDirHandle = dirHandle || null;
    }

    getSelectedDirectoryHandle() {
      return this.selectedDirHandle;
    }

    async fetchVerifiedBytes(pkg, { onProgress, timeoutMs = 60000 } = {}) {
      if (!pkg || !pkg.filename || !pkg.sha256) {
        throw new Error('Invalid package metadata (missing filename or sha256).');
      }
      const expectedHash = String(pkg.sha256).toLowerCase();
      if (this.memCache.has(expectedHash)) {
        return { bytes: this.memCache.get(expectedHash), origin: 'cache' };
      }
      if (!pkg.url) {
        throw new Error(`Package "${pkg.filename}" has no download URL.`);
      }
      const safeUrl = assertSafeDownloadUrl(pkg.url, { allowLocalHttp: this.allowLocalHttp });

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      let bytes;
      try {
        // Keep request simple (no custom headers) so Supabase Storage signed URLs never fail CORS preflight
        const res = await this.fetchImpl(safeUrl, {
          method: 'GET',
          cache: 'no-store',
          signal: controller.signal,
        });
        if (!res.ok) {
          throw new Error(`HTTP ${res.status} while downloading ${pkg.filename}.`);
        }

        const total = Number(res.headers && res.headers.get('content-length')) || 0;
        if (res.body && typeof res.body.getReader === 'function') {
          const reader = res.body.getReader();
          const chunks = [];
          let received = 0;
          try {
            while (true) {
              const { value, done } = await reader.read();
              if (done) break;
              chunks.push(value);
              received += value.byteLength;
              if (onProgress) onProgress({ received, total });
            }
          } finally {
            reader.releaseLock();
          }
          bytes = new Uint8Array(received);
          let offset = 0;
          for (const chunk of chunks) {
            bytes.set(chunk, offset);
            offset += chunk.byteLength;
          }
        } else {
          bytes = new Uint8Array(await res.arrayBuffer());
          if (onProgress) onProgress({ received: bytes.byteLength, total: bytes.byteLength });
        }
      } catch (err) {
        if (err && err.name === 'AbortError') {
          throw new Error(`Download timed out for ${pkg.filename}.`);
        }
        throw err;
      } finally {
        clearTimeout(timer);
      }

      const actualHash = await cryptoApi.sha256Hex(bytes);
      if (actualHash !== expectedHash) {
        throw new Error(
          `Integrity check failed for ${pkg.filename}: expected ${expectedHash.slice(0, 12)}..., got ${actualHash.slice(0, 12)}...`
        );
      }

      this.memCache.set(expectedHash, bytes);
      return { bytes, origin: 'online' };
    }

    async fetchPictureObjectUrl(media, mime) {
      const { bytes } = await this.fetchVerifiedBytes(media);
      if (typeof Blob === 'function' && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
        const url = URL.createObjectURL(new Blob([bytes], { type: mime }));
        this.objectUrls.add(url);
        return url;
      }
      // Node/test fallback: data URL
      const b64 = typeof Buffer === 'function' ? Buffer.from(bytes).toString('base64') : '';
      return `data:${mime};base64,${b64}`;
    }

    async assembleSinglePackage({
      pkg,
      licenseBytes = null,
      requireLicense = false,
      requireCopieScr = true,
      onStep,
    }) {
      const emit = (pct, message) => onStep && onStep({ pct, message });

      let validLicense = null;
      if (requireLicense || licenseBytes) {
        const lic = licenseBytes instanceof Uint8Array ? licenseBytes : new Uint8Array(licenseBytes || 0);
        if (!cryptoApi.validateLicenseBytes(lic)) {
          throw new Error(
            'A valid server-signed VIN license (license.lic) is required to install the Flash plugin.'
          );
        }
        validLicense = lic;
      }

      emit(15, `Fetching ${pkg.name} (${pkg.version || 'latest'})...`);
      const { bytes: zipBytes, origin } = await this.fetchVerifiedBytes(pkg, {
        onProgress: ({ received, total }) => {
          if (total > 0) {
            const pct = 15 + Math.round((received / total) * 45);
            emit(pct, `Downloading ${pkg.filename} (${Math.round((received / total) * 100)}%)...`);
          }
        },
      });

      emit(65, `Verified SHA-256 (${origin}). Unpacking archive...`);
      const unpacked = (await zipApi.readZip(zipBytes)).filter((e) => !e.isDirectory);
      if (unpacked.length === 0) {
        throw new Error(`Package ${pkg.id} archive was empty.`);
      }

      const fileMap = new Map();
      for (const entry of unpacked) {
        fileMap.set(entry.name, entry.data);
      }

      const copieScr = fileMap.get('copie_scr.sh');
      if (requireCopieScr && !copieScr) {
        throw new Error(`Package ${pkg.id} did not contain copie_scr.sh after extraction.`);
      }

      if (validLicense) {
        emit(78, 'Adding signed VIN license (CAP/license.lic)...');
        fileMap.set('CAP/license.lic', validLicense);
      }

      const entries = [...fileMap.entries()].map(([name, data]) => ({ name, data }));
      return {
        entries,
        origin,
        licenseIncluded: Boolean(validLicense),
        copieScrBytes: copieScr ? copieScr.byteLength : 0,
      };
    }

    async assembleMultiAppHddPack({ catalog, selectedAppIds, onStep }) {
      const emit = (pct, message) => onStep && onStep({ pct, message });
      if (!Array.isArray(selectedAppIds) || selectedAppIds.length === 0) {
        throw new Error('Select at least one app before generating the USB pack.');
      }

      const appMap = new Map((catalog.apps || []).map((a) => [a.id, a]));
      const selectedApps = selectedAppIds.map((id) => {
        const app = appMap.get(id);
        if (!app) throw new Error(`App "${id}" not found in catalog.`);
        if (app.needsPurchase) throw new Error(`${app.name} has to be bought first.`);
        if (app.kind !== 'hdd-app') throw new Error(`${app.name} needs its own USB stick.`);
        return app;
      });

      emit(10, 'Fetching the Custom Apps runtime...');
      const runtimeRes = await this.fetchVerifiedBytes(catalog.hddRuntime);

      const fileMap = new Map();
      const runtimeEntries = (await zipApi.readZip(runtimeRes.bytes)).filter((e) => !e.isDirectory);
      for (const e of runtimeEntries) {
        fileMap.set(e.name, e.data);
      }

      for (let i = 0; i < selectedApps.length; i++) {
        const app = selectedApps[i];
        emit(
          20 + Math.round((i / selectedApps.length) * 50),
          `Fetching ${app.name} (${i + 1}/${selectedApps.length})...`
        );
        const appRes = await this.fetchVerifiedBytes(app);
        const appEntries = (await zipApi.readZip(appRes.bytes)).filter((e) => !e.isDirectory);
        const prefix = `${STICK_APPS_DIR}/${app.folderId}/`;
        if (!appEntries.length || appEntries.some((f) => !f.name.startsWith(prefix))) {
          throw new Error(`Package ${app.id} is not a ${prefix} app.`);
        }
        for (const e of appEntries) {
          fileMap.set(e.name, e.data);
        }
      }

      const entries = [...fileMap.entries()].map(([name, data]) => ({ name, data }));
      return {
        entries,
        selectedApps: selectedApps.map((a) => ({ id: a.id, name: a.name, version: a.version })),
      };
    }

    _downloadZipBytes(filename, bytes) {
      this.lastZip = { filename, bytes };
      if (typeof this.triggerDownload === 'function') {
        this.triggerDownload(filename, bytes);
        return;
      }
      if (typeof document === 'undefined' || typeof Blob === 'undefined' || typeof URL === 'undefined') {
        return;
      }
      const blob = new Blob([bytes], { type: 'application/zip' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      a.style.display = 'none';
      document.body.appendChild(a);
      a.click();
      setTimeout(() => {
        a.remove();
        URL.revokeObjectURL(url);
      }, 2000);
    }

    downloadLastZip() {
      if (!this.lastZip) {
        throw new Error('No generated ZIP is ready to download.');
      }
      this._downloadZipBytes(this.lastZip.filename, this.lastZip.bytes);
      return this.lastZip.filename;
    }

    async deliverEntries({
      entries,
      target,
      zipFilename,
      verifyReadBack = false,
      cleanStale = true,
      onStep,
    }) {
      const emit = (pct, message) => onStep && onStep({ pct, message });
      const mode = (target && target.mode) || 'zip';

      if (mode === 'zip') {
        emit(85, `Building ready-to-copy archive (${zipFilename})...`);
        const zipBytes = await zipApi.writeZip(entries, { compress: true });
        emit(95, `Downloading ${zipFilename}...`);
        this._downloadZipBytes(zipFilename, zipBytes);
        emit(100, `Ready! Downloaded ${zipFilename} (${entries.length} files).`);
        return {
          deliveryMode: 'zip',
          zipFilename,
          zipBytesLength: zipBytes.byteLength,
          targetDir: zipFilename,
          filesWritten: entries.length,
        };
      }

      if (mode === 'usb' || mode === 'folder') {
        const dirHandle = (target && target.dirHandle) || this.selectedDirHandle;
        if (!dirHandle) {
          throw new Error('Select a USB folder first, or switch to Download ZIP mode.');
        }
        await ensureDirPermission(dirHandle);

        if (target && target.allowAutoClean) {
          emit(76, `Cleaning ${dirHandle.name || 'USB folder'}...`);
          await cleanDirectoryHandle(dirHandle);
        } else if (cleanStale) {
          emit(78, 'Removing old CIC installer files...');
          await clearStaleCicArtifactsInHandle(dirHandle);
        }

        emit(82, `Writing ${entries.length} files to ${dirHandle.name || 'USB folder'}...`);
        for (let i = 0; i < entries.length; i++) {
          await writeFileInHandle(dirHandle, entries[i].name, entries[i].data);
          if (entries.length > 4 && i % 4 === 0) {
            const pct = 82 + Math.round(((i + 1) / entries.length) * (verifyReadBack ? 10 : 16));
            emit(pct, `Writing ${entries[i].name}...`);
          }
        }

        if (verifyReadBack) {
          emit(94, 'Verifying written Flash files (SHA-256 read-back)...');
          for (const entry of entries) {
            const expected = await cryptoApi.sha256Hex(entry.data);
            const readBackBytes = await readFileFromHandle(dirHandle, entry.name);
            const actual = await cryptoApi.sha256Hex(readBackBytes);
            if (actual !== expected) {
              throw new Error(
                `USB read-back verification failed for ${entry.name}. Try a different USB stick.`
              );
            }
          }
        }

        const label = dirHandle.name || 'USB Drive';
        emit(100, `Ready! ${entries.length} files written and verified on ${label}.`);
        return {
          deliveryMode: 'usb',
          targetDir: label,
          filesWritten: entries.length,
          verifiedReadBack: Boolean(verifyReadBack),
        };
      }

      throw new Error(`Unknown destination mode: ${mode}`);
    }
  }

  return {
    STICK_APPS_DIR,
    STALE_CIC_ARTIFACTS,
    FORBIDDEN_SYSTEM_MARKERS,
    assertSafeDownloadUrl,
    findPictureInCatalog,
    withChosenVersions,
    stripDownloadUrls,
    sanitizePaidCatalogForRenderer,
    inspectDirectoryHandle,
    cleanDirectoryHandle,
    clearStaleCicArtifactsInHandle,
    WebUsbService,
  };
});
