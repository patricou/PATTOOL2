import { CommonModule } from '@angular/common';
import { ChangeDetectorRef, Component, ElementRef, EventEmitter, HostListener, Input, OnChanges, OnDestroy, Output, SimpleChanges, ViewChild } from '@angular/core';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { BaseChartDirective } from 'ng2-charts';
import { Chart, ChartConfiguration, ChartOptions, Plugin, registerables } from 'chart.js';
import zoomPlugin from 'chartjs-plugin-zoom';
import { withMeteoChartZoom } from '../../meteo-france/meteo-france-chart.util';
import { ApiService, SunDayPoint, SunDaySeries } from '../../services/api.service';

Chart.register(...registerables);
Chart.register(zoomPlugin);

interface SunDayTipRow {
	label: string;
	value: string;
	color: string;
	max: boolean;
	datasetIndex: number;
}

interface SunDayDatasetStyle {
	color: string;
	width: number;
}

type SunDaySeriesKey = 'sunrise' | 'sunset' | 'day' | 'night' | 'delta';

@Component({
	selector: 'app-sun-day-chart-modal',
	standalone: true,
	imports: [CommonModule, TranslateModule, BaseChartDirective],
	templateUrl: './sun-day-chart-modal.component.html',
	styleUrls: ['./sun-day-chart-modal.component.css']
})
export class SunDayChartModalComponent implements OnChanges, OnDestroy {
	@Input() open = false;
	@Input() latitude: number | null = null;
	@Input() longitude: number | null = null;
	@Input() altitudeM: number | null = null;
	@Output() closed = new EventEmitter<void>();

	@ViewChild('sunOverlay') overlay?: ElementRef<HTMLElement>;
	@ViewChild('sunChart') chartBox?: ElementRef<HTMLElement>;
	@ViewChild(BaseChartDirective) chartDir?: BaseChartDirective;

	loading = false;
	error = '';
	fullscreen = false;
	chartData: ChartConfiguration<'line'>['data'] = { labels: [], datasets: [] };
	chartOptions: ChartOptions<'line'> = this.buildOptions();
	tipVisible = false;
	tipPinned = false;
	barLocked = false;
	tipDate = '';
	tipRows: SunDayTipRow[] = [];
	tipLeft = 0;
	tipTop = 0;
	tipDragging = false;

	private tipIndex: number | null = null;
	private pinnedIndex: number | null = null;
	private lockedBarIndex: number | null = null;
	private today = '';
	private highlightedDataset: number | null = null;
	private datasetStyles: SunDayDatasetStyle[] = [];
	private seriesMax: Record<SunDaySeriesKey, number | null> = {
		sunrise: null,
		sunset: null,
		day: null,
		night: null,
		delta: null
	};
	private readonly datasetSeries: SunDaySeriesKey[] = [
		'sunrise', 'sunrise', 'sunset', 'sunset', 'day', 'day', 'night', 'night', 'delta', 'delta'
	];
	private pointerStart: { x: number; y: number } | null = null;
	private tipMoved = false;
	private tipDrag: { dx: number; dy: number } | null = null;
	private readonly pinLinePlugin: Plugin<'line'> = {
		id: 'sunDayPinLine',
		afterDraw: (chart) => {
			this.drawPinLine(chart);
			this.drawAxisValue(chart);
		}
	};

	constructor(
		private readonly api: ApiService,
		private readonly translate: TranslateService,
		private readonly cdr: ChangeDetectorRef
	) {
		Chart.register(this.pinLinePlugin);
	}

	ngOnChanges(changes: SimpleChanges): void {
		if (changes['open'] && !this.open) {
			this.clearTip();
			void this.exitFullscreen();
		}
		if (this.open && (changes['open'] || changes['latitude'] || changes['longitude'] || changes['altitudeM'])) {
			this.load();
		}
	}

	ngOnDestroy(): void {
		Chart.unregister(this.pinLinePlugin);
		void this.exitFullscreen();
	}

	close(): void {
		this.clearTip();
		void this.exitFullscreen();
		this.closed.emit();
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
		this.revealIndex(index);
		if (this.pinnedIndex != null) {
			this.pinnedIndex = index;
		}
		this.lockBar(index);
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

	highlightCurve(datasetIndex: number | null): void {
		this.highlightedDataset = datasetIndex;
		this.applyHighlight();
	}

	onTipPointerDown(event: PointerEvent): void {
		if (event.button !== 0) {
			return;
		}
		if (event.target instanceof Element && event.target.closest('.sun-day-tip-pin')) {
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
		const rect = box.getBoundingClientRect();
		this.tipDrag = {
			dx: event.clientX - rect.left - this.tipLeft,
			dy: event.clientY - rect.top - this.tipTop
		};
		this.tipDragging = true;
	}

	onTipPointerMove(event: PointerEvent): void {
		if (!this.tipDrag) {
			return;
		}
		event.stopPropagation();
		this.moveTip(event);
	}

	onTipPointerUp(event: PointerEvent): void {
		if (!this.tipDrag) {
			return;
		}
		event.stopPropagation();
		this.tipDrag = null;
		this.tipDragging = false;
		this.cdr.detectChanges();
	}

	onTipRowLeave(event: MouseEvent): void {
		const next = event.relatedTarget;
		if (next instanceof Element && next.closest('.sun-day-tip-row')) {
			return;
		}
		this.highlightCurve(null);
	}

	onChartPointerMove(event: PointerEvent): void {
		if (this.fromTip(event) || this.lockedBarIndex != null) {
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
		if (this.lockedBarIndex != null) {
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
		if (this.lockedBarIndex != null) {
			this.chart()?.update('none');
		}
	}

	onChartViewChanged(): void {
		this.refreshPinnedTip();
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
		if (!this.open) {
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
		this.clearTip();
		if (this.latitude == null || this.longitude == null) {
			this.error = this.translate.instant('HOME.DASHBOARD.SUN_CHART_ERROR');
			return;
		}
		this.loading = true;
		this.error = '';
		const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Europe/Paris';
		this.api.getSunDaySeries(this.latitude, this.longitude, this.altitudeM, timeZone).subscribe({
			next: (series) => {
				this.today = series?.today || '';
				this.chartData = this.toChart(series);
				this.chartOptions = this.buildOptions();
				this.loading = false;
				setTimeout(() => this.goToToday(), 40);
			},
			error: () => {
				this.error = this.translate.instant('HOME.DASHBOARD.SUN_CHART_ERROR');
				this.loading = false;
			}
		});
	}

	private toChart(series: SunDaySeries): ChartConfiguration<'line'>['data'] {
		const points = series?.points || [];
		const labels = points.map((point) => point.date);
		const today = series?.today || '';
		const risePast = points.map((point) => (point.forecast ? null : point.sunriseMinute ?? null));
		const riseFuture = points.map((point, index) => this.futureValue(points, index, today, point.sunriseMinute ?? null));
		const setPast = points.map((point) => (point.forecast ? null : point.sunsetMinute ?? null));
		const setFuture = points.map((point, index) => this.futureValue(points, index, today, point.sunsetMinute ?? null));
		const deltaPast = points.map((point) => (point.forecast ? null : this.deltaMinutes(point)));
		const deltaFuture = points.map((point, index) => this.futureValue(points, index, today, this.deltaMinutes(point)));
		const dayPast = points.map((point) => (point.forecast ? null : this.lengthMinutes(point, 'day')));
		const dayFuture = points.map((point, index) => this.futureValue(points, index, today, this.lengthMinutes(point, 'day')));
		const nightPast = points.map((point) => (point.forecast ? null : this.lengthMinutes(point, 'night')));
		const nightFuture = points.map((point, index) => this.futureValue(points, index, today, this.lengthMinutes(point, 'night')));
		this.seriesMax = {
			sunrise: this.maxOf(points.map((point) => point.sunriseMinute ?? null)),
			sunset: this.maxOf(points.map((point) => point.sunsetMinute ?? null)),
			day: this.maxOf(points.map((point) => this.lengthMinutes(point, 'day'))),
			night: this.maxOf(points.map((point) => this.lengthMinutes(point, 'night'))),
			delta: this.maxOf(points.map((point) => this.deltaMinutes(point)))
		};
		const datasets = [
			this.line(this.translate.instant('HOME.DASHBOARD.SUN_CHART_SUNRISE'), risePast, '#ffd45a', 'clock', false, 'sunrise'),
			this.line(this.translate.instant('HOME.DASHBOARD.SUN_CHART_SUNRISE_FORECAST'), riseFuture, '#ffd45a', 'clock', true, 'sunrise'),
			this.line(this.translate.instant('HOME.DASHBOARD.SUN_CHART_SUNSET'), setPast, '#ff8a3d', 'clock', false, 'sunset'),
			this.line(this.translate.instant('HOME.DASHBOARD.SUN_CHART_SUNSET_FORECAST'), setFuture, '#ff8a3d', 'clock', true, 'sunset'),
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

	private buildOptions(): ChartOptions<'line'> {
		return withMeteoChartZoom<'line'>({
			responsive: true,
			maintainAspectRatio: false,
			interaction: { mode: 'index', intersect: false },
			plugins: {
				legend: {
					labels: { color: '#f4f1ea', boxWidth: 12 }
				},
				tooltip: {
					enabled: false
				}
			},
			scales: {
				x: {
					ticks: {
						color: '#d8d2c8',
						maxTicksLimit: 8,
						callback: (_value, index) => {
							const label = this.chartData.labels?.[index];
							return typeof label === 'string' ? label.slice(5) : '';
						}
					},
					grid: { color: 'rgba(244, 241, 234, 0.08)' }
				},
				clock: {
					type: 'linear',
					position: 'left',
					title: {
						display: true,
						text: this.translate.instant('HOME.DASHBOARD.SUN_CHART_CLOCK'),
						color: '#d8d2c8'
					},
					ticks: {
						color: '#d8d2c8',
						callback: (value) => this.minuteClock(Number(value))
					},
					grid: { color: 'rgba(244, 241, 234, 0.08)' }
				},
				length: {
					type: 'linear',
					position: 'right',
					title: {
						display: true,
						text: this.translate.instant('HOME.DASHBOARD.SUN_CHART_LENGTH'),
						color: '#d8d2c8'
					},
					ticks: {
						color: '#d8d2c8',
						callback: (value) => this.lengthAxisTick(Number(value))
					},
					grid: { drawOnChartArea: false }
				},
				delta: {
					type: 'linear',
					position: 'right',
					title: {
						display: true,
						text: this.translate.instant('HOME.DASHBOARD.SUN_CHART_DAY_DELTA'),
						color: '#d8d2c8'
					},
					ticks: {
						color: '#d8d2c8',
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
		this.showTip(index);
		this.chart()?.update('none');
	}

	private unlockBar(): void {
		this.lockedBarIndex = null;
		this.barLocked = false;
		this.chart()?.update('none');
		this.cdr.detectChanges();
	}

	private clearTip(): void {
		this.pinnedIndex = null;
		this.lockedBarIndex = null;
		this.barLocked = false;
		this.tipPinned = false;
		this.tipMoved = false;
		this.tipDrag = null;
		this.tipDragging = false;
		this.hideHoverTip();
	}

	private hideHoverTip(): void {
		this.tipVisible = false;
		this.tipIndex = null;
		this.tipRows = [];
		this.highlightCurve(null);
		this.cdr.detectChanges();
	}

	private showTip(index: number, event?: PointerEvent): void {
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
		this.tipDate = label;
		this.tipRows = rows;
		this.tipVisible = true;
		if (!keepPlace) {
			this.placeTip(index, event);
		}
		this.cdr.detectChanges();
		this.applyHighlight();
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
			return this.lengthTick(value);
		}
		return this.minuteClock(value);
	}

	private placeTip(index: number, event?: PointerEvent): void {
		const box = this.chartBox?.nativeElement;
		const chart = this.chart();
		if (!box || !chart) {
			return;
		}
		const width = box.clientWidth;
		const height = box.clientHeight;
		const tipWidth = 248;
		const tipHeight = Math.min(height - 12, 28 + this.tipRows.length * 18);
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
		const tipWidth = 248;
		const tipHeight = Math.min(box.clientHeight - 12, 28 + this.tipRows.length * 18);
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
			: this.datasetStyles[this.highlightedDataset]?.color || '#ffd45a';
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
			const tone = highlighted ? (color || '#ffd45a') : (dimmed ? 'rgba(216, 210, 200, 0.28)' : '#d8d2c8');
			scale.ticks = { ...(scale.ticks || {}), color: tone };
			if (scale.title) {
				scale.title.color = tone;
			}
			scale.border = { ...(scale.border || {}), color: highlighted ? tone : 'rgba(244, 241, 234, 0.22)' };
			if (id === 'clock') {
				scale.grid = {
					...(scale.grid || {}),
					color: highlighted ? this.fade(tone, 0.28) : 'rgba(244, 241, 234, 0.08)'
				};
			}
		}
	}

	private axisForDataset(index: number): 'clock' | 'length' | 'delta' | null {
		const axis = this.chartData.datasets?.[index]?.yAxisID;
		return axis === 'clock' || axis === 'length' || axis === 'delta' ? axis : null;
	}

	private fade(color: string, alpha: number): string {
		const hex = color.replace('#', '');
		if (hex.length !== 6) {
			return color;
		}
		const red = Number.parseInt(hex.slice(0, 2), 16);
		const green = Number.parseInt(hex.slice(2, 4), 16);
		const blue = Number.parseInt(hex.slice(4, 6), 16);
		return `rgba(${red}, ${green}, ${blue}, ${alpha})`;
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
		ctx.strokeStyle = locked ? 'rgba(255, 212, 90, 0.95)' : 'rgba(244, 241, 234, 0.55)';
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
		const color = this.datasetStyles[this.highlightedDataset]?.color || '#ffd45a';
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
		ctx.fillStyle = '#1c1612';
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
