import {
  AfterViewInit,
  Component,
  DestroyRef,
  ElementRef,
  HostListener,
  OnDestroy,
  ViewChild,
  inject
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { QuillEditorComponent, QuillModule } from 'ngx-quill';
import { MondeSkinPickerComponent } from '../shared/monde-skin-picker.component';
import { MondeSkinController } from '../shared/monde-skin.controller';
import { MONDE_SKIN_HOST } from '../shared/monde-skin-host';
import Quill from 'quill';
import ImageResize from '@mgreminger/quill-image-resize-module';
import ImageDragMove from './pdf-converter-quill-image-move';
import ImageRemove from './pdf-converter-quill-image-remove';
import {
  captureEditorHtml,
  loadHtmlIntoEditor,
  persistImageLayout,
  removeSelectedImage,
  selectedImageIndex
} from './pdf-converter-quill-export';
import {
  clampPreviewZoom,
  PdfDocumentPreview,
  PREVIEW_ZOOM_MAX,
  PREVIEW_ZOOM_MIN,
  PreviewZoomAnchor
} from './pdf-converter-preview';

import {
  AssistantPdfExportRequest,
  AssistantService
} from '../services/assistant.service';
import {
  PdfConverterDocument,
  PdfConverterService
} from './pdf-converter.service';
import { MembersService } from '../services/members.service';
import { CalendarEntry, CalendarService } from '../calendar/calendar.service';
import { copyPlainTextToClipboard } from '../shared/clipboard-copy';
import { from, Observable, of } from 'rxjs';
import { catchError, finalize, map, mergeMap, reduce, switchMap, take } from 'rxjs/operators';
import { ActivatedRoute, Router } from '@angular/router';

interface PdfLinkOption {
  id: string;
  label: string;
}

/** Windows accepted by {@code /api/calendar/entries} (max ~370 days each). */
const CALENDAR_ENTRIES_CHUNK_MS = 360 * 24 * 60 * 60 * 1000;
/** How far back/forward to load for activity / appointment link pickers. */
const LINK_PICKER_RANGE_YEARS = 15;

let pdfConverterQuillExtrasRegistered = false;

function registerPdfConverterQuillExtras(): void {
  if (pdfConverterQuillExtrasRegistered) {
    return;
  }
  Quill.register('modules/imageResize', ImageResize);
  Quill.register('modules/imageDragMove', ImageDragMove);
  Quill.register('modules/imageRemove', ImageRemove);
  pdfConverterQuillExtrasRegistered = true;
}

registerPdfConverterQuillExtras();

@Component({
  selector: 'app-pdf-converter',
  standalone: true,
  imports: [MondeSkinPickerComponent, CommonModule, FormsModule, TranslateModule, QuillModule],
  templateUrl: './pdf-converter.component.html',
  styleUrls: ['./pdf-converter.component.css'],
  host: { ...MONDE_SKIN_HOST, class: 'pat-skin-host pat-family-page' }
})
export class PdfConverterComponent implements AfterViewInit, OnDestroy {
  readonly skin = new MondeSkinController();
  private readonly assistant = inject(AssistantService);
  private readonly pdfService = inject(PdfConverterService);
  private readonly membersService = inject(MembersService);
  private readonly calendarService = inject(CalendarService);
  private readonly translate = inject(TranslateService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);

  @ViewChild(QuillEditorComponent) quillEditor?: QuillEditorComponent;
  @ViewChild('quillImageInput') quillImageInput?: ElementRef<HTMLInputElement>;
  @ViewChild('imagePasteZone') imagePasteZone?: ElementRef<HTMLElement>;
  @ViewChild('previewDialog') previewDialog?: ElementRef<HTMLElement>;
  @ViewChild('previewStage') previewStage?: ElementRef<HTMLElement>;
  @ViewChild('previewPages') previewPages?: ElementRef<HTMLElement>;

  /** PDF file name without extension. */
  pdfFileName = '';
  htmlContent = '';
  documents: PdfConverterDocument[] = [];
  currentDocumentId: string | null = null;
  /** Optional link to a personal calendar appointment. */
  calendarAppointmentId: string | null = null;
  /** Optional link to an activity (evenement). */
  evenementId: string | null = null;
  linkPickerAppointments: PdfLinkOption[] = [];
  linkPickerActivities: PdfLinkOption[] = [];
  filteredLinkPickerAppointments: PdfLinkOption[] = [];
  filteredLinkPickerActivities: PdfLinkOption[] = [];
  linkPickerLoading = false;
  linkPickerError = false;
  linkPickerActivityFilter = '';
  linkPickerAppointmentFilter = '';
  loadingDocuments = false;
  saving = false;
  deleting = false;
  exporting = false;
  sharingWhatsApp = false;
  previewOpen = false;
  previewLoading = false;
  previewErrorKey = '';
  previewZoom = 1;
  readonly previewZoomMinPercent = PREVIEW_ZOOM_MIN * 100;
  readonly previewZoomMaxPercent = PREVIEW_ZOOM_MAX * 100;
  errorKey = '';
  saveMessageKey = '';
  shareMessageKey = '';
  hasSelectedImage = false;
  pasteZoneFocused = false;
  pasteZoneDragOver = false;
  private pasteDragDepth = 0;
  /** Include full running footer (name, date, author) in exported PDF; page numbers are always shown. */
  showPdfFooter = true;

  private imageDragMove?: ImageDragMove;
  private imageRemove?: ImageRemove;
  private applyingEditorHtml = false;
  private readonly pdfPreview = new PdfDocumentPreview();
  private previewRenderTimer: ReturnType<typeof setTimeout> | null = null;
  private previewBound = false;
  private previewResizeObserver: ResizeObserver | null = null;
  private lastPreviewStageWidth = 0;
  private previewZoomAnchor: PreviewZoomAnchor | null = null;
  private readonly previewPointers = new Map<number, { x: number; y: number }>();
  private pinchBaseDistance = 0;
  private pinchBaseZoom = 1;
  private destroyed = false;
  private previewSession = 0;

  private readonly onQuillTextChange = (): void => {
    if (this.applyingEditorHtml) {
      return;
    }
    this.syncHtmlFromEditor();
  };

  private readonly onEditorLayoutEnd = (): void => {
    setTimeout(() => this.syncHtmlFromEditor(), 0);
  };

  /** Same toolbar as commentaries; images can be resized (corners) and moved (drag). */
  readonly quillModules: Record<string, unknown> = {
    toolbar: [
      ['bold', 'italic', 'underline', 'strike'],
      ['blockquote', 'code-block'],
      [{ header: [1, 2, 3, 4, 5, 6, false] }],
      [{ list: 'ordered' }, { list: 'bullet' }],
      [{ script: 'sub' }, { script: 'super' }],
      [{ indent: '-1' }, { indent: '+1' }],
      [{ direction: 'rtl' }],
      [{ size: ['small', false, 'large', 'huge'] }],
      [{ color: [] }, { background: [] }],
      [{ font: [] }],
      [{ align: [] }],
      ['clean'],
      ['link', 'image']
    ],
    imageResize: {
      modules: ['Resize', 'DisplaySize'],
      minWidth: 48,
      keyboardSizeDelta: 16
    },
    imageDragMove: {},
    imageRemove: {}
  };

  constructor() {
    this.loadDocuments();
    this.loadLinkPickerOptions();
    this.route.queryParamMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((params) => {
      const docId = (params.get('doc') || '').trim();
      if (docId && docId !== (this.currentDocumentId || '')) {
        this.onDocumentSelected(docId);
      }
    });
  }

  ngAfterViewInit(): void {
    this.skin.start();
    const quill = this.quillEditor?.quillEditor;
    if (!quill) {
      return;
    }
    const toolbar = quill.getModule('toolbar') as
      | { addHandler?: (name: string, handler: (...args: unknown[]) => void) => void }
      | undefined;
    toolbar?.addHandler?.('image', () => this.triggerQuillImagePicker());
    toolbar?.addHandler?.('align', (value) => this.applyQuillAlign(value as string | false));
    this.imageDragMove = quill.getModule('imageDragMove') as ImageDragMove | undefined;
    this.imageRemove = quill.getModule('imageRemove') as ImageRemove | undefined;

    quill.on('text-change', this.onQuillTextChange);
    quill.on('selection-change', this.onQuillSelectionChange);
    quill.root.addEventListener('mouseup', this.onEditorLayoutEnd);
    quill.root.addEventListener('touchend', this.onEditorLayoutEnd);

    if (this.htmlContent?.trim()) {
      setTimeout(() => this.applyHtmlToEditor(this.htmlContent), 0);
    }
  }

  onEditorCreated(_quill: Quill): void {
    setTimeout(() => this.applyHtmlToEditor(this.htmlContent), 0);
  }

  private applyHtmlToEditor(html: string): void {
    this.htmlContent = html ?? '';
    const quill = this.quillEditor?.quillEditor;
    if (!quill) {
      return;
    }
    this.applyingEditorHtml = true;
    try {
      loadHtmlIntoEditor(quill, this.htmlContent);
      this.htmlContent = quill.root.innerHTML;
      this.updateSelectedImageState();
    } finally {
      this.applyingEditorHtml = false;
    }
  }

  private readonly onQuillSelectionChange = (): void => {
    this.updateSelectedImageState();
  };

  private updateSelectedImageState(): void {
    const quill = this.quillEditor?.quillEditor;
    quill?.root.querySelectorAll('img').forEach((node) => {
      node.classList.remove('pdf-converter-img-selected');
    });
    if (!quill) {
      this.hasSelectedImage = false;
      return;
    }
    const index = selectedImageIndex(quill);
    this.hasSelectedImage = index != null;
    if (index == null) {
      return;
    }
    const [leaf] = quill.getLeaf(index);
    const node = leaf?.domNode;
    const img =
      node instanceof HTMLImageElement
        ? node
        : node instanceof HTMLElement
          ? node.querySelector('img')
          : null;
    img?.classList.add('pdf-converter-img-selected');
  }

  removeSelectedImage(): void {
    const quill = this.quillEditor?.quillEditor;
    if (!quill) {
      return;
    }
    if (removeSelectedImage(quill)) {
      this.syncHtmlFromEditor();
      this.updateSelectedImageState();
    }
  }

  /** Keeps ngModel/htmlContent aligned with resize & move operations before save/PDF. */
  private syncHtmlFromEditor(): void {
    const quill = this.quillEditor?.quillEditor;
    if (!quill) {
      return;
    }
    persistImageLayout(quill);
    this.htmlContent = quill.root.innerHTML;
  }

  private htmlForExport(): string {
    const quill = this.quillEditor?.quillEditor;
    if (quill) {
      return captureEditorHtml(quill);
    }
    return this.htmlContent ?? '';
  }

  ngOnDestroy(): void {
    this.skin.stop();
    this.destroyed = true;
    this.closePreview();
    const quill = this.quillEditor?.quillEditor;
    if (quill) {
      quill.off('text-change', this.onQuillTextChange);
      quill.off('selection-change', this.onQuillSelectionChange);
      quill.root.removeEventListener('mouseup', this.onEditorLayoutEnd);
      quill.root.removeEventListener('touchend', this.onEditorLayoutEnd);
    }
    this.imageDragMove?.destroy();
    this.imageRemove?.destroy();
  }

  get isBusy(): boolean {
    return this.exporting || this.sharingWhatsApp || this.previewLoading;
  }

  get previewReady(): boolean {
    return this.previewOpen && this.pdfPreview.ready && !this.previewLoading && !this.previewErrorKey;
  }

  get previewZoomPercent(): number {
    return Math.round(this.previewZoom * 100);
  }

  get canGenerate(): boolean {
    const name = this.pdfFileName.trim();
    return !this.isBusy && name.length > 0 && !this.isHtmlEmpty(this.htmlContent);
  }

  get canSave(): boolean {
    const name = this.pdfFileName.trim();
    return !this.saving && name.length > 0;
  }

  get hasSavedDocument(): boolean {
    return this.currentDocumentId != null;
  }

  triggerQuillImagePicker(): void {
    this.quillImageInput?.nativeElement?.click();
  }

  /** Quill align on block lines; images need formatLine on the embed index. */
  private applyQuillAlign(value: string | false): void {
    const quill = this.quillEditor?.quillEditor;
    if (!quill) {
      return;
    }
    const imgIndex = selectedImageIndex(quill);
    const range = quill.getSelection(true);
    const index = imgIndex ?? range?.index ?? Math.max(0, quill.getLength() - 1);
    const length = imgIndex != null ? 1 : Math.max(1, range?.length ?? 1);
    quill.formatLine(index, length, 'align', value || false, Quill.sources.USER);
    this.syncHtmlFromEditor();
  }

  onQuillImageSelected(ev: Event): void {
    const input = ev.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file || !this.isImageFile(file)) {
      return;
    }
    void this.insertImageFiles([file]);
  }

  onImagePaste(ev: ClipboardEvent): void {
    ev.preventDefault();
    const files = this.imageFilesFromTransfer(ev.clipboardData);
    this.clearImagePasteZone();
    if (files.length === 0) {
      this.errorKey = 'PDF_CONVERTER.ERR_PASTE_IMAGE';
      return;
    }
    void this.insertImageFiles(files);
  }

  onImageDragEnter(ev: DragEvent): void {
    ev.preventDefault();
    ev.stopPropagation();
    this.pasteDragDepth++;
    this.pasteZoneDragOver = true;
  }

  onImageDragOver(ev: DragEvent): void {
    ev.preventDefault();
    ev.stopPropagation();
    if (ev.dataTransfer) {
      ev.dataTransfer.dropEffect = 'copy';
    }
    this.pasteZoneDragOver = true;
  }

  onImageDragLeave(ev: DragEvent): void {
    ev.preventDefault();
    ev.stopPropagation();
    this.pasteDragDepth = Math.max(0, this.pasteDragDepth - 1);
    if (this.pasteDragDepth === 0) {
      this.pasteZoneDragOver = false;
    }
  }

  onImageDrop(ev: DragEvent): void {
    ev.preventDefault();
    ev.stopPropagation();
    this.pasteDragDepth = 0;
    this.pasteZoneDragOver = false;
    const files = this.imageFilesFromTransfer(ev.dataTransfer);
    if (files.length === 0) {
      this.errorKey = 'PDF_CONVERTER.ERR_PASTE_IMAGE';
      return;
    }
    void this.insertImageFiles(files);
  }

  clearImagePasteZone(): void {
    const el = this.imagePasteZone?.nativeElement;
    if (el) {
      el.textContent = '';
    }
  }

  loadDocuments(): void {
    this.loadingDocuments = true;
    this.pdfService
      .list()
      .pipe(
        takeUntilDestroyed(this.destroyRef),
        finalize(() => {
          this.loadingDocuments = false;
        })
      )
      .subscribe({
        next: (docs) => {
          this.documents = docs ?? [];
        },
        error: (err) => console.error('pdf-converter list', err)
      });
  }

  onDocumentSelected(id: string): void {
    if (!id) {
      this.newDocument();
      return;
    }
    this.errorKey = '';
    this.saveMessageKey = '';
    this.pdfService
      .getOne(id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (doc) => {
          this.applyDocument(doc, id);
        },
        error: (err) => {
          console.error('pdf-converter load', err);
          this.errorKey = 'PDF_CONVERTER.ERR_LOAD';
        }
      });
  }

  newDocument(): void {
    this.currentDocumentId = null;
    this.pdfFileName = '';
    this.calendarAppointmentId = null;
    this.evenementId = null;
    this.linkPickerActivityFilter = '';
    this.linkPickerAppointmentFilter = '';
    this.refreshFilteredLinkPickers();
    this.applyHtmlToEditor('');
    this.hasSelectedImage = false;
    this.errorKey = '';
    this.saveMessageKey = '';
    this.shareMessageKey = '';
    this.syncDocQueryParam(null);
  }

  onAppointmentLinkSelect(value: string): void {
    const v = (value || '').trim();
    this.calendarAppointmentId = v.length > 0 ? v : null;
    if (v.length > 0) {
      this.evenementId = null;
      this.linkPickerActivityFilter = '';
      this.refreshFilteredLinkPickers();
    }
  }

  onActivityLinkSelect(value: string): void {
    const v = (value || '').trim();
    this.evenementId = v.length > 0 ? v : null;
    if (v.length > 0) {
      this.calendarAppointmentId = null;
      this.linkPickerAppointmentFilter = '';
      this.refreshFilteredLinkPickers();
    }
  }

  onLinkPickerActivityFilterChange(value: string): void {
    this.linkPickerActivityFilter = value || '';
    this.refreshFilteredLinkPickers();
  }

  onLinkPickerAppointmentFilterChange(value: string): void {
    this.linkPickerAppointmentFilter = value || '';
    this.refreshFilteredLinkPickers();
  }

  /** Visible rows for the link picker listbox (includes the empty « none » option). */
  linkPickerSelectSize(filteredCount: number): number {
    const rows = filteredCount + 1;
    if (rows <= 1) {
      return 2;
    }
    return Math.min(8, rows);
  }

  saveDocument(): void {
    this.errorKey = '';
    this.saveMessageKey = '';
    const fileName = this.pdfFileName.trim();
    if (!fileName) {
      this.errorKey = 'PDF_CONVERTER.ERR_FILENAME_REQUIRED';
      return;
    }
    const html = this.htmlForExport();
    this.htmlContent = html;
    const body: PdfConverterDocument = {
      fileName,
      htmlContent: html,
      calendarAppointmentId: this.calendarAppointmentId,
      evenementId: this.evenementId
    };
    this.saving = true;
    const req$ = this.currentDocumentId
      ? this.pdfService.update(this.currentDocumentId, body)
      : this.pdfService.create(body);
    req$
      .pipe(
        takeUntilDestroyed(this.destroyRef),
        finalize(() => {
          this.saving = false;
        })
      )
      .subscribe({
        next: (saved) => {
          this.applyDocument(saved, this.currentDocumentId ?? undefined);
          this.saveMessageKey = 'PDF_CONVERTER.SAVED';
          this.loadDocuments();
        },
        error: (err) => {
          console.error('pdf-converter save', err);
          const status = err?.status;
          this.errorKey =
            status === 400 || status === 403
              ? 'PDF_CONVERTER.ERR_LINK'
              : 'PDF_CONVERTER.ERR_SAVE';
        }
      });
  }

  deleteDocument(): void {
    if (!this.currentDocumentId || this.deleting) {
      return;
    }
    const id = this.currentDocumentId;
    this.errorKey = '';
    this.saveMessageKey = '';
    this.deleting = true;
    this.pdfService
      .delete(id)
      .pipe(
        takeUntilDestroyed(this.destroyRef),
        finalize(() => {
          this.deleting = false;
        })
      )
      .subscribe({
        next: () => {
          this.documents = this.documents.filter((d) => d.id !== id);
          this.newDocument();
          this.loadDocuments();
          this.saveMessageKey = 'PDF_CONVERTER.DELETED';
        },
        error: (err) => {
          console.error('pdf-converter delete', err);
          this.errorKey = 'PDF_CONVERTER.ERR_DELETE';
        }
      });
  }

  clearAll(): void {
    this.newDocument();
  }

  previewDocument(): void {
    if (this.previewLoading || this.isBusy) {
      return;
    }
    const validated = this.validateForExport();
    if (!validated) {
      return;
    }
    this.errorKey = '';
    this.shareMessageKey = '';
    this.previewErrorKey = '';
    this.previewZoom = 1;
    this.previewZoomAnchor = null;
    this.previewOpen = true;
    this.previewLoading = true;
    const session = ++this.previewSession;
    document.body.classList.add('pdf-converter-preview-open');
    setTimeout(() => {
      const dialog = this.previewDialog?.nativeElement;
      if (!dialog || !this.previewOpen) {
        return;
      }
      if (dialog.parentElement !== document.body) {
        document.body.appendChild(dialog);
      }
      dialog.focus();
    }, 0);
    this.exportPdfBlob$(validated)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (blob) => {
          void this.showPreviewBlob(blob, session);
        },
        error: (err) => {
          console.error('pdf-converter preview', err);
          this.previewLoading = false;
          this.previewErrorKey = 'PDF_CONVERTER.ERR_PREVIEW';
        }
      });
  }

  closePreview(): void {
    this.previewSession++;
    this.previewOpen = false;
    this.previewLoading = false;
    this.previewErrorKey = '';
    this.previewZoomAnchor = null;
    if (this.previewRenderTimer != null) {
      clearTimeout(this.previewRenderTimer);
      this.previewRenderTimer = null;
    }
    this.unbindPreviewSurface();
    void this.pdfPreview.destroy();
    document.body.classList.remove('pdf-converter-preview-open');
  }

  zoomPreviewBy(factor: number): void {
    this.setPreviewZoom(this.previewZoom * factor, null);
  }

  fitPreviewWidth(): void {
    if (!this.previewReady) {
      return;
    }
    if (this.previewRenderTimer != null) {
      clearTimeout(this.previewRenderTimer);
      this.previewRenderTimer = null;
    }
    this.previewZoom = 1;
    this.previewZoomAnchor = null;
    void this.renderPreviewPages();
  }

  onPreviewZoomInput(ev: Event): void {
    const value = Number((ev.target as HTMLInputElement).value);
    if (!Number.isFinite(value)) {
      return;
    }
    this.setPreviewZoom(value / 100, null);
  }

  @HostListener('document:keydown', ['$event'])
  onPreviewKeydown(ev: KeyboardEvent): void {
    if (!this.previewOpen) {
      return;
    }
    if (ev.key === 'Escape') {
      ev.preventDefault();
      this.closePreview();
      return;
    }
    if (!this.previewReady) {
      return;
    }
    if (ev.key === '+' || ev.key === '=') {
      ev.preventDefault();
      this.zoomPreviewBy(1.25);
    } else if (ev.key === '-' || ev.key === '_') {
      ev.preventDefault();
      this.zoomPreviewBy(1 / 1.25);
    } else if (ev.key === '0') {
      ev.preventDefault();
      this.fitPreviewWidth();
    }
  }

  generatePdf(): void {
    const validated = this.validateForExport();
    if (!validated) {
      return;
    }
    const { title } = validated;

    this.exporting = true;
    this.shareMessageKey = '';
    this.exportPdfBlob$(validated)
      .pipe(
        takeUntilDestroyed(this.destroyRef),
        finalize(() => {
          this.exporting = false;
        })
      )
      .subscribe({
        next: (blob) => this.downloadBlob(blob, this.buildDownloadFilename(title)),
        error: (err) => {
          console.error('pdf-converter export', err);
          this.errorKey = 'PDF_CONVERTER.ERR_EXPORT';
        }
      });
  }

  sharePdfOnWhatsApp(): void {
    const validated = this.validateForExport();
    if (!validated) {
      return;
    }
    const { title } = validated;

    this.sharingWhatsApp = true;
    this.shareMessageKey = '';
    this.exportPdfBlob$(validated)
      .pipe(
        takeUntilDestroyed(this.destroyRef),
        finalize(() => {
          this.sharingWhatsApp = false;
        })
      )
      .subscribe({
        next: (blob) => {
          void this.sharePdfBlobOnWhatsApp(blob, title);
        },
        error: (err) => {
          console.error('pdf-converter whatsapp share', err);
          this.errorKey = 'PDF_CONVERTER.ERR_SHARE_WHATSAPP';
        }
      });
  }

  private applyDocument(doc: PdfConverterDocument, fallbackId?: string): void {
    this.currentDocumentId = doc.id ?? fallbackId ?? null;
    this.pdfFileName = doc.fileName ?? '';
    this.calendarAppointmentId = (doc.calendarAppointmentId || '').trim() || null;
    this.evenementId = (doc.evenementId || '').trim() || null;
    this.applyHtmlToEditor(doc.htmlContent ?? '');
    this.ensureStaleLinkOptions();
    this.refreshFilteredLinkPickers();
    this.syncDocQueryParam(this.currentDocumentId);
  }

  private syncDocQueryParam(docId: string | null): void {
    const current = (this.route.snapshot.queryParamMap.get('doc') || '').trim();
    const next = (docId || '').trim();
    if (current === next) {
      return;
    }
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: next ? { doc: next } : {},
      replaceUrl: true
    });
  }

  private refreshFilteredLinkPickers(): void {
    this.filteredLinkPickerActivities = this.filterLinkOptions(
      this.linkPickerActivities,
      this.linkPickerActivityFilter,
      this.evenementId
    );
    this.filteredLinkPickerAppointments = this.filterLinkOptions(
      this.linkPickerAppointments,
      this.linkPickerAppointmentFilter,
      this.calendarAppointmentId
    );
  }

  private filterLinkOptions(
    options: PdfLinkOption[],
    filter: string,
    selectedId: string | null | undefined
  ): PdfLinkOption[] {
    const q = (filter || '').trim().toLocaleLowerCase();
    const selected = (selectedId || '').trim();
    if (!q) {
      return options;
    }
    const matched = options.filter((o) => (o.label || '').toLocaleLowerCase().includes(q));
    if (selected && !matched.some((o) => o.id === selected)) {
      const keep = options.find((o) => o.id === selected);
      if (keep) {
        return [keep, ...matched];
      }
    }
    return matched;
  }

  private loadLinkPickerOptions(): void {
    this.linkPickerLoading = true;
    this.linkPickerError = false;
    this.linkPickerActivityFilter = '';
    this.linkPickerAppointmentFilter = '';
    const rangeFrom = new Date();
    rangeFrom.setFullYear(rangeFrom.getFullYear() - LINK_PICKER_RANGE_YEARS);
    const rangeTo = new Date();
    rangeTo.setFullYear(rangeTo.getFullYear() + LINK_PICKER_RANGE_YEARS);
    const chunks = this.buildCalendarEntryChunks(rangeFrom, rangeTo);
    if (chunks.length === 0) {
      this.linkPickerLoading = false;
      this.linkPickerAppointments = [];
      this.linkPickerActivities = [];
      this.ensureStaleLinkOptions();
      this.refreshFilteredLinkPickers();
      return;
    }
    from(chunks)
      .pipe(
        mergeMap(
          (ch) =>
            this.calendarService.getEntries(ch.start, ch.end).pipe(
              map((rows) => ({ ok: true as const, rows: rows || [] })),
              catchError(() => of({ ok: false as const, rows: [] as CalendarEntry[] }))
            ),
          4
        ),
        reduce(
          (acc, part) => {
            if (part.ok) {
              acc.okCount++;
            }
            acc.partCount++;
            for (const e of part.rows) {
              acc.merged.set(`${e.kind}:${e.id}`, e);
            }
            return acc;
          },
          {
            merged: new Map<string, CalendarEntry>(),
            okCount: 0,
            partCount: 0
          }
        ),
        takeUntilDestroyed(this.destroyRef),
        finalize(() => {
          this.linkPickerLoading = false;
        })
      )
      .subscribe({
        next: ({ merged, okCount, partCount }) => {
          const list = Array.from(merged.values());
          this.linkPickerAppointments = list
            .filter((e) => e.kind === 'APPOINTMENT')
            .sort((a, b) => new Date(b.start).getTime() - new Date(a.start).getTime())
            .map((e) => ({ id: e.id, label: this.formatCalendarEntryLabel(e) }));
          this.linkPickerActivities = list
            .filter((e) => e.kind === 'ACTIVITY')
            .sort((a, b) => new Date(b.start).getTime() - new Date(a.start).getTime())
            .map((e) => ({ id: e.id, label: this.formatCalendarEntryLabel(e) }));
          this.linkPickerError = partCount > 0 && okCount === 0;
          this.ensureStaleLinkOptions();
          this.refreshFilteredLinkPickers();
        },
        error: () => {
          this.linkPickerAppointments = [];
          this.linkPickerActivities = [];
          this.linkPickerError = true;
          this.ensureStaleLinkOptions();
          this.refreshFilteredLinkPickers();
        }
      });
  }

  private buildCalendarEntryChunks(rangeFrom: Date, rangeTo: Date): { start: Date; end: Date }[] {
    const out: { start: Date; end: Date }[] = [];
    const t0 = rangeFrom.getTime();
    const t1 = rangeTo.getTime();
    if (!(t1 > t0)) {
      return out;
    }
    let cur = t0;
    while (cur < t1) {
      const end = Math.min(cur + CALENDAR_ENTRIES_CHUNK_MS, t1);
      out.push({ start: new Date(cur), end: new Date(end) });
      cur = end;
    }
    return out;
  }

  private formatCalendarEntryLabel(e: CalendarEntry): string {
    const title = (e.title || '').trim() || '—';
    const start = new Date(e.start);
    if (Number.isNaN(start.getTime())) {
      return title;
    }
    const rawLang = (this.translate.currentLang || 'fr').trim().replace(/_/g, '-');
    const primary = rawLang.split('-')[0] || 'fr';
    try {
      const d = start.toLocaleString(rawLang, { dateStyle: 'medium', timeStyle: 'short' });
      return `${title} · ${d}`;
    } catch {
      try {
        const d = start.toLocaleString(primary, { dateStyle: 'medium', timeStyle: 'short' });
        return `${title} · ${d}`;
      } catch {
        return `${title} · ${start.toISOString()}`;
      }
    }
  }

  private ensureStaleLinkOptions(): void {
    const apId = (this.calendarAppointmentId || '').trim();
    if (apId && !this.linkPickerAppointments.some((o) => o.id === apId)) {
      this.linkPickerAppointments = [
        {
          id: apId,
          label: this.translate.instant('PDF_CONVERTER.LINK_STALE_APPOINTMENT', { id: apId })
        },
        ...this.linkPickerAppointments
      ];
    }
    const evId = (this.evenementId || '').trim();
    if (evId && !this.linkPickerActivities.some((o) => o.id === evId)) {
      this.linkPickerActivities = [
        {
          id: evId,
          label: this.translate.instant('PDF_CONVERTER.LINK_STALE_ACTIVITY', { id: evId })
        },
        ...this.linkPickerActivities
      ];
    }
  }

  private validateForExport(): { title: string; html: string } | null {
    this.errorKey = '';
    const title = this.pdfFileName.trim();
    if (!title) {
      this.errorKey = 'PDF_CONVERTER.ERR_FILENAME_REQUIRED';
      return null;
    }
    const html = this.htmlForExport();
    this.htmlContent = html;
    if (this.isHtmlEmpty(html)) {
      this.errorKey = 'PDF_CONVERTER.ERR_CONTENT_REQUIRED';
      return null;
    }
    return { title, html };
  }

  private exportPdfBlob$(validated: {
    title: string;
    html: string;
  }): Observable<Blob> {
    const { title, html } = validated;
    return this.membersService.getUserId({ skipGeolocation: true }).pipe(
      take(1),
      switchMap((member) => {
        const payload: AssistantPdfExportRequest = {
          title,
          exportedAt: new Date().toLocaleString(),
          authorUserName: member.userName?.trim() || undefined,
          authorFirstName: member.firstName?.trim() || undefined,
          authorLastName: member.lastName?.trim() || undefined,
          showFooter: this.showPdfFooter,
          turns: [
            {
              role: 'user',
              content: html,
              contentHtml: true
            }
          ]
        };
        return this.assistant.exportThreadPdf(payload);
      })
    );
  }

  private async sharePdfBlobOnWhatsApp(blob: Blob, title: string): Promise<void> {
    const filename = this.buildDownloadFilename(title);
    const file = new File([blob], filename, { type: 'application/pdf' });
    const pageTitle = this.translate.instant('PDF_CONVERTER.TITLE');
    const message = `*${pageTitle}*\n\n${filename}`;

    const nav = navigator as Navigator & {
      share?: (data: ShareData) => Promise<void>;
      canShare?: (data: ShareData) => boolean;
    };

    const aborted = (e: unknown): boolean =>
      e != null &&
      typeof e === 'object' &&
      'name' in e &&
      String((e as { name?: string }).name) === 'AbortError';

    if (typeof nav.share === 'function') {
      const fileShare: ShareData = { title: pageTitle, text: message, files: [file] };
      if (!nav.canShare || nav.canShare(fileShare)) {
        if (message.trim()) {
          copyPlainTextToClipboard(message);
        }
        try {
          await nav.share(fileShare);
          this.shareMessageKey = 'PDF_CONVERTER.SHARE_WHATSAPP_CAPTION_HINT';
          return;
        } catch (err: unknown) {
          if (aborted(err)) {
            return;
          }
        }
      }
      try {
        await nav.share({ title: pageTitle, text: message });
        return;
      } catch (err: unknown) {
        if (aborted(err)) {
          return;
        }
      }
    }

    this.downloadBlob(blob, filename);
    const attachHint = this.translate.instant('PDF_CONVERTER.SHARE_WHATSAPP_ATTACH_HINT');
    window.open(
      `https://wa.me/?text=${encodeURIComponent(`${message}\n\n${attachHint}`)}`,
      '_blank',
      'noopener,noreferrer'
    );
    this.shareMessageKey = 'PDF_CONVERTER.SHARE_WHATSAPP_FALLBACK_HINT';
  }

  formatDocumentLabel(doc: PdfConverterDocument): string {
    const name = (doc.fileName || '').trim() || 'document';
    const owner = (doc.ownerDisplayName || '').trim();
    const titled = owner ? `${name} — ${owner}` : name;
    if (!doc.updatedAt) {
      return titled;
    }
    try {
      const d = new Date(doc.updatedAt);
      return `${titled} (${d.toLocaleDateString()} ${d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })})`;
    } catch {
      return titled;
    }
  }

  private async insertImageFiles(files: File[]): Promise<void> {
    const images = files.filter((file) => this.isImageFile(file));
    if (images.length === 0) {
      this.errorKey = 'PDF_CONVERTER.ERR_PASTE_IMAGE';
      return;
    }
    this.errorKey = '';
    for (const file of images) {
      try {
        const dataUrl = await this.compressImageFile(file);
        this.insertImageAtCursor(dataUrl);
      } catch (err) {
        console.error('pdf-converter image insert', err);
        this.errorKey = 'PDF_CONVERTER.ERR_PASTE_IMAGE';
      }
    }
  }

  private imageFilesFromTransfer(data: DataTransfer | null): File[] {
    if (!data) {
      return [];
    }
    const files: File[] = [];
    const items = data.items;
    if (items?.length) {
      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        if (item.kind === 'file') {
          const file = item.getAsFile();
          if (file && this.isImageFile(file)) {
            files.push(file);
          }
        }
      }
    }
    if (files.length === 0 && data.files?.length) {
      for (let i = 0; i < data.files.length; i++) {
        const file = data.files[i];
        if (this.isImageFile(file)) {
          files.push(file);
        }
      }
    }
    return files;
  }

  private isImageFile(file: File): boolean {
    if (file.type.startsWith('image/')) {
      return true;
    }
    return /\.(png|jpe?g|gif|webp|bmp|svg|avif)$/i.test(file.name);
  }

  private insertImageAtCursor(dataUrl: string): void {
    const quill = this.quillEditor?.quillEditor;
    if (!quill || !dataUrl.startsWith('data:image/')) {
      return;
    }
    const range = quill.getSelection(true);
    const index = range?.index ?? quill.getLength();
    quill.insertEmbed(index, 'image', dataUrl, 'user');
    persistImageLayout(quill);
    quill.setSelection(index + 1, 0, 'silent');
    this.htmlContent = quill.root.innerHTML;
  }

  private compressImageFile(file: File, maxSide = 1200, quality = 0.82): Promise<string> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const src = typeof reader.result === 'string' ? reader.result : '';
        if (!src.startsWith('data:image/')) {
          reject(new Error('invalid image'));
          return;
        }
        const img = new Image();
        img.onload = () => {
          let { width, height } = img;
          const scale = Math.min(1, maxSide / Math.max(width, height));
          width = Math.max(1, Math.round(width * scale));
          height = Math.max(1, Math.round(height * scale));
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            resolve(src);
            return;
          }
          ctx.drawImage(img, 0, 0, width, height);
          const mime = file.type === 'image/png' ? 'image/png' : 'image/jpeg';
          resolve(canvas.toDataURL(mime, quality));
        };
        img.onerror = () => reject(new Error('image load failed'));
        img.src = src;
      };
      reader.onerror = () => reject(reader.error ?? new Error('read failed'));
      reader.readAsDataURL(file);
    });
  }

  private isHtmlEmpty(value?: string | null): boolean {
    if (!value) {
      return true;
    }
    const stripped = value
      .replace(/<p>\s*<br\s*\/?>\s*<\/p>/gi, '')
      .replace(/<img\b[^>]*>/gi, 'x')
      .replace(/<[^>]+>/g, '')
      .replace(/&nbsp;/g, '')
      .trim();
    return stripped.length === 0;
  }

  private buildDownloadFilename(title: string): string {
    let base = title
      .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
      .replace(/\s+/g, ' ')
      .trim();
    if (!base) {
      base = 'document';
    }
    if (base.length > 180) {
      base = base.slice(0, 180);
    }
    return base.toLowerCase().endsWith('.pdf') ? base : `${base}.pdf`;
  }

  private downloadBlob(blob: Blob, filename: string): void {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  private async showPreviewBlob(blob: Blob, session: number): Promise<void> {
    try {
      if (session !== this.previewSession || this.destroyed) {
        return;
      }
      const loaded = await this.pdfPreview.load(
        blob,
        () => session === this.previewSession && !this.destroyed && this.previewOpen
      );
      if (!loaded || session !== this.previewSession || this.destroyed || !this.previewOpen) {
        return;
      }
      this.bindPreviewSurface();
      await this.renderPreviewPages();
    } catch (err) {
      if (session !== this.previewSession || this.destroyed) {
        return;
      }
      console.error('pdf-converter preview render', err);
      this.previewErrorKey = 'PDF_CONVERTER.ERR_PREVIEW';
    } finally {
      if (session === this.previewSession) {
        this.previewLoading = false;
      }
    }
  }

  private async renderPreviewPages(): Promise<void> {
    const host = this.previewPages?.nativeElement;
    const stage = this.previewStage?.nativeElement;
    if (!host || !stage || !this.pdfPreview.ready) {
      return;
    }
    const anchor = this.previewZoomAnchor;
    this.previewZoomAnchor = null;
    this.lastPreviewStageWidth = stage.clientWidth;
    await this.pdfPreview.render(host, stage, this.previewZoom, anchor);
  }

  private setPreviewZoom(next: number, client: { x: number; y: number } | null): void {
    if (!this.previewReady) {
      return;
    }
    const clamped = clampPreviewZoom(next);
    if (Math.abs(clamped - this.previewZoom) < 0.001) {
      return;
    }
    this.previewZoomAnchor = this.capturePreviewAnchor(client);
    this.previewZoom = clamped;
    this.schedulePreviewRender();
  }

  private schedulePreviewRender(): void {
    if (this.previewRenderTimer != null) {
      clearTimeout(this.previewRenderTimer);
    }
    this.previewRenderTimer = setTimeout(() => {
      this.previewRenderTimer = null;
      void this.renderPreviewPages();
    }, 80);
  }

  private capturePreviewAnchor(client: { x: number; y: number } | null): PreviewZoomAnchor | null {
    const host = this.previewPages?.nativeElement;
    const stage = this.previewStage?.nativeElement;
    if (!host || !stage) {
      return null;
    }
    const rect = host.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) {
      return null;
    }
    const point = client ?? {
      x: rect.left + rect.width / 2,
      y: Math.min(rect.bottom - 8, rect.top + stage.clientHeight / 2)
    };
    return {
      fx: (point.x - rect.left) / rect.width,
      fy: (point.y - rect.top) / rect.height,
      clientX: point.x,
      clientY: point.y
    };
  }

  private bindPreviewSurface(): void {
    const stage = this.previewStage?.nativeElement;
    if (!stage || this.previewBound) {
      return;
    }
    this.previewBound = true;
    this.lastPreviewStageWidth = stage.clientWidth;
    stage.addEventListener('wheel', this.onPreviewWheel, { passive: false });
    stage.addEventListener('pointerdown', this.onPreviewPointerDown);
    stage.addEventListener('pointermove', this.onPreviewPointerMove, { passive: false });
    stage.addEventListener('pointerup', this.onPreviewPointerEnd);
    stage.addEventListener('pointercancel', this.onPreviewPointerEnd);
    this.previewResizeObserver = new ResizeObserver(() => {
      const width = stage.clientWidth;
      if (Math.abs(width - this.lastPreviewStageWidth) < 8 || !this.previewReady) {
        return;
      }
      this.lastPreviewStageWidth = width;
      this.previewZoomAnchor = null;
      this.schedulePreviewRender();
    });
    this.previewResizeObserver.observe(stage);
  }

  private unbindPreviewSurface(): void {
    const stage = this.previewStage?.nativeElement;
    if (stage && this.previewBound) {
      stage.removeEventListener('wheel', this.onPreviewWheel);
      stage.removeEventListener('pointerdown', this.onPreviewPointerDown);
      stage.removeEventListener('pointermove', this.onPreviewPointerMove);
      stage.removeEventListener('pointerup', this.onPreviewPointerEnd);
      stage.removeEventListener('pointercancel', this.onPreviewPointerEnd);
    }
    this.previewResizeObserver?.disconnect();
    this.previewResizeObserver = null;
    this.previewBound = false;
    this.previewPointers.clear();
    this.pinchBaseDistance = 0;
  }

  private readonly onPreviewWheel = (ev: WheelEvent): void => {
    if (!this.previewReady || (!ev.ctrlKey && !ev.metaKey)) {
      return;
    }
    ev.preventDefault();
    const factor = ev.deltaY < 0 ? 1.1 : 1 / 1.1;
    this.setPreviewZoom(this.previewZoom * factor, { x: ev.clientX, y: ev.clientY });
  };

  private readonly onPreviewPointerDown = (ev: PointerEvent): void => {
    if (ev.pointerType === 'mouse') {
      return;
    }
    this.previewPointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    if (this.previewPointers.size === 2) {
      this.pinchBaseDistance = this.previewPointerDistance();
      this.pinchBaseZoom = this.previewZoom;
    }
  };

  private readonly onPreviewPointerMove = (ev: PointerEvent): void => {
    if (!this.previewPointers.has(ev.pointerId)) {
      return;
    }
    this.previewPointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    if (this.previewPointers.size < 2 || this.pinchBaseDistance <= 0) {
      return;
    }
    ev.preventDefault();
    const distance = this.previewPointerDistance();
    const mid = this.previewPointerMidpoint();
    this.setPreviewZoom(this.pinchBaseZoom * (distance / this.pinchBaseDistance), mid);
  };

  private readonly onPreviewPointerEnd = (ev: PointerEvent): void => {
    this.previewPointers.delete(ev.pointerId);
    if (this.previewPointers.size < 2) {
      this.pinchBaseDistance = 0;
    }
  };

  private previewPointerDistance(): number {
    const points = [...this.previewPointers.values()];
    if (points.length < 2) {
      return 0;
    }
    return Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y);
  }

  private previewPointerMidpoint(): { x: number; y: number } | null {
    const points = [...this.previewPointers.values()];
    if (points.length < 2) {
      return null;
    }
    return {
      x: (points[0].x + points[1].x) / 2,
      y: (points[0].y + points[1].y) / 2
    };
  }
}
