'use strict';

/**
 * Browser-native package verifier and Ready-to-Copy ZIP assembler for CIC Hub Web App.
 * It never writes a stick itself: Chrome and Edge on Windows refuse some of our file names (user, 2026-12-31: only ZIPs).
 *
 * Security & Integrity guarantees matching Electron PackBuilder:
 * - Strict HTTPS-only downloads from signed URLs (no custom headers to avoid Storage CORS preflight)
 * - Mandatory SHA-256 verification on every downloaded ZIP & picture before use
 * - Anti-ZIP-slip validation + CRC-32 checks via CicZipCodec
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

  const PICTURE_TYPES = {
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
  };

  const PICTURE_CACHE = 'cichub_pictures_v1';

  // The car starts an installer only when it finds copie_scr.sh, and lists an app only when it finds app.meta.
  // They come last in the ZIP, so a stick that was pulled out early does nothing in the car.
  const START_FILE = /^copie_scr\.sh$|(^|\/)app\.meta$/;

  function startFilesLast(entries) {
    return [entries.filter((e) => !START_FILE.test(e.name)), entries.filter((e) => START_FILE.test(e.name))];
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

  const lines = (...parts) => parts.flat().join('\r\n') + '\r\n';

  /** What must be seen on the stick, read from the files themselves. */
  function topOfStick(entries) {
    const folders = [...new Set(entries.filter((e) => e.name.includes('/')).map((e) => e.name.split('/')[0]))].sort();
    const files = entries.filter((e) => !e.name.includes('/')).map((e) => e.name).sort();
    return [...folders.map((n) => `      ${n.padEnd(20)}(a folder)`), ...files.map((n) => `      ${n}`), '      README.txt'];
  }

  const README_TITLES = {
    flash: 'CUSTOM APPS FLASH, STEP 1',
    apps: 'CUSTOM APPS, STEP 2: THE APPS',
    uninstall: 'UNINSTALL CUSTOM APPS',
  };

  const README_IN_THE_CAR = {
    flash: [
      '1. REMOTE_HMI must be active in the coding of the CIC (see How To in CIC Hub).',
      '2. Start the engine and keep it running until the end.',
      '3. Wait about 20 seconds after the CIC has started.',
      '4. Plug the stick into the USB port in the GLOVEBOX, not the one in the armrest.',
      '5. Wait until the installer is done and the CIC restarts by itself.',
      '   Do not switch the car off and do not take the stick out before that.',
      '6. Take the stick out as soon as the CIC restarts.',
      '7. Open Vehicle Information > Custom Apps once.',
      '',
      'Then download the apps from the App Store of CIC Hub (step 2).',
      'If you only updated the Flash, install the apps again too.',
    ],
    apps: [
      'Custom Apps Flash (step 1) must already be in the car.',
      '',
      '1. Plug the stick into the USB port in the GLOVEBOX, not the one in the armrest.',
      '2. Open Vehicle Information > Custom Apps > Manage Apps > Install.',
      '3. Choose the apps. Do not take the stick out while they install.',
      '4. When it is done, take the stick out and restart the CIC',
      '   (hold the volume button for about 30 seconds).',
    ],
    uninstall: [
      '1. Start the engine and keep it running until the end.',
      '2. Wait about 20 seconds after the CIC has started.',
      '3. Plug the stick into the USB port in the GLOVEBOX, not the one in the armrest.',
      '4. Wait until it is done and the CIC restarts by itself.',
      '   Do not switch the car off and do not take the stick out before that.',
      '5. Take the stick out as soon as the CIC restarts.',
      '',
      'This removes Custom Apps, the license and all the apps from the car.',
    ],
  };

  /** README.txt of a ZIP: how the files get on the stick, and what to do in the car. Plain ASCII, for every editor. */
  function stickReadme(kind, entries, { vinEnd = '', apps = [] } = {}) {
    const title = README_TITLES[kind];
    return lines(
      title,
      '='.repeat(title.length),
      '',
      vinEnd ? [`Only for the car with the VIN ending in ${vinEnd}.`, ''] : [],
      apps.length ? ['Apps in this ZIP:', ...apps.map((a) => `  - ${a}`), ''] : [],
      'PUT THE FILES ON THE USB STICK',
      '1. Use a stick of 4 to 32 GB, formatted as FAT32 (MBR).',
      '2. The stick must be empty. Delete everything that is on it.',
      '3. Unpack the ZIP on your computer.',
      '4. Open the unpacked folder, select everything in it and copy it to the stick.',
      '   Do not copy the ZIP itself, and do not put the files into another folder.',
      '5. When you open the stick, you must see this:',
      '',
      topOfStick(entries),
      '',
      '6. Eject the stick before you pull it out of the computer.',
      '',
      'IN THE CAR',
      README_IN_THE_CAR[kind],
      '',
      'Nothing happens in the car? Look at the stick again: is it FAT32 (MBR), and do you',
      'see the files above as soon as you open it? Put it in after the CIC has started,',
      'not before.',
      '',
      'Help: tbogdane.co@gmail.com'
    ).replace(/[^\x20-\x7e\r\n]/g, '?');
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

    /** Every download is a ZIP. `readme` = { kind, vinEnd, apps } puts README.txt in front of the files. */
    async deliverZip({ entries, zipFilename, readme = null, onStep }) {
      const emit = (pct, message) => onStep && onStep({ pct, message });
      const files = startFilesLast(entries).flat();
      if (readme) {
        files.unshift({ name: 'README.txt', data: new TextEncoder().encode(stickReadme(readme.kind, entries, readme)) });
      }
      emit(85, `Building ready-to-copy archive (${zipFilename})...`);
      const zipBytes = await zipApi.writeZip(files, { compress: true });
      emit(95, `Downloading ${zipFilename}...`);
      this._downloadZipBytes(zipFilename, zipBytes);
      emit(100, `Ready! Downloaded ${zipFilename} (${files.length} files).`);
      return {
        deliveryMode: 'zip',
        zipFilename,
        zipBytesLength: zipBytes.byteLength,
        targetDir: zipFilename,
        filesWritten: files.length,
      };
    }
  }

  return {
    STICK_APPS_DIR,
    assertSafeDownloadUrl,
    findUrl,
    findPictureInCatalog,
    withChosenVersions,
    stripDownloadUrls,
    sanitizePaidCatalogForRenderer,
    stickReadme,
    WebUsbService,
  };
});
