/**
 * Zone must see this flag before it patches the page.
 * Kept in this file so a rebuild cannot load zone.js first.
 */
import './zone-flags';
import 'zone.js';

/**
 * Zone still wraps requestAnimationFrame in this dev server, so every map frame
 * also runs change detection and the CPU stays pegged. Put the browser function back
 * before Leaflet and MapLibre capture it.
 */
const zoneWindow = window as unknown as Record<string, unknown>;
const nativeFrame = zoneWindow['__zone_symbol__requestAnimationFrame'];
const nativeCancel = zoneWindow['__zone_symbol__cancelAnimationFrame'];
if (typeof nativeFrame === 'function') {
	window.requestAnimationFrame = nativeFrame as typeof window.requestAnimationFrame;
}
if (typeof nativeCancel === 'function') {
	window.cancelAnimationFrame = nativeCancel as typeof window.cancelAnimationFrame;
}

/**
 * Angular i18n support - Required for @ngx-translate and other i18n features
 */
import '@angular/localize/init';

/**
 * Polyfill for Node.js 'global' variable used by SockJS and other libraries
 * In browsers, 'global' should reference 'window'
 */
(window as any).global = window;