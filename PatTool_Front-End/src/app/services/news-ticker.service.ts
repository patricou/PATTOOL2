import { Injectable, OnDestroy } from '@angular/core';
import { BehaviorSubject, Observable, Subject, Subscription, timer } from 'rxjs';
import { debounceTime } from 'rxjs/operators';

import { ApiService } from './api.service';

export interface TickerArticle {
  title: string;
  url: string;
  sourceName: string;
  publishedAt: string;
  /** Original NewsAPI image URL (not yet proxied); may be empty. */
  imageUrl: string;
}

/**
 * Snapshot of the News page filters (read from localStorage) that drive
 * which articles the ticker requests. Kept in one object so the fetch
 * pipeline takes a single argument and adding new dimensions later
 * (e.g. sortBy) doesn't ripple through every call site.
 */
interface UserPrefs {
  country: string;
  language: string;
  category: string;
  query: string;
  provider: 'newsdata' | 'newsapi' | 'rss';
  userTab: 'headlines' | 'search' | 'sources';
  feeds?: string[];
}

/**
 * State for the "News ticker" feature. Toggled from the News page
 * and rendered only under the Actualités title.
 *
 * Persistence: the switch is stored per username in Mongo ({@code news.ticker.<username>})
 * and mirrored in localStorage for instant restore. Default remains OFF so a first
 * visit never burns NewsAPI quota until the user turns the ticker on.
 */
@Injectable({ providedIn: 'root' })
export class NewsTickerService implements OnDestroy {
  /**
   * Refresh cadence (ms) while the ticker is enabled. The free NewsAPI
   * plan is capped at 100 requests/day, so we refresh only once an hour
   * (24 requests/day from the ticker worst-case, still room for the News
   * page + /status probe + manual refreshes).
   */
  private static readonly REFRESH_MS = 60 * 60 * 1000;
  /**
   * Minimum delay between two real network fetches (ms). Protects against
   * thrashing when enable/disable toggles rapidly or multiple subscribers
   * trigger refreshes back-to-back: we serve the cached articles instead.
   */
  private static readonly MIN_FETCH_GAP_MS = 2 * 60 * 1000;
  /**
   * Same pageSize the News page uses for its first page, so both end up
   * hitting the SAME backend cache entry (shared /top-headlines URL).
   * NewsAPI counts unique URL per request; aligning this saves a request.
   */
  private static readonly PAGE_SIZE = 12;

  /** Same map the News page uses to synthesize /everything queries from a country code. */
  private static readonly COUNTRY_MAP: Record<string, { name: string; language?: string }> = {
    ae: { name: 'United Arab Emirates', language: 'ar' },
    ar: { name: 'Argentina', language: 'es' },
    at: { name: 'Austria', language: 'de' },
    au: { name: 'Australia', language: 'en' },
    be: { name: 'Belgium', language: 'fr' },
    br: { name: 'Brazil', language: 'pt' },
    ca: { name: 'Canada', language: 'en' },
    ch: { name: 'Switzerland', language: 'de' },
    cn: { name: 'China', language: 'zh' },
    co: { name: 'Colombia', language: 'es' },
    de: { name: 'Germany', language: 'de' },
    eg: { name: 'Egypt', language: 'ar' },
    fr: { name: 'France', language: 'fr' },
    gb: { name: 'United Kingdom', language: 'en' },
    hk: { name: 'Hong Kong', language: 'zh' },
    ie: { name: 'Ireland', language: 'en' },
    il: { name: 'Israel', language: 'he' },
    in: { name: 'India', language: 'en' },
    it: { name: 'Italy', language: 'it' },
    jp: { name: 'Japan' },
    kr: { name: 'South Korea' },
    ma: { name: 'Morocco', language: 'ar' },
    mx: { name: 'Mexico', language: 'es' },
    my: { name: 'Malaysia' },
    ng: { name: 'Nigeria', language: 'en' },
    nl: { name: 'Netherlands', language: 'nl' },
    no: { name: 'Norway', language: 'no' },
    nz: { name: 'New Zealand', language: 'en' },
    ph: { name: 'Philippines', language: 'en' },
    pl: { name: 'Poland' },
    pt: { name: 'Portugal', language: 'pt' },
    ro: { name: 'Romania' },
    rs: { name: 'Serbia' },
    ru: { name: 'Russia', language: 'ru' },
    sa: { name: 'Saudi Arabia', language: 'ar' },
    se: { name: 'Sweden', language: 'sv' },
    sg: { name: 'Singapore', language: 'en' },
    si: { name: 'Slovenia' },
    sk: { name: 'Slovakia' },
    th: { name: 'Thailand' },
    tr: { name: 'Turkey' },
    tw: { name: 'Taiwan', language: 'zh' },
    ua: { name: 'Ukraine' },
    us: { name: 'United States', language: 'en' },
    ve: { name: 'Venezuela', language: 'es' },
    za: { name: 'South Africa', language: 'en' }
  };

  private readonly _enabled$ = new BehaviorSubject<boolean>(false);
  private readonly _articles$ = new BehaviorSubject<TickerArticle[]>([]);
  private readonly _loading$ = new BehaviorSubject<boolean>(false);

  private static readonly ENABLED_KEY = 'pat.news.ticker.enabled';

  /**
   * True once the user has explicitly toggled the switch at least once
   * in THIS session. Guards against a late-arriving server pref
   * silently flipping a switch the user just turned off.
   */
  private userHasOverridden = false;
  private remoteHasPref = false;
  /** True while the News page is mounted; fetches stay off on other routes. */
  private hostActive = false;
  private loadGen = 0;
  private saveSub?: Subscription;

  private refreshSub?: Subscription;
  /** Wall-clock timestamp (ms) of the last successful or failed network call. */
  private lastFetchAt: number = 0;

  /**
   * Coalesces rapid filter changes (typing, toggling country, switching
   * provider) into a single refresh so the user sees the ticker update
   * without us firing one request per keystroke.
   */
  private readonly filtersChanged$ = new Subject<void>();
  private filtersSub?: Subscription;

  constructor(private api: ApiService) {
    this.restoreLocal();
    this.loadRemote();
    this.filtersSub = this.filtersChanged$.pipe(debounceTime(500)).subscribe(() => {
      // Only refetch when the ticker is actually visible — no point
      // burning quota to update a bar the user isn't looking at.
      if (this._enabled$.value && this.hostActive) {
        this.fetchLatest(true);
      }
    });
  }

  ngOnDestroy(): void {
    this.refreshSub?.unsubscribe();
    this.filtersSub?.unsubscribe();
    this.saveSub?.unsubscribe();
  }

  // ---------- Public API ----------

  get enabled$(): Observable<boolean> {
    return this._enabled$.asObservable();
  }

  get articles$(): Observable<TickerArticle[]> {
    return this._articles$.asObservable();
  }

  get loading$(): Observable<boolean> {
    return this._loading$.asObservable();
  }

  get isEnabled(): boolean {
    return this._enabled$.value;
  }

  setEnabled(enabled: boolean): void {
    this.userHasOverridden = true;
    this.applyEnabled(enabled, true);
  }

  /**
   * Backend {@code newsapi.ticker.enabled.default} for first-time visitors
   * who have neither a username-keyed Mongo row nor a local copy.
   * Ignored once the user has toggled the switch or a saved pref exists.
   */
  applyServerDefault(enabled: boolean): void {
    if (this.userHasOverridden || this.remoteHasPref || this.readLocal() !== null) {
      return;
    }
    this.applyEnabled(enabled, false);
  }

  toggle(): void {
    this.setEnabled(!this._enabled$.value);
  }

  /** News page calls this on enter/leave so the banner never runs elsewhere. */
  setHostActive(active: boolean): void {
    this.hostActive = active;
    this.syncRefresh();
  }

  /** Force-refresh the ticker contents (only when enabled). */
  refresh(): void {
    if (!this._enabled$.value) return;
    this.fetchLatest(true);
  }

  /**
   * Called by the News page whenever the user tweaks a filter
   * (country, language, category, provider, query, tab). Debounced
   * internally so back-to-back changes cost one refresh at most.
   * No-op when the ticker is off — the next time the user turns it on,
   * {@link #fetchLatest} will naturally pick up the fresh filters.
   */
  notifyFiltersChanged(): void {
    this.filtersChanged$.next();
  }

  // ---------- Internal ----------

  private syncRefresh(): void {
    if (this._enabled$.value && this.hostActive) {
      this.startAutoRefresh();
      return;
    }
    this.stopAutoRefresh();
  }

  private startAutoRefresh(): void {
    this.stopAutoRefresh();
    this.refreshSub = timer(0, NewsTickerService.REFRESH_MS).subscribe(() => this.fetchLatest(false));
  }

  private stopAutoRefresh(): void {
    this.refreshSub?.unsubscribe();
    this.refreshSub = undefined;
  }

  /**
   * Hit NewsAPI (through the backend proxy) only when worth it.
   *
   * Guards:
   *   - If we already have articles AND the last fetch is more recent
   *     than {@link MIN_FETCH_GAP_MS}, reuse them (no network call).
   *   - Forced=true bypasses the gap guard (for explicit user refresh),
   *     but the backend TTL cache still de-duplicates.
   */
  private fetchLatest(forced: boolean): void {
    const now = Date.now();
    const haveArticles = this._articles$.value.length > 0;
    const withinCooldown = (now - this.lastFetchAt) < NewsTickerService.MIN_FETCH_GAP_MS;
    if (!forced && haveArticles && withinCooldown) {
      return; // serve cached articles; save a quota slot
    }
    this.lastFetchAt = now;

    const prefs = this.readUserPrefs();
    this._loading$.next(true);

    // If the user is explicitly in "search" mode with a real query, or
    // on a virtual country (one we don't support for /top-headlines),
    // skip the headlines endpoint entirely and go straight to the
    // /everything-style query — the headlines call would return empty
    // and burn a quota slot for nothing.
    const query = prefs.query.trim();
    const isVirtualCountry = !NewsTickerService.COUNTRY_MAP[prefs.country];
    if ((prefs.userTab === 'search' && query.length >= 2) || isVirtualCountry) {
      this.fallbackEverything(prefs);
      return;
    }

    // Headlines first: richer "breaking news" flavor for the marquee.
    this.api.getTopHeadlines({
      country: prefs.country,
      category: prefs.category || undefined,
      pageSize: NewsTickerService.PAGE_SIZE,
      page: 1,
      provider: prefs.provider,
      feeds: prefs.provider === 'rss' ? prefs.feeds : undefined
    }).subscribe({
      next: (resp) => {
        const articles = this.extractArticles(resp);
        if (articles.length > 0) {
          this._articles$.next(articles);
          this._loading$.next(false);
          return;
        }
        // Empty headlines (common for non-US on the NewsAPI free tier):
        // fall back to /everything with the country name so the user
        // gets something relevant on their ticker instead of an empty bar.
        this.fallbackEverything(prefs);
      },
      error: () => this.fallbackEverything(prefs)
    });
  }

  private fallbackEverything(prefs: UserPrefs): void {
    const entry = NewsTickerService.COUNTRY_MAP[prefs.country];
    // Prefer the user's explicit query over a synthetic country name
    // so the ticker truly mirrors what's displayed on the News page.
    const typed = prefs.query.trim();
    const q = typed.length >= 2
      ? typed
      : (prefs.category
          ? `${entry?.name || prefs.country.toUpperCase()} ${prefs.category}`
          : (entry?.name || prefs.country.toUpperCase()));
    const lang = prefs.language || entry?.language || 'en';

    this.api.getEverything({
      q,
      language: lang,
      sortBy: 'publishedAt',
      pageSize: NewsTickerService.PAGE_SIZE,
      page: 1,
      provider: prefs.provider,
      feeds: prefs.provider === 'rss' ? prefs.feeds : undefined
    }).subscribe({
      next: (resp) => {
        this._articles$.next(this.extractArticles(resp));
        this._loading$.next(false);
      },
      error: () => {
        this._articles$.next([]);
        this._loading$.next(false);
      }
    });
  }

  private extractArticles(resp: any): TickerArticle[] {
    if (!resp || resp.error) return [];
    const list = Array.isArray(resp.articles) ? resp.articles : [];
    return list
      .filter((a: any) => a && a.title && a.url)
      .map((a: any) => ({
        title: String(a.title),
        url: String(a.url),
        sourceName: a?.source?.name ? String(a.source.name) : '',
        publishedAt: a.publishedAt ? String(a.publishedAt) : '',
        imageUrl: a?.urlToImage ? String(a.urlToImage) : ''
      }));
  }

  /**
   * Read the filters the user picked on the News page so the ticker
   * stays in sync with their browsing preferences (country, language,
   * category, provider, search query, active tab). Falls back to FR/fr
   * on NewsData.io if nothing has been saved yet.
   *
   * IMPORTANT: this key must match {@code STORAGE_KEY} in
   * {@code news.component.ts}. When the News page bumps its version,
   * bump it here too — otherwise the ticker silently keeps showing
   * defaults while the UI shows the user's real selection.
   */
  private readUserPrefs(): UserPrefs {
    const defaults: UserPrefs = {
      country: 'fr',
      language: 'fr',
      category: '',
      query: '',
      provider: 'newsdata',
      userTab: 'headlines',
      feeds: []
    };
    try {
      const raw = localStorage.getItem('pat.news.filters.v6')
        || localStorage.getItem('pat.news.filters.v5');
      if (!raw) return defaults;
      const saved = JSON.parse(raw) || {};
      const provider: UserPrefs['provider'] =
        saved.provider === 'newsapi' || saved.provider === 'rss' ? saved.provider : 'newsdata';
      return {
        country: typeof saved.country === 'string' && saved.country ? saved.country : defaults.country,
        language: typeof saved.language === 'string' && saved.language ? saved.language : defaults.language,
        category: typeof saved.category === 'string' ? saved.category : '',
        query: typeof saved.query === 'string' ? saved.query : '',
        provider,
        userTab: (saved.userTab === 'search' || saved.userTab === 'sources' || saved.userTab === 'headlines')
          ? saved.userTab
          : 'headlines',
        feeds: Array.isArray(saved.rssFeedUrls)
          ? saved.rssFeedUrls.filter((u: unknown) => typeof u === 'string' && u)
          : []
      };
    } catch {
      // ignore corrupted payloads; fall through to defaults
      return defaults;
    }
  }

  private restoreLocal(): void {
    const local = this.readLocal();
    if (local !== null) {
      this.applyEnabled(local, false);
    }
  }

  private loadRemote(): void {
    const gen = ++this.loadGen;
    this.api.getNewsTicker().subscribe({
      next: (dto) => {
        if (gen !== this.loadGen || this.userHasOverridden) {
          return;
        }
        if (dto && typeof dto.enabled === 'boolean') {
          this.remoteHasPref = true;
          this.applyEnabled(dto.enabled, false);
          this.writeLocal(dto.enabled);
        } else {
          const local = this.readLocal();
          if (local !== null) {
            this.saveRemote(local);
          }
        }
      },
      error: () => {
        /* anonyme / hors-ligne : le localStorage ou le défaut (off) restent */
      }
    });
  }

  private applyEnabled(enabled: boolean, persist: boolean): void {
    if (this._enabled$.value !== enabled) {
      this._enabled$.next(enabled);
      if (!enabled) {
        this._articles$.next([]);
      }
    }
    this.syncRefresh();
    if (persist) {
      this.writeLocal(enabled);
      this.saveRemote(enabled);
    }
  }

  private saveRemote(enabled: boolean): void {
    this.loadGen++;
    this.saveSub?.unsubscribe();
    this.saveSub = this.api.setNewsTicker(enabled).subscribe({
      error: () => {
        /* hors connexion / anonyme : le localStorage suffit */
      }
    });
  }

  private readLocal(): boolean | null {
    try {
      const raw = localStorage.getItem(NewsTickerService.ENABLED_KEY);
      if (raw === '1' || raw === 'true') {
        return true;
      }
      if (raw === '0' || raw === 'false') {
        return false;
      }
    } catch {
      // localStorage may be unavailable (private mode, quota); non-fatal.
    }
    return null;
  }

  private writeLocal(enabled: boolean): void {
    try {
      localStorage.setItem(NewsTickerService.ENABLED_KEY, enabled ? '1' : '0');
    } catch {
      // localStorage may be unavailable (private mode, quota); non-fatal.
    }
  }
}
