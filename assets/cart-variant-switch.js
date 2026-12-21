/**
 * Cart line size switcher.
 * A native <select> sits invisibly over the size pill on each cart line. Picking a new
 * size adds that variant (same quantity) and then removes the old line, and hands the
 * rendered sections to cart-items-component so the drawer/page morphs in place.
 */
import { CartLinesUpdateEvent } from '@shopify/events';

const SELECTOR = '[data-cart-variant-switch]';

function rootUrl() {
  const root = window.Shopify?.routes?.root || '/';
  return root.endsWith('/') ? root : `${root}/`;
}

/** @returns {string[]} */
function cartSectionIds() {
  const ids = new Set();
  document.querySelectorAll('cart-items-component').forEach((comp) => {
    if (comp instanceof HTMLElement && comp.dataset.sectionId) ids.add(comp.dataset.sectionId);
  });
  return [...ids];
}

/**
 * @param {HTMLSelectElement} select
 */
async function switchVariant(select) {
  const pill = select.closest('[data-cart-size-pill]');
  const lineKey = select.dataset.lineKey;
  const currentVariant = select.dataset.currentVariant;
  const newVariant = select.value;
  const quantity = Math.max(1, parseInt(select.dataset.quantity || '1', 10) || 1);
  if (!lineKey || !newVariant || newVariant === currentVariant) return;
  if (select.dataset.switching === 'true') return;

  select.dataset.switching = 'true';
  pill?.classList.add('is-updating');
  const valueLabel = pill?.querySelector('.cart-items__size-value');
  const chosenText = (select.selectedOptions[0]?.textContent || '').split('·')[0].trim();
  if (valueLabel?.firstChild && chosenText) valueLabel.firstChild.textContent = chosenText;

  const deferred = CartLinesUpdateEvent.createPromise();
  document.dispatchEvent(
    new CartLinesUpdateEvent({
      action: 'update',
      context: 'cart-variant-switch',
      lines: [
        { id: lineKey, quantity: 0 },
        { merchandiseId: newVariant, quantity },
      ],
      promise: deferred.promise,
    })
  );

  try {
    // 1) Add the new size first, so a failure (e.g. sold out) never loses the original line.
    const addRes = await fetch(`${rootUrl()}cart/add.js`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ items: [{ id: Number(newVariant), quantity }] }),
    });
    const added = await addRes.json();
    if (!addRes.ok || added?.status) {
      throw new Error(added?.description || added?.message || 'That size could not be added');
    }

    // 2) Remove the old line and get fresh section HTML in the same response.
    const changeRes = await fetch(`${rootUrl()}cart/change.js`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        id: lineKey,
        quantity: 0,
        sections: cartSectionIds().join(','),
        sections_url: window.location.pathname,
      }),
    });
    const cart = await changeRes.json();
    if (!changeRes.ok || cart?.status) {
      throw new Error(cart?.description || cart?.message || 'Could not update your cart');
    }

    deferred.resolve({
      cart: CartLinesUpdateEvent.createCartFromAjaxResponse(cart),
      detail: {
        items: cart.items,
        sections: cart.sections,
        itemCount: cart.item_count,
        source: 'cart-variant-switch',
        didError: false,
      },
    });
  } catch (error) {
    deferred.reject(error);
    // Restore the previous choice and tell the shopper why.
    select.value = currentVariant || '';
    const previousText = (select.selectedOptions[0]?.textContent || '').split('·')[0].trim();
    if (valueLabel?.firstChild && previousText) valueLabel.firstChild.textContent = previousText;
    pill?.classList.remove('is-updating');
    select.dataset.switching = 'false';
    const message = error instanceof Error ? error.message : 'Could not change size';
    const row = select.closest('tr, .cart-items__table-row');
    const errorText = row?.querySelector('.cart-item__error-text');
    const errorContainer = row?.querySelector('.cart-items__error');
    if (errorText && errorContainer) {
      errorText.textContent = message;
      errorContainer.classList.remove('hidden');
    } else {
      window.alert(message);
    }
  }
}

document.addEventListener('change', (event) => {
  const target = event.target;
  if (target instanceof HTMLSelectElement && target.matches(SELECTOR)) {
    switchVariant(target);
  }
});
