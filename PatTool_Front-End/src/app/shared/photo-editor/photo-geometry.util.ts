/**
 * Géométrie de la retouche photo. Ordre : quart de tour, miroirs, redressement, puis recadrage.
 * Le « cadre » est la photo orientée et redressée, avant recadrage.
 */

/** Quarts de tour horaires, puis miroirs appliqués à l’image déjà tournée. */
export interface PhotoOrientation {
  quarterTurns: number;
  flipX: boolean;
  flipY: boolean;
}

/** Zone gardée, en fractions (0 à 1) du cadre. */
export interface PhotoCrop {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PhotoGeometry extends PhotoOrientation {
  /** Redressement en degrés, positif dans le sens horaire. */
  angle: number;
  crop: PhotoCrop;
}

export interface PixelSize {
  width: number;
  height: number;
}

/** Bord(s) tirés (« n », « se »…), ou « move » pour déplacer toute la zone. */
export type CropHandle = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw' | 'move';

export const MAX_STRAIGHTEN = 30;
const MIN_CROP = 0.05;

export function fullCrop(): PhotoCrop {
  return { x: 0, y: 0, width: 1, height: 1 };
}

export function isFullCrop(crop: PhotoCrop): boolean {
  return crop.width > 0.9999 && crop.height > 0.9999;
}

export function neutralGeometry(): PhotoGeometry {
  return { quarterTurns: 0, flipX: false, flipY: false, angle: 0, crop: fullCrop() };
}

export function isNeutralGeometry(geometry: PhotoGeometry): boolean {
  return geometry.quarterTurns % 4 === 0 && !geometry.flipX && !geometry.flipY && geometry.angle === 0 && isFullCrop(geometry.crop);
}

/** Tourne ce qui est affiché, zone recadrée comprise. Après un miroir, le sens de rotation interne s’inverse. */
export function rotateGeometry(geometry: PhotoGeometry, clockwise: boolean): PhotoGeometry {
  const mirrored = geometry.flipX !== geometry.flipY;
  const step = clockwise !== mirrored ? 1 : 3;
  const { x, y, width, height } = geometry.crop;
  return {
    ...geometry,
    quarterTurns: (geometry.quarterTurns + step) % 4,
    crop: clockwise
      ? { x: 1 - y - height, y: x, width: height, height: width }
      : { x: y, y: 1 - x - width, width: height, height: width }
  };
}

export function flipGeometry(geometry: PhotoGeometry, axis: 'flipX' | 'flipY'): PhotoGeometry {
  const { x, y, width, height } = geometry.crop;
  return {
    ...geometry,
    [axis]: !geometry[axis],
    angle: geometry.angle === 0 ? 0 : -geometry.angle,
    crop: axis === 'flipX' ? { x: 1 - x - width, y, width, height } : { x, y: 1 - y - height, width, height }
  };
}

export function orientedSize(width: number, height: number, orientation: PhotoOrientation): PixelSize {
  return orientation.quarterTurns % 2 === 0 ? { width, height } : { width: height, height: width };
}

/** Agrandissement nécessaire pour que la photo penchée couvre encore tout le cadre, sans coin vide. */
function straightenScale(width: number, height: number, angle: number): number {
  const radians = (Math.abs(angle) * Math.PI) / 180;
  return Math.cos(radians) + Math.sin(radians) * Math.max(width / height, height / width);
}

/** Taille du résultat à la définition de la photo d’origine : ni pixels perdus, ni pixels inventés. */
export function geometrySize(naturalWidth: number, naturalHeight: number, geometry: PhotoGeometry): PixelSize {
  const frame = orientedSize(naturalWidth, naturalHeight, geometry);
  const scale = straightenScale(frame.width, frame.height, geometry.angle);
  return {
    width: Math.max(1, Math.round((frame.width * geometry.crop.width) / scale)),
    height: Math.max(1, Math.round((frame.height * geometry.crop.height) / scale))
  };
}

/** Dessine le résultat dans width × height, décalé de offsetY vers le haut (export par bandes). */
export function drawGeometry(
  ctx: CanvasRenderingContext2D,
  image: CanvasImageSource,
  width: number,
  height: number,
  geometry: PhotoGeometry,
  offsetY = 0
): void {
  const { crop } = geometry;
  const frameWidth = width / crop.width;
  const frameHeight = height / crop.height;
  const scale = straightenScale(frameWidth, frameHeight, geometry.angle);
  const turned = geometry.quarterTurns % 2 !== 0;
  const w = (turned ? frameHeight : frameWidth) * scale;
  const h = (turned ? frameWidth : frameHeight) * scale;
  ctx.save();
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.translate(frameWidth * (0.5 - crop.x), frameHeight * (0.5 - crop.y) - offsetY);
  ctx.rotate((geometry.angle * Math.PI) / 180);
  ctx.scale(geometry.flipX ? -1 : 1, geometry.flipY ? -1 : 1);
  ctx.rotate((geometry.quarterTurns * Math.PI) / 2);
  ctx.drawImage(image, -w / 2, -h / 2, w, h);
  ctx.restore();
}

/**
 * Zone obtenue en tirant `handle` de (dx, dy), en fractions du cadre.
 * `ratio` est le rapport largeur / hauteur imposé, lui aussi en fractions du cadre ; null = libre.
 */
export function resizeCrop(start: PhotoCrop, handle: CropHandle, dx: number, dy: number, ratio: number | null): PhotoCrop {
  if (handle === 'move') {
    return { ...start, x: clamp(start.x + dx, 0, 1 - start.width), y: clamp(start.y + dy, 0, 1 - start.height) };
  }
  const west = handle.includes('w');
  const east = handle.includes('e');
  const north = handle.includes('n');
  const south = handle.includes('s');
  const right = start.x + start.width;
  const bottom = start.y + start.height;
  const maxWidth = west ? right : east ? 1 - start.x : 1;
  const maxHeight = north ? bottom : south ? 1 - start.y : 1;
  let width = clamp(start.width + (west ? -dx : east ? dx : 0), Math.min(MIN_CROP, maxWidth), maxWidth);
  let height = clamp(start.height + (north ? -dy : south ? dy : 0), Math.min(MIN_CROP, maxHeight), maxHeight);

  if (ratio !== null) {
    if ((north || south) && (west || east)) {
      width = Math.max(width, height * ratio);
    } else if (north || south) {
      width = height * ratio;
    }
    width = Math.min(Math.max(width, MIN_CROP, MIN_CROP * ratio), maxWidth, maxHeight * ratio);
    height = width / ratio;
  }

  // Le bord opposé ne bouge pas ; un côté qui n’est pas tiré reste centré.
  const x = west ? right - width : east ? start.x : start.x + (start.width - width) / 2;
  const y = north ? bottom - height : south ? start.y : start.y + (start.height - height) / 2;
  return { x: clamp(x, 0, 1 - width), y: clamp(y, 0, 1 - height), width, height };
}

/** Plus grande zone du rapport demandé, au plus près de la zone actuelle. */
export function cropToRatio(crop: PhotoCrop, ratio: number): PhotoCrop {
  const width = Math.min(1, ratio);
  const height = width / ratio;
  return {
    x: clamp(crop.x + (crop.width - width) / 2, 0, 1 - width),
    y: clamp(crop.y + (crop.height - height) / 2, 0, 1 - height),
    width,
    height
  };
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(min, max), Math.max(min, value));
}
