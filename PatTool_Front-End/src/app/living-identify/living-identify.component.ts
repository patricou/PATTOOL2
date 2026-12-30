import { Component, HostListener, OnDestroy, OnInit, ViewChild } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { Subscription } from 'rxjs';

import {
  ApiService,
  LivingDetail,
  LivingIdentifyResponse,
  LivingSuggestion
} from '../services/api.service';
import { PositionCoordinates, PositionService } from '../services/position.service';
import { SlideshowImageSource, SlideshowModalComponent } from '../shared/slideshow-modal/slideshow-modal.component';
import { MondeSkinPickerComponent } from '../shared/monde-skin-picker.component';
import { MondeSkinController } from '../shared/monde-skin.controller';
import { MONDE_SKIN_HOST } from '../shared/monde-skin-host';

interface LivingOptions {
  useGps: boolean;
  useDate: boolean;
  includeWikipedia: boolean;
  includeNearby: boolean;
  group: string;
  limit: number;
  radiusKm: number;
  lang: string;
}

const OPTIONS_KEY = 'pattool.living.options';
const TOKEN_KEY = 'pattool.living.inat-token';

@Component({
  selector: 'app-living-identify',
  standalone: true,
  imports: [MondeSkinPickerComponent, CommonModule, FormsModule, TranslateModule, SlideshowModalComponent],
  templateUrl: './living-identify.component.html',
  styleUrls: ['./living-identify.component.css'],
  host: { ...MONDE_SKIN_HOST, class: 'pat-skin-host pat-family-monde' }
})
export class LivingIdentifyComponent implements OnInit, OnDestroy {
  readonly skin = new MondeSkinController();


  @ViewChild('slideshowModalComponent') private slideshowModalComponent?: SlideshowModalComponent;

  readonly groups = [
    'all', 'Plantae', 'Animalia', 'Fungi', 'Aves', 'Mammalia', 'Reptilia',
    'Amphibia', 'Actinopterygii', 'Insecta', 'Arachnida', 'Mollusca', 'Chromista', 'Protozoa'
  ];
  readonly limits = [3, 5, 8];
  readonly radii = [5, 25, 50, 100];
  readonly langs = [
    { code: 'fr', label: 'Français' },
    { code: 'en', label: 'English' },
    { code: 'de', label: 'Deutsch' },
    { code: 'es', label: 'Español' },
    { code: 'it', label: 'Italiano' },
    { code: 'ru', label: 'Русский' },
    { code: 'ja', label: '日本語' },
    { code: 'zh', label: '中文' },
    { code: 'ar', label: 'العربية' },
    { code: 'he', label: 'עברית' },
    { code: 'el', label: 'Ελληνικά' },
    { code: 'hi', label: 'हिन्दी' }
  ];

  useGps = true;
  useDate = true;
  includeWikipedia = true;
  includeNearby = true;
  group = 'all';
  limit = 5;
  radiusKm = 25;
  lang = 'fr';
  inatToken = '';

  file: File | null = null;
  previewUrl = '';
  dragging = false;
  coords: PositionCoordinates | null = null;
  gpsState: 'idle' | 'wait' | 'ok' | 'fail' = 'idle';

  loading = false;
  loadingTaxon = false;
  errorKey = '';
  result: LivingIdentifyResponse | null = null;
  selectedId: number | null = null;

  private identifySub?: Subscription;
  private gpsSub?: Subscription;

  constructor(
    private api: ApiService,
    private position: PositionService,
    private translate: TranslateService
  ) {}

  ngOnInit(): void {
    this.skin.start();
    this.lang = this.normalizeLang(this.translate.currentLang || 'fr');
    this.restore();
    if (this.useGps) {
      this.refreshGps();
    }
  }

  ngOnDestroy(): void {
    this.skin.stop();
    this.identifySub?.unsubscribe();
    this.gpsSub?.unsubscribe();
    this.revokePreview();
  }

  onGpsToggle(): void {
    this.persist();
    if (this.useGps) {
      this.refreshGps();
    } else {
      this.coords = null;
      this.gpsState = 'idle';
      if (this.includeNearby) {
        this.includeNearby = false;
        this.persist();
      }
    }
  }

  onOptionChange(): void {
    this.persist();
  }

  onTokenChange(): void {
    try {
      localStorage.setItem(TOKEN_KEY, this.inatToken.trim());
    } catch {
      /* private mode */
    }
  }

  onFile(event: Event): void {
    const input = event.target as HTMLInputElement;
    const file = input.files && input.files[0];
    if (file) {
      this.setFile(file);
    }
    input.value = '';
  }

  /** Ctrl+V: an image copied from a page, a file or a screenshot. */
  @HostListener('document:paste', ['$event'])
  onPaste(event: ClipboardEvent): void {
    const file = this.fileFromData(event.clipboardData);
    if (!file) {
      return;
    }
    event.preventDefault();
    this.setFile(file);
  }

  @HostListener('document:dragover', ['$event'])
  onWindowDragOver(event: DragEvent): void {
    if (!this.dragLooksLikeFile(event)) {
      return;
    }
    event.preventDefault();
    if (event.dataTransfer) {
      event.dataTransfer.dropEffect = 'copy';
    }
    this.dragging = true;
  }

  @HostListener('document:dragleave', ['$event'])
  onWindowDragLeave(event: DragEvent): void {
    if (event.relatedTarget == null) {
      this.dragging = false;
    }
  }

  @HostListener('document:drop', ['$event'])
  onWindowDrop(event: DragEvent): void {
    if (!this.dragging && !this.dragLooksLikeFile(event)) {
      return;
    }
    event.preventDefault();
    this.dragging = false;
    const file = this.fileFromData(event.dataTransfer);
    if (file) {
      this.setFile(file);
      return;
    }
    const url = this.imageUrlFromData(event.dataTransfer);
    if (url) {
      void this.setFileFromUrl(url);
    }
  }

  /** Button for a clipboard image when the browser allows reading it. */
  async pasteClipboard(): Promise<void> {
    try {
      if (!navigator.clipboard?.read) {
        this.errorKey = 'LIVING.ERR_CLIPBOARD';
        return;
      }
      const items = await navigator.clipboard.read();
      for (const item of items) {
        const type = item.types.find((value) => value.startsWith('image/'));
        if (!type) {
          continue;
        }
        const blob = await item.getType(type);
        const extension = type.split('/')[1]?.replace('jpeg', 'jpg') || 'png';
        this.setFile(new File([blob], 'clipboard.' + extension, { type }));
        return;
      }
    } catch {
      /* permission denied or empty clipboard: the hint below covers Ctrl+V */
    }
    this.errorKey = 'LIVING.ERR_CLIPBOARD';
  }

  /** Photo envoyée, suggestions, fiche, vignette Wikipédia et observations proches, sans doublon. */
  pagePhotos(): SlideshowImageSource[] {
    const seen = new Set<string>();
    const photos: SlideshowImageSource[] = [];
    const add = (url?: string, name?: string) => {
      const value = (url || '').trim();
      if (!value || seen.has(value)) {
        return;
      }
      seen.add(value);
      photos.push({ blobUrl: value, fileName: this.slideName(name) });
    };

    if (this.previewUrl) {
      add(this.previewUrl, this.file?.name || 'photo.jpg');
    }
    const detail = this.result?.detail;
    for (const item of this.result?.suggestions || []) {
      add(item.photoUrl, item.commonName || item.scientificName);
    }
    if (detail) {
      add(detail.photoUrl, detail.commonName || detail.scientificName);
      for (const photo of detail.photos || []) {
        add(photo.url, detail.commonName || detail.scientificName);
      }
    }
    if (this.includeWikipedia && this.result?.wikipedia) {
      add(this.result.wikipedia.thumbnail, this.result.wikipedia.title);
    }
    if (this.includeNearby && this.useGps) {
      for (const obs of this.result?.nearby || []) {
        add(obs.photoUrl, obs.scientificName || detail?.scientificName);
      }
    }
    return photos;
  }

  openPageSlideshow(): void {
    const sources = this.pagePhotos();
    if (!sources.length) {
      return;
    }
    if (!this.slideshowModalComponent) {
      setTimeout(() => this.openPageSlideshow(), 0);
      return;
    }
    const detail = this.result?.detail;
    const title = detail?.commonName || detail?.scientificName || this.translate.instant('LIVING.TITLE');
    this.slideshowModalComponent.open(sources, title, false, 0, undefined, 0);
  }

  clearPhoto(): void {
    this.file = null;
    this.revokePreview();
    this.result = null;
    this.selectedId = null;
    this.errorKey = '';
  }

  identify(): void {
    if (!this.file || this.loading) {
      this.errorKey = this.file ? '' : 'LIVING.ERR_NO_IMAGE';
      return;
    }
    if (!this.file.type.startsWith('image/')) {
      this.errorKey = 'LIVING.ERR_BAD_TYPE';
      return;
    }
    if (this.file.size > 20_000_000) {
      this.errorKey = 'LIVING.ERR_TOO_BIG';
      return;
    }
    this.errorKey = '';
    this.loading = true;
    this.result = null;
    const form = new FormData();
    form.append('image', this.file, this.file.name || 'photo.jpg');
    form.append('useGps', this.useGps && this.coords ? 'true' : 'false');
    if (this.useGps && this.coords) {
      form.append('lat', String(this.coords.latitude));
      form.append('lng', String(this.coords.longitude));
    }
    form.append('useDate', this.useDate ? 'true' : 'false');
    if (this.useDate) {
      form.append('observedOn', this.today());
    }
    form.append('lang', this.apiLang());
    form.append('group', this.group);
    form.append('limit', String(this.limit));
    form.append('wikipedia', this.includeWikipedia ? 'true' : 'false');
    form.append('nearby', this.includeNearby && this.useGps ? 'true' : 'false');
    form.append('radiusKm', String(this.radiusKm));
    const token = this.inatToken.trim();
    if (token) {
      form.append('inatToken', token);
    }
    this.identifySub?.unsubscribe();
    this.identifySub = this.api.identifyLiving(form).subscribe({
      next: (response) => this.applyResponse(response),
      error: () => {
        this.loading = false;
        this.errorKey = 'LIVING.ERR_PROVIDER';
      }
    });
  }

  selectSuggestion(suggestion: LivingSuggestion): void {
    if (!suggestion?.taxonId || suggestion.taxonId === this.selectedId) {
      return;
    }
    this.selectedId = suggestion.taxonId;
    if (this.result?.detail?.id === suggestion.taxonId) {
      return;
    }
    this.loadingTaxon = true;
    this.errorKey = '';
    this.api.getLivingTaxon(suggestion.taxonId, {
      lang: this.apiLang(),
      useGps: this.useGps && !!this.coords,
      lat: this.coords?.latitude,
      lng: this.coords?.longitude,
      wikipedia: this.includeWikipedia,
      nearby: this.includeNearby && this.useGps,
      radiusKm: this.radiusKm
    }).subscribe({
      next: (response) => {
        this.loadingTaxon = false;
        if (response?.error) {
          this.errorKey = this.errorKeyFor(response.error);
          return;
        }
        if (this.result) {
          this.result = {
            ...this.result,
            detail: response.detail,
            wikipedia: response.wikipedia,
            nearby: response.nearby
          };
        }
      },
      error: () => {
        this.loadingTaxon = false;
        this.errorKey = 'LIVING.ERR_PROVIDER';
      }
    });
  }

  refreshGps(): void {
    this.gpsState = 'wait';
    this.gpsSub?.unsubscribe();
    this.gpsSub = this.position.getGpsPosition().subscribe((coords) => {
      this.coords = coords;
      this.gpsState = coords ? 'ok' : 'fail';
    });
  }

  rankLabel(rank?: string): string {
    if (!rank) {
      return '';
    }
    const key = 'LIVING.RANK_' + rank.toLowerCase();
    const label = this.translate.instant(key);
    return label === key ? rank : label;
  }

  iucnLabel(status?: string): string {
    if (!status) {
      return '';
    }
    const key = 'LIVING.IUCN_' + status.toUpperCase();
    const label = this.translate.instant(key);
    return label === key ? status : label;
  }

  groupKey(group: string): string {
    return group === 'all' ? 'LIVING.GROUP_ALL' : 'LIVING.GROUP_' + group;
  }

  groupLabel(group?: string): string {
    if (!group) {
      return '';
    }
    const key = this.groupKey(group);
    const label = this.translate.instant(key);
    return label === key ? group : label;
  }

  coordLabel(): string {
    if (!this.coords) {
      return '';
    }
    return this.coords.latitude.toFixed(5) + ', ' + this.coords.longitude.toFixed(5);
  }

  private applyResponse(response: LivingIdentifyResponse): void {
    this.loading = false;
    if (!response || response.error) {
      this.errorKey = this.errorKeyFor(response?.error);
      this.result = null;
      return;
    }
    this.result = response;
    this.selectedId = response.detail?.id ?? response.suggestions?.[0]?.taxonId ?? null;
  }

  private errorKeyFor(code?: string): string {
    switch (code) {
      case 'no_image': return 'LIVING.ERR_NO_IMAGE';
      case 'bad_type': return 'LIVING.ERR_BAD_TYPE';
      case 'too_big': return 'LIVING.ERR_TOO_BIG';
      case 'no_match': return 'LIVING.ERR_NO_MATCH';
      case 'bad_token': return 'LIVING.ERR_BAD_TOKEN';
      case 'provider': return 'LIVING.ERR_PROVIDER';
      default: return 'LIVING.ERR_GENERIC';
    }
  }

  private setFile(file: File): void {
    const type = file.type || this.typeFromName(file.name);
    if (!type.startsWith('image/')) {
      this.errorKey = 'LIVING.ERR_BAD_TYPE';
      return;
    }
    if (!file.type) {
      file = new File([file], file.name || 'photo.jpg', { type });
    }
    this.errorKey = '';
    this.result = null;
    this.selectedId = null;
    this.file = file;
    this.revokePreview();
    this.previewUrl = URL.createObjectURL(file);
  }

  private fileFromData(data: DataTransfer | null): File | null {
    if (!data) {
      return null;
    }
    const fromList = this.firstImage(data.files);
    if (fromList) {
      return fromList;
    }
    if (!data.items) {
      return null;
    }
    for (const item of Array.from(data.items)) {
      if (item.kind === 'file' && (item.type.startsWith('image/') || !item.type)) {
        const file = item.getAsFile();
        if (file) {
          return file;
        }
      }
    }
    return null;
  }

  private firstImage(files: FileList | null | undefined): File | null {
    if (!files) {
      return null;
    }
    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      const type = file.type || this.typeFromName(file.name);
      if (type.startsWith('image/')) {
        return file.type ? file : new File([file], file.name || 'photo.jpg', { type });
      }
    }
    return null;
  }

  private dragLooksLikeFile(event: DragEvent): boolean {
    const types = event.dataTransfer?.types;
    if (!types) {
      return false;
    }
    return Array.from(types).some((type) =>
      type === 'Files'
      || type === 'application/x-moz-file'
      || type.startsWith('image/')
      || type === 'text/uri-list');
  }

  private imageUrlFromData(data: DataTransfer | null): string {
    if (!data) {
      return '';
    }
    const raw = (data.getData('text/uri-list') || data.getData('text/plain') || '').trim().split('\n')[0].trim();
    if (!/^https?:\/\//i.test(raw)) {
      return '';
    }
    return raw;
  }

  private async setFileFromUrl(url: string): Promise<void> {
    try {
      const response = await fetch(url);
      if (!response.ok) {
        this.errorKey = 'LIVING.ERR_CLIPBOARD';
        return;
      }
      const blob = await response.blob();
      const type = blob.type.startsWith('image/') ? blob.type : this.typeFromName(url);
      if (!type.startsWith('image/')) {
        this.errorKey = 'LIVING.ERR_BAD_TYPE';
        return;
      }
      const name = url.split('/').pop()?.split('?')[0] || 'photo.jpg';
      this.setFile(new File([blob], name, { type }));
    } catch {
      this.errorKey = 'LIVING.ERR_CLIPBOARD';
    }
  }

  private typeFromName(name: string): string {
    const lower = (name || '').toLowerCase();
    if (lower.endsWith('.png')) return 'image/png';
    if (lower.endsWith('.gif')) return 'image/gif';
    if (lower.endsWith('.webp')) return 'image/webp';
    if (lower.endsWith('.bmp')) return 'image/bmp';
    if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
    return '';
  }

  private revokePreview(): void {
    if (this.previewUrl) {
      URL.revokeObjectURL(this.previewUrl);
      this.previewUrl = '';
    }
  }

  private slideName(label?: string): string {
    const safe = (label || 'photo').replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'photo';
    return /\.(jpe?g|png|gif|webp)$/i.test(safe) ? safe : safe + '.jpg';
  }

  private today(): string {
    const date = new Date();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return date.getFullYear() + '-' + month + '-' + day;
  }

  private apiLang(): string {
    const code = (this.lang || 'fr').toLowerCase();
    if (code === 'ja') {
      return 'jp';
    }
    if (code === 'zh') {
      return 'cn';
    }
    if (code === 'hi') {
      return 'in';
    }
    return code;
  }

  private normalizeLang(code: string): string {
    const value = (code || 'fr').toLowerCase();
    if (value.startsWith('jp') || value === 'ja') {
      return 'ja';
    }
    if (value.startsWith('cn') || value === 'zh') {
      return 'zh';
    }
    if (value.startsWith('in') || value === 'hi') {
      return 'hi';
    }
    const short = value.slice(0, 2);
    return this.langs.some((lang) => lang.code === short) ? short : 'fr';
  }

  private restore(): void {
    try {
      const raw = localStorage.getItem(OPTIONS_KEY);
      if (raw) {
        const saved = JSON.parse(raw) as Partial<LivingOptions>;
        if (typeof saved.useGps === 'boolean') {
          this.useGps = saved.useGps;
        }
        if (typeof saved.useDate === 'boolean') {
          this.useDate = saved.useDate;
        }
        if (typeof saved.includeWikipedia === 'boolean') {
          this.includeWikipedia = saved.includeWikipedia;
        }
        if (typeof saved.includeNearby === 'boolean') {
          this.includeNearby = saved.includeNearby;
        }
        if (saved.group && this.groups.includes(saved.group)) {
          this.group = saved.group;
        }
        if (saved.limit && this.limits.includes(saved.limit)) {
          this.limit = saved.limit;
        }
        if (saved.radiusKm && this.radii.includes(saved.radiusKm)) {
          this.radiusKm = saved.radiusKm;
        }
        if (saved.lang && this.langs.some((lang) => lang.code === saved.lang)) {
          this.lang = saved.lang;
        }
      }
      this.inatToken = localStorage.getItem(TOKEN_KEY) || '';
    } catch {
      /* ignore broken storage */
    }
  }

  private persist(): void {
    const options: LivingOptions = {
      useGps: this.useGps,
      useDate: this.useDate,
      includeWikipedia: this.includeWikipedia,
      includeNearby: this.includeNearby,
      group: this.group,
      limit: this.limit,
      radiusKm: this.radiusKm,
      lang: this.lang
    };
    try {
      localStorage.setItem(OPTIONS_KEY, JSON.stringify(options));
    } catch {
      /* private mode */
    }
  }

  trackSuggestion(_index: number, suggestion: LivingSuggestion): number {
    return suggestion.taxonId;
  }

  photoAttribution(detail: LivingDetail | null | undefined): string {
    return detail?.photoAttribution || '';
  }
}
