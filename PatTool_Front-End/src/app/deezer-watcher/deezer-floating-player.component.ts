import { ChangeDetectorRef, Component, HostListener, OnDestroy, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { NavigationEnd, NavigationStart, Router, RouterModule } from '@angular/router';
import { TranslateModule } from '@ngx-translate/core';
import { Subscription } from 'rxjs';
import { filter } from 'rxjs/operators';

import { RadioPlayerService } from '../services/radio-player.service';
import { DeezerKeepAliveBar, DeezerKeepAliveService } from './deezer-keep-alive.service';

/**
 * Compact bar shown on other PatTool pages while Deezer Continuer is playing.
 * Same corner and controls as the radio bar: title, mute, volume, back, close.
 */
@Component({
  selector: 'app-deezer-floating-player',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterModule, TranslateModule],
  templateUrl: './deezer-floating-player.component.html',
  styleUrls: ['./deezer-floating-player.component.css']
})
export class DeezerFloatingPlayerComponent implements OnInit, OnDestroy {
  view: DeezerKeepAliveBar | null = null;
  onDeezer = false;
  isMuted = false;
  volumePercent = 90;

  posX = 16;
  posY = 16;

  private readonly headerH = 40;
  private dragOffsetX = 0;
  private dragOffsetY = 0;
  private dragging = false;
  /** The bar stays bottom-left until the user drags it. */
  private userMoved = false;
  private sub?: Subscription;

  constructor(
    private keepAlive: DeezerKeepAliveService,
    private radio: RadioPlayerService,
    private router: Router,
    private cdr: ChangeDetectorRef
  ) {}

  ngOnInit(): void {
    this.onDeezer = this.isDeezerRoute(this.router.url);
    this.placeDefaultPosition();
    this.sub = new Subscription();
    this.sub.add(this.router.events.pipe(
      filter((event): event is NavigationStart | NavigationEnd =>
        event instanceof NavigationStart || event instanceof NavigationEnd)
    ).subscribe((event) => {
      const url = event instanceof NavigationEnd ? event.urlAfterRedirects : event.url;
      this.onDeezer = this.isDeezerRoute(url);
      this.cdr.markForCheck();
    }));
    this.sub.add(this.keepAlive.bar$.subscribe((view) => {
      this.view = view;
      if (view) {
        this.volumePercent = Math.round(Math.max(0, Math.min(1, view.volume)) * 100);
        this.isMuted = view.muted;
        if (!this.userMoved) {
          this.placeDefaultPosition();
        }
      }
      this.cdr.markForCheck();
    }));
    this.sub.add(this.radio.state$.subscribe(() => {
      if (!this.userMoved) {
        this.placeDefaultPosition();
        this.cdr.markForCheck();
      }
    }));
  }

  ngOnDestroy(): void {
    this.sub?.unsubscribe();
  }

  get visible(): boolean {
    return !!this.view && !this.onDeezer;
  }

  toggleMute(): void {
    if (this.isMuted || this.volumePercent <= 0) {
      this.keepAlive.setMuted(false);
      return;
    }
    this.keepAlive.setMuted(true);
  }

  onVolumeSlider(percent: number): void {
    const p = Math.max(0, Math.min(100, Math.round(Number(percent) || 0)));
    this.volumePercent = p;
    this.isMuted = p === 0;
    this.keepAlive.setVolume(p / 100);
  }

  close(): void {
    this.keepAlive.stop();
  }

  startDrag(event: PointerEvent): void {
    const target = event.target as HTMLElement | null;
    if (target?.closest('button, a, input, label')) {
      return;
    }
    if (event.button !== 0) {
      return;
    }
    this.userMoved = true;
    this.dragging = true;
    this.dragOffsetX = event.clientX - this.posX;
    this.dragOffsetY = event.clientY - this.posY;
    event.preventDefault();
  }

  @HostListener('document:pointermove', ['$event'])
  onPointerMove(event: PointerEvent): void {
    if (!this.dragging) {
      return;
    }
    this.posX = Math.max(0, event.clientX - this.dragOffsetX);
    this.posY = Math.max(0, event.clientY - this.dragOffsetY);
    this.clampToViewport();
  }

  @HostListener('document:pointerup')
  onPointerUp(): void {
    this.dragging = false;
  }

  @HostListener('window:resize')
  onWindowResize(): void {
    if (this.userMoved) {
      this.clampToViewport();
    } else {
      this.placeDefaultPosition();
    }
    this.cdr.markForCheck();
  }

  private isDeezerRoute(url: string): boolean {
    const path = (url || '').split('?')[0].split('#')[0];
    return path === '/tools/deezer' || path.startsWith('/tools/deezer/');
  }

  private placeDefaultPosition(): void {
    if (this.userMoved || typeof window === 'undefined') {
      return;
    }
    const radio = this.radio.snapshot;
    const lift = radio.open && !radio.pipHostOnly ? 64 : 0;
    this.posX = 16;
    this.posY = Math.max(16, window.innerHeight - 72 - lift);
  }

  private clampToViewport(): void {
    if (typeof window === 'undefined') {
      return;
    }
    this.posX = Math.max(0, Math.min(this.posX, window.innerWidth - 80));
    this.posY = Math.max(0, Math.min(this.posY, window.innerHeight - this.headerH));
  }
}
