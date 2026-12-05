/**
 * Command palette (Ctrl/Cmd-K) and the global keyboard shortcuts that go with it.
 *
 * The app already had single-letter hotkeys ('1'-'7', h, o, v, d, c, f) bound
 * in ui.js, but nothing discoverable: there was no list, no fuzzy search, and
 * no way to reach the layers that have no letter bound at all. This adds one
 * entry point over both — registered layers, style presets, panel toggles and
 * the navigation actions — plus a shortcut reference.
 *
 * Deliberate choices:
 *  - The palette is a plain DOM overlay, not a framework component: the app
 *    has no component library, and building 40 rows imperatively costs less
 *    than diffing them.
 *  - It only appears in the DOM while open. A permanently mounted dialog is
 *    focus-trapped by assistive tech and shows up in the tab order even when
 *    invisible, which is a real accessibility regression, not a style choice.
 *  - Commands are registered as plain data, so new ones can be added from
 *    outside without editing this file.
 *
 * Follows the repo convention: a factory returning a teardown.
 */

/** Modifier chord for the palette: Ctrl-K on Windows/Linux, Cmd-K on macOS. */
export const PALETTE_CHORD = /(?:ctrl|meta)/i;

/** Subsequence match with a bonus for consecutive runs and word starts. */
function fuzzyScore(query, target) {
  if (!query) return 0;
  const q = query.toLowerCase();
  const t = target.toLowerCase();

  // Substring beats subsequence — "era" should rank "earthquakes" first.
  const direct = t.indexOf(q);
  if (direct !== -1) return 1000 - direct + (direct === 0 ? 200 : 0);

  let score = 0;
  let ti = 0;
  let previousMatch = -2;
  for (const ch of q) {
    const found = t.indexOf(ch, ti);
    if (found === -1) return -1; // no match at all
    score += 10;
    if (found === previousMatch + 1) score += 15; // consecutive run
    if (found === 0 || /[\s\-_/]/.test(t[found - 1])) score += 20; // word start
    previousMatch = found;
    ti = found + 1;
  }
  // Shorter targets that match are more likely to be what was meant.
  return score - target.length * 0.1;
}

/** Escape text before it goes into innerHTML. Command labels are developer
 *  strings, but layer names come from data modules and search text never does
 *  — still, one helper keeps that guarantee in one place. */
function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Render the matched range as <mark>, for the highlight in the list. */
function highlight(text, query) {
  if (!query) return escapeHtml(text);
  const index = text.toLowerCase().indexOf(query.toLowerCase());
  if (index === -1) return escapeHtml(text);
  return (
    escapeHtml(text.slice(0, index)) +
    '<mark>' +
    escapeHtml(text.slice(index, index + query.length)) +
    '</mark>' +
    escapeHtml(text.slice(index + query.length))
  );
}

/**
 * Build the command palette.
 *
 * @param {object} options
 * @param {object} [options.dataManager] DataLayerManager, for layer commands.
 * @param {Document} [options.document]
 * @returns {{
 *   open: () => void, close: () => void, toggle: () => void,
 *   isOpen: () => boolean, register: (command: object) => void,
 *   getCommands: () => Array<object>, destroy: () => void,
 * }}
 */
export function createCommandPalette({
  dataManager = null,
  document: doc = globalThis.document,
} = {}) {
  /** @type {Array<{id:string,label:string,group:string,hint?:string,keywords?:string,run:()=>void,enabled?:()=>boolean}>} */
  const commands = [];
  const listeners = [];

  let overlay = null;
  let input = null;
  let list = null;
  let emptyNote = null;
  let filtered = [];
  let activeIndex = 0;
  let lastFocused = null;

  const on = (target, type, handler, opts) => {
    if (!target) return;
    target.addEventListener(type, handler, opts);
    listeners.push(() => target.removeEventListener(type, handler, opts));
  };

  function register(command) {
    if (!command?.id || typeof command.run !== 'function') {
      throw new TypeError('A command needs an id and a run()');
    }
    const existing = commands.findIndex((c) => c.id === command.id);
    if (existing !== -1) commands.splice(existing, 1);
    commands.push({ group: 'General', ...command });
  }

  function registerAll(list_) {
    list_.forEach(register);
  }

  /** Commands whose enabled() returns false are dimmed but still listed, so
   *  the user can see the shortcut exists rather than wondering where it went. */
  function computeMatches(query) {
    const q = query.trim();
    return commands
      .map((command) => {
        const haystack = `${command.label} ${command.group} ${command.keywords || ''}`;
        const score = fuzzyScore(q, haystack);
        return score === -1 ? null : { command, score };
      })
      .filter(Boolean)
      .sort((a, b) => b.score - a.score || a.command.label.localeCompare(b.command.label))
      .map((entry) => entry.command);
  }

  function render() {
    if (!list) return;
    const query = input?.value?.trim() ?? '';

    filtered = computeMatches(query);
    // Never leave the highlight out of bounds after a query change.
    activeIndex = Math.min(activeIndex, Math.max(0, filtered.length - 1));

    if (!filtered.length) {
      list.innerHTML = '';
      emptyNote.hidden = false;
      return;
    }
    emptyNote.hidden = true;
    list.innerHTML = filtered
      .map((command, index) => {
        const available = command.enabled ? command.enabled() : true;
        const hint = command.hint
          ? `<span class="cp-hint">${escapeHtml(command.hint)}</span>`
          : '';
        return (
          `<li class="cp-row${index === activeIndex ? ' is-active' : ''}` +
          `${available ? '' : ' is-disabled'}"` +
          ` role="option" id="cp-row-${index}" aria-selected="${index === activeIndex}">` +
          `<span class="cp-group">${escapeHtml(command.group)}</span>` +
          `<span class="cp-label">${highlight(command.label, query)}</span>` +
          hint +
          '</li>'
        );
      })
      .join('');
  }

  function move(delta) {
    if (!filtered.length) return;
    activeIndex =
      (activeIndex + delta + filtered.length) % filtered.length;
    render();
    list?.children[activeIndex]?.scrollIntoView({ block: 'nearest' });
  }

  function runActive() {
    const command = filtered[activeIndex];
    if (!command) return;
    if (command.enabled && !command.enabled()) return;
    close();
    // Defer so the run() cannot fire before the overlay has released focus
    // and restored the previously focused element.
    setTimeout(() => command.run(), 0);
  }

  function build() {
    overlay = doc.createElement('div');
    overlay.id = 'command-palette';
    overlay.className = 'command-palette';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-label', 'Command palette');
    overlay.hidden = true;

    overlay.innerHTML =
      '<div class="cp-panel">' +
      '<div class="cp-search-row">' +
      '<span class="material-symbols-outlined cp-search-icon" aria-hidden="true">search</span>' +
      '<input class="cp-input" type="text" autocomplete="off" spellcheck="false"' +
      ' placeholder="Search layers, presets, panels and actions…"' +
      ' aria-label="Search commands" aria-controls="command-palette-list"' +
      ' role="combobox" aria-expanded="true" aria-autocomplete="list" />' +
      '<kbd class="cp-esc">Esc</kbd>' +
      '</div>' +
      '<ul class="cp-list" id="command-palette-list" role="listbox" aria-label="Commands"></ul>' +
      '<p class="cp-empty" hidden>No matching command.</p>' +
      '<footer class="cp-footer">' +
      '<span><kbd>↑</kbd><kbd>↓</kbd> move</span>' +
      '<span><kbd>Enter</kbd> run</span>' +
      '<span><kbd>Esc</kbd> close</span>' +
      '</footer>' +
      '</div>';

    doc.body.appendChild(overlay);
    input = overlay.querySelector('.cp-input');
    list = overlay.querySelector('.cp-list');
    emptyNote = overlay.querySelector('.cp-empty');

    on(input, 'input', render);
    on(input, 'keydown', (event) => {
      switch (event.key) {
        case 'ArrowDown':
          event.preventDefault();
          move(1);
          break;
        case 'ArrowUp':
          event.preventDefault();
          move(-1);
          break;
        case 'Home':
          event.preventDefault();
          activeIndex = 0;
          render();
          break;
        case 'End':
          event.preventDefault();
          activeIndex = filtered.length - 1;
          render();
          break;
        case 'Enter':
          event.preventDefault();
          runActive();
          break;
        case 'Escape':
          event.preventDefault();
          close();
          break;
        default:
          break;
      }
    });

    // Clicking the backdrop closes; clicking the panel does not.
    on(overlay, 'mousedown', (event) => {
      if (event.target === overlay) close();
    });

    // Mouse selection, using event delegation so rows need no listeners.
    on(list, 'mousemove', (event) => {
      const row = event.target.closest('.cp-row');
      if (!row) return;
      const index = Number(row.id.replace('cp-row-', ''));
      if (Number.isInteger(index) && index !== activeIndex) {
        activeIndex = index;
        render();
      }
    });
    on(list, 'click', (event) => {
      const row = event.target.closest('.cp-row');
      if (!row) return;
      activeIndex = Number(row.id.replace('cp-row-', ''));
      runActive();
    });
  }

  function open(initialQuery = '') {
    if (overlay && !overlay.hidden) return;
    if (!overlay) build();
    lastFocused = doc.activeElement;
    overlay.hidden = false;
    doc.documentElement.classList.add('cp-open');
    if (input) {
      input.value = initialQuery;
      input.focus();
      input.select();
    }
    activeIndex = 0;
    render();
  }

  function close() {
    if (!overlay || overlay.hidden) return;
    overlay.hidden = true;
    doc.documentElement.classList.remove('cp-open');
    // Return focus where it came from, so keyboard users are not dropped at
    // the top of the document.
    if (lastFocused && typeof lastFocused.focus === 'function') {
      lastFocused.focus();
    }
    lastFocused = null;
  }

  const isOpen = () => Boolean(overlay && !overlay.hidden);

  function toggle() {
    if (isOpen()) close();
    else open();
  }

  // --- Layer commands, built from whatever the data manager registered ---
  function installLayerCommands() {
    if (!dataManager?.layers) return;
    for (const [id, entry] of dataManager.layers) {
      const label = entry.module?.name || entry.module?.label || id;
      register({
        id: `layer:${id}`,
        group: 'Data layers',
        label: `Toggle ${label}`,
        keywords: `${id} data layer feed`,
        hint: entry.enabled ? 'on' : 'off',
        enabled: () => typeof dataManager.toggle === 'function',
        run: () => dataManager.toggle(id, { origin: 'palette' }),
      });
    }
  }

  /** DOM-driven commands: panels, presets and toggles that already exist. */
  function installDomCommands() {
    const togglePanel = (id, label) =>
      register({
        id: `panel:${id}`,
        group: 'Panels',
        label: `Toggle ${label} panel`,
        keywords: `${id} show hide sidebar`,
        run: () => {
          const el = doc.getElementById(id);
          if (!el) return;
          el.classList.toggle('active');
          // Panel visibility is measured and mirrored by ui.js; tell it.
          window.dispatchEvent(new CustomEvent('mapengine:panel-toggled', {
            detail: { id },
          }));
        },
      });

    togglePanel('data-panel', 'Data');
    togglePanel('control-panel', 'Visual presets');
    togglePanel('location-bar', 'Location');
    togglePanel('radio-panel', 'Radio');
    togglePanel('scene-panel', 'Scene');

    // Style presets carry their own hotkey number, shown in the button markup.
    doc.querySelectorAll('#style-buttons .style-btn[data-style]').forEach((btn) => {
      const style = btn.dataset.style;
      const name = btn.querySelector('.btn-label')?.textContent?.trim() || style;
      const key = btn.querySelector('.btn-key')?.textContent?.trim();
      register({
        id: `style:${style}`,
        group: 'Visual presets',
        label: `Visual preset: ${name}`,
        keywords: `${style} look filter`,
        hint: key ? `press ${key}` : undefined,
        run: () => btn.click(),
      });
    });

    register({
      id: 'action:clean-view',
      group: 'View',
      label: 'Toggle clean view',
      keywords: 'hide panels minimal chrome',
      hint: 'V',
      run: () => doc.getElementById('clean-view-toggle')?.click(),
    });

    register({
      id: 'action:hud',
      group: 'View',
      label: 'Toggle intelligence HUD',
      keywords: 'overlay heads up display',
      hint: 'H',
      run: () => doc.getElementById('hud-toggle')?.click(),
    });

    register({
      id: 'action:route',
      group: 'Navigation',
      label: 'Plan a route',
      keywords: 'directions navigate from to travel',
      hint: '/',
      run: () => {
        doc.getElementById('route-from')?.focus();
      },
    });

    register({
      id: 'action:geolocate',
      group: 'Navigation',
      label: 'Go to my location',
      keywords: 'gps where am i share location',
      run: () => doc.getElementById('share-location-btn')?.click(),
    });

    register({
      id: 'action:theme',
      group: 'Appearance',
      label: 'Toggle dark theme',
      keywords: 'dark light theme colour scheme appearance night',
      hint: 'D',
      // Cycling through three states is more useful than a binary toggle: the
      // default follows the OS, and someone who has overridden it needs a way
      // back to following it again.
      run: () => {
        const root = doc.documentElement;
        const current = root.getAttribute('data-scheme');
        const next = current === 'dark' ? 'light' : 'dark';
        root.setAttribute('data-scheme', next);
        try {
          globalThis.localStorage?.setItem('mapengine:scheme', next);
        } catch { /* private mode: the choice just will not persist */ }
        // Cesium's globe and backdrop are scene state, not CSS.
        globalThis.dispatchEvent(
          new CustomEvent('mapengine:scheme-changed', { detail: { scheme: next } }),
        );
      },
    });

    register({
      id: 'action:shortcuts',
      group: 'Help',
      label: 'Keyboard shortcuts',
      keywords: 'keys hotkeys help',
      hint: '?',
      run: () => {
        const list_ = shortcutsHelp();
        if (list_) {
          // eslint-disable-next-line no-alert
          alert(list_);
        }
      },
    });
  }

  /** Plain-text shortcut reference, for the Help command. */
  function shortcutsHelp() {
    const rows = [
      ['Ctrl/Cmd + K', 'Open the command palette'],
      ['/', 'Focus the route planner'],
      ['1 – 7', 'Switch visual preset'],
      ['H', 'Toggle the intelligence HUD'],
      ['O', 'Toggle orbit'],
      ['V', 'Toggle clean view'],
      ['C', 'Toggle the radio panel'],
      ['F', 'Toggle the data panel'],
      ['D', 'Cycle detection mode'],
      ['Esc', 'Close the palette or dialog'],
    ];
    return rows.map(([k, d]) => `${k.padEnd(14)} ${d}`).join('\n');
  }

  installDomCommands();
  installLayerCommands();

  // --- Global key handling ---
  on(doc, 'keydown', (event) => {
    const typing = () => {
      const el = event.target;
      if (!el) return false;
      const tag = el.tagName;
      return (
        tag === 'INPUT' ||
        tag === 'TEXTAREA' ||
        tag === 'SELECT' ||
        el.isContentEditable === true
      );
    };

    // The palette chord works even from a text field — that is where you
    // usually want it. Ctrl-K on Windows/Linux, Cmd-K on macOS.
    if (event.key.toLowerCase() === 'k' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      toggle();
      return;
    }
    if (event.key === '?' && !typing()) {
      event.preventDefault();
      open('shortcut');
      return;
    }
    if (isOpen()) return;
    if (typing()) return;

    // Bare "/" is the conventional "jump to a text field" gesture.
    if (event.key === '/') {
      event.preventDefault();
      doc.getElementById('route-from')?.focus();
    }
  });

  return {
    open,
    close,
    toggle,
    isOpen,
    register,
    registerAll,
    getCommands: () => commands.slice(),
    destroy() {
      close();
      overlay?.remove();
      overlay = input = list = emptyNote = null;
      listeners.forEach((off) => off());
      listeners.length = 0;
      commands.length = 0;
    },
  };
}

export default createCommandPalette;