import {
  AfterViewChecked,
  ChangeDetectorRef,
  Component,
  ElementRef,
  HostListener,
  Input,
  OnDestroy,
  ViewChild
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { Subscription } from 'rxjs';

import { DeezerTrack } from '../services/api.service';
import { KeycloakService } from '../keycloak/keycloak.service';
import { RadioDeezerFavoriteService, splitAir } from './radio-deezer-favorite.service';

@Component({
  selector: 'app-radio-deezer-favorite',
  standalone: true,
  imports: [CommonModule, TranslateModule],
  templateUrl: './radio-deezer-favorite-button.component.html',
  styleUrls: ['./radio-deezer-favorite-button.component.css']
})
export class RadioDeezerFavoriteButtonComponent implements AfterViewChecked, OnDestroy {
  @Input() artist = '';
  @Input() title = '';
  @Input() toolbar = false;

  readonly titleId = `radio-dzfav-title-${Math.random().toString(36).slice(2, 8)}`;

  @ViewChild('dialogLayer') dialogLayer?: ElementRef<HTMLElement>;

  busy = false;
  noticeKey = '';
  noticeParams: { title?: string; query?: string } = {};
  noticeTrack: DeezerTrack | null = null;
  noticeOk = false;

  private sub?: Subscription;
  private alive = true;
  private dialogParked = false;

  constructor(
    private favorites: RadioDeezerFavoriteService,
    private keycloak: KeycloakService,
    private cdr: ChangeDetectorRef,
    private translate: TranslateService
  ) {}

  /** Label with the word Deezer removed; the logo is drawn in its place. */
  get favoriteBits(): Array<{ text: string; logo: boolean }> {
    const full = (this.translate.instant('RADIO.DEEZER_FAVORITE') || '').trim();
    const match = full.match(/^(.*?)deezer(.*)$/i);
    if (!match) {
      return [{ text: full, logo: false }, { text: '', logo: true }];
    }
    const bits: Array<{ text: string; logo: boolean }> = [];
    const before = match[1].replace(/[\s\-–—]+$/u, '').trim();
    const after = match[2].replace(/^[\s\-–—]+/u, '').trim();
    if (before) {
      bits.push({ text: before, logo: false });
    }
    bits.push({ text: '', logo: true });
    if (after) {
      bits.push({ text: after, logo: false });
    }
    return bits;
  }

  get canSave(): boolean {
    return !!splitAir(this.artist, this.title).title;
  }

  ngAfterViewChecked(): void {
    const el = this.dialogLayer?.nativeElement;
    if (!el) {
      this.dialogParked = false;
      return;
    }
    if (this.dialogParked) {
      return;
    }
    const popover = el as HTMLElement & { showPopover?: () => void };
    if (typeof popover.showPopover === 'function') {
      try {
        popover.showPopover();
      } catch {
        /* already showing */
      }
    } else if (el.parentElement !== document.body) {
      document.body.appendChild(el);
    }
    this.dialogParked = true;
    el.querySelector<HTMLElement>('.radio-dzfav-ok')?.focus();
  }

  ngOnDestroy(): void {
    this.alive = false;
    this.sub?.unsubscribe();
  }

  @HostListener('mousedown', ['$event'])
  keepStill(event: MouseEvent): void {
    event.stopPropagation();
  }

  @HostListener('document:keydown.escape')
  onEscape(): void {
    if (this.noticeKey) {
      this.close();
    }
  }

  save(event: Event): void {
    event.preventDefault();
    event.stopPropagation();
    if (this.busy) {
      return;
    }
    const air = splitAir(this.artist, this.title);
    const query = [air.artist, air.title].filter(Boolean).join(' ');
    if (!air.title) {
      this.open('RADIO.DEEZER_FAVORITE_EMPTY', {}, null, false);
      return;
    }
    if (!this.keycloak.isLoggedIn()) {
      this.open('RADIO.DEEZER_FAVORITE_LOGIN', { query }, null, false);
      return;
    }
    this.busy = true;
    this.close();
    this.sub?.unsubscribe();
    this.sub = this.favorites.save(this.artist, this.title).subscribe((result) => {
      if (!this.alive) {
        return;
      }
      this.busy = false;
      if (result.status === 'saved' || result.status === 'already') {
        const label = trackLabel(result.track);
        this.open(
          result.status === 'saved' ? 'RADIO.DEEZER_FAVORITE_SAVED' : 'RADIO.DEEZER_FAVORITE_ALREADY',
          { title: label },
          result.track,
          true
        );
      } else if (result.status === 'nomatch') {
        this.open('RADIO.DEEZER_FAVORITE_NOMATCH', { query: result.query }, null, false);
      } else if (result.status === 'empty') {
        this.open('RADIO.DEEZER_FAVORITE_EMPTY', {}, null, false);
      } else {
        this.open('RADIO.DEEZER_FAVORITE_ERROR', {}, null, false);
      }
      this.cdr.markForCheck();
    });
  }

  close(event?: Event): void {
    event?.preventDefault();
    event?.stopPropagation();
    this.noticeKey = '';
    this.noticeParams = {};
    this.noticeTrack = null;
    this.noticeOk = false;
  }

  private open(
    key: string,
    params: { title?: string; query?: string },
    track: DeezerTrack | null,
    ok: boolean
  ): void {
    this.noticeKey = key;
    this.noticeParams = params;
    this.noticeTrack = track;
    this.noticeOk = ok;
  }
}

function trackLabel(track: DeezerTrack): string {
  const title = (track.title || '').trim();
  const artist = (track.artistName || '').trim();
  return artist && title ? `${artist} — ${title}` : title || artist;
}
