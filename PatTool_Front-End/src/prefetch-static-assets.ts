function activeLang(): string {
  // Same choice as CommonvaluesService: the language the app will actually load.
  const supported = ['ar', 'cn', 'de', 'el', 'en', 'es', 'fr', 'he', 'it', 'jp', 'ru'];
  const browser = typeof navigator !== 'undefined' ? (navigator.language || '').slice(0, 2).toLowerCase() : '';
  return supported.includes(browser) ? browser : 'en';
}

function i18nJsonUrls(): string[] {
  return [`assets/i18n/${activeLang()}.json`];
}

/**
 * Ressources statiques servies sans JWT (hors /api). À garder aligné avec ce qui existe sous {@code src/assets}.
 */
export function buildPatPrefetchUrlList(): readonly string[] {
  return [
    ...i18nJsonUrls(),
    'assets/images/pat.png',
    'manifest.webmanifest',
    'assets/leaflet/leaflet.css',
    'assets/ffmpeg-worker.js',
    'assets/ffmpeg-errors.js',
    'assets/ffmpeg-const.js',
    'robots.txt',
    '.well-known/security.txt',
  ];
}

let prefetchPatStaticAssetsDone = false;

/**
 * Remplit le cache HTTP via {@code fetch()} uniquement — pas de {@code <link rel="preload">} ici :
 * {@code as="video"} est mal supporté ; {@code as="fetch"} + {@code crossorigin} doit coller exactement
 * au mode du consommateur (ex. HttpClient), sinon Chrome avertit que le preload n’est pas utilisé.
 */
export function prefetchPatStaticAssets(): void {
  if (prefetchPatStaticAssetsDone || typeof fetch === 'undefined') {
    return;
  }
  prefetchPatStaticAssetsDone = true;

  for (const url of buildPatPrefetchUrlList()) {
    void fetch(url, {
      credentials: 'same-origin',
      mode: 'same-origin',
      cache: 'default',
    }).catch(() => {});
  }
}
