import { PhotoDepthFrame } from './photo-depth-model';
import { normalizeWheelDeltaPixels, wheelScaleFactor } from './wheel-zoom.util';

/**
 * One photo pushed into a mesh by its depth map.
 * Drag to tilt. The orbit stays shallow: the back of the photo does not exist.
 */
export class PhotoDepthView {
	readonly canvas: HTMLCanvasElement;
	onLook?: (yaw: number, pitch: number) => void;
	onTap?: () => void;

	private gl: WebGLRenderingContext | null;
	private program: WebGLProgram | null = null;
	private texture: WebGLTexture | null = null;
	private vertices: WebGLBuffer | null = null;
	private indices: WebGLBuffer | null = null;
	private indexCount = 0;
	private indexType: number = 0x1403;
	private uvLoc = -1;
	private nearLoc = -1;
	private yaw = 0;
	private pitch = 0;
	private zoom = 1;
	private panX = 0;
	private panY = 0;
	private orbiting = false;
	private pinchX = 0;
	private pinchY = 0;
	private frame: PhotoDepthFrame | null = null;
	private imageAspect = 1;
	private destroyed = false;
	private dragging = false;
	private lastX = 0;
	private lastY = 0;
	private moved = 0;
	private pinchDist = 0;
	private readonly pointers = new Map<number, { x: number; y: number }>();
	private resizeObserver: ResizeObserver | null = null;
	private readonly onDown = (event: PointerEvent) => this.pointerDown(event);
	private readonly onMove = (event: PointerEvent) => this.pointerMove(event);
	private readonly onUp = (event: PointerEvent) => this.pointerUp(event);
	private readonly onWheel = (event: WheelEvent) => this.zoomByWheel(event);
	private readonly onMenu = (event: Event) => event.preventDefault();

	constructor(canvas: HTMLCanvasElement) {
		this.canvas = canvas;
		this.gl = canvas.getContext('webgl', { antialias: true, alpha: false, preserveDrawingBuffer: false });
		if (!this.gl) {
			return;
		}
		const derivatives = !!this.gl.getExtension('OES_standard_derivatives');
		this.program = this.createProgram(this.gl, derivatives);
		if (!this.program) {
			this.gl = null;
			return;
		}
		this.uvLoc = this.gl.getAttribLocation(this.program, 'aUv');
		this.nearLoc = this.gl.getAttribLocation(this.program, 'aNear');
		this.resizeObserver = new ResizeObserver(() => this.resize());
		this.resizeObserver.observe(canvas);
		canvas.addEventListener('pointerdown', this.onDown);
		canvas.addEventListener('pointermove', this.onMove);
		canvas.addEventListener('pointerup', this.onUp);
		canvas.addEventListener('pointercancel', this.onUp);
		canvas.addEventListener('wheel', this.onWheel, { passive: false });
		canvas.addEventListener('contextmenu', this.onMenu);
		this.resize();
	}

	get supported(): boolean {
		return !!this.gl && !!this.program;
	}

	setAngles(yaw: number, pitch: number): void {
		this.yaw = yaw;
		this.pitch = pitch;
		this.draw();
	}

	/** 1 = photo entière. Au-dessus, on se rapproche du relief. */
	get zoomLevel(): number {
		return this.zoom;
	}

	setZoom(zoom: number): void {
		this.zoomAround(zoom, null);
	}

	/** Zoom vers le point écran. Sans point, le cadre actuel reste au centre. */
	zoomBy(factor: number, clientX?: number, clientY?: number): void {
		if (!Number.isFinite(factor) || factor <= 0) {
			return;
		}
		const point =
			clientX != null && clientY != null && Number.isFinite(clientX) && Number.isFinite(clientY)
				? { x: clientX, y: clientY }
				: null;
		this.zoomAround(this.zoom * factor, point);
	}

	zoomByWheel(event: WheelEvent): void {
		event.preventDefault();
		event.stopPropagation();
		this.zoomBy(wheelScaleFactor(normalizeWheelDeltaPixels(event), 60, 1.22), event.clientX, event.clientY);
	}

	setFrame(frame: PhotoDepthFrame): void {
		const gl = this.gl;
		if (!gl || this.destroyed) {
			return;
		}
		this.frame = frame;
		const imageW = frame.image.naturalWidth || frame.image.width;
		const imageH = frame.image.naturalHeight || frame.image.height;
		this.imageAspect = imageW > 0 && imageH > 0 ? imageW / imageH : 1;
		this.uploadTexture(gl, frame.image);
		this.uploadMesh(gl, frame);
		this.draw();
	}

	destroy(): void {
		if (this.destroyed) {
			return;
		}
		this.destroyed = true;
		this.resizeObserver?.disconnect();
		this.resizeObserver = null;
		this.canvas.removeEventListener('pointerdown', this.onDown);
		this.canvas.removeEventListener('pointermove', this.onMove);
		this.canvas.removeEventListener('pointerup', this.onUp);
		this.canvas.removeEventListener('pointercancel', this.onUp);
		this.canvas.removeEventListener('wheel', this.onWheel);
		this.canvas.removeEventListener('contextmenu', this.onMenu);
		const gl = this.gl;
		if (gl) {
			if (this.texture) {
				gl.deleteTexture(this.texture);
			}
			if (this.vertices) {
				gl.deleteBuffer(this.vertices);
			}
			if (this.indices) {
				gl.deleteBuffer(this.indices);
			}
			if (this.program) {
				gl.deleteProgram(this.program);
			}
			gl.getExtension('WEBGL_lose_context')?.loseContext();
		}
		this.texture = null;
		this.vertices = null;
		this.indices = null;
		this.program = null;
		this.gl = null;
		this.frame = null;
	}

	private pointerDown(event: PointerEvent): void {
		if (event.button !== 0 && event.button !== 1 && event.button !== 2) {
			return;
		}
		this.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
		this.moved = 0;
		this.lastX = event.clientX;
		this.lastY = event.clientY;
		if (this.pointers.size >= 2) {
			this.dragging = false;
			this.orbiting = false;
			this.pinchDist = this.pointerSpan();
			const mid = this.pointerMid();
			this.pinchX = mid.x;
			this.pinchY = mid.y;
		} else {
			this.dragging = true;
			this.orbiting = event.button === 0 && !event.shiftKey;
		}
		this.canvas.setPointerCapture?.(event.pointerId);
		event.preventDefault();
		event.stopPropagation();
	}

	private pointerMove(event: PointerEvent): void {
		if (!this.pointers.has(event.pointerId)) {
			return;
		}
		this.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
		if (this.pointers.size >= 2) {
			const span = this.pointerSpan();
			const mid = this.pointerMid();
			if (this.pinchDist > 0 && span > 0) {
				this.panByPixels(mid.x - this.pinchX, mid.y - this.pinchY);
				this.zoomBy(span / this.pinchDist, mid.x, mid.y);
			}
			this.pinchDist = span;
			this.pinchX = mid.x;
			this.pinchY = mid.y;
			event.preventDefault();
			event.stopPropagation();
			return;
		}
		if (!this.dragging) {
			return;
		}
		const dx = event.clientX - this.lastX;
		const dy = event.clientY - this.lastY;
		this.lastX = event.clientX;
		this.lastY = event.clientY;
		this.moved += Math.abs(dx) + Math.abs(dy);
		if (this.orbiting) {
			this.yaw = clamp(this.yaw + dx * 0.005, -0.55, 0.55);
			this.pitch = clamp(this.pitch + dy * 0.005, -0.34, 0.34);
			this.draw();
			this.onLook?.(this.yaw, this.pitch);
		} else {
			this.panByPixels(dx, dy);
		}
		event.preventDefault();
		event.stopPropagation();
	}

	private pointerUp(event: PointerEvent): void {
		const wasDragging = this.dragging;
		const moved = this.moved;
		this.pointers.delete(event.pointerId);
		this.pinchDist = 0;
		event.preventDefault();
		event.stopPropagation();
		if (this.pointers.size >= 1) {
			const rest = this.pointers.values().next().value;
			if (rest) {
				this.lastX = rest.x;
				this.lastY = rest.y;
			}
			this.dragging = this.pointers.size === 1;
			this.moved = 0;
			return;
		}
		this.dragging = false;
		if (wasDragging && moved < 6) {
			this.onTap?.();
		}
	}

	private pointerSpan(): number {
		const points = [...this.pointers.values()];
		if (points.length < 2) {
			return 0;
		}
		return Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y);
	}

	private pointerMid(): { x: number; y: number } {
		const points = [...this.pointers.values()];
		if (points.length < 2) {
			return { x: this.lastX, y: this.lastY };
		}
		return { x: (points[0].x + points[1].x) / 2, y: (points[0].y + points[1].y) / 2 };
	}

	private clientToNdc(clientX: number, clientY: number): { x: number; y: number } {
		const rect = this.canvas.getBoundingClientRect();
		const width = Math.max(1, rect.width);
		const height = Math.max(1, rect.height);
		return {
			x: ((clientX - rect.left) / width) * 2 - 1,
			y: 1 - ((clientY - rect.top) / height) * 2,
		};
	}

	/** Demi-étendue NDC de la photo à zoom 1, même projection que le shader. */
	private photoExtent(): { ex: number; ey: number } {
		const canvasAspect = this.canvas.width / Math.max(1, this.canvas.height);
		const plane = fittedPlane(this.imageAspect, canvasAspect);
		const focal = 1 / Math.tan(0.62 * 0.5);
		const fitted = Math.max((focal * plane.w * 0.5) / canvasAspect, focal * plane.h * 0.5);
		const cam = fitted / 0.86;
		return {
			ex: (focal * plane.w * 0.5) / canvasAspect / cam,
			ey: (focal * plane.h * 0.5) / cam,
		};
	}

	private zoomAround(nextZoom: number, client: { x: number; y: number } | null): void {
		const next = clamp(nextZoom, 1, 8);
		if (next <= 1.001) {
			this.zoom = 1;
			this.panX = 0;
			this.panY = 0;
			this.draw();
			return;
		}
		const cursor = client ? this.clientToNdc(client.x, client.y) : { x: 0, y: 0 };
		const old = Math.max(this.zoom, 1);
		const keep = next / old;
		this.panX = cursor.x * (1 - keep) + this.panX * keep;
		this.panY = cursor.y * (1 - keep) + this.panY * keep;
		this.zoom = next;
		this.clampPan();
		this.draw();
	}

	private panByPixels(dx: number, dy: number): void {
		const rect = this.canvas.getBoundingClientRect();
		this.panX += (dx / Math.max(1, rect.width)) * 2;
		this.panY -= (dy / Math.max(1, rect.height)) * 2;
		this.clampPan();
		this.draw();
	}

	private clampPan(): void {
		const extent = this.photoExtent();
		const maxX = Math.max(0, extent.ex * this.zoom - 1);
		const maxY = Math.max(0, extent.ey * this.zoom - 1);
		this.panX = clamp(this.panX, -maxX, maxX);
		this.panY = clamp(this.panY, -maxY, maxY);
	}

	private resize(): void {
		const gl = this.gl;
		if (!gl || this.destroyed) {
			return;
		}
		const width = Math.max(1, this.canvas.clientWidth || 1);
		const height = Math.max(1, this.canvas.clientHeight || 1);
		const ratio = Math.min(2, window.devicePixelRatio || 1);
		const pixelsW = Math.max(1, Math.round(width * ratio));
		const pixelsH = Math.max(1, Math.round(height * ratio));
		if (this.canvas.width !== pixelsW || this.canvas.height !== pixelsH) {
			this.canvas.width = pixelsW;
			this.canvas.height = pixelsH;
		}
		gl.viewport(0, 0, pixelsW, pixelsH);
		this.draw();
	}

	private uploadTexture(gl: WebGLRenderingContext, image: HTMLImageElement): void {
		if (!this.texture) {
			this.texture = gl.createTexture();
		}
		gl.bindTexture(gl.TEXTURE_2D, this.texture);
		gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 1);
		gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, this.textureSource(gl, image));
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
	}

	private textureSource(gl: WebGLRenderingContext, image: HTMLImageElement): HTMLImageElement | HTMLCanvasElement {
		const reported = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number;
		const limit = Math.max(1024, Math.min(typeof reported === 'number' && reported > 0 ? reported : 4096, 4096));
		const width = image.naturalWidth || image.width;
		const height = image.naturalHeight || image.height;
		if (width <= limit && height <= limit) {
			return image;
		}
		const scale = limit / Math.max(width, height);
		const canvas = document.createElement('canvas');
		canvas.width = Math.max(1, Math.round(width * scale));
		canvas.height = Math.max(1, Math.round(height * scale));
		const ctx = canvas.getContext('2d');
		if (!ctx) {
			return image;
		}
		ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
		return canvas;
	}

	private uploadMesh(gl: WebGLRenderingContext, frame: PhotoDepthFrame): void {
		const grid = this.meshGrid(gl, frame);
		const cols = grid.cols;
		const rows = grid.rows;
		const positions = new Float32Array((cols + 1) * (rows + 1) * 3);
		let offset = 0;
		for (let row = 0; row <= rows; row++) {
			const v = row / rows;
			for (let col = 0; col <= cols; col++) {
				const u = col / cols;
				positions[offset++] = u;
				positions[offset++] = v;
				positions[offset++] = sampleDepth(frame.depth, frame.width, frame.height, u, v);
			}
		}
		const index = grid.uint32 ? new Uint32Array(cols * rows * 6) : new Uint16Array(cols * rows * 6);
		this.indexType = grid.uint32 ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT;
		let triangle = 0;
		const stride = cols + 1;
		const nearOf = (vertex: number): number => positions[vertex * 3 + 2];
		for (let row = 0; row < rows; row++) {
			for (let col = 0; col < cols; col++) {
				const i00 = row * stride + col;
				const i10 = i00 + 1;
				const i01 = i00 + stride;
				const i11 = i01 + 1;
				if (depthSpan(nearOf(i00), nearOf(i10), nearOf(i01)) <= DEPTH_TEAR) {
					index[triangle++] = i00;
					index[triangle++] = i01;
					index[triangle++] = i10;
				}
				if (depthSpan(nearOf(i10), nearOf(i01), nearOf(i11)) <= DEPTH_TEAR) {
					index[triangle++] = i10;
					index[triangle++] = i01;
					index[triangle++] = i11;
				}
			}
		}
		if (!this.vertices) {
			this.vertices = gl.createBuffer();
		}
		if (!this.indices) {
			this.indices = gl.createBuffer();
		}
		gl.bindBuffer(gl.ARRAY_BUFFER, this.vertices);
		gl.bufferData(gl.ARRAY_BUFFER, positions, gl.STATIC_DRAW);
		gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.indices);
		gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, index.subarray(0, triangle), gl.STATIC_DRAW);
		this.indexCount = triangle;
	}

	/** One vertex per depth sample when the GPU accepts 32-bit indices, so a thin stem is not one giant triangle. */
	private meshGrid(gl: WebGLRenderingContext, frame: PhotoDepthFrame): { cols: number; rows: number; uint32: boolean } {
		let cols = Math.max(8, frame.width - 1);
		let rows = Math.max(8, frame.height - 1);
		const uint32 = !!gl.getExtension('OES_element_index_uint');
		const limit = uint32 ? 250000 : 65535;
		while ((cols + 1) * (rows + 1) > limit) {
			cols = Math.max(8, Math.floor(cols * 0.92));
			rows = Math.max(8, Math.floor(rows * 0.92));
		}
		return { cols, rows, uint32: uint32 && (cols + 1) * (rows + 1) > 65535 };
	}

	private draw(): void {
		const gl = this.gl;
		const program = this.program;
		if (!gl || !program || this.destroyed) {
			return;
		}
		gl.viewport(0, 0, this.canvas.width, this.canvas.height);
		gl.enable(gl.DEPTH_TEST);
		gl.clearColor(0.059, 0.09, 0.165, 1);
		gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
		if (!this.frame || !this.vertices || !this.indices || !this.texture || this.indexCount < 3) {
			return;
		}
		gl.useProgram(program);
		gl.bindBuffer(gl.ARRAY_BUFFER, this.vertices);
		gl.enableVertexAttribArray(this.uvLoc);
		gl.vertexAttribPointer(this.uvLoc, 2, gl.FLOAT, false, 12, 0);
		gl.enableVertexAttribArray(this.nearLoc);
		gl.vertexAttribPointer(this.nearLoc, 1, gl.FLOAT, false, 12, 8);
		gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.indices);
		const canvasAspect = this.canvas.width / Math.max(1, this.canvas.height);
		const plane = fittedPlane(this.imageAspect, canvasAspect);
		const fov = 0.62;
		const focal = 1 / Math.tan(fov * 0.5);
		const ndc = Math.max((focal * plane.w * 0.5) / canvasAspect, focal * plane.h * 0.5);
		const cam = ndc / 0.86;
		gl.uniform1f(gl.getUniformLocation(program, 'uYaw'), this.yaw);
		gl.uniform1f(gl.getUniformLocation(program, 'uPitch'), this.pitch);
		gl.uniform1f(gl.getUniformLocation(program, 'uFov'), fov);
		gl.uniform2f(gl.getUniformLocation(program, 'uPlane'), plane.w, plane.h);
		gl.uniform2f(gl.getUniformLocation(program, 'uRes'), this.canvas.width, this.canvas.height);
		gl.uniform1f(gl.getUniformLocation(program, 'uCam'), cam);
		gl.uniform1f(gl.getUniformLocation(program, 'uZoom'), this.zoom);
		gl.uniform2f(gl.getUniformLocation(program, 'uPan'), this.panX, this.panY);
		gl.uniform1f(gl.getUniformLocation(program, 'uStrength'), 0.28);
		gl.activeTexture(gl.TEXTURE0);
		gl.bindTexture(gl.TEXTURE_2D, this.texture);
		gl.uniform1i(gl.getUniformLocation(program, 'uTex'), 0);
		gl.drawElements(gl.TRIANGLES, this.indexCount, this.indexType, 0);
	}

	private createProgram(gl: WebGLRenderingContext, derivatives: boolean): WebGLProgram | null {
		const program = gl.createProgram();
		if (!program) {
			return null;
		}
		const vertex = compile(gl, gl.VERTEX_SHADER, VERTEX);
		const fragment = compile(gl, gl.FRAGMENT_SHADER, derivatives ? FRAGMENT_LIT : FRAGMENT_FLAT);
		if (!vertex || !fragment) {
			gl.deleteProgram(program);
			return null;
		}
		gl.attachShader(program, vertex);
		gl.attachShader(program, fragment);
		gl.linkProgram(program);
		gl.deleteShader(vertex);
		gl.deleteShader(fragment);
		if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
			gl.deleteProgram(program);
			return null;
		}
		return program;
	}
}

const VERTEX = `
attribute vec2 aUv;
attribute float aNear;
uniform float uYaw;
uniform float uPitch;
uniform float uFov;
uniform vec2 uPlane;
uniform vec2 uRes;
uniform float uCam;
uniform float uZoom;
uniform vec2 uPan;
uniform float uStrength;
varying vec2 vUv;
varying float vNear;
void main() {
	vUv = vec2(aUv.x, 1.0 - aUv.y);
	float relief = clamp(aNear, 0.0, 1.0);
	vNear = relief;
	float edge = min(min(aUv.x, 1.0 - aUv.x), min(aUv.y, 1.0 - aUv.y));
	float fade = smoothstep(0.0, 0.04, edge);
	float z = (relief - 0.5) * uStrength * fade / pow(max(uZoom, 1.0), 0.8);
	float x = (aUv.x - 0.5) * uPlane.x;
	float y = (0.5 - aUv.y) * uPlane.y;
	float cy = cos(uYaw);
	float sy = sin(uYaw);
	float x1 = cy * x + sy * z;
	float z1 = -sy * x + cy * z;
	float cp = cos(uPitch);
	float sp = sin(uPitch);
	float y2 = cp * y - sp * z1;
	float z2 = sp * y + cp * z1;
	float eyeZ = z2 - uCam;
	float f = 1.0 / tan(uFov * 0.5);
	float canvasAspect = uRes.x / max(1.0, uRes.y);
	float nearP = 0.15;
	float farP = 12.0;
	float w = -eyeZ;
	float zndc = ((farP + nearP) / (farP - nearP)) * w - (2.0 * farP * nearP) / (farP - nearP);
	float screenX = f * x1 / canvasAspect;
	float screenY = f * y2;
	gl_Position = vec4(screenX * uZoom + uPan.x * w, screenY * uZoom + uPan.y * w, zndc, w);
}
`;

const FRAGMENT_LIT = `
#extension GL_OES_standard_derivatives : enable
precision mediump float;
uniform sampler2D uTex;
varying vec2 vUv;
varying float vNear;
void main() {
	vec3 color = texture2D(uTex, vUv).rgb;
	float dx = dFdx(vNear);
	float dy = dFdy(vNear);
	float light = clamp(0.9 + (dx - dy) * 0.45, 0.78, 1.06);
	gl_FragColor = vec4(color * light, 1.0);
}
`;

const FRAGMENT_FLAT = `
precision mediump float;
uniform sampler2D uTex;
varying vec2 vUv;
varying float vNear;
void main() {
	gl_FragColor = vec4(texture2D(uTex, vUv).rgb, 1.0);
}
`;

function compile(gl: WebGLRenderingContext, type: number, source: string): WebGLShader | null {
	const shader = gl.createShader(type);
	if (!shader) {
		return null;
	}
	gl.shaderSource(shader, source);
	gl.compileShader(shader);
	if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
		console.warn('photo depth shader', gl.getShaderInfoLog(shader));
		gl.deleteShader(shader);
		return null;
	}
	return shader;
}

function fittedPlane(imageAspect: number, canvasAspect: number): { w: number; h: number } {
	if (imageAspect > canvasAspect) {
		return { w: canvasAspect, h: canvasAspect / imageAspect };
	}
	return { w: imageAspect, h: 1 };
}

function sampleDepth(depth: Float32Array, width: number, height: number, u: number, v: number): number {
	const x = Math.min(width - 1, Math.max(0, u * (width - 1)));
	const y = Math.min(height - 1, Math.max(0, v * (height - 1)));
	const x0 = Math.floor(x);
	const y0 = Math.floor(y);
	const x1 = Math.min(width - 1, x0 + 1);
	const y1 = Math.min(height - 1, y0 + 1);
	const tx = x - x0;
	const ty = y - y0;
	const i00 = depth[y0 * width + x0];
	const i10 = depth[y0 * width + x1];
	const i01 = depth[y1 * width + x0];
	const i11 = depth[y1 * width + x1];
	return i00 * (1 - tx) * (1 - ty) + i10 * tx * (1 - ty) + i01 * (1 - tx) * ty + i11 * tx * ty;
}

/** A quad that jumps more than this is a silhouette, not a surface. Connecting it paints the ribbons. */
const DEPTH_TEAR = 0.16;

function depthSpan(a: number, b: number, c: number): number {
	return Math.max(a, b, c) - Math.min(a, b, c);
}

function clamp(value: number, min: number, max: number): number {
	return Math.min(max, Math.max(min, value));
}
