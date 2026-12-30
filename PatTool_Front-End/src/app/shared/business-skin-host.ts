import { paintOpenViewerFromPage } from './host-skin';
import {
    ORGANISATION_ILLUSION_SKINS,
    ORGANISATION_SCENE_SKINS,
    ORGANISATION_SKIN_HOST
} from './organisation-skin-host';

export const BUSINESS_ILLUSION_SKINS = ORGANISATION_ILLUSION_SKINS;
export const BUSINESS_SCENE_SKINS = ORGANISATION_SCENE_SKINS;
export const BUSINESS_SKIN_HOST = ORGANISATION_SKIN_HOST;

/** Copy the page skin onto a body-attached ng-bootstrap modal. */
export function paintBusinessModal(windowSelector: string): void {
    paintOpenViewerFromPage(`${windowSelector} .modal-content`, 'business-modal-skin');
}
