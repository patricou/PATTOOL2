import { MEDIA_SKIN_IDS, MediaSkinId, readMediaSkin, writeMediaSkin, mediaSkinAfterAccountLoad } from '../services/media-skin';
import { ApiService } from '../services/api.service';
import { ChangeDetectionStrategy, ChangeDetectorRef, Component, HostListener, OnDestroy, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { forkJoin, of, Subscription } from 'rxjs';
import { take, catchError } from 'rxjs/operators';
import { NavigationButtonsModule } from '../shared/navigation-buttons/navigation-buttons.module';
import { MembersService } from '../services/members.service';
import { Member } from '../model/member';
import { IotProxyService } from '../services/iot-proxy.service';
import { IotProxyServerSettings, IotProxyTarget } from '../model/iot-proxy-target';

/** Sortable table columns (proxy list). */
export type IotProxySortKey = 'description' | 'publicSlug' | 'upstreamBaseUrl' | 'owner' | 'creationDate';

/** Merges API response into {@link IotProxyComponent#rows} (or triggers reload if id missing). */
function applySavedIotProxyRow(
    host: { rows: IotProxyTarget[]; reload(): void },
    saved: IotProxyTarget | undefined,
    asNew?: boolean
): void {
    if (!saved?.id) {
        host.reload();
        return;
    }
    const list = [...host.rows];
    const idx = list.findIndex((r) => r.id === saved.id);
    if (idx >= 0) {
        list[idx] = saved;
    } else if (asNew) {
        list.unshift(saved);
    } else {
        list.push(saved);
    }
    host.rows = list;
}

@Component({
    selector: 'app-iot-proxy',
    standalone: true,
    templateUrl: './iot-proxy.component.html',
    styleUrls: ['./iot-proxy.component.css'],
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [CommonModule, FormsModule, TranslateModule, NavigationButtonsModule],
    host: {
    class: 'pat-skin-host pat-family-maison',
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
  }
})
export class IotProxyComponent implements OnInit, OnDestroy {

    radioSkin: MediaSkinId = readMediaSkin() ?? 'classic';
    skinMenuOpen = false;
    readonly illusionSkins: readonly MediaSkinId[] = [
        'kanizsa', 'cafewall', 'penrose', 'scintille', 'barber',
        'ebbinghaus', 'zollner', 'necker', 'ouchi', 'ehrenstein'
    ];
    readonly sceneSkins: readonly MediaSkinId[] = ['atelier', 'glacier', 'encre', 'chaux', 'abysse'];
    readonly standardSkins = ['standard', 'standard2'] as const;
    private skinChosen = false;
    private skinLoadSub?: Subscription;

    user: Member = this.membersService.getUser();
    rows: IotProxyTarget[] = [];
    /** Filtered + sorted view; updated explicitly to avoid re-sorting on every change-detection pass. */
    displayRows: IotProxyTarget[] = [];
    isLoading = false;
    errorMessage = '';
    showEditor = false;
    isEditMode = false;
    editing: IotProxyTarget = {};
    confirmDeleteId: string | null = null;
    /** Optional path after device base when opening in browser (e.g. index.html). */
    openPathExtra = '';
    /** Filters the table by description or upstream URL (host / IP). */
    listFilter = '';

    /** Loaded from server `/iot-proxies/server-settings`; null until success or on error. */
    serverSettings: IotProxyServerSettings | null = null;

    showServerSettingsModal = false;
    sortColumn: IotProxySortKey = 'description';
    sortDirection: 'asc' | 'desc' = 'asc';

    constructor(
        private iotProxyService: IotProxyService,
        private membersService: MembersService,
        private route: ActivatedRoute,
        private router: Router,
        private cdr: ChangeDetectorRef,
        private api: ApiService,
        private translate: TranslateService
    ) {}

    ngOnInit(): void {
        this.restoreSkin();
        window.addEventListener('patradiolook', this.onSharedSkin);
        this.reload();
        this.route.queryParamMap.pipe(take(1)).subscribe((q) => {
            if (q.get('new') !== '1') {
                return;
            }
            const upstream = (q.get('upstream') || '').trim();
            const desc = (q.get('desc') || '').trim();
            this.openCreatePrefill(upstream, desc);
            this.router.navigate([], { relativeTo: this.route, queryParams: {}, replaceUrl: true });
            this.cdr.markForCheck();
        });
    }

    ngOnDestroy(): void {
        window.removeEventListener('patradiolook', this.onSharedSkin);
        this.skinLoadSub?.unsubscribe();
    }

    reload(): void {
        this.isLoading = true;
        this.errorMessage = '';
        this.cdr.markForCheck();
        forkJoin({
            rows: this.iotProxyService.list(this.user?.id),
            settings: this.iotProxyService.getServerSettings(this.user?.id)
        }).subscribe({
            next: ({ rows, settings }) => {
                this.rows = rows || [];
                this.serverSettings = this.parseServerSettings(settings);
                this.refreshDisplayRows();
                this.isLoading = false;
                this.cdr.markForCheck();
            },
            error: err => {
                console.error(err);
                this.errorMessage = err?.message || String(err?.statusText || '');
                this.isLoading = false;
                this.serverSettings = null;
                this.cdr.markForCheck();
            }
        });
    }

    closeServerSettingsModal(): void {
        this.showServerSettingsModal = false;
        this.cdr.markForCheck();
    }

    openServerSettingsModal(): void {
        this.showServerSettingsModal = true;
        this.cdr.markForCheck();
    }

    onListFilterChange(value: string): void {
        this.listFilter = value;
        this.refreshDisplayRows();
        this.cdr.markForCheck();
    }

    trackByRowId(_index: number, row: IotProxyTarget): string {
        return row.id ?? row.publicSlug ?? String(_index);
    }

    formatBytes(bytes: number): string {
        if (!Number.isFinite(bytes) || bytes < 0) {
            return '\u2014';
        }
        if (bytes >= 1073741824) {
            return (bytes / 1073741824).toFixed(2) + ' GiB';
        }
        if (bytes >= 1048576) {
            return (bytes / 1048576).toFixed(1) + ' MiB';
        }
        if (bytes >= 1024) {
            return (bytes / 1024).toFixed(1) + ' KiB';
        }
        return String(Math.round(bytes)) + ' B';
    }

    private parseServerSettings(raw: unknown): IotProxyServerSettings | null {
        if (!raw || typeof raw !== 'object') {
            return null;
        }
        const o = raw as Record<string, unknown>;
        const num = (k: string): number | null => {
            const v = o[k];
            return typeof v === 'number' && Number.isFinite(v) ? v : null;
        };
        const ttl = num('openTokenValiditySeconds');
        const maxRsp = num('maxResponseBytes');
        const maxReq = num('maxRequestBodyBytes');
        const maxRew = num('maxRewriteBodyBytes');
        const hops = num('redirectMaxHops');
        const maxUrl = num('maxUpstreamUrlCharacters');
        const conn = num('connectTimeoutMillis');
        const read = num('readTimeoutMillis');
        if (ttl === null || maxRsp === null || maxReq === null || maxRew === null || hops === null
            || maxUrl === null || conn === null || read === null) {
            return null;
        }
        const exp = o['openTokenExplicitSecretConfigured'];
        if (typeof exp !== 'boolean') {
            return null;
        }
        return {
            openTokenValiditySeconds: ttl,
            openTokenExplicitSecretConfigured: exp,
            maxResponseBytes: maxRsp,
            maxRequestBodyBytes: maxReq,
            maxRewriteBodyBytes: maxRew,
            redirectMaxHops: hops,
            maxUpstreamUrlCharacters: maxUrl,
            connectTimeoutMillis: conn,
            readTimeoutMillis: read
        };
    }

    private refreshDisplayRows(): void {
        const needle = (this.listFilter ?? '').trim().toLowerCase();
        const base = needle
            ? this.rows.filter((r) => this.rowMatchesDescriptionOrUpstream(r, needle))
            : this.rows;
        if (base.length === 0) {
            this.displayRows = base;
            return;
        }
        const key = this.sortColumn;
        const mul = this.sortDirection === 'asc' ? 1 : -1;
        this.displayRows = [...base].sort((a, b) => mul * this.compareRowFields(a, b, key));
    }

    private rowMatchesDescriptionOrUpstream(row: IotProxyTarget, needleLower: string): boolean {
        const desc = (row.description ?? '').toLowerCase();
        const url = (row.upstreamBaseUrl ?? '').toLowerCase();
        const proxied = this.proxiedForwardUrlPrefix(row).toLowerCase();
        return desc.includes(needleLower) || url.includes(needleLower) || proxied.includes(needleLower);
    }

    /** Public forward URL prefix (same path as relay; token query appended only when opening). */
    proxiedForwardUrlPrefix(row: IotProxyTarget): string {
        const slug = (row.publicSlug ?? '').trim();
        if (!slug) {
            return '';
        }
        const relative = `/api/iot-proxies/forward/${slug}/`;
        return this.iotProxyService.resolveBackendAbsoluteUrl(relative);
    }

    toggleSort(key: IotProxySortKey): void {
        if (this.sortColumn === key) {
            this.sortDirection = this.sortDirection === 'asc' ? 'desc' : 'asc';
        } else {
            this.sortColumn = key;
            this.sortDirection = 'asc';
        }
        this.refreshDisplayRows();
        this.cdr.markForCheck();
    }

    sortIconClass(key: IotProxySortKey): string {
        if (this.sortColumn !== key) {
            return 'fa-sort text-muted';
        }
        return this.sortDirection === 'asc' ? 'fa-sort-up' : 'fa-sort-down';
    }

    ariaSort(key: IotProxySortKey): 'ascending' | 'descending' | 'none' {
        if (this.sortColumn !== key) {
            return 'none';
        }
        return this.sortDirection === 'asc' ? 'ascending' : 'descending';
    }

    private compareRowFields(a: IotProxyTarget, b: IotProxyTarget, key: IotProxySortKey): number {
        if (key === 'creationDate') {
            return this.parseDateMs(a.creationDate) - this.parseDateMs(b.creationDate);
        }
        if (key === 'description') {
            const da = (a.description ?? '').trim();
            const db = (b.description ?? '').trim();
            if (!da && !db) {
                return 0;
            }
            if (!da) {
                return 1;
            }
            if (!db) {
                return -1;
            }
            return da.localeCompare(db, undefined, { sensitivity: 'base', numeric: true });
        }
        const sa = this.fieldStr(a, key);
        const sb = this.fieldStr(b, key);
        return sa.localeCompare(sb, undefined, { sensitivity: 'base', numeric: true });
    }

    private fieldStr(row: IotProxyTarget, key: Exclude<IotProxySortKey, 'creationDate'>): string {
        const v = row[key];
        return v === null || v === undefined ? '' : String(v).trim();
    }

    private parseDateMs(value: unknown): number {
        if (value === null || value === undefined || value === '') {
            return 0;
        }
        const t = new Date(String(value)).getTime();
        return Number.isFinite(t) ? t : 0;
    }

    openCreate(): void {
        this.openCreatePrefill('', '');
    }

    /** Opens “add proxy” with optional fields (e.g. from cameras page query params). */
    openCreatePrefill(upstreamBaseUrl: string, description: string): void {
        this.editing = {
            upstreamBaseUrl: upstreamBaseUrl || '',
            description: description || ''
        };
        this.isEditMode = false;
        this.showEditor = true;
    }

    openEdit(row: IotProxyTarget): void {
        this.editing = {
            id: row.id,
            publicSlug: row.publicSlug,
            description: row.description,
            upstreamBaseUrl: row.upstreamBaseUrl,
            upstreamUsername: row.upstreamUsername,
            upstreamPassword: '',
            hasUpstreamPassword: row.hasUpstreamPassword,
            owner: row.owner,
            creationDate: row.creationDate
        };
        this.isEditMode = true;
        this.showEditor = true;
    }

    closeEditor(): void {
        this.showEditor = false;
        this.confirmDeleteId = null;
    }

    save(): void {
        const payload = { ...this.editing };
        if (!this.editing.upstreamBaseUrl?.trim()) {
            this.errorMessage = 'upstream required';
            this.cdr.markForCheck();
            return;
        }
        if (this.isEditMode && this.editing.id) {
            const withoutPwd =
                !(this.editing.upstreamPassword !== undefined &&
                    String(this.editing.upstreamPassword).length > 0);
            if (withoutPwd) {
                delete payload.upstreamPassword;
            }
            this.iotProxyService.update(this.editing.id, payload, this.user?.id).subscribe({
                next: (saved) => {
                    applySavedIotProxyRow(this, saved);
                    this.refreshDisplayRows();
                    this.closeEditor();
                    this.cdr.markForCheck();
                },
                error: err => this.captureErr(err)
            });
            return;
        }
        delete payload.publicSlug;
        this.iotProxyService.create(payload, this.user?.id).subscribe({
            next: (saved) => {
                applySavedIotProxyRow(this, saved, true);
                this.refreshDisplayRows();
                this.closeEditor();
                this.cdr.markForCheck();
            },
            error: err => this.captureErr(err)
        });
    }

    askDelete(row: IotProxyTarget): void {
        if (!row?.id) {
            return;
        }
        this.confirmDeleteId = this.confirmDeleteId === row.id ? null : row.id;
        this.cdr.markForCheck();
    }

    deleteRow(row: IotProxyTarget): void {
        if (!row?.id) {
            return;
        }
        this.iotProxyService.delete(row.id, this.user?.id).subscribe({
            next: () => {
                this.confirmDeleteId = null;
                this.rows = this.rows.filter((r) => r.id !== row.id);
                this.refreshDisplayRows();
                this.cdr.markForCheck();
            },
            error: err => this.captureErr(err)
        });
    }

    openInBrowser(row: IotProxyTarget): void {
        if (!row.publicSlug) {
            return;
        }
        const path = this.openPathExtra?.trim() ? this.openPathExtra.trim() : undefined;
        this.iotProxyService.mintBrowserOpenUrl(row.publicSlug, path, this.user?.id).subscribe({
            next: res => {
                const abs = this.iotProxyService.resolveBackendAbsoluteUrl(res.relativeUrlWithQuery);
                window.open(abs, '_blank', 'noopener,noreferrer');
            },
            error: err => this.captureErr(err)
        });
    }

    private captureErr(err: unknown): void {
        console.error(err);
        let msg = 'Error';
        if (err && typeof err === 'object' && 'error' in err) {
            const e = (err as { error?: Record<string, string> }).error;
            if (e && typeof e['error'] === 'string') {
                msg = e['error'];
            }
        } else if (err && typeof err === 'object' && 'statusText' in err) {
            msg = String((err as { statusText?: string }).statusText);
        }
        this.errorMessage = msg;
        this.cdr.markForCheck();
    }

    formatDate(value: unknown): string {
        if (value === null || value === undefined || value === '') {
            return '—';
        }
        try {
            return new Date(String(value)).toLocaleString();
        } catch {
            return String(value);
        }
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
