import { AfterViewInit, ChangeDetectorRef, Component, ElementRef, EventEmitter, HostListener, Input, NgZone, OnDestroy, Output, ViewChild } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';
import { UploadedFile } from '../../model/uploadedfile';
import { FileService } from '../../services/file.service';
import { MembersService } from '../../services/members.service';
import { normalizeWheelDeltaPixels, wheelScaleFactor } from '../wheel-zoom.util';
import {
  PHOTO_EDIT_GROUPS,
  PHOTO_EFFECTS,
  PhotoEdit,
  PhotoEditKey,
  PhotoEffect,
  applyPhotoLook,
  autoPhotoEdit,
  context2d,
  editedPhotoFileName,
  exportPhotoEdit,
  isNeutralEdit,
  neutralPhotoEdit,
  photoEditOutputType
} from './photo-edit.util';
import {
  CropHandle,
  MAX_STRAIGHTEN,
  PixelSize,
  cropToRatio,
  drawGeometry,
  flipGeometry,
  fullCrop,
  geometrySize,
  neutralGeometry,
  orientedSize,
  resizeCrop,
  rotateGeometry
} from './photo-geometry.util';
import { PHOTO_TEXT_COLORS, PHOTO_TEXT_FONTS, PhotoText, PhotoTextStyle, drawPhotoTexts } from './photo-text.util';

export type PhotoEditorTab = 'adjust' | 'crop' | 'effects' | 'text';

/** Vrai quand la frappe s’adresse à un champ : les raccourcis à une lettre doivent alors se taire. */
export function isTypingTarget(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest('textarea, select, input[type="text"]') !== null;
}

export interface PhotoEditorSavedEvent {
  eventId: string;
  /** Fichiers renvoyés par le serveur, déjà rattachés à l’activité. */
  files: UploadedFile[];
  blob: Blob;
  fileName: string;
}

@Component({
  selector: 'app-photo-editor',
  templateUrl: './photo-editor.component.html',
  styleUrls: ['./photo-editor.component.css'],
  standalone: true,
  imports: [CommonModule, FormsModule, TranslateModule]
})
export class PhotoEditorComponent implements AfterViewInit, OnDestroy {
  /** Assez fin pour juger le résultat, assez petit pour suivre le curseur en direct. */
  private static readonly PREVIEW_MAX_SIDE = 1400;
  /** Aperçu plus fin, calculé après une courte pause quand on a zoomé. */
  private static readonly FINE_MAX_SIDE = 2800;
  private static readonly FINE_FROM_ZOOM = 1.2;
  private static readonly FINE_DELAY_MS = 250;
  private static readonly MAX_ZOOM = 8;
  /** Marge autour de la photo à recadrer, pour que les poignées des bords restent entières (voir « is-cropping »). */
  private static readonly CROP_MARGIN = 18;
  private static readonly THUMB_MAX_SIDE = 180;
  private static readonly THUMB_DELAY_MS = 200;

  @Input({ required: true }) source!: Blob;
  @Input() fileName = '';
  @Input() eventId = '';
  /** Faux hors activité, ou si l’utilisateur n’en est pas propriétaire. */
  @Input() canSaveToDb = false;

  @Output() closed = new EventEmitter<void>();
  @Output() saved = new EventEmitter<PhotoEditorSavedEvent>();

  @ViewChild('preview') previewRef!: ElementRef<HTMLCanvasElement>;
  @ViewChild('textLayer') textLayerRef!: ElementRef<HTMLCanvasElement>;
  @ViewChild('root') rootRef!: ElementRef<HTMLElement>;
  @ViewChild('textInput') textInputRef?: ElementRef<HTMLTextAreaElement>;

  public readonly tabs: readonly { id: PhotoEditorTab; icon: string; labelKey: string }[] = [
    { id: 'adjust', icon: 'fa-sliders', labelKey: 'EVENTELEM.PHOTO_EDIT.TAB_ADJUST' },
    { id: 'crop', icon: 'fa-crop', labelKey: 'EVENTELEM.PHOTO_EDIT.TAB_CROP' },
    { id: 'effects', icon: 'fa-magic', labelKey: 'EVENTELEM.PHOTO_EDIT.GROUP_EFFECTS' },
    { id: 'text', icon: 'fa-font', labelKey: 'EVENTELEM.PHOTO_EDIT.TAB_TEXT' }
  ];
  public tab: PhotoEditorTab = 'adjust';

  public readonly adjustGroups = PHOTO_EDIT_GROUPS.slice(0, 3);
  public readonly effectGroups = PHOTO_EDIT_GROUPS.slice(3);
  public settings = neutralPhotoEdit();
  public geometry = neutralGeometry();

  public readonly maxStraighten = MAX_STRAIGHTEN;
  public readonly cropHandles: readonly CropHandle[] = ['n', 's', 'e', 'w', 'nw', 'ne', 'sw', 'se'];
  /** Rapport du grand côté au petit ; 0 = celui de la photo, null = libre. */
  public readonly cropRatios: readonly { label: string; value: number | null }[] = [
    { label: 'EVENTELEM.PHOTO_EDIT.CROP_FREE', value: null },
    { label: 'EVENTELEM.PHOTO_EDIT.CROP_ORIGINAL', value: 0 },
    { label: '1:1', value: 1 },
    { label: '4:3', value: 4 / 3 },
    { label: '3:2', value: 3 / 2 },
    { label: '16:9', value: 16 / 9 }
  ];
  public cropRatio: number | null = null;
  public cropPortrait = false;

  public readonly effects = PHOTO_EFFECTS;
  public effect: PhotoEffect | null = null;
  public effectAmount = 100;
  /** Vignettes de la photo, une par effet, plus « none » pour la photo sans effet. */
  public effectThumbs: Record<string, string> = {};

  public readonly textFonts = PHOTO_TEXT_FONTS;
  public readonly textColors = PHOTO_TEXT_COLORS;
  public readonly textStyles: readonly { id: PhotoTextStyle; labelKey: string }[] = [
    { id: 'shadow', labelKey: 'EVENTELEM.PHOTO_EDIT.STYLE_SHADOW' },
    { id: 'outline', labelKey: 'EVENTELEM.PHOTO_EDIT.STYLE_OUTLINE' },
    { id: 'box', labelKey: 'EVENTELEM.PHOTO_EDIT.STYLE_BOX' },
    { id: 'plain', labelKey: 'EVENTELEM.PHOTO_EDIT.STYLE_PLAIN' }
  ];
  public texts: PhotoText[] = [];
  public selectedText: PhotoText | null = null;
  /** Encombrement de chaque texte, en fractions de la photo. */
  public textBoxes = new Map<number, PixelSize>();

  /** Rectangle occupé par la photo dans sa zone, zoom compris, en pixels d’écran. */
  public frame = { left: 0, top: 0, width: 0, height: 0 };
  public compress = true;
  public comparing = false;
  public ready = false;
  public busy: 'save' | 'download' | null = null;
  public error = '';
  public isFullscreen = false;
  /** Faux sur iPhone, qui ne sait mettre en plein écran que des vidéos. */
  public readonly canFullscreen = !!document.fullscreenEnabled;

  /** 1 = photo entière. Le zoom ne concerne que l’affichage, jamais le fichier enregistré. */
  public zoom = 1;
  public panX = 0;
  public panY = 0;

  private readonly pointers = new Map<number, { x: number; y: number }>();
  private finePixels: ImageData | null = null;
  private fineTimer: ReturnType<typeof setTimeout> | null = null;
  private image: HTMLImageElement | null = null;
  private imageUrl = '';
  /** Pixels d’origine à la taille de l’aperçu, orientation comprise. */
  private basePixels: ImageData | null = null;
  private renderRaf: number | null = null;
  private thumbTimer: ReturnType<typeof setTimeout> | null = null;
  private boxObserver: ResizeObserver | null = null;
  private nextTextId = 1;
  private drag: { pointerId: number; x: number; y: number; apply: (dx: number, dy: number) => void } | null = null;
  private destroyed = false;

  constructor(
    private cdr: ChangeDetectorRef,
    private zone: NgZone,
    private translate: TranslateService,
    private fileService: FileService,
    private members: MembersService
  ) {}

  ngAfterViewInit(): void {
    // La place disponible change avec la fenêtre, le plein écran ou les boutons qui passent à la ligne.
    this.boxObserver = new ResizeObserver(() => this.zone.run(() => this.clampPan()));
    this.boxObserver.observe(this.previewRef.nativeElement.parentElement!);
    void this.loadSource();
  }

  ngOnDestroy(): void {
    this.destroyed = true;
    if (this.renderRaf !== null) {
      cancelAnimationFrame(this.renderRaf);
    }
    this.cancelFineRender();
    if (this.thumbTimer !== null) {
      clearTimeout(this.thumbTimer);
    }
    this.boxObserver?.disconnect();
    if (this.imageUrl) {
      URL.revokeObjectURL(this.imageUrl);
    }
    this.image = null;
    this.basePixels = null;
    this.finePixels = null;
  }

  public onWheel(event: WheelEvent): void {
    event.preventDefault();
    this.zoomBy(wheelScaleFactor(normalizeWheelDeltaPixels(event), 60, 1.22), event.clientX, event.clientY);
  }

  /** Zoome vers un point de l’écran, ou vers le centre de la vue sans point. */
  public zoomBy(factor: number, clientX?: number, clientY?: number): void {
    const box = this.previewRef.nativeElement.parentElement?.getBoundingClientRect();
    if (!this.ready || this.tab === 'crop' || !box || !Number.isFinite(factor)) {
      return;
    }
    const next = Math.min(PhotoEditorComponent.MAX_ZOOM, Math.max(1, this.zoom * factor));
    const x = clientX === undefined ? 0 : clientX - box.left - box.width / 2;
    const y = clientY === undefined ? 0 : clientY - box.top - box.height / 2;
    this.panX = x - ((x - this.panX) * next) / this.zoom;
    this.panY = y - ((y - this.panY) * next) / this.zoom;
    this.zoom = next;
    this.clampPan();
    this.scheduleFineRender();
  }

  public resetZoom(): void {
    this.zoom = 1;
    this.panX = 0;
    this.panY = 0;
    this.cancelFineRender();
    this.updateFrame();
  }

  /** Double-clic sur la photo : agrandit à cet endroit, ou revient à la photo entière. */
  public toggleZoom(event: MouseEvent): void {
    if (this.zoom > 1) {
      this.resetZoom();
    } else {
      this.zoomBy(2.5, event.clientX, event.clientY);
    }
  }

  public onPointerDown(event: PointerEvent): void {
    if (!this.ready || event.button !== 0) {
      return;
    }
    this.previewRef.nativeElement.setPointerCapture(event.pointerId);
    this.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
  }

  /** Un doigt (ou la souris) déplace la photo agrandie ; deux doigts zooment et déplacent. */
  public onPointerMove(event: PointerEvent): void {
    if (!this.pointers.has(event.pointerId)) {
      return;
    }
    const before = this.gesture();
    this.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const after = this.gesture();
    this.panX += after.x - before.x;
    this.panY += after.y - before.y;
    if (before.span > 0 && after.span > 0) {
      this.zoomBy(after.span / before.span, after.x, after.y);
    } else {
      this.clampPan();
    }
  }

  public onPointerEnd(event: PointerEvent): void {
    this.pointers.delete(event.pointerId);
  }

  @HostListener('document:keydown', ['$event'])
  public onZoomKey(event: KeyboardEvent): void {
    if (event.ctrlKey || event.metaKey || event.altKey || isTypingTarget(event.target)) {
      return;
    }
    if (event.key === '+' || event.key === '=') {
      this.zoomBy(1.25);
    } else if (event.key === '-') {
      this.zoomBy(1 / 1.25);
    } else if (event.key.toLowerCase() === 'r') {
      this.resetZoom();
    }
  }

  /** La photo agrandie ne doit pas sortir de sa zone. */
  private clampPan(): void {
    const canvas = this.previewRef?.nativeElement;
    const box = canvas?.parentElement;
    if (!canvas || !box) {
      return;
    }
    const fit = Math.min(box.clientWidth / canvas.width, box.clientHeight / canvas.height) * this.zoom;
    const limitX = Math.max(0, (canvas.width * fit - box.clientWidth) / 2);
    const limitY = Math.max(0, (canvas.height * fit - box.clientHeight) / 2);
    this.panX = Math.min(limitX, Math.max(-limitX, this.panX));
    this.panY = Math.min(limitY, Math.max(-limitY, this.panY));
    this.updateFrame();
  }

  private updateFrame(): void {
    const canvas = this.previewRef.nativeElement;
    const box = canvas.parentElement!;
    const margin = this.tab === 'crop' ? PhotoEditorComponent.CROP_MARGIN * 2 : 0;
    const fit = Math.min((box.clientWidth - margin) / canvas.width, (box.clientHeight - margin) / canvas.height) * this.zoom;
    const width = canvas.width * fit;
    const height = canvas.height * fit;
    this.frame = {
      left: (box.clientWidth - width) / 2 + this.panX,
      top: (box.clientHeight - height) / 2 + this.panY,
      width,
      height
    };
  }

  private gesture(): { x: number; y: number; span: number } {
    const [a, b] = [...this.pointers.values()];
    return b
      ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, span: Math.hypot(a.x - b.x, a.y - b.y) }
      : { x: a.x, y: a.y, span: 0 };
  }

  public get dirty(): boolean {
    return !isNeutralEdit(this.edit);
  }

  private get edit(): PhotoEdit {
    return {
      settings: this.settings,
      geometry: this.geometry,
      effect: this.effect,
      effectAmount: this.effectAmount,
      texts: this.texts
    };
  }

  public selectTab(tab: PhotoEditorTab): void {
    if (this.tab === tab) {
      return;
    }
    // Le recadrage se règle sur la photo entière ; les autres onglets montrent le résultat.
    const framingChanges = this.tab === 'crop' || tab === 'crop';
    this.tab = tab;
    if (framingChanges) {
      this.invalidateBase();
    } else {
      this.scheduleThumbs();
    }
  }

  // --- Recadrer et redresser ---

  public get outputSize(): PixelSize {
    return this.image ? geometrySize(this.image.naturalWidth, this.image.naturalHeight, this.geometry) : { width: 0, height: 0 };
  }

  public onStraighten(): void {
    this.error = '';
    this.invalidateBase();
  }

  public resetStraighten(): void {
    this.geometry.angle = 0;
    this.invalidateBase();
  }

  public setCropRatio(value: number | null): void {
    this.cropRatio = value;
    this.fitCropToRatio();
  }

  /** Passe le cadre de paysage à portrait, et inversement. */
  public swapCropRatio(): void {
    this.cropPortrait = !this.cropPortrait;
    this.fitCropToRatio();
  }

  public resetCrop(): void {
    this.geometry = { ...this.geometry, angle: 0, crop: fullCrop() };
    this.cropRatio = null;
    this.cropPortrait = this.photoIsPortrait();
    this.invalidateBase();
  }

  public startCropDrag(event: PointerEvent, handle: CropHandle): void {
    const start = this.geometry.crop;
    const ratio = this.relativeCropRatio();
    this.startDrag(event, (dx, dy) => {
      this.geometry = { ...this.geometry, crop: resizeCrop(start, handle, dx, dy, ratio) };
    });
  }

  private fitCropToRatio(): void {
    const ratio = this.relativeCropRatio();
    if (ratio !== null) {
      this.geometry = { ...this.geometry, crop: cropToRatio(this.geometry.crop, ratio) };
    }
  }

  /** Rapport choisi, converti en fractions du cadre ; null = libre. */
  private relativeCropRatio(): number | null {
    if (this.cropRatio === null || !this.image) {
      return null;
    }
    const { width, height } = orientedSize(this.image.naturalWidth, this.image.naturalHeight, this.geometry);
    const long = this.cropRatio || Math.max(width, height) / Math.min(width, height);
    return ((this.cropPortrait ? 1 / long : long) * height) / width;
  }

  private photoIsPortrait(): boolean {
    const size = this.image && orientedSize(this.image.naturalWidth, this.image.naturalHeight, this.geometry);
    return !!size && size.height > size.width;
  }

  // --- Effets ---

  public selectEffect(effect: PhotoEffect | null): void {
    this.effect = effect;
    this.effectAmount = 100;
    this.error = '';
    this.scheduleRender();
  }

  /** Vignettes recalculées après une courte pause, seulement quand elles sont visibles. */
  private scheduleThumbs(): void {
    if (this.thumbTimer !== null) {
      clearTimeout(this.thumbTimer);
      this.thumbTimer = null;
    }
    if (this.tab === 'effects') {
      this.thumbTimer = setTimeout(() => {
        this.thumbTimer = null;
        this.buildThumbs();
      }, this.effectThumbs['none'] ? PhotoEditorComponent.THUMB_DELAY_MS : 0);
    }
  }

  private buildThumbs(): void {
    if (!this.image) {
      return;
    }
    const base = this.readPixels(this.image, PhotoEditorComponent.THUMB_MAX_SIDE);
    const canvas = document.createElement('canvas');
    canvas.width = base.width;
    canvas.height = base.height;
    const ctx = context2d(canvas);
    const thumb = (effect: PhotoEffect | null): string => {
      const pixels = new ImageData(new Uint8ClampedArray(base.data), base.width, base.height);
      applyPhotoLook(pixels.data, base.width, base.height, { settings: this.settings, effect, effectAmount: 100 });
      ctx.putImageData(pixels, 0, 0);
      return canvas.toDataURL('image/jpeg', 0.8);
    };
    const thumbs: Record<string, string> = { none: thumb(null) };
    for (const effect of PHOTO_EFFECTS) {
      thumbs[effect.id] = thumb(effect);
    }
    this.effectThumbs = thumbs;
    this.cdr.markForCheck();
  }

  // --- Texte ---

  public addText(): void {
    const last = this.texts.at(-1);
    const added: PhotoText = {
      size: 9,
      color: '#ffffff',
      font: PHOTO_TEXT_FONTS[0].css,
      bold: true,
      italic: false,
      style: 'shadow',
      ...last,
      id: this.nextTextId++,
      text: this.translate.instant('EVENTELEM.PHOTO_EDIT.TEXT_DEFAULT'),
      angle: 0,
      x: 0.5,
      y: last ? (last.y + 0.15 > 0.95 ? 0.15 : last.y + 0.15) : 0.5
    };
    this.texts = [...this.texts, added];
    this.selectText(added);
    this.renderTexts();
    // Le champ n’existe qu’après l’affichage : on y entre avec le texte d’exemple prêt à être remplacé.
    setTimeout(() => this.textInputRef?.nativeElement.select());
  }

  public selectText(item: PhotoText): void {
    this.selectedText = item;
    this.error = '';
  }

  public removeText(item: PhotoText): void {
    this.texts = this.texts.filter((other) => other !== item);
    this.selectedText = this.texts.at(-1) ?? null;
    this.renderTexts();
  }

  public onTextChange(): void {
    this.error = '';
    this.renderTexts();
  }

  public startTextDrag(event: PointerEvent, item: PhotoText): void {
    this.selectText(item);
    const { x, y } = item;
    this.startDrag(event, (dx, dy) => this.placeText(item, x + dx, y + dy));
  }

  /** Flèches : déplacement fin. Suppr : retire le texte. */
  public onTextKey(event: KeyboardEvent, item: PhotoText): void {
    const step = event.shiftKey ? 0.05 : 0.005;
    const moves: Record<string, [number, number]> = {
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowUp: [0, -step],
      ArrowDown: [0, step]
    };
    const move = moves[event.key];
    if (move) {
      event.preventDefault();
      this.placeText(item, item.x + move[0], item.y + move[1]);
    } else if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault();
      this.removeText(item);
    }
  }

  private placeText(item: PhotoText, x: number, y: number): void {
    item.x = Math.min(1, Math.max(0, x));
    item.y = Math.min(1, Math.max(0, y));
    this.renderTexts();
  }

  private renderTexts(): void {
    const layer = this.textLayerRef?.nativeElement;
    const canvas = this.previewRef?.nativeElement;
    const ctx = layer?.getContext('2d');
    if (!layer || !canvas || !ctx) {
      return;
    }
    // Redimensionner efface aussi le calque.
    layer.width = canvas.width;
    layer.height = canvas.height;
    if (this.comparing || this.tab === 'crop') {
      return;
    }
    this.textBoxes = new Map(
      [...drawPhotoTexts(ctx, layer.width, layer.height, this.texts)].map(([id, size]) => [
        id,
        { width: size.width / layer.width, height: size.height / layer.height }
      ])
    );
  }

  // --- Glisser sur la photo (cadre, textes) ---

  private startDrag(event: PointerEvent, apply: (dx: number, dy: number) => void): void {
    if (event.button !== 0 || this.busy || this.drag) {
      return;
    }
    event.stopPropagation();
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    this.drag = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, apply };
  }

  public onDragMove(event: PointerEvent): void {
    if (this.drag?.pointerId === event.pointerId) {
      this.drag.apply((event.clientX - this.drag.x) / this.frame.width, (event.clientY - this.drag.y) / this.frame.height);
    }
  }

  public onDragEnd(event: PointerEvent): void {
    if (this.drag?.pointerId === event.pointerId) {
      this.drag = null;
    }
  }

  public valueOf(key: PhotoEditKey): number {
    return this.settings[key];
  }

  public onSlider(key: PhotoEditKey, value: number): void {
    this.settings[key] = value;
    this.onSliderInput();
  }

  public onSliderInput(): void {
    this.error = '';
    this.scheduleRender();
  }

  public resetControl(key: PhotoEditKey): void {
    if (this.busy) {
      return;
    }
    this.settings[key] = 0;
    this.scheduleRender();
  }

  public resetAll(): void {
    this.settings = neutralPhotoEdit();
    this.geometry = neutralGeometry();
    this.cropRatio = null;
    this.cropPortrait = this.photoIsPortrait();
    this.effect = null;
    this.effectAmount = 100;
    this.texts = [];
    this.selectedText = null;
    this.error = '';
    this.invalidateBase();
  }

  /** « J’ai de la chance » : remplace les réglages par ceux trouvés pour cette photo ; cadrage, effet et textes restent. */
  public feelLucky(): void {
    const base = this.base();
    if (!base || this.busy) {
      return;
    }
    this.settings = autoPhotoEdit(base.data);
    this.error = '';
    this.scheduleRender();
  }

  public toggleFullscreen(): void {
    if (this.isFullscreen) {
      void document.exitFullscreen().catch(() => {});
    } else if (this.canFullscreen) {
      void this.rootRef.nativeElement.requestFullscreen().catch(() => {});
    }
  }

  @HostListener('document:fullscreenchange')
  public onFullscreenChange(): void {
    this.isFullscreen = document.fullscreenElement === this.rootRef?.nativeElement;
  }

  /** Échap sort d’abord du champ de saisie, puis du plein écran, puis ferme le panneau. */
  public onEscape(): void {
    if (isTypingTarget(document.activeElement)) {
      (document.activeElement as HTMLElement).blur();
    } else if (this.isFullscreen) {
      this.toggleFullscreen();
    } else {
      this.requestClose();
    }
  }

  public rotate(clockwise: boolean): void {
    this.geometry = rotateGeometry(this.geometry, clockwise);
    this.cropPortrait = !this.cropPortrait;
    this.invalidateBase();
  }

  public flip(axis: 'flipX' | 'flipY'): void {
    this.geometry = flipGeometry(this.geometry, axis);
    this.invalidateBase();
  }

  public compare(active: boolean): void {
    if (this.comparing !== active) {
      this.comparing = active;
      this.scheduleRender();
    }
  }

  /** Ferme sans rien enregistrer, après confirmation s’il y a des réglages en cours. */
  public requestClose(): void {
    if (this.busy) {
      return;
    }
    if (this.dirty && !confirm(this.translate.instant('EVENTELEM.PHOTO_EDIT.DISCARD_CONFIRM'))) {
      return;
    }
    this.closed.emit();
  }

  public async download(): Promise<void> {
    await this.run('download', async () => {
      const { blob, fileName } = await this.exportEdited();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = fileName;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    });
  }

  public async saveToDb(): Promise<void> {
    const user = this.members.getUser();
    if (!this.canSaveToDb || !this.eventId || !this.dirty || !user?.id) {
      return;
    }
    await this.run('save', async () => {
      const { blob, fileName } = await this.exportEdited();
      const formData = new FormData();
      formData.append('file', new File([blob], fileName, { type: blob.type }), fileName);
      formData.append('allowOriginal', (!this.compress).toString());
      const url = `${environment.API_URL4FILE}/${user.id}/${this.eventId}`;
      let files: unknown;
      try {
        files = await firstValueFrom(this.fileService.postFileToUrl(formData, user, url));
      } catch (err) {
        console.error('Error saving edited photo:', err);
      }
      if (!Array.isArray(files) || files.length === 0) {
        this.error = this.translate.instant('PHOTO_TIMELINE.UPLOAD_ERROR');
        return;
      }
      this.saved.emit({ eventId: this.eventId, files: files as UploadedFile[], blob, fileName });
    });
  }

  private async run(kind: 'save' | 'download', action: () => Promise<void>): Promise<void> {
    if (this.busy || !this.image) {
      return;
    }
    this.busy = kind;
    this.error = '';
    this.cdr.markForCheck();
    try {
      await action();
    } catch (err) {
      console.error('Photo edit failed:', err);
      this.error = this.translate.instant('EVENTELEM.PHOTO_EDIT.EXPORT_ERROR');
    } finally {
      this.busy = null;
      if (!this.destroyed) {
        this.cdr.markForCheck();
      }
    }
  }

  private async exportEdited(): Promise<{ blob: Blob; fileName: string }> {
    const type = photoEditOutputType(this.source.type);
    const blob = await exportPhotoEdit(this.image!, this.source, this.edit, type);
    return { blob, fileName: editedPhotoFileName(this.fileName, type) };
  }

  private async loadSource(): Promise<void> {
    this.imageUrl = URL.createObjectURL(this.source);
    const image = new Image();
    try {
      await new Promise<void>((resolve, reject) => {
        image.onload = () => resolve();
        image.onerror = () => reject(new Error('image unreadable'));
        image.src = this.imageUrl;
      });
      if (this.destroyed) {
        return;
      }
      this.image = image;
      this.cropPortrait = this.photoIsPortrait();
      this.invalidateBase();
      this.ready = true;
    } catch {
      this.error = this.translate.instant('EVENTELEM.PHOTO_EDIT.LOAD_ERROR');
    }
    if (!this.destroyed) {
      this.cdr.markForCheck();
    }
  }

  /** Le cadrage a changé : les pixels d’origine seront relus au prochain affichage. */
  private invalidateBase(): void {
    this.basePixels = null;
    this.finePixels = null;
    this.resetZoom();
    this.scheduleRender();
  }

  private base(): ImageData | null {
    if (!this.basePixels && this.image) {
      this.basePixels = this.readPixels(this.image, PhotoEditorComponent.PREVIEW_MAX_SIDE);
    }
    return this.basePixels;
  }

  private readPixels(image: HTMLImageElement, maxSide: number): ImageData {
    const geometry = this.tab === 'crop' ? { ...this.geometry, crop: fullCrop() } : this.geometry;
    const size = geometrySize(image.naturalWidth, image.naturalHeight, geometry);
    const scale = Math.min(1, maxSide / Math.max(size.width, size.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(size.width * scale));
    canvas.height = Math.max(1, Math.round(size.height * scale));
    const ctx = context2d(canvas);
    if (photoEditOutputType(this.source.type) === 'image/jpeg') {
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }
    drawGeometry(ctx, image, canvas.width, canvas.height, geometry);
    return ctx.getImageData(0, 0, canvas.width, canvas.height);
  }

  private cancelFineRender(): void {
    if (this.fineTimer !== null) {
      clearTimeout(this.fineTimer);
      this.fineTimer = null;
    }
  }

  private scheduleFineRender(): void {
    this.cancelFineRender();
    const image = this.image;
    if (
      !image ||
      this.zoom < PhotoEditorComponent.FINE_FROM_ZOOM ||
      Math.max(this.outputSize.width, this.outputSize.height) <= PhotoEditorComponent.PREVIEW_MAX_SIDE
    ) {
      return;
    }
    this.fineTimer = setTimeout(() => {
      this.fineTimer = null;
      this.finePixels ??= this.readPixels(image, PhotoEditorComponent.FINE_MAX_SIDE);
      this.render(this.finePixels);
    }, PhotoEditorComponent.FINE_DELAY_MS);
  }

  /** Un seul calcul par image affichée, même si le curseur envoie plusieurs valeurs entre-temps. */
  private scheduleRender(): void {
    this.scheduleThumbs();
    if (this.renderRaf !== null) {
      return;
    }
    this.renderRaf = requestAnimationFrame(() => {
      this.renderRaf = null;
      this.render(this.base());
      this.scheduleFineRender();
    });
  }

  private render(base: ImageData | null): void {
    const canvas = this.previewRef?.nativeElement;
    if (!base || !canvas) {
      return;
    }
    if (canvas.width !== base.width || canvas.height !== base.height) {
      canvas.width = base.width;
      canvas.height = base.height;
      this.clampPan();
    }
    const pixels = new ImageData(new Uint8ClampedArray(base.data), base.width, base.height);
    if (!this.comparing) {
      applyPhotoLook(pixels.data, base.width, base.height, this.edit);
    }
    context2d(canvas).putImageData(pixels, 0, 0);
    this.renderTexts();
  }
}
