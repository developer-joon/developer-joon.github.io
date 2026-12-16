// 이미지 배경 지우기: Transformers.js 배경 제거 모델을 브라우저 워커에서 돌린다.
// 고른 이미지는 이 기기 안에서만 처리하고 어떤 서버로도 업로드하지 않는다.
import { TF_CACHE, hasWebGPU, isModelCached, clearTfCache, formatBytes, errorText } from './ai-tf-common.js';

// 크기: Hugging Face 저장소의 ONNX 파일 크기(반올림). MODNet은 모델 설정상 항상 fp32 파일을 쓴다.
const MODELS = [
	{ id: 'Xenova/modnet', name: 'MODNet', gpu: '약 26MB', cpu: '약 26MB', note: '인물 사진(포트레이트)용. 가볍고 빠르다 · 추천', license: 'Apache 2.0' },
	{ id: 'onnx-community/ormbg-ONNX', name: 'ormbg (Open Remove Background)', gpu: '약 176MB', cpu: '약 44MB', note: '사람이 있는 사진에 맞춰 학습. 머리카락 등 경계가 더 나을 수 있다', license: 'Apache 2.0' }
];
const MAX_SIDE = 4096;

const $ = (id) => document.getElementById(id);
const els = {
	status: $('rb-status'),
	models: $('rb-models'),
	file: $('rb-file'),
	imageInfo: $('rb-image-info'),
	run: $('rb-run'),
	progress: $('rb-progress'),
	progressText: $('rb-progress-text'),
	compare: $('rb-compare'),
	before: $('rb-before'),
	after: $('rb-after'),
	slider: $('rb-slider'),
	bgMode: $('rb-bg-mode'),
	bgColor: $('rb-bg-color'),
	bgImage: $('rb-bg-image'),
	download: $('rb-download'),
	clearCache: $('rb-clear-cache'),
	storage: $('rb-storage'),
	error: $('rb-error')
};

let device = 'wasm';
let worker = null;
let loadedKey = '';
let busy = false;
let source = null; // { blob, name, url }
let cutout = null; // 배경이 투명한 결과 캔버스
let bgBitmap = null;
let pendingReject = null;
const rows = [];

function showError(text) {
	els.error.textContent = text || '';
	els.error.hidden = !text;
}

function updateButtons() {
	els.run.disabled = busy || !source;
	els.file.disabled = busy;
	els.download.disabled = busy || !cutout;
	els.clearCache.disabled = busy;
	els.bgColor.hidden = els.bgMode.value !== 'color';
	els.bgImage.hidden = els.bgMode.value !== 'image';
}

function selectedModel() {
	const checked = els.models.querySelector('input:checked');
	return checked ? MODELS[Number(checked.value)] : MODELS[0];
}

function renderModels() {
	els.models.textContent = '';
	rows.length = 0;
	MODELS.forEach((m, i) => {
		const label = document.createElement('label');
		label.className = 'ai-model';
		const radio = document.createElement('input');
		radio.type = 'radio';
		radio.name = 'rb-model';
		radio.value = String(i);
		if (i === 0) radio.checked = true;
		const body = document.createElement('span');
		body.className = 'ai-model__body';
		const title = document.createElement('strong');
		title.textContent = m.name;
		const badge = document.createElement('span');
		badge.className = 'ai-badge';
		badge.textContent = '캐시됨';
		badge.hidden = true;
		title.appendChild(badge);
		const meta = document.createElement('span');
		meta.className = 'ai-model__meta';
		meta.textContent = '다운로드 ' + (device === 'webgpu' ? m.gpu : m.cpu) + ' · ' + m.note;
		const lic = document.createElement('span');
		lic.className = 'ai-model__meta';
		lic.textContent = '라이선스: ' + m.license + ' · ' + m.id;
		body.append(title, meta, lic);
		label.append(radio, body);
		els.models.appendChild(label);
		rows.push({ model: m, badge });
	});
}

async function refreshCache() {
	for (const r of rows) r.badge.hidden = !(await isModelCached(r.model.id));
	if (navigator.storage && navigator.storage.estimate) {
		try {
			const est = await navigator.storage.estimate();
			els.storage.textContent = '이 사이트가 쓰는 저장 공간: 약 ' + formatBytes(est.usage) + ' / 허용 한도 약 ' + formatBytes(est.quota);
		} catch (e) { /* ignore */ }
	}
}

// ---- 입력 이미지 ----

function loadImage(url) {
	return new Promise((resolve, reject) => {
		const img = new Image();
		img.onload = () => resolve(img);
		img.onerror = () => reject(new Error('이미지를 읽지 못했습니다.'));
		img.src = url;
	});
}

function canvasToBlob(canvas, type) {
	return new Promise((resolve) => canvas.toBlob(resolve, type));
}

async function setSource(file) {
	showError('');
	cutout = null;
	els.compare.hidden = true;
	els.slider.hidden = true;
	if (source) URL.revokeObjectURL(source.url);
	source = null;
	updateButtons();
	try {
		let blob = file;
		let url = URL.createObjectURL(file);
		const img = await loadImage(url);
		let w = img.naturalWidth;
		let h = img.naturalHeight;
		let info = file.name + ' · ' + w + '×' + h;
		// 너무 큰 이미지는 메모리를 아끼려고 긴 변을 4096px로 줄여서 처리한다.
		if (Math.max(w, h) > MAX_SIDE) {
			const scale = MAX_SIDE / Math.max(w, h);
			w = Math.round(w * scale);
			h = Math.round(h * scale);
			const c = document.createElement('canvas');
			c.width = w;
			c.height = h;
			c.getContext('2d').drawImage(img, 0, 0, w, h);
			blob = await canvasToBlob(c, 'image/png');
			URL.revokeObjectURL(url);
			url = URL.createObjectURL(blob);
			info += ' → ' + w + '×' + h + '로 줄여 처리';
		}
		source = { blob, name: file.name, url };
		els.before.src = url;
		els.imageInfo.textContent = info;
	} catch (e) {
		els.imageInfo.textContent = '';
		showError(errorText(e) + ' JPG, PNG, WebP 같은 형식으로 시도해 주세요.');
	}
	updateButtons();
}

// ---- 워커 ----

function getWorker() {
	if (worker) return worker;
	worker = new Worker(new URL('./remove-bg-worker.js', import.meta.url), { type: 'module' });
	worker.addEventListener('error', (e) => {
		busy = false;
		els.progress.hidden = true;
		showError('워커에서 오류가 났습니다' + (e && e.message ? ': ' + e.message : '') + '. 이미지를 줄이거나 MODNet을 골라 보세요.');
		killWorker();
		updateButtons();
	});
	return worker;
}

function killWorker() {
	if (worker) worker.terminate();
	worker = null;
	loadedKey = '';
	if (pendingReject) pendingReject(new Error('중지됨'));
	pendingReject = null;
}

function ask(msg) {
	return new Promise((resolve, reject) => {
		const w = getWorker();
		pendingReject = reject;
		const onMessage = (event) => {
			const data = event.data || {};
			if (data.type === 'progress') {
				els.progress.hidden = false;
				els.progress.value = Math.round(data.progress || 0);
				els.progressText.textContent = '모델 내려받는 중 ' + formatBytes(data.loaded) + ' / ' + formatBytes(data.total) + ' (이미 받은 파일은 캐시에서 읽음)';
			} else if (data.type === 'fallback') {
				device = 'wasm';
				els.status.className = 'ai-status ai-status--warn';
				els.status.textContent = 'WebGPU로 모델을 열지 못해 WASM(CPU)으로 실행합니다. 더 느릴 수 있습니다.';
			} else if (data.type === 'ready' || data.type === 'result' || data.type === 'error') {
				w.removeEventListener('message', onMessage);
				pendingReject = null;
				if (data.type === 'error') reject(new Error(data.message));
				else resolve(data);
			}
		};
		w.addEventListener('message', onMessage);
		w.postMessage(msg);
	});
}

async function run() {
	if (!source || busy) return;
	showError('');
	busy = true;
	updateButtons();
	const m = selectedModel();
	try {
		if (loadedKey !== m.id + '|' + device) {
			els.progress.hidden = false;
			els.progress.value = 0;
			els.progressText.textContent = m.name + ' 준비 중…';
			const ready = await ask({ type: 'load', model: m.id, device });
			loadedKey = m.id + '|' + ready.device;
			refreshCache();
		}
		els.progress.hidden = true;
		els.progressText.textContent = '배경을 지우는 중… (' + (device === 'webgpu' ? 'WebGPU' : 'WASM') + ')';
		const res = await ask({ type: 'run', image: source.blob });
		const c = document.createElement('canvas');
		c.width = res.width;
		c.height = res.height;
		c.getContext('2d').putImageData(new ImageData(res.data, res.width, res.height), 0, 0);
		cutout = c;
		render();
		els.compare.hidden = false;
		els.slider.hidden = false;
		els.progressText.textContent = '완료. 슬라이더를 움직여 원본과 비교해 보세요.';
	} catch (e) {
		if (busy) showError('배경 지우기 중 오류: ' + errorText(e));
	} finally {
		busy = false;
		els.progress.hidden = true;
		updateButtons();
	}
}

// ---- 결과 합성 ----

function drawCover(ctx, img, w, h) {
	const scale = Math.max(w / img.width, h / img.height);
	const dw = img.width * scale;
	const dh = img.height * scale;
	ctx.drawImage(img, (w - dw) / 2, (h - dh) / 2, dw, dh);
}

function render() {
	if (!cutout) return;
	const canvas = els.after;
	canvas.width = cutout.width;
	canvas.height = cutout.height;
	const ctx = canvas.getContext('2d');
	ctx.clearRect(0, 0, canvas.width, canvas.height);
	if (els.bgMode.value === 'color') {
		ctx.fillStyle = els.bgColor.value;
		ctx.fillRect(0, 0, canvas.width, canvas.height);
	} else if (els.bgMode.value === 'image' && bgBitmap) {
		drawCover(ctx, bgBitmap, canvas.width, canvas.height);
	}
	ctx.drawImage(cutout, 0, 0);
	updateSlider();
}

function updateSlider() {
	// 슬라이더 왼쪽은 결과, 오른쪽은 원본.
	const pos = Number(els.slider.value);
	els.after.style.clipPath = 'inset(0 ' + (100 - pos) + '% 0 0)';
}

async function setBgImage() {
	const f = els.bgImage.files && els.bgImage.files[0];
	if (!f) return;
	try {
		bgBitmap = await createImageBitmap(f);
		render();
	} catch (e) {
		showError('배경 이미지를 읽지 못했습니다.');
	}
}

async function download() {
	if (!cutout) return;
	const blob = await canvasToBlob(els.after, 'image/png');
	if (!blob) return;
	const a = document.createElement('a');
	a.href = URL.createObjectURL(blob);
	a.download = (source ? source.name.replace(/\.[^.]+$/, '') : 'image') + '-nobg.png';
	document.body.appendChild(a);
	a.click();
	a.remove();
	setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

async function clearCache() {
	if (!window.confirm('Cache Storage의 "' + TF_CACHE + '"를 삭제할까요? 이 사이트의 Transformers.js 도구(음성 받아쓰기, 이미지 배경 지우기)가 받은 모델이 모두 지워지고, 다음에 쓸 때 다시 내려받습니다.')) return;
	killWorker();
	try {
		await clearTfCache();
		els.progressText.textContent = '모델 캐시를 삭제했습니다.';
	} catch (e) {
		showError('캐시 삭제 중 오류: ' + errorText(e));
	}
	refreshCache();
}

async function init() {
	els.file.addEventListener('change', () => {
		const f = els.file.files && els.file.files[0];
		if (f) setSource(f);
	});
	els.run.addEventListener('click', run);
	els.slider.addEventListener('input', updateSlider);
	els.bgMode.addEventListener('change', () => { updateButtons(); render(); });
	els.bgColor.addEventListener('input', render);
	els.bgImage.addEventListener('change', setBgImage);
	els.download.addEventListener('click', download);
	els.clearCache.addEventListener('click', clearCache);
	updateButtons();
	if (await hasWebGPU()) {
		device = 'webgpu';
		els.status.className = 'ai-status ai-status--ok';
		els.status.textContent = 'WebGPU 사용 가능 · GPU로 실행합니다.';
	} else {
		els.status.className = 'ai-status ai-status--warn';
		els.status.textContent = 'WebGPU를 쓸 수 없어 WASM(CPU)으로 실행합니다. 동작은 하지만 느립니다.';
	}
	renderModels();
	refreshCache();
}

init();
