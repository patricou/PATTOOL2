/** Document Picture-in-Picture for Radio — World Receiver face in an always-on-top window. */

import { activeScreenKeepAliveOwner, clipScreenText, setScreenKeepAlive } from '../services/media-screen-keepalive';

export interface RadioDocPipLabels {
  fullscreen: string;
  fullscreenExit: string;
  close: string;
}

export interface RadioDocPipHandle {
  window: Window;
  close: () => void;
  /** Drop listeners without closing the window or moving the cabinet. */
  park: () => void;
}

interface DocumentPictureInPictureApi {
  window: Window | null;
  requestWindow(options?: { width?: number; height?: number }): Promise<Window>;
}

let activeDocPip: RadioDocPipHandle | null = null;
let mediaHome: { parent: Node; next: ChildNode | null; media: HTMLMediaElement } | null = null;
let faceHome: {
  parent: Node;
  next: ChildNode | null;
  face: HTMLElement;
  placeholder: HTMLElement;
} | null = null;

export function supportsRadioPictureInPicture(): boolean {
  return typeof window !== 'undefined';
}

function radioOutsideSize(face: HTMLElement | null | undefined): { width: number; height: number } {
  const rect = face?.getBoundingClientRect();
  const maxW = Math.max(420, (window.screen?.availWidth || 1280) - 48);
  const maxH = Math.max(520, (window.screen?.availHeight || 900) - 80);
  return {
    width: Math.round(Math.max(420, Math.min(maxW, rect?.width || 560))),
    height: Math.round(Math.max(520, Math.min(maxH, rect?.height || 680)))
  };
}

/** Separate window the user can drag off the tab. Must run inside the click. */
function openOutsideRadioWindow(width: number, height: number): Window | null {
  const win = window.open(
    '',
    'pattool-radio-outside',
    `popup=yes,width=${width},height=${height},left=72,top=48`
  );
  return win && !win.closed ? win : null;
}

export function supportsRadioDocumentPip(): boolean {
  return typeof window !== 'undefined' && 'documentPictureInPicture' in window;
}

export function isRadioDocPipOpen(): boolean {
  return !!(activeDocPip?.window && !activeDocPip.window.closed);
}

export function getRadioDocPipWindow(): Window | null {
  return isRadioDocPipOpen() ? activeDocPip!.window : null;
}

export function closeRadioDocPip(): void {
  const handle = activeDocPip;
  if (!handle) {
    // Still restore homes if a partial open left them set.
    restoreFaceHome();
    restoreMediaHome();
    return;
  }
  handle.close();
}

/** Browser Document PiP window, even after the in-app session was parked. */
export function getBrowserDocPipWindow(): Window | null {
  const win = getDocumentPipApi()?.window || null;
  return win && !win.closed ? win : null;
}

/**
 * Put the cabinet back on the page and keep the Picture-in-Picture window open.
 * A second requestWindow() after navigation loses the click, so the floating
 * player refills this same window.
 */
export function parkRadioDocPipWindow(): Window | null {
  const handle = activeDocPip;
  const win =
    (handle?.window && !handle.window.closed ? handle.window : null) || getBrowserDocPipWindow();
  if (handle) {
    handle.park();
  }
  restoreFaceHome();
  restoreMediaHome();
  activeDocPip = null;
  if (!win || win.closed) {
    return null;
  }
  try {
    win.document.body.replaceChildren();
  } catch {
    /* ignore */
  }
  return win;
}

/** Image URLs on an HTTPS page. Chrome upgrades leftover http artwork and logs mixed content.
 *  Localhost stays on http: the dev API has no TLS, so https://localhost:8000 fails. */
export function secureAssetUrl(url: string | null | undefined): string {
  const value = (url || '').trim();
  if (!value || value === 'null' || value === 'undefined') {
    return '';
  }
  if (value.startsWith('http://') && !isLocalHttp(value)) {
    return `https://${value.slice('http://'.length)}`;
  }
  return value;
}

function isLocalHttp(url: string): boolean {
  try {
    const host = new URL(url).hostname;
    return host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
  } catch {
    return false;
  }
}

export function applyRadioMediaSession(meta: {
  title: string;
  artist?: string | null;
  album?: string | null;
  artworkUrl?: string | null;
}): void {
  if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) {
    return;
  }
  try {
    const artworkUrl = secureAssetUrl(meta.artworkUrl);
    const artwork = artworkUrl
      ? [{ src: artworkUrl, sizes: '512x512', type: artworkMime(artworkUrl) }]
      : [];
    navigator.mediaSession.metadata = new MediaMetadata({
      title: meta.title || 'Radio',
      artist: meta.artist || '',
      album: meta.album || '',
      artwork
    });
    navigator.mediaSession.playbackState = 'playing';
  } catch {
    /* ignore */
  }
}

/** `(3/4)` or `(Orange 3/4)`, kept at the start so a cut-off car line still shows it. */
const RECEPTION_BODY = String.raw`\((?:[^()]{1,32} )?[0-4]\/4\)`;
const RECEPTION_SUFFIX = new RegExp(String.raw`\s*${RECEPTION_BODY}\s*$`);
const RECEPTION_PREFIX = new RegExp(String.raw`^\s*${RECEPTION_BODY}\s*`);
const RECEPTION_MARK = /^(?:[^()]{1,32} )?[0-4]\/4$/;

function phoneReceptionMark(): string | null {
  if (typeof window === 'undefined') {
    return null;
  }
  const bridge = (window as Window & { PatRadioNative?: { receptionMark?: () => string } }).PatRadioNative;
  if (!bridge || typeof bridge.receptionMark !== 'function') {
    return null;
  }
  try {
    const mark = String(bridge.receptionMark() ?? '').trim();
    return RECEPTION_MARK.test(mark) ? mark : null;
  } catch {
    return null;
  }
}

/** Puts `(Orange 3/4)` before the station. A previous mark, before or after the name, is replaced. */
function withPhoneReception(value: string, mark: string | null = phoneReceptionMark()): string {
  const stripped = (value || '').replace(RECEPTION_SUFFIX, '').replace(RECEPTION_PREFIX, '');
  if (!mark) {
    return stripped;
  }
  const base = stripped.replace(/^\s+|\s+$/g, '');
  const prefix = `(${mark}) `;
  const room = 512 - prefix.length;
  const cut = base.length > room ? base.slice(0, Math.max(0, room)).replace(/\s+$/, '') : base;
  return cut ? `${prefix}${cut}` : prefix.trim();
}

let receptionListenerInstalled = false;

function installRadioReceptionListener(): void {
  if (receptionListenerInstalled || typeof window === 'undefined') {
    return;
  }
  receptionListenerInstalled = true;
  window.addEventListener('patradioreception', (event) => {
    if (activeScreenKeepAliveOwner() !== 'radio') {
      return;
    }
    const raw = String((event as CustomEvent).detail ?? '').trim();
    patchRadioReception(RECEPTION_MARK.test(raw) ? raw : null);
  });
}

function patchRadioReception(mark: string | null): void {
  if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) {
    return;
  }
  const current = navigator.mediaSession.metadata;
  if (!current) {
    return;
  }
  const album = current.album || '';
  const title = current.title || '';
  const nextAlbum = album.trim() ? withPhoneReception(album, mark) : album;
  const nextTitle = album.trim() ? title : withPhoneReception(title, mark);
  if (nextAlbum === album && nextTitle === title) {
    return;
  }
  const artwork: MediaImage[] = [];
  const images = current.artwork;
  if (images) {
    for (let i = 0; i < images.length; i++) {
      const image = images[i];
      if (image?.src) {
        artwork.push({ src: image.src, sizes: image.sizes || '', type: image.type || '' });
      }
    }
  }
  try {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: nextTitle || 'Radio',
      artist: current.artist || '',
      album: nextAlbum,
      artwork
    });
  } catch {
    /* ignore */
  }
}

/**
 * Song, artist and station, each in its own Bluetooth field.
 * Title is the song, artist is the performer, album is the radio station.
 * The station field starts with the network name and bars, for example `(Orange 3/4)`,
 * so a car radio that cuts the end of the line still shows the reception.
 * A blank or repeated spaces at the end stay a single space.
 */
export function publishRadioTrack(
  media: HTMLMediaElement | null | undefined,
  meta: {
    station?: string | null;
    title?: string | null;
    artist?: string | null;
    album?: string | null;
    artworkUrl?: string | null;
  }
): void {
  const station = clipRadioText(meta.station) || 'Radio';
  const song = clipRadioText(meta.title);
  const artist = clipRadioText(meta.artist);
  const title = song || station;
  const shownArtist = distinctRadioLabel(artist, station, title);
  const album = distinctRadioLabel(station, title);
  const receptionOnTitle = !album.trim();
  if (media) {
    media.title = title;
    media.setAttribute('data-pat-media-title', title);
    media.setAttribute('data-pat-media-artist', shownArtist);
    media.setAttribute('data-pat-media-album', album);
    media.setAttribute('data-pat-media-station', station);
    const artworkUrl = secureAssetUrl(meta.artworkUrl);
    if (artworkUrl) {
      media.setAttribute('data-pat-media-artwork', artworkUrl);
    } else {
      media.removeAttribute('data-pat-media-artwork');
    }
  }
  applyRadioMediaSession({
    title: receptionOnTitle ? withPhoneReception(title) : title,
    artist: shownArtist,
    album: receptionOnTitle ? album : withPhoneReception(album),
    artworkUrl: secureAssetUrl(meta.artworkUrl)
  });
  setScreenKeepAlive('radio', true, title, { artist: shownArtist, album, station });
  installRadioReceptionListener();
  bindRadioSkipHandlers();
}

export interface RadioTuneStation {
  id?: string;
  streamUrl?: string;
}

/** Next or previous station for a Bluetooth skip button. Favorites win when the current one is saved. */
export function adjacentRadioStation(
  direction: 'next' | 'previous',
  current: RadioTuneStation | null,
  favorites: RadioTuneStation[],
  catalog: RadioTuneStation[]
): RadioTuneStation | null {
  const favs = playableStations(favorites);
  const browsed = playableStations(catalog);
  const onFavorite = !!current && favs.some((station) => sameTuneStation(station, current));
  const pool =
    onFavorite && favs.length > 1 ? favs : browsed.length > 1 ? browsed : favs.length > 1 ? favs : browsed.length ? browsed : favs;
  if (!pool.length) {
    return null;
  }
  const index = pool.findIndex((station) => sameTuneStation(station, current));
  if (index < 0) {
    return direction === 'next' ? pool[0] : pool[pool.length - 1];
  }
  if (pool.length < 2) {
    return null;
  }
  const step = direction === 'next' ? 1 : -1;
  return pool[(index + step + pool.length) % pool.length];
}

let lastRadioTuneAt = 0;

/** One skip, even if the headset and the native session both report it. */
export function claimRadioTune(): boolean {
  const now = Date.now();
  if (now - lastRadioTuneAt < 600) {
    return false;
  }
  lastRadioTuneAt = now;
  return true;
}

function playableStations(list: RadioTuneStation[]): RadioTuneStation[] {
  const out: RadioTuneStation[] = [];
  const seen = new Set<string>();
  for (const station of list || []) {
    const url = (station?.streamUrl || '').trim();
    if (!url) {
      continue;
    }
    const key = (station.id || '').trim() || url;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    out.push(station);
  }
  return out;
}

function sameTuneStation(a: RadioTuneStation | null | undefined, b: RadioTuneStation | null | undefined): boolean {
  if (!a || !b) {
    return false;
  }
  const aId = (a.id || '').trim();
  const bId = (b.id || '').trim();
  if (aId && bId && aId === bId) {
    return true;
  }
  const aUrl = (a.streamUrl || '').trim();
  return !!aUrl && aUrl === (b.streamUrl || '').trim();
}

function bindRadioSkipHandlers(): void {
  if (typeof navigator === 'undefined' || !('mediaSession' in navigator) || typeof window === 'undefined') {
    return;
  }
  const send = (action: 'next' | 'previous') => {
    window.dispatchEvent(new CustomEvent('patradiotransport', { detail: action }));
  };
  try {
    navigator.mediaSession.setActionHandler('nexttrack', () => send('next'));
    navigator.mediaSession.setActionHandler('previoustrack', () => send('previous'));
  } catch {
    /* unsupported */
  }
}

function clipRadioText(value: string | null | undefined): string {
  return clipScreenText(value);
}

/** Hides a label that repeats the station or the song already shown on another line. */
function distinctRadioLabel(value: string, ...others: string[]): string {
  const text = value.replace(/\s+$/, '');
  if (!text) {
    return '';
  }
  const low = text.toLowerCase();
  if (others.some((other) => other.replace(/\s+$/, '').toLowerCase() === low)) {
    return '';
  }
  return value;
}

function artworkMime(url: string): string {
  const value = (url || '').toLowerCase();
  if (value.includes('.png')) {
    return 'image/png';
  }
  if (value.includes('.webp')) {
    return 'image/webp';
  }
  return 'image/jpeg';
}

function getDocumentPipApi(): DocumentPictureInPictureApi | null {
  return (
    (window as Window & { documentPictureInPicture?: DocumentPictureInPictureApi })
      .documentPictureInPicture || null
  );
}

function restoreMediaHome(): void {
  if (!mediaHome) {
    return;
  }
  const { parent, next, media } = mediaHome;
  try {
    if (next && next.parentNode === parent) {
      parent.insertBefore(media, next);
    } else {
      parent.appendChild(media);
    }
  } catch {
    /* ignore */
  }
  media.classList.remove('radio-doc-pip-media');
  mediaHome = null;
}

function restoreFaceHome(): void {
  if (!faceHome) {
    return;
  }
  const { parent, next, face, placeholder } = faceHome;
  try {
    face.classList.remove('radio-player-panel--in-pip');
    if (placeholder.parentNode) {
      placeholder.parentNode.replaceChild(face, placeholder);
    } else if (next && next.parentNode === parent) {
      parent.insertBefore(face, next);
    } else {
      parent.appendChild(face);
    }
  } catch {
    try {
      parent.appendChild(face);
    } catch {
      /* ignore */
    }
  }
  faceHome = null;
}

function copyStylesToPip(doc: Document): void {
  Array.from(document.querySelectorAll('style, link[rel="stylesheet"]')).forEach((node) => {
    try {
      doc.head.appendChild(node.cloneNode(true));
    } catch {
      /* ignore */
    }
  });
}

/**
 * Opens a Document PiP window with the World Receiver cabinet inside
 * (same idea as TV PiP showing the video).
 * @param options.replaceIfOpen When true, refresh an already-open Doc PiP with a new face
 *   instead of toggling it closed (used when handing off across routes).
 */
export async function enterRadioPictureInPicture(
  video: HTMLMediaElement,
  meta: {
    title: string;
    /** Current song. The window title stays the station name in `title`. */
    trackTitle?: string | null;
    artist?: string | null;
    album?: string | null;
    artworkUrl?: string | null;
    countryLabel?: string | null;
    /** Full radio cabinet panel (`.radio-player-panel`) — moved into the PiP window. */
    faceEl?: HTMLElement | null;
    labels: RadioDocPipLabels;
    onClose?: () => void;
  },
  options?: { replaceIfOpen?: boolean }
): Promise<void> {
  publishRadioTrack(video, {
    station: meta.title,
    title: meta.trackTitle,
    artist: meta.artist,
    album: meta.album,
    artworkUrl: meta.artworkUrl
  });

  const dpi = getDocumentPipApi();
  if (!dpi) {
    // This browser has no Document Picture-in-Picture (radio is audio, not video).
    // A popup opened in this click can still sit outside the tab, with the same cabinet.
    if (isRadioDocPipOpen() && !options?.replaceIfOpen) {
      closeRadioDocPip();
      return;
    }
    const parked = options?.replaceIfOpen && isRadioDocPipOpen() ? parkRadioDocPipWindow() : null;
    const size = radioOutsideSize(meta.faceEl);
    const outside = parked || openOutsideRadioWindow(size.width, size.height);
    if (!outside) {
      throw new Error('unsupported');
    }
    await openDocumentPip(video, meta, null, outside);
    void video.play().catch(() => undefined);
    return;
  }
  if (dpi) {
    // requestWindow must run in this click. Awaiting play() first consumes it.
    if (dpi.window && !dpi.window.closed) {
      if (options?.replaceIfOpen) {
        const existing = activeDocPip ? parkRadioDocPipWindow() : dpi.window;
        await openDocumentPip(video, meta, dpi, existing);
        void video.play().catch(() => undefined);
        return;
      }
      // Toggle off via shared teardown (restores face/media + one onClose).
      closeRadioDocPip();
      return;
    }
    try {
      await openDocumentPip(video, meta, dpi, null);
    } catch (err) {
      const size = radioOutsideSize(meta.faceEl);
      const outside = openOutsideRadioWindow(size.width, size.height);
      if (!outside) {
        throw err;
      }
      await openDocumentPip(video, meta, null, outside);
    }
    void video.play().catch(() => undefined);
    return;
  }

  // Fallback: classic video PiP (no custom radio face). Audio keeps playing without it.
  await video.play().catch(() => undefined);
  if (!(video instanceof HTMLVideoElement)) {
    throw new Error('unsupported');
  }
  if (!(document as Document & { pictureInPictureEnabled?: boolean }).pictureInPictureEnabled) {
    throw new Error('unsupported');
  }
  if (document.pictureInPictureElement) {
    await document.exitPictureInPicture();
    stopRadioPipCarrier();
    return;
  }
  await video.requestPictureInPicture();
}

async function openDocumentPip(
  video: HTMLMediaElement,
  meta: {
    title: string;
    artworkUrl?: string | null;
    countryLabel?: string | null;
    faceEl?: HTMLElement | null;
    labels: RadioDocPipLabels;
    onClose?: () => void;
  },
  dpi: DocumentPictureInPictureApi | null,
  existing: Window | null
): Promise<void> {
  const face = meta.faceEl || null;
  let pipWindow = existing && !existing.closed ? existing : null;
  if (!pipWindow) {
    if (!dpi) {
      throw new Error('unsupported');
    }
    const size = radioOutsideSize(face);
    // First await: still inside the click that opened Picture-in-Picture.
    pipWindow = await dpi.requestWindow(size);
  } else if (face && face.getRootNode() === pipWindow.document) {
    face.remove();
  }
  const doc = pipWindow.document;
  if (existing && !existing.closed) {
    try {
      doc.body.replaceChildren();
      doc.head.querySelectorAll('style, link[rel="stylesheet"]').forEach((node) => node.remove());
    } catch {
      /* ignore */
    }
  }
  doc.title = `${meta.title || 'Radio'} — PatTool`;

  const style = doc.createElement('style');
  style.textContent = `
    html, body {
      margin: 0; padding: 0; width: 100%; height: 100%;
      overflow: hidden; background: #0b1a18; color: #f3e6c8;
    }
    .radio-doc-pip-shell {
      position: relative; width: 100%; height: 100%;
      display: flex; align-items: stretch; justify-content: center;
      background:
        radial-gradient(ellipse at 50% 0%, rgba(47, 111, 106, 0.55), transparent 55%),
        #0b1a18;
      overflow: hidden;
    }
    .radio-doc-pip-bar {
      position: absolute; top: 0.4rem; right: 0.4rem; left: 0.4rem;
      display: flex; justify-content: flex-end; gap: 0.35rem; z-index: 40;
      pointer-events: none;
    }
    .radio-doc-pip-bar > * { pointer-events: auto; }
    .radio-doc-pip-btn {
      width: 2.35rem; height: 2.35rem; border: 0; border-radius: 0.45rem;
      background: rgba(0,0,0,0.62); color: #fff; cursor: pointer;
      display: inline-flex; align-items: center; justify-content: center;
      font-size: 1rem; box-shadow: 0 2px 8px rgba(0,0,0,0.35);
      border: 1px solid rgba(255,255,255,0.22);
    }
    .radio-doc-pip-btn:hover { background: rgba(0,0,0,0.82); }
    .radio-doc-pip-btn--fs {
      background: rgba(13,110,253,0.88);
      border-color: rgba(110,168,254,0.55);
    }
    /* Keep the skin (dome, wood, sunburst). Only give the cabinet a real height
       so the cover or the dial still fills the screen. */
    .radio-player-panel--in-pip {
      width: 100% !important;
      max-width: none !important;
      height: 100dvh !important;
      max-height: 100dvh !important;
      min-height: 0 !important;
      margin: 0 !important;
      box-sizing: border-box;
      display: flex !important;
      flex-direction: column !important;
    }
    .radio-player-panel--in-pip .radio-player-frame {
      flex: 1 1 auto !important;
      min-height: 0 !important;
      display: flex !important;
      flex-direction: column !important;
    }
    .radio-player-panel--in-pip .radio-face {
      flex: 1 1 auto !important;
      min-height: 0 !important;
      height: auto !important;
      max-height: none !important;
      aspect-ratio: auto !important;
    }
    .radio-player-panel--in-pip .radio-now-actions {
      opacity: 1 !important;
      max-height: 8rem !important;
      overflow: visible !important;
      pointer-events: auto !important;
    }
    .radio-player-panel--in-pip .radio-presets {
      display: grid !important;
      flex: 0 0 auto !important;
    }
    .radio-doc-pip-media {
      position: absolute !important;
      width: 1px !important; height: 1px !important;
      opacity: 0 !important; pointer-events: none !important;
    }
    /* Fallback miniature World Receiver when the live panel cannot be moved */
    .radio-doc-pip-face {
      position: relative; width: 100%; height: 100%;
      display: flex; flex-direction: column; align-items: stretch;
      padding: 0.85rem 0.9rem 0.75rem; box-sizing: border-box;
      background:
        radial-gradient(ellipse at 20% 0%, rgba(255, 220, 160, 0.16), transparent 45%),
        linear-gradient(145deg, rgba(255,255,255,0.12) 0%, transparent 38%),
        repeating-linear-gradient(125deg, rgba(255,255,255,0.03) 0 2px, transparent 2px 7px),
        linear-gradient(160deg, #2f6f6a 0%, #1d4a47 48%, #123330 100%);
      color: #f3e6c8;
      font-family: Georgia, 'Times New Roman', serif;
    }
    .radio-doc-pip-brand {
      text-align: center; letter-spacing: 0.18em; text-transform: uppercase;
      margin-bottom: 0.55rem;
    }
    .radio-doc-pip-brand strong {
      display: block; font-size: 0.95rem; color: #e8c878;
      text-shadow: 0 1px 0 rgba(0,0,0,0.45);
    }
    .radio-doc-pip-brand span {
      display: block; font-size: 0.62rem; letter-spacing: 0.28em;
      color: rgba(243,230,200,0.78); margin-top: 0.15rem;
      font-family: system-ui, sans-serif;
    }
    .radio-doc-pip-screen {
      flex: 1 1 auto; min-height: 0;
      border-radius: 0.85rem;
      border: 2px solid rgba(10, 31, 29, 0.85);
      background: linear-gradient(180deg, #243039 0%, #141c22 30%, #0c1116 100%);
      box-shadow: inset 0 0 0 1px rgba(243,230,200,0.12), 0 8px 20px rgba(0,0,0,0.35);
      display: flex; flex-direction: column; align-items: center; justify-content: center;
      gap: 0.55rem; padding: 0.75rem; position: relative; overflow: hidden;
    }
    .radio-doc-pip-dial {
      width: 88%; height: 2.1rem; border-radius: 0.35rem;
      background: linear-gradient(180deg, #1a2228, #0e1318);
      border: 1px solid rgba(212,168,75,0.35);
      position: relative; overflow: hidden;
    }
    .radio-doc-pip-dial::after {
      content: ''; position: absolute; top: 0; bottom: 0; left: 68%; width: 2px;
      background: #ffb347; box-shadow: 0 0 8px #ffb347;
    }
    .radio-doc-pip-onair {
      display: inline-flex; align-items: center; gap: 0.35rem;
      padding: 0.2rem 0.65rem; border-radius: 999px;
      background: #b42318; color: #fff; font-size: 0.68rem; font-weight: 700;
      letter-spacing: 0.08em; font-family: system-ui, sans-serif;
    }
    .radio-doc-pip-onair i {
      width: 0.45rem; height: 0.45rem; border-radius: 50%; background: #fff;
      display: inline-block; box-shadow: 0 0 6px #fff;
    }
    .radio-doc-pip-logo {
      width: min(38%, 108px); height: auto; border-radius: 0.65rem;
      background: rgba(255,255,255,0.05); box-shadow: 0 6px 18px rgba(0,0,0,0.35);
    }
    .radio-doc-pip-title {
      max-width: 92%; text-align: center; font-size: 1.05rem; font-weight: 650;
      text-shadow: 0 2px 8px rgba(0,0,0,0.55);
    }
    .radio-doc-pip-meta {
      font-size: 0.72rem; color: rgba(232,200,120,0.9);
      letter-spacing: 0.04em; font-family: system-ui, sans-serif;
    }
    body:fullscreen .radio-doc-pip-bar,
    body:-webkit-full-screen .radio-doc-pip-bar { opacity: 0.35; }
    body:fullscreen:hover .radio-doc-pip-bar,
    body:-webkit-full-screen:hover .radio-doc-pip-bar { opacity: 1; }
  `;
  copyStylesToPip(doc);
  doc.head.appendChild(style);

  const shell = doc.createElement('div');
  shell.className = 'radio-doc-pip-shell';

  const bar = doc.createElement('div');
  bar.className = 'radio-doc-pip-bar';

  const fsBtn = doc.createElement('button');
  fsBtn.type = 'button';
  fsBtn.className = 'radio-doc-pip-btn radio-doc-pip-btn--fs';
  fsBtn.title = meta.labels.fullscreen;
  fsBtn.setAttribute('aria-label', meta.labels.fullscreen);
  fsBtn.innerHTML = '<i class="fa fa-arrows-alt" aria-hidden="true"></i>';
  fsBtn.addEventListener('click', async (ev) => {
    ev.stopPropagation();
    try {
      if (doc.fullscreenElement) {
        await doc.exitFullscreen();
      } else {
        await doc.documentElement.requestFullscreen();
      }
    } catch {
      /* blocked */
    }
  });
  const onFullscreenChange = () => {
    const on = !!doc.fullscreenElement;
    fsBtn.innerHTML = on
      ? '<i class="fa fa-compress" aria-hidden="true"></i>'
      : '<i class="fa fa-arrows-alt" aria-hidden="true"></i>';
    fsBtn.title = on ? meta.labels.fullscreenExit : meta.labels.fullscreen;
    fsBtn.setAttribute('aria-label', fsBtn.title);
  };
  doc.addEventListener('fullscreenchange', onFullscreenChange);

  const closeBtn = doc.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'radio-doc-pip-btn';
  closeBtn.title = meta.labels.close;
  closeBtn.setAttribute('aria-label', meta.labels.close);
  closeBtn.innerHTML = '<i class="fa fa-times" aria-hidden="true"></i>';
  closeBtn.addEventListener('click', () => pipWindow.close());

  bar.appendChild(fsBtn);
  bar.appendChild(closeBtn);
  shell.appendChild(bar);

  if (face) {
    if (face.parentNode && face.ownerDocument === document) {
      const placeholder = document.createElement('div');
      placeholder.className = 'radio-pip-page-slot';
      placeholder.setAttribute('aria-hidden', 'true');
      placeholder.style.cssText =
        'min-height: 12rem; border-radius: 1.25rem; background: rgba(18,51,48,0.35); border: 1px dashed rgba(212,168,75,0.35); display:flex; align-items:center; justify-content:center; color: rgba(243,230,200,0.7); font-size: 0.85rem;';
      placeholder.textContent = 'PiP';
      faceHome = {
        parent: face.parentNode,
        next: face.nextSibling,
        face,
        placeholder
      };
      face.parentNode.replaceChild(placeholder, face);
    }
    face.classList.add('radio-player-panel--in-pip');
    shell.appendChild(face);
    // Media stays inside the moved face — keep a home bookmark only if it was detached.
    if (!face.contains(video) && video.parentNode) {
      mediaHome = {
        parent: video.parentNode,
        next: video.nextSibling,
        media: video
      };
      video.classList.add('radio-doc-pip-media');
      shell.appendChild(video);
    }
  } else {
    const faceFallback = buildFallbackFace(doc, meta);
    shell.appendChild(faceFallback);
    mediaHome = {
      parent: video.parentNode as Node,
      next: video.nextSibling,
      media: video
    };
    video.classList.add('radio-doc-pip-media');
    shell.appendChild(video);
  }

  doc.body.appendChild(shell);
  video.play().catch(() => undefined);

  let tornDown = false;
  const detachListeners = () => {
    try {
      pipWindow.removeEventListener('pagehide', teardown);
    } catch {
      /* ignore */
    }
    try {
      doc.removeEventListener('fullscreenchange', onFullscreenChange);
    } catch {
      /* ignore */
    }
  };
  const teardown = () => {
    if (tornDown) {
      return;
    }
    tornDown = true;
    detachListeners();
    restoreFaceHome();
    restoreMediaHome();
    activeDocPip = null;
    const onClose = meta.onClose;
    meta.onClose = undefined;
    try {
      onClose?.();
    } catch {
      /* ignore */
    }
  };

  pipWindow.addEventListener('pagehide', teardown);

  activeDocPip = {
    window: pipWindow,
    close: () => {
      try {
        if (!pipWindow.closed) {
          pipWindow.close();
        }
      } catch {
        /* ignore */
      }
      // pagehide usually already ran; guard makes a second call a no-op.
      teardown();
    },
    park: () => {
      if (tornDown) {
        return;
      }
      tornDown = true;
      detachListeners();
      activeDocPip = null;
    }
  };
}

function buildFallbackFace(
  doc: Document,
  meta: {
    title: string;
    artworkUrl?: string | null;
    countryLabel?: string | null;
  }
): HTMLElement {
  const root = doc.createElement('div');
  root.className = 'radio-doc-pip-face';

  const brand = doc.createElement('div');
  brand.className = 'radio-doc-pip-brand';
  brand.innerHTML = '<strong>PatTool</strong><span>World Receiver</span>';
  root.appendChild(brand);

  const screen = doc.createElement('div');
  screen.className = 'radio-doc-pip-screen';

  const dial = doc.createElement('div');
  dial.className = 'radio-doc-pip-dial';
  dial.innerHTML =
    '<span style="position:absolute;left:6%;bottom:2px;font-size:0.55rem;opacity:.7;font-family:system-ui">88</span>' +
    '<span style="position:absolute;left:50%;bottom:2px;transform:translateX(-50%);font-size:0.55rem;opacity:.7;font-family:system-ui">100</span>' +
    '<span style="position:absolute;right:6%;bottom:2px;font-size:0.55rem;opacity:.7;font-family:system-ui">108</span>';
  screen.appendChild(dial);

  const onAir = doc.createElement('div');
  onAir.className = 'radio-doc-pip-onair';
  onAir.innerHTML = '<i aria-hidden="true"></i> ON AIR';
  screen.appendChild(onAir);

  const artworkUrl = secureAssetUrl(meta.artworkUrl);
  if (artworkUrl) {
    const img = doc.createElement('img');
    img.className = 'radio-doc-pip-logo';
    img.alt = meta.title || 'Radio';
    img.src = artworkUrl;
    img.addEventListener('error', () => img.remove());
    screen.appendChild(img);
  }

  const title = doc.createElement('div');
  title.className = 'radio-doc-pip-title';
  title.textContent = meta.title || 'Radio';
  screen.appendChild(title);

  if (meta.countryLabel) {
    const metaLine = doc.createElement('div');
    metaLine.className = 'radio-doc-pip-meta';
    metaLine.textContent = meta.countryLabel;
    screen.appendChild(metaLine);
  }

  root.appendChild(screen);
  return root;
}

export function stopRadioPipCarrier(): void {
  closeRadioDocPip();
  const el = document.getElementById('pattool-radio-pip-carrier') as HTMLVideoElement | null;
  if (!el) {
    return;
  }
  try {
    el.pause();
  } catch {
    /* ignore */
  }
  try {
    el.removeAttribute('src');
  } catch {
    /* ignore */
  }
  try {
    el.srcObject = null;
  } catch {
    /* ignore */
  }
  try {
    el.load();
  } catch {
    /* ignore */
  }
  try {
    el.remove();
  } catch {
    /* ignore */
  }
}
