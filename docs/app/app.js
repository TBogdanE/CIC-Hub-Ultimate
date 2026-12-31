'use strict';

const VIN17_RE = /^[A-HJ-NPR-Z0-9]{17}$/;
// How the VINs of the cars with a CIC begin, all factories of the group
const GROUP_VIN_RE = /^(WB[A-Z0-9]|WMW|WAP|SCA|98M|WZ1|4US|5U[MX]|5YM|3M[FW]|X4X|LB[EV]|MMF|MHH|PM[1A]|NC0|AA[0-9V])/;
const BUY_ME_A_COFFEE_URL = 'https://buymeacoffee.com/tbogdane';
const DISCORD_URL = 'https://discord.gg/xWkzRBvE9';
const DEFAULT_SUPPORT_EMAIL = 'tbogdane.co@gmail.com';
const PAID_ONLY_VIEWS = new Set(['flash', 'store', 'usb', 'issues']);

const DEFAULT_PLANNED_APPS = [
  {
    id: 'retro-32bit-emulator',
    name: 'Retro 32-bit Emulator',
    description: 'Planned 32-bit retro console emulator running natively on CIC hardware while parked.',
    status: 'Planned',
  },
  {
    id: 'retro-desktop-ui',
    name: 'Retro Desktop UI',
    description: 'Planned classic desktop-style interface experiment for CIC displays.',
    status: 'Planned',
  },
];

const state = {
  authMode: 'signin', // 'signin' | 'signup'
  auth: {
    configured: false,
    signedIn: false,
    accountLoaded: false,
    accountError: '',
    fullName: '',
    email: null,
    vin: null,
    vinMasked: null,
    isActive: true,
    hasPaid: false,
    licenseId: null,
    vinAlreadyLicensedElsewhere: false,
    priceEur: 20,
    termsVersion: '2026-12-20-v1',
    supportEmail: DEFAULT_SUPPORT_EMAIL,
  },
  view: 'welcome', // 'welcome' | 'buy' | 'flash' | 'store' | 'usb' | 'help' | 'contact' | 'garage' | 'licenses'; web: '' = firstPage() chooses
  isWeb: false,
  carId: '', // web: the car of My Garage whose store is open
  targetMode: 'usb', // 'usb' | 'folder'. On the web every download is a ZIP
  drives: [],
  selectedDriveLetter: '',
  selectedFolderPath: '',
  catalogState: null,
  compatInfo: null,
  appVersion: '1.1.0',
  appRelease: null,
  selectedEcosystemIds: new Set(),
  busy: false,
  paying: false, // a payment page was opened and the license is not here yet
};

const $ = (id) => document.getElementById(id);

function formatBytes(bytes) {
  const n = Number(bytes || 0);
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  if (n < 1024 ** 3) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  return `${(n / (1024 ** 3)).toFixed(1)} GB`;
}

function cleanErr(err) {
  return String((err && err.message) || err || 'Unexpected error')
    .replace(/^Error invoking remote method '[^']+':\s*/i, '')
    .replace(/^Error:\s*/i, '');
}

function getPriceEur() {
  return Number((state.auth && state.auth.priceEur) || 20);
}

function getSupportEmail() {
  return (state.auth && state.auth.supportEmail) || DEFAULT_SUPPORT_EMAIL;
}

function esc(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** A VIN as people copy it from papers, with spaces or dashes. */
function cleanVin(text) {
  return String(text || '').toUpperCase().replace(/[\s-]+/g, '');
}

/** What looks wrong in a VIN with the right length, or ''. Only a question: the customer decides. */
function vinDoubt(vin) {
  if (!vin || !VIN17_RE.test(vin)) return '';
  // The two forms the Flash plugin knows
  if (!/([A-Z][A-Z0-9]|0[A-Z])\d{5}$/.test(vin)) {
    return `A VIN of these cars ends in two letters, or a letter and a digit, and 5 digits. Yours ends in ${vin.slice(-7)}.`;
  }
  if (!GROUP_VIN_RE.test(vin)) return 'It does not begin like the VIN of a car with a CIC.';
  return '';
}

/** Windows: the account has its license. Web: the store of a car is open. */
function storeIsOpen() {
  return Boolean(state.auth.signedIn && (state.isWeb ? state.carId : state.auth.hasPaid));
}

function getSelectedDrive() {
  return state.drives.find((d) => d.letter === state.selectedDriveLetter) || null;
}

function getCatalog() {
  return state.catalogState ? state.catalogState.catalog : null;
}

function getEcosystemApps() {
  const c = getCatalog();
  if (!c || !Array.isArray(c.apps)) return [];
  return c.apps
    .filter((a) => a.category === 'ecosystem')
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
}

function getLinks() {
  const c = getCatalog();
  return (
    (c && c.links) || {
      githubRepo: 'https://github.com/TBogdanE/CIC-Hub-Ultimate',
      linktree: 'https://linktr.ee/tbogdane',
      buyMeACoffee: BUY_ME_A_COFFEE_URL,
    }
  );
}

/* ---------- Modal ---------- */
let modalLocked = false;
let modalOnClose = null; // only when the window is closed, not when another one takes its place
let modalOpener = null; // gets the keyboard back when the window closes

/** The keyboard and screen readers cannot reach the page behind an open window. */
function setPageBehind(behind) {
  for (const el of document.body.children) if (el !== $('modalBackdrop')) el.inert = behind;
}

function openModal({ title, bodyHtml, actions = [], locked = false, wide = false, onClose = null }) {
  modalLocked = locked;
  modalOnClose = onClose;
  if ($('modalBackdrop').classList.contains('hidden')) modalOpener = document.activeElement;
  $('modalTitle').textContent = title;
  $('modalBody').innerHTML = bodyHtml;
  $('modalCloseBtn').classList.toggle('hidden', locked);
  const modalBox = $('modalBackdrop').querySelector('.modal');
  if (modalBox) modalBox.classList.toggle('modal-wide', Boolean(wide));

  const actionsEl = $('modalActions');
  actionsEl.innerHTML = '';
  for (const act of actions) {
    const btn = document.createElement('button');
    btn.className = act.className || 'btn btn-ghost';
    btn.textContent = act.label;
    btn.disabled = Boolean(act.disabled);
    btn.addEventListener('click', () => act.onClick && act.onClick());
    actionsEl.appendChild(btn);
  }
  $('modalBackdrop').classList.remove('hidden');
  setPageBehind(true);
  if (modalBox) modalBox.focus({ preventScroll: true });
  rememberPlace(true);
}

function openLegalModal(activeKey = 'terms') {
  const docs = window.CIC_LEGAL_DOCS || {};
  const keys = Object.keys(docs);
  if (keys.length === 0) return;
  const key = docs[activeKey] ? activeKey : keys[0];
  const doc = docs[key];

  const tabsHtml = keys
    .map(
      (k) =>
        `<button type="button" class="legal-tab-btn${k === key ? ' active' : ''}" data-modal-legal="${esc(k)}">${esc(docs[k].label)}</button>`
    )
    .join('');

  openModal({
    title: doc.title,
    wide: true,
    bodyHtml: `
      <div class="legal-modal-tabs">${tabsHtml}</div>
      <div class="legal-modal-scroll">${doc.html}</div>
    `,
    actions: [{ label: 'Close', className: 'btn btn-primary', onClick: closeModal }],
  });

  document.querySelectorAll('[data-modal-legal]').forEach((btn) => {
    btn.addEventListener('click', () => openLegalModal(btn.dataset.modalLegal));
  });
}

function updatePayConsentButton() {
  const btn = $('btnPurchaseLicense');
  const t = $('chkLegalTerms');
  const w = $('chkLegalWaiver');
  if (!btn || !t || !w) return;
  btn.disabled = !(t.checked && w.checked);
}

function resetPayConsentChecks() {
  if ($('chkLegalTerms')) $('chkLegalTerms').checked = false;
  if ($('chkLegalWaiver')) $('chkLegalWaiver').checked = false;
  updatePayConsentButton();
}

function closeModal() {
  if (modalLocked) return;
  $('modalBackdrop').classList.add('hidden');
  setPageBehind(false);
  if (modalOpener) modalOpener.focus({ preventScroll: true });
  modalOpener = null;
  const done = modalOnClose;
  modalOnClose = null;
  if (done) done();
}

function showError(title, msg) {
  openModal({
    title,
    bodyHtml: `<p>${esc(msg)}</p>`,
    actions: [{ label: 'Close', className: 'btn btn-primary', onClick: closeModal }],
  });
}

async function copyTextWithNotice(text, label) {
  try {
    await navigator.clipboard.writeText(text);
    openModal({
      title: 'Copied',
      bodyHtml: `<p><strong>${esc(label)}</strong> copied to clipboard: <span class="mono">${esc(text)}</span></p>`,
      actions: [{ label: 'Close', className: 'btn btn-primary', onClick: closeModal }],
    });
  } catch {
    openModal({
      title: label,
      bodyHtml: `<p class="mono">${esc(text)}</p>`,
      actions: [{ label: 'Close', className: 'btn btn-primary', onClick: closeModal }],
    });
  }
}

/* ---------- Auth Screen ---------- */
function setAuthMode(mode) {
  state.authMode = mode;
  $('tabSignIn').classList.toggle('active', mode === 'signin');
  $('tabSignUp').classList.toggle('active', mode === 'signup');
  if ($('signUpNameWrap')) $('signUpNameWrap').classList.toggle('hidden', mode !== 'signup');
  $('vinFields').classList.toggle('hidden', mode !== 'signup' || state.isWeb); // web: cars are added in My Garage
  $('btnAuthSubmit').textContent = mode === 'signup' ? 'Create Account' : 'Sign In';
  $('authPassword').autocomplete = mode === 'signup' ? 'new-password' : 'current-password';
  $('btnForgotPassword').classList.toggle('hidden', mode !== 'signin');
  if ($('btnResendConfirm')) $('btnResendConfirm').classList.toggle('hidden', mode !== 'signin');
  setAuthMessage('');
}

function setGateMessage(elId, msg, ok = false) {
  const el = $(elId);
  if (!el) return;
  if (!msg) {
    el.classList.add('hidden');
    el.textContent = '';
    return;
  }
  el.textContent = msg;
  el.className = `form-msg${ok ? ' ok' : ''}`;
}

function setAuthMessage(msg, ok = false) {
  setGateMessage('authMessage', msg, ok);
}

function renderAuthGateOrShell() {
  const maint = Boolean(state.auth && state.auth.maintenanceMode);
  if ($('maintenanceGate')) {
    $('maintenanceGate').classList.toggle('hidden', !maint);
  }
  if (maint) {
    if ($('maintenanceGateMessage')) {
      $('maintenanceGateMessage').textContent =
        state.auth.maintenanceMessage ||
        'CIC Hub is temporarily offline for scheduled maintenance. Please try again shortly.';
    }
    $('authGate').classList.add('hidden');
    $('offlineGate').classList.add('hidden');
    $('vinGate').classList.add('hidden');
    $('appShell').classList.add('hidden');
    return { ready: false, paid: false };
  }

  const signedIn = Boolean(state.auth && state.auth.signedIn);
  // Without an answer from the server nothing is known about the VIN: never ask for it again then
  const unknown = signedIn && !state.auth.accountLoaded;
  const hasVin = Boolean(signedIn && (state.isWeb ? !unknown : state.auth.vin));
  const paid = Boolean(signedIn && hasVin && state.auth.hasPaid);

  $('authGate').classList.toggle('hidden', signedIn);
  $('offlineGate').classList.toggle('hidden', !unknown);
  $('vinGate').classList.toggle('hidden', !signedIn || hasVin || unknown);
  $('appShell').classList.toggle('hidden', !signedIn || !hasVin);

  if (!signedIn) {
    if (!state.auth.configured) {
      setAuthMessage(
        'Backend not configured yet. Set CICHUB_SUPABASE_URL & CICHUB_SUPABASE_ANON_KEY (see BACKEND-SETUP.md).'
      );
    }
    return { ready: false, paid: false };
  }

  if (unknown) {
    setGateMessage('offlineGateMessage', state.auth.accountError);
    return { ready: false, paid: false };
  }

  if (!hasVin) {
    $('vinGateEmail').textContent = `Signed in as ${state.auth.email || 'Account'}. Enter your full name and 17-character VIN twice.`;
    if ($('vinGateName') && !$('vinGateName').value && state.auth.fullName) {
      $('vinGateName').value = state.auth.fullName;
    }
    return { ready: false, paid: false };
  }

  if (state.isWeb) return renderGarageShell();

  // Toggle sidebar visibility based on server-verified license status:
  // - Unpaid: Welcome + Buy License + How To + Help & Support
  // - Paid:   Buy License DISAPPEARS; Install Custom Apps + App Store + Prepare USB appear
  const price = getPriceEur();
  const regularPrice = 20;
  const priceHtml =
    price < regularPrice
      ? `&euro;${price} <span class="price-strike">&euro;${regularPrice}</span> + tax`
      : `&euro;${price} + tax`;
  if ($('navBuyLicense')) {
    $('navBuyLicense').classList.toggle('hidden', paid);
    if ($('navBuyLicenseLabel')) $('navBuyLicenseLabel').innerHTML = `Buy License (${priceHtml})`;
  }
  document.querySelectorAll('[data-paid-only="1"]').forEach((el) => {
    el.classList.toggle('hidden', !paid);
  });
  if ($('sidebarUsbBtn')) {
    $('sidebarUsbBtn').classList.toggle('hidden', !paid);
  }

  // Keep current view valid for current license state
  if (paid && state.view === 'buy') {
    state.view = 'welcome';
  } else if (!paid && PAID_ONLY_VIEWS.has(state.view)) {
    state.view = 'welcome';
  }

  // Welcome cards
  if ($('licensedCard')) $('licensedCard').classList.toggle('hidden', !paid);
  if ($('unpaidWelcomeCard')) $('unpaidWelcomeCard').classList.toggle('hidden', paid);
  if ($('btnWelcomeBuy')) $('btnWelcomeBuy').innerHTML = `Buy License (${priceHtml})`;

  // Sidebar account footer
  $('sidebarEmail').textContent = state.auth.fullName
    ? `${state.auth.fullName} · ${state.auth.email || ''}`
    : state.auth.email || 'Account';
  $('sidebarVin').textContent = `VIN …${state.auth.vin.slice(-7)}`;

  // Buy License view data
  if ($('payGateName')) $('payGateName').textContent = state.auth.fullName || '—';
  if ($('payGateEmail')) $('payGateEmail').textContent = state.auth.email || '—';
  if ($('payGateVin')) $('payGateVin').textContent = state.auth.vin || '—';
  if ($('payGatePrice')) $('payGatePrice').innerHTML = priceHtml;
  if ($('btnPurchaseLicense')) $('btnPurchaseLicense').innerHTML = `Unlock for ${priceHtml} with Polar.sh`;
  if ($('buyVinWarning')) {
    if (!paid && state.auth.vinAlreadyLicensedElsewhere) {
      setGateMessage(
        'buyVinWarning',
        'Notice: this VIN already has an active license on another account. Make sure you are not paying twice for the same vehicle.'
      );
    } else if (!paid && vinDoubt(state.auth.vin)) {
      setGateMessage(
        'buyVinWarning',
        `Check your VIN before you pay. ${vinDoubt(state.auth.vin)} The license works only in the car with this VIN and it can't be changed after payment.`
      );
    } else {
      setGateMessage('buyVinWarning', '');
    }
  }
  updatePayConsentButton();

  // Licensed Welcome metadata
  if (paid) {
    $('licensedVinMeta').textContent = `Signed for ${state.auth.fullName || state.auth.email || 'your account'}`;
    if ($('welcomeVinValue')) $('welcomeVinValue').textContent = state.auth.vin || '—';
    if ($('welcomeLicenseId')) $('welcomeLicenseId').textContent = `#${state.auth.licenseId || '—'}`;
  }

  // Support email sync
  const email = getSupportEmail();
  if ($('supportEmailValue')) $('supportEmailValue').textContent = email;
  if ($('btnHowToCopyEmail')) $('btnHowToCopyEmail').textContent = email;

  applyActiveViewClasses();
  return { ready: true, paid };
}

function compareVersions(a, b) {
  const pa = String(a || '0').replace(/^v/i, '').split('-')[0].split('.').map((n) => Number(n) || 0);
  const pb = String(b || '0').replace(/^v/i, '').split('-')[0].split('.').map((n) => Number(n) || 0);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const diff = (pa[i] || 0) - (pb[i] || 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

function renderUpdateBanner() {
  const banner = $('updateBanner');
  if (!banner) return;
  if (state.isWeb) {
    banner.classList.add('hidden');
    return;
  }
  const rel = state.appRelease;
  if (
    rel &&
    rel.latestVersion &&
    rel.downloadUrl &&
    compareVersions(rel.latestVersion, state.appVersion) > 0
  ) {
    $('updateBannerTitle').textContent = `Update available: v${rel.latestVersion}`;
    $('updateBannerNotes').textContent = rel.notes ? `— ${rel.notes}` : '';
    banner.classList.remove('hidden');
  } else {
    banner.classList.add('hidden');
  }
}

async function checkAppUpdateInBackground() {
  try {
    const res = await window.cicHub.getCompatibilityCheck();
    if (res && res.maintenance === true) {
      state.auth.maintenanceMode = true;
      state.auth.maintenanceMessage =
        res.maintenanceMessage ||
        'CIC Hub is temporarily offline for scheduled maintenance. Please try again shortly.';
      renderAuthGateOrShell();
    } else if (state.auth && state.auth.maintenanceMode && res && res.maintenance === false) {
      state.auth.maintenanceMode = false;
      state.auth.maintenanceMessage = '';
      state.auth = await window.cicHub.getAuthState();
      renderAll();
      if (storeIsOpen()) {
        await Promise.all([loadCatalogAndRender(), refreshUsbDrives()]);
      }
    }
    if (res && res.appRelease) {
      state.appRelease = res.appRelease;
      renderUpdateBanner();
    }
  } catch {
    // Non-blocking background check
  }
}

/* ---------- Navigation ---------- */
function applyActiveViewClasses() {
  document.querySelectorAll('.nav-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.view === state.view);
  });
  document.querySelectorAll('.view').forEach((el) => {
    el.classList.toggle('active', el.id === `view-${state.view}`);
  });
}

function closeMobileMenu() {
  if ($('appSidebar')) $('appSidebar').classList.remove('open');
  if ($('mobileNavBackdrop')) $('mobileNavBackdrop').classList.add('hidden');
}

function switchView(name) {
  closeMobileMenu();
  const paid = Boolean(state.auth && state.auth.hasPaid);
  if (state.isWeb) {
    state.view = garageView(name);
  } else if (!paid && PAID_ONLY_VIEWS.has(name)) {
    state.view = 'buy';
  } else if (paid && name === 'buy') {
    state.view = 'welcome';
  } else {
    state.view = name;
  }
  applyActiveViewClasses();
  $('mainScroll').scrollTop = 0;
  updateStoreActionBar();
  if (state.view === 'issues') loadIssues();
  if (state.view === 'news') loadNews();
  rememberPlace();
}

/* ---------- Back button of the browser (web) ---------- */
/* Each page and each window gets a place in the history. Back then closes the window or shows the page before, instead of
 * leaving CIC Hub, and a page that the phone had to load again opens where it was. */
let goingBack = false;

/** Before somebody signs in and after they sign out: the page is chosen again. */
function forgetPlace() {
  state.view = state.isWeb ? '' : 'welcome';
  if (state.isWeb) history.replaceState(null, '');
}

function rememberPlace(open = false) {
  if (!state.isWeb || goingBack) return;
  const place = { view: state.view, carId: state.view in CAR_VIEWS ? state.carId : '', open };
  const now = history.state;
  if (now && now.view === place.view && now.carId === place.carId && (now.open || !open)) return;
  history.pushState(place, '');
}

function showPlace({ view, carId }) {
  goingBack = true;
  if (carId && carId !== state.carId && findCar(carId)) openStore(carId, view);
  else switchView(view);
  goingBack = false;
}

function onBrowserBack(e) {
  // A place from before the sign in has no page: it is passed over
  const place = e.state && e.state.view ? e.state : { view: state.view, carId: '', open: false };
  if (modalLocked) {
    history.forward(); // files are being written
    return;
  }
  const overPage = Boolean(store.page);
  const hadWindow = overPage || !$('modalBackdrop').classList.contains('hidden') || $('appSidebar').classList.contains('open');
  closeModal();
  if (overPage) closeAppPage();
  closeMobileMenu();
  if (state.auth.garage && (place.view !== state.view || (place.carId && place.carId !== state.carId))) showPlace(place);
  else if (!hadWindow && !place.open) history.back(); // the place of a window that was already closed with its button
}

/* ---------- Rendering ---------- */
function getDestinationShort() {
  const drive = getSelectedDrive();
  return state.targetMode === 'usb' ? (drive ? drive.deviceId : 'USB') : 'Folder';
}

function renderSidebarUsb() {
  if (state.isWeb) return; // the web has no list of sticks
  const dot = $('sidebarUsbDot');
  const text = $('sidebarUsbText');
  if (state.targetMode === 'folder') {
    dot.className = 'dot ok';
    text.textContent = state.selectedFolderPath ? 'Folder ready' : 'Folder mode';
    return;
  }
  const drive = getSelectedDrive();
  if (!drive) {
    dot.className = 'dot';
    text.textContent = 'No USB drive';
  } else if (!drive.isFat32) {
    dot.className = 'dot warn';
    text.textContent = `${drive.deviceId} · ${drive.fileSystem}`;
  } else if (drive.isGpt) {
    dot.className = 'dot warn';
    text.textContent = `${drive.deviceId} · GPT (use MBR)`;
  } else if (!drive.isEmpty) {
    dot.className = 'dot warn';
    text.textContent = `${drive.deviceId} · ${drive.itemCount} items`;
  } else {
    dot.className = 'dot ok';
    text.textContent = `${drive.deviceId} · FAT32`;
  }
}

function renderFlashView() {
  const catalog = getCatalog();
  if (!catalog) return;

  const fc = catalog.flashCore;
  $('flashTitle').textContent = fc.name;
  $('flashMeta').textContent = `Version ${fc.version}`;

  const btn = $('btnInstallFlash');
  btn.textContent = state.isWeb
    ? 'Download Flash ZIP'
    : `Install to ${getDestinationShort()}`;

  const cc = (catalog && catalog.compatibilityCheck) || (state.compatInfo && state.compatInfo.compatibilityCheck);
  if ($('compatFlashTitle') && $('compatFlashDesc')) {
    if (cc) {
      $('compatFlashTitle').textContent = `${cc.name || 'CIC Compatibility Check'} (v${cc.version || '1.0'})`;
      $('compatFlashDesc').textContent =
        cc.description || 'Read-only USB test to verify CIC compatibility before flashing.';
    } else {
      $('compatFlashTitle').textContent = 'CIC Compatibility Check';
      $('compatFlashDesc').textContent = 'Read-only USB test to verify CIC compatibility before flashing.';
    }
  }

  const uninstallEl = $('uninstallList');
  uninstallEl.innerHTML = '';
  for (const tool of catalog.maintenanceTools || []) {
    const row = document.createElement('div');
    row.className = 'surface-row';
    row.innerHTML = `
      <div class="item-info">
        <div class="item-title">${esc(tool.name)}</div>
        <div class="item-desc">${esc(tool.summary)}</div>
      </div>
      <button class="btn btn-ghost btn-sm">${tool.kind === 'uninstall' ? 'Uninstall' : 'Write'}</button>
    `;
    row.querySelector('button').addEventListener('click', () => {
      runWithStrictCleanGuard((t) => executeBuildStandalone(tool, t));
    });
    uninstallEl.appendChild(row);
  }
}

function renderPlannedApps(catalog) {
  const section = $('plannedAppsSection');
  const listEl = $('plannedAppsList');
  const bannerEl = $('storeComingBanner');
  if (bannerEl) {
    const bannerText =
      catalog && typeof catalog.comingBannerText === 'string'
        ? catalog.comingBannerText.trim()
        : 'More apps are coming!';
    bannerEl.textContent = bannerText;
    bannerEl.classList.toggle('hidden', !bannerText);
  }
  if (!section || !listEl) return;
  const items = Array.isArray(catalog && catalog.plannedApps)
    ? catalog.plannedApps
    : DEFAULT_PLANNED_APPS;
  if (items.length === 0) {
    section.classList.add('hidden');
    listEl.innerHTML = '';
    return;
  }
  section.classList.remove('hidden');
  listEl.innerHTML = '';
  for (const p of items) {
    if (!p || !p.name) continue;
    const row = document.createElement('div');
    row.className = 'surface-row planned-app-row';
    row.innerHTML = `
      <div class="item-info">
        <div class="item-title">${esc(p.name)}</div>
        <div class="item-desc">${esc(p.description || '')}</div>
      </div>
      <span class="planned-pill">${esc(p.status || 'Planned')}</span>
    `;
    listEl.appendChild(row);
  }
}

function updateStoreActionBar() {
  const n = state.selectedEcosystemIds.size;
  const show = state.view === 'store' && storeIsOpen() && n > 0;
  $('storeActionBar').classList.toggle('hidden', !show);
  if (show) {
    $('storeSelectedCount').textContent = `${n} ${n === 1 ? 'app' : 'apps'} selected`;
    $('btnInstallEcosystem').textContent = state.isWeb
      ? 'Download Apps ZIP'
      : `Install to ${getDestinationShort()}`;
  }
}

/** The steps from Prepare USB, folded, for the windows that ask for a stick. Web only. */
function fat32Help() {
  return `<p><strong>Format the stick yourself first:</strong> the browser cannot do it.</p>
    <details class="web-fat32-guide">${$('webFat32Guide').innerHTML}</details>`;
}

function noDriveText() {
  return state.usbError
    ? `Windows did not give the list of USB drives. Click Rescan, or export to a folder and copy what is inside it to an empty FAT32 stick. (${state.usbError.slice(0, 200)})`
    : 'No removable USB drive detected. Plug in a USB stick and click Rescan. If your stick is not listed, export to a folder and copy what is inside it to the empty FAT32 stick.';
}

function renderUsbView() {
  if (state.isWeb) return; // only the steps for the stick, nothing to choose
  const listEl = $('usbList');
  listEl.innerHTML = '';

  if (state.drives.length === 0) {
    const row = document.createElement('div');
    row.className = 'surface-row';
    row.innerHTML = `<div class="item-meta">${esc(noDriveText())}</div>`;
    listEl.appendChild(row);
  } else {
    for (const d of state.drives) {
      const active = state.targetMode === 'usb' && state.selectedDriveLetter === d.letter;
      const partNote = d.isGpt ? ' · GPT (MBR recommended)' : '';
      const statusText = d.isFat32
        ? d.isEmpty
          ? `FAT32 · Empty${partNote}`
          : `FAT32 · ${d.itemCount} items${partNote}`
        : `${d.fileSystem} · FAT32 required`;

      const row = document.createElement('button');
      row.className = `surface-row clickable${active ? ' selected' : ''}`;
      row.innerHTML = `
        <div class="row-left">
          <span class="check-circle" aria-hidden="true">
            <svg viewBox="0 0 16 16" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2.4">
              <path d="M3 8.5l3.2 3.2L13 4.8"/>
            </svg>
          </span>
          <div class="item-info">
            <div class="item-title">${esc(d.deviceId)} ${esc(d.label)}</div>
            <div class="item-meta">${formatBytes(d.sizeBytes)}${d.partitionStyle && d.partitionStyle !== 'UNKNOWN' ? ` · ${esc(d.partitionStyle)}` : ''}</div>
          </div>
        </div>
        <span class="mono-meta ${d.isFat32 && !d.isGpt ? (d.isEmpty ? 'ok' : '') : 'warn'}">${esc(statusText)}</span>
      `;
      row.addEventListener('click', () => {
        state.targetMode = 'usb';
        state.selectedDriveLetter = d.letter;
        renderAll();
      });
      listEl.appendChild(row);
    }
  }

  if (state.targetMode === 'folder' && state.selectedFolderPath) {
    const folderRow = document.createElement('div');
    folderRow.className = 'surface-row selected';
    folderRow.innerHTML = `
      <div class="item-info">
        <div class="item-title">Export Folder</div>
        <div class="item-meta">${esc(state.selectedFolderPath)}</div>
      </div>
      <span class="mono-meta ok">Active</span>
    `;
    listEl.appendChild(folderRow);
  }

  const drive = getSelectedDrive();
  $('btnFormatUsb').disabled = !drive || state.busy;
  $('btnCleanUsb').disabled = !drive || drive.isEmpty || state.busy;
}

function renderAll() {
  const { ready, paid } = renderAuthGateOrShell();
  if (!ready) return;
  if (paid) {
    renderSidebarUsb();
    renderFlashView();
    renderStoreView();
    renderUsbView();
  } else {
    if (store.page) closeAppPage();
    updateStoreActionBar();
  }
  offerNewsPopup();
}

/* ---------- News (web) ---------- */
let news = [];
let newsTimer = 0;

async function loadNews() {
  if (!state.isWeb) return;
  try {
    news = await window.cicHub.news();
    $('newsList').replaceChildren(...news.map((n) => window.CicNews.article(n, 'h2')));
    if (!news.length) $('newsList').innerHTML = '<p>No news yet.</p>';
  } catch {
    if (!news.length) $('newsList').innerHTML = '<p>The news could not be loaded. Check your internet connection and open this page again.</p>';
  }
  offerNewsPopup();
}

/** After the page is drawn, and never over another window, a payment or files that are being made. */
function offerNewsPopup() {
  clearTimeout(newsTimer);
  if (!news.length) return;
  newsTimer = setTimeout(() => {
    const free =
      !$('appShell').classList.contains('hidden') &&
      $('modalBackdrop').classList.contains('hidden') &&
      !store.page && !state.busy && !garage.orderId;
    const items = free ? window.CicNews.forPopup(news) : [];
    if (!items.length) return;
    const { title, nodes } = window.CicNews.popupContent(items);
    openModal({
      title,
      bodyHtml: '',
      actions: [
        { label: 'All News', onClick: () => (closeModal(), switchView('news')) },
        { label: 'Close', className: 'btn btn-primary', onClick: closeModal },
      ],
      onClose: () => window.CicNews.markSeen(items),
    });
    $('modalBody').replaceChildren(...nodes);
  }, 300);
}

/* ---------- Paywall Guard ---------- */
function requirePaidGate() {
  if (storeIsOpen()) return true;
  switchView('buy');
  return false;
}

async function startCheckoutFlow() {
  const t = $('chkLegalTerms');
  const w = $('chkLegalWaiver');
  if (!t || !w || !t.checked || !w.checked) {
    setGateMessage(
      'payGateMessage',
      'Please tick both consent checkboxes (Terms/Privacy and immediate digital delivery waiver) before continuing.'
    );
    return;
  }
  setGateMessage('payGateMessage', '');
  const btn = $('btnPurchaseLicense');
  if (btn) btn.disabled = true;
  try {
    const res = await window.cicHub.openCheckout({
      acceptedTerms: true,
      acceptedWaiver: true,
      termsVersion: state.auth.termsVersion || '2026-12-20-v1',
    });
    if (res.alreadyPaid) {
      state.auth = res.state;
      await Promise.all([loadCatalogAndRender(), refreshUsbDrives()]);
      return;
    }
    const checkoutActions = [
      { label: 'Close', className: 'btn btn-ghost', onClick: closeModal },
    ];
    if (res.checkoutUrl && (state.isWeb || res.popupBlocked)) {
      checkoutActions.push({
        label: 'Open Polar.sh Checkout ↗',
        className: 'btn btn-ghost',
        onClick: () => window.cicHub.openExternal(res.checkoutUrl),
      });
    }
    checkoutActions.push({
      label: 'Check License Status',
      className: 'btn btn-primary',
      onClick: async () => {
        closeModal();
        await refreshAuthAndCatalog(true);
      },
    });
    state.paying = true;
    openModal({
      title: 'Complete Payment in Browser',
      bodyHtml: `<p>${res.popupBlocked ? 'Your browser blocked the automatic popup. Click <strong>Open Polar.sh Checkout</strong> below' : 'Polar.sh checkout opened in a new tab'} for <strong>VIN ${esc(state.auth.vin || '—')}</strong>. Once payment completes, click <strong>Check License Status</strong> below.</p>`,
      actions: checkoutActions,
    });
  } catch (err) {
    const msg = cleanErr(err);
    await syncIfSignedOutError(err, msg);
    showError('Checkout Failed', msg);
  } finally {
    updatePayConsentButton();
  }
}

async function syncIfSignedOutError(err, msg) {
  if (/deactivated|expired|unauthorized/i.test(msg || '')) {
    state.auth = await window.cicHub.getAuthState();
    state.catalogState = null;
    state.selectedEcosystemIds.clear();
    resetStore();
    if (!state.auth.signedIn) {
      resetGarage();
      if (state.isWeb) closeModal(); // the reason is shown on the Sign In page
    }
    renderAll();
    if (!state.auth.signedIn && msg) {
      setAuthMessage(msg);
    }
  }
}

/* ---------- USB Management & Strict Clean Guard ---------- */
async function refreshUsbDrives() {
  try {
    state.drives = await window.cicHub.listUsbDrives();
    state.usbError = '';
  } catch (err) {
    state.drives = [];
    state.usbError = cleanErr(err);
  }
  if (state.drives.length > 0 && !state.drives.some((d) => d.letter === state.selectedDriveLetter)) {
    state.selectedDriveLetter = state.drives[0].letter;
  } else if (state.drives.length === 0) {
    state.selectedDriveLetter = '';
  }
  renderAll();
}

function promptCleanUsb(drive, onAfterSuccess) {
  openModal({
    title: `Clean ${drive.deviceId}`,
    bodyHtml: `<p>Delete all <strong>${drive.itemCount}</strong> item(s) on <strong>${esc(drive.deviceId)} (${esc(drive.label)})</strong>?</p>`,
    actions: [
      { label: 'Cancel', className: 'btn btn-ghost', onClick: closeModal },
      {
        label: `Clean ${drive.deviceId}`,
        className: 'btn btn-primary',
        onClick: async () => {
          openModal({
            title: `Cleaning ${drive.deviceId}`,
            bodyHtml: `<p>Removing files from ${esc(drive.deviceId)}...</p>`,
            locked: true,
          });
          try {
            await window.cicHub.cleanUsbDrive(drive.letter);
            await refreshUsbDrives();
            modalLocked = false;
            closeModal();
            if (onAfterSuccess) await onAfterSuccess();
          } catch (err) {
            modalLocked = false;
            showError('Clean Failed', cleanErr(err));
          }
        },
      },
    ],
  });
}

function promptFormatFat32(drive, onAfterSuccess) {
  if (!drive.canNativeFormatFat32) {
    openModal({
      title: `${drive.deviceId} Exceeds 32 GB`,
      bodyHtml: `<p>Windows cannot format drives over 32 GB as FAT32. Use a USB stick up to 32 GB, or format as FAT32 (MBR) with Rufus / GUIFormat.</p>`,
      actions: [{ label: 'Close', className: 'btn btn-primary', onClick: closeModal }],
    });
    return;
  }

  openModal({
    title: `Reset & Format ${drive.deviceId}`,
    bodyHtml: `<p>Erase all data on <strong>${esc(drive.deviceId)} (${esc(drive.label)}, ${formatBytes(drive.sizeBytes)})</strong> and format as <strong>FAT32</strong>?</p>`,
    actions: [
      { label: 'Cancel', className: 'btn btn-ghost', onClick: closeModal },
      {
        label: 'Format FAT32',
        className: 'btn btn-primary',
        onClick: async () => {
          openModal({
            title: `Formatting ${drive.deviceId}`,
            bodyHtml: `<p>Formatting ${esc(drive.deviceId)} as FAT32. Do not unplug the drive...</p>`,
            locked: true,
          });
          try {
            await window.cicHub.formatUsbFat32(drive.letter, 'CIC_APPS');
            await refreshUsbDrives();
            modalLocked = false;
            closeModal();
            if (onAfterSuccess) await onAfterSuccess();
          } catch (err) {
            modalLocked = false;
            showError('Format Failed', cleanErr(err));
          }
        },
      },
    ],
  });
}

async function runWithStrictCleanGuard(actionFn) {
  if (state.busy) return;

  if (state.isWeb) {
    await actionFn();
    return;
  }

  if (state.targetMode === 'folder') {
    if (!state.selectedFolderPath) {
      const picked = await window.cicHub.selectFolder();
      if (!picked) return;
      state.selectedFolderPath = picked;
      renderAll();
    }
    await actionFn({ mode: 'folder', folderPath: state.selectedFolderPath });
    return;
  }

  await refreshUsbDrives();
  const drive = getSelectedDrive();
  if (!drive) {
    openModal({
      title: 'No USB Drive Detected',
      bodyHtml: `<p>${esc(noDriveText())}</p>`,
      actions: [
        {
          label: 'Export to Folder',
          className: 'btn btn-ghost',
          onClick: async () => {
            closeModal();
            const picked = await window.cicHub.selectFolder();
            if (picked) {
              state.targetMode = 'folder';
              state.selectedFolderPath = picked;
              renderAll();
              await actionFn({ mode: 'folder', folderPath: picked });
            }
          },
        },
        { label: 'Close', className: 'btn btn-primary', onClick: closeModal },
      ],
    });
    return;
  }

  if (!drive.isFat32) {
    openModal({
      title: `${drive.deviceId} Is ${drive.fileSystem}`,
      bodyHtml: `<p>CIC requires a <strong>FAT32 (MBR)</strong> USB stick.</p>`,
      actions: [
        { label: 'Cancel', className: 'btn btn-ghost', onClick: closeModal },
        {
          label: 'Format FAT32 & Continue',
          className: 'btn btn-primary',
          onClick: () => {
            closeModal();
            promptFormatFat32(drive, () => runWithStrictCleanGuard(actionFn));
          },
        },
      ],
    });
    return;
  }

  const gptWarn = drive.isGpt
    ? `<p class="warn-hint"><strong>Warning:</strong> ${esc(drive.deviceId)} uses a <strong>GPT</strong> partition table. CIC headunits may not mount GPT drives — convert to <strong>MBR + FAT32</strong> (e.g. with Rufus) if the car does not detect the stick.</p>`
    : '';

  if (!drive.isEmpty) {
    const sample = drive.sampleItems.map(esc).join(', ');
    openModal({
      title: `Reset ${drive.deviceId} Before Installing`,
      bodyHtml: `<p><strong>${esc(drive.deviceId)}</strong> currently has ${drive.itemCount} item(s): ${sample}.</p><p>CIC Hub will wipe <strong>${esc(drive.deviceId)}</strong> clean before writing.</p>${gptWarn}`,
      actions: [
        { label: 'Cancel', className: 'btn btn-ghost', onClick: closeModal },
        {
          label: `Clean ${drive.deviceId} & Install`,
          className: 'btn btn-primary',
          onClick: async () => {
            closeModal();
            await actionFn({ mode: 'usb', driveLetter: drive.letter, allowAutoClean: true });
          },
        },
      ],
    });
    return;
  }

  if (drive.isGpt) {
    openModal({
      title: `${drive.deviceId} Uses GPT Partition Table`,
      bodyHtml: `${gptWarn}<p>Do you want to continue writing to ${esc(drive.deviceId)} anyway?</p>`,
      actions: [
        { label: 'Cancel', className: 'btn btn-ghost', onClick: closeModal },
        {
          label: 'Write Anyway',
          className: 'btn btn-primary',
          onClick: async () => {
            closeModal();
            await actionFn({ mode: 'usb', driveLetter: drive.letter, allowAutoClean: false });
          },
        },
      ],
    });
    return;
  }

  await actionFn({ mode: 'usb', driveLetter: drive.letter, allowAutoClean: false });
}

/* ---------- Build Execution ---------- */
function beginBuild(title) {
  state.busy = true;
  openModal({
    title,
    locked: true,
    bodyHtml: `
      <div class="progress-track"><div class="progress-fill" id="buildProgressFill"></div></div>
      <div class="progress-log" id="buildProgressLog"><div>Starting...</div></div>
    `,
    actions: [],
  });
}

function appendProgress({ pct, message }, cls = '') {
  const fill = $('buildProgressFill');
  const log = $('buildProgressLog');
  if (fill && typeof pct === 'number') fill.style.width = `${Math.max(0, Math.min(100, pct))}%`;
  if (log && message) {
    const line = document.createElement('div');
    if (cls) line.className = cls;
    line.textContent = message;
    log.appendChild(line);
    log.scrollTop = log.scrollHeight;
  }
}

/** What to do between the PC and the car. */
const ZIP_NEXT =
  'Unpack it and copy what is inside straight onto an empty FAT32 (MBR) stick, not in a folder. All the steps are in its README.';

function stickReady(target) {
  return target.mode === 'folder'
    ? 'Copy what is inside this folder, not the folder itself, to an empty FAT32 stick.'
    : 'Eject the stick on the computer before you pull it out.';
}

function finishBuild({ ok, targetDir, summary, errorMsg, deliveryMode = '' }) {
  state.busy = false;
  modalLocked = false;
  $('modalCloseBtn').classList.remove('hidden');

  const actionsEl = $('modalActions');
  actionsEl.innerHTML = '';

  if (ok) {
    appendProgress({ pct: 100, message: summary }, 'ok');
    if (state.isWeb) {
      if (deliveryMode === 'zip' && typeof window.cicHub.downloadLastZip === 'function') {
        const againBtn = document.createElement('button');
        againBtn.className = 'btn btn-ghost';
        againBtn.textContent = 'Download ZIP Again';
        againBtn.addEventListener('click', () => window.cicHub.downloadLastZip());
        actionsEl.appendChild(againBtn);
        $('modalBody').insertAdjacentHTML('beforeend', fat32Help());
      }
    } else {
      const openBtn = document.createElement('button');
      openBtn.className = 'btn btn-ghost';
      openBtn.textContent = 'Open Folder';
      openBtn.addEventListener('click', () => window.cicHub.openPath(targetDir));
      actionsEl.appendChild(openBtn);
    }

    const doneBtn = document.createElement('button');
    doneBtn.className = 'btn btn-primary';
    doneBtn.textContent = 'Done';
    doneBtn.addEventListener('click', closeModal);
    actionsEl.appendChild(doneBtn);
  } else {
    appendProgress({ pct: 100, message: errorMsg }, 'err');
    const closeBtn = document.createElement('button');
    closeBtn.className = 'btn btn-primary';
    closeBtn.textContent = 'Close';
    closeBtn.addEventListener('click', closeModal);
    actionsEl.appendChild(closeBtn);
  }
}

async function executeBuildFlash(target) {
  beginBuild(`${state.isWeb ? 'Flash ZIP' : 'Installing VIN-Licensed Flash Plugin'}${forCar()}`);
  try {
    const res = await window.cicHub.buildFlashCore({ target, ...carOfStick() });
    await refreshUsbDrives();
    const isZip = res.deliveryMode === 'zip';
    finishBuild({
      ok: true,
      targetDir: res.targetDir,
      deliveryMode: res.deliveryMode || '',
      summary: isZip
        ? `Downloaded ${res.zipFilename}. ${ZIP_NEXT}`
        : `Done (${res.filesWritten} files including CAP/license.lic). ${stickReady(target)} Plug USB into CIC glovebox port. Take the stick out as soon as the CIC restarts by itself.`,
    });
  } catch (err) {
    const msg = cleanErr(err);
    finishBuild({ ok: false, errorMsg: msg });
    await syncIfSignedOutError(err, msg);
  }
}

async function executeInstallEcosystem(target) {
  const ids = [...state.selectedEcosystemIds];
  if (ids.length === 0) return;
  beginBuild(`${state.isWeb ? 'ZIP with' : 'Installing'} ${ids.length} ${ids.length === 1 ? 'App' : 'Apps'}${forCar()}`);
  try {
    const res = await window.cicHub.buildHddApps({
      selectedAppIds: ids,
      versions: selectedVersions(),
      target,
      ...carOfStick(),
    });
    await refreshUsbDrives();
    const isZip = res.deliveryMode === 'zip';
    finishBuild({
      ok: true,
      targetDir: res.targetDir,
      deliveryMode: res.deliveryMode || '',
      summary: isZip
        ? `Downloaded ${res.zipFilename}. ${ZIP_NEXT}`
        : `Done (${res.filesWritten} files). ${stickReady(target)} Plug into CIC, then Custom Apps > Manage Apps > Install. When it is done, restart the CIC.`,
    });
  } catch (err) {
    const msg = cleanErr(err);
    finishBuild({ ok: false, errorMsg: msg });
    await syncIfSignedOutError(err, msg);
  }
}

async function executeBuildStandalone(pkg, target) {
  beginBuild(`Preparing ${pkg.name}${forCar()}`);
  try {
    const res = await window.cicHub.buildStandalone({ packageId: pkg.id, target, ...carOfStick() });
    await refreshUsbDrives();
    const isZip = res.deliveryMode === 'zip';
    finishBuild({
      ok: true,
      targetDir: res.targetDir,
      deliveryMode: res.deliveryMode || '',
      summary: isZip
        ? `Downloaded ${res.zipFilename}. ${ZIP_NEXT}`
        : `Done (${res.filesWritten} files). ${stickReady(target)} Plug USB into CIC glovebox port.`,
    });
  } catch (err) {
    const msg = cleanErr(err);
    finishBuild({ ok: false, errorMsg: msg });
    await syncIfSignedOutError(err, msg);
  }
}

async function executeBuildCompatibilityCheck(target) {
  const cc = state.compatInfo && state.compatInfo.compatibilityCheck;
  beginBuild(`Preparing ${(cc && cc.name) || 'Compatibility Check'}`);
  try {
    const res = await window.cicHub.buildCompatibilityCheck({ target });
    await refreshUsbDrives();
    const isZip = res.deliveryMode === 'zip';
    finishBuild({
      ok: true,
      targetDir: res.targetDir,
      deliveryMode: res.deliveryMode || '',
      summary: isZip
        ? `Downloaded ${res.zipFilename}. ${ZIP_NEXT}`
        : `Done (${res.filesWritten} files written). ${stickReady(target)} Plug USB into your CIC glovebox port to run the read-only test.`,
    });
  } catch (err) {
    finishBuild({ ok: false, errorMsg: cleanErr(err) });
  }
}

async function openCompatibilityCheckModal() {
  if (state.busy) return;

  openModal({
    title: 'Compatibility Check (Free Test)',
    wide: true,
    bodyHtml: `<p>Checking latest Compatibility Check package and scanning USB drives...</p>`,
    actions: [{ label: 'Close', className: 'btn btn-ghost', onClick: closeModal }],
  });

  let info;
  try {
    const [compatRes, drives] = await Promise.all([
      window.cicHub.getCompatibilityCheck(),
      window.cicHub.listUsbDrives().catch(() => []),
    ]);
    info = compatRes;
    state.compatInfo = compatRes;
    state.drives = drives || [];
    if (state.drives.length > 0 && !state.drives.some((d) => d.letter === state.selectedDriveLetter)) {
      state.selectedDriveLetter = state.drives[0].letter;
    } else if (state.drives.length === 0) {
      state.selectedDriveLetter = '';
    }
  } catch (err) {
    showError('Compatibility Check Unavailable', cleanErr(err));
    return;
  }

  if (!info || !info.available || !info.compatibilityCheck) {
    openModal({
      title: 'Compatibility Check',
      bodyHtml: `<p>No Compatibility Check package is published on the server yet. Please check back later or contact support.</p>`,
      actions: [{ label: 'Close', className: 'btn btn-primary', onClick: closeModal }],
    });
    return;
  }

  const cc = info.compatibilityCheck;
  if (state.isWeb) {
    const webActions = [
      { label: 'Close', className: 'btn btn-ghost', onClick: closeModal },
      {
        label: 'Download Test ZIP',
        className: 'btn btn-primary',
        onClick: async () => {
          closeModal();
          await executeBuildCompatibilityCheck();
        },
      },
    ];
    openModal({
      title: 'Compatibility Check (Free Test)',
      wide: true,
      bodyHtml: `
        <div class="compat-modal-box">
          <div class="compat-meta-card">
            <div class="compat-meta-head">
              <span class="compat-meta-title">${esc(cc.name || 'CIC Compatibility Check')}</span>
              <span class="mono-meta">Version ${esc(cc.version || '1.0')}</span>
            </div>
            ${cc.description ? `<div class="compat-meta-desc">${esc(cc.description)}</div>` : ''}
            ${cc.instructions ? `<div class="compat-meta-instr"><strong>How to run:</strong> ${esc(cc.instructions)}</div>` : ''}
            <div class="compat-meta-instr" style="margin-top:8px;"><strong>Note:</strong> The coding that matters is <code>REMOTE_HMI</code>, it must be <code>aktiv</code>. Usually this one is enough. If the menu still does not show after the installation, set <code>TERMINAL_UI</code>, <code>A4A</code> and <code>A4A_REMOTE_APPS</code> too, if your CIC has them.</div>
          </div>
          <p class="item-meta">Use a clean <strong>FAT32 (MBR)</strong> USB stick (zero Flash writes — read-only test).</p>
          ${fat32Help()}
        </div>
      `,
      actions: webActions,
    });
    return;
  }

  const renderCompatBody = () => {
    const driveRows =
      state.drives.length === 0
        ? `<div class="compat-meta-desc">No removable USB drive detected. Plug in a FAT32 (MBR) USB stick and click Rescan, or export to a local folder.</div>`
        : state.drives
            .map((d) => {
              const sel = state.selectedDriveLetter === d.letter;
              const status = d.isFat32
                ? d.isEmpty
                  ? `FAT32 · Empty${d.isGpt ? ' · GPT' : ''}`
                  : `FAT32 · ${d.itemCount} items${d.isGpt ? ' · GPT' : ''}`
                : `${d.fileSystem} · FAT32 required`;
              return `
                <button type="button" class="compat-drive-row${sel ? ' selected' : ''}" data-drive="${esc(d.letter)}">
                  <span><strong>${esc(d.deviceId)}</strong> ${esc(d.label || '')} (${formatBytes(d.sizeBytes)})</span>
                  <span class="mono-meta ${d.isFat32 && !d.isGpt ? (d.isEmpty ? 'ok' : '') : 'warn'}">${esc(status)}</span>
                </button>
              `;
            })
            .join('');

    const bodyHtml = `
      <div class="compat-modal-box">
        <div class="compat-meta-card">
          <div class="compat-meta-head">
            <span class="compat-meta-title">${esc(cc.name || 'CIC Compatibility Check')}</span>
            <span class="mono-meta">Version ${esc(cc.version || '1.0')}</span>
          </div>
          ${cc.description ? `<div class="compat-meta-desc">${esc(cc.description)}</div>` : ''}
          ${cc.instructions ? `<div class="compat-meta-instr"><strong>How to run:</strong> ${esc(cc.instructions)}</div>` : ''}
          <div class="compat-meta-instr" style="margin-top:8px;"><strong>Note:</strong> The coding that matters is <code>REMOTE_HMI</code>, it must be <code>aktiv</code>. You can ignore <code>TERMINAL_UI</code> and <code>A4A</code>.</div>
        </div>
        <div class="compat-drive-head">
          <span>Select USB Drive (Read-Only Test — 0 Flash Writes)</span>
          <button type="button" class="link-btn" id="btnCompatRescan">Rescan USB</button>
        </div>
        <div class="compat-drive-list">${driveRows}</div>
      </div>
    `;

    const selectedDrive = getSelectedDrive();
    openModal({
      title: 'Compatibility Check (Free Test)',
      wide: true,
      bodyHtml,
      actions: [
        { label: 'Close', className: 'btn btn-ghost', onClick: closeModal },
        {
          label: 'Export to Folder',
          className: 'btn btn-ghost',
          onClick: async () => {
            const picked = await window.cicHub.selectFolder();
            if (!picked) return;
            closeModal();
            await executeBuildCompatibilityCheck({ mode: 'folder', folderPath: picked });
          },
        },
        {
          label: selectedDrive ? `Write to ${selectedDrive.deviceId}` : 'Write to USB',
          className: 'btn btn-primary',
          disabled: !selectedDrive,
          onClick: async () => {
            state.targetMode = 'usb';
            closeModal();
            await runWithStrictCleanGuard(executeBuildCompatibilityCheck);
          },
        },
      ],
    });

    const rescanBtn = $('btnCompatRescan');
    if (rescanBtn) {
      rescanBtn.addEventListener('click', async () => {
        try {
          state.drives = (await window.cicHub.listUsbDrives()) || [];
        } catch {
          state.drives = [];
        }
        if (state.drives.length > 0 && !state.drives.some((d) => d.letter === state.selectedDriveLetter)) {
          state.selectedDriveLetter = state.drives[0].letter;
        } else if (state.drives.length === 0) {
          state.selectedDriveLetter = '';
        }
        renderCompatBody();
      });
    }

    document.querySelectorAll('.compat-drive-row').forEach((row) => {
      row.addEventListener('click', () => {
        state.selectedDriveLetter = row.dataset.drive || '';
        renderCompatBody();
      });
    });
  };

  renderCompatBody();
}

/* ---------- Data Sync & Events ---------- */
async function loadCatalogAndRender() {
  if (!storeIsOpen()) {
    state.catalogState = null;
    renderAll();
    return;
  }
  const carId = state.carId;
  try {
    const catalogState = await window.cicHub.loadCatalog(carId);
    if (state.carId !== carId) return; // another car was opened in the meantime
    state.catalogState = catalogState;
    forgetFailedPictures();
    renderAll();
    renderAppPage();
    if (state.view === 'issues') loadIssues();
    loadCommunity(); // likes appear when they arrive
  } catch (err) {
    if (state.carId !== carId) return;
    const msg = cleanErr(err);
    await syncIfSignedOutError(err, msg);
    showError('Catalog Error', msg);
  }
}

async function refreshAuthAndCatalog(showUnpaidHint = false) {
  setGateMessage('payGateMessage', '');
  try {
    state.auth = await window.cicHub.refreshEntitlements();
    if (storeIsOpen()) {
      await Promise.all([loadCatalogAndRender(), refreshUsbDrives()]);
    } else {
      state.catalogState = null;
      renderAll();
      if (showUnpaidHint && state.auth.signedIn && state.auth.vin && !state.auth.hasPaid) {
        setGateMessage(
          'payGateMessage',
          `Payment not confirmed yet. If you just paid, wait a minute and check again. Still nothing after 5 minutes? Don't pay again: write to ${getSupportEmail()} with the order number from the Polar email.`
        );
      }
    }
  } catch (err) {
    const msg = cleanErr(err);
    await syncIfSignedOutError(err, msg);
    if (state.auth.signedIn && !state.isWeb && !state.auth.hasPaid) {
      setGateMessage('payGateMessage', msg);
    } else if (state.auth.signedIn) {
      showError('Account Sync Failed', msg);
    }
  }
}

/** Back from the browser after a payment: the license shows up without another click. */
async function checkPaymentOnReturn() {
  if (state.isWeb) return checkGaragePayment();
  if (!state.paying || state.busy || !state.auth.signedIn || state.auth.hasPaid) return;
  try {
    const auth = await window.cicHub.refreshEntitlements();
    if (!auth.signedIn) {
      state.auth = auth;
      state.paying = false;
      closeModal();
      renderAll();
      setAuthMessage(auth.accountError);
      return;
    }
    if (!auth.hasPaid || !state.paying) return;
    state.paying = false;
    state.auth = auth;
    closeModal();
    await Promise.all([loadCatalogAndRender(), refreshUsbDrives()]);
  } catch {
    // The buttons on the page show errors
  }
}

async function handleSignOut() {
  state.paying = false;
  resetGarage();
  state.auth = await window.cicHub.signOut();
  state.catalogState = null;
  state.selectedEcosystemIds.clear();
  resetStore();
  forgetPlace();
  setGateMessage('vinGateMessage', '');
  setGateMessage('payGateMessage', '');
  setAuthMessage('');
  if ($('voucherInput')) $('voucherInput').value = '';
  if ($('voucherForm')) $('voucherForm').classList.add('hidden');
  resetPayConsentChecks();
  renderAll();
}

function wireEvents() {
  wireStoreEvents();
  wireIssueEvents();
  wireGarageEvents();
  $('btnProposeApp').addEventListener('click', async () => {
    try {
      await window.cicHub.emailAppProposal();
    } catch {
      showError('No Mail Program Found', `Write to ${DEFAULT_SUPPORT_EMAIL} and tell us about your app.`);
    }
  });
  $('btnDiscord').addEventListener('click', () => window.cicHub.openExternal(DISCORD_URL));
  $('tabSignIn').addEventListener('click', () => setAuthMode('signin'));
  $('tabSignUp').addEventListener('click', () => setAuthMode('signup'));

  $('authForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    setAuthMessage('');
    const email = $('authEmail').value.trim();
    const password = $('authPassword').value;
    const btn = $('btnAuthSubmit');
    btn.disabled = true;

    try {
      const rememberMe = $('chkRememberMe') ? Boolean($('chkRememberMe').checked) : true;
      if (state.authMode === 'signup') {
        const fullName = $('authFullName') ? $('authFullName').value.trim() : '';
        const vin = cleanVin($('authVin').value);
        const confirmVin = cleanVin($('authVinConfirm').value);
        if (fullName.length < 2) {
          throw new Error('Enter your full name (at least 2 characters).');
        }
        if (!state.isWeb && !VIN17_RE.test(vin)) {
          throw new Error('VIN must be 17 characters (A-Z excluding I, O, Q, and digits 0-9).');
        }
        if (vin !== confirmVin) {
          throw new Error('VIN and Confirm VIN do not match.');
        }
        const res = await window.cicHub.signUp({ fullName, email, password, vin, confirmVin, rememberMe });
        if (res.needsEmailConfirmation) {
          setAuthMode('signin'); // clears the old message, so it must come first
          setAuthMessage(
            res.signedUpBefore
              ? `Confirmation link sent again to ${res.email}. You signed up with this email before, so your first password is still the one that counts. Confirm your email, then Sign In. If you don't know that password, use Forgot password after confirming.`
              : `Confirmation link sent to ${res.email}. Confirm your email, then Sign In. No email after 5 minutes? Look in the spam folder.`,
            true
          );
          return;
        }
        state.auth = res.state;
      } else {
        state.auth = await window.cicHub.signIn({ email, password, rememberMe });
      }
      forgetPlace();
      if (storeIsOpen()) {
        await Promise.all([loadCatalogAndRender(), refreshUsbDrives()]);
      } else {
        renderAll();
      }
    } catch (err) {
      setAuthMessage(cleanErr(err));
    } finally {
      btn.disabled = false;
    }
  });

  $('vinGateForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    setGateMessage('vinGateMessage', '');
    const fullName = $('vinGateName') ? $('vinGateName').value.trim() : '';
    const vin = cleanVin($('vinGateInput').value);
    const confirmVin = cleanVin($('vinGateConfirm').value);
    const btn = $('btnVinGateSubmit');
    btn.disabled = true;
    try {
      if (fullName.length < 2) {
        throw new Error('Enter your full name (at least 2 characters).');
      }
      if (!VIN17_RE.test(vin)) {
        throw new Error('VIN must be 17 characters (A-Z excluding I, O, Q, and digits 0-9).');
      }
      if (vin !== confirmVin) {
        throw new Error('VIN and Confirm VIN do not match.');
      }
      state.auth = await window.cicHub.registerVin({ fullName, vin, confirmVin });
      state.view = 'welcome';
      if (state.auth.hasPaid) {
        await Promise.all([loadCatalogAndRender(), refreshUsbDrives()]);
      } else {
        renderAll();
      }
    } catch (err) {
      setGateMessage('vinGateMessage', cleanErr(err));
    } finally {
      btn.disabled = false;
    }
  });

  $('btnForgotPassword').addEventListener('click', async () => {
    const email = $('authEmail').value.trim();
    try {
      await window.cicHub.resetPassword(email);
      setAuthMessage('Password reset email sent. Check your inbox (and spam folder).', true);
    } catch (err) {
      setAuthMessage(cleanErr(err));
    }
  });

  if ($('btnResendConfirm')) {
    $('btnResendConfirm').addEventListener('click', async () => {
      const email = $('authEmail').value.trim();
      try {
        await window.cicHub.resendConfirmation(email);
        setAuthMessage('Confirmation email resent. Check your inbox (and spam folder).', true);
      } catch (err) {
        setAuthMessage(cleanErr(err));
      }
    });
  }

  $('btnSignOut').addEventListener('click', handleSignOut);
  $('btnVinGateSignOut').addEventListener('click', handleSignOut);
  $('btnOfflineGateSignOut').addEventListener('click', handleSignOut);
  $('btnRetryAccount').addEventListener('click', async () => {
    const btn = $('btnRetryAccount');
    btn.disabled = true;
    btn.textContent = 'Connecting...';
    try {
      state.auth = await window.cicHub.getAuthState();
      renderAll();
      if (!state.auth.signedIn) setAuthMessage(state.auth.accountError);
      if (storeIsOpen()) {
        await Promise.all([loadCatalogAndRender(), refreshUsbDrives()]);
      }
    } finally {
      btn.disabled = false;
      btn.textContent = 'Try Again';
    }
  });
  window.addEventListener('focus', checkPaymentOnReturn);

  // Compatibility Check buttons (visible only after signing in)
  for (const id of [
    'btnWelcomeCompatCheck',
    'btnPayCompatCheck',
    'btnFlashCompatCheck',
    'btnHelpCompatCheck',
  ]) {
    const el = $(id);
    if (el) el.addEventListener('click', openCompatibilityCheckModal);
  }

  // Welcome shortcuts & Buy Me a Coffee
  if ($('btnWelcomeHowTo')) $('btnWelcomeHowTo').addEventListener('click', () => switchView('help'));
  if ($('btnWelcomeBuy')) $('btnWelcomeBuy').addEventListener('click', () => switchView('buy'));
  if ($('btnBuyMeACoffee')) {
    $('btnBuyMeACoffee').addEventListener('click', () =>
      window.cicHub.openExternal(getLinks().buyMeACoffee || BUY_ME_A_COFFEE_URL)
    );
  }
  if ($('btnContactCoffee')) {
    $('btnContactCoffee').addEventListener('click', () =>
      window.cicHub.openExternal(getLinks().buyMeACoffee || BUY_ME_A_COFFEE_URL)
    );
  }

  // Support Email buttons
  if ($('btnCopySupportEmail')) {
    $('btnCopySupportEmail').addEventListener('click', () =>
      copyTextWithNotice(getSupportEmail(), 'Support email')
    );
  }
  if ($('btnHowToCopyEmail')) {
    $('btnHowToCopyEmail').addEventListener('click', () =>
      copyTextWithNotice(getSupportEmail(), 'Support email')
    );
  }
  if ($('btnEmailSupport')) {
    $('btnEmailSupport').addEventListener('click', () => {
      copyTextWithNotice(getSupportEmail(), 'Support email');
      if (state.isWeb) window.location.href = `mailto:${getSupportEmail()}`; // nothing happens without a mail program
    });
  }

  // Main Navigation
  document.querySelectorAll('.nav-btn').forEach((btn) => {
    btn.addEventListener('click', () => switchView(btn.dataset.view));
  });
  $('sidebarUsbBtn').addEventListener('click', () => switchView('usb'));

  // Update Banner
  if ($('btnDownloadUpdate')) {
    $('btnDownloadUpdate').addEventListener('click', () => {
      if (state.appRelease && state.appRelease.downloadUrl) {
        window.cicHub.openExternal(state.appRelease.downloadUrl);
      }
    });
  }
  if ($('btnDismissUpdate')) {
    $('btnDismissUpdate').addEventListener('click', () => {
      $('updateBanner').classList.add('hidden');
    });
  }

  // Paywall & Vouchers
  if ($('chkLegalTerms')) $('chkLegalTerms').addEventListener('change', updatePayConsentButton);
  if ($('chkLegalWaiver')) $('chkLegalWaiver').addEventListener('change', updatePayConsentButton);
  if ($('btnEditVinBeforePay')) {
    $('btnEditVinBeforePay').addEventListener('click', () => {
      if (state.auth.hasPaid) return;
      openModal({
        title: 'Edit Vehicle VIN (Before Payment)',
        bodyHtml: `
          <p>Fix a typo in your 17-character VIN before purchasing. Once your license is issued, VIN is permanently locked.</p>
          <label class="field">
            <span>New Vehicle VIN (17 characters)</span>
            <input type="text" id="modalEditVin1" maxlength="25" class="mono" value="${esc(state.auth.vin || '')}" spellcheck="false" />
          </label>
          <label class="field">
            <span>Confirm VIN</span>
            <input type="text" id="modalEditVin2" maxlength="25" class="mono" value="${esc(state.auth.vin || '')}" spellcheck="false" />
          </label>
          <div class="form-msg hidden" id="modalEditVinMsg"></div>
        `,
        actions: [
          { label: 'Cancel', className: 'btn btn-ghost', onClick: closeModal },
          {
            label: 'Save VIN',
            className: 'btn btn-primary',
            onClick: async () => {
              const v1 = cleanVin($('modalEditVin1').value);
              const v2 = cleanVin($('modalEditVin2').value);
              if (!VIN17_RE.test(v1)) {
                setGateMessage('modalEditVinMsg', 'VIN must be 17 characters (A-Z excluding I, O, Q, and digits 0-9).');
                return;
              }
              if (v1 !== v2) {
                setGateMessage('modalEditVinMsg', 'VIN and Confirm VIN do not match.');
                return;
              }
              try {
                state.auth = await window.cicHub.registerVin({
                  fullName: state.auth.fullName || '',
                  vin: v1,
                  confirmVin: v2,
                });
                closeModal();
                renderAll();
                if (state.paying) {
                  setGateMessage(
                    'payGateMessage',
                    'VIN saved. Close the payment page that is still open in your browser and open a new one from here.'
                  );
                }
              } catch (err) {
                setGateMessage('modalEditVinMsg', cleanErr(err));
              }
            },
          },
        ],
      });
    });
  }
  $('btnPurchaseLicense').addEventListener('click', startCheckoutFlow);
  $('btnRefreshPayment').addEventListener('click', () => refreshAuthAndCatalog(true));

  // Built-in Legal Viewer links
  document.querySelectorAll('[data-legal-tab]').forEach((el) => {
    el.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      openLegalModal(el.dataset.legalTab || 'terms');
    });
  });

  $('btnToggleVoucher').addEventListener('click', () => {
    const form = $('voucherForm');
    form.classList.toggle('hidden');
    if (!form.classList.contains('hidden')) {
      $('voucherInput').focus();
    }
  });

  $('voucherForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    setGateMessage('payGateMessage', '');
    if ($('chkLegalTerms') && !$('chkLegalTerms').checked) {
      setGateMessage('payGateMessage', 'Please accept the Terms of Service & Privacy Policy first.');
      return;
    }
    const code = $('voucherInput').value.trim().toUpperCase();
    if (!code) {
      setGateMessage('payGateMessage', 'Enter a voucher code first.');
      return;
    }
    const btn = $('btnApplyVoucher');
    btn.disabled = true;
    try {
      const res = await window.cicHub.redeemVoucher({
        code,
        acceptedTerms: true,
        acceptedWaiver: Boolean($('chkLegalWaiver') && $('chkLegalWaiver').checked),
        termsVersion: state.auth.termsVersion || '2026-12-20-v1',
      });
      if (res.unlocked) {
        $('voucherInput').value = '';
        state.auth = res.state;
        state.view = 'welcome';
        await Promise.all([loadCatalogAndRender(), refreshUsbDrives()]);
        return;
      }
      const voucherActions = [{ label: 'Close', className: 'btn btn-ghost', onClick: closeModal }];
      if (res.checkoutUrl && (state.isWeb || res.popupBlocked)) {
        voucherActions.push({
          label: 'Open Polar.sh Checkout ↗',
          className: 'btn btn-ghost',
          onClick: () => window.cicHub.openExternal(res.checkoutUrl),
        });
      }
      voucherActions.push({
        label: 'Check License Status',
        className: 'btn btn-primary',
        onClick: async () => {
          closeModal();
          await refreshAuthAndCatalog(true);
        },
      });
      state.paying = true;
      openModal({
        title: 'Discount Applied in Browser',
        bodyHtml: `<p>${res.popupBlocked ? 'Your browser blocked the automatic popup. Click <strong>Open Polar.sh Checkout</strong> below' : 'Polar.sh checkout opened'} with voucher <strong>${esc(code)}</strong> applied for <strong>VIN ${esc(state.auth.vin || '—')}</strong>. Once payment completes, click <strong>Check License Status</strong>.</p>`,
        actions: voucherActions,
      });
    } catch (err) {
      setGateMessage('payGateMessage', cleanErr(err));
    } finally {
      btn.disabled = false;
    }
  });

  // Builders (paid only — server also re-verifies on every download)
  $('btnRefreshCatalog').addEventListener('click', () => refreshAuthAndCatalog(false));
  $('btnInstallFlash').addEventListener('click', () => {
    if (!requirePaidGate()) return;
    runWithStrictCleanGuard(executeBuildFlash);
  });
  $('btnInstallEcosystem').addEventListener('click', () => {
    if (!requirePaidGate()) return;
    confirmAlphaApps(() => runWithStrictCleanGuard(executeInstallEcosystem));
  });

  $('btnSelectAll').addEventListener('click', () => {
    if (!requirePaidGate()) return;
    getEcosystemApps()
      .filter((a) => !a.needsPurchase && appChannel(a) !== 'alpha' && !state.selectedEcosystemIds.has(a.id))
      .forEach((a) => selectApp(a));
    renderStoreView();
  });

  $('btnClearAll').addEventListener('click', () => {
    state.selectedEcosystemIds.clear();
    store.versions.clear();
    renderStoreView();
  });

  // USB
  $('btnRescanUsb').addEventListener('click', refreshUsbDrives);
  $('btnChooseFolder').addEventListener('click', async () => {
    try {
      const picked = await window.cicHub.selectFolder();
      if (picked) {
        state.targetMode = 'folder';
        state.selectedFolderPath = picked;
        renderAll();
      }
    } catch (err) {
      showError('Folder Selection Failed', cleanErr(err));
    }
  });
  if ($('btnMobileMenu')) {
    $('btnMobileMenu').addEventListener('click', () => {
      if ($('appSidebar')) $('appSidebar').classList.toggle('open');
      if ($('mobileNavBackdrop')) $('mobileNavBackdrop').classList.toggle('hidden');
      rememberPlace(true);
    });
  }
  if ($('mobileNavBackdrop')) {
    $('mobileNavBackdrop').addEventListener('click', closeMobileMenu);
  }
  $('btnFormatUsb').addEventListener('click', () => {
    const d = getSelectedDrive();
    if (d) promptFormatFat32(d);
  });
  $('btnCleanUsb').addEventListener('click', () => {
    const d = getSelectedDrive();
    if (d && !d.isEmpty) promptCleanUsb(d);
  });

  // Contact
  $('btnContactGithub').addEventListener('click', () => window.cicHub.openExternal(getLinks().githubRepo));
  $('btnContactLinks').addEventListener('click', () => window.cicHub.openExternal(getLinks().linktree));

  // Maintenance retry button
  if ($('btnRetryMaintenance')) {
    $('btnRetryMaintenance').addEventListener('click', async () => {
      const btn = $('btnRetryMaintenance');
      btn.disabled = true;
      btn.textContent = 'Checking...';
      try {
        state.auth = await window.cicHub.getAuthState();
        renderAll();
        await checkAppUpdateInBackground();
        if (!state.auth.maintenanceMode && storeIsOpen()) {
          await Promise.all([loadCatalogAndRender(), refreshUsbDrives()]);
        }
      } finally {
        btn.disabled = false;
        btn.textContent = 'Check Again';
      }
    });
  }

  // Modal
  $('modalCloseBtn').addEventListener('click', closeModal);
  $('modalBackdrop').addEventListener('click', (e) => {
    if (e.target === $('modalBackdrop')) closeModal();
  });

  window.cicHub.onBuildProgress((p) => appendProgress(p));
}

async function init() {
  wireEvents();
  const info = await window.cicHub.getAppInfo();
  state.appVersion = info.version || '1.0.0';
  state.isWeb = Boolean(info.isWeb);
  if (state.isWeb) {
    state.view = '';
    document.body.classList.add('is-web');
    window.addEventListener('popstate', onBrowserBack);
    window.addEventListener('beforeunload', (e) => {
      if (state.busy) e.preventDefault(); // the browser asks before it closes a page that still makes the ZIP
    });
    if ($('authRememberWrap')) $('authRememberWrap').classList.remove('hidden');
    if ($('authBackSiteWrap')) $('authBackSiteWrap').classList.remove('hidden');
    if ($('sidebarBackSite')) $('sidebarBackSite').classList.remove('hidden');
    if ($('chkRememberMe') && typeof window.cicHub.getRememberMe === 'function') {
      $('chkRememberMe').checked = Boolean(window.cicHub.getRememberMe());
    }
  }
  $('appVersion').textContent = state.isWeb ? `${state.appVersion} Web` : state.appVersion;
  state.auth = await window.cicHub.getAuthState();
  renderAll();
  if (!state.auth.signedIn && state.auth.configured) setAuthMessage(state.auth.accountError);
  if (state.isWeb && state.auth.garage && history.state) showPlace(history.state);
  checkAppUpdateInBackground();
  loadNews();
  if (storeIsOpen()) {
    await Promise.all([loadCatalogAndRender(), refreshUsbDrives()]);
  }
}

init();
