import { AfterViewInit, ChangeDetectionStrategy, Component, ElementRef, Input, NgZone, OnDestroy, ViewChild } from '@angular/core';
import { CommonModule } from '@angular/common';

/** Fixed-width block glyphs. Every row is 7 characters, drawn with digits 0–9. */
const GLYPH: Record<string, readonly string[]> = {
	P: ['8766880', '80  098', '8666880', '80     ', '88     '],
	A: [' 068880', '80  088', '8060808', '08  808', '80  088'],
	T: ['8024680', '  777  ', '  555  ', '  333  ', '  111  '],
	O: [' 08640 ', '80  080', '60  060', '90  090', ' 24680 '],
	L: ['88     ', '80     ', '66     ', '44     ', '8024680']
};

const WORD = 'PATTOOL';
const ROWS = GLYPH['P'].length;

interface DigitCell {
	ch: string;
	/** Ink cell. Spaces stay blank so the letter shapes hold. */
	on: boolean;
	/** Digit 0–9, a slot in the active skin palette. */
	tone: number | null;
}

const DIGITS = '0123456789';
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

function buildLines(): DigitCell[][] {
	const rows: DigitCell[][] = [];
	for (let row = 0; row < ROWS; row++) {
		const text = [...WORD].map((ch) => GLYPH[ch][row]).join(' ');
		rows.push([...text].map((ch) => {
			const on = ch >= '0' && ch <= '9';
			return {
				ch: on ? ch : ' ',
				on,
				tone: on ? Number(ch) : null
			};
		}));
	}
	return rows;
}

interface FaceLayer {
	kind: 'front' | 'back' | 'side';
	transform: string;
	filter: string;
}

/** Two stacks on the same depth, so the thickness survives a half turn. */
const SLAB_COUNT = 12;
const FACES: readonly FaceLayer[] = (() => {
	const layers: FaceLayer[] = [{
		kind: 'back',
		transform: 'rotateY(180deg) translateZ(1.55em)',
		filter: 'brightness(0.92)'
	}];
	for (let i = 0; i < SLAB_COUNT; i++) {
		const t = i / (SLAB_COUNT - 1);
		const z = -1.35 + t * 2.7;
		layers.push({
			kind: 'side',
			transform: `translateZ(${z.toFixed(2)}em)`,
			filter: `brightness(${(0.34 + t * 0.4).toFixed(2)})`
		});
		layers.push({
			kind: 'side',
			transform: `rotateY(180deg) translateZ(${(-z).toFixed(2)}em)`,
			filter: `brightness(${(0.72 - t * 0.36).toFixed(2)})`
		});
	}
	layers.push({
		kind: 'front',
		transform: 'translateZ(1.55em)',
		filter: 'none'
	});
	return layers;
})();

@Component({
	selector: 'app-pattool-ascii',
	standalone: true,
	imports: [CommonModule],
	templateUrl: './pattool-ascii.component.html',
	styleUrls: ['./pattool-ascii.component.css'],
	changeDetection: ChangeDetectionStrategy.OnPush,
	host: {
		'aria-hidden': 'true',
		'[class.is-lg]': 'size === "lg"'
	}
})
export class PattoolAsciiComponent implements AfterViewInit, OnDestroy {
	/** `lg` is the journaux title, where the banner can sit a little larger. */
	@Input() size: 'md' | 'lg' = 'md';

	@ViewChild('spin') private spinRef?: ElementRef<HTMLElement>;

	readonly lines = buildLines();
	readonly faces = FACES;

	/** Same ink cell on every slab, so a change stays solid through the thickness. */
	private ink: HTMLElement[][] = [];
	private flickerAt = 0;
	private frame = 0;
	private yaw = -24;
	private pitch = 12;
	private roll = 0;
	private yawSpeed = 10;
	private yawSpeedAim = 10;
	private pitchAim = 12;
	private rollAim = 0;
	private nextSteer = 0;

	constructor(private readonly zone: NgZone) {}

	ngAfterViewInit(): void {
		const reduce = typeof matchMedia === 'function'
			&& matchMedia('(prefers-reduced-motion: reduce)').matches;
		this.seed();
		if (reduce) {
			this.paint();
			return;
		}
		this.steer(performance.now());
		this.zone.runOutsideAngular(() => {
			let last = performance.now();
			const tick = (now: number) => {
				const dt = Math.min(0.05, (now - last) / 1000);
				last = now;
				if (now >= this.nextSteer) {
					this.steer(now);
				}
				this.flicker(now);
				const facing = this.facingAmount();
				const sign = this.yawSpeedAim < 0 ? -1 : 1;
				const speedAim = sign * (4 + (1 - facing) * (Math.abs(this.yawSpeedAim) + 12));
				this.yawSpeed += (speedAim - this.yawSpeed) * Math.min(1, dt * 0.7);
				this.yaw += this.yawSpeed * dt;
				const pitchGoal = facing > 0.45 ? 10 : this.pitchAim;
				const rollGoal = facing > 0.45 ? 0 : this.rollAim;
				this.pitch += (pitchGoal - this.pitch) * Math.min(1, dt * 0.5);
				this.roll += (rollGoal - this.roll) * Math.min(1, dt * 0.5);
				this.paint();
				this.frame = requestAnimationFrame(tick);
			};
			this.frame = requestAnimationFrame(tick);
		});
	}

	ngOnDestroy(): void {
		cancelAnimationFrame(this.frame);
	}

	/** New speed and lean. The turn keeps its direction except on a rare reverse. */
	private steer(now: number): void {
		const sign = this.yawSpeedAim < 0 ? -1 : 1;
		const reverse = Math.random() < 0.08;
		const speed = 7 + Math.random() * 9;
		this.yawSpeedAim = (reverse ? -sign : sign) * speed;
		this.pitchAim = Math.random() < 0.86
			? 8 + Math.random() * 8
			: -10 + Math.random() * 26;
		this.rollAim = (Math.random() - 0.5) * 8;
		this.nextSteer = now + 9000 + Math.random() * 11000;
	}

	/** 1 when the word faces the reader (front or back), 0 when it is edge-on. */
	private facingAmount(): number {
		const wrapped = ((this.yaw % 360) + 360) % 360;
		const fromFront = Math.min(wrapped, 360 - wrapped);
		const fromBack = Math.abs(wrapped - 180);
		const fromFace = Math.min(fromFront, fromBack);
		return Math.max(0, 1 - fromFace / 52);
	}

	/** Paint the block once, then keep a handle on every copy of each ink cell. */
	private seed(): void {
		const root = this.spinRef?.nativeElement;
		if (!root) {
			return;
		}
		const faceList = root.querySelectorAll('.face');
		const faces: HTMLElement[] = [];
		for (let f = 0; f < faceList.length; f++) {
			faces.push(faceList[f] as HTMLElement);
		}
		const perFace = faces.map((face) => {
			const list = face.querySelectorAll('.cell');
			const cells: HTMLElement[] = [];
			for (let c = 0; c < list.length; c++) {
				cells.push(list[c] as HTMLElement);
			}
			return cells;
		});
		const flat = this.lines.flat();
		const count = perFace[0]?.length ?? 0;
		this.ink = [];
		for (let i = 0; i < count; i++) {
			const model = flat[i];
			const nodes = perFace.map((list) => list[i]).filter((node): node is HTMLElement => !!node);
			if (!model?.on) {
				for (const node of nodes) {
					node.textContent = ' ';
				}
				continue;
			}
			const tone = String(model.tone ?? 0);
			for (const node of nodes) {
				node.textContent = model.ch;
				node.dataset['tone'] = tone;
			}
			this.ink.push(nodes);
		}
	}

	/** Swap a handful of glyphs for another digit or letter, and a new skin tone. */
	private flicker(now: number): void {
		if (now < this.flickerAt || !this.ink.length) {
			return;
		}
		this.flickerAt = now + 150;
		const picks = 10 + Math.floor(Math.random() * 8);
		for (let k = 0; k < picks; k++) {
			const nodes = this.ink[Math.floor(Math.random() * this.ink.length)];
			const bag = Math.random() < 0.55 ? DIGITS : LETTERS;
			const ch = bag[Math.floor(Math.random() * bag.length)];
			let tone = Math.floor(Math.random() * 10);
			const current = Number(nodes[0]?.dataset['tone']);
			if (tone === current) {
				tone = (tone + 1 + Math.floor(Math.random() * 9)) % 10;
			}
			const toneText = String(tone);
			for (const node of nodes) {
				node.textContent = ch;
				node.dataset['tone'] = toneText;
			}
		}
	}

	private paint(): void {
		const el = this.spinRef?.nativeElement;
		if (!el) {
			return;
		}
		el.style.transform =
			`rotateX(${this.pitch.toFixed(2)}deg) rotateY(${this.yaw.toFixed(2)}deg) rotateZ(${this.roll.toFixed(2)}deg)`;
	}
}
