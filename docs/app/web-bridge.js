'use strict';

/**
 * Web bridge implementing the exact `window.cicHub` contract from `src/main/preload.js`
 * so the shared renderer UI (`src/renderer/*`) runs 1:1 in any modern browser.
 *
 * Security notes:
 * - Signed Storage URLs and raw `license.lic` bytes stay inside this private closure
 *   and are never attached to `window`.
 * - Every paid build re-validates entitlements + fresh signed URLs live on the server.
 */
(function initWebBridge(root, factory) {
  const authMod =
    typeof module === 'object' && module.exports ? require('./web-auth-service') : root && root.CicWebAuth;
  const usbMod =
    typeof module === 'object' && module.exports ? require('./web-usb-service') : root && root.CicWebUsb;

  const api = factory(authMod, usbMod);
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else if (root && typeof root === 'object') {
    root.cicHub = api.createWebCicHubBridge();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function buildWebBridge(authMod, usbMod) {
  const APP_VERSION = '1.1.0';
  const SUPPORT_EMAIL = authMod.SUPPORT_EMAIL || 'tbogdane.co@gmail.com';

  const PROPOSAL_SUBJECT = 'My app for CIC Hub: [app name]';
  const PROPOSAL_BODY = `Hi,

I would like to have my app on CIC Hub.

App name:
What it does:
Status (idea / in progress / finished):
Tested in a car? (model, year, CIC software version):
Link to the files, pictures or video:
Free or paid:
My name or nickname, as shown in the store:

Anything else:
`;

  function buildProposalMailto() {
    const body = PROPOSAL_BODY.replace(/\n/g, '\r\n');
    return `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(PROPOSAL_SUBJECT)}&body=${encodeURIComponent(body)}`;
  }

  function filterPaidEcosystemCatalog(rawCatalog) {
    const copy = structuredClone(rawCatalog);
    copy.apps = (copy.apps || []).filter((a) => a.category === 'ecosystem');
    copy.maintenanceTools = (copy.maintenanceTools || []).filter(
      (t) => t.id === 'uninstall-custom-apps'
    );
    return copy;
  }

  function createWebCicHubBridge(options = {}) {
    const win = options.windowRef || (typeof window !== 'undefined' ? window : null);
    const openUrlFn =
      options.openUrl ||
      ((url) => {
        if (!win || typeof win.open !== 'function') return false;
        const w = win.open(url, '_blank', 'noopener,noreferrer');
        return Boolean(w);
      });

    let lastCatalogState = null;
    let catalogRefreshPromise = null;
    const progressListeners = new Set();

    function emitProgress(payload) {
      for (const fn of progressListeners) {
        try {
          fn(payload);
        } catch {
          // Ignore listener errors
        }
      }
    }

    const usbService = new usbMod.WebUsbService({
      fetchImpl: options.fetchImpl,
      allowLocalHttp: Boolean(options.allowLocalHttp),
      triggerDownload: options.triggerDownload,
    });

    const authService = new authMod.WebAuthService({
      supabaseUrl: options.supabaseUrl,
      supabaseAnonKey: options.supabaseAnonKey,
      localStorageRef: options.localStorageRef,
      sessionStorageRef: options.sessionStorageRef,
      fetchImpl: options.fetchImpl,
      onSessionInvalidated: () => {
        lastCatalogState = null;
        usbService.clearCache();
      },
    });

    function supportsDirectUsb() {
      return Boolean(win && typeof win.showDirectoryPicker === 'function');
    }

    async function requireFreshPaidCatalog() {
      if (!authService.isSignedIn()) {
        throw new Error('Sign in to your CIC Hub account first.');
      }
      await authService.refreshEntitlements();
      if (!authService.isPaid()) {
        throw new Error('An active VIN license is required to download and install.');
      }
      const paidRes = await authService.fetchPaidCatalogAndLicense();
      const filtered = filterPaidEcosystemCatalog(paidRes.catalog);
      lastCatalogState = {
        catalog: filtered,
        license: paidRes.license,
        source: 'online',
        locked: false,
      };
      return lastCatalogState;
    }

    return {
      getAppInfo: async () => ({
        version: APP_VERSION,
        edition: 'paid-vin',
        priceEur: 20,
        isPackaged: true,
        platform: 'web',
        isWeb: true,
        supportsDirectUsb: supportsDirectUsb(),
      }),

      /* ---------- Auth & Billing ---------- */
      getRememberMe: () => authService.getRememberMe(),
      setRememberMe: (flag) => authService.setRememberMe(flag),

      getAuthState: async () => {
        if (authService.isConfigured() && authService.isSignedIn()) {
          try {
            await authService.refreshEntitlements();
          } catch {
            // Keep last known session state if temporarily offline
          }
        }
        return authService.getPublicState();
      },

      signUp: async (payload) => authService.signUp(payload),
      signIn: async (payload) => authService.signIn(payload),

      registerVin: async ({ vin, confirmVin, fullName }) => {
        await authService.registerVin(vin, confirmVin, fullName);
        return authService.getPublicState();
      },

      resendConfirmation: async (email) => authService.resendConfirmation(email),
      resetPassword: async (email) => authService.resetPassword(email),

      signOut: async () => {
        lastCatalogState = null;
        usbService.clearCache();
        return await authService.signOut();
      },

      refreshEntitlements: async () => authService.refreshEntitlements(),

      openCheckout: async (consentPayload) => {
        const res = await authService.createCheckout(consentPayload || {});
        if (res.alreadyPaid) {
          await authService.refreshEntitlements();
          return { alreadyPaid: true, state: authService.getPublicState() };
        }
        if (!res.checkoutUrl || !/^https:\/\//i.test(res.checkoutUrl)) {
          throw new Error('Checkout URL is invalid.');
        }
        const opened = openUrlFn(res.checkoutUrl);
        return { opened, popupBlocked: !opened, checkoutUrl: res.checkoutUrl };
      },

      redeemVoucher: async (payload) => {
        const code = typeof payload === 'string' ? payload : payload?.code;
        const opts = typeof payload === 'object' && payload ? payload : {};
        const res = await authService.redeemVoucher(code, opts);
        if (res && res.unlocked) {
          return { unlocked: true, kind: res.kind || 'free', state: authService.getPublicState() };
        }
        if (!res?.checkoutUrl || !/^https:\/\//i.test(res.checkoutUrl)) {
          throw new Error('Voucher checkout URL is invalid.');
        }
        const opened = openUrlFn(res.checkoutUrl);
        return {
          unlocked: false,
          kind: 'discount',
          opened,
          popupBlocked: !opened,
          checkoutUrl: res.checkoutUrl,
        };
      },

      /* ---------- Public Compatibility Check ---------- */
      getCompatibilityCheck: async () => {
        const res = await authService.fetchPublicCompatibilityCheck();
        const appRelease = res.appRelease || null;
        const maintenance = Boolean(res.maintenance);
        const maintenanceMessage = res.maintenanceMessage || '';
        if (!res.available || !res.compatibilityCheck) {
          return {
            available: false,
            maintenance,
            maintenanceMessage,
            compatibilityCheck: null,
            appRelease,
          };
        }
        const { url: _unusedUrl, ...safeMeta } = res.compatibilityCheck;
        return {
          available: true,
          maintenance: false,
          maintenanceMessage: '',
          compatibilityCheck: safeMeta,
          appRelease,
        };
      },

      buildCompatibilityCheck: async ({ target } = {}) => {
        const res = await authService.fetchPublicCompatibilityCheck();
        if (!res.available || !res.compatibilityCheck || !res.compatibilityCheck.url) {
          throw new Error('Compatibility Check package is not published on the server yet.');
        }
        const assembled = await usbService.assembleSinglePackage({
          pkg: res.compatibilityCheck,
          requireLicense: false,
          requireCopieScr: false,
          onStep: emitProgress,
        });
        const delivery = await usbService.deliverEntries({
          entries: assembled.entries,
          target: target || { mode: 'zip' },
          zipFilename: 'CIC-Compatibility-Check.zip',
          verifyReadBack: true,
          cleanStale: true,
          onStep: emitProgress,
        });
        return {
          mode: 'compat-check',
          origin: assembled.origin,
          ...delivery,
        };
      },

      /* ---------- Paid Catalog & Community ---------- */
      loadCatalog: async () => {
        if (!authService.isConfigured() || !authService.isSignedIn() || !authService.isPaid()) {
          lastCatalogState = { catalog: null, license: null, source: 'locked', locked: true };
          return lastCatalogState;
        }
        const paidRes = await authService.fetchPaidCatalogAndLicense();
        const filtered = filterPaidEcosystemCatalog(paidRes.catalog);
        lastCatalogState = {
          catalog: filtered,
          license: paidRes.license,
          source: 'online',
          locked: false,
        };
        return usbMod.sanitizePaidCatalogForRenderer(lastCatalogState);
      },

      getStorePicture: async (filename) => {
        if (!authService.isPaid()) throw new Error('An active VIN license is required.');
        const load = async () => {
          const found = usbMod.findPictureInCatalog(lastCatalogState?.catalog, String(filename || ''));
          if (!found) throw new Error('Picture not found in the catalog.');
          return await usbService.fetchPictureObjectUrl(found.media, found.mime);
        };
        try {
          return await load();
        } catch {
          catalogRefreshPromise =
            catalogRefreshPromise || requireFreshPaidCatalog().finally(() => (catalogRefreshPromise = null));
          await catalogRefreshPromise;
          return await load();
        }
      },

      community: async (action, payload) => authService.community(String(action || ''), payload || {}),

      /* ---------- Web Dual USB (Direct Folder + Ready-to-Copy ZIP) ---------- */
      listUsbDrives: async () => {
        const handle = usbService.getSelectedDirectoryHandle();
        if (!handle) return [];
        try {
          const info = await usbMod.inspectDirectoryHandle(handle);
          return [
            {
              letter: 'WEB_USB',
              deviceId: info.name,
              label: 'Selected USB Folder',
              fileSystem: 'FAT32 (verify)',
              isFat32: true,
              isGpt: false,
              partitionStyle: 'USER_VERIFIED',
              sizeBytes: 0,
              isEmpty: info.isEmpty,
              itemCount: info.itemCount,
              sampleItems: info.sampleItems,
              canNativeFormatFat32: false,
              looksUnsafeSystemDir: info.looksUnsafeSystemDir,
              unsafeMarkers: info.unsafeMarkers,
              isWebHandle: true,
            },
          ];
        } catch {
          usbService.setSelectedDirectoryHandle(null);
          return [];
        }
      },

      selectFolder: async () => {
        if (!supportsDirectUsb()) {
          throw new Error(
            'Direct USB writing requires Chrome, Edge, or Brave on desktop. Use Download ZIP mode on this browser.'
          );
        }
        try {
          const handle = await win.showDirectoryPicker({
            id: 'cic-hub-usb',
            mode: 'readwrite',
          });
          if (!handle) return null;
          usbService.setSelectedDirectoryHandle(handle);
          return handle.name || 'USB Drive';
        } catch (err) {
          if (err && err.name === 'AbortError') return null;
          throw err;
        }
      },

      clearSelectedUsb: async () => {
        usbService.setSelectedDirectoryHandle(null);
        return true;
      },

      cleanUsbDrive: async () => {
        const handle = usbService.getSelectedDirectoryHandle();
        if (!handle) throw new Error('No USB folder selected.');
        await usbMod.cleanDirectoryHandle(handle);
        return true;
      },

      formatUsbFat32: async () => {
        throw new Error(
          'Web browsers cannot format USB drives. Format your USB stick as FAT32 (MBR) using Windows, Rufus, or macOS Disk Utility, or use the CIC Hub Windows app.'
        );
      },

      downloadLastZip: async () => usbService.downloadLastZip(),

      /* ---------- Paid Builders (Live Server-Gated) ---------- */
      buildFlashCore: async ({ target } = {}) => {
        const { catalog } = await requireFreshPaidCatalog();
        const licenseBytes = authService.getCachedLicenseBytes();
        if (!licenseBytes) {
          throw new Error('Signed VIN license (license.lic) was not returned by the server.');
        }
        const assembled = await usbService.assembleSinglePackage({
          pkg: catalog.flashCore,
          licenseBytes,
          requireLicense: true,
          requireCopieScr: true,
          onStep: emitProgress,
        });
        const delivery = await usbService.deliverEntries({
          entries: assembled.entries,
          target: target || { mode: 'zip' },
          zipFilename: 'CIC-Step1-Flash-Plugin.zip',
          verifyReadBack: true,
          cleanStale: true,
          onStep: emitProgress,
        });
        return {
          mode: catalog.flashCore.kind || 'flash-core',
          origin: assembled.origin,
          licenseIncluded: assembled.licenseIncluded,
          copieScrBytes: assembled.copieScrBytes,
          ...delivery,
        };
      },

      buildHddApps: async ({ selectedAppIds, versions, target } = {}) => {
        const { catalog: latest } = await requireFreshPaidCatalog();
        const unpaid = (latest.apps || []).find(
          (a) => a.needsPurchase && (selectedAppIds || []).includes(a.id)
        );
        if (unpaid) throw new Error(`${unpaid.name} has to be bought first.`);
        const catalog = usbMod.withChosenVersions(latest, versions);
        const assembled = await usbService.assembleMultiAppHddPack({
          catalog,
          selectedAppIds,
          onStep: emitProgress,
        });
        const delivery = await usbService.deliverEntries({
          entries: assembled.entries,
          target: target || { mode: 'zip' },
          zipFilename: 'CIC-Step2-Custom-Apps.zip',
          verifyReadBack: false,
          cleanStale: true,
          onStep: emitProgress,
        });
        return {
          mode: 'hdd-apps',
          selectedApps: assembled.selectedApps,
          ...delivery,
        };
      },

      buildStandalone: async ({ packageId, target } = {}) => {
        const { catalog } = await requireFreshPaidCatalog();
        const pkg = (catalog.maintenanceTools || []).find((p) => p.id === packageId);
        if (!pkg) {
          throw new Error(`Tool "${packageId}" not found in catalog.`);
        }
        const assembled = await usbService.assembleSinglePackage({
          pkg,
          requireLicense: false,
          requireCopieScr: true,
          onStep: emitProgress,
        });
        const safeSlug = String(pkg.id || 'tool').replace(/[^a-z0-9_-]+/gi, '-');
        const delivery = await usbService.deliverEntries({
          entries: assembled.entries,
          target: target || { mode: 'zip' },
          zipFilename: `CIC-${safeSlug}.zip`,
          verifyReadBack: true,
          cleanStale: true,
          onStep: emitProgress,
        });
        return {
          mode: pkg.kind || 'single',
          origin: assembled.origin,
          copieScrBytes: assembled.copieScrBytes,
          ...delivery,
        };
      },

      /* ---------- External Links & Progress ---------- */
      openExternal: async (url) => {
        if (!/^https:\/\//i.test(String(url || ''))) {
          throw new Error('Only HTTPS links can be opened externally.');
        }
        openUrlFn(url);
        return true;
      },

      emailAppProposal: async () => {
        if (win && win.location) {
          win.location.href = buildProposalMailto();
          return true;
        }
        return false;
      },

      openPath: async () => false,

      onBuildProgress: (handler) => {
        if (typeof handler !== 'function') return () => {};
        progressListeners.add(handler);
        return () => progressListeners.delete(handler);
      },
    };
  }

  return {
    createWebCicHubBridge,
    buildProposalMailto,
    filterPaidEcosystemCatalog,
  };
});
