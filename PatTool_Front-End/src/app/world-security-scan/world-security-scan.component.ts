import { MEDIA_SKIN_IDS, MediaSkinId, readMediaSkin, writeMediaSkin, mediaSkinAfterAccountLoad } from '../services/media-skin';
import { ChangeDetectorRef, Component, HostListener, OnDestroy, OnInit, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HttpErrorResponse } from '@angular/common/http';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { EMPTY, of, Subscription } from 'rxjs';
import { finalize, catchError } from 'rxjs/operators';
import {
  ApiService,
  PassiveCheckRow,
  PassiveProbeResponse,
  SecurityAwarenessLinksDto
} from '../services/api.service';

/**
 * Onglet « Scan sécurité » : sensibilisation PatTool, périmètre autorisé, et sonde HTTP pilotée par le backend.
 * Les résultats de la sonde sont des indicateurs (en-têtes, TLS, fichiers bien connus), pas un rapport de pentest.
 */
@Component({
  selector: 'app-world-security-scan',
  standalone: true,
  imports: [CommonModule, FormsModule, TranslateModule],
  templateUrl: './world-security-scan.component.html',
  styleUrls: ['./world-security-scan.component.css'],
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
export class WorldSecurityScanComponent implements OnInit, OnDestroy {
  private readonly api = inject(ApiService);
  private readonly translate = inject(TranslateService);
  private readonly cdr = inject(ChangeDetectorRef);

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

  activeTab: 'pattool' | 'edu' | 'scope' | 'probe' = 'pattool';

  serverLinks: SecurityAwarenessLinksDto | null = null;
  linksLoading = false;
  linksError = false;

  scopeOrganization = '';
  scopeContact = '';
  scopeDomains = '';
  scopeNotes = '';
  scopeValidUntil = '';
  scopeAuthorized = false;

  copyFeedback: 'ok' | 'fail' | null = null;

  /** État du sous-onglet « Sonde passive » : URL cible, case mandat, case contrôles actifs (OPTIONS / TRACE / robots.txt). */
  probeTargetUrl = '';
  probeAuthConfirmed = false;
  probeIncludeActive = false;
  probeRunning = false;
  probeErrorMsg: string | null = null;
  probeResult: PassiveProbeResponse | null = null;

  ngOnInit(): void {
    this.restoreSkin();
    window.addEventListener('patradiolook', this.onSharedSkin);
    this.linksLoading = true;
    this.linksError = false;
    this.api
      .getSecurityAwarenessLinks()
      .pipe(
        catchError(() => {
          this.linksError = true;
          return of(null as SecurityAwarenessLinksDto | null);
        }),
        finalize(() => {
          this.linksLoading = false;
        })
      )
      .subscribe((dto) => {
        this.serverLinks = dto;
      });
  }

  ngOnDestroy(): void {
    window.removeEventListener('patradiolook', this.onSharedSkin);
    this.skinLoadSub?.unsubscribe();
  }

  setTab(tab: 'pattool' | 'edu' | 'scope' | 'probe'): void {
    this.activeTab = tab;
  }

  resetScopeForm(): void {
    this.scopeOrganization = '';
    this.scopeContact = '';
    this.scopeDomains = '';
    this.scopeNotes = '';
    this.scopeValidUntil = '';
    this.scopeAuthorized = false;
    this.copyFeedback = null;
  }

  async copyManifest(): Promise<void> {
    this.copyFeedback = null;
    if (!this.scopeAuthorized) {
      this.copyFeedback = 'fail';
      return;
    }
    const title = this.translate.instant('WORLD_SECURITY_SCAN.MANIFEST_DOC_TITLE');
    const lines = [
      `# ${title}`,
      '',
      `**${this.translate.instant('WORLD_SECURITY_SCAN.SCOPE_ORG')}:** ${this.scopeOrganization.trim() || '—'}`,
      `**${this.translate.instant('WORLD_SECURITY_SCAN.SCOPE_CONTACT')}:** ${this.scopeContact.trim() || '—'}`,
      `**${this.translate.instant('WORLD_SECURITY_SCAN.SCOPE_UNTIL')}:** ${this.scopeValidUntil.trim() || '—'}`,
      '',
      `## ${this.translate.instant('WORLD_SECURITY_SCAN.SCOPE_DOMAINS')}`,
      this.scopeDomains.trim() || '—',
      '',
      `## ${this.translate.instant('WORLD_SECURITY_SCAN.SCOPE_NOTES')}`,
      this.scopeNotes.trim() || '—',
      '',
      this.translate.instant('WORLD_SECURITY_SCAN.MANIFEST_FOOTER'),
      ''
    ];
    const text = lines.join('\n');
    try {
      await navigator.clipboard.writeText(text);
      this.copyFeedback = 'ok';
    } catch {
      this.copyFeedback = 'fail';
    }
  }

  openExternal(url: string): void {
    window.open(url, '_blank', 'noopener,noreferrer');
  }

  /** Appelle ApiService.passiveSiteProbe : contrôles passifs systématiques ; si probeIncludeActive, aussi OPTIONS, TRACE et GET /robots.txt côté serveur. */
  runPassiveProbe(): void {
    this.probeErrorMsg = null;
    this.probeResult = null;
    const url = this.probeTargetUrl.trim();
    if (!url || !this.probeAuthConfirmed) {
      this.probeErrorMsg = this.translate.instant('WORLD_SECURITY_SCAN.PROBE_NEED_AUTH_URL');
      return;
    }
    this.probeRunning = true;
    this.api
      .passiveSiteProbe({
        targetUrl: url,
        authorizationConfirmed: true,
        includeActiveChecks: this.probeIncludeActive
      })
      .pipe(
        catchError((err: unknown) => {
          this.probeErrorMsg = this.formatProbeHttpError(err);
          return EMPTY;
        }),
        finalize(() => {
          this.probeRunning = false;
        })
      )
      .subscribe((res) => {
        this.probeResult = res;
      });
  }

  private formatProbeHttpError(err: unknown): string {
    if (err instanceof HttpErrorResponse) {
      const body = err.error;
      if (typeof body === 'string' && body.trim()) {
        return body.trim();
      }
      if (body && typeof body === 'object' && 'message' in body && typeof (body as { message: unknown }).message === 'string') {
        return String((body as { message: string }).message);
      }
    }
    return this.translate.instant('WORLD_SECURITY_SCAN.PROBE_HTTP_ERROR');
  }

  checkLabel(row: PassiveCheckRow): string {
    const key = 'WORLD_SECURITY_SCAN.PROBE_ID_' + row.id;
    const t = this.translate.instant(key);
    return t !== key ? t : row.id;
  }

  severityLabel(sev: string): string {
    const u = (sev || '').toUpperCase();
    const key = 'WORLD_SECURITY_SCAN.PROBE_SEVERITY_' + u;
    const t = this.translate.instant(key);
    return t !== key ? t : u;
  }

  severityBadgeClass(sev: string): string {
    switch ((sev || '').toUpperCase()) {
      case 'PASS':
        return 'badge rounded-pill text-bg-success';
      case 'WARN':
        return 'badge rounded-pill text-bg-warning text-dark';
      case 'FAIL':
        return 'badge rounded-pill text-bg-danger';
      case 'INFO':
        return 'badge rounded-pill text-bg-info text-dark';
      case 'ERROR':
        return 'badge rounded-pill text-bg-secondary';
      default:
        return 'badge rounded-pill text-bg-light text-dark';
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
