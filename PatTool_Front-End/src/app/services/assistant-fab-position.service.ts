import { Injectable } from '@angular/core';
import { HttpClient, HttpHeaders } from '@angular/common/http';
import { BehaviorSubject, Observable, from, of } from 'rxjs';
import { catchError, map, switchMap } from 'rxjs/operators';
import { KeycloakService } from '../keycloak/keycloak.service';
import { environment } from '../../environments/environment';

export interface AssistantFabPosition {
  xRatio: number;
  yRatio: number;
}

export interface AssistantFabPixels {
  left: number;
  top: number;
}

const DRAG_THRESHOLD_PX = 6;
const VIEWPORT_MARGIN_PX = 4;

/**
 * Position persistée du bouton Assistant PatTool, partagée par le FAB
 * du shell et celui du tiroir, sur toutes les pages.
 */
@Injectable({ providedIn: 'root' })
export class AssistantFabPositionService {
  private readonly url = environment.API_URL + 'assistant/fab-position';
  private readonly positionSubject = new BehaviorSubject<AssistantFabPosition | null>(null);
  readonly position$ = this.positionSubject.asObservable();

  private loadStarted = false;
  private dragMoved = false;
  private dragActive = false;
  private dragPointerId: number | null = null;
  private dragStartX = 0;
  private dragStartY = 0;
  private dragOrigLeft = 0;
  private dragOrigTop = 0;
  private dragFabSize = 54;
  private suppressClick = false;

  constructor(
    private readonly http: HttpClient,
    private readonly keycloak: KeycloakService
  ) {}

  get position(): AssistantFabPosition | null {
    return this.positionSubject.value;
  }

  get hasCustomPosition(): boolean {
    return this.positionSubject.value != null;
  }

  get isDragging(): boolean {
    return this.dragActive && this.dragMoved;
  }

  ensureLoaded(): void {
    if (this.loadStarted || !this.keycloak.isLoggedIn()) {
      return;
    }
    this.loadStarted = true;
    this.authHeaders()
      .pipe(
        switchMap((headers) =>
          this.http.get<AssistantFabPosition>(this.url, {
            headers,
            observe: 'response'
          })
        ),
        map((res) => this.normalize(res.body)),
        catchError(() => of(null))
      )
      .subscribe((pos) => {
        if (pos && this.positionSubject.value == null) {
          this.positionSubject.next(pos);
        }
      });
  }

  pixels(fabSize = 54): AssistantFabPixels | null {
    const pos = this.positionSubject.value;
    if (!pos || typeof window === 'undefined') {
      return null;
    }
    return this.clampPixels(pos.xRatio * window.innerWidth, pos.yRatio * window.innerHeight, fabSize);
  }

  consumeSuppressedClick(): boolean {
    if (!this.suppressClick) {
      return false;
    }
    this.suppressClick = false;
    return true;
  }

  onPointerDown(event: PointerEvent): void {
    if (event.pointerType === 'mouse' && event.button !== 0) {
      return;
    }
    const el = event.currentTarget;
    if (!(el instanceof HTMLElement)) {
      return;
    }
    const rect = el.getBoundingClientRect();
    this.suppressClick = false;
    this.dragActive = true;
    this.dragMoved = false;
    this.dragPointerId = event.pointerId;
    this.dragStartX = event.clientX;
    this.dragStartY = event.clientY;
    this.dragOrigLeft = rect.left;
    this.dragOrigTop = rect.top;
    this.dragFabSize = Math.max(rect.width, rect.height, 40);
    try {
      el.setPointerCapture(event.pointerId);
    } catch {
      /* ignore */
    }
  }

  onPointerMove(event: PointerEvent): void {
    if (!this.dragActive || event.pointerId !== this.dragPointerId) {
      return;
    }
    const dx = event.clientX - this.dragStartX;
    const dy = event.clientY - this.dragStartY;
    if (!this.dragMoved && Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) {
      return;
    }
    this.dragMoved = true;
    event.preventDefault();
    const next = this.clampPixels(this.dragOrigLeft + dx, this.dragOrigTop + dy, this.dragFabSize);
    this.positionSubject.next(this.ratiosFromPixels(next.left, next.top));
  }

  onPointerUp(event: PointerEvent): void {
    if (!this.dragActive || (this.dragPointerId != null && event.pointerId !== this.dragPointerId)) {
      return;
    }
    const moved = this.dragMoved;
    this.dragActive = false;
    this.dragPointerId = null;
    this.dragMoved = false;
    if (!moved) {
      return;
    }
    this.suppressClick = true;
    const pos = this.positionSubject.value;
    if (pos) {
      this.persist(pos);
    }
  }

  private persist(pos: AssistantFabPosition): void {
    if (!this.keycloak.isLoggedIn()) {
      return;
    }
    this.authHeaders()
      .pipe(
        switchMap((headers) => this.http.put<AssistantFabPosition>(this.url, pos, { headers })),
        catchError(() => of(null))
      )
      .subscribe();
  }

  private ratiosFromPixels(left: number, top: number): AssistantFabPosition {
    const vw = Math.max(window.innerWidth, 1);
    const vh = Math.max(window.innerHeight, 1);
    return {
      xRatio: this.clamp01(left / vw),
      yRatio: this.clamp01(top / vh)
    };
  }

  private clampPixels(left: number, top: number, fabSize: number): AssistantFabPixels {
    const size = Math.max(fabSize, 40);
    const maxLeft = Math.max(VIEWPORT_MARGIN_PX, window.innerWidth - size - VIEWPORT_MARGIN_PX);
    const maxTop = Math.max(VIEWPORT_MARGIN_PX, window.innerHeight - size - VIEWPORT_MARGIN_PX);
    return {
      left: Math.round(Math.min(maxLeft, Math.max(VIEWPORT_MARGIN_PX, left))),
      top: Math.round(Math.min(maxTop, Math.max(VIEWPORT_MARGIN_PX, top)))
    };
  }

  private normalize(raw: AssistantFabPosition | null | undefined): AssistantFabPosition | null {
    if (!raw || typeof raw !== 'object') {
      return null;
    }
    const x = Number(raw.xRatio);
    const y = Number(raw.yRatio);
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      return null;
    }
    return { xRatio: this.clamp01(x), yRatio: this.clamp01(y) };
  }

  private clamp01(value: number): number {
    if (value < 0) {
      return 0;
    }
    if (value > 1) {
      return 1;
    }
    return value;
  }

  private authHeaders(): Observable<HttpHeaders> {
    return from(this.keycloak.getToken()).pipe(
      map(
        (token: string) =>
          new HttpHeaders({
            Accept: 'application/json',
            'Content-Type': 'application/json; charset=UTF-8',
            Authorization: 'Bearer ' + token
          })
      )
    );
  }
}
