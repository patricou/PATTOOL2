/**
 * Retouche photo côté navigateur : réglages, calcul des pixels et export.
 * L’aperçu et l’export passent par la même fonction, avec des rayons proportionnels à la taille de l’image,
 * pour que le fichier enregistré ressemble à ce qui est affiché.
 */

import { PhotoGeometry, drawGeometry, geometrySize, isNeutralGeometry } from './photo-geometry.util';
import { PhotoText, drawPhotoTexts } from './photo-text.util';

export interface PhotoEditSettings {
  exposure: number;
  brightness: number;
  contrast: number;
  highlights: number;
  shadows: number;
  temperature: number;
  tint: number;
  saturation: number;
  vibrance: number;
  hue: number;
  sharpness: number;
  clarity: number;
  vignette: number;
  grayscale: number;
  sepia: number;
  /** Noirs relevés et blancs adoucis, comme un vieux tirage. */
  fade: number;
  grain: number;
  /** Halo lumineux. */
  glow: number;
  /** Ombres bleutées, lumières orangées. */
  splitTone: number;
  sketch: number;
  posterize: number;
  pixelate: number;
}

export type PhotoEditKey = keyof PhotoEditSettings;

export interface PhotoEditControl {
  key: PhotoEditKey;
  min: number;
  max: number;
  labelKey: string;
}

export interface PhotoEditGroup {
  labelKey: string;
  icon: string;
  controls: PhotoEditControl[];
}

/** Effet en un clic : des réglages ajoutés par-dessus ceux de l’utilisateur, dosés par une intensité. */
export interface PhotoEffect {
  id: string;
  labelKey: string;
  settings: Partial<PhotoEditSettings>;
}

/** Tout ce qui distingue le résultat de la photo d’origine. */
export interface PhotoEdit {
  settings: PhotoEditSettings;
  geometry: PhotoGeometry;
  effect: PhotoEffect | null;
  /** 0 à 100. */
  effectAmount: number;
  texts: PhotoText[];
}

const control = (key: PhotoEditKey, label: string, min = -100, max = 100): PhotoEditControl => ({
  key,
  min,
  max,
  labelKey: `EVENTELEM.PHOTO_EDIT.${label}`
});

export const PHOTO_EDIT_GROUPS: readonly PhotoEditGroup[] = [
  {
    labelKey: 'EVENTELEM.PHOTO_EDIT.GROUP_LIGHT',
    icon: 'fa-sun-o',
    controls: [
      control('exposure', 'EXPOSURE'),
      control('brightness', 'BRIGHTNESS'),
      control('contrast', 'CONTRAST'),
      control('highlights', 'HIGHLIGHTS'),
      control('shadows', 'SHADOWS')
    ]
  },
  {
    labelKey: 'EVENTELEM.PHOTO_EDIT.GROUP_COLOR',
    icon: 'fa-tint',
    controls: [
      control('temperature', 'TEMPERATURE'),
      control('tint', 'TINT'),
      control('saturation', 'SATURATION'),
      control('vibrance', 'VIBRANCE'),
      control('hue', 'HUE', -180, 180)
    ]
  },
  {
    labelKey: 'EVENTELEM.PHOTO_EDIT.GROUP_DETAIL',
    icon: 'fa-diamond',
    controls: [control('sharpness', 'SHARPNESS'), control('clarity', 'CLARITY')]
  },
  {
    labelKey: 'EVENTELEM.PHOTO_EDIT.GROUP_EFFECTS',
    icon: 'fa-magic',
    controls: [
      control('vignette', 'VIGNETTE', 0),
      control('glow', 'GLOW', 0),
      control('grain', 'GRAIN', 0),
      control('fade', 'FADE', 0),
      control('grayscale', 'GRAYSCALE', 0),
      control('sepia', 'SEPIA', 0)
    ]
  }
];

const effect = (id: string, label: string, settings: Partial<PhotoEditSettings>): PhotoEffect => ({
  id,
  labelKey: `EVENTELEM.PHOTO_EDIT.${label}`,
  settings
});

export const PHOTO_EFFECTS: readonly PhotoEffect[] = [
  effect('vivid', 'EFFECT_VIVID', { vibrance: 45, saturation: 10, contrast: 15, clarity: 20 }),
  effect('golden', 'EFFECT_GOLDEN', { temperature: 35, tint: 5, vibrance: 20, highlights: -15, glow: 20 }),
  effect('winter', 'EFFECT_WINTER', { temperature: -35, saturation: -15, contrast: 10, brightness: 5 }),
  effect('cinema', 'EFFECT_CINEMA', { splitTone: 80, contrast: 15, saturation: -10, vignette: 30, fade: 12 }),
  effect('film', 'EFFECT_FILM', { fade: 30, grain: 35, saturation: -15, temperature: 8, contrast: 10 }),
  effect('vintage', 'EFFECT_VINTAGE', { sepia: 40, fade: 45, saturation: -15, temperature: 10, vignette: 35, grain: 30 }),
  effect('bw', 'GRAYSCALE', { grayscale: 100, contrast: 15, clarity: 15 }),
  effect('noir', 'EFFECT_NOIR', { grayscale: 100, contrast: 45, clarity: 40, vignette: 50, grain: 25 }),
  effect('hdr', 'EFFECT_HDR', { clarity: 80, shadows: 35, highlights: -30, vibrance: 30, sharpness: 25 }),
  effect('dream', 'EFFECT_DREAM', { glow: 90, brightness: 5, saturation: 10, fade: 10 }),
  effect('sketch', 'EFFECT_SKETCH', { sketch: 100 }),
  effect('comic', 'EFFECT_COMIC', { posterize: 100, saturation: 40, contrast: 20, clarity: 40 }),
  effect('pixel', 'EFFECT_PIXEL', { pixelate: 60 })
];

const LUMA_R = 0.213;
const LUMA_G = 0.715;
const LUMA_B = 0.072;

const JPEG_QUALITY = 0.92;
/** Au-delà, la plupart des navigateurs refusent le canvas ou saturent la mémoire. */
const MAX_EXPORT_PIXELS = 60_000_000;
/** Plafond historique des canvas sur iPhone / iPad. */
const MAX_EXPORT_PIXELS_IOS = 16_700_000;
const STRIP_PIXELS = 2_000_000;

export function neutralPhotoEdit(): PhotoEditSettings {
  return {
    exposure: 0,
    brightness: 0,
    contrast: 0,
    highlights: 0,
    shadows: 0,
    temperature: 0,
    tint: 0,
    saturation: 0,
    vibrance: 0,
    hue: 0,
    sharpness: 0,
    clarity: 0,
    vignette: 0,
    grayscale: 0,
    sepia: 0,
    fade: 0,
    grain: 0,
    glow: 0,
    splitTone: 0,
    sketch: 0,
    posterize: 0,
    pixelate: 0
  };
}

export function isNeutralPhotoEdit(settings: PhotoEditSettings): boolean {
  return (Object.keys(settings) as PhotoEditKey[]).every((key) => settings[key] === 0);
}

export function isNeutralEdit(edit: PhotoEdit): boolean {
  return isNeutralPhotoEdit(edit.settings)
    && isNeutralGeometry(edit.geometry)
    && (!edit.effect || edit.effectAmount === 0)
    && edit.texts.every((item) => item.text.trim() === '');
}

/** Passes de calcul successives : les réglages, puis l’effet choisi. */
function editPasses(edit: Pick<PhotoEdit, 'settings' | 'effect' | 'effectAmount'>): PhotoEditSettings[] {
  const passes = [edit.settings];
  if (edit.effect) {
    const dosed = neutralPhotoEdit();
    for (const key of Object.keys(edit.effect.settings) as PhotoEditKey[]) {
      dosed[key] = (edit.effect.settings[key]! * edit.effectAmount) / 100;
    }
    passes.push(dosed);
  }
  return passes;
}

/** Réglages puis effet, sur place. Mêmes paramètres de bande que `applyPhotoEdit`. */
export function applyPhotoLook(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  edit: Pick<PhotoEdit, 'settings' | 'effect' | 'effectAmount'>,
  fullHeight = height,
  offsetY = 0
): void {
  for (const pass of editPasses(edit)) {
    applyPhotoEdit(data, width, height, pass, fullHeight, offsetY);
  }
}

/** Chaque passe relit les pixels voisins produits par la précédente : leurs marges s’ajoutent. */
export function photoLookPadding(edit: Pick<PhotoEdit, 'settings' | 'effect' | 'effectAmount'>, width: number, height: number): number {
  return editPasses(edit).reduce((sum, pass) => sum + photoEditPadding(pass, width, height), 0);
}

function sharpnessRadius(longSide: number): number {
  return Math.max(1, Math.round(longSide / 1600));
}

function clarityRadius(longSide: number): number {
  return Math.max(3, Math.round(longSide * 0.015));
}

function glowRadius(longSide: number): number {
  return Math.max(3, Math.round(longSide * 0.012));
}

function sketchRadius(longSide: number): number {
  return Math.max(2, Math.round(longSide * 0.004));
}

function pixelBlock(longSide: number, pixelate: number): number {
  return pixelate > 0 ? Math.max(3, Math.round(longSide * 0.02 * (pixelate / 100))) : 0;
}

/** Lignes à lire en plus au-dessus et au-dessous d’une bande pour que les flous y soient exacts. */
export function photoEditPadding(settings: PhotoEditSettings, width: number, height: number): number {
  const longSide = Math.max(width, height);
  const radius = Math.max(
    settings.sharpness !== 0 ? sharpnessRadius(longSide) : 0,
    settings.clarity !== 0 ? clarityRadius(longSide) : 0,
    settings.glow !== 0 ? glowRadius(longSide) : 0,
    settings.sketch !== 0 ? sketchRadius(longSide) : 0
  );
  return radius * 2 + pixelBlock(longSide, settings.pixelate);
}

/**
 * Applique les réglages à `data` (RGBA, modifié sur place).
 * `fullHeight` et `offsetY` situent ces lignes dans l’image complète quand on travaille par bandes.
 */
export function applyPhotoEdit(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  settings: PhotoEditSettings,
  fullHeight = height,
  offsetY = 0
): void {
  if (isNeutralPhotoEdit(settings)) {
    return;
  }

  const longSide = Math.max(width, fullHeight);
  if (settings.pixelate > 0) {
    pixelate(data, width, height, pixelBlock(longSide, settings.pixelate), offsetY);
  }

  const [lutR, lutG, lutB] = buildToneCurves(settings);
  const matrix = buildColorMatrix(settings);
  const [m0, m1, m2, m3, m4, m5, m6, m7, m8] = matrix ?? [1, 0, 0, 0, 1, 0, 0, 0, 1];
  const highlights = (settings.highlights / 100) * 0.3;
  const shadows = (settings.shadows / 100) * (settings.shadows > 0 ? 1.2 : 0.8);
  const vibrance = settings.vibrance / 100;
  const vignette = (settings.vignette / 100) * 0.85;
  const fade = settings.fade / 100;
  const splitTone = (settings.splitTone / 100) * 70;
  const posterize = settings.posterize / 100;
  const grain = (settings.grain / 100) * 70;
  const grainSize = Math.max(1, Math.round(longSide / 1400));
  const glow = settings.glow / 100;
  const sketch = settings.sketch / 100;
  const { detail, halo, pencil } = buildPlanes(data, width, height, settings, longSide);

  for (let y = 0, i = 0, p = 0; y < height; y++) {
    const dy = ((y + offsetY + 0.5) / fullHeight) * 2 - 1;
    for (let x = 0; x < width; x++, i += 4, p++) {
      let r = lutR[data[i]];
      let g = lutG[data[i + 1]];
      let b = lutB[data[i + 2]];

      if (detail) {
        const d = detail[p];
        r += d;
        g += d;
        b += d;
      }

      if (highlights !== 0 || shadows !== 0) {
        const luma = Math.min(1, Math.max(0, (LUMA_R * r + LUMA_G * g + LUMA_B * b) / 255));
        const dark = 1 - luma;
        const gain = (1 + highlights * luma * luma) * (1 + shadows * dark * dark * dark);
        r *= gain;
        g *= gain;
        b *= gain;
      }

      if (vibrance !== 0) {
        const max = Math.max(r, g, b);
        const min = Math.min(r, g, b);
        const current = max > 0 ? Math.min(1, (max - min) / max) : 0;
        const amount = 1 + vibrance * (1 - current);
        const luma = LUMA_R * r + LUMA_G * g + LUMA_B * b;
        r = luma + (r - luma) * amount;
        g = luma + (g - luma) * amount;
        b = luma + (b - luma) * amount;
      }

      if (matrix) {
        const r0 = r;
        const g0 = g;
        const b0 = b;
        r = m0 * r0 + m1 * g0 + m2 * b0;
        g = m3 * r0 + m4 * g0 + m5 * b0;
        b = m6 * r0 + m7 * g0 + m8 * b0;
      }

      if (halo) {
        // Mélange « écran » avec la photo floutée : les zones claires débordent sur leur voisinage.
        const light = 1 - (halo[p] / 255) * 0.45 * glow;
        r = 255 - (255 - Math.min(255, r)) * light;
        g = 255 - (255 - Math.min(255, g)) * light;
        b = 255 - (255 - Math.min(255, b)) * light;
      }

      if (splitTone !== 0) {
        const tone = ((LUMA_R * r + LUMA_G * g + LUMA_B * b) / 255 - 0.45) * splitTone;
        r += tone;
        g += tone * 0.1;
        b -= tone;
      }

      if (posterize !== 0) {
        r += (Math.round(Math.min(255, Math.max(0, r)) / 51) * 51 - r) * posterize;
        g += (Math.round(Math.min(255, Math.max(0, g)) / 51) * 51 - g) * posterize;
        b += (Math.round(Math.min(255, Math.max(0, b)) / 51) * 51 - b) * posterize;
      }

      if (pencil) {
        r += (pencil[p] - r) * sketch;
        g += (pencil[p] - g) * sketch;
        b += (pencil[p] - b) * sketch;
      }

      if (fade !== 0) {
        r = Math.min(255, Math.max(0, r)) * (1 - 0.3 * fade) + 48 * fade;
        g = Math.min(255, Math.max(0, g)) * (1 - 0.3 * fade) + 48 * fade;
        b = Math.min(255, Math.max(0, b)) * (1 - 0.3 * fade) + 48 * fade;
      }

      if (vignette !== 0) {
        const dx = ((x + 0.5) / width) * 2 - 1;
        const edge = Math.max(0, ((dx * dx + dy * dy) / 2 - 0.12) / 0.88);
        const dim = 1 - vignette * edge;
        r *= dim;
        g *= dim;
        b *= dim;
      }

      if (grain !== 0) {
        const speck = (noise(Math.floor(x / grainSize), Math.floor((y + offsetY) / grainSize)) - 0.5) * grain;
        r += speck;
        g += speck;
        b += speck;
      }

      data[i] = r;
      data[i + 1] = g;
      data[i + 2] = b;
    }
  }
}

/** Hasard reproductible de 0 à 1 : le grain est le même dans l’aperçu, l’export et d’une bande à l’autre. */
function noise(x: number, y: number): number {
  let h = Math.imul(x, 374761393) + Math.imul(y, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Moyenne par carrés, calés sur l’image complète et non sur la bande. */
function pixelate(data: Uint8ClampedArray, width: number, height: number, block: number, offsetY: number): void {
  for (let top = -(offsetY % block); top < height; top += block) {
    const y0 = Math.max(0, top);
    const y1 = Math.min(height, top + block);
    for (let x0 = 0; x0 < width; x0 += block) {
      const x1 = Math.min(width, x0 + block);
      const sum = [0, 0, 0];
      for (let y = y0; y < y1; y++) {
        for (let x = x0, i = (y * width + x0) * 4; x < x1; x++, i += 4) {
          sum[0] += data[i];
          sum[1] += data[i + 1];
          sum[2] += data[i + 2];
        }
      }
      const count = (y1 - y0) * (x1 - x0);
      for (let y = y0; y < y1; y++) {
        for (let x = x0, i = (y * width + x0) * 4; x < x1; x++, i += 4) {
          data[i] = sum[0] / count;
          data[i + 1] = sum[1] / count;
          data[i + 2] = sum[2] / count;
        }
      }
    }
  }
}

/** Exposition, balance des blancs, luminosité puis contraste, précalculés pour les 256 niveaux de chaque canal. */
function buildToneCurves(settings: PhotoEditSettings): [Float32Array, Float32Array, Float32Array] {
  const exposure = Math.pow(2, settings.exposure / 50);
  const temperature = (settings.temperature / 100) * 0.25;
  const tint = (settings.tint / 100) * 0.2;
  const gamma = Math.pow(2, -settings.brightness / 100);
  const contrast = 1 + (settings.contrast / 100) * (settings.contrast > 0 ? 1.5 : 0.8);
  const curve = (gain: number): Float32Array => {
    const out = new Float32Array(256);
    for (let i = 0; i < 256; i++) {
      const lit = Math.pow((i / 255) * exposure * gain, gamma);
      out[i] = ((lit - 0.5) * contrast + 0.5) * 255;
    }
    return out;
  };
  return [curve(1 + temperature), curve(1 - tint), curve(1 - temperature)];
}

/** Teinte, saturation, noir et blanc et sépia réunis en une seule matrice ; null si rien à faire. */
function buildColorMatrix(settings: PhotoEditSettings): number[] | null {
  if (settings.hue === 0 && settings.saturation === 0 && settings.grayscale === 0 && settings.sepia === 0) {
    return null;
  }
  const angle = (settings.hue * Math.PI) / 180;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const hue = [
    0.213 + cos * 0.787 - sin * 0.213, 0.715 - cos * 0.715 - sin * 0.715, 0.072 - cos * 0.072 + sin * 0.928,
    0.213 - cos * 0.213 + sin * 0.143, 0.715 + cos * 0.285 + sin * 0.14, 0.072 - cos * 0.072 - sin * 0.283,
    0.213 - cos * 0.213 - sin * 0.787, 0.715 - cos * 0.715 + sin * 0.715, 0.072 + cos * 0.928 + sin * 0.072
  ];
  const sepia = mix([0.393, 0.769, 0.189, 0.349, 0.686, 0.168, 0.272, 0.534, 0.131], 1 - settings.sepia / 100);
  return multiply(
    sepia,
    multiply(saturationMatrix(1 - settings.grayscale / 100), multiply(saturationMatrix(1 + settings.saturation / 100), hue))
  );
}

function saturationMatrix(amount: number): number[] {
  return mix([LUMA_R, LUMA_G, LUMA_B, LUMA_R, LUMA_G, LUMA_B, LUMA_R, LUMA_G, LUMA_B], amount);
}

/** Part `identity` de l’image inchangée, le reste passé dans `matrix`. */
function mix(matrix: number[], identity: number): number[] {
  return matrix.map((value, index) => value * (1 - identity) + (index % 4 === 0 ? identity : 0));
}

function multiply(a: number[], b: number[]): number[] {
  const out = new Array<number>(9);
  for (let row = 0; row < 3; row++) {
    for (let col = 0; col < 3; col++) {
      out[row * 3 + col] = a[row * 3] * b[col] + a[row * 3 + 1] * b[3 + col] + a[row * 3 + 2] * b[6 + col];
    }
  }
  return out;
}

interface PhotoPlanes {
  /** Écart de luminance à ajouter à chaque pixel : netteté (rayon fin) et clarté (rayon large). */
  detail: Float32Array | null;
  /** Luminance floutée, pour le halo. */
  halo: Float32Array | null;
  /** Dessin au crayon en niveaux de gris. */
  pencil: Float32Array | null;
}

/** Calculs qui dépendent des pixels voisins, faits une fois pour toute l’image. */
function buildPlanes(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  settings: PhotoEditSettings,
  longSide: number
): PhotoPlanes {
  const planes: PhotoPlanes = { detail: null, halo: null, pencil: null };
  if (settings.sharpness === 0 && settings.clarity === 0 && settings.glow === 0 && settings.sketch === 0) {
    return planes;
  }
  const count = width * height;
  const luma = new Float32Array(count);
  for (let p = 0, i = 0; p < count; p++, i += 4) {
    luma[p] = LUMA_R * data[i] + LUMA_G * data[i + 1] + LUMA_B * data[i + 2];
  }
  const add = (radius: number, strength: number): void => {
    const blurred = blur(luma, width, height, radius);
    const detail = (planes.detail ??= new Float32Array(count));
    for (let p = 0; p < count; p++) {
      detail[p] += (luma[p] - blurred[p]) * strength;
    }
  };
  if (settings.sharpness !== 0) {
    // Vers le négatif, 1 suffit : la luminance devient exactement sa version floue.
    add(sharpnessRadius(longSide), (settings.sharpness / 100) * (settings.sharpness > 0 ? 2 : 1));
  }
  if (settings.clarity !== 0) {
    add(clarityRadius(longSide), (settings.clarity / 100) * 0.7);
  }
  if (settings.glow !== 0) {
    planes.halo = blur(luma, width, height, glowRadius(longSide));
  }
  if (settings.sketch !== 0) {
    // Une zone unie donne du blanc ; seuls les pixels plus sombres que leur voisinage laissent un trait.
    const around = blur(luma, width, height, sketchRadius(longSide));
    planes.pencil = luma.map((value, p) => {
      const stroke = Math.min(1, (value + 2) / (around[p] + 2));
      return 255 * stroke * stroke * stroke * (0.75 + (0.25 * value) / 255);
    });
  }
  return planes;
}

/** Deux flous moyens successifs : proche d’un flou gaussien, à coût constant quel que soit le rayon. */
function blur(source: Float32Array, width: number, height: number, radius: number): Float32Array {
  const out = source.slice();
  const temp = new Float32Array(source.length);
  for (let pass = 0; pass < 2; pass++) {
    blurRows(out, temp, width, height, radius);
    blurColumns(temp, out, width, height, radius);
  }
  return out;
}

function blurRows(source: Float32Array, target: Float32Array, width: number, height: number, radius: number): void {
  for (let y = 0; y < height; y++) {
    const row = y * width;
    let sum = 0;
    let count = 0;
    for (let x = 0; x < Math.min(radius, width); x++) {
      sum += source[row + x];
      count++;
    }
    for (let x = 0; x < width; x++) {
      if (x + radius < width) {
        sum += source[row + x + radius];
        count++;
      }
      if (x - radius - 1 >= 0) {
        sum -= source[row + x - radius - 1];
        count--;
      }
      target[row + x] = sum / count;
    }
  }
}

function blurColumns(source: Float32Array, target: Float32Array, width: number, height: number, radius: number): void {
  const sums = new Float64Array(width);
  let count = 0;
  const shift = (y: number, sign: 1 | -1): void => {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      sums[x] += sign * source[row + x];
    }
    count += sign;
  };
  for (let y = 0; y < Math.min(radius, height); y++) {
    shift(y, 1);
  }
  for (let y = 0; y < height; y++) {
    if (y + radius < height) {
      shift(y + radius, 1);
    }
    if (y - radius - 1 >= 0) {
      shift(y - radius - 1, -1);
    }
    const row = y * width;
    for (let x = 0; x < width; x++) {
      target[row + x] = sums[x] / count;
    }
  }
}

const AUTO_SAMPLES = 20_000;

interface ToneStats {
  /** Luminance (0–255) au-dessous de laquelle se trouve la part `share` des pixels. */
  level(share: number): number;
  below(luma: number): number;
  above(luma: number): number;
}

/**
 * « J’ai de la chance » : cherche des réglages équilibrés pour cette photo, en mesurant l’effet réel de chacun.
 * Volontairement modéré : une photo déjà réussie, de nuit ou de coucher de soleil doit garder son ambiance.
 */
export function autoPhotoEdit(data: Uint8ClampedArray): PhotoEditSettings {
  const settings = neutralPhotoEdit();
  const samples = samplePixels(data);
  if (samples.length === 0) {
    return settings;
  }
  const stats = (changes: Partial<PhotoEditSettings> = {}): ToneStats => measureTones(samples, { ...settings, ...changes });

  Object.assign(settings, autoWhiteBalance(samples));

  // Les points les plus clairs montent près du blanc, sans l’atteindre.
  settings.exposure = largestSetting(40, (exposure) => stats({ exposure }).level(0.99) <= 242);

  // La photo fait la moitié du chemin vers un gris moyen.
  const median = stats().level(0.5);
  const target = (median + 118) / 2;
  settings.brightness = target >= median
    ? largestSetting(30, (brightness) => stats({ brightness }).level(0.5) <= target)
    : -largestSetting(25, (brightness) => stats({ brightness: -brightness }).level(0.5) >= target);

  const clipped = (tones: ToneStats): number => tones.below(3) + tones.above(252);
  const clippedBefore = clipped(stats());
  settings.contrast = largestSetting(25, (contrast) => {
    const tones = stats({ contrast });
    return tones.level(0.95) - tones.level(0.05) <= 190 && clipped(tones) <= clippedBefore + 0.01;
  });

  const tones = stats();
  settings.shadows = Math.round(clamp((tones.below(45) - 0.12) * 120, 0, 35));
  settings.highlights = -Math.round(clamp((tones.above(235) - 0.03) * 250, 0, 35));

  // Une photo en noir et blanc le reste.
  const colorfulness = meanSaturation(samples);
  settings.vibrance = colorfulness < 0.04 ? 0 : Math.round(clamp((0.45 - colorfulness) * 70, 0, 25));
  settings.sharpness = 20;
  settings.clarity = 15;
  // Évite les « -0 » dans l’affichage des curseurs.
  (Object.keys(settings) as PhotoEditKey[]).forEach((key) => (settings[key] += 0));
  return settings;
}

/** Plus grande valeur entière de 0 à `max` qui respecte `accepts` (vrai, puis faux quand la valeur augmente). */
function largestSetting(max: number, accepts: (value: number) => boolean): number {
  let low = 0;
  let high = max;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (accepts(middle)) {
      low = middle;
    } else {
      high = middle - 1;
    }
  }
  return low;
}

/** Ramène vers le gris les zones presque neutres ; les couleurs franches ne disent rien de la dominante. */
function autoWhiteBalance(samples: Uint8ClampedArray): Pick<PhotoEditSettings, 'temperature' | 'tint'> {
  let red = 0;
  let green = 0;
  let blue = 0;
  let count = 0;
  for (let i = 0; i < samples.length; i += 4) {
    const max = Math.max(samples[i], samples[i + 1], samples[i + 2]);
    const min = Math.min(samples[i], samples[i + 1], samples[i + 2]);
    if (max >= 40 && max <= 235 && (max - min) / max < 0.25) {
      red += samples[i];
      green += samples[i + 1];
      blue += samples[i + 2];
      count++;
    }
  }
  if (count < (samples.length / 4) * 0.03) {
    return { temperature: 0, tint: 0 };
  }
  const warm = (blue - red) / (blue + red);
  const magenta = 1 - (red * (1 + warm)) / green;
  return {
    temperature: Math.round(clamp((warm / 0.25) * 60, -20, 20)),
    tint: Math.round(clamp((magenta / 0.2) * 60, -12, 12))
  };
}

function measureTones(samples: Uint8ClampedArray, settings: PhotoEditSettings): ToneStats {
  const pixels = samples.slice();
  const count = pixels.length / 4;
  applyPhotoEdit(pixels, count, 1, settings);
  const histogram = new Uint32Array(256);
  for (let i = 0; i < pixels.length; i += 4) {
    histogram[Math.round(LUMA_R * pixels[i] + LUMA_G * pixels[i + 1] + LUMA_B * pixels[i + 2])]++;
  }
  const share = (from: number, to: number): number => {
    let sum = 0;
    for (let luma = from; luma < to; luma++) {
      sum += histogram[luma];
    }
    return sum / count;
  };
  return {
    level: (wanted) => {
      let sum = 0;
      for (let luma = 0; luma < 256; luma++) {
        sum += histogram[luma];
        if (sum >= wanted * count) {
          return luma;
        }
      }
      return 255;
    },
    below: (luma) => share(0, luma),
    above: (luma) => share(luma + 1, 256)
  };
}

function meanSaturation(samples: Uint8ClampedArray): number {
  let sum = 0;
  for (let i = 0; i < samples.length; i += 4) {
    const max = Math.max(samples[i], samples[i + 1], samples[i + 2]);
    const min = Math.min(samples[i], samples[i + 1], samples[i + 2]);
    sum += max > 0 ? (max - min) / max : 0;
  }
  return sum / (samples.length / 4);
}

/** Pixels répartis sur toute l’image, zones transparentes exclues. */
function samplePixels(data: Uint8ClampedArray): Uint8ClampedArray {
  const total = data.length / 4;
  const count = Math.min(total, AUTO_SAMPLES);
  const out = new Uint8ClampedArray(count * 4);
  let length = 0;
  for (let n = 0; n < count; n++) {
    const i = Math.floor((n * total) / count) * 4;
    if (data[i + 3] >= 128) {
      out.set(data.subarray(i, i + 4), length);
      length += 4;
    }
  }
  return out.slice(0, length);
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** Le PNG garde sa transparence ; tout le reste sort en JPEG. */
export function photoEditOutputType(sourceType: string): 'image/png' | 'image/jpeg' {
  return /^image\/png\b/i.test(sourceType) ? 'image/png' : 'image/jpeg';
}

/**
 * Nom du fichier retouché. « thumbnail » est retiré : le serveur ferait sinon de la copie
 * la vignette de l’activité.
 */
export function editedPhotoFileName(fileName: string, outputType: string): string {
  const base = (fileName || '')
    .replace(/\.[^.]*$/, '')
    .replace(/_edit$/i, '')
    .replace(/[\s_-]*thumbnail/gi, '')
    .trim();
  return `${base || 'photo'}_edit${outputType === 'image/png' ? '.png' : '.jpg'}`;
}

/** Complète la liste de fichiers d’une activité, sans doublon si elle a déjà été rechargée entre-temps. */
export function appendUploadedFiles<T extends { fieldId: string }>(current: T[] | null | undefined, added: T[]): T[] {
  const files = current ?? [];
  const known = new Set(files.map((file) => file.fieldId));
  return [...files, ...added.filter((file) => !known.has(file.fieldId))];
}

/** Calcule l’image retouchée en pleine définition, par bandes pour limiter la mémoire et ne pas figer la page. */
export async function exportPhotoEdit(
  image: HTMLImageElement,
  source: Blob,
  edit: PhotoEdit,
  outputType: 'image/png' | 'image/jpeg'
): Promise<Blob> {
  const natural = geometrySize(image.naturalWidth, image.naturalHeight, edit.geometry);
  const scale = Math.min(1, Math.sqrt(maxExportPixels() / (natural.width * natural.height)));
  const width = Math.max(1, Math.floor(natural.width * scale));
  const height = Math.max(1, Math.floor(natural.height * scale));

  const output = document.createElement('canvas');
  output.width = width;
  output.height = height;
  const outputCtx = context2d(output);
  const strip = document.createElement('canvas');
  // Un bitmap déjà décodé évite de relire le fichier à chaque bande.
  const bitmap = typeof createImageBitmap === 'function' ? await createImageBitmap(image).catch(() => null) : null;

  try {
    const padding = photoLookPadding(edit, width, height);
    const rows = Math.max(64, Math.floor(STRIP_PIXELS / width));
    strip.width = width;
    for (let top = 0; top < height; top += rows) {
      const bottom = Math.min(height, top + rows);
      const from = Math.max(0, top - padding);
      const to = Math.min(height, bottom + padding);
      strip.height = to - from;
      const stripCtx = context2d(strip);
      if (outputType === 'image/jpeg') {
        stripCtx.fillStyle = '#fff';
        stripCtx.fillRect(0, 0, width, to - from);
      }
      drawGeometry(stripCtx, bitmap ?? image, width, height, edit.geometry, from);
      const pixels = stripCtx.getImageData(0, 0, width, to - from);
      applyPhotoLook(pixels.data, width, to - from, edit, height, from);
      outputCtx.putImageData(pixels, 0, from, 0, top - from, width, bottom - top);
      await new Promise<void>((resolve) => setTimeout(resolve));
    }

    drawPhotoTexts(outputCtx, width, height, edit.texts);

    const blob = await new Promise<Blob | null>((resolve) => output.toBlob(resolve, outputType, JPEG_QUALITY));
    if (!blob) {
      throw new Error('photo export failed');
    }
    return outputType === 'image/jpeg' ? await copyJpegMetadata(source, blob, isNeutralGeometry(edit.geometry)) : blob;
  } finally {
    bitmap?.close();
    // Safari ne libère la mémoire d’un canvas que lorsqu’il est vidé.
    output.width = output.height = 0;
    strip.width = strip.height = 0;
  }
}

function maxExportPixels(): number {
  const ios = /iPhone|iPad|iPod/i.test(navigator.userAgent)
    || (/Macintosh/i.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
  return ios ? MAX_EXPORT_PIXELS_IOS : MAX_EXPORT_PIXELS;
}

export function context2d(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    throw new Error('canvas 2d unavailable');
  }
  return ctx;
}

/**
 * Recopie date, GPS et appareil photo de l’original : un canvas les perd.
 * L’orientation repasse à 1, car les pixels exportés sont déjà dans le bon sens.
 * `sameFraming` : faux si la photo a été tournée, redressée ou recadrée ; ce n’est alors plus un panorama 360° complet.
 */
export async function copyJpegMetadata(source: Blob, edited: Blob, sameFraming = true): Promise<Blob> {
  const segments = readJpegMetadata(new Uint8Array(await source.arrayBuffer()), sameFraming);
  if (segments.length === 0) {
    return edited;
  }
  const target = new Uint8Array(await edited.arrayBuffer());
  if (target[0] !== 0xff || target[1] !== 0xd8) {
    return edited;
  }
  return new Blob([target.slice(0, 2), ...segments, target.slice(2)], { type: 'image/jpeg' });
}

function readJpegMetadata(bytes: Uint8Array, keepPanorama: boolean): Uint8Array<ArrayBuffer>[] {
  const segments: Uint8Array<ArrayBuffer>[] = [];
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) {
    return segments;
  }
  let pos = 2;
  while (pos + 4 <= bytes.length && bytes[pos] === 0xff) {
    const marker = bytes[pos + 1];
    const end = pos + 2 + ((bytes[pos + 2] << 8) | bytes[pos + 3]);
    if (marker === 0xda || end > bytes.length || end < pos + 4) {
      break;
    }
    if (marker === 0xe1) {
      const segment = new Uint8Array(bytes.slice(pos, end));
      const head = String.fromCharCode(...segment.subarray(4, 10));
      if (head === 'Exif\0\0') {
        normalizeExif(segment);
        segments.push(segment);
      } else if (keepPanorama && new TextDecoder('latin1').decode(segment).includes('GPano')) {
        // Sans ce bloc, une photo 360° ne serait plus reconnue comme telle.
        segments.push(segment);
      }
    }
    pos = end;
  }
  return segments;
}

/** Orientation à 1, et miniature intégrée détachée : elle montrerait encore l’image d’origine. */
function normalizeExif(segment: Uint8Array<ArrayBuffer>): void {
  const tiff = 10;
  if (segment.length < tiff + 8) {
    return;
  }
  const view = new DataView(segment.buffer);
  const little = view.getUint16(tiff) === 0x4949;
  const ifd = tiff + view.getUint32(tiff + 4, little);
  if (ifd + 2 > segment.length) {
    return;
  }
  const entries = view.getUint16(ifd, little);
  const next = ifd + 2 + entries * 12;
  if (next + 4 > segment.length) {
    return;
  }
  for (let entry = ifd + 2; entry < next; entry += 12) {
    if (view.getUint16(entry, little) === 0x0112) {
      view.setUint16(entry + 8, 1, little);
    }
  }
  view.setUint32(next, 0, little);
}
