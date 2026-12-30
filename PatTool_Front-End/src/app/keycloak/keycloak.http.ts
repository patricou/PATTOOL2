import { Injectable } from '@angular/core';
import { HttpInterceptor, HttpRequest, HttpHandler, HttpEvent, HttpErrorResponse } from '@angular/common/http';
import { KeycloakService } from './keycloak.service';
import { Observable, from, throwError } from 'rxjs';
import { switchMap, catchError } from 'rxjs/operators';
import { isBrowserOffline, isNetworkHttpFailure } from '../shared/browser-offline.util';

/**
 * This provides an HTTP interceptor that adds the Keycloak token to each request.
 * Only adds token to API requests, not to static assets or i18n files.
 */
@Injectable()
export class KeycloakHttpInterceptor implements HttpInterceptor {
    constructor(private keycloakService: KeycloakService) {}

    intercept(req: HttpRequest<any>, next: HttpHandler): Observable<HttpEvent<any>> {
        // Skip adding token for static assets, i18n files, and other non-API requests
        const url = req.url.toLowerCase();
        
        // Check if this is a static asset or i18n file
        const isStaticAsset = url.includes('/assets/') || 
                             url.includes('/i18n/') ||
                             url.endsWith('.json') && (url.includes('/i18n/') || url.includes('keycloak.json'));
        
        // Check if this is an external URL that's not an API endpoint
        const isExternalNonApi = url.startsWith('http') && 
                                 !url.includes('/api/') && 
                                 !url.includes('/database/') && 
                                 !url.includes('/uploadfile') &&
                                 !url.includes('keycloak');

        if (isStaticAsset || isExternalNonApi) {
            return next.handle(req);
        }

        // Public health probes (MongoDB status for UI alert).
        const isHealthProbe = req.method === 'GET' && /\/api\/health\//i.test(req.url);
        if (isHealthProbe) {
            return next.handle(req);
        }

        // Map places (Overpass) is permitAll. Waiting on getToken() left the layer empty.
        const isMapPlaces = req.method === 'GET' && /\/api\/external\/map\/places(\?|$)/i.test(req.url);
        if (isMapPlaces) {
            return next.handle(req);
        }

        // Globe proxy (ISS, textures, GeoJSON…) is permitAll — skip Keycloak wait for faster ISS at open.
        const isGlobePublicApiGet =
            req.method === 'GET' && /\/api\/external\/globe\//i.test(req.url);
        if (isGlobePublicApiGet) {
            return next.handle(req);
        }

        // Radio catalog, now-playing and the stream proxy are permitAll.
        // Waiting on getToken() during a network drop redirected the WebView to Keycloak
        // and left "Page Web non disponible" in place of the app. Favorites, last station
        // and the cabinet skin stay authenticated.
        const isRadioPublicApiGet =
            req.method === 'GET'
            && /\/api\/external\/radio\//i.test(req.url)
            && !/\/api\/external\/radio\/(favorites|last-station|skin)(\/|$|\?)/i.test(req.url);
        if (isRadioPublicApiGet) {
            return next.handle(req);
        }

        // Free IPTV catalog / stream proxy is permitAll — skip Keycloak wait.
        // Favorites require JWT: do not skip /favorites.
        const isTvPublicApiGet =
            req.method === 'GET'
            && /\/api\/external\/tv\//i.test(req.url)
            && !/\/api\/external\/tv\/favorites/i.test(req.url);
        if (isTvPublicApiGet) {
            return next.handle(req);
        }

        // Book catalog + content/stream proxies are permitAll. Waiting on getToken() here
        // caused full-page Keycloak login redirects when opening a book (looks like book-watcher "reset").
        const isBookPublicApiGet =
            req.method === 'GET' && /\/api\/external\/book\//i.test(req.url);
        if (isBookPublicApiGet) {
            return next.handle(req);
        }

        // NASA Open APIs are permitAll. Waiting on getToken() or a 401 redirected to
        // Keycloak and reloaded /tools/nasa in a loop.
        const isNasaPublicApiGet =
            req.method === 'GET' && /\/api\/external\/nasa\//i.test(req.url);
        if (isNasaPublicApiGet) {
            return next.handle(req);
        }

        // Gaia TAP / DataLink are permitAll. Waiting on getToken() reloads the page through Keycloak.
        const isGaiaPublicApi =
            /\/api\/external\/gaia\//i.test(req.url)
            && (req.method === 'GET' || req.method === 'POST' || req.method === 'DELETE');
        if (isGaiaPublicApi) {
            return next.handle(req);
        }

        // Deezer catalog and the Deezer → YouTube clip lookup are permitAll. A YouTube click that waited on
        // getToken() sent the page to Keycloak and stopped the clip. The per-user routes stay authenticated.
        const isDeezerPublicApi =
            (req.method === 'GET'
                && /\/api\/external\/deezer\//i.test(req.url)
                && !/\/api\/external\/deezer\/(favorites|user-playlists|concert|skin)(\/|$|\?)/i.test(req.url))
            || (req.method === 'POST'
                && /\/api\/external\/deezer\/youtube-links(\/stored)?(\?|$)/i.test(req.url))
            || (req.method === 'DELETE'
                && /\/api\/external\/deezer\/youtube-links\/\d+(\?|$)/i.test(req.url));
        if (isDeezerPublicApi) {
            return next.handle(req);
        }

        // YouTube search, clip size and thumbnails are permitAll. Favorites stay authenticated.
        const isYoutubePublicApiGet =
            req.method === 'GET'
            && /\/api\/external\/youtube\/(status|search|popular|image|oembed|clip)(\?|$|\/)/i.test(req.url);
        if (isYoutubePublicApiGet) {
            return next.handle(req);
        }

        // Stellarium, Sky-Map and Wikipedia are permitAll. Waiting on getToken()
        // redirected to login when the ISS fiche loaded (Noctua Sky 502 + session not ready).
        const isPublicSkyCatalogGet =
            req.method === 'GET'
            && /\/api\/external\/(stellarium|skymap|wiki)\//i.test(req.url);
        if (isPublicSkyCatalogGet) {
            return next.handle(req);
        }

        // TheAudioDB and MusicBrainz are permitAll. The radio artist sheet calls them
        // as soon as it opens. A stale bearer token makes the API answer 401, and
        // the login redirect then reloads the radio page a few seconds later.
        const isPublicMusicCatalogGet =
            req.method === 'GET'
            && /\/api\/external\/(audiodb|musicbrainz)\//i.test(req.url);
        if (isPublicMusicCatalogGet) {
            return next.handle(req);
        }

        // Living identification is permitAll. Waiting on getToken() sent the page to Keycloak.
        const isLivingPublicApi =
            /\/api\/external\/living\//i.test(req.url)
            && (req.method === 'GET' || req.method === 'POST');
        if (isLivingPublicApi) {
            return next.handle(req);
        }

        // Webcam catalog is permitAll. Waiting on getToken() redirected to Keycloak
        // and reloaded the webcam page in a loop. /last and /favorites stay authenticated.
        const isWebcamPublicApiGet =
            req.method === 'GET'
            && /\/api\/external\/webcam\//i.test(req.url)
            && !/\/api\/external\/webcam\/(last|favorites)(\/|$|\?)/i.test(req.url);
        if (isWebcamPublicApiGet) {
            return next.handle(req);
        }

        // Foncier proxies (Cerema / Stream Estate / ChercherTrouver) are permitAll.
        // Waiting on getToken() here redirected to Keycloak and reloaded the page in a loop.
        const isFoncierPublicApi =
            /\/api\/external\/foncier\//i.test(req.url)
            && (req.method === 'GET' || req.method === 'POST');
        if (isFoncierPublicApi) {
            return next.handle(req);
        }

        // Artisans / nearby trades proxies are permitAll. A long Overpass wait plus
        // getToken() used to redirect to Keycloak and reload the page.
        const isArtisansPublicApi =
            /\/api\/external\/artisans\/(nearby|website|cache)(\?|$|\/)/i.test(req.url)
            && (req.method === 'GET' || req.method === 'POST')
            && !/\/favorites/i.test(req.url);
        if (isArtisansPublicApi) {
            return next.handle(req);
        }

        // Public Overpass mirrors (nearby trades fallback). The path contains /api/
        // so the generic external skip above does not apply.
        const isOverpassInterpreter = /overpass/i.test(req.url) && /\/interpreter/i.test(req.url);
        if (isOverpassInterpreter) {
            return next.handle(req);
        }

        const isWikidataLookup = /wikidata\.org/i.test(req.url);
        if (isWikidataLookup) {
            return next.handle(req);
        }

        // If the caller already set Authorization (e.g. FileService.getHeaderWithToken() or POST /memb/user),
        // pass through without a second getToken(). Still react to 401: that call is how an expired
        // access token shows up at startup, and it must go to login instead of a blocking alert.
        if (req.headers.has('Authorization')) {
            return next.handle(req).pipe(
                catchError((error: HttpErrorResponse) => {
                    if (error.status === 401 && !this.shouldSkipLoginRedirect(error) && !this.isLoginRedirectExempt(req)) {
                        console.warn('[KEYCLOAK INTERCEPTOR] 401 on pre-authorized request — redirecting to login', req.url);
                        this.keycloakService.redirectToLogin();
                    }
                    return throwError(() => error);
                })
            );
        }

        // IoT proxy list/CRUD requires the Iot role. The links page used to call this
        // for every user; 401/403 or getToken() failure then Keycloak-login() → reload loop.
        const isIotProxiesRoleGated =
            /\/api\/iot-proxies(\/|$|\?)/i.test(req.url)
            && !/\/api\/iot-proxies\/forward(\/|$|\?)/i.test(req.url);

        // For API requests, try to add the token
        // Handle case where token might not be available yet (during initialization)
        // Interceptor decides whether to redirect; getToken() must not login() on its own
        // (otherwise skip-redirect paths like iot-proxies / events still reload the page).
        return from(this.keycloakService.getToken({ redirectOnFailure: false })).pipe(
            switchMap(token => {
                if (token) {
                    const authReq = req.clone({
                        headers: req.headers.set('Authorization', 'Bearer ' + token)
                    });
                    return next.handle(authReq).pipe(
                        catchError((error: HttpErrorResponse) => {
                            // For GET event API: do NOT redirect on 401/403 - let component show "ask owner" or error
                            const isEventApiGet = req.method === 'GET' && /\/api\/even/i.test(req.url);
                            if (isEventApiGet && (error.status === 401 || error.status === 403)) {
                                return throwError(() => error);
                            }
                            if (isIotProxiesRoleGated && (error.status === 401 || error.status === 403)) {
                                return throwError(() => error);
                            }
                            // Handle 401 Unauthorized - session expired (never while offline: Chrome would show "hors connexion")
                            if (error.status === 401 && !this.shouldSkipLoginRedirect(error)) {
                                console.warn('[KEYCLOAK INTERCEPTOR] ⚠️ Received 401 Unauthorized - session expired, redirecting to login');
                                console.warn('[KEYCLOAK INTERCEPTOR] Request URL:', error.url);
                                console.trace('[KEYCLOAK INTERCEPTOR] Stack trace:');
                                this.keycloakService.redirectToLogin();
                                return throwError(() => error);
                            }
                            return throwError(() => error);
                        })
                    );
                } else {
                    // If no token available, proceed without auth header
                    const isEventApiGet = req.method === 'GET' && /\/api\/even/i.test(req.url);
                    return next.handle(req).pipe(
                        catchError((error: HttpErrorResponse) => {
                            // For GET event API: do NOT redirect - let component show "ask owner" message
                            if (isEventApiGet && (error.status === 401 || error.status === 403)) {
                                return throwError(() => error);
                            }
                            if (isIotProxiesRoleGated && (error.status === 401 || error.status === 403)) {
                                return throwError(() => error);
                            }
                            // Handle 401 Unauthorized - session expired
                            if (error.status === 401 && !this.shouldSkipLoginRedirect(error)) {
                                console.warn('[KEYCLOAK INTERCEPTOR] ⚠️ Received 401 Unauthorized - no token available, redirecting to login');
                                console.warn('[KEYCLOAK INTERCEPTOR] Request URL:', error.url);
                                console.trace('[KEYCLOAK INTERCEPTOR] Stack trace:');
                                this.keycloakService.redirectToLogin();
                            }
                            return throwError(() => error);
                        })
                    );
                }
            }),
            catchError(error => {
                // If token retrieval fails, check if we should still proceed (no redirect)
                const isDiscussionFileRequest = req.url.includes('/api/discussions/files/');
                const isUploadLogRequest = req.url.includes('/upload-logs/');
                const isUploadPostRequest = req.url.includes('/uploadfile') || req.url.includes('/uploadondisk');
                // GET event API (list, detail, etc.): proceed without token so backend can return 401/403
                // and the component can show content or "ask owner" instead of redirecting (which would abort all in-flight requests)
                const isEventApiGet = req.method === 'GET' && /\/api\/even/i.test(req.url);
                
                if (isIotProxiesRoleGated) {
                    console.debug('[KEYCLOAK INTERCEPTOR] Token retrieval failed for iot-proxies - not redirecting');
                    return throwError(() => error);
                }

                if (isUploadLogRequest) {
                    console.debug('[KEYCLOAK INTERCEPTOR] Token retrieval failed for upload-log polling - not redirecting');
                    return throwError(() => error);
                }
                
                if (isUploadPostRequest) {
                    console.warn('[KEYCLOAK INTERCEPTOR] Token retrieval failed for file upload - not redirecting so user can see error in modal');
                    return throwError(() => error);
                }
                
                if (isDiscussionFileRequest) {
                    // For discussion file requests, proceed without token
                    console.debug('[KEYCLOAK INTERCEPTOR] Token retrieval failed for discussion file request - proceeding without token (file may not exist)');
                    return next.handle(req).pipe(
                        catchError((httpError: HttpErrorResponse) => {
                            if (httpError.status === 404) {
                                return throwError(() => httpError);
                            }
                            if (httpError.status === 401) {
                                console.debug('[KEYCLOAK INTERCEPTOR] 401 on discussion file request - not redirecting (may be missing file)');
                                return throwError(() => httpError);
                            }
                            return throwError(() => httpError);
                        })
                    );
                }
                
                if (isEventApiGet) {
                    console.debug('[KEYCLOAK INTERCEPTOR] Token retrieval failed for event API GET - proceeding without token (backend will return 401/403 if needed)');
                    return next.handle(req).pipe(
                        catchError((httpError: HttpErrorResponse) => {
                            // Do NOT redirect on 401/403 for event API - let component show "ask owner" or error
                            if (httpError.status === 401 || httpError.status === 403) {
                                return throwError(() => httpError);
                            }
                            return throwError(() => httpError);
                        })
                    );
                }

                if (this.shouldSkipLoginRedirect()) {
                    console.warn('[KEYCLOAK INTERCEPTOR] Token retrieval failed while offline — not redirecting to login');
                    return throwError(() => error);
                }
                
                // For other requests, redirect to login if token retrieval fails
                console.warn('[KEYCLOAK INTERCEPTOR] ⚠️ Token retrieval failed - redirecting to login');
                console.trace('[KEYCLOAK INTERCEPTOR] Stack trace:');
                this.keycloakService.redirectToLogin();
                return throwError(() => error);
            })
        );
    }

    private shouldSkipLoginRedirect(error?: HttpErrorResponse): boolean {
        return isBrowserOffline() || isNetworkHttpFailure(error);
    }

    /** Paths that must surface 401/403 to the caller instead of replacing the page with Keycloak. */
    private isLoginRedirectExempt(req: HttpRequest<any>): boolean {
        const url = req.url;
        if (req.method === 'GET' && /\/api\/even/i.test(url)) {
            return true;
        }
        if (/\/api\/iot-proxies(\/|$|\?)/i.test(url) && !/\/api\/iot-proxies\/forward(\/|$|\?)/i.test(url)) {
            return true;
        }
        if (url.includes('/api/discussions/files/') || url.includes('/upload-logs/')) {
            return true;
        }
        // Optional per-user webcam state: a 401 must fall through to localStorage,
        // not replace the page with Keycloak (that reloaded /tools/webcam in a loop).
        if (/\/api\/external\/webcam\/(last|favorites)(\/|$|\?)/i.test(url)) {
            return true;
        }
        if (req.method === 'GET' && /\/api\/external\/(stellarium|skymap|wiki)\//i.test(url)) {
            return true;
        }
        if (req.method === 'GET' && /\/api\/external\/(audiodb|musicbrainz)\//i.test(url)) {
            return true;
        }
        if (/\/api\/external\/living\//i.test(url) && (req.method === 'GET' || req.method === 'POST')) {
            return true;
        }
        if (req.method === 'GET'
            && /\/api\/external\/radio\//i.test(url)
            && !/\/api\/external\/radio\/(favorites|last-station|skin)(\/|$|\?)/i.test(url)) {
            return true;
        }
        return url.includes('/uploadfile') || url.includes('/uploadondisk');
    }
}