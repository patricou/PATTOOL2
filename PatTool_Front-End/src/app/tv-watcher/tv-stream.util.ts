import { TvChannel } from '../services/api.service';

/**
 * Map known FTA channels to backend virtual live URLs
 * (france.tv / TF1 / Canal / Radio France / M6 group mirrors).
 */
export function resolveTvStreamUrl(channel: TvChannel | null | undefined): string {
  // Share links use scheme~id (WhatsApp-safe); always restore scheme: before play/proxy.
  const existing = decodeShareStreamToken(channel?.streamUrl || '');
  const lower = existing.toLowerCase();
  if (lower.startsWith('francetv:') || lower.startsWith('tf1:')
      || lower.startsWith('canalgroup:') || lower.startsWith('radiofrance:')
      || lower.startsWith('m6group:') || lower.startsWith('rts:')
      || lower.startsWith('arte:')
      || lower.startsWith('ia:')) {
    return existing;
  }
  const id = (channel?.id || '').toLowerCase();
  const name = (channel?.name || '').toLowerCase();
  if (id.startsWith('france2.fr') || /^france\s*2\b/.test(name)) {
    return 'francetv:france-2';
  }
  if ((id.startsWith('france3.fr') && !id.includes('24'))
      || (/^france\s*3\b/.test(name) && !name.includes('24'))) {
    return 'francetv:france-3';
  }
  if (id.startsWith('france4.fr') || /^france\s*4\b/.test(name)) {
    return 'francetv:france-4';
  }
  if (id.startsWith('france5.fr') || /^france\s*5\b/.test(name)) {
    return 'francetv:france-5';
  }
  if (id.startsWith('franceinfo.fr') || id.includes('franceinfo')
      || /france\s*info\b/.test(name) || name.includes('franceinfo')) {
    return 'francetv:franceinfo';
  }
  if (id.startsWith('franceinter.fr') || id.includes('franceinter')
      || /france\s*inter\b/.test(name) || name.includes('franceinter')) {
    return 'radiofrance:franceinter';
  }
  if (id.startsWith('tf1.fr') || (/^tf1\b/.test(name) && !name.includes('series') && !name.includes('info'))) {
    return 'tf1:tf1';
  }
  if (id.startsWith('tmc.fr') || /^tmc\b/.test(name)) {
    return 'tf1:tmc';
  }
  if (id.startsWith('tfx.fr') || /^tfx\b/.test(name)) {
    return 'tf1:tfx';
  }
  if (id.startsWith('lci.fr') || /^lci\b/.test(name) || name.includes('tf1 info')) {
    return 'tf1:lci';
  }
  if (id.startsWith('cnews.fr') || /^c\s*news\b/.test(name) || name === 'cnews') {
    return 'canalgroup:cnews';
  }
  if (id.startsWith('cstar.fr') || /^c\s*star\b/.test(name) || name === 'cstar') {
    return 'canalgroup:cstar';
  }
  if (id.startsWith('lequipe.fr') || id.startsWith('l\'equipe') || id.includes('lequipe')
      || /l[''\u2019]?\s*equipe\b/.test(name) || name.includes('lequipe')) {
    return 'canalgroup:lequipe';
  }
  if (id.startsWith('publicsenat.fr') || id.includes('publicsenat')
      || (name.includes('public') && (name.includes('senat') || name.includes('sénat')))) {
    return 'canalgroup:publicsenat';
  }
  if (id.startsWith('sudradio.fr') || id.includes('sudradio') || name.includes('sud radio')) {
    return 'canalgroup:sudradio';
  }
  if (id.startsWith('funradio.fr') || id.includes('funradio') || name.includes('fun radio')) {
    return 'canalgroup:funradio';
  }
  if (id.startsWith('rtl2.fr') || name === 'rtl2' || /^rtl\s*2\b/.test(name)) {
    return 'canalgroup:rtl2';
  }
  if (id.startsWith('m6music.fr') || name.includes('m6 music')) {
    return existing;
  }
  if (id.startsWith('m6.fr') || (/^m6\b/.test(name) && !name.includes('music'))) {
    return 'm6group:m6';
  }
  if (id.startsWith('w9.fr') || /^w9\b/.test(name)) {
    return 'm6group:w9';
  }
  if (id.startsWith('6ter.fr') || /^6\s*ter\b/.test(name) || name === '6ter') {
    return 'm6group:6ter';
  }
  if (id.startsWith('gulli.fr') || /^gulli\b/.test(name)) {
    return 'm6group:gulli';
  }
  if (id.startsWith('rts1.ch') || /^rts\s*1\b/.test(name) || /^rts\s*un\b/.test(name)
      || /^tsr\s*1\b/.test(name) || name === 'rts1' || name === 'tsr1') {
    return 'rts:rts1';
  }
  if (id.startsWith('rts2.ch') || /^rts\s*2\b/.test(name) || /^rts\s*deux\b/.test(name)
      || /^tsr\s*2\b/.test(name) || name === 'rts2') {
    return 'rts:rts2';
  }
  if (id.startsWith('rtsinfo.ch') || /rts\s*info\b/.test(name) || name.includes('rtsinfo')) {
    return 'rts:rtsinfo';
  }
  // ARTE live: prefer official Akamai via arte:LIVE (IPTV mirrors reconnect constantly).
  if (id.startsWith('arte.fr') || /^arte(\b|[\s\-_.(]|hd|fhd|sd|uhd|4k)/i.test(name)) {
    return 'arte:LIVE';
  }
  // KTO: iptv-org still lists the dead OVH Flussonic mirror (HTTP 403).
  if (isKtoLiveChannel(channel)) {
    return KTO_OFFICIAL_HLS;
  }
  // LCP: iptv-org 477p points at the Public Sénat Dailymotion mirror, whose
  // signed dmcdn variants now answer HTTP 403. Prefer the official redge HLS.
  if (isLcpLiveChannel(channel)) {
    return LCP_OFFICIAL_HLS;
  }
  // Mezzo: iptv-org now lists 92.180.26.103, which answers HTTP 403. The otcnet
  // mirror still plays, but only over HTTP — HTTPS to live-3.otcnet.ru never
  // completes from the public server. Mezzo Live stays on its own mirror.
  // The window is only ~20 s. The proxy downloads the two newest segments one
  // at a time — a fourth immediate fetch makes the CDN slower than realtime.
  if (isMezzoChannel(channel)) {
    return MEZZO_PUBLIC_HLS;
  }
  // BFM: iptv-org 1080p entries use SFR nCDN (LIVE$…) which stalls ~24s behind
  // live-edge and poisons MSE when the watchdog seeks. Prefer official NextRadioTV.
  const bfmOfficial = bfmOfficialHlsFor(channel);
  if (bfmOfficial) {
    return bfmOfficial;
  }
  return existing;
}

/** Official kto.tv live HLS (same URL as the homepage player). */
export const KTO_OFFICIAL_HLS =
  'https://livekto.akamaized.net/hls/live/20000018/ktotv/master.m3u8';

/** Official LCP Assemblée nationale live HLS (redge / Molotov CDN). */
export const LCP_OFFICIAL_HLS =
  'https://n-5-2.eu.cdn-redge.media/livehls/oeu/mt/live/lcp/live.livx/playlist.m3u8';

/**
 * Public Mezzo HLS. Must stay {@code http}: the public server cannot complete
 * TLS to {@code live-3.otcnet.ru}, while the cleartext playlist and segments do.
 */
export const MEZZO_PUBLIC_HLS = 'http://live-3.otcnet.ru/Mezzo/index.m3u8';

/**
 * Mezzo (mezzo.fr) — not Mezzo Live.
 */
export function isMezzoChannel(
  channelOrUrl:
    | string
    | { name?: string | null; id?: string | null; streamUrl?: string | null }
    | null
    | undefined
): boolean {
  if (channelOrUrl == null) {
    return false;
  }
  if (typeof channelOrUrl === 'string') {
    return isMezzoMirrorUrl(channelOrUrl);
  }
  const id = (channelOrUrl.id || '').toLowerCase();
  if (id.startsWith('mezzolive')) {
    return false;
  }
  if (id.startsWith('mezzo.fr')) {
    return true;
  }
  const name = (channelOrUrl.name || '').toLowerCase().trim();
  if (name.startsWith('mezzo live')) {
    return false;
  }
  if (/^mezzo(\s*\([^)]*\))?$/.test(name)) {
    return true;
  }
  return isMezzoMirrorUrl(channelOrUrl.streamUrl || '');
}

function isMezzoMirrorUrl(url: string): boolean {
  const u = (url || '').toLowerCase();
  if (!u || u.includes('mezzolive') || u.includes('mcquack.net')) {
    return false;
  }
  if (u.includes('live-3.otcnet.ru') && u.includes('/mezzo/')) {
    return true;
  }
  return u.includes('iptvhd.ru') && u.includes('mezzo');
}

/**
 * LCP / La Chaîne parlementaire (Assemblée nationale) — not Public Sénat.
 */
export function isLcpLiveChannel(
  channelOrUrl:
    | string
    | { name?: string | null; id?: string | null; streamUrl?: string | null }
    | null
    | undefined
): boolean {
  if (channelOrUrl == null) {
    return false;
  }
  if (typeof channelOrUrl === 'string') {
    return isOfficialLcpStream(channelOrUrl);
  }
  const id = (channelOrUrl.id || '').toLowerCase();
  if (id.startsWith('lcp.fr') || id.startsWith('lcp-')) {
    return true;
  }
  if (isOfficialLcpStream(channelOrUrl.streamUrl || '')) {
    return true;
  }
  const name = (channelOrUrl.name || '').toLowerCase().trim();
  return /^lcp(\s+(hd|sd|fhd|uhd|4k))?(\s*\([^)]*\))?$/.test(name);
}

function isOfficialLcpStream(url: string): boolean {
  const u = (url || '').toLowerCase();
  return u.includes('cdn-redge.media') && u.includes('/live/lcp/');
}

/**
 * French Catholic KTO (kto.fr) — not KTOO, Nicktoons, or « Kto est Kto ».
 */
export function isKtoLiveChannel(
  channelOrUrl:
    | string
    | { name?: string | null; id?: string | null; streamUrl?: string | null }
    | null
    | undefined
): boolean {
  if (channelOrUrl == null) {
    return false;
  }
  if (typeof channelOrUrl === 'string') {
    return isKtoOfficialOrDeadMirrorUrl(channelOrUrl);
  }
  const id = (channelOrUrl.id || '').toLowerCase();
  if (id.startsWith('kto.fr')) {
    return true;
  }
  if (isKtoOfficialOrDeadMirrorUrl(channelOrUrl.streamUrl || '')) {
    return true;
  }
  const name = (channelOrUrl.name || '').toLowerCase().trim();
  return /^kto(\s+(hd|sd|fhd|uhd|4k))?(\s*\([^)]*\))?$/.test(name);
}

function isKtoOfficialOrDeadMirrorUrl(url: string): boolean {
  const u = (url || '').toLowerCase();
  if (!u) {
    return false;
  }
  if (u.includes('livekto.akamaized.net') || u.includes('live-kto.akamaized.net')) {
    return true;
  }
  return u.includes('145.239.5.177') && u.includes('/354/');
}

export function isFranceTvVirtual(url: string): boolean {
  return (url || '').toLowerCase().startsWith('francetv:');
}

export function isTf1Virtual(url: string): boolean {
  return (url || '').toLowerCase().startsWith('tf1:');
}

export function isCanalGroupVirtual(url: string): boolean {
  return (url || '').toLowerCase().startsWith('canalgroup:');
}

export function isRadioFranceVirtual(url: string): boolean {
  return (url || '').toLowerCase().startsWith('radiofrance:');
}

export function isM6GroupVirtual(url: string): boolean {
  return (url || '').toLowerCase().startsWith('m6group:');
}

export function isRtsVirtual(url: string): boolean {
  return (url || '').toLowerCase().startsWith('rts:');
}

export function isArteVirtual(url: string): boolean {
  return decodeShareStreamToken(url || '').toLowerCase().startsWith('arte:');
}

export function isInternetArchiveVirtual(url: string): boolean {
  return decodeShareStreamToken(url || '').toLowerCase().startsWith('ia:');
}

export function isArteLiveVirtual(url: string): boolean {
  const id = arteProgramIdFromVirtualUrl(url);
  return !!id && id.toUpperCase() === 'LIVE';
}

/**
 * Cap Terre (iptv-org {@code CapTerre.es@FR}): lone 1080p ~5.5 Mbps on a bare-HTTP
 * mirror whose segment download often barely keeps realtime — underrun spinner loops.
 */
export function isCapTerreChannel(
  channelOrUrl:
    | string
    | { name?: string | null; id?: string | null; streamUrl?: string | null }
    | null
    | undefined
): boolean {
  if (channelOrUrl == null) {
    return false;
  }
  if (typeof channelOrUrl === 'string') {
    return isCapTerreStreamUrl(channelOrUrl);
  }
  const name = (channelOrUrl.name || '').toLowerCase();
  const id = (channelOrUrl.id || '').toLowerCase();
  if (/cap\s*terre/.test(name) || id.includes('capterre') || id.includes('cap-terre')) {
    return true;
  }
  return isCapTerreStreamUrl(channelOrUrl.streamUrl || '');
}

function isCapTerreStreamUrl(url: string): boolean {
  const u = (url || '').toLowerCase();
  // iptv-org FR entry: http://145.239.5.177/359a/index.m3u8
  return u.includes('145.239.5.177') && u.includes('/359a/');
}

/**
 * Live-edge seeks poison MSE on IPTV mirrors that lag behind realtime
 * (TF1/M6/RTS, ARTE LIVE failover, Cap Terre, Mezzo's 20 s window).
 */
export function shouldSkipTvLiveEdgeWatchdog(
  streamUrl: string,
  channel?: { name?: string | null; id?: string | null; streamUrl?: string | null } | null
): boolean {
  return isTf1Virtual(streamUrl)
    || isM6GroupVirtual(streamUrl)
    || isRtsVirtual(streamUrl)
    || isArteLiveVirtual(streamUrl)
    || isCapTerreChannel(channel || streamUrl)
    || isMezzoChannel(channel) || isMezzoChannel(streamUrl)
    || isBfmSfrNcdn(streamUrl);
}

/**
 * Cap Terre: playlist is only ~4 short segments, and each one downloads about
 * as slowly as it plays. Stay near the live edge and allow a deep buffer inside
 * that window. Mezzo is {@link usesPacedLiveWindow} instead — a deep buffer
 * there triggers the CDN throttle.
 */
export function usesTightLiveWindow(
  channelOrUrl:
    | string
    | { name?: string | null; id?: string | null; streamUrl?: string | null }
    | null
    | undefined
): boolean {
  return isCapTerreChannel(channelOrUrl);
}

/**
 * Mezzo on otcnet. The proxy serves the newest segments from RAM so a slow
 * origin fetch does not empty the player. The CDN itself stalls if four
 * segments are pulled back to back.
 */
export function usesPacedLiveWindow(
  channelOrUrl:
    | string
    | { name?: string | null; id?: string | null; streamUrl?: string | null }
    | null
    | undefined
): boolean {
  return isMezzoChannel(channelOrUrl);
}

/**
 * SFR nCDN BFM lives ({@code ncdn-live-bfm.pfd.sfr.net/shls/LIVE$…}) sit ~24s
 * behind {@code liveSyncPosition}; forced live-edge seeks freeze currentTime.
 */
export function isBfmSfrNcdn(
  channelOrUrl:
    | string
    | { name?: string | null; id?: string | null; streamUrl?: string | null }
    | null
    | undefined
): boolean {
  const url = typeof channelOrUrl === 'string'
    ? channelOrUrl
    : (channelOrUrl?.streamUrl || '');
  const u = (url || '').toLowerCase();
  return u.includes('ncdn-live-bfm.pfd.sfr.net') || u.includes('live$bfm');
}

/** Official NextRadioTV HLS for BFM TV / Business / Lyon (not regionals / BFM2). */
export const BFM_OFFICIAL_HLS = {
  tv: 'https://live-cdn-stream-euw1.bfmtv.bct.nextradiotv.com/master.m3u8',
  business: 'https://live-cdn-stream-euw1.bfmb.bct.nextradiotv.com/master.m3u8',
  lyon: 'https://live-cdn-bfmtvlyo-euw1.bfmtv.bct.nextradiotv.com/master.m3u8'
} as const;

export function bfmOfficialHlsFor(
  channel: { name?: string | null; id?: string | null; streamUrl?: string | null } | null | undefined
): string | null {
  const slug = bfmOfficialSlug(channel);
  return slug ? BFM_OFFICIAL_HLS[slug] : null;
}

function bfmOfficialSlug(
  channel: { name?: string | null; id?: string | null; streamUrl?: string | null } | null | undefined
): keyof typeof BFM_OFFICIAL_HLS | null {
  if (!channel) {
    return null;
  }
  const id = (channel.id || '').toLowerCase();
  const name = (channel.name || '').toLowerCase().trim();
  const url = (channel.streamUrl || '').toLowerCase();
  if (id.startsWith('bfmbusiness.fr') || /^bfm\s*business\b/.test(name)
      || url.includes('live$bfm_business') || url.includes('bfmb.bct.nextradiotv')) {
    return 'business';
  }
  if (id.startsWith('bfmlyon.fr') || /^bfm\s*lyon\b/.test(name)
      || url.includes('live$bfm_lyon') || url.includes('bfmtvlyo')) {
    return 'lyon';
  }
  if (id.startsWith('bfmtv.fr') || name === 'bfmtv' || /^bfm(\s*tv)?(\s*\([^)]*\))?$/.test(name)
      || url.includes('live$bfm_tv') || url.includes('live-cdn-stream-euw1.bfmtv.bct.nextradiotv')) {
    return 'tv';
  }
  return null;
}

/** Finite ARTE replay (not the live channel) — use VOD HLS config, no live-edge seek. */
export function isArteReplayVod(url: string): boolean {
  return isArteVirtual(url) && !isArteLiveVirtual(url);
}

/** Progressive MP4/WebM VOD (Internet Archive / NAPSPAN Viewsurf) — use video.src, not hls.js. */
export function isProgressiveVod(url: string): boolean {
  if (isInternetArchiveVirtual(url)) {
    return true;
  }
  const lower = (url || '').toLowerCase();
  if (!lower.startsWith('http://') && !lower.startsWith('https://')) {
    return false;
  }
  if (lower.includes('.m3u8') || lower.includes('/manifest') || lower.includes('.mpd')) {
    return false;
  }
  // French NAPSPAN cameras: gieat.viewsurf.com?…&action=mediaRedirect → .mp4
  if (lower.includes('action=mediaredirect') || lower.includes('viewsurf.com')) {
    return true;
  }
  return lower.includes('.mp4') || lower.includes('.webm') || lower.includes('.ogv')
    || lower.includes('archive.org/download/');
}

/**
 * Virtual lives that support resolve / bust / preflight / fatal-error recovery
 * (france.tv, TF1, M6, RTS mirrors).
 */
export function isKeepAliveVirtualLive(url: string): boolean {
  return isFranceTvVirtual(url) || isTf1Virtual(url) || isM6GroupVirtual(url) || isRtsVirtual(url);
}

/**
 * Only france.tv uses short-lived signed CDN tokens that need silent MediaSource renewals.
 * TF1/LCI official JWTs last hours; IPTV mirrors have no CDN token — proactive MediaSource
 * swaps are unnecessary and can cut playback. {@code opts.tf1Configured} is kept for API compat.
 */
export function needsProactiveTokenRenewal(
  url: string,
  opts?: { tf1Configured?: boolean | null }
): boolean {
  void opts;
  return isFranceTvVirtual(url);
}

export function arteProgramIdFromVirtualUrl(url: string): string | null {
  const raw = decodeShareStreamToken(url || '').trim();
  if (!raw.toLowerCase().startsWith('arte:')) {
    return null;
  }
  const id = raw.slice('arte:'.length).trim();
  return id || null;
}

export function internetArchiveIdFromVirtualUrl(url: string): string | null {
  const raw = (url || '').trim();
  if (!raw.toLowerCase().startsWith('ia:')) {
    return null;
  }
  const id = raw.slice('ia:'.length).trim();
  return id || null;
}

export function franceTvSlugFromVirtualUrl(url: string): string | null {
  const lower = (url || '').trim().toLowerCase();
  if (!lower.startsWith('francetv:')) {
    return null;
  }
  const slug = lower.slice('francetv:'.length).trim();
  return slug || null;
}

export function tf1SlugFromVirtual(url: string): string | null {
  const lower = (url || '').trim().toLowerCase();
  if (!lower.startsWith('tf1:')) {
    return null;
  }
  const slug = lower.slice('tf1:'.length).trim();
  return slug || null;
}

export function m6GroupSlugFromVirtual(url: string): string | null {
  const lower = (url || '').trim().toLowerCase();
  if (!lower.startsWith('m6group:')) {
    return null;
  }
  const slug = lower.slice('m6group:'.length).trim();
  return slug || null;
}

export function rtsSlugFromVirtual(url: string): string | null {
  const lower = (url || '').trim().toLowerCase();
  if (!lower.startsWith('rts:')) {
    return null;
  }
  const slug = lower.slice('rts:'.length).trim();
  return slug || null;
}

/** Virtual live / VOD schemes used in PatTool stream tokens. */
const VIRTUAL_STREAM_SCHEMES =
  'francetv|tf1|canalgroup|radiofrance|m6group|rts|arte|ia';

/**
 * WhatsApp (and some messengers) truncate auto-linked URLs when a bare
 * {@code scheme:} appears inside the query (e.g. {@code ?s=arte:123}). Replace the
 * first colon with {@code ~} for share links.
 */
export function encodeShareStreamToken(stream: string): string {
  const s = (stream || '').trim();
  if (!s) {
    return '';
  }
  const re = new RegExp(`^(${VIRTUAL_STREAM_SCHEMES}):`, 'i');
  return s.replace(re, '$1~');
}

/** Inverse of {@link encodeShareStreamToken}; also accepts already-raw {@code arte:…} tokens. */
export function decodeShareStreamToken(stream: string): string {
  let s = (stream || '').trim();
  if (!s) {
    return '';
  }
  try {
    // Some messengers leave a once-encoded tilde (%7E) in the value.
    if (/%7e/i.test(s) || /%3a/i.test(s)) {
      s = decodeURIComponent(s);
    }
  } catch {
    /* keep raw */
  }
  const re = new RegExp(`^(${VIRTUAL_STREAM_SCHEMES})[~:](.+)$`, 'i');
  const m = s.match(re);
  if (m) {
    return `${m[1].toLowerCase()}:${m[2]}`;
  }
  return s;
}

/**
 * Rebuild a virtual stream URL from a share channel id when {@code s=} was truncated
 * (e.g. {@code arte-134388-000-A} → {@code arte:134388-000-A}).
 */
export function virtualStreamFromShareChannelId(channelId: string): string {
  const id = (channelId || '').trim();
  if (!id) {
    return '';
  }
  const m = id.match(/^(arte|ia)[-_~:](.+)$/i);
  if (!m) {
    return '';
  }
  return decodeShareStreamToken(`${m[1].toLowerCase()}:${m[2]}`);
}

/** True when the token is a short non-http virtual stream safe for share query params. */
export function isShareSafeStreamToken(stream: string, maxLen = 160): boolean {
  const s = (stream || '').trim();
  if (!s || s.length > maxLen) {
    return false;
  }
  if (/^https?:\/\//i.test(s) || /:\/\//.test(s)) {
    return false;
  }
  if (/%3A%2F%2F/i.test(s) || /https?%3A/i.test(s)) {
    return false;
  }
  return true;
}

/**
 * Encode channel id / name for share query params.
 * Messengers often decode {@code %23} back to {@code #} and then truncate the URL
 * (iptv-org ids like {@code arte.fr@SD#13}). Map {@code #}/{@code @} to safe tokens.
 */
export function encodeShareQueryValue(value: string): string {
  return (value || '')
    .replace(/~/g, '~~')
    .replace(/#/g, '~h~')
    .replace(/@/g, '~a~');
}

/** Inverse of {@link encodeShareQueryValue}. */
export function decodeShareQueryValue(value: string): string {
  const s = value || '';
  let out = '';
  for (let i = 0; i < s.length; i++) {
    if (s.startsWith('~h~', i)) {
      out += '#';
      i += 2;
    } else if (s.startsWith('~a~', i)) {
      out += '@';
      i += 2;
    } else if (s.startsWith('~~', i)) {
      out += '~';
      i += 1;
    } else {
      out += s.charAt(i);
    }
  }
  return out;
}
