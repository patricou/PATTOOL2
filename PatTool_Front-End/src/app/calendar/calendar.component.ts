import {
    AfterViewInit,
    ChangeDetectionStrategy,
    ChangeDetectorRef,
    Component,
    HostListener,
    OnDestroy,
    OnInit,
    TemplateRef,
    ViewChild,
    inject
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router, RouterModule, ActivatedRoute } from '@angular/router';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { NgbActiveModal, NgbModal, NgbModalModule } from '@ng-bootstrap/ng-bootstrap';
import { TodoListDetailOverlayService } from '../todolists/todo-list-detail-overlay.service';
import { NoteDetailOverlayService } from '../notes/note-detail-overlay.service';
import { FullCalendarComponent, FullCalendarModule } from '@fullcalendar/angular';
import {
    CalendarOptions,
    DateSelectArg,
    DayCellContentArg,
    EventClickArg,
    EventContentArg,
    EventInput,
    EventMountArg,
    LocaleInput
} from '@fullcalendar/core';
import dayGridPlugin from '@fullcalendar/daygrid';
import timeGridPlugin from '@fullcalendar/timegrid';
import listPlugin from '@fullcalendar/list';
import interactionPlugin from '@fullcalendar/interaction';
import arLocale from '@fullcalendar/core/locales/ar';
import deLocale from '@fullcalendar/core/locales/de';
import elLocale from '@fullcalendar/core/locales/el';
import enGbLocale from '@fullcalendar/core/locales/en-gb';
import esLocale from '@fullcalendar/core/locales/es';
import frLocale from '@fullcalendar/core/locales/fr';
import heLocale from '@fullcalendar/core/locales/he';
import hiLocale from '@fullcalendar/core/locales/hi';
import itLocale from '@fullcalendar/core/locales/it';
import jaLocale from '@fullcalendar/core/locales/ja';
import ruLocale from '@fullcalendar/core/locales/ru';
import zhCnLocale from '@fullcalendar/core/locales/zh-cn';
import { catchError, finalize, map, switchMap, take } from 'rxjs/operators';
import { forkJoin, Observable, of, Subscription } from 'rxjs';
import { KeycloakService } from '../keycloak/keycloak.service';
import { FileService } from '../services/file.service';
import { FriendsService } from '../services/friends.service';
import { MembersService } from '../services/members.service';
import { EvenementsService } from '../services/evenements.service';
import { Evenement } from '../model/evenement';
import { FriendGroup } from '../model/friend';
import { Member } from '../model/member';
import {
    CalendarEntry,
    CalendarAppointmentPayload,
    CalendarService,
    CalendarVisibilityRecipient
} from './calendar.service';
import { CALENDAR_HELP_TEXT_EN, CALENDAR_HELP_TEXT_FR } from './calendar-help-text';
import { NagerPublicHoliday, PublicHolidayService } from './public-holiday.service';
import { OpenAgendaEvent, OpenAgendaService } from './open-agenda.service';
import { SaintCalendarId, SaintDayOption, SaintOfDayService, SAINT_CALENDAR_STORAGE } from './saint-of-day.service';
import { TodoList, TodoListService } from '../todolists/todolist.service';
import { buildPhotosShareLink } from '../shared/share-deep-link.util';
import { ApiService } from '../services/api.service';
import { PositionService } from '../services/position.service';
import { MEDIA_SKIN_IDS, MediaSkinId, readMediaSkin, writeMediaSkin, mediaSkinAfterAccountLoad } from '../services/media-skin';
import {
    ORGANISATION_ILLUSION_SKINS,
    ORGANISATION_SCENE_SKINS,
    ORGANISATION_SKIN_HOST,
    paintOrganisationModal
} from '../shared/organisation-skin-host';
import { clipNowTickerText, NowTickerComponent, NowTickerItem } from '../shared/now-ticker.component';

const HOLIDAY_COUNTRY_STORAGE = 'pat-tool-calendar-holiday-country';
const HOLIDAY_NAMES_MODE_STORAGE = 'pat-tool-calendar-holiday-names-mode';
const OPENAGENDA_CITY_STORAGE = 'pat-tool-calendar-openagenda-city';
const OPENAGENDA_CITY_MANUAL_STORAGE = 'pat-tool-calendar-openagenda-city-manual';
const OPENAGENDA_ENABLED_STORAGE = 'pat-tool-calendar-openagenda-enabled';
const OPENAGENDA_CITY_FALLBACK = 'Paris';
/** Parallel thumbnail downloads (preview size) — faster than sequential stagger. */
const CAL_THUMB_MAX_CONCURRENT = 12;
const CAL_THUMB_PREVIEW_MAX_EDGE = 96;

type AppointmentVisibilityPreset = 'private' | 'public' | 'friends' | 'friendGroups';

/** Entrée du bandeau « aujourd’hui » (clic → même modale détail que le calendrier). */
interface TodayBannerEntry {
    id: string;
    kind: MobileCalendarEntryDetail['kind'];
    title: string;
    start: string;
    end: string;
    allDay: boolean;
    notes?: string | null;
    ownerMemberId?: string | null;
    todoListId?: string | null;
    noteId?: string | null;
    openAgendaUrl?: string | null;
    tooltip: string;
}

/** Résumé affiché dans la modale « détail » (clic sur une entrée). */
interface MobileCalendarEntryDetail {
    kind: 'ACTIVITY' | 'APPOINTMENT' | 'PUBLIC_HOLIDAY' | 'OPENAGENDA';
    kindI18nKey: string;
    eventId: string;
    headline: string;
    detailText: string;
    /** RDV : seul le propriétaire peut envoyer le mail de rappel. */
    appointmentCanSendReminder?: boolean;
    /** Activité : utilisateur connecté avec une adresse e-mail (envoi des détails à soi-même). */
    activityCanSendDetailsMail?: boolean;
    /** When a to-do list is linked to this calendar row (appointment or activity). */
    todoListId?: string | null;
    /** When a note is linked to this calendar row. */
    noteId?: string | null;
    openAgendaUrl?: string | null;
}

@Component({
    selector: 'app-calendar',
    standalone: true,
    imports: [CommonModule, FormsModule, RouterModule, TranslateModule, NgbModalModule, FullCalendarModule, NowTickerComponent],
    templateUrl: './calendar.component.html',
    styleUrls: ['./calendar.component.css'],
    changeDetection: ChangeDetectionStrategy.OnPush,
    providers: [EvenementsService],
    host: { ...ORGANISATION_SKIN_HOST, class: 'pat-skin-host pat-family-organisation' }
})
export class CalendarComponent implements OnInit, OnDestroy, AfterViewInit {

    radioSkin: MediaSkinId = readMediaSkin() ?? 'classic';
    skinMenuOpen = false;
    readonly illusionSkins = ORGANISATION_ILLUSION_SKINS;
    readonly sceneSkins = ORGANISATION_SCENE_SKINS;
    readonly standardSkins = ['standard', 'standard2'] as const;
    private skinChosen = false;
    private skinLoadSub?: Subscription;

    @ViewChild('appointmentModal') appointmentModal!: TemplateRef<unknown>;
    @ViewChild('calendarHelpModal') calendarHelpModal!: TemplateRef<unknown>;
    @ViewChild('mobileEntryDetailModal') mobileEntryDetailModal!: TemplateRef<unknown>;
    @ViewChild('fc') fullCalendar!: FullCalendarComponent;

    /** Texte d’aide FR / EN (un seul affiché selon la langue UI). */
    readonly calendarHelpFr = CALENDAR_HELP_TEXT_FR;
    readonly calendarHelpEn = CALENDAR_HELP_TEXT_EN;

    /** Titre modale Aide : « Aide » si UI française, sinon « Help ». */
    get calendarHelpModalTitle(): string {
        return this.isCalendarHelpFrench() ? 'Aide' : 'Help';
    }

    /** Corps modale : français si langue UI = français, sinon anglais. */
    get calendarHelpModalBody(): string {
        return this.isCalendarHelpFrench() ? this.calendarHelpFr : this.calendarHelpEn;
    }

    private isCalendarHelpFrench(): boolean {
        const raw = (this.translate.currentLang || '').trim().toLowerCase().replace(/_/g, '-');
        const primary = raw.split('-')[0] || '';
        return primary === 'fr';
    }

    private calendarService = inject(CalendarService);
    private publicHolidayService = inject(PublicHolidayService);
    private openAgendaService = inject(OpenAgendaService);
    private friendsService = inject(FriendsService);
    private membersService = inject(MembersService);
    private keycloak = inject(KeycloakService);
    private translate = inject(TranslateService);
    private modal = inject(NgbModal);
    private router = inject(Router);
    private route = inject(ActivatedRoute);
    private fileService = inject(FileService);
    private cdr = inject(ChangeDetectorRef);
    private evenementsService = inject(EvenementsService);
    private todoListService = inject(TodoListService);
    private todoListOverlay = inject(TodoListDetailOverlayService);
    private noteOverlay = inject(NoteDetailOverlayService);
    private saintOfDayService = inject(SaintOfDayService);
    private api = inject(ApiService);
    private positionService = inject(PositionService);

    private thumbnailBlobUrls = new Map<string, string>();
    private thumbnailLoadsInFlight = new Set<string>();
    private thumbnailLoadQueue: string[] = [];
    private thumbnailLoadsActive = 0;
    /** File IDs still needed for the last merged calendar range (avoids revoking blobs during a refetch / render). */
    private thumbnailNeededIds = new Set<string>();
    /** fileId → calendar event ids (O(1) thumb apply instead of scanning all events). */
    private thumbFileIdToEventIds = new Map<string, string[]>();
    private langChangeSub?: Subscription;
    private focusDateQuerySub?: Subscription;
    private openedAppointmentQueryId = '';
    /** Date from {@code ?date=YYYY-MM-DD} applied as FullCalendar {@code initialDate} / {@code gotoDate}. */
    private focusDateFromQuery: Date | null = null;
    private layoutResizeTimer?: ReturnType<typeof setTimeout>;

    /** Évite double ouverture si {@code select} et {@code dateClick} se déclenchent de près (mobile). */
    private lastNewAppointmentModalOpenedAt = 0;

    /** Spinner jusqu’à ce que FullCalendar ait peint les entrées agenda (pas seulement la réponse HTTP). */
    calendarGridLoading = true;
    private pendingEntriesPaintToken = 0;
    private entriesReadyPaintToken = 0;
    /** Nombre d’activités + RDV attendus pour le fetch en cours (-1 = inconnu). */
    private pendingExpectedAgendaCount = -1;
    private gridLoadingOffTimer?: ReturnType<typeof setTimeout>;
    /** Libellés pour le rendu DOM natif des pastilles (évite le template Angular par événement). */
    calMongoEntryHint = '';
    calTodoListBtnHint = '';
    calNotesBtnHint = '';

    calendarOptions!: CalendarOptions;
    errorMessage = '';
    reminderMailSuccessMessage = '';
    reminderMailErrorMessage = '';
    reminderMailLoading = false;
    visibilityRecipientsShown = false;
    visibilityRecipientsLoading = false;
    visibilityRecipientsList: CalendarVisibilityRecipient[] = [];
    /** Activité (événement) : panneau « qui a accès » (API even/.../access-users). */
    eventAccessUsersShown = false;
    eventAccessUsersLoading = false;
    eventAccessUsersList: Member[] = [];
    eventAccessUsersErrorMessage = '';
    editingId: string | null = null;
    formTitle = '';
    formNotes = '';
    formStart = '';
    formEnd = '';
    formVisibilityPreset: AppointmentVisibilityPreset = 'private';
    /** Ids de groupes lorsque {@code formVisibilityPreset} vaut {@code friendGroups}. */
    formVisibilityGroupIds: string[] = [];
    friendGroups: FriendGroup[] = [];
    /** Copie triée pour le template (évite un tri à chaque cycle de détection). */
    friendGroupsSorted: FriendGroup[] = [];
    currentMemberId = '';
    appointmentCanEdit = true;

    /** Owner’s lists for linking a personal appointment to a to-do list. */
    appointmentOwnedTodoLists: TodoList[] = [];
    appointmentTodoListsLoading = false;
    /** Selected list id, or empty string for none. */
    appointmentLinkedTodoListId = '';
    appointmentLinkedTodoListIdInitial = '';
    /** Linked note id on the appointment being edited (read-only open shortcut). */
    appointmentLinkedNoteId = '';

    /** Accessible activities for linking a personal appointment to an event. */
    appointmentLinkableEvents: Evenement[] = [];
    appointmentEventsLoading = false;
    /** Selected activity id, or empty string for none. */
    appointmentLinkedEvenementId = '';
    private appointmentEventsStreamSub?: Subscription;

    /** Pays pour les jours fériés (API Nager.Date), défaut France. */
    holidayCountryCode = 'FR';
    holidayCountries: { key: string; name: string }[] = [];

    /** Si true, le pays vient du localStorage (choix utilisateur) — on n’écrase pas avec la géoloc IP. */
    private holidayCountryLockedFromStorage = false;

    /**
     * Libellés des jours fériés Nager : true = {@code localName} (langue du pays), false = langue du programme (traduction UI).
     * Par défaut : langue du programme ; le localStorage {@code pat-tool-calendar-holiday-names-mode} peut forcer {@code country}.
     */
    holidayNamesUseCountryLanguage = false;

    /** Recherche de saint → navigation directe vers le jour correspondant. */
    saintSearchQuery = '';
    saintSearchOpen = false;
    filteredSaintOptions: SaintDayOption[] = [];
    saintSearchActiveIndex: number | null = null;
    private saintSearchCloseTimer?: ReturnType<typeof setTimeout>;

    /** Calendrier des saints : liturgique romain ou traditionnel français. */
    saintCalendarId: SaintCalendarId = 'traditional';
    openAgendaEnabled = false;
    openAgendaCity = '';
    /** Ville saisie à la main : on ne la remplace plus par la position. */
    private openAgendaCityManual = false;
    private openAgendaCitySub?: Subscription;

    /** Largeur ≤768px : pastille titre sur 2 lignes max à partir du libellé complet. */
    calendarMobileUi = false;

    /** Bandeau défilant : événements du jour local. */
    todayTickerItems: NowTickerItem[] = [];
    todayBannerIdle = '';
    private todayBannerById = new Map<string, TodayBannerEntry>();
    private todayBannerGen = 0;
    private todayBannerSub?: Subscription;
    private todayBannerMidnightTimer?: ReturnType<typeof setTimeout>;

    /** Modale mobile : entrée sélectionnée (clic sur une pastille). */
    mobileEntryDetail: MobileCalendarEntryDetail | null = null;

    /** Conserve l’événement FullCalendar pour « Modifier le RDV » après fermeture de la modale détail. */
    private mobileEntryClickArg: EventClickArg | null = null;

    ngOnInit(): void {
        this.restoreSkin();
        window.addEventListener('patradiolook', this.onSharedSkin);
        try {
            const mode = localStorage.getItem(HOLIDAY_NAMES_MODE_STORAGE)?.trim().toLowerCase();
            if (mode === 'country') {
                this.holidayNamesUseCountryLanguage = true;
            } else if (mode === 'app') {
                this.holidayNamesUseCountryLanguage = false;
            }
        } catch {
            /* ignore */
        }
        try {
            const stored = localStorage.getItem(HOLIDAY_COUNTRY_STORAGE)?.trim();
            if (stored) {
                const up = stored.toUpperCase();
                if (/^[A-Z]{2}$/.test(up)) {
                    this.holidayCountryCode = up;
                    this.holidayCountryLockedFromStorage = true;
                }
            }
        } catch {
            /* ignore */
        }
        this.saintCalendarId = this.saintOfDayService.readStoredCalendarId();
        try {
            const storedCity = localStorage.getItem(OPENAGENDA_CITY_STORAGE)?.trim();
            const storedManual = localStorage.getItem(OPENAGENDA_CITY_MANUAL_STORAGE);
            if (storedManual === '1' && storedCity) {
                this.openAgendaCity = storedCity;
                this.openAgendaCityManual = true;
            } else if (storedCity && storedCity.toLowerCase() !== OPENAGENDA_CITY_FALLBACK.toLowerCase()) {
                this.openAgendaCity = storedCity;
            }
            const storedEnabled = localStorage.getItem(OPENAGENDA_ENABLED_STORAGE);
            if (storedEnabled === '1') {
                this.openAgendaEnabled = true;
            } else if (storedEnabled === '0') {
                this.openAgendaEnabled = false;
            }
        } catch {
            /* ignore */
        }
        if (!this.openAgendaCityManual) {
            this.applyOpenAgendaCityFromUserPosition();
        }
        this.focusDateFromQuery = this.parseFocusDateQueryParam(
            this.route.snapshot.queryParamMap.get('date')
        );
        this.calendarOptions = this.buildCalendarOptions();
        this.calendarMobileUi = this.isCalendarMobileViewport();
        if (this.isAuthenticated()) {
            this.calendarService.prefetchAround(this.focusDateFromQuery ?? new Date());
        }
        this.refreshCalendarEventUiStrings();
        this.loadFriendGroupsForCalendar();
        this.reloadSaintCalendarData();
        this.loadTodayBanner();
        this.scheduleTodayBannerMidnightRefresh();
        this.focusDateQuerySub = this.route.queryParamMap.subscribe((params) => {
            const next = this.parseFocusDateQueryParam(params.get('date'));
            this.focusDateFromQuery = next;
            if (next) {
                this.gotoFocusDate(next);
            }
            const appointmentId = (params.get('appointmentId') || '').trim();
            if (appointmentId && appointmentId !== this.openedAppointmentQueryId && this.isAuthenticated()) {
                this.openedAppointmentQueryId = appointmentId;
                this.openAppointmentFromQuery(appointmentId);
            }
        });
        this.langChangeSub = this.translate.onLangChange.subscribe(() => {
            this.refreshCalendarEventUiStrings();
            this.saintSearchQuery = '';
            this.saintSearchOpen = false;
            this.saintSearchActiveIndex = null;
            this.reloadSaintCalendarData(() => {
                const api = this.fullCalendar?.getApi();
                if (api) {
                    api.setOption('locale', this.pickLocale());
                    api.refetchEvents();
                }
            });
            this.loadTodayBanner();
        });
        this.publicHolidayService.getAvailableCountries().subscribe(list => {
            const valid = [...list].filter(c => c.key && /^[A-Za-z]{2}$/.test(c.key));
            if (valid.length > 0) {
                this.holidayCountries = valid.sort((a, b) =>
                    a.name.localeCompare(b.name, 'fr', { sensitivity: 'base' })
                );
            } else {
                this.holidayCountries = [
                    { key: 'FR', name: 'France' },
                    { key: 'DE', name: 'Germany' },
                    { key: 'ES', name: 'Spain' },
                    { key: 'IT', name: 'Italy' },
                    { key: 'BE', name: 'Belgium' },
                    { key: 'CH', name: 'Switzerland' },
                    { key: 'GB', name: 'United Kingdom' },
                    { key: 'US', name: 'United States' }
                ];
            }
            const inList = (cc: string) => this.holidayCountries.some(c => c.key === cc);
            const countryAtStart = this.holidayCountryCode;
            const finish = () => {
                if (!inList(this.holidayCountryCode)) {
                    this.holidayCountryCode = 'FR';
                }
                this.cdr.markForCheck();
                if (this.holidayCountryCode !== countryAtStart) {
                    queueMicrotask(() => {
                        this.refetchPublicHolidaysOnly();
                        this.loadTodayBanner();
                    });
                }
            };

            if (this.holidayCountryLockedFromStorage) {
                finish();
                return;
            }

            this.publicHolidayService.getClientCountryCode().subscribe(apiCc => {
                let pick = 'FR';
                if (apiCc && inList(apiCc)) {
                    pick = apiCc;
                } else {
                    const nav = this.guessCountryFromNavigatorLocale();
                    if (nav && inList(nav)) {
                        pick = nav;
                    }
                }
                this.holidayCountryCode = pick;
                finish();
            });
        });
    }

    /** Ex. {@code fr-CH} → CH ; sans région → null. */
    private guessCountryFromNavigatorLocale(): string | null {
        try {
            const lang = (typeof navigator !== 'undefined' ? navigator.language : '')?.trim() || '';
            const m = lang.match(/[-_]([A-Za-z]{2})$/);
            if (!m) {
                return null;
            }
            return m[1].toUpperCase();
        } catch {
            return null;
        }
    }

    onHolidayCountryChange(): void {
        const raw = (this.holidayCountryCode || 'FR').trim().toUpperCase();
        this.holidayCountryCode = /^[A-Z]{2}$/.test(raw) ? raw : 'FR';
        try {
            localStorage.setItem(HOLIDAY_COUNTRY_STORAGE, this.holidayCountryCode);
        } catch {
            /* ignore */
        }
        this.refetchPublicHolidaysOnly();
        this.loadTodayBanner();
    }

    onHolidayNamesModeChange(): void {
        try {
            localStorage.setItem(
                HOLIDAY_NAMES_MODE_STORAGE,
                this.holidayNamesUseCountryLanguage ? 'country' : 'app'
            );
        } catch {
            /* ignore */
        }
        this.refetchPublicHolidaysOnly();
        this.loadTodayBanner();
        this.cdr.markForCheck();
    }

    openCalendarHelp(): void {
        this.modal.open(this.calendarHelpModal, {
            size: 'lg',
            scrollable: true,
            centered: true,
            container: 'body',
            windowClass: 'calendar-help-modal pat-cal-agenda-modal-buttons'
        });
        paintOrganisationModal('.calendar-help-modal');
    }

    /**
     * Heure affichée dans la cellule : {@code timeText} FullCalendar si présent, sinon valeur précalculée
     * (évite allocations et formatage à chaque cycle de détection).
     */
    patCalCellTimeLabel(arg: { timeText?: string; event?: { extendedProps?: Record<string, unknown> } }): string {
        const tt = arg?.timeText?.trim();
        if (tt) {
            return tt;
        }
        const v = arg?.event?.extendedProps?.['cellTimeLabel'];
        return typeof v === 'string' ? v : '';
    }

    /** Titre d’infobulle (champs déjà calculés sur l’événement). */
    patCalTooltip(arg: { event?: { title?: string; extendedProps?: Record<string, unknown> } }): string | null {
        const ev = arg?.event;
        if (!ev) {
            return null;
        }
        const raw = ev.extendedProps?.['eventTooltip'];
        if (typeof raw === 'string' && raw.trim().length > 0) {
            return raw.trim();
        }
        const title = (ev.title || '').trim();
        return title.length > 0 ? title : null;
    }

    ngAfterViewInit(): void {
        queueMicrotask(() => {
            this.applyCalendarLayoutForViewport();
            if (this.focusDateFromQuery) {
                this.gotoFocusDate(this.focusDateFromQuery);
            }
        });
    }

    /** Parses {@code YYYY-MM-DD} as a local calendar day (invalid -> null). */
    private parseFocusDateQueryParam(raw: string | null | undefined): Date | null {
        const s = (raw || '').trim();
        const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
        if (!m) {
            return null;
        }
        const y = Number(m[1]);
        const mo = Number(m[2]);
        const d = Number(m[3]);
        if (!Number.isFinite(y) || !Number.isFinite(mo) || !Number.isFinite(d)) {
            return null;
        }
        const date = new Date(y, mo - 1, d);
        if (date.getFullYear() !== y || date.getMonth() !== mo - 1 || date.getDate() !== d) {
            return null;
        }
        return date;
    }

    private gotoFocusDate(date: Date): void {
        const api = this.fullCalendar?.getApi();
        if (!api) {
            return;
        }
        api.gotoDate(date);
        this.cdr.markForCheck();
    }


    @HostListener('window:resize')
    onCalendarWindowResize(): void {
        if (this.layoutResizeTimer !== undefined) {
            clearTimeout(this.layoutResizeTimer);
        }
        this.layoutResizeTimer = setTimeout(() => {
            this.layoutResizeTimer = undefined;
            this.applyCalendarLayoutForViewport();
        }, 150);
    }

    @HostListener('document:keydown.escape')
    onSkinEscape(): void {
        if (this.skinMenuOpen) {
            this.skinMenuOpen = false;
            this.cdr.markForCheck();
        }
    }

    @HostListener('document:click', ['$event'])
    onSaintSearchDocumentClick(event: MouseEvent): void {
        const target = event.target;
        if (this.skinMenuOpen && !(target instanceof Element && target.closest('.radio-skin-picker'))) {
            this.skinMenuOpen = false;
            this.cdr.markForCheck();
        }
        if (!(target instanceof Element) || target.closest('.pat-cal-saint-search')) {
            return;
        }
        if (this.saintSearchOpen) {
            this.saintSearchOpen = false;
            this.saintSearchActiveIndex = null;
            this.cdr.markForCheck();
        }
    }

    refreshSaintSearchOptions(): void {
        this.filteredSaintOptions = this.saintOfDayService.filterOptions(this.saintSearchQuery);
    }

    onSaintCalendarChange(): void {
        try {
            localStorage.setItem(SAINT_CALENDAR_STORAGE, this.saintCalendarId);
        } catch {
            /* ignore */
        }
        this.saintSearchQuery = '';
        this.saintSearchOpen = false;
        this.saintSearchActiveIndex = null;
        this.reloadSaintCalendarData();
    }

    private reloadSaintCalendarData(afterRender?: () => void): void {
        this.saintOfDayService.load(this.saintCalendarId).subscribe(() => {
            this.refreshSaintSearchOptions();
            this.fullCalendar?.getApi()?.render();
            afterRender?.();
            this.loadTodayBanner();
            this.cdr.markForCheck();
        });
    }

    onSaintSearchQueryChange(): void {
        this.saintSearchOpen = true;
        this.saintSearchActiveIndex = null;
        this.refreshSaintSearchOptions();
    }

    onSaintSearchFocus(): void {
        if (this.saintSearchCloseTimer !== undefined) {
            clearTimeout(this.saintSearchCloseTimer);
            this.saintSearchCloseTimer = undefined;
        }
        this.saintSearchOpen = true;
        this.refreshSaintSearchOptions();
    }

    onSaintSearchBlur(): void {
        this.saintSearchCloseTimer = setTimeout(() => {
            this.saintSearchOpen = false;
            this.saintSearchActiveIndex = null;
            this.cdr.markForCheck();
        }, 160);
    }

    goToSaintDay(opt: SaintDayOption): void {
        const api = this.fullCalendar?.getApi();
        if (!api) {
            return;
        }
        const year = api.getDate().getFullYear();
        const date = this.saintOfDayService.dateFromOption(opt, year);
        api.gotoDate(date);
        if (api.view.type !== 'dayGridMonth') {
            api.changeView('dayGridMonth');
        }
        this.saintSearchQuery = opt.name;
        this.saintSearchOpen = false;
        this.saintSearchActiveIndex = null;
        this.cdr.markForCheck();
    }

    onSaintSearchKeydown(event: KeyboardEvent): void {
        if (!this.saintSearchOpen) {
            return;
        }
        const count = this.filteredSaintOptions.length;
        if (event.key === 'ArrowDown') {
            event.preventDefault();
            if (!count) {
                return;
            }
            this.saintSearchActiveIndex = this.saintSearchActiveIndex === null
                ? 0
                : Math.min(this.saintSearchActiveIndex + 1, count - 1);
            this.cdr.markForCheck();
            return;
        }
        if (event.key === 'ArrowUp') {
            event.preventDefault();
            if (!count) {
                return;
            }
            this.saintSearchActiveIndex = this.saintSearchActiveIndex === null
                ? count - 1
                : Math.max(this.saintSearchActiveIndex - 1, 0);
            this.cdr.markForCheck();
            return;
        }
        if (event.key === 'Enter') {
            const pick = this.saintSearchActiveIndex !== null
                ? this.filteredSaintOptions[this.saintSearchActiveIndex]
                : (count === 1 ? this.filteredSaintOptions[0] : undefined);
            if (pick) {
                event.preventDefault();
                this.goToSaintDay(pick);
            }
            return;
        }
        if (event.key === 'Escape') {
            this.saintSearchOpen = false;
            this.saintSearchActiveIndex = null;
            this.cdr.markForCheck();
        }
    }

    /** Largeur ≤ 768px : même logique que les media queries du template agenda. */
    private isCalendarMobileViewport(): boolean {
        if (typeof window === 'undefined') {
            return false;
        }
        return window.innerWidth <= 768;
    }

    /**
     * Vue mois mobile : {@code dayMaxEvents: false} évite les pastilles « point » (souvent limitées à l’heure).
     * Desktop : comportement compact d’origine.
     */
    private applyCalendarLayoutForViewport(): void {
        this.calendarMobileUi = this.isCalendarMobileViewport();
        const api = this.fullCalendar?.getApi();
        if (api) {
            api.setOption('dayMaxEvents', this.calendarMobileUi ? false : true);
        }
        this.cdr.markForCheck();
    }

    ngOnDestroy(): void {
        if (this.layoutResizeTimer !== undefined) {
            clearTimeout(this.layoutResizeTimer);
            this.layoutResizeTimer = undefined;
        }
        if (this.gridLoadingOffTimer !== undefined) {
            clearTimeout(this.gridLoadingOffTimer);
            this.gridLoadingOffTimer = undefined;
        }
        if (this.saintSearchCloseTimer !== undefined) {
            clearTimeout(this.saintSearchCloseTimer);
            this.saintSearchCloseTimer = undefined;
        }
        if (this.todayBannerMidnightTimer !== undefined) {
            clearTimeout(this.todayBannerMidnightTimer);
            this.todayBannerMidnightTimer = undefined;
        }
        this.todayBannerSub?.unsubscribe();
        this.todayBannerSub = undefined;
        this.openAgendaCitySub?.unsubscribe();
        this.openAgendaCitySub = undefined;
        this.langChangeSub?.unsubscribe();
        this.langChangeSub = undefined;
        this.focusDateQuerySub?.unsubscribe();
        this.focusDateQuerySub = undefined;
        this.appointmentEventsStreamSub?.unsubscribe();
        this.appointmentEventsStreamSub = undefined;
        window.removeEventListener('patradiolook', this.onSharedSkin);
        this.skinLoadSub?.unsubscribe();
        this.revokeThumbnailBlobs();
    }

    isAuthenticated(): boolean {
        return this.keycloak.getAuth().authenticated;
    }

    /**
     * Opens the linked to-do list in a modal above the calendar (no navigation).
     * @param parentModal When set, closed/dismissed before opening the overlay (avoids stacked modals).
     * @param closeParent {@code close} or {@code dismiss} — matches previous anchor behaviour per modal.
     */
    openTodoListOverlay(
        listId: string | null | undefined,
        parentModal?: NgbActiveModal,
        closeParent: 'close' | 'dismiss' | 'none' = 'none'
    ): void {
        const id = (listId || '').trim();
        if (!id) {
            return;
        }
        const open = (): void => {
            this.todoListOverlay.open(id);
        };
        if (parentModal && closeParent === 'close') {
            parentModal.close();
            setTimeout(open, 0);
            return;
        }
        if (parentModal && closeParent === 'dismiss') {
            parentModal.dismiss();
            setTimeout(open, 0);
            return;
        }
        open();
    }

    /**
     * Opens the linked note in a modal above the calendar (no navigation).
     */
    openLinkedNotes(
        noteId: string | null | undefined,
        entryId?: string | null | undefined,
        kind?: 'ACTIVITY' | 'APPOINTMENT' | string | null | undefined,
        parentModal?: NgbActiveModal,
        closeParent: 'close' | 'dismiss' | 'none' = 'none'
    ): void {
        const nid = (noteId || '').trim();
        if (!nid) {
            return;
        }
        const open = (): void => {
            this.noteOverlay.open(nid);
        };
        if (parentModal && closeParent === 'close') {
            parentModal.close();
            setTimeout(open, 0);
            return;
        }
        if (parentModal && closeParent === 'dismiss') {
            parentModal.dismiss();
            setTimeout(open, 0);
            return;
        }
        open();
    }

    private rebuildFriendGroupsSorted(): void {
        this.friendGroupsSorted = [...this.friendGroups].sort((a, b) => {
            const na = (a.name || '').toLowerCase();
            const nb = (b.name || '').toLowerCase();
            return na.localeCompare(nb, 'fr', { sensitivity: 'base' });
        });
    }

    trackByFriendGroupId(_index: number, g: FriendGroup): string {
        return (g.id || '').trim() || String(_index);
    }

    /** Nom d’utilisateur affiché après le libellé dans « qui peut voir ce RDV » (vide si déjà utilisé comme libellé seul). */
    visibilityRecipientUsername(r: CalendarVisibilityRecipient): string {
        const u = (r.userName ?? '').trim();
        if (!u) {
            return '';
        }
        const label = (r.displayName ?? '').trim();
        if (label && u.localeCompare(label, undefined, { sensitivity: 'accent' }) === 0) {
            return '';
        }
        return u;
    }

    /** True si début et fin ne sont pas le même jour (local) — pas d’heure affichée dans ce cas. */
    private eventSpansMultipleLocalDays(
        start: Date | string | null | undefined,
        end: Date | string | null | undefined
    ): boolean {
        if (!start || !end) {
            return false;
        }
        const s = start instanceof Date ? start : new Date(start);
        const e = end instanceof Date ? end : new Date(end);
        if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime())) {
            return false;
        }
        const s0 = new Date(s.getFullYear(), s.getMonth(), s.getDate()).getTime();
        const e0 = new Date(e.getFullYear(), e.getMonth(), e.getDate()).getTime();
        return e0 > s0;
    }

    /** Heure dans la cellule (hors multi-jours), précalculée au chargement des entrées. */
    private computeCellTimeLabelForEntry(startIso: string, endIso: string): string {
        if (this.eventSpansMultipleLocalDays(startIso, endIso)) {
            return '';
        }
        const d = new Date(startIso);
        if (Number.isNaN(d.getTime())) {
            return '';
        }
        const loc = (this.translate.currentLang || 'fr').replace('_', '-');
        try {
            return d.toLocaleTimeString(loc, { hour: '2-digit', minute: '2-digit' });
        } catch {
            return d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
        }
    }

    loadVisibilityRecipients(): void {
        if (this.visibilityRecipientsLoading) {
            return;
        }
        const savedId = (this.editingId || '').trim();
        if (!savedId && !this.appointmentCanEdit) {
            return;
        }
        this.visibilityRecipientsShown = true;
        this.visibilityRecipientsLoading = true;
        this.visibilityRecipientsList = [];
        this.reminderMailErrorMessage = '';
        const vis = this.buildAppointmentVisibilityPayload();
        const previewBody = {
            visibility: vis.visibility,
            friendGroupId: vis.friendGroupId ?? null,
            friendGroupIds: vis.friendGroupIds ?? null
        };
        const req = savedId
            ? this.calendarService.getVisibilityRecipients(savedId)
            : this.calendarService.previewVisibilityRecipients(previewBody);
        req.pipe(
            finalize(() => {
                this.visibilityRecipientsLoading = false;
                this.cdr.markForCheck();
            })
        ).subscribe({
            next: rows => {
                this.visibilityRecipientsList = rows || [];
            },
            error: () => {
                this.visibilityRecipientsList = [];
                this.reminderMailErrorMessage = 'CALENDAR.VISIBILITY_RECIPIENTS_ERROR';
            }
        });
    }

    hideVisibilityRecipientsPanel(): void {
        this.visibilityRecipientsShown = false;
    }

    hideEventAccessUsersPanel(): void {
        this.eventAccessUsersShown = false;
    }

    /** Membres ayant accès à l’activité (modale détail), même API que le mur. */
    loadEventAccessUsersFromEntryDetail(): void {
        const id =
            this.mobileEntryDetail?.kind === 'ACTIVITY' ? (this.mobileEntryDetail.eventId || '').trim() : '';
        if (!id || !this.isAuthenticated() || this.eventAccessUsersLoading) {
            return;
        }
        this.eventAccessUsersShown = true;
        this.eventAccessUsersLoading = true;
        this.eventAccessUsersList = [];
        this.eventAccessUsersErrorMessage = '';
        this.evenementsService
            .getEventAccessUsers(id)
            .pipe(
                take(1),
                finalize(() => {
                    this.eventAccessUsersLoading = false;
                    this.cdr.markForCheck();
                })
            )
            .subscribe({
                next: users => {
                    this.eventAccessUsersList = this.mapAccessUsersApiResponse(users || []);
                },
                error: () => {
                    this.eventAccessUsersList = [];
                    this.eventAccessUsersErrorMessage = 'CALENDAR.VISIBILITY_RECIPIENTS_ERROR';
                }
            });
    }

    eventAccessUserDisplayName(u: Member): string {
        const name = `${u.firstName || ''} ${u.lastName || ''}`.trim();
        return name || (u.userName || '').trim() || (u.id || '').trim() || '—';
    }

    trackByEventAccessUserId(_index: number, u: Member): string {
        return (u.id || '').trim() || String(_index);
    }

    private mapAccessUsersApiResponse(users: any[]): Member[] {
        return (users || []).map((user: any) => {
            let rolesArray: string[] = [];
            if (user.roles) {
                if (typeof user.roles === 'string') {
                    rolesArray = user.roles
                        .split(',')
                        .map((r: string) => r.trim())
                        .filter((r: string) => r.length > 0);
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

    /** Liste « qui peut voir ce RDV » depuis la modale détail (RDV déjà enregistré). */
    loadVisibilityRecipientsFromEntryDetail(): void {
        const id = this.mobileEntryDetail?.kind === 'APPOINTMENT' ? (this.mobileEntryDetail.eventId || '').trim() : '';
        if (!id || !this.isAuthenticated() || this.visibilityRecipientsLoading) {
            return;
        }
        this.visibilityRecipientsShown = true;
        this.visibilityRecipientsLoading = true;
        this.visibilityRecipientsList = [];
        this.reminderMailErrorMessage = '';
        this.calendarService
            .getVisibilityRecipients(id)
            .pipe(
                finalize(() => {
                    this.visibilityRecipientsLoading = false;
                    this.cdr.markForCheck();
                })
            )
            .subscribe({
                next: rows => {
                    this.visibilityRecipientsList = rows || [];
                },
                error: () => {
                    this.visibilityRecipientsList = [];
                    this.reminderMailErrorMessage = 'CALENDAR.VISIBILITY_RECIPIENTS_ERROR';
                }
            });
    }

    /** Rappel par mail depuis la modale « détail ». */
    sendMobileEntryAppointmentReminderMail(): void {
        const d = this.mobileEntryDetail;
        if (d?.kind !== 'APPOINTMENT' || !d.appointmentCanSendReminder) {
            return;
        }
        this.invokeSendAppointmentReminderMail(d.eventId, true);
    }

    private invokeSendAppointmentReminderMail(appointmentId: string | null | undefined, allowed: boolean): void {
        const id = (appointmentId ?? '').trim();
        if (!id || !allowed || this.reminderMailLoading) {
            return;
        }
        this.reminderMailSuccessMessage = '';
        this.reminderMailErrorMessage = '';
        this.reminderMailLoading = true;
        this.calendarService.sendAppointmentReminderMail(id).pipe(
            finalize(() => {
                this.reminderMailLoading = false;
                this.cdr.markForCheck();
            })
        ).subscribe({
            next: r => {
                this.reminderMailErrorMessage = '';
                if (r.skippedNoEmail > 0) {
                    this.reminderMailSuccessMessage = this.translate.instant('CALENDAR.REMINDER_MAIL_OK_WITH_SKIPPED', {
                        sent: r.emailsSent,
                        skipped: r.skippedNoEmail
                    });
                } else {
                    this.reminderMailSuccessMessage = this.translate.instant('CALENDAR.REMINDER_MAIL_OK', {
                        sent: r.emailsSent
                    });
                }
            },
            error: () => {
                this.reminderMailSuccessMessage = '';
                this.reminderMailErrorMessage = 'CALENDAR.REMINDER_MAIL_ERROR';
            }
        });
    }

    /**
     * Envoie un e-mail (API partage existante) à l’adresse du membre connecté avec les détails de l’activité
     * (HTML généré côté serveur, lien vers le mur).
     */
    sendActivityDetailsMailToSelf(): void {
        const d = this.mobileEntryDetail;
        const evId = d?.kind === 'ACTIVITY' ? d.eventId : '';
        if (!evId || !d?.activityCanSendDetailsMail || this.reminderMailLoading) {
            return;
        }
        this.reminderMailSuccessMessage = '';
        this.reminderMailErrorMessage = '';
        this.reminderMailLoading = true;
        this.cdr.markForCheck();
        this.membersService.getUserId({ skipGeolocation: true }).pipe(take(1)).subscribe({
            next: member => {
                const email = (member.addressEmail || '').trim();
                if (!email) {
                    this.reminderMailLoading = false;
                    this.reminderMailErrorMessage = 'CALENDAR.ACTIVITY_DETAILS_MAIL_NO_EMAIL';
                    this.cdr.markForCheck();
                    return;
                }
                const eventUrl = buildPhotosShareLink(evId, { publicLink: true });
                const senderParts = [member.firstName, member.lastName].filter(x => !!(x || '').trim());
                const mergedSender = senderParts.join(' ').trim() || (member.userName || '').trim();
                const senderName = mergedSender.length > 0 ? mergedSender : undefined;
                const mailLang = (this.translate.currentLang || 'fr').trim();
                this.evenementsService
                    .shareEventByEmail(evId, [email], undefined, undefined, eventUrl, undefined, senderName, mailLang)
                    .pipe(
                        finalize(() => {
                            this.reminderMailLoading = false;
                            this.cdr.markForCheck();
                        })
                    )
                    .subscribe({
                        next: r => {
                            this.reminderMailErrorMessage = '';
                            if (r.sent > 0) {
                                this.reminderMailSuccessMessage = this.translate.instant(
                                    'CALENDAR.ACTIVITY_DETAILS_MAIL_OK',
                                    { sent: r.sent }
                                );
                            } else {
                                this.reminderMailSuccessMessage = '';
                                this.reminderMailErrorMessage = 'CALENDAR.ACTIVITY_DETAILS_MAIL_ERROR';
                            }
                        },
                        error: () => {
                            this.reminderMailSuccessMessage = '';
                            this.reminderMailErrorMessage = 'CALENDAR.ACTIVITY_DETAILS_MAIL_ERROR';
                        }
                    });
            },
            error: () => {
                this.reminderMailLoading = false;
                this.reminderMailErrorMessage = 'CALENDAR.ACTIVITY_DETAILS_MAIL_ERROR';
                this.cdr.markForCheck();
            }
        });
    }

    saveAppointment(): void {
        if (!this.appointmentCanEdit) {
            return;
        }
        const start = new Date(this.formStart);
        const end = new Date(this.formEnd);
        if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
            this.errorMessage = 'CALENDAR.SAVE_ERROR';
            this.cdr.markForCheck();
            return;
        }
        if (end.getTime() <= start.getTime()) {
            this.errorMessage = 'CALENDAR.SAVE_ERROR';
            this.cdr.markForCheck();
            return;
        }
        const vis = this.buildAppointmentVisibilityPayload();
        const payload: CalendarAppointmentPayload = {
            title: this.formTitle.trim(),
            notes: this.formNotes.trim() || null,
            startDate: start.toISOString(),
            endDate: end.toISOString(),
            evenementId: (this.appointmentLinkedEvenementId || '').trim() || null,
            ...vis
        };
        this.formEnd = this.toDatetimeLocal(end);
        if (!payload.title) {
            return;
        }
        const req = this.editingId
            ? this.calendarService.updateAppointment(this.editingId, payload)
            : this.calendarService.createAppointment(payload);
        req.pipe(switchMap(res => this.applyAppointmentTodoListLink$(this.resolveSavedAppointmentId(res)))).subscribe({
            next: () => {
                this.errorMessage = '';
                this.reminderMailSuccessMessage = '';
                this.reminderMailErrorMessage = '';
                this.visibilityRecipientsShown = false;
                this.visibilityRecipientsList = [];
                this.modal.dismissAll();
                this.fullCalendar?.getApi().refetchEvents();
                this.loadTodayBanner();
            },
            error: () => {
                this.errorMessage = 'CALENDAR.SAVE_ERROR';
                this.cdr.markForCheck();
            }
        });
    }

    private resolveSavedAppointmentId(res: { id?: string }): string {
        const fromEdit = (this.editingId || '').trim();
        if (fromEdit) {
            return fromEdit;
        }
        return ((res && res.id) || '').trim();
    }

    private applyAppointmentTodoListLink$(appointmentId: string): Observable<unknown> {
        const desired = (this.appointmentLinkedTodoListId || '').trim();
        const prev = (this.appointmentLinkedTodoListIdInitial || '').trim();
        if (!appointmentId) {
            return of(null);
        }
        if (desired === prev) {
            return of(null);
        }
        if (!desired) {
            if (!prev) {
                return of(null);
            }
            return this.todoListService.patchAssignment(prev, { calendarAppointmentId: null, evenementId: null });
        }
        return this.todoListService.patchAssignment(desired, {
            calendarAppointmentId: appointmentId,
            evenementId: null
        });
    }

    private loadAppointmentTodoListsForModal(): void {
        if (!this.isAuthenticated() || !this.appointmentCanEdit) {
            this.appointmentOwnedTodoLists = [];
            this.appointmentTodoListsLoading = false;
            this.cdr.markForCheck();
            return;
        }
        this.appointmentTodoListsLoading = true;
        this.cdr.markForCheck();
        this.membersService
            .getUserId({ skipGeolocation: true })
            .pipe(
                switchMap(m => {
                    this.currentMemberId = (m.id || '').trim();
                    return this.todoListService.listAccessible();
                })
            )
            .subscribe({
                next: lists => {
                    const uid = (this.currentMemberId || '').trim();
                    this.appointmentOwnedTodoLists = (lists || []).filter(
                        l => (l.ownerMemberId || '').trim() === uid && (l.id || '').trim().length > 0
                    );
                    this.appointmentTodoListsLoading = false;
                    this.cdr.markForCheck();
                },
                error: () => {
                    this.appointmentOwnedTodoLists = [];
                    this.appointmentTodoListsLoading = false;
                    this.cdr.markForCheck();
                }
            });
        this.loadAppointmentEventsForModal();
    }

    private loadAppointmentEventsForModal(): void {
        this.appointmentEventsStreamSub?.unsubscribe();
        if (!this.isAuthenticated() || !this.appointmentCanEdit) {
            this.appointmentLinkableEvents = [];
            this.appointmentEventsLoading = false;
            this.cdr.markForCheck();
            return;
        }
        this.appointmentEventsLoading = true;
        this.appointmentLinkableEvents = [];
        this.cdr.markForCheck();
        const userId = (this.currentMemberId || this.membersService.getUser()?.id || '').trim();
        if (!userId) {
            this.membersService.getUserId({ skipGeolocation: true }).pipe(take(1)).subscribe({
                next: m => {
                    this.currentMemberId = (m.id || '').trim();
                    this.startAppointmentEventsStream(this.currentMemberId);
                },
                error: () => {
                    this.appointmentEventsLoading = false;
                    this.cdr.markForCheck();
                }
            });
            return;
        }
        this.startAppointmentEventsStream(userId);
    }

    private startAppointmentEventsStream(userId: string): void {
        this.appointmentEventsStreamSub = this.evenementsService.streamEvents('*', userId).subscribe({
            next: s => {
                if (s.type === 'event' && s.data && typeof s.data === 'object' && 'id' in s.data) {
                    const incoming = s.data as Evenement;
                    if (!(incoming.id || '').trim()) {
                        return;
                    }
                    const existsIdx = this.appointmentLinkableEvents.findIndex(e => e.id === incoming.id);
                    if (existsIdx === -1) {
                        this.appointmentLinkableEvents = [...this.appointmentLinkableEvents, incoming];
                    }
                    this.cdr.markForCheck();
                } else if (s.type === 'complete') {
                    this.appointmentEventsLoading = false;
                    this.sortAppointmentLinkableEvents();
                    this.cdr.markForCheck();
                }
            },
            error: () => {
                this.appointmentEventsLoading = false;
                this.cdr.markForCheck();
            },
            complete: () => {
                this.appointmentEventsLoading = false;
                this.sortAppointmentLinkableEvents();
                this.cdr.markForCheck();
            }
        });
    }

    private sortAppointmentLinkableEvents(): void {
        this.appointmentLinkableEvents = [...this.appointmentLinkableEvents].sort((a, b) => {
            const dA = a?.beginEventDate ? new Date(a.beginEventDate).getTime() : 0;
            const dB = b?.beginEventDate ? new Date(b.beginEventDate).getTime() : 0;
            return dB - dA;
        });
    }

    formatAppointmentEventOptionLabel(ev: Evenement): string {
        const name = (ev.evenementName || '').trim() || '—';
        if (!ev.beginEventDate) {
            return name;
        }
        try {
            const d = new Date(ev.beginEventDate);
            return `${name} (${d.toLocaleDateString()})`;
        } catch {
            return name;
        }
    }

    openLinkedEventDetails(parentModal?: NgbActiveModal, closeParent: 'close' | 'dismiss' | 'none' = 'none'): void {
        const id = (this.appointmentLinkedEvenementId || '').trim();
        if (!id) {
            return;
        }
        const go = (): void => {
            void this.router.navigate(['/details-evenement', id]);
        };
        if (parentModal && closeParent === 'close') {
            parentModal.close();
            setTimeout(go, 0);
            return;
        }
        if (parentModal && closeParent === 'dismiss') {
            parentModal.dismiss();
            setTimeout(go, 0);
            return;
        }
        go();
    }

    deleteEditingAppointment(): void {
        if (!this.editingId || !this.appointmentCanEdit) {
            return;
        }
        this.calendarService.deleteAppointment(this.editingId).subscribe({
            next: () => {
                this.errorMessage = '';
                this.reminderMailSuccessMessage = '';
                this.reminderMailErrorMessage = '';
                this.visibilityRecipientsShown = false;
                this.visibilityRecipientsList = [];
                this.modal.dismissAll();
                this.fullCalendar?.getApi().refetchEvents();
                this.loadTodayBanner();
            },
            error: () => {
                this.errorMessage = 'CALENDAR.SAVE_ERROR';
            }
        });
    }

    private buildCalendarOptions(): CalendarOptions {
        return {
            plugins: [dayGridPlugin, timeGridPlugin, listPlugin, interactionPlugin],
            initialView: 'dayGridMonth',
            ...(this.focusDateFromQuery ? { initialDate: this.focusDateFromQuery } : {}),
            headerToolbar: {
                left: 'prev,next today',
                center: 'title',
                right: 'dayGridMonth,timeGridWeek,timeGridDay,listWeek'
            },
            locale: this.pickLocale(),
            firstDay: 1,
            weekends: true,
            editable: false,
            selectable: this.isAuthenticated(),
            selectMirror: true,
            longPressDelay: 280,
            selectLongPressDelay: 280,
            dayMaxEvents: !this.isCalendarMobileViewport(),
            nowIndicator: true,
            slotMinTime: '06:00:00',
            slotMaxTime: '22:00:00',
            scrollTime: '08:00:00',
            height: 'auto',
            contentHeight: undefined,
            allDaySlot: true,
            /*
             * Deux sources : les entrées API s’affichent dès qu’elles arrivent (sans attendre Nager),
             * les jours fériés se superposent ensuite. + cache des fériés côté PublicHolidayService.
             * Ids séparés pour recharger les fériés sans relancer activités et RDV.
             */
            eventContent: (arg: EventContentArg) => this.renderCalendarEventContent(arg),
            eventDidMount: (arg: EventMountArg) => this.onCalendarEventDidMount(arg),
            eventsSet: () => this.onCalendarEventsSet(),
            eventSources: [
                {
                    id: 'pat-agenda-entries',
                    events: (info, successCallback, failureCallback) => {
                    const fetchToken = this.onCalendarEntriesFetchStart();
                    this.calendarService.getEntries(info.start, info.end).subscribe({
                        next: entries => {
                            if (fetchToken !== this.pendingEntriesPaintToken) {
                                return;
                            }
                            this.errorMessage = '';
                            this.applyThumbnailNeededIdsFromEntries(entries);
                            this.rebuildThumbEventIndex(entries);
                            this.pendingExpectedAgendaCount = entries.length;
                            this.entriesReadyPaintToken = fetchToken;
                            successCallback(this.mapEntriesToEvents(entries));
                            this.scheduleActivityThumbnailLoads(entries);
                            this.tryCompleteCalendarEntriesPaint();
                            this.cdr.markForCheck();
                        },
                        error: () => {
                            if (fetchToken === this.pendingEntriesPaintToken) {
                                this.onCalendarEntriesFetchFailed();
                            }
                            this.errorMessage = 'CALENDAR.LOAD_ERROR';
                            this.cdr.markForCheck();
                            failureCallback(new Error('calendar entries'));
                        }
                    });
                    }
                },
                {
                    id: 'pat-public-holidays',
                    events: (info, successCallback, _failureCallback) => {
                    const rawCc = (this.holidayCountryCode || 'FR').trim().toUpperCase();
                    const cc = /^[A-Z]{2}$/.test(rawCc) ? rawCc : 'FR';
                    this.holidaysForCalendarRange$(info.start, info.end).subscribe({
                        next: holidays => {
                            successCallback(this.mapPublicHolidaysToEvents(holidays, cc));
                            this.cdr.markForCheck();
                        },
                        error: () => {
                            successCallback([]);
                            this.cdr.markForCheck();
                        }
                    });
                    }
                },
                {
                    id: 'pat-openagenda',
                    events: (info, successCallback, _failureCallback) => {
                    if (!this.openAgendaEnabled || !(this.openAgendaCity || '').trim()) {
                        successCallback([]);
                        return;
                    }
                    this.openAgendaService.getEvents(this.openAgendaCity, info.start, info.end).subscribe({
                        next: page => {
                            successCallback(this.mapOpenAgendaToEvents(page?.events || []));
                            this.cdr.markForCheck();
                        },
                        error: () => {
                            successCallback([]);
                            this.cdr.markForCheck();
                        }
                    });
                    }
                }
            ],
            dayCellContent: (arg: DayCellContentArg) => this.formatDayCellContent(arg),
            eventClick: (arg: EventClickArg) => this.onEventClick(arg),
            select: (arg: DateSelectArg) => this.onCalendarSelect(arg),
            dateClick: (arg) => this.onCalendarDateClick(arg)
        };
    }

    private formatDayCellContent(arg: DayCellContentArg): { html: string } {
        const num = arg.dayNumberText;
        const badgeClass = `pat-cal-day-num badge${arg.isToday ? ' pat-cal-day-num--today' : ''}`;
        if (arg.view.type !== 'dayGridMonth') {
            return { html: num };
        }
        const saint = this.saintOfDayService.getName(arg.date);
        if (!saint) {
            return {
                html: `<div class="pat-cal-day-header pat-cal-day-header--solo"><span class="${badgeClass} pat-cal-day-num--solo">${num}</span></div>`
            };
        }
        const safe = this.escapeHtml(saint);
        return {
            html: `<div class="pat-cal-day-header"><em class="pat-cal-saint" title="${safe}">${safe}</em><span class="${badgeClass}">${num}</span></div>`
        };
    }

    private escapeHtml(text: string): string {
        return text
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;');
    }

    /**
     * Sur mobile, un tap sur un jour (vue mois / liste) n’ouvre pas toujours {@code select} : on crée le RDV via {@code dateClick}.
     */
    private onCalendarDateClick(arg: { date: Date; allDay: boolean }): void {
        if (!this.isAuthenticated()) {
            return;
        }
        let start: Date;
        let end: Date;
        if (arg.allDay) {
            const d = arg.date;
            start = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 9, 0, 0, 0);
            end = this.clampEndToSameLocalDay(start, new Date(start.getTime() + 60 * 60 * 1000));
        } else {
            start = new Date(arg.date);
            end = new Date(start.getTime() + 60 * 60 * 1000);
        }
        this.editingId = null;
        this.formTitle = '';
        this.formNotes = '';
        this.appointmentLinkedTodoListId = '';
        this.appointmentLinkedTodoListIdInitial = '';
        this.appointmentLinkedNoteId = '';
        this.appointmentLinkedEvenementId = '';
        this.resetAppointmentVisibilityForm();
        this.appointmentCanEdit = true;
        this.reminderMailSuccessMessage = '';
        this.reminderMailErrorMessage = '';
        this.visibilityRecipientsShown = false;
        this.visibilityRecipientsList = [];
        this.formStart = this.toDatetimeLocal(start);
        this.formEnd = this.toDatetimeLocal(end);
        this.openAppointmentModalDebounced();
        this.cdr.markForCheck();
    }

    private openAppointmentModalDebounced(): void {
        const now = Date.now();
        if (now - this.lastNewAppointmentModalOpenedAt < 400) {
            return;
        }
        this.lastNewAppointmentModalOpenedAt = now;
        this.errorMessage = '';
        this.modal.open(this.appointmentModal, {
            size: 'md',
            windowClass: 'calendar-appointment-modal pat-cal-agenda-modal-buttons',
            scrollable: true,
            centered: true,
            container: 'body'
        });
        paintOrganisationModal('.calendar-appointment-modal');
        this.loadAppointmentTodoListsForModal();
    }

    private openAppointmentModalImmediate(): void {
        this.errorMessage = '';
        this.modal.open(this.appointmentModal, {
            size: 'md',
            windowClass: 'calendar-appointment-modal pat-cal-agenda-modal-buttons',
            scrollable: true,
            centered: true,
            container: 'body'
        });
        paintOrganisationModal('.calendar-appointment-modal');
        this.loadAppointmentTodoListsForModal();
    }

    /** 0–1 : heure locale de début dans la journée (détermine la teinte). */
    private dayFractionFromStart(startIso: string): number {
        const d = new Date(startIso);
        const minutes = d.getHours() * 60 + d.getMinutes() + d.getSeconds() / 60;
        return Math.min(1, Math.max(0, minutes / (24 * 60)));
    }

    /**
     * 0–1 : « poids » visuel lié à la durée et à l’étalement sur plusieurs jours
     * (barre plus longue / plus haute sur le calendrier → couleur un peu plus marquée).
     */
    private visualWeightFromRange(startIso: string, endIso: string): number {
        const start = new Date(startIso);
        const end = new Date(endIso);
        const ms = Math.max(0, end.getTime() - start.getTime());
        const hours = Math.max(0.25, ms / 3600000);
        const startMid = new Date(start.getFullYear(), start.getMonth(), start.getDate()).getTime();
        const endMid = new Date(end.getFullYear(), end.getMonth(), end.getDate()).getTime();
        const daySpan = Math.max(1, Math.round((endMid - startMid) / 86400000) + 1);
        const hNorm = Math.min(1, hours / 6);
        const dNorm = Math.min(1, daySpan / 8);
        return Math.min(1, Math.max(hNorm, dNorm));
    }

    /** Activités : teinte selon l’heure de début ; intensité pastel selon durée / nombre de jours. */
    private activityColorsFromSchedule(startIso: string, endIso: string): { backgroundColor: string; borderColor: string } {
        const t = this.dayFractionFromStart(startIso);
        const w = this.visualWeightFromRange(startIso, endIso);
        const hue = t * 360;
        const sat = 36 + w * 16;
        const satB = 34 + w * 18;
        const lBg = 91 - w * 6;
        const lBd = 76 - w * 12;
        return {
            backgroundColor: `hsl(${hue} ${sat}% ${lBg}%)`,
            borderColor: `hsl(${hue} ${satB}% ${lBd}%)`
        };
    }

    /** RDV : plage bleu–sarcelle déplacée selon l’heure ; intensité selon durée / jours. */
    private appointmentColorsFromSchedule(startIso: string, endIso: string): { backgroundColor: string; borderColor: string } {
        const t = this.dayFractionFromStart(startIso);
        const w = this.visualWeightFromRange(startIso, endIso);
        const hue = 196 + t * 64;
        const sat = 44 + w * 14;
        const satB = 42 + w * 16;
        const lBg = 86 - w * 7;
        const lBd = 52 - w * 14;
        return {
            backgroundColor: `hsl(${hue} ${sat}% ${lBg}%)`,
            borderColor: `hsl(${hue} ${satB}% ${lBd}%)`
        };
    }

    private onEventClick(arg: EventClickArg): void {
        arg.jsEvent?.preventDefault?.();
        this.openEntryDetailModal(arg);
    }

    /** Modale détail : toutes les infos (texte = même contenu que l’infobulle). */
    private openEntryDetailModal(arg: EventClickArg): void {
        const rawKind = (arg.event.extendedProps?.['kind'] as string) || '';
        const kind: MobileCalendarEntryDetail['kind'] =
            rawKind === 'ACTIVITY' || rawKind === 'APPOINTMENT' || rawKind === 'PUBLIC_HOLIDAY' || rawKind === 'OPENAGENDA'
                ? rawKind
                : 'ACTIVITY';
        const kindI18nKey =
            kind === 'ACTIVITY'
                ? 'CALENDAR.KIND_ACTIVITY'
                : kind === 'APPOINTMENT'
                  ? 'CALENDAR.KIND_APPOINTMENT'
                  : kind === 'OPENAGENDA'
                    ? 'CALENDAR.KIND_OPENAGENDA'
                    : 'CALENDAR.KIND_PUBLIC_HOLIDAY';
        const headline = ((arg.event.title ?? '') as string).trim() || '—';
        const detailText =
            this.patCalTooltip({ event: arg.event })?.trim() ||
            headline;
        this.reminderMailSuccessMessage = '';
        this.reminderMailErrorMessage = '';
        this.hideVisibilityRecipientsPanel();
        this.visibilityRecipientsList = [];
        this.hideEventAccessUsersPanel();
        this.eventAccessUsersList = [];
        this.eventAccessUsersErrorMessage = '';
        let appointmentCanSendReminder: boolean | undefined;
        let activityCanSendDetailsMail: boolean | undefined;
        if (kind === 'APPOINTMENT' && this.isAuthenticated()) {
            const owner = String(arg.event.extendedProps?.['ownerMemberId'] ?? '').trim();
            appointmentCanSendReminder =
                owner.length > 0 &&
                this.currentMemberId.length > 0 &&
                owner === this.currentMemberId;
            if (owner.length > 0) {
                this.membersService.getUserId({ skipGeolocation: true }).subscribe({
                    next: m => {
                        this.currentMemberId = (m.id || '').trim();
                        const can = owner === this.currentMemberId;
                        if (
                            this.mobileEntryDetail?.eventId === arg.event.id &&
                            this.mobileEntryDetail.kind === 'APPOINTMENT'
                        ) {
                            this.mobileEntryDetail = { ...this.mobileEntryDetail, appointmentCanSendReminder: can };
                            this.cdr.markForCheck();
                        }
                    },
                    error: () => {
                        /* garde appointmentCanSendReminder tel quel */
                    }
                });
            }
        }
        if (kind === 'ACTIVITY' && this.isAuthenticated()) {
            activityCanSendDetailsMail = false;
            this.membersService.getUserId({ skipGeolocation: true }).subscribe({
                next: m => {
                    const has = !!(m.addressEmail || '').trim();
                    if (
                        this.mobileEntryDetail?.eventId === arg.event.id &&
                        this.mobileEntryDetail.kind === 'ACTIVITY'
                    ) {
                        this.mobileEntryDetail = { ...this.mobileEntryDetail, activityCanSendDetailsMail: has };
                        this.cdr.markForCheck();
                    }
                },
                error: () => {
                    /* inchangé */
                }
            });
        }
        this.mobileEntryClickArg = arg;
        const extTodo = String(arg.event.extendedProps?.['todoListId'] ?? '').trim();
        const extNote = String(arg.event.extendedProps?.['noteId'] ?? '').trim();
        this.mobileEntryDetail = {
            kind,
            kindI18nKey,
            eventId: arg.event.id,
            headline,
            detailText,
            appointmentCanSendReminder,
            activityCanSendDetailsMail,
            todoListId: extTodo || null,
            noteId: extNote || null,
            openAgendaUrl: String(arg.event.extendedProps?.['openAgendaUrl'] ?? '').trim() || null
        };
        this.cdr.markForCheck();
        const ref = this.modal.open(this.mobileEntryDetailModal, {
            size: 'lg',
            scrollable: true,
            centered: true,
            container: 'body',
            windowClass: 'calendar-mobile-entry-detail-modal pat-cal-agenda-modal-buttons'
        });
        paintOrganisationModal('.calendar-mobile-entry-detail-modal');
        ref.result
            .then(
                () => undefined,
                () => undefined
            )
            .finally(() => {
                this.mobileEntryDetail = null;
                this.mobileEntryClickArg = null;
                this.hideVisibilityRecipientsPanel();
                this.visibilityRecipientsList = [];
                this.hideEventAccessUsersPanel();
                this.eventAccessUsersList = [];
                this.eventAccessUsersErrorMessage = '';
                this.cdr.markForCheck();
            });
    }

    openMobileEntryInPhotoWall(modal: NgbActiveModal): void {
        const id = this.mobileEntryDetail?.eventId;
        modal.close('photo-wall');
        if (id) {
            this.router.navigate(['/photos'], { queryParams: { eventId: id } });
        }
    }

    openMobileEntryAppointmentEditor(modal: NgbActiveModal): void {
        const saved = this.mobileEntryClickArg;
        const appointmentId =
            this.mobileEntryDetail?.kind === 'APPOINTMENT' ? (this.mobileEntryDetail.eventId || '').trim() : '';
        modal.close('edit-appointment');
        if (saved && this.isAuthenticated()) {
            queueMicrotask(() => this.openAppointmentEditorFromEvent(saved));
            return;
        }
        if (appointmentId && this.isAuthenticated()) {
            this.openAppointmentFromQuery(appointmentId);
        }
    }

    onTodayTickerItemClick(item: NowTickerItem): void {
        const id = (item.id || '').trim();
        if (!id) {
            return;
        }
        if (id === 'saint-today' || id === 'date-today') {
            this.gotoFocusDate(new Date());
            return;
        }
        const api = this.fullCalendar?.getApi();
        const live = api?.getEventById(id);
        if (live) {
            this.openEntryDetailModal({ event: live } as EventClickArg);
            return;
        }
        const stored = this.todayBannerById.get(id);
        if (stored) {
            this.openTodayBannerDetail(stored);
        }
    }

    private loadTodayBanner(): void {
        const gen = ++this.todayBannerGen;
        this.todayBannerSub?.unsubscribe();
        this.todayBannerIdle = this.translate.instant('CALENDAR.TODAY_BANNER_IDLE');
        const { start, end } = this.localTodayBounds();
        const ymd = this.localYmd(start);
        const entries$ = this.calendarService.getEntries(start, end).pipe(
            catchError(() => of([] as CalendarEntry[]))
        );
        const holidays$ = this.holidaysForCalendarRange$(start, end).pipe(
            map(rows => (rows || []).filter(h => (h.date || '').slice(0, 10) === ymd)),
            catchError(() => of([] as NagerPublicHoliday[]))
        );
        const city = (this.openAgendaCity || '').trim();
        const open$ =
            this.openAgendaEnabled && city
                ? this.openAgendaService.getEvents(city, start, end).pipe(
                      map(page => page?.events || []),
                      catchError(() => of([] as OpenAgendaEvent[]))
                  )
                : of([] as OpenAgendaEvent[]);
        const saints$ = this.saintOfDayService.load(this.saintCalendarId).pipe(
            catchError(() => of({}))
        );
        this.todayBannerSub = forkJoin({ entries: entries$, holidays: holidays$, open: open$, saints: saints$ }).subscribe({
            next: ({ entries, holidays, open }) => {
                if (gen !== this.todayBannerGen) {
                    return;
                }
                this.applyTodayBanner(entries || [], holidays || [], open || [], start, end);
                this.cdr.markForCheck();
            },
            error: () => {
                if (gen !== this.todayBannerGen) {
                    return;
                }
                this.todayTickerItems = [];
                this.todayBannerById.clear();
                this.cdr.markForCheck();
            }
        });
    }

    private scheduleTodayBannerMidnightRefresh(): void {
        if (this.todayBannerMidnightTimer !== undefined) {
            clearTimeout(this.todayBannerMidnightTimer);
        }
        const now = new Date();
        const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 5);
        const waitMs = Math.max(1000, next.getTime() - now.getTime());
        this.todayBannerMidnightTimer = setTimeout(() => {
            this.todayBannerMidnightTimer = undefined;
            this.loadTodayBanner();
            this.scheduleTodayBannerMidnightRefresh();
        }, waitMs);
    }

    private applyTodayBanner(
        entries: CalendarEntry[],
        holidays: NagerPublicHoliday[],
        openRows: OpenAgendaEvent[],
        dayStart: Date,
        dayEnd: Date
    ): void {
        const loc = (this.translate.currentLang || 'fr').replace('_', '-');
        const allDayLabel = this.translate.instant('CALENDAR.TODAY_BANNER_ALL_DAY');
        const holidayKind = this.translate.instant('CALENDAR.KIND_PUBLIC_HOLIDAY');
        const openKind = this.translate.instant('CALENDAR.KIND_OPENAGENDA');
        const appointmentKind = this.translate.instant('CALENDAR.KIND_APPOINTMENT');
        const activityKind = this.translate.instant('CALENDAR.KIND_ACTIVITY');
        const rows: TodayBannerEntry[] = [];
        const rawCc = (this.holidayCountryCode || 'FR').trim().toUpperCase();
        const cc = /^[A-Z]{2}$/.test(rawCc) ? rawCc : 'FR';
        const seenHoliday = new Set<string>();
        for (const h of holidays) {
            const key = this.holidayDedupeKey(h);
            if (seenHoliday.has(key)) {
                continue;
            }
            seenHoliday.add(key);
            const title = this.holidayBannerTitle(h);
            rows.push({
                id: this.holidayStableEventId(cc, h),
                kind: 'PUBLIC_HOLIDAY',
                title,
                start: h.date,
                end: h.date,
                allDay: true,
                tooltip: [holidayKind, this.formatAllDayDateForTooltip(h.date), title].filter(Boolean).join('\n')
            });
        }
        for (const e of entries) {
            if (!this.rangeOverlapsLocalDay(e.start, e.end, dayStart, dayEnd)) {
                continue;
            }
            const title = (e.title || '').trim() || '—';
            const kindLabel = e.kind === 'APPOINTMENT' ? appointmentKind : activityKind;
            const rangeLine = this.formatEventRangeForTooltip(e.start, e.end, loc);
            const notesLine = (e.notes || '').trim();
            rows.push({
                id: e.id,
                kind: e.kind,
                title,
                start: e.start,
                end: e.end,
                allDay: this.eventSpansMultipleLocalDays(e.start, e.end),
                notes: e.notes ?? null,
                ownerMemberId: e.ownerMemberId ?? null,
                todoListId: (e.todoListId || '').trim() || null,
                noteId: (e.noteId || '').trim() || null,
                tooltip: [kindLabel + ': ' + title, rangeLine, notesLine].filter(s => s.length > 0).join('\n')
            });
        }
        for (const row of openRows) {
            if (!this.rangeOverlapsLocalDay(row.start, row.end || row.start, dayStart, dayEnd)) {
                continue;
            }
            const title = (row.title || '').trim() || '—';
            const place = [row.venue, row.city].filter(Boolean).join(' · ');
            rows.push({
                id: 'oa-' + row.uid,
                kind: 'OPENAGENDA',
                title,
                start: row.start,
                end: row.end || row.start,
                allDay: !!row.allDay,
                openAgendaUrl: row.url || null,
                tooltip: [openKind, title, place, row.address, row.conditions]
                    .map(value => (value || '').trim())
                    .filter(Boolean)
                    .join('\n')
            });
        }
        rows.sort((a, b) => {
            if (a.allDay !== b.allDay) {
                return a.allDay ? -1 : 1;
            }
            const ta = Date.parse(a.start);
            const tb = Date.parse(b.start);
            if (Number.isFinite(ta) && Number.isFinite(tb) && ta !== tb) {
                return ta - tb;
            }
            return a.title.localeCompare(b.title, loc, { sensitivity: 'base' });
        });
        this.todayBannerById = new Map(rows.map(row => [row.id, row]));
        const tickerItems: NowTickerItem[] = rows.map(row => ({
            id: row.id,
            key: row.allDay ? allDayLabel : this.todayBannerTimeLabel(row.start, loc),
            value: clipNowTickerText(row.title, 80)
        }));
        const saint = this.saintOfDayService.getName(dayStart);
        if (saint) {
            tickerItems.unshift({
                id: 'saint-today',
                key: this.translate.instant('CALENDAR.TODAY_BANNER_SAINT'),
                value: clipNowTickerText(saint, 80)
            });
        }
        tickerItems.unshift({
            id: 'date-today',
            key: this.translate.instant('CALENDAR.TODAY_BANNER_DATE'),
            value: clipNowTickerText(this.todayBannerDateLabel(dayStart, loc), 80)
        });
        this.todayTickerItems = tickerItems;
    }

    private openTodayBannerDetail(entry: TodayBannerEntry): void {
        const kindI18nKey =
            entry.kind === 'ACTIVITY'
                ? 'CALENDAR.KIND_ACTIVITY'
                : entry.kind === 'APPOINTMENT'
                  ? 'CALENDAR.KIND_APPOINTMENT'
                  : entry.kind === 'OPENAGENDA'
                    ? 'CALENDAR.KIND_OPENAGENDA'
                    : 'CALENDAR.KIND_PUBLIC_HOLIDAY';
        this.reminderMailSuccessMessage = '';
        this.reminderMailErrorMessage = '';
        this.hideVisibilityRecipientsPanel();
        this.visibilityRecipientsList = [];
        this.hideEventAccessUsersPanel();
        this.eventAccessUsersList = [];
        this.eventAccessUsersErrorMessage = '';
        let appointmentCanSendReminder: boolean | undefined;
        let activityCanSendDetailsMail: boolean | undefined;
        if (entry.kind === 'APPOINTMENT' && this.isAuthenticated()) {
            const owner = (entry.ownerMemberId || '').trim();
            appointmentCanSendReminder =
                owner.length > 0 && this.currentMemberId.length > 0 && owner === this.currentMemberId;
            if (owner.length > 0) {
                this.membersService.getUserId({ skipGeolocation: true }).subscribe({
                    next: m => {
                        this.currentMemberId = (m.id || '').trim();
                        const can = owner === this.currentMemberId;
                        if (
                            this.mobileEntryDetail?.eventId === entry.id &&
                            this.mobileEntryDetail.kind === 'APPOINTMENT'
                        ) {
                            this.mobileEntryDetail = { ...this.mobileEntryDetail, appointmentCanSendReminder: can };
                            this.cdr.markForCheck();
                        }
                    },
                    error: () => {
                        /* garde appointmentCanSendReminder tel quel */
                    }
                });
            }
        }
        if (entry.kind === 'ACTIVITY' && this.isAuthenticated()) {
            activityCanSendDetailsMail = false;
            this.membersService.getUserId({ skipGeolocation: true }).subscribe({
                next: m => {
                    const has = !!(m.addressEmail || '').trim();
                    if (this.mobileEntryDetail?.eventId === entry.id && this.mobileEntryDetail.kind === 'ACTIVITY') {
                        this.mobileEntryDetail = { ...this.mobileEntryDetail, activityCanSendDetailsMail: has };
                        this.cdr.markForCheck();
                    }
                },
                error: () => {
                    /* inchangé */
                }
            });
        }
        this.mobileEntryClickArg = null;
        this.mobileEntryDetail = {
            kind: entry.kind,
            kindI18nKey,
            eventId: entry.id,
            headline: entry.title,
            detailText: entry.tooltip || entry.title,
            appointmentCanSendReminder,
            activityCanSendDetailsMail,
            todoListId: entry.todoListId ?? null,
            noteId: entry.noteId ?? null,
            openAgendaUrl: entry.openAgendaUrl ?? null
        };
        this.cdr.markForCheck();
        const ref = this.modal.open(this.mobileEntryDetailModal, {
            size: 'lg',
            scrollable: true,
            centered: true,
            container: 'body',
            windowClass: 'calendar-mobile-entry-detail-modal pat-cal-agenda-modal-buttons'
        });
        paintOrganisationModal('.calendar-mobile-entry-detail-modal');
        ref.result
            .then(
                () => undefined,
                () => undefined
            )
            .finally(() => {
                this.mobileEntryDetail = null;
                this.mobileEntryClickArg = null;
                this.hideVisibilityRecipientsPanel();
                this.visibilityRecipientsList = [];
                this.hideEventAccessUsersPanel();
                this.eventAccessUsersList = [];
                this.eventAccessUsersErrorMessage = '';
                this.cdr.markForCheck();
            });
    }

    private localTodayBounds(): { start: Date; end: Date } {
        const now = new Date();
        const start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
        const end = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
        return { start, end };
    }

    private localYmd(d: Date): string {
        const y = d.getFullYear();
        const m = String(d.getMonth() + 1).padStart(2, '0');
        const day = String(d.getDate()).padStart(2, '0');
        return `${y}-${m}-${day}`;
    }

    private rangeOverlapsLocalDay(startIso: string, endIso: string, dayStart: Date, dayEnd: Date): boolean {
        const start = Date.parse(startIso);
        const endRaw = Date.parse(endIso);
        if (!Number.isFinite(start)) {
            return false;
        }
        const end = Number.isFinite(endRaw) ? Math.max(endRaw, start) : start;
        return start < dayEnd.getTime() && end >= dayStart.getTime();
    }

    private todayBannerDateLabel(day: Date, locale: string): string {
        try {
            return day.toLocaleDateString(locale, {
                weekday: 'long',
                day: 'numeric',
                month: 'long',
                year: 'numeric'
            });
        } catch {
            return day.toLocaleDateString('fr-FR', {
                weekday: 'long',
                day: 'numeric',
                month: 'long',
                year: 'numeric'
            });
        }
    }

    private todayBannerTimeLabel(startIso: string, locale: string): string {
        const d = new Date(startIso);
        if (Number.isNaN(d.getTime())) {
            return '';
        }
        try {
            return d.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
        } catch {
            return d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
        }
    }

    private holidayBannerTitle(h: NagerPublicHoliday): string {
        const local = (h.localName || '').trim();
        const en = (h.name || '').trim();
        const tr = (h.translatedName || '').trim();
        if (this.holidayNamesUseCountryLanguage) {
            return (local || en || '').trim() || '—';
        }
        return (tr || en || local || '').trim() || '—';
    }

    private openAppointmentFromQuery(id: string): void {
        this.calendarService.getAppointment(id).subscribe({
            next: entry => this.openAppointmentEditorFromEntry(entry),
            error: () => {
                this.openedAppointmentQueryId = '';
                this.errorMessage = 'CALENDAR.LOAD_ERROR';
                this.cdr.markForCheck();
            }
        });
    }

    private openAppointmentEditorFromEntry(entry: CalendarEntry): void {
        this.membersService.getUserId({ skipGeolocation: true }).subscribe({
            next: m => {
                this.currentMemberId = (m.id || '').trim();
                this.reminderMailSuccessMessage = '';
                this.reminderMailErrorMessage = '';
                this.visibilityRecipientsShown = false;
                this.visibilityRecipientsList = [];
                this.hideEventAccessUsersPanel();
                this.eventAccessUsersList = [];
                this.eventAccessUsersErrorMessage = '';
                const owner = (entry.ownerMemberId || '').trim();
                this.editingId = entry.id;
                this.formTitle = entry.title || '';
                this.formNotes = entry.notes || '';
                const startD = new Date(entry.start);
                const endD = entry.end ? new Date(entry.end) : new Date(startD.getTime() + 60 * 60 * 1000);
                this.formStart = this.toDatetimeLocal(startD);
                this.formEnd = this.toDatetimeLocal(endD);
                this.focusDateFromQuery = startD;
                this.gotoFocusDate(startD);
                this.syncVisibilityFormFromExtendedProps({
                    visibility: entry.visibility,
                    friendGroupId: entry.friendGroupId,
                    friendGroupIds: entry.friendGroupIds
                });
                const tl = (entry.todoListId || '').trim();
                this.appointmentLinkedTodoListId = tl;
                this.appointmentLinkedTodoListIdInitial = tl;
                this.appointmentLinkedNoteId = (entry.noteId || '').trim();
                this.appointmentLinkedEvenementId = (entry.evenementId || '').trim();
                this.appointmentCanEdit =
                    this.currentMemberId.length > 0 && owner.length > 0 && owner === this.currentMemberId;
                this.loadAppointmentTodoListsForModal();
                this.openAppointmentModalImmediate();
                this.cdr.markForCheck();
            },
            error: () => {
                this.errorMessage = 'CALENDAR.LOAD_ERROR';
                this.cdr.markForCheck();
            }
        });
    }

    private openAppointmentEditorFromEvent(arg: EventClickArg): void {
        this.membersService.getUserId({ skipGeolocation: true }).subscribe({
            next: m => {
                this.currentMemberId = (m.id || '').trim();
                this.reminderMailSuccessMessage = '';
                this.reminderMailErrorMessage = '';
                this.visibilityRecipientsShown = false;
                this.visibilityRecipientsList = [];
                this.hideEventAccessUsersPanel();
                this.eventAccessUsersList = [];
                this.eventAccessUsersErrorMessage = '';
                const ext = arg.event.extendedProps;
                const owner = String(ext['ownerMemberId'] ?? '').trim();
                this.editingId = arg.event.id;
                this.formTitle = arg.event.title as string;
                this.formNotes = (ext['notes'] as string) || '';
                const startEv = arg.event.start!;
                const startD = startEv instanceof Date ? startEv : new Date(startEv);
                const endRaw = arg.event.end;
                const endD =
                    endRaw != null
                        ? endRaw instanceof Date
                            ? endRaw
                            : new Date(endRaw)
                        : new Date(startD.getTime() + 60 * 60 * 1000);
                this.formStart = this.toDatetimeLocal(startD);
                this.formEnd = this.toDatetimeLocal(endD);
                this.syncVisibilityFormFromExtendedProps(ext);
                const tl = String(ext['todoListId'] ?? '').trim();
                this.appointmentLinkedTodoListId = tl;
                this.appointmentLinkedTodoListIdInitial = tl;
                this.appointmentLinkedNoteId = String(ext['noteId'] ?? '').trim();
                this.appointmentLinkedEvenementId = String(ext['evenementId'] ?? '').trim();
                this.appointmentCanEdit =
                    this.currentMemberId.length > 0 && owner.length > 0 && owner === this.currentMemberId;
                this.loadAppointmentTodoListsForModal();
                this.openAppointmentModalImmediate();
                this.cdr.markForCheck();
            },
            error: () => {
                this.errorMessage = 'CALENDAR.SAVE_ERROR';
            }
        });
    }

    private onCalendarSelect(arg: DateSelectArg): void {
        if (!this.isAuthenticated()) {
            return;
        }
        this.editingId = null;
        this.formTitle = '';
        this.formNotes = '';
        this.appointmentLinkedTodoListId = '';
        this.appointmentLinkedTodoListIdInitial = '';
        this.appointmentLinkedNoteId = '';
        this.appointmentLinkedEvenementId = '';
        this.resetAppointmentVisibilityForm();
        this.appointmentCanEdit = true;
        this.reminderMailSuccessMessage = '';
        this.reminderMailErrorMessage = '';
        this.visibilityRecipientsShown = false;
        this.visibilityRecipientsList = [];
        const start = arg.start;
        const end = this.clampEndToSameLocalDay(start, arg.end);
        this.formStart = this.toDatetimeLocal(start);
        this.formEnd = this.toDatetimeLocal(end);
        this.openAppointmentModalDebounced();
        this.fullCalendar?.getApi().unselect();
        this.cdr.markForCheck();
    }

    /**
     * Nouveau RDV : fin sur le même jour calendaire (local) que le début.
     * Si la sélection traverse plusieurs jours, on garde l’heure de fin sur le jour de début quand c’est possible, sinon +1 h.
     */
    private clampEndToSameLocalDay(start: Date, end: Date): Date {
        const sy = start.getFullYear();
        const sm = start.getMonth();
        const sd = start.getDate();
        const startOfDay = new Date(sy, sm, sd).getTime();
        const nextDay = new Date(sy, sm, sd + 1).getTime();
        const tEnd = end.getTime();

        if (tEnd > start.getTime() && tEnd < nextDay && tEnd >= startOfDay) {
            return end;
        }

        const candidate = new Date(
            sy,
            sm,
            sd,
            end.getHours(),
            end.getMinutes(),
            end.getSeconds(),
            end.getMilliseconds()
        );

        if (candidate.getTime() > start.getTime() && candidate.getTime() < nextDay) {
            return candidate;
        }

        const plus1h = new Date(start.getTime() + 60 * 60 * 1000);
        if (plus1h.getTime() < nextDay) {
            return plus1h;
        }
        return new Date(nextDay - 1);
    }

    /** Plage horaire lisible pour l’infobulle (langue UI). */
    private formatEventRangeForTooltip(startIso: string, endIso: string, loc?: string): string {
        const s = new Date(startIso);
        const e = new Date(endIso);
        if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime())) {
            return '';
        }
        const locale = loc ?? (this.translate.currentLang || 'fr').replace('_', '-');
        try {
            const sameDay =
                s.getFullYear() === e.getFullYear() &&
                s.getMonth() === e.getMonth() &&
                s.getDate() === e.getDate();
            if (sameDay) {
                const dateParts: Intl.DateTimeFormatOptions = {
                    weekday: 'short',
                    year: 'numeric',
                    month: 'short',
                    day: 'numeric'
                };
                const d = s.toLocaleDateString(locale, dateParts);
                const t0 = s.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
                const t1 = e.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
                return `${d} · ${t0} – ${t1}`;
            }
            const both: Intl.DateTimeFormatOptions = { dateStyle: 'medium', timeStyle: 'short' };
            return `${s.toLocaleString(locale, both)} — ${e.toLocaleString(locale, both)}`;
        } catch {
            return `${s.toLocaleString('fr-FR', { dateStyle: 'medium', timeStyle: 'short' })} — ${e.toLocaleString('fr-FR', { dateStyle: 'medium', timeStyle: 'short' })}`;
        }
    }

    /** Date d’un jour férié tout-journée (YYYY-MM-DD) pour l’infobulle. */
    private formatAllDayDateForTooltip(ymd: string): string {
        const d = new Date(`${ymd}T12:00:00`);
        if (Number.isNaN(d.getTime())) {
            return '';
        }
        const loc = (this.translate.currentLang || 'fr').replace('_', '-');
        try {
            return d.toLocaleDateString(loc, { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
        } catch {
            return d.toLocaleDateString('fr-FR', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
        }
    }

    private mapEntriesToEvents(entries: CalendarEntry[]): EventInput[] {
        const kindAppointment = this.translate.instant('CALENDAR.KIND_APPOINTMENT');
        const kindActivity = this.translate.instant('CALENDAR.KIND_ACTIVITY');
        const loc = (this.translate.currentLang || 'fr').replace('_', '-');
        return entries.map(e => {
            const colors =
                e.kind === 'APPOINTMENT'
                    ? this.appointmentColorsFromSchedule(e.start, e.end)
                    : this.activityColorsFromSchedule(e.start, e.end);
            const titleLine = (e.title || '').trim() || '—';
            const rangeLine = this.formatEventRangeForTooltip(e.start, e.end, loc);
            const notesLine = (e.notes || '').trim();
            const kindLabel = e.kind === 'APPOINTMENT' ? kindAppointment : kindActivity;
            const eventTooltip = [kindLabel + ': ' + titleLine, rangeLine, notesLine].filter(s => s.length > 0).join('\n');
            const tid = (e.thumbnailFileId || '').trim();
            const thumbCached = tid ? this.thumbnailBlobUrls.get(tid) : undefined;
            const ext: Record<string, unknown> = {
                kind: e.kind,
                thumbnailFileId: e.thumbnailFileId ?? null,
                notes: e.notes ?? null,
                calBg: colors.backgroundColor,
                calBorder: colors.borderColor,
                displayBorderLeft: `4px solid ${colors.borderColor}`,
                cellTimeLabel: this.computeCellTimeLabelForEntry(e.start, e.end),
                eventTooltip
            };
            if (thumbCached) {
                ext['thumbSrc'] = thumbCached;
            }
            if (e.kind === 'APPOINTMENT') {
                ext['ownerMemberId'] = e.ownerMemberId ?? null;
                ext['visibility'] = e.visibility ?? null;
                ext['friendGroupId'] = e.friendGroupId ?? null;
                ext['friendGroupIds'] = e.friendGroupIds ?? null;
            }
            if ((e.todoListId || '').trim()) {
                ext['todoListId'] = (e.todoListId || '').trim();
            } else {
                ext['todoListId'] = null;
            }
            if ((e.noteId || '').trim()) {
                ext['noteId'] = (e.noteId || '').trim();
            } else {
                ext['noteId'] = null;
            }
            if (e.kind === 'APPOINTMENT' && (e.evenementId || '').trim()) {
                ext['evenementId'] = (e.evenementId || '').trim();
            } else if (e.kind === 'APPOINTMENT') {
                ext['evenementId'] = null;
            }
            return {
                id: e.id,
                title: titleLine,
                start: e.start,
                end: e.end,
                allDay: false,
                extendedProps: ext,
                backgroundColor: colors.backgroundColor,
                borderColor: colors.borderColor,
                textColor: '#2a3138'
            };
        });
    }

    private yearsOverlapping(start: Date, end: Date): number[] {
        const y0 = start.getFullYear();
        const y1 = end.getFullYear();
        const out: number[] = [];
        for (let y = y0; y <= y1; y++) {
            out.push(y);
        }
        return out;
    }

    private holidaysForCalendarRange$(start: Date, end: Date): Observable<NagerPublicHoliday[]> {
        const years = this.yearsOverlapping(start, end);
        const rawCc = (this.holidayCountryCode || 'FR').trim().toUpperCase();
        const cc = /^[A-Z]{2}$/.test(rawCc) ? rawCc : 'FR';
        const uiLangForHolidays =
            this.holidayNamesUseCountryLanguage
                ? undefined
                : (this.translate.currentLang || '').trim().toLowerCase() || undefined;
        if (years.length === 0) {
            return of([] as NagerPublicHoliday[]);
        }
        return forkJoin(
            years.map(y => this.publicHolidayService.getPublicHolidays(y, cc, uiLangForHolidays))
        ).pipe(map(arrays => arrays.flat()));
    }

    private mapPublicHolidaysToEvents(rows: NagerPublicHoliday[], countryCode: string): EventInput[] {
        const seen = new Set<string>();
        const out: EventInput[] = [];
        const cc = countryCode.toUpperCase();
        const kindHolidayLabel = this.translate.instant('CALENDAR.KIND_PUBLIC_HOLIDAY');
        for (const h of rows) {
            const key = this.holidayDedupeKey(h);
            if (seen.has(key)) {
                continue;
            }
            seen.add(key);
            const local = (h.localName || '').trim();
            const en = (h.name || '').trim();
            const tr = (h.translatedName || '').trim();
            const baseTitle = this.holidayNamesUseCountryLanguage
                ? (local || en || '').trim() || '—'
                : (tr || en || local || '').trim() || '—';
            let holidayTip: string;
            if (this.holidayNamesUseCountryLanguage) {
                holidayTip = local && en && local !== en ? `${local} — ${en}` : local || en || baseTitle;
            } else {
                const parts: string[] = [];
                const add = (s: string) => {
                    const x = s.trim();
                    if (x && !parts.includes(x)) {
                        parts.push(x);
                    }
                };
                add(tr);
                add(baseTitle);
                add(local);
                add(en);
                holidayTip = parts.join(' — ');
            }
            const dateLine = this.formatAllDayDateForTooltip(h.date);
            const metaLines = this.holidayMetaTooltipLines(h);
            const eventTooltip = [
                kindHolidayLabel,
                dateLine,
                holidayTip,
                ...metaLines
            ]
                .map(s => (typeof s === 'string' ? s.trim() : ''))
                .filter(s => s.length > 0)
                .join('\n');
            const colors = this.holidayEventColors(h);
            const holidayKindKey = this.holidayShortKindI18nKey(h);
            let holidayKindLabel = '';
            if (holidayKindKey) {
                const t = this.translate.instant(holidayKindKey).trim();
                if (t.length > 0 && !t.startsWith('CALENDAR.')) {
                    holidayKindLabel = t;
                }
            }
            out.push({
                id: this.holidayStableEventId(cc, h),
                title: baseTitle,
                start: h.date,
                allDay: true,
                editable: false,
                extendedProps: {
                    kind: 'PUBLIC_HOLIDAY',
                    calBg: colors.bg,
                    calBorder: colors.border,
                    displayBorderLeft: `4px solid ${colors.border}`,
                    cellTimeLabel: '',
                    enName: h.name,
                    eventTooltip,
                    ...(holidayKindLabel ? { holidayKindLabel } : {}),
                    ...(holidayKindKey ? { holidayKindKey } : {})
                },
                backgroundColor: colors.bg,
                borderColor: colors.border,
                textColor: colors.text,
                classNames: ['pat-cal-holiday']
            });
        }
        return out;
    }

    /**
     * Nager peut renvoyer plusieurs lignes pour la même date (ex. 1er mai en Suisse : férié légal dans certains cantons,
     * simple commémoration ailleurs). La clé inclut types + cantons pour ne pas les fusionner à tort.
     */
    private holidayDedupeKey(h: NagerPublicHoliday): string {
        const types = (h.types ?? []).slice().sort().join(',');
        const counties = (h.counties ?? []).slice().sort().join(',');
        const g = h.global ? '1' : '0';
        return `${h.date}|${(h.name || '').trim()}|${(h.localName || '').trim()}|${types}|${g}|${counties}`;
    }

    private holidayStableEventId(cc: string, h: NagerPublicHoliday): string {
        const key = this.holidayDedupeKey(h);
        let h0 = 0;
        for (let i = 0; i < key.length; i++) {
            h0 = (Math.imul(31, h0) + key.charCodeAt(i)) | 0;
        }
        return `holiday-${cc}-${h.date}-${(h0 >>> 0).toString(16)}`;
    }

    private holidayHasType(h: NagerPublicHoliday, type: string): boolean {
        return (h.types ?? []).includes(type);
    }

    private holidayMetaTooltipLines(h: NagerPublicHoliday): string[] {
        const lines: string[] = [];
        const helpKey = this.holidayPrimaryHelpKey(h);
        if (helpKey) {
            const t = this.translate.instant(helpKey).trim();
            if (t.length > 0 && !t.startsWith('CALENDAR.')) {
                lines.push(t);
            }
        }
        if (h.global) {
            const s = this.translate.instant('CALENDAR.HOLIDAY_SCOPE_GLOBAL').trim();
            if (s.length > 0 && !s.startsWith('CALENDAR.')) {
                lines.push(s);
            }
        } else if (h.counties && h.counties.length > 0) {
            const max = 18;
            const list = h.counties.slice(0, max).join(', ');
            const more = h.counties.length > max ? '…' : '';
            const s = this.translate.instant('CALENDAR.HOLIDAY_SCOPE_REGIONS', { list: list + more }).trim();
            if (s.length > 0 && !s.startsWith('CALENDAR.')) {
                lines.push(s);
            }
        }
        return lines;
    }

    private holidayPrimaryHelpKey(h: NagerPublicHoliday): string | null {
        if (this.holidayHasType(h, 'Public')) {
            return 'CALENDAR.HOLIDAY_TYPE_HELP_PUBLIC';
        }
        if (this.holidayHasType(h, 'Observance')) {
            return 'CALENDAR.HOLIDAY_TYPE_HELP_OBSERVANCE';
        }
        if (this.holidayHasType(h, 'Bank')) {
            return 'CALENDAR.HOLIDAY_TYPE_HELP_BANK';
        }
        return null;
    }

    /** Libellé court (ligne sous le titre) : férié / pas férié / banque / etc. */
    private holidayShortKindI18nKey(h: NagerPublicHoliday): string | null {
        if (this.holidayHasType(h, 'Public')) {
            return 'CALENDAR.HOLIDAY_KIND_PUBLIC';
        }
        if (this.holidayHasType(h, 'Observance')) {
            return 'CALENDAR.HOLIDAY_KIND_OBSERVANCE';
        }
        if (this.holidayHasType(h, 'Bank')) {
            return 'CALENDAR.HOLIDAY_KIND_BANK';
        }
        if (this.holidayHasType(h, 'School')) {
            return 'CALENDAR.HOLIDAY_KIND_SCHOOL';
        }
        if (this.holidayHasType(h, 'Authorities')) {
            return 'CALENDAR.HOLIDAY_KIND_AUTHORITIES';
        }
        if (this.holidayHasType(h, 'Optional')) {
            return 'CALENDAR.HOLIDAY_KIND_OPTIONAL';
        }
        return null;
    }

    /** Couleurs : orange pour férié légal (Public), teinte plus froide pour seule commémoration / autres. */
    private holidayEventColors(h: NagerPublicHoliday): { bg: string; border: string; text: string } {
        if (this.holidayHasType(h, 'Public')) {
            return { bg: '#fff3e0', border: '#cc8f00', text: '#4a3500' };
        }
        if (this.holidayHasType(h, 'Observance')) {
            return { bg: '#eef2ff', border: '#6366f1', text: '#312e81' };
        }
        return { bg: '#f1f5f9', border: '#64748b', text: '#334155' };
    }

    private pickLocale(): LocaleInput {
        const raw = (this.translate.currentLang || 'fr').toLowerCase();
        if (raw === 'cn' || raw.startsWith('zh')) {
            return zhCnLocale;
        }
        if (raw === 'jp' || raw === 'ja') {
            return jaLocale;
        }
        const code = raw.slice(0, 2);
        const map: Record<string, LocaleInput> = {
            fr: frLocale,
            en: enGbLocale,
            de: deLocale,
            es: esLocale,
            it: itLocale,
            ar: arLocale,
            ru: ruLocale,
            el: elLocale,
            he: heLocale,
            in: hiLocale,
            hi: hiLocale
        };
        return map[code] ?? frLocale;
    }

    private revokeThumbnailBlobs(): void {
        for (const url of this.thumbnailBlobUrls.values()) {
            if (url.startsWith('blob:')) {
                URL.revokeObjectURL(url);
            }
        }
        this.thumbnailBlobUrls.clear();
        this.thumbnailLoadsInFlight.clear();
        this.thumbnailLoadQueue = [];
        this.thumbnailLoadsActive = 0;
        this.thumbnailNeededIds.clear();
        this.thumbFileIdToEventIds.clear();
    }

    private rebuildThumbEventIndex(entries: CalendarEntry[]): void {
        const map = new Map<string, string[]>();
        for (const e of entries) {
            if (e.kind !== 'ACTIVITY') {
                continue;
            }
            const fid = (e.thumbnailFileId || '').trim();
            const eid = (e.id || '').trim();
            if (!fid || !eid) {
                continue;
            }
            const list = map.get(fid);
            if (list) {
                list.push(eid);
            } else {
                map.set(fid, [eid]);
            }
        }
        this.thumbFileIdToEventIds = map;
    }

    /** Drop blob URLs for thumbnails no longer in range; keep URLs still needed (prevents NG0100 when FC refetches during render). */
    private applyThumbnailNeededIdsFromEntries(entries: CalendarEntry[]): void {
        const needed = new Set<string>();
        for (const e of entries) {
            if (e.kind === 'ACTIVITY' && e.thumbnailFileId?.trim()) {
                needed.add(e.thumbnailFileId.trim());
            }
        }
        this.thumbnailNeededIds = needed;
        if (this.thumbnailLoadQueue.length > 0) {
            this.thumbnailLoadQueue = this.thumbnailLoadQueue.filter(id => needed.has(id));
        }
        for (const id of [...this.thumbnailBlobUrls.keys()]) {
            if (!needed.has(id)) {
                const url = this.thumbnailBlobUrls.get(id);
                if (url?.startsWith('blob:')) {
                    URL.revokeObjectURL(url);
                }
                this.thumbnailBlobUrls.delete(id);
            }
        }
    }

    private scheduleActivityThumbnailLoads(entries: CalendarEntry[]): void {
        if (!this.isAuthenticated()) {
            return;
        }
        const pending = new Set<string>();
        for (const e of entries) {
            if (e.kind === 'ACTIVITY' && e.thumbnailFileId?.trim()) {
                pending.add(e.thumbnailFileId.trim());
            }
        }
        for (const fileId of pending) {
            if (this.thumbnailBlobUrls.has(fileId) || this.thumbnailLoadsInFlight.has(fileId)) {
                continue;
            }
            if (!this.thumbnailLoadQueue.includes(fileId)) {
                this.thumbnailLoadQueue.push(fileId);
            }
        }
        this.drainThumbnailLoadQueue();
    }

    private drainThumbnailLoadQueue(): void {
        while (
            this.thumbnailLoadsActive < CAL_THUMB_MAX_CONCURRENT &&
            this.thumbnailLoadQueue.length > 0
        ) {
            const fileId = this.thumbnailLoadQueue.shift()!;
            if (
                this.thumbnailBlobUrls.has(fileId) ||
                this.thumbnailLoadsInFlight.has(fileId) ||
                !this.thumbnailNeededIds.has(fileId)
            ) {
                continue;
            }
            this.ensureThumbnailLoaded(fileId);
        }
    }

    private ensureThumbnailLoaded(fileId: string): void {
        if (this.thumbnailBlobUrls.has(fileId) || this.thumbnailLoadsInFlight.has(fileId)) {
            return;
        }
        this.thumbnailLoadsInFlight.add(fileId);
        this.thumbnailLoadsActive++;
        this.fileService.getFileWallPreview(fileId, CAL_THUMB_PREVIEW_MAX_EDGE).pipe(
            catchError(() => of(null)),
            finalize(() => {
                this.thumbnailLoadsInFlight.delete(fileId);
                this.thumbnailLoadsActive = Math.max(0, this.thumbnailLoadsActive - 1);
                this.drainThumbnailLoadQueue();
            })
        ).subscribe(res => {
            if (!res || !this.thumbnailNeededIds.has(fileId)) {
                return;
            }
            const blob = new Blob([res], { type: 'image/jpeg' });
            const url = URL.createObjectURL(blob);
            this.thumbnailBlobUrls.set(fileId, url);
            this.applyThumbSrcToEvents(fileId, url);
        });
    }

    private applyThumbSrcToEvents(fileId: string, url: string): void {
        const api = this.fullCalendar?.getApi();
        if (!api) {
            return;
        }
        const eventIds = this.thumbFileIdToEventIds.get(fileId);
        if (eventIds?.length) {
            for (const id of eventIds) {
                const ev = api.getEventById(id);
                if (ev) {
                    ev.setExtendedProp('thumbSrc', url);
                }
            }
            return;
        }
        for (const ev of api.getEvents()) {
            const tid = String(ev.extendedProps['thumbnailFileId'] ?? '').trim();
            if (tid === fileId) {
                ev.setExtendedProp('thumbSrc', url);
            }
        }
    }

    private refreshCalendarEventUiStrings(): void {
        this.calMongoEntryHint = this.translate.instant('CALENDAR.MONGODB_ENTRY_HINT');
        this.calTodoListBtnHint = this.translate.instant('EVENTELEM.TODO_LIST_BUTTON_HINT');
        this.calNotesBtnHint = this.translate.instant('EVENTELEM.NOTES_BUTTON_HINT');
        this.todayBannerIdle = this.translate.instant('CALENDAR.TODAY_BANNER_IDLE');
    }

    /** @returns token to match against {@link onCalendarEventsSet} after paint. */
    private onCalendarEntriesFetchStart(): number {
        if (this.gridLoadingOffTimer !== undefined) {
            clearTimeout(this.gridLoadingOffTimer);
            this.gridLoadingOffTimer = undefined;
        }
        const token = ++this.pendingEntriesPaintToken;
        this.entriesReadyPaintToken = 0;
        this.pendingExpectedAgendaCount = -1;
        this.calendarGridLoading = true;
        this.cdr.markForCheck();
        return token;
    }

    private onCalendarEntriesFetchFailed(): void {
        if (this.gridLoadingOffTimer !== undefined) {
            clearTimeout(this.gridLoadingOffTimer);
            this.gridLoadingOffTimer = undefined;
        }
        this.pendingEntriesPaintToken = 0;
        this.entriesReadyPaintToken = 0;
        this.pendingExpectedAgendaCount = -1;
        this.calendarGridLoading = false;
        this.cdr.markForCheck();
    }

    private onCalendarEventsSet(): void {
        this.tryCompleteCalendarEntriesPaint();
    }

    private countAgendaEventsInStore(): number {
        const api = this.fullCalendar?.getApi();
        if (!api) {
            return 0;
        }
        return api.getEvents().filter(ev => {
            const kind = String(ev.extendedProps['kind'] ?? '');
            return kind === 'ACTIVITY' || kind === 'APPOINTMENT';
        }).length;
    }

    /**
     * Masque le spinner dès que les activités et RDV sont dans FullCalendar.
     * Les miniatures se remplissent ensuite, sans bloquer l’affichage.
     */
    private tryCompleteCalendarEntriesPaint(): void {
        const token = this.pendingEntriesPaintToken;
        if (token === 0 || this.entriesReadyPaintToken !== token) {
            return;
        }
        if (this.pendingExpectedAgendaCount < 0) {
            return;
        }
        if (this.countAgendaEventsInStore() !== this.pendingExpectedAgendaCount) {
            return;
        }
        this.pendingEntriesPaintToken = 0;
        this.scheduleGridLoadingOffAfterPaint();
    }

    /** Recharge uniquement les jours fériés, sans masquer ni recharger les RDV et activités. */
    onOpenAgendaToggle(): void {
        try {
            localStorage.setItem(OPENAGENDA_ENABLED_STORAGE, this.openAgendaEnabled ? '1' : '0');
        } catch {
            /* ignore */
        }
        this.refetchOpenAgendaOnly();
        this.loadTodayBanner();
    }

    onOpenAgendaCityChange(): void {
        const typed = (this.openAgendaCity || '').trim();
        if (!typed) {
            this.openAgendaCityManual = false;
            try {
                localStorage.removeItem(OPENAGENDA_CITY_STORAGE);
                localStorage.removeItem(OPENAGENDA_CITY_MANUAL_STORAGE);
            } catch {
                /* ignore */
            }
            this.applyOpenAgendaCityFromUserPosition();
            return;
        }
        this.openAgendaCity = typed;
        this.openAgendaCityManual = true;
        try {
            localStorage.setItem(OPENAGENDA_CITY_STORAGE, this.openAgendaCity);
            localStorage.setItem(OPENAGENDA_CITY_MANUAL_STORAGE, '1');
        } catch {
            /* ignore */
        }
        this.refetchOpenAgendaOnly();
        this.loadTodayBanner();
    }

    /** Village, bourg ou ville de la position actuelle, sinon Paris. */
    private applyOpenAgendaCityFromUserPosition(): void {
        this.openAgendaCitySub?.unsubscribe();
        this.openAgendaCitySub = this.positionService.getCurrentPosition().pipe(
            switchMap((pos) => {
                if (!pos) {
                    return of('');
                }
                const lang = (this.translate.currentLang || 'fr').split('-')[0];
                return this.api.geocodeReverse(pos.latitude, pos.longitude, lang).pipe(
                    map((body) => this.openAgendaLocality(body)),
                    catchError(() => of(''))
                );
            }),
            catchError(() => of('')),
            take(1)
        ).subscribe((place) => {
            if (this.openAgendaCityManual) {
                return;
            }
            const next = place || this.openAgendaCity || OPENAGENDA_CITY_FALLBACK;
            const changed = next !== this.openAgendaCity;
            this.openAgendaCity = next;
            try {
                localStorage.setItem(OPENAGENDA_CITY_STORAGE, next);
                localStorage.removeItem(OPENAGENDA_CITY_MANUAL_STORAGE);
            } catch {
                /* ignore */
            }
            this.cdr.markForCheck();
            if (changed) {
                this.refetchOpenAgendaOnly();
                this.loadTodayBanner();
            }
        });
    }

    private openAgendaLocality(body: unknown): string {
        const address = body && typeof body === 'object' && (body as { address?: unknown }).address
            && typeof (body as { address?: unknown }).address === 'object'
            ? (body as { address: Record<string, unknown> }).address
            : {};
        const keys = ['village', 'town', 'city', 'municipality', 'hamlet', 'suburb', 'locality'];
        for (const key of keys) {
            const raw = address[key];
            const value = Array.isArray(raw) ? raw[0] : raw;
            const text = String(value || '').trim().replace(/\s+/g, ' ');
            if (text && /^[\p{L}\p{N} .,'’\-]{1,80}$/u.test(text)) {
                return text;
            }
        }
        return '';
    }

    private refetchOpenAgendaOnly(): void {
        const api = this.fullCalendar?.getApi();
        if (!api) {
            return;
        }
        const source = api.getEventSourceById('pat-openagenda');
        if (source) {
            source.refetch();
            return;
        }
        api.refetchEvents();
    }

    private mapOpenAgendaToEvents(rows: OpenAgendaEvent[]): EventInput[] {
        const kindLabel = this.translate.instant('CALENDAR.KIND_OPENAGENDA');
        return (rows || []).map(row => {
            const place = [row.venue, row.city].filter(Boolean).join(' · ');
            const tooltip = [kindLabel, row.title, place, row.address, row.conditions]
                .map(value => (value || '').trim())
                .filter(Boolean)
                .join('\n');
            return {
                id: 'oa-' + row.uid,
                title: row.title,
                start: row.start,
                end: row.end,
                allDay: !!row.allDay,
                editable: false,
                backgroundColor: '#dbeafe',
                borderColor: '#2563eb',
                textColor: '#1e3a8a',
                classNames: ['pat-cal-openagenda'],
                extendedProps: {
                    kind: 'OPENAGENDA',
                    calBg: '#dbeafe',
                    calBorder: '#2563eb',
                    displayBorderLeft: '4px solid #2563eb',
                    eventTooltip: tooltip,
                    openAgendaUrl: row.url || ''
                }
            } as EventInput;
        });
    }

    private refetchPublicHolidaysOnly(): void {
        const api = this.fullCalendar?.getApi();
        if (!api) {
            return;
        }
        const source = api.getEventSourceById('pat-public-holidays');
        if (source) {
            source.refetch();
            return;
        }
        api.refetchEvents();
    }

    private scheduleGridLoadingOffAfterPaint(): void {
        const finish = () => {
            this.calendarGridLoading = false;
            this.cdr.markForCheck();
        };
        if (typeof requestAnimationFrame === 'undefined') {
            finish();
            return;
        }
        requestAnimationFrame(() => {
            requestAnimationFrame(() => {
                if (this.gridLoadingOffTimer !== undefined) {
                    clearTimeout(this.gridLoadingOffTimer);
                }
                this.gridLoadingOffTimer = setTimeout(() => {
                    this.gridLoadingOffTimer = undefined;
                    finish();
                }, 0);
            });
        });
    }

    private renderCalendarEventContent(arg: EventContentArg): { domNodes: Node[] } {
        const ev = arg.event;
        const ext = ev.extendedProps as Record<string, unknown>;
        const kind = String(ext['kind'] ?? '');

        const root = document.createElement('div');
        root.className =
            'fc-event-custom pat-cal-event-root w-100 min-w-0 px-1 rounded-1 d-flex flex-row align-items-start gap-1';
        const tooltip = String(ext['eventTooltip'] ?? ev.title ?? '').trim();
        if (tooltip) {
            root.title = tooltip;
        }
        root.style.backgroundColor = String(ext['calBg'] ?? 'transparent');
        root.style.borderLeft = String(ext['displayBorderLeft'] ?? '3px solid transparent');

        if (kind === 'APPOINTMENT') {
            const mongoIcon = document.createElement('i');
            mongoIcon.className = 'fa fa-exclamation-triangle fc-event-mongo-icon flex-shrink-0';
            mongoIcon.setAttribute('role', 'img');
            mongoIcon.title = this.calMongoEntryHint;
            mongoIcon.setAttribute('aria-label', this.calMongoEntryHint);
            root.appendChild(mongoIcon);
        } else if (kind === 'PUBLIC_HOLIDAY') {
            const flag = document.createElement('i');
            flag.className = 'fa fa-flag fc-event-holiday-icon flex-shrink-0';
            flag.setAttribute('aria-hidden', 'true');
            root.appendChild(flag);
        } else if (kind === 'OPENAGENDA') {
            const ticket = document.createElement('i');
            ticket.className = 'fa fa-ticket fc-event-holiday-icon flex-shrink-0';
            ticket.setAttribute('aria-hidden', 'true');
            root.appendChild(ticket);
        }

        const thumbSrc = String(ext['thumbSrc'] ?? '').trim();
        if (thumbSrc) {
            const img = document.createElement('img');
            img.src = thumbSrc;
            img.className = 'fc-event-thumb flex-shrink-0';
            img.alt = '';
            img.loading = 'lazy';
            img.decoding = 'async';
            img.width = 22;
            img.height = 22;
            Object.assign(img.style, {
                width: '22px',
                height: '22px',
                maxWidth: '22px',
                maxHeight: '22px',
                objectFit: 'cover',
                flexShrink: '0'
            });
            root.appendChild(img);
        } else if (kind === 'APPOINTMENT') {
            const apptIcon = document.createElement('i');
            apptIcon.className = 'fa fa-calendar-check-o fc-event-appointment-icon flex-shrink-0';
            apptIcon.setAttribute('aria-hidden', 'true');
            root.appendChild(apptIcon);
        }

        const stack = document.createElement('div');
        stack.className = 'pat-cal-event-stack flex-grow-1 min-w-0';
        const oneflow = document.createElement('div');
        oneflow.className = 'pat-cal-event-oneflow';

        const cellTime =
            String(ext['cellTimeLabel'] ?? '').trim() || (arg.timeText || '').trim();
        if (cellTime) {
            const timeEl = document.createElement('span');
            timeEl.className = 'fc-event-time text-nowrap fw-semibold';
            timeEl.textContent = cellTime;
            oneflow.appendChild(timeEl);
        }

        const body = document.createElement('span');
        body.className =
            kind === 'PUBLIC_HOLIDAY'
                ? 'pat-cal-event-body lh-sm pat-cal-event-body--holiday'
                : 'pat-cal-event-body lh-sm';
        const titleLine = document.createElement('span');
        titleLine.className = 'pat-cal-event-title-line';

        if (kind === 'PUBLIC_HOLIDAY') {
            const kindLabel = String(ext['holidayKindLabel'] ?? '').trim();
            if (kindLabel) {
                const prefix = document.createElement('span');
                prefix.className = 'pat-cal-holiday-kind-prefix text-muted me-1';
                prefix.textContent = kindLabel;
                titleLine.appendChild(prefix);
            }
            const nameSpan = document.createElement('span');
            nameSpan.className = 'pat-cal-event-holiday-name';
            nameSpan.textContent = ev.title || '';
            titleLine.appendChild(nameSpan);
        } else {
            titleLine.textContent = ev.title || '';
        }
        body.appendChild(titleLine);
        oneflow.appendChild(body);
        stack.appendChild(oneflow);
        root.appendChild(stack);

        const todoListId = String(ext['todoListId'] ?? '').trim();
        if (this.isAuthenticated() && todoListId) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className =
                'fc-event-todolist-link flex-shrink-0 ms-1 text-decoration-none bg-transparent border-0';
            btn.title = this.calTodoListBtnHint;
            btn.setAttribute('aria-label', this.calTodoListBtnHint);
            btn.dataset['todoListId'] = todoListId;
            const tasksIcon = document.createElement('i');
            tasksIcon.className = 'fa fa-tasks';
            tasksIcon.setAttribute('aria-hidden', 'true');
            btn.appendChild(tasksIcon);
            root.appendChild(btn);
        }

        const noteId = String(ext['noteId'] ?? '').trim();
        if (this.isAuthenticated() && noteId) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className =
                'fc-event-note-link flex-shrink-0 ms-1 text-decoration-none bg-transparent border-0';
            btn.title = this.calNotesBtnHint;
            btn.setAttribute('aria-label', this.calNotesBtnHint);
            btn.dataset['noteId'] = noteId;
            btn.dataset['entryId'] = String(ev.id || '');
            btn.dataset['kind'] = String(ext['kind'] ?? '');
            const noteIcon = document.createElement('i');
            noteIcon.className = 'fa fa-sticky-note';
            noteIcon.setAttribute('aria-hidden', 'true');
            btn.appendChild(noteIcon);
            root.appendChild(btn);
        }

        return { domNodes: [root] };
    }

    private onCalendarEventDidMount(arg: EventMountArg): void {
        const kind = String(arg.event.extendedProps['kind'] ?? '');
        if (kind === 'ACTIVITY' || kind === 'APPOINTMENT') {
            this.tryCompleteCalendarEntriesPaint();
        }
        const todoBtn = arg.el.querySelector('.fc-event-todolist-link') as HTMLButtonElement | null;
        if (todoBtn && todoBtn.dataset['patBound'] !== '1') {
            const listId = (todoBtn.dataset['todoListId'] || '').trim();
            if (listId) {
                todoBtn.dataset['patBound'] = '1';
                todoBtn.addEventListener('click', (e: MouseEvent) => {
                    e.stopPropagation();
                    e.preventDefault();
                    this.openTodoListOverlay(listId);
                });
            }
        }
        const noteBtn = arg.el.querySelector('.fc-event-note-link') as HTMLButtonElement | null;
        if (noteBtn && noteBtn.dataset['patBound'] !== '1') {
            const noteId = (noteBtn.dataset['noteId'] || '').trim();
            if (noteId) {
                noteBtn.dataset['patBound'] = '1';
                noteBtn.addEventListener('click', (e: MouseEvent) => {
                    e.stopPropagation();
                    e.preventDefault();
                    this.openLinkedNotes(
                        noteId,
                        noteBtn.dataset['entryId'] || arg.event.id,
                        noteBtn.dataset['kind'] || kind
                    );
                });
            }
        }
    }

    private loadFriendGroupsForCalendar(): void {
        if (!this.isAuthenticated()) {
            this.friendGroups = [];
            this.rebuildFriendGroupsSorted();
            return;
        }
        this.friendsService.getFriendGroups().subscribe({
            next: groups => {
                this.friendGroups = groups || [];
                this.rebuildFriendGroupsSorted();
                this.cdr.markForCheck();
            },
            error: () => {
                this.friendGroups = [];
                this.rebuildFriendGroupsSorted();
            }
        });
        this.membersService.getUserId({ skipGeolocation: true }).subscribe({
            next: m => {
                this.currentMemberId = (m.id || '').trim();
                this.cdr.markForCheck();
            },
            error: () => {
                this.currentMemberId = '';
            }
        });
    }

    private resetAppointmentVisibilityForm(): void {
        this.formVisibilityPreset = 'private';
        this.formVisibilityGroupIds = [];
    }

    onAppointmentVisibilityPresetChange(): void {
        if (this.formVisibilityPreset !== 'friendGroups') {
            this.formVisibilityGroupIds = [];
        }
        this.cdr.markForCheck();
    }

    onAppointmentVisibilityGroupToggle(groupId: string, checked: boolean): void {
        const id = (groupId || '').trim();
        if (!id) {
            return;
        }
        const set = new Set(this.formVisibilityGroupIds.map(x => x.trim()).filter(Boolean));
        if (checked) {
            set.add(id);
        } else {
            set.delete(id);
        }
        this.formVisibilityGroupIds = [...set];
        this.cdr.markForCheck();
    }

    appointmentVisibilityGroupChecked(groupId: string | undefined): boolean {
        const id = (groupId || '').trim();
        return id.length > 0 && this.formVisibilityGroupIds.some(x => x.trim() === id);
    }

    private syncVisibilityFormFromExtendedProps(ext: Record<string, unknown>): void {
        const vis = String(ext['visibility'] ?? '').trim();
        const fgId = String(ext['friendGroupId'] ?? '').trim();
        const fgIds = ext['friendGroupIds'] as string[] | undefined;
        if (!vis || vis === 'private') {
            this.resetAppointmentVisibilityForm();
            return;
        }
        if (vis === 'public') {
            this.formVisibilityPreset = 'public';
            this.formVisibilityGroupIds = [];
            return;
        }
        if (vis === 'friends') {
            this.formVisibilityPreset = 'friends';
            this.formVisibilityGroupIds = [];
            return;
        }
        if (vis === 'friendGroups') {
            const ids = this.normalizeAppointmentGroupIdList(fgIds);
            this.formVisibilityPreset = 'friendGroups';
            this.formVisibilityGroupIds = ids.length > 0 ? ids : fgId ? [fgId] : [];
            return;
        }
        if (fgId) {
            this.formVisibilityPreset = 'friendGroups';
            this.formVisibilityGroupIds = [fgId];
            return;
        }
        const byName = this.friendGroups.find(g => g.name === vis);
        if (byName?.id) {
            this.formVisibilityPreset = 'friendGroups';
            this.formVisibilityGroupIds = [byName.id];
            return;
        }
        this.resetAppointmentVisibilityForm();
    }

    private buildAppointmentVisibilityPayload(): Pick<
        CalendarAppointmentPayload,
        'visibility' | 'friendGroupId' | 'friendGroupIds'
    > {
        const preset = this.formVisibilityPreset;
        if (preset === 'public' || preset === 'private' || preset === 'friends') {
            return { visibility: preset, friendGroupId: null, friendGroupIds: null };
        }
        if (preset === 'friendGroups') {
            const known = this.knownFriendGroupIdsForPayload(this.formVisibilityGroupIds);
            if (known.length === 0) {
                return { visibility: 'private', friendGroupId: null, friendGroupIds: null };
            }
            return {
                visibility: 'friendGroups',
                friendGroupId: known[0],
                friendGroupIds: known
            };
        }
        return { visibility: 'private', friendGroupId: null, friendGroupIds: null };
    }

    appointmentVisibilityReadOnlyLabel(): string {
        const preset = this.formVisibilityPreset;
        if (preset === 'public') {
            return this.translate.instant('EVENTCREATION.PUBLIC');
        }
        if (preset === 'private') {
            return this.translate.instant('EVENTCREATION.PRIVATE');
        }
        if (preset === 'friends') {
            return this.translate.instant('EVENTCREATION.FRIENDS');
        }
        if (preset === 'friendGroups') {
            const names = this.formVisibilityGroupIds
                .map(id => this.friendGroups.find(x => x.id === id)?.name)
                .filter((n): n is string => !!(n || '').trim());
            if (names.length === 0) {
                return this.translate.instant('CALENDAR.VISIBILITY_GROUP_FALLBACK');
            }
            return names.join(', ');
        }
        return this.translate.instant('EVENTCREATION.PRIVATE');
    }

    private normalizeAppointmentGroupIdList(raw: string[] | undefined | null): string[] {
        if (!raw || raw.length === 0) {
            return [];
        }
        const out: string[] = [];
        const seen = new Set<string>();
        for (const x of raw) {
            const id = String(x ?? '').trim();
            if (id && !seen.has(id)) {
                seen.add(id);
                out.push(id);
            }
        }
        return out;
    }

    /** Ids connus (chargés dans {@code friendGroups}), ordre stable pour l’API. */
    private knownFriendGroupIdsForPayload(ids: string[]): string[] {
        const known = new Set(this.friendGroups.map(g => (g.id || '').trim()).filter(Boolean));
        const picked = ids.map(x => x.trim()).filter(id => id && known.has(id));
        const order = new Map(this.friendGroupsSorted.map((g, i) => [(g.id || '').trim(), i]));
        return [...new Set(picked)].sort((a, b) => (order.get(a) ?? 999) - (order.get(b) ?? 999));
    }

    private toDatetimeLocal(d: Date): string {
        const pad = (n: number) => (n < 10 ? '0' + n : '' + n);
        return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
    }

    get sortedSkins(): MediaSkinId[] {
        const pinned = new Set<string>([...this.illusionSkins, ...this.sceneSkins, 'standard', 'standard2']);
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
        this.skinLoadSub = this.api.saveRadioSkin(skin).pipe(catchError(() => of(null))).subscribe();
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
        this.skinLoadSub = this.api.getRadioSkin().pipe(catchError(() => of(null))).subscribe((remote) => {
            if (this.skinChosen) {
                return;
            }
            const next = mediaSkinAfterAccountLoad(remote);
            if (next.skin) {
                this.radioSkin = next.skin;
                writeMediaSkin(next.skin, false);
                if (next.keepLocal) {
                    this.api.saveRadioSkin(next.skin).pipe(catchError(() => of(null))).subscribe();
                }
            } else if (local) {
                writeMediaSkin(local, false);
                this.api.saveRadioSkin(local).pipe(catchError(() => of(null))).subscribe();
            }
            this.cdr.markForCheck();
        });
    }
}
