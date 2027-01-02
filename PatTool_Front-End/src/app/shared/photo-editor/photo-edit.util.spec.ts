import {
  PHOTO_EFFECTS,
  PhotoEdit,
  PhotoEditSettings,
  appendUploadedFiles,
  applyPhotoEdit,
  applyPhotoLook,
  autoPhotoEdit,
  copyJpegMetadata,
  editedPhotoFileName,
  exportPhotoEdit,
  isNeutralEdit,
  neutralPhotoEdit,
  photoLookPadding
} from './photo-edit.util';
import { cropToRatio, flipGeometry, geometrySize, neutralGeometry, resizeCrop, rotateGeometry } from './photo-geometry.util';
import { PhotoText } from './photo-text.util';

const settings = (changes: Partial<PhotoEditSettings>): PhotoEditSettings => ({ ...neutralPhotoEdit(), ...changes });

const edit = (changes: Partial<PhotoEdit> = {}): PhotoEdit => ({
  settings: neutralPhotoEdit(),
  geometry: neutralGeometry(),
  effect: null,
  effectAmount: 100,
  texts: [],
  ...changes
});

const caption = (changes: Partial<PhotoText>): PhotoText => ({
  id: 1, text: 'X', x: 0.5, y: 0.5, size: 20, angle: 0, color: '#ffffff', font: 'Arial', bold: true, italic: false, style: 'plain', ...changes
});

/** Image déterministe avec détails fins, dégradés et couleurs variées. */
function samplePixels(width: number, height: number): Uint8ClampedArray<ArrayBuffer> {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      data[i] = (x * 7 + y * 3) % 256;
      data[i + 1] = (x * y) % 256;
      data[i + 2] = (y * 11) % 256;
      data[i + 3] = 255;
    }
  }
  return data;
}

function onePixel(rgb: [number, number, number], changes: Partial<PhotoEditSettings>): number[] {
  const data = new Uint8ClampedArray([...rgb, 255]);
  applyPhotoEdit(data, 1, 1, settings(changes));
  return Array.from(data);
}

async function loadImage(blob: Blob): Promise<HTMLImageElement> {
  const image = new Image();
  image.src = URL.createObjectURL(blob);
  await image.decode();
  return image;
}

async function paintedBlob(width: number, height: number, type: string, paint: (ctx: CanvasRenderingContext2D) => void): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  paint(canvas.getContext('2d')!);
  return new Promise((resolve) => canvas.toBlob((blob) => resolve(blob!), type, 0.95));
}

function readPixel(image: HTMLImageElement, x: number, y: number): number[] {
  const canvas = document.createElement('canvas');
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  const ctx = canvas.getContext('2d')!;
  ctx.drawImage(image, 0, 0);
  return Array.from(ctx.getImageData(x, y, 1, 1).data);
}

/** Bloc EXIF minimal : orientation 6 dans IFD0, puis un pointeur vers une miniature. */
function exifSegment(): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(10 + 8 + 2 + 12 + 4);
  const view = new DataView(bytes.buffer);
  view.setUint16(0, 0xffe1);
  view.setUint16(2, bytes.length - 2);
  bytes.set([0x45, 0x78, 0x69, 0x66, 0, 0], 4);
  view.setUint16(10, 0x4949);
  view.setUint16(12, 42, true);
  view.setUint32(14, 8, true);
  view.setUint16(18, 1, true);
  view.setUint16(20, 0x0112, true);
  view.setUint16(22, 3, true);
  view.setUint32(24, 1, true);
  view.setUint16(28, 6, true);
  view.setUint32(32, 1234, true);
  return bytes;
}

async function withExif(jpeg: Blob): Promise<Blob> {
  const bytes = new Uint8Array(await jpeg.arrayBuffer());
  return new Blob([bytes.slice(0, 2), exifSegment(), bytes.slice(2)], { type: 'image/jpeg' });
}

describe('photo edit', () => {
  it('leaves pixels untouched with neutral settings', () => {
    const data = samplePixels(20, 20);
    const before = Array.from(data);
    applyPhotoEdit(data, 20, 20, neutralPhotoEdit());
    expect(Array.from(data)).toEqual(before);
  });

  it('moves each setting in the expected direction', () => {
    expect(onePixel([100, 100, 100], { exposure: 50 })[0]).toBe(200);
    expect(onePixel([100, 100, 100], { brightness: 50 })[0]).toBeGreaterThan(100);
    expect(onePixel([200, 200, 200], { contrast: 50 })[0]).toBeGreaterThan(200);
    expect(onePixel([60, 60, 60], { contrast: 50 })[0]).toBeLessThan(60);
    expect(onePixel([40, 40, 40], { shadows: 100 })[0]).toBeGreaterThan(50);
    expect(onePixel([220, 220, 220], { highlights: -100 })[0]).toBeLessThan(200);
    const warm = onePixel([120, 120, 120], { temperature: 50 });
    expect(warm[0]).toBeGreaterThan(warm[2]);
  });

  it('removes color with grayscale or minimum saturation, and keeps greys neutral', () => {
    for (const changes of [{ grayscale: 100 }, { saturation: -100 }]) {
      const [r, g, b] = onePixel([200, 80, 30], changes);
      expect(Math.max(r, g, b) - Math.min(r, g, b)).toBeLessThanOrEqual(1);
    }
    const [r, g, b] = onePixel([128, 128, 128], { hue: 90, saturation: 60, vibrance: 60 });
    expect(Math.max(r, g, b) - Math.min(r, g, b)).toBeLessThanOrEqual(1);
  });

  it('sharpens and softens edges', () => {
    const edge = (sharpness: number): number => {
      const data = new Uint8ClampedArray(20 * 4).fill(255);
      for (let x = 0; x < 20; x++) {
        data.fill(x < 10 ? 80 : 170, x * 4, x * 4 + 3);
      }
      applyPhotoEdit(data, 20, 1, settings({ sharpness }));
      return data[10 * 4] - data[9 * 4];
    };
    expect(edge(80)).toBeGreaterThan(90);
    expect(edge(-80)).toBeLessThan(90);
  });

  it('gives the same result by strips as in one pass, for the settings and for every effect', () => {
    const width = 120;
    const height = 90;
    const tuned = settings({ sharpness: 70, clarity: 60, vignette: 80, contrast: 20, vibrance: 30, hue: 15, grain: 40, glow: 50, fade: 20 });
    const source = samplePixels(width, height);
    for (const effect of [null, ...PHOTO_EFFECTS]) {
      const look = edit({ settings: tuned, effect, effectAmount: 80 });
      const whole = source.slice();
      applyPhotoLook(whole, width, height, look);

      const padding = photoLookPadding(look, width, height);
      const joined = new Uint8ClampedArray(source.length);
      for (let top = 0; top < height; top += 32) {
        const bottom = Math.min(height, top + 32);
        const from = Math.max(0, top - padding);
        const strip = source.slice(from * width * 4, Math.min(height, bottom + padding) * width * 4);
        applyPhotoLook(strip, width, strip.length / width / 4, look, height, from);
        joined.set(strip.subarray((top - from) * width * 4, (bottom - from) * width * 4), top * width * 4);
      }
      const differing = whole.reduce((sum, value, k) => sum + (Math.abs(value - joined[k]) > 1 ? 1 : 0), 0);
      expect(differing).withContext(effect?.id ?? 'settings').toBe(0);
    }
  });

  it('changes the photo with every effect, and not at all at zero strength', () => {
    const source = samplePixels(60, 40);
    for (const effect of PHOTO_EFFECTS) {
      const full = source.slice();
      applyPhotoLook(full, 60, 40, edit({ effect }));
      expect(full.some((value, k) => Math.abs(value - source[k]) > 10)).withContext(effect.id).toBeTrue();
      const none = source.slice();
      applyPhotoLook(none, 60, 40, edit({ effect, effectAmount: 0 }));
      expect(none).withContext(effect.id).toEqual(source);
    }
  });

  it('knows when there is nothing to save', () => {
    expect(isNeutralEdit(edit())).toBeTrue();
    expect(isNeutralEdit(edit({ texts: [caption({ text: '  ' })] }))).toBeTrue();
    expect(isNeutralEdit(edit({ texts: [caption({})] }))).toBeFalse();
    expect(isNeutralEdit(edit({ effect: PHOTO_EFFECTS[0] }))).toBeFalse();
    expect(isNeutralEdit(edit({ geometry: { ...neutralGeometry(), angle: 1 } }))).toBeFalse();
    expect(isNeutralEdit(edit({ geometry: { ...neutralGeometry(), crop: { x: 0, y: 0, width: 0.5, height: 1 } } }))).toBeFalse();
  });

  it('turns the displayed image the requested way, even when mirrored', () => {
    expect(rotateGeometry(neutralGeometry(), true).quarterTurns).toBe(1);
    expect(rotateGeometry(neutralGeometry(), false).quarterTurns).toBe(3);
    expect(rotateGeometry({ ...neutralGeometry(), flipX: true }, true).quarterTurns).toBe(3);
  });

  describe('crop frame', () => {
    const start = { x: 0.2, y: 0.2, width: 0.4, height: 0.4 };
    const inside = (crop: { x: number; y: number; width: number; height: number }): boolean =>
      crop.x >= -1e-9 && crop.y >= -1e-9 && crop.x + crop.width <= 1 + 1e-9 && crop.y + crop.height <= 1 + 1e-9 && crop.width > 0.04 && crop.height > 0.04;

    it('moves only the dragged edges', () => {
      const se = resizeCrop(start, 'se', 0.1, 0.2, null);
      expect([se.x, se.y]).toEqual([0.2, 0.2]);
      expect(se.width).toBeCloseTo(0.5);
      expect(se.height).toBeCloseTo(0.6);
      const w = resizeCrop(start, 'w', 0.1, 0.3, null);
      expect(w.x).toBeCloseTo(0.3);
      expect(w.width).toBeCloseTo(0.3);
      expect([w.y, w.height]).toEqual([0.2, 0.4]);
    });

    it('never leaves the photo and keeps the requested ratio, however far it is dragged', () => {
      for (const handle of ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw', 'move'] as const) {
        for (const ratio of [null, 0.5, 1, 2.2]) {
          const from = ratio === null ? start : cropToRatio(start, ratio);
          for (const dx of [-2, -0.3, 0, 0.07, 2]) {
            for (const dy of [-2, -0.1, 0, 0.2, 2]) {
              const crop = resizeCrop(from, handle, dx, dy, ratio);
              expect(inside(crop)).withContext([handle, ratio, dx, dy, JSON.stringify(crop)].join(' ')).toBeTrue();
              if (ratio !== null) {
                expect(crop.width / crop.height).toBeCloseTo(ratio, 5);
              }
            }
          }
        }
      }
    });

    it('follows the photo when it is turned or mirrored', () => {
      const geometry = { ...neutralGeometry(), crop: { x: 0.1, y: 0.2, width: 0.3, height: 0.5 } };
      const back = rotateGeometry(rotateGeometry(geometry, true), false);
      expect(back.crop.x).toBeCloseTo(0.1);
      expect(back.crop.y).toBeCloseTo(0.2);
      expect(rotateGeometry(geometry, true).crop.x).toBeCloseTo(0.3);
      expect(flipGeometry(geometry, 'flipX').crop.x).toBeCloseTo(0.6);
      expect(flipGeometry({ ...geometry, angle: 4 }, 'flipY').angle).toBe(-4);
    });
  });

  it('exports only the cropped area, at full definition', async () => {
    const source = await paintedBlob(1000, 800, 'image/png', (ctx) => {
      ctx.fillStyle = '#00f';
      ctx.fillRect(0, 0, 1000, 800);
      ctx.fillStyle = '#f00';
      ctx.fillRect(500, 400, 500, 400);
    });
    const geometry = { ...neutralGeometry(), crop: { x: 0.4, y: 0.25, width: 0.5, height: 0.5 } };
    const image = await loadImage(await exportPhotoEdit(await loadImage(source), source, edit({ geometry }), 'image/png'));
    expect([image.naturalWidth, image.naturalHeight]).toEqual([500, 400]);
    expect(readPixel(image, 95, 195)).toEqual([0, 0, 255, 255]);
    expect(readPixel(image, 105, 205)).toEqual([255, 0, 0, 255]);

    // La même zone après un quart de tour : le coin rouge passe en bas à gauche.
    const turned = rotateGeometry(geometry, true);
    const rotated = await loadImage(await exportPhotoEdit(await loadImage(source), source, edit({ geometry: turned }), 'image/png'));
    expect([rotated.naturalWidth, rotated.naturalHeight]).toEqual([400, 500]);
    expect(readPixel(rotated, 190, 110)).toEqual([255, 0, 0, 255]);
    expect(readPixel(rotated, 210, 110)).toEqual([0, 0, 255, 255]);
  });

  it('straightens without empty corners, in the displayed direction', async () => {
    const source = await paintedBlob(900, 600, 'image/png', (ctx) => {
      ctx.fillStyle = '#0a0';
      ctx.fillRect(0, 0, 900, 600);
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, 900, 300);
    });
    for (const angle of [-30, -7.5, 12, 30]) {
      const geometry = { ...neutralGeometry(), angle };
      const image = await loadImage(await exportPhotoEdit(await loadImage(source), source, edit({ geometry }), 'image/png'));
      const size = geometrySize(900, 600, geometry);
      expect([image.naturalWidth, image.naturalHeight]).toEqual([size.width, size.height]);
      expect(size.width / size.height).toBeCloseTo(1.5, 1);
      for (const [x, y] of [[0, 0], [size.width - 1, 0], [0, size.height - 1], [size.width - 1, size.height - 1]]) {
        expect(readPixel(image, x, y)[3]).withContext(`${angle}° ${x},${y}`).toBeGreaterThan(250);
      }
      // Sens horaire : l’horizon descend à droite, donc le bord droit est blanc au milieu.
      const right = readPixel(image, size.width - 5, Math.round(size.height / 2));
      expect(right[0]).toBe(angle > 0 ? 255 : 0);
    }
  });

  it('writes texts on the exported photo, above effects and inside the frame', async () => {
    const source = await paintedBlob(600, 400, 'image/png', (ctx) => ctx.fillRect(0, 0, 600, 400));
    const original = await loadImage(source);
    const ink = async (texts: PhotoText[]): Promise<{ left: number; right: number; count: number }> => {
      const image = await loadImage(await exportPhotoEdit(original, source, edit({ texts }), 'image/png'));
      const canvas = document.createElement('canvas');
      canvas.width = 600;
      canvas.height = 400;
      const ctx = canvas.getContext('2d')!;
      ctx.drawImage(image, 0, 0);
      const { data } = ctx.getImageData(0, 0, 600, 400);
      const found = { left: 600, right: 0, count: 0 };
      for (let p = 0; p < 240_000; p++) {
        if (data[p * 4] > 128) {
          found.left = Math.min(found.left, p % 600);
          found.right = Math.max(found.right, p % 600);
          found.count++;
        }
      }
      return found;
    };
    expect((await ink([caption({ text: ' ' })])).count).toBe(0);
    const placed = await ink([caption({ x: 0.25 })]);
    expect((placed.left + placed.right) / 2).toBeCloseTo(150, -1);
    const long = await ink([caption({ text: 'une phrase bien trop longue pour tenir sur une seule ligne' })]);
    expect(long.left).toBeGreaterThan(0);
    expect(long.right).toBeLessThan(599);
    for (const style of ['shadow', 'outline', 'box'] as const) {
      expect((await ink([caption({ style, text: 'Été\n2027', angle: 20 })])).count).withContext(style).toBeGreaterThan(200);
    }
  });

  it('exports at full size, rotated, across several strips', async () => {
    const source = await paintedBlob(1600, 2600, 'image/png', (ctx) => {
      ctx.fillStyle = '#000';
      ctx.fillRect(0, 0, 1600, 2600);
      ctx.fillStyle = '#f00';
      ctx.fillRect(0, 0, 100, 100);
    });
    const turned = rotateGeometry(neutralGeometry(), true);
    const out = await exportPhotoEdit(await loadImage(source), source, edit({ geometry: turned }), 'image/png');
    const image = await loadImage(out);
    expect([image.naturalWidth, image.naturalHeight]).toEqual([2600, 1600]);
    expect(readPixel(image, 2550, 50)).toEqual([255, 0, 0, 255]);
    expect(readPixel(image, 50, 50)).toEqual([0, 0, 0, 255]);
    expect(readPixel(image, 1300, 1500)).toEqual([0, 0, 0, 255]);
  });

  it('keeps EXIF, with orientation reset and the old thumbnail detached', async () => {
    const jpeg = await paintedBlob(40, 20, 'image/jpeg', (ctx) => ctx.fillRect(0, 0, 40, 20));
    const out = await copyJpegMetadata(await withExif(jpeg), jpeg);
    const view = new DataView(await out.arrayBuffer());
    expect(view.getUint16(0)).toBe(0xffd8);
    expect(view.getUint16(2)).toBe(0xffe1);
    expect(view.getUint16(2 + 28, true)).toBe(1);
    expect(view.getUint32(2 + 32, true)).toBe(0);
    const image = await loadImage(out);
    expect([image.naturalWidth, image.naturalHeight]).toEqual([40, 20]);
  });

  it('does not turn a phone photo twice', async () => {
    const jpeg = await paintedBlob(40, 20, 'image/jpeg', (ctx) => ctx.fillRect(0, 0, 40, 20));
    const source = await withExif(jpeg);
    const shown = await loadImage(source);
    expect([shown.naturalWidth, shown.naturalHeight]).toEqual([20, 40]);
    const out = await loadImage(await exportPhotoEdit(shown, source, edit({ settings: settings({ contrast: 10 }) }), 'image/jpeg'));
    expect([out.naturalWidth, out.naturalHeight]).toEqual([20, 40]);
  });

  it('names copies without the word that makes the server change the activity thumbnail', () => {
    expect(editedPhotoFileName('IMG_12.jpeg', 'image/jpeg')).toBe('IMG_12_edit.jpg');
    expect(editedPhotoFileName('IMG_12_edit.jpg', 'image/jpeg')).toBe('IMG_12_edit.jpg');
    expect(editedPhotoFileName('plage_thumbnail.png', 'image/png')).toBe('plage_edit.png');
    expect(editedPhotoFileName('thumbnail.jpg', 'image/jpeg')).toBe('photo_edit.jpg');
  });

  describe('automatic settings', () => {
    /** Dégradé de gris entre deux niveaux, avec un gain par canal pour simuler une dominante. */
    const ramp = (from: number, to: number, gains = [1, 1, 1]): Uint8ClampedArray => {
      const data = new Uint8ClampedArray(4000 * 4);
      for (let p = 0; p < 4000; p++) {
        const level = from + ((to - from) * p) / 3999;
        data.set([level * gains[0], level * gains[1], level * gains[2], 255], p * 4);
      }
      return data;
    };

    it('brightens a dark flat photo and widens its tones without clipping it', () => {
      const data = ramp(20, 110);
      const found = autoPhotoEdit(data);
      expect(found.exposure).toBeGreaterThan(10);
      const spread = (pixels: Uint8ClampedArray): number => pixels[3800 * 4] - pixels[200 * 4];
      const before = spread(data);
      applyPhotoEdit(data, 4000, 1, { ...found, sharpness: 0, clarity: 0 });
      expect(spread(data)).toBeGreaterThan(before * 1.3);
      expect(data[3900 * 4]).toBeLessThan(255);
    });

    it('reduces a color cast in both directions', () => {
      expect(autoPhotoEdit(ramp(40, 220, [1, 0.95, 0.85])).temperature).toBeLessThan(0);
      expect(autoPhotoEdit(ramp(40, 220, [0.85, 0.95, 1])).temperature).toBeGreaterThan(0);
    });

    it('keeps black and white photos grey and barely touches a balanced one', () => {
      const found = autoPhotoEdit(ramp(5, 240));
      expect([found.temperature, found.tint, found.vibrance, found.saturation]).toEqual([0, 0, 0, 0]);
      expect(Math.abs(found.exposure)).toBeLessThanOrEqual(3);
      expect(Math.abs(found.brightness)).toBeLessThanOrEqual(5);
      expect(found.contrast).toBeLessThanOrEqual(5);
    });

    it('darkens an overexposed photo and recovers its highlights', () => {
      const found = autoPhotoEdit(ramp(150, 255));
      expect(found.exposure).toBe(0);
      expect(found.brightness).toBeLessThan(0);
      expect(found.highlights).toBeLessThan(0);
    });

    it('finds the same settings whatever the image size', () => {
      const reference = autoPhotoEdit(ramp(20, 110));
      for (const pixels of [19_999, 20_001, 352_352, 1400 * 933]) {
        const data = new Uint8ClampedArray(pixels * 4);
        for (let p = 0; p < pixels; p++) {
          data.fill(20 + (90 * p) / (pixels - 1), p * 4, p * 4 + 3);
          data[p * 4 + 3] = 255;
        }
        const found = autoPhotoEdit(data);
        for (const key of Object.keys(reference) as (keyof PhotoEditSettings)[]) {
          expect(Math.abs(found[key] - reference[key])).toBeLessThanOrEqual(1);
        }
      }
    });

    it('stays within slider limits on extreme or transparent images', () => {
      for (const data of [ramp(0, 0), ramp(255, 255), ramp(0, 6), new Uint8ClampedArray(400)]) {
        for (const value of Object.values(autoPhotoEdit(data))) {
          expect(Number.isInteger(value) && Math.abs(value) <= 40).toBeTrue();
        }
      }
    });
  });

  it('appends uploaded files once', () => {
    const a = { fieldId: 'a' };
    const b = { fieldId: 'b' };
    expect(appendUploadedFiles(null, [a])).toEqual([a]);
    expect(appendUploadedFiles([a], [a, b])).toEqual([a, b]);
  });
});
