import { Component, HostBinding, OnDestroy, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { DomSanitizer, SafeResourceUrl, SafeUrl } from '@angular/platform-browser';
import { TranslateModule } from '@ngx-translate/core';
import { NgbModule } from '@ng-bootstrap/ng-bootstrap';
import { of, Subject, Subscription } from 'rxjs';
import { catchError, debounceTime, distinctUntilChanged } from 'rxjs/operators';
import { Body, Equator, Horizon, Observer } from 'astronomy-engine';

import { ApiService, SkyMapPreview, StellariumConfig, StellariumSkySource } from '../services/api.service';
import { NavigationButtonsModule } from '../shared/navigation-buttons/navigation-buttons.module';
import { isAndroidUserAgent, skyMapAndroidSearchIntent, openSkyMapAndroidApp } from '../shared/sky-map-app.util';
import { MondeSkinPickerComponent } from '../shared/monde-skin-picker.component';
import { MondeSkinController } from '../shared/monde-skin.controller';
import { MONDE_SKIN_HOST } from '../shared/monde-skin-host';

type SkyPeriod = 'day' | 'night' | 'twilight';

@Component({
  selector: 'app-ciel',
  standalone: true,
  imports: [MondeSkinPickerComponent, CommonModule, FormsModule, TranslateModule, NgbModule, NavigationButtonsModule],
  templateUrl: './ciel.component.html',
  styleUrls: ['./ciel.component.css'],
  host: { ...MONDE_SKIN_HOST, class: 'pat-skin-host pat-family-monde' }
})
export class CielComponent implements OnInit, OnDestroy {
  readonly skin = new MondeSkinController();


  @HostBinding('class.ciel-sky--day') get hostSkyDay(): boolean {
    return this.skyPeriod === 'day';
  }
  @HostBinding('class.ciel-sky--twilight') get hostSkyTwilight(): boolean {
    return this.skyPeriod === 'twilight';
  }
  @HostBinding('class.ciel-sky--night') get hostSkyNight(): boolean {
    return this.skyPeriod === 'night';
  }

  config: StellariumConfig | null = null;
  viewerUrl: SafeResourceUrl | null = null;

  lat = 48.8566;
  lon = 2.3522;
  placeLabel = '';
  skyPeriod: SkyPeriod = 'night';

  searchQuery = '';
  searchResults: StellariumSkySource[] = [];
  selectedSource: StellariumSkySource | null = null;
  skyMapPreview: SkyMapPreview | null = null;
  skyMapImageUrl: string | null = null;
  skyMapEmbedUrl: SafeResourceUrl | null = null;
  isLoadingSkyMap = false;

  isLoadingConfig = false;
  isSearching = false;
  errorMessage = '';

  private readonly searchInput$ = new Subject<string>();
  private subscriptions = new Subscription();
  private skyMapSub: Subscription | null = null;
  private skyTickTimer: ReturnType<typeof setInterval> | null = null;
  private documentSkyClass: string | null = null;

  constructor(
    private readonly api: ApiService,
    private readonly sanitizer: DomSanitizer
  ) {}

  ngOnInit(): void {
    this.skin.start();
    this.subscriptions.add(
      this.searchInput$.pipe(debounceTime(350), distinctUntilChanged()).subscribe(q => this.runSearch(q))
    );
    this.updatePageSky();
    this.skyTickTimer = setInterval(() => this.updatePageSky(), 60_000);
    this.loadConfig();
  }

  ngOnDestroy(): void {
    this.skin.stop();
    if (this.skyTickTimer) {
      clearInterval(this.skyTickTimer);
      this.skyTickTimer = null;
    }
    this.clearDocumentSky();
    this.skyMapSub?.unsubscribe();
    this.subscriptions.unsubscribe();
  }

  loadConfig(lat?: number, lon?: number): void {
    this.isLoadingConfig = true;
    this.errorMessage = '';
    this.subscriptions.add(
      this.api.getStellariumConfig(lat, lon).subscribe({
        next: cfg => {
          this.config = cfg;
          this.lat = cfg.lat;
          this.lon = cfg.lon;
          this.placeLabel = cfg.placeLabel ?? '';
          this.updateViewerUrl(cfg.embedUrl);
          this.updatePageSky();
          this.isLoadingConfig = false;
        },
        error: () => {
          this.errorMessage = 'CIEL.ERROR_CONFIG';
          this.isLoadingConfig = false;
        }
      })
    );
  }

  onSearchInput(): void {
    this.searchInput$.next(this.searchQuery.trim());
  }

  searchNow(): void {
    this.runSearch(this.searchQuery.trim());
  }

  selectResult(source: StellariumSkySource): void {
    this.selectedSource = source;
    this.searchQuery = source.short_name || source.match || this.searchQuery;
    this.searchResults = [];
    this.loadSkyMapPreview(source);
  }

  applyLocation(): void {
    if (!Number.isFinite(this.lat) || !Number.isFinite(this.lon)) {
      this.errorMessage = 'CIEL.ERROR_COORDS';
      return;
    }
    this.loadConfig(this.lat, this.lon);
  }

  useMyLocation(): void {
    this.isLoadingConfig = true;
    this.errorMessage = '';
    this.subscriptions.add(
      this.api.getLocationByIp().subscribe({
        next: loc => {
          if (loc.status === 'success' && loc.lat != null && loc.lon != null) {
            this.loadConfig(loc.lat, loc.lon);
          } else {
            this.errorMessage = 'CIEL.ERROR_GEO';
            this.isLoadingConfig = false;
          }
        },
        error: () => {
          this.errorMessage = 'CIEL.ERROR_GEO';
          this.isLoadingConfig = false;
        }
      })
    );
  }

  openFullscreen(): void {
    const iframe = document.getElementById('ciel-stellarium-frame') as HTMLIFrameElement | null;
    this.requestElementFullscreen(iframe);
  }

  openSkyMapFullscreen(): void {
    const wrap = document.getElementById('ciel-skymap-wrap');
    this.requestElementFullscreen(wrap);
  }

  skyMapAppHref(): string | SafeUrl {
    const query = this.skyMapAppQuery();
    if (isAndroidUserAgent()) {
      return this.sanitizer.bypassSecurityTrustUrl(skyMapAndroidSearchIntent(query));
    }
    return this.skyMapWebFallback(query);
  }

  skyMapAppTarget(): '_blank' | '_self' {
    return isAndroidUserAgent() ? '_self' : '_blank';
  }

  onSkyMapAppClick(event: MouseEvent): void {
    if (!isAndroidUserAgent()) {
      return;
    }
    event.preventDefault();
    openSkyMapAndroidApp(this.skyMapAppQuery());
  }

  private skyMapAppQuery(): string {
    return (this.skyMapPreview?.name || this.skyMapPreview?.catalogId
      || this.selectedSource?.short_name || this.selectedSource?.match || '').trim();
  }

  private skyMapWebFallback(query: string): string {
    return this.skyMapPreview?.atlasUrl
      || ('https://www.sky-map.org/?' + new URLSearchParams({
        ...(query ? { object: query } : {}),
        zoom: '4',
        img_source: 'DSS2'
      }).toString());
  }

  private requestElementFullscreen(el: HTMLElement | null): void {
    if (!el) {
      return;
    }
    const req = el.requestFullscreen
      || (el as HTMLElement & { webkitRequestFullscreen?: () => Promise<void> }).webkitRequestFullscreen;
    void req?.call(el);
  }

  private runSearch(query: string): void {
    if (query.length < 2) {
      this.searchResults = [];
      return;
    }
    this.isSearching = true;
    this.errorMessage = '';
    this.subscriptions.add(
      this.api.searchStellariumSkySources(query).subscribe({
        next: results => {
          this.searchResults = results;
          this.isSearching = false;
        },
        error: () => {
          this.searchResults = [];
          this.isSearching = false;
          this.errorMessage = 'CIEL.ERROR_SEARCH';
        }
      })
    );
  }

  private updateViewerUrl(url: string): void {
    const withCacheBust = url + (url.includes('?') ? '&' : '?') + '_=' + Date.now();
    this.viewerUrl = this.sanitizer.bypassSecurityTrustResourceUrl(withCacheBust);
  }

  private loadSkyMapPreview(source: StellariumSkySource): void {
    this.skyMapSub?.unsubscribe();
    this.skyMapPreview = null;
    this.skyMapImageUrl = null;
    this.skyMapEmbedUrl = null;
    if (!this.isSkyMapEligible(source)) {
      this.isLoadingSkyMap = false;
      return;
    }
    const q = (source.short_name || source.match || '').trim();
    const raDeg = this.asFiniteNumber(source.model_data?.ra);
    const deDeg = this.asFiniteNumber(source.model_data?.de);
    const dimx = this.asFiniteNumber(source.model_data?.['dimx']);
    let angle: number | undefined;
    if (dimx != null && dimx > 0) {
      angle = Math.min(12, Math.max(0.4, (dimx / 60) * 1.6));
    }
    if (!q && (raDeg == null || deDeg == null)) {
      this.isLoadingSkyMap = false;
      return;
    }
    this.isLoadingSkyMap = true;
    this.skyMapSub = this.api.getSkyMapPreview({
      q: q || undefined,
      raHours: raDeg != null ? raDeg / 15 : undefined,
      deDeg: deDeg ?? undefined,
      angle,
      width: 400,
      height: 400
    }).pipe(
      catchError(() => of(null))
    ).subscribe(preview => {
      this.skyMapPreview = preview;
      this.skyMapImageUrl = this.api.skyMapImageSrc(preview);
      const embed = this.api.skyMapEmbedSrc(preview);
      this.skyMapEmbedUrl = embed
        ? this.sanitizer.bypassSecurityTrustResourceUrl(embed)
        : null;
      this.isLoadingSkyMap = false;
    });
  }

  private isSkyMapEligible(source: StellariumSkySource): boolean {
    const model = (source.model || '').toLowerCase();
    if (/tle|satellite/.test(model)) {
      return false;
    }
    const types = (source.types || []).map(t => (t || '').toLowerCase());
    if (types.includes('asa')) {
      return false;
    }
    const name = (source.short_name || source.match || '').trim();
    return !/^sun\b/i.test(name);
  }

  private updatePageSky(): void {
    if (!Number.isFinite(this.lat) || !Number.isFinite(this.lon)) {
      this.skyPeriod = 'night';
      this.syncDocumentSky();
      return;
    }
    this.skyPeriod = this.computeSkyPeriod(this.lat, this.lon);
    this.syncDocumentSky();
  }

  /** Same sun-altitude thresholds as the Eclipse page (civil dawn / dusk). */
  private computeSkyPeriod(lat: number, lon: number): SkyPeriod {
    try {
      const observer = new Observer(lat, lon, 0);
      const at = new Date();
      const sunEq = Equator(Body.Sun, at, observer, true, true);
      const sunHor = Horizon(at, observer, sunEq.ra, sunEq.dec, 'normal');
      const sunAlt = sunHor.altitude;
      if (sunAlt > -0.833) {
        return 'day';
      }
      if (sunAlt > -6) {
        return 'twilight';
      }
    } catch {
      /* keep night */
    }
    return 'night';
  }

  private syncDocumentSky(): void {
    const next = `ciel-sky-html--${this.skyPeriod}`;
    if (this.documentSkyClass === next) {
      return;
    }
    this.clearDocumentSky();
    try {
      document.documentElement.classList.add(next);
      document.body.classList.add(next);
      this.documentSkyClass = next;
    } catch {
      this.documentSkyClass = null;
    }
  }

  private clearDocumentSky(): void {
    if (!this.documentSkyClass) {
      return;
    }
    try {
      document.documentElement.classList.remove(this.documentSkyClass);
      document.body.classList.remove(this.documentSkyClass);
    } catch {
      /* ignore */
    }
    this.documentSkyClass = null;
  }

  private asFiniteNumber(value: unknown): number | null {
    if (typeof value === 'number' && Number.isFinite(value)) {
      return value;
    }
    if (typeof value === 'string' && value.trim()) {
      const n = Number(value);
      return Number.isFinite(n) ? n : null;
    }
    return null;
  }
}
