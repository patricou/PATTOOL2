import { MEDIA_SKIN_IDS, MediaSkinId, readMediaSkin, writeMediaSkin, mediaSkinAfterAccountLoad } from '../services/media-skin';
import { ApiService } from '../services/api.service';
import { catchError } from 'rxjs/operators';
import { Component, HostListener, OnInit, OnDestroy, ChangeDetectorRef, NgZone, TemplateRef, ViewChild } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { NgbModal, NgbModalRef, NgbModule } from '@ng-bootstrap/ng-bootstrap';
import { Subscription, of } from 'rxjs';
import { NavigationButtonsModule } from '../shared/navigation-buttons/navigation-buttons.module';
import { KeycloakService } from '../keycloak/keycloak.service';
import { LocalNetworkService } from '../services/local-network.service';
import { IotProxyService } from '../services/iot-proxy.service';
import { IotProxyTarget } from '../model/iot-proxy-target';
import { MembersService } from '../services/members.service';
import { Member } from '../model/member';
import type { VisibleWifiPayload } from '../model/wifi-visible.types';
import {
  CapacitorWifiScanService,
  type PhoneWifiFrontendMode,
  type PhoneWifiScanOutcome,
} from '../services/capacitor-wifi-scan.service';

/** Estimates from the Browser Network Information API (no neighbouring SSIDs). */
export interface WifiBrowserHints {
  hasNetworkInformationApi: boolean;
  effectiveType?: string;
  downlinkMbps?: number;
  rttMs?: number;
  saveData?: boolean;
  /** Deprecated field; surfaced by some browsers. */
  legacyLinkType?: string;
  downlinkMaxMbps?: number;
  collectedAtIso: string;
  online?: boolean;
  secureContext?: boolean;
}

/** Subset of Navigator.connection — some TS lib setups omit DOM `NetworkInformation`. */
interface NavigatorConnectionLike extends EventTarget {
  effectiveType?: string;
  downlink?: number;
  rtt?: number;
  saveData?: boolean;
  type?: string;
  downlinkMax?: number;
}

export interface NetworkDevice {
  ipAddress: string;
  hostname?: string;
  macAddress?: string;
  macAddressSource?: 'mongodb' | 'arp' | 'local';
  macAddressARP?: string;
  macAddressMongoDB?: string;
  macAddressConflict?: boolean;
  vendor?: string;
  os?: string;
  deviceType?: string;
  openPorts?: number[];
  services?: { [port: number]: ServiceInfo };
  vulnerabilities?: Vulnerability[];
  status: 'online' | 'offline' | 'unknown';
  lastSeen?: Date;
  webInterface?: boolean;
  webUrl?: string;
  databaseServer?: string;
  fileSharing?: boolean;
  remoteAccess?: string;
  sshAvailable?: boolean;
}

export interface ServiceInfo {
  port: number;
  service: string;
  status: string;
  banner?: string;
  version?: string;
  server?: string;
  poweredBy?: string;
  contentType?: string;
}

export interface Vulnerability {
  type: string;
  severity: 'critical' | 'high' | 'medium' | 'low' | 'info';
  description: string;
  port?: number;
  service?: string;
  recommendations?: string[];
}

@Component({
  selector: 'app-local-network',
  templateUrl: './local-network.component.html',
  styleUrls: ['./local-network.component.css'],
  standalone: true,
  imports: [CommonModule, FormsModule, TranslateModule, NavigationButtonsModule, NgbModule],
  host: {
    class: 'pat-skin-host pat-family-maison',
    '[class.radio-skin--classic]': 'radioSkin === "classic"',
    '[class.radio-skin--artdeco]': 'radioSkin === "artdeco"',
    '[class.radio-skin--synthwave]': 'radioSkin === "synthwave"',
    '[class.radio-skin--spaceage]': 'radioSkin === "spaceage"',
    '[class.radio-skin--military]': 'radioSkin === "military"',
    '[class.radio-skin--steampunk]': 'radioSkin === "steampunk"',
    '[class.radio-skin--aurora]': 'radioSkin === "aurora"',
    '[class.radio-skin--aurorose]': 'radioSkin === "aurorose"',
    '[class.radio-skin--aurazur]': 'radioSkin === "aurazur"',
    '[class.radio-skin--auraube]': 'radioSkin === "auraube"',
    '[class.radio-skin--noir]': 'radioSkin === "noir"',
    '[class.radio-skin--bamboo]': 'radioSkin === "bamboo"',
    '[class.radio-skin--porcelain]': 'radioSkin === "porcelain"',
    '[class.radio-skin--carbon]': 'radioSkin === "carbon"',
    '[class.radio-skin--candy]': 'radioSkin === "candy"',
    '[class.radio-skin--espace]': 'radioSkin === "espace"',
    '[class.radio-skin--jazz]': 'radioSkin === "jazz"',
    '[class.radio-skin--sakura]': 'radioSkin === "sakura"',
    '[class.radio-skin--dune]': 'radioSkin === "dune"',
    '[class.radio-skin--lagoon]': 'radioSkin === "lagoon"',
    '[class.radio-skin--ember]': 'radioSkin === "ember"',
    '[class.radio-skin--atelier]': 'radioSkin === "atelier"',
    '[class.radio-skin--glacier]': 'radioSkin === "glacier"',
    '[class.radio-skin--encre]': 'radioSkin === "encre"',
    '[class.radio-skin--chaux]': 'radioSkin === "chaux"',
    '[class.radio-skin--abysse]': 'radioSkin === "abysse"',
    '[class.radio-skin--kanizsa]': 'radioSkin === "kanizsa"',
    '[class.radio-skin--cafewall]': 'radioSkin === "cafewall"',
    '[class.radio-skin--penrose]': 'radioSkin === "penrose"',
    '[class.radio-skin--scintille]': 'radioSkin === "scintille"',
    '[class.radio-skin--barber]': 'radioSkin === "barber"',
    '[class.radio-skin--ebbinghaus]': 'radioSkin === "ebbinghaus"',
    '[class.radio-skin--zollner]': 'radioSkin === "zollner"',
    '[class.radio-skin--necker]': 'radioSkin === "necker"',
    '[class.radio-skin--ouchi]': 'radioSkin === "ouchi"',
    '[class.radio-skin--ehrenstein]': 'radioSkin === "ehrenstein"',
    '[class.radio-skin--safran]': 'radioSkin === "safran"',
    '[class.radio-skin--matcha]': 'radioSkin === "matcha"',
    '[class.radio-skin--grenat]': 'radioSkin === "grenat"',
    '[class.radio-skin--citron]': 'radioSkin === "citron"',
    '[class.radio-skin--patine]': 'radioSkin === "patine"',
    '[class.radio-skin--lavande]': 'radioSkin === "lavande"',
    '[class.radio-skin--corail]': 'radioSkin === "corail"',
    '[class.radio-skin--iris]': 'radioSkin === "iris"',
    '[class.radio-skin--miel]': 'radioSkin === "miel"',
    '[class.radio-skin--pistache]': 'radioSkin === "pistache"',
    '[class.radio-skin--standard]': 'radioSkin === "standard"',
    '[class.radio-skin--standard2]': 'radioSkin === "standard2"'
  }
})
export class LocalNetworkComponent implements OnInit, OnDestroy {

  radioSkin: MediaSkinId = readMediaSkin() ?? 'classic';
  skinMenuOpen = false;
  readonly illusionSkins: readonly MediaSkinId[] = [
    'kanizsa', 'cafewall', 'penrose', 'scintille', 'barber',
    'ebbinghaus', 'zollner', 'necker', 'ouchi', 'ehrenstein'
  ];
  readonly sceneSkins: readonly MediaSkinId[] = ['atelier', 'glacier', 'encre', 'chaux', 'abysse'];
  readonly standardSkins = ['standard', 'standard2'] as const;
  private skinChosen = false;
  private skinLoadSub?: Subscription;

  user: Member = this.membersService.getUser();

  devices: NetworkDevice[] = [];
  /** IoT LAN proxies — match device IP/host to upstream for open / create actions. */
  proxyTargets: IotProxyTarget[] = [];
  isLoading: boolean = false;
  isScanning: boolean = false;
  scanProgress: number = 0;
  scanProgressText: string = '0%';
  /** English narration of scan phases (SSE + coarse client summary). */
  scanActivityEnglish: string = '';
  /** English counters: addresses examined vs responding hosts so far. */
  scanLiveDetailEnglish: string = '';
  scannedIps: number = 0;
  totalIps: number = 254;
  errorMessage: string = '';
  lastScanTime: Date | null = null;
  scanStartTime: Date | null = null;
  private scanSubscription: Subscription | null = null;
  private wifiScanSubscription: Subscription | null = null;
  private readonly scanProgressTimerIds: ReturnType<typeof setTimeout>[] = [];
  private destroyed = false;
  isAuthorized: boolean = false; // Prevent template rendering until authorization is verified

  // Device sorting - Default: sort by vulnerabilities (most vulnerable first)
  deviceSortBy: 'ip' | 'name' | 'type' | 'vulnerabilities' | 'status' = 'vulnerabilities';
  deviceSortDirection: 'asc' | 'desc' = 'desc'; // Descending by default for vulnerabilities (most vulnerable first)
  
  // Device filter - Filter by name (hostname), IP address, MAC address, and vendor
  deviceFilter: string = '';
  
  // Show only unknown devices (not in MongoDB)
  showOnlyUnknownDevices: boolean = false;

  /** Afficher uniquement les appareils avec conflit MAC (ARP ≠ inventaire MongoDB). */
  showOnlyMacConflictDevices: boolean = false;
  
  // OUI input for vendor lookup
  ouiInput: string = '';
  
  // External API for vendor detection (OUI lookup)
  useExternalVendorAPI: boolean = false; // Default: false (use local database)

  // Network scan scheduler enabled flag (disabled by default, matches server default)
  scanSchedulerEnabled: boolean = false; // Default until loaded from API (matches server default)
  isLoadingSchedulerStatus: boolean = false;
  scanIntervalMinutes: number = 10; // Default: 10 minutes

  // Device mappings modal
  @ViewChild('deviceMappingsModal') deviceMappingsModal!: TemplateRef<any>;
  deviceMappings: any[] = [];
  sortedDeviceMappings: any[] = [];
  isLoadingMappings: boolean = false;
  mappingsError: string = '';
  mappingsInfo: string = '';
  sortColumn: string = '';
  sortDirection: 'asc' | 'desc' = 'asc';
  private modalRef?: NgbModalRef;

  // Vendor info modal
  @ViewChild('vendorInfoModal') vendorInfoModal!: TemplateRef<any>;
  vendorInfo: any = null;
  isLoadingVendorInfo: boolean = false;
  vendorInfoError: string = '';
  private vendorInfoModalRef?: NgbModalRef;

  // MAC Vendor Mappings modal
  @ViewChild('macVendorMappingsModal') macVendorMappingsModal!: TemplateRef<any>;
  macVendorMappings: any[] = [];
  sortedMacVendorMappings: any[] = [];
  isLoadingMacVendorMappings: boolean = false;
  macVendorMappingsError: string = '';
  macVendorMappingsInfo: string = '';
  macVendorSortColumn: string = '';
  macVendorSortDirection: 'asc' | 'desc' = 'asc';
  private macVendorMappingsModalRef?: NgbModalRef;

  // New Device History modal
  @ViewChild('newDeviceHistoryModal') newDeviceHistoryModal!: TemplateRef<any>;
  newDeviceHistory: any[] = [];
  sortedNewDeviceHistory: any[] = [];
  isLoadingNewDeviceHistory: boolean = false;
  newDeviceHistoryError: string = '';
  newDeviceHistoryInfo: string = '';
  newDeviceHistorySortColumn: string = '';
  newDeviceHistorySortDirection: 'asc' | 'desc' = 'desc';
  private newDeviceHistoryModalRef?: NgbModalRef;

  // MAC Vendor mapping form
  editingMacVendorMapping: any = null;
  showMacVendorMappingForm: boolean = false;
  macVendorMappingForm: {
    oui: string;
    vendor: string;
  } = {
    oui: '',
    vendor: ''
  };
  isSavingMacVendorMapping: boolean = false;

  // Device mapping form
  editingMapping: any = null;
  showMappingForm: boolean = false;
  mappingForm: {
    ipAddress: string;
    deviceName: string;
    macAddress: string;
    deviceNumber: number | null;
    deviceType: string;
    deviceDescription: string;
  } = {
    ipAddress: '',
    deviceName: '',
    macAddress: '',
    deviceNumber: null,
    deviceType: '',
    deviceDescription: ''
  };
  isSavingMapping: boolean = false;

  /** IP du device dont la synchro MAC (ARP → MongoDB) est en cours. */
  syncingMacIp: string | null = null;

  /** Modal « fiche inventaire » pour l’appareil sélectionné sur la carte. */
  @ViewChild('inventoryPreviewModal') inventoryPreviewModal!: TemplateRef<any>;
  private inventoryPreviewModalRef?: NgbModalRef;
  inventoryPreviewDevice: NetworkDevice | null = null;
  inventoryPreviewMapping: any | null = null;
  inventoryPreviewError: string = '';
  isLoadingInventoryPreview: boolean = false;

  /** Nearby Wi‑Fi (PatTool backend host radio). */
  @ViewChild('wifiScanModal') wifiScanModal!: TemplateRef<any>;
  private wifiScanModalRef?: NgbModalRef;
  wifiNetworks: VisibleWifiPayload[] = [];
  wifiScanLoading = false;
  wifiScanError = '';
  wifiScanHostName = '';
  wifiScanCapturedAtIso: string | null = null;
  wifiScanExplanationEn = '';
  wifiScanExplanationFr = '';
  wifiScanBackendWarning = '';
  wifiScanPlatform = '';

  /** true = BSSIDs via PatTool backend; false = browser Network Information hints only */
  wifiScanUseBackend = true;

  wifiBrowserHints: WifiBrowserHints | null = null;

  /** When not using backend: raw Network Information vs Capacitor native scan (Android / iOS). */
  wifiPhoneScanMode: PhoneWifiFrontendMode | null = null;
  /** User-facing line from native scan path (translated). */
  wifiNativeInfoText = '';

  isLoadingGlobalPrefs = false;

  private wifiConnListenerCleanup?: () => void;

  constructor(
    private router: Router,
    public keycloakService: KeycloakService,
    private localNetworkService: LocalNetworkService,
    private iotProxyService: IotProxyService,
    private membersService: MembersService,
    private cdr: ChangeDetectorRef,
    private ngZone: NgZone,
    private modalService: NgbModal,
    private translateService: TranslateService,
    private capacitorWifiScan: CapacitorWifiScanService,
    private api: ApiService
  ) { }

  ngOnInit() {
    this.restoreSkin();
    window.addEventListener('patradiolook', this.onSharedSkin);
    // Check if user has admin role before allowing template to render
    if (!this.keycloakService.hasAdminRole()) {
      this.router.navigate(['/']);
      return;
    }
    // Only set authorized to true after verification
    this.isAuthorized = true;
    
    // Load device mappings on startup to enable MAC address comparison
    this.loadDeviceMappingsSilently();

    this.loadIotProxies();
    
    // Load shared switch states from MongoDB, then start initial scan
    this.loadLocalNetworkGlobalPrefs(true);
    this.loadScanSchedulerInterval();
  }

  /**
   * Load device mappings silently (without showing modal)
   * This is used to enable MAC address comparison for new device detection
   */
  private loadDeviceMappingsSilently(): void {
    this.localNetworkService.getDeviceMappings().subscribe({
      next: (response) => {
        if (response && response.devices) {
          this.deviceMappings = response.devices;
        } else if (response && Array.isArray(response)) {
          this.deviceMappings = response;
        } else {
          this.deviceMappings = [];
        }
        this.cdr.markForCheck();
      },
      error: (error) => {
        // Silently fail - mappings will be loaded when modal is opened
        this.deviceMappings = [];
        this.cdr.markForCheck();
      }
    });
  }

  startScan(): void {
    if (this.isScanning) {
      return;
    }

    // Cancel any existing subscription
    if (this.scanSubscription) {
      this.scanSubscription.unsubscribe();
      this.scanSubscription = null;
    }

    // Reset all scan state
    this.isScanning = true;
    this.isLoading = true;
    this.scanProgress = 0;
    this.scanProgressText = '0%';
    this.scanActivityEnglish = '';
    this.scanLiveDetailEnglish = '';
    this.scannedIps = 0;
    this.totalIps = 254;
    this.errorMessage = '';
    this.devices = []; // Clear all previous devices
    this.scanStartTime = new Date();
    this.lastScanTime = null;

    // Force UI update
    this.cdr.detectChanges();

    // Use streaming scan for real-time updates
    this.scanSubscription = this.localNetworkService.scanNetworkStream(this.useExternalVendorAPI).subscribe({
      next: (event) => {
        if (this.destroyed) {
          return;
        }
        this.ngZone.run(() => {
          if (!this.destroyed) {
            this.handleScanEvent(event);
          }
        });
      },
      error: (error) => {
        if (this.destroyed) {
          return;
        }
        this.ngZone.run(() => {
          if (!this.destroyed) {
            this.handleScanError(error);
          }
        });
      },
      complete: () => {
        if (this.destroyed) {
          return;
        }
        this.ngZone.run(() => {
          if (!this.destroyed) {
            this.handleScanComplete();
          }
        });
        this.scanSubscription = null;
      }
    });
  }

  ngOnDestroy(): void {
    window.removeEventListener('patradiolook', this.onSharedSkin);
    this.skinLoadSub?.unsubscribe();
    this.destroyed = true;
    this.clearScanProgressTimers();
    if (this.scanSubscription) {
      this.scanSubscription.unsubscribe();
      this.scanSubscription = null;
    }
    this.unsubscribeWifiScan();
    this.cleanupWifiConnListener();
    this.dismissOpenModals();
  }

  private dismissOpenModals(): void {
    this.inventoryPreviewModalRef?.dismiss('destroy');
    this.inventoryPreviewModalRef = undefined;
    this.wifiScanModalRef?.dismiss('destroy');
    this.wifiScanModalRef = undefined;
    this.modalRef?.dismiss('destroy');
    this.modalRef = undefined;
    this.vendorInfoModalRef?.dismiss('destroy');
    this.vendorInfoModalRef = undefined;
    this.macVendorMappingsModalRef?.dismiss('destroy');
    this.macVendorMappingsModalRef = undefined;
    this.newDeviceHistoryModalRef?.dismiss('destroy');
    this.newDeviceHistoryModalRef = undefined;
  }

  private scheduleScanProgressTimer(callback: () => void, delayMs: number): void {
    const timerId = setTimeout(() => {
      const idx = this.scanProgressTimerIds.indexOf(timerId);
      if (idx >= 0) {
        this.scanProgressTimerIds.splice(idx, 1);
      }
      if (!this.destroyed) {
        callback();
      }
    }, delayMs);
    this.scanProgressTimerIds.push(timerId);
  }

  private clearScanProgressTimers(): void {
    for (const timerId of this.scanProgressTimerIds) {
      clearTimeout(timerId);
    }
    this.scanProgressTimerIds.length = 0;
  }

  private unsubscribeWifiScan(): void {
    if (this.wifiScanSubscription) {
      this.wifiScanSubscription.unsubscribe();
      this.wifiScanSubscription = null;
    }
  }

  private handleScanEvent(event: any): void {
    switch (event.type) {
      case 'scan-started':
        this.isScanning = true;
        this.isLoading = true;
        this.scanProgress = 0;
        this.scanProgressText = '0%';
        this.scannedIps = 0;
        this.scanStartTime = new Date();
        this.scanActivityEnglish =
          event.data?.activityMessageEn
          || 'Initializing scan — detecting your LAN subnet and preparing host discovery.';
        this.updateScanLiveDetailEnglish();
        break;

      case 'scan-status':
        if (typeof event.data?.message === 'string' && event.data.message.trim()) {
          this.scanActivityEnglish = event.data.message.trim();
        }
        break;

      case 'device-found':
        // Update progress immediately
        if (event.data.progress !== undefined && event.data.total !== undefined) {
          this.scannedIps = event.data.progress;
          this.totalIps = event.data.total;
          const progressPercent = Math.min(99, Math.round((this.scannedIps / this.totalIps) * 100));
          this.scanProgress = progressPercent;
          this.scanProgressText = `${progressPercent}% (${this.scannedIps}/${this.totalIps})`;
        }

        // Add device to list immediately
        const deviceData = event.data?.device;
        if (deviceData) {
          this.addOrUpdateDevice(deviceData);
          // Force change detection to update UI immediately
          this.cdr.detectChanges();
        }
        this.updateScanLiveDetailEnglish();
        break;

      case 'scan-completed':
        // Ensure we show 100% completion
        this.scanProgress = 100;
        this.scanProgressText = `100% (${this.totalIps}/${this.totalIps})`;
        this.scannedIps = this.totalIps;
        this.scanLiveDetailEnglish = '';
        this.scanActivityEnglish = '';
        this.loadIotProxies();
        
        // Wait a moment before hiding progress bar
        this.scheduleScanProgressTimer(() => {
          this.isLoading = false;
          this.isScanning = false;
          this.lastScanTime = new Date();

          this.scheduleScanProgressTimer(() => {
            if (!this.isScanning) {
              this.scanProgress = 0;
              this.scanProgressText = '0%';
            }
          }, 2000);
        }, 500);
        break;

      case 'error':
        this.isLoading = false;
        this.isScanning = false;
        this.scanProgress = 0;
        this.scanProgressText = '0%';
        this.scanActivityEnglish = '';
        this.scanLiveDetailEnglish = '';
        this.errorMessage = event.data?.message || event.data?.error || 'Error during network scan';
        break;
    }
  }

  /** English progress line driven by streamed progress counters (shown while scanning). */
  private updateScanLiveDetailEnglish(): void {
    if (!this.isScanning) {
      return;
    }
    const n = this.devices.length;
    const hostWord = n === 1 ? 'host' : 'hosts';
    this.scanLiveDetailEnglish =
      `${this.scannedIps} of ${this.totalIps} addresses examined — ${n} responding ${hostWord} reported so far.`;
  }

  private addOrUpdateDevice(deviceData: any): void {
    if (!deviceData) {
      return;
    }
    
    const device: NetworkDevice = {
      ipAddress: deviceData.ipAddress || deviceData.ip,
      hostname: deviceData.hostname || deviceData.host_name || null,
      macAddress: deviceData.macAddress || deviceData.mac,
      macAddressSource: deviceData.macAddressSource,
      macAddressARP: deviceData.macAddressARP,
      macAddressMongoDB: deviceData.macAddressMongoDB,
      macAddressConflict: deviceData.macAddressConflict,
      vendor: deviceData.vendor,
      os: deviceData.os || deviceData.operatingSystem,
      deviceType: deviceData.deviceType || deviceData.device_type || null, // Will be translated in template
      openPorts: deviceData.openPorts || [],
      services: deviceData.services || {},
      vulnerabilities: deviceData.vulnerabilities || [],
      status: deviceData.status || 'online',
      lastSeen: deviceData.lastSeen ? new Date(deviceData.lastSeen) : new Date(),
      webInterface: deviceData.webInterface,
      webUrl: deviceData.webUrl,
      databaseServer: deviceData.databaseServer,
      fileSharing: deviceData.fileSharing,
      remoteAccess: deviceData.remoteAccess,
      sshAvailable: deviceData.sshAvailable
    };
    
    if (!device.ipAddress) {
      return;
    }
    
    // Check if device already exists (by IP) to avoid duplicates
    const existingIndex = this.devices.findIndex(d => d.ipAddress === device.ipAddress);
    if (existingIndex >= 0) {
      this.devices[existingIndex] = device; // Update existing
    } else {
      // Create new array reference to trigger change detection
      this.devices = [...this.devices, device];
    }
    
    // Force change detection after adding/updating device
    this.cdr.markForCheck();
  }

  private handleScanError(error: any): void {
    this.isLoading = false;
    this.isScanning = false;
    this.scanProgress = 0;
    this.scanProgressText = '0%';
    this.scanActivityEnglish = '';
    this.scanLiveDetailEnglish = '';
    this.errorMessage = error.error?.message || error.message || 'Network scan failed. Please retry.';
  }

  private handleScanComplete(): void {
    // Only update if scan wasn't already marked as completed
    if (this.isScanning) {
      // If we reach here without scan-completed event, mark as complete
      this.scanProgress = 100;
      this.scanProgressText = `100% (${this.totalIps}/${this.totalIps})`;
      this.scanActivityEnglish = '';
      this.scanLiveDetailEnglish = '';
      this.loadIotProxies();
      
      this.scheduleScanProgressTimer(() => {
        this.isScanning = false;
        this.isLoading = false;
        this.lastScanTime = new Date();

        this.scheduleScanProgressTimer(() => {
          if (!this.isScanning) {
            this.scanProgress = 0;
            this.scanProgressText = '0%';
            this.scanActivityEnglish = '';
            this.scanLiveDetailEnglish = '';
          }
        }, 2000);
      }, 500);
    }
  }

  getSeverityClass(severity: string): string {
    switch (severity.toLowerCase()) {
      case 'critical':
        return 'badge-danger';
      case 'high':
        return 'badge-warning';
      case 'medium':
        return 'badge-info';
      case 'low':
        return 'badge-secondary';
      default:
        return 'badge-light';
    }
  }

  /**
   * Get translated severity label
   */
  getSeverityLabel(severity: string): string {
    const key = `LOCAL_NETWORK.SEVERITY_${severity.toUpperCase()}`;
    const translation = this.translateService.instant(key);
    // If translation not found, return original severity
    return translation !== key ? translation : severity;
  }

  /**
   * Get translated vulnerability type
   */
  getVulnerabilityTypeLabel(type: string): string {
    // Map common vulnerability types to translation keys
    const typeMap: { [key: string]: string } = {
      'SMB Exposed': 'VULN_TYPE_SMB_EXPOSED'
    };
    const key = typeMap[type] || `VULN_TYPE_${type.toUpperCase().replace(/\s+/g, '_')}`;
    const translation = this.translateService.instant(`LOCAL_NETWORK.${key}`);
    // If translation not found, return original type
    return translation !== `LOCAL_NETWORK.${key}` ? translation : type;
  }

  /**
   * Get translated vulnerability description
   */
  getVulnerabilityDescription(description: string): string {
    // Map common descriptions to translation keys
    const descMap: { [key: string]: string } = {
      'SMB service detected. Requires security hardening.': 'VULN_DESC_SMB_EXPOSED',
      'SMB service detected on local network. Vulnerable to EternalBlue, SMBGhost, and malware propagation (WannaCry, NotPetya) even on local network. Requires security hardening.': 'VULN_DESC_SMB_EXPOSED_DETAILED'
    };
    const key = descMap[description];
    if (key) {
      const translation = this.translateService.instant(`LOCAL_NETWORK.${key}`);
      // If translation not found, return original description
      return translation !== `LOCAL_NETWORK.${key}` ? translation : description;
    }
    return description;
  }

  /**
   * Full text for vulnerability tooltip (description + optional recommendations from API).
   */
  getVulnerabilityTooltipText(vuln: Vulnerability): string {
    const parts: string[] = [];
    const desc = this.getVulnerabilityDescription(vuln.description ?? '').trim();
    if (desc) {
      parts.push(desc);
    }
    const recs = vuln.recommendations;
    if (Array.isArray(recs) && recs.length > 0) {
      const headerKey = 'LOCAL_NETWORK.VULN_RECOMMENDATIONS_HEADER';
      let header = this.translateService.instant(headerKey);
      if (header === headerKey) {
        header = 'Recommendations:';
      }
      const lines = recs.map((r: string, i: number) => `${i + 1}. ${r}`);
      parts.push(`${header}\n${lines.join('\n')}`);
    }
    const text = parts.join('\n\n').trim();
    if (text) {
      return text;
    }
    return desc || this.getVulnerabilityTypeLabel(vuln.type);
  }

  getTotalVulnerabilities(): number {
    return this.devices.reduce((total, device) => {
      return total + (device.vulnerabilities?.length || 0);
    }, 0);
  }

  getCriticalVulnerabilities(): number {
    return this.devices.reduce((total, device) => {
      return total + (device.vulnerabilities?.filter(v => v.severity === 'critical').length || 0);
    }, 0);
  }

  getHighVulnerabilities(): number {
    return this.devices.reduce((total, device) => {
      return total + (device.vulnerabilities?.filter(v => v.severity === 'high').length || 0);
    }, 0);
  }

  /** Toolbar badge color for total vulnerability count */
  getTotalVulnerabilitiesToolbarBadgeClass(): string {
    const total = this.getTotalVulnerabilities();
    if (total === 0) {
      return 'bg-secondary';
    }
    if (this.getCriticalVulnerabilities() > 0) {
      return 'bg-danger';
    }
    if (this.getHighVulnerabilities() > 0) {
      return 'bg-warning text-dark';
    }
    return 'bg-info text-dark';
  }

  private loadIotProxies(): void {
    this.iotProxyService.list(this.user?.id).subscribe({
      next: (proxies) => {
        this.proxyTargets = proxies || [];
        this.cdr.markForCheck();
      },
      error: (err) => {
        console.warn('Could not load IoT proxies for local network page', err);
        this.proxyTargets = [];
        this.cdr.markForCheck();
      }
    });
  }

  /**
   * IoT proxy whose upstream host matches this device (IP and optional web URL), same normalization as IoT cameras.
   */
  matchingProxyForDevice(device: NetworkDevice): IotProxyTarget | undefined {
    const candidates = this.collectNetworkDeviceHostCandidates(device);
    if (candidates.size === 0) {
      return undefined;
    }
    for (const p of this.proxyTargets) {
      const ph = this.parseHttpUrlHostname(p.upstreamBaseUrl || '');
      if (ph && candidates.has(ph)) {
        return p;
      }
    }
    return undefined;
  }

  openLanProxyForDevice(device: NetworkDevice): void {
    const row = this.matchingProxyForDevice(device);
    if (!row?.publicSlug) {
      return;
    }
    this.iotProxyService.mintBrowserOpenUrl(row.publicSlug, undefined, this.user?.id).subscribe({
      next: (res) => {
        const abs = this.iotProxyService.resolveBackendAbsoluteUrl(res.relativeUrlWithQuery);
        window.open(abs, '_blank', 'noopener,noreferrer');
      },
      error: (err) => {
        console.error('mintBrowserOpenUrl (local network)', err);
        this.cdr.markForCheck();
      }
    });
  }

  /** Default upstream for a new IoT proxy row from scan data. */
  suggestedProxyUpstreamForDevice(device: NetworkDevice): string {
    const host =
      this.parseHttpUrlHostname(device.ipAddress) ??
      this.parseHttpUrlHostname(device.webUrl);
    if (!host) {
      return '';
    }
    return this.formatHttpLanBaseUrl(host);
  }

  goCreateLanProxyForDevice(device: NetworkDevice): void {
    const upstream = this.suggestedProxyUpstreamForDevice(device).trim();
    const desc =
      this.getDeviceDisplayName(device).trim() ||
      (device.hostname || '').trim() ||
      device.ipAddress ||
      'Device';
    const qp: Record<string, string> = { new: '1', desc };
    if (upstream) {
      qp['upstream'] = upstream;
    }
    this.router.navigate(['/iot/proxy'], { queryParams: qp }).catch((err) => console.error(err));
  }

  /** Vulnerabilities, vendor, services, etc. — collapsed by default (hostname/IP/MAC/type/description stay visible). */
  private readonly deviceDetailsExpandedIds = new Set<string>();

  private deviceDetailsKey(device: NetworkDevice): string {
    return `${device.ipAddress}\u001f${device.macAddress ?? ''}`;
  }

  hasDeviceScanExtraDetails(device: NetworkDevice): boolean {
    const ra = device.remoteAccess?.trim();
    return !!(
      device.os ||
      device.webInterface ||
      device.databaseServer ||
      device.fileSharing ||
      (ra && ra.length > 0) ||
      device.lastSeen
    );
  }

  hasDeviceCollapsibleDetails(device: NetworkDevice): boolean {
    return !!(
      (device.vulnerabilities && device.vulnerabilities.length > 0) ||
      this.isNewDevice(device) ||
      this.isDeviceNoAlert(device) ||
      device.vendor ||
      this.hasDeviceScanExtraDetails(device) ||
      this.hasServices(device.services) ||
      (device.openPorts && device.openPorts.length > 0)
    );
  }

  isDeviceDetailsExpanded(device: NetworkDevice): boolean {
    return this.deviceDetailsExpandedIds.has(this.deviceDetailsKey(device));
  }

  toggleDeviceDetails(device: NetworkDevice): void {
    const k = this.deviceDetailsKey(device);
    if (this.deviceDetailsExpandedIds.has(k)) {
      this.deviceDetailsExpandedIds.delete(k);
    } else {
      this.deviceDetailsExpandedIds.add(k);
    }
    this.cdr.markForCheck();
  }

  /** Libellé fabricant dans la carte (nom complet en `title` sur le badge). */
  truncateVendorName(vendor: string | undefined | null, maxLen = 20): string {
    if (vendor == null || vendor === '') {
      return '';
    }
    const s = String(vendor);
    if (s.length <= maxLen) {
      return s;
    }
    return s.slice(0, maxLen) + '…';
  }

  private formatHttpLanBaseUrl(host: string): string {
    const needBrackets = host.includes(':') && !host.startsWith('[');
    const h = needBrackets ? `[${host}]` : host;
    return `http://${h}/`;
  }

  private collectNetworkDeviceHostCandidates(device: NetworkDevice): Set<string> {
    const set = new Set<string>();
    const ipH = this.parseHttpUrlHostname(device.ipAddress) ?? this.normalizePlainHost(device.ipAddress);
    if (ipH) {
      set.add(ipH);
    }
    const wh = this.parseHttpUrlHostname(device.webUrl);
    if (wh) {
      set.add(wh);
    }
    return set;
  }

  private normalizePlainHost(raw: string | undefined | null): string | null {
    if (!raw || !String(raw).trim()) {
      return null;
    }
    let s = String(raw).trim().toLowerCase();
    if (s.startsWith('[') && s.endsWith(']')) {
      s = s.slice(1, -1);
    }
    return s;
  }

  private parseHttpUrlHostname(urlLike: string | undefined | null): string | null {
    if (!urlLike || !String(urlLike).trim()) {
      return null;
    }
    const t = String(urlLike).trim();
    try {
      const u = new URL(t.includes('://') ? t : `http://${t}`);
      return this.normalizePlainHost(u.hostname);
    } catch {
      return null;
    }
  }

  /**
   * Open router interface in browser
   */
  openRouterInterface(): void {
    const routerUrl = 'http://192.168.1.1/start.htm';
    window.open(routerUrl, '_blank');
  }

  /**
   * Get device display name (hostname or IP)
   */
  getDeviceName(device: NetworkDevice): string {
    return device.hostname || device.ipAddress;
  }

  /**
   * Get device display name for header (prefer hostname, fallback to IP)
   */
  /**
   * Get device mapping from MongoDB for a device (by IP or MAC address)
   */
  getDeviceMapping(device: NetworkDevice): any | null {
    if (!this.deviceMappings || this.deviceMappings.length === 0) {
      return null;
    }
    
    const normalizeMac = (mac: string | null | undefined): string => {
      if (!mac) return '';
      return mac.replace(/[:-]/g, '').toUpperCase();
    };
    
    const deviceMac = normalizeMac(device.macAddress || device.macAddressMongoDB);
    
    // Try to find mapping by IP first
    let mapping = this.deviceMappings.find(m => m.ipAddress === device.ipAddress);
    
    // If not found by IP, try by MAC address
    if (!mapping && deviceMac) {
      mapping = this.deviceMappings.find(m => {
        const mappingMac = normalizeMac(m.macAddress);
        return mappingMac && mappingMac === deviceMac;
      });
    }
    
    return mapping || null;
  }

  /**
   * Repère une ligne d’inventaire pour cet appareil (IP puis MAC).
   */
  private findMappingRowForDevice(device: NetworkDevice, list: any[]): any | null {
    if (!device || !list?.length) {
      return null;
    }
    const normalizeMac = (mac: string | null | undefined): string =>
      mac ? mac.replace(/[:-]/g, '').toUpperCase() : '';
    const deviceMac = normalizeMac(device.macAddress || device.macAddressMongoDB);
    let row = list.find((m: any) => m.ipAddress === device.ipAddress);
    if (!row && deviceMac) {
      row = list.find((m: any) => {
        const mappingMac = normalizeMac(m.macAddress);
        return !!mappingMac && mappingMac === deviceMac;
      });
    }
    return row || null;
  }

  getDeviceDisplayName(device: NetworkDevice): string {
    // First, check if there's a mapping in MongoDB with a deviceName
    const mapping = this.getDeviceMapping(device);
    if (mapping && mapping.deviceName && mapping.deviceName.trim() !== '') {
      return mapping.deviceName.trim();
    }
    
    // Otherwise, prefer hostname if it exists and is different from IP
    if (device.hostname && device.hostname.trim() !== '' && device.hostname !== device.ipAddress) {
      return device.hostname.trim();
    }
    return device.ipAddress;
  }

  /**
   * Check if hostname should be shown as subtitle (only if different from displayed name)
   */
  shouldShowHostnameSubtitle(device: NetworkDevice): boolean {
    if (!device.hostname || device.hostname === device.ipAddress) {
      return false;
    }
    // Don't show if hostname is already displayed as the main name
    const displayedName = this.getDeviceDisplayName(device);
    return device.hostname !== displayedName && !device.hostname.startsWith(displayedName);
  }

  /**
   * Get icon based on device type
   */
  getDeviceIcon(device: NetworkDevice): string {
    if (this.isNewDevice(device)) {
      return 'fa-star';
    }
    if (this.isDeviceNoAlert(device)) {
      return 'fa-question-circle';
    }
    
    if (!device.deviceType) {
      return 'fa-desktop';
    }
    
    const type = device.deviceType.toLowerCase();
    if (type.includes('router') || type.includes('gateway')) {
      return 'fa-wifi';
    } else if (type.includes('server')) {
      return 'fa-server';
    } else if (type.includes('nas') || type.includes('storage')) {
      return 'fa-hdd-o';
    } else if (type.includes('printer')) {
      return 'fa-print';
    } else if (type.includes('iot')) {
      return 'fa-microchip';
    } else if (type.includes('windows')) {
      return 'fa-windows';
    } else if (type.includes('linux') || type.includes('unix')) {
      return 'fa-linux';
    } else {
      return 'fa-desktop';
    }
  }

  /**
   * Convert services object to array for template
   */
  getServicesArray(services: { [port: number]: ServiceInfo } | undefined): ServiceInfo[] {
    if (!services) return [];
    return Object.values(services).sort((a, b) => a.port - b.port);
  }

  /**
   * Check if services object has keys
   */
  hasServices(services: { [port: number]: ServiceInfo } | undefined): boolean {
    if (!services) return false;
    return Object.keys(services).length > 0;
  }

  /**
   * Get header CSS class based on vulnerabilities
   * High vulnerability → red, Low vulnerability → orange, No vulnerability → green
   */
  getDeviceHeaderClass(device: NetworkDevice): string {
    if (this.isDeviceNoAlert(device)) {
      return 'device-header-no-mac';
    }
    if (!device.vulnerabilities || device.vulnerabilities.length === 0) {
      return 'device-header-safe'; // Green (default)
    }
    
    // Check for high severity vulnerabilities
    const hasHigh = device.vulnerabilities.some(v => 
      v.severity === 'high' || v.severity === 'critical'
    );
    
    if (hasHigh) {
      return 'device-header-danger'; // Red
    }
    
    // Check for low severity vulnerabilities
    const hasLow = device.vulnerabilities.some(v => 
      v.severity === 'low' || v.severity === 'medium'
    );
    
    if (hasLow) {
      return 'device-header-warning'; // Orange
    }
    
    return 'device-header-safe'; // Green (default)
  }

  openWifiScanModal(): void {
    this.wifiScanError = '';
    this.wifiNetworks = [];
    this.wifiScanBackendWarning = '';
    this.wifiScanPlatform = '';
    this.wifiBrowserHints = null;
    this.wifiPhoneScanMode = null;
    this.wifiNativeInfoText = '';

    if (!this.wifiScanModal) {
      return;
    }

    this.wifiScanModalRef = this.modalService.open(this.wifiScanModal, {
      size: 'lg',
      scrollable: true,
      backdrop: 'static',
      keyboard: true
    });

    this.runWifiScanAccordingToMode();
  }

  closeWifiScanModal(): void {
    this.cleanupWifiConnListener();
    this.unsubscribeWifiScan();
    this.wifiScanModalRef?.dismiss('close');
    this.wifiScanModalRef = undefined;
  }

  onWifiScanBackendToggleChange(): void {
    this.persistLocalNetworkGlobalPrefs({ wifiScanUseBackend: this.wifiScanUseBackend });
    this.cleanupWifiConnListener();
    this.runWifiScanAccordingToMode();
  }

  refreshWifiNetworks(): void {
    this.runWifiScanAccordingToMode();
  }

  private cleanupWifiConnListener(): void {
    this.wifiConnListenerCleanup?.();
    this.wifiConnListenerCleanup = undefined;
  }

  private resetBackendWifiPresentation(): void {
    this.wifiNetworks = [];
    this.wifiScanHostName = '';
    this.wifiScanCapturedAtIso = null;
    this.wifiScanExplanationEn = '';
    this.wifiScanExplanationFr = '';
    this.wifiScanBackendWarning = '';
    this.wifiScanPlatform = '';
    this.wifiScanError = '';
    this.wifiPhoneScanMode = null;
    this.wifiNativeInfoText = '';
  }

  private runWifiScanAccordingToMode(): void {
    if (this.wifiScanUseBackend) {
      this.fetchWifiNetworks();
    } else {
      this.resetBackendWifiPresentation();
      this.runFrontendWifiCombined();
    }
  }

  /**
   * Frontend path: Capacitor native Wi‑Fi (packaged Android/iOS build) → else browser Network Information.
   */
  private runFrontendWifiCombined(): void {
    this.cleanupWifiConnListener();
    this.wifiPhoneScanMode = null;
    this.wifiNativeInfoText = '';
    this.wifiBrowserHints = null;
    this.wifiNetworks = [];
    this.wifiScanError = '';
    this.wifiScanLoading = true;

    void this.capacitorWifiScan
      .scanFromNativeShellIfApplicable()
      .then((outcome) => {
        this.ngZone.run(() => {
          this.wifiPhoneScanMode = outcome.mode;

          const nativeRowsReady =
            outcome.mode !== 'web_network_info' && outcome.networks.length > 0;

          if (nativeRowsReady) {
            this.wifiNetworks = outcome.networks;
            this.wifiNativeInfoText = this.composeWifiNativeNotes(outcome, true);
            this.wifiScanLoading = false;
            this.cdr.detectChanges();
            return;
          }

          this.wifiNetworks = outcome.networks;
          this.wifiNativeInfoText = this.composeWifiNativeNotes(outcome, false);
          this.captureBrowserWifiHints();
        });
      })
      .catch(() => {
        this.ngZone.run(() => {
          this.wifiPhoneScanMode = 'web_network_info';
          this.wifiNetworks = [];
          this.wifiNativeInfoText = this.translateService.instant('LOCAL_NETWORK.WIFI_NATIVE_GENERIC', {
            detail: 'promise_rejected',
          });
          this.captureBrowserWifiHints();
        });
      });
  }

  private composeWifiNativeNotes(outcome: PhoneWifiScanOutcome, hasRows: boolean): string {
    if (outcome.mode === 'web_network_info') {
      return '';
    }
    if (hasRows) {
      if (outcome.mode === 'capacitor_android') {
        return this.translateService.instant('LOCAL_NETWORK.WIFI_NATIVE_ANDROID_LIST_INTRO');
      }
      return this.translateService.instant('LOCAL_NETWORK.WIFI_NATIVE_IOS_LIST_INTRO');
    }

    if (outcome.message === 'permission_denied') {
      return this.translateService.instant('LOCAL_NETWORK.WIFI_NATIVE_PERM_DENIED');
    }
    if (outcome.message === 'scan_empty_or_throttled') {
      return this.translateService.instant('LOCAL_NETWORK.WIFI_NATIVE_ANDROID_EMPTY');
    }

    const ign = outcome.message === 'not_native' || outcome.message === 'unsupported_native_platform';
    if (outcome.message && !ign) {
      return this.translateService.instant('LOCAL_NETWORK.WIFI_NATIVE_GENERIC', { detail: outcome.message });
    }
    return outcome.mode === 'capacitor_ios_single'
      ? this.translateService.instant('LOCAL_NETWORK.WIFI_NATIVE_IOS_NO_DATA')
      : '';
  }

  /** Show Network Information supplemental table while on pure web builds or native scan returned nothing. */
  wifiFrontendShowNiPanel(): boolean {
    if (this.wifiScanUseBackend) {
      return false;
    }
    if (!this.wifiBrowserHints) {
      return false;
    }
    return (
      this.wifiPhoneScanMode === null ||
      this.wifiPhoneScanMode === 'web_network_info' ||
      this.wifiNetworks.length === 0
    );
  }

  /**
   * Uses the Navigator Network Information API — web/PWA fallback when no Capacitor native Wi‑Fi list.
   */
  private captureBrowserWifiHints(updateOnly = false): void {
    if (!updateOnly) {
      this.cleanupWifiConnListener();
      this.wifiScanLoading = true;
      this.wifiScanError = '';
    }

    this.ngZone.run(() => {
      try {
        const nav = navigator as Navigator & {
          connection?: NavigatorConnectionLike;
          mozConnection?: NavigatorConnectionLike;
          webkitConnection?: NavigatorConnectionLike;
        };
        const c: NavigatorConnectionLike | undefined =
          nav.connection || nav.mozConnection || nav.webkitConnection;

        this.wifiBrowserHints = {
          hasNetworkInformationApi: !!c,
          effectiveType: c?.effectiveType,
          downlinkMbps: c?.downlink,
          rttMs: c?.rtt,
          saveData: c?.saveData,
          legacyLinkType: typeof c?.type === 'string' ? c.type : undefined,
          downlinkMaxMbps: typeof c?.downlinkMax === 'number' ? c.downlinkMax : undefined,
          collectedAtIso: new Date().toISOString(),
          online: navigator.onLine,
          secureContext: window.isSecureContext,
        };

        if (!updateOnly && c) {
          const et = c;
          const handler = (): void => {
            if (this.destroyed) {
              return;
            }
            this.ngZone.run(() => {
              if (!this.destroyed) {
                this.captureBrowserWifiHints(true);
              }
            });
          };

          et.addEventListener('change', handler);
          this.wifiConnListenerCleanup = () => {
            try {
              et.removeEventListener('change', handler);
            } catch {
              // swallow
            }
          };
        }
      } finally {
        this.wifiScanLoading = false;
        this.cdr.detectChanges();
      }
    });
  }

  private fetchWifiNetworks(): void {
    this.cleanupWifiConnListener();
    this.wifiBrowserHints = null;
    this.wifiPhoneScanMode = null;
    this.wifiNativeInfoText = '';

    this.wifiScanLoading = true;
    this.wifiScanError = '';
    this.unsubscribeWifiScan();
    this.wifiScanSubscription = this.localNetworkService.scanNearbyWifi().subscribe({
      next: (payload: Record<string, unknown>) => {
        if (this.destroyed) {
          return;
        }
        this.wifiScanLoading = false;
        const nets = payload['networks'];
        if (Array.isArray(nets)) {
          this.wifiNetworks = nets as VisibleWifiPayload[];
        } else {
          this.wifiNetworks = [];
        }
        const host = typeof payload['hostName'] === 'string' ? (payload['hostName'] as string) : '';
        this.wifiScanHostName =
          typeof payload['captureHostLabel'] === 'string' && (payload['captureHostLabel'] as string).trim().length > 0
            ? String(payload['captureHostLabel']).trim()
            : host.trim();
        const scanned = payload['scannedAt'];
        this.wifiScanCapturedAtIso = typeof scanned === 'string' ? scanned : null;
        this.wifiScanExplanationEn =
          typeof payload['captureSourceExplanationEn'] === 'string' ? String(payload['captureSourceExplanationEn']) : '';
        this.wifiScanExplanationFr =
          typeof payload['captureSourceExplanationFr'] === 'string' ? String(payload['captureSourceExplanationFr']) : '';
        this.wifiScanBackendWarning =
          typeof payload['warning'] === 'string' ? String(payload['warning']) : '';
        this.wifiScanPlatform =
          typeof payload['platformDescription'] === 'string'
            ? String(payload['platformDescription'])
            : (typeof payload['platformKey'] === 'string' ? String(payload['platformKey']) : '');

        this.cdr.detectChanges();
      },
      error: (error) => {
        if (this.destroyed) {
          return;
        }
        this.wifiScanLoading = false;
        if (error?.status === 403) {
          this.wifiScanError = this.translateService.instant('LOCAL_NETWORK.WIFI_SCAN_FORBIDDEN');
        } else if (error?.error?.message) {
          this.wifiScanError = String(error.error.message);
        } else {
          this.wifiScanError = this.translateService.instant('LOCAL_NETWORK.WIFI_SCAN_GENERIC_ERROR');
        }
        this.cdr.detectChanges();
      }
    });
  }

  /**
   * Open device mappings modal and load data from MongoDB
   */
  openDeviceMappingsModal(): void {
    this.isLoadingMappings = true;
    this.deviceMappings = [];
    this.mappingsError = '';
    this.mappingsInfo = '';
    // Reset form state to ensure list is shown, not the form
    this.showMappingForm = false;
    this.editingMapping = null;
    this.mappingForm = {
      ipAddress: '',
      deviceName: '',
      macAddress: '',
      deviceNumber: null,
      deviceType: '',
      deviceDescription: ''
    };
    
    this.modalRef = this.modalService.open(this.deviceMappingsModal, {
      size: 'xl',
      windowClass: 'slideshow-modal-wide',
      backdrop: 'static',
      keyboard: true
    });

    this.loadDeviceMappings();
  }

  loadDeviceMappings(): void {
    this.isLoadingMappings = true;
    this.mappingsError = '';
    this.mappingsInfo = '';
    
    this.localNetworkService.getDeviceMappings().subscribe({
      next: (response) => {
        if (response && response.devices) {
          this.deviceMappings = response.devices;
          this.mappingsError = '';
          if (this.deviceMappings.length === 0) {
            this.mappingsInfo = 'La collection MongoDB est vide. Utilisez le bouton "Ajouter" pour créer un nouveau mapping.';
          }
        } else if (response && Array.isArray(response)) {
          // Handle case where response is directly an array
          this.deviceMappings = response;
          this.mappingsError = '';
          if (this.deviceMappings.length === 0) {
            this.mappingsInfo = 'La collection MongoDB est vide. Utilisez le bouton "Ajouter" pour créer un nouveau mapping.';
          }
        } else {
          this.deviceMappings = [];
          this.mappingsInfo = 'Aucune donnée trouvée dans la réponse. La collection MongoDB est peut-être vide.';
        }
        
        // Initialize sorted array - sort by device name by default
        this.sortColumn = 'deviceName';
        this.sortDirection = 'asc';
        this.sortedDeviceMappings = [...this.deviceMappings].sort((a, b) => {
          const aValue = (a.deviceName || '').toLowerCase();
          const bValue = (b.deviceName || '').toLowerCase();
          if (aValue < bValue) return -1;
          if (aValue > bValue) return 1;
          return 0;
        });
        
        this.isLoadingMappings = false;
        // Update devices with mapping information after mappings are loaded
        this.updateDevicesWithMappings();
        this.cdr.detectChanges();
      },
      error: (error) => {
        this.isLoadingMappings = false;
        this.deviceMappings = [];
        
        if (error?.status === 403) {
          this.mappingsError = 'Accès refusé. Vous devez avoir le rôle administrateur.';
        } else if (error?.status === 404) {
          this.mappingsError = 'Endpoint non trouvé. Vérifiez la configuration du backend.';
        } else if (error?.error?.message) {
          this.mappingsError = `Erreur: ${error.error.message}`;
        } else {
          this.mappingsError = `Erreur lors du chargement: ${error?.message || 'Erreur inconnue'}`;
        }
        
        this.cdr.detectChanges();
      }
    });
  }


  /**
   * Close device mappings modal
   */
  closeDeviceMappingsModal(): void {
    if (this.modalRef) {
      this.modalRef.close();
      this.modalRef = undefined;
    }
    // Reset form state when closing modal
    this.showMappingForm = false;
    this.editingMapping = null;
    this.mappingForm = {
      ipAddress: '',
      deviceName: '',
      macAddress: '',
      deviceNumber: null,
      deviceType: '',
      deviceDescription: ''
    };
  }

  /**
   * Lookup vendor by OUI (format: XX:XX:XX)
   * Converts OUI to MAC address and opens vendor info modal
   */
  lookupVendorByOUI(): void {
    if (!this.ouiInput || this.ouiInput.trim() === '') {
      return;
    }

    // Normalize OUI input (remove spaces, ensure format)
    let oui = this.ouiInput.trim().replace(/\s+/g, '');
    
    // Validate format (should be XX:XX:XX or XXXXXX)
    const ouiPattern = /^([0-9A-Fa-f]{2}[:-]?){2}[0-9A-Fa-f]{2}$/;
    if (!ouiPattern.test(oui)) {
      // Try to format if user entered without separators
      if (oui.length === 6 && /^[0-9A-Fa-f]{6}$/.test(oui)) {
        oui = oui.substring(0, 2) + ':' + oui.substring(2, 4) + ':' + oui.substring(4, 6);
      } else {
        alert('Format OUI invalide. Utilisez le format XX:XX:XX (ex: 00:11:22)');
        return;
      }
    }
    
    // Ensure format is XX:XX:XX
    if (oui.includes('-')) {
      oui = oui.replace(/-/g, ':');
    }
    if (!oui.includes(':')) {
      oui = oui.substring(0, 2) + ':' + oui.substring(2, 4) + ':' + oui.substring(4, 6);
    }
    
    // Convert OUI to MAC address (append 00:00:00 to make it a valid MAC)
    const macAddress = oui.toUpperCase() + ':00:00:00';
    
    // Open vendor info modal with the constructed MAC address
    this.openVendorInfoModal(macAddress);
    
    // Clear input after lookup
    this.ouiInput = '';
  }

  /**
   * Open vendor info modal and fetch vendor information from API
   * Also updates the device card with the vendor information if found
   */
  openVendorInfoModal(macAddress: string): void {
    if (!macAddress || macAddress.trim() === '') {
      return;
    }

    this.vendorInfo = null;
    this.vendorInfoError = '';
    this.isLoadingVendorInfo = true;

    // Open modal first
    this.vendorInfoModalRef = this.modalService.open(this.vendorInfoModal, {
      size: 'lg',
      windowClass: 'slideshow-modal-wide',
      backdrop: 'static',
      keyboard: true
    });

    // Fetch vendor info from API
    this.localNetworkService.getVendorInfo(macAddress).subscribe({
      next: (response) => {
        this.ngZone.run(() => {
          this.isLoadingVendorInfo = false;
          this.vendorInfo = response;
          if (!response.success) {
            this.vendorInfoError = response.error || 'Failed to retrieve vendor information';
          } else if (response.success && response.vendor) {
            // Update the device card with the vendor information
            this.updateDeviceVendor(macAddress, response.vendor);
          }
          this.cdr.detectChanges();
        });
      },
      error: (error) => {
        this.ngZone.run(() => {
          this.isLoadingVendorInfo = false;
          this.vendorInfoError = error.error?.message || error.message || 'Error retrieving vendor information';
          this.vendorInfo = { success: false, error: this.vendorInfoError, macAddress: macAddress };
          this.cdr.detectChanges();
        });
      }
    });
  }

  /**
   * Update device vendor in the devices array
   * @param macAddress MAC address to find the device
   * @param vendor Vendor name to set
   */
  /**
   * Update devices with mapping information after mappings are loaded/updated
   * This updates device properties and triggers change detection to refresh the UI
   */
  private updateDevicesWithMappings(): void {
    if (this.devices && this.deviceMappings) {
      let updated = false;
      this.devices.forEach(device => {
        const mapping = this.getDeviceMapping(device);
        if (mapping) {
          // Update deviceType from MongoDB if available
          if (mapping.deviceType && mapping.deviceType.trim() !== '' && device.deviceType !== mapping.deviceType) {
            device.deviceType = mapping.deviceType;
            updated = true;
          }
          
          // Store MongoDB MAC address if available (always stored with ":" format like AA:BB:CC:DD:EE:FF)
          if (mapping.macAddress && mapping.macAddress.trim() !== '') {
            if (device.macAddressMongoDB !== mapping.macAddress) {
              device.macAddressMongoDB = mapping.macAddress;
              updated = true;
            }
          }
        }
      });
      
      // Force change detection if devices were updated (getDeviceDisplayName uses deviceMappings, so UI will update)
      if (updated) {
        this.cdr.detectChanges();
      }
    }
  }

  private updateDeviceVendor(macAddress: string, vendor: string): void {
    if (!macAddress || !vendor) {
      return;
    }

    // Normalize MAC addresses for comparison
    const normalizeMac = (mac: string): string => {
      return mac ? mac.replace(/[:-]/g, '').toUpperCase().trim() : '';
    };

    const normalizedMac = normalizeMac(macAddress);

    // Find device by MAC address (check both macAddress and macAddressMongoDB)
    const deviceIndex = this.devices.findIndex(device => {
      const deviceMac = normalizeMac(device.macAddress || '');
      const deviceMacMongo = normalizeMac(device.macAddressMongoDB || '');
      return deviceMac === normalizedMac || deviceMacMongo === normalizedMac;
    });

    if (deviceIndex !== -1) {
      // Update the device with the vendor information
      this.devices[deviceIndex].vendor = vendor;
      // Create a new array to trigger change detection
      this.devices = [...this.devices];
      this.cdr.detectChanges();
    }
  }

  /**
   * Close vendor info modal
   */
  closeVendorInfoModal(): void {
    if (this.vendorInfoModalRef) {
      this.vendorInfoModalRef.close();
      this.vendorInfoModalRef = undefined;
    }
    this.vendorInfo = null;
    this.vendorInfoError = '';
  }

  /**
   * Sort device mappings by column
   */
  sortMappings(column: string): void {
    if (this.sortColumn === column) {
      // Toggle direction if same column
      this.sortDirection = this.sortDirection === 'asc' ? 'desc' : 'asc';
    } else {
      // New column, start with ascending
      this.sortColumn = column;
      this.sortDirection = 'asc';
    }

    this.sortedDeviceMappings = [...this.deviceMappings].sort((a, b) => {
      let aValue: any;
      let bValue: any;

      if (column === 'ipAddress') {
        aValue = a.ipAddress || '';
        bValue = b.ipAddress || '';
        // Sort IP addresses numerically
        const aParts = aValue.split('.').map((p: string) => parseInt(p, 10));
        const bParts = bValue.split('.').map((p: string) => parseInt(p, 10));
        for (let i = 0; i < 4; i++) {
          const aPart = aParts[i] || 0;
          const bPart = bParts[i] || 0;
          if (aPart !== bPart) {
            return this.sortDirection === 'asc' ? aPart - bPart : bPart - aPart;
          }
        }
        return 0;
      } else if (column === 'deviceName') {
        aValue = (a.deviceName || '').toLowerCase();
        bValue = (b.deviceName || '').toLowerCase();
      } else if (column === 'macAddress') {
        aValue = (a.macAddress || '').toLowerCase();
        bValue = (b.macAddress || '').toLowerCase();
      } else if (column === 'deviceNumber') {
        aValue = a.deviceNumber || 0;
        bValue = b.deviceNumber || 0;
      } else if (column === 'deviceType') {
        aValue = (a.deviceType || '').toLowerCase();
        bValue = (b.deviceType || '').toLowerCase();
      } else {
        return 0;
      }

      if (aValue < bValue) {
        return this.sortDirection === 'asc' ? -1 : 1;
      } else if (aValue > bValue) {
        return this.sortDirection === 'asc' ? 1 : -1;
      }
      return 0;
    });

    this.cdr.detectChanges();
  }

  /**
   * Get sort icon for column header
   */
  getSortIcon(column: string): string {
    if (this.sortColumn !== column) {
      return 'fa-sort';
    }
    return this.sortDirection === 'asc' ? 'fa-sort-up' : 'fa-sort-down';
  }

  /**
   * Helper function to compare IP addresses numerically
   */
  private compareIpAddresses(ipA: string, ipB: string): number {
    const aParts = (ipA || '').split('.').map(p => parseInt(p, 10) || 0);
    const bParts = (ipB || '').split('.').map(p => parseInt(p, 10) || 0);
    for (let i = 0; i < 4; i++) {
      const aPart = aParts[i] || 0;
      const bPart = bParts[i] || 0;
      if (aPart !== bPart) {
        return aPart - bPart;
      }
    }
    return 0;
  }

  /**
   * Get sorted devices based on current sort settings and filter
   */
  getSortedDevices(): NetworkDevice[] {
    if (!this.devices || this.devices.length === 0) {
      return [];
    }

    // First, filter devices by name, IP address, MAC address, and vendor
    let filtered = [...this.devices];
    
    // Filter by unknown devices if toggle is enabled
    if (this.showOnlyUnknownDevices) {
      filtered = filtered.filter(device => this.isNewDevice(device));
    }

    if (this.showOnlyMacConflictDevices) {
      filtered = filtered.filter(device => this.hasMacConflict(device));
    }
    
    // Filter by search text
    if (this.deviceFilter && this.deviceFilter.trim()) {
      const filterLower = this.deviceFilter.trim().toLowerCase();
      filtered = filtered.filter(device => {
        const hostname = (device.hostname || '').toLowerCase();
        const ipAddress = (device.ipAddress || '').toLowerCase();
        const macAddress = (device.macAddress || '').toLowerCase();
        const macAddressMongoDB = (device.macAddressMongoDB || '').toLowerCase();
        const vendor = (device.vendor || '').toLowerCase();
        return hostname.includes(filterLower) || 
               ipAddress.includes(filterLower) || 
               macAddress.includes(filterLower) ||
               macAddressMongoDB.includes(filterLower) ||
               vendor.includes(filterLower);
      });
    }

    const sortBy = this.deviceSortBy;
    const isSortingByIp = sortBy === 'ip';
    const sorted = filtered.sort((a, b) => {
      let comparison = 0;
      let needsSecondarySort = false;

      switch (sortBy) {
        case 'vulnerabilities':
          // Sort by vulnerability count first (descending by default)
          const aVulnCount = a.vulnerabilities?.length || 0;
          const bVulnCount = b.vulnerabilities?.length || 0;
          if (aVulnCount !== bVulnCount) {
            comparison = this.deviceSortDirection === 'desc' 
              ? bVulnCount - aVulnCount 
              : aVulnCount - bVulnCount;
            return comparison;
          }
          // If same vulnerability count, sort by severity
          const aMaxSeverity = this.getMaxSeverityValue(a);
          const bMaxSeverity = this.getMaxSeverityValue(b);
          if (aMaxSeverity !== bMaxSeverity) {
            comparison = this.deviceSortDirection === 'desc'
              ? bMaxSeverity - aMaxSeverity
              : aMaxSeverity - bMaxSeverity;
            return comparison;
          }
          // If same severity, need secondary IP sort
          needsSecondarySort = true;
          break;

        case 'ip':
          // Sort IP addresses numerically
          comparison = this.compareIpAddresses(a.ipAddress || '', b.ipAddress || '');
          return this.deviceSortDirection === 'asc' ? comparison : -comparison;

        case 'name':
          // Sort by hostname or IP if no hostname
          const aName = (a.hostname || a.ipAddress || '').toLowerCase();
          const bName = (b.hostname || b.ipAddress || '').toLowerCase();
          if (aName < bName) {
            comparison = this.deviceSortDirection === 'asc' ? -1 : 1;
          } else if (aName > bName) {
            comparison = this.deviceSortDirection === 'asc' ? 1 : -1;
          } else {
            // If equal, need secondary IP sort
            needsSecondarySort = true;
          }
          if (comparison !== 0) return comparison;
          break;

        case 'type':
          // Sort by device type
          const aType = (a.deviceType || 'Unknown').toLowerCase();
          const bType = (b.deviceType || 'Unknown').toLowerCase();
          if (aType < bType) {
            comparison = this.deviceSortDirection === 'asc' ? -1 : 1;
          } else if (aType > bType) {
            comparison = this.deviceSortDirection === 'asc' ? 1 : -1;
          } else {
            // If equal, need secondary IP sort
            needsSecondarySort = true;
          }
          if (comparison !== 0) return comparison;
          break;

        case 'status':
          // Sort by status (online, offline, unknown)
          const statusOrder = { 'online': 1, 'offline': 2, 'unknown': 3 };
          const aStatus = statusOrder[a.status] || 3;
          const bStatus = statusOrder[b.status] || 3;
          comparison = this.deviceSortDirection === 'asc' 
            ? aStatus - bStatus 
            : bStatus - aStatus;
          if (comparison === 0) {
            // If equal, need secondary IP sort
            needsSecondarySort = true;
          } else {
            return comparison;
          }
          break;
      }

      // Secondary sort by IP if needed and not already sorting by IP
      if (needsSecondarySort && !isSortingByIp) {
        return this.compareIpAddresses(a.ipAddress || '', b.ipAddress || '');
      }

      return comparison;
    });

    return sorted;
  }

  /**
   * Get numeric value for severity (higher = more severe)
   */
  private getMaxSeverityValue(device: NetworkDevice): number {
    if (!device.vulnerabilities || device.vulnerabilities.length === 0) {
      return 0;
    }
    const severityValues: { [key: string]: number } = {
      'critical': 5,
      'high': 4,
      'medium': 3,
      'low': 2,
      'info': 1
    };
    return Math.max(...device.vulnerabilities.map(v => severityValues[v.severity] || 0));
  }

  /**
   * Change device sort order
   */
  changeDeviceSort(sortBy: 'ip' | 'name' | 'type' | 'vulnerabilities' | 'status'): void {
    if (this.deviceSortBy === sortBy) {
      // Toggle direction if same column
      this.deviceSortDirection = this.deviceSortDirection === 'asc' ? 'desc' : 'asc';
    } else {
      // New column, set default direction
      this.deviceSortBy = sortBy;
      // Vulnerabilities should default to desc (most vulnerable first)
      // Others default to asc
      this.deviceSortDirection = sortBy === 'vulnerabilities' ? 'desc' : 'asc';
    }
    this.cdr.detectChanges();
  }

  /**
   * Get sort icon for device sort dropdown
   */
  getDeviceSortIcon(sortBy: string): string {
    if (this.deviceSortBy !== sortBy) {
      return '';
    }
    return this.deviceSortDirection === 'asc' ? 'fa-sort-up' : 'fa-sort-down';
  }

  /**
   * Check if a device has the same MAC address in MongoDB but with a different IP
   * This indicates the same physical device but with a changed IP address
   */
  hasDifferentIPInMongoDB(device: NetworkDevice): boolean {
    // If device has no MAC address, we cannot determine
    if (!device.macAddress) {
      return false;
    }
    
    // Normalize MAC address for comparison (uppercase, remove separators)
    const normalizeMac = (mac: string): string => {
      return mac.trim().toUpperCase().replace(/[:-]/g, '').replace(/\s/g, '');
    };
    
    const deviceMac = normalizeMac(device.macAddress);
    
    // Check if MAC address exists in the loaded device mappings with a different IP
    if (this.deviceMappings && this.deviceMappings.length > 0) {
      const mappingWithSameMac = this.deviceMappings.find(mapping => {
        if (!mapping.macAddress) {
          return false;
        }
        const mappingMac = normalizeMac(mapping.macAddress);
        return mappingMac === deviceMac;
      });
      
      // If we found a mapping with the same MAC but different IP, it's a different IP
      if (mappingWithSameMac && mappingWithSameMac.ipAddress !== device.ipAddress) {
        return true;
      }
    }
    
    return false;
  }

  /**
   * Get count of unknown devices (not in MongoDB)
   */
  getUnknownDevicesCount(): number {
    if (!this.devices || this.devices.length === 0) {
      return 0;
    }
    return this.devices.filter(device => this.isNewDevice(device)).length;
  }

  /**
   * Get count of known devices (in MongoDB)
   */
  getKnownDevicesCount(): number {
    if (!this.devices || this.devices.length === 0) {
      return 0;
    }
    return this.devices.filter(device => !this.isNewDevice(device)).length;
  }

  /**
   * Appareils dont la MAC ARP / scanner diffère de celle stockée en inventaire MongoDB pour cette IP / entrée.
   */
  getMacConflictDevicesCount(): number {
    if (!this.devices?.length) {
      return 0;
    }
    return this.devices.filter(d => this.hasMacConflict(d)).length;
  }

  /**
   * True when MAC is present and normalizes to 12 hex digits (aligned with backend hasUsableMacAddress).
   */
  hasUsableMacAddress(macAddress?: string | null): boolean {
    if (!macAddress?.trim()) {
      return false;
    }
    const normalized = macAddress.trim().toUpperCase().replace(/[:-]/g, '').replace(/\s/g, '');
    return normalized.length === 12 && /^[0-9A-F]{12}$/.test(normalized);
  }

  private static readonly VENDOR_NO_ALERT = 'Espressif Inc.';

  /** Device visible on scan but without a resolvable MAC. */
  isDeviceWithoutMac(device: NetworkDevice): boolean {
    return !this.hasUsableMacAddress(device.macAddress);
  }

  isEspressifVendor(device: NetworkDevice): boolean {
    const v = device.vendor?.trim();
    return !!v && v.localeCompare(LocalNetworkComponent.VENDOR_NO_ALERT, undefined, { sensitivity: 'accent' }) === 0;
  }

  /** Grey card styling and no alert email (no MAC or Espressif IoT modules). */
  isDeviceNoAlert(device: NetworkDevice): boolean {
    return this.isDeviceWithoutMac(device) || this.isEspressifVendor(device);
  }

  /**
   * Check if a device is new (not in MongoDB inventories).
   * Primary rule: MAC not present in mappings and source indicates discovery (ARP/local), not DB.
   * Devices without a MAC or Espressif vendor are never treated as new.
   */
  isNewDevice(device: NetworkDevice): boolean {
    if (this.isDeviceNoAlert(device)) {
      return false;
    }
    const macAddress = device.macAddress?.trim();
    if (!macAddress || !this.hasUsableMacAddress(macAddress)) {
      return false;
    }

    // If macAddressSource is 'mongodb', the device is definitely in MongoDB (not new)
    if (device.macAddressSource === 'mongodb') {
      return false;
    }

    // Normalize MAC address for comparison (uppercase, remove separators)
    const normalizeMac = (mac: string): string => {
      return mac.trim().toUpperCase().replace(/[:-]/g, '').replace(/\s/g, '');
    };

    const deviceMac = normalizeMac(macAddress);
    
    // Check if macAddressMongoDB exists and matches the device MAC
    // This means there's a MongoDB mapping for this IP with this MAC
    if (device.macAddressMongoDB) {
      const mongoMac = normalizeMac(device.macAddressMongoDB);
      if (mongoMac === deviceMac) {
        // MAC address matches MongoDB mapping - device is in MongoDB
        return false;
      }
      // If macAddressMongoDB exists but differs, there's still a mapping for this IP
      // So the device is known (even if MAC changed)
      return false;
    }
    
    // Check if MAC address exists in the loaded device mappings
    // This handles cases where the MAC might be in MongoDB but associated with a different IP
    if (this.deviceMappings && this.deviceMappings.length > 0) {
      const mappingWithSameMac = this.deviceMappings.find(mapping => {
        if (!mapping.macAddress) {
          return false;
        }
        const mappingMac = normalizeMac(mapping.macAddress);
        return mappingMac === deviceMac;
      });
      
      // If MAC exists in MongoDB mappings, device is not new
      // (even if IP is different, it's still the same device)
      if (mappingWithSameMac) {
        return false;
      }
    }
    
    // If we reach here:
    // - Device has a MAC address
    // - MAC source is 'arp' or 'local' (not 'mongodb')
    // - No macAddressMongoDB (no mapping for this IP)
    // - MAC address not found in loaded mappings
    // New if ARP/local, or if source was omitted — do not treat missing source as "from MongoDB".
    const s = device.macAddressSource;
    return s === 'arp' || s === 'local' || !s;
  }

  /**
   * Calculate the next available device number
   */
  private getNextDeviceNumber(): number {
    if (!this.deviceMappings || this.deviceMappings.length === 0) {
      return 1;
    }
    
    // Find the maximum device number
    const maxNumber = this.deviceMappings
      .map(m => m.deviceNumber)
      .filter(num => num !== null && num !== undefined)
      .reduce((max, num) => Math.max(max, num), 0);
    
    return maxNumber + 1;
  }

  /**
   * Show form to create a new device mapping
   * @param deviceData Optional device data to pre-populate the form
   */
  showCreateMappingForm(deviceData?: NetworkDevice): void {
    // Ensure modal is open if not already open
    if (!this.modalRef) {
      this.openDeviceMappingsModal();
      // Wait for modal to open, then show form
      setTimeout(() => {
        this.setCreateFormData(deviceData);
      }, 100);
    } else {
      // Modal is already open, set form data immediately and force change detection
      this.setCreateFormData(deviceData);
    }
  }

  /**
   * Set the create form data and show the form
   */
  private setCreateFormData(deviceData?: NetworkDevice): void {
    this.editingMapping = null;
    const nextDeviceNumber = this.getNextDeviceNumber();
    
    if (deviceData) {
      const macCand =
        deviceData.macAddress ||
        deviceData.macAddressARP ||
        deviceData.macAddressMongoDB;
      // Pre-populate form with device data (MAC editable: user can fix or fill if scan gave none)
      this.mappingForm = {
        ipAddress: deviceData.ipAddress || '',
        deviceName: deviceData.hostname || deviceData.ipAddress || '',
        macAddress: macCand ? String(macCand).trim() : '',
        deviceNumber: nextDeviceNumber,
        deviceType: deviceData.deviceType || '',
        deviceDescription: ''
      };
    } else {
      // Empty form
      this.mappingForm = {
        ipAddress: '',
        deviceName: '',
        macAddress: '',
        deviceNumber: nextDeviceNumber,
        deviceType: '',
        deviceDescription: ''
      };
    }
    this.showMappingForm = true;
    this.mappingsError = '';
    this.mappingsInfo = '';
    
    // Force immediate change detection to show the form without delay
    this.cdr.detectChanges();
  }

  /**
   * Open device mappings modal and pre-populate form with device data
   */
  openMappingModalForDevice(device: NetworkDevice): void {
    // Open the modal first
    this.openDeviceMappingsModal();
    
    // Load mappings first to ensure we can calculate the next device number
    this.isLoadingMappings = true;
    this.localNetworkService.getDeviceMappings().subscribe({
      next: (response) => {
        if (response && response.devices) {
          this.deviceMappings = response.devices;
        } else if (response && Array.isArray(response)) {
          this.deviceMappings = response;
        } else {
          this.deviceMappings = [];
        }
        this.isLoadingMappings = false;
        
        // Show the form with pre-populated data immediately
        this.showCreateMappingForm(device);
      },
      error: (error) => {
        this.isLoadingMappings = false;
        this.mappingsError = 'Erreur lors du chargement des mappings';
        // Still show the form even if loading failed
        setTimeout(() => {
          this.showCreateMappingForm(device);
        }, 100);
      }
    });
  }

  /**
   * Edit device in MongoDB - opens modal and finds existing mapping or creates new one
   */
  editDeviceInMongoDB(device: NetworkDevice): void {
    // Open the modal first
    this.openDeviceMappingsModal();
    
    // Load mappings to find existing mapping
    this.isLoadingMappings = true;
    this.localNetworkService.getDeviceMappings().subscribe({
      next: (response) => {
        if (response && response.devices) {
          this.deviceMappings = response.devices;
        } else if (response && Array.isArray(response)) {
          this.deviceMappings = response;
        } else {
          this.deviceMappings = [];
        }
        this.isLoadingMappings = false;
        
        // Normalize MAC addresses for comparison
        const normalizeMac = (mac: string | null | undefined): string => {
          if (!mac) return '';
          return mac.replace(/[:-]/g, '').toUpperCase();
        };
        
        const deviceMac = normalizeMac(device.macAddress || device.macAddressMongoDB);
        
        // Try to find existing mapping by IP or MAC address
        const existingMapping = this.deviceMappings.find(m => {
          const mappingMac = normalizeMac(m.macAddress);
          return m.ipAddress === device.ipAddress || 
                 (deviceMac && mappingMac && mappingMac === deviceMac);
        });
        
        // Show the form immediately
        if (existingMapping) {
          // Edit existing mapping
          this.editMapping(existingMapping);
        } else {
          // Create new mapping with device data
          this.showCreateMappingForm(device);
        }
      },
      error: (error) => {
        this.isLoadingMappings = false;
        this.mappingsError = 'Erreur lors du chargement des mappings';
        // Still show the form even if loading failed
        this.showCreateMappingForm(device);
      }
    });
  }

  /**
   * Show form to edit an existing device mapping
   */
  editMapping(mapping: any): void {
    // Ensure modal is open if not already open
    if (!this.modalRef) {
      this.openDeviceMappingsModal();
      // Wait for modal to open, then show form
      setTimeout(() => {
        this.setEditFormData(mapping);
      }, 100);
    } else {
      // Modal is already open, set form data immediately and force change detection
      this.setEditFormData(mapping);
    }
  }

  /**
   * Set the edit form data and show the form
   */
  private setEditFormData(mapping: any): void {
    // Set all data first
    this.editingMapping = mapping;
    this.mappingForm = {
      ipAddress: mapping.ipAddress || '',
      deviceName: mapping.deviceName || '',
      macAddress: mapping.macAddress || '',
      deviceNumber: mapping.deviceNumber || null,
      deviceType: mapping.deviceType || '',
      deviceDescription: mapping.deviceDescription || ''
    };
    this.showMappingForm = true;
    this.mappingsError = '';
    this.mappingsInfo = '';
    
    // Force immediate change detection to show the form without delay
    this.cdr.detectChanges();
  }

  /**
   * Cancel form editing
   */
  cancelMappingForm(): void {
    this.showMappingForm = false;
    this.editingMapping = null;
    this.mappingForm = {
      ipAddress: '',
      deviceName: '',
      macAddress: '',
      deviceNumber: null,
      deviceType: '',
      deviceDescription: ''
    };
    this.mappingsError = '';
  }

  /**
   * Save device mapping (create or update)
   */
  saveDeviceMapping(): void {
    if (!this.mappingForm.ipAddress || !this.mappingForm.deviceName) {
      this.mappingsError = 'IP address and device name are required';
      return;
    }

    this.isSavingMapping = true;
    this.mappingsError = '';
    this.mappingsInfo = '';

    const mappingData: any = {
      ipAddress: this.mappingForm.ipAddress.trim(),
      deviceName: this.mappingForm.deviceName.trim(),
      deviceType: this.mappingForm.deviceType ? this.mappingForm.deviceType.trim() : null,
      deviceDescription: this.mappingForm.deviceDescription ? this.mappingForm.deviceDescription.trim() : null
    };

    if (this.mappingForm.macAddress && this.mappingForm.macAddress.trim()) {
      mappingData.macAddress = this.mappingForm.macAddress.trim();
    }

    if (this.mappingForm.deviceNumber !== null && this.mappingForm.deviceNumber !== undefined) {
      mappingData.deviceNumber = this.mappingForm.deviceNumber;
    }

    const operation = this.editingMapping
      ? this.localNetworkService.updateDeviceMapping(this.editingMapping.id, mappingData)
      : this.localNetworkService.createDeviceMapping(mappingData);

    const isEdit = !!this.editingMapping;
    const macAddressToCleanup = this.mappingForm.macAddress ? this.mappingForm.macAddress.trim() : null;
    
    operation.subscribe({
      next: (response) => {
        this.ngZone.run(() => {
          this.isSavingMapping = false;
          this.showMappingForm = false;
          this.mappingsInfo = isEdit 
            ? 'Device mapping updated successfully' 
            : 'Device mapping created successfully';
          this.editingMapping = null;
          this.mappingsError = '';
          this.cdr.detectChanges();
          
          // If this was a new device (not edit) and has MAC address, remove from history
          if (!isEdit && macAddressToCleanup) {
            this.cleanupHistoryForMacAddress(macAddressToCleanup);
          }
          
          // Reload mappings after save (this will trigger device update automatically)
          setTimeout(() => {
            this.ngZone.run(() => {
              this.loadDeviceMappings();
            });
          }, 500);
        });
      },
      error: (error) => {
        this.ngZone.run(() => {
          this.isSavingMapping = false;
          if (error?.error?.message) {
            this.mappingsError = `Error: ${error.error.message}`;
          } else if (error?.error?.error) {
            this.mappingsError = `Error: ${error.error.error}`;
          } else {
            this.mappingsError = `Error: ${error?.message || 'Unknown error'}`;
          }
          this.cdr.detectChanges();
        });
      }
    });
  }

  /**
   * Delete device mapping with confirmation
   */
  deleteMapping(mapping: any): void {
    const confirmMessage = this.translateService.instant('LOCAL_NETWORK.DELETE_MAPPING_CONFIRM', {
      deviceName: mapping.deviceName,
      ipAddress: mapping.ipAddress
    });
    
    if (!confirm(confirmMessage)) {
      return;
    }

    this.mappingsError = '';
    this.mappingsInfo = this.translateService.instant('LOCAL_NETWORK.DELETING') || 'Deleting...';

    this.localNetworkService.deleteDeviceMapping(mapping.id).subscribe({
      next: (response) => {
        this.ngZone.run(() => {
          this.mappingsInfo = 'Device mapping deleted successfully';
          this.mappingsError = '';
          
          // Reset form if we were editing this mapping
          if (this.editingMapping && this.editingMapping.id === mapping.id) {
            this.editingMapping = null;
            this.showMappingForm = false;
          }
          
          this.cdr.detectChanges();
          
          // Reload mappings after delete
          setTimeout(() => {
            this.ngZone.run(() => {
              this.loadDeviceMappings();
              // Close modal after successful deletion
              this.closeDeviceMappingsModal();
            });
          }, 500);
        });
      },
      error: (error) => {
        this.ngZone.run(() => {
          this.mappingsInfo = '';
          if (error?.error?.message) {
            this.mappingsError = `Error: ${error.error.message}`;
          } else if (error?.error?.error) {
            this.mappingsError = `Error: ${error.error.error}`;
          } else {
            this.mappingsError = `Error: ${error?.message || 'Unknown error'}`;
          }
          this.cdr.detectChanges();
        });
      }
    });
  }

  getMacAddressSourceTooltip(device: any): string {
    if (device.macAddressConflict) {
      return `Conflict: MongoDB MAC (${device.macAddress}) differs from ARP MAC (${device.macAddressARP})`;
    }
    switch (device.macAddressSource) {
      case 'mongodb':
        return 'MAC address from MongoDB mapping';
      case 'arp':
        return 'MAC address from ARP table';
      case 'local':
        return 'MAC address from local interface';
      default:
        return 'MAC address source unknown';
    }
  }

  getMacAddressClass(device: any): string {
    if (device.macAddressSource === 'mongodb') {
      return 'text-primary';
    } else if (device.macAddressSource === 'arp') {
      return 'text-info';
    } else if (device.macAddressSource === 'local') {
      return 'text-secondary';
    } else {
      // Default color if source is unknown
      return 'text-secondary';
    }
  }

  getMacAddressColor(device: any): string {
    if (device.macAddressSource === 'mongodb') {
      return '#ff9800'; // Orange pour MongoDB
    } else if (device.macAddressSource === 'arp') {
      return '#28a745'; // Vert pour ARP (adresse MAC réelle du device réseau)
    } else if (device.macAddressSource === 'local') {
      return '#007bff'; // Bleu pour Local
    } else {
      // Default color if source is unknown - but this should not happen if MAC exists
      // If MAC exists but source is unknown, it might be from MongoDB but source wasn't set
      // In this case, we'll use orange (MongoDB) as the most likely source
      if (device.macAddress) {
        return '#ff9800'; // Orange par défaut si MAC existe mais source inconnue (probablement MongoDB)
      }
      return '#007bff'; // Bleu seulement si vraiment aucune MAC
    }
  }

  hasMacConflict(device: any): boolean {
    // Check if there's a conflict (both MAC addresses exist and are different)
    // Handle both boolean true and string "true" (JSON serialization)
    if (device.macAddressConflict === true || device.macAddressConflict === 'true' || device.macAddressConflict === 1) {
      return true;
    }
    // Also check if both MAC addresses exist and are different
    // ARP is now the primary MAC, MongoDB is stored in macAddressMongoDB
    if (device.macAddress && device.macAddressMongoDB) {
      const arpMac = device.macAddress.trim().toUpperCase();
      const mongoMac = device.macAddressMongoDB.trim().toUpperCase();
      if (arpMac !== mongoMac) {
        return true;
      }
    }
    // Legacy check for old format (macAddressARP)
    if (device.macAddress && device.macAddressARP) {
      const arpMac = device.macAddress.trim().toUpperCase();
      const arpMac2 = device.macAddressARP.trim().toUpperCase();
      if (arpMac !== arpMac2) {
        return true;
      }
    }
    return false;
  }

  /**
   * Normalize MAC to AA:BB:CC:DD:EE:FF (uppercase) for persistence.
   */
  private formatMacColonUpper(mac: string): string {
    const hex = mac.replace(/[:-]/g, '').replace(/\s/g, '').toUpperCase();
    if (hex.length !== 12 || !/^[0-9A-F]+$/.test(hex)) {
      return mac.trim();
    }
    return hex.match(/.{2}/g)!.join(':');
  }

  /**
   * Met à jour l'inventaire MongoDB avec la MAC détectée (ARP) lorsqu'elle diffère de celle stockée.
   */
  syncMacFromArpToMongoDB(device: NetworkDevice): void {
    if (!device.ipAddress || !device.macAddress || !this.hasMacConflict(device)) {
      return;
    }
    const mapping = this.deviceMappings.find(m => m.ipAddress === device.ipAddress);
    if (!mapping?.id) {
      window.alert(this.translateService.instant('LOCAL_NETWORK.SYNC_MAC_NO_MAPPING'));
      return;
    }
    const newMac = this.formatMacColonUpper(device.macAddress);
    const mappingData = {
      ipAddress: (mapping.ipAddress || '').trim(),
      deviceName: (mapping.deviceName || '').trim(),
      macAddress: newMac,
      deviceType: mapping.deviceType != null ? String(mapping.deviceType).trim() || null : null,
      deviceDescription: mapping.deviceDescription != null ? String(mapping.deviceDescription).trim() || null : null
    } as {
      ipAddress: string;
      deviceName: string;
      macAddress: string;
      deviceNumber?: number;
      deviceType: string | null;
      deviceDescription: string | null;
    };
    if (mapping.deviceNumber != null && mapping.deviceNumber !== undefined) {
      mappingData.deviceNumber = mapping.deviceNumber;
    }

    this.syncingMacIp = device.ipAddress;
    this.localNetworkService.updateDeviceMapping(mapping.id, mappingData).subscribe({
      next: () => {
        this.ngZone.run(() => {
          mapping.macAddress = newMac;
          device.macAddressConflict = false;
          device.macAddressMongoDB = newMac;
          device.macAddress = newMac;
          device.macAddressSource = 'mongodb';
          this.syncingMacIp = null;
          this.loadDeviceMappingsSilently();
          this.cdr.markForCheck();
        });
      },
      error: (err) => {
        this.ngZone.run(() => {
          this.syncingMacIp = null;
          const msg = err?.error?.message || err?.error?.error || err?.message
            || this.translateService.instant('LOCAL_NETWORK.SYNC_MAC_ERROR');
          window.alert(msg);
          this.cdr.markForCheck();
        });
      }
    });
  }

  openInventoryPreviewForDevice(device: NetworkDevice): void {
    this.inventoryPreviewDevice = device;
    this.inventoryPreviewMapping = null;
    this.inventoryPreviewError = '';
    this.isLoadingInventoryPreview = true;

    this.inventoryPreviewModalRef = this.modalService.open(this.inventoryPreviewModal, {
      size: 'lg',
      windowClass: 'slideshow-modal-wide',
      backdrop: 'static',
      keyboard: true,
      scrollable: true
    });

    this.localNetworkService.getDeviceMappings().subscribe({
      next: (response) => {
        this.ngZone.run(() => {
          let list: any[] = [];
          if (response?.devices) {
            list = response.devices;
          } else if (Array.isArray(response)) {
            list = response;
          }
          this.deviceMappings = list;
          this.inventoryPreviewMapping = this.findMappingRowForDevice(device, list);
          this.updateDevicesWithMappings();
          this.isLoadingInventoryPreview = false;
          this.cdr.markForCheck();
        });
      },
      error: (err) => {
        this.ngZone.run(() => {
          this.isLoadingInventoryPreview = false;
          if (err?.status === 403) {
            this.inventoryPreviewError = this.translateService.instant('LOCAL_NETWORK.INVENTORY_PREVIEW_FORBIDDEN');
          } else {
            this.inventoryPreviewError =
              err?.error?.message ||
              err?.message ||
              this.translateService.instant('LOCAL_NETWORK.INVENTORY_PREVIEW_LOAD_ERROR');
          }
          this.cdr.markForCheck();
        });
      }
    });
  }

  closeInventoryPreviewModal(): void {
    if (this.inventoryPreviewModalRef) {
      this.inventoryPreviewModalRef.close();
      this.inventoryPreviewModalRef = undefined;
    }
    this.inventoryPreviewDevice = null;
    this.inventoryPreviewMapping = null;
    this.inventoryPreviewError = '';
    this.isLoadingInventoryPreview = false;
  }

  navigateToEditInventoryFromPreview(): void {
    const d = this.inventoryPreviewDevice;
    if (!d) {
      return;
    }
    this.closeInventoryPreviewModal();
    setTimeout(() => this.editDeviceInMongoDB(d), 150);
  }

  navigateToAddInventoryFromPreview(): void {
    const d = this.inventoryPreviewDevice;
    if (!d) {
      return;
    }
    this.closeInventoryPreviewModal();
    setTimeout(() => this.openMappingModalForDevice(d), 150);
  }

  navigateToFullInventoryFromPreview(): void {
    this.closeInventoryPreviewModal();
    setTimeout(() => this.openDeviceMappingsModal(), 150);
  }

  /**
   * Open MAC vendor mappings modal and load data from MongoDB
   */
  openMacVendorMappingsModal(): void {
    this.isLoadingMacVendorMappings = true;
    this.macVendorMappings = [];
    this.macVendorMappingsError = '';
    this.macVendorMappingsInfo = '';
    
    this.macVendorMappingsModalRef = this.modalService.open(this.macVendorMappingsModal, {
      size: 'xl',
      windowClass: 'slideshow-modal-wide',
      backdrop: 'static',
      keyboard: true
    });

    this.loadMacVendorMappings();
  }

  loadMacVendorMappings(): void {
    this.isLoadingMacVendorMappings = true;
    this.macVendorMappingsError = '';
    this.macVendorMappingsInfo = '';
    
    this.localNetworkService.getMacVendorMappings().subscribe({
      next: (response) => {
        if (response && response.mappings) {
          this.macVendorMappings = response.mappings;
          this.macVendorMappingsError = '';
          if (this.macVendorMappings.length === 0) {
            this.macVendorMappingsInfo = 'La collection MongoDB est vide. Utilisez le bouton "Ajouter" pour créer un nouveau mapping.';
          }
        } else if (response && Array.isArray(response)) {
          // Handle case where response is directly an array
          this.macVendorMappings = response;
          this.macVendorMappingsError = '';
          if (this.macVendorMappings.length === 0) {
            this.macVendorMappingsInfo = 'La collection MongoDB est vide. Utilisez le bouton "Ajouter" pour créer un nouveau mapping.';
          }
        } else {
          this.macVendorMappings = [];
          this.macVendorMappingsInfo = 'Aucune donnée trouvée dans la réponse. La collection MongoDB est peut-être vide.';
        }
        
        // Initialize sorted array - sort by OUI by default
        this.macVendorSortColumn = 'oui';
        this.macVendorSortDirection = 'asc';
        this.sortedMacVendorMappings = [...this.macVendorMappings].sort((a, b) => {
          const aValue = (a.oui || '').toLowerCase();
          const bValue = (b.oui || '').toLowerCase();
          if (aValue < bValue) return -1;
          if (aValue > bValue) return 1;
          return 0;
        });
        
        this.isLoadingMacVendorMappings = false;
        this.cdr.detectChanges();
      },
      error: (error) => {
        this.isLoadingMacVendorMappings = false;
        this.macVendorMappings = [];
        
        if (error?.status === 403) {
          this.macVendorMappingsError = 'Accès refusé. Vous devez avoir le rôle administrateur.';
        } else if (error?.status === 404) {
          this.macVendorMappingsError = 'Endpoint non trouvé. Vérifiez la configuration du backend.';
        } else if (error?.error?.message) {
          this.macVendorMappingsError = `Erreur: ${error.error.message}`;
        } else {
          this.macVendorMappingsError = `Erreur lors du chargement: ${error?.message || 'Erreur inconnue'}`;
        }
        
        this.cdr.detectChanges();
      }
    });
  }

  /**
   * Close MAC vendor mappings modal
   */
  closeMacVendorMappingsModal(): void {
    if (this.macVendorMappingsModalRef) {
      this.macVendorMappingsModalRef.close();
      this.macVendorMappingsModalRef = undefined;
    }
  }

  /**
   * Sort MAC vendor mappings by column
   */
  sortMacVendorMappings(column: string): void {
    if (this.macVendorSortColumn === column) {
      // Toggle direction if same column
      this.macVendorSortDirection = this.macVendorSortDirection === 'asc' ? 'desc' : 'asc';
    } else {
      // New column, start with ascending
      this.macVendorSortColumn = column;
      this.macVendorSortDirection = 'asc';
    }

    this.sortedMacVendorMappings = [...this.macVendorMappings].sort((a, b) => {
      let aValue: any;
      let bValue: any;

      if (column === 'oui') {
        aValue = (a.oui || '').toLowerCase();
        bValue = (b.oui || '').toLowerCase();
      } else if (column === 'vendor') {
        aValue = (a.vendor || '').toLowerCase();
        bValue = (b.vendor || '').toLowerCase();
      } else if (column === 'dateCreation') {
        aValue = a.dateCreation ? new Date(a.dateCreation).getTime() : 0;
        bValue = b.dateCreation ? new Date(b.dateCreation).getTime() : 0;
      } else if (column === 'dateModification') {
        aValue = a.dateModification ? new Date(a.dateModification).getTime() : 0;
        bValue = b.dateModification ? new Date(b.dateModification).getTime() : 0;
      } else {
        return 0;
      }

      if (aValue < bValue) {
        return this.macVendorSortDirection === 'asc' ? -1 : 1;
      } else if (aValue > bValue) {
        return this.macVendorSortDirection === 'asc' ? 1 : -1;
      }
      return 0;
    });

    this.cdr.detectChanges();
  }

  /**
   * Get sort icon for MAC vendor mapping column header
   */
  getMacVendorSortIcon(column: string): string {
    if (this.macVendorSortColumn !== column) {
      return 'fa-sort';
    }
    return this.macVendorSortDirection === 'asc' ? 'fa-sort-up' : 'fa-sort-down';
  }

  /**
   * Show form to create a new MAC vendor mapping
   */
  showCreateMacVendorMappingForm(): void {
    this.editingMacVendorMapping = null;
    this.macVendorMappingForm = {
      oui: '',
      vendor: ''
    };
    this.showMacVendorMappingForm = true;
    this.macVendorMappingsError = '';
    this.macVendorMappingsInfo = '';
  }

  /**
   * Show form to edit an existing MAC vendor mapping
   */
  editMacVendorMapping(mapping: any): void {
    this.editingMacVendorMapping = mapping;
    this.macVendorMappingForm = {
      oui: mapping.oui || '',
      vendor: mapping.vendor || ''
    };
    this.showMacVendorMappingForm = true;
    this.macVendorMappingsError = '';
    this.macVendorMappingsInfo = '';
  }

  /**
   * Cancel form editing
   */
  cancelMacVendorMappingForm(): void {
    this.showMacVendorMappingForm = false;
    this.editingMacVendorMapping = null;
    this.macVendorMappingForm = {
      oui: '',
      vendor: ''
    };
    this.macVendorMappingsError = '';
  }

  /**
   * Save MAC vendor mapping (create or update)
   */
  saveMacVendorMapping(): void {
    if (!this.macVendorMappingForm.oui || !this.macVendorMappingForm.vendor) {
      this.macVendorMappingsError = 'OUI et vendor sont requis';
      return;
    }

    // Normalize OUI format
    let oui = this.macVendorMappingForm.oui.trim().toUpperCase().replace(/-/g, ':');
    
    // Validate OUI format
    if (!oui.match(/^([0-9A-F]{2}:){2}[0-9A-F]{2}$/)) {
      this.macVendorMappingsError = 'Format OUI invalide. Format attendu: XX:XX:XX (ex: 00:11:22)';
      return;
    }

    this.isSavingMacVendorMapping = true;
    this.macVendorMappingsError = '';
    this.macVendorMappingsInfo = '';

    const mappingData: any = {
      oui: oui,
      vendor: this.macVendorMappingForm.vendor.trim()
    };

    const operation = this.editingMacVendorMapping
      ? this.localNetworkService.updateMacVendorMapping(this.editingMacVendorMapping.id, mappingData)
      : this.localNetworkService.createMacVendorMapping(mappingData);

    const isEdit = !!this.editingMacVendorMapping;
    operation.subscribe({
      next: (response) => {
        this.ngZone.run(() => {
          this.isSavingMacVendorMapping = false;
          this.showMacVendorMappingForm = false;
          this.macVendorMappingsInfo = isEdit 
            ? 'MAC vendor mapping mis à jour avec succès' 
            : 'MAC vendor mapping créé avec succès';
          this.editingMacVendorMapping = null;
          this.macVendorMappingsError = '';
          this.cdr.detectChanges();
          
          // Reload mappings after save
          setTimeout(() => {
            this.ngZone.run(() => {
              this.loadMacVendorMappings();
            });
          }, 500);
        });
      },
      error: (error) => {
        this.ngZone.run(() => {
          this.isSavingMacVendorMapping = false;
          if (error?.error?.message) {
            this.macVendorMappingsError = `Erreur: ${error.error.message}`;
          } else if (error?.error?.error) {
            this.macVendorMappingsError = `Erreur: ${error.error.error}`;
          } else {
            this.macVendorMappingsError = `Erreur: ${error?.message || 'Erreur inconnue'}`;
          }
          this.cdr.detectChanges();
        });
      }
    });
  }

  /**
   * Delete MAC vendor mapping with confirmation
   */
  deleteMacVendorMapping(mapping: any): void {
    if (!confirm(`Êtes-vous sûr de vouloir supprimer le mapping pour ${mapping.oui} (${mapping.vendor})?`)) {
      return;
    }

    this.macVendorMappingsError = '';
    this.macVendorMappingsInfo = 'Suppression...';

    this.localNetworkService.deleteMacVendorMapping(mapping.id).subscribe({
      next: (response) => {
        this.ngZone.run(() => {
          this.macVendorMappingsInfo = 'MAC vendor mapping supprimé avec succès';
          this.macVendorMappingsError = '';
          this.cdr.detectChanges();
          
          // Reload mappings after delete
          setTimeout(() => {
            this.ngZone.run(() => {
              this.loadMacVendorMappings();
            });
          }, 500);
        });
      },
      error: (error) => {
        this.ngZone.run(() => {
          this.macVendorMappingsInfo = '';
          if (error?.error?.message) {
            this.macVendorMappingsError = `Erreur: ${error.error.message}`;
          } else if (error?.error?.error) {
            this.macVendorMappingsError = `Erreur: ${error.error.error}`;
          } else {
            this.macVendorMappingsError = `Erreur: ${error?.message || 'Erreur inconnue'}`;
          }
          this.cdr.detectChanges();
        });
      }
    });
  }

  /**
   * Load shared local-network switch states from MongoDB (global for all users).
   */
  loadLocalNetworkGlobalPrefs(startScanAfterLoad = false): void {
    this.isLoadingGlobalPrefs = true;
    this.isLoadingSchedulerStatus = true;
    this.localNetworkService.getLocalNetworkGlobalPrefs().subscribe({
      next: (prefs) => {
        this.ngZone.run(() => {
          this.isLoadingGlobalPrefs = false;
          this.isLoadingSchedulerStatus = false;
          if (prefs) {
            if (prefs.useExternalVendorAPI !== undefined) {
              this.useExternalVendorAPI = !!prefs.useExternalVendorAPI;
            }
            if (prefs.scanSchedulerEnabled !== undefined) {
              this.scanSchedulerEnabled = !!prefs.scanSchedulerEnabled;
            }
            if (prefs.showOnlyUnknownDevices !== undefined) {
              this.showOnlyUnknownDevices = !!prefs.showOnlyUnknownDevices;
            }
            if (prefs.showOnlyMacConflictDevices !== undefined) {
              this.showOnlyMacConflictDevices = !!prefs.showOnlyMacConflictDevices;
            }
            if (prefs.wifiScanUseBackend !== undefined) {
              this.wifiScanUseBackend = !!prefs.wifiScanUseBackend;
            }
          }
          this.cdr.detectChanges();
          if (startScanAfterLoad) {
            this.scheduleScanProgressTimer(() => this.startScan(), 300);
          }
        });
      },
      error: (error) => {
        this.ngZone.run(() => {
          this.isLoadingGlobalPrefs = false;
          this.isLoadingSchedulerStatus = false;
          console.error('Error loading local network global prefs:', error);
          this.cdr.detectChanges();
          if (startScanAfterLoad) {
            this.scheduleScanProgressTimer(() => this.startScan(), 300);
          }
        });
      }
    });
  }

  onUseExternalVendorApiChange(value: boolean): void {
    this.useExternalVendorAPI = !!value;
    this.persistLocalNetworkGlobalPrefs({ useExternalVendorAPI: this.useExternalVendorAPI });
  }

  onShowOnlyUnknownDevicesChange(value: boolean): void {
    this.showOnlyUnknownDevices = !!value;
    this.persistLocalNetworkGlobalPrefs({ showOnlyUnknownDevices: this.showOnlyUnknownDevices });
  }

  onShowOnlyMacConflictDevicesChange(value: boolean): void {
    this.showOnlyMacConflictDevices = !!value;
    this.persistLocalNetworkGlobalPrefs({ showOnlyMacConflictDevices: this.showOnlyMacConflictDevices });
  }

  private persistLocalNetworkGlobalPrefs(partial: {
    useExternalVendorAPI?: boolean;
    scanSchedulerEnabled?: boolean;
    showOnlyUnknownDevices?: boolean;
    showOnlyMacConflictDevices?: boolean;
    wifiScanUseBackend?: boolean;
  }): void {
    this.localNetworkService.setLocalNetworkGlobalPrefs(partial).subscribe({
      next: (prefs) => {
        if (this.destroyed) {
          return;
        }
        this.ngZone.run(() => {
          if (this.destroyed) {
            return;
          }
          if (prefs.useExternalVendorAPI !== undefined) {
            this.useExternalVendorAPI = !!prefs.useExternalVendorAPI;
          }
          if (prefs.scanSchedulerEnabled !== undefined) {
            this.scanSchedulerEnabled = !!prefs.scanSchedulerEnabled;
          }
          if (prefs.showOnlyUnknownDevices !== undefined) {
            this.showOnlyUnknownDevices = !!prefs.showOnlyUnknownDevices;
          }
          if (prefs.showOnlyMacConflictDevices !== undefined) {
            this.showOnlyMacConflictDevices = !!prefs.showOnlyMacConflictDevices;
          }
          if (prefs.wifiScanUseBackend !== undefined) {
            this.wifiScanUseBackend = !!prefs.wifiScanUseBackend;
          }
          this.cdr.detectChanges();
        });
      },
      error: (error) => {
        console.error('Error saving local network global prefs:', error);
      }
    });
  }

  /**
   * @deprecated Use loadLocalNetworkGlobalPrefs — kept for callers that only refresh scheduler flag.
   */
  loadScanSchedulerStatus(): void {
    this.loadLocalNetworkGlobalPrefs();
  }

  /**
   * Load scan scheduler interval from backend
   */
  loadScanSchedulerInterval(): void {
    this.localNetworkService.getScanSchedulerInterval().subscribe({
      next: (response) => {
        this.ngZone.run(() => {
          if (response && response.intervalMinutes !== undefined) {
            this.scanIntervalMinutes = response.intervalMinutes;
            console.log('Scan scheduler interval loaded:', this.scanIntervalMinutes, 'minutes');
          } else {
            console.warn('Invalid response from getScanSchedulerInterval:', response);
            this.scanIntervalMinutes = 10; // Default
          }
          this.cdr.detectChanges();
        });
      },
      error: (error) => {
        this.ngZone.run(() => {
          // Default to 10 minutes on error
          this.scanIntervalMinutes = 10;
          console.error('Error loading scan scheduler interval:', error);
          this.cdr.detectChanges();
        });
      }
    });
  }

  /**
   * Toggle scan scheduler enabled status
   */
  toggleScanScheduler(): void {
    // Prevent multiple clicks while loading
    if (this.isLoadingSchedulerStatus) {
      return;
    }
    
    const newValue = !this.scanSchedulerEnabled;
    // Optimistically update UI
    this.scanSchedulerEnabled = newValue;
    this.isLoadingSchedulerStatus = true;
    
    this.localNetworkService.setLocalNetworkGlobalPrefs({ scanSchedulerEnabled: newValue }).subscribe({
      next: (prefs) => {
        this.ngZone.run(() => {
          this.isLoadingSchedulerStatus = false;
          if (prefs.scanSchedulerEnabled !== undefined) {
            this.scanSchedulerEnabled = !!prefs.scanSchedulerEnabled;
          }
          this.cdr.detectChanges();
        });
      },
      error: (error) => {
        this.ngZone.run(() => {
          this.isLoadingSchedulerStatus = false;
          // Revert on error
          this.scanSchedulerEnabled = !newValue;
          this.cdr.detectChanges();
          console.error('Error updating scheduler status:', error);
          alert('Erreur lors de la mise à jour du statut du planificateur: ' + (error.error?.message || error.message || 'Erreur inconnue'));
        });  
      }
    });
  }

  /**
   * Open new device history modal and load data from MongoDB
   */
  openNewDeviceHistoryModal(): void {
    this.isLoadingNewDeviceHistory = true;
    this.newDeviceHistory = [];
    this.newDeviceHistoryError = '';
    this.newDeviceHistoryInfo = '';
    
    this.newDeviceHistoryModalRef = this.modalService.open(this.newDeviceHistoryModal, {
      size: 'xl',
      windowClass: 'slideshow-modal-wide',
      backdrop: 'static',
      keyboard: true
    });

    this.loadNewDeviceHistory();
  }

  /**
   * Load new device history from MongoDB
   */
  loadNewDeviceHistory(): void {
    this.isLoadingNewDeviceHistory = true;
    this.newDeviceHistoryError = '';
    this.newDeviceHistoryInfo = '';
    
    this.localNetworkService.getNewDeviceHistory().subscribe({
      next: (response) => {
        if (response && response.history) {
          this.newDeviceHistory = response.history;
          this.newDeviceHistoryError = '';
          if (this.newDeviceHistory.length === 0) {
            this.newDeviceHistoryInfo = 'Aucun historique trouvé. L\'historique sera rempli automatiquement lorsque de nouveaux appareils seront détectés.';
          }
        } else if (response && Array.isArray(response)) {
          this.newDeviceHistory = response;
          this.newDeviceHistoryError = '';
          if (this.newDeviceHistory.length === 0) {
            this.newDeviceHistoryInfo = 'Aucun historique trouvé. L\'historique sera rempli automatiquement lorsque de nouveaux appareils seront détectés.';
          }
        } else {
          this.newDeviceHistory = [];
          this.newDeviceHistoryInfo = this.translateService.instant('LOCAL_NETWORK.NO_HISTORY_DATA');
        }
        
        // Initialize sorted array - sort by detection date descending by default
        this.newDeviceHistorySortColumn = 'detectionDate';
        this.newDeviceHistorySortDirection = 'desc';
        this.sortedNewDeviceHistory = [...this.newDeviceHistory].sort((a, b) => {
          const aDate = a.detectionDate ? new Date(a.detectionDate).getTime() : 0;
          const bDate = b.detectionDate ? new Date(b.detectionDate).getTime() : 0;
          return bDate - aDate; // Descending by default (newest first)
        });
        
        this.isLoadingNewDeviceHistory = false;
        this.cdr.detectChanges();
      },
      error: (error) => {
        this.isLoadingNewDeviceHistory = false;
        this.newDeviceHistory = [];
        
        if (error?.status === 403) {
          this.newDeviceHistoryError = 'Accès refusé. Vous devez avoir le rôle administrateur.';
        } else if (error?.status === 404) {
          this.newDeviceHistoryError = 'Endpoint non trouvé. Vérifiez la configuration du backend.';
        } else if (error?.error?.message) {
          this.newDeviceHistoryError = `Erreur: ${error.error.message}`;
        } else {
          this.newDeviceHistoryError = `Erreur lors du chargement: ${error?.message || 'Erreur inconnue'}`;
        }
        
        this.cdr.detectChanges();
      }
    });
  }

  /**
   * Close new device history modal
   */
  closeNewDeviceHistoryModal(): void {
    if (this.newDeviceHistoryModalRef) {
      this.newDeviceHistoryModalRef.close();
      this.newDeviceHistoryModalRef = undefined;
    }
  }

  /**
   * Sort new device history by column
   */
  sortNewDeviceHistory(column: string): void {
    if (this.newDeviceHistorySortColumn === column) {
      // Toggle direction if same column
      this.newDeviceHistorySortDirection = this.newDeviceHistorySortDirection === 'asc' ? 'desc' : 'asc';
    } else {
      // New column, start with descending for date, ascending for others
      this.newDeviceHistorySortColumn = column;
      this.newDeviceHistorySortDirection = column === 'detectionDate' ? 'desc' : 'asc';
    }

    this.sortedNewDeviceHistory = [...this.newDeviceHistory].sort((a, b) => {
      let aValue: any;
      let bValue: any;

      if (column === 'ipAddress') {
        aValue = a.ipAddress || '';
        bValue = b.ipAddress || '';
        // Sort IP addresses numerically
        const aParts = aValue.split('.').map((p: string) => parseInt(p, 10));
        const bParts = bValue.split('.').map((p: string) => parseInt(p, 10));
        for (let i = 0; i < 4; i++) {
          const aPart = aParts[i] || 0;
          const bPart = bParts[i] || 0;
          if (aPart !== bPart) {
            return this.newDeviceHistorySortDirection === 'asc' ? aPart - bPart : bPart - aPart;
          }
        }
        return 0;
      } else if (column === 'hostname') {
        aValue = (a.hostname || '').toLowerCase();
        bValue = (b.hostname || '').toLowerCase();
      } else if (column === 'macAddress') {
        aValue = (a.macAddress || '').toLowerCase();
        bValue = (b.macAddress || '').toLowerCase();
      } else if (column === 'vendor') {
        aValue = (a.vendor || '').toLowerCase();
        bValue = (b.vendor || '').toLowerCase();
      } else if (column === 'deviceType') {
        aValue = (a.deviceType || '').toLowerCase();
        bValue = (b.deviceType || '').toLowerCase();
      } else if (column === 'detectionDate') {
        aValue = a.detectionDate ? new Date(a.detectionDate).getTime() : 0;
        bValue = b.detectionDate ? new Date(b.detectionDate).getTime() : 0;
      } else {
        return 0;
      }

      if (aValue < bValue) {
        return this.newDeviceHistorySortDirection === 'asc' ? -1 : 1;
      } else if (aValue > bValue) {
        return this.newDeviceHistorySortDirection === 'asc' ? 1 : -1;
      }
      return 0;
    });

    this.cdr.detectChanges();
  }

  /**
   * Get sort icon for new device history column header
   */
  getNewDeviceHistorySortIcon(column: string): string {
    if (this.newDeviceHistorySortColumn !== column) {
      return 'fa-sort';
    }
    return this.newDeviceHistorySortDirection === 'asc' ? 'fa-sort-up' : 'fa-sort-down';
  }

  /**
   * Clear all new device history entries
   */
  clearNewDeviceHistory(): void {
    const confirmMessage = this.translateService.instant('LOCAL_NETWORK.CLEAR_HISTORY_CONFIRM');
    if (!confirm(confirmMessage)) {
      return;
    }

    this.newDeviceHistoryError = '';
    this.newDeviceHistoryInfo = 'Suppression en cours...';

    this.localNetworkService.clearNewDeviceHistory().subscribe({
      next: (response) => {
        this.ngZone.run(() => {
          this.newDeviceHistoryInfo = `Historique vidé avec succès. ${response.deletedCount || 0} entrée(s) supprimée(s).`;
          this.newDeviceHistoryError = '';
          this.cdr.detectChanges();
          
          // Reload history after clear
          setTimeout(() => {
            this.ngZone.run(() => {
              this.loadNewDeviceHistory();
            });
          }, 500);
        });
      },
      error: (error) => {
        this.ngZone.run(() => {
          this.newDeviceHistoryInfo = '';
          if (error?.error?.message) {
            this.newDeviceHistoryError = `Erreur: ${error.error.message}`;
          } else if (error?.error?.error) {
            this.newDeviceHistoryError = `Erreur: ${error.error.error}`;
          } else {
            this.newDeviceHistoryError = `Erreur: ${error?.message || 'Erreur inconnue'}`;
          }
          this.cdr.detectChanges();
        });
      }
    });
  }

  /**
   * Add a history entry to MongoDB and remove all entries with the same MAC address from history
   */
  addHistoryEntryToMongoDB(entry: any): void {
    if (!entry || !entry.macAddress) {
      const errorMsg = this.translateService.instant('LOCAL_NETWORK.ERROR_ADDING_DEVICE_NO_MAC');
      alert(errorMsg);
      return;
    }

    // Convert history entry to NetworkDevice format
    const device: NetworkDevice = {
      ipAddress: entry.ipAddress || '',
      hostname: entry.hostname || null,
      macAddress: entry.macAddress || '',
      vendor: entry.vendor || null,
      deviceType: entry.deviceType || null,
      os: entry.os || null,
      openPorts: entry.openPorts ? entry.openPorts.split(', ').map((p: string) => parseInt(p.trim(), 10)).filter((p: number) => !isNaN(p)) : [],
      status: 'online',
      lastSeen: entry.detectionDate ? new Date(entry.detectionDate) : new Date()
    };

    // Open the device mappings modal and pre-populate form with device data
    // The cleanup will happen automatically in saveDeviceMapping when the device is saved
    this.openMappingModalForDevice(device);
  }

  /**
   * Clean up history entries for a specific MAC address after device is saved to MongoDB
   */
  private cleanupHistoryForMacAddress(macAddress: string): void {
    if (!macAddress || macAddress.trim() === '') {
      return;
    }

    // Normalize MAC address (remove colons, dashes, spaces, convert to uppercase)
    const normalizedMac = macAddress.trim().toUpperCase().replace(/[:-]/g, '').replace(/\s/g, '');

    // Delete all history entries with this MAC address
    this.localNetworkService.deleteNewDeviceHistoryByMac(normalizedMac).subscribe({
      next: (response) => {
        this.ngZone.run(() => {
          console.log(`Removed ${response.deletedCount || 0} history entries for MAC: ${normalizedMac}`);
          // Reload history after cleanup if modal is still open
          if (this.newDeviceHistoryModalRef) {
            this.loadNewDeviceHistory();
          }
        });
      },
      error: (error) => {
        this.ngZone.run(() => {
          console.error(`Error removing history entries for MAC ${normalizedMac}:`, error);
        });
      }
    });
  }

  @HostListener('document:keydown.escape')
  onSkinEscape(): void {
    if (this.skinMenuOpen) {
      this.skinMenuOpen = false;
      this.cdr.markForCheck();
    }
  }

  @HostListener('document:click', ['$event'])
  onSkinDocumentClick(event: MouseEvent): void {
    const target = event.target as HTMLElement | null;
    if (this.skinMenuOpen && !target?.closest('.radio-skin-picker')) {
      this.skinMenuOpen = false;
      this.cdr.markForCheck();
    }
  }
  get sortedSkins(): MediaSkinId[] {
    const pinned = new Set<string>([...this.illusionSkins, ...this.sceneSkins, 'standard', 'standard2']);
    const lang = this.translateService.currentLang || this.translateService.getDefaultLang() || 'fr';
    return MEDIA_SKIN_IDS.filter((skin) => !pinned.has(skin)).sort((a, b) =>
      this.translateService.instant(this.skinNameKey(a)).localeCompare(
        this.translateService.instant(this.skinNameKey(b)),
        lang,
        { sensitivity: 'base' }
      )
    );
  }

  trackSkin(_index: number, skin: MediaSkinId): string {
    return skin;
  }

  skinNameKey(skin: string): string {
    return 'RADIO.SKIN_' + skin.toUpperCase();
  }

  skinDescKey(skin: string): string {
    return 'RADIO.SKIN_' + skin.toUpperCase() + '_DESC';
  }

  toggleSkinMenu(event: Event): void {
    event.stopPropagation();
    this.skinMenuOpen = !this.skinMenuOpen;
    this.cdr.markForCheck();
  }

  setSkin(skin: MediaSkinId): void {
    this.radioSkin = skin;
    this.skinMenuOpen = false;
    this.skinChosen = true;
    writeMediaSkin(skin);
    this.skinLoadSub?.unsubscribe();
    this.skinLoadSub = this.api.saveRadioSkin(skin).pipe(catchError(() => of(null))).subscribe();
    this.cdr.markForCheck();
  }

  private readonly onSharedSkin = (): void => {
    const next = readMediaSkin();
    if (!next || next === this.radioSkin) {
      return;
    }
    this.radioSkin = next;
    this.skinChosen = true;
    this.cdr.markForCheck();
  };

  private restoreSkin(): void {
    const local = readMediaSkin();
    this.radioSkin = local ?? 'classic';
    this.skinLoadSub = this.api.getRadioSkin().pipe(catchError(() => of(null))).subscribe((remote) => {
      if (this.skinChosen) {
        return;
      }
      const next = mediaSkinAfterAccountLoad(remote);
      if (next.skin) {
        this.radioSkin = next.skin;
        writeMediaSkin(next.skin, false);
        if (next.keepLocal) {
          this.api.saveRadioSkin(next.skin).pipe(catchError(() => of(null))).subscribe();
        }
      } else if (local) {
        writeMediaSkin(local, false);
        this.api.saveRadioSkin(local).pipe(catchError(() => of(null))).subscribe();
      }
      this.cdr.markForCheck();
    });
  }
}

