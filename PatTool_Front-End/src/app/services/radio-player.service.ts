import { Injectable } from '@angular/core';
import { NavigationStart, Router } from '@angular/router';
import { BehaviorSubject, Subject, Subscription } from 'rxjs';
import { KeycloakService } from '../keycloak/keycloak.service';
import { bustRadioStreamUrl } from '../radio-watcher/radio-playback-guard';
import { ApiService, RadioStation } from './api.service';

export interface RadioFloatingState {
  open: boolean;
  minimized: boolean;
  station: RadioStation | null;
  /**
   * Invisible shell host used only to keep Document / OS Picture-in-Picture alive across routes.
   * The World Receiver cabinet still renders so it can be moved into the PiP window.
   */
  pipHostOnly?: boolean;
  /**
   * After the stream starts, open Document PiP with the floating World Receiver face
   * (same look as PiP from the Radio page).
   */
  autoPip?: boolean;
}

@Injectable({ providedIn: 'root' })
export class RadioPlayerService {
  private readonly stateSubject = new BehaviorSubject<RadioFloatingState>({
    open: false,
    minimized: false,
    station: null,
    pipHostOnly: false,
    autoPip: false
  });

  private readonly resumeOnPageSubject = new Subject<RadioStation>();
  readonly resumeOnPage$ = this.resumeOnPageSubject.asObservable();

  private pendingResumeStation: RadioStation | null = null;
  private favoritesSnapshot: RadioStation[] = [];
  /** Station started from the navigation click, before the radio page exists. */
  private primedKey = '';
  private primedUntil = 0;
  /** Last station key already sent to the account, so a replay does not write again. */
  private rememberedKey = '';
  private rememberSub?: Subscription;

  constructor(
    private api: ApiService,
    private keycloak: KeycloakService,
    router: Router
  ) {
    router.events.subscribe((event) => {
      if (!(event instanceof NavigationStart)) {
        return;
      }
      const url = (event.url || '').toLowerCase();
      if (!url.includes('radio-watcher')) {
        return;
      }
      this.primeContinuePlayback();
    });
  }

  readonly state$ = this.stateSubject.asObservable();

  get snapshot(): RadioFloatingState {
    return this.stateSubject.value;
  }

  get isOpen(): boolean {
    return this.stateSubject.value.open;
  }

  /**
   * One audio element for the page and the floating bar.
   * It lives outside any route view, so changing pages does not drop the stream.
   */
  private liveAudio: HTMLAudioElement | null = null;

  get audio(): HTMLAudioElement {
    if (!this.liveAudio && typeof document !== 'undefined') {
      const el = document.createElement('audio');
      el.preload = 'none';
      el.crossOrigin = 'anonymous';
      el.setAttribute('playsinline', '');
      el.setAttribute('webkit-playsinline', '');
      el.dataset['patRadio'] = '1';
      el.dataset['patKeepAlive'] = '1';
      el.autoplay = true;
      // opacity:0 makes Chrome treat the element as hidden and refuse sound after a reload.
      el.style.cssText = 'position:fixed;width:8px;height:8px;opacity:0.02;pointer-events:none;left:0;bottom:0;';
      document.body.appendChild(el);
      this.liveAudio = el;
    }
    return this.liveAudio as HTMLAudioElement;
  }

  stationKey(station: { id?: string; streamUrl?: string } | null | undefined): string {
    return (station?.id || station?.streamUrl || '').trim();
  }

  /** True when this element is already playing that station. Do not reopen the socket. */
  isLive(el: HTMLAudioElement | null | undefined, station: { id?: string; streamUrl?: string } | null | undefined): boolean {
    if (!el || !el.src || el.ended || el.error) {
      return false;
    }
    const key = this.stationKey(station);
    if (!key || (el.dataset['patStationId'] || '') !== key) {
      return false;
    }
    if (!el.paused) {
      return true;
    }
    return this.primedKey === key && Date.now() < this.primedUntil;
  }

  /**
   * Open the last station during the click that navigates to Radio.
   * The radio page itself loads later, after the browser has dropped that gesture.
   * Continuer is unrelated: it only keeps playback when leaving Radio.
   */
  primeContinuePlayback(): void {
    // F5 has no click. Starting play() here only races the page restore and aborts it.
    if (typeof navigator !== 'undefined') {
      const activation = navigator.userActivation;
      if (activation && !activation.isActive) {
        return;
      }
    }
    const station = this.readLastStation();
    if (!station?.streamUrl || !station.name) {
      return;
    }
    const el = this.audio;
    const key = this.stationKey(station);
    if (this.isLive(el, station)) {
      return;
    }
    delete el.dataset['patUserPaused'];
    delete el.dataset['patSkipBackground'];
    el.dataset['patStationId'] = key;
    el.muted = false;
    if (el.volume <= 0) {
      el.volume = 1;
    }
    const url = (station.streamUrl || '').toLowerCase();
    const codec = (station.codec || '').toLowerCase();
    const hls = url.includes('.m3u8') || codec.includes('mpegurl') || codec.includes('m3u8') || codec.includes('hls');
    if (hls && !el.src) {
      return;
    }
    if (!hls) {
      el.src = bustRadioStreamUrl(this.api.radioStreamProxyUrl(station.streamUrl));
    }
    this.primedKey = key;
    this.primedUntil = Date.now() + 8000;
    const pending = el.play();
    if (pending && typeof pending.catch === 'function') {
      pending.catch(() => {
        if (this.primedKey === key) {
          this.primedKey = '';
          this.primedUntil = 0;
        }
      });
    }
  }

  /**
   * The station that is on air. Survives a reload so Continuer can select it again.
   * Written for a page click and for a preset on the floating receiver.
   */
  rememberStation(station: RadioStation | null | undefined): void {
    const snapshot = this.coerceStation(station);
    if (!snapshot?.name || !snapshot.streamUrl) {
      return;
    }
    // Compact payload only — a fat logo used to blow the quota and leave nothing stored.
    const compact: RadioStation = {
      id: snapshot.id || '',
      name: snapshot.name,
      streamUrl: snapshot.streamUrl,
      country: snapshot.country,
      codec: snapshot.codec,
      bitrate: snapshot.bitrate
    };
    try {
      if (compact.id) {
        localStorage.setItem('pattool.radio.last-id', compact.id);
      }
      localStorage.setItem('pattool.radio.last-station', JSON.stringify(compact));
      // Confirm the write. If quota still fails, drop bitrate and retry once.
      if (!localStorage.getItem('pattool.radio.last-station')) {
        localStorage.setItem(
          'pattool.radio.last-station',
          JSON.stringify({ id: compact.id, name: compact.name, streamUrl: compact.streamUrl })
        );
      }
    } catch {
      try {
        localStorage.setItem(
          'pattool.radio.last-station',
          JSON.stringify({ id: compact.id, name: compact.name, streamUrl: compact.streamUrl })
        );
      } catch {
        /* private mode */
      }
    }
    const key = this.stationKey(compact);
    if (!key || !this.keycloak.isLoggedIn()) {
      return;
    }
    if (key === this.rememberedKey) {
      return;
    }
    this.rememberedKey = key;
    this.rememberSub?.unsubscribe();
    this.rememberSub = this.api.saveRadioLastStation(compact).subscribe({
      error: () => {
        // Allow a later click to retry the account write.
        if (this.rememberedKey === key) {
          this.rememberedKey = '';
        }
      }
    });
  }

  loadLastStation(): RadioStation | null {
    return this.readLastStation();
  }

  /** Accepts the shapes this app and the radio catalog have stored. */
  coerceStation(raw: unknown): RadioStation | null {
    let value = raw;
    if (typeof value === 'string') {
      const text = value.trim();
      if (!text) {
        return null;
      }
      try {
        value = JSON.parse(text);
      } catch {
        return { id: text, name: '', streamUrl: '' };
      }
    }
    if (!value || typeof value !== 'object') {
      return null;
    }
    const bag = value as Record<string, unknown>;
    const nested = bag['station'];
    if (nested && typeof nested === 'object') {
      return this.coerceStation(nested);
    }
    const pick = (...keys: string[]): string => {
      for (const key of keys) {
        const v = bag[key];
        if (typeof v === 'string' && v.trim()) {
          return v.trim();
        }
      }
      return '';
    };
    const id = pick('id', 'stationuuid', 'stationId');
    const name = pick('name', 'title');
    const streamUrl = pick('streamUrl', 'stream_url', 'url_resolved', 'url');
    if (!id && !name && !streamUrl) {
      return null;
    }
    const bitrate = Number(bag['bitrate']);
    return {
      id,
      name,
      streamUrl,
      logo: pick('logo', 'favicon'),
      tags: pick('tags'),
      country: pick('country', 'countrycode'),
      codec: pick('codec'),
      bitrate: Number.isFinite(bitrate) ? bitrate : undefined,
      language: pick('language'),
      homepage: pick('homepage')
    };
  }

  private readLastStation(): RadioStation | null {
    try {
      const raw = localStorage.getItem('pattool.radio.last-station');
      const parsed = raw ? this.coerceStation(raw) : null;
      if (parsed?.streamUrl || parsed?.name || parsed?.id) {
        return parsed;
      }
      const id = (localStorage.getItem('pattool.radio.last-id') || '').trim();
      return id ? { id, name: '', streamUrl: '' } : null;
    } catch {
      return null;
    }
  }

  /** Favorites used as preset buttons on the floating World Receiver. */
  get favorites(): RadioStation[] {
    return this.favoritesSnapshot;
  }

  setFavorites(stations: RadioStation[] | null | undefined): void {
    this.favoritesSnapshot = Array.isArray(stations) ? stations.map((s) => ({ ...s })) : [];
  }

  openFloating(
    station: RadioStation,
    options?: { pipHostOnly?: boolean; autoPip?: boolean; minimized?: boolean }
  ): void {
    if (!station?.streamUrl && !station?.id) {
      return;
    }
    this.rememberStation(station);
    this.clearPendingResume();
    const pipHostOnly = !!options?.pipHostOnly;
    const autoPip = !!options?.autoPip || pipHostOnly;
    this.stateSubject.next({
      open: true,
      minimized: options?.minimized != null ? !!options.minimized : pipHostOnly,
      station: { ...station },
      pipHostOnly,
      autoPip
    });
  }

  setStation(station: RadioStation): void {
    this.rememberStation(station);
    if (!this.stateSubject.value.open) {
      this.openFloating(station);
      return;
    }
    // Only swap the station — keep PiP / World Receiver / minimized flags as-is.
    // (Previously this forced minimized + cleared pipHostOnly, which collapsed the
    // cabinet into the compact toolbar when using preset buttons.)
    this.stateSubject.next({
      ...this.stateSubject.value,
      station: { ...station }
    });
  }

  minimize(): void {
    if (!this.stateSubject.value.open) {
      return;
    }
    this.stateSubject.next({ ...this.stateSubject.value, minimized: true });
  }

  restore(): void {
    if (!this.stateSubject.value.open) {
      return;
    }
    this.stateSubject.next({
      ...this.stateSubject.value,
      minimized: false,
      pipHostOnly: false,
      autoPip: false
    });
  }

  /** Hide the in-page shell while the cabinet lives in the outside-browser window. */
  presentOutside(): void {
    if (!this.stateSubject.value.open) {
      return;
    }
    this.stateSubject.next({
      ...this.stateSubject.value,
      minimized: false,
      pipHostOnly: true,
      autoPip: false
    });
  }

  private keepStreamOnClose = false;

  /** True once, when the page is taking the live element back without reopening the socket. */
  takeKeepStream(): boolean {
    const keep = this.keepStreamOnClose;
    this.keepStreamOnClose = false;
    return keep;
  }

  /**
   * Close the floating radio.
   * By default asks the radio page to resume the last station.
   * keepStream leaves the shared audio element playing.
   */
  close(options?: { resumeOnPage?: boolean; keepStream?: boolean }): void {
    const station = this.stateSubject.value.station;
    const wasOpen = this.stateSubject.value.open;
    this.keepStreamOnClose = !!options?.keepStream;
    this.stateSubject.next({
      open: false,
      minimized: false,
      station: null,
      pipHostOnly: false,
      autoPip: false
    });
    if (wasOpen && options?.resumeOnPage !== false && station) {
      this.pendingResumeStation = station;
      this.resumeOnPageSubject.next(station);
    } else {
      this.clearPendingResume();
    }
  }

  consumePendingResume(): RadioStation | null {
    const s = this.pendingResumeStation;
    this.pendingResumeStation = null;
    return s;
  }

  clearPendingResume(): void {
    this.pendingResumeStation = null;
  }
}
