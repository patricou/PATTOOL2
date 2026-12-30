import { CommonModule } from '@angular/common';
import { Component, HostListener, Input } from '@angular/core';
import { TranslateModule } from '@ngx-translate/core';
import { MediaSkinId } from '../services/media-skin';
import { MondeSkinController } from './monde-skin.controller';

@Component({
    selector: 'app-monde-skin-picker',
    standalone: true,
    imports: [CommonModule, TranslateModule],
    templateUrl: './monde-skin-picker.component.html',
    styleUrls: ['./monde-skin-picker.component.css'],
    host: { class: 'radio-skin-picker monde-skin-picker' }
})
export class MondeSkinPickerComponent {
    @Input({ required: true }) skin!: MondeSkinController;

    trackSkin(_index: number, skin: MediaSkinId): string {
        return skin;
    }

    @HostListener('document:keydown.escape')
    onEscape(): void {
        this.skin.closeMenu();
    }

    @HostListener('document:click', ['$event'])
    onDocumentClick(event: MouseEvent): void {
        this.skin.closeMenuIfOutside(event);
    }
}
