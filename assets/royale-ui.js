/**
 * Shared UI touches (every page).
 * Mobile menu drawer footer: quick-shop chips, perks and an account link, so the
 * drawer doesn't end in a blank panel. Added once; the header is never re-rendered
 * by section morphs (data-skip-node-update), so it stays put.
 */
const ICONS = {
  shield:
    '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M12 3.25 18.5 5.6v5.55c0 4.15-2.7 7.55-6.5 8.85-3.8-1.3-6.5-4.7-6.5-8.85V5.6L12 3.25Z" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/><path d="m8.9 11.9 2.2 2.2 4-4.3" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  truck:
    '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M2.75 6.75h10.5v9H2.75z" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/><path d="M13.25 9.75h4l3 3.25v2.75h-7" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/><circle cx="6.75" cy="17.75" r="1.75" stroke="currentColor" stroke-width="1.6"/><circle cx="16.75" cy="17.75" r="1.75" stroke="currentColor" stroke-width="1.6"/></svg>',
  gift:
    '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><rect x="3.75" y="8.75" width="16.5" height="4" rx="1" stroke="currentColor" stroke-width="1.6"/><path d="M5.25 12.75v6.5c0 .55.45 1 1 1h11.5c.55 0 1-.45 1-1v-6.5M12 8.75v11.5M12 8.75S10.9 4.5 8.4 4.5c-1.3 0-2 1-1.6 2.1.5 1.4 2.6 2.15 5.2 2.15Zm0 0s1.1-4.25 3.6-4.25c1.3 0 2 1 1.6 2.1-.5 1.4-2.6 2.15-5.2 2.15Z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>',
  user:
    '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true" width="18" height="18"><circle cx="12" cy="8.5" r="3.75" stroke="currentColor" stroke-width="1.7"/><path d="M4.75 19.5c1.2-3.3 4-5 7.25-5s6.05 1.7 7.25 5" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>',
};

function root() {
  const r = window.Shopify?.routes?.root || '/';
  return r.endsWith('/') ? r : `${r}/`;
}

function addDrawerFooter() {
  const drawer = document.querySelector('header-drawer .menu-drawer');
  if (!(drawer instanceof HTMLElement) || drawer.querySelector('.royale-drawer-footer')) return;

  const base = root();
  const footer = document.createElement('div');
  footer.className = 'royale-drawer-footer';
  footer.innerHTML = `
    <p class="royale-drawer-footer__label">Quick shop</p>
    <div class="royale-drawer-footer__chips">
      <a class="royale-drawer-footer__chip" href="${base}collections/new-releases">New releases</a>
      <a class="royale-drawer-footer__chip" href="${base}collections/best-sellers">Best sellers</a>
      <a class="royale-drawer-footer__chip" href="${base}collections/all">Shop all</a>
    </div>
    <ul class="royale-drawer-footer__perks" role="list">
      <li>${ICONS.shield}<span>100% Authentic, Hand-Decanted</span></li>
      <li>${ICONS.truck}<span>Free US Shipping on Orders $49+</span></li>
      <li>${ICONS.gift}<span>Free Mystery Decant on Orders $49+</span></li>
    </ul>
    <a class="royale-drawer-footer__account" href="${base}account">${ICONS.user}<span>My account</span></a>
  `;
  drawer.appendChild(footer);
}

/**
 * Cart drawer overlays the page (instead of the theme's push-aside layout) with a soft
 * dimmed backdrop; clicking the backdrop closes the cart.
 */
function addCartScrim() {
  if (document.querySelector('.royale-cart-scrim')) return;
  const scrim = document.createElement('div');
  scrim.className = 'royale-cart-scrim';
  scrim.setAttribute('aria-hidden', 'true');
  scrim.addEventListener('click', () => {
    const drawer = document.querySelector('theme-drawer#cart-drawer');
    if (drawer && typeof drawer.close === 'function') drawer.close();
  });
  document.body.appendChild(scrim);
}

function start() {
  addCartScrim();
  addDrawerFooter();
  // The theme swaps in / rebuilds the drawer after load (sometimes replacing header-drawer
  // itself), so watch the whole header group and re-add the footer when needed …
  const host = document.getElementById('header-group') || document.body;
  let queued = false;
  new MutationObserver(() => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      addDrawerFooter();
    });
  }).observe(host, { childList: true, subtree: true });
  // … and always make sure it's there the moment the menu opens.
  document.addEventListener(
    'toggle',
    (event) => {
      if (event.target instanceof Element && event.target.closest('header-drawer')) addDrawerFooter();
    },
    true
  );
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
else start();
if (document.querySelector('main[data-template^="search"] [data-collection-card-actions]')) import(new URL('collection-card-actions.js', import.meta.url).href);