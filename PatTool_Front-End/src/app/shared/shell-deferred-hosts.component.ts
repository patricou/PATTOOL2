import {
  AfterViewInit,
  ChangeDetectorRef,
  Component,
  ComponentRef,
  Input,
  OnDestroy,
  ViewChild,
  ViewContainerRef
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { NavigationEnd, Router } from '@angular/router';
import { TranslateModule } from '@ngx-translate/core';
import { Subscription, filter } from 'rxjs';
import { KeycloakService } from '../keycloak/keycloak.service';
import { AssistantLaunchService } from '../services/assistant-launch.service';
import { AssistantFabPositionService } from '../services/assistant-fab-position.service';
import { RadioPlayerService } from '../services/radio-player.service';
import { TvPlayerService } from '../services/tv-player.service';
import { YoutubePlayerService } from '../services/youtube-player.service';
import { ArchiveAudioQueueService } from '../services/archive-audio-queue.service';
import { DeezerKeepAliveService } from '../deezer-watcher/deezer-keep-alive.service';
import type { TraceViewerModalComponent } from './trace-viewer-modal/trace-viewer-modal.component';
import type { AssistantDrawerComponent } from './assistant-drawer/assistant-drawer.component';

/**
 * Shell widgets stay out of the initial bundle until they are actually needed:
 * a player opens, the assistant is requested, or the map viewer is opened.
 */
@Component({
  selector: 'app-shell-deferred-hosts',
  standalone: true,
  imports: [CommonModule, TranslateModule],
  template: `
    <button
      *ngIf="showAssistantFab"
      type="button"
      class="pat-assistant-fab pat-shell-assistant-fab"
      [class.pat-shell-assistant-fab--left]="fabAlignLeft && !fabPlaced"
      [class.pat-shell-assistant-fab--placed]="fabPlaced"
      [class.pat-shell-assistant-fab--dragging]="fabDragging"
      [style.left.px]="fabPlaced ? fabLeftPx : null"
      [style.top.px]="fabPlaced ? fabTopPx : null"
      (pointerdown)="onFabPointerDown($event)"
      (pointermove)="onFabPointerMove($event)"
      (pointerup)="onFabPointerUp($event)"
      (pointercancel)="onFabPointerUp($event)"
      (click)="onFabClick($event)"
      [attr.aria-label]="'ASSISTANT.TITLE' | translate"
      [title]="('ASSISTANT.TITLE' | translate) + ' — ' + ('ASSISTANT.FAB_DRAG_HINT' | translate)">
      <i class="fa fa-magic" aria-hidden="true"></i>
    </button>
    <ng-container #assistantHost></ng-container>
    <ng-container #tvHost></ng-container>
    <ng-container #radioHost></ng-container>
    <ng-container #deezerHost></ng-container>
    <ng-container #archiveHost></ng-container>
    <ng-container #youtubeHost></ng-container>
    <ng-container #traceHost></ng-container>
  `,
  styles: [`
    .pat-shell-assistant-fab {
      --asst-fab: var(--pat-fab-accent, var(--pat-title-accent, #2563eb));
      position: fixed;
      left: 50%;
      top: 72px;
      transform: translateX(-50%);
      width: 54px;
      height: 54px;
      border-radius: 50%;
      border: 2px solid var(--pat-fab-border, rgba(255, 255, 255, 0.92));
      z-index: 10;
      display: flex;
      align-items: center;
      justify-content: center;
      background: var(
        --pat-fab-bg,
        linear-gradient(
          145deg,
          color-mix(in srgb, var(--asst-fab) 82%, #000),
          var(--asst-fab) 55%,
          color-mix(in srgb, var(--asst-fab) 68%, #fff)
        )
      );
      color: var(--pat-fab-fg, #fff);
      box-shadow: 0 2px 14px color-mix(in srgb, var(--asst-fab) 42%, transparent);
      cursor: grab;
      touch-action: none;
      user-select: none;
    }
    .pat-shell-assistant-fab:hover {
      background:
        linear-gradient(145deg, rgba(255, 255, 255, 0.16), rgba(0, 0, 0, 0.12)),
        var(
          --pat-fab-bg,
          linear-gradient(
            145deg,
            color-mix(in srgb, var(--asst-fab) 82%, #000),
            var(--asst-fab) 55%,
            color-mix(in srgb, var(--asst-fab) 68%, #fff)
          )
        );
      box-shadow: 0 4px 18px color-mix(in srgb, var(--asst-fab) 52%, transparent);
    }
    .pat-shell-assistant-fab--left {
      left: 12px;
      transform: none;
    }
    .pat-shell-assistant-fab--placed {
      transform: none;
    }
    .pat-shell-assistant-fab--dragging {
      cursor: grabbing;
    }
  `]
})
export class ShellDeferredHostsComponent implements AfterViewInit, OnDestroy {
  @Input() hidden = false;

  @ViewChild('assistantHost', { read: ViewContainerRef }) private assistantHost?: ViewContainerRef;
  @ViewChild('tvHost', { read: ViewContainerRef }) private tvHost?: ViewContainerRef;
  @ViewChild('radioHost', { read: ViewContainerRef }) private radioHost?: ViewContainerRef;
  @ViewChild('deezerHost', { read: ViewContainerRef }) private deezerHost?: ViewContainerRef;
  @ViewChild('archiveHost', { read: ViewContainerRef }) private archiveHost?: ViewContainerRef;
  @ViewChild('youtubeHost', { read: ViewContainerRef }) private youtubeHost?: ViewContainerRef;
  @ViewChild('traceHost', { read: ViewContainerRef }) private traceHost?: ViewContainerRef;

  assistantReady = false;
  fabPlaced = false;
  fabDragging = false;
  fabLeftPx: number | null = null;
  fabTopPx: number | null = null;
  private readonly subs = new Subscription();
  private assistantRef?: ComponentRef<AssistantDrawerComponent>;
  private traceRef?: ComponentRef<TraceViewerModalComponent>;
  private traceLoading?: Promise<TraceViewerModalComponent>;
  private assistantLoading?: Promise<AssistantDrawerComponent>;
  private readonly mounted = new Set<string>();
  private viewReady = false;

  constructor(
    private readonly keycloak: KeycloakService,
    private readonly assistantLaunch: AssistantLaunchService,
    private readonly fabPosition: AssistantFabPositionService,
    private readonly radio: RadioPlayerService,
    private readonly tv: TvPlayerService,
    private readonly youtube: YoutubePlayerService,
    private readonly archive: ArchiveAudioQueueService,
    private readonly deezer: DeezerKeepAliveService,
    private readonly router: Router,
    private readonly cdr: ChangeDetectorRef
  ) {}

  get showAssistantFab(): boolean {
    return !this.hidden && !this.assistantReady && this.keycloak.isLoggedIn() && !this.fabHiddenOnRoute;
  }

  get fabAlignLeft(): boolean {
    return /\/tools\/(?:tv-watcher|webcam|radio-watcher|deezer)(?:\/|$|\?)/.test(this.router.url || '');
  }

  onFabPointerDown(event: PointerEvent): void {
    this.fabPosition.onPointerDown(event);
  }

  onFabPointerMove(event: PointerEvent): void {
    this.fabPosition.onPointerMove(event);
    this.fabDragging = this.fabPosition.isDragging;
    this.syncFabPlacement();
  }

  onFabPointerUp(event: PointerEvent): void {
    this.fabPosition.onPointerUp(event);
    this.fabDragging = false;
    this.syncFabPlacement();
  }

  onFabClick(event: MouseEvent): void {
    if (this.fabPosition.consumeSuppressedClick()) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    this.openAssistant();
  }

  private get fabHiddenOnRoute(): boolean {
    const url = this.router.url || '';
    return /\/tools\/(?:astro-compass|direction|nord|world-globe|relief-finder|detection-error|horloge)(?:\/|$|\?)/.test(url)
      || /\/api\/gps(?:\/|$|\?)/.test(url);
  }

  ngAfterViewInit(): void {
    this.viewReady = true;
    this.fabPosition.ensureLoaded();
    this.syncFabPlacement();
    this.subs.add(this.fabPosition.position$.subscribe(() => this.syncFabPlacement()));
    this.subs.add(this.router.events.pipe(filter((event) => event instanceof NavigationEnd)).subscribe(() => {
      this.fabPosition.ensureLoaded();
      this.syncFabPlacement();
      this.cdr.markForCheck();
    }));
    if (typeof window !== 'undefined') {
      window.addEventListener('resize', this.onFabViewportChange, { passive: true });
    }
    this.subs.add(this.radio.state$.subscribe((state) => {
      if (state.open) {
        void this.mount('radio', () => import('../radio-watcher/radio-floating-player.component').then((m) => m.RadioFloatingPlayerComponent), () => this.radioHost);
      }
    }));
    this.subs.add(this.tv.state$.subscribe((state) => {
      if (state.open) {
        void this.mount('tv', () => import('../tv-watcher/tv-floating-player.component').then((m) => m.TvFloatingPlayerComponent), () => this.tvHost);
      }
    }));
    this.subs.add(this.youtube.state$.subscribe((state) => {
      if (state.open) {
        void this.mount('youtube', () => import('../youtube-watcher/youtube-floating-player.component').then((m) => m.YoutubeFloatingPlayerComponent), () => this.youtubeHost);
      }
    }));
    this.subs.add(this.archive.state$.subscribe((state) => {
      if (state.active) {
        void this.mount('archive', () => import('../archive-watcher/archive-floating-player.component').then((m) => m.ArchiveFloatingPlayerComponent), () => this.archiveHost);
      }
    }));
    this.subs.add(this.deezer.bar$.subscribe((bar) => {
      if (bar) {
        void this.mount('deezer', () => import('../deezer-watcher/deezer-floating-player.component').then((m) => m.DeezerFloatingPlayerComponent), () => this.deezerHost);
      }
    }));
    this.subs.add(this.assistantLaunch.launches$.subscribe(() => {
      void this.ensureAssistant();
    }));
  }

  ngOnDestroy(): void {
    this.subs.unsubscribe();
    if (typeof window !== 'undefined') {
      window.removeEventListener('resize', this.onFabViewportChange);
    }
  }

  private readonly onFabViewportChange = (): void => {
    this.syncFabPlacement();
  };

  private syncFabPlacement(): void {
    const px = this.fabPosition.pixels(54);
    this.fabPlaced = px != null;
    this.fabLeftPx = px?.left ?? null;
    this.fabTopPx = px?.top ?? null;
    this.cdr.markForCheck();
  }

  openAssistant(): void {
    void this.ensureAssistant().then((drawer) => drawer.toggle());
  }

  ensureTraceViewer(): Promise<TraceViewerModalComponent> {
    if (this.traceRef) {
      return Promise.resolve(this.traceRef.instance);
    }
    if (!this.traceLoading) {
      this.traceLoading = import('./trace-viewer-modal/trace-viewer-modal.component').then((m) => {
        const host = this.traceHost;
        if (!host || !this.viewReady) {
          this.traceLoading = undefined;
          throw new Error('trace host missing');
        }
        this.traceRef = host.createComponent(m.TraceViewerModalComponent);
        return this.traceRef.instance;
      });
    }
    return this.traceLoading;
  }

  private ensureAssistant(): Promise<AssistantDrawerComponent> {
    if (this.assistantRef) {
      return Promise.resolve(this.assistantRef.instance);
    }
    if (!this.assistantLoading) {
      this.assistantLoading = import('./assistant-drawer/assistant-drawer.component').then((m) => {
        const host = this.assistantHost;
        if (!host || !this.viewReady) {
          this.assistantLoading = undefined;
          throw new Error('assistant host missing');
        }
        this.assistantRef = host.createComponent(m.AssistantDrawerComponent);
        this.assistantReady = true;
        this.cdr.detectChanges();
        return this.assistantRef.instance;
      });
    }
    return this.assistantLoading;
  }

  private async mount(
    key: string,
    load: () => Promise<unknown>,
    hostOf: () => ViewContainerRef | undefined
  ): Promise<void> {
    if (this.hidden || this.mounted.has(key) || !this.viewReady) {
      return;
    }
    this.mounted.add(key);
    const type = await load();
    const host = hostOf();
    if (!host) {
      this.mounted.delete(key);
      return;
    }
    host.createComponent(type as never);
  }
}
