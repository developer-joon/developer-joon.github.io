import {
	baseName, canEncode, canvasToBlob, decodeImage, downloadBlob, el, formatBytes,
	imageSize, releaseImage, setupFilePicker, uniqueNames,
} from './file-common.js';
import { zipStore } from './zip-store.js';

const $ = (id) => document.getElementById(id);
const EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/avif': 'avif' };

const formatSelect = $('image-format');
const quality = $('image-quality');
const runBtn = $('image-run');
const zipBtn = $('image-zip');
const clearBtn = $('image-clear');
const status = $('image-status');
const list = $('image-list');

// Each item: { file, row, result: { blob, name, url } | null }
let items = [];
let busy = false;

async function detectFormats() {
	const missing = [];
	for (const option of formatSelect.options) {
		if (option.value === 'image/jpeg' || option.value === 'image/png') continue;
		if (!(await canEncode(option.value))) {
			option.disabled = true;
			option.textContent += ' (이 브라우저 미지원)';
			missing.push(option.value === 'image/avif' ? 'AVIF' : 'WebP');
		}
	}
	if (missing.length) {
		$('image-format-note').textContent = `이 브라우저는 ${missing.join(', ')} 인코딩을 지원하지 않습니다. 다른 브라우저에서는 선택할 수 있습니다.`;
	}
}

function updateButtons() {
	runBtn.disabled = busy || items.length === 0;
	clearBtn.disabled = busy || items.length === 0;
	zipBtn.disabled = busy || !items.some((item) => item.result);
}

function clearResult(item) {
	if (item.result) URL.revokeObjectURL(item.result.url);
	item.result = null;
}

function renderItem(item) {
	const { file } = item;
	const info = el('div', { className: 'ft-item__body' }, [
		el('div', { className: 'ft-item__name', text: file.name }),
		el('div', { className: 'tool-muted', text: `원본 ${formatBytes(file.size)}` }),
	]);
	const actions = el('div', { className: 'ft-item__actions' });
	const children = [];
	if (item.result) {
		const { blob, url, name, width, height, srcWidth, srcHeight } = item.result;
		const saved = 1 - blob.size / file.size;
		children.push(el('img', { src: url, alt: '' }));
		info.append(el('div', {}, [
			`${srcWidth}×${srcHeight} → ${width}×${height} · ${formatBytes(file.size)} → ${formatBytes(blob.size)} `,
			saved >= 0
				? el('span', { className: 'ft-good', text: `${(saved * 100).toFixed(1)}% 줄어듦` })
				: el('span', { className: 'ft-bad', text: `${(-saved * 100).toFixed(1)}% 커짐` }),
		]));
		actions.append(el('button', {
			type: 'button', className: 'tool-btn ft-small', text: '받기',
			onclick: () => downloadBlob(blob, name),
		}));
	} else if (item.error) {
		info.append(el('div', { className: 'tool-error', text: item.error }));
	}
	actions.append(el('button', {
		type: 'button', className: 'tool-btn tool-btn--ghost ft-small', text: '빼기',
		onclick: () => {
			if (busy) return;
			clearResult(item);
			items = items.filter((x) => x !== item);
			item.row.remove();
			updateButtons();
		},
	}));
	children.push(info, actions);
	item.row.replaceChildren(...children);
}

function addFiles(files) {
	for (const file of files) {
		const item = { file, row: el('li', { className: 'ft-item' }), result: null, error: null };
		items.push(item);
		renderItem(item);
		list.append(item.row);
	}
	status.textContent = `${items.length}개 파일 대기 중. 설정을 고르고 변환하기를 누르세요.`;
	updateButtons();
}

function targetSize(width, height) {
	const maxW = parseInt($('image-max-w').value, 10) || Infinity;
	const maxH = parseInt($('image-max-h').value, 10) || Infinity;
	const scale = Math.min(1, maxW / width, maxH / height);
	return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

async function convert(item, type, q) {
	const source = await decodeImage(item.file);
	try {
		const src = imageSize(source);
		const { width, height } = targetSize(src.width, src.height);
		const canvas = document.createElement('canvas');
		canvas.width = width;
		canvas.height = height;
		const ctx = canvas.getContext('2d');
		if (type === 'image/jpeg') {
			ctx.fillStyle = '#ffffff';
			ctx.fillRect(0, 0, width, height);
		}
		ctx.imageSmoothingQuality = 'high';
		ctx.drawImage(source, 0, 0, width, height);
		const blob = await canvasToBlob(canvas, type, q);
		canvas.width = canvas.height = 0; // free the backing store early
		return {
			blob, width, height, srcWidth: src.width, srcHeight: src.height,
			name: `${baseName(item.file.name)}.${EXT[type]}`, url: URL.createObjectURL(blob),
		};
	} finally {
		releaseImage(source);
	}
}

async function runAll() {
	busy = true;
	updateButtons();
	const type = formatSelect.value;
	const q = Number(quality.value) / 100;
	let done = 0;
	for (const item of items) {
		status.textContent = `변환 중… ${done + 1} / ${items.length}`;
		clearResult(item);
		item.error = null;
		try {
			item.result = await convert(item, type, q);
		} catch (e) {
			item.error = '이 파일을 열 수 없습니다. 브라우저가 지원하지 않는 형식이거나 손상된 파일일 수 있습니다.';
		}
		renderItem(item);
		done++;
	}
	const ok = items.filter((item) => item.result);
	const before = ok.reduce((sum, item) => sum + item.file.size, 0);
	const after = ok.reduce((sum, item) => sum + item.result.blob.size, 0);
	status.textContent = ok.length
		? `완료: ${ok.length}개, 합계 ${formatBytes(before)} → ${formatBytes(after)}`
		: '변환된 파일이 없습니다.';
	busy = false;
	updateButtons();
}

async function downloadZip() {
	const ok = items.filter((item) => item.result);
	const names = uniqueNames(ok.map((item) => item.result.name));
	const files = [];
	for (let i = 0; i < ok.length; i++) {
		files.push({ name: names[i], data: new Uint8Array(await ok[i].result.blob.arrayBuffer()) });
	}
	downloadBlob(new Blob(zipStore(files), { type: 'application/zip' }), 'images.zip');
}

setupFilePicker({
	zone: $('image-drop'),
	input: $('image-input'),
	button: $('image-pick'),
	paste: true,
	accept: (file) => file.type.startsWith('image/') || /\.(heic|heif|avif)$/i.test(file.name),
	onFiles: (files) => { if (!busy) addFiles(files); },
});
quality.addEventListener('input', () => { $('image-quality-value').textContent = quality.value; });
formatSelect.addEventListener('change', () => { quality.disabled = formatSelect.value === 'image/png'; });
runBtn.addEventListener('click', runAll);
zipBtn.addEventListener('click', downloadZip);
clearBtn.addEventListener('click', () => {
	items.forEach(clearResult);
	items = [];
	list.replaceChildren();
	status.textContent = '';
	updateButtons();
});
detectFormats();
