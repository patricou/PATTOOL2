import { PixelSize } from './photo-geometry.util';

/** Textes posés sur la photo finale. Positions et tailles sont relatives, donc identiques à l’aperçu et à l’export. */

export type PhotoTextStyle = 'plain' | 'shadow' | 'outline' | 'box';

export interface PhotoText {
  id: number;
  text: string;
  /** Centre du texte, en fractions (0 à 1) de la photo. */
  x: number;
  y: number;
  /** Hauteur des lettres, en % du petit côté de la photo. */
  size: number;
  /** Inclinaison en degrés. */
  angle: number;
  color: string;
  font: string;
  bold: boolean;
  italic: boolean;
  style: PhotoTextStyle;
}

/** Polices déjà présentes sur les appareils : rien à télécharger, et l’export est identique à l’aperçu. */
export const PHOTO_TEXT_FONTS: readonly { label: string; css: string }[] = [
  { label: 'Arial', css: 'Arial, Helvetica, sans-serif' },
  { label: 'Georgia', css: 'Georgia, "Times New Roman", serif' },
  { label: 'Impact', css: 'Impact, "Arial Narrow", sans-serif' },
  { label: 'Courier', css: '"Courier New", Courier, monospace' },
  { label: 'Script', css: '"Segoe Script", "Snell Roundhand", "Dancing Script", cursive' }
];

export const PHOTO_TEXT_COLORS: readonly string[] = ['#ffffff', '#000000', '#ffd400', '#e53935', '#1e88e5', '#43a047'];

const LINE_HEIGHT = 1.2;
const MAX_LINE_WIDTH = 0.94;

/** Dessine les textes et renvoie l’encombrement de chacun (en pixels, avant inclinaison), par identifiant. */
export function drawPhotoTexts(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  texts: readonly PhotoText[]
): Map<number, PixelSize> {
  const sizes = new Map<number, PixelSize>();
  for (const item of texts) {
    const px = Math.max(1, (item.size / 100) * Math.min(width, height));
    ctx.save();
    ctx.font = `${item.italic ? 'italic ' : ''}${item.bold ? 'bold ' : ''}${px}px ${item.font}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.direction = /[\u0590-\u08ff]/.test(item.text) ? 'rtl' : 'ltr';

    const lines = wrapText(ctx, item.text, width * MAX_LINE_WIDTH);
    const textWidth = Math.max(px, ...lines.map((line) => ctx.measureText(line).width));
    const box = { width: textWidth + px * 0.6, height: lines.length * px * LINE_HEIGHT + px * 0.3 };
    sizes.set(item.id, box);

    if (item.text.trim() !== '') {
      ctx.translate(item.x * width, item.y * height);
      ctx.rotate((item.angle * Math.PI) / 180);
      paintLines(ctx, lines, px, box, item);
    }
    ctx.restore();
  }
  return sizes;
}

function paintLines(ctx: CanvasRenderingContext2D, lines: string[], px: number, box: PixelSize, item: PhotoText): void {
  const opposite = isLight(item.color) ? '0, 0, 0' : '255, 255, 255';
  if (item.style === 'box') {
    ctx.fillStyle = `rgba(${opposite}, 0.6)`;
    ctx.beginPath();
    ctx.roundRect(-box.width / 2, -box.height / 2, box.width, box.height, px * 0.2);
    ctx.fill();
  }
  const each = (paint: (line: string, y: number) => void): void =>
    lines.forEach((line, index) => paint(line, (index - (lines.length - 1) / 2) * px * LINE_HEIGHT));
  if (item.style === 'outline') {
    ctx.strokeStyle = `rgb(${opposite})`;
    ctx.lineWidth = px * 0.14;
    ctx.lineJoin = 'round';
    each((line, y) => ctx.strokeText(line, 0, y));
  }
  if (item.style === 'shadow') {
    ctx.shadowColor = `rgba(${opposite}, 0.75)`;
    ctx.shadowBlur = px * 0.16;
    ctx.shadowOffsetX = ctx.shadowOffsetY = px * 0.05;
  }
  ctx.fillStyle = item.color;
  each((line, y) => ctx.fillText(line, 0, y));
}

/** Retours à la ligne saisis, plus ceux nécessaires pour tenir dans la photo. */
function wrapText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split('\n')) {
    let line = '';
    for (const word of paragraph.split(' ')) {
      const longer = line === '' ? word : `${line} ${word}`;
      if (line !== '' && ctx.measureText(longer).width > maxWidth) {
        lines.push(line);
        line = word;
      } else {
        line = longer;
      }
    }
    lines.push(line);
  }
  return lines;
}

function isLight(color: string): boolean {
  const value = parseInt(color.slice(1), 16);
  return 0.213 * ((value >> 16) & 255) + 0.715 * ((value >> 8) & 255) + 0.072 * (value & 255) > 128;
}
