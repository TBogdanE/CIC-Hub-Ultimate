'use strict';

/* App Store (CIC Hub 1.1): cards, app page, versions, likes and feedback.
 * Loaded before app.js and shares its helpers ($, esc, state, openModal, cleanErr ...). */

const store = {
  pictures: new Map(), // media filename -> data URL, or a pending Promise
  community: null, // { appId: { likes, liked, comments, works } } or null when it could not be loaded
  versions: new Map(), // appId -> sha256 of the old version the user chose
  page: null, // { appId, picture, thread, nextBefore, error, loading, replyTo, sending }
};

/** The Feedback section of the app pages and its number on the cards. true brings both back, the server is ready. */
const SHOW_FEEDBACK = false;

const XDRIVE_ID = 'xdrive-switch'; // has its own entry in the menu

const CHANNEL_LABEL = { beta: 'BETA', alpha: 'ALPHA' };
const WORKS_LABEL = { yes: 'Works', partly: 'Works partly', no: 'Does not work' };

const ICON_HEART =
  '<svg viewBox="0 0 20 20" width="15" height="15" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" aria-hidden="true"><path d="M10 16.4S3.4 12.6 3.4 8.1A3.5 3.5 0 0 1 10 6.4a3.5 3.5 0 0 1 6.6 1.7c0 4.5-6.6 8.3-6.6 8.3z"/></svg>';
const ICON_TALK =
  '<svg viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 4.5h13v9H9l-3.5 3v-3h-2z"/></svg>';

/* ---------- Catalog helpers ---------- */
function appChannel(app) {
  const c = String(app.channel || '').toLowerCase();
  if (['alpha', 'beta', 'stable'].includes(c)) return c;
  const m = String(app.name || '').match(/\((alpha|beta)\)\s*$/i);
  return m ? m[1].toLowerCase() : 'stable';
}

function appName(app) {
  return String(app.name || '').replace(/\s*\((alpha|beta)\)\s*$/i, '');
}

function fmtDay(iso) {
  const d = iso ? new Date(iso) : null;
  if (!d || Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

/** "Version 1.2", or nothing when the version was published without a number: a build code tells a customer nothing. */
function versionName(v) {
  return v.versionLabel ? `Version ${v.versionLabel}` : '';
}

function findApp(appId) {
  return getEcosystemApps().find((a) => a.id === appId) || null;
}

/** The old version chosen for this app, or null when the latest one is used. */
function chosenOldVersion(app) {
  const sha = store.versions.get(app.id);
  return (sha && (app.versions || []).find((v) => v.sha256 === sha)) || null;
}

function selectApp(app, sha256 = null) {
  if (app.needsPurchase) return;
  state.selectedEcosystemIds.add(app.id);
  if (sha256 && sha256 !== app.sha256) store.versions.set(app.id, sha256);
  else store.versions.delete(app.id);
}

function unselectApp(appId) {
  state.selectedEcosystemIds.delete(appId);
  store.versions.delete(appId);
}

function resetStore() {
  store.pictures.clear();
  store.community = null;
  store.versions.clear();
  resetIssues();
  closeAppPage();
}

/** { appId: sha256 } for the selected apps that use an old version. */
function selectedVersions() {
  const out = {};
  for (const [id, sha] of store.versions) if (state.selectedEcosystemIds.has(id)) out[id] = sha;
  return out;
}

/* ---------- Pictures (downloaded and verified by the main process) ---------- */
function loadPicture(filename) {
  const cached = store.pictures.get(filename);
  if (cached) return Promise.resolve(cached);
  const pending = window.cicHub.getStorePicture(filename).then((url) => {
    store.pictures.set(filename, url);
    return url;
  });
  store.pictures.set(filename, pending);
  return pending;
}

/** After Refresh, pictures that failed are asked for again. */
function forgetFailedPictures() {
  for (const [filename, p] of store.pictures) if (typeof p !== 'string') store.pictures.delete(filename);
}

function fillPicture(box, media, alt) {
  const show = (url) => {
    const img = document.createElement('img');
    img.src = url;
    img.alt = alt;
    box.replaceChildren(img);
  };
  const cached = store.pictures.get(media.filename);
  if (typeof cached === 'string') show(cached);
  else loadPicture(media.filename).then(show, () => {});
}

/* ---------- Likes and feedback numbers ---------- */
async function loadCommunity() {
  try {
    const res = await window.cicHub.community('summary');
    store.community = res.apps || {};
  } catch {
    store.community = null; // the store works without them
  }
  renderStoreView();
  renderAppPage();
}

function appNumbers(appId) {
  return (
    (store.community && store.community[appId]) || {
      likes: 0,
      liked: false,
      comments: 0,
      works: { yes: 0, partly: 0, no: 0 },
    }
  );
}

async function toggleLike(appId) {
  if (!store.community) return;
  const before = appNumbers(appId);
  const liked = !before.liked;
  store.community[appId] = { ...before, liked, likes: Math.max(0, before.likes + (liked ? 1 : -1)) };
  renderStoreView();
  renderAppPageHead();
  try {
    const res = await window.cicHub.community('like', { appId, liked });
    store.community[appId] = { ...appNumbers(appId), liked: res.liked, likes: res.likes };
  } catch (err) {
    store.community[appId] = before;
    showError('Like Not Saved', cleanErr(err));
  }
  renderStoreView();
  renderAppPageHead();
}

/* ---------- Store view ---------- */
function renderAppCard(app) {
  const selected = state.selectedEcosystemIds.has(app.id);
  const old = selected ? chosenOldVersion(app) : null;
  const channel = appChannel(app);
  const n = appNumbers(app.id);
  const name = appName(app);

  const card = document.createElement('article');
  card.className = `app-card${selected ? ' selected' : ''}`;
  card.dataset.app = app.id;
  card.innerHTML = `
    <div class="app-card-pic"><span class="pic-name" aria-hidden="true">${esc(name)}</span></div>
    <div class="app-card-body">
      <div class="app-card-title">
        <button type="button" class="app-card-name">${esc(name)}</button>
        ${CHANNEL_LABEL[channel] ? `<span class="channel-pill ${channel}">${CHANNEL_LABEL[channel]}</span>` : ''}
        ${app.needsPurchase && !app.needsLicense ? '<span class="channel-pill">ADD-ON</span>' : ''}
      </div>
      <p class="app-card-desc">${esc(app.description)}</p>
      <div class="app-card-foot">
        ${
          store.community
            ? `<button type="button" class="stat-btn${n.liked ? ' on' : ''}" data-act="like" aria-pressed="${n.liked}" aria-label="Like ${esc(name)}">${ICON_HEART}<span>${Number(n.likes)}</span></button>
               ${SHOW_FEEDBACK ? `<button type="button" class="stat-btn" data-act="talk" aria-label="Feedback for ${esc(name)}">${ICON_TALK}<span>${Number(n.comments)}</span></button>` : ''}`
            : '<span></span>'
        }
        ${
          app.needsPurchase
            ? `<button type="button" class="btn btn-sm ${app.needsLicense ? 'btn-ghost' : 'btn-primary'}" data-act="buy"${canBuy(app) ? '' : ' disabled'}>${buyLabel(app)}</button>`
            : `<button type="button" class="btn btn-sm ${selected ? 'btn-ghost' : 'btn-primary'}" data-act="add">${selected ? 'Remove' : 'Add'}</button>`
        }
      </div>
      ${old ? `<div class="app-card-old">${esc(versionName(old) || 'An older version')} is selected</div>` : ''}
    </div>
  `;
  const cover = (app.media || [])[0];
  if (cover) fillPicture(card.querySelector('.app-card-pic'), cover, name);

  card.addEventListener('click', (e) => {
    const act = e.target.closest('[data-act]');
    if (!act) openAppPage(app.id);
    else if (act.dataset.act === 'like') toggleLike(app.id);
    else if (act.dataset.act === 'buy') openBuyDialog(app);
    else if (act.dataset.act === 'talk') openAppPage(app.id, { toFeedback: true });
    else {
      if (selected) unselectApp(app.id);
      else selectApp(app);
      renderStoreView();
    }
  });
  return card;
}

function renderStoreView() {
  const catalog = getCatalog();
  const mainGrid = $('ecosystemList');
  const alphaGrid = $('alphaList');
  if (!catalog) {
    mainGrid.innerHTML =
      '<p class="item-meta">Could not load apps from server. Check your internet connection and click Refresh.</p>';
    $('alphaSection').classList.add('hidden');
    updateStoreActionBar();
    return;
  }

  const src = state.catalogState ? state.catalogState.source : 'locked';
  $('syncDot').className = `dot${src === 'online' ? ' ok' : ''}`;
  $('syncLabel').textContent = src === 'online' ? 'Licensed · Refresh' : 'Refresh';

  const apps = getEcosystemApps();
  const validIds = new Set(apps.map((a) => a.id));
  for (const id of [...state.selectedEcosystemIds]) if (!validIds.has(id)) unselectApp(id);
  for (const app of apps) if (app.needsPurchase) unselectApp(app.id); // for example after a refund
  for (const app of apps) if (store.versions.has(app.id) && !chosenOldVersion(app)) store.versions.delete(app.id);

  const alpha = apps.filter((a) => appChannel(a) === 'alpha');
  const main = apps.filter((a) => appChannel(a) !== 'alpha');
  mainGrid.replaceChildren(...main.map(renderAppCard));
  alphaGrid.replaceChildren(...alpha.map(renderAppCard));
  $('alphaSection').classList.toggle('hidden', alpha.length === 0);

  renderPlannedApps(catalog);
  updateStoreActionBar();
}

/** Alpha apps are never written to a stick without this question. */
function confirmAlphaApps(onYes) {
  const alpha = getEcosystemApps().filter(
    (a) => state.selectedEcosystemIds.has(a.id) && appChannel(a) === 'alpha'
  );
  if (!alpha.length) {
    onYes();
    return;
  }
  const names = alpha.map(appName).join(', ');
  openModal({
    title: 'Alpha Apps Selected',
    bodyHtml: `<p><strong>${esc(names)}</strong> ${alpha.length === 1 ? 'is' : 'are'} still being tested and may not work on your car.</p><p>You can remove ${alpha.length === 1 ? 'it' : 'them'} any time in the car: <strong>Custom Apps &rarr; Manage Apps &rarr; Delete</strong>.</p>`,
    actions: [
      { label: 'Cancel', className: 'btn btn-ghost', onClick: closeModal },
      {
        label: 'Install Anyway',
        className: 'btn btn-primary',
        onClick: () => {
          closeModal();
          onYes();
        },
      },
    ],
  });
}

/* ---------- Paid add-ons ---------- */
function canBuy(app) {
  return state.isWeb ? canUnlock(app) : Boolean(app.onSale && app.priceEur);
}

function buyLabel(app) {
  if (state.isWeb) return unlockLabel(app);
  return canBuy(app) ? `Buy €${Number(app.priceEur)} + tax` : 'Not on sale yet';
}

function openBuyDialog(app) {
  if (state.isWeb) {
    unlockApp(app); // licenses are bought once and used per car (garage.js)
    return;
  }
  if (!canBuy(app)) return;
  const name = appName(app);
  openModal({
    title: `${name}, €${Number(app.priceEur)} + tax, one-time`,
    bodyHtml: `
      <p>Add-on for Custom Apps, for <strong>VIN ${esc(state.auth.vin)}</strong>. The supported models are on the app page. The free Compatibility Check shows whether Custom Apps suits your CIC. If you have a discount code, enter it on the payment page.</p>
      <div class="legal-checks">
        <label class="legal-check-row"><input type="checkbox" data-buy-check /><span>I read the warning and the supported models on the app page. ${app.id === 'xdrive-switch' ? 'I know it is made for snow play, drifting and sliding, not for daily driving. ' : ''}I accept that ${esc(name)} may not work on my car, and I use it at my own risk.</span></label>
        <label class="legal-check-row"><input type="checkbox" data-buy-check /><span>I accept the Terms of Service, Privacy Policy and Refund Policy (Help &amp; Support).</span></label>
        <label class="legal-check-row"><input type="checkbox" data-buy-check /><span>I want it delivered right after payment, I give up the 14-day EU right of withdrawal and I know that <strong>no refunds</strong> are offered.</span></label>
      </div>
      <div class="form-msg hidden" id="buyMsg"></div>
    `,
    actions: [
      { label: 'Compatibility Check', className: 'btn btn-ghost', onClick: () => openCompatibilityCheckModal() },
      { label: `Buy ${name}`, className: 'btn btn-primary', disabled: true, onClick: () => buyApp(app) },
    ],
  });
  const checks = [...document.querySelectorAll('[data-buy-check]')];
  const buy = $('modalActions').lastElementChild;
  checks.forEach((c) => c.addEventListener('change', () => (buy.disabled = !checks.every((x) => x.checked))));
}

async function buyApp(app) {
  const buy = $('modalActions').lastElementChild;
  buy.disabled = true;
  setGateMessage('buyMsg', '');
  try {
    const res = await window.cicHub.openCheckout({
      acceptedTerms: true,
      acceptedWaiver: true,
      termsVersion: state.auth.termsVersion || '',
      appId: app.id,
    });
    if (res.alreadyPaid) await checkPurchase(app.id);
    else openPaymentDialog(app, '', res.checkoutUrl || '', Boolean(res.popupBlocked));
  } catch (err) {
    buy.disabled = false;
    setGateMessage('buyMsg', cleanErr(err));
  }
}

function openPaymentDialog(app, message = '', checkoutUrl = '', popupBlocked = false) {
  const actions = [{ label: 'Close', className: 'btn btn-ghost', onClick: closeModal }];
  if (checkoutUrl && (state.isWeb || popupBlocked)) {
    actions.push({
      label: 'Open Checkout ↗',
      className: 'btn btn-ghost',
      onClick: () => window.cicHub.openExternal(checkoutUrl),
    });
  }
  actions.push({
    label: 'I Paid, Check Now',
    className: 'btn btn-primary',
    onClick: () => checkPurchase(app.id),
  });
  openModal({
    title: 'Complete Payment in Browser',
    bodyHtml: `<p>${popupBlocked ? 'Your browser blocked the automatic popup. Click <strong>Open Checkout</strong> below' : 'The payment page'} for <strong>${esc(appName(app))}</strong>${popupBlocked ? '' : ' is open in your browser'}. Come back here after you paid.</p>
      <div class="form-msg hidden" id="buyMsg"></div>`,
    actions,
  });
  setGateMessage('buyMsg', message);
}

async function checkPurchase(appId) {
  const btn = $('modalActions').lastElementChild;
  btn.disabled = true;
  await loadCatalogAndRender(); // shows its own message when the store does not answer
  const app = findApp(appId);
  if (!app || $('modalTitle').textContent === 'Catalog Error') return;
  if (app.needsPurchase) {
    openPaymentDialog(app, 'We have not received the payment confirmation yet. Wait a few seconds and check again.');
    return;
  }
  const name = appName(app);
  openModal({
    title: `${name} Unlocked`,
    bodyHtml: `<p>Thank you! ${esc(name)} is now unlocked for your VIN. Add it to your ${state.isWeb ? 'apps ZIP' : 'USB stick'}, then install it in the car from <strong>Custom Apps &rarr; Manage Apps &rarr; Install</strong> and restart the CIC.</p>`,
    actions: [
      {
        label: state.isWeb ? 'Add to ZIP' : 'Add to USB',
        className: 'btn btn-primary',
        onClick: () => {
          selectApp(app);
          closeModal();
          renderStoreView();
          renderAppPage();
        },
      },
    ],
  });
}

/* ---------- App page ---------- */
/** The app page is a window over the App Store, or the whole view with `inView` (AWD Switch). */
function openAppPage(appId, { toFeedback = false, inView = false } = {}) {
  if (!findApp(appId)) return;
  store.page = {
    appId,
    inView,
    picture: 0,
    thread: [],
    nextBefore: null,
    error: '',
    loading: true,
    replyTo: null,
  };
  $(inView ? 'xdriveHost' : 'appPage').append($('appPagePanel'));
  $('appPagePanel').classList.remove('hidden');
  $('appPage').classList.toggle('hidden', inView);
  $('btnAppPageClose').classList.toggle('hidden', inView);
  $('appPageFeedback').classList.toggle('hidden', !SHOW_FEEDBACK);
  $('appPageScroll').scrollTop = 0;
  $('feedbackForm').reset();
  setGateMessage('feedbackMsg', '');
  renderAppPage();
  if (!inView) {
    $('btnAppPageClose').focus();
    rememberPlace(true);
  }
  if (!SHOW_FEEDBACK) return;
  loadThread().then(() => {
    if (toFeedback && store.page && store.page.appId === appId) {
      $('appPageFeedback').scrollIntoView({ block: 'start' });
    }
  });
}

function closeAppPage() {
  store.page = null;
  if ($('appPage')) $('appPage').classList.add('hidden');
  if ($('appPagePanel')) $('appPagePanel').classList.add('hidden');
}

/** Menu entry and view of AWD Switch. Both follow the catalog of the server. */
function renderXdriveView() {
  const paid = storeIsOpen();
  const inStore = Boolean(findApp(XDRIVE_ID));
  $('navXdrive').classList.toggle('hidden', (paid || state.isWeb) && !inStore);
  if (state.view === 'xdrive' && paid && !inStore) {
    state.view = 'store'; // taken out of the store, or the store did not load
    applyActiveViewClasses();
  }
  const open = state.view === 'xdrive';
  $('xdriveNeedsLicense').classList.toggle('hidden', paid);
  if (open && paid) {
    if (!store.page) openAppPage(XDRIVE_ID, { inView: true });
  } else if (store.page && (store.page.inView || !paid)) {
    closeAppPage();
  }
}

function renderAppPageHead() {
  const app = store.page && findApp(store.page.appId);
  if (!app) return;
  const n = appNumbers(app.id);
  const like = $('btnAppPageLike');
  like.classList.toggle('hidden', !store.community);
  like.classList.toggle('on', n.liked);
  like.setAttribute('aria-pressed', String(n.liked));
  like.innerHTML = `${ICON_HEART}<span>${Number(n.likes)}</span>`;

  const selected = state.selectedEcosystemIds.has(app.id);
  const add = $('btnAppPageAdd');
  add.disabled = Boolean(app.needsPurchase && !canBuy(app));
  if (app.needsPurchase) {
    add.textContent = buyLabel(app);
    add.className = 'btn btn-primary';
    return;
  }
  const target = state.isWeb ? 'ZIP' : 'USB';
  add.textContent = selected ? `Remove from ${target}` : `Add to ${target}`;
  add.className = `btn ${selected ? 'btn-ghost' : 'btn-primary'}`;
}

function renderAppPage() {
  const page = store.page;
  if (!page) return;
  const app = findApp(page.appId);
  if (!app) {
    closeAppPage();
    return;
  }
  const channel = appChannel(app);
  $('appPageTitle').textContent = appName(app);
  const pill = $('appPageChannel');
  pill.textContent = CHANNEL_LABEL[channel] || '';
  pill.className = `channel-pill ${channel}${CHANNEL_LABEL[channel] ? '' : ' hidden'}`;
  $('appPageMeta').textContent = versionName(app);
  $('appPageAlpha').classList.toggle('hidden', channel !== 'alpha' || app.id === XDRIVE_ID); // its own text says it
  $('appPageText').textContent = app.longDescription || app.description || '';
  $('appPageNews').classList.toggle('hidden', !app.notes);
  $('appPageNotes').textContent = app.notes || '';

  renderAppPageHead();
  renderGallery(app);
  renderVersions(app);
  if (SHOW_FEEDBACK) renderFeedback(app);
}

function renderGallery(app) {
  const media = app.media || [];
  $('appPageGallery').classList.toggle('hidden', media.length === 0);
  if (!media.length) return;
  const i = Math.min(store.page.picture, media.length - 1);
  const big = $('appPagePicture');
  big.replaceChildren();
  fillPicture(big, media[i], media[i].caption || appName(app));
  $('appPageCaption').textContent = media[i].caption || '';
  $('appPageThumbs').replaceChildren(
    ...(media.length > 1 ? media : []).map((m, k) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `thumb${k === i ? ' active' : ''}`;
      b.setAttribute('aria-label', m.caption || `Picture ${k + 1}`);
      fillPicture(b, m, '');
      b.addEventListener('click', () => {
        store.page.picture = k;
        renderGallery(app);
      });
      return b;
    })
  );
}

function renderVersions(app) {
  const older = app.needsPurchase ? [] : app.versions || [];
  $('appPageVersionsBlock').classList.toggle('hidden', older.length === 0);
  const selected = state.selectedEcosystemIds.has(app.id);
  const chosen = chosenOldVersion(app);
  $('appPageVersions').replaceChildren(
    ...older.map((v, i) => {
      const isChosen = selected && chosen === v;
      const row = document.createElement('div');
      row.className = `surface-row version-row${isChosen ? ' selected' : ''}`;
      row.innerHTML = `
        <div class="item-info">
          <div class="item-title">${esc(versionName(v) || (i === 0 ? 'Previous version' : `Older version ${i + 1}`))}</div>
          ${v.notes ? `<div class="item-desc pre-line">${esc(v.notes)}</div>` : ''}
        </div>
        <button type="button" class="btn btn-ghost btn-sm">${isChosen ? 'Remove' : 'Add this version'}</button>
      `;
      row.querySelector('button').addEventListener('click', () => {
        if (isChosen) unselectApp(app.id);
        else selectApp(app, v.sha256);
        renderStoreView();
        renderAppPageHead();
        renderVersions(app);
      });
      return row;
    })
  );
}

/* ---------- Feedback ---------- */
async function loadThread(more = false) {
  const page = store.page;
  if (!page) return;
  page.loading = true;
  page.error = '';
  try {
    const res = await window.cicHub.community('thread', {
      appId: page.appId,
      ...(more && page.nextBefore ? { before: page.nextBefore } : {}),
    });
    const list = res.comments || [];
    const known = new Set(list.map((c) => c.id));
    page.thread = more ? [...page.thread.filter((c) => !known.has(c.id)), ...list] : list;
    page.nextBefore = res.nextBefore || null;
  } catch (err) {
    page.error = cleanErr(err);
  }
  page.loading = false;
  if (store.page === page) renderFeedback(findApp(page.appId));
}

function commentElement(app, c) {
  const el = document.createElement('div');
  el.className = `comment${c.rootId ? ' reply' : ''}${c.staff ? ' staff' : ''}`;
  if (c.removed) {
    el.innerHTML = '<div class="comment-text muted">This message was removed.</div>';
    return el;
  }
  const ver = [app, ...(app.versions || [])].find((v) => (v.versionLabel || v.version) === c.appVersion);
  const facts = [c.car, !c.rootId && ver ? versionName(ver) : '']
    .filter(Boolean)
    .join(' · ');
  el.innerHTML = `
    <div class="comment-head">
      <strong>${esc(c.author)}</strong>
      ${c.staff ? '<span class="staff-tag">Developer</span>' : ''}
      <span class="item-meta">${esc(fmtDay(c.createdAt))}</span>
      ${WORKS_LABEL[c.works] ? `<span class="works ${esc(c.works)}">${WORKS_LABEL[c.works]}</span>` : ''}
    </div>
    ${facts ? `<div class="item-meta">${esc(facts)}</div>` : ''}
    <div class="comment-text">${esc(c.body)}</div>
    <div class="comment-actions">
      <button type="button" class="link-btn" data-act="reply">Reply</button>
      ${c.mine ? '<button type="button" class="link-btn" data-act="delete">Delete</button>' : ''}
    </div>
  `;
  el.querySelector('[data-act="reply"]').addEventListener('click', () => {
    store.page.replyTo = store.page.replyTo === c.id ? null : c.id;
    renderFeedback(app);
    const box = $('replyInput');
    if (box) box.focus();
  });
  const del = el.querySelector('[data-act="delete"]');
  if (del) del.addEventListener('click', () => confirmDeleteComment(app, c));

  if (store.page.replyTo === c.id) {
    const form = document.createElement('form');
    form.className = 'reply-form';
    form.innerHTML = `
      <textarea id="replyInput" rows="2" maxlength="2000" placeholder="Reply to ${esc(c.author)}"></textarea>
      <div class="form-msg hidden" id="replyMsg"></div>
      <div class="reply-actions">
        <button type="button" class="btn btn-ghost btn-sm" data-act="cancel">Cancel</button>
        <button type="submit" class="btn btn-primary btn-sm">Send Reply</button>
      </div>
    `;
    form.querySelector('[data-act="cancel"]').addEventListener('click', () => {
      store.page.replyTo = null;
      renderFeedback(app);
    });
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      sendComment(form.querySelector('[type="submit"]'), 'replyMsg', {
        appId: app.id,
        parentId: c.id,
        body: $('replyInput').value,
      });
    });
    el.appendChild(form);
  }
  return el;
}

function renderFeedback(app) {
  const page = store.page;
  if (!page || !app) return;
  const n = appNumbers(app.id);
  const w = n.works || {};
  $('feedbackSummary').textContent = [
    w.yes ? `Works for ${w.yes}` : '',
    w.partly ? `partly for ${w.partly}` : '',
    w.no ? `does not work for ${w.no}` : '',
  ]
    .filter(Boolean)
    .join(', ')
    .replace(/^./, (ch) => ch.toUpperCase());

  // A reply that is being written survives a re-render
  const draft = $('replyInput') ? $('replyInput').value : '';
  const list = $('feedbackList');
  list.replaceChildren();
  if (page.error) {
    const p = document.createElement('p');
    p.className = 'item-meta';
    p.textContent = `Feedback could not be loaded: ${page.error} `;
    const retry = document.createElement('button');
    retry.type = 'button';
    retry.className = 'link-btn';
    retry.textContent = 'Try again';
    retry.addEventListener('click', () => loadThread());
    p.appendChild(retry);
    list.appendChild(p);
  } else if (!page.thread.length) {
    const p = document.createElement('p');
    p.className = 'item-meta';
    p.textContent = page.loading ? 'Loading...' : 'No feedback yet.';
    list.appendChild(p);
  }
  for (const root of page.thread.filter((c) => !c.rootId)) {
    const box = document.createElement('div');
    box.className = 'comment-thread';
    box.appendChild(commentElement(app, root));
    for (const r of page.thread.filter((c) => c.rootId === root.id)) box.appendChild(commentElement(app, r));
    list.appendChild(box);
  }
  if (draft && $('replyInput')) $('replyInput').value = draft;
  $('btnMoreFeedback').classList.toggle('hidden', !page.nextBefore);
}

/** Loads the first page of messages and the numbers again after something was sent or deleted. */
async function refreshFeedback() {
  await Promise.all([loadThread(), loadCommunity()]);
}

async function sendComment(btn, msgId, payload) {
  if (String(payload.body || '').trim().length < 2) {
    setGateMessage(msgId, 'Write a message first.');
    return;
  }
  btn.disabled = true;
  setGateMessage(msgId, '');
  try {
    await window.cicHub.community('post', payload);
    if (payload.parentId) {
      $('replyInput').value = '';
      store.page.replyTo = null;
    } else {
      $('feedbackForm').reset();
      setGateMessage(msgId, 'Thank you. Your feedback is on the page.', true);
    }
    await refreshFeedback();
  } catch (err) {
    setGateMessage(msgId, cleanErr(err));
  } finally {
    btn.disabled = false;
  }
}

function confirmDeleteComment(app, c) {
  openModal({
    title: 'Delete Message',
    bodyHtml: '<p>Delete this message for everyone?</p>',
    actions: [
      { label: 'Cancel', className: 'btn btn-ghost', onClick: closeModal },
      {
        label: 'Delete',
        className: 'btn btn-primary',
        onClick: async () => {
          closeModal();
          try {
            await window.cicHub.community('delete', { commentId: c.id });
            await refreshFeedback();
          } catch (err) {
            showError('Message Not Deleted', cleanErr(err));
          }
        },
      },
    ],
  });
}

function wireStoreEvents() {
  $('btnXdriveLicense').addEventListener('click', () => switchView('buy'));
  $('btnAppPageClose').addEventListener('click', closeAppPage);
  $('appPage').addEventListener('mousedown', (e) => {
    if (e.target === $('appPage')) closeAppPage();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (!$('modalBackdrop').classList.contains('hidden')) closeModal();
    else if (store.page && !store.page.inView) closeAppPage();
  });
  $('btnAppPageLike').addEventListener('click', () => store.page && toggleLike(store.page.appId));
  $('btnAppPageAdd').addEventListener('click', () => {
    const app = store.page && findApp(store.page.appId);
    if (!app) return;
    if (app.needsPurchase) {
      openBuyDialog(app);
      return;
    }
    if (state.selectedEcosystemIds.has(app.id)) unselectApp(app.id);
    else selectApp(app);
    renderStoreView();
    renderAppPageHead();
    renderVersions(app);
  });
  $('btnMoreFeedback').addEventListener('click', () => loadThread(true));
  $('feedbackForm').addEventListener('submit', (e) => {
    e.preventDefault();
    if (!store.page) return;
    sendComment($('btnSendFeedback'), 'feedbackMsg', {
      appId: store.page.appId,
      body: $('feedbackText').value,
      works: $('feedbackWorks').value || null,
      car: $('feedbackCar').value,
    });
  });
}
