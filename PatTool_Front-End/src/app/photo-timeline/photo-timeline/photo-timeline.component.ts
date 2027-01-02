import { Component, OnInit, OnDestroy, AfterViewInit, ViewChild, ViewChildren, QueryList, ElementRef, HostListener, TemplateRef, ChangeDetectorRef, NgZone, ChangeDetectionStrategy } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterModule } from '@angular/router';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { NavigationButtonsModule } from '../../shared/navigation-buttons/navigation-buttons.module';
import { SlideshowModalModule } from '../../shared/slideshow-modal/slideshow-modal.module';
import { SlideshowModalComponent, SlideshowImageSource, SlideshowAddToDbEvent, SlideshowLocationEvent } from '../../shared/slideshow-modal/slideshow-modal.component';
import { ActivityPhotoMarker, TraceViewerModalComponent, slideshowPhotoMarker } from '../../shared/trace-viewer-modal/trace-viewer-modal.component';
import { isValidGeoCoordinate } from '../../shared/geo-coordinates.util';
import { hasValidDepartureLocation } from '../../shared/start-location.util';
import { VideoshowModalModule } from '../../shared/videoshow-modal/videoshow-modal.module';
import { VideoshowModalComponent, VideoshowVideoSource, VIDEOSHOW_OPEN_EVENT, VIDEOSHOW_CLOSE_EVENT } from '../../shared/videoshow-modal/videoshow-modal.component';
import { PhotoTimelineService, TimelineResponse, TimelineGroup, TimelinePhoto, FsPhotoLink } from '../../services/photo-timeline.service';
import { EventCardOverlayComponent } from '../../shared/event-card-modal/event-card-overlay.component';
import { MembersService } from '../../services/members.service';
import { FileService } from '../../services/file.service';
import { UploadConfigService } from '../../services/upload-config.service';
import { FriendsService } from '../../services/friends.service';
import { Friend, FriendGroup } from '../../model/friend';
import { NgbModal, NgbModalRef, NgbModule } from '@ng-bootstrap/ng-bootstrap';
import { VideoCompressionService } from '../../services/video-compression.service';
import { VideoUploadProcessingService } from '../../services/video-upload-processing.service';
import { asyncScheduler, firstValueFrom, forkJoin, of, Subscription } from 'rxjs';
import { map, distinctUntilChanged, catchError, take, switchMap, finalize, observeOn, timeout } from 'rxjs/operators';
import { DomSanitizer, SafeUrl, SafeStyle, SafeResourceUrl } from '@angular/platform-browser';
import { environment } from '../../../environments/environment';
import { buildPhotosShareLink } from '../../shared/share-deep-link.util';
import { preferNativeFileShare } from '../../shared/clipboard-copy';
import {
    shareActivityImageOnWhatsApp,
    whatsappShareInfoI18nKey,
    whatsappShareOutcomeHintKey
} from '../../shared/share-whatsapp-image.util';
import { EvenementsService } from '../../services/evenements.service';
import { parseYoutubeVideoId, resolveUrlEventTypeForLink } from '../../shared/youtube-video-id.util';
import { YoutubePlayerService } from '../../services/youtube-player.service';
import { offlineTraceIdForWall, OfflineTracesStore } from '../../gps-track/offline-traces.store';
import { ApiService } from '../../services/api.service';
import { MEDIA_SKIN_IDS, MediaSkinId, readMediaSkin, writeMediaSkin, mediaSkinAfterAccountLoad } from '../../services/media-skin';
import { KeycloakService } from '../../keycloak/keycloak.service';
import { DiscussionService } from '../../services/discussion.service';
import { EventColorService } from '../../services/event-color.service';
import { DiscussionModalComponent } from '../../communications/discussion-modal/discussion-modal.component';
import { CommentaryEditor } from '../../commentary-editor/commentary-editor';
import { Evenement } from '../../model/evenement';
import { Commentary } from '../../model/commentary';
import { UrlEvent } from '../../model/url-event';
import { Member } from '../../model/member';
import { ScaleRowToFitDirective } from './scale-row-to-fit.directive';
import { computeTrackStatsFromFileContent } from '../track-route-stats.util';
import { getEventTypeFaIconSuffix } from '../../shared/event-type-icon.util';
import { formatDaysUntilLcd, getDaysUntilEventStart, getDaysUntilLcdDigits } from '../../shared/event-days-lcd.util';
import { TodoListDetailOverlayService } from '../../todolists/todo-list-detail-overlay.service';
import { NoteDetailOverlayService } from '../../notes/note-detail-overlay.service';
import { AssistantLaunchService } from '../../services/assistant-launch.service';
import { OdsEditorLaunchService } from '../../ods-editor/ods-editor-launch.service';
import { isOdsFile as isOdsSpreadsheetFile } from '../../shared/uploaded-file-types';

const PHOTO_WALL_ILLUSION_SKINS: readonly MediaSkinId[] = [
    'kanizsa', 'cafewall', 'penrose', 'scintille', 'barber',
    'ebbinghaus', 'zollner', 'necker', 'ouchi', 'ehrenstein'
];

const PHOTO_WALL_SCENE_SKINS: readonly MediaSkinId[] = [
    'atelier', 'glacier', 'encre', 'chaux', 'abysse'
];

const BUFFER_AHEAD = 3;
/** Smaller first API page for faster time-to-first-event. */
const FIRST_PAGE_SIZE = 4;
/** Number of groups (activities) to load per API request after the first page. */
const PAGE_SIZE = 12;
/** Name search: wait for 2 characters so a single letter never scans the whole wall. */
const SEARCH_MIN_CHARS = 2;
const SEARCH_DEBOUNCE_MS = 500;
/** Activities revealed on first paint before scroll loads more. */
const INITIAL_VISIBLE_GROUPS = 1;
/** Thumbnails eagerly queued per group after first paint (0 = viewport IO only at open). */
const WALL_INITIAL_PRELOAD_THUMBS_PER_GROUP = 0;
/** Max masonry tiles per event in all-events wall until the user expands (single-event wall: no cap). */
const WALL_MASONRY_GRID_CAP = 10;
/** Reveal up to this many buffered events from the first API page without extra round-trips. */
const WALL_BUFFER_DRAIN_TARGET = 3;
/** Delay before starting the parallel video-only timeline stream. */
const VIDEO_TIMELINE_START_DELAY_MS = 5000;
/** Delay before loading the on-this-day banner. */
const ON_THIS_DAY_DELAY_MS = 4000;
/** Max full video blobs kept on the wall (off-screen files are revoked). */
const WALL_VIDEO_BLOB_CACHE_CAP = 8;
/** Max thumbnail blob URLs kept; off-screen tiles reload via IntersectionObserver. */
const WALL_THUMB_BLOB_CACHE_CAP = 160;
/** Approximate height of an event block (px) to preload 3 events ahead. */
const EVENT_BLOCK_HEIGHT_PX = 500;
const PREFETCH_EVENTS_AHEAD = 3;

export interface GroupMediaItem {
    type: 'photo' | 'video';
    item: TimelinePhoto;
    photoIndex?: number; // index among photos only (for the slideshow)
}
const SCROLL_THRESHOLD_PX = Math.max(400, PREFETCH_EVENTS_AHEAD * EVENT_BLOCK_HEIGHT_PX);
/** Max longest side (px) for server wall previews; must stay in sync with API clamp in FileRestController / file.service. */
const WALL_THUMB_MAX_EDGE_CAP = 800;
/** Lower resolution while the first events paint (faster JPEG generation + download). */
const WALL_INITIAL_THUMB_MAX_EDGE = 420;
/** Max concurrent wall media HTTP fetches (thumbs + inline videos) to avoid stampedes. */
const WALL_MEDIA_MAX_PARALLEL = 12;

/**
 * Longest side for wall thumbnails: masonry tiles are column-wide, but portrait photos are often
 * much taller than the column — the longest on-screen edge must drive resolution, not width alone.
 */
function getAdaptiveThumbMaxEdge(): number {
    if (typeof window === 'undefined') {
        return 1024;
    }
    const w = window.innerWidth;
    const h = window.innerHeight;
    const dpr = Math.min(Math.max(window.devicePixelRatio || 1, 1), 3.5);

    let columnCss: number;
    if (w <= 480) {
        columnCss = Math.max(220, w - 20);
    } else if (w <= 768) {
        columnCss = Math.max(240, (w - 28) / 2 + 32);
    } else if (w <= 1200) {
        columnCss = Math.max(280, (w - 36) / 3 + 28);
    } else {
        columnCss = Math.max(300, (w - 44) / 4 + 28);
    }

    // Portrait / tall tiles: longest displayed side often ≈ column × aspect; bound by viewport height.
    const tallTileGuess = Math.min(h * 0.55, columnCss * 2.2);
    const approxCssMaxEdge = Math.max(columnCss, tallTileGuess);

    const requested = Math.ceil(approxCssMaxEdge * dpr);
    return Math.min(WALL_THUMB_MAX_EDGE_CAP, Math.max(360, requested));
}

function getWallThumbMaxEdge(initialBatch: boolean): number {
    return initialBatch ? WALL_INITIAL_THUMB_MAX_EDGE : getAdaptiveThumbMaxEdge();
}

/** A live Continuer stream shares this origin. Leave it a free connection. */
function radioStreamIsLive(): boolean {
    if (typeof document === 'undefined') {
        return false;
    }
    const nodes = document.querySelectorAll('audio[data-pat-radio="1"]');
    for (const node of Array.from(nodes)) {
        if (!(node instanceof HTMLAudioElement)) {
            continue;
        }
        if (node.dataset['patUserPaused'] === '1') {
            continue;
        }
        if ((node.src || node.currentSrc) && !node.paused && !node.ended && !node.error) {
            return true;
        }
    }
    return false;
}

/** Returns the max concurrent fetch parallelism adapted to the network connection quality. */
function getAdaptiveMaxParallel(): number {
    const conn = (navigator as any)?.connection;
    let cap = WALL_MEDIA_MAX_PARALLEL;
    if (conn?.effectiveType === 'slow-2g' || conn?.effectiveType === '2g') {
        cap = 3;
    } else if (conn?.effectiveType === '3g') {
        cap = 6;
    }
    if (radioStreamIsLive()) {
        cap = Math.min(cap, 3);
    }
    return cap;
}
/**
 * Queue wall preview fetches for every photo in a revealed group so late items in `fileUploadeds`
 * do not wait for scroll. Capped to avoid enqueuing thousands of jobs for one event; beyond this,
 * IntersectionObserver still loads as the user scrolls. Parallelism stays limited by WALL_MEDIA_MAX_PARALLEL.
 */
const WALL_PRELOAD_THUMBS_PER_GROUP_CAP = 300;

/**
 * Fraction minimale de la tuile vidéo qui doit croiser le viewport pour autoriser la lecture
 * auto sur le mur (évite le démarrage alors que la vidéo est à peine hors ligne de flottaison).
 */
const WALL_VIDEO_AUTOPLAY_MIN_VISIBLE_RATIO = 0.2;
/** Seuils IO pour recevoir {@link IntersectionObserverEntry.intersectionRatio}. */
const WALL_VIDEO_IO_THRESHOLDS: number[] = [0, 0.05, 0.1, 0.2, 0.35, 0.5, 0.75, 1];
/** Mur : téléchargement du fichier vidéo complet ; coupe les requêtes bloquées (sinon spinner infini + slot HS). */
const WALL_VIDEO_FETCH_TIMEOUT_MS = 180_000;
/** Tentatives auto après erreur / timeout avant bouton « réessayer » (évite de boucler sur une 404). */
const WALL_VIDEO_FETCH_MAX_AUTO_RETRIES = 5;

@Component({
    selector: 'app-photo-timeline',
    templateUrl: './photo-timeline.component.html',
    styleUrls: ['./photo-timeline.component.css'],
    changeDetection: ChangeDetectionStrategy.OnPush,
    standalone: true,
    host: {
    class: 'pat-skin-host',
        '[class.radio-skin--classic]': 'radioSkin === "classic"',
        '[class.radio-skin--artdeco]': 'radioSkin === "artdeco"',
        '[class.radio-skin--synthwave]': 'radioSkin === "synthwave"',
        '[class.radio-skin--spaceage]': 'radioSkin === "spaceage"',
        '[class.radio-skin--military]': 'radioSkin === "military"',
        '[class.radio-skin--steampunk]': 'radioSkin === "steampunk"',
        '[class.radio-skin--aurora]': 'radioSkin === "aurora"',
    '[class.radio-skin--aurorose]': 'radioSkin === "aurorose"',
    '[class.radio-skin--aurazur]': 'radioSkin === "aurazur"',
    '[class.radio-skin--auraube]': 'radioSkin === "auraube"',
        '[class.radio-skin--noir]': 'radioSkin === "noir"',
        '[class.radio-skin--bamboo]': 'radioSkin === "bamboo"',
        '[class.radio-skin--porcelain]': 'radioSkin === "porcelain"',
        '[class.radio-skin--carbon]': 'radioSkin === "carbon"',
        '[class.radio-skin--candy]': 'radioSkin === "candy"',
        '[class.radio-skin--espace]': 'radioSkin === "espace"',
        '[class.radio-skin--jazz]': 'radioSkin === "jazz"',
        '[class.radio-skin--sakura]': 'radioSkin === "sakura"',
        '[class.radio-skin--dune]': 'radioSkin === "dune"',
        '[class.radio-skin--lagoon]': 'radioSkin === "lagoon"',
        '[class.radio-skin--ember]': 'radioSkin === "ember"',
        '[class.radio-skin--atelier]': 'radioSkin === "atelier"',
        '[class.radio-skin--glacier]': 'radioSkin === "glacier"',
        '[class.radio-skin--encre]': 'radioSkin === "encre"',
        '[class.radio-skin--chaux]': 'radioSkin === "chaux"',
        '[class.radio-skin--abysse]': 'radioSkin === "abysse"',
        '[class.radio-skin--kanizsa]': 'radioSkin === "kanizsa"',
        '[class.radio-skin--cafewall]': 'radioSkin === "cafewall"',
        '[class.radio-skin--penrose]': 'radioSkin === "penrose"',
        '[class.radio-skin--scintille]': 'radioSkin === "scintille"',
        '[class.radio-skin--barber]': 'radioSkin === "barber"',
        '[class.radio-skin--ebbinghaus]': 'radioSkin === "ebbinghaus"',
        '[class.radio-skin--zollner]': 'radioSkin === "zollner"',
        '[class.radio-skin--necker]': 'radioSkin === "necker"',
        '[class.radio-skin--ouchi]': 'radioSkin === "ouchi"',
        '[class.radio-skin--ehrenstein]': 'radioSkin === "ehrenstein"',
        '[class.radio-skin--safran]': 'radioSkin === "safran"',
        '[class.radio-skin--matcha]': 'radioSkin === "matcha"',
        '[class.radio-skin--grenat]': 'radioSkin === "grenat"',
        '[class.radio-skin--citron]': 'radioSkin === "citron"',
        '[class.radio-skin--patine]': 'radioSkin === "patine"',
        '[class.radio-skin--lavande]': 'radioSkin === "lavande"',
        '[class.radio-skin--corail]': 'radioSkin === "corail"',
        '[class.radio-skin--iris]': 'radioSkin === "iris"',
        '[class.radio-skin--miel]': 'radioSkin === "miel"',
        '[class.radio-skin--pistache]': 'radioSkin === "pistache"',
        '[class.radio-skin--standard]': 'radioSkin === "standard"',
        '[class.radio-skin--standard2]': 'radioSkin === "standard2"'
    },
    imports: [
        CommonModule,
        FormsModule,
        RouterModule,
        TranslateModule,
        NgbModule,
        NavigationButtonsModule,
        SlideshowModalModule,
        VideoshowModalModule,
        TraceViewerModalComponent,
        EventCardOverlayComponent,
        ScaleRowToFitDirective,
        CommentaryEditor
    ]
})
export class PhotoTimelineComponent implements OnInit, OnDestroy, AfterViewInit {
    radioSkin: MediaSkinId = readMediaSkin() ?? 'classic';
    skinMenuOpen = false;
    readonly illusionSkins = PHOTO_WALL_ILLUSION_SKINS;
    readonly sceneSkins = PHOTO_WALL_SCENE_SKINS;
    readonly standardSkins = ['standard', 'standard2'] as const;
    private skinChosen = false;
    private skinLoadSub?: Subscription;

    @ViewChild('slideshowModalComponent') slideshowModalComponent!: SlideshowModalComponent;
    @ViewChild('traceViewerModalComponent') traceViewerModalComponent!: TraceViewerModalComponent;
    @ViewChild('videoshowModalComponent') videoshowModalComponent!: VideoshowModalComponent;
    @ViewChild('scrollSentinel') scrollSentinel!: ElementRef;
    @ViewChild('imageCompressionModal') imageCompressionModal!: TemplateRef<any>;
    @ViewChild('wallUploadLogsModal') wallUploadLogsModal!: TemplateRef<any>;
    @ViewChild('wallQualitySelectionModal') wallQualitySelectionModal!: TemplateRef<any>;
    @ViewChild('wallUploadLogContent') wallUploadLogContent?: ElementRef<HTMLElement>;
    @ViewChild('wallWhatsappShareModal') wallWhatsappShareModal!: TemplateRef<any>;
    @ViewChild('wallShareByEmailModal') wallShareByEmailModal!: TemplateRef<any>;
    @ViewChild('wallEventAccessUsersModal') wallEventAccessUsersModal!: TemplateRef<any>;
    @ViewChild('wallCommentsModal') wallCommentsModal!: TemplateRef<any>;
    @ViewChild('wallLinksModal') wallLinksModal!: TemplateRef<any>;

    /** Loaded on demand when opening « Commentaires » from the wall (same editor as détail événement). */
    wallCommentaryEvent: Evenement | null = null;
    wallCommentaryLoading = false;
    wallCommentaryLoadingName = '';
    private wallCommentaryLoadingEventId = '';
    private wallCommentsModalRef: NgbModalRef | null = null;
    private wallDiscussionModalRef: NgbModalRef | null = null;

    /** Loaded on demand when opening « Liens » from the wall. */
    wallLinksEvent: Evenement | null = null;
    wallLinksLoading = false;
    wallLinksLoadingName = '';
    wallLinksGroup: TimelineGroup | null = null;
    isAddingWallUrlEvent = false;
    newWallUrlEvent = new UrlEvent('', new Date(), '', '', '');
    editingWallUrlEventIndex = -1;
    editingWallUrlEvent = new UrlEvent('', new Date(), '', '', '');
    private wallLinksModalRef: NgbModalRef | null = null;
    private readonly wallUrlEventTypes: { id: string; label: string }[] = [
        { id: 'MAP', label: 'EVENTHOME.URL_TYPE_CARTE' },
        { id: 'DOCUMENTATION', label: 'EVENTHOME.URL_TYPE_DOCUMENTATION' },
        { id: 'FICHE', label: 'EVENTHOME.URL_TYPE_FICHE' },
        { id: 'OTHER', label: 'EVENTHOME.URL_TYPE_OTHER' },
        { id: 'PHOTOS', label: 'EVENTHOME.URL_TYPE_PHOTOS' },
        { id: 'PHOTOFROMFS', label: 'EVENTHOME.URL_TYPE_PHOTOFROMFS' },
        { id: 'VIDEO', label: 'EVENTHOME.URL_TYPE_VIDEO' },
        { id: 'YOUTUBE', label: 'EVENTHOME.URL_TYPE_YOUTUBE' },
        { id: 'WEBSITE', label: 'EVENTHOME.URL_TYPE_WEBSITE' },
        { id: 'WHATSAPP', label: 'EVENTHOME.URL_TYPE_WHATSAPP' }
    ];
    /** Masonry wall videos: playback only when visible in the viewport. */
    @ViewChildren('wallTimelineVideo', { read: ElementRef }) wallTimelineVideos!: QueryList<ElementRef<HTMLVideoElement>>;
    @ViewChildren('wallYoutubeEmbed', { read: ElementRef }) wallYoutubeEmbeds!: QueryList<ElementRef<HTMLIFrameElement>>;

    visibleGroups: TimelineGroup[] = [];
    /** True while revealInitialBatch runs — skips per-item observer setup (avoids NG0100 on count). */
    private revealingInitialBatch = false;
    bufferedGroups: TimelineGroup[] = [];
    bufferedVideoGroups: TimelineGroup[] = [];
    onThisDay: TimelinePhoto[] = [];

    isLoading = true;
    isFetching = false;
    isFetchingVideos = false;
    errorMessage = '';
    searchFilter = '';
    /** Visibility filter: 'all', 'public', 'private', 'friends', or friend group id (same as home-evenements). */
    selectedVisibilityFilter = 'all';
    friendGroups: FriendGroup[] = [];
    hasMore = true;
    hasMoreVideos = true;

    compressImages = true;
    /** Image compression modal: count shown in translated message (slideshow + mur). */
    imageCountForModal = 1;
    /**
     * Mode du modal de compression — voir
     * `element-evenement.component.ts` pour la sémantique complète.
     *  - 'normal'   : modal classique (switch on/off + détails)
     *  - 'allUnder' : toutes les images sont déjà ≤ `app.imagemaxsizekb`
     *                  → on remplace le switch par un message explicatif.
     */
    imageCompressionMode: 'normal' | 'allUnder' = 'normal';
    /** Seuil (KB) lu sur le backend ; affiché dans le message du modal. */
    imageMaxSizeKbForModal = 0;
    /** Taille (KB) de l'image quand on n'en a qu'une (message « single »). */
    imageSingleSizeKbForModal = 0;
    /**
     * Nombre d'images déjà ≤ seuil dans le lot — pour la note `partial`
     * affichée dans le mode normal lorsque seulement certaines images sont
     * concernées (0 si la note ne doit pas s'afficher).
     */
    imagesUnderThresholdForPartialNote = 0;
    isUploading = false;
    /** True while a multi-file wall upload (with progress modal) is running — overlay wording. */
    wallBulkFileUploadActive = false;
    uploadMessage = '';
    uploadSuccess = false;

    /** Mur : upload multi-fichiers (même accept que détail événement). */
    wallUploadLogs: string[] = [];
    wallUploadLogsModalRef: NgbModalRef | null = null;
    wallUploadLastError: string | null = null;
    wallUploadLastErrorDetail = '';
    wallUploadPollIntervalId: ReturnType<typeof setInterval> | null = null;
    /** Dernière requête getUploadLogs du polling mur (une seule à la fois, évite d’empiler des centaines de Subscription). */
    private wallUploadLogsPollSub: Subscription | null = null;
    videoCountForModal = 0;
    selectedCompressionQuality: 'low' | 'medium' | 'high' | 'very-high' | 'original' = 'very-high';
    private qualityModalRef: NgbModalRef | null = null;

    thumbnailCache: Map<string, string> = new Map();
    private wallTraceActivity: TimelineGroup | null = null;
    /** Parsed distance / D+ for Mongo-backed tracks (photo wall table), keyed by GridFS id. */
    wallTrackStats: Map<string, {
        loading: boolean;
        error?: boolean;
        distanceKm: number | null;
        elevationGainM: number | null;
        /** From trace file (GPX time, TCX Time, …), ISO string */
        fileDateIso: string | null;
    }> = new Map();
    /** GridFS ids already stored on this device for offline trace viewing. */
    private wallOfflineSavedIds = new Set<string>();
    private wallOfflineSavingIds = new Set<string>();
    private wallOfflineSavingEvents = new Set<string>();
    wallOfflineNotice = '';
    wallOfflineNoticeEventId = '';
    wallOfflineNoticeOk = false;
    private wallOfflineNoticeTimer: ReturnType<typeof setTimeout> | null = null;
    /** Tri du tableau des traces GPS (clé = eventId). */
    private wallTrackTableSort = new Map<string, {
        col: 'name' | 'file' | 'owner' | 'date' | 'km' | 'elev';
        asc: boolean;
    }>();
    /** Tableau traces : déplié = toutes les lignes ; sinon une seule (clé = eventId). */
    private wallTrackTableExpanded = new Map<string, boolean>();
    /** Tri du tableau des PDF (clé = eventId). */
    private wallPdfTableSort = new Map<string, {
        col: 'name' | 'file' | 'owner';
        asc: boolean;
    }>();
    /** Tableau PDF : déplié = toutes les lignes ; sinon une seule (clé = eventId). */
    private wallPdfTableExpanded = new Map<string, boolean>();
    /** Tri du tableau des ODS (clé = eventId). */
    private wallOdsTableSort = new Map<string, {
        col: 'name' | 'file' | 'owner';
        asc: boolean;
    }>();
    /** Tableau ODS : déplié = toutes les lignes ; sinon une seule (clé = eventId). */
    private wallOdsTableExpanded = new Map<string, boolean>();
    loadingThumbnails: Set<string> = new Set();
    videoUrlCache: Map<string, string> = new Map();
    videoSafeUrlCache: Map<string, SafeUrl> = new Map(); // same SafeUrl instance to avoid reloads
    loadingVideos: Set<string> = new Set();
    /** YouTube masonry tiles: iframe is created only after the tile is near the viewport. */
    private youtubeEmbedReadyIds = new Set<string>();
    private youtubeEmbedSafeCache = new Map<string, SafeResourceUrl>();
    /** Ids held while videoshow is open so wall embeds cannot keep playing in the background. */
    private wallYoutubeIdsHeldWhileVideoshow: string[] = [];
    /** Compteur d'échecs réseau / timeout par fichier ; réinitialisé après succès ou reload timeline. */
    private wallVideoFetchAttemptCount = new Map<string, number>();
    /** Après {@link WALL_VIDEO_FETCH_MAX_AUTO_RETRIES} échecs : spinner remplacé par un bouton réessayer. */
    private wallVideoHardFailedIds = new Set<string>();
    /** First silent start of a wall preview. Later calls do not undo a user unmute. */
    private silencedWallVideos = new WeakSet<HTMLVideoElement>();

    userId = '';
    private nextPage = 0;
    private nextPageVideos = 0;
    /** Mongo event offsets returned by the API (accurate after post-filter). */
    private nextEventOffset = 0;
    private nextVideoEventOffset = 0;
    private subscriptions: Subscription[] = [];
    private intersectionObserver: IntersectionObserver | null = null;
    private wallVideoIntersectionObserver: IntersectionObserver | null = null;
    private wallVideoQuerySub: Subscription | null = null;
    /**
     * Overlays that cover the wall (trace, slideshow, videoshow, event card).
     * IntersectionObserver still sees the tiles in the viewport, so autoplay must be gated.
     */
    private wallVideoSuspendReasons = new Set<string>();
    /** Trace viewer can replace an open modal; pair each open with its closed event. */
    private wallTraceViewerOpenCount = 0;
    /** Met en pause les vidéos du mur quand l’onglet est en arrière-plan. */
    private readonly onDocumentVisibilityChange = (): void => {
        if (this.destroyed || typeof document === 'undefined') {
            return;
        }
        if (document.hidden) {
            this.pauseAllWallTimelineVideos();
        }
    };
    private readonly onGlobalVideoshowOpen = (): void => {
        if (this.destroyed) {
            return;
        }
        this.ngZone.run(() => {
            this.suspendWallVideoPlayback('videoshow');
            this.suspendWallYoutubeEmbedsForVideoshow();
            this.youtubePlayer.close();
        });
    };
    private readonly onGlobalVideoshowClose = (): void => {
        if (this.destroyed) {
            return;
        }
        this.ngZone.run(() => {
            this.onWallVideoshowClosed();
            this.resumeWallVideoPlayback('videoshow');
        });
    };
    /** Loads masonry photos / videos only when near the viewport. */
    private wallMediaObserver: IntersectionObserver | null = null;
    private wallFetchActive = 0;
    private wallFetchQueue: Array<() => void> = [];
    /** Debounce handle: batches rapid markForCheck() calls from thumbnail/video load callbacks into one CD cycle. */
    private cdrScheduleId: ReturnType<typeof setTimeout> | null = null;
    /** Coalesces scroll / IO revealMore calls into the next animation frame (avoids NG0100). */
    private revealMoreScheduled = false;
    /** WeakMap cache so getGroupMedia() does not rebuild arrays on every Angular CD cycle. */
    private groupMediaCache = new WeakMap<TimelineGroup, GroupMediaItem[]>();
    private groupBadgeLinksCache = new WeakMap<TimelineGroup, FsPhotoLink[]>();
    private groupTrackLinksCache = new WeakMap<TimelineGroup, FsPhotoLink[]>();
    /** Events whose masonry grid shows all media (not capped at {@link WALL_MASONRY_GRID_CAP}). */
    private wallMasonryExpandedEventIds = new Set<string>();
    private wallBufferDrainScheduled = false;
    private imageCompressionModalRef: NgbModalRef | null = null;
    private currentFsSlideshowEventId = '';
    /** True when at least one photo was added to DB during the current slideshow session; used to refresh timeline on close */
    private addedPhotoToDbDuringSlideshow = false;
    /** Set to true in ngOnDestroy so pending setTimeout/async callbacks can no-op and avoid memory leaks */
    private destroyed = false;
    /** Incremented on each full wall reset so stale HTTP / fetch callbacks do not mutate state or retain blobs. */
    private timelineLoadGeneration = 0;
    /** After first photo-timeline response is handled, start on-this-day (avoids competing with wall thumbnails on the shared fetch queue). */
    private onThisDayApiScheduled = false;
    /**
     * Home-evenements opens a single stream and displays cards as they arrive; here we avoid launching
     * two heavy Mongo queries (photos + videos-only) in parallel at cold start.
     */
    private videoTimelineFetchStarted = false;
    private searchDebounceId: ReturnType<typeof setTimeout> | null = null;
    private videoTimelineDelayId: ReturnType<typeof setTimeout> | null = null;
    private onThisDayDelayId: ReturnType<typeof setTimeout> | null = null;
    private pendingTimeouts: ReturnType<typeof setTimeout>[] = [];
    private idleCallbackIds: number[] = [];
    private pendingObjectUrls: string[] = [];
    private objectUrlTimers: ReturnType<typeof setTimeout>[] = [];
    /** When set, timeline shows only photos/videos for this event (from query param eventId). */
    filterEventId: string | undefined;

    /** Photo wall: sharing (owner only), same flow as event detail */
    shareWallContextGroup: TimelineGroup | null = null;

    /** Per-event refresh: eventIds with an in-flight timeline refetch */
    private readonly refreshingGroupEventIds = new Set<string>();
    wallWhatsappShareMessage = '';
    /** fieldId image pour WhatsApp (1ʳᵉ photo mur ou thumbnail activité). */
    private wallShareImageFieldId: string | null = null;
    /** Feedback après partage (ex. photo copiée → coller dans WhatsApp). */
    wallWhatsappShareFeedback = '';
    private wallWhatsappShareModalRef: NgbModalRef | null = null;
    private wallShareByEmailModalRef: NgbModalRef | null = null;
    wallShareByEmailPatToolSelected: string[] = [];
    wallShareByEmailPatToolSelectedSet = new Set<string>();
    wallShareByEmailExternalEmails = '';
    wallShareByEmailMessage = '';
    wallShareByEmailMailLang = 'fr';
    wallShareByEmailMailLangOptions: { code: string; labelKey: string; flagCode: string }[] = [
        { code: 'fr', labelKey: 'EVENTELEM.SHARE_MAIL_LANG_FR', flagCode: 'fr' },
        { code: 'en', labelKey: 'EVENTELEM.SHARE_MAIL_LANG_EN', flagCode: 'gb' },
        { code: 'de', labelKey: 'EVENTELEM.SHARE_MAIL_LANG_DE', flagCode: 'de' },
        { code: 'es', labelKey: 'EVENTELEM.SHARE_MAIL_LANG_ES', flagCode: 'es' },
        { code: 'it', labelKey: 'EVENTELEM.SHARE_MAIL_LANG_IT', flagCode: 'it' },
        { code: 'el', labelKey: 'EVENTELEM.SHARE_MAIL_LANG_EL', flagCode: 'gr' },
        { code: 'he', labelKey: 'EVENTELEM.SHARE_MAIL_LANG_HE', flagCode: 'il' },
        { code: 'jp', labelKey: 'EVENTELEM.SHARE_MAIL_LANG_JP', flagCode: 'jp' },
        { code: 'ru', labelKey: 'EVENTELEM.SHARE_MAIL_LANG_RU', flagCode: 'ru' },
        { code: 'cn', labelKey: 'EVENTELEM.SHARE_MAIL_LANG_CN', flagCode: 'cn' },
        { code: 'ar', labelKey: 'EVENTELEM.SHARE_MAIL_LANG_AR', flagCode: 'sa' },
        { code: 'in', labelKey: 'EVENTELEM.SHARE_MAIL_LANG_IN', flagCode: 'in' }
    ];
    wallShareByEmailAllMembers: Member[] = [];
    wallShareByEmailLoading = false;
    wallShareByEmailSending = false;
    wallShareByEmailError: string | null = null;
    wallShareByEmailSuccess: string | null = null;
    wallShareEmailEventAccessUsers: Member[] = [];

    /** "Users with access" modal (click on visibility badge), same API as event detail */
    wallEventAccessUsers: Member[] = [];
    wallEventAccessLoading = false;
    wallEventAccessContextGroup: TimelineGroup | null = null;
    private wallEventAccessModalRef: NgbModalRef | null = null;
    /** Incremented on each badge click; ignores stale HTTP responses (prevents double-open). */
    private wallEventAccessLoadSeq = 0;
    private wallEventAccessOpenTimer: ReturnType<typeof setTimeout> | null = null;

    constructor(
        private photoTimelineService: PhotoTimelineService,
        private membersService: MembersService,
        private fileService: FileService,
        private uploadConfigService: UploadConfigService,
        private friendsService: FriendsService,
        private evenementsService: EvenementsService,
        private discussionService: DiscussionService,
        private eventColorService: EventColorService,
        private modalService: NgbModal,
        private translate: TranslateService,
        private cdr: ChangeDetectorRef,
        private sanitizer: DomSanitizer,
        private route: ActivatedRoute,
        private router: Router,
        private keycloakService: KeycloakService,
        private ngZone: NgZone,
        private videoCompressionService: VideoCompressionService,
        private videoUploadProcessingService: VideoUploadProcessingService,
        private todoListOverlay: TodoListDetailOverlayService,
        private noteOverlay: NoteDetailOverlayService,
        private assistantLaunch: AssistantLaunchService,
        private odsEditorLaunch: OdsEditorLaunchService,
        private apiService: ApiService,
        private youtubePlayer: YoutubePlayerService,
        private offlineTraces: OfflineTracesStore
    ) {
        // Pré-charge `app.imagemaxsizekb` côté backend pour pouvoir adapter
        // le modal de compression dès la première sélection / "Ajouter dans
        // la DB" depuis le slideshow.
        this.uploadConfigService.preload();
    }

    ngOnInit(): void {
        this.restoreSkin();
        window.addEventListener('patradiolook', this.onSharedSkin);
        this.waitForUser();
        // React to query param changes (e.g. "View all events" clears eventId) so the timeline reloads
        const paramSub = this.route.queryParamMap.pipe(
            map(q => q.get('eventId')),
            map(id => (id != null && id.trim() !== '') ? id.trim() : undefined),
            distinctUntilChanged()
        ).subscribe(eventId => {
            if (this.filterEventId === eventId) return;
            this.filterEventId = eventId;
            if (this.userId) {
                this.loadTimeline();
            }
            this.cdr.markForCheck();
        });
        this.subscriptions.push(paramSub);
        this.subscriptions.push(
            this.offlineTraces.summaries$.subscribe((list) => {
                this.wallOfflineSavedIds = new Set(
                    list.filter((t) => t.source === 'photo-wall' && t.fieldId).map((t) => t.fieldId as string)
                );
                this.cdr.markForCheck();
            })
        );
        if (typeof window !== 'undefined') {
            window.addEventListener(VIDEOSHOW_OPEN_EVENT, this.onGlobalVideoshowOpen);
            window.addEventListener(VIDEOSHOW_CLOSE_EVENT, this.onGlobalVideoshowClose);
        }
    }

    ngOnDestroy(): void {
        window.removeEventListener('patradiolook', this.onSharedSkin);
        this.skinLoadSub?.unsubscribe();
        this.destroyed = true;
        if (this.wallOfflineNoticeTimer != null) {
            clearTimeout(this.wallOfflineNoticeTimer);
            this.wallOfflineNoticeTimer = null;
        }
        this.timelineLoadGeneration++;
        this.subscriptions.forEach(s => s.unsubscribe());
        this.subscriptions = [];
        this.fsSlideshowSubs.forEach(s => { if (s && !s.closed) s.unsubscribe(); });
        this.fsSlideshowSubs = [];
        if (this.searchDebounceId != null) {
            clearTimeout(this.searchDebounceId);
            this.searchDebounceId = null;
        }
        this.clearDeferredWallTimers();
        this.clearPendingObjectUrls();
        try {
            this.youtubePlayer.close();
        } catch {
            /* ignore */
        }
        if (this.cdrScheduleId != null) {
            clearTimeout(this.cdrScheduleId);
            this.cdrScheduleId = null;
        }
        if (this.intersectionObserver) {
            this.intersectionObserver.disconnect();
            this.intersectionObserver = null;
        }
        if (this.imageCompressionModalRef) {
            try { this.imageCompressionModalRef.dismiss(); } catch (_) {}
            this.imageCompressionModalRef = null;
        }
        this.stopWallUploadLogPolling();
        if (this.qualityModalRef) {
            try { this.qualityModalRef.dismiss(); } catch (_) {}
            this.qualityModalRef = null;
        }
        if (this.wallUploadLogsModalRef) {
            try { this.wallUploadLogsModalRef.dismiss(); } catch (_) {}
            this.wallUploadLogsModalRef = null;
        }
        if (this.wallWhatsappShareModalRef) {
            try { this.wallWhatsappShareModalRef.dismiss(); } catch (_) {}
            this.wallWhatsappShareModalRef = null;
        }
        if (this.wallShareByEmailModalRef) {
            try { this.wallShareByEmailModalRef.dismiss(); } catch (_) {}
            this.wallShareByEmailModalRef = null;
        }
        if (this.wallEventAccessModalRef) {
            try { this.wallEventAccessModalRef.dismiss(); } catch (_) {}
            this.wallEventAccessModalRef = null;
        }
        if (this.wallCommentsModalRef) {
            try { this.wallCommentsModalRef.dismiss(); } catch (_) {}
            this.wallCommentsModalRef = null;
        }
        if (this.wallLinksModalRef) {
            try { this.wallLinksModalRef.dismiss(); } catch (_) {}
            this.wallLinksModalRef = null;
        }
        if (this.wallDiscussionModalRef) {
            try { this.wallDiscussionModalRef.dismiss(); } catch (_) {}
            this.wallDiscussionModalRef = null;
        }
        if (this.wallEventAccessOpenTimer != null) {
            clearTimeout(this.wallEventAccessOpenTimer);
            this.wallEventAccessOpenTimer = null;
        }
        this.wallVideoSuspendReasons.clear();
        this.wallTraceViewerOpenCount = 0;
        this.pauseAllWallTimelineVideos();
        this.releaseWallTimelineVideoElements();
        this.thumbnailCache.forEach(url => {
            if (url.startsWith('blob:')) URL.revokeObjectURL(url);
        });
        this.thumbnailCache.clear();
        this.loadingThumbnails.clear();
        this.videoUrlCache.forEach(url => {
            if (url.startsWith('blob:')) URL.revokeObjectURL(url);
        });
        this.videoUrlCache.clear();
        this.videoSafeUrlCache.clear();
        this.youtubeEmbedReadyIds.clear();
        this.youtubeEmbedSafeCache.clear();
        this.loadingVideos.clear();
        if (this.wallVideoIntersectionObserver) {
            this.wallVideoIntersectionObserver.disconnect();
            this.wallVideoIntersectionObserver = null;
        }
        if (this.wallVideoQuerySub) {
            this.wallVideoQuerySub.unsubscribe();
            this.wallVideoQuerySub = null;
        }
        if (typeof document !== 'undefined') {
            document.removeEventListener('visibilitychange', this.onDocumentVisibilityChange);
        }
        if (typeof window !== 'undefined') {
            window.removeEventListener(VIDEOSHOW_OPEN_EVENT, this.onGlobalVideoshowOpen);
            window.removeEventListener(VIDEOSHOW_CLOSE_EVENT, this.onGlobalVideoshowClose);
        }
        if (this.wallMediaObserver) {
            this.wallMediaObserver.disconnect();
            this.wallMediaObserver = null;
        }
        this.wallFetchQueue = [];
    }

    ngAfterViewInit(): void {
        this.wallVideoIntersectionObserver = new IntersectionObserver(
            (entries) => {
                if (this.destroyed) return;
                const suspendPlayback = this.isWallVideoPlaybackSuspended();
                for (const entry of entries) {
                    const v = entry.target as HTMLVideoElement;
                    const visibleEnough =
                        entry.isIntersecting &&
                        entry.intersectionRatio >= WALL_VIDEO_AUTOPLAY_MIN_VISIBLE_RATIO;
                    if (visibleEnough && !suspendPlayback) {
                        this.playWallPreview(v);
                    } else if (document.fullscreenElement !== v && document.pictureInPictureElement !== v) {
                        v.pause();
                    }
                }
            },
            { root: null, rootMargin: '0px', threshold: WALL_VIDEO_IO_THRESHOLDS }
        );
        this.observeWallTimelineVideos();
        this.wallVideoQuerySub = this.wallTimelineVideos.changes.subscribe(() => this.observeWallTimelineVideos());
        if (typeof document !== 'undefined') {
            document.addEventListener('visibilitychange', this.onDocumentVisibilityChange);
        }
    }

    /**
     * La portion visible de la vidéo dans le viewport doit atteindre un minimum de superficie ;
     * aligné sur {@link WALL_VIDEO_AUTOPLAY_MIN_VISIBLE_RATIO}.
     */
    private isWallVideoSubstantiallyVisible(video: HTMLVideoElement): boolean {
        const r = video.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0) {
            return false;
        }
        const vw = typeof window !== 'undefined' ? window.innerWidth : 0;
        const vh = typeof window !== 'undefined' ? window.innerHeight : 0;
        const left = Math.max(r.left, 0);
        const top = Math.max(r.top, 0);
        const right = Math.min(r.right, vw);
        const bottom = Math.min(r.bottom, vh);
        const visibleW = Math.max(0, right - left);
        const visibleH = Math.max(0, bottom - top);
        const visibleArea = visibleW * visibleH;
        const totalArea = r.width * r.height;
        return visibleArea / totalArea >= WALL_VIDEO_AUTOPLAY_MIN_VISIBLE_RATIO - 1e-4;
    }

    /**
     * Wall tiles are previews. They stay silent so a radio left on Continuer
     * is not dropped when the activity photo wall opens.
     */
    private silenceWallVideo(v: HTMLVideoElement): void {
        v.dataset['patPreview'] = '1';
        if (this.silencedWallVideos.has(v)) {
            return;
        }
        this.silencedWallVideos.add(v);
        v.defaultMuted = true;
        v.muted = true;
        v.volume = 0;
        v.setAttribute('muted', '');
    }

    private playWallPreview(v: HTMLVideoElement): void {
        this.silenceWallVideo(v);
        const kick = (): void => this.keepRadioAudible();
        void v.play().then(kick).catch(kick);
        setTimeout(kick, 0);
        setTimeout(kick, 350);
    }

    /** A muted preview can still pause the shared radio element. Start that stream again. */
    private keepRadioAudible(): void {
        if (this.destroyed || typeof document === 'undefined') {
            return;
        }
        document.querySelectorAll('audio[data-pat-radio="1"]').forEach((node) => {
            if (!(node instanceof HTMLAudioElement)) {
                return;
            }
            if (node.dataset['patUserPaused'] === '1' || node.dataset['patSkipBackground'] === '1') {
                return;
            }
            if ((!node.src && !node.currentSrc) || node.ended || !node.paused) {
                return;
            }
            void node.play().catch(() => undefined);
        });
    }

    /** Après chargement des métadonnées / données : empêche toute lecture si la tuile n’est pas visible. */
    onWallVideoLoadedData(ev: Event): void {
        if (this.destroyed) {
            return;
        }
        const v = ev.target as HTMLVideoElement;
        this.silenceWallVideo(v);
        if (document.fullscreenElement === v || document.pictureInPictureElement === v) {
            return;
        }
        if (this.isWallVideoPlaybackSuspended() || !this.isWallVideoSubstantiallyVisible(v)) {
            v.pause();
        }
    }

    private isWallVideoPlaybackSuspended(): boolean {
        return this.wallVideoSuspendReasons.size > 0;
    }

    /** Pause wall videos and block IntersectionObserver autoplay while an overlay covers the wall. */
    private suspendWallVideoPlayback(reason: string): void {
        this.wallVideoSuspendReasons.add(reason);
        this.pauseAllWallTimelineVideos(true);
        this.youtubePlayer.close();
    }

    /** Lift the autoplay gate only — do not restart videos that were stopped for the overlay. */
    private resumeWallVideoPlayback(reason: string): void {
        this.wallVideoSuspendReasons.delete(reason);
    }

    private markWallTraceViewerOpened(): void {
        this.wallTraceViewerOpenCount++;
        this.suspendWallVideoPlayback('trace');
    }

    private markWallTraceViewerClosed(): void {
        if (this.wallTraceViewerOpenCount > 0) {
            this.wallTraceViewerOpenCount--;
        }
        if (this.wallTraceViewerOpenCount === 0) {
            this.resumeWallVideoPlayback('trace');
        }
    }

    private pauseAllWallTimelineVideos(includeFullscreenAndPip = false): void {
        if (this.wallTimelineVideos?.length) {
            for (const ref of this.wallTimelineVideos) {
                const v = ref?.nativeElement;
                if (!v) {
                    continue;
                }
                if (!includeFullscreenAndPip && (document.fullscreenElement === v || document.pictureInPictureElement === v)) {
                    continue;
                }
                try {
                    v.pause();
                } catch {
                    /* ignore */
                }
            }
        }
        this.pauseAllWallYoutubeEmbeds();
    }

    private pauseAllWallYoutubeEmbeds(): void {
        const sendPause = (iframe: HTMLIFrameElement | null | undefined): void => {
            if (!iframe?.contentWindow) {
                return;
            }
            try {
                iframe.contentWindow.postMessage(
                    JSON.stringify({ event: 'command', func: 'pauseVideo', args: [] }),
                    '*'
                );
            } catch {
                /* ignore */
            }
        };
        if (this.wallYoutubeEmbeds?.length) {
            for (const ref of this.wallYoutubeEmbeds) {
                sendPause(ref?.nativeElement);
            }
        }
        if (typeof document !== 'undefined') {
            document.querySelectorAll('.wall-youtube-embed iframe').forEach((node) => {
                sendPause(node as HTMLIFrameElement);
            });
        }
    }

    /** Tear down wall YouTube iframes so audio cannot continue behind the videoshow. */
    private suspendWallYoutubeEmbedsForVideoshow(): void {
        this.pauseAllWallYoutubeEmbeds();
        if (this.youtubeEmbedReadyIds.size === 0) {
            return;
        }
        this.wallYoutubeIdsHeldWhileVideoshow = [
            ...new Set([...this.wallYoutubeIdsHeldWhileVideoshow, ...this.youtubeEmbedReadyIds])
        ];
        this.youtubeEmbedReadyIds.clear();
        this.youtubeEmbedSafeCache.clear();
        this.cdr.detectChanges();
    }

    onWallVideoshowClosed(): void {
        if (!this.wallYoutubeIdsHeldWhileVideoshow.length) {
            return;
        }
        for (const id of this.wallYoutubeIdsHeldWhileVideoshow) {
            this.youtubeEmbedReadyIds.add(id);
        }
        this.wallYoutubeIdsHeldWhileVideoshow = [];
        this.scheduleCdr();
    }

    /** Drops decoded video buffers when leaving the wall (blob URLs are revoked separately). */
    private releaseWallTimelineVideoElements(): void {
        if (!this.wallTimelineVideos?.length) {
            return;
        }
        for (const ref of this.wallTimelineVideos) {
            const v = ref?.nativeElement;
            if (!v) {
                continue;
            }
            try {
                v.pause();
                v.removeAttribute('src');
                v.srcObject = null;
                v.load();
            } catch {
                /* ignore */
            }
        }
    }

    /** Re-registers all wall videos with the observer (dynamic masonry list). */
    private observeWallTimelineVideos(): void {
        if (this.destroyed || !this.wallVideoIntersectionObserver) return;
        this.wallVideoIntersectionObserver.disconnect();
        this.wallTimelineVideos.forEach((ref) => {
            this.wallVideoIntersectionObserver!.observe(ref.nativeElement);
        });
    }

    /**
     * Batches rapid markForCheck() calls (one per thumbnail) into a single CD cycle.
     * Without this, loading 10 thumbnails in parallel triggers 10 full Angular CD passes.
     */
    private scheduleCdr(): void {
        if (this.cdrScheduleId !== null) return;
        this.cdrScheduleId = setTimeout(() => {
            this.cdrScheduleId = null;
            if (!this.destroyed) this.cdr.markForCheck();
        }, 50);
    }

	/**
	 * Writes wall thumbnail / video blob caches after the current CD pass (double rAF) so dev-mode
	 * checkNoChanges does not see hasWallThumbnail / getVideoUrl flip in the same cycle (NG0100).
	 */
	private commitWallMediaCachesAndScheduleCdr(fn: () => void): void {
		if (this.destroyed) {
			return;
		}
		requestAnimationFrame(() => {
			requestAnimationFrame(() => {
				if (this.destroyed) {
					return;
				}
				fn();
				this.scheduleCdr();
			});
		});
	}

	/** Defers revealMore past the current CD / checkNoChanges pass (scroll sentinel, window scroll). */
	private queueRevealMore(): void {
		if (this.revealMoreScheduled) {
			return;
		}
		this.revealMoreScheduled = true;
		requestAnimationFrame(() => {
			requestAnimationFrame(() => {
				this.revealMoreScheduled = false;
				if (this.destroyed) {
					return;
				}
				this.revealMore();
				this.scheduleCdr();
			});
		});
	}

    /**
     * Defers GPX stats cache writes to the next macrotask so dev-mode checkNoChanges does not
     * observe loading flip from true to false in the same synchronous CD pass (NG0100).
     */
    private scheduleWallTrackStatResult(gen: number, fn: () => void): void {
        if (this.destroyed) return;
        setTimeout(() => {
            if (this.destroyed || gen !== this.timelineLoadGeneration) {
                return;
            }
            fn();
            this.scheduleCdr();
        }, 0);
    }

    /**
     * Starts the wall as soon as the member id is available (without waiting for GPS, like links).
     * Avoids the setInterval(200 ms) that was systematically delaying the first load.
     */
    private waitForUser(): void {
        const eventId = this.route.snapshot.queryParamMap.get('eventId');
        this.filterEventId = (eventId != null && eventId.trim() !== '') ? eventId.trim() : undefined;

        this.keycloakService.getToken().then(() => {}).catch(() => {});

        const user = this.membersService.getUser();
        if (user?.id) {
            this.userId = user.id;
            this.scheduleLoadFriendGroups();
            this.startStreaming();
            return;
        }

        const sub = this.membersService.getUserId({ skipGeolocation: true }).pipe(take(1)).subscribe({
            next: (member) => {
                if (this.destroyed) return;
                if (!member?.id) {
                    this.isLoading = false;
                    this.errorMessage = 'Error loading photos';
                    this.cdr.markForCheck();
                    return;
                }
                this.userId = member.id;
                this.scheduleLoadFriendGroups();
                this.startStreaming();
                this.cdr.markForCheck();
            },
            error: () => {
                if (this.destroyed) return;
                this.isLoading = false;
                this.errorMessage = 'Error loading photos';
                this.cdr.markForCheck();
            }
        });
        this.subscriptions.push(sub);
    }

    /** Loads friend groups for the visibility filter after the wall has started (non-blocking). */
    private scheduleLoadFriendGroups(): void {
        setTimeout(() => {
            if (this.destroyed) return;
            this.loadFriendGroups();
        }, 2500);
    }

    private loadFriendGroups(): void {
        const sub = this.friendsService.getFriendGroups().subscribe({
            next: (groups) => {
                if (this.destroyed) return;
                this.friendGroups = groups && Array.isArray(groups) ? groups : [];
                this.cdr.markForCheck();
            },
            error: () => { this.friendGroups = []; }
        });
        this.subscriptions.push(sub);
    }

    /** Sorted friend groups for the visibility filter dropdown (same as home-evenements). */
    getSortedFriendGroups(): FriendGroup[] {
        if (!this.friendGroups?.length) return [];
        return [...this.friendGroups].sort((a, b) =>
            (a.name || '').toLowerCase().localeCompare((b.name || '').toLowerCase())
        );
    }

    onVisibilityFilterChange(): void {
        this.loadTimeline();
    }

    /** List of visibility badges to display (one or more groups possible). */
    getVisibilityBadges(group: TimelineGroup): Array<{ text: string; badgeClass: string }> {
        const result: Array<{ text: string; badgeClass: string }> = [];
        const v = group.visibility;
        if (!v && !group.friendGroupIds?.length && !group.friendGroupId) return result;

        if (v === 'public') {
            result.push({ text: this.translate.instant('EVENTCREATION.PUBLIC'), badgeClass: 'bg-success' });
            return result;
        }
        if (v === 'private') {
            result.push({ text: this.translate.instant('EVENTCREATION.PRIVATE'), badgeClass: 'bg-warning text-dark' });
            return result;
        }
        if (v === 'friends') {
            result.push({ text: this.translate.instant('EVENTCREATION.FRIENDS'), badgeClass: 'bg-info' });
            return result;
        }

        const seenIds = new Set<string>();
        if (group.friendGroupIds?.length && this.friendGroups?.length) {
            for (const id of group.friendGroupIds) {
                if (seenIds.has(id)) continue;
                seenIds.add(id);
                const g = this.friendGroups.find(f => f.id === id);
                result.push({ text: g?.name || id, badgeClass: 'bg-primary' });
            }
        }
        if (group.friendGroupId && !seenIds.has(group.friendGroupId)) {
            seenIds.add(group.friendGroupId);
            const g = this.friendGroups?.find(f => f.id === group.friendGroupId);
            result.push({ text: g?.name || group.friendGroupId, badgeClass: 'bg-primary' });
        }
        if (result.length === 0 && v && v !== 'public' && v !== 'private' && v !== 'friends') {
            result.push({ text: v, badgeClass: 'bg-primary' });
        }
        return result;
    }

    loadTimeline(): void {
        this.timelineLoadGeneration++;
        this.isLoading = true;
        this.errorMessage = '';
        this.nextPage = 0;
        this.nextPageVideos = 0;
        this.nextEventOffset = 0;
        this.nextVideoEventOffset = 0;
        this.visibleGroups = [];
        this.bufferedGroups = [];
        this.bufferedVideoGroups = [];
        this.hasMore = true;
        this.hasMoreVideos = true;
        this.onThisDay = [];
        this.onThisDayApiScheduled = false;
        this.videoTimelineFetchStarted = false;
        this.resetWallMediaObserverForTimelineReload();
        this.wallFetchQueue = [];
        const prevThumbUrls = new Map(this.thumbnailCache);
        const prevVideoUrls = new Map(this.videoUrlCache);
        this.thumbnailCache.clear();
        this.wallTrackStats.clear();
        this.wallTrackTableSort.clear();
        this.wallTrackTableExpanded.clear();
        this.wallPdfTableSort.clear();
        this.wallPdfTableExpanded.clear();
        this.wallOdsTableSort.clear();
        this.wallOdsTableExpanded.clear();
        this.groupMediaCache = new WeakMap();
        this.groupBadgeLinksCache = new WeakMap();
        this.groupTrackLinksCache = new WeakMap();
        this.wallMasonryExpandedEventIds.clear();
        this.wallBufferDrainScheduled = false;
        this.videoUrlCache.clear();
        this.videoSafeUrlCache.clear();
        this.youtubeEmbedReadyIds.clear();
        this.youtubeEmbedSafeCache.clear();
        this.loadingThumbnails.clear();
        this.loadingVideos.clear();
        this.wallVideoFetchAttemptCount.clear();
        this.wallVideoHardFailedIds.clear();
        this.clearDeferredWallTimers();
        requestAnimationFrame(() => {
            this.revokeBlobUrlsInMap(prevThumbUrls);
            this.revokeBlobUrlsInMap(prevVideoUrls);
        });
        this.startStreaming();
    }

    private resetWallMediaObserverForTimelineReload(): void {
        if (this.wallMediaObserver) {
            this.wallMediaObserver.disconnect();
            this.wallMediaObserver = null;
        }
    }

    private revokeBlobUrlsInMap(idToUrl: Map<string, string>): void {
        idToUrl.forEach(url => {
            if (url.startsWith('blob:')) URL.revokeObjectURL(url);
        });
    }

    private clearDeferredWallTimers(): void {
        if (this.videoTimelineDelayId != null) {
            clearTimeout(this.videoTimelineDelayId);
            this.videoTimelineDelayId = null;
        }
        if (this.onThisDayDelayId != null) {
            clearTimeout(this.onThisDayDelayId);
            this.onThisDayDelayId = null;
        }
        for (const t of this.pendingTimeouts) {
            clearTimeout(t);
        }
        this.pendingTimeouts = [];
        const cancelIdle = typeof cancelIdleCallback === 'function' ? cancelIdleCallback : null;
        for (const id of this.idleCallbackIds) {
            try {
                cancelIdle?.(id);
            } catch {
                /* ignore */
            }
        }
        this.idleCallbackIds = [];
    }

    private trackTimeout(fn: () => void, ms: number): ReturnType<typeof setTimeout> {
        const id = setTimeout(() => {
            this.pendingTimeouts = this.pendingTimeouts.filter((t) => t !== id);
            fn();
        }, ms);
        this.pendingTimeouts.push(id);
        return id;
    }

    private clearPendingObjectUrls(): void {
        for (const t of this.objectUrlTimers) {
            clearTimeout(t);
        }
        this.objectUrlTimers = [];
        for (const url of this.pendingObjectUrls) {
            URL.revokeObjectURL(url);
        }
        this.pendingObjectUrls = [];
    }

    private trackObjectUrl(url: string, revokeAfterMs: number): void {
        this.pendingObjectUrls.push(url);
        const timer = setTimeout(() => {
            URL.revokeObjectURL(url);
            this.pendingObjectUrls = this.pendingObjectUrls.filter((u) => u !== url);
            this.objectUrlTimers = this.objectUrlTimers.filter((t) => t !== timer);
        }, revokeAfterMs);
        this.objectUrlTimers.push(timer);
    }

    private collectVisibleWallMediaIds(): Set<string> {
        const keep = new Set<string>();
        const addPhoto = (p: TimelinePhoto | undefined) => {
            const id = p?.fileId?.trim();
            if (id) {
                keep.add(id);
            }
        };
        for (const g of this.visibleGroups) {
            for (const p of g.photos || []) {
                addPhoto(p);
            }
            for (const v of g.videos || []) {
                addPhoto(v);
            }
        }
        for (const p of this.onThisDay) {
            addPhoto(p);
        }
        return keep;
    }

    private pruneWallBlobCaches(): void {
        const keep = this.collectVisibleWallMediaIds();
        let pruned = false;
        if (this.videoUrlCache.size > WALL_VIDEO_BLOB_CACHE_CAP) {
            for (const id of [...this.videoUrlCache.keys()]) {
                if (this.videoUrlCache.size <= WALL_VIDEO_BLOB_CACHE_CAP) {
                    break;
                }
                if (keep.has(id)) {
                    continue;
                }
                this.revokeVideoBlob(id);
                pruned = true;
            }
        }
        if (this.thumbnailCache.size > WALL_THUMB_BLOB_CACHE_CAP) {
            for (const id of [...this.thumbnailCache.keys()]) {
                if (this.thumbnailCache.size <= WALL_THUMB_BLOB_CACHE_CAP) {
                    break;
                }
                if (keep.has(id)) {
                    continue;
                }
                this.revokeThumbBlob(id);
                pruned = true;
            }
        }
        if (pruned) {
            this.scanWallMediaHosts();
        }
    }

    private revokeVideoBlob(id: string): void {
        const url = this.videoUrlCache.get(id);
        if (url?.startsWith('blob:')) {
            URL.revokeObjectURL(url);
        }
        this.videoUrlCache.delete(id);
        this.videoSafeUrlCache.delete(id);
        this.clearWallMediaHostObservationFlags(id);
    }

    private revokeThumbBlob(id: string): void {
        const url = this.thumbnailCache.get(id);
        if (url?.startsWith('blob:')) {
            URL.revokeObjectURL(url);
        }
        this.thumbnailCache.delete(id);
        this.clearWallMediaHostObservationFlags(id);
    }

    /** Prune closed subscriptions from the tracking array to avoid unbounded growth. */
    private pruneClosedSubscriptions(): void {
        if (this.subscriptions.length > 50) {
            this.subscriptions = this.subscriptions.filter(s => !s.closed);
        }
    }

    private startStreaming(): void {
        // Single timeline request at startup; the "videos only" timeline starts after the first photo response
        // (same as home which doesn’t open two heavy backends simultaneously at the first screen).
        this.fetchNext();
    }

    /** Starts getVideoTimeline after a delay so the photo stream and thumbs are not competing at open. */
    private scheduleVideoTimelineFetchOnce(): void {
        if (this.destroyed || this.videoTimelineFetchStarted) {
            return;
        }
        this.videoTimelineFetchStarted = true;
        const delay = this.searchFilter.trim().length >= SEARCH_MIN_CHARS
            ? 250
            : VIDEO_TIMELINE_START_DELAY_MS;
        if (this.videoTimelineDelayId != null) {
            clearTimeout(this.videoTimelineDelayId);
        }
        this.videoTimelineDelayId = setTimeout(() => {
            this.videoTimelineDelayId = null;
            if (this.destroyed) return;
            this.fetchNextVideos();
        }, delay);
    }

    private loadOnThisDay(): void {
        const visibility = this.selectedVisibilityFilter.trim() !== 'all' ? this.selectedVisibilityFilter : undefined;
        const gen = this.timelineLoadGeneration;
        const sub = this.photoTimelineService.getOnThisDay(this.userId, visibility).subscribe({
            next: (photos) => {
                // Defer to avoid NG0100 on *ngIf="onThisDay.length > 0" (same cycle as the first template check)
                setTimeout(() => {
                    if (this.destroyed || gen !== this.timelineLoadGeneration) return;
                    this.onThisDay = photos || [];
                    this.cdr.markForCheck();
                    // OTD thumbnails: IntersectionObserver only (no loadThumbnail loop) to avoid
                    // saturating the shared queue with the wall (WALL_MEDIA_MAX_PARALLEL).
                    setTimeout(() => { if (!this.destroyed) this.scanWallMediaHosts(); }, 0);
                }, 0);
            },
            error: () => {
                setTimeout(() => {
                    if (this.destroyed || gen !== this.timelineLoadGeneration) return;
                    this.onThisDay = [];
                    this.cdr.markForCheck();
                }, 0);
            }
        });
        this.subscriptions.push(sub);
    }

    private fetchNext(): void {
        if (this.isFetching || !this.hasMore) return;
        this.isFetching = true;

        const search = this.searchFilter.trim() || undefined;
        const visibility = this.selectedVisibilityFilter.trim() !== 'all' ? this.selectedVisibilityFilter : undefined;
        const gen = this.timelineLoadGeneration;
        const searching = (this.searchFilter.trim().length >= SEARCH_MIN_CHARS);
        const pageSize = this.filterEventId || searching
            ? PAGE_SIZE
            : (this.nextPage === 0 ? FIRST_PAGE_SIZE : PAGE_SIZE);
        const sub = this.photoTimelineService.getTimeline(
            this.userId, this.nextPage, pageSize, search, visibility, this.filterEventId, this.nextEventOffset
        ).subscribe({
            next: (response: TimelineResponse) => {
                if (this.destroyed || gen !== this.timelineLoadGeneration) return;
                this.isFetching = false;
                this.hasMore = response.hasMore;
                this.nextPage = response.page + 1;
                if (response.nextEventOffset != null && response.nextEventOffset >= 0) {
                    this.nextEventOffset = response.nextEventOffset;
                }
                this.scheduleVideoTimelineFetchOnce();

                if (response.groups.length > 0) {
                    response.groups.forEach(g => this.bufferedGroups.push(g));
                    this.revealInitialBatch();
                } else if (response.hasMore) {
                    // API page had no displayable groups but more events exist — fetch next slice immediately
                    this.fetchNext();
                } else if (this.isLoading && !response.hasMore && this.bufferedVideoGroups.length === 0) {
                    this.isLoading = false;
                    setTimeout(() => { if (!this.destroyed) this.setupIntersectionObserver(); }, 50);
                }

                this.scheduleTimelinePrefetchAfterInitialPaint();
                if (!this.filterEventId && !this.onThisDayApiScheduled && !search) {
                    this.onThisDayApiScheduled = true;
                    if (this.onThisDayDelayId != null) {
                        clearTimeout(this.onThisDayDelayId);
                    }
                    this.onThisDayDelayId = setTimeout(() => {
                        this.onThisDayDelayId = null;
                        if (this.destroyed || gen !== this.timelineLoadGeneration) return;
                        this.loadOnThisDay();
                    }, ON_THIS_DAY_DELAY_MS);
                }
                this.cdr.markForCheck();
            },
            error: (err) => {
                console.error('Error loading photo timeline:', err);
                setTimeout(() => {
                    if (this.destroyed || gen !== this.timelineLoadGeneration) return;
                    this.isFetching = false;
                    this.scheduleVideoTimelineFetchOnce();
                    if (this.isLoading) {
                        this.errorMessage = 'Error loading photos';
                        this.isLoading = false;
                    }
                    this.cdr.markForCheck();
                }, 0);
            }
        });
        this.subscriptions.push(sub);
    }

    private fetchNextVideos(): void {
        if (this.isFetchingVideos || !this.hasMoreVideos) return;
        this.isFetchingVideos = true;

        const search = this.searchFilter.trim() || undefined;
        const visibility = this.selectedVisibilityFilter.trim() !== 'all' ? this.selectedVisibilityFilter : undefined;
        const gen = this.timelineLoadGeneration;
        const searching = (this.searchFilter.trim().length >= SEARCH_MIN_CHARS);
        const pageSize = searching || this.filterEventId
            ? PAGE_SIZE
            : (this.nextPageVideos === 0 ? FIRST_PAGE_SIZE : PAGE_SIZE);
        const sub = this.photoTimelineService.getVideoTimeline(
            this.userId, this.nextPageVideos, pageSize, search, visibility, this.filterEventId, this.nextVideoEventOffset
        ).subscribe({
            next: (response: TimelineResponse) => {
                if (this.destroyed || gen !== this.timelineLoadGeneration) return;
                this.isFetchingVideos = false;
                this.hasMoreVideos = response.hasMore;
                this.nextPageVideos = response.page + 1;
                if (response.nextEventOffset != null && response.nextEventOffset >= 0) {
                    this.nextVideoEventOffset = response.nextEventOffset;
                }

                if (response.groups.length > 0) {
                    response.groups.forEach(g => this.bufferedVideoGroups.push(g));
                    this.revealInitialBatch();
                } else if (response.hasMore) {
                    this.fetchNextVideos();
                }

                this.scheduleTimelinePrefetchAfterInitialPaint();
                this.cdr.markForCheck();
            },
            error: () => {
                setTimeout(() => {
                    if (this.destroyed || gen !== this.timelineLoadGeneration) return;
                    this.isFetchingVideos = false;
                    this.cdr.markForCheck();
                }, 0);
            }
        });
        this.subscriptions.push(sub);
    }

    /**
     * Reveals groups up to INITIAL_VISIBLE_GROUPS on first load.
     * Clears {@link isLoading} as soon as the first activity is visible so the wall is not blank until the full batch finishes.
     */
    private revealInitialBatch(): void {
        if (this.bufferedGroups.length === 0 && this.bufferedVideoGroups.length === 0) {
            return;
        }
        this.revealingInitialBatch = true;
        try {
            while (this.visibleGroups.length < INITIAL_VISIBLE_GROUPS &&
                   (this.bufferedGroups.length > 0 || this.bufferedVideoGroups.length > 0)) {
                this.revealMore();
                if (this.visibleGroups.length === 1 && this.isLoading) {
                    this.isLoading = false;
                    this.cdr.markForCheck();
                }
            }
        } finally {
            this.revealingInitialBatch = false;
            // One deferred pass: avoid observe() firing revealMore() during the same CD cycle as the batch.
            setTimeout(() => {
                if (this.destroyed) return;
                if (this.isLoading && this.visibleGroups.length > 0) {
                    this.isLoading = false;
                }
                this.setupIntersectionObserver();
                this.scanWallMediaHosts();
                this.scheduleTimelinePrefetchAfterInitialPaint();
                this.scheduleBufferedGroupsDrain();
                this.cdr.markForCheck();
            }, 0);
        }
    }

    /**
     * Reveals more events already in {@link bufferedGroups} from the first API page (idle),
     * so the user sees several activities without waiting for page 2.
     */
    private scheduleBufferedGroupsDrain(): void {
        if (this.wallBufferDrainScheduled || this.filterEventId) {
            return;
        }
        this.wallBufferDrainScheduled = true;
        const drain = (): void => {
            if (this.destroyed) {
                return;
            }
            while (this.visibleGroups.length < WALL_BUFFER_DRAIN_TARGET &&
                (this.bufferedGroups.length > 0 || this.bufferedVideoGroups.length > 0)) {
                this.revealMore();
            }
            this.scanWallMediaHosts();
            this.scheduleCdr();
            if (this.visibleGroups.length < WALL_BUFFER_DRAIN_TARGET &&
                (this.bufferedGroups.length > 0 || this.bufferedVideoGroups.length > 0)) {
                const ric = (window as Window & { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number })
                    .requestIdleCallback;
                if (ric) {
                    this.idleCallbackIds.push(ric(() => drain(), { timeout: 400 }));
                } else {
                    this.trackTimeout(() => drain(), 120);
                }
            }
        };
        const ric = (window as Window & { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number })
            .requestIdleCallback;
        if (ric) {
            this.idleCallbackIds.push(ric(() => drain(), { timeout: 600 }));
        } else {
            this.trackTimeout(() => drain(), 200);
        }
    }

    /** Prefetch next timeline pages after the first events are painted (avoids competing with thumbs at open). */
    private scheduleTimelinePrefetchAfterInitialPaint(): void {
        if (this.revealingInitialBatch || this.isLoading) {
            return;
        }
        this.trackTimeout(() => {
            if (this.destroyed || this.revealingInitialBatch) return;
            if (this.hasMore && this.bufferedGroups.length < BUFFER_AHEAD) {
                this.fetchNext();
            }
            if (this.hasMoreVideos && this.bufferedVideoGroups.length < BUFFER_AHEAD) {
                this.fetchNextVideos();
            }
        }, 350);
    }

    /**
     * Reveals one group (oldest by date) from the photo/video buffers,
     * normalizes it if it is a video-only group, and adds it to visibleGroups.
     */
    private revealMore(): void {
        if (this.bufferedGroups.length === 0 && this.bufferedVideoGroups.length === 0 &&
            !this.hasMore && !this.hasMoreVideos) return;

        const gPhoto = this.bufferedGroups[0];
        const gVideo = this.bufferedVideoGroups[0];
        const datePhoto = gPhoto?.eventDate ? new Date(gPhoto.eventDate).getTime() : Infinity;
        const dateVideo = gVideo?.eventDate ? new Date(gVideo.eventDate).getTime() : Infinity;

        let group: TimelineGroup;
        if (gVideo != null && (gPhoto == null || dateVideo <= datePhoto)) {
            this.bufferedVideoGroups.splice(0, 1);
            group = { ...gVideo, photos: [], videos: gVideo.photos || [] };
        } else if (gPhoto != null) {
            this.bufferedGroups.splice(0, 1);
            group = gPhoto;
        } else {
            if (this.hasMore) {
                this.fetchNext();
            }
            if (this.hasMoreVideos) {
                this.fetchNextVideos();
            }
            return;
        }

        this.visibleGroups.push(group);
        this.warmGroupDerivedCaches(group);
        if (this.revealingInitialBatch) {
            this.trackTimeout(() => {
                if (!this.destroyed) this.requestWallTrackStatsForGroup(group);
            }, 2500);
        } else {
            this.requestWallTrackStatsForGroup(group);
        }
        const initialThumbBatch = this.revealingInitialBatch;
        requestAnimationFrame(() => {
            if (this.destroyed) {
                return;
            }
            this.preloadThumbnailsForGroup(group, initialThumbBatch);
        });

        if (this.revealingInitialBatch) {
            return;
        }

        if (this.visibleGroups.length === 1) {
            // Retarder pour éviter NG0100 sur *ngIf ligne « loading more » : dans la même synchro,
            // fetchNext() pose isFetching=true ; si isLoading passerait à false tout de suite,
            // (isFetching && !isLoading) flipperait avant checkNoChanges.
            setTimeout(() => {
                if (this.destroyed) return;
                this.isLoading = false;
                this.cdr.markForCheck();
                setTimeout(() => { if (!this.destroyed) this.setupIntersectionObserver(); }, 50);
            }, 0);
        }

        if (this.hasMore && this.bufferedGroups.length < BUFFER_AHEAD) this.fetchNext();
        if (this.hasMoreVideos && this.bufferedVideoGroups.length < BUFFER_AHEAD) this.fetchNextVideos();
        setTimeout(() => { if (!this.destroyed) this.setupIntersectionObserver(); }, 50);
        setTimeout(() => { if (!this.destroyed) this.scanWallMediaHosts(); }, 0);
    }

    private setupIntersectionObserver(): void {
        if (this.destroyed) {
            return;
        }
        if (this.intersectionObserver) {
            this.intersectionObserver.disconnect();
        }

        if (!this.scrollSentinel?.nativeElement) return;
        if (!this.hasMore && this.bufferedGroups.length === 0 && !this.hasMoreVideos && this.bufferedVideoGroups.length === 0) return;

        this.intersectionObserver = new IntersectionObserver(
            (entries) => {
                if (this.destroyed) return;
                if (entries[0].isIntersecting && (this.bufferedGroups.length > 0 || this.hasMore || this.bufferedVideoGroups.length > 0 || this.hasMoreVideos)) {
                    this.queueRevealMore();
                }
            },
            { rootMargin: `${SCROLL_THRESHOLD_PX}px` }
        );

        this.intersectionObserver.observe(this.scrollSentinel.nativeElement);
    }

    @HostListener('window:scroll')
    onWindowScroll(): void {
        if (this.destroyed) return;
        if (this.bufferedGroups.length === 0 && !this.hasMore && this.bufferedVideoGroups.length === 0 && !this.hasMoreVideos) return;

        const scrollPosition = window.innerHeight + window.scrollY;
        const documentHeight = document.documentElement.scrollHeight;

        if (documentHeight - scrollPosition < SCROLL_THRESHOLD_PX) {
            this.queueRevealMore();
        }
    }

    /** Visible groups; filtering is applied server-side via the search parameter. */
    get filteredGroups(): TimelineGroup[] {
        return this.visibleGroups;
    }

    onFilterChange(): void {
        if (this.searchDebounceId != null) {
            clearTimeout(this.searchDebounceId);
            this.searchDebounceId = null;
        }
        const q = this.searchFilter.trim();
        if (q.length > 0 && q.length < SEARCH_MIN_CHARS) {
            return;
        }
        this.searchDebounceId = setTimeout(() => {
            this.searchDebounceId = null;
            if (!this.destroyed) {
                this.loadTimeline();
            }
        }, SEARCH_DEBOUNCE_MS);
    }

    clearFilter(): void {
        this.searchFilter = '';
        if (this.searchDebounceId != null) {
            clearTimeout(this.searchDebounceId);
            this.searchDebounceId = null;
        }
        this.loadTimeline();
    }

    isTimelineGroupRefreshing(group: TimelineGroup): boolean {
        return !!(group?.eventId && this.refreshingGroupEventIds.has(group.eventId));
    }

    /**
     * Reloads photos/videos for a single event (timeline API filtered by eventId), without reloading the whole wall.
     */
    refreshTimelineGroup(group: TimelineGroup): void {
        const eventId = group?.eventId;
        if (!eventId || this.refreshingGroupEventIds.has(eventId)) return;

        this.refreshingGroupEventIds.add(eventId);
        this.cdr.markForCheck();

        const search = this.searchFilter.trim() || undefined;
        const visibility = this.selectedVisibilityFilter.trim() !== 'all' ? this.selectedVisibilityFilter : undefined;
        const size = 200;
        const emptyRes = (): TimelineResponse => ({
            groups: [],
            totalPhotos: 0,
            totalGroups: 0,
            page: 0,
            pageSize: size,
            hasMore: false,
            onThisDay: []
        });

        const sub = forkJoin({
            photos: this.photoTimelineService
                .getTimeline(this.userId, 0, size, search, visibility, eventId)
                .pipe(catchError(() => of(emptyRes()))),
            videos: this.photoTimelineService
                .getVideoTimeline(this.userId, 0, size, search, visibility, eventId)
                .pipe(catchError(() => of(emptyRes())))
        }).subscribe({
            next: ({ photos, videos }) => {
                if (this.destroyed) return;
                const idx = this.visibleGroups.findIndex(g => g.eventId === eventId);
                if (idx >= 0) {
                    const updated = this.mergeRefetchedTimelineGroup(photos, videos, eventId, group);
                    this.warmGroupDerivedCaches(updated);
                    this.wallMasonryExpandedEventIds.add(eventId);
                    this.visibleGroups = [
                        ...this.visibleGroups.slice(0, idx),
                        updated,
                        ...this.visibleGroups.slice(idx + 1)
                    ];
                    requestAnimationFrame(() => {
                        if (!this.destroyed) {
                            this.preloadThumbnailsForGroup(updated);
                        }
                    });
                    this.requestWallTrackStatsForGroup(updated);
                }
                this.refreshingGroupEventIds.delete(eventId);
                this.scheduleCdr();
            },
            error: () => {
                if (this.destroyed) return;
                this.refreshingGroupEventIds.delete(eventId);
                this.cdr.markForCheck();
            }
        });
        this.subscriptions.push(sub);
    }

    private mergeRefetchedTimelineGroup(
        photoRes: TimelineResponse,
        videoRes: TimelineResponse,
        eventId: string,
        fallback: TimelineGroup
    ): TimelineGroup {
        const pick = (res: TimelineResponse) =>
            res.groups?.find(g => g.eventId === eventId) ?? res.groups?.[0];

        const photoGroup = pick(photoRes);
        const photoHasWallContent =
            (photoGroup?.photos?.length ?? 0) > 0
            || (photoGroup?.fsPhotoLinks?.length ?? 0) > 0;
        if (photoGroup && photoHasWallContent) {
            return {
                ...photoGroup,
                startLocation: photoGroup.startLocation ?? fallback.startLocation
            };
        }

        const videoGroup = pick(videoRes);
        if (videoGroup && (videoGroup.photos?.length ?? 0) > 0) {
            return {
                ...videoGroup,
                photos: [],
                videos: videoGroup.photos || [],
                fsPhotoLinks: videoGroup.fsPhotoLinks || [],
                startLocation: videoGroup.startLocation ?? fallback.startLocation
            };
        }

        return {
            ...fallback,
            photos: [],
            videos: [],
            fsPhotoLinks: photoGroup?.fsPhotoLinks ?? fallback.fsPhotoLinks ?? []
        };
    }

    private buildGroupMediaList(group: TimelineGroup): GroupMediaItem[] {
        const photos = group.photos || [];
        const videos = group.videos || [];
        const list: GroupMediaItem[] = [];
        let photoIndex = 0;
        const maxLen = Math.max(photos.length, videos.length);
        for (let i = 0; i < maxLen; i++) {
            if (photos[i]) {
                list.push({ type: 'photo', item: photos[i], photoIndex: photoIndex++ });
            }
            if (videos[i]) {
                list.push({ type: 'video', item: videos[i] });
            }
        }
        return list;
    }

    private warmGroupDerivedCaches(group: TimelineGroup): void {
        if (!this.groupMediaCache.has(group)) {
            this.groupMediaCache.set(group, this.buildGroupMediaList(group));
        }
        if (!this.groupBadgeLinksCache.has(group)) {
            this.groupBadgeLinksCache.set(group, this.computeGroupBadgeLinks(group));
        }
        if (!this.groupTrackLinksCache.has(group)) {
            this.groupTrackLinksCache.set(group, this.computeGroupMongoTrackLinks(group));
        }
        this.ensureWallGroupStartLocation(group);
    }

    /** Timeline API may omit startLocation until backend restart — load from event detail when missing. */
    private readonly wallStartLocationPending = new Set<string>();
    private readonly wallStartLocationResolvedEmpty = new Set<string>();

    private ensureWallGroupStartLocation(group: TimelineGroup): void {
        const eventId = group?.eventId?.trim();
        if (!eventId || group.startLocation?.trim()) {
            return;
        }
        if (this.wallStartLocationPending.has(eventId) || this.wallStartLocationResolvedEmpty.has(eventId)) {
            return;
        }

        this.wallStartLocationPending.add(eventId);
        const sub = this.evenementsService.getEvenement(eventId).pipe(take(1)).subscribe({
            next: (ev) => {
                if (this.destroyed) return;
                const loc = ev?.startLocation?.trim();
                if (loc) {
                    this.patchVisibleGroupStartLocation(eventId, loc);
                } else {
                    this.wallStartLocationResolvedEmpty.add(eventId);
                }
            },
            error: () => {
                if (this.destroyed) return;
                this.wallStartLocationResolvedEmpty.add(eventId);
            },
            complete: () => {
                if (this.destroyed) return;
                this.wallStartLocationPending.delete(eventId);
                this.cdr.markForCheck();
            }
        });
        this.subscriptions.push(sub);
    }

    private patchVisibleGroupStartLocation(eventId: string, startLocation: string): void {
        const patch = (groups: TimelineGroup[]): TimelineGroup[] =>
            groups.map(g => (g.eventId === eventId ? { ...g, startLocation } : g));

        this.visibleGroups = patch(this.visibleGroups);
        this.bufferedGroups = patch(this.bufferedGroups);
        this.bufferedVideoGroups = patch(this.bufferedVideoGroups);
    }

    /** Group media: photos and videos interleaved; capped in all-events wall until expanded. */
    getGroupMedia(group: TimelineGroup): GroupMediaItem[] {
        let full = this.groupMediaCache.get(group);
        if (!full) {
            full = this.buildGroupMediaList(group);
            this.groupMediaCache.set(group, full);
        }
        if (this.isSingleEventWallView() || this.isWallMasonryGridExpanded(group)) {
            return full;
        }
        if (full.length > WALL_MASONRY_GRID_CAP) {
            return full.slice(0, WALL_MASONRY_GRID_CAP);
        }
        return full;
    }

    private isSingleEventWallView(): boolean {
        return !!this.filterEventId?.trim();
    }

    private isWallMasonryGridExpanded(group: TimelineGroup): boolean {
        const eventId = group.eventId?.trim();
        return !!eventId && this.wallMasonryExpandedEventIds.has(eventId);
    }

    isWallMasonryGridCapped(group: TimelineGroup): boolean {
        if (this.isSingleEventWallView() || this.isWallMasonryGridExpanded(group)) {
            return false;
        }
        const full = this.groupMediaCache.get(group) ?? this.buildGroupMediaList(group);
        const shown = full.length;
        const total = (group.totalPhotosInEvent ?? group.photos?.length ?? 0)
            + (group.totalVideosInEvent ?? group.videos?.length ?? 0);
        return shown > WALL_MASONRY_GRID_CAP
            || total > WALL_MASONRY_GRID_CAP
            || !!group.photosTruncated
            || !!group.videosTruncated;
    }

    /** All-events wall: load every photo/video for this activity; single-event wall: already uncapped. */
    expandWallMasonryGrid(group: TimelineGroup): void {
        if (this.isSingleEventWallView()) {
            return;
        }
        this.refreshTimelineGroup(group);
    }

    private isVideoFile(fileName: string): boolean {
        if (!fileName) return false;
        const lower = fileName.toLowerCase();
        const ext = ['.mp4', '.webm', '.ogg', '.ogv', '.mov', '.avi', '.mkv', '.m4v', '.3gp'];
        return ext.some(e => lower.endsWith(e));
    }

    getThumbnailUrl(photo: TimelinePhoto): string | null {
        return this.thumbnailCache.get(photo.fileId) ?? null;
    }

    hasWallThumbnail(fileId: string): boolean {
        return this.thumbnailCache.has(fileId);
    }

    /** Read-only: safe URL is always written with blob URL in {@link loadVideoUrl} (no lazy fill here — avoids NG0100). */
    getVideoUrl(video: TimelinePhoto): SafeUrl | null {
        if (this.isYoutubeTimelineVideo(video)) {
            return null;
        }
        return this.videoSafeUrlCache.get(video.fileId) ?? null;
    }

    isYoutubeTimelineVideo(video: TimelinePhoto | null | undefined): boolean {
        if (!video) {
            return false;
        }
        if ((video.youtubeVideoId || '').trim()) {
            return true;
        }
        if ((video.fileType || '').toLowerCase() === 'video/youtube') {
            return true;
        }
        return (video.fileId || '').startsWith('yt:');
    }

    youtubeVideoIdOf(video: TimelinePhoto | null | undefined): string | null {
        if (!video) {
            return null;
        }
        const explicit = (video.youtubeVideoId || '').trim();
        if (explicit) {
            return explicit;
        }
        const fromFile = (video.fileId || '').trim();
        if (fromFile.startsWith('yt:') && fromFile.length > 3) {
            return fromFile.slice(3);
        }
        return parseYoutubeVideoId(video.externalUrl);
    }

    getYoutubeEmbedUrl(video: TimelinePhoto): SafeResourceUrl | null {
        const id = this.youtubeVideoIdOf(video);
        if (!id || !this.youtubeEmbedReadyIds.has(id)) {
            return null;
        }
        const cached = this.youtubeEmbedSafeCache.get(id);
        if (cached) {
            return cached;
        }
        const origin = encodeURIComponent(typeof window !== 'undefined' ? window.location.origin : '');
        const safe = this.sanitizer.bypassSecurityTrustResourceUrl(
            `https://www.youtube-nocookie.com/embed/${encodeURIComponent(id)}?rel=0&playsinline=1&mute=1&enablejsapi=1&origin=${origin}`
        );
        this.youtubeEmbedSafeCache.set(id, safe);
        return safe;
    }

    private markYoutubeEmbedReady(videoId: string): void {
        const id = videoId?.trim();
        if (!id || this.youtubeEmbedReadyIds.has(id)) {
            return;
        }
        this.youtubeEmbedReadyIds.add(id);
        this.scheduleCdr();
        setTimeout(() => this.keepRadioAudible(), 0);
        setTimeout(() => this.keepRadioAudible(), 400);
    }

    openWallYoutubeFloatingPlayer(video: TimelinePhoto, event?: Event): void {
        event?.preventDefault();
        event?.stopPropagation();
        const id = this.youtubeVideoIdOf(video);
        if (!id) {
            return;
        }
        this.youtubePlayer.open({
            id,
            kind: 'video',
            title: (video.fileName || '').trim() || undefined
        });
    }

    private isYoutubeVideoFooterLink(link: FsPhotoLink): boolean {
        const t = (link.typeUrl || '').trim().toUpperCase();
        if (t !== 'VIDEO' && t !== 'YOUTUBE' && t !== 'VIDÉO' && t !== 'VIMEO') {
            return false;
        }
        return !!parseYoutubeVideoId(link.path);
    }

    isWallVideoHardFailed(video: TimelinePhoto): boolean {
        return video?.fileId ? this.wallVideoHardFailedIds.has(video.fileId) : false;
    }

    /** Réessaie après échecs répétés (bouton sur la tuile). */
    retryWallVideoLoad(video: TimelinePhoto): void {
        const id = video?.fileId?.trim();
        if (!id || this.destroyed) return;
        this.wallVideoHardFailedIds.delete(id);
        this.wallVideoFetchAttemptCount.delete(id);
        this.clearWallVideoHostObservationFlags(id);
        setTimeout(() => {
            if (!this.destroyed) this.scanWallMediaHosts();
        }, 0);
        this.cdr.markForCheck();
    }

    private clearWallMediaHostObservationFlags(fileId: string): void {
        if (typeof document === 'undefined' || !fileId) return;
        document.querySelectorAll('[data-file-id]').forEach(el => {
            if (el.getAttribute('data-file-id') === fileId) {
                el.removeAttribute('data-wall-media-observed');
            }
        });
    }

    private clearWallVideoHostObservationFlags(fileId: string): void {
        this.clearWallMediaHostObservationFlags(fileId);
    }

    /**
     * Une fois la tuile vue une fois, elle garde `data-wall-media-observed` : sans cette remise à zéro,
     * une erreur HTTP ou un timeout laisse le spinner sans aucune nouvelle tentative.
     */
    private onWallVideoFetchTransientFailure(fileId: string): void {
        const n = (this.wallVideoFetchAttemptCount.get(fileId) ?? 0) + 1;
        this.wallVideoFetchAttemptCount.set(fileId, n);
        if (n >= WALL_VIDEO_FETCH_MAX_AUTO_RETRIES) {
            this.wallVideoHardFailedIds.add(fileId);
            return;
        }
        this.clearWallVideoHostObservationFlags(fileId);
        setTimeout(() => {
            if (!this.destroyed) this.scanWallMediaHosts();
        }, 0);
    }

    private acquireWallFetchSlot(job: () => void): void {
        if (this.destroyed) return;
        if (this.wallFetchActive < getAdaptiveMaxParallel()) {
            this.wallFetchActive++;
            job();
        } else {
            this.wallFetchQueue.push(job);
        }
    }

    private releaseWallFetchSlot(): void {
        if (this.destroyed) {
            this.wallFetchActive = Math.max(0, this.wallFetchActive - 1);
            return;
        }
        this.wallFetchActive--;
        while (this.wallFetchActive < getAdaptiveMaxParallel() && this.wallFetchQueue.length > 0) {
            const next = this.wallFetchQueue.shift()!;
            this.wallFetchActive++;
            next();
        }
        this.pruneClosedSubscriptions();
    }

    private loadVideoUrl(video: TimelinePhoto): void {
        if (this.isYoutubeTimelineVideo(video)) {
            return;
        }
        const id = video.fileId;
        if (!id || this.wallVideoHardFailedIds.has(id) || this.videoUrlCache.has(id) || this.loadingVideos.has(id)) {
            return;
        }
        this.loadingVideos.add(id);
        this.acquireWallFetchSlot(() => {
            const gen = this.timelineLoadGeneration;
            const sub = this.fileService.getFile(id).pipe(
                observeOn(asyncScheduler),
                timeout(WALL_VIDEO_FETCH_TIMEOUT_MS),
                finalize(() => this.releaseWallFetchSlot())
            ).subscribe({
                next: (data: ArrayBuffer) => {
                    this.commitWallMediaCachesAndScheduleCdr(() => {
                        if (this.destroyed || gen !== this.timelineLoadGeneration) {
                            this.loadingVideos.delete(id);
                            return;
                        }
                        if (!data || data.byteLength === 0) {
                            this.loadingVideos.delete(id);
                            this.onWallVideoFetchTransientFailure(id);
                            return;
                        }
                        if (this.videoUrlCache.has(id)) {
                            this.loadingVideos.delete(id);
                            return;
                        }
                        const blob = new Blob([data], { type: video.fileType || 'video/mp4' });
                        const url = URL.createObjectURL(blob);
                        this.videoUrlCache.set(id, url);
                        const safe = this.sanitizer.bypassSecurityTrustUrl(url);
                        this.videoSafeUrlCache.set(id, safe);
                        this.loadingVideos.delete(id);
                        this.wallVideoFetchAttemptCount.delete(id);
                        this.wallVideoHardFailedIds.delete(id);
                        this.pruneWallBlobCaches();
                    });
                },
                error: () => {
                    this.commitWallMediaCachesAndScheduleCdr(() => {
                        if (this.destroyed || gen !== this.timelineLoadGeneration) {
                            this.loadingVideos.delete(id);
                            return;
                        }
                        this.loadingVideos.delete(id);
                        this.onWallVideoFetchTransientFailure(id);
                    });
                }
            });
            this.subscriptions.push(sub);
        });
    }

    private loadThumbnail(photo: TimelinePhoto, initialBatch = false): void {
        if (this.loadingThumbnails.has(photo.fileId) || this.thumbnailCache.has(photo.fileId)) {
            return;
        }
        this.loadingThumbnails.add(photo.fileId);
        const maxEdge = getWallThumbMaxEdge(initialBatch);
        this.acquireWallFetchSlot(() => {
            const gen = this.timelineLoadGeneration;
            const sub = this.fileService.getFileWallPreview(photo.fileId, maxEdge).pipe(
                observeOn(asyncScheduler),
                finalize(() => this.releaseWallFetchSlot())
            ).subscribe({
                next: (data: ArrayBuffer) => {
                    this.commitWallMediaCachesAndScheduleCdr(() => {
                        if (this.destroyed || gen !== this.timelineLoadGeneration) {
                            this.loadingThumbnails.delete(photo.fileId);
                            return;
                        }
                        const blob = new Blob([data], { type: 'image/jpeg' });
                        const url = URL.createObjectURL(blob);
                        this.thumbnailCache.set(photo.fileId, url);
                        this.loadingThumbnails.delete(photo.fileId);
                        this.pruneWallBlobCaches();
                    });
                },
                error: () => {
                    this.commitWallMediaCachesAndScheduleCdr(() => {
                        if (this.destroyed) return;
                        this.loadingThumbnails.delete(photo.fileId);
                    });
                }
            });
            this.subscriptions.push(sub);
        });
    }

    private ensureWallMediaObserver(): void {
        if (this.destroyed || this.wallMediaObserver) {
            return;
        }
        this.wallMediaObserver = new IntersectionObserver(
            (entries) => {
                // Defer: observe() can deliver callbacks synchronously while Angular is still checking
                // bindings — a sync HTTP emit would flip *ngIf="!getVideoUrl(...)" and trigger NG0100.
                setTimeout(() => {
                    if (this.destroyed) return;
                    for (const entry of entries) {
                        if (!entry.isIntersecting) continue;
                        const el = entry.target as HTMLElement;
                        const fid = el.dataset['fileId']?.trim();
                        const ft = el.dataset['fileType']?.trim();
                        this.wallMediaObserver?.unobserve(el);
                        if (el.classList.contains('wall-youtube-host')) {
                            const yid = el.dataset['youtubeId']?.trim();
                            if (yid) {
                                this.markYoutubeEmbedReady(yid);
                            }
                            continue;
                        }
                        if (!fid) continue;
                        if (el.classList.contains('wall-video-file-host')) {
                            this.loadWallVideo(fid, ft || 'video/mp4');
                        } else {
                            this.loadWallThumbnail(fid, ft || 'image/jpeg');
                        }
                    }
                }, 0);
            },
            { root: null, rootMargin: '480px', threshold: 0.01 }
        );
    }

    private scanWallMediaHosts(): void {
        if (this.destroyed || typeof document === 'undefined') return;
        this.ensureWallMediaObserver();
        if (!this.wallMediaObserver) return;
        const sel =
            '.wall-photo-thumb-host[data-file-id]:not([data-wall-media-observed]),' +
            '.wall-video-file-host[data-file-id]:not([data-wall-media-observed]),' +
            '.wall-youtube-host[data-youtube-id]:not([data-wall-media-observed])';
        document.querySelectorAll(sel).forEach((el) => {
            el.setAttribute('data-wall-media-observed', '1');
            this.wallMediaObserver!.observe(el);
        });
    }

    private loadWallThumbnail(fileId: string, fileType: string): void {
        if (!fileId || this.thumbnailCache.has(fileId) || this.loadingThumbnails.has(fileId)) {
            return;
        }
        const photo = {
            fileId,
            fileName: '',
            fileType: fileType || 'image/jpeg',
            uploaderName: '',
            eventId: '',
            eventName: '',
            eventType: '',
            eventDate: ''
        } as TimelinePhoto;
        this.loadThumbnail(photo);
    }

    private loadWallVideo(fileId: string, fileType: string): void {
        if (!fileId || fileId.startsWith('yt:') || fileType === 'video/youtube') {
            return;
        }
        if (this.videoUrlCache.has(fileId) || this.loadingVideos.has(fileId)) {
            return;
        }
        const video = {
            fileId,
            fileName: '',
            fileType: fileType || 'video/mp4',
            uploaderName: '',
            eventId: '',
            eventName: '',
            eventType: '',
            eventDate: ''
        } as TimelinePhoto;
        this.loadVideoUrl(video);
    }

    /**
     * Starts thumbnail fetching for revealed groups (all photos up to {@link WALL_PRELOAD_THUMBS_PER_GROUP_CAP})
     * without waiting for IntersectionObserver, so same-event tiles at the end of the list still load promptly.
     * Videos remain loaded on demand (observer) to avoid downloading large files outside the viewport.
     */
    private preloadThumbnailsForGroup(group: TimelineGroup, initialBatch = false): void {
        const photos = group.photos || [];
        const cap = initialBatch ? WALL_INITIAL_PRELOAD_THUMBS_PER_GROUP : WALL_PRELOAD_THUMBS_PER_GROUP_CAP;
        const gridCap = !this.isSingleEventWallView() && !this.isWallMasonryGridExpanded(group)
            ? WALL_MASONRY_GRID_CAP
            : cap;
        const limit = Math.min(photos.length, cap, gridCap);
        for (let i = 0; i < limit; i++) {
            this.loadThumbnail(photos[i], initialBatch);
        }
        setTimeout(() => { if (!this.destroyed) this.scanWallMediaHosts(); }, 0);
    }

    /** Media count badge (photos + videos), including totals when the API capped the lists. */
    getGroupMediaCountLabel(group: TimelineGroup): string {
        const photos = group.totalPhotosInEvent ?? group.photos?.length ?? 0;
        const videos = group.totalVideosInEvent ?? group.videos?.length ?? 0;
        const shown = (group.photos?.length ?? 0) + (group.videos?.length ?? 0);
        const total = photos + videos;
        if (total > shown) {
            return `${shown}/${total}`;
        }
        return String(shown);
    }

    /** Returns the first photo's thumbnail URL for the group, or null. Used as background image for the group container. */
    getGroupThumbnailUrl(group: TimelineGroup): string | null {
        const first = (group.photos && group.photos.length > 0) ? group.photos[0] : null;
        return first ? this.getThumbnailUrl(first) : null;
    }

    /** Safe style for background-image (thumbnail) on the group container. */
    getGroupThumbnailStyle(group: TimelineGroup): SafeStyle | null {
        const url = this.getGroupThumbnailUrl(group);
        if (!url) return null;
        const escaped = url.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
        return this.sanitizer.bypassSecurityTrustStyle(`background-image: url("${escaped}");`);
    }

    openSlideshow(group: TimelineGroup, startIndex: number): void {
        if (!this.slideshowModalComponent) return;
        if (group.photosTruncated && group.eventId) {
            const visibility = this.selectedVisibilityFilter.trim() !== 'all' ? this.selectedVisibilityFilter : undefined;
            const sub = this.photoTimelineService
                .getTimeline(this.userId, 0, 200, this.searchFilter.trim() || undefined, visibility, group.eventId)
                .pipe(take(1))
                .subscribe({
                    next: (res) => {
                        const full = res.groups?.find(g => g.eventId === group.eventId) ?? res.groups?.[0];
                        this.openSlideshowWithGroup(full && full.photos?.length ? full : group, startIndex);
                    },
                    error: () => this.openSlideshowWithGroup(group, startIndex)
                });
            this.subscriptions.push(sub);
            return;
        }
        this.openSlideshowWithGroup(group, startIndex);
    }

    private openSlideshowWithGroup(group: TimelineGroup, startIndex: number): void {
        if (!this.slideshowModalComponent || !group.photos?.length) return;
        this.wallTraceActivity = group;
        this.suspendWallVideoPlayback('slideshow');
        const images: SlideshowImageSource[] = group.photos.map(p => ({
            fileId: p.fileId,
            fileName: p.fileName
        }));
        this.slideshowModalComponent.open(images, group.eventName, true, 0, undefined, startIndex, group.eventId, this.isTimelineGroupOwner(group));
    }

    /** Opens the event card in an overlay (without NgbModal to avoid removeChild errors on close). */
    eventIdForCard: string | null = null;
    openEventCardModal(group: TimelineGroup): void {
        this.eventIdForCard = group.eventId;
        this.suspendWallVideoPlayback('event-card');
    }
    closeEventCardOverlay(): void {
        this.eventIdForCard = null;
        this.resumeWallVideoPlayback('event-card');
    }

    /** Opens the video in the player modal (photo wall). */
    openVideoInVideoshow(fileId: string, fileName: string, eventName: string): void {
        if (!this.videoshowModalComponent) return;
        this.pauseAllWallTimelineVideos();
        this.suspendWallYoutubeEmbedsForVideoshow();
        const source: VideoshowVideoSource = { fileId, fileName };
        this.videoshowModalComponent.open([source], eventName || '', true);
    }

    openWallVideoInVideoshow(group: TimelineGroup, video: TimelinePhoto, event?: Event): void {
        event?.preventDefault();
        event?.stopPropagation();
        if (!this.videoshowModalComponent || !video) {
            return;
        }
        this.pauseAllWallTimelineVideos();
        this.suspendWallYoutubeEmbedsForVideoshow();
        const list = group?.videos || [];
        const sources: VideoshowVideoSource[] = list.map((item) => this.toVideoshowSource(item));
        const startIndex = Math.max(0, list.findIndex((item) => item.fileId === video.fileId));
        const fallback = sources.length ? sources : [this.toVideoshowSource(video)];
        const start = sources.length ? startIndex : 0;
        this.videoshowModalComponent.open(fallback, group?.eventName || '', true, 0, start);
    }

    private toVideoshowSource(video: TimelinePhoto): VideoshowVideoSource {
        if (this.isYoutubeTimelineVideo(video)) {
            return {
                youtubeVideoId: this.youtubeVideoIdOf(video) || undefined,
                fileName: video.fileName
            };
        }
        return {
            fileId: video.fileId,
            fileName: video.fileName
        };
    }

    openOnThisDaySlideshow(index: number): void {
        if (!this.slideshowModalComponent) return;
        const images: SlideshowImageSource[] = this.onThisDay.map(p => ({
            fileId: p.fileId,
            fileName: p.fileName
        }));
        this.suspendWallVideoPlayback('slideshow');
        this.slideshowModalComponent.open(images, this.translate.instant('PHOTO_TIMELINE.ON_THIS_DAY'), true, 0, undefined, index);
    }

    private fsSlideshowLoadingActive = false;
    private fsSlideshowSubs: Subscription[] = [];

    /** True when the signed-in user owns this timeline group (same rule as détail événement / add-to-DB). */
    isTimelineGroupOwner(group: TimelineGroup): boolean {
        const user = this.membersService.getUser();
        if (!user?.userName || !group?.ownerUserName) {
            return false;
        }
        return user.userName.toLowerCase() === group.ownerUserName.toLowerCase();
    }

    /** Only PHOTOFROMFS (or absent type = legacy) opens the slideshow from disk. */
    isPhotoWallFsFromDiskLink(link: FsPhotoLink): boolean {
        const t = (link.typeUrl || '').trim().toUpperCase();
        return t === '' || t === 'PHOTOFROMFS';
    }

    /** GPX/KML/… stored in GridFS (opens trace viewer); shown in the wall track table, not as a badge. */
    isMongoTrackLink(link: FsPhotoLink): boolean {
        const t = (link.typeUrl || '').trim().toUpperCase();
        const id = (link.fieldId || '').trim();
        if (!id) {
            return false;
        }
        return t === 'TRACK' || t === 'TRACE' || t === 'GPX';
    }

    /** PDF déposé sur l’activité (GridFS) : tableau mur, pas badge. */
    isMongoWallPdfLink(link: FsPhotoLink): boolean {
        const t = (link.typeUrl || '').trim().toUpperCase();
        const id = (link.fieldId || '').trim();
        if (!id || t !== 'PDF') {
            return false;
        }
        return true;
    }

    /** Tableur ODS (GridFS) : tableau mur, pas badge. */
    isMongoWallOdsLink(link: FsPhotoLink): boolean {
        const id = (link.fieldId || '').trim();
        if (!id) {
            return false;
        }
        const t = (link.typeUrl || '').trim().toUpperCase();
        if (t === 'ODS') {
            return true;
        }
        return isOdsSpreadsheetFile(link.path);
    }

    private computeGroupMongoTrackLinks(group: TimelineGroup): FsPhotoLink[] {
        if (!group?.fsPhotoLinks?.length) {
            return [];
        }
        return group.fsPhotoLinks.filter(l => this.isMongoTrackLink(l));
    }

    getGroupMongoTrackLinks(group: TimelineGroup): FsPhotoLink[] {
        const cached = this.groupTrackLinksCache.get(group);
        if (cached) return cached;
        const links = this.computeGroupMongoTrackLinks(group);
        this.groupTrackLinksCache.set(group, links);
        return links;
    }

    getGroupWallPdfLinks(group: TimelineGroup): FsPhotoLink[] {
        if (!group?.fsPhotoLinks?.length) {
            return [];
        }
        return group.fsPhotoLinks.filter(l => this.isMongoWallPdfLink(l));
    }

    getGroupWallOdsLinks(group: TimelineGroup): FsPhotoLink[] {
        if (!group?.fsPhotoLinks?.length) {
            return [];
        }
        return group.fsPhotoLinks.filter(l => this.isMongoWallOdsLink(l));
    }

    /** PDF triés pour le tableau (état par événement). */
    getSortedWallPdfLinks(group: TimelineGroup): FsPhotoLink[] {
        const list = this.getGroupWallPdfLinks(group);
        if (list.length <= 1) {
            return list;
        }
        const evId = group?.eventId || '';
        const cur = this.wallPdfTableSort.get(evId) ?? { col: 'name' as const, asc: true };
        const mul = cur.asc ? 1 : -1;
        const copy = [...list];
        copy.sort((a, b) => {
            const c = mul * this.compareWallPdfRows(a, b, cur.col);
            if (c !== 0) {
                return c;
            }
            return (a.fieldId || '').localeCompare(b.fieldId || '');
        });
        return copy;
    }

    getDisplayedWallPdfLinks(group: TimelineGroup): FsPhotoLink[] {
        const sorted = this.getSortedWallPdfLinks(group);
        if (sorted.length <= 1) {
            return sorted;
        }
        if (this.isWallPdfTableExpanded(group)) {
            return sorted;
        }
        return sorted.slice(0, 1);
    }

    isWallPdfTableExpanded(group: TimelineGroup): boolean {
        return this.wallPdfTableExpanded.get(group?.eventId || '') === true;
    }

    wallPdfTableHasMultipleRows(group: TimelineGroup): boolean {
        return this.getGroupWallPdfLinks(group).length > 1;
    }

    onWallPdfTableToggleExpand(group: TimelineGroup, ev?: Event): void {
        ev?.stopPropagation();
        const id = group?.eventId || '';
        if (!id) {
            return;
        }
        const next = !this.isWallPdfTableExpanded(group);
        this.wallPdfTableExpanded.set(id, next);
        this.scheduleCdr();
    }

    getWallPdfTableSort(group: TimelineGroup): {
        col: 'name' | 'file' | 'owner';
        asc: boolean;
    } {
        return this.wallPdfTableSort.get(group?.eventId || '') ?? { col: 'name', asc: true };
    }

    onWallPdfSortClick(group: TimelineGroup, col: 'name' | 'file' | 'owner', ev?: Event): void {
        ev?.stopPropagation();
        const id = group?.eventId || '';
        const prev = this.wallPdfTableSort.get(id) ?? { col: 'name' as const, asc: true };
        const asc = prev.col === col ? !prev.asc : true;
        this.wallPdfTableSort.set(id, { col, asc });
        this.scheduleCdr();
    }

    wallPdfSortIconClass(group: TimelineGroup, col: 'name' | 'file' | 'owner'): string {
        const s = this.getWallPdfTableSort(group);
        if (s.col !== col) {
            return 'fa fa-sort opacity-50';
        }
        return s.asc ? 'fa fa-sort-asc' : 'fa fa-sort-desc';
    }

    getSortedWallOdsLinks(group: TimelineGroup): FsPhotoLink[] {
        const list = this.getGroupWallOdsLinks(group);
        if (list.length <= 1) {
            return list;
        }
        const evId = group?.eventId || '';
        const cur = this.wallOdsTableSort.get(evId) ?? { col: 'name' as const, asc: true };
        const mul = cur.asc ? 1 : -1;
        const copy = [...list];
        copy.sort((a, b) => {
            const c = mul * this.compareWallPdfRows(a, b, cur.col);
            if (c !== 0) {
                return c;
            }
            return (a.fieldId || '').localeCompare(b.fieldId || '');
        });
        return copy;
    }

    getDisplayedWallOdsLinks(group: TimelineGroup): FsPhotoLink[] {
        const sorted = this.getSortedWallOdsLinks(group);
        if (sorted.length <= 1) {
            return sorted;
        }
        if (this.isWallOdsTableExpanded(group)) {
            return sorted;
        }
        return sorted.slice(0, 1);
    }

    isWallOdsTableExpanded(group: TimelineGroup): boolean {
        return this.wallOdsTableExpanded.get(group?.eventId || '') === true;
    }

    wallOdsTableHasMultipleRows(group: TimelineGroup): boolean {
        return this.getGroupWallOdsLinks(group).length > 1;
    }

    onWallOdsTableToggleExpand(group: TimelineGroup, ev?: Event): void {
        ev?.stopPropagation();
        const id = group?.eventId || '';
        if (!id) {
            return;
        }
        const next = !this.isWallOdsTableExpanded(group);
        this.wallOdsTableExpanded.set(id, next);
        this.scheduleCdr();
    }

    getWallOdsTableSort(group: TimelineGroup): {
        col: 'name' | 'file' | 'owner';
        asc: boolean;
    } {
        return this.wallOdsTableSort.get(group?.eventId || '') ?? { col: 'name', asc: true };
    }

    onWallOdsSortClick(group: TimelineGroup, col: 'name' | 'file' | 'owner', ev?: Event): void {
        ev?.stopPropagation();
        const id = group?.eventId || '';
        const prev = this.wallOdsTableSort.get(id) ?? { col: 'name' as const, asc: true };
        const asc = prev.col === col ? !prev.asc : true;
        this.wallOdsTableSort.set(id, { col, asc });
        this.scheduleCdr();
    }

    wallOdsSortIconClass(group: TimelineGroup, col: 'name' | 'file' | 'owner'): string {
        const s = this.getWallOdsTableSort(group);
        if (s.col !== col) {
            return 'fa fa-sort opacity-50';
        }
        return s.asc ? 'fa fa-sort-asc' : 'fa fa-sort-desc';
    }

    private compareWallPdfRows(a: FsPhotoLink, b: FsPhotoLink, col: 'name' | 'file' | 'owner'): number {
        switch (col) {
            case 'name':
                return (a.description || a.path).localeCompare(b.description || b.path, undefined, { sensitivity: 'base' });
            case 'file':
                return (a.path || '').localeCompare(b.path || '', undefined, { sensitivity: 'base' });
            case 'owner':
                return (a.uploaderUserName || '').localeCompare(b.uploaderUserName || '', undefined, { sensitivity: 'base' });
            default:
                return 0;
        }
    }

    /** Traces triées pour le tableau (état par événement). */
    getSortedMongoTrackLinks(group: TimelineGroup): FsPhotoLink[] {
        const list = this.getGroupMongoTrackLinks(group);
        if (list.length <= 1) {
            return list;
        }
        const evId = group?.eventId || '';
        const cur = this.wallTrackTableSort.get(evId) ?? { col: 'date' as const, asc: false };
        const mul = cur.asc ? 1 : -1;
        const copy = [...list];
        copy.sort((a, b) => {
            const c = cur.col === 'date'
                ? this.compareWallTrackDate(a, b, cur.asc)
                : mul * this.compareWallTrackRows(a, b, cur.col);
            if (c !== 0) {
                return c;
            }
            return (a.fieldId || '').localeCompare(b.fieldId || '');
        });
        return copy;
    }

    /** Lignes affichées : par défaut la plus récente seule ; déplié = liste complète triée. */
    getDisplayedMongoTrackLinks(group: TimelineGroup): FsPhotoLink[] {
        const sorted = this.getSortedMongoTrackLinks(group);
        if (sorted.length <= 1) {
            return sorted;
        }
        if (this.isWallTrackTableExpanded(group)) {
            return sorted;
        }
        return sorted.slice(0, 1);
    }

    isWallTrackTableExpanded(group: TimelineGroup): boolean {
        return this.wallTrackTableExpanded.get(group?.eventId || '') === true;
    }

    wallTrackTableHasMultipleRows(group: TimelineGroup): boolean {
        return this.getGroupMongoTrackLinks(group).length > 1;
    }

    onWallTrackTableToggleExpand(group: TimelineGroup, ev?: Event): void {
        ev?.stopPropagation();
        const id = group?.eventId || '';
        if (!id) {
            return;
        }
        const next = !this.isWallTrackTableExpanded(group);
        this.wallTrackTableExpanded.set(id, next);
        this.scheduleCdr();
    }

    getWallTrackTableSort(group: TimelineGroup): {
        col: 'name' | 'file' | 'owner' | 'date' | 'km' | 'elev';
        asc: boolean;
    } {
        return this.wallTrackTableSort.get(group?.eventId || '') ?? { col: 'date', asc: false };
    }

    onWallTrackSortClick(group: TimelineGroup, col: 'name' | 'file' | 'owner' | 'date' | 'km' | 'elev', ev?: Event): void {
        ev?.stopPropagation();
        const id = group?.eventId || '';
        const prev = this.wallTrackTableSort.get(id) ?? { col: 'date', asc: false };
        const asc = prev.col === col ? !prev.asc : true;
        this.wallTrackTableSort.set(id, { col, asc });
        this.scheduleCdr();
    }

    wallTrackSortIconClass(group: TimelineGroup, col: 'name' | 'file' | 'owner' | 'date' | 'km' | 'elev'): string {
        const s = this.getWallTrackTableSort(group);
        if (s.col !== col) {
            return 'fa fa-sort opacity-50';
        }
        return s.asc ? 'fa fa-sort-asc' : 'fa fa-sort-desc';
    }

    /**
     * Tri par date : sans date en dernier ; asc = ancien d’abord, asc = false = récent d’abord.
     */
    private compareWallTrackDate(a: FsPhotoLink, b: FsPhotoLink, asc: boolean): number {
        const am = this.getTrackSortDateMs(a);
        const bm = this.getTrackSortDateMs(b);
        const aMiss = am === Number.POSITIVE_INFINITY;
        const bMiss = bm === Number.POSITIVE_INFINITY;
        if (aMiss && bMiss) {
            return 0;
        }
        if (aMiss) {
            return 1;
        }
        if (bMiss) {
            return -1;
        }
        const diff = am - bm;
        return asc ? diff : -diff;
    }

    private compareWallTrackRows(a: FsPhotoLink, b: FsPhotoLink, col: 'name' | 'file' | 'owner' | 'km' | 'elev'): number {
        switch (col) {
            case 'name':
                return (a.description || a.path).localeCompare(b.description || b.path, undefined, { sensitivity: 'base' });
            case 'file':
                return (a.path || '').localeCompare(b.path || '', undefined, { sensitivity: 'base' });
            case 'owner':
                return (a.uploaderUserName || '').localeCompare(b.uploaderUserName || '', undefined, { sensitivity: 'base' });
            case 'km':
                return this.getTrackSortKm(a) - this.getTrackSortKm(b);
            case 'elev':
                return this.getTrackSortElev(a) - this.getTrackSortElev(b);
            default:
                return 0;
        }
    }

    private getTrackSortDateMs(tr: FsPhotoLink): number {
        if (this.isManualTrackActivityDateSet(tr)) {
            const t = (tr.manualActivityDate || '').trim();
            const ms = new Date(t.includes('T') ? t : `${t}T12:00:00`).getTime();
            return Number.isFinite(ms) ? ms : Number.POSITIVE_INFINITY;
        }
        const iso = this.getWallTrackStat(tr.fieldId)?.fileDateIso;
        if (!iso) {
            return Number.POSITIVE_INFINITY;
        }
        const ms = new Date(iso).getTime();
        return Number.isFinite(ms) ? ms : Number.POSITIVE_INFINITY;
    }

    private getTrackSortKm(tr: FsPhotoLink): number {
        if (this.isManualTrackDistanceSet(tr)) {
            return Number(tr.manualDistanceKm);
        }
        const st = this.getWallTrackStat(tr.fieldId);
        if (!st || st.loading) {
            return Number.POSITIVE_INFINITY;
        }
        if (st.error || st.distanceKm == null || !Number.isFinite(st.distanceKm)) {
            return Number.POSITIVE_INFINITY;
        }
        return st.distanceKm;
    }

    private getTrackSortElev(tr: FsPhotoLink): number {
        if (this.isManualTrackElevationSet(tr)) {
            return Number(tr.manualElevationGainM);
        }
        const st = this.getWallTrackStat(tr.fieldId);
        if (!st || st.loading) {
            return Number.POSITIVE_INFINITY;
        }
        if (st.error || st.elevationGainM == null || !Number.isFinite(st.elevationGainM)) {
            return Number.POSITIVE_INFINITY;
        }
        return st.elevationGainM;
    }

    private computeGroupBadgeLinks(group: TimelineGroup): FsPhotoLink[] {
        if (!group?.fsPhotoLinks?.length) {
            return [];
        }
        return group.fsPhotoLinks.filter(
            l => !this.isMongoTrackLink(l)
                && !this.isMongoWallPdfLink(l)
                && !this.isMongoWallOdsLink(l)
                && !this.isYoutubeVideoFooterLink(l)
        );
    }

    /** Footer badges: all links except Mongo-backed tracks and PDFs (those use the tables). */
    getGroupBadgeLinks(group: TimelineGroup): FsPhotoLink[] {
        const cached = this.groupBadgeLinksCache.get(group);
        if (cached) return cached;
        const links = this.computeGroupBadgeLinks(group);
        this.groupBadgeLinksCache.set(group, links);
        return links;
    }

    trackByTrackFieldId(_index: number, link: FsPhotoLink): string {
        return (link.fieldId || '').trim() || link.path;
    }

    getWallTrackStat(fieldId: string | undefined | null): {
        loading: boolean;
        error?: boolean;
        distanceKm: number | null;
        elevationGainM: number | null;
        fileDateIso: string | null;
    } | undefined {
        const id = (fieldId || '').trim();
        if (!id) {
            return undefined;
        }
        return this.wallTrackStats.get(id);
    }

    formatWallTrackKm(km: number | null | undefined): string {
        if (km == null || !Number.isFinite(km)) {
            return '—';
        }
        if (km <= 0) {
            return '-';
        }
        return `${km} km`;
    }

    formatWallTrackDplus(m: number | null | undefined): string {
        if (m == null || !Number.isFinite(m)) {
            return '—';
        }
        if (m <= 0) {
            return '-';
        }
        return `${m} m`;
    }

    /** Date read from the trace file (not the activity event date). */
    formatWallTrackFileDate(iso: string | null | undefined): string {
        if (!iso) {
            return '—';
        }
        return this.formatEventDate(iso);
    }

    /** Date saisie à la main (yyyy-MM-dd) ou ISO. */
    formatWallTrackManualDate(s: string | null | undefined): string {
        const t = (s || '').trim();
        if (!t) {
            return '—';
        }
        const iso = t.includes('T') ? t : `${t}T12:00:00`;
        return this.formatEventDate(iso);
    }

    isManualTrackDistanceSet(tr: FsPhotoLink): boolean {
        return tr.manualDistanceKm != null && Number.isFinite(Number(tr.manualDistanceKm));
    }

    isManualTrackElevationSet(tr: FsPhotoLink): boolean {
        return tr.manualElevationGainM != null && Number.isFinite(Number(tr.manualElevationGainM));
    }

    isManualTrackActivityDateSet(tr: FsPhotoLink): boolean {
        return !!(tr.manualActivityDate || '').trim();
    }

    /** Les trois valeurs sont renseignées : pas de téléchargement du fichier pour les stats. */
    private isTrackStatsFullyManual(tr: FsPhotoLink): boolean {
        return this.isManualTrackDistanceSet(tr)
            && this.isManualTrackElevationSet(tr)
            && this.isManualTrackActivityDateSet(tr);
    }

    private requestWallTrackStatsForGroup(group: TimelineGroup): void {
        const tracks = this.getGroupMongoTrackLinks(group);
        if (!tracks.length) {
            return;
        }
        const gen = this.timelineLoadGeneration;
        for (const link of tracks) {
            const id = (link.fieldId || '').trim();
            if (!id || this.wallTrackStats.has(id)) {
                continue;
            }
            if (this.isTrackStatsFullyManual(link)) {
                const dStr = (link.manualActivityDate || '').trim();
                const fileDateIso = dStr
                    ? new Date(dStr.includes('T') ? dStr : `${dStr}T12:00:00`).toISOString()
                    : null;
                this.wallTrackStats.set(id, {
                    loading: false,
                    distanceKm: Number(link.manualDistanceKm),
                    elevationGainM: Math.round(Number(link.manualElevationGainM)),
                    fileDateIso
                });
                continue;
            }
            this.wallTrackStats.set(id, {
                loading: true,
                distanceKm: null,
                elevationGainM: null,
                fileDateIso: null
            });
            const fileName = (link.path || '').trim() || 'track.gpx';
            const sub = this.fileService.getFileText(id).subscribe({
                next: (text: string) => {
                    if (this.destroyed || gen !== this.timelineLoadGeneration) {
                        return;
                    }
                    this.scheduleWallTrackStatResult(gen, () => {
                        try {
                            const stats = computeTrackStatsFromFileContent(fileName, text);
                            const dManual = (link.manualActivityDate || '').trim();
                            const fileDateIso = dManual
                                ? new Date(dManual.includes('T') ? dManual : `${dManual}T12:00:00`).toISOString()
                                : stats.fileDateIso;
                            this.wallTrackStats.set(id, {
                                loading: false,
                                distanceKm: this.isManualTrackDistanceSet(link)
                                    ? Number(link.manualDistanceKm)
                                    : stats.distanceKm,
                                elevationGainM: this.isManualTrackElevationSet(link)
                                    ? Math.round(Number(link.manualElevationGainM))
                                    : stats.elevationGainM,
                                fileDateIso
                            });
                        } catch {
                            this.wallTrackStats.set(id, {
                                loading: false,
                                error: true,
                                distanceKm: null,
                                elevationGainM: null,
                                fileDateIso: null
                            });
                        }
                    });
                },
                error: () => {
                    if (this.destroyed || gen !== this.timelineLoadGeneration) {
                        return;
                    }
                    this.scheduleWallTrackStatResult(gen, () => {
                        this.wallTrackStats.set(id, {
                            loading: false,
                            error: true,
                            distanceKm: null,
                            elevationGainM: null,
                            fileDateIso: null
                        });
                    });
                }
            });
            this.subscriptions.push(sub);
        }
        this.scheduleCdr();
    }

    /** Font Awesome 4 icons, aligned with the event detail page. */
    getPhotoWallLinkIcon(link: FsPhotoLink): string {
        if (this.isPhotoWallFsFromDiskLink(link)) {
            return 'fa-desktop';
        }
        const t = (link.typeUrl || '').trim().toUpperCase() || 'OTHER';
        if (t === 'PDF') return 'fa-file-pdf-o';
        if (t === 'ODS') return 'fa-table';
        if (t === 'MAP' || t === 'CARTE') return 'fa-map-marker';
        if (t === 'WEBSITE' || t === 'SITE' || t === 'WEB') return 'fa-globe';
        if (t === 'DOCUMENTATION' || t === 'DOC' || t === 'FICHE') return 'fa-file-text';
        if (t === 'PHOTOS' || t === 'PHOTO') return 'fa-picture-o';
        if (t === 'VIDEO' || t === 'VIDÉO' || t === 'YOUTUBE' || t === 'VIMEO') return 'fa-video-camera';
        if (t === 'WHATSAPP' || t === 'WA') return 'fa-whatsapp';
        if (t === 'TRACK' || t === 'TRACE' || t === 'GPX') return 'fa-road';
        return 'fa-external-link';
    }

    /**
     * Libellé court d’action (clé i18n PHOTO_TIMELINE.*) pour les badges sous le mur.
     */
    getPhotoWallLinkActionLabelKey(link: FsPhotoLink): string {
        if (this.isPhotoWallFsFromDiskLink(link)) {
            return 'PHOTO_TIMELINE.LINK_ACTION_OPEN_DISK_PHOTOS';
        }
        const t = (link.typeUrl || '').trim().toUpperCase() || 'OTHER';
        const path = (link.path || '').trim().toLowerCase();
        if (t === 'PDF') {
            return 'PHOTO_TIMELINE.LINK_ACTION_OPEN_PDF';
        }
        if (t === 'ODS') {
            return 'PHOTO_TIMELINE.LINK_ACTION_OPEN_ODS';
        }
        if (t === 'TRACK' || t === 'TRACE' || t === 'GPX') {
            return 'PHOTO_TIMELINE.LINK_ACTION_OPEN_TRACE';
        }
        if (t === 'MAP' || t === 'CARTE') {
            return 'PHOTO_TIMELINE.LINK_ACTION_OPEN_MAP';
        }
        if (t === 'WEBSITE' || t === 'SITE' || t === 'WEB') {
            return 'PHOTO_TIMELINE.LINK_ACTION_OPEN_WEBSITE';
        }
        if (t === 'VIDEO' || t === 'VIDÉO' || t === 'YOUTUBE' || t === 'VIMEO') {
            return 'PHOTO_TIMELINE.LINK_ACTION_OPEN_VIDEO';
        }
        if (t === 'WHATSAPP' || t === 'WA') {
            return 'PHOTO_TIMELINE.LINK_ACTION_OPEN_WHATSAPP';
        }
        if (t === 'PHOTOS' || t === 'PHOTO') {
            return 'PHOTO_TIMELINE.LINK_ACTION_OPEN_PHOTO_GALLERY';
        }
        if (t === 'DOCUMENTATION' || t === 'DOC' || t === 'FICHE') {
            return path.endsWith('.pdf') ? 'PHOTO_TIMELINE.LINK_ACTION_OPEN_PDF' : 'PHOTO_TIMELINE.LINK_ACTION_OPEN_DOCUMENT';
        }
        if (path.endsWith('.pdf')) {
            return 'PHOTO_TIMELINE.LINK_ACTION_OPEN_PDF';
        }
        if (path.endsWith('.ods')) {
            return 'PHOTO_TIMELINE.LINK_ACTION_OPEN_ODS';
        }
        if (path.startsWith('http://') || path.startsWith('https://')) {
            return 'PHOTO_TIMELINE.LINK_ACTION_OPEN_LINK';
        }
        return 'PHOTO_TIMELINE.LINK_ACTION_OPEN';
    }

    getPhotoWallLinkOwner(link: FsPhotoLink): string {
        const owner = (link.owner || '').trim();
        if (owner) {
            return owner;
        }
        return (link.uploaderUserName || '').trim();
    }

    formatWallLinkDate(value: string | Date | null | undefined): string {
        if (!value) {
            return '';
        }
        const d = value instanceof Date ? value : new Date(value);
        if (isNaN(d.getTime())) {
            return '';
        }
        return d.toLocaleString();
    }

    getPhotoWallLinkDate(link: FsPhotoLink): string {
        return this.formatWallLinkDate(link.dateCreation);
    }

    /** Footer click: disk slideshow only for PHOTOFROMFS; Mongo track → viewer; PDF → blob; otherwise new tab. */
    onPhotoWallFooterLinkClick(fsLink: FsPhotoLink, group: TimelineGroup): void {
        const t = (fsLink.typeUrl || '').trim().toUpperCase();
        if (t === 'PDF' && (fsLink.fieldId || '').trim()) {
            this.openWallPdfInNewTab(fsLink);
            return;
        }
        if (this.isMongoWallOdsLink(fsLink)) {
            const fileName = (fsLink.path || '').trim() || (fsLink.description || '').trim() || 'document.ods';
            this.odsEditorLaunch.openEventFile(fsLink.fieldId!, fileName);
            return;
        }
        if ((t === 'TRACK' || t === 'TRACE' || t === 'GPX') && fsLink.fieldId) {
            const pathPart = (fsLink.path || '').trim();
            const descPart = (fsLink.description || '').trim();
            const fileName = pathPart || descPart || 'track';
            const displayTitle = descPart && descPart !== pathPart ? descPart : undefined;
            if (this.traceViewerModalComponent) {
                this.markWallTraceViewerOpened();
                this.wallTraceActivity = group;
                this.traceViewerModalComponent.openFromFile(
                    fsLink.fieldId,
                    fileName,
                    undefined,
                    displayTitle,
                    this.wallActivityPhoto(group)
                );
            }
            return;
        }
        if (this.isPhotoWallFsFromDiskLink(fsLink)) {
            this.openFsSlideshow(fsLink, group);
            return;
        }
        const url = (fsLink.path || '').trim();
        if (url) {
            window.open(url, '_blank', 'noopener,noreferrer');
        }
    }

    /** Ouvre un PDF GridFS dans un nouvel onglet (même principe que le détail événement). */
    private openWallPdfInNewTab(fsLink: FsPhotoLink): void {
        const id = (fsLink.fieldId || '').trim();
        if (!id) {
            return;
        }
        const fileName = (fsLink.path || '').trim() || 'document.pdf';
        const sub = this.fileService.getFile(id).subscribe({
            next: (buffer: ArrayBuffer) => {
                if (this.destroyed) {
                    return;
                }
                try {
                    const pdfBlob = new Blob([buffer], { type: 'application/pdf' });
                    const objectUrl = URL.createObjectURL(pdfBlob);
                    const newWindow = window.open(objectUrl, '_blank', 'width=1200,height=800,scrollbars=yes,resizable=yes,toolbar=yes,menubar=yes');
                    if (newWindow) {
                        newWindow.focus();
                    }
                    this.trackObjectUrl(objectUrl, 10000);
                } catch (e) {
                    console.error('Wall PDF open failed', e);
                    alert(this.translate.instant('EVENTELEM.ERROR_LOADING_PDF'));
                }
            },
            error: (err) => {
                console.error('Wall PDF load failed', err);
                alert(this.translate.instant('EVENTELEM.ERROR_LOADING_PDF'));
            }
        });
        this.subscriptions.push(sub);
    }

    openTrackInGps(fsLink: FsPhotoLink): void {
        const id = (fsLink.fieldId || '').trim();
        if (!id) {
            return;
        }
        const pathPart = (fsLink.path || '').trim();
        const descPart = (fsLink.description || '').trim();
        const fileName = pathPart || descPart || 'track';
        void this.router.navigate(['api', 'gps'], {
            queryParams: { fileId: id, fileName }
        });
    }

    /** Télécharge un ODS lié au mur (GridFS). */
    onWallOdsFileDownloadClick(ods: FsPhotoLink, ev?: Event): void {
        ev?.stopPropagation();
        const id = (ods.fieldId || '').trim();
        if (!id) {
            return;
        }
        const fileName = (ods.path || '').trim() || 'document.ods';
        const sub = this.fileService.getFile(id).subscribe({
            next: (buffer: ArrayBuffer) => {
                const blob = new Blob([buffer], {
                    type: 'application/vnd.oasis.opendocument.spreadsheet'
                });
                if ((navigator as any).msSaveBlob) {
                    (navigator as any).msSaveBlob(blob, fileName);
                    return;
                }
                const url = window.URL.createObjectURL(blob);
                const link = document.createElement('a');
                link.href = url;
                link.download = fileName;
                document.body.appendChild(link);
                link.click();
                document.body.removeChild(link);
                window.URL.revokeObjectURL(url);
            },
            error: (err) => console.error('Wall ODS download failed', err)
        });
        this.subscriptions.push(sub);
    }

    /** Télécharge un PDF lié au mur (GridFS). */
    onWallPdfFileDownloadClick(pdf: FsPhotoLink, ev?: Event): void {
        ev?.stopPropagation();
        const id = (pdf.fieldId || '').trim();
        if (!id) {
            return;
        }
        const fileName = (pdf.path || '').trim() || 'document.pdf';
        const sub = this.fileService.getFile(id).subscribe({
            next: (buffer: ArrayBuffer) => {
                const blob = new Blob([buffer], { type: 'application/pdf' });
                if ((navigator as any).msSaveBlob) {
                    (navigator as any).msSaveBlob(blob, fileName);
                    return;
                }
                const url = window.URL.createObjectURL(blob);
                const link = document.createElement('a');
                link.href = url;
                link.download = fileName;
                document.body.appendChild(link);
                link.click();
                document.body.removeChild(link);
                window.URL.revokeObjectURL(url);
            },
            error: (err) => console.error('Wall PDF download failed', err)
        });
        this.subscriptions.push(sub);
    }

    /** Télécharge le fichier trace (GridFS) depuis l’API fichier. */
    onWallTrackFileDownloadClick(tr: FsPhotoLink, ev?: Event): void {
        ev?.stopPropagation();
        const id = (tr.fieldId || '').trim();
        if (!id) {
            return;
        }
        const fileName = (tr.path || '').trim() || 'track.gpx';
        const sub = this.fileService.getFileText(id).subscribe({
            next: (text: string) => {
                const blob = new Blob([text], { type: 'application/gpx+xml' });
                if ((navigator as any).msSaveBlob) {
                    (navigator as any).msSaveBlob(blob, fileName);
                    return;
                }
                const url = window.URL.createObjectURL(blob);
                const link = document.createElement('a');
                link.href = url;
                link.download = fileName;
                document.body.appendChild(link);
                link.click();
                document.body.removeChild(link);
                window.URL.revokeObjectURL(url);
            },
            error: (err) => console.error('Wall track download failed', err)
        });
        this.subscriptions.push(sub);
    }

    /** True when this GridFS track is already stored on the device. */
    isWallTrackSavedOffline(tr: FsPhotoLink): boolean {
        const id = (tr?.fieldId || '').trim();
        return !!id && this.wallOfflineSavedIds.has(id);
    }

    isWallTrackOfflineSaving(tr: FsPhotoLink): boolean {
        const id = (tr?.fieldId || '').trim();
        return !!id && this.wallOfflineSavingIds.has(id);
    }

    isWallGroupOfflineSaving(group: TimelineGroup): boolean {
        const eventId = (group?.eventId || '').trim();
        return !!eventId && this.wallOfflineSavingEvents.has(eventId);
    }

    areWallTracksSavedOffline(group: TimelineGroup): boolean {
        const tracks = this.getGroupMongoTrackLinks(group).filter((tr) => (tr.fieldId || '').trim());
        return tracks.length > 0 && tracks.every((tr) => this.isWallTrackSavedOffline(tr));
    }

    wallTrackOfflineIcon(tr: FsPhotoLink): string {
        if (this.isWallTrackOfflineSaving(tr)) {
            return 'fa-spinner fa-spin';
        }
        return this.isWallTrackSavedOffline(tr) ? 'fa-check' : 'fa-cloud-download';
    }

    wallGroupOfflineIcon(group: TimelineGroup): string {
        if (this.isWallGroupOfflineSaving(group)) {
            return 'fa-spinner fa-spin';
        }
        return this.areWallTracksSavedOffline(group) ? 'fa-check' : 'fa-cloud-download';
    }

    onWallTrackSaveOfflineClick(tr: FsPhotoLink, group: TimelineGroup, ev?: Event): void {
        ev?.stopPropagation();
        const eventId = (group?.eventId || '').trim();
        void this.saveWallTrackOffline(tr, group).then((ok) => {
            if (this.destroyed) {
                return;
            }
            this.showWallOfflineNotice(
                eventId,
                this.translate.instant(ok ? 'PHOTO_TIMELINE.TRACK_SAVED_OFFLINE' : 'PHOTO_TIMELINE.TRACK_SAVE_OFFLINE_ERROR'),
                ok
            );
        });
    }

    onWallTracksSaveOfflineClick(group: TimelineGroup, ev?: Event): void {
        ev?.stopPropagation();
        const eventId = (group?.eventId || '').trim();
        if (!eventId || this.wallOfflineSavingEvents.has(eventId)) {
            return;
        }
        const tracks = this.getGroupMongoTrackLinks(group).filter((tr) => (tr.fieldId || '').trim());
        if (!tracks.length) {
            return;
        }
        this.wallOfflineSavingEvents.add(eventId);
        this.cdr.markForCheck();
        void (async () => {
            let failed = 0;
            for (const tr of tracks) {
                if (this.destroyed) {
                    return;
                }
                const ok = await this.saveWallTrackOffline(tr, group);
                if (!ok) {
                    failed++;
                }
            }
            this.wallOfflineSavingEvents.delete(eventId);
            if (this.destroyed) {
                return;
            }
            this.showWallOfflineNotice(
                eventId,
                this.translate.instant(failed ? 'PHOTO_TIMELINE.TRACK_SAVE_OFFLINE_ERROR' : 'PHOTO_TIMELINE.TRACK_SAVE_OFFLINE_DONE'),
                failed === 0
            );
        })();
    }

    private async saveWallTrackOffline(tr: FsPhotoLink, group: TimelineGroup): Promise<boolean> {
        const id = (tr?.fieldId || '').trim();
        if (!id) {
            return false;
        }
        if (this.wallOfflineSavingIds.has(id)) {
            return true;
        }
        this.wallOfflineSavingIds.add(id);
        this.cdr.markForCheck();
        try {
            const text = await firstValueFrom(this.fileService.getFileText(id));
            if (!text || !text.trim()) {
                return false;
            }
            const encoded = new TextEncoder().encode(text);
            const buffer = new ArrayBuffer(encoded.byteLength);
            new Uint8Array(buffer).set(encoded);
            const fileName = (tr.path || '').trim() || 'track.gpx';
            const title = (tr.description || '').trim() || fileName;
            const distanceKm = this.isManualTrackDistanceSet(tr)
                ? (tr.manualDistanceKm ?? null)
                : (this.getWallTrackStat(id)?.distanceKm ?? null);
            const elevationGainM = this.isManualTrackElevationSet(tr)
                ? (tr.manualElevationGainM ?? null)
                : (this.getWallTrackStat(id)?.elevationGainM ?? null);
            await this.offlineTraces.save({
                id: offlineTraceIdForWall(id),
                fileName,
                title,
                source: 'photo-wall',
                activityName: (group?.eventName || '').trim() || undefined,
                eventId: (group?.eventId || '').trim() || undefined,
                fieldId: id,
                data: buffer,
                distanceKm,
                elevationGainM
            });
            return true;
        } catch (err) {
            console.error('Wall track offline save failed', err);
            return false;
        } finally {
            this.wallOfflineSavingIds.delete(id);
            if (!this.destroyed) {
                this.cdr.markForCheck();
            }
        }
    }

    private showWallOfflineNotice(eventId: string, message: string, ok: boolean): void {
        if (this.wallOfflineNoticeTimer != null) {
            clearTimeout(this.wallOfflineNoticeTimer);
        }
        this.wallOfflineNotice = message;
        this.wallOfflineNoticeEventId = eventId;
        this.wallOfflineNoticeOk = ok;
        this.cdr.markForCheck();
        this.wallOfflineNoticeTimer = setTimeout(() => {
            this.wallOfflineNoticeTimer = null;
            this.wallOfflineNotice = '';
            this.wallOfflineNoticeEventId = '';
            if (!this.destroyed) {
                this.cdr.markForCheck();
            }
        }, 4000);
    }

    openFsSlideshow(fsLink: FsPhotoLink, group: TimelineGroup): void {
        if (!this.slideshowModalComponent) return;

        this.wallTraceActivity = group;
        const eventId = group.eventId;
        const eventName = group.eventName;
        const canAddToDb = this.isTimelineGroupOwner(group);

        this.fsSlideshowLoadingActive = true;
        this.currentFsSlideshowEventId = eventId;
        this.suspendWallVideoPlayback('slideshow');
        this.slideshowModalComponent.open([], eventName, false, 0, undefined, 0, eventId, canAddToDb);

        const listSub = this.fileService.listImagesFromDisk(fsLink.path).subscribe({
            next: (fileNames: string[]) => {
                if (!fileNames || fileNames.length === 0 || !this.fsSlideshowLoadingActive) return;

                const imageSources: SlideshowImageSource[] = fileNames.map(fileName => ({
                    fileId: undefined,
                    blobUrl: undefined,
                    fileName,
                    relativePath: fsLink.path,
                    compressFs: true
                }));

                if (this.slideshowModalComponent && this.fsSlideshowLoadingActive) {
                    this.slideshowModalComponent.addImages(imageSources);
                }
            },
            error: (err) => {
                console.error('Error listing FS images:', err);
            }
        });
        this.fsSlideshowSubs.push(listSub);
    }

    onSlideshowClosed(): void {
        this.fsSlideshowLoadingActive = false;
        this.currentFsSlideshowEventId = '';
        this.fsSlideshowSubs.forEach(s => { if (s && !s.closed) s.unsubscribe(); });
        this.fsSlideshowSubs = [];
        this.resumeWallVideoPlayback('slideshow');
        // Refresh timeline so newly added photo(s) appear immediately in the wall
        if (this.addedPhotoToDbDuringSlideshow) {
            this.addedPhotoToDbDuringSlideshow = false;
            this.loadTimeline();
        }
    }

    /** Opens the trace viewer at the photo location when user clicks "Open in trace" from the slideshow. */
    onSlideshowLocationInTrace(event: SlideshowLocationEvent): void {
        if (!event || !isValidGeoCoordinate(event.lat, event.lng)) return;
        const label = event.label?.trim()
            ? event.label
            : this.translate.instant('EVENTELEM.SEE_LOCATION');
        if (this.slideshowModalComponent) {
            this.slideshowModalComponent.setTraceViewerOpen(true);
        }
        if (this.traceViewerModalComponent) {
            this.markWallTraceViewerOpened();
            this.traceViewerModalComponent.openAtLocation(event.lat, event.lng, label, event.eventColor, false, false, {
                activityPhoto: slideshowPhotoMarker(event) ?? undefined
            });
        }
    }

    onTraceViewerClosed(): void {
        if (this.slideshowModalComponent) {
            this.slideshowModalComponent.setTraceViewerOpen(false);
        }
        this.markWallTraceViewerClosed();
    }

    startLocationMapLoadingEventId: string | null = null;

    isStartLocationMapLoading(group: TimelineGroup): boolean {
        return !!group?.eventId && this.startLocationMapLoadingEventId === group.eventId;
    }

    hasValidDepartureLocation(location?: string | null): boolean {
        return hasValidDepartureLocation(location);
    }

    openStartLocationOnMap(event: MouseEvent, group: TimelineGroup): void {
        event.stopPropagation();
        event.preventDefault();

        if (!this.traceViewerModalComponent || !group?.eventId) {
            return;
        }

        const locationText = group.startLocation?.trim();
        if (locationText && !this.hasValidDepartureLocation(locationText)) {
            return;
        }
        if (!locationText) {
            this.startLocationMapLoadingEventId = group.eventId;
            this.cdr.markForCheck();
            const sub = this.evenementsService.getEvenement(group.eventId).pipe(take(1)).subscribe({
                next: (ev) => {
                    if (this.destroyed) return;
                    const loc = ev?.startLocation?.trim();
                    if (loc && this.hasValidDepartureLocation(loc)) {
                        this.patchVisibleGroupStartLocation(group.eventId, loc);
                        this.openStartLocationOnMapWithText(event, { ...group, startLocation: loc }, loc);
                    } else {
                        alert(this.translate.instant('ADDRESS_GEOCODE.NO_RESULTS'));
                    }
                },
                error: () => {
                    if (this.destroyed) return;
                    alert(this.translate.instant('ADDRESS_GEOCODE.ERROR'));
                },
                complete: () => {
                    if (this.destroyed) return;
                    this.startLocationMapLoadingEventId = null;
                    this.cdr.markForCheck();
                }
            });
            this.subscriptions.push(sub);
            return;
        }

        this.openStartLocationOnMapWithText(event, group, locationText);
    }

    private openStartLocationOnMapWithText(event: MouseEvent, group: TimelineGroup, locationText: string): void {
        if (!this.traceViewerModalComponent) {
            return;
        }

        const parsed = this.tryParseCoordinatesFromText(locationText);
        if (parsed) {
            this.openTraceViewerAtStartLocation(parsed.lat, parsed.lng, locationText, group);
            return;
        }

        this.startLocationMapLoadingEventId = group.eventId || null;
        this.cdr.markForCheck();
        const sub = this.apiService.geocodeSearch(locationText).pipe(take(1)).subscribe({
            next: (data: any[]) => {
                if (this.destroyed) return;
                const results = (data || [])
                    .map((item: any) => ({
                        lat: typeof item.lat === 'number' ? item.lat : parseFloat(item.lat),
                        lng: typeof item.lon === 'number' ? item.lon : parseFloat(item.lon),
                        displayName: item.displayName || item.display_name || locationText
                    }))
                    .filter((item) => isValidGeoCoordinate(item.lat, item.lng));

                if (results.length === 0) {
                    alert(this.translate.instant('ADDRESS_GEOCODE.NO_RESULTS'));
                    return;
                }

                const first = results[0];
                this.openTraceViewerAtStartLocation(first.lat, first.lng, first.displayName || locationText, group);
            },
            error: () => {
                if (this.destroyed) return;
                alert(this.translate.instant('ADDRESS_GEOCODE.ERROR'));
            },
            complete: () => {
                if (this.destroyed) return;
                this.startLocationMapLoadingEventId = null;
                this.cdr.markForCheck();
            }
        });
        this.subscriptions.push(sub);
    }

    private tryParseCoordinatesFromText(text: string): { lat: number; lng: number } | null {
        const match = text.trim().match(/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/);
        if (!match) {
            return null;
        }
        const lat = parseFloat(match[1]);
        const lng = parseFloat(match[2]);
        return isValidGeoCoordinate(lat, lng) ? { lat, lng } : null;
    }

    /** Photo principale du mur (fichier miniature, sinon première photo) au lieu de départ. */
    private wallActivityPhoto(
        group: TimelineGroup | null | undefined,
        coords?: { lat: number; lng: number } | null
    ): ActivityPhotoMarker | null {
        if (!group) {
            return null;
        }
        const photos = group.photos || [];
        const thumb = photos.find((photo) => (photo.fileName || '').toLowerCase().includes('thumbnail')) || photos[0];
        const fileId = thumb?.fileId?.trim();
        const locationText = group.startLocation?.trim() || '';
        if (!fileId || (!coords && !locationText)) {
            return null;
        }
        return {
            lat: coords?.lat,
            lng: coords?.lng,
            locationText: locationText || undefined,
            fileId,
            fileName: thumb?.fileName,
            label: group.eventName
        };
    }

    private openTraceViewerAtStartLocation(lat: number, lng: number, locationLabel: string, group: TimelineGroup): void {
        if (!this.traceViewerModalComponent || !isValidGeoCoordinate(lat, lng)) {
            return;
        }

        const labelParts: string[] = [];
        if (group?.eventName) {
            labelParts.push(group.eventName);
        }
        if (locationLabel) {
            labelParts.push(locationLabel);
        }
        const label = labelParts.length > 0
            ? labelParts.join(' • ')
            : this.translate.instant('EVENTELEM.SEE_LOCATION');

        let finalEventColor: { r: number; g: number; b: number } | undefined;
        const eventColor = group?.eventId ? this.eventColorService.getEventColor(group.eventId) : null;
        if (eventColor) {
            finalEventColor = eventColor;
        } else if (group?.eventName) {
            const nameColor = this.eventColorService.getEventColor(group.eventName);
            if (nameColor) {
                finalEventColor = nameColor;
            }
        }

        this.wallTraceActivity = group;
        this.markWallTraceViewerOpened();
        this.traceViewerModalComponent.openAtLocation(lat, lng, label, finalEventColor, false, false, {
            activityPhoto: this.wallActivityPhoto(group, { lat, lng })
        });
    }

    /** Photo retouchée enregistrée : le mur se recharge à la fermeture du diaporama. */
    onPhotoSaved(): void {
        this.addedPhotoToDbDuringSlideshow = true;
    }

    onAddToDb(event: SlideshowAddToDbEvent): void {
        this.askForImageCompression([event.blob]).then(shouldCompress => {
            if (shouldCompress === null) return;
            // Switch ON (compress) → shouldCompress=true → allowOriginal=false → backend compresses
            this.uploadImageToEvent(event.blob, event.fileName, event.eventId, !shouldCompress);
        });
    }

    /** Mur : même `accept` que le détail événement — tout visiteur qui voit le mur a déjà accès côté API. */
    onWallGroupFilesSelected(event: Event, group: TimelineGroup): void {
        const input = event.target as HTMLInputElement;
        const files = input?.files;
        if (!files?.length || !group?.eventId || !this.userId) {
            if (input) input.value = '';
            return;
        }
        const list = Array.from(files);
        void this.runWallGroupFilesUpload(group, list).finally(() => {
            if (input) input.value = '';
        });
    }

    private async runWallGroupFilesUpload(group: TimelineGroup, initialFiles: File[]): Promise<void> {
        const user = this.membersService.getUser();
        if (!user?.id || !group.eventId || initialFiles.length === 0) {
            return;
        }

        let workingFiles = [...initialFiles];
        /* Ne pas mettre isUploading avant les modales : l’overlay global recouvre la compression image / qualité vidéo. */
        this.wallUploadLogs = [];
        this.wallUploadLastError = null;
        this.wallUploadLastErrorDetail = '';

        let logsModal: NgbModalRef | null = null;
        if (this.wallUploadLogsModal) {
            logsModal = this.modalService.open(this.wallUploadLogsModal, {
                centered: true,
                backdrop: 'static',
                keyboard: false,
                size: 'xl',
                windowClass: 'upload-logs-modal'
            });
            this.wallUploadLogsModalRef = logsModal;
            logsModal.result.finally(() => {
                this.wallUploadLogsModalRef = null;
            }).catch(() => {});
        }

        const sessionId = this.generateWallUploadSessionId();
        this.addWallUploadLog(`📤 Starting upload of ${workingFiles.length} file(s)...`);

        const imageFiles = workingFiles.filter(f => this.isWallImageFileByMimeType(f));
        if (imageFiles.length > 0) {
            this.compressImages = true;
            const shouldCompress = await this.askForImageCompression(imageFiles);
            if (shouldCompress === null) {
                this.finishWallUploadCancelled(logsModal);
                return;
            }
            this.compressImages = shouldCompress;
        }

        if (imageFiles.length > 0 && workingFiles.length === 1) {
            const imageFile = imageFiles[0];
            const useAsThumbnail = confirm(
                this.translate.instant('EVENTELEM.USE_AS_THUMBNAIL', { fileName: imageFile.name })
            );
            if (useAsThumbnail) {
                const modified = new File(
                    [imageFile],
                    this.addThumbnailToWallFileName(imageFile.name),
                    { type: imageFile.type }
                );
                workingFiles = [modified];
            }
        }

        let processedFiles: File[] = [];
        const videoFiles = workingFiles.filter(f => this.videoUploadProcessingService.isVideoFile(f.name));
        try {
            if (videoFiles.length > 0 && this.videoCompressionService.isSupported()) {
                const qualityPromise = this.askWallCompressionQuality(videoFiles.length);
                const quality = await this.videoUploadProcessingService.withQualityTimeout(
                    qualityPromise,
                    this.qualityModalRef,
                    () => this.addWallUploadLog('⚠️ Compression quality selection timed out, uploading original files')
                );
                this.isUploading = true;
                this.wallBulkFileUploadActive = true;
                this.cdr.markForCheck();
                const result = await this.videoUploadProcessingService.processVideoFiles(
                    workingFiles,
                    quality,
                    (message: string) => this.addWallUploadLog(message)
                );
                processedFiles = result.files;
                result.errors.forEach(err => this.addWallUploadErrorLog(`❌ ${err}`));
            } else {
                processedFiles = [...workingFiles];
                if (videoFiles.length > 0 && !this.videoCompressionService.isSupported()) {
                    this.addWallUploadLog('⚠️ Video compression not supported in this browser, uploading original files');
                }
            }
        } catch (e: any) {
            console.error('Wall video compression flow:', e);
            this.addWallUploadLog(`⚠️ Error in compression process: ${e?.message || 'Unknown error'}. Uploading original files.`);
            processedFiles = [...workingFiles];
        }

        if (processedFiles.length === 0) {
            this.addWallUploadErrorLog('❌ No files to upload.');
            this.isUploading = false;
            this.wallBulkFileUploadActive = false;
            this.stopWallUploadLogPolling();
            this.cdr.markForCheck();
            return;
        }

        this.isUploading = true;
        this.wallBulkFileUploadActive = true;
        this.cdr.markForCheck();

        const formData = new FormData();
        processedFiles.forEach(file => formData.append('file', file, file.name));
        formData.append('sessionId', sessionId);
        if (imageFiles.length > 0) {
            formData.append('allowOriginal', (!this.compressImages).toString());
        }

        const uploadUrl = `${environment.API_URL4FILE}/${user.id}/${group.eventId}`;

        this.stopWallUploadLogPolling();
        let lastLogCount = 0;
        let consecutiveErrors = 0;
        this.wallUploadPollIntervalId = setInterval(() => {
            if (consecutiveErrors >= 5) {
                this.stopWallUploadLogPolling();
                return;
            }
            this.wallUploadLogsPollSub?.unsubscribe();
            this.wallUploadLogsPollSub = this.fileService.getUploadLogs(sessionId).pipe(take(1)).subscribe({
                next: (serverLogs: string[]) => {
                    consecutiveErrors = 0;
                    this.ngZone.run(() => {
                        if (serverLogs.length > lastLogCount) {
                            for (let i = lastLogCount; i < serverLogs.length; i++) {
                                this.addWallUploadLog(serverLogs[i]);
                            }
                            lastLogCount = serverLogs.length;
                        }
                    });
                },
                error: () => {
                    consecutiveErrors++;
                }
            });
        }, 1500);

        const uploadSub = this.fileService.postFileToUrl(formData, user, uploadUrl, sessionId).subscribe({
            next: () => {
                setTimeout(() => {
                    if (this.destroyed) return;
                    this.stopWallUploadLogPolling();
                    const fileCount = processedFiles.length;
                    this.addWallUploadSuccessLog(`✅ Upload successful! ${fileCount} file(s) processed`);
                    this.refreshTimelineGroup(group);
                    this.isUploading = false;
                    this.wallBulkFileUploadActive = false;
                    this.cdr.markForCheck();
                }, 500);
            },
            error: (err: any) => {
                this.stopWallUploadLogPolling();
                const uploadError = err?.headers?.get('X-Upload-Error');
                let errorMessage = this.translate.instant('EVENTELEM.ERROR_UPLOADING');
                if (err?.status === 0) {
                    errorMessage = this.translate.instant('EVENTELEM.ERROR_CONNECTING');
                } else if (err?.status === 401) {
                    errorMessage = this.translate.instant('EVENTELEM.ERROR_AUTHENTICATION');
                } else if (err?.status === 403) {
                    errorMessage = this.translate.instant('EVENTELEM.ERROR_ACCESS_DENIED');
                } else if (err?.status === 413) {
                    errorMessage = this.translate.instant('EVENTELEM.ERROR_FILE_TOO_LARGE');
                } else if (err?.status === 507) {
                    errorMessage = uploadError || this.translate.instant('EVENTELEM.ERROR_UPLOADING');
                } else if (err?.status >= 500) {
                    errorMessage = this.translate.instant('EVENTELEM.ERROR_SERVER');
                } else if (err?.error?.message) {
                    errorMessage = err.error.message;
                }
                if (uploadError && !String(errorMessage).includes(uploadError)) {
                    errorMessage += ` (${uploadError})`;
                }
                this.addWallUploadErrorLog(`❌ Upload error: ${errorMessage}`);
                this.wallUploadLastError = errorMessage;
                this.wallUploadLastErrorDetail = `HTTP ${err?.status || '?'} ${err?.statusText || ''}`;
                this.isUploading = false;
                this.wallBulkFileUploadActive = false;
                this.ngZone.run(() => this.cdr.detectChanges());
            }
        });
        this.subscriptions.push(uploadSub);
    }

    private finishWallUploadCancelled(logsModal: NgbModalRef | null): void {
        this.stopWallUploadLogPolling();
        this.isUploading = false;
        this.wallBulkFileUploadActive = false;
        if (logsModal) {
            try { logsModal.close(); } catch (_) {}
        }
        this.wallUploadLogsModalRef = null;
        this.cdr.markForCheck();
    }

    closeWallUploadLogsModal(): void {
        if (this.wallUploadLogsModalRef) {
            try { this.wallUploadLogsModalRef.close(); } catch (_) {}
            this.wallUploadLogsModalRef = null;
        }
    }

    clearWallUploadLastError(): void {
        this.wallUploadLastError = null;
        this.wallUploadLastErrorDetail = '';
    }

    private generateWallUploadSessionId(): string {
        return 'upload-' + Date.now() + '-' + Math.random().toString(36).substring(7);
    }

    private stopWallUploadLogPolling(): void {
        if (this.wallUploadPollIntervalId != null) {
            clearInterval(this.wallUploadPollIntervalId);
            this.wallUploadPollIntervalId = null;
        }
        if (this.wallUploadLogsPollSub) {
            this.wallUploadLogsPollSub.unsubscribe();
            this.wallUploadLogsPollSub = null;
        }
    }

    private addWallUploadLog(message: string): void {
        this.ngZone.run(() => {
            this.wallUploadLogs.unshift(`[${new Date().toLocaleTimeString()}] ${message}`);
            this.cdr.detectChanges();
            requestAnimationFrame(() => {
                const el = this.wallUploadLogContent?.nativeElement;
                if (el) el.scrollTop = 0;
            });
        });
    }

    private addWallUploadSuccessLog(message: string): void {
        this.wallUploadLogs.unshift(`SUCCESS: [${new Date().toLocaleTimeString()}] ${message}`);
        this.cdr.detectChanges();
        requestAnimationFrame(() => {
            const el = this.wallUploadLogContent?.nativeElement;
            if (el) el.scrollTop = 0;
        });
    }

    private addWallUploadErrorLog(message: string): void {
        this.ngZone.run(() => {
            this.wallUploadLogs.unshift(`ERROR: [${new Date().toLocaleTimeString()}] ${message}`);
            this.cdr.detectChanges();
            requestAnimationFrame(() => {
                const el = this.wallUploadLogContent?.nativeElement;
                if (el) el.scrollTop = 0;
            });
        });
    }

    private isWallImageFileByMimeType(file: File): boolean {
        const imageTypes = ['image/jpeg', 'image/jpg', 'image/png', 'image/gif', 'image/bmp', 'image/webp', 'image/svg+xml'];
        return imageTypes.includes((file.type || '').toLowerCase());
    }

    private addThumbnailToWallFileName(originalName: string): string {
        const lastDotIndex = originalName.lastIndexOf('.');
        if (lastDotIndex === -1) {
            return originalName + '_thumbnail';
        }
        const nameWithoutExtension = originalName.substring(0, lastDotIndex);
        const extension = originalName.substring(lastDotIndex);
        const middleIndex = Math.floor(nameWithoutExtension.length / 2);
        return nameWithoutExtension.substring(0, middleIndex) +
            'thumbnail' +
            nameWithoutExtension.substring(middleIndex) +
            extension;
    }

    private askWallCompressionQuality(videoCount: number): Promise<'low' | 'medium' | 'high' | 'very-high' | 'original' | null> {
        return new Promise(resolve => {
            this.selectedCompressionQuality = 'very-high';
            this.videoCountForModal = videoCount;
            if (this.wallQualitySelectionModal) {
                this.qualityModalRef = this.modalService.open(this.wallQualitySelectionModal, {
                    centered: true,
                    backdrop: 'static',
                    keyboard: false,
                    size: 'md',
                    windowClass: 'compression-quality-modal'
                });
                this.qualityModalRef.result.then(
                    (result: 'low' | 'medium' | 'high' | 'very-high' | 'original') => {
                        this.qualityModalRef = null;
                        resolve(result);
                    },
                    () => {
                        this.qualityModalRef = null;
                        resolve(null);
                    }
                );
            } else {
                resolve('very-high');
            }
        });
    }

    confirmWallQualitySelection(): void {
        if (this.qualityModalRef) {
            this.qualityModalRef.close(this.selectedCompressionQuality);
        }
    }

    cancelWallQualitySelection(): void {
        if (this.qualityModalRef) {
            this.qualityModalRef.dismiss();
        }
    }

    /**
     * Modal de compression : adaptation automatique selon les tailles vs
     * `app.imagemaxsizekb`. Voir doc dans `element-evenement.component.ts`.
     */
    private async askForImageCompression(filesOrCount: ReadonlyArray<File | Blob> | number): Promise<boolean | null> {
        const thresholdKb = await this.uploadConfigService.resolveImageMaxSizeKb();
        this.compressImages = true;
        this.imageMaxSizeKbForModal = thresholdKb;
        const thresholdBytes = thresholdKb * 1024;

        let imageCount: number;
        let sizes: number[] = [];
        if (typeof filesOrCount === 'number') {
            imageCount = Math.max(1, filesOrCount);
        } else {
            imageCount = filesOrCount.length;
            sizes = filesOrCount.map(f => (f as { size?: number }).size ?? 0);
        }
        this.imageCountForModal = imageCount;

        const knowSizes = sizes.length === imageCount && imageCount > 0;
        const underCount = knowSizes ? sizes.filter(s => s > 0 && s <= thresholdBytes).length : 0;
        const allUnder = knowSizes && underCount === imageCount;

        if (allUnder) {
            this.imageCompressionMode = 'allUnder';
            this.imagesUnderThresholdForPartialNote = 0;
            this.imageSingleSizeKbForModal = imageCount === 1
                ? Math.max(1, Math.round(sizes[0] / 1024))
                : 0;
        } else {
            this.imageCompressionMode = 'normal';
            this.imagesUnderThresholdForPartialNote = (knowSizes && underCount > 0 && underCount < imageCount)
                ? underCount
                : 0;
            this.imageSingleSizeKbForModal = 0;
        }

        return await new Promise<boolean | null>((resolve) => {
            if (this.imageCompressionModal) {
                this.imageCompressionModalRef = this.modalService.open(this.imageCompressionModal, {
                    centered: true,
                    backdrop: 'static',
                    keyboard: false,
                    size: 'md',
                    windowClass: 'compression-quality-modal'
                });

                this.imageCompressionModalRef.result.then(
                    (result: boolean) => {
                        this.imageCompressionModalRef = null;
                        resolve(result);
                    },
                    () => {
                        this.imageCompressionModalRef = null;
                        resolve(null);
                    }
                );
            } else {
                if (allUnder) {
                    resolve(false);
                    return;
                }
                const choice = confirm(
                    this.translate.instant('EVENTELEM.IMAGE_COMPRESSION_MESSAGE', { count: imageCount })
                );
                resolve(choice);
            }
        });
    }

    confirmImageCompression(): void {
        if (this.imageCompressionModalRef) {
            this.imageCompressionModalRef.close(this.compressImages);
        }
    }

    /**
     * Bouton « OK » du modal info-only : ferme avec « ne pas compresser »
     * (équivaut à `allowOriginal=true` côté backend).
     */
    confirmImageCompressionInfoOnly(): void {
        if (this.imageCompressionModalRef) {
            this.imageCompressionModalRef.close(false);
        }
    }

    cancelImageCompression(): void {
        if (this.imageCompressionModalRef) {
            this.imageCompressionModalRef.dismiss();
        }
    }

    private uploadImageToEvent(blob: Blob, fileName: string, eventId: string, allowOriginal: boolean): void {
        this.isUploading = true;
        this.uploadMessage = '';
        this.uploadSuccess = false;

        const file = new File([blob], fileName, { type: blob.type || 'image/jpeg' });
        const formData = new FormData();
        formData.append('file', file, file.name);
        // allowOriginal=false when switch ON → backend compresses image before storing in MongoDB
        formData.append('allowOriginal', allowOriginal.toString());

        const user = this.membersService.getUser();
        const uploadUrl = `${environment.API_URL4FILE}/${user.id}/${eventId}`;

        const sub = this.fileService.postFileToUrl(formData, user, uploadUrl).subscribe({
            next: () => {
                this.addedPhotoToDbDuringSlideshow = true;
                const message = this.translate.instant('PHOTO_TIMELINE.UPLOAD_SUCCESS', { fileName });
                setTimeout(() => {
                    if (this.destroyed) return;
                    this.isUploading = false;
                    this.uploadSuccess = true;
                    this.uploadMessage = message;
                    this.cdr.markForCheck();
                    setTimeout(() => {
                        if (this.destroyed) return;
                        this.uploadMessage = '';
                        this.uploadSuccess = false;
                        this.cdr.markForCheck();
                    }, 4000);
                }, 0);
            },
            error: (err) => {
                console.error('Error uploading image to DB:', err);
                const uploadError = err?.headers?.get('X-Upload-Error');
                let detail = '';
                if (err?.status === 0) {
                    detail = ' (server connection lost — may be out of memory or disk full)';
                } else if (err?.status === 507) {
                    detail = uploadError ? ` (${uploadError})` : ' (storage full)';
                } else if (uploadError) {
                    detail = ` (${uploadError})`;
                }
                const message = this.translate.instant('PHOTO_TIMELINE.UPLOAD_ERROR') + detail;
                setTimeout(() => {
                    if (this.destroyed) return;
                    this.isUploading = false;
                    this.uploadMessage = message;
                    this.cdr.markForCheck();
                    setTimeout(() => {
                        if (this.destroyed) return;
                        this.uploadMessage = '';
                        this.cdr.markForCheck();
                    }, 8000);
                }, 0);
            }
        });
        this.subscriptions.push(sub);
    }

    formatEventDate(dateStr: string): string {
        if (!dateStr) return '';
        const date = new Date(dateStr);
        return date.toLocaleDateString(this.translate.currentLang || 'fr', {
            year: 'numeric',
            month: 'long',
            day: 'numeric'
        });
    }

    /** Dates début/fin pour aperçu + message WhatsApp / e-mail. */
    formatWallShareDates(group: TimelineGroup | null | undefined): string {
        if (!group) {
            return '';
        }
        const begin = this.formatEventDate(group.eventDate);
        const end = this.formatEventDate(group.eventEndDate || '');
        if (begin && end) {
            return `📅 ${this.translate.instant('COMMUN.FROM')} ${begin} ${this.translate.instant('COMMUN.TO')} ${end}`;
        }
        if (begin) {
            return `📅 ${begin}`;
        }
        if (end) {
            return `📅 ${end}`;
        }
        return '';
    }

    /** Remplit début/fin depuis l’activité (le mur n’a parfois que la date de début). */
    private hydrateWallShareDatesFromEvent(group: TimelineGroup): void {
        const eventId = (group.eventId || '').trim();
        if (!eventId) {
            return;
        }
        const sub = this.evenementsService.getEvenement(eventId).pipe(
            take(1),
            catchError(() => of(null))
        ).subscribe(ev => {
            if (!ev || this.shareWallContextGroup?.eventId !== eventId) {
                return;
            }
            const begin = ev.beginEventDate
                ? (ev.beginEventDate instanceof Date
                    ? ev.beginEventDate.toISOString()
                    : String(ev.beginEventDate))
                : '';
            const end = ev.endEventDate
                ? (ev.endEventDate instanceof Date
                    ? ev.endEventDate.toISOString()
                    : String(ev.endEventDate))
                : '';
            const thumbId = (ev.thumbnail?.fieldId || '').trim();
            if (thumbId && !this.wallShareImageFieldId) {
                this.wallShareImageFieldId = thumbId;
            }
            if (!this.wallShareImageFieldId && ev.fileUploadeds?.length) {
                const firstImg = ev.fileUploadeds.find(f => {
                    const t = (f.fileType || f.fileName || '').toLowerCase();
                    return t.includes('image') || /\.(jpe?g|png|gif|webp)$/i.test(f.fileName || '');
                });
                const fid = (firstImg?.fieldId || '').trim();
                if (fid) {
                    this.wallShareImageFieldId = fid;
                }
            }
            this.shareWallContextGroup = {
                ...this.shareWallContextGroup!,
                eventDate: begin || this.shareWallContextGroup!.eventDate,
                eventEndDate: end || this.shareWallContextGroup!.eventEndDate
            };
            this.cdr.markForCheck();
        });
        this.subscriptions.push(sub);
    }

    formatDaysUntilLcd = formatDaysUntilLcd;
    getDaysUntilLcdDigits = getDaysUntilLcdDigits;

    getDaysUntilWallEventStart(group: TimelineGroup): number | null {
        return getDaysUntilEventStart(group?.eventDate);
    }

    getYearFromDate(dateStr: string): number {
        if (!dateStr) return 0;
        return new Date(dateStr).getFullYear();
    }

    /** Icône FA 4.7 pour le type d’activité (même logique que la carte `element-evenement`). */
    getEventTypeIcon(type: string | undefined | null): string {
        return getEventTypeFaIconSuffix(type);
    }

    /** Current rating (0–10) computed from the event's likes/dislikes. */
    getGroupCurrentRate(group: TimelineGroup): number {
        const plus = group.ratingPlus ?? 0;
        const minus = group.ratingMinus ?? 0;
        const total = plus + minus;
        if (!total) {
            return 0;
        }
        return (plus / total) * 10;
    }

    getGroupRatingTotal(group: TimelineGroup): number {
        return (group.ratingPlus ?? 0) + (group.ratingMinus ?? 0);
    }

    onTimelineRatePlus(group: TimelineGroup, ev: Event): void {
        ev.stopPropagation();
        this.rateTimelineEvent(group, true);
    }

    onTimelineRateMinus(group: TimelineGroup, ev: Event): void {
        ev.stopPropagation();
        this.rateTimelineEvent(group, false);
    }

    private rateTimelineEvent(group: TimelineGroup, isPlus: boolean): void {
        const eventId = group?.eventId;
        if (!eventId) {
            return;
        }
        const sub = this.evenementsService.getEvenement(eventId).pipe(
            take(1),
            switchMap(e => {
                if (!e) {
                    return of(null);
                }
                if (isPlus) {
                    e.ratingPlus = (e.ratingPlus || 0) + 1;
                } else {
                    e.ratingMinus = (e.ratingMinus || 0) + 1;
                }
                return this.evenementsService.putEvenement(e).pipe(
                    map(() => e)
                );
            })
        ).subscribe({
            next: updated => {
                if (!updated) {
                    return;
                }
                group.ratingPlus = updated.ratingPlus ?? 0;
                group.ratingMinus = updated.ratingMinus ?? 0;
                this.cdr.markForCheck();
            },
            error: err => {
                console.error('Error updating event rating from photo timeline:', err);
            }
        });
        this.subscriptions.push(sub);
    }

    trackByIndex(index: number): number {
        return index;
    }

    /** Format owner as "FirstName LastName (userName)" or "(userName)" if no names. */
    getOwnerDisplay(group: TimelineGroup): string {
        if (!group?.ownerUserName) return '';
        const first = (group.ownerFirstName || '').trim();
        const last = (group.ownerLastName || '').trim();
        const names = [first, last].filter(Boolean).join(' ');
        return names ? `${names} (${group.ownerUserName})` : group.ownerUserName;
    }

    /** Shared link (WhatsApp, email): photo wall filtered to the activity, not the event detail page. */
    getWallShareEventUrl(): string {
        const g = this.shareWallContextGroup;
        if (!g?.eventId) return '';
        return this.buildPhotoWallDeepLink(g.eventId, { publicLink: true });
    }

    /** URL sans hash (#) pour que WhatsApp / e-mail aient un lien cliquable (photos-link.html). */
    private buildPhotoWallDeepLink(eventId: string, opts?: { publicLink?: boolean }): string {
        return buildPhotosShareLink(eventId, opts);
    }

    getWallShareMainImageUrl(): SafeUrl {
        const g = this.shareWallContextGroup;
        if (!g?.photos?.length) {
            return this.sanitizer.bypassSecurityTrustUrl('assets/images/images.jpg');
        }
        const first = g.photos[0];
        const thumb = this.getThumbnailUrl(first);
        if (thumb) {
            return this.sanitizer.bypassSecurityTrustUrl(thumb);
        }
        return this.sanitizer.bypassSecurityTrustUrl('assets/images/images.jpg');
    }

    private wallShareFirstImageFieldId(): string | null {
        const g = this.shareWallContextGroup;
        const fromPhotos = (g?.photos?.[0]?.fileId || '').trim();
        if (fromPhotos) {
            return fromPhotos;
        }
        const cached = (this.wallShareImageFieldId || '').trim();
        return cached || null;
    }

    wallShareOnWhatsApp(group: TimelineGroup): void {
        if (!group.eventId) return;
        this.shareWallContextGroup = {
            ...group,
            photos: group.photos ? [...group.photos] : [],
            videos: group.videos ? [...group.videos] : group.videos
        };
        this.wallShareImageFieldId = (group.photos?.[0]?.fileId || '').trim() || null;
        this.wallWhatsappShareMessage = this.translate.instant('EVENTELEM.DEFAULT_SHARE_MESSAGE');
        this.wallWhatsappShareFeedback = '';
        this.hydrateWallShareDatesFromEvent(this.shareWallContextGroup);
        if (this.wallWhatsappShareModal) {
            this.wallWhatsappShareModalRef = this.modalService.open(this.wallWhatsappShareModal, {
                size: 'lg',
                centered: true,
                windowClass: 'whatsapp-share-modal',
                modalDialogClass: 'whatsapp-share-modal-dialog'
            });
        }
        this.cdr.markForCheck();
    }

    wallCancelWhatsAppShare(): void {
        this.wallWhatsappShareMessage = '';
        this.wallShareImageFieldId = null;
        this.wallWhatsappShareFeedback = '';
        if (this.wallWhatsappShareModalRef) {
            this.wallWhatsappShareModalRef.close();
            this.wallWhatsappShareModalRef = null;
        }
    }

    async wallConfirmWhatsAppShare(): Promise<void> {
        const g = this.shareWallContextGroup;
        if (!g?.eventId) return;

        this.wallWhatsappShareFeedback = '';
        const eventUrl = this.getWallShareEventUrl();
        const shareHeading = this.translate.instant('EVENTELEM.SHARE_ACTIVITY_TITLE');
        const activityName = (g.eventName || '').trim() || this.translate.instant('EVENTELEM.EVENT_TITLE');
        const datesLine = this.formatWallShareDates(g);
        let message = `*${shareHeading}*\n*${activityName}*\n`;
        if (datesLine) {
            message += `${datesLine}\n`;
        }
        message += '\n';
        if (this.wallWhatsappShareMessage?.trim()) {
            message += `${this.wallWhatsappShareMessage.trim()}\n\n`;
        }
        if (eventUrl) {
            message += eventUrl;
        }

        const imageFieldId = this.wallShareFirstImageFieldId();
        const title = g.eventName || 'Activité';

        let imageBlob: Blob | null = null;
        if (imageFieldId) {
            imageBlob = await new Promise<Blob | null>((resolve) => {
                const sub = this.fileService.getFile(imageFieldId).subscribe({
                    next: (res: ArrayBuffer | Blob) => {
                        let mimeType = 'image/jpeg';
                        if (res instanceof Blob && res.type) {
                            mimeType = res.type;
                        }
                        resolve(new Blob([res], { type: mimeType }));
                    },
                    error: () => resolve(null)
                });
                this.subscriptions.push(sub);
                setTimeout(() => {
                    if (!sub.closed) {
                        sub.unsubscribe();
                        resolve(null);
                    }
                }, 12000);
            });
        }

        if (!imageBlob || imageBlob.size <= 0) {
            window.open(
                preferNativeFileShare()
                    ? `https://api.whatsapp.com/send?text=${encodeURIComponent(message)}`
                    : `https://wa.me/?text=${encodeURIComponent(message)}`,
                '_blank',
                'noopener,noreferrer'
            );
            this.wallCancelWhatsAppShare();
            return;
        }

        const outcome = await shareActivityImageOnWhatsApp({
            imageBlob,
            title,
            message
        });

        if (outcome === 'cancel') {
            return;
        }
        if (outcome === 'shared') {
            const hint = whatsappShareOutcomeHintKey(outcome);
            if (hint) {
                this.wallWhatsappShareFeedback = this.translate.instant(hint);
                this.cdr.markForCheck();
                // Close shortly so the user can finish in WhatsApp; caption is already in clipboard.
                setTimeout(() => this.wallCancelWhatsAppShare(), 2500);
            } else {
                this.wallCancelWhatsAppShare();
            }
            return;
        }

        const hintKey = whatsappShareOutcomeHintKey(outcome);
        this.wallWhatsappShareFeedback = hintKey
            ? this.translate.instant(hintKey)
            : '';
        this.cdr.markForCheck();
    }

    /** Texte d’aide de la modale : smartphone vs PC. */
    wallWhatsappShareInfoKey(): string {
        return whatsappShareInfoI18nKey();
    }

    getWallShareByEmailMailLangOption(): { code: string; labelKey: string; flagCode: string } | undefined {
        return this.wallShareByEmailMailLangOptions.find(o => o.code === this.wallShareByEmailMailLang)
            ?? this.wallShareByEmailMailLangOptions[0];
    }

    get wallShareByEmailRecipientCount(): number {
        return (this.wallShareByEmailPatToolSelected || []).length;
    }

    wallTrackByShareByEmailMemberId(_index: number, m: Member): string {
        return m.id ?? m.addressEmail ?? '';
    }

    private otherFriendMemberForWallShare(friend: Friend, myId: string, myNameLower: string): Member | null {
        const u1 = friend.user1;
        const u2 = friend.user2;
        if (myId) {
            if (u1?.id === myId) return u2 || null;
            if (u2?.id === myId) return u1 || null;
        }
        if (myNameLower) {
            if (u1?.userName && u1.userName.trim().toLowerCase() === myNameLower) return u2 || null;
            if (u2?.userName && u2.userName.trim().toLowerCase() === myNameLower) return u1 || null;
        }
        return u2 || u1 || null;
    }

    wallOpenShareByEmailModal(group: TimelineGroup): void {
        if (!group.eventId) return;
        this.shareWallContextGroup = group;
        this.wallShareByEmailExternalEmails = '';
        this.wallShareByEmailMessage = '';
        this.wallShareByEmailError = null;
        this.wallShareByEmailSuccess = null;
        this.wallShareEmailEventAccessUsers = [];
        this.wallShareByEmailPatToolSelected = [];
        this.wallSyncShareByEmailSelectedSet();
        this.wallShareByEmailLoading = true;
        const appLang = this.translate.currentLang || this.translate.defaultLang || 'fr';
        const supported = this.wallShareByEmailMailLangOptions.map(o => o.code);
        this.wallShareByEmailMailLang = supported.includes(appLang) ? appLang : 'fr';

        if (this.wallShareByEmailModal) {
            this.wallShareByEmailModalRef = this.modalService.open(this.wallShareByEmailModal, {
                size: 'lg',
                centered: true,
                windowClass: 'share-by-email-modal'
            });
        }

        const user = this.membersService.getUser();
        const myId = (user?.id || this.userId || '').trim();
        const myName = (user?.userName || '').trim().toLowerCase();

        const sub = forkJoin({
            access: this.evenementsService.getEventAccessUsers(group.eventId).pipe(catchError(() => of([] as any[]))),
            friends: this.friendsService.getFriends().pipe(catchError(() => of([] as Friend[])))
        }).subscribe({
            next: ({ access, friends }) => {
                this.wallShareEmailEventAccessUsers = this.wallMapAccessUsersToMembers(access);
                const byId = new Map<string, Member>();
                for (const f of friends || []) {
                    const other = this.otherFriendMemberForWallShare(f, myId, myName);
                    if (!other?.id || !other.addressEmail) {
                        continue;
                    }
                    if (other.visible === false) {
                        continue;
                    }
                    byId.set(other.id, other);
                }
                this.wallShareByEmailAllMembers = Array.from(byId.values()).sort((a, b) => {
                    const cmpFirst = (a.firstName || '').toLowerCase().localeCompare((b.firstName || '').toLowerCase());
                    if (cmpFirst !== 0) return cmpFirst;
                    return (a.lastName || '').toLowerCase().localeCompare((b.lastName || '').toLowerCase());
                });
                const friendEmails = new Set(
                    this.wallShareByEmailAllMembers
                        .map(m => (m.addressEmail || '').trim().toLowerCase())
                        .filter(Boolean)
                );
                this.wallShareByEmailPatToolSelected = this.wallShareEmailEventAccessUsers
                    .map(m => m.addressEmail)
                    .filter((email): email is string => !!email && friendEmails.has(email.trim().toLowerCase()));
                this.wallSyncShareByEmailSelectedSet();
                this.wallShareByEmailLoading = false;
                this.cdr.markForCheck();
            },
            error: () => {
                this.wallShareByEmailLoading = false;
                this.wallShareByEmailError = this.translate.instant('EVENTELEM.SHARE_MAIL_LOAD_ERROR');
                this.cdr.markForCheck();
            }
        });
        this.subscriptions.push(sub);
        this.cdr.markForCheck();
    }

    wallCloseShareByEmailModal(): void {
        if (this.wallShareByEmailModalRef) {
            this.wallShareByEmailModalRef.close();
            this.wallShareByEmailModalRef = null;
        }
    }

    wallToggleShareByEmailUser(email: string): void {
        const idx = this.wallShareByEmailPatToolSelected.indexOf(email);
        if (idx === -1) {
            this.wallShareByEmailPatToolSelected = [...this.wallShareByEmailPatToolSelected, email];
        } else {
            this.wallShareByEmailPatToolSelected = this.wallShareByEmailPatToolSelected.filter(e => e !== email);
        }
        this.wallSyncShareByEmailSelectedSet();
    }

    private wallSyncShareByEmailSelectedSet(): void {
        this.wallShareByEmailPatToolSelectedSet = new Set(this.wallShareByEmailPatToolSelected || []);
    }

    wallShareByEmailSelectAllWithAccess(): void {
        const friendEmails = new Set(
            (this.wallShareByEmailAllMembers || [])
                .map(m => (m.addressEmail || '').trim().toLowerCase())
                .filter(e => e.length > 0)
        );
        const accessEmails = (this.wallShareEmailEventAccessUsers || [])
            .map(m => m.addressEmail)
            .filter((email): email is string => !!email && email.trim().length > 0)
            .filter(email => friendEmails.has(email.trim().toLowerCase()));
        this.wallShareByEmailPatToolSelected = [...new Set([...this.wallShareByEmailPatToolSelected, ...accessEmails])];
        this.wallSyncShareByEmailSelectedSet();
        this.cdr.markForCheck();
    }

    wallShareByEmailDeselectAll(): void {
        this.wallShareByEmailPatToolSelected = [];
        this.wallSyncShareByEmailSelectedSet();
        this.cdr.markForCheck();
    }

    getWallShareByEmailHeaderStyle(): { [key: string]: string } {
        return { backgroundColor: '#0d6efd' };
    }

    wallSendShareByEmail(): void {
        const g = this.shareWallContextGroup;
        if (!g?.eventId) return;

        const emails: string[] = [...this.wallShareByEmailPatToolSelected]
            .map(e => (e || '').trim())
            .filter(e => e.length > 0);
        emails.sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()));
        if (emails.length === 0) {
            this.wallShareByEmailError = this.translate.instant('EVENTELEM.SHARE_MAIL_NO_RECIPIENTS');
            this.cdr.markForCheck();
            return;
        }
        this.wallShareByEmailError = null;
        this.wallShareByEmailSuccess = null;
        this.wallShareByEmailSending = true;
        this.cdr.markForCheck();

        const eventUrl = this.getWallShareEventUrl() || undefined;
        const eventTypeLabel = g.eventType != null
            ? this.translate.instant(this.wallGetEventTypeLabelKey(g.eventType))
            : undefined;
        const user = this.membersService.getUser();
        const senderName = user
            ? [user.firstName, user.lastName].filter(Boolean).join(' ').trim() || user.userName || user.addressEmail || ''
            : '';

        const sub = this.evenementsService.shareEventByEmail(
            g.eventId,
            emails,
            this.wallShareByEmailMessage || undefined,
            undefined,
            eventUrl,
            eventTypeLabel,
            senderName || undefined,
            this.wallShareByEmailMailLang || 'fr'
        ).subscribe({
            next: (res) => {
                this.wallShareByEmailSending = false;
                this.wallShareByEmailSuccess = this.translate.instant('EVENTELEM.SHARE_MAIL_SENT', { sent: res.sent, total: res.total });
                this.cdr.markForCheck();
            },
            error: (err) => {
                this.wallShareByEmailSending = false;
                this.wallShareByEmailError = err?.error?.error || err?.message || this.translate.instant('EVENTELEM.SHARE_MAIL_SEND_ERROR');
                this.cdr.markForCheck();
            }
        });
        this.subscriptions.push(sub);
    }

    private wallGetEventTypeLabelKey(type: string): string {
        const typeMap: { [key: string]: string } = {
            '11': 'EVENTCREATION.TYPE.DOCUMENTS',
            '12': 'EVENTCREATION.TYPE.FICHE',
            '3': 'EVENTCREATION.TYPE.RUN',
            '6': 'EVENTCREATION.TYPE.PARTY',
            '4': 'EVENTCREATION.TYPE.WALK',
            '10': 'EVENTCREATION.TYPE.PHOTOS',
            '9': 'EVENTCREATION.TYPE.RANDO',
            '2': 'EVENTCREATION.TYPE.SKI',
            '7': 'EVENTCREATION.TYPE.VACATION',
            '5': 'EVENTCREATION.TYPE.BIKE',
            '8': 'EVENTCREATION.TYPE.TRAVEL',
            '1': 'EVENTCREATION.TYPE.VTT',
            '13': 'EVENTCREATION.TYPE.WINE',
            '14': 'EVENTCREATION.TYPE.OTHER',
            '15': 'EVENTCREATION.TYPE.VISIT',
            '16': 'EVENTCREATION.TYPE.WORK',
            '17': 'EVENTCREATION.TYPE.FAMILY',
            '18': 'EVENTCREATION.TYPE.CINEMA',
            '19': 'EVENTCREATION.TYPE.MUSIQUE',
            '20': 'EVENTCREATION.TYPE.CUISINE'
        };
        return typeMap[type] || 'EVENTCREATION.TYPE.OTHER';
    }

    /**
     * Click on the wall visibility badge: list of users who can see the event (same as element-evenement).
     */
    wallShowEventAccessUsers(group: TimelineGroup, ev?: Event): void {
        if (ev) {
            ev.stopPropagation();
            ev.preventDefault();
        }
        if (!group?.eventId) {
            return;
        }
        const seq = ++this.wallEventAccessLoadSeq;
        this.wallEventAccessContextGroup = group;
        this.wallEventAccessLoading = true;
        this.wallEventAccessUsers = [];
        this.cdr.markForCheck();

        const sub = this.evenementsService.getEventAccessUsers(group.eventId).pipe(take(1)).subscribe({
            next: (users: any[]) => {
                if (seq !== this.wallEventAccessLoadSeq) {
                    return;
                }
                this.wallEventAccessUsers = this.wallMapAccessUsersToMembers(users || []);
                this.wallEventAccessLoading = false;
                this.wallOpenEventAccessUsersModal();
                this.cdr.markForCheck();
            },
            error: () => {
                if (seq !== this.wallEventAccessLoadSeq) {
                    return;
                }
                this.wallEventAccessUsers = [];
                this.wallEventAccessLoading = false;
                this.wallOpenEventAccessUsersModal();
                this.cdr.markForCheck();
            }
        });
        this.subscriptions.push(sub);
    }

    wallAccessModalHeaderSuffix(): string {
        const g = this.wallEventAccessContextGroup;
        if (!g) return '';
        const v = (g.visibility || '').trim().toLowerCase();
        if (v === 'public' || v === 'private' || v === 'friends') {
            return '';
        }
        const badges = this.getVisibilityBadges(g);
        if (badges.length === 0) return '';
        return badges.map(b => b.text).join(', ');
    }

    wallOpenUserWhatsAppFromAccessModal(user: Member): void {
        const url = user?.whatsappLink?.trim();
        if (url) {
            window.open(url, '_blank');
        }
    }

    wallTrackByAccessUserId(_index: number, u: Member): string {
        return u.id || u.addressEmail || '';
    }

    /**
     * Do not use routerLink inside the modal: immediate navigation breaks ng-bootstrap teardown (removeChild on null).
     * Close the modal first, then navigate once the modal promise is settled.
     */
    wallNavigateToEventDetailFromAccessModal(eventId: string | undefined, ev: Event): void {
        ev.preventDefault();
        ev.stopPropagation();
        if (!eventId) {
            return;
        }
        const target = ['/details-evenement', eventId] as const;
        const ref = this.wallEventAccessModalRef;
        if (ref) {
            ref.result.finally(() => {
                void this.router.navigate(target);
            });
            try {
                ref.dismiss('navigate-detail');
            } catch {
                void this.router.navigate(target);
            }
        } else {
            void this.router.navigate(target);
        }
    }

    private wallOpenEventAccessUsersModal(): void {
        if (!this.wallEventAccessUsersModal) {
            return;
        }

        const doOpen = () => {
            if (!this.wallEventAccessUsersModal) {
                return;
            }
            const modalRef = this.modalService.open(this.wallEventAccessUsersModal, {
                size: 'lg',
                centered: true,
                backdrop: 'static',
                keyboard: true,
                animation: true
            });
            this.wallEventAccessModalRef = modalRef;
            this.suspendWallVideoPlayback('access');
            modalRef.result.finally(() => {
                if (this.wallEventAccessModalRef === modalRef) {
                    this.wallEventAccessModalRef = null;
                }
                this.resumeWallVideoPlayback('access');
            });
        };

        const prev = this.wallEventAccessModalRef;
        if (prev) {
            try {
                prev.dismiss();
            } catch (_) {
                /* already unmounted */
            }
            if (this.wallEventAccessOpenTimer != null) {
                clearTimeout(this.wallEventAccessOpenTimer);
            }
            this.wallEventAccessOpenTimer = setTimeout(() => {
                this.wallEventAccessOpenTimer = null;
                doOpen();
            }, 0);
        } else {
            doOpen();
        }
    }

    /** Comments: opens the modal immediately, then loads the event (smooth UX). */
    openWallCommentary(group: TimelineGroup): void {
        if (!group?.eventId || !this.groupHasCommentaries(group)) {
            return;
        }
        this.wallCommentaryEvent = null;
        this.wallCommentaryLoading = true;
        this.wallCommentaryLoadingName = group.eventName || '';
        this.wallCommentaryLoadingEventId = group.eventId;
        this.openWallCommentsModal();
        this.cdr.markForCheck();

        const sub = this.evenementsService.getEvenement(group.eventId).pipe(take(1)).subscribe({
            next: (ev) => {
                this.wallCommentaryEvent = ev;
                if (!ev.commentaries) {
                    ev.commentaries = [];
                }
                this.wallCommentaryLoading = false;
                this.cdr.markForCheck();
            },
            error: (err) => {
                console.error('Photo wall: load event for commentary', err);
                this.wallCommentsModalRef?.dismiss();
                const msg = err?.error?.message || err?.message || '';
                alert(this.translate.instant('COMMUN.ERROR') + (msg ? ': ' + msg : ''));
            }
        });
        this.subscriptions.push(sub);
    }

    private openWallCommentsModal(): void {
        if (this.wallCommentsModalRef) {
            return;
        }
        const isMobile = typeof window !== 'undefined' && window.innerWidth <= 767.98;
        const modalRef = this.modalService.open(this.wallCommentsModal, {
            size: isMobile ? undefined : 'lg',
            fullscreen: isMobile,
            backdrop: 'static',
            keyboard: true,
            animation: true,
            centered: !isMobile,
            windowClass: 'modal-smooth-animation comments-modal wall-comments-modal'
        });
        this.wallCommentsModalRef = modalRef;
        this.suspendWallVideoPlayback('comments');
        setTimeout(() => this.applyWallCommentsModalWhiteBorder(modalRef), 200);
        modalRef.result.finally(() => {
            if (this.wallCommentsModalRef === modalRef) {
                this.wallCommentsModalRef = null;
            }
            this.wallCommentaryEvent = null;
            this.wallCommentaryLoading = false;
            this.wallCommentaryLoadingName = '';
            this.wallCommentaryLoadingEventId = '';
            this.resumeWallVideoPlayback('comments');
            this.cdr.markForCheck();
        });
    }

    /** Bordure blanche 4px — même traitement que element-evenement / styles.css. */
    private applyWallCommentsModalWhiteBorder(modalRef: NgbModalRef): void {
        let modalElement = document.querySelector('.modal.wall-comments-modal.show .modal-content') as HTMLElement;
        if (!modalElement) {
            modalElement = document.querySelector('.wall-comments-modal.show .modal-content') as HTMLElement;
        }
        if (!modalElement) {
            modalElement = document.querySelector('.modal.show .wall-comments-modal .modal-content') as HTMLElement;
        }
        if (!modalElement && modalRef) {
            const fromRef = (modalRef as any).componentInstance?.elementRef?.nativeElement?.querySelector('.modal-content');
            if (fromRef) {
                modalElement = fromRef;
            }
        }
        if (modalElement) {
            modalElement.style.setProperty('border', '4px solid #ffffff', 'important');
            modalElement.style.setProperty('border-width', '4px', 'important');
            modalElement.style.setProperty('border-style', 'solid', 'important');
            modalElement.style.setProperty('border-color', '#ffffff', 'important');
            modalElement.style.setProperty('border-radius', '8px', 'important');
            modalElement.style.setProperty('overflow', 'hidden', 'important');
        }
    }

    getWallCommentsModalHeaderStyle(): { [key: string]: string } {
        const c = this.getWallCommentaryEventColor();
        if (c) {
            return { 'background-color': `rgb(${c.r},${c.g},${c.b})` };
        }
        return {};
    }

    getWallCommentsModalTitle(): string {
        return this.wallCommentaryEvent?.evenementName || this.wallCommentaryLoadingName || '';
    }

    groupHasCommentaries(group: TimelineGroup): boolean {
        return this.getGroupCommentariesCount(group) > 0;
    }

    getGroupCommentariesCount(group: TimelineGroup): number {
        return group?.commentariesCount ?? 0;
    }

    private syncWallGroupCommentariesCount(eventId: string, count: number): void {
        const apply = (groups: TimelineGroup[]) => {
            const g = groups.find(x => x.eventId === eventId);
            if (g) {
                g.commentariesCount = count;
            }
        };
        apply(this.visibleGroups);
        apply(this.bufferedGroups);
        apply(this.bufferedVideoGroups);
        this.cdr.markForCheck();
    }

    getWallCommentaryCurrentUser(): Member {
        return this.membersService.getUser();
    }

    getWallCommentaryEventColor(): { r: number; g: number; b: number } | null {
        const ev = this.wallCommentaryEvent;
        const eventId = ev?.id || this.wallCommentaryLoadingEventId || '';
        const eventName = ev?.evenementName || this.wallCommentaryLoadingName || '';
        if (!eventId && !eventName) {
            return null;
        }
        return this.eventColorService.getEventColor(eventId)
            || this.eventColorService.getEventColor(eventName)
            || null;
    }

    onWallCommentaryAdded(commentary: Commentary): void {
        const ev = this.wallCommentaryEvent;
        if (!ev?.id) {
            return;
        }
        const sub = this.evenementsService.addCommentary(ev.id, commentary).subscribe({
            next: (updated) => {
                if (updated?.commentaries) {
                    ev.commentaries = updated.commentaries;
                    this.syncWallGroupCommentariesCount(ev.id, updated.commentaries.length);
                }
                this.cdr.markForCheck();
            },
            error: () => alert(this.translate.instant('EVENTELEM.ERROR_ADDING_COMMENTARY'))
        });
        this.subscriptions.push(sub);
    }

    onWallCommentaryUpdated(evt: { commentId: string; commentary: Commentary }): void {
        const ev = this.wallCommentaryEvent;
        if (!ev?.id) {
            return;
        }
        const sub = this.evenementsService.updateCommentary(ev.id, evt.commentId, evt.commentary).subscribe({
            next: (updated) => {
                if (updated?.commentaries) {
                    ev.commentaries = updated.commentaries;
                    this.syncWallGroupCommentariesCount(ev.id, updated.commentaries.length);
                }
                this.cdr.markForCheck();
            },
            error: () => alert(this.translate.instant('EVENTELEM.ERROR_UPDATING_COMMENTARY'))
        });
        this.subscriptions.push(sub);
    }

    onWallCommentaryDeleted(commentId: string): void {
        const ev = this.wallCommentaryEvent;
        if (!ev?.id) {
            return;
        }
        const sub = this.evenementsService.deleteCommentary(ev.id, commentId).subscribe({
            next: (updated) => {
                if (updated?.commentaries) {
                    ev.commentaries = updated.commentaries;
                    this.syncWallGroupCommentariesCount(ev.id, updated.commentaries.length);
                }
                this.cdr.markForCheck();
            },
            error: () => alert(this.translate.instant('EVENTELEM.ERROR_DELETING_COMMENTARY'))
        });
        this.subscriptions.push(sub);
    }

    // ==============================
    // Wall links modal (same rules as details-evenement)
    // ==============================

    getWallLinksCurrentUser(): Member | null {
        return this.membersService.getUser();
    }

    canModifyWallLinksEvent(): boolean {
        if (this.keycloakService.hasAdminRole()) {
            return true;
        }
        const user = this.getWallLinksCurrentUser();
        const authorUser = this.wallLinksEvent?.author?.userName;
        if (user?.userName && authorUser) {
            return user.userName.toLowerCase() === authorUser.toLowerCase();
        }
        if (this.wallLinksGroup) {
            return this.isTimelineGroupOwner(this.wallLinksGroup);
        }
        return false;
    }

    getAvailableWallUrlEventTypes(): { id: string; label: string }[] {
        if (this.keycloakService.hasFileSystemRole()) {
            return this.wallUrlEventTypes;
        }
        return this.wallUrlEventTypes.filter(type => type.id !== 'PHOTOFROMFS');
    }

    getSortedWallUrlEventTypes(): { id: string; label: string }[] {
        return [...this.getAvailableWallUrlEventTypes()].sort((a, b) =>
            this.translate.instant(a.label).localeCompare(this.translate.instant(b.label))
        );
    }

    getWallUrlTypeLabel(typeId: string): string {
        const normalized = (typeId || '').trim().toUpperCase();
        const match = this.wallUrlEventTypes.find(t => t.id === normalized);
        return match ? match.label : normalized;
    }

    isWallPhotoFromFs(urlEvent: UrlEvent): boolean {
        return (urlEvent.typeUrl || '').toUpperCase().trim() === 'PHOTOFROMFS';
    }

    isWallYoutubeUrlEvent(urlEvent: UrlEvent | null | undefined): boolean {
        return !!parseYoutubeVideoId(urlEvent?.link);
    }

    onWallUrlEventLinkClick(event: MouseEvent, urlEvent: UrlEvent): void {
        if (event.ctrlKey || event.metaKey || event.shiftKey || event.button !== 0) {
            return;
        }
        if (!this.isWallYoutubeUrlEvent(urlEvent)) {
            return;
        }
        event.preventDefault();
        event.stopPropagation();
        this.openWallUrlEventInVideoshow(urlEvent);
    }

    openWallUrlEventInVideoshow(urlEvent: UrlEvent): void {
        const clickedId = parseYoutubeVideoId(urlEvent?.link);
        if (!clickedId || !this.videoshowModalComponent) {
            return;
        }
        this.pauseAllWallTimelineVideos();
        this.suspendWallYoutubeEmbedsForVideoshow();
        const sources = this.buildWallEventVideoshowSources();
        let startIndex = sources.findIndex((source) => source.youtubeVideoId === clickedId);
        if (startIndex < 0) {
            sources.unshift({
                youtubeVideoId: clickedId,
                fileName: (urlEvent.urlDescription || '').trim() || undefined
            });
            startIndex = 0;
        }
        this.videoshowModalComponent.open(
            sources,
            this.wallLinksEvent?.evenementName || this.wallLinksGroup?.eventName || '',
            true,
            0,
            startIndex
        );
    }

    private buildWallEventVideoshowSources(): VideoshowVideoSource[] {
        const youtubeSources: VideoshowVideoSource[] = (this.wallLinksEvent?.urlEvents || [])
            .map((item) => ({
                youtubeVideoId: parseYoutubeVideoId(item.link) || undefined,
                fileName: (item.urlDescription || '').trim() || undefined
            }))
            .filter((item) => !!item.youtubeVideoId);
        const seenYoutube = new Set(youtubeSources.map((item) => item.youtubeVideoId));
        const seenFiles = new Set<string>();
        const fileSources: VideoshowVideoSource[] = (this.wallLinksEvent?.fileUploadeds || [])
            .filter((file) => file?.fieldId && this.isVideoFile(file.fileName))
            .map((file) => ({
                fileId: file.fieldId,
                fileName: file.fileName
            }));
        fileSources.forEach((item) => {
            if (item.fileId) {
                seenFiles.add(item.fileId);
            }
        });
        const groupSources: VideoshowVideoSource[] = (this.wallLinksGroup?.videos || [])
            .map((video) => this.toVideoshowSource(video))
            .filter((source) => {
                if (source.youtubeVideoId) {
                    if (seenYoutube.has(source.youtubeVideoId)) {
                        return false;
                    }
                    seenYoutube.add(source.youtubeVideoId);
                    return true;
                }
                if (source.fileId) {
                    if (seenFiles.has(source.fileId)) {
                        return false;
                    }
                    seenFiles.add(source.fileId);
                    return true;
                }
                return true;
            });
        return [...youtubeSources, ...fileSources, ...groupSources];
    }

    openWallLinks(group: TimelineGroup): void {
        if (!group?.eventId || !this.userId) {
            return;
        }
        this.wallLinksGroup = group;
        this.wallLinksEvent = null;
        this.wallLinksLoading = true;
        this.wallLinksLoadingName = group.eventName || '';
        this.isAddingWallUrlEvent = false;
        this.cancelEditWallUrlEvent();
        this.openWallLinksModal();
        this.cdr.markForCheck();

        const sub = this.evenementsService.getEvenement(group.eventId).pipe(take(1)).subscribe({
            next: (ev) => {
                this.wallLinksEvent = ev;
                if (!ev.urlEvents) {
                    ev.urlEvents = [];
                }
                this.wallLinksLoading = false;
                this.cdr.markForCheck();
            },
            error: (err) => {
                console.error('Photo wall: load event for links', err);
                this.wallLinksModalRef?.dismiss();
                const msg = err?.error?.message || err?.message || '';
                alert(this.translate.instant('COMMUN.ERROR') + (msg ? ': ' + msg : ''));
            }
        });
        this.subscriptions.push(sub);
    }

    private openWallLinksModal(): void {
        if (this.wallLinksModalRef) {
            return;
        }
        const isMobile = typeof window !== 'undefined' && window.innerWidth <= 767.98;
        const modalRef = this.modalService.open(this.wallLinksModal, {
            size: isMobile ? undefined : 'lg',
            fullscreen: isMobile,
            backdrop: 'static',
            keyboard: true,
            animation: true,
            centered: !isMobile,
            windowClass: 'modal-smooth-animation wall-links-modal'
        });
        this.wallLinksModalRef = modalRef;
        this.suspendWallVideoPlayback('links');
        modalRef.result.finally(() => {
            if (this.wallLinksModalRef === modalRef) {
                this.wallLinksModalRef = null;
            }
            this.wallLinksEvent = null;
            this.wallLinksLoading = false;
            this.wallLinksLoadingName = '';
            this.wallLinksGroup = null;
            this.isAddingWallUrlEvent = false;
            this.cancelEditWallUrlEvent();
            this.resumeWallVideoPlayback('links');
            this.cdr.markForCheck();
        });
    }

    getWallLinksModalTitle(): string {
        return this.wallLinksEvent?.evenementName || this.wallLinksLoadingName || '';
    }

    startAddWallUrlEvent(): void {
        const user = this.getWallLinksCurrentUser();
        this.isAddingWallUrlEvent = true;
        this.newWallUrlEvent = new UrlEvent('', new Date(), user?.userName || '', '', '');
    }

    cancelAddWallUrlEvent(): void {
        const user = this.getWallLinksCurrentUser();
        this.isAddingWallUrlEvent = false;
        this.newWallUrlEvent = new UrlEvent('', new Date(), user?.userName || '', '', '');
    }

    addWallUrlEvent(): void {
        const ev = this.wallLinksEvent;
        if (!ev?.id) {
            return;
        }
        const typeUrl = resolveUrlEventTypeForLink(this.newWallUrlEvent.typeUrl, this.newWallUrlEvent.link);
        this.newWallUrlEvent.typeUrl = typeUrl;
        const link = (this.newWallUrlEvent.link || '').trim();
        if (!typeUrl || !link) {
            return;
        }
        let linkValue = link;
        if (typeUrl.toUpperCase() === 'PHOTOFROMFS') {
            if (!this.keycloakService.hasFileSystemRole()) {
                alert(this.translate.instant('EVENTUPDT.PHOTOFROMFS_UNAUTHORIZED'));
                return;
            }
            linkValue = this.addWallYearPrefixIfNeeded(linkValue);
        }
        const user = this.getWallLinksCurrentUser();
        const urlEvent = new UrlEvent(
            typeUrl,
            new Date(),
            user?.userName || '',
            linkValue,
            (this.newWallUrlEvent.urlDescription || '').trim()
        );
        const sub = this.evenementsService.addUrlEvent(ev.id, urlEvent).subscribe({
            next: (updated) => {
                if (updated?.urlEvents) {
                    ev.urlEvents = updated.urlEvents;
                }
                this.cancelAddWallUrlEvent();
                this.refreshWallLinksGroupAfterChange();
                this.cdr.markForCheck();
            },
            error: (err) => this.handleWallUrlEventError(err)
        });
        this.subscriptions.push(sub);
    }

    startEditWallUrlEvent(index: number): void {
        if (!this.canModifyWallLinksEvent() || !this.wallLinksEvent?.urlEvents) {
            return;
        }
        const urlEvent = this.wallLinksEvent.urlEvents[index];
        if (!urlEvent) {
            return;
        }
        this.editingWallUrlEventIndex = index;
        this.editingWallUrlEvent = new UrlEvent(
            urlEvent.typeUrl,
            urlEvent.dateCreation,
            urlEvent.owner,
            urlEvent.link,
            urlEvent.urlDescription
        );
    }

    cancelEditWallUrlEvent(): void {
        this.editingWallUrlEventIndex = -1;
        this.editingWallUrlEvent = new UrlEvent('', new Date(), '', '', '');
    }

    saveWallUrlEventEdit(): void {
        const ev = this.wallLinksEvent;
        if (!ev?.id || !ev.urlEvents || !this.canModifyWallLinksEvent()) {
            return;
        }
        const index = this.editingWallUrlEventIndex;
        if (index < 0 || index >= ev.urlEvents.length) {
            return;
        }
        const typeUrl = resolveUrlEventTypeForLink(this.editingWallUrlEvent.typeUrl, this.editingWallUrlEvent.link);
        this.editingWallUrlEvent.typeUrl = typeUrl;
        const link = (this.editingWallUrlEvent.link || '').trim();
        if (!typeUrl || !link) {
            return;
        }
        let linkValue = link;
        if (typeUrl.toUpperCase() === 'PHOTOFROMFS') {
            if (!this.keycloakService.hasFileSystemRole()) {
                alert(this.translate.instant('EVENTUPDT.PHOTOFROMFS_UNAUTHORIZED'));
                return;
            }
            linkValue = this.addWallYearPrefixIfNeeded(linkValue);
        }
        const original = ev.urlEvents[index];
        const updatedLink = new UrlEvent(
            typeUrl,
            original.dateCreation,
            original.owner,
            linkValue,
            (this.editingWallUrlEvent.urlDescription || '').trim()
        );
        const sub = this.evenementsService.updateUrlEvent(ev.id, index, updatedLink).subscribe({
            next: (updated) => {
                if (updated?.urlEvents) {
                    ev.urlEvents = updated.urlEvents;
                }
                this.cancelEditWallUrlEvent();
                this.refreshWallLinksGroupAfterChange();
                this.cdr.markForCheck();
            },
            error: (err) => this.handleWallUrlEventError(err)
        });
        this.subscriptions.push(sub);
    }

    removeWallUrlEvent(index: number): void {
        const ev = this.wallLinksEvent;
        if (!ev?.id || !ev.urlEvents || !this.canModifyWallLinksEvent()) {
            alert(this.translate.instant('EVENTELEM.UNAUTHORIZED_DELETE_LINK'));
            return;
        }
        if (!confirm(this.translate.instant('EVENTHOME.DELETE_LINK_CONFIRM') || 'Supprimer ce lien ?')) {
            return;
        }
        const sub = this.evenementsService.deleteUrlEvent(ev.id, index).subscribe({
            next: (updated) => {
                if (updated?.urlEvents) {
                    ev.urlEvents = updated.urlEvents;
                } else {
                    ev.urlEvents.splice(index, 1);
                }
                this.refreshWallLinksGroupAfterChange();
                this.cdr.markForCheck();
            },
            error: (err) => this.handleWallUrlEventError(err)
        });
        this.subscriptions.push(sub);
    }

    private refreshWallLinksGroupAfterChange(): void {
        if (this.wallLinksGroup) {
            this.refreshTimelineGroup(this.wallLinksGroup);
        }
    }

    private handleWallUrlEventError(err: any): void {
        if (err?.status === 403) {
            const errorType = err?.error?.error;
            if (errorType === 'PHOTOFROMFS_UNAUTHORIZED') {
                alert(this.translate.instant('EVENTUPDT.PHOTOFROMFS_UNAUTHORIZED'));
            } else {
                alert(this.translate.instant('EVENTUPDT.EVENT_UPDATE_UNAUTHORIZED') || 'Non autorisé');
            }
        } else {
            alert(this.translate.instant('COMMUN.ERROR') || 'Erreur');
        }
    }

    private addWallYearPrefixIfNeeded(link: string): string {
        const trimmedLink = (link || '').trim();
        if (trimmedLink.length < 4) {
            return trimmedLink;
        }
        const firstFourChars = trimmedLink.substring(0, 4);
        if (!/^\d{4}$/.test(firstFourChars)) {
            return trimmedLink;
        }
        const year = parseInt(firstFourChars, 10);
        if (year < 1900 || year > 2100) {
            return trimmedLink;
        }
        const yearWithSlash = firstFourChars + '/';
        const yearWithBackslash = firstFourChars + '\\';
        if (trimmedLink.startsWith(yearWithSlash) || trimmedLink.startsWith(yearWithBackslash)) {
            return trimmedLink;
        }
        return firstFourChars + '/' + trimmedLink;
    }

    /** PatTool assistant : même principe que element-evenement (brouillon = titre de l’activité). */
    isAssistantUser(): boolean {
        return this.keycloakService.isLoggedIn();
    }

    openAssistantForWallGroup(group: TimelineGroup, ev: MouseEvent): void {
        ev.stopPropagation();
        ev.preventDefault();
        const name = group?.eventName?.trim();
        if (!name || !group?.eventId || !this.isAssistantUser()) {
            return;
        }
        this.assistantLaunch.openWithDraft(name, { newConversation: true });
    }

    /** Opens the activity’s linked to-do list in a modal (same overlay as agenda / cartes). */
    openWallTodoList(group: TimelineGroup, ev?: Event): void {
        ev?.stopPropagation();
        const id = (group?.linkedTodoListId || '').trim();
        if (id) {
            this.todoListOverlay.open(id);
        }
    }

    /** Opens the linked note in a modal (stay on the photo wall). */
    openWallNotes(group: TimelineGroup, ev?: Event): void {
        ev?.preventDefault();
        ev?.stopPropagation();
        const noteId = (group?.linkedNoteId || '').trim();
        if (!noteId) {
            return;
        }
        this.noteOverlay.open(noteId);
    }

    getGroupLinkedPdfConverterDocuments(group: TimelineGroup): NonNullable<TimelineGroup['linkedPdfConverterDocuments']> {
        const list = group?.linkedPdfConverterDocuments;
        return Array.isArray(list) ? list.filter((d) => !!(d?.id || '').trim()) : [];
    }

    openWallPdfConverterDocs(group: TimelineGroup, ev?: Event): void {
        ev?.stopPropagation();
        const docs = this.getGroupLinkedPdfConverterDocuments(group);
        if (docs.length === 1) {
            this.openWallPdfConverterDocument(docs[0], ev);
        }
        // Several docs: table below the header already lists them.
    }

    openWallPdfConverterDocument(
        doc: { id?: string },
        ev?: Event
    ): void {
        ev?.stopPropagation();
        const id = (doc?.id || '').trim();
        if (!id) {
            return;
        }
        void this.router.navigate(['/tools/pdf-converter'], { queryParams: { doc: id } });
    }

    /** Opens the agenda on this activity's start date. */
    openWallEventInAgenda(group: TimelineGroup, ev?: Event): void {
        ev?.stopPropagation();
        const dateKey = this.toAgendaDateQueryParam(group?.eventDate);
        if (!dateKey) {
            return;
        }
        void this.router.navigate(['/calendrier'], { queryParams: { date: dateKey } });
    }

    private toAgendaDateQueryParam(value: Date | string | null | undefined): string | null {
        if (!value) {
            return null;
        }
        const d = value instanceof Date ? value : new Date(value);
        if (Number.isNaN(d.getTime())) {
            return null;
        }
        const y = d.getFullYear();
        const m = String(d.getMonth() + 1).padStart(2, '0');
        const day = String(d.getDate()).padStart(2, '0');
        return `${y}-${m}-${day}`;
    }

    /** Live discussion: same flow as event detail. */
    openWallDiscussion(group: TimelineGroup): void {
        if (!group?.eventId) {
            return;
        }
        const sub = this.evenementsService.getEvenement(group.eventId).pipe(take(1)).subscribe({
            next: (ev) => this.wallOpenDiscussionForLoadedEvent(ev),
            error: (err) => {
                console.error('Photo wall: load event for discussion', err);
                const msg = err?.error?.message || err?.message || '';
                alert(this.translate.instant('COMMUN.ERROR') + (msg ? ': ' + msg : ''));
            }
        });
        this.subscriptions.push(sub);
    }

    private wallOpenDiscussionForLoadedEvent(evenement: Evenement): void {
        if (!evenement.discussionId) {
            const discussionTitle = evenement.evenementName || 'Discussion';
            const createSub = this.discussionService.createDiscussion(discussionTitle).subscribe({
                next: (discussion) => {
                    if (discussion?.id) {
                        const discussionId = discussion.id;
                        evenement.discussionId = discussionId;
                        const putSub = this.evenementsService.putEvenement(evenement).subscribe({
                            next: () => this.wallOpenDiscussionModal(discussionId, evenement),
                            error: (error: any) => {
                                const errorMessage = String(error?.error?.message || error?.message || '');
                                if (errorMessage.includes('Photo from File System') || errorMessage.includes('PHOTOFROMFS')) {
                                    evenement.discussionId = undefined;
                                } else {
                                    evenement.discussionId = undefined;
                                }
                                this.wallOpenDiscussionModal(discussionId, evenement);
                            }
                        });
                        this.subscriptions.push(putSub);
                    } else {
                        alert(this.translate.instant('EVENTELEM.ERROR_CREATING_DISCUSSION'));
                    }
                },
                error: (error) => {
                    console.error('Error creating discussion:', error);
                    const errorMessage = error?.error?.message || error?.message || this.translate.instant('COMMUN.ERROR');
                    alert(this.translate.instant('EVENTELEM.ERROR_CREATING_DISCUSSION') + ':\n' + errorMessage);
                }
            });
            this.subscriptions.push(createSub);
        } else {
            this.wallOpenDiscussionModal(evenement.discussionId, evenement);
        }
    }

    private wallOpenDiscussionModal(discussionId: string, evenement: Evenement): void {
        try {
            this.wallDiscussionModalRef?.dismiss();
            const modalRef = this.modalService.open(DiscussionModalComponent, {
                size: 'lg',
                centered: true,
                backdrop: 'static',
                keyboard: true,
                windowClass: 'discussion-modal-window'
            });
            this.wallDiscussionModalRef = modalRef;
            this.suspendWallVideoPlayback('discussion');
            modalRef.result.finally(() => {
                if (this.wallDiscussionModalRef === modalRef) {
                    this.wallDiscussionModalRef = null;
                }
                this.resumeWallVideoPlayback('discussion');
                if (!this.destroyed) {
                    this.cdr.markForCheck();
                }
            });
            if (modalRef?.componentInstance) {
                modalRef.componentInstance.discussionId = discussionId;
                modalRef.componentInstance.title = evenement.evenementName || 'Discussion';
                const eventColor = this.eventColorService.getEventColor(evenement.id || '');
                if (eventColor) {
                    modalRef.componentInstance.eventColor = eventColor;
                }
                setTimeout(() => {
                    if (this.destroyed || this.wallDiscussionModalRef !== modalRef) return;
                    modalRef.componentInstance?.applyEventColorToModal();
                }, 300);
            }
        } catch (e) {
            console.error('Error opening discussion modal from photo wall', e);
            alert(this.translate.instant('EVENTELEM.ERROR_OPENING_DISCUSSION'));
        }
    }

    private wallMapAccessUsersToMembers(users: any[]): Member[] {
        return (users || []).map((user: any) => {
            let rolesArray: string[] = [];
            if (user.roles) {
                if (typeof user.roles === 'string') {
                    rolesArray = user.roles.split(',').map((r: string) => r.trim()).filter((r: string) => r.length > 0);
                } else if (Array.isArray(user.roles)) {
                    rolesArray = user.roles;
                }
            }
            return new Member(
                user.id || '',
                user.addressEmail || '',
                user.firstName || '',
                user.lastName || '',
                user.userName || '',
                rolesArray,
                user.keycloakId || '',
                user.registrationDate ? new Date(user.registrationDate) : undefined,
                user.lastConnectionDate ? new Date(user.lastConnectionDate) : undefined,
                user.locale || undefined,
                user.whatsappLink || undefined,
                user.visible !== undefined ? user.visible : true
            );
        });
    }

    trackByGroupId(index: number, group: TimelineGroup): string {
        return group.eventId;
    }

    trackByPhotoId(index: number, photo: TimelinePhoto): string {
        return photo.fileId;
    }

    trackByMediaId(index: number, media: GroupMediaItem): string {
        return media.item.fileId;
    }

    trackByFsLink(_index: number, link: FsPhotoLink): string {
        return `${link.typeUrl || ''}::${link.fieldId || ''}::${link.path}::${link.description || ''}`;
    }

    @HostListener('document:keydown.escape')
    onSkinEscape(): void {
        if (this.skinMenuOpen) {
            this.skinMenuOpen = false;
            this.cdr.markForCheck();
        }
    }

    @HostListener('document:click', ['$event'])
    onSkinDocumentClick(event: MouseEvent): void {
        const target = event.target as HTMLElement | null;
        if (this.skinMenuOpen && !target?.closest('.radio-skin-picker')) {
            this.skinMenuOpen = false;
            this.cdr.markForCheck();
        }
    }

    get sortedSkins(): MediaSkinId[] {
        const pinned = new Set<string>([...PHOTO_WALL_ILLUSION_SKINS, ...PHOTO_WALL_SCENE_SKINS, 'standard', 'standard2']);
        const lang = this.translate.currentLang || this.translate.getDefaultLang() || 'fr';
        return MEDIA_SKIN_IDS.filter((skin) => !pinned.has(skin)).sort((a, b) =>
            this.translate.instant(this.skinNameKey(a)).localeCompare(
                this.translate.instant(this.skinNameKey(b)),
                lang,
                { sensitivity: 'base' }
            )
        );
    }

    trackSkin(_index: number, skin: MediaSkinId): string {
        return skin;
    }

    skinNameKey(skin: string): string {
        return 'RADIO.SKIN_' + skin.toUpperCase();
    }

    skinDescKey(skin: string): string {
        return 'RADIO.SKIN_' + skin.toUpperCase() + '_DESC';
    }

    toggleSkinMenu(event: Event): void {
        event.stopPropagation();
        this.skinMenuOpen = !this.skinMenuOpen;
        this.cdr.markForCheck();
    }

    setSkin(skin: MediaSkinId): void {
        this.radioSkin = skin;
        this.skinMenuOpen = false;
        this.skinChosen = true;
        writeMediaSkin(skin);
        this.skinLoadSub?.unsubscribe();
        this.skinLoadSub = this.apiService.saveRadioSkin(skin).pipe(catchError(() => of(null))).subscribe();
        this.cdr.markForCheck();
    }

    private readonly onSharedSkin = (): void => {
        const next = readMediaSkin();
        if (!next || next === this.radioSkin) {
            return;
        }
        this.radioSkin = next;
        this.skinChosen = true;
        this.cdr.markForCheck();
    };

    private restoreSkin(): void {
        const local = readMediaSkin();
        this.radioSkin = local ?? 'classic';
        this.skinLoadSub = this.apiService.getRadioSkin().pipe(catchError(() => of(null))).subscribe((remote) => {
            if (this.skinChosen) {
                return;
            }
            const next = mediaSkinAfterAccountLoad(remote);
            if (next.skin) {
                this.radioSkin = next.skin;
                writeMediaSkin(next.skin, false);
                if (next.keepLocal) {
                    this.apiService.saveRadioSkin(next.skin).pipe(catchError(() => of(null))).subscribe();
                }
            } else if (local) {
                writeMediaSkin(local, false);
                this.apiService.saveRadioSkin(local).pipe(catchError(() => of(null))).subscribe();
            }
            this.cdr.markForCheck();
        });
    }
}
