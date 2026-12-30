import { Component, EventEmitter, OnDestroy, Output } from '@angular/core';
import { CommonModule } from '@angular/common';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { Observable, of, Subject, Subscription, timer } from 'rxjs';
import { catchError, finalize, map, retry, shareReplay, switchMap, takeUntil, tap, timeout } from 'rxjs/operators';

import {
  ApiService,
  AudioDbDossier,
  DeezerAlbumPage,
  DeezerTrack,
  MusicBrainzDossier,
  WikipediaSummary
} from '../services/api.service';
import { pickRadioDeezerTrack, splitAir } from '../radio-watcher/radio-deezer-favorite.service';

export interface DeezerAlbumInfoRequest {
  albumId?: number;
  artistId?: number;
  artistName?: string;
  albumTitle?: string;
  trackTitle?: string;
  coverUrl?: string;
  page?: DeezerAlbumPage | null;
}

export interface DeezerAlbumInfoArtistPick {
  id: number;
  name: string;
}

export interface DeezerAlbumInfoAlbumPick {
  id: number;
  title: string;
  artistName: string;
  artistId: number;
}

/**
 * Album and artist sheet used by Deezer and by the radio.
 * Deezer opens it with an album id. Radio opens it with the artist and title on air.
 */
@Component({
  selector: 'app-deezer-album-info-modal',
  standalone: true,
  imports: [CommonModule, TranslateModule],
  templateUrl: './deezer-album-info-modal.component.html',
  styleUrls: ['./deezer-album-info-modal.component.css']
})
export class DeezerAlbumInfoModalComponent implements OnDestroy {
  @Output() closed = new EventEmitter<void>();
  @Output() loaded = new EventEmitter<DeezerAlbumPage | null>();
  @Output() artistChosen = new EventEmitter<DeezerAlbumInfoArtistPick>();
  @Output() albumChosen = new EventEmitter<DeezerAlbumInfoAlbumPick>();

  open = false;
  loading = false;
  error = '';
  info: DeezerAlbumPage | null = null;
  request: DeezerAlbumInfoRequest = {};
  audioDbLoading = false;
  audioDbError = '';
  audioDb: AudioDbDossier | null = null;
  musicBrainzLoading = false;
  musicBrainzError = '';
  musicBrainz: MusicBrainzDossier | null = null;
  albumWikiLoading = false;
  albumWiki: WikipediaSummary | null = null;
  albumWikiAbout: 'album' | 'artist' | '' = '';

  private seq = 0;
  private albumForId = 0;
  private audioForKey = '';
  private musicForKey = '';
  private wikiForKey = '';
  private albumSub?: Subscription;
  private audioSub?: Subscription;
  private musicSub?: Subscription;
  private wikiSub?: Subscription;
  private lookupSub?: Subscription;
  private readonly destroy$ = new Subject<void>();
  private readonly albumCache = new Map<number, DeezerAlbumPage>();
  private readonly albumRequests = new Map<number, Observable<DeezerAlbumPage>>();
  private readonly audioCache = new Map<string, AudioDbDossier>();
  private readonly audioRequests = new Map<string, Observable<AudioDbDossier>>();
  private readonly musicCache = new Map<string, MusicBrainzDossier>();
  private readonly musicRequests = new Map<string, Observable<MusicBrainzDossier>>();
  private readonly wikiCache = new Map<string, { summary: WikipediaSummary; about: 'album' | 'artist' }>();

  constructor(
    private api: ApiService,
    private translate: TranslateService
  ) {}

  ngOnDestroy(): void {
    this.seq += 1;
    this.lookupSub?.unsubscribe();
    this.albumSub?.unsubscribe();
    this.audioSub?.unsubscribe();
    this.musicSub?.unsubscribe();
    this.wikiSub?.unsubscribe();
    this.destroy$.next();
    this.destroy$.complete();
  }

  present(request: DeezerAlbumInfoRequest): void {
    const seq = ++this.seq;
    this.open = true;
    this.error = '';
    this.audioForKey = '';
    this.musicForKey = '';
    this.wikiForKey = '';
    this.audioDb = null;
    this.audioDbError = '';
    this.audioDbLoading = false;
    this.musicBrainz = null;
    this.musicBrainzError = '';
    this.musicBrainzLoading = false;
    this.albumWiki = null;
    this.albumWikiAbout = '';
    this.albumWikiLoading = false;
    this.lookupSub?.unsubscribe();
    this.albumSub?.unsubscribe();
    this.audioSub?.unsubscribe();
    this.musicSub?.unsubscribe();
    this.wikiSub?.unsubscribe();
    this.request = {
      albumId: request.albumId || 0,
      artistId: request.artistId || 0,
      artistName: (request.artistName || '').trim(),
      albumTitle: (request.albumTitle || '').trim(),
      trackTitle: (request.trackTitle || '').trim(),
      coverUrl: request.coverUrl || ''
    };
    const cached = request.page?.album?.id ? request.page : this.albumCache.get(this.request.albumId || 0);
    if (cached?.album?.id) {
      this.info = cached;
      this.loading = false;
      this.loaded.emit(cached);
      this.loadAudioDb(seq);
      this.loadMusicBrainz(seq);
      this.loadWiki(seq);
      return;
    }
    this.info = null;
    this.loaded.emit(null);
    const albumId = this.request.albumId || 0;
    if (albumId) {
      this.loadAlbum(albumId, this.request.artistId || 0, seq);
      this.loadAudioDb(seq);
      this.loadMusicBrainz(seq);
      this.loadWiki(seq);
      return;
    }
    this.resolveTrack(seq);
  }

  close(): void {
    if (!this.open) {
      return;
    }
    this.open = false;
    this.seq += 1;
    this.lookupSub?.unsubscribe();
    this.albumSub?.unsubscribe();
    this.audioSub?.unsubscribe();
    this.musicSub?.unsubscribe();
    this.wikiSub?.unsubscribe();
    this.closed.emit();
  }

  chooseArtist(): void {
    const id = this.info?.album?.artistId || this.request.artistId || 0;
    const name = (this.info?.album?.artistName || this.request.artistName || '').trim();
    if (!id) {
      return;
    }
    this.artistChosen.emit({ id, name });
  }

  chooseAlbum(): void {
    const album = this.info?.album;
    if (!album?.id) {
      return;
    }
    this.albumChosen.emit({
      id: album.id,
      title: album.title || '',
      artistName: album.artistName || this.request.artistName || '',
      artistId: album.artistId || 0
    });
  }

  wikiSearchUrl(kind: 'artist' | 'album'): string | null {
    const artist = (this.info?.album?.artistName || this.request.artistName || '').trim();
    const album = (this.info?.album?.title || this.request.albumTitle || '').trim();
    const parts = kind === 'artist' ? [artist] : [album, artist];
    const query = parts.filter((part, index) => part && parts.indexOf(part) === index).join(' ');
    if (!query) {
      return null;
    }
    return `https://${this.wikipediaLang()}.wikipedia.org/wiki/Special:Search?search=${encodeURIComponent(query)}&go=Go`;
  }

  albumTypeLabel(type: string | null | undefined): string {
    const value = (type || '').trim().toLowerCase();
    if (value === 'album') {
      return this.translate.instant('DEEZER.ALBUM_TYPE_ALBUM');
    }
    if (value === 'single') {
      return this.translate.instant('DEEZER.ALBUM_TYPE_SINGLE');
    }
    if (value === 'ep') {
      return this.translate.instant('DEEZER.ALBUM_TYPE_EP');
    }
    return (type || '').trim();
  }

  genreText(): string {
    return (this.info?.genres || []).map((name) => (name || '').trim()).filter(Boolean).join(', ');
  }

  durationSec(): number {
    const listed = this.info?.durationSec || 0;
    if (listed > 0) {
      return listed;
    }
    return (this.info?.tracks || []).reduce((sum, track) => sum + (track.durationSec || 0), 0);
  }

  trackCount(): number {
    const listed = this.info?.album?.trackCount || 0;
    if (listed > 0) {
      return listed;
    }
    return this.info?.tracks?.length || 0;
  }

  formatDuration(value: number | null | undefined): string {
    const sec = Math.max(0, Math.floor(Number(value) || 0));
    if (!sec) {
      return '';
    }
    const hours = Math.floor(sec / 3600);
    const mins = Math.floor((sec % 3600) / 60);
    const rest = sec % 60;
    if (hours > 0) {
      return hours + ':' + String(mins).padStart(2, '0') + ':' + String(rest).padStart(2, '0');
    }
    return mins + ':' + String(rest).padStart(2, '0');
  }

  formatFans(count: number | null | undefined): string {
    const n = Number(count) || 0;
    if (n >= 1_000_000) {
      return (n / 1_000_000).toFixed(1).replace('.0', '') + ' M';
    }
    if (n >= 1_000) {
      return Math.round(n / 1000) + ' k';
    }
    return n > 0 ? String(n) : '';
  }

  private resolveTrack(seq: number): void {
    const artist = (this.request.artistName || '').trim();
    const title = (this.request.trackTitle || '').trim();
    const air = splitAir(artist, title);
    const plain = [air.artist || artist, air.title || title].filter(Boolean).join(' ').slice(0, 180);
    this.loading = !!plain;
    this.loadAudioDb(seq);
    this.loadMusicBrainz(seq);
    this.loadWiki(seq);
    if (!plain) {
      return;
    }
    const advanced = air.artist && air.title
      ? `artist:"${air.artist.replace(/"/g, '')}" track:"${air.title.replace(/"/g, '')}"`.slice(0, 220)
      : '';
    this.lookupSub?.unsubscribe();
    this.lookupSub = this.searchTracks(advanced || plain).pipe(
      switchMap((tracks) => {
        const hit = pickRadioDeezerTrack(tracks, air.artist || artist, air.title || title);
        if (hit || !advanced) {
          return of(hit);
        }
        return this.searchTracks(plain).pipe(
          map((more) => pickRadioDeezerTrack(more, air.artist || artist, air.title || title))
        );
      })
    ).subscribe((hit) => {
      if (seq !== this.seq) {
        return;
      }
      if (hit) {
        this.request = {
          ...this.request,
          artistId: hit.artistId || this.request.artistId || 0,
          artistName: (hit.artistName || this.request.artistName || '').trim(),
          albumTitle: (hit.albumTitle || this.request.albumTitle || '').trim(),
          coverUrl: hit.coverUrl || this.request.coverUrl || ''
        };
      }
      const albumId = hit?.albumId || 0;
      if (!albumId) {
        this.loading = false;
        this.loadAudioDb(seq);
        this.loadMusicBrainz(seq);
        this.loadWiki(seq);
        return;
      }
      this.request = { ...this.request, albumId };
      this.loadAlbum(albumId, hit?.artistId || 0, seq);
      this.loadAudioDb(seq);
      this.loadMusicBrainz(seq);
      this.loadWiki(seq);
    });
  }

  private searchTracks(query: string): Observable<DeezerTrack[]> {
    const q = query.trim();
    if (!q) {
      return of([]);
    }
    return this.api.getDeezerSearch(q, 'track').pipe(
      map((res) => res?.tracks || []),
      catchError(() => of([]))
    );
  }

  private loadAlbum(albumId: number, artistId: number, seq: number): void {
    this.albumForId = albumId;
    this.error = '';
    const cached = this.albumCache.get(albumId);
    if (cached) {
      this.info = cached;
      this.loading = false;
      this.loaded.emit(cached);
      return;
    }
    this.info = null;
    this.loading = true;
    this.albumSub?.unsubscribe();
    this.albumSub = this.albumPage(albumId, artistId).subscribe({
      next: (page) => {
        if (seq !== this.seq || this.albumForId !== albumId) {
          return;
        }
        if (!page?.album?.id) {
          this.info = null;
          this.loading = false;
          this.error = 'DEEZER.ALBUM_INFO_EMPTY';
          this.loaded.emit(null);
          return;
        }
        this.info = page;
        this.loading = false;
        this.loaded.emit(page);
        this.loadAudioDb(seq);
        this.loadMusicBrainz(seq);
        this.loadWiki(seq);
      },
      error: (err: { status?: number }) => {
        if (seq !== this.seq || this.albumForId !== albumId) {
          return;
        }
        this.info = null;
        this.loading = false;
        this.error = err?.status === 404 ? 'DEEZER.ALBUM_INFO_EMPTY' : 'DEEZER.ERR_LOAD';
        this.loaded.emit(null);
      }
    });
  }

  private loadAudioDb(seq: number): void {
    const artist = (this.info?.album?.artistName || this.request.artistName || '').trim();
    const album = (this.info?.album?.title || this.request.albumTitle || '').trim();
    if (!artist) {
      this.audioDb = null;
      this.audioDbLoading = false;
      this.audioDbError = '';
      return;
    }
    this.audioDbError = '';
    const key = `${this.wikipediaLang()}|${artist}|${album}`;
    if (this.audioForKey === key && this.audioDbLoading) {
      return;
    }
    this.audioForKey = key;
    const cached = this.audioCache.get(key);
    if (cached) {
      this.audioDb = cached;
      this.audioDbLoading = false;
      return;
    }
    this.audioDb = null;
    this.audioDbLoading = true;
    this.audioSub?.unsubscribe();
    this.audioSub = this.audioDossier(artist, album).subscribe({
      next: (dossier) => {
        if (seq !== this.seq || this.audioForKey !== key) {
          return;
        }
        this.audioDb = dossier || { artist: null, album: null };
        this.audioDbLoading = false;
      },
      error: () => {
        if (seq !== this.seq || this.audioForKey !== key) {
          return;
        }
        this.audioDb = null;
        this.audioDbLoading = false;
        this.audioDbError = 'DEEZER.AUDIODB_ERROR';
      }
    });
  }

  private loadMusicBrainz(seq: number): void {
    const artist = (this.info?.album?.artistName || this.request.artistName || '').trim();
    const album = (this.info?.album?.title || this.request.albumTitle || '').trim();
    if (!artist) {
      this.musicBrainz = null;
      this.musicBrainzLoading = false;
      this.musicBrainzError = '';
      return;
    }
    this.musicBrainzError = '';
    const key = `${artist}|${album}`;
    if (this.musicForKey === key && this.musicBrainzLoading) {
      return;
    }
    this.musicForKey = key;
    const cached = this.musicCache.get(key);
    if (cached) {
      this.musicBrainz = cached;
      this.musicBrainzLoading = false;
      return;
    }
    this.musicBrainz = null;
    this.musicBrainzLoading = true;
    this.musicSub?.unsubscribe();
    this.musicSub = this.musicDossier(artist, album).subscribe({
      next: (dossier) => {
        if (seq !== this.seq || this.musicForKey !== key) {
          return;
        }
        this.musicBrainz = dossier || { artist: null, release: null };
        this.musicBrainzLoading = false;
      },
      error: () => {
        if (seq !== this.seq || this.musicForKey !== key) {
          return;
        }
        this.musicBrainz = null;
        this.musicBrainzLoading = false;
        this.musicBrainzError = 'DEEZER.MUSICBRAINZ_ERROR';
      }
    });
  }

  private loadWiki(seq: number): void {
    const artist = (this.info?.album?.artistName || this.request.artistName || '').trim();
    const album = (this.info?.album?.title || this.request.albumTitle || '').trim();
    if (!artist && !album) {
      this.albumWiki = null;
      this.albumWikiAbout = '';
      this.albumWikiLoading = false;
      return;
    }
    const key = `${this.wikipediaLang()}|${artist}|${album}`;
    if (this.wikiForKey === key && this.albumWikiLoading) {
      return;
    }
    this.wikiForKey = key;
    const cached = this.wikiCache.get(key);
    if (cached) {
      this.albumWiki = cached.summary;
      this.albumWikiAbout = cached.about;
      this.albumWikiLoading = false;
      return;
    }
    this.albumWiki = null;
    this.albumWikiAbout = '';
    this.albumWikiLoading = true;
    const lang = this.wikipediaLang();
    this.wikiSub?.unsubscribe();
    const albumQuery = [album, artist].filter(Boolean).join(' ');
    this.wikiSub = this.api.searchWikipedia(albumQuery, lang, 5).pipe(
      switchMap((found) => {
        const albumHit = this.pickAlbumWikiPage(found?.pages, album, artist);
        if (albumHit?.title) {
          return this.api.getWikipediaSummary(albumHit.title, lang).pipe(
            map((summary) => this.usableWiki(summary) ? { summary, about: 'album' as const } : null),
            catchError(() => of(null))
          );
        }
        if (!artist) {
          return of(null);
        }
        return this.api.searchWikipedia(artist, lang, 4).pipe(
          switchMap((artistFound) => {
            const artistHit = this.pickArtistWikiPage(artistFound?.pages, artist);
            if (!artistHit?.title) {
              return of(null);
            }
            return this.api.getWikipediaSummary(artistHit.title, lang).pipe(
              map((summary) => this.usableWiki(summary) ? { summary, about: 'artist' as const } : null),
              catchError(() => of(null))
            );
          }),
          catchError(() => of(null))
        );
      }),
      catchError(() => of(null))
    ).subscribe((hit) => {
      if (seq !== this.seq || this.wikiForKey !== key) {
        return;
      }
      this.albumWikiLoading = false;
      if (!hit?.summary?.extract) {
        this.albumWiki = null;
        this.albumWikiAbout = '';
        return;
      }
      this.albumWiki = hit.summary;
      this.albumWikiAbout = hit.about;
      this.wikiCache.set(key, { summary: hit.summary, about: hit.about });
    });
  }

  private usableWiki(summary: WikipediaSummary | null | undefined): boolean {
    const extract = (summary?.extract || '').trim();
    return !!extract && summary?.type !== 'disambiguation' && !/peut désigner|disambiguation/i.test(extract);
  }

  private pickAlbumWikiPage(
    pages: { title?: string; description?: string; excerpt?: string }[] | undefined,
    album: string,
    artist: string
  ): { title?: string } | null {
    const albumWords = this.wikiWords(album);
    if (!albumWords.length) {
      return null;
    }
    for (const page of pages || []) {
      const title = (page?.title || '').trim();
      if (!title) {
        continue;
      }
      const blob = this.fold(`${title} ${page.description || ''} ${page.excerpt || ''}`);
      if (/desambigu|disambigu|peut designer/.test(blob)) {
        continue;
      }
      const titleFold = this.fold(title);
      const titleHits = albumWords.filter((word) => titleFold.includes(word)).length;
      const blobHits = albumWords.filter((word) => blob.includes(word)).length;
      const aboutAlbum = /album|single|ep\b|extended play/.test(blob);
      const needed = Math.min(2, albumWords.length);
      if (titleHits >= needed || (titleHits >= 1 && aboutAlbum && blobHits >= needed)) {
        return page;
      }
    }
    return null;
  }

  private pickArtistWikiPage(
    pages: { title?: string; description?: string; excerpt?: string }[] | undefined,
    artist: string
  ): { title?: string } | null {
    const words = this.wikiWords(artist);
    for (const page of pages || []) {
      const title = (page?.title || '').trim();
      if (!title) {
        continue;
      }
      const blob = this.fold(`${title} ${page.description || ''}`);
      if (/desambigu|disambigu|peut designer/.test(blob)) {
        continue;
      }
      if (words.length && words.every((word) => blob.includes(word))) {
        return page;
      }
    }
    return null;
  }

  private wikiWords(value: string): string[] {
    return this.fold(value)
      .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')
      .split(/[^a-z0-9]+/)
      .filter((word) => word.length >= 4 && !['feat', 'with', 'from', 'the'].includes(word));
  }

  private fold(value: string | null | undefined): string {
    return (value || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase();
  }

  private wikipediaLang(): string {
    const raw = (this.translate.currentLang || 'fr').trim().toLowerCase();
    const mapped = raw.startsWith('jp') ? 'ja'
      : raw.startsWith('cn') ? 'zh'
        : raw.startsWith('in') ? 'hi'
          : raw.slice(0, 2);
    const known = ['fr', 'en', 'de', 'es', 'it', 'ru', 'ja', 'zh', 'ar', 'he', 'el', 'hi'];
    return known.includes(mapped) ? mapped : 'en';
  }

  private albumPage(albumId: number, artistId = 0): Observable<DeezerAlbumPage> {
    const cached = this.albumCache.get(albumId);
    if (cached) {
      return of(cached);
    }
    const pending = this.albumRequests.get(albumId);
    if (pending) {
      return pending;
    }
    const request = this.api.getDeezerAlbum(albumId, artistId).pipe(
      tap((page) => {
        if (page?.album?.id) {
          this.albumCache.set(albumId, page);
        }
      }),
      finalize(() => this.albumRequests.delete(albumId)),
      shareReplay(1),
      takeUntil(this.destroy$)
    );
    this.albumRequests.set(albumId, request);
    return request;
  }

  private audioDossier(artist: string, album: string): Observable<AudioDbDossier> {
    const key = `${this.wikipediaLang()}|${artist}|${album}`;
    const cached = this.audioCache.get(key);
    if (cached) {
      return of(cached);
    }
    const pending = this.audioRequests.get(key);
    if (pending) {
      return pending;
    }
    const request = this.api.getAudioDbDossier(artist, album, this.wikipediaLang()).pipe(
      timeout(20000),
      tap((dossier) => this.audioCache.set(key, dossier || { artist: null, album: null })),
      finalize(() => this.audioRequests.delete(key)),
      shareReplay(1),
      takeUntil(this.destroy$)
    );
    this.audioRequests.set(key, request);
    return request;
  }

  private musicDossier(artist: string, album: string): Observable<MusicBrainzDossier> {
    const key = `${artist}|${album}`;
    const cached = this.musicCache.get(key);
    if (cached) {
      return of(cached);
    }
    const pending = this.musicRequests.get(key);
    if (pending) {
      return pending;
    }
    const request = this.api.getMusicBrainzDossier(artist, album).pipe(
      timeout(40000),
      retry({
        count: 1,
        delay: (err) => {
          if (err?.name === 'TimeoutError') {
            throw err;
          }
          return timer(1500);
        }
      }),
      tap((dossier) => {
        const complete = !!dossier?.artist && (!album || !!dossier?.release);
        if (complete) {
          this.musicCache.set(key, dossier);
        }
      }),
      finalize(() => this.musicRequests.delete(key)),
      shareReplay(1),
      takeUntil(this.destroy$)
    );
    this.musicRequests.set(key, request);
    return request;
  }
}
