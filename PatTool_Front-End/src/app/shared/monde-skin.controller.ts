import { ChangeDetectorRef, inject } from '@angular/core';
import { Subscription, of } from 'rxjs';
import { catchError } from 'rxjs/operators';

import { ApiService } from '../services/api.service';
import {
    MEDIA_SKIN_IDS,
    MediaSkinId,
    mediaSkinAfterAccountLoad,
    readMediaSkin,
    writeMediaSkin
} from '../services/media-skin';
import { TranslateService } from '@ngx-translate/core';
import { MONDE_ILLUSION_SKINS, MONDE_SCENE_SKINS } from './monde-skin-host';

/** Shared Style picker state for the Monde pages. */
export class MondeSkinController {
    radioSkin: MediaSkinId = readMediaSkin() ?? 'classic';
    skinMenuOpen = false;
    readonly illusionSkins = MONDE_ILLUSION_SKINS;
    readonly sceneSkins = MONDE_SCENE_SKINS;
    readonly standardSkins = ['standard', 'standard2'] as const;

    private skinChosen = false;
    private skinLoadSub?: Subscription;
    private listening = false;
    private readonly api = inject(ApiService);
    private readonly translate = inject(TranslateService);
    private readonly cdr = inject(ChangeDetectorRef);

    start(): void {
        if (this.listening) {
            return;
        }
        this.listening = true;
        this.restoreSkin();
        window.addEventListener('patradiolook', this.onSharedSkin);
    }

    stop(): void {
        if (!this.listening) {
            return;
        }
        this.listening = false;
        window.removeEventListener('patradiolook', this.onSharedSkin);
        this.skinLoadSub?.unsubscribe();
    }

    get sortedSkins(): MediaSkinId[] {
        const pinned = new Set<string>([...this.illusionSkins, ...this.sceneSkins, 'standard', 'standard2']);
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
        this.cdr.markForCheck();
    }

    setSkin(skin: MediaSkinId): void {
        this.radioSkin = skin;
        this.skinMenuOpen = false;
        this.skinChosen = true;
        writeMediaSkin(skin);
        this.skinLoadSub?.unsubscribe();
        // Keep the account write alive if the page is left immediately after the pick.
        this.api.saveRadioSkin(skin).pipe(catchError(() => of(null))).subscribe();
        this.cdr.markForCheck();
    }

    closeMenu(): void {
        if (!this.skinMenuOpen) {
            return;
        }
        this.skinMenuOpen = false;
        this.cdr.markForCheck();
    }

    closeMenuIfOutside(event: MouseEvent): void {
        const target = event.target;
        if (this.skinMenuOpen && !(target instanceof Element && target.closest('.radio-skin-picker'))) {
            this.closeMenu();
        }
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
