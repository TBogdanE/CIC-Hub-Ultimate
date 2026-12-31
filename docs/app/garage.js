'use strict';

/* My Garage, only in the web app: the cars, the licenses and the store of each car.
 * Loaded after issues.js and before app.js, and shares their helpers. The numbers and the buttons here only show what
 * the server answered: every activation, payment and download is decided there. */

const garage = {
  carId: '', // the car the Buy License page was opened from
  qty: 1,
  orderId: '', // the payment page that was opened and is not paid yet
  search: '',
};

// Told and accepted on its own, next to the Terms: what may not work, and that the coding is the buyer's part
const APPS_RISK =
  'I know that the apps are in <strong>BETA</strong> and that on some cars they work only in part or not at all. I know that my CIC may need coding, in general at least <code>REMOTE_HMI</code>, that I do this myself, and that some older CIC software does not work (see How To).';

const CLOSED = 'New registrations are closed for the moment.';

// The pages of a car. true = only when the car has Custom Apps.
const CAR_VIEWS = { store: false, flash: true, usb: true, issues: true };

/* ---------- Cars ---------- */
function myGarage() {
  return (state.isWeb && state.auth.garage) || null;
}

function findCar(carId) {
  const g = myGarage();
  return (g && g.cars.find((c) => c.id === carId)) || null;
}

/** The server sells nothing now. Customers use what they have. */
function salesClosed() {
  return !myGarage().salesOpen;
}

/** The car whose store is open. */
function openCar() {
  return state.carId ? findCar(state.carId) : null;
}

function carName(car) {
  return [car.model, car.engine].filter(Boolean).join(' ') || 'Your car';
}

function vinEnd(car) {
  return `VIN\u00a0…\u2060${car.vin.slice(-7)}`; // never split over two lines
}

/** The server says the same, here it only decides what is shown. */
function canDownload(car) {
  return Boolean(car && car.customApps && !car.disabled && (car.id === 'first' || !myGarage().stopped));
}

/** Custom Apps is on the car. A license has no end date. */
function hasAccess(car) {
  return Boolean(car && car.customApps);
}

/** " Your E91 has a lifetime license and needs no new one." Nobody pays twice for the same car. */
function licensedText() {
  const cars = myGarage().cars.filter((c) => hasAccess(c) && !c.disabled);
  if (!cars.length) return '';
  if (cars.length > 1) return ` ${cars.length} cars have a lifetime license and need no new one.`;
  return ` ${cars[0].model ? 'Your ' : ''}${carName(cars[0])} has a lifetime license and needs no new one.`;
}

/** For the title of what is written: a stick made for one car does not work in another one. */
function forCar() {
  const car = openCar();
  return car ? ` for ${carName(car)}, ${vinEnd(car)}` : '';
}

function carOfStick() {
  return state.isWeb ? { carId: state.carId } : {};
}

function resetGarage() {
  Object.assign(garage, { kind: 'apps', carId: '', qty: 1, orderId: '', search: '' });
  state.carId = '';
}

/* ---------- Shell: menu, Welcome, the page that can be shown ---------- */
/** Welcome comes by itself only once, to a new account. After that, signing in opens My Garage. */
function firstPage() {
  const key = `cichub_web_welcomed_v1:${state.auth.userId}`;
  let page = 'garage';
  try {
    if (!myGarage().cars.length && !localStorage.getItem(key)) page = 'welcome';
    localStorage.setItem(key, '1');
  } catch {
    // This browser keeps nothing: My Garage says too how to start
  }
  if (!history.state) history.replaceState({ view: page, carId: '', open: false }, ''); // Back finds it again
  return page;
}

function garageView(name) {
  if (name === 'buy') return 'licenses';
  if (!(name in CAR_VIEWS)) return name;
  const car = openCar();
  if (!car) return 'garage';
  return CAR_VIEWS[name] && !canDownload(car) ? 'store' : name;
}

function renderGarageShell() {
  if (state.carId && !openCar()) closeStore();
  const g = myGarage();
  const car = openCar();
  const active = canDownload(car);

  $('navCar').classList.toggle('hidden', !car);
  if (car) {
    $('navCarName').textContent = carName(car);
    $('navCarVin').textContent = vinEnd(car);
  }
  $('navStore').classList.toggle('hidden', !car);
  document.querySelectorAll('[data-paid-only="1"]').forEach((el) => {
    if (el !== $('navStore')) el.classList.toggle('hidden', !active);
  });
  $('sidebarUsbBtn').classList.toggle('hidden', !active);
  $('storeLocked').classList.toggle('hidden', !car || active);
  if (car && !active) {
    const [title, text] = car.disabled
      ? ['This car is disabled', `Its apps cannot be downloaded. Write to ${getSupportEmail()}.`]
      : car.customApps
        ? ['Downloads are stopped', `A payment of this account was returned. Write to ${getSupportEmail()}.`]
        : ['This car has no Custom Apps yet', `You can look at every app. To download them, this car needs a Custom Apps license.${noneToGet() ? ` ${CLOSED}` : ''}`];
    $('storeLockedTitle').textContent = title;
    $('storeLockedText').textContent = text;
  }
  $('storeAccess').classList.toggle('hidden', !active);
  $('storeAddLinks').classList.toggle('hidden', !active);
  $('btnStoreActivate').classList.toggle('hidden', Boolean(car && (hasAccess(car) || car.disabled || g.stopped || noneToGet())));
  if (car) $('btnStoreActivate').textContent = licenseLabel();

  $('sidebarEmail').textContent = state.auth.fullName
    ? `${state.auth.fullName} · ${state.auth.email || ''}`
    : state.auth.email || 'Account';
  $('sidebarVin').textContent = g.cars.length === 1 ? '1 car' : `${g.cars.length} cars`;

  state.view = garageView(state.view || firstPage());
  $('garageStepBuy').textContent = salesClosed() ? CLOSED : 'Custom Apps for one car or more.';
  renderGarageView();
  renderLicensesView();
  $('supportEmailValue').textContent = getSupportEmail();
  $('btnHowToCopyEmail').textContent = getSupportEmail();
  applyActiveViewClasses();
  return { ready: true, paid: Boolean(car) };
}

/** An answer of the server about the garage: shown everywhere at once. */
function takeAuth(auth) {
  state.auth = auth;
  renderAll();
}

/* ---------- Store of one car ---------- */
function closeStore() {
  state.carId = '';
  state.catalogState = null;
  state.selectedEcosystemIds.clear();
  resetStore();
}

async function openStore(carId, view = 'store') {
  if (state.carId !== carId) {
    closeStore();
    state.carId = carId;
  }
  switchView(view);
  renderAll();
  await Promise.all([loadCatalogAndRender(), refreshUsbDrives()]);
}

/** A locked app in the store of a car: what opens it. Nothing does for a car that is disabled or stopped. */
function canUnlock(app) {
  const car = openCar();
  return Boolean(app.needsLicense && car && !car.disabled && !myGarage().stopped && !hasAccess(car));
}

function unlockLabel(app) {
  return canUnlock(app) ? licenseLabel() : 'Locked';
}

function unlockApp(app) {
  if (canUnlock(app)) getLicense(openCar());
}

/* ---------- A license for one car: use one that is left, or buy it ---------- */
function licensesLeft() {
  return Math.max(0, Number(myGarage().balance.customApps));
}

/** No license waits in the account and none can be bought. */
function noneToGet() {
  return salesClosed() && !licensesLeft();
}

function licenseLabel() {
  if (licensesLeft()) return 'Activate';
  const [pack] = packsOnSale();
  return pack ? `Buy ${euro(pack.priceCents)}` : 'Not on sale';
}

function getLicense(car) {
  if (licensesLeft()) openActivation(car);
  else openLicenses(car.id);
}

/* ---------- My Garage ---------- */
function plural(n, one) {
  return n === 1 ? one : `${one}s`;
}

/** Numbers at the top. */
function licenseTiles(withCars = false) {
  const { cars } = myGarage();
  const tiles = [
    ...(withCars ? [[cars.length, plural(cars.length, 'Car'), `${cars.filter((c) => hasAccess(c) && !c.disabled).length} active`]] : []),
    [licensesLeft(), 'Custom Apps', `${plural(licensesLeft(), 'license')} left`],
  ];
  return tiles
    .map(
      ([n, name, text]) => `
      <div class="surface license-tile">
        <strong class="${n > 0 ? '' : 'none'}">${Number(n)}</strong>
        <div class="item-info"><div class="item-title">${name}</div><div class="item-meta">${text}</div></div>
      </div>`
    )
    .join('');
}

/** The license of a car: its state and the one button that changes it. */
function licenseLine(car) {
  const { stopped } = myGarage();
  const active = hasAccess(car);
  const left = licensesLeft();
  let text = left ? `You have ${left} ${plural(left, 'license')}` : 'Needed for all apps';
  if (active) text = '<strong>Lifetime license</strong>';
  else if (noneToGet()) text = CLOSED;
  const button =
    active || car.disabled || stopped || !(left || packsOnSale().length)
      ? ''
      : `<button type="button" class="btn btn-sm btn-primary" data-act="license">${licenseLabel()}</button>`;
  return `
    <div class="car-license${active ? ' on' : ''}">
      <span class="car-license-mark" aria-hidden="true">${active ? '✓' : ''}</span>
      <div class="item-info"><div class="item-title">Custom Apps</div><div class="item-meta">${text}</div></div>
      ${button}
    </div>${
      car.xdrive
        ? `
    <div class="car-license on">
      <span class="car-license-mark" aria-hidden="true">✓</span>
      <div class="item-info"><div class="item-title">AWD Switch</div><div class="item-meta">Yours. You find it in the App Store of this car.</div></div>
    </div>`
        : ''
    }`;
}

/** The state of a car in one word, and its color. */
function carState(car) {
  if (car.disabled) return ['Disabled', 'err'];
  if (!car.customApps) return ['Not active', ''];
  if (!canDownload(car)) return ['Stopped', 'warn'];
  return ['Active', 'ok'];
}

function renderCar(car) {
  const [text, color] = carState(car);
  const el = document.createElement('article');
  el.className = 'surface car-card';
  el.dataset.car = car.id;
  el.innerHTML = `
    <div class="car-top">
      <span class="car-state ${color}">${text}</span>
      <span class="car-links">
        <button type="button" class="link-btn" data-act="edit">Edit</button>
        ${car.customApps ? '' : '<button type="button" class="link-btn" data-act="delete">Delete</button>'}
      </span>
    </div>
    <div class="car-title">
      <div class="car-name">${esc(car.model || 'Your car')}</div>
      <div class="car-engine">${esc(car.engine || 'Add its model, year and engine')}</div>
    </div>
    <div class="car-facts"><span>${car.year ? Number(car.year) : ''}</span><span class="car-vin" title="${esc(car.vin)}">${esc(vinEnd(car))}</span></div>
    ${car.disabled ? `<div class="form-msg">This car is disabled. Write to ${esc(getSupportEmail())}.</div>` : ''}
    <div class="car-licenses">${licenseLine(car)}</div>
    ${car.disabled ? '' : `<button type="button" class="btn btn-full ${canDownload(car) ? 'btn-primary' : 'btn-ghost'}" data-act="store">${canDownload(car) ? 'Open Store' : 'Look at the Store'}</button>`}
  `;
  return el;
}

function onCarClick(e) {
  const btn = e.target.closest('[data-act]');
  const car = btn && findCar(btn.closest('[data-car]').dataset.car);
  if (!car) return;
  const act = btn.dataset.act;
  if (act === 'store') openStore(car.id);
  else if (act === 'edit') openCarForm(car);
  else if (act === 'delete') confirmDeleteCar(car);
  else getLicense(car);
}

function renderGarageView() {
  const g = myGarage();
  $('garageTiles').innerHTML = licenseTiles(true);
  $('garageTiles').classList.toggle('hidden', !g.cars.length && !licensesLeft());
  setGateMessage(
    'garageStopped',
    g.stopped
      ? `A payment of this account was returned after its licenses were used. Activations and downloads are stopped until ${-g.balance.customApps} × Custom Apps is paid again. Questions? Write to ${getSupportEmail()}.`
      : g.disputed
        ? `Your bank is checking a payment of this account. Until it has decided, the unused licenses of that payment wait and nothing new can be bought. Your active cars keep working. A mistake? Write to ${getSupportEmail()}.`
        : ''
  );
  $('btnSettle').classList.toggle('hidden', !g.stopped || salesClosed());
  $('garageSearch').classList.toggle('hidden', g.cars.length < 7);
  const q = g.cars.length < 7 ? '' : garage.search.toLowerCase().trim();
  const cars = g.cars.filter((c) => !q || `${c.model} ${c.engine} ${c.year} ${c.vin}`.toLowerCase().includes(q));
  if (cars.length) {
    $('garageCars').replaceChildren(...cars.map(renderCar));
    return;
  }
  $('garageCars').innerHTML = q
    ? '<div class="surface garage-empty"><p>No car matches your search.</p></div>'
    : '<div class="surface garage-empty"><div class="car-name">Your garage is empty</div><p>Add your first car: model, year, engine and VIN. It is free.</p><button type="button" class="btn btn-primary" id="btnAddFirstCar">Add Car</button></div>';
  if (!q) $('btnAddFirstCar').addEventListener('click', () => openCarForm());
}

/* ---------- Add or edit a car ---------- */
function openCarForm(car = null) {
  const locked = Boolean(car && car.customApps);
  const vin = car ? car.vin : myGarage().suggestedVin;
  openModal({
    title: car ? 'Edit Car' : 'Add Car',
    bodyHtml: `
      <form class="auth-form" id="carForm" novalidate>
        <div class="car-form-row">
          <label class="field"><span>Model</span><input type="text" id="carModel" maxlength="40" placeholder="E91" value="${esc(car ? car.model : '')}" /></label>
          <label class="field"><span>Year</span><input type="text" id="carYear" maxlength="4" inputmode="numeric" placeholder="2010" value="${esc(car && car.year)}" /></label>
        </div>
        <label class="field"><span>Engine</span><input type="text" id="carEngine" maxlength="60" placeholder="320d N47, 177 hp" value="${esc(car ? car.engine : '')}" /></label>
        ${
          locked
            ? `<div class="gate-summary"><div class="gate-summary-row"><span class="gate-label">VIN</span><span class="gate-val mono">${esc(car.vin)}</span></div></div>
               <p class="field-hint">This car has a license, so its VIN cannot change.</p>`
            : `<label class="field"><span>VIN (17 characters)</span><input type="text" id="carVin" maxlength="25" class="mono" spellcheck="false" autocomplete="off" value="${esc(vin)}" /></label>
               <label class="field"><span>Confirm VIN</span><input type="text" id="carVinConfirm" maxlength="25" class="mono" placeholder="Type it again" spellcheck="false" autocomplete="off" /></label>
               <p class="field-hint warn-hint">The license works only in the car with this VIN. You can correct it until you activate the car, never after. If the CIC came from another car, write to support first: it may still know the VIN of that car.</p>`
        }
        <div class="form-msg hidden" id="carMsg"></div>
      </form>
    `,
    actions: [
      { label: 'Cancel', className: 'btn btn-ghost', onClick: closeModal },
      { label: 'Save', className: 'btn btn-primary', onClick: () => $('carForm').requestSubmit() },
    ],
  });
  let accepted = ''; // a VIN that looks odd is asked about once
  $('carForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const save = $('modalActions').lastElementChild;
    if (save.disabled) return;
    const fields = {
      carId: car ? car.id : '',
      model: $('carModel').value.trim(),
      year: $('carYear').value.trim(),
      engine: $('carEngine').value.trim(),
    };
    if (!fields.model || !fields.year || !fields.engine) {
      setGateMessage('carMsg', 'Fill in the model, the year and the engine.');
      return;
    }
    if (!locked) {
      fields.vin = cleanVin($('carVin').value);
      fields.confirmVin = cleanVin($('carVinConfirm').value);
      if (!VIN17_RE.test(fields.vin)) {
        setGateMessage('carMsg', 'VIN must be 17 characters (A-Z excluding I, O, Q, and digits 0-9).');
        return;
      }
      if (fields.vin !== fields.confirmVin) {
        setGateMessage('carMsg', 'VIN and Confirm VIN do not match.');
        return;
      }
      if (vinDoubt(fields.vin) && accepted !== fields.vin) {
        accepted = fields.vin;
        setGateMessage('carMsg', `Check the VIN. ${vinDoubt(fields.vin)} If it is right, click Save again.`);
        return;
      }
    }
    save.disabled = true;
    const inGarage = () => Boolean(fields.vin && myGarage()?.cars.some((c) => c.vin === fields.vin));
    const wasThere = inGarage();
    try {
      const { state: auth } = await window.cicHub.garage('save_car', fields);
      closeModal();
      takeAuth(auth);
    } catch (err) {
      const msg = cleanErr(err);
      await syncIfSignedOutError(err, msg);
      // The internet can go away after the server saved a new car. Look before saying that it failed.
      try {
        takeAuth(await window.cicHub.refreshEntitlements());
      } catch {
        // The message below stays
      }
      if (!car && !wasThere && inGarage()) {
        closeModal();
        return;
      }
      save.disabled = false;
      setGateMessage('carMsg', msg);
    }
  });
  $('carModel').focus();
}

function confirmDeleteCar(car) {
  openModal({
    title: 'Delete Car',
    bodyHtml: `<p>Take <strong>${esc(carName(car))}</strong> (${esc(vinEnd(car))}) out of your garage? It has no license, so nothing is lost.</p>`,
    actions: [
      { label: 'Cancel', className: 'btn btn-ghost', onClick: closeModal },
      {
        label: 'Delete',
        className: 'btn btn-primary',
        onClick: async () => {
          closeModal();
          try {
            takeAuth((await window.cicHub.garage('delete_car', { carId: car.id })).state);
          } catch (err) {
            showError('Car Not Deleted', cleanErr(err));
          }
        },
      },
    ],
  });
}

/* ---------- Activation ---------- */
function carBlock(car) {
  return `
      <div class="activate-car">
        <div class="item-title">${esc(carName(car))}${car.year ? `, ${Number(car.year)}` : ''}</div>
        <div class="activate-vin">${esc(car.vin)}</div>
      </div>`;
}

/** Uses one license on a car without Custom Apps. */
function openActivation(car) {
  const doubt = vinDoubt(car.vin);
  openModal({
    title: 'Activate Custom Apps',
    bodyHtml: `
      ${carBlock(car)}
      <p>This uses <strong>1 Custom Apps license</strong>. You have ${licensesLeft()}. The license has no end date.</p>
      ${doubt ? `<div class="form-msg">Check the VIN. ${esc(doubt)}</div>` : ''}
      <div class="legal-checks">
        <label class="legal-check-row"><input type="checkbox" data-activate-check /><span>I compared this VIN with the car. I know that a used license stays on this VIN forever: it cannot be moved, changed or given back.</span></label>
      </div>
      <div class="form-msg hidden" id="activateMsg"></div>
    `,
    actions: [
      { label: 'Cancel', className: 'btn btn-ghost', onClick: closeModal },
      { label: 'Activate', className: 'btn btn-primary', disabled: true, onClick: () => activateCar(car) },
    ],
  });
  const checks = [...document.querySelectorAll('[data-activate-check]')];
  const go = $('modalActions').lastElementChild;
  checks.forEach((c) => c.addEventListener('change', () => (go.disabled = !checks.every((x) => x.checked))));
}

async function activateCar(car) {
  const buttons = [...$('modalActions').children];
  buttons.forEach((b) => (b.disabled = true));
  setGateMessage('activateMsg', '');
  let failed = '';
  try {
    takeAuth((await window.cicHub.garage('activate', { carId: car.id, vin: car.vin })).state);
  } catch (err) {
    failed = cleanErr(err);
    await syncIfSignedOutError(err, failed);
    // The internet can go away after the server did it. Look before saying that it failed.
    try {
      takeAuth(await window.cicHub.refreshEntitlements());
    } catch {
      // The message below stays
    }
  }
  const now = findCar(car.id);
  if (!hasAccess(now)) {
    buttons.forEach((b) => (b.disabled = false));
    setGateMessage('activateMsg', failed || 'The car was not activated. Try again.');
    return;
  }
  showReady(now);
}

/** A car just got Custom Apps. */
function showReady(car) {
  if (state.carId === car.id) loadCatalogAndRender(); // the open store has new apps now
  openModal({
    title: `${carName(car)} Is Ready`,
    bodyHtml: `${carBlock(car)}<p><strong>Custom Apps is active</strong> on this car. In its store, start with <strong>Install Custom Apps Flash</strong>, then choose the apps. Flash already installed? Go straight to the apps.</p>`,
    actions: [
      { label: 'Close', className: 'btn btn-ghost', onClick: closeModal },
      {
        label: 'Open Store',
        className: 'btn btn-primary',
        onClick: () => {
          closeModal();
          openStore(car.id, 'flash');
        },
      },
    ],
  });
}

/* ---------- Buy License ---------- */
function openLicenses(carId = '') {
  Object.assign(garage, { carId, qty: 1 });
  setGateMessage('licenseMsg', '');
  document.querySelectorAll('[data-license-check]').forEach((c) => (c.checked = false));
  closeAppPage();
  switchView('licenses');
  renderLicensesView();
}

function packsOnSale() {
  return myGarage()
    .packs.filter((p) => p.customApps)
    .map((p) => ({ ...p, qty: p.customApps }))
    .sort((a, b) => a.qty - b.qty);
}

function euro(cents) {
  const n = Number(cents) / 100;
  return `€${Number.isInteger(n) ? n : n.toFixed(2)}`;
}

/** The car of the page, when it still needs a license. */
function saleNow() {
  const car = findCar(garage.carId);
  const needs = car && !car.disabled && !hasAccess(car);
  const packs = packsOnSale();
  return { car: needs ? car : null, packs, pack: packs.find((p) => p.qty === garage.qty) || packs[0] || null };
}

function renderLicensesView() {
  const g = myGarage();
  const { car, packs, pack } = saleNow();
  const closed = salesClosed();
  $('licenseTitle').textContent = 'Buy License';
  $('licenseIntro').textContent = 'One Custom Apps license for each car. One payment, no subscription.';
  $('licenseTiles').innerHTML = licenseTiles();
  $('licenseTiles').classList.toggle('hidden', !licensesLeft());
  $('licenseIntro').classList.toggle('hidden', closed);
  $('licenseNote').classList.toggle('hidden', closed);
  $('licenseClosed').classList.toggle('hidden', !closed);
  document.querySelectorAll('#view-licenses [data-only-to-pay]').forEach((el) => el.classList.toggle('hidden', closed));
  // A free code still works, and it needs only the Terms
  $('licenseChecks').classList.toggle('hidden', closed && $('freeCodeForm').classList.contains('hidden'));
  $('licenseCar').innerHTML = car ? carBlock(car) : '';
  $('licenseCar').classList.toggle('hidden', !car);

  const one = packs.find((p) => p.qty === 1);
  $('licensePacks').classList.toggle('one', packs.length === 1);
  $('licensePacks').innerHTML = packs
    .map((p) => {
      const saved = one ? one.priceCents * p.qty - p.priceCents : 0;
      const title = p.qty === 1 ? '1 car' : `${p.qty} cars`;
      const text = p.qty === 1 ? 'one car' : `${euro(Math.round(p.priceCents / p.qty))} per car${saved > 0 ? `, you save ${euro(saved)}` : ''}`;
      return `<button type="button" class="web-mode-btn${p.id === pack.id ? ' active' : ''}" aria-pressed="${p.id === pack.id}"><div class="item-title">${title}</div><div class="pack-price">${euro(p.priceCents)}</div><div class="item-meta">${text}</div></button>`;
    })
    .join('');
  [...$('licensePacks').children].forEach((b, i) =>
    b.addEventListener('click', () => {
      garage.qty = packs[i].qty;
      setGateMessage('licenseMsg', '');
      renderLicensesView();
    })
  );

  $('licenseRiskText').innerHTML = APPS_RISK;
  let note = `Each license is used on one car, by its VIN. You choose the car in My Garage.${licensedText()}`;
  if (!pack) note = 'These licenses are not on sale right now.';
  else if (g.stopped) note = 'This pays again for the license whose money was returned.';
  else if (car && pack.qty === 1) note = 'After the payment you compare the VIN once more and activate this car.';
  $('licenseNote').textContent = note;
  $('licenseForever').classList.toggle('hidden', !pack);
  $('licenseForeverPack').classList.toggle('hidden', !pack || pack.qty === 1);
  $('licenseDiscount').classList.toggle('hidden', !pack || pack.qty !== 1);
  $('btnBuyPack').textContent = pack ? `Buy for ${euro(pack.priceCents)} + tax` : closed ? $('licenseTitle').textContent : 'Not on sale';
  updateBuyButton();

  $('licenseHistoryBlock').classList.toggle('hidden', !g.orders.length);
  $('licenseHistory').innerHTML = g.orders
    .map((o) => {
      const what = [o.customApps && `${o.customApps} × Custom Apps`, o.xdrive && `${o.xdrive} × AWD Switch`].filter(Boolean).join(' + ');
      const forCar = o.xdrive && findCar(o.carId);
      return `<div class="surface-row"><div class="item-info"><div class="item-title">${esc(what)}</div><div class="item-meta">${forCar ? `${esc(carName(forCar))} · ` : ''}${esc(fmtDay(o.paidAt))} · Order ${esc(o.id.slice(0, 8))}</div><button type="button" class="link-btn" data-confirmation="${esc(o.id)}">Save Confirmation</button></div><span class="mono-meta ${o.status === 'paid' ? 'ok' : 'warn'}">${euro(o.priceCents)} · ${o.status === 'paid' ? 'Paid' : 'Returned'}</span></div>`;
    })
    .join('');
  document.querySelectorAll('[data-confirmation]').forEach((b) =>
    b.addEventListener('click', () => saveConfirmation(g.orders.find((o) => o.id === b.dataset.confirmation)))
  );
}

/** What was bought and what was accepted before the payment, as a file the buyer keeps (EU law asks for it). */
function saveConfirmation(order) {
  const plain = (html) =>
    new DOMParser()
      .parseFromString(html.replace(/\s+/g, ' ').replace(/<\/(p|h4|li)>/g, '\n$&'), 'text/html')
      .body.textContent.split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
      .join('\n');
  const car = order.xdrive && findCar(order.carId);
  const { terms, refunds } = window.CIC_LEGAL_DOCS;
  const accepted =
    order.customApps && order.termsVersion === window.CIC_LEGAL_VERSION
      ? [
          'Accepted before the payment:',
          ...[...document.querySelectorAll('#view-licenses .legal-check-row')].slice(0, 2).map((row) => `- ${plain(row.innerHTML)}`),
          `- ${plain(APPS_RISK)}`,
          '',
          ...[terms, refunds].flatMap((doc) => [doc.title.toUpperCase(), plain(doc.html), '']),
        ]
      : [`Accepted before the payment: the Terms of Service, version ${order.termsVersion}. Write to ${getSupportEmail()} for the text.`];
  const text = [
    'CIC HUB: PURCHASE CONFIRMATION',
    '',
    `Order: ${order.id}`,
    `Paid: ${fmtDay(order.paidAt)}${order.status === 'paid' ? '' : ' (returned)'}`,
    `Account: ${state.auth.email}`,
    order.customApps ? `Bought: Custom Apps license for ${order.customApps === 1 ? '1 car' : `${order.customApps} cars`}` : `Bought: AWD Switch${car ? ` for ${carName(car)}, VIN ${car.vin}` : ''}`,
    ...(order.customApps ? ['License: lifetime, one for each car, with all apps and updates. It has no end date and nothing renews.'] : []),
    `Price: ${euro(order.priceCents)} + tax. The tax and the final amount are on the invoice.`,
    'Seller: Polar Software, Inc. (Polar.sh), Merchant of Record. The invoice comes by email.',
    `Software and support: TBE Dev, ${getSupportEmail()}`,
    '',
    ...accepted,
  ].join('\n');
  const url = URL.createObjectURL(new Blob([text.replaceAll('\n', '\r\n')], { type: 'text/plain;charset=utf-8' }));
  Object.assign(document.createElement('a'), { href: url, download: `CIC-Hub-order-${order.id.slice(0, 8)}.txt` }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

function licenseChecks() {
  return [...document.querySelectorAll('[data-license-check]')];
}

function updateBuyButton() {
  $('btnBuyPack').disabled = !saleNow().pack || !licenseChecks().every((c) => c.checked);
}

async function buyPack() {
  const { pack, car } = saleNow();
  if (!pack) return;
  $('btnBuyPack').disabled = true;
  setGateMessage('licenseMsg', '');
  try {
    const res = await window.cicHub.garage('checkout', {
      packId: pack.id,
      carId: car && pack.qty === 1 ? car.id : '',
      acceptedTerms: true,
      acceptedWaiver: true,
      acceptedRisk: true,
      termsVersion: window.CIC_LEGAL_VERSION,
    });
    garage.orderId = res.orderId;
    openGaragePayment(res);
  } catch (err) {
    const msg = cleanErr(err);
    await syncIfSignedOutError(err, msg);
    setGateMessage('licenseMsg', msg);
  } finally {
    if (myGarage()) updateBuyButton();
  }
}

function openGaragePayment({ checkoutUrl, popupBlocked }, message = '') {
  openModal({
    title: 'Pay on the Polar.sh Page',
    bodyHtml: `<p>${popupBlocked ? 'Your browser blocked the new tab. Click <strong>Open Page</strong> below.' : 'The payment page is open in a new tab.'} When you come back here after the payment, what you bought is added by itself.</p><div class="form-msg hidden" id="garagePayMsg"></div>`,
    actions: [
      { label: 'Close', className: 'btn btn-ghost', onClick: closeModal },
      { label: 'Open Page ↗', className: 'btn btn-ghost', onClick: () => window.cicHub.openExternal(checkoutUrl) },
      {
        label: 'Check Payment',
        className: 'btn btn-primary',
        onClick: async () => {
          const btn = $('modalActions').lastElementChild;
          btn.disabled = true;
          const arrived = await checkGaragePayment();
          if (arrived || !$('garagePayMsg')) return;
          btn.disabled = false;
          setGateMessage(
            'garagePayMsg',
            `Payment not confirmed yet. If you just paid, wait a minute and check again. Still nothing after 5 minutes? Don't pay again: write to ${getSupportEmail()} with the order number from the Polar email.`
          );
        },
      },
    ],
  });
  setGateMessage('garagePayMsg', message);
}

/** Back from the payment page, or the button. true when the payment is here. */
async function checkGaragePayment() {
  if (!garage.orderId || state.busy || !state.auth.signedIn) return false;
  const orderId = garage.orderId;
  let auth;
  try {
    auth = await window.cicHub.refreshEntitlements();
  } catch (err) {
    setGateMessage('garagePayMsg', cleanErr(err));
    return false;
  }
  if (!auth.signedIn) {
    resetGarage();
    closeModal();
    takeAuth(auth);
    setAuthMessage(auth.accountError);
    return false;
  }
  const order = auth.garage && auth.garage.orders.find((o) => o.id === orderId && o.status === 'paid');
  if (!order || garage.orderId !== orderId) return false;
  garage.orderId = '';
  document.querySelectorAll('[data-license-check]').forEach((c) => (c.checked = false));
  takeAuth(auth);
  offerActivation(order);
  return true;
}

const CONFIRMATION_NOTE = '<p class="item-meta">Your purchase confirmation is in <strong>Buy License</strong>, under Your Purchases.</p>';

/** After a payment the car is offered when it is clear which one. */
function offerActivation(order) {
  const g = myGarage();
  const waiting = g.cars.filter((c) => !c.disabled && !hasAccess(c));
  const only = !licensesLeft() ? null : waiting.find((c) => c.id === order.carId) || (waiting.length === 1 ? waiting[0] : null);
  const text = g.stopped
    ? 'One more license is missing before activations and downloads open again. See My Garage.'
    : !licensesLeft()
      ? 'Activations and downloads are open again.'
      : g.cars.length
        ? 'Choose in My Garage which car gets a license.'
        : 'Now add your car in My Garage and activate it.';
  const toGarage = () => {
    closeModal();
    switchView('garage');
  };
  openModal({
    title: order.id ? 'Payment Received' : 'Code Accepted',
    bodyHtml: (only ? `<p>Thank you! Do you want to activate this car now?</p>${carBlock(only)}` : `<p>Thank you! ${text}</p>`) + (order.id ? CONFIRMATION_NOTE : ''),
    actions: only
      ? [
          { label: 'Later', className: 'btn btn-ghost', onClick: toGarage },
          {
            label: 'Activate This Car',
            className: 'btn btn-primary',
            onClick: () => {
              toGarage();
              openActivation(only);
            },
          },
        ]
      : [{ label: 'Open My Garage', className: 'btn btn-primary', onClick: toGarage }],
  });
}

async function applyFreeCode() {
  const code = $('freeCodeInput').value.trim().toUpperCase();
  const [terms] = document.querySelectorAll('[data-license-check]');
  if (!code || !terms.checked) {
    setGateMessage('licenseMsg', code ? 'Accept the Terms of Service & Privacy Policy first.' : 'Enter a voucher code first.');
    return;
  }
  const btn = $('btnFreeCode');
  btn.disabled = true;
  setGateMessage('licenseMsg', '');
  try {
    const res = await window.cicHub.garage('voucher', { code, acceptedTerms: true, termsVersion: window.CIC_LEGAL_VERSION });
    $('freeCodeInput').value = '';
    takeAuth(res.state);
    offerActivation({ customApps: 1, carId: garage.carId });
  } catch (err) {
    setGateMessage('licenseMsg', cleanErr(err));
  } finally {
    btn.disabled = false;
  }
}

function wireGarageEvents() {
  $('btnOpenGarage').addEventListener('click', () => switchView('garage'));
  $('btnAddCar').addEventListener('click', () => openCarForm());
  $('garageCars').addEventListener('click', onCarClick);
  $('garageSearch').addEventListener('input', (e) => {
    garage.search = e.target.value;
    renderGarageView();
  });
  $('btnStoreActivate').addEventListener('click', () => openCar() && getLicense(openCar()));
  $('btnSettle').addEventListener('click', () => openLicenses());
  $('navLicenses').addEventListener('click', () => openLicenses());
  document.querySelectorAll('[data-license-check]').forEach((c) => c.addEventListener('change', updateBuyButton));
  $('btnBuyPack').addEventListener('click', buyPack);
  $('btnToggleFreeCode').addEventListener('click', () => {
    $('freeCodeForm').classList.toggle('hidden');
    renderLicensesView();
  });
  $('freeCodeForm').addEventListener('submit', (e) => {
    e.preventDefault();
    applyFreeCode();
  });
}
