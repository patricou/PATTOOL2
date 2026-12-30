import {
  ChangeDetectorRef,
  Component,
  ElementRef,
  HostBinding,
  HostListener,
  NgZone,
  OnDestroy,
  OnInit,
  TemplateRef,
  ViewChild
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { DomSanitizer, SafeResourceUrl } from '@angular/platform-browser';
import { ActivatedRoute, NavigationStart, Router } from '@angular/router';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { NgbModal, NgbModalRef, NgbModule } from '@ng-bootstrap/ng-bootstrap';
import { Subscription } from 'rxjs';
import { filter } from 'rxjs/operators';

import {
  ApiService,
  DeezerArtist,
  TvRecording,
  TvRecordingStatus,
  YoutubeItem,
  YoutubeItemKind,
  YoutubeSearchPage
} from '../services/api.service';
import { YoutubePlayerService } from '../services/youtube-player.service';
import { EvenementsService, StreamedEvent } from '../services/evenements.service';
import { MembersService } from '../services/members.service';
import { KeycloakService } from '../keycloak/keycloak.service';
import { Evenement } from '../model/evenement';
import { UrlEvent } from '../model/url-event';
import { isYoutubeVideoId, parseYoutubeVideoId, youtubeWatchUrl } from '../shared/youtube-video-id.util';
import { youtubeDesktopQualityQuery, youtubeSuggestedQuality, YoutubeQualityPin } from '../shared/youtube-desktop-quality';
import { openWhatsAppTextShare } from '../shared/share-whatsapp-image.util';
import {
  VideoshowModalComponent,
  VideoshowVideoSource
} from '../shared/videoshow-modal/videoshow-modal.component';
import { YoutubeEqualizerService } from '../services/youtube-equalizer.service';
import { YoutubeEqualizerModalComponent } from './youtube-equalizer-modal.component';
import { clipNowTickerText, NowTickerComponent, NowTickerItem } from '../shared/now-ticker.component';
import { activeScreenKeepAliveOwner, screenIsOff, setScreenKeepAlive } from '../services/media-screen-keepalive';
import { claimRadioTune } from '../radio-watcher/radio-pip.util';
import { MondeSkinPickerComponent } from '../shared/monde-skin-picker.component';
import { MondeSkinController } from '../shared/monde-skin.controller';
import { MONDE_SKIN_HOST } from '../shared/monde-skin-host';

interface YoutubeRegionOption {
  code: string;
  label: string;
}

type YoutubeSortKey = 'relevance' | 'date' | 'views' | 'duration' | 'title' | 'artist' | 'song' | 'channel';
type YoutubeSortDir = 'asc' | 'desc';
type YoutubeListMode = 'catalog' | 'favorites';

@Component({
  selector: 'app-youtube-watcher',
  standalone: true,
  imports: [MondeSkinPickerComponent, CommonModule, FormsModule, TranslateModule, NgbModule, VideoshowModalComponent, YoutubeEqualizerModalComponent, NowTickerComponent],
  providers: [EvenementsService],
  templateUrl: './youtube-watcher.component.html',
  styleUrls: ['./youtube-watcher.component.css'],
  host: { ...MONDE_SKIN_HOST, class: 'pat-skin-host pat-family-page' }
})
export class YoutubeWatcherComponent implements OnInit, OnDestroy {
  readonly skin = new MondeSkinController();
  readonly types: YoutubeItemKind[] = ['video', 'playlist', 'channel'];
  readonly sortKeys: YoutubeSortKey[] = ['relevance', 'date', 'views', 'duration', 'title', 'artist', 'song', 'channel'];
  readonly regions: YoutubeRegionOption[] = [
    { code: 'FR', label: 'France' },
    { code: 'BE', label: 'Belgique' },
    { code: 'CH', label: 'Suisse' },
    { code: 'CA', label: 'Canada' },
    { code: 'US', label: 'United States' },
    { code: 'GB', label: 'United Kingdom' },
    { code: 'DE', label: 'Deutschland' },
    { code: 'ES', label: 'España' },
    { code: 'IT', label: 'Italia' },
    { code: 'PT', label: 'Portugal' },
    { code: 'NL', label: 'Nederland' },
    { code: 'BR', label: 'Brasil' },
    { code: 'JP', label: '日本' },
    { code: 'IN', label: 'भारत' },
    { code: 'KR', label: '한국' },
    { code: 'IL', label: 'ישראל' },
    { code: 'SA', label: 'السعودية' },
    { code: 'GR', label: 'Ελλάδα' },
    { code: 'RU', label: 'Россия' },
    { code: 'CN', label: '中国' }
  ];

  /** YouTube Data API video category ids (only meaningful for type=video). */
  readonly categories: ReadonlyArray<{ id: string; key: string }> = [
    { id: '10', key: 'MUSIC' },
    { id: '20', key: 'GAMING' },
    { id: '17', key: 'SPORTS' },
    { id: '25', key: 'NEWS' },
    { id: '1', key: 'FILM' },
    { id: '24', key: 'ENTERTAINMENT' },
    { id: '23', key: 'COMEDY' },
    { id: '27', key: 'EDUCATION' },
    { id: '28', key: 'SCIENCE' },
    { id: '26', key: 'HOWTO' },
    { id: '19', key: 'TRAVEL' },
    { id: '15', key: 'PETS' },
    { id: '2', key: 'AUTOS' },
    { id: '22', key: 'PEOPLE' }
  ];

  query = '';
  type: YoutubeItemKind = 'video';
  regionCode = 'FR';
  category = '';
  channelId = '';
  channelFilterTitle = '';
  recentSearches: string[] = [];
  recentOpen = false;
  recentActiveIndex = -1;
  items: YoutubeItem[] = [];
  selected: YoutubeItem | null = null;
  embedUrl: SafeResourceUrl | null = null;
  playerOpen = false;
  nextPageToken: string | null = null;
  resultKind: 'search' | 'popular' | string = 'popular';
  total = 0;
  listMode: YoutubeListMode = 'catalog';
  favorites: YoutubeItem[] = [];
  favoriteKeys = new Set<string>();
  favoriteBusyKey = '';
  isLoadingFavorites = false;
  favoritesError = '';
  favoritesHint = '';

  searching = false;
  loadingMore = false;
  searched = false;
  similarOpen = false;
  similarLoading = false;
  similarError = '';
  similarName = '';
  similarArtists: DeezerArtist[] = [];
  similarSort: 'relevance' | 'name' | 'fans' = 'relevance';
  similarSortDesc = false;
  similarSortOpen = false;
  readonly similarSortOptions: ReadonlyArray<{ id: 'relevance' | 'name' | 'fans'; key: string }> = [
    { id: 'relevance', key: 'DEEZER.SIMILAR_BY_RELEVANCE' },
    { id: 'name', key: 'DEEZER.SIMILAR_BY_NAME' },
    { id: 'fans', key: 'DEEZER.SIMILAR_BY_FANS' }
  ];
  errorMessage = '';
  missingKey = false;

  tickerEnabled = false;
  private tickerPrefTouched = false;
  sortKey: YoutubeSortKey = 'relevance';
  sortDir: YoutubeSortDir = 'asc';

  /**
   * Mobile landscape: immersive player (CSS + best-effort native fullscreen).
   * HostBinding keeps the iframe covering the viewport if Fullscreen API is blocked.
   */
  @HostBinding('class.yt-landscape-fs') landscapeFullscreen = false;
  /** Desktop/mobile: fill the page by collapsing YouTube chrome and app menus. */
  @HostBinding('class.yt-theater') theaterMode = false;
  @ViewChild('playerFrame') playerFrame?: ElementRef<HTMLElement>;
  @ViewChild('linkToEventModal') linkToEventModal?: TemplateRef<unknown>;
  @ViewChild('recordingsModal') recordingsModal?: TemplateRef<unknown>;
  @ViewChild('videoshowModalComponent') videoshowModalComponent?: VideoshowModalComponent;
  @ViewChild('eqModal') eqModal?: YoutubeEqualizerModalComponent;
  eqLive = false;

  private searchSub?: Subscription;
  private favoritesSub?: Subscription;
  private similarSub?: Subscription;
  private similarForKey = '';
  private readonly similarCache = new Map<string, DeezerArtist[]>();
  private readonly subs: Subscription[] = [];
  private readonly itemSourceOrder = new WeakMap<YoutubeItem, number>();
  private itemSourceSeq = 0;

  private static readonly LANDSCAPE_FS_BODY_CLASS = 'yt-landscape-fs';
  private static readonly THEATER_BODY_CLASS = 'yt-theater';
  private static readonly PAGE_THEME_BODY_CLASS = 'yt-page-theme';
  private static readonly TICKER_STORAGE_KEY = 'pattool.youtube.ticker-enabled';
  private static readonly CONTINUE_STORAGE_KEY = 'pattool.youtube.continue';
  private static readonly LOOP_STORAGE_KEY = 'pattool.youtube.loop-queue';
  private static readonly RECENT_SEARCHES_KEY = 'pattool.youtube.recent-searches';
  private static readonly RECENT_SEARCHES_MAX = 8;

  private landscapeFsUserDismissed = false;
  private landscapeFsNativeRequested = false;
  private landscapeFsNativeActive = false;
  private landscapeFsSuppressDismiss = false;
  private landscapeOrientationMql: MediaQueryList | null = null;
  private readonly onLandscapeOrientationMedia = (): void => this.syncLandscapeFullscreen();
  private readonly onLandscapeFsChange = (): void => this.onLandscapeNativeFullscreenChange();

  linkEventsList: Evenement[] = [];
  linkEventsFilter = '';
  linkEventsTypeFilter = '';
  linkEventsLoading = false;
  linkEventsError = false;
  linkSavingEventId: string | null = null;
  linkFeedbackKey: string | null = null;
  linkFeedbackParams: { name?: string } = {};
  linkFeedbackKind: 'success' | 'error' | null = null;
  readonly linkEventTypeOptions: ReadonlyArray<{ value: string; labelKey: string }> = [
    { value: '11', labelKey: 'EVENTCREATION.TYPE.DOCUMENTS' },
    { value: '12', labelKey: 'EVENTCREATION.TYPE.FICHE' },
    { value: '3', labelKey: 'EVENTCREATION.TYPE.RUN' },
    { value: '6', labelKey: 'EVENTCREATION.TYPE.PARTY' },
    { value: '4', labelKey: 'EVENTCREATION.TYPE.WALK' },
    { value: '10', labelKey: 'EVENTCREATION.TYPE.PHOTOS' },
    { value: '9', labelKey: 'EVENTCREATION.TYPE.RANDO' },
    { value: '2', labelKey: 'EVENTCREATION.TYPE.SKI' },
    { value: '7', labelKey: 'EVENTCREATION.TYPE.VACATION' },
    { value: '5', labelKey: 'EVENTCREATION.TYPE.BIKE' },
    { value: '8', labelKey: 'EVENTCREATION.TYPE.TRAVEL' },
    { value: '1', labelKey: 'EVENTCREATION.TYPE.VTT' },
    { value: '13', labelKey: 'EVENTCREATION.TYPE.WINE' },
    { value: '14', labelKey: 'EVENTCREATION.TYPE.OTHER' },
    { value: '15', labelKey: 'EVENTCREATION.TYPE.VISIT' },
    { value: '16', labelKey: 'EVENTCREATION.TYPE.WORK' },
    { value: '17', labelKey: 'EVENTCREATION.TYPE.FAMILY' },
    { value: '18', labelKey: 'EVENTCREATION.TYPE.CINEMA' },
    { value: '19', labelKey: 'EVENTCREATION.TYPE.MUSIQUE' },
    { value: '20', labelKey: 'EVENTCREATION.TYPE.CUISINE' }
  ];
  linkTarget: YoutubeItem | null = null;
  private linkModalRef: NgbModalRef | null = null;
  private recordingsModalRef: NgbModalRef | null = null;
  private linkEventsStreamSub?: Subscription;
  private linkSaveSub?: Subscription;
  private linkFeedbackTimer?: ReturnType<typeof setTimeout>;
  private scrollTopTimer?: ReturnType<typeof setTimeout>;
  private static readonly LINK_FEEDBACK_AUTO_CLOSE_MS = 1800;
  private videoshowRestorePip = false;

  playbackCurrentSec = 0;
  playbackDurationSec = 0;
  playAllActive = false;
  playbackPaused = false;
  /** Off by default. When on, the current video keeps playing on other PatTool pages. */
  continueOnNavigate = false;
  /** Video already playing in the float; the next list load must not restart it. */
  private preservePlaybackId = '';
  /** Android playback service stays up for the whole video, playlist or play-all queue. */
  private screenHold = false;
  /** Pause asked by the listener, not by the screen turning off. */
  private userHold = false;
  private sleepKickTimer: ReturnType<typeof setTimeout> | null = null;
  private videoSwipeOn = false;
  private videoSwipeX = 0;
  private videoSwipeY = 0;
  private audioSessionClaimed = false;
  /** The message handler already advanced the queue; the later frame must not do it again. */
  private endedHandledSync = false;
  private readonly onScreenPower = (): void => this.keepScreenAwake();
  recordings: TvRecording[] = [];
  recordingsError = '';
  recordingsLoading = false;
  playingRecording: TvRecording | null = null;
  playingRecordingUrl = '';
  playingRecordingSafeUrl: SafeResourceUrl | null = null;
  clipLoading = false;
  recordingStatus: TvRecordingStatus | null = null;
  recordingStatusLoaded = false;
  clientRecordingActive = false;
  recordingElapsedSec = 0;
  recordingBytes = 0;
  recordingBusy = false;
  recordErrorKey = '';
  recordDurationSec = 0;
  downloadingRecordingId = '';
  readonly recordDurationOptions = [
    { sec: 0, labelKey: 'YOUTUBE.RECORD_UNTIL_STOP' },
    { sec: 60, labelKey: 'TV.RECORD_DUR_1M' },
    { sec: 300, labelKey: 'TV.RECORD_DUR_5M' },
    { sec: 600, labelKey: 'TV.RECORD_DUR_10M' },
    { sec: 900, labelKey: 'TV.RECORD_DUR_15M' },
    { sec: 1800, labelKey: 'TV.RECORD_DUR_30M' }
  ];
  @ViewChild('clipPlayer') clipPlayer?: ElementRef<HTMLVideoElement>;
  private clipVideoEl: HTMLVideoElement | null = null;
  private clipObjectUrl = '';
  private clipAutoplayDone = false;
  private clipTeardown = false;
  private mediaRecorder: MediaRecorder | null = null;
  private recordedChunks: Blob[] = [];
  private displayStream: MediaStream | null = null;
  private recordTrackEnded: (() => void) | null = null;
  private recordOutputStream: MediaStream | null = null;
  private recordCropVideo: HTMLVideoElement | null = null;
  private recordCropRaf?: number;
  private clientRecordStartedAt = 0;
  private clientRecordItem: YoutubeItem | null = null;
  private recordAutoStopTimer?: ReturnType<typeof setTimeout>;
  private recordStatsTimer?: ReturnType<typeof setInterval>;
  private recordFinalizing = false;
  private recordDidFinalize = false;
  private destroyed = false;
  private ytApiListening = false;
  private readonly youtubeQualityPin = new YoutubeQualityPin();
  private ytProgressTimer?: ReturnType<typeof setInterval>;
  /** Coalesced YouTube infoDelivery sample. Applied once per frame so it never mutates bindings mid-check. */
  private ytProgressRaf = 0;
  private pendingPlaybackCurrent?: number;
  private pendingPlaybackDuration?: number;
  private pendingPlayerState?: number;
  private ignoreQueueEndedUntil = 0;
  /** Consecutive unavailable queue items; stops play-all once the whole queue failed. */
  private queueUnavailableStreak = 0;
  private readonly artistSongCache = new WeakMap<YoutubeItem, { artist: string; song: string }>();
  /** Restart play-all from the first item once the last one has finished. */
  loopQueue = this.readLoopPreference();
  private embedGeneration = 0;
  private landscapeSyncTimer?: ReturnType<typeof setTimeout>;
  private landscapeSuppressTimer?: ReturnType<typeof setTimeout>;
  private scrollTopRaf?: number;
  private scrollTopFollowTimer?: ReturnType<typeof setTimeout>;
  private recentBlurTimer?: ReturnType<typeof setTimeout>;
  private readonly onWindowYtMessage = (event: MessageEvent): void => {
    this.onYoutubeProgressMessage(event);
  };

  constructor(
    private api: ApiService,
    private youtubePlayer: YoutubePlayerService,
    private translate: TranslateService,
    private sanitizer: DomSanitizer,
    private route: ActivatedRoute,
    private router: Router,
    private evenementsService: EvenementsService,
    private membersService: MembersService,
    private keycloak: KeycloakService,
    private modalService: NgbModal,
    private ngZone: NgZone,
    private host: ElementRef<HTMLElement>,
    private cdr: ChangeDetectorRef,
    readonly equalizer: YoutubeEqualizerService
  ) {}

  ngOnInit(): void {
    this.skin.start();
    window.addEventListener('patradiotransport', this.onBluetoothTune);
    window.addEventListener('patradioscreen', this.onScreenPower);
    document.addEventListener('visibilitychange', this.onScreenPower);
    const params = this.route.snapshot.queryParamMap;
    this.regionCode = this.normalizeRegion(
      params.get('region') || this.regionFromUiLang(this.translate.currentLang)
    );
    this.type = this.normalizeType(params.get('type'));
    this.category = this.normalizeCategory(params.get('cat'));
    this.query = (params.get('q') || '').trim();
    this.channelId = (params.get('channel') || '').trim();
    this.tickerEnabled = this.readTickerPreference();
    this.loadTickerPreference();
    this.continueOnNavigate = this.readContinuePreference();
    this.subs.push(
      this.router.events
        .pipe(filter((e): e is NavigationStart => e instanceof NavigationStart))
        .subscribe((e) => {
          const next = (e.url || '').toLowerCase();
          if (next.includes('/tools/youtube')) {
            return;
          }
          this.handOffContinue();
        })
    );
    this.recentSearches = this.readRecentSearches();
    this.sortKey = this.normalizeSort(params.get('sort'));
    this.sortDir = this.normalizeSortDir(params.get('dir'), this.sortKey);

    this.subs.push(
      this.equalizer.sourceKind$.subscribe((kind) => {
        this.eqLive = kind !== 'none';
      })
    );

    this.subs.push(
      this.youtubePlayer.state$.subscribe((s) => {
        this.playerOpen = s.open;
        if (s.open) {
          this.stopYoutubeProgressWatch();
          this.exitTheater();
        }
        if (s.item) {
          this.selected = this.decodeYoutubeItem(s.item);
        }
        this.syncTheater();
        this.syncLandscapeFullscreen();
      })
    );

    this.subs.push(
      this.youtubePlayer.ended$.subscribe(() => {
        this.ngZone.run(() => this.onQueueVideoEnded());
      })
    );

    this.subs.push(
      this.youtubePlayer.unavailable$.subscribe(() => {
        this.ngZone.run(() => this.onQueueVideoUnavailable());
      })
    );

    this.subs.push(
      this.youtubePlayer.paused$.subscribe((paused) => {
        if (this.playerOpen) {
          this.playbackPaused = paused;
        }
      })
    );

    document.body.classList.add(YoutubeWatcherComponent.PAGE_THEME_BODY_CLASS);
    this.setupLandscapeFullscreenWatchers();
    this.syncLandscapeFullscreen();
    this.ngZone.runOutsideAngular(() => {
      window.addEventListener('message', this.onWindowYtMessage);
    });
    this.adoptFloatingPlayback();
    this.loadRecordingCapability();
    if (this.isLoggedIn) {
      this.loadRecordings();
      this.loadFavorites();
    }

    if (this.query || this.channelId) {
      this.runSearch(params.get('id'));
    } else {
      this.loadPopular(params.get('id'));
    }
  }

  ngOnDestroy(): void {
    this.skin.stop();
    this.destroyed = true;
    window.removeEventListener('patradiotransport', this.onBluetoothTune);
    window.removeEventListener('patradioscreen', this.onScreenPower);
    document.removeEventListener('visibilitychange', this.onScreenPower);
    this.searchSub?.unsubscribe();
    this.favoritesSub?.unsubscribe();
    this.similarSub?.unsubscribe();
    this.subs.forEach((s) => s.unsubscribe());
    if (typeof window !== 'undefined') {
      window.removeEventListener('message', this.onWindowYtMessage);
    }
    this.teardownLandscapeFullscreenWatchers();
    this.exitTheater();
    this.exitLandscapeFullscreen(false);
    document.body.classList.remove(YoutubeWatcherComponent.PAGE_THEME_BODY_CLASS);
    this.closeLinkToEventModal();
    this.closeRecordingsModal();
    this.linkEventsStreamSub?.unsubscribe();
    this.linkSaveSub?.unsubscribe();
    if (this.linkFeedbackTimer !== undefined) {
      clearTimeout(this.linkFeedbackTimer);
      this.linkFeedbackTimer = undefined;
    }
    this.clearLandscapeTimers();
    this.clearSleepKick();
    this.clearScrollTopTimers();
    if (this.recentBlurTimer !== undefined) {
      clearTimeout(this.recentBlurTimer);
      this.recentBlurTimer = undefined;
    }
    this.handOffContinue();
    this.unloadPageEmbed();
    this.stopPlayAll();
    if (!this.playerOpen) {
      this.releaseScreenHold();
    }
    this.abortClientRecording(false);
    this.stopClipPlayback();
    this.equalizer.stopTabCapture();
  }

  onQueryChanged(): void {
    this.clearChannelFilter();
    this.recentActiveIndex = -1;
    this.recentOpen = this.filteredRecentSearches().length > 0;
  }

  onQueryFocus(): void {
    if (this.recentBlurTimer !== undefined) {
      clearTimeout(this.recentBlurTimer);
      this.recentBlurTimer = undefined;
    }
    this.recentOpen = this.filteredRecentSearches().length > 0;
  }

  onQueryBlur(): void {
    if (this.recentBlurTimer !== undefined) {
      clearTimeout(this.recentBlurTimer);
    }
    this.recentBlurTimer = setTimeout(() => {
      this.recentBlurTimer = undefined;
      if (!this.destroyed) {
        this.recentOpen = false;
        this.recentActiveIndex = -1;
      }
    }, 120);
  }

  filteredRecentSearches(): string[] {
    const q = this.query.trim().toLowerCase();
    if (!q) {
      return this.recentSearches;
    }
    return this.recentSearches.filter(
      (term) => term.toLowerCase().includes(q) && term.toLowerCase() !== q
    );
  }

  applyRecentSearch(term: string): void {
    const value = (term || '').trim();
    if (!value) {
      return;
    }
    this.query = value;
    this.recentOpen = false;
    this.recentActiveIndex = -1;
    this.clearChannelFilter();
    this.runSearch();
  }

  removeRecentSearch(term: string, event?: Event): void {
    event?.preventDefault();
    event?.stopPropagation();
    this.recentSearches = this.recentSearches.filter((item) => item !== term);
    this.writeRecentSearches(this.recentSearches);
    this.recentOpen = this.filteredRecentSearches().length > 0;
    if (this.recentActiveIndex >= this.filteredRecentSearches().length) {
      this.recentActiveIndex = this.filteredRecentSearches().length - 1;
    }
  }

  onQueryKeydown(event: KeyboardEvent): void {
    const list = this.filteredRecentSearches();
    if (event.key === 'Escape') {
      this.recentOpen = false;
      this.recentActiveIndex = -1;
      return;
    }
    if (event.key === 'ArrowDown') {
      if (!list.length) {
        return;
      }
      event.preventDefault();
      this.recentOpen = true;
      this.recentActiveIndex = Math.min(this.recentActiveIndex + 1, list.length - 1);
      if (this.recentActiveIndex < 0) {
        this.recentActiveIndex = 0;
      }
      return;
    }
    if (event.key === 'ArrowUp') {
      if (!this.recentOpen || !list.length) {
        return;
      }
      event.preventDefault();
      this.recentActiveIndex = this.recentActiveIndex <= 0 ? -1 : this.recentActiveIndex - 1;
      return;
    }
    if (event.key === 'Enter' && this.recentOpen && this.recentActiveIndex >= 0 && list[this.recentActiveIndex]) {
      event.preventDefault();
      this.applyRecentSearch(list[this.recentActiveIndex]);
    }
  }

  onTypeChanged(value: YoutubeItemKind | string): void {
    this.type = this.normalizeType(typeof value === 'string' ? value : String(value));
    if (this.type === 'channel') {
      this.clearChannelFilter();
    }
  }

  onCategoryChanged(value: string): void {
    this.category = this.normalizeCategory(value);
    this.listMode = 'catalog';
    this.stopPlayAll();
    if (this.query.trim() || this.channelId) {
      this.runSearch();
    } else {
      this.syncUrl();
      this.loadPopular();
    }
  }

  private sortedCategoriesCache: { lang: string; list: ReadonlyArray<{ id: string; key: string; label: string }> } | null = null;

  sortedCategories(): ReadonlyArray<{ id: string; key: string; label: string }> {
    const lang = this.translate.currentLang || this.translate.defaultLang || 'fr';
    const cached = this.sortedCategoriesCache;
    if (cached && cached.lang === lang && cached.list.every((c) => c.label !== `YOUTUBE.CATEGORY_${c.key}`)) {
      return cached.list;
    }
    const list = this.categories
      .map((c) => ({ ...c, label: this.translate.instant(`YOUTUBE.CATEGORY_${c.key}`) as string }))
      .sort((a, b) => a.label.localeCompare(b.label, lang, { sensitivity: 'base' }));
    this.sortedCategoriesCache = { lang, list };
    return list;
  }

  private normalizeCategory(value: string | null | undefined): string {
    const id = (value || '').trim();
    return this.categories.some((c) => c.id === id) ? id : '';
  }

  /** Category filter sent to the API; YouTube only supports it for video searches. */
  private apiCategory(): string | undefined {
    return this.type === 'video' && this.category ? this.category : undefined;
  }

  get canSubmitSearch(): boolean {
    if (this.query.trim()) {
      return true;
    }
    return !!this.channelId && (this.type === 'video' || this.type === 'playlist');
  }

  get needsTypeQuery(): boolean {
    return this.type !== 'video' && !this.query.trim() && !(this.channelId && this.type === 'playlist');
  }

  channelFilterLabelKey(): string {
    return this.type === 'playlist' ? 'YOUTUBE.CHANNEL_FILTER_PLAYLISTS' : 'YOUTUBE.CHANNEL_FILTER';
  }

  contextVisible(): boolean {
    return !!this.selected || this.searched || !!this.channelId;
  }

  contextLabelKey(): string {
    if (this.selected) {
      return this.playingContextKey();
    }
    return this.listContextKey();
  }

  playingContextKey(): string {
    if (this.playingRecording) {
      return 'YOUTUBE.CONTEXT_CLIP';
    }
    const kind = this.selected?.kind || 'video';
    if (kind === 'playlist') {
      return this.channelId ? 'YOUTUBE.CONTEXT_CHANNEL_PLAYLIST' : 'YOUTUBE.CONTEXT_PLAYLIST_VIDEO';
    }
    if (kind === 'channel') {
      return 'YOUTUBE.CONTEXT_CHANNEL';
    }
    if (this.channelId) {
      return 'YOUTUBE.CONTEXT_CHANNEL_VIDEO';
    }
    return 'YOUTUBE.CONTEXT_VIDEO';
  }

  listContextKey(): string {
    if (this.listMode === 'favorites') {
      return 'YOUTUBE.TAB_FAVORITES';
    }
    if (this.resultKind === 'popular' && !this.query.trim() && !this.channelId) {
      return 'YOUTUBE.POPULAR';
    }
    if (this.channelId) {
      return this.channelFilterLabelKey();
    }
    if (this.type === 'playlist') {
      return 'YOUTUBE.TYPE_PLAYLIST';
    }
    if (this.type === 'channel') {
      return 'YOUTUBE.TYPE_CHANNEL';
    }
    return 'YOUTUBE.TYPE_VIDEO';
  }

  contextKind(): YoutubeItemKind {
    const kind = this.selected?.kind || this.type;
    if (kind === 'playlist' || kind === 'channel') {
      return kind;
    }
    return 'video';
  }

  contextIconClass(): string {
    if (this.playingRecording) {
      return 'fa fa-film';
    }
    switch (this.contextKind()) {
      case 'playlist':
        return 'fa fa-list';
      case 'channel':
        return 'fa fa-user-circle';
      default:
        return 'fa fa-play-circle';
    }
  }

  contextName(): string {
    if (this.playingRecording) {
      return (this.playingRecording.channelName || '').trim();
    }
    if (this.selected?.kind === 'playlist') {
      return (this.selected.title || '').trim();
    }
    if (this.channelId) {
      return (this.channelFilterTitle || this.selected?.channelTitle || '').trim();
    }
    if (this.selected?.kind === 'channel') {
      return (this.selected.title || '').trim();
    }
    return '';
  }

  private clearChannelFilter(): void {
    this.channelId = '';
    this.channelFilterTitle = '';
  }

  get isLoggedIn(): boolean {
    return this.keycloak.isLoggedIn();
  }

  get displayedItems(): YoutubeItem[] {
    return this.listMode === 'favorites' ? this.favorites : this.items;
  }

  get showResultsHead(): boolean {
    return this.listMode === 'favorites' || this.searched || this.searching;
  }

  favoriteKey(item: YoutubeItem | null | undefined): string {
    if (!item?.id) {
      return '';
    }
    return `${item.kind || 'video'}|${item.id}`;
  }

  isFavorite(item: YoutubeItem | null | undefined): boolean {
    const key = this.favoriteKey(item);
    return !!key && this.favoriteKeys.has(key);
  }

  setListMode(mode: YoutubeListMode): void {
    if (this.listMode === mode) {
      return;
    }
    this.listMode = mode;
    this.favoritesHint = '';
    this.stopPlayAll();
    if (mode === 'favorites') {
      if (!this.isLoggedIn) {
        this.favoritesHint = 'YOUTUBE.FAVORITES_LOGIN';
        return;
      }
      if (!this.favorites.length && !this.isLoadingFavorites) {
        this.loadFavorites();
      } else {
        this.sortItems();
      }
      return;
    }
    if (!this.items.length && !this.searching) {
      this.loadPopular();
    }
  }

  toggleFavorite(item: YoutubeItem | null | undefined, event?: Event): void {
    event?.stopPropagation();
    if (!item?.id) {
      return;
    }
    if (!this.isLoggedIn) {
      this.favoritesHint = 'YOUTUBE.FAVORITES_LOGIN';
      this.listMode = 'favorites';
      return;
    }
    const key = this.favoriteKey(item);
    if (!key || this.favoriteBusyKey) {
      return;
    }
    this.favoritesHint = '';
    this.favoritesError = '';
    this.favoriteBusyKey = key;
    const removing = this.isFavorite(item);
    const req$ = removing
      ? this.api.removeYoutubeFavorite(item.id, item.kind || 'video')
      : this.api.addYoutubeFavorite(item);
    req$.subscribe({
      next: (fav) => {
        if (this.destroyed) {
          return;
        }
        this.applyFavorites(fav?.items || []);
        this.favoriteBusyKey = this.favoriteBusyKey === key ? '' : this.favoriteBusyKey;
      },
      error: () => {
        if (this.destroyed) {
          return;
        }
        this.favoritesError = 'YOUTUBE.ERR_FAVORITES_SAVE';
        this.favoriteBusyKey = this.favoriteBusyKey === key ? '' : this.favoriteBusyKey;
      }
    });
  }

  get supportsBrowserRecording(): boolean {
    return (
      typeof MediaRecorder !== 'undefined' &&
      typeof navigator !== 'undefined' &&
      !!navigator.mediaDevices?.getDisplayMedia
    );
  }

  get recordingAvailable(): boolean {
    if (!this.supportsBrowserRecording) {
      return false;
    }
    if (this.recordingStatusLoaded && this.recordingStatus?.enabled === false) {
      return false;
    }
    return true;
  }

  get recordButtonTitleKey(): string {
    if (!this.isLoggedIn) {
      return 'TV.RECORD_LOGIN';
    }
    if (!this.recordingAvailable) {
      return 'TV.ERR_RECORD_UNAVAILABLE';
    }
    return 'YOUTUBE.RECORD';
  }

  get recordingMaxUploadBytes(): number {
    const fromStatus = this.recordingStatus?.maxUploadBytes;
    if (typeof fromStatus === 'number' && fromStatus > 0) {
      return fromStatus;
    }
    return 800 * 1024 * 1024;
  }

  get recordingNearSizeLimit(): boolean {
    const max = this.recordingMaxUploadBytes;
    return max > 0 && this.recordingBytes >= max * 0.9;
  }

  get youtubeRecordings(): TvRecording[] {
    return this.recordings.filter((rec) => this.isYoutubeRecording(rec) && rec.ownedByMe === true);
  }

  get recordingStopping(): boolean {
    return this.recordFinalizing;
  }

  get showYoutubeStage(): boolean {
    if (this.playingRecording || this.clipLoading) {
      return true;
    }
    return !!this.selected && !!this.embedUrl && this.selected.kind !== 'channel';
  }

  /** True when the grouped action panel (beside the player or in the floating banner) is on screen. */
  get actionsPanelVisible(): boolean {
    return (this.showYoutubeStage && !this.playerOpen) || (this.playerOpen && !!this.selected);
  }

  get showQueueInPanel(): boolean {
    return this.actionsPanelVisible && !this.playingRecording;
  }

  canRecordNow(): boolean {
    return !!this.selected && !!this.embedUrl && !this.playerOpen && this.selected.kind !== 'channel';
  }

  async startRecording(event?: Event): Promise<void> {
    event?.preventDefault();
    event?.stopPropagation();
    this.equalizer.stopTabCapture();
    this.recordErrorKey = '';
    if (!this.isLoggedIn) {
      this.recordErrorKey = 'TV.RECORD_LOGIN';
      return;
    }
    if (!this.recordingAvailable || this.recordingBusy || this.clientRecordingActive || !this.canRecordNow()) {
      if (!this.recordingAvailable) {
        this.recordErrorKey = 'TV.ERR_RECORD_UNAVAILABLE';
      }
      return;
    }
    const item = this.selected;
    if (!item?.id) {
      return;
    }
    let stream: MediaStream;
    try {
      const captureOpts: DisplayMediaStreamOptions & {
        preferCurrentTab?: boolean;
        selfBrowserSurface?: string;
        surfaceSwitching?: string;
        monitorTypeSurfaces?: string;
        systemAudio?: string;
      } = {
        video: { frameRate: 25, displaySurface: 'browser' } as MediaTrackConstraints,
        audio: true,
        preferCurrentTab: true,
        selfBrowserSurface: 'include',
        surfaceSwitching: 'exclude',
        monitorTypeSurfaces: 'exclude',
        systemAudio: 'include'
      };
      const rawStream = await navigator.mediaDevices.getDisplayMedia(captureOpts);
      this.displayStream = rawStream;
      stream = await this.cropDisplayStreamToVideoArea(rawStream);
      this.recordOutputStream = stream === rawStream ? null : stream;
    } catch {
      this.releaseRecordingCapture();
      this.recordErrorKey = 'YOUTUBE.ERR_RECORD_SHARE';
      return;
    }
    if (this.destroyed || !this.canRecordNow()) {
      this.releaseRecordingCapture();
      stream.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {
          /* ignore */
        }
      });
      return;
    }
    const mimeType = this.pickRecorderMimeType();
    try {
      this.recordedChunks = [];
      this.mediaRecorder = mimeType
        ? new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 2_500_000 })
        : new MediaRecorder(stream, { videoBitsPerSecond: 2_500_000 });
    } catch {
      this.releaseRecordingCapture();
      stream.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {
          /* ignore */
        }
      });
      this.recordErrorKey = 'TV.ERR_RECORD_UNAVAILABLE';
      return;
    }
    const track = this.displayStream?.getVideoTracks()[0];
    if (track) {
      this.recordTrackEnded = () => {
        if (this.clientRecordingActive && !this.recordFinalizing) {
          this.stopActiveRecording();
        }
      };
      track.addEventListener('ended', this.recordTrackEnded);
    }
    this.mediaRecorder.ondataavailable = (ev: BlobEvent) => {
      if (ev.data && ev.data.size > 0) {
        this.recordedChunks.push(ev.data);
        this.recordingBytes += ev.data.size;
        if (this.recordingBytes >= this.recordingMaxUploadBytes) {
          this.stopActiveRecording();
        }
      }
    };
    this.mediaRecorder.onerror = () => {
      if (this.clientRecordingActive && !this.recordFinalizing) {
        this.stopActiveRecording();
      }
    };
    this.mediaRecorder.onstop = () => this.finalizeClientRecording();
    this.clientRecordItem = { ...item };
    this.clientRecordStartedAt = Date.now();
    this.clientRecordingActive = true;
    this.recordFinalizing = false;
    this.recordDidFinalize = false;
    this.recordingElapsedSec = 0;
    this.recordingBytes = 0;
    this.mediaRecorder.start(1000);
    this.startRecordStatsTick();
    if (this.recordAutoStopTimer !== undefined) {
      clearTimeout(this.recordAutoStopTimer);
    }
    if (this.recordDurationSec > 0) {
      this.recordAutoStopTimer = setTimeout(() => {
        this.recordAutoStopTimer = undefined;
        if (this.clientRecordingActive) {
          this.stopActiveRecording();
        }
      }, Math.max(5, this.recordDurationSec) * 1000);
    }
  }

  stopActiveRecording(event?: Event): void {
    event?.preventDefault();
    event?.stopPropagation();
    if (!this.clientRecordingActive || this.recordFinalizing) {
      return;
    }
    this.recordFinalizing = true;
    this.recordingBusy = true;
    this.stopRecordStatsTick();
    if (this.recordAutoStopTimer !== undefined) {
      clearTimeout(this.recordAutoStopTimer);
      this.recordAutoStopTimer = undefined;
    }
    const recorder = this.mediaRecorder;
    if (!recorder) {
      this.finalizeClientRecording();
      return;
    }
    try {
      if (recorder.state !== 'inactive') {
        recorder.stop();
      } else {
        this.finalizeClientRecording();
      }
    } catch {
      this.finalizeClientRecording();
    }
  }

  playRecording(rec: TvRecording, event?: Event): void {
    event?.preventDefault();
    event?.stopPropagation();
    if (rec.status !== 'DONE') {
      return;
    }
    if (this.playingRecording?.id === rec.id && this.playingRecordingSafeUrl) {
      this.stopClipPlayback();
      return;
    }
    this.startClipPlayback(rec);
  }

  private dismissRecordingsModal(): void {
    try {
      this.recordingsModalRef?.dismiss();
    } catch {
      /* already closed */
    }
    this.recordingsModalRef = null;
  }

  onClipVideoReady(video: HTMLVideoElement): void {
    this.clipVideoEl = video;
    if (this.youtubeEqFromPage) {
      this.equalizer.engageMedia(video);
    }
    this.clipLoading = false;
    if (this.clipAutoplayDone) {
      return;
    }
    this.clipAutoplayDone = true;
    const title = (this.playingRecording?.channelName || this.playingRecording?.fileName || 'YouTube').trim();
    video.setAttribute('data-pat-media-title', title);
    video.setAttribute('data-pat-media-artist', (this.playingRecording?.channelName || '').trim());
    video.setAttribute('data-pat-media-album', 'YouTube');
    video.title = title;
    const attempt = (muted: boolean) => {
      video.muted = muted;
      const play = video.play();
      if (play && typeof play.then === 'function') {
        play.catch((err: unknown) => {
          const name =
            err && typeof err === 'object' && 'name' in err ? String((err as { name: string }).name) : '';
          if (name === 'NotAllowedError' && !muted) {
            attempt(true);
          }
        });
      }
    };
    attempt(false);
  }

  onClipVideoError(): void {
    if (this.clipTeardown || !this.playingRecording) {
      return;
    }
    this.clipLoading = false;
    this.recordingsError = 'TV.ERR_RECORD_PLAY';
  }

  stopClipPlayback(): void {
    this.clipTeardown = true;
    const video = this.clipVideoEl || this.clipPlayer?.nativeElement;
    this.equalizer.detachMediaElement(video);
    if (video) {
      try {
        video.dataset['patUserPaused'] = '1';
        video.pause();
        video.removeAttribute('src');
      } catch {
        /* ignore */
      }
    }
    this.revokeClipObjectUrl();
    this.playingRecording = null;
    this.playingRecordingUrl = '';
    this.playingRecordingSafeUrl = null;
    this.clipVideoEl = null;
    this.clipLoading = false;
    this.clipAutoplayDone = false;
    this.clipTeardown = false;
  }

  private startClipPlayback(rec: TvRecording): void {
    this.stopClipPlayback();
    this.playingRecording = rec;
    this.clipLoading = true;
    this.clipAutoplayDone = false;
    this.recordingsError = '';
    if (this.playerOpen) {
      this.youtubePlayer.close();
    }
    this.dismissRecordingsModal();
    this.userHold = true;
    this.releaseScreenHold();
    this.sendYoutubeCommand('pauseVideo');
    this.playbackPaused = true;
    this.scrollPageToTop();
    this.cdr.detectChanges();
    this.api.downloadTvRecordingBlob(rec).subscribe({
      next: (blob) => {
        if (this.destroyed || this.playingRecording?.id !== rec.id) {
          return;
        }
        this.revokeClipObjectUrl();
        const typed = blob.type ? blob : new Blob([blob], { type: 'video/webm' });
        this.clipObjectUrl = URL.createObjectURL(typed);
        this.playingRecordingUrl = this.clipObjectUrl;
        this.playingRecordingSafeUrl = this.sanitizer.bypassSecurityTrustResourceUrl(this.clipObjectUrl);
        this.clipLoading = false;
        this.cdr.detectChanges();
      },
      error: () => {
        if (this.playingRecording?.id !== rec.id) {
          return;
        }
        this.clipLoading = false;
        this.recordingsError = 'TV.ERR_RECORD_PLAY';
        this.cdr.detectChanges();
      }
    });
  }

  private revokeClipObjectUrl(): void {
    if (this.clipObjectUrl) {
      URL.revokeObjectURL(this.clipObjectUrl);
      this.clipObjectUrl = '';
    }
  }

  downloadRecording(rec: TvRecording, event?: Event): void {
    event?.preventDefault();
    event?.stopPropagation();
    if (!rec?.id || rec.status !== 'DONE' || this.downloadingRecordingId) {
      return;
    }
    this.downloadingRecordingId = rec.id;
    this.recordingsError = '';
    this.api.downloadTvRecordingBlob(rec).subscribe({
      next: (blob) => {
        this.downloadingRecordingId = '';
        const href = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = href;
        a.download = rec.fileName || `${(rec.channelName || 'youtube').replace(/[^\w.-]+/g, '_')}.webm`;
        a.rel = 'noopener';
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(href), 1500);
      },
      error: () => {
        this.downloadingRecordingId = '';
        this.recordingsError = 'TV.ERR_RECORD_DOWNLOAD';
      }
    });
  }

  deleteRecording(rec: TvRecording, event?: Event): void {
    event?.preventDefault();
    event?.stopPropagation();
    if (!rec?.id || this.recordingBusy || rec.ownedByMe === false) {
      return;
    }
    this.recordingBusy = true;
    this.api.deleteTvRecording(rec.id).subscribe({
      next: () => {
        this.recordingBusy = false;
        this.recordings = this.recordings.filter((r) => r.id !== rec.id);
        if (this.playingRecording?.id === rec.id) {
          this.stopClipPlayback();
        }
      },
      error: () => {
        this.recordingBusy = false;
        this.recordingsError = 'TV.ERR_RECORD_DELETE';
      }
    });
  }

  formatRecordingClock(totalSec: number | undefined | null): string {
    const sec = Math.max(0, Math.floor(Number(totalSec) || 0));
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = sec % 60;
    if (h > 0) {
      return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
    }
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }

  formatRecordingSize(bytes: number | undefined | null): string {
    if (bytes == null || bytes <= 0) {
      return '';
    }
    if (bytes < 1024) {
      return `${bytes} B`;
    }
    if (bytes < 1024 * 1024) {
      return `${(bytes / 1024).toFixed(0)} KB`;
    }
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }

  formatRecordingWhen(iso: string | undefined | null): string {
    if (!iso) {
      return '';
    }
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) {
      return '';
    }
    return d.toLocaleString(this.translate.currentLang || 'fr', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit'
    });
  }

  recordingStatusLabelKey(status: string | undefined): string {
    switch (status) {
      case 'PENDING':
        return 'TV.RECORD_STATUS_PENDING';
      case 'RUNNING':
        return 'TV.RECORD_STATUS_RUNNING';
      case 'DONE':
        return 'TV.RECORD_STATUS_DONE';
      case 'FAILED':
        return 'TV.RECORD_STATUS_FAILED';
      case 'CANCELLED':
        return 'TV.RECORD_STATUS_CANCELLED';
      default:
        return 'TV.RECORD_STATUS_UNKNOWN';
    }
  }

  trackByRecordingId(_index: number, rec: TvRecording): string {
    return rec?.id || String(_index);
  }

  openEqualizer(): void {
    this.youtubeEqFromPage = true;
    const clip = this.clipVideoEl || this.clipPlayer?.nativeElement;
    if (clip) {
      this.equalizer.attachMediaElement(clip);
    } else if (!this.clientRecordingActive && this.showYoutubeStage && !this.playingRecording) {
      void this.equalizer.startTabCapture();
    } else {
      void this.equalizer.resume();
    }
    this.eqModal?.open();
  }

  openRecordingsModal(): void {
    if (!this.isLoggedIn || !this.recordingsModal) {
      return;
    }
    this.loadRecordings();
    if (this.recordingsModalRef) {
      return;
    }
    this.recordingsModalRef = this.modalService.open(this.recordingsModal, {
      size: 'lg',
      centered: true,
      scrollable: true,
      windowClass: 'yt-recordings-modal',
      backdropClass: 'yt-recordings-modal-backdrop',
      modalDialogClass: 'yt-recordings-modal-dialog'
    });
    this.recordingsModalRef.dismissed.subscribe(() => this.onRecordingsModalClosed());
    this.recordingsModalRef.closed.subscribe(() => this.onRecordingsModalClosed());
  }

  closeRecordingsModal(): void {
    this.dismissRecordingsModal();
  }

  private onRecordingsModalClosed(): void {
    this.recordingsModalRef = null;
  }

  private loadRecordingCapability(): void {
    this.api.getTvRecordingStatus().subscribe({
      next: (s) => {
        this.recordingStatus = s || null;
        this.recordingStatusLoaded = true;
      },
      error: () => {
        this.recordingStatus = null;
        this.recordingStatusLoaded = false;
      }
    });
  }

  private loadRecordings(): void {
    if (!this.isLoggedIn) {
      this.recordings = [];
      return;
    }
    this.recordingsLoading = true;
    this.recordingsError = '';
    this.api.getTvRecordings().subscribe({
      next: (list) => {
        this.recordings = list || [];
        this.recordingsLoading = false;
      },
      error: () => {
        this.recordingsLoading = false;
        this.recordingsError = 'TV.ERR_RECORDINGS_LOAD';
      }
    });
  }

  private pickRecorderMimeType(): string {
    const candidates = [
      'video/webm;codecs=vp9,opus',
      'video/webm;codecs=vp8,opus',
      'video/webm',
      'video/mp4'
    ];
    for (const type of candidates) {
      if (MediaRecorder.isTypeSupported(type)) {
        return type;
      }
    }
    return '';
  }

  private finalizeClientRecording(): void {
    if (this.recordDidFinalize) {
      return;
    }
    this.recordDidFinalize = true;
    const item = this.clientRecordItem;
    const startedAt = this.clientRecordStartedAt;
    const recorder = this.mediaRecorder;
    const mimeType = recorder?.mimeType || this.pickRecorderMimeType() || 'video/webm';
    const durationSec = Math.max(1, Math.round((Date.now() - (startedAt || Date.now())) / 1000));
    const blob = new Blob(this.recordedChunks, { type: mimeType.split(';')[0] || 'video/webm' });
    this.recordedChunks = [];
    this.mediaRecorder = null;
    this.clientRecordingActive = false;
    this.clientRecordItem = null;
    this.recordingElapsedSec = durationSec;
    this.recordingBytes = blob.size;
    this.releaseRecordingCapture();
    if (!blob.size || blob.size < 1024) {
      this.recordingBusy = false;
      this.recordFinalizing = false;
      this.recordErrorKey = 'TV.ERR_RECORD_START';
      return;
    }
    if (!item?.id) {
      this.recordingBusy = false;
      this.recordFinalizing = false;
      return;
    }
    const ext = mimeType.includes('mp4') ? '.mp4' : '.webm';
    const watchUrl = this.youtubeUrl(item) || `https://www.youtube.com/watch?v=${item.id}`;
    this.api
      .uploadTvRecording(
        blob,
        {
          channelId: item.id,
          channelName: item.title || item.channelTitle || 'YouTube',
          channelLogo: this.thumbUrl(item) || undefined,
          country: 'YT',
          streamUrl: watchUrl,
          durationSec,
          visibility: 'private'
        },
        `yt-${(item.title || 'rec').replace(/[^\w.-]+/g, '_').slice(0, 40)}${ext}`
      )
      .subscribe({
        next: (rec) => {
          this.recordingBusy = false;
          this.recordFinalizing = false;
          if (rec) {
            this.recordings = [rec, ...this.recordings.filter((r) => r.id !== rec.id)];
          }
        },
        error: (err) => {
          this.recordingBusy = false;
          this.recordFinalizing = false;
          const code = err?.error?.error || '';
          if (code === 'file_too_large' || err?.status === 413) {
            this.recordErrorKey = 'TV.ERR_RECORD_TOO_LARGE';
          } else if (code === 'tv_recording_disabled') {
            this.recordErrorKey = 'TV.ERR_RECORD_UNAVAILABLE';
          } else {
            this.recordErrorKey = 'TV.ERR_RECORD_START';
          }
        }
      });
  }

  private abortClientRecording(upload: boolean): void {
    this.stopRecordStatsTick();
    if (this.recordAutoStopTimer !== undefined) {
      clearTimeout(this.recordAutoStopTimer);
      this.recordAutoStopTimer = undefined;
    }
    try {
      if (this.mediaRecorder && this.mediaRecorder.state !== 'inactive') {
        if (upload) {
          this.stopActiveRecording();
          return;
        }
        this.mediaRecorder.onstop = null;
        this.mediaRecorder.onerror = null;
        this.mediaRecorder.ondataavailable = null;
        this.mediaRecorder.stop();
      }
    } catch {
      /* ignore */
    }
    this.mediaRecorder = null;
    this.recordedChunks = [];
    this.clientRecordingActive = false;
    this.clientRecordItem = null;
    this.recordingElapsedSec = 0;
    this.recordingBytes = 0;
    this.recordFinalizing = false;
    this.recordingBusy = false;
    this.releaseRecordingCapture();
  }

  private releaseRecordingCapture(): void {
    this.stopRecordCropLoop();
    const ended = this.recordTrackEnded;
    this.recordTrackEnded = null;
    this.displayStream?.getVideoTracks().forEach((track) => {
      if (ended) {
        track.removeEventListener('ended', ended);
      }
    });
    this.displayStream?.getTracks().forEach((track) => {
      try {
        track.stop();
      } catch {
        /* ignore */
      }
    });
    this.displayStream = null;
    if (this.recordOutputStream) {
      this.recordOutputStream.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {
          /* ignore */
        }
      });
      this.recordOutputStream = null;
    }
  }

  private stopRecordCropLoop(): void {
    if (this.recordCropRaf !== undefined) {
      cancelAnimationFrame(this.recordCropRaf);
      this.recordCropRaf = undefined;
    }
    if (this.recordCropVideo) {
      try {
        this.recordCropVideo.pause();
        this.recordCropVideo.srcObject = null;
      } catch {
        /* ignore */
      }
      this.recordCropVideo = null;
    }
  }

  private async cropDisplayStreamToVideoArea(stream: MediaStream): Promise<MediaStream> {
    const el = this.getYoutubeIframe() || this.playerFrame?.nativeElement || null;
    const videoTrack = stream.getVideoTracks()[0] as
      | (MediaStreamTrack & {
          cropTo?: (target: unknown) => Promise<void>;
          restrictTo?: (target: unknown) => Promise<void>;
        })
      | undefined;
    if (!el || !videoTrack) {
      return stream;
    }
    const win = window as Window & {
      CropTarget?: { fromElement: (node: Element) => Promise<unknown> };
      RestrictionTarget?: { fromElement: (node: Element) => Promise<unknown> };
    };
    if (typeof win.RestrictionTarget?.fromElement === 'function' && typeof videoTrack.restrictTo === 'function') {
      try {
        const target = await win.RestrictionTarget.fromElement(el);
        await videoTrack.restrictTo(target);
        return stream;
      } catch {
        /* Region Capture / canvas fallback */
      }
    }
    if (typeof win.CropTarget?.fromElement === 'function' && typeof videoTrack.cropTo === 'function') {
      try {
        const target = await win.CropTarget.fromElement(el);
        await videoTrack.cropTo(target);
        return stream;
      } catch {
        /* canvas fallback */
      }
    }
    return this.cropDisplayStreamViaCanvas(stream, el);
  }

  private cropDisplayStreamViaCanvas(stream: MediaStream, el: HTMLElement): MediaStream {
    const source = document.createElement('video');
    source.setAttribute('playsinline', '');
    source.muted = true;
    source.playsInline = true;
    source.srcObject = stream;
    void source.play().catch(() => undefined);
    this.recordCropVideo = source;
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return stream;
    }
    const draw = () => {
      this.recordCropRaf = requestAnimationFrame(draw);
      if (source.readyState < 2) {
        return;
      }
      const rect = el.getBoundingClientRect();
      const vw = source.videoWidth;
      const vh = source.videoHeight;
      if (!vw || !vh || rect.width < 2 || rect.height < 2) {
        return;
      }
      const scaleX = vw / Math.max(1, window.innerWidth);
      const scaleY = vh / Math.max(1, window.innerHeight);
      const sx = Math.max(0, rect.left * scaleX);
      const sy = Math.max(0, rect.top * scaleY);
      const sw = Math.min(vw - sx, rect.width * scaleX);
      const sh = Math.min(vh - sy, rect.height * scaleY);
      if (sw < 2 || sh < 2) {
        return;
      }
      const dw = Math.round(sw);
      const dh = Math.round(sh);
      if (canvas.width !== dw || canvas.height !== dh) {
        canvas.width = dw;
        canvas.height = dh;
      }
      ctx.drawImage(source, sx, sy, sw, sh, 0, 0, dw, dh);
    };
    this.ngZone.runOutsideAngular(() => draw());
    const cropped = canvas.captureStream(25);
    stream.getAudioTracks().forEach((track) => cropped.addTrack(track));
    return cropped;
  }

  private startRecordStatsTick(): void {
    this.stopRecordStatsTick();
    this.tickRecordStats();
    this.ngZone.runOutsideAngular(() => {
      this.recordStatsTimer = setInterval(() => {
        this.ngZone.run(() => this.tickRecordStats());
      }, 1000);
    });
  }

  private stopRecordStatsTick(): void {
    if (this.recordStatsTimer !== undefined) {
      clearInterval(this.recordStatsTimer);
      this.recordStatsTimer = undefined;
    }
  }

  private tickRecordStats(): void {
    if (!this.clientRecordingActive || !this.clientRecordStartedAt) {
      return;
    }
    if (this.mediaRecorder && this.mediaRecorder.state === 'inactive' && !this.recordFinalizing) {
      this.stopActiveRecording();
      return;
    }
    this.recordingElapsedSec = Math.max(0, Math.floor((Date.now() - this.clientRecordStartedAt) / 1000));
  }

  private isYoutubeRecording(rec: TvRecording): boolean {
    const url = (rec.streamUrl || '').toLowerCase();
    const country = (rec.country || '').toUpperCase();
    return country === 'YT' || url.includes('youtube.com') || url.includes('youtu.be');
  }

  submitSearch(): void {
    if (!this.canSubmitSearch) {
      return;
    }
    this.listMode = 'catalog';
    this.runSearch();
  }

  clearSearch(): void {
    this.searchSub?.unsubscribe();
    this.query = '';
    this.clearChannelFilter();
    this.type = 'video';
    this.category = '';
    this.items = [];
    this.nextPageToken = null;
    this.searched = false;
    this.errorMessage = '';
    this.searching = false;
    this.loadingMore = false;
    this.resultKind = 'popular';
    this.listMode = 'catalog';
    this.stopPlayAll();
    this.syncUrl();
    this.loadPopular();
  }

  selectItem(item: YoutubeItem): void {
    if (!item?.id) {
      return;
    }
    if (this.clientRecordingActive) {
      this.stopActiveRecording();
    }
    this.stopClipPlayback();
    if (item.kind === 'channel' && item.id) {
      this.stopPlayAll();
      this.channelId = item.id;
      this.channelFilterTitle = (item.title || item.channelTitle || '').trim();
      this.query = '';
      this.type = 'video';
      this.runSearch();
      return;
    }
    if (this.preservePlaybackId && item.id === this.preservePlaybackId) {
      this.preservePlaybackId = '';
      this.selected = this.decodeYoutubeItem(item);
      return;
    }
    this.preservePlaybackId = '';
    this.selected = this.decodeYoutubeItem(item);
    this.ytSoundOnId = '';
    this.resetPlaybackClock(this.selected);
    this.playbackPaused = false;
    if (item.kind !== 'playlist' && this.playingLoopedList()) {
      this.playAllActive = true;
      if (!this.loopQueue) {
        this.setLoopQueue(true);
      }
    }
    if (this.playerOpen) {
      this.embedUrl = null;
      this.stopYoutubeProgressWatch();
      this.youtubePlayer.open(this.selected, { keepMinimized: this.playAllActive });
    } else if (!this.loadInFullscreenEmbed(this.selected)) {
      this.embedUrl = this.buildEmbedUrl(this.selected, true);
    }
    this.holdScreen();
    this.revealPlayerIfHidden();
    void this.syncUrl().then(() => {
      if (!this.destroyed) {
        this.revealPlayerIfHidden();
      }
    });
    this.syncTheater();
    this.scheduleLandscapeSync();
  }

  openInFloatingWindow(): void {
    if (!this.selected) {
      return;
    }
    if (this.clientRecordingActive) {
      this.stopActiveRecording();
    }
    this.exitTheater();
    this.exitLandscapeFullscreen(false);
    this.embedUrl = null;
    this.stopYoutubeProgressWatch();
    this.youtubePlayer.open(this.selected);
  }

  restorePlayer(): void {
    this.youtubePlayer.restore();
  }

  onTickerToggle(): void {
    this.tickerPrefTouched = true;
    this.writeTickerPreference(this.tickerEnabled);
    this.api.setUserTicker('youtube', this.tickerEnabled).subscribe({
      error: () => {
        /* hors connexion : le localStorage suffit */
      }
    });
  }

  onSortKeyChanged(): void {
    this.sortDir = this.defaultSortDir(this.sortKey);
    if (this.listMode !== 'favorites' && (this.query.trim() || this.channelId)) {
      this.runSearch();
      return;
    }
    this.sortItems();
    this.syncUrl();
  }

  toggleSortDir(): void {
    this.sortDir = this.sortDir === 'asc' ? 'desc' : 'asc';
    this.sortItems();
    this.syncUrl();
  }

  get tickerItems(): NowTickerItem[] {
    const item = this.selected;
    if (!item) {
      return [];
    }
    const items: NowTickerItem[] = [];
    const push = (key: string, value: string | null | undefined): void => {
      const text = (value || '').trim();
      if (text) {
        items.push({ key, value: text });
      }
    };
    if (this.isLive(item)) {
      items.push({ value: this.translate.instant('YOUTUBE.TICKER_LIVE') });
    }
    push(this.translate.instant('YOUTUBE.TICKER_NOW'), item.title);
    push(this.translate.instant('YOUTUBE.TICKER_CHANNEL'), item.channelTitle);
    push(this.translate.instant('NOW_TICKER.KIND'), item.kind === 'playlist' ? 'Playlist' : item.kind === 'video' ? '' : item.kind);
    push(this.translate.instant('YOUTUBE.TICKER_DURATION'), this.durationLabel(item.duration));
    push(this.translate.instant('NOW_TICKER.VIEWS'), item.viewCount ? this.viewsLabel(item.viewCount) : '');
    push(this.translate.instant('NOW_TICKER.PUBLISHED'), this.publishedLabel(item.publishedAt));
    push(this.translate.instant('NOW_TICKER.DESCRIPTION'), clipNowTickerText(item.description));
    push(
      this.translate.instant('YOUTUBE.TICKER_MODE'),
      this.translate.instant(this.playerOpen ? 'YOUTUBE.TICKER_MODE_PIP' : 'YOUTUBE.TICKER_MODE_PAGE')
    );
    if (this.playAllActive && this.playAllIndex() >= 0) {
      push(
        this.translate.instant('YOUTUBE.TICKER_PLAY_ALL'),
        this.translate.instant('YOUTUBE.PLAY_ALL_PLAYING', {
          index: this.playAllIndex() + 1,
          count: this.playAllCount()
        })
      );
    }
    return items;
  }

  get canPlayAll(): boolean {
    return this.queueItems().length > 0;
  }

  playAllIndex(): number {
    return this.queueIndexOf(this.selected);
  }

  playAllCount(): number {
    return this.queueItems().length;
  }

  get queuePaused(): boolean {
    if (!this.selected || (!this.embedUrl && !this.playerOpen)) {
      return true;
    }
    return this.playbackPaused;
  }

  setLoopQueue(enabled: boolean): void {
    this.loopQueue = enabled;
    try {
      localStorage.setItem(YoutubeWatcherComponent.LOOP_STORAGE_KEY, enabled ? '1' : '0');
    } catch {
      /* ignore quota / private mode */
    }
  }

  private readLoopPreference(): boolean {
    try {
      return localStorage.getItem(YoutubeWatcherComponent.LOOP_STORAGE_KEY) !== '0';
    } catch {
      return true;
    }
  }

  playQueuePrev(): void {
    const list = this.queueItems();
    if (!list.length) {
      return;
    }
    const idx = this.queueIndexOf(this.selected);
    const prev = list[(idx <= 0 ? list.length : idx) - 1];
    this.playQueueItem(prev);
  }

  playQueueNext(): void {
    const list = this.queueItems();
    if (!list.length) {
      return;
    }
    const idx = this.queueIndexOf(this.selected);
    const next = list[(idx < 0 ? 0 : idx + 1) % list.length];
    this.playQueueItem(next);
  }

  /** Finger on the video. Left goes to the next title, right goes back. */
  onVideoSwipeStart(event: TouchEvent): void {
    if (event.touches.length !== 1 || this.playingRecording) {
      this.videoSwipeOn = false;
      return;
    }
    this.videoSwipeOn = true;
    this.videoSwipeX = event.touches[0].clientX;
    this.videoSwipeY = event.touches[0].clientY;
  }

  onVideoSwipeEnd(event: TouchEvent): void {
    if (!this.videoSwipeOn) {
      return;
    }
    this.videoSwipeOn = false;
    const touch = event.changedTouches[0];
    if (!touch || !this.selected) {
      return;
    }
    const dx = touch.clientX - this.videoSwipeX;
    const dy = touch.clientY - this.videoSwipeY;
    if (Math.abs(dx) < 48 || Math.abs(dx) < Math.abs(dy)) {
      return;
    }
    this.stepFromSwipe(dx < 0 ? 'next' : 'previous');
  }

  onVideoSwipeCancel(): void {
    this.videoSwipeOn = false;
  }

  private stepFromSwipe(action: 'next' | 'previous'): void {
    if (this.selected?.kind === 'playlist') {
      this.handshakeYoutubePlayer();
      this.sendYoutubeCommand(action === 'next' ? 'nextVideo' : 'previousVideo');
      return;
    }
    if (action === 'next') {
      this.playQueueNext();
    } else {
      this.playQueuePrev();
    }
  }

  get similarArtistName(): string {
    return this.selected ? this.artistSong(this.selected).artist.trim() : '';
  }

  get similarThumb(): string | null {
    return this.api.youtubeThumbUrl(this.selected);
  }

  openSimilarArtists(): void {
    const name = this.similarArtistName;
    if (name.length < 2) {
      return;
    }
    const key = this.similarKey(name);
    this.similarOpen = true;
    this.similarName = name;
    this.similarError = '';
    this.similarForKey = key;
    const cached = this.similarCache.get(key);
    if (cached) {
      this.similarArtists = cached;
      this.similarLoading = false;
      return;
    }
    this.similarArtists = [];
    this.similarLoading = true;
    this.similarSub?.unsubscribe();
    this.similarSub = this.api.getDeezerSearch(name, 'artist').subscribe({
      next: (page) => {
        if (this.destroyed || this.similarForKey !== key) {
          return;
        }
        const match = this.matchDeezerArtist(name, page?.artists || []);
        if (!match) {
          this.similarCache.set(key, []);
          this.similarArtists = [];
          this.similarLoading = false;
          return;
        }
        this.similarSub = this.api.getDeezerRelatedArtists(match.id).subscribe({
          next: (artists) => {
            if (this.destroyed || this.similarForKey !== key) {
              return;
            }
            const list = artists || [];
            this.similarCache.set(key, list);
            this.similarArtists = list;
            this.similarLoading = false;
          },
          error: () => this.failSimilar(key)
        });
      },
      error: () => this.failSimilar(key)
    });
  }

  closeSimilarArtists(event?: Event): void {
    event?.stopPropagation();
    this.similarOpen = false;
    this.similarSortOpen = false;
  }

  toggleSimilarSortMenu(event: Event): void {
    event.stopPropagation();
    this.similarSortOpen = !this.similarSortOpen;
  }

  onSimilarModalClick(event: Event): void {
    event.stopPropagation();
    const target = event.target as HTMLElement | null;
    if (!target?.closest('.yt-similar-sort-menu')) {
      this.similarSortOpen = false;
    }
  }

  get similarSortLabelKey(): string {
    return this.similarSortOptions.find((option) => option.id === this.similarSort)?.key || 'DEEZER.SIMILAR_BY_RELEVANCE';
  }

  pickSimilarArtist(artist: DeezerArtist): void {
    const name = (artist.name || '').trim();
    this.closeSimilarArtists();
    if (name.length < 2) {
      return;
    }
    this.query = name;
    this.clearChannelFilter();
    this.listMode = 'catalog';
    this.recentOpen = false;
    this.submitSearch();
  }

  setSimilarSort(value: string): void {
    const sort = value === 'name' || value === 'fans' ? value : 'relevance';
    this.similarSortOpen = false;
    if (sort === this.similarSort) {
      return;
    }
    this.similarSort = sort;
    this.similarSortDesc = sort === 'fans';
  }

  toggleSimilarSortDir(): void {
    if (this.similarSort === 'relevance') {
      return;
    }
    this.similarSortDesc = !this.similarSortDesc;
  }

  get sortedSimilarArtists(): DeezerArtist[] {
    const list = this.similarArtists.slice();
    if (this.similarSort === 'relevance') {
      return list;
    }
    const dir = this.similarSortDesc ? -1 : 1;
    if (this.similarSort === 'fans') {
      list.sort((a, b) => dir * ((a.fanCount || 0) - (b.fanCount || 0)) || this.compareSimilarName(a.name, b.name));
    } else {
      list.sort((a, b) => dir * this.compareSimilarName(a.name, b.name));
    }
    return list;
  }

  get similarSortIcon(): string {
    if (this.similarSort === 'fans') {
      return this.similarSortDesc ? 'fa-sort-amount-desc' : 'fa-sort-amount-asc';
    }
    return this.similarSortDesc ? 'fa-sort-alpha-desc' : 'fa-sort-alpha-asc';
  }

  formatSimilarFans(count: number | null | undefined): string {
    const n = Number(count) || 0;
    if (n >= 1_000_000) {
      return (n / 1_000_000).toFixed(1).replace('.0', '') + ' M';
    }
    if (n >= 1_000) {
      return Math.round(n / 1000) + ' k';
    }
    return n > 0 ? String(n) : '';
  }

  trackSimilarArtist(_index: number, artist: DeezerArtist): number {
    return artist.id;
  }

  private failSimilar(key: string): void {
    if (this.destroyed || this.similarForKey !== key) {
      return;
    }
    this.similarLoading = false;
    this.similarArtists = [];
    this.similarError = 'DEEZER.ERR_LOAD';
  }

  private matchDeezerArtist(name: string, artists: DeezerArtist[]): DeezerArtist | null {
    const key = this.similarKey(name);
    if (!key) {
      return null;
    }
    return artists.find((artist) => this.similarKey(artist.name) === key) || artists[0] || null;
  }

  private similarKey(name: string): string {
    return name
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
  }

  private compareSimilarName(a: string, b: string): number {
    return (a || '').localeCompare(b || '', this.translate.currentLang || 'fr', { sensitivity: 'base' });
  }

  private readonly onBluetoothTune = (event: Event): void => {
    if (this.destroyed || activeScreenKeepAliveOwner() === 'radio') {
      return;
    }
    const action = (event as CustomEvent<string>).detail;
    if (action !== 'next' && action !== 'previous') {
      return;
    }
    if (!claimRadioTune()) {
      return;
    }
    this.skipFromBluetooth(action);
  };

  private skipFromBluetooth(action: 'next' | 'previous'): void {
    const playing = this.selected || this.youtubePlayer.currentItem;
    if (playing?.kind === 'playlist') {
      this.sendPlayerSkip(action);
      return;
    }
    if (this.queueItems().length > 1) {
      if (action === 'next') {
        this.playQueueNext();
      } else {
        this.playQueuePrev();
      }
      return;
    }
    this.sendPlayerSkip(action);
  }

  private sendPlayerSkip(action: 'next' | 'previous'): void {
    if (this.playerOpen) {
      this.youtubePlayer.sendCommand(action);
      return;
    }
    this.handshakeYoutubePlayer();
    this.sendYoutubeCommand(action === 'next' ? 'nextVideo' : 'previousVideo');
  }

  togglePlaybackPause(): void {
    if (!this.selected || (!this.embedUrl && !this.playerOpen)) {
      this.startPlayAll();
      return;
    }
    const pause = !this.queuePaused;
    this.playbackPaused = pause;
    if (pause) {
      this.userHold = true;
      this.markYoutubeUserPause(true);
      this.releaseScreenHold();
    } else {
      this.markYoutubeUserPause(false);
      this.holdScreen();
    }
    if (this.playerOpen) {
      this.youtubePlayer.sendCommand(pause ? 'pause' : 'play');
      return;
    }
    this.handshakeYoutubePlayer();
    this.sendYoutubeCommand(pause ? 'pauseVideo' : 'playVideo');
  }

  togglePlayAll(): void {
    if (this.playAllActive) {
      this.stopPlayAll();
      return;
    }
    this.startPlayAll();
  }

  private startPlayAll(): void {
    const list = this.queueItems();
    if (!list.length) {
      return;
    }
    if (this.playingLoopedList() && !this.loopQueue) {
      this.setLoopQueue(true);
    }
    this.playAllActive = true;
    this.playbackPaused = false;
    this.queueUnavailableStreak = 0;
    const currentIdx = this.queueIndexOf(this.selected);
    if (currentIdx >= 0 && (this.embedUrl || this.playerOpen)) {
      if (
        this.playbackDurationSec > 0 &&
        this.playbackCurrentSec >= this.playbackDurationSec - 0.5
      ) {
        this.onQueueVideoEnded();
      }
      return;
    }
    this.playQueueItem(list[currentIdx >= 0 ? currentIdx : 0]);
  }

  private stopPlayAll(): void {
    this.playAllActive = false;
  }

  private queueItems(): YoutubeItem[] {
    const seen = new Set<string>();
    const out: YoutubeItem[] = [];
    for (const item of this.displayedItems) {
      if (!this.isQueueItem(item)) {
        continue;
      }
      const key = `${item.kind || 'video'}:${item.id}`;
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);
      out.push(item);
    }
    return out;
  }

  private isQueueItem(item: YoutubeItem | null | undefined): boolean {
    if (!item?.id || item.kind === 'channel' || this.isLive(item)) {
      return false;
    }
    return item.kind === 'video' || item.kind === 'playlist' || !item.kind;
  }

  private queueIndexOf(item: YoutubeItem | null | undefined): number {
    if (!item?.id) {
      return -1;
    }
    const kind = item.kind || 'video';
    return this.queueItems().findIndex((it) => it.id === item.id && (it.kind || 'video') === kind);
  }

  private playQueueItem(item: YoutubeItem): void {
    this.ignoreQueueEndedUntil = Date.now() + 1500;
    this.selectItem(item);
  }

  private onQueueVideoEnded(): void {
    if (!this.playAllActive) {
      return;
    }
    if (Date.now() < this.ignoreQueueEndedUntil) {
      return;
    }
    this.queueUnavailableStreak = 0;
    this.playNextQueueItem(true);
  }

  private onQueueVideoUnavailable(): void {
    if (!this.playAllActive) {
      return;
    }
    this.queueUnavailableStreak++;
    if (this.queueUnavailableStreak >= this.queueItems().length) {
      this.stopPlayAll();
      this.releaseScreenHold();
      return;
    }
    this.playNextQueueItem(true);
  }

  private playNextQueueItem(auto = false): void {
    const list = this.queueItems();
    if (!list.length) {
      this.stopPlayAll();
      this.releaseScreenHold();
      return;
    }
    const idx = this.queueIndexOf(this.selected);
    if (auto && !this.loopQueue && idx >= list.length - 1) {
      this.stopPlayAll();
      this.releaseScreenHold();
      return;
    }
    this.holdScreen();
    const next = list[(idx < 0 ? 0 : idx + 1) % list.length];
    this.playQueueItem(next);
  }

  closePlayer(): void {
    const item = this.selected || this.youtubePlayer.currentItem;
    this.youtubePlayer.close();
    this.playerOpen = false;
    if (item) {
      this.selected = item;
      this.embedUrl = this.buildEmbedUrl(item, true);
    }
    this.syncTheater();
    this.scheduleLandscapeSync();
  }

  toggleTheater(): void {
    if (this.theaterMode) {
      this.exitTheater();
      return;
    }
    this.enterTheater();
  }

  exitTheater(): void {
    if (
      !this.theaterMode &&
      !document.body.classList.contains(YoutubeWatcherComponent.THEATER_BODY_CLASS)
    ) {
      return;
    }
    this.theaterMode = false;
    document.body.classList.remove(YoutubeWatcherComponent.THEATER_BODY_CLASS);
  }

  exitImmersivePlayer(markLandscapeDismissed = true): void {
    this.exitTheater();
    if (this.landscapeFullscreen) {
      this.exitLandscapeFullscreen(markLandscapeDismissed);
    }
  }

  @HostListener('document:keydown', ['$event'])
  onTheaterEscape(event: KeyboardEvent): void {
    if (event.key !== 'Escape' || event.defaultPrevented) {
      return;
    }
    if (this.similarOpen) {
      event.preventDefault();
      if (this.similarSortOpen) {
        this.similarSortOpen = false;
        return;
      }
      this.closeSimilarArtists();
      return;
    }
    if (!this.theaterMode) {
      return;
    }
    if (this.linkModalRef || this.recordingsModalRef) {
      return;
    }
    event.preventDefault();
    this.exitTheater();
  }

  private enterTheater(): void {
    if (this.destroyed || this.playerOpen || !this.showYoutubeStage) {
      return;
    }
    this.theaterMode = true;
    document.body.classList.add(YoutubeWatcherComponent.THEATER_BODY_CLASS);
    this.scrollPageToTop();
  }

  private syncTheater(): void {
    if (this.theaterMode && (this.playerOpen || !this.showYoutubeStage)) {
      this.exitTheater();
    }
  }

  exitLandscapeFullscreen(markDismissed = true): void {
    if (markDismissed && this.landscapeFullscreen) {
      this.landscapeFsUserDismissed = true;
    }
    if (
      !this.landscapeFullscreen &&
      !document.body.classList.contains(YoutubeWatcherComponent.LANDSCAPE_FS_BODY_CLASS)
    ) {
      this.landscapeFsSuppressDismiss = true;
      this.exitOwnedNativeFullscreen();
      this.landscapeFsSuppressDismiss = false;
      return;
    }
    this.landscapeFullscreen = false;
    document.body.classList.remove(YoutubeWatcherComponent.LANDSCAPE_FS_BODY_CLASS);
    this.landscapeFsSuppressDismiss = true;
    this.exitOwnedNativeFullscreen();
    if (this.landscapeSuppressTimer !== undefined) {
      clearTimeout(this.landscapeSuppressTimer);
    }
    this.landscapeSuppressTimer = setTimeout(() => {
      this.landscapeSuppressTimer = undefined;
      if (!this.destroyed) {
        this.landscapeFsSuppressDismiss = false;
      }
    }, 0);
  }

  @HostListener('window:orientationchange')
  @HostListener('window:resize')
  onViewportOrientationMaybeChanged(): void {
    this.syncLandscapeFullscreen();
  }

  loadMore(): void {
    if (!this.nextPageToken || this.loadingMore || this.searching) {
      return;
    }
    this.loadingMore = true;
    const token = this.nextPageToken;
    const req$ =
      this.resultKind === 'popular' && !this.query.trim() && !this.channelId
        ? this.api.getYoutubePopular({
            regionCode: this.regionCode,
            pageToken: token,
            maxResults: 12,
            videoCategoryId: this.apiCategory()
          })
        : this.api.searchYoutube({
            q: this.query.trim() || undefined,
            type: this.type,
            regionCode: this.regionCode,
            relevanceLanguage: this.relevanceLang(),
            channelId: this.channelId || undefined,
            pageToken: token,
            maxResults: 12,
            order: !this.query.trim() && !this.channelId && this.apiCategory() ? 'viewCount' : this.youtubeApiOrder(),
            videoCategoryId: this.apiCategory()
          });
    this.searchSub?.unsubscribe();
    this.searchSub = req$.subscribe({
      next: (page) => {
        this.loadingMore = false;
        this.applyPage(page, true);
      },
      error: () => {
        this.loadingMore = false;
        this.errorMessage = 'YOUTUBE.ERROR';
      }
    });
  }

  youtubeUrl(item: YoutubeItem | null): string | null {
    if (!item?.id) {
      return null;
    }
    if (item.kind === 'playlist') {
      return `https://www.youtube.com/playlist?list=${encodeURIComponent(item.id)}`;
    }
    if (item.kind === 'channel') {
      return `https://www.youtube.com/channel/${encodeURIComponent(item.id)}`;
    }
    return `https://www.youtube.com/watch?v=${encodeURIComponent(item.id)}`;
  }

  shareOnWhatsApp(item: YoutubeItem | null, event?: Event): void {
    event?.preventDefault();
    event?.stopPropagation();
    const url = this.youtubeUrl(item);
    if (!item || !url) {
      return;
    }
    const title = (item.title || '').trim();
    const channel = (item.channelTitle || '').trim();
    const lines = [title || url];
    if (channel) {
      lines.push(channel);
    }
    lines.push('', url);
    openWhatsAppTextShare(lines.join('\n'));
  }

  durationLabel(iso: string | null | undefined): string {
    if (!iso) {
      return '';
    }
    const match = /^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(iso);
    if (!match) {
      return '';
    }
    const hours = Number(match[1] || 0);
    const minutes = Number(match[2] || 0);
    const seconds = Number(match[3] || 0);
    const mm = hours > 0 ? String(minutes).padStart(2, '0') : String(minutes);
    const ss = String(seconds).padStart(2, '0');
    return hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`;
  }

  viewsLabel(count: number | null | undefined): string {
    if (count == null || !Number.isFinite(count)) {
      return '';
    }
    if (count >= 1_000_000) {
      return `${(count / 1_000_000).toFixed(count >= 10_000_000 ? 0 : 1)} M`;
    }
    if (count >= 1000) {
      return `${(count / 1000).toFixed(count >= 10_000 ? 0 : 1)} k`;
    }
    return String(count);
  }

  publishedLabel(iso: string | null | undefined): string {
    if (!iso) {
      return '';
    }
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) {
      return '';
    }
    return date.toLocaleDateString(this.translate.currentLang || 'fr', {
      year: 'numeric',
      month: 'short',
      day: 'numeric'
    });
  }

  isLive(item: YoutubeItem | null | undefined): boolean {
    return (item?.liveBroadcast || '').toLowerCase() === 'live';
  }

  thumbUrl(item: YoutubeItem | null | undefined): string | null {
    return this.api.youtubeThumbUrl(item);
  }

  private loadFavorites(): void {
    if (!this.isLoggedIn) {
      this.favorites = [];
      this.favoriteKeys = new Set();
      this.favoritesHint = 'YOUTUBE.FAVORITES_LOGIN';
      this.isLoadingFavorites = false;
      return;
    }
    this.favoritesSub?.unsubscribe();
    this.isLoadingFavorites = true;
    this.favoritesError = '';
    this.favoritesHint = '';
    this.favoritesSub = this.api.getYoutubeFavorites().subscribe({
      next: (fav) => {
        if (this.destroyed) {
          return;
        }
        this.applyFavorites(fav?.items || []);
        this.isLoadingFavorites = false;
      },
      error: () => {
        if (this.destroyed) {
          return;
        }
        this.favoritesError = 'YOUTUBE.ERR_FAVORITES_LOAD';
        this.isLoadingFavorites = false;
      }
    });
  }

  private applyFavorites(items: YoutubeItem[]): void {
    const decoded = (items || []).map((item) => this.decodeYoutubeItem(item));
    decoded.forEach((item, index) => {
      this.itemSourceOrder.set(item, index);
    });
    this.favorites = decoded;
    this.favoriteKeys = new Set(decoded.map((item) => this.favoriteKey(item)).filter(Boolean));
    if (this.listMode === 'favorites') {
      this.sortItems();
    }
  }

  private loadPopular(preferId?: string | null): void {
    this.listMode = 'catalog';
    this.searchSub?.unsubscribe();
    this.searching = true;
    this.errorMessage = '';
    this.missingKey = false;
    this.resultKind = 'popular';
    const category = this.apiCategory();
    this.searchSub = this.api
      .getYoutubePopular({ regionCode: this.regionCode, maxResults: 12, videoCategoryId: category })
      .subscribe({
        next: (page) => {
          if (category && page?.configured !== false && (page?.error || !page?.items?.length)) {
            // Not every category has a "most popular" chart in every region.
            this.loadCategorySearch(category, preferId);
            return;
          }
          this.searching = false;
          this.searched = true;
          this.applyPage(page, false, preferId);
        },
        error: () => {
          this.searching = false;
          this.searched = true;
          this.items = [];
          this.errorMessage = 'YOUTUBE.ERROR';
        }
      });
  }

  private loadCategorySearch(category: string, preferId?: string | null): void {
    this.resultKind = 'search';
    this.searchSub = this.api
      .searchYoutube({
        type: 'video',
        regionCode: this.regionCode,
        relevanceLanguage: this.relevanceLang(),
        maxResults: 12,
        order: 'viewCount',
        videoCategoryId: category
      })
      .subscribe({
        next: (page) => {
          this.searching = false;
          this.searched = true;
          this.applyPage(page, false, preferId);
        },
        error: () => {
          this.searching = false;
          this.searched = true;
          this.items = [];
          this.errorMessage = 'YOUTUBE.ERROR';
        }
      });
  }

  private runSearch(preferId?: string | null): void {
    this.listMode = 'catalog';
    const q = this.query.trim();
    if (!q && !this.channelId) {
      if (this.type === 'video') {
        this.loadPopular(preferId);
        return;
      }
      this.searchSub?.unsubscribe();
      this.searching = false;
      this.searched = true;
      this.items = [];
      this.nextPageToken = null;
      this.total = 0;
      this.resultKind = 'search';
      this.errorMessage = '';
      this.syncUrl(preferId);
      return;
    }
    this.searchSub?.unsubscribe();
    this.searching = true;
    this.searched = true;
    this.errorMessage = '';
    this.missingKey = false;
    this.resultKind = 'search';
    this.syncUrl(preferId);
    if (q) {
      this.rememberRecentSearch(q);
    }
    this.searchSub = this.api
      .searchYoutube({
        q: q || undefined,
        type: this.type,
        regionCode: this.regionCode,
        relevanceLanguage: this.relevanceLang(),
        channelId: this.channelId || undefined,
        maxResults: 12,
        order: this.youtubeApiOrder(),
        videoCategoryId: this.apiCategory()
      })
      .subscribe({
        next: (page) => {
          this.searching = false;
          this.applyPage(page, false, preferId);
        },
        error: () => {
          this.searching = false;
          this.items = [];
          this.errorMessage = 'YOUTUBE.ERROR';
        }
      });
  }

  private applyPage(page: YoutubeSearchPage, append: boolean, preferId?: string | null): void {
    if (page?.error === 'missing_api_key' || page?.configured === false) {
      this.missingKey = true;
      this.errorMessage = 'YOUTUBE.ERROR_API_KEY';
      this.items = [];
      this.nextPageToken = null;
      this.total = 0;
      return;
    }
    if (page?.error === 'quota_exceeded') {
      this.errorMessage = 'YOUTUBE.ERROR_QUOTA';
    } else if (page?.error === 'invalid_key') {
      this.errorMessage = 'YOUTUBE.ERROR_INVALID_KEY';
    } else if (page?.error) {
      this.errorMessage = 'YOUTUBE.ERROR';
    } else {
      this.errorMessage = '';
    }
    this.missingKey = false;
    const incoming = (page?.items || []).map((item) => this.decodeYoutubeItem(item));
    if (!append) {
      this.itemSourceSeq = 0;
    }
    incoming.forEach((item) => {
      this.itemSourceOrder.set(item, this.itemSourceSeq++);
    });
    this.items = append ? [...this.items, ...incoming] : incoming;
    if (this.channelId && !this.channelFilterTitle) {
      const named = incoming.find((item) => (item.channelTitle || '').trim());
      this.channelFilterTitle = (named?.channelTitle || '').trim();
    }
    this.sortItems();
    this.nextPageToken = page?.nextPageToken || null;
    this.total = page?.total || this.items.length;
    this.resultKind = page?.kind || this.resultKind;
    if (!append) {
      const preferred = preferId ? this.items.find((it) => it.id === preferId) : null;
      if (preferred && (preferred.kind === 'video' || preferred.kind === 'playlist')) {
        this.selectItem(preferred);
      } else if (this.youtubePlayer.currentItem) {
        this.selected = this.decodeYoutubeItem(this.youtubePlayer.currentItem);
      }
      if (this.playAllActive) {
        const list = this.queueItems();
        if (!list.length) {
          this.stopPlayAll();
        } else if (this.queueIndexOf(this.selected) < 0) {
          this.playQueueItem(list[0]);
        }
      }
    }
  }

  private buildEmbedUrl(item: YoutubeItem, autoplay = false, startSec = 0): SafeResourceUrl | null {
    this.youtubeQualityPin.reset();
    const id = item.id || '';
    const start = item.kind !== 'playlist' && startSec > 1 ? `&start=${Math.floor(startSec)}` : '';
    const extra = autoplay ? '&autoplay=1&playsinline=1' : '&playsinline=1';
    const origin =
      typeof window !== 'undefined'
        ? `&enablejsapi=1&origin=${encodeURIComponent(window.location.origin)}`
        : '';
    const quality = youtubeDesktopQualityQuery();
    const gen = `&cb=${++this.embedGeneration}`;
    if (item.kind === 'playlist' && /^[a-zA-Z0-9_-]{10,64}$/.test(id)) {
      return this.sanitizer.bypassSecurityTrustResourceUrl(
        `https://www.youtube-nocookie.com/embed/videoseries?list=${encodeURIComponent(id)}&rel=0&loop=1${extra}${origin}${quality}${gen}`
      );
    }
    if (/^[a-zA-Z0-9_-]{11}$/.test(id)) {
      return this.sanitizer.bypassSecurityTrustResourceUrl(
        `https://www.youtube-nocookie.com/embed/${id}?rel=0${extra}${start}${origin}${quality}${gen}`
      );
    }
    return null;
  }

  setContinueOnNavigate(enabled: boolean): void {
    this.continueOnNavigate = !!enabled;
    try {
      localStorage.setItem(YoutubeWatcherComponent.CONTINUE_STORAGE_KEY, this.continueOnNavigate ? '1' : '0');
    } catch {
      /* private mode / quota */
    }
  }

  private readContinuePreference(): boolean {
    try {
      const raw = localStorage.getItem(YoutubeWatcherComponent.CONTINUE_STORAGE_KEY);
      return raw === '1' || raw === 'true';
    } catch {
      return false;
    }
  }

  /**
   * Back on the YouTube page: take the floating video onto the page at the same time.
   * The list load must not open a second player from the beginning.
   */
  private adoptFloatingPlayback(): void {
    const snap = this.youtubePlayer.snapshot;
    const item = snap.item;
    if (!snap.open || !item || item.kind === 'channel') {
      return;
    }
    const startSec = Math.max(this.youtubePlayer.playbackSeconds, snap.startSec || 0);
    const paused = this.youtubePlayer.paused;
    this.selected = this.decodeYoutubeItem(item);
    this.playbackCurrentSec = startSec;
    this.playbackDurationSec = this.durationSeconds(item.duration);
    this.playbackPaused = paused;
    this.preservePlaybackId = item.id || '';
    this.youtubePlayer.close();
    this.playbackPaused = paused;
    if (paused) {
      this.embedUrl = this.buildEmbedUrl(this.selected, false, startSec);
      return;
    }
    this.embedUrl = this.buildEmbedUrl(this.selected, true, startSec);
    this.holdScreen();
  }

  /** Leave the current video on the floating player when Continuer is on. */
  private handOffContinue(): void {
    if (!this.continueOnNavigate || !this.selected || this.selected.kind === 'channel' || this.playbackPaused) {
      return;
    }
    if (!this.embedUrl && !this.playerOpen) {
      return;
    }
    if (!this.playerOpen) {
      const startSec = this.playbackCurrentSec > 1 ? this.playbackCurrentSec : 0;
      this.youtubePlayer.open(this.selected, startSec > 0 ? { startSec } : undefined);
    }
  }

  private readTickerPreference(): boolean {
    try {
      const raw = localStorage.getItem(YoutubeWatcherComponent.TICKER_STORAGE_KEY);
      return raw === '1' || raw === 'true';
    } catch {
      return false;
    }
  }

  private loadTickerPreference(): void {
    const local = this.readStoredTickerChoice();
    this.api.getUserTicker('youtube').subscribe((dto) => {
      if (this.tickerPrefTouched) {
        return;
      }
      if (dto && typeof dto.enabled === 'boolean') {
        this.tickerEnabled = dto.enabled;
        this.writeTickerPreference(dto.enabled);
      } else if (local !== null) {
        this.api.setUserTicker('youtube', local).subscribe({ error: () => undefined });
      }
    });
  }

  private readStoredTickerChoice(): boolean | null {
    try {
      const raw = localStorage.getItem(YoutubeWatcherComponent.TICKER_STORAGE_KEY);
      if (raw === '1' || raw === 'true') {
        return true;
      }
      if (raw === '0' || raw === 'false') {
        return false;
      }
    } catch {
      /* ignore */
    }
    return null;
  }

  private writeTickerPreference(enabled: boolean): void {
    try {
      localStorage.setItem(YoutubeWatcherComponent.TICKER_STORAGE_KEY, enabled ? '1' : '0');
    } catch {
      /* ignore quota / private mode */
    }
  }

  private rememberRecentSearch(term: string): void {
    const value = term.trim();
    if (value.length < 2) {
      return;
    }
    const lower = value.toLowerCase();
    const next = [
      value,
      ...this.recentSearches.filter((item) => item.toLowerCase() !== lower)
    ].slice(0, YoutubeWatcherComponent.RECENT_SEARCHES_MAX);
    this.recentSearches = next;
    this.writeRecentSearches(next);
  }

  private readRecentSearches(): string[] {
    try {
      const raw = sessionStorage.getItem(YoutubeWatcherComponent.RECENT_SEARCHES_KEY);
      if (!raw) {
        return [];
      }
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) {
        return [];
      }
      return parsed
        .filter((item): item is string => typeof item === 'string')
        .map((item) => item.trim())
        .filter((item) => item.length >= 2)
        .slice(0, YoutubeWatcherComponent.RECENT_SEARCHES_MAX);
    } catch {
      return [];
    }
  }

  private writeRecentSearches(terms: string[]): void {
    try {
      sessionStorage.setItem(
        YoutubeWatcherComponent.RECENT_SEARCHES_KEY,
        JSON.stringify(terms)
      );
    } catch {
      /* ignore quota / private mode */
    }
  }

  private revealPlayerIfHidden(): void {
    if (typeof window === 'undefined') {
      return;
    }
    const stage = this.host.nativeElement.querySelector(
      '.yt-player-frame, .yt-now-playing'
    ) as HTMLElement | null;
    if (stage) {
      const rect = stage.getBoundingClientRect();
      const viewportH = window.innerHeight || document.documentElement.clientHeight;
      const onScreen = rect.top < viewportH * 0.5 && rect.top > -rect.height / 2;
      if (onScreen) {
        return;
      }
    }
    this.scrollPageToTop();
  }

  private scrollPageToTop(): void {
    if (typeof window === 'undefined' || typeof document === 'undefined') {
      return;
    }
    const active = document.activeElement as HTMLElement | null;
    if (active && this.host.nativeElement.contains(active) && typeof active.blur === 'function') {
      active.blur();
    }
    const jump = (): void => {
      window.scrollTo(0, 0);
      const se = document.scrollingElement as HTMLElement | null;
      if (se) {
        se.scrollTop = 0;
        se.scrollLeft = 0;
      }
      document.documentElement.scrollTop = 0;
      document.body.scrollTop = 0;
      let node: HTMLElement | null = this.host.nativeElement;
      while (node && node !== document.documentElement) {
        if (node.scrollTop) {
          node.scrollTop = 0;
        }
        node = node.parentElement;
      }
    };
    jump();
    this.clearScrollTopTimers();
    this.scrollTopTimer = setTimeout(() => {
      this.scrollTopTimer = undefined;
      if (this.destroyed) {
        return;
      }
      jump();
      this.scrollTopRaf = requestAnimationFrame(() => {
        this.scrollTopRaf = undefined;
        if (this.destroyed) {
          return;
        }
        jump();
        this.scrollTopFollowTimer = setTimeout(() => {
          this.scrollTopFollowTimer = undefined;
          if (!this.destroyed) {
            jump();
          }
        }, 80);
      });
    }, 0);
  }

  private clearScrollTopTimers(): void {
    if (this.scrollTopTimer !== undefined) {
      clearTimeout(this.scrollTopTimer);
      this.scrollTopTimer = undefined;
    }
    if (this.scrollTopFollowTimer !== undefined) {
      clearTimeout(this.scrollTopFollowTimer);
      this.scrollTopFollowTimer = undefined;
    }
    if (this.scrollTopRaf !== undefined) {
      cancelAnimationFrame(this.scrollTopRaf);
      this.scrollTopRaf = undefined;
    }
  }

  private setupLandscapeFullscreenWatchers(): void {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }
    this.landscapeOrientationMql = window.matchMedia('(orientation: landscape)');
    if (typeof this.landscapeOrientationMql.addEventListener === 'function') {
      this.landscapeOrientationMql.addEventListener('change', this.onLandscapeOrientationMedia);
    } else {
      (
        this.landscapeOrientationMql as MediaQueryList & {
          addListener?: (cb: () => void) => void;
        }
      ).addListener?.(this.onLandscapeOrientationMedia);
    }
    document.addEventListener('fullscreenchange', this.onLandscapeFsChange);
    document.addEventListener('webkitfullscreenchange', this.onLandscapeFsChange);
  }

  private teardownLandscapeFullscreenWatchers(): void {
    if (this.landscapeOrientationMql) {
      if (typeof this.landscapeOrientationMql.removeEventListener === 'function') {
        this.landscapeOrientationMql.removeEventListener('change', this.onLandscapeOrientationMedia);
      } else {
        (
          this.landscapeOrientationMql as MediaQueryList & {
            removeListener?: (cb: () => void) => void;
          }
        ).removeListener?.(this.onLandscapeOrientationMedia);
      }
      this.landscapeOrientationMql = null;
    }
    document.removeEventListener('fullscreenchange', this.onLandscapeFsChange);
    document.removeEventListener('webkitfullscreenchange', this.onLandscapeFsChange);
  }

  private isMobileLikeViewport(): boolean {
    if (typeof window === 'undefined') {
      return false;
    }
    const coarse = window.matchMedia('(hover: none) and (pointer: coarse)').matches;
    const narrow = window.matchMedia('(max-width: 900px)').matches;
    const touch = (navigator.maxTouchPoints || 0) > 0;
    return coarse || (narrow && touch);
  }

  get mobileLayout(): boolean {
    return this.isMobileLikeViewport();
  }

  private isLandscapeOrientation(): boolean {
    if (typeof window === 'undefined') {
      return false;
    }
    if (this.landscapeOrientationMql) {
      return this.landscapeOrientationMql.matches;
    }
    return window.matchMedia('(orientation: landscape)').matches;
  }

  private canEnterLandscapeFullscreen(): boolean {
    return (
      this.isMobileLikeViewport() &&
      this.isLandscapeOrientation() &&
      !!this.selected &&
      !!this.embedUrl &&
      !this.playerOpen &&
      !this.landscapeFsUserDismissed
    );
  }

  private syncLandscapeFullscreen(): void {
    if (this.destroyed) {
      return;
    }
    if (!this.isLandscapeOrientation()) {
      this.landscapeFsUserDismissed = false;
      this.exitLandscapeFullscreen(false);
      return;
    }
    if (this.canEnterLandscapeFullscreen()) {
      this.enterLandscapeFullscreen();
      return;
    }
    if (this.landscapeFullscreen && (!this.selected || !this.embedUrl || this.playerOpen)) {
      this.exitLandscapeFullscreen(false);
    }
  }

  private enterLandscapeFullscreen(): void {
    if (!this.landscapeFullscreen) {
      this.landscapeFullscreen = true;
      document.body.classList.add(YoutubeWatcherComponent.LANDSCAPE_FS_BODY_CLASS);
    } else {
      document.body.classList.add(YoutubeWatcherComponent.LANDSCAPE_FS_BODY_CLASS);
    }
    void this.requestLandscapeNativeFullscreen();
  }

  private async requestLandscapeNativeFullscreen(): Promise<void> {
    const doc = document as Document & { webkitFullscreenElement?: Element | null };
    if (document.fullscreenElement || doc.webkitFullscreenElement) {
      return;
    }
    const wrap = this.playerFrame?.nativeElement || null;
    if (!wrap) {
      return;
    }
    this.landscapeFsNativeRequested = true;
    try {
      const req =
        wrap.requestFullscreen?.bind(wrap) ||
        (
          wrap as HTMLElement & {
            webkitRequestFullscreen?: () => Promise<void> | void;
          }
        ).webkitRequestFullscreen?.bind(wrap);
      if (req) {
        await Promise.resolve(req());
      }
    } catch {
      // CSS immersive mode remains active.
    }
  }

  private exitOwnedNativeFullscreen(): void {
    const doc = document as Document & {
      webkitFullscreenElement?: Element | null;
      webkitExitFullscreen?: () => Promise<void> | void;
    };
    const fsEl = document.fullscreenElement || doc.webkitFullscreenElement;
    if (!fsEl) {
      this.landscapeFsNativeRequested = false;
      return;
    }
    const wrap = this.playerFrame?.nativeElement || null;
    const owned = this.landscapeFsNativeRequested || (!!wrap && (fsEl === wrap || wrap.contains(fsEl)));
    if (!owned) {
      return;
    }
    try {
      if (document.exitFullscreen) {
        void document.exitFullscreen().catch(() => undefined);
      } else {
        doc.webkitExitFullscreen?.();
      }
    } catch {
      /* ignore */
    }
    this.landscapeFsNativeRequested = false;
  }

  private onLandscapeNativeFullscreenChange(): void {
    const doc = document as Document & { webkitFullscreenElement?: Element | null };
    const fsEl = document.fullscreenElement || doc.webkitFullscreenElement || null;
    const wrap = this.playerFrame?.nativeElement || null;
    const ours = !!(fsEl && wrap && (fsEl === wrap || wrap.contains(fsEl)));
    if (ours) {
      this.landscapeFsNativeActive = true;
      return;
    }
    const hadNative = this.landscapeFsNativeActive || this.landscapeFsNativeRequested;
    this.landscapeFsNativeActive = false;
    this.landscapeFsNativeRequested = false;
    if (this.landscapeFsSuppressDismiss || !hadNative) {
      return;
    }
    if (this.isLandscapeOrientation() && this.landscapeFullscreen) {
      this.exitLandscapeFullscreen(true);
    }
  }

  private relevanceLang(): string {
    const lang = (this.translate.currentLang || 'fr').toLowerCase();
    if (lang.startsWith('jp')) {
      return 'ja';
    }
    if (lang.startsWith('cn')) {
      return 'zh';
    }
    if (lang.startsWith('in')) {
      return 'hi';
    }
    return lang.slice(0, 2);
  }

  private regionFromUiLang(lang: string | undefined): string {
    const code = (lang || 'fr').toLowerCase();
    const map: Record<string, string> = {
      fr: 'FR',
      en: 'US',
      de: 'DE',
      es: 'ES',
      it: 'IT',
      ru: 'RU',
      jp: 'JP',
      cn: 'CN',
      ar: 'SA',
      he: 'IL',
      el: 'GR',
      in: 'IN'
    };
    return map[code] || 'FR';
  }

  private normalizeRegion(code: string | null): string {
    const value = (code || 'FR').toUpperCase();
    return this.regions.some((r) => r.code === value) ? value : 'FR';
  }

  private normalizeType(type: string | null): YoutubeItemKind {
    if (type === 'playlist' || type === 'channel' || type === 'video') {
      return type;
    }
    return 'video';
  }

  private normalizeSort(value: string | null): YoutubeSortKey {
    if (
      value === 'date' ||
      value === 'views' ||
      value === 'duration' ||
      value === 'title' ||
      value === 'artist' ||
      value === 'song' ||
      value === 'channel' ||
      value === 'relevance'
    ) {
      return value;
    }
    return 'relevance';
  }

  private defaultSortDir(key: YoutubeSortKey): YoutubeSortDir {
    return key === 'date' || key === 'views' || key === 'duration' ? 'desc' : 'asc';
  }

  private normalizeSortDir(value: string | null, key: YoutubeSortKey): YoutubeSortDir {
    if (value === 'asc' || value === 'desc') {
      return value;
    }
    return this.defaultSortDir(key);
  }

  private youtubeApiOrder(): string | undefined {
    switch (this.sortKey) {
      case 'date':
        return 'date';
      case 'views':
        return 'viewCount';
      case 'title':
        return 'title';
      default:
        return undefined;
    }
  }

  private sortItems(): void {
    const dir = this.sortDir === 'asc' ? 1 : -1;
    const key = this.sortKey;
    const sortList = (list: YoutubeItem[]): YoutubeItem[] =>
      [...list].sort((a, b) => {
        const cmp = this.compareItems(a, b, key);
        if (cmp !== 0) {
          return cmp * dir;
        }
        return (this.itemSourceOrder.get(a) || 0) - (this.itemSourceOrder.get(b) || 0);
      });
    if (this.listMode === 'favorites') {
      this.favorites = sortList(this.favorites);
    } else {
      this.items = sortList(this.items);
    }
  }

  private compareItems(a: YoutubeItem, b: YoutubeItem, key: YoutubeSortKey): number {
    switch (key) {
      case 'date':
        return this.publishedTime(a) - this.publishedTime(b);
      case 'views':
        return (a.viewCount || 0) - (b.viewCount || 0);
      case 'duration':
        return this.durationSeconds(a.duration) - this.durationSeconds(b.duration);
      case 'title':
        return this.compareText(a.title, b.title);
      case 'artist':
        return (
          this.compareText(this.artistSong(a).artist, this.artistSong(b).artist) ||
          this.compareText(this.artistSong(a).song, this.artistSong(b).song)
        );
      case 'song':
        return this.compareText(this.artistSong(a).song, this.artistSong(b).song);
      case 'channel':
        return this.compareText(a.channelTitle, b.channelTitle);
      default:
        return (this.itemSourceOrder.get(a) || 0) - (this.itemSourceOrder.get(b) || 0);
    }
  }

  /**
   * Music uploads are usually titled "Artist - Song (Official Video)"; otherwise the
   * channel name (minus "- Topic" / "VEVO") stands in for the artist.
   */
  private artistSong(item: YoutubeItem): { artist: string; song: string } {
    const cached = this.artistSongCache.get(item);
    if (cached) {
      return cached;
    }
    const title = (item.title || '').trim();
    const sep = title.match(/\s+[-–—|]\s+/);
    let artist: string;
    let song: string;
    if (sep && sep.index !== undefined && sep.index > 0) {
      artist = title.slice(0, sep.index);
      song = title.slice(sep.index + sep[0].length);
    } else {
      artist = (item.channelTitle || '')
        .replace(/\s*-\s*topic$/i, '')
        .replace(/\s*vevo$/i, '');
      song = title;
    }
    const clean = (s: string) =>
      s
        .replace(/[([{][^)\]}]*[)\]}]/g, ' ')
        .replace(/["“”«»]/g, '')
        .replace(/\s+/g, ' ')
        .trim();
    const result = { artist: clean(artist), song: clean(song) || song.trim() };
    this.artistSongCache.set(item, result);
    return result;
  }

  private compareText(a: string | null | undefined, b: string | null | undefined): number {
    return (a || '').localeCompare(b || '', this.translate.currentLang || 'fr', {
      sensitivity: 'base',
      numeric: true
    });
  }

  private decodeYoutubeItem(item: YoutubeItem): YoutubeItem {
    return {
      ...item,
      title: this.decodeYoutubeHtml(item.title),
      description: this.decodeYoutubeHtml(item.description),
      channelTitle: this.decodeYoutubeHtml(item.channelTitle)
    };
  }

  /** YouTube sometimes returns titles with HTML entities (`&#39;`, `&amp;`, `&quot;`). */
  private decodeYoutubeHtml(value: string | null | undefined): string | undefined {
    if (value == null || value === '') {
      return value === '' ? '' : undefined;
    }
    if (!/&[#a-zA-Z0-9]+;/.test(value)) {
      return value;
    }
    let decoded = value;
    for (let i = 0; i < 2; i++) {
      const next =
        typeof DOMParser !== 'undefined'
          ? new DOMParser().parseFromString(decoded, 'text/html').documentElement.textContent || ''
          : decoded
              .replace(/&nbsp;/gi, ' ')
              .replace(/&amp;/gi, '&')
              .replace(/&quot;/gi, '"')
              .replace(/&apos;/gi, "'")
              .replace(/&#0*39;/g, "'")
              .replace(/&#x0*27;/gi, "'")
              .replace(/&lt;/gi, '<')
              .replace(/&gt;/gi, '>');
      if (next === decoded) {
        break;
      }
      decoded = next;
    }
    return decoded;
  }

  private publishedTime(item: YoutubeItem): number {
    const time = item.publishedAt ? Date.parse(item.publishedAt) : NaN;
    return Number.isFinite(time) ? time : 0;
  }

  private durationSeconds(iso: string | null | undefined): number {
    if (!iso) {
      return 0;
    }
    const match = /^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(iso);
    if (!match) {
      return 0;
    }
    return Number(match[1] || 0) * 3600 + Number(match[2] || 0) * 60 + Number(match[3] || 0);
  }

  showPlaybackFooter(): boolean {
    return !!this.selected && (!!this.embedUrl || this.playbackDurationSec > 0 || this.isLive(this.selected));
  }

  playbackPercent(): number {
    if (this.playbackDurationSec <= 0) {
      return 0;
    }
    return Math.max(0, Math.min(100, (this.playbackCurrentSec / this.playbackDurationSec) * 100));
  }

  playbackRemainingSec(): number {
    return Math.max(0, this.playbackDurationSec - this.playbackCurrentSec);
  }

  playbackClock(totalSec: number): string {
    const sec = Math.max(0, Math.floor(Number.isFinite(totalSec) ? totalSec : 0));
    const hours = Math.floor(sec / 3600);
    const minutes = Math.floor((sec % 3600) / 60);
    const seconds = sec % 60;
    const ss = String(seconds).padStart(2, '0');
    if (hours > 0) {
      return `${hours}:${String(minutes).padStart(2, '0')}:${ss}`;
    }
    return `${minutes}:${ss}`;
  }

  playbackAriaLabel(): string {
    return this.translate.instant('YOUTUBE.PROGRESS_ARIA', {
      elapsed: this.playbackClock(this.playbackCurrentSec),
      duration: this.playbackClock(this.playbackDurationSec),
      remaining: this.playbackClock(this.playbackRemainingSec())
    });
  }

  onYoutubeEmbedLoad(): void {
    this.startYoutubeProgressWatch();
  }

  /** Keeps the phone process awake so the current video, a playlist or play-all can outlast the screen. */
  private holdScreen(): void {
    if (this.playingRecording) {
      return;
    }
    this.userHold = false;
    this.screenHold = true;
    const item = this.selected || this.youtubePlayer.currentItem;
    setScreenKeepAlive('youtube', true, (item?.title || '').trim() || 'YouTube', {
      artist: (item?.channelTitle || '').trim(),
      album: 'YouTube'
    });
    this.claimAudioSession();
  }

  private releaseScreenHold(): void {
    this.screenHold = false;
    this.clearSleepKick();
    setScreenKeepAlive('youtube', false);
    this.releaseAudioSession();
  }

  private asleep(): boolean {
    return screenIsOff() || (typeof document !== 'undefined' && document.visibilityState === 'hidden');
  }

  /** The foreground service must already be running when the screen turns off. */
  private keepScreenAwake(): void {
    if (!this.screenHold || this.userHold || this.playingRecording || !this.asleep()) {
      return;
    }
    this.holdScreen();
    this.kickPlaybackThroughSleep();
  }

  /** Screen off pauses the player. Start the same video again, and let a list move on. */
  private kickPlaybackThroughSleep(): void {
    if (this.sleepKickTimer != null || this.playerOpen || this.playingRecording || !this.embedUrl) {
      return;
    }
    const kick = (attempt: number): void => {
      this.sleepKickTimer = null;
      if (this.destroyed || !this.screenHold || this.userHold || this.playingRecording || !this.asleep()) {
        return;
      }
      this.handshakeYoutubePlayer();
      this.sendYoutubeCommand('playVideo');
      if (attempt < 12) {
        this.sleepKickTimer = setTimeout(() => kick(attempt + 1), attempt < 6 ? 500 : 1500);
      }
    };
    kick(0);
  }

  private clearSleepKick(): void {
    if (this.sleepKickTimer != null) {
      clearTimeout(this.sleepKickTimer);
      this.sleepKickTimer = null;
    }
  }

  /** Tells the shared playback watcher that this pause came from the listener. */
  private markYoutubeUserPause(paused: boolean): void {
    const frame = this.getYoutubeIframe();
    if (!frame) {
      return;
    }
    if (paused) {
      frame.dataset['patUserPaused'] = '1';
    } else {
      delete frame.dataset['patUserPaused'];
    }
  }

  /** Favorites and the popular chart play as one loop, like a playlist. */
  private playingLoopedList(): boolean {
    if (this.listMode === 'favorites') {
      return true;
    }
    return this.resultKind === 'popular' && !this.query.trim() && !this.channelId;
  }

  private queueWillContinue(): boolean {
    if (!this.playAllActive || this.userHold) {
      return false;
    }
    const list = this.queueItems();
    if (!list.length) {
      return false;
    }
    const idx = this.queueIndexOf(this.selected);
    return this.loopQueue || idx < 0 || idx < list.length - 1;
  }

  /**
   * Applied in the YouTube message, not on the next frame: a locked screen
   * does not run animation frames, and the phone will not start the playback
   * service again once the display is already off.
   */
  private noteSleepState(state: number): void {
    if (this.destroyed || this.playerOpen || this.playingRecording) {
      return;
    }
    if (state === 1 || state === 3) {
      if (state === 1 && Date.now() >= this.ignoreQueueEndedUntil) {
        this.clearSleepKick();
      }
      this.holdScreen();
      return;
    }
    if (state !== 0) {
      return;
    }
    if (Date.now() < this.ignoreQueueEndedUntil) {
      this.holdScreen();
      return;
    }
    this.endedHandledSync = true;
    if (this.selected?.kind === 'playlist') {
      this.holdScreen();
      this.handshakeYoutubePlayer();
      this.sendYoutubeCommand('setLoop', [true]);
      if (this.asleep()) {
        this.sendYoutubeCommand('nextVideo');
        if (this.sleepKickTimer == null) {
          this.sleepKickTimer = setTimeout(() => {
            this.sleepKickTimer = null;
            this.kickPlaybackThroughSleep();
          }, 600);
        }
      }
      return;
    }
    if (this.queueWillContinue()) {
      this.holdScreen();
      this.ngZone.run(() => {
        if (!this.destroyed) {
          this.onQueueVideoEnded();
          if (this.asleep()) {
            this.kickPlaybackThroughSleep();
          }
        }
      });
      return;
    }
    this.ngZone.run(() => {
      if (!this.destroyed) {
        this.onQueueVideoEnded();
      }
    });
    this.releaseScreenHold();
  }

  private claimAudioSession(): void {
    const session = this.audioSession();
    if (!session) {
      return;
    }
    try {
      session.type = 'playback';
      this.audioSessionClaimed = true;
    } catch {
      /* the browser has no audio session */
    }
  }

  private releaseAudioSession(): void {
    if (!this.audioSessionClaimed) {
      return;
    }
    this.audioSessionClaimed = false;
    if (this.radioStillPlaying()) {
      return;
    }
    const session = this.audioSession();
    if (!session) {
      return;
    }
    try {
      session.type = 'auto';
    } catch {
      /* unsupported */
    }
  }

  private radioStillPlaying(): boolean {
    if (typeof document === 'undefined') {
      return false;
    }
    const nodes = document.querySelectorAll('audio[data-pat-radio="1"]');
    for (const node of Array.from(nodes)) {
      if (!(node instanceof HTMLMediaElement)) {
        continue;
      }
      if (node.src && !node.paused && !node.ended && !node.error) {
        return true;
      }
    }
    return false;
  }

  private audioSession(): { type: string } | null {
    if (typeof navigator === 'undefined') {
      return null;
    }
    const session = (navigator as Navigator & { audioSession?: { type: string } }).audioSession;
    return session || null;
  }

  onPlaybackSeek(event: MouseEvent): void {
    if (this.playbackDurationSec <= 0) {
      return;
    }
    const track = event.currentTarget as HTMLElement | null;
    if (!track) {
      return;
    }
    const rect = track.getBoundingClientRect();
    if (rect.width <= 0) {
      return;
    }
    const ratio = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
    const time = ratio * this.playbackDurationSec;
    this.playbackCurrentSec = time;
    this.sendYoutubeCommand('seekTo', [time, true]);
  }

  private resetPlaybackClock(item: YoutubeItem | null): void {
    this.playbackCurrentSec = 0;
    this.playbackDurationSec = this.durationSeconds(item?.duration);
  }

  private startYoutubeProgressWatch(): void {
    this.stopYoutubeProgressWatch();
    if (this.destroyed || this.playerOpen || !this.embedUrl) {
      return;
    }
    this.ytApiListening = false;
    this.ngZone.runOutsideAngular(() => {
      this.handshakeYoutubePlayer();
      this.ytProgressTimer = setInterval(() => this.tickYoutubeProgressWatch(), 400);
    });
  }

  private tickYoutubeProgressWatch(): void {
    if (this.destroyed || this.playerOpen || !this.embedUrl) {
      this.stopYoutubeProgressWatch();
      return;
    }
    if (!this.ytApiListening) {
      this.handshakeYoutubePlayer();
    }
    this.sendYoutubeCommand('getCurrentTime');
    this.sendYoutubeCommand('getDuration');
  }

  private stopYoutubeProgressWatch(): void {
    if (this.ytProgressTimer !== undefined) {
      clearInterval(this.ytProgressTimer);
      this.ytProgressTimer = undefined;
    }
    this.clearPendingYoutubeProgress();
  }

  private clearPendingYoutubeProgress(): void {
    if (this.ytProgressRaf) {
      cancelAnimationFrame(this.ytProgressRaf);
      this.ytProgressRaf = 0;
    }
    this.pendingPlaybackCurrent = undefined;
    this.pendingPlaybackDuration = undefined;
    this.pendingPlayerState = undefined;
  }

  /**
   * YouTube posts several infoDelivery messages in one turn. Applying them inside
   * ngZone.run starts change detection immediately, so a later sample in that same
   * turn changes the progress label after Angular has already checked it (NG0100).
   * Keep the latest sample and apply it on the next frame, before the next check.
   */
  private scheduleYoutubeProgress(update: {
    currentTime?: number;
    duration?: number;
    playerState?: number;
  }): void {
    if (update.currentTime !== undefined) {
      this.pendingPlaybackCurrent = update.currentTime;
    }
    if (update.duration !== undefined) {
      this.pendingPlaybackDuration = update.duration;
    }
    if (update.playerState !== undefined) {
      this.pendingPlayerState = update.playerState;
    }
    if (this.ytProgressRaf || this.destroyed) {
      return;
    }
    this.ngZone.runOutsideAngular(() => {
      this.ytProgressRaf = requestAnimationFrame(() => this.flushYoutubeProgress());
    });
  }

  private flushYoutubeProgress(): void {
    this.ytProgressRaf = 0;
    if (this.destroyed || this.playerOpen || !this.embedUrl) {
      this.pendingPlaybackCurrent = undefined;
      this.pendingPlaybackDuration = undefined;
      this.pendingPlayerState = undefined;
      return;
    }
    const currentTime = this.pendingPlaybackCurrent;
    const duration = this.pendingPlaybackDuration;
    const playerState = this.pendingPlayerState;
    this.pendingPlaybackCurrent = undefined;
    this.pendingPlaybackDuration = undefined;
    this.pendingPlayerState = undefined;
    this.ngZone.run(() => {
      if (this.destroyed || this.playerOpen || !this.embedUrl) {
        return;
      }
      if (playerState !== undefined) {
        this.applyYoutubePlayerState(playerState);
        if (playerState === 0) {
          return;
        }
      }
      if (currentTime !== undefined) {
        this.playbackCurrentSec = currentTime;
      }
      if (duration !== undefined) {
        this.playbackDurationSec = duration;
      }
    });
  }

  private unloadPageEmbed(): void {
    this.stopYoutubeProgressWatch();
    this.ytApiListening = false;
    const iframe = this.getYoutubeIframe();
    if (iframe) {
      try {
        iframe.src = 'about:blank';
      } catch {
        /* ignore */
      }
    }
    this.embedUrl = null;
  }

  private scheduleLandscapeSync(): void {
    if (this.landscapeSyncTimer !== undefined) {
      clearTimeout(this.landscapeSyncTimer);
    }
    this.landscapeSyncTimer = setTimeout(() => {
      this.landscapeSyncTimer = undefined;
      if (!this.destroyed) {
        this.syncLandscapeFullscreen();
      }
    }, 0);
  }

  private clearLandscapeTimers(): void {
    if (this.landscapeSyncTimer !== undefined) {
      clearTimeout(this.landscapeSyncTimer);
      this.landscapeSyncTimer = undefined;
    }
    if (this.landscapeSuppressTimer !== undefined) {
      clearTimeout(this.landscapeSuppressTimer);
      this.landscapeSuppressTimer = undefined;
    }
  }

  private handshakeYoutubePlayer(): void {
    this.postToYoutube({ event: 'listening', id: 'yt-page-embed' });
    if (!this.ytApiListening) {
      this.sendYoutubeCommand('addEventListener', ['onStateChange']);
      this.sendYoutubeCommand('addEventListener', ['onError']);
      this.sendYoutubeCommand('addEventListener', ['onReady']);
    }
    this.activateYoutubeSound();
  }

  /** YouTube autoplay is often muted. Turn the player sound on once it can take commands. */
  private activateYoutubeSound(): void {
    const id = this.selected?.id || '';
    if (this.destroyed || !id || this.ytSoundOnId === id || !this.getYoutubeIframe()) {
      return;
    }
    this.ytSoundOnId = id;
    if (this.selected?.kind === 'playlist') {
      this.sendYoutubeCommand('setLoop', [true]);
    }
    this.sendYoutubeCommand('unMute');
    this.sendYoutubeCommand('setVolume', [100]);
    this.sendYoutubeCommand('playVideo');
  }

  /**
   * Changing the iframe src while YouTube's own fullscreen is active exits fullscreen,
   * so load the next item into the existing player instead.
   */
  private loadInFullscreenEmbed(item: YoutubeItem): boolean {
    if (!this.embedUrl || !this.ytApiListening || typeof document === 'undefined') {
      return false;
    }
    const iframe = this.getYoutubeIframe();
    const doc = document as Document & { webkitFullscreenElement?: Element | null };
    const fsEl = document.fullscreenElement || doc.webkitFullscreenElement || null;
    if (!iframe || fsEl !== iframe) {
      return false;
    }
    const id = item.id || '';
    const suggestedQuality = youtubeSuggestedQuality();
    if (item.kind === 'playlist' && /^[a-zA-Z0-9_-]{10,64}$/.test(id)) {
      this.sendYoutubeCommand('loadPlaylist', [{
        list: id,
        listType: 'playlist',
        ...(suggestedQuality ? { suggestedQuality } : {})
      }]);
      return true;
    }
    if (/^[a-zA-Z0-9_-]{11}$/.test(id)) {
      this.sendYoutubeCommand(
        'loadVideoById',
        suggestedQuality ? [{ videoId: id, suggestedQuality }] : [id]
      );
      return true;
    }
    return false;
  }

  private getYoutubeIframe(): HTMLIFrameElement | null {
    const wrap = this.playerFrame?.nativeElement;
    const fromWrap = wrap?.querySelector('iframe.yt-page-embed') as HTMLIFrameElement | null;
    if (fromWrap) {
      return fromWrap;
    }
    if (typeof document === 'undefined') {
      return null;
    }
    return document.querySelector('iframe.yt-page-embed');
  }

  private postToYoutube(payload: object): void {
    const iframe = this.getYoutubeIframe();
    if (!iframe?.contentWindow) {
      return;
    }
    try {
      iframe.contentWindow.postMessage(JSON.stringify(payload), '*');
    } catch {
      /* ignore */
    }
  }

  private sendYoutubeCommand(func: string, args: unknown[] = []): void {
    this.postToYoutube({ event: 'command', func, args, id: 'yt-page-embed' });
  }

  /** Desktop only: keep the embed on the highest rendition the video offers. */
  private pinDesktopYoutubeQuality(info?: Record<string, unknown> | null, playerState?: number): void {
    const key = this.selected?.id || '';
    for (const command of this.youtubeQualityPin.commands(key, info, playerState)) {
      this.sendYoutubeCommand(command.func, command.args);
    }
  }

  private ytSoundOnId = '';
  /** Set only when the user opens the equalizer on this page. */
  private youtubeEqFromPage = false;

  private onYoutubeProgressMessage(event: MessageEvent): void {
    if (this.destroyed || this.playerOpen || !this.embedUrl) {
      return;
    }
    const origin = (event.origin || '').toLowerCase();
    if (!origin.includes('youtube.com') && !origin.includes('youtube-nocookie.com')) {
      return;
    }
    let data: unknown = event.data;
    if (typeof data === 'string') {
      try {
        data = JSON.parse(data);
      } catch {
        return;
      }
    }
    if (!data || typeof data !== 'object') {
      return;
    }
    const payload = data as {
      event?: string;
      info?: number | Record<string, unknown>;
    };
    this.ytApiListening = true;
    if (payload.event === 'onError') {
      this.ngZone.run(() => {
        if (!this.destroyed && !this.playerOpen && this.embedUrl) {
          this.onQueueVideoUnavailable();
        }
      });
      return;
    }
    if (payload.event === 'onReady') {
      this.activateYoutubeSound();
      this.pinDesktopYoutubeQuality();
    }
    if (payload.event === 'onStateChange' && typeof payload.info === 'number') {
      this.noteSleepState(payload.info);
      if (payload.info === 1 || payload.info === 5) {
        this.activateYoutubeSound();
      }
      this.pinDesktopYoutubeQuality(null, payload.info);
      this.scheduleYoutubeProgress({ playerState: payload.info });
      return;
    }
    const info = payload.info;
    if (!info || typeof info !== 'object' || Array.isArray(info)) {
      return;
    }
    const playerState = info['playerState'];
    this.pinDesktopYoutubeQuality(info, typeof playerState === 'number' ? playerState : undefined);
    const currentTime = info['currentTime'];
    const duration = info['duration'];
    const update: { currentTime?: number; duration?: number; playerState?: number } = {};
    if (typeof playerState === 'number') {
      update.playerState = playerState;
      this.noteSleepState(playerState);
    }
    if (typeof currentTime === 'number' && Number.isFinite(currentTime)) {
      update.currentTime = Math.max(0, currentTime);
    }
    if (typeof duration === 'number' && Number.isFinite(duration) && duration > 0) {
      update.duration = duration;
    }
    if (
      update.playerState === undefined &&
      update.currentTime === undefined &&
      update.duration === undefined
    ) {
      return;
    }
    this.scheduleYoutubeProgress(update);
  }

  private applyYoutubePlayerState(state: number): void {
    if (state === 1 || state === 3) {
      this.playbackPaused = false;
      if (state === 1) {
        this.queueUnavailableStreak = 0;
      }
    } else if (state === 2) {
      if (!this.userHold && this.asleep()) {
        this.holdScreen();
        this.handshakeYoutubePlayer();
        this.sendYoutubeCommand('playVideo');
        this.kickPlaybackThroughSleep();
        return;
      }
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        return;
      }
      this.playbackPaused = true;
    }
    if (state !== 0) {
      return;
    }
    this.playbackPaused = true;
    if (this.playbackDurationSec > 0) {
      this.playbackCurrentSec = this.playbackDurationSec;
    }
    if (this.endedHandledSync) {
      this.endedHandledSync = false;
      return;
    }
    this.onQueueVideoEnded();
  }

  canLinkVideo(item: YoutubeItem | null | undefined): boolean {
    return item?.kind === 'video' && isYoutubeVideoId(item.id);
  }

  openInVideoshow(): void {
    const item = this.selected;
    if (!this.canLinkVideo(item) || !this.videoshowModalComponent) {
      return;
    }
    this.exitTheater();
    this.exitLandscapeFullscreen(false);
    this.videoshowRestorePip = this.playerOpen;
    this.stopPlayAll();
    this.userHold = true;
    this.releaseScreenHold();
    if (this.clientRecordingActive) {
      this.stopActiveRecording();
    }
    this.embedUrl = null;
    this.stopYoutubeProgressWatch();
    if (this.playerOpen) {
      this.youtubePlayer.close();
    }
    const sources: VideoshowVideoSource[] = [];
    const seen = new Set<string>();
    for (const it of this.items) {
      const id = (it.id || '').trim();
      if (it.kind !== 'video' || !isYoutubeVideoId(id) || seen.has(id)) {
        continue;
      }
      seen.add(id);
      sources.push({ youtubeVideoId: id, fileName: it.title });
    }
    const selectedId = (item!.id || '').trim();
    let startIndex = sources.findIndex((source) => source.youtubeVideoId === selectedId);
    if (startIndex < 0) {
      sources.unshift({ youtubeVideoId: selectedId, fileName: item!.title });
      startIndex = 0;
    }
    this.videoshowModalComponent.open(sources, item!.title || '', false, 0, startIndex);
  }

  onVideoshowClosed(): void {
    const item = this.selected;
    const restorePip = this.videoshowRestorePip;
    this.videoshowRestorePip = false;
    if (!item) {
      return;
    }
    if (restorePip) {
      this.youtubePlayer.open(item);
      return;
    }
    this.embedUrl = this.buildEmbedUrl(item, true);
    this.scheduleLandscapeSync();
  }

  openLinkToEventModal(): void {
    if (!this.canLinkVideo(this.selected) || !this.linkToEventModal) {
      return;
    }
    this.linkTarget = this.selected;
    this.linkEventsList = [];
    this.linkEventsFilter = '';
    this.linkEventsTypeFilter = '';
    this.linkEventsLoading = true;
    this.linkEventsError = false;
    this.linkSavingEventId = null;
    this.linkFeedbackKey = null;
    this.linkFeedbackParams = {};
    this.linkFeedbackKind = null;
    if (this.linkFeedbackTimer !== undefined) {
      clearTimeout(this.linkFeedbackTimer);
      this.linkFeedbackTimer = undefined;
    }
    this.linkModalRef = this.modalService.open(this.linkToEventModal, {
      size: 'lg',
      centered: true,
      windowClass: 'yt-link-event-modal',
      backdropClass: 'yt-link-event-modal-backdrop',
      modalDialogClass: 'yt-link-event-modal-dialog'
    });
    this.linkModalRef.dismissed.subscribe(() => this.onLinkModalClosed());
    this.linkModalRef.closed.subscribe(() => this.onLinkModalClosed());
    this.streamEventsForLink();
  }

  cancelLinkToEventModal(): void {
    this.linkModalRef?.dismiss();
  }

  private closeLinkToEventModal(): void {
    try {
      this.linkModalRef?.dismiss();
    } catch {
      /* already closed */
    }
    this.onLinkModalClosed();
  }

  private onLinkModalClosed(): void {
    this.linkEventsStreamSub?.unsubscribe();
    this.linkEventsStreamSub = undefined;
    this.linkModalRef = null;
    this.linkSavingEventId = null;
    this.linkTarget = null;
  }

  filteredLinkEvents(): Evenement[] {
    const term = (this.linkEventsFilter ?? '').trim().toLowerCase();
    const typeFilter = (this.linkEventsTypeFilter ?? '').trim();
    const list = this.linkEventsList;
    let out = !term
      ? list
      : list.filter((e) => (e.evenementName ?? '').toLowerCase().includes(term));
    if (typeFilter) {
      out = out.filter((e) => (e.type ?? '') === typeFilter);
    }
    return [...out].sort((a, b) => {
      const dA = a?.beginEventDate ? new Date(a.beginEventDate).getTime() : 0;
      const dB = b?.beginEventDate ? new Date(b.beginEventDate).getTime() : 0;
      return dB - dA;
    });
  }

  linkEventTypeLabelKey(typeId: string | undefined | null): string {
    const id = (typeId ?? '').trim();
    if (!id) {
      return '';
    }
    const found = this.linkEventTypeOptions.find((o) => o.value === id);
    return found ? found.labelKey : id;
  }

  linkEventDateLabel(ev: Evenement): string {
    const d = ev?.beginEventDate ? new Date(ev.beginEventDate) : null;
    if (!d || Number.isNaN(d.getTime())) {
      return '';
    }
    try {
      return d.toLocaleDateString(this.translate.currentLang || 'fr', {
        year: 'numeric',
        month: 'short',
        day: 'numeric'
      });
    } catch {
      return d.toISOString().slice(0, 10);
    }
  }

  canSubmitLinkForEvent(ev: Evenement): boolean {
    return !!ev?.id && this.linkSavingEventId == null && this.canLinkVideo(this.linkTarget);
  }

  onSelectEventForLink(ev: Evenement): void {
    const item = this.linkTarget;
    const eventId = ev?.id?.trim();
    if (!eventId || !this.canLinkVideo(item) || this.linkSavingEventId) {
      return;
    }
    const videoId = (item!.id || '').trim();
    if (this.eventAlreadyHasYoutube(ev, videoId)) {
      this.linkFeedbackKey = 'YOUTUBE.LINK_ALREADY';
      this.linkFeedbackParams = { name: ev.evenementName };
      this.linkFeedbackKind = 'error';
      return;
    }
    const user = this.membersService.getUser();
    const description = (item!.title || '').trim().slice(0, 200);
    const urlEvent = new UrlEvent(
      'YOUTUBE',
      new Date(),
      user?.userName || '',
      youtubeWatchUrl(videoId),
      description
    );
    this.linkSavingEventId = eventId;
    this.linkFeedbackKey = null;
    this.linkSaveSub?.unsubscribe();
    this.linkSaveSub = this.evenementsService.addUrlEvent(eventId, urlEvent).subscribe({
      next: (updated) => {
        this.ngZone.run(() => {
          this.linkSavingEventId = null;
          if (updated) {
            const idx = this.linkEventsList.findIndex((e) => e.id === eventId);
            if (idx >= 0) {
              this.linkEventsList = [
                ...this.linkEventsList.slice(0, idx),
                updated,
                ...this.linkEventsList.slice(idx + 1)
              ];
            }
          }
          this.linkFeedbackKey = 'YOUTUBE.LINK_SUCCESS';
          this.linkFeedbackParams = { name: ev.evenementName };
          this.linkFeedbackKind = 'success';
          if (this.linkFeedbackTimer !== undefined) {
            clearTimeout(this.linkFeedbackTimer);
          }
          this.linkFeedbackTimer = setTimeout(() => {
            this.linkModalRef?.close();
          }, YoutubeWatcherComponent.LINK_FEEDBACK_AUTO_CLOSE_MS);
        });
      },
      error: () => {
        this.ngZone.run(() => {
          this.linkSavingEventId = null;
          this.linkFeedbackKey = 'YOUTUBE.LINK_ERROR';
          this.linkFeedbackParams = { name: ev.evenementName };
          this.linkFeedbackKind = 'error';
        });
      }
    });
  }

  private eventAlreadyHasYoutube(ev: Evenement, videoId: string): boolean {
    return (ev.urlEvents || []).some((u) => parseYoutubeVideoId(u?.link) === videoId);
  }

  private streamEventsForLink(): void {
    this.linkEventsStreamSub?.unsubscribe();
    const userId = this.membersService.getUser()?.id ?? '';
    this.linkEventsStreamSub = this.evenementsService.streamEvents('*', userId).subscribe({
      next: (s: StreamedEvent) => {
        this.ngZone.run(() => {
          if (s.type === 'event' && s.data && typeof s.data === 'object' && 'id' in s.data) {
            const incoming = s.data as Evenement;
            const existsIdx = this.linkEventsList.findIndex((e) => e.id === incoming.id);
            if (existsIdx === -1) {
              this.linkEventsList = [...this.linkEventsList, incoming];
            }
          } else if (s.type === 'complete') {
            this.linkEventsLoading = false;
          }
        });
      },
      error: () => {
        this.ngZone.run(() => {
          this.linkEventsLoading = false;
          this.linkEventsError = true;
        });
      },
      complete: () => {
        this.ngZone.run(() => {
          this.linkEventsLoading = false;
        });
      }
    });
  }

  private syncUrl(preferId?: string | null): Promise<boolean> {
    const queryParams: Record<string, string | null> = {
      q: this.query.trim() || null,
      type: this.type !== 'video' ? this.type : null,
      cat: this.apiCategory() || null,
      region: this.regionCode !== this.regionFromUiLang(this.translate.currentLang) ? this.regionCode : null,
      channel: this.channelId || null,
      sort: this.sortKey !== 'relevance' ? this.sortKey : null,
      dir: this.sortDir !== this.defaultSortDir(this.sortKey) ? this.sortDir : null,
      id: preferId || this.selected?.id || null
    };
    return this.router.navigate([], {
      relativeTo: this.route,
      queryParams,
      queryParamsHandling: '',
      replaceUrl: true
    });
  }
}
