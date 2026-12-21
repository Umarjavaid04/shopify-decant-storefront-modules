/**
 * Free mystery decant gift-with-purchase.
 *
 * Keeps exactly one gift line in the cart while the non-gift merchandise total is at or
 * above the threshold, and removes it when the total drops below. The price is zeroed by
 * the "Free Mystery Decant on $49+" automatic discount — this script only manages the line.
 * Config comes from a JSON block rendered by snippets/royale-gift-config.liquid.
 */
import { CartLinesUpdateEvent, StandardEvents } from '@shopify/events';

const CONTEXT = 'royale-gift';
let busy = false;
let queued = false;

function rootUrl() {
  const root = window.Shopify?.routes?.root || '/';
  return root.endsWith('/') ? root : `${root}/`;
}

/** @returns {{ variantId: number, threshold: number } | null} */
function config() {
  const el = document.querySelector('[data-royale-gift-config]');
  if (!el) return null;
  try {
    const parsed = JSON.parse(el.textContent || '{}');
    const variantId = Number(parsed.variantId);
    const threshold = Number(parsed.threshold);
    if (!variantId || !threshold) return null;
    return { variantId, threshold };
  } catch {
    return null;
  }
}

/** @returns {string[]} */
function cartSectionIds() {
  const ids = new Set();
  document.querySelectorAll('cart-items-component').forEach((comp) => {
    if (comp instanceof HTMLElement && comp.dataset.sectionId) ids.add(comp.dataset.sectionId);
  });
  return [...ids];
}

async function sync() {
  const cfg = config();
  if (!cfg) return;
  if (busy) {
    queued = true;
    return;
  }
  busy = true;

  /** @type {ReturnType<typeof CartLinesUpdateEvent.createPromise> | null} */
  let deferred = null;
  try {
    const cart = await fetch(`${rootUrl()}cart.js`, { headers: { Accept: 'application/json' } }).then((r) => r.json());
    const items = Array.isArray(cart?.items) ? cart.items : [];
    const giftLines = items.filter((item) => Number(item.variant_id) === cfg.variantId);
    const paidLines = items.filter((item) => Number(item.variant_id) !== cfg.variantId);
    const eligible = paidLines.reduce((sum, item) => sum + Number(item.final_line_price || 0), 0);
    const qualifies = paidLines.length > 0 && eligible >= cfg.threshold;
    const giftQty = giftLines.reduce((sum, item) => sum + Number(item.quantity || 0), 0);

    /** @type {{ url: string, body: Record<string, any>, added: boolean } | null} */
    let op = null;
    if (qualifies && giftQty === 0) {
      op = {
        url: 'cart/add.js',
        body: { items: [{ id: cfg.variantId, quantity: 1, properties: { _gift: 'Free mystery decant ($49+)' } }] },
        added: true,
      };
    } else if (!qualifies && giftQty > 0) {
      op = { url: 'cart/change.js', body: { id: giftLines[0].key, quantity: 0 }, added: false };
    } else if (qualifies && giftQty > 1) {
      op = { url: 'cart/change.js', body: { id: giftLines[0].key, quantity: 1 }, added: false };
    }
    if (!op) return;

    op.body.sections = cartSectionIds().join(',');
    op.body.sections_url = window.location.pathname;

    deferred = CartLinesUpdateEvent.createPromise();
    document.dispatchEvent(
      new CartLinesUpdateEvent({
        // 'update' (not 'add') so the drawer never auto-opens just because the gift changed.
        action: 'update',
        context: CONTEXT,
        lines: [{ merchandiseId: String(cfg.variantId), quantity: op.added ? 1 : 0 }],
        promise: deferred.promise,
      })
    );

    const res = await fetch(`${rootUrl()}${op.url}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(op.body),
    });
    const data = await res.json();
    if (!res.ok || data?.status) throw new Error(data?.description || 'Gift update failed');

    const full = op.added
      ? await fetch(`${rootUrl()}cart.js`, { headers: { Accept: 'application/json' } }).then((r) => r.json())
      : data;

    deferred.resolve({
      cart: CartLinesUpdateEvent.createCartFromAjaxResponse(full),
      detail: {
        items: full.items,
        sections: data.sections,
        itemCount: full.item_count,
        source: CONTEXT,
        didError: false,
      },
    });

    if (op.added) window.setTimeout(celebrate, 350);
  } catch (error) {
    deferred?.reject(error);
  } finally {
    busy = false;
    if (queued) {
      queued = false;
      sync();
    }
  }
}

/* ---------------- celebration ---------------- */

function celebrate() {
  try {
    const host = document.querySelector('#cart-drawer dialog[open]') || document.body;
    const anchor =
      document.querySelector('#cart-drawer dialog[open] .free-shipping-bar') ||
      document.querySelector('.cart-page__shipping .free-shipping-bar');

    const toast = document.createElement('div');
    toast.className = 'royale-gift-toast';
    toast.setAttribute('role', 'status');
    toast.innerHTML =
      '<span class="royale-gift-toast__icon" aria-hidden="true">🎁</span>' +
      '<span><strong>Mystery decant unlocked!</strong><br>A free 2ml surprise was added to your cart.</span>';
    host.appendChild(toast);
    window.setTimeout(() => toast.classList.add('is-leaving'), 3200);
    window.setTimeout(() => toast.remove(), 3700);

    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches || typeof toast.animate !== 'function') return;
    const rect = (anchor || toast).getBoundingClientRect();
    const originX = rect.left + rect.width / 2;
    const originY = rect.top + rect.height / 2;
    const colors = ['#be9b62', '#e9cf98', '#681c28', '#f5e9d4', '#8a2a3a'];
    for (let i = 0; i < 28; i += 1) {
      const bit = document.createElement('span');
      bit.className = 'royale-gift-confetti';
      bit.style.left = `${originX}px`;
      bit.style.top = `${originY}px`;
      bit.style.background = colors[i % colors.length];
      host.appendChild(bit);
      const angle = (Math.PI * 2 * i) / 28 + Math.random() * 0.4;
      const dist = 70 + Math.random() * 110;
      const dx = Math.cos(angle) * dist;
      const dy = Math.sin(angle) * dist - 40;
      bit
        .animate(
          [
            { transform: 'translate(0, 0) rotate(0deg) scale(1)', opacity: 1 },
            { transform: `translate(${dx}px, ${dy + 90}px) rotate(${360 + Math.random() * 360}deg) scale(0.6)`, opacity: 0 },
          ],
          { duration: 900 + Math.random() * 500, easing: 'cubic-bezier(0.2, 0.6, 0.3, 1)', fill: 'forwards' }
        )
        .finished.catch(() => {})
        .then(() => bit.remove());
    }
  } catch {
    // Decorative only.
  }
}

/* ---------------- wiring ---------------- */

document.addEventListener(StandardEvents.cartLinesUpdate, (event) => {
  if (/** @type {any} */ (event).context === CONTEXT) return;
  /** @type {any} */ (event).promise?.then(() => sync()).catch(() => {});
});

// Also reconcile on load (e.g. cart restored from a previous visit).
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => sync(), { once: true });
} else {
  sync();
}
