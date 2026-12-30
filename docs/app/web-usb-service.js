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

  // The only things "Clean" may delete. A browser cannot tell a USB stick from any other folder,
  // so a folder with anything else in it is never cleaned or written to.
  const CLEANABLE_ITEMS = new Set(
    [...STALE_CIC_ARTIFACTS, 'CIC_COMPATIBILITY_REPORT.txt'].map((n) => n.toLowerCase())
  );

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
    '.ds_store',
  ]);

  const PICTURE_TYPES = {
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
  };

  const PICTURE_CACHE = 'cichub_pictures_v1';

  // The car starts an installer only when it finds copie_scr.sh, and lists an app only when it finds app.meta.
  // They are written last, so a stick that was pulled out early does nothing in the car.
  const START_FILE = /^copie_scr\.sh$|(^|\/)app\.meta$/;

  function startFilesLast(entries) {
    return [entries.filter((e) => !START_FILE.test(e.name)), entries.filter((e) => START_FILE.test(e.name))];
  }

  /** May "Clean" delete it? "x.crswap" is what the browser leaves behind when x was not finished. */
  function isCleanable(lower) {
    return CLEANABLE_ITEMS.has(lower.replace(/\.crswap$/, ''));
  }

  /**
   * Chrome and Edge refuse some names in a picked folder, on Windows for example everything that ends in .manifest,
   * .cfg, .dll or .ini ("Name is not allowed"). No other stick helps, a ZIP does.
   */
  function isRefusedName(err) {
    return err?.name === 'TypeError' && /name is not allowed/i.test(String(err.message));
  }

  /** What went wrong on the stick, in words. Other errors stay as they are. */
  function stickError(err) {
    const texts = {
      QuotaExceededError: 'The USB stick is full. Use an empty stick.',
      NotFoundError:
        'The USB stick was taken out or stopped answering. Put it back, select it again and write it again before you use it in the car.',
      NotReadableError: 'The USB stick does not answer properly. Try again with another stick.',
      InvalidStateError: 'The USB stick changed while it was written. Select it again and write it again.',
      NoModificationAllowedError:
        'A file on the USB stick is in use, or the stick is locked. Close other windows that use it and try again.',
      NotAllowedError: 'The browser may no longer write to this folder. Select the USB stick again and allow the changes.',
    };
    const text = texts[err?.name];
    return text ? new Error(text, { cause: err }) : err;
  }

  /** The download link of a file, wherever the catalog lists it. */
  function findUrl(catalog, filename) {
    const apps = catalog?.apps || [];
    const all = [
      catalog?.flashCore,
      catalog?.hddRuntime,
      catalog?.compatibilityCheck,
      ...(catalog?.maintenanceTools || []),
      ...apps,
      ...apps.flatMap((a) => a.versions || []),
    ];
    return all.find((p) => p?.filename === filename)?.url || null;
  }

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

  /** Files the operating system adds by itself ("._x" = macOS copies of file attributes). */
  function isIgnoredItem(lower) {
    return IGNORED_OS_VOLUME_ITEMS.has(lower) || lower.startsWith('._');
  }

  async function inspectDirectoryHandle(dirHandle) {
    const visibleItems = [];
    const unsafeMarkers = [];
    const foreignItems = [];
    for await (const [name] of dirHandle.entries()) {
      const lower = String(name || '').toLowerCase();
      if (FORBIDDEN_SYSTEM_MARKERS.has(lower)) {
        unsafeMarkers.push(name);
      }
      if (isIgnoredItem(lower)) continue;
      visibleItems.push(name);
      if (!isCleanable(lower)) foreignItems.push(name);
    }
    return {
      name: dirHandle.name || 'USB Drive',
      itemCount: visibleItems.length,
      isEmpty: visibleItems.length === 0,
      sampleItems: visibleItems.slice(0, 6),
      looksUnsafeSystemDir: unsafeMarkers.length > 0,
      unsafeMarkers: unsafeMarkers.slice(0, 4),
      hasForeignItems: foreignItems.length > 0,
      foreignItems: foreignItems.slice(0, 6),
    };
  }

  /** Throws unless the folder is empty or holds only files made by CIC Hub. */
  async function assertOnlyCicFiles(dirHandle) {
    const info = await inspectDirectoryHandle(dirHandle);
    if (info.looksUnsafeSystemDir) {
      throw new Error(
        `Safety block: "${info.name}" looks like a system or personal folder (${info.unsafeMarkers.join(', ')}). Select your removable USB drive root instead.`
      );
    }
    if (info.hasForeignItems) {
      throw new Error(
        `Safety block: "${info.name}" contains files that are not from CIC Hub (${info.foreignItems.join(', ')}). Nothing was deleted. Use an empty USB stick, or empty it yourself first.`
      );
    }
    return info;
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
    await assertOnlyCicFiles(dirHandle);
    const names = [];
    for await (const [name] of dirHandle.entries()) names.push(name);
    for (const name of names) {
      if (isCleanable(String(name).toLowerCase())) await removeDirectoryEntrySafe(dirHandle, name);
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

  async function removeFileInHandle(rootHandle, relPath) {
    const parts = relPath.split('/');
    let dir = rootHandle;
    for (const part of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(part, { create: false });
    await dir.removeEntry(parts[parts.length - 1]);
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
      // The limit is for silence, not for the whole file: slow internet may take minutes
      let timer = setTimeout(() => controller.abort(), timeoutMs);
      const stillAlive = () => {
        clearTimeout(timer);
        timer = setTimeout(() => controller.abort(), timeoutMs);
      };
      let bytes;
      try {
        // Keep request simple (no custom headers) so Supabase Storage signed URLs never fail CORS preflight
        const res = await this.fetchImpl(safeUrl, {
          method: 'GET',
          cache: 'no-store',
          signal: controller.signal,
        });
        if (!res.ok) {
          throw Object.assign(new Error(`HTTP ${res.status} while downloading ${pkg.filename}.`), { status: res.status });
        }
        stillAlive();

        const total = Number(res.headers && res.headers.get('content-length')) || 0;
        if (res.body && typeof res.body.getReader === 'function') {
          const reader = res.body.getReader();
          const chunks = [];
          let received = 0;
          try {
            while (true) {
              const { value, done } = await reader.read();
              if (done) break;
              stillAlive();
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
          throw Object.assign(new Error('The download stopped. Check your internet connection and try again.'), { network: true });
        }
        if (err instanceof TypeError) {
          throw Object.assign(new Error('The download failed. Check your internet connection and try again.', { cause: err }), {
            network: true,
          });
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

    /**
     * fetchVerifiedBytes with a second try. The links live 60 seconds, so on slow internet the last ones expire
     * while the first files download. freshUrl(filename) gives a new link.
     */
    async fetchVerifiedBytesFresh(pkg, { freshUrl, onRetry, ...options } = {}) {
      try {
        return await this.fetchVerifiedBytes(pkg, options);
      } catch (err) {
        const expired = [400, 401, 403].includes(err.status);
        if (!freshUrl || !(expired || err.network)) throw err;
        if (onRetry && err.network) onRetry();
        const url = await freshUrl(pkg.filename);
        if (!url) throw new Error('The App Store was updated a moment ago. Refresh it and try again.');
        return await this.fetchVerifiedBytes({ ...pkg, url }, options);
      }
    }

    /**
     * The browser keeps the store pictures between visits, or every visit downloads all of them again. They are the same
     * for everybody and carry their hash in the name. Apps and licenses are never kept.
     */
    async _pictureBytes(media) {
      let cache = null;
      try {
        cache = await globalThis.caches.open(PICTURE_CACHE);
        const kept = await cache.match(`/${media.filename}`);
        const bytes = kept && new Uint8Array(await kept.arrayBuffer());
        if (bytes && (await cryptoApi.sha256Hex(bytes)) === String(media.sha256).toLowerCase()) return bytes;
      } catch {
        // No storage here, for example in a private window
      }
      const { bytes } = await this.fetchVerifiedBytes(media);
      if (cache) await cache.put(`/${media.filename}`, new Response(bytes)).catch(() => {});
      return bytes;
    }

    async fetchPictureObjectUrl(media, mime) {
      const bytes = await this._pictureBytes(media);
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
      freshUrl = null,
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
      const { bytes: zipBytes, origin } = await this.fetchVerifiedBytesFresh(pkg, {
        freshUrl,
        onRetry: () => emit(undefined, 'The connection is slow, trying again...'),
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

    async assembleMultiAppHddPack({ catalog, selectedAppIds, freshUrl = null, onStep }) {
      const emit = (pct, message) => onStep && onStep({ pct, message });
      const again = { freshUrl, onRetry: () => emit(undefined, 'The connection is slow, trying again...') };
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
      const runtimeRes = await this.fetchVerifiedBytesFresh(catalog.hddRuntime, again);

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
        const appRes = await this.fetchVerifiedBytesFresh(app, again);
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
        const zipBytes = await zipApi.writeZip(startFilesLast(entries).flat(), { compress: true });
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
        await assertOnlyCicFiles(dirHandle);

        const parts = startFilesLast(entries);
        try {
          if (target && target.allowAutoClean) {
            emit(76, `Cleaning ${dirHandle.name || 'USB folder'}...`);
            await cleanDirectoryHandle(dirHandle);
          } else if (cleanStale) {
            emit(78, 'Removing old CIC installer files...');
            await clearStaleCicArtifactsInHandle(dirHandle);
          }

          emit(82, `Writing ${entries.length} files to ${dirHandle.name || 'USB folder'}...`);
          let done = 0;
          for (const part of parts) {
            for (const entry of part) {
              await writeFileInHandle(dirHandle, entry.name, entry.data);
              if (++done % 4 === 0) emit(82 + Math.round((done / entries.length) * 12), `Writing ${entry.name}...`);
            }
            if (!verifyReadBack) continue;
            for (const entry of part) {
              const expected = await cryptoApi.sha256Hex(entry.data);
              const actual = await cryptoApi.sha256Hex(await readFileFromHandle(dirHandle, entry.name));
              if (actual !== expected) {
                throw new Error(`USB read-back verification failed for ${entry.name}. Try a different USB stick.`);
              }
            }
          }
          if (verifyReadBack) emit(97, 'Every file was read back and is correct.');
        } catch (err) {
          for (const entry of parts[1]) {
            await removeFileInHandle(dirHandle, entry.name).catch(() => {}); // the stick may be gone
          }
          if (isRefusedName(err)) {
            await clearStaleCicArtifactsInHandle(dirHandle).catch(() => {});
            emit(84, 'This browser may not write one of the files. You get a ZIP instead.');
            return this.deliverEntries({ entries, target: { mode: 'zip' }, zipFilename, onStep });
          }
          throw stickError(err);
        }

        const label = dirHandle.name || 'USB Drive';
        emit(100, `Ready! ${entries.length} files written${verifyReadBack ? ' and verified' : ''} on ${label}.`);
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
    findUrl,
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
