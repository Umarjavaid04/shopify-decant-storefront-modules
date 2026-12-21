/**
 * Homepage product rows: endless loading + desktop arrows.
 *
 * Each "collection" row whose "View all" link points at a collection keeps fetching the
 * next page of that collection (sections/royale-card-feed.liquid via the Section Rendering
 * API) as the shopper nears the end of the row, until the collection runs out. Cards
 * already in the row are skipped, so hand-picked rows simply continue with the rest of
 * their collection. Add to Cart on new cards works through the delegated
 * collection-card-actions.js handler.
 */
const FEED_SECTION = 'royale-card-feed';
const PREFETCH_SCREENS = 1.5;

function themeParam() {
  const theme = window.Shopify?.theme;
  return theme && theme.role && theme.role !== 'main' ? `&preview_theme_id=${theme.id}` : '';
}

/** @param {HTMLElement} section */
function collectionPath(section) {
  const link = section.querySelector('[data-active-view-all]');
  const href = link?.getAttribute('href') || '';
  try {
    const url = new URL(href, window.location.origin);
    // Only real collection links (optionally locale-prefixed); search links etc. are skipped.
    return /^(?:\/[a-z]{2}(?:-[a-z]{2})?)?\/collections\/[^/]+$/i.test(url.pathname) ? url.pathname : null;
  } catch {
    return null;
  }
}

/** @param {HTMLElement} section */
function setupRow(section) {
  const track = section.querySelector('.tabbed-products__panel.is-active [data-product-track], [data-product-track]');
  if (!(track instanceof HTMLElement)) return;

  addArrows(section, track);

  const path = collectionPath(section);
  if (!path) return;

  const seen = new Set([...track.querySelectorAll('[data-product-card]')].map((card) => card.getAttribute('data-handle')));
  let page = 0;
  let done = false;
  let loading = false;

  async function loadNext() {
    if (done || loading) return;
    loading = true;
    try {
      let added = 0;
      // Keep going until something new is added (hand-picked rows overlap page 1).
      while (!done && added === 0) {
        page += 1;
        const res = await fetch(`${path}?section_id=${FEED_SECTION}&page=${page}${themeParam()}`, {
          headers: { Accept: 'text/html' },
        });
        if (!res.ok) {
          done = true;
          break;
        }
        const doc = new DOMParser().parseFromString(await res.text(), 'text/html');
        const meta = doc.querySelector('[data-royale-feed-meta]');
        const pages = Number(meta?.getAttribute('data-pages') || 0);
        const fragment = document.createDocumentFragment();
        doc.querySelectorAll('[data-product-card]').forEach((card) => {
          const handle = card.getAttribute('data-handle');
          if (!handle || seen.has(handle)) return;
          seen.add(handle);
          card.classList.add('royale-feed-card--new');
          fragment.appendChild(document.importNode(card, true));
          added += 1;
        });
        track.appendChild(fragment);
        if (!pages || page >= pages) done = true;
      }
    } catch {
      done = true;
    } finally {
      loading = false;
      section.classList.toggle('royale-row--exhausted', done);
      updateArrows(section, track);
    }
    if (!done && nearEnd()) loadNext();
  }

  function nearEnd() {
    return track.scrollLeft + track.clientWidth * (1 + PREFETCH_SCREENS) >= track.scrollWidth;
  }

  track.addEventListener(
    'scroll',
    () => {
      if (nearEnd()) loadNext();
    },
    { passive: true }
  );

  // Only top up early when the row is already short of a screen's worth of cards
  // (well before it scrolls into view), so nothing visibly pops in.
  if ('IntersectionObserver' in window) {
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          io.disconnect();
          if (nearEnd()) loadNext();
        }
      },
      { rootMargin: '900px 0px' }
    );
    io.observe(section);
  } else if (nearEnd()) {
    loadNext();
  }
}

/**
 * Desktop: previous/next buttons next to "View all" for every row.
 * @param {HTMLElement} section
 * @param {HTMLElement} track
 */
function addArrows(section, track) {
  const top = section.querySelector('.tabbed-products__top');
  if (!top || top.querySelector('.royale-row-nav')) return;
  const nav = document.createElement('div');
  nav.className = 'royale-row-nav';
  nav.innerHTML =
    '<button type="button" class="royale-row-nav__btn" data-dir="-1" aria-label="Previous products"><svg viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="M12.5 4.5 7 10l5.5 5.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg></button>' +
    '<button type="button" class="royale-row-nav__btn" data-dir="1" aria-label="Next products"><svg viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="M7.5 4.5 13 10l-5.5 5.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg></button>';
  nav.addEventListener('click', (event) => {
    const btn = event.target instanceof Element ? event.target.closest('.royale-row-nav__btn') : null;
    if (!btn) return;
    const dir = Number(btn.getAttribute('data-dir')) || 1;
    track.scrollBy({ left: dir * track.clientWidth * 0.85, behavior: 'smooth' });
  });
  top.appendChild(nav);
  track.addEventListener('scroll', () => updateArrows(section, track), { passive: true });
  updateArrows(section, track);
}

/**
 * @param {HTMLElement} section
 * @param {HTMLElement} track
 */
function updateArrows(section, track) {
  const prev = section.querySelector('.royale-row-nav__btn[data-dir="-1"]');
  const next = section.querySelector('.royale-row-nav__btn[data-dir="1"]');
  if (prev instanceof HTMLButtonElement) prev.disabled = track.scrollLeft <= 4;
  if (next instanceof HTMLButtonElement) {
    next.disabled =
      section.classList.contains('royale-row--exhausted') &&
      track.scrollLeft + track.clientWidth >= track.scrollWidth - 4;
  }
}

function start() {
  document.querySelectorAll('.shopify-section[id*="__collection_"] [data-tabbed-products]').forEach((section) => {
    if (section instanceof HTMLElement && !section.dataset.royaleRowFeed) {
      section.dataset.royaleRowFeed = '1';
      setupRow(section);
    }
  });
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
else start();
