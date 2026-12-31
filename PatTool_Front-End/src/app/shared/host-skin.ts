/** CSS variables a skinned page publishes on its host (`radio-skin--*` / `tv-skin--*`). */
const MENU_VARS = [
	'--menu-bg', '--menu-fg', '--menu-muted', '--menu-border', '--menu-border-width',
	'--menu-accent', '--menu-accent-fg', '--menu-toolbar', '--menu-input-bg',
	'--menu-input-fg', '--menu-input-border', '--menu-hover', '--menu-active',
	'--menu-radius', '--menu-shadow'
];

const SKIN_CLASS = /(?:^|\s)(?:radio-skin|tv-skin)--[a-z0-9-]+/;

/** The routed page, when its host carries a cabinet skin. Later siblings (floating players) are ignored. */
export function findSkinnedPageHost(): HTMLElement | null {
	const page = document.querySelector('router-outlet')?.nextElementSibling as HTMLElement | null;
	if (!page || !SKIN_CLASS.test(page.className || '')) {
		return null;
	}
	if (!getComputedStyle(page).getPropertyValue('--menu-bg').trim()) {
		return null;
	}
	return page;
}

/**
 * Copy the page skin onto a modal that ng-bootstrap attaches to `body`
 * (it would otherwise lose the host variables).
 */
export function paintModalFromHost(modal: HTMLElement, source: HTMLElement, marker: string): void {
	const style = getComputedStyle(source);
	for (const name of MENU_VARS) {
		const value = style.getPropertyValue(name).trim();
		if (value) {
			modal.style.setProperty(name, value);
		}
	}
	const titleBg = style.getPropertyValue('--pat-title-bg').trim();
	if (titleBg) {
		modal.style.setProperty('--pat-title-bg', titleBg);
	}
	const toolbar = style.getPropertyValue('--menu-toolbar').trim();
	const bg = style.getPropertyValue('--menu-bg').trim();
	const fg = style.getPropertyValue('--menu-fg').trim();
	const border = style.getPropertyValue('--menu-border').trim();
	const inputBg = style.getPropertyValue('--menu-input-bg').trim();
	const hover = style.getPropertyValue('--menu-hover').trim();
	const header = opaqueHeaderPaint(toolbar, bg);
	modal.style.setProperty('--slideshow-header-solid', header.solid);
	modal.style.setProperty('--slideshow-header-image', header.image);
	modal.style.setProperty('--slideshow-header-bg', toolbar || header.solid);
	if (fg) {
		modal.style.setProperty('--slideshow-header-text', fg);
		modal.style.setProperty('--slideshow-button-text', fg);
		modal.style.setProperty('--slideshow-footer-button-text', fg);
		modal.style.setProperty('--videoshow-ink', fg);
	}
	if (bg) {
		modal.style.setProperty('--slideshow-footer-bg', bg);
		modal.style.setProperty('--tv-modal-body-bg', bg);
	}
	if (border) {
		modal.style.setProperty('--slideshow-border', border);
		modal.style.setProperty('--slideshow-footer-border', border);
		modal.style.setProperty('--slideshow-button-border', border);
		modal.style.setProperty('--slideshow-footer-button-border', border);
	}
	if (inputBg) {
		modal.style.setProperty('--slideshow-footer-button-bg', inputBg);
	}
	if (hover) {
		modal.style.setProperty('--slideshow-button-hover-bg', hover);
		modal.style.setProperty('--slideshow-footer-button-hover-bg', hover);
	}
	modal.classList.add(marker);
}

/** Paint a viewer that is already opening, retrying until ng-bootstrap has inserted it. */
export function paintOpenViewerFromPage(contentSelector: string, marker: string): void {
	const source = findSkinnedPageHost();
	if (!source) {
		return;
	}
	const paint = (attempt = 0): void => {
		const modal = document.querySelector(contentSelector) as HTMLElement | null;
		if (!modal) {
			if (attempt < 8) {
				setTimeout(() => paint(attempt + 1), 60);
			}
			return;
		}
		paintModalFromHost(modal, source, marker);
	};
	paint();
}

const PAGE_MODAL_SKIN = 'pat-page-modal-skin';
let pageModalSkinObserver: MutationObserver | null = null;

function isClassicSkinHost(host: HTMLElement): boolean {
	return host.classList.contains('radio-skin--classic') || host.classList.contains('tv-skin--classic');
}

function shouldSkipPageModalSkin(modalWindow: HTMLElement, content: HTMLElement): boolean {
	if (modalWindow.classList.contains('trace-viewer-leaflet-modal')
		|| modalWindow.classList.contains('videoshow-modal-wide')) {
		return true;
	}
	return !!content.querySelector('.slideshow-container, .videoshow-container, .trace-viewer-body');
}

function paintPageModalWindow(modalWindow: HTMLElement, attempt = 0): void {
	const source = findSkinnedPageHost();
	if (!source || isClassicSkinHost(source)) {
		return;
	}
	const content = modalWindow.querySelector('.modal-content') as HTMLElement | null;
	if (!content) {
		if (attempt < 10) {
			setTimeout(() => paintPageModalWindow(modalWindow, attempt + 1), 40);
		}
		return;
	}
	if (shouldSkipPageModalSkin(modalWindow, content)) {
		return;
	}
	paintModalFromHost(content, source, PAGE_MODAL_SKIN);
}

function collectModalWindows(node: Node): HTMLElement[] {
	if (!(node instanceof HTMLElement)) {
		return [];
	}
	if (node.matches('ngb-modal-window')) {
		return [node];
	}
	return Array.from(node.querySelectorAll('ngb-modal-window'));
}

const SKIN_MENU_SELECTOR = '.radio-skin-menu, .tv-skin-menu';
const SKIN_OPTION_ACTIVE = '.radio-skin-option.active, .tv-skin-option.active';
let skinMenuScrollObserver: MutationObserver | null = null;

function collectSkinMenus(node: Node): HTMLElement[] {
	if (!(node instanceof HTMLElement)) {
		return [];
	}
	if (node.matches(SKIN_MENU_SELECTOR)) {
		return [node];
	}
	return Array.from(node.querySelectorAll(SKIN_MENU_SELECTOR));
}

/** Place the current skin at the top of the open picker list. */
function scrollActiveSkinToMenuTop(menu: HTMLElement): void {
	const active = menu.querySelector(SKIN_OPTION_ACTIVE) as HTMLElement | null;
	if (!active) {
		return;
	}
	const delta = active.getBoundingClientRect().top - menu.getBoundingClientRect().top;
	if (Math.abs(delta) < 1) {
		return;
	}
	menu.scrollTop += delta;
}

function scheduleSkinMenuScroll(menu: HTMLElement, attempt = 0): void {
	requestAnimationFrame(() => {
		if (!menu.isConnected) {
			return;
		}
		if (!menu.querySelector(SKIN_OPTION_ACTIVE)) {
			if (attempt < 8) {
				scheduleSkinMenuScroll(menu, attempt + 1);
			}
			return;
		}
		scrollActiveSkinToMenuTop(menu);
	});
}

/**
 * Skin pickers are duplicated across pages. When any of them opens,
 * scroll the list so the skin in use is the first visible row.
 */
export function startSkinMenuScrollObserver(): void {
	if (skinMenuScrollObserver || typeof MutationObserver === 'undefined' || typeof document === 'undefined') {
		return;
	}
	skinMenuScrollObserver = new MutationObserver((mutations) => {
		for (const mutation of mutations) {
			mutation.addedNodes.forEach((node) => {
				for (const menu of collectSkinMenus(node)) {
					scheduleSkinMenuScroll(menu);
				}
			});
		}
	});
	skinMenuScrollObserver.observe(document.body, { childList: true, subtree: true });
}

/**
 * ng-bootstrap attaches dialogs to `body`, outside the skinned page host.
 * Copy the active page skin onto every newly opened modal.
 */
export function startPageModalSkinObserver(): void {
	if (pageModalSkinObserver || typeof MutationObserver === 'undefined' || typeof document === 'undefined') {
		return;
	}
	pageModalSkinObserver = new MutationObserver((mutations) => {
		for (const mutation of mutations) {
			mutation.addedNodes.forEach((node) => {
				for (const modalWindow of collectModalWindows(node)) {
					paintPageModalWindow(modalWindow);
				}
			});
		}
	});
	pageModalSkinObserver.observe(document.body, { childList: true });
}

function opaqueHeaderPaint(toolbar: string, bg: string): { solid: string; image: string } {
	const solid = firstOpaqueColor(toolbar) || firstOpaqueColor(bg) || '#1c1612';
	if (!toolbar || (isPlainCssColor(toolbar) && !colorHasAlpha(toolbar))) {
		return { solid: isPlainCssColor(toolbar) ? toolbar : solid, image: 'none' };
	}
	const image = isPlainCssColor(toolbar) ? `linear-gradient(${toolbar}, ${toolbar})` : toolbar;
	return { solid, image };
}

function isPlainCssColor(value: string): boolean {
	return !!value && !/gradient\(|url\(|image\(/i.test(value);
}

function colorHasAlpha(value: string): boolean {
	const v = value.trim();
	if (/^transparent$/i.test(v)) {
		return true;
	}
	const hex = v.match(/^#([0-9a-f]{4}|[0-9a-f]{8})$/i);
	if (hex) {
		const alpha = hex[1].length === 4 ? hex[1].charAt(3) : hex[1].slice(6);
		return !/^f+$/i.test(alpha);
	}
	const slash = v.match(/\/\s*([0-9.]+%?)/);
	if (slash) {
		return !alphaIsOpaque(slash[1]);
	}
	if (/rgba|hsla/i.test(v)) {
		const parts = v.match(/[\d.]+%?/g) || [];
		return parts.length < 4 || !alphaIsOpaque(parts[3]);
	}
	return false;
}

function alphaIsOpaque(token: string): boolean {
	if (token.endsWith('%')) {
		return parseFloat(token) >= 100;
	}
	return parseFloat(token) >= 1;
}

function firstOpaqueColor(value: string): string {
	if (!value) {
		return '';
	}
	if (isPlainCssColor(value)) {
		return colorHasAlpha(value) ? '' : value.trim();
	}
	const tokens = value.match(/#[0-9a-f]{3,8}\b|rgba?\([^)]*\)|hsla?\([^)]*\)/gi) || [];
	for (let i = tokens.length - 1; i >= 0; i--) {
		if (!colorHasAlpha(tokens[i])) {
			return tokens[i];
		}
	}
	return '';
}
