import {
	baseName, canvasToBlob, decodeImage, downloadBlob, el, formatBytes, imageSize, releaseImage, setupFilePicker,
} from './file-common.js';
import { TAG_NAMES, readMetadata, stripJpeg, stripPng } from './exif-parse.js';

const $ = (id) => document.getElementById(id);
const result = $('exif-result');
const actions = $('exif-actions');
const output = $('exif-output');
const quality = $('exif-quality');

const LABELS = {
	Make: '제조사', Model: '기기', Orientation: '회전(Orientation)', Software: '소프트웨어', DateTime: '수정 시각',
	Artist: '작성자', Copyright: '저작권', ImageDescription: '설명', DateTimeOriginal: '촬영 시각',
	DateTimeDigitized: '디지털화 시각', OffsetTime: '시간대', ExposureTime: '노출 시간', FNumber: '조리개',
	ISOSpeedRatings: 'ISO', FocalLength: '초점 거리', PixelXDimension: '가로(px)', PixelYDimension: '세로(px)',
	CameraOwnerName: '카메라 소유자', BodySerialNumber: '본체 일련번호', LensMake: '렌즈 제조사',
	LensModel: '렌즈', ImageUniqueID: '이미지 고유 ID', GPSAltitude: '고도', GPSTimeStamp: 'GPS 시각(UTC)',
	GPSDateStamp: 'GPS 날짜', GPSImgDirection: '촬영 방향',
};
const ORIENTATION = { 1: '정상', 3: '180° 회전', 6: '90° 시계 방향', 8: '90° 반시계 방향', 2: '좌우 반전', 4: '상하 반전', 5: '반전+회전', 7: '반전+회전' };
const SKIP = new Set(['GPSLatitudeRef', 'GPSLatitude', 'GPSLongitudeRef', 'GPSLongitude', 'GPSAltitudeRef']);
const MIME = { jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };

let current = null; // { file, bytes, meta }

const ratio = (r) => (Array.isArray(r) && r[1] ? r[0] / r[1] : NaN);
const round = (n, d = 2) => String(Math.round(n * 10 ** d) / 10 ** d);

function formatValue(name, value) {
	switch (name) {
		case 'ExposureTime': {
			const s = ratio(value);
			return s >= 1 ? `${round(s)}초` : `1/${Math.round(1 / s)}초`;
		}
		case 'FNumber': return `f/${round(ratio(value), 1)}`;
		case 'FocalLength': return `${round(ratio(value), 1)}mm`;
		case 'GPSAltitude': return `${round(ratio(value), 1)}m`;
		case 'GPSImgDirection': return `${round(ratio(value), 1)}°`;
		case 'GPSTimeStamp': return Array.isArray(value) ? value.map((r) => String(Math.floor(ratio(r))).padStart(2, '0')).join(':') : '';
		case 'Orientation': return `${value} (${ORIENTATION[value] || '알 수 없음'})`;
		default:
			if (Array.isArray(value)) return value.map((v) => (Array.isArray(v) ? round(ratio(v)) : v)).join(', ');
			return String(value);
	}
}

function tagRows(tiff) {
	const rows = [];
	for (const group of ['ifd0', 'exif', 'gps']) {
		for (const [tag, value] of tiff[group]) {
			const name = TAG_NAMES[group][tag];
			if (!name || SKIP.has(name)) continue;
			const text = formatValue(name, value);
			if (text) rows.push([LABELS[name] || name, text]);
		}
	}
	return rows;
}

function metaSummary(meta, { title }) {
	const box = el('div');
	box.append(el('h3', { text: title }));
	if (meta.gps) {
		const { lat, lon, alt } = meta.gps;
		box.append(el('div', { className: 'ft-warn' }, [
			el('strong', { text: 'GPS 위치 정보가 들어 있습니다. ' }),
			`위도 ${lat.toFixed(6)}, 경도 ${lon.toFixed(6)}${alt != null ? `, 고도 ${round(alt, 1)}m` : ''}. 이 사진을 그대로 공유하면 촬영 장소가 함께 전달될 수 있습니다.`,
		]));
	} else if (meta.hasGpsIfd) {
		box.append(el('div', { className: 'ft-warn', text: 'GPS 블록은 있지만 좌표 값은 비어 있습니다.' }));
	}
	box.append(el('p', {}, [
		el('strong', { text: '들어 있는 메타데이터: ' }),
		meta.found.length ? meta.found.join(', ') : '없음',
	]));
	if (meta.tiff) {
		const rows = tagRows(meta.tiff);
		if (rows.length) {
			box.append(el('table', { className: 'tool-table' }, [
				el('tbody', {}, rows.map(([k, v]) => el('tr', {}, [el('th', { text: k }), el('td', { text: v })]))),
			]));
		}
	}
	return box;
}

async function loadFile(file) {
	resetOutput();
	const bytes = new Uint8Array(await file.arrayBuffer());
	const meta = readMetadata(bytes);
	current = { file, bytes, meta };
	const head = el('p', { className: 'tool-muted', text: `${file.name} · ${formatBytes(file.size)} · 형식 ${meta.format.toUpperCase()}` });

	if (meta.format === 'heic') {
		result.replaceChildren(head, el('div', { className: 'ft-warn' }, [
			el('strong', { text: 'HEIC 파일입니다. ' }),
			'이 도구는 HEIC 안의 메타데이터를 읽지 못하고, 대부분의 브라우저(Chrome, Firefox 등)는 HEIC 이미지를 열지 못합니다. Safari처럼 HEIC를 열 수 있는 브라우저라면 아래 "다시 인코딩해서 제거"로 메타데이터 없는 JPEG를 만들 수 있습니다.',
		]));
	} else if (meta.format === 'unknown' || meta.format === 'gif' || meta.format === 'avif') {
		result.replaceChildren(head, el('p', { text: '이 형식의 메타데이터는 읽지 않습니다. 다시 인코딩해서 메타데이터 없는 파일을 만들 수는 있습니다.' }));
	} else {
		result.replaceChildren(head, metaSummary(meta, { title: '검사 결과' }));
	}

	const losslessOk = meta.format === 'jpeg' || meta.format === 'png';
	$('exif-lossless').disabled = !losslessOk;
	$('exif-lossless-note').textContent = losslessOk
		? meta.format === 'jpeg'
			? '이미지 데이터를 그대로 두고 메타데이터 세그먼트만 지웁니다. 화질 변화 없음.'
			: '이미지 데이터를 그대로 두고 메타데이터 청크만 지웁니다.'
		: '무손실 제거는 JPEG와 PNG만 지원합니다.';
	const lossy = meta.format !== 'png';
	quality.disabled = !lossy;
	actions.hidden = false;
}

function showOutput(blob, name, method) {
	resetOutput();
	const url = URL.createObjectURL(blob);
	blob.arrayBuffer().then((buffer) => {
		const meta = readMetadata(new Uint8Array(buffer));
		const remaining = meta.found.length ? meta.found.join(', ') : '없음';
		const onlyOrientation = meta.tiff && meta.tiff.ifd0.size === 1 && meta.tiff.ifd0.has(0x0112) && !meta.tiff.exif.size && !meta.tiff.gps.size;
		const note = onlyOrientation ? ' (EXIF에는 회전 정보만 남김)' : '';
		output.replaceChildren(el('div', { className: 'ft-item' }, [
			el('img', { src: url, alt: '' }),
			el('div', { className: 'ft-item__body' }, [
				el('div', { className: 'ft-item__name', text: name }),
				el('div', { text: `${method} · ${formatBytes(current.file.size)} → ${formatBytes(blob.size)}` }),
				el('div', {}, [el('span', { className: meta.gps ? 'ft-bad' : 'ft-good', text: `남은 메타데이터: ${remaining}${note}` })]),
			]),
			el('div', { className: 'ft-item__actions' }, [
				el('button', { type: 'button', className: 'tool-btn ft-small', text: '받기', onclick: () => downloadBlob(blob, name) }),
			]),
		]));
		output.dataset.url = url;
	});
}

// Releases the previous preview URL before the output area is replaced.
function resetOutput() {
	if (output.dataset.url) URL.revokeObjectURL(output.dataset.url);
	delete output.dataset.url;
	output.replaceChildren();
}

function showError(message) {
	resetOutput();
	output.append(el('p', { className: 'tool-error', text: message }));
}

$('exif-lossless').addEventListener('click', () => {
	if (!current) return;
	try {
		const { meta, bytes, file } = current;
		const stripped = meta.format === 'jpeg' ? stripJpeg(bytes) : stripPng(bytes);
		const ext = meta.format === 'jpeg' ? 'jpg' : 'png';
		showOutput(new Blob([stripped], { type: MIME[meta.format] }), `${baseName(file.name)}_clean.${ext}`, '무손실 제거');
	} catch (e) {
		showError(e.message || '무손실 제거에 실패했습니다. 다시 인코딩해서 제거를 써 보세요.');
	}
});

$('exif-reencode').addEventListener('click', async () => {
	if (!current) return;
	let source;
	try {
		source = await decodeImage(current.file);
	} catch (e) {
		showError(current.meta.format === 'heic'
			? '이 브라우저는 HEIC 이미지를 열 수 없습니다. Safari에서 시도하거나, 휴대폰에서 JPEG로 변환해 주세요.'
			: '이 이미지를 열 수 없습니다.');
		return;
	}
	try {
		const { width, height } = imageSize(source);
		const canvas = document.createElement('canvas');
		canvas.width = width;
		canvas.height = height;
		const type = MIME[current.meta.format] || 'image/jpeg';
		const ctx = canvas.getContext('2d');
		if (type === 'image/jpeg') {
			ctx.fillStyle = '#ffffff';
			ctx.fillRect(0, 0, width, height);
		}
		ctx.drawImage(source, 0, 0);
		const blob = await canvasToBlob(canvas, type, Number(quality.value) / 100);
		canvas.width = canvas.height = 0;
		const ext = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }[blob.type] || 'png';
		showOutput(blob, `${baseName(current.file.name)}_clean.${ext}`, '다시 인코딩');
	} catch (e) {
		showError(e.message || '다시 인코딩에 실패했습니다.');
	} finally {
		releaseImage(source);
	}
});

quality.addEventListener('input', () => { $('exif-quality-value').textContent = quality.value; });

setupFilePicker({
	zone: $('exif-drop'),
	input: $('exif-input'),
	button: $('exif-pick'),
	paste: true,
	accept: (file) => file.type.startsWith('image/') || /\.(heic|heif)$/i.test(file.name),
	onFiles: (files) => loadFile(files[0]).catch(() => showError('파일을 읽지 못했습니다.')),
});
