/**
 * Homepage product rows ("collection" sections):
 *  - keeps loading more products from the row's collection as the shopper scrolls,
 *    until the collection runs out (/collections/<handle>/products.json, 24 per page);
 *  - adds ‹ › arrows next to "View all" (shown on desktop/tablet via royale-home.css).
 * New cards are cloned from the row's first card so they look identical, and their
 * size pills / Add to cart use the shared collection-card-actions.js handlers.
 */
const PAGE_SIZE = 24;
const LOAD_AHEAD_CARDS = 2.5;
const GIFT_TYPE = 'free gift';

const money = (() => {
  const currency = window.Shopify?.currency?.active || 'USD';
  const locale = document.documentElement.lang || 'en-US';
  let fmt;
  try {
    fmt = new Intl.NumberFormat(locale, { style: 'currency', currency });
  } catch {
    fmt = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
  }
  return (cents) => fmt.format(Number(cents || 0) / 100);
})();

/** @param {unknown} value */
function esc(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** @param {string} dollars */
function toCents(dollars) {
  if (dollars == null || dollars === '') return null;
  return Math.round(parseFloat(dollars) * 100);
}

/** @param {string} src @param {number} width */
function sizedImage(src, width) {
  if (!src) return '';
  return `${src}${src.includes('?') ? '&' : '?'}width=${width}`;
}

/**
 * Same rule as snippets/royale-product-card-title.liquid (the custom.card_title metafield
 * isn't in products.json): drop the SEO suffix and the leading brand, since the brand
 * already shows above the title.
 */
function cardTitle(title, vendor) {
  let short = String(title || '').split(' – ')[0].trim();
  const brand = String(vendor || '').trim();
  if (brand && short.toLowerCase().startsWith(`${brand.toLowerCase()} `)) {
    short = short.slice(brand.length).trim();
  }
  return short || String(title || '');
}

/**
 * Builds the collection-card-actions block (mirrors snippets/collection-card-actions.liquid).
 * @param {any} product
 * @param {string} atcLabel
 * @param {string} uid
 */
function actionsHtml(product, atcLabel, uid) {
  const variants = product.variants || [];
  const selected = variants.find((v) => v.available) || variants[0];
  const options = product.options || [];
  const url = `/products/${product.handle}`;

  let sizeOption = options.find((o) => /size|volume|amount|ml/i.test(o.name || ''));
  if (!sizeOption && options.length === 1) sizeOption = options[0];
  const unresolved =
    options.length > 1 && (!sizeOption || options.some((o) => o !== sizeOption && (o.values || []).length > 1));
  const showSizes = Boolean(sizeOption) && !unresolved && variants.length > 1;
  const pos = sizeOption ? sizeOption.position || options.indexOf(sizeOption) + 1 : '';

  const variantJson = variants.map((v) => {
    const price = toCents(v.price);
    const compare = toCents(v.compare_at_price);
    return {
      id: v.id,
      available: Boolean(v.available),
      price,
      price_formatted: money(price),
      compare_at_price: compare,
      compare_at_price_formatted: compare && compare > price ? money(compare) : null,
      title: v.title,
      options: [v.option1, v.option2, v.option3].filter((o) => o != null),
    };
  });

  const selPrice = toCents(selected?.price);
  const selCompare = toCents(selected?.compare_at_price);
  const hasCompare = selCompare && selCompare > selPrice;

  let sizes = '';
  if (showSizes) {
    const buttons = (sizeOption.values || []).map((value) => {
      const match = variants.find((v) => v[`option${pos}`] === value);
      const available = Boolean(match?.available);
      const isSelected = match && selected && match.id === selected.id;
      const mPrice = match ? money(toCents(match.price)) : '';
      const mCompare = match ? toCents(match.compare_at_price) : null;
      const compareAttr = match && mCompare && mCompare > toCents(match.price) ? money(mCompare) : '';
      return `<button type="button" class="collection-card-actions__size${isSelected ? ' is-selected' : ''}${available ? '' : ' is-sold-out'}" data-collection-card-size data-option-value="${esc(value)}"${
        match
          ? ` data-variant-id="${match.id}" data-available="${available}" data-price="${esc(mPrice)}" data-compare="${esc(compareAttr)}"`
          : ' data-available="false"'
      } aria-pressed="${isSelected ? 'true' : 'false'}"${available ? '' : ' disabled aria-disabled="true"'}>${esc(value)}</button>`;
    });
    sizes = `<div class="collection-card-actions__sizes" role="group" aria-label="${esc(sizeOption.name)}" data-collection-card-sizes>${buttons.join('')}</div>`;
  }

  const buy = unresolved
    ? `<a class="collection-card-actions__choose" href="${url}" data-collection-card-choose>Choose options</a>`
    : `${sizes}<form id="CollectionCardForm-rh-${uid}-${product.id}" class="collection-card-actions__form" action="/cart/add" method="post" data-collection-card-form${
        selected?.available ? '' : ' data-sold-out="true"'
      }><input type="hidden" name="id" value="${selected?.id ?? ''}" data-collection-card-variant-input><input type="hidden" name="quantity" value="1"><button type="submit" class="collection-card-actions__atc" data-collection-card-atc${
        selected?.available ? '' : ' disabled'
      }><span data-collection-card-atc-text>${esc(selected?.available ? atcLabel : 'Sold out')}</span><span class="collection-card-actions__loader" data-collection-card-loader hidden aria-hidden="true"></span></button><p class="collection-card-actions__error" data-collection-card-error hidden role="status" aria-live="polite"></p></form>`;

  return `<div class="collection-card-actions" data-collection-card-actions data-product-id="${product.id}" data-product-url="${url}" data-size-option-position="${pos}" data-unresolved-options="${unresolved}"><script type="application/json" data-collection-card-variants>${JSON.stringify(
    variantJson
  ).replace(/</g, '\\u003c')}</script><div class="collection-card-actions__price" data-collection-card-price aria-live="polite"><span class="collection-card-actions__price-current" data-collection-card-price-current>${money(
    selPrice
  )}</span><span class="collection-card-actions__price-compare${hasCompare ? '' : ' is-hidden'}" data-collection-card-price-compare>${
    hasCompare ? money(selCompare) : ''
  }</span></div>${buy}</div>`;
}

/**
 * @param {HTMLElement} template
 * @param {any} product
 * @param {string} atcLabel
 * @param {string} uid
 */
function buildCard(template, product, atcLabel, uid) {
  const card = /** @type {HTMLElement} */ (template.cloneNode(true));
  const url = `/products/${product.handle}`;
  const title = cardTitle(product.title, product.vendor);
  const image = (product.images || [])[0];

  card.dataset.handle = product.handle;
  card.dataset.rhLoaded = '1';

  const media = card.querySelector('.tabbed-products__media');
  media?.classList.remove('has-hover-image');
  media?.querySelectorAll('.tabbed-products__image--secondary, .royale-card-rating, [class*="rating"]').forEach((el) => el.remove());

  const link = card.querySelector('.tabbed-products__image-link');
  if (link) {
    link.setAttribute('href', url);
    link.setAttribute('aria-label', product.title);
  }

  const img = card.querySelector('.tabbed-products__image--primary');
  if (img instanceof HTMLImageElement && image?.src) {
    img.src = sizedImage(image.src, 600);
    img.srcset = [300, 450, 600, 800].map((w) => `${sizedImage(image.src, w)} ${w}w`).join(', ');
    img.alt = image.alt || product.title;
    img.loading = 'lazy';
    img.removeAttribute('width');
    img.removeAttribute('height');
  } else if (img) {
    img.remove();
  }

  const vendor = card.querySelector('.tabbed-products__vendor');
  if (vendor) {
    vendor.textContent = product.vendor || '';
    vendor.classList.toggle('tabbed-products__vendor--empty', !product.vendor);
  }

  const titleLink = card.querySelector('.tabbed-products__title');
  if (titleLink) {
    titleLink.setAttribute('href', url);
    titleLink.textContent = title;
  }

  const purchase = card.querySelector('.tabbed-products__purchase');
  if (purchase) purchase.innerHTML = actionsHtml(product, atcLabel, uid);

  return card;
}

/** @param {HTMLElement} section */
function collectionHandle(section) {
  const tab = section.querySelector('[data-collection-tab].is-active');
  const candidates = [tab?.getAttribute('data-collection-url'), section.querySelector('[data-active-view-all]')?.getAttribute('href')];
  for (const href of candidates) {
    const match = String(href || '').match(/\/collections\/([^/?#]+)/);
    if (match && match[1] !== 'all') return match[1];
    if (match && match[1] === 'all') return 'all';
  }
  return null;
}

const ARROW = (dir) =>
  `<svg viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="${
    dir < 0 ? 'M12.5 4.5 7 10l5.5 5.5' : 'M7.5 4.5 13 10l-5.5 5.5'
  }" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

/** @param {HTMLElement} section @param {number} index */
function setupRow(section, index) {
  if (section.dataset.rhReady === '1') return;
  section.dataset.rhReady = '1';

  const panel = section.querySelector('.tabbed-products__panel.is-active') || section.querySelector('.tabbed-products__panel');
  const track = panel?.querySelector('[data-product-track]');
  const template = track?.querySelector('.tabbed-products__card');
  if (!(track instanceof HTMLElement) || !(template instanceof HTMLElement)) return;

  /* ---- header actions: View all + arrows ---- */
  const top = section.querySelector('.tabbed-products__top');
  const viewAll = section.querySelector('.tabbed-products__view-all');
  const actions = document.createElement('div');
  actions.className = 'rh-actions';
  const prev = document.createElement('button');
  prev.type = 'button';
  prev.className = 'rh-arrow';
  prev.setAttribute('aria-label', 'Scroll products left');
  prev.innerHTML = ARROW(-1);
  const next = document.createElement('button');
  next.type = 'button';
  next.className = 'rh-arrow';
  next.setAttribute('aria-label', 'Scroll products right');
  next.innerHTML = ARROW(1);
  if (viewAll) actions.appendChild(viewAll);
  actions.append(prev, next);
  top?.appendChild(actions);

  const stepSize = () => Math.max(track.clientWidth * 0.85, 240);
  prev.addEventListener('click', () => track.scrollBy({ left: -stepSize(), behavior: 'smooth' }));
  next.addEventListener('click', () => track.scrollBy({ left: stepSize(), behavior: 'smooth' }));

  const updateArrows = () => {
    const max = track.scrollWidth - track.clientWidth - 2;
    prev.disabled = track.scrollLeft <= 2;
    next.disabled = track.scrollLeft >= max && state.done;
  };

  /* ---- infinite loading ---- */
  const handle = collectionHandle(section);
  const atcLabel =
    template.querySelector('[data-collection-card-atc-text]')?.textContent?.trim() || 'Add to cart';
  const state = {
    page: 1,
    done: !handle,
    loading: false,
    seen: new Set([...track.querySelectorAll('[data-handle]')].map((el) => el.getAttribute('data-handle'))),
  };

  const cardWidth = () => template.getBoundingClientRect().width || 260;
  const nearEnd = () => track.scrollLeft + track.clientWidth >= track.scrollWidth - cardWidth() * LOAD_AHEAD_CARDS;

  async function loadMore() {
    if (state.loading || state.done) return;
    state.loading = true;
    const skeleton = document.createElement('div');
    skeleton.className = 'rh-skeleton';
    skeleton.setAttribute('aria-hidden', 'true');
    track.appendChild(skeleton);

    try {
      const root = window.Shopify?.routes?.root || '/';
      const res = await fetch(`${root}collections/${handle}/products.json?limit=${PAGE_SIZE}&page=${state.page}`, {
        headers: { Accept: 'application/json' },
      });
      if (!res.ok) throw new Error(String(res.status));
      const data = await res.json();
      const products = Array.isArray(data?.products) ? data.products : [];
      state.page += 1;
      if (products.length < PAGE_SIZE) state.done = true;

      const fragment = document.createDocumentFragment();
      for (const product of products) {
        if (!product?.handle || state.seen.has(product.handle)) continue;
        if (String(product.product_type || '').toLowerCase() === GIFT_TYPE) continue;
        if (!(product.variants || []).some((v) => v.available)) continue;
        state.seen.add(product.handle);
        fragment.appendChild(buildCard(template, product, atcLabel, `${index}-${state.page}`));
      }
      skeleton.remove();
      track.appendChild(fragment);
    } catch (error) {
      skeleton.remove();
      state.done = true; // stop quietly; the row still shows what it had
    } finally {
      state.loading = false;
      updateArrows();
      // Keep filling while the row still doesn't overflow (wide screens, short pages)
      if (!state.done && nearEnd()) requestAnimationFrame(loadMore);
    }
  }

  let ticking = false;
  track.addEventListener(
    'scroll',
    () => {
      if (ticking) return;
      ticking = true;
      requestAnimationFrame(() => {
        ticking = false;
        updateArrows();
        if (nearEnd()) loadMore();
      });
    },
    { passive: true }
  );

  // Start fetching once the row is close to the viewport (saves requests for rows never seen).
  if ('IntersectionObserver' in window) {
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          io.disconnect();
          loadMore();
        }
      },
      { rootMargin: '400px 0px' }
    );
    io.observe(section);
  } else {
    loadMore();
  }

  updateArrows();
}

function init() {
  document.querySelectorAll('.shopify-section[id*="__collection_"] [data-tabbed-products]').forEach((section, i) => {
    if (section instanceof HTMLElement) setupRow(section, i);
  });
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
else init();
document.addEventListener('shopify:section:load', init);
