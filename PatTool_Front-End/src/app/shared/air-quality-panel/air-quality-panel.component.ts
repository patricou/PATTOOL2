import { ChangeDetectorRef, Component, Input, OnChanges, SimpleChanges } from '@angular/core';
import { CommonModule } from '@angular/common';
import { TranslateModule } from '@ngx-translate/core';
import { AirQuality, ApiService } from '../../services/api.service';
import { extractGeocodeCityName, looksLikeCoordinates } from '../weather-point-popup.util';

@Component({
  selector: 'app-air-quality-panel',
  standalone: true,
  imports: [CommonModule, TranslateModule],
  templateUrl: './air-quality-panel.component.html',
  styleUrls: ['./air-quality-panel.component.css']
})
export class AirQualityPanelComponent implements OnChanges {
  @Input() lat: number | null = null;
  @Input() lon: number | null = null;
  @Input() place = '';
  @Input() address: Record<string, unknown> | null = null;

  loading = false;
  error = '';
  data: AirQuality | null = null;
  alt: number | null = null;
  private loadedKey = '';
  private altKey = '';

  constructor(private api: ApiService, private cdr: ChangeDetectorRef) {}

  ngOnChanges(_changes: SimpleChanges): void {
    this.load();
    this.loadAltitude();
  }

  coordsLabel(): string {
    const lat = Number(this.lat);
    const lon = Number(this.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
      return '';
    }
    const coords = `${lat.toFixed(7)}, ${lon.toFixed(7)}`;
    if (this.alt == null) {
      return coords;
    }
    return `${coords}, ${this.alt.toFixed(1)} m`;
  }

  aqiClass(value: number | null | undefined): string {
    const n = Number(value);
    if (!Number.isFinite(n)) {
      return '';
    }
    if (n <= 20) {
      return 'aq-good';
    }
    if (n <= 40) {
      return 'aq-fair';
    }
    if (n <= 60) {
      return 'aq-moderate';
    }
    if (n <= 80) {
      return 'aq-poor';
    }
    return 'aq-bad';
  }

  aqiLabel(value: number | null | undefined): string {
    const n = Number(value);
    if (!Number.isFinite(n)) {
      return 'AIR_QUALITY.UNKNOWN';
    }
    if (n <= 20) {
      return 'AIR_QUALITY.GOOD';
    }
    if (n <= 40) {
      return 'AIR_QUALITY.FAIR';
    }
    if (n <= 60) {
      return 'AIR_QUALITY.MODERATE';
    }
    if (n <= 80) {
      return 'AIR_QUALITY.POOR';
    }
    if (n <= 100) {
      return 'AIR_QUALITY.VERY_POOR';
    }
    return 'AIR_QUALITY.EXTREME';
  }

  pollenTotal(): number {
    const row = this.data;
    if (!row) {
      return 0;
    }
    return [row.alderPollen, row.birchPollen, row.grassPollen, row.mugwortPollen, row.olivePollen, row.ragweedPollen]
      .map((value) => Number(value) || 0)
      .reduce((sum, value) => sum + value, 0);
  }

  aqiValueClass(value: number | null | undefined): string {
    const n = Number(value);
    if (!Number.isFinite(n)) {
      return '';
    }
    if (n <= 20) {
      return 'aq-val-good';
    }
    if (n <= 40) {
      return 'aq-val-limit';
    }
    return 'aq-val-bad';
  }

  metricClass(kind: 'pm25' | 'pm10' | 'uv' | 'ozone' | 'no2' | 'pollen', value: number | null | undefined): string {
    const band = this.metricBand(kind, value);
    if (band <= 0) {
      return '';
    }
    if (band === 1) {
      return 'aq-val-good';
    }
    if (band === 2) {
      return 'aq-val-limit';
    }
    return 'aq-val-bad';
  }

  private metricBand(kind: 'pm25' | 'pm10' | 'uv' | 'ozone' | 'no2' | 'pollen', value: number | null | undefined): number {
    const n = Number(value);
    if (!Number.isFinite(n)) {
      return 0;
    }
    const limits = {
      pm25: [5, 15, 50, 90, 140],
      pm10: [15, 45, 120, 195, 270],
      uv: [2, 5, 7, 10, 11],
      ozone: [60, 100, 120, 160, 180],
      no2: [10, 25, 60, 100, 150],
      pollen: [20, 50, 100, 200, 200]
    }[kind];
    if (n <= limits[0]) {
      return 1;
    }
    if (n <= limits[1]) {
      return 2;
    }
    if (n <= limits[2]) {
      return 3;
    }
    if (n <= limits[3]) {
      return 4;
    }
    if (n <= limits[4]) {
      return 5;
    }
    return 6;
  }

  cityLabel(): string {
    const fromAddress = extractGeocodeCityName({ address: this.address, displayName: this.place });
    if (fromAddress) {
      return fromAddress;
    }
    const raw = (this.place || '').trim();
    if (!raw || looksLikeCoordinates(raw) || raw.includes(',')) {
      return '';
    }
    return raw;
  }

  format(value: number | null | undefined, digits = 0): string {
    const n = Number(value);
    if (!Number.isFinite(n)) {
      return '—';
    }
    return n.toFixed(digits);
  }

  private loadAltitude(): void {
    const lat = Number(this.lat);
    const lon = Number(this.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
      this.alt = null;
      this.altKey = '';
      return;
    }
    const key = `${lat.toFixed(6)}|${lon.toFixed(6)}`;
    if (key === this.altKey) {
      return;
    }
    this.altKey = key;
    this.alt = null;
    this.api.getAllAltitudes(lat, lon, null).subscribe({
      next: (response) => {
        if (this.altKey !== key) {
          return;
        }
        const altitude = response?.altitudes?.[0]?.altitude;
        this.alt = typeof altitude === 'number' && Number.isFinite(altitude) ? altitude : null;
        this.cdr.detectChanges();
      },
      error: () => {
        if (this.altKey !== key) {
          return;
        }
        this.alt = null;
        this.cdr.detectChanges();
      }
    });
  }

  private load(): void {
    const lat = Number(this.lat);
    const lon = Number(this.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
      return;
    }
    const key = `${lat.toFixed(3)}|${lon.toFixed(3)}`;
    if (key === this.loadedKey && (this.data || this.loading)) {
      return;
    }
    this.loadedKey = key;
    this.loading = true;
    this.error = '';
    this.api.getAirQuality(lat, lon).subscribe({
      next: (payload) => {
        this.loading = false;
        if (payload?.error) {
          this.data = null;
          this.error = 'AIR_QUALITY.ERROR';
        } else {
          this.data = payload;
        }
        this.cdr.detectChanges();
      },
      error: () => {
        this.loading = false;
        this.data = null;
        this.error = 'AIR_QUALITY.ERROR';
        this.cdr.detectChanges();
      }
    });
  }
}
