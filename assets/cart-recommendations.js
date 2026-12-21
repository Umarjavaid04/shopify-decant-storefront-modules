/**
 * Cart discovery recommendations: load related products + compact quick add.
 */
import { CartLinesUpdateEvent, StandardEvents } from '@shopify/events';
import { DrawerOpenEvent } from '@theme/theme-drawer';

const ROOT_SELECTOR = '[data-cart-recommendations]';
const ADD_FALLBACK = 'Add';
const ERROR_FALLBACK = 'Unable to add to cart';
const SOLD_OUT = 'Sold out';
const PRICE_TOKEN = '__PRICE__';
const SCROLL_TOLERANCE = 4;

let bound = false;
/** @type {string} */
let lastCartSignature = '';

/** @type {WeakMap<HTMLElement, AbortController>} */
const stripControllers = new WeakMap();

/** Pointer tracking so a horizontal swipe does not activate product links. */
const DRAG_THRESHOLD_PX = 10;
/** @type {{ list: HTMLElement, x: number, y: number, dragged: boolean } | null} */
let pointerGesture = null;

/**
 * @returns {string}
 */
function cartAddUrl() {
  const root = window.Shopify?.routes?.root || '/';
  const withSlash = root.endsWith('/') ? root : `${root}/`;
  return window.Theme?.routes?.cart_add_url || `${withSlash}cart/add.js`;
}

/**
 * @returns {string[]}
 */
function cartSectionIds() {
  const ids = new Set();
  document.querySelectorAll('cart-items-component').forEach((comp) => {
    if (comp instanceof HTMLElement && comp.dataset.sectionId) {
      ids.add(comp.dataset.sectionId);
    }
  });
  document.querySelectorAll('cart-drawer-component[data-section-id], [id^="shopify-section-"] cart-drawer-component').forEach((el) => {
    const host = el.closest('[id^="shopify-section-"]');
    if (host?.id) ids.add(host.id.replace(/^shopify-section-/, ''));
    if (el instanceof HTMLElement && el.dataset.sectionId) ids.add(el.dataset.sectionId);
  });
  document.querySelectorAll('[id^="shopify-section-cart-drawer"], [id^="shopify-section-main-cart"]').forEach((el) => {
    ids.add(el.id.replace(/^shopify-section-/, ''));
  });
  return [...ids];
}

/**
 * @param {{ items?: Array<{ product_id?: number | string }> }} cartData
 */
function syncHostsFromCart(cartData) {
  const items = Array.isArray(cartData?.items) ? cartData.items : [];
  const ids = items.map((item) => String(item.product_id || '')).filter(Boolean);
  const seed = ids[0] || '';
  const joined = ids.length ? `${ids.join(',')},` : '';

  document.querySelectorAll(ROOT_SELECTOR).forEach((host) => {
    if (!(host instanceof HTMLElement)) return;
    host.dataset.cartProductIds = joined;
    if (seed) host.dataset.productId = seed;
    else delete host.dataset.productId;
  });
}

/**
 * @param {HTMLElement} root
 * @returns {string}
 */
function cartProductIds(root) {
  return (root.dataset.cartProductIds || '')
    .split(',')
    .map((id) => id.trim())
    .filter(Boolean)
    .join(',');
}

/**
 * Lowest available entry price across currently rendered recommendation cards.
 * Uses integer cents from Liquid (`data-min-available-price`) and preformatted money.
 *
 * @param {HTMLElement} root
 */
function updateSupportCopy(root) {
  const support = root.querySelector('[data-cart-rec-support]');
  if (!(support instanceof HTMLElement)) return;

  const template = root.dataset.supportStartingAt || '';
  const fallback = root.dataset.supportFallback || 'Discover another scent';

  let minCents = null;
  let minFormatted = '';

  root.querySelectorAll('[data-cart-rec-item]').forEach((item) => {
    if (!(item instanceof HTMLElement)) return;
    const cents = Number(item.dataset.minAvailablePrice);
    const formatted = (item.dataset.minAvailablePriceFormatted || '').trim();
    if (!Number.isFinite(cents) || cents < 0 || !formatted) return;
    if (minCents === null || cents < minCents) {
      minCents = cents;
      minFormatted = formatted;
    }
  });

  if (minCents !== null && minFormatted && template.includes(PRICE_TOKEN)) {
    support.textContent = template.split(PRICE_TOKEN).join(minFormatted);
    return;
  }

  support.textContent = fallback.includes(PRICE_TOKEN)
    ? fallback.split(PRICE_TOKEN).join('').replace(/\s+/g, ' ').trim()
    : fallback;
}

/**
 * @param {HTMLElement} root
 * @returns {boolean}
 */
function prefersCoarsePointer() {
  return window.matchMedia('(pointer: coarse)').matches || window.matchMedia('(max-width: 749px)').matches;
}

/**
 * Show a muted swipe/scroll cue only while the strip overflows and is not at the end.
 *
 * @param {HTMLElement} root
 */
function syncSwipeCue(root) {
  const list = root.querySelector('[data-cart-rec-list]');
  const cue = root.querySelector('[data-cart-rec-swipe]');
  const text = cue?.querySelector('[data-cart-rec-swipe-text]');
  if (!(list instanceof HTMLElement) || !(cue instanceof HTMLElement)) return;

  const swipeLabel = root.dataset.swipeLabel || 'Swipe to explore';
  const scrollLabel = root.dataset.scrollLabel || 'Scroll to explore';
  if (text instanceof HTMLElement) {
    text.textContent = prefersCoarsePointer() ? swipeLabel : scrollLabel;
  }

  const overflow = list.scrollWidth > list.clientWidth + SCROLL_TOLERANCE;
  if (!overflow) {
    cue.hidden = true;
    return;
  }

  const atEnd = list.scrollLeft + list.clientWidth >= list.scrollWidth - SCROLL_TOLERANCE;
  // Show while more content remains to the right; hide at the end of the strip.
  cue.hidden = atEnd;
}

/**
 * Idempotent scroll/resize observers for one recommendation host.
 *
 * @param {HTMLElement} root
 */
function bindStripObservers(root) {
  const list = root.querySelector('[data-cart-rec-list]');
  if (!(list instanceof HTMLElement)) return;

  const previous = stripControllers.get(root);
  previous?.abort();
  const controller = new AbortController();
  stripControllers.set(root, controller);
  const { signal } = controller;

  const sync = () => {
    if (signal.aborted) return;
    updateSupportCopy(root);
    syncSwipeCue(root);
  };

  list.addEventListener('scroll', () => syncSwipeCue(root), { passive: true, signal });
  window.addEventListener('resize', sync, { passive: true, signal });

  if (typeof ResizeObserver !== 'undefined') {
    const observer = new ResizeObserver(() => sync());
    observer.observe(list);
    // Card layout (not the list box) often drives scrollWidth; observe items too.
    list.querySelectorAll('[data-cart-rec-item], [data-cart-rec-view-all]').forEach((item) => {
      if (item instanceof Element) observer.observe(item);
    });
    signal.addEventListener('abort', () => observer.disconnect(), { once: true });
  }

  // Re-check after paint — horizontal overflow is often 0 until flex items settle.
  sync();
  requestAnimationFrame(() => {
    sync();
    requestAnimationFrame(sync);
  });
}

/**
 * @param {HTMLElement} root
 */
/**
 * @param {string | undefined} raw
 * @returns {number}
 */
function recommendationLimit(raw) {
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return 6;
  return Math.min(8, Math.max(3, Math.round(parsed)));
}

/**
 * Keep View All last; never count it toward the product limit.
 *
 * @param {Element} list
 * @param {number} max
 * @param {Set<string>} exclude
 */
function finalizeRecommendationList(list, max, exclude) {
  const viewAll = list.querySelector('[data-cart-rec-view-all]');

  list.querySelectorAll('[data-cart-rec-item]').forEach((item) => {
    if (!(item instanceof HTMLElement)) return;
    const id = item.dataset.productId || '';
    if (id && exclude.has(id)) item.remove();
  });

  const items = [...list.querySelectorAll('[data-cart-rec-item]')];
  items.forEach((item, index) => {
    if (index >= max) item.remove();
  });

  if (viewAll instanceof HTMLElement) {
    if (list.querySelector('[data-cart-rec-item]')) {
      list.appendChild(viewAll);
    } else {
      viewAll.remove();
    }
  }
}

/**
 * @param {HTMLElement} root
 */
async function loadRecommendations(root) {
  const productId = root.dataset.productId;
  const sectionId = root.dataset.sectionId || 'cart-recommendations';
  const max = recommendationLimit(root.dataset.limit);
  const baseUrl = root.dataset.url || '/recommendations/products';
  if (!productId) return;

  // Request a modest surplus so cart exclusions can still leave a full strip.
  const fetchLimit = Math.min(10, Math.max(max + 2, max));

  const url = new URL(baseUrl, window.location.origin);
  url.searchParams.set('section_id', sectionId);
  url.searchParams.set('product_id', productId);
  url.searchParams.set('limit', String(fetchLimit));
  url.searchParams.set('intent', 'related');

  try {
    const response = await fetch(url.toString(), {
      headers: { Accept: 'text/html', 'X-Requested-With': 'XMLHttpRequest' },
    });
    if (!response.ok) return;
    const html = await response.text();
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const section =
      doc.getElementById(`shopify-section-${sectionId}`) ||
      doc.querySelector('[data-cart-rec-section]') ||
      doc.querySelector('[data-cart-rec-inner]');
    if (!section) return;

    const nextInner = section.querySelector('[data-cart-rec-inner]') || section;
    const nextList = nextInner.querySelector('[data-cart-rec-list]');
    if (!nextList) return;

    const exclude = new Set(cartProductIds(root).split(',').filter(Boolean));
    finalizeRecommendationList(nextList, max, exclude);

    if (!nextList.querySelector('[data-cart-rec-item]')) {
      root.hidden = true;
      return;
    }

    const liveInner = root.querySelector('[data-cart-rec-inner]');
    const liveList = liveInner?.querySelector('[data-cart-rec-list]');
    const prevScroll = liveList instanceof HTMLElement ? liveList.scrollLeft : 0;
    const active = document.activeElement;
    const focusWasInside =
      active instanceof HTMLElement && liveInner instanceof HTMLElement && liveInner.contains(active);

    if (liveInner) {
      liveInner.replaceWith(nextInner.cloneNode(true));
    } else {
      root.appendChild(nextInner.cloneNode(true));
    }
    root.hidden = false;
    const shown = root.querySelector('[data-cart-rec-inner]');
    if (shown instanceof HTMLElement) shown.hidden = false;

    const newList = root.querySelector('[data-cart-rec-list]');
    if (newList instanceof HTMLElement) {
      // Re-apply client exclusions against current cart after morph.
      finalizeRecommendationList(newList, max, exclude);
      if (!newList.querySelector('[data-cart-rec-item]')) {
        root.hidden = true;
        return;
      }
      const maxScroll = Math.max(0, newList.scrollWidth - newList.clientWidth);
      newList.scrollLeft = Math.min(prevScroll, maxScroll);
    }

    if (focusWasInside && !(active instanceof HTMLElement && root.contains(active))) {
      const fallback =
        root.querySelector('[data-cart-rec-atc], .cart-rec__choose, .cart-rec__view-all, .cart-rec__heading') ||
        root;
      if (fallback instanceof HTMLElement) fallback.focus?.({ preventScroll: true });
    }

    bindStripObservers(root);
  } catch {
    // Keep SSR fallback if present
    const liveList = root.querySelector('[data-cart-rec-list]');
    if (liveList instanceof HTMLElement) {
      finalizeRecommendationList(
        liveList,
        recommendationLimit(root.dataset.limit),
        new Set(cartProductIds(root).split(',').filter(Boolean))
      );
    }
    bindStripObservers(root);
  }
}

/**
 * @param {HTMLSelectElement} select
 */
function onSizeChange(select) {
  const item = select.closest('[data-cart-rec-item]');
  if (!(item instanceof HTMLElement)) return;
  const option = select.selectedOptions[0];
  if (!option) return;

  const input = /** @type {HTMLInputElement | null} */ (
    item.querySelector('[data-cart-rec-variant-input]')
  );
  const price = item.querySelector('[data-cart-rec-price]');
  const atc = /** @type {HTMLButtonElement | null} */ (item.querySelector('[data-cart-rec-atc]'));
  const atcText = item.querySelector('[data-cart-rec-atc-text]');

  if (input) input.value = option.value;
  if (price && option.dataset.price) price.textContent = option.dataset.price;

  const available = option.dataset.available !== 'false' && !option.disabled;
  if (atc) {
    atc.disabled = !available;
    if (atcText) atcText.textContent = available ? ADD_FALLBACK : SOLD_OUT;
  }
}

/**
 * Resolve when `promise` settles or after `ms`, whichever comes first.
 * @param {Promise<any>} promise
 * @param {number} ms
 */
function withTimeout(promise, ms) {
  return Promise.race([Promise.resolve(promise).catch(() => {}), new Promise((r) => window.setTimeout(r, ms))]);
}

const prefersReducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * Fly a copy of the product thumbnail into the drawer's cart badge, then pop the badge.
 * Purely decorative; never blocks the add request.
 *
 * @param {HTMLElement} item
 * @returns {Promise<void>}
 */
function flyToCart(item) {
  try {
    return flyToCartUnsafe(item);
  } catch (error) {
    // Decorative only — never let an animation problem block the add.
    return Promise.resolve();
  }
}

/**
 * @param {HTMLElement} item
 * @returns {Promise<void>}
 */
function flyToCartUnsafe(item) {
  if (prefersReducedMotion() || typeof Element.prototype.animate !== 'function') return Promise.resolve();
  const source = item.querySelector('.cart-rec__media');
  const target =
    document.querySelector('#cart-drawer .theme-drawer__badge:not(.visually-hidden)') ||
    document.querySelector('#cart-drawer .theme-drawer__header h2, #cart-drawer #cart-drawer-heading') ||
    document.querySelector('#cart-drawer .theme-drawer__header');
  if (!(source instanceof HTMLElement) || !(target instanceof Element)) return Promise.resolve();

  const from = source.getBoundingClientRect();
  const to = target.getBoundingClientRect();
  if (!from.width || !to.width) return Promise.resolve();

  const ghost = document.createElement('div');
  ghost.className = 'cart-rec-ghost';
  ghost.setAttribute('aria-hidden', 'true');
  const img = source.querySelector('img');
  if (img instanceof HTMLImageElement) {
    const copy = document.createElement('img');
    copy.src = img.currentSrc || img.src;
    copy.alt = '';
    ghost.appendChild(copy);
  }
  Object.assign(ghost.style, {
    left: `${from.left}px`,
    top: `${from.top}px`,
    width: `${from.width}px`,
    height: `${from.height}px`,
  });
  // Append inside the open dialog so it renders in the top layer above the drawer.
  const layer = document.querySelector('#cart-drawer dialog[open]') || document.body;
  layer.appendChild(ghost);

  const dx = to.left + to.width / 2 - (from.left + from.width / 2);
  const dy = to.top + to.height / 2 - (from.top + from.height / 2);
  const lift = Math.min(-60, dy * 0.35);

  const flight = ghost.animate(
    [
      { transform: 'translate(0, 0) scale(1) rotate(0deg)', opacity: 1, borderRadius: '12px' },
      {
        transform: `translate(${dx * 0.45}px, ${dy * 0.45 + lift}px) scale(0.75) rotate(-8deg)`,
        opacity: 1,
        borderRadius: '16px',
        offset: 0.45,
      },
      { transform: `translate(${dx}px, ${dy}px) scale(0.18) rotate(0deg)`, opacity: 0.6, borderRadius: '50%' },
    ],
    { duration: 700, easing: 'cubic-bezier(0.45, 0, 0.25, 1)', fill: 'forwards' }
  );

  return flight.finished
    .catch(() => {})
    .then(() => {
      ghost.remove();
      const burst = document.createElement('div');
      burst.className = 'cart-rec-burst';
      burst.style.left = `${to.left + to.width / 2}px`;
      burst.style.top = `${to.top + to.height / 2}px`;
      layer.appendChild(burst);
      burst
        .animate(
          [
            { transform: 'scale(0.3)', opacity: 0.9 },
            { transform: 'scale(1.6)', opacity: 0 },
          ],
          { duration: 450, easing: 'ease-out' }
        )
        .finished.catch(() => {})
        .then(() => burst.remove());
      popBadges();
    });
}

/** Bounce the drawer badge and the header cart bubble. */
function popBadges() {
  if (prefersReducedMotion()) return;
  try {
  document
    .querySelectorAll('#cart-drawer .theme-drawer__badge, .header-actions__cart-icon .cart-bubble, cart-icon .cart-bubble')
    .forEach((el) => {
      el.classList.remove('cart-rec-pop');
      // Force reflow so the animation can replay.
      void (/** @type {HTMLElement} */ (el).offsetWidth);
      el.classList.add('cart-rec-pop');
      window.setTimeout(() => el.classList.remove('cart-rec-pop'), 500);
    });
  } catch {
    // ignore
  }
}

/**
 * Collapse a recommendation row smoothly, then remove it.
 * @param {HTMLElement} item
 * @returns {Promise<void>}
 */
function collapseItem(item) {
  item.classList.add('is-leaving');
  if (prefersReducedMotion() || typeof item.animate !== 'function') {
    item.remove();
    return Promise.resolve();
  }
  try {
    const height = item.offsetHeight;
    const pad = getComputedStyle(item).paddingTop;
    const animation = item.animate(
      [
        { height: `${height}px`, opacity: 1, transform: 'translateX(0)', paddingTop: pad, paddingBottom: pad },
        { height: `${height}px`, opacity: 0, transform: 'translateX(24px)', paddingTop: pad, paddingBottom: pad, offset: 0.5 },
        { height: '0px', opacity: 0, transform: 'translateX(24px)', paddingTop: '0px', paddingBottom: '0px' },
      ],
      { duration: 420, easing: 'cubic-bezier(0.4, 0, 0.2, 1)', fill: 'forwards' }
    );
    return withTimeout(animation.finished.catch(() => {}), 700).then(() => item.remove());
  } catch {
    item.remove();
    return Promise.resolve();
  }
}

/**
 * @param {HTMLFormElement} form
 * @param {HTMLButtonElement} button
 */
async function handleAdd(form, button) {
  if (form.dataset.submitting === 'true' || button.disabled) return;

  const item = form.closest('[data-cart-rec-item]');
  const root = form.closest(ROOT_SELECTOR);
  const input = /** @type {HTMLInputElement | null} */ (
    item?.querySelector('[data-cart-rec-variant-input]') || form.querySelector('[data-cart-rec-variant-input]')
  );
  if (!input?.value || !(item instanceof HTMLElement)) return;

  const text = button.querySelector('[data-cart-rec-atc-text]');
  const errorEl = item.querySelector('[data-cart-rec-error]');

  form.dataset.submitting = 'true';
  button.disabled = true;
  button.classList.add('is-loading');
  button.setAttribute('aria-busy', 'true');
  if (errorEl instanceof HTMLElement) {
    errorEl.hidden = true;
    errorEl.textContent = '';
  }

  const quantity = 1;
  const formData = new FormData();
  formData.set('id', input.value);
  formData.set('quantity', String(quantity));
  formData.set('sections', cartSectionIds().join(','));
  formData.set('sections_url', window.location.pathname);

  const deferred = CartLinesUpdateEvent.createPromise();
  document.dispatchEvent(
    new CartLinesUpdateEvent({
      action: 'add',
      context: 'cart-recommendations',
      lines: [{ merchandiseId: input.value, quantity }],
      promise: deferred.promise,
    })
  );

  // Fire the request first; the decorative flight runs alongside and can never block it.
  const request = fetch(cartAddUrl(), {
    method: 'POST',
    headers: { Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
    body: formData,
  });
  const flight = withTimeout(flyToCart(item), 900);

  try {
    const response = await request;
    const result = await response.json();
    if (!response.ok || result?.status) {
      throw new Error(result?.description || result?.message || ERROR_FALLBACK);
    }

    const cartRes = await fetch(`${window.Shopify?.routes?.root || '/'}cart.js`, {
      headers: { Accept: 'application/json' },
    });
    if (!cartRes.ok) throw new Error(ERROR_FALLBACK);
    const cartData = await cartRes.json();

    // Let the flight land before the cart lines morph in, so the two motions read as one.
    await flight;

    // cart-items-component morphs the drawer from these sections. The discovery list is
    // marked data-skip-subtree-update, so the morph leaves it alone — no double re-render.
    deferred.resolve({
      cart: CartLinesUpdateEvent.createCartFromAjaxResponse(cartData),
      detail: {
        items: cartData.items,
        source: 'cart-recommendations',
        itemCount: quantity,
        sections: result.sections,
        didError: false,
      },
    });

    syncHostsFromCart(cartData);
    ensureCartDrawerOpen();

    button.classList.remove('is-loading');
    button.classList.add('is-added');
    button.removeAttribute('aria-busy');
    if (text) text.textContent = '✓ Added';

    window.setTimeout(async () => {
      await collapseItem(item).catch(() => item.remove());
      if (root instanceof HTMLElement) {
        updateSupportCopy(root);
        const remaining = root.querySelectorAll('[data-cart-rec-item]').length;
        if (remaining < 2) {
          // Running low — quietly fetch a fresh set for the new cart.
          loadRecommendations(root);
        } else {
          lastCartSignature = `|${root.dataset.productId || ''}:${root.dataset.cartProductIds || ''}`;
        }
      }
    }, 650);
  } catch (error) {
    deferred.reject(error);
    await withTimeout(flight, 300);
    const message = error instanceof Error ? error.message : ERROR_FALLBACK;
    if (errorEl instanceof HTMLElement) {
      errorEl.hidden = false;
      errorEl.textContent = message;
    }
    button.classList.remove('is-loading');
    button.removeAttribute('aria-busy');
    if (text) text.textContent = 'Retry';
    window.setTimeout(() => {
      if (text) text.textContent = ADD_FALLBACK;
      button.disabled = false;
      form.dataset.submitting = 'false';
    }, 1600);
  }
}

/**
 * Re-open the cart drawer only if something closed it. Calling open() on an already
 * open drawer replays its entrance animation, which made the panel "jump".
 */
function ensureCartDrawerOpen() {
  const drawer =
    document.querySelector('theme-drawer#cart-drawer') ||
    document.querySelector('cart-drawer-component')?.closest('theme-drawer');
  if (!drawer) return;
  const dialog = drawer.querySelector('dialog');
  if (dialog?.open) return;
  if (typeof drawer.open === 'function') {
    drawer.open();
  }
}

/**
 * @param {boolean} [force]
 */
function refreshAll(force = false) {
  const hosts = document.querySelectorAll(ROOT_SELECTOR);
  let nextSignature = '';
  hosts.forEach((host) => {
    if (host instanceof HTMLElement) {
      nextSignature += `|${host.dataset.productId || ''}:${host.dataset.cartProductIds || ''}`;
    }
  });
  if (!force && nextSignature === lastCartSignature) return;
  lastCartSignature = nextSignature;

  hosts.forEach((host) => {
    if (!(host instanceof HTMLElement)) return;
    if (!host.dataset.productId) {
      host.hidden = true;
      return;
    }
    // Seed support/swipe from SSR cards immediately, then refresh from recommendations API.
    bindStripObservers(host);
    loadRecommendations(host);
  });
}

/**
 * @param {import('@shopify/events').CartLinesUpdateEvent} event
 */
function onCartLinesUpdate(event) {
  if (event.context === 'cart-recommendations') return;
  event.promise
    ?.then(async (result) => {
      if (result?.detail?.didError) return;
      try {
        const cartRes = await fetch(`${window.Shopify?.routes?.root || '/'}cart.js`, {
          headers: { Accept: 'application/json' },
        });
        if (cartRes.ok) syncHostsFromCart(await cartRes.json());
      } catch {
        // Hosts may already reflect morph data
      }
      refreshAll(true);
    })
    .catch(() => {});
}

/**
 * @param {Event} event
 */
function onChange(event) {
  const target = event.target;
  if (!(target instanceof HTMLSelectElement) || !target.matches('[data-cart-rec-size]')) return;
  onSizeChange(target);
}

/**
 * Safety net: never allow a cart-rec form to native-navigate to /cart/add.
 * Add uses type="button"; Enter in a field can still fire submit.
 * @param {Event} event
 */
function onSubmit(event) {
  const form = event.target;
  if (!(form instanceof HTMLFormElement) || !form.matches('[data-cart-rec-form]')) return;
  event.preventDefault();
  event.stopPropagation();
  const button = form.querySelector('[data-cart-rec-atc]');
  if (button instanceof HTMLButtonElement) handleAdd(form, button);
}

/**
 * @param {Event} event
 */
function onClick(event) {
  const target = event.target;
  if (!(target instanceof Element)) return;

  // After a horizontal swipe, ignore product / view-all link activation only.
  if (pointerGesture?.dragged) {
    const navLink = target.closest(
      'a.cart-rec__title, a.cart-rec__media, a.cart-rec__view-all, a.cart-rec__choose'
    );
    const interactivePurchase = target.closest('[data-cart-rec-atc], [data-cart-rec-form], select, button');
    if (navLink && !interactivePurchase) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
  }

  const button = target.closest('[data-cart-rec-atc]');
  if (!(button instanceof HTMLButtonElement)) return;
  const form = button.closest('[data-cart-rec-form]');
  if (!(form instanceof HTMLFormElement)) return;
  event.preventDefault();
  event.stopPropagation();
  handleAdd(form, button);
}

/**
 * @param {PointerEvent} event
 */
function onPointerDown(event) {
  const target = event.target;
  if (!(target instanceof Element)) return;
  const list = target.closest('[data-cart-rec-list]');
  if (!(list instanceof HTMLElement)) return;
  pointerGesture = { list, x: event.clientX, y: event.clientY, dragged: false };
}

/**
 * @param {PointerEvent} event
 */
function onPointerMove(event) {
  if (!pointerGesture) return;
  const dx = Math.abs(event.clientX - pointerGesture.x);
  const dy = Math.abs(event.clientY - pointerGesture.y);
  if (dx > DRAG_THRESHOLD_PX || dy > DRAG_THRESHOLD_PX) {
    pointerGesture.dragged = true;
  }
}

function onPointerEnd() {
  // Keep dragged flag through the click that follows pointerup; clear shortly after.
  window.setTimeout(() => {
    pointerGesture = null;
  }, 0);
}

function bind() {
  if (bound) return;
  bound = true;
  document.addEventListener('change', onChange);
  // Capture submit so native /cart/add navigation cannot win a race.
  document.addEventListener('submit', onSubmit, true);
  document.addEventListener('click', onClick, true);
  document.addEventListener('pointerdown', onPointerDown, { passive: true, capture: true });
  document.addEventListener('pointermove', onPointerMove, { passive: true, capture: true });
  document.addEventListener('pointerup', onPointerEnd, { passive: true, capture: true });
  document.addEventListener('pointercancel', onPointerEnd, { passive: true, capture: true });
  document.addEventListener(StandardEvents.cartLinesUpdate, onCartLinesUpdate);
  document.addEventListener(DrawerOpenEvent.eventName, () => {
    window.setTimeout(() => refreshAll(false), 50);
  });

  refreshAll(true);
}

bind();
