/**
 * Writes the apps part of the site: the cards and the details page of every app in docs/index.html,
 * and the pictures in docs/apps/. Texts and pictures come from the app.json and media folders of the store,
 * so the site says the same as the store.
 *
 *   node tools/build-apps.mjs <folder with the store's apps>
 */
import fs from 'node:fs';
import path from 'node:path';

/** Nobody can buy for the moment: no prices, and every app says it. false = the prices come back. */
const CLOSED = true;
const LICENSE_PRICE = '&euro;20 + tax';
const ADDON_PRICE = '&euro;6 + tax';
const CLOSED_TEXT = 'New registrations are closed for the moment.';
const CHANNELS = [
  ['stable', 'Stable', ''],
  ['beta', 'Beta', 'Usable, still being improved. What you see depends on your car.'],
  ['alpha', 'Alpha', 'Early versions. They may not work on your car.'],
];
/** Apps without a card: not in the store yet, or shown only to owners of the add-on. Take a name out to show the app. */
const NOT_YET = ['mp4-player', 'xdrive-f-test', 'service-mode'];
/** Apps with a text and pictures of their own on the site. */
const SITE_TEXT = {
  'service-mode': {
    description: 'Injector values on the CIC screen, with a log. Early version, still being tested.',
    longDescription:
      'Reads the correction values of each injector while the engine runs and can save them to a log every second. The log goes to an empty FAT32 USB stick.\nThe app also has pages for the fuel pump, the coolant pump, the cooling fan, the battery and the rear brakes. Their tests are not finished. Please wait for the next version before you use them.\nWhich values you see depends on the engine and the control units of your car.\nRestart the CIC after you install it.',
    notes: '- First version\n- Still to do: finish and confirm the tests of the pumps, the fan, the battery and the brakes',
    pictures: ['00-injectors.png'],
  },
};
/** The order of the cards; an app that is not named here comes last. */
const ORDER = [
  'live-cockpit', 'sport-displays', 'fault-codes', 'dpf-life', 'mini-view', 'perf-timer', 'ambient', 'live-data',
  'system-info', 'bmw-error-snake', 'freedoom', 'xdrive-switch', 'mp4-player', 'fuel-log', 'driving-log', 'menu-look', 'service-mode',
];

const root = path.resolve(import.meta.dirname, '..');
const source = process.argv[2];
if (!source) throw new Error('Usage: node tools/build-apps.mjs <folder with the store\'s apps>');

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
/** A short line without an end mark is a heading in the store's texts. */
const isHeading = (l) => l.length < 50 && !/[.:!?,;]$/.test(l);

function lines(text) {
  const out = [];
  let list = [];
  let tag = 'ul';
  const flush = () => {
    if (list.length) out.push(`<${tag}>${list.map((l) => `<li>${esc(l)}</li>`).join('')}</${tag}>`);
    list = [];
  };
  for (const raw of text.split('\n')) {
    const l = raw.trim();
    const item = l.match(/^(-|\d+\.) (.*)/);
    if (item) {
      const t = item[1] === '-' ? 'ul' : 'ol';
      if (t !== tag) flush();
      tag = t;
      list.push(item[2]);
      continue;
    }
    flush();
    if (l) out.push(isHeading(l) ? `<h4>${esc(l)}</h4>` : `<p>${esc(l)}</p>`);
  }
  flush();
  return out.join('\n              ');
}

/** The front page has the warning, what the app does and the models; the rest is on the page of the app. */
function short(text) {
  const parts = text.split('\n\n');
  const what = parts.find((p) => p.startsWith('What it does'));
  const models = parts.findIndex((p) => p.startsWith('Compatible models'));
  if (!parts[0].startsWith('WARNING') || !what || models < 0) throw new Error('xdrive-switch: the parts for the front page are missing');
  return [parts[0], what, ...parts.slice(models)].join('\n\n');
}

/** A text that starts with WARNING has that part, up to the first empty line, in a box. */
function description(text, wrap = (html) => html) {
  if (!text.startsWith('WARNING')) return wrap(lines(text));
  const end = text.indexOf('\n\n');
  const [head, ...rest] = text.slice(0, end < 0 ? undefined : end).split('\n');
  return `<div class="warning-box" role="note">
              <h3>${esc(head)}</h3>
              ${rest.map((l) => `<p>${esc(l)}</p>`).join('\n              ')}
              </div>
              ${end < 0 ? '' : wrap(lines(text.slice(end)))}`;
}

function readApp(id) {
  const dir = path.join(source, id);
  const own = SITE_TEXT[id] || {};
  const j = { ...JSON.parse(fs.readFileSync(path.join(dir, 'app.json'), 'utf8')), ...own };
  if (j.kind !== 'hdd-app') return null;
  if (j.longDescription) j.longDescription = j.longDescription.replace(/\r\n/g, '\n');
  if (!CHANNELS.some(([c]) => c === (j.channel || 'stable'))) throw new Error(`${id}: unknown channel ${j.channel}`);
  const media = path.join(dir, 'media');
  const pictures = !fs.existsSync(media) ? [] : fs.readdirSync(media)
    .filter((f) => /\.(png|jpe?g|webp)$/i.test(f) && (!own.pictures || own.pictures.includes(f))).sort()
    .map((f) => {
      const data = fs.readFileSync(path.join(media, f));
      const png = data.subarray(1, 4).toString() === 'PNG';
      return {
        file: f, data, caption: j.mediaCaptions?.[f] || '',
        size: png ? ` width="${data.readUInt32BE(16)}" height="${data.readUInt32BE(20)}"` : '',
      };
    });
  return { ...j, id, channel: j.channel || 'stable', pictures };
}

const src = (a, p) => `./apps/${a.id}/${p.file}`;
const state = (a) => [CHANNELS.find(([c]) => c === a.channel)[1], a.versionLabel].filter(Boolean).join(' ');

const card = (a) => `
            <article class="app-card app-open">
              ${a.pictures.length
                ? `<img class="app-cover" src="${src(a, a.pictures[0])}"${a.pictures[0].size} alt="" loading="lazy" />`
                : `<div class="app-cover app-cover-none" aria-hidden="true">${esc(a.name)}</div>`}
              <h3><a href="#app-${a.id}">${esc(a.name)}</a></h3>
              <p>${esc(a.description)}</p>
              <p class="app-state">${esc(state(a))}${a.addon ? ` &middot; Paid add-on${CLOSED ? '' : ` &middot; ${ADDON_PRICE}`}` : ''}</p>
            </article>`;

const dialog = (a) => `
      <dialog class="app-dialog" id="app-${a.id}" aria-labelledby="app-${a.id}-name">
        <div class="app-dialog-head">
          <div>
            <h2 id="app-${a.id}-name">${esc(a.name)}</h2>
            <p>${esc(state(a))}</p>
          </div>
          <button type="button" class="btn btn-ghost btn-auto" data-close>Close</button>
        </div>
        <div class="app-dialog-body">${a.pictures.length ? `
          <figure class="app-gallery">
            <img src="${src(a, a.pictures[0])}"${a.pictures[0].size} alt="${esc(a.pictures[0].caption || a.name)}" loading="lazy" />
            <figcaption>${esc(a.pictures[0].caption)}</figcaption>
          </figure>${a.pictures.length > 1 ? `
          <div class="app-thumbs">${a.pictures.map((p, i) => `
            <button type="button"${i ? '' : ' class="active"'} aria-label="${esc(p.caption || `Picture ${i + 1}`)}"><img src="${src(a, p)}"${p.size} alt="" loading="lazy" /></button>`).join('')}
          </div>` : ''}` : ''}${a.channel === 'alpha' && !a.longDescription?.startsWith('WARNING') ? `
          <p class="app-alpha">This app is still being tested and may not work on your car.</p>` : ''}
          <div class="app-text">
              ${description(a.longDescription || a.description)}
          </div>${a.notes ? `
          <div class="app-text app-news">
              <h3>What's new</h3>
              ${lines(a.notes)}
          </div>` : ''}
          <div class="app-buy">
            <p>${a.addon
              ? CLOSED ? `<strong>Paid add-on</strong> for cars that have Custom Apps. ${CLOSED_TEXT}` : `<strong>Paid add-on: ${ADDON_PRICE}</strong>, one-time, for one vehicle VIN. You need a Custom Apps license first. Bought inside the CIC Hub app.`
              : CLOSED ? `<strong>Included in the Custom Apps license.</strong> ${CLOSED_TEXT}` : `<strong>Included in the Custom Apps license: ${LICENSE_PRICE}</strong> for one car. Bought inside the CIC Hub app.`}</p>
            <a class="btn btn-accent btn-auto" href="./app/">Open CIC Hub</a>
          </div>
        </div>
      </dialog>`;

const rank = (a) => (ORDER.includes(a.id) ? ORDER.indexOf(a.id) : ORDER.length);
const apps = fs.readdirSync(source).filter((d) => fs.existsSync(path.join(source, d, 'app.json')))
  .filter((d) => !NOT_YET.includes(d))
  .map(readApp).filter(Boolean).sort((a, b) => rank(a) - rank(b));

const page = path.join(root, 'docs', 'index.html');
const old = fs.readFileSync(page, 'utf8');
const eol = old.includes('\r\n') ? '\r\n' : '\n';
let html = old.replace(/\r\n/g, '\n');
const put = (name, text) => {
  const re = new RegExp(`(<!-- ${name}: written by tools/build-apps.mjs -->)[\\s\\S]*?(\\n *<!-- /${name} -->)`);
  if (!re.test(html)) throw new Error(`The marks of ${name} are missing in docs/index.html`);
  html = html.replace(re, (_, a, b) => a + text + b);
};
put('app-cards', CHANNELS.map(([c, label, note]) => [apps.filter((a) => a.channel === c), label, note])
  .filter(([l]) => l.length)
  .map(([l, label, note]) => `
          <h3 class="apps-group">${label}<span>${note}</span></h3>
          <div class="apps-grid">${l.map(card).join('')}
          </div>`).join(''));
put('app-pages', apps.map(dialog).join(''));
const xdrive = apps.find((a) => a.id === 'xdrive-switch');
put('xdrive-text', !xdrive ? '' : `
              ${description(short(xdrive.longDescription), (h) => `<div class="xdrive-text app-text">
              ${h}
              <div class="story-actions"><a class="btn btn-accent btn-auto" href="#app-xdrive-switch">Pictures and how to switch</a></div>
              </div>`)}`);

// Written last: a mistake above changes nothing in docs/
const out = path.join(root, 'docs', 'apps');
fs.rmSync(out, { recursive: true, force: true });
for (const a of apps) {
  for (const p of a.pictures) {
    fs.mkdirSync(path.join(out, a.id), { recursive: true });
    fs.writeFileSync(path.join(out, a.id, p.file), p.data);
  }
}
fs.writeFileSync(page, html.replace(/[ \t]+$/gm, '').replace(/\n/g, eol));

for (const a of apps) console.log(`${a.name} [${state(a)}], ${a.pictures.length} picture(s)${a.notes ? ', what\'s new' : ''}`);
