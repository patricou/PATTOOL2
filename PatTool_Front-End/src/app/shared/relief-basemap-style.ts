import type { StyleSpecification } from 'maplibre-gl';
import { cachedBasemapTileUrl } from './leaflet-cached-tile.layer';
import { maptoolkitStyleForBasemap } from './maptoolkit-basemap.layer';

/**
 * Mapterhorn publishes land tiles through zoom 17.
 * A draped raster whose maxzoom stops before the terrain mesh is sampled flat.
 * Sheets declare at least this zoom so they never stop first; a layer maxzoom
 * hides the ones that run out of tiles sooner.
 */
const TERRAIN_DATA_MAX_ZOOM = 17;

/**
 * A Maptoolkit style URL, or a raster style draped on the same terrain.
 * Callers rebuild the object on each read; compare with `reliefStyleKey`.
 */
export type ReliefMapStyle = string | StyleSpecification;

type RasterSheet = {
	part: number;
	/** Last zoom the tile server actually has. */
	nativeMaxZoom: number;
	/** MapLibre hides the layer below this zoom. */
	minzoom?: number;
	/** MapLibre hides the layer at this zoom and above. */
	maxzoom?: number;
	opacity?: number;
};

type RasterRelief = {
	sheets: RasterSheet[];
	attribution: string;
};

/**
 * Same catalogue as the tile proxy. Sheets match the Leaflet stack
 * (OSM France over OSM, scan régional under Plan IGN).
 * cartes.gouv.fr is an embed and stays flat.
 */
const RASTER_RELIEF: Record<string, RasterRelief> = {
	'osm-standard': {
		sheets: [{ part: 0, nativeMaxZoom: 19 }],
		attribution: '© OpenStreetMap'
	},
	'osm-fr': {
		sheets: [
			{ part: 0, nativeMaxZoom: 19, opacity: 0.7 },
			{ part: 1, nativeMaxZoom: 19 }
		],
		attribution: '© OpenStreetMap France'
	},
	'osm-swiss-style': {
		sheets: [{ part: 0, nativeMaxZoom: 19 }],
		attribution: '© OpenStreetMap, © SOSM'
	},
	'esri-imagery': {
		sheets: [{ part: 0, nativeMaxZoom: 19 }],
		attribution: 'Tiles © Esri'
	},
	'google-satellite': {
		sheets: [{ part: 0, nativeMaxZoom: 19 }],
		attribution: '© Google'
	},
	'esri-topo': {
		sheets: [{ part: 0, nativeMaxZoom: 19 }],
		attribution: 'Tiles © Esri'
	},
	'opentopomap': {
		sheets: [{ part: 0, nativeMaxZoom: 17 }],
		attribution: '© OpenStreetMap, SRTM'
	},
	'opentopomap-r': {
		sheets: [{ part: 0, nativeMaxZoom: 18 }],
		attribution: '© OpenTopoMap-R, © OpenStreetMap'
	},
	'openhikingmap': {
		sheets: [{ part: 0, nativeMaxZoom: 18 }],
		attribution: '© OpenHikingMap, © OpenStreetMap'
	},
	'ign-plan': {
		sheets: [{ part: 0, nativeMaxZoom: 19 }],
		attribution: '© IGN'
	},
	'ign-topo': {
		sheets: [{ part: 0, nativeMaxZoom: 19 }],
		attribution: '© IGN'
	},
	'ign-classic': {
		sheets: [
			{ part: 0, nativeMaxZoom: 12, maxzoom: 12 },
			{ part: 1, nativeMaxZoom: 19, minzoom: 12 }
		],
		attribution: '© IGN'
	},
	'ign-ortho': {
		sheets: [{ part: 0, nativeMaxZoom: 19 }],
		attribution: '© IGN'
	},
	'ign-cadastre': {
		sheets: [{ part: 0, nativeMaxZoom: 19 }],
		attribution: '© IGN'
	},
	'cyclosm': {
		sheets: [{ part: 0, nativeMaxZoom: 18 }],
		attribution: '© CyclOSM, © OpenStreetMap'
	},
	'swisstopo-pixelkarte': {
		sheets: [{ part: 0, nativeMaxZoom: 18 }],
		attribution: '© swisstopo'
	},
	'swisstopo-swissimage': {
		sheets: [{ part: 0, nativeMaxZoom: 19 }],
		attribution: '© swisstopo'
	},
	'opencyclemap': {
		sheets: [{ part: 0, nativeMaxZoom: 18 }],
		attribution: '© OpenStreetMap, © Thunderforest'
	},
	'thunderforest-outdoors': {
		sheets: [{ part: 0, nativeMaxZoom: 18 }],
		attribution: '© OpenStreetMap, © Thunderforest'
	},
	'thunderforest-landscape': {
		sheets: [{ part: 0, nativeMaxZoom: 18 }],
		attribution: '© OpenStreetMap, © Thunderforest'
	}
};

export function basemapSupportsRelief(id: string): boolean {
	return reliefStyleForBasemap(id) != null;
}

export function reliefStyleForBasemap(id: string): ReliefMapStyle | null {
	const vector = maptoolkitStyleForBasemap(id);
	if (vector) {
		return vector;
	}
	const raster = RASTER_RELIEF[id];
	if (!raster) {
		return null;
	}
	return rasterReliefStyle(id, raster);
}

/** Stable identity. The raster style object is rebuilt on every read. */
export function reliefStyleKey(style: ReliefMapStyle | null | undefined): string {
	if (!style) {
		return '';
	}
	if (typeof style === 'string') {
		return style;
	}
	const meta = style.metadata;
	if (meta && typeof meta === 'object' && 'pattool:basemap' in meta) {
		const id = (meta as { 'pattool:basemap'?: unknown })['pattool:basemap'];
		if (typeof id === 'string' && id) {
			return `raster:${id}`;
		}
	}
	return '';
}

/**
 * MapLibre resolves a style-object tile URL against the page, so a root-relative
 * proxy path must be absolute. `new URL()` percent-encodes `{z}`, and MapLibre
 * then requests that text literally. Production uses `/api/…`; dev is already absolute.
 */
function absoluteTileUrl(url: string): string {
	if (/^https?:\/\//i.test(url) || typeof document === 'undefined') {
		return url;
	}
	try {
		const origin = new URL(document.baseURI).origin;
		return origin + (url.startsWith('/') ? url : `/${url}`);
	} catch {
		return url;
	}
}

function rasterReliefStyle(id: string, spec: RasterRelief): StyleSpecification {
	const sources: StyleSpecification['sources'] = {};
	const layers: StyleSpecification['layers'] = [{
		id: 'relief-raster-bg',
		type: 'background',
		paint: { 'background-color': '#d9d4cb' }
	}];
	spec.sheets.forEach((sheet, index) => {
		const sourceId = `relief-raster-${index}`;
		const last = index === spec.sheets.length - 1;
		sources[sourceId] = {
			type: 'raster',
			tiles: [absoluteTileUrl(cachedBasemapTileUrl(id, sheet.part))],
			tileSize: 256,
			maxzoom: Math.max(sheet.nativeMaxZoom, TERRAIN_DATA_MAX_ZOOM),
			...(last ? { attribution: spec.attribution } : {})
		};
		layers.push({
			id: sourceId,
			type: 'raster',
			source: sourceId,
			...(sheet.minzoom != null ? { minzoom: sheet.minzoom } : {}),
			...(sheet.maxzoom != null ? { maxzoom: sheet.maxzoom } : {}),
			...(sheet.opacity != null ? { paint: { 'raster-opacity': sheet.opacity } } : {})
		});
	});
	return {
		version: 8,
		metadata: { 'pattool:basemap': id },
		sources,
		layers
	};
}
