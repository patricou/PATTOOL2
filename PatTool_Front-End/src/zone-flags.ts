/**
 * Must be imported before zone.js.
 * Leaflet and MapLibre paint on requestAnimationFrame. With the patch, dev mode
 * also runs change detection inside that frame, so a pan stalls for hundreds of ms.
 * Clicks, HTTP and timers still enter Angular.
 */
(window as unknown as { __Zone_disable_requestAnimationFrame?: boolean }).__Zone_disable_requestAnimationFrame = true;
