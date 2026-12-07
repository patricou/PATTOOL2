import { Injectable } from '@angular/core';
import { HttpClient, HttpHeaders } from '@angular/common/http';
import { asyncScheduler, Observable, from, forkJoin, of } from 'rxjs';
import { finalize, map, observeOn, shareReplay, switchMap, tap, take } from 'rxjs/operators';
import { environment } from '../../environments/environment';
import { KeycloakService } from '../keycloak/keycloak.service';
import { MembersService } from '../services/members.service';

export interface CalendarEntry {
    kind: 'APPOINTMENT' | 'ACTIVITY';
    id: string;
    title: string;
    start: string;
    end: string;
    thumbnailFileId?: string | null;
    notes?: string | null;
    ownerMemberId?: string | null;
    ownerName?: string | null;
    visibility?: string | null;
    friendGroupId?: string | null;
    friendGroupIds?: string[] | null;
    /** Linked to-do list id when the back-end attached one to this row. */
    todoListId?: string | null;
    /** Linked note id when the back-end attached one to this row. */
    noteId?: string | null;
    /** Linked activity id when this appointment references an event. */
    evenementId?: string | null;
}

export interface CalendarReminderMailResult {
    emailsSent: number;
    skippedNoEmail: number;
}

export interface CalendarVisibilityRecipient {
    memberId: string;
    displayName: string;
    userName?: string | null;
    hasEmail: boolean;
}

export interface CalendarVisibilityPreviewPayload {
    visibility?: string;
    friendGroupId?: string | null;
    friendGroupIds?: string[] | null;
}

export interface CalendarAppointmentPayload {
    title: string;
    notes?: string | null;
    startDate: string;
    endDate: string;
    visibility?: string;
    friendGroupId?: string | null;
    friendGroupIds?: string[] | null;
    evenementId?: string | null;
}

@Injectable({ providedIn: 'root' })
export class CalendarService {

    /** Réduit les appels forkJoin + token lors des changements de vue FullCalendar successifs (~TTL alignée au cache graphe serveur). */
    private static readonly HEADERS_CACHE_MS = 25_000;
    private static readonly ENTRIES_CACHE_MS = 45_000;

    private cachedHeaders: HttpHeaders | null = null;
    private headersCacheExpiryMs = 0;
    /** Fenêtre déjà chargée : une requête mois ± marge sert le range exact de FullCalendar sans second GET. */
    private windowStartMs = 0;
    private windowEndMs = 0;
    private windowEntries: CalendarEntry[] | null = null;
    private windowExpiryMs = 0;
    private inflightStartMs = 0;
    private inflightEndMs = 0;
    private inflight$: Observable<CalendarEntry[]> | null = null;
    private entriesGeneration = 0;

    constructor(
        private http: HttpClient,
        private keycloak: KeycloakService,
        private membersService: MembersService
    ) { }

    private withUserHeaders(): Observable<HttpHeaders> {
        const now = Date.now();
        if (this.cachedHeaders && now < this.headersCacheExpiryMs) {
            return of(this.cachedHeaders);
        }
        return forkJoin({
            member: this.membersService.getUserId({ skipGeolocation: true }),
            token: from(this.keycloak.getToken())
        }).pipe(
            map(({ member, token }) => {
                let h = new HttpHeaders({
                    Accept: 'application/json',
                    'Content-Type': 'application/json',
                    'user-id': member.id || ''
                });
                if (token) {
                    h = h.set('Authorization', 'Bearer ' + token);
                }
                return h;
            }),
            tap(h => {
                this.cachedHeaders = h;
                this.headersCacheExpiryMs = Date.now() + CalendarService.HEADERS_CACHE_MS;
            }),
            take(1)
        );
    }

    /** Warms member id + JWT cache before the first FullCalendar range fetch. */
    prewarmAuthHeaders(): void {
        this.withUserHeaders().pipe(take(1)).subscribe({ error: () => undefined });
    }

    /**
     * Démarre le GET agenda dès l’ouverture de la page, avant que FullCalendar ne demande son range.
     * La fenêtre couvre le mois visible plus la marge des jours hors mois.
     */
    prefetchAround(anchor: Date): void {
        const start = new Date(anchor.getFullYear(), anchor.getMonth(), 1 - 14);
        const end = new Date(anchor.getFullYear(), anchor.getMonth() + 1, 1 + 14);
        this.getEntries(start, end).pipe(take(1)).subscribe({ error: () => undefined });
    }

    getEntries(rangeStart: Date, rangeEnd: Date): Observable<CalendarEntry[]> {
        const startMs = rangeStart.getTime();
        const endMs = rangeEnd.getTime();
        const now = Date.now();
        if (this.windowEntries && now < this.windowExpiryMs && startMs >= this.windowStartMs && endMs <= this.windowEndMs) {
            return of(this.filterToRange(this.windowEntries, this.windowStartMs, this.windowEndMs, startMs, endMs)).pipe(
                observeOn(asyncScheduler)
            );
        }
        if (this.inflight$ && startMs >= this.inflightStartMs && endMs <= this.inflightEndMs) {
            const fetchedStart = this.inflightStartMs;
            const fetchedEnd = this.inflightEndMs;
            return this.inflight$.pipe(
                map(rows => this.filterToRange(rows, fetchedStart, fetchedEnd, startMs, endMs)),
                observeOn(asyncScheduler)
            );
        }
        const generation = this.entriesGeneration;
        const request$ = this.withUserHeaders().pipe(
            switchMap(headers =>
                this.http.get<CalendarEntry[]>(`${environment.API_URL}calendar/entries`, {
                    headers,
                    params: {
                        from: rangeStart.toISOString(),
                        to: rangeEnd.toISOString()
                    }
                })
            ),
            tap(entries => {
                if (generation !== this.entriesGeneration) {
                    return;
                }
                this.windowStartMs = startMs;
                this.windowEndMs = endMs;
                this.windowEntries = entries;
                this.windowExpiryMs = Date.now() + CalendarService.ENTRIES_CACHE_MS;
            }),
            finalize(() => {
                if (this.inflight$ === request$) {
                    this.inflight$ = null;
                }
            }),
            shareReplay(1)
        );
        this.inflightStartMs = startMs;
        this.inflightEndMs = endMs;
        this.inflight$ = request$;
        return request$.pipe(
            map(rows => this.filterToRange(rows, startMs, endMs, startMs, endMs)),
            observeOn(asyncScheduler)
        );
    }

    invalidateEntriesCache(): void {
        this.entriesGeneration++;
        this.windowStartMs = 0;
        this.windowEndMs = 0;
        this.windowEntries = null;
        this.windowExpiryMs = 0;
        this.inflight$ = null;
    }

    /** Garde les entrées qui chevauchent le range demandé quand la fenêtre chargée est plus large. */
    private filterToRange(
        entries: CalendarEntry[],
        fetchedStart: number,
        fetchedEnd: number,
        wantStart: number,
        wantEnd: number
    ): CalendarEntry[] {
        if (wantStart <= fetchedStart && wantEnd >= fetchedEnd) {
            return entries;
        }
        const out: CalendarEntry[] = [];
        for (const entry of entries) {
            const start = Date.parse(entry.start);
            const endRaw = Date.parse(entry.end);
            const end = Number.isFinite(endRaw) ? endRaw : start;
            if (!Number.isFinite(start) || (start <= wantEnd && end >= wantStart)) {
                out.push(entry);
            }
        }
        return out;
    }

    getAppointment(id: string): Observable<CalendarEntry> {
        return this.withUserHeaders().pipe(
            switchMap(headers =>
                this.http.get<CalendarEntry>(`${environment.API_URL}calendar/appointments/${id}`, { headers })
            )
        );
    }

    createAppointment(body: CalendarAppointmentPayload): Observable<{ id: string }> {
        return this.withUserHeaders().pipe(
            switchMap(headers =>
                this.http.post<{ id: string }>(`${environment.API_URL}calendar/appointments`, body, { headers })
            ),
            tap(() => this.invalidateEntriesCache())
        );
    }

    updateAppointment(id: string, body: CalendarAppointmentPayload): Observable<{ id: string }> {
        return this.withUserHeaders().pipe(
            switchMap(headers =>
                this.http.put<{ id: string }>(`${environment.API_URL}calendar/appointments/${id}`, body, { headers })
            ),
            tap(() => this.invalidateEntriesCache())
        );
    }

    deleteAppointment(id: string): Observable<unknown> {
        return this.withUserHeaders().pipe(
            switchMap(headers =>
                this.http.delete(`${environment.API_URL}calendar/appointments/${id}`, { headers })
            ),
            tap(() => this.invalidateEntriesCache())
        );
    }

    sendAppointmentReminderMail(id: string): Observable<CalendarReminderMailResult> {
        return this.withUserHeaders().pipe(
            switchMap(headers =>
                this.http.post<CalendarReminderMailResult>(
                    `${environment.API_URL}calendar/appointments/${id}/reminder-mail`,
                    {},
                    { headers }
                )
            )
        );
    }

    getVisibilityRecipients(appointmentId: string): Observable<CalendarVisibilityRecipient[]> {
        return this.withUserHeaders().pipe(
            switchMap(headers =>
                this.http.get<CalendarVisibilityRecipient[]>(
                    `${environment.API_URL}calendar/appointments/${appointmentId}/visibility-recipients`,
                    { headers }
                )
            )
        );
    }

    previewVisibilityRecipients(body: CalendarVisibilityPreviewPayload): Observable<CalendarVisibilityRecipient[]> {
        return this.withUserHeaders().pipe(
            switchMap(headers =>
                this.http.post<CalendarVisibilityRecipient[]>(
                    `${environment.API_URL}calendar/appointments/visibility-recipients-preview`,
                    body,
                    { headers }
                )
            )
        );
    }
}
