import { Component, OnDestroy, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { HttpErrorResponse } from '@angular/common/http';
import { Subscription } from 'rxjs';

import {
  ApiService,
  GaiaDataLink,
  GaiaJob,
  GaiaTable
} from '../services/api.service';
import { MondeSkinPickerComponent } from '../shared/monde-skin-picker.component';
import { MondeSkinController } from '../shared/monde-skin.controller';
import { MONDE_SKIN_HOST } from '../shared/monde-skin-host';

type GaiaTab = 'maps' | 'cone' | 'source' | 'adql' | 'catalog' | 'datalink' | 'service';

interface GaiaPreset {
  key: string;
  ra: number;
  dec: number;
}

interface SkyPin {
  key: string;
  ra: number;
  dec: number;
  x: number;
  y: number;
}

interface FieldDot {
  id: string;
  x: number;
  y: number;
  r: number;
  fill: string;
  mag: number | null;
  ly: number | null;
}

interface FieldChart {
  wide: boolean;
  arcmin: number;
  dots: FieldDot[];
}

interface CatalogTable {
  name: string;
  description: string;
}

@Component({
  selector: 'app-gaia',
  standalone: true,
  imports: [MondeSkinPickerComponent, CommonModule, FormsModule, TranslateModule],
  templateUrl: './gaia.component.html',
  styleUrls: ['./gaia.component.css'],
  host: { ...MONDE_SKIN_HOST, class: 'pat-skin-host pat-family-monde' }
})
export class GaiaComponent implements OnInit, OnDestroy {
  readonly skin = new MondeSkinController();


  readonly releases = [
    { id: 'gaiadr4', label: 'DR4' },
    { id: 'gaiadr3', label: 'DR3' },
    { id: 'gaiaedr3', label: 'EDR3' },
    { id: 'gaiadr2', label: 'DR2' },
    { id: 'gaiadr1', label: 'DR1' }
  ];
  readonly datalinkReleases = ['Gaia DR4', 'Gaia DR3', 'Gaia DR2', 'Gaia DR1'];
  readonly presets: GaiaPreset[] = [
    { key: 'GAIA.PRESET_VEGA', ra: 279.2347, dec: 38.7837 },
    { key: 'GAIA.PRESET_SIRIUS', ra: 101.2872, dec: -16.7161 },
    { key: 'GAIA.PRESET_BETELGEUSE', ra: 88.7929, dec: 7.4071 },
    { key: 'GAIA.PRESET_POLARIS', ra: 37.9546, dec: 89.2641 },
    { key: 'GAIA.PRESET_PLEIADES', ra: 56.8711, dec: 24.1053 },
    { key: 'GAIA.PRESET_GALAXY', ra: 266.4168, dec: -29.0078 }
  ];
  readonly examples = [
    {
      key: 'GAIA.EXAMPLE_VEGA',
      adql: "SELECT TOP 20 source_id, ra, dec, parallax, phot_g_mean_mag\nFROM gaiadr4.gaia_source\nWHERE 1 = CONTAINS(POINT('ICRS', ra, dec), CIRCLE('ICRS', 279.2347, 38.7837, 0.02))"
    },
    {
      key: 'GAIA.EXAMPLE_BRIGHT',
      adql: 'SELECT TOP 20 source_id, ra, dec, parallax, phot_g_mean_mag\nFROM gaiadr4.gaia_source\nWHERE phot_g_mean_mag < 5 AND parallax > 50\nORDER BY phot_g_mean_mag'
    },
    {
      key: 'GAIA.EXAMPLE_SCHEMAS',
      adql: 'SELECT schema_name, description\nFROM tap_schema.schemas\nORDER BY schema_name'
    }
  ];

  readonly maps = [
    {
      id: 'color',
      titleKey: 'GAIA.MAP_COLOR',
      textKey: 'GAIA.MAP_COLOR_TEXT',
      src: 'https://media.esa.int/global/public/common/image/2026/11/402784/image-thumb__402784__fit_large/gaia-dr4-rgb-cartesian-2000x1000.6ca46ae2.webp',
      page: 'https://www.esa.int/media/about-us/directorates/science/gaia/the-milky-way-in-full-colour-from-gaia-s-data-release-4'
    },
    {
      id: 'density',
      titleKey: 'GAIA.MAP_DENSITY',
      textKey: 'GAIA.MAP_DENSITY_TEXT',
      src: 'https://media.esa.int/global/public/common/image/2026/11/402802/image-thumb__402802__fit_large/gaia-dr4-nsrc-cartesian-4000x2000.155e8a53.webp',
      page: 'https://www.esa.int/media/about-us/directorates/science/gaia/gaia-data-release-4-how-many-stars-per-pixel-of-milky-way'
    },
    {
      id: 'hammer',
      titleKey: 'GAIA.MAP_HAMMER',
      textKey: 'GAIA.MAP_HAMMER_TEXT',
      src: 'https://media.esa.int/global/public/common/image/2026/11/402805/image-thumb__402805__fit_large/gaia-dr4-nsrc-hammer-8000x4000.d179850d.webp',
      page: 'https://www.esa.int/media/about-us/directorates/science/gaia/gaia-data-release-4-stars-per-pixel-of-milky-way'
    }
  ];
  mapId = 'color';
  selectedPinKey = '';
  selectedDotId = '';

  activeTab: GaiaTab = 'maps';
  availabilityNote = '';
  archiveUp: boolean | null = null;

  coneRelease = 'gaiadr4';
  coneRa = '279.2347';
  coneDec = '38.7837';
  coneRadius = '1';
  coneMag = '';

  sourceRelease = 'gaiadr4';
  sourceId = '';

  adql = this.examples[0].adql;
  adqlMaxrec = 50;
  job: GaiaJob | null = null;

  schemaNames: string[] = [];
  catalogSchema = 'gaiadr4';
  catalogTables: CatalogTable[] = [];
  glotsKeyword = '';

  datalinkRelease = 'Gaia DR4';
  datalinkId = '';
  retrievalType = 'MEAN_SPECTRUM_XP';
  datalink: GaiaDataLink | null = null;
  productText = '';

  accessUrls: string[] = [];

  results: Partial<Record<GaiaTab, GaiaTable | null>> = {};
  errors: Partial<Record<GaiaTab, string>> = {};
  loading: Partial<Record<GaiaTab, boolean>> = {};

  private seq: Partial<Record<GaiaTab, number>> = {};
  private subs: Partial<Record<string, Subscription>> = {};
  private pollTimer: ReturnType<typeof setTimeout> | null = null;
  private pollCount = 0;

  constructor(
    private api: ApiService,
    private translate: TranslateService
  ) {}

  ngOnInit(): void {
    this.skin.start();
    this.refreshAvailability();
  }

  ngOnDestroy(): void {
    this.skin.stop();
    this.stopPoll();
    Object.values(this.subs).forEach(sub => sub?.unsubscribe());
  }

  selectTab(tab: GaiaTab): void {
    this.activeTab = tab;
    if (tab === 'catalog' && this.schemaNames.length === 0 && !this.loading.catalog) {
      this.loadSchemas();
    }
    if (tab === 'service' && this.accessUrls.length === 0 && !this.loading.service) {
      this.loadCapabilities();
    }
  }

  refreshAvailability(): void {
    this.track('availability', this.api.getGaiaAvailability().subscribe({
      next: status => {
        if (status.note === 'mirror') {
          this.archiveUp = null;
          this.availabilityNote = 'GAIA.MIRROR';
          return;
        }
        this.archiveUp = status.available;
        this.availabilityNote = status.available
          ? 'GAIA.AVAILABLE'
          : (status.note === 'overloaded' ? 'GAIA.ERROR_OVERLOADED' : 'GAIA.DOWN');
      },
      error: () => {
        this.archiveUp = false;
        this.availabilityNote = 'GAIA.ERROR';
      }
    }));
  }

  usePreset(preset: GaiaPreset): void {
    this.coneRa = String(preset.ra);
    this.coneDec = String(preset.dec);
    this.searchCone();
  }

  searchCone(): void {
    const ra = Number(this.coneRa);
    const dec = Number(this.coneDec);
    const radiusArcmin = Number(this.coneRadius);
    const mag = this.coneMag.trim() === '' ? null : Number(this.coneMag);
    if (!Number.isFinite(ra) || ra < 0 || ra > 360
      || !Number.isFinite(dec) || dec < -90 || dec > 90
      || !Number.isFinite(radiusArcmin) || radiusArcmin <= 0 || radiusArcmin > 60
      || (mag != null && (!Number.isFinite(mag) || mag < -5 || mag > 30))) {
      this.errors.cone = 'GAIA.ERROR_BAD_REQUEST';
      this.results.cone = null;
      return;
    }
    const schema = this.schemaOf(this.coneRelease);
    const radius = (radiusArcmin / 60).toFixed(6);
    const magClause = mag == null ? '' : ` AND phot_g_mean_mag < ${mag}`;
    const columns = schema === 'gaiadr1'
      ? 'source_id, ra, dec, parallax, phot_g_mean_mag'
      : 'source_id, ra, dec, parallax, parallax_error, pmra, pmdec, phot_g_mean_mag, bp_rp, radial_velocity';
    this.runQuery('cone', `SELECT TOP 50 ${columns}
FROM ${schema}.gaia_source
WHERE 1 = CONTAINS(POINT('ICRS', ra, dec), CIRCLE('ICRS', ${ra}, ${dec}, ${radius}))${magClause}
ORDER BY phot_g_mean_mag`, 50);
  }

  searchSource(): void {
    const id = this.sourceId.trim();
    if (!/^\d{1,20}$/.test(id)) {
      this.errors.source = 'GAIA.ERROR_BAD_REQUEST';
      this.results.source = null;
      return;
    }
    const schema = this.schemaOf(this.sourceRelease);
    const columns = schema === 'gaiadr1'
      ? 'source_id, ra, dec, parallax, phot_g_mean_mag'
      : 'source_id, ra, dec, parallax, parallax_error, pmra, pmdec, phot_g_mean_mag, bp_rp, radial_velocity';
    this.runQuery('source', `SELECT TOP 1 ${columns}
FROM ${schema}.gaia_source
WHERE source_id = ${id}`, 1);
  }

  useExample(adql: string): void {
    this.adql = adql;
  }

  runAdql(): void {
    this.stopPoll();
    this.job = null;
    this.runQuery('adql', this.adql, this.boundedMaxrec(this.adqlMaxrec));
  }

  runAdqlAsync(): void {
    this.stopPoll();
    this.job = null;
    this.results.adql = null;
    const seq = this.next('adql');
    this.loading.adql = true;
    this.errors.adql = '';
    this.track('adql', this.api.startGaiaJob(this.adql, this.boundedMaxrec(this.adqlMaxrec)).subscribe({
      next: job => {
        if (seq !== this.seq.adql) {
          return;
        }
        this.job = job;
        this.loading.adql = false;
        this.pollJob(job.jobId, seq);
      },
      error: err => {
        if (seq !== this.seq.adql) {
          return;
        }
        if (this.errorBody(err)?.code === 'overloaded' || err.status === 503) {
          this.runAdql();
          return;
        }
        this.fail('adql', seq, err);
      }
    }));
  }

  cancelJob(): void {
    const jobId = this.job?.jobId;
    this.stopPoll();
    if (!jobId) {
      return;
    }
    this.track('cancel', this.api.deleteGaiaJob(jobId).subscribe({
      next: () => {
        if (this.job) {
          this.job = { ...this.job, phase: 'ABORTED' };
        }
      },
      error: () => undefined
    }));
  }

  loadSchemas(): void {
    const seq = this.next('catalog');
    this.loading.catalog = true;
    this.errors.catalog = '';
    this.track('catalog', this.api.queryGaia(
      'SELECT schema_name, description FROM tap_schema.schemas ORDER BY schema_name',
      100
    ).subscribe({
      next: table => {
        if (seq !== this.seq.catalog) {
          return;
        }
        this.schemaNames = table.rows.map(row => row[0]).filter(name => !!name);
        if (this.schemaNames.length > 0 && !this.schemaNames.includes(this.catalogSchema)) {
          this.catalogSchema = this.schemaNames[0];
        }
        this.loading.catalog = false;
        if (this.catalogSchema) {
          this.loadTables(this.catalogSchema);
        }
      },
      error: err => this.fail('catalog', seq, err)
    }));
  }

  loadTables(schema: string): void {
    if (!/^[a-z][a-z0-9_]{0,40}$/.test(schema)) {
      return;
    }
    this.catalogSchema = schema;
    const seq = this.next('catalog');
    this.loading.catalog = true;
    this.errors.catalog = '';
    this.track('catalog', this.api.queryGaia(
      `SELECT table_name, description FROM tap_schema.tables WHERE schema_name = '${schema}' ORDER BY table_name`,
      300
    ).subscribe({
      next: table => {
        if (seq !== this.seq.catalog) {
          return;
        }
        this.catalogTables = table.rows.map(row => ({ name: row[0], description: row[1] || '' }));
        this.results.catalog = null;
        this.loading.catalog = false;
      },
      error: err => this.fail('catalog', seq, err)
    }));
  }

  loadColumns(tableName: string): void {
    const short = tableName.includes('.') ? (tableName.split('.').pop() || tableName) : tableName;
    const qualified = tableName.includes('.') ? tableName : `${this.catalogSchema}.${tableName}`;
    if (!/^[A-Za-z0-9_.]{1,80}$/.test(qualified) || !/^[A-Za-z0-9_]{1,64}$/.test(short)) {
      return;
    }
    const seq = this.next('catalog');
    this.loading.catalog = true;
    this.errors.catalog = '';
    const sql = (name: string) => `SELECT column_name, datatype, unit, description
FROM tap_schema.columns
WHERE table_name = '${name}'
ORDER BY column_name`;
    this.track('catalog', this.api.queryGaia(sql(qualified), 300).subscribe({
      next: table => {
        if (seq !== this.seq.catalog) {
          return;
        }
        if (table.rowCount === 0 && qualified !== short) {
          this.track('catalog', this.api.queryGaia(sql(short), 300).subscribe({
            next: retry => {
              if (seq !== this.seq.catalog) {
                return;
              }
              this.results.catalog = retry;
              this.loading.catalog = false;
            },
            error: err => this.fail('catalog', seq, err)
          }));
          return;
        }
        this.results.catalog = table;
        this.loading.catalog = false;
      },
      error: err => this.fail('catalog', seq, err)
    }));
  }

  searchGlots(): void {
    const keyword = this.glotsKeyword.trim();
    if (!keyword) {
      this.errors.catalog = 'GAIA.ERROR_BAD_REQUEST';
      return;
    }
    const seq = this.next('catalog');
    this.loading.catalog = true;
    this.errors.catalog = '';
    this.track('catalog', this.api.searchGaiaTables(keyword, 50).subscribe({
      next: table => {
        if (seq !== this.seq.catalog) {
          return;
        }
        this.results.catalog = table;
        this.loading.catalog = false;
      },
      error: err => this.fail('catalog', seq, err)
    }));
  }

  discover(): void {
    const id = this.datalinkId.trim();
    if (!/^\d{1,20}$/.test(id)) {
      this.errors.datalink = 'GAIA.ERROR_BAD_REQUEST';
      this.datalink = null;
      return;
    }
    const seq = this.next('datalink');
    this.loading.datalink = true;
    this.errors.datalink = '';
    this.productText = '';
    this.track('datalink', this.api.getGaiaDataLink(id, this.datalinkRelease).subscribe({
      next: result => {
        if (seq !== this.seq.datalink) {
          return;
        }
        this.datalink = result;
        this.loading.datalink = false;
      },
      error: err => this.fail('datalink', seq, err)
    }));
  }

  previewProduct(retrievalType?: string): void {
    if (retrievalType) {
      this.retrievalType = retrievalType;
    }
    const id = this.datalinkId.trim();
    if (!/^\d{1,20}$/.test(id) || !/^[A-Z][A-Z0-9_]{1,48}$/.test(this.retrievalType) || this.retrievalType === 'ALL') {
      this.errors.datalink = 'GAIA.ERROR_BAD_REQUEST';
      return;
    }
    const seq = this.next('datalink');
    this.loading.datalink = true;
    this.errors.datalink = '';
    this.track('product', this.api.getGaiaProduct(id, this.datalinkRelease, this.retrievalType).subscribe({
      next: text => {
        if (seq !== this.seq.datalink) {
          return;
        }
        this.productText = text.split(/\r?\n/).slice(0, 80).join('\n');
        this.loading.datalink = false;
      },
      error: err => this.fail('datalink', seq, err)
    }));
  }

  loadCapabilities(): void {
    this.loading.service = true;
    this.errors.service = '';
    this.track('service', this.api.getGaiaCapabilities().subscribe({
      next: caps => {
        this.accessUrls = caps.accessUrls || [];
        this.loading.service = false;
      },
      error: err => {
        this.loading.service = false;
        this.errors.service = this.errorText(err);
      }
    }));
    this.refreshAvailability();
  }

  openDataLink(id: string): void {
    this.datalinkId = id;
    this.datalinkRelease = this.releaseLabel(this.activeTab === 'source' ? this.sourceRelease : this.coneRelease);
    this.activeTab = 'datalink';
    this.discover();
  }

  download(table: GaiaTable): void {
    const lines = [table.columns, ...table.rows].map(row => row.map(cell => this.csvCell(cell)).join(','));
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'gaia.csv';
    anchor.click();
    URL.revokeObjectURL(url);
  }

  isSourceId(column: string): boolean {
    return column.toLowerCase() === 'source_id';
  }

  selectedMap() {
    return this.maps.find(map => map.id === this.mapId) ?? this.maps[0];
  }

  mapPins(): SkyPin[] {
    const hammer = this.mapId === 'hammer';
    return this.presets.map(preset => {
      const galactic = this.toGalactic(preset.ra, preset.dec);
      const pos = hammer ? this.toHammer(galactic.l, galactic.b) : this.toCartesian(galactic.l, galactic.b);
      return { key: preset.key, ra: preset.ra, dec: preset.dec, x: pos.x, y: pos.y };
    });
  }

  choosePin(pin: SkyPin): void {
    this.selectedPinKey = pin.key;
  }

  searchAroundPin(pin: SkyPin): void {
    this.coneRa = String(pin.ra);
    this.coneDec = String(pin.dec);
    this.coneRadius = '20';
    this.activeTab = 'cone';
    this.searchCone();
  }

  fieldOf(table: GaiaTable): FieldChart | null {
    const raCol = this.columnIndex(table.columns, 'ra');
    const decCol = this.columnIndex(table.columns, 'dec');
    if (raCol < 0 || decCol < 0) {
      return null;
    }
    const idCol = this.columnIndex(table.columns, 'source_id');
    const magCol = this.columnIndex(table.columns, 'phot_g_mean_mag');
    const colorCol = this.columnIndex(table.columns, 'bp_rp');
    const plxCol = this.columnIndex(table.columns, 'parallax');
    const errCol = this.columnIndex(table.columns, 'parallax_error');
    const stars = table.rows.map((row, index) => {
      const ra = this.cellNumber(row, raCol);
      const dec = this.cellNumber(row, decCol);
      if (ra == null || dec == null || ra < 0 || ra > 360 || dec < -90 || dec > 90) {
        return null;
      }
      return {
        id: (idCol >= 0 && row[idCol]) ? row[idCol] : String(index),
        ra,
        dec,
        mag: this.cellNumber(row, magCol),
        color: this.cellNumber(row, colorCol),
        ly: this.lightYears(this.cellNumber(row, plxCol), this.cellNumber(row, errCol))
      };
    }).filter((star): star is NonNullable<typeof star> => star != null);
    if (stars.length === 0) {
      return null;
    }

    const cone = this.activeTab === 'cone';
    const ra0 = cone ? Number(this.coneRa) : this.meanRa(stars.map(star => star.ra));
    const dec0 = cone ? Number(this.coneDec) : stars.reduce((sum, star) => sum + star.dec, 0) / stars.length;
    if (!Number.isFinite(ra0) || !Number.isFinite(dec0)) {
      return null;
    }
    const placed = stars.map(star => {
      const dra = this.wrapDegrees(ra0 - star.ra);
      const dx = dra * Math.cos(dec0 * Math.PI / 180);
      const dy = star.dec - dec0;
      return { ...star, dx, dy, span: Math.hypot(dx, dy) };
    });
    const farthest = placed.reduce((max, star) => Math.max(max, star.span), 0);
    const asked = cone ? Number(this.coneRadius) / 60 : 0;
    const radiusDeg = Math.max(farthest * 1.12, Number.isFinite(asked) ? asked : 0, 0.02);
    if (radiusDeg > 15) {
      return {
        wide: true,
        arcmin: 0,
        dots: placed.map(star => {
          const galactic = this.toGalactic(star.ra, star.dec);
          const pos = this.toCartesian(galactic.l, galactic.b);
          return {
            id: star.id,
            x: pos.x / 100 * 360,
            y: pos.y / 100 * 180,
            r: this.starRadius(star.mag, 5.5),
            fill: this.starFill(star.color),
            mag: star.mag,
            ly: star.ly
          };
        })
      };
    }
    return {
      wide: false,
      arcmin: Math.round(radiusDeg * 60),
      dots: placed.map(star => ({
        id: star.id,
        x: 100 + (star.dx / radiusDeg) * 84,
        y: 100 - (star.dy / radiusDeg) * 84,
        r: this.starRadius(star.mag, 7),
        fill: this.starFill(star.color),
        mag: star.mag,
        ly: star.ly
      }))
    };
  }

  shownDot(field: FieldChart): FieldDot {
    const chosen = field.dots.find(dot => dot.id === this.selectedDotId);
    if (chosen) {
      return chosen;
    }
    return field.dots.reduce((best, dot) => {
      if (best.mag == null) {
        return dot;
      }
      if (dot.mag == null) {
        return best;
      }
      return dot.mag < best.mag ? dot : best;
    });
  }

  displayError(err: string | undefined): string {
    if (!err) {
      return '';
    }
    return err.startsWith('GAIA.') ? this.translate.instant(err) : err;
  }

  private runQuery(tab: GaiaTab, adql: string, maxrec: number): void {
    const seq = this.next(tab);
    this.loading[tab] = true;
    this.errors[tab] = '';
    this.track(tab, this.api.queryGaia(adql, maxrec).subscribe({
      next: table => {
        if (seq !== this.seq[tab]) {
          return;
        }
        this.results[tab] = table;
        this.selectedDotId = '';
        this.loading[tab] = false;
      },
      error: err => this.fail(tab, seq, err)
    }));
  }

  private pollJob(jobId: string, seq: number): void {
    this.pollCount = 0;
    const tick = () => {
      this.pollTimer = setTimeout(() => {
        if (seq !== this.seq.adql) {
          return;
        }
        this.pollCount++;
        this.track('poll', this.api.getGaiaJob(jobId).subscribe({
          next: job => {
            if (seq !== this.seq.adql) {
              return;
            }
            this.job = job;
            if (job.phase === 'COMPLETED') {
              this.loadJobResults(jobId, seq);
              return;
            }
            if (job.phase === 'ERROR' || job.phase === 'ABORTED') {
              this.errors.adql = job.message || 'GAIA.ERROR_QUERY';
              return;
            }
            if (this.pollCount >= 90) {
              this.errors.adql = 'GAIA.ERROR_TIMEOUT';
              return;
            }
            tick();
          },
          error: err => this.fail('adql', seq, err)
        }));
      }, 2000);
    };
    tick();
  }

  private loadJobResults(jobId: string, seq: number): void {
    this.loading.adql = true;
    this.track('results', this.api.getGaiaJobResults(jobId, this.boundedMaxrec(this.adqlMaxrec)).subscribe({
      next: table => {
        if (seq !== this.seq.adql) {
          return;
        }
        this.results.adql = table;
        this.loading.adql = false;
      },
      error: err => this.fail('adql', seq, err)
    }));
  }

  private stopPoll(): void {
    if (this.pollTimer) {
      clearTimeout(this.pollTimer);
      this.pollTimer = null;
    }
  }

  private next(tab: GaiaTab): number {
    const seq = (this.seq[tab] || 0) + 1;
    this.seq[tab] = seq;
    return seq;
  }

  private fail(tab: GaiaTab, seq: number, err: HttpErrorResponse): void {
    if (seq !== this.seq[tab]) {
      return;
    }
    this.loading[tab] = false;
    this.errors[tab] = this.errorText(err);
  }

  private errorText(err: HttpErrorResponse): string {
    const body = this.errorBody(err);
    if (body?.message) {
      return body.message;
    }
    switch (body?.code) {
      case 'rejected': return 'GAIA.ERROR_REJECTED';
      case 'bad_request': return 'GAIA.ERROR_BAD_REQUEST';
      case 'too_large': return 'GAIA.ERROR_TOO_LARGE';
      case 'overloaded': return 'GAIA.ERROR_OVERLOADED';
      case 'timeout': return 'GAIA.ERROR_TIMEOUT';
      case 'unexpected': return 'GAIA.ERROR_UNEXPECTED';
      case 'query': return 'GAIA.ERROR_QUERY';
      default: return 'GAIA.ERROR';
    }
  }

  private errorBody(err: HttpErrorResponse): { code?: string; message?: string } | null {
    const raw = err?.error;
    if (!raw) {
      return null;
    }
    if (typeof raw === 'object') {
      return raw as { code?: string; message?: string };
    }
    if (typeof raw === 'string') {
      try {
        return JSON.parse(raw) as { code?: string; message?: string };
      } catch {
        return null;
      }
    }
    return null;
  }

  private track(key: string, sub: Subscription): void {
    this.subs[key]?.unsubscribe();
    this.subs[key] = sub;
  }

  private schemaOf(release: string): string {
    return this.releases.some(item => item.id === release) ? release : 'gaiadr4';
  }

  private releaseLabel(schema: string): string {
    const found = this.releases.find(item => item.id === schema);
    if (!found || found.id === 'gaiaedr3') {
      return 'Gaia DR3';
    }
    return `Gaia ${found.label}`;
  }

  private boundedMaxrec(value: number): number {
    const n = Number(value);
    if (!Number.isFinite(n) || n < 1) {
      return 50;
    }
    return Math.min(Math.floor(n), 300);
  }

  private toGalactic(raDeg: number, decDeg: number): { l: number; b: number } {
    const rad = Math.PI / 180;
    const ra = raDeg * rad;
    const dec = decDeg * rad;
    const raNgp = 192.85948 * rad;
    const decNgp = 27.12825 * rad;
    const lNcp = 122.93191857 * rad;
    const sinB = Math.sin(dec) * Math.sin(decNgp)
      + Math.cos(dec) * Math.cos(decNgp) * Math.cos(ra - raNgp);
    const b = Math.asin(Math.max(-1, Math.min(1, sinB)));
    const y = Math.sin(dec) * Math.cos(decNgp)
      - Math.cos(dec) * Math.sin(decNgp) * Math.cos(ra - raNgp);
    const x = Math.cos(dec) * Math.sin(ra - raNgp);
    let l = ((lNcp - Math.atan2(x, y)) / rad) % 360;
    if (l < 0) {
      l += 360;
    }
    return { l, b: b / rad };
  }

  private toCartesian(l: number, b: number): { x: number; y: number } {
    const signed = l > 180 ? l - 360 : l;
    return { x: (180 - signed) / 360 * 100, y: (90 - b) / 180 * 100 };
  }

  private toHammer(l: number, b: number): { x: number; y: number } {
    const signed = l > 180 ? l - 360 : l;
    const lam = -signed * Math.PI / 180;
    const phi = b * Math.PI / 180;
    const cosPhi = Math.cos(phi);
    const denom = Math.sqrt(1 + cosPhi * Math.cos(lam / 2));
    const x = 2 * Math.SQRT2 * cosPhi * Math.sin(lam / 2) / denom;
    const y = Math.SQRT2 * Math.sin(phi) / denom;
    const xMax = 2 * Math.SQRT2;
    const yMax = Math.SQRT2;
    return { x: (x + xMax) / (2 * xMax) * 100, y: (yMax - y) / (2 * yMax) * 100 };
  }

  private columnIndex(columns: string[], name: string): number {
    return columns.findIndex(column => column.toLowerCase() === name);
  }

  private cellNumber(row: string[], index: number): number | null {
    if (index < 0 || index >= row.length || row[index] == null || row[index] === '') {
      return null;
    }
    const value = Number(row[index]);
    return Number.isFinite(value) ? value : null;
  }

  private meanRa(values: number[]): number {
    const rad = Math.PI / 180;
    let x = 0;
    let y = 0;
    values.forEach(value => {
      x += Math.cos(value * rad);
      y += Math.sin(value * rad);
    });
    let ra = Math.atan2(y, x) / rad;
    if (ra < 0) {
      ra += 360;
    }
    return ra;
  }

  private wrapDegrees(value: number): number {
    let wrapped = value % 360;
    if (wrapped > 180) {
      wrapped -= 360;
    }
    if (wrapped < -180) {
      wrapped += 360;
    }
    return wrapped;
  }

  private lightYears(parallax: number | null, parallaxError: number | null): number | null {
    if (parallax == null || parallax <= 0.2) {
      return null;
    }
    if (parallaxError != null && parallaxError > 0 && parallaxError / parallax > 0.5) {
      return null;
    }
    const ly = 1000 / parallax * 3.26156;
    return ly > 0 && ly < 20000 ? ly : null;
  }

  private starRadius(mag: number | null, bright: number): number {
    if (mag == null) {
      return bright * 0.45;
    }
    return Math.max(1.5, Math.min(bright, bright - mag * 0.34));
  }

  private starFill(bpRp: number | null): string {
    if (bpRp == null) {
      return '#f7f3ea';
    }
    if (bpRp < 0.2) {
      return '#b9d4ff';
    }
    if (bpRp < 0.8) {
      return '#f4f7ff';
    }
    if (bpRp < 1.5) {
      return '#ffe1a8';
    }
    return '#ffb07a';
  }

  private csvCell(value: string): string {
    if (value == null) {
      return '';
    }
    if (/[",\n\r]/.test(value)) {
      return `"${value.replace(/"/g, '""')}"`;
    }
    return value;
  }
}
