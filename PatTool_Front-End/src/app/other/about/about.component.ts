import { Component, OnDestroy, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule } from '@angular/router';
import { TranslateModule } from '@ngx-translate/core';
import { MondeSkinPickerComponent } from '../../shared/monde-skin-picker.component';
import { MondeSkinController } from '../../shared/monde-skin.controller';
import { MONDE_SKIN_HOST } from '../../shared/monde-skin-host';
import { APP_VERSION } from '../../../environments/app-version';
import { environment } from '../../../environments/environment';
import { KeycloakService } from '../../keycloak/keycloak.service';

export type AboutTab = 'overview' | 'stack' | 'streaming' | 'resources';

export interface AboutFeatureLink {
  /** Absolute app path (`/photos`). Relative paths would stay under `/maps` and bounce to home. */
  route: string;
  icon: string;
  labelKey: string;
  descKey: string;
  logoSrc?: string;
  /** Hidden unless the signed-in user has the Admin role. */
  adminOnly?: boolean;
  /** Opens a shell overlay instead of navigating. `route` stays unique for the tile list. */
  action?: 'trace-viewer';
}

export interface AboutFeatureGroup {
  titleKey: string;
  links: AboutFeatureLink[];
}

export interface AboutExternalLink {
  url: string;
  icon: string;
  labelKey: string;
  descKey: string;
  external?: boolean;
}

@Component({
  selector: 'app-home-maps',
  standalone: true,
  imports: [MondeSkinPickerComponent, CommonModule, RouterModule, TranslateModule],
  templateUrl: './about.component.html',
  styleUrls: ['./about.component.css'],
  host: { ...MONDE_SKIN_HOST, class: 'pat-skin-host pat-family-page' }
})
export class AboutComponent implements OnInit, OnDestroy {
  readonly skin = new MondeSkinController();
  activeTab: AboutTab = 'overview';

  readonly isProduction = environment.production;
  readonly appVersion = APP_VERSION;
  readonly copyrightYears = '2017–2027';
  readonly authorName = 'Patrick Deschamps';
  readonly authorSite = 'https://www.patrickdeschamps.com/#/';
  readonly authorCardUrl = 'https://patrickdeschamps.com:8001/';

  ngOnInit(): void {
    this.skin.start();
  }

  ngOnDestroy(): void {
    this.skin.stop();
  }
  readonly githubFront = 'https://github.com/patricou/PATTOOL2/tree/main/PatTool_Front-End';
  readonly githubBack = 'https://github.com/patricou/PATTOOL2/tree/main/PatTool_Back-End';
  readonly mongoAtlasUrl = 'https://www.mongodb.com/cloud/atlas';

  readonly swaggerUrl: string;
  readonly keycloakDevUrl: string;
  readonly keycloakProdUrl = 'https://www.patrickdeschamps.com:8543/auth';

  readonly frontendVersions = {
    angular: '21.0.3',
    typescript: '5.9.2',
    bootstrap: '5.3',
    ngBootstrap: '20.0.0',
    ngxTranslate: '15.0.0',
    agGrid: '34.3.1',
    leaflet: '1.9.4',
    maplibre: '6.1.0',
    three: '0.174.0',
    rxjs: '7.8',
    zone: '0.15.0',
    stomp: '7.2.1',
    sockjs: '1.6.1',
    capacitor: '8.3.4',
    jquery: '3.7'
  };

  readonly backendVersions = {
    java: '21',
    springBoot: '4.1.2',
    springdoc: '3.2.0',
    keycloak: '3.0.0.Final'
  };

  readonly frontendTags = [
    '@ng-bootstrap',
    '@ngx-translate',
    'ag-Grid',
    'Leaflet',
    'MapLibre',
    'Three.js',
    'RxJS',
    'STOMP',
    'SockJS',
    'Capacitor',
    'Chart.js',
    'FullCalendar',
    'Quill'
  ];

  readonly backendTags = [
    'Spring Data MongoDB',
    'Spring WebSocket',
    'Spring Security',
    'Springdoc OpenAPI 3.2.0',
    'Keycloak',
    'Actuator',
    'Mail'
  ];

  /** Same sections as the navbar, so every menu module has a tile. */
  readonly featureGroups: AboutFeatureGroup[] = [
    {
      titleKey: 'MENU.EVENTS',
      links: [
        { route: '/even', icon: 'fa-list', labelKey: 'MENU.EVENTSLIST', descKey: 'ABOUT.FEAT_EVENTS' },
        { route: '/photos', icon: 'fa-picture-o', labelKey: 'MENU.PHOTOS', descKey: 'ABOUT.FEAT_PHOTOS' }
      ]
    },
    {
      titleKey: 'MENU.ORGANISATION',
      links: [
        { route: '/calendrier', icon: 'fa-calendar-check-o', labelKey: 'MENU.CALENDAR', descKey: 'ABOUT.FEAT_CALENDAR' },
        { route: '/todolists', icon: 'fa-tasks', labelKey: 'MENU.TODOLISTS', descKey: 'ABOUT.FEAT_TODO' },
        { route: '/notes', icon: 'fa-sticky-note', labelKey: 'MENU.NOTES', descKey: 'ABOUT.FEAT_NOTES' }
      ]
    },
    {
      titleKey: 'ABOUT.GROUP_PEOPLE',
      links: [
        { route: '/friends', icon: 'fa-users', labelKey: 'MENU.FRIENDS', descKey: 'ABOUT.FEAT_FRIENDS' },
        { route: '/results', icon: 'fa-whatsapp', labelKey: 'MENU.RESULTS', descKey: 'ABOUT.FEAT_WHATSPAT', logoSrc: 'assets/images/whatsapp-logo.svg' },
        { route: '/sos', icon: 'fa-life-ring', labelKey: 'MENU.SOS', descKey: 'ABOUT.FEAT_SOS' }
      ]
    },
    {
      titleKey: 'MENU.LINKS',
      links: [
        { route: '/links', icon: 'fa-link', labelKey: 'MENU.LINKS', descKey: 'ABOUT.FEAT_LINKS' },
        { route: '/links-admin', icon: 'fa-cog', labelKey: 'MENU.LINKS_ADMINISTRATION', descKey: 'ABOUT.FEAT_LINKS_ADMIN' }
      ]
    },
    {
      titleKey: 'MENU.GEO_EARTH',
      links: [
        { route: '/api/meteo-france', icon: 'fa-umbrella', labelKey: 'MENU.METEO_FRANCE', descKey: 'ABOUT.FEAT_METEO', logoSrc: 'assets/images/meteofrance-logo.svg' },
        { route: '/api/openweathermap', icon: 'fa-cloud', labelKey: 'MENU.POSITION_METEO', descKey: 'ABOUT.FEAT_POSITION', logoSrc: 'assets/images/openweathermap-logo.svg' },
        { route: '/api/address-geocode', icon: 'fa-map-marker', labelKey: 'MENU.ADDRESS_TO_MAP', descKey: 'ABOUT.FEAT_ADDRESS' },
        { route: '/api/gps-routing', icon: 'fa-road', labelKey: 'MENU.GPS_ROUTING', descKey: 'ABOUT.FEAT_ROUTING' },
        { route: '/api/gps', icon: 'fa-location-arrow', labelKey: 'MENU.GPS', descKey: 'ABOUT.FEAT_GPS' },
        { route: '/api/gpx-trace', icon: 'fa-map-signs', labelKey: 'MENU.GPX_TRACE', descKey: 'ABOUT.FEAT_GPX' },
        { route: '/carte', icon: 'fa-map', labelKey: 'MENU.MAP_TRACE_VIEWER', descKey: 'ABOUT.FEAT_MAP', logoSrc: 'assets/images/menu-map.svg', action: 'trace-viewer' },
        { route: '/tools/relief-finder', icon: 'fa-area-chart', labelKey: 'MENU.RELIEF_FINDER', descKey: 'ABOUT.FEAT_RELIEF', logoSrc: 'assets/images/relief-mark.svg' },
        { route: '/tools/detection-error', icon: 'fa-crosshairs', labelKey: 'MENU.DETECTION_ERROR', descKey: 'ABOUT.FEAT_DETECTION' },
        { route: '/api/timezone-converter', icon: 'fa-clock-o', labelKey: 'MENU.TIME_ZONES', descKey: 'ABOUT.FEAT_TIMEZONES' },
        { route: '/api/electricite', icon: 'fa-bolt', labelKey: 'MENU.ELECTRICITE', descKey: 'ABOUT.FEAT_ELECTRICITE' }
      ]
    },
    {
      titleKey: 'MENU.GEO_LIVING',
      links: [
        { route: '/api/vivant', icon: 'fa-leaf', labelKey: 'MENU.LIVING_IDENTIFY', descKey: 'ABOUT.FEAT_LIVING', logoSrc: 'assets/images/menu-leaf.svg' }
      ]
    },
    {
      titleKey: 'MENU.GEO_WORLD_VIEWS',
      links: [
        { route: '/tools/world-globe', icon: 'fa-globe', labelKey: 'MENU.WORLD_GLOBE', descKey: 'ABOUT.FEAT_GLOBE' },
        { route: '/tools/solar-system', icon: 'fa-sun-o', labelKey: 'MENU.SOLAR_SYSTEM', descKey: 'ABOUT.FEAT_SOLAR' },
        { route: '/tools/ciel', icon: 'fa-star', labelKey: 'MENU.SKY', descKey: 'ABOUT.FEAT_SKY' },
        { route: '/tools/univers-futur', icon: 'fa-hourglass-half', labelKey: 'MENU.FUTURE_UNIVERSE', descKey: 'ABOUT.FEAT_FUTURE_UNIVERSE' },
        { route: '/tools/espace-temps', icon: 'fa-th', labelKey: 'MENU.SPACETIME', descKey: 'ABOUT.FEAT_SPACETIME', logoSrc: 'assets/images/menu-spacetime.svg' },
        { route: '/tools/eclipse', icon: 'fa-moon-o', labelKey: 'MENU.ECLIPSE', descKey: 'ABOUT.FEAT_ECLIPSE', logoSrc: 'assets/images/eclipse-mark.svg' },
        { route: '/tools/nasa', icon: 'fa-rocket', labelKey: 'MENU.NASA', descKey: 'ABOUT.FEAT_NASA', logoSrc: 'assets/images/nasa-meatball.svg' },
        { route: '/tools/gaia', icon: 'fa-star', labelKey: 'MENU.GAIA', descKey: 'ABOUT.FEAT_GAIA', logoSrc: 'assets/images/gaia-mark.svg' },
        { route: '/tools/astro-compass', icon: 'fa-binoculars', labelKey: 'MENU.ASTRO_COMPASS', descKey: 'ABOUT.FEAT_ASTRO' },
        { route: '/tools/nord', icon: 'fa-compass', labelKey: 'MENU.NORD', descKey: 'ABOUT.FEAT_COMPASS' },
        { route: '/tools/direction', icon: 'fa-crosshairs', labelKey: 'MENU.DIRECTION', descKey: 'ABOUT.FEAT_DIRECTION' }
      ]
    },
    {
      titleKey: 'MENU.MEDIA',
      links: [
        { route: '/tools/tv-watcher', icon: 'fa-television', labelKey: 'MENU.TV', descKey: 'ABOUT.FEAT_TV' },
        { route: '/tools/radio-watcher', icon: 'fa-headphones', labelKey: 'MENU.RADIO', descKey: 'ABOUT.FEAT_RADIO', logoSrc: 'assets/images/radio-mark.svg' },
        { route: '/tools/deezer', icon: 'fa-music', labelKey: 'MENU.DEEZER', descKey: 'ABOUT.FEAT_DEEZER', logoSrc: 'assets/images/deezer-logo.svg' },
        { route: '/tools/book-watcher', icon: 'fa-book', labelKey: 'MENU.BOOK', descKey: 'ABOUT.FEAT_BOOK' },
        { route: '/tools/archive-watcher', icon: 'fa-university', labelKey: 'MENU.ARCHIVE', descKey: 'ABOUT.FEAT_ARCHIVE', logoSrc: 'assets/images/internet-archive-logo.svg' },
        { route: '/tools/webcam', icon: 'fa-video-camera', labelKey: 'MENU.WEBCAM', descKey: 'ABOUT.FEAT_WEBCAM' },
        { route: '/tools/youtube', icon: 'fa-youtube', labelKey: 'MENU.YOUTUBE', descKey: 'ABOUT.FEAT_YOUTUBE', logoSrc: 'assets/images/youtube-logo.svg' },
        { route: '/tools/tmdb', icon: 'fa-film', labelKey: 'MENU.TMDB', descKey: 'ABOUT.FEAT_TMDB', logoSrc: 'assets/images/tmdb-mark.svg' },
        { route: '/tools/telegram', icon: 'fa-telegram', labelKey: 'MENU.TELEGRAM', descKey: 'ABOUT.FEAT_TELEGRAM', logoSrc: 'assets/images/telegram-logo.svg' },
        { route: '/tools/video-montage', icon: 'fa-film', labelKey: 'MENU.VIDEO_MONTAGE', descKey: 'ABOUT.FEAT_VIDEO_MONTAGE' },
        { route: '/api/news', icon: 'fa-newspaper-o', labelKey: 'MENU.NEWS', descKey: 'ABOUT.FEAT_NEWS' },
        { route: '/api/wiki', icon: 'fa-wikipedia-w', labelKey: 'MENU.WIKI', descKey: 'ABOUT.FEAT_WIKI', logoSrc: 'assets/images/wikipedia-logo.svg' }
      ]
    },
    {
      titleKey: 'MENU.FINANCE',
      links: [
        { route: '/api/currency-converter', icon: 'fa-money', labelKey: 'MENU.CURRENCY_CONVERTER', descKey: 'ABOUT.FEAT_CURRENCY' },
        { route: '/api/stock-exchange', icon: 'fa-line-chart', labelKey: 'MENU.STOCK_EXCHANGE', descKey: 'ABOUT.FEAT_STOCKS' },
        { route: '/api/cryptos', icon: 'fa-bitcoin', labelKey: 'MENU.CRYPTOS', descKey: 'ABOUT.FEAT_CRYPTOS' }
      ]
    },
    {
      titleKey: 'MENU.JEUX_ARGENT',
      links: [
        { route: '/tools/loto', icon: 'fa-trophy', labelKey: 'MENU.LOTTO', descKey: 'ABOUT.FEAT_LOTO', logoSrc: 'assets/images/loto-mark.svg' },
        { route: '/tools/euromillions', icon: 'fa-star', labelKey: 'MENU.EUROMILLIONS', descKey: 'ABOUT.FEAT_EUROMILLIONS', logoSrc: 'assets/images/euromillions-mark.svg' }
      ]
    },
    {
      titleKey: 'MENU.FONCIER',
      links: [
        { route: '/api/foncier', icon: 'fa-building', labelKey: 'MENU.FONCIER', descKey: 'ABOUT.FEAT_FONCIER' },
        { route: '/api/foncier-suisse', icon: 'fa-flag', labelKey: 'MENU.FONCIER_SUISSE', descKey: 'ABOUT.FEAT_FONCIER_SUISSE', logoSrc: 'assets/images/swiss-flag.svg' }
      ]
    },
    {
      titleKey: 'MENU.ARTISANAT',
      links: [
        { route: '/iot/artisans', icon: 'fa-wrench', labelKey: 'MENU.ARTISANS_COMMERCES', descKey: 'ABOUT.FEAT_ARTISANS' }
      ]
    },
    {
      titleKey: 'MENU.IOT',
      links: [
        { route: '/iot', icon: 'fa-home', labelKey: 'MENU.IOT_HOME', descKey: 'ABOUT.FEAT_IOT' },
        { route: '/iot/local-network', icon: 'fa-sitemap', labelKey: 'MENU.LOCAL_NETWORK', descKey: 'ABOUT.FEAT_LOCAL_NETWORK' },
        { route: '/iot/network-sentinel', icon: 'fa-shield', labelKey: 'MENU.NETWORK_SENTINEL', descKey: 'ABOUT.FEAT_NETWORK_SENTINEL' },
        { route: '/iot/cameras', icon: 'fa-video-camera', labelKey: 'MENU.CAMERAS', descKey: 'ABOUT.FEAT_CAMERAS' },
        { route: '/iot/proxy', icon: 'fa-server', labelKey: 'MENU.IOT_PROXY', descKey: 'ABOUT.FEAT_IOT_PROXY' },
        { route: '/tools/security-scan', icon: 'fa-search', labelKey: 'MENU.WORLD_SECURITY_SCAN', descKey: 'ABOUT.FEAT_SECURITY' }
      ]
    },
    {
      titleKey: 'MENU.MATH',
      links: [
        { route: '/tools/calculator', icon: 'fa-calculator', labelKey: 'MENU.CALCULATOR', descKey: 'ABOUT.FEAT_CALCULATOR' },
        { route: '/tools/cern', icon: 'fa-flask', labelKey: 'MENU.CERN', descKey: 'ABOUT.FEAT_CERN', logoSrc: 'assets/images/cern-mark.svg' },
        { route: '/tools/chimie', icon: 'fa-flask', labelKey: 'MENU.CHIMIE', descKey: 'ABOUT.FEAT_CHIMIE' },
        { route: '/tools/code', icon: 'fa-code', labelKey: 'MENU.CODE', descKey: 'ABOUT.FEAT_CODE' }
      ]
    },
    {
      titleKey: 'MENU.TOOLS',
      links: [
        { route: '/tools/horloge', icon: 'fa-clock-o', labelKey: 'MENU.HORLOGE', descKey: 'ABOUT.FEAT_HORLOGE', logoSrc: 'assets/images/menu-clock.svg' },
        { route: '/tools/apk', icon: 'fa-android', labelKey: 'MENU.APK_DOWNLOAD', descKey: 'ABOUT.FEAT_APK' },
        { route: '/tools/pdf-converter', icon: 'fa-file-pdf-o', labelKey: 'MENU.PDF_CONVERTER', descKey: 'ABOUT.FEAT_PDF' },
        { route: '/tools/ods-editor', icon: 'fa-table', labelKey: 'MENU.ODS_EDITOR', descKey: 'ABOUT.FEAT_ODS' },
        { route: '/system', icon: 'fa-cog', labelKey: 'MENU.SYSTEM', descKey: 'ABOUT.FEAT_SYSTEM', adminOnly: true },
        { route: '/tools/journaux', icon: 'fa-file-text-o', labelKey: 'MENU.SERVER_LOGS', descKey: 'ABOUT.FEAT_SERVER_LOGS', adminOnly: true },
        { route: '/tools/pattool-parameters', icon: 'fa-sliders', labelKey: 'MENU.PATTOOL_PARAMETERS', descKey: 'ABOUT.FEAT_PARAMETERS' }
      ]
    }
  ];

  get featureLinks(): AboutFeatureLink[] {
    return this.featureGroups.flatMap((group) => group.links);
  }

  readonly streamingSteps: Array<{ icon: string; titleKey: string; descKey: string }> = [
    { icon: 'fa-info-circle', titleKey: 'ABOUT.STREAMING_ARCHITECTURE', descKey: 'ABOUT.STREAMING_ARCHITECTURE_DESC' },
    { icon: 'fa-server', titleKey: 'ABOUT.STREAMING_BACKEND', descKey: 'ABOUT.STREAMING_BACKEND_DESC' },
    { icon: 'fa-desktop', titleKey: 'ABOUT.STREAMING_FRONTEND', descKey: 'ABOUT.STREAMING_FRONTEND_DESC' },
    { icon: 'fa-check-circle', titleKey: 'ABOUT.STREAMING_BENEFITS', descKey: 'ABOUT.STREAMING_BENEFITS_DESC' },
    { icon: 'fa-lightbulb-o', titleKey: 'ABOUT.STREAMING_APPROACH', descKey: 'ABOUT.STREAMING_APPROACH_DESC' }
  ];

  copyFeedback = '';
  private copyTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly keycloak: KeycloakService) {
    this.swaggerUrl = this.buildSwaggerUrl(environment.API_URL);
    this.keycloakDevUrl = this.normalizeKeycloakAdminUrl(environment.keykloakBaseUrl);
  }

  visibleLinks(group: AboutFeatureGroup): AboutFeatureLink[] {
    return group.links.filter((link) => !link.adminOnly || this.keycloak.hasAdminRole());
  }

  setTab(tab: AboutTab): void {
    this.activeTab = tab;
  }

  openFeature(feat: AboutFeatureLink, event: Event): void {
    if (feat.action !== 'trace-viewer') {
      return;
    }
    event.preventDefault();
    window.dispatchEvent(new Event('pat-open-map-trace-viewer'));
  }

  get resourceLinks(): AboutExternalLink[] {
    return [
      {
        url: this.swaggerUrl,
        icon: 'fa-book',
        labelKey: 'ABOUT.SWAGGER_DOCS',
        descKey: 'ABOUT.API_DESC',
        external: true
      },
      {
        url: this.keycloakDevUrl,
        icon: 'fa-cog',
        labelKey: 'ABOUT.DEV_ADMIN',
        descKey: 'ABOUT.KEYCLOAK_DESC',
        external: true
      },
      {
        url: this.keycloakProdUrl,
        icon: 'fa-globe',
        labelKey: 'ABOUT.PROD_ADMIN',
        descKey: 'ABOUT.KEYCLOAK_DESC',
        external: true
      },
      {
        url: this.mongoAtlasUrl,
        icon: 'fa-database',
        labelKey: 'ABOUT.MONGODB_ATLAS',
        descKey: 'ABOUT.MONGODB_DESC',
        external: true
      },
      {
        url: this.githubFront,
        icon: 'fa-github',
        labelKey: 'ABOUT.FRONT_END',
        descKey: 'ABOUT.GITHUB_DESC',
        external: true
      },
      {
        url: this.githubBack,
        icon: 'fa-github',
        labelKey: 'ABOUT.BACK_END',
        descKey: 'ABOUT.GITHUB_DESC',
        external: true
      },
      {
        url: this.authorSite,
        icon: 'fa-external-link',
        labelKey: 'ABOUT.AUTHOR_SITE',
        descKey: 'ABOUT.DESIGNED_BY',
        external: true
      }
    ];
  }

  async copyText(value: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(value);
      this.showCopyFeedback('ABOUT.COPY_OK');
    } catch {
      this.showCopyFeedback('ABOUT.COPY_FAIL');
    }
  }

  private showCopyFeedback(key: string): void {
    this.copyFeedback = key;
    if (this.copyTimer) {
      clearTimeout(this.copyTimer);
    }
    this.copyTimer = setTimeout(() => {
      this.copyFeedback = '';
      this.copyTimer = null;
    }, 2000);
  }

  private buildSwaggerUrl(apiUrl: string): string {
    const trimmed = (apiUrl || '').replace(/\/api\/?$/i, '').replace(/\/$/, '');
    if (!trimmed || trimmed.startsWith('/')) {
      return '/swagger-ui.html';
    }
    return `${trimmed}/swagger-ui.html`;
  }

  private normalizeKeycloakAdminUrl(base: string): string {
    const raw = (base || '').replace(/\/$/, '');
    if (!raw) {
      return 'http://localhost:8080';
    }
    // Admin console is typically at /auth or host root; strip trailing /auth for console home
    return raw.replace(/\/auth$/i, '') || raw;
  }
}
