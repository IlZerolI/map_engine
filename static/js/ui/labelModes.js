/**
 * Label visibility policy — the pure part of the label system.
 *
 * Kept separate from Cesium so the rules (how many names, where a name may sit,
 * which modes pin a name) can be tested without a scene. `mapFeatures.js` owns
 * the rendering; this module only answers "may this label be shown".
 */

/** Modes in the order the control lists them. */
export const LABEL_MODES = Object.freeze(['auto', 'expanded', 'onDemand', 'selected']);

export const LABEL_MODE_META = Object.freeze({
  auto: {
    label: 'Automatic',
    short: 'Auto',
    hint: 'As many names as fit without overlaps',
  },
  expanded: {
    label: 'Expanded',
    short: 'More',
    hint: 'More names, still no unreadable overlaps',
  },
  onDemand: {
    label: 'On demand',
    short: 'Hover',
    hint: 'Names on hover and selection, a few if space allows',
  },
  selected: {
    label: 'Selected only',
    short: 'One',
    hint: 'Only the place you selected or inspected',
  },
});

const STORAGE_KEY = 'map-engine:label-mode';

/** Coerce anything (stored string, URL value, typo) into a known mode. */
export function normalizeLabelMode(value) {
  return LABEL_MODES.includes(value) ? value : 'auto';
}

export function readLabelMode(storage = globalThis.localStorage) {
  try {
    return normalizeLabelMode(storage?.getItem?.(STORAGE_KEY));
  } catch {
    return 'auto';
  }
}

export function writeLabelMode(storage = globalThis.localStorage, mode) {
  try {
    storage?.setItem?.(STORAGE_KEY, normalizeLabelMode(mode));
  } catch {
    /* private mode / storage disabled: the mode still applies for this session */
  }
}

export const LABEL_STORAGE_KEY = STORAGE_KEY;

/**
 * Placement rules for a mode.
 *
 * `unpinnedBudget` is how many ordinary labels may be placed; pinned names
 * (selected, hovered) do not consume it. `candidates` are the vertical offsets,
 * in pixels, that the declutter may try before giving up on a name.
 */
export function labelPolicy(mode, { pinned = 0 } = {}) {
  const safePinned = Math.max(0, Number(pinned) || 0);
  switch (normalizeLabelMode(mode)) {
    case 'expanded':
      return { budget: 64, unpinnedBudget: 48, pinnedBudget: safePinned, candidates: [-23, 23, -46, 46, -69, 69, -92, 92] };
    case 'onDemand':
      return { budget: 4 + safePinned, unpinnedBudget: 4, pinnedBudget: safePinned, candidates: [-23, 23] };
    case 'selected':
      return { budget: safePinned, unpinnedBudget: 0, pinnedBudget: safePinned, candidates: [-23] };
    case 'auto':
    default:
      return { budget: 24, unpinnedBudget: 24, pinnedBudget: safePinned, candidates: [-23, 23, -46, 46] };
  }
}

/** Does a label belong to an always-visible (pinned) entity in this mode? */
export function isPinnedLabel(mode, { pinned = false, hovered = false } = {}) {
  if (normalizeLabelMode(mode) === 'selected') return Boolean(pinned || hovered);
  return Boolean(pinned || hovered);
}

/** Whether ordinary (unpinned) labels are allowed at all in this mode. */
export function allowsUnpinnedLabels(mode) {
  return labelPolicy(mode).unpinnedBudget > 0;
}
