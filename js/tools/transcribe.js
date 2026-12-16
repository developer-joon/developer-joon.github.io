// 음성 받아쓰기: Whisper(Transformers.js)를 브라우저 워커에서 돌려 오디오를 글로 옮긴다.
// 오디오 파일과 녹음은 이 기기 안에서만 처리하고 어떤 서버로도 업로드하지 않는다.
import { TF_CACHE, hasWebGPU, isModelCached, clearTfCache, formatBytes, errorText } from './ai-tf-common.js';
import { normalizeChunks, toTimestampedText, toSrt } from './transcribe-format.js';

// 크기: Hugging Face 저장소의 encoder_model + decoder_model_merged 파일 크기 합(반올림) + 토크나이저 등 약 3MB.
const MODELS = [
	{ id: 'onnx-community/whisper-tiny', name: 'Whisper tiny', gpu: '약 125MB', cpu: '약 45MB', note: '가장 빠르다. 한국어 정확도는 낮은 편' },
	{ id: 'onnx-community/whisper-base', name: 'Whisper base', gpu: '약 210MB', cpu: '약 80MB', note: '속도와 정확도의 절충 · 추천' },
	{ id: 'onnx-community/whisper-small', name: 'Whisper small', gpu: '약 590MB', cpu: '약 250MB', note: '한국어가 가장 낫지만 느리고 메모리를 많이 쓴다' }
];

const $ = (id) => document.getElementById(id);
const els = {
	status: $('tr-status'),
	models: $('tr-models'),
	language: $('tr-language'),
	file: $('tr-file'),
	record: $('tr-record'),
	recordTime: $('tr-record-time'),
	audioInfo: $('tr-audio-info'),
	run: $('tr-run'),
	stop: $('tr-stop'),
	progress: $('tr-progress'),
	progressText: $('tr-progress-text'),
	output: $('tr-output'),
	copy: $('tr-copy'),
	txt: $('tr-txt'),
	srt: $('tr-srt'),
	clearCache: $('tr-clear-cache'),
	storage: $('tr-storage'),
	error: $('tr-error')
};

let device = 'wasm';
let worker = null;
let loadedKey = '';
let busy = false;
let audio = null; // { data: Float32Array, duration, name }
let segments = [];
let plainText = '';
let recorder = null;
let recordTimer = 0;
let pendingReject = null;
const rows = [];

function showError(text) {
	els.error.textContent = text || '';
	els.error.hidden = !text;
}

function updateButtons() {
	els.run.disabled = busy || !audio || !!recorder;
	els.stop.disabled = !busy;
	els.file.disabled = busy || !!recorder;
	els.record.disabled = busy;
	const has = !busy && (segments.length > 0 || !!plainText);
	els.copy.disabled = !has;
	els.txt.disabled = !has;
	els.srt.disabled = !has || segments.length === 0;
	els.clearCache.disabled = busy;
}

function selectedModel() {
	const checked = els.models.querySelector('input:checked');
	return checked ? MODELS[Number(checked.value)] : MODELS[1];
}

function renderModels() {
	els.models.textContent = '';
	rows.length = 0;
	MODELS.forEach((m, i) => {
		const label = document.createElement('label');
		label.className = 'ai-model';
		const radio = document.createElement('input');
		radio.type = 'radio';
		radio.name = 'tr-model';
		radio.value = String(i);
		if (i === 1) radio.checked = true;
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
		meta.textContent = '다운로드 ' + (device === 'webgpu' ? m.gpu + ' (WebGPU용)' : m.cpu + ' (WASM용)') + ' · ' + m.note;
		const lic = document.createElement('span');
		lic.className = 'ai-model__meta';
		lic.textContent = '라이선스: Apache 2.0 (OpenAI Whisper) · ' + m.id;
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

// ---- 오디오 준비 ----

async function decodeToMono16k(arrayBuffer) {
	const Ctx = window.AudioContext || window.webkitAudioContext;
	if (!Ctx) throw new Error('이 브라우저는 Web Audio API를 지원하지 않습니다.');
	// decodeAudioData는 컨텍스트의 샘플레이트(16kHz)로 리샘플링해 준다.
	const ctx = new Ctx({ sampleRate: 16000 });
	try {
		const buf = await ctx.decodeAudioData(arrayBuffer);
		const out = new Float32Array(buf.length);
		for (let c = 0; c < buf.numberOfChannels; c++) {
			const ch = buf.getChannelData(c);
			for (let i = 0; i < ch.length; i++) out[i] += ch[i] / buf.numberOfChannels;
		}
		return { data: out, duration: buf.duration };
	} finally {
		ctx.close();
	}
}

function formatDuration(sec) {
	const s = Math.round(sec);
	const m = Math.floor(s / 60);
	return m > 0 ? m + '분 ' + (s % 60) + '초' : s + '초';
}

async function setAudio(blob, name) {
	showError('');
	audio = null;
	els.audioInfo.textContent = '오디오를 읽는 중…';
	updateButtons();
	try {
		const decoded = await decodeToMono16k(await blob.arrayBuffer());
		audio = { data: decoded.data, duration: decoded.duration, name };
		let info = name + ' · 길이 ' + formatDuration(decoded.duration);
		if (decoded.duration > 30 * 60) info += ' · 30분이 넘으면 시간이 오래 걸리고 메모리를 많이 씁니다';
		els.audioInfo.textContent = info;
	} catch (e) {
		els.audioInfo.textContent = '';
		showError('오디오를 읽지 못했습니다(' + errorText(e) + '). 브라우저가 디코딩할 수 없는 형식일 수 있습니다. mp3, m4a, wav, webm 등으로 바꿔 보세요.');
	}
	updateButtons();
}

async function toggleRecord() {
	if (recorder) {
		recorder.stop();
		return;
	}
	showError('');
	if (!navigator.mediaDevices || !window.MediaRecorder) {
		showError('이 브라우저는 녹음(MediaRecorder)을 지원하지 않습니다.');
		return;
	}
	let stream;
	try {
		stream = await navigator.mediaDevices.getUserMedia({ audio: true });
	} catch (e) {
		showError('마이크를 쓸 수 없습니다: ' + errorText(e));
		return;
	}
	const parts = [];
	recorder = new MediaRecorder(stream);
	recorder.addEventListener('dataavailable', (e) => { if (e.data && e.data.size) parts.push(e.data); });
	recorder.addEventListener('stop', () => {
		stream.getTracks().forEach((t) => t.stop());
		clearInterval(recordTimer);
		const type = recorder.mimeType || 'audio/webm';
		recorder = null;
		els.record.textContent = '마이크로 녹음';
		els.recordTime.textContent = '';
		setAudio(new Blob(parts, { type }), '녹음');
	});
	const started = Date.now();
	recorder.start();
	els.record.textContent = '녹음 끝내기';
	els.recordTime.textContent = '녹음 중 0초';
	recordTimer = setInterval(() => {
		els.recordTime.textContent = '녹음 중 ' + formatDuration((Date.now() - started) / 1000);
	}, 500);
	updateButtons();
}

// ---- 워커 ----

function getWorker() {
	if (worker) return worker;
	worker = new Worker(new URL('./transcribe-worker.js', import.meta.url), { type: 'module' });
	worker.addEventListener('error', (e) => {
		finish();
		showError('워커에서 오류가 났습니다' + (e && e.message ? ': ' + e.message : '') + '. 메모리가 부족하면 더 작은 모델을 고르세요.');
		killWorker();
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

function ask(msg, transfer) {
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
			} else if (data.type === 'partial') {
				if (els.output.dataset.live !== '1') {
					els.output.textContent = '';
					els.output.dataset.live = '1';
				}
				els.output.textContent += data.text;
			} else if (data.type === 'ready' || data.type === 'result' || data.type === 'error') {
				w.removeEventListener('message', onMessage);
				pendingReject = null;
				if (data.type === 'error') reject(new Error(data.message));
				else resolve(data);
			}
		};
		w.addEventListener('message', onMessage);
		w.postMessage(msg, transfer || []);
	});
}

function finish() {
	busy = false;
	els.progress.hidden = true;
	updateButtons();
}

async function run() {
	if (!audio || busy) return;
	showError('');
	busy = true;
	segments = [];
	plainText = '';
	els.output.textContent = '';
	els.output.dataset.live = '';
	updateButtons();
	const m = selectedModel();
	try {
		const key = m.id + '|' + device;
		if (loadedKey !== key) {
			els.progress.hidden = false;
			els.progress.value = 0;
			els.progressText.textContent = m.name + ' 준비 중…';
			const ready = await ask({ type: 'load', model: m.id, device });
			loadedKey = m.id + '|' + ready.device;
			refreshCache();
		}
		els.progress.hidden = true;
		els.progressText.textContent = '받아쓰는 중… (' + (device === 'webgpu' ? 'WebGPU' : 'WASM') + ') 긴 오디오는 30초 단위로 나눠 처리합니다.';
		// 같은 오디오로 다시 돌릴 수 있게 복사본을 넘긴다.
		const copy = audio.data.slice();
		const res = await ask({ type: 'run', audio: copy, language: els.language.value }, [copy.buffer]);
		segments = normalizeChunks(res.chunks, audio.duration);
		plainText = (res.text || '').trim();
		els.output.textContent = segments.length ? toTimestampedText(segments) : (plainText || '(인식된 말이 없습니다)');
		els.progressText.textContent = '완료.';
	} catch (e) {
		if (busy) showError('받아쓰기 중 오류: ' + errorText(e));
	} finally {
		finish();
	}
}

function stop() {
	if (!busy) return;
	killWorker();
	finish();
	els.progressText.textContent = '중지했습니다. 다시 시작하면 모델을 캐시에서 다시 불러옵니다.';
}

// ---- 결과 내보내기 ----

function baseName() {
	return (audio && audio.name ? audio.name.replace(/\.[^.]+$/, '') : 'transcript') || 'transcript';
}

function download(text, ext) {
	const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
	const a = document.createElement('a');
	a.href = URL.createObjectURL(blob);
	a.download = baseName() + '.' + ext;
	document.body.appendChild(a);
	a.click();
	a.remove();
	setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

async function copyText() {
	try {
		await navigator.clipboard.writeText(els.output.textContent);
		els.progressText.textContent = '복사했습니다.';
	} catch (e) {
		showError('클립보드에 복사하지 못했습니다. 결과를 직접 선택해 복사해 주세요.');
	}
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
		if (f) setAudio(f, f.name);
	});
	els.record.addEventListener('click', toggleRecord);
	els.run.addEventListener('click', run);
	els.stop.addEventListener('click', stop);
	els.copy.addEventListener('click', copyText);
	els.txt.addEventListener('click', () => download(segments.length ? toTimestampedText(segments) + '\n' : plainText + '\n', 'txt'));
	els.srt.addEventListener('click', () => download(toSrt(segments), 'srt'));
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
