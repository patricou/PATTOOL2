/**
 * Relative depth of one photo, from Depth Anything V2 Small (Apache-2.0),
 * quantized ONNX. A larger value means closer. The mesh viewer reads that as relief.
 * The runtime and the weights load on the first request, not with the page.
 */

const MODEL_URL = 'assets/models/depth-anything-v2-small-q4.onnx';
const WASM_PREFIX = 'assets/onnx/';
const PATCH = 14;
/** Long side fed to the network. 392 keeps the first estimate to a few seconds. */
const MAX_SIDE = 392;
const MEAN = [0.485, 0.456, 0.406];
const STD = [0.229, 0.224, 0.225];

export interface PhotoDepthFrame {
	image: HTMLImageElement;
	/** Row-major, 0 = far, 1 = near. */
	depth: Float32Array;
	width: number;
	height: number;
	objectUrl?: string;
}

interface DepthTensor {
	readonly dims: readonly number[];
	readonly data: ArrayBufferView;
}

interface DepthSession {
	readonly inputNames: readonly string[];
	readonly outputNames: readonly string[];
	run(feeds: Record<string, DepthTensor>): Promise<Record<string, DepthTensor | undefined>>;
}

interface OrtApi {
	env: { wasm: { wasmPaths?: string; numThreads?: number; proxy?: boolean } };
	InferenceSession: {
		create(
			path: string,
			options?: {
				executionProviders?: string[];
				graphOptimizationLevel?: 'disabled' | 'basic' | 'extended' | 'all';
			}
		): Promise<DepthSession>;
	};
	Tensor: new (type: 'float32', data: Float32Array, dims: readonly number[]) => DepthTensor;
}

type OrtSession = DepthSession;

let sessionPromise: Promise<OrtSession> | null = null;

export async function estimatePhotoDepth(image: HTMLImageElement): Promise<PhotoDepthFrame> {
	const session = await depthSession();
	const fitted = depthInputSize(image.naturalWidth || image.width, image.naturalHeight || image.height);
	try {
		return await runDepth(session, image, fitted.w, fitted.h);
	} catch (error) {
		if (!isShapeError(error) || (fitted.w === 518 && fitted.h === 518)) {
			throw error;
		}
		return runDepth(session, image, 518, 518);
	}
}

export function depthInputSize(width: number, height: number): { w: number; h: number } {
	const longSide = Math.max(width, height, 1);
	const scale = MAX_SIDE / longSide;
	const w = snapPatch(width * scale);
	const h = snapPatch(height * scale);
	return { w, h };
}

function snapPatch(value: number): number {
	const snapped = Math.round(value / PATCH) * PATCH;
	return Math.min(MAX_SIDE, Math.max(PATCH, snapped));
}

async function loadOrt(): Promise<OrtApi> {
	// The wasm entry is shipped without a types condition on its package export.
	// @ts-expect-error onnxruntime-web/wasm resolves to a JavaScript file with no declarations.
	const ort = await import('onnxruntime-web/wasm');
	return ort as OrtApi;
}

async function depthSession(): Promise<OrtSession> {
	if (!sessionPromise) {
		sessionPromise = createSession().catch((error: unknown) => {
			sessionPromise = null;
			throw error;
		});
	}
	return sessionPromise;
}

async function createSession(): Promise<OrtSession> {
	const ort = await loadOrt();
	const prefix = new URL(WASM_PREFIX, document.baseURI).href;
	ort.env.wasm.wasmPaths = prefix;
	// One thread: the page is not cross-origin isolated, so shared memory is unavailable.
	ort.env.wasm.numThreads = 1;
	ort.env.wasm.proxy = false;
	return ort.InferenceSession.create(new URL(MODEL_URL, document.baseURI).href, {
		executionProviders: ['wasm'],
		graphOptimizationLevel: 'basic'
	});
}

async function runDepth(
	session: OrtSession,
	image: HTMLImageElement,
	width: number,
	height: number
): Promise<PhotoDepthFrame> {
	const ort = await loadOrt();
	const inputName = session.inputNames[0] || 'pixel_values';
	const outputName = session.outputNames[0] || 'predicted_depth';
	const tensor: DepthTensor = new ort.Tensor('float32', imageTensor(image, width, height), [1, 3, height, width]);
	await new Promise((resolve) => setTimeout(resolve, 0));
	const result = await session.run({ [inputName]: tensor });
	const output = result[outputName];
	if (!output) {
		throw new Error('depth');
	}
	const dims = output.dims;
	const outH = dims.length >= 2 ? Number(dims[dims.length - 2]) : height;
	const outW = dims.length >= 1 ? Number(dims[dims.length - 1]) : width;
	const raw = floatDepth(output.data);
	if (raw.length < outW * outH || outW < 2 || outH < 2) {
		throw new Error('depth');
	}
	return {
		image,
		depth: normalizeDepth(raw.subarray(0, outW * outH), outW, outH, imageLuma(image, outW, outH)),
		width: outW,
		height: outH
	};
}

function imageTensor(image: HTMLImageElement, width: number, height: number): Float32Array {
	const canvas = document.createElement('canvas');
	canvas.width = width;
	canvas.height = height;
	const ctx = canvas.getContext('2d', { willReadFrequently: true });
	if (!ctx) {
		throw new Error('depth');
	}
	ctx.drawImage(image, 0, 0, width, height);
	const pixels = ctx.getImageData(0, 0, width, height).data;
	const data = new Float32Array(3 * width * height);
	const plane = width * height;
	for (let i = 0, p = 0; i < pixels.length; i += 4, p++) {
		data[p] = (pixels[i] / 255 - MEAN[0]) / STD[0];
		data[plane + p] = (pixels[i + 1] / 255 - MEAN[1]) / STD[1];
		data[2 * plane + p] = (pixels[i + 2] / 255 - MEAN[2]) / STD[2];
	}
	return data;
}

function floatDepth(data: ArrayBufferView): Float32Array {
	if (data instanceof Float32Array) {
		return data;
	}
	throw new Error('depth');
}

/**
 * Stretch the measured range, then smooth inside each color region.
 * A plain blur melts a thin flower into the grass and the mesh stretches it into bands.
 */
function normalizeDepth(raw: Float32Array, width: number, height: number, luma: Float32Array): Float32Array {
	const sample: number[] = [];
	const step = Math.max(1, Math.floor(raw.length / 4000));
	for (let i = 0; i < raw.length; i += step) {
		const value = raw[i];
		if (Number.isFinite(value)) {
			sample.push(value);
		}
	}
	sample.sort((a, b) => a - b);
	const lo = sample[Math.floor((sample.length - 1) * 0.02)] ?? 0;
	const hi = sample[Math.ceil((sample.length - 1) * 0.98)] ?? 1;
	const span = Math.max(1e-4, hi - lo);
	const out = new Float32Array(raw.length);
	for (let i = 0; i < raw.length; i++) {
		const value = raw[i];
		const t = Number.isFinite(value) ? (value - lo) / span : 0.5;
		out[i] = Math.min(1, Math.max(0, t));
	}
	return guidedSmooth(out, luma, width, height);
}

function imageLuma(image: HTMLImageElement, width: number, height: number): Float32Array {
	const canvas = document.createElement('canvas');
	canvas.width = width;
	canvas.height = height;
	const ctx = canvas.getContext('2d', { willReadFrequently: true });
	const luma = new Float32Array(width * height);
	if (!ctx) {
		luma.fill(0.5);
		return luma;
	}
	ctx.drawImage(image, 0, 0, width, height);
	const pixels = ctx.getImageData(0, 0, width, height).data;
	for (let i = 0, p = 0; i < pixels.length; i += 4, p++) {
		luma[p] = (pixels[i] * 0.299 + pixels[i + 1] * 0.587 + pixels[i + 2] * 0.114) / 255;
	}
	return luma;
}

/**
 * Flatten the model's patch stripes inside one surface, and keep the step
 * where the photo changes color (roof against sky). Two wide passes: the
 * network's patches are 14 px, so a radius of 2 left the shelves intact.
 */
function guidedSmooth(depth: Float32Array, luma: Float32Array, width: number, height: number): Float32Array {
	const radius = 6;
	const invColor = 1 / (2 * 0.04 * 0.04);
	const invDepth = 1 / (2 * 0.28 * 0.28);
	let current: Float32Array = depth;
	let out: Float32Array = new Float32Array(depth.length);
	for (let pass = 0; pass < 2; pass++) {
		for (let y = 0; y < height; y++) {
			const row = y * width;
			for (let x = 0; x < width; x++) {
				const i = row + x;
				const d0 = current[i];
				const l0 = luma[i] ?? 0.5;
				let sum = 0;
				let weight = 0;
				const y0 = Math.max(0, y - radius);
				const y1 = Math.min(height - 1, y + radius);
				const x0 = Math.max(0, x - radius);
				const x1 = Math.min(width - 1, x + radius);
				for (let yy = y0; yy <= y1; yy++) {
					const dy = yy - y;
					const band = yy * width;
					for (let xx = x0; xx <= x1; xx++) {
						const dx = xx - x;
						const j = band + xx;
						const w = Math.exp(
							-(dx * dx + dy * dy) * 0.1
							- ((luma[j] ?? l0) - l0) ** 2 * invColor
							- (current[j] - d0) ** 2 * invDepth
						);
						sum += current[j] * w;
						weight += w;
					}
				}
				out[i] = weight > 0 ? sum / weight : d0;
			}
		}
		const swap = current;
		current = out;
		out = swap === depth ? new Float32Array(depth.length) : swap;
	}
	return current;
}

function isShapeError(error: unknown): boolean {
	const text = error instanceof Error ? error.message : String(error);
	return /dimension|shape|index|size|invalid/i.test(text);
}
