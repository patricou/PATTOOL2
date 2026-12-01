import { Injectable } from '@angular/core';
import { Observable, of } from 'rxjs';
import { catchError, map, switchMap } from 'rxjs/operators';

import { ApiService, DeezerTrack } from '../services/api.service';

export type RadioDeezerFavoriteResult =
  | { status: 'saved' | 'already'; track: DeezerTrack }
  | { status: 'nomatch'; query: string }
  | { status: 'empty' | 'error' };

/**
 * Finds the song on air in the Deezer catalog and stores that track
 * in the user's Deezer favorites. Does not start playback.
 */
@Injectable({ providedIn: 'root' })
export class RadioDeezerFavoriteService {
  constructor(private api: ApiService) {}

  save(artist: string, title: string): Observable<RadioDeezerFavoriteResult> {
    const air = splitAir(artist, title);
    if (!air.title) {
      return of({ status: 'empty' });
    }
    const plain = [air.artist, air.title].filter(Boolean).join(' ').slice(0, 180);
    const advanced = air.artist
      ? `artist:"${air.artist.replace(/"/g, '')}" track:"${air.title.replace(/"/g, '')}"`.slice(0, 220)
      : '';
    return this.search(advanced || plain).pipe(
      switchMap((tracks) => {
        const hit = pickRadioDeezerTrack(tracks, air.artist, air.title);
        if (hit || !advanced) {
          return of(hit);
        }
        return this.search(plain).pipe(map((more) => pickRadioDeezerTrack(more, air.artist, air.title)));
      }),
      switchMap((track) => {
        if (!track) {
          return of({ status: 'nomatch' as const, query: plain });
        }
        return this.api.getDeezerFavorites().pipe(
          switchMap((favs) => {
            const already = (favs?.items || []).some(
              (item) => item.kind === 'track' && item.track?.id === track.id
            );
            if (already) {
              return of({ status: 'already' as const, track });
            }
            return this.api.addDeezerFavorite({ kind: 'track', track }).pipe(
              map(() => ({ status: 'saved' as const, track }))
            );
          })
        );
      }),
      catchError(() => of({ status: 'error' as const }))
    );
  }

  private search(query: string): Observable<DeezerTrack[]> {
    const q = query.trim();
    if (!q) {
      return of([]);
    }
    return this.api.getDeezerSearch(q, 'track').pipe(
      map((res) => res?.tracks || []),
      catchError(() => of([]))
    );
  }
}

export function splitAir(artist: string, title: string): { artist: string; title: string } {
  let a = (artist || '').trim();
  let t = (title || '').trim();
  if (a && t) {
    const prefix = new RegExp(`^${escapeRegExp(a)}\\s+[—–-]\\s+`, 'i');
    const stripped = t.replace(prefix, '').trim();
    if (stripped) {
      t = stripped;
    }
  }
  if (!a && t) {
    const parts = t.split(/\s+[—–-]\s+/);
    if (parts.length >= 2 && parts[0].trim() && parts.slice(1).join(' ').trim()) {
      a = parts[0].trim();
      t = parts.slice(1).join(' - ').trim();
    }
  }
  return { artist: a, title: t };
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function pickRadioDeezerTrack(tracks: DeezerTrack[], artist: string, title: string): DeezerTrack | null {
  const wantArtist = fold(artist);
  const wantTitle = fold(title);
  if (!wantTitle) {
    return null;
  }
  let best: DeezerTrack | null = null;
  let bestScore = 0;
  for (const track of tracks || []) {
    if (!track?.id || !(track.title || '').trim()) {
      continue;
    }
    const hitTitle = fold(track.title);
    const hitArtist = fold(track.artistName || '');
    const titleOk = looseMatch(wantTitle, hitTitle);
    const artistOk = wantArtist ? looseMatch(wantArtist, hitArtist) : true;
    if (!titleOk || !artistOk) {
      continue;
    }
    const score = (wantTitle === hitTitle ? 60 : 40) + (wantArtist ? (wantArtist === hitArtist ? 40 : 25) : 0);
    if (score > bestScore) {
      best = track;
      bestScore = score;
    }
  }
  return best;
}

function looseMatch(query: string, hit: string): boolean {
  if (!query || !hit) {
    return false;
  }
  if (query === hit) {
    return true;
  }
  const shorter = query.length <= hit.length ? query : hit;
  const longer = query.length <= hit.length ? hit : query;
  return shorter.length >= 3 && longer.includes(shorter);
}

function fold(value: string): string {
  return (value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')
    .replace(/\b(feat|ft|featuring|radio edit|official audio|official video|lyrics|lyric video|hd|hq|remaster(?:ed)?|explicit)\b/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
