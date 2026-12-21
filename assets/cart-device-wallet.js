/**
 * Phones only: show the shopper's own device wallet under the cart Checkout button —
 * Apple Pay on iPhone/iPad, Google Pay on Android and other devices.
 *
 * Shopify's <shopify-accelerated-checkout-cart> renders every enabled wallet from its
 * `wallet-configs` attribute when it first connects. We rebuild it once with that list
 * filtered to the matching wallet, so it renders a single full-width button. The theme's
 * morph never replaces this element, so the rebuilt one survives cart updates.
 * The element is flagged with data-rd-wallet (wallet name, or "none" to stay hidden).
 */
const MOBILE = window.matchMedia('(max-width: 749px)');
const SELECTOR = '#cart-drawer .cart-drawer__summary shopify-accelerated-checkout-cart';

function isAppleDevice() {
  const ua = navigator.userAgent || '';
  if (/iPhone|iPad|iPod/i.test(ua)) return true;
  // iPadOS reports itself as a Mac with touch support.
  return /Macintosh/i.test(ua) && navigator.maxTouchPoints > 1;
}

function wantedWallet() {
  return isAppleDevice() ? 'apple' : 'google';
}

/** @param {Element} el */
function process(el) {
  if (!(el instanceof HTMLElement) || el.hasAttribute('data-rd-wallet')) return;
  let configs;
  try {
    configs = JSON.parse(el.getAttribute('wallet-configs') || '[]');
  } catch {
    el.setAttribute('data-rd-wallet', 'none');
    return;
  }
  if (!Array.isArray(configs)) {
    el.setAttribute('data-rd-wallet', 'none');
    return;
  }
  const want = wantedWallet();
  const keep = configs.filter((w) => String(w?.name || '').toLowerCase().includes(want));
  if (!keep.length) {
    el.setAttribute('data-rd-wallet', 'none');
    return;
  }
  const fresh = document.createElement('shopify-accelerated-checkout-cart');
  for (const attr of Array.from(el.attributes)) fresh.setAttribute(attr.name, attr.value);
  fresh.setAttribute('wallet-configs', JSON.stringify(keep));
  fresh.setAttribute('data-rd-wallet', String(keep[0].name));
  el.replaceWith(fresh);
}

function scan() {
  if (!MOBILE.matches) return;
  document.querySelectorAll(SELECTOR).forEach(process);
}

let queued = false;
function queueScan() {
  if (queued) return;
  queued = true;
  requestAnimationFrame(() => {
    queued = false;
    scan();
  });
}

function start() {
  scan();
  const drawer = document.getElementById('cart-drawer');
  if (drawer) new MutationObserver(queueScan).observe(drawer, { childList: true, subtree: true });
  MOBILE.addEventListener?.('change', scan);
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
else start();
