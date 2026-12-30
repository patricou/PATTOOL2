import { Injectable } from '@angular/core';
import { HttpClient, HttpErrorResponse, HttpHeaders, HttpParams } from '@angular/common/http';
import { KeycloakService } from '../keycloak/keycloak.service';
import { Observable, Subject, Subscription, from, of, throwError } from 'rxjs';
import { map, switchMap, catchError } from 'rxjs/operators';
import { environment } from '../../environments/environment';
import type { ReliefHorizon } from '../relief-finder/relief-horizon';

/**
 * Per-user North calibration of the ISS compass (GET/PUT /external/globe/iss/compass/calibration).
 * Four identification methods are supported:
 * - 'sensor': North handled by the device sensors (offset 0).
 * - 'manual': user pointed the phone top to North; offset corrects the raw heading.
 * - 'gps':    calibrated by walking (true GPS course).
 * - 'sun':    calibrated by aiming at the Sun (computed solar azimuth).
 * - 'mouse':  calibrated by clicking/dragging North on the compass dial.
 */
export interface IssCompassCalibration {
  method: 'sensor' | 'manual' | 'gps' | 'sun' | 'mouse';
  northOffsetDeg: number;
  calibratedAt?: string | null;
}

export interface CompassHeadingModePref {
  headingMode: string;
}

export interface AstroLastTarget {
  kind: 'planet' | 'star' | 'galaxy' | 'deepsky' | 'constellation' | 'custom' | 'iss' | 'ground';
  id?: string;
  customRaHours?: number;
  customDecDeg?: number;
  customName?: string;
  /** Epoch ms — used to pick the newest of local vs Mongo (username key). */
  updatedAtMs?: number;
}

/** Point GPS visé depuis le viseur (GET/POST /astro/ground-positions). */
export interface AstroGroundPosition {
  id?: string;
  name: string;
  description?: string | null;
  lat: number;
  lon: number;
  altM?: number | null;
  address?: string | null;
  ownerUsername?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface AstroFinderTrailPref {
  enabled?: boolean;
  satMinutes?: number;
  skyMinutes?: number;
}

export interface AstroMaxMagnitudePref {
  maxMagnitude: number;
}

export interface AstroAlignCuePref {
  mode: 'off' | 'beep' | 'vibrate';
}

export interface AstroTickerPref {
  enabled: boolean;
}

export interface NewsTickerPref {
  enabled: boolean;
}

export type UserTickerPage = 'radio' | 'tv' | 'youtube' | 'currency' | 'stock' | 'globe';

/** Last News page source (NewsData.io / NewsAPI / RSS + feed), persisted per user. */
export interface NewsSourcePreference {
  provider: 'newsdata' | 'newsapi' | 'rss';
  rssFeedId?: string;
  rssFeedUrl?: string;
  rssFeedName?: string;
}

export interface DirectionPattoolSamplePayload {
  sessionId: string;
  poseId: string;
  poseIndex: number;
  expectedAz: number | null;
  expectedEl: number;
  capturedAt: string;
  userAgent: string;
  quat: number[] | null;
  mag: { x: number; y: number; z: number } | null;
  accel: { x: number; y: number; z: number } | null;
  gyro: { x: number; y: number; z: number } | null;
  orient: {
    alpha: number | null;
    beta: number | null;
    gamma: number | null;
    absolute: boolean;
    webkit: number | null;
  } | null;
  screenAngle: number;
  gps: { lat: number | null; lon: number | null; heading: number | null };
  computed: {
    az: number | null;
    el: number | null;
    rl: number | null;
    source: string | null;
    lookEast?: number | null;
    lookNorth?: number | null;
    lookUp?: number | null;
  };
  extras?: Record<string, unknown>;
}

export interface DirectionPattoolSaveResult {
  id: string;
  sessionId: string;
  poseId: string;
  ownerUsername?: string;
  count: number;
}

export interface DirectionPattoolExport {
  version: number;
  kind: string;
  ownerUsername?: string;
  exportedAt: string;
  count: number;
  samples: DirectionPattoolSamplePayload[];
}

/** Couple position GPS / cible visuelle (GET/POST /direction/cibles). */
export interface DirectionCible {
  id?: string;
  name: string;
  userLat?: number | null;
  userLon?: number | null;
  userAccM?: number | null;
  phoneHeadingDeg?: number | null;
  refAzimuthDeg?: number | null;
  phoneElevationDeg?: number | null;
  markLat?: number | null;
  markLon?: number | null;
  markAltM?: number | null;
  markAddress?: string | null;
  clearMark?: boolean | null;
  photoDataUrl?: string | null;
  active?: boolean;
  ownerUsername?: string;
  createdAt?: string;
  updatedAt?: string;
}

/** Current state of a tracked flight (proxy GET /external/globe/flight/state, OpenSky Network). */
export interface FlightState {
  icao24?: string | null;
  callsign?: string | null;
  originCountry?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  baroAltitudeM?: number | null;
  geoAltitudeM?: number | null;
  velocityMs?: number | null;
  trueTrackDeg?: number | null;
  verticalRateMs?: number | null;
  onGround?: boolean | null;
  lastContact?: number | null;
  /** ICAO code of estimated departure airport (OpenSky flights/aircraft). */
  departureAirport?: string | null;
  /** ICAO code of estimated arrival airport (OpenSky flights/aircraft). */
  arrivalAirport?: string | null;
  departureAirportName?: string | null;
  arrivalAirportName?: string | null;
  departureAirportIata?: string | null;
  arrivalAirportIata?: string | null;
  /** Municipality for departure airport (ICAO lookup). */
  departureCity?: string | null;
  /** Municipality for arrival airport (ICAO lookup). */
  arrivalCity?: string | null;
  /** Destination country (ICAO lookup or adsbdb). */
  arrivalCountry?: string | null;
  /** Estimated departure time (OpenSky firstSeen, Unix epoch seconds UTC). */
  departureTimeEpoch?: number | null;
  /** Estimated arrival time (OpenSky lastSeen, Unix epoch seconds UTC). */
  arrivalTimeEpoch?: number | null;
  /** Provider that supplied this position: opensky or flightaware. */
  dataSource?: 'opensky' | 'flightaware' | null;
}

/** Per-user satellite overlay switches (GET/PUT /external/globe/satellites/overlays). */
export interface GlobeSatelliteOverlayPrefs {
  enabled?: Record<string, boolean> | null;
  futureTraceEnabled?: boolean | null;
  futureTraceMinutes?: number | null;
  futureTraceEnabledById?: Record<string, boolean> | null;
}

/** Per-user last tracked flight (GET/PUT /external/globe/flight/tracking). */
export interface FlightTrackingPreference {
  mode: 'callsign' | 'icao24';
  query: string;
  pollIntervalSec?: number | null;
  source?: 'flightaware' | 'opensky' | null;
}

/** Per-user trace viewer switches and basemap (GET/PUT /external/trace-viewer/preferences). */
export interface TraceViewerPreference {
  showAddress?: boolean | null;
  showWeather?: boolean | null;
  showWeatherStations?: boolean | null;
  autoRefreshRadar?: boolean | null;
  showHikingTrailsOverlay?: boolean | null;
  showCyclingTrailsOverlay?: boolean | null;
  showMtbTrailsOverlay?: boolean | null;
  showRailwayOverlay?: boolean | null;
  showSlopesOverlay?: boolean | null;
  showRidingOverlay?: boolean | null;
  showPlacesOverlay?: boolean | null;
  /** Double-click the map to show photos around that point. */
  showMapPhotos?: boolean | null;
  /** Green direction arrows and their distance on the map. */
  showDirectionArrows?: boolean | null;
  followDeviceLocation?: boolean | null;
  keepScreenAwake?: boolean | null;
  showGpsCoordinates?: boolean | null;
  baseLayerId?: string | null;
  /** Empty = no second basemap. */
  secondaryBaseLayerId?: string | null;
  /** 0 = first basemap only, 100 = second basemap only. */
  basemapBlend?: number | null;
  /** When true, the 3D camera realigns its altitude when movement stops. */
  reliefAltitudeAuto?: boolean | null;
  /** Photo sites the user turned off. Empty means every site is searched. */
  disabledPoiPhotoSources?: string[] | null;
  /** Thumbnails of geotagged photos drawn on the map. */
  showPoiPhotoPins?: boolean | null;
  /** Vector 3D names and texts stay above a second basemap. */
  reliefLabelsOnTop?: boolean | null;
  /** Building volumes on every 3D basemap. */
  reliefBuildings?: boolean | null;
  /** Contours, paths, lifts, pistes, cycle routes and protected areas on every basemap. */
  reliefMapLines?: boolean | null;
  /** Last 2D / 3D choice. Default true: relief maps open in 3D. */
  relief3d?: boolean | null;
  /** Altitude rainbow on the 3D relief. */
  elevationColors?: boolean | null;
  /** Use the tile pack stored on this device. */
  offlineUseDevice?: boolean | null;
  /** Last 3D camera tilt, degrees. */
  reliefPitch?: number | null;
  /** north, heading or fixed. */
  mapOrientation?: string | null;
  /** Mobile: phone tilt drives the 3D camera while Nord is on. */
  reliefTiltFollow?: boolean | null;
  /** Photo search radius in metres. */
  poiPhotoRadiusM?: number | null;
  /** Last cartes.gouv.fr embed layer. */
  cartesGouvLayerId?: string | null;
  /** Custom photo card position. A zero-size box means the default corner. */
  poiPhotoBox?: { left: number; top: number; width: number; height: number } | null;
  /** Last map center, zoom and direction. Missing until the viewer has been closed once. */
  mapCenterLat?: number | null;
  mapCenterLng?: number | null;
  mapZoom?: number | null;
  mapBearing?: number | null;
  persisted?: boolean | null;
}

/** Waypoint of a full flight track (OpenSky /tracks/all). */
export interface FlightTrackPoint {
  time?: number | null;
  latitude?: number | null;
  longitude?: number | null;
  baroAltitudeM?: number | null;
  trueTrackDeg?: number | null;
  onGround?: boolean | null;
}

/** Full flight trajectory from departure to arrival (or current position if in flight). */
export interface FlightTrack {
  icao24?: string | null;
  callsign?: string | null;
  startTime?: number | null;
  endTime?: number | null;
  points?: FlightTrackPoint[] | null;
}

/** ISS visible-pass e-mail alert configuration (GET/PUT /external/globe/iss/alert, per user). */
export interface IssAlertConfig {
  enabled: boolean;
  email: string;
  place: string;
  placeLabel: string;
  lat: number | null;
  lon: number | null;
  minQuality: string;
  leadMinutes: number;
}

/** One user's ISS alert (GET /external/globe/iss/alerts, admin only). */
export interface IssAlertAdminEntry {
  userId: string;
  owner?: string;
  enabled: boolean;
  email: string;
  place: string;
  placeLabel: string;
  lat?: number | null;
  lon?: number | null;
  minQuality: string;
}

/** Shared ISS globe UI switches (GET/PUT /external/globe/iss/global-prefs, all users). */
export interface GlobeIssGlobalPrefs {
  overlayEnabled?: boolean;
  historicalTraceEnabled?: boolean;
  historicalTraceDatesEnabled?: boolean;
  traceVisible?: boolean;
  keepEarthCentered?: boolean;
  tickerEnabled?: boolean;
  liveEmbedEnabled?: boolean;
  liveHdEmbedEnabled?: boolean;
  pollIntervalSec?: number;
}

/** One forecast source payload from GET /external/weather/forecast/stream (SSE). */
export interface ForecastSourceStreamEvent {
  source: 'openweathermap' | 'open-meteo' | 'meteofrance';
  list?: any[];
  error?: string;
}

export interface TelegramStatus {
  connected?: boolean;
  error?: string;
  message?: string;
  botId?: number;
  botUsername?: string;
  botFirstName?: string;
  canJoinGroups?: boolean;
  canReadAllGroupMessages?: boolean;
  tokenHint?: string;
  connectedAt?: number;
}

export interface TelegramMessage {
  id?: number;
  date?: number;
  text?: string;
  caption?: string;
  fromName?: string;
  outgoing?: boolean;
  mediaKind?: string;
  fileId?: string;
  fileName?: string;
  mimeType?: string;
}

export interface TelegramChat {
  id?: string;
  type?: string;
  title?: string;
  username?: string;
  firstName?: string;
  lastName?: string;
  messages?: TelegramMessage[];
}

export interface TelegramInbox {
  connected?: boolean;
  error?: string;
  message?: string;
  chats?: TelegramChat[];
}

export interface TelegramEmbed {
  ok?: boolean;
  error?: string;
  channel?: string;
  messageId?: number;
  embedUrl?: string;
  postUrl?: string;
}

export type ArtisansSource = 'sirene' | 'osm';
export type ArtisansCacheMode = 'cache' | 'both' | 'api';

export interface ArtisansNearbyItem {
  id?: string;
  source?: ArtisansSource;
  name?: string;
  /** SIRENE legal / company name when it differs from the shop sign. */
  legalName?: string;
  activity?: string;
  activityCode?: string;
  tradeKey?: string;
  address?: string;
  city?: string;
  postalCode?: string;
  lat?: number;
  lon?: number;
  distanceKm?: number;
  url?: string;
  website?: string;
  phone?: string;
  brand?: string;
  wikidata?: string;
  brandWikidata?: string;
  openingHours?: string;
  /** Currently closed according to OSM opening_hours (Europe/Paris). */
  closed?: boolean;
}

/** GET/PUT /api/external/artisans/favorites — per authenticated user */
export interface ArtisansFavorites {
  items?: ArtisansNearbyItem[];
}

/** GET/PUT /api/external/artisans/preferences — per authenticated user */
export interface ArtisansPreferences {
  radiusKm?: number;
  perPage?: number;
  mapListOnly?: boolean;
}

/** GET/PUT /api/external/audio/equalizer — per authenticated user */
export interface AudioEqualizerPreference {
  settings?: object | null;
  userPreset?: object | null;
  persisted?: boolean;
}

export interface ArtisansNearbyResponse {
  source?: ArtisansSource;
  cacheMode?: ArtisansCacheMode;
  cacheCount?: number;
  lat?: number;
  lon?: number;
  radiusKm?: number;
  trade?: string;
  placeLabel?: string;
  total?: number;
  page?: number;
  perPage?: number;
  items?: ArtisansNearbyItem[];
  /** All geolocated matches in the radius (cache / both), not only the current list page. */
  mapItems?: ArtisansNearbyItem[];
  /** Distinct cities in the full match (before the city filter). */
  cities?: string[];
}

export interface ArtisansCacheStatus {
  source?: ArtisansSource;
  count?: number;
  cleared?: number;
  trades?: ArtisansCacheTradeCount[];
}

export interface ArtisansCacheTradeCount {
  trade?: string;
  count?: number;
}

@Injectable()
export class ApiService {

  private API_URL: string = environment.API_URL;

  constructor(private _http: HttpClient, private _keycloakService: KeycloakService) {
  }

  // Get the header with token for Keycloak Security
  private getHeaderWithToken(): Observable<HttpHeaders> {
    return this.authHeaders(true);
  }

  /**
   * Webcam last/favorites are optional. getToken() must not call login() here:
   * a refresh failure reloaded /tools/webcam in a loop.
   */
  private webcamAuthHeaders(): Observable<HttpHeaders> {
    return this.authHeaders(false);
  }

  /** ISO-8601 instant when this PATTOOL process last started. */
  getServerStartedAt(): Observable<string | null> {
    return this.getHeaderWithToken().pipe(
      switchMap(headers => this._http.get<{ startedAt?: string }>(this.API_URL + 'system/ping', { headers })),
      map(body => body?.startedAt || null),
      catchError(() => of(null))
    );
  }

  private authHeaders(redirectOnFailure: boolean): Observable<HttpHeaders> {
    return from(this._keycloakService.getToken({ redirectOnFailure })).pipe(
      map((token: string) => {
        return new HttpHeaders({
          'Accept': 'application/json',
          'Content-Type': 'application/json; charset=UTF-8',
          'Authorization': 'Bearer ' + token
        });
      })
    );
  }

  /**
   * Get current weather for a city
   * @param city City name
   * @param countryCode Optional country code
   */
  getCurrentWeather(city: string, countryCode?: string): Observable<any> {
    return this.getHeaderWithToken().pipe(
      switchMap(headers => {
        let params = new HttpParams().set('city', city);
        if (countryCode) {
          params = params.set('countryCode', countryCode);
        }
        return this._http.get(this.API_URL + 'external/weather/current', { 
          headers: headers,
          params: params
        });
      })
    );
  }

  /**
   * Get current weather by coordinates
   * @param lat Latitude
   * @param lon Longitude
   * @param alt Optional altitude in meters
   */
  getCurrentWeatherByCoordinates(
    lat: number,
    lon: number,
    alt?: number | null,
    source?: 'openweathermap' | 'open-meteo' | 'meteofrance' | 'meteoswiss'
  ): Observable<any> {
    return this.getHeaderWithToken().pipe(
      switchMap(headers => {
        let params = new HttpParams()
          .set('lat', lat.toString())
          .set('lon', lon.toString());
        if (alt !== null && alt !== undefined && !isNaN(alt)) {
          params = params.set('alt', alt.toString());
        }
        if (source) {
          params = params.set('source', source);
        }
        return this._http.get(this.API_URL + 'external/weather/current/coordinates', { 
          headers: headers,
          params: params
        });
      })
    );
  }

  /**
   * Get 5-day forecast for a city
   * @param city City name
   * @param countryCode Optional country code
   */
  getForecast(city: string, countryCode?: string): Observable<any> {
    return this.getHeaderWithToken().pipe(
      switchMap(headers => {
        let params = new HttpParams().set('city', city);
        if (countryCode) {
          params = params.set('countryCode', countryCode);
        }
        return this._http.get(this.API_URL + 'external/weather/forecast', { 
          headers: headers,
          params: params
        });
      })
    );
  }

  /**
   * Get 5-day forecast by coordinates
   * @param lat Latitude
   * @param lon Longitude
   * @param alt Optional altitude in meters
   */
  getForecastByCoordinates(
    lat: number,
    lon: number,
    alt?: number | null,
    source?: 'openweathermap' | 'open-meteo' | 'meteofrance' | 'meteoswiss',
    horizonHours?: number,
    stepMinutes?: number
  ): Observable<any> {
    return this.getHeaderWithToken().pipe(
      switchMap(headers => {
        let params = new HttpParams()
          .set('lat', lat.toString())
          .set('lon', lon.toString());
        if (alt !== null && alt !== undefined && !isNaN(alt)) {
          params = params.set('alt', alt.toString());
        }
        if (source) {
          params = params.set('source', source);
        }
        if (horizonHours != null && !isNaN(horizonHours)) {
          params = params.set('horizonHours', String(horizonHours));
        }
        if (stepMinutes != null && !isNaN(stepMinutes)) {
          params = params.set('stepMinutes', String(stepMinutes));
        }
        return this._http.get(this.API_URL + 'external/weather/forecast/coordinates', { 
          headers: headers,
          params: params
        });
      })
    );
  }

  /** MeteoSwiss Open Data cache status (forecast + precip map readiness). */
  getMeteoSwissStatus(): Observable<any> {
    return this.getHeaderWithToken().pipe(
      switchMap(headers => this._http.get(this.API_URL + 'external/meteoswiss/status', { headers }))
    );
  }

  /** MeteoSwiss precipitation map animation — available hourly frames. */
  getMeteoSwissPrecipCapabilities(horizonHours?: number): Observable<any> {
    return this.getHeaderWithToken().pipe(
      switchMap(headers => {
        let params = new HttpParams();
        if (horizonHours != null && !isNaN(horizonHours)) {
          params = params.set('horizonHours', String(horizonHours));
        }
        return this._http.get(this.API_URL + 'external/meteoswiss/precip/capabilities', {
          headers,
          params
        });
      })
    );
  }

  /** MeteoSwiss precipitation raster PNG for one UTC epoch (seconds). */
  getMeteoSwissPrecipFrame(dt: number): Observable<Blob> {
    return this.getHeaderWithToken().pipe(
      switchMap(headers => {
        const params = new HttpParams().set('dt', String(dt));
        return this._http.get(this.API_URL + 'external/meteoswiss/precip/frame.png', {
          headers: headers.set('Accept', 'image/png,image/*,application/octet-stream,*/*'),
          params,
          responseType: 'blob'
        });
      })
    );
  }

  /** Aggregated forecast from OWM, Open-Meteo and Météo-France (seamless). */
  getAggregatedForecast(lat: number, lon: number, horizonHours?: number, stepMinutes?: number): Observable<any> {
    return this.getHeaderWithToken().pipe(
      switchMap(headers => {
        let params = new HttpParams()
          .set('lat', lat.toString())
          .set('lon', lon.toString());
        if (horizonHours != null && !isNaN(horizonHours)) {
          params = params.set('horizonHours', String(horizonHours));
        }
        if (stepMinutes != null && !isNaN(stepMinutes)) {
          params = params.set('stepMinutes', String(stepMinutes));
        }
        return this._http.get(this.API_URL + 'external/weather/forecast/aggregated', {
          headers,
          params
        });
      })
    );
  }

  /**
   * SSE stream of forecast sources — each provider is emitted as soon as its upstream call completes.
   * Unsubscribing aborts the underlying fetch and cancels the stream reader.
   */
  streamForecastSources(
    lat: number,
    lon: number,
    horizonHours?: number,
    stepMinutes?: number,
    signal?: AbortSignal
  ): Observable<ForecastSourceStreamEvent> {
    const eventSubject = new Subject<ForecastSourceStreamEvent>();
    const abortController = new AbortController();
    const streamState: { reader: ReadableStreamDefaultReader<Uint8Array> | null } = { reader: null };
    let tokenSubscription: Subscription | null = null;

    const abortFromExternal = (): void => abortController.abort();
    if (signal) {
      if (signal.aborted) {
        return new Observable((subscriber) => {
          subscriber.complete();
          return undefined;
        });
      }
      signal.addEventListener('abort', abortFromExternal, { once: true });
    }

    tokenSubscription = this.getHeaderWithToken().subscribe({
      next: (headers) => {
        if (abortController.signal.aborted) {
          return;
        }
        const token = headers.get('Authorization') || '';
        const params = new URLSearchParams({
          lat: String(lat),
          lon: String(lon)
        });
        if (horizonHours != null && !isNaN(horizonHours)) {
          params.set('horizonHours', String(horizonHours));
        }
        if (stepMinutes != null && !isNaN(stepMinutes)) {
          params.set('stepMinutes', String(stepMinutes));
        }
        const url = `${this.API_URL}external/weather/forecast/stream?${params.toString()}`;
        this.consumeForecastSourceStream(url, token, eventSubject, abortController.signal, streamState).catch((err) => {
          if (!abortController.signal.aborted) {
            eventSubject.error(err);
          }
        });
      },
      error: (err) => {
        if (!abortController.signal.aborted) {
          eventSubject.error(err);
        }
      }
    });

    return new Observable<ForecastSourceStreamEvent>((subscriber) => {
      const subscription = eventSubject.subscribe(subscriber);
      return () => {
        abortController.abort();
        if (signal) {
          signal.removeEventListener('abort', abortFromExternal);
        }
        tokenSubscription?.unsubscribe();
        tokenSubscription = null;
        streamState.reader?.cancel().catch(() => undefined);
        streamState.reader = null;
        subscription.unsubscribe();
      };
    });
  }

  private async consumeForecastSourceStream(
    url: string,
    authToken: string,
    subject: Subject<ForecastSourceStreamEvent>,
    signal: AbortSignal,
    streamState: { reader: ReadableStreamDefaultReader<Uint8Array> | null }
  ): Promise<void> {
    const response = await fetch(url, {
      headers: {
        Authorization: authToken,
        Accept: 'text/event-stream'
      },
      cache: 'no-cache',
      signal
    });
    if (signal.aborted) {
      return;
    }
    if (!response.ok) {
      throw new Error(`HTTP error! status: ${response.status}`);
    }
    const reader = response.body?.getReader();
    if (!reader) {
      subject.error(new Error('No reader available'));
      return;
    }
    streamState.reader = reader;
    const decoder = new TextDecoder();
    let buffer = '';
    let currentEventType: string | null = null;
    let currentData = '';

    const flushEvent = (): void => {
      if (!currentEventType) {
        currentData = '';
        return;
      }
      if (currentEventType === 'complete') {
        subject.complete();
      } else if (currentEventType === 'error') {
        subject.error(new Error(currentData || 'stream error'));
      } else {
        try {
          const parsed = JSON.parse(currentData) as ForecastSourceStreamEvent;
          subject.next(parsed);
        } catch {
          subject.error(new Error('Invalid forecast stream payload'));
        }
      }
      currentEventType = null;
      currentData = '';
    };

    while (!signal.aborted) {
      const { done, value } = await reader.read();
      if (signal.aborted) {
        return;
      }
      if (done) {
        flushEvent();
        if (!subject.closed) {
          subject.complete();
        }
        break;
      }
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';
      for (const line of lines) {
        if (line.trim() === '') {
          flushEvent();
          continue;
        }
        if (line.startsWith('event:')) {
          currentEventType = line.slice(6).trim();
        } else if (line.startsWith('data:')) {
          const chunk = line.slice(5).trim();
          currentData = currentData ? `${currentData}\n${chunk}` : chunk;
        }
      }
    }
  }

  getMeteoFranceForecastPreferences(): Observable<MeteoFranceForecastPreference> {
    return this.getHeaderWithToken().pipe(
      switchMap(headers =>
        this._http.get<MeteoFranceForecastPreference>(
          this.API_URL + 'external/meteofrance/forecast/preferences',
          { headers }
        )
      )
    );
  }

  saveMeteoFranceForecastPreferences(
    forecastHorizonHours: number,
    forecastStepMinutes: number
  ): Observable<MeteoFranceForecastPreference> {
    return this.getHeaderWithToken().pipe(
      switchMap(headers =>
        this._http.put<MeteoFranceForecastPreference>(
          this.API_URL + 'external/meteofrance/forecast/preferences',
          { forecastHorizonHours, forecastStepMinutes },
          { headers }
        )
      )
    );
  }


  /** Météo-France radar / DPRadar status. */
  getMeteoFranceStatus(): Observable<any> {
    return this.getHeaderWithToken().pipe(
      switchMap(headers =>
        this._http.get(this.API_URL + 'external/meteofrance/status', { headers })
      )
    );
  }

  /** DPRadar observation metadata (validity_time). */
  getMeteoFranceRadarObservationMeta(
    zone = 'METROPOLE',
    observation = 'REFLECTIVITE',
    maille = 1000
  ): Observable<any> {
    return this.getHeaderWithToken().pipe(
      switchMap(headers => {
        const params = new HttpParams()
          .set('zone', zone)
          .set('observation', observation)
          .set('maille', String(maille));
        return this._http.get(this.API_URL + 'external/meteofrance/radar/observation', { headers, params });
      })
    );
  }

  /** Fetch radar mosaic image via backend (handles auth). */
  fetchRadarMosaicBlob(url: string): Observable<Blob> {
    return this.getHeaderWithToken().pipe(
      switchMap(headers =>
        this._http.get(url, {
          headers: headers.set('Accept', 'image/png,image/*,application/octet-stream,*/*'),
          responseType: 'blob'
        })
      )
    );
  }

  /** RainViewer tile metadata (host + frame paths), proxied by backend. */
  getRainViewerMaps(): Observable<any> {
    return this._http.get(this.API_URL + 'external/radar/rainviewer/maps');
  }

  /** Global radar auto-refresh settings (MongoDB appParameters, all users). */
  getMeteoFranceRadarPreferences(): Observable<MeteoFranceRadarPreference> {
    return this._http.get<MeteoFranceRadarPreference>(
      this.API_URL + 'external/meteofrance/radar/preferences'
    );
  }

  saveMeteoFranceRadarPreferences(
    prefs: Partial<Pick<MeteoFranceRadarPreference, 'radarRefreshSeconds' | 'autoRefreshEnabled'>>
  ): Observable<MeteoFranceRadarPreference> {
    return this.getHeaderWithToken().pipe(
      switchMap(headers =>
        this._http.put<MeteoFranceRadarPreference>(
          this.API_URL + 'external/meteofrance/radar/preferences',
          prefs,
          { headers }
        )
      )
    );
  }

  /** Global map-layer switches + cloud opacity/intensity (MongoDB appParameters, all users). */
  getMeteoFranceMapLayerPreferences(): Observable<MeteoFranceMapLayerPreference> {
    return this._http.get<MeteoFranceMapLayerPreference>(
      this.API_URL + 'external/meteofrance/map-layer/preferences'
    );
  }

  saveMeteoFranceMapLayerPreferences(
    prefs: Partial<
      Pick<
        MeteoFranceMapLayerPreference,
        'showRadar' | 'showCloudLayer' | 'showTemperatureMap' | 'cloudOpacity' | 'cloudIntensity'
      >
    >
  ): Observable<MeteoFranceMapLayerPreference> {
    return this.getHeaderWithToken().pipe(
      switchMap(headers =>
        this._http.put<MeteoFranceMapLayerPreference>(
          this.API_URL + 'external/meteofrance/map-layer/preferences',
          prefs,
          { headers }
        )
      )
    );
  }

  /** Per-user temperature observation cache TTL (MongoDB appParameters). */
  getMeteoFranceTemperatureCachePreferences(): Observable<MeteoFranceTemperatureCachePreference> {
    return this.getHeaderWithToken().pipe(
      switchMap(headers =>
        this._http.get<MeteoFranceTemperatureCachePreference>(
          this.API_URL + 'external/meteofrance/temperature/cache/preferences',
          { headers }
        )
      )
    );
  }

  saveMeteoFranceTemperatureCachePreferences(
    temperatureCacheMinutes: number
  ): Observable<MeteoFranceTemperatureCachePreference> {
    return this.getHeaderWithToken().pipe(
      switchMap(headers =>
        this._http.put<MeteoFranceTemperatureCachePreference>(
          this.API_URL + 'external/meteofrance/temperature/cache/preferences',
          { temperatureCacheMinutes },
          { headers }
        )
      )
    );
  }

  /** Per-user MF/MS station history cache retention (MongoDB appParameters). */
  getMeteoFranceHistoryCachePreferences(): Observable<MeteoFranceHistoryCachePreference> {
    return this.getHeaderWithToken().pipe(
      switchMap(headers =>
        this._http.get<MeteoFranceHistoryCachePreference>(
          this.API_URL + 'external/meteofrance/history/cache/preferences',
          { headers }
        )
      )
    );
  }

  saveMeteoFranceHistoryCachePreferences(
    historyCacheDays: number
  ): Observable<MeteoFranceHistoryCachePreference> {
    return this.getHeaderWithToken().pipe(
      switchMap(headers =>
        this._http.put<MeteoFranceHistoryCachePreference>(
          this.API_URL + 'external/meteofrance/history/cache/preferences',
          { historyCacheDays },
          { headers }
        )
      )
    );
  }

  /** Per-user AROME-PI map playback prefetch window (MongoDB appParameters). */
  getMeteoFranceAromepiPlaybackPreferences(): Observable<MeteoFranceAromepiPlaybackPreference> {
    return this.getHeaderWithToken().pipe(
      switchMap(headers =>
        this._http.get<MeteoFranceAromepiPlaybackPreference>(
          this.API_URL + 'external/meteofrance/aromepi/playback/preferences',
          { headers }
        )
      )
    );
  }

  saveMeteoFranceAromepiPlaybackPreferences(
    prefetchAhead: number
  ): Observable<MeteoFranceAromepiPlaybackPreference> {
    return this.getHeaderWithToken().pipe(
      switchMap(headers =>
        this._http.put<MeteoFranceAromepiPlaybackPreference>(
          this.API_URL + 'external/meteofrance/aromepi/playback/preferences',
          { prefetchAhead },
          { headers }
        )
      )
    );
  }

  /** Clears server-side MF + Open-Meteo temperature observation caches. */
  clearMeteoFranceTemperatureObservationCache(): Observable<MeteoFranceTemperatureCacheClearResult> {
    return this.getHeaderWithToken().pipe(
      switchMap(headers =>
        this._http.post<MeteoFranceTemperatureCacheClearResult>(
          this.API_URL + 'external/meteofrance/temperature/cache/clear',
          {},
          { headers }
        )
      )
    );
  }

  /** Per-user AROME-PI / ARPEGE forecast cache TTL (MongoDB appParameters). */
  getMeteoFranceForecastCachePreferences(): Observable<MeteoFranceForecastCachePreference> {
    return this.getHeaderWithToken().pipe(
      switchMap(headers =>
        this._http.get<MeteoFranceForecastCachePreference>(
          this.API_URL + 'external/meteofrance/forecast/cache/preferences',
          { headers }
        )
      )
    );
  }

  saveMeteoFranceForecastCachePreferences(
    forecastCacheMinutes: number
  ): Observable<MeteoFranceForecastCachePreference> {
    return this.getHeaderWithToken().pipe(
      switchMap(headers =>
        this._http.put<MeteoFranceForecastCachePreference>(
          this.API_URL + 'external/meteofrance/forecast/cache/preferences',
          { forecastCacheMinutes },
          { headers }
        )
      )
    );
  }

  /** Clears in-memory AROME-PI + ARPEGE forecast caches. */
  clearMeteoFranceForecastCaches(): Observable<MeteoFranceForecastCacheClearResult> {
    return this.getHeaderWithToken().pipe(
      switchMap(headers =>
        this._http.post<MeteoFranceForecastCacheClearResult>(
          this.API_URL + 'external/meteofrance/forecast/cache/clear',
          {},
          { headers }
        )
      )
    );
  }

  /** Dense screen grid (~1 cm) — POST list of lat/lon, proxied (MF IDW + Open-Meteo). */
  postWeatherTemperatureLabels(
    points: Array<{ lat: number; lon: number; stationId?: string }>,
    source?: 'meteofrance' | 'open-meteo' | 'openweathermap' | 'meteoswiss',
    refresh?: boolean
  ): Observable<WeatherTemperatureLabelGrid> {
    const body: {
      points: Array<{ lat: number; lon: number; stationId?: string }>;
      source?: string;
      refresh?: boolean;
    } = { points };
    if (source) {
      body.source = source;
    }
    if (refresh) {
      body.refresh = true;
    }
    return this._http.post<WeatherTemperatureLabelGrid>(
      this.API_URL + 'external/weather/map/temperature-labels',
      body
    );
  }

  /** DPObs v2 station temperatures in map bounds (actual station positions, no interpolated grid). */
  getMeteoFranceObsTemperatureLabels(
    minLat: number,
    maxLat: number,
    minLon: number,
    maxLon: number,
    maxStations = 24
  ): Observable<WeatherTemperatureLabelGrid> {
    const params = new HttpParams()
      .set('minLat', String(minLat))
      .set('maxLat', String(maxLat))
      .set('minLon', String(minLon))
      .set('maxLon', String(maxLon))
      .set('maxStations', String(maxStations));
    return this._http.get<WeatherTemperatureLabelGrid>(
      this.API_URL + 'external/meteofrance/obs/temperature-labels',
      { params }
    );
  }

  /** MeteoSwiss SwissMetNet station temperatures in map bounds (ogd-smn, open data). */
  getMeteoSwissObsTemperatureLabels(
    minLat: number,
    maxLat: number,
    minLon: number,
    maxLon: number,
    maxStations = 24
  ): Observable<WeatherTemperatureLabelGrid> {
    const params = new HttpParams()
      .set('minLat', String(minLat))
      .set('maxLat', String(maxLat))
      .set('minLon', String(minLon))
      .set('maxLon', String(maxLon))
      .set('maxStations', String(maxStations));
    return this._http.get<WeatherTemperatureLabelGrid>(
      this.API_URL + 'external/meteoswiss/obs/temperature-labels',
      { params }
    );
  }

  /** Nearest MeteoSwiss SMN station + hourly archived observations (ogd-smn, open data). */
  getMeteoSwissHistoryNearby(
    lat: number,
    lon: number,
    days = 7,
    stationId?: string,
    refresh = false
  ): Observable<any> {
    let params = new HttpParams()
      .set('lat', String(lat))
      .set('lon', String(lon))
      .set('days', String(days));
    if (stationId) {
      params = params.set('stationId', stationId);
    }
    if (refresh) {
      params = params.set('refresh', 'true');
    }
    return this._http.get(this.API_URL + 'external/meteoswiss/obs/history/nearby', { params });
  }

  /** Clears server-side MeteoSwiss SMN hourly history cache. */
  clearMeteoSwissHistoryCache(): Observable<WeatherHistoryCacheClearResult> {
    return this._http.post<WeatherHistoryCacheClearResult>(
      this.API_URL + 'external/meteoswiss/obs/history/cache/clear',
      {}
    );
  }

  /** Grid of current temperatures for map number labels (legacy GET). */
  getWeatherTemperatureLabels(
    minLat: number,
    maxLat: number,
    minLon: number,
    maxLon: number,
    cols: number,
    rows: number,
    maxStations?: number,
    source: 'meteofrance' | 'open-meteo' | 'openweathermap' = 'meteofrance'
  ): Observable<WeatherTemperatureLabelGrid> {
    let params = new HttpParams()
      .set('minLat', String(minLat))
      .set('maxLat', String(maxLat))
      .set('minLon', String(minLon))
      .set('maxLon', String(maxLon))
      .set('cols', String(cols))
      .set('rows', String(rows))
      .set('source', source);
    if (maxStations != null && maxStations > 0) {
      params = params.set('maxStations', String(maxStations));
    }
    return this._http.get<WeatherTemperatureLabelGrid>(
      this.API_URL + 'external/weather/map/temperature-labels',
      { params }
    );
  }

  /** Nearest MF climatological station + archived data (DPClim, proxied). */
  getMeteoFranceClimNearby(
    lat: number,
    lon: number,
    days = 30,
    frequency: 'quotidienne' | 'horaire' = 'quotidienne',
    department?: string,
    stationId?: string,
    refresh = false
  ): Observable<any> {
    let params = new HttpParams()
      .set('lat', String(lat))
      .set('lon', String(lon))
      .set('days', String(days))
      .set('frequency', frequency);
    if (department) {
      params = params.set('department', department);
    }
    if (stationId) {
      params = params.set('stationId', stationId);
    }
    if (refresh) {
      params = params.set('refresh', 'true');
    }
    return this.getHeaderWithToken().pipe(
      switchMap(headers =>
        this._http.get(this.API_URL + 'external/meteofrance/clim/nearby', { headers, params })
      )
    );
  }

  /** Clears server-side MF DPClim nearby response cache. */
  clearMeteoFranceClimCache(): Observable<WeatherHistoryCacheClearResult> {
    return this.getHeaderWithToken().pipe(
      switchMap(headers =>
        this._http.post<WeatherHistoryCacheClearResult>(
          this.API_URL + 'external/meteofrance/clim/cache/clear',
          {},
          { headers }
        )
      )
    );
  }

  /** List climatological stations for a department. */
  getMeteoFranceClimStations(
    department: string,
    frequency: 'quotidienne' | 'horaire' = 'quotidienne'
  ): Observable<any> {
    const params = new HttpParams()
      .set('department', department)
      .set('frequency', frequency);
    return this.getHeaderWithToken().pipe(
      switchMap(headers =>
        this._http.get(this.API_URL + 'external/meteofrance/clim/stations', { headers, params })
      )
    );
  }

  /** AROME-PI WMS capabilities (layers, time steps, domains, elevations). */
  getMeteoFranceAromepiCapabilities(domain?: string, referenceTime?: string): Observable<any> {
    let params = new HttpParams();
    if (domain) {
      params = params.set('domain', domain);
    }
    if (referenceTime) {
      params = params.set('referenceTime', referenceTime);
    }
    return this._http.get(this.API_URL + 'external/meteofrance/aromepi/capabilities', { params });
  }

  /** Current AROME-PI WMS throttle window (429 backoff). */
  getMeteoFranceAromepiThrottle(resetTileHint = false): Observable<{
    aromepiWmsThrottled?: boolean;
    aromepiWmsRetryAfterSeconds?: number;
    aromepiTilesCacheKnown?: boolean;
    aromepiTilesCached?: boolean;
    aromepiCapabilitiesCached?: boolean;
    forecastCacheTtlMinutes?: number;
  }> {
    let params = new HttpParams();
    if (resetTileHint) {
      params = params.set('resetTileHint', 'true');
    }
    return this._http.get<{
      aromepiWmsThrottled?: boolean;
      aromepiWmsRetryAfterSeconds?: number;
      aromepiTilesCacheKnown?: boolean;
      aromepiTilesCached?: boolean;
      aromepiCapabilitiesCached?: boolean;
      forecastCacheTtlMinutes?: number;
    }>(
      this.API_URL + 'external/meteofrance/aromepi/throttle',
      { params }
    );
  }

  /** Nearest Météo-France DPObs observation station for a point. */
  getMeteoFranceNearestObsStation(lat: number, lon: number): Observable<any> {
    const params = new HttpParams()
      .set('lat', String(lat))
      .set('lon', String(lon));
    return this._http.get(this.API_URL + 'external/meteofrance/obs/nearest-station', { params });
  }

  /** Build AROME-PI WMS tile URL (proxied, no JWT required on tile load). */
  buildMeteoFranceAromepiWmsTileUrl(
    z: number | string,
    x: number | string,
    y: number | string,
    layer: string,
    time: string,
    referenceTime: string,
    style?: string,
    domain?: string,
    elevation?: string,
    cacheBust?: number
  ): string {
    let params = new HttpParams()
      .set('layer', layer)
      .set('time', time)
      .set('referenceTime', referenceTime)
      .set('width', '256')
      .set('height', '256');
    if (style) {
      params = params.set('style', style);
    }
    if (domain) {
      params = params.set('domain', domain);
    }
    if (elevation) {
      params = params.set('elevation', elevation);
    }
    if (cacheBust && cacheBust > 0) {
      params = params.set('_', String(cacheBust));
    }
    return `${this.API_URL}external/meteofrance/aromepi/wms/${z}/${x}/${y}?${params.toString()}`;
  }

  /** AROME-PI GetFeatureInfo at a point. */
  getMeteoFranceAromepiFeatureInfo(
    lat: number,
    lon: number,
    layer: string,
    time: string,
    referenceTime: string,
    style?: string,
    domain?: string,
    elevation?: string
  ): Observable<any> {
    let params = new HttpParams()
      .set('lat', String(lat))
      .set('lon', String(lon))
      .set('layer', layer)
      .set('time', time)
      .set('referenceTime', referenceTime);
    if (style) {
      params = params.set('style', style);
    }
    if (domain) {
      params = params.set('domain', domain);
    }
    if (elevation) {
      params = params.set('elevation', elevation);
    }
    return this._http.get(this.API_URL + 'external/meteofrance/aromepi/featureinfo', { params });
  }

  /** AROME-PI point forecast timeline (0–6 h, 15 min steps). */
  getMeteoFranceAromepiPointForecast(
    lat: number,
    lon: number,
    referenceTime?: string,
    layers?: string[],
    domain?: string
  ): Observable<any> {
    let params = new HttpParams()
      .set('lat', String(lat))
      .set('lon', String(lon));
    if (referenceTime) {
      params = params.set('referenceTime', referenceTime);
    }
    if (domain) {
      params = params.set('domain', domain);
    }
    if (layers?.length) {
      layers.forEach((layer) => {
        params = params.append('layers', layer);
      });
    }
    return this._http.get(this.API_URL + 'external/meteofrance/aromepi/point-forecast', { params });
  }

  /** ARPEGE WMS capabilities (layers, time steps, domains, elevations). */
  getMeteoFranceArpegeCapabilities(domain?: string, referenceTime?: string): Observable<any> {
    let params = new HttpParams();
    if (domain) {
      params = params.set('domain', domain);
    }
    if (referenceTime) {
      params = params.set('referenceTime', referenceTime);
    }
    return this._http.get(this.API_URL + 'external/meteofrance/arpege/capabilities', { params });
  }

  /** Current ARPEGE WMS throttle window (429 backoff). */
  getMeteoFranceArpegeThrottle(resetTileHint = false): Observable<{
    arpegeWmsThrottled?: boolean;
    arpegeWmsRetryAfterSeconds?: number;
    arpegeTilesCacheKnown?: boolean;
    arpegeTilesCached?: boolean;
    arpegeCapabilitiesCached?: boolean;
    forecastCacheTtlMinutes?: number;
  }> {
    let params = new HttpParams();
    if (resetTileHint) {
      params = params.set('resetTileHint', 'true');
    }
    return this._http.get<{
      arpegeWmsThrottled?: boolean;
      arpegeWmsRetryAfterSeconds?: number;
      arpegeTilesCacheKnown?: boolean;
      arpegeTilesCached?: boolean;
      arpegeCapabilitiesCached?: boolean;
      forecastCacheTtlMinutes?: number;
    }>(
      this.API_URL + 'external/meteofrance/arpege/throttle',
      { params }
    );
  }

  /** Build ARPEGE WMS tile URL (proxied, no JWT required on tile load). */
  buildMeteoFranceArpegeWmsTileUrl(
    z: number | string,
    x: number | string,
    y: number | string,
    layer: string,
    time: string,
    referenceTime: string,
    style?: string,
    domain?: string,
    elevation?: string
  ): string {
    let params = new HttpParams()
      .set('layer', layer)
      .set('time', time)
      .set('referenceTime', referenceTime)
      .set('width', '256')
      .set('height', '256');
    if (style) {
      params = params.set('style', style);
    }
    if (domain) {
      params = params.set('domain', domain);
    }
    if (elevation) {
      params = params.set('elevation', elevation);
    }
    return `${this.API_URL}external/meteofrance/arpege/wms/${z}/${x}/${y}?${params.toString()}`;
  }

  /** ARPEGE GetFeatureInfo / point value at a location. */
  getMeteoFranceArpegeFeatureInfo(
    lat: number,
    lon: number,
    layer: string,
    time: string,
    referenceTime: string,
    style?: string,
    domain?: string,
    elevation?: string
  ): Observable<any> {
    let params = new HttpParams()
      .set('lat', String(lat))
      .set('lon', String(lon))
      .set('layer', layer)
      .set('time', time)
      .set('referenceTime', referenceTime);
    if (style) {
      params = params.set('style', style);
    }
    if (domain) {
      params = params.set('domain', domain);
    }
    if (elevation) {
      params = params.set('elevation', elevation);
    }
    return this._http.get(this.API_URL + 'external/meteofrance/arpege/featureinfo', { params });
  }

  /** ARPEGE point forecast timeline (0–102 h). */
  getMeteoFranceArpegePointForecast(
    lat: number,
    lon: number,
    referenceTime?: string,
    layers?: string[],
    domain?: string
  ): Observable<any> {
    let params = new HttpParams()
      .set('lat', String(lat))
      .set('lon', String(lon));
    if (referenceTime) {
      params = params.set('referenceTime', referenceTime);
    }
    if (domain) {
      params = params.set('domain', domain);
    }
    if (layers?.length) {
      layers.forEach((layer) => {
        params = params.append('layers', layer);
      });
    }
    return this._http.get(this.API_URL + 'external/meteofrance/arpege/point-forecast', { params });
  }

  /**
   * Get all available altitudes with sources for coordinates.
   * Tries with auth first; if that fails (e.g. not logged in), retries without token (backend allows anonymous GET).
   */
  getAllAltitudes(lat: number, lon: number, alt?: number | null): Observable<any> {
    const url = this.API_URL + 'external/weather/altitudes';
    let params = new HttpParams().set('lat', lat.toString()).set('lon', lon.toString());
    if (alt !== null && alt !== undefined && !isNaN(alt)) {
      params = params.set('alt', alt.toString());
    }
    const requestNoAuth = () => this._http.get(url, {
      headers: new HttpHeaders({ 'Accept': 'application/json', 'Content-Type': 'application/json; charset=UTF-8' }),
      params
    });
    return this.getHeaderWithToken().pipe(
      switchMap(headers => this._http.get(url, { headers: headers, params: params })),
      catchError(() => requestNoAuth())
    );
  }

  /** Cached sea-level elevation (m) for weather-station tooltips. */
  getStationElevation(lat: number, lon: number): Observable<{ altitudeM: number | null; source?: string }> {
    const url = this.API_URL + 'external/weather/elevation';
    const params = new HttpParams().set('lat', lat.toString()).set('lon', lon.toString());
    const requestNoAuth = () => this._http.get<{ altitudeM: number | null; source?: string }>(url, {
      headers: new HttpHeaders({ 'Accept': 'application/json', 'Content-Type': 'application/json; charset=UTF-8' }),
      params
    });
    return this.getHeaderWithToken().pipe(
      switchMap(headers => this._http.get<{ altitudeM: number | null; source?: string }>(url, { headers, params })),
      catchError(() => requestNoAuth())
    );
  }

  /**
   * Batch sea-level elevations for GPX track enrichment (Open-Meteo via backend).
   * Max 100 locations per call.
   */
  lookupElevationsBatch(
    locations: Array<{ lat: number; lon: number }>
  ): Observable<{ altitudesM: Array<number | null>; source?: string | null }> {
    const url = this.API_URL + 'external/weather/elevation/batch';
    const body = { locations: (locations || []).slice(0, 100) };
    const requestNoAuth = () =>
      this._http.post<{ altitudesM: Array<number | null>; source?: string | null }>(url, body, {
        headers: new HttpHeaders({
          Accept: 'application/json',
          'Content-Type': 'application/json; charset=UTF-8'
        })
      });
    return this.getHeaderWithToken().pipe(
      switchMap((headers) => this._http.post<{ altitudesM: Array<number | null>; source?: string | null }>(url, body, { headers })),
      catchError(() => requestNoAuth())
    );
  }

  /**
   * Get API status
   */
  getApiStatus(): Observable<any> {
    return this.getHeaderWithToken().pipe(
      switchMap(headers => this._http.get(this.API_URL + 'external/weather/status', { headers: headers }))
    );
  }

  /**
   * DEM horizon silhouette + OSM named peaks (Relief Finder).
   */
  getReliefHorizon(
    lat: number,
    lon: number,
    radiusKm: number,
    observerAltM?: number | null
  ): Observable<ReliefHorizon> {
    const url = this.API_URL + 'external/relief-finder/horizon';
    let params = new HttpParams()
      .set('lat', lat.toString())
      .set('lon', lon.toString())
      .set('radiusKm', radiusKm.toString());
    if (observerAltM != null && Number.isFinite(observerAltM)) {
      params = params.set('observerAltM', observerAltM.toString());
    }
    const requestNoAuth = () =>
      this._http.get<ReliefHorizon>(url, {
        headers: new HttpHeaders({ Accept: 'application/json' }),
        params
      });
    return this.getHeaderWithToken().pipe(
      switchMap((headers) => this._http.get<ReliefHorizon>(url, { headers, params })),
      catchError(() => requestNoAuth())
    );
  }

  /**
   * Get Thunderforest API key for map tiles
   */
  getThunderforestApiKey(): Observable<string> {
    return this.getHeaderWithToken().pipe(
      switchMap(headers =>
        this._http.get<{apiKey: string}>(this.API_URL + 'external/thunderforest/apikey', { headers: headers })
      ),
      map(response => response.apiKey || '')
    );
  }

  /**
   * Get IGN API key for map tiles
   */
  getIgnApiKey(): Observable<string> {
    return this.getHeaderWithToken().pipe(
      switchMap(headers =>
        this._http.get<{apiKey: string}>(this.API_URL + 'external/ign/apikey', { headers: headers })
      ),
      map(response => response.apiKey || '')
    );
  }

  /**
   * Geocode: address query → list of results (lat, lon, displayName, address).
   * Uses backend proxy to Nominatim.
   */
  geocodeSearch(query: string): Observable<any[]> {
    return this.getHeaderWithToken().pipe(
      switchMap(headers => {
        const params = new HttpParams().set('q', query);
        return this._http.get<any[]>(this.API_URL + 'external/geocode/search', { headers: headers, params: params });
      })
    );
  }

  /**
   * Reverse geocode: (lat, lon) → full Nominatim response (display_name, address, extratags, etc.).
   * Uses backend proxy to Nominatim.
   */
  /**
   * ISS visible pass predictions for a place (geocode + Open Notify via backend).
   * @param index zero-based geocode candidate when the API returns status {@code ambiguous}.
   */
  /** Shared ISS globe UI switch states (MongoDB, same for every user). */
  getIssGlobalPrefs(): Observable<GlobeIssGlobalPrefs> {
    return this._http.get<GlobeIssGlobalPrefs>(this.API_URL + 'external/globe/iss/global-prefs');
  }

  setIssGlobalPrefs(prefs: GlobeIssGlobalPrefs): Observable<GlobeIssGlobalPrefs> {
    return this.getHeaderWithToken().pipe(
      switchMap(headers =>
        this._http.put<GlobeIssGlobalPrefs>(
          this.API_URL + 'external/globe/iss/global-prefs',
          prefs,
          { headers }
        )
      )
    );
  }

  /** ISS trace recording toggle (MongoDB): globe client + server scheduler when enabled. */
  getIssTraceBackgroundRecording(): Observable<{ enabled: boolean; intervalMinutes: number }> {
    return this.getHeaderWithToken().pipe(
      switchMap(headers =>
        this._http.get<{ enabled: boolean; intervalMinutes: number }>(
          this.API_URL + 'external/globe/iss/trace/background',
          { headers }
        )
      )
    );
  }

  setIssTraceBackgroundRecording(enabled: boolean): Observable<{ enabled: boolean; intervalMinutes: number }> {
    return this.getHeaderWithToken().pipe(
      switchMap(headers =>
        this._http.put<{ enabled: boolean; intervalMinutes: number }>(
          this.API_URL + 'external/globe/iss/trace/background',
          { enabled },
          { headers }
        )
      )
    );
  }

  /** ISS trace display point-count limit (when enabled, server caps the returned trace to maxPoints). */
  getIssTraceDisplayLimit(): Observable<{ enabled: boolean; maxPoints: number }> {
    return this.getHeaderWithToken().pipe(
      switchMap(headers =>
        this._http.get<{ enabled: boolean; maxPoints: number }>(
          this.API_URL + 'external/globe/iss/trace/display-limit',
          { headers }
        )
      )
    );
  }

  setIssTraceDisplayLimit(enabled: boolean): Observable<{ enabled: boolean; maxPoints: number }> {
    return this.getHeaderWithToken().pipe(
      switchMap(headers =>
        this._http.put<{ enabled: boolean; maxPoints: number }>(
          this.API_URL + 'external/globe/iss/trace/display-limit',
          { enabled },
          { headers }
        )
      )
    );
  }

  /** Current ISS visible-pass e-mail alert configuration (place watched, recipient, quality). */
  getIssAlertConfig(): Observable<IssAlertConfig> {
    return this.getHeaderWithToken().pipe(
      switchMap(headers =>
        this._http.get<IssAlertConfig>(this.API_URL + 'external/globe/iss/alert', { headers })
      )
    );
  }

  /** All configured ISS alert e-mails (admin only). */
  getIssAlertsAdmin(): Observable<IssAlertAdminEntry[]> {
    return this.getHeaderWithToken().pipe(
      switchMap(headers =>
        this._http.get<IssAlertAdminEntry[]>(this.API_URL + 'external/globe/iss/alerts', { headers })
      )
    );
  }

  /** Delete the current user's ISS alert configuration. */
  deleteIssAlert(): Observable<void> {
    return this.getHeaderWithToken().pipe(
      switchMap(headers =>
        this._http.delete<void>(this.API_URL + 'external/globe/iss/alert', { headers })
      )
    );
  }

  /** Delete one user's ISS alert configuration (admin only). */
  deleteIssAlertAdmin(userId: string): Observable<void> {
    return this.getHeaderWithToken().pipe(
      switchMap(headers =>
        this._http.delete<void>(
          this.API_URL + 'external/globe/iss/alerts/' + encodeURIComponent(userId),
          { headers }
        )
      )
    );
  }

  /** Update the ISS alert configuration (place is geocoded server-side when it changes). */
  setIssAlertConfig(
    body: { enabled?: boolean; email?: string; place?: string; minQuality?: string }
  ): Observable<IssAlertConfig> {
    return this.getHeaderWithToken().pipe(
      switchMap(headers =>
        this._http.put<IssAlertConfig>(this.API_URL + 'external/globe/iss/alert', body, { headers })
      )
    );
  }

  /** Update another user's ISS alert configuration (admin only). */
  setIssAlertConfigAdmin(
    userId: string,
    body: { enabled?: boolean; email?: string; place?: string; minQuality?: string }
  ): Observable<IssAlertConfig> {
    return this.getHeaderWithToken().pipe(
      switchMap(headers =>
        this._http.put<IssAlertConfig>(
          this.API_URL + 'external/globe/iss/alerts/' + encodeURIComponent(userId),
          body,
          { headers }
        )
      )
    );
  }

  /**
   * Saved North calibration of the ISS compass for the current user, or null when none is stored
   * (backend answers 204 No Content, which HttpClient maps to a null body).
   */
  getIssCompassCalibration(): Observable<IssCompassCalibration | null> {
    return this.getHeaderWithToken().pipe(
      switchMap(headers =>
        this._http.get<IssCompassCalibration | null>(
          this.API_URL + 'external/globe/iss/compass/calibration',
          { headers }
        )
      )
    );
  }

  /** Persist the user's chosen North calibration so it is reused on every compass open. */
  setIssCompassCalibration(body: IssCompassCalibration): Observable<IssCompassCalibration> {
    return this.getHeaderWithToken().pipe(
      switchMap(headers =>
        this._http.put<IssCompassCalibration>(
          this.API_URL + 'external/globe/iss/compass/calibration',
          body,
          { headers }
        )
      )
    );
  }

  getCompassHeadingMode(): Observable<CompassHeadingModePref | null> {
    return this.getHeaderWithToken().pipe(
      switchMap(headers =>
        this._http.get<CompassHeadingModePref | null>(
          this.API_URL + 'external/globe/iss/compass/heading-mode',
          { headers }
        )
      ),
      catchError(() => of(null))
    );
  }

  setCompassHeadingMode(headingMode: string): Observable<CompassHeadingModePref> {
    return this.getHeaderWithToken().pipe(
      switchMap(headers =>
        this._http.put<CompassHeadingModePref>(
          this.API_URL + 'external/globe/iss/compass/heading-mode',
          { headingMode },
          { headers }
        )
      )
    );
  }

  getAstroLastTarget(): Observable<AstroLastTarget | null> {
    return this.getHeaderWithToken().pipe(
      switchMap(headers =>
        this._http.get<AstroLastTarget | null>(this.API_URL + 'external/globe/astro/last-target', { headers })
      ),
      catchError(() => of(null))
    );
  }

  setAstroLastTarget(body: AstroLastTarget): Observable<AstroLastTarget> {
    return this.getHeaderWithToken().pipe(
      switchMap(headers =>
        this._http.put<AstroLastTarget>(this.API_URL + 'external/globe/astro/last-target', body, { headers })
      )
    );
  }

  getAstroFinderTrail(): Observable<AstroFinderTrailPref | null> {
    return this.getHeaderWithToken().pipe(
      switchMap(headers =>
        this._http.get<AstroFinderTrailPref | null>(
          this.API_URL + 'external/globe/astro/finder-trail',
          { headers }
        )
      ),
      catchError(() => of(null))
    );
  }

  setAstroFinderTrail(pref: AstroFinderTrailPref): Observable<AstroFinderTrailPref> {
    return this.getHeaderWithToken().pipe(
      switchMap(headers =>
        this._http.put<AstroFinderTrailPref>(
          this.API_URL + 'external/globe/astro/finder-trail',
          pref,
          { headers }
        )
      )
    );
  }

  getAstroMaxMagnitude(): Observable<AstroMaxMagnitudePref | null> {
    return this.getHeaderWithToken().pipe(
      switchMap(headers =>
        this._http.get<AstroMaxMagnitudePref | null>(
          this.API_URL + 'external/globe/astro/max-magnitude',
          { headers }
        )
      ),
      catchError(() => of(null))
    );
  }

  setAstroMaxMagnitude(maxMagnitude: number): Observable<AstroMaxMagnitudePref> {
    return this.getHeaderWithToken().pipe(
      switchMap(headers =>
        this._http.put<AstroMaxMagnitudePref>(
          this.API_URL + 'external/globe/astro/max-magnitude',
          { maxMagnitude },
          { headers }
        )
      )
    );
  }

  getAstroAlignCue(): Observable<AstroAlignCuePref | null> {
    return this.getHeaderWithToken().pipe(
      switchMap(headers =>
        this._http.get<AstroAlignCuePref | null>(
          this.API_URL + 'external/globe/astro/align-cue',
          { headers }
        )
      ),
      catchError(() => of(null))
    );
  }

  setAstroAlignCue(mode: 'off' | 'beep' | 'vibrate'): Observable<AstroAlignCuePref> {
    return this.getHeaderWithToken().pipe(
      switchMap(headers =>
        this._http.put<AstroAlignCuePref>(
          this.API_URL + 'external/globe/astro/align-cue',
          { mode },
          { headers }
        )
      )
    );
  }

  getAstroTicker(): Observable<AstroTickerPref | null> {
    return this.getHeaderWithToken().pipe(
      switchMap(headers =>
        this._http.get<AstroTickerPref | null>(
          this.API_URL + 'external/globe/astro/ticker',
          { headers }
        )
      ),
      catchError(() => of(null))
    );
  }

  setAstroTicker(enabled: boolean): Observable<AstroTickerPref> {
    return this.getHeaderWithToken().pipe(
      switchMap(headers =>
        this._http.put<AstroTickerPref>(
          this.API_URL + 'external/globe/astro/ticker',
          { enabled },
          { headers }
        )
      )
    );
  }

  saveDirectionPattoolSample(body: DirectionPattoolSamplePayload): Observable<DirectionPattoolSaveResult> {
    return this.getHeaderWithToken().pipe(
      switchMap(headers =>
        this._http.post<DirectionPattoolSaveResult>(this.API_URL + 'direction/pattool-cal/samples', body, { headers })
      )
    );
  }

  getDirectionPattoolSamples(): Observable<{
    count: number;
    ownerUsername?: string;
    samples: DirectionPattoolSamplePayload[];
  }> {
    return this.getHeaderWithToken().pipe(
      switchMap(headers =>
        this._http.get<{ count: number; ownerUsername?: string; samples: DirectionPattoolSamplePayload[] }>(
          this.API_URL + 'direction/pattool-cal/samples',
          { headers }
        )
      )
    );
  }

  exportDirectionPattoolCal(): Observable<DirectionPattoolExport> {
    return this.getHeaderWithToken().pipe(
      switchMap(headers =>
        this._http.get<DirectionPattoolExport>(this.API_URL + 'direction/pattool-cal/export', { headers })
      )
    );
  }

  deleteDirectionPattoolSamples(): Observable<void> {
    return this.getHeaderWithToken().pipe(
      switchMap(headers =>
        this._http.delete<void>(this.API_URL + 'direction/pattool-cal/samples', { headers })
      )
    );
  }

  listAstroGroundPositions(): Observable<{ ownerUsername?: string; positions: AstroGroundPosition[] }> {
    return this.getHeaderWithToken().pipe(
      switchMap(headers =>
        this._http.get<{ ownerUsername?: string; positions: AstroGroundPosition[] }>(
          this.API_URL + 'astro/ground-positions',
          { headers }
        )
      )
    );
  }

  createAstroGroundPosition(body: AstroGroundPosition): Observable<AstroGroundPosition> {
    return this.getHeaderWithToken().pipe(
      switchMap(headers =>
        this._http.post<AstroGroundPosition>(this.API_URL + 'astro/ground-positions', body, { headers })
      )
    );
  }

  updateAstroGroundPosition(id: string, body: AstroGroundPosition): Observable<AstroGroundPosition> {
    return this.getHeaderWithToken().pipe(
      switchMap(headers =>
        this._http.put<AstroGroundPosition>(this.API_URL + 'astro/ground-positions/' + id, body, { headers })
      )
    );
  }

  deleteAstroGroundPosition(id: string): Observable<void> {
    return this.getHeaderWithToken().pipe(
      switchMap(headers =>
        this._http.delete<void>(this.API_URL + 'astro/ground-positions/' + id, { headers })
      )
    );
  }

  listDirectionCibles(): Observable<{ ownerUsername?: string; cibles: DirectionCible[] }> {
    return this.getHeaderWithToken().pipe(
      switchMap(headers =>
        this._http.get<{ ownerUsername?: string; cibles: DirectionCible[] }>(
          this.API_URL + 'direction/cibles',
          { headers }
        )
      )
    );
  }

  createDirectionCible(body: DirectionCible): Observable<DirectionCible> {
    return this.getHeaderWithToken().pipe(
      switchMap(headers =>
        this._http.post<DirectionCible>(this.API_URL + 'direction/cibles', body, { headers })
      )
    );
  }

  updateDirectionCible(id: string, body: DirectionCible): Observable<DirectionCible> {
    return this.getHeaderWithToken().pipe(
      switchMap(headers =>
        this._http.put<DirectionCible>(this.API_URL + 'direction/cibles/' + id, body, { headers })
      )
    );
  }

  recalibrateDirectionCible(id: string, body: Partial<DirectionCible>): Observable<DirectionCible> {
    return this.getHeaderWithToken().pipe(
      switchMap(headers =>
        this._http.put<DirectionCible>(this.API_URL + 'direction/cibles/' + id + '/recalibrate', body, { headers })
      )
    );
  }

  setActiveDirectionCible(id: string): Observable<DirectionCible> {
    return this.getHeaderWithToken().pipe(
      switchMap(headers =>
        this._http.put<DirectionCible>(this.API_URL + 'direction/cibles/' + id + '/active', {}, { headers })
      )
    );
  }

  deleteDirectionCible(id: string): Observable<void> {
    return this.getHeaderWithToken().pipe(
      switchMap(headers =>
        this._http.delete<void>(this.API_URL + 'direction/cibles/' + id, { headers })
      )
    );
  }

  /**
   * Current state of a flight via the OpenSky proxy. {@code mode} is 'callsign' (radio call sign /
   * flight number) or 'icao24' (24-bit hex address). Returns null when the flight is not found (404).
   * Throws on upstream OpenSky failure (502).
   */
  getFlightState(
    mode: 'callsign' | 'icao24',
    query: string,
    source: 'flightaware' | 'opensky' = 'opensky'
  ): Observable<FlightState | null> {
    const params = new HttpParams().set('mode', mode).set('q', query).set('source', source);
    return this.getHeaderWithToken().pipe(
      switchMap(headers =>
        this._http.get<FlightState>(
          this.API_URL + 'external/globe/flight/state',
          { headers, params }
        )
      ),
      catchError((err: HttpErrorResponse) => {
        if (err.status === 404) {
          return from([null as FlightState | null]);
        }
        if (err.status === 502 || err.status === 503) {
          return throwError(() => err);
        }
        return from([null as FlightState | null]);
      })
    );
  }

  /**
   * Full flight track (departure → arrival) via OpenSky /tracks/all.
   * {@code time=0} (default) returns the live track when the aircraft is in flight.
   */
  getFlightTrack(icao24: string, time = 0): Observable<FlightTrack | null> {
    const params = new HttpParams().set('icao24', icao24).set('time', String(time));
    return this.getHeaderWithToken().pipe(
      switchMap(headers =>
        this._http.get<FlightTrack>(
          this.API_URL + 'external/globe/flight/track',
          { headers, params }
        )
      ),
      catchError(() => from([null as FlightTrack | null]))
    );
  }

  /** FlightAware live track by callsign (oceanic fallback when OpenSky has no ICAO24). */
  getFlightTrackByCallsign(callsign: string): Observable<FlightTrack | null> {
    const params = new HttpParams().set('callsign', callsign);
    return this.getHeaderWithToken().pipe(
      switchMap(headers =>
        this._http.get<FlightTrack>(
          this.API_URL + 'external/globe/flight/track',
          { headers, params }
        )
      ),
      catchError(() => from([null as FlightTrack | null]))
    );
  }

  /** Saved satellite overlay switches for the current user, or null when none is stored (204). */
  getSatelliteOverlays(): Observable<GlobeSatelliteOverlayPrefs | null> {
    return this.getHeaderWithToken().pipe(
      switchMap(headers =>
        this._http.get<GlobeSatelliteOverlayPrefs | null>(
          this.API_URL + 'external/globe/satellites/overlays',
          { headers }
        )
      ),
      catchError(() => from([null as GlobeSatelliteOverlayPrefs | null]))
    );
  }

  /** Persist the user's satellite overlay switches. */
  setSatelliteOverlays(body: GlobeSatelliteOverlayPrefs): Observable<GlobeSatelliteOverlayPrefs> {
    return this.getHeaderWithToken().pipe(
      switchMap(headers =>
        this._http.put<GlobeSatelliteOverlayPrefs>(
          this.API_URL + 'external/globe/satellites/overlays',
          body,
          { headers }
        )
      )
    );
  }

  /** Saved last tracked flight for the current user, or null when none is stored (204 → null body). */
  getFlightTracking(): Observable<FlightTrackingPreference | null> {
    return this.getHeaderWithToken().pipe(
      switchMap(headers =>
        this._http.get<FlightTrackingPreference | null>(
          this.API_URL + 'external/globe/flight/tracking',
          { headers }
        )
      )
    );
  }

  /** Persist the user's last tracked flight so it is reused on the next visit. */
  setFlightTracking(body: FlightTrackingPreference): Observable<FlightTrackingPreference> {
    return this.getHeaderWithToken().pipe(
      switchMap(headers =>
        this._http.put<FlightTrackingPreference>(
          this.API_URL + 'external/globe/flight/tracking',
          body,
          { headers }
        )
      )
    );
  }

  /** Forget the user's stored tracked flight. */
  deleteFlightTracking(): Observable<void> {
    return this.getHeaderWithToken().pipe(
      switchMap(headers =>
        this._http.delete<void>(
          this.API_URL + 'external/globe/flight/tracking',
          { headers }
        )
      )
    );
  }

  /** Per-user trace viewer UI switches and basemap. */
  getTraceViewerPreferences(): Observable<TraceViewerPreference> {
    return this.getHeaderWithToken().pipe(
      switchMap(headers =>
        this._http.get<TraceViewerPreference>(
          this.API_URL + 'external/trace-viewer/preferences',
          { headers }
        )
      )
    );
  }

  saveTraceViewerPreferences(
    prefs: Partial<TraceViewerPreference>
  ): Observable<TraceViewerPreference> {
    return this.getHeaderWithToken().pipe(
      switchMap(headers =>
        this._http.put<TraceViewerPreference>(
          this.API_URL + 'external/trace-viewer/preferences',
          prefs,
          { headers }
        )
      )
    );
  }

  /** Send a test alert e-mail for the next upcoming visible pass over the configured place. */
  sendIssAlertTest(): Observable<{ ok: boolean; status: string }> {
    return this.getHeaderWithToken().pipe(
      switchMap(headers =>
        this._http.post<{ ok: boolean; status: string }>(
          this.API_URL + 'external/globe/iss/alert/test',
          {},
          { headers }
        )
      )
    );
  }

  getIssPassesByPlace(query: string, passCount = 5, index?: number): Observable<unknown> {
    return this.getHeaderWithToken().pipe(
      switchMap(headers => {
        let params = new HttpParams().set('q', query).set('n', String(passCount));
        if (index != null && Number.isFinite(index)) {
          params = params.set('index', String(index));
        }
        return this._http.get<unknown>(this.API_URL + 'external/globe/iss/passes-by-place', {
          headers,
          params
        });
      })
    );
  }

  getIssPassesByCoordinates(lat: number, lon: number, passCount = 5): Observable<unknown> {
    return this.getHeaderWithToken().pipe(
      switchMap(headers => {
        const params = new HttpParams()
          .set('lat', String(lat))
          .set('lon', String(lon))
          .set('n', String(passCount));
        return this._http.get<unknown>(this.API_URL + 'external/globe/iss/passes', {
          headers,
          params
        });
      })
    );
  }

  geocodeReverse(lat: number, lon: number, lang?: string): Observable<any> {
    return this.getHeaderWithToken().pipe(
      switchMap(headers => {
        let params = new HttpParams().set('lat', lat.toString()).set('lon', lon.toString());
        const code = (lang || '').trim().split('-')[0];
        if (code) {
          params = params.set('lang', code);
        }
        return this._http.get<any>(this.API_URL + 'external/geocode/reverse', { headers: headers, params: params });
      })
    );
  }

  /**
   * Get approximate location (lat, lon) from client IP via backend.
   */
  getLocationByIp(): Observable<{ status: string; lat?: number; lon?: number; countryCode?: string }> {
    return this.getHeaderWithToken().pipe(
      switchMap(headers =>
        this._http.get<{ status: string; lat?: number; lon?: number; countryCode?: string }>(this.API_URL + 'external/geocode/location-by-ip', { headers: headers })
      )
    );
  }

  // ===================================================================
  // NewsAPI endpoints (backend proxy: /api/external/news/*)
  // ===================================================================

  /**
   * Top headlines. At least one of country / category / q should be set; backend
   * will fall back to country=us if none is provided to avoid a 400.
   */
  getTopHeadlines(options: {
    provider?: 'newsapi' | 'newsdata' | 'rss';
    country?: string;
    category?: string;
    q?: string;
    pageSize?: number;
    page?: number;
    feeds?: string[];
  }): Observable<any> {
    return this.getHeaderWithToken().pipe(
      switchMap(headers => {
        let params = new HttpParams();
        if (options.provider) params = params.set('provider', options.provider);
        if (options.country)  params = params.set('country', options.country);
        if (options.category) params = params.set('category', options.category);
        if (options.q)        params = params.set('q', options.q);
        if (options.pageSize) params = params.set('pageSize', options.pageSize.toString());
        if (options.page)     params = params.set('page', options.page.toString());
        if (options.feeds) {
          for (const feed of options.feeds) {
            if (feed) params = params.append('feed', feed);
          }
        }
        return this._http.get(this.API_URL + 'external/news/top-headlines', { headers, params });
      })
    );
  }

  /**
   * Full-text article search (NewsAPI /everything, NewsData.io /latest).
   * Requires {@code q}.
   */
  getEverything(options: {
    provider?: 'newsapi' | 'newsdata' | 'rss';
    q?: string;
    language?: string;
    from?: string;
    to?: string;
    sortBy?: 'publishedAt' | 'relevancy' | 'popularity';
    pageSize?: number;
    page?: number;
    feeds?: string[];
  }): Observable<any> {
    return this.getHeaderWithToken().pipe(
      switchMap(headers => {
        let params = new HttpParams();
        if (options.q) params = params.set('q', options.q);
        if (options.provider) params = params.set('provider', options.provider);
        if (options.language) params = params.set('language', options.language);
        if (options.from)     params = params.set('from', options.from);
        if (options.to)       params = params.set('to', options.to);
        if (options.sortBy)   params = params.set('sortBy', options.sortBy);
        if (options.pageSize) params = params.set('pageSize', options.pageSize.toString());
        if (options.page)     params = params.set('page', options.page.toString());
        if (options.feeds) {
          for (const feed of options.feeds) {
            if (feed) params = params.append('feed', feed);
          }
        }
        return this._http.get(this.API_URL + 'external/news/everything', { headers, params });
      })
    );
  }

  /** Available news sources, optionally filtered. */
  getNewsSources(options: {
    provider?: 'newsapi' | 'newsdata' | 'rss';
    country?: string;
    category?: string;
    language?: string;
  } = {}): Observable<any> {
    return this.getHeaderWithToken().pipe(
      switchMap(headers => {
        let params = new HttpParams();
        if (options.provider) params = params.set('provider', options.provider);
        if (options.country)  params = params.set('country', options.country);
        if (options.category) params = params.set('category', options.category);
        if (options.language) params = params.set('language', options.language);
        return this._http.get(this.API_URL + 'external/news/sources', { headers, params });
      })
    );
  }

  getNewsTicker(): Observable<NewsTickerPref | null> {
    return this.getHeaderWithToken().pipe(
      switchMap(headers =>
        this._http.get<NewsTickerPref | null>(
          this.API_URL + 'external/news/ticker',
          { headers }
        )
      ),
      catchError(() => of(null))
    );
  }

  setNewsTicker(enabled: boolean): Observable<NewsTickerPref> {
    return this.getHeaderWithToken().pipe(
      switchMap(headers =>
        this._http.put<NewsTickerPref>(
          this.API_URL + 'external/news/ticker',
          { enabled },
          { headers }
        )
      )
    );
  }

  getUserTicker(page: UserTickerPage): Observable<NewsTickerPref | null> {
    return this.getHeaderWithToken().pipe(
      switchMap(headers =>
        this._http.get<NewsTickerPref | null>(
          this.API_URL + 'external/tickers/' + page,
          { headers }
        )
      ),
      catchError(() => of(null))
    );
  }

  setUserTicker(page: UserTickerPage, enabled: boolean): Observable<NewsTickerPref> {
    return this.getHeaderWithToken().pipe(
      switchMap(headers =>
        this._http.put<NewsTickerPref>(
          this.API_URL + 'external/tickers/' + page,
          { enabled },
          { headers }
        )
      )
    );
  }

  getNewsSourcePreference(): Observable<NewsSourcePreference | null> {
    return this.getHeaderWithToken().pipe(
      switchMap(headers =>
        this._http.get<NewsSourcePreference | null>(
          this.API_URL + 'external/news/source',
          { headers }
        )
      ),
      catchError(() => of(null))
    );
  }

  setNewsSourcePreference(pref: NewsSourcePreference): Observable<NewsSourcePreference> {
    return this.getHeaderWithToken().pipe(
      switchMap(headers =>
        this._http.put<NewsSourcePreference>(
          this.API_URL + 'external/news/source',
          pref,
          { headers }
        )
      )
    );
  }

  /** Status probe for the selected News provider, used by the status panel. */
  getNewsApiStatus(provider?: 'newsapi' | 'newsdata' | 'rss'): Observable<any> {
    return this.getHeaderWithToken().pipe(
      switchMap(headers => {
        let params = new HttpParams();
        if (provider) params = params.set('provider', provider);
        return this._http.get(this.API_URL + 'external/news/status', { headers, params });
      })
    );
  }

  /**
   * Drop every cached response on the server for the selected provider
   * (bypasses the 30-min TTL). The next call will hit the network and
   * burn one quota slot. Used by the "force refresh" button.
   */
  clearNewsApiCache(provider?: 'newsapi' | 'newsdata' | 'rss'): Observable<any> {
    return this.getHeaderWithToken().pipe(
      switchMap(headers => {
        let params = new HttpParams();
        if (provider) params = params.set('provider', provider);
        return this._http.post(this.API_URL + 'external/news/cache/clear', {}, { headers, params });
      })
    );
  }

  /**
   * Discover RSS/Atom feeds from a keyword or a site/feed URL.
   * Backend: GET /api/external/news/rss/search?q=
   */
  searchRssFeeds(query: string): Observable<any> {
    return this.getHeaderWithToken().pipe(
      switchMap(headers => {
        const params = new HttpParams().set('q', query);
        return this._http.get(this.API_URL + 'external/news/rss/search', { headers, params });
      })
    );
  }

  // ===================================================================
  // Frankfurter — currency exchange rates (ECB) proxy
  // Backend: /api/external/currency/* (no auth required — public data)
  // ===================================================================

  /**
   * All currencies supported by Frankfurter.
   * @returns Map of ISO code -> English display name (e.g. { "USD": "US Dollar", ... }).
   */
  getCurrencies(): Observable<{ [code: string]: string }> {
    return this._http.get<{ [code: string]: string }>(
      this.API_URL + 'external/currency/currencies'
    );
  }

  /**
   * Latest exchange rates published by the ECB.
   * @param base    Base currency (default EUR if omitted).
   * @param symbols Optional list of target currency codes (e.g. ['USD','GBP']).
   */
  getLatestRates(base?: string, symbols?: string[]): Observable<FrankfurterRates> {
    let params = new HttpParams();
    if (base) params = params.set('base', base);
    if (symbols && symbols.length) params = params.set('symbols', symbols.join(','));
    return this._http.get<FrankfurterRates>(
      this.API_URL + 'external/currency/latest',
      { params }
    );
  }

  /**
   * Historical rates for a single date.
   * @param date    ISO date (yyyy-MM-dd).
   * @param base    Optional base currency.
   * @param symbols Optional list of target currency codes.
   */
  getHistoricalRates(date: string, base?: string, symbols?: string[]): Observable<FrankfurterRates> {
    let params = new HttpParams().set('date', date);
    if (base) params = params.set('base', base);
    if (symbols && symbols.length) params = params.set('symbols', symbols.join(','));
    return this._http.get<FrankfurterRates>(
      this.API_URL + 'external/currency/historical',
      { params }
    );
  }

  /**
   * Time series of rates between two ISO dates (inclusive).
   * If {@code end} is omitted, Frankfurter returns data up to today.
   */
  getTimeseriesRates(
    start: string,
    end?: string,
    base?: string,
    symbols?: string[]
  ): Observable<FrankfurterTimeseries> {
    let params = new HttpParams().set('start', start);
    if (end) params = params.set('end', end);
    if (base) params = params.set('base', base);
    if (symbols && symbols.length) params = params.set('symbols', symbols.join(','));
    return this._http.get<FrankfurterTimeseries>(
      this.API_URL + 'external/currency/timeseries',
      { params }
    );
  }

  // ===================================================================
  // IANA time zones — server-side conversion (java.time)
  // Backend: /api/external/timezone/* (no auth required)
  // ===================================================================

  getTimezoneZones(at?: string, dateTime?: string, zone?: string): Observable<{ zones: TimezoneZone[] }> {
    let params = new HttpParams();
    if (at) params = params.set('at', at);
    if (dateTime) params = params.set('dateTime', dateTime);
    if (zone) params = params.set('zone', zone);
    return this._http.get<{ zones: TimezoneZone[] }>(
      this.API_URL + 'external/timezone/zones',
      { params }
    );
  }

  getTimezoneNow(zone: string): Observable<TimezoneInstant> {
    const params = new HttpParams().set('zone', zone);
    return this._http.get<TimezoneInstant>(
      this.API_URL + 'external/timezone/now',
      { params }
    );
  }

  convertTimezone(dateTime: string, from: string, to: string): Observable<TimezoneConvertResponse> {
    const params = new HttpParams()
      .set('dateTime', dateTime)
      .set('from', from)
      .set('to', to);
    return this._http.get<TimezoneConvertResponse>(
      this.API_URL + 'external/timezone/convert',
      { params }
    );
  }

  // ===================================================================
  // OpenRouteService — GPS routing (car / bike / walk)
  // Backend: /api/external/openroute/* (no auth required — server-side API key)
  // ===================================================================

  getOpenRouteStatus(): Observable<{ configured: boolean }> {
    return this._http.get<{ configured: boolean }>(this.API_URL + 'external/openroute/status');
  }

  getOpenRouteDirections(
    profile: OpenRouteProfile,
    startLat: number,
    startLon: number,
    endLat: number,
    endLon: number,
    lang?: string,
    vias?: { lat: number; lon: number }[]
  ): Observable<OpenRouteDirections> {
    let params = new HttpParams()
      .set('profile', profile)
      .set('startLat', String(startLat))
      .set('startLon', String(startLon))
      .set('endLat', String(endLat))
      .set('endLon', String(endLon));
    if (lang) {
      params = params.set('lang', lang);
    }
    for (const via of vias || []) {
      if (!Number.isFinite(via?.lat) || !Number.isFinite(via?.lon)) {
        continue;
      }
      params = params.append('viaLat', String(via.lat)).append('viaLon', String(via.lon));
    }
    return this._http.get<OpenRouteDirections>(
      this.API_URL + 'external/openroute/directions',
      { params }
    );
  }

  /** Per-user GPS follow-user preference (recenter maps every 5s). */
  getGpsFollowPreferences(): Observable<GpsFollowPreference> {
    return this.getHeaderWithToken().pipe(
      switchMap(headers =>
        this._http.get<GpsFollowPreference>(this.API_URL + 'external/gps/follow-preferences', { headers })
      )
    );
  }

  saveGpsFollowPreferences(followUser: boolean): Observable<GpsFollowPreference> {
    return this.getHeaderWithToken().pipe(
      switchMap(headers =>
        this._http.put<GpsFollowPreference>(
          this.API_URL + 'external/gps/follow-preferences',
          { followUser },
          { headers }
        )
      )
    );
  }

  /** Per-user GPS slope diagram multiplier (20° × 4.5 → vertical needle). */
  getGpsSlopeScale(): Observable<GpsSlopeScalePreference> {
    return this.getHeaderWithToken().pipe(
      switchMap(headers =>
        this._http.get<GpsSlopeScalePreference>(this.API_URL + 'external/gps/slope-scale', { headers })
      )
    );
  }

  saveGpsSlopeScale(slopeCoef: number): Observable<GpsSlopeScalePreference> {
    return this.getHeaderWithToken().pipe(
      switchMap(headers =>
        this._http.put<GpsSlopeScalePreference>(
          this.API_URL + 'external/gps/slope-scale',
          { slopeCoef },
          { headers }
        )
      )
    );
  }

  // ===================================================================
  // GPS itineraries — persist & share with friends
  // Backend: /api/gps-itineraries (JWT required)
  // ===================================================================

  listGpsItineraries(): Observable<GpsItinerary[]> {
    return this.getHeaderWithToken().pipe(
      switchMap(headers =>
        this._http.get<GpsItinerary[]>(this.API_URL + 'gps-itineraries', { headers })
      )
    );
  }

  createGpsItinerary(body: GpsItineraryWrite): Observable<GpsItinerary> {
    return this.getHeaderWithToken().pipe(
      switchMap(headers =>
        this._http.post<GpsItinerary>(this.API_URL + 'gps-itineraries', body, { headers })
      )
    );
  }

  deleteGpsItinerary(id: string): Observable<void> {
    return this.getHeaderWithToken().pipe(
      switchMap(headers =>
        this._http.delete<void>(this.API_URL + 'gps-itineraries/' + encodeURIComponent(id), { headers })
      )
    );
  }

  shareGpsItinerary(id: string, memberIds: string[]): Observable<GpsItinerary> {
    return this.getHeaderWithToken().pipe(
      switchMap(headers =>
        this._http.post<GpsItinerary>(
          this.API_URL + 'gps-itineraries/' + encodeURIComponent(id) + '/share',
          { memberIds },
          { headers }
        )
      )
    );
  }

  // ===================================================================
  // GPS follow sessions — planned track + recorded samples
  // Backend: /api/gps-sessions (JWT required). Sync is idempotent via clientSessionId.
  // ===================================================================

  listGpsSessions(): Observable<GpsFollowSession[]> {
    return this.getHeaderWithToken().pipe(
      switchMap(headers =>
        this._http.get<GpsFollowSession[]>(this.API_URL + 'gps-sessions', { headers })
      )
    );
  }

  getGpsSession(id: string): Observable<GpsFollowSession> {
    return this.getHeaderWithToken().pipe(
      switchMap(headers =>
        this._http.get<GpsFollowSession>(this.API_URL + 'gps-sessions/' + encodeURIComponent(id), { headers })
      )
    );
  }

  syncGpsSession(body: GpsFollowSessionSync): Observable<GpsFollowSession> {
    return this.getHeaderWithToken().pipe(
      switchMap(headers =>
        this._http.post<GpsFollowSession>(this.API_URL + 'gps-sessions/sync', body, { headers })
      )
    );
  }

  deleteGpsSession(id: string): Observable<void> {
    return this.getHeaderWithToken().pipe(
      switchMap(headers =>
        this._http.delete<void>(this.API_URL + 'gps-sessions/' + encodeURIComponent(id), { headers })
      )
    );
  }

  // ===================================================================
  // Twelve Data — stock exchange proxy
  // Backend: /api/external/stock/* (no auth required — server-side API key)
  // ===================================================================

  /**
   * List of instruments available on Twelve Data, optionally filtered by country.
   * Response can be huge (20k+) on unfiltered queries, so callers should always
   * pass a country. The first call is network-heavy; subsequent ones are cached
   * server-side for 24 h.
   */
  getStockSymbols(country?: string): Observable<StockSymbol[]> {
    let params = new HttpParams();
    if (country) params = params.set('country', country);
    return this._http.get<StockSymbol[]>(
      this.API_URL + 'external/stock/symbols',
      { params }
    );
  }

  /**
   * Full-text symbol search (ticker or company name).
   * Lets the user type e.g. "airbus" and pick the matching ticker from the
   * returned list (symbol + company + exchange + country).
   *
   * @param query  search text (2..64 chars, backend enforces)
   * @param size   optional max results (1..50, default 20)
   */
  searchStockSymbols(query: string, size?: number): Observable<StockSymbolSearchResult[]> {
    let params = new HttpParams().set('q', query);
    if (size !== undefined && size !== null) {
      params = params.set('size', size.toString());
    }
    return this._http.get<StockSymbolSearchResult[]>(
      this.API_URL + 'external/stock/search',
      { params }
    );
  }

  /**
   * Real-time quote for a single symbol.
   * <p>
   * Forwards the Keycloak JWT when available so the backend can tag the
   * cached quote with the caller's initials (used by the global ticker).
   * Anonymous fallback keeps the call working before the user logs in.
   */
  getStockQuote(symbol: string): Observable<StockQuote> {
    const url = this.API_URL + 'external/stock/quote';
    const params = new HttpParams().set('symbol', symbol);
    return this.getHeaderWithToken().pipe(
      switchMap(headers => this._http.get<StockQuote>(url, { headers, params })),
      catchError(() => this._http.get<StockQuote>(url, { params }))
    );
  }

  /**
   * Batch quotes. Returns a map keyed by symbol. Missing / errored symbols are
   * simply absent from the map, so callers can do {@code map[sym] ?? null}.
   * <p>
   * Same auth handling as {@link #getStockQuote}: JWT is forwarded when the
   * user is logged in so their initials get attached to every symbol in the
   * response.
   */
  getStockQuotesBatch(symbols: string[]): Observable<{ [symbol: string]: StockQuote }> {
    const url = this.API_URL + 'external/stock/quote/batch';
    const params = new HttpParams().set('symbols', symbols.join(','));
    return this.getHeaderWithToken().pipe(
      switchMap(headers => this._http.get<{ [symbol: string]: StockQuote }>(url, { headers, params })),
      catchError(() => this._http.get<{ [symbol: string]: StockQuote }>(url, { params }))
    );
  }

  /**
   * Snapshot of every quote currently in the backend's in-memory cache —
   * no call is made to Twelve Data. Used by the global ticker so it only
   * shows what users have already looked up, costing zero API credits.
   * Each entry carries {@code loaded_by} / {@code last_loaded_by} initials.
   */
  getCachedStockQuotes(): Observable<{ [symbol: string]: StockQuote }> {
    return this._http.get<{ [symbol: string]: StockQuote }>(
      this.API_URL + 'external/stock/quote/cached'
    );
  }

  /**
   * Purge the backend quote cache that feeds the ticker (quotes, time series,
   * loader initials, cached upstream errors). Symbol search/metadata caches
   * are preserved on the server because re-populating them would burn quota
   * for no UX gain. Returns the number of entries the server removed.
   */
  clearCachedStockQuotes(): Observable<{ removed: number }> {
    return this._http.delete<{ removed: number }>(
      this.API_URL + 'external/stock/quote/cached'
    );
  }

  /**
   * Historical OHLCV candles.
   * @param interval   one of: 1min, 5min, 15min, 30min, 45min, 1h, 2h, 4h, 1day, 1week, 1month
   * @param outputsize 1..5000 (default 30)
   */
  getStockTimeSeries(
    symbol: string,
    interval: string = '1day',
    outputsize: number = 30
  ): Observable<StockTimeSeries> {
    const params = new HttpParams()
      .set('symbol', symbol)
      .set('interval', interval)
      .set('outputsize', outputsize.toString());
    return this._http.get<StockTimeSeries>(
      this.API_URL + 'external/stock/timeseries',
      { params }
    );
  }

  // ===================================================================
  // CoinGecko — crypto prices proxy
  // Backend: /api/external/crypto/* (no auth required — public data, server cache)
  // ===================================================================

  getCryptoPrices(): Observable<CryptoPricesResponse> {
    return this._http.get<CryptoPricesResponse>(
      this.API_URL + 'external/crypto/prices'
    );
  }

  getCryptoMarketChart(id: string, vs: 'eur' | 'usd' = 'eur', days = 30): Observable<CryptoMarketChartResponse> {
    const params = new HttpParams()
      .set('id', id)
      .set('vs', vs)
      .set('days', String(days));
    return this._http.get<CryptoMarketChartResponse>(
      this.API_URL + 'external/crypto/market-chart',
      { params }
    );
  }

  // ===================================================================
  // Électricité — ODRÉ, EDF, GeoNuclearData (+ ENTSO-E / EIA optionnels)
  // Backend: /api/external/electricity/*
  // ===================================================================

  getElectricityOverview(): Observable<ElectricityOverview> {
    return this._http.get<ElectricityOverview>(this.API_URL + 'external/electricity/overview');
  }

  getElectricityFrGeneration(hours = 24): Observable<ElectricityGenerationPoint[]> {
    return this._http.get<ElectricityGenerationPoint[]>(
      this.API_URL + 'external/electricity/fr/generation',
      { params: new HttpParams().set('hours', String(hours)) }
    );
  }

  getElectricityFrPlants(): Observable<ElectricityFrPlant[]> {
    return this._http.get<ElectricityFrPlant[]>(this.API_URL + 'external/electricity/fr/plants');
  }

  getElectricityFrUnavailabilities(active = true): Observable<ElectricityUnavailability[]> {
    return this._http.get<ElectricityUnavailability[]>(
      this.API_URL + 'external/electricity/fr/unavailabilities',
      { params: new HttpParams().set('active', String(active)) }
    );
  }

  getElectricityWorldNuclearPlants(): Observable<ElectricityNuclearPlant[]> {
    return this._http.get<ElectricityNuclearPlant[]>(
      this.API_URL + 'external/electricity/world/nuclear-plants'
    );
  }

  getElectricityEuNuclear(): Observable<ElectricityCountryNuclear[]> {
    return this._http.get<ElectricityCountryNuclear[]>(
      this.API_URL + 'external/electricity/eu/nuclear'
    );
  }

  getElectricityUsNuclear(): Observable<ElectricityCountryNuclear> {
    return this._http.get<ElectricityCountryNuclear>(
      this.API_URL + 'external/electricity/us/nuclear'
    );
  }

  // ===================================================================
  // Stellarium Web — sky map viewer + Noctua Sky catalogue proxy
  // Backend: /api/external/stellarium/* (no auth required — public data)
  // ===================================================================

  getStellariumConfig(lat?: number, lon?: number): Observable<StellariumConfig> {
    let params = new HttpParams();
    if (lat != null && lon != null) {
      params = params.set('lat', lat.toString()).set('lon', lon.toString());
    }
    return this._http.get<StellariumConfig>(
      this.API_URL + 'external/stellarium/config',
      { params }
    );
  }

  searchStellariumSkySources(query: string): Observable<StellariumSkySource[]> {
    const params = new HttpParams().set('q', query);
    return this._http.get<StellariumSkySource[]>(
      this.API_URL + 'external/stellarium/skysources',
      { params }
    );
  }

  getStellariumSkySourceByName(name: string): Observable<StellariumSkySource> {
    const encoded = encodeURIComponent(name);
    return this._http.get<StellariumSkySource>(
      this.API_URL + 'external/stellarium/skysources/name/' + encoded
    );
  }

  // ===================================================================
  // Sky-Map.org — DSS2 survey cutout proxy
  // Backend: /api/external/skymap/* (no auth required — public data)
  // ===================================================================

  getSkyMapPreview(opts: {
    q?: string;
    raHours?: number;
    deDeg?: number;
    angle?: number;
    width?: number;
    height?: number;
    survey?: string;
  }): Observable<SkyMapPreview> {
    let params = new HttpParams();
    if (opts.q) {
      params = params.set('q', opts.q);
    }
    if (opts.raHours != null && Number.isFinite(opts.raHours)) {
      params = params.set('ra', opts.raHours.toString()).set('raUnit', 'hours');
    }
    if (opts.deDeg != null && Number.isFinite(opts.deDeg)) {
      params = params.set('de', opts.deDeg.toString());
    }
    if (opts.angle != null && Number.isFinite(opts.angle)) {
      params = params.set('angle', opts.angle.toString());
    }
    if (opts.width != null) {
      params = params.set('w', String(opts.width));
    }
    if (opts.height != null) {
      params = params.set('h', String(opts.height));
    }
    if (opts.survey) {
      params = params.set('survey', opts.survey);
    }
    return this._http.get<SkyMapPreview>(this.API_URL + 'external/skymap/preview', { params });
  }

  skyMapImageSrc(preview: SkyMapPreview | null | undefined): string | null {
    return this.skyMapApiUrl(preview?.cutoutUrl);
  }

  skyMapEmbedSrc(preview: SkyMapPreview | null | undefined): string | null {
    return this.skyMapApiUrl(preview?.embedUrl);
  }

  private skyMapApiUrl(pathOrUrl: string | null | undefined): string | null {
    const raw = pathOrUrl?.trim();
    if (!raw) {
      return null;
    }
    if (/^https?:\/\//i.test(raw)) {
      return raw;
    }
    return this.API_URL + raw.replace(/^\//, '');
  }

  searchWikipedia(query: string, lang = 'fr', limit = 10): Observable<WikipediaSearchResponse> {
    let params = new HttpParams().set('q', query);
    if (lang) {
      params = params.set('lang', lang);
    }
    if (limit) {
      params = params.set('limit', String(limit));
    }
    return this._http.get<WikipediaSearchResponse>(this.API_URL + 'external/wiki/search', { params });
  }

  getWikipediaSummary(title: string, lang = 'fr'): Observable<WikipediaSummary> {
    let params = new HttpParams().set('title', title);
    if (lang) {
      params = params.set('lang', lang);
    }
    return this._http.get<WikipediaSummary>(this.API_URL + 'external/wiki/summary', { params });
  }

  /** POST /api/external/living/identify — photo to iNaturalist + Wikipedia. */
  identifyLiving(form: FormData): Observable<LivingIdentifyResponse> {
    return this._http.post<LivingIdentifyResponse>(this.API_URL + 'external/living/identify', form);
  }

  /** GET /api/external/living/taxon/{id} — full card for another suggestion. */
  getLivingTaxon(id: number, options: {
    lang?: string;
    useGps?: boolean;
    lat?: number;
    lng?: number;
    wikipedia?: boolean;
    nearby?: boolean;
    radiusKm?: number;
  }): Observable<LivingIdentifyResponse> {
    let params = new HttpParams();
    if (options.lang) {
      params = params.set('lang', options.lang);
    }
    params = params.set('useGps', options.useGps ? 'true' : 'false');
    if (options.useGps && options.lat != null && options.lng != null) {
      params = params.set('lat', String(options.lat));
      params = params.set('lng', String(options.lng));
    }
    params = params.set('wikipedia', options.wikipedia ? 'true' : 'false');
    params = params.set('nearby', options.nearby ? 'true' : 'false');
    if (options.radiusKm != null) {
      params = params.set('radiusKm', String(options.radiusKm));
    }
    return this._http.get<LivingIdentifyResponse>(this.API_URL + 'external/living/taxon/' + id, { params });
  }

  /** Photo for a 3D-map attraction (camera icon). Empty imageUrl when none exists. */
  getPoiPhoto(options: {
    id?: string;
    name?: string;
    nameEn?: string;
    lat?: number;
    lng?: number;
    wikipedia?: string;
    commons?: string;
    image?: string;
    source?: string;
    lang?: string;
    /** Search radius in metres. The photo slider sends 50 to 1000. Omitted values use the server default. */
    radiusM?: number;
  }): Observable<PoiPhoto> {
    let params = new HttpParams();
    if (options.id) {
      params = params.set('id', options.id);
    }
    if (options.name) {
      params = params.set('name', options.name);
    }
    if (options.nameEn) {
      params = params.set('nameEn', options.nameEn);
    }
    if (options.lat != null && Number.isFinite(options.lat)) {
      params = params.set('lat', String(options.lat));
    }
    if (options.lng != null && Number.isFinite(options.lng)) {
      params = params.set('lng', String(options.lng));
    }
    if (options.wikipedia) {
      params = params.set('wikipedia', options.wikipedia);
    }
    if (options.commons) {
      params = params.set('commons', options.commons);
    }
    if (options.image) {
      params = params.set('image', options.image);
    }
    if (options.source) {
      params = params.set('source', options.source);
    }
    if (options.lang) {
      params = params.set('lang', options.lang);
    }
    if (options.radiusM != null && Number.isFinite(options.radiusM)) {
      params = params.set('radius', String(options.radiusM));
    }
    return this._http.get<PoiPhoto>(this.API_URL + 'external/wiki/poi-photo', { params });
  }

  /** Mapillary thumbnail bytes. The 360° viewer cannot read the CDN image directly. */
  fetchPoiImage(url: string): Observable<Blob> {
    const params = new HttpParams().set('url', url);
    return this._http.get(this.API_URL + 'external/wiki/image', { params, responseType: 'blob' });
  }

  /** Activities the signed-in user can see. Filter is `*` so the name is not used. */
  listEvenements(userId: string): Observable<{ content?: Array<{ id?: string; evenementName?: string; author?: { id?: string } }> }> {
    return this.authHeaders(true).pipe(
      switchMap(headers => this._http.get<{ content?: Array<{ id?: string; evenementName?: string; author?: { id?: string } }> }>(
        this.API_URL + 'even/*/0/200',
        { headers: headers.set('user-id', userId) }
      ))
    );
  }

  /** Download a shown place photo and attach it to an activity the user authored. */
  savePlacePhoto(evenementId: string, photo: { imageUrl: string; title?: string; pageUrl?: string; source?: string }): Observable<{ fieldId?: string }> {
    return this.authHeaders(true).pipe(
      switchMap(headers => this._http.post<{ fieldId?: string }>(
        this.API_URL + 'file/place-photo/' + encodeURIComponent(evenementId),
        photo,
        { headers }
      ))
    );
  }

  searchArtisansNearby(options: {
    source: ArtisansSource;
    lat?: number;
    lon?: number;
    q?: string;
    radiusKm?: number;
    trade?: string;
    page?: number;
    perPage?: number;
    text?: string;
    city?: string;
    sort?: string;
    cache?: ArtisansCacheMode;
    withoutCoords?: boolean;
    includeClosed?: boolean;
  }): Observable<ArtisansNearbyResponse> {
    let params = new HttpParams().set('source', options.source);
    if (options.lat != null) {
      params = params.set('lat', String(options.lat));
    }
    if (options.lon != null) {
      params = params.set('lon', String(options.lon));
    }
    if (options.q?.trim()) {
      params = params.set('q', options.q.trim());
    }
    if (options.text?.trim()) {
      params = params.set('text', options.text.trim());
    }
    if (options.city?.trim()) {
      params = params.set('city', options.city.trim());
    }
    if (options.sort?.trim()) {
      params = params.set('sort', options.sort.trim());
    }
    if (options.radiusKm != null) {
      params = params.set('radiusKm', String(options.radiusKm));
    }
    if (options.trade) {
      params = params.set('trade', options.trade);
    }
    if (options.page != null) {
      params = params.set('page', String(options.page));
    }
    if (options.perPage != null) {
      params = params.set('perPage', String(options.perPage));
    }
    if (options.cache) {
      params = params.set('cache', options.cache);
    }
    if (options.withoutCoords) {
      params = params.set('withoutCoords', 'true');
    }
    if (options.includeClosed === false) {
      params = params.set('includeClosed', 'false');
    }
    return this._http.get<ArtisansNearbyResponse>(this.API_URL + 'external/artisans/nearby', { params });
  }

  getArtisansCache(source: ArtisansSource): Observable<ArtisansCacheStatus> {
    return this._http.get<ArtisansCacheStatus>(this.API_URL + 'external/artisans/cache', {
      params: new HttpParams().set('source', source)
    });
  }

  clearArtisansCache(source: ArtisansSource): Observable<ArtisansCacheStatus> {
    return this._http.post<ArtisansCacheStatus>(this.API_URL + 'external/artisans/cache/clear', {}, {
      params: new HttpParams().set('source', source)
    });
  }

  lookupArtisanWebsite(options: {
    name: string;
    city?: string;
    postalCode?: string;
    activity?: string;
  }): Observable<{ website?: string }> {
    let params = new HttpParams().set('name', options.name);
    if (options.city?.trim()) {
      params = params.set('city', options.city.trim());
    }
    if (options.postalCode?.trim()) {
      params = params.set('postalCode', options.postalCode.trim());
    }
    if (options.activity?.trim()) {
      params = params.set('activity', options.activity.trim());
    }
    return this._http.get<{ website?: string }>(this.API_URL + 'external/artisans/website', { params });
  }

  /** GET /api/external/artisans/favorites — JWT required, per-user list. */
  getArtisansFavorites(): Observable<ArtisansFavorites> {
    return this.getHeaderWithToken().pipe(
      switchMap((headers) =>
        this._http.get<ArtisansFavorites>(this.API_URL + 'external/artisans/favorites', { headers })
      )
    );
  }

  /** PUT add one favorite artisan / pro snapshot. */
  addArtisanFavorite(item: ArtisansNearbyItem): Observable<ArtisansFavorites> {
    return this.getHeaderWithToken().pipe(
      switchMap((headers) =>
        this._http.put<ArtisansFavorites>(this.API_URL + 'external/artisans/favorites/item', item, { headers })
      )
    );
  }

  /** DELETE remove one favorite by id (optional source). */
  removeArtisanFavorite(id: string, source?: ArtisansSource | string): Observable<ArtisansFavorites> {
    let params = new HttpParams().set('id', id || '');
    if (source) {
      params = params.set('source', source);
    }
    return this.getHeaderWithToken().pipe(
      switchMap((headers) =>
        this._http.delete<ArtisansFavorites>(this.API_URL + 'external/artisans/favorites/item', { headers, params })
      )
    );
  }

  /** GET /api/external/artisans/preferences — JWT required, per-user search radius. */
  getArtisansPreferences(): Observable<ArtisansPreferences> {
    return this.getHeaderWithToken().pipe(
      switchMap((headers) =>
        this._http.get<ArtisansPreferences>(this.API_URL + 'external/artisans/preferences', { headers })
      )
    );
  }

  /** PUT per-user artisans search preferences. */
  saveArtisansPreferences(pref: ArtisansPreferences): Observable<ArtisansPreferences> {
    return this.getHeaderWithToken().pipe(
      switchMap((headers) =>
        this._http.put<ArtisansPreferences>(
          this.API_URL + 'external/artisans/preferences',
          pref,
          { headers }
        )
      )
    );
  }

  searchFoncierCachePlaces(provider: FoncierCacheProvider, query: string): Observable<FoncierCommuneSearch> {
    return this._http.get<FoncierCommuneSearch>(this.API_URL + 'external/foncier/cache/places', {
      params: new HttpParams().set('provider', provider).set('q', query)
    });
  }

  /** Same-origin proxy for listing photos (hotlink / mixed-content, like News and YouTube). */
  foncierPhotoUrl(raw?: string | null): string | null {
    const url = (raw || '').trim();
    if (!url) {
      return null;
    }
    if (/^https?:\/\//i.test(url)) {
      return this.API_URL + 'external/foncier/image?u=' + encodeURIComponent(url);
    }
    return url;
  }

  searchFoncierCommunes(query: string): Observable<FoncierCommuneSearch> {
    return this._http.get<FoncierCommuneSearch>(this.API_URL + 'external/foncier/communes', {
      params: new HttpParams().set('q', query)
    });
  }

  geocodeFoncierPlace(query: string, postcode?: string): Observable<FoncierGeocodeHit> {
    let params = new HttpParams().set('q', query);
    if (postcode) {
      params = params.set('postcode', postcode);
    }
    return this._http.get<FoncierGeocodeHit>(this.API_URL + 'external/foncier/geocode', { params });
  }

  getCeremaMutations(opts: {
    codeInsee?: string;
    typeLocal?: string;
    page?: number;
    radiusKm?: number;
    source?: FoncierCacheSource;
    priceMin?: number;
    priceMax?: number;
    surfaceMin?: number;
    lat?: number;
    lon?: number;
  }): Observable<FoncierMutationPage> {
    let params = new HttpParams().set('page', String(opts.page || 1));
    if (opts.codeInsee) {
      params = params.set('codeInsee', opts.codeInsee);
    }
    if (opts.typeLocal) {
      params = params.set('typeLocal', opts.typeLocal);
    }
    if (opts.radiusKm != null && opts.radiusKm > 0) {
      params = params.set('radiusKm', String(opts.radiusKm));
    }
    if (opts.source) {
      params = params.set('source', opts.source);
    }
    if (opts.priceMin != null) {
      params = params.set('priceMin', String(opts.priceMin));
    }
    if (opts.priceMax != null) {
      params = params.set('priceMax', String(opts.priceMax));
    }
    if (opts.surfaceMin != null) {
      params = params.set('surfaceMin', String(opts.surfaceMin));
    }
    if (opts.lat != null && opts.lon != null && Number.isFinite(opts.lat) && Number.isFinite(opts.lon)) {
      params = params.set('lat', String(opts.lat)).set('lon', String(opts.lon));
    }
    return this._http.get<FoncierMutationPage>(this.API_URL + 'external/foncier/cerema/mutations', { params });
  }

  getFoncierCache(provider: FoncierCacheProvider): Observable<FoncierCacheStatus> {
    return this._http.get<FoncierCacheStatus>(this.API_URL + 'external/foncier/cache', {
      params: new HttpParams().set('provider', provider)
    });
  }

  clearFoncierCache(provider: FoncierCacheProvider): Observable<FoncierCacheStatus> {
    return this._http.post<FoncierCacheStatus>(this.API_URL + 'external/foncier/cache/clear', {}, {
      params: new HttpParams().set('provider', provider)
    });
  }

  getStreamEstateStatus(): Observable<FoncierListingStatus> {
    return this._http.get<FoncierListingStatus>(this.API_URL + 'external/foncier/stream-estate/status');
  }

  searchStreamEstateListings(opts: FoncierListingSearch): Observable<FoncierListingPage> {
    return this._http.get<FoncierListingPage>(this.API_URL + 'external/foncier/stream-estate/listings', {
      params: this.foncierListingParams(opts)
    });
  }

  getChercherTrouverStatus(): Observable<FoncierListingStatus> {
    return this._http.get<FoncierListingStatus>(this.API_URL + 'external/foncier/chercher-trouver/status');
  }

  searchChercherTrouverListings(opts: FoncierListingSearch): Observable<FoncierListingPage> {
    return this._http.get<FoncierListingPage>(this.API_URL + 'external/foncier/chercher-trouver/listings', {
      params: this.foncierListingParams(opts)
    });
  }

  getFluximmoStatus(): Observable<FoncierListingStatus> {
    return this._http.get<FoncierListingStatus>(this.API_URL + 'external/foncier/fluximmo/status');
  }

  searchFluximmoListings(opts: FoncierListingSearch): Observable<FoncierListingPage> {
    return this._http.get<FoncierListingPage>(this.API_URL + 'external/foncier/fluximmo/listings', {
      params: this.foncierListingParams(opts)
    });
  }

  getRegroupeImmoStatus(): Observable<FoncierListingStatus> {
    return this._http.get<FoncierListingStatus>(this.API_URL + 'external/foncier/regroupe-immo/status');
  }

  searchRegroupeImmoListings(opts: FoncierListingSearch): Observable<FoncierListingPage> {
    return this._http.get<FoncierListingPage>(this.API_URL + 'external/foncier/regroupe-immo/listings', {
      params: this.foncierListingParams(opts)
    });
  }

  searchFoncierSuissePlaces(query: string): Observable<FoncierCommuneSearch> {
    return this._http.get<FoncierCommuneSearch>(this.API_URL + 'external/foncier-suisse/places', {
      params: new HttpParams().set('q', query)
    });
  }

  geocodeFoncierSuissePlace(query: string, postcode?: string): Observable<FoncierGeocodeHit> {
    let params = new HttpParams().set('q', query);
    if (postcode) {
      params = params.set('postcode', postcode);
    }
    return this._http.get<FoncierGeocodeHit>(this.API_URL + 'external/foncier-suisse/geocode', { params });
  }

  getFoncierSuisseCache(): Observable<FoncierCacheStatus> {
    return this._http.get<FoncierCacheStatus>(this.API_URL + 'external/foncier-suisse/cache');
  }

  clearFoncierSuisseCache(): Observable<FoncierCacheStatus> {
    return this._http.post<FoncierCacheStatus>(this.API_URL + 'external/foncier-suisse/cache/clear', {});
  }

  searchFoncierSuisseListings(opts: FoncierListingSearch & { roomsMin?: number; zip?: string; locale?: string }): Observable<FoncierListingPage> {
    let params = this.foncierListingParams(opts);
    if (opts.roomsMin != null && opts.roomsMin > 0) {
      params = params.set('roomsMin', String(opts.roomsMin));
    }
    if (opts.zip) {
      params = params.set('zip', opts.zip);
    }
    if (opts.locale) {
      params = params.set('locale', opts.locale);
    }
    return this._http.get<FoncierListingPage>(this.API_URL + 'external/foncier-suisse/listings', { params });
  }

  getFoncierSuissePopular(opts: { locale?: string; source?: FoncierCacheSource }): Observable<FoncierListingPage> {
    let params = new HttpParams();
    if (opts.locale) {
      params = params.set('locale', opts.locale);
    }
    if (opts.source) {
      params = params.set('source', opts.source);
    }
    return this._http.get<FoncierListingPage>(this.API_URL + 'external/foncier-suisse/popular', { params });
  }

  getFoncierSuisseChances(opts: {
    location: string;
    rooms: string;
    budget: string;
    household: string;
    timeframe: string;
    income?: string;
    workplace?: string;
    locationType?: string;
    locale?: string;
  }): Observable<FoncierSuisseChances> {
    let params = new HttpParams()
      .set('location', opts.location)
      .set('rooms', opts.rooms)
      .set('budget', opts.budget)
      .set('household', opts.household)
      .set('timeframe', opts.timeframe);
    if (opts.income) {
      params = params.set('income', opts.income);
    }
    if (opts.workplace) {
      params = params.set('workplace', opts.workplace);
    }
    if (opts.locationType) {
      params = params.set('locationType', opts.locationType);
    }
    if (opts.locale) {
      params = params.set('locale', opts.locale);
    }
    return this._http.get<FoncierSuisseChances>(this.API_URL + 'external/foncier-suisse/chances', { params });
  }

  getFoncierSuisseGuides(query?: string, locale?: string): Observable<FoncierSuisseGuides> {
    let params = new HttpParams();
    if (query) {
      params = params.set('q', query);
    }
    if (locale) {
      params = params.set('locale', locale);
    }
    return this._http.get<FoncierSuisseGuides>(this.API_URL + 'external/foncier-suisse/guides', { params });
  }

  getFoncierSuisseGuide(slug: string, locale?: string): Observable<FoncierSuisseGuide> {
    let params = new HttpParams();
    if (locale) {
      params = params.set('locale', locale);
    }
    return this._http.get<FoncierSuisseGuide>(
      this.API_URL + 'external/foncier-suisse/guides/' + encodeURIComponent(slug),
      { params }
    );
  }

  getFoncierSuisseFaqs(query?: string, locale?: string): Observable<FoncierSuisseFaqs> {
    let params = new HttpParams();
    if (query) {
      params = params.set('q', query);
    }
    if (locale) {
      params = params.set('locale', locale);
    }
    return this._http.get<FoncierSuisseFaqs>(this.API_URL + 'external/foncier-suisse/faqs', { params });
  }

  private foncierListingParams(opts: FoncierListingSearch): HttpParams {
    let params = new HttpParams();
    if (opts.q) {
      params = params.set('q', opts.q);
    }
    if (opts.type) {
      params = params.set('type', opts.type);
    }
    if (opts.priceMin != null) {
      params = params.set('priceMin', String(opts.priceMin));
    }
    if (opts.priceMax != null) {
      params = params.set('priceMax', String(opts.priceMax));
    }
    if (opts.surfaceMin != null) {
      params = params.set('surfaceMin', String(opts.surfaceMin));
    }
    if (opts.surfaceMax != null) {
      params = params.set('surfaceMax', String(opts.surfaceMax));
    }
    if (opts.page) {
      params = params.set('page', String(opts.page));
    }
    const codeInsee = (opts as { codeInsee?: string }).codeInsee;
    if (codeInsee) {
      params = params.set('codeInsee', codeInsee);
    }
    if (opts.radiusKm != null && opts.radiusKm > 0) {
      params = params.set('radiusKm', String(opts.radiusKm));
    }
    if (opts.lat != null && opts.lon != null) {
      params = params.set('lat', String(opts.lat));
      params = params.set('lon', String(opts.lon));
    }
    if (opts.source) {
      params = params.set('source', opts.source);
    }
    return params;
  }

  searchYoutube(options: YoutubeSearchOptions): Observable<YoutubeSearchPage> {
    let params = new HttpParams();
    if (options.q) {
      params = params.set('q', options.q);
    }
    if (options.type) {
      params = params.set('type', options.type);
    }
    if (options.regionCode) {
      params = params.set('regionCode', options.regionCode);
    }
    if (options.relevanceLanguage) {
      params = params.set('relevanceLanguage', options.relevanceLanguage);
    }
    if (options.channelId) {
      params = params.set('channelId', options.channelId);
    }
    if (options.pageToken) {
      params = params.set('pageToken', options.pageToken);
    }
    if (options.maxResults) {
      params = params.set('maxResults', String(options.maxResults));
    }
    if (options.order) {
      params = params.set('order', options.order);
    }
    if (options.videoCategoryId) {
      params = params.set('videoCategoryId', options.videoCategoryId);
    }
    return this._http.get<YoutubeSearchPage>(this.API_URL + 'external/youtube/search', { params });
  }

  /** Title and channel of one YouTube clip, via this API (the page CSP blocks YouTube). */
  getYoutubeClipCard(videoId: string): Observable<{ title?: string; author?: string }> {
    const params = new HttpParams().set('v', videoId);
    return this._http.get<{ title?: string; author?: string }>(this.API_URL + 'external/youtube/clip', { params });
  }
  /** Audio-only stream of one clip. The page plays this URL; the picture is not sent. */
  youtubeAudioUrl(videoId: string): string {
    const probe = typeof document !== 'undefined' ? document.createElement('audio') : null;
    const webm = !!probe && probe.canPlayType('audio/webm; codecs="opus"') !== '';
    return this.API_URL + 'external/youtube/audio?v=' + encodeURIComponent(videoId) + '&fmt=' + (webm ? 'webm' : 'mp4');
  }

  getYoutubeClipSize(videoId: string): Observable<{ width?: number; height?: number }> {
    const params = new HttpParams().set('v', videoId);
    return this._http.get<{ width?: number; height?: number }>(this.API_URL + 'external/youtube/oembed', { params });
  }

  getYoutubePopular(options: YoutubePopularOptions = {}): Observable<YoutubeSearchPage> {
    let params = new HttpParams();
    if (options.regionCode) {
      params = params.set('regionCode', options.regionCode);
    }
    if (options.pageToken) {
      params = params.set('pageToken', options.pageToken);
    }
    if (options.maxResults) {
      params = params.set('maxResults', String(options.maxResults));
    }
    if (options.videoCategoryId) {
      params = params.set('videoCategoryId', options.videoCategoryId);
    }
    return this._http.get<YoutubeSearchPage>(this.API_URL + 'external/youtube/popular', { params });
  }

  /** Absolute URL for an API-relative asset (YouTube thumbnail proxy, etc.). */
  absoluteApiUrl(url: string | null | undefined): string {
    const raw = (url || '').trim();
    if (!raw) {
      return '';
    }
    if (/^https?:\/\//i.test(raw)) {
      return raw;
    }
    return this.API_URL + raw.replace(/^\//, '');
  }

  /** Resolve a YouTube thumbnail through the PatTool proxy (never i.ytimg.com). */
  youtubeThumbUrl(item: YoutubeItem | null | undefined): string | null {
    const raw = item?.thumbnailUrl?.trim();
    if (!raw) {
      return null;
    }
    if (/^https?:\/\//i.test(raw)) {
      return this.API_URL + 'external/youtube/image?u=' + encodeURIComponent(raw);
    }
    return this.API_URL + raw.replace(/^\//, '');
  }

  getYoutubeFavorites(): Observable<YoutubeFavorites> {
    return this.getHeaderWithToken().pipe(
      switchMap((headers) =>
        this._http.get<YoutubeFavorites>(this.API_URL + 'external/youtube/favorites', { headers })
      )
    );
  }

  saveYoutubeFavorites(body: YoutubeFavorites): Observable<YoutubeFavorites> {
    return this.getHeaderWithToken().pipe(
      switchMap((headers) =>
        this._http.put<YoutubeFavorites>(this.API_URL + 'external/youtube/favorites', body, { headers })
      )
    );
  }

  addYoutubeFavorite(item: YoutubeItem): Observable<YoutubeFavorites> {
    return this.getHeaderWithToken().pipe(
      switchMap((headers) =>
        this._http.put<YoutubeFavorites>(this.API_URL + 'external/youtube/favorites/item', item, { headers })
      )
    );
  }

  getAudioEqualizerPreference(): Observable<AudioEqualizerPreference> {
    return this.getHeaderWithToken().pipe(
      switchMap((headers) =>
        this._http.get<AudioEqualizerPreference>(this.API_URL + 'external/audio/equalizer', { headers })
      )
    );
  }

  saveAudioEqualizerPreference(body: AudioEqualizerPreference): Observable<AudioEqualizerPreference> {
    return this.getHeaderWithToken().pipe(
      switchMap((headers) =>
        this._http.put<AudioEqualizerPreference>(this.API_URL + 'external/audio/equalizer', body, { headers })
      )
    );
  }

  removeYoutubeFavorite(itemId: string, kind?: string): Observable<YoutubeFavorites> {
    let params = new HttpParams().set('id', itemId || '');
    if (kind) {
      params = params.set('kind', kind);
    }
    return this.getHeaderWithToken().pipe(
      switchMap((headers) =>
        this._http.delete<YoutubeFavorites>(this.API_URL + 'external/youtube/favorites/item', {
          headers,
          params
        })
      )
    );
  }

  getTelegramConnection(): Observable<TelegramStatus> {
    return this._http.get<TelegramStatus>(this.API_URL + 'external/telegram/connection');
  }

  connectTelegram(botToken: string): Observable<TelegramStatus> {
    return this._http.put<TelegramStatus>(this.API_URL + 'external/telegram/connection', { botToken });
  }

  disconnectTelegram(): Observable<void> {
    return this._http.delete<void>(this.API_URL + 'external/telegram/connection');
  }

  getTelegramInbox(): Observable<TelegramInbox> {
    return this._http.get<TelegramInbox>(this.API_URL + 'external/telegram/inbox');
  }

  sendTelegramMessage(chatId: string, text: string): Observable<TelegramInbox> {
    return this._http.post<TelegramInbox>(this.API_URL + 'external/telegram/send', { chatId, text });
  }

  getTelegramFile(fileId: string): Observable<Blob> {
    const params = new HttpParams().set('fileId', fileId);
    return this._http.get(this.API_URL + 'external/telegram/file', { params, responseType: 'blob' });
  }

  embedTelegramPost(url: string): Observable<TelegramEmbed> {
    const params = new HttpParams().set('url', url);
    return this._http.get<TelegramEmbed>(this.API_URL + 'external/telegram/embed', { params });
  }

  // ===================================================================
  // Eclipse — USNO + OPALE/IMCCE proxy
  // Backend: /api/external/eclipse/* (no auth required — public data)
  // ===================================================================

  getUsnoSolarEclipseYear(year: number): Observable<UsnoSolarYearResponse> {
    const params = new HttpParams().set('year', year.toString());
    return this._http.get<UsnoSolarYearResponse>(
      this.API_URL + 'external/eclipse/usno/solar/year',
      { params }
    );
  }

  getUsnoSolarEclipseLocal(
    date: string,
    lat: number,
    lon: number,
    height = 0
  ): Observable<UsnoSolarLocalResponse> {
    const params = new HttpParams()
      .set('date', date)
      .set('lat', lat.toString())
      .set('lon', lon.toString())
      .set('height', height.toString());
    return this._http.get<UsnoSolarLocalResponse>(
      this.API_URL + 'external/eclipse/usno/solar/local',
      { params }
    );
  }

  getOpaleEclipseYear(body: 10 | 301, year: number): Observable<OpaleEclipseYearResponse> {
    const params = new HttpParams()
      .set('body', body.toString())
      .set('year', year.toString());
    return this._http.get<OpaleEclipseYearResponse>(
      this.API_URL + 'external/eclipse/opale/year',
      { params }
    );
  }

  getOpaleEclipseDay(
    body: 10 | 301,
    date: string,
    lat?: number,
    lon?: number,
    height?: number
  ): Observable<OpaleEclipseDayResponse> {
    let params = new HttpParams()
      .set('body', body.toString())
      .set('date', date);
    if (lat != null && lon != null) {
      params = params.set('lat', lat.toString()).set('lon', lon.toString());
      if (height != null) {
        params = params.set('height', height.toString());
      }
    }
    return this._http.get<OpaleEclipseDayResponse>(
      this.API_URL + 'external/eclipse/opale/day',
      { params }
    );
  }

  /** Next / current solar eclipse visibility at observer coordinates (USNO-based). */
  getEclipseVisibility(
    lat: number,
    lon: number,
    height = 0,
    yearsAhead = 5
  ): Observable<EclipseVisibilityResponse> {
    const params = new HttpParams()
      .set('lat', lat.toString())
      .set('lon', lon.toString())
      .set('height', height.toString())
      .set('yearsAhead', yearsAhead.toString());
    return this._http.get<EclipseVisibilityResponse>(
      this.API_URL + 'external/eclipse/visibility',
      { params }
    );
  }

  // ===================================================================
  // CERN — Open Data Portal & CDS Repository proxy
  // Backend: /api/external/cern/* (no auth required — public data)
  // ===================================================================

  getCernCatalog(): Observable<CernApiCatalog> {
    return this._http.get<CernApiCatalog>(this.API_URL + 'external/cern/catalog');
  }

  searchCernOpenData(
    q?: string,
    size = 10,
    page = 1,
    experiment?: string
  ): Observable<CernOpenDataSearchResult> {
    let params = new HttpParams().set('size', size).set('page', page);
    if (q) params = params.set('q', q);
    if (experiment) params = params.set('experiment', experiment);
    return this._http.get<CernOpenDataSearchResult>(
      this.API_URL + 'external/cern/opendata/records',
      { params }
    );
  }

  getCernOpenDataRecord(recid: number): Observable<CernOpenDataRecordDetail> {
    return this._http.get<CernOpenDataRecordDetail>(
      this.API_URL + 'external/cern/opendata/records/' + recid
    );
  }

  searchCernRepository(q?: string, size = 10, page = 1): Observable<CernRepositorySearchResult> {
    let params = new HttpParams().set('size', size).set('page', page);
    if (q) params = params.set('q', q);
    return this._http.get<CernRepositorySearchResult>(
      this.API_URL + 'external/cern/repository/records',
      { params }
    );
  }

  getCernRepositoryCommunities(size = 10, page = 1): Observable<CernRepositorySearchResult> {
    const params = new HttpParams().set('size', size).set('page', page);
    return this._http.get<CernRepositorySearchResult>(
      this.API_URL + 'external/cern/repository/communities',
      { params }
    );
  }

  searchCernZenodo(q?: string, size = 10, page = 1): Observable<CernOpenDataSearchResult> {
    let params = new HttpParams().set('size', size).set('page', page);
    if (q) params = params.set('q', q);
    return this._http.get<CernOpenDataSearchResult>(
      this.API_URL + 'external/cern/zenodo/records',
      { params }
    );
  }

  // ===================================================================
  // NASA Open APIs — APOD, EPIC, Mars rovers, NeoWs
  // Backend: /api/external/nasa/* (no auth required — public data)
  // ===================================================================

  getNasaApod(date?: string): Observable<NasaApod> {
    let params = new HttpParams();
    if (date) params = params.set('date', date);
    return this._http.get<NasaApod>(this.API_URL + 'external/nasa/apod', { params });
  }

  getNasaEpic(date?: string): Observable<NasaEpic> {
    let params = new HttpParams();
    if (date) params = params.set('date', date);
    return this._http.get<NasaEpic>(this.API_URL + 'external/nasa/epic', { params });
  }

  nasaEpicImageUrl(date: string, name: string): string {
    const params = new HttpParams().set('date', date).set('name', name);
    return this.API_URL + 'external/nasa/epic/image?' + params.toString();
  }

  getNasaMars(rover: string, sol?: number, camera?: string, page = 1, earthDate?: string): Observable<NasaMars> {
    let params = new HttpParams().set('rover', rover).set('page', page);
    if (earthDate) params = params.set('date', earthDate);
    else if (sol != null && Number.isFinite(sol)) params = params.set('sol', sol);
    if (camera) params = params.set('camera', camera);
    return this._http.get<NasaMars>(this.API_URL + 'external/nasa/mars', { params });
  }

  getNasaNeo(start: string, end: string): Observable<NasaNeoFeed> {
    const params = new HttpParams().set('start', start).set('end', end);
    return this._http.get<NasaNeoFeed>(this.API_URL + 'external/nasa/neo', { params });
  }

  // ===================================================================
  // Gaia archive — TAP sync/async, GLoTS, DataLink
  // Backend: /api/external/gaia/* (no auth required — public data)
  // ===================================================================

  getGaiaAvailability(): Observable<GaiaAvailability> {
    return this._http.get<GaiaAvailability>(this.API_URL + 'external/gaia/availability');
  }

  getGaiaCapabilities(): Observable<GaiaCapabilities> {
    return this._http.get<GaiaCapabilities>(this.API_URL + 'external/gaia/capabilities');
  }

  queryGaia(adql: string, maxrec: number): Observable<GaiaTable> {
    return this._http.post<GaiaTable>(this.API_URL + 'external/gaia/query', { adql, maxrec });
  }

  searchGaiaTables(keyword: string, maxrec = 50): Observable<GaiaTable> {
    const params = new HttpParams().set('keyword', keyword).set('maxrec', maxrec);
    return this._http.get<GaiaTable>(this.API_URL + 'external/gaia/glots', { params });
  }

  startGaiaJob(adql: string, maxrec: number): Observable<GaiaJob> {
    return this._http.post<GaiaJob>(this.API_URL + 'external/gaia/jobs', { adql, maxrec });
  }

  getGaiaJob(jobId: string): Observable<GaiaJob> {
    return this._http.get<GaiaJob>(this.API_URL + 'external/gaia/jobs/' + encodeURIComponent(jobId));
  }

  getGaiaJobResults(jobId: string, maxrec: number): Observable<GaiaTable> {
    const params = new HttpParams().set('maxrec', maxrec);
    return this._http.get<GaiaTable>(this.API_URL + 'external/gaia/jobs/' + encodeURIComponent(jobId) + '/results', { params });
  }

  deleteGaiaJob(jobId: string): Observable<void> {
    return this._http.delete<void>(this.API_URL + 'external/gaia/jobs/' + encodeURIComponent(jobId));
  }

  getGaiaDataLink(id: string, release: string): Observable<GaiaDataLink> {
    const params = new HttpParams().set('id', id).set('release', release);
    return this._http.get<GaiaDataLink>(this.API_URL + 'external/gaia/datalink', { params });
  }

  getGaiaProduct(id: string, release: string, retrievalType: string, format = 'CSV'): Observable<string> {
    const params = new HttpParams()
      .set('id', id)
      .set('release', release)
      .set('retrievalType', retrievalType)
      .set('format', format);
    return this._http.get(this.API_URL + 'external/gaia/datalink/product', { params, responseType: 'text' });
  }

  // ===================================================================
  // Chimie — PubChem proxy (periodic table, molecules, 2D/3D structures)
  // Backend: /api/external/chem/* (no auth required — public data)
  // ===================================================================

  getChemElements(): Observable<ChemElement[]> {
    return this._http.get<ChemElement[]>(this.API_URL + 'external/chem/elements');
  }

  getChemMoleculeByName(name: string): Observable<ChemMolecule> {
    const params = new HttpParams().set('name', name);
    return this._http.get<ChemMolecule>(this.API_URL + 'external/chem/molecule', { params });
  }

  getChemMoleculeByCid(cid: number): Observable<ChemMolecule> {
    return this._http.get<ChemMolecule>(this.API_URL + 'external/chem/molecule/' + cid);
  }

  chemAutocomplete(q: string, limit = 10): Observable<ChemAutocomplete> {
    const params = new HttpParams().set('q', q).set('limit', limit);
    return this._http.get<ChemAutocomplete>(this.API_URL + 'external/chem/autocomplete', { params });
  }

  getChemCidByFormula(formula: string): Observable<{ cid: number }> {
    const params = new HttpParams().set('value', formula);
    return this._http.get<{ cid: number }>(this.API_URL + 'external/chem/formula', { params });
  }

  /** Absolute URL of the proxied 2D structure PNG (works in dev and prod via API_URL). */
  chemImageUrl(cid: number): string {
    return this.API_URL + 'external/chem/image/' + cid;
  }

  // ===================================================================
  // Media catalog caches (TV playlists + EPG + radio) — background refresh
  // Backend: /api/external/media/catalog-cache/*
  // ===================================================================

  getMediaCatalogCacheStatus(): Observable<MediaCatalogCacheStatus> {
    return this._http.get<MediaCatalogCacheStatus>(this.API_URL + 'external/media/catalog-cache/status');
  }

  refreshMediaCatalogCache(): Observable<MediaCatalogCacheStatus & { accepted?: boolean }> {
    return this._http.post<MediaCatalogCacheStatus & { accepted?: boolean }>(
      this.API_URL + 'external/media/catalog-cache/refresh',
      {}
    );
  }

  // ===================================================================
  // TV watcher — free IPTV (iptv-org) catalog + HLS stream proxy
  // Backend: /api/external/tv/* (public)
  // ===================================================================

  getTvCountries(): Observable<TvCountry[]> {
    return this._http.get<TvCountry[]>(this.API_URL + 'external/tv/countries');
  }

  getTvChannels(country: string, q?: string, group?: string): Observable<TvChannel[]> {
    let params = new HttpParams().set('country', country || 'fr');
    if (q && q.trim()) {
      params = params.set('q', q.trim());
    }
    if (group && group.trim()) {
      params = params.set('group', group.trim());
    }
    // Worldwide search returns { channels, total, limit, truncated }; single-country returns an array.
    if ((country || '').toLowerCase() === 'all') {
      return this._http
        .get<TvChannel[] | { channels?: TvChannel[]; total?: number; truncated?: boolean }>(
          this.API_URL + 'external/tv/channels',
          { params }
        )
        .pipe(
          map((body) => {
            if (Array.isArray(body)) {
              return body;
            }
            return body?.channels || [];
          })
        );
    }
    return this._http.get<TvChannel[]>(this.API_URL + 'external/tv/channels', { params });
  }

  /**
   * Worldwide channel page (server-side offset/limit). Total uses the count cache when idle.
   */
  getTvChannelsWorldwide(
    q?: string,
    group?: string,
    limit = 50,
    offset = 0
  ): Observable<{ channels: TvChannel[]; total: number; truncated: boolean; limit: number; offset: number }> {
    let params = new HttpParams()
      .set('country', 'all')
      .set('limit', String(Math.max(1, limit)))
      .set('offset', String(Math.max(0, offset)));
    if (q && q.trim()) {
      params = params.set('q', q.trim());
    }
    if (group && group.trim()) {
      params = params.set('group', group.trim());
    }
    return this._http
      .get<{ channels?: TvChannel[]; total?: number; truncated?: boolean; limit?: number; offset?: number }>(
        this.API_URL + 'external/tv/channels',
        { params }
      )
      .pipe(
        map((body) => ({
          channels: body?.channels || [],
          total: Math.max(0, Number(body?.total) || 0),
          truncated: !!body?.truncated,
          limit: Math.max(0, Number(body?.limit) || limit),
          offset: Math.max(0, Number(body?.offset) || offset)
        }))
      );
  }

  getTvChannelCount(country: string = 'all'): Observable<{ country: string; count: number }> {
    const params = new HttpParams().set('country', country || 'all');
    return this._http.get<{ country: string; count: number }>(
      this.API_URL + 'external/tv/channel-count',
      { params }
    );
  }

  getTvGroups(country: string): Observable<string[]> {
    const params = new HttpParams().set('country', country || 'fr');
    return this._http.get<string[]>(this.API_URL + 'external/tv/groups', { params });
  }

  /**
   * Now / next EPG programmes for XMLTV channel ids (comma-separated, max ~80).
   * Keys in the response are canonical EPG ids (e.g. TF1.fr).
   */
  getTvEpgNow(country: string, ids: string[]): Observable<Record<string, TvEpgNow>> {
    const unique = [...new Set((ids || []).map((id) => (id || '').trim()).filter(Boolean))].slice(0, 80);
    if (!unique.length) {
      return of({});
    }
    const params = new HttpParams()
      .set('country', country || 'fr')
      .set('ids', unique.join(','));
    return this._http.get<Record<string, TvEpgNow>>(this.API_URL + 'external/tv/epg/now', { params });
  }

  /** Full EPG schedule for one XMLTV channel id (cached ≈ −6h … +36h window). */
  getTvEpgSchedule(country: string, id: string): Observable<TvEpgSchedule> {
    const channelId = (id || '').trim();
    if (!channelId) {
      return of({ channelId: '', programmes: [] });
    }
    const params = new HttpParams()
      .set('country', country || 'fr')
      .set('id', channelId);
    return this._http.get<TvEpgSchedule>(this.API_URL + 'external/tv/epg/schedule', { params });
  }

  /** Browse EPG channels for one country (now/next), optional TV/programme filter. */
  getTvEpgBrowse(
    country: string,
    q?: string,
    limit = 120,
    nowOnly = true
  ): Observable<TvEpgBrowseChannel[]> {
    let params = new HttpParams()
      .set('country', country || 'fr')
      .set('limit', String(Math.max(1, Math.min(limit, 300))))
      .set('nowOnly', nowOnly ? 'true' : 'false');
    if (q && q.trim()) {
      params = params.set('q', q.trim());
    }
    return this._http.get<TvEpgBrowseChannel[]>(this.API_URL + 'external/tv/epg/browse', { params });
  }

  /**
   * Server-side programme search across the cached EPG window.
   * Use {@code country=all} for major countries.
   * {@code nowOnly} (default true) limits hits to currently airing programmes.
   */
  getTvEpgSearch(
    country: string,
    query: string,
    limit = 40,
    nowOnly = true
  ): Observable<TvEpgSearchHit[]> {
    const q = (query || '').trim();
    if (q.length < 2) {
      return of([]);
    }
    const params = new HttpParams()
      .set('country', country || 'fr')
      .set('q', q)
      .set('limit', String(Math.min(80, Math.max(1, limit))))
      .set('nowOnly', nowOnly ? 'true' : 'false');
    return this._http.get<TvEpgSearchHit[]>(this.API_URL + 'external/tv/epg/search', { params });
  }

  /** Whether TF1 credentials are configured on the backend. */
  getTvTf1Status(): Observable<{ configured: boolean; channels?: string[] }> {
    return this._http.get<{ configured: boolean; channels?: string[] }>(
      this.API_URL + 'external/tv/live/tf1/status'
    );
  }

  /**
   * Resolve france.tv live to a signed HLS URL (+ Akamai expiry epoch).
   * Pass {@code fresh: true} to bypass the server signed-URL cache.
   */
  resolveFranceTvLive(
    slug: string,
    fresh = false
  ): Observable<{
    slug: string;
    streamUrl: string;
    virtualUrl: string;
    expiresAtEpoch: number;
  }> {
    let params = new HttpParams();
    if (fresh) {
      params = params.set('fresh', 'true');
    }
    return this._http.get<{
      slug: string;
      streamUrl: string;
      virtualUrl: string;
      expiresAtEpoch: number;
    }>(this.API_URL + 'external/tv/live/francetv/' + encodeURIComponent(slug), { params });
  }

  /** Resolve TF1 group live (official or IPTV mirror). {@code fresh} forces re-probe. */
  resolveTf1Live(
    slug: string,
    fresh = false
  ): Observable<{
    slug: string;
    streamUrl: string;
    virtualUrl: string;
    expiresAtEpoch: number;
  }> {
    let params = new HttpParams();
    if (fresh) {
      params = params.set('fresh', 'true');
    }
    return this._http.get<{
      slug: string;
      streamUrl: string;
      virtualUrl: string;
      expiresAtEpoch: number;
    }>(this.API_URL + 'external/tv/live/tf1/' + encodeURIComponent(slug), { params });
  }

  /** Resolve M6 group live via IPTV mirrors. {@code fresh} forces re-probe. */
  resolveM6GroupLive(
    slug: string,
    fresh = false
  ): Observable<{
    slug: string;
    streamUrl: string;
    virtualUrl: string;
    expiresAtEpoch: number;
  }> {
    let params = new HttpParams();
    if (fresh) {
      params = params.set('fresh', 'true');
    }
    return this._http.get<{
      slug: string;
      streamUrl: string;
      virtualUrl: string;
      expiresAtEpoch: number;
    }>(this.API_URL + 'external/tv/live/m6group/' + encodeURIComponent(slug), { params });
  }

  /** Resolve RTS / TSR live via IPTV mirrors. {@code fresh} forces re-probe. */
  resolveRtsLive(
    slug: string,
    fresh = false
  ): Observable<{
    slug: string;
    streamUrl: string;
    virtualUrl: string;
    expiresAtEpoch: number;
  }> {
    let params = new HttpParams();
    if (fresh) {
      params = params.set('fresh', 'true');
    }
    return this._http.get<{
      slug: string;
      streamUrl: string;
      virtualUrl: string;
      expiresAtEpoch: number;
    }>(this.API_URL + 'external/tv/live/rts/' + encodeURIComponent(slug), { params });
  }

  /** GET /api/external/tv/arte/sections — ARTE replay section codes. */
  getArteSections(lang = 'fr'): Observable<ArteSectionsResponse> {
    const params = new HttpParams().set('lang', lang);
    return this._http.get<ArteSectionsResponse>(this.API_URL + 'external/tv/arte/sections', { params });
  }

  /** GET /api/external/tv/arte/programs — ARTE EMAC catalog / search (proxied). */
  getArtePrograms(options?: {
    lang?: string;
    section?: string;
    q?: string;
    page?: number;
  }): Observable<ArteProgramsResponse> {
    let params = new HttpParams()
      .set('lang', options?.lang || 'fr')
      .set('section', options?.section || 'MOST_RECENT')
      .set('page', String(options?.page && options.page > 0 ? options.page : 1));
    const q = (options?.q || '').trim();
    if (q) {
      params = params.set('q', q);
    }
    return this._http.get<ArteProgramsResponse>(this.API_URL + 'external/tv/arte/programs', { params });
  }

  /** GET /api/external/tv/arte/resolve/{programId} — resolve ARTE HLS (proxied metadata). */
  resolveArteProgram(programId: string, lang = 'fr', fresh = false): Observable<{
    programId: string;
    lang: string;
    streamUrl: string;
    virtualUrl: string;
    expiresAtEpoch: number;
  }> {
    let params = new HttpParams().set('lang', lang);
    if (fresh) {
      params = params.set('fresh', 'true');
    }
    return this._http.get<{
      programId: string;
      lang: string;
      streamUrl: string;
      virtualUrl: string;
      expiresAtEpoch: number;
    }>(this.API_URL + 'external/tv/arte/resolve/' + encodeURIComponent(programId), { params });
  }

  /** GET /api/external/tv/ia/sections — Internet Archive curated sections. */
  getIaSections(): Observable<IaSectionsResponse> {
    return this._http.get<IaSectionsResponse>(this.API_URL + 'external/tv/ia/sections');
  }

  /** GET /api/external/tv/ia/programs — Internet Archive movie catalog / search. */
  getIaPrograms(options?: {
    section?: string;
    q?: string;
    country?: string;
    page?: number;
  }): Observable<IaProgramsResponse> {
    let params = new HttpParams()
      .set('section', options?.section || 'RECENT')
      .set('page', String(options?.page && options.page > 0 ? options.page : 1));
    const q = (options?.q || '').trim();
    if (q) {
      params = params.set('q', q);
    }
    const country = (options?.country || '').trim().toLowerCase();
    if (country && country !== 'all') {
      params = params.set('country', country);
    }
    return this._http.get<IaProgramsResponse>(this.API_URL + 'external/tv/ia/programs', { params });
  }

  /** GET /api/external/tv/ia/resolve/{identifier} — resolve Archive.org progressive media URL. */
  resolveInternetArchiveItem(identifier: string, fresh = false): Observable<{
    identifier: string;
    streamUrl: string;
    virtualUrl: string;
    progressive: boolean;
    expiresAtEpoch: number;
  }> {
    let params = new HttpParams();
    if (fresh) {
      params = params.set('fresh', 'true');
    }
    return this._http.get<{
      identifier: string;
      streamUrl: string;
      virtualUrl: string;
      progressive: boolean;
      expiresAtEpoch: number;
    }>(this.API_URL + 'external/tv/ia/resolve/' + encodeURIComponent(identifier), { params });
  }

  /** Proxied HLS / media URL for a channel stream (Base64-URL path segment). */
  tvStreamProxyUrl(streamUrl: string): string {
    const bytes = new TextEncoder().encode(streamUrl);
    let binary = '';
    for (let i = 0; i < bytes.length; i++) {
      binary += String.fromCharCode(bytes[i]);
    }
    const b64 = btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    return this.API_URL + 'external/tv/stream/' + b64;
  }

  /**
   * GET /api/external/tv/diagnose?url=… — probe current channel (resolve + upstream).
   * Classifies IPTV / upstream CDN / resolve / PatTool issues.
   */
  diagnoseTvStream(streamUrl: string): Observable<TvStreamDiagnoseResult> {
    const params = new HttpParams().set('url', streamUrl || '');
    return this._http.get<TvStreamDiagnoseResult>(this.API_URL + 'external/tv/diagnose', { params });
  }

  /** GET /api/external/tv/favorites — JWT required, per-user list. */
  getTvFavorites(): Observable<TvFavorites> {
    return this.getHeaderWithToken().pipe(
      switchMap((headers) =>
        this._http.get<TvFavorites>(this.API_URL + 'external/tv/favorites', { headers })
      )
    );
  }

  /** PUT full favorites list. */
  saveTvFavorites(body: TvFavorites): Observable<TvFavorites> {
    return this.getHeaderWithToken().pipe(
      switchMap((headers) =>
        this._http.put<TvFavorites>(this.API_URL + 'external/tv/favorites', body, { headers })
      )
    );
  }

  /** PUT add one favorite channel. */
  addTvFavorite(channel: TvChannel): Observable<TvFavorites> {
    return this.getHeaderWithToken().pipe(
      switchMap((headers) =>
        this._http.put<TvFavorites>(this.API_URL + 'external/tv/favorites/item', channel, { headers })
      )
    );
  }

  /** DELETE remove one favorite by channel id. */
  removeTvFavorite(channelId: string): Observable<TvFavorites> {
    const params = new HttpParams().set('id', channelId || '');
    return this.getHeaderWithToken().pipe(
      switchMap((headers) =>
        this._http.delete<TvFavorites>(this.API_URL + 'external/tv/favorites/item', { headers, params })
      )
    );
  }

  /** GET last watched channel — JWT required, per-user. 204 when none. */
  getTvLastChannel(): Observable<TvChannel | null> {
    return this.getHeaderWithToken().pipe(
      switchMap((headers) =>
        this._http.get<TvChannel>(this.API_URL + 'external/tv/last-channel', {
          headers,
          observe: 'response'
        }).pipe(
          map((res) => (res.status === 204 ? null : res.body || null))
        )
      )
    );
  }

  /** PUT persist last watched channel for the current user. */
  saveTvLastChannel(channel: TvChannel): Observable<TvChannel> {
    return this.getHeaderWithToken().pipe(
      switchMap((headers) =>
        this._http.put<TvChannel>(this.API_URL + 'external/tv/last-channel', channel, { headers })
      )
    );
  }

  /** Cabinet style for this user. The same value is stored for TV, radio and Deezer. */
  getTvSkin(): Observable<string | null> {
    return this.getHeaderWithToken().pipe(
      switchMap((headers) =>
        this._http.get<{ skin: string }>(this.API_URL + 'external/tv/skin', {
          headers,
          observe: 'response'
        }).pipe(
          map((res) => (res.status === 204 ? null : res.body?.skin || null))
        )
      )
    );
  }

  saveTvSkin(skin: string): Observable<{ skin: string }> {
    return this.getHeaderWithToken().pipe(
      switchMap((headers) =>
        this._http.put<{ skin: string }>(this.API_URL + 'external/tv/skin', { skin }, { headers })
      )
    );
  }

  /** GET /api/external/tv/filter-preferences — JWT required, per-user global filter. */
  getTvFilterPreferences(): Observable<TvFilterPreference> {
    return this.getHeaderWithToken().pipe(
      switchMap((headers) =>
        this._http.get<TvFilterPreference>(this.API_URL + 'external/tv/filter-preferences', { headers })
      )
    );
  }

  /** PUT persist global TV filter preferences for the current user. */
  saveTvFilterPreferences(body: TvFilterPreference): Observable<TvFilterPreference> {
    return this.getHeaderWithToken().pipe(
      switchMap((headers) =>
        this._http.put<TvFilterPreference>(this.API_URL + 'external/tv/filter-preferences', body, { headers })
      )
    );
  }

  /** GET /api/external/tv/recordings/status — capability (public). */
  getTvRecordingStatus(): Observable<TvRecordingStatus> {
    return this._http.get<TvRecordingStatus>(this.API_URL + 'external/tv/recordings/status');
  }

  /** GET per-user TV recordings — JWT required. */
  getTvRecordings(): Observable<TvRecording[]> {
    return this.getHeaderWithToken().pipe(
      switchMap((headers) =>
        this._http.get<TvRecording[]>(this.API_URL + 'external/tv/recordings', { headers })
      )
    );
  }

  /** POST multipart browser recording (MediaRecorder blob) → GridFS. */
  uploadTvRecording(file: Blob, meta: TvRecordingStartRequest, fileName?: string): Observable<TvRecording> {
    const form = new FormData();
    const name = fileName || ('tv-recording' + (file.type.includes('mp4') ? '.mp4' : '.webm'));
    form.append('file', file, name);
    if (meta.channelId) {
      form.append('channelId', meta.channelId);
    }
    if (meta.channelName) {
      form.append('channelName', meta.channelName);
    }
    if (meta.channelLogo) {
      form.append('channelLogo', meta.channelLogo);
    }
    if (meta.country) {
      form.append('country', meta.country);
    }
    if (meta.streamUrl) {
      form.append('streamUrl', meta.streamUrl);
    }
    if (meta.durationSec != null) {
      form.append('durationSec', String(meta.durationSec));
    }
    if (meta.visibility) {
      form.append('visibility', meta.visibility);
    }
    if (meta.friendGroupId) {
      form.append('friendGroupId', meta.friendGroupId);
    }
    if (meta.friendGroupIds?.length) {
      for (const gid of meta.friendGroupIds) {
        if (gid) {
          form.append('friendGroupIds', gid);
        }
      }
    }
    // Auth only — do not set Content-Type so the browser adds multipart boundary.
    return from(this._keycloakService.getToken()).pipe(
      switchMap((token: string) => {
        const headers = new HttpHeaders({ Authorization: 'Bearer ' + token });
        return this._http.post<TvRecording>(this.API_URL + 'external/tv/recordings', form, { headers });
      })
    );
  }

  /** DELETE a recording (+ GridFS blob). */
  deleteTvRecording(id: string): Observable<void> {
    return this.getHeaderWithToken().pipe(
      switchMap((headers) =>
        this._http.delete<void>(this.API_URL + 'external/tv/recordings/' + encodeURIComponent(id), { headers })
      )
    );
  }

  /** PATCH rename display title and/or sharing of a recording. */
  renameTvRecording(id: string, channelName: string): Observable<TvRecording> {
    return this.updateTvRecording(id, { channelName });
  }

  /** PATCH update recording (name and/or visibility). */
  updateTvRecording(id: string, body: TvRecordingUpdateRequest): Observable<TvRecording> {
    return this.getHeaderWithToken().pipe(
      switchMap((headers) =>
        this._http.patch<TvRecording>(
          this.API_URL + 'external/tv/recordings/' + encodeURIComponent(id),
          body,
          { headers }
        )
      )
    );
  }

  /** Download recording media as Blob (JWT Authorization). */
  downloadTvRecordingBlob(recording: TvRecording): Observable<Blob> {
    const path = recording?.gridFsFileId
      ? 'video/' + recording.gridFsFileId + '?quality=high'
      : (recording?.mediaUrl || '').replace(/^\/api\//, '');
    if (!path) {
      return throwError(() => new Error('no_media'));
    }
    return this.getHeaderWithToken().pipe(
      switchMap((headers) =>
        this._http.get(this.API_URL + path, {
          headers,
          responseType: 'blob'
        })
      )
    );
  }

  /** Absolute playback URL for a finished recording (GridFS via VideoController). */
  tvRecordingMediaUrl(recording: TvRecording, accessToken?: string): string {
    let url = '';
    if (recording?.mediaUrl) {
      if (recording.mediaUrl.startsWith('http://') || recording.mediaUrl.startsWith('https://')) {
        url = recording.mediaUrl;
      } else {
        // mediaUrl is typically "/api/video/{id}" — strip leading /api/ if API_URL already ends with /api/
        const path = recording.mediaUrl.replace(/^\/api\//, '');
        url = this.API_URL + path;
      }
    } else if (recording?.gridFsFileId) {
      url = this.API_URL + 'video/' + recording.gridFsFileId;
    }
    if (!url) {
      return '';
    }
    // <video src> cannot send Authorization; Spring accepts access_token on GET /api/video/**
    const params = new URLSearchParams();
    params.set('quality', 'high');
    if (accessToken) {
      params.set('access_token', accessToken);
    }
    const sep = url.includes('?') ? '&' : '?';
    return url + sep + params.toString();
  }

  // ===================================================================
  // Radio watcher — world radio (radio-browser.info) + stream proxy
  // Backend: /api/external/radio/* (public catalog; favorites JWT)
  // ===================================================================

  getRadioCountries(): Observable<RadioCountry[]> {
    return this._http.get<RadioCountry[]>(this.API_URL + 'external/radio/countries');
  }

  getRadioStations(country: string, q?: string, tag?: string): Observable<RadioStation[]> {
    let params = new HttpParams().set('country', country || 'all');
    if (q && q.trim()) {
      params = params.set('q', q.trim());
    }
    if (tag && tag.trim()) {
      params = params.set('tag', tag.trim());
    }
    if ((country || '').toLowerCase() === 'all') {
      return this.getRadioStationsWorldwide(q, tag).pipe(map((page) => page.stations));
    }
    return this._http.get<RadioStation[]>(this.API_URL + 'external/radio/stations', { params });
  }

  /**
   * Worldwide radio search with match total (list may still be capped by radio-browser).
   */
  getRadioStationsWorldwide(
    q?: string,
    tag?: string,
    limit = 10000
  ): Observable<{ stations: RadioStation[]; total: number; truncated: boolean; limit: number }> {
    let params = new HttpParams().set('country', 'all').set('limit', String(Math.max(1, limit)));
    if (q && q.trim()) {
      params = params.set('q', q.trim());
    }
    if (tag && tag.trim()) {
      params = params.set('tag', tag.trim());
    }
    return this._http
      .get<RadioStation[] | { stations?: RadioStation[]; total?: number; truncated?: boolean; limit?: number }>(
        this.API_URL + 'external/radio/stations',
        { params }
      )
      .pipe(
        map((body) => {
          if (Array.isArray(body)) {
            return {
              stations: body,
              total: body.length,
              truncated: false,
              limit
            };
          }
          return {
            stations: body?.stations || [],
            total: Math.max(0, Number(body?.total) || 0),
            truncated: !!body?.truncated,
            limit: Math.max(0, Number(body?.limit) || limit)
          };
        })
      );
  }

  getRadioStationById(id: string): Observable<RadioStation> {
    return this._http.get<RadioStation>(this.API_URL + 'external/radio/stations/' + encodeURIComponent(id || ''));
  }

  getRadioStationCount(country: string = 'all'): Observable<{ country: string; count: number }> {
    const params = new HttpParams().set('country', country || 'all');
    return this._http.get<{ country: string; count: number }>(
      this.API_URL + 'external/radio/station-count',
      { params }
    );
  }

  getRadioTags(country: string): Observable<string[]> {
    const params = new HttpParams().set('country', country || 'all');
    return this._http.get<string[]>(this.API_URL + 'external/radio/tags', { params });
  }

  getRadioFrancePodcastStations(): Observable<Array<{ id: string; name: string }>> {
    return this._http.get<Array<{ id: string; name: string }>>(
      this.API_URL + 'external/radio/podcasts/stations'
    );
  }

  getRadioFrancePodcastShows(
    station = 'franceinter',
    q?: string
  ): Observable<RadioFrancePodcastShowsResponse> {
    let params = new HttpParams().set('station', station || 'franceinter');
    if (q && q.trim()) {
      params = params.set('q', q.trim());
    }
    return this._http.get<RadioFrancePodcastShowsResponse>(
      this.API_URL + 'external/radio/podcasts/shows',
      { params }
    );
  }

  getRadioFrancePodcastEpisodes(
    station: string,
    slug: string,
    limit = 60
  ): Observable<RadioFrancePodcastEpisodesResponse> {
    const params = new HttpParams()
      .set('station', station || 'franceinter')
      .set('slug', slug || '')
      .set('limit', String(Math.max(1, Math.min(limit, 80))));
    return this._http.get<RadioFrancePodcastEpisodesResponse>(
      this.API_URL + 'external/radio/podcasts/episodes',
      { params }
    );
  }

  /** Proxied audio / HLS URL for a radio stream (Base64-URL path segment). */
  radioStreamProxyUrl(streamUrl: string): string {
    const bytes = new TextEncoder().encode(streamUrl);
    let binary = '';
    for (let i = 0; i < bytes.length; i++) {
      binary += String.fromCharCode(bytes[i]);
    }
    const b64 = btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    return this.API_URL + 'external/radio/stream/' + b64;
  }

  /** Current song for a live station (ICY or Radio France), plus related photos. */
  getRadioNowPlaying(station: RadioStation): Observable<RadioNowPlaying> {
    let params = new HttpParams().set('url', station.streamUrl || '');
    if (station.name) {
      params = params.set('name', station.name);
    }
    if (station.homepage) {
      params = params.set('homepage', station.homepage);
    }
    return this._http.get<RadioNowPlaying>(this.API_URL + 'external/radio/now-playing', { params });
  }

  getRadioFavorites(): Observable<RadioFavorites> {
    return this.getHeaderWithToken().pipe(
      switchMap((headers) =>
        this._http.get<RadioFavorites>(this.API_URL + 'external/radio/favorites', { headers })
      )
    );
  }

  saveRadioFavorites(body: RadioFavorites): Observable<RadioFavorites> {
    return this.getHeaderWithToken().pipe(
      switchMap((headers) =>
        this._http.put<RadioFavorites>(this.API_URL + 'external/radio/favorites', body, { headers })
      )
    );
  }

  addRadioFavorite(station: RadioStation): Observable<RadioFavorites> {
    return this.getHeaderWithToken().pipe(
      switchMap((headers) =>
        this._http.put<RadioFavorites>(this.API_URL + 'external/radio/favorites/item', station, { headers })
      )
    );
  }

  removeRadioFavorite(stationId: string): Observable<RadioFavorites> {
    const params = new HttpParams().set('id', stationId || '');
    return this.getHeaderWithToken().pipe(
      switchMap((headers) =>
        this._http.delete<RadioFavorites>(this.API_URL + 'external/radio/favorites/item', { headers, params })
      )
    );
  }

  getRadioLastStation(): Observable<RadioStation | null> {
    return this.getHeaderWithToken().pipe(
      switchMap((headers) =>
        this._http.get<RadioStation>(this.API_URL + 'external/radio/last-station', {
          headers,
          observe: 'response'
        }).pipe(
          map((res) => (res.status === 204 ? null : res.body || null))
        )
      )
    );
  }

  saveRadioLastStation(station: RadioStation): Observable<RadioStation> {
    return this.getHeaderWithToken().pipe(
      switchMap((headers) =>
        this._http.put<RadioStation>(this.API_URL + 'external/radio/last-station', station, { headers })
      )
    );
  }

  /** Cabinet style for this user. The same value is stored for TV, radio and Deezer. */
  getRadioSkin(): Observable<string | null> {
    return this.getHeaderWithToken().pipe(
      switchMap((headers) =>
        this._http.get<{ skin: string }>(this.API_URL + 'external/radio/skin', {
          headers,
          observe: 'response'
        }).pipe(
          map((res) => (res.status === 204 ? null : res.body?.skin || null))
        )
      )
    );
  }

  saveRadioSkin(skin: string): Observable<{ skin: string }> {
    return this.getHeaderWithToken().pipe(
      switchMap((headers) =>
        this._http.put<{ skin: string }>(this.API_URL + 'external/radio/skin', { skin }, { headers })
      )
    );
  }

  /** Saved clock face, zone, look and alarms for this user. */
  getClockPreferences(): Observable<{ faceId?: string } | null> {
    return this.getHeaderWithToken().pipe(
      switchMap((headers) =>
        this._http.get<{ faceId?: string }>(this.API_URL + 'external/clock/preferences', { headers }).pipe(
          catchError(() => of(null))
        )
      )
    );
  }

  /**
   * Stores the face in the same document as the clock page.
   * The current preferences are read first so alarms and the look are kept.
   */
  saveClockFace(faceId: string): Observable<unknown> {
    return this.getHeaderWithToken().pipe(
      switchMap((headers) =>
        this._http.get<Record<string, unknown>>(this.API_URL + 'external/clock/preferences', { headers }).pipe(
          catchError(() => of(null)),
          switchMap((prefs) => {
            if (!prefs) {
              return of(null);
            }
            return this._http.put(this.API_URL + 'external/clock/preferences', { ...prefs, faceId }, { headers });
          })
        )
      )
    );
  }

  // ===================================================================
  // Deezer page — public catalog, 30-second previews only
  // Backend: /api/external/deezer/*
  // ===================================================================

  /** Cabinet style for this user. The same value is stored for TV, radio and Deezer. */
  getDeezerSkin(): Observable<string | null> {
    return this.getHeaderWithToken().pipe(
      switchMap((headers) =>
        this._http.get<{ skin: string }>(this.API_URL + 'external/deezer/skin', {
          headers,
          observe: 'response'
        }).pipe(
          map((res) => (res.status === 204 ? null : res.body?.skin || null))
        )
      )
    );
  }

  saveDeezerSkin(skin: string): Observable<{ skin: string }> {
    return this.getHeaderWithToken().pipe(
      switchMap((headers) =>
        this._http.put<{ skin: string }>(this.API_URL + 'external/deezer/skin', { skin }, { headers })
      )
    );
  }

  /** Page switches for this user. Null when the account has never saved them. */
  getDeezerSwitches(): Observable<DeezerPageSwitches | null> {
    return this.getHeaderWithToken().pipe(
      switchMap((headers) =>
        this._http.get<DeezerPageSwitches>(this.API_URL + 'external/deezer/switches', {
          headers,
          observe: 'response'
        }).pipe(
          map((res) => (res.status === 204 ? null : res.body))
        )
      )
    );
  }

  saveDeezerSwitches(switches: DeezerPageSwitches): Observable<DeezerPageSwitches> {
    return this.getHeaderWithToken().pipe(
      switchMap((headers) =>
        this._http.put<DeezerPageSwitches>(this.API_URL + 'external/deezer/switches', switches, { headers })
      )
    );
  }

  getDeezerGenres(): Observable<DeezerGenre[]> {
    return this._http.get<DeezerGenre[]>(this.API_URL + 'external/deezer/genres');
  }

  getDeezerChart(
    genreId: number,
    pages: { track: number; album: number; artist: number; playlist: number } = { track: 0, album: 0, artist: 0, playlist: 0 }
  ): Observable<DeezerChart> {
    const params = new HttpParams()
      .set('genre', String(genreId || 0))
      .set('trackIndex', String(pages.track || 0))
      .set('albumIndex', String(pages.album || 0))
      .set('artistIndex', String(pages.artist || 0))
      .set('playlistIndex', String(pages.playlist || 0));
    return this._http.get<DeezerChart>(this.API_URL + 'external/deezer/chart', { params });
  }

  getDeezerSearch(q: string, type: DeezerSearchType, index = 0): Observable<DeezerSearch> {
    const params = new HttpParams().set('q', q).set('type', type).set('index', String(index || 0));
    return this._http.get<DeezerSearch>(this.API_URL + 'external/deezer/search', { params });
  }

  getDeezerTrack(id: number, fresh = false): Observable<DeezerTrack> {
    let params = new HttpParams();
    if (fresh) {
      params = params.set('fresh', 'true');
    }
    return this._http.get<DeezerTrack>(this.API_URL + 'external/deezer/track/' + id, { params });
  }

  getDeezerAlbum(id: number, artistId = 0): Observable<DeezerAlbumPage> {
    let params = new HttpParams();
    if (artistId > 0) {
      params = params.set('artistId', String(artistId));
    }
    return this._http.get<DeezerAlbumPage>(this.API_URL + 'external/deezer/album/' + id, { params });
  }

  /** TheAudioDB biography and album description. Backend: /api/external/audiodb/dossier */
  getAudioDbDossier(artist: string, album: string, lang: string): Observable<AudioDbDossier> {
    let params = new HttpParams().set('artist', artist);
    if (album) {
      params = params.set('album', album);
    }
    if (lang) {
      params = params.set('lang', lang);
    }
    return this._http.get<AudioDbDossier>(this.API_URL + 'external/audiodb/dossier', { params });
  }

  /** MusicBrainz artist and release facts. Backend: /api/external/musicbrainz/dossier */
  getMusicBrainzDossier(artist: string, album: string): Observable<MusicBrainzDossier> {
    let params = new HttpParams().set('artist', artist);
    if (album) {
      params = params.set('album', album);
    }
    return this._http.get<MusicBrainzDossier>(this.API_URL + 'external/musicbrainz/dossier', { params });
  }

  /** Open-Meteo air quality. Backend: /api/external/weather/air-quality */
  getAirQuality(lat: number, lon: number): Observable<AirQuality> {
    const params = new HttpParams().set('lat', String(lat)).set('lon', String(lon));
    return this._http.get<AirQuality>(this.API_URL + 'external/weather/air-quality', { params });
  }

  /** Computed sunrise, sunset and day-length delta from −1 year to +1 year. */
  getSunDaySeries(lat: number, lon: number, alt: number | null, tz: string): Observable<SunDaySeries> {
    let params = new HttpParams()
      .set('lat', String(lat))
      .set('lon', String(lon))
      .set('tz', tz || 'Europe/Paris');
    if (alt != null && Number.isFinite(alt)) {
      params = params.set('alt', String(alt));
    }
    return this._http.get<SunDaySeries>(this.API_URL + 'sun-days/series', { params });
  }

  getDeezerArtist(id: number): Observable<DeezerArtistPage> {
    return this._http.get<DeezerArtistPage>(this.API_URL + 'external/deezer/artist/' + id);
  }

  /** Similar artists only. Does not load the artist's top tracks or albums. */
  getDeezerRelatedArtists(id: number): Observable<DeezerArtist[]> {
    return this._http.get<DeezerArtist[]>(this.API_URL + 'external/deezer/artist/' + id + '/related').pipe(
      catchError(() => this.getDeezerArtist(id).pipe(map((page) => page?.related || [])))
    );
  }

  getDeezerArtistAlbums(id: number): Observable<DeezerAlbum[]> {
    return this._http.get<DeezerAlbum[]>(this.API_URL + 'external/deezer/artist/' + id + '/albums');
  }

  getDeezerPlaylist(id: number): Observable<DeezerPlaylistPage> {
    return this._http.get<DeezerPlaylistPage>(this.API_URL + 'external/deezer/playlist/' + id);
  }

  /** Shared Deezer → YouTube clips stored in MongoDB (not per user). */
  getDeezerYoutubeLinkCount(): Observable<{ count: number }> {
    return this._http.get<{ count: number }>(this.API_URL + 'external/deezer/youtube-links/count');
  }

  /** Cached YouTube video ids for the tracks on screen. YouTube is queried only when search is true. */
  resolveDeezerYoutubeLinks(
    tracks: { id: number; artist: string; title: string; skipVideoId?: string; saveVideoId?: string; more?: boolean }[],
    search: boolean
  ): Observable<{ links: { id: number; videoId?: string; cached?: boolean; videoIds?: string[]; more?: boolean }[] }> {
    return this._http.post<{ links: { id: number; videoId?: string; cached?: boolean; videoIds?: string[]; more?: boolean }[] }>(
      this.API_URL + 'external/deezer/youtube-links',
      { tracks, search }
    );
  }

  /** Drops the stored YouTube list for one Deezer track, or one clip when videoId is set. */
  clearDeezerYoutubeLink(id: number, videoId?: string): Observable<{ removed: boolean }> {
    let params = new HttpParams();
    if (videoId) {
      params = params.set('videoId', videoId);
    }
    return this._http.delete<{ removed: boolean }>(this.API_URL + 'external/deezer/youtube-links/' + id, { params });
  }

  /** Stored YouTube ids for Deezer tracks already saved. Does not search YouTube. */
  getStoredDeezerYoutubeLinks(
    ids: number[]
  ): Observable<{ links: { id: number; videoId?: string; cached?: boolean; videoIds?: string[]; more?: boolean }[] }> {
    return this._http.post<{ links: { id: number; videoId?: string; cached?: boolean; videoIds?: string[]; more?: boolean }[] }>(
      this.API_URL + 'external/deezer/youtube-links/stored',
      { ids }
    );
  }

  /** GET/PUT /api/external/deezer/favorites — per authenticated user */
  getDeezerFavorites(): Observable<DeezerFavorites> {
    return this.getHeaderWithToken().pipe(
      switchMap((headers) =>
        this._http.get<DeezerFavorites>(this.API_URL + 'external/deezer/favorites', { headers })
      )
    );
  }

  saveDeezerFavorites(body: DeezerFavorites): Observable<DeezerFavorites> {
    return this.getHeaderWithToken().pipe(
      switchMap((headers) =>
        this._http.put<DeezerFavorites>(this.API_URL + 'external/deezer/favorites', body, { headers })
      )
    );
  }

  addDeezerFavorite(item: DeezerFavorite): Observable<DeezerFavorites> {
    return this.getHeaderWithToken().pipe(
      switchMap((headers) =>
        this._http.put<DeezerFavorites>(this.API_URL + 'external/deezer/favorites/item', item, { headers })
      )
    );
  }

  removeDeezerFavorite(id: number, kind: DeezerSearchType): Observable<DeezerFavorites> {
    const params = new HttpParams().set('id', String(id)).set('kind', kind);
    return this.getHeaderWithToken().pipe(
      switchMap((headers) =>
        this._http.delete<DeezerFavorites>(this.API_URL + 'external/deezer/favorites/item', {
          headers,
          params
        })
      )
    );
  }

  /** GET/POST /api/external/deezer/user-playlists — per authenticated user */
  getDeezerUserPlaylists(): Observable<DeezerUserPlaylists> {
    return this.getHeaderWithToken().pipe(
      switchMap((headers) =>
        this._http.get<DeezerUserPlaylists>(this.API_URL + 'external/deezer/user-playlists', { headers })
      )
    );
  }

  createDeezerUserPlaylist(name: string, track?: DeezerTrack, tracks?: DeezerTrack[]): Observable<DeezerUserPlaylists> {
    const body = tracks?.length ? { name, tracks } : (track ? { name, track } : { name });
    return this.getHeaderWithToken().pipe(
      switchMap((headers) =>
        this._http.post<DeezerUserPlaylists>(this.API_URL + 'external/deezer/user-playlists', body, { headers })
      )
    );
  }

  renameDeezerUserPlaylist(id: string, name: string): Observable<DeezerUserPlaylists> {
    return this.getHeaderWithToken().pipe(
      switchMap((headers) =>
        this._http.put<DeezerUserPlaylists>(
          this.API_URL + 'external/deezer/user-playlists/' + encodeURIComponent(id),
          { name },
          { headers }
        )
      )
    );
  }

  deleteDeezerUserPlaylist(id: string): Observable<DeezerUserPlaylists> {
    return this.getHeaderWithToken().pipe(
      switchMap((headers) =>
        this._http.delete<DeezerUserPlaylists>(
          this.API_URL + 'external/deezer/user-playlists/' + encodeURIComponent(id),
          { headers }
        )
      )
    );
  }

  addDeezerUserPlaylistTrack(id: string, track: DeezerTrack): Observable<DeezerUserPlaylists> {
    return this.getHeaderWithToken().pipe(
      switchMap((headers) =>
        this._http.put<DeezerUserPlaylists>(
          this.API_URL + 'external/deezer/user-playlists/' + encodeURIComponent(id) + '/tracks',
          track,
          { headers }
        )
      )
    );
  }

  removeDeezerUserPlaylistTrack(id: string, trackId: number): Observable<DeezerUserPlaylists> {
    return this.getHeaderWithToken().pipe(
      switchMap((headers) =>
        this._http.delete<DeezerUserPlaylists>(
          this.API_URL + 'external/deezer/user-playlists/' + encodeURIComponent(id) + '/tracks/' + trackId,
          { headers }
        )
      )
    );
  }

  reorderDeezerUserPlaylist(id: string, trackIds: number[]): Observable<DeezerUserPlaylists> {
    return this.getHeaderWithToken().pipe(
      switchMap((headers) =>
        this._http.put<DeezerUserPlaylists>(
          this.API_URL + 'external/deezer/user-playlists/' + encodeURIComponent(id) + '/order',
          { trackIds },
          { headers }
        )
      )
    );
  }

  /** GET/POST /api/external/deezer/concert — YouTube clips kept by the signed-in user */
  getDeezerConcert(): Observable<DeezerConcert> {
    return this.getHeaderWithToken().pipe(
      switchMap((headers) =>
        this._http.get<DeezerConcert>(this.API_URL + 'external/deezer/concert', { headers })
      )
    );
  }

  addDeezerConcertTrack(track: DeezerTrack, name: string, videoId?: string): Observable<DeezerConcert> {
    const body: { track: DeezerTrack; name: string; videoId?: string } = { track, name };
    const clip = (videoId || '').trim();
    if (clip) {
      body.videoId = clip;
    }
    return this.getHeaderWithToken().pipe(
      switchMap((headers) =>
        this._http.post<DeezerConcert>(this.API_URL + 'external/deezer/concert', body, { headers })
      )
    );
  }

  renameDeezerConcertTrack(id: string, name: string): Observable<DeezerConcert> {
    return this.getHeaderWithToken().pipe(
      switchMap((headers) =>
        this._http.put<DeezerConcert>(
          this.API_URL + 'external/deezer/concert/' + encodeURIComponent(id),
          { name },
          { headers }
        )
      )
    );
  }

  deleteDeezerConcertTrack(id: string): Observable<DeezerConcert> {
    return this.getHeaderWithToken().pipe(
      switchMap((headers) =>
        this._http.delete<DeezerConcert>(
          this.API_URL + 'external/deezer/concert/' + encodeURIComponent(id),
          { headers }
        )
      )
    );
  }

  /** YouTube poster through the PatTool proxy (the page never calls i.ytimg.com). */
  youtubeVideoThumbUrl(videoId: string | null | undefined): string {
    const id = (videoId || '').trim();
    if (!/^[a-zA-Z0-9_-]{11}$/.test(id)) {
      return '';
    }
    const raw = `https://i.ytimg.com/vi/${id}/mqdefault.jpg`;
    return this.API_URL + 'external/youtube/image?u=' + encodeURIComponent(raw);
  }

  // --- Book watcher (Open Library / Gutenberg / LibriVox / Archive / Google / Standard Ebooks) ---

  searchOpenLibraryBooks(
    q: string,
    limit: number = 20,
    offset: number = 0,
    language?: string,
    genre?: string,
    author?: string
  ): Observable<BookSearchPage> {
    let params = new HttpParams()
      .set('q', q || '')
      .set('limit', String(Math.max(1, Math.min(limit, 40))))
      .set('offset', String(Math.max(0, offset)));
    if (language) {
      params = params.set('language', language);
    }
    if (genre) {
      params = params.set('genre', genre);
    }
    if (author) {
      params = params.set('author', author);
    }
    return this._http.get<BookSearchPage>(this.API_URL + 'external/book/openlibrary/search', { params });
  }

  getOpenLibraryWork(key: string): Observable<BookItem> {
    const params = new HttpParams().set('key', key || '');
    return this._http.get<BookItem>(this.API_URL + 'external/book/openlibrary/work', { params });
  }

  searchGutenbergBooks(
    q: string,
    languages?: string,
    page: number = 1,
    genre?: string,
    author?: string
  ): Observable<BookSearchPage> {
    let params = new HttpParams()
      .set('q', q || '')
      .set('page', String(Math.max(1, page)));
    if (languages) {
      params = params.set('languages', languages);
    }
    if (genre) {
      params = params.set('genre', genre);
    }
    if (author) {
      params = params.set('author', author);
    }
    return this._http.get<BookSearchPage>(this.API_URL + 'external/book/gutenberg/search', { params });
  }

  getGutenbergBook(id: string | number): Observable<BookItem> {
    return this._http.get<BookItem>(
      this.API_URL + 'external/book/gutenberg/' + encodeURIComponent(String(id || ''))
    );
  }

  searchLibriVoxBooks(
    q: string,
    author?: string,
    limit: number = 25,
    offset: number = 0,
    genre?: string,
    language?: string
  ): Observable<BookSearchPage> {
    let params = new HttpParams()
      .set('q', q || '')
      .set('limit', String(Math.max(1, Math.min(limit, 50))))
      .set('offset', String(Math.max(0, offset)));
    if (author) {
      params = params.set('author', author);
    }
    if (genre) {
      params = params.set('genre', genre);
    }
    if (language) {
      params = params.set('language', language);
    }
    return this._http.get<BookSearchPage>(this.API_URL + 'external/book/librivox/search', { params });
  }

  getLibriVoxBook(id: string): Observable<BookItem> {
    return this._http.get<BookItem>(
      this.API_URL + 'external/book/librivox/' + encodeURIComponent(id || '')
    );
  }

  searchArchiveBooks(
    q: string,
    limit: number = 20,
    offset: number = 0,
    language?: string,
    genre?: string,
    author?: string
  ): Observable<BookSearchPage> {
    let params = new HttpParams()
      .set('q', q || '')
      .set('limit', String(Math.max(1, Math.min(limit, 40))))
      .set('offset', String(Math.max(0, offset)));
    if (language) {
      params = params.set('language', language);
    }
    if (genre) {
      params = params.set('genre', genre);
    }
    if (author) {
      params = params.set('author', author);
    }
    return this._http.get<BookSearchPage>(this.API_URL + 'external/book/archive/search', { params });
  }

  getArchiveBook(id: string): Observable<BookItem> {
    return this._http.get<BookItem>(
      this.API_URL + 'external/book/archive/' + encodeURIComponent(id || '')
    );
  }

  /** GET /api/external/archive/mediatypes */
  getArchiveMediatypes(): Observable<{ mediatypes: ArchiveCodeLabel[] }> {
    return this._http.get<{ mediatypes: ArchiveCodeLabel[] }>(
      this.API_URL + 'external/archive/mediatypes'
    );
  }

  /** GET /api/external/archive/sorts */
  getArchiveSorts(): Observable<{ sorts: ArchiveCodeLabel[] }> {
    return this._http.get<{ sorts: ArchiveCodeLabel[] }>(this.API_URL + 'external/archive/sorts');
  }

  /** GET /api/external/archive/sections?mediatype= */
  getArchiveSections(mediatype: string): Observable<{
    mediatype: string;
    sections: ArchiveCodeLabel[];
  }> {
    const params = new HttpParams().set('mediatype', mediatype || 'all');
    return this._http.get<{ mediatype: string; sections: ArchiveCodeLabel[] }>(
      this.API_URL + 'external/archive/sections',
      { params }
    );
  }

  /** GET /api/external/archive/search */
  searchArchiveOrg(options?: {
    mediatype?: string;
    section?: string;
    q?: string;
    creator?: string;
    language?: string;
    country?: string;
    sort?: string;
    page?: number;
  }): Observable<ArchiveSearchPage> {
    let params = new HttpParams()
      .set('mediatype', options?.mediatype || 'all')
      .set('page', String(options?.page && options.page > 0 ? options.page : 1));
    const section = (options?.section || '').trim();
    if (section) {
      params = params.set('section', section);
    }
    const q = (options?.q || '').trim();
    if (q) {
      params = params.set('q', q);
    }
    const creator = (options?.creator || '').trim();
    if (creator) {
      params = params.set('creator', creator);
    }
    const language = (options?.language || '').trim();
    if (language) {
      params = params.set('language', language);
    }
    const country = (options?.country || '').trim();
    if (country) {
      params = params.set('country', country);
    }
    const sort = (options?.sort || '').trim();
    if (sort) {
      params = params.set('sort', sort);
    }
    return this._http.get<ArchiveSearchPage>(this.API_URL + 'external/archive/search', { params });
  }

  /** GET /api/external/archive/catalog-cache/status */
  getArchiveCatalogCacheStatus(): Observable<ArchiveCatalogCacheStatus> {
    return this._http.get<ArchiveCatalogCacheStatus>(this.API_URL + 'external/archive/catalog-cache/status');
  }

  /** POST /api/external/archive/catalog-cache/refresh — rebuild browse catalogue from archive.org */
  refreshArchiveCatalogCache(force = true): Observable<ArchiveCatalogCacheStatus & { accepted?: boolean }> {
    const q = force ? '?force=true' : '?force=false';
    return this._http.post<ArchiveCatalogCacheStatus & { accepted?: boolean }>(
      this.API_URL + 'external/archive/catalog-cache/refresh' + q,
      {}
    );
  }

  /** GET /api/external/archive/item/{identifier} */
  getArchiveOrgItem(identifier: string): Observable<ArchiveItemDetail> {
    return this._http.get<ArchiveItemDetail>(
      this.API_URL + 'external/archive/item/' + encodeURIComponent(identifier || '')
    );
  }

  /** GET /api/external/archive/recent — JWT required, last 10 selections. */
  getArchiveRecent(): Observable<ArchiveRecent> {
    return this.getHeaderWithToken().pipe(
      switchMap((headers) =>
        this._http.get<ArchiveRecent>(this.API_URL + 'external/archive/recent', { headers })
      )
    );
  }

  /** PUT replace full recent list. */
  saveArchiveRecent(body: ArchiveRecent): Observable<ArchiveRecent> {
    return this.getHeaderWithToken().pipe(
      switchMap((headers) =>
        this._http.put<ArchiveRecent>(this.API_URL + 'external/archive/recent', body, { headers })
      )
    );
  }

  /** PUT touch one item (MRU front, max 10). */
  touchArchiveRecentItem(item: ArchiveItem): Observable<ArchiveRecent> {
    return this.getHeaderWithToken().pipe(
      switchMap((headers) =>
        this._http.put<ArchiveRecent>(this.API_URL + 'external/archive/recent/item', item, { headers })
      )
    );
  }

  /** DELETE remove one recent item by identifier. */
  removeArchiveRecentItem(identifier: string): Observable<ArchiveRecent> {
    const params = new HttpParams().set('identifier', identifier || '');
    return this.getHeaderWithToken().pipe(
      switchMap((headers) =>
        this._http.delete<ArchiveRecent>(this.API_URL + 'external/archive/recent/item', {
          headers,
          params
        })
      )
    );
  }

  /** GET /api/external/archive/audio-collections — public; send JWT when logged in for ownedByMe. */
  listArchiveAudioCollections(): Observable<ArchiveAudioCollection[]> {
    const url = this.API_URL + 'external/archive/audio-collections';
    if (this._keycloakService.isLoggedIn()) {
      return this.getHeaderWithToken().pipe(
        switchMap((headers) => this._http.get<ArchiveAudioCollection[]>(url, { headers }))
      );
    }
    return this._http.get<ArchiveAudioCollection[]>(url);
  }

  /** GET /api/external/archive/audio-collections/{id} */
  getArchiveAudioCollection(id: string): Observable<ArchiveAudioCollection> {
    const url = this.API_URL + 'external/archive/audio-collections/' + encodeURIComponent(id || '');
    if (this._keycloakService.isLoggedIn()) {
      return this.getHeaderWithToken().pipe(
        switchMap((headers) => this._http.get<ArchiveAudioCollection>(url, { headers }))
      );
    }
    return this._http.get<ArchiveAudioCollection>(url);
  }

  /** POST create a new audio collection (owner = current user). */
  createArchiveAudioCollection(body: {
    name: string;
    description?: string;
  }): Observable<ArchiveAudioCollection> {
    return this.getHeaderWithToken().pipe(
      switchMap((headers) =>
        this._http.post<ArchiveAudioCollection>(
          this.API_URL + 'external/archive/audio-collections',
          body,
          { headers }
        )
      )
    );
  }

  /** PUT rename / update collection metadata (owner only). */
  updateArchiveAudioCollection(
    id: string,
    body: { name: string; description?: string }
  ): Observable<ArchiveAudioCollection> {
    return this.getHeaderWithToken().pipe(
      switchMap((headers) =>
        this._http.put<ArchiveAudioCollection>(
          this.API_URL + 'external/archive/audio-collections/' + encodeURIComponent(id || ''),
          body,
          { headers }
        )
      )
    );
  }

  /** DELETE collection (owner only). */
  deleteArchiveAudioCollection(id: string): Observable<void> {
    return this.getHeaderWithToken().pipe(
      switchMap((headers) =>
        this._http.delete<void>(
          this.API_URL + 'external/archive/audio-collections/' + encodeURIComponent(id || ''),
          { headers }
        )
      )
    );
  }

  /** PUT add one audio item to a collection (owner only). */
  addArchiveAudioCollectionItem(collectionId: string, item: ArchiveItem): Observable<ArchiveAudioCollection> {
    return this.getHeaderWithToken().pipe(
      switchMap((headers) =>
        this._http.put<ArchiveAudioCollection>(
          this.API_URL +
            'external/archive/audio-collections/' +
            encodeURIComponent(collectionId || '') +
            '/items',
          item,
          { headers }
        )
      )
    );
  }

  /** DELETE remove one item from a collection (owner only). */
  removeArchiveAudioCollectionItem(
    collectionId: string,
    identifier: string
  ): Observable<ArchiveAudioCollection> {
    const params = new HttpParams().set('identifier', identifier || '');
    return this.getHeaderWithToken().pipe(
      switchMap((headers) =>
        this._http.delete<ArchiveAudioCollection>(
          this.API_URL +
            'external/archive/audio-collections/' +
            encodeURIComponent(collectionId || '') +
            '/items',
          { headers, params }
        )
      )
    );
  }

  /** GET /api/external/archive/resolve/{identifier} */
  resolveArchiveOrgItem(
    identifier: string,
    fresh = false
  ): Observable<{
    identifier: string;
    streamUrl: string;
    playKind?: string;
    mediatype?: string;
    title?: string;
    progressive: boolean;
    expiresAtEpoch: number;
  }> {
    let params = new HttpParams();
    if (fresh) {
      params = params.set('fresh', 'true');
    }
    return this._http.get<{
      identifier: string;
      streamUrl: string;
      playKind?: string;
      mediatype?: string;
      title?: string;
      progressive: boolean;
      expiresAtEpoch: number;
    }>(this.API_URL + 'external/archive/resolve/' + encodeURIComponent(identifier || ''), {
      params
    });
  }

  /** GET /api/external/archive/wayback/available?url= */
  getWaybackAvailable(url: string): Observable<WaybackAvailable> {
    const params = new HttpParams().set('url', url || '');
    return this._http.get<WaybackAvailable>(this.API_URL + 'external/archive/wayback/available', {
      params
    });
  }

  /** GET /api/external/archive/wayback/cdx?url=&limit= */
  getWaybackCdx(url: string, limit = 20): Observable<WaybackCdxResult> {
    const params = new HttpParams()
      .set('url', url || '')
      .set('limit', String(Math.max(1, Math.min(limit, 50))));
    return this._http.get<WaybackCdxResult>(this.API_URL + 'external/archive/wayback/cdx', {
      params
    });
  }

  /** GET /api/external/webcam/status */
  getWebcamStatus(): Observable<{ configured: boolean; provider?: string; docs?: string; keys?: string }> {
    return this._http.get<{ configured: boolean; provider?: string; docs?: string; keys?: string }>(
      this.API_URL + 'external/webcam/status'
    );
  }

  /** GET /api/external/webcam/continents?lang= */
  getWebcamContinents(lang = 'en'): Observable<{ continents: WebcamCodeLabel[]; configured?: boolean }> {
    return this._http.get<{ continents: WebcamCodeLabel[]; configured?: boolean }>(
      this.API_URL + 'external/webcam/continents',
      { params: new HttpParams().set('lang', lang || 'en') }
    );
  }

  /** GET /api/external/webcam/countries?lang= */
  getWebcamCountries(lang = 'en'): Observable<{ countries: WebcamCodeLabel[]; configured?: boolean }> {
    return this._http.get<{ countries: WebcamCodeLabel[]; configured?: boolean }>(
      this.API_URL + 'external/webcam/countries',
      { params: new HttpParams().set('lang', lang || 'en') }
    );
  }

  /** GET /api/external/webcam/categories?lang= */
  getWebcamCategories(lang = 'en'): Observable<{ categories: WebcamCodeLabel[]; configured?: boolean }> {
    return this._http.get<{ categories: WebcamCodeLabel[]; configured?: boolean }>(
      this.API_URL + 'external/webcam/categories',
      { params: new HttpParams().set('lang', lang || 'en') }
    );
  }

  /** GET /api/external/webcam/webcams */
  searchWebcams(opts: {
    countries?: string;
    continents?: string;
    categories?: string;
    nearby?: string;
    q?: string;
    sortKey?: string;
    sortDirection?: string;
    limit?: number;
    offset?: number;
    lang?: string;
  } = {}): Observable<WebcamSearchPage> {
    let params = new HttpParams()
      .set('limit', String(Math.max(1, Math.min(opts.limit ?? 24, 50))))
      .set('offset', String(Math.max(0, opts.offset ?? 0)))
      .set('lang', opts.lang || 'en')
      .set('sortKey', opts.sortKey || 'popularity')
      .set('sortDirection', opts.sortDirection || 'desc');
    if (opts.countries) {
      params = params.set('countries', opts.countries);
    }
    if (opts.continents) {
      params = params.set('continents', opts.continents);
    }
    if (opts.categories) {
      params = params.set('categories', opts.categories);
    }
    if (opts.nearby) {
      params = params.set('nearby', opts.nearby);
    }
    if (opts.q && opts.q.trim()) {
      params = params.set('q', opts.q.trim());
    }
    return this._http.get<WebcamSearchPage>(this.API_URL + 'external/webcam/webcams', { params });
  }

  /** GET /api/external/webcam/webcams/{id} */
  getWebcam(id: string, lang = 'en'): Observable<WebcamItem> {
    return this._http.get<WebcamItem>(
      this.API_URL + 'external/webcam/webcams/' + encodeURIComponent(id || ''),
      { params: new HttpParams().set('lang', lang || 'en') }
    );
  }

  /** GET /api/external/webcam/last — JWT required, per-user last opened webcam. */
  getWebcamLast(): Observable<WebcamItem | null> {
    return this.webcamAuthHeaders().pipe(
      switchMap((headers) =>
        this._http.get<WebcamItem>(this.API_URL + 'external/webcam/last', {
          headers,
          observe: 'response'
        }).pipe(map((res) => (res.status === 204 ? null : res.body || null)))
      )
    );
  }

  /** PUT persist last opened webcam for the current user. */
  saveWebcamLast(webcam: WebcamItem): Observable<WebcamItem> {
    return this.webcamAuthHeaders().pipe(
      switchMap((headers) =>
        this._http.put<WebcamItem>(this.API_URL + 'external/webcam/last', webcam, { headers })
      )
    );
  }

  /** GET /api/external/webcam/favorites — JWT required, per-user list. */
  getWebcamFavorites(): Observable<WebcamFavorites> {
    return this.webcamAuthHeaders().pipe(
      switchMap((headers) =>
        this._http.get<WebcamFavorites>(this.API_URL + 'external/webcam/favorites', { headers })
      )
    );
  }

  /** PUT add one favorite webcam. */
  addWebcamFavorite(webcam: WebcamItem): Observable<WebcamFavorites> {
    return this.webcamAuthHeaders().pipe(
      switchMap((headers) =>
        this._http.put<WebcamFavorites>(this.API_URL + 'external/webcam/favorites/item', webcam, {
          headers
        })
      )
    );
  }

  /** DELETE remove one favorite by webcam id (optional provider). */
  removeWebcamFavorite(webcamId: string, provider?: string): Observable<WebcamFavorites> {
    let params = new HttpParams().set('id', webcamId || '');
    if (provider) {
      params = params.set('provider', provider);
    }
    return this.webcamAuthHeaders().pipe(
      switchMap((headers) =>
        this._http.delete<WebcamFavorites>(this.API_URL + 'external/webcam/favorites/item', {
          headers,
          params
        })
      )
    );
  }

  /** GET /api/external/webcam/traffic/status */
  getWebcamTrafficStatus(): Observable<{ configured: boolean; provider?: string; docs?: string; keys?: string }> {
    return this._http.get<{ configured: boolean; provider?: string; docs?: string; keys?: string }>(
      this.API_URL + 'external/webcam/traffic/status'
    );
  }

  /** GET /api/external/webcam/traffic/jurisdictions */
  getWebcamTrafficJurisdictions(): Observable<{ jurisdictions: WebcamCodeLabel[]; configured?: boolean }> {
    return this._http.get<{ jurisdictions: WebcamCodeLabel[]; configured?: boolean }>(
      this.API_URL + 'external/webcam/traffic/jurisdictions'
    );
  }

  /** GET /api/external/webcam/traffic/cameras */
  searchWebcamTraffic(opts: {
    jurisdiction?: string;
    nearby?: string;
    q?: string;
    hasVideo?: boolean;
    limit?: number;
    offset?: number;
  } = {}): Observable<WebcamSearchPage> {
    let params = new HttpParams()
      .set('limit', String(Math.max(1, Math.min(opts.limit ?? 24, 50))))
      .set('offset', String(Math.max(0, opts.offset ?? 0)))
      .set('hasVideo', opts.hasVideo ? 'true' : 'false');
    if (opts.jurisdiction) {
      params = params.set('jurisdiction', opts.jurisdiction);
    }
    if (opts.nearby) {
      params = params.set('nearby', opts.nearby);
    }
    if (opts.q && opts.q.trim()) {
      params = params.set('q', opts.q.trim());
    }
    return this._http.get<WebcamSearchPage>(this.API_URL + 'external/webcam/traffic/cameras', { params });
  }

  /** GET /api/external/webcam/traffic/cameras/{id} */
  getWebcamTraffic(id: string): Observable<WebcamItem> {
    return this._http.get<WebcamItem>(
      this.API_URL + 'external/webcam/traffic/cameras/' + encodeURIComponent(id || '')
    );
  }

  /** GET /api/external/webcam/europe/status */
  getWebcamEuropeStatus(): Observable<{ configured: boolean; provider?: string; docs?: string; keys?: string }> {
    return this._http.get<{ configured: boolean; provider?: string; docs?: string; keys?: string }>(
      this.API_URL + 'external/webcam/europe/status'
    );
  }

  /** GET /api/external/webcam/europe/jurisdictions */
  getWebcamEuropeJurisdictions(): Observable<{ jurisdictions: WebcamCodeLabel[]; configured?: boolean }> {
    return this._http.get<{ jurisdictions: WebcamCodeLabel[]; configured?: boolean }>(
      this.API_URL + 'external/webcam/europe/jurisdictions'
    );
  }

  /** GET /api/external/webcam/europe/cameras */
  searchWebcamEurope(opts: {
    jurisdiction?: string;
    nearby?: string;
    q?: string;
    hasVideo?: boolean;
    limit?: number;
    offset?: number;
  } = {}): Observable<WebcamSearchPage> {
    let params = new HttpParams()
      .set('limit', String(Math.max(1, Math.min(opts.limit ?? 24, 50))))
      .set('offset', String(Math.max(0, opts.offset ?? 0)))
      .set('hasVideo', opts.hasVideo ? 'true' : 'false');
    if (opts.jurisdiction) {
      params = params.set('jurisdiction', opts.jurisdiction);
    }
    if (opts.nearby) {
      params = params.set('nearby', opts.nearby);
    }
    if (opts.q && opts.q.trim()) {
      params = params.set('q', opts.q.trim());
    }
    return this._http.get<WebcamSearchPage>(this.API_URL + 'external/webcam/europe/cameras', { params });
  }

  /** GET /api/external/webcam/europe/cameras/{id} */
  getWebcamEurope(id: string): Observable<WebcamItem> {
    return this._http.get<WebcamItem>(
      this.API_URL + 'external/webcam/europe/cameras/' + encodeURIComponent(id || '')
    );
  }

  searchGoogleBooks(
    q: string,
    limit: number = 20,
    offset: number = 0,
    language?: string,
    genre?: string,
    author?: string
  ): Observable<BookSearchPage> {
    let params = new HttpParams()
      .set('q', q || '')
      .set('limit', String(Math.max(1, Math.min(limit, 40))))
      .set('offset', String(Math.max(0, offset)));
    if (language) {
      params = params.set('language', language);
    }
    if (genre) {
      params = params.set('genre', genre);
    }
    if (author) {
      params = params.set('author', author);
    }
    return this._http.get<BookSearchPage>(this.API_URL + 'external/book/google/search', { params });
  }

  getGoogleBook(id: string): Observable<BookItem> {
    return this._http.get<BookItem>(
      this.API_URL + 'external/book/google/' + encodeURIComponent(id || '')
    );
  }

  searchStandardEbooks(
    q: string,
    limit: number = 20,
    offset: number = 0,
    genre?: string,
    author?: string,
    language?: string
  ): Observable<BookSearchPage> {
    let params = new HttpParams()
      .set('q', q || '')
      .set('limit', String(Math.max(1, Math.min(limit, 40))))
      .set('offset', String(Math.max(0, offset)));
    if (genre) {
      params = params.set('genre', genre);
    }
    if (author) {
      params = params.set('author', author);
    }
    if (language) {
      params = params.set('language', language);
    }
    return this._http.get<BookSearchPage>(this.API_URL + 'external/book/standardebooks/search', { params });
  }

  getStandardEbook(key: string): Observable<BookItem> {
    const params = new HttpParams().set('key', key || '');
    return this._http.get<BookItem>(this.API_URL + 'external/book/standardebooks/work', { params });
  }

  /** Proxied book text/HTML URL (Base64-URL path segment). */
  bookContentProxyUrl(contentUrl: string): string {
    return this.API_URL + 'external/book/content/' + this.encodeUrlPathSegment(contentUrl);
  }

  /** Proxied LibriVox / audiobook stream URL. */
  bookStreamProxyUrl(streamUrl: string): string {
    return this.API_URL + 'external/book/stream/' + this.encodeUrlPathSegment(streamUrl);
  }

  private encodeUrlPathSegment(url: string): string {
    const bytes = new TextEncoder().encode(url);
    let binary = '';
    for (let i = 0; i < bytes.length; i++) {
      binary += String.fromCharCode(bytes[i]);
    }
    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  /** GET last visited app page — JWT required, per-user. 204 when none. */
  getAppLastRoute(): Observable<string | null> {
    return this.getHeaderWithToken().pipe(
      switchMap((headers) =>
        this._http.get<{ route?: string }>(this.API_URL + 'external/app/last-route', {
          headers,
          observe: 'response'
        }).pipe(
          map((res) => {
            if (res.status === 204 || !res.body) {
              return null;
            }
            const route = typeof res.body.route === 'string' ? res.body.route.trim() : '';
            return route || null;
          })
        )
      )
    );
  }

  /** PUT persist last visited app page for the current user. */
  saveAppLastRoute(route: string): Observable<{ route: string }> {
    return this.getHeaderWithToken().pipe(
      switchMap((headers) =>
        this._http.put<{ route: string }>(
          this.API_URL + 'external/app/last-route',
          { route },
          { headers }
        )
      )
    );
  }

  /** GET appParameters rows owned by the current user. includeMissing adds known keys not stored yet. */
  getUserAppParameters(
    owner?: 'all' | 'sub' | 'username' | string,
    includeMissing = false
  ): Observable<UserAppParameter[]> {
    let params: HttpParams | undefined;
    if (owner && owner !== 'all') {
      params = (params ?? new HttpParams()).set('owner', owner);
    }
    if (includeMissing) {
      params = (params ?? new HttpParams()).set('includeMissing', 'true');
    }
    return this.getHeaderWithToken().pipe(
      switchMap((headers) =>
        this._http.get<UserAppParameter[]>(this.API_URL + 'external/app/user-parameters', {
          headers,
          params
        })
      )
    );
  }

  // ===================================================================
  // Loto — archives (scraping LesBonsNumeros côté serveur)
  // ===================================================================

  /** Tirages en base (GET public). */
  getLotoDraws(): Observable<LotoDrawRow[]> {
    return this._http.get<LotoDrawRow[]>(this.API_URL + 'loto/draws');
  }

  /** Import avec plage yyyy-MM (corps JSON, JWT admin). */
  syncLotoArchive(body: LotoSyncRequest): Observable<LotoSyncResult> {
    return this.getHeaderWithToken().pipe(
      switchMap((headers) =>
        this._http.post<LotoSyncResult>(this.API_URL + 'loto/sync', body, { headers })
      )
    );
  }

  /** Correction de la date de tirage (Mongo), JWT admin. */
  patchLotoDrawDate(body: LotoDrawDatePatch): Observable<LotoDrawRow> {
    return this.getHeaderWithToken().pipe(
      switchMap((headers) =>
        this._http.patch<LotoDrawRow>(this.API_URL + 'loto/draws', body, { headers })
      )
    );
  }

  // ===================================================================
  // EuroMillions — CSV import côté serveur (répertoire configuré)
  // ===================================================================

  getEuromillionsDraws(): Observable<EuromillionsDrawRow[]> {
    return this._http.get<EuromillionsDrawRow[]>(this.API_URL + 'euromillions/draws');
  }

  /** GET /api/euromillions/client-settings — date min assistant (Mongo appParameters sinon application.properties). */
  getEuromillionsClientSettings(): Observable<EuromillionsClientSettings> {
    return this._http.get<EuromillionsClientSettings>(this.API_URL + 'euromillions/client-settings');
  }

  /** PATCH /api/euromillions/client-settings — persiste euromillions.ai.min-draw-date (JWT admin). */
  patchEuromillionsClientSettings(body: EuromillionsClientSettingsPatch): Observable<EuromillionsClientSettings> {
    return this.getHeaderWithToken().pipe(
      switchMap((headers) =>
        this._http.patch<EuromillionsClientSettings>(
          this.API_URL + 'euromillions/client-settings',
          body,
          { headers }
        )
      )
    );
  }

  /** ZIP fdj.fr (archive février 2020+) → dossier configuré puis import Mongo (JWT admin). */
  fetchEuromillionsFdjArchiveAndImport(): Observable<EuromillionsSyncResult> {
    return this.getHeaderWithToken().pipe(
      switchMap((headers) =>
        this._http.post<EuromillionsSyncResult>(
          this.API_URL + 'euromillions/fdj-archive/import',
          {},
          { headers }
        )
      )
    );
  }

  patchEuromillionsDrawDate(body: EuromillionsDrawDatePatch): Observable<EuromillionsDrawRow> {
    return this.getHeaderWithToken().pipe(
      switchMap((headers) =>
        this._http.patch<EuromillionsDrawRow>(this.API_URL + 'euromillions/draws', body, { headers })
      )
    );
  }

  /** Liens optionnels (scanner interne, runbook) — JWT ; configurés dans pat.security-awareness.* */
  getSecurityAwarenessLinks(): Observable<SecurityAwarenessLinksDto> {
    return this.getHeaderWithToken().pipe(
      switchMap((headers) =>
        this._http.get<SecurityAwarenessLinksDto>(this.API_URL + 'config/security-awareness-links', {
          headers
        })
      )
    );
  }

  /** Sonde HTTP — JWT ; champ optionnel {@code includeActiveChecks} côté corps JSON. */
  passiveSiteProbe(body: PassiveProbeRequest): Observable<PassiveProbeResponse> {
    return this.getHeaderWithToken().pipe(
      switchMap((headers) =>
        this._http.post<PassiveProbeResponse>(this.API_URL + 'security-scan/passive-probe', body, { headers })
      )
    );
  }

  getTmdbTrending(media: string, window: string, lang: string, page: number): Observable<TmdbPage> {
    const params = new HttpParams()
      .set('media', media)
      .set('window', window)
      .set('lang', lang)
      .set('page', String(page));
    return this._http.get<TmdbPage>(this.API_URL + 'external/tmdb/trending', { params });
  }

  searchTmdb(query: string, media: string, lang: string, page: number): Observable<TmdbPage> {
    const params = new HttpParams()
      .set('q', query)
      .set('media', media)
      .set('lang', lang)
      .set('page', String(page));
    return this._http.get<TmdbPage>(this.API_URL + 'external/tmdb/search', { params });
  }

  discoverTmdb(options: TmdbDiscoverOptions): Observable<TmdbPage> {
    let params = new HttpParams()
      .set('media', options.media)
      .set('sort', options.sort)
      .set('lang', options.lang)
      .set('page', String(options.page));
    if (options.genre) {
      params = params.set('genre', String(options.genre));
    }
    if (options.year) {
      params = params.set('year', String(options.year));
    }
    if (options.actor) {
      params = params.set('actor', options.actor);
    }
    if (options.producer) {
      params = params.set('producer', options.producer);
    }
    if (options.director) {
      params = params.set('director', options.director);
    }
    return this._http.get<TmdbPage>(this.API_URL + 'external/tmdb/discover', { params });
  }

  getTmdbGenres(media: string, lang: string): Observable<TmdbGenres> {
    const params = new HttpParams().set('media', media).set('lang', lang);
    return this._http.get<TmdbGenres>(this.API_URL + 'external/tmdb/genres', { params });
  }

  getTmdbDetail(media: string, id: number, lang: string, country?: string): Observable<TmdbDetail> {
    let params = new HttpParams()
      .set('media', media)
      .set('id', String(id))
      .set('lang', lang);
    if (country) {
      params = params.set('country', country);
    }
    return this._http.get<TmdbDetail>(this.API_URL + 'external/tmdb/detail', { params });
  }

  /** GET /api/admin/pattool-parameters — read-only application.properties snapshot (admin). */
  getPatToolParameters(): Observable<PatToolParametersResponse> {
    return this.getHeaderWithToken().pipe(
      switchMap((headers) =>
        this._http.get<PatToolParametersResponse>(this.API_URL + 'admin/pattool-parameters', { headers })
      )
    );
  }
}

/** GET /api/admin/pattool-parameters */
export interface PatToolParameterItem {
  key: string;
  value: string;
  description: string;
  /** application_properties | environment | mongodb | code_default | required | not_configured */
  origin: string;
  /** Java @Value fallback when defined in code */
  codeDefault?: string | null;
  sensitive: boolean;
  /** Plain-text hint from Java source analysis when curated i18n is missing */
  descriptionInferred?: string | null;
}

export interface PatToolParameterSection {
  id: string;
  labelKey: string;
  items: PatToolParameterItem[];
}

export interface PatToolParametersResponse {
  sections: PatToolParameterSection[];
  totalItems?: number;
}

/** POST /api/security-scan/passive-probe */
export interface PassiveProbeRequest {
  targetUrl: string;
  authorizationConfirmed: boolean;
  includeActiveChecks?: boolean;
}

export interface PassiveProbeResponse {
  requestedUrl: string;
  finalUrl: string | null;
  statusCode: number | null;
  checks: PassiveCheckRow[];
}

export interface PassiveCheckRow {
  id: string;
  severity: string;
  detail?: string | null;
}

/** GET /api/config/security-awareness-links */
export interface SecurityAwarenessLinksDto {
  scannerDashboardUrl?: string | null;
  internalRunbookUrl?: string | null;
}

/** Frankfurter /latest and /historical response shape. */
export interface FrankfurterRates {
  amount: number;
  base: string;
  date: string;
  rates: { [currency: string]: number };
}

/** Frankfurter /timeseries response shape. */
export interface FrankfurterTimeseries {
  amount: number;
  base: string;
  start_date: string;
  end_date: string;
  rates: { [isoDate: string]: { [currency: string]: number } };
}

/** IANA zone entry from /api/external/timezone/zones. */
export interface TimezoneZone {
  id: string;
  abbreviation: string;
  offset: string;
  offsetSeconds: number;
  label: string;
}

/** Date-time in a specific zone. */
export interface TimezoneInstant {
  dateTime: string;
  zone: string;
  abbreviation: string;
  iso: string;
  offset: string;
  dayDifference?: number | null;
}

/** Conversion result from /api/external/timezone/convert. */
export interface TimezoneConvertResponse {
  input: TimezoneInstant;
  outputs: TimezoneInstant[];
  instantUtc: string;
}

/** OpenRouteService travel profile. */
export type OpenRouteProfile = 'driving-car' | 'cycling-regular' | 'foot-walking';

/** GET/PUT /api/external/gps/follow-preferences */
export interface GpsFollowPreference {
  followUser: boolean;
}

/** GET/PUT /api/external/gps/slope-scale */
export interface GpsSlopeScalePreference {
  slopeCoef: number;
}

/** Place point for a saved GPS itinerary. */
export interface GpsItineraryPlace {
  lat: number;
  lon: number;
  label?: string;
}

/** Payload to create a GPS itinerary on the server. */
export interface GpsItineraryWrite {
  profile: OpenRouteProfile;
  from: GpsItineraryPlace;
  to: GpsItineraryPlace;
  vias?: GpsItineraryPlace[];
  distanceMeters?: number;
  durationSeconds?: number;
  ascentMeters?: number;
  descentMeters?: number;
  coordinates?: number[][];
}

/** One recorded GPS sample from the Monde GPS follow page. */
export interface GpsFollowPoint {
  clientPointId?: string;
  lat: number;
  lon: number;
  eleM?: number | null;
  timeMs?: number | null;
  speedKmh?: number | null;
  accuracyM?: number | null;
  slopePct?: number | null;
  gapBefore?: boolean;
}

/** Payload sent by the frontend (IndexedDB queue) when the network is back. */
export interface GpsFollowSessionSync {
  id?: string;
  clientSessionId: string;
  title?: string;
  sourceType?: 'import' | 'file' | 'session';
  sourceFileId?: string | null;
  sourceFileName?: string | null;
  status?: 'idle' | 'recording' | 'paused' | 'finished';
  plannedTrack?: number[][];
  plannedDistanceM?: number | null;
  plannedAscentM?: number | null;
  plannedDescentM?: number | null;
  recordedPoints?: GpsFollowPoint[];
  doneM?: number | null;
  remainingM?: number | null;
  ascentDoneM?: number | null;
  descentDoneM?: number | null;
  durationSec?: number | null;
  startedAt?: string | null;
  finishedAt?: string | null;
  linkedActivityIds?: string[] | null;
}

/** Activity linked to a saved GPS outing. */
export interface GpsLinkedActivity {
  id: string;
  title?: string;
  beginEventDate?: string | null;
}

/** Saved GPS follow session (planned track + recorded samples). */
export interface GpsFollowSession extends GpsFollowSessionSync {
  id?: string;
  ownerMemberId?: string;
  ownerUsername?: string;
  recordedPointCount?: number;
  createdAt?: string;
  updatedAt?: string;
  linkedActivities?: GpsLinkedActivity[];
}

/** Saved GPS itinerary (mine or shared with me). */
export interface GpsItinerary {
  id: string;
  ownerMemberId?: string;
  ownerUsername?: string;
  profile: OpenRouteProfile;
  from: GpsItineraryPlace;
  to: GpsItineraryPlace;
  vias?: GpsItineraryPlace[];
  distanceMeters?: number;
  durationSeconds?: number;
  ascentMeters?: number;
  descentMeters?: number;
  coordinates?: number[][];
  sharedWithMemberIds?: string[];
  sharedWithUsernames?: string[];
  createdAt?: string;
  updatedAt?: string;
  sharedWithMe?: boolean;
}

/** One turn-by-turn step from /api/external/openroute/directions. */
export interface OpenRouteStep {
  instruction?: string;
  name?: string;
  distanceMeters?: number;
  durationSeconds?: number;
  type?: number;
}

/** One share in an OpenRouteService extras summary. */
export interface OpenRouteExtraItem {
  value?: number;
  distanceMeters?: number;
  amountPercent?: number;
}

/** Group of extras (surface, waytypes, steepness, …). */
export interface OpenRouteExtraGroup {
  key?: string;
  items?: OpenRouteExtraItem[];
}

/** Normalized directions from OpenRouteService (coordinates are [lat, lon] or [lat, lon, elevation]). */
export interface OpenRouteDirections {
  profile?: string;
  distanceMeters?: number;
  durationSeconds?: number;
  ascentMeters?: number;
  descentMeters?: number;
  avgSpeedKmh?: number;
  elevationStartMeters?: number;
  elevationEndMeters?: number;
  elevationMinMeters?: number;
  elevationMaxMeters?: number;
  pointCount?: number;
  segmentCount?: number;
  stepCount?: number;
  bbox?: number[];
  warnings?: string[];
  extras?: OpenRouteExtraGroup[];
  coordinates?: number[][];
  steps?: OpenRouteStep[];
  attribution?: string;
  service?: string;
  engineVersion?: string;
  engineBuildDate?: string;
  graphDate?: string;
  timestamp?: number;
  configured?: boolean;
}

// ===================================================================
// Twelve Data — stock exchange types
// Numeric fields come back as strings from the upstream API; the UI
// parses them with parseFloat where needed. Keeping them as string here
// means "null / not reported" is preserved verbatim instead of being
// coerced to 0.
// ===================================================================

/** Single stock quote (mirror of backend TwelveDataQuoteDto / CachedStockQuoteDto). */
export interface StockQuote {
  symbol: string;
  name?: string;
  exchange?: string;
  currency?: string;
  datetime?: string;
  timestamp?: number;
  open?: string;
  high?: string;
  low?: string;
  close?: string;
  volume?: string;
  previous_close?: string;
  change?: string;
  percent_change?: string;
  average_volume?: string;
  is_market_open?: boolean;

  /**
   * Populated only on responses from {@code /quote/cached}: initials of the
   * most recent user who looked this symbol up (e.g. "PD"). Anonymous
   * callers are not recorded.
   */
  last_loaded_by?: string;
  /** Up to 5 unique initials, most-recent first. */
  loaded_by?: string[];
}

/** One OHLCV candle from /time_series. */
export interface StockBar {
  datetime: string;
  open: string;
  high: string;
  low: string;
  close: string;
  volume: string;
}

/** Full /time_series response: meta block + ordered candles (newest first in Twelve Data). */
export interface StockTimeSeries {
  meta?: {
    symbol?: string;
    interval?: string;
    currency?: string;
    exchange?: string;
    type?: string;
  };
  values?: StockBar[];
  status?: string;
}

/** Entry from /stocks — used to build the symbol picker. */
export interface StockSymbol {
  symbol: string;
  name?: string;
  currency?: string;
  exchange?: string;
  country?: string;
  type?: string;
}

/**
 * Entry from /symbol_search — used by the autocomplete.
 * Field names follow Twelve Data's raw response.
 */
export interface StockSymbolSearchResult {
  symbol: string;
  instrument_name?: string;
  exchange?: string;
  mic_code?: string;
  exchange_timezone?: string;
  instrument_type?: string;
  country?: string;
  currency?: string;
}

/** Tirage Loto importé (API PatTool /api/loto/draws). */
export interface LotoDrawRow {
  drawDate: string;
  numbers: number[];
  chance: number;
  gainDisplay?: string;
  detailUrl?: string;
}

/** Corps PATCH /api/loto/draws ({@code id} = URL fiche = clé Mongo). */
export interface LotoDrawDatePatch {
  id: string;
  drawDate: string;
}

/** Requête POST /api/loto/sync. */
export interface LotoSyncRequest {
  startYearMonth: string;
  endYearMonth: string;
}

/** Résultat du POST /api/loto/sync (import archives LesBonsNumeros). */
export interface LotoSyncResult {
  monthsProcessed: number;
  drawsUpserted: number;
  httpErrors: number;
  messages?: string[];
}

/** GET/PUT /api/external/meteofrance/radar/preferences (global, all users) */
export interface MeteoFranceRadarPreference {
  radarRefreshSeconds: number;
  autoRefreshEnabled: boolean;
  persistedInMongo?: boolean;
}

/** GET/PUT /api/external/meteofrance/map-layer/preferences (global, all users) */
export interface MeteoFranceMapLayerPreference {
  showRadar: boolean;
  showCloudLayer: boolean;
  showTemperatureMap: boolean;
  cloudOpacity: number;
  cloudIntensity: number;
  persistedInMongo?: boolean;
}

export interface MeteoFranceForecastPreference {
  forecastHorizonHours: number;
  forecastStepMinutes: number;
  persistedInMongo?: boolean;
}

export interface MeteoFranceTemperatureCachePreference {
  temperatureCacheMinutes: number;
  persistedInMongo?: boolean;
}

export interface MeteoFranceForecastCachePreference {
  forecastCacheMinutes: number;
  persistedInMongo?: boolean;
}

export interface MeteoFranceHistoryCachePreference {
  historyCacheDays: number;
  persistedInMongo?: boolean;
}

export interface MeteoFranceAromepiPlaybackPreference {
  prefetchAhead: number;
  persistedInMongo?: boolean;
}

export interface MeteoFranceTemperatureCacheClearResult {
  cleared?: boolean;
  mfCacheEntries?: number;
  openMeteoCacheEntries?: number;
}

export interface MeteoFranceForecastCacheClearResult {
  cleared?: boolean;
  totalEntries?: number;
  aromepi?: { totalEntries?: number };
  arpege?: { totalEntries?: number };
}

export interface WeatherHistoryCacheClearResult {
  cleared?: boolean;
  cacheEntries?: number;
}

/** GET /api/external/weather/map/temperature-labels */
export interface WeatherTemperatureLabelGrid {
  points?: Array<{
    lat: number;
    lon: number;
    tempC: number;
    stationId?: string;
    stationName?: string;
    humidityPct?: number;
    windDirectionDeg?: number;
    windSpeedMs?: number;
    windGustMs?: number;
    dewPointC?: number;
    precipitationMm?: number;
    pressureHpa?: number;
    observedAt?: string;
    source?: string;
    interpolated?: boolean;
  }>;
  cols?: number;
  rows?: number;
  source?: 'meteofrance-dpobs' | 'meteofrance-dpobs+open-meteo' | 'open-meteo' | string;
  fallback?: boolean;
  cached?: boolean;
  cacheTtlMinutes?: number;
  detailLevel?: string;
  count?: number;
  error?: string;
}

/** GET/PATCH /api/euromillions/client-settings */
export interface EuromillionsClientSettings {
  minDrawDateIso: string;
  /** Vrai lorsque {@code minDrawDateIso} provient du document Mongo {@code appParameters}. */
  minDrawDateFromMongoDatabase?: boolean;
}

/** Corps PATCH /api/euromillions/client-settings */
export interface EuromillionsClientSettingsPatch {
  minDrawDateIso: string;
}

/** Tirage EuroMillions (Mongo, /api/euromillions/draws). */
export interface EuromillionsDrawRow {
  drawDate: string;
  numbers: number[];
  stars: number[];
  gainDisplay?: string;
  drawCode: string;
}

/** PATCH /api/euromillions/draws : id = code tirage FDJ = clé Mongo. */
export interface EuromillionsDrawDatePatch {
  id: string;
  drawDate: string;
}

/** POST /api/euromillions/sync. */
export interface EuromillionsSyncResult {
  filesProcessed: number;
  drawsUpserted: number;
  rowsSkipped: number;
  httpErrors: number;
  messages?: string[];
}

// ===================================================================
// CERN — Open Data & CDS Repository
// ===================================================================

export interface CernApiCatalog {
  sources: CernApiSource[];
  relatedApis?: CernCatalogNote[];
}

export interface CernCatalogNote {
  name: string;
  upstreamBaseUrl: string | null;
  documentationUrl: string;
  note: string;
}

export interface CernApiSource {
  id: string;
  name: string;
  description: string;
  upstreamBaseUrl: string;
  documentationUrl: string;
  status: string;
  endpoints: CernApiEndpoint[];
}

export interface CernApiEndpoint {
  method: string;
  upstreamPath: string;
  patToolPath: string | null;
  description: string;
}

export interface CernOpenDataSearchResult {
  total: number;
  page: number;
  size: number;
  records: CernOpenDataRecordSummary[];
  experimentCounts: { [experiment: string]: number };
  typeCounts?: { [type: string]: number };
  yearCounts?: { [year: string]: number };
  availabilityCounts?: { [availability: string]: number };
  categoryCounts?: { [category: string]: number };
  collisionEnergyCounts?: { [energy: string]: number };
  collisionTypeCounts?: { [collisionType: string]: number };
}

export interface CernOpenDataRecordSummary {
  recid: number;
  title: string;
  type: string;
  experiments: string[];
  datePublished: string;
  availability: string;
  abstractPreview: string;
}

export interface CernOpenDataRecordDetail {
  recid: number;
  title: string;
  type: string;
  experiments: string[];
  accelerator: string;
  datePublished: string;
  availability: string;
  abstractText: string;
  keywords: string[];
  files: { key?: string; size?: number; uri?: string; checksum?: string }[];
  portalUrl: string;
  collisionEnergy?: string;
  collisionType?: string;
  numberEvents?: string;
}

export interface CernRepositorySearchResult {
  total: number;
  page: number;
  size: number;
  records: CernRepositoryRecordSummary[];
}

export interface CernRepositoryRecordSummary {
  id: string;
  title: string;
  publicationDate: string;
  resourceType: string;
}

export interface NasaApod {
  date: string;
  title: string;
  explanation: string;
  mediaType: string;
  url?: string;
  hdUrl?: string;
  thumbnailUrl?: string;
  copyright?: string;
}

export interface NasaEpicImage {
  image: string;
  caption?: string;
  date: string;
  time?: string;
  latitude?: number;
  longitude?: number;
}

export interface NasaEpic {
  date?: string;
  images: NasaEpicImage[];
}

export interface NasaMarsPhoto {
  id: number;
  sol: number;
  earthDate?: string;
  camera?: string;
  cameraFullName?: string;
  rover?: string;
  imageUrl: string;
}

export interface NasaMars {
  rover: string;
  sol?: number;
  page: number;
  hasMore: boolean;
  photos: NasaMarsPhoto[];
}

export interface NasaNeo {
  id: string;
  name: string;
  approachDate: string;
  hazardous: boolean;
  diameterMinM?: number;
  diameterMaxM?: number;
  missKm?: number;
  missLunar?: number;
  velocityKmh?: number;
  jplUrl?: string;
}

export interface NasaNeoFeed {
  startDate: string;
  endDate: string;
  count: number;
  objects: NasaNeo[];
}

export interface GaiaTable {
  columns: string[];
  rows: string[][];
  rowCount: number;
  truncated: boolean;
  source?: string;
}

export interface GaiaJob {
  jobId: string;
  phase: string;
  message?: string;
}

export interface GaiaAvailability {
  available: boolean;
  note?: string;
}

export interface GaiaCapabilities {
  accessUrls: string[];
}

export interface GaiaLink {
  id?: string;
  semantics?: string;
  description?: string;
  contentType?: string;
  contentLength?: string;
  retrievalType?: string;
  accessUrl?: string;
}

export interface GaiaDataLink {
  id: string;
  release: string;
  links: GaiaLink[];
}

// ===================================================================
// Chimie — PubChem
// ===================================================================

export interface ChemElement {
  atomicNumber: number;
  symbol: string;
  name: string;
  atomicMass: string;
  cpkHexColor: string;
  electronConfiguration: string;
  electronegativity: string;
  atomicRadius: string;
  ionizationEnergy: string;
  electronAffinity: string;
  oxidationStates: string;
  standardState: string;
  meltingPoint: string;
  boilingPoint: string;
  density: string;
  groupBlock: string;
  yearDiscovered: string;
  period: number;
  group: number;
  xpos: number;
  ypos: number;
}

export interface ChemAtom {
  atomicNumber: number;
  symbol: string;
  x: number;
  y: number;
  z: number;
}

export interface ChemBond {
  from: number;
  to: number;
  order: number;
}

export interface ChemMolecule {
  cid: number;
  name: string;
  molecularFormula: string;
  molecularWeight: string;
  iupacName: string;
  smiles: string;
  inchiKey: string;
  xlogp: string;
  charge: string;
  description: string;
  descriptionSource: string;
  descriptionUrl: string;
  imagePath: string;
  has3d: boolean;
  atoms: ChemAtom[];
  bonds: ChemBond[];
}

export interface ChemAutocomplete {
  query: string;
  suggestions: string[];
}

/** Sky-Map.org DSS2 survey preview (backend-built cutout path). */
export interface SkyMapPreview {
  query?: string;
  name?: string;
  catalogId?: string;
  type?: string;
  constellation?: string;
  raHours?: number;
  deDeg?: number;
  magnitude?: number;
  angleDeg?: number;
  survey?: string;
  atlasUrl?: string;
  cutoutUrl?: string;
  embedUrl?: string;
}

/** Stellarium Web viewer config (backend-built embed URLs). */
export interface StellariumConfig {
  lat: number;
  lon: number;
  placeLabel?: string;
  embedUrl: string;
  viewerUrl: string;
}

/** USNO solar eclipse year list entry. */
export interface UsnoSolarEclipseYearItem {
  day: number;
  month: number;
  year: number;
  event: string;
}

export interface UsnoSolarYearResponse {
  apiversion?: string;
  year?: number;
  eclipses_in_year?: UsnoSolarEclipseYearItem[];
  error?: string;
}

export interface UsnoSolarLocalResponse {
  type?: string;
  geometry?: unknown;
  properties?: Record<string, unknown>;
  error?: string;
}

/** OPALE (IMCCE) summarized eclipse entry. */
export interface OpaleEclipseSummary {
  calendarDate?: string;
  type?: string;
  magnitude?: number;
  obscuration?: unknown;
  duration?: Record<string, string | null>;
  events?: Record<string, { date?: string }>;
  [key: string]: unknown;
}

export interface OpaleEclipseYearResponse {
  source?: string;
  body?: number;
  kind?: string;
  year?: number;
  eclipses?: OpaleEclipseSummary[];
}

export interface OpaleEclipseDayResponse {
  source?: string;
  body?: number;
  kind?: string;
  date?: string;
  request?: unknown;
  eclipses?: OpaleEclipseSummary[];
}

/** Local solar visibility result from GET /external/eclipse/visibility. */
export interface EclipseVisibilityEvent {
  kind?: string;
  date?: string;
  event?: string;
  description?: string;
  visibilityType?: 'partial' | 'annular' | 'total' | string;
  magnitude?: number;
  obscurationPercent?: number;
  obscuration?: string;
  duration?: string;
  durationOfTotality?: string;
  begins?: string;
  maximum?: string;
  ends?: string;
  inProgress?: boolean;
  millisecondsUntil?: number;
  daysUntil?: number;
  hoursUntil?: number;
  type?: string;
  note?: string;
}

export interface EclipseVisibilityResponse {
  source?: string;
  kind?: string;
  lat?: number;
  lon?: number;
  height?: number;
  asOf?: string;
  yearsScanned?: number;
  candidatesChecked?: number;
  candidatesNotVisible?: number;
  visibleFromHere?: boolean;
  current?: EclipseVisibilityEvent | null;
  next?: EclipseVisibilityEvent | null;
  upcoming?: EclipseVisibilityEvent[];
  nextLunar?: EclipseVisibilityEvent | null;
}

/** Wikipedia search hit (via backend proxy). */
export interface WikipediaSearchPage {
  id?: number;
  key?: string;
  title?: string;
  excerpt?: string;
  description?: string;
  thumbnailUrl?: string;
}

export interface WikipediaSearchResponse {
  query?: string;
  lang?: string;
  pages?: WikipediaSearchPage[];
}

/** Wikipedia REST summary (via backend proxy). */
export interface PoiPhoto {
  title?: string;
  imageUrl?: string;
  pageUrl?: string;
  source?: string;
  /** True when the server has an Unsplash access key. */
  unsplash?: boolean;
  /** True when the server has a Google Places key. */
  google?: boolean;
  photos?: Array<{ imageUrl?: string; pageUrl?: string; source?: string; title?: string; pano?: boolean; nearby?: boolean; lat?: number; lng?: number }>;
  /** The picture's own GPS position, when the source has one. */
  lat?: number;
  lng?: number;
  /** Mapillary 360° photo. The viewer can turn it. */
  pano?: boolean;
  /** Picture of the surroundings, not a file named after the place. */
  nearby?: boolean;
}

export interface LivingSuggestion {
  taxonId: number;
  scientificName?: string;
  commonName?: string;
  rank?: string;
  iconicTaxon?: string;
  photoUrl?: string;
  score?: number | null;
}

export interface LivingAncestor {
  id: number;
  name?: string;
  commonName?: string;
  rank?: string;
}

export interface LivingConservation {
  status?: string;
  authority?: string;
  place?: string;
  url?: string;
}

export interface LivingPhoto {
  url?: string;
  attribution?: string;
}

export interface LivingDetail {
  id: number;
  scientificName?: string;
  commonName?: string;
  englishName?: string;
  rank?: string;
  iconicTaxon?: string;
  observationsCount?: number;
  extinct?: boolean;
  wikipediaSummary?: string;
  photoUrl?: string;
  photoAttribution?: string;
  inatUrl?: string;
  ancestors?: LivingAncestor[];
  conservation?: LivingConservation[];
  photos?: LivingPhoto[];
}

export interface LivingWikipedia {
  title?: string;
  description?: string;
  extract?: string;
  lang?: string;
  url?: string;
  thumbnail?: string;
  truncated?: boolean;
}

export interface LivingNearby {
  id: number;
  observedOn?: string;
  place?: string;
  user?: string;
  url?: string;
  photoUrl?: string;
  scientificName?: string;
}

export interface LivingIdentifyResponse {
  error?: string;
  source?: 'inaturalist' | 'model' | string;
  gpsUsed?: boolean;
  dateUsed?: boolean;
  note?: string;
  suggestions?: LivingSuggestion[];
  detail?: LivingDetail | null;
  wikipedia?: LivingWikipedia | null;
  nearby?: LivingNearby[];
}

export interface WikipediaSummary {
  type?: string;
  title?: string;
  displaytitle?: string;
  description?: string;
  extract?: string;
  lang?: string;
  thumbnail?: { source?: string; width?: number; height?: number };
  originalimage?: { source?: string; width?: number; height?: number };
  content_urls?: { desktop?: { page?: string }; mobile?: { page?: string } };
}

export interface FoncierGeocodeHit {
  lat?: number;
  lon?: number;
  label?: string;
}

export interface FoncierCommune {
  code: string;
  nom: string;
  departement?: string;
  departementCode?: string;
  population?: number;
  codesPostaux?: string[];
  lat?: number;
  lon?: number;
}

export interface FoncierCommuneSearch {
  query?: string;
  items?: FoncierCommune[];
}

export interface FoncierMutation {
  id?: string;
  date?: string;
  nature?: string;
  typeLocal?: string;
  address?: string;
  city?: string;
  zipcode?: string;
  insee?: string;
  price?: number;
  surface?: number;
  rooms?: number;
  landSurface?: number;
  pricePerM2?: number;
  lat?: number;
  lon?: number;
}

export interface FoncierMutationPage {
  codeInsee?: string;
  typeLocal?: string;
  page?: number;
  pageSize?: number;
  count?: number;
  hasNext?: boolean;
  cacheCount?: number;
  source?: FoncierCacheSource;
  items?: FoncierMutation[];
}

export type FoncierCacheSource = 'cache' | 'both' | 'api';
export type FoncierCacheProvider = 'cerema' | 'stream-estate' | 'chercher-trouver' | 'fluximmo' | 'regroupe-immo' | 'immoswipe';

export interface FoncierCacheStatus {
  provider?: FoncierCacheProvider;
  count?: number;
  cleared?: number;
  items?: FoncierListing[];
}

export interface FoncierListingStatus {
  configured?: boolean;
  cacheCount?: number;
}

export interface FoncierListingSearch {
  q?: string;
  type?: string;
  priceMin?: number;
  priceMax?: number;
  surfaceMin?: number;
  surfaceMax?: number;
  page?: number;
  /** INSEE code of the selected commune (homonym-safe). */
  codeInsee?: string;
  radiusKm?: number;
  lat?: number;
  lon?: number;
  source?: FoncierCacheSource;
}

export interface FoncierListing {
  id?: string;
  title?: string;
  price?: number;
  pricePerM2?: number;
  surface?: number;
  rooms?: number;
  bedrooms?: number;
  landSurface?: number;
  type?: string;
  city?: string;
  zipcode?: string;
  insee?: string;
  address?: string;
  seller?: string;
  sellerType?: 'agency' | 'private' | string;
  sellerNetwork?: string;
  publishedAt?: string;
  dpe?: string;
  url?: string;
  photo?: string;
  source?: string;
  lat?: number;
  lon?: number;
  priceType?: string;
  furnished?: boolean;
}

export interface FoncierListingPage {
  configured?: boolean;
  page?: number;
  count?: number;
  hasNext?: boolean;
  cacheCount?: number;
  source?: FoncierCacheSource;
  items?: FoncierListing[];
}

export interface FoncierSuisseChanceScore {
  name?: string;
  type?: string;
  score?: number;
  avg_rent?: number;
  vacancy_rate?: number;
  competitors_range?: string;
  tax_rate_pct?: number;
  tax_chf_per_year?: number;
  commute_minutes_to_workplace?: number;
}

export interface FoncierSuisseChances {
  scores?: FoncierSuisseChanceScore[];
  highlight_budget?: string;
  highlight_alternative?: string;
  tax_highlight?: string;
  analysis_text?: string;
}

export interface FoncierSuisseGuide {
  id?: number;
  slug?: string;
  title?: string;
  image_url?: string;
  published_at?: string;
  md_preview?: string;
  md_body?: string;
  meta_title?: string;
  meta_description?: string;
}

export interface FoncierSuisseGuides {
  guides?: FoncierSuisseGuide[];
}

export interface FoncierSuisseFaq {
  id?: number;
  title?: string;
  answer?: string;
  role?: string;
}

export interface FoncierSuisseFaqs {
  faqs?: FoncierSuisseFaq[];
}

export type YoutubeItemKind = 'video' | 'playlist' | 'channel';

export interface YoutubeSearchOptions {
  q?: string;
  type?: YoutubeItemKind;
  regionCode?: string;
  relevanceLanguage?: string;
  channelId?: string;
  pageToken?: string;
  maxResults?: number;
  order?: string;
  videoCategoryId?: string;
}

export interface YoutubePopularOptions {
  regionCode?: string;
  pageToken?: string;
  maxResults?: number;
  videoCategoryId?: string;
}

export interface YoutubeItem {
  id?: string;
  kind?: YoutubeItemKind | string;
  title?: string;
  description?: string;
  channelTitle?: string;
  channelId?: string;
  publishedAt?: string;
  thumbnailUrl?: string;
  duration?: string;
  viewCount?: number;
  liveBroadcast?: string;
}

export interface YoutubeSearchPage {
  configured?: boolean;
  error?: string;
  message?: string;
  kind?: 'search' | 'popular' | string;
  query?: string;
  type?: string;
  regionCode?: string;
  nextPageToken?: string;
  prevPageToken?: string;
  total?: number;
  items?: YoutubeItem[];
}

export interface TmdbItem {
  id: number;
  mediaType: 'movie' | 'tv' | string;
  title?: string;
  originalTitle?: string | null;
  overview?: string | null;
  posterUrl?: string | null;
  backdropUrl?: string | null;
  date?: string | null;
  voteAverage?: number | null;
  voteCount?: number | null;
  originalLanguage?: string | null;
  popularity?: number | null;
}

export interface TmdbPage {
  configured?: boolean;
  error?: string | null;
  page?: number;
  totalPages?: number;
  totalResults?: number;
  items?: TmdbItem[];
  actorName?: string | null;
  producerName?: string | null;
  directorName?: string | null;
}

export interface TmdbCredit {
  id?: number;
  name?: string;
  character?: string | null;
  profileUrl?: string | null;
}

export interface TmdbVideo {
  key?: string;
  name?: string | null;
  type?: string | null;
}

export interface TmdbDetail {
  configured?: boolean;
  error?: string | null;
  id?: number | null;
  mediaType?: string | null;
  title?: string | null;
  originalTitle?: string | null;
  tagline?: string | null;
  overview?: string | null;
  posterUrl?: string | null;
  backdropUrl?: string | null;
  date?: string | null;
  voteAverage?: number | null;
  voteCount?: number | null;
  runtime?: number | null;
  genres?: string[];
  status?: string | null;
  seasons?: number | null;
  episodes?: number | null;
  trailerKey?: string | null;
  videos?: TmdbVideo[];
  tmdbUrl?: string | null;
  cast?: TmdbCredit[];
  watchCountry?: string | null;
  watchLink?: string | null;
  watchFlatrate?: TmdbWatchProvider[];
  watchRent?: TmdbWatchProvider[];
  watchBuy?: TmdbWatchProvider[];
  watchFree?: TmdbWatchProvider[];
}

export interface TmdbWatchProvider {
  id: number;
  name: string;
  logoUrl?: string | null;
}

export interface TmdbGenre {
  id: number;
  name: string;
}

export interface TmdbGenres {
  configured?: boolean;
  error?: string | null;
  genres?: TmdbGenre[];
}

export interface TmdbDiscoverOptions {
  media: string;
  genre?: number | null;
  year?: number | null;
  sort: string;
  actor?: string | null;
  producer?: string | null;
  director?: string | null;
  lang: string;
  page: number;
}

/** GET/PUT /api/external/youtube/favorites — per authenticated user */
export interface YoutubeFavorites {
  items?: YoutubeItem[];
}

/** Noctua Sky catalogue entry (Stellarium Web API). */
export interface StellariumSkySource {
  interest?: number;
  match?: string;
  model?: string;
  model_data?: {
    ra?: number;
    de?: number;
    Vmag?: number;
    Bmag?: number;
    [key: string]: unknown;
  };
  names?: string[];
  short_name?: string;
  types?: string[];
}

/** CoinGecko proxy — one coin quote. */
export interface CryptoCoinQuote {
  id: string;
  symbol: string;
  name: string;
  priceEur?: number | null;
  priceUsd?: number | null;
  change24hPctEur?: number | null;
  change24hPctUsd?: number | null;
  marketCapEur?: number | null;
}

/** GET /api/external/crypto/prices */
export interface CryptoPricesResponse {
  updatedAt?: string;
  btc?: CryptoCoinQuote | null;
  eth?: CryptoCoinQuote | null;
  altcoins?: CryptoCoinQuote[];
}

/** GET /api/external/crypto/market-chart */
export interface CryptoMarketChartPoint {
  timestampMs: number;
  price: number;
}

export interface CryptoMarketChartResponse {
  id?: string;
  symbol?: string;
  name?: string;
  vsCurrency?: string;
  days?: number;
  points?: CryptoMarketChartPoint[];
  stale?: boolean;
  fetchedAt?: string;
}

/** GET /api/external/electricity/overview */
export interface ElectricityGenerationPoint {
  datetime?: string;
  nucleaire?: number | null;
  gaz?: number | null;
  eolien?: number | null;
  solaire?: number | null;
  hydraulique?: number | null;
  consommation?: number | null;
  bioenergies?: number | null;
  charbon?: number | null;
  fioul?: number | null;
  tauxCo2?: number | null;
}

export interface ElectricityFrPlant {
  centrale?: string;
  tranche?: string;
  puissanceInstalleeMw?: number | null;
  latitude?: number | null;
  longitude?: number | null;
  region?: string;
  sousFiliere?: string;
  dateMiseEnService?: string;
  commune?: string;
}

export interface ElectricityUnavailability {
  identifiant?: string;
  nom?: string;
  filiere?: string;
  status?: string;
  type?: string;
  cause?: string;
  dateDebut?: string;
  dateFin?: string;
  puissanceMaximaleMw?: number | null;
  puissanceDisponibleMw?: number | null;
  informationComplementaire?: string;
}

export interface ElectricityNuclearPlant {
  id?: number;
  name?: string;
  country?: string;
  countryCode?: string;
  status?: string;
  reactorType?: string;
  capacityMw?: number | null;
  latitude?: number | null;
  longitude?: number | null;
  operationalFrom?: string;
  operationalTo?: string;
}

export interface ElectricityCountryNuclear {
  countryCode?: string;
  countryName?: string;
  datetime?: string;
  nuclearMw?: number | null;
  source?: string;
  note?: string;
}

export interface ElectricityOverview {
  updatedAt?: string;
  frLatest?: ElectricityGenerationPoint | null;
  frHistory?: ElectricityGenerationPoint[];
  frPlantCount?: number;
  frInstalledNuclearMw?: number;
  frActiveUnavailabilityCount?: number;
  euNuclear?: ElectricityCountryNuclear[];
  usNuclear?: ElectricityCountryNuclear | null;
  entsoeConfigured?: boolean;
  eiaConfigured?: boolean;
  worldNuclearPlantCount?: number;
  worldOperationalCount?: number;
}

/** GET/POST /api/external/media/catalog-cache/* */
export interface MediaCatalogCacheStatus {
  busy?: boolean;
  accepted?: boolean;
  lastStartedAt?: string | null;
  lastCompletedAt?: string | null;
  lastDurationMs?: number | null;
  lastError?: string | null;
  lastPhase?: string | null;
}

/** GET/POST /api/external/archive/catalog-cache/* */
export interface ArchiveCatalogCacheStatus {
  busy?: boolean;
  accepted?: boolean;
  lastStartedAt?: string | null;
  lastCompletedAt?: string | null;
  lastDurationMs?: number | null;
  lastError?: string | null;
  lastPhase?: string | null;
  archiveCatalogEntries?: number;
  archiveCatalogTypes?: number;
  archiveCatalogPerType?: Record<string, number>;
}

/** GET /api/external/tv/countries */
export interface TvCountry {
  code: string;
  name: string;
  flag?: string;
}

/** GET /api/external/tv/channels */
export interface TvChannel {
  id: string;
  name: string;
  logo?: string;
  group?: string;
  country?: string;
  streamUrl: string;
  quality?: string;
}

/** GET /api/external/tv/diagnose — channel stream health probe */
export interface TvStreamDiagnoseResult {
  ok?: boolean;
  layer?: 'ok' | 'iptv' | 'upstream' | 'resolve' | 'pattool' | 'client' | string;
  error?: string | null;
  message?: string | null;
  host?: string | null;
  upstreamStatus?: number | null;
  playlist?: boolean;
  contentType?: string | null;
  backendReachable?: boolean;
  virtual?: boolean;
  resolveOk?: boolean;
  requestedUrl?: string | null;
  resolvedUrlHost?: string | null;
}

/** GET /api/external/tv/arte/programs */
export interface ArteProgram {
  id: string;
  programId: string;
  title: string;
  subtitle?: string;
  description?: string;
  imageUrl?: string;
  durationLabel?: string;
  durationSec?: number;
  availabilityLabel?: string;
  remainingDays?: number;
  kind?: string;
  genre?: string;
  webpageUrl?: string;
  streamUrl: string;
  live?: boolean;
  playable?: boolean;
}

export interface ArteSection {
  code: string;
  label: string;
}

export interface ArteSectionsResponse {
  lang: string;
  sections: ArteSection[];
}

export interface ArteProgramsResponse {
  lang: string;
  section: string;
  page: number;
  pages: number;
  pageSize?: number;
  total: number;
  programs: ArteProgram[];
}

/** GET /api/external/tv/ia/programs — Internet Archive movies */
export interface IaProgram {
  id: string;
  programId: string;
  title: string;
  subtitle?: string;
  description?: string;
  imageUrl?: string;
  durationLabel?: string;
  durationSec?: number;
  kind?: string;
  genre?: string;
  webpageUrl?: string;
  streamUrl: string;
  playable?: boolean;
}

export interface IaSection {
  code: string;
  label: string;
}

export interface IaSectionsResponse {
  sections: IaSection[];
}

export interface IaProgramsResponse {
  section: string;
  page: number;
  pages: number;
  pageSize?: number;
  total: number;
  programs: IaProgram[];
}

/** GET /api/external/app/user-parameters */
export interface UserAppParameter {
  paramKey: string;
  featureKey?: string;
  paramValue?: string;
  valueType?: string;
  description?: string;
  dateModification?: string;
  /** Suffix that matched: JWT sub or preferred_username. */
  ownerKey?: string;
}

/** GET/PUT /api/external/tv/favorites — per authenticated user */
export interface TvFavorites {
  channels: TvChannel[];
}

/** GET/PUT /api/external/tv/filter-preferences — global filter across all tabs */
export interface TvFilterPreference {
  applyToAllTabs?: boolean;
  channelQuery?: string;
  programQuery?: string;
  country?: string;
  group?: string;
  persisted?: boolean;
}

/** On-demand TV recording (MongoDB metadata + GridFS video). */
export interface TvRecording {
  id: string;
  channelId?: string;
  channelName?: string;
  channelLogo?: string;
  country?: string;
  streamUrl?: string;
  status?: 'PENDING' | 'RUNNING' | 'DONE' | 'FAILED' | 'CANCELLED' | string;
  startedAt?: string;
  endedAt?: string;
  durationSec?: number;
  actualDurationSec?: number;
  gridFsFileId?: string;
  contentType?: string;
  fileName?: string;
  byteLength?: number;
  error?: string;
  mediaUrl?: string;
  /** public | private | friends | friendGroups */
  visibility?: string;
  friendGroupId?: string;
  friendGroupIds?: string[];
  ownedByMe?: boolean;
  ownerMemberId?: string;
}

export interface TvRecordingStartRequest {
  channelId?: string;
  channelName?: string;
  channelLogo?: string;
  country?: string;
  streamUrl: string;
  durationSec?: number;
  visibility?: string;
  friendGroupId?: string;
  friendGroupIds?: string[];
}

export interface TvRecordingUpdateRequest {
  channelName?: string;
  visibility?: string;
  friendGroupId?: string;
  friendGroupIds?: string[];
}

export interface TvRecordingStatus {
  enabled?: boolean;
  mode?: string;
  maxDurationSec?: number;
  defaultDurationSec?: number;
  maxUploadBytes?: number;
}

/** GET /api/external/tv/epg/now */
export interface TvEpgProgramme {
  title?: string;
  description?: string;
  start?: string;
  stop?: string;
}

export interface TvEpgNow {
  now?: TvEpgProgramme | null;
  next?: TvEpgProgramme | null;
}

/** GET /api/external/tv/epg/schedule */
export interface TvEpgSchedule {
  channelId?: string;
  programmes?: TvEpgProgramme[];
}

/** GET /api/external/tv/epg/browse */
export interface TvEpgBrowseChannel {
  country?: string;
  channelId?: string;
  name?: string;
  channel?: TvChannel | null;
  now?: TvEpgProgramme | null;
  next?: TvEpgProgramme | null;
  programmeCount?: number;
}

/** GET /api/external/tv/epg/search */
export interface TvEpgSearchHit {
  country?: string;
  channelId?: string;
  programme?: TvEpgProgramme | null;
  channel?: TvChannel | null;
}

/** GET /api/external/radio/countries */
export interface RadioCountry {
  code: string;
  name: string;
  flag?: string;
  stationCount?: number;
}

/** GET /api/external/radio/stations */
export interface RadioStation {
  id: string;
  name: string;
  logo?: string;
  tags?: string;
  country?: string;
  streamUrl: string;
  codec?: string;
  bitrate?: number;
  language?: string;
  homepage?: string;
}

/** GET /api/external/radio/now-playing */
export interface RadioTrackImage {
  url: string;
  alt?: string;
}

export interface RadioNowPlaying {
  title?: string;
  artist?: string;
  album?: string;
  label?: string;
  images?: RadioTrackImage[];
}

export type DeezerSearchType = 'track' | 'album' | 'artist' | 'playlist';

/** Switches of the Deezer page. Style is stored with the shared cabinet skin. */
export interface DeezerPageSwitches {
  audioOnly: boolean;
  keepAlive: boolean;
  ticker: boolean;
  sleeve: boolean;
  youtubeSearch: boolean;
  listLoop: boolean;
  youtubeListLoop: boolean;
}

export interface DeezerTrack {
  id: number;
  title: string;
  artistName?: string;
  artistId?: number;
  albumTitle?: string;
  albumId?: number;
  coverUrl?: string;
  previewUrl?: string;
  durationSec?: number;
  explicit?: boolean;
  link?: string;
  releaseDate?: string;
  fanCount?: number;
}

export interface DeezerAlbum {
  id: number;
  title: string;
  artistName?: string;
  artistId?: number;
  coverUrl?: string;
  releaseDate?: string;
  trackCount?: number;
  recordType?: string;
  link?: string;
  fanCount?: number;
}

export interface DeezerArtist {
  id: number;
  name: string;
  pictureUrl?: string;
  albumCount?: number;
  fanCount?: number;
  link?: string;
}

export interface DeezerPlaylist {
  id: number;
  title: string;
  userName?: string;
  pictureUrl?: string;
  trackCount?: number;
  link?: string;
  fanCount?: number;
}

export interface DeezerGenre {
  id: number;
  name: string;
  pictureUrl?: string;
}

export interface DeezerSlice {
  index: number;
  total: number;
  hasNext: boolean;
}

export interface DeezerChart {
  genreId: number;
  tracks: DeezerTrack[];
  albums: DeezerAlbum[];
  artists: DeezerArtist[];
  playlists: DeezerPlaylist[];
  tracksPage?: DeezerSlice;
  albumsPage?: DeezerSlice;
  artistsPage?: DeezerSlice;
  playlistsPage?: DeezerSlice;
}

export interface DeezerSearch {
  type: DeezerSearchType;
  query: string;
  tracks: DeezerTrack[];
  albums: DeezerAlbum[];
  artists: DeezerArtist[];
  playlists: DeezerPlaylist[];
  index?: number;
  total?: number;
  hasNext?: boolean;
}

export interface AudioDbArtist {
  name: string;
  biography?: string;
  genre?: string;
  style?: string;
  mood?: string;
  country?: string;
  formedYear?: string;
  website?: string;
  members?: number;
  thumbUrl?: string;
}

export interface AudioDbAlbum {
  title: string;
  artistName?: string;
  description?: string;
  genre?: string;
  style?: string;
  mood?: string;
  label?: string;
  year?: string;
  thumbUrl?: string;
}

export interface AudioDbDossier {
  artist?: AudioDbArtist | null;
  album?: AudioDbAlbum | null;
}

export interface MusicBrainzArtist {
  id?: string;
  name?: string;
  type?: string;
  country?: string;
  area?: string;
  begin?: string;
  end?: string;
  ended?: boolean;
  disambiguation?: string;
  tags?: string[];
  website?: string;
  wikipediaUrl?: string;
  musicbrainzUrl?: string;
}

export interface MusicBrainzRelease {
  id?: string;
  title?: string;
  date?: string;
  country?: string;
  label?: string;
  trackCount?: number;
  musicbrainzUrl?: string;
  coverUrl?: string;
}

export interface MusicBrainzDossier {
  artist?: MusicBrainzArtist | null;
  release?: MusicBrainzRelease | null;
}

export interface AirQualityHour {
  time?: string;
  europeanAqi?: number | null;
  pm25?: number | null;
  uvIndex?: number | null;
}

export interface AirQuality {
  error?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  time?: string | null;
  europeanAqi?: number | null;
  pm25?: number | null;
  pm10?: number | null;
  uvIndex?: number | null;
  ozone?: number | null;
  nitrogenDioxide?: number | null;
  alderPollen?: number | null;
  birchPollen?: number | null;
  grassPollen?: number | null;
  mugwortPollen?: number | null;
  olivePollen?: number | null;
  ragweedPollen?: number | null;
  hours?: AirQualityHour[];
}

export interface DeezerAlbumPage {
  album: DeezerAlbum;
  tracks: DeezerTrack[];
  durationSec?: number;
  fanCount?: number;
  label?: string;
  genres?: string[];
}

export interface DeezerArtistPage {
  artist: DeezerArtist;
  tracks: DeezerTrack[];
  albums: DeezerAlbum[];
  related: DeezerArtist[];
}

export interface DeezerPlaylistPage {
  playlist: DeezerPlaylist;
  tracks: DeezerTrack[];
}

/** GET/PUT /api/external/deezer/favorites — per authenticated user */
export interface DeezerFavorite {
  kind: DeezerSearchType;
  track?: DeezerTrack;
  album?: DeezerAlbum;
  artist?: DeezerArtist;
  playlist?: DeezerPlaylist;
}

export interface DeezerFavorites {
  items: DeezerFavorite[];
}

/** GET/POST /api/external/deezer/user-playlists — per authenticated user */
export interface DeezerUserPlaylist {
  id: string;
  name: string;
  tracks: DeezerTrack[];
}

export interface DeezerUserPlaylists {
  playlists: DeezerUserPlaylist[];
}

/** GET/POST /api/external/deezer/concert — per authenticated user */
export interface DeezerConcertTrack {
  id: string;
  playId: number;
  videoId?: string;
  name: string;
  track?: DeezerTrack;
}

export interface DeezerConcert {
  tracks: DeezerConcertTrack[];
}

/** GET/PUT /api/external/radio/favorites — per authenticated user */
export interface RadioFavorites {
  stations: RadioStation[];
}

/** GET /api/external/radio/podcasts/shows */
export interface RadioFrancePodcastShow {
  id: string;
  station: string;
  stationName?: string;
  slug: string;
  title: string;
  description?: string;
  image?: string;
  path?: string;
  homepage?: string;
}

export interface RadioFrancePodcastShowsResponse {
  station: string;
  total: number;
  shows: RadioFrancePodcastShow[];
}

/** GET /api/external/radio/podcasts/episodes */
export interface RadioFrancePodcastEpisode {
  id: string;
  showId?: string;
  showTitle?: string;
  station?: string;
  title: string;
  description?: string;
  image?: string;
  streamUrl: string;
  homepage?: string;
  publishedAt?: string;
  durationSec?: number;
  codec?: string;
}

export interface RadioFrancePodcastEpisodesResponse {
  station: string;
  slug: string;
  total: number;
  episodes: RadioFrancePodcastEpisode[];
  show?: RadioFrancePodcastShow;
}

/** GET /api/external/book/.../search */
export interface BookSection {
  id?: string;
  title?: string;
  sectionNumber?: number;
  listenUrl?: string;
  durationSecs?: number;
  readers?: string;
}

export interface BookItem {
  id: string;
  source:
    | 'openlibrary'
    | 'gutenberg'
    | 'librivox'
    | 'archive'
    | 'googlebooks'
    | 'standardebooks'
    | string;
  title: string;
  authors?: string;
  coverUrl?: string;
  year?: number;
  language?: string;
  description?: string;
  subjects?: string;
  homepage?: string;
  textUrl?: string;
  htmlUrl?: string;
  epubUrl?: string;
  hasFulltext?: boolean;
  iaId?: string;
  totalTime?: string;
  totalTimeSecs?: number;
  sections?: BookSection[];
}

export interface BookSearchPage {
  source: string;
  query?: string;
  total: number;
  limit: number;
  offset: number;
  books: BookItem[];
  /** Upstream quota / rate limit (e.g. Google Books 429). */
  rateLimited?: boolean;
}

export interface ArchiveCodeLabel {
  code: string;
  label: string;
}

export interface ArchiveItem {
  id: string;
  identifier: string;
  title: string;
  subtitle?: string;
  description?: string;
  creator?: string;
  mediatype?: string;
  year?: string;
  date?: string;
  language?: string;
  subject?: string;
  collection?: string;
  downloads?: number;
  avgRating?: number;
  imageUrl?: string;
  detailsUrl?: string;
  embedUrl?: string;
  playable?: boolean;
}

export interface ArchiveFile {
  name: string;
  format?: string;
  size?: number;
  length?: string;
  width?: number;
  height?: number;
  downloadUrl?: string;
  kind?: string;
  playable?: boolean;
}

export interface ArchiveItemDetail extends ArchiveItem {
  runtime?: string;
  publisher?: string;
  licenseUrl?: string;
  itemSize?: number;
  dark?: boolean;
  playUrl?: string;
  playKind?: string;
  collections?: string[];
  subjects?: string[];
  files?: ArchiveFile[];
}

export interface ArchiveSearchPage {
  mediatype: string;
  section: string;
  query?: string;
  sort?: string;
  page: number;
  pages: number;
  pageSize: number;
  total: number;
  items: ArchiveItem[];
}

export interface ArchiveRecent {
  items: ArchiveItem[];
}

export interface ArchiveAudioCollection {
  id: string;
  name: string;
  description?: string;
  ownerMemberId?: string;
  ownerUsername?: string;
  ownedByMe?: boolean;
  itemCount?: number;
  items?: ArchiveItem[];
  createdAt?: string;
  updatedAt?: string;
}

export interface WaybackAvailable {
  url?: string;
  available?: boolean;
  snapshotUrl?: string;
  timestamp?: string;
  status?: string;
  error?: string;
}

export interface WaybackSnapshot {
  timestamp: string;
  original?: string;
  status?: string;
  mimetype?: string;
  length?: string;
  snapshotUrl?: string;
}

export interface WaybackCdxResult {
  url?: string;
  snapshots?: WaybackSnapshot[];
  error?: string;
}

export interface WebcamCodeLabel {
  code: string;
  label: string;
}

export interface WebcamItem {
  id: string;
  /** windy (default), road511, or napspan */
  provider?: string;
  title: string;
  description?: string;
  status?: string;
  viewCount?: number;
  lastUpdatedOn?: string | number;
  /** Still/clip capture time when distinct from lastUpdatedOn (NAPSPAN). */
  lastImageTime?: string | number;
  city?: string;
  region?: string;
  country?: string;
  countryCode?: string;
  continent?: string;
  continentCode?: string;
  latitude?: number;
  longitude?: number;
  imageUrl?: string;
  imagePreviewUrl?: string;
  playerDayUrl?: string;
  playerLiveUrl?: string;
  playerMonthUrl?: string;
  detailUrl?: string;
  /** Road511 / NAPSPAN: true when playerLiveUrl is a stream */
  hasVideo?: boolean;
  roadName?: string;
  direction?: string;
  source?: string;
  sourceId?: string;
  featureType?: string;
  categories?: string[];
  /** Extra scalar upstream fields (km, angle, views, …). */
  details?: Record<string, string>;
}

export interface SunDayPoint {
  date: string;
  sunriseLocal?: string | null;
  sunsetLocal?: string | null;
  sunriseMinute?: number | null;
  sunsetMinute?: number | null;
  sunriseDeltaSec?: number | null;
  sunsetDeltaSec?: number | null;
  dayLengthSec?: number | null;
  dayLengthDeltaSec?: number | null;
  forecast?: boolean;
}

export interface SunDaySeries {
  latitude?: number;
  longitude?: number;
  altitudeM?: number;
  timeZone?: string;
  today?: string;
  points?: SunDayPoint[];
}

export interface WebcamFavorites {
  webcams: WebcamItem[];
}

export interface WebcamSearchPage {
  total: number;
  limit: number;
  offset: number;
  countries?: string;
  continents?: string;
  categories?: string;
  nearby?: string;
  q?: string;
  sortKey?: string;
  webcams: WebcamItem[];
  error?: string;
  message?: string;
}

