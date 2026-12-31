'use strict';

/**
 * Web bridge: the `window.cicHub` contract from `src/main/preload.js` for the shared renderer UI (`src/renderer/*`),
 * plus My Garage (`garage`). On the web every catalog and every stick belongs to one car of the garage.
 *
 * Security notes:
 * - Signed Storage URLs and raw `license.lic` bytes stay inside this private closure
 *   and are never attached to `window`.
 * - Every build asks the server again what this car may download, and gets links that live for a minute.
 */
(function initWebBridge(root, factory) {
  const authMod =
    typeof module === 'object' && module.exports ? require('./web-auth-service') : root && root.CicWebAuth;
  const cryptoMod =
    typeof module === 'object' && module.exports ? require('./web-crypto') : root && root.CicWebCrypto;
  const usbMod =
    typeof module === 'object' && module.exports ? require('./web-usb-service') : root && root.CicWebUsb;

  const api = factory(authMod, usbMod, cryptoMod);
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else if (root && typeof root === 'object') {
    // Another site must not show this app inside its own page and trick a signed-in customer into clicking.
    // GitHub Pages cannot send frame-ancestors, so the page stays empty in a frame.
    if (api.isFramed(root)) {
      root.document.documentElement.style.display = 'none';
      throw new Error('CIC Hub Web does not run inside another page.');
    }
    root.cicHub = api.createWebCicHubBridge();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function buildWebBridge(authMod, usbMod, cryptoMod) {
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

  function isFramed(win) {
    try {
      return win.top !== win.self;
    } catch {
      return true;
    }
  }

  /** The payment page is always on polar.sh. Any other address is refused, whoever sent it. */
  function isPolarCheckoutUrl(raw) {
    try {
      const u = new URL(String(raw || ''));
      return (
        u.protocol === 'https:' && !u.username && !u.port && (u.hostname === 'polar.sh' || u.hostname.endsWith('.polar.sh'))
      );
    } catch {
      return false;
    }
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
        // With 'noopener' the browser always answers null, even when the tab opened. Cut the link by hand instead.
        const w = win.open(url, '_blank');
        if (!w) return false;
        try {
          w.opener = null;
        } catch {
          // The tab is open anyway
        }
        return true;
      });

    let shown = null; // { carId, catalog } of the store on the screen, with the links of its pictures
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
        shown = null;
        usbService.clearCache();
      },
    });

    /** What this car may download right now. The server refuses everything else. */
    async function downloadCatalog(carId) {
      if (!authService.isSignedIn()) throw new Error('Sign in to your CIC Hub account first.');
      const res = await authService.fetchCatalog(carId, { download: true });
      return { catalog: filterPaidEcosystemCatalog(res.catalog), license: res.license };
    }

    async function showCatalog(carId) {
      const res = await authService.fetchCatalog(carId);
      shown = { carId, catalog: filterPaidEcosystemCatalog(res.catalog) };
    }

    const freshUrl = (carId) => async (filename) => usbMod.findUrl((await downloadCatalog(carId)).catalog, filename);

    /** Several cars, several files in the Downloads folder: each name says which car it is for. */
    const vinEnd = (carId) => authService.getCar(carId)?.vin.slice(-7) || '';

    function zipName(carId, what) {
      const car = authService.getCar(carId);
      const model = String(car?.model || '').replace(/[^a-z0-9]+/gi, '-').replace(/^-+|-+$/g, '').slice(0, 20);
      return ['CIC', model, car?.vin.slice(-7), what].filter(Boolean).join('-') + '.zip';
    }

    function openPayment(checkoutUrl) {
      if (!isPolarCheckoutUrl(checkoutUrl)) throw new Error('Checkout URL is invalid.');
      const opened = openUrlFn(checkoutUrl);
      return { opened, popupBlocked: !opened, checkoutUrl };
    }

    return {
      getAppInfo: async () => ({
        version: APP_VERSION,
        edition: 'paid-vin',
        isPackaged: true,
        platform: 'web',
        isWeb: true,
      }),

      /* ---------- Account ---------- */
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

      resendConfirmation: async (email) => authService.resendConfirmation(email),
      resetPassword: async (email) => authService.resetPassword(email),

      signOut: async () => {
        shown = null;
        usbService.clearCache();
        return await authService.signOut();
      },

      refreshEntitlements: async () => authService.refreshEntitlements(),

      /* ---------- My Garage ---------- */
      garage: async (action, payload) => {
        const res = await authService.garage(String(action || ''), payload || {});
        return {
          ...res,
          ...(res.checkoutUrl ? openPayment(res.checkoutUrl) : {}),
          state: authService.getPublicState(),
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

      buildCompatibilityCheck: async () => {
        const res = await authService.fetchPublicCompatibilityCheck();
        if (!res.available || !res.compatibilityCheck || !res.compatibilityCheck.url) {
          throw new Error('Compatibility Check package is not published on the server yet.');
        }
        const assembled = await usbService.assembleSinglePackage({
          pkg: res.compatibilityCheck,
          freshUrl: async () => (await authService.fetchPublicCompatibilityCheck()).compatibilityCheck?.url,
          requireLicense: false,
          requireCopieScr: false,
          onStep: emitProgress,
        });
        const delivery = await usbService.deliverZip({
          entries: assembled.entries,
          zipFilename: 'CIC-Compatibility-Check.zip',
          onStep: emitProgress,
        });
        return {
          mode: 'compat-check',
          origin: assembled.origin,
          ...delivery,
        };
      },

      /* ---------- Paid Catalog & Community ---------- */
      loadCatalog: async (carId) => {
        await showCatalog(carId);
        const car = authService.getCar(carId);
        const active = Boolean(car?.customApps && !car.disabled);
        return usbMod.sanitizePaidCatalogForRenderer({ catalog: shown.catalog, source: active ? 'online' : 'preview' });
      },

      getStorePicture: async (filename) => {
        const load = async () => {
          const found = usbMod.findPictureInCatalog(shown?.catalog, String(filename || ''));
          if (!found) throw new Error('Picture not found in the catalog.');
          return await usbService.fetchPictureObjectUrl(found.media, found.mime);
        };
        try {
          return await load();
        } catch (err) {
          if (!shown) throw err;
          // The links of the pictures live for an hour
          catalogRefreshPromise = catalogRefreshPromise || showCatalog(shown.carId).finally(() => (catalogRefreshPromise = null));
          await catalogRefreshPromise;
          return await load();
        }
      },

      news: async () => authService.fetchNews(),

      community: async (action, payload) => authService.community(String(action || ''), payload || {}),

      /* ---------- Downloads: always a ZIP, a browser does not write the stick ---------- */
      listUsbDrives: async () => [],

      downloadLastZip: async () => usbService.downloadLastZip(),

      /* ---------- Files for the stick of one car ---------- */
      buildFlashCore: async ({ carId } = {}) => {
        const { catalog, license } = await downloadCatalog(carId);
        const licenseBytes = cryptoMod.base64ToBytes(license?.dataB64);
        if (!licenseBytes.length) {
          throw new Error('Signed VIN license (license.lic) was not returned by the server.');
        }
        const assembled = await usbService.assembleSinglePackage({
          pkg: catalog.flashCore,
          freshUrl: freshUrl(carId),
          licenseBytes,
          requireLicense: true,
          requireCopieScr: true,
          onStep: emitProgress,
        });
        const delivery = await usbService.deliverZip({
          entries: assembled.entries,
          zipFilename: zipName(carId, 'Step1-Flash-Plugin'),
          readme: { kind: 'flash', vinEnd: vinEnd(carId) },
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

      buildHddApps: async ({ selectedAppIds, versions, carId } = {}) => {
        const { catalog: latest } = await downloadCatalog(carId);
        const unpaid = (latest.apps || []).find(
          (a) => a.needsPurchase && (selectedAppIds || []).includes(a.id)
        );
        if (unpaid) throw new Error(`${unpaid.name} is not active on this car.`);
        const catalog = usbMod.withChosenVersions(latest, versions);
        const assembled = await usbService.assembleMultiAppHddPack({
          catalog,
          selectedAppIds,
          freshUrl: freshUrl(carId),
          onStep: emitProgress,
        });
        const delivery = await usbService.deliverZip({
          entries: assembled.entries,
          zipFilename: zipName(carId, 'Step2-Custom-Apps'),
          readme: { kind: 'apps', apps: assembled.selectedApps.map((a) => a.name) },
          onStep: emitProgress,
        });
        return {
          mode: 'hdd-apps',
          selectedApps: assembled.selectedApps,
          ...delivery,
        };
      },

      buildStandalone: async ({ packageId, carId } = {}) => {
        const { catalog } = await downloadCatalog(carId);
        const pkg = (catalog.maintenanceTools || []).find((p) => p.id === packageId);
        if (!pkg) {
          throw new Error(`Tool "${packageId}" not found in catalog.`);
        }
        const assembled = await usbService.assembleSinglePackage({
          pkg,
          freshUrl: freshUrl(carId),
          requireLicense: false,
          requireCopieScr: true,
          onStep: emitProgress,
        });
        const safeSlug = String(pkg.id || 'tool').replace(/[^a-z0-9_-]+/gi, '-');
        const delivery = await usbService.deliverZip({
          entries: assembled.entries,
          zipFilename: zipName(carId, safeSlug),
          readme: pkg.kind === 'uninstall' ? { kind: 'uninstall' } : null,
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
    isFramed,
    isPolarCheckoutUrl,
    filterPaidEcosystemCatalog,
  };
});
