/* The details page of an app: opened by its card or by a link such as #app-live-cockpit. */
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

  document.querySelectorAll('dialog.app-dialog').forEach((d) => {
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

  window.addEventListener('hashchange', open);
  open();
})();
