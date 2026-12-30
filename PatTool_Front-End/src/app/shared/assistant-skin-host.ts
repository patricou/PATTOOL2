import { MediaSkinId } from '../services/media-skin';
import { findSkinnedPageHost, paintModalFromHost } from './host-skin';
import { ORGANISATION_SKIN_HOST } from './organisation-skin-host';

export const ASSISTANT_SKIN_HOST = ORGANISATION_SKIN_HOST;

const ASSISTANT_SKIN_VARS = [
    '--menu-bg', '--menu-fg', '--menu-muted', '--menu-border', '--menu-border-width',
    '--menu-accent', '--menu-accent-fg', '--menu-toolbar', '--menu-input-bg',
    '--menu-input-fg', '--menu-input-border', '--menu-hover', '--menu-active',
    '--menu-radius', '--menu-shadow', '--menu-meta-bg',
    '--pat-title-bg', '--pat-title-accent', '--pat-title-shadow'
];

function findAssistantSkinSource(assistantHost: HTMLElement): HTMLElement | null {
    const page = findSkinnedPageHost();
    if (page && page !== assistantHost) {
        return page;
    }
    const nodes = document.querySelectorAll<HTMLElement>('[class*="radio-skin--"], [class*="tv-skin--"]');
    for (const node of Array.from(nodes)) {
        if (node === assistantHost || assistantHost.contains(node)) {
            continue;
        }
        if (getComputedStyle(node).getPropertyValue('--menu-bg').trim()) {
            return node;
        }
    }
    return null;
}

/** Copy the active page skin variables onto the global assistant host. */
export function syncAssistantSkinVars(assistantHost: HTMLElement, skin: MediaSkinId): boolean {
    if (skin === 'classic') {
        for (const name of ASSISTANT_SKIN_VARS) {
            assistantHost.style.removeProperty(name);
        }
        assistantHost.style.removeProperty('color-scheme');
        return true;
    }
    const source = findAssistantSkinSource(assistantHost);
    if (!source || source.classList.contains('radio-skin--classic') || source.classList.contains('tv-skin--classic')) {
        return false;
    }
    const style = getComputedStyle(source);
    for (const name of ASSISTANT_SKIN_VARS) {
        const value = style.getPropertyValue(name).trim();
        if (value) {
            assistantHost.style.setProperty(name, value);
        }
    }
    const scheme = style.colorScheme || style.getPropertyValue('color-scheme').trim();
    if (scheme) {
        assistantHost.style.setProperty('color-scheme', scheme);
    }
    return !!assistantHost.style.getPropertyValue('--menu-bg').trim();
}

/** Copy the assistant skin onto a body-attached ng-bootstrap modal. */
export function paintAssistantModal(windowSelector: string): void {
    const source = document.querySelector('app-assistant-drawer') as HTMLElement | null;
    if (!source || source.classList.contains('radio-skin--classic')) {
        return;
    }
    if (!getComputedStyle(source).getPropertyValue('--menu-bg').trim()) {
        return;
    }
    const paint = (attempt = 0): void => {
        const modal = document.querySelector(`${windowSelector} .modal-content`) as HTMLElement | null;
        if (!modal) {
            if (attempt < 8) {
                setTimeout(() => paint(attempt + 1), 60);
            }
            return;
        }
        paintModalFromHost(modal, source, 'assistant-modal-skin');
        const titleBg = getComputedStyle(source).getPropertyValue('--pat-title-bg').trim();
        if (titleBg) {
            modal.style.setProperty('--pat-title-bg', titleBg);
        }
    };
    paint();
}
