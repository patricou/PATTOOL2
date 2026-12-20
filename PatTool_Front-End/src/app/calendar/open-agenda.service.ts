import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, of } from 'rxjs';
import { catchError } from 'rxjs/operators';
import { environment } from '../../environments/environment';

export interface OpenAgendaEvent {
    uid: string;
    title: string;
    start: string;
    end: string;
    allDay: boolean;
    city?: string | null;
    venue?: string | null;
    address?: string | null;
    url?: string | null;
    imageUrl?: string | null;
    conditions?: string | null;
    keywords?: string[];
}

export interface OpenAgendaPage {
    error?: string | null;
    city?: string | null;
    events: OpenAgendaEvent[];
}

/** Public OpenAgenda events for the calendar, via the PatTool backend. */
@Injectable({ providedIn: 'root' })
export class OpenAgendaService {
    private readonly http = inject(HttpClient);
    private readonly baseUrl = `${environment.API_URL}calendar/openagenda`;

    getEvents(city: string, from: Date, to: Date): Observable<OpenAgendaPage> {
        const place = (city || '').trim();
        if (!place) {
            return of({ events: [] });
        }
        const params = new HttpParams()
            .set('city', place)
            .set('from', from.toISOString())
            .set('to', to.toISOString());
        return this.http.get<OpenAgendaPage>(this.baseUrl, { params }).pipe(
            catchError(() => of({ error: 'upstream_error', events: [] }))
        );
    }
}
