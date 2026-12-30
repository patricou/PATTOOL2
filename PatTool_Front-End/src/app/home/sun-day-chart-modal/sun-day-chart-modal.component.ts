import { CommonModule } from '@angular/common';
import { AfterViewChecked, ChangeDetectorRef, Component, ElementRef, EventEmitter, HostListener, Input, OnChanges, OnDestroy, Output, SimpleChanges, ViewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { BaseChartDirective } from 'ng2-charts';
import { Chart, ChartConfiguration, ChartOptions, Plugin, registerables } from 'chart.js';
import zoomPlugin from 'chartjs-plugin-zoom';
import { Subscription, forkJoin, of } from 'rxjs';
import { catchError, take } from 'rxjs/operators';
import { withMeteoChartZoom } from '../../meteo-france/meteo-france-chart.util';
import { Body, Observer, SearchRiseSet } from 'astronomy-engine';
import { ApiService, SunDayPoint, SunDaySeries } from '../../services/api.service';
import { TraceViewerModalComponent } from '../../shared/trace-viewer-modal/trace-viewer-modal.component';

Chart.register(...registerables);
Chart.register(zoomPlugin);

interface SunDayTipRow {
	label: string;
	value: string;
	color: string;
	max: boolean;
	datasetIndex: number;
}

interface SunDayPlaceOverride {
	lat: number;
	lon: number;
	alt: number | null;
	address: string;
}

interface SunDayAddressHit {
	lat: number;
	lon: number;
	displayName: string;
}

interface SunDayReloadSelection {
	date: string;
	dataset: number | null;
	locked: boolean;
	pinned: boolean;
	tipClosed: boolean;
	zoomMin: number | null;
	zoomMax: number | null;
}

interface SunDayDatasetStyle {
	color: string;
	width: number;
}

type SunDaySeriesKey = 'sunrise' | 'sunset' | 'sunriseDelta' | 'sunsetDelta' | 'day' | 'night' | 'delta';
type SunDayCalcMode = 'browser' | 'noaa';

const SUN_CALC_KEY = 'pattool.sunChartCalc';
const SUN_PLACES_KEY = 'pattool.sunChartPlaces';
const SUN_PLACES_MAX = 8;
const SUN_SKIN_VARS = [
	'--menu-bg',
	'--menu-fg',
	'--menu-muted',
	'--menu-border',
	'--menu-border-width',
	'--menu-radius',
	'--menu-shadow',
	'--menu-toolbar',
	'--menu-accent',
	'--menu-accent-fg',
	'--menu-input-border',
	'--menu-input-bg',
	'--menu-input-fg',
	'--menu-hover',
	'--menu-active'
];

@Component({
	selector: 'app-sun-day-chart-modal',
	standalone: true,
	imports: [CommonModule, FormsModule, TranslateModule, BaseChartDirective, TraceViewerModalComponent],
	templateUrl: './sun-day-chart-modal.component.html',
	styleUrls: ['./sun-day-chart-modal.component.css']
})
export class SunDayChartModalComponent implements OnChanges, AfterViewChecked, OnDestroy {
	@Input() open = false;
	@Input() latitude: number | null = null;
	@Input() longitude: number | null = null;
	@Input() altitudeM: number | null = null;
	@Input() address = '';
	@Input() fromGps = false;
	@Output() closed = new EventEmitter<void>();

	@ViewChild('sunOverlay') overlay?: ElementRef<HTMLElement>;
	@ViewChild('sunChart') chartBox?: ElementRef<HTMLElement>;
	@ViewChild('sunTip') tipBox?: ElementRef<HTMLElement>;
	@ViewChild(BaseChartDirective) chartDir?: BaseChartDirective;
	@ViewChild(TraceViewerModalComponent) mapViewer?: TraceViewerModalComponent;

	loading = false;
	error = '';
	fullscreen = false;
	calcMode: SunDayCalcMode = this.readCalcMode();
	chartData: ChartConfiguration<'line'>['data'] = { labels: [], datasets: [] };
	chartOptions: ChartOptions<'line'> = this.buildOptions();
	private compactLayout = this.isCompact();
	tipVisible = false;
	tipPinned = false;
	tipClosed = false;
	barLocked = false;
	tipDate = '';
	tipRows: SunDayTipRow[] = [];
	tipLeft = 0;
	tipTop = 0;
	tipDragging = false;
	addressQuery = '';
	addressResults: SunDayAddressHit[] = [];
	recentPlaces: SunDayAddressHit[] = this.readRecentPlaces();
	recentOpen = false;
	addressSearchError = '';
	addressSearching = false;
	mapPicking = false;

	private placeOverride: SunDayPlaceOverride | null = null;
	private addressSearchSub?: Subscription;
	private placeDetailsSub?: Subscription;
	private reloadSelection: SunDayReloadSelection | null = null;
	private preserveSelectionOnLoad = false;
	private restoreAttempts = 0;
	private tipIndex: number | null = null;
	private lastTipIndex: number | null = null;
	private pinnedIndex: number | null = null;
	private lockedBarIndex: number | null = null;
	private today = '';
	private loadSeq = 0;
	private seriesKey = '';
	private browserSeries: SunDaySeries | null = null;
	private noaaSeries: SunDaySeries | null = null;
	highlightedDataset: number | null = null;
	private selectedDataset: number | null = null;
	private datasetStyles: SunDayDatasetStyle[] = [];
	private seriesMax: Record<SunDaySeriesKey, number | null> = {
		sunrise: null,
		sunset: null,
		sunriseDelta: null,
		sunsetDelta: null,
		day: null,
		night: null,
		delta: null
	};
	private readonly datasetSeries: SunDaySeriesKey[] = [
		'sunrise', 'sunrise', 'sunriseDelta', 'sunriseDelta',
		'sunset', 'sunset', 'sunsetDelta', 'sunsetDelta',
		'day', 'day', 'night', 'night', 'delta', 'delta'
	];
	private chartInk = '#3d2614';
	private chartMuted = '#7a5a38';
	private chartAccent = '#8b4513';
	private chartGrid = 'rgba(61, 38, 20, 0.12)';
	private chartBorder = 'rgba(61, 38, 20, 0.28)';
	private chartLabelInk = '#fff8ee';
	private sunClock: Array<{ rise: number | null; set: number | null }> = [];
	private pointerStart: { x: number; y: number } | null = null;
	private tipMoved = false;
	private tipDrag: { dx: number; dy: number } | null = null;
	private tipPress: { datasetIndex: number | null; x: number; y: number } | null = null;
	private readonly pinLinePlugin: Plugin<'line'> = {
		id: 'sunDayPinLine',
		afterDraw: (chart) => {
			this.drawPinLine(chart);
			this.drawAxisValue(chart);
		}
	};
	private readonly sunBackdropPlugin: Plugin<'line'> = {
		id: 'sunDayBackdrop',
		beforeDatasetsDraw: (chart) => {
			if (this.chartDir?.chart && chart !== this.chartDir.chart) {
				return;
			}
			this.drawSunBackdrop(chart);
		}
	};

	constructor(
		private readonly api: ApiService,
		private readonly translate: TranslateService,
		private readonly cdr: ChangeDetectorRef,
		private readonly host: ElementRef<HTMLElement>
	) {
		Chart.register(this.sunBackdropPlugin);
		Chart.register(this.pinLinePlugin);
	}

	ngOnChanges(changes: SimpleChanges): void {
		if (changes['open'] && this.open) {
			this.resetPlaceChoice();
			this.recentPlaces = this.readRecentPlaces();
			this.recentOpen = false;
			this.reloadSelection = null;
			this.preserveSelectionOnLoad = false;
		}
		if (changes['open'] && !this.open) {
			this.clearTip(false);
			this.detachOverlay();
			void this.exitFullscreen();
			this.mapPicking = false;
			this.reloadSelection = null;
			this.preserveSelectionOnLoad = false;
		}
		const placeChanged = !this.placeOverride && (changes['latitude'] || changes['longitude'] || changes['altitudeM']);
		if (this.open && placeChanged && !changes['open']) {
			this.captureSelection();
			this.preserveSelectionOnLoad = true;
		}
		if (this.open && (changes['open'] || placeChanged)) {
			this.loading = true;
			this.error = '';
			setTimeout(() => {
				if (!this.open) {
					return;
				}
				this.refreshSkinColors();
				this.syncCompactLayout();
				this.load();
			}, 0);
		}
	}

	ngAfterViewChecked(): void {
		if (this.open && !this.mapPicking) {
			this.attachOverlay();
		}
	}

	ngOnDestroy(): void {
		this.addressSearchSub?.unsubscribe();
		this.placeDetailsSub?.unsubscribe();
		this.detachOverlay();
		Chart.unregister(this.sunBackdropPlugin);
		Chart.unregister(this.pinLinePlugin);
		void this.exitFullscreen();
	}

	get viewLatitude(): number | null {
		return this.placeOverride?.lat ?? this.latitude;
	}

	get viewLongitude(): number | null {
		return this.placeOverride?.lon ?? this.longitude;
	}

	get viewAltitudeM(): number | null {
		return this.placeOverride ? this.placeOverride.alt : this.altitudeM;
	}

	get viewAddress(): string {
		return this.placeOverride ? this.placeOverride.address : this.address;
	}

	get placeChosen(): boolean {
		return this.placeOverride != null;
	}

	get placeSourceKey(): string {
		if (this.placeOverride) {
			return 'HOME.DASHBOARD.SUN_CHART_CUSTOM';
		}
		return this.fromGps ? 'HOME.DASHBOARD.SUN_CHART_GPS' : 'HOME.DASHBOARD.SUN_CHART_NETWORK';
	}

	get coordsLabel(): string {
		if (this.viewLatitude == null || this.viewLongitude == null) {
			return '';
		}
		const lang = this.translate.currentLang || 'fr';
		const fmt = (value: number) => value.toLocaleString(lang, {
			minimumFractionDigits: 5,
			maximumFractionDigits: 5
		});
		return `${fmt(this.viewLatitude)}°, ${fmt(this.viewLongitude)}°`;
	}

	get altitudeLabel(): string {
		if (this.viewAltitudeM == null || !Number.isFinite(this.viewAltitudeM)) {
			return '';
		}
		const lang = this.translate.currentLang || 'fr';
		return `${Math.round(this.viewAltitudeM).toLocaleString(lang)} m`;
	}

	close(): void {
		this.clearTip(false);
		this.detachOverlay();
		void this.exitFullscreen();
		this.mapPicking = false;
		this.reloadSelection = null;
		this.preserveSelectionOnLoad = false;
		this.closed.emit();
	}

	searchAddress(): void {
		const query = this.addressQuery.trim();
		if (!query) {
			this.addressSearchError = 'HOME.DASHBOARD.SUN_CHART_ADDRESS_REQUIRED';
			this.addressResults = [];
			return;
		}
		this.addressSearchError = '';
		this.addressSearching = true;
		this.addressResults = [];
		this.addressSearchSub?.unsubscribe();
		this.addressSearchSub = this.api.geocodeSearch(query).pipe(take(1)).subscribe({
			next: (data) => {
				this.addressResults = (data || []).map((item: any) => ({
					lat: typeof item.lat === 'number' ? item.lat : parseFloat(item.lat),
					lon: typeof item.lon === 'number' ? item.lon : parseFloat(item.lon),
					displayName: String(item.displayName || item.display_name || '').trim()
				})).filter((hit) => Number.isFinite(hit.lat) && Number.isFinite(hit.lon)
					&& hit.lat >= -90 && hit.lat <= 90 && hit.lon >= -180 && hit.lon <= 180);
				this.addressSearching = false;
				if (this.addressResults.length === 0) {
					this.addressSearchError = 'HOME.DASHBOARD.SUN_CHART_ADDRESS_NO_RESULTS';
				} else if (this.addressResults.length === 1) {
					this.selectAddress(this.addressResults[0]);
				}
				this.cdr.markForCheck();
			},
			error: () => {
				this.addressResults = [];
				this.addressSearching = false;
				this.addressSearchError = 'HOME.DASHBOARD.SUN_CHART_ADDRESS_ERROR';
				this.cdr.markForCheck();
			}
		});
	}

	selectAddress(hit: SunDayAddressHit): void {
		this.addressQuery = hit.displayName || this.addressQuery;
		this.addressResults = [];
		this.recentOpen = false;
		this.addressSearchError = '';
		this.rememberPlace(hit);
		this.applyPlace(hit.lat, hit.lon, hit.displayName, null);
	}

	openRecentPlaces(): void {
		this.recentPlaces = this.readRecentPlaces();
		this.recentOpen = this.recentPlaces.length > 0;
	}

	closeRecentPlaces(): void {
		setTimeout(() => {
			this.recentOpen = false;
			this.cdr.markForCheck();
		}, 150);
	}

	openMapPicker(): void {
		const lat = this.viewLatitude;
		const lon = this.viewLongitude;
		if (lat == null || lon == null || !this.mapViewer) {
			return;
		}
		void this.exitFullscreen();
		this.captureSelection();
		this.mapPicking = true;
		this.detachOverlay();
		this.cdr.detectChanges();
		const label = this.viewAddress || `${lat.toFixed(5)}, ${lon.toFixed(5)}`;
		setTimeout(() => {
			this.mapViewer?.openAtLocation(lat, lon, label, undefined, true, true);
			const home = this.host.nativeElement.closest('app-home-page');
			if (home instanceof HTMLElement) {
				this.mapViewer?.applyHostSkin(home);
			}
		}, 0);
	}

	onMapLocationSelected(location: { lat: number; lng: number; alt?: number | null }): void {
		if (!Number.isFinite(location?.lat) || !Number.isFinite(location?.lng)) {
			return;
		}
		const same = this.viewLatitude != null && this.viewLongitude != null
			&& Math.abs(this.viewLatitude - location.lat) < 1e-6
			&& Math.abs(this.viewLongitude - location.lng) < 1e-6;
		if (same) {
			return;
		}
		const alt = location.alt != null && Number.isFinite(location.alt) ? location.alt : null;
		this.applyPlace(location.lat, location.lng, '', alt);
	}

	onMapClosed(): void {
		if (!this.mapPicking) {
			return;
		}
		this.mapPicking = false;
		this.cdr.markForCheck();
		setTimeout(() => {
			this.chart()?.resize();
			if (this.reloadSelection) {
				this.restoreSelection();
				return;
			}
			const index = this.currentDayIndex();
			if (index != null) {
				this.goToDay(index);
			}
		}, 40);
	}

	resetPlace(): void {
		if (!this.placeOverride) {
			return;
		}
		this.captureSelection();
		this.preserveSelectionOnLoad = true;
		this.resetPlaceChoice();
		this.load();
	}

	setCalcMode(mode: SunDayCalcMode): void {
		if (this.calcMode === mode) {
			return;
		}
		this.calcMode = mode;
		try {
			localStorage.setItem(SUN_CALC_KEY, mode);
		} catch {
			// The choice still applies for this opening.
		}
		if (this.open) {
			this.load();
		}
	}

	toggleFullscreen(): void {
		if (this.fullscreen) {
			void this.exitFullscreen();
			return;
		}
		const overlay = this.overlay?.nativeElement;
		const request = overlay?.requestFullscreen?.bind(overlay)
			?? (overlay as HTMLElement & { webkitRequestFullscreen?: () => Promise<void> } | undefined)
				?.webkitRequestFullscreen?.bind(overlay);
		if (request) {
			request().then(() => this.setFullscreen(true)).catch(() => this.setFullscreen(true));
			return;
		}
		this.setFullscreen(true);
	}

	zoomBy(factor: number): void {
		const chart = this.chart() as (Chart & { zoom?: (amount: number) => void }) | undefined;
		chart?.zoom?.(factor);
		this.refreshPinnedTip();
	}

	resetZoom(): void {
		const chart = this.chart() as (Chart & { resetZoom?: () => void }) | undefined;
		chart?.resetZoom?.();
		this.refreshPinnedTip();
	}

	goToToday(): void {
		const index = this.todayIndex();
		if (index == null) {
			return;
		}
		this.goToDay(index);
	}

	goToAdjacentDay(delta: number): void {
		const current = this.currentDayIndex();
		if (current == null) {
			return;
		}
		this.goToDay(current + delta);
	}

	get canGoPrevDay(): boolean {
		const current = this.currentDayIndex();
		return current != null && current > 0;
	}

	get canGoNextDay(): boolean {
		const current = this.currentDayIndex();
		const last = (this.chartData.labels?.length || 0) - 1;
		return current != null && current < last;
	}

	toggleBarLock(): void {
		if (this.lockedBarIndex != null) {
			this.unlockBar();
			return;
		}
		const index = this.tipIndex ?? this.todayIndex();
		if (index != null) {
			this.lockBar(index);
		}
	}

	togglePin(event?: Event): void {
		event?.stopPropagation();
		if (this.pinnedIndex != null) {
			this.unpin();
			return;
		}
		if (this.tipIndex != null) {
			this.pin(this.tipIndex);
		}
	}

	closeTip(event?: Event): void {
		event?.stopPropagation();
		this.lastTipIndex = this.tipIndex ?? this.pinnedIndex ?? this.lockedBarIndex ?? this.lastTipIndex;
		this.tipClosed = true;
		this.pinnedIndex = null;
		this.tipPinned = false;
		this.hideHoverTip();
		this.chart()?.update('none');
	}

	openTip(): void {
		this.tipClosed = false;
		const index = this.lastTipIndex ?? this.lockedBarIndex ?? this.todayIndex();
		if (index == null) {
			return;
		}
		this.pin(index);
	}

	onChartPointerDown(event: PointerEvent): void {
		if (event.button !== 0) {
			return;
		}
		this.pointerStart = { x: event.clientX, y: event.clientY };
	}

	onChartContextMenu(event: MouseEvent): void {
		event.preventDefault();
		if (this.fromTip(event)) {
			return;
		}
		if (this.lockedBarIndex != null) {
			this.unlockBar();
			return;
		}
		const index = this.indexFromMouse(event) ?? this.tipIndex;
		if (index == null) {
			return;
		}
		this.lockBar(index);
	}

	get chartDateLabel(): string {
		const index = this.currentDayIndex();
		const label = index == null ? '' : this.chartData.labels?.[index];
		return typeof label === 'string' ? label : '';
	}

	get selectedCurveLabel(): string {
		if (this.highlightedDataset == null) {
			return '';
		}
		return String(this.chartData.datasets?.[this.highlightedDataset]?.label || '');
	}

	get selectedCurveColor(): string {
		if (this.highlightedDataset == null) {
			return '';
		}
		return this.datasetStyles[this.highlightedDataset]?.color || '';
	}

	get selectedCurveValue(): string {
		if (this.highlightedDataset == null) {
			return '';
		}
		const index = this.currentDayIndex();
		const dataset = this.chartData.datasets?.[this.highlightedDataset];
		const raw = index == null ? null : dataset?.data?.[index];
		if (typeof raw !== 'number' || !Number.isFinite(raw)) {
			return '';
		}
		return this.formatDatasetValue(dataset?.yAxisID, raw);
	}

	highlightCurve(datasetIndex: number | null): void {
		this.highlightedDataset = datasetIndex;
		this.applyHighlight();
		this.cdr.markForCheck();
	}

	selectCurve(datasetIndex: number | null): void {
		this.selectedDataset = datasetIndex;
		this.highlightCurve(datasetIndex);
	}

	onTipPointerDown(event: PointerEvent): void {
		if (event.button !== 0) {
			return;
		}
		if (event.target instanceof Element && event.target.closest('.sun-day-tip-pin, .sun-day-tip-close')) {
			return;
		}
		const box = this.chartBox?.nativeElement;
		const tip = event.currentTarget;
		if (!box || !(tip instanceof HTMLElement)) {
			return;
		}
		event.preventDefault();
		event.stopPropagation();
		tip.setPointerCapture(event.pointerId);
		const row = event.target instanceof Element ? event.target.closest('.sun-day-tip-row') : null;
		const rowIndex = row instanceof HTMLElement ? Number(row.dataset['datasetIndex']) : NaN;
		this.tipPress = {
			datasetIndex: Number.isInteger(rowIndex) ? rowIndex : null,
			x: event.clientX,
			y: event.clientY
		};
		const rect = box.getBoundingClientRect();
		this.tipDrag = {
			dx: event.clientX - rect.left - this.tipLeft,
			dy: event.clientY - rect.top - this.tipTop
		};
	}

	onTipPointerMove(event: PointerEvent): void {
		if (!this.tipDrag || !this.tipPress) {
			return;
		}
		event.stopPropagation();
		if (!this.tipDragging && Math.hypot(event.clientX - this.tipPress.x, event.clientY - this.tipPress.y) <= 6) {
			return;
		}
		this.tipDragging = true;
		this.moveTip(event);
	}

	onTipPointerUp(event: PointerEvent): void {
		if (!this.tipDrag) {
			return;
		}
		event.stopPropagation();
		const press = this.tipPress;
		const dragged = this.tipDragging;
		this.tipDrag = null;
		this.tipPress = null;
		this.tipDragging = false;
		if (!dragged && press?.datasetIndex != null) {
			this.selectCurve(press.datasetIndex);
		}
		this.cdr.detectChanges();
	}

	onTipRowLeave(event: MouseEvent): void {
		const next = event.relatedTarget;
		if (next instanceof Element && next.closest('.sun-day-tip-row')) {
			return;
		}
		this.highlightCurve(this.selectedDataset);
	}

	onChartPointerMove(event: PointerEvent): void {
		if (this.tipClosed || this.fromTip(event) || this.lockedBarIndex != null) {
			return;
		}
		const index = this.indexFromPointer(event);
		if (index == null) {
			if (this.pinnedIndex == null) {
				this.hideHoverTip();
			}
			return;
		}
		if (this.pinnedIndex != null) {
			if (this.tipIndex !== index) {
				this.showTip(index);
				this.chart()?.update('none');
			}
			return;
		}
		if (this.tipIndex !== index) {
			this.showTip(index, event);
			this.chart()?.update('none');
			return;
		}
		this.showTip(index, event);
	}

	onChartPointerUp(event: PointerEvent): void {
		if (event.button !== 0) {
			return;
		}
		const start = this.pointerStart;
		this.pointerStart = null;
		if (this.fromTip(event) || !start) {
			this.refreshPinnedTip();
			return;
		}
		const moved = Math.hypot(event.clientX - start.x, event.clientY - start.y);
		if (moved > 6) {
			this.refreshPinnedTip();
			return;
		}
		const index = this.indexFromPointer(event);
		if (index == null) {
			return;
		}
		const curve = this.datasetFromPointer(event);
		this.selectCurve(curve);
		if (curve != null) {
			this.lockBar(index);
			return;
		}
		if (this.lockedBarIndex != null || this.tipClosed) {
			return;
		}
		if (this.pinnedIndex != null) {
			this.showTip(index);
			this.chart()?.update('none');
			return;
		}
		this.pin(index);
	}

	onChartPointerLeave(): void {
		this.pointerStart = null;
		if (this.pinnedIndex == null && this.lockedBarIndex == null) {
			this.hideHoverTip();
		}
		this.chart()?.update('none');
	}

	onChartViewChanged(): void {
		this.refreshPinnedTip();
	}

	@HostListener('window:resize')
	onWindowResize(): void {
		if (!this.open) {
			return;
		}
		this.syncCompactLayout();
	}

	@HostListener('window:patradiolook')
	onSkinChanged(): void {
		if (!this.open) {
			return;
		}
		this.refreshSkinColors();
		this.chartOptions = this.buildOptions();
		this.chart()?.update();
		this.cdr.markForCheck();
	}

	@HostListener('document:fullscreenchange')
	@HostListener('document:webkitfullscreenchange')
	onFullscreenChange(): void {
		const active = document.fullscreenElement === this.overlay?.nativeElement;
		if (active !== this.fullscreen) {
			this.setFullscreen(active);
		}
	}

	@HostListener('document:keydown.escape', ['$event'])
	onEscape(event: Event): void {
		if (!this.open || this.mapPicking) {
			return;
		}
		if (this.fullscreen || document.fullscreenElement) {
			event.preventDefault();
			void this.exitFullscreen();
			return;
		}
		if (this.pinnedIndex != null) {
			event.preventDefault();
			this.unpin();
			return;
		}
		this.close();
	}

	private setFullscreen(value: boolean): void {
		this.fullscreen = value;
		setTimeout(() => {
			this.chart()?.resize();
			this.refreshPinnedTip();
		}, 40);
	}

	private async exitFullscreen(): Promise<void> {
		if (document.fullscreenElement) {
			try {
				await document.exitFullscreen();
			} catch {
				// The CSS fallback still leaves the chart filling the window.
			}
		}
		this.setFullscreen(false);
	}

	private chart(): Chart | undefined {
		return this.chartDir?.chart;
	}

	private load(): void {
		if (this.preserveSelectionOnLoad) {
			if (!this.reloadSelection) {
				this.captureSelection();
			}
			this.preserveSelectionOnLoad = false;
		} else if (!this.reloadSelection) {
			this.reloadSelection = null;
		}
		this.clearTip(false);
		this.tipClosed = true;
		if (this.viewLatitude == null || this.viewLongitude == null) {
			this.error = this.translate.instant('HOME.DASHBOARD.SUN_CHART_ERROR');
			return;
		}
		const lat = this.viewLatitude;
		const lon = this.viewLongitude;
		const alt = this.viewAltitudeM != null && Number.isFinite(this.viewAltitudeM) ? this.viewAltitudeM : 0;
		const key = `${lat.toFixed(5)}|${lon.toFixed(5)}|${Math.round(alt)}|${this.localToday()}`;
		if (key !== this.seriesKey) {
			this.seriesKey = key;
			this.browserSeries = null;
			this.noaaSeries = null;
		}
		const seq = ++this.loadSeq;
		this.loading = true;
		this.error = '';
		if (this.calcMode === 'browser') {
			setTimeout(() => {
				if (seq !== this.loadSeq) {
					return;
				}
				try {
					this.browserSeries ??= this.browserSeriesFor(lat, lon, alt);
					this.applySeries(this.browserSeries);
				} catch {
					this.error = this.translate.instant('HOME.DASHBOARD.SUN_CHART_ERROR');
					this.loading = false;
				}
			}, 0);
			return;
		}
		if (this.noaaSeries) {
			this.applySeries(this.noaaSeries);
			return;
		}
		const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Europe/Paris';
		this.api.getSunDaySeries(lat, lon, this.viewAltitudeM, timeZone).subscribe({
			next: (series) => {
				if (seq !== this.loadSeq) {
					return;
				}
				this.noaaSeries = series;
				this.applySeries(series);
			},
			error: () => {
				if (seq !== this.loadSeq) {
					return;
				}
				this.error = this.translate.instant('HOME.DASHBOARD.SUN_CHART_ERROR');
				this.loading = false;
			}
		});
	}

	private applySeries(series: SunDaySeries): void {
		this.today = series?.today || '';
		this.refreshSkinColors();
		this.chartData = this.toChart(series);
		this.chartOptions = this.buildOptions();
		this.barLocked = this.todayIndex() != null;
		this.loading = false;
		this.cdr.markForCheck();
		const keepPoint = this.reloadSelection != null;
		setTimeout(() => {
			if (keepPoint) {
				this.restoreSelection();
				return;
			}
			this.goToToday();
		}, 40);
	}

	private resetPlaceChoice(): void {
		this.placeOverride = null;
		this.addressQuery = '';
		this.addressResults = [];
		this.addressSearchError = '';
		this.addressSearching = false;
		this.addressSearchSub?.unsubscribe();
		this.placeDetailsSub?.unsubscribe();
	}

	private applyPlace(lat: number, lon: number, address: string, alt: number | null): void {
		if (!this.reloadSelection) {
			this.captureSelection();
		}
		this.preserveSelectionOnLoad = true;
		this.placeOverride = {
			lat,
			lon,
			alt: alt != null && Number.isFinite(alt) ? alt : null,
			address: address.trim()
		};
		this.loading = true;
		this.error = '';
		this.cdr.markForCheck();
		const lang = (this.translate.currentLang || 'fr').split('-')[0];
		const needAddress = !this.placeOverride.address;
		const needAlt = this.placeOverride.alt == null;
		if (!needAddress && !needAlt) {
			this.rememberPlace({
				lat,
				lon,
				displayName: address.trim() || `${lat.toFixed(5)}, ${lon.toFixed(5)}`
			});
			this.load();
			return;
		}
		this.placeDetailsSub?.unsubscribe();
		this.placeDetailsSub = forkJoin({
			place: needAddress
				? this.api.geocodeReverse(lat, lon, lang).pipe(catchError(() => of(null)))
				: of(null),
			elevation: needAlt
				? this.api.lookupElevationsBatch([{ lat, lon }]).pipe(catchError(() => of(null)))
				: of(null)
		}).pipe(take(1)).subscribe(({ place, elevation }) => {
			if (!this.placeOverride || this.placeOverride.lat !== lat || this.placeOverride.lon !== lon) {
				return;
			}
			if (needAddress) {
				this.placeOverride = {
					...this.placeOverride,
					address: this.placeLabel(place)
				};
			}
			if (needAlt) {
				const raw = Array.isArray(elevation?.altitudesM) ? Number(elevation.altitudesM[0]) : NaN;
				this.placeOverride = {
					...this.placeOverride,
					alt: Number.isFinite(raw) ? raw : null
				};
			}
			if (this.placeOverride) {
				this.rememberPlace({
					lat,
					lon,
					displayName: this.placeOverride.address || `${lat.toFixed(5)}, ${lon.toFixed(5)}`
				});
			}
			this.load();
		});
	}

	private rememberPlace(hit: SunDayAddressHit): void {
		if (!Number.isFinite(hit.lat) || !Number.isFinite(hit.lon)) {
			return;
		}
		const displayName = (hit.displayName || '').trim() || `${hit.lat.toFixed(5)}, ${hit.lon.toFixed(5)}`;
		const next = [
			{ lat: hit.lat, lon: hit.lon, displayName },
			...this.readRecentPlaces().filter((item) =>
				Math.abs(item.lat - hit.lat) > 1e-5 || Math.abs(item.lon - hit.lon) > 1e-5
			)
		].slice(0, SUN_PLACES_MAX);
		this.recentPlaces = next;
		try {
			localStorage.setItem(SUN_PLACES_KEY, JSON.stringify(next));
		} catch {
			// The list still stays available for this opening.
		}
	}

	private readRecentPlaces(): SunDayAddressHit[] {
		try {
			const raw = localStorage.getItem(SUN_PLACES_KEY);
			const parsed = raw ? JSON.parse(raw) : [];
			if (!Array.isArray(parsed)) {
				return [];
			}
			return parsed.map((item: any) => ({
				lat: Number(item?.lat),
				lon: Number(item?.lon),
				displayName: String(item?.displayName || '').trim()
			})).filter((item) => Number.isFinite(item.lat) && Number.isFinite(item.lon)
				&& item.lat >= -90 && item.lat <= 90 && item.lon >= -180 && item.lon <= 180
				&& item.displayName.length > 0).slice(0, SUN_PLACES_MAX);
		} catch {
			return [];
		}
	}

	private placeLabel(body: any): string {
		const display = String(body?.displayName || body?.display_name || '').trim();
		if (display) {
			return display;
		}
		return '';
	}

	private readCalcMode(): SunDayCalcMode {
		try {
			return localStorage.getItem(SUN_CALC_KEY) === 'noaa' ? 'noaa' : 'browser';
		} catch {
			return 'browser';
		}
	}

	/** Same astronomy-engine rise and set as the home-page Navigateur line, for every chart day. */
	private browserSeriesFor(lat: number, lon: number, alt: number): SunDaySeries {
		const today = this.localToday();
		const from = this.shiftDate(today, -1, 'year');
		const to = this.shiftDate(today, 1, 'year');
		const observer = new Observer(lat, lon, alt);
		const points: SunDayPoint[] = [];
		let previousRise: Date | null = null;
		let previousSet: Date | null = null;
		let previousLen: number | null = null;
		for (let date = this.shiftDate(from, -1, 'day'); date <= to; date = this.shiftDate(date, 1, 'day')) {
			const noon = this.localNoon(date);
			const dayStart = this.solarMidnight(noon, lon);
			const sunrise = SearchRiseSet(Body.Sun, observer, +1, dayStart, 1.5)?.date ?? null;
			const sunset = SearchRiseSet(Body.Sun, observer, -1, dayStart, 1.5)?.date ?? null;
			const dayLengthSec = this.dayLengthSec(sunrise, sunset);
			if (date >= from) {
				points.push({
					date,
					sunriseLocal: this.clock(sunrise),
					sunsetLocal: this.clock(sunset),
					sunriseMinute: this.minuteOfDay(sunrise),
					sunsetMinute: this.minuteOfDay(sunset),
					sunriseDeltaSec: this.clockDeltaSec(sunrise, previousRise),
					sunsetDeltaSec: this.clockDeltaSec(sunset, previousSet),
					dayLengthSec,
					dayLengthDeltaSec: dayLengthSec != null && previousLen != null ? dayLengthSec - previousLen : null,
					forecast: date > today
				});
			}
			previousRise = sunrise;
			previousSet = sunset;
			previousLen = dayLengthSec;
		}
		return { latitude: lat, longitude: lon, altitudeM: alt, today, points };
	}

	private localNoon(date: string): Date {
		const [year, month, day] = date.split('-').map((part) => Number(part));
		return new Date(year, month - 1, day, 12, 0, 0, 0);
	}

	private shiftDate(date: string, amount: number, unit: 'day' | 'year'): string {
		const noon = this.localNoon(date);
		if (unit === 'year') {
			noon.setFullYear(noon.getFullYear() + amount);
		} else {
			noon.setDate(noon.getDate() + amount);
		}
		const month = String(noon.getMonth() + 1).padStart(2, '0');
		const day = String(noon.getDate()).padStart(2, '0');
		return `${noon.getFullYear()}-${month}-${day}`;
	}

	private solarMidnight(date: Date, lon: number): Date {
		const lonMs = (lon / 15) * 3_600_000;
		const solar = new Date(date.getTime() + lonMs);
		const startUtc = Date.UTC(solar.getUTCFullYear(), solar.getUTCMonth(), solar.getUTCDate());
		return new Date(startUtc - lonMs);
	}

	private clock(date: Date | null): string | null {
		if (!date || Number.isNaN(date.getTime())) {
			return null;
		}
		const hours = date.getHours().toString().padStart(2, '0');
		const minutes = date.getMinutes().toString().padStart(2, '0');
		const seconds = date.getSeconds().toString().padStart(2, '0');
		return `${hours}:${minutes}:${seconds}`;
	}

	private minuteOfDay(date: Date | null): number | null {
		if (!date || Number.isNaN(date.getTime())) {
			return null;
		}
		return date.getHours() * 60 + date.getMinutes() + date.getSeconds() / 60;
	}

	private dayLengthSec(sunrise: Date | null, sunset: Date | null): number | null {
		if (!sunrise || !sunset || Number.isNaN(sunrise.getTime()) || Number.isNaN(sunset.getTime())) {
			return null;
		}
		const length = sunset.getTime() - sunrise.getTime();
		if (length <= 0 || length > 24 * 3_600_000) {
			return null;
		}
		return Math.round(length / 1000);
	}

	private clockDeltaSec(today: Date | null, yesterday: Date | null): number | null {
		if (!today || !yesterday || Number.isNaN(today.getTime()) || Number.isNaN(yesterday.getTime())) {
			return null;
		}
		const gapHours = (today.getTime() - yesterday.getTime()) / 3_600_000;
		if (gapHours < 12 || gapHours > 36) {
			return null;
		}
		const todaySec = today.getHours() * 3600 + today.getMinutes() * 60 + today.getSeconds();
		const yesterdaySec = yesterday.getHours() * 3600 + yesterday.getMinutes() * 60 + yesterday.getSeconds();
		let delta = todaySec - yesterdaySec;
		if (delta > 12 * 3600) {
			delta -= 24 * 3600;
		} else if (delta < -12 * 3600) {
			delta += 24 * 3600;
		}
		return delta;
	}

	private toChart(series: SunDaySeries): ChartConfiguration<'line'>['data'] {
		const points = series?.points || [];
		const labels = points.map((point) => point.date);
		const today = series?.today || '';
		this.sunClock = points.map((point) => ({
			rise: point.sunriseMinute ?? null,
			set: point.sunsetMinute ?? null
		}));
		const risePast = points.map((point) => (point.forecast ? null : point.sunriseMinute ?? null));
		const riseFuture = points.map((point, index) => this.futureValue(points, index, today, point.sunriseMinute ?? null));
		const setPast = points.map((point) => (point.forecast ? null : point.sunsetMinute ?? null));
		const setFuture = points.map((point, index) => this.futureValue(points, index, today, point.sunsetMinute ?? null));
		const riseDeltaPast = points.map((point, index) => (point.forecast ? null : this.clockDeltaMinutes(points, index, 'sunrise')));
		const riseDeltaFuture = points.map((point, index) => this.futureValue(points, index, today, this.clockDeltaMinutes(points, index, 'sunrise')));
		const setDeltaPast = points.map((point, index) => (point.forecast ? null : this.clockDeltaMinutes(points, index, 'sunset')));
		const setDeltaFuture = points.map((point, index) => this.futureValue(points, index, today, this.clockDeltaMinutes(points, index, 'sunset')));
		const deltaPast = points.map((point) => (point.forecast ? null : this.deltaMinutes(point)));
		const deltaFuture = points.map((point, index) => this.futureValue(points, index, today, this.deltaMinutes(point)));
		const dayPast = points.map((point) => (point.forecast ? null : this.lengthMinutes(point, 'day')));
		const dayFuture = points.map((point, index) => this.futureValue(points, index, today, this.lengthMinutes(point, 'day')));
		const nightPast = points.map((point) => (point.forecast ? null : this.lengthMinutes(point, 'night')));
		const nightFuture = points.map((point, index) => this.futureValue(points, index, today, this.lengthMinutes(point, 'night')));
		this.seriesMax = {
			sunrise: this.maxOf(points.map((point) => point.sunriseMinute ?? null)),
			sunset: this.maxOf(points.map((point) => point.sunsetMinute ?? null)),
			sunriseDelta: this.maxOf(points.map((point, index) => this.clockDeltaMinutes(points, index, 'sunrise'))),
			sunsetDelta: this.maxOf(points.map((point, index) => this.clockDeltaMinutes(points, index, 'sunset'))),
			day: this.maxOf(points.map((point) => this.lengthMinutes(point, 'day'))),
			night: this.maxOf(points.map((point) => this.lengthMinutes(point, 'night'))),
			delta: this.maxOf(points.map((point) => this.deltaMinutes(point)))
		};
		const datasets = [
			this.line(this.translate.instant('HOME.DASHBOARD.SUN_CHART_SUNRISE'), risePast, '#ffd45a', 'clock', false, 'sunrise'),
			this.line(this.translate.instant('HOME.DASHBOARD.SUN_CHART_SUNRISE_FORECAST'), riseFuture, '#ffd45a', 'clock', true, 'sunrise'),
			this.line(this.translate.instant('HOME.DASHBOARD.SUN_CHART_SUNRISE_DELTA'), riseDeltaPast, '#f0c14a', 'delta', false, 'sunriseDelta'),
			this.line(this.translate.instant('HOME.DASHBOARD.SUN_CHART_SUNRISE_DELTA_FORECAST'), riseDeltaFuture, '#f0c14a', 'delta', true, 'sunriseDelta'),
			this.line(this.translate.instant('HOME.DASHBOARD.SUN_CHART_SUNSET'), setPast, '#ff8a3d', 'clock', false, 'sunset'),
			this.line(this.translate.instant('HOME.DASHBOARD.SUN_CHART_SUNSET_FORECAST'), setFuture, '#ff8a3d', 'clock', true, 'sunset'),
			this.line(this.translate.instant('HOME.DASHBOARD.SUN_CHART_SUNSET_DELTA'), setDeltaPast, '#ffb07a', 'delta', false, 'sunsetDelta'),
			this.line(this.translate.instant('HOME.DASHBOARD.SUN_CHART_SUNSET_DELTA_FORECAST'), setDeltaFuture, '#ffb07a', 'delta', true, 'sunsetDelta'),
			this.line(this.translate.instant('HOME.DASHBOARD.SUN_CHART_DAY_MINUTES'), dayPast, '#b6e36a', 'length', false, 'day'),
			this.line(this.translate.instant('HOME.DASHBOARD.SUN_CHART_DAY_MINUTES_FORECAST'), dayFuture, '#b6e36a', 'length', true, 'day'),
			this.line(this.translate.instant('HOME.DASHBOARD.SUN_CHART_NIGHT_MINUTES'), nightPast, '#8ea4ff', 'length', false, 'night'),
			this.line(this.translate.instant('HOME.DASHBOARD.SUN_CHART_NIGHT_MINUTES_FORECAST'), nightFuture, '#8ea4ff', 'length', true, 'night'),
			this.line(this.translate.instant('HOME.DASHBOARD.SUN_CHART_DAY_DELTA'), deltaPast, '#7ec8ff', 'delta', false, 'delta'),
			this.line(this.translate.instant('HOME.DASHBOARD.SUN_CHART_DAY_DELTA_FORECAST'), deltaFuture, '#7ec8ff', 'delta', true, 'delta')
		];
		this.datasetStyles = datasets.map((dataset) => ({
			color: typeof dataset.borderColor === 'string' ? dataset.borderColor : '#f4f1ea',
			width: typeof dataset.borderWidth === 'number' ? dataset.borderWidth : 2
		}));
		this.highlightedDataset = null;
		this.selectedDataset = null;
		return { labels, datasets };
	}

	private maxOf(values: Array<number | null>): number | null {
		let max: number | null = null;
		for (const value of values) {
			if (value == null || !Number.isFinite(value)) {
				continue;
			}
			if (max == null || value > max) {
				max = value;
			}
		}
		return max;
	}

	private futureValue(points: SunDayPoint[], index: number, today: string, value: number | null): number | null {
		const point = points[index];
		if (!point) {
			return null;
		}
		if (point.date === today || point.forecast) {
			return value;
		}
		return null;
	}

	private deltaMinutes(point: SunDayPoint): number | null {
		return point.dayLengthDeltaSec == null ? null : point.dayLengthDeltaSec / 60;
	}

	/** Sunrise or sunset clock shift versus the previous day, in minutes. */
	private clockDeltaMinutes(points: SunDayPoint[], index: number, kind: 'sunrise' | 'sunset'): number | null {
		const point = points[index];
		if (!point) {
			return null;
		}
		const stored = kind === 'sunrise' ? point.sunriseDeltaSec : point.sunsetDeltaSec;
		if (stored != null && Number.isFinite(stored)) {
			return stored / 60;
		}
		if (index <= 0) {
			return null;
		}
		const current = kind === 'sunrise' ? point.sunriseMinute : point.sunsetMinute;
		const previousPoint = points[index - 1];
		const previous = kind === 'sunrise' ? previousPoint?.sunriseMinute : previousPoint?.sunsetMinute;
		if (current == null || previous == null || !Number.isFinite(current) || !Number.isFinite(previous)) {
			return null;
		}
		return current - previous;
	}

	/** Daylight or night length, in minutes. Night is the complement of a 24-hour day. */
	private lengthMinutes(point: SunDayPoint, kind: 'day' | 'night'): number | null {
		if (point.dayLengthSec == null || !Number.isFinite(point.dayLengthSec)) {
			return null;
		}
		const day = point.dayLengthSec / 60;
		return kind === 'day' ? day : 1440 - day;
	}

	private line(
		label: string,
		data: Array<number | null>,
		color: string,
		axis: 'clock' | 'delta' | 'length',
		dashed: boolean,
		series: SunDaySeriesKey
	): ChartConfiguration<'line'>['data']['datasets'][number] {
		return {
			label,
			data,
			borderColor: color,
			backgroundColor: color,
			borderWidth: dashed ? 1.5 : 2,
			borderDash: dashed ? [5, 4] : undefined,
			pointRadius: 0,
			pointHoverRadius: 3,
			tension: 0.15,
			spanGaps: false,
			yAxisID: axis,
			series
		} as ChartConfiguration<'line'>['data']['datasets'][number];
	}

	private isCompact(): boolean {
		return typeof window !== 'undefined' && window.matchMedia('(max-width: 760px)').matches;
	}

	private syncCompactLayout(): void {
		const compact = this.isCompact();
		if (compact === this.compactLayout) {
			return;
		}
		this.compactLayout = compact;
		this.refreshSkinColors();
		this.chartOptions = this.buildOptions();
		this.chart()?.update();
		this.cdr.markForCheck();
	}

	private buildOptions(): ChartOptions<'line'> {
		const compact = this.isCompact();
		this.compactLayout = compact;
		return withMeteoChartZoom<'line'>({
			responsive: true,
			maintainAspectRatio: false,
			interaction: { mode: 'index', intersect: false },
			plugins: {
				legend: {
					display: false
				},
				tooltip: {
					enabled: false
				}
			},
			scales: {
				x: {
					ticks: {
						color: this.chartMuted,
						maxTicksLimit: compact ? 5 : 8,
						maxRotation: compact ? 0 : 50,
						callback: (_value, index) => {
							const label = this.chartData.labels?.[index];
							return typeof label === 'string' ? label.slice(5) : '';
						}
					},
					grid: { color: this.chartGrid }
				},
				clock: {
					type: 'linear',
					position: 'left',
					title: {
						display: !compact,
						text: this.translate.instant('HOME.DASHBOARD.SUN_CHART_CLOCK'),
						color: this.chartMuted
					},
					ticks: {
						color: this.chartMuted,
						maxTicksLimit: compact ? 6 : 11,
						callback: (value) => this.minuteClock(Number(value))
					},
					grid: { color: this.chartGrid }
				},
				length: {
					type: 'linear',
					position: 'right',
					display: !compact,
					title: {
						display: !compact,
						text: this.translate.instant('HOME.DASHBOARD.SUN_CHART_LENGTH'),
						color: this.chartMuted
					},
					ticks: {
						color: this.chartMuted,
						callback: (value) => this.lengthAxisTick(Number(value))
					},
					grid: { drawOnChartArea: false }
				},
				delta: {
					type: 'linear',
					position: 'right',
					display: !compact,
					title: {
						display: !compact,
						text: this.translate.instant('HOME.DASHBOARD.SUN_CHART_DELTA_AXIS'),
						color: this.chartMuted
					},
					ticks: {
						color: this.chartMuted,
						callback: (value) => this.deltaTick(Number(value))
					},
					grid: { drawOnChartArea: false }
				}
			}
		});
	}

	private pin(index: number): void {
		this.pinnedIndex = index;
		this.tipPinned = true;
		this.showTip(index);
		this.chart()?.update('none');
	}

	private unpin(): void {
		this.pinnedIndex = null;
		this.tipPinned = false;
		this.hideHoverTip();
		this.chart()?.update('none');
	}

	private lockBar(index: number): void {
		this.lockedBarIndex = index;
		this.barLocked = true;
		this.lastTipIndex = index;
		this.showTip(index);
		this.chart()?.update('none');
		this.cdr.markForCheck();
	}

	private unlockBar(): void {
		this.lockedBarIndex = null;
		this.barLocked = false;
		this.chart()?.update('none');
		this.cdr.markForCheck();
	}

	private clearTip(refresh = true): void {
		this.pinnedIndex = null;
		this.lockedBarIndex = null;
		this.barLocked = false;
		this.tipPinned = false;
		this.tipClosed = false;
		this.tipMoved = false;
		this.tipDrag = null;
		this.tipDragging = false;
		this.hideHoverTip(refresh);
	}

	private hideHoverTip(refresh = true): void {
		this.tipVisible = false;
		this.tipIndex = null;
		this.tipRows = [];
		this.highlightCurve(null);
		if (refresh) {
			this.cdr.markForCheck();
		}
	}

	private showTip(index: number, event?: PointerEvent): void {
		if (this.tipClosed) {
			return;
		}
		const rows = this.rowsFor(index);
		const label = this.chartData.labels?.[index];
		if (!rows.length || typeof label !== 'string') {
			if (this.pinnedIndex == null) {
				this.hideHoverTip();
			}
			return;
		}
		const keepPlace = this.tipMoved || (this.tipPinned && this.tipVisible);
		this.tipIndex = index;
		this.lastTipIndex = index;
		this.tipDate = label;
		this.tipRows = rows;
		this.tipVisible = true;
		if (!keepPlace) {
			this.placeTip(index, event);
		}
		if (this.highlightedDataset == null && this.selectedDataset != null) {
			this.highlightedDataset = this.selectedDataset;
		}
		this.cdr.markForCheck();
		queueMicrotask(() => {
			if (!this.tipVisible) {
				return;
			}
			if (!keepPlace) {
				this.placeTip(index, event);
			}
			this.applyHighlight();
			this.cdr.detectChanges();
		});
	}

	private rowsFor(index: number): SunDayTipRow[] {
		const rows: SunDayTipRow[] = [];
		(this.chartData.datasets || []).forEach((dataset, datasetIndex) => {
			const raw = dataset.data?.[index];
			const value = typeof raw === 'number' ? raw : null;
			if (value == null || !Number.isFinite(value)) {
				return;
			}
			const series = this.datasetSeries[datasetIndex];
			rows.push({
				label: String(dataset.label || ''),
				value: this.formatDatasetValue(dataset.yAxisID, value),
				color: this.datasetStyles[datasetIndex]?.color || '#f4f1ea',
				max: this.isSeriesMax(series, value, dataset.yAxisID),
				datasetIndex
			});
		});
		return rows;
	}

	private isSeriesMax(series: SunDaySeriesKey | undefined, value: number, axis: string | undefined): boolean {
		if (!series) {
			return false;
		}
		const max = this.seriesMax[series];
		if (max == null || !Number.isFinite(max)) {
			return false;
		}
		if (axis === 'delta') {
			return Math.abs(value - max) < 1 / 120;
		}
		return Math.round(value) === Math.round(max);
	}

	private formatDatasetValue(axis: string | undefined, value: number): string {
		if (axis === 'delta') {
			return this.deltaTick(value);
		}
		if (axis === 'length') {
			return this.lengthTickSeconds(value);
		}
		return this.minuteClockSeconds(value);
	}

	private tipSize(): { width: number; height: number } {
		const tip = this.tipBox?.nativeElement;
		if (tip) {
			return { width: tip.offsetWidth, height: tip.offsetHeight };
		}
		return { width: 280, height: 28 + this.tipRows.length * 18 };
	}

	private placeTip(index: number, event?: PointerEvent): void {
		const box = this.chartBox?.nativeElement;
		const chart = this.chart();
		if (!box || !chart) {
			return;
		}
		const width = box.clientWidth;
		const height = box.clientHeight;
		const tipWidth = this.tipSize().width;
		const tipHeight = this.tipSize().height;
		let left = 12;
		let top = 12;
		const pixel = chart.scales['x']?.getPixelForValue(index);
		if (typeof pixel === 'number' && Number.isFinite(pixel)) {
			left = pixel + 14;
			if (left + tipWidth > width - 8) {
				left = pixel - tipWidth - 14;
			}
		} else if (event) {
			const rect = box.getBoundingClientRect();
			left = event.clientX - rect.left + 14;
		}
		if (event && this.pinnedIndex == null) {
			const rect = box.getBoundingClientRect();
			top = event.clientY - rect.top + 14;
		}
		this.tipLeft = Math.max(8, Math.min(left, width - tipWidth - 8));
		this.tipTop = Math.max(8, Math.min(top, height - tipHeight - 8));
	}

	private moveTip(event: PointerEvent): void {
		const box = this.chartBox?.nativeElement;
		if (!box || !this.tipDrag) {
			return;
		}
		const rect = box.getBoundingClientRect();
		const tipWidth = this.tipSize().width;
		const tipHeight = this.tipSize().height;
		const left = event.clientX - rect.left - this.tipDrag.dx;
		const top = event.clientY - rect.top - this.tipDrag.dy;
		this.tipLeft = Math.max(8, Math.min(left, box.clientWidth - tipWidth - 8));
		this.tipTop = Math.max(8, Math.min(top, box.clientHeight - tipHeight - 8));
		this.tipMoved = true;
		this.cdr.detectChanges();
	}

	private todayIndex(): number | null {
		const labels = this.chartData.labels || [];
		const today = this.today || this.localToday();
		const index = labels.findIndex((label) => label === today);
		return index >= 0 ? index : null;
	}

	private currentDayIndex(): number | null {
		return this.lockedBarIndex ?? this.tipIndex ?? this.pinnedIndex ?? this.lastTipIndex ?? this.todayIndex();
	}

	private captureSelection(): void {
		const labels = this.chartData.labels || [];
		const index = this.lockedBarIndex ?? this.tipIndex ?? this.pinnedIndex ?? this.lastTipIndex ?? this.todayIndex();
		const date = index != null && typeof labels[index] === 'string' ? String(labels[index]) : '';
		if (!date) {
			return;
		}
		const scale = this.chart()?.scales['x'];
		const zoomMin = scale != null && Number.isFinite(Number(scale.min)) ? Number(scale.min) : null;
		const zoomMax = scale != null && Number.isFinite(Number(scale.max)) ? Number(scale.max) : null;
		this.reloadSelection = {
			date,
			dataset: this.selectedDataset,
			locked: this.lockedBarIndex != null,
			pinned: this.pinnedIndex != null,
			tipClosed: this.tipClosed,
			zoomMin,
			zoomMax
		};
	}

	private restoreSelection(): void {
		const snap = this.reloadSelection;
		if (!snap || this.loading || this.mapPicking) {
			return;
		}
		const chart = this.chart() as (Chart & {
			zoomScale?: (scaleId: string, range: { min: number; max: number }, transition?: string) => void;
		}) | undefined;
		if (!chart) {
			if (this.restoreAttempts < 6) {
				this.restoreAttempts += 1;
				setTimeout(() => this.restoreSelection(), 40);
			}
			return;
		}
		this.restoreAttempts = 0;
		const labels = this.chartData.labels || [];
		const index = labels.findIndex((label) => label === snap.date);
		if (index < 0) {
			this.reloadSelection = null;
			this.restoreAttempts = 0;
			this.goToToday();
			return;
		}
		if (snap.zoomMin != null && snap.zoomMax != null && chart.zoomScale) {
			chart.zoomScale('x', { min: snap.zoomMin, max: snap.zoomMax }, 'none');
		} else {
			this.revealIndex(index);
		}
		if (snap.dataset != null) {
			this.selectCurve(snap.dataset);
		}
		this.tipClosed = snap.tipClosed;
		this.lastTipIndex = index;
		if (snap.locked) {
			this.lockBar(index);
		} else if (snap.pinned) {
			this.pin(index);
		} else if (!snap.tipClosed) {
			this.showTip(index);
			this.chart()?.update('none');
		}
		this.reloadSelection = null;
		this.cdr.markForCheck();
	}

	private goToDay(index: number): void {
		const last = (this.chartData.labels?.length || 0) - 1;
		if (index < 0 || index > last) {
			return;
		}
		this.revealIndex(index);
		if (this.pinnedIndex != null) {
			this.pinnedIndex = index;
		}
		this.lockBar(index);
	}

	private localToday(): string {
		const now = new Date();
		const month = String(now.getMonth() + 1).padStart(2, '0');
		const day = String(now.getDate()).padStart(2, '0');
		return `${now.getFullYear()}-${month}-${day}`;
	}

	private revealIndex(index: number): void {
		const chart = this.chart() as (Chart & {
			zoomScale?: (scaleId: string, range: { min: number; max: number }, transition?: string) => void;
		}) | undefined;
		const scale = chart?.scales['x'];
		if (!chart || !scale) {
			return;
		}
		const min = Number(scale.min);
		const max = Number(scale.max);
		const last = Math.max(0, (this.chartData.labels?.length || 1) - 1);
		if (!Number.isFinite(min) || !Number.isFinite(max) || max - min >= last - 0.5) {
			return;
		}
		const span = max - min;
		let nextMin = index - span / 2;
		let nextMax = index + span / 2;
		if (nextMin < 0) {
			nextMax -= nextMin;
			nextMin = 0;
		}
		if (nextMax > last) {
			nextMin -= nextMax - last;
			nextMax = last;
		}
		chart.zoomScale?.('x', { min: Math.max(0, nextMin), max: nextMax }, 'none');
	}

	private refreshPinnedTip(): void {
		if (this.pinnedIndex == null && this.lockedBarIndex == null) {
			return;
		}
		setTimeout(() => {
			const index = this.lockedBarIndex ?? this.tipIndex;
			if (index == null) {
				return;
			}
			this.showTip(index);
			this.chart()?.update('none');
		}, 0);
	}

	private indexFromPointer(event: PointerEvent): number | null {
		return this.indexFromMouse(event);
	}

	private datasetFromPointer(event: PointerEvent): number | null {
		const chart = this.chart();
		const index = this.indexFromMouse(event);
		if (!chart?.chartArea || !chart.scales['x'] || index == null) {
			return null;
		}
		const rect = chart.canvas.getBoundingClientRect();
		const x = event.clientX - rect.left;
		const y = event.clientY - rect.top;
		let best: number | null = null;
		let bestDist = 12;
		(this.chartData.datasets || []).forEach((dataset, datasetIndex) => {
			const axis = dataset.yAxisID;
			const scale = axis ? chart.scales[axis] : undefined;
			if (!scale) {
				return;
			}
			for (let day = index - 1; day <= index; day++) {
				const start = dataset.data?.[day];
				const end = dataset.data?.[day + 1];
				if (typeof start !== 'number' || !Number.isFinite(start)) {
					continue;
				}
				const x1 = chart.scales['x'].getPixelForValue(day);
				const y1 = scale.getPixelForValue(start);
				const dist = typeof end === 'number' && Number.isFinite(end)
					? this.distanceToSegment(x, y, x1, y1, chart.scales['x'].getPixelForValue(day + 1), scale.getPixelForValue(end))
					: Math.hypot(x - x1, y - y1);
				if (dist < bestDist) {
					bestDist = dist;
					best = datasetIndex;
				}
			}
		});
		return best;
	}

	private distanceToSegment(x: number, y: number, x1: number, y1: number, x2: number, y2: number): number {
		const dx = x2 - x1;
		const dy = y2 - y1;
		const length = dx * dx + dy * dy;
		if (length === 0) {
			return Math.hypot(x - x1, y - y1);
		}
		const t = Math.max(0, Math.min(1, ((x - x1) * dx + (y - y1) * dy) / length));
		return Math.hypot(x - (x1 + t * dx), y - (y1 + t * dy));
	}

	private indexFromMouse(event: MouseEvent): number | null {
		const chart = this.chart();
		if (!chart?.chartArea || !chart.scales['x']) {
			return null;
		}
		const rect = chart.canvas.getBoundingClientRect();
		const x = event.clientX - rect.left;
		const y = event.clientY - rect.top;
		const area = chart.chartArea;
		if (x < area.left || x > area.right || y < area.top || y > area.bottom) {
			return null;
		}
		const raw = chart.scales['x'].getValueForPixel(x);
		const index = Math.round(Number(raw));
		const count = this.chartData.labels?.length || 0;
		if (!Number.isFinite(index) || index < 0 || index >= count) {
			return null;
		}
		return index;
	}

	private fromTip(event: Event): boolean {
		return event.target instanceof Element && !!event.target.closest('.sun-day-tip');
	}

	private applyHighlight(): void {
		const chart = this.chart();
		const datasets = chart?.data.datasets || this.chartData.datasets || [];
		datasets.forEach((dataset, index) => {
			const style = this.datasetStyles[index];
			if (!style) {
				return;
			}
			const active = this.highlightedDataset == null || index === this.highlightedDataset;
			dataset.borderColor = active ? style.color : this.fade(style.color, 0.16);
			dataset.borderWidth = this.highlightedDataset == null ? style.width : (active ? style.width + 2.5 : 1);
		});
		if (chart) {
			this.applyAxisHighlight(chart);
		}
		chart?.update('none');
	}

	private applyAxisHighlight(chart: Chart): void {
		const axis = this.highlightedDataset == null
			? null
			: this.axisForDataset(this.highlightedDataset);
		const color = this.highlightedDataset == null
			? null
			: this.datasetStyles[this.highlightedDataset]?.color || this.chartAccent;
		for (const id of ['clock', 'length', 'delta'] as const) {
			const scale = chart.options.scales?.[id] as {
				ticks?: { color?: string };
				title?: { color?: string };
				border?: { color?: string };
				grid?: { color?: string };
			} | undefined;
			if (!scale) {
				continue;
			}
			const highlighted = axis != null && id === axis;
			const dimmed = axis != null && id !== axis;
			const tone = highlighted ? (color || this.chartAccent) : (dimmed ? this.fade(this.chartMuted, 0.28) : this.chartMuted);
			scale.ticks = { ...(scale.ticks || {}), color: tone };
			if (scale.title) {
				scale.title.color = tone;
			}
			scale.border = { ...(scale.border || {}), color: highlighted ? tone : this.chartBorder };
			if (id === 'clock') {
				scale.grid = {
					...(scale.grid || {}),
					color: highlighted ? this.fade(tone, 0.28) : this.chartGrid
				};
			}
		}
	}

	private axisForDataset(index: number): 'clock' | 'length' | 'delta' | null {
		const axis = this.chartData.datasets?.[index]?.yAxisID;
		return axis === 'clock' || axis === 'length' || axis === 'delta' ? axis : null;
	}

	private fade(color: string, alpha: number): string {
		const rgb = this.rgbOf(color);
		if (!rgb) {
			return color;
		}
		return `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${alpha})`;
	}

	private attachOverlay(): void {
		const overlay = this.overlay?.nativeElement;
		if (!overlay) {
			return;
		}
		this.copySkinVars(overlay);
		if (overlay.parentElement !== document.body) {
			document.body.appendChild(overlay);
			this.chart()?.resize();
		}
	}

	private detachOverlay(): void {
		const overlay = this.overlay?.nativeElement;
		if (overlay?.parentElement === document.body) {
			this.host.nativeElement.appendChild(overlay);
		}
	}

	private copySkinVars(overlay: HTMLElement): void {
		const home = this.host.nativeElement.closest('app-home-page');
		if (!(home instanceof HTMLElement)) {
			return;
		}
		const style = getComputedStyle(home);
		for (const name of SUN_SKIN_VARS) {
			const value = style.getPropertyValue(name).trim();
			if (value) {
				overlay.style.setProperty(name, value);
			}
		}
	}

	private refreshSkinColors(): void {
		const source = this.overlay?.nativeElement ?? this.chartBox?.nativeElement;
		if (!source) {
			return;
		}
		const style = getComputedStyle(source);
		this.chartInk = this.cssColor(style, '--menu-fg', '#3d2614');
		this.chartMuted = this.cssColor(style, '--menu-muted', this.chartInk);
		this.chartAccent = this.cssColor(style, '--menu-accent', '#8b4513');
		this.chartLabelInk = this.cssColor(style, '--menu-accent-fg', '#fff8ee');
		this.chartGrid = this.fade(this.chartInk, 0.12);
		this.chartBorder = this.fade(this.chartInk, 0.28);
	}

	private cssColor(style: CSSStyleDeclaration, name: string, fallback: string): string {
		const value = style.getPropertyValue(name).trim();
		return value || fallback;
	}

	private rgbOf(color: string): { r: number; g: number; b: number } | null {
		const value = color.trim();
		const hex = value.match(/^#([0-9a-f]{6})$/i);
		if (hex) {
			return {
				r: Number.parseInt(hex[1].slice(0, 2), 16),
				g: Number.parseInt(hex[1].slice(2, 4), 16),
				b: Number.parseInt(hex[1].slice(4, 6), 16)
			};
		}
		const rgb = value.match(/rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/i);
		if (!rgb) {
			return null;
		}
		return { r: Number(rgb[1]), g: Number(rgb[2]), b: Number(rgb[3]) };
	}

	private contrastInk(color: string): string {
		const rgb = this.rgbOf(color);
		if (!rgb) {
			return this.chartLabelInk;
		}
		const luma = (0.2126 * rgb.r + 0.7152 * rgb.g + 0.0722 * rgb.b) / 255;
		return luma > 0.62 ? this.chartInk : this.chartLabelInk;
	}

	private drawSunBackdrop(chart: Chart<'line'>): void {
		const area = chart.chartArea;
		const xScale = chart.scales['x'];
		const clock = chart.scales['clock'];
		if (!area || !xScale || !clock || this.sunClock.length === 0) {
			return;
		}
		const ctx = chart.ctx;
		ctx.save();
		ctx.beginPath();
		ctx.rect(area.left, area.top, area.right - area.left, area.bottom - area.top);
		ctx.clip();
		this.drawBackdropSun(ctx, area, xScale, clock);
		ctx.restore();
	}

	private drawBackdropSun(
		ctx: CanvasRenderingContext2D,
		area: { left: number; right: number; top: number; bottom: number },
		xScale: { getPixelForValue: (value: number) => number },
		clock: { getPixelForValue: (value: number) => number }
	): void {
		const index = this.currentDayIndex();
		const point = index == null ? null : this.sunClock[index];
		if (index == null || !point || point.rise == null || point.set == null || point.set <= point.rise) {
			return;
		}
		const x = xScale.getPixelForValue(index);
		const riseY = clock.getPixelForValue(point.rise);
		const setY = clock.getPixelForValue(point.set);
		const noonY = clock.getPixelForValue((point.rise + point.set) / 2);
		if (![x, riseY, setY, noonY].every((value) => Number.isFinite(value))) {
			return;
		}
		if (x < area.left - 8 || x > area.right + 8) {
			return;
		}
		const band = Math.abs(riseY - setY);
		const radius = Math.max(16, Math.min(46, band * 0.24, (area.bottom - area.top) * 0.12));
		this.paintGradientSun(ctx, x, noonY, radius);
	}

	private paintGradientSun(ctx: CanvasRenderingContext2D, x: number, y: number, radius: number): void {
		const corona = ctx.createRadialGradient(x, y, radius * 0.2, x, y, radius * 3.4);
		corona.addColorStop(0, 'rgba(255, 252, 230, 0.42)');
		corona.addColorStop(0.18, 'rgba(255, 226, 140, 0.28)');
		corona.addColorStop(0.38, 'rgba(255, 176, 64, 0.16)');
		corona.addColorStop(0.62, 'rgba(255, 132, 36, 0.08)');
		corona.addColorStop(0.82, 'rgba(255, 108, 24, 0.03)');
		corona.addColorStop(1, 'rgba(255, 96, 16, 0)');
		ctx.fillStyle = corona;
		ctx.beginPath();
		ctx.arc(x, y, radius * 3.4, 0, Math.PI * 2);
		ctx.fill();

		ctx.save();
		ctx.translate(x, y);
		for (let ray = 0; ray < 18; ray++) {
			const longRay = ray % 2 === 0;
			const angle = (Math.PI * 2 * ray) / 18;
			const inner = radius * 0.92;
			const outer = radius * (longRay ? 2.55 : 1.95);
			const half = radius * (longRay ? 0.11 : 0.07);
			ctx.save();
			ctx.rotate(angle);
			const beam = ctx.createLinearGradient(0, -inner, 0, -outer);
			beam.addColorStop(0, 'rgba(255, 244, 196, 0.0)');
			beam.addColorStop(0.12, longRay ? 'rgba(255, 220, 120, 0.55)' : 'rgba(255, 196, 84, 0.38)');
			beam.addColorStop(0.55, longRay ? 'rgba(255, 168, 52, 0.22)' : 'rgba(255, 150, 46, 0.14)');
			beam.addColorStop(1, 'rgba(255, 140, 36, 0)');
			ctx.fillStyle = beam;
			ctx.beginPath();
			ctx.moveTo(-half, -inner);
			ctx.lineTo(half, -inner);
			ctx.lineTo(half * 0.18, -outer);
			ctx.lineTo(-half * 0.18, -outer);
			ctx.closePath();
			ctx.fill();
			ctx.restore();
		}
		ctx.restore();

		const halo = ctx.createRadialGradient(x, y, radius * 0.72, x, y, radius * 1.28);
		halo.addColorStop(0, 'rgba(255, 214, 96, 0)');
		halo.addColorStop(0.55, 'rgba(255, 186, 64, 0.28)');
		halo.addColorStop(0.82, 'rgba(255, 140, 36, 0.16)');
		halo.addColorStop(1, 'rgba(255, 120, 24, 0)');
		ctx.fillStyle = halo;
		ctx.beginPath();
		ctx.arc(x, y, radius * 1.28, 0, Math.PI * 2);
		ctx.fill();

		const disc = ctx.createRadialGradient(x - radius * 0.22, y - radius * 0.26, radius * 0.04, x, y, radius);
		disc.addColorStop(0, '#fffef6');
		disc.addColorStop(0.12, '#fff4c4');
		disc.addColorStop(0.28, '#ffe28a');
		disc.addColorStop(0.46, '#ffc84a');
		disc.addColorStop(0.64, '#ffae2a');
		disc.addColorStop(0.8, '#f48416');
		disc.addColorStop(0.92, '#e25c0c');
		disc.addColorStop(1, '#c43a08');
		ctx.fillStyle = disc;
		ctx.beginPath();
		ctx.arc(x, y, radius, 0, Math.PI * 2);
		ctx.fill();

		const core = ctx.createRadialGradient(x - radius * 0.18, y - radius * 0.22, 0, x - radius * 0.08, y - radius * 0.1, radius * 0.62);
		core.addColorStop(0, 'rgba(255, 255, 250, 0.88)');
		core.addColorStop(0.35, 'rgba(255, 244, 190, 0.42)');
		core.addColorStop(0.7, 'rgba(255, 214, 110, 0.12)');
		core.addColorStop(1, 'rgba(255, 196, 80, 0)');
		ctx.fillStyle = core;
		ctx.beginPath();
		ctx.arc(x, y, radius * 0.92, 0, Math.PI * 2);
		ctx.fill();

		const limb = ctx.createRadialGradient(x, y, radius * 0.72, x, y, radius);
		limb.addColorStop(0, 'rgba(196, 58, 8, 0)');
		limb.addColorStop(0.7, 'rgba(180, 48, 6, 0.08)');
		limb.addColorStop(1, 'rgba(140, 32, 4, 0.28)');
		ctx.fillStyle = limb;
		ctx.beginPath();
		ctx.arc(x, y, radius, 0, Math.PI * 2);
		ctx.fill();
	}

	private drawPinLine(chart: Chart<'line'>): void {
		const locked = this.lockedBarIndex != null;
		const index = this.lockedBarIndex ?? this.tipIndex ?? this.pinnedIndex;
		if (index == null || !chart.chartArea || !chart.scales['x']) {
			return;
		}
		const x = chart.scales['x'].getPixelForValue(index);
		if (!Number.isFinite(x)) {
			return;
		}
		const { top, bottom } = chart.chartArea;
		const ctx = chart.ctx;
		ctx.save();
		ctx.beginPath();
		ctx.moveTo(x, top);
		ctx.lineTo(x, bottom);
		ctx.lineWidth = locked ? 2 : 1;
		ctx.strokeStyle = locked ? this.chartAccent : this.fade(this.chartInk, 0.55);
		if (!locked) {
			ctx.setLineDash([4, 3]);
		}
		ctx.stroke();
		ctx.restore();
	}

	private drawAxisValue(chart: Chart<'line'>): void {
		if (this.highlightedDataset == null || !chart.chartArea) {
			return;
		}
		const index = this.lockedBarIndex ?? this.tipIndex ?? this.pinnedIndex;
		const axisId = this.axisForDataset(this.highlightedDataset);
		const dataset = chart.data.datasets[this.highlightedDataset];
		const raw = dataset?.data?.[index ?? -1];
		const value = typeof raw === 'number' ? raw : null;
		const scale = axisId ? chart.scales[axisId] : undefined;
		const xScale = chart.scales['x'];
		if (index == null || value == null || !Number.isFinite(value) || !axisId || !scale || !xScale) {
			return;
		}
		const x = xScale.getPixelForValue(index);
		const y = scale.getPixelForValue(value);
		if (!Number.isFinite(x) || !Number.isFinite(y)) {
			return;
		}
		const color = this.datasetStyles[this.highlightedDataset]?.color || this.chartAccent;
		const text = this.formatDatasetValue(axisId === 'clock' ? 'clock' : axisId, value);
		const onLeft = axisId === 'clock';
		const axisX = onLeft ? chart.chartArea.left : chart.chartArea.right;
		const ctx = chart.ctx;
		ctx.save();
		ctx.beginPath();
		ctx.moveTo(x, y);
		ctx.lineTo(axisX, y);
		ctx.lineWidth = 1;
		ctx.strokeStyle = color;
		ctx.setLineDash([3, 3]);
		ctx.stroke();
		ctx.beginPath();
		ctx.arc(x, y, 4, 0, Math.PI * 2);
		ctx.fillStyle = color;
		ctx.fill();
		ctx.font = '700 11px sans-serif';
		const padX = 5;
		const padY = 3;
		const textWidth = ctx.measureText(text).width;
		const boxWidth = textWidth + padX * 2;
		const boxHeight = 16;
		const boxX = onLeft ? Math.max(2, axisX - boxWidth - 4) : Math.min(chart.width - boxWidth - 2, axisX + 4);
		const boxY = Math.max(chart.chartArea.top, Math.min(y - boxHeight / 2, chart.chartArea.bottom - boxHeight));
		ctx.fillStyle = color;
		ctx.fillRect(boxX, boxY, boxWidth, boxHeight);
		ctx.fillStyle = this.contrastInk(color);
		ctx.textAlign = 'left';
		ctx.textBaseline = 'middle';
		ctx.fillText(text, boxX + padX, boxY + boxHeight / 2);
		ctx.restore();
	}

	private minuteClock(minute: number): string {
		if (!Number.isFinite(minute)) {
			return '';
		}
		const total = Math.round(minute);
		const hours = Math.floor(total / 60);
		const minutes = Math.abs(total % 60);
		return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
	}

	private minuteClockSeconds(minute: number): string {
		if (!Number.isFinite(minute)) {
			return '';
		}
		const total = Math.round(minute * 60);
		const hours = Math.floor(total / 3600);
		const minutes = Math.floor((total % 3600) / 60);
		const seconds = Math.abs(total % 60);
		return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
	}

	private lengthAxisTick(minutes: number): string {
		return this.lengthTick(minutes);
	}

	private lengthTick(minutes: number): string {
		if (!Number.isFinite(minutes)) {
			return '';
		}
		const total = Math.round(minutes);
		const hours = Math.floor(total / 60);
		const rest = Math.abs(total % 60);
		return `${hours} h ${String(rest).padStart(2, '0')}`;
	}

	private lengthTickSeconds(minutes: number): string {
		if (!Number.isFinite(minutes)) {
			return '';
		}
		const total = Math.round(minutes * 60);
		const hours = Math.floor(total / 3600);
		const rest = Math.floor((total % 3600) / 60);
		const seconds = Math.abs(total % 60);
		return `${hours} h ${String(rest).padStart(2, '0')} mn ${String(seconds).padStart(2, '0')} s`;
	}

	private deltaTick(minutes: number): string {
		if (!Number.isFinite(minutes)) {
			return '';
		}
		const sign = minutes < 0 ? '−' : '+';
		const abs = Math.abs(minutes);
		const whole = Math.floor(abs);
		const seconds = Math.round((abs - whole) * 60);
		return `${sign}${whole} mn ${String(seconds).padStart(2, '0')} s`;
	}
}
