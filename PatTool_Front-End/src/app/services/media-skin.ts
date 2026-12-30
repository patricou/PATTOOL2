/** Cabinet style shared by the home page, TV, radio and Deezer. */

export const MEDIA_SKIN_FEATURE = 'media.skin';

const LEGACY_MEDIA_SKIN_FEATURES = new Set(['tv.skin', 'radio.skin', 'deezer.skin']);

export interface MediaSkinParameterRow {
  paramKey: string;
  featureKey?: string;
  paramValue?: string;
  valueType?: string;
  description?: string;
  dateModification?: string;
  ownerKey?: string;
}

/** One account row for the shared skin. Older per-page rows are folded into it. */
export function collapseMediaSkinParameters<T extends MediaSkinParameterRow>(rows: T[]): T[] {
  const legacy: T[] = [];
  const rest: T[] = [];
  for (const row of rows || []) {
    const feature = (row.featureKey || '').trim().toLowerCase();
    if (LEGACY_MEDIA_SKIN_FEATURES.has(feature)) {
      legacy.push(row);
    } else {
      rest.push(row);
    }
  }
  if (!legacy.length) {
    return rest;
  }
  const newest = legacy.reduce((best, row) => {
    const bestTime = Date.parse(best.dateModification || '') || 0;
    const rowTime = Date.parse(row.dateModification || '') || 0;
    return rowTime >= bestTime ? row : best;
  });
  const mediaIndex = rest.findIndex((row) => (row.featureKey || '').trim().toLowerCase() === MEDIA_SKIN_FEATURE);
  const stored = mediaIndex >= 0 && !!(rest[mediaIndex].paramValue || '').trim();
  if (stored) {
    return rest;
  }
  const merged = {
    ...newest,
    featureKey: MEDIA_SKIN_FEATURE,
    paramKey: (newest.paramKey || MEDIA_SKIN_FEATURE).replace(/^(tv|radio|deezer)\.skin/, MEDIA_SKIN_FEATURE),
    description: 'Cabinet style (skin) shared by TV, radio and Deezer, per user.'
  } as T;
  if (mediaIndex >= 0) {
    rest[mediaIndex] = { ...rest[mediaIndex], ...merged, ownerKey: rest[mediaIndex].ownerKey || newest.ownerKey };
  } else {
    rest.push(merged);
  }
  return rest;
}

export const MEDIA_SKIN_IDS = [
  'classic',
  'artdeco',
  'synthwave',
  'spaceage',
  'military',
  'steampunk',
  'aurora',
  'aurorose',
  'aurazur',
  'auraube',
  'noir',
  'bamboo',
  'porcelain',
  'carbon',
  'candy',
  'espace',
  'jazz',
  'sakura',
  'dune',
  'lagoon',
  'ember',
  'atelier',
  'glacier',
  'encre',
  'chaux',
  'abysse',
  'kanizsa',
  'cafewall',
  'penrose',
  'scintille',
  'barber',
  'ebbinghaus',
  'zollner',
  'necker',
  'ouchi',
  'ehrenstein',
  'safran',
  'matcha',
  'grenat',
  'citron',
  'patine',
  'lavande',
  'corail',
  'iris',
  'miel',
  'pistache',
  'standard',
  'standard2'
] as const;

export type MediaSkinId = (typeof MEDIA_SKIN_IDS)[number];

export const MEDIA_SKIN_STORAGE_KEY = 'pattool.media.skin';

/** Set when this browser tab chooses a skin. Survives navigation, not a new tab. */
export const MEDIA_SKIN_SESSION_KEY = 'pattool.media.skin.session';

const PAGE_SKIN_KEYS = ['pattool.tv.skin', 'pattool.radio.skin', 'pattool.deezer.skin'] as const;

export function isMediaSkin(value: string | null | undefined): value is MediaSkinId {
  return !!value && (MEDIA_SKIN_IDS as readonly string[]).includes(value);
}

/**
 * Shared key first. When it is missing, {@code preferKey} wins over the other page keys
 * so an older per-page choice still shows until the account value arrives.
 */
export function readMediaSkin(preferKey?: string): MediaSkinId | null {
  try {
    const shared = localStorage.getItem(MEDIA_SKIN_STORAGE_KEY);
    if (isMediaSkin(shared)) {
      return shared;
    }
    const keys = preferKey
      ? [preferKey, ...PAGE_SKIN_KEYS.filter((key) => key !== preferKey)]
      : [...PAGE_SKIN_KEYS];
    for (const key of keys) {
      const raw = localStorage.getItem(key);
      if (isMediaSkin(raw)) {
        return raw;
      }
    }
  } catch {
    /* private mode */
  }
  return null;
}

export function readMediaSkinSessionChoice(): MediaSkinId | null {
  try {
    const raw = sessionStorage.getItem(MEDIA_SKIN_SESSION_KEY);
    return isMediaSkin(raw) ? raw : null;
  } catch {
    return null;
  }
}

/**
 * Writes the same skin for every media page and refreshes the radio float.
 * {@code rememberChoice} marks a pick made in this tab so the next page keeps it
 * even if the account still returns the previous skin.
 */
export function writeMediaSkin(skin: string, rememberChoice = true): void {
  if (!isMediaSkin(skin)) {
    return;
  }
  try {
    localStorage.setItem(MEDIA_SKIN_STORAGE_KEY, skin);
    for (const key of PAGE_SKIN_KEYS) {
      localStorage.setItem(key, skin);
    }
  } catch {
    /* private mode / quota */
  }
  if (rememberChoice) {
    try {
      sessionStorage.setItem(MEDIA_SKIN_SESSION_KEY, skin);
    } catch {
      /* private mode / quota */
    }
  }
  try {
    window.dispatchEvent(new CustomEvent('patradiolook'));
  } catch {
    /* ignore */
  }
}

/**
 * After the account value arrives: a skin chosen in this tab stays in force.
 * Otherwise the account value wins, then the local copy.
 */
export function mediaSkinAfterAccountLoad(remote: string | null | undefined): {
  skin: MediaSkinId | null;
  keepLocal: boolean;
} {
  const local = readMediaSkin();
  const chosen = readMediaSkinSessionChoice();
  if (chosen) {
    return { skin: chosen, keepLocal: !isMediaSkin(remote) || remote !== chosen };
  }
  if (isMediaSkin(remote)) {
    return { skin: remote, keepLocal: false };
  }
  return { skin: local, keepLocal: !!local };
}
