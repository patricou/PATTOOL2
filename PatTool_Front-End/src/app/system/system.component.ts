import { Component, OnInit, OnDestroy, ChangeDetectorRef } from '@angular/core';
import { MondeSkinPickerComponent } from '../shared/monde-skin-picker.component';
import { MondeSkinController } from '../shared/monde-skin.controller';
import { MONDE_SKIN_HOST } from '../shared/monde-skin-host';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HttpClient, HttpHeaders, HttpClientModule } from '@angular/common/http';
import { DomSanitizer, SafeHtml } from '@angular/platform-browser';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { NgbModule } from '@ng-bootstrap/ng-bootstrap';
import { CacheService } from '../services/cache.service';
import { ExceptionReportService } from '../services/exception-report.service';
import { MembersService } from '../services/members.service';
import { Member } from '../model/member';
import { UserConnectionLog } from '../model/user-connection-log';
import { ElementEvenementComponent } from '../evenements/element-evenement/element-evenement.component';
import { NavigationButtonsModule } from '../shared/navigation-buttons/navigation-buttons.module';
import { KeycloakService } from '../keycloak/keycloak.service';
import { environment } from '../../environments/environment';
import { Observable, from, of } from 'rxjs';
import { switchMap, catchError } from 'rxjs/operators';
import { DiscussionService } from '../services/discussion.service';
import { MediaCatalogCacheToolbarComponent } from '../shared/media-catalog-cache-toolbar/media-catalog-cache-toolbar.component';

@Component({
  selector: 'app-system',
  templateUrl: './system.component.html',
  styleUrls: ['./system.component.css'],
  host: { ...MONDE_SKIN_HOST, class: 'pat-skin-host pat-family-page' },
  standalone: true,
  imports: [
    MondeSkinPickerComponent,
    CommonModule,
    FormsModule,
    HttpClientModule,
    TranslateModule,
    NgbModule,
    NavigationButtonsModule,
    MediaCatalogCacheToolbarComponent
  ]
})
export class SystemComponent implements OnInit, OnDestroy {
  readonly skin = new MondeSkinController();

  saveMessage: string = '';
  loadMessage: string = '';
  clearMessage: string = '';
  saveMessageVisible: boolean = false;
  loadMessageVisible: boolean = false;
  clearMessageVisible: boolean = false;
  isSaving: boolean = false;
  isLoading: boolean = false;
  isClearing: boolean = false;
  isShuttingDown: boolean = false;
  shutdownMessage: string = '';
  shutdownMessageVisible: boolean = false;
  isShutdownAuthorized: boolean = false;
  isClearCacheAuthorized: boolean = false;
  isDeleteConnectionLogsAuthorized: boolean = false;
  isSaveCacheAuthorized: boolean = false;
  isLoadCacheAuthorized: boolean = false;
  user: Member = new Member("", "", "", "", "", [], "");

  // Cache Statistics
  cacheStats: any = null;
  frontendCacheStats: any = null;
  isLoadingStats: boolean = false;
  statsError: string = '';

  // Full PatTool cache registry
  cacheRegistry: any[] = [];
  cacheRegistryCategories: string[] = [];
  isLoadingRegistry: boolean = false;
  registryError: string = '';
  clearingCacheId: string | null = null;
  /** Cache ids whose Rafraîchir button should show a spinner. */
  refreshingCacheIds: string[] = [];
  isClearingAllCaches: boolean = false;
  isRefreshingMediaCatalog: boolean = false;
  registryMessage: string = '';
  registryMessageVisible: boolean = false;
  selectedRegistryCategory: string = 'all';
  registrySearch: string = '';
  openSection: string | null = null;
  registrySortColumn: 'category' | 'name' | 'records' | '' = '';
  registrySortDirection: 'asc' | 'desc' = 'asc';

  dbCollections: any[] = [];
  dbUserRows: any[] = [];
  dbCollectionCount = 0;
  dbRecordCount = 0;
  isLoadingDb = false;
  isLoadingDbUsers = false;
  dbError = '';
  dbUserError = '';
  dbSearch = '';
  dbCollectionSortColumn: 'name' | 'count' | '' = 'name';
  dbCollectionSortDirection: 'asc' | 'desc' = 'asc';
  dbUserSortColumn: 'user' | 'collection' | 'count' | '' = 'user';
  dbUserSortDirection: 'asc' | 'desc' = 'asc';
  selectedCacheIds: string[] = [];
  isClearingSelectedCaches: boolean = false;

  /** The ~10 media caches refreshed together by « Rafraîchir les catalogues média ». */
  private readonly MEDIA_BATCH_IDS: string[] = [
    'media-catalog',
    'tv-catalog',
    'tv-epg',
    'radio-catalog',
    'archive-org',
    'france-tv-live',
    'tf1-live',
    'm6-live',
    'canal-live',
    'arte-replay'
  ];

  // Performance Statistics
  performanceStats: any = null;
  private pageLoadStartTime: number = 0;

  // Additional Debug Info (from home-evenements)
  fileThumbnailsCacheCount: number = 0;
  pendingThumbnailLoadsCount: number = 0;
  compressionCacheCount: number = 0;
  compressionCacheSizeMB: number = 0;
  hostMemoryUsage: string = 'N/A';
  hostMemoryUsagePercent: number = 0;
  jvmMemoryUsage: string = 'N/A';
  jvmMemoryUsagePercent: number = 0;
  jvmStatus: string = 'OK';
  isLoadingAdditionalStats: boolean = false;

  // Exception Report properties
  isSendingReport: boolean = false;
  reportMessage: string = '';
  reportError: string = '';
  isLoadingPreview: boolean = false;
  previewError: string = '';
  reportHtml: SafeHtml | null = null;
  isPreviewVisible: boolean = false;

  constructor(
    private _cacheService: CacheService,
    private exceptionReportService: ExceptionReportService,
    private sanitizer: DomSanitizer,
    private translate: TranslateService,
    private _memberService: MembersService,
    private _http: HttpClient,
    private _keycloakService: KeycloakService,
    private discussionService: DiscussionService,
    private cdr: ChangeDetectorRef
  ) { }

  // Connection Logs properties
  isConnectionLogsVisible: boolean = false;
  isLoadingConnectionLogs: boolean = false;
  connectionLogs: UserConnectionLog[] = [];
  connectionLogsError: string = '';
  connectionLogsStartDate: Date = new Date();
  connectionLogsEndDate: Date = new Date();
  connectionLogsCount: number = 0;
  isDeletingConnectionLogs: boolean = false;
  deleteConnectionLogsMessage: string = '';
  deleteConnectionLogsMessageVisible: boolean = false;

  // Active Discussion Connections properties
  activeDiscussionConnections: any[] = [];
  isLoadingActiveConnections: boolean = false;
  activeConnectionsError: string = '';
  activeConnectionsCount: number = 0;
  
  // Table properties (no longer using AG Grid)

  ngOnInit() {
    this.skin.start();
    this.user = this._memberService.getUser();
    // Check authorization based on roles (Iot or Admin)
    this.checkAuthorizations();
    this.loadCacheStats();
    this.loadCacheRegistry();
    this.loadDatabaseStats();
    this.pageLoadStartTime = performance.now();
    this.collectPerformanceStats();
    this.loadAdditionalDebugInfo();
    
    // Initialize connection logs date range (1 day ago to now for better performance)
    this.connectionLogsEndDate = new Date();
    this.connectionLogsStartDate = new Date();
    this.connectionLogsStartDate.setDate(this.connectionLogsStartDate.getDate() - 1);

    // No longer using AG Grid

    // Load active discussion connections on init
    this.loadActiveDiscussionConnections();
  }

  ngOnDestroy(): void {
    this.skin.stop();
  }

  /**
   * Check all authorizations based on user roles (Admin role for system operations)
   */
  checkAuthorizations(): void {
    // Check Admin role
    const hasAdminAccess = this._keycloakService.hasAdminRole();
    
    this.isShutdownAuthorized = hasAdminAccess;
    this.isClearCacheAuthorized = hasAdminAccess;
    this.isDeleteConnectionLogsAuthorized = hasAdminAccess;
    this.isSaveCacheAuthorized = hasAdminAccess;
    this.isLoadCacheAuthorized = hasAdminAccess;
    
    // Also check again after a short delay in case Keycloak wasn't fully initialized
    setTimeout(() => {
      const hasAdminAccessDelayed = this._keycloakService.hasAdminRole();
      if (hasAdminAccessDelayed !== hasAdminAccess) {
        this.isShutdownAuthorized = hasAdminAccessDelayed;
        this.isClearCacheAuthorized = hasAdminAccessDelayed;
        this.isDeleteConnectionLogsAuthorized = hasAdminAccessDelayed;
        this.isSaveCacheAuthorized = hasAdminAccessDelayed;
        this.isLoadCacheAuthorized = hasAdminAccessDelayed;
      }
    }, 500);
  }
  
  // No longer using AG Grid - using simple HTML table instead


  loadCacheStats(): void {
    this.isLoadingStats = true;
    this.statsError = '';
    
    // Load backend cache stats
    this._cacheService.getCacheStats().subscribe(
      response => {
        let responseData = response;
        if (response._body) {
          responseData = typeof response._body === 'string' ? JSON.parse(response._body) : response._body;
        }
        
        if (responseData.success) {
          this.cacheStats = responseData;
        } else {
          this.statsError = responseData.message || 'Failed to load cache statistics';
        }
        this.isLoadingStats = false;
      },
      error => {
        this.statsError = error.message || 'Error loading cache statistics';
        this.isLoadingStats = false;
      }
    );
    
    // Calculate frontend cache stats
    this.calculateFrontendCacheStats();
  }

  calculateFrontendCacheStats(): void {
    try {
      const stats: any = {
        localStorage: {
          enabled: typeof Storage !== 'undefined' && typeof localStorage !== 'undefined',
          entryCount: 0,
          totalSizeBytes: 0,
          totalSizeMB: 0
        },
        sessionStorage: {
          enabled: typeof Storage !== 'undefined' && typeof sessionStorage !== 'undefined',
          entryCount: 0,
          totalSizeBytes: 0,
          totalSizeMB: 0
        },
        memory: {
          available: false,
          usedJSHeapSize: 0,
          totalJSHeapSize: 0,
          jsHeapSizeLimit: 0
        },
        blobUrls: {
          estimatedCount: 0,
          note: 'Estimated from browser memory'
        }
      };

      // Calculate localStorage stats
      if (stats.localStorage.enabled) {
        try {
          let totalSize = 0;
          for (let i = 0; i < localStorage.length; i++) {
            const key = localStorage.key(i);
            if (key) {
              const value = localStorage.getItem(key);
              if (value !== null) {
                // Calculate actual byte size: key + value, each character is 2 bytes in UTF-16
                totalSize += (key.length + value.length) * 2;
                stats.localStorage.entryCount++;
              }
            }
          }
          stats.localStorage.totalSizeBytes = totalSize;
          stats.localStorage.totalSizeMB = (totalSize / (1024 * 1024));
          stats.localStorage.totalSizeKB = (totalSize / 1024);
        } catch (e) {
          console.warn('Error calculating localStorage stats:', e);
          stats.localStorage.error = (e instanceof Error ? e.message : String(e)) || 'Unknown error';
        }
      }

      // Calculate sessionStorage stats
      if (stats.sessionStorage.enabled) {
        try {
          let totalSize = 0;
          for (let i = 0; i < sessionStorage.length; i++) {
            const key = sessionStorage.key(i);
            if (key) {
              const value = sessionStorage.getItem(key);
              if (value !== null) {
                // Calculate actual byte size: key + value, each character is 2 bytes in UTF-16
                totalSize += (key.length + value.length) * 2;
                stats.sessionStorage.entryCount++;
              }
            }
          }
          stats.sessionStorage.totalSizeBytes = totalSize;
          stats.sessionStorage.totalSizeMB = (totalSize / (1024 * 1024));
          stats.sessionStorage.totalSizeKB = (totalSize / 1024);
        } catch (e) {
          console.warn('Error calculating sessionStorage stats:', e);
          stats.sessionStorage.error = (e instanceof Error ? e.message : String(e)) || 'Unknown error';
        }
      }

      // Get memory stats if available (Chrome/Edge)
      if ((performance as any).memory) {
        const memory = (performance as any).memory;
        stats.memory.available = true;
        stats.memory.usedJSHeapSize = memory.usedJSHeapSize || 0;
        stats.memory.totalJSHeapSize = memory.totalJSHeapSize || 0;
        stats.memory.jsHeapSizeLimit = memory.jsHeapSizeLimit || 0;
      }

      // Estimate blob URLs (we can't directly count them, but we can note their existence)
      // This is an approximation based on typical usage
      stats.blobUrls.note = 'Blob URLs are managed by components and cleaned up automatically';

      this.frontendCacheStats = stats;
    } catch (error) {
      console.error('Error calculating frontend cache stats:', error);
      this.frontendCacheStats = {
        error: 'Unable to calculate frontend cache statistics'
      };
    }
  }

  saveCache(): void {
    if (!this.isSaveCacheAuthorized) {
      this.saveMessage = 'You are not authorized to execute maintenance tasks.';
      this.saveMessageVisible = true;
      setTimeout(() => {
        this.saveMessageVisible = false;
        this.saveMessage = '';
      }, 5000);
      return;
    }
    
    this.isSaving = true;
    this.saveMessageVisible = false;
    this._cacheService.saveCache(this.user).subscribe(
      response => {
        console.log("Maintenance tasks response: " + JSON.stringify(response));
        let responseData = response;
        if (response._body) {
          responseData = typeof response._body === 'string' ? JSON.parse(response._body) : response._body;
        }
        
        if (responseData.success) {
          this.saveMessage = `✅ Success: ${responseData.message || 'Maintenance tasks executed successfully'}`;
        } else {
          this.saveMessage = `❌ Failed: ${responseData.message || 'Unknown error'}`;
        }
        this.saveMessageVisible = true;
        this.isSaving = false;

        setTimeout(() => {
          this.saveMessageVisible = false;
          this.saveMessage = '';
        }, 10000);
      },
      error => {
        this.saveMessage = `❌ Error: ${error.message || 'Unknown error'}`;
        this.saveMessageVisible = true;
        this.isSaving = false;

        setTimeout(() => {
          this.saveMessageVisible = false;
          this.saveMessage = '';
        }, 10000);
      }
    );
  }

  loadCache(): void {
    if (!this.isLoadCacheAuthorized) {
      this.loadMessage = 'You are not authorized to load the cache.';
      this.loadMessageVisible = true;
      setTimeout(() => {
        this.loadMessageVisible = false;
        this.loadMessage = '';
      }, 5000);
      return;
    }
    
    this.isLoading = true;
    this.loadMessageVisible = false;
    
    // First check if cache file exists
    this._cacheService.cacheFileExists().subscribe(
      existsResponse => {
        let existsData = existsResponse;
        if (existsResponse._body) {
          existsData = typeof existsResponse._body === 'string' ? JSON.parse(existsResponse._body) : existsResponse._body;
        }
        
        if (!existsData.exists) {
          this.isLoading = false;
          this.loadMessage = `⚠️ Cache file does not exist. Please save the cache first.`;
          this.loadMessageVisible = true;
          setTimeout(() => {
            this.loadMessageVisible = false;
            this.loadMessage = '';
          }, 10000);
          return;
        }
        
        // File exists, proceed with loading
        this._cacheService.loadCache(this.user).subscribe(
          response => {
            console.log("Cache load response: " + JSON.stringify(response));
            let responseData = response;
            if (response._body) {
              responseData = typeof response._body === 'string' ? JSON.parse(response._body) : response._body;
            }
            
            if (responseData.success) {
              const entryCount = responseData.entryCount || 0;
              const loadedSizeMB = ((responseData.loadedSizeBytes || 0) / (1024 * 1024)).toFixed(2);
              this.loadMessage = `✅ Success: ${entryCount} entries loaded (${loadedSizeMB} MB)`;
            } else {
              this.loadMessage = `⚠️ ${responseData.message || 'Failed to load cache'}`;
            }
            this.loadMessageVisible = true;
            this.isLoading = false;

            setTimeout(() => {
              this.loadMessageVisible = false;
              this.loadMessage = '';
            }, 10000);
          },
          error => {
            this.loadMessage = `❌ Error: ${error.message || 'Unknown error'}`;
            this.loadMessageVisible = true;
            this.isLoading = false;

            setTimeout(() => {
              this.loadMessageVisible = false;
              this.loadMessage = '';
            }, 10000);
          }
        );
      },
      error => {
        this.isLoading = false;
        this.loadMessage = `❌ Error checking cache file: ${error.message || 'Unknown error'}`;
        this.loadMessageVisible = true;
        setTimeout(() => {
          this.loadMessageVisible = false;
          this.loadMessage = '';
        }, 10000);
      }
    );
  }

  clearCache(): void {
    if (!this.isClearCacheAuthorized) {
      this.clearMessage = 'You are not authorized to clear the cache.';
      this.clearMessageVisible = true;
      setTimeout(() => {
        this.clearMessageVisible = false;
        this.clearMessage = '';
      }, 5000);
      return;
    }
    
    if (!confirm('Are you sure you want to clear the cache? This will remove all cached images from memory and the file system.')) {
      return;
    }

    this.isClearing = true;
    this.clearMessageVisible = false;
    this._cacheService.clearCache(this.user).subscribe(
      response => {
        console.log("Cache clear response: " + JSON.stringify(response));
        let responseData = response;
        if (response._body) {
          responseData = typeof response._body === 'string' ? JSON.parse(response._body) : response._body;
        }
        
        if (responseData.success) {
          const memoryEntries = responseData.memoryEntries || 0;
          const fileDeleted = responseData.fileDeleted ? 'Yes' : 'No';
          this.clearMessage = `✅ Success: Cleared ${memoryEntries} entries from memory, file deleted: ${fileDeleted}`;
        } else {
          this.clearMessage = `❌ Failed: ${responseData.message || 'Unknown error'}`;
        }
        this.clearMessageVisible = true;
        this.isClearing = false;

        setTimeout(() => {
          this.clearMessageVisible = false;
          this.clearMessage = '';
        }, 10000);
      },
      error => {
        this.clearMessage = `❌ Error: ${error.message || 'Unknown error'}`;
        this.clearMessageVisible = true;
        this.isClearing = false;

        setTimeout(() => {
          this.clearMessageVisible = false;
          this.clearMessage = '';
        }, 10000);
      }
    );
  }

  shutdownApplication(): void {
    if (!this.isShutdownAuthorized) {
      this.shutdownMessage = 'You are not authorized to shutdown the application.';
      this.shutdownMessageVisible = true;
      setTimeout(() => {
        this.shutdownMessageVisible = false;
        this.shutdownMessage = '';
      }, 5000);
      return;
    }

    if (!confirm('Are you sure you want to shutdown the application? The cache will be saved first, then the application will shutdown.')) {
      return;
    }

    this.isShuttingDown = true;
    this.shutdownMessageVisible = false;
    this.shutdownMessage = 'Saving cache and shutting down...';
    this.shutdownMessageVisible = true;

    this._cacheService.shutdownApplication(this.user).subscribe(
      response => {
        console.log("Shutdown response: " + JSON.stringify(response));
        let responseData = response;
        if (response._body) {
          responseData = typeof response._body === 'string' ? JSON.parse(response._body) : response._body;
        }
        
        if (responseData.success) {
          const cacheSaved = responseData.cacheSaved ? 'Yes' : 'No';
          const entryCount = responseData.cacheEntryCount || 0;
          this.shutdownMessage = `✅ Cache saved (${entryCount} entries). Application is shutting down...`;
          
          // Wait a bit then show a message that the app is shutting down
          setTimeout(() => {
            this.shutdownMessage = 'Application is shutting down. Please wait...';
            // After a few more seconds, the connection will be lost
            setTimeout(() => {
              this.shutdownMessage = 'Connection lost. Application has been shut down.';
            }, 3000);
          }, 2000);
        } else {
          this.shutdownMessage = `❌ Error: ${responseData.message || 'Failed to shutdown'}`;
          this.isShuttingDown = false;
        }
      },
      error => {
        // Check if it's an authorization error (403)
        let errorData = error.error || {};
        if (typeof error.error === 'string') {
          try {
            errorData = JSON.parse(error.error);
          } catch (e) {
            errorData = { message: error.error };
          }
        }
        
        if (error.status === 403 || errorData.authorized === false) {
          this.shutdownMessage = `❌ ${errorData.message || 'You are not authorized to shutdown the application'}`;
          this.isShuttingDown = false;
          this.isShutdownAuthorized = false;
        } else {
          // Even if there's an error, the shutdown might have been initiated
          this.shutdownMessage = `Application shutdown initiated. ${error.message || 'Connection may be lost soon.'}`;
          // Don't set isShuttingDown to false as the app might still be shutting down
          setTimeout(() => {
            this.shutdownMessage = 'Connection lost. Application may have been shut down.';
          }, 3000);
        }
      }
    );
  }

  // Exception Report methods
  sendExceptionReport() {
    this.isSendingReport = true;
    this.reportMessage = '';
    this.reportError = '';
    this.previewError = '';

    this.exceptionReportService.sendExceptionReport().subscribe({
      next: (response) => {
        this.isSendingReport = false;
        this.reportMessage = response || 'Exception report sent successfully';
        this.reportError = '';
      },
      error: (error) => {
        this.isSendingReport = false;
        this.reportError = error.error || error.message || 'Error sending exception report';
        this.reportMessage = '';
        console.error('Error sending exception report:', error);
      }
    });
  }

  viewExceptionReport() {
    this.isLoadingPreview = true;
    this.previewError = '';
    this.reportHtml = null;
    this.isPreviewVisible = false;

    this.exceptionReportService.getExceptionReportPreview().subscribe({
      next: (html) => {
        this.isLoadingPreview = false;
        this.reportHtml = this.sanitizer.bypassSecurityTrustHtml(html);
        this.isPreviewVisible = true;
      },
      error: (error) => {
        this.isLoadingPreview = false;
        this.previewError = error.error || error.message || 'Error retrieving exception report';
        console.error('Error retrieving exception report preview:', error);
        this.isPreviewVisible = false;
      }
    });
  }

  closePreview(): void {
    this.isPreviewVisible = false;
  }

  refreshReport(): void {
    this.isLoadingPreview = true;
    this.previewError = '';
    this.isPreviewVisible = true;

    this.exceptionReportService.getExceptionReportPreview().subscribe({
      next: (html) => {
        this.isLoadingPreview = false;
        this.reportHtml = this.sanitizer.bypassSecurityTrustHtml(html);
        this.isPreviewVisible = true;
      },
      error: (error) => {
        this.isLoadingPreview = false;
        this.previewError = error.error || error.message || 'Error retrieving exception report';
        console.error('Error refreshing exception report preview:', error);
      }
    });
  }

  refreshAllStats(): void {
    this.loadCacheStats();
    this.loadCacheRegistry();
    this.loadDatabaseStats();
    this.calculateFrontendCacheStats();
    this.collectPerformanceStats();
    this.loadAdditionalDebugInfo();
  }

  loadDatabaseStats(): void {
    this.isLoadingDb = true;
    this.isLoadingDbUsers = true;
    this.dbError = '';
    this.dbUserError = '';
    this._cacheService.getDatabaseStats().subscribe({
      next: (response: any) => {
        const data = response?._body
          ? (typeof response._body === 'string' ? JSON.parse(response._body) : response._body)
          : response;
        if (data?.success) {
          this.dbCollections = Array.isArray(data.collections) ? data.collections : [];
          this.dbCollectionCount = Number(data.collectionCount ?? this.dbCollections.length);
          this.dbRecordCount = Number(data.recordCount ?? 0);
        } else {
          this.dbCollections = [];
          this.dbCollectionCount = 0;
          this.dbRecordCount = 0;
          this.dbError = data?.message || 'Failed to load database statistics';
        }
        this.isLoadingDb = false;
        this.cdr.detectChanges();
      },
      error: (error: any) => {
        this.dbCollections = [];
        this.dbError = error?.error?.message || error?.message || 'Error loading database statistics';
        this.isLoadingDb = false;
        this.cdr.detectChanges();
      }
    });
    this._cacheService.getDatabaseUserStats().subscribe({
      next: (response: any) => {
        const data = response?._body
          ? (typeof response._body === 'string' ? JSON.parse(response._body) : response._body)
          : response;
        if (data?.success) {
          this.dbUserRows = Array.isArray(data.userRows) ? data.userRows : [];
        } else {
          this.dbUserRows = [];
          this.dbUserError = data?.message || 'Failed to load per-user database statistics';
        }
        this.isLoadingDbUsers = false;
        this.cdr.detectChanges();
      },
      error: (error: any) => {
        this.dbUserRows = [];
        this.dbUserError = error?.error?.message || error?.message || 'Error loading per-user database statistics';
        this.isLoadingDbUsers = false;
        this.cdr.detectChanges();
      }
    });
  }

  get filteredDbCollections(): any[] {
    const query = (this.dbSearch || '').trim().toLowerCase();
    const rows = this.dbCollections.filter(row => !query || String(row?.name || '').toLowerCase().includes(query));
    return this.sortDbRows(rows, this.dbCollectionSortColumn, this.dbCollectionSortDirection);
  }

  get filteredDbUserRows(): any[] {
    const query = (this.dbSearch || '').trim().toLowerCase();
    const rows = this.dbUserRows.filter(row => {
      if (!query) {
        return true;
      }
      const haystack = `${row?.user || ''} ${row?.collection || ''}`.toLowerCase();
      return haystack.includes(query);
    });
    return this.sortDbRows(rows, this.dbUserSortColumn, this.dbUserSortDirection);
  }

  toggleDbCollectionSort(column: 'name' | 'count'): void {
    if (this.dbCollectionSortColumn === column) {
      this.dbCollectionSortDirection = this.dbCollectionSortDirection === 'asc' ? 'desc' : 'asc';
      return;
    }
    this.dbCollectionSortColumn = column;
    this.dbCollectionSortDirection = column === 'count' ? 'desc' : 'asc';
  }

  toggleDbUserSort(column: 'user' | 'collection' | 'count'): void {
    if (this.dbUserSortColumn === column) {
      this.dbUserSortDirection = this.dbUserSortDirection === 'asc' ? 'desc' : 'asc';
      return;
    }
    this.dbUserSortColumn = column;
    this.dbUserSortDirection = column === 'count' ? 'desc' : 'asc';
  }

  dbSortIcon(active: string, column: string, direction: 'asc' | 'desc'): string {
    if (active !== column) {
      return 'fa-sort';
    }
    return direction === 'asc' ? 'fa-sort-asc' : 'fa-sort-desc';
  }

  private sortDbRows(rows: any[], column: string, direction: 'asc' | 'desc'): any[] {
    if (!column) {
      return rows;
    }
    const sign = direction === 'desc' ? -1 : 1;
    const locale = this.translate.currentLang || 'fr';
    return [...rows].sort((a, b) => {
      if (column === 'count') {
        return (Number(a?.count) - Number(b?.count)) * sign;
      }
      const left = column === 'name' ? a?.name : a?.[column];
      const right = column === 'name' ? b?.name : b?.[column];
      return String(left || '').localeCompare(String(right || ''), locale, { sensitivity: 'base' }) * sign;
    });
  }

  loadCacheRegistry(): void {
    this.isLoadingRegistry = true;
    this.registryError = '';
    this._cacheService.getCacheRegistry().subscribe({
      next: (response: any) => {
        let data = response;
        if (response?._body) {
          data = typeof response._body === 'string' ? JSON.parse(response._body) : response._body;
        }
        if (data?.success) {
          this.cacheRegistry = Array.isArray(data.caches) ? data.caches : [];
          const cats = new Set<string>();
          for (const c of this.cacheRegistry) {
            if (c?.category) {
              cats.add(c.category);
            }
          }
          this.cacheRegistryCategories = Array.from(cats);
        } else {
          this.registryError = data?.message || 'Failed to load cache registry';
          this.cacheRegistry = [];
          this.cacheRegistryCategories = [];
        }
        this.isLoadingRegistry = false;
        this.cdr.detectChanges();
      },
      error: (error: any) => {
        this.registryError = error?.message || 'Error loading cache registry';
        this.cacheRegistry = [];
        this.cacheRegistryCategories = [];
        this.isLoadingRegistry = false;
        this.cdr.detectChanges();
      }
    });
  }

  get filteredCacheRegistry(): any[] {
    const query = (this.registrySearch || '').trim().toLowerCase();
    const rows = this.cacheRegistry.filter(cache => {
      if (this.selectedRegistryCategory !== 'all' && cache.category !== this.selectedRegistryCategory) {
        return false;
      }
      if (!query) {
        return true;
      }
      const name = this.translate.instant(cache.nameKey || '');
      const description = this.translate.instant(cache.descriptionKey || '');
      const haystack = `${cache.id || ''} ${cache.category || ''} ${name} ${description}`.toLowerCase();
      return haystack.includes(query);
    });
    if (!this.registrySortColumn) {
      return rows;
    }
    const direction = this.registrySortDirection === 'desc' ? -1 : 1;
    const column = this.registrySortColumn;
    return [...rows].sort((a, b) => this.compareRegistryRows(a, b, column) * direction);
  }

  toggleSection(id: string): void {
    this.openSection = this.openSection === id ? null : id;
  }

  toggleRegistrySort(column: 'category' | 'name' | 'records'): void {
    if (this.registrySortColumn === column) {
      this.registrySortDirection = this.registrySortDirection === 'asc' ? 'desc' : 'asc';
      return;
    }
    this.registrySortColumn = column;
    this.registrySortDirection = column === 'records' ? 'desc' : 'asc';
  }

  registrySortIcon(column: 'category' | 'name' | 'records'): string {
    if (this.registrySortColumn !== column) {
      return 'fa-sort';
    }
    return this.registrySortDirection === 'asc' ? 'fa-sort-asc' : 'fa-sort-desc';
  }

  registryAriaSort(column: 'category' | 'name' | 'records'): 'ascending' | 'descending' | 'none' {
    if (this.registrySortColumn !== column) {
      return 'none';
    }
    return this.registrySortDirection === 'asc' ? 'ascending' : 'descending';
  }

  private compareRegistryRows(a: any, b: any, column: 'category' | 'name' | 'records'): number {
    if (column === 'records') {
      const left = Number(a?.recordCount ?? a?.entryCount ?? 0);
      const right = Number(b?.recordCount ?? b?.entryCount ?? 0);
      return left - right;
    }
    const locale = this.translate.currentLang || 'fr';
    const left = column === 'category'
      ? this.translate.instant(this.categoryLabelKey(a?.category))
      : this.translate.instant(a?.nameKey || a?.id || '');
    const right = column === 'category'
      ? this.translate.instant(this.categoryLabelKey(b?.category))
      : this.translate.instant(b?.nameKey || b?.id || '');
    return String(left).localeCompare(String(right), locale, { sensitivity: 'base' });
  }

  get registryTotalEntries(): number {
    return this.cacheRegistry.reduce((sum, c) => sum + (Number(c.entryCount) || 0), 0);
  }

  selectRegistryCategory(category: string): void {
    this.selectedRegistryCategory = category;
    this.keepVisibleCacheSelection();
  }

  onRegistrySearchChange(): void {
    this.keepVisibleCacheSelection();
  }

  private keepVisibleCacheSelection(): void {
    const visible = new Set(this.filteredCacheRegistry.map(c => c.id));
    this.selectedCacheIds = this.selectedCacheIds.filter(id => visible.has(id));
  }

  isCacheSelected(id: string): boolean {
    return this.selectedCacheIds.includes(id);
  }

  toggleCacheSelection(id: string, checked: boolean): void {
    if (!id) {
      return;
    }
    if (checked) {
      if (!this.selectedCacheIds.includes(id)) {
        this.selectedCacheIds = [...this.selectedCacheIds, id];
      }
    } else {
      this.selectedCacheIds = this.selectedCacheIds.filter(x => x !== id);
    }
  }

  get allFilteredSelected(): boolean {
    const rows = this.filteredCacheRegistry;
    return rows.length > 0 && rows.every(c => this.selectedCacheIds.includes(c.id));
  }

  toggleSelectAllFiltered(checked: boolean): void {
    const ids = this.filteredCacheRegistry.map(c => c.id);
    if (checked) {
      const set = new Set([...this.selectedCacheIds, ...ids]);
      this.selectedCacheIds = Array.from(set);
    } else {
      const remove = new Set(ids);
      this.selectedCacheIds = this.selectedCacheIds.filter(id => !remove.has(id));
    }
  }

  clearSelectedRegistryCaches(): void {
    if (!this.isClearCacheAuthorized || this.selectedCacheIds.length === 0) {
      return;
    }
    if (!confirm(this.translate.instant('SYSTEM.CACHE_REGISTRY.CLEAR_SELECTED_CONFIRM', {
      count: this.selectedCacheIds.length
    }))) {
      return;
    }
    this.isClearingSelectedCaches = true;
    this.registryMessageVisible = false;
    const ids = [...this.selectedCacheIds];
    this._cacheService.clearSelectedRegistryCaches(ids, this.user).subscribe({
      next: (response: any) => {
        let data = response;
        if (response?._body) {
          data = typeof response._body === 'string' ? JSON.parse(response._body) : response._body;
        }
        if (data?.success) {
          this.showRegistryMessage(
            this.translate.instant('SYSTEM.CACHE_REGISTRY.CLEAR_SELECTED_DONE', {
              count: data.clearedCount ?? ids.length,
              entries: data.totalClearedEntries ?? 0
            })
          );
          this.selectedCacheIds = [];
          this.loadCacheRegistry();
          if (ids.includes('image-compression')) {
            this.loadCacheStats();
            this.loadCompressionCacheStats();
          }
        } else {
          this.showRegistryMessage(data?.message || this.translate.instant('SYSTEM.CACHE_REGISTRY.CLEAR_ERROR'));
        }
        this.isClearingSelectedCaches = false;
      },
      error: (error: any) => {
        this.showRegistryMessage(error?.error?.message || error?.message || this.translate.instant('SYSTEM.CACHE_REGISTRY.CLEAR_ERROR'));
        this.isClearingSelectedCaches = false;
      }
    });
  }

  clearRegistryCache(cache: any): void {
    if (!this.isClearCacheAuthorized || !cache?.id || !cache.clearable) {
      return;
    }
    const label = this.translate.instant(cache.nameKey || cache.id);
    if (!confirm(this.translate.instant('SYSTEM.CACHE_REGISTRY.CLEAR_CONFIRM', { name: label }))) {
      return;
    }
    this.clearingCacheId = cache.id;
    this.registryMessageVisible = false;
    this._cacheService.clearRegistryCache(cache.id, this.user).subscribe({
      next: (response: any) => {
        let data = response;
        if (response?._body) {
          data = typeof response._body === 'string' ? JSON.parse(response._body) : response._body;
        }
        if (data?.success) {
          this.showRegistryMessage(
            this.translate.instant('SYSTEM.CACHE_REGISTRY.CLEAR_DONE', {
              name: label,
              count: data.clearedEntries ?? 0
            })
          );
          this.loadCacheRegistry();
          if (cache.id === 'image-compression') {
            this.loadCacheStats();
            this.loadCompressionCacheStats();
          }
        } else {
          this.showRegistryMessage(data?.message || this.translate.instant('SYSTEM.CACHE_REGISTRY.CLEAR_ERROR'));
        }
        this.clearingCacheId = null;
      },
      error: (error: any) => {
        this.showRegistryMessage(error?.error?.message || error?.message || this.translate.instant('SYSTEM.CACHE_REGISTRY.CLEAR_ERROR'));
        this.clearingCacheId = null;
      }
    });
  }

  refreshRegistryCache(cache: any): void {
    if (!this.isClearCacheAuthorized || !cache?.id) {
      return;
    }
    // Orchestrator row = same action as the toolbar (all ~10 media caches).
    if (cache.id === 'media-catalog') {
      this.refreshMediaCatalogFromRegistry();
      return;
    }
    const label = this.translate.instant(cache.nameKey || cache.id);
    this.refreshingCacheIds = [cache.id];
    this.registryMessageVisible = false;
    this.cdr.detectChanges();

    this._cacheService.refreshRegistryCache(cache.id, this.user).subscribe({
      next: (response: any) => {
        let data = response;
        if (response?._body) {
          data = typeof response._body === 'string' ? JSON.parse(response._body) : response._body;
        }
        if (data?.success) {
          this.showRegistryMessage(
            this.translate.instant('SYSTEM.CACHE_REGISTRY.REFRESH_DONE', { name: label })
          );
          this.loadCacheRegistry();
          if (cache.id === 'image-compression') {
            this.loadCacheStats();
            this.loadCompressionCacheStats();
          }
        } else {
          this.showRegistryMessage(data?.message || this.translate.instant('SYSTEM.CACHE_REGISTRY.REFRESH_ERROR'));
        }
        this.refreshingCacheIds = [];
        this.cdr.detectChanges();
      },
      error: (error: any) => {
        this.showRegistryMessage(error?.error?.message || error?.message || this.translate.instant('SYSTEM.CACHE_REGISTRY.REFRESH_ERROR'));
        this.refreshingCacheIds = [];
        this.cdr.detectChanges();
      }
    });
  }

  /** Spinner only on the Rafraîchir button for this cache. */
  isRefreshButtonSpinning(cache: any): boolean {
    return !!cache?.id && this.refreshingCacheIds.includes(cache.id);
  }

  isMediaBatchCache(cache: any): boolean {
    return !!cache?.id && this.MEDIA_BATCH_IDS.includes(cache.id);
  }

  clearAllRegistryCaches(): void {
    if (!this.isClearCacheAuthorized) {
      return;
    }
    if (!confirm(this.translate.instant('SYSTEM.CACHE_REGISTRY.CLEAR_ALL_CONFIRM'))) {
      return;
    }
    this.isClearingAllCaches = true;
    this.registryMessageVisible = false;
    this._cacheService.clearAllRegistryCaches(this.user).subscribe({
      next: (response: any) => {
        let data = response;
        if (response?._body) {
          data = typeof response._body === 'string' ? JSON.parse(response._body) : response._body;
        }
        if (data?.success) {
          this.showRegistryMessage(
            this.translate.instant('SYSTEM.CACHE_REGISTRY.CLEAR_ALL_DONE', {
              count: data.totalClearedEntries ?? 0
            })
          );
          this.loadCacheRegistry();
          this.loadCacheStats();
          this.loadCompressionCacheStats();
        } else {
          this.showRegistryMessage(data?.message || this.translate.instant('SYSTEM.CACHE_REGISTRY.CLEAR_ERROR'));
        }
        this.isClearingAllCaches = false;
      },
      error: (error: any) => {
        this.showRegistryMessage(error?.error?.message || error?.message || this.translate.instant('SYSTEM.CACHE_REGISTRY.CLEAR_ERROR'));
        this.isClearingAllCaches = false;
      }
    });
  }

  refreshMediaCatalogFromRegistry(): void {
    if (!this.isClearCacheAuthorized) {
      return;
    }
    this.isRefreshingMediaCatalog = true;
    this.refreshingCacheIds = [...this.MEDIA_BATCH_IDS];
    this.registryMessageVisible = false;
    this.cdr.detectChanges();
    this._cacheService.refreshMediaCatalog(this.user).subscribe({
      next: (response: any) => {
        let data = response;
        if (response?._body) {
          data = typeof response._body === 'string' ? JSON.parse(response._body) : response._body;
        }
        if (data?.started || data?.success) {
          const cacheCount = data?.cacheCount ?? this.MEDIA_BATCH_IDS.length;
          this.showRegistryMessage(
            this.translate.instant('SYSTEM.CACHE_REGISTRY.MEDIA_REFRESH_STARTED_N', { count: cacheCount })
          );
          this.cdr.detectChanges();
          this.pollMediaCatalogUntilIdle();
        } else {
          this.showRegistryMessage(data?.message || this.translate.instant('SYSTEM.CACHE_REGISTRY.MEDIA_REFRESH_BUSY'));
          this.isRefreshingMediaCatalog = false;
          this.refreshingCacheIds = [];
          this.loadCacheRegistry();
          this.cdr.detectChanges();
        }
      },
      error: (error: any) => {
        this.showRegistryMessage(error?.error?.message || error?.message || this.translate.instant('SYSTEM.CACHE_REGISTRY.MEDIA_REFRESH_ERROR'));
        this.isRefreshingMediaCatalog = false;
        this.refreshingCacheIds = [];
        this.cdr.detectChanges();
      }
    });
  }

  private pollMediaCatalogUntilIdle(attempt: number = 0): void {
    if (attempt > 90) {
      this.isRefreshingMediaCatalog = false;
      this.refreshingCacheIds = [];
      this.loadCacheRegistry();
      this.cdr.detectChanges();
      return;
    }
    setTimeout(() => {
      this._cacheService.getCacheRegistry().subscribe({
        next: (response: any) => {
          let data = response;
          if (response?._body) {
            data = typeof response._body === 'string' ? JSON.parse(response._body) : response._body;
          }
          const caches = Array.isArray(data?.caches) ? data.caches : [];
          this.cacheRegistry = caches;
          // Keep all media refresh buttons spinning while the batch runs
          this.refreshingCacheIds = [...this.MEDIA_BATCH_IDS];
          this.cdr.detectChanges();
          const media = caches.find((c: any) => c.id === 'media-catalog');
          const busy = media?.details?.busy === true;
          if (busy) {
            this.pollMediaCatalogUntilIdle(attempt + 1);
          } else {
            this.isRefreshingMediaCatalog = false;
            this.refreshingCacheIds = [];
            const durationSec = media?.details?.lastDurationMs != null
              ? Math.round(Number(media.details.lastDurationMs) / 1000)
              : null;
            this.showRegistryMessage(
              durationSec != null
                ? this.translate.instant('SYSTEM.CACHE_REGISTRY.MEDIA_REFRESH_DONE_SEC', { seconds: durationSec })
                : this.translate.instant('SYSTEM.CACHE_REGISTRY.MEDIA_REFRESH_DONE')
            );
            this.loadCacheRegistry();
            this.cdr.detectChanges();
          }
        },
        error: () => {
          this.isRefreshingMediaCatalog = false;
          this.refreshingCacheIds = [];
          this.loadCacheRegistry();
          this.cdr.detectChanges();
        }
      });
    }, 2000);
  }

  private showRegistryMessage(message: string): void {
    this.registryMessage = message;
    this.registryMessageVisible = true;
    setTimeout(() => {
      this.registryMessageVisible = false;
      this.registryMessage = '';
    }, 8000);
  }

  categoryLabelKey(category: string): string {
    return 'SYSTEM.CACHE_REGISTRY.CATEGORY.' + (category || 'other').toUpperCase();
  }

  formatMediaDuration(ms: number): string {
    const sec = Math.max(0, Math.round(Number(ms) / 1000));
    if (sec < 60) {
      return sec + ' s';
    }
    const min = Math.floor(sec / 60);
    const rem = sec % 60;
    return rem > 0 ? min + ' min ' + rem + ' s' : min + ' min';
  }

  /** Human-readable last refresh time for a registry cache row. */
  cacheRefreshLabel(cache: any): string {
    if (!cache) {
      return '';
    }
    const d = cache.details || {};
    if (cache.id === 'tv-catalog') {
      if (d.reloadBusy) {
        return this.translate.instant('SYSTEM.CACHE_REGISTRY.REFRESH_IN_PROGRESS');
      }
      const at = d.worldwideChannelsRefreshedAt;
      if (!at) {
        return this.translate.instant('SYSTEM.CACHE_REGISTRY.NOT_YET_REFRESHED');
      }
      return this.translate.instant('SYSTEM.CACHE_REGISTRY.REFRESHED_AT', {
        when: this.formatCacheInstant(at)
      });
    }
    if (cache.id === 'media-catalog') {
      if (d.busy) {
        return this.translate.instant('SYSTEM.CACHE_REGISTRY.REFRESH_IN_PROGRESS');
      }
      const at = d.lastCompletedAt || d.tvWorldwideChannelsRefreshedAt;
      if (!at) {
        return '';
      }
      return this.translate.instant('SYSTEM.CACHE_REGISTRY.REFRESHED_AT', {
        when: this.formatCacheInstant(at)
      });
    }
    const at = d.worldwideChannelsRefreshedAt || d.lastCompletedAt || d.refreshedAt;
    if (!at) {
      return '';
    }
    return this.translate.instant('SYSTEM.CACHE_REGISTRY.REFRESHED_AT', {
      when: this.formatCacheInstant(at)
    });
  }

  formatCacheInstant(iso: string | null | undefined): string {
    if (!iso) {
      return '';
    }
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) {
      return String(iso);
    }
    return d.toLocaleString(undefined, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit'
    });
  }

  mediaCatalogEntriesTitle(cache: any): string {
    if (cache?.id !== 'media-catalog') {
      return '';
    }
    const d = cache?.details || {};
    return this.translate.instant('SYSTEM.CACHE_REGISTRY.MEDIA_BREAKDOWN', {
      tv: d.tvChannels ?? d.tvEntries ?? 0,
      epg: d.epgProgrammes ?? d.epgEntries ?? 0,
      radio: d.radioStations ?? d.radioEntries ?? 0,
      archive: d.archiveRecords ?? d.archiveEntries ?? 0
    });
  }

  recordUnitLabel(cache: any): string {
    const unit = cache?.recordUnit || cache?.details?.recordUnit || 'records';
    const key = 'SYSTEM.CACHE_REGISTRY.UNIT.' + String(unit).toUpperCase();
    const translated = this.translate.instant(key);
    return translated === key ? String(unit) : translated;
  }

  cacheRecordsTitle(cache: any): string {
    if (cache?.id === 'archive-org' && cache?.details) {
      return this.translate.instant('SYSTEM.CACHE_REGISTRY.ARCHIVE_BREAKDOWN', {
        found: cache.details.iaMaxNumFound ?? cache.recordCount ?? 0,
        docs: cache.details.iaCachedDocs ?? 0,
        pages: cache.details.iaPageCacheEntries ?? 0,
        streams: cache.details.iaStreamCacheEntries ?? 0
      });
    }
    if (cache?.details?.channels != null) {
      return this.translate.instant('SYSTEM.CACHE_REGISTRY.TV_BREAKDOWN', {
        channels: cache.details.channels,
        countries: cache.details.countries ?? 0,
        worldwide: cache.details.worldwideChannels ?? 0,
        refreshedAt: cache.details.worldwideChannelsRefreshedAt
          ? this.formatCacheInstant(cache.details.worldwideChannelsRefreshedAt)
          : '—'
      });
    }
    if (cache?.details?.stations != null) {
      return this.translate.instant('SYSTEM.CACHE_REGISTRY.RADIO_BREAKDOWN', {
        stations: cache.details.stations,
        countries: cache.details.countries ?? 0
      });
    }
    if (cache?.details?.epgCachedProgrammes != null) {
      return this.translate.instant('SYSTEM.CACHE_REGISTRY.EPG_BREAKDOWN', {
        programmes: cache.details.epgCachedProgrammes,
        countries: cache.details.epgCachedCountries ?? 0,
        channels: cache.details.epgCachedChannels ?? 0
      });
    }
    return '';
  }

  loadAdditionalDebugInfo(): void {
    this.isLoadingAdditionalStats = true;
    
    // Get file thumbnails cache count from ElementEvenementComponent (static method, always current)
    this.fileThumbnailsCacheCount = ElementEvenementComponent.getCachedThumbnailsCount();
    
    // Get pending thumbnail loads count from ElementEvenementComponent (static method, always current)
    this.pendingThumbnailLoadsCount = ElementEvenementComponent.getPendingFileThumbnailLoadsCount();
    
    // Load compression cache stats from backend
    this.loadCompressionCacheStats();
    
    // Load host memory (system RAM) from backend
    this.loadHostMemoryUsage();
    
    // Load JVM memory from backend
    this.loadJvmMemoryUsage();
    
    // Note: fileThumbnailsCacheCount and pendingThumbnailLoadsCount are from static methods
    // so they're always current, but we update them here for consistency
  }

  private loadCompressionCacheStats(): void {
    this.getCacheStatsFromBackend().subscribe({
      next: (cacheInfo: any) => {
        if (cacheInfo && !cacheInfo.error) {
          this.compressionCacheCount = typeof cacheInfo.entryCount === 'number' 
            ? cacheInfo.entryCount 
            : parseInt(cacheInfo.entryCount, 10) || 0;
          this.compressionCacheSizeMB = typeof cacheInfo.totalSizeMB === 'number' 
            ? cacheInfo.totalSizeMB 
            : parseFloat(cacheInfo.totalSizeMB) || 0;
        } else {
          this.compressionCacheCount = 0;
          this.compressionCacheSizeMB = 0;
        }
        this.isLoadingAdditionalStats = false;
      },
      error: (error) => {
        console.error('Error fetching compression cache stats:', error);
        this.compressionCacheCount = 0;
        this.compressionCacheSizeMB = 0;
        this.isLoadingAdditionalStats = false;
      }
    });
  }

  private loadHostMemoryUsage(): void {
    this.getSystemMemoryFromBackend().subscribe({
      next: (memoryInfo: any) => {
        if (memoryInfo && !memoryInfo.error) {
          const usedMB = memoryInfo.usedMB || 0;
          const totalMB = memoryInfo.totalMB || 0;
          const totalGB = memoryInfo.totalGB || 0;
          const usagePercent = memoryInfo.usagePercent || 0;
          
          this.hostMemoryUsagePercent = Math.round(usagePercent);
          
          // Format: "usedMB MB / totalMB MB (totalGB GB) - usagePercent%"
          if (totalGB > 0) {
            this.hostMemoryUsage = `${usedMB} MB / ${totalMB} MB (${totalGB} GB) - ${Math.round(usagePercent)}%`;
          } else {
            this.hostMemoryUsage = `${usedMB} MB / ${totalMB} MB - ${Math.round(usagePercent)}%`;
          }
        } else {
          this.hostMemoryUsage = 'N/A';
          this.hostMemoryUsagePercent = 0;
        }
      },
      error: (error) => {
        console.error('Error fetching host memory:', error);
        this.hostMemoryUsage = 'N/A';
        this.hostMemoryUsagePercent = 0;
      }
    });
  }

  private loadJvmMemoryUsage(): void {
    this.getJvmMemoryFromBackend().subscribe({
      next: (memoryInfo: any) => {
        if (memoryInfo && !memoryInfo.error) {
          const usedMB = memoryInfo.usedMB || 0;
          const maxMB = memoryInfo.maxMB || 0;
          const freeMB = memoryInfo.freeMB || 0;
          const usagePercent = memoryInfo.usagePercent || 0;
          const status = memoryInfo.status || 'OK';
          
          this.jvmMemoryUsagePercent = Math.round(usagePercent);
          this.jvmStatus = status;
          
          // Format: "usedMB MB / maxMB MB (usagePercent%) - status"
          this.jvmMemoryUsage = `${usedMB} MB / ${maxMB} MB (${Math.round(usagePercent)}%) - ${status}`;
        } else {
          this.jvmMemoryUsage = 'N/A';
          this.jvmMemoryUsagePercent = 0;
          this.jvmStatus = 'UNKNOWN';
        }
      },
      error: (error) => {
        console.error('Error fetching JVM memory:', error);
        this.jvmMemoryUsage = 'N/A';
        this.jvmMemoryUsagePercent = 0;
        this.jvmStatus = 'ERROR';
      }
    });
  }

  private getCacheStatsFromBackend(): Observable<any> {
    return from(this._keycloakService.getToken()).pipe(
      switchMap((token: string) => {
        const headers = new HttpHeaders({
          'Accept': 'application/json',
          'Content-Type': 'application/json; charset=UTF-8',
          'Authorization': 'Bearer ' + token
        });
        return this._http.get<any>(environment.API_URL + 'system/cache', { headers: headers });
      }),
      catchError((error) => {
        return of({ error: error.message || 'Failed to retrieve cache statistics' });
      })
    );
  }

  private getSystemMemoryFromBackend(): Observable<any> {
    return from(this._keycloakService.getToken()).pipe(
      switchMap((token: string) => {
        const headers = new HttpHeaders({
          'Accept': 'application/json',
          'Content-Type': 'application/json; charset=UTF-8',
          'Authorization': 'Bearer ' + token
        });
        return this._http.get<any>(environment.API_URL + 'system/memory', { headers: headers });
      }),
      catchError((error) => {
        return of({ error: error.message || 'Failed to retrieve system memory' });
      })
    );
  }

  private getJvmMemoryFromBackend(): Observable<any> {
    return from(this._keycloakService.getToken()).pipe(
      switchMap((token: string) => {
        const headers = new HttpHeaders({
          'Accept': 'application/json',
          'Content-Type': 'application/json; charset=UTF-8',
          'Authorization': 'Bearer ' + token
        });
        return this._http.get<any>(environment.API_URL + 'system/memory', { headers: headers });
      }),
      catchError((error) => {
        return of({ error: error.message || 'Failed to retrieve JVM memory' });
      })
    );
  }

  collectPerformanceStats(): void {
    try {
      const stats: any = {
        pageLoadTime: 0,
        domReadyTime: 0,
        connectionType: 'N/A',
        screenResolution: 'N/A',
        userAgent: 'N/A',
        language: 'N/A'
      };

      // Calculate page load time
      if (this.pageLoadStartTime > 0) {
        stats.pageLoadTime = performance.now() - this.pageLoadStartTime;
      }

      // Get DOM ready time from performance timing
      if (performance.timing) {
        const timing = performance.timing;
        if (timing.domContentLoadedEventEnd > 0 && timing.navigationStart > 0) {
          stats.domReadyTime = timing.domContentLoadedEventEnd - timing.navigationStart;
        }
      }

      // Get connection type (if available)
      if ((navigator as any).connection) {
        const connection = (navigator as any).connection;
        stats.connectionType = connection.effectiveType || connection.type || 'N/A';
      }

      // Get screen resolution
      if (window.screen) {
        stats.screenResolution = `${window.screen.width}x${window.screen.height}`;
      }

      // Get user agent
      if (navigator.userAgent) {
        // Truncate user agent if too long
        const ua = navigator.userAgent;
        stats.userAgent = ua.length > 80 ? ua.substring(0, 80) + '...' : ua;
      }

      // Get language
      if (navigator.language) {
        stats.language = navigator.language;
      }

      this.performanceStats = stats;
    } catch (error) {
      console.error('Error collecting performance stats:', error);
      this.performanceStats = {
        error: 'Unable to collect performance statistics'
      };
    }
  }

  formatTime(ms: number): string {
    if (ms < 1000) {
      return `${ms.toFixed(2)} ms`;
    } else {
      return `${(ms / 1000).toFixed(2)} s`;
    }
  }

  viewConnectionLogs(): void {
    this.isConnectionLogsVisible = true;
    // No longer using AG Grid
    this.loadConnectionLogs();
  }

  closeConnectionLogs(): void {
    this.isConnectionLogsVisible = false;
    this.connectionLogs = [];
    this.connectionLogsError = '';
  }

  loadConnectionLogs(): void {
    this.isLoadingConnectionLogs = true;
    this.connectionLogsError = '';
    const t0 = performance.now();
    
    // Performance: load only first page (100 rows) without usernames for instant load
    // Usernames can be loaded on demand if needed (set includeUsernames=true)
    const page = 0;
    const size = 100;
    const includeUsernames = true; // Show username in "Utilisateur" column

    this._cacheService.getConnectionLogs(this.connectionLogsStartDate, this.connectionLogsEndDate, page, size, includeUsernames).subscribe(
      (response: any) => {
        const tResp = performance.now();
        let responseData = response;
        // Handle different response formats
        if (response && typeof response === 'object' && '_body' in response) {
          responseData = typeof response._body === 'string' ? JSON.parse(response._body) : response._body;
        } else if (response && typeof response === 'object') {
          responseData = response;
        }
        
        if (responseData && responseData.success !== false) {
          this.connectionLogs = responseData.logs || [];
          this.connectionLogsCount = responseData.count || this.connectionLogs.length;
          
          console.log('Connection logs loaded:', this.connectionLogs.length, 'logs', `(${Math.round(tResp - t0)}ms)`);
          console.log('Sample log data:', this.connectionLogs.length > 0 ? this.connectionLogs[0] : 'No logs');
          
          // Convert date strings to Date objects
          this.connectionLogs = this.connectionLogs.map((log: any) => {
            if (log.connectionDate && typeof log.connectionDate === 'string') {
              log.connectionDate = new Date(log.connectionDate);
            }
            return log;
          });
          
          // Force change detection immediately
          this.cdr.detectChanges();
          
          // Also force change detection after a short delay to ensure view is updated
          setTimeout(() => {
            this.cdr.detectChanges();
            console.log('Connection logs array after processing:', this.connectionLogs.length);
            console.log('Is loading:', this.isLoadingConnectionLogs);
            console.log('Has error:', this.connectionLogsError);
          }, 100);
        } else {
          this.connectionLogsError = responseData.error || 'Failed to load connection logs';
          this.connectionLogs = [];
          console.error('Failed to load connection logs:', responseData);
        }
        this.isLoadingConnectionLogs = false;
        // Force change detection immediately after loading completes
        this.cdr.detectChanges();
      },
      error => {
        console.log(`Connection logs request failed after ${Math.round(performance.now() - t0)}ms`, error);
        this.connectionLogsError = error.error?.error || error.message || 'Error loading connection logs';
        this.connectionLogs = [];
        this.isLoadingConnectionLogs = false;
      }
    );
  }
  
  // No longer using AG Grid - using simple HTML table instead

  applyConnectionLogsFilter(): void {
    this.loadConnectionLogs();
  }

  formatConnectionDate(date: Date | string | undefined): string {
    if (!date) return 'N/A';
    const d = typeof date === 'string' ? new Date(date) : date;
    return d.toLocaleString();
  }

  getDateTimeLocalString(date: Date): string {
    if (!date) return '';
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    const hours = String(date.getHours()).padStart(2, '0');
    const minutes = String(date.getMinutes()).padStart(2, '0');
    return `${year}-${month}-${day}T${hours}:${minutes}`;
  }

  onStartDateChange(event: any): void {
    const value = event.target.value;
    if (value) {
      this.connectionLogsStartDate = new Date(value);
    }
  }

  onEndDateChange(event: any): void {
    const value = event.target.value;
    if (value) {
      this.connectionLogsEndDate = new Date(value);
    }
  }

  loadActiveDiscussionConnections(): void {
    this.isLoadingActiveConnections = true;
    this.activeConnectionsError = '';
    
    this.discussionService.getActiveConnections().subscribe({
      next: (connections) => {
        this.activeDiscussionConnections = connections || [];
        this.activeConnectionsCount = this.activeDiscussionConnections.length;
        this.isLoadingActiveConnections = false;
      },
      error: (error) => {
        this.activeConnectionsError = error.error?.error || error.message || 'Error loading active connections';
        this.activeDiscussionConnections = [];
        this.activeConnectionsCount = 0;
        this.isLoadingActiveConnections = false;
      }
    });
  }

  formatConnectionDateTime(dateTime: string | Date): string {
    if (!dateTime) return 'N/A';
    const d = typeof dateTime === 'string' ? new Date(dateTime) : dateTime;
    return d.toLocaleString();
  }

  deleteAllConnectionLogs(): void {
    if (!this.isDeleteConnectionLogsAuthorized) {
      this.deleteConnectionLogsMessage = this.translate.instant('SYSTEM.CONNECTION_LOGS.NOT_AUTHORIZED') || 'You are not authorized to delete connection logs.';
      this.deleteConnectionLogsMessageVisible = true;
      setTimeout(() => {
        this.deleteConnectionLogsMessageVisible = false;
        this.deleteConnectionLogsMessage = '';
      }, 5000);
      return;
    }
    
    if (!confirm(this.translate.instant('SYSTEM.CONNECTION_LOGS.DELETE_CONFIRM') || 'Are you sure you want to delete all connection logs? This action cannot be undone.')) {
      return;
    }

    this.isDeletingConnectionLogs = true;
    this.deleteConnectionLogsMessageVisible = false;
    this.deleteConnectionLogsMessage = '';

    this._cacheService.deleteAllConnectionLogs(this.user).subscribe({
      next: (response: any) => {
        let responseData = response;
        if (response && typeof response === 'object' && '_body' in response) {
          responseData = typeof response._body === 'string' ? JSON.parse(response._body) : response._body;
        } else if (response && typeof response === 'object') {
          responseData = response;
        }

        this.isDeletingConnectionLogs = false;

        if (responseData && responseData.success) {
          const deletedCount = responseData.deletedCount || 0;
          const successMessage = this.translate.instant('SYSTEM.CONNECTION_LOGS.DELETE_SUCCESS') || 'Successfully deleted {count} connection log(s)';
          this.deleteConnectionLogsMessage = successMessage.replace('{count}', deletedCount.toString());
          this.deleteConnectionLogsMessageVisible = true;
          
          // Reload the connection logs to show empty state
          this.loadConnectionLogs();
          
          setTimeout(() => {
            this.deleteConnectionLogsMessageVisible = false;
            this.deleteConnectionLogsMessage = '';
          }, 5000);
        } else {
          this.deleteConnectionLogsMessage = responseData.error || this.translate.instant('SYSTEM.CONNECTION_LOGS.DELETE_ERROR') || 'Failed to delete connection logs';
          this.deleteConnectionLogsMessageVisible = true;
          
          setTimeout(() => {
            this.deleteConnectionLogsMessageVisible = false;
            this.deleteConnectionLogsMessage = '';
          }, 5000);
        }
      },
      error: (error) => {
        this.isDeletingConnectionLogs = false;
        this.deleteConnectionLogsMessage = error.error?.error || error.message || this.translate.instant('SYSTEM.CONNECTION_LOGS.DELETE_ERROR') || 'Error deleting connection logs';
        this.deleteConnectionLogsMessageVisible = true;
        
        setTimeout(() => {
          this.deleteConnectionLogsMessageVisible = false;
          this.deleteConnectionLogsMessage = '';
        }, 5000);
      }
    });
  }
}

