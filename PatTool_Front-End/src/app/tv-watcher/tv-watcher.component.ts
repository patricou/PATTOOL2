import {
  ChangeDetectorRef,
  Component,
  ElementRef,
  HostBinding,
  HostListener,
  OnDestroy,
  OnInit,
  ViewChild
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, NavigationStart, Router, RouterLink } from '@angular/router';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { Subject, Subscription, forkJoin, of, firstValueFrom } from 'rxjs';
import { debounceTime, distinctUntilChanged, catchError, filter } from 'rxjs/operators';
import Hls from 'hls.js';

import { ApiService, ArteProgram, ArteSection, IaProgram, IaSection, TvChannel, TvCountry, TvEpgBrowseChannel, TvEpgNow, TvEpgProgramme, TvEpgSearchHit, TvFilterPreference, TvRecording, TvRecordingStatus, TvStreamDiagnoseResult } from '../services/api.service';
import { KeycloakService } from '../keycloak/keycloak.service';
import { TvPlayerService } from '../services/tv-player.service';
import { FriendsService } from '../services/friends.service';
import { MembersService } from '../services/members.service';
import { FriendGroup } from '../model/friend';
import { environment } from '../../environments/environment';
import {
  decodeShareQueryValue,
  decodeShareStreamToken,
  encodeShareQueryValue,
  encodeShareStreamToken,
  isArteReplayVod,
  isArteVirtual,
  isCanalGroupVirtual,
  isFranceTvVirtual,
  internetArchiveIdFromVirtualUrl,
  isInternetArchiveVirtual,
  isKeepAliveVirtualLive,
  isM6GroupVirtual,
  isProgressiveVod,
  isRadioFranceVirtual,
  isRtsVirtual,
  isShareSafeStreamToken,
  isCapTerreChannel,
  usesPacedLiveWindow,
  usesTightLiveWindow,
  isTf1Virtual,
  needsProactiveTokenRenewal,
  resolveTvStreamUrl,
  shouldSkipTvLiveEdgeWatchdog,
  virtualStreamFromShareChannelId
} from './tv-stream.util';
import {
  formatTvPlayErrorDisplay,
  resolveTvStreamErrorMessage
} from './tv-stream-error.util';
import { groupIconFaClass, groupI18nKey } from './tv-group-icon.util';
import { epgLookupKey, resolveEpgChannelId } from './tv-epg.util';
import {
  attachTvHlsLiveSyncWatchdog,
  attachTvSlowMirrorPaceGuard,
  attachTvUnderrunSpinnerWatch,
  createTvHlsConfig,
  disableTvSubtitles,
  isTvHlsForbiddenError,
  isTvHlsSubtitleError,
  resetTvMediaElement,
  resyncTvHlsAv,
  tryRecoverTvHlsError,
  type TvHlsRecoverAttempts
} from './tv-hls-config';
import { tvPlayLog } from './tv-play-log';
import {
  FranceTvTokenKeeper,
  startFranceTvTokenKeeper
} from './tv-francetv-refresh';
import { bustVirtualLiveCache, preflightVirtualLive, virtualLiveKeepAliveFromUrl } from './tv-virtual-live-keepalive';
import { TvEpgBrowserComponent } from './tv-epg-browser.component';
import { TvGlobalFilterModalComponent } from './tv-global-filter-modal.component';
import { readMediaSkin, writeMediaSkin, mediaSkinAfterAccountLoad } from '../services/media-skin';
import { YoutubeEqualizerService } from '../services/youtube-equalizer.service';
import { YoutubeEqualizerModalComponent } from '../youtube-watcher/youtube-equalizer-modal.component';
import { clipNowTickerText, NowTickerComponent, NowTickerItem } from '../shared/now-ticker.component';
import { VideoshowCloseState, VideoshowModalComponent, VideoshowVideoSource } from '../shared/videoshow-modal/videoshow-modal.component';

type TvListMode = 'catalog' | 'favorites' | 'recordings' | 'arte' | 'ia';
type RecordingVisibilityPreset = 'private' | 'public' | 'friends' | 'friendGroups';
export type TvSkin =
  | 'classic'
  | 'artdeco'
  | 'synthwave'
  | 'spaceage'
  | 'military'
  | 'steampunk'
  | 'aurora'
  | 'aurorose'
  | 'aurazur'
  | 'auraube'
  | 'noir'
  | 'bamboo'
  | 'porcelain'
  | 'carbon'
  | 'candy'
  | 'espace'
  | 'jazz'
  | 'sakura'
  | 'dune'
  | 'lagoon'
  | 'ember'
  | 'atelier'
  | 'glacier'
  | 'encre'
  | 'chaux'
  | 'abysse'
  | 'kanizsa'
  | 'cafewall'
  | 'penrose'
  | 'scintille'
  | 'barber'
  | 'ebbinghaus'
  | 'zollner'
  | 'necker'
  | 'ouchi'
  | 'ehrenstein'
  | 'safran'
  | 'matcha'
  | 'grenat'
  | 'citron'
  | 'patine'
  | 'lavande'
  | 'corail'
  | 'iris'
  | 'miel'
  | 'pistache'
  | 'standard'
  | 'standard2';

const TV_SKINS: readonly TvSkin[] = [
  'classic',
  'artdeco',
  'synthwave',
  'spaceage',
  'military',
  'steampunk',
  'aurora',
  'aurorose',
  'aurazur',
  'auraube',
  'noir',
  'bamboo',
  'porcelain',
  'carbon',
  'candy',
  'espace',
  'jazz',
  'sakura',
  'dune',
  'lagoon',
  'ember',
  'atelier',
  'glacier',
  'encre',
  'chaux',
  'abysse',
  'kanizsa',
  'cafewall',
  'penrose',
  'scintille',
  'barber',
  'ebbinghaus',
  'zollner',
  'necker',
  'ouchi',
  'ehrenstein',
  'safran',
  'matcha',
  'grenat',
  'citron',
  'patine',
  'lavande',
  'corail',
  'iris',
  'miel',
  'pistache',
  'standard',
  'standard2'
];

@Component({
  selector: 'app-tv-watcher',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink, TranslateModule, TvEpgBrowserComponent, TvGlobalFilterModalComponent, YoutubeEqualizerModalComponent, NowTickerComponent, VideoshowModalComponent],
  templateUrl: './tv-watcher.component.html',
  styleUrls: ['./tv-watcher.component.css', './tv-skins.css']
})
export class TvWatcherComponent implements OnInit, OnDestroy {
  @ViewChild('videoEl')
  set videoElRef(ref: ElementRef<HTMLVideoElement> | undefined) {
    if (this.boundEqVideo) {
      this.boundEqVideo.removeEventListener('playing', this.onEqVideoPlaying);
    }
    this.videoEl = ref;
    this.bindLandscapeVideoFsListener(ref?.nativeElement || null);
    this.boundEqVideo = ref?.nativeElement || null;
    if (this.boundEqVideo) {
      this.boundEqVideo.addEventListener('playing', this.onEqVideoPlaying);
      if (!this.boundEqVideo.paused) {
        this.onEqVideoPlaying();
      }
    }
  }
  videoEl?: ElementRef<HTMLVideoElement>;
  private boundEqVideo: HTMLVideoElement | null = null;
  private readonly onEqVideoPlaying = (): void => {
    if (!this.pageAlive || this.isFloatingOpen) {
      return;
    }
    const el = this.boundEqVideo || this.videoEl?.nativeElement || null;
    if (!el || el.paused) {
      return;
    }
    if (!this.selectedChannel && !this.playingRecording) {
      return;
    }
    this.prepareEqMedia(el);
    void this.engageEqualizer(el);
  };

  /** CORS mode before the element is captured, same as the radio player. */
  private prepareEqMedia(el: HTMLVideoElement): void {
    el.crossOrigin = 'anonymous';
    el.dataset['patTv'] = '1';
  }

  private async engageEqualizer(el: HTMLVideoElement): Promise<void> {
    if (!this.pageAlive || this.isFloatingOpen || !this.equalizer.wantsProcessing) {
      return;
    }
    void this.equalizer.resume();
    this.equalizer.engageMedia(el);
  }
  @ViewChild('eqModal') eqModal?: YoutubeEqualizerModalComponent;
  @ViewChild('videoshowModalComponent') videoshowModalComponent?: VideoshowModalComponent;
  videoshowAccent = '';
  private videoshowPageAt = 0;
  eqLive = false;
  private eqSourceLive = false;
  private eqSub?: Subscription;

  countries: TvCountry[] = [];
  channels: TvChannel[] = [];
  favorites: TvChannel[] = [];
  favoriteIds = new Set<string>();
  recordings: TvRecording[] = [];

  listMode: TvListMode = 'favorites';
  selectedCountry = 'all';
  selectedGroup = '';
  /** Filter by channel name / group / country. */
  channelQuery = '';
  /** Quick list filter above the tabs (AND with the global filter). */
  sidebarFilterQuery = '';
  /** When true, the channel list is folded so the player can use the width. */
  sidebarCollapsed = false;
  /** Filter by EPG programme title (server-side search). */
  programQuery = '';
  selectedChannel: TvChannel | null = null;
  tickerEnabled = false;
  private tickerPrefTouched = false;
  private static readonly TICKER_KEY = 'pattool.tv.ticker-enabled';
  /** Playback of a finished recording (mutually exclusive with live channel stream). */
  playingRecording: TvRecording | null = null;
  /** Hint when « all countries » is selected but the query is too short. */
  worldwideSearchHint = false;

  /** Shared sidebar list page size (catalog / favorites / recordings). */
  listPageSize = 50;
  /** 1-based page for catalog (server-paged when worldwide). */
  catalogPage = 1;
  catalogPages = 1;
  /** 1-based page for favorites (client-paged). */
  favoritesPage = 1;
  /** 1-based page for recordings (client-paged). */
  recordingsPage = 1;

  /** ARTE replay catalog (proxied EMAC). */
  arteSections: ArteSection[] = [];
  arteSection = 'MOST_RECENT';
  artePage = 1;
  artePages = 1;
  artePageSize = 20;
  arteTotal = 0;
  isLoadingArte = false;
  arteError = '';
  private arteMetaById = new Map<string, ArteProgram>();

  /** Internet Archive movie catalog. */
  iaSections: IaSection[] = [];
  iaSection = 'RECENT';
  iaPage = 1;
  iaPages = 1;
  iaPageSize = 50;
  iaTotal = 0;
  isLoadingIa = false;
  iaError = '';
  private iaMetaById = new Map<string, IaProgram>();

  isLoadingCountries = false;
  isLoadingChannels = false;
  isLoadingFavorites = false;
  favoriteBusyId = '';
  playError = '';
  channelsError = '';
  countriesError = '';
  favoritesError = '';
  favoritesHint = '';
  recordingsError = '';
  recordingsHint = '';
  isLoadingRecordings = false;
  recordingBusy = false;
  /** Recording id currently being downloaded (spinner on that row). */
  downloadingRecordingId = '';
  recordingStatus: TvRecordingStatus | null = null;
  /** True after the first capability probe (success or error). */
  recordingStatusLoaded = false;
  /** Browser-side capture in progress (MediaRecorder). */
  clientRecordingActive = false;
  /** Live elapsed seconds while recording (updated by tick). */
  recordingElapsedSec = 0;
  /** Accumulated blob size while recording. */
  recordingBytes = 0;
  /** Keycloak session expiry (Unix seconds), refreshed each tick. */
  recordingSessionExpiresAt: number | null = null;
  private mediaRecorder: MediaRecorder | null = null;
  private recordedChunks: Blob[] = [];
  private clientRecordStartedAt = 0;
  private clientRecordChannel: TvChannel | null = null;
  private recordAutoStopTimer: ReturnType<typeof setTimeout> | null = null;
  private recordStatsTimer: ReturnType<typeof setInterval> | null = null;
  private recordDrawTimer: ReturnType<typeof setInterval> | null = null;
  private recordCanvas: HTMLCanvasElement | null = null;
  private recordAudioCtx: AudioContext | null = null;
  private recordAudioSource: MediaElementAudioSourceNode | null = null;
  private recordAudioDest: MediaStreamAudioDestinationNode | null = null;
  private recordAudioSpeakersConnected = false;
  private recordFinalizing = false;
  private recordDidFinalize = false;
  private lastRecordTokenRefreshAt = 0;
  /** Requested max duration when starting a recording (seconds). 0 = until max upload size. */
  recordDurationSec = 300;
  readonly recordDurationOptions = [
    { sec: 60, labelKey: 'TV.RECORD_DUR_1M' },
    { sec: 300, labelKey: 'TV.RECORD_DUR_5M' },
    { sec: 600, labelKey: 'TV.RECORD_DUR_10M' },
    { sec: 900, labelKey: 'TV.RECORD_DUR_15M' },
    { sec: 1800, labelKey: 'TV.RECORD_DUR_30M' },
    { sec: 0, labelKey: 'TV.RECORD_DUR_MAX' }
  ];
  /** Share dialog for a recording (owner only). */
  shareRecordingOpen = false;
  shareRecordingTarget: TvRecording | null = null;
  shareVisibilityPreset: RecordingVisibilityPreset = 'private';
  shareFriendGroupIds: string[] = [];
  shareFriendGroups: FriendGroup[] = [];
  shareFriendGroupsSorted: FriendGroup[] = [];
  shareCurrentMemberId = '';
  shareBusy = false;
  shareError = '';
  isMuted = false;
  /** 0–100, mirrored to HTMLVideoElement.volume */
  volumePercent = 100;
  /** Reload autoplay fell back to mute. Sound is retried without a click. */
  private autoplayMuted = false;
  private soundLiftTimer: ReturnType<typeof setTimeout> | undefined;
  private applyingAudio = false;
  /**
   * Buffering overlay. Setter always logs so mid-play spinners cannot appear silently.
   * Prefer assigning through this field rather than a parallel flag.
   */
  private playBuffering = false;
  get isBuffering(): boolean {
    return this.playBuffering;
  }
  set isBuffering(value: boolean) {
    const on = !!value;
    const changed = on !== this.playBuffering;
    this.playBuffering = on;
    if (!on && !changed) {
      return;
    }
    const video = this.videoEl?.nativeElement;
    const channel =
      this.selectedChannel?.name ||
      this.playingRecording?.channelName ||
      null;
    // Short stack to see *which* call site flipped the spinner.
    const stack = on
      ? (new Error().stack || '')
          .split('\n')
          .map((l) => l.trim())
          .filter((l) => l && !l.includes('set isBuffering') && !l.includes('tvPlayLog'))
          .slice(1, 5)
          .join(' ← ')
      : undefined;
    tvPlayLog(on ? 'spinner AFFICHÉ' : 'spinner MASQUÉ', {
      channel,
      what: on
        ? 'overlay « chargement » visible sur le player'
        : 'overlay « chargement » masqué',
      readyState: video?.readyState,
      networkState: video?.networkState,
      paused: video?.paused,
      currentTime: video ? Math.round(video.currentTime * 10) / 10 : null,
      stack
    });
  }
  tf1Configured: boolean | null = null;
  isPipActive = false;
  pipSupported = TvPlayerService.supportsVideoPictureInPicture();
  /** Channel bar + native controls: auto-hide after idle, show on hover. */
  chromeVisible = true;
  /** Share menu (WhatsApp / copy / native). */
  shareMenuOpen = false;
  epgBrowserOpen = false;
  globalFilterOpen = false;
  /** When true, channel/program/country/group filters stay applied across all tabs. */
  applyGlobalFilterToAllTabs = false;
  globalFilterPreference: TvFilterPreference = {
    applyToAllTabs: false,
    channelQuery: '',
    programQuery: '',
    country: 'all',
    group: ''
  };
  globalFilterGroups: string[] = [];
  isSavingGlobalFilter = false;
  shareFeedback = '';
  /** Brief status after manual A/V resync. */
  resyncFeedback = '';
  /** Already-translated channel status probe result (multiline OK). */
  channelStatusFeedback = '';
  channelStatusBusy = false;
  channelStatusOk: boolean | null = null;
  /** Brief on-video toast when france.tv Akamai token was renewed silently. */
  tokenRenewedToast = false;
  private tokenRenewedToastTimer: ReturnType<typeof setTimeout> | null = null;
  /** When true, leaving the page keeps playback in the floating player. */
  keepAliveOnNavigate = true;
  /** Off by default. When on, the current channel keeps playing on other PatTool pages. */
  continueOnNavigate = false;
  /** VOD offset to restore when the floating player is put back on the page. */
  private pendingResumeSec = 0;
  readonly tvSkins = TV_SKINS;
  tvSkin: TvSkin = 'classic';
  @HostBinding('class.tv-skin--classic') get skinClassic(): boolean { return this.tvSkin === 'classic'; }
  @HostBinding('class.tv-skin--artdeco') get skinArtdeco(): boolean { return this.tvSkin === 'artdeco'; }
  @HostBinding('class.tv-skin--synthwave') get skinSynthwave(): boolean { return this.tvSkin === 'synthwave'; }
  @HostBinding('class.tv-skin--spaceage') get skinSpaceage(): boolean { return this.tvSkin === 'spaceage'; }
  @HostBinding('class.tv-skin--military') get skinMilitary(): boolean { return this.tvSkin === 'military'; }
  @HostBinding('class.tv-skin--steampunk') get skinSteampunk(): boolean { return this.tvSkin === 'steampunk'; }
  @HostBinding('class.tv-skin--aurora') get skinAurora(): boolean { return this.tvSkin === 'aurora'; }
  @HostBinding('class.tv-skin--aurorose') get skinAurorose(): boolean { return this.tvSkin === 'aurorose'; }
  @HostBinding('class.tv-skin--aurazur') get skinAurazur(): boolean { return this.tvSkin === 'aurazur'; }
  @HostBinding('class.tv-skin--auraube') get skinAuraube(): boolean { return this.tvSkin === 'auraube'; }
  @HostBinding('class.tv-skin--noir') get skinNoir(): boolean { return this.tvSkin === 'noir'; }
  @HostBinding('class.tv-skin--bamboo') get skinBamboo(): boolean { return this.tvSkin === 'bamboo'; }
  @HostBinding('class.tv-skin--porcelain') get skinPorcelain(): boolean { return this.tvSkin === 'porcelain'; }
  @HostBinding('class.tv-skin--carbon') get skinCarbon(): boolean { return this.tvSkin === 'carbon'; }
  @HostBinding('class.tv-skin--candy') get skinCandy(): boolean { return this.tvSkin === 'candy'; }
  @HostBinding('class.tv-skin--espace') get skinEspace(): boolean { return this.tvSkin === 'espace'; }
  @HostBinding('class.tv-skin--jazz') get skinJazz(): boolean { return this.tvSkin === 'jazz'; }
  @HostBinding('class.tv-skin--sakura') get skinSakura(): boolean { return this.tvSkin === 'sakura'; }
  @HostBinding('class.tv-skin--dune') get skinDune(): boolean { return this.tvSkin === 'dune'; }
  @HostBinding('class.tv-skin--lagoon') get skinLagoon(): boolean { return this.tvSkin === 'lagoon'; }
  @HostBinding('class.tv-skin--ember') get skinEmber(): boolean { return this.tvSkin === 'ember'; }
  @HostBinding('class.tv-skin--atelier') get skinAtelier(): boolean { return this.tvSkin === 'atelier'; }
  @HostBinding('class.tv-skin--glacier') get skinGlacier(): boolean { return this.tvSkin === 'glacier'; }
  @HostBinding('class.tv-skin--encre') get skinEncre(): boolean { return this.tvSkin === 'encre'; }
  @HostBinding('class.tv-skin--chaux') get skinChaux(): boolean { return this.tvSkin === 'chaux'; }
  @HostBinding('class.tv-skin--abysse') get skinAbysse(): boolean { return this.tvSkin === 'abysse'; }
  @HostBinding('class.tv-skin--kanizsa') get skinKanizsa(): boolean { return this.tvSkin === 'kanizsa'; }
  @HostBinding('class.tv-skin--cafewall') get skinCafewall(): boolean { return this.tvSkin === 'cafewall'; }
  @HostBinding('class.tv-skin--penrose') get skinPenrose(): boolean { return this.tvSkin === 'penrose'; }
  @HostBinding('class.tv-skin--scintille') get skinScintille(): boolean { return this.tvSkin === 'scintille'; }
  @HostBinding('class.tv-skin--barber') get skinBarber(): boolean { return this.tvSkin === 'barber'; }
  @HostBinding('class.tv-skin--ebbinghaus') get skinEbbinghaus(): boolean { return this.tvSkin === 'ebbinghaus'; }
  @HostBinding('class.tv-skin--zollner') get skinZollner(): boolean { return this.tvSkin === 'zollner'; }
  @HostBinding('class.tv-skin--necker') get skinNecker(): boolean { return this.tvSkin === 'necker'; }
  @HostBinding('class.tv-skin--ouchi') get skinOuchi(): boolean { return this.tvSkin === 'ouchi'; }
  @HostBinding('class.tv-skin--ehrenstein') get skinEhrenstein(): boolean { return this.tvSkin === 'ehrenstein'; }
  @HostBinding('class.tv-skin--safran') get skinSafran(): boolean { return this.tvSkin === 'safran'; }
  @HostBinding('class.tv-skin--matcha') get skinMatcha(): boolean { return this.tvSkin === 'matcha'; }
  @HostBinding('class.tv-skin--grenat') get skinGrenat(): boolean { return this.tvSkin === 'grenat'; }
  @HostBinding('class.tv-skin--citron') get skinCitron(): boolean { return this.tvSkin === 'citron'; }
  @HostBinding('class.tv-skin--patine') get skinPatine(): boolean { return this.tvSkin === 'patine'; }
  @HostBinding('class.tv-skin--lavande') get skinLavande(): boolean { return this.tvSkin === 'lavande'; }
  @HostBinding('class.tv-skin--corail') get skinCorail(): boolean { return this.tvSkin === 'corail'; }
  @HostBinding('class.tv-skin--iris') get skinIris(): boolean { return this.tvSkin === 'iris'; }
  @HostBinding('class.tv-skin--miel') get skinMiel(): boolean { return this.tvSkin === 'miel'; }
  @HostBinding('class.tv-skin--pistache') get skinPistache(): boolean { return this.tvSkin === 'pistache'; }
  @HostBinding('class.tv-skin--standard') get skinStandard(): boolean { return this.tvSkin === 'standard'; }
  @HostBinding('class.tv-skin--standard2') get skinStandard2(): boolean { return this.tvSkin === 'standard2'; }
  skinMenuOpen = false;
  private skinChosenThisVisit = false;
  private skinLoadSub?: Subscription;
  private navLeaveSub?: Subscription;
  private leavePolicyApplied = false;
  private skinSaveSub?: Subscription;
  readonly canNativeShare =
    typeof navigator !== 'undefined' && typeof (navigator as Navigator).share === 'function';

  /** Total catalog size for the current country (or worldwide when country=all). */
  catalogTotalCount = 0;
  isLoadingCatalogCount = false;
  /** Exact match count for worldwide search (may exceed the truncated list length). */
  searchMatchTotal: number | null = null;
  searchListTruncated = false;

  /**
   * Mobile landscape: immersive TV stage (CSS + best-effort native fullscreen).
   * Set via HostBinding so the player can cover the viewport even if Fullscreen API is blocked.
   */
  @HostBinding('class.tv-landscape-fs') landscapeFullscreen = false;

  /**
   * Page stage: hide the app menu and the page title so the TV set can grow,
   * without the browser Fullscreen API or the edge-to-edge landscape stage.
   */
  @HostBinding('class.tv-focus') focusMode = false;

  /** EPG now/next keyed by lowercase XMLTV id. */
  epgById: Record<string, TvEpgNow> = {};
  isLoadingEpg = false;

  /** Server-side programme search results. */
  programSearchHits: TvEpgSearchHit[] = [];
  private programSearchEpgIds = new Set<string>();
  isLoadingProgramSearch = false;

  /** Full EPG schedule panel for the selected channel. */
  guideOpen = false;
  guideProgrammes: TvEpgProgramme[] = [];
  isLoadingGuide = false;
  guideError = '';

  private catalogCountSub?: Subscription;
  private arteProgramsSub?: Subscription;
  private iaProgramsSub?: Subscription;
  private hls: Hls | null = null;
  private detachHlsLiveSync: (() => void) | null = null;
  private detachUnderrunSpinner: (() => void) | null = null;
  private detachSlowMirrorPace: (() => void) | null = null;
  private franceTvKeeper: FranceTvTokenKeeper | null = null;
  private channelSearch$ = new Subject<string>();
  private programSearch$ = new Subject<string>();
  private channelSearchSub?: Subscription;
  private programSearchSub?: Subscription;
  private channelsSub?: Subscription;
  private resumeSub?: Subscription;
  private lastChannelSaveSub?: Subscription;
  private epgSub?: Subscription;
  private programSearchHttpSub?: Subscription;
  private guideSub?: Subscription;
  private recordingsPollTimer: ReturnType<typeof setInterval> | null = null;
  private epgRefreshTimer: ReturnType<typeof setInterval> | null = null;
  private restoredLastChannel = false;
  private chromeHideTimer: ReturnType<typeof setTimeout> | null = null;
  private shareFeedbackTimer: ReturnType<typeof setTimeout> | null = null;
  private resyncFeedbackTimer: ReturnType<typeof setTimeout> | null = null;
  private channelStatusFeedbackTimer: ReturnType<typeof setTimeout> | null = null;
  private playDeferTimer: ReturnType<typeof setTimeout> | null = null;
  private landscapeFsSuppressTimer: ReturnType<typeof setTimeout> | null = null;
  private pendingDownloadUrls: string[] = [];
  private downloadTimers: ReturnType<typeof setTimeout>[] = [];
  private recordCaptureStream: MediaStream | null = null;
  private pageAlive = true;
  /** After a left/right key crosses a server page, play the first or last row of the page that arrives. */
  private keyboardChannelPick: { edge: 'first' | 'last'; mode: TvListMode } | null = null;
  /** Deep-link channel id waiting for catalog load. */
  private pendingShareChannelId = '';
  private playGeneration = 0;
  private hlsRecoverAttempts: TvHlsRecoverAttempts = { network: 0, media: 0 };
  /**
   * Auto hard-restarts (destroy + re-resolve) for france.tv / TF1 / M6 after soft recovery fails.
   * Reset only on user channel select / manual restart — mid-play auto-restarts must not reset
   * the counter or IPTV mirrors would loop forever on a permanently bad stream.
   */
  private virtualLiveHardRestarts = 0;
  private static readonly MAX_VIRTUAL_LIVE_HARD_RESTARTS = 4;
  private static readonly CHROME_HIDE_MS = 2000;
  private static readonly LAST_CHANNEL_STORAGE_KEY = 'pattool.tv.last-channel';
  private static readonly KEEP_ALIVE_STORAGE_KEY = 'pattool.tv.keep-alive';
  private static readonly CONTINUE_STORAGE_KEY = 'pattool.tv.continue';
  private static readonly SIDEBAR_COLLAPSED_STORAGE_KEY = 'pattool.tv.sidebar-collapsed';
  private static readonly SKIN_STORAGE_KEY = 'pattool.tv.skin';
  private static readonly CATALOG_COUNT_STORAGE_KEY = 'pattool.tv.catalog-count';
  /** Max length for virtual stream tokens in share links (not full http URLs). */
  private static readonly SHARE_STREAM_MAX_LEN = 160;
  private static readonly EPG_REFRESH_MS = 5 * 60 * 1000;
  private static readonly LANDSCAPE_FS_BODY_CLASS = 'tv-landscape-fs';
  private static readonly FOCUS_BODY_CLASS = 'tv-focus';

  /** User dismissed immersive FS while still landscape — wait until portrait before auto-reentering. */
  private landscapeFsUserDismissed = false;
  private landscapeFsNativeRequested = false;
  private landscapeFsNativeActive = false;
  private landscapeFsSuppressDismiss = false;
  private landscapeOrientationMql: MediaQueryList | null = null;
  private landscapeFsVideoBound: HTMLVideoElement | null = null;
  private readonly onLandscapeOrientationMedia = (): void => this.syncLandscapeFullscreen();
  private readonly onLandscapeFsChange = (): void => this.onLandscapeNativeFullscreenChange();
  private readonly onLandscapeWebkitFsEnd = (): void => this.onLandscapeNativeFullscreenChange();

  constructor(
    private api: ApiService,
    private keycloak: KeycloakService,
    private tvPlayer: TvPlayerService,
    private cdr: ChangeDetectorRef,
    private route: ActivatedRoute,
    private translate: TranslateService,
    private friendsService: FriendsService,
    private membersService: MembersService,
    readonly equalizer: YoutubeEqualizerService,
    private router: Router,
    private hostRef: ElementRef<HTMLElement>
  ) {
    this.eqSub = new Subscription();
    this.eqSub.add(this.equalizer.sourceKind$.subscribe((kind) => {
      this.eqSourceLive = kind !== 'none';
      this.refreshEqIndicator();
    }));
    this.eqSub.add(this.equalizer.settings$.subscribe(() => {
      this.refreshEqIndicator();
      this.onEqVideoPlaying();
    }));
  }

  /** Pastille : le réglage enregistré est actif, même juste après un rechargement. */
  get eqActive(): boolean {
    return this.equalizer.wantsProcessing && (this.eqSourceLive || !!this.selectedChannel);
  }

  private refreshEqIndicator(): void {
    this.eqLive = this.eqSourceLive;
    this.cdr.markForCheck();
  }

  get isAllCountries(): boolean {
    return (this.selectedCountry || '').toLowerCase() === 'all';
  }

  /** True when the global filter is active and has at least one non-default value. */
  get hasActiveGlobalFilter(): boolean {
    if (!this.applyGlobalFilterToAllTabs) {
      return false;
    }
    return !!(
      this.channelQuery.trim()
      || this.programQuery.trim()
      || this.selectedGroup
      || (!this.isAllCountries && this.selectedCountry)
    );
  }

  get isLoggedIn(): boolean {
    return this.keycloak.isLoggedIn();
  }

  get isFloatingOpen(): boolean {
    return this.tvPlayer.isOpen;
  }

  openEqualizer(): void {
    const el = this.videoEl?.nativeElement;
    if (el && !this.isFloatingOpen && !this.clientRecordingActive) {
      this.prepareEqMedia(el);
      this.equalizer.attachMediaElement(el);
    } else {
      void this.equalizer.resume();
    }
    this.eqModal?.open();
  }

  get displayedChannels(): TvChannel[] {
    if (this.listMode === 'recordings') {
      return [];
    }
    const unpaged = this.unpagedDisplayedChannels;
    if (this.listMode === 'arte' || this.listMode === 'ia') {
      return unpaged;
    }
    // Worldwide catalog is already one server page.
    if (this.listMode === 'catalog' && this.isAllCountries) {
      return unpaged;
    }
    const page = this.listMode === 'favorites' ? this.favoritesPage : this.catalogPage;
    return this.sliceListPage(unpaged, page);
  }

  /** Filtered channel rows before client-side pagination (favorites / single-country catalog). */
  private get unpagedDisplayedChannels(): TvChannel[] {
    let source: TvChannel[];
    if (this.listMode === 'arte' || this.listMode === 'ia') {
      // Server already filters by section / global search; sidebar applies on top.
      source = this.channels;
    } else {
      source = this.listMode === 'favorites' ? this.favorites : this.channels;
      const channelQ = this.channelQuery.trim().toLowerCase();
      const programQ = this.programQuery.trim().toLowerCase();
      if (channelQ || programQ) {
        source = source.filter((ch) => {
          if (channelQ && !this.matchesChannelQuery(ch, channelQ)) {
            return false;
          }
          if (programQ && !this.matchesProgramQuery(ch, programQ)) {
            return false;
          }
          return true;
        });
      }
    }
    const quick = this.sidebarFilterQuery.trim().toLowerCase();
    if (!quick) {
      return source;
    }
    // Worldwide catalog already applied sidebar text server-side.
    if (this.listMode === 'catalog' && this.isAllCountries) {
      return source;
    }
    return source.filter((ch) => this.matchesSidebarFilter(ch, quick));
  }

  private sliceListPage(items: TvChannel[], page: number): TvChannel[] {
    const size = Math.max(1, this.listPageSize);
    const p = Math.max(1, page);
    const start = (p - 1) * size;
    return items.slice(start, start + size);
  }

  get favoritesPages(): number {
    if (this.listMode !== 'favorites') {
      return 1;
    }
    const total = this.unpagedDisplayedChannels.length;
    return Math.max(1, Math.ceil(total / Math.max(1, this.listPageSize)));
  }

  /** Catalog page count (server total when worldwide, filtered length otherwise). */
  get effectiveCatalogPages(): number {
    if (this.isAllCountries) {
      return Math.max(1, this.catalogPages);
    }
    return Math.max(1, Math.ceil(this.unpagedDisplayedChannels.length / Math.max(1, this.listPageSize)));
  }

  get recordingsPages(): number {
    const total = this.filteredRecordings.length;
    return Math.max(1, Math.ceil(total / Math.max(1, this.listPageSize)));
  }

  get pagedRecordings(): TvRecording[] {
    const size = Math.max(1, this.listPageSize);
    const p = Math.max(1, this.recordingsPage);
    const start = (p - 1) * size;
    return this.filteredRecordings.slice(start, start + size);
  }

  get activeRecording(): TvRecording | null {
    if (!this.clientRecordingActive) {
      return null;
    }
    return {
      id: 'local-recording',
      channelId: this.clientRecordChannel?.id,
      channelName: this.clientRecordChannel?.name || 'TV',
      channelLogo: this.clientRecordChannel?.logo,
      country: this.clientRecordChannel?.country,
      status: 'RUNNING',
      startedAt: new Date(this.clientRecordStartedAt).toISOString(),
      durationSec: this.recordDurationSec
    };
  }

  get supportsBrowserRecording(): boolean {
    if (typeof MediaRecorder === 'undefined') {
      return false;
    }
    const proto = HTMLVideoElement?.prototype as HTMLVideoElement & {
      captureStream?: () => MediaStream;
    };
    return typeof proto?.captureStream === 'function';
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
    if (!this.supportsBrowserRecording) {
      return 'TV.ERR_RECORD_UNAVAILABLE';
    }
    if (this.recordingStatusLoaded && this.recordingStatus?.enabled === false) {
      return 'TV.ERR_RECORD_UNAVAILABLE';
    }
    return 'TV.RECORD';
  }

  /** Upload size cap from capability probe (fallback 800 MB). */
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

  get recordingSessionExpiringSoon(): boolean {
    if (this.recordingSessionExpiresAt == null) {
      return false;
    }
    return this.recordingSessionExpiresAt * 1000 - Date.now() <= 5 * 60 * 1000;
  }

  get recordingSessionExpired(): boolean {
    if (this.recordingSessionExpiresAt == null) {
      return false;
    }
    return this.recordingSessionExpiresAt * 1000 <= Date.now();
  }

  get filteredRecordings(): TvRecording[] {
    const channelQ = this.channelQuery.trim().toLowerCase();
    const quick = this.sidebarFilterQuery.trim().toLowerCase();
    if (!channelQ && !quick) {
      return this.recordings;
    }
    return this.recordings.filter((r) => {
      const name = (r.channelName || '').toLowerCase();
      const status = (r.status || '').toLowerCase();
      if (channelQ && !name.includes(channelQ) && !status.includes(channelQ)) {
        return false;
      }
      if (quick && !name.includes(quick) && !status.includes(quick)) {
        return false;
      }
      return true;
    });
  }

  /** Number of channels matching the current list mode + filters (all pages). */
  get filteredChannelCount(): number {
    if (this.listMode === 'catalog' && this.isAllCountries) {
      if (this.searchMatchTotal != null && this.searchMatchTotal >= 0) {
        return this.searchMatchTotal;
      }
      return this.channels.length;
    }
    if (this.listMode === 'favorites' || (this.listMode === 'catalog' && !this.isAllCountries)) {
      // Prefer post-filter length (sidebar + channel/program) across all pages.
      return this.unpagedDisplayedChannels.length;
    }
    return this.displayedChannels.length;
  }

  /**
   * True when channel/program/group/sidebar filters narrow the catalog
   * (same thresholds as loadChannels / catalogChannelSearchQuery).
   */
  get hasCatalogSearchOrFilter(): boolean {
    if (this.isAllCountries) {
      return (
        this.channelQuery.trim().length >= 2
        || this.programQuery.trim().length >= 2
        || this.sidebarFilterQuery.trim().length >= 2
        || !!this.selectedGroup
      );
    }
    return !!(
      this.channelQuery.trim()
      || this.programQuery.trim()
      || this.sidebarFilterQuery.trim()
      || this.selectedGroup
    );
  }

  /**
   * Count shown on the « Toutes les TV » tab — always the catalog size for the
   * current country (or filtered catalog list), never the Favorites count.
   */
  get catalogTabCount(): number {
    if (this.listMode === 'favorites') {
      return this.catalogTotalCount > 0 ? this.catalogTotalCount : 0;
    }
    if (this.isAllCountries) {
      if (!this.hasCatalogSearchOrFilter && this.catalogTotalCount > 0) {
        return this.catalogTotalCount;
      }
      if (this.hasCatalogSearchOrFilter && this.searchMatchTotal != null && this.searchMatchTotal >= 0) {
        return this.searchMatchTotal;
      }
    }
    // Country catalog: prefer server total when the list is unfiltered.
    if (!this.isAllCountries && this.catalogTotalCount > 0 && !this.hasCatalogSearchOrFilter) {
      return this.catalogTotalCount;
    }
    return this.filteredChannelCount;
  }

  /** Exact TV count shown in the list header (catalog total or search match total). */
  get listHeaderChannelCount(): number {
    if (this.isAllCountries) {
      if (!this.hasCatalogSearchOrFilter) {
        return this.catalogTotalCount > 0 ? this.catalogTotalCount : 0;
      }
      if (this.searchMatchTotal != null) {
        return this.searchMatchTotal;
      }
    }
    if (!this.isAllCountries && this.catalogTotalCount > 0 && !this.hasCatalogSearchOrFilter) {
      return this.catalogTotalCount;
    }
    return this.filteredChannelCount;
  }

  /** Sidebar list is fetching channels / programmes / recordings. */
  get isLoadingChannelList(): boolean {
    switch (this.listMode) {
      case 'catalog':
        return this.isLoadingChannels;
      case 'favorites':
        return this.isLoadingFavorites;
      case 'arte':
        return this.isLoadingArte;
      case 'ia':
        return this.isLoadingIa;
      case 'recordings':
        return this.isLoadingRecordings;
      default:
        return false;
    }
  }

  get channelListLoadingKey(): string {
    switch (this.listMode) {
      case 'favorites':
        return 'TV.LOADING_FAVORITES';
      case 'arte':
        return 'TV.ARTE_LOADING';
      case 'ia':
        return 'TV.IA_LOADING';
      case 'recordings':
        return 'TV.RECORDINGS_LOADING';
      default:
        return 'TV.LOADING';
    }
  }

  /** Match channel name / group / country. */
  matchesChannelQuery(channel: TvChannel, queryLower: string): boolean {
    const q = (queryLower || '').trim().toLowerCase();
    if (!q || !channel) {
      return true;
    }
    if ((channel.name || '').toLowerCase().includes(q)) {
      return true;
    }
    if ((channel.group || '').toLowerCase().includes(q)) {
      return true;
    }
    if ((channel.country || '').toLowerCase().includes(q)) {
      return true;
    }
    return false;
  }

  /** Sidebar quick filter: name / group, plus ARTE·IA metadata when present. */
  matchesSidebarFilter(channel: TvChannel, queryLower: string): boolean {
    if (this.matchesChannelQuery(channel, queryLower)) {
      return true;
    }
    if (this.listMode === 'arte') {
      const meta = this.arteMetaFor(channel);
      if (meta) {
        const blob = [meta.title, meta.subtitle, meta.description, meta.genre]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (blob.includes(queryLower)) {
          return true;
        }
      }
    }
    if (this.listMode === 'ia') {
      const meta = this.iaMetaFor(channel);
      if (meta) {
        const blob = [meta.title, meta.subtitle, meta.description, meta.genre]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (blob.includes(queryLower)) {
          return true;
        }
      }
    }
    return false;
  }

  /** Match EPG programme via server search hits (full guide window). */
  matchesProgramQuery(channel: TvChannel, queryLower: string): boolean {
    const q = (queryLower || '').trim().toLowerCase();
    if (!q || !channel) {
      return true;
    }
    if (q.length < 2) {
      return true;
    }
    const epgId = resolveEpgChannelId(channel);
    if (epgId && this.programSearchEpgIds.has(epgLookupKey(epgId))) {
      return true;
    }
    // Fallback while search loads / for favorites without a hit yet.
    const epg = this.epgFor(channel);
    if ((epg?.now?.title || '').toLowerCase().includes(q)) {
      return true;
    }
    if ((epg?.next?.title || '').toLowerCase().includes(q)) {
      return true;
    }
    return false;
  }

  ngOnInit(): void {
    document.addEventListener('pointerdown', this.unlockSoundFromGesture, true);
    this.tickerEnabled = this.readTickerEnabled();
    this.loadTickerPreference();
    this.keepAliveOnNavigate = this.readKeepAlivePreference();
    this.continueOnNavigate = this.readContinuePreference();
    this.navLeaveSub = this.router.events
      .pipe(filter((e): e is NavigationStart => e instanceof NavigationStart))
      .subscribe((e) => {
        const next = (e.url || '').toLowerCase();
        if (next.includes('tv-watcher')) {
          return;
        }
        this.applyLeavePagePlaybackPolicy();
      });
    this.restoreSkinPreference();
    window.addEventListener('patradiolook', this.onSharedSkin);
    this.sidebarCollapsed = this.readSidebarCollapsedPreference();
    this.channelSearchSub = this.channelSearch$
      .pipe(debounceTime(280), distinctUntilChanged())
      .subscribe(() => {
        if (this.listMode === 'arte') {
          this.artePage = 1;
          this.loadArtePrograms();
        } else if (this.listMode === 'ia') {
          this.iaPage = 1;
          this.loadIaPrograms();
        } else if (this.listMode === 'catalog') {
          // Always reload catalog so the sidebar filter searches the full
          // country / worldwide list, then pagination applies on matches only.
          this.catalogPage = 1;
          this.loadChannels();
        } else {
          this.cdr.markForCheck();
        }
      });
    this.programSearchSub = this.programSearch$
      .pipe(debounceTime(320), distinctUntilChanged())
      .subscribe((q) => {
        this.runProgramSearch(q);
      });

    this.resumeSub = this.tvPlayer.resumeOnPage$.subscribe((channel) => {
      this.resumePagePlayback(channel);
    });
    const pending = this.tvPlayer.consumePendingResume();
    if (this.tvPlayer.isOsPipActive()) {
      // Back on the TV page while OS PiP still runs — keep one stream only.
      this.tvPlayer.detachPipHostOnly();
      this.selectedChannel =
        this.tvPlayer.osPipChannel || this.tvPlayer.snapshot.channel || this.selectedChannel;
      this.isPipActive = true;
      this.restoredLastChannel = true;
    } else if (pending) {
      this.restoredLastChannel = true;
      this.resumePagePlayback(pending);
    } else if (this.tvPlayer.isOpen && this.tvPlayer.snapshot.channel) {
      const channel = this.tvPlayer.snapshot.channel;
      this.selectedChannel = channel;
      this.restoredLastChannel = true;
      const pos = this.tvPlayer.playbackPosition();
      if (!pos.live && pos.seconds > 1) {
        this.pendingResumeSec = pos.seconds;
        this.tvPlayer.close({ resumeOnPage: true });
      }
    }

    this.loadCountries();
    this.loadFavorites();
    this.loadFilterPreferences();
    this.loadTf1Status();
    this.loadRecordingCapability();
    if (this.isLoggedIn) {
      this.loadRecordings();
    }
    // Worldwide count scans ~180 IPTV playlists — never warm it while Favorites is open
    // (it saturates the backend and makes « Chargement des favoris… » crawl).
    this.hydrateCatalogCountFromStorage();
    if (this.listMode === 'catalog') {
      this.loadCatalogCount();
      this.loadChannels();
    }
    this.epgRefreshTimer = setInterval(() => this.refreshEpg(), TvWatcherComponent.EPG_REFRESH_MS);
    if (!this.tryOpenSharedChannelFromQuery()) {
      this.restoreLastWatchedChannel();
    }
    this.setupLandscapeFullscreenWatchers();
    this.syncLandscapeFullscreen();
  }

  ngOnDestroy(): void {
    window.removeEventListener('patradiolook', this.onSharedSkin);
    document.removeEventListener('pointerdown', this.unlockSoundFromGesture, true);
    this.clearSoundLiftTimer();
    this.pageAlive = false;
    if (this.boundEqVideo) {
      this.boundEqVideo.removeEventListener('playing', this.onEqVideoPlaying);
      this.boundEqVideo = null;
    }
    this.eqSub?.unsubscribe();
    this.eqModal?.close();
    this.equalizer.detachMediaElement(this.videoEl?.nativeElement);
    this.teardownLandscapeFullscreenWatchers();
    this.exitFocusMode(false);
    this.exitLandscapeFullscreen(false);
    this.clearChromeHideTimer();
    this.clearShareFeedbackTimer();
    this.clearResyncFeedbackTimer();
    this.clearChannelStatusFeedbackTimer();
    this.clearPlayDeferTimer();
    this.clearLandscapeFsSuppressTimer();
    this.stopRecordingsPoll();
    this.abortClientRecording(false);
    this.closeRecordingAudioGraph();
    if (this.epgRefreshTimer != null) {
      clearInterval(this.epgRefreshTimer);
      this.epgRefreshTimer = null;
    }
    this.epgSub?.unsubscribe();
    this.programSearchHttpSub?.unsubscribe();
    this.guideSub?.unsubscribe();
    this.channelSearchSub?.unsubscribe();
    this.programSearchSub?.unsubscribe();
    this.channelsSub?.unsubscribe();
    this.catalogCountSub?.unsubscribe();
    this.arteProgramsSub?.unsubscribe();
    this.iaProgramsSub?.unsubscribe();
    this.resumeSub?.unsubscribe();
    this.lastChannelSaveSub?.unsubscribe();
    this.skinLoadSub?.unsubscribe();
    this.skinSaveSub?.unsubscribe();
    this.navLeaveSub?.unsubscribe();
    this.applyLeavePagePlaybackPolicy();
    this.destroyPlayer();
    for (const t of this.downloadTimers) {
      clearTimeout(t);
    }
    this.downloadTimers = [];
    for (const url of this.pendingDownloadUrls) {
      URL.revokeObjectURL(url);
    }
    this.pendingDownloadUrls = [];
  }

  /**
   * Keep-alive ON + OS PiP active: hand the stream to a hidden shell host so PiP survives navigation.
   * Keep-alive OFF: stop page + floating playback (PiP ends with the page video).
   * Keep-alive ON without PiP: do not open the floating window — playback simply stops.
   * Continuer, when on, opens the floating window for the channel that is playing.
   */
  private applyLeavePagePlaybackPolicy(): void {
    if (this.leavePolicyApplied) {
      return;
    }
    this.leavePolicyApplied = true;
    if (this.continueOnNavigate && !this.tvPlayer.isPopoutActive) {
      const video = this.videoEl?.nativeElement;
      const playing = !!video && !video.paused && !video.ended && !this.playError;
      if (!this.tvPlayer.isOpen && this.selectedChannel && playing) {
        this.persistLastWatchedChannel(this.selectedChannel);
        this.tvPlayer.openFloating(this.selectedChannel);
      }
      if (this.tvPlayer.isOpen || this.tvPlayer.isPopoutActive) {
        return;
      }
    }
    if (!this.keepAliveOnNavigate) {
      if (this.tvPlayer.isOpen) {
        this.tvPlayer.close({ resumeOnPage: false });
      }
      this.tvPlayer.stopOsPip();
      this.exitPictureInPictureIfOwned();
      return;
    }
    if (this.tvPlayer.isPopoutActive || this.tvPlayer.isOpen) {
      // External pop-out or an already-open float already owns playback.
      return;
    }
    const ch = this.selectedChannel || this.tvPlayer.osPipChannel;
    const pipOwned = this.tvPlayer.isOsPipActive();
    if (!ch || this.playError || !pipOwned) {
      return;
    }
    this.persistLastWatchedChannel(ch);
    // Carrier already holds the stream + OS PiP; only register an invisible host.
    this.tvPlayer.openFloating(ch, { pipHostOnly: true });
  }

  private exitPictureInPictureIfOwned(): void {
    const video = this.videoEl?.nativeElement;
    if (video && document.pictureInPictureElement === video) {
      document.exitPictureInPicture().catch(() => undefined);
    }
  }

  /** Exit immersive landscape TV (portrait, floating handoff, or explicit dismiss). */
  exitLandscapeFullscreen(markDismissed = true): void {
    if (markDismissed && this.landscapeFullscreen) {
      this.landscapeFsUserDismissed = true;
    }
    if (!this.landscapeFullscreen && !document.body.classList.contains(TvWatcherComponent.LANDSCAPE_FS_BODY_CLASS)) {
      this.landscapeFsSuppressDismiss = true;
      this.exitOwnedNativeFullscreen();
      this.landscapeFsSuppressDismiss = false;
      return;
    }
    this.landscapeFullscreen = false;
    document.body.classList.remove(TvWatcherComponent.LANDSCAPE_FS_BODY_CLASS);
    this.landscapeFsSuppressDismiss = true;
    this.exitOwnedNativeFullscreen();
    this.clearLandscapeFsSuppressTimer();
    this.landscapeFsSuppressTimer = setTimeout(() => {
      this.landscapeFsSuppressTimer = null;
      this.landscapeFsSuppressDismiss = false;
    }, 0);
    // Landscape used showChrome(false) (sticky). Re-arm auto-hide for portrait.
    if (this.selectedChannel) {
      this.showChrome(true);
    } else {
      this.cdr.markForCheck();
    }
  }

  @HostListener('window:orientationchange')
  @HostListener('window:resize')
  onViewportOrientationMaybeChanged(): void {
    this.syncLandscapeFullscreen();
  }

  private setupLandscapeFullscreenWatchers(): void {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }
    this.landscapeOrientationMql = window.matchMedia('(orientation: landscape)');
    if (typeof this.landscapeOrientationMql.addEventListener === 'function') {
      this.landscapeOrientationMql.addEventListener('change', this.onLandscapeOrientationMedia);
    } else {
      // Safari < 14
      (this.landscapeOrientationMql as MediaQueryList & {
        addListener?: (cb: () => void) => void;
      }).addListener?.(this.onLandscapeOrientationMedia);
    }
    document.addEventListener('fullscreenchange', this.onLandscapeFsChange);
    document.addEventListener('webkitfullscreenchange', this.onLandscapeFsChange);
    this.bindLandscapeVideoFsListener(this.videoEl?.nativeElement || null);
  }

  private bindLandscapeVideoFsListener(video: HTMLVideoElement | null): void {
    if (this.landscapeFsVideoBound === video) {
      return;
    }
    if (this.landscapeFsVideoBound) {
      this.landscapeFsVideoBound.removeEventListener('webkitendfullscreen', this.onLandscapeWebkitFsEnd);
      this.landscapeFsVideoBound = null;
    }
    if (video) {
      video.addEventListener('webkitendfullscreen', this.onLandscapeWebkitFsEnd);
      this.landscapeFsVideoBound = video;
    }
  }

  private teardownLandscapeFullscreenWatchers(): void {
    this.clearLandscapeFsSuppressTimer();
    if (this.landscapeOrientationMql) {
      if (typeof this.landscapeOrientationMql.removeEventListener === 'function') {
        this.landscapeOrientationMql.removeEventListener('change', this.onLandscapeOrientationMedia);
      } else {
        (this.landscapeOrientationMql as MediaQueryList & {
          removeListener?: (cb: () => void) => void;
        }).removeListener?.(this.onLandscapeOrientationMedia);
      }
      this.landscapeOrientationMql = null;
    }
    document.removeEventListener('fullscreenchange', this.onLandscapeFsChange);
    document.removeEventListener('webkitfullscreenchange', this.onLandscapeFsChange);
    this.bindLandscapeVideoFsListener(null);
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
      this.isMobileLikeViewport()
      && this.isLandscapeOrientation()
      && !!this.selectedChannel
      && !this.isFloatingOpen
      && !this.tvPlayer.isPopoutActive
      && !this.landscapeFsUserDismissed
      && !this.focusMode
    );
  }

  /** TV set filling the page, menu and title hidden. Not browser fullscreen. */
  toggleFocusMode(event?: Event): void {
    event?.stopPropagation();
    if (this.focusMode) {
      this.exitFocusMode();
      return;
    }
    this.enterFocusMode();
  }

  enterFocusMode(): void {
    if (this.landscapeFullscreen) {
      this.exitLandscapeFullscreen(true);
    }
    this.focusMode = true;
    document.body.classList.add(TvWatcherComponent.FOCUS_BODY_CLASS);
  }

  exitFocusMode(syncLandscape = true): void {
    if (!this.focusMode && !document.body.classList.contains(TvWatcherComponent.FOCUS_BODY_CLASS)) {
      return;
    }
    this.focusMode = false;
    document.body.classList.remove(TvWatcherComponent.FOCUS_BODY_CLASS);
    if (syncLandscape) {
      this.syncLandscapeFullscreen();
    }
  }

  @HostListener('document:keydown', ['$event'])
  onFocusEscape(event: KeyboardEvent): void {
    if (event.key === 'Escape' && this.skinMenuOpen) {
      this.skinMenuOpen = false;
      this.cdr.markForCheck();
      return;
    }
    if (event.key !== 'Escape' || event.defaultPrevented || !this.focusMode) {
      return;
    }
    if (this.epgBrowserOpen || this.globalFilterOpen || this.eqModal?.isOpen) {
      return;
    }
    event.preventDefault();
    this.exitFocusMode();
  }

  /** Left/right walk the channel list on screen, across pages. One press, one channel. */
  @HostListener('document:keydown', ['$event'])
  onListArrow(event: KeyboardEvent): void {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') {
      return;
    }
    if (this.listArrowBlocked(event) || this.listMode === 'recordings' || !this.channelListForKeys().length) {
      return;
    }
    event.preventDefault();
    if (event.repeat) {
      return;
    }
    this.stepChannel(event.key === 'ArrowRight' ? 1 : -1);
  }

  private listArrowBlocked(event: KeyboardEvent): boolean {
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) {
      return true;
    }
    if (this.arrowFromField(event) || this.eqModal?.isOpen || document.querySelector('ngb-modal-window')) {
      return true;
    }
    return this.skinMenuOpen
      || this.shareMenuOpen
      || this.shareRecordingOpen
      || this.globalFilterOpen
      || this.epgBrowserOpen
      || this.guideOpen;
  }

  private arrowFromField(event: KeyboardEvent): boolean {
    for (const node of event.composedPath()) {
      if (!(node instanceof HTMLElement)) {
        continue;
      }
      const tag = node.tagName;
      const role = node.getAttribute('role');
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || node.isContentEditable || role === 'slider' || role === 'textbox') {
        return true;
      }
    }
    return false;
  }

  /** Worldwide, ARTE and Archive.org keep one server page in memory. The other lists are filtered locally. */
  private channelListIsServerPaged(): boolean {
    return this.listMode === 'arte'
      || this.listMode === 'ia'
      || (this.listMode === 'catalog' && this.isAllCountries);
  }

  private channelListForKeys(): TvChannel[] {
    if (this.listMode === 'recordings') {
      return [];
    }
    return this.channelListIsServerPaged() ? this.displayedChannels : this.unpagedDisplayedChannels;
  }

  private stepChannel(direction: 1 | -1): void {
    const list = this.channelListForKeys();
    if (!list.length) {
      return;
    }
    const id = (this.selectedChannel?.id || '').trim();
    const index = id ? list.findIndex((channel) => channel.id === id) : -1;
    if (index < 0) {
      const edge = direction > 0 ? 0 : list.length - 1;
      this.focusChannelInList(list[edge], this.channelListIsServerPaged() ? -1 : edge);
      return;
    }
    const next = index + direction;
    if (next >= 0 && next < list.length) {
      this.focusChannelInList(list[next], this.channelListIsServerPaged() ? -1 : next);
      return;
    }
    if (direction > 0) {
      if (this.shiftServerChannelPage(1)) {
        return;
      }
      // Still on a later page, or that page is loading: don't restart the current page.
      if (this.channelListIsServerPaged() && (this.serverChannelPage() > 1 || this.serverChannelPageLoading())) {
        return;
      }
      const first = list[0];
      if (first && first.id !== id) {
        this.focusChannelInList(first, this.channelListIsServerPaged() ? -1 : 0);
      }
      return;
    }
    if (this.shiftServerChannelPage(-1)) {
      return;
    }
    if (this.channelListIsServerPaged() && (this.serverChannelPage() < this.serverChannelPages() || this.serverChannelPageLoading())) {
      return;
    }
    const lastIndex = list.length - 1;
    const last = list[lastIndex];
    if (last && last.id !== id) {
      this.focusChannelInList(last, this.channelListIsServerPaged() ? -1 : lastIndex);
    }
  }

  private focusChannelInList(channel: TvChannel, unpagedIndex: number): void {
    if (unpagedIndex >= 0) {
      const page = Math.floor(unpagedIndex / Math.max(1, this.listPageSize)) + 1;
      if (this.listMode === 'favorites') {
        this.favoritesPage = page;
      } else if (this.listMode === 'catalog') {
        this.catalogPage = page;
      }
    }
    if (this.selectedChannel?.id !== channel.id) {
      this.selectChannel(channel);
    }
    this.scrollActiveListRow('.tv-channel-list .tv-channel-item.active');
  }

  private shiftServerChannelPage(direction: 1 | -1): boolean {
    const edge = direction > 0 ? 'first' : 'last';
    if (this.listMode === 'arte') {
      if (this.isLoadingArte) {
        return false;
      }
      if (direction > 0 && this.artePage < this.artePages) {
        this.artePage += 1;
      } else if (direction > 0 && this.artePage > 1) {
        this.artePage = 1;
      } else if (direction < 0 && this.artePage > 1) {
        this.artePage -= 1;
      } else if (direction < 0 && this.artePages > 1) {
        this.artePage = this.artePages;
      } else {
        return false;
      }
      this.keyboardChannelPick = { edge, mode: 'arte' };
      this.loadArtePrograms(true);
      return true;
    }
    if (this.listMode === 'ia') {
      if (this.isLoadingIa) {
        return false;
      }
      if (direction > 0 && this.iaPage < this.iaPages) {
        this.iaPage += 1;
      } else if (direction > 0 && this.iaPage > 1) {
        this.iaPage = 1;
      } else if (direction < 0 && this.iaPage > 1) {
        this.iaPage -= 1;
      } else if (direction < 0 && this.iaPages > 1) {
        this.iaPage = this.iaPages;
      } else {
        return false;
      }
      this.keyboardChannelPick = { edge, mode: 'ia' };
      this.loadIaPrograms(true);
      return true;
    }
    if (this.listMode === 'catalog' && this.isAllCountries) {
      if (this.isLoadingChannels) {
        return false;
      }
      if (direction > 0 && this.catalogPage < this.effectiveCatalogPages) {
        this.catalogPage += 1;
      } else if (direction > 0 && this.catalogPage > 1) {
        this.catalogPage = 1;
      } else if (direction < 0 && this.catalogPage > 1) {
        this.catalogPage -= 1;
      } else if (direction < 0 && this.effectiveCatalogPages > 1) {
        this.catalogPage = this.effectiveCatalogPages;
      } else {
        return false;
      }
      this.keyboardChannelPick = { edge, mode: 'catalog' };
      this.loadChannels(true);
      return true;
    }
    return false;
  }

  private serverChannelPage(): number {
    if (this.listMode === 'arte') {
      return this.artePage;
    }
    if (this.listMode === 'ia') {
      return this.iaPage;
    }
    return this.catalogPage;
  }

  private serverChannelPages(): number {
    if (this.listMode === 'arte') {
      return this.artePages;
    }
    if (this.listMode === 'ia') {
      return this.iaPages;
    }
    return this.effectiveCatalogPages;
  }

  private serverChannelPageLoading(): boolean {
    if (this.listMode === 'arte') {
      return this.isLoadingArte;
    }
    if (this.listMode === 'ia') {
      return this.isLoadingIa;
    }
    return this.isLoadingChannels;
  }

  private applyKeyboardChannelPick(): void {
    const pick = this.keyboardChannelPick;
    if (!pick || !this.pageAlive) {
      return;
    }
    this.keyboardChannelPick = null;
    if (pick.mode !== this.listMode) {
      return;
    }
    const list = this.displayedChannels;
    const channel = pick.edge === 'first' ? list[0] : list[list.length - 1];
    if (!channel) {
      return;
    }
    this.focusChannelInList(channel, -1);
  }

  private scrollActiveListRow(selector: string): void {
    setTimeout(() => {
      if (!this.pageAlive) {
        return;
      }
      const row = this.hostRef.nativeElement.querySelector(selector) as HTMLElement | null;
      row?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    });
  }

  private syncLandscapeFullscreen(): void {
    if (!this.isLandscapeOrientation()) {
      this.landscapeFsUserDismissed = false;
      this.exitLandscapeFullscreen(false);
      return;
    }
    if (this.canEnterLandscapeFullscreen()) {
      this.enterLandscapeFullscreen();
      return;
    }
    if (this.landscapeFullscreen && (!this.selectedChannel || this.isFloatingOpen || this.tvPlayer.isPopoutActive)) {
      this.exitLandscapeFullscreen(false);
    }
  }

  private enterLandscapeFullscreen(): void {
    if (!this.landscapeFullscreen) {
      this.landscapeFullscreen = true;
      document.body.classList.add(TvWatcherComponent.LANDSCAPE_FS_BODY_CLASS);
      this.showChrome(false);
      this.cdr.markForCheck();
    } else {
      document.body.classList.add(TvWatcherComponent.LANDSCAPE_FS_BODY_CLASS);
    }
    // Best-effort native FS (often blocked without a gesture — CSS mode still covers the screen).
    void this.requestLandscapeNativeFullscreen();
  }

  private async requestLandscapeNativeFullscreen(): Promise<void> {
    const video = this.videoEl?.nativeElement;
    if (!video || this.isFloatingOpen) {
      return;
    }
    const doc = document as Document & { webkitFullscreenElement?: Element | null };
    if (document.fullscreenElement || doc.webkitFullscreenElement) {
      return;
    }
    const anyVideo = video as HTMLVideoElement & {
      webkitDisplayingFullscreen?: boolean;
      webkitEnterFullscreen?: () => void;
    };
    if (anyVideo.webkitDisplayingFullscreen) {
      return;
    }
    this.landscapeFsNativeRequested = true;
    try {
      if (typeof anyVideo.webkitEnterFullscreen === 'function') {
        anyVideo.webkitEnterFullscreen();
        return;
      }
      const wrap = video.closest('.tv-video-wrap') as HTMLElement | null;
      const target = wrap || video;
      const req =
        target.requestFullscreen?.bind(target)
        || (target as HTMLElement & { webkitRequestFullscreen?: () => Promise<void> | void })
            .webkitRequestFullscreen?.bind(target);
      if (req) {
        await Promise.resolve(req());
      }
    } catch {
      // CSS immersive mode remains active.
    }
  }

  private exitOwnedNativeFullscreen(): void {
    const video = this.videoEl?.nativeElement as
      | (HTMLVideoElement & { webkitDisplayingFullscreen?: boolean; webkitExitFullscreen?: () => void })
      | undefined;
    try {
      if (video?.webkitDisplayingFullscreen && typeof video.webkitExitFullscreen === 'function') {
        video.webkitExitFullscreen();
      }
    } catch {
      /* ignore */
    }
    const doc = document as Document & {
      webkitFullscreenElement?: Element | null;
      webkitExitFullscreen?: () => Promise<void> | void;
    };
    const fsEl = document.fullscreenElement || doc.webkitFullscreenElement;
    if (!fsEl) {
      this.landscapeFsNativeRequested = false;
      return;
    }
    const wrap = video?.closest('.tv-video-wrap');
    const owned = this.landscapeFsNativeRequested || fsEl === video || (!!wrap && (fsEl === wrap || wrap.contains(fsEl)));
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
    const video = this.videoEl?.nativeElement as
      | (HTMLVideoElement & { webkitDisplayingFullscreen?: boolean })
      | undefined;
    const doc = document as Document & { webkitFullscreenElement?: Element | null };
    const fsEl = document.fullscreenElement || doc.webkitFullscreenElement || null;
    const wrap = video?.closest('.tv-video-wrap');
    const ours = !!(
      video?.webkitDisplayingFullscreen
      || (fsEl && (fsEl === video || (wrap && (fsEl === wrap || wrap.contains(fsEl)))))
    );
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
    // User left native FS while still landscape → don't auto-reenter until portrait.
    if (this.isLandscapeOrientation() && this.landscapeFullscreen) {
      this.exitLandscapeFullscreen(true);
    }
  }

  setContinueOnNavigate(enabled: boolean): void {
    this.continueOnNavigate = !!enabled;
    try {
      localStorage.setItem(TvWatcherComponent.CONTINUE_STORAGE_KEY, this.continueOnNavigate ? '1' : '0');
    } catch {
      /* private mode / quota */
    }
    this.cdr.markForCheck();
  }

  private readContinuePreference(): boolean {
    try {
      const raw = localStorage.getItem(TvWatcherComponent.CONTINUE_STORAGE_KEY);
      return raw === '1' || raw === 'true';
    } catch {
      return false;
    }
  }

  setKeepAliveOnNavigate(enabled: boolean): void {
    this.keepAliveOnNavigate = !!enabled;
    this.writeKeepAlivePreference(this.keepAliveOnNavigate);
    this.cdr.markForCheck();
  }

  toggleSidebarCollapsed(): void {
    this.sidebarCollapsed = !this.sidebarCollapsed;
    this.writeSidebarCollapsedPreference(this.sidebarCollapsed);
    this.cdr.markForCheck();
  }

  private readKeepAlivePreference(): boolean {
    try {
      const raw = localStorage.getItem(TvWatcherComponent.KEEP_ALIVE_STORAGE_KEY);
      if (raw === null) {
        return true;
      }
      return raw === '1' || raw === 'true';
    } catch {
      return true;
    }
  }

  private writeKeepAlivePreference(enabled: boolean): void {
    try {
      localStorage.setItem(TvWatcherComponent.KEEP_ALIVE_STORAGE_KEY, enabled ? '1' : '0');
    } catch {
      /* private mode / quota */
    }
  }

  private readSidebarCollapsedPreference(): boolean {
    try {
      const raw = localStorage.getItem(TvWatcherComponent.SIDEBAR_COLLAPSED_STORAGE_KEY);
      return raw === '1' || raw === 'true';
    } catch {
      return false;
    }
  }

  private writeSidebarCollapsedPreference(collapsed: boolean): void {
    try {
      localStorage.setItem(TvWatcherComponent.SIDEBAR_COLLAPSED_STORAGE_KEY, collapsed ? '1' : '0');
    } catch {
      /* private mode / quota */
    }
  }

  private static readonly ILLUSION_SKINS: readonly TvSkin[] = [
    'kanizsa',
    'cafewall',
    'penrose',
    'scintille',
    'barber',
    'ebbinghaus',
    'zollner',
    'necker',
    'ouchi',
    'ehrenstein'
  ];

  readonly illusionSkins = TvWatcherComponent.ILLUSION_SKINS;

  private static readonly SCENE_SKINS: readonly TvSkin[] = [
    'atelier', 'glacier', 'encre', 'chaux', 'abysse'
  ];

  readonly sceneSkins = TvWatcherComponent.SCENE_SKINS;
  readonly standardSkins: readonly TvSkin[] = ['standard', 'standard2'];

  get sortedTvSkins(): TvSkin[] {
    const pinned = new Set<TvSkin>([
      ...TvWatcherComponent.ILLUSION_SKINS,
      ...TvWatcherComponent.SCENE_SKINS,
      'standard',
      'standard2'
    ]);
    const lang = this.translate.currentLang || this.translate.defaultLang || 'fr';
    return this.tvSkins.filter((skin) => !pinned.has(skin)).sort((a, b) =>
      this.translate.instant(this.skinNameKey(a)).localeCompare(
        this.translate.instant(this.skinNameKey(b)),
        lang,
        { sensitivity: 'base' }
      )
    );
  }

  trackTvSkin(_index: number, skin: TvSkin): string {
    return skin;
  }

  skinNameKey(skin: TvSkin): string {
    return `TV.SKIN_${skin.toUpperCase()}`;
  }

  skinDescKey(skin: TvSkin): string {
    return `TV.SKIN_${skin.toUpperCase()}_DESC`;
  }

  toggleSkinMenu(event: Event): void {
    event.stopPropagation();
    this.skinMenuOpen = !this.skinMenuOpen;
    this.cdr.markForCheck();
  }

  setTvSkin(skin: TvSkin): void {
    this.tvSkin = skin;
    this.skinMenuOpen = false;
    this.skinChosenThisVisit = true;
    this.writeLocalSkin(skin);
    this.saveRemoteSkin(skin);
    this.cdr.markForCheck();
  }

  private static isTvSkin(value: string | null | undefined): value is TvSkin {
    return !!value && (TV_SKINS as readonly string[]).includes(value);
  }

  private readLocalSkin(): TvSkin | null {
    const raw = readMediaSkin(TvWatcherComponent.SKIN_STORAGE_KEY);
    return TvWatcherComponent.isTvSkin(raw) ? raw : null;
  }

  private writeLocalSkin(skin: TvSkin): void {
    writeMediaSkin(skin);
  }

  private saveRemoteSkin(skin: TvSkin): void {
    if (!this.isLoggedIn) {
      return;
    }
    this.skinSaveSub?.unsubscribe();
    this.skinSaveSub = this.api.saveTvSkin(skin).pipe(catchError(() => of(null))).subscribe();
  }

  private readonly onSharedSkin = (): void => {
    const next = this.readLocalSkin();
    if (!next || next === this.tvSkin) {
      return;
    }
    this.tvSkin = next;
    this.skinChosenThisVisit = true;
    this.cdr.markForCheck();
  };

  /** Local value applies instantly; the account value (if any) wins once loaded, unless the user already picked one. */
  private restoreSkinPreference(): void {
    const local = this.readLocalSkin();
    this.tvSkin = local ?? 'classic';
    if (!this.isLoggedIn) {
      return;
    }
    this.skinLoadSub = this.api.getTvSkin().pipe(catchError(() => of(null))).subscribe((remote) => {
      if (!this.pageAlive || this.skinChosenThisVisit) {
        return;
      }
      const next = mediaSkinAfterAccountLoad(remote);
      if (next.skin && TvWatcherComponent.isTvSkin(next.skin)) {
        this.tvSkin = next.skin;
        writeMediaSkin(next.skin, false);
        if (next.keepLocal) {
          this.saveRemoteSkin(next.skin);
        }
        this.cdr.markForCheck();
      } else if (local) {
        writeMediaSkin(local, false);
        this.saveRemoteSkin(local);
      }
    });
  }

  @HostListener('document:click', ['$event'])
  onDocumentClick(event: MouseEvent): void {
    const target = event.target as HTMLElement | null;
    let changed = false;
    let closedOverlay = false;
    if (this.skinMenuOpen && !target?.closest?.('.tv-skin-picker')) {
      this.skinMenuOpen = false;
      changed = true;
    }
    if (this.shareMenuOpen && !target?.closest?.('.tv-share-wrap')) {
      this.shareMenuOpen = false;
      changed = true;
      closedOverlay = true;
    }
    if (changed) {
      this.cdr.markForCheck();
    }
    if (closedOverlay) {
      this.scheduleChromeHide();
    }
  }

  onTvPointerEnter(): void {
    // Touch devices fire synthetic mouseenter that would keep the chrome sticky.
    if (this.isMobileLikeViewport()) {
      return;
    }
    this.showChrome(true);
  }

  onTvPointerMove(): void {
    if (this.isMobileLikeViewport()) {
      return;
    }
    if (!this.chromeVisible) {
      this.showChrome(true);
    } else {
      this.scheduleChromeHide();
    }
  }

  onTvPointerLeave(): void {
    if (this.isMobileLikeViewport()) {
      return;
    }
    this.scheduleChromeHide(800);
  }

  /** Mobile: tap the TV to show controls, then auto-hide after 2s. */
  onTvTouchStart(event?: TouchEvent): void {
    const target = event?.target as HTMLElement | null;
    // Touches on interactive chrome controls already keep the bar via their handlers.
    if (target?.closest?.('.tv-now-action, .tv-volume-slider-wrap, .tv-record-duration, .tv-share-wrap, .tv-keep-alive, .tv-epg-guide-toggle, .tv-epg-guide, a, button, input, select, label')) {
      this.scheduleChromeHide();
      return;
    }
    this.showChrome(true);
  }

  private showChrome(scheduleHide: boolean): void {
    this.chromeVisible = true;
    this.cdr.detectChanges();
    if (scheduleHide) {
      this.scheduleChromeHide();
    } else {
      this.clearChromeHideTimer();
    }
  }

  private scheduleChromeHide(delayMs = TvWatcherComponent.CHROME_HIDE_MS): void {
    this.clearChromeHideTimer();
    // Keep the bar while the share menu / EPG guide is open, or while recording
    // (stop button + live stats must stay reachable).
    if (!this.selectedChannel || this.shareMenuOpen || this.guideOpen || this.clientRecordingActive) {
      return;
    }
    this.chromeHideTimer = setTimeout(() => {
      this.chromeHideTimer = null;
      if (this.shareMenuOpen || this.guideOpen || this.clientRecordingActive || !this.selectedChannel) {
        return;
      }
      this.hideChrome();
    }, delayMs);
  }

  /** Hide player chrome without leaving focus inside an aria-hidden ancestor. */
  private hideChrome(): void {
    if (!this.chromeVisible) {
      return;
    }
    this.blurFocusInsideChrome();
    this.chromeVisible = false;
    this.cdr.detectChanges();
  }

  private blurFocusInsideChrome(): void {
    const active = typeof document !== 'undefined' ? document.activeElement : null;
    if (!(active instanceof HTMLElement)) {
      return;
    }
    if (active.closest('.tv-chrome, .tv-program-panel')) {
      active.blur();
    }
  }

  private clearChromeHideTimer(): void {
    if (this.chromeHideTimer != null) {
      clearTimeout(this.chromeHideTimer);
      this.chromeHideTimer = null;
    }
  }

  setListMode(mode: TvListMode): void {
    this.keyboardChannelPick = null;
    this.listMode = mode;
    this.channelsError = '';
    this.favoritesHint = '';
    this.recordingsHint = '';
    this.arteError = '';
    this.iaError = '';
    if (mode === 'favorites' && !this.isLoggedIn) {
      this.favoritesHint = 'TV.FAVORITES_LOGIN';
    }
    if (mode === 'recordings') {
      this.recordingsPage = 1;
      if (!this.isLoggedIn) {
        this.recordingsHint = 'TV.RECORD_LOGIN';
      } else {
        this.loadRecordings();
      }
    }
    if (mode === 'catalog') {
      this.catalogPage = 1;
      this.loadCatalogCount();
      // Always reload: channels may still hold ARTE programmes from the replay tab.
      this.loadChannels();
    }
    if (mode === 'favorites') {
      this.favoritesPage = 1;
    }
    if (mode === 'arte') {
      if (!this.arteSections.length) {
        this.loadArteSections();
      }
      this.loadArtePrograms();
    }
    if (mode === 'ia') {
      if (!this.iaSections.length) {
        this.loadIaSections();
      }
      this.loadIaPrograms();
    }
    this.refreshEpg();
    if (mode !== 'arte' && mode !== 'ia' && this.programQuery.trim().length >= 2) {
      this.runProgramSearch(this.programQuery.trim().toLowerCase());
    }
    this.cdr.markForCheck();
  }

  countryFlagCode(code: string | null | undefined): string {
    const c = (code || '').trim().toLowerCase();
    if (!c || c === 'all' || c === '*') {
      return '';
    }
    // flag-icons uses "gb" for UK; keep catalog codes as-is otherwise.
    return c === 'uk' ? 'gb' : c;
  }

  /** Matched programme title from server search for list hints. */
  programSearchTitle(channel: TvChannel | null | undefined): string {
    if (!channel || !this.programQuery.trim()) {
      return '';
    }
    const epgId = resolveEpgChannelId(channel);
    if (!epgId) {
      return '';
    }
    const key = epgLookupKey(epgId);
    const hit = this.programSearchHits.find((h) => epgLookupKey(h.channelId) === key);
    return (hit?.programme?.title || '').trim();
  }

  /** Label + title shown under each channel in the sidebar. */
  channelListEpgLine(channel: TvChannel | null | undefined): { labelKey: string; title: string } | null {
    const hit = this.programSearchTitle(channel);
    if (hit) {
      return { labelKey: 'TV.SEARCH_PROGRAM', title: hit };
    }
    const now = this.epgNowTitle(channel);
    if (now) {
      return { labelKey: 'TV.EPG_NOW', title: now };
    }
    return null;
  }

  toggleGuide(): void {
    if (this.guideOpen) {
      this.closeGuide();
      return;
    }
    this.guideOpen = true;
    this.showChrome(true);
    this.loadGuideSchedule();
  }

  closeGuide(): void {
    this.guideOpen = false;
    this.guideError = '';
    this.guideSub?.unsubscribe();
    this.scheduleChromeHide();
    this.cdr.markForCheck();
  }

  openEpgBrowser(): void {
    this.epgBrowserOpen = true;
    this.shareMenuOpen = false;
    this.cdr.markForCheck();
  }

  closeEpgBrowser(): void {
    this.epgBrowserOpen = false;
    this.cdr.markForCheck();
  }

  onSidebarFilterChange(): void {
    this.catalogPage = 1;
    this.favoritesPage = 1;
    this.recordingsPage = 1;
    this.channelSearch$.next(this.sidebarFilterQuery.trim().toLowerCase());
    this.cdr.markForCheck();
  }

  clearSidebarFilter(): void {
    if (!this.sidebarFilterQuery) {
      return;
    }
    this.sidebarFilterQuery = '';
    this.onSidebarFilterChange();
  }

  /** Channel text sent to worldwide catalog search (global + sidebar). */
  private catalogChannelSearchQuery(): string {
    const parts: string[] = [];
    const pushUnique = (value: string) => {
      const v = (value || '').trim();
      if (v.length < 2) {
        return;
      }
      if (parts.some((p) => p.toLowerCase() === v.toLowerCase())) {
        return;
      }
      parts.push(v);
    };
    pushUnique(this.channelQuery);
    pushUnique(this.sidebarFilterQuery);
    return parts.join(' ').trim();
  }

  openGlobalFilter(): void {
    this.globalFilterPreference = {
      applyToAllTabs: this.applyGlobalFilterToAllTabs,
      channelQuery: this.channelQuery,
      programQuery: this.programQuery,
      country: this.selectedCountry || 'all',
      group: this.selectedGroup || ''
    };
    this.loadGlobalFilterGroups(this.globalFilterPreference.country || 'all');
    this.globalFilterOpen = true;
    this.shareMenuOpen = false;
    this.epgBrowserOpen = false;
    this.cdr.markForCheck();
  }

  closeGlobalFilter(): void {
    this.globalFilterOpen = false;
    this.cdr.markForCheck();
  }

  onGlobalFilterCountryChanged(country: string): void {
    this.loadGlobalFilterGroups(country || 'all');
  }

  onGlobalFilterApplied(pref: TvFilterPreference): void {
    this.applyFilterPreference(pref, true);
  }

  onGlobalFilterCleared(pref: TvFilterPreference): void {
    this.applyFilterPreference(pref, true);
  }

  onEpgBrowserPlayRow(row: TvEpgBrowseChannel): void {
    if (!row) {
      return;
    }
    // Close the programmes modal first so the stage is visible.
    this.closeEpgBrowser();
    const linked = row.channel;
    if (linked?.streamUrl) {
      this.ensureCountryForChannel(linked, row.country);
      this.selectChannel(linked);
      return;
    }
    this.resolveEpgBrowseRowAndPlay(row);
  }

  /** @deprecated kept for any leftover bindings — prefer {@link onEpgBrowserPlayRow}. */
  onEpgBrowserPlay(channel: TvChannel): void {
    if (!channel) {
      return;
    }
    this.closeEpgBrowser();
    this.selectChannel(channel);
  }

  private ensureCountryForChannel(channel: TvChannel, country?: string | null): void {
    const cc = (country || channel.country || '').trim().toLowerCase();
    if (cc && cc !== 'all' && !(channel.country || '').trim()) {
      channel.country = cc;
    }
  }

  private resolveEpgBrowseRowAndPlay(row: TvEpgBrowseChannel): void {
    const country = (row.country || this.selectedCountry || 'fr').trim().toLowerCase();
    const epgId = (row.channelId || '').trim();
    const name = (row.name || '').trim();
    if (!epgId || !country || country === 'all') {
      this.playError = 'TV.EPG_BROWSER_PLAY_NOT_FOUND';
      this.showChrome(true);
      this.cdr.markForCheck();
      return;
    }

    // 1) Prefer channels already loaded in the sidebar for this country.
    const fromList = this.findCatalogChannelForEpg(this.channels || [], epgId, name);
    if (fromList?.streamUrl) {
      this.ensureCountryForChannel(fromList, country);
      this.selectChannel(fromList);
      return;
    }

    // 2) Name search, then full country catalog (EPG id often ≠ channel name).
    const tryPlay = (list: TvChannel[]) => {
      const match = this.findCatalogChannelForEpg(list || [], epgId, name);
      if (match?.streamUrl) {
        this.ensureCountryForChannel(match, country);
        this.selectChannel(match);
        return true;
      }
      return false;
    };

    this.isBuffering = true;
    this.playError = '';
    this.cdr.markForCheck();
    const nameQ = name.length >= 2 ? name : undefined;
    this.api.getTvChannels(country, nameQ).subscribe({
      next: (list) => {
        if (tryPlay(list)) {
          return;
        }
        if (!nameQ) {
          this.isBuffering = false;
          this.playError = 'TV.EPG_BROWSER_PLAY_NOT_FOUND';
          this.showChrome(true);
          this.cdr.markForCheck();
          return;
        }
        this.api.getTvChannels(country).subscribe({
          next: (all) => {
            if (tryPlay(all)) {
              return;
            }
            this.isBuffering = false;
            this.playError = 'TV.EPG_BROWSER_PLAY_NOT_FOUND';
            this.showChrome(true);
            this.cdr.markForCheck();
          },
          error: () => {
            this.isBuffering = false;
            this.playError = 'TV.EPG_BROWSER_PLAY_NOT_FOUND';
            this.showChrome(true);
            this.cdr.markForCheck();
          }
        });
      },
      error: () => {
        this.isBuffering = false;
        this.playError = 'TV.EPG_BROWSER_PLAY_NOT_FOUND';
        this.showChrome(true);
        this.cdr.markForCheck();
      }
    });
  }

  private findCatalogChannelForEpg(
    list: TvChannel[],
    epgId: string,
    name?: string | null
  ): TvChannel | null {
    const idKey = epgLookupKey(epgId);
    if (idKey) {
      const byEpg = list.find((ch) => epgLookupKey(resolveEpgChannelId(ch)) === idKey);
      if (byEpg) {
        return byEpg;
      }
      const byId = list.find((ch) => epgLookupKey(ch.id) === idKey);
      if (byId) {
        return byId;
      }
    }
    const nameKey = (name || '').trim().toLowerCase();
    if (nameKey) {
      const exact = list.find((ch) => (ch.name || '').trim().toLowerCase() === nameKey);
      if (exact) {
        return exact;
      }
      // Soft match: ignore spaces/underscores ("TF1 HD" vs "TF1HD" etc.).
      const compact = nameKey.replace(/[\s_-]+/g, '');
      const soft = list.find((ch) => {
        const n = (ch.name || '').toLowerCase();
        return n.includes(nameKey) || n.replace(/[\s_-]+/g, '').includes(compact);
      });
      if (soft) {
        return soft;
      }
    }
    return null;
  }

  isProgrammeLive(programme: TvEpgProgramme | null | undefined): boolean {
    if (!programme?.start || !programme?.stop) {
      return false;
    }
    const start = new Date(programme.start).getTime();
    const stop = new Date(programme.stop).getTime();
    const now = Date.now();
    return !Number.isNaN(start) && !Number.isNaN(stop) && start <= now && now < stop;
  }

  formatEpgDay(iso: string | null | undefined): string {
    if (!iso) {
      return '';
    }
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) {
      return '';
    }
    return d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
  }

  private loadGuideSchedule(): void {
    const channel = this.selectedChannel;
    const epgId = resolveEpgChannelId(channel);
    if (!channel || !epgId) {
      this.guideProgrammes = [];
      this.guideError = 'TV.EPG_GUIDE_EMPTY';
      this.isLoadingGuide = false;
      this.cdr.markForCheck();
      return;
    }
    let cc = (channel.country || this.selectedCountry || 'fr').toLowerCase();
    if (!cc || cc === 'all' || cc.length !== 2) {
      cc = 'fr';
    }
    this.guideSub?.unsubscribe();
    this.isLoadingGuide = true;
    this.guideError = '';
    this.guideSub = this.api.getTvEpgSchedule(cc, epgId).subscribe({
      next: (schedule) => {
        this.guideProgrammes = schedule?.programmes || [];
        this.isLoadingGuide = false;
        if (!this.guideProgrammes.length) {
          this.guideError = 'TV.EPG_GUIDE_EMPTY';
        }
        this.cdr.markForCheck();
      },
      error: () => {
        this.guideProgrammes = [];
        this.isLoadingGuide = false;
        this.guideError = 'TV.EPG_GUIDE_ERROR';
        this.cdr.markForCheck();
      }
    });
  }

  private clearProgramSearchState(): void {
    this.programSearchHits = [];
    this.programSearchEpgIds = new Set();
    this.isLoadingProgramSearch = false;
    this.programSearchHttpSub?.unsubscribe();
  }

  private runProgramSearch(queryLower: string): void {
    const q = (queryLower || '').trim();
    if (q.length < 2) {
      this.clearProgramSearchState();
      if (this.listMode === 'catalog' && this.isAllCountries && !this.channelQuery.trim()) {
        this.loadChannels();
        return;
      }
      this.cdr.markForCheck();
      return;
    }

    const country =
      this.listMode === 'favorites'
        ? 'all'
        : this.isAllCountries
          ? 'all'
          : (this.selectedCountry || 'fr');

    this.programSearchHttpSub?.unsubscribe();
    this.isLoadingProgramSearch = true;
    this.worldwideSearchHint = false;
    this.cdr.markForCheck();

    this.programSearchHttpSub = this.api.getTvEpgSearch(country, q, 50).subscribe({
      next: (hits) => {
        this.programSearchHits = hits || [];
        const ids = new Set<string>();
        for (const hit of this.programSearchHits) {
          const id = epgLookupKey(hit.channelId);
          if (id) {
            ids.add(id);
          }
        }
        this.programSearchEpgIds = ids;
        this.isLoadingProgramSearch = false;

        if (this.listMode === 'catalog' && this.isAllCountries && !this.channelQuery.trim()) {
          if (!this.selectedGroup) {
            this.applyWorldwideProgramHits(this.programSearchHits);
          }
        }
        this.cdr.markForCheck();
      },
      error: () => {
        this.programSearchHits = [];
        this.programSearchEpgIds = new Set();
        this.isLoadingProgramSearch = false;
        if (this.listMode === 'catalog' && this.isAllCountries && !this.channelQuery.trim()) {
          this.loadChannels();
          return;
        }
        this.cdr.markForCheck();
      }
    });
  }

  /** Build the worldwide channel list from EPG search hits that include catalog channels. */
  private applyWorldwideProgramHits(hits: TvEpgSearchHit[]): void {
    const seen = new Set<string>();
    const merged: TvChannel[] = [];
    for (const hit of hits || []) {
      const ch = hit.channel;
      if (!ch) {
        continue;
      }
      const key = (ch.id || ch.streamUrl || ch.name || '').toLowerCase();
      if (!key || seen.has(key)) {
        continue;
      }
      seen.add(key);
      merged.push(ch);
    }
    this.channels = this.sortChannelsByName(merged);
    this.searchMatchTotal = merged.length;
    this.searchListTruncated = false;
    this.catalogPage = 1;
    this.catalogPages = Math.max(1, Math.ceil(merged.length / Math.max(1, this.listPageSize)));
    this.isLoadingChannels = false;
    this.applyPendingShareChannel();
    this.refreshEpg();
  }

  countryLabel(code: string | null | undefined): string {
    const c = (code || '').trim().toLowerCase();
    if (!c) {
      return '';
    }
    const found = this.countries.find((x) => (x.code || '').toLowerCase() === c);
    if (found) {
      return found.name;
    }
    return c.toUpperCase();
  }

  /** Country code for a list row (channel field, else current country filter when not worldwide). */
  channelCountryCode(ch: TvChannel | null | undefined): string {
    const fromCh = (ch?.country || '').trim().toLowerCase();
    if (fromCh && fromCh !== 'all') {
      return fromCh;
    }
    if (!this.isAllCountries) {
      const sel = (this.selectedCountry || '').trim().toLowerCase();
      if (sel && sel !== 'all') {
        return sel;
      }
    }
    return '';
  }

  selectChannel(channel: TvChannel): void {
    this.selectedChannel = channel;
    this.playError = '';
    this.isBuffering = true;
    this.virtualLiveHardRestarts = 0;
    this.showChrome(true);
    this.persistLastWatchedChannel(channel);
    // Leave ARTE / IA replay list when switching to a live catalog channel.
    if (this.listMode === 'arte' && !this.isArteChannel(channel)) {
      this.listMode = 'catalog';
      this.loadChannels();
    }
    if (this.listMode === 'ia' && !this.usesInternetArchive(channel)) {
      this.listMode = 'catalog';
      this.loadChannels();
    }
    if (!this.epgFor(channel)) {
      this.refreshEpg();
    }
    if (this.guideOpen) {
      this.loadGuideSchedule();
    }
    // If floating window is already open, switch channel there and keep navigating freely.
    if (this.tvPlayer.isOpen) {
      const playingId = this.tvPlayer.snapshot.channel?.id || '';
      if (playingId && playingId === (channel.id || '')) {
        this.isBuffering = false;
        this.cdr.markForCheck();
        return;
      }
      this.destroyPlayer();
      this.isBuffering = false;
      this.tvPlayer.setChannel(channel);
      this.exitLandscapeFullscreen(false);
      this.cdr.detectChanges();
      return;
    }
    this.cdr.detectChanges();
    this.playChannel(channel);
    this.syncLandscapeFullscreen();
  }

  get canOpenVideoshow(): boolean {
    return !!(this.playingRecording || this.selectedChannel?.streamUrl);
  }

  async openInVideoshow(): Promise<void> {
    if (!this.videoshowModalComponent || !this.canOpenVideoshow) {
      return;
    }
    this.videoshowAccent = this.readSkinAccent();
    this.videoshowModalComponent.headerColor = this.videoshowAccent;
    if (this.playingRecording) {
      const token = this.keycloak.getTokenSync();
      const url = this.api.tvRecordingMediaUrl(this.playingRecording, token || undefined);
      if (!url) {
        return;
      }
      const name = this.playingRecording.channelName || this.playingRecording.fileName || 'TV';
      const pageAt = this.videoEl?.nativeElement?.currentTime || 0;
      this.videoshowPageAt = pageAt;
      this.releasePagePlayback();
      this.videoshowModalComponent.open(
        [{ streamUrl: url, fileName: name, stream: { progressive: true }, startSec: pageAt > 1 ? pageAt : 0 }],
        name
      );
      return;
    }
    const channel = this.selectedChannel;
    if (!channel?.streamUrl) {
      return;
    }
    const streamUrl = resolveTvStreamUrl(channel);
    let playUrl = this.api.tvStreamProxyUrl(streamUrl);
    let progressive = isProgressiveVod(streamUrl);
    if (isInternetArchiveVirtual(streamUrl)) {
      const identifier = internetArchiveIdFromVirtualUrl(streamUrl);
      if (!identifier) {
        return;
      }
      try {
        const resolved = await firstValueFrom(this.api.resolveInternetArchiveItem(identifier));
        if (!resolved?.streamUrl) {
          return;
        }
        playUrl = resolved.streamUrl;
        progressive = true;
      } catch {
        return;
      }
    }
    if (isKeepAliveVirtualLive(streamUrl)) {
      const pre = await preflightVirtualLive(streamUrl, this.api);
      if (!pre.ok) {
        return;
      }
    }
    const name = channel.name || 'TV';
    this.releasePagePlayback();
    const source: VideoshowVideoSource = {
      streamUrl: playUrl,
      fileName: name,
      stream: {
        progressive,
        vod: isArteReplayVod(streamUrl),
        skipLiveEdgeWatchdog: shouldSkipTvLiveEdgeWatchdog(streamUrl, channel),
        slowMirror: usesTightLiveWindow(channel) || usesTightLiveWindow(streamUrl),
        pacedLive: usesPacedLiveWindow(channel) || usesPacedLiveWindow(streamUrl),
        paceBelowRealtime: isCapTerreChannel(channel) || isCapTerreChannel(streamUrl)
      }
    };
    this.videoshowModalComponent.open([source], name);
  }

  onVideoshowClosed(info?: VideoshowCloseState): void {
    if (this.playingRecording) {
      const viewerAt = info?.timeKnown ? Math.max(0, info.currentTime || 0) : -1;
      const at = viewerAt > 0.4 ? viewerAt : this.videoshowPageAt;
      if (at > 1) {
        this.pendingResumeSec = at;
      }
      this.playRecording(this.playingRecording);
      return;
    }
    if (this.selectedChannel?.streamUrl) {
      this.playChannel(this.selectedChannel);
    }
  }

  private releasePagePlayback(): void {
    if (this.isFloatingOpen) {
      this.tvPlayer.close();
    }
    this.destroyPlayer();
    this.isBuffering = false;
  }

  private readSkinAccent(): string {
    const background = getComputedStyle(this.hostRef.nativeElement).getPropertyValue('--pat-page-bg').trim();
    return background || '#14110f';
  }

  /** Detach playback into a floating window that survives route changes. */
  openInFloatingWindow(channel?: TvChannel | null): void {
    const ch = channel || this.selectedChannel;
    if (!ch) {
      this.playError = 'TV.FLOAT_NEED_CHANNEL';
      return;
    }
    this.destroyPlayer();
    this.isBuffering = false;
    this.playError = '';
    this.selectedChannel = ch;
    this.persistLastWatchedChannel(ch);
    this.tvPlayer.openFloating(ch);
    this.exitLandscapeFullscreen(false);
    this.cdr.markForCheck();
  }

  closeFloatingWindow(): void {
    this.tvPlayer.close();
    this.syncLandscapeFullscreen();
  }

  openExternalWindow(channel?: TvChannel | null): void {
    const ch = channel || this.selectedChannel;
    if (!ch) {
      this.playError = 'TV.FLOAT_NEED_CHANNEL';
      return;
    }
    this.destroyPlayer();
    this.isBuffering = false;
    this.playError = '';
    this.selectedChannel = ch;
    this.persistLastWatchedChannel(ch);
    this.tvPlayer.openExternalWindow(ch);
    this.cdr.markForCheck();
  }

  async togglePictureInPicture(): Promise<void> {
    const video = this.videoEl?.nativeElement;
    if (!video || !this.pipSupported || !this.selectedChannel) {
      return;
    }
    // Floating UI owns playback unless we are only hosting OS PiP keep-alive.
    if (this.isFloatingOpen && !this.tvPlayer.isOsPipActive()) {
      return;
    }
    try {
      if (this.tvPlayer.isOsPipActive()) {
        const returned = await this.tvPlayer.exitOsPipToPage(video);
        this.hls = returned.hls;
        this.detachHlsLiveSync = returned.detachLiveSync;
        this.isPipActive = false;
        this.cdr.markForCheck();
        return;
      }
      if (document.pictureInPictureElement === video) {
        await document.exitPictureInPicture();
        this.isPipActive = false;
        this.cdr.markForCheck();
        return;
      }
      // Move HLS/native playback onto a body-level carrier so PiP survives route changes.
      const hls = this.hls;
      const detach = this.detachHlsLiveSync;
      this.hls = null;
      this.detachHlsLiveSync = null;
      try {
        await this.tvPlayer.enterOsPipFromPage({
          channel: this.selectedChannel,
          pageVideo: video,
          hls,
          detachLiveSync: detach,
          labels: {
            fullscreen: this.translate.instant('TV.POPOUT_FULLSCREEN'),
            fullscreenExit: this.translate.instant('TV.POPOUT_FULLSCREEN_EXIT'),
            close: this.translate.instant('TV.PIP_EXIT')
          }
        });
        this.isPipActive = true;
        this.cdr.markForCheck();
      } catch (err) {
        try {
          const returned = await this.tvPlayer.exitOsPipToPage(video);
          this.hls = returned.hls ?? hls;
          this.detachHlsLiveSync = returned.detachLiveSync ?? detach;
          if (!returned.hls && this.hls) {
            this.hls.attachMedia(video);
          }
          await video.play().catch(() => undefined);
        } catch {
          this.hls = hls;
          this.detachHlsLiveSync = detach;
        }
        throw err;
      }
    } catch {
      this.playError = 'TV.ERR_PIP';
      this.showChrome(true);
      this.cdr.markForCheck();
    }
  }

  @HostListener('document:enterpictureinpicture')
  onEnterPip(): void {
    this.isPipActive =
      this.tvPlayer.isOsPipActive() ||
      document.pictureInPictureElement === this.videoEl?.nativeElement;
    this.cdr.markForCheck();
  }

  @HostListener('document:leavepictureinpicture', ['$event'])
  onLeavePip(event: Event): void {
    const left = event?.target as Node | null;
    const pageVideo = this.videoEl?.nativeElement;
    this.isPipActive = false;
    // Carrier leave is owned by TvPlayerService (stop + single resume) — do not start a 2nd stream.
    if (left && pageVideo && left !== pageVideo) {
      this.cdr.markForCheck();
      return;
    }
    if (this.tvPlayer.isOsPipActive()) {
      this.cdr.markForCheck();
      return;
    }
    // Classic in-page video left PiP — resume if needed.
    if (!this.isFloatingOpen && this.selectedChannel) {
      const video = pageVideo;
      if (video?.src || this.hls) {
        video?.play().catch(() => {
          this.resumePagePlayback(this.selectedChannel!);
        });
      } else {
        this.resumePagePlayback(this.selectedChannel);
      }
    }
    this.cdr.markForCheck();
  }

  /** Resume HLS on the page player after floating / pop-out / PiP ends. */
  private resumePagePlayback(channel: TvChannel | null | undefined): void {
    if (!channel || this.tvPlayer.isOpen || this.tvPlayer.isOsPipActive()) {
      return;
    }
    this.tvPlayer.clearPendingResume();
    this.selectedChannel = channel;
    this.persistLastWatchedChannel(channel);
    this.playError = '';
    this.isBuffering = true;
    this.showChrome(true);
    this.cdr.detectChanges();
    this.schedulePlayDefer(() => {
      if (
        !this.tvPlayer.isOpen &&
        !this.tvPlayer.isOsPipActive() &&
        this.selectedChannel?.id === channel.id
      ) {
        this.playChannel(channel);
        this.syncLandscapeFullscreen();
      }
    }, 0);
  }

  private restoreLastWatchedChannel(): void {
    if (this.restoredLastChannel || this.selectedChannel || this.tvPlayer.isOpen) {
      return;
    }
    const apply = (channel: TvChannel | null | undefined) => {
      if (!this.pageAlive || this.restoredLastChannel || this.selectedChannel || this.tvPlayer.isOpen) {
        return;
      }
      if (!channel?.name || (!channel.streamUrl && !channel.id)) {
        return;
      }
      this.restoredLastChannel = true;
      const normalized: TvChannel = {
        ...channel,
        streamUrl: resolveTvStreamUrl(channel)
      };
      // Keep catalog country filter on its default (« Tous les pays »);
      // restoring playback must not switch the sidebar filter to the channel country.
      this.selectChannel(normalized);
    };

    if (this.isLoggedIn) {
      this.api.getTvLastChannel().subscribe({
        next: (channel) => {
          if (channel) {
            apply(channel);
            return;
          }
          apply(this.readLastChannelFromStorage());
        },
        error: () => apply(this.readLastChannelFromStorage())
      });
      return;
    }
    apply(this.readLastChannelFromStorage());
  }

  private persistLastWatchedChannel(channel: TvChannel | null | undefined): void {
    if (!channel?.name || (!channel.streamUrl && !channel.id)) {
      return;
    }
    const payload: TvChannel = {
      ...channel,
      streamUrl: resolveTvStreamUrl(channel)
    };
    this.writeLastChannelToStorage(payload);
    if (!this.isLoggedIn) {
      return;
    }
    this.lastChannelSaveSub?.unsubscribe();
    this.lastChannelSaveSub = this.api.saveTvLastChannel(payload).subscribe({
      error: () => { /* localStorage already updated */ }
    });
  }

  private readLastChannelFromStorage(): TvChannel | null {
    try {
      const raw = localStorage.getItem(TvWatcherComponent.LAST_CHANNEL_STORAGE_KEY);
      if (!raw) {
        return null;
      }
      const parsed = JSON.parse(raw) as TvChannel;
      if (!parsed?.name || (!parsed.streamUrl && !parsed.id)) {
        return null;
      }
      return parsed;
    } catch {
      return null;
    }
  }

  private writeLastChannelToStorage(channel: TvChannel): void {
    try {
      localStorage.setItem(TvWatcherComponent.LAST_CHANNEL_STORAGE_KEY, JSON.stringify(channel));
    } catch {
      /* private mode */
    }
  }

  isFavorite(channel: TvChannel): boolean {
    return !!channel?.id && this.favoriteIds.has(channel.id);
  }

  /** True when this channel is played via the official france.tv live workaround. */
  usesFranceTvWorkaround(channel: TvChannel | null | undefined): boolean {
    return isFranceTvVirtual(resolveTvStreamUrl(channel));
  }

  /** True when this channel is played via the official TF1 mediainfo workaround. */
  usesTf1Workaround(channel: TvChannel | null | undefined): boolean {
    return isTf1Virtual(resolveTvStreamUrl(channel));
  }

  /** True when this channel is played via Canal group (CNews/CStar) Dailymotion live. */
  usesCanalGroupWorkaround(channel: TvChannel | null | undefined): boolean {
    return isCanalGroupVirtual(resolveTvStreamUrl(channel));
  }

  /** Free live channels resolved through Dailymotion (CNews, CStar, L'Équipe). */
  isDailymotionLiveChannel(channel: TvChannel | null | undefined): boolean {
    return this.usesCanalGroupWorkaround(channel);
  }

  /** True when this channel is played via Radio France official HLS. */
  usesRadioFranceWorkaround(channel: TvChannel | null | undefined): boolean {
    return isRadioFranceVirtual(resolveTvStreamUrl(channel));
  }

  /** True when M6 / W9 / 6ter / Gulli use public IPTV mirror probe (official is DRM). */
  usesM6GroupWorkaround(channel: TvChannel | null | undefined): boolean {
    return isM6GroupVirtual(resolveTvStreamUrl(channel));
  }

  /** True when RTS 1 / 2 / Info use public IPTV mirror probe. */
  usesRtsWorkaround(channel: TvChannel | null | undefined): boolean {
    return isRtsVirtual(resolveTvStreamUrl(channel));
  }

  /** True when this item is an ARTE replay / live virtual stream. */
  usesArteReplay(channel: TvChannel | null | undefined): boolean {
    return isArteVirtual(resolveTvStreamUrl(channel));
  }

  /** True when this item is an Internet Archive movie virtual stream. */
  usesInternetArchive(channel: TvChannel | null | undefined): boolean {
    return isInternetArchiveVirtual(resolveTvStreamUrl(channel));
  }

  /** Show ARTE Replay tab only while watching an ARTE channel (live IPTV or arte: stream). */
  get showArteReplayTab(): boolean {
    return this.isArteChannel(this.selectedChannel);
  }

  isArteChannel(channel: TvChannel | null | undefined): boolean {
    if (!channel) {
      return false;
    }
    if (this.usesArteReplay(channel)) {
      return true;
    }
    if ((channel.country || '').trim().toLowerCase() === 'arte') {
      return true;
    }
    const name = (channel.name || '').trim().toLowerCase();
    // ARTE, ARTE HD, ARTE FHD, ARTE (1080p), …
    if (/^arte(\b|[\s\-_.(]|hd|fhd|sd|uhd|4k)/i.test(name)) {
      return true;
    }
    const url = (channel.streamUrl || '').toLowerCase();
    return url.includes('arte.tv') || url.includes('arte:');
  }

  usesOfficialWorkaround(channel: TvChannel | null | undefined): boolean {
    return this.usesFranceTvWorkaround(channel)
      || this.usesTf1Workaround(channel)
      || this.usesCanalGroupWorkaround(channel)
      || this.usesRadioFranceWorkaround(channel)
      || this.usesM6GroupWorkaround(channel)
      || this.usesRtsWorkaround(channel)
      || this.usesArteReplay(channel)
      || this.usesInternetArchive(channel);
  }

  workaroundBadgeKey(channel: TvChannel | null | undefined): string {
    if (this.usesInternetArchive(channel)) {
      return 'TV.WORKAROUND_BADGE_IA';
    }
    if (this.usesArteReplay(channel)) {
      return 'TV.WORKAROUND_BADGE_ARTE';
    }
    if (this.usesTf1Workaround(channel)) {
      return 'TV.WORKAROUND_BADGE_TF1';
    }
    if (this.usesCanalGroupWorkaround(channel)) {
      return 'TV.WORKAROUND_BADGE_CANAL';
    }
    if (this.usesRadioFranceWorkaround(channel)) {
      return 'TV.WORKAROUND_BADGE_RADIO';
    }
    if (this.usesM6GroupWorkaround(channel)) {
      return 'TV.WORKAROUND_BADGE_M6';
    }
    if (this.usesRtsWorkaround(channel)) {
      return 'TV.WORKAROUND_BADGE_RTS';
    }
    return 'TV.WORKAROUND_BADGE';
  }

  workaroundHintKey(channel: TvChannel | null | undefined): string {
    if (this.usesInternetArchive(channel)) {
      return 'TV.WORKAROUND_HINT_IA';
    }
    if (this.usesArteReplay(channel)) {
      return 'TV.WORKAROUND_HINT_ARTE';
    }
    if (this.usesTf1Workaround(channel)) {
      return 'TV.WORKAROUND_HINT_TF1';
    }
    if (this.usesCanalGroupWorkaround(channel)) {
      return 'TV.WORKAROUND_HINT_CANAL';
    }
    if (this.usesRadioFranceWorkaround(channel)) {
      return 'TV.WORKAROUND_HINT_RADIO';
    }
    if (this.usesM6GroupWorkaround(channel)) {
      return 'TV.WORKAROUND_HINT_M6';
    }
    if (this.usesRtsWorkaround(channel)) {
      return 'TV.WORKAROUND_HINT_RTS';
    }
    return 'TV.WORKAROUND_HINT';
  }

  workaroundActiveKey(channel: TvChannel | null | undefined): string {
    if (this.usesInternetArchive(channel)) {
      return 'TV.WORKAROUND_ACTIVE_IA';
    }
    if (this.usesArteReplay(channel)) {
      return 'TV.WORKAROUND_ACTIVE_ARTE';
    }
    if (this.usesTf1Workaround(channel)) {
      return 'TV.WORKAROUND_ACTIVE_TF1';
    }
    if (this.usesCanalGroupWorkaround(channel)) {
      return 'TV.WORKAROUND_ACTIVE_CANAL';
    }
    if (this.usesRadioFranceWorkaround(channel)) {
      return 'TV.WORKAROUND_ACTIVE_RADIO';
    }
    if (this.usesM6GroupWorkaround(channel)) {
      return 'TV.WORKAROUND_ACTIVE_M6';
    }
    if (this.usesRtsWorkaround(channel)) {
      return 'TV.WORKAROUND_ACTIVE_RTS';
    }
    return 'TV.WORKAROUND_ACTIVE';
  }

  toggleFavorite(channel: TvChannel, event?: Event): void {
    event?.stopPropagation();
    event?.preventDefault();
    if (!channel?.id) {
      return;
    }
    if (!this.isLoggedIn) {
      this.favoritesHint = 'TV.FAVORITES_LOGIN';
      this.cdr.markForCheck();
      return;
    }
    if (this.favoriteBusyId) {
      return;
    }
    this.favoritesHint = '';
    this.favoritesError = '';
    this.favoriteBusyId = channel.id;
    const removing = this.isFavorite(channel);
    const payload: TvChannel = {
      ...channel,
      streamUrl: resolveTvStreamUrl(channel)
    };
    const req$ = removing
      ? this.api.removeTvFavorite(channel.id)
      : this.api.addTvFavorite(payload);

    req$.subscribe({
      next: (fav) => {
        this.applyFavorites(fav?.channels || []);
        this.favoriteBusyId = '';
        this.cdr.markForCheck();
      },
      error: () => {
        this.favoriteBusyId = '';
        this.favoritesError = 'TV.ERR_FAVORITES_SAVE';
        this.cdr.markForCheck();
      }
    });
  }

  toggleShareMenu(event?: Event): void {
    event?.stopPropagation();
    event?.preventDefault();
    if (!this.selectedChannel) {
      return;
    }
    this.shareMenuOpen = !this.shareMenuOpen;
    this.shareFeedback = '';
    if (this.shareMenuOpen) {
      this.showChrome(false);
    }
    this.cdr.markForCheck();
  }

  async shareViaNative(event?: Event): Promise<void> {
    event?.stopPropagation();
    event?.preventDefault();
    const channel = this.selectedChannel;
    if (!channel) {
      return;
    }
    // Native share: same as WhatsApp when possible (public HTTPS URL last → clickable).
    const { title, text } = this.buildSharePayload(channel, { urlFirst: false, publicLink: true });
    const nav = navigator as Navigator & {
      share?: (data: ShareData) => Promise<void>;
    };
    if (typeof nav.share !== 'function') {
      return;
    }
    try {
      // Prefer text-only: some targets duplicate `url` when both are set, and put URL first.
      await nav.share({ title, text });
      this.shareMenuOpen = false;
      this.cdr.markForCheck();
    } catch (err) {
      const name = err && typeof err === 'object' && 'name' in err ? String((err as { name: string }).name) : '';
      if (name === 'AbortError') {
        return;
      }
      await this.shareViaWhatsApp(event);
    }
  }

  async shareViaWhatsApp(event?: Event): Promise<void> {
    event?.stopPropagation();
    event?.preventDefault();
    const channel = this.selectedChannel;
    if (!channel) {
      return;
    }
    // App runs on localhost:4200, but WhatsApp only linkifies a public HTTPS URL — put it last.
    const { text } = this.buildSharePayload(channel, { urlFirst: false, publicLink: true });
    window.open(
      `https://wa.me/?text=${encodeURIComponent(text)}`,
      '_blank',
      'noopener,noreferrer'
    );
    this.shareMenuOpen = false;
    this.cdr.markForCheck();
  }

  async shareCopyLink(event?: Event): Promise<void> {
    event?.stopPropagation();
    event?.preventDefault();
    const channel = this.selectedChannel;
    if (!channel) {
      return;
    }
    // Copied link stays on current origin (http://localhost:4200 in ng serve).
    const url = this.buildShareDeepLink(channel);
    const ok = await this.copyTextToClipboard(url);
    this.shareFeedback = ok ? 'TV.SHARE_COPIED' : 'TV.SHARE_COPY_FAILED';
    this.shareMenuOpen = false;
    this.clearShareFeedbackTimer();
    this.shareFeedbackTimer = setTimeout(() => {
      this.shareFeedback = '';
      this.shareFeedbackTimer = null;
      this.cdr.markForCheck();
    }, 2500);
    this.cdr.markForCheck();
  }

  trackByChannelId(_: number, ch: TvChannel): string {
    return ch.id;
  }

  /** Continuous 1-based index across paginated lists. */
  listItemNumber(indexZeroBased: number): number {
    const size = Math.max(1, this.listPageSize);
    if (this.listMode === 'ia') {
      return (Math.max(1, this.iaPage) - 1) * Math.max(1, this.iaPageSize) + indexZeroBased + 1;
    }
    if (this.listMode === 'arte') {
      return (Math.max(1, this.artePage) - 1) * Math.max(1, this.artePageSize) + indexZeroBased + 1;
    }
    if (this.listMode === 'favorites') {
      return (Math.max(1, this.favoritesPage) - 1) * size + indexZeroBased + 1;
    }
    if (this.listMode === 'catalog') {
      return (Math.max(1, this.catalogPage) - 1) * size + indexZeroBased + 1;
    }
    return indexZeroBased + 1;
  }

  catalogPrevPage(): void {
    if (this.catalogPage <= 1 || this.isLoadingChannels) {
      return;
    }
    this.catalogPage -= 1;
    if (this.isAllCountries) {
      this.loadChannels();
    } else {
      this.cdr.markForCheck();
    }
  }

  catalogNextPage(): void {
    if (this.catalogPage >= this.effectiveCatalogPages || this.isLoadingChannels) {
      return;
    }
    this.catalogPage += 1;
    if (this.isAllCountries) {
      this.loadChannels();
    } else {
      this.cdr.markForCheck();
    }
  }

  favoritesPrevPage(): void {
    if (this.favoritesPage <= 1) {
      return;
    }
    this.favoritesPage -= 1;
    this.cdr.markForCheck();
  }

  favoritesNextPage(): void {
    if (this.favoritesPage >= this.favoritesPages) {
      return;
    }
    this.favoritesPage += 1;
    this.cdr.markForCheck();
  }

  recordingsPrevPage(): void {
    if (this.recordingsPage <= 1) {
      return;
    }
    this.recordingsPage -= 1;
    this.cdr.markForCheck();
  }

  recordingsNextPage(): void {
    if (this.recordingsPage >= this.recordingsPages) {
      return;
    }
    this.recordingsPage += 1;
    this.cdr.markForCheck();
  }

  /** Display play errors: translate {@code TV.*} keys, show API/backend text as-is. */
  formatPlayError(message: string | null | undefined): string {
    return formatTvPlayErrorDisplay(message, (key) => this.translate.instant(key));
  }

  groupIconClass(group: string | null | undefined): string {
    return groupIconFaClass(group);
  }

  /**
   * ngx-translate key for known categories, otherwise the raw API name
   * (pipe falls back to the string itself when no key exists).
   */
  groupLabelKey(group: string | null | undefined): string {
    const raw = (group || '').trim();
    if (!raw) {
      return 'TV.GROUP_ALL';
    }
    return groupI18nKey(raw) || raw;
  }

  /**
   * Opens a channel from {@code ?ch=&c=&n=&s=} (shared link via {@code tv-link.html}).
   * @returns true if a share deep-link was handled (skip last-channel restore).
   */
  private tryOpenSharedChannelFromQuery(): boolean {
    const p = this.route.snapshot.queryParamMap;
    const id = decodeShareQueryValue((p.get('ch') || '').trim());
    const streamRaw = (p.get('s') || '').trim();
    let stream = decodeShareStreamToken(streamRaw);
    if (!stream) {
      stream = virtualStreamFromShareChannelId(id);
    }
    const name = decodeShareQueryValue((p.get('n') || '').trim());
    const country = (p.get('c') || '').trim().toLowerCase();
    if (!id && !stream) {
      return false;
    }
    // Fake catalog codes used by ARTE / Archive.org lists — do not load IPTV for them.
    if (country && country !== 'arte' && country !== 'ia') {
      this.selectedCountry = country;
    }
    if (isArteVirtual(stream) || country === 'arte' || id.toLowerCase().startsWith('arte-') || id.toLowerCase().startsWith('arte.')) {
      this.listMode = 'arte';
    } else if (isInternetArchiveVirtual(stream) || country === 'ia' || id.toLowerCase().startsWith('ia-')) {
      this.listMode = 'ia';
    }
    const draft: TvChannel = {
      id: id || `shared-${(stream || name || 'tv').slice(0, 48)}`,
      name: name || id || 'TV',
      country: country === 'arte' || country === 'ia' ? country : (country || this.selectedCountry),
      streamUrl: stream || '',
      group: isArteVirtual(stream) ? 'ARTE' : (isInternetArchiveVirtual(stream) ? 'Archive.org' : ''),
      logo: undefined,
      quality: undefined
    };
    draft.streamUrl = resolveTvStreamUrl(draft) || stream;
    if (draft.streamUrl) {
      this.restoredLastChannel = true;
      this.selectChannel(draft);
      return true;
    }
    if (id) {
      this.pendingShareChannelId = id;
      this.restoredLastChannel = true;
      return true;
    }
    return false;
  }

  private applyPendingShareChannel(): void {
    const id = this.pendingShareChannelId;
    if (!id || this.selectedChannel) {
      return;
    }
    const found = this.channels.find((ch) => ch.id === id)
      || this.favorites.find((ch) => ch.id === id);
    if (!found) {
      return;
    }
    this.pendingShareChannelId = '';
    this.selectChannel({
      ...found,
      streamUrl: resolveTvStreamUrl(found)
    });
  }

  /**
   * Shareable URL without hash in the path (WhatsApp-friendly), via static redirect page.
   * Keep the query short and free of nested http(s) — messengers then auto-link reliably.
   */
  private buildShareDeepLink(channel: TvChannel, opts?: { publicLink?: boolean }): string {
    const u = new URL(window.location.href);
    const host = (u.hostname || '').toLowerCase();
    const isLocal = host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
    const publicOrigin = ((environment as { sharePublicOrigin?: string }).sharePublicOrigin || '').replace(/\/$/, '');
    // publicLink: WhatsApp-safe HTTPS host. Otherwise current origin (localhost:4200 in ng serve).
    const usePublic = !!opts?.publicLink && !!publicOrigin;
    const origin = usePublic ? publicOrigin : u.origin;
    let path = u.pathname || '/';
    if (path.length > 1 && path.endsWith('/')) {
      path = path.slice(0, -1);
    }
    const marker = '/assets/tv-link.html';
    const at = path.indexOf(marker);
    let basePath: string;
    if (at >= 0) {
      basePath = path.substring(0, at);
    } else if (path === '/') {
      basePath = '';
    } else if (path.endsWith('/index.html')) {
      basePath = path.slice(0, -'/index.html'.length);
      if (basePath === '/') {
        basePath = '';
      }
    } else if (isLocal && usePublic) {
      // Dev SPA path is not the production base — share from site root.
      basePath = '';
    } else {
      // Hash-routed SPA: pathname is the deploy base (e.g. /pattool), not the Angular route.
      basePath = path;
    }
    const params = new URLSearchParams();
    if (channel.id) {
      // Never put raw #/@ in the query — WhatsApp decodes %23 and truncates the link.
      params.set('ch', encodeShareQueryValue(channel.id));
    }
    const country = (channel.country || this.selectedCountry || '').trim();
    if (this.usesInternetArchive(channel)) {
      params.set('c', 'ia');
    } else if (this.usesArteReplay(channel) || this.isArteChannel(channel)) {
      params.set('c', 'arte');
    } else if (country) {
      params.set('c', country);
    }
    // Keep ?n= short ASCII only — long UTF-8 titles in the query break WhatsApp linkification.
    const nameAscii = this.shareAsciiName(channel.name);
    if (nameAscii) {
      params.set('n', encodeShareQueryValue(nameAscii));
    }
    // Virtual tokens only. Encode arte:/ia:/francetv:… as arte~/ia~/… so WhatsApp
    // does not truncate the link at the bare "scheme:" inside the query string.
    const stream = this.shareStreamTokenFor(channel);
    if (stream) {
      params.set('s', encodeShareStreamToken(stream));
    }
    // Prefer %20 over + — some messengers stop linkifying at +.
    const qs = params.toString().replace(/\+/g, '%20');
    return `${origin}${basePath}/assets/tv-link.html?${qs}`;
  }

  /** Short ASCII label for share query {@code n=} (full title stays in the message body). */
  private shareAsciiName(name: string | null | undefined): string {
    const raw = (name || '').trim();
    if (!raw) {
      return '';
    }
    const ascii = raw
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^\w\s.-]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    return ascii.slice(0, 48);
  }

  /**
   * Prefer short virtual tokens for share links. Live ARTE from the IPTV catalog
   * maps to {@code arte:LIVE} (http stream URLs are not WhatsApp-safe in ?s=).
   */
  private shareStreamTokenFor(channel: TvChannel): string {
    const resolved = resolveTvStreamUrl(channel);
    if (resolved && isShareSafeStreamToken(resolved, TvWatcherComponent.SHARE_STREAM_MAX_LEN)) {
      return resolved;
    }
    if (this.usesInternetArchive(channel)) {
      const id = internetArchiveIdFromVirtualUrl(resolved) || (channel.id || '').replace(/^ia-/i, '');
      if (id && isShareSafeStreamToken(`ia:${id}`, TvWatcherComponent.SHARE_STREAM_MAX_LEN)) {
        return `ia:${id}`;
      }
    }
    if (this.usesArteReplay(channel) || this.isArteChannel(channel)) {
      if (isArteVirtual(resolved) && !/^arte:live$/i.test(resolved.trim())) {
        return resolved;
      }
      return 'arte:LIVE';
    }
    return '';
  }

  /** Message + URL formatted so WhatsApp / iMessage make the link tappable. */
  private buildSharePayload(
    channel: TvChannel,
    opts?: { urlFirst?: boolean; publicLink?: boolean }
  ): { title: string; text: string; url: string } {
    const url = this.buildShareDeepLink(channel, { publicLink: !!opts?.publicLink });
    const title = (channel.name || '').trim() || this.translate.instant('TV.TITLE');
    const details = this.buildShareDetailLines(channel);
    const intro = this.translate.instant('TV.SHARE_TEXT', { name: title });
    // Default: details + intro, then blank line + URL last (clickable trailing link).
    const blocks: string[] = opts?.urlFirst
      ? [url, '', ...details, '', intro]
      : [...details, '', intro, '', url];
    const text = blocks.filter((line, i, arr) => !(line === '' && arr[i - 1] === '')).join('\n').trim();
    return { title, text, url };
  }

  /** Extra lines describing what is being watched (source, programme, duration…). */
  private buildShareDetailLines(channel: TvChannel): string[] {
    const lines: string[] = [];
    const title = (channel.name || '').trim();
    if (title) {
      lines.push(`📺 ${title}`);
    }
    if (this.usesArteReplay(channel)) {
      lines.push(this.translate.instant('TV.SHARE_SOURCE_ARTE'));
      const meta = this.arteMetaFor(channel);
      if (meta?.subtitle) {
        lines.push(meta.subtitle);
      }
      if (meta?.durationLabel) {
        lines.push(meta.durationLabel);
      }
      if (meta?.availabilityLabel) {
        lines.push(meta.availabilityLabel);
      }
    } else if (this.usesInternetArchive(channel)) {
      lines.push(this.translate.instant('TV.SHARE_SOURCE_IA'));
      const meta = this.iaMetaFor(channel);
      if (meta?.subtitle) {
        lines.push(meta.subtitle);
      }
      if (meta?.durationLabel) {
        lines.push(meta.durationLabel);
      }
      if (meta?.genre) {
        lines.push(meta.genre);
      }
    } else if (this.isArteChannel(channel)) {
      lines.push(this.translate.instant('TV.SHARE_SOURCE_ARTE_LIVE'));
      const epg = this.epgFor(channel);
      const nowTitle = (epg?.now?.title || '').trim();
      if (nowTitle) {
        lines.push(this.translate.instant('TV.SHARE_NOW_PLAYING', { title: nowTitle }));
      }
    } else {
      const country = (channel.country || this.selectedCountry || '').trim();
      if (country && country !== 'all') {
        lines.push(this.translate.instant('TV.SHARE_COUNTRY', { country: this.countryLabel(country) }));
      }
      const epg = this.epgFor(channel);
      const nowTitle = (epg?.now?.title || '').trim();
      if (nowTitle) {
        lines.push(this.translate.instant('TV.SHARE_NOW_PLAYING', { title: nowTitle }));
      }
    }
    if (channel.quality) {
      lines.push(channel.quality);
    }
    return lines.filter(Boolean);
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

  private clearShareFeedbackTimer(): void {
    if (this.shareFeedbackTimer != null) {
      clearTimeout(this.shareFeedbackTimer);
      this.shareFeedbackTimer = null;
    }
  }

  private clearResyncFeedbackTimer(): void {
    if (this.resyncFeedbackTimer != null) {
      clearTimeout(this.resyncFeedbackTimer);
      this.resyncFeedbackTimer = null;
    }
  }

  private clearChannelStatusFeedbackTimer(): void {
    if (this.channelStatusFeedbackTimer != null) {
      clearTimeout(this.channelStatusFeedbackTimer);
      this.channelStatusFeedbackTimer = null;
    }
  }

  private clearPlayDeferTimer(): void {
    if (this.playDeferTimer != null) {
      clearTimeout(this.playDeferTimer);
      this.playDeferTimer = null;
    }
  }

  private clearLandscapeFsSuppressTimer(): void {
    if (this.landscapeFsSuppressTimer != null) {
      clearTimeout(this.landscapeFsSuppressTimer);
      this.landscapeFsSuppressTimer = null;
    }
  }

  private schedulePlayDefer(fn: () => void, ms: number): void {
    this.clearPlayDeferTimer();
    this.playDeferTimer = setTimeout(() => {
      this.playDeferTimer = null;
      if (!this.pageAlive) {
        return;
      }
      fn();
    }, ms);
  }

  /**
   * Probe the current channel via PatTool diagnose API and classify the failure layer
   * (IPTV / upstream / resolve / PatTool / client player).
   */
  async checkChannelStatus(event?: Event): Promise<void> {
    event?.stopPropagation();
    const channel = this.selectedChannel;
    if (!channel || this.channelStatusBusy) {
      return;
    }
    this.channelStatusBusy = true;
    this.channelStatusOk = null;
    this.channelStatusFeedback = this.translate.instant('TV.STATUS_CHECKING');
    this.clearChannelStatusFeedbackTimer();
    this.showChrome(true);
    this.cdr.markForCheck();

    const streamUrl = resolveTvStreamUrl(channel);
    if (!streamUrl) {
      this.finishChannelStatus(false, this.translate.instant('TV.STATUS_LAYER_PATTOOL'));
      return;
    }

    let result: TvStreamDiagnoseResult | null = null;
    try {
      result = await firstValueFrom(
        this.api.diagnoseTvStream(streamUrl).pipe(catchError(() => of(null)))
      );
    } catch {
      result = null;
    }

    if (!this.pageAlive) {
      return;
    }

    if (!result) {
      this.finishChannelStatus(
        false,
        this.translate.instant('TV.STATUS_UNREACHABLE')
      );
      return;
    }

    const detail = (result.message || '').trim();
    const host = (result.host || result.resolvedUrlHost || '').trim();
    const http =
      typeof result.upstreamStatus === 'number' && result.upstreamStatus > 0
        ? `HTTP ${result.upstreamStatus}`
        : '';
    const detailParts = [detail, host && !detail.includes(host) ? host : '', http]
      .filter(Boolean)
      .join(' — ');

    const layer = (result.layer || '').toLowerCase();
    const video = this.videoEl?.nativeElement;
    const playerSeemsBroken =
      !!this.playError
      || (!!video && video.error != null)
      || (!!video && !video.paused && video.readyState < 2 && this.isBuffering);

    if (result.ok) {
      if (playerSeemsBroken) {
        this.finishChannelStatus(
          false,
          this.composeStatusMessage('TV.STATUS_LAYER_CLIENT', detailParts)
        );
        // Manifest OK but MSE poisoned — rebuild the player once automatically.
        if (
          this.virtualLiveHardRestarts < TvWatcherComponent.MAX_VIRTUAL_LIVE_HARD_RESTARTS
          && !this.clientRecordingActive
        ) {
          this.virtualLiveHardRestarts += 1;
          this.schedulePlayDefer(() => {
            if (this.selectedChannel?.id === channel.id && !this.clientRecordingActive) {
              this.restartStream();
            }
          }, 350);
        }
        return;
      }
      this.finishChannelStatus(
        true,
        this.composeStatusMessage('TV.STATUS_OK', detailParts)
      );
      return;
    }

    let key = 'TV.STATUS_LAYER_UPSTREAM';
    if (layer === 'iptv') {
      key = 'TV.STATUS_LAYER_IPTV';
    } else if (layer === 'resolve') {
      key = 'TV.STATUS_LAYER_RESOLVE';
    } else if (layer === 'pattool') {
      key = 'TV.STATUS_LAYER_PATTOOL';
    } else if (layer === 'client') {
      key = 'TV.STATUS_LAYER_CLIENT';
    }
    this.finishChannelStatus(false, this.composeStatusMessage(key, detailParts));
  }

  private composeStatusMessage(key: string, detail: string): string {
    const head = this.translate.instant(key);
    return detail ? `${head}\n${detail}` : head;
  }

  private finishChannelStatus(ok: boolean, message: string): void {
    this.channelStatusBusy = false;
    this.channelStatusOk = ok;
    this.channelStatusFeedback = message;
    this.clearChannelStatusFeedbackTimer();
    this.showChrome(true);
    this.cdr.markForCheck();
    this.channelStatusFeedbackTimer = setTimeout(() => {
      this.channelStatusFeedback = '';
      this.channelStatusOk = null;
      this.channelStatusFeedbackTimer = null;
      this.cdr.markForCheck();
    }, 3000);
  }

  /** Force A/V resync (live edge seek + MediaSource recover). */
  resyncAudioVideo(event?: Event): void {
    event?.stopPropagation();
    const video = this.videoEl?.nativeElement;
    if (!video || !this.selectedChannel || this.isFloatingOpen) {
      return;
    }
    this.isBuffering = true;
    this.resyncFeedback = 'TV.RESYNC_AV_DONE';
    this.clearResyncFeedbackTimer();
    resyncTvHlsAv(this.hls, video);
    this.showChrome(true);
    this.cdr.markForCheck();
    // Brief buffering pulse then clear status.
    // Brief buffering pulse then clear status.
    window.setTimeout(() => {
      if (!this.pageAlive) {
        return;
      }
      this.isBuffering = false;
      this.cdr.markForCheck();
    }, 400);
    this.resyncFeedbackTimer = setTimeout(() => {
      this.resyncFeedback = '';
      this.resyncFeedbackTimer = null;
      this.cdr.markForCheck();
    }, 2200);
  }

  /** Tear down HLS/media and reconnect to the current channel from scratch. */
  restartStream(event?: Event): void {
    event?.stopPropagation();
    const channel = this.selectedChannel;
    if (!channel || this.isFloatingOpen) {
      return;
    }
    this.playError = '';
    this.isBuffering = true;
    this.virtualLiveHardRestarts = 0;
    this.resyncFeedback = 'TV.RESTART_STREAM_DONE';
    this.clearResyncFeedbackTimer();
    this.showChrome(true);
    this.cdr.markForCheck();
    this.playChannel(channel);
    this.resyncFeedbackTimer = setTimeout(() => {
      this.resyncFeedback = '';
      this.resyncFeedbackTimer = null;
      this.cdr.markForCheck();
    }, 2200);
  }

  private loadCountries(): void {
    this.isLoadingCountries = true;
    this.countriesError = '';
    this.api.getTvCountries().subscribe({
      next: (list) => {
        this.countries = [...(list || [])].sort((a, b) => {
          const pin = (code?: string) => {
            const c = (code || '').toLowerCase();
            switch (c) {
              case 'fr': return 0;
              case 'ch': return 1;
              case 'be': return 2;
              case 'us': return 3;
              case 'gb': return 4;
              case 'ca': return 5;
              case 'de': return 6;
              case 'es': return 7;
              case 'it': return 8;
              default: return 100;
            }
          };
          const d = pin(a.code) - pin(b.code);
          if (d !== 0) {
            return d;
          }
          return (a?.name || '').localeCompare(b?.name || '', undefined, { sensitivity: 'base' });
        });
        this.isLoadingCountries = false;
        this.cdr.markForCheck();
      },
      error: () => {
        this.countries = [];
        this.countriesError = 'TV.ERR_COUNTRIES';
        this.isLoadingCountries = false;
        this.cdr.markForCheck();
      }
    });
  }

  /** Total TVs for the selected country (or worldwide). Used by the catalog tab badge. */
  private loadCatalogCount(opts?: { silent?: boolean }): void {
    this.catalogCountSub?.unsubscribe();
    const silent = !!opts?.silent;
    if (!silent) {
      this.isLoadingCatalogCount = true;
    }
    const country = this.isAllCountries ? 'all' : (this.selectedCountry || 'fr');
    this.catalogCountSub = this.api.getTvChannelCount(country).subscribe({
      next: (res) => {
        this.catalogTotalCount = Math.max(0, Number(res?.count) || 0);
        this.isLoadingCatalogCount = false;
        if (this.isAllCountries && this.catalogTotalCount > 0) {
          this.persistCatalogCount(this.catalogTotalCount);
        }
        this.cdr.markForCheck();
      },
      error: () => {
        this.isLoadingCatalogCount = false;
        this.cdr.markForCheck();
      }
    });
  }

  private hydrateCatalogCountFromStorage(): void {
    if (!this.isAllCountries || this.catalogTotalCount > 0) {
      return;
    }
    try {
      const raw = localStorage.getItem(TvWatcherComponent.CATALOG_COUNT_STORAGE_KEY);
      const n = Number(raw);
      if (Number.isFinite(n) && n > 0) {
        this.catalogTotalCount = Math.floor(n);
      }
    } catch {
      /* ignore */
    }
  }

  private persistCatalogCount(count: number): void {
    try {
      localStorage.setItem(TvWatcherComponent.CATALOG_COUNT_STORAGE_KEY, String(count));
    } catch {
      /* ignore */
    }
  }

  private loadChannels(keepKeyboardPick = false): void {
    if (!keepKeyboardPick) {
      this.keyboardChannelPick = null;
    }
    this.isLoadingChannels = true;
    this.channelsError = '';
    this.worldwideSearchHint = false;
    this.channelsSub?.unsubscribe();
    const country = this.selectedCountry || 'fr';
    const channelQ = this.catalogChannelSearchQuery();
    const programQ = (this.programQuery || '').trim();
    const group = (this.selectedGroup || '').trim();
    const pageSize = Math.max(1, this.listPageSize);
    const offset = (Math.max(1, this.catalogPage) - 1) * pageSize;

    if (country.toLowerCase() === 'all') {
      if (programQ.length >= 2 && channelQ.length < 2 && !group) {
        // Channel list is filled by runProgramSearch → applyWorldwideProgramHits.
        this.keyboardChannelPick = null;
        this.isLoadingChannels = this.isLoadingProgramSearch;
        this.cdr.markForCheck();
        return;
      }
      this.channelsSub = this.api
        .getTvChannelsWorldwide(
          channelQ.length >= 2 ? channelQ : undefined,
          group || undefined,
          pageSize,
          offset
        )
        .subscribe({
        next: (page) => {
          this.channels = this.sortChannelsByName(page?.channels || []);
          this.searchMatchTotal = Math.max(0, Number(page?.total) || 0);
          this.searchListTruncated = !!page?.truncated;
          this.catalogPages = Math.max(1, Math.ceil(this.searchMatchTotal / pageSize));
          if (this.catalogPage > this.catalogPages) {
            this.catalogPage = this.catalogPages;
          }
          this.isLoadingChannels = false;
          this.applyPendingShareChannel();
          this.applyKeyboardChannelPick();
          this.refreshEpg();
          this.cdr.markForCheck();
        },
        error: () => {
          this.keyboardChannelPick = null;
          this.channels = [];
          this.searchMatchTotal = null;
          this.searchListTruncated = false;
          this.catalogPages = 1;
          this.isLoadingChannels = false;
          this.channelsError = 'TV.ERR_CHANNELS';
          this.cdr.markForCheck();
        }
      });
      return;
    }

    this.searchListTruncated = false;

    // Sidebar text (≥2 chars) is applied server-side on the full country list so
    // matches are not limited to the current client page. channelQuery / programQuery
    // stay as extra client-side AND filters in unpagedDisplayedChannels.
    const sidebarQ = this.sidebarFilterQuery.trim();
    const countrySidebarQ = sidebarQ.length >= 2 ? sidebarQ : undefined;
    this.channelsSub = this.api.getTvChannels(country, countrySidebarQ, this.selectedGroup).subscribe({
      next: (list) => {
        this.channels = this.sortChannelsByName(list || []);
        this.searchMatchTotal = countrySidebarQ ? this.channels.length : null;
        this.catalogPages = Math.max(
          1,
          Math.ceil(this.unpagedDisplayedChannels.length / pageSize)
        );
        if (this.catalogPage > this.catalogPages) {
          this.catalogPage = this.catalogPages;
        }
        this.isLoadingChannels = false;
        this.applyPendingShareChannel();
        this.applyKeyboardChannelPick();
        this.refreshEpg();
        this.cdr.markForCheck();
      },
      error: () => {
        this.keyboardChannelPick = null;
        this.channels = [];
        this.searchMatchTotal = null;
        this.catalogPages = 1;
        this.isLoadingChannels = false;
        this.channelsError = 'TV.ERR_CHANNELS';
        this.cdr.markForCheck();
      }
    });
  }

  /** Fetch now/next EPG for the channel pool (batched). */
  private refreshEpg(): void {
    if (this.listMode === 'arte' || this.listMode === 'ia' || this.listMode === 'recordings') {
      return;
    }
    const pool =
      this.listMode === 'favorites' ? this.favorites || [] : this.channels || [];
    const byCountry = new Map<string, string[]>();
    const addChannel = (ch: TvChannel | null | undefined) => {
      if (!ch) {
        return;
      }
      const epgId = resolveEpgChannelId(ch);
      if (!epgId) {
        return;
      }
      let cc = (ch.country || this.selectedCountry || 'fr').toLowerCase();
      if (!cc || cc === 'all' || cc.length !== 2) {
        cc = 'fr';
      }
      const list = byCountry.get(cc) || [];
      if (!list.includes(epgId)) {
        list.push(epgId);
      }
      byCountry.set(cc, list);
    };
    for (const ch of pool) {
      addChannel(ch);
    }
    addChannel(this.selectedChannel);

    if (!byCountry.size) {
      return;
    }

    const chunkSize = 80;
    const requests = [];
    for (const [cc, ids] of byCountry.entries()) {
      for (let i = 0; i < ids.length; i += chunkSize) {
        requests.push(
          this.api.getTvEpgNow(cc, ids.slice(i, i + chunkSize)).pipe(
            catchError(() => of({} as Record<string, TvEpgNow>))
          )
        );
      }
    }

    this.epgSub?.unsubscribe();
    this.isLoadingEpg = true;
    this.epgSub = forkJoin(requests).subscribe({
      next: (maps) => {
        const merged: Record<string, TvEpgNow> = { ...this.epgById };
        for (const map of maps) {
          for (const [id, value] of Object.entries(map || {})) {
            merged[epgLookupKey(id)] = value;
          }
        }
        this.epgById = merged;
        this.isLoadingEpg = false;
        this.cdr.markForCheck();
      },
      error: () => {
        this.isLoadingEpg = false;
        this.cdr.markForCheck();
      }
    });
  }

  epgFor(channel: TvChannel | null | undefined): TvEpgNow | null {
    const id = resolveEpgChannelId(channel);
    if (!id) {
      return null;
    }
    return this.epgById[epgLookupKey(id)] || null;
  }

  epgNowTitle(channel: TvChannel | null | undefined): string {
    return (this.epgFor(channel)?.now?.title || '').trim();
  }

  epgNextTitle(channel: TvChannel | null | undefined): string {
    return (this.epgFor(channel)?.next?.title || '').trim();
  }

  setTickerEnabled(enabled: boolean): void {
    this.tickerPrefTouched = true;
    this.tickerEnabled = !!enabled;
    try {
      localStorage.setItem(TvWatcherComponent.TICKER_KEY, this.tickerEnabled ? '1' : '0');
    } catch {
      /* ignore quota / private mode */
    }
    this.api.setUserTicker('tv', this.tickerEnabled).subscribe({
      error: () => {
        /* hors connexion : le localStorage suffit */
      }
    });
  }

  get tickerItems(): NowTickerItem[] {
    const items: NowTickerItem[] = [];
    const push = (key: string, value: string | null | undefined): void => {
      const text = (value || '').trim();
      if (text) {
        items.push({ key, value: text });
      }
    };
    const label = (key: string): string => this.translate.instant(key);
    const recording = this.playingRecording;
    if (recording) {
      push(label('NOW_TICKER.RECORDING'), recording.channelName || recording.fileName);
      push(label('NOW_TICKER.COUNTRY'), this.countryLabel(recording.country));
      push(label('NOW_TICKER.DURATION'), this.formatTickerClock(recording.actualDurationSec || recording.durationSec));
      push(label('NOW_TICKER.SCHEDULE'), this.formatEpgClock(recording.startedAt));
      return items;
    }
    const channel = this.selectedChannel;
    if (!channel) {
      return items;
    }
    push(label('NOW_TICKER.CHANNEL'), channel.name);
    push(label('NOW_TICKER.COUNTRY'), this.countryLabel(channel.country));
    const groupKey = this.groupLabelKey(channel.group);
    if (groupKey && groupKey !== 'TV.GROUP_ALL') {
      push(label('NOW_TICKER.GROUP'), this.translate.instant(groupKey));
    }
    push(label('NOW_TICKER.QUALITY'), channel.quality);
    const arte = this.arteMetaFor(channel);
    const ia = this.iaMetaFor(channel);
    if (arte) {
      push(label('NOW_TICKER.SUBTITLE'), arte.subtitle);
      push(label('NOW_TICKER.GENRE'), arte.genre);
      push(label('NOW_TICKER.DURATION'), arte.durationLabel);
      push(label('NOW_TICKER.SHOW'), arte.availabilityLabel);
      push(label('NOW_TICKER.DESCRIPTION'), clipNowTickerText(arte.description));
    }
    if (ia) {
      push(label('NOW_TICKER.SUBTITLE'), ia.subtitle);
      push(label('NOW_TICKER.GENRE'), ia.genre);
      push(label('NOW_TICKER.DURATION'), ia.durationLabel);
      push(label('NOW_TICKER.DESCRIPTION'), clipNowTickerText(ia.description));
    }
    const epg = this.epgFor(channel);
    if (epg?.now) {
      push(label('NOW_TICKER.NOW'), epg.now.title);
      push(label('NOW_TICKER.SCHEDULE'), this.formatTickerRange(epg.now.start, epg.now.stop));
      push(label('NOW_TICKER.DESCRIPTION'), clipNowTickerText(epg.now.description));
    }
    if (epg?.next) {
      push(label('NOW_TICKER.NEXT'), epg.next.title);
      push(label('NOW_TICKER.SCHEDULE'), this.formatTickerRange(epg.next.start, epg.next.stop));
    }
    return items;
  }

  private readTickerEnabled(): boolean {
    try {
      return localStorage.getItem(TvWatcherComponent.TICKER_KEY) === '1';
    } catch {
      return false;
    }
  }

  private loadTickerPreference(): void {
    const local = this.readStoredTickerChoice();
    this.api.getUserTicker('tv').subscribe((dto) => {
      if (this.tickerPrefTouched) {
        return;
      }
      if (dto && typeof dto.enabled === 'boolean') {
        this.tickerEnabled = dto.enabled;
        try {
          localStorage.setItem(TvWatcherComponent.TICKER_KEY, dto.enabled ? '1' : '0');
        } catch {
          /* ignore */
        }
      } else if (local !== null) {
        this.api.setUserTicker('tv', local).subscribe({ error: () => undefined });
      }
    });
  }

  private readStoredTickerChoice(): boolean | null {
    try {
      const raw = localStorage.getItem(TvWatcherComponent.TICKER_KEY);
      if (raw === '1') {
        return true;
      }
      if (raw === '0') {
        return false;
      }
    } catch {
      /* ignore */
    }
    return null;
  }

  private formatTickerClock(sec: number | null | undefined): string {
    const total = Math.floor(Number(sec) || 0);
    if (total <= 0) {
      return '';
    }
    const hours = Math.floor(total / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    const seconds = total % 60;
    const mm = String(minutes).padStart(2, '0');
    const ss = String(seconds).padStart(2, '0');
    return hours > 0 ? `${hours}:${mm}:${ss}` : `${minutes}:${ss}`;
  }

  private formatTickerRange(start: string | null | undefined, stop: string | null | undefined): string {
    const from = this.formatEpgClock(start);
    const until = this.formatEpgClock(stop);
    if (from && until) {
      return `${from} – ${until}`;
    }
    return from || until;
  }

  formatEpgClock(iso: string | null | undefined): string {
    if (!iso) {
      return '';
    }
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) {
      return '';
    }
    return d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  }

  private loadFavorites(): void {
    if (!this.isLoggedIn) {
      this.favorites = [];
      this.favoriteIds = new Set();
      return;
    }
    this.isLoadingFavorites = true;
    this.favoritesError = '';
    this.api.getTvFavorites().subscribe({
      next: (fav) => {
        this.applyFavorites(fav?.channels || []);
        this.isLoadingFavorites = false;
        this.applyPendingShareChannel();
        if (this.listMode === 'favorites') {
          this.refreshEpg();
        }
        this.cdr.markForCheck();
      },
      error: () => {
        this.isLoadingFavorites = false;
        this.favorites = [];
        this.favoriteIds = new Set();
        this.favoritesError = 'TV.ERR_FAVORITES_LOAD';
        this.cdr.markForCheck();
      }
    });
  }

  private loadFilterPreferences(): void {
    if (!this.isLoggedIn) {
      return;
    }
    this.api.getTvFilterPreferences().subscribe({
      next: (pref) => {
        if (!pref) {
          return;
        }
        this.globalFilterPreference = {
          applyToAllTabs: !!pref.applyToAllTabs,
          channelQuery: pref.channelQuery || '',
          programQuery: pref.programQuery || '',
          country: (pref.country || 'all').toLowerCase(),
          group: pref.group || '',
          persisted: !!pref.persisted
        };
        if (pref.applyToAllTabs) {
          this.applyFilterPreference(this.globalFilterPreference, false);
        } else {
          this.applyGlobalFilterToAllTabs = false;
          this.cdr.markForCheck();
        }
      },
      error: () => {
        /* keep local defaults when offline / unauthorized */
      }
    });
  }

  private applyFilterPreference(pref: TvFilterPreference, persist: boolean): void {
    const next: TvFilterPreference = {
      applyToAllTabs: !!pref.applyToAllTabs,
      channelQuery: (pref.channelQuery || '').trim(),
      programQuery: (pref.programQuery || '').trim(),
      country: ((pref.country || 'all').trim() || 'all').toLowerCase(),
      group: (pref.group || '').trim()
    };
    this.globalFilterPreference = next;
    // Without per-tab filters, any applied global filter must stick across tabs.
    const hasQuery = !!(next.channelQuery || next.programQuery || next.group
      || (next.country && next.country !== 'all'));
    this.applyGlobalFilterToAllTabs = !!next.applyToAllTabs || hasQuery;
    this.channelQuery = next.channelQuery || '';
    this.programQuery = next.programQuery || '';
    this.selectedCountry = next.country || 'all';
    this.selectedGroup = next.group || '';
    this.worldwideSearchHint = false;
    this.catalogPage = 1;
    this.favoritesPage = 1;
    this.recordingsPage = 1;
    this.artePage = 1;
    this.iaPage = 1;

    if (persist) {
      this.persistFilterPreferences({
        ...next,
        applyToAllTabs: this.applyGlobalFilterToAllTabs
      });
    } else {
      this.isSavingGlobalFilter = false;
    }

    this.reloadAfterGlobalFilter();
    if (persist) {
      this.closeGlobalFilter();
    }
    this.cdr.markForCheck();
  }

  private persistFilterPreferences(pref: TvFilterPreference): void {
    if (!this.isLoggedIn) {
      this.isSavingGlobalFilter = false;
      return;
    }
    this.isSavingGlobalFilter = true;
    this.api.saveTvFilterPreferences(pref).subscribe({
      next: (saved) => {
        this.isSavingGlobalFilter = false;
        if (saved) {
          this.globalFilterPreference = {
            applyToAllTabs: !!saved.applyToAllTabs,
            channelQuery: saved.channelQuery || '',
            programQuery: saved.programQuery || '',
            country: (saved.country || 'all').toLowerCase(),
            group: saved.group || '',
            persisted: true
          };
        }
        this.cdr.markForCheck();
      },
      error: () => {
        this.isSavingGlobalFilter = false;
        this.cdr.markForCheck();
      }
    });
  }

  private loadGlobalFilterGroups(country: string): void {
    const cc = (country || 'all').toLowerCase();
    this.api.getTvGroups(cc).subscribe({
      next: (g) => {
        this.globalFilterGroups = g || [];
        this.cdr.markForCheck();
      },
      error: () => {
        this.globalFilterGroups = [];
        this.cdr.markForCheck();
      }
    });
  }

  private reloadAfterGlobalFilter(): void {
    this.loadCatalogCount();
    if (this.listMode === 'catalog') {
      this.loadChannels();
    } else if (this.listMode === 'arte') {
      this.artePage = 1;
      this.loadArtePrograms();
    } else if (this.listMode === 'ia') {
      this.iaPage = 1;
      this.loadIaPrograms();
    } else if (this.listMode === 'favorites') {
      // Client-side filter uses channelQuery + programQuery via displayedChannels.
      this.cdr.markForCheck();
    } else if (this.listMode === 'recordings' && this.isLoggedIn) {
      this.loadRecordings();
    }
    this.channelSearch$.next(this.replaySearchQuery().toLowerCase());
    const liveProgramQ = this.programQuery.trim().toLowerCase();
    if (
      liveProgramQ.length >= 2
      && this.listMode !== 'arte'
      && this.listMode !== 'ia'
      && this.listMode !== 'recordings'
    ) {
      this.runProgramSearch(liveProgramQ);
    } else {
      this.clearProgramSearchState();
    }
    this.refreshEpg();
  }

  private loadTf1Status(): void {
    this.api.getTvTf1Status().subscribe({
      next: (s) => {
        this.tf1Configured = !!s?.configured;
        this.cdr.markForCheck();
      },
      error: () => {
        this.tf1Configured = null;
      }
    });
  }

  onArteSectionChange(): void {
    this.artePage = 1;
    this.loadArtePrograms();
  }

  artePrevPage(): void {
    if (this.artePage <= 1 || this.isLoadingArte) {
      return;
    }
    this.artePage -= 1;
    this.loadArtePrograms();
  }

  arteNextPage(): void {
    if (this.artePage >= this.artePages || this.isLoadingArte) {
      return;
    }
    this.artePage += 1;
    this.loadArtePrograms();
  }

  arteMetaFor(channel: TvChannel | null | undefined): ArteProgram | null {
    if (!channel?.id) {
      return null;
    }
    return this.arteMetaById.get(channel.id) || null;
  }

  private loadArteSections(): void {
    this.api.getArteSections('fr').subscribe({
      next: (res) => {
        this.arteSections = res?.sections || [];
        this.cdr.markForCheck();
      },
      error: () => {
        this.arteSections = [
          { code: 'MOST_RECENT', label: 'Plus récentes' },
          { code: 'MOST_VIEWED', label: 'Plus vues' },
          { code: 'LAST_CHANCE', label: 'Dernière chance' }
        ];
        this.cdr.markForCheck();
      }
    });
  }

  private loadArtePrograms(keepKeyboardPick = false): void {
    if (!keepKeyboardPick) {
      this.keyboardChannelPick = null;
    }
    this.isLoadingArte = true;
    this.arteError = '';
    const q = this.replaySearchQuery();
    const requestedPage = this.artePage;
    this.arteProgramsSub?.unsubscribe();
    this.arteProgramsSub = this.api.getArtePrograms({
      lang: this.arteLangFromCountry(),
      section: this.arteSection || 'MOST_RECENT',
      q: q || undefined,
      page: requestedPage
    }).subscribe({
      next: (res) => {
        this.artePage = res?.page || requestedPage;
        this.artePages = Math.max(1, res?.pages || 1);
        this.artePageSize = Math.max(1, Number(res?.pageSize) || this.artePageSize || 20);
        this.arteTotal = res?.total || 0;
        this.arteMetaById.clear();
        const programs = res?.programs || [];
        this.channels = programs.map((p) => {
          this.arteMetaById.set(p.id, p);
          return this.arteProgramToChannel(p);
        });
        this.isLoadingArte = false;
        this.applyKeyboardChannelPick();
        this.cdr.markForCheck();
      },
      error: () => {
        this.keyboardChannelPick = null;
        this.channels = [];
        this.arteTotal = 0;
        this.artePages = 1;
        this.isLoadingArte = false;
        this.arteError = 'TV.ARTE_ERR_LOAD';
        this.cdr.markForCheck();
      }
    });
  }

  private arteProgramToChannel(p: ArteProgram): TvChannel {
    const metaBits = [p.durationLabel, p.genre].filter(Boolean).join(' · ');
    return {
      id: p.id || `arte-${p.programId}`,
      name: p.title,
      logo: p.imageUrl,
      group: metaBits || 'ARTE',
      country: 'arte',
      streamUrl: p.streamUrl || `arte:${p.programId}`,
      quality: p.live ? 'LIVE' : (p.durationLabel || undefined)
    };
  }

  onIaSectionChange(): void {
    this.iaPage = 1;
    this.loadIaPrograms();
  }

  iaPrevPage(): void {
    if (this.iaPage <= 1 || this.isLoadingIa) {
      return;
    }
    this.iaPage -= 1;
    this.loadIaPrograms();
  }

  iaNextPage(): void {
    if (this.iaPage >= this.iaPages || this.isLoadingIa) {
      return;
    }
    this.iaPage += 1;
    this.loadIaPrograms();
  }

  iaMetaFor(channel: TvChannel | null | undefined): IaProgram | null {
    if (!channel?.id) {
      return null;
    }
    return this.iaMetaById.get(channel.id) || null;
  }

  private loadIaSections(): void {
    this.api.getIaSections().subscribe({
      next: (res) => {
        this.iaSections = res?.sections || [];
        this.cdr.markForCheck();
      },
      error: () => {
        this.iaSections = [
          { code: 'RECENT', label: 'Ajouts récents' },
          { code: 'FEATURE_FILMS', label: 'Films (feature films)' },
          { code: 'CLASSIC_FILMS', label: 'Classiques' },
          { code: 'MOST_DOWNLOADED', label: 'Les plus téléchargés' }
        ];
        this.cdr.markForCheck();
      }
    });
  }

  private loadIaPrograms(keepKeyboardPick = false): void {
    if (!keepKeyboardPick) {
      this.keyboardChannelPick = null;
    }
    this.isLoadingIa = true;
    this.iaError = '';
    const q = this.replaySearchQuery();
    const requestedPage = this.iaPage;
    this.iaProgramsSub?.unsubscribe();
    this.iaProgramsSub = this.api.getIaPrograms({
      section: this.iaSection || 'RECENT',
      q: q || undefined,
      country: this.iaCountryParam(),
      page: requestedPage
    }).subscribe({
      next: (res) => {
        this.iaPage = res?.page || requestedPage;
        this.iaPages = Math.max(1, res?.pages || 1);
        this.iaPageSize = Math.max(1, Number(res?.pageSize) || this.iaPageSize || 50);
        this.iaTotal = res?.total || 0;
        this.iaMetaById.clear();
        const programs = res?.programs || [];
        this.channels = programs.map((p) => {
          this.iaMetaById.set(p.id, p);
          return this.iaProgramToChannel(p);
        });
        this.isLoadingIa = false;
        this.applyKeyboardChannelPick();
        this.cdr.markForCheck();
      },
      error: () => {
        this.keyboardChannelPick = null;
        this.channels = [];
        this.iaTotal = 0;
        this.iaPages = 1;
        this.isLoadingIa = false;
        this.iaError = 'TV.IA_ERR_LOAD';
        this.cdr.markForCheck();
      }
    });
  }

  /** Country code for Archive.org language filter ({@code all} → omit). */
  private iaCountryParam(): string | undefined {
    const c = (this.selectedCountry || 'all').trim().toLowerCase();
    if (!c || c === 'all' || c === '*') {
      return undefined;
    }
    return c;
  }

  /** ARTE EMAC language from the global country filter. */
  private arteLangFromCountry(): string {
    const c = (this.selectedCountry || 'fr').trim().toLowerCase();
    if (!c || c === 'all' || c === '*') {
      return 'fr';
    }
    if (['gb', 'uk', 'us', 'au', 'nz', 'ie', 'ca'].includes(c)) {
      return 'en';
    }
    const supported = new Set(['fr', 'de', 'en', 'es', 'it', 'pl', 'ro']);
    return supported.has(c) ? c : 'fr';
  }

  /**
   * Free-text search for ARTE / Archive.org.
   * Prefers the programme field (film / show title), then channel/title text,
   * then the sidebar quick filter — all combined so none is ignored.
   */
  private replaySearchQuery(): string {
    const program = this.programQuery.trim();
    const channel = this.channelQuery.trim();
    const quick = this.sidebarFilterQuery.trim();
    const parts: string[] = [];
    const pushUnique = (value: string) => {
      if (value.length < 2) {
        return;
      }
      if (parts.some((p) => p.toLowerCase() === value.toLowerCase())) {
        return;
      }
      parts.push(value);
    };
    pushUnique(program);
    pushUnique(channel);
    pushUnique(quick);
    if (parts.length) {
      return parts.join(' ').trim();
    }
    const combined = [program, channel, quick].filter((s) => !!s).join(' ').trim();
    return combined.length >= 2 ? combined : '';
  }

  /** True when ARTE/IA free-text search overrides the section picker. */
  get replaySearchActive(): boolean {
    return this.replaySearchQuery().length >= 2;
  }

  private iaProgramToChannel(p: IaProgram): TvChannel {
    const metaBits = [p.durationLabel, p.subtitle || p.genre].filter(Boolean).join(' · ');
    return {
      id: p.id || `ia-${p.programId}`,
      name: p.title,
      logo: p.imageUrl,
      group: metaBits || 'Archive.org',
      country: 'ia',
      streamUrl: p.streamUrl || `ia:${p.programId}`,
      quality: p.durationLabel || undefined
    };
  }

  private applyFavorites(list: TvChannel[]): void {
    this.favorites = this.sortChannelsByName(
      (list || []).map((ch) => ({
        ...ch,
        streamUrl: resolveTvStreamUrl(ch)
      }))
    );
    this.favoriteIds = new Set(this.favorites.map((c) => c.id).filter(Boolean));
  }

  private loadRecordingCapability(): void {
    this.api.getTvRecordingStatus().subscribe({
      next: (s) => {
        this.recordingStatus = s || null;
        this.recordingStatusLoaded = true;
        if (s?.defaultDurationSec && s.defaultDurationSec > 0) {
          this.recordDurationSec = s.defaultDurationSec;
        }
        this.cdr.markForCheck();
      },
      error: () => {
        this.recordingStatus = null;
        this.recordingStatusLoaded = false;
        this.cdr.markForCheck();
      }
    });
  }

  private loadRecordings(): void {
    if (!this.isLoggedIn) {
      this.recordings = [];
      this.stopRecordingsPoll();
      return;
    }
    this.isLoadingRecordings = true;
    this.recordingsError = '';
    this.api.getTvRecordings().subscribe({
      next: (list) => {
        this.recordings = list || [];
        this.isLoadingRecordings = false;
        this.cdr.markForCheck();
      },
      error: () => {
        this.isLoadingRecordings = false;
        this.recordingsError = 'TV.ERR_RECORDINGS_LOAD';
        this.cdr.markForCheck();
      }
    });
  }

  private syncRecordingsPoll(): void {
    // Browser recording has no server-side RUNNING job to poll.
    this.stopRecordingsPoll();
  }

  private startRecordingsPoll(): void {
    /* no-op — kept for compatibility */
  }

  private stopRecordingsPoll(): void {
    if (this.recordingsPollTimer != null) {
      clearInterval(this.recordingsPollTimer);
      this.recordingsPollTimer = null;
    }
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

  startRecording(event?: Event): void {
    event?.stopPropagation();
    event?.preventDefault();
    if (!this.isLoggedIn) {
      this.recordingsHint = 'TV.RECORD_LOGIN';
      this.setListMode('recordings');
      this.showChrome(true);
      this.cdr.markForCheck();
      return;
    }
    if (!this.supportsBrowserRecording) {
      this.playError = 'TV.ERR_RECORD_UNAVAILABLE';
      this.showChrome(true);
      this.cdr.markForCheck();
      return;
    }
    if (this.recordingStatusLoaded && this.recordingStatus?.enabled === false) {
      this.playError = 'TV.ERR_RECORD_UNAVAILABLE';
      this.showChrome(true);
      this.cdr.markForCheck();
      return;
    }
    const channel = this.selectedChannel;
    const video = this.videoEl?.nativeElement;
    if (!channel?.streamUrl || !video || this.recordingBusy || this.clientRecordingActive || this.playingRecording) {
      return;
    }
    if (video.paused || video.readyState < 2) {
      this.playError = 'TV.ERR_RECORD_NEED_PLAY';
      this.showChrome(true);
      this.cdr.markForCheck();
      return;
    }

    let stream: MediaStream;
    try {
      stream = this.buildRecordingCaptureStream(video);
    } catch {
      this.releaseRecordingCapture();
      this.playError = 'TV.ERR_RECORD_UNAVAILABLE';
      this.showChrome(true);
      this.cdr.markForCheck();
      return;
    }
    this.recordCaptureStream = stream;
    if (!stream || stream.getTracks().length === 0) {
      this.releaseRecordingCapture();
      this.playError = 'TV.ERR_RECORD_UNAVAILABLE';
      this.showChrome(true);
      this.cdr.markForCheck();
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
      this.playError = 'TV.ERR_RECORD_UNAVAILABLE';
      this.showChrome(true);
      this.cdr.markForCheck();
      return;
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

    this.clientRecordChannel = channel;
    this.clientRecordStartedAt = Date.now();
    this.clientRecordingActive = true;
    this.recordFinalizing = false;
    this.recordDidFinalize = false;
    this.recordingElapsedSec = 0;
    this.recordingBytes = 0;
    this.recordingSessionExpiresAt = this.keycloak.getSessionExpiresAt();
    this.playError = '';
    this.mediaRecorder.start(1000);
    this.startRecordStatsTick();

    if (this.recordAutoStopTimer != null) {
      clearTimeout(this.recordAutoStopTimer);
      this.recordAutoStopTimer = null;
    }
    if (this.recordDurationSec > 0) {
      this.recordAutoStopTimer = setTimeout(() => {
        this.recordAutoStopTimer = null;
        if (this.clientRecordingActive) {
          this.stopActiveRecording();
        }
      }, Math.max(5, this.recordDurationSec) * 1000);
    }

    this.showChrome(false);
    this.cdr.markForCheck();
  }

  /**
   * Capture via canvas + element audio so france.tv / HLS MediaSource swaps
   * (token renew) do not end MediaRecorder tracks.
   */
  private buildRecordingCaptureStream(video: HTMLVideoElement): MediaStream {
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(2, video.videoWidth || 1280);
    canvas.height = Math.max(2, video.videoHeight || 720);
    const ctx = canvas.getContext('2d', { alpha: false, desynchronized: true });
    if (!ctx) {
      const capturable = video as HTMLVideoElement & { captureStream: () => MediaStream };
      return capturable.captureStream();
    }
    this.recordCanvas = canvas;
    const fps = 25;
    const draw = () => {
      if (!this.clientRecordingActive || !this.recordCanvas) {
        return;
      }
      try {
        if (video.readyState >= 2 && video.videoWidth > 0) {
          if (canvas.width !== video.videoWidth || canvas.height !== video.videoHeight) {
            canvas.width = video.videoWidth;
            canvas.height = video.videoHeight;
          }
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        }
      } catch {
        /* empty / tainted frame */
      }
    };
    draw();
    if (this.recordDrawTimer != null) {
      clearInterval(this.recordDrawTimer);
    }
    this.recordDrawTimer = setInterval(draw, Math.round(1000 / fps));
    const mixed = new MediaStream(canvas.captureStream(fps).getVideoTracks());
    for (const track of this.ensureRecordingAudioTracks(video)) {
      mixed.addTrack(track);
    }
    return mixed;
  }

  private ensureRecordingAudioTracks(video: HTMLVideoElement): MediaStreamTrack[] {
    try {
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AC) {
        throw new Error('no AudioContext');
      }
      if (!this.recordAudioCtx || this.recordAudioCtx.state === 'closed') {
        this.recordAudioCtx = new AC();
        this.recordAudioSource = null;
        this.recordAudioSpeakersConnected = false;
      }
      void this.recordAudioCtx.resume();
      if (!this.recordAudioSource) {
        this.recordAudioSource = this.recordAudioCtx.createMediaElementSource(video);
      }
      if (!this.recordAudioSpeakersConnected) {
        this.recordAudioSource.connect(this.recordAudioCtx.destination);
        this.recordAudioSpeakersConnected = true;
      }
      try {
        this.recordAudioDest?.disconnect();
      } catch {
        /* ignore */
      }
      this.recordAudioDest = this.recordAudioCtx.createMediaStreamDestination();
      this.recordAudioSource.connect(this.recordAudioDest);
      return this.recordAudioDest.stream.getAudioTracks();
    } catch {
      try {
        const capturable = video as HTMLVideoElement & { captureStream: () => MediaStream };
        const captured = capturable.captureStream();
        captured.getVideoTracks().forEach((t) => {
          try {
            t.stop();
          } catch {
            /* unused video from fallback capture */
          }
        });
        return captured.getAudioTracks();
      } catch {
        return [];
      }
    }
  }

  stopActiveRecording(event?: Event): void {
    event?.stopPropagation();
    event?.preventDefault();
    if (!this.clientRecordingActive || !this.mediaRecorder || this.recordFinalizing) {
      return;
    }
    if (this.recordingBusy) {
      return;
    }
    this.recordFinalizing = true;
    this.recordingBusy = true;
    this.stopRecordStatsTick();
    if (this.recordAutoStopTimer != null) {
      clearTimeout(this.recordAutoStopTimer);
      this.recordAutoStopTimer = null;
    }
    const recorder = this.mediaRecorder;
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

  private finalizeClientRecording(): void {
    if (this.recordDidFinalize) {
      return;
    }
    this.recordDidFinalize = true;
    const channel = this.clientRecordChannel;
    const startedAt = this.clientRecordStartedAt;
    const recorder = this.mediaRecorder;
    const mimeType = recorder?.mimeType || this.pickRecorderMimeType() || 'video/webm';
    const durationSec = Math.max(1, Math.round((Date.now() - (startedAt || Date.now())) / 1000));
    const blob = new Blob(this.recordedChunks, { type: mimeType.split(';')[0] || 'video/webm' });
    this.recordedChunks = [];
    this.mediaRecorder = null;
    this.clientRecordingActive = false;
    this.clientRecordChannel = null;
    this.recordingElapsedSec = durationSec;
    this.recordingBytes = blob.size;
    this.releaseRecordingCapture();

    if (!blob.size || blob.size < 1024) {
      this.recordingBusy = false;
      this.recordFinalizing = false;
      this.playError = 'TV.ERR_RECORD_START';
      this.cdr.markForCheck();
      return;
    }
    if (!channel) {
      this.recordingBusy = false;
      this.recordFinalizing = false;
      this.cdr.markForCheck();
      return;
    }

    const ext = mimeType.includes('mp4') ? '.mp4' : '.webm';
    this.api
      .uploadTvRecording(
        blob,
        {
          channelId: channel.id,
          channelName: channel.name,
          channelLogo: channel.logo,
          country: channel.country,
          streamUrl: resolveTvStreamUrl(channel),
          durationSec,
          visibility: 'private'
        },
        `tv-${(channel.name || 'rec').replace(/[^\w.-]+/g, '_').slice(0, 40)}${ext}`
      )
      .subscribe({
        next: (rec) => {
          if (!this.pageAlive) {
            return;
          }
          this.recordingBusy = false;
          this.recordFinalizing = false;
          if (rec) {
            this.recordings = [rec, ...this.recordings.filter((r) => r.id !== rec.id)];
          }
          this.setListMode('recordings');
          this.showChrome(true);
          this.cdr.markForCheck();
        },
        error: (err) => {
          if (!this.pageAlive) {
            return;
          }
          this.recordingBusy = false;
          this.recordFinalizing = false;
          const code = err?.error?.error || '';
          if (code === 'file_too_large' || err?.status === 413) {
            this.playError = 'TV.ERR_RECORD_TOO_LARGE';
          } else if (code === 'tv_recording_disabled') {
            this.playError = 'TV.ERR_RECORD_UNAVAILABLE';
          } else {
            this.playError = 'TV.ERR_RECORD_START';
          }
          this.showChrome(true);
          this.cdr.markForCheck();
        }
      });
  }

  private abortClientRecording(upload: boolean): void {
    this.stopRecordStatsTick();
    if (this.recordAutoStopTimer != null) {
      clearTimeout(this.recordAutoStopTimer);
      this.recordAutoStopTimer = null;
    }
    try {
      if (this.mediaRecorder && this.mediaRecorder.state !== 'inactive') {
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
    this.clientRecordChannel = null;
    this.recordingElapsedSec = 0;
    this.recordingBytes = 0;
    this.recordingSessionExpiresAt = null;
    this.recordFinalizing = false;
    this.releaseRecordingCapture();
    if (!upload) {
      this.recordingBusy = false;
    }
  }

  private releaseRecordingCapture(): void {
    if (this.recordDrawTimer != null) {
      clearInterval(this.recordDrawTimer);
      this.recordDrawTimer = null;
    }
    if (this.recordCaptureStream) {
      this.recordCaptureStream.getTracks().forEach((t) => {
        try {
          t.stop();
        } catch {
          /* ignore */
        }
      });
      this.recordCaptureStream = null;
    }
    if (this.recordCanvas) {
      this.recordCanvas.width = 0;
      this.recordCanvas.height = 0;
      this.recordCanvas = null;
    }
    try {
      this.recordAudioDest?.stream.getTracks().forEach((t) => t.stop());
    } catch {
      /* ignore */
    }
    try {
      this.recordAudioDest?.disconnect();
    } catch {
      /* ignore */
    }
    this.recordAudioDest = null;
  }

  private closeRecordingAudioGraph(): void {
    this.releaseRecordingCapture();
    try {
      this.recordAudioSource?.disconnect();
    } catch {
      /* ignore */
    }
    this.recordAudioSource = null;
    this.recordAudioSpeakersConnected = false;
    if (this.recordAudioCtx && this.recordAudioCtx.state !== 'closed') {
      void this.recordAudioCtx.close();
    }
    this.recordAudioCtx = null;
  }

  private startRecordStatsTick(): void {
    this.stopRecordStatsTick();
    this.tickRecordStats();
    this.recordStatsTimer = setInterval(() => this.tickRecordStats(), 1000);
  }

  private stopRecordStatsTick(): void {
    if (this.recordStatsTimer != null) {
      clearInterval(this.recordStatsTimer);
      this.recordStatsTimer = null;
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
    this.recordingSessionExpiresAt = this.keycloak.getSessionExpiresAt();
    this.maybeRefreshRecordingSession();
    this.cdr.markForCheck();
  }

  private maybeRefreshRecordingSession(): void {
    const exp = this.keycloak.getAccessTokenExpiresAt();
    if (exp == null) {
      return;
    }
    const remainingMs = exp * 1000 - Date.now();
    if (remainingMs > 90_000) {
      return;
    }
    const now = Date.now();
    if (now - this.lastRecordTokenRefreshAt < 30_000) {
      return;
    }
    this.lastRecordTokenRefreshAt = now;
    void this.keycloak.getToken().catch(() => undefined);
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

  formatSessionExpiryTime(unixSec: number | null | undefined): string {
    if (unixSec == null || !Number.isFinite(unixSec)) {
      return '';
    }
    const d = new Date(unixSec * 1000);
    if (Number.isNaN(d.getTime())) {
      return '';
    }
    return d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  }

  formatSessionRemaining(unixSec: number | null | undefined): string {
    if (unixSec == null || !Number.isFinite(unixSec)) {
      return '';
    }
    const remaining = Math.max(0, Math.floor(unixSec - Date.now() / 1000));
    return this.formatRecordingClock(remaining);
  }

  playRecording(rec: TvRecording, event?: Event): void {
    event?.stopPropagation();
    event?.preventDefault();
    if (rec.status !== 'DONE') {
      return;
    }
    // Sync token so <video src> stays inside the click gesture (Bearer cannot be set on media elements).
    const token = this.keycloak.getTokenSync();
    const url = this.api.tvRecordingMediaUrl(rec, token || undefined);
    if (!url) {
      return;
    }
    const video = this.videoEl?.nativeElement;
    if (!video) {
      return;
    }
    if (this.tvPlayer.isOsPipActive()) {
      this.tvPlayer.stopOsPip();
      this.isPipActive = false;
    }
    this.destroyPlayer();
    this.playingRecording = rec;
    this.selectedChannel = {
      id: rec.channelId || rec.id,
      name: rec.channelName || 'Recording',
      logo: rec.channelLogo,
      country: rec.country,
      streamUrl: url,
      group: 'Recording'
    };
    this.playError = '';
    this.isBuffering = true;
    this.applyAudioToVideo(video, { muted: false, ensureVolume: true });
    this.prepareEqMedia(video);
    void this.equalizer.resume();
    video.src = url;
    video.load();
    this.seekResumeIfNeeded(video);
    const tryPlay = () => {
      this.applyAudioToVideo(video, { muted: false, ensureVolume: true });
      const p = video.play();
      if (p && typeof p.then === 'function') {
        p.then(() => {
          this.isBuffering = false;
          this.onEqVideoPlaying();
          this.syncMuteFromVideo();
          this.cdr.markForCheck();
        }).catch((err: unknown) => {
          const name =
            err && typeof err === 'object' && 'name' in err ? String((err as { name: string }).name) : '';
          if (name === 'AbortError') {
            return;
          }
          this.isBuffering = false;
          if (name !== 'NotAllowedError') {
            this.playError = 'TV.ERR_RECORD_PLAY';
          }
          this.cdr.markForCheck();
        });
      } else {
        this.isBuffering = false;
      }
    };
    tryPlay();
    this.showChrome(true);
    this.cdr.markForCheck();
  }

  deleteRecording(rec: TvRecording, event?: Event): void {
    event?.stopPropagation();
    event?.preventDefault();
    if (!rec?.id || this.recordingBusy || rec.ownedByMe === false) {
      return;
    }
    this.recordingBusy = true;
    this.api.deleteTvRecording(rec.id).subscribe({
      next: () => {
        this.recordingBusy = false;
        this.recordings = this.recordings.filter((r) => r.id !== rec.id);
        if (this.playingRecording?.id === rec.id) {
          this.playingRecording = null;
          this.destroyPlayer();
        }
        this.syncRecordingsPoll();
        this.cdr.markForCheck();
      },
      error: () => {
        this.recordingBusy = false;
        this.recordingsError = 'TV.ERR_RECORD_DELETE';
        this.cdr.markForCheck();
      }
    });
  }

  renameRecording(rec: TvRecording, event?: Event): void {
    event?.stopPropagation();
    event?.preventDefault();
    if (!rec?.id || this.recordingBusy || rec.ownedByMe === false) {
      return;
    }
    const current = (rec.channelName || '').trim();
    const next = window.prompt(
      this.translate.instant('TV.RECORD_RENAME_PROMPT'),
      current || 'TV'
    );
    if (next == null) {
      return;
    }
    const name = next.trim();
    if (!name || name === current) {
      return;
    }
    this.recordingBusy = true;
    this.api.renameTvRecording(rec.id, name).subscribe({
      next: (updated) => {
        this.recordingBusy = false;
        this.recordings = this.recordings.map((r) =>
          r.id === updated.id ? { ...r, ...updated } : r
        );
        if (this.playingRecording?.id === updated.id) {
          this.playingRecording = { ...this.playingRecording, ...updated };
          if (this.selectedChannel) {
            this.selectedChannel = {
              ...this.selectedChannel,
              name: updated.channelName || this.selectedChannel.name
            };
          }
        }
        this.cdr.markForCheck();
      },
      error: () => {
        this.recordingBusy = false;
        this.recordingsError = 'TV.ERR_RECORD_RENAME';
        this.cdr.markForCheck();
      }
    });
  }

  isRecordingOwned(rec: TvRecording | null | undefined): boolean {
    return !!rec && rec.ownedByMe !== false;
  }

  recordingVisibilityLabelKey(visibility: string | undefined): string {
    const v = (visibility || 'private').trim();
    if (v === 'public') {
      return 'EVENTCREATION.PUBLIC';
    }
    if (v === 'friends') {
      return 'EVENTCREATION.FRIENDS';
    }
    if (v === 'friendGroups') {
      return 'TV.RECORD_VISIBILITY_FRIEND_GROUPS';
    }
    if (v === 'private') {
      return 'EVENTCREATION.PRIVATE';
    }
    return 'TV.RECORD_VISIBILITY_FRIEND_GROUPS';
  }

  openShareRecording(rec: TvRecording, event?: Event): void {
    event?.stopPropagation();
    event?.preventDefault();
    if (!rec?.id || !this.isRecordingOwned(rec) || this.recordingBusy) {
      return;
    }
    this.shareRecordingTarget = rec;
    this.shareError = '';
    this.shareBusy = false;
    this.applyShareFormFromRecording(rec);
    this.shareRecordingOpen = true;
    this.ensureShareFriendGroupsLoaded();
    this.cdr.markForCheck();
  }

  closeShareRecording(): void {
    this.shareRecordingOpen = false;
    this.shareRecordingTarget = null;
    this.shareError = '';
    this.shareBusy = false;
    this.cdr.markForCheck();
  }

  onShareVisibilityPresetChange(): void {
    if (this.shareVisibilityPreset !== 'friendGroups') {
      this.shareFriendGroupIds = [];
    }
    this.cdr.markForCheck();
  }

  onShareFriendGroupToggle(groupId: string, checked: boolean): void {
    const id = (groupId || '').trim();
    if (!id) {
      return;
    }
    const set = new Set(this.shareFriendGroupIds.map((x) => x.trim()).filter(Boolean));
    if (checked) {
      set.add(id);
    } else {
      set.delete(id);
    }
    this.shareFriendGroupIds = [...set];
    this.cdr.markForCheck();
  }

  shareFriendGroupChecked(groupId: string | undefined): boolean {
    const id = (groupId || '').trim();
    return !!id && this.shareFriendGroupIds.some((x) => x.trim() === id);
  }

  trackByFriendGroupId(_index: number, g: FriendGroup): string {
    return (g.id || '').trim() || String(_index);
  }

  saveShareRecording(): void {
    const rec = this.shareRecordingTarget;
    if (!rec?.id || this.shareBusy) {
      return;
    }
    let visibility: string = this.shareVisibilityPreset;
    let friendGroupIds: string[] | undefined;
    if (this.shareVisibilityPreset === 'friendGroups') {
      const ids = this.knownShareFriendGroupIds(this.shareFriendGroupIds);
      if (!ids.length) {
        this.shareError = 'TV.ERR_RECORD_SHARE_GROUPS';
        this.cdr.markForCheck();
        return;
      }
      friendGroupIds = ids;
    } else {
      friendGroupIds = [];
    }
    this.shareBusy = true;
    this.shareError = '';
    this.api
      .updateTvRecording(rec.id, {
        visibility,
        friendGroupIds: friendGroupIds ?? []
      })
      .subscribe({
        next: (updated) => {
          this.shareBusy = false;
          this.recordings = this.recordings.map((r) =>
            r.id === updated.id ? { ...r, ...updated } : r
          );
          if (this.playingRecording?.id === updated.id) {
            this.playingRecording = { ...this.playingRecording, ...updated };
          }
          this.closeShareRecording();
        },
        error: (err) => {
          this.shareBusy = false;
          const code = err?.error?.error || '';
          this.shareError =
            code === 'FRIEND_GROUP_UNAUTHORIZED'
              ? 'TV.ERR_RECORD_SHARE_UNAUTHORIZED'
              : 'TV.ERR_RECORD_SHARE';
          this.cdr.markForCheck();
        }
      });
  }

  private applyShareFormFromRecording(rec: TvRecording): void {
    const v = (rec.visibility || 'private').trim();
    if (v === 'public' || v === 'private' || v === 'friends') {
      this.shareVisibilityPreset = v;
      this.shareFriendGroupIds = [];
      return;
    }
    if (v === 'friendGroups') {
      this.shareVisibilityPreset = 'friendGroups';
      const ids = [...(rec.friendGroupIds || [])];
      if (!ids.length && rec.friendGroupId) {
        ids.push(rec.friendGroupId);
      }
      this.shareFriendGroupIds = ids.map((x) => String(x).trim()).filter(Boolean);
      return;
    }
    // Legacy: visibility is a group name
    this.shareVisibilityPreset = 'friendGroups';
    this.shareFriendGroupIds = rec.friendGroupId ? [rec.friendGroupId] : [];
  }

  private ensureShareFriendGroupsLoaded(): void {
    if (!this.isLoggedIn) {
      this.shareFriendGroups = [];
      this.rebuildShareFriendGroupsSorted();
      return;
    }
    this.membersService.getUserId({ skipGeolocation: true }).subscribe({
      next: (m) => {
        this.shareCurrentMemberId = (m?.id || '').trim();
        this.rebuildShareFriendGroupsSorted();
        this.cdr.markForCheck();
      },
      error: () => {
        this.shareCurrentMemberId = '';
      }
    });
    this.friendsService.getFriendGroups().subscribe({
      next: (groups) => {
        this.shareFriendGroups = groups || [];
        this.rebuildShareFriendGroupsSorted();
        this.cdr.markForCheck();
      },
      error: () => {
        this.shareFriendGroups = [];
        this.rebuildShareFriendGroupsSorted();
      }
    });
  }

  private rebuildShareFriendGroupsSorted(): void {
    const memberId = this.shareCurrentMemberId;
    const filtered = (this.shareFriendGroups || []).filter((group) => {
      if (!group || !memberId) {
        return false;
      }
      const isOwner = group.owner && group.owner.id === memberId;
      const isAuthorized =
        group.authorizedUsers &&
        group.authorizedUsers.some((u) => u && u.id === memberId);
      return !!(isOwner || isAuthorized);
    });
    this.shareFriendGroupsSorted = [...filtered].sort((a, b) => {
      const na = (a.name || '').toLowerCase();
      const nb = (b.name || '').toLowerCase();
      return na.localeCompare(nb, 'fr', { sensitivity: 'base' });
    });
  }

  private knownShareFriendGroupIds(ids: string[]): string[] {
    const known = new Set(
      this.shareFriendGroupsSorted.map((g) => (g.id || '').trim()).filter(Boolean)
    );
    return [...new Set(ids.map((x) => x.trim()).filter((id) => id && known.has(id)))];
  }

  downloadRecording(rec: TvRecording, event?: Event): void {
    event?.stopPropagation();
    event?.preventDefault();
    if (!rec?.id || rec.status !== 'DONE' || this.downloadingRecordingId) {
      return;
    }
    this.downloadingRecordingId = rec.id;
    this.recordingsError = '';
    this.api.downloadTvRecordingBlob(rec).subscribe({
      next: (blob) => {
        this.downloadingRecordingId = '';
        if (!this.pageAlive) {
          return;
        }
        const url = URL.createObjectURL(blob);
        this.pendingDownloadUrls.push(url);
        const a = document.createElement('a');
        a.href = url;
        a.download = rec.fileName || `${(rec.channelName || 'tv').replace(/[^\w.-]+/g, '_')}.webm`;
        a.rel = 'noopener';
        document.body.appendChild(a);
        a.click();
        a.remove();
        const timer = setTimeout(() => {
          URL.revokeObjectURL(url);
          this.pendingDownloadUrls = this.pendingDownloadUrls.filter((u) => u !== url);
          this.downloadTimers = this.downloadTimers.filter((t) => t !== timer);
        }, 1500);
        this.downloadTimers.push(timer);
        this.cdr.markForCheck();
      },
      error: () => {
        this.downloadingRecordingId = '';
        this.recordingsError = 'TV.ERR_RECORD_DOWNLOAD';
        this.cdr.markForCheck();
      }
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
    return d.toLocaleString(undefined, {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit'
    });
  }

  trackByRecordingId(_index: number, rec: TvRecording): string {
    return rec?.id || String(_index);
  }

  /** Alphabetical order by channel name (locale-aware, case-insensitive). */
  private sortChannelsByName(list: TvChannel[]): TvChannel[] {
    return [...list].sort((a, b) =>
      (a?.name || '').localeCompare(b?.name || '', undefined, { sensitivity: 'base', numeric: true })
    );
  }

  /** After a floating VOD is put back on the page, jump to where it was. */
  private seekResumeIfNeeded(video: HTMLVideoElement): void {
    const target = this.pendingResumeSec;
    if (target <= 1) {
      return;
    }
    const apply = (): void => {
      if (this.pendingResumeSec <= 1) {
        return;
      }
      if (!Number.isFinite(video.duration) || video.duration === Infinity) {
        return;
      }
      try {
        video.currentTime = Math.min(target, Math.max(0, video.duration - 0.5));
      } catch {
        /* not seekable yet */
      }
      this.pendingResumeSec = 0;
    };
    if (video.readyState >= 1 && Number.isFinite(video.duration)) {
      apply();
    } else {
      video.addEventListener('loadedmetadata', apply, { once: true });
    }
  }

  private playChannel(channel: TvChannel): void {
    const video = this.videoEl?.nativeElement;
    if (!video || !channel?.streamUrl) {
      return;
    }
    // Unlock the graph during this click, but do not capture the element yet.
    // destroyPlayer() calls load() just below; a MediaElementSource created
    // before that reset stops hearing the new stream, so the sound stays dry
    // until the equalizer window is opened.
    if (!this.isFloatingOpen && this.equalizer.wantsProcessing) {
      void this.equalizer.resume();
    }

    this.playingRecording = null;

    if (this.clientRecordingActive) {
      this.stopActiveRecording();
    }

    if (this.tvPlayer.isOsPipActive()) {
      this.tvPlayer.stopOsPip();
      this.isPipActive = false;
    }

    this.destroyPlayer();
    this.playError = '';
    this.isBuffering = true;
    const playGen = ++this.playGeneration;
    this.hlsRecoverAttempts = { network: 0, media: 0 };
    this.applyAudioToVideo(video, { muted: false, ensureVolume: true });
    this.prepareEqMedia(video);
    video.title = channel.name || 'TV';
    video.setAttribute('data-pat-media-title', channel.name || 'TV');
    video.setAttribute('data-pat-media-artist', '');
    video.setAttribute('data-pat-media-album', '');
    disableTvSubtitles(null, video);
    const streamUrl = resolveTvStreamUrl(channel);
    const proxyUrl = this.api.tvStreamProxyUrl(streamUrl);

    void this.startPlaybackAfterPreflight(channel, video, streamUrl, proxyUrl, playGen);
  }

  private async startPlaybackAfterPreflight(
    channel: TvChannel,
    video: HTMLVideoElement,
    streamUrl: string,
    proxyUrl: string,
    playGen: number
  ): Promise<void> {
    let effectiveStreamUrl = streamUrl;
    let effectiveProxyUrl = proxyUrl;

    if (isInternetArchiveVirtual(streamUrl)) {
      const identifier = internetArchiveIdFromVirtualUrl(streamUrl);
      if (!identifier) {
        this.isBuffering = false;
        this.playError = 'TV.ERR_STREAM';
        this.showChrome(true);
        this.cdr.markForCheck();
        return;
      }
      try {
        const resolved = await firstValueFrom(this.api.resolveInternetArchiveItem(identifier));
        if (playGen !== this.playGeneration) {
          return;
        }
        if (!resolved?.streamUrl) {
          this.isBuffering = false;
          this.playError = 'TV.IA_ERR_RESOLVE';
          this.showChrome(true);
          this.cdr.markForCheck();
          return;
        }
        effectiveStreamUrl = resolved.streamUrl;
        // archive.org serves CORS * — play MP4 directly (avoid proxying multi‑GB files).
        effectiveProxyUrl = resolved.streamUrl;
      } catch {
        if (playGen !== this.playGeneration) {
          return;
        }
        this.isBuffering = false;
        this.playError = 'TV.IA_ERR_RESOLVE';
        this.showChrome(true);
        this.cdr.markForCheck();
        return;
      }
    }

    if (isKeepAliveVirtualLive(streamUrl)) {
      const pre = await preflightVirtualLive(streamUrl, this.api);
      if (playGen !== this.playGeneration) {
        return;
      }
      if (!pre.ok) {
        this.isBuffering = false;
        this.playError = pre.detail
          ? `TV.ERR_STREAM\n${pre.detail}`
          : 'TV.ERR_STREAM';
        this.showChrome(true);
        this.cdr.markForCheck();
        return;
      }
    }

    let audibleRetries = 0;
    const tryPlay = () => {
      if (playGen !== this.playGeneration) {
        return;
      }
      // Always with sound — no mute fallback after F5 (same idea as Radio).
      this.autoplayMuted = false;
      this.applyAudioToVideo(video, { muted: false, ensureVolume: true });
      const p = video.play();
      if (p && typeof p.then === 'function') {
        p.then(() => {
          if (playGen !== this.playGeneration) {
            return;
          }
          this.seekResumeIfNeeded(video);
          this.isBuffering = false;
          this.playError = '';
          this.onEqVideoPlaying();
          this.syncMuteFromVideo();
          this.cdr.markForCheck();
        }).catch((err: unknown) => {
          if (playGen !== this.playGeneration) {
            return;
          }
          const name =
            err && typeof err === 'object' && 'name' in err ? String((err as { name: string }).name) : '';
          // AbortError is normal when switching channel / destroying the player mid-play().
          if (name === 'AbortError') {
            return;
          }
          if (name === 'NotAllowedError' && audibleRetries < 12) {
            audibleRetries += 1;
            this.isBuffering = false;
            this.showChrome(true);
            this.cdr.markForCheck();
            window.setTimeout(() => {
              if (playGen === this.playGeneration) {
                tryPlay();
              }
            }, Math.min(2000, 250 + audibleRetries * 120));
            return;
          }
          this.isBuffering = false;
          if (name !== 'NotAllowedError') {
            this.playError = isInternetArchiveVirtual(streamUrl) || isProgressiveVod(effectiveStreamUrl)
              ? 'TV.IA_ERR_PLAY'
              : 'TV.ERR_PLAY';
          }
          this.showChrome(true);
          this.cdr.markForCheck();
        });
      } else {
        this.isBuffering = false;
      }
    };

    // Progressive MP4 (Internet Archive) — do not feed through hls.js.
    if (isProgressiveVod(effectiveStreamUrl) || isInternetArchiveVirtual(streamUrl)) {
      video.src = effectiveProxyUrl;
      video.playbackRate = 1;
      const onNativeError = () => {
        if (playGen !== this.playGeneration) {
          return;
        }
        this.isBuffering = false;
        this.playError = 'TV.IA_ERR_PLAY';
        this.showChrome(true);
        this.cdr.markForCheck();
      };
      video.addEventListener('error', onNativeError, { once: true });
      video.addEventListener('loadeddata', () => tryPlay(), { once: true });
      tryPlay();
      return;
    }

    // Prefer hls.js whenever available. Chromium/Electron often reports
    // canPlayType('application/vnd.apple.mpegurl') as "maybe" without real native
    // HLS — that path hangs on proxied ARTE CMAF (demuxed) VOD.
    if (Hls.isSupported()) {
      const vod = isArteReplayVod(streamUrl);
      const capTerre = isCapTerreChannel(channel) || isCapTerreChannel(streamUrl);
      const slowMirror = usesTightLiveWindow(channel) || usesTightLiveWindow(streamUrl);
      const pacedLive = usesPacedLiveWindow(channel) || usesPacedLiveWindow(streamUrl);
      this.hls = new Hls(createTvHlsConfig(vod ? 'vod' : 'live', { slowMirror, pacedLive }));
      this.hls.loadSource(effectiveProxyUrl);
      this.hls.attachMedia(video);
      disableTvSubtitles(this.hls, video);
      video.playbackRate = 1;
      // Never attach live-edge seek on ARTE replay — it jumps straight to the end.
      // Also skip for IPTV mirrors (TF1/LCI/M6/RTS), ARTE LIVE, and Cap Terre: seeking
      // while lag builds empties the buffer cushion (spinner loops) / poisons MSE.
      const skipLiveEdge = shouldSkipTvLiveEdgeWatchdog(streamUrl, channel);
      this.detachHlsLiveSync = vod || skipLiveEdge
        ? null
        : attachTvHlsLiveSyncWatchdog(this.hls, video, channel.name);
      try {
        this.detachUnderrunSpinner?.();
      } catch {
        /* ignore */
      }
      this.detachUnderrunSpinner = attachTvUnderrunSpinnerWatch(
        video,
        (buffering) => {
          // Underrun mid-play: show the same overlay as soft-recover.
          this.isBuffering = buffering;
          this.cdr.markForCheck();
        },
        channel.name,
        slowMirror ? 2_500 : pacedLive ? 1_500 : 0
      );
      try {
        this.detachSlowMirrorPace?.();
      } catch {
        /* ignore */
      }
      this.detachSlowMirrorPace = capTerre
        ? attachTvSlowMirrorPaceGuard(video, channel.name, (buffering) => {
            this.isBuffering = buffering;
            this.cdr.markForCheck();
          })
        : null;
      tvPlayLog('lecture HLS démarrée (diag spinner actif)', {
        channel: channel.name,
        channelId: channel.id,
        what: 'player attaché — les underruns et recoveries seront logués',
        skipLiveEdge,
        slowMirror,
        pacedLive,
        proxyHost: (() => {
          try {
            return new URL(effectiveProxyUrl, window.location.origin).pathname.slice(0, 80);
          } catch {
            return null;
          }
        })()
      });
      this.bindWatcherHlsHandlers(this.hls, channel, effectiveProxyUrl, playGen, tryPlay);
      this.startFranceTvKeeperIfNeeded(channel, effectiveProxyUrl, playGen, tryPlay);
      return;
    }

    if (video.canPlayType('application/vnd.apple.mpegurl')) {
      video.src = effectiveProxyUrl;
      const onNativeError = () => {
        void this.reportPlayStreamError(effectiveProxyUrl, playGen);
      };
      video.addEventListener('error', onNativeError, { once: true });
      tryPlay();
      return;
    }

    this.isBuffering = false;
    this.playError = 'TV.ERR_UNSUPPORTED';
    this.showChrome(true);
    this.cdr.markForCheck();
  }

  private bindWatcherHlsHandlers(
    instance: Hls,
    channel: TvChannel,
    proxyUrl: string,
    playGen: number,
    tryPlay: () => void
  ): void {
    instance.on(Hls.Events.MANIFEST_PARSED, () => {
      disableTvSubtitles(instance, this.videoEl?.nativeElement || null);
      tryPlay();
    });
    instance.on(Hls.Events.SUBTITLE_TRACKS_UPDATED, () => {
      disableTvSubtitles(instance, this.videoEl?.nativeElement || null);
    });
    instance.on(Hls.Events.ERROR, (_event, data) => {
      if (!data?.fatal) {
        return;
      }
      const videoEl = this.videoEl?.nativeElement || null;
      if (isTvHlsSubtitleError(data)) {
        disableTvSubtitles(instance, videoEl);
        tvPlayLog('erreur sous-titres ignorée — la vidéo continue', {
          channel: channel.name,
          channelId: channel.id,
          what: 'playlist sous-titres en échec, piste coupée, pas de hard restart',
          details: data.details,
          http: data.response?.code ?? data.networkDetails?.status ?? null
        });
        try {
          instance.startLoad();
        } catch {
          /* ignore */
        }
        return;
      }
      const streamUrl = resolveTvStreamUrl(channel);
      const canHardRestart =
        playGen === this.playGeneration &&
        isKeepAliveVirtualLive(streamUrl) &&
        this.virtualLiveHardRestarts < TvWatcherComponent.MAX_VIRTUAL_LIVE_HARD_RESTARTS &&
        !this.clientRecordingActive;

      tvPlayLog('erreur HLS fatale détectée', {
        channel: channel.name,
        channelId: channel.id,
        what:
          data.type === Hls.ErrorTypes.NETWORK_ERROR
            ? 'panne réseau / segment ou manifeste inaccessible'
            : data.type === Hls.ErrorTypes.MEDIA_ERROR
              ? 'buffer/MSE cassé (souvent après seek ou segment pourri)'
              : 'erreur lecteur HLS fatale',
        type: data.type,
        details: data.details,
        http: data.response?.code ?? data.networkDetails?.status ?? null,
        canHardRestart,
        recoverNetwork: this.hlsRecoverAttempts.network,
        recoverMedia: this.hlsRecoverAttempts.media,
        videoError: videoEl?.error ? `${videoEl.error.code}:${videoEl.error.message}` : null
      });

      const scheduleHardRestart = () => {
        this.virtualLiveHardRestarts += 1;
        this.isBuffering = true;
        this.playError = '';
        this.cdr.markForCheck();
        tvPlayLog('hard restart chaîne virtuelle → affichage spinner', {
          channel: channel.name,
          channelId: channel.id,
          what: 'reconstruction complète du player après échec soft-recover / token',
          attempt: this.virtualLiveHardRestarts,
          streamUrl
        });
        void bustVirtualLiveCache(streamUrl, this.api);
        this.schedulePlayDefer(() => {
          if (playGen === this.playGeneration) {
            this.playChannel(channel);
          }
        }, 50);
      };

      if (canHardRestart && isTvHlsForbiddenError(data)) {
        scheduleHardRestart();
        return;
      }

      // Only skip soft recover when the <video> element is truly poisoned.
      if (canHardRestart && videoEl?.error && data.type === Hls.ErrorTypes.MEDIA_ERROR) {
        scheduleHardRestart();
        return;
      }

      if (this.hls && tryRecoverTvHlsError(this.hls, data, this.hlsRecoverAttempts, videoEl, channel.name)) {
        this.isBuffering = true;
        this.cdr.markForCheck();
        tryPlay();
        return;
      }
      // Soft recovery exhausted — full rebuild (deferred).
      if (canHardRestart) {
        scheduleHardRestart();
        return;
      }
      try {
        this.hls?.destroy();
      } catch {
        /* ignore */
      }
      this.hls = null;
      void this.reportPlayStreamError(proxyUrl, playGen, data);
    });
  }

  private startFranceTvKeeperIfNeeded(
    channel: TvChannel,
    proxyUrl: string,
    playGen: number,
    tryPlay: () => void
  ): void {
    const streamUrl = resolveTvStreamUrl(channel);
    // Official TF1 CDN (and LCI) need JWT renewals; IPTV mirrors must not swap MediaSource.
    if (!needsProactiveTokenRenewal(streamUrl, { tf1Configured: this.tf1Configured })) {
      return;
    }
    const keepAlive = virtualLiveKeepAliveFromUrl(streamUrl, this.api);
    if (!keepAlive) {
      return;
    }
    this.franceTvKeeper?.stop();
    this.franceTvKeeper = startFranceTvTokenKeeper({
      slug: keepAlive.slug,
      proxyUrl,
      getHls: () => this.hls,
      getVideo: () => this.videoEl?.nativeElement || null,
      isCancelled: () => playGen !== this.playGeneration,
      resolveMeta: keepAlive.resolveMeta,
      onRenewed: () => {
        if (playGen !== this.playGeneration) {
          return;
        }
        this.showTokenRenewedToast();
      },
      onHlsSwapped: (next, media) => {
        if (playGen !== this.playGeneration) {
          try {
            next.destroy();
          } catch {
            /* ignore */
          }
          return;
        }
        try {
          this.detachHlsLiveSync?.();
        } catch {
          /* ignore */
        }
        this.hls = next;
        const swappedUrl = resolveTvStreamUrl(channel);
        const skipLiveEdge =
          isArteReplayVod(swappedUrl) || shouldSkipTvLiveEdgeWatchdog(swappedUrl, channel);
        this.detachHlsLiveSync = skipLiveEdge
          ? null
          : attachTvHlsLiveSyncWatchdog(next, media, channel.name);
        this.bindWatcherHlsHandlers(next, channel, proxyUrl, playGen, tryPlay);
      }
    });
  }

  private showTokenRenewedToast(): void {
    this.tokenRenewedToast = true;
    if (this.tokenRenewedToastTimer != null) {
      clearTimeout(this.tokenRenewedToastTimer);
    }
    this.tokenRenewedToastTimer = setTimeout(() => {
      this.tokenRenewedToast = false;
      this.tokenRenewedToastTimer = null;
      this.cdr.markForCheck();
    }, 1000);
    this.cdr.markForCheck();
  }

  private async reportPlayStreamError(
    proxyUrl: string,
    playGen: number,
    hlsData?: Parameters<typeof resolveTvStreamErrorMessage>[1]
  ): Promise<void> {
    if (playGen !== this.playGeneration) {
      return;
    }
    this.isBuffering = false;
    this.cdr.markForCheck();
    const message = await resolveTvStreamErrorMessage(proxyUrl, hlsData);
    if (playGen !== this.playGeneration) {
      return;
    }
    tvPlayLog('lecture arrêtée avec erreur', {
      channel: this.selectedChannel?.name ?? null,
      channelId: this.selectedChannel?.id ?? null,
      what: 'soft-recover épuisé — bandeau d’erreur affiché',
      message,
      hlsType: hlsData?.type ?? null,
      hlsDetails: hlsData?.details ?? null
    });
    this.playError = message;
    this.showChrome(true);
    this.cdr.markForCheck();
  }

  /** Keep component mute/volume flags in sync with the real media element. */
  onVideoVolumeChange(): void {
    if (!this.applyingAudio && this.autoplayMuted) {
      const video = this.videoEl?.nativeElement;
      if (video?.muted) {
        this.autoplayMuted = false;
        this.clearSoundLiftTimer();
      }
    }
    this.syncMuteFromVideo();
    this.cdr.markForCheck();
  }

  private syncMuteFromVideo(): void {
    const video = this.videoEl?.nativeElement;
    if (!video) {
      return;
    }
    this.isMuted = !!video.muted || video.volume === 0;
    if (!video.muted && video.volume > 0) {
      this.volumePercent = Math.round(video.volume * 100);
    }
  }

  private applyAudioToVideo(
    video: HTMLVideoElement,
    opts: { muted: boolean; ensureVolume: boolean }
  ): void {
    if (opts.ensureVolume && this.volumePercent <= 0) {
      this.volumePercent = 100;
    }
    this.applyingAudio = true;
    video.volume = Math.min(1, Math.max(0, this.volumePercent / 100));
    video.muted = opts.muted;
    this.isMuted = opts.muted || this.volumePercent <= 0;
    this.applyingAudio = false;
  }

  toggleMute(): void {
    const video = this.videoEl?.nativeElement;
    if (!video) {
      return;
    }
    if (video.muted || this.isMuted || this.volumePercent <= 0) {
      this.ensureSound();
      return;
    }
    this.autoplayMuted = false;
    this.clearSoundLiftTimer();
    this.applyAudioToVideo(video, { muted: true, ensureVolume: false });
    this.showChrome(true);
    this.cdr.markForCheck();
  }

  /**
   * After F5 the picture may have to start muted. Keep asking for sound without a click.
   * If the browser pauses the video when it is unmuted, put the picture back and try again.
   */
  private liftMuteIfAllowed(video: HTMLVideoElement, playGen: number): void {
    if (playGen !== this.playGeneration || !this.autoplayMuted) {
      this.syncMuteFromVideo();
      return;
    }
    this.tryLiftMute(video, playGen, 0);
  }

  private tryLiftMute(video: HTMLVideoElement, playGen: number, attempt: number): void {
    if (!this.pageAlive || playGen !== this.playGeneration || !this.autoplayMuted) {
      return;
    }
    if (!video.muted && video.volume > 0 && !video.paused) {
      this.autoplayMuted = false;
      this.clearSoundLiftTimer();
      this.syncMuteFromVideo();
      this.cdr.markForCheck();
      return;
    }
    this.applyAudioToVideo(video, { muted: false, ensureVolume: true });
    const audible = video.play();
    const retryMuted = () => {
      if (!this.pageAlive || playGen !== this.playGeneration || !this.autoplayMuted) {
        return;
      }
      this.applyAudioToVideo(video, { muted: true, ensureVolume: true });
      void video.play().catch(() => undefined);
      this.clearSoundLiftTimer();
      const delay = Math.min(1500, 300 + attempt * 100);
      this.soundLiftTimer = setTimeout(() => this.tryLiftMute(video, playGen, attempt + 1), delay);
      this.cdr.markForCheck();
    };
    if (!audible || typeof audible.then !== 'function') {
      this.syncMuteFromVideo();
      return;
    }
    audible.then(() => {
      if (playGen !== this.playGeneration) {
        return;
      }
      requestAnimationFrame(() => {
        if (playGen !== this.playGeneration || !this.autoplayMuted) {
          return;
        }
        if (video.paused || video.muted) {
          retryMuted();
          return;
        }
        this.autoplayMuted = false;
        this.clearSoundLiftTimer();
        this.syncMuteFromVideo();
        this.cdr.markForCheck();
      });
    }).catch((err: unknown) => {
      if (playGen !== this.playGeneration) {
        return;
      }
      const name = err && typeof err === 'object' && 'name' in err ? String((err as { name: string }).name) : '';
      if (name === 'AbortError') {
        return;
      }
      retryMuted();
    });
  }

  private clearSoundLiftTimer(): void {
    if (this.soundLiftTimer !== undefined) {
      clearTimeout(this.soundLiftTimer);
      this.soundLiftTimer = undefined;
    }
  }

  /** First click after a reload is a user gesture: start / unmute without a banner. */
  private readonly unlockSoundFromGesture = (): void => {
    const video = this.videoEl?.nativeElement;
    if (!this.pageAlive || !video || this.isFloatingOpen) {
      return;
    }
    if (!video.paused && !video.muted && video.volume > 0 && !this.isMuted && this.volumePercent > 0) {
      document.removeEventListener('pointerdown', this.unlockSoundFromGesture, true);
      return;
    }
    this.autoplayMuted = false;
    this.clearSoundLiftTimer();
    this.applyAudioToVideo(video, { muted: false, ensureVolume: true });
    const pending = video.play();
    if (pending && typeof pending.then === 'function') {
      pending.then(() => {
        this.syncMuteFromVideo();
        document.removeEventListener('pointerdown', this.unlockSoundFromGesture, true);
        this.cdr.markForCheck();
      }).catch(() => undefined);
    }
  };

  /**
   * Force audible playback after a user gesture (required by browser autoplay rules
   * once HLS has loaded asynchronously).
   */
  ensureSound(event?: Event): void {
    event?.stopPropagation();
    const video = this.videoEl?.nativeElement;
    if (!video || !this.selectedChannel || this.isFloatingOpen) {
      return;
    }
    this.autoplayMuted = false;
    this.clearSoundLiftTimer();
    this.onEqVideoPlaying();
    // Already audible — do nothing (avoids fighting the mute button).
    if (!video.muted && video.volume > 0 && !this.isMuted && this.volumePercent > 0) {
      return;
    }
    this.volumePercent = this.volumePercent > 0 ? this.volumePercent : 100;
    this.applyAudioToVideo(video, { muted: false, ensureVolume: true });
    const p = video.play();
    if (p && typeof p.then === 'function') {
      p.catch(() => { /* ignore */ });
    }
    this.scheduleChromeHide();
    this.cdr.markForCheck();
  }

  setVolumePercent(value: number | string): void {
    const video = this.videoEl?.nativeElement;
    if (!video) {
      return;
    }
    const pct = Math.min(100, Math.max(0, Math.round(Number(value) || 0)));
    this.volumePercent = pct;
    video.volume = pct / 100;
    if (pct > 0) {
      video.muted = false;
      this.isMuted = false;
    } else {
      video.muted = true;
      this.isMuted = true;
    }
    this.scheduleChromeHide();
    this.cdr.markForCheck();
  }

  private destroyPlayer(): void {
    this.playGeneration++;
    this.clearPlayDeferTimer();
    this.franceTvKeeper?.stop();
    this.franceTvKeeper = null;
    if (this.tokenRenewedToastTimer != null) {
      clearTimeout(this.tokenRenewedToastTimer);
      this.tokenRenewedToastTimer = null;
    }
    this.tokenRenewedToast = false;
    if (this.detachUnderrunSpinner) {
      try {
        this.detachUnderrunSpinner();
      } catch {
        /* ignore */
      }
      this.detachUnderrunSpinner = null;
    }
    if (this.detachSlowMirrorPace) {
      try {
        this.detachSlowMirrorPace();
      } catch {
        /* ignore */
      }
      this.detachSlowMirrorPace = null;
    }
    if (this.detachHlsLiveSync) {
      this.detachHlsLiveSync();
      this.detachHlsLiveSync = null;
    }
    if (this.hls) {
      try {
        this.hls.destroy();
      } catch {
        /* ignore */
      }
      this.hls = null;
    }
    const video = this.videoEl?.nativeElement;
    // Do not touch the OS PiP carrier — it lives outside this view.
    if (video && document.pictureInPictureElement !== video) {
      resetTvMediaElement(video);
    }
  }
}
