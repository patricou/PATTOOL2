import { CommonModule } from '@angular/common';
import { Component, EventEmitter, Input, Output } from '@angular/core';

export interface NowTickerItem {
  id?: string;
  key?: string;
  value: string;
}

/** Full-width scrolling strip, same shape as the satellite ticker. */
@Component({
  selector: 'app-now-ticker',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './now-ticker.component.html',
  styleUrls: ['./now-ticker.component.css']
})
export class NowTickerComponent {
  @Input() label = '';
  @Input() shortLabel = '';
  @Input() icon = 'fa-music';
  @Input() accent = '#1f6feb';
  @Input() idle = '';
  @Input() ariaLabel = '';
  @Input() items: NowTickerItem[] = [];
  /** 1 = vitesse habituelle ; au-dessus de 1, le bandeau défile plus lentement. */
  @Input() pace = 1;
  @Output() itemClick = new EventEmitter<NowTickerItem>();

  private static readonly REPEATS_SHORT = [0, 1];
  private static readonly REPEATS_MEDIUM = [0, 1, 2, 3];
  private static readonly REPEATS_LONG = [0, 1, 2, 3, 4, 5, 6, 7];

  get itemsClickable(): boolean {
    return this.itemClick.observed;
  }

  trackIndex(index: number): number {
    return index;
  }

  onItemActivate(item: NowTickerItem, event: Event): void {
    if (!this.itemsClickable) {
      return;
    }
    event.preventDefault();
    this.itemClick.emit(item);
  }

  /**
   * Moins de copies quand le contenu est déjà long (OpenAgenda, etc.) :
   * la piste reste assez large pour la boucle, sans allonger inutilement le trajet.
   */
  get repeats(): number[] {
    const chars = this.contentChars;
    if (this.items.length > 10 || chars > 360) {
      return NowTickerComponent.REPEATS_SHORT;
    }
    if (this.items.length > 5 || chars > 180) {
      return NowTickerComponent.REPEATS_MEDIUM;
    }
    return NowTickerComponent.REPEATS_LONG;
  }

  get durationSec(): number {
    const one = this.contentChars;
    const pace = Number.isFinite(this.pace) && this.pace > 0 ? this.pace : 1;
    // Durée proportionnelle à la longueur : la vitesse reste constante même avec beaucoup d’entrées.
    const seconds = ((one * this.repeats.length * 8) / 72) * pace;
    return Math.max(28, Math.round(seconds));
  }

  private get contentChars(): number {
    return this.items.reduce(
      (sum, item) => sum + (item.key ? item.key.length + 2 : 0) + item.value.length + 4,
      0
    );
  }
}

export function clipNowTickerText(value: string | null | undefined, max = 360): string {
  const clean = (value || '').replace(/\s+/g, ' ').trim();
  if (!clean) {
    return '';
  }
  if (clean.length <= max) {
    return clean;
  }
  return clean.slice(0, max - 1).trimEnd() + '…';
}
