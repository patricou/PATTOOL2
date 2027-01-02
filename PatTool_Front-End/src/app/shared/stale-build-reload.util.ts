import { NavigationError, Router } from '@angular/router';
import { isBrowserOffline } from './browser-offline.util';

const LAST_RELOAD_KEY = 'pattool.stale-build-reload';
const MIN_RELOAD_INTERVAL_MS = 30_000;

/**
 * A tab left open during a deployment still points to the previous page files, which no longer exist.
 * Reload once on the requested page to pick up the new build, instead of leaving the click without effect.
 */
export function reloadOnStaleBuild(router: Router): void {
  router.events.subscribe((event) => {
    if (!(event instanceof NavigationError) || event.error?.name !== 'ChunkLoadError' || isBrowserOffline()) {
      return;
    }
    try {
      const last = Number(sessionStorage.getItem(LAST_RELOAD_KEY)) || 0;
      if (Date.now() - last < MIN_RELOAD_INTERVAL_MS) {
        return;
      }
      sessionStorage.setItem(LAST_RELOAD_KEY, String(Date.now()));
    } catch {
      // Without storage a reload loop could not be detected.
      return;
    }
    history.pushState(null, '', '#' + event.url);
    window.location.reload();
  });
}
