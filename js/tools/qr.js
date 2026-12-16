import qrcode from './vendor/qrcode-generator-2.0.4.esm.js';
import { canvasToBlob, decodeImage, downloadBlob, el, releaseImage, setupFilePicker } from './file-common.js';
import { emailPayload, telPayload, urlPayload, vcardPayload, wifiPayload } from './qr-payload.js';

// The library's default byte conversion keeps only the low 8 bits of each
// UTF-16 unit; encode as UTF-8 so Korean text survives.
qrcode.stringToBytes = (s) => Array.from(new TextEncoder().encode(s));

const $ = (id) => document.getElementById(id);
const MARGIN = 4; // quiet zone in modules
const canvas = $('qr-canvas');
const info = $('qr-info');
const typeSelect = $('qr-type');
const pngBtn = $('qr-png');
const svgBtn = $('qr-svg');

let current = null; // { qr, payload }

function payload() {
	const v = (id) => $(id).value;
	switch (typeSelect.value) {
		case 'url': return v('qr-url').trim() ? urlPayload(v('qr-url')) : '';
		case 'text': return v('qr-text');
		case 'wifi': return v('qr-wifi-ssid') ? wifiPayload({ ssid: v('qr-wifi-ssid'), password: v('qr-wifi-pass'), auth: v('qr-wifi-auth'), hidden: $('qr-wifi-hidden').checked }) : '';
		case 'vcard': {
			const data = { lastName: v('qr-vc-last').trim(), firstName: v('qr-vc-first').trim(), phone: v('qr-vc-phone').trim(), email: v('qr-vc-email').trim(), org: v('qr-vc-org').trim(), title: v('qr-vc-title').trim(), url: v('qr-vc-url').trim() };
			return Object.values(data).some(Boolean) ? vcardPayload(data) : '';
		}
		case 'email': return v('qr-mail-to').trim() ? emailPayload({ to: v('qr-mail-to'), subject: v('qr-mail-subject'), body: v('qr-mail-body') }) : '';
		case 'tel': return v('qr-tel').replace(/[^\d+]/g, '') ? telPayload(v('qr-tel')) : '';
		default: return '';
	}
}

function luminance(hex) {
	const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
		.map((x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));
	return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}

function colorWarning(fg, bg) {
	const lf = luminance(fg);
	const lb = luminance(bg);
	if (lf > lb) return '전경색이 배경색보다 밝습니다. 반전된 QR은 읽지 못하는 스캐너가 많습니다.';
	if ((lb + 0.05) / (lf + 0.05) < 4) return '전경색과 배경색의 대비가 낮아 인식이 잘 안 될 수 있습니다.';
	return '';
}

function drawTo(target, qr, size, fg, bg) {
	const n = qr.getModuleCount();
	const total = n + MARGIN * 2;
	const cell = Math.max(1, Math.floor(size / total));
	const offset = Math.floor((size - cell * total) / 2) + MARGIN * cell;
	target.width = target.height = Math.max(size, cell * total);
	const ctx = target.getContext('2d');
	ctx.fillStyle = bg;
	ctx.fillRect(0, 0, target.width, target.height);
	ctx.fillStyle = fg;
	for (let r = 0; r < n; r++) {
		for (let c = 0; c < n; c++) {
			if (qr.isDark(r, c)) ctx.fillRect(offset + c * cell, offset + r * cell, cell, cell);
		}
	}
}

function render() {
	const text = payload();
	const fg = $('qr-fg').value;
	const bg = $('qr-bg').value;
	current = null;
	pngBtn.disabled = svgBtn.disabled = true;
	if (!text) {
		canvas.width = canvas.height = 0;
		info.textContent = '내용을 입력하면 QR 코드가 나타납니다.';
		info.className = 'tool-muted';
		return;
	}
	let qr;
	try {
		qr = qrcode(0, $('qr-ec').value);
		qr.addData(text, 'Byte');
		qr.make();
	} catch (e) {
		canvas.width = canvas.height = 0;
		info.textContent = '내용이 너무 길어서 QR 코드 하나에 담을 수 없습니다. 내용을 줄이거나 오류 정정 수준을 낮춰 보세요.';
		info.className = 'tool-error';
		return;
	}
	const size = Math.min(4096, Math.max(64, parseInt($('qr-size').value, 10) || 512));
	drawTo(canvas, qr, size, fg, bg);
	canvas.style.width = Math.min(size, 320) + 'px';
	const bytes = new TextEncoder().encode(text).length;
	const warning = colorWarning(fg, bg);
	info.textContent = `${qr.getModuleCount()}×${qr.getModuleCount()} 모듈 · ${bytes}바이트${warning ? ' · ' + warning : ''}`;
	info.className = warning ? 'tool-error' : 'tool-muted';
	current = { qr, fg, bg };
	pngBtn.disabled = svgBtn.disabled = false;
}

function svgString({ qr, fg, bg }) {
	const n = qr.getModuleCount();
	const total = n + MARGIN * 2;
	let d = '';
	for (let r = 0; r < n; r++) {
		for (let c = 0; c < n; c++) {
			if (qr.isDark(r, c)) d += `M${c + MARGIN} ${r + MARGIN}h1v1h-1z`;
		}
	}
	return `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" width="${total * 8}" height="${total * 8}" shape-rendering="crispEdges"><rect width="100%" height="100%" fill="${bg}"/><path d="${d}" fill="${fg}"/></svg>\n`;
}

function fileStem() {
	return `qr-${typeSelect.value}`;
}

pngBtn.addEventListener('click', async () => {
	if (!current) return;
	downloadBlob(await canvasToBlob(canvas, 'image/png'), `${fileStem()}.png`);
});
svgBtn.addEventListener('click', () => {
	if (!current) return;
	downloadBlob(new Blob([svgString(current)], { type: 'image/svg+xml' }), `${fileStem()}.svg`);
});

typeSelect.addEventListener('change', () => {
	for (const section of document.querySelectorAll('#qr-make [data-type]')) {
		section.hidden = section.dataset.type !== typeSelect.value;
	}
	render();
});
$('qr-make').addEventListener('input', render);
$('qr-make').addEventListener('change', render);

// --- Tabs ---
function showTab(name) {
	const make = name === 'make';
	$('qr-make').hidden = !make;
	$('qr-read').hidden = make;
	$('qr-tab-make').setAttribute('aria-selected', String(make));
	$('qr-tab-read').setAttribute('aria-selected', String(!make));
	$('qr-tab-make').classList.toggle('tool-btn--ghost', !make);
	$('qr-tab-read').classList.toggle('tool-btn--ghost', make);
}
$('qr-tab-make').addEventListener('click', () => showTab('make'));
$('qr-tab-read').addEventListener('click', () => showTab('read'));

// --- Reading via BarcodeDetector (feature-detected) ---
const readResult = $('qr-read-result');
let detector = null;

async function initDetector() {
	const support = $('qr-read-support');
	try {
		if ('BarcodeDetector' in window) {
			const formats = await window.BarcodeDetector.getSupportedFormats();
			if (formats.includes('qr_code')) {
				detector = new window.BarcodeDetector({ formats: ['qr_code'] });
				support.textContent = '이 브라우저의 내장 BarcodeDetector로 읽습니다. 이미지는 업로드되지 않습니다.';
				return;
			}
		}
	} catch (e) {
		// fall through to the unsupported message
	}
	support.textContent = '이 브라우저는 BarcodeDetector API를 지원하지 않아 QR 읽기를 쓸 수 없습니다. Android의 Chrome 등 일부 Chromium 계열 브라우저에서만 동작합니다.';
	support.className = 'tool-error';
	$('qr-pick').disabled = true;
}

async function readFile(file) {
	if (!detector) return;
	let source;
	try {
		source = await decodeImage(file);
		const codes = await detector.detect(source);
		if (!codes.length) {
			readResult.replaceChildren(el('p', { className: 'tool-error', text: 'QR 코드를 찾지 못했습니다. 더 선명하거나 QR이 크게 찍힌 이미지로 시도해 보세요.' }));
			return;
		}
		readResult.replaceChildren(...codes.map((code, i) => el('div', {}, [
			el('label', { text: codes.length > 1 ? `QR ${i + 1}` : '읽은 내용' }),
			el('div', { className: 'tool-output', text: code.rawValue }),
		])));
	} catch (e) {
		readResult.replaceChildren(el('p', { className: 'tool-error', text: '이미지를 읽지 못했습니다.' }));
	} finally {
		releaseImage(source);
	}
}

setupFilePicker({
	zone: $('qr-drop'),
	input: $('qr-input'),
	button: $('qr-pick'),
	paste: true,
	accept: (file) => file.type.startsWith('image/'),
	onFiles: (files) => { if (!$('qr-read').hidden) readFile(files[0]); },
});

initDetector();
render();
