/**
 * Collection product-card size selection + Add to Cart.
 * Event-delegated so it survives AJAX/filter/pagination morphs.
 */
import { CartLinesUpdateEvent } from '@shopify/events';

const ROOT_SELECTOR = '[data-collection-card-actions]';
const SOLD_OUT_TEXT = 'Sold out';
const ADD_TEXT_FALLBACK = 'Add to cart';
const ERROR_FALLBACK = 'Unable to add to cart';

let bound = false;

/**
 * @param {HTMLElement} root
 * @returns {Array<Record<string, unknown>>}
 */
function readVariants(root) {
  const script = root.querySelector('[data-collection-card-variants]');
  if (!script) return [];
  try {
    const data = JSON.parse(script.textContent || '[]');
    return Array.isArray(data) ? data : [];
  } catch {
    return [];
  }
}

/**
 * @param {HTMLElement} root
 * @param {Record<string, unknown> | null} variant
 */
function applyVariant(root, variant) {
  if (!variant) return;

  const input = /** @type {HTMLInputElement | null} */ (
    root.querySelector('[data-collection-card-variant-input]')
  );
  const priceCurrent = root.querySelector('[data-collection-card-price-current]');
  const priceCompare = root.querySelector('[data-collection-card-price-compare]');
  const atc = /** @type {HTMLButtonElement | null} */ (root.querySelector('[data-collection-card-atc]'));
  const atcText = root.querySelector('[data-collection-card-atc-text]');
  const form = root.querySelector('[data-collection-card-form]');
  const card = root.closest('product-card, .product-card, .product-grid__item');

  if (input) input.value = String(variant.id);
  if (priceCurrent) priceCurrent.textContent = String(variant.price_formatted || '');

  if (priceCompare) {
    if (variant.compare_at_price_formatted) {
      priceCompare.textContent = String(variant.compare_at_price_formatted);
      priceCompare.classList.remove('is-hidden');
    } else {
      priceCompare.textContent = '';
      priceCompare.classList.add('is-hidden');
    }
  }

  // Keep theme price block in sync when present on the same card
  if (card) {
    const themePrice = card.querySelector(
      'product-price .price__current, product-price .price-item--sale, product-price .price-item--regular, .price .price-item'
    );
    if (themePrice && variant.price_formatted) {
      themePrice.textContent = String(variant.price_formatted);
    }
  }

  const available = Boolean(variant.available);
  if (form) {
    if (available) form.removeAttribute('data-sold-out');
    else form.setAttribute('data-sold-out', 'true');
  }
  if (atc) {
    atc.disabled = !available;
    if (atcText) {
      atcText.textContent = available
        ? atc.dataset.defaultLabel || ADD_TEXT_FALLBACK
        : SOLD_OUT_TEXT;
    }
  }
}

/**
 * @param {HTMLElement} root
 * @param {HTMLButtonElement} button
 */
function selectSize(root, button) {
  if (button.disabled || button.getAttribute('data-available') === 'false') return;

  root.querySelectorAll('[data-collection-card-size]').forEach((el) => {
    el.classList.toggle('is-selected', el === button);
    el.setAttribute('aria-pressed', el === button ? 'true' : 'false');
  });

  const variants = readVariants(root);
  const variantId = Number(button.dataset.variantId);
  const variant =
    variants.find((item) => Number(item.id) === variantId) ||
    ({
      id: variantId,
      available: button.dataset.available === 'true',
      price_formatted: button.dataset.price || '',
      compare_at_price_formatted: button.dataset.compare || null,
    });

  applyVariant(root, variant);
}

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
  return [...ids];
}

/**
 * The cart drawer refreshes itself from the event's `sections` and auto-opens on 'add'.
 * This is only a fallback in case auto-open is disabled: open it if it's still closed.
 */
function ensureCartDrawerOpen() {
  window.setTimeout(() => {
    const themeDrawer = document.querySelector('theme-drawer#cart-drawer');
    if (!themeDrawer || themeDrawer.querySelector('dialog[open]')) return;
    if (typeof themeDrawer.open === 'function') themeDrawer.open();
  }, 450);
}

/**
 * @param {HTMLFormElement} form
 * @param {HTMLButtonElement} button
 */
async function handleAddToCart(form, button) {
  if (form.dataset.submitting === 'true' || button.disabled) return;

  const input = /** @type {HTMLInputElement | null} */ (
    form.querySelector('[data-collection-card-variant-input]')
  );
  if (!input?.value) return;

  const text = form.querySelector('[data-collection-card-atc-text]');
  const loader = form.querySelector('[data-collection-card-loader]');
  const errorEl = form.querySelector('[data-collection-card-error]');
  const originalText = text?.textContent || ADD_TEXT_FALLBACK;
  button.dataset.defaultLabel = originalText;

  form.dataset.submitting = 'true';
  button.disabled = true;
  button.classList.add('is-loading');
  if (loader) loader.hidden = false;
  if (errorEl) {
    errorEl.hidden = true;
    errorEl.textContent = '';
  }

  const quantity = 1;
  const formData = new FormData(form);
  formData.set('id', input.value);
  formData.set('quantity', String(quantity));
  formData.set('sections', cartSectionIds().join(','));
  formData.set('sections_url', window.location.pathname);

  const deferred = CartLinesUpdateEvent.createPromise();
  document.dispatchEvent(
    new CartLinesUpdateEvent({
      action: 'add',
      context: 'collection',
      lines: [{ merchandiseId: input.value, quantity }],
      promise: deferred.promise,
    })
  );

  try {
    const response = await fetch(cartAddUrl(), {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'X-Requested-With': 'XMLHttpRequest',
      },
      body: formData,
    });
    const result = await response.json();

    if (!response.ok || result?.status) {
      throw new Error(result?.description || result?.message || ERROR_FALLBACK);
    }

    const cartRes = await fetch(`${window.Shopify?.routes?.root || '/'}cart.js`, {
      headers: { Accept: 'application/json' },
    });
    if (!cartRes.ok) throw new Error(ERROR_FALLBACK);
    const cartData = await cartRes.json();

    // The theme's cart components morph themselves from `sections` and the drawer
    // auto-opens on 'add' — no manual HTML swap here (it used to replace the drawer
    // mid-open, so it never appeared).
    deferred.resolve({
      cart: CartLinesUpdateEvent.createCartFromAjaxResponse(cartData),
      detail: {
        items: cartData.items,
        source: 'collection-card-actions',
        itemCount: quantity,
        sections: result.sections,
        didError: false,
      },
    });

    ensureCartDrawerOpen();

    if (text) text.textContent = 'Added ✓';
    window.setTimeout(() => {
      if (text) text.textContent = originalText;
      button.disabled = form.getAttribute('data-sold-out') === 'true';
      button.classList.remove('is-loading');
      form.dataset.submitting = 'false';
      if (loader) loader.hidden = true;
    }, 1200);
  } catch (error) {
    deferred.reject(error);
    const message = error instanceof Error ? error.message : ERROR_FALLBACK;
    if (errorEl) {
      errorEl.hidden = false;
      errorEl.textContent = message;
    }
    if (text) text.textContent = 'Try again';
    window.setTimeout(() => {
      if (text) text.textContent = originalText;
      button.disabled = form.getAttribute('data-sold-out') === 'true';
      button.classList.remove('is-loading');
      form.dataset.submitting = 'false';
      if (loader) loader.hidden = true;
    }, 1600);
  }
}

/**
 * @param {Event} event
 */
function onClick(event) {
  const target = event.target;
  if (!(target instanceof Element)) return;

  const sizeBtn = target.closest('[data-collection-card-size]');
  if (sizeBtn instanceof HTMLButtonElement) {
    const root = sizeBtn.closest(ROOT_SELECTOR);
    if (!(root instanceof HTMLElement)) return;
    event.preventDefault();
    event.stopPropagation();
    selectSize(root, sizeBtn);
    return;
  }

  const atc = target.closest('[data-collection-card-atc]');
  if (atc instanceof HTMLButtonElement) {
    const form = atc.closest('[data-collection-card-form]');
    if (!(form instanceof HTMLFormElement)) return;
    event.preventDefault();
    event.stopPropagation();
    handleAddToCart(form, atc);
  }
}

/**
 * @param {Event} event
 */
function onSubmit(event) {
  const form = event.target;
  if (!(form instanceof HTMLFormElement) || !form.matches('[data-collection-card-form]')) return;
  event.preventDefault();
  event.stopPropagation();
  const button = form.querySelector('[data-collection-card-atc]');
  if (button instanceof HTMLButtonElement) handleAddToCart(form, button);
}

function bind() {
  if (bound) return;
  bound = true;
  document.addEventListener('click', onClick);
  document.addEventListener('submit', onSubmit);
}

bind();
