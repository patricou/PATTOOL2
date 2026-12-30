import { Component, OnDestroy, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { HttpClient, HttpHeaders } from '@angular/common/http';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { from, Subscription, timer } from 'rxjs';
import { switchMap } from 'rxjs/operators';
import { KeycloakService } from '../keycloak/keycloak.service';
import { environment } from '../../environments/environment';
import { APP_VERSION } from '../../environments/app-version';
import { PattoolAsciiComponent } from '../shared/pattool-ascii/pattool-ascii.component';
import { MondeSkinPickerComponent } from '../shared/monde-skin-picker.component';
import { MondeSkinController } from '../shared/monde-skin.controller';
import { MONDE_SKIN_HOST } from '../shared/monde-skin-host';

interface ServerLogFile {
  id: string;
  fileName: string;
  missing?: boolean;
  error?: string;
  modifiedAt?: string | null;
  lines: string[];
}

interface ServerLogsResponse {
  success?: boolean;
  message?: string;
  startedAt?: string;
  directory?: string;
  logs?: ServerLogFile[];
}

@Component({
  selector: 'app-server-logs',
  standalone: true,
  imports: [MondeSkinPickerComponent, CommonModule, TranslateModule, PattoolAsciiComponent],
  templateUrl: './server-logs.component.html',
  styleUrls: ['./server-logs.component.css'],
  host: { ...MONDE_SKIN_HOST, class: 'pat-skin-host pat-family-page' }
})
export class ServerLogsComponent implements OnInit, OnDestroy {
  readonly skin = new MondeSkinController();
  readonly appVersion = APP_VERSION;
  readonly logOrder = ['startup', 'restart', 'spring'];

  logs: ServerLogFile[] = [];
  startedAtLabel = '';
  restartCaption = '';
  directory = '';
  loading = false;
  error = '';
  selectedId = 'spring';
  newestFirst = true;
  filterText = '';

  private startedAtIso = '';
  private refreshSub: Subscription | null = null;
  private langSub: Subscription | null = null;

  constructor(
    private readonly http: HttpClient,
    private readonly keycloak: KeycloakService,
    private readonly translate: TranslateService
  ) {}

  ngOnInit(): void {
    this.skin.start();
    this.load();
    this.refreshSub = timer(10000, 10000).subscribe(() => this.load(false));
    this.langSub = this.translate.onLangChange.subscribe(() => this.paintRestart());
  }

  ngOnDestroy(): void {
    this.skin.stop();
    this.refreshSub?.unsubscribe();
    this.langSub?.unsubscribe();
  }

  load(showSpinner = true): void {
    if (showSpinner) {
      this.loading = true;
    }
    from(this.keycloak.getToken()).pipe(
      switchMap((token: string) => {
        const headers = new HttpHeaders({
          Accept: 'application/json',
          Authorization: 'Bearer ' + token
        });
        return this.http.get<ServerLogsResponse>(environment.API_URL + 'system/logs', { headers });
      })
    ).subscribe({
      next: (body) => {
        this.loading = false;
        this.error = '';
        this.paintRestart(body.startedAt || '');
        this.directory = body.directory || '';
        const byId = new Map((body.logs || []).map((log) => [log.id, log]));
        this.logs = this.logOrder
          .map((id) => byId.get(id))
          .filter((log): log is ServerLogFile => !!log);
      },
      error: (err: { status?: number; error?: { message?: string } }) => {
        this.loading = false;
        const status = err?.status;
        const serverMessage = err?.error?.message;
        if (status === 403) {
          this.error = this.translate.instant('LOGS.FORBIDDEN');
        } else if (serverMessage) {
          this.error = serverMessage;
        } else {
          this.error = this.translate.instant('LOGS.ERROR') + (status ? ' (' + status + ')' : '');
        }
      }
    });
  }

  get selectedLog(): ServerLogFile | undefined {
    return this.logs.find((log) => log.id === this.selectedId);
  }

  selectLog(id: string): void {
    this.selectedId = id;
  }

  setSort(value: string): void {
    this.newestFirst = value !== 'asc';
  }

  setFilter(value: string): void {
    this.filterText = value;
  }

  /** Lines of the open log, grouped so a stack trace stays with its first line, then filtered by words. */
  get shownLines(): string[] {
    return this.selectedLog ? this.sortedLines(this.selectedLog.lines) : [];
  }

  sortedLines(lines: string[]): string[] {
    const words = this.filterWords();
    const entries = this.logEntries(lines).filter((entry) => this.entryMatches(entry.lines, words));
    const preamble = entries.filter((entry) => entry.time === null);
    const dated = entries.filter((entry) => entry.time !== null);
    dated.sort((a, b) => {
      const diff = (a.time as number) - (b.time as number);
      if (diff !== 0) {
        return this.newestFirst ? -diff : diff;
      }
      return this.newestFirst ? b.index - a.index : a.index - b.index;
    });
    // The preamble is the tail of an event cut off at the start of the window.
    // It is older than every dated line, so it sits at the old end of the sort.
    const ordered = this.newestFirst ? [...dated, ...preamble] : [...preamble, ...dated];
    return ordered.reduce((all, entry) => all.concat(entry.lines), [] as string[]);
  }

  private logEntries(lines: string[]): { time: number | null; index: number; lines: string[] }[] {
    const entries: { time: number | null; index: number; lines: string[] }[] = [];
    lines.forEach((line, index) => {
      const time = this.timeValue(line);
      const current = entries[entries.length - 1];
      if (time === null && current) {
        current.lines.push(line);
        return;
      }
      entries.push({ time, index, lines: [line] });
    });
    return entries;
  }

  private filterWords(): string[] {
    return this.filterText.toLowerCase().split(/\s+/).map((word) => word.trim()).filter((word) => word.length > 0);
  }

  private entryMatches(lines: string[], words: string[]): boolean {
    if (!words.length) {
      return true;
    }
    const text = lines.join('\n').toLowerCase();
    return words.every((word) => text.includes(word));
  }

  titleFor(id: string): string {
    return this.translate.instant('LOGS.FILES.' + id.toUpperCase());
  }

  lineClass(line: string): string {
    const text = line.toUpperCase();
    if (/\b(ERROR|ERREUR|SEVERE|EXCEPTION|FAILED|STOP-FAILED)\b/.test(text)) {
      return 'is-error';
    }
    if (/\b(WARN|WARNING|ATTENTION)\b/.test(text)) {
      return 'is-warn';
    }
    if (/\b(DEBUG|TRACE)\b/.test(text)) {
      return 'is-debug';
    }
    if (/\b(INFO|DEMARRAGE|DEMARRE|STARTED|ACTIF|PRET|OUVERT)\b/.test(text)) {
      return 'is-info';
    }
    return 'is-plain';
  }

  timestampOf(line: string): string {
    const match = line.match(/^(\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(?:[.,]\d+)?)\s*(.*)$/);
    return match ? match[1] : '';
  }

  messageOf(line: string): string {
    const match = line.match(/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(?:[.,]\d+)?\s*(.*)$/);
    return match ? match[1] : line;
  }

  private timeValue(line: string): number | null {
    const match = line.match(/^(\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(?:[.,]\d+)?(?:Z|[+-]\d{2}:?\d{2})?)/);
    if (!match) {
      return null;
    }
    const parsed = Date.parse(match[1].replace(' ', 'T').replace(',', '.'));
    return Number.isNaN(parsed) ? null : parsed;
  }

  private paintRestart(iso?: string): void {
    if (iso !== undefined) {
      this.startedAtIso = iso;
    }
    if (!this.startedAtIso) {
      this.startedAtLabel = '';
      this.restartCaption = '';
      return;
    }
    this.startedAtLabel = this.formatWhen(this.startedAtIso);
    const when = new Intl.DateTimeFormat(this.localeTag(), {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      hour: '2-digit',
      minute: '2-digit'
    }).format(new Date(this.startedAtIso));
    this.restartCaption = this.translate.instant('LOGS.RESTARTED', { when });
  }

  private localeTag(): string {
    const lang = (this.translate.currentLang || this.translate.getDefaultLang() || 'fr').toLowerCase();
    const map: Record<string, string> = {
      fr: 'fr-FR',
      en: 'en-GB',
      de: 'de-DE',
      es: 'es-ES',
      it: 'it-IT',
      ar: 'ar',
      cn: 'zh-CN',
      jp: 'ja-JP',
      ru: 'ru-RU',
      he: 'he',
      el: 'el-GR',
      in: 'hi-IN'
    };
    return map[lang] || lang;
  }

  private formatWhen(iso: string): string {
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) {
      return iso;
    }
    const lang = this.translate.currentLang || 'fr';
    return date.toLocaleString(lang, { dateStyle: 'medium', timeStyle: 'medium' });
  }
}
