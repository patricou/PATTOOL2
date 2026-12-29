import { BrowserModule } from '@angular/platform-browser';
import { NgModule, Component, DoBootstrap, ApplicationRef } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { HttpClientModule, HttpClient } from '@angular/common/http';
import { RouterModule } from '@angular/router';
import { TranslateModule, TranslateLoader } from '@ngx-translate/core';
import { TranslateHttpLoader } from '@ngx-translate/http-loader';
import { NgbModule } from '@ng-bootstrap/ng-bootstrap';
import { HomeModule } from "./home/home.module";
import { EvenementsModule } from './evenements/evenements.module';
import { ChatModule } from './communications/communications.module';
import { MapsModule } from './other/other.module';
import { AppComponent } from './app.component';
import { HomePageComponent } from './home/home-page/home-page.component';
import { HomeEvenementsComponent } from './evenements/home-evenements/home-evenements.component';
import { PageNotFoundComponent } from './page-not-found/page-not-found.component';
import { ChatComponent } from './communications/chat/chat.component';
import { AboutComponent } from './other/about/about.component';
import { CreateEvenementComponent } from './evenements/create-evenement/create-evenement.component';
import { UpdateEvenementComponent } from './evenements/update-evenement/update-evenement.component';
import { DetailsEvenementComponent } from './evenements/details-evenement/details-evenement.component';
import { AccesRefuseEvenementComponent } from './evenements/acces-refuse-evenement/acces-refuse-evenement.component';
import { KeycloakHttpInterceptor } from './keycloak/keycloak.http';
import { HTTP_INTERCEPTORS } from '@angular/common/http';
import { MembersService } from './services/members.service';
import { CommonvaluesService } from './services/commonvalues.service';
import { FileService } from './services/file.service';
import { environment } from '../environments/environment';
import { LinksAdminModule } from './admin/links-admin/links-admin.module';
import { LinksAdminComponent } from './admin/links-admin/links-admin.component';
import { HashLocationStrategy, LocationStrategy, IMAGE_CONFIG } from '@angular/common';
import { UnsavedChangesGuard } from './guards/unsaved-changes.guard';
import { IotRoleGuard } from './guards/iot-role.guard';
import { AdminRoleGuard } from './guards/admin-role.guard';
import { calculatorModalGuard } from './guards/calculator-modal.guard';
import { IotService } from './services/iot.service';
import { LocalNetworkService } from './services/local-network.service';
import { NavigationButtonsModule } from './shared/navigation-buttons/navigation-buttons.module';
import { SlideshowModalModule } from './shared/slideshow-modal/slideshow-modal.module';
import { TraceViewerModalModule } from './shared/trace-viewer-modal/trace-viewer-modal.module';
import { CacheService } from './services/cache.service';
import { FriendsService } from './services/friends.service';
import { ApiService } from './services/api.service';
import { AgGridModule } from 'ag-grid-angular';
import { ModuleRegistry, AllCommunityModule } from 'ag-grid-community';

// Register AG Grid modules
ModuleRegistry.registerModules([AllCommunityModule]);

// AoT requires an exported function for factories
export function HttpLoaderFactory(http: HttpClient) {
	return new TranslateHttpLoader(http, './assets/i18n/', '.json?v=20261229sunfreeze');
}

@NgModule({
	declarations: [
	],
	imports: [
		BrowserModule,
		FormsModule,
		HttpClientModule,
		AppComponent,
		PageNotFoundComponent,
		DetailsEvenementComponent,
		AccesRefuseEvenementComponent,
		HomeModule,
		EvenementsModule,
		ChatModule,
		MapsModule,
		LinksAdminModule,
		NavigationButtonsModule,
		SlideshowModalModule,
		TraceViewerModalModule,
		AgGridModule,
		TranslateModule.forRoot({
			defaultLanguage: 'en',
			useDefaultLang: true,
			loader: {
				provide: TranslateLoader,
				useFactory: HttpLoaderFactory,
				deps: [HttpClient]
			}
		}),
		RouterModule.forRoot([
			{ path: '', redirectTo: 'photos', pathMatch: 'full' },
			{ path: 'even', component: HomeEvenementsComponent },
			{ path: 'neweven', component: CreateEvenementComponent },
			{ path: 'updeven/:id', component: UpdateEvenementComponent, canDeactivate: [UnsavedChangesGuard] },
			{ path: 'details-evenement/:id', component: DetailsEvenementComponent },
			{ path: 'acces-refuse-evenement/:id', component: AccesRefuseEvenementComponent },
			{ path: 'results', component: ChatComponent },
			{ path: 'maps', component: AboutComponent },
			{ path: 'links-admin', component: LinksAdminComponent },
			{ path: 'home', component: HomePageComponent },
			{
				path: 'sos',
				loadComponent: () => import('./sos/sos.component').then((m) => m.SosComponent)
			},
			{
				path: 'profile',
				loadComponent: () =>
					import('./user-profile/user-profile.component').then((m) => m.UserProfileComponent)
			},
			// Lazy loaded routes - loaded on demand to reduce initial bundle size
			{ 
				path: 'links', 
				loadChildren: () => import('./links/links.module').then(m => m.LinksModule)
			},
			{ 
				path: 'friends', 
				loadChildren: () => import('./friends/friends.module').then(m => m.FriendsModule)
			},
			{ 
				path: 'iot', 
				loadComponent: () => import('./iothome/iothome.component').then(m => m.IothomeComponent),
				canActivate: [IotRoleGuard]
			},
			{
				path: 'iot/local-network',
				loadComponent: () => import('./local-network/local-network.component').then(m => m.LocalNetworkComponent),
				canActivate: [IotRoleGuard]
			},
			{
				path: 'iot/network-sentinel',
				loadComponent: () => import('./network-sentinel/network-sentinel.component').then(m => m.NetworkSentinelComponent),
				canActivate: [AdminRoleGuard]
			},
			{
				path: 'iot/cameras',
				loadComponent: () => import('./iot-cameras/iot-cameras.component').then(m => m.IotCamerasComponent),
				canActivate: [IotRoleGuard]
			},
			{
				path: 'iot/proxy',
				loadComponent: () => import('./iot-proxy/iot-proxy.component').then(m => m.IotProxyComponent),
				canActivate: [IotRoleGuard]
			},
			{
				path: 'iot/artisans',
				loadComponent: () =>
					import('./artisans/artisans-nearby.component').then(m => m.ArtisansNearbyComponent),
				data: { source: 'sirene' }
			},
			{
				path: 'iot/pros',
				redirectTo: '/iot/artisans',
				pathMatch: 'full'
			},
			{ 
				path: 'photos', 
				loadChildren: () => import('./photo-timeline/photo-timeline.module').then(m => m.PhotoTimelineModule)
			},
			{ 
				path: 'system', 
				loadComponent: () => import('./system/system.component').then(m => m.SystemComponent),
				canActivate: [AdminRoleGuard]
			},
			{
				path: 'tools/journaux',
				loadComponent: () => import('./server-logs/server-logs.component').then(m => m.ServerLogsComponent),
				canActivate: [AdminRoleGuard]
			},
			{
				path: 'tools/pattool-parameters',
				loadComponent: () =>
					import('./pattool-parameters/pattool-parameters.component').then(m => m.PattoolParametersComponent)
			},
			{ 
				path: 'api/openweathermap', 
				loadComponent: () => import('./openweathermap/openweathermap.component').then(m => m.OpenWeatherMapComponent)
			},
			{
				path: 'api/meteo-france',
				loadComponent: () => import('./meteo-france/meteo-france.component').then(m => m.MeteoFranceComponent)
			},
			{ 
				path: 'api/address-geocode', 
				loadComponent: () => import('./address-geocode/address-geocode.component').then(m => m.AddressGeocodeComponent)
			},
			{
				path: 'api/news',
				loadComponent: () => import('./news/news.component').then(m => m.NewsComponent)
			},
			{
				path: 'api/wiki',
				loadComponent: () => import('./wiki/wiki.component').then(m => m.WikiComponent)
			},
			{
				path: 'api/currency-converter',
				loadComponent: () => import('./currency-converter/currency-converter.component').then(m => m.CurrencyConverterComponent)
			},
			{
				path: 'api/timezone-converter',
				loadComponent: () => import('./timezone-converter/timezone-converter.component').then(m => m.TimezoneConverterComponent)
			},
			{
				path: 'api/gps-routing',
				loadComponent: () => import('./gps-routing/gps-routing.component').then(m => m.GpsRoutingComponent)
			},
			{
				path: 'api/gps',
				loadComponent: () => import('./gps-track/gps-track.component').then(m => m.GpsTrackComponent)
			},
			{
				path: 'api/gpx-trace',
				loadComponent: () => import('./gpx-trace/gpx-trace.component').then(m => m.GpxTraceComponent)
			},
			{
				path: 'api/vivant',
				loadComponent: () => import('./living-identify/living-identify.component').then(m => m.LivingIdentifyComponent)
			},
			{
				path: 'api/stock-exchange',
				loadComponent: () => import('./stock-exchange/stock-exchange.component').then(m => m.StockExchangeComponent)
			},
			{
				path: 'api/cryptos',
				loadComponent: () => import('./cryptos/cryptos.component').then(m => m.CryptosComponent)
			},
			{
				path: 'api/electricite',
				loadComponent: () => import('./electricite/electricite.component').then(m => m.ElectriciteComponent)
			},
			{
				path: 'api/foncier',
				loadComponent: () => import('./foncier/foncier.component').then(m => m.FoncierComponent)
			},
			{
				path: 'api/foncier/cerema',
				loadComponent: () => import('./foncier/foncier.component').then(m => m.FoncierComponent),
				data: { provider: 'cerema' }
			},
			{
				path: 'api/foncier/stream-estate',
				loadComponent: () => import('./foncier/foncier.component').then(m => m.FoncierComponent),
				data: { provider: 'stream-estate' }
			},
			{
				path: 'api/foncier/chercher-trouver',
				loadComponent: () => import('./foncier/foncier.component').then(m => m.FoncierComponent),
				data: { provider: 'chercher-trouver' }
			},
			{
				path: 'api/foncier/fluximmo',
				loadComponent: () => import('./foncier/foncier.component').then(m => m.FoncierComponent),
				data: { provider: 'fluximmo' }
			},
			{
				path: 'api/foncier/regroupe-immo',
				loadComponent: () => import('./foncier/foncier.component').then(m => m.FoncierComponent),
				data: { provider: 'regroupe-immo' }
			},
			{
				path: 'api/foncier-suisse',
				loadComponent: () => import('./foncier-suisse/foncier-suisse.component').then(m => m.FoncierSuisseComponent)
			},
			{
				path: 'api/foncier-suisse/search',
				loadComponent: () => import('./foncier-suisse/foncier-suisse.component').then(m => m.FoncierSuisseComponent),
				data: { tab: 'search' }
			},
			{
				path: 'api/foncier-suisse/popular',
				loadComponent: () => import('./foncier-suisse/foncier-suisse.component').then(m => m.FoncierSuisseComponent),
				data: { tab: 'popular' }
			},
			{
				path: 'api/foncier-suisse/chances',
				loadComponent: () => import('./foncier-suisse/foncier-suisse.component').then(m => m.FoncierSuisseComponent),
				data: { tab: 'chances' }
			},
			{
				path: 'api/foncier-suisse/guides',
				loadComponent: () => import('./foncier-suisse/foncier-suisse.component').then(m => m.FoncierSuisseComponent),
				data: { tab: 'guides' }
			},
			{
				path: 'tools/loto',
				loadComponent: () => import('./loto/loto.component').then(m => m.LotoComponent)
			},
			{
				path: 'tools/euromillions',
				loadComponent: () => import('./euromillions/euromillions.component').then(m => m.EuromillionsComponent)
			},
			{
				path: 'tools/calculator',
				canActivate: [calculatorModalGuard],
				loadComponent: () => import('./calculator/calculator.component').then(m => m.CalculatorComponent)
			},
			{
				path: 'tools/cern',
				loadComponent: () => import('./cern/cern.component').then(m => m.CernComponent)
			},
			{
				path: 'tools/chimie',
				loadComponent: () => import('./chimie/chimie.component').then(m => m.ChimieComponent)
			},
			{
				path: 'tools/code',
				loadComponent: () => import('./code/code.component').then(m => m.CodeComponent)
			},
			{
				path: 'tools/tv-watcher',
				loadComponent: () => import('./tv-watcher/tv-watcher.component').then(m => m.TvWatcherComponent)
			},
			{
				path: 'tools/radio-watcher',
				loadComponent: () => import('./radio-watcher/radio-watcher.component').then(m => m.RadioWatcherComponent)
			},
			{
				path: 'tools/deezer',
				loadComponent: () => import('./deezer-watcher/deezer-watcher.component').then(m => m.DeezerWatcherComponent)
			},
			{
				path: 'tools/book-watcher',
				loadComponent: () => import('./book-watcher/book-watcher.component').then(m => m.BookWatcherComponent)
			},
			{
				path: 'tools/archive-watcher',
				loadComponent: () =>
					import('./archive-watcher/archive-watcher.component').then(m => m.ArchiveWatcherComponent)
			},
			{
				path: 'tools/webcam',
				loadComponent: () =>
					import('./webcam-watcher/webcam-watcher.component').then(m => m.WebcamWatcherComponent)
			},
			{
				path: 'tools/youtube',
				loadComponent: () =>
					import('./youtube-watcher/youtube-watcher.component').then(m => m.YoutubeWatcherComponent)
			},
			{
				path: 'tools/tmdb',
				loadComponent: () =>
					import('./tmdb-watcher/tmdb-watcher.component').then(m => m.TmdbWatcherComponent)
			},
			{
				path: 'tools/telegram',
				loadComponent: () =>
					import('./telegram-watcher/telegram-watcher.component').then(m => m.TelegramWatcherComponent)
			},
			{
				path: 'tools/video-montage',
				loadComponent: () =>
					import('./video-montage/video-montage.component').then(m => m.VideoMontageComponent)
			},
			{
				path: 'tools/tv-popout',
				loadComponent: () => import('./tv-watcher/tv-popout.component').then(m => m.TvPopoutComponent)
			},
			{
				path: 'tools/solar-system',
				loadComponent: () => import('./solar-system/solar-system.component').then(m => m.SolarSystemComponent)
			},
			{
				path: 'tools/ciel',
				loadComponent: () => import('./ciel/ciel.component').then(m => m.CielComponent)
			},
			{
				path: 'tools/univers-futur',
				loadComponent: () =>
					import('./univers-futur/univers-futur.component').then(m => m.UniversFuturComponent)
			},
			{
				path: 'tools/espace-temps',
				loadComponent: () =>
					import('./espace-temps/espace-temps.component').then(m => m.EspaceTempsComponent)
			},
			{
				path: 'tools/eclipse',
				loadComponent: () => import('./eclipse/eclipse.component').then(m => m.EclipseComponent)
			},
			{
				path: 'tools/nasa',
				loadComponent: () => import('./nasa/nasa.component').then(m => m.NasaComponent)
			},
			{
				path: 'tools/gaia',
				loadComponent: () => import('./gaia/gaia.component').then(m => m.GaiaComponent)
			},
			{
				path: 'tools/astro-compass',
				loadComponent: () =>
					import('./astro-compass/astro-compass.component').then(m => m.AstroCompassComponent)
			},
			{
				path: 'tools/nord',
				loadComponent: () => import('./nord/nord.component').then(m => m.NordComponent)
			},
			{
				path: 'tools/direction',
				loadComponent: () => import('./direction/direction.component').then(m => m.DirectionComponent)
			},
			{
				path: 'tools/relief-finder',
				loadComponent: () =>
					import('./relief-finder/relief-finder.component').then(m => m.ReliefFinderComponent)
			},
			{
				path: 'tools/detection-error',
				loadComponent: () =>
					import('./detection-error/detection-error.component').then(m => m.DetectionErrorComponent)
			},
			{
				path: 'tools/world-globe',
				loadComponent: () => import('./world-globe/world-globe.component').then(m => m.WorldGlobeComponent)
			},
			{
				path: 'tools/security-scan',
				loadComponent: () =>
					import('./world-security-scan/world-security-scan.component').then(m => m.WorldSecurityScanComponent)
			},
			{
				path: 'tools/apk',
				loadComponent: () =>
					import('./apk-download/apk-download.component').then(m => m.ApkDownloadComponent)
			},
			{
				path: 'tools/pdf-converter',
				loadComponent: () =>
					import('./pdf-converter/pdf-converter.component').then(m => m.PdfConverterComponent)
			},
			{
				path: 'tools/ods-editor',
				loadComponent: () =>
					import('./ods-editor/ods-editor.component').then(m => m.OdsEditorComponent)
			},
			{
				path: 'tools/horloge',
				loadComponent: () =>
					import('./clock/clock.component').then(m => m.ClockComponent)
			},
			{
				path: 'calendrier',
				loadComponent: () => import('./calendar/calendar.component').then(m => m.CalendarComponent)
			},
			{
				path: 'todolists',
				loadComponent: () => import('./todolists/todolists.component').then(m => m.TodolistsComponent)
			},
			{
				path: 'notes',
				loadComponent: () => import('./notes/notes.component').then(m => m.NotesComponent)
			},
			{ path: '**', redirectTo: 'home', pathMatch: 'full' }
		], { onSameUrlNavigation: 'reload' }),
		NgbModule,
	],
	providers: [
		MembersService,
		FileService,
		CommonvaluesService,
		IotService,
		LocalNetworkService,
		CacheService,
		FriendsService, // Provided globally because used by HomeEvenementsComponent (eager-loaded)
		ApiService,
		// to be able to do F5 in prod		
		{ provide: LocationStrategy, useClass: HashLocationStrategy },
		{ provide: TranslateLoader, useFactory: HttpLoaderFactory, deps: [HttpClient] },
		// HTTP Interceptor
		{ provide: HTTP_INTERCEPTORS, useClass: KeycloakHttpInterceptor, multi: true },
		/**
		 * Désactive les warnings dev d'Angular sur les <img> :
		 *   - disableImageSizeWarning : NG0913 (« An image with src ... has intrinsic
		 *     dimensions much larger than its rendered size »). On l'a en permanence
		 *     pour les images générées par DALL·E 3 (1024×1024 ou 1024×1536, avec
		 *     les metadata C2PA en plus) qui sont volontairement affichées plus
		 *     petites dans le chat assistant. La pleine résolution est conservée
		 *     pour la copie presse-papier, le slideshow, le partage WhatsApp et
		 *     l'insertion en pièce jointe d'événement.
		 *   - disableImageLazyLoadWarning : NG0914 (loading="lazy" sur image LCP).
		 *
		 * Ces warnings n'apparaissent qu'en dev et n'affectent pas le runtime prod,
		 * mais ils polluent la console en boucle dès qu'on génère une image.
		 */
		{ provide: IMAGE_CONFIG, useValue: { disableImageSizeWarning: true, disableImageLazyLoadWarning: true } }
	]
})
export class AppModule implements DoBootstrap {
	ngDoBootstrap(appRef: ApplicationRef): void {
		// Bootstrap the standalone AppComponent
		appRef.bootstrap(AppComponent);
	}
}
