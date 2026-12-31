/* The details page of an app, opened by its card or by a link such as #app-live-cockpit. */
(function () {
  const open = () => {
    const id = window.location.hash.slice(1);
    const page = id.startsWith('app-') ? document.getElementById(id) : null;
    document.querySelectorAll('dialog.app-dialog[open]').forEach((d) => d !== page && d.close());
    if (page && !page.open && !document.getElementById('viewLanding').classList.contains('hidden')) {
      page.showModal();
      page.querySelector('.app-dialog-body').scrollTop = 0;
    }
  };

  document.querySelectorAll('dialog').forEach((d) => {
    d.addEventListener('click', (e) => {
      if (e.target === d || e.target.closest('[data-close]')) d.close();
    });
    d.addEventListener('close', () => {
      /* Off the address, without a jump to the top */
      if (window.location.hash === `#${d.id}`) window.history.replaceState({}, document.title, window.location.pathname + window.location.search);
    });
    const big = d.querySelector('.app-gallery img');
    const buttons = d.querySelectorAll('.app-thumbs button');
    buttons.forEach((b) =>
      b.addEventListener('click', () => {
        big.src = b.querySelector('img').src;
        big.alt = b.getAttribute('aria-label');
        d.querySelector('.app-gallery figcaption').textContent = big.alt;
        buttons.forEach((x) => x.classList.toggle('active', x === b));
      })
    );
  });

  /* The first screen: a list, and the app that has the frame is on the car screen */
  const hero = document.getElementById('heroScreen');
  const heroButtons = [...hero.querySelectorAll('.hero-menu button')];
  const heroImg = hero.querySelector('img');
  const heroText = hero.querySelector('figcaption span');
  const heroLink = hero.querySelector('figcaption a');
  heroButtons.forEach((b) =>
    b.addEventListener('click', () => {
      const name = b.firstChild.textContent.trim(); // without the word Soon
      heroImg.src = b.dataset.screen;
      heroImg.alt = `${name} on the CIC screen`;
      heroText.textContent = b.dataset.text;
      heroLink.textContent = `See ${name}`;
      heroLink.href = b.dataset.app;
      heroButtons.forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    })
  );
  /* The other pictures come after the page, so a click shows them at once */
  window.addEventListener('load', () => heroButtons.forEach((b) => (new Image().src = b.dataset.screen)));

  /* The menu of a small window closes after a choice and on a click beside it */
  const menu = document.getElementById('navMenu');
  document.addEventListener('click', (e) => {
    if (menu.open && !(menu.contains(e.target) && !e.target.closest('nav a'))) menu.open = false;
  });

  window.addEventListener('hashchange', open);
  open();

  /* News: the list, and a popup with what this browser has not closed yet. The page is complete without them */
  const SHOWN = 3;
  const landing = document.getElementById('viewLanding');
  const popup = document.getElementById('newsPopup');
  let inPopup = [];
  let news = [];

  const offerPopup = () => {
    if (document.querySelector('dialog[open]')) return; // an app page is open: after it is closed
    inPopup = window.CicNews.forPopup(news);
    if (!inPopup.length) return;
    const { title, nodes } = window.CicNews.popupContent(inPopup);
    document.getElementById('newsPopupTitle').textContent = title;
    document.getElementById('newsPopupBody').replaceChildren(...nodes);
    popup.showModal();
  };

  const showNews = () => {
    if (!news.length) return;
    const items = news.map((n) => window.CicNews.article(n));
    items.slice(SHOWN).forEach((el) => el.classList.add('hidden'));
    document.getElementById('newsList').replaceChildren(...items);
    document.getElementById('news').classList.remove('hidden');
    document.querySelectorAll('[data-news-link]').forEach((a) => a.classList.remove('hidden'));
    const more = document.getElementById('newsMore');
    more.classList.toggle('hidden', items.length <= SHOWN);
    more.addEventListener('click', () => {
      items.forEach((el) => el.classList.remove('hidden'));
      more.classList.add('hidden');
    });
    if (window.location.hash === '#news') document.getElementById('news').scrollIntoView();
    offerPopup();
  };

  /* Not after an email link or a payment: there the page shows only that */
  if (window.CicNews && !landing.classList.contains('hidden')) {
    popup.addEventListener('close', () => window.CicNews.markSeen(inPopup));
    document.querySelectorAll('dialog.app-dialog').forEach((d) => d.addEventListener('close', offerPopup));
    fetch('https://uuvxofdjzbltyxcyqukg.supabase.co/functions/v1/news', {
      headers: { apikey: 'sb_publishable_Y3rjPj9SvvuefxTOyYnfKQ_yQM4xLhB' },
    })
      .then((res) => (res.ok ? res.json() : { news: [] }))
      .then((res) => {
        news = Array.isArray(res.news) ? res.news : [];
        showNews();
      })
      .catch(() => {});
  }
})();
