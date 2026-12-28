import { AfterViewInit, Directive, ElementRef, NgZone, OnDestroy } from '@angular/core';

const STORAGE_KEY = 'pattool.foncier.mapShare';
const DEFAULT_SHARE = 46;
const MIN_LIST_REM = 18;
const MIN_MAP_REM = 16;
const HANDLE_PX = 12;
const MOBILE_QUERY = '(max-width: 980px)';

/**
 * Poignée verticale entre les annonces et la carte : glisser pour changer le partage de largeur.
 */
@Directive({
  selector: '[foncierSplitResize]',
  standalone: true
})
export class FoncierSplitResizeDirective implements AfterViewInit, OnDestroy {
  private share = DEFAULT_SHARE;
  private drag: { pointerId: number; handle: HTMLElement } | null = null;
  private mobileMq?: MediaQueryList;
  private handleObserver?: MutationObserver;
  private readonly onPointerDown = (event: PointerEvent) => this.startDrag(event);
  private readonly onPointerMove = (event: PointerEvent) => this.moveDrag(event);
  private readonly onPointerUp = (event: PointerEvent) => this.endDrag(event);
  private readonly onDblClick = (event: MouseEvent) => this.resetFromEvent(event);
  private readonly onKeyDown = (event: KeyboardEvent) => this.onHandleKey(event);
  private readonly onWinResize = () => this.applyShare(this.share);
  private readonly onMobileChange = () => this.applyShare(this.share);

  constructor(
    private readonly hostRef: ElementRef<HTMLElement>,
    private readonly zone: NgZone
  ) {}

  ngAfterViewInit(): void {
    this.share = this.readStoredShare();
    this.applyShare(this.share);
    this.zone.runOutsideAngular(() => {
      const host = this.hostRef.nativeElement;
      host.addEventListener('pointerdown', this.onPointerDown);
      host.addEventListener('dblclick', this.onDblClick);
      host.addEventListener('keydown', this.onKeyDown);
      window.addEventListener('resize', this.onWinResize);
      this.mobileMq = window.matchMedia(MOBILE_QUERY);
      this.mobileMq.addEventListener('change', this.onMobileChange);
      this.handleObserver = new MutationObserver(() => this.applyShare(this.share));
      this.handleObserver.observe(host, { childList: true });
    });
  }

  ngOnDestroy(): void {
    this.endDrag();
    const host = this.hostRef.nativeElement;
    host.removeEventListener('pointerdown', this.onPointerDown);
    host.removeEventListener('dblclick', this.onDblClick);
    host.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('resize', this.onWinResize);
    this.mobileMq?.removeEventListener('change', this.onMobileChange);
    this.handleObserver?.disconnect();
  }

  private handleFrom(event: Event): HTMLElement | null {
    const target = event.target;
    if (!(target instanceof Element)) {
      return null;
    }
    const handle = target.closest('.foncier-split-handle');
    return handle instanceof HTMLElement ? handle : null;
  }

  private startDrag(event: PointerEvent): void {
    if (event.button !== 0 || this.isMobile()) {
      return;
    }
    const handle = this.handleFrom(event);
    if (!handle) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    this.drag = { pointerId: event.pointerId, handle };
    try {
      handle.setPointerCapture(event.pointerId);
    } catch {
      /* ignore */
    }
    this.hostRef.nativeElement.classList.add('foncier-results-layout--resizing');
    document.body.style.userSelect = 'none';
    document.body.style.cursor = 'col-resize';
    document.addEventListener('pointermove', this.onPointerMove, { capture: true });
    document.addEventListener('pointerup', this.onPointerUp, { capture: true });
    document.addEventListener('pointercancel', this.onPointerUp, { capture: true });
  }

  private moveDrag(event: PointerEvent): void {
    if (!this.drag) {
      return;
    }
    if ((event.buttons & 1) === 0) {
      this.endDrag(event);
      return;
    }
    event.preventDefault();
    const rect = this.hostRef.nativeElement.getBoundingClientRect();
    if (rect.width <= 0) {
      return;
    }
    const mapPx = rect.right - event.clientX - HANDLE_PX / 2;
    this.applyShare((mapPx / rect.width) * 100);
  }

  private endDrag(event?: PointerEvent): void {
    if (!this.drag) {
      return;
    }
    const { handle, pointerId } = this.drag;
    try {
      if (handle.hasPointerCapture(pointerId)) {
        handle.releasePointerCapture(pointerId);
      }
    } catch {
      /* ignore */
    }
    this.drag = null;
    this.hostRef.nativeElement.classList.remove('foncier-results-layout--resizing');
    document.body.style.userSelect = '';
    document.body.style.cursor = '';
    document.removeEventListener('pointermove', this.onPointerMove, { capture: true });
    document.removeEventListener('pointerup', this.onPointerUp, { capture: true });
    document.removeEventListener('pointercancel', this.onPointerUp, { capture: true });
    if (event) {
      this.storeShare(this.share);
    }
  }

  private resetFromEvent(event: MouseEvent): void {
    if (!this.handleFrom(event) || this.isMobile()) {
      return;
    }
    event.preventDefault();
    this.applyShare(DEFAULT_SHARE);
    this.storeShare(this.share);
  }

  private onHandleKey(event: KeyboardEvent): void {
    if (!this.handleFrom(event) || this.isMobile()) {
      return;
    }
    const step = event.shiftKey ? 8 : 3;
    if (event.key === 'ArrowLeft') {
      event.preventDefault();
      this.applyShare(this.share + step);
      this.storeShare(this.share);
    } else if (event.key === 'ArrowRight') {
      event.preventDefault();
      this.applyShare(this.share - step);
      this.storeShare(this.share);
    } else if (event.key === 'Home' || event.key === 'Enter') {
      event.preventDefault();
      this.applyShare(DEFAULT_SHARE);
      this.storeShare(this.share);
    }
  }

  private applyShare(share: number): void {
    this.share = this.clampShare(share);
    const host = this.hostRef.nativeElement;
    host.style.setProperty('--foncier-map-share', `${this.share}%`);
    const handle = host.querySelector('.foncier-split-handle');
    if (handle instanceof HTMLElement) {
      handle.setAttribute('aria-valuenow', String(Math.round(this.share)));
    }
  }

  private clampShare(share: number): number {
    const host = this.hostRef.nativeElement;
    const width = host.getBoundingClientRect().width || host.clientWidth;
    if (width <= 0) {
      return Math.min(80, Math.max(20, share));
    }
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    const minShare = ((MIN_MAP_REM * rem) / width) * 100;
    const maxShare = ((width - MIN_LIST_REM * rem - HANDLE_PX) / width) * 100;
    const lo = Math.min(minShare, maxShare);
    const hi = Math.max(minShare, maxShare);
    return Math.min(hi, Math.max(lo, share));
  }

  private isMobile(): boolean {
    return typeof window !== 'undefined' && window.matchMedia(MOBILE_QUERY).matches;
  }

  private readStoredShare(): number {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      const n = raw == null ? NaN : Number(raw);
      return Number.isFinite(n) ? n : DEFAULT_SHARE;
    } catch {
      return DEFAULT_SHARE;
    }
  }

  private storeShare(share: number): void {
    try {
      localStorage.setItem(STORAGE_KEY, String(Math.round(share * 10) / 10));
    } catch {
      /* ignore */
    }
  }
}
