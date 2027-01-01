'use strict';

/* "NEW UPDATE" on the cards of the App Store, for each customer separately: an app is marked from the day it gets a new
 * version until this customer opens its page. Kept in the browser, by account: app id -> the version they know, '' while
 * there is an update they have not looked at. */
(function initUpdates(root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CicUpdates = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function buildUpdates(root) {
  const KEY = 'cichub_app_versions_v1:';
  // The first visit in a browser cannot know what the customer already has in the car: only recent updates are marked
  // there, and none of the ten of 29 December 2026, which most customers took before the label existed.
  const FIRST_VISIT_DAYS = 30;
  const START = Date.parse('2026-12-31T00:00:00Z');
  const memory = new Map(); // some browsers store nothing

  function read(userId) {
    try {
      const known = JSON.parse(root.localStorage.getItem(KEY + userId));
      if (known && typeof known === 'object' && !Array.isArray(known)) return known;
    } catch {
      // This browser keeps nothing, or something else is there
    }
    return memory.get(userId) || null;
  }

  function write(userId, known) {
    memory.set(userId, known);
    try {
      root.localStorage.setItem(KEY + userId, JSON.stringify(known));
    } catch {
      // Until the page is closed it is still remembered
    }
  }

  // An app that cannot be downloaded has nothing to update
  const counts = (app) => Boolean(app && app.version && !app.needsLicense && !app.needsPurchase);

  /** When the customer got their first licensed car. Updates from before that day are not news to them. */
  function customerSince(cars) {
    const days = (cars || [])
      .filter((c) => c.customApps)
      .map((c) => Date.parse(c.activatedAt || c.downloadedAt || c.createdAt))
      .filter(Number.isFinite);
    return days.length ? Math.min(...days) : Infinity;
  }

  /** The ids of the apps with an update this customer has not looked at. */
  function pending(userId, apps, cars, now = Date.now()) {
    const list = apps.filter(counts);
    if (!userId || !list.length) return new Set();
    const before = read(userId);
    const known = { ...before };
    const since = Math.max(customerSince(cars), START, now - FIRST_VISIT_DAYS * 24 * 60 * 60 * 1000);
    for (const app of list) {
      if (Object.hasOwn(known, app.id)) continue;
      // The first visit has nothing to compare with: there the day of publication decides. Later, an app that was not
      // there before is a new app, not an update.
      known[app.id] = !before && Date.parse(app.publishedAt) > since ? '' : app.version;
    }
    if (!before || Object.keys(known).length !== Object.keys(before).length) write(userId, known);
    return new Set(list.filter((app) => known[app.id] !== app.version).map((app) => app.id));
  }

  /** The customer opened the page of this app. */
  function looked(userId, app) {
    if (userId && counts(app)) write(userId, { ...read(userId), [app.id]: app.version });
  }

  return { pending, looked, customerSince };
});
