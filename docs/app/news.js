'use strict';

/* News, on the public page and in the web app. Both are on the same address, so what was closed in one stays closed in
 * the other. What the admin wrote is only ever set as text, never as HTML. */
(function initNews(root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CicNews = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function buildNews(root) {
  const SEEN_KEY = 'cichub_news_seen_v1';
  const MAX_IN_POPUP = 3;
  const POPUP_DAYS = 30; // somebody new does not get the news of half a year ago; important ones stay until switched off
  let seen = []; // also kept here: some browsers store nothing

  // popupAt is in it, so "show again" in Admin works for people who closed it before
  const keyOf = (n) => `${n.id}@${n.popupAt}`;

  function readSeen() {
    try {
      const list = JSON.parse(root.localStorage.getItem(SEEN_KEY) || '[]');
      if (Array.isArray(list)) seen = [...new Set([...seen, ...list.map(String)])];
    } catch {
      // This browser keeps nothing
    }
    return seen;
  }

  /** What the popup shows now: only what this browser has not closed yet, important first, then the newest. */
  function forPopup(news, now = Date.now()) {
    const done = readSeen();
    const oldest = now - POPUP_DAYS * 24 * 60 * 60 * 1000;
    return news
      .filter((n) => n.popupAt && !done.includes(keyOf(n)) && (n.important || Date.parse(n.popupAt) > oldest))
      .sort((a, b) => Number(b.important) - Number(a.important) || Date.parse(b.popupAt) - Date.parse(a.popupAt))
      .slice(0, MAX_IN_POPUP);
  }

  function markSeen(items) {
    seen = [...new Set([...readSeen(), ...items.map(keyOf)])].slice(-200);
    try {
      root.localStorage.setItem(SEEN_KEY, JSON.stringify(seen));
    } catch {
      // It comes back at the next visit
    }
  }

  const isLink = (url) => /^https:\/\//i.test(String(url || ''));

  /** One item as an element. heading: 'h2', 'h3'... or '' when the window already has the title. */
  function article(n, heading = 'h3') {
    const el = (tag, className, text) => {
      const e = document.createElement(tag);
      if (className) e.className = className;
      e.textContent = text;
      return e;
    };
    const box = el('article', `news-item${n.important ? ' news-important' : ''}`, '');
    const day = new Date(n.publishedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
    const meta = el('p', 'news-date', '');
    if (n.important) meta.append(el('strong', 'news-flag', 'Important'));
    meta.append(el('time', '', day));
    box.append(meta);
    if (heading) box.append(el(heading, 'news-title', n.title));
    for (const part of String(n.body).split(/\n{2,}/)) box.append(el('p', 'news-text', part));
    if (isLink(n.linkUrl)) {
      const a = el('a', 'news-link', n.linkLabel || 'Read more');
      a.href = n.linkUrl;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      box.append(a);
    }
    return box;
  }

  /** Title of the popup and what is inside it. */
  function popupContent(items) {
    const one = items.length === 1;
    return { title: one ? items[0].title : 'News', nodes: items.map((n) => article(n, one ? '' : 'h3')) };
  }

  return { forPopup, markSeen, article, popupContent };
});
