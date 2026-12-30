import { Component, ElementRef, HostListener, OnDestroy, OnInit, ViewChild } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { DomSanitizer, SafeResourceUrl } from '@angular/platform-browser';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { of, Subscription } from 'rxjs';
import { catchError } from 'rxjs/operators';

import {
  ApiService,
  TelegramChat,
  TelegramEmbed,
  TelegramInbox,
  TelegramMessage,
  TelegramStatus
} from '../services/api.service';
import { isMediaSkin, MEDIA_SKIN_IDS, MediaSkinId, readMediaSkin, writeMediaSkin, mediaSkinAfterAccountLoad } from '../services/media-skin';

const TG_ILLUSION_SKINS: readonly MediaSkinId[] = [
  'kanizsa', 'cafewall', 'penrose', 'scintille', 'barber',
  'ebbinghaus', 'zollner', 'necker', 'ouchi', 'ehrenstein'
];

const TG_SCENE_SKINS: readonly MediaSkinId[] = [
  'atelier', 'glacier', 'encre', 'chaux', 'abysse'
];

@Component({
  selector: 'app-telegram-watcher',
  standalone: true,
  imports: [CommonModule, FormsModule, TranslateModule],
  templateUrl: './telegram-watcher.component.html',
  styleUrls: ['./telegram-watcher.component.css'],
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
  }
})
export class TelegramWatcherComponent implements OnInit, OnDestroy {
  radioSkin: MediaSkinId = readMediaSkin() ?? 'classic';
  skinMenuOpen = false;
  readonly illusionSkins = TG_ILLUSION_SKINS;
  readonly sceneSkins = TG_SCENE_SKINS;
  readonly standardSkins = ['standard', 'standard2'] as const;
  private skinChosen = false;
  private skinLoadSub?: Subscription;
  status: TelegramStatus | null = null;
  chats: TelegramChat[] = [];
  selectedChatId: string | null = null;
  draft = '';
  botToken = '';
  postUrl = '';
  embed: TelegramEmbed | null = null;
  embedSafeUrl: SafeResourceUrl | null = null;

  connecting = false;
  disconnecting = false;
  loadingInbox = false;
  sending = false;
  embedding = false;
  searchedEmbed = false;

  errorMessage = '';
  connectError = '';
  sendError = '';
  embedError = '';
  inviteCopied = false;

  readonly mediaUrls = new Map<string, string>();
  private readonly subs: Subscription[] = [];
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private visibilityHandler?: () => void;
  private inviteCopiedTimer: ReturnType<typeof setTimeout> | null = null;

  @ViewChild('threadEnd') threadEnd?: ElementRef<HTMLElement>;

  constructor(
    private api: ApiService,
    private sanitizer: DomSanitizer,
    private translate: TranslateService
  ) {}

  ngOnInit(): void {
    this.restoreSkin();
    window.addEventListener('patradiolook', this.onSharedSkin);
    this.loadStatus(true);
    this.visibilityHandler = () => {
      if (document.visibilityState === 'visible' && this.status?.connected) {
        this.refreshInbox();
      }
    };
    document.addEventListener('visibilitychange', this.visibilityHandler);
  }

  ngOnDestroy(): void {
    window.removeEventListener('patradiolook', this.onSharedSkin);
    this.skinLoadSub?.unsubscribe();
    this.stopPolling();
    this.subs.forEach((s) => s.unsubscribe());
    if (this.visibilityHandler) {
      document.removeEventListener('visibilitychange', this.visibilityHandler);
    }
    this.revokeMedia();
    if (this.inviteCopiedTimer) {
      clearTimeout(this.inviteCopiedTimer);
    }
  }

  @HostListener('document:keydown.escape')
  onSkinEscape(): void {
    if (this.skinMenuOpen) {
      this.skinMenuOpen = false;
    }
  }

  @HostListener('document:click', ['$event'])
  onSkinDocumentClick(event: MouseEvent): void {
    const target = event.target as HTMLElement | null;
    if (this.skinMenuOpen && !target?.closest('.radio-skin-picker')) {
      this.skinMenuOpen = false;
    }
  }

  get sortedSkins(): MediaSkinId[] {
    const pinned = new Set<string>([...TG_ILLUSION_SKINS, ...TG_SCENE_SKINS, 'standard', 'standard2']);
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
  }

  setSkin(skin: MediaSkinId): void {
    this.radioSkin = skin;
    this.skinMenuOpen = false;
    this.skinChosen = true;
    writeMediaSkin(skin);
    this.skinLoadSub?.unsubscribe();
    this.skinLoadSub = this.api.saveRadioSkin(skin).pipe(catchError(() => of(null))).subscribe();
  }

  private readonly onSharedSkin = (): void => {
    const next = readMediaSkin();
    if (!next || next === this.radioSkin) {
      return;
    }
    this.radioSkin = next;
    this.skinChosen = true;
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
    });
  }
  get selectedChat(): TelegramChat | null {
    if (!this.selectedChatId) {
      return this.chats[0] || null;
    }
    return this.chats.find((c) => c.id === this.selectedChatId) || this.chats[0] || null;
  }

  get selectedMessages(): TelegramMessage[] {
    return this.selectedChat?.messages || [];
  }

  connect(): void {
    const token = this.botToken.trim();
    if (!token || this.connecting) {
      return;
    }
    this.connecting = true;
    this.connectError = '';
    this.subs.push(
      this.api.connectTelegram(token).subscribe({
        next: (status) => {
          this.connecting = false;
          this.status = status;
          this.botToken = '';
          if (status.connected) {
            this.startPolling();
            this.refreshInbox();
          } else {
            this.connectError = this.errorKey(status.error, 'TELEGRAM.ERROR_INVALID_TOKEN');
          }
        },
        error: (err) => {
          this.connecting = false;
          const body = err?.error as TelegramStatus | undefined;
          this.connectError = this.errorKey(body?.error, 'TELEGRAM.ERROR_INVALID_TOKEN');
        }
      })
    );
  }

  disconnect(): void {
    if (this.disconnecting) {
      return;
    }
    this.disconnecting = true;
    this.subs.push(
      this.api.disconnectTelegram().subscribe({
        next: () => {
          this.disconnecting = false;
          this.status = { connected: false };
          this.chats = [];
          this.selectedChatId = null;
          this.stopPolling();
          this.revokeMedia();
        },
        error: () => {
          this.disconnecting = false;
          this.errorMessage = 'TELEGRAM.ERROR';
        }
      })
    );
  }

  selectChat(chat: TelegramChat): void {
    this.selectedChatId = chat.id || null;
    this.sendError = '';
    this.queueMediaLoads(chat.messages || []);
    this.scrollThread();
  }

  send(): void {
    const chat = this.selectedChat;
    const text = this.draft.trim();
    if (!chat?.id || !text || this.sending) {
      return;
    }
    this.sending = true;
    this.sendError = '';
    this.subs.push(
      this.api.sendTelegramMessage(chat.id, text).subscribe({
        next: (inbox) => {
          this.sending = false;
          this.draft = '';
          this.applyInbox(inbox);
          this.scrollThread();
        },
        error: (err) => {
          this.sending = false;
          const body = err?.error as TelegramInbox | undefined;
          this.sendError = this.errorKey(body?.error, 'TELEGRAM.ERROR_SEND');
        }
      })
    );
  }

  onComposerKeydown(event: KeyboardEvent): void {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      this.send();
    }
  }

  embedPost(): void {
    const url = this.postUrl.trim();
    if (!url || this.embedding) {
      return;
    }
    this.embedding = true;
    this.embedError = '';
    this.searchedEmbed = true;
    this.subs.push(
      this.api.embedTelegramPost(url).subscribe({
        next: (embed) => {
          this.embedding = false;
          this.embed = embed;
          this.embedSafeUrl = embed.embedUrl
            ? this.sanitizer.bypassSecurityTrustResourceUrl(embed.embedUrl)
            : null;
        },
        error: () => {
          this.embedding = false;
          this.embed = null;
          this.embedSafeUrl = null;
          this.embedError = 'TELEGRAM.EMBED_INVALID';
        }
      })
    );
  }

  chatTitle(chat: TelegramChat | null | undefined): string {
    if (!chat) {
      return '';
    }
    if (chat.title) {
      return chat.title;
    }
    const name = `${chat.firstName || ''} ${chat.lastName || ''}`.trim();
    if (name) {
      return name;
    }
    if (chat.username) {
      return '@' + chat.username;
    }
    return chat.id || '';
  }

  lastPreview(chat: TelegramChat): string {
    const messages = chat.messages || [];
    const last = messages[messages.length - 1];
    if (!last) {
      return '';
    }
    if (last.text) {
      return last.text;
    }
    if (last.caption) {
      return last.caption;
    }
    return last.mediaKind && last.mediaKind !== 'none' ? last.mediaKind : '';
  }

  mediaUrl(fileId: string | undefined): string | null {
    if (!fileId) {
      return null;
    }
    return this.mediaUrls.get(fileId) || null;
  }

  isPhoto(msg: TelegramMessage): boolean {
    return msg.mediaKind === 'photo' || msg.mediaKind === 'sticker' || msg.mediaKind === 'animation';
  }

  isVideo(msg: TelegramMessage): boolean {
    return msg.mediaKind === 'video';
  }

  isAudio(msg: TelegramMessage): boolean {
    return msg.mediaKind === 'audio' || msg.mediaKind === 'voice';
  }

  formatTime(epoch?: number): string {
    if (!epoch) {
      return '';
    }
    const date = new Date(epoch * 1000);
    return date.toLocaleString();
  }

  botHandle(): string {
    const username = this.status?.botUsername;
    return username ? '@' + username : '';
  }

  inviteUrl(): string {
    const username = this.status?.botUsername?.trim();
    return username ? 'https://t.me/' + username : '';
  }

  shareInviteUrl(): string {
    const url = this.inviteUrl();
    if (!url) {
      return '';
    }
    const text = this.translate.instant('TELEGRAM.INVITE_SHARE_TEXT', { bot: this.botHandle() });
    return 'https://t.me/share/url?url=' + encodeURIComponent(url) + '&text=' + encodeURIComponent(text);
  }

  copyInvite(): void {
    const url = this.inviteUrl();
    if (!url) {
      return;
    }
    const done = () => {
      this.inviteCopied = true;
      if (this.inviteCopiedTimer) {
        clearTimeout(this.inviteCopiedTimer);
      }
      this.inviteCopiedTimer = setTimeout(() => {
        this.inviteCopied = false;
      }, 2500);
    };
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(url).then(done).catch(() => this.fallbackCopy(url, done));
    } else {
      this.fallbackCopy(url, done);
    }
  }

  private fallbackCopy(text: string, done: () => void): void {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.left = '-9999px';
    document.body.appendChild(area);
    area.select();
    try {
      document.execCommand('copy');
      done();
    } catch {
      // ignore
    }
    document.body.removeChild(area);
  }

  private loadStatus(loadInbox: boolean): void {
    this.subs.push(
      this.api.getTelegramConnection().subscribe({
        next: (status) => {
          this.status = status;
          if (status.connected) {
            this.startPolling();
            if (loadInbox) {
              this.refreshInbox();
            }
          }
        },
        error: () => {
          this.errorMessage = 'TELEGRAM.ERROR';
        }
      })
    );
  }

  private refreshInbox(): void {
    if (this.loadingInbox || document.visibilityState === 'hidden') {
      return;
    }
    this.loadingInbox = true;
    this.subs.push(
      this.api.getTelegramInbox().subscribe({
        next: (inbox) => {
          this.loadingInbox = false;
          this.applyInbox(inbox);
        },
        error: () => {
          this.loadingInbox = false;
        }
      })
    );
  }

  private applyInbox(inbox: TelegramInbox): void {
    if (inbox.error === 'not_connected') {
      this.status = { connected: false };
      this.chats = [];
      this.stopPolling();
      return;
    }
    if (inbox.error) {
      this.errorMessage = this.errorKey(inbox.error, 'TELEGRAM.ERROR');
    } else {
      this.errorMessage = '';
    }
    this.chats = inbox.chats || [];
    if (this.selectedChatId && !this.chats.some((c) => c.id === this.selectedChatId)) {
      this.selectedChatId = this.chats[0]?.id || null;
    }
    if (!this.selectedChatId && this.chats.length) {
      this.selectedChatId = this.chats[0].id || null;
    }
    for (const chat of this.chats) {
      this.queueMediaLoads(chat.messages || []);
    }
  }

  private queueMediaLoads(messages: TelegramMessage[]): void {
    for (const msg of messages) {
      const fileId = msg.fileId?.trim();
      if (!fileId || this.mediaUrls.has(fileId) || msg.mediaKind === 'none') {
        continue;
      }
      this.mediaUrls.set(fileId, '');
      this.subs.push(
        this.api.getTelegramFile(fileId).subscribe({
          next: (blob) => {
            const url = URL.createObjectURL(blob);
            this.mediaUrls.set(fileId, url);
          },
          error: () => {
            this.mediaUrls.delete(fileId);
          }
        })
      );
    }
  }

  private startPolling(): void {
    this.stopPolling();
    this.pollTimer = setInterval(() => this.refreshInbox(), 4000);
  }

  private stopPolling(): void {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }

  private scrollThread(): void {
    setTimeout(() => {
      this.threadEnd?.nativeElement?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }, 50);
  }

  private revokeMedia(): void {
    for (const url of this.mediaUrls.values()) {
      if (url) {
        URL.revokeObjectURL(url);
      }
    }
    this.mediaUrls.clear();
  }

  private errorKey(error: string | undefined, fallback: string): string {
    switch (error) {
      case 'invalid_token':
        return 'TELEGRAM.ERROR_INVALID_TOKEN';
      case 'not_connected':
        return 'TELEGRAM.ERROR_NOT_CONNECTED';
      case 'send_failed':
      case 'invalid_text':
      case 'invalid_chat':
        return 'TELEGRAM.ERROR_SEND';
      default:
        return fallback;
    }
  }
}

