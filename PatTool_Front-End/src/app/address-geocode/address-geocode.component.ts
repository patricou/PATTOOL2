import { Component, ViewChild, NgZone, ChangeDetectorRef, OnInit, OnDestroy } from '@angular/core';
import { Router } from '@angular/router';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { NavigationButtonsModule } from '../shared/navigation-buttons/navigation-buttons.module';
import { TraceViewerModalComponent } from '../shared/trace-viewer-modal/trace-viewer-modal.component';
import { AirQualityPanelComponent } from '../shared/air-quality-panel/air-quality-panel.component';
import { ApiService } from '../services/api.service';
import { MondeSkinPickerComponent } from '../shared/monde-skin-picker.component';
import { MondeSkinController } from '../shared/monde-skin.controller';
import { MONDE_SKIN_HOST } from '../shared/monde-skin-host';

export interface GeocodeResult {
	lat: number;
	lon: number;
	displayName: string;
	address?: Record<string, string>;
}

@Component({
	selector: 'app-address-geocode',
	templateUrl: './address-geocode.component.html',
	styleUrls: ['./address-geocode.component.css'],
  host: { ...MONDE_SKIN_HOST, class: 'pat-skin-host pat-family-monde' },
	standalone: true,
	imports: [MondeSkinPickerComponent, 
		CommonModule,
		FormsModule,
		TranslateModule,
		NavigationButtonsModule,
		TraceViewerModalComponent,
		AirQualityPanelComponent
	]
})
export class AddressGeocodeComponent implements OnInit, OnDestroy {
  readonly skin = new MondeSkinController();


	private static readonly GLOBE_NAV_LEAFLET_ZOOM = 13;

	@ViewChild(TraceViewerModalComponent) traceViewerModalComponent?: TraceViewerModalComponent;

	addressQuery: string = '';
	results: GeocodeResult[] = [];
	selectedResult: GeocodeResult | null = null;
	isLoading: boolean = false;
	errorMessage: string = '';

	// Reverse: GPS → Address
	coordinatesInput: string = '';
	reverseAddressResult: string = '';
	reverseAddressParts: Record<string, string> | null = null;
	reverseLat: number | null = null;
	reverseLon: number | null = null;
	reverseAltitudes: Array<{ altitude: number; source: string; sourceDescription?: string }> = [];
	reverseAltitudeLoading: boolean = false;
	reverseAltitudeError: boolean = false;
	isLoadingReverse: boolean = false;
	errorMessageReverse: string = '';
	isLoadingMyPosition: boolean = false;

	// Ma Position block (dedicated state)
	myPositionAddress: string = '';
	myPositionAddressParts: Record<string, string> | null = null;
	myPositionLat: number | null = null;
	myPositionLon: number | null = null;
	myPositionAltitudes: Array<{ altitude: number; source: string; sourceDescription?: string }> = [];
	myPositionAltitudeLoading: boolean = false;
	myPositionAltitudeError: boolean = false;
	errorMessageMyPosition: string = '';
	copyFeedbackMyPosition: string = '';

	// Altitude for selected address result (from search) – all sources
	selectedAltitudes: Array<{ altitude: number; source: string; sourceDescription?: string }> = [];
	selectedAltitudeLoading: boolean = false;
	selectedAltitudeError: boolean = false;

	copyFeedback: string = '';
	copyFeedbackReverse: string = '';
	private mapTarget: 'my' | 'selected' | 'reverse' = 'my';

	constructor(
		private readonly translateService: TranslateService,
		private readonly apiService: ApiService,
		private readonly ngZone: NgZone,
		private readonly cdr: ChangeDetectorRef,
		private readonly router: Router
	) {}

	/** Open Earth globe centered on the point (`?lat=&lon=&z=&autoRotate=0`, same convention as trace viewer). */
	openPositionOnGlobe(lat: number, lon: number, leafletZoom = AddressGeocodeComponent.GLOBE_NAV_LEAFLET_ZOOM): void {
		if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
			return;
		}
		void this.router.navigate(['tools', 'world-globe'], {
			queryParams: {
				lat: Math.round(lat * 1e7) / 1e7,
				lon: Math.round(lon * 1e7) / 1e7,
				z: Math.round(leafletZoom * 100) / 100,
				autoRotate: '0'
			}
		});
	}

	showMyPositionOnGlobe(): void {
		if (this.myPositionLat == null || this.myPositionLon == null) {
			return;
		}
		this.openPositionOnGlobe(this.myPositionLat, this.myPositionLon);
	}

	showSelectedResultOnGlobe(): void {
		if (!this.selectedResult) {
			this.errorMessage = this.translateService.instant('ADDRESS_GEOCODE.SELECT_BEFORE_GLOBE');
			return;
		}
		this.errorMessage = '';
		this.openPositionOnGlobe(this.selectedResult.lat, this.selectedResult.lon);
	}

	showReverseCoordinatesOnGlobe(): void {
		if (this.reverseLat == null || this.reverseLon == null) {
			return;
		}
		this.openPositionOnGlobe(this.reverseLat, this.reverseLon);
	}

	ngOnDestroy(): void {
		this.skin.stop();
	}

	ngOnInit(): void {
    this.skin.start();
		// Récupérer la position automatiquement à l'arrivée sur la page (le bouton "Ma position" reste disponible pour rafraîchir)
		this.getMyPosition();
	}

	/**
	 * Geocode address via backend (Nominatim).
	 */
	searchAddress(): void {
		// Dismiss keyboard on mobile so results are visible
		(document.activeElement as HTMLElement)?.blur();
		const query = this.addressQuery?.trim();
		if (!query) {
			this.errorMessage = this.translateService.instant('ADDRESS_GEOCODE.ADDRESS_REQUIRED');
			this.results = [];
			this.selectedResult = null;
			this.selectedAltitudes = [];
			return;
		}
		this.errorMessage = '';
		this.selectedResult = null;
		this.selectedAltitudes = [];
		this.selectedAltitudeError = false;
		this.isLoading = true;
		this.apiService.geocodeSearch(query).subscribe({
			next: (data: any[]) => {
				this.results = (data || []).map((item: any) => ({
					lat: typeof item.lat === 'number' ? item.lat : parseFloat(item.lat) || 0,
					lon: typeof item.lon === 'number' ? item.lon : parseFloat(item.lon) || 0,
					displayName: item.displayName || item.display_name || '',
					address: item.address || {}
				}));
				if (this.results.length === 0) {
					this.errorMessage = this.translateService.instant('ADDRESS_GEOCODE.NO_RESULTS');
				} else if (this.results.length === 1) {
					// Un seul résultat : le sélectionner pour charger l'altitude
					this.selectResult(this.results[0]);
				}
				this.cdr.detectChanges();
			},
			error: (err) => {
				this.errorMessage = this.translateService.instant('ADDRESS_GEOCODE.ERROR') + ': ' + (err?.message || String(err));
				this.results = [];
				this.cdr.detectChanges();
			},
			complete: () => {
				this.isLoading = false;
				this.cdr.detectChanges();
			}
		});
	}

	selectResult(result: GeocodeResult): void {
		this.selectedResult = result;
		this.errorMessage = '';
		this.selectedAltitudes = [];
		this.selectedAltitudeError = false;
		this.selectedAltitudeLoading = true;
		this.apiService.getAllAltitudes(result.lat, result.lon).subscribe({
			next: (data: any) => {
				const list = data?.altitudes;
				if (list && Array.isArray(list)) {
					this.selectedAltitudes = list
						.filter((a: any) => a != null && a.altitude != null)
						.map((a: any) => ({
							altitude: typeof a.altitude === 'number' ? a.altitude : parseFloat(a.altitude),
							source: a.source || '',
							sourceDescription: a.sourceDescription
						}));
				}
				this.selectedAltitudeError = false;
				this.cdr.detectChanges();
			},
			error: () => {
				this.selectedAltitudes = [];
				this.selectedAltitudeError = true;
				this.cdr.detectChanges();
			},
			complete: () => {
				this.selectedAltitudeLoading = false;
				this.cdr.detectChanges();
			}
		});
	}

	getAltitudeSourceDescription(source: string): string {
		switch (source) {
			case 'mobile_device':
				return this.translateService.instant('API.ALTITUDE_FROM_MOBILE');
			case 'nominatim':
				return this.translateService.instant('API.ALTITUDE_FROM_NOMINATIM');
			case 'openelevation':
				return this.translateService.instant('API.ALTITUDE_FROM_OPENELEVATION');
			default:
				return source;
		}
	}

	showOnMap(): void {
		if (!this.selectedResult || !this.traceViewerModalComponent) {
			if (!this.selectedResult) {
				this.errorMessage = this.translateService.instant('ADDRESS_GEOCODE.SELECT_FIRST');
			}
			return;
		}
		const { lat, lon, displayName } = this.selectedResult;
		this.mapTarget = 'selected';
		this.traceViewerModalComponent.openAtLocation(lat, lon, displayName, undefined, true, true, { selectionHintMs: 3000 });
	}

	showFirstResultOnMap(): void {
		if (this.results.length === 0) {
			this.errorMessage = this.translateService.instant('ADDRESS_GEOCODE.NO_RESULTS');
			return;
		}
		const first = this.results[0];
		this.selectedResult = first;
		this.showOnMap();
	}

	/** Mobile: trigger search on first tap (touchend) so keyboard dismiss doesn't consume the tap. */
	onSearchAddressTouch(event: TouchEvent): void {
		if (this.isLoading) return;
		event.preventDefault();
		this.searchAddress();
	}

	/** Mobile: trigger reverse geocode on first tap (touchend). */
	onGetAddressTouch(event: TouchEvent): void {
		if (this.isLoadingReverse) return;
		event.preventDefault();
		this.getAddressFromCoordinates();
	}

	/**
	 * Parse coordinates from input: "lat, lon" or "lat lon" or "lat,lon".
	 */
	private parseCoordinatesInput(input: string): { lat: number; lon: number } | null {
		const trimmed = input.trim().replace(/,/g, ' ').replace(/\s+/g, ' ');
		const parts = trimmed.split(' ').filter(p => p.length > 0);
		if (parts.length < 2) return null;
		const lat = parseFloat(parts[0]);
		const lon = parseFloat(parts[1]);
		if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
		if (lat < -90 || lat > 90 || lon < -180 || lon > 180) return null;
		return { lat, lon };
	}

	/**
	 * Reverse geocode: get address from GPS coordinates via backend (Nominatim).
	 * @param deviceAlt Optional altitude from device GPS (e.g. from "Ma position") to include in altitude sources.
	 */
	getAddressFromCoordinates(deviceAlt?: number | null): void {
		// Dismiss keyboard on mobile so result is visible
		(document.activeElement as HTMLElement)?.blur();
		const parsed = this.parseCoordinatesInput(this.coordinatesInput);
		if (!parsed) {
			this.errorMessageReverse = this.translateService.instant('ADDRESS_GEOCODE.INVALID_COORDINATES');
			this.reverseAddressResult = '';
			this.reverseLat = null;
			this.reverseLon = null;
			this.reverseAltitudes = [];
			return;
		}
		this.errorMessageReverse = '';
		this.reverseAltitudes = [];
		this.reverseAltitudeError = false;
		this.isLoadingReverse = true;
		const { lat, lon } = parsed;
		this.apiService.geocodeReverse(lat, lon).subscribe({
			next: (data) => {
				this.reverseLat = data.lat ?? lat;
				this.reverseLon = data.lon ?? lon;
				this.reverseAddressResult = (data?.displayName ?? data?.display_name ?? '')?.trim() || this.translateService.instant('ADDRESS_GEOCODE.ADDRESS_NOT_FOUND');
				this.reverseAddressParts = data?.address && typeof data.address === 'object' ? data.address : null;
				this.fetchReverseAltitude(lat, lon, deviceAlt);
				this.cdr.detectChanges();
			},
			error: (err) => {
				this.errorMessageReverse = this.translateService.instant('ADDRESS_GEOCODE.ERROR') + ': ' + (err?.message || String(err));
				this.reverseAddressResult = '';
				this.reverseLat = null;
				this.reverseLon = null;
				this.reverseAltitudes = [];
				this.reverseAltitudeError = false;
				this.cdr.detectChanges();
			},
			complete: () => {
				this.isLoadingReverse = false;
				this.cdr.detectChanges();
			}
		});
	}

	/** Fetch altitudes for reverse result (coordinates → address) and set reverseAltitudes. */
	private fetchReverseAltitude(lat: number, lon: number, altFromDevice?: number | null): void {
		this.reverseAltitudeLoading = true;
		this.reverseAltitudes = [];
		this.apiService.getAllAltitudes(lat, lon, altFromDevice ?? undefined).subscribe({
			next: (data: any) => {
				const list = data?.altitudes;
				if (list && Array.isArray(list)) {
					this.reverseAltitudes = list
						.filter((a: any) => a != null && a.altitude != null)
						.map((a: any) => ({
							altitude: typeof a.altitude === 'number' ? a.altitude : parseFloat(a.altitude),
							source: a.source || '',
							sourceDescription: a.sourceDescription
						}));
				}
				this.reverseAltitudeError = false;
				this.cdr.detectChanges();
			},
			error: () => {
				this.reverseAltitudes = [];
				this.reverseAltitudeError = true;
				this.cdr.detectChanges();
			},
			complete: () => {
				this.reverseAltitudeLoading = false;
				this.cdr.detectChanges();
			}
		});
	}

	showReverseOnMap(): void {
		if (this.reverseLat == null || this.reverseLon == null || !this.traceViewerModalComponent) return;
		const label = this.reverseAddressResult || `${this.reverseLat.toFixed(6)}, ${this.reverseLon.toFixed(6)}`;
		this.mapTarget = 'reverse';
		this.traceViewerModalComponent.openAtLocation(this.reverseLat, this.reverseLon, label, undefined, true, true, { selectionHintMs: 3000 });
	}

	/** Copy text to clipboard; returns true on success. */
	private async copyToClipboard(text: string): Promise<boolean> {
		if (!text?.trim()) return false;
		try {
			await navigator.clipboard.writeText(text.trim());
			return true;
		} catch {
			return false;
		}
	}

	/** Copy selected result coordinates to clipboard (lat, lon). */
	async copySelectedCoordinates(): Promise<void> {
		if (!this.selectedResult) return;
		const text = `${this.selectedResult.lat.toFixed(6)}, ${this.selectedResult.lon.toFixed(6)}`;
		const ok = await this.copyToClipboard(text);
		this.copyFeedback = ok ? this.translateService.instant('ADDRESS_GEOCODE.COPIED') : '';
		if (ok) setTimeout(() => { this.copyFeedback = ''; }, 2000);
	}

	/** Copy selected result address to clipboard. */
	async copySelectedAddress(): Promise<void> {
		if (!this.selectedResult?.displayName) return;
		const ok = await this.copyToClipboard(this.selectedResult.displayName);
		this.copyFeedback = ok ? this.translateService.instant('ADDRESS_GEOCODE.COPIED') : '';
		if (ok) setTimeout(() => { this.copyFeedback = ''; }, 2000);
	}

	/** Copy reverse result coordinates to clipboard (lat, lon). */
	async copyReverseCoordinates(): Promise<void> {
		if (this.reverseLat == null || this.reverseLon == null) return;
		const text = `${this.reverseLat.toFixed(6)}, ${this.reverseLon.toFixed(6)}`;
		const ok = await this.copyToClipboard(text);
		this.copyFeedbackReverse = ok ? this.translateService.instant('ADDRESS_GEOCODE.COPIED') : '';
		if (ok) setTimeout(() => { this.copyFeedbackReverse = ''; }, 2000);
	}

	/** Copy reverse result address to clipboard. */
	async copyReverseAddress(): Promise<void> {
		if (!this.reverseAddressResult?.trim()) return;
		const ok = await this.copyToClipboard(this.reverseAddressResult);
		this.copyFeedbackReverse = ok ? this.translateService.instant('ADDRESS_GEOCODE.COPIED') : '';
		if (ok) setTimeout(() => { this.copyFeedbackReverse = ''; }, 2000);
	}

	/**
	 * Get current GPS position via browser Geolocation API, fill coordinates and fetch address.
	 */
	getMyPosition(): void {
		if (!navigator.geolocation) {
			this.errorMessageMyPosition = this.translateService.instant('ADDRESS_GEOCODE.GEOLOCATION_NOT_SUPPORTED');
			return;
		}
		if (this.isLoadingMyPosition) {
			return;
		}
		this.errorMessageMyPosition = '';
		this.myPositionAddress = '';
		this.myPositionLat = null;
		this.myPositionLon = null;
		this.myPositionAltitudes = [];
		this.myPositionAltitudeError = false;
		this.isLoadingMyPosition = true;
		this.cdr.detectChanges();
		navigator.geolocation.getCurrentPosition(
			(position) => {
				this.ngZone.run(() => {
					const lat = position.coords.latitude;
					const lon = position.coords.longitude;
					const alt = position.coords.altitude != null && !isNaN(position.coords.altitude) ? position.coords.altitude : undefined;
					this.isLoadingMyPosition = false;
					this.fetchMyPositionAddressAndAltitude(lat, lon, alt);
					this.cdr.detectChanges();
				});
			},
			(err) => {
				this.ngZone.run(() => {
					this.isLoadingMyPosition = false;
					this.errorMessageMyPosition = this.translateService.instant('ADDRESS_GEOCODE.ERROR_GETTING_LOCATION') + ': ' + (err.message || err.code || '');
					this.cdr.detectChanges();
				});
			},
			{ enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 }
		);
	}

	/** Fetch address and altitude for "Ma Position" and fill myPosition* state. */
	private fetchMyPositionAddressAndAltitude(lat: number, lon: number, altFromDevice?: number): void {
		this.myPositionLat = lat;
		this.myPositionLon = lon;
		this.myPositionAltitudeLoading = true;
		this.myPositionAltitudes = [];
		const isCoordinatesOnly = (s: string) => /^-?\d+\.?\d*,\s*-?\d+\.?\d*$/.test((s || '').trim());
		this.apiService.geocodeReverse(lat, lon).subscribe({
			next: (data) => {
				const newAddress = (data?.displayName ?? data?.display_name ?? '')?.trim() || this.translateService.instant('ADDRESS_GEOCODE.ADDRESS_NOT_FOUND');
				const isNewRealAddress = newAddress.length > 0 && !isCoordinatesOnly(newAddress) && newAddress !== this.translateService.instant('ADDRESS_GEOCODE.ADDRESS_NOT_FOUND');
				const currentIsReal = this.myPositionAddress.length > 0 && !isCoordinatesOnly(this.myPositionAddress) && this.myPositionAddress !== this.translateService.instant('ADDRESS_GEOCODE.ADDRESS_NOT_FOUND');
				if (isNewRealAddress || !currentIsReal) {
					this.myPositionAddress = newAddress;
					this.myPositionAddressParts = data?.address && typeof data.address === 'object' ? data.address : null;
				}
				this.cdr.detectChanges();
			},
			error: () => {
				if (!this.myPositionAddress || isCoordinatesOnly(this.myPositionAddress) || this.myPositionAddress === this.translateService.instant('ADDRESS_GEOCODE.ADDRESS_NOT_FOUND')) {
					this.myPositionAddress = this.translateService.instant('ADDRESS_GEOCODE.ADDRESS_NOT_FOUND');
				}
				this.cdr.detectChanges();
			}
		});
		this.apiService.getAllAltitudes(lat, lon, altFromDevice ?? undefined).subscribe({
			next: (data: any) => {
				const list = data?.altitudes;
				if (list && Array.isArray(list)) {
					this.myPositionAltitudes = list
						.filter((a: any) => a != null && a.altitude != null)
						.map((a: any) => ({
							altitude: typeof a.altitude === 'number' ? a.altitude : parseFloat(a.altitude),
							source: a.source || '',
							sourceDescription: a.sourceDescription
						}));
				}
				this.myPositionAltitudeError = false;
				this.cdr.detectChanges();
			},
			error: () => {
				this.myPositionAltitudes = [];
				this.myPositionAltitudeError = true;
				this.cdr.detectChanges();
			},
			complete: () => {
				this.myPositionAltitudeLoading = false;
				this.cdr.detectChanges();
			}
		});
	}

	onMapLocationSelected(location: { lat: number; lng: number; alt?: number | null }): void {
		const lat = location.lat;
		const lon = location.lng;
		if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
			return;
		}
		if (this.mapTarget === 'selected') {
			this.applySelectedMapPoint(lat, lon);
			return;
		}
		if (this.mapTarget === 'reverse') {
			this.applyReverseMapPoint(lat, lon);
			return;
		}
		this.myPositionAddress = '';
		this.myPositionAddressParts = null;
		this.fetchMyPositionAddressAndAltitude(lat, lon, location.alt ?? undefined);
		this.cdr.detectChanges();
	}

	private applySelectedMapPoint(lat: number, lon: number): void {
		this.selectedResult = {
			lat,
			lon,
			displayName: `${lat.toFixed(6)}, ${lon.toFixed(6)}`
		};
		this.selectResult(this.selectedResult);
		this.apiService.geocodeReverse(lat, lon).subscribe({
			next: (data) => {
				const address = (data?.displayName ?? data?.display_name ?? '')?.trim();
				if (address && this.selectedResult) {
					this.selectedResult = {
						...this.selectedResult,
						displayName: address,
						address: data?.address && typeof data.address === 'object' ? data.address : this.selectedResult.address
					};
				}
				this.cdr.detectChanges();
			},
			error: () => this.cdr.detectChanges()
		});
	}

	private applyReverseMapPoint(lat: number, lon: number): void {
		this.reverseLat = lat;
		this.reverseLon = lon;
		this.coordinatesInput = `${lat.toFixed(6)}, ${lon.toFixed(6)}`;
		this.getAddressFromCoordinates();
	}

	showMyPositionOnMap(): void {
		if (this.myPositionLat == null || this.myPositionLon == null || !this.traceViewerModalComponent) return;
		const label = this.myPositionAddress || `${this.myPositionLat.toFixed(6)}, ${this.myPositionLon.toFixed(6)}`;
		this.mapTarget = 'my';
		this.traceViewerModalComponent.openAtLocation(this.myPositionLat, this.myPositionLon, label, undefined, true, true, { selectionHintMs: 3000 });
	}

	async copyMyPositionCoordinates(): Promise<void> {
		if (this.myPositionLat == null || this.myPositionLon == null) return;
		const text = `${this.myPositionLat.toFixed(6)}, ${this.myPositionLon.toFixed(6)}`;
		const ok = await this.copyToClipboard(text);
		this.copyFeedbackMyPosition = ok ? this.translateService.instant('ADDRESS_GEOCODE.COPIED') : '';
		if (ok) setTimeout(() => { this.copyFeedbackMyPosition = ''; }, 2000);
	}

	async copyMyPositionAddress(): Promise<void> {
		if (!this.myPositionAddress?.trim()) return;
		const ok = await this.copyToClipboard(this.myPositionAddress);
		this.copyFeedbackMyPosition = ok ? this.translateService.instant('ADDRESS_GEOCODE.COPIED') : '';
		if (ok) setTimeout(() => { this.copyFeedbackMyPosition = ''; }, 2000);
	}

	/**
	 * Share position (like Position/météo): Web Share API or open WhatsApp with pre-filled message.
	 */
	private sharePosition(lat: number, lon: number, altitude: number | null, _label?: string): void {
		const latStr = lat.toFixed(6);
		const lonStr = lon.toFixed(6);
		const altStr = altitude !== null ? `, ${altitude.toFixed(1)}m` : '';
		const positionText = `${latStr}, ${lonStr}${altStr}`;
		const googleMapsUrl = `https://www.google.com/maps?q=${latStr},${lonStr}`;
		let shareText = `${this.translateService.instant('API.POSITION')}: ${positionText}\n${this.translateService.instant('API.VIEW_ON_MAPS')}: ${googleMapsUrl}`;
		if (altitude !== null) {
			shareText += `\n${this.translateService.instant('API.ALTITUDE')}: ${altitude.toFixed(1)} m`;
		}
		if (navigator.share) {
			navigator.share({
				title: this.translateService.instant('API.SHARE_POSITION'),
				text: shareText,
				url: googleMapsUrl
			}).catch((err) => {
				if (err?.name !== 'AbortError') {
					this.openWhatsAppShare(shareText);
				}
			});
		} else {
			this.openWhatsAppShare(shareText);
		}
	}

	private openWhatsAppShare(shareText: string): void {
		const encoded = encodeURIComponent(shareText);
		window.open(`https://wa.me/?text=${encoded}`, '_blank');
	}

	shareMyPosition(): void {
		if (this.myPositionLat == null || this.myPositionLon == null) return;
		const alt = this.myPositionAltitudes?.length > 0 ? this.myPositionAltitudes[0].altitude : null;
		this.sharePosition(this.myPositionLat, this.myPositionLon, alt);
	}

	shareSelectedPosition(): void {
		if (!this.selectedResult) return;
		const alt = this.selectedAltitudes?.length > 0 ? this.selectedAltitudes[0].altitude : null;
		this.sharePosition(this.selectedResult.lat, this.selectedResult.lon, alt);
	}

	shareReversePosition(): void {
		if (this.reverseLat == null || this.reverseLon == null) return;
		const alt = this.reverseAltitudes?.length > 0 ? this.reverseAltitudes[0].altitude : null;
		this.sharePosition(this.reverseLat, this.reverseLon, alt);
	}
}
