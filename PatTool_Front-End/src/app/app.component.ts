import { Component, ElementRef, OnInit, AfterViewInit, ViewChild, HostListener, TemplateRef, ChangeDetectorRef, ApplicationRef, Type } from '@angular/core';
import { of, Subscription } from 'rxjs';
import { take, catchError, filter } from 'rxjs/operators';
import { CommonModule } from '@angular/common';
import { RouterModule, Router, NavigationEnd } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { TranslateModule, TranslateService, LangChangeEvent } from '@ngx-translate/core';
import { KeycloakService } from './keycloak/keycloak.service';
import { NgbModule, NgbModal, NgbModalRef, ModalDismissReasons } from '@ng-bootstrap/ng-bootstrap';
import { DomSanitizer, SafeResourceUrl } from '@angular/platform-browser';
import { Member } from './model/member';
import { MembersService } from './services/members.service';
import { CommonvaluesService } from './services/commonvalues.service';
import { environment } from '../environments/environment';
import { FileService } from './services/file.service';
import * as piexif from 'piexifjs';
import { FriendsService } from './services/friends.service';
import { NewsTickerComponent } from './news/news-ticker/news-ticker.component';
import { NewsTickerService } from './services/news-ticker.service';
import { CurrencyTickerComponent } from './currency-converter/currency-ticker/currency-ticker.component';
import { CurrencyTickerService } from './services/currency-ticker.service';
import { StockTickerComponent } from './stock-exchange/stock-ticker/stock-ticker.component';
import { StockTickerService } from './services/stock-ticker.service';
import { AssistantDrawerComponent } from './shared/assistant-drawer/assistant-drawer.component';
import { TvFloatingPlayerComponent } from './tv-watcher/tv-floating-player.component';
import { RadioFloatingPlayerComponent } from './radio-watcher/radio-floating-player.component';
import { ArchiveFloatingPlayerComponent } from './archive-watcher/archive-floating-player.component';
import { YoutubeFloatingPlayerComponent } from './youtube-watcher/youtube-floating-player.component';
import { DeezerFloatingPlayerComponent } from './deezer-watcher/deezer-floating-player.component';
import { GlobeIssNowService } from './services/globe-iss-now.service';
import { MongoHealthService, MongoHealthStatus } from './services/mongodb-health.service';
import { LastRouteService } from './services/last-route.service';
import { isBrowserOffline } from './shared/browser-offline.util';
import { BackgroundPlaybackService } from './services/background-playback.service';
import { GpsRecordingService } from './services/gps-recording.service';
import { TraceViewerModalComponent } from './shared/trace-viewer-modal/trace-viewer-modal.component';
import { GpsOfflinePackComponent } from './shared/gps-offline-pack.component';
import { ApiService, AstroGroundPosition, UserAppParameter } from './services/api.service';
import { collapseMediaSkinParameters } from './services/media-skin';
import { buildIssTopViewIconDataUrl } from './shared/globe-iss-icon.util';
import { NativeSelectSheetService } from './shared/native-select-sheet.service';
import { UserInfoModalService } from './services/user-info-modal.service';
import { CalculatorModalService } from './services/calculator-modal.service';
import { HomeDashboardCacheService } from './home/home-dashboard-cache.service';
import { PositionService } from './services/position.service';

type UserInfoTabId = 'profile' | 'account' | 'tv' | 'news' | 'globe' | 'meteo' | 'assistant' | 'other';

interface UserInfoTabDef {
    id: UserInfoTabId;
    labelKey: string;
    icon: string;
    count?: number;
}

interface NavRouteMenuItem {
    routerLink?: unknown[];
    /** Opens the trace viewer instead of navigating. */
    action?: 'trace-viewer' | 'calculator';
    icon: string;
    labelKey: string;
    /** Optional menu logo (replaces Font Awesome icon when set). */
    logoSrc?: string;
    /** Optional glyph color when no logo is set (brand marks such as Bitcoin). */
    iconColor?: string;
    authOnly?: boolean;
    adminOnly?: boolean;
    /** Entrée visible sans rôle IoT (ex. scan sécurité), tant que les autres filtres passent. */
    visibleWithoutIotRole?: boolean;
}

type DocMenuEntry =
  | { kind: 'header'; labelKey: string }
  | {
      kind: 'page';
      page: string;
      /** Section id without the -fr / -en suffix. */
      anchor?: string;
      icon: string;
      labelKey: string;
      logoSrc?: string;
    };

type ToolsMenuRow =
  | ({ kind: 'route' } & NavRouteMenuItem)
  | { kind: 'upload'; icon: string; labelKey: string; logoSrc?: string }
  | { kind: 'share'; icon: string; labelKey: string; logoSrc?: string }
  | { kind: 'doc-submenu' }
  | { kind: 'lang-submenu' };

type GeoWorldMenuRow =
  | ({ kind: 'route' } & NavRouteMenuItem)
  | { kind: 'sky-submenu'; labelKey: string };

type GeoEarthMenuRow =
  | ({ kind: 'route' } & NavRouteMenuItem)
  | { kind: 'other-submenu'; labelKey: string };

/** Mongo featureKey → i18n label (USERINFO.PARAM_LABELS.*). */
const USER_PARAM_LABEL_KEYS: Record<string, string> = {
    'app.last-route': 'USERINFO.PARAM_LABELS.APP_LAST_ROUTE',
    'assistant.routing': 'USERINFO.PARAM_LABELS.ASSISTANT_ROUTING',
    'tv.favorites': 'USERINFO.PARAM_LABELS.TV_FAVORITES',
    'tv.last-channel': 'USERINFO.PARAM_LABELS.TV_LAST_CHANNEL',
    'media.skin': 'USERINFO.PARAM_LABELS.MEDIA_SKIN',
    'radio.last-station': 'USERINFO.PARAM_LABELS.RADIO_LAST_STATION',
    'webcam.favorites': 'USERINFO.PARAM_LABELS.WEBCAM_FAVORITES',
    'webcam.last': 'USERINFO.PARAM_LABELS.WEBCAM_LAST',
    'archive.recent': 'USERINFO.PARAM_LABELS.ARCHIVE_RECENT',
    'archive.audioPlaylist': 'USERINFO.PARAM_LABELS.ARCHIVE_AUDIO_PLAYLIST',
    'globe.flight.tracking': 'USERINFO.PARAM_LABELS.GLOBE_FLIGHT_TRACKING',
    'globe.iss.alert': 'USERINFO.PARAM_LABELS.GLOBE_ISS_ALERT',
    'globe.iss.compass.calibration': 'USERINFO.PARAM_LABELS.GLOBE_ISS_COMPASS',
    'globe.astro.last-target': 'USERINFO.PARAM_LABELS.GLOBE_ASTRO_LAST_TARGET',
    'globe.astro.finder-trail': 'USERINFO.PARAM_LABELS.GLOBE_ASTRO_FINDER_TRAIL',
    'globe.astro.max-magnitude': 'USERINFO.PARAM_LABELS.GLOBE_ASTRO_MAX_MAGNITUDE',
    'globe.astro.align-cue': 'USERINFO.PARAM_LABELS.GLOBE_ASTRO_ALIGN_CUE',
    'globe.astro.ticker': 'USERINFO.PARAM_LABELS.GLOBE_ASTRO_TICKER',
    'globe.satellite.overlays': 'USERINFO.PARAM_LABELS.GLOBE_SATELLITE_OVERLAYS',
    'globe.iss.compass.heading-mode': 'USERINFO.PARAM_LABELS.GLOBE_ISS_HEADING_MODE',
    'gps.follow-user': 'USERINFO.PARAM_LABELS.GPS_FOLLOW_USER',
    'clock.preferences': 'USERINFO.PARAM_LABELS.CLOCK_PREFERENCES',
    'gps.slope-coef': 'USERINFO.PARAM_LABELS.GPS_SLOPE_COEF',
    'news.ticker': 'USERINFO.PARAM_LABELS.NEWS_TICKER',
    'news.source': 'USERINFO.PARAM_LABELS.NEWS_SOURCE',
    'tv.filter-preferences': 'USERINFO.PARAM_LABELS.TV_FILTER_PREFERENCES',
    'radio.favorites': 'USERINFO.PARAM_LABELS.RADIO_FAVORITES',
    'meteofrance.forecast.horizon': 'USERINFO.PARAM_LABELS.METEO_FORECAST_HORIZON',
    'meteofrance.forecast.step': 'USERINFO.PARAM_LABELS.METEO_FORECAST_STEP',
    'meteofrance.forecast.cache': 'USERINFO.PARAM_LABELS.METEO_FORECAST_CACHE',
    'meteofrance.temperature.cache': 'USERINFO.PARAM_LABELS.METEO_TEMPERATURE_CACHE',
    'meteofrance.history.cache': 'USERINFO.PARAM_LABELS.METEO_HISTORY_CACHE',
    'meteofrance.aromepi.playback.prefetch': 'USERINFO.PARAM_LABELS.METEO_AROMEPI_PREFETCH',
    'trace.viewer': 'USERINFO.PARAM_LABELS.TRACE_VIEWER',
    'telegram.connection': 'USERINFO.PARAM_LABELS.TELEGRAM_CONNECTION',
    'telegram.inbox': 'USERINFO.PARAM_LABELS.TELEGRAM_INBOX'
};

/** Icon color for the Map badge: dark ink on a light skin hue, white otherwise. */
function mapBadgeForeground(accent: string): string {
    const rgb = parseCssColor(accent);
    if (!rgb) {
        return '#fff';
    }
    const lin = (channel: number) => {
        const s = channel / 255;
        return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
    };
    const luminance = 0.2126 * lin(rgb[0]) + 0.7152 * lin(rgb[1]) + 0.0722 * lin(rgb[2]);
    return luminance > 0.42 ? '#1a1208' : '#fff';
}

function parseCssColor(value: string): [number, number, number] | null {
    const v = value.trim();
    const hex = v.match(/^#([0-9a-f]{3,8})$/i);
    if (hex) {
        let h = hex[1];
        if (h.length === 3 || h.length === 4) {
            h = h.slice(0, 3).split('').map((c) => c + c).join('');
        } else if (h.length === 8) {
            h = h.slice(0, 6);
        }
        if (h.length !== 6) {
            return null;
        }
        return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
    }
    const rgb = v.match(/^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/i);
    if (!rgb) {
        return null;
    }
    return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])];
}

@Component({
    selector: 'app-root',
    templateUrl: './app.component.html',
    styleUrls: ['./app.component.css'],
    standalone: true,
    imports: [CommonModule, RouterModule, FormsModule, TranslateModule, NgbModule, NewsTickerComponent, CurrencyTickerComponent, StockTickerComponent, AssistantDrawerComponent, TvFloatingPlayerComponent, RadioFloatingPlayerComponent, ArchiveFloatingPlayerComponent, YoutubeFloatingPlayerComponent, DeezerFloatingPlayerComponent, TraceViewerModalComponent, GpsOfflinePackComponent]
})
export class AppComponent implements OnInit, AfterViewInit {

    @ViewChild('usercontent') usercontent!: TemplateRef<any>;
    @ViewChild('doccontent') doccontent!: TemplateRef<any>;
    @ViewChild('calculatorcontent') calculatorcontent!: TemplateRef<any>;
    @ViewChild(TraceViewerModalComponent) mapTraceViewer?: TraceViewerModalComponent;

    public user: Member = new Member("", "", "", "", "", [], "");
    public userRoles: string[] = []; // User roles from Keycloak
    public isLoadingRoles: boolean = false; // Loading state for roles
    /** Active tab inside the user-info modal. */
    public userInfoTab: UserInfoTabId = 'profile';
    /** Home title uses the cabinet skin. The Pattool navbar title does not. */
    public userInfoSkinned = false;
    public userAppParameters: UserAppParameter[] = [];
    public isLoadingUserParams = false;
    public userParamsError = '';
    public userParamExpandedKey: string | null = null;
    /** Brief feedback after copying a user-info field (i18n key or empty). */
    public userInfoCopyFeedback = '';
    private userInfoCopyTimer: ReturnType<typeof setTimeout> | null = null;
    /** Filter Mongo appParameters: all | JWT sub | preferred_username. */
    public userParamsOwnerFilter: 'all' | 'sub' | 'username' = 'all';
    public astroGroundPositions: AstroGroundPosition[] = [];
    public isLoadingGroundPositions = false;
    private userParamsSub?: Subscription;
    private groundPositionsSub?: Subscription;
    /** Cached tab strip — avoid new object identities each CD (breaks clicks with *ngFor). */
    private userInfoTabsCache: UserInfoTabDef[] = [
        { id: 'profile', labelKey: 'USERINFO.TAB_PROFILE', icon: 'fa-user' },
        { id: 'account', labelKey: 'USERINFO.TAB_ACCOUNT', icon: 'fa-id-badge' }
    ];
    private userInfoTabsCacheKey = '';
    public hasIotRole: boolean = false; // Check if user has Iot role for menu visibility
    public selectedFiles: File[] = [];
    public fileInfoMap: Map<string, { originalSize: number; compressedSize?: number; isCompressed: boolean }> = new Map();
    public resultSaveOndisk: string = "";
    /** Minimal chrome for the detached TV pop-out window. */
    public tvPopoutMode = false;
    /** Re-reads the routed page skin when its host class changes (radio / TV style picker). */
    private pageWashHost: HTMLElement | null = null;
    private pageWashObserver: MutationObserver | null = null;
    public isMenuCollapsed = true;
    public isLoading: boolean = false;
    public showEventsDropdown: boolean = false;
    public showToolsDropdown: boolean = false;
    public showLinksDropdown: boolean = false;
    public showIotDropdown: boolean = false;
    public showApiDropdown: boolean = false;
    public showOrganisationDropdown: boolean = false;
    public showMathDropdown: boolean = false;
    public showFinanceDropdown: boolean = false;
    public showMediaDropdown: boolean = false;
    public showLanguageSubmenu: boolean = false;
    public showDocumentationSubmenu: boolean = false;
    /** Sous-menu Astronomie (Ciel, éclipses, NASA, Gaia, système solaire, univers futur). */
    public showSkySubmenu: boolean = false;
    /** Sous-menu Autres (Relief finder, Électricité, Détection d’erreur). */
    public showOtherSubmenu: boolean = false;
    public isDragOver: boolean = false;
    public compressImages: boolean = true; // Toggle for image compression (enabled by default)
    public isCompressing: boolean = false; // Track if compression is in progress
    public compressionStatus: string = ""; // Status message for compression
    public compressionProgress: { current: number; total: number; fileName: string } | null = null; // Compression progress
    public uploadProgress: { current: number; total: number; fileName: string } | null = null; // Upload progress
    public uploadResults: { success: number; failed: number; errors: string[] } = { success: 0, failed: 0, errors: [] }; // Upload results
    public fileUploadStatus: Map<string, { status: 'pending' | 'compressing' | 'uploading' | 'completed' | 'failed', fileName: string }> = new Map(); // Per-file upload status
    
    // Helper method to get file upload status as array for template
    getFileUploadStatusArray(): Array<{ key: string; value: { status: 'pending' | 'compressing' | 'uploading' | 'completed' | 'failed', fileName: string } }> {
        return Array.from(this.fileUploadStatus.entries()).map(([key, value]) => ({ key, value }));
    }
    public filePreviewUrls: Map<string, string> = new Map(); // Store preview URLs for images

    /** Pending incoming friend requests count (login prompt). */
    public pendingFriendRequestCount = 0;
    /** True after the first pending-requests check this session (avoids duplicate HTTP). */
    private friendRequestsPendingCheckStarted = false;
    /** User dismissed the banner or opened Friends from it. */
    private friendRequestsBannerDismissed = false;
    
    // Share files properties
    public shareFiles: File[] = []; // Files to share
    public shareFilePreviewUrls: Map<string, string> = new Map(); // Store preview URLs for share images
    public shareFileInfoMap: Map<string, { originalSize: number; compressedSize?: number; isCompressed: boolean }> = new Map(); // Share file info
    public isSharing: boolean = false; // Track if sharing is in progress
    public shareStatus: string = ""; // Share status message
    public compressShareImages: boolean = true; // Toggle for image compression when sharing (enabled by default)
    public isCompressingShare: boolean = false; // Track if compression is in progress for sharing
    public shareCompressionProgress: { current: number; total: number; fileName: string } | null = null; // Share compression progress
    
    // Drag functionality for language selector
    public isDragging: boolean = false;
    public dragStartX: number = 0;
    public dragStartY: number = 0;
    public langSelectorRight: number = 0; // 0% du bord droit (collé au bord)
    public langSelectorTop: number = 50; // 50% de la hauteur de l'écran
    private dragMoveRafId: number | null = null; // Throttling for mousemove during drag

    /** True while the global news ticker banner is visible (pushed by NewsTickerService). */
    public newsTickerEnabled: boolean = false;
    /** News page hosts the ticker under the title, so the global fixed banner is hidden. */
    public isNewsRoute = false;
    private navbarOffsetRaf = 0;
    /** True while the global currency-rate ticker banner is visible (pushed by CurrencyTickerService). */
    public currencyTickerEnabled: boolean = false;
    /** True while the global stock-quote ticker banner is visible (pushed by StockTickerService). */
    public stockTickerEnabled: boolean = false;

    /** MongoDB unreachable — global alert modal. */
    public mongodbDownModalOpen = false;
    public mongodbHealthDetail: MongoHealthStatus | null = null;
    private mongodbAlertDismissed = false;
    private mongodbHealthSub: Subscription | null = null;

    /** Menus déroulants : entrées dans un ordre arbitraire, affichage trié par libellé traduit. */
    readonly navEventsRaw: NavRouteMenuItem[] = [
        { routerLink: ['even'], icon: 'fa fa-list', labelKey: 'MENU.EVENTSLIST', logoSrc: 'assets/images/menu-events.svg' },
        { routerLink: ['neweven'], icon: 'fa fa-plus', labelKey: 'MENU.EVENTSCREATION', logoSrc: 'assets/images/menu-plus.svg' },
        { routerLink: ['photos'], icon: 'fa fa-picture-o', labelKey: 'MENU.PHOTOS', logoSrc: 'assets/images/menu-photo.svg' }
    ];
    readonly navLinksRaw: NavRouteMenuItem[] = [
        { routerLink: ['links'], icon: 'fa fa-link', labelKey: 'MENU.LINKS', logoSrc: 'assets/images/menu-link.svg' },
        { routerLink: ['links-admin'], icon: 'fa fa-cog', labelKey: 'MENU.LINKS_ADMINISTRATION', logoSrc: 'assets/images/menu-cog.svg' }
    ];
    readonly navOrganisationRaw: NavRouteMenuItem[] = [
        { routerLink: ['calendrier'], icon: 'fa fa-calendar-check-o', labelKey: 'MENU.CALENDAR', logoSrc: 'assets/images/menu-agenda.svg' },
        { routerLink: ['todolists'], icon: 'fa fa-tasks', labelKey: 'MENU.TODOLISTS', logoSrc: 'assets/images/menu-tasks.svg' },
        { routerLink: ['notes'], icon: 'fa fa-sticky-note', labelKey: 'MENU.NOTES', logoSrc: 'assets/images/menu-note.svg' }
    ];
    /** Terre : outils géo, plus le sous-menu Autres. */
    readonly navGeoLocalRaw: GeoEarthMenuRow[] = [
        {
            kind: 'route',
            routerLink: ['api/meteo-france'],
            icon: 'fa fa-umbrella',
            labelKey: 'MENU.METEO_FRANCE',
            logoSrc: 'assets/images/meteofrance-logo.svg'
        },
        { kind: 'route', routerLink: ['api/openweathermap'], icon: 'fa fa-cloud', labelKey: 'MENU.POSITION_METEO', logoSrc: 'assets/images/openweathermap-logo.svg' },
        { kind: 'route', routerLink: ['api/address-geocode'], icon: 'fa fa-map-marker', labelKey: 'MENU.ADDRESS_TO_MAP', logoSrc: 'assets/images/menu-pin.svg' },
        { kind: 'route', routerLink: ['api/gps-routing'], icon: 'fa fa-road', labelKey: 'MENU.GPS_ROUTING', logoSrc: 'assets/images/menu-road.svg' },
        { kind: 'route', routerLink: ['api/gps'], icon: 'fa fa-location-arrow', labelKey: 'MENU.GPS', logoSrc: 'assets/images/menu-gps.svg' },
        { kind: 'route', routerLink: ['api/gpx-trace'], icon: 'fa fa-map-signs', labelKey: 'MENU.GPX_TRACE', logoSrc: 'assets/images/menu-gpx.svg' },
        { kind: 'route', action: 'trace-viewer', icon: 'fa fa-map', labelKey: 'MENU.MAP_TRACE_VIEWER', logoSrc: 'assets/images/menu-map.svg' },
        { kind: 'route', routerLink: ['api/timezone-converter'], icon: 'fa fa-clock-o', labelKey: 'MENU.TIME_ZONES', logoSrc: 'assets/images/menu-clock.svg' },
        { kind: 'other-submenu', labelKey: 'MENU.OTHER' }
    ];
    /** Relief finder, électricité et détection d’erreur. */
    readonly navGeoLivingRaw: NavRouteMenuItem[] = [
        { routerLink: ['api/vivant'], icon: 'fa fa-leaf', labelKey: 'MENU.LIVING_IDENTIFY', logoSrc: 'assets/images/menu-leaf.svg' }
    ];
    readonly navGeoOtherRaw: NavRouteMenuItem[] = [
        { routerLink: ['tools/relief-finder'], icon: 'fa fa-area-chart', labelKey: 'MENU.RELIEF_FINDER', logoSrc: 'assets/images/relief-mark.svg' },
        { routerLink: ['tools/detection-error'], icon: 'fa fa-crosshairs', labelKey: 'MENU.DETECTION_ERROR', logoSrc: 'assets/images/menu-target.svg' },
        { routerLink: ['api/electricite'], icon: 'fa fa-bolt', labelKey: 'MENU.ELECTRICITE', logoSrc: 'assets/images/menu-bolt.svg' }
    ];
    readonly navMediaRaw: NavRouteMenuItem[] = [
        { routerLink: ['tools/tv-watcher'], icon: 'fa fa-television', labelKey: 'MENU.TV', logoSrc: 'assets/images/menu-tv.svg' },
        { routerLink: ['tools/radio-watcher'], icon: 'fa fa-headphones', labelKey: 'MENU.RADIO', logoSrc: 'assets/images/radio-mark.svg' },
        { routerLink: ['tools/deezer'], icon: 'fa fa-music', labelKey: 'MENU.DEEZER', logoSrc: 'assets/images/deezer-logo.svg' },
        { routerLink: ['tools/book-watcher'], icon: 'fa fa-book', labelKey: 'MENU.BOOK', logoSrc: 'assets/images/menu-book.svg' },
        { routerLink: ['tools/archive-watcher'], icon: 'fa fa-university', labelKey: 'MENU.ARCHIVE', logoSrc: 'assets/images/internet-archive-logo.svg' },
        { routerLink: ['tools/webcam'], icon: 'fa fa-video-camera', labelKey: 'MENU.WEBCAM', logoSrc: 'assets/images/menu-webcam.svg' },
        { routerLink: ['tools/youtube'], icon: 'fa fa-youtube', labelKey: 'MENU.YOUTUBE', logoSrc: 'assets/images/youtube-logo.svg' },
        { routerLink: ['tools/tmdb'], icon: 'fa fa-film', labelKey: 'MENU.TMDB', logoSrc: 'assets/images/tmdb-mark.svg' },
        { routerLink: ['tools/telegram'], icon: 'fa fa-telegram', labelKey: 'MENU.TELEGRAM', logoSrc: 'assets/images/telegram-logo.svg' },
        { routerLink: ['tools/video-montage'], icon: 'fa fa-film', labelKey: 'MENU.VIDEO_MONTAGE', logoSrc: 'assets/images/menu-montage.svg' },
        { routerLink: ['api/news'], icon: 'fa fa-newspaper-o', labelKey: 'MENU.NEWS', logoSrc: 'assets/images/menu-news.svg' },
        { routerLink: ['api/wiki'], icon: 'fa fa-wikipedia-w', labelKey: 'MENU.WIKI', logoSrc: 'assets/images/wikipedia-logo.svg' }
    ];
    readonly navFinanceRaw: NavRouteMenuItem[] = [
        { routerLink: ['api/currency-converter'], icon: 'fa fa-money', labelKey: 'MENU.CURRENCY_CONVERTER', logoSrc: 'assets/images/menu-money.svg' },
        { routerLink: ['api/stock-exchange'], icon: 'fa fa-line-chart', labelKey: 'MENU.STOCK_EXCHANGE', logoSrc: 'assets/images/menu-chart.svg' },
        { routerLink: ['api/cryptos'], icon: 'fa fa-bitcoin', labelKey: 'MENU.CRYPTOS', logoSrc: 'assets/images/menu-bitcoin.svg' }
    ];
    readonly navJeuxArgentRaw: NavRouteMenuItem[] = [
        { routerLink: ['tools/loto'], icon: 'fa fa-trophy', labelKey: 'MENU.LOTTO', logoSrc: 'assets/images/loto-mark.svg' },
        { routerLink: ['tools/euromillions'], icon: 'fa fa-star', labelKey: 'MENU.EUROMILLIONS', logoSrc: 'assets/images/euromillions-mark.svg' }
    ];
    readonly navFoncierRaw: NavRouteMenuItem[] = [
        { routerLink: ['api/foncier'], icon: 'fa fa-building', labelKey: 'MENU.FONCIER', logoSrc: 'assets/images/menu-building.svg' },
        { routerLink: ['api/foncier-suisse'], icon: 'fa fa-flag', labelKey: 'MENU.FONCIER_SUISSE', logoSrc: 'assets/images/swiss-flag.svg' }
    ];
    readonly navArtisansRaw: NavRouteMenuItem[] = [
        { routerLink: ['iot/artisans'], icon: 'fa fa-wrench', labelKey: 'MENU.ARTISANS_COMMERCES', logoSrc: 'assets/images/menu-artisan.svg' }
    ];
    /** Entrées directes du menu Espace, plus le sous-menu Astronomie. */
    readonly navGeoWorldRowsRaw: GeoWorldMenuRow[] = [
        { kind: 'route', routerLink: ['tools/world-globe'], icon: 'fa fa-map', labelKey: 'MENU.WORLD_GLOBE' },
        { kind: 'route', routerLink: ['tools/astro-compass'], icon: 'fa fa-binoculars', labelKey: 'MENU.ASTRO_COMPASS', logoSrc: 'assets/images/menu-binoculars.svg' },
        { kind: 'route', routerLink: ['tools/nord'], icon: 'fa fa-compass', labelKey: 'MENU.NORD', logoSrc: 'assets/images/menu-compass.svg' },
        { kind: 'route', routerLink: ['tools/direction'], icon: 'fa fa-crosshairs', labelKey: 'MENU.DIRECTION', logoSrc: 'assets/images/menu-calibrate.svg' },
        { kind: 'sky-submenu', labelKey: 'MENU.ASTRONOMY' }
    ];
    /** Ciel, éclipses, NASA, Gaia, système solaire, univers futur et espace-temps. */
    readonly navGeoSkyRaw: NavRouteMenuItem[] = [
        { routerLink: ['tools/solar-system'], icon: 'fa fa-sun-o', labelKey: 'MENU.SOLAR_SYSTEM', logoSrc: 'assets/images/menu-sun.svg' },
        { routerLink: ['tools/ciel'], icon: 'fa fa-star', labelKey: 'MENU.SKY', logoSrc: 'assets/images/menu-sky.svg' },
        { routerLink: ['tools/univers-futur'], icon: 'fa fa-hourglass-half', labelKey: 'MENU.FUTURE_UNIVERSE', logoSrc: 'assets/images/menu-universe.svg' },
        { routerLink: ['tools/espace-temps'], icon: 'fa fa-th', labelKey: 'MENU.SPACETIME', logoSrc: 'assets/images/menu-spacetime.svg' },
        { routerLink: ['tools/eclipse'], icon: 'fa fa-moon-o', labelKey: 'MENU.ECLIPSE', logoSrc: 'assets/images/eclipse-mark.svg' },
        { routerLink: ['tools/nasa'], icon: 'fa fa-rocket', labelKey: 'MENU.NASA', logoSrc: 'assets/images/nasa-meatball.svg' },
        { routerLink: ['tools/gaia'], icon: 'fa fa-star', labelKey: 'MENU.GAIA', logoSrc: 'assets/images/gaia-mark.svg' }
    ];
    readonly navIotRaw: NavRouteMenuItem[] = [
        { routerLink: ['iot'], icon: 'fa fa-home', labelKey: 'MENU.IOT_HOME', logoSrc: 'assets/images/menu-home.svg' },
        { routerLink: ['iot/local-network'], icon: 'fa fa-sitemap', labelKey: 'MENU.LOCAL_NETWORK', adminOnly: true, logoSrc: 'assets/images/menu-network.svg' },
        { routerLink: ['iot/network-sentinel'], icon: 'fa fa-shield', labelKey: 'MENU.NETWORK_SENTINEL', adminOnly: true, visibleWithoutIotRole: true, logoSrc: 'assets/images/menu-shield.svg' },
        { routerLink: ['iot/cameras'], icon: 'fa fa-video-camera', labelKey: 'MENU.CAMERAS', logoSrc: 'assets/images/menu-webcam.svg' },
        { routerLink: ['iot/proxy'], icon: 'fa fa-server', labelKey: 'MENU.IOT_PROXY', logoSrc: 'assets/images/menu-server.svg' },
        {
            routerLink: ['tools/security-scan'],
            icon: 'fa fa-search',
            labelKey: 'MENU.WORLD_SECURITY_SCAN',
            authOnly: true,
            visibleWithoutIotRole: true,
            logoSrc: 'assets/images/menu-scan.svg'
        }
    ];
    readonly navMathRaw: NavRouteMenuItem[] = [
        { action: 'calculator', icon: 'fa fa-calculator', labelKey: 'MENU.CALCULATOR', logoSrc: 'assets/images/menu-calc.svg' },
        { routerLink: ['tools/cern'], icon: 'fa fa-flask', labelKey: 'MENU.CERN', logoSrc: 'assets/images/cern-mark.svg' },
        { routerLink: ['tools/chimie'], icon: 'fa fa-flask', labelKey: 'MENU.CHIMIE', logoSrc: 'assets/images/menu-flask.svg' },
        { routerLink: ['tools/code'], icon: 'fa fa-code', labelKey: 'MENU.CODE', logoSrc: 'assets/images/menu-code.svg' }
    ];
    readonly toolsMenuRowsRaw: ToolsMenuRow[] = [
        { kind: 'route', routerLink: ['tools/horloge'], icon: 'fa fa-clock-o', labelKey: 'MENU.HORLOGE', logoSrc: 'assets/images/menu-clock.svg' },
        { kind: 'route', routerLink: ['friends'], icon: 'fa fa-users', labelKey: 'MENU.FRIENDS', logoSrc: 'assets/images/menu-friends.svg' },
        { kind: 'route', routerLink: ['results'], icon: 'fa fa-whatsapp', labelKey: 'MENU.RESULTS', logoSrc: 'assets/images/whatsapp-logo.svg' },
        { kind: 'route', routerLink: ['tools/apk'], icon: 'fa fa-android', labelKey: 'MENU.APK_DOWNLOAD', logoSrc: 'assets/images/menu-android.svg' },
        { kind: 'route', routerLink: ['tools/pdf-converter'], icon: 'fa fa-file-pdf-o', labelKey: 'MENU.PDF_CONVERTER', logoSrc: 'assets/images/menu-pdf.svg' },
        { kind: 'route', routerLink: ['tools/ods-editor'], icon: 'fa fa-table', labelKey: 'MENU.ODS_EDITOR', logoSrc: 'assets/images/menu-sheet.svg' },
        { kind: 'route', routerLink: ['system'], icon: 'fa fa-cog', labelKey: 'MENU.SYSTEM', authOnly: true, adminOnly: true, logoSrc: 'assets/images/menu-cog.svg' },
        { kind: 'route', routerLink: ['tools/journaux'], icon: 'fa fa-file-text-o', labelKey: 'MENU.SERVER_LOGS', authOnly: true, adminOnly: true, logoSrc: 'assets/images/menu-doc.svg' },
        { kind: 'route', routerLink: ['tools/pattool-parameters'], icon: 'fa fa-sliders', labelKey: 'MENU.PATTOOL_PARAMETERS', authOnly: true, logoSrc: 'assets/images/menu-sliders.svg' },
        { kind: 'route', routerLink: ['maps'], icon: 'fa fa-map', labelKey: 'MENU.MAPS', logoSrc: 'assets/images/menu-map.svg' },
        { kind: 'upload', icon: 'fa fa-cloud-upload', labelKey: 'UPLOADFILE.MENU', logoSrc: 'assets/images/menu-upload.svg' },
        { kind: 'share', icon: 'fa fa-share-alt', labelKey: 'SHAREFILE.MENU', logoSrc: 'assets/images/menu-share.svg' },
        { kind: 'route', routerLink: ['sos'], icon: 'fa fa-life-ring', labelKey: 'MENU.SOS' },
        { kind: 'doc-submenu' },
        { kind: 'lang-submenu' }
    ];
    /** Outils → Documentation : une entrée par page, groupée comme les menus. Le texte de la page est FR ou EN. */
    readonly docMenuRaw: DocMenuEntry[] = [
        { kind: 'page', page: 'overview', icon: 'fa fa-book', labelKey: 'MENU.DOC_OVERVIEW', logoSrc: 'assets/images/menu-doc.svg' },
        { kind: 'page', page: 'overview', anchor: 'accueil', icon: 'fa fa-home', labelKey: 'HOME.DASHBOARD.TITLE', logoSrc: 'assets/images/menu-home.svg' },
        { kind: 'page', page: 'assistant', icon: 'fa fa-magic', labelKey: 'MENU.DOC_ASSISTANT', logoSrc: 'assets/images/menu-magic.svg' },
        { kind: 'header', labelKey: 'MENU.EVENTS' },
        { kind: 'page', page: 'activities', anchor: 'liste', icon: 'fa fa-list', labelKey: 'MENU.EVENTSLIST', logoSrc: 'assets/images/menu-events.svg' },
        { kind: 'page', page: 'activities', anchor: 'creation', icon: 'fa fa-plus', labelKey: 'MENU.EVENTSCREATION', logoSrc: 'assets/images/menu-plus.svg' },
        { kind: 'page', page: 'activities', anchor: 'mur', icon: 'fa fa-picture-o', labelKey: 'MENU.PHOTOS', logoSrc: 'assets/images/menu-photo.svg' },
        { kind: 'page', page: 'slideshow', icon: 'fa fa-picture-o', labelKey: 'MENU.SLIDESHOW_DOCUMENTATION', logoSrc: 'assets/images/menu-photo.svg' },
        { kind: 'header', labelKey: 'MENU.LINKS' },
        { kind: 'page', page: 'monde', anchor: 'liens', icon: 'fa fa-link', labelKey: 'MENU.LINKS', logoSrc: 'assets/images/menu-link.svg' },
        { kind: 'page', page: 'monde', anchor: 'liens', icon: 'fa fa-cog', labelKey: 'MENU.LINKS_ADMINISTRATION', logoSrc: 'assets/images/menu-cog.svg' },
        { kind: 'header', labelKey: 'MENU.ORGANISATION' },
        { kind: 'page', page: 'organisation', anchor: 'agenda', icon: 'fa fa-calendar-check-o', labelKey: 'MENU.CALENDAR', logoSrc: 'assets/images/menu-agenda.svg' },
        { kind: 'page', page: 'organisation', anchor: 'taches', icon: 'fa fa-tasks', labelKey: 'MENU.TODOLISTS', logoSrc: 'assets/images/menu-tasks.svg' },
        { kind: 'page', page: 'organisation', anchor: 'notes', icon: 'fa fa-sticky-note', labelKey: 'MENU.NOTES', logoSrc: 'assets/images/menu-note.svg' },
        { kind: 'header', labelKey: 'MENU.GEO' },
        { kind: 'page', page: 'monde', anchor: 'globe', icon: 'fa fa-map', labelKey: 'MENU.WORLD_GLOBE', logoSrc: 'assets/images/menu-globe.svg' },
        { kind: 'page', page: 'monde', anchor: 'viseur', icon: 'fa fa-binoculars', labelKey: 'MENU.ASTRO_COMPASS', logoSrc: 'assets/images/menu-binoculars.svg' },
        { kind: 'page', page: 'monde', anchor: 'boussole', icon: 'fa fa-compass', labelKey: 'MENU.NORD', logoSrc: 'assets/images/menu-compass.svg' },
        { kind: 'page', page: 'monde', anchor: 'calibrage', icon: 'fa fa-crosshairs', labelKey: 'MENU.DIRECTION', logoSrc: 'assets/images/menu-calibrate.svg' },
        { kind: 'page', page: 'monde', anchor: 'solaire', icon: 'fa fa-sun-o', labelKey: 'MENU.SOLAR_SYSTEM', logoSrc: 'assets/images/menu-sun.svg' },
        { kind: 'page', page: 'monde', anchor: 'ciel', icon: 'fa fa-star', labelKey: 'MENU.SKY', logoSrc: 'assets/images/menu-sky.svg' },
        { kind: 'page', page: 'monde', anchor: 'univers', icon: 'fa fa-hourglass-half', labelKey: 'MENU.FUTURE_UNIVERSE', logoSrc: 'assets/images/menu-universe.svg' },
        { kind: 'page', page: 'monde', anchor: 'espace-temps', icon: 'fa fa-th', labelKey: 'MENU.SPACETIME', logoSrc: 'assets/images/menu-spacetime.svg' },
        { kind: 'page', page: 'monde', anchor: 'eclipses', icon: 'fa fa-moon-o', labelKey: 'MENU.ECLIPSE', logoSrc: 'assets/images/eclipse-mark.svg' },
        { kind: 'page', page: 'monde', anchor: 'nasa', icon: 'fa fa-rocket', labelKey: 'MENU.NASA', logoSrc: 'assets/images/nasa-meatball.svg' },
        { kind: 'page', page: 'monde', anchor: 'gaia', icon: 'fa fa-star', labelKey: 'MENU.GAIA', logoSrc: 'assets/images/gaia-mark.svg' },
        { kind: 'page', page: 'monde', anchor: 'meteo', icon: 'fa fa-umbrella', labelKey: 'MENU.METEO_FRANCE', logoSrc: 'assets/images/meteofrance-logo.svg' },
        { kind: 'page', page: 'monde', anchor: 'position', icon: 'fa fa-cloud', labelKey: 'MENU.POSITION_METEO', logoSrc: 'assets/images/openweathermap-logo.svg' },
        { kind: 'page', page: 'monde', anchor: 'adresse', icon: 'fa fa-map-marker', labelKey: 'MENU.ADDRESS_TO_MAP', logoSrc: 'assets/images/menu-pin.svg' },
        { kind: 'page', page: 'monde', anchor: 'itineraire', icon: 'fa fa-road', labelKey: 'MENU.GPS_ROUTING', logoSrc: 'assets/images/menu-road.svg' },
        { kind: 'page', page: 'monde', anchor: 'gps', icon: 'fa fa-location-arrow', labelKey: 'MENU.GPS', logoSrc: 'assets/images/menu-gps.svg' },
        { kind: 'page', page: 'monde', anchor: 'gpx', icon: 'fa fa-map-signs', labelKey: 'MENU.GPX_TRACE', logoSrc: 'assets/images/menu-gpx.svg' },
        { kind: 'page', page: 'monde', anchor: 'carte', icon: 'fa fa-map', labelKey: 'MENU.MAP_TRACE_VIEWER', logoSrc: 'assets/images/menu-map.svg' },
        { kind: 'page', page: 'monde', anchor: 'relief', icon: 'fa fa-area-chart', labelKey: 'MENU.RELIEF_FINDER', logoSrc: 'assets/images/relief-mark.svg' },
        { kind: 'page', page: 'monde', anchor: 'detection', icon: 'fa fa-crosshairs', labelKey: 'MENU.DETECTION_ERROR', logoSrc: 'assets/images/menu-target.svg' },
        { kind: 'page', page: 'monde', anchor: 'fuseaux', icon: 'fa fa-clock-o', labelKey: 'MENU.TIME_ZONES', logoSrc: 'assets/images/menu-clock.svg' },
        { kind: 'page', page: 'monde', anchor: 'electricite', icon: 'fa fa-bolt', labelKey: 'MENU.ELECTRICITE', logoSrc: 'assets/images/menu-bolt.svg' },
        { kind: 'page', page: 'monde', anchor: 'vivant', icon: 'fa fa-leaf', labelKey: 'MENU.LIVING_IDENTIFY', logoSrc: 'assets/images/menu-leaf.svg' },
        { kind: 'header', labelKey: 'MENU.TRANSACTIONS' },
        { kind: 'page', page: 'business', anchor: 'devises', icon: 'fa fa-money', labelKey: 'MENU.CURRENCY_CONVERTER', logoSrc: 'assets/images/menu-money.svg' },
        { kind: 'page', page: 'business', anchor: 'bourse', icon: 'fa fa-line-chart', labelKey: 'MENU.STOCK_EXCHANGE', logoSrc: 'assets/images/menu-chart.svg' },
        { kind: 'page', page: 'business', anchor: 'cryptos', icon: 'fa fa-bitcoin', labelKey: 'MENU.CRYPTOS', logoSrc: 'assets/images/menu-bitcoin.svg' },
        { kind: 'page', page: 'math', anchor: 'loto', icon: 'fa fa-trophy', labelKey: 'MENU.LOTTO', logoSrc: 'assets/images/loto-mark.svg' },
        { kind: 'page', page: 'math', anchor: 'eurom', icon: 'fa fa-star', labelKey: 'MENU.EUROMILLIONS', logoSrc: 'assets/images/euromillions-mark.svg' },
        { kind: 'page', page: 'business', anchor: 'foncier', icon: 'fa fa-building', labelKey: 'MENU.FONCIER', logoSrc: 'assets/images/menu-building.svg' },
        { kind: 'page', page: 'business', anchor: 'foncier-suisse', icon: 'fa fa-flag', labelKey: 'MENU.FONCIER_SUISSE', logoSrc: 'assets/images/swiss-flag.svg' },
        { kind: 'page', page: 'business', anchor: 'artisans', icon: 'fa fa-wrench', labelKey: 'MENU.ARTISANS_COMMERCES', logoSrc: 'assets/images/menu-artisan.svg' },
        { kind: 'header', labelKey: 'MENU.MEDIA' },
        { kind: 'page', page: 'media', anchor: 'tv', icon: 'fa fa-television', labelKey: 'MENU.TV', logoSrc: 'assets/images/menu-tv.svg' },
        { kind: 'page', page: 'media', anchor: 'radio', icon: 'fa fa-headphones', labelKey: 'MENU.RADIO', logoSrc: 'assets/images/radio-mark.svg' },
        { kind: 'page', page: 'media', anchor: 'deezer', icon: 'fa fa-music', labelKey: 'MENU.DEEZER', logoSrc: 'assets/images/deezer-logo.svg' },
        { kind: 'page', page: 'media', anchor: 'livres', icon: 'fa fa-book', labelKey: 'MENU.BOOK', logoSrc: 'assets/images/menu-book.svg' },
        { kind: 'page', page: 'media', anchor: 'archive', icon: 'fa fa-university', labelKey: 'MENU.ARCHIVE', logoSrc: 'assets/images/internet-archive-logo.svg' },
        { kind: 'page', page: 'media', anchor: 'webcam', icon: 'fa fa-video-camera', labelKey: 'MENU.WEBCAM', logoSrc: 'assets/images/menu-webcam.svg' },
        { kind: 'page', page: 'media', anchor: 'youtube', icon: 'fa fa-youtube', labelKey: 'MENU.YOUTUBE', logoSrc: 'assets/images/youtube-logo.svg' },
        { kind: 'page', page: 'media', anchor: 'tmdb', icon: 'fa fa-film', labelKey: 'MENU.TMDB', logoSrc: 'assets/images/tmdb-mark.svg' },
        { kind: 'page', page: 'media', anchor: 'telegram', icon: 'fa fa-telegram', labelKey: 'MENU.TELEGRAM', logoSrc: 'assets/images/telegram-logo.svg' },
        { kind: 'page', page: 'media', anchor: 'montage', icon: 'fa fa-film', labelKey: 'MENU.VIDEO_MONTAGE', logoSrc: 'assets/images/menu-montage.svg' },
        { kind: 'page', page: 'media', anchor: 'actus', icon: 'fa fa-newspaper-o', labelKey: 'MENU.NEWS', logoSrc: 'assets/images/menu-news.svg' },
        { kind: 'page', page: 'media', anchor: 'wiki', icon: 'fa fa-wikipedia-w', labelKey: 'MENU.WIKI', logoSrc: 'assets/images/wikipedia-logo.svg' },
        { kind: 'header', labelKey: 'MENU.IOT' },
        { kind: 'page', page: 'maison', anchor: 'domotique', icon: 'fa fa-home', labelKey: 'MENU.IOT_HOME', logoSrc: 'assets/images/menu-home.svg' },
        { kind: 'page', page: 'maison', anchor: 'reseau', icon: 'fa fa-sitemap', labelKey: 'MENU.LOCAL_NETWORK', logoSrc: 'assets/images/menu-network.svg' },
        { kind: 'page', page: 'maison', anchor: 'sentinelle', icon: 'fa fa-shield', labelKey: 'MENU.NETWORK_SENTINEL', logoSrc: 'assets/images/menu-shield.svg' },
        { kind: 'page', page: 'maison', anchor: 'cameras', icon: 'fa fa-video-camera', labelKey: 'MENU.CAMERAS', logoSrc: 'assets/images/menu-webcam.svg' },
        { kind: 'page', page: 'maison', anchor: 'proxy', icon: 'fa fa-server', labelKey: 'MENU.IOT_PROXY', logoSrc: 'assets/images/menu-server.svg' },
        { kind: 'page', page: 'maison', anchor: 'scan', icon: 'fa fa-search', labelKey: 'MENU.WORLD_SECURITY_SCAN', logoSrc: 'assets/images/menu-scan.svg' },
        { kind: 'header', labelKey: 'MENU.MATH' },
        { kind: 'page', page: 'math', anchor: 'calc', icon: 'fa fa-calculator', labelKey: 'MENU.CALCULATOR', logoSrc: 'assets/images/menu-calc.svg' },
        { kind: 'page', page: 'math', anchor: 'cern', icon: 'fa fa-flask', labelKey: 'MENU.CERN', logoSrc: 'assets/images/cern-mark.svg' },
        { kind: 'page', page: 'math', anchor: 'chimie', icon: 'fa fa-flask', labelKey: 'MENU.CHIMIE', logoSrc: 'assets/images/menu-flask.svg' },
        { kind: 'page', page: 'math', anchor: 'code', icon: 'fa fa-code', labelKey: 'MENU.CODE', logoSrc: 'assets/images/menu-code.svg' },
        { kind: 'header', labelKey: 'MENU.TOOLS' },
        { kind: 'page', page: 'outils', anchor: 'horloge', icon: 'fa fa-clock-o', labelKey: 'MENU.HORLOGE', logoSrc: 'assets/images/menu-clock.svg' },
        { kind: 'page', page: 'outils', anchor: 'amis', icon: 'fa fa-users', labelKey: 'MENU.FRIENDS', logoSrc: 'assets/images/menu-friends.svg' },
        { kind: 'page', page: 'whatspat', icon: 'fa fa-whatsapp', labelKey: 'MENU.RESULTS', logoSrc: 'assets/images/whatsapp-logo.svg' },
        { kind: 'page', page: 'outils', anchor: 'apk', icon: 'fa fa-android', labelKey: 'MENU.APK_DOWNLOAD', logoSrc: 'assets/images/menu-android.svg' },
        { kind: 'page', page: 'outils', anchor: 'pdf', icon: 'fa fa-file-pdf-o', labelKey: 'MENU.PDF_CONVERTER', logoSrc: 'assets/images/menu-pdf.svg' },
        { kind: 'page', page: 'outils', anchor: 'ods', icon: 'fa fa-table', labelKey: 'MENU.ODS_EDITOR', logoSrc: 'assets/images/menu-sheet.svg' },
        { kind: 'page', page: 'outils', anchor: 'systeme', icon: 'fa fa-cog', labelKey: 'MENU.SYSTEM', logoSrc: 'assets/images/menu-cog.svg' },
        { kind: 'page', page: 'outils', anchor: 'parametres', icon: 'fa fa-sliders', labelKey: 'MENU.PATTOOL_PARAMETERS', logoSrc: 'assets/images/menu-sliders.svg' },
        { kind: 'page', page: 'outils', anchor: 'apropos', icon: 'fa fa-map', labelKey: 'MENU.MAPS', logoSrc: 'assets/images/menu-map.svg' },
        { kind: 'page', page: 'outils', anchor: 'upload', icon: 'fa fa-cloud-upload', labelKey: 'UPLOADFILE.MENU', logoSrc: 'assets/images/menu-upload.svg' },
        { kind: 'page', page: 'outils', anchor: 'partage', icon: 'fa fa-share-alt', labelKey: 'SHAREFILE.MENU', logoSrc: 'assets/images/menu-share.svg' },
        { kind: 'page', page: 'outils', anchor: 'sos', icon: 'fa fa-life-ring', labelKey: 'MENU.SOS', logoSrc: 'assets/images/menu-target.svg' }
    ];

    constructor(public _translate: TranslateService,
        public _kc: KeycloakService,
        public _membersService: MembersService,
        public _commonValuesServices: CommonvaluesService,
        public modalService: NgbModal,
        public _fileService: FileService,
        private _friendsService: FriendsService,
        private router: Router,
        private cdr: ChangeDetectorRef,
        private appRef: ApplicationRef,
        private _newsTicker: NewsTickerService,
        private _currencyTicker: CurrencyTickerService,
        private _stockTicker: StockTickerService,
        private _globeIssNow: GlobeIssNowService,
        private _mongoHealth: MongoHealthService,
        private lastRoute: LastRouteService,
        private api: ApiService,
        backgroundPlayback: BackgroundPlaybackService,
        _gpsRecording: GpsRecordingService,
        private sanitizer: DomSanitizer,
        nativeSelectSheet: NativeSelectSheetService,
        private userInfoModal: UserInfoModalService,
        private calculatorModal: CalculatorModalService,
        private homeDash: HomeDashboardCacheService,
        private position: PositionService) {
        this.selectedFiles = [];
        this.lastRoute.beginSession();
        backgroundPlayback.start();
        nativeSelectSheet.start();
        userInfoModal.open$.subscribe((skinned) => this.openUserInfoModal(skinned));
        calculatorModal.open$.subscribe(() => this.openCalculatorModal());
        calculatorModal.attach();
        this._newsTicker.enabled$.subscribe((v) => {
            this.newsTickerEnabled = v;
            this.updateTickerBodyClasses();
            this.cdr.markForCheck();
        });
        this._currencyTicker.enabled$.subscribe((v) => {
            this.currencyTickerEnabled = v;
            this.updateTickerBodyClasses();
            this.cdr.markForCheck();
        });
        this._stockTicker.enabled$.subscribe((v) => {
            this.stockTickerEnabled = v;
            this.updateTickerBodyClasses();
            this.cdr.markForCheck();
        });
        this.router.events.pipe(filter((e): e is NavigationEnd => e instanceof NavigationEnd)).subscribe((e) => {
            this.rememberNavStep(e.urlAfterRedirects || e.url);
            this.updateTvPopoutMode();
            this.updateStarrySkyPage();
            this.updatePageTitleWash();
            this.updateNewsRoute(e.urlAfterRedirects || e.url);
            this.lastRoute.remember(e.urlAfterRedirects || e.url);
        });
        this.updateTvPopoutMode();
        this.updateStarrySkyPage();
        this.updatePageTitleWash();
        this.updateNewsRoute();
    }

    ngAfterViewInit(): void {
        this.syncNavbarOffset();
        this.updatePageTitleWash();
    }

    /** True while the phone or browser reports no network. */
    appOffline = isBrowserOffline();

    get offlineBannerText(): string {
        const translated = this._translate.instant('MENU.OFFLINE_BANNER');
        return translated && translated !== 'MENU.OFFLINE_BANNER' ? translated : 'PatTool est hors ligne';
    }

    @HostListener('window:offline')
    onBrowserOffline(): void {
        this.appOffline = true;
        this.scheduleNavbarOffsetSync();
        this.cdr.markForCheck();
    }

    @HostListener('window:online')
    onBrowserOnline(): void {
        this.appOffline = false;
        this.scheduleNavbarOffsetSync();
        this.cdr.markForCheck();
        // Offline launch skips POST /memb/user. Once the network is back, load the member id
        // (or send the user to login if that token was refused).
        if (!this.user?.id && this._kc.getTokenSync()) {
            this.getUserInfo();
        }
    }

    @HostListener('window:resize')
    onWindowResizeNavbarOffset(): void {
        this.scheduleNavbarOffsetSync();
    }

    /**
     * The menu bar is taller than --navbar-height (60px) because of Bootstrap
     * padding and the calculator FAB. Tickers use --navbar-offset so the first
     * scrolling line is not hidden under the navbar.
     */
    private scheduleNavbarOffsetSync(): void {
        if (this.navbarOffsetRaf) {
            cancelAnimationFrame(this.navbarOffsetRaf);
        }
        this.navbarOffsetRaf = requestAnimationFrame(() => {
            this.navbarOffsetRaf = 0;
            this.syncNavbarOffset();
        });
    }

    private syncNavbarOffset(): void {
        try {
            const nav = document.querySelector('nav.navbar.fixed-top') as HTMLElement | null;
            if (!nav) {
                return;
            }
            const collapse = nav.querySelector('.navbar-collapse');
            const expanded = !!collapse && collapse.classList.contains('show');
            let h: number;
            if (expanded) {
                const navTop = nav.getBoundingClientRect().top;
                const brand = nav.querySelector('.navbar-brand') as HTMLElement | null;
                const toggler = nav.querySelector('.navbar-toggler') as HTMLElement | null;
                const bottom = Math.max(
                    brand?.getBoundingClientRect().bottom ?? navTop,
                    toggler?.getBoundingClientRect().bottom ?? navTop
                );
                h = Math.round(bottom - navTop);
            } else {
                h = Math.round(nav.getBoundingClientRect().height);
            }
            if (h >= 48 && h <= 140) {
                document.documentElement.style.setProperty('--navbar-offset', `${h}px`);
            }
        } catch {
            /* SSR / missing nav */
        }
    }

    private updateTvPopoutMode(): void {
        const url = this.router.url || '';
        this.tvPopoutMode = url.includes('tools/tv-popout');
        try {
            document.body.classList.toggle('tv-popout-mode', this.tvPopoutMode);
        } catch {
            /* ignore */
        }
        this.cdr.markForCheck();
    }

    /** Page Actualités : le bandeau ACTU est rendu sous le titre, pas sous la navbar. */
    private updateNewsRoute(url?: string): void {
        const u = url ?? this.router.url ?? '';
        this.isNewsRoute = /(?:^|\/)api\/news(?:\/|$|\?|#)/.test(u);
        this.updateTickerBodyClasses();
        this.cdr.markForCheck();
    }

    /** Fond canvas html/body = ciel nocturne (évite le blanc au overscroll). */
    private updateStarrySkyPage(): void {
        const url = this.router.url || '';
        const on = /\/tools\/(?:astro-compass|nord|direction|relief-finder|detection-error)(?:\/|$|\?|#)/.test(url);
        try {
            document.documentElement.classList.toggle('pat-starry-sky', on);
            document.body.classList.toggle('pat-starry-sky', on);
        } catch {
            /* ignore */
        }
    }

    /** Copy the routed page title hue onto <html> so body + the AI button share the active skin. */
    private updatePageTitleWash(): void {
        try {
            const apply = () => {
                const host = document.querySelector('app-root > router-outlet + *') as HTMLElement | null;
                this.watchPageWashHost(host);
                this.applyPageTitleWash(host);
            };
            requestAnimationFrame(() => requestAnimationFrame(apply));
        } catch {
            /* ignore */
        }
    }

    private watchPageWashHost(host: HTMLElement | null): void {
        if (host === this.pageWashHost) {
            return;
        }
        this.pageWashObserver?.disconnect();
        this.pageWashObserver = null;
        this.pageWashHost = host;
        if (!host || typeof MutationObserver === 'undefined') {
            return;
        }
        this.pageWashObserver = new MutationObserver(() => this.applyPageTitleWash(host));
        this.pageWashObserver.observe(host, { attributes: true, attributeFilter: ['class'] });
    }

    private applyPageTitleWash(host: HTMLElement | null): void {
        const html = document.documentElement;
        if (!host) {
            html.style.removeProperty('--pat-title-accent');
            html.style.removeProperty('--pat-fab-accent');
            html.style.removeProperty('--pat-fab-bg');
            html.style.removeProperty('--pat-fab-fg');
            html.style.removeProperty('--pat-fab-border');
            html.classList.remove('pat-page-no-wash');
            this.paintMapButtonSkin(html, null, '');
            return;
        }
        const cs = getComputedStyle(host);
        const wash = cs.getPropertyValue('--pat-page-wash').trim();
        const skip = wash === '0' || wash === '0%';
        html.classList.toggle('pat-page-no-wash', skip);
        const accent = cs.getPropertyValue('--pat-title-accent').trim();
        const titleBg = cs.getPropertyValue('--pat-title-bg').trim();
        const radio = host.tagName === 'APP-RADIO-WATCHER';
        const fabBg = (radio ? cs.getPropertyValue('--title-btn-active-bg').trim() : '') || titleBg;
        const fabFg = radio ? cs.getPropertyValue('--title-btn-active-fg').trim() : '';
        const fabBorder = radio ? cs.getPropertyValue('--title-btn-border').trim() : '';
        if (accent) {
            html.style.setProperty('--pat-title-accent', accent);
            html.style.setProperty('--pat-fab-accent', accent);
        } else {
            html.style.removeProperty('--pat-title-accent');
            html.style.removeProperty('--pat-fab-accent');
        }
        if (fabBg) {
            html.style.setProperty('--pat-fab-bg', fabBg);
        } else {
            html.style.removeProperty('--pat-fab-bg');
        }
        if (fabFg) {
            html.style.setProperty('--pat-fab-fg', fabFg);
        } else {
            html.style.removeProperty('--pat-fab-fg');
        }
        if (fabBorder) {
            html.style.setProperty('--pat-fab-border', fabBorder);
        } else {
            html.style.removeProperty('--pat-fab-border');
        }
        const mapAccent = accent || cs.getPropertyValue('--menu-accent').trim();
        this.paintMapButtonSkin(html, host, mapAccent);
    }

    /** Navbar Map badge follows the cabinet skin hue (radio / TV / Deezer). Green otherwise. */
    private paintMapButtonSkin(html: HTMLElement, host: HTMLElement | null, accent: string): void {
        const skinned = !!host && /(?:^|\s)(?:radio-skin|tv-skin)--[a-z0-9-]+/.test(host.className || '');
        html.classList.toggle('pat-map-skinned', skinned && !!accent);
        if (!skinned || !accent) {
            html.style.removeProperty('--pat-map-accent');
            html.style.removeProperty('--pat-map-fg');
            return;
        }
        html.style.setProperty('--pat-map-accent', accent);
        html.style.setProperty('--pat-map-fg', mapBadgeForeground(accent));
    }

    /**
     * Sync body-level classes so each ticker's CSS can know whether the other
     * one is visible (used by currency-ticker to shift below news-ticker).
     * Kept on &lt;body&gt; rather than the host so :host-context resolves cleanly
     * across all mount points, including lazy-loaded routes.
     */
    private updateTickerBodyClasses(): void {
        try {
            const body = document.body;
            body.classList.toggle('pat-has-news-ticker', this.newsTickerEnabled && !this.isNewsRoute);
            body.classList.toggle('pat-has-currency-ticker', this.currencyTickerEnabled);
            body.classList.toggle('pat-has-stock-ticker', this.stockTickerEnabled);
        } catch {
            // SSR / non-browser context: harmless no-op.
        }
    }

    ngOnInit() {
        // Translator before getUserInfo() so POST /memb/user sends correct UI locale (connection email, profile).
        this._translate.addLangs(environment.langs);
        this._translate.setDefaultLang('fr');
        this._translate.use(this._commonValuesServices.getLang());
        this._translate.onLangChange.subscribe((event: LangChangeEvent) => {
            this._commonValuesServices.setLang(event.lang);
            this.cdr.markForCheck();
        });
        this.getUserInfo();
        this.checkIotRole();
        this.applyIssMenuIcon();
        this._globeIssNow.startBackgroundPrefetch();
        this.startMongoHealthMonitoring();
        this.lastRoute.restoreFromServerIfNeeded();
    }

    private applyIssMenuIcon(): void {
        const logoSrc = buildIssTopViewIconDataUrl(32);
        if (!logoSrc) {
            return;
        }
        const issItem = this.navGeoWorldRowsRaw.find(
            (item) => item.kind === 'route' && item.routerLink?.[0] === 'tools/world-globe'
        );
        if (issItem && issItem.kind === 'route') {
            issItem.logoSrc = logoSrc;
        }
    }

    private startMongoHealthMonitoring(): void {
        this._mongoHealth.startMonitoring();
        this.mongodbHealthSub?.unsubscribe();
        this.mongodbHealthSub = this._mongoHealth.state$.subscribe((state) => {
          if (state === 'up') {
            this.mongodbDownModalOpen = false;
            this.mongodbAlertDismissed = false;
            this.mongodbHealthDetail = null;
          } else if (state === 'down' && !this.mongodbAlertDismissed) {
            this.mongodbDownModalOpen = true;
          }
          this.cdr.markForCheck();
        });
        this._mongoHealth.detail$.subscribe((detail) => {
          if (detail) {
            this.mongodbHealthDetail = detail;
            this.cdr.markForCheck();
          }
        });
    }

    dismissMongoDbDownModal(): void {
        this.mongodbAlertDismissed = true;
        this.mongodbDownModalOpen = false;
        this.cdr.markForCheck();
    }

    retryMongoDbHealthCheck(): void {
        this.mongodbAlertDismissed = false;
        this._mongoHealth.checkNow();
    }

    mongodbDownTargetLabel(): string {
        const d = this.mongodbHealthDetail;
        if (!d) {
          return '—';
        }
        if (d.host === 'MongoDB (URI)') {
          return d.database ? `MongoDB (${d.database})` : 'MongoDB';
        }
        const host = d.host || 'localhost';
        const port = d.port != null ? d.port : 27017;
        return `${host}:${port}`;
    }

    /**
     * Check if the current user has Iot role for menu visibility
     */
    checkIotRole(): void {
        // Check immediately
        this.hasIotRole = this._kc.hasIotRole();
        
        // Also check after a short delay in case Keycloak isn't fully initialized
        setTimeout(() => {
            this.hasIotRole = this._kc.hasIotRole();
        }, 500);
    }

    /**
     * Check if the current user has Admin role
     */
    hasAdminRole(): boolean {
        return this._kc.hasAdminRole();
    }

    /** Tri alphabétique des libellés pour la langue courante (insensible à la casse, chiffres). */
    private sortMenuByLabel<T extends { labelKey: string }>(items: readonly T[]): T[] {
        const lang = this._translate.currentLang || this._translate.getDefaultLang();
        return [...items].sort((a, b) =>
            this._translate.instant(a.labelKey).localeCompare(this._translate.instant(b.labelKey), lang, {
                sensitivity: 'base',
                numeric: true
            })
        );
    }

    private filterRouteItems(items: readonly NavRouteMenuItem[]): NavRouteMenuItem[] {
        return items.filter(
            (i) =>
                (!i.authOnly || this.isAuthenticated()) && (!i.adminOnly || this.hasAdminRole())
        );
    }

    /** Menu Maison : entrées IoT réservées au rôle IoT, sauf celles marquées {@link NavRouteMenuItem.visibleWithoutIotRole}. */
    private filterIotMenuItems(items: readonly NavRouteMenuItem[]): NavRouteMenuItem[] {
        return items.filter((i) => {
            if ((i.authOnly && !this.isAuthenticated()) || (i.adminOnly && !this.hasAdminRole())) {
                return false;
            }
            if (i.visibleWithoutIotRole) {
                return true;
            }
            return this.hasIotRole;
        });
    }

    get sortedNavEvents(): NavRouteMenuItem[] {
        return this.sortMenuByLabel(this.navEventsRaw);
    }

    get sortedNavLinks(): NavRouteMenuItem[] {
        return this.sortMenuByLabel(this.navLinksRaw);
    }

    get sortedNavOrganisation(): NavRouteMenuItem[] {
        return this.sortMenuByLabel(this.navOrganisationRaw);
    }

    get sortedNavGeoLocal(): GeoEarthMenuRow[] {
        return this.sortMenuByLabel(this.navGeoLocalRaw);
    }

    get sortedNavGeoLiving(): NavRouteMenuItem[] {
        return this.sortMenuByLabel(this.navGeoLivingRaw);
    }

    get sortedNavGeoOther(): NavRouteMenuItem[] {
        return this.sortMenuByLabel(this.navGeoOtherRaw);
    }

    get sortedNavGeoWorldRows(): GeoWorldMenuRow[] {
        return this.sortMenuByLabel(this.navGeoWorldRowsRaw);
    }

    get sortedNavGeoSky(): NavRouteMenuItem[] {
        return this.sortMenuByLabel(this.navGeoSkyRaw);
    }

    get sortedNavFinance(): NavRouteMenuItem[] {
        return this.sortMenuByLabel(this.navFinanceRaw);
    }

    get sortedNavJeuxArgent(): NavRouteMenuItem[] {
        return this.sortMenuByLabel(this.navJeuxArgentRaw);
    }

    get sortedNavFoncier(): NavRouteMenuItem[] {
        return this.sortMenuByLabel(this.navFoncierRaw);
    }

    get sortedNavArtisans(): NavRouteMenuItem[] {
        return this.sortMenuByLabel(this.navArtisansRaw);
    }

    get sortedNavMedia(): NavRouteMenuItem[] {
        return this.sortMenuByLabel(this.navMediaRaw);
    }

    get sortedNavIot(): NavRouteMenuItem[] {
        return this.sortMenuByLabel(this.filterIotMenuItems(this.navIotRaw));
    }

    get sortedNavMath(): NavRouteMenuItem[] {
        return this.sortMenuByLabel(this.navMathRaw);
    }

    private toolsRowSortKey(row: ToolsMenuRow): string {
        switch (row.kind) {
            case 'route':
            case 'upload':
            case 'share':
                return row.labelKey;
            case 'doc-submenu':
                return 'MENU.DOCUMENTATION';
            case 'lang-submenu':
                return 'MENU.LANG';
        }
    }

    private toolsRowVisible(row: ToolsMenuRow): boolean {
        switch (row.kind) {
            case 'route':
                if (row.authOnly && !this.isAuthenticated()) {
                    return false;
                }
                if (row.adminOnly && !this.hasAdminRole()) {
                    return false;
                }
                return true;
            case 'upload':
            case 'share':
                return this.isAuthenticated();
            default:
                return true;
        }
    }

    get sortedToolsMenuRows(): ToolsMenuRow[] {
        const lang = this._translate.currentLang || this._translate.getDefaultLang();
        return [...this.toolsMenuRowsRaw]
            .filter((r) => this.toolsRowVisible(r))
            .sort((a, b) =>
                this._translate.instant(this.toolsRowSortKey(a)).localeCompare(
                    this._translate.instant(this.toolsRowSortKey(b)),
                    lang,
                    { sensitivity: 'base', numeric: true }
                )
            );
    }

    /** Garde l’ordre des menus ; trie les pages à l’intérieur de chaque groupe. */
    get documentationMenuEntries(): DocMenuEntry[] {
        const lang = this._translate.currentLang || this._translate.getDefaultLang();
        const out: DocMenuEntry[] = [];
        let bucket: Extract<DocMenuEntry, { kind: 'page' }>[] = [];
        const flush = () => {
            bucket.sort((a, b) =>
                this._translate.instant(a.labelKey).localeCompare(
                    this._translate.instant(b.labelKey),
                    lang,
                    { sensitivity: 'base', numeric: true }
                )
            );
            out.push(...bucket);
            bucket = [];
        };
        for (const entry of this.docMenuRaw) {
            if (entry.kind === 'header') {
                flush();
                out.push(entry);
            } else {
                bucket.push(entry);
            }
        }
        flush();
        return out;
    }

    get sortedLangCodes(): string[] {
        const lang = this._translate.currentLang || this._translate.getDefaultLang();
        const langs = this._translate.getLangs();
        return [...langs].sort((a, b) =>
            this._translate.instant('LANGUAGE.' + a.toUpperCase()).localeCompare(
                this._translate.instant('LANGUAGE.' + b.toUpperCase()),
                lang,
                { sensitivity: 'base', numeric: true }
            )
        );
    }

    onDocMenuItemClick(doc: DocMenuEntry, event: Event): void {
        event.preventDefault();
        if (doc.kind !== 'page') {
            return;
        }
        this.openDocumentation(doc.page, doc.anchor);
        this.showDocumentationSubmenu = false;
        this.closeMenu();
    }

    logout() {
        // this.member = undefined;
        this._kc.logout();
    }

    navigateToHome(event: Event): void {
        // Only navigate if no dropdowns are open and it's not a dropdown trigger
        if (!this.showEventsDropdown && !this.showToolsDropdown && !this.showIotDropdown && !this.showApiDropdown && !this.showOrganisationDropdown && !this.showMathDropdown && !this.showFinanceDropdown && !this.showMediaDropdown && !this.showLinksDropdown) {
            event.preventDefault();
            event.stopPropagation();
            this.router.navigate(['']);
        }
    }

    isAuthenticated(): boolean {
        return this._kc.isLoggedIn();
    }

    getUserInfo() {
        //Retrieve user info from Keycloak
        this.user = this._kc.getUserAsMember();
        // Check Iot role immediately from Keycloak
        this.hasIotRole = this._kc.hasIotRole();
        // Retrive the MLAB user (member) id from MLAB
        this._membersService.setUser(this.user);
        if (isBrowserOffline()) {
            return;
        }
        //this.user = this._membersService.getUser();
        // the folowing add the user.id and return it through an Observanle
        let now = new Date();
        // console.log("0/1|------------------> UserId from AppComponent : " + now.getHours() + ':' + now.getMinutes() + ':' + now.getSeconds() + '.' + now.getMilliseconds());
        this._membersService.getUserId({ skipGeolocation: true }).subscribe(member => {
            // console.log("1/1|------------------> UserId from AppComponent ok : user.is :  " + member.id + " / " + now.getHours() + ':' + now.getMinutes() + ':' + now.getSeconds() + '.' + now.getMilliseconds());
            // Network failure keeps the local profile (no Mongo id). Do not treat that as a loaded account.
            if (!member?.id) {
                return;
            }
            this.user.id = member.id;
            // Update user object with member data (including roles)
            this.user = { ...this.user, ...member };
            // Parse roles from member if available (roles are stored as comma-separated string in backend)
            if ((member as any).roles) {
                const rolesStr = (member as any).roles;
                if (rolesStr && typeof rolesStr === 'string' && rolesStr.trim().length > 0) {
                    // Filter out UMA-related roles (uma_protection, uma_authorization)
                    this.userRoles = rolesStr.split(',').map((r: string) => r.trim()).filter((r: string) => 
                        r.length > 0 && r !== 'uma_protection' && r !== 'uma_authorization'
                    );
                } else if (Array.isArray(rolesStr)) {
                    // If roles is already an array, filter out UMA-related roles
                    this.userRoles = rolesStr.filter((r: string) => 
                        r && r !== 'uma_protection' && r !== 'uma_authorization'
                    );
                }
            }
            // Check Iot role again after user info is loaded (in case Keycloak wasn't ready)
            this.hasIotRole = this._kc.hasIotRole();
            // reset the user in the service ( with id ) otherwyse it is not present ( which is strange )
            this._membersService.setUser(this.user);
            this._membersService.pushGpsPositionWhenAvailable();
            this.schedulePendingFriendRequestsPrompt();
        },
            (err) => {
                // MembersService already redirects on 401 and keeps the local session offline.
                // Never alert() here: stringifying the HttpErrorResponse yields "[object Object]"
                // and a second dialog stacked on the first one.
                console.error('[App] member id request failed', err);
            }
        );
    }

    /**
     * After member id is known, check pending friend requests without blocking the UI thread
     * (photo wall and router-outlet render first; HTTP runs on the next macrotask).
     */
    private schedulePendingFriendRequestsPrompt(): void {
        if (!this.isAuthenticated() || this.friendRequestsPendingCheckStarted) {
            return;
        }
        setTimeout(() => this.runPendingFriendRequestsPromptCheck(), 0);
    }

    private runPendingFriendRequestsPromptCheck(): void {
        if (!this.isAuthenticated() || this.friendRequestsPendingCheckStarted) {
            return;
        }
        this.friendRequestsPendingCheckStarted = true;
        this._friendsService.getPendingRequests().pipe(
            take(1),
            catchError(() => of([]))
        ).subscribe((list) => {
            if (!this.isAuthenticated()) {
                return;
            }
            if (!list?.length) {
                return;
            }
            this.pendingFriendRequestCount = list.length;
            this.cdr.markForCheck();
        });
    }

    /** Bannière sous le menu (remplace l’ancienne modale). */
    showFriendRequestsPromptBanner(): boolean {
        return this.isAuthenticated()
            && this.pendingFriendRequestCount > 0
            && !this.friendRequestsBannerDismissed;
    }

    friendRequestsBannerDismiss(): void {
        this.friendRequestsBannerDismissed = true;
        this.cdr.markForCheck();
    }

    friendRequestsBannerGo(): void {
        this.friendRequestsBannerDismissed = true;
        void this.router.navigate(['/friends'], { queryParams: { tab: 'requests' } });
        this.cdr.markForCheck();
    }
    // for modal chat
    public closeResult: string = "";

    /** Open the user-info modal and load Mongo appParameters for this account. */
    openUserInfoModal(skinned = false): void {
        this.userInfoSkinned = skinned;
        this.userInfoTab = 'profile';
        this.userParamExpandedKey = null;
        this.userInfoCopyFeedback = '';
        this.userParamsOwnerFilter = 'all';
        this.userInfoTabsCacheKey = '';
        this.loadUserRoles();
        this.loadUserAppParameters();
        this.loadAstroGroundPositions();
        this.modalService.open(this.usercontent, {
            backdrop: 'static',
            keyboard: false,
            size: 'lg',
            windowClass: 'user-info-modal-window'
        }).result.then((result) => {
            this.closeResult = `Closed with: ${result}`;
        }, (reason) => {
            this.closeResult = `Dismissed ${this.getDismissReason(reason)}`;
        });
        if (skinned) {
            this.userInfoModal.paint();
            requestAnimationFrame(() => this.userInfoModal.paint());
        }
    }

    public open(content: any) {
        this.resultSaveOndisk = "";

        // Legacy path: some callers still pass the template ref directly.
        if (content === this.usercontent) {
            this.openUserInfoModal();
            return;
        }

        this.modalService.open(content, { backdrop: 'static', keyboard: false }).result.then((result) => {
            this.closeResult = `Closed with: ${result}`;
        }, (reason) => {
            this.closeResult = `Dismissed ${this.getDismissReason(reason)}`;
        });
    }

    get userInfoTabs(): UserInfoTabDef[] {
        const cacheKey = [
            this.isLoadingUserParams ? '1' : '0',
            this.userParamsError || '',
            this.userParamsOwnerFilter,
            (this.userAppParameters || []).map((p) => p.paramKey || p.featureKey || '').join('|'),
            String(this.astroGroundPositions.length)
        ].join('::');
        if (cacheKey === this.userInfoTabsCacheKey && this.userInfoTabsCache.length) {
            return this.userInfoTabsCache;
        }
        const tabs: UserInfoTabDef[] = [
            { id: 'profile', labelKey: 'USERINFO.TAB_PROFILE', icon: 'fa-user' },
            { id: 'account', labelKey: 'USERINFO.TAB_ACCOUNT', icon: 'fa-id-badge' }
        ];
        const categories: Array<{ id: UserInfoTabId; labelKey: string; icon: string }> = [
            { id: 'tv', labelKey: 'USERINFO.TAB_TV', icon: 'fa-television' },
            { id: 'news', labelKey: 'USERINFO.TAB_NEWS', icon: 'fa-newspaper-o' },
            { id: 'globe', labelKey: 'USERINFO.TAB_GLOBE', icon: 'fa-globe' },
            { id: 'meteo', labelKey: 'USERINFO.TAB_METEO', icon: 'fa-cloud' },
            { id: 'assistant', labelKey: 'USERINFO.TAB_ASSISTANT', icon: 'fa-comments' },
            { id: 'other', labelKey: 'USERINFO.TAB_PARAMS', icon: 'fa-sliders' }
        ];
        if (this.isLoadingUserParams) {
            for (const cat of categories) {
                tabs.push({ ...cat });
            }
        } else {
            for (const cat of categories) {
                if (cat.id === 'other') {
                    continue;
                }
                const count = this.paramsForTab(cat.id).length
                    + (cat.id === 'globe' ? this.astroGroundPositions.length : 0);
                if (count > 0) {
                    tabs.push({ ...cat, count });
                }
            }
            // Always expose full Mongo inventory (last-route, meteo prefs, …).
            tabs.push({
                id: 'other',
                labelKey: 'USERINFO.TAB_PARAMS',
                icon: 'fa-sliders',
                count: this.filteredUserAppParameters.length || undefined
            });
        }
        this.userInfoTabsCache = tabs;
        this.userInfoTabsCacheKey = cacheKey;
        return tabs;
    }

    setUserInfoTab(tab: UserInfoTabId): void {
        this.userInfoTab = tab;
        this.userParamExpandedKey = null;
        // Reload if Paramètres opened with an empty list (e.g. prior load never ran).
        if (this.isUserParamTab(tab)
            && !this.isLoadingUserParams
            && !this.userParamsError
            && !(this.userAppParameters?.length)) {
            this.loadUserAppParameters();
        }
        this.cdr.detectChanges();
    }

    trackUserInfoTab(_: number, tab: UserInfoTabDef): string {
        return tab.id;
    }

    isUserParamTab(tab: UserInfoTabId): boolean {
        return tab === 'tv' || tab === 'news' || tab === 'globe' || tab === 'meteo' || tab === 'assistant' || tab === 'other';
    }

    paramsForTab(tab: UserInfoTabId): UserAppParameter[] {
        const rows = this.filteredUserAppParameters;
        // "Autres" = inventaire complet des appParameters Mongo du compte.
        if (tab === 'other') {
            return rows;
        }
        return rows.filter((p) => this.categorizeUserParam(p) === tab);
    }

    get filteredUserAppParameters(): UserAppParameter[] {
        const rows = this.userAppParameters || [];
        if (this.userParamsOwnerFilter === 'all') {
            return rows;
        }
        const owner = this.userParamsOwnerFilter === 'sub'
            ? (this.user.keycloakId || '').trim()
            : (this.user.userName || '').trim();
        if (!owner) {
            return [];
        }
        return rows.filter((p) => (p.ownerKey || '').trim() === owner
            || (p.paramKey || '').endsWith('.' + owner));
    }

    setUserParamsOwnerFilter(filter: 'all' | 'sub' | 'username'): void {
        this.userParamsOwnerFilter = filter;
        this.userInfoTabsCacheKey = '';
        if (filter === 'sub' || filter === 'username') {
            this.userInfoTab = 'other';
            // Jump to first category that has rows, else "other".
            const cats: UserInfoTabId[] = ['tv', 'news', 'globe', 'meteo', 'assistant', 'other'];
            for (const id of cats) {
                if (this.paramsForTab(id).length > 0) {
                    this.userInfoTab = id;
                    break;
                }
            }
        }
        this.cdr.detectChanges();
    }

    showUserParamsForUsername(): void {
        this.setUserParamsOwnerFilter('username');
    }

    showUserParamsForKeycloak(): void {
        this.setUserParamsOwnerFilter('sub');
    }

    private categorizeUserParam(p: UserAppParameter): UserInfoTabId {
        const key = ((p.featureKey || p.paramKey || '') as string).toLowerCase();
        if (key.startsWith('tv.') || key.startsWith('radio.') || key.startsWith('media.skin') || key.startsWith('webcam.') || key.includes('.tv.')) {
            return 'tv';
        }
        if (key.startsWith('news.') || key.includes('news.ticker')) {
            return 'news';
        }
        if (
            key.startsWith('globe.') ||
            key.startsWith('iss.') ||
            key.startsWith('gps.') ||
            key.includes('flight') ||
            key.includes('iss.') ||
            key.includes('globe') ||
            key.includes('gps.follow')
        ) {
            return 'globe';
        }
        if (
            key.startsWith('meteofrance.') ||
            key.startsWith('meteo.') ||
            key.startsWith('weather.') ||
            key.includes('meteo') ||
            key.includes('radar')
        ) {
            return 'meteo';
        }
        if (key.startsWith('assistant.') || key.includes('assistant')) {
            return 'assistant';
        }
        // app.last-route.*, trace.viewer.*, etc.
        return 'other';
    }

    /** Human-readable title for a Mongo appParameter row. */
    userParamLabel(p: UserAppParameter): string {
        const feature = (p.featureKey || '').trim().toLowerCase();
        const i18nKey = USER_PARAM_LABEL_KEYS[feature];
        if (i18nKey) {
            const translated = this._translate.instant(i18nKey);
            if (translated && translated !== i18nKey) {
                return translated;
            }
        }
        if (feature) {
            return feature;
        }
        return (p.paramKey || '').trim() || '—';
    }

    private loadUserAppParameters(): void {
        this.userParamsSub?.unsubscribe();
        this.isLoadingUserParams = true;
        this.userParamsError = '';
        this.userAppParameters = [];
        this.userInfoTabsCacheKey = '';
        this.userParamsSub = this.api.getUserAppParameters('all').subscribe({
            next: (rows) => {
                this.userAppParameters = collapseMediaSkinParameters(rows || []);
                this.isLoadingUserParams = false;
                this.userInfoTabsCacheKey = '';
                this.cdr.detectChanges();
                this.appRef.tick();
            },
            error: (err) => {
                console.error('user-parameters load failed', err);
                this.userParamsError = 'USERINFO.PARAMS_ERROR';
                this.isLoadingUserParams = false;
                this.userInfoTabsCacheKey = '';
                this.cdr.detectChanges();
                this.appRef.tick();
            }
        });
    }

    private loadAstroGroundPositions(): void {
        this.groundPositionsSub?.unsubscribe();
        this.isLoadingGroundPositions = true;
        this.astroGroundPositions = [];
        this.userInfoTabsCacheKey = '';
        this.groundPositionsSub = this.api.listAstroGroundPositions().pipe(
            catchError(() => of({ positions: [] as AstroGroundPosition[] }))
        ).subscribe({
            next: (res) => {
                this.astroGroundPositions = res?.positions || [];
                this.isLoadingGroundPositions = false;
                this.userInfoTabsCacheKey = '';
                this.cdr.detectChanges();
            },
            error: () => {
                this.astroGroundPositions = [];
                this.isLoadingGroundPositions = false;
                this.userInfoTabsCacheKey = '';
                this.cdr.detectChanges();
            }
        });
    }

    formatUserParamValue(p: UserAppParameter): string {
        const raw = p.paramValue ?? '';
        if ((p.valueType || '').toUpperCase() === 'JSON') {
            try {
                return JSON.stringify(JSON.parse(raw), null, 2);
            } catch {
                return raw;
            }
        }
        return raw;
    }

    isUserParamLong(p: UserAppParameter): boolean {
        return (p.paramValue || '').length > 120 || (p.valueType || '').toUpperCase() === 'JSON';
    }

    toggleUserParamExpand(key: string): void {
        this.userParamExpandedKey = this.userParamExpandedKey === key ? null : key;
        this.cdr.markForCheck();
    }

    /**
     * Load user roles from member object (which is updated on connection)
     */
    private loadUserRoles(): void {
        this.isLoadingRoles = false; // No loading needed, data is already available
        this.userRoles = [];
        
        // Get roles from member object (roles are stored as comma-separated string in backend)
        if (this.user && (this.user as any).roles) {
            const rolesStr = (this.user as any).roles;
            if (rolesStr && typeof rolesStr === 'string' && rolesStr.trim().length > 0) {
                // Parse comma-separated string into array and filter out UMA-related roles
                this.userRoles = rolesStr.split(',').map((r: string) => r.trim()).filter((r: string) => 
                    r.length > 0 && r !== 'uma_protection' && r !== 'uma_authorization'
                );
            } else if (Array.isArray(rolesStr)) {
                // If it's already an array, filter out UMA-related roles
                this.userRoles = rolesStr.filter((r: string) => 
                    r && r !== 'uma_protection' && r !== 'uma_authorization'
                );
            }
        }
        
        if (this.userRoles.length === 0) {
            console.warn("No roles found in member object");
        }
    }

    /**
     * Get filtered user roles for display (excludes UMA roles)
     * Filters out: uma_protection, uma_authorization
     * @returns Array of roles excluding UMA-related roles
     */
    getDisplayRoles(): string[] {
        if (!this.userRoles || this.userRoles.length === 0) {
            return [];
        }
        // Filter out UMA-related roles (uma_protection, uma_authorization)
        return this.userRoles.filter((role: string) => 
            role && 
            role !== 'uma_protection' && 
            role !== 'uma_authorization'
        );
    }

    /**
     * Get badge color class based on role
     * @param role The role name
     * @return Badge color class (bg-danger for admin, bg-success for user, bg-primary for others)
     */
    getRoleBadgeClass(role: string): string {
        if (!role) {
            return 'bg-primary';
        }
        
        const roleLower = role.toLowerCase().trim();
        
        // Admin role: red badge
        if (roleLower === 'admin' || roleLower === 'administrator') {
            return 'bg-danger';
        }
        
        // User role: green badge
        if (roleLower === 'user') {
            return 'bg-success';
        }
        
        // All other roles: blue badge
        return 'bg-primary';
    }

    public getDismissReason(reason: any): string {
        if (reason === ModalDismissReasons.ESC) {
            return 'by pressing ESC';
        } else if (reason === ModalDismissReasons.BACKDROP_CLICK) {
            return 'by clicking on a backdrop';
        } else {
            return `with: ${reason}`;
        }
    }

    public sendEmail(email: string): void {
        if (!email) {
            return;
        }
        window.open(`mailto:${email}`, '_blank');
    }

    openWhatsAppLink(link: string | null | undefined): void {
        const url = (link || '').trim();
        if (!url) {
            return;
        }
        const href = /^https?:\/\//i.test(url) ? url : `https://wa.me/${url.replace(/\D/g, '')}`;
        window.open(href, '_blank', 'noopener,noreferrer');
    }

    async copyUserInfoValue(value: string | null | undefined): Promise<void> {
        const text = (value || '').trim();
        if (!text) {
            return;
        }
        const ok = await this.copyTextToClipboard(text);
        this.userInfoCopyFeedback = ok ? 'USERINFO.COPY_OK' : 'USERINFO.COPY_FAIL';
        if (this.userInfoCopyTimer != null) {
            clearTimeout(this.userInfoCopyTimer);
        }
        this.userInfoCopyTimer = setTimeout(() => {
            this.userInfoCopyFeedback = '';
            this.userInfoCopyTimer = null;
            this.cdr.detectChanges();
        }, 2200);
        this.cdr.detectChanges();
    }

    private async copyTextToClipboard(text: string): Promise<boolean> {
        try {
            if (navigator.clipboard?.writeText) {
                await navigator.clipboard.writeText(text);
                return true;
            }
        } catch {
            /* fall through */
        }
        try {
            const ta = document.createElement('textarea');
            ta.value = text;
            ta.setAttribute('readonly', '');
            ta.style.position = 'fixed';
            ta.style.left = '-9999px';
            document.body.appendChild(ta);
            ta.select();
            const ok = document.execCommand('copy');
            document.body.removeChild(ta);
            return ok;
        } catch {
            return false;
        }
    }

    onFilesSelected(event: any) {
        this.resultSaveOndisk = "";
        this.selectedFiles = Array.from(event.target.files);
        // Initialize file info map with original sizes
        this.fileInfoMap.clear();
        // Create preview URLs for images
        this.filePreviewUrls.clear();
        this.selectedFiles.forEach(file => {
            this.fileInfoMap.set(file.name, {
                originalSize: file.size,
                isCompressed: false
            });
            // Create preview URL for images
            if (this.isImageFile(file)) {
                const previewUrl = URL.createObjectURL(file);
                this.filePreviewUrls.set(file.name, previewUrl);
            }
        });
    }

    formatFileSize(bytes: number): string {
        if (bytes === 0) return '0 Bytes';
        const k = 1024;
        const sizes = ['Bytes', 'KB', 'MB', 'GB'];
        const i = Math.floor(Math.log(bytes) / Math.log(k));
        return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
    }

    removeFile(index: number): void {
        // Revoke preview URL if it exists
        const file = this.selectedFiles[index];
        if (file && this.filePreviewUrls.has(file.name)) {
            URL.revokeObjectURL(this.filePreviewUrls.get(file.name)!);
            this.filePreviewUrls.delete(file.name);
        }
        if (this.selectedFiles && this.selectedFiles.length > index) {
            const fileToRemove = this.selectedFiles[index];
            const newFiles = Array.from(this.selectedFiles);
            newFiles.splice(index, 1);
            this.selectedFiles = newFiles;
            // Remove from file info map
            this.fileInfoMap.delete(fileToRemove.name);
        }
    }
    
    getFileDisplaySize(file: File): string {
        const fileInfo = this.fileInfoMap.get(file.name);
        if (fileInfo && fileInfo.isCompressed && fileInfo.compressedSize !== undefined) {
            return this.formatFileSize(fileInfo.compressedSize);
        }
        return this.formatFileSize(file.size);
    }
    
    getFileOriginalSize(file: File): string | null {
        const fileInfo = this.fileInfoMap.get(file.name);
        if (fileInfo && fileInfo.isCompressed && fileInfo.compressedSize !== undefined) {
            return this.formatFileSize(fileInfo.originalSize);
        }
        return null;
    }
    
    isFileCompressed(file: File): boolean {
        const fileInfo = this.fileInfoMap.get(file.name);
        return fileInfo?.isCompressed === true;
    }

    clearFiles(): void {
        // Revoke preview URLs to free memory
        this.filePreviewUrls.forEach(url => URL.revokeObjectURL(url));
        this.filePreviewUrls.clear();
        this.selectedFiles = [];
        this.fileInfoMap.clear();
        this.fileUploadStatus.clear();
        this.resultSaveOndisk = "";
        this.isCompressing = false;
        this.compressionStatus = "";
        this.compressionProgress = null;
        this.uploadProgress = null;
    }
    
    getFilePreviewUrl(file: File): string | null {
        return this.filePreviewUrls.get(file.name) || null;
    }
    
    hideImagePreview(event: Event): void {
        const target = event.target as HTMLImageElement;
        if (target) {
            target.style.display = 'none';
        }
    }

    // Share files functionality
    onShareFilesSelected(event: any): void {
        this.shareFiles = Array.from(event.target.files);
        this.shareStatus = "";
        // Initialize file info map
        this.shareFileInfoMap.clear();
        // Create preview URLs for images
        this.shareFilePreviewUrls.clear();
        this.shareFiles.forEach(file => {
            this.shareFileInfoMap.set(file.name, {
                originalSize: file.size,
                isCompressed: false
            });
            // Create preview URL for images
            if (this.isImageFile(file)) {
                const previewUrl = URL.createObjectURL(file);
                this.shareFilePreviewUrls.set(file.name, previewUrl);
            }
        });
    }

    onShareFileSelectClick(event: Event): void {
        event.preventDefault();
        event.stopPropagation();
        const fileInput = document.getElementById('shareFileInput') as HTMLInputElement;
        if (fileInput) {
            fileInput.click();
        }
    }

    onShareDragOver(event: DragEvent): void {
        event.preventDefault();
        event.stopPropagation();
        event.dataTransfer!.dropEffect = 'copy';
        this.isDragOver = true;
    }

    onShareDragLeave(event: DragEvent): void {
        event.preventDefault();
        event.stopPropagation();
        this.isDragOver = false;
    }

    onShareFileDrop(event: DragEvent): void {
        event.preventDefault();
        event.stopPropagation();
        this.isDragOver = false;

        const files = event.dataTransfer?.files;
        if (files && files.length > 0) {
            this.shareFiles = Array.from(files);
            this.shareStatus = "";
            // Initialize file info map
            this.shareFileInfoMap.clear();
            // Create preview URLs for images
            this.shareFilePreviewUrls.clear();
            this.shareFiles.forEach(file => {
                this.shareFileInfoMap.set(file.name, {
                    originalSize: file.size,
                    isCompressed: false
                });
                // Create preview URL for images
                if (this.isImageFile(file)) {
                    const previewUrl = URL.createObjectURL(file);
                    this.shareFilePreviewUrls.set(file.name, previewUrl);
                }
            });
            // Clear the data transfer to prevent any further processing
            event.dataTransfer!.clearData();
        }
    }

    removeShareFile(index: number): void {
        // Revoke preview URL if it exists
        const file = this.shareFiles[index];
        if (file && this.shareFilePreviewUrls.has(file.name)) {
            URL.revokeObjectURL(this.shareFilePreviewUrls.get(file.name)!);
            this.shareFilePreviewUrls.delete(file.name);
        }
        if (this.shareFiles && this.shareFiles.length > index) {
            const fileToRemove = this.shareFiles[index];
            const newFiles = Array.from(this.shareFiles);
            newFiles.splice(index, 1);
            this.shareFiles = newFiles;
            // Remove from file info map
            this.shareFileInfoMap.delete(fileToRemove.name);
        }
    }

    clearShareFiles(): void {
        // Revoke preview URLs to free memory
        this.shareFilePreviewUrls.forEach(url => URL.revokeObjectURL(url));
        this.shareFilePreviewUrls.clear();
        this.shareFiles = [];
        this.shareFileInfoMap.clear();
        this.shareStatus = "";
        this.isSharing = false;
        this.isCompressingShare = false;
        this.shareCompressionProgress = null;
    }
    
    getShareFileDisplaySize(file: File): string {
        const fileInfo = this.shareFileInfoMap.get(file.name);
        if (fileInfo && fileInfo.isCompressed && fileInfo.compressedSize) {
            return this.formatFileSize(fileInfo.compressedSize);
        }
        return this.formatFileSize(file.size);
    }
    
    getShareFileOriginalSize(file: File): string | null {
        const fileInfo = this.shareFileInfoMap.get(file.name);
        if (fileInfo && fileInfo.isCompressed && fileInfo.originalSize) {
            return this.formatFileSize(fileInfo.originalSize);
        }
        return null;
    }
    
    isShareFileCompressed(file: File): boolean {
        const fileInfo = this.shareFileInfoMap.get(file.name);
        return fileInfo?.isCompressed === true;
    }
    
    getShareFilePreviewUrl(file: File): string | null {
        return this.shareFilePreviewUrls.get(file.name) || null;
    }

    async onShareSubmit(): Promise<void> {
        this.isSharing = false;
        this.isCompressingShare = false;
        this.shareStatus = "";
        this.shareCompressionProgress = null;

        if (this.shareFiles.length === 0) {
            console.log('No files selected for sharing.');
            return;
        }

        const totalFiles = this.shareFiles.length;
        const BATCH_SIZE = 10; // Process 10 files in parallel
        let compressionCount = 0;
        let activeCompressions = 0;

        const updateShareCompressionProgress = () => {
            compressionCount++;
            activeCompressions--;
            if (activeCompressions > 0) {
                this.isCompressingShare = true;
                this.shareCompressionProgress = {
                    current: compressionCount,
                    total: totalFiles,
                    fileName: ''
                };
            } else {
                this.isCompressingShare = false;
                this.shareCompressionProgress = null;
            }
        };

        // Process files: compress images if needed
        const processShareFile = async (file: File, index: number): Promise<File> => {
            let fileToShare = file;
            
            // Compress if needed
            if (this.compressShareImages && this.isImageFile(file) && file.size > 300 * 1024) {
                activeCompressions++;
                this.isCompressingShare = true;
                this.shareCompressionProgress = {
                    current: compressionCount,
                    total: totalFiles,
                    fileName: ''
                };
                
                try {
                    fileToShare = await this.compressImageToTargetSize(file, 300 * 1024);
                    console.log("Share image compressed:", file.name, "Original:", this.formatFileSize(file.size), "Compressed:", this.formatFileSize(fileToShare.size));
                    
                    // Update file info map
                    const fileInfo = this.shareFileInfoMap.get(file.name);
                    if (fileInfo) {
                        fileInfo.compressedSize = fileToShare.size;
                        fileInfo.isCompressed = true;
                        // Update the file in shareFiles array
                        const fileIndex = this.shareFiles.findIndex(f => f.name === file.name);
                        if (fileIndex !== -1) {
                            this.shareFiles[fileIndex] = fileToShare;
                        }
                    }
                    
                    updateShareCompressionProgress();
                } catch (error) {
                    console.error("Error compressing share image:", file.name, error);
                    // Use original file if compression fails
                    fileToShare = file;
                    updateShareCompressionProgress();
                }
            }
            
            return fileToShare;
        };

        try {
            // Compress files in parallel batches
            for (let i = 0; i < this.shareFiles.length; i += BATCH_SIZE) {
                const batch = this.shareFiles.slice(i, i + BATCH_SIZE);
                const batchPromises = batch.map((file, batchIndex) => 
                    processShareFile(file, i + batchIndex)
                );
                await Promise.all(batchPromises);
            }

            // All compression done, now share
            this.isSharing = true;
            const filesToShare: File[] = Array.from(this.shareFiles);

            // Check if Web Share API is available
            if (navigator.share && navigator.canShare) {
                // Check if we can share files
                const shareData: any = {
                    title: this._translate.instant('SHAREFILE.SHARE_TITLE'),
                    text: this._translate.instant('SHAREFILE.SHARE_TEXT', { count: filesToShare.length }),
                    files: filesToShare
                };

                if (navigator.canShare(shareData)) {
                    // Share files using Web Share API
                    await navigator.share(shareData);
                    this.shareStatus = this._translate.instant('SHAREFILE.SHARE_SUCCESS', { count: filesToShare.length });
                    
                    // Clear files after successful share
                    setTimeout(() => {
                        this.clearShareFiles();
                    }, 100);
                } else {
                    // Fallback: share via email
                    await this.shareViaEmail(filesToShare);
                }
            } else {
                // Web Share API not available, use email fallback
                await this.shareViaEmail(filesToShare);
            }
        } catch (error: any) {
            console.error('Share error:', error);
            if (error.name === 'AbortError') {
                // User cancelled the share
                this.shareStatus = this._translate.instant('SHAREFILE.SHARE_CANCELLED');
            } else {
                // Try email fallback
                try {
                    await this.shareViaEmail(this.shareFiles);
                } catch (emailError) {
                    this.shareStatus = this._translate.instant('SHAREFILE.SHARE_ERROR');
                }
            }
        } finally {
            this.isSharing = false;
            this.isCompressingShare = false;
        }
    }

    private async shareViaEmail(files: File[]): Promise<void> {
        // Create mailto link with file information
        const fileNames = files.map(f => f.name).join(', ');
        const subject = encodeURIComponent(this._translate.instant('SHAREFILE.EMAIL_SUBJECT', { count: files.length }));
        const body = encodeURIComponent(this._translate.instant('SHAREFILE.EMAIL_BODY', { files: fileNames }));
        const mailtoLink = `mailto:?subject=${subject}&body=${body}`;
        
        window.open(mailtoLink, '_blank');
        this.shareStatus = this._translate.instant('SHAREFILE.EMAIL_OPENED');
        
        // Clear files after opening email
        setTimeout(() => {
            this.clearShareFiles();
        }, 100);
    }

    // Drag and Drop functionality
    onDragOver(event: DragEvent): void {
        event.preventDefault();
        event.stopPropagation();
        event.dataTransfer!.dropEffect = 'copy';
        this.isDragOver = true;
    }

    onDragLeave(event: DragEvent): void {
        event.preventDefault();
        event.stopPropagation();
        this.isDragOver = false;
    }

    onFileDrop(event: DragEvent): void {
        event.preventDefault();
        event.stopPropagation();
        this.isDragOver = false;

        const files = event.dataTransfer?.files;
        if (files && files.length > 0) {
            this.selectedFiles = Array.from(files);
            this.resultSaveOndisk = "";
            // Initialize file info map with original sizes
            this.fileInfoMap.clear();
            // Create preview URLs for images
            this.filePreviewUrls.clear();
            this.selectedFiles.forEach(file => {
                this.fileInfoMap.set(file.name, {
                    originalSize: file.size,
                    isCompressed: false
                });
                // Create preview URL for images
                if (this.isImageFile(file)) {
                    const previewUrl = URL.createObjectURL(file);
                    this.filePreviewUrls.set(file.name, previewUrl);
                }
            });
            // Clear the data transfer to prevent any further processing
            event.dataTransfer!.clearData();
        }
    }

    onFileSelectClick(event: Event): void {
        // Only trigger file input when clicking the button, not the entire drop zone
        event.preventDefault();
        event.stopPropagation();
        const fileInput = document.getElementById('fileInput') as HTMLInputElement;
        if (fileInput) {
            fileInput.click();
        }
    }

    async onSubmit() {

        this.isLoading = true;
        this.resultSaveOndisk = "";
        this.isCompressing = false;
        this.compressionStatus = "";
        this.compressionProgress = null;
        this.uploadProgress = null;
        this.uploadResults = { success: 0, failed: 0, errors: [] };
        this.fileUploadStatus.clear();
        
        // Initialize file status for all selected files
        this.selectedFiles.forEach(file => {
            this.fileUploadStatus.set(file.name, { status: 'pending', fileName: file.name });
        });
        this.cdr.detectChanges();

        if (this.selectedFiles.length === 0) {
            console.log('No files selected.');
            this.isLoading = false;
            return;
        };

        const startTime = Date.now();
        const totalFiles = this.selectedFiles.length;
        const BATCH_SIZE = 10; // Process 10 files in parallel
        
        // Initialize upload progress
        this.uploadProgress = {
            current: 0,
            total: totalFiles,
            fileName: totalFiles > 0 ? this.selectedFiles[0].name : ''
        };

        // Track processing progress
        let compressionCount = 0;
        let uploadCount = 0;
        let activeCompressions = 0;
        let activeUploads = 0;
        
        const updateCompressionProgress = () => {
            compressionCount++;
            activeCompressions--;
            if (activeCompressions > 0) {
                this.isCompressing = true;
                this.compressionProgress = {
                    current: compressionCount,
                    total: totalFiles,
                    fileName: ''
                };
            } else {
                this.isCompressing = false;
                this.compressionProgress = null;
            }
        };
        
        // Note: updateUploadProgress is no longer used, progress is updated inline in processFile

        // Process files in parallel batches: compress then upload immediately
        const processFile = async (file: File, index: number): Promise<void> => {
            let fileToUpload = file;
            
            // Compress if needed
            if (this.compressImages && this.isImageFile(file) && file.size > 300 * 1024) {
                activeCompressions++;
                this.isCompressing = true;
                this.compressionProgress = {
                    current: compressionCount,
                    total: totalFiles,
                    fileName: file.name
                };
                
                // Update file status to compressing
                const fileStatus = this.fileUploadStatus.get(file.name);
                if (fileStatus) {
                    fileStatus.status = 'compressing';
                    this.fileUploadStatus.set(file.name, fileStatus);
                }
                this.cdr.detectChanges();
                
                try {
                    fileToUpload = await this.compressImageToTargetSize(file, 300 * 1024);
                    const sizeReduction = ((1 - fileToUpload.size / file.size) * 100).toFixed(1);
                    console.log("Image compressed:", file.name, "Original:", this.formatFileSize(file.size), "Compressed:", this.formatFileSize(fileToUpload.size));
                    
                    // Update file info map
                    const fileInfo = this.fileInfoMap.get(file.name);
                    if (fileInfo) {
                        fileInfo.compressedSize = fileToUpload.size;
                        fileInfo.isCompressed = true;
                        const fileIndex = this.selectedFiles.findIndex(f => f.name === file.name);
                        if (fileIndex !== -1) {
                            this.selectedFiles[fileIndex] = fileToUpload;
                        }
                    }
                    
                    // Update compression progress after compression completes
                    updateCompressionProgress();
                } catch (error) {
                    console.error("Error compressing image:", file.name, error);
                    // Use original file if compression fails
                    fileToUpload = file;
                    updateCompressionProgress();
                }
            }
            
            // Upload immediately after compression (or directly if no compression needed)
            activeUploads++;
            
            // Update file status to uploading
            const fileStatus = this.fileUploadStatus.get(file.name);
            if (fileStatus) {
                fileStatus.status = 'uploading';
                this.fileUploadStatus.set(file.name, fileStatus);
            }
            
            // Show progress with current file name when starting upload
            this.uploadProgress = {
                current: uploadCount,
                total: totalFiles,
                fileName: fileToUpload.name
            };
            this.cdr.detectChanges();
            
            const uploadFormData = new FormData();
            uploadFormData.append('files', fileToUpload, fileToUpload.name);
            uploadFormData.append('allowOriginal', 'true');
            
            return new Promise<void>((resolve) => {
                this._fileService.postFileOnDisk(uploadFormData, this.user)
                    .subscribe({
                        next: (response: any) => {
                            console.log('|--> Upload successful for:', fileToUpload.name, response);
                            this.uploadResults.success++;
                            
                            // Update file status to completed
                            const completedStatus = this.fileUploadStatus.get(file.name);
                            if (completedStatus) {
                                completedStatus.status = 'completed';
                                this.fileUploadStatus.set(file.name, completedStatus);
                            }
                            
                            // Update progress to show completed file
                            uploadCount++;
                            activeUploads--;
                            this.uploadProgress = {
                                current: uploadCount,
                                total: totalFiles,
                                fileName: fileToUpload.name
                            };
                            this.cdr.detectChanges();
                            resolve();
                        },
                        error: (error: any) => {
                            console.error('|--> Upload error for:', fileToUpload.name, error);
                            this.uploadResults.failed++;
                            let errorMsg = error.error || error.message || "Upload failed";
                            if (error.status === 0) {
                                errorMsg = "Network error (status 0): is the backend running on the upload URL? Check CORS and that the server is up.";
                            }
                            this.uploadResults.errors.push(`${fileToUpload.name}: ${errorMsg}`);
                            
                            // Update file status to failed
                            const failedStatus = this.fileUploadStatus.get(file.name);
                            if (failedStatus) {
                                failedStatus.status = 'failed';
                                this.fileUploadStatus.set(file.name, failedStatus);
                            }
                            
                            // Update progress to show failed file
                            uploadCount++;
                            activeUploads--;
                            this.uploadProgress = {
                                current: uploadCount,
                                total: totalFiles,
                                fileName: fileToUpload.name
                            };
                            this.cdr.detectChanges();
                            resolve(); // Continue with other files even if one fails
                        }
                    });
            });
        };

        // Process files in batches of 10 - compression and upload happen in parallel
        try {
            for (let i = 0; i < this.selectedFiles.length; i += BATCH_SIZE) {
                const batch = this.selectedFiles.slice(i, i + BATCH_SIZE);
                // Start all files in the batch simultaneously
                // Each file will compress (if needed) then upload immediately
                // This allows compression and upload to overlap across different files
                const batchPromises = batch.map((file, batchIndex) => 
                    processFile(file, i + batchIndex)
                );
                
                // Wait for all files in batch to complete (both compression and upload)
                await Promise.all(batchPromises);
            }
            
            // All files processed
            const endTime = Date.now();
            const duration = ((endTime - startTime) / 1000).toFixed(2); // Duration in seconds
            const durationMinutes = Math.floor((endTime - startTime) / 60000);
            const durationSeconds = (((endTime - startTime) % 60000) / 1000).toFixed(1);
            
            this.isCompressing = false;
            this.isLoading = false;
            this.uploadProgress = null;
            
            // Set final result message
            let resultMessage = '';
            if (this.uploadResults.failed === 0) {
                resultMessage = this._translate.instant('UPLOADFILE.UPLOAD_SUCCESS_ALL', {
                    count: this.uploadResults.success
                });
            } else if (this.uploadResults.success > 0) {
                resultMessage = this._translate.instant('UPLOADFILE.UPLOAD_PARTIAL', {
                    success: this.uploadResults.success,
                    failed: this.uploadResults.failed
                });
            } else {
                resultMessage = this._translate.instant('UPLOADFILE.UPLOAD_FAILED_ALL', {
                    count: this.uploadResults.failed
                });
            }
            
            // Add duration
            if (durationMinutes > 0) {
                resultMessage += ' - ' + this._translate.instant('UPLOADFILE.DURATION_MIN_SEC', {
                    minutes: durationMinutes,
                    seconds: durationSeconds
                });
            } else {
                resultMessage += ' - ' + this._translate.instant('UPLOADFILE.DURATION_SEC', {
                    seconds: durationSeconds
                });
            }
            
            this.resultSaveOndisk = resultMessage;
            
            // Add error details if any
            if (this.uploadResults.errors.length > 0) {
                this.resultSaveOndisk += "\n" + this.uploadResults.errors.join("\n");
            }
            
            // Clear selected files when status appears
            setTimeout(() => {
                this.selectedFiles = [];
                this.fileInfoMap.clear();
            }, 100);
            
        } catch (error) {
            console.error('Error processing files:', error);
            this.isLoading = false;
            this.isCompressing = false;
            this.uploadProgress = null;
            this.resultSaveOndisk = "Error processing files: " + (error as Error).message;
            
            // Clear selected files when error status appears
            setTimeout(() => {
                this.selectedFiles = [];
                this.fileInfoMap.clear();
            }, 100);
        }
    }

    toggleEventsDropdown(event: Event): void {
        event.preventDefault();
        event.stopPropagation();
        this.showEventsDropdown = !this.showEventsDropdown;
        this.showToolsDropdown = false; // Close other dropdown
        this.showLinksDropdown = false; // Close other dropdown
        this.showIotDropdown = false; // Close other dropdown
        this.showApiDropdown = false; // Close other dropdown
        this.showOrganisationDropdown = false; // Close other dropdown
        this.showMathDropdown = false; // Close other dropdown
        this.showFinanceDropdown = false; // Close other dropdown
        this.showMediaDropdown = false;
    }

    toggleLinksDropdown(event: Event): void {
        event.preventDefault();
        event.stopPropagation();
        this.showLinksDropdown = !this.showLinksDropdown;
        this.showEventsDropdown = false; // Close other dropdown
        this.showToolsDropdown = false; // Close other dropdown
        this.showIotDropdown = false; // Close other dropdown
        this.showApiDropdown = false; // Close other dropdown
        this.showOrganisationDropdown = false; // Close other dropdown
        this.showMathDropdown = false; // Close other dropdown
        this.showFinanceDropdown = false; // Close other dropdown
        this.showMediaDropdown = false;
    }

    toggleIotDropdown(event: Event): void {
        event.preventDefault();
        event.stopPropagation();
        this.showIotDropdown = !this.showIotDropdown;
        this.showEventsDropdown = false; // Close other dropdown
        this.showToolsDropdown = false; // Close other dropdown
        this.showLinksDropdown = false; // Close other dropdown
        this.showApiDropdown = false; // Close other dropdown
        this.showOrganisationDropdown = false; // Close other dropdown
        this.showMathDropdown = false; // Close other dropdown
        this.showFinanceDropdown = false; // Close other dropdown
        this.showMediaDropdown = false;
    }

    toggleApiDropdown(event: Event): void {
        event.preventDefault();
        event.stopPropagation();
        this.showApiDropdown = !this.showApiDropdown;
        if (!this.showApiDropdown) {
            this.showSkySubmenu = false;
            this.showOtherSubmenu = false;
        }
        this.showEventsDropdown = false; // Close other dropdown
        this.showToolsDropdown = false; // Close other dropdown
        this.showLinksDropdown = false; // Close other dropdown
        this.showIotDropdown = false; // Close other dropdown
        this.showOrganisationDropdown = false; // Close other dropdown
        this.showMathDropdown = false; // Close other dropdown
        this.showFinanceDropdown = false; // Close other dropdown
        this.showMediaDropdown = false;
    }

    toggleOrganisationDropdown(event: Event): void {
        event.preventDefault();
        event.stopPropagation();
        this.showOrganisationDropdown = !this.showOrganisationDropdown;
        this.showEventsDropdown = false; // Close other dropdown
        this.showToolsDropdown = false; // Close other dropdown
        this.showLinksDropdown = false; // Close other dropdown
        this.showIotDropdown = false; // Close other dropdown
        this.showApiDropdown = false; // Close other dropdown
        this.showMathDropdown = false; // Close other dropdown
        this.showFinanceDropdown = false; // Close other dropdown
        this.showMediaDropdown = false;
    }

    toggleMathDropdown(event: Event): void {
        event.preventDefault();
        event.stopPropagation();
        this.showMathDropdown = !this.showMathDropdown;
        this.showEventsDropdown = false;
        this.showToolsDropdown = false;
        this.showLinksDropdown = false;
        this.showIotDropdown = false;
        this.showApiDropdown = false;
        this.showOrganisationDropdown = false;
        this.showFinanceDropdown = false;
        this.showMediaDropdown = false;
        this.showLanguageSubmenu = false;
        this.showDocumentationSubmenu = false;
    }

    toggleFinanceDropdown(event: Event): void {
        event.preventDefault();
        event.stopPropagation();
        this.showFinanceDropdown = !this.showFinanceDropdown;
        this.showEventsDropdown = false;
        this.showToolsDropdown = false;
        this.showLinksDropdown = false;
        this.showIotDropdown = false;
        this.showApiDropdown = false;
        this.showOrganisationDropdown = false;
        this.showMathDropdown = false;
        this.showMediaDropdown = false;
    }

    toggleMediaDropdown(event: Event): void {
        event.preventDefault();
        event.stopPropagation();
        this.showMediaDropdown = !this.showMediaDropdown;
        this.showEventsDropdown = false;
        this.showToolsDropdown = false;
        this.showLinksDropdown = false;
        this.showIotDropdown = false;
        this.showApiDropdown = false;
        this.showOrganisationDropdown = false;
        this.showMathDropdown = false;
        this.showFinanceDropdown = false;
    }

    toggleToolsDropdown(event: Event): void {
        event.preventDefault();
        event.stopPropagation();
        this.showToolsDropdown = !this.showToolsDropdown;
        this.showEventsDropdown = false; // Close other dropdown
        this.showLinksDropdown = false; // Close other dropdown
        this.showIotDropdown = false; // Close other dropdown
        this.showApiDropdown = false; // Close other dropdown
        this.showOrganisationDropdown = false; // Close other dropdown
        this.showMathDropdown = false; // Close other dropdown
        this.showFinanceDropdown = false; // Close other dropdown
        this.showMediaDropdown = false;
        if (!this.showToolsDropdown) {
            this.showLanguageSubmenu = false; // Close language submenu when tools dropdown closes
            this.showDocumentationSubmenu = false; // Close documentation submenu when tools dropdown closes
        }
    }

    onToolsMenuLeave(event: MouseEvent): void {
        const relatedTarget = event.relatedTarget as HTMLElement;
        const isOverLanguageSubmenu = relatedTarget?.closest('.language-submenu-list') || 
                                      relatedTarget?.closest('.dropdown-submenu');
        const isOverDocumentationSubmenu = relatedTarget?.closest('.documentation-submenu-list') || 
                                           relatedTarget?.closest('.dropdown-submenu');
        if (!isOverLanguageSubmenu && !isOverDocumentationSubmenu) {
            this.showToolsDropdown = false;
            this.showLanguageSubmenu = false;
            this.showDocumentationSubmenu = false;
        }
    }

    toggleLanguageSubmenuOnClick(event: Event): void {
        event.preventDefault();
        event.stopPropagation();
        this.showToolsDropdown = true;
        this.showLanguageSubmenu = !this.showLanguageSubmenu;
        // Close Documentation submenu when Language submenu opens
        if (this.showLanguageSubmenu) {
            this.showDocumentationSubmenu = false;
            this.positionLanguageSubmenu();
        }
    }

    checkCloseLanguageSubmenu(event: MouseEvent): void {
        setTimeout(() => {
            const relatedTarget = event.relatedTarget as HTMLElement;
            const isOverLanguage = relatedTarget?.closest('.language-submenu-list') || 
                                  relatedTarget?.id === 'languageSubmenu';
            const isOverLanguageSubmenu = relatedTarget?.closest('#languageSubmenu')?.closest('.dropdown-submenu');
            const isOverTools = relatedTarget?.closest('#toolsDropdown') ||
                               relatedTarget?.closest('[aria-labelledby="toolsDropdown"]');
            // Check if moving to Documentation submenu
            const isOverDocumentation = relatedTarget?.closest('.documentation-submenu-list') ||
                                       relatedTarget?.id === 'documentationSubmenu';
            if (!isOverLanguage && !isOverLanguageSubmenu && !isOverTools && !isOverDocumentation) {
                this.showLanguageSubmenu = false;
            }
        }, 100);
    }

    toggleDocumentationSubmenuOnClick(event: Event): void {
        event.preventDefault();
        event.stopPropagation();
        this.showToolsDropdown = true;
        this.showDocumentationSubmenu = !this.showDocumentationSubmenu;
        // Close Language submenu when Documentation submenu opens
        if (this.showDocumentationSubmenu) {
            this.showLanguageSubmenu = false;
            this.positionDocumentationSubmenu();
        }
    }

    checkCloseDocumentationSubmenu(event: MouseEvent): void {
        setTimeout(() => {
            const relatedTarget = event.relatedTarget as HTMLElement;
            const isOverDocumentation = relatedTarget?.closest('.documentation-submenu-list') || 
                                       relatedTarget?.id === 'documentationSubmenu';
            const isOverDocumentationSubmenu = relatedTarget?.closest('#documentationSubmenu')?.closest('.dropdown-submenu');
            const isOverTools = relatedTarget?.closest('#toolsDropdown') ||
                               relatedTarget?.closest('[aria-labelledby="toolsDropdown"]');
            // Check if moving to Language submenu
            const isOverLanguage = relatedTarget?.closest('.language-submenu-list') ||
                                  relatedTarget?.id === 'languageSubmenu';
            if (!isOverDocumentation && !isOverDocumentationSubmenu && !isOverTools && !isOverLanguage) {
                this.showDocumentationSubmenu = false;
            }
        }, 100);
    }

    positionDocumentationSubmenu(): void {
        setTimeout(() => {
            // Close Language submenu when positioning Documentation submenu
            this.showLanguageSubmenu = false;
            const submenuElement = document.querySelector('.documentation-submenu-list') as HTMLElement;
            const parentItem = document.querySelector('#documentationSubmenu')?.closest('.dropdown-submenu') as HTMLElement;
            
            if (submenuElement && parentItem) {
                // Check if we're in mobile mode (screen width <= 991.98px)
                const isMobile = window.innerWidth <= 991.98;
                
                if (isMobile) {
                    // In mobile mode, don't position with fixed, let CSS handle it
                    // Just ensure it's visible
                    submenuElement.classList.add('show');
                    submenuElement.setAttribute('data-visible', 'true');
                    return;
                }
                
                const parentRect = parentItem.getBoundingClientRect();
                
                // Check if parent is visible
                const parentComputed = window.getComputedStyle(parentItem);
                const toolsMenu = document.querySelector('[aria-labelledby="toolsDropdown"]') as HTMLElement;
                const toolsComputed = toolsMenu ? window.getComputedStyle(toolsMenu) : null;
                
                // Ensure Tools menu is visible
                if (toolsMenu && !toolsComputed?.display || toolsComputed?.display === 'none') {
                    toolsMenu.style.display = 'block';
                }
                
                // Move submenu to body to avoid parent overflow issues
                if (submenuElement.parentElement?.tagName !== 'BODY') {
                    document.body.appendChild(submenuElement);
                }
                
                // Calculate position relative to viewport
                const left = parentRect.right;
                const top = parentRect.top;
                
                // Apply all styles directly with proper background
                submenuElement.style.cssText = `
                    position: fixed !important;
                    left: ${left}px !important;
                    top: ${top}px !important;
                    z-index: 99999 !important;
                    display: block !important;
                    visibility: visible !important;
                    opacity: 1 !important;
                    pointer-events: auto !important;
                    margin: 0 !important;
                    padding: 4px 0 !important;
                    transform: none !important;
                    width: auto !important;
                    min-width: 260px !important;
                    max-width: 360px !important;
                    height: auto !important;
                    max-height: 85vh !important;
                    overflow-y: auto !important;
                    overflow-x: hidden !important;
                    background: rgba(30, 30, 46, 0.95) !important;
                    backdrop-filter: blur(10px);
                    border: 2px solid white !important;
                `;
                const placed = submenuElement.getBoundingClientRect();
                const overflow = placed.bottom - (window.innerHeight - 8);
                if (overflow > 0) {
                    submenuElement.style.top = `${Math.max(8, top - overflow)}px`;
                }
                
                // Force class
                submenuElement.classList.add('show');
                
                // Mark as visible
                submenuElement.setAttribute('data-visible', 'true');
            }
        }, 10);
    }

    positionLanguageSubmenu(): void {
        setTimeout(() => {
            // Close Documentation submenu when positioning Language submenu
            this.showDocumentationSubmenu = false;

            const submenuElement = document.querySelector('.language-submenu-list') as HTMLElement;
            const parentItem = document.querySelector('#languageSubmenu')?.closest('.dropdown-submenu') as HTMLElement;
            
            if (submenuElement && parentItem) {
                // Check if we're in mobile mode (screen width <= 991.98px)
                const isMobile = window.innerWidth <= 991.98;
                
                if (isMobile) {
                    // On mobile: keep submenu inside the dropdown (don't use fixed position).
                    // If it was previously moved to body (desktop), put it back.
                    if (submenuElement.parentElement?.tagName === 'BODY') {
                        parentItem.appendChild(submenuElement);
                    }
                    // Clear any inline styles so mobile CSS (position: static) applies
                    submenuElement.removeAttribute('style');
                    submenuElement.classList.add('show');
                    submenuElement.setAttribute('data-visible', 'true');
                    return;
                }
                
                const parentRect = parentItem.getBoundingClientRect();
                
                // Check if parent is visible
                const parentComputed = window.getComputedStyle(parentItem);
                const toolsMenu = document.querySelector('[aria-labelledby="toolsDropdown"]') as HTMLElement;
                const toolsComputed = toolsMenu ? window.getComputedStyle(toolsMenu) : null;
                
                // Ensure Tools menu is visible
                if (toolsMenu && !toolsComputed?.display || toolsComputed?.display === 'none') {
                    toolsMenu.style.display = 'block';
                }
                
                // Move submenu to body to avoid parent overflow issues
                if (submenuElement.parentElement?.tagName !== 'BODY') {
                    document.body.appendChild(submenuElement);
                }
                
                // Calculate position relative to viewport
                const left = parentRect.right;
                const top = parentRect.top;
                
                // Apply all styles directly with proper background
                submenuElement.style.cssText = `
                    position: fixed !important;
                    left: ${left}px !important;
                    top: ${top}px !important;
                    z-index: 99999 !important;
                    display: block !important;
                    visibility: visible !important;
                    opacity: 1 !important;
                    pointer-events: auto !important;
                    margin: 0 !important;
                    padding: 4px 0 !important;
                    transform: none !important;
                    width: auto !important;
                    height: auto !important;
                    background: rgba(30, 30, 46, 0.95) !important;
                    backdrop-filter: blur(10px);
                    border: 2px solid white !important;
                `;
                
                // Force class
                submenuElement.classList.add('show');
                
                // Mark as visible
                submenuElement.setAttribute('data-visible', 'true');
            }
        }, 10);
    }

    getCountryCode(lang: string): string {
        const langToCountry: { [key: string]: string } = {
            'fr': 'fr',
            'en': 'gb',
            'es': 'es',
            'de': 'de',
            'it': 'it',
            'ar': 'sa',
            'cn': 'cn',
            'ru': 'ru',
            'jp': 'jp',
            'he': 'il',
            'el': 'gr',
            'in': 'in'
        };
        return langToCountry[lang.toLowerCase()] || lang.toLowerCase();
    }

    toggleMobileMenu(): void {
        this.isMenuCollapsed = !this.isMenuCollapsed;
        this.scheduleNavbarOffsetSync();
        // Close dropdowns when toggling mobile menu
        this.showEventsDropdown = false;
        this.showToolsDropdown = false;
        this.showLinksDropdown = false;
        this.showIotDropdown = false;
        this.showApiDropdown = false;
        this.showOrganisationDropdown = false;
        this.showMathDropdown = false;
        this.showFinanceDropdown = false;
        this.showMediaDropdown = false;
        this.showLanguageSubmenu = false;
        this.showDocumentationSubmenu = false;
        this.showSkySubmenu = false;
        this.showOtherSubmenu = false;
    }

    closeDropdowns(): void {
        this.showEventsDropdown = false;
        this.showToolsDropdown = false;
        this.showLinksDropdown = false;
        this.showIotDropdown = false;
        this.showApiDropdown = false;
        this.showOrganisationDropdown = false;
        this.showMathDropdown = false;
        this.showFinanceDropdown = false;
        this.showMediaDropdown = false;
        this.showLanguageSubmenu = false;
        this.showDocumentationSubmenu = false;
        this.showSkySubmenu = false;
        this.showOtherSubmenu = false;
    }

    toggleSkySubmenu(event: Event): void {
        event.preventDefault();
        event.stopPropagation();
        this.showApiDropdown = true;
        this.showOtherSubmenu = false;
        this.showSkySubmenu = !this.showSkySubmenu;
    }

    toggleOtherSubmenu(event: Event): void {
        event.preventDefault();
        event.stopPropagation();
        this.showApiDropdown = true;
        this.showSkySubmenu = false;
        this.showOtherSubmenu = !this.showOtherSubmenu;
    }

    closeMenu(): void {
        this.isMenuCollapsed = true;
        this.closeDropdowns();
    }

    /** Last 10 pages visited in this session, for the header arrows. */
    private readonly navTrailLimit = 10;
    private navTrail: string[] = [];
    private navIndex = -1;
    private navFromArrows = false;

    get canNavBack(): boolean {
        return this.navIndex > 0;
    }

    get canNavForward(): boolean {
        return this.navIndex >= 0 && this.navIndex < this.navTrail.length - 1;
    }

    /** Header arrow: previous page among the last 10. */
    goBack(): void {
        this.closeMenu();
        if (!this.canNavBack) {
            return;
        }
        this.navIndex -= 1;
        this.navFromArrows = true;
        void this.router.navigateByUrl(this.navTrail[this.navIndex]);
    }

    /** Header arrow: next page, after a back, among the last 10. */
    goForward(): void {
        this.closeMenu();
        if (!this.canNavForward) {
            return;
        }
        this.navIndex += 1;
        this.navFromArrows = true;
        void this.router.navigateByUrl(this.navTrail[this.navIndex]);
    }

    private rememberNavStep(url: string): void {
        const next = (url || '/').trim() || '/';
        if (this.navFromArrows) {
            this.navFromArrows = false;
            this.cdr.markForCheck();
            this.scrollPageToTop();
            return;
        }
        if (this.navTrail[this.navIndex] === next) {
            return;
        }
        this.navTrail = this.navTrail.slice(0, this.navIndex + 1);
        this.navTrail.push(next);
        const extra = this.navTrail.length - this.navTrailLimit;
        if (extra > 0) {
            this.navTrail.splice(0, extra);
        }
        this.navIndex = this.navTrail.length - 1;
        this.cdr.markForCheck();
    }

    /** Back and forward always open the page at the top. */
    private scrollPageToTop(): void {
        const scroll = () => {
            try {
                window.scrollTo(0, 0);
                document.documentElement.scrollTop = 0;
                document.body.scrollTop = 0;
                const host = document.querySelector('app-root > router-outlet + *') as HTMLElement | null;
                if (host) {
                    host.scrollTop = 0;
                }
            } catch {
                /* ignore */
            }
        };
        scroll();
        requestAnimationFrame(() => requestAnimationFrame(scroll));
        setTimeout(scroll, 0);
    }

    /** Monde → Terre : ouvre le trace viewer, puis recentre sur la position GPS (comme le bouton recentrer). */
    openMapTraceViewer(): void {
        const label = this._translate.instant('MENU.MAP_TRACE_VIEWER');
        const view = { zoom: 13, hidePin: true as const };
        const snap = this.homeDash.snapshot;
        const shownLat = snap?.weatherLat;
        const shownLon = snap?.weatherLon;
        let lat = 46.2;
        let lng = 6.15;
        if (shownLat != null && shownLon != null && Number.isFinite(shownLat) && Number.isFinite(shownLon)) {
            lat = shownLat;
            lng = shownLon;
        }
        this.mapTraceViewer?.openAtLocation(lat, lng, label, undefined, false, false, view);
        this.mapTraceViewer?.scheduleRecenterOnUser();
    }

    closeMenuOnly(): void {
        this.isMenuCollapsed = true;
        this.closeDropdowns();
    }

    /** Lazy calculator component, created only when the overlay opens. */
    calculatorComponentType: Type<any> | null = null;
    calculatorModalOpen = false;
    private calculatorModalRef: NgbModalRef | null = null;
    private calculatorModalOpening = false;

    /** Safe iframe URL for the documentation modal. Null while the modal is closed. */
    docModalSafeUrl: SafeResourceUrl | null = null;
    docModalFullscreen = false;
    private docModalRef: NgbModalRef | null = null;

    /** Calculator overlay: the page underneath stays mounted. */
    openCalculatorModal(): void {
        if (this.calculatorModalRef) {
            this.calculatorModalRef.dismiss('toggle');
            return;
        }
        if (this.calculatorModalOpening) {
            return;
        }
        this.calculatorModalOpening = true;
        void import('./calculator/calculator.component')
            .then((m) => {
                this.calculatorModalOpening = false;
                if (this.calculatorModalRef) {
                    return;
                }
                this.calculatorComponentType = m.CalculatorComponent;
                if (!this.calculatorcontent) {
                    return;
                }
                try {
                    this.calculatorModalRef = this.modalService.open(this.calculatorcontent, {
                        backdrop: true,
                        keyboard: false,
                        centered: true,
                        windowClass: 'calculator-modal-window',
                        modalDialogClass: 'calculator-modal-dialog'
                    });
                } catch {
                    this.calculatorModalRef = null;
                    this.calculatorModalOpen = false;
                    return;
                }
                this.calculatorModalOpen = true;
                const closed = () => {
                    this.calculatorModalRef = null;
                    this.calculatorModalOpen = false;
                    this.cdr.markForCheck();
                };
                this.calculatorModalRef.result.then(closed, closed);
                this.cdr.markForCheck();
                setTimeout(() => {
                    const panel = document.querySelector('.calculator-modal-window .calculator-page');
                    if (panel instanceof HTMLElement) {
                        panel.focus({ preventScroll: true });
                    }
                }, 40);
            })
            .catch(() => {
                this.calculatorModalOpening = false;
            });
    }

    /** Opens a doc page in French when the UI language is French, otherwise English. */
    openDocumentation(page: string, anchor?: string): void {
        const lang = this._commonValuesServices.getLang();
        const docLang = lang === 'fr' ? 'fr' : 'en';
        const safePage = /^[a-z0-9-]+$/.test(page) ? page : 'overview';
        const safeAnchor = anchor && /^[a-z0-9-]+$/.test(anchor) ? `#${anchor}-${docLang}` : '';
        const docUrl = `/assets/docs/${safePage}.html?lang=${docLang}${safeAnchor}`;
        this.docModalSafeUrl = this.sanitizer.bypassSecurityTrustResourceUrl(docUrl);
        this.cdr.markForCheck();
        if (this.docModalRef) {
            return;
        }
        this.docModalFullscreen = false;
        this.docModalRef = this.modalService.open(this.doccontent, {
            backdrop: true,
            keyboard: true,
            windowClass: 'doc-modal-window',
            modalDialogClass: 'doc-modal-dialog'
        });
        const closeDocModal = () => {
            this.leaveDocFullscreen();
            this.docModalRef = null;
            this.docModalSafeUrl = null;
            this.cdr.markForCheck();
        };
        this.docModalRef.result.then(closeDocModal, closeDocModal);
    }

    toggleDocFullscreen(): void {
        const root = document.querySelector('.doc-modal-container') as HTMLElement | null;
        if (!root) {
            return;
        }
        if (document.fullscreenElement) {
            void document.exitFullscreen();
            return;
        }
        void root.requestFullscreen?.().catch(() => undefined);
    }

    private leaveDocFullscreen(): void {
        if (document.fullscreenElement?.classList.contains('doc-modal-container')) {
            void document.exitFullscreen();
        }
        this.docModalFullscreen = false;
    }

    @HostListener('document:fullscreenchange')
    onDocFullscreenChange(): void {
        this.docModalFullscreen = document.fullscreenElement?.classList.contains('doc-modal-container') ?? false;
        this.cdr.markForCheck();
    }

    @HostListener('document:click', ['$event'])
    onDocumentClick(event: Event): void {
        const target = event.target as HTMLElement;
        
        // Check if the click is inside any dropdown container or navbar
        const isEventsDropdown = target.closest('#eventsDropdown') || target.closest('[aria-labelledby="eventsDropdown"]');
        const isLinksDropdown = target.closest('#linksDropdown') || target.closest('[aria-labelledby="linksDropdown"]');
        const isToolsDropdown = target.closest('#toolsDropdown') || target.closest('[aria-labelledby="toolsDropdown"]');
        const isMathDropdown = target.closest('#mathDropdown') || target.closest('[aria-labelledby="mathDropdown"]');
        const isFinanceDropdown = target.closest('#financeDropdown') || target.closest('[aria-labelledby="financeDropdown"]');
        const isMediaDropdown = target.closest('#mediaDropdown') || target.closest('[aria-labelledby="mediaDropdown"]');
        const isIotDropdown = target.closest('#iotDropdown') || target.closest('[aria-labelledby="iotDropdown"]');
        const isLanguageSubmenu = target.closest('.language-submenu-list') || target.closest('[aria-labelledby="languageSubmenu"]');
        const isDocumentationSubmenu = target.closest('.documentation-submenu-list') || target.closest('[aria-labelledby="documentationSubmenu"]');
        const isNavbar = target.closest('.navbar');
        const isDropdownItem = target.closest('.dropdown-item');
        
        // If click is outside all dropdowns, navbar, and dropdown items, close them
        if (!isEventsDropdown && !isToolsDropdown && !isMathDropdown && !isFinanceDropdown && !isMediaDropdown && !isLinksDropdown && !isIotDropdown && !isLanguageSubmenu && !isDocumentationSubmenu && !isNavbar && !isDropdownItem) {
            this.closeDropdowns();
        }
    }

    // Drag functionality for language selector
    onLangSelectorMouseDown(event: MouseEvent): void {
        this.isDragging = true;
        this.dragStartX = event.clientX - (window.innerWidth * (100 - this.langSelectorRight) / 100);
        this.dragStartY = event.clientY - (window.innerHeight * this.langSelectorTop / 100);
        event.preventDefault();
    }

    @HostListener('document:mousemove', ['$event'])
    onDocumentMouseMove(event: MouseEvent): void {
        if (this.isDragging) {
            // Throttle mousemove handler using requestAnimationFrame to improve performance
            if (this.dragMoveRafId === null) {
                this.dragMoveRafId = requestAnimationFrame(() => {
                    this.dragMoveRafId = null;
                    if (this.isDragging) {
                        this.langSelectorRight = ((window.innerWidth - (event.clientX - this.dragStartX)) / window.innerWidth) * 100;
                        this.langSelectorTop = ((event.clientY - this.dragStartY) / window.innerHeight) * 100;
                    }
                });
            }
        }
    }

    @HostListener('document:mouseup', ['$event'])
    onDocumentMouseUp(event: MouseEvent): void {
        this.isDragging = false;
        // Clean up RAF if dragging stops
        if (this.dragMoveRafId !== null) {
            cancelAnimationFrame(this.dragMoveRafId);
            this.dragMoveRafId = null;
        }
    }

    // Check if file is an image
    isImageFile(file: File): boolean {
        return file.type.startsWith('image/');
    }

    // Compress image to target size (in bytes)
    async compressImageToTargetSize(file: File, targetSizeBytes: number): Promise<File> {
        return new Promise((resolve, reject) => {
            // Check if file is JPEG (EXIF is mainly in JPEG files)
            const isJPEG = file.type === 'image/jpeg' || file.type === 'image/jpg' || file.name.toLowerCase().endsWith('.jpg') || file.name.toLowerCase().endsWith('.jpeg');
            
            // Extract EXIF data if JPEG
            let exifData: any = null;
            if (isJPEG) {
                const exifReader = new FileReader();
                exifReader.onload = (exifEvent: any) => {
                    try {
                        const exifString = exifEvent.target.result;
                        exifData = piexif.load(exifString);
                        console.log('EXIF data extracted:', exifData ? 'Yes' : 'No');
                    } catch (exifError) {
                        console.log('No EXIF data found or error reading EXIF:', exifError);
                        exifData = null;
                    }
                    
                    // Now proceed with image compression
                    this.performImageCompression(file, targetSizeBytes, exifData, resolve, reject);
                };
                exifReader.onerror = () => {
                    console.log('Error reading file for EXIF, proceeding without EXIF');
                    this.performImageCompression(file, targetSizeBytes, null, resolve, reject);
                };
                exifReader.readAsBinaryString(file);
            } else {
                // Not a JPEG, proceed without EXIF
                this.performImageCompression(file, targetSizeBytes, null, resolve, reject);
            }
        });
    }
    
    private performImageCompression(
        file: File, 
        targetSizeBytes: number, 
        exifData: any, 
        resolve: (file: File) => void, 
        reject: (error: Error) => void
    ): void {
        const reader = new FileReader();
        
        reader.onload = (e: any) => {
            const img = new Image();
            
            img.onload = () => {
                // Start with high quality and reduce until we reach target size
                let quality = 0.9;
                let minQuality = 0.1;
                let maxQuality = 0.95;
                let bestBlob: Blob | null = null;
                let attempts = 0;
                const maxAttempts = 10;
                const isJPEG = file.type === 'image/jpeg' || file.type === 'image/jpg' || file.name.toLowerCase().endsWith('.jpg') || file.name.toLowerCase().endsWith('.jpeg');
                
                // Modern browsers automatically apply EXIF orientation when loading images into <img> elements
                // So img.width and img.height already reflect the correct orientation
                // We should always use these displayed dimensions and never apply manual transformations
                const displayedW = img.width;
                const displayedH = img.height;
                
                const processBlobWithEXIF = (blob: Blob, q: number, orientationToReset: number, callback: (finalBlob: Blob) => void): void => {
                    if (isJPEG && exifData) {
                        try {
                            // Convert blob to binary string
                            const blobReader = new FileReader();
                            blobReader.onload = (blobEvent: any) => {
                                try {
                                    const binaryString = blobEvent.target.result;
                                    
                                    // Create a copy of EXIF data and reset orientation to 1
                                    // (the browser has already applied the orientation when loading the image)
                                    const modifiedExifData = JSON.parse(JSON.stringify(exifData));
                                    if (modifiedExifData['0th'] && orientationToReset !== 1) {
                                        modifiedExifData['0th'][piexif.ImageIFD.Orientation] = 1;
                                    }
                                    
                                    // Insert EXIF data into compressed image
                                    const exifString = piexif.dump(modifiedExifData);
                                    const newBinaryString = piexif.insert(exifString, binaryString);
                                    
                                    // Convert binary string back to blob
                                    const byteArray = new Uint8Array(newBinaryString.length);
                                    for (let i = 0; i < newBinaryString.length; i++) {
                                        byteArray[i] = newBinaryString.charCodeAt(i);
                                    }
                                    const finalBlob = new Blob([byteArray], { type: file.type });
                                    
                                    console.log('EXIF data injected into compressed image (orientation reset to 1)');
                                    callback(finalBlob);
                                } catch (exifInsertError) {
                                    console.log('Error inserting EXIF data, using compressed image without EXIF:', exifInsertError);
                                    callback(blob);
                                }
                            };
                            blobReader.onerror = () => {
                                console.log('Error reading blob for EXIF injection, using compressed image without EXIF');
                                callback(blob);
                            };
                            blobReader.readAsBinaryString(blob);
                        } catch (exifError) {
                            console.log('Error processing EXIF, using compressed image without EXIF:', exifError);
                            callback(blob);
                        }
                    } else {
                        callback(blob);
                    }
                };
                
                const tryCompress = (q: number): void => {
                    const canvas = document.createElement('canvas');
                    const ctx = canvas.getContext('2d');
                    
                    if (!ctx) {
                        reject(new Error('Could not get canvas context'));
                        return;
                    }
                    
                    // Get EXIF orientation for metadata reset (default to 1 if not available)
                    let orientation = 1;
                    if (exifData && exifData['0th'] && exifData['0th'][piexif.ImageIFD.Orientation]) {
                        orientation = exifData['0th'][piexif.ImageIFD.Orientation];
                    }
                    
                    // Modern browsers automatically apply EXIF orientation when loading images
                    // So img.width and img.height already reflect the correct orientation
                    // We simply use these dimensions without any manual transformations
                    const sourceWidth = displayedW;
                    const sourceHeight = displayedH;
                    
                    const maxDimension = 1920; // Max width or height
                    
                    // Calculate resized dimensions maintaining aspect ratio
                    let finalWidth = sourceWidth;
                    let finalHeight = sourceHeight;
                    if (sourceWidth > maxDimension || sourceHeight > maxDimension) {
                        if (sourceWidth > sourceHeight) {
                            finalHeight = (sourceHeight / sourceWidth) * maxDimension;
                            finalWidth = maxDimension;
                        } else {
                            finalWidth = (sourceWidth / sourceHeight) * maxDimension;
                            finalHeight = maxDimension;
                        }
                    }
                    
                    // Set canvas dimensions to final output dimensions
                    canvas.width = finalWidth;
                    canvas.height = finalHeight;
                    
                    // Clear canvas and draw the image (already correctly oriented by the browser)
                    ctx.clearRect(0, 0, finalWidth, finalHeight);
                    ctx.drawImage(img, 0, 0, finalWidth, finalHeight);
                    
                    // Convert to blob
                    canvas.toBlob((blob) => {
                        if (!blob) {
                            reject(new Error('Failed to create blob'));
                            return;
                        }
                        
                        // Process blob with EXIF injection if needed
                        processBlobWithEXIF(blob, q, orientation, (finalBlob) => {
                            attempts++;
                            
                            // If we're close enough to target size or reached max attempts, use this
                            if (finalBlob.size <= targetSizeBytes * 1.1 || attempts >= maxAttempts) {
                                // Convert blob to File
                                const compressedFile = new File([finalBlob], file.name, {
                                    type: file.type,
                                    lastModified: Date.now()
                                });
                                resolve(compressedFile);
                                return;
                            }
                            
                            // If still too large, reduce quality
                            if (finalBlob.size > targetSizeBytes) {
                                bestBlob = finalBlob; // Keep track of best (smallest) blob that's still too large
                                maxQuality = q; // Current quality is too high, reduce max
                                const newQuality = (q + minQuality) / 2; // Try lower quality
                                if (Math.abs(newQuality - q) < 0.01 || newQuality <= minQuality) {
                                    // Quality difference too small or reached minimum, use best blob or current
                                    const finalBlobToUse = bestBlob && bestBlob.size < finalBlob.size ? bestBlob : finalBlob;
                                    const compressedFile = new File([finalBlobToUse], file.name, {
                                        type: file.type,
                                        lastModified: Date.now()
                                    });
                                    resolve(compressedFile);
                                    return;
                                }
                                tryCompress(newQuality);
                            } else {
                                // Too small, we can increase quality
                                minQuality = q; // Current quality works, we can try higher
                                const newQuality = (q + maxQuality) / 2; // Try higher quality
                                if (Math.abs(newQuality - q) < 0.01 || newQuality >= maxQuality) {
                                    // Quality difference too small or reached maximum, use current blob
                                    const compressedFile = new File([finalBlob], file.name, {
                                        type: file.type,
                                        lastModified: Date.now()
                                    });
                                    resolve(compressedFile);
                                    return;
                                }
                                tryCompress(newQuality);
                            }
                        });
                    }, file.type, q);
                };
                
                // Start compression
                tryCompress(quality);
            };
            
            img.onerror = () => {
                reject(new Error('Failed to load image'));
            };
            
            img.src = e.target.result;
        };
        
        reader.onerror = () => {
            reject(new Error('Failed to read file'));
        };
        
        reader.readAsDataURL(file);
    }

}
