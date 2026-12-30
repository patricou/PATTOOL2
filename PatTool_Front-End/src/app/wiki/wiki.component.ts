import { Component, HostListener, OnDestroy, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { of, Subject, Subscription } from 'rxjs';
import { catchError, debounceTime, distinctUntilChanged } from 'rxjs/operators';

import {
  ApiService,
  WikipediaSearchPage,
  WikipediaSummary
} from '../services/api.service';
import { isMediaSkin, MEDIA_SKIN_IDS, MediaSkinId, readMediaSkin, writeMediaSkin, mediaSkinAfterAccountLoad } from '../services/media-skin';

const WIKI_ILLUSION_SKINS: readonly MediaSkinId[] = [
  'kanizsa', 'cafewall', 'penrose', 'scintille', 'barber',
  'ebbinghaus', 'zollner', 'necker', 'ouchi', 'ehrenstein'
];

const WIKI_SCENE_SKINS: readonly MediaSkinId[] = [
  'atelier', 'glacier', 'encre', 'chaux', 'abysse'
];

interface WikiLangOption {
  code: string;
  label: string;
}

@Component({
  selector: 'app-wiki',
  standalone: true,
  imports: [CommonModule, FormsModule, TranslateModule],
  templateUrl: './wiki.component.html',
  styleUrls: ['./wiki.component.css'],
  host: {
    class: 'pat-skin-host',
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
export class WikiComponent implements OnInit, OnDestroy {
  radioSkin: MediaSkinId = readMediaSkin() ?? 'classic';
  skinMenuOpen = false;
  readonly illusionSkins = WIKI_ILLUSION_SKINS;
  readonly sceneSkins = WIKI_SCENE_SKINS;
  readonly standardSkins = ['standard', 'standard2'] as const;
  private skinChosen = false;
  private skinLoadSub?: Subscription;

  readonly langs: WikiLangOption[] = [
    { code: 'fr', label: 'Français' },
    { code: 'en', label: 'English' },
    { code: 'de', label: 'Deutsch' },
    { code: 'es', label: 'Español' },
    { code: 'it', label: 'Italiano' },
    { code: 'ru', label: 'Русский' },
    { code: 'ja', label: '日本語' },
    { code: 'zh', label: '中文' },
    { code: 'ar', label: 'العربية' },
    { code: 'he', label: 'עברית' },
    { code: 'el', label: 'Ελληνικά' },
    { code: 'hi', label: 'हिन्दी' }
  ];

  query = '';
  lang = 'fr';
  results: WikipediaSearchPage[] = [];
  selectedKey: string | null = null;
  article: WikipediaSummary | null = null;

  searching = false;
  loadingArticle = false;
  searched = false;
  errorMessage = '';

  private readonly query$ = new Subject<string>();
  private searchSub?: Subscription;
  private articleSub?: Subscription;
  private readonly subs: Subscription[] = [];

  constructor(
    private api: ApiService,
    private translate: TranslateService,
    private route: ActivatedRoute,
    private router: Router
  ) {}

  ngOnInit(): void {
    this.restoreSkin();
    window.addEventListener('patradiolook', this.onSharedSkin);
    const params = this.route.snapshot.queryParamMap;
    this.lang = this.normalizeLang(params.get('lang') || this.translate.currentLang || 'fr');
    this.query = (params.get('q') || '').trim();
    const title = params.get('title');

    this.subs.push(
      this.query$.pipe(debounceTime(400), distinctUntilChanged()).subscribe((value) => {
        if (value.trim().length >= 2) {
          this.runSearch();
        }
      })
    );

    if (this.query) {
      this.runSearch(title);
    }
  }

  ngOnDestroy(): void {
    window.removeEventListener('patradiolook', this.onSharedSkin);
    this.skinLoadSub?.unsubscribe();
    this.searchSub?.unsubscribe();
    this.articleSub?.unsubscribe();
    this.subs.forEach((s) => s.unsubscribe());
  }

  @HostListener('document:keydown.escape')
  onSkinEscape(): void {
    if (this.skinMenuOpen) {
      this.skinMenuOpen = false;
    }
  }

  @HostListener('document:click', ['$event'])
  onSkinDocumentClick(event: MouseEvent): void {
    const target = event.target as HTMLElement | null;
    if (this.skinMenuOpen && !target?.closest('.radio-skin-picker')) {
      this.skinMenuOpen = false;
    }
  }

  get sortedSkins(): MediaSkinId[] {
    const pinned = new Set<string>([...WIKI_ILLUSION_SKINS, ...WIKI_SCENE_SKINS, 'standard', 'standard2']);
    const lang = this.translate.currentLang || this.translate.getDefaultLang() || 'fr';
    return MEDIA_SKIN_IDS.filter((skin) => !pinned.has(skin)).sort((a, b) =>
      this.translate.instant(this.skinNameKey(a)).localeCompare(
        this.translate.instant(this.skinNameKey(b)),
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
  }

  setSkin(skin: MediaSkinId): void {
    this.radioSkin = skin;
    this.skinMenuOpen = false;
    this.skinChosen = true;
    writeMediaSkin(skin);
    this.skinLoadSub?.unsubscribe();
    this.skinLoadSub = this.api.saveRadioSkin(skin).pipe(catchError(() => of(null))).subscribe();
  }

  private readonly onSharedSkin = (): void => {
    const next = readMediaSkin();
    if (!next || next === this.radioSkin) {
      return;
    }
    this.radioSkin = next;
    this.skinChosen = true;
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
    });
  }
  onQueryChanged(): void {
    this.query$.next(this.query);
  }

  onLangChanged(): void {
    if (this.query.trim()) {
      this.runSearch();
    }
  }

  submitSearch(): void {
    if (!this.query.trim()) {
      return;
    }
    this.runSearch();
  }

  clearSearch(): void {
    this.searchSub?.unsubscribe();
    this.articleSub?.unsubscribe();
    this.query = '';
    this.results = [];
    this.selectedKey = null;
    this.article = null;
    this.searched = false;
    this.errorMessage = '';
    this.searching = false;
    this.loadingArticle = false;
    this.syncUrl();
  }

  selectResult(page: WikipediaSearchPage): void {
    const title = page.title || page.key;
    if (!title) {
      return;
    }
    this.selectedKey = page.key || page.title || title;
    this.loadArticle(title);
    this.syncUrl();
  }

  articleTitle(): string {
    if (!this.article) {
      return '';
    }
    return this.stripMarkup(this.article.displaytitle || this.article.title || '');
  }

  articleImage(): string | null {
    return this.article?.originalimage?.source || this.article?.thumbnail?.source || null;
  }

  articleUrl(): string | null {
    return this.article?.content_urls?.desktop?.page || this.article?.content_urls?.mobile?.page || null;
  }

  isDisambiguation(): boolean {
    return this.article?.type === 'disambiguation';
  }

  isRtl(): boolean {
    return this.lang === 'ar' || this.lang === 'he';
  }

  resultThumb(page: WikipediaSearchPage): string | null {
    return page.thumbnailUrl || null;
  }

  private runSearch(preferTitle?: string | null): void {
    const q = this.query.trim();
    if (!q) {
      return;
    }
    this.searchSub?.unsubscribe();
    this.articleSub?.unsubscribe();
    this.searching = true;
    this.searched = true;
    this.errorMessage = '';
    this.results = [];
    this.selectedKey = preferTitle || null;
    this.article = null;
    this.syncUrl(preferTitle);

    this.searchSub = this.api.searchWikipedia(q, this.lang, 12).subscribe({
      next: (res) => {
        this.results = res?.pages || [];
        this.searching = false;
        if (this.results.length) {
          const preferred = preferTitle
            ? this.results.find((p) => this.sameTitle(p, preferTitle))
            : null;
          this.selectResult(preferred || this.results[0]);
          return;
        }
        this.loadArticle(q);
      },
      error: () => {
        this.searching = false;
        this.results = [];
        this.errorMessage = 'WIKI.ERROR';
      }
    });
  }

  private loadArticle(title: string): void {
    this.articleSub?.unsubscribe();
    this.loadingArticle = true;
    this.article = null;
    this.articleSub = this.api.getWikipediaSummary(title, this.lang).subscribe({
      next: (summary) => {
        this.loadingArticle = false;
        if (summary && (summary.extract || summary.description || summary.title)) {
          this.article = summary;
          if (!this.selectedKey) {
            this.selectedKey = summary.title || title;
          }
        } else if (!this.results.length) {
          this.errorMessage = 'WIKI.NO_RESULTS';
        }
      },
      error: () => {
        this.loadingArticle = false;
        if (!this.results.length) {
          this.errorMessage = 'WIKI.ERROR';
        }
      }
    });
  }

  private syncUrl(title?: string | null): void {
    const selected = title || this.selectedKey;
    this.router.navigate([], {
      relativeTo: this.route,
      queryParams: {
        q: this.query.trim() || null,
        lang: this.lang || null,
        title: selected || null
      },
      replaceUrl: true
    });
  }

  private sameTitle(page: WikipediaSearchPage, title: string): boolean {
    const wanted = this.normalizeTitle(title);
    return this.normalizeTitle(page.title || '') === wanted
      || this.normalizeTitle(page.key || '') === wanted;
  }

  private normalizeTitle(value: string): string {
    return value.trim().replace(/ /g, '_').toLowerCase();
  }

  private normalizeLang(lang: string): string {
    const raw = (lang || 'fr').trim().toLowerCase();
    const mapped = raw.startsWith('jp') ? 'ja'
      : raw.startsWith('cn') ? 'zh'
      : raw.startsWith('in') ? 'hi'
      : raw.slice(0, 2);
    return this.langs.some((l) => l.code === mapped) ? mapped : 'en';
  }

  private stripMarkup(value: string): string {
    return value.replace(/<[^>]+>/g, '').trim();
  }
}

