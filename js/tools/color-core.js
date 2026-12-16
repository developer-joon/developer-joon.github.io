// Pure color math for /tools/color/ (no DOM).
// sRGB channels are floats in 0..1 unless noted.

export class ColorError extends Error {}

const clamp01 = (v) => Math.min(1, Math.max(0, v));

export function srgbToLinear(c) {
	return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

export function linearToSrgb(c) {
	return c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055;
}

// ---------- OKLab / OKLCH (Björn Ottosson, 2020) ----------

export function rgbToOklab({ r, g, b }) {
	const lr = srgbToLinear(r);
	const lg = srgbToLinear(g);
	const lb = srgbToLinear(b);
	const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
	const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
	const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
	return {
		L: 0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
		a: 1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
		b: 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s,
	};
}

// Returns unclamped sRGB (may be outside 0..1 when out of gamut).
export function oklabToRgbUnclamped({ L, a, b }) {
	const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
	const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
	const s = (L - 0.0894841775 * a - 1.2914855480 * b) ** 3;
	const lr = 4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
	const lg = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
	const lb = -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s;
	const enc = (c) => (c < 0 ? -linearToSrgb(-c) : linearToSrgb(c));
	return { r: enc(lr), g: enc(lg), b: enc(lb) };
}

export function rgbToOklch(rgb) {
	const { L, a, b } = rgbToOklab(rgb);
	const C = Math.sqrt(a * a + b * b);
	let H = (Math.atan2(b, a) * 180) / Math.PI;
	if (H < 0) H += 360;
	return { L, C, H: C < 1e-4 ? 0 : H };
}

const inGamut = ({ r, g, b }, eps = 1e-5) => [r, g, b].every((c) => c >= -eps && c <= 1 + eps);

// OKLCH -> sRGB. Out-of-gamut colors use the CSS Color 4 gamut-mapping algorithm:
// reduce chroma at the same lightness and hue until clipping is visually negligible
// (deltaE OK < 0.02), then clip.
export function oklchToRgb({ L, C, H }) {
	const JND = 0.02;
	const EPS = 0.0001;
	const h = (H * Math.PI) / 180;
	const lab = (c) => ({ L, a: c * Math.cos(h), b: c * Math.sin(h) });
	const clip = (rgb) => ({ r: clamp01(rgb.r), g: clamp01(rgb.g), b: clamp01(rgb.b) });
	const deltaE = (p, q) => Math.hypot(p.L - q.L, p.a - q.a, p.b - q.b);
	const origin = oklabToRgbUnclamped(lab(C));
	if (inGamut(origin, 0.5 / 255)) return { rgb: clip(origin), outOfGamut: false };
	let clipped = clip(origin);
	if (deltaE(rgbToOklab(clipped), lab(C)) < JND) return { rgb: clipped, outOfGamut: true };
	let min = 0;
	let max = C;
	let minInGamut = true;
	while (max - min > EPS) {
		const chroma = (min + max) / 2;
		const current = oklabToRgbUnclamped(lab(chroma));
		if (minInGamut && inGamut(current)) { min = chroma; continue; }
		clipped = clip(current);
		const e = deltaE(rgbToOklab(clipped), lab(chroma));
		if (e < JND) {
			if (JND - e < EPS) break;
			minInGamut = false;
			min = chroma;
		} else {
			max = chroma;
		}
	}
	return { rgb: clipped, outOfGamut: true };
}

// ---------- HSL ----------

export function rgbToHsl({ r, g, b }) {
	const max = Math.max(r, g, b);
	const min = Math.min(r, g, b);
	const l = (max + min) / 2;
	const d = max - min;
	if (d === 0) return { h: 0, s: 0, l: l * 100 };
	const s = d / (1 - Math.abs(2 * l - 1));
	let h;
	if (max === r) h = ((g - b) / d) % 6;
	else if (max === g) h = (b - r) / d + 2;
	else h = (r - g) / d + 4;
	h *= 60;
	if (h < 0) h += 360;
	return { h, s: s * 100, l: l * 100 };
}

export function hslToRgb({ h, s, l }) {
	const sat = clamp01(s / 100);
	const lig = clamp01(l / 100);
	const k = (n) => (n + h / 30) % 12;
	const a = sat * Math.min(lig, 1 - lig);
	const f = (n) => lig - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1));
	return { r: f(0), g: f(8), b: f(4) };
}

// ---------- formatting ----------

const byte = (c) => Math.round(clamp01(c) * 255);

export function toHex(rgb) {
	return '#' + [rgb.r, rgb.g, rgb.b].map((c) => byte(c).toString(16).padStart(2, '0')).join('');
}

export function roundRgb(rgb) {
	return { r: byte(rgb.r) / 255, g: byte(rgb.g) / 255, b: byte(rgb.b) / 255 };
}

const trim = (n, digits) => String(Number(n.toFixed(digits)));

export function formatRgb(rgb) {
	return `rgb(${byte(rgb.r)} ${byte(rgb.g)} ${byte(rgb.b)})`;
}

export function formatHsl(rgb) {
	const { h, s, l } = rgbToHsl(rgb);
	return `hsl(${trim(h, 1)} ${trim(s, 1)}% ${trim(l, 1)}%)`;
}

export function formatOklch(rgb) {
	const { L, C, H } = rgbToOklch(rgb);
	return `oklch(${trim(L * 100, 2)}% ${trim(C, 4)} ${trim(H, 2)})`;
}

// ---------- parsing ----------

function num(token, what) {
	const n = Number(token);
	if (token === '' || !Number.isFinite(n)) throw new ColorError(`${what} 값 "${token}"을(를) 숫자로 읽을 수 없습니다.`);
	return n;
}

function parseChannel(token) {
	if (token.endsWith('%')) return clamp01(num(token.slice(0, -1), 'RGB') / 100);
	return clamp01(num(token, 'RGB') / 255);
}

function parseHue(token) {
	const m = /^(-?[\d.]+)(deg|turn|rad|grad)?$/.exec(token);
	if (!m) throw new ColorError(`색상(hue) 값 "${token}"을(를) 읽을 수 없습니다.`);
	let h = Number(m[1]);
	if (m[2] === 'turn') h *= 360;
	else if (m[2] === 'rad') h = (h * 180) / Math.PI;
	else if (m[2] === 'grad') h *= 0.9;
	return ((h % 360) + 360) % 360;
}

function args(body) {
	const parts = body.replace(/,/g, ' ').trim().split(/\s+/);
	if (parts.includes('/')) throw new ColorError('투명도(알파)는 지원하지 않습니다. 불투명한 색만 넣어 주세요.');
	return parts;
}

// Returns { rgb, outOfGamut }.
export function parseColor(input) {
	const s = input.trim().toLowerCase();
	if (!s) throw new ColorError('색을 입력하세요.');
	const hex = /^#?([0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/.exec(s);
	if (hex) {
		let h = hex[1];
		if (h.length === 4 || h.length === 8) throw new ColorError('투명도가 들어간 HEX(#rgba, #rrggbbaa)는 지원하지 않습니다.');
		if (h.length === 3) h = h.split('').map((c) => c + c).join('');
		const n = parseInt(h, 16);
		return { rgb: { r: ((n >> 16) & 255) / 255, g: ((n >> 8) & 255) / 255, b: (n & 255) / 255 }, outOfGamut: false };
	}
	const fn = /^(rgba?|hsla?|oklch)\((.*)\)$/.exec(s);
	if (!fn) throw new ColorError('HEX(#3498db), rgb(), hsl(), oklch() 형식 중 하나로 입력하세요.');
	const parts = args(fn[2]);
	if (parts.length === 4) throw new ColorError('투명도(알파)는 지원하지 않습니다. 불투명한 색만 넣어 주세요.');
	if (parts.length !== 3) throw new ColorError(`${fn[1]}()에는 값 3개가 필요합니다.`);
	if (fn[1].startsWith('rgb')) {
		return { rgb: { r: parseChannel(parts[0]), g: parseChannel(parts[1]), b: parseChannel(parts[2]) }, outOfGamut: false };
	}
	if (fn[1].startsWith('hsl')) {
		const h = parseHue(parts[0]);
		const sat = num(parts[1].replace('%', ''), '채도');
		const lig = num(parts[2].replace('%', ''), '명도');
		return { rgb: hslToRgb({ h, s: sat, l: lig }), outOfGamut: false };
	}
	// oklch(L C H): L as 0..1 or percentage, C as number or percentage of 0.4.
	const L = parts[0].endsWith('%') ? num(parts[0].slice(0, -1), 'L') / 100 : num(parts[0], 'L');
	const C = parts[1].endsWith('%') ? (num(parts[1].slice(0, -1), 'C') / 100) * 0.4 : num(parts[1], 'C');
	const H = parseHue(parts[2]);
	if (L < 0 || L > 1) throw new ColorError('OKLCH의 L은 0~1(또는 0%~100%)이어야 합니다.');
	if (C < 0) throw new ColorError('OKLCH의 C는 0 이상이어야 합니다.');
	return oklchToRgb({ L, C, H });
}

// ---------- WCAG 2.x contrast ----------

export function luminance({ r, g, b }) {
	return 0.2126 * srgbToLinear(r) + 0.7152 * srgbToLinear(g) + 0.0722 * srgbToLinear(b);
}

export function contrast(a, b) {
	const la = luminance(a);
	const lb = luminance(b);
	return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

export const LEVELS = [
	{ id: 'aa-normal', label: 'AA 일반 텍스트', min: 4.5 },
	{ id: 'aa-large', label: 'AA 큰 텍스트·UI 요소', min: 3 },
	{ id: 'aaa-normal', label: 'AAA 일반 텍스트', min: 7 },
	{ id: 'aaa-large', label: 'AAA 큰 텍스트', min: 4.5 },
];

// Two decimals, but never let rounding make a failing ratio look like a threshold
// (4.4999 would print as 4.50): in that case show three truncated decimals.
export function formatRatio(ratio) {
	const shown = ratio.toFixed(2);
	const misleading = [3, 4.5, 7].some((t) => ratio < t && Number(shown) >= t);
	return `${misleading ? (Math.floor(ratio * 1000) / 1000).toFixed(3) : shown}:1`;
}

// Nearest HSL lightness (same hue and saturation) for `fg` that reaches `target`
// against `bg`, measured on the 8-bit rounded color. Returns { rgb, ratio, delta } or null.
export function suggestLightness(fg, bg, target) {
	const { h, s, l } = rgbToHsl(fg);
	const at = (L) => roundRgb(hslToRgb({ h, s, l: L }));
	const passes = (L) => contrast(at(L), bg) >= target;
	if (passes(l)) return { rgb: roundRgb(fg), ratio: contrast(roundRgb(fg), bg), delta: 0 };
	const candidates = [];
	// Darker: contrast vs bg grows monotonically as L moves away from bg's luminance.
	if (passes(0)) {
		let lo = 0;
		let hi = l; // lo passes, hi fails
		for (let i = 0; i < 40; i++) { const mid = (lo + hi) / 2; if (passes(mid)) lo = mid; else hi = mid; }
		candidates.push(lo);
	}
	if (passes(100)) {
		let lo = l;
		let hi = 100; // hi passes
		for (let i = 0; i < 40; i++) { const mid = (lo + hi) / 2; if (passes(mid)) hi = mid; else lo = mid; }
		candidates.push(hi);
	}
	if (!candidates.length) return null;
	candidates.sort((x, y) => Math.abs(x - l) - Math.abs(y - l));
	const best = candidates[0];
	const rgb = at(best);
	return { rgb, ratio: contrast(rgb, bg), delta: best - l };
}
