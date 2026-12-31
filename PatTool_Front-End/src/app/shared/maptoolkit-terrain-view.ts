import { LngLat, Map as MlMap, MercatorCoordinate, NavigationControl, type GeoJSONSource, type LayerSpecification, type StyleSpecification } from 'maplibre-gl';
import { cachedBasemapTileUrl } from './leaflet-cached-tile.layer';
import { maptoolkitDetailLayerIds, maptoolkitDetailStyle } from './maptoolkit-detail-style';
import { angularZoneCurrent, ensureMaplibreWorker, ignoreMissingStyleIcons, MAPTOOLKIT_PLACE_NAMES_STYLE, maptoolkitTransformRequest, runOutsideAngularZone, whenMaptoolkitReady } from './maptoolkit-basemap.layer';
import { reliefStyleKey, type ReliefMapStyle } from './relief-basemap-style';
import type { WeatherStationReliefLabel } from './weather-station-map.util';

/** DEM already declared in the Maptoolkit styles, used by their hillshade. */
const TERRAIN_SOURCE = 'rgb-tiles';
/** Separate copy: MapLibre warns and renders worse when hillshade and terrain share one source. */
const TERRAIN_MESH_SOURCE = 'relief-terrain';
const TERRAIN_TILEJSON = 'https://tiles.maptoolkit.org/terrainrgb.json';
/** Same building layer as the Maptoolkit styles. Raster basemaps have no vector source of their own. */
const BUILDING_TILEJSON = 'https://tiles.maptoolkit.org/mtk-bathymetry.json';
const RELIEF_BUILDINGS_SOURCE = 'relief-buildings';
const RELIEF_BUILDINGS_LAYER = 'relief-buildings';
/** Vector lines added on a raster basemap. Not the map's own Maptoolkit source. */
const RELIEF_DETAIL_SOURCE = 'relief-detail';
/**
 * Mapterhorn publishes land tiles through zoom 17. The TileJSON omits maxzoom,
 * so MapLibre defaults to 22 and zoom 18+ comes back 404.
 */
const TERRAIN_DATA_MAX_ZOOM = 17;
/**
 * Maptoolkit vector tiles stop at 15. Past that, MapLibre drapes overscaled tiles
 * and cannot sample a DEM with a higher maxzoom: it warns
 * "cannot calculate elevation if elevation maxzoom > source.maxzoom"
 * and the elevation matrix is wrong. Hillshade may still use zoom 17.
 */
const TERRAIN_MESH_MAX_ZOOM = 15;
/** The camera may go closer than the last sharp tile. The picture enlarges, it does not stop. */
const MAX_ZOOM = 20;
const TERRAIN_EXAGGERATION = 1.3;
/** Finger and mouse tilt. The phone can go past this, toward the sky. */
const MAX_PITCH = 88;
/** MapLibre accepts up to 180°. 90 is the horizon, above that the view looks at the sky. */
const SKY_PITCH = 180;
/**
 * One recalibration may close the view by at most this many levels,
 * and open it by at most the second. Two levels was a visible leap.
 */
const RECALIBRATE_ZOOM_UP = 0.75;
const RECALIBRATE_ZOOM_DOWN = 0.4;
/**
 * Meters kept between the camera and the slope in front of it.
 * 35 stopped the wheel while the slope was still far away on a steep pitch.
 */
const RELIEF_CLEARANCE_M = 16;
/** The camera may sit on the horizon, but not below the relief under it. */
const CAMERA_GROUND_MARGIN_M = 0;
const TRACE_SOURCE = 'relief-traces';
/**
 * Waymarked Trails / OpenRailwayMap rasters, bottom to top.
 * Same-origin tile proxy: prod CSP connect-src blocks direct MapLibre fetches to these hosts.
 */
const TRAIL_RASTERS: { key: keyof ReliefTrailOverlays; id: string; tiles: string }[] = [
	{ key: 'slopes', id: 'relief-slopes', tiles: cachedBasemapTileUrl('waymarked-slopes') },
	{ key: 'hiking', id: 'relief-hiking-trails', tiles: cachedBasemapTileUrl('waymarked-hiking') },
	{ key: 'cycling', id: 'relief-cycling-trails', tiles: cachedBasemapTileUrl('waymarked-cycling') },
	{ key: 'mtb', id: 'relief-mtb-trails', tiles: cachedBasemapTileUrl('waymarked-mtb') },
	{ key: 'riding', id: 'relief-riding-trails', tiles: cachedBasemapTileUrl('waymarked-riding') },
	{ key: 'railway', id: 'relief-railway', tiles: cachedBasemapTileUrl('openrailwaymap') }
];
const ELEVATION_COLOR_LAYER = 'relief-elevation-colors';
const WATER_SILVER_LAYER = 'relief-water-silver';
const WATER_GLINT_LAYER = 'relief-water-glint';
const WATER_SEA_GLINT_LAYER = 'relief-water-sea-glint';
/** Argent clair quand la profondeur est inconnue. Le fond mesuré suit un gris proportionnel. */
const WATER_SILVER = '#d5dce3';
const WATER_SILVER_LINE = '#8d98a0';
const WATER_SILVER_LABEL = '#3c4a54';
const WATER_DEPTH_SOURCE = 'relief-water-depth-dem';
const WATER_DEPTH_LAYER = 'relief-water-depth';
/**
 * Bathymétrie mondiale, lacs compris (Léman via swissBATHY3D).
 * Une valeur négative est une profondeur en mètres. 0, 1 et 2 sont des codes (eau inconnue, estran, terre).
 */
/**
 * Même origine : MapLibre charge ce raster-dem en fetch, et la CSP prod
 * refuse tiles.openwaters.io (connect-src). Le proxy relaie le webp.
 */
const BATHYMETRY_TILES = cachedBasemapTileUrl('openwaters-seascape');
const BATHYMETRY_STEPS = 49;
/** Détail natif des tuiles. Au-dessus, elles ne font que grossir le même pixel. */
const BATHYMETRY_MAX_ZOOM = 14;

/** t = 0 en surface (blanc), t = 1 au plus profond (gris foncé, pas noir). */
function silverDepthColor(t: number): string {
	const clamped = Math.min(1, Math.max(0, t));
	const hex = Math.round((1 - clamped * 0.72) * 255).toString(16).padStart(2, '0');
	return `#${hex}${hex}${hex}`;
}

/** Même échelle que le fond : gris foncé à gauche (profond), blanc à droite (surface). */
export const DEPTH_GRAY_CSS = `linear-gradient(90deg, ${Array.from({ length: BATHYMETRY_STEPS }, (_, index) =>
	silverDepthColor(1 - index / (BATHYMETRY_STEPS - 1))
).join(', ')})`;

/**
 * Même écart de gris pour le même écart de mètres, entre le fond visible et la surface.
 * L’altitude 0 reste transparente pour ne pas peindre la terre.
 */
function bathymetryGrayRamp(deep: number, shallow: number): unknown[] {
	let floor = Math.min(deep, shallow);
	let ceil = Math.min(-0.2, Math.max(deep, shallow));
	if (floor > ceil - 1) {
		floor = ceil - 1;
	}
	const ramp: unknown[] = ['interpolate', ['linear'], ['elevation']];
	const span = ceil - floor;
	for (let index = 0; index < BATHYMETRY_STEPS; index++) {
		const t = index / (BATHYMETRY_STEPS - 1);
		ramp.push(floor + span * t, silverDepthColor(1 - t));
	}
	ramp.push(0, 'rgba(0,0,0,0)');
	return ramp;
}
/**
 * Violet (bas) → rouge (haut). La teinte décroît de façon constante,
 * donc le même écart d’altitude produit le même écart de couleur.
 * Le départ est à 280° : 253° est déjà un bleu, et le violet n’y tenait
 * qu’un cran avant de disparaître dans le dégradé.
 * Saturation et luminosité suivent les ancres le long de cette teinte.
 */
const ELEVATION_HUE_ANCHORS: { h: number; s: number; l: number }[] = [
	{ h: 280, s: 0.9, l: 0.48 },
	{ h: 253.4, s: 1, l: 0.586 },
	{ h: 224.9, s: 1, l: 0.571 },
	{ h: 197.6, s: 1, l: 0.5 },
	{ h: 145.4, s: 0.632, l: 0.49 },
	{ h: 48.1, s: 0.89, l: 0.502 },
	{ h: 28.2, s: 0.797, l: 0.518 },
	{ h: 1.6, s: 1, l: 0.441 }
];
const ELEVATION_COLOR_STEPS = 25;

function elevationRampColor(t: number): string {
	const first = ELEVATION_HUE_ANCHORS[0];
	const last = ELEVATION_HUE_ANCHORS[ELEVATION_HUE_ANCHORS.length - 1];
	const hue = first.h + (last.h - first.h) * t;
	let saturation = last.s;
	let lightness = last.l;
	for (let index = 0; index < ELEVATION_HUE_ANCHORS.length - 1; index++) {
		const left = ELEVATION_HUE_ANCHORS[index];
		const right = ELEVATION_HUE_ANCHORS[index + 1];
		if (hue <= left.h && hue >= right.h) {
			const blend = (left.h - hue) / (left.h - right.h);
			saturation = left.s + (right.s - left.s) * blend;
			lightness = left.l + (right.l - left.l) * blend;
			break;
		}
	}
	const chroma = (1 - Math.abs(2 * lightness - 1)) * saturation;
	const sector = (((hue % 360) + 360) % 360) / 60;
	const x = chroma * (1 - Math.abs((sector % 2) - 1));
	let red = 0;
	let green = 0;
	let blue = 0;
	if (sector < 1) {
		red = chroma;
		green = x;
	} else if (sector < 2) {
		red = x;
		green = chroma;
	} else if (sector < 3) {
		green = chroma;
		blue = x;
	} else if (sector < 4) {
		green = x;
		blue = chroma;
	} else if (sector < 5) {
		red = x;
		blue = chroma;
	} else {
		red = chroma;
		blue = x;
	}
	const shift = lightness - chroma / 2;
	const channel = (value: number) => Math.round((value + shift) * 255).toString(16).padStart(2, '0');
	return `#${channel(red)}${channel(green)}${channel(blue)}`;
}

const ELEVATION_RAINBOW = Array.from({ length: ELEVATION_COLOR_STEPS }, (_, index) =>
	elevationRampColor(index / (ELEVATION_COLOR_STEPS - 1))
);
/** Même rampe que le relief, pour la légende et le bouton. */
export const ELEVATION_RAINBOW_CSS = `linear-gradient(90deg, ${ELEVATION_RAINBOW.join(', ')})`;

function bathymetryTileAt(lng: number, lat: number, zoom: number): { z: number; x: number; y: number } {
	const size = 2 ** zoom;
	const x = Math.floor(((lng + 180) / 360) * size);
	const latRad = (lat * Math.PI) / 180;
	const y = Math.floor((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2 * size);
	return {
		z: zoom,
		x: Math.min(size - 1, Math.max(0, x)),
		y: Math.min(size - 1, Math.max(0, y))
	};
}

/** Terrarium : la terre est masquée à 0, la mer est négative. */
function terrariumSample(image: ImageData, lng: number, lat: number, tile: { z: number; x: number; y: number }): number | null {
	const size = 2 ** tile.z;
	const fx = ((lng + 180) / 360) * size;
	const latRad = (lat * Math.PI) / 180;
	const fy = (1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2 * size;
	const px = Math.min(image.width - 1, Math.max(0, Math.floor((fx - tile.x) * image.width)));
	const py = Math.min(image.height - 1, Math.max(0, Math.floor((fy - tile.y) * image.height)));
	const index = (py * image.width + px) * 4;
	if (image.data[index + 3] === 0) {
		return null;
	}
	return image.data[index] * 256 + image.data[index + 1] + image.data[index + 2] / 256 - 32768;
}

function tilesCovering(
	bounds: { getWest: () => number; getEast: () => number; getSouth: () => number; getNorth: () => number },
	zoom: number
): { z: number; x: number; y: number }[] {
	const west = bounds.getWest();
	const east = bounds.getEast();
	const south = bounds.getSouth();
	const north = bounds.getNorth();
	if (east < west || north < south) {
		return [];
	}
	const nw = bathymetryTileAt(west, north, zoom);
	const se = bathymetryTileAt(east, south, zoom);
	const tiles: { z: number; x: number; y: number }[] = [];
	for (let x = nw.x; x <= se.x; x++) {
		for (let y = nw.y; y <= se.y; y++) {
			tiles.push({ z: zoom, x, y });
		}
	}
	return tiles;
}

/** Min et max des profondeurs de la tuile qui tombent dans la vue. */
function depthExtremes(
	image: ImageData,
	tile: { z: number; x: number; y: number },
	bounds: { getWest: () => number; getEast: () => number; getSouth: () => number; getNorth: () => number }
): { deep: number; shallow: number; count: number } | null {
	const size = 2 ** tile.z;
	const west = bounds.getWest();
	const east = bounds.getEast();
	const south = bounds.getSouth();
	const north = bounds.getNorth();
	let deep = 0;
	let shallow = -Infinity;
	let count = 0;
	const step = 4;
	for (let py = 0; py < image.height; py += step) {
		const fy = tile.y + (py + 0.5) / image.height;
		const lat = Math.atan(Math.sinh(Math.PI * (1 - 2 * fy / size))) * 180 / Math.PI;
		if (lat < south || lat > north) {
			continue;
		}
		for (let px = 0; px < image.width; px += step) {
			const fx = tile.x + (px + 0.5) / image.width;
			const lng = (fx / size) * 360 - 180;
			if (lng < west || lng > east) {
				continue;
			}
			const index = (py * image.width + px) * 4;
			if (image.data[index + 3] === 0) {
				continue;
			}
			const elevation = image.data[index] * 256 + image.data[index + 1] + image.data[index + 2] / 256 - 32768;
			if (elevation >= -0.5) {
				continue;
			}
			deep = Math.min(deep, elevation);
			shallow = Math.max(shallow, elevation);
			count += 1;
		}
	}
	return count > 0 ? { deep, shallow, count } : null;
}

export interface ReliefTrailOverlays {
	hiking: boolean;
	cycling: boolean;
	mtb: boolean;
	riding: boolean;
	railway: boolean;
	slopes: boolean;
}

/** Point OSM (monument, lieu, aéroport) dessiné au-dessus des deux cartes. */
export interface ReliefPlaceMark {
	lat: number;
	lng: number;
	name: string;
	nameEn: string;
	wikidata: string;
	wikipedia: string;
	commons: string;
	image: string;
	kind: 'historic' | 'sight' | 'airport';
}

/** Attraction drawn with the camera icon on a Maptoolkit style. */
export interface ReliefAttraction {
	name: string;
	nameEn: string;
	wikidata: string;
	lat: number;
	lng: number;
}

export interface ReliefViewHooks {
	onZoom?: (zoom: number) => void;
	onBearing?: (bearing: number) => void;
	onPitch?: (pitch: number) => void;
	/** The camera finished a pan, zoom or tilt. Used to reload overlays for the ground in view. */
	onMoveEnd?: () => void;
	/** Min/max altitude used by the rainbow tint, or null when the tint is off. */
	onElevationRange?: (range: { min: number; max: number } | null) => void;
	/** Visible water depth in meters (negative), or null when no measured depth is on screen. */
	onDepthRange?: (range: { deep: number; shallow: number } | null) => void;
	/** The pitched view has terrain and a stable camera. Safe to cover the flat map. */
	onReady?: () => void;
	/** Click on an attraction (camera icon), or null when the click missed one. */
	onAttraction?: (poi: ReliefAttraction | null) => void;
	/** Click on a place dot (monument, viewpoint, airfield). */
	onPlace?: (place: ReliefPlaceMark) => void;
	/** Click on a geotagged photo thumbnail above the relief. */
	onPhotoPin?: (imageUrl: string) => void;
	/** Double-click on the ground, in latitude then longitude. */
	onMapDoubleClick?: (lat: number, lng: number) => void;
	/** Click on the ground. Return true to keep the click (no attraction popup). */
	onMapClick?: (lat: number, lng: number) => boolean | void;
	/** Pointer moving over the ground, in latitude then longitude. */
	onMapPointer?: (lat: number, lng: number) => void;
	/** Camera pan, zoom, tilt or rotation. */
	onCamera?: () => void;
}

/** Geotagged photo pin, same look as the activity miniature. */
export type ReliefPhotoPin = {
	imageUrl: string;
	thumb: string;
	title: string;
	lat: number;
	lng: number;
	/** The photo currently open in the card. */
	current?: boolean;
};

export interface ReliefTrace {
	color: string;
	/** [lat, lng] or [lat, lng, alt]. Leaflet tuples may mark altitude as optional. */
	points: Array<readonly (number | undefined)[]>;
	startColor: string;
	endColor: string;
}

type ReliefFeatureCollection = {
	type: 'FeatureCollection';
	features: Array<{
		type: 'Feature';
		properties: { color: string };
		geometry:
			| { type: 'LineString'; coordinates: number[][] }
			| { type: 'Point'; coordinates: number[] };
	}>;
};

const EMPTY: ReliefFeatureCollection = { type: 'FeatureCollection', features: [] };

/**
 * MapLibre map with Maptoolkit terrain, drawn over the flat Leaflet view.
 * The trace and the GPS dot are layers of this map so they sit on the relief.
 */
export class MaptoolkitTerrainView {
	private map: MlMap | null = null;
	private host: HTMLElement | null = null;
	private baseHost: HTMLDivElement | null = null;
	private blendMap: MlMap | null = null;
	private blendHost: HTMLDivElement | null = null;
	private blendStyle: ReliefMapStyle | null = null;
	private blendEpoch = 0;
	/** Opacité demandée par le curseur. Reste à 0 tant qu’aucune tuile du second fond n’est peinte. */
	private blendOpacity = 0;
	private blendReady = false;
	/** Une tuile du fond (pas le relief) est arrivée. On n’attend pas la dalle la plus lente. */
	private blendContentReady = false;
	private blendSettleTimer: number | null = null;
	/** Names stay above a second basemap. On by default. A Maptoolkit street style supplies them when neither map is 3D. */
	private labelsOnTop = true;
	/** Building volumes. Off by default: the camera can pass where a roof would stop it. */
	private buildingsOn = false;
	/** Contours, paths, lifts, pistes, cycle routes and protected areas. Off by default. */
	private detailLinesOn = false;
	private detailMap: MlMap | null = null;
	private detailHost: HTMLDivElement | null = null;
	private detailEpoch = 0;
	private detailReady = false;
	private labelMap: MlMap | null = null;
	private labelHost: HTMLDivElement | null = null;
	private labelStyleUrl = '';
	private labelEpoch = 0;
	private labelReady = false;
	private resizeObserver: ResizeObserver | null = null;
	private hooks: ReliefViewHooks | null = null;
	/** Style currently requested, so the same map is not reloaded on every slider tick. */
	private activeStyle: ReliefMapStyle | null = null;
	/** Bumps when the style is replaced so a late load cannot restyle the previous map. */
	private styleEpoch = 0;
	/** Last painted frame, kept over the canvas while the next style's tiles arrive. */
	private styleCover: HTMLCanvasElement | null = null;
	private styleCoverTimer: number | null = null;
	private controlsAdded = false;
	private traces: ReliefTrace[] = [];
	private gps: { lat: number; lng: number } | null = null;
	private markerOverlay: HTMLDivElement | null = null;
	private gpsMarker: HTMLDivElement | null = null;
	/** Point visé par la flèche quand ce n’est pas le GPS (retour ou adresse). */
	private directionTarget: { lat: number; lng: number } | null = null;
	private directionTargetMarker: HTMLDivElement | null = null;
	/** Repère du lieu choisi (centrage), distinct du point GPS. */
	private pin: { lat: number; lng: number } | null = null;
	/** Un glisser de carte ne doit pas être pris pour un clic, y compris au relâchement. */
	private suppressMapClick = false;
	private pinMarker: HTMLDivElement | null = null;
	private pinArrow: { screenAngle: number; label: string } | null = null;
	private pinArrowEl: HTMLDivElement | null = null;
	private photoMarkerPoint: { lat: number; lng: number; imageUrl?: string | null } | null = null;
	private photoMarkerEl: HTMLDivElement | null = null;
	private photoPins: ReliefPhotoPin[] = [];
	private readonly photoPinNodes = new Map<string, HTMLButtonElement>();
	private places: ReliefPlaceMark[] = [];
	private placeNodes: HTMLDivElement[] = [];
	private activePlaceKey = '';
	private stationLabels: WeatherStationReliefLabel[] = [];
	private stationNodes = new Map<string, HTMLDivElement>();
	private stationOverlay: HTMLDivElement | null = null;
	private stationClick: ((event: MouseEvent) => void) | null = null;
	private stationHover: ((key: string) => void) | null = null;
	private trailOverlays: ReliefTrailOverlays = {
		hiking: false,
		cycling: false,
		mtb: false,
		riding: false,
		railway: false,
		slopes: false
	};
	/** Non-zero while a style.load / idle retry for that map is already waiting. */
	private overlayRetryToken = new WeakMap<MlMap, number>();
	private overlayRetrySerial = 0;
	private overlayRetryFailures = new WeakMap<MlMap, number>();
	private elevationColors = false;
	/** When set, pan and zoom keep the last painted altitude and depth scales. */
	private elevationColorsFrozen = false;
	private lastElevationRange: { min: number; max: number } | null = null;
	private elevationTimer: number | null = null;
	private elevationTries = 0;
	/** Hillshade and terrain rasters slid under the tint, put back when the colors go off. */
	private elevationTerrainMoves = new WeakMap<MlMap, { id: string; before: string | undefined }[]>();
	/** Couleurs d’eau d’origine, remises quand le voile d’altitude s’éteint. */
	private waterPaintRestore = new WeakMap<MlMap, { layerId: string; prop: string; value: unknown }[]>();
	/**
	 * Un raster ou un fond à opacité 1 écrit la profondeur et rejette le voile
	 * dessiné juste au-dessus. On les passe à 0,99 le temps du dégradé.
	 */
	private elevationCoverRestore = new WeakMap<MlMap, { layerId: string; prop: string; value: unknown }[]>();
	private bathymetryTiles = new Map<string, ImageData | null>();
	private bathymetrySpan: { deep: number; shallow: number } | null = null;
	private bathymetryToken = 0;
	private fitRequested = false;
	/** Center waiting for a terrain sample so the camera looks at the ground, not sea level. */
	private pendingGround: { lng: number; lat: number } | null = null;
	/**
	 * Camera to put back once the style and the terrain exist.
	 * `lock` is a basemap swap: keep this exact view, including the stored altitude.
	 */
	private openingView: {
		lng: number;
		lat: number;
		zoom: number;
		bearing: number;
		pitch: number;
		elevation?: number;
		lock?: boolean;
	} | null = null;
	/**
	 * While a programmatic jump is running, MapLibre must not change zoom, center or bearing
	 * to climb out of the terrain. Pitch stays the one asked for.
	 */
	private holdView: { lng: number; lat: number; zoom: number; bearing: number; pitch: number; elevation?: number } | null = null;
	/** Terrain and the ground elevation are in place. Until then the canvas stays invisible. */
	private revealed = false;
	private revealTimer: number | null = null;
	private releaseRotate: (() => void) | null = null;
	private releaseTouch: (() => void) | null = null;
	/** Point under the cursor, read once the pointer has stopped. */
	private attractionHoverPoint: { x: number; y: number } | null = null;
	private attractionHoverTimer: number | null = null;
	/** How many times the hover read waited for the camera to finish moving. */
	private attractionHoverWaits = 0;
	private attractionCursorOn = false;
	/** One layout of pins and station labels per frame while the camera moves. */
	private markerLayoutFrame: number | null = null;
	/** Pinch zoom must not be pulled back by the slope guard mid-gesture. */
	private freeZoom = false;
	/**
	 * Zoom and pitch kept for one drag step or one wheel notch.
	 * MapLibre rewrites both to climb out of the terrain, so a close view looks frozen.
	 */
	private flatGesture: { zoom: number; pitch: number } | null = null;
	private releasePointer: (() => void) | null = null;
	private pointerIdleTimer: number | null = null;
	private pointerGesturing = false;
	private touchGesturing = false;
	/** holdCenterOnGround's jump fires moveend. Don't seat the camera again from that event. */
	private seatingGround = false;
	/** Altitude recalibration is running. Ignore the moveend it fires itself. */
	private detailSeating = false;
	/** When true, a finished pan or zoom realigns the stored altitude. Default off. */
	private autoRecalibrateAltitude = true;
	/** A gesture ended while auto-recalibration was waiting for the finger to lift. */
	private altitudeRecalibratePending = false;
	/** Ignore automatic recalibration until this time, after a correction was discarded. */
	private recalibrateBlockedUntil = 0;
	/** A finger is down: compass and phone-tilt must not jump the camera. */
	private gesturing = false;
	private touchBearingLocked = false;
	private touchPitchLocked = false;

	mount(
		host: HTMLElement,
		styleUrl: ReliefMapStyle,
		view: { lng: number; lat: number; zoom: number; pitch: number; bearing?: number },
		hooks?: ReliefViewHooks
	): void {
		if (angularZoneCurrent()) {
			runOutsideAngularZone(() => this.mount(host, styleUrl, view, hooks));
			return;
		}
		this.destroy();
		ensureMaplibreWorker();
		this.host = host;
		this.hooks = hooks ?? null;
		this.activeStyle = styleUrl;
		const base = document.createElement('div');
		base.className = 'trace-relief3d-base';
		base.style.position = 'absolute';
		base.style.inset = '0';
		base.style.zIndex = '1';
		base.style.opacity = '0';
		host.appendChild(base);
		this.baseHost = base;
		const openingZoom = clampZoom(view.zoom);
		const openingPitch = clampPitch(view.pitch);
		const openingBearing = Number.isFinite(view.bearing) ? view.bearing! : 0;
		this.openingView = {
			lng: view.lng,
			lat: view.lat,
			zoom: openingZoom,
			bearing: openingBearing,
			pitch: openingPitch
		};
		const map = new MlMap({
			container: base,
			style: { version: 8, sources: {}, layers: [] },
			transformRequest: maptoolkitTransformRequest,
			center: [view.lng, view.lat],
			zoom: openingZoom,
			pitch: openingPitch,
			bearing: openingBearing,
			maxPitch: SKY_PITCH,
			maxZoom: MAX_ZOOM,
			// A retina buffer makes every relief frame several times larger. Cap it.
			pixelRatio: Math.min(window.devicePixelRatio || 1, 1.25),
			fadeDuration: 0,
			/*
			 * MapLibre's dragRotate flips direction around the terrain-projected center.
			 * A ridge behind the camera sends that point to the other side of the screen,
			 * so the same drag spins the wrong way. The handler below uses the screen center.
			 */
			dragRotate: false,
			touchPitch: false,
			/* Recalage du centre au relâchement : à forte inclinaison il décale la carte. */
			centerClampedToGround: false,
			canvasContextAttributes: {
				powerPreference: 'default',
				failIfMajorPerformanceCaveat: false,
				preserveDrawingBuffer: false
			}
		});
		ignoreMissingStyleIcons(map);
		this.map = map;
		this.releaseRotate = attachScreenCenterDragRotate(
			map,
			() => {
				this.suppressMapClick = false;
			},
			() => {
				this.suppressMapClick = true;
			}
		);
		/*
		 * Built-in pinch fights the slope guard and the page zoom on phones.
		 * The touch handler below owns pinch, twist and two-finger tilt.
		 */
		map.touchZoomRotate.disable();
		map.touchPitch.disable();
		this.releaseTouch = attachMobileTouchCamera(map, {
			bearingLocked: () => this.touchBearingLocked,
			pitchLocked: () => this.touchPitchLocked,
			setFreeZoom: (on) => { this.freeZoom = on; },
			setGesturing: (on) => this.setTouchGesturing(on),
			panByPixels: (dx, dy) => this.panByPixels(dx, dy),
			noteMapPan: () => {
				this.suppressMapClick = true;
			},
			allowMapClick: () => {
				this.suppressMapClick = false;
			},
			doubleTapInspects: () => !map.doubleClickZoom.isEnabled(),
			onDoubleTap: (clientX, clientY) => {
				if (this.map !== map) {
					return;
				}
				const rect = map.getCanvas().getBoundingClientRect();
				const lngLat = map.unproject([clientX - rect.left, clientY - rect.top]);
				this.hooks?.onMapDoubleClick?.(lngLat.lat, lngLat.lng);
			}
		});
		/*
		 * Built-in drag samples the terrain grid. Near the ground that grid is coarser
		 * than the screen, so the map barely follows the mouse. The pointer handler pans in pixels.
		 * The wheel handler replaces scrollZoom: one notch must still move the view when the
		 * camera is already against the slope.
		 */
		map.dragPan.disable();
		map.scrollZoom.disable();
		this.releasePointer = this.attachPointerGestures(map);
		/*
		 * Refuse a closer zoom that would put the camera through the slope.
		 * Applied with the gesture, so the wheel stops on the terrain instead of jumping back afterwards.
		 * Altitude is not corrected here: doing it on each wheel frame jumps the camera.
		 */
		map.setTransformCameraUpdate((next) => {
			const hold = this.holdView;
			if (hold) {
				return {
					center: new LngLat(hold.lng, hold.lat),
					zoom: hold.zoom,
					bearing: hold.bearing,
					pitch: hold.pitch,
					...(hold.elevation != null && Number.isFinite(hold.elevation) ? { elevation: hold.elevation } : {})
				};
			}
			const flat = this.flatGesture;
			if (flat) {
				return { zoom: flat.zoom, pitch: flat.pitch };
			}
			/*
			 * Inside a face, MapLibre rewrites pitch and zoom on every frame,
			 * so the drag and the wheel look frozen. Step back and keep the tilt.
			 */
			const escape = reliefEscape(map, next);
			if (escape) {
				return escape;
			}
			const heldPitch = pitchAboveRelief(map, {
				lng: next.center.lng,
				lat: next.center.lat,
				zoom: next.zoom,
				pitch: next.pitch,
				bearing: next.bearing,
				elevation: next.elevation
			});
			if (heldPitch != null && heldPitch < next.pitch - 0.15) {
				return { pitch: heldPitch };
			}
			if (this.freeZoom) {
				return {};
			}
			const currentZoom = map.getZoom();
			if (!Number.isFinite(next.zoom) || next.zoom <= currentZoom + 1e-3) {
				return {};
			}
			let limit: number | null = null;
			try {
				limit = zoomAboveRelief(map, {
					lng: next.center.lng,
					lat: next.center.lat,
					pitch: next.pitch,
					bearing: next.bearing,
					elevation: next.elevation,
					zoom: next.zoom
				});
			} catch {
				return {};
			}
			if (limit == null || next.zoom <= limit + 0.02) {
				return {};
			}
			try {
				const height = map.getContainer()?.clientHeight || 0;
				const fov = map.getVerticalFieldOfView();
				if (height && Number.isFinite(fov)) {
					const distancePx = (0.5 / Math.tan((fov * Math.PI) / 360)) * height;
					const step = {
						lng: next.center.lng,
						lat: next.center.lat,
						pitch: next.pitch,
						bearing: next.bearing,
						elevation: next.elevation
					};
					const now = reliefDeficit(map, step, currentZoom, distancePx);
					const later = reliefDeficit(map, step, next.zoom, distancePx);
					if (later <= now + 22) {
						return {};
					}
				}
			} catch {
				/* keep the hard cap */
			}
			const capped = Math.min(next.zoom, Math.max(limit, currentZoom));
			if (capped >= next.zoom - 0.02) {
				return {};
			}
			return { zoom: capped };
		});
		const epoch = this.styleEpoch;
		const boot = (): void => {
			if (this.map !== map || epoch !== this.styleEpoch) {
				return;
			}
			if (Object.keys(map.getStyle()?.sources ?? {}).length === 0) {
				return;
			}
			this.elevationTerrainMoves.delete(map);
			this.waterPaintRestore.delete(map);
			this.elevationCoverRestore.delete(map);
			this.applyStyleExtras(map);
		};
		map.on('style.load', boot);
		this.applyActiveStyle(map, epoch);
		map.on('moveend', () => {
			if (this.map !== map) {
				return;
			}
			this.hooks?.onZoom?.(map.getZoom());
			this.scheduleMarkerLayout();
			this.hooks?.onMoveEnd?.();
			this.scheduleElevationColors();
			if (!this.autoRecalibrateAltitude || this.detailSeating || this.seatingGround) {
				return;
			}
			if (Date.now() < this.recalibrateBlockedUntil) {
				return;
			}
			if (this.gesturing) {
				this.altitudeRecalibratePending = true;
				return;
			}
			this.recalibrateStoredAltitude();
		});
		map.on('rotate', () => {
			if (this.map !== map) {
				return;
			}
			this.hooks?.onBearing?.(map.getBearing());
		});
		map.on('pitch', () => {
			if (this.map !== map) {
				return;
			}
			this.hooks?.onPitch?.(map.getPitch());
		});
		map.on('move', () => {
			if (this.map !== map) {
				return;
			}
			this.syncBlendCamera();
			this.syncLabelCamera();
			this.scheduleMarkerLayout();
			this.hooks?.onCamera?.();
		});
		map.on('click', (event) => {
			if (this.map !== map) {
				return;
			}
			if (this.suppressMapClick) {
				this.suppressMapClick = false;
				return;
			}
			const lat = event.lngLat?.lat;
			const lng = event.lngLat?.lng;
			if (lat != null && lng != null && this.hooks?.onMapClick?.(lat, lng)) {
				return;
			}
			this.hooks?.onAttraction?.(this.attractionAt(event.point, 10));
		});
		map.on('dblclick', (event) => {
			if (this.map !== map) {
				return;
			}
			this.hooks?.onMapDoubleClick?.(event.lngLat.lat, event.lngLat.lng);
		});
		map.on('mousemove', (event) => {
			if (this.map !== map) {
				return;
			}
			const lat = event.lngLat?.lat;
			const lng = event.lngLat?.lng;
			if (lat != null && lng != null) {
				this.hooks?.onMapPointer?.(lat, lng);
			}
			this.attractionHoverPoint = { x: event.point.x, y: event.point.y };
			this.attractionHoverWaits = 0;
			if (this.attractionHoverTimer != null) {
				window.clearTimeout(this.attractionHoverTimer);
			}
			this.attractionHoverTimer = window.setTimeout(() => {
				this.attractionHoverTimer = null;
				this.resolveAttractionHover();
			}, 160);
		});
		map.on('mouseout', () => {
			if (this.map !== map) {
				return;
			}
			this.cancelAttractionHover();
			this.setAttractionCursor(false);
		});
		map.on('idle', () => {
			if (this.map !== map) {
				return;
			}
			const waitingForGround = this.pendingGround != null;
			this.flushPendingGround();
			this.scheduleMarkerLayout();
			if (this.elevationColors && this.map && !this.map.getLayer(ELEVATION_COLOR_LAYER)) {
				this.refreshElevationColors();
			}
			if (this.trailsMissing(map) && (this.overlayRetryFailures.get(map) ?? 0) <= 8) {
				this.applyTrailOverlays(map);
			}
			if (this.revealed || !map.isStyleLoaded() || !map.getTerrain()) {
				return;
			}
			if (this.pendingGround) {
				return;
			}
			if (waitingForGround) {
				map.once('idle', () => this.revealBase());
				return;
			}
			this.revealBase();
		});
		if (typeof ResizeObserver !== 'undefined') {
			this.resizeObserver = new ResizeObserver(() => {
				if (this.map === map) {
					map.resize();
					this.blendMap?.resize();
					this.labelMap?.resize();
					this.detailMap?.resize();
				}
			});
			this.resizeObserver.observe(host);
		}
		requestAnimationFrame(() => {
			if (this.map === map) {
				map.resize();
			}
		});
		this.revealTimer = window.setTimeout(() => this.revealBase(), 1600);
	}

	/**
	 * A Maptoolkit URL waits until we know whether that host answered.
	 * A raster sheet such as IGN does not use that host, so it starts at once.
	 */
	private whenStyleMayLoad(style: ReliefMapStyle): Promise<void> {
		if (typeof style !== 'string') {
			return Promise.resolve();
		}
		return whenMaptoolkitReady();
	}

	/** The style request waits until we know whether Maptoolkit answered or refused. */
	private applyActiveStyle(map: MlMap, epoch: number): void {
		const style = this.activeStyle;
		if (!style) {
			return;
		}
		void this.whenStyleMayLoad(style).then(() => {
			if (this.map !== map || epoch !== this.styleEpoch) {
				return;
			}
			map.setStyle(style, { diff: false, transformStyle: styleWithoutCamera });
		});
	}

	/** Swap the draped style without resetting center, zoom, bearing or pitch. */
	setStyle(styleUrl: ReliefMapStyle): void {
		const map = this.map;
		if (!map || reliefStyleKey(this.activeStyle) === reliefStyleKey(styleUrl)) {
			return;
		}
		const center = map.getCenter();
		const elevation = map.getCenterElevation();
		this.openingView = {
			lng: center.lng,
			lat: center.lat,
			zoom: map.getZoom(),
			bearing: map.getBearing(),
			pitch: map.getPitch(),
			...(Number.isFinite(elevation) ? { elevation } : {}),
			lock: true
		};
		this.recalibrateBlockedUntil = Date.now() + 1500;
		this.holdStyleCover(map);
		this.activeStyle = styleUrl;
		const epoch = ++this.styleEpoch;
		void this.whenStyleMayLoad(styleUrl).then(() => {
			if (this.map !== map || epoch !== this.styleEpoch) {
				return;
			}
			map.setStyle(styleUrl, { diff: false, transformStyle: styleWithoutCamera });
		});
		const onStyle = (): void => {
			if (this.map !== map || epoch !== this.styleEpoch) {
				return;
			}
			if (Object.keys(map.getStyle()?.sources ?? {}).length === 0) {
				map.once('style.load', onStyle);
				return;
			}
			this.elevationTerrainMoves.delete(map);
			this.waterPaintRestore.delete(map);
			this.elevationCoverRestore.delete(map);
			this.applyStyleExtras(map);
			this.syncLabelOverlay();
			this.releaseStyleCoverWhenReady(map, epoch);
		};
		map.once('style.load', onStyle);
	}

	/**
	 * The style reload paints the empty background before the next tiles exist.
	 * Keep the previous frame on top until that paint is finished.
	 */
	private holdStyleCover(map: MlMap): void {
		if (this.styleCover || !this.baseHost) {
			return;
		}
		const source = map.getCanvas();
		if (source.width < 2 || source.height < 2) {
			return;
		}
		const cover = document.createElement('canvas');
		cover.className = 'trace-relief3d-cover';
		cover.width = source.width;
		cover.height = source.height;
		cover.setAttribute('aria-hidden', 'true');
		cover.style.position = 'absolute';
		cover.style.inset = '0';
		cover.style.width = '100%';
		cover.style.height = '100%';
		cover.style.zIndex = '4';
		cover.style.pointerEvents = 'none';
		cover.style.transition = 'opacity 180ms linear';
		const ctx = cover.getContext('2d', { willReadFrequently: true });
		if (!ctx) {
			return;
		}
		try {
			ctx.drawImage(source, 0, 0);
			if (!coverHasPicture(ctx, cover.width, cover.height)) {
				return;
			}
		} catch {
			return;
		}
		this.baseHost.appendChild(cover);
		this.styleCover = cover;
		this.styleCoverTimer = window.setTimeout(() => this.clearStyleCover(), 8000);
	}

	/**
	 * Drop the frozen frame once one basemap tile has painted.
	 * Waiting for every tile keeps a slow IGN sheet hidden behind the previous map.
	 */
	private releaseStyleCoverWhenReady(map: MlMap, epoch: number): void {
		let sawTile = false;
		const onData = (event: { dataType?: string; sourceId?: string; tile?: unknown }): void => {
			if (event.dataType === 'source' && event.tile && event.sourceId && isBasemapSheetSource(event.sourceId)) {
				sawTile = true;
			}
		};
		const finish = (): void => {
			if (this.map !== map || epoch !== this.styleEpoch || !this.styleCover) {
				map.off('data', onData);
				return;
			}
			if (!sawTile || !map.isStyleLoaded()) {
				map.once('idle', finish);
				return;
			}
			map.off('data', onData);
			this.clearStyleCover();
		};
		map.on('data', onData);
		map.once('idle', finish);
	}

	private clearStyleCover(immediate = false): void {
		if (this.styleCoverTimer != null) {
			window.clearTimeout(this.styleCoverTimer);
			this.styleCoverTimer = null;
		}
		const cover = this.styleCover;
		this.styleCover = null;
		if (!cover) {
			return;
		}
		if (immediate || !cover.isConnected) {
			cover.remove();
			return;
		}
		cover.style.opacity = '0';
		window.setTimeout(() => cover.remove(), 200);
	}

	/**
	 * Second draped style drawn over the first.
	 * `opacity` 0 hides it, 1 covers the first map. The camera stays locked to the first.
	 */
	setBlend(styleUrl: ReliefMapStyle | null, opacity: number): void {
		const next = Math.max(0, Math.min(1, opacity));
		if (!styleUrl || !this.map || !this.host) {
			this.destroyBlend();
			this.syncLabelOverlay();
			return;
		}
		this.blendOpacity = next;
		if (this.blendMap && reliefStyleKey(this.blendStyle) === reliefStyleKey(styleUrl)) {
			this.applyBlendOpacity();
			this.syncBlendCamera();
			this.syncLabelOverlay();
			if (this.trailsMissing(this.blendMap) && (this.overlayRetryFailures.get(this.blendMap) ?? 0) <= 8) {
				this.paintBlendOverlays(this.blendMap);
			}
			return;
		}
		this.destroyBlend();
		this.blendStyle = styleUrl;
		this.blendOpacity = next;
		this.createBlendMap();
		this.syncLabelOverlay();
	}

	/**
	 * Keep names above the second basemap. A Maptoolkit street style supplies them when neither map is 3D.
	 * A 3D map mixed with a 2D sheet keeps its names in front even when this is off.
	 */
	setLabelsOnTop(on: boolean): void {
		this.labelsOnTop = on;
		this.syncLabelOverlay();
	}

	/** Contours, paths, lifts, pistes, cycle routes and protected areas, above every basemap. */
	setDetailLines(on: boolean): void {
		this.detailLinesOn = on;
		this.syncDetailOverlay();
	}

	/** Draw building volumes on this map and on the second basemap. */
	setBuildings(on: boolean): void {
		this.buildingsOn = on;
		this.applyBuildingVolumes(this.map);
		this.applyBuildingVolumes(this.blendMap);
	}

	setPitch(pitch: number): void {
		const map = this.map;
		if (!map) {
			return;
		}
		const center = map.getCenter();
		this.jumpLocked({
			lng: center.lng,
			lat: center.lat,
			zoom: map.getZoom(),
			pitch: clampPitch(pitch, SKY_PITCH),
			bearing: map.getBearing(),
			elevation: map.getCenterElevation()
		});
	}

	/**
	 * MapLibre bearing: the compass direction at the top of the screen.
	 * `pitch`, when set, is applied in the same camera jump (phone tilt + north).
	 */
	setBearing(bearing: number, pitch?: number): void {
		const map = this.map;
		if (!map || !Number.isFinite(bearing)) {
			return;
		}
		const current = map.getBearing();
		let delta = bearing - current;
		delta = ((delta + 540) % 360) - 180;
		const nextPitch = pitch != null && Number.isFinite(pitch) ? clampPitch(pitch, SKY_PITCH) : map.getPitch();
		const pitchDelta = Math.abs(nextPitch - map.getPitch());
		if (Math.abs(delta) < 0.35 && pitchDelta < 0.4) {
			return;
		}
		const center = map.getCenter();
		this.jumpLocked({
			lng: center.lng,
			lat: center.lat,
			zoom: map.getZoom(),
			pitch: nextPitch,
			bearing: Math.abs(delta) < 0.35 ? current : bearing,
			elevation: map.getCenterElevation()
		});
	}

	setTraces(traces: ReliefTrace[]): void {
		this.traces = traces;
		this.applyTraces();
	}

	setGps(point: { lat: number; lng: number } | null): void {
		this.gps = point;
		this.applyGps();
	}

	/** Rond bleu du point vers lequel la flèche verte est revenue. */
	setDirectionTarget(point: { lat: number; lng: number } | null): void {
		this.directionTarget = point && Number.isFinite(point.lat) && Number.isFinite(point.lng) ? point : null;
		this.applyDirectionTarget();
	}

	/** Miniature de la photo principale, au-dessus du relief. */
	setPhotoMarker(marker: { lat: number; lng: number; imageUrl?: string | null } | null): void {
		if (!marker || !Number.isFinite(marker.lat) || !Number.isFinite(marker.lng)) {
			this.photoMarkerPoint = null;
			this.photoMarkerEl?.remove();
			this.photoMarkerEl = null;
			return;
		}
		this.photoMarkerPoint = marker;
		const overlay = this.ensureMarkerOverlay();
		if (!overlay) {
			return;
		}
		if (!this.photoMarkerEl?.isConnected) {
			const el = document.createElement('div');
			el.className = 'tv-relief-photo';
			el.style.position = 'absolute';
			el.style.left = '0';
			el.style.top = '0';
			el.style.width = '58px';
			el.style.height = '64px';
			el.style.pointerEvents = 'none';
			overlay.appendChild(el);
			this.photoMarkerEl = el;
		}
		const safeUrl = marker.imageUrl ? marker.imageUrl.replace(/"/g, '%22') : '';
		const face = safeUrl
			? `<img src="${safeUrl}" alt="" draggable="false" style="width:52px;height:52px;object-fit:cover;border-radius:10px;display:block;border:3px solid #fff;box-shadow:0 2px 8px rgba(0,0,0,.45);background:#e8e8e8"/>`
			: `<div style="width:52px;height:52px;border-radius:10px;border:3px solid #fff;box-shadow:0 2px 8px rgba(0,0,0,.45);background:#d0d0d0"></div>`;
		this.photoMarkerEl.innerHTML = `<div style="width:58px;display:flex;flex-direction:column;align-items:center">${face}<div style="width:0;height:0;margin-top:-1px;border-left:7px solid transparent;border-right:7px solid transparent;border-top:9px solid #fff;filter:drop-shadow(0 1px 1px rgba(0,0,0,.35))"></div></div>`;
		this.layoutReliefMarkers();
	}

	/** Miniatures des photos géolocalisées, même rendu que la photo d’activité. */
	setPhotoPins(pins: ReliefPhotoPin[]): void {
		this.photoPins = Array.isArray(pins) ? pins.filter((pin) =>
			!!pin?.imageUrl
			&& Number.isFinite(pin.lat)
			&& Number.isFinite(pin.lng)
		) : [];
		this.syncPhotoPinNodes();
		this.layoutReliefMarkers();
	}

	/** Repère rouge du lieu sur lequel la carte vient d’être centrée. */
	setPin(point: { lat: number; lng: number } | null): void {
		this.pin = point && Number.isFinite(point.lat) && Number.isFinite(point.lng) ? point : null;
		if (!this.pin) {
			this.setPinArrow(null);
		}
		this.applyPin();
	}

	/** Flèche verte et distance, depuis le repère vers le point précédent. */
	setPinArrow(arrow: { screenAngle: number; label: string } | null): void {
		if (!arrow || !this.pin || !Number.isFinite(arrow.screenAngle)) {
			this.pinArrow = null;
			this.pinArrowEl?.remove();
			this.pinArrowEl = null;
			return;
		}
		this.pinArrow = arrow;
		const overlay = this.ensureMarkerOverlay();
		if (!overlay) {
			return;
		}
		if (!this.pinArrowEl) {
			const el = document.createElement('div');
			el.className = 'tv-relief-pin-arrow';
			const c = 80;
			el.innerHTML = `<svg width="160" height="160" viewBox="0 0 160 160" xmlns="http://www.w3.org/2000/svg" style="display:block;overflow:visible">` +
				`<g class="tv-relief-pin-arrow-rot">` +
				`<line x1="${c}" y1="${c - 12}" x2="${c}" y2="26" stroke="#ffffff" stroke-width="3" stroke-linecap="round"/>` +
				`<line x1="${c}" y1="${c - 12}" x2="${c}" y2="26" stroke="#16a34a" stroke-width="1.5" stroke-linecap="round"/>` +
				`<polygon points="${c},8 ${c - 7},28 ${c + 7},28" fill="#16a34a" stroke="#ffffff" stroke-width="1.25" stroke-linejoin="round"/>` +
				`<text class="tv-relief-pin-arrow-km" x="${c}" y="47" text-anchor="middle" font-size="12" font-weight="700" ` +
				`font-family="system-ui, sans-serif" fill="#16a34a" stroke="#ffffff" stroke-width="3" paint-order="stroke"></text>` +
				`</g></svg>`;
			overlay.appendChild(el);
			this.pinArrowEl = el;
		}
		const group = this.pinArrowEl.querySelector('.tv-relief-pin-arrow-rot');
		const text = this.pinArrowEl.querySelector('.tv-relief-pin-arrow-km');
		if (group) {
			group.setAttribute('transform', `rotate(${arrow.screenAngle} 80 80)`);
		}
		if (text) {
			text.textContent = arrow.label;
			const wrapped = ((arrow.screenAngle % 360) + 360) % 360;
			text.setAttribute('transform', `rotate(${wrapped < 180 ? -90 : 90} 80 47)`);
		}
		this.layoutReliefMarkers();
	}

	/**
	 * Temperature labels for the weather-station switch.
	 * Drawn above both relief maps so a second 3D basemap does not cover them.
	 */
	setWeatherStations(
		labels: WeatherStationReliefLabel[],
		onAction?: (event: MouseEvent) => void,
		onHover?: (key: string) => void
	): void {
		this.stationLabels = labels;
		this.stationClick = onAction ?? null;
		this.stationHover = onHover ?? null;
		this.syncWeatherStationNodes();
		this.layoutWeatherStations();
		this.scheduleMarkerLayout();
	}

	/**
	 * Geographic box of the ground on screen.
	 * A pitched camera’s full bounds run to the horizon, so only the nearby ground is kept.
	 */
	groundBounds(): { south: number; north: number; west: number; east: number } | null {
		const map = this.map;
		if (!map) {
			return null;
		}
		const canvas = map.getCanvas();
		const w = canvas.clientWidth;
		const h = canvas.clientHeight;
		if (w < 2 || h < 2) {
			return null;
		}
		const center = map.getCenter();
		const metersPerPx = 156543.03392 * Math.cos((center.lat * Math.PI) / 180) / Math.pow(2, map.getZoom());
		const maxM = metersPerPx * Math.hypot(w, h) * 0.72;
		const pitch = map.getPitch();
		const top = pitch > 15 ? h * Math.min(0.72, 0.28 + pitch / 140) : 8;
		const samples: Array<[number, number]> = [
			[8, h - 8],
			[w - 8, h - 8],
			[8, top],
			[w - 8, top],
			[w / 2, h * 0.62],
			[w * 0.25, h * 0.8],
			[w * 0.75, h * 0.8]
		];
		const kept: Array<{ lat: number; lng: number }> = [];
		for (const [x, y] of samples) {
			const ll = map.unproject([x, y]);
			if (!Number.isFinite(ll.lat) || !Number.isFinite(ll.lng)) {
				continue;
			}
			if (metersBetween(center.lat, center.lng, ll.lat, ll.lng) > maxM) {
				continue;
			}
			kept.push({ lat: ll.lat, lng: ll.lng });
		}
		if (!kept.length) {
			const dLat = maxM / 111320;
			const cos = Math.cos((center.lat * Math.PI) / 180) || 1;
			const dLng = maxM / (111320 * cos);
			return {
				south: center.lat - dLat,
				north: center.lat + dLat,
				west: center.lng - dLng,
				east: center.lng + dLng
			};
		}
		let south = Infinity;
		let north = -Infinity;
		let west = Infinity;
		let east = -Infinity;
		for (const p of kept) {
			south = Math.min(south, p.lat);
			north = Math.max(north, p.lat);
			west = Math.min(west, p.lng);
			east = Math.max(east, p.lng);
		}
		const padLat = Math.max((north - south) * 0.15, maxM / 111320 * 0.35);
		const padLng = Math.max((east - west) * 0.15, maxM / (111320 * (Math.cos((center.lat * Math.PI) / 180) || 1)) * 0.35);
		return {
			south: Math.min(south, center.lat) - padLat,
			north: Math.max(north, center.lat) + padLat,
			west: Math.min(west, center.lng) - padLng,
			east: Math.max(east, center.lng) + padLng
		};
	}

	/** Frame the traces. Kept until the style has loaded. */
	fitTraces(): void {
		this.fitRequested = true;
		this.applyFit();
	}

	/**
	 * Move the pitched camera.
	 * `zoom`, when set, is the Leaflet zoom. MapLibre uses 512px tiles, so the same ground scale is one level lower.
	 */
	jumpTo(lat: number, lng: number, zoom?: number): void {
		const map = this.map;
		if (!map || !Number.isFinite(lat) || !Number.isFinite(lng)) {
			return;
		}
		const mlZoom = zoom == null ? map.getZoom() : leafletZoomToMaplibre(zoom);
		this.lookAt(lng, lat, mlZoom);
	}

	/**
	 * Frame a box in the pitched view.
	 * The camera looks at the terrain elevation, otherwise the target stays under the slope.
	 */
	fitLngLatBounds(west: number, south: number, east: number, north: number, maxZoom: number): boolean {
		const map = this.map;
		if (!map || ![west, south, east, north, maxZoom].every(Number.isFinite)) {
			return false;
		}
		const cam = map.cameraForBounds([[west, south], [east, north]], {
			padding: 24,
			maxZoom: clampZoom(maxZoom),
			pitch: map.getPitch(),
			bearing: map.getBearing()
		});
		if (!cam?.center || cam.zoom == null) {
			return false;
		}
		const center = LngLat.convert(cam.center);
		this.lookAt(center.lng, center.lat, cam.zoom);
		return true;
	}

	camera(): { lat: number; lng: number; zoom: number } | null {
		if (!this.map) {
			return null;
		}
		const center = this.map.getCenter();
		const zoom = this.map.getZoom();
		if (!Number.isFinite(center.lat) || !Number.isFinite(center.lng) || !Number.isFinite(zoom)) {
			return null;
		}
		return { lat: center.lat, lng: center.lng, zoom };
	}

	/**
	 * Look-at camera in the Google Earth web frame.
	 * Altitude is meters above sea level with terrain exaggeration removed.
	 * Distance is the eye-to-target range. Heading is the compass direction at the top of the screen.
	 * Tilt is 0 when the camera looks straight down.
	 */
	earthCamera(): {
		lat: number;
		lng: number;
		altitude: number;
		distance: number;
		fov: number;
		heading: number;
		tilt: number;
	} | null {
		const map = this.map;
		if (!map) {
			return null;
		}
		const center = map.getCenter();
		const zoom = map.getZoom();
		const pitch = map.getPitch();
		const bearing = map.getBearing();
		const orbit = map.getCenterElevation();
		if (!Number.isFinite(center.lat) || !Number.isFinite(center.lng) || !Number.isFinite(zoom)) {
			return null;
		}
		const altitude = map.getTerrain() && Number.isFinite(orbit)
			? orbit / TERRAIN_EXAGGERATION
			: (Number.isFinite(orbit) ? orbit : 0);
		const fov = map.getVerticalFieldOfView();
		const fovDeg = Number.isFinite(fov) && fov > 1 && fov < 120 ? fov : 35;
		let distancePx = cameraDistancePx(map);
		if (!(distancePx > 0)) {
			distancePx = (0.5 / Math.tan((fovDeg * Math.PI) / 360)) * 720;
		}
		const distance = distancePx * metersPerPixel(center.lat, Number.isFinite(orbit) ? orbit : 0, zoom);
		if (!(distance > 0) || !Number.isFinite(distance)) {
			return null;
		}
		return {
			lat: center.lat,
			lng: center.lng,
			altitude: Number.isFinite(altitude) ? altitude : 0,
			distance,
			fov: fovDeg,
			heading: Number.isFinite(bearing) ? bearing : 0,
			tilt: Number.isFinite(pitch) ? pitch : 0
		};
	}

	/**
	 * Ground meters covered by `px` horizontal pixels at the middle of the view.
	 * Unprojecting the terrain mesh here stalls the same frame that draws the relief.
	 */
	groundMetersAcross(px: number): number | null {
		const map = this.map;
		if (!map || !(px > 0)) {
			return null;
		}
		const center = map.getCenter();
		const mpp = metersPerPixel(center.lat, 0, map.getZoom());
		return mpp > 0 ? mpp * px : null;
	}

	/** Nord locks twist. Phone-tilt locks two-finger pitch. Pinch zoom stays available. */
	setTouchLocks(locks: { bearing?: boolean; pitch?: boolean }): void {
		if (locks.bearing != null) {
			this.touchBearingLocked = locks.bearing;
		}
		if (locks.pitch != null) {
			this.touchPitchLocked = locks.pitch;
		}
	}

	isUserGesturing(): boolean {
		return this.gesturing;
	}

	/** Camera tilt in degrees. 0 looks straight down, 90 looks at the horizon. Gesture tilt stops at 88. */
	pitch(): number | null {
		const map = this.map;
		if (!map) {
			return null;
		}
		const pitch = map.getPitch();
		return Number.isFinite(pitch) ? pitch : null;
	}

	/** MapLibre bearing: the compass direction at the top of the screen. */
	bearing(): number | null {
		const map = this.map;
		if (!map) {
			return null;
		}
		const bearing = map.getBearing();
		return Number.isFinite(bearing) ? bearing : null;
	}

	/**
	 * The pink camera is the Maptoolkit symbol for an attraction.
	 * The topmost attraction under the cursor is the one that can show a photo.
	 */
	private attractionAt(point: { x: number; y: number }, pad: number): ReliefAttraction | null {
		const map = this.map;
		if (!map || !Number.isFinite(point.x) || !Number.isFinite(point.y)) {
			return null;
		}
		let features: ReturnType<MlMap['queryRenderedFeatures']> = [];
		try {
			features = map.queryRenderedFeatures([
				[point.x - pad, point.y - pad],
				[point.x + pad, point.y + pad]
			]);
		} catch {
			return null;
		}
		for (const feature of features) {
			const layer = feature.layer as { 'source-layer'?: string } | undefined;
			const sourceLayer = feature.sourceLayer || layer?.['source-layer'];
			if (sourceLayer !== 'poi_label') {
				continue;
			}
			const props = feature.properties || {};
			if (String(props['type'] ?? '') !== 'attraction') {
				continue;
			}
			const name = poiText(props['name']) || poiText(props['name_fr']) || poiText(props['name_en']) || poiText(props['name_de']);
			const nameEn = poiText(props['name_en']);
			const wikidata = poiText(props['wikidata']);
			if (!name && !wikidata) {
				continue;
			}
			const geometry = feature.geometry;
			let lng = Number.NaN;
			let lat = Number.NaN;
			if (geometry?.type === 'Point' && Array.isArray(geometry.coordinates)) {
				lng = Number(geometry.coordinates[0]);
				lat = Number(geometry.coordinates[1]);
			}
			return { name, nameEn, wikidata, lat, lng };
		}
		return null;
	}

	/** The feature query stalls the GPU, so it runs once the pointer and the camera have stopped. */
	private resolveAttractionHover(): void {
		const map = this.map;
		const point = this.attractionHoverPoint;
		if (!map || !point) {
			return;
		}
		if (this.gesturing || map.isMoving()) {
			if (this.attractionHoverWaits < 25) {
				this.attractionHoverWaits += 1;
				this.attractionHoverTimer = window.setTimeout(() => this.resolveAttractionHover(), 80);
			}
			return;
		}
		this.attractionHoverWaits = 0;
		this.setAttractionCursor(this.attractionAt(point, 8) != null);
	}

	private cancelAttractionHover(): void {
		if (this.attractionHoverTimer != null) {
			window.clearTimeout(this.attractionHoverTimer);
			this.attractionHoverTimer = null;
		}
		this.attractionHoverPoint = null;
		this.attractionHoverWaits = 0;
	}

	private scheduleMarkerLayout(): void {
		if (this.markerLayoutFrame != null) {
			return;
		}
		this.markerLayoutFrame = requestAnimationFrame(() => {
			this.markerLayoutFrame = null;
			if (!this.map) {
				return;
			}
			this.layoutWeatherStations();
			this.layoutReliefMarkers();
		});
	}

	private setAttractionCursor(on: boolean): void {
		if (this.attractionCursorOn === on) {
			return;
		}
		this.attractionCursorOn = on;
		const canvas = this.map?.getCanvas();
		if (canvas) {
			canvas.style.cursor = on ? 'pointer' : '';
		}
	}

	/**
	 * Keep the tilt and the zoom MapLibre would otherwise replace when the camera
	 * nears the mesh. The center change from the drag or the wheel stays.
	 */
	private withFlatCamera(zoom: number, pitch: number, run: () => void): void {
		this.flatGesture = { zoom, pitch };
		try {
			run();
		} finally {
			this.flatGesture = null;
		}
	}

	/**
	 * Pan in screen pixels. The terrain grid is too coarse once the camera is close,
	 * so the same drag used to barely move the map. Gain grows with zoom.
	 */
	private panByPixels(dx: number, dy: number): void {
		const map = this.map;
		if (!map || !Number.isFinite(dx) || !Number.isFinite(dy)) {
			return;
		}
		if (Math.abs(dx) < 0.01 && Math.abs(dy) < 0.01) {
			return;
		}
		/*
		 * A close view covers few meters. Follow the hand, then add a little extra
		 * so a short drag still crosses the slope instead of creeping.
		 */
		const zoom = map.getZoom();
		const gain = zoom >= 16.5 ? 2.2 : zoom >= 14.5 ? 1.7 : zoom >= 12.5 ? 1.3 : 1;
		this.withFlatCamera(zoom, map.getPitch(), () => {
			map.panBy([-dx * gain, -dy * gain], { animate: false, freezeElevation: true });
		});
	}

	private setTouchGesturing(on: boolean): void {
		this.touchGesturing = on;
		this.syncGestureFlag();
		this.recalibrateAfterGesture();
	}

	private beginPointerGesture(): void {
		if (this.pointerIdleTimer != null) {
			window.clearTimeout(this.pointerIdleTimer);
			this.pointerIdleTimer = null;
		}
		this.pointerGesturing = true;
		this.syncGestureFlag();
	}

	private endPointerGestureSoon(): void {
		if (this.pointerIdleTimer != null) {
			window.clearTimeout(this.pointerIdleTimer);
		}
		this.pointerIdleTimer = window.setTimeout(() => {
			this.pointerIdleTimer = null;
			this.pointerGesturing = false;
			this.syncGestureFlag();
			this.recalibrateAfterGesture();
		}, 200);
	}

	private syncGestureFlag(): void {
		this.gesturing = this.touchGesturing || this.pointerGesturing;
	}

	private recalibrateAfterGesture(): void {
		if (this.gesturing || !this.altitudeRecalibratePending || !this.autoRecalibrateAltitude) {
			return;
		}
		this.altitudeRecalibratePending = false;
		this.recalibrateStoredAltitude();
	}

	/**
	 * Pixels of wheel travel for one zoom level.
	 * Wide view stays near a third of a level per notch (~100 px).
	 * Past MapLibre zoom 13 (Leaflet 14) the same notch covers less ground.
	 */
	private wheelPxPerLevel(zoom: number): number {
		const wide = 340;
		const pivot = 13;
		if (zoom <= pivot) {
			return wide;
		}
		return wide * (1 + (zoom - pivot) * 0.35);
	}

	/**
	 * Mouse wheel. One notch is about a third of a level on a wide view.
	 * Once the camera is close, the same notch takes a smaller step.
	 * Against the slope, that step walks forward instead of stopping.
	 */
	private zoomByWheel(map: MlMap, deltaY: number, clientX: number, clientY: number): void {
		const zoom = map.getZoom();
		const pxPerLevel = this.wheelPxPerLevel(zoom);
		const desired = clampZoom(zoom - deltaY / pxPerLevel);
		if (Math.abs(desired - zoom) < 0.001) {
			return;
		}
		let zoomTo = desired;
		if (desired > zoom + 1e-3 && map.getTerrain()) {
			const center = map.getCenter();
			let limit: number | null = null;
			try {
				limit = zoomAboveRelief(map, {
					lng: center.lng,
					lat: center.lat,
					pitch: map.getPitch(),
					bearing: map.getBearing(),
					elevation: map.getCenterElevation(),
					zoom: desired
				});
			} catch {
				limit = null;
			}
			if (limit != null) {
				const allowed = clampZoom(Math.max(zoom, Math.min(desired, limit)));
				if (desired > allowed + 0.05 && allowed < zoom + 0.08) {
					this.dollyForward(map, desired - zoom);
					return;
				}
				zoomTo = allowed;
			}
		}
		if (Math.abs(zoomTo - zoom) < 0.001) {
			return;
		}
		const around = this.wheelAnchor(map, clientX, clientY);
		const pitch = map.getPitch();
		this.withFlatCamera(zoomTo, pitch, () => {
			map.easeTo({
				zoom: zoomTo,
				...(around ? { around } : {}),
				duration: 0,
				animate: false,
				freezeElevation: true
			});
		});
	}

	/** Move the look-at point forward when zoom cannot get any closer to the slope. */
	private dollyForward(map: MlMap, levels: number): void {
		const center = map.getCenter();
		const height = cameraHeightAboveCenter(
			map,
			center.lat,
			map.getCenterElevation(),
			map.getZoom(),
			map.getPitch()
		);
		const span = Math.max(28, height ?? 70);
		const steps = Math.max(0, Math.min(1.2, levels));
		const meters = span * 0.32 * steps;
		if (!(meters > 1)) {
			return;
		}
		const next = moveMeters(center.lng, center.lat, meters, map.getBearing());
		const elevation = map.getCenterElevation();
		const zoom = map.getZoom();
		const pitch = map.getPitch();
		this.withFlatCamera(zoom, pitch, () => {
			map.jumpTo({
				center: [next.lng, next.lat],
				zoom,
				pitch,
				bearing: map.getBearing(),
				...(Number.isFinite(elevation) ? { elevation } : {})
			});
		});
	}

	private wheelAnchor(map: MlMap, clientX: number, clientY: number): LngLat | null {
		try {
			const rect = map.getCanvas().getBoundingClientRect();
			const ll = map.unproject([clientX - rect.left, clientY - rect.top]);
			if (!Number.isFinite(ll?.lng) || !Number.isFinite(ll?.lat)) {
				return null;
			}
			const center = map.getCenter();
			if (metersBetween(center.lat, center.lng, ll.lat, ll.lng) > 80000) {
				return null;
			}
			return ll;
		} catch {
			return null;
		}
	}

	/** Left drag pans. The wheel zooms, and walks forward once the slope blocks a closer zoom. */
	private attachPointerGestures(map: MlMap): () => void {
		const el = map.getCanvasContainer();
		el.style.cursor = 'grab';
		let drag: { lastX: number; lastY: number; startX: number; startY: number; moved: boolean } | null = null;

		const onDown = (event: MouseEvent): void => {
			if (event.button !== 0 || event.ctrlKey || event.metaKey || drag) {
				return;
			}
			const target = event.target as Element | null;
			if (target?.closest('.maplibregl-ctrl, .maplibregl-marker, .maplibregl-popup')) {
				return;
			}
			this.suppressMapClick = false;
			drag = {
				lastX: event.clientX,
				lastY: event.clientY,
				startX: event.clientX,
				startY: event.clientY,
				moved: false
			};
			window.addEventListener('mousemove', onMove, true);
			window.addEventListener('mouseup', onUp, true);
		};

		const onMove = (event: MouseEvent): void => {
			if (!drag || this.map !== map) {
				return;
			}
			if ((event.buttons & 1) === 0) {
				onUp();
				return;
			}
			const dx = event.clientX - drag.lastX;
			const dy = event.clientY - drag.lastY;
			drag.lastX = event.clientX;
			drag.lastY = event.clientY;
			if (!drag.moved) {
				if (Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < 3) {
					return;
				}
				drag.moved = true;
				el.style.cursor = 'grabbing';
				this.beginPointerGesture();
			}
			event.preventDefault();
			this.panByPixels(dx, dy);
		};

		const onUp = (): void => {
			const moved = drag?.moved === true;
			drag = null;
			window.removeEventListener('mousemove', onMove, true);
			window.removeEventListener('mouseup', onUp, true);
			if (this.map === map) {
				el.style.cursor = 'grab';
			}
			if (!moved) {
				return;
			}
			this.suppressMapClick = true;
			const swallow = (click: Event): void => {
				click.stopPropagation();
				click.preventDefault();
				el.removeEventListener('click', swallow, true);
			};
			el.addEventListener('click', swallow, true);
			this.endPointerGestureSoon();
		};

		const onWheel = (event: WheelEvent): void => {
			if (this.map !== map) {
				return;
			}
			const target = event.target as Element | null;
			if (target?.closest('.maplibregl-ctrl, .maplibregl-popup')) {
				return;
			}
			let value = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? event.deltaY * 40 : event.deltaY;
			if (!Number.isFinite(value) || value === 0) {
				return;
			}
			event.preventDefault();
			if (event.shiftKey) {
				value /= 4;
			}
			this.beginPointerGesture();
			this.zoomByWheel(map, value, event.clientX, event.clientY);
			this.endPointerGestureSoon();
		};

		el.addEventListener('mousedown', onDown);
		el.addEventListener('wheel', onWheel, { passive: false });
		return () => {
			onUp();
			el.removeEventListener('mousedown', onDown);
			el.removeEventListener('wheel', onWheel);
			if (this.map === map) {
				el.style.cursor = '';
			}
		};
	}

	/** Pixel position in the relief host, or null when the camera is not ready. */
	project(lat: number, lng: number): { x: number; y: number } | null {
		const map = this.map;
		if (!map || !Number.isFinite(lat) || !Number.isFinite(lng)) {
			return null;
		}
		try {
			const p = map.project([lng, lat]);
			if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) {
				return null;
			}
			return { x: p.x, y: p.y };
		} catch {
			return null;
		}
	}

	/** Terrain altitude in meters, or null when the DEM has no value here. */
	groundMeters(lat: number, lng: number): number | null {
		if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
			return null;
		}
		return this.groundElevation(lng, lat);
	}

	/** Off while a double-click should inspect the point (address, weather, photos) instead of zooming. */
	setMapDoubleClickZoom(enabled: boolean): void {
		const map = this.map;
		if (!map) {
			return;
		}
		if (enabled) {
			map.doubleClickZoom.enable();
		} else {
			map.doubleClickZoom.disable();
		}
	}

	destroy(): void {
		if (this.revealTimer != null) {
			window.clearTimeout(this.revealTimer);
			this.revealTimer = null;
		}
		this.revealed = false;
		this.releaseRotate?.();
		this.releaseRotate = null;
		this.releaseTouch?.();
		this.releaseTouch = null;
		this.releasePointer?.();
		this.releasePointer = null;
		if (this.pointerIdleTimer != null) {
			window.clearTimeout(this.pointerIdleTimer);
			this.pointerIdleTimer = null;
		}
		this.pointerGesturing = false;
		this.touchGesturing = false;
		this.flatGesture = null;
		this.cancelAttractionHover();
		if (this.markerLayoutFrame != null) {
			cancelAnimationFrame(this.markerLayoutFrame);
			this.markerLayoutFrame = null;
		}
		this.setAttractionCursor(false);
		this.gesturing = false;
		this.freeZoom = false;
		this.altitudeRecalibratePending = false;
		this.resizeObserver?.disconnect();
		this.resizeObserver = null;
		this.hooks = null;
		this.styleEpoch++;
		this.activeStyle = null;
		this.controlsAdded = false;
		this.fitRequested = false;
		this.pendingGround = null;
		this.openingView = null;
		this.holdView = null;
		this.clearStyleCover(true);
		this.destroyDetailMap();
		this.destroyLabelMap();
		this.destroyBlend();
		this.gpsMarker = null;
		this.directionTargetMarker = null;
		this.pinMarker = null;
		this.pinArrowEl = null;
		this.pinArrow = null;
		this.photoMarkerEl = null;
		this.photoMarkerPoint = null;
		this.photoPins = [];
		for (const node of this.photoPinNodes.values()) {
			node.remove();
		}
		this.photoPinNodes.clear();
		this.places = [];
		this.placeNodes = [];
		this.markerOverlay?.remove();
		this.markerOverlay = null;
		this.clearWeatherStations();
		if (this.map) {
			this.map.remove();
			this.map = null;
		}
		this.baseHost?.remove();
		this.baseHost = null;
		this.host = null;
	}

	/** Show the pitched map once, after the terrain mesh and the ground altitude are in place. */
	private revealBase(): void {
		const base = this.baseHost;
		if (!base || this.revealed) {
			return;
		}
		this.revealed = true;
		this.pendingGround = null;
		if (this.revealTimer != null) {
			window.clearTimeout(this.revealTimer);
			this.revealTimer = null;
		}
		this.hooks?.onReady?.();
		requestAnimationFrame(() => {
			if (this.baseHost === base) {
				base.style.opacity = '1';
			}
		});
	}

	private applyStyleExtras(map: MlMap): void {
		this.enableTerrain(map);
		this.applyBuildingVolumes(map);
		this.sharpenCloseRelief(map);
		this.applyTrailOverlays(map);
		this.ensureOverlayLayers(map);
		if (!this.controlsAdded) {
			map.addControl(new NavigationControl({ showCompass: false, visualizePitch: false }), 'top-left');
			this.controlsAdded = true;
		}
		this.applyTraces();
		this.applyGps();
		this.applyDirectionTarget();
		this.applyPin();
		this.applyElevationColors();
		this.applyFit();
		if (this.openingView?.lock) {
			this.recalibrateBlockedUntil = Date.now() + 1500;
		}
		const kept = this.restoreOpeningView();
		if (kept) {
			this.pendingGround = null;
		} else {
			this.holdCenterOnGround();
		}
		this.applyLabelSymbolVisibility();
		this.paintMapDetailLines(map);
	}

	/**
	 * The rock raster stops at zoom 14 and the soft hillshades at 15.
	 * Closer than that they only enlarge the same pixels over the sharper relief.
	 */
	private sharpenCloseRelief(map: MlMap): void {
		for (const layer of map.getStyle()?.layers ?? []) {
			if (!map.getLayer(layer.id)) {
				continue;
			}
			const source = 'source' in layer ? String(layer.source ?? '') : '';
			try {
				if (layer.id === 'nature_rocks') {
					map.setPaintProperty(layer.id, 'raster-opacity', [
						'interpolate', ['linear'], ['zoom'],
						12, 0.45,
						13.2, 0
					]);
				} else if (layer.type === 'hillshade' && source.includes('blur')) {
					map.setPaintProperty(layer.id, 'hillshade-opacity' as never, [
						'interpolate', ['linear'], ['zoom'],
						12, 1,
						13.5, 0
					] as never);
				}
			} catch {
				/* this style has no such paint property */
			}
		}
	}

	/**
	 * Rue et Été ont déjà une extrusion. Les autres styles, et les fonds raster,
	 * reçoivent la même couche bâtiment (tuiles Maptoolkit, zoom 14).
	 * Au-delà du zoom 15 ces tuiles n’existent plus : sur un relief plus fin,
	 * la couche s’arrête avant que MapLibre ne les étire sur une mauvaise altitude.
	 */
	private applyBuildingVolumes(map: MlMap | null): void {
		if (!map || (map !== this.map && map !== this.blendMap)) {
			return;
		}
		if (!this.styleDocumentReady(map)) {
			this.queueOverlayApply(map, () => this.applyBuildingVolumes(map));
			return;
		}
		try {
			let native = false;
			for (const layer of map.getStyle()?.layers ?? []) {
				if (layer.type !== 'fill-extrusion' || layer.id === RELIEF_BUILDINGS_LAYER || !map.getLayer(layer.id)) {
					continue;
				}
				native = true;
				map.setLayoutProperty(layer.id, 'visibility', this.buildingsOn ? 'visible' : 'none');
			}
			if (!this.buildingsOn || native) {
				if (map.getLayer(RELIEF_BUILDINGS_LAYER)) {
					map.setLayoutProperty(RELIEF_BUILDINGS_LAYER, 'visibility', 'none');
				}
				return;
			}
			const sourceId = map.getSource('mtk') ? 'mtk' : RELIEF_BUILDINGS_SOURCE;
			if (sourceId === RELIEF_BUILDINGS_SOURCE && !map.getSource(RELIEF_BUILDINGS_SOURCE)) {
				map.addSource(RELIEF_BUILDINGS_SOURCE, {
					type: 'vector',
					url: BUILDING_TILEJSON
				});
			}
			if (!map.getSource(sourceId)) {
				return;
			}
			const maxzoom = this.buildingLayerMaxZoom(map, sourceId);
			if (!map.getLayer(RELIEF_BUILDINGS_LAYER)) {
				map.addLayer({
					id: RELIEF_BUILDINGS_LAYER,
					type: 'fill-extrusion',
					source: sourceId,
					'source-layer': 'building',
					minzoom: 14,
					maxzoom,
					filter: ['==', ['get', 'extrude'], true],
					paint: {
						'fill-extrusion-base': ['coalesce', ['get', 'min_height'], 0],
						'fill-extrusion-height': ['coalesce', ['get', 'height'], 0],
						'fill-extrusion-color': [
							'case',
							['has', 'colour_index'],
							['interpolate', ['linear'], ['get', 'colour_index'],
								0, '#c4b39a',
								5, '#e6d9c4',
								10, '#b7a48c'
							],
							'#d5c6ae'
						],
						'fill-extrusion-opacity': ['interpolate', ['linear'], ['zoom'], 14, 0, 14.8, 0.92],
						'fill-extrusion-vertical-gradient': true
					}
				}, this.buildingLayerBefore(map));
			} else {
				map.setLayoutProperty(RELIEF_BUILDINGS_LAYER, 'visibility', 'visible');
				map.setLayerZoomRange(RELIEF_BUILDINGS_LAYER, 14, maxzoom);
			}
		} catch (err) {
			console.error('[Maptoolkit] building volumes failed', err);
			this.queueOverlayApply(map, () => this.applyBuildingVolumes(map), true);
		}
	}

	/** Hide volumes once the building tiles would be stretched onto a finer terrain mesh. */
	private buildingLayerMaxZoom(map: MlMap, sourceId: string): number {
		const source = map.getSource(sourceId) as { maxzoom?: number } | undefined;
		const tiles = source?.maxzoom ?? 15;
		const terrain = this.terrainMeshMaxZoom();
		if (tiles + 0.01 < terrain) {
			return tiles + 1;
		}
		return 24;
	}

	/** Names, traces and trail overlays stay above the volumes. The elevation veil stays below. */
	private buildingLayerBefore(map: MlMap): string | undefined {
		for (const layer of map.getStyle()?.layers ?? []) {
			if (layer.id === RELIEF_BUILDINGS_LAYER || layer.id === ELEVATION_COLOR_LAYER || layer.id === WATER_DEPTH_LAYER) {
				continue;
			}
			if (layer.id.startsWith('relief-raster')) {
				continue;
			}
			if (layer.type === 'symbol' || layer.id.startsWith('relief-')) {
				return layer.id;
			}
		}
		return undefined;
	}

	/**
	 * The mesh stays at 15 for every basemap.
	 * Vector tiles stop there: a finer DEM mis-samples them.
	 * A raster photo is sharp further, but a mesh at 17 is split into tiles whose
	 * ground already lies past the horizon. Those tiles are never loaded, so a
	 * steep pitch draws the valley and then the sky. Zoom 15 tiles are large
	 * enough to carry the slope, which is what the vector map already does.
	 * The photo is painted into those tiles, so it does not go soft.
	 */
	private terrainMeshMaxZoom(): number {
		return TERRAIN_MESH_MAX_ZOOM;
	}

	private enableTerrain(map: MlMap): void {
		try {
			const meshMax = this.terrainMeshMaxZoom();
			if (!map.getSource(TERRAIN_MESH_SOURCE)) {
				const declared = map.getStyle()?.sources?.[TERRAIN_SOURCE];
				map.addSource(TERRAIN_MESH_SOURCE, declared?.type === 'raster-dem'
					? { ...declared, maxzoom: meshMax }
					: {
						type: 'raster-dem',
						url: TERRAIN_TILEJSON,
						encoding: 'terrarium',
						tileSize: 512,
						maxzoom: meshMax
					});
			}
			if (!map.getSource(TERRAIN_MESH_SOURCE)) {
				return;
			}
			const terrain = map.getTerrain();
			if (terrain?.source === TERRAIN_MESH_SOURCE && terrain.exaggeration === TERRAIN_EXAGGERATION) {
				return;
			}
			map.setTerrain({ source: TERRAIN_MESH_SOURCE, exaggeration: TERRAIN_EXAGGERATION });
		} catch (err) {
			console.error('[Maptoolkit] terrain failed to start', err);
		}
	}

	/**
	 * Waymarked Trails rasters, draped on the relief. Same switches as the flat map.
	 * Also drawn on the second map so they stay visible when that one covers the first.
	 */
	setTrailOverlays(overlays: ReliefTrailOverlays): void {
		this.trailOverlays = { ...overlays };
		this.applyTrailOverlays(this.map);
		this.applyTrailOverlays(this.blendMap);
	}

	/** Monuments, lieux et aéroports, au-dessus des deux cartes. */
	setPlaces(places: ReliefPlaceMark[]): void {
		this.places = places;
		this.syncPlaceNodes();
		this.layoutReliefMarkers();
	}

	/** Met en avant le lieu choisi. La clé est `kind|lat|lng|nom`. */
	setActivePlace(key: string): void {
		this.activePlaceKey = key;
		this.applyActivePlace();
	}

	bounds(): { south: number; west: number; north: number; east: number } | null {
		const box = this.map?.getBounds();
		if (!box) {
			return null;
		}
		return {
			south: box.getSouth(),
			west: box.getWest(),
			north: box.getNorth(),
			east: box.getEast()
		};
	}

	/**
	 * Colorie le relief visible : violet en bas, rouge en haut,
	 * sur l’écart d’altitude de la carte à l’écran.
	 */
	setElevationColors(on: boolean): void {
		if (!on) {
			if (!this.elevationColors) {
				this.elevationColorsFrozen = false;
				this.lastElevationRange = null;
				return;
			}
			this.elevationColors = false;
			this.elevationColorsFrozen = false;
			this.lastElevationRange = null;
			if (this.elevationTimer != null) {
				window.clearTimeout(this.elevationTimer);
				this.elevationTimer = null;
			}
			this.removeElevationColors();
			this.hooks?.onElevationRange?.(null);
			return;
		}
		this.elevationColors = true;
		this.elevationTries = 0;
		this.refreshElevationColors();
	}

	/**
	 * Fige l’échelle actuelle. Un déplacement ne recalcule plus
	 * le violet, le rouge, ni le gris des profondeurs.
	 */
	setElevationColorsFrozen(
		on: boolean,
		locked?: {
			elevation?: { min: number; max: number } | null;
			depth?: { deep: number; shallow: number } | null;
		}
	): void {
		const next = !!on && this.elevationColors;
		if (!next) {
			if (!this.elevationColorsFrozen) {
				return;
			}
			this.elevationColorsFrozen = false;
			if (this.elevationColors) {
				this.refreshElevationColors();
			}
			return;
		}
		this.elevationColorsFrozen = true;
		if (locked?.elevation) {
			this.lastElevationRange = locked.elevation;
		}
		if (locked?.depth) {
			this.bathymetrySpan = locked.depth;
		}
		if (this.elevationTimer != null) {
			window.clearTimeout(this.elevationTimer);
			this.elevationTimer = null;
		}
		this.bathymetryToken += 1;
		if (this.lastElevationRange) {
			this.paintElevationColors(this.map, this.lastElevationRange);
			this.paintElevationColors(this.blendMap, this.lastElevationRange);
		}
		if (this.bathymetrySpan) {
			for (const map of [this.map, this.blendMap]) {
				if (map) {
					this.applyBathymetryRamp(map, this.bathymetrySpan);
				}
			}
		}
	}

	private scheduleElevationColors(): void {
		if (!this.elevationColors || this.elevationTimer != null) {
			return;
		}
		if (this.elevationColorsFrozen && this.lastElevationRange) {
			return;
		}
		this.elevationTimer = window.setTimeout(() => {
			this.elevationTimer = null;
			this.refreshElevationColors();
		}, 280);
	}

	private refreshElevationColors(): void {
		if (!this.elevationColors) {
			return;
		}
		if (this.elevationColorsFrozen && this.lastElevationRange) {
			const frozen = this.lastElevationRange;
			this.paintElevationColors(this.map, frozen);
			this.paintElevationColors(this.blendMap, frozen);
			this.hooks?.onElevationRange?.(frozen);
			return;
		}
		const range = this.sampleVisibleElevation();
		if (!range) {
			if (this.elevationTries < 12) {
				this.elevationTries += 1;
				this.scheduleElevationColors();
			}
			return;
		}
		this.elevationTries = 0;
		this.lastElevationRange = range;
		this.paintElevationColors(this.map, range);
		this.paintElevationColors(this.blendMap, range);
		this.hooks?.onElevationRange?.(range);
	}

	private applyElevationColors(): void {
		if (this.elevationColors) {
			this.refreshElevationColors();
		}
	}

	private removeElevationColors(): void {
		for (const map of [this.map, this.blendMap]) {
			if (!map) {
				continue;
			}
			if (map.getLayer(ELEVATION_COLOR_LAYER)) {
				map.removeLayer(ELEVATION_COLOR_LAYER);
			}
			this.restoreElevationCover(map);
			this.restoreElevationTerrain(map);
			this.restoreWaterPaint(map);
		}
	}

	private sampleVisibleElevation(): { min: number; max: number } | null {
		const map = this.map;
		if (!map?.getTerrain()) {
			return null;
		}
		const canvas = map.getCanvas();
		const w = canvas.clientWidth;
		const h = canvas.clientHeight;
		if (w < 2 || h < 2) {
			return null;
		}
		const center = map.getCenter();
		const metersPerPx = 156543.03392 * Math.cos((center.lat * Math.PI) / 180) / Math.pow(2, map.getZoom());
		const maxM = metersPerPx * Math.hypot(w, h) * 0.85;
		let min = Infinity;
		let max = -Infinity;
		let count = 0;
		const cols = 8;
		const rows = 6;
		for (let row = 0; row < rows; row++) {
			for (let col = 0; col < cols; col++) {
				const x = ((col + 0.5) / cols) * w;
				const y = h * (0.18 + 0.78 * ((row + 0.5) / rows));
				const ll = map.unproject([x, y]);
				if (!Number.isFinite(ll.lat) || !Number.isFinite(ll.lng)) {
					continue;
				}
				if (metersBetween(center.lat, center.lng, ll.lat, ll.lng) > maxM) {
					continue;
				}
				const raw = map.queryTerrainElevation([ll.lng, ll.lat]);
				if (raw == null || !Number.isFinite(raw)) {
					continue;
				}
				const meters = raw / TERRAIN_EXAGGERATION;
				min = Math.min(min, meters);
				max = Math.max(max, meters);
				count += 1;
			}
		}
		if (count < 4 || !Number.isFinite(min) || !Number.isFinite(max)) {
			return null;
		}
		if (max - min < 1) {
			min -= 1;
			max += 1;
		}
		return { min, max };
	}

	private paintElevationColors(map: MlMap | null, range: { min: number; max: number }): void {
		if (!map?.getSource(TERRAIN_MESH_SOURCE)) {
			return;
		}
		const paint = this.elevationColorExpression(range) as never;
		const before = this.elevationColorAnchor(map);
		if (!map.getLayer(ELEVATION_COLOR_LAYER)) {
			this.sinkTerrainUnderElevationColors(map, before);
			map.addLayer({
				id: ELEVATION_COLOR_LAYER,
				type: 'color-relief',
				source: TERRAIN_MESH_SOURCE,
				paint: {
					'color-relief-opacity': 0.72,
					'color-relief-color': paint
				}
			}, before);
		} else {
			map.setPaintProperty(ELEVATION_COLOR_LAYER, 'color-relief-color', paint);
			this.moveLayerBefore(map, ELEVATION_COLOR_LAYER, before, false);
			this.sinkTerrainUnderElevationColors(map, ELEVATION_COLOR_LAYER);
		}
		this.releaseElevationCover(map);
		this.paintWaterSilver(map);
	}

	/**
	 * Le voile est un color-relief translucide. Un fond raster à opacité 1
	 * (OpenTopoMap, satellite, IGN…) écrit la profondeur du relief et le test
	 * rejette tout ce qui est dessiné ensuite au même plan. 0,99 suffit à
	 * ne plus écrire cette profondeur, sans changer l’image.
	 */
	private releaseElevationCover(map: MlMap): void {
		const layers = map.getStyle()?.layers ?? [];
		const colorAt = layers.findIndex((layer) => layer.id === ELEVATION_COLOR_LAYER);
		if (colorAt < 0) {
			return;
		}
		const saved = this.elevationCoverRestore.get(map) ?? [];
		for (let index = 0; index < colorAt; index++) {
			const layer = layers[index];
			const prop = layer.type === 'raster'
				? 'raster-opacity'
				: layer.type === 'background'
					? 'background-opacity'
					: null;
			if (!prop || !map.getLayer(layer.id)) {
				continue;
			}
			let current: unknown = 1;
			try {
				current = map.getPaintProperty(layer.id, prop as never);
			} catch {
				continue;
			}
			if (typeof current === 'number' && current < 1) {
				continue;
			}
			if (current != null && typeof current !== 'number') {
				continue;
			}
			if (!saved.some((item) => item.layerId === layer.id && item.prop === prop)) {
				saved.push({ layerId: layer.id, prop, value: typeof current === 'number' ? current : 1 });
			}
			try {
				map.setPaintProperty(layer.id, prop as never, 0.99 as never);
			} catch {
				/* ce style n’a pas cette peinture */
			}
		}
		this.elevationCoverRestore.set(map, saved);
	}

	private restoreElevationCover(map: MlMap): void {
		const saved = this.elevationCoverRestore.get(map);
		this.elevationCoverRestore.delete(map);
		if (!saved) {
			return;
		}
		for (const item of saved) {
			if (!map.getLayer(item.layerId)) {
				continue;
			}
			try {
				map.setPaintProperty(item.layerId, item.prop as never, item.value as never);
			} catch {
				/* le style a déjà repris la main */
			}
		}
	}

	/**
	 * Au niveau de la mer et en dessous le voile est transparent :
	 * l’océan garde l’argent posé sur les calques d’eau, sous la terre.
	 */
	private elevationColorExpression(range: { min: number; max: number }): unknown[] {
		const ramp: unknown[] = ['interpolate', ['linear'], ['elevation']];
		let low = range.min;
		let high = range.max;
		if (range.min <= 0.5) {
			const floor = Math.min(range.min, 0);
			ramp.push(floor, 'rgba(0,0,0,0)');
			if (floor < 0) {
				ramp.push(0, 'rgba(0,0,0,0)');
			}
			low = 0.5;
			high = Math.max(range.max, low + 1);
		}
		const span = high - low;
		ELEVATION_RAINBOW.forEach((color, index) => {
			ramp.push(low + span * (index / (ELEVATION_RAINBOW.length - 1)), color);
		});
		return ramp;
	}

	/** Lacs, lagunes et océan en argent. Les noms restent lisibles. */
	private paintWaterSilver(map: MlMap): void {
		const layers = map.getStyle()?.layers ?? [];
		if (!layers.some((layer) => layer.id === 'water_area_ocean' || layer.id === 'water_area_inland' || layer.id === 'water_bathymetry')) {
			return;
		}
		if (!this.waterPaintRestore.has(map)) {
			const saved: { layerId: string; prop: string; value: unknown }[] = [];
			for (const layer of layers) {
				const prop = this.waterPaintProp(layer.id, layer.type);
				if (!prop) {
					continue;
				}
				try {
					saved.push({ layerId: layer.id, prop, value: map.getPaintProperty(layer.id, prop as never) });
					if (this.waterFillCoversDepth(layer.id, layer.type) && prop !== 'fill-opacity') {
						const opacity = map.getPaintProperty(layer.id, 'fill-opacity' as never);
						saved.push({ layerId: layer.id, prop: 'fill-opacity', value: opacity ?? 1 });
					}
				} catch {
					/* calque sans cette peinture */
				}
			}
			this.waterPaintRestore.set(map, saved);
		}
		for (const layer of layers) {
			if (!map.getLayer(layer.id)) {
				continue;
			}
			try {
				if (layer.id === 'water_bathymetry' || layer.id === 'water_bathymetry_vector') {
					/* Le dégradé de profondeur est posé ensuite, à partir des fonds visibles. */
				} else if (layer.id === 'water_area_texture') {
					map.setPaintProperty(layer.id, 'fill-opacity', 0);
				} else if (layer.id === 'water_intermittent') {
					map.setPaintProperty(layer.id, 'fill-color', '#e7ecef');
					map.setPaintProperty(layer.id, 'fill-opacity', 0);
				} else if (layer.type === 'fill' && layer.id.startsWith('water_area_')) {
					const color = layer.id === 'water_area_lagoon' ? 'rgba(213, 220, 227, 0.82)' : WATER_SILVER;
					map.setPaintProperty(layer.id, 'fill-color', color);
					if (this.waterFillCoversDepth(layer.id, layer.type)) {
						map.setPaintProperty(layer.id, 'fill-opacity', 0);
					}
				} else if (layer.type === 'line' && layer.id.startsWith('water_')) {
					map.setPaintProperty(layer.id, 'line-color', WATER_SILVER_LINE);
				} else if (layer.type === 'symbol' && layer.id.startsWith('water_')) {
					map.setPaintProperty(layer.id, 'text-color', WATER_SILVER_LABEL);
				}
			} catch {
				/* peinture absente sur ce style */
			}
		}
		this.ensureWaterGlints(map);
		this.refreshBathymetryRamp(map);
	}

	/** Gris linéaire sur la profondeur visible. */
	private refreshBathymetryRamp(map: MlMap): void {
		if (this.elevationColorsFrozen) {
			if (this.bathymetrySpan) {
				this.applyBathymetryRamp(map, this.bathymetrySpan);
			}
			return;
		}
		const span = this.bathymetrySpan ?? { deep: -400, shallow: -0.2 };
		this.applyBathymetryRamp(map, span);
		const token = ++this.bathymetryToken;
		void this.sampleVisibleDepth(map).then((range) => {
			if (token !== this.bathymetryToken || !this.elevationColors) {
				return;
			}
			if (!range) {
				if (this.bathymetrySpan) {
					this.bathymetrySpan = null;
					this.hooks?.onDepthRange?.(null);
				}
				return;
			}
			const previous = this.bathymetrySpan;
			const same = previous != null
				&& Math.abs(previous.deep - range.deep) < 1
				&& Math.abs(previous.shallow - range.shallow) < 1;
			this.bathymetrySpan = range;
			if (!same) {
				for (const target of [this.map, this.blendMap]) {
					if (target) {
						this.applyBathymetryRamp(target, range);
					}
				}
				this.hooks?.onDepthRange?.(range);
			}
		});
	}

	private applyBathymetryRamp(map: MlMap, span: { deep: number; shallow: number }): void {
		const ramp = bathymetryGrayRamp(span.deep, span.shallow) as never;
		if (map.getLayer(WATER_DEPTH_LAYER)) {
			map.setPaintProperty(WATER_DEPTH_LAYER, 'color-relief-color', ramp);
			map.setPaintProperty(WATER_DEPTH_LAYER, 'color-relief-opacity', 1);
		}
		if (map.getLayer('water_bathymetry')) {
			map.setPaintProperty('water_bathymetry', 'color-relief-color', ramp);
		}
		if (map.getLayer('water_bathymetry_vector')) {
			const depth = Math.max(1, -span.deep);
			const ramp: unknown[] = ['interpolate', ['linear'], ['to-number', ['get', 'depth'], 0]];
			for (let index = 0; index < BATHYMETRY_STEPS; index++) {
				const t = index / (BATHYMETRY_STEPS - 1);
				ramp.push(depth * t, silverDepthColor(t));
			}
			map.setPaintProperty('water_bathymetry_vector', 'fill-color', ramp as never);
		}
	}

/** Profondeurs visibles, lacs compris. Une valeur négative est une profondeur en mètres. */
	private async sampleVisibleDepth(map: MlMap): Promise<{ deep: number; shallow: number } | null> {
		let bounds: { getWest: () => number; getEast: () => number; getSouth: () => number; getNorth: () => number };
		try {
			bounds = map.getBounds();
		} catch {
			return null;
		}
		const tiles = this.depthTilesInView(bounds, map.getZoom());
		if (!tiles.length) {
			return null;
		}
		const decoded = await Promise.all(tiles.map((tile) => this.loadBathymetryTile(tile.z, tile.x, tile.y)));
		let deep = 0;
		let shallow = -Infinity;
		let count = 0;
		decoded.forEach((image, index) => {
			if (!image) {
				return;
			}
			const range = depthExtremes(image, tiles[index], bounds);
			if (!range) {
				return;
			}
			deep = Math.min(deep, range.deep);
			shallow = Math.max(shallow, range.shallow);
			count += range.count;
		});
		if (count < 2 || !Number.isFinite(shallow)) {
			return null;
		}
		return { deep, shallow };
	}

	/**
	 * Tuiles du fond visible. Le zoom suit la vue jusqu’au détail natif :
	 * un aperçu plus grossier aplatit la rade (3 m au lieu du creux réel).
	 * On recule d’un niveau seulement si la vue demanderait trop de tuiles.
	 */
	private depthTilesInView(
		bounds: { getWest: () => number; getEast: () => number; getSouth: () => number; getNorth: () => number },
		viewZoom: number
	): { z: number; x: number; y: number }[] {
		let zoom = Math.max(0, Math.min(BATHYMETRY_MAX_ZOOM, Math.floor(viewZoom)));
		let tiles = tilesCovering(bounds, zoom);
		while (tiles.length > 8 && zoom > 0) {
			zoom -= 1;
			tiles = tilesCovering(bounds, zoom);
		}
		return tiles;
	}

	private loadBathymetryTile(z: number, x: number, y: number): Promise<ImageData | null> {
		const key = `${z}/${x}/${y}`;
		const cached = this.bathymetryTiles.get(key);
		if (cached !== undefined) {
			return Promise.resolve(cached);
		}
		const url = BATHYMETRY_TILES.replace('{z}', String(z)).replace('{x}', String(x)).replace('{y}', String(y));
		return new Promise((resolve) => {
			const image = new Image();
			image.crossOrigin = 'anonymous';
			image.onload = () => {
				const canvas = document.createElement('canvas');
				canvas.width = image.width;
				canvas.height = image.height;
				const context = canvas.getContext('2d', { willReadFrequently: true });
				if (!context) {
					this.rememberBathymetryTile(key, null);
					resolve(null);
					return;
				}
				context.drawImage(image, 0, 0);
				const data = context.getImageData(0, 0, canvas.width, canvas.height);
				this.rememberBathymetryTile(key, data);
				resolve(data);
			};
			image.onerror = () => {
				this.rememberBathymetryTile(key, null);
				resolve(null);
			};
			image.src = url;
		});
	}

	private rememberBathymetryTile(key: string, data: ImageData | null): void {
		if (this.bathymetryTiles.size > 32) {
			const oldest = this.bathymetryTiles.keys().next().value;
			if (oldest) {
				this.bathymetryTiles.delete(oldest);
			}
		}
		this.bathymetryTiles.set(key, data);
	}

	/** Ces aplats sont au-dessus du fond : on les efface, l’argent de repli est dessous. */
	private waterFillCoversDepth(id: string, type: string): boolean {
		return type === 'fill' && (id.startsWith('water_area_') || id === 'water_intermittent');
	}

	private waterPaintProp(id: string, type: string): string | null {
		if (id === 'water_bathymetry') {
			return 'color-relief-color';
		}
		if (id === 'water_area_texture') {
			return 'fill-opacity';
		}
		if (id === 'water_bathymetry_vector' || id === 'water_intermittent' || (type === 'fill' && id.startsWith('water_area_'))) {
			return 'fill-color';
		}
		if (type === 'line' && id.startsWith('water_')) {
			return 'line-color';
		}
		if (type === 'symbol' && id.startsWith('water_')) {
			return 'text-color';
		}
		return null;
	}

	private ensureWaterGlints(map: MlMap): void {
		const ocean = map.getStyle()?.layers?.find((layer) => layer.id === 'water_area_ocean' || layer.id === 'water_area_inland');
		if (!ocean || ocean.type !== 'fill' || !ocean.source || !map.getSource(ocean.source)) {
			return;
		}
		const sourceLayer = ocean['source-layer'];
		const inland = ['all', ['==', ['geometry-type'], 'Polygon'], ['!=', ['get', 'type'], 'ocean']];
		this.ensureWaterFillLayer(map, WATER_SILVER_LAYER, ocean.source, sourceLayer, inland, WATER_SILVER, this.layerAfter(map, ELEVATION_COLOR_LAYER));
		this.ensureWaterDepthLayer(map);
		for (const id of [WATER_GLINT_LAYER, WATER_SEA_GLINT_LAYER]) {
			if (map.getLayer(id)) {
				map.removeLayer(id);
			}
		}
		this.placeWaterDepthAboveSilver(map);
	}

	/** Le voile d’altitude reclasse les color-relief : le fond du lac doit rester au-dessus de l’argent. */
	private placeWaterDepthAboveSilver(map: MlMap): void {
		if (!map.getLayer(WATER_DEPTH_LAYER)) {
			return;
		}
		const aboveSilver = map.getLayer(WATER_SILVER_LAYER)
			? this.layerAfter(map, WATER_SILVER_LAYER)
			: this.layerAfter(map, ELEVATION_COLOR_LAYER);
		if (aboveSilver && aboveSilver !== WATER_DEPTH_LAYER) {
			map.moveLayer(WATER_DEPTH_LAYER, aboveSilver);
		}
	}

	/**
	 * Fond mesuré des lacs et de la mer, au-dessus de l’argent uni.
	 * La terre (code 2) reste transparente, donc le relief terrestre n’est pas recouvert.
	 * Le calque marin d’origine est masqué : il met les lacs à l’altitude 0.
	 */
	private ensureWaterDepthLayer(map: MlMap): void {
		if (!map.getSource(WATER_DEPTH_SOURCE)) {
			map.addSource(WATER_DEPTH_SOURCE, {
				type: 'raster-dem',
				tiles: [BATHYMETRY_TILES],
				tileSize: 512,
				minzoom: 0,
				maxzoom: BATHYMETRY_MAX_ZOOM,
				encoding: 'terrarium',
				attribution: '© <a href="https://openwaters.io/charts/seascape">Open Waters</a>'
			});
		}
		if (!map.getLayer(WATER_DEPTH_LAYER)) {
			const before = map.getLayer(WATER_SILVER_LAYER)
				? this.layerAfter(map, WATER_SILVER_LAYER)
				: this.layerAfter(map, ELEVATION_COLOR_LAYER);
			map.addLayer({
				id: WATER_DEPTH_LAYER,
				type: 'color-relief',
				source: WATER_DEPTH_SOURCE,
				paint: {
					'color-relief-opacity': 1,
					'color-relief-color': bathymetryGrayRamp(-400, -0.2) as never
				}
			}, before);
		}
		if (!map.getLayer('water_bathymetry')) {
			return;
		}
		const saved = this.waterPaintRestore.get(map);
		if (saved && !saved.some((item) => item.layerId === 'water_bathymetry' && item.prop === 'color-relief-opacity')) {
			let opacity: unknown = 1;
			try {
				opacity = map.getPaintProperty('water_bathymetry', 'color-relief-opacity' as never);
			} catch {
				opacity = 1;
			}
			saved.push({ layerId: 'water_bathymetry', prop: 'color-relief-opacity', value: opacity ?? 1 });
		}
		map.setPaintProperty('water_bathymetry', 'color-relief-opacity', 0);
	}

	private ensureWaterFillLayer(map: MlMap, id: string, source: string, sourceLayer: string | undefined, filter: unknown[], color: string, before: string | undefined): void {
		if (map.getLayer(id) || (before && !map.getLayer(before))) {
			return;
		}
		map.addLayer({
			id,
			type: 'fill',
			source,
			...(sourceLayer ? { 'source-layer': sourceLayer } : {}),
			filter: filter as never,
			paint: { 'fill-color': color }
		}, before);
	}

	private layerAfter(map: MlMap, id: string): string | undefined {
		const layers = map.getStyle()?.layers ?? [];
		const index = layers.findIndex((layer) => layer.id === id);
		return index >= 0 ? layers[index + 1]?.id : undefined;
	}

	private restoreWaterPaint(map: MlMap): void {
		for (const id of [WATER_GLINT_LAYER, WATER_SEA_GLINT_LAYER, WATER_DEPTH_LAYER, WATER_SILVER_LAYER]) {
			if (map.getLayer(id)) {
				map.removeLayer(id);
			}
		}
		const hadDepth = this.bathymetrySpan != null;
		this.bathymetrySpan = null;
		this.bathymetryToken += 1;
		if (hadDepth) {
			this.hooks?.onDepthRange?.(null);
		}
		const saved = this.waterPaintRestore.get(map);
		this.waterPaintRestore.delete(map);
		if (!saved) {
			return;
		}
		for (const item of saved) {
			if (!map.getLayer(item.layerId)) {
				continue;
			}
			try {
				map.setPaintProperty(item.layerId, item.prop as never, item.value as never);
			} catch {
				/* le style a déjà repris la main */
			}
		}
	}

	/**
	 * Première information du style : courbes, routes, frontières, remontées, textes.
	 * Le voile se pose juste en dessous, le relief et l’ombrage restent en dessous du voile.
	 */
	private elevationColorAnchor(map: MlMap): string | undefined {
		const layers = map.getStyle()?.layers ?? [];
		for (const layer of layers) {
			if (this.staysAboveElevationColor(layer)) {
				return layer.id;
			}
		}
		return undefined;
	}

	private staysAboveElevationColor(layer: { id: string; type: string }): boolean {
		if (layer.id === ELEVATION_COLOR_LAYER) {
			return false;
		}
		if (layer.id === 'relief-traces-line' || layer.id === 'relief-traces-ends') {
			return true;
		}
		if (TRAIL_RASTERS.some((spec) => spec.id === layer.id)) {
			return true;
		}
		if (layer.type === 'line' || layer.type === 'symbol' || layer.type === 'fill-extrusion') {
			return true;
		}
		return layer.type === 'fill' && (layer.id.startsWith('building_') || layer.id.startsWith('road_'));
	}

	/** Ombrage et rasters de terrain : sous le voile, sinon ils recouvrent les couleurs ou les tracés. */
	private terrainBelowElevationColor(layer: { id: string; type: string }): boolean {
		if (layer.id === ELEVATION_COLOR_LAYER || layer.id === WATER_DEPTH_LAYER || this.staysAboveElevationColor(layer)) {
			return false;
		}
		return layer.type === 'hillshade' || layer.type === 'raster' || layer.type === 'color-relief';
	}

	private sinkTerrainUnderElevationColors(map: MlMap, before: string | undefined): void {
		const ids = (map.getStyle()?.layers ?? [])
			.filter((layer) => this.terrainBelowElevationColor(layer))
			.map((layer) => layer.id);
		for (const id of ids) {
			this.moveLayerBefore(map, id, before, true);
		}
	}

	private moveLayerBefore(map: MlMap, id: string, before: string | undefined, remember: boolean): void {
		if (!before || id === before || !map.getLayer(id) || !map.getLayer(before)) {
			return;
		}
		const layers = map.getStyle()?.layers ?? [];
		const from = layers.findIndex((layer) => layer.id === id);
		const to = layers.findIndex((layer) => layer.id === before);
		if (from < 0 || to < 0 || from < to) {
			return;
		}
		if (remember) {
			const moves = this.elevationTerrainMoves.get(map) ?? [];
			moves.push({ id, before: layers[from + 1]?.id });
			this.elevationTerrainMoves.set(map, moves);
		}
		map.moveLayer(id, before);
	}

	private restoreElevationTerrain(map: MlMap): void {
		const moves = this.elevationTerrainMoves.get(map);
		if (!moves?.length) {
			return;
		}
		this.elevationTerrainMoves.delete(map);
		for (let index = moves.length - 1; index >= 0; index--) {
			const move = moves[index];
			if (!map.getLayer(move.id)) {
				continue;
			}
			if (move.before && map.getLayer(move.before)) {
				map.moveLayer(move.id, move.before);
			} else {
				map.moveLayer(move.id);
			}
		}
	}

	/**
	 * `isStyleLoaded()` stays false while tiles or sprites are still arriving,
	 * and `style.load` does not fire again. Waiting on it dropped ski, trails
	 * and the other switches, above all on the second map once it covers the first.
	 */
	private styleDocumentReady(map: MlMap): boolean {
		try {
			const style = map.getStyle();
			return !!style && Object.keys(style.sources ?? {}).length > 0;
		} catch {
			return false;
		}
	}

	private trailsMissing(map: MlMap): boolean {
		if (!this.styleDocumentReady(map)) {
			return false;
		}
		try {
			for (const spec of TRAIL_RASTERS) {
				if (this.trailOverlays[spec.key] && !map.getLayer(spec.id)) {
					return true;
				}
			}
			return false;
		} catch {
			return true;
		}
	}

	private queueOverlayApply(map: MlMap, apply: () => void, failed = false): void {
		if (map !== this.map && map !== this.blendMap) {
			return;
		}
		if (failed) {
			const attempts = (this.overlayRetryFailures.get(map) ?? 0) + 1;
			this.overlayRetryFailures.set(map, attempts);
			if (attempts > 8) {
				return;
			}
		}
		if ((this.overlayRetryToken.get(map) ?? 0) !== 0) {
			return;
		}
		const token = ++this.overlayRetrySerial;
		this.overlayRetryToken.set(map, token);
		const run = (): void => {
			if (this.overlayRetryToken.get(map) !== token) {
				return;
			}
			this.overlayRetryToken.set(map, 0);
			if (map !== this.map && map !== this.blendMap) {
				return;
			}
			apply();
		};
		map.once('style.load', run);
		map.once('idle', run);
	}

	private applyTrailOverlays(map: MlMap | null): void {
		if (!map || (map !== this.map && map !== this.blendMap)) {
			return;
		}
		if (!this.styleDocumentReady(map)) {
			this.queueOverlayApply(map, () => this.applyTrailOverlays(map));
			return;
		}
		let ok = true;
		for (const spec of TRAIL_RASTERS) {
			ok = this.syncRasterTrail(map, spec.id, spec.tiles, this.trailOverlays[spec.key], this.trailAnchor(map, spec.id)) && ok;
		}
		if (!ok) {
			this.queueOverlayApply(map, () => this.applyTrailOverlays(map), true);
			return;
		}
		this.overlayRetryFailures.set(map, 0);
	}

	/** Next trail already on the map, else the trace, so a newly enabled layer keeps its order. */
	private trailAnchor(map: MlMap, id: string): string | undefined {
		const index = TRAIL_RASTERS.findIndex((spec) => spec.id === id);
		for (let i = index + 1; i < TRAIL_RASTERS.length; i++) {
			if (map.getLayer(TRAIL_RASTERS[i].id)) {
				return TRAIL_RASTERS[i].id;
			}
		}
		return map.getLayer('relief-traces-line') ? 'relief-traces-line' : undefined;
	}

	private syncRasterTrail(map: MlMap, id: string, tiles: string, visible: boolean, before: string | undefined): boolean {
		try {
			if (!visible) {
				if (map.getLayer(id)) {
					map.removeLayer(id);
				}
				if (map.getSource(id)) {
					map.removeSource(id);
				}
				return true;
			}
			if (!map.getSource(id)) {
				map.addSource(id, { type: 'raster', tiles: [tiles], tileSize: 256, maxzoom: 18 });
			}
			if (!map.getLayer(id)) {
				const layer = {
					id,
					type: 'raster' as const,
					source: id,
					paint: { 'raster-opacity': 0.95 }
				};
				if (before && map.getLayer(before)) {
					map.addLayer(layer, before);
				} else {
					map.addLayer(layer);
				}
			}
			return true;
		} catch (err) {
			console.error('[Maptoolkit] trail overlay failed', err);
			return false;
		}
	}

	private ensureOverlayLayers(map: MlMap): void {
		if (!map.getSource(TRACE_SOURCE)) {
			map.addSource(TRACE_SOURCE, { type: 'geojson', data: EMPTY });
			map.addLayer({
				id: 'relief-traces-line',
				type: 'line',
				source: TRACE_SOURCE,
				filter: ['==', ['geometry-type'], 'LineString'],
				layout: { 'line-cap': 'round', 'line-join': 'round' },
				paint: {
					'line-color': ['get', 'color'],
					'line-width': 4,
					'line-opacity': 0.95
				}
			});
			map.addLayer({
				id: 'relief-traces-ends',
				type: 'circle',
				source: TRACE_SOURCE,
				filter: ['==', ['geometry-type'], 'Point'],
				paint: {
					'circle-radius': 6,
					'circle-color': ['get', 'color'],
					'circle-stroke-width': 2,
					'circle-stroke-color': '#ffffff'
				}
			});
		}
	}

	private applyTraces(): void {
		const data = tracesToGeoJson(this.traces) as Parameters<GeoJSONSource['setData']>[0];
		for (const map of [this.map, this.blendMap]) {
			const source = map?.getSource(TRACE_SOURCE) as GeoJSONSource | undefined;
			source?.setData(data);
		}
	}

	/**
	 * Point rouge et épingle, au-dessus des deux cartes.
	 * Un marqueur posé sur la première seule disparaît quand le curseur passe sur la seconde.
	 */
	private applyGps(): void {
		const point = this.gps;
		if (!point || !Number.isFinite(point.lat) || !Number.isFinite(point.lng)) {
			this.gpsMarker?.remove();
			this.gpsMarker = null;
			return;
		}
		const overlay = this.ensureMarkerOverlay();
		if (!overlay) {
			return;
		}
		if (!this.gpsMarker) {
			const el = document.createElement('div');
			el.className = 'tv-relief-gps';
			overlay.appendChild(el);
			this.gpsMarker = el;
		}
		this.layoutReliefMarkers();
	}

	private applyDirectionTarget(): void {
		const point = this.directionTarget;
		if (!point) {
			this.directionTargetMarker?.remove();
			this.directionTargetMarker = null;
			return;
		}
		const overlay = this.ensureMarkerOverlay();
		if (!overlay) {
			return;
		}
		if (!this.directionTargetMarker) {
			const el = document.createElement('div');
			el.className = 'tv-relief-direction-target';
			el.style.position = 'absolute';
			el.style.left = '0';
			el.style.top = '0';
			el.style.width = '22px';
			el.style.height = '22px';
			el.style.pointerEvents = 'none';
			el.innerHTML = '<svg width="22" height="22" viewBox="0 0 22 22" xmlns="http://www.w3.org/2000/svg" style="display:block">' +
				'<circle cx="11" cy="11" r="8" fill="#1d4ed8" stroke="#ffffff" stroke-width="2.5"/></svg>';
			overlay.appendChild(el);
			this.directionTargetMarker = el;
		}
		this.layoutReliefMarkers();
	}

	/** Épingle au-dessus des deux cartes : un symbole dans le mesh disparaît dès que la vue est inclinée. */
	private applyPin(): void {
		const point = this.pin;
		if (!point) {
			this.pinMarker?.remove();
			this.pinMarker = null;
			return;
		}
		const overlay = this.ensureMarkerOverlay();
		if (!overlay) {
			return;
		}
		if (!this.pinMarker) {
			const el = document.createElement('div');
			el.className = 'tv-relief-pin';
			overlay.appendChild(el);
			this.pinMarker = el;
		}
		this.pinMarker.innerHTML = `<svg width="16" height="26" viewBox="0 0 25 41" xmlns="http://www.w3.org/2000/svg" style="display:block">
			<path d="M12.5 0C5.596 0 0 5.596 0 12.5c0 12.5 12.5 28.5 12.5 28.5s12.5-16 12.5-28.5C25 5.596 19.404 0 12.5 0z" fill="#FF0000" stroke="#FFFFFF" stroke-width="1"/>
			<circle cx="12.5" cy="12.5" r="5" fill="#FFFFFF"/>
		</svg>`;
		this.layoutReliefMarkers();
	}

	private ensureMarkerOverlay(): HTMLDivElement | null {
		if (this.markerOverlay?.isConnected) {
			return this.markerOverlay;
		}
		const parent = this.host;
		if (!parent) {
			return null;
		}
		const overlay = document.createElement('div');
		overlay.className = 'trace-relief3d-markers';
		parent.appendChild(overlay);
		this.markerOverlay = overlay;
		return overlay;
	}

	private layoutReliefMarkers(): void {
		const map = this.map;
		if (!map) {
			return;
		}
		this.placeReliefMarker(this.gpsMarker, this.gps, 'center');
		this.placeReliefMarker(this.directionTargetMarker, this.directionTarget, 'center');
		this.placeReliefMarker(this.pinMarker, this.pin, 'bottom');
		this.placeReliefMarker(this.pinArrowEl, this.pinArrow ? this.pin : null, 'center');
		this.placeReliefMarker(this.photoMarkerEl, this.photoMarkerPoint, 'bottom');
		for (const pin of this.photoPins) {
			const el = this.photoPinNodes.get(pin.imageUrl);
			if (!el) {
				continue;
			}
			this.placeReliefMarker(el, pin, 'bottom');
			el.style.zIndex = pin.current ? '6' : '1';
			el.style.transformOrigin = '50% 100%';
			if (pin.current && el.style.display !== 'none') {
				el.style.transform += ' scale(1.28)';
				const overlay = el.parentElement;
				if (overlay) {
					overlay.appendChild(el);
				}
			}
		}
		for (let i = 0; i < this.placeNodes.length; i++) {
			this.placeReliefMarker(this.placeNodes[i], this.places[i] ?? null, 'center');
		}
	}

	private syncPhotoPinNodes(): void {
		const overlay = this.ensureMarkerOverlay();
		if (!overlay) {
			return;
		}
		const keep = new Set(this.photoPins.map((pin) => pin.imageUrl));
		for (const [imageUrl, node] of this.photoPinNodes) {
			if (!keep.has(imageUrl)) {
				node.remove();
				this.photoPinNodes.delete(imageUrl);
			}
		}
		for (const pin of this.photoPins) {
			let node = this.photoPinNodes.get(pin.imageUrl);
			if (!node) {
				node = this.createPhotoPinButton(pin);
				this.photoPinNodes.set(pin.imageUrl, node);
			} else {
				this.refreshPhotoPinButton(node, pin);
			}
			if (node.parentElement !== overlay) {
				overlay.appendChild(node);
			}
		}
	}

	private createPhotoPinButton(pin: ReliefPhotoPin): HTMLButtonElement {
		const button = document.createElement('button');
		button.type = 'button';
		button.className = 'tv-relief-photo-pin';
		button.style.position = 'absolute';
		button.style.left = '0';
		button.style.top = '0';
		button.style.width = '58px';
		button.style.height = '64px';
		button.style.margin = '0';
		button.style.padding = '0';
		button.style.border = '0';
		button.style.background = 'transparent';
		button.style.cursor = 'pointer';
		button.style.pointerEvents = 'auto';
		button.addEventListener('click', (event) => {
			event.stopPropagation();
			this.hooks?.onPhotoPin?.(pin.imageUrl);
		});
		this.refreshPhotoPinButton(button, pin);
		return button;
	}

	private refreshPhotoPinButton(button: HTMLButtonElement, pin: ReliefPhotoPin): void {
		button.title = pin.title || '';
		const on = pin.current === true;
		const safeUrl = (pin.thumb || pin.imageUrl || '').replace(/"/g, '%22');
		const edge = on ? '#16a34a' : '#fff';
		const shadow = '0 2px 8px rgba(0,0,0,.45)';
		const face = safeUrl
			? `<img src="${safeUrl}" alt="" draggable="false" style="width:52px;height:52px;object-fit:cover;border-radius:10px;display:block;border:3px solid ${edge};box-shadow:${shadow};background:#e8e8e8"/>`
			: `<div style="width:52px;height:52px;border-radius:10px;border:3px solid ${edge};box-shadow:${shadow};background:#d0d0d0"></div>`;
		button.innerHTML = `<div style="width:58px;display:flex;flex-direction:column;align-items:center">${face}<div style="width:0;height:0;margin-top:-1px;border-left:7px solid transparent;border-right:7px solid transparent;border-top:9px solid ${edge};filter:drop-shadow(0 1px 1px rgba(0,0,0,.35))"></div></div>`;
		button.onclick = (event) => {
			event.stopPropagation();
			this.hooks?.onPhotoPin?.(pin.imageUrl);
		};
	}

	private syncPlaceNodes(): void {
		if (!this.places.length) {
			for (const el of this.placeNodes) {
				el.remove();
			}
			this.placeNodes = [];
			return;
		}
		const overlay = this.ensureMarkerOverlay();
		if (!overlay) {
			return;
		}
		while (this.placeNodes.length > this.places.length) {
			this.placeNodes.pop()?.remove();
		}
		for (let i = 0; i < this.places.length; i++) {
			const place = this.places[i];
			let el = this.placeNodes[i];
			if (!el?.isConnected) {
				el = document.createElement('div');
				el.className = 'tv-relief-place';
				el.addEventListener('click', (event) => {
					event.stopPropagation();
					const index = this.placeNodes.indexOf(el as HTMLDivElement);
					const hit = this.places[index];
					if (hit) {
						this.hooks?.onPlace?.(hit);
					}
				});
				overlay.appendChild(el);
				this.placeNodes[i] = el;
			}
			el.dataset['kind'] = place.kind;
			el.title = place.name;
			el.classList.toggle('tv-relief-place--on', this.placeKey(place) === this.activePlaceKey);
		}
	}

	private applyActivePlace(): void {
		for (let i = 0; i < this.placeNodes.length; i++) {
			const el = this.placeNodes[i];
			const place = this.places[i];
			if (!el || !place) {
				continue;
			}
			el.classList.toggle('tv-relief-place--on', this.placeKey(place) === this.activePlaceKey);
		}
	}

	private placeKey(place: ReliefPlaceMark): string {
		return `${place.kind}|${place.lat.toFixed(5)}|${place.lng.toFixed(5)}|${place.name}`;
	}

	private placeReliefMarker(
		el: HTMLElement | null,
		point: { lat: number; lng: number } | null,
		anchor: 'center' | 'bottom'
	): void {
		const map = this.map;
		if (!el || !map || !point) {
			return;
		}
		const p = map.project([point.lng, point.lat]);
		if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) {
			el.style.display = 'none';
			return;
		}
		el.style.display = '';
		const shift = anchor === 'bottom' ? 'translate(-50%, -100%)' : 'translate(-50%, -50%)';
		el.style.transform = `translate(${p.x}px, ${p.y}px) ${shift}`;
	}

	private ensureStationOverlay(): HTMLDivElement | null {
		if (this.stationOverlay?.isConnected) {
			return this.stationOverlay;
		}
		const parent = this.host;
		if (!parent) {
			return null;
		}
		const overlay = document.createElement('div');
		overlay.className = 'trace-relief3d-stations';
		overlay.addEventListener('click', (event) => {
			this.stationClick?.(event);
		});
		parent.appendChild(overlay);
		this.stationOverlay = overlay;
		return overlay;
	}

	private clearWeatherStations(): void {
		this.stationLabels = [];
		this.stationNodes.clear();
		this.stationClick = null;
		this.stationHover = null;
		this.stationOverlay?.remove();
		this.stationOverlay = null;
		if (this.elevationTimer != null) {
			window.clearTimeout(this.elevationTimer);
			this.elevationTimer = null;
		}
		this.elevationColors = false;
		this.elevationColorsFrozen = false;
		this.lastElevationRange = null;
	}

	private syncWeatherStationNodes(): void {
		if (!this.stationLabels.length) {
			this.stationNodes.clear();
			this.stationOverlay?.remove();
			this.stationOverlay = null;
			return;
		}
		const overlay = this.ensureStationOverlay();
		if (!overlay) {
			return;
		}
		const next = new Set(this.stationLabels.map((label) => label.key));
		for (const [key, el] of this.stationNodes) {
			if (!next.has(key)) {
				el.remove();
				this.stationNodes.delete(key);
			}
		}
		for (const label of this.stationLabels) {
			let el = this.stationNodes.get(label.key);
			if (!el) {
				el = document.createElement('div');
				el.className = 'trace-relief-station';
				el.addEventListener('mouseenter', () => this.stationHover?.(label.key));
				overlay.appendChild(el);
				this.stationNodes.set(label.key, el);
			}
			if (el.dataset['stamp'] !== `${label.html}\n${label.tooltipHtml}`) {
				el.dataset['stamp'] = `${label.html}\n${label.tooltipHtml}`;
				el.innerHTML =
					`${label.html}<div class="trace-relief-station-tip mf-temp-tooltip">${label.tooltipHtml}</div>`;
			}
			el.dataset['w'] = String(label.width);
		}
	}

	private layoutWeatherStations(): void {
		const map = this.map;
		if (!map || !this.stationLabels.length) {
			return;
		}
		const canvas = map.getCanvas();
		const w = canvas.clientWidth;
		const h = canvas.clientHeight;
		const placed: Array<{ x: number; y: number; w: number; h: number }> = [];
		for (const label of this.stationLabels) {
			const el = this.stationNodes.get(label.key);
			if (!el) {
				continue;
			}
			const p = map.project([label.lng, label.lat]);
			if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) {
				el.style.display = 'none';
				continue;
			}
			const width = label.width;
			const rect = { x: p.x - width / 2, y: p.y - 10, w: width, h: 20 };
			const outside = p.x < -48 || p.y < -48 || p.x > w + 48 || p.y > h + 48;
			if (outside || stationLabelOverlaps(rect, placed)) {
				el.style.display = 'none';
				continue;
			}
			placed.push(rect);
			el.style.display = '';
			el.style.transform = `translate(${p.x}px, ${p.y}px)`;
		}
	}

	private createBlendMap(): void {
		if (angularZoneCurrent()) {
			runOutsideAngularZone(() => this.createBlendMap());
			return;
		}
		const source = this.map;
		const parent = this.host;
		if (!source || !parent) {
			return;
		}
		this.blendReady = false;
		const host = document.createElement('div');
		host.className = 'trace-relief3d-blend';
		host.style.position = 'absolute';
		host.style.inset = '0';
		host.style.zIndex = '4';
		host.style.pointerEvents = 'none';
		host.style.opacity = '0';
		parent.appendChild(host);
		this.blendHost = host;
		const center = source.getCenter();
		const elevation = source.getCenterElevation();
		this.blendContentReady = false;
		const map = new MlMap({
			container: host,
			style: { version: 8, sources: {}, layers: [] },
			transformRequest: maptoolkitTransformRequest,
			center,
			zoom: clampZoom(source.getZoom()),
			pitch: source.getPitch(),
			bearing: source.getBearing(),
			roll: source.getRoll(),
			elevation: Number.isFinite(elevation) ? elevation : 0,
			interactive: false,
			attributionControl: false,
			maxPitch: SKY_PITCH,
			maxZoom: MAX_ZOOM,
			/*
			 * La carte du dessous a déjà désactivé ce recalage. S’il reste actif ici,
			 * MapLibre repose le centre sur le relief de CE style et les deux vues se décalent dès qu’on incline.
			 */
			centerClampedToGround: false,
			canvasContextAttributes: {
				powerPreference: 'default',
				failIfMajorPerformanceCaveat: false
			}
		});
		ignoreMissingStyleIcons(map);
		this.blendMap = map;
		const epoch = ++this.blendEpoch;
		let terrainOn = false;
		let acceptTiles = false;
		const syncIfCurrent = (): void => {
			if (this.blendMap === map && epoch === this.blendEpoch) {
				this.syncBlendCamera();
			}
		};
		const revealIfSettled = (): void => {
			if (this.blendMap !== map || epoch !== this.blendEpoch || !terrainOn) {
				return;
			}
			const giveUp = (this.overlayRetryFailures.get(map) ?? 0) > 8;
			if (!this.blendReady || (this.trailsMissing(map) && !giveUp)) {
				syncIfCurrent();
				this.paintBlendOverlays(map);
			}
			this.markBlendReady(map);
		};
		map.on('style.load', () => {
			if (this.blendMap !== map || epoch !== this.blendEpoch) {
				return;
			}
			if (Object.keys(map.getStyle()?.sources ?? {}).length > 0) {
				acceptTiles = true;
			}
			this.elevationTerrainMoves.delete(map);
			this.waterPaintRestore.delete(map);
			this.elevationCoverRestore.delete(map);
			this.paintBlendOverlays(map);
			syncIfCurrent();
			map.resize();
		});
		map.on('terrain', () => {
			if (!map.getTerrain()) {
				return;
			}
			terrainOn = true;
			syncIfCurrent();
			if (this.blendMap === map && epoch === this.blendEpoch) {
				this.paintBlendOverlays(map);
				this.markBlendReady(map);
			}
		});
		map.on('idle', revealIfSettled);
		map.on('data', (event: { dataType?: string; sourceId?: string; tile?: unknown }) => {
			if (!acceptTiles || this.blendMap !== map || this.blendContentReady) {
				return;
			}
			if (event.dataType === 'source' && event.tile && event.sourceId && isBasemapSheetSource(event.sourceId)) {
				this.blendContentReady = true;
				this.markBlendReady(map);
			}
		});
		this.armBlendSettle(map);
		requestAnimationFrame(() => {
			if (this.blendMap === map) {
				map.resize();
				syncIfCurrent();
			}
		});
		const blendStyle = this.blendStyle;
		if (blendStyle) {
			void this.whenStyleMayLoad(blendStyle).then(() => {
				if (this.blendMap !== map || epoch !== this.blendEpoch || this.blendStyle !== blendStyle) {
					return;
				}
				map.setStyle(blendStyle, { diff: false, transformStyle: styleWithoutCamera });
			});
		}
	}

	/** Trace, sentiers, pistes et couleurs : la 2e carte les redessine, sinon le curseur les cache. */
	private paintBlendOverlays(map: MlMap): void {
		if (this.blendMap !== map) {
			return;
		}
		if (!this.styleDocumentReady(map)) {
			this.queueOverlayApply(map, () => this.paintBlendOverlays(map));
			return;
		}
		try {
			this.enableTerrain(map);
			this.applyBuildingVolumes(map);
			this.sharpenCloseRelief(map);
			this.applyTrailOverlays(map);
			this.ensureOverlayLayers(map);
			this.applyTraces();
			this.applyElevationColors();
			this.markBlendReady(map);
			this.applyLabelSymbolVisibility();
			this.paintMapDetailLines(map);
		} catch (err) {
			console.error('[Maptoolkit] blend overlays failed', err);
			this.queueOverlayApply(map, () => this.paintBlendOverlays(map), true);
		}
	}

	/** Show the second map once its terrain exists and one of its own tiles has painted. */
	private markBlendReady(map: MlMap): void {
		if (this.blendMap !== map || this.blendReady || !map.getTerrain() || !this.blendContentReady) {
			return;
		}
		if (this.blendSettleTimer != null) {
			window.clearTimeout(this.blendSettleTimer);
			this.blendSettleTimer = null;
		}
		this.blendReady = true;
		this.applyBlendOpacity();
	}

	/** If the sheet never answers, still open the slider instead of leaving a blank map. */
	private armBlendSettle(map: MlMap): void {
		if (this.blendSettleTimer != null) {
			window.clearTimeout(this.blendSettleTimer);
		}
		this.blendSettleTimer = window.setTimeout(() => {
			this.blendSettleTimer = null;
			if (this.blendMap !== map || this.blendContentReady) {
				return;
			}
			this.blendContentReady = true;
			this.markBlendReady(map);
		}, 1200);
	}

	/** Le curseur à 0 garde la 2e carte, invisible, pour qu’elle soit déjà calée au retour. */
	private applyBlendOpacity(): void {
		if (this.blendHost) {
			this.blendHost.style.opacity = String(this.blendReady ? this.blendOpacity : 0);
		}
	}

	private syncBlendCamera(): void {
		const source = this.map;
		const target = this.blendMap;
		if (!source || !target) {
			return;
		}
		const center = source.getCenter();
		const zoom = source.getZoom();
		const pitch = source.getPitch();
		const bearing = source.getBearing();
		const roll = source.getRoll();
		const elevation = source.getCenterElevation();
		const current = target.getCenter();
		const sameView = Math.abs(current.lng - center.lng) < 1e-8
			&& Math.abs(current.lat - center.lat) < 1e-8
			&& Math.abs(target.getZoom() - zoom) < 1e-4
			&& Math.abs(target.getPitch() - pitch) < 0.02
			&& Math.abs(target.getBearing() - bearing) < 0.02
			&& Math.abs(target.getRoll() - roll) < 0.02
			&& Math.abs(target.getCenterElevation() - elevation) < 0.25;
		if (sameView) {
			return;
		}
		target.jumpTo({
			center,
			zoom,
			pitch,
			bearing,
			roll,
			elevation: Number.isFinite(elevation) ? elevation : 0
		});
	}

	private destroyBlend(): void {
		this.blendEpoch++;
		this.blendStyle = null;
		this.blendOpacity = 0;
		this.blendReady = false;
		this.blendContentReady = false;
		if (this.blendSettleTimer != null) {
			window.clearTimeout(this.blendSettleTimer);
			this.blendSettleTimer = null;
		}
		if (this.blendMap) {
			this.blendMap.remove();
			this.blendMap = null;
		}
		this.blendHost?.remove();
		this.blendHost = null;
	}

	/**
	 * The second map is one opaque canvas, so it covers the names of the map underneath.
	 * A transparent copy of the vector style's symbol layers is drawn above both.
	 */
	private syncLabelOverlay(): void {
		if (angularZoneCurrent()) {
			runOutsideAngularZone(() => this.syncLabelOverlay());
			return;
		}
		const desired = this.desiredLabelStyle();
		if (!desired || !this.host || !this.map) {
			this.destroyLabelMap();
			this.applyLabelSymbolVisibility();
			return;
		}
		if (this.labelMap && this.labelStyleUrl === desired.url) {
			this.syncLabelCamera();
			this.applyLabelSymbolVisibility();
			return;
		}
		this.destroyLabelMap();
		this.labelStyleUrl = desired.url;
		this.createLabelMap(desired.url);
		this.applyLabelSymbolVisibility();
	}

	private desiredLabelStyle(): { url: string; source: 'primary' | 'blend' | 'none' } | null {
		const primary = typeof this.activeStyle === 'string' ? this.activeStyle : null;
		const primaryRaster = this.activeStyle != null && typeof this.activeStyle !== 'string';
		const blendVisible = !!this.blendMap && this.blendOpacity > 0;
		const blend = typeof this.blendStyle === 'string' && blendVisible ? this.blendStyle : null;
		const blendRaster = blendVisible && this.blendStyle != null && typeof this.blendStyle !== 'string';
		// A 2D sheet covers the map under it. The 3D names stay in front of that sheet.
		if (primary && blendRaster) {
			return { url: primary, source: 'primary' };
		}
		if (primaryRaster && blend) {
			return { url: blend, source: 'blend' };
		}
		if (!this.labelsOnTop) {
			return null;
		}
		if (primary && blendVisible) {
			return { url: primary, source: 'primary' };
		}
		if (blend) {
			return { url: blend, source: 'blend' };
		}
		if (!primary) {
			return { url: MAPTOOLKIT_PLACE_NAMES_STYLE, source: 'none' };
		}
		return null;
	}

	private createLabelMap(styleUrl: string): void {
		const source = this.map;
		const parent = this.host;
		if (!source || !parent) {
			return;
		}
		this.labelReady = false;
		const host = document.createElement('div');
		host.className = 'trace-relief3d-labels';
		host.style.position = 'absolute';
		host.style.inset = '0';
		host.style.zIndex = '5';
		host.style.pointerEvents = 'none';
		host.style.opacity = '0';
		parent.appendChild(host);
		this.labelHost = host;
		const center = source.getCenter();
		const elevation = source.getCenterElevation();
		const map = new MlMap({
			container: host,
			style: { version: 8, sources: {}, layers: [] },
			transformRequest: maptoolkitTransformRequest,
			center,
			zoom: clampZoom(source.getZoom()),
			pitch: source.getPitch(),
			bearing: source.getBearing(),
			roll: source.getRoll(),
			elevation: Number.isFinite(elevation) ? elevation : 0,
			interactive: false,
			attributionControl: false,
			maxPitch: SKY_PITCH,
			maxZoom: MAX_ZOOM,
			centerClampedToGround: false,
			canvasContextAttributes: {
				powerPreference: 'default',
				failIfMajorPerformanceCaveat: false
			}
		});
		ignoreMissingStyleIcons(map);
		this.labelMap = map;
		const epoch = ++this.labelEpoch;
		const reveal = (): void => {
			if (this.labelMap !== map || epoch !== this.labelEpoch || !map.getTerrain()) {
				return;
			}
			this.labelReady = true;
			if (this.labelHost) {
				this.labelHost.style.opacity = '1';
			}
			this.syncLabelCamera();
			this.applyLabelSymbolVisibility();
		};
		map.on('style.load', () => {
			if (this.labelMap !== map || epoch !== this.labelEpoch) {
				return;
			}
			this.enableTerrain(map);
			hideOverlaySky(map);
			reveal();
			map.resize();
		});
		map.on('terrain', reveal);
		map.on('idle', reveal);
		void whenMaptoolkitReady().then(() => {
			if (this.labelMap !== map || epoch !== this.labelEpoch) {
				return;
			}
			map.setStyle(styleUrl, { diff: false, transformStyle: symbolLayersOnly });
		});
	}

	private syncLabelCamera(): void {
		this.syncOverlayCamera(this.labelMap);
	}

	private syncOverlayCamera(target: MlMap | null): void {
		const source = this.map;
		if (!source || !target) {
			return;
		}
		const center = source.getCenter();
		const zoom = source.getZoom();
		const pitch = source.getPitch();
		const bearing = source.getBearing();
		const roll = source.getRoll();
		const elevation = source.getCenterElevation();
		const current = target.getCenter();
		const sameView = Math.abs(current.lng - center.lng) < 1e-8
			&& Math.abs(current.lat - center.lat) < 1e-8
			&& Math.abs(target.getZoom() - zoom) < 1e-4
			&& Math.abs(target.getPitch() - pitch) < 0.02
			&& Math.abs(target.getBearing() - bearing) < 0.02
			&& Math.abs(target.getRoll() - roll) < 0.02
			&& Math.abs(target.getCenterElevation() - elevation) < 0.25;
		if (sameView) {
			return;
		}
		target.jumpTo({
			center,
			zoom,
			pitch,
			bearing,
			roll,
			elevation: Number.isFinite(elevation) ? elevation : 0
		});
	}

	/** Hide the copied names on their own map so the overlay is the only copy. */
	private applyLabelSymbolVisibility(): void {
		const desired = this.labelReady ? this.desiredLabelStyle() : null;
		if (this.map) {
			this.setSymbolVisibility(this.map, desired?.source !== 'primary');
		}
		if (this.blendMap) {
			this.setSymbolVisibility(this.blendMap, desired?.source !== 'blend');
		}
	}

	private setSymbolVisibility(map: MlMap, visible: boolean): void {
		const visibility = visible ? 'visible' : 'none';
		for (const layer of map.getStyle()?.layers ?? []) {
			if (layer.type !== 'symbol' || layer.id.startsWith('relief-') || !map.getLayer(layer.id)) {
				continue;
			}
			try {
				if (map.getLayoutProperty(layer.id, 'visibility') === visibility) {
					continue;
				}
				map.setLayoutProperty(layer.id, 'visibility', visibility);
			} catch {
				/* style reload removed the layer */
			}
		}
	}

	private syncDetailOverlay(): void {
		this.destroyDetailMap();
		this.paintMapDetailLines(this.map);
		this.paintMapDetailLines(this.blendMap);
	}

	/**
	 * Draw the traces on the basemap itself. A transparent map drawn on top has
	 * no opaque mountain, so a line on the far slope stays visible.
	 */
	private paintMapDetailLines(map: MlMap | null): void {
		if (this.detailMap) {
			this.destroyDetailMap();
		}
		if (!map) {
			return;
		}
		if (!this.styleDocumentReady(map)) {
			this.queueOverlayApply(map, () => this.paintMapDetailLines(map));
			return;
		}
		this.restoreNativeDetailLines(map);
		if (!this.detailLinesOn) {
			this.removeBakedDetailLines(map);
			return;
		}
		const epoch = this.detailEpoch;
		void this.bakeDetailLines(map, epoch);
	}

	private async bakeDetailLines(map: MlMap, epoch: number): Promise<void> {
		try {
			const style = await maptoolkitDetailStyle();
			if (epoch !== this.detailEpoch || !this.detailLinesOn) {
				return;
			}
			if (map !== this.map && map !== this.blendMap) {
				return;
			}
			if (!this.styleDocumentReady(map)) {
				return;
			}
			const missing = style.layers.filter((layer) => !map.getLayer(layer.id));
			if (missing.length === 0) {
				return;
			}
			const spec = style.sources['mtk'];
			if (spec && !map.getSource(RELIEF_DETAIL_SOURCE)) {
				map.addSource(RELIEF_DETAIL_SOURCE, spec);
			}
			if (style.glyphs && !map.getGlyphs()) {
				map.setGlyphs(style.glyphs);
			}
			this.ensureDetailSprite(map, style.sprite);
			for (const layer of missing) {
				if (epoch !== this.detailEpoch || !this.detailLinesOn) {
					return;
				}
				if (!map.getLayer(layer.id)) {
					const copy = JSON.parse(JSON.stringify(layer)) as LayerSpecification;
					if ('source' in copy) {
						copy.source = RELIEF_DETAIL_SOURCE;
					}
					map.addLayer(copy, this.detailInsertBefore(map));
				}
			}
		} catch (err) {
			console.error('[Maptoolkit] detail lines failed', err);
		}
	}

	private ensureDetailSprite(map: MlMap, sprite: StyleSpecification['sprite']): void {
		if (!sprite || map.getSprite().length > 0) {
			return;
		}
		if (typeof sprite === 'string') {
			map.setSprite(sprite);
			return;
		}
		for (const entry of sprite) {
			if (entry.id && entry.url) {
				map.addSprite(entry.id, entry.url);
			}
		}
	}

	/** Above the basemap and the altitude veil, under trails, the trace and labels. */
	private detailInsertBefore(map: MlMap): string | undefined {
		const detail = maptoolkitDetailLayerIds();
		const trails = new Set(TRAIL_RASTERS.map((spec) => spec.id));
		for (const layer of map.getStyle()?.layers ?? []) {
			if (detail.has(layer.id)) {
				continue;
			}
			if (
				layer.id === ELEVATION_COLOR_LAYER
				|| layer.id === WATER_DEPTH_LAYER
				|| layer.id === 'relief-raster-bg'
				|| layer.id.startsWith('relief-raster-')
			) {
				continue;
			}
			if (
				trails.has(layer.id)
				|| layer.id === 'relief-traces-line'
				|| layer.id === 'relief-traces-ends'
				|| layer.type === 'symbol'
				|| layer.type === 'fill-extrusion'
			) {
				return layer.id;
			}
		}
		return undefined;
	}

	/** A Maptoolkit basemap already draws these. Keep that copy; it sits on the relief. */
	private restoreNativeDetailLines(map: MlMap): void {
		for (const id of maptoolkitDetailLayerIds()) {
			const layer = map.getLayer(id) as { source?: string } | undefined;
			if (!layer || layer.source === RELIEF_DETAIL_SOURCE) {
				continue;
			}
			try {
				if (map.getLayoutProperty(id, 'visibility') === 'none') {
					map.setLayoutProperty(id, 'visibility', 'visible');
				}
			} catch {
				/* style reload removed the layer */
			}
		}
	}

	private removeBakedDetailLines(map: MlMap): void {
		for (const id of maptoolkitDetailLayerIds()) {
			const layer = map.getLayer(id) as { source?: string } | undefined;
			if (!layer || layer.source !== RELIEF_DETAIL_SOURCE) {
				continue;
			}
			try {
				map.removeLayer(id);
			} catch {
				/* style reload already dropped it */
			}
		}
		if (map.getSource(RELIEF_DETAIL_SOURCE)) {
			try {
				map.removeSource(RELIEF_DETAIL_SOURCE);
			} catch {
				/* a layer still holds it */
			}
		}
	}

	private destroyDetailMap(): void {
		this.detailEpoch++;
		this.detailReady = false;
		if (this.detailMap) {
			this.detailMap.remove();
			this.detailMap = null;
		}
		this.detailHost?.remove();
		this.detailHost = null;
	}

	private destroyLabelMap(): void {
		this.labelEpoch++;
		this.labelStyleUrl = '';
		this.labelReady = false;
		if (this.labelMap) {
			this.labelMap.remove();
			this.labelMap = null;
		}
		this.labelHost?.remove();
		this.labelHost = null;
	}

	private applyFit(): void {
		const map = this.map;
		if (!this.fitRequested || !map) {
			return;
		}
		if (!map.isStyleLoaded()) {
			map.once('idle', () => this.applyFit());
			return;
		}
		let minLng = 180;
		let minLat = 90;
		let maxLng = -180;
		let maxLat = -90;
		let count = 0;
		for (const trace of this.traces) {
			for (const point of trace.points) {
				const lat = point[0];
				const lng = point[1];
				if (typeof lat !== 'number' || typeof lng !== 'number' || !Number.isFinite(lat) || !Number.isFinite(lng)) {
					continue;
				}
				count += 1;
				minLng = Math.min(minLng, lng);
				maxLng = Math.max(maxLng, lng);
				minLat = Math.min(minLat, lat);
				maxLat = Math.max(maxLat, lat);
			}
		}
		this.fitRequested = false;
		if (count < 1) {
			return;
		}
		const centerLng = (minLng + maxLng) / 2;
		const centerLat = (minLat + maxLat) / 2;
		const latSpan = Math.max(maxLat - minLat, 0.0008);
		const lngSpan = Math.max(maxLng - minLng, 0.0008) * Math.cos((centerLat * Math.PI) / 180);
		const span = Math.max(latSpan, lngSpan);
		const zoom = clampZoom(Math.log2(360 / span) - 0.8);
		this.lookAt(centerLng, centerLat, zoom);
	}

	/**
	 * Put back the camera once the terrain mesh exists, before any later move can replace it.
	 * A locked view is a basemap swap: the same point, zoom and altitude, with no reseat.
	 */
	private restoreOpeningView(): boolean {
		const view = this.openingView;
		const map = this.map;
		if (!view || !map) {
			return false;
		}
		this.openingView = null;
		const locked = view.lock === true && view.elevation != null && Number.isFinite(view.elevation);
		const elevation = locked ? view.elevation : this.groundElevation(view.lng, view.lat);
		this.pendingGround = elevation == null ? { lng: view.lng, lat: view.lat } : null;
		if (locked) {
			this.recalibrateBlockedUntil = Date.now() + 1500;
		}
		this.jumpLocked({
			lng: view.lng,
			lat: view.lat,
			zoom: view.zoom,
			pitch: view.pitch,
			bearing: view.bearing,
			elevation: elevation ?? undefined
		});
		return locked;
	}

	/** Aim the camera at the terrain under (lng, lat). Sea level hides that point once the view is pitched. */
	private lookAt(lng: number, lat: number, zoom: number): void {
		const map = this.map;
		if (!map) {
			return;
		}
		const elevation = this.groundElevation(lng, lat);
		this.pendingGround = elevation == null ? { lng, lat } : null;
		this.jumpLocked({
			lng,
			lat,
			zoom: clampZoom(zoom),
			pitch: map.getPitch(),
			bearing: map.getBearing(),
			elevation: elevation ?? undefined
		});
	}

	/** Jump without letting the terrain collision change zoom, center, bearing or pitch. */
	private jumpLocked(options: {
		lng: number;
		lat: number;
		zoom: number;
		pitch: number;
		bearing: number;
		elevation?: number;
	}, maxZoom = MAX_ZOOM): void {
		const map = this.map;
		if (!map) {
			return;
		}
		const zoom = clampZoom(options.zoom, maxZoom);
		const requested = clampPitch(options.pitch, SKY_PITCH);
		const bearing = Number.isFinite(options.bearing) ? options.bearing : map.getBearing();
		const pitch = pitchAboveRelief(map, {
			lng: options.lng,
			lat: options.lat,
			zoom,
			pitch: requested,
			bearing,
			elevation: options.elevation ?? map.getCenterElevation()
		}) ?? requested;
		this.holdView = {
			lng: options.lng,
			lat: options.lat,
			zoom,
			bearing,
			pitch,
			...(options.elevation != null && Number.isFinite(options.elevation) ? { elevation: options.elevation } : {})
		};
		try {
			map.jumpTo({
				center: [options.lng, options.lat],
				zoom,
				pitch,
				bearing,
				...(options.elevation != null && Number.isFinite(options.elevation) ? { elevation: options.elevation } : {})
			});
		} finally {
			this.holdView = null;
		}
	}

	/**
	 * Orbit altitude to put back on the terrain. Null when the camera is already there,
	 * or when the DEM for this point is not loaded yet.
	 */
	/**
	 * Put the orbit on the ground under the look-at point without sliding the picture.
	 * A plain elevation change on a pitched view jumps the map sideways.
	 */
	/** On: realign when the view stops. Off: only the button does it. */
	setAutoRecalibrateAltitude(on: boolean): void {
		this.autoRecalibrateAltitude = on;
		this.altitudeRecalibratePending = false;
		if (on) {
			this.recalibrateStoredAltitude();
		}
	}

	/**
	 * What one press would change: stored altitude, altitude after that press,
	 * real ground, and the zoom added. Null until the terrain under the view is known.
	 */
	recalibratePreview(): { stored: number; ground: number; next: number; zoomDelta: number } | null {
		const map = this.map;
		if (!map?.getTerrain()) {
			return null;
		}
		const center = map.getCenter();
		const stored = map.getCenterElevation();
		const ground = this.groundElevation(center.lng, center.lat);
		if (ground == null || !Number.isFinite(stored)) {
			return null;
		}
		const zoom = map.getZoom();
		const step = recalibrateStep(map, center.lat, stored, ground, zoom, map.getPitch());
		return {
			stored,
			ground,
			next: step.elevation,
			zoomDelta: step.zoom - zoom
		};
	}

	/**
	 * Move the stored altitude toward the ground, and the zoom with it,
	 * only as far as the camera can absorb without leaving its place.
	 * The slope in the middle of the screen is not a distance: a face
	 * a few meters wide was being read as several extra zoom levels.
	 */
	recalibrateStoredAltitude(): void {
		const map = this.map;
		if (!map?.getTerrain() || this.seatingGround || this.detailSeating || this.gesturing) {
			return;
		}
		const center = map.getCenter();
		const stored = map.getCenterElevation();
		const ground = this.groundElevation(center.lng, center.lat);
		let elevation = stored;
		let zoom = map.getZoom();
		if (ground != null && Number.isFinite(stored)) {
			const step = recalibrateStep(map, center.lat, stored, ground, zoom, map.getPitch());
			elevation = step.elevation;
			zoom = step.zoom;
		}
		if (Math.abs(zoom - map.getZoom()) < 0.05 && Math.abs(elevation - stored) < 2) {
			return;
		}
		this.detailSeating = true;
		try {
			this.jumpLocked({
				lng: center.lng,
				lat: center.lat,
				zoom,
				pitch: map.getPitch(),
				bearing: map.getBearing(),
				elevation
			});
			this.hooks?.onZoom?.(map.getZoom());
		} finally {
			this.detailSeating = false;
		}
	}

	private seatCameraOnRelief(): boolean {
		const map = this.map as (MlMap & {
			terrain?: unknown;
			transform?: { recalculateZoomAndCenter: (terrain?: unknown) => void };
		}) | null;
		if (!map?.terrain || !map.transform?.recalculateZoomAndCenter) {
			return false;
		}
		map.transform.recalculateZoomAndCenter(map.terrain);
		return true;
	}

	/** After a style reload the center drops back to sea level. Lift it once the DEM is available. */
	private holdCenterOnGround(): void {
		const map = this.map;
		if (!map || this.seatingGround) {
			return;
		}
		const center = map.getCenter();
		const elevation = this.groundElevation(center.lng, center.lat);
		if (elevation == null) {
			this.pendingGround = { lng: center.lng, lat: center.lat };
			return;
		}
		this.pendingGround = null;
		if (Math.abs(map.getCenterElevation() - elevation) < 2) {
			return;
		}
		this.seatingGround = true;
		try {
			if (!this.seatCameraOnRelief()) {
				this.jumpLocked({
					lng: center.lng,
					lat: center.lat,
					zoom: map.getZoom(),
					pitch: map.getPitch(),
					bearing: map.getBearing(),
					elevation
				});
			}
		} finally {
			this.seatingGround = false;
		}
	}

	private flushPendingGround(): void {
		const pending = this.pendingGround;
		const map = this.map;
		if (!pending || !map) {
			return;
		}
		const center = map.getCenter();
		if (Math.abs(center.lng - pending.lng) > 1e-4 || Math.abs(center.lat - pending.lat) > 1e-4) {
			this.pendingGround = null;
			return;
		}
		const elevation = this.groundElevation(pending.lng, pending.lat);
		if (elevation == null) {
			return;
		}
		this.pendingGround = null;
		if (Math.abs(map.getCenterElevation() - elevation) < 2) {
			return;
		}
		if (!this.seatCameraOnRelief()) {
			this.jumpLocked({
				lng: pending.lng,
				lat: pending.lat,
				zoom: map.getZoom(),
				pitch: map.getPitch(),
				bearing: map.getBearing(),
				elevation
			});
		}
	}

	private groundElevation(lng: number, lat: number): number | null {
		const map = this.map;
		if (!map?.getTerrain()) {
			return null;
		}
		try {
			const elevation = map.queryTerrainElevation([lng, lat]);
			// An empty DEM reports 0 until the tiles arrive. Sea level stays at the default camera height.
			if (elevation == null || !Number.isFinite(elevation) || elevation < 1) {
				return null;
			}
			return elevation;
		} catch {
			return null;
		}
	}
}

/** A cleared WebGL buffer copies as empty or flat black. That cover would hide the map for nothing. */
function coverHasPicture(ctx: CanvasRenderingContext2D, width: number, height: number): boolean {
	const size = Math.min(8, width, height);
	if (size < 1) {
		return false;
	}
	const pixel = ctx.getImageData(
		Math.floor((width - size) / 2),
		Math.floor((height - size) / 2),
		size,
		size
	).data;
	for (let i = 0; i < pixel.length; i += 4) {
		if (pixel[i + 3] > 16 && (pixel[i] > 8 || pixel[i + 1] > 8 || pixel[i + 2] > 8)) {
			return true;
		}
	}
	return false;
}

/** Names, shields and other texts. Roads and land stay on the map underneath. */
function symbolLayersOnly(_previous: StyleSpecification | undefined, next: StyleSpecification): StyleSpecification {
	const style: StyleSpecification = {
		...next,
		sources: { ...next.sources },
		layers: next.layers.filter((layer) => layer.type === 'symbol')
	};
	delete style.center;
	delete style.zoom;
	delete style.bearing;
	delete style.pitch;
	delete style.terrain;
	/*
	 * Maptoolkit paints an opaque sky above the flat horizon. This overlay sits
	 * above both basemaps, so that sky covers the slope as soon as the slider moves.
	 * Names stay; the sky does not.
	 */
	delete style.sky;
	capMapterhornDem(style);
	return style;
}

/** No blue above the horizon. The map underneath already drew the slope. */
function hideOverlaySky(map: MlMap): void {
	map.setSky({
		'sky-color': 'transparent',
		'horizon-color': 'transparent',
		'fog-color': 'transparent',
		'sky-horizon-blend': 0,
		'horizon-fog-blend': 0,
		'fog-ground-blend': 1,
		'atmosphere-blend': 0
	});
}

/** A Maptoolkit style carries its own center. Drop it so the view stays where the user is. */
function styleWithoutCamera(_previous: StyleSpecification | undefined, next: StyleSpecification): StyleSpecification {
	const style: StyleSpecification = { ...next, sources: { ...next.sources }, layers: next.layers.slice() };
	delete style.center;
	delete style.zoom;
	delete style.bearing;
	delete style.pitch;
	capMapterhornDem(style);
	return style;
}

/** The sheet the user asked for. Hillshade, buildings and trails are not that picture. */
function isBasemapSheetSource(id: string): boolean {
	return id === 'mtk' || id.startsWith('relief-raster-');
}

/** Stop hillshade from requesting Mapterhorn zooms that are not published. */
function capMapterhornDem(style: StyleSpecification): void {
	for (const [id, source] of Object.entries(style.sources)) {
		if (source.type !== 'raster-dem') {
			continue;
		}
		const ref = `${source.url ?? ''} ${(source.tiles ?? []).join(' ')}`;
		if (!ref.includes('terrainrgb.json') && !ref.includes('mapterhorn.com')) {
			continue;
		}
		if (source.maxzoom == null || source.maxzoom > TERRAIN_DATA_MAX_ZOOM) {
			style.sources[id] = { ...source, maxzoom: TERRAIN_DATA_MAX_ZOOM };
		}
	}
}

function tracesToGeoJson(traces: ReliefTrace[]): ReliefFeatureCollection {
	const features: ReliefFeatureCollection['features'] = [];
	for (const trace of traces) {
		const coordinates = trace.points
			.filter((point) => Number.isFinite(point[0]) && Number.isFinite(point[1]))
			.map((point) => [point[1] as number, point[0] as number]);
		if (coordinates.length < 2) {
			continue;
		}
		features.push({
			type: 'Feature',
			properties: { color: trace.color },
			geometry: { type: 'LineString', coordinates }
		});
		features.push({
			type: 'Feature',
			properties: { color: trace.startColor },
			geometry: { type: 'Point', coordinates: coordinates[0] }
		});
		features.push({
			type: 'Feature',
			properties: { color: trace.endColor },
			geometry: { type: 'Point', coordinates: coordinates[coordinates.length - 1] }
		});
	}
	return { type: 'FeatureCollection', features };
}

const PINCH_ZOOM_GAIN = 2.4;
const TAP_DRAG_PX_PER_LEVEL = 78;

const ROTATE_DEG_PER_PIXEL = 0.8;
const PITCH_DEG_PER_PIXEL = -0.5;
const VERTICAL_ORBIT_PX = 100;
const ROTATE_CLICK_TOLERANCE_PX = 3;

type MobileTouchHooks = {
	bearingLocked: () => boolean;
	pitchLocked: () => boolean;
	setFreeZoom: (on: boolean) => void;
	setGesturing: (on: boolean) => void;
	/** One-finger pan in screen pixels. The built-in terrain drag barely moves when zoomed in. */
	panByPixels: (dx: number, dy: number) => void;
	/** A pan must not become a click when the finger lifts. */
	noteMapPan: () => void;
	allowMapClick: () => void;
	/** Photos, address or weather: a double tap opens the point instead of zooming. */
	doubleTapInspects: () => boolean;
	onDoubleTap: (clientX: number, clientY: number) => void;
};

/**
 * One finger pans (MapLibre drag). Two fingers pinch to zoom around the fingers,
 * twist to rotate, and a vertical drag tilts. A double tap, or a second tap held
 * and dragged, zooms with one finger, unless the point should be inspected.
 * The page must not steal the pinch.
 */
function attachMobileTouchCamera(map: MlMap, hooks: MobileTouchHooks): () => void {
	const el = map.getCanvasContainer();
	el.style.touchAction = 'none';
	let pinch: {
		dist: number;
		angle: number;
		midX: number;
		midY: number;
		zoom: number;
		bearing: number;
		pitch: number;
		rotating: boolean;
		pitching: boolean;
	} | null = null;
	let tapZoom: { x: number; y: number; zoom: number; moved: number } | null = null;
	let tapInspect: { x: number; y: number; moved: number } | null = null;
	let finger: { x: number; y: number; lastX: number; lastY: number; moved: number } | null = null;
	let lastTap = { t: 0, x: 0, y: 0 };
	let dragPanOff = false;

	const enableDragPan = (): void => {
		dragPanOff = false;
	};

	const disableDragPan = (): void => {
		if (dragPanOff) {
			return;
		}
		dragPanOff = true;
		map.dragPan.disable();
	};

	const frame = (zoom: number, bearing: number, pitch: number, clientX: number, clientY: number): void => {
		const rect = map.getCanvas().getBoundingClientRect();
		const x = clientX - rect.left;
		const y = clientY - rect.top;
		if (!Number.isFinite(x) || !Number.isFinite(y)) {
			return;
		}
		const before = map.unproject([x, y]);
		const elevation = map.getCenterElevation();
		const center = map.getCenter();
		const nextZoom = touchZoomLimit(map, zoom);
		hooks.setFreeZoom(true);
		try {
			map.jumpTo({
				center,
				zoom: nextZoom,
				bearing,
				pitch,
				...(Number.isFinite(elevation) ? { elevation } : {})
			});
			const after = map.unproject([x, y]);
			const shifted = map.getCenter();
			const keptZoom = map.getZoom();
			const keptElev = map.getCenterElevation();
			map.jumpTo({
				center: [shifted.lng + (before.lng - after.lng), shifted.lat + (before.lat - after.lat)],
				zoom: keptZoom,
				bearing: map.getBearing(),
				pitch: map.getPitch(),
				...(Number.isFinite(keptElev) ? { elevation: keptElev } : {})
			});
		} finally {
			hooks.setFreeZoom(false);
		}
	};

	const onStart = (event: TouchEvent): void => {
		if ((event.target as Element | null)?.closest('.maplibregl-ctrl')) {
			return;
		}
		hooks.setGesturing(true);
		if (event.touches.length >= 2) {
			tapZoom = null;
			tapInspect = null;
			disableDragPan();
			const a = event.touches[0];
			const b = event.touches[1];
			pinch = {
				dist: Math.max(16, Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)),
				angle: Math.atan2(b.clientY - a.clientY, b.clientX - a.clientX) * (180 / Math.PI),
				midX: (a.clientX + b.clientX) / 2,
				midY: (a.clientY + b.clientY) / 2,
				zoom: map.getZoom(),
				bearing: map.getBearing(),
				pitch: map.getPitch(),
				rotating: false,
				pitching: false
			};
			finger = null;
			event.preventDefault();
			return;
		}
		const touch = event.touches[0];
		if (!touch) {
			return;
		}
		hooks.allowMapClick();
		const now = Date.now();
		const repeat = now - lastTap.t < 300 && Math.hypot(touch.clientX - lastTap.x, touch.clientY - lastTap.y) < 32;
		if (repeat && hooks.doubleTapInspects()) {
			tapInspect = { x: touch.clientX, y: touch.clientY, moved: 0 };
			disableDragPan();
			lastTap = { t: 0, x: 0, y: 0 };
			event.preventDefault();
			event.stopPropagation();
			return;
		}
		if (repeat) {
			tapZoom = { x: touch.clientX, y: touch.clientY, zoom: map.getZoom(), moved: 0 };
			disableDragPan();
			lastTap = { t: 0, x: 0, y: 0 };
			event.preventDefault();
			return;
		}
		finger = { x: touch.clientX, y: touch.clientY, lastX: touch.clientX, lastY: touch.clientY, moved: 0 };
		disableDragPan();
	};

	const onMove = (event: TouchEvent): void => {
		if (pinch && event.touches.length >= 2) {
			event.preventDefault();
			event.stopPropagation();
			const a = event.touches[0];
			const b = event.touches[1];
			const dist = Math.max(16, Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY));
			const midX = (a.clientX + b.clientX) / 2;
			const midY = (a.clientY + b.clientY) / 2;
			let angleDelta = Math.atan2(b.clientY - a.clientY, b.clientX - a.clientX) * (180 / Math.PI) - pinch.angle;
			if (angleDelta > 180) {
				angleDelta -= 360;
			} else if (angleDelta < -180) {
				angleDelta += 360;
			}
			if (!pinch.rotating && Math.abs(angleDelta) > 2.5) {
				pinch.rotating = true;
			}
			const vertical = pinch.midY - midY;
			const horizontal = midX - pinch.midX;
			if (!pinch.pitching && Math.abs(vertical) > 8 && Math.abs(vertical) > Math.abs(horizontal)) {
				pinch.pitching = true;
			}
			const zoom = clampZoom(pinch.zoom + Math.log2(dist / pinch.dist) * PINCH_ZOOM_GAIN);
			const bearing = hooks.bearingLocked() || !pinch.rotating
				? map.getBearing()
				: pinch.bearing - angleDelta;
			const pitch = hooks.pitchLocked() || !pinch.pitching
				? map.getPitch()
				: clampPitch(pinch.pitch + vertical * 0.42);
			frame(zoom, bearing, pitch, midX, midY);
			return;
		}
		if (tapInspect && event.touches.length === 1) {
			event.preventDefault();
			event.stopPropagation();
			const touch = event.touches[0];
			tapInspect.moved = Math.max(tapInspect.moved, Math.hypot(touch.clientX - tapInspect.x, touch.clientY - tapInspect.y));
			return;
		}
		if (tapZoom && event.touches.length === 1) {
			event.preventDefault();
			event.stopPropagation();
			const touch = event.touches[0];
			tapZoom.moved = Math.max(tapZoom.moved, Math.hypot(touch.clientX - tapZoom.x, touch.clientY - tapZoom.y));
			const zoom = clampZoom(tapZoom.zoom + (tapZoom.y - touch.clientY) / TAP_DRAG_PX_PER_LEVEL);
			frame(zoom, map.getBearing(), map.getPitch(), tapZoom.x, tapZoom.y);
			return;
		}
		if (finger && event.touches.length === 1) {
			const touch = event.touches[0];
			const dx = touch.clientX - finger.lastX;
			const dy = touch.clientY - finger.lastY;
			finger.lastX = touch.clientX;
			finger.lastY = touch.clientY;
			finger.moved = Math.max(finger.moved, Math.hypot(touch.clientX - finger.x, touch.clientY - finger.y));
			if (finger.moved < 3 || (Math.abs(dx) < 0.2 && Math.abs(dy) < 0.2)) {
				return;
			}
			event.preventDefault();
			event.stopPropagation();
			hooks.panByPixels(dx, dy);
		}
	};

	const onEnd = (event: TouchEvent): void => {
		if (event.touches.length >= 2) {
			return;
		}
		if (event.touches.length === 1) {
			pinch = null;
			const touch = event.touches[0];
			finger = {
				x: touch.clientX,
				y: touch.clientY,
				lastX: touch.clientX,
				lastY: touch.clientY,
				moved: 24
			};
			tapZoom = null;
			tapInspect = null;
			return;
		}
		if (tapInspect && tapInspect.moved < 16) {
			hooks.onDoubleTap(tapInspect.x, tapInspect.y);
		} else if (tapZoom && tapZoom.moved < 16) {
			frame(clampZoom(tapZoom.zoom + 1.2), map.getBearing(), map.getPitch(), tapZoom.x, tapZoom.y);
		} else if (finger && finger.moved < 16) {
			lastTap = { t: Date.now(), x: finger.x, y: finger.y };
		} else if ((finger && finger.moved >= 16) || pinch || (tapZoom && tapZoom.moved >= 16) || (tapInspect && tapInspect.moved >= 16)) {
			hooks.noteMapPan();
			const swallow = (click: Event): void => {
				click.stopPropagation();
				click.preventDefault();
				el.removeEventListener('click', swallow, true);
			};
			el.addEventListener('click', swallow, true);
		}
		pinch = null;
		tapZoom = null;
		tapInspect = null;
		finger = null;
		enableDragPan();
		hooks.setGesturing(false);
	};

	const blockGesture = (event: Event): void => {
		event.preventDefault();
	};

	el.addEventListener('touchstart', onStart, { capture: true, passive: false });
	el.addEventListener('touchmove', onMove, { capture: true, passive: false });
	el.addEventListener('touchend', onEnd, { capture: true, passive: false });
	el.addEventListener('touchcancel', onEnd, { capture: true, passive: false });
	el.addEventListener('gesturestart', blockGesture, { passive: false } as AddEventListenerOptions);
	el.addEventListener('gesturechange', blockGesture, { passive: false } as AddEventListenerOptions);

	return () => {
		enableDragPan();
		hooks.setGesturing(false);
		hooks.setFreeZoom(false);
		el.removeEventListener('touchstart', onStart, { capture: true } as EventListenerOptions);
		el.removeEventListener('touchmove', onMove, { capture: true } as EventListenerOptions);
		el.removeEventListener('touchend', onEnd, { capture: true } as EventListenerOptions);
		el.removeEventListener('touchcancel', onEnd, { capture: true } as EventListenerOptions);
		el.removeEventListener('gesturestart', blockGesture);
		el.removeEventListener('gesturechange', blockGesture);
	};
}

/** Zoom in until the slope actually gets closer, not merely because the view is already tilted. */
function touchZoomLimit(map: MlMap, desired: number): number {
	const current = map.getZoom();
	const zoom = clampZoom(desired);
	if (!(zoom > current + 1e-3) || !map.getTerrain()) {
		return zoom;
	}
	const center = map.getCenter();
	const step = {
		lng: center.lng,
		lat: center.lat,
		pitch: map.getPitch(),
		bearing: map.getBearing(),
		elevation: map.getCenterElevation(),
		zoom
	};
	const height = map.getContainer()?.clientHeight || 0;
	const fov = map.getVerticalFieldOfView();
	if (!height || !Number.isFinite(fov)) {
		return zoom;
	}
	const distancePx = (0.5 / Math.tan((fov * Math.PI) / 360)) * height;
	let now = 0;
	let later = 0;
	try {
		now = reliefDeficit(map, step, current, distancePx);
		later = reliefDeficit(map, step, zoom, distancePx);
	} catch {
		return zoom;
	}
	if (later <= now + 28) {
		return zoom;
	}
	const limit = zoomAboveRelief(map, step);
	if (limit == null) {
		return zoom;
	}
	return clampZoom(Math.max(current, Math.min(zoom, limit + 0.15)));
}

/**
 * Ctrl + glisser, ou glisser bouton droit : le cap suit la main autour du centre de l'écran.
 * Le centre projeté sur le MNT bouge quand un relief passe derrière la caméra.
 */
function attachScreenCenterDragRotate(
	map: MlMap,
	onRotatePress?: () => void,
	onRotated?: () => void
): () => void {
	const canvas = map.getCanvasContainer();
	let active = false;
	let moved = false;
	let button = -1;
	let lastX = 0;
	let lastY = 0;
	let startX = 0;
	let startY = 0;

	const screenCenter = (): { x: number; y: number } => {
		const rect = canvas.getBoundingClientRect();
		return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
	};

	const buttonReleased = (event: MouseEvent): boolean =>
		button === 0 ? (event.buttons & 1) === 0 : (event.buttons & 2) === 0;

	const end = (): void => {
		if (!active) {
			return;
		}
		const wasMoved = moved;
		active = false;
		moved = false;
		button = -1;
		window.removeEventListener('mousemove', onMove, true);
		window.removeEventListener('mouseup', onUp, true);
		window.removeEventListener('blur', onUp, true);
		if (!wasMoved) {
			return;
		}
		onRotated?.();
		const swallow = (click: Event): void => {
			click.stopPropagation();
			click.preventDefault();
			canvas.removeEventListener('click', swallow, true);
		};
		canvas.addEventListener('click', swallow, true);
	};

	const onMove = (event: MouseEvent): void => {
		if (!active) {
			return;
		}
		if (buttonReleased(event)) {
			end();
			return;
		}
		event.preventDefault();
		const currentX = event.clientX;
		const currentY = event.clientY;
		if (!moved) {
			if (Math.hypot(currentX - startX, currentY - startY) < ROTATE_CLICK_TOLERANCE_PX) {
				return;
			}
			moved = true;
			lastX = startX;
			lastY = startY;
		}
		const center = screenCenter();
		const bearingDelta = bearingDeltaDeg(lastX, lastY, currentX, currentY, center);
		const pitchDelta = (currentY - lastY) * PITCH_DEG_PER_PIXEL;
		lastX = currentX;
		lastY = currentY;
		if (Math.abs(bearingDelta) < 0.01 && Math.abs(pitchDelta) < 0.01) {
			return;
		}
		const elevation = map.getCenterElevation();
		map.jumpTo({
			center: map.getCenter(),
			zoom: map.getZoom(),
			bearing: map.getBearing() + bearingDelta,
			pitch: clampPitch(map.getPitch() + pitchDelta),
			...(Number.isFinite(elevation) ? { elevation } : {})
		});
	};

	const onUp = (): void => {
		end();
	};

	const onDown = (event: MouseEvent): void => {
		const rotateButton = (event.button === 0 && event.ctrlKey) || (event.button === 2 && !event.ctrlKey);
		if (!rotateButton || active) {
			return;
		}
		const target = event.target as Element | null;
		if (target?.closest('.maplibregl-ctrl')) {
			return;
		}
		event.preventDefault();
		event.stopPropagation();
		onRotatePress?.();
		active = true;
		moved = false;
		button = event.button;
		startX = lastX = event.clientX;
		startY = lastY = event.clientY;
		window.addEventListener('mousemove', onMove, true);
		window.addEventListener('mouseup', onUp, true);
		window.addEventListener('blur', onUp, true);
	};

	const onContextMenu = (event: Event): void => {
		event.preventDefault();
	};

	canvas.addEventListener('mousedown', onDown, true);
	canvas.addEventListener('contextmenu', onContextMenu);

	return () => {
		end();
		canvas.removeEventListener('mousedown', onDown, true);
		canvas.removeEventListener('contextmenu', onContextMenu);
	};
}

function bearingDeltaDeg(
	lastX: number,
	lastY: number,
	currentX: number,
	currentY: number,
	center: { x: number; y: number }
): number {
	if (Math.abs(center.y - lastY) > VERTICAL_ORBIT_PX) {
		const cx = currentX - center.x;
		const cy = currentY - center.y;
		const lx = lastX - center.x;
		const ly = currentY - center.y;
		return Math.atan2(cx * ly - cy * lx, cx * lx + cy * ly) * (180 / Math.PI);
	}
	let delta = (currentX - lastX) * ROTATE_DEG_PER_PIXEL;
	if (currentY < center.y) {
		delta = -delta;
	}
	return delta;
}

function poiText(value: unknown): string {
	return typeof value === 'string' ? value.trim() : '';
}

function clampPitch(pitch: number, max = MAX_PITCH): number {
	if (!Number.isFinite(pitch)) {
		return 50;
	}
	return Math.max(0, Math.min(max, pitch));
}

function clampZoom(zoom: number, maxZoom = MAX_ZOOM): number {
	if (!Number.isFinite(zoom)) {
		return 13;
	}
	return Math.max(0, Math.min(maxZoom, zoom));
}

/**
 * Leaflet zoom 0 is a 256px world. MapLibre zoom 0 is a 512px world.
 * The same ground scale is therefore one MapLibre level lower.
 */
export function leafletZoomToMaplibre(zoom: number): number {
	return clampZoom(zoom - 1);
}

export function maplibreZoomToLeaflet(zoom: number): number {
	if (!Number.isFinite(zoom)) {
		return 13;
	}
	return zoom + 1;
}

type ReliefCamera = {
	zoom: number;
	pitch: number;
	getCameraLngLat?: () => { lng: number; lat: number };
	getCameraAltitude?: () => number;
};

/**
 * The camera is under the mesh. MapLibre would then retarget pitch and zoom
 * and cancel the gesture. Back up at most half a level and keep the current tilt.
 */
function reliefEscape(map: MlMap, next: ReliefCamera): { pitch: number; zoom: number } | null {
	const at = next.getCameraLngLat?.();
	const alt = next.getCameraAltitude?.();
	if (!at || alt == null || !Number.isFinite(alt) || !map.getTerrain()) {
		return null;
	}
	if (!Number.isFinite(next.pitch)) {
		return null;
	}
	let ground: number | null = null;
	try {
		ground = map.queryTerrainElevation([at.lng, at.lat]);
	} catch {
		return null;
	}
	if (ground == null || !Number.isFinite(ground)) {
		return null;
	}
	// Near the horizon the camera sits close to the ground. An 8 m margin would
	// treat a flat view near the horizon as underground and pull the zoom back every frame.
	const margin = next.pitch > 85 ? CAMERA_GROUND_MARGIN_M : 8;
	const depth = ground + margin - alt;
	if (depth <= 0) {
		return null;
	}
	const height = map.getContainer()?.clientHeight || 0;
	const fov = map.getVerticalFieldOfView();
	if (!height || !Number.isFinite(fov)) {
		return null;
	}
	const distancePx = (0.5 / Math.tan((fov * Math.PI) / 360)) * height;
	const pitch = map.getPitch();
	const zoom = map.getZoom();
	const heightM = Math.max(40, cameraHeightMeters(
		{ lat: at.lat, pitch, elevation: ground },
		zoom,
		distancePx
	));
	const drop = Math.min(0.2, Math.log2((heightM + depth) / heightM));
	if (!(drop > 0.02)) {
		return null;
	}
	const backed = Math.max(0, zoom - drop);
	const safePitch = pitchAboveRelief(map, {
		lng: map.getCenter().lng,
		lat: map.getCenter().lat,
		zoom: backed,
		pitch,
		bearing: map.getBearing(),
		elevation: map.getCenterElevation()
	});
	return {
		pitch: safePitch != null ? Math.min(pitch, safePitch) : pitch,
		zoom: backed
	};
}

/**
 * Highest pitch, up to the one asked for, that keeps the camera on or above the relief.
 * Null when the terrain under the camera is not known yet.
 */
function pitchAboveRelief(
	map: MlMap,
	step: { lng: number; lat: number; zoom: number; pitch: number; bearing: number; elevation: number },
	desired = step.pitch
): number | null {
	if (!map.getTerrain() || !Number.isFinite(desired)) {
		return null;
	}
	const target = Math.max(0, desired);
	try {
		if (!cameraUnderRelief(map, { ...step, pitch: target })) {
			return target;
		}
		if (cameraUnderRelief(map, { ...step, pitch: 0 })) {
			return 0;
		}
		let low = 0;
		let high = target;
		for (let i = 0; i < 12; i++) {
			const mid = (low + high) / 2;
			if (cameraUnderRelief(map, { ...step, pitch: mid })) {
				high = mid;
			} else {
				low = mid;
			}
		}
		return low;
	} catch {
		return null;
	}
}

/** True when the camera, or the ray just in front of it, is below the relief. */
function cameraUnderRelief(
	map: MlMap,
	step: { lng: number; lat: number; zoom: number; pitch: number; bearing: number; elevation: number }
): boolean {
	const distancePx = cameraDistancePx(map);
	if (!(distancePx > 0) || !Number.isFinite(step.zoom) || !Number.isFinite(step.pitch)) {
		return false;
	}
	const elevation = Number.isFinite(step.elevation) ? step.elevation : 0;
	const mpp = metersPerPixel(step.lat, elevation, step.zoom);
	if (!(mpp > 0)) {
		return false;
	}
	const pitch = (step.pitch * Math.PI) / 180;
	const heightM = Math.cos(pitch) * distancePx * mpp;
	const backM = Math.sin(pitch) * distancePx * mpp;
	const sampled = map.queryTerrainElevation([step.lng, step.lat]);
	if (sampled == null || !Number.isFinite(sampled)) {
		return false;
	}
	const cameraAlt = sampled + heightM;
	const cameraGround = backM > 0.5
		? moveMeters(step.lng, step.lat, backM, step.bearing + 180)
		: { lng: step.lng, lat: step.lat };
	for (const t of [0, 0.12]) {
		const lng = cameraGround.lng + (step.lng - cameraGround.lng) * t;
		const lat = cameraGround.lat + (step.lat - cameraGround.lat) * t;
		const ground = map.queryTerrainElevation([lng, lat]);
		if (ground == null || !Number.isFinite(ground)) {
			continue;
		}
		const rayAlt = cameraAlt + (sampled - cameraAlt) * t;
		if (rayAlt < ground + CAMERA_GROUND_MARGIN_M) {
			return true;
		}
	}
	return false;
}

/** Closest zoom that keeps this camera above the slope. Null when the view cannot be checked. */
function zoomAboveRelief(
	map: MlMap,
	step: { lng: number; lat: number; pitch: number; bearing: number; elevation: number; zoom: number }
): number | null {
	if (!map.getTerrain() || !Number.isFinite(step.lng) || !Number.isFinite(step.lat) || !Number.isFinite(step.zoom)) {
		return null;
	}
	const height = map.getContainer()?.clientHeight || 0;
	const fov = map.getVerticalFieldOfView();
	if (!height || !Number.isFinite(fov)) {
		return null;
	}
	const distancePx = (0.5 / Math.tan((fov * Math.PI) / 360)) * height;
	let zoom = step.zoom;
	for (let pass = 0; pass < 4; pass++) {
		const deficit = reliefDeficit(map, step, zoom, distancePx);
		if (deficit <= 18) {
			break;
		}
		const heightM = cameraHeightMeters(step, zoom, distancePx);
		if (heightM < 1) {
			zoom = Math.max(0, zoom - 0.25);
			continue;
		}
		zoom -= Math.log2((heightM + deficit) / heightM);
	}
	return Number.isFinite(zoom) ? Math.max(0, zoom) : null;
}

function cameraHeightMeters(
	step: { lat: number; pitch: number; elevation: number },
	zoom: number,
	distancePx: number
): number {
	const pitch = (step.pitch * Math.PI) / 180;
	return Math.cos(pitch) * distancePx * metersPerPixel(step.lat, step.elevation, zoom);
}

function reliefDeficit(
	map: MlMap,
	step: { lng: number; lat: number; pitch: number; bearing: number; elevation: number },
	zoom: number,
	distancePx: number
): number {
	const pitch = (step.pitch * Math.PI) / 180;
	const mpp = metersPerPixel(step.lat, step.elevation, zoom);
	const heightM = Math.cos(pitch) * distancePx * mpp;
	const backM = Math.sin(pitch) * distancePx * mpp;
	const centerElev = map.queryTerrainElevation([step.lng, step.lat]) ?? step.elevation ?? 0;
	const cameraAlt = centerElev + heightM;
	const cameraGround = moveMeters(step.lng, step.lat, backM, step.bearing + 180);
	let worst = 0;
	const steps = 4;
	for (let i = 0; i < steps; i++) {
		const t = i / steps;
		const lng = cameraGround.lng + (step.lng - cameraGround.lng) * t;
		const lat = cameraGround.lat + (step.lat - cameraGround.lat) * t;
		const ground = map.queryTerrainElevation([lng, lat]);
		if (ground == null || !Number.isFinite(ground)) {
			continue;
		}
		const rayAlt = cameraAlt + (centerElev - cameraAlt) * t;
		const clearance = RELIEF_CLEARANCE_M * (1 - t);
		worst = Math.max(worst, ground + clearance - rayAlt);
	}
	return worst;
}

/**
 * One step toward the real ground. Zoom stays inside the cap, so the camera
 * does not have to fly to keep the same picture.
 */
function recalibrateStep(
	map: MlMap,
	lat: number,
	stored: number,
	ground: number,
	zoom: number,
	pitchDeg: number
): { elevation: number; zoom: number } {
	const delta = ground - stored;
	if (Math.abs(delta) < 2) {
		return { elevation: ground, zoom };
	}
	const height = cameraHeightAboveCenter(map, lat, stored, zoom, pitchDeg);
	if (height == null || height <= 8) {
		const limited = Math.min(15, Math.max(-15, delta));
		return { elevation: stored + limited, zoom };
	}
	const maxRise = height * (1 - 2 ** -RECALIBRATE_ZOOM_UP);
	const maxDrop = height * (2 ** RECALIBRATE_ZOOM_DOWN - 1);
	const applied = Math.min(maxRise, Math.max(-maxDrop, delta));
	const remaining = height - applied;
	if (!(remaining > 0)) {
		return { elevation: stored, zoom };
	}
	const rawZoom = zoom + Math.log2(height / remaining);
	const nextZoom = clampZoom(rawZoom);
	if (Math.abs(nextZoom - rawZoom) <= 0.02) {
		return { elevation: stored + applied, zoom: nextZoom };
	}
	const ratio = 2 ** (nextZoom - zoom);
	if (!(ratio > 0)) {
		return { elevation: stored, zoom };
	}
	return {
		elevation: stored + (height - height / ratio),
		zoom: nextZoom
	};
}

/** Pixels from the camera to the orbit center. MapLibre does not expose this on the map. */
function cameraDistancePx(map: MlMap): number {
	const height = map.getContainer()?.clientHeight || 0;
	const fov = map.getVerticalFieldOfView();
	if (!height || !Number.isFinite(fov) || fov <= 0 || fov >= 180) {
		return 0;
	}
	return (0.5 / Math.tan((fov * Math.PI) / 360)) * height;
}

/** Meters from the memorized center up to the camera, along the vertical. */
function cameraHeightAboveCenter(
	map: MlMap,
	lat: number,
	elevation: number,
	zoom: number,
	pitchDeg: number
): number | null {
	const distancePx = cameraDistancePx(map);
	if (!(distancePx > 0)) {
		return null;
	}
	const height = Math.cos((pitchDeg * Math.PI) / 180) * distancePx * metersPerPixel(lat, elevation, zoom);
	return Number.isFinite(height) && height > 0 ? height : null;
}

function metersPerPixel(lat: number, elevation: number, zoom: number): number {
	const units = MercatorCoordinate.fromLngLat({ lng: 0, lat }, elevation).meterInMercatorCoordinateUnits();
	if (!units) {
		return 0;
	}
	return 1 / (512 * Math.pow(2, zoom) * units);
}

function metersBetween(lat1: number, lng1: number, lat2: number, lng2: number): number {
	const dLat = ((lat2 - lat1) * Math.PI) / 180;
	const dLng = ((lng2 - lng1) * Math.PI) / 180;
	const a = Math.sin(dLat / 2) ** 2
		+ Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
	return 6378137 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function stationLabelOverlaps(
	rect: { x: number; y: number; w: number; h: number },
	placed: Array<{ x: number; y: number; w: number; h: number }>
): boolean {
	const gapX = 6;
	const gapY = 4;
	for (const other of placed) {
		if (
			rect.x < other.x + other.w + gapX
			&& rect.x + rect.w + gapX > other.x
			&& rect.y < other.y + other.h + gapY
			&& rect.y + rect.h + gapY > other.y
		) {
			return true;
		}
	}
	return false;
}

function moveMeters(lng: number, lat: number, distanceM: number, bearingDeg: number): { lng: number; lat: number } {
	if (!Number.isFinite(distanceM) || distanceM < 0.5) {
		return { lng, lat };
	}
	const bearing = (bearingDeg * Math.PI) / 180;
	const angular = distanceM / 6378137;
	const lat1 = (lat * Math.PI) / 180;
	const lng1 = (lng * Math.PI) / 180;
	const lat2 = Math.asin(
		Math.sin(lat1) * Math.cos(angular) + Math.cos(lat1) * Math.sin(angular) * Math.cos(bearing)
	);
	const lng2 = lng1 + Math.atan2(
		Math.sin(bearing) * Math.sin(angular) * Math.cos(lat1),
		Math.cos(angular) - Math.sin(lat1) * Math.sin(lat2)
	);
	return {
		lng: (((lng2 * 180) / Math.PI + 540) % 360) - 180,
		lat: (lat2 * 180) / Math.PI
	};
}
