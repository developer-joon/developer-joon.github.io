// Minimal metadata reader/stripper for JPEG, PNG and WebP. Pure functions on
// Uint8Array so they can be checked outside the browser.

const TYPE_SIZE = [0, 1, 1, 2, 4, 8, 1, 1, 2, 4, 8, 4, 8];

export const TAG_NAMES = {
	ifd0: {
		0x010f: 'Make', 0x0110: 'Model', 0x0112: 'Orientation', 0x0131: 'Software',
		0x0132: 'DateTime', 0x013b: 'Artist', 0x8298: 'Copyright', 0x010e: 'ImageDescription',
	},
	exif: {
		0x9003: 'DateTimeOriginal', 0x9004: 'DateTimeDigitized', 0x9010: 'OffsetTime',
		0x829a: 'ExposureTime', 0x829d: 'FNumber', 0x8827: 'ISOSpeedRatings', 0x920a: 'FocalLength',
		0xa002: 'PixelXDimension', 0xa003: 'PixelYDimension', 0xa430: 'CameraOwnerName',
		0xa431: 'BodySerialNumber', 0xa433: 'LensMake', 0xa434: 'LensModel', 0xa420: 'ImageUniqueID',
	},
	gps: {
		0x0001: 'GPSLatitudeRef', 0x0002: 'GPSLatitude', 0x0003: 'GPSLongitudeRef', 0x0004: 'GPSLongitude',
		0x0005: 'GPSAltitudeRef', 0x0006: 'GPSAltitude', 0x0007: 'GPSTimeStamp', 0x0011: 'GPSImgDirection',
		0x001d: 'GPSDateStamp',
	},
};

export function detectFormat(u8) {
	const ascii = (start, len) => String.fromCharCode(...u8.subarray(start, start + len));
	if (u8[0] === 0xff && u8[1] === 0xd8) return 'jpeg';
	if (u8[0] === 0x89 && ascii(1, 3) === 'PNG') return 'png';
	if (ascii(0, 4) === 'RIFF' && ascii(8, 4) === 'WEBP') return 'webp';
	if (ascii(0, 3) === 'GIF') return 'gif';
	if (ascii(4, 4) === 'ftyp') {
		const brands = ascii(8, Math.min(24, u8.length - 8));
		if (/avif|avis/.test(brands)) return 'avif';
		if (/heic|heix|hevc|heim|heis|mif1|msf1/.test(brands)) return 'heic';
	}
	return 'unknown';
}

function u16(u8, pos, le) {
	return le ? u8[pos] | (u8[pos + 1] << 8) : (u8[pos] << 8) | u8[pos + 1];
}
function u32(u8, pos, le) {
	return le
		? (u8[pos] | (u8[pos + 1] << 8) | (u8[pos + 2] << 16) | (u8[pos + 3] << 24)) >>> 0
		: ((u8[pos] << 24) | (u8[pos + 1] << 16) | (u8[pos + 2] << 8) | u8[pos + 3]) >>> 0;
}

// Parses a TIFF structure (the payload of an Exif block). Offsets inside TIFF
// are relative to its start, so work on a subarray.
export function parseTiff(tiff) {
	if (tiff.length < 8) return null;
	const order = String.fromCharCode(tiff[0], tiff[1]);
	if (order !== 'II' && order !== 'MM') return null;
	const le = order === 'II';
	if (u16(tiff, 2, le) !== 42) return null;

	const visited = new Set();
	const readValue = (type, count, valuePos) => {
		const size = TYPE_SIZE[type] || 0;
		if (!size || valuePos + size * count > tiff.length) return undefined;
		if (type === 2) {
			let s = '';
			for (let i = 0; i < count; i++) {
				const c = tiff[valuePos + i];
				if (c === 0) break;
				s += String.fromCharCode(c);
			}
			// ASCII tags are often UTF-8 in practice.
			try {
				return decodeURIComponent(escape(s)).trim();
			} catch (e) {
				return s.trim();
			}
		}
		const out = [];
		for (let i = 0; i < count && i < 64; i++) {
			const p = valuePos + i * size;
			if (type === 1 || type === 7) out.push(tiff[p]);
			else if (type === 3) out.push(u16(tiff, p, le));
			else if (type === 4) out.push(u32(tiff, p, le));
			else if (type === 9) out.push(u32(tiff, p, le) | 0);
			else if (type === 5) out.push([u32(tiff, p, le), u32(tiff, p + 4, le)]);
			else if (type === 10) out.push([u32(tiff, p, le) | 0, u32(tiff, p + 4, le) | 0]);
			else return undefined;
		}
		if (type === 7) return out; // raw bytes
		return count === 1 ? out[0] : out;
	};

	const readIfd = (offset) => {
		const tags = new Map();
		if (!offset || offset + 2 > tiff.length || visited.has(offset)) return tags;
		visited.add(offset);
		const n = u16(tiff, offset, le);
		for (let i = 0; i < n; i++) {
			const e = offset + 2 + i * 12;
			if (e + 12 > tiff.length) break;
			const tag = u16(tiff, e, le);
			const type = u16(tiff, e + 2, le);
			const count = u32(tiff, e + 4, le);
			const size = (TYPE_SIZE[type] || 0) * count;
			const valuePos = size <= 4 ? e + 8 : u32(tiff, e + 8, le);
			const value = readValue(type, count, valuePos);
			if (value !== undefined) tags.set(tag, value);
		}
		return tags;
	};

	const ifd0 = readIfd(u32(tiff, 4, le));
	const exif = readIfd(ifd0.get(0x8769));
	const gps = readIfd(ifd0.get(0x8825));
	return { ifd0, exif, gps, littleEndian: le };
}

const ratio = (r) => (Array.isArray(r) && r[1] ? r[0] / r[1] : NaN);

export function gpsToDecimal(gps) {
	if (!gps || !gps.has(0x0002) || !gps.has(0x0004)) return null;
	const dms = (v) => {
		const parts = Array.isArray(v[0]) ? v : [v];
		return ratio(parts[0]) + (ratio(parts[1]) || 0) / 60 + (ratio(parts[2]) || 0) / 3600;
	};
	let lat = dms(gps.get(0x0002));
	let lon = dms(gps.get(0x0004));
	if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
	if (gps.get(0x0001) === 'S') lat = -lat;
	if (gps.get(0x0003) === 'W') lon = -lon;
	let alt = gps.has(0x0006) ? ratio(gps.get(0x0006)) : null;
	if (alt != null && gps.get(0x0005) === 1) alt = -alt;
	return { lat, lon, alt: Number.isFinite(alt) ? alt : null };
}

const EXIF_HEADER = [0x45, 0x78, 0x69, 0x66, 0, 0]; // "Exif\0\0"
const startsWith = (u8, pos, bytes) => bytes.every((b, i) => u8[pos + i] === b);
const asciiAt = (u8, pos, len) => String.fromCharCode(...u8.subarray(pos, pos + len));

// Walks JPEG segments up to the primary image's EOI.
// Yields { marker, start, end, dataStart } where [start, end) covers the
// whole segment including entropy-coded data after SOS.
export function jpegSegments(u8) {
	const segments = [];
	let pos = 2;
	while (pos + 2 <= u8.length) {
		if (u8[pos] !== 0xff) break; // corrupt
		const marker = u8[pos + 1];
		if (marker === 0xff) { pos++; continue; } // fill byte
		if (marker === 0xd9) { segments.push({ marker, start: pos, end: pos + 2, dataStart: pos + 2 }); break; }
		if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { pos += 2; continue; }
		if (pos + 4 > u8.length) break;
		const len = u16(u8, pos + 2, false);
		let end = pos + 2 + len;
		if (marker === 0xda) {
			// Skip entropy-coded data: stop at a marker that is not stuffing or RSTn.
			while (end + 1 < u8.length) {
				if (u8[end] === 0xff && u8[end + 1] !== 0 && !(u8[end + 1] >= 0xd0 && u8[end + 1] <= 0xd7)) break;
				end++;
			}
		}
		if (end > u8.length) end = u8.length;
		segments.push({ marker, start: pos, end, dataStart: pos + 4 });
		pos = end;
	}
	return segments;
}

function riffChunks(u8) {
	const chunks = [];
	let pos = 12;
	while (pos + 8 <= u8.length) {
		const id = asciiAt(u8, pos, 4);
		const size = u32(u8, pos + 4, true);
		chunks.push({ id, start: pos, dataStart: pos + 8, end: Math.min(u8.length, pos + 8 + size + (size & 1)) });
		pos += 8 + size + (size & 1);
	}
	return chunks;
}

function pngChunks(u8) {
	const chunks = [];
	let pos = 8;
	while (pos + 12 <= u8.length) {
		const len = u32(u8, pos, false);
		const type = asciiAt(u8, pos + 4, 4);
		chunks.push({ type, start: pos, dataStart: pos + 8, end: pos + 12 + len });
		pos += 12 + len;
		if (type === 'IEND') break;
	}
	return chunks;
}

const PNG_META_CHUNKS = new Set(['eXIf', 'tEXt', 'zTXt', 'iTXt', 'tIME']);

// Returns what metadata a file carries. `found` lists human-readable blocks.
export function readMetadata(u8) {
	const format = detectFormat(u8);
	const result = { format, tiff: null, found: [] };
	const takeTiff = (tiff) => {
		if (!result.tiff) result.tiff = parseTiff(tiff);
	};

	if (format === 'jpeg') {
		for (const seg of jpegSegments(u8)) {
			const d = seg.dataStart;
			if (seg.marker === 0xe1 && startsWith(u8, d, EXIF_HEADER)) {
				result.found.push('EXIF (APP1)');
				takeTiff(u8.subarray(d + 6, seg.end));
			} else if (seg.marker === 0xe1 && asciiAt(u8, d, 4) === 'http') {
				result.found.push('XMP (APP1)');
			} else if (seg.marker === 0xed) {
				result.found.push('IPTC/Photoshop (APP13)');
			} else if (seg.marker === 0xfe) {
				result.found.push('주석 (COM)');
			} else if (seg.marker === 0xe2 && asciiAt(u8, d, 11) === 'ICC_PROFILE') {
				if (!result.found.includes('ICC 색상 프로파일 (APP2)')) result.found.push('ICC 색상 프로파일 (APP2)');
			} else if (seg.marker === 0xe2 && asciiAt(u8, d, 3) === 'MPF') {
				result.found.push('MPF 보조 이미지 (APP2)');
			}
		}
	} else if (format === 'png') {
		for (const chunk of pngChunks(u8)) {
			if (chunk.type === 'eXIf') {
				result.found.push('EXIF (eXIf)');
				takeTiff(u8.subarray(chunk.dataStart, chunk.end - 4));
			} else if (PNG_META_CHUNKS.has(chunk.type)) {
				result.found.push(`텍스트/시간 정보 (${chunk.type})`);
			}
		}
	} else if (format === 'webp') {
		for (const chunk of riffChunks(u8)) {
			if (chunk.id === 'EXIF') {
				result.found.push('EXIF');
				let start = chunk.dataStart;
				if (startsWith(u8, start, EXIF_HEADER)) start += 6;
				takeTiff(u8.subarray(start, chunk.end));
			} else if (chunk.id === 'XMP ') {
				result.found.push('XMP');
			}
		}
	}
	result.gps = result.tiff ? gpsToDecimal(result.tiff.gps) : null;
	result.hasGpsIfd = Boolean(result.tiff && result.tiff.gps.size);
	result.orientation = result.tiff ? result.tiff.ifd0.get(0x0112) || 1 : 1;
	return result;
}

// Tiny APP1 segment holding only IFD0 Orientation, so a lossless strip does
// not leave sideways photos behind.
export function orientationApp1(orientation) {
	const tiff = [0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, orientation, 0, 0, 0, 0, 0, 0];
	const payload = EXIF_HEADER.concat(tiff);
	const len = payload.length + 2;
	return new Uint8Array([0xff, 0xe1, len >> 8, len & 0xff, ...payload]);
}

// Lossless JPEG strip: drops APP1 (EXIF/XMP), APP13 (IPTC), COM and MPF, and
// anything after the primary image's EOI. Image data is copied byte for byte.
export function stripJpeg(u8, { keepOrientation = true } = {}) {
	const meta = readMetadata(u8);
	const parts = [u8.subarray(0, 2)];
	let insertedOrientation = !(keepOrientation && meta.orientation > 1 && meta.orientation <= 8);
	let sawEoi = false;
	for (const seg of jpegSegments(u8)) {
		const m = seg.marker;
		const isMpf = m === 0xe2 && asciiAt(u8, seg.dataStart, 3) === 'MPF';
		if (m === 0xe1 || m === 0xed || m === 0xfe || isMpf) continue;
		const isApp0 = m === 0xe0;
		if (!insertedOrientation && !isApp0) {
			parts.push(orientationApp1(meta.orientation));
			insertedOrientation = true;
		}
		parts.push(u8.subarray(seg.start, seg.end));
		if (m === 0xd9) sawEoi = true;
	}
	if (!sawEoi) throw new Error('JPEG 구조를 끝까지 읽지 못했습니다. 손상된 파일일 수 있습니다.');
	return concat(parts);
}

// Lossless PNG strip: drops eXIf, tEXt, zTXt, iTXt and tIME chunks.
export function stripPng(u8) {
	const parts = [u8.subarray(0, 8)];
	for (const chunk of pngChunks(u8)) {
		if (!PNG_META_CHUNKS.has(chunk.type)) parts.push(u8.subarray(chunk.start, chunk.end));
	}
	return concat(parts);
}

function concat(parts) {
	const total = parts.reduce((sum, p) => sum + p.length, 0);
	const out = new Uint8Array(total);
	let pos = 0;
	for (const p of parts) {
		out.set(p, pos);
		pos += p.length;
	}
	return out;
}
