import type { LayerSpecification, StyleSpecification } from 'maplibre-gl';

const CONTOURS_TILEJSON = 'https://tiles.maptoolkit.org/mtk-contours.json';
const HIKING_STYLE = 'https://styles.maptoolkit.org/hiking.json';
const WINTER_STYLE = 'https://styles.maptoolkit.org/winter.json';
const CYCLING_STYLE = 'https://styles.maptoolkit.org/cycling.json';

/**
 * Lines and their own labels, bottom to top.
 * Contours, marked paths, lifts, pistes, cycle routes and protected areas.
 */
const DETAIL_LAYER_ORDER = [
	'border_protected_area_band',
	'border_protected_area',
	'relief_contour_shadow',
	'relief_contour_multicolored',
	'road_piste_area',
	'road_path_blur',
	'road_path_steps',
	'road_path_mountain',
	'road_path_alpine',
	'road_path_bridge',
	'road_path_blur_bridge',
	'road_hiking',
	'road_cycling_route_tunnel',
	'road_cycling_route',
	'road_cycling_route_mtb',
	'road_cycling_route_bridge',
	'road_piste_nordic',
	'road_piste_alpine_casing',
	'road_piste_alpine',
	'road_aerialway_base',
	'road_aerialway_drag_lift',
	'road_aerialway_goods_lift',
	'road_aerialway_chair_lift',
	'road_aerialway_gondola',
	'relief_contour_multicolored_label',
	'road_path_label',
	'road_path_scale_label',
	'road_path_alpine_via_ferrata_symbol',
	'road_hiking_label',
	'road_hiking_shield',
	'road_hiking_node_shield',
	'road_cycling_route_label',
	'road_cycling_route_shield',
	'road_cycling_route_node_shield',
	'road_aerialway_label',
	'poi_aerialway_label',
	'road_piste_nordic_label',
	'road_piste_alpine_label',
	'road_piste_alpine_shield'
] as const;

const DETAIL_LAYER_IDS = new Set<string>(DETAIL_LAYER_ORDER);

let pending: Promise<StyleSpecification> | null = null;

export function maptoolkitDetailLayerIds(): ReadonlySet<string> {
	return DETAIL_LAYER_IDS;
}

/** One transparent style: the useful linework of Rando, Hiver and Vélo. */
export function maptoolkitDetailStyle(): Promise<StyleSpecification> {
	pending ??= buildDetailStyle();
	return pending;
}

async function buildDetailStyle(): Promise<StyleSpecification> {
	const [hiking, winter, cycling] = await Promise.all([
		fetchStyle(HIKING_STYLE),
		fetchStyle(WINTER_STYLE),
		fetchStyle(CYCLING_STYLE)
	]);
	const byId = new Map<string, LayerSpecification>();
	for (const style of [hiking, winter, cycling]) {
		for (const layer of style.layers) {
			if (DETAIL_LAYER_IDS.has(layer.id) && !byId.has(layer.id)) {
				byId.set(layer.id, layer);
			}
		}
	}
	const layers: LayerSpecification[] = [];
	for (const id of DETAIL_LAYER_ORDER) {
		const layer = byId.get(id);
		if (!layer) {
			continue;
		}
		const copy = JSON.parse(JSON.stringify(layer)) as LayerSpecification;
		if ('source' in copy) {
			copy.source = 'mtk';
		}
		layers.push(copy);
	}
	return {
		version: 8,
		glyphs: hiking.glyphs,
		sprite: hiking.sprite,
		sources: {
			mtk: {
				type: 'vector',
				url: CONTOURS_TILEJSON
			}
		},
		layers
	};
}

async function fetchStyle(url: string): Promise<StyleSpecification> {
	const response = await fetch(url);
	if (!response.ok) {
		throw new Error(`Maptoolkit style ${response.status}`);
	}
	return response.json() as Promise<StyleSpecification>;
}
