/**
 * Location search controller — the dropdown behind #search-input.
 *
 * Owns: debouncing, request cancellation, loading/empty/error states, recent
 * searches, keyboard navigation, highlighted matches and DOM rendering.
 * Does not own: the network call (injected), the map (injected `onSelect`).
 *
 * The controller renders into elements that already exist in index.html, so it
 * adds no markup to the page shell.
 */

import { highlightMatches, escapeHtml, rankSearchResults } from './searchRanking.js';
import { addRecentSearch, getRecentSearches, clearRecentSearches } from './searchHistory.js';

/** Small category system for suggestions: glyph + colour + label. */
export const SEARCH_CATEGORIES = {
  country: { label: 'Country', color: '#7c9cff', glyph: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18"/><path d="M12 3c2.5 2.4 3.9 5.6 3.9 9s-1.4 6.6-3.9 9c-2.5-2.4-3.9-5.6-3.9-9S9.5 5.4 12 3z"/>' },
  region: { label: 'Region', color: '#8ab4f8', glyph: '<path d="M9 4l6 2 6-2v14l-6 2-6-2-6 2V6z"/><path d="M9 4v14"/><path d="M15 6v14"/>' },
  city: { label: 'City', color: '#ff8a3d', glyph: '<path d="M4 21h16"/><path d="M6 21V7h6v14"/><path d="M12 21V11h6v10"/><path d="M9 10v1M9 14v1"/>' },
  suburb: { label: 'Neighbourhood', color: '#f6a26b', glyph: '<path d="M3 21h18"/><path d="M6 21v-6h5v6"/><path d="M13 21v-9h5v9"/>' },
  street: { label: 'Street', color: '#9aa3b2', glyph: '<path d="M6 21L9 3"/><path d="M18 21L15 3"/><path d="M12 6v3M12 12v3M12 18v3"/>' },
  address: { label: 'Address', color: '#c9d1d9', glyph: '<path d="M3 10l9-7 9 7v11H3z"/><path d="M10 21v-6h4v6"/>' },
  landmark: { label: 'Landmark', color: '#ffd166', glyph: '<path d="M3 21h18"/><path d="M6 17v-6M10 17v-6M14 17v-6M18 17v-6"/><path d="M3 10l9-6 9 6z"/>' },
  historical: { label: 'Historical', color: '#e0a458', glyph: '<path d="M6 21V4"/><path d="M6 4h9l-1.5 3L15 10H6z"/>' },
  restaurant: { label: 'Food & drink', color: '#ef6a5a', glyph: '<path d="M7 3v7a2 2 0 0 0 4 0V3"/><path d="M9 12v9"/><path d="M16 3c-1.5 1.2-2 3-2 5s.5 3 2 4v9"/>' },
  business: { label: 'Business', color: '#4ea1ff', glyph: '<rect x="3" y="8" width="18" height="12" rx="2"/><path d="M8 8V5h8v3"/><path d="M3 13h18"/>' },
  education: { label: 'Education', color: '#34a853', glyph: '<path d="M22 9.5L12 5 2 9.5 12 14z"/><path d="M6 11.5V16c0 1.9 2.7 3.4 6 3.4s6-1.5 6-3.4v-4.5"/>' },
  park: { label: 'Park', color: '#3fb950', glyph: '<path d="M12 20v-6"/><path d="M12 14a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9z"/><path d="M9 20h6"/>' },
  transport: { label: 'Transport', color: '#9b8cff', glyph: '<rect x="6" y="3.5" width="12" height="12.5" rx="2"/><path d="M6 9h12"/><path d="M9.5 21l1-3.5M14.5 21l-1-3.5"/>' },
  poi: { label: 'Place', color: '#ff8a3d', glyph: '<path d="M12 21s7-6.3 7-11a7 7 0 1 0-14 0c0 4.7 7 11 7 11z"/><circle cx="12" cy="10" r="2.5"/>' },
};

const DEBOUNCE_MS = 160;
const MIN_QUERY = 2;

const CONTROL_KEYS = new Set(['ArrowDown', 'ArrowUp', 'Enter', 'Escape', 'Tab']);

function categoryFor(kind) {
  return SEARCH_CATEGORIES[kind] || SEARCH_CATEGORIES.poi;
}

function iconMarkup(kind) {
  const cat = categoryFor(kind);
  return `<span class="suggestion-icon" style="--cat-color:${cat.color}">
    <svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${cat.glyph}</svg>
  </span>`;
}

function secondaryLine(result) {
  const parts = [result.city, result.state, result.country].filter(Boolean);
  const unique = parts.filter((p, i) => parts.indexOf(p) === i);
  return unique.join(' · ');
}

/**
 * @param {object} options
 * @param {HTMLInputElement} options.input
 * @param {HTMLElement} options.panel dropdown container (#search-suggestions)
 * @param {HTMLElement} options.list rows container (#suggestions-list)
 * @param {HTMLElement} [options.clearButton]
 * @param {(query: string, signal: AbortSignal) => Promise<object[]>} options.search
 * @param {(result: object) => void} options.onSelect
 */
export function createSearchController({ input, panel, list, clearButton, search, onSelect }) {
  let results = [];
  let activeIndex = -1;
  let rows = [];
  let debounceTimer = 0;
  let abortController = null;
  let requestSeq = 0;
  let mode = 'closed';
  let lastQuery = '';

  function setMode(next, { loading = false } = {}) {
    mode = next;
    panel.dataset.state = next;
    panel.classList.toggle('is-loading', loading);
  }

  function open() {
    panel.classList.remove('hidden');
    panel.classList.add('is-open');
    if (mode === 'closed') setMode('results');
  }

  function close() {
    panel.classList.add('hidden');
    panel.classList.remove('is-open');
    panel.classList.remove('is-loading');
    setMode('closed');
    activeIndex = -1;
    rows.forEach((row) => row.classList.remove('is-active'));
  }

  function isOpen() {
    return !panel.classList.contains('hidden');
  }

  function setActive(index) {
    activeIndex = Math.max(-1, Math.min(index, rows.length - 1));
    rows.forEach((row, i) => {
      const active = i === activeIndex;
      row.classList.toggle('is-active', active);
      row.setAttribute('aria-selected', active ? 'true' : 'false');
      if (active) row.scrollIntoView({ block: 'nearest' });
    });
    input.setAttribute('aria-activedescendant', activeIndex >= 0 ? `search-option-${activeIndex}` : '');
  }

  // `index` is the RESULT index (headers are not part of `rows`), so keyboard
  // position, aria ids and selection all share one numbering.
  function renderRow(result, index, { recent = false } = {}) {
    const row = document.createElement('div');
    row.className = 'suggestion-row';
    row.id = `search-option-${index}`;
    row.setAttribute('role', 'option');
    row.setAttribute('aria-selected', 'false');
    row.dataset.index = String(index);

    const title = result.shortName || result.name || result.label || '';
    const secondary = recent ? result.meta || '' : secondaryLine(result);
    const kind = result.kind || 'poi';
    const cat = categoryFor(kind);

    row.innerHTML = `
      ${iconMarkup(kind)}
      <span class="suggestion-text">
        <span class="suggestion-title">${highlightMatches(title, recent ? '' : lastQuery)}</span>
        ${secondary ? `<span class="suggestion-meta">${escapeHtml(secondary)}</span>` : ''}
      </span>
      <span class="suggestion-kind" style="--cat-color:${cat.color}">${recent ? 'Recent' : cat.label}</span>
    `;

    row.addEventListener('mouseenter', () => setActive(index));
    row.addEventListener('mousedown', (event) => {
      // mousedown, not click: keep focus in the input so blur does not close
      // the panel before the selection lands.
      event.preventDefault();
      choose(index);
    });
    // Touch devices fire touch events with their own timing; make selection
    // reliable there too instead of relying on the synthetic mouse events.
    row.addEventListener('touchstart', (event) => {
      event.preventDefault();
      setActive(index);
    }, { passive: false });
    row.addEventListener('touchend', (event) => {
      event.preventDefault();
      choose(index);
    }, { passive: false });

    list.appendChild(row);
    return row;
  }

  function renderRows(items, options = {}) {
    list.innerHTML = '';
    rows = [];
    results = items;
    items.forEach((result, index) => {
      rows.push(renderRow(result, index, options));
    });
    setActive(-1);
    open();
  }

  function renderHeader(text, { action, right } = {}) {
    const header = document.createElement('div');
    header.className = 'suggestion-header';
    header.innerHTML = `<span>${escapeHtml(text)}</span>`;
    if (right) {
      const meta = document.createElement('span');
      meta.className = 'suggestion-header-meta';
      meta.textContent = right;
      header.appendChild(meta);
    }
    if (action) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'suggestion-header-action';
      button.textContent = action.label;
      button.addEventListener('mousedown', (event) => {
        event.preventDefault();
        action.onClick();
      });
      header.appendChild(button);
    }
    list.appendChild(header);
    return header;
  }

  function renderState(kind, message, hint) {
    list.innerHTML = '';
    rows = [];
    results = [];
    activeIndex = -1;
    const state = document.createElement('div');
    state.className = `suggestion-state is-${kind}`;
    if (kind === 'loading') {
      state.innerHTML = `<span class="suggestion-spinner" aria-hidden="true"></span><span>${escapeHtml(message)}</span>`;
    } else {
      state.innerHTML = `<span class="suggestion-state-title">${escapeHtml(message)}</span>${
        hint ? `<span class="suggestion-state-hint">${escapeHtml(hint)}</span>` : ''
      }`;
    }
    list.appendChild(state);
    setMode(kind, { loading: kind === 'loading' });
    open();
  }

  function showRecents() {
    const recents = getRecentSearches();
    if (!recents.length) {
      close();
      return;
    }
    list.innerHTML = '';
    rows = [];
    results = [];
    renderHeader('Recent searches', {
      action: {
        label: 'Clear',
        onClick: () => {
          clearRecentSearches();
          close();
        },
      },
    });
    recents.forEach((entry, index) => {
      rows.push(renderRow(entry, index, { recent: true }));
    });
    results = recents;
    activeIndex = -1;
    setMode('recents');
    open();
  }

  function choose(index) {
    const result = results[index];
    if (!result) return;
    addRecentSearch({
      ...result,
      label: result.label || result.name || result.shortName,
      meta: result.meta || secondaryLine(result),
    });
    if (clearButton) clearButton.style.display = 'none';
    close();
    input.blur();
    onSelect(result);
  }

  async function runQuery(rawQuery) {
    const query = String(rawQuery || '').trim();
    lastQuery = query;
    if (query.length < MIN_QUERY) {
      close();
      return;
    }

    abortController?.abort();
    abortController = new AbortController();
    const seq = ++requestSeq;
    const started = performance.now();
    renderState('loading', 'Searching…');

    try {
      const payload = await search(query, abortController.signal);
      if (seq !== requestSeq) return;
      const ranked = rankSearchResults(payload, query, { limit: 8 });
      if (!ranked.length) {
        renderState('empty', `No places match “${query}”`, 'Try a city, street or landmark name.');
        return;
      }
      list.innerHTML = '';
      rows = [];
      renderHeader(`${ranked.length} result${ranked.length === 1 ? '' : 's'}`, {
        right: `${Math.round(performance.now() - started)} ms`,
      });
      ranked.forEach((result, index) => {
        rows.push(renderRow(result, index));
      });
      results = ranked;
      activeIndex = -1;
      setMode('results');
      open();
    } catch (error) {
      if (error?.name === 'AbortError' || seq !== requestSeq) return;
      renderState('error', 'Search unavailable', 'Check your connection and try again.');
    }
  }

  function schedule(delay = DEBOUNCE_MS) {
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => runQuery(input.value), delay);
  }

  const onInput = () => {
    const value = input.value.trim();
    if (clearButton) clearButton.style.display = value ? 'block' : 'none';
    if (!value) {
      abortController?.abort();
      showRecents();
      return;
    }
    if (value.length < MIN_QUERY) {
      close();
      return;
    }
    schedule();
  };

  const onKeyDown = (event) => {
    if (!CONTROL_KEYS.has(event.key)) return;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (!isOpen()) {
        if (input.value.trim()) runQuery(input.value);
        else showRecents();
        return;
      }
      setActive(activeIndex + 1);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActive(activeIndex - 1);
    } else if (event.key === 'Enter') {
      if (activeIndex >= 0) {
        event.preventDefault();
        choose(activeIndex);
      } else if (isOpen() && mode === 'empty') {
        event.preventDefault();
        schedule(0);
      }
    } else if (event.key === 'Escape') {
      if (isOpen()) {
        event.preventDefault();
        close();
      }
    } else if (event.key === 'Tab') {
      close();
    }
  };

  const onFocus = () => {
    if (!input.value.trim()) showRecents();
    else if (isOpen()) return;
  };

  const onBlur = () => {
    // Defer so a row's mousedown selection can run first.
    setTimeout(() => {
      if (!panel.contains(document.activeElement)) close();
    }, 120);
  };

  const onDocPointerDown = (event) => {
    if (panel.contains(event.target) || input === event.target) return;
    close();
  };

  input.addEventListener('input', onInput);
  input.addEventListener('keydown', onKeyDown);
  input.addEventListener('focus', onFocus);
  input.addEventListener('blur', onBlur);
  document.addEventListener('pointerdown', onDocPointerDown);

  return {
    /** Show provider results that are not a text search (e.g. nearby places). */
    showRecommended(items, title = 'Nearby places') {
      if (!items || !items.length) return close();
      const prepared = items.slice(0, 6).map((item) => ({ ...item, kind: item.kind || 'landmark' }));
      list.innerHTML = '';
      rows = [];
      results = [];
      renderHeader(title);
      prepared.forEach((item, index) => {
        rows.push(renderRow(item, index));
      });
      results = prepared;
      activeIndex = -1;
      setMode('recommended');
      open();
    },
    close,
    destroy() {
      clearTimeout(debounceTimer);
      abortController?.abort();
      input.removeEventListener('input', onInput);
      input.removeEventListener('keydown', onKeyDown);
      input.removeEventListener('focus', onFocus);
      input.removeEventListener('blur', onBlur);
      document.removeEventListener('pointerdown', onDocPointerDown);
    },
    get mode() {
      return mode;
    },
  };
}
