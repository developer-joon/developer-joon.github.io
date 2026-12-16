import {
	$, setText, stopStream, describeMediaError, downloadBlob, fileStamp,
	formatClock, pickMimeType, extForMime, onPageLeave, getAudioContext,
} from './device-common.js';

const els = {
	error: $('sr-error'),
	options: $('sr-options'),
	sysAudio: $('sr-sys-audio'),
	mic: $('sr-mic'),
	format: $('sr-format'),
	quality: $('sr-quality'),
	fps: $('sr-fps'),
	start: $('sr-start'),
	pause: $('sr-pause'),
	stop: $('sr-stop'),
	timer: $('sr-timer'),
	badge: $('sr-badge'),
	status: $('sr-status'),
	preview: $('sr-preview'),
	result: $('sr-result'),
	playback: $('sr-playback'),
	download: $('sr-download'),
	discard: $('sr-discard'),
	resultInfo: $('sr-result-info'),
};

const FORMATS = [
	{ id: 'vp9', label: 'WebM (VP9)', video: 'video/webm;codecs=vp9', av: 'video/webm;codecs=vp9,opus' },
	{ id: 'vp8', label: 'WebM (VP8)', video: 'video/webm;codecs=vp8', av: 'video/webm;codecs=vp8,opus' },
	{ id: 'webm', label: 'WebM', video: 'video/webm', av: 'video/webm', fallbackFor: ['vp9', 'vp8'] },
	{ id: 'h264', label: 'MP4 (H.264)', video: 'video/mp4;codecs=avc1.42E01E', av: 'video/mp4;codecs=avc1.42E01E,mp4a.40.2' },
	{ id: 'mp4', label: 'MP4', video: 'video/mp4', av: 'video/mp4', fallbackFor: ['h264'] },
];

const state = {
	display: null,
	mic: null,
	mixNodes: [],
	recorder: null,
	chunks: [],
	startedAt: 0,
	elapsedBefore: 0,
	timer: 0,
	blob: null,
	url: '',
	hadAudio: false,
};

const supported = {
	display: !!(navigator.mediaDevices && navigator.mediaDevices.getDisplayMedia),
	recorder: typeof MediaRecorder !== 'undefined' && typeof MediaRecorder.isTypeSupported === 'function',
};

function showError(message) {
	setText(els.error, message);
	els.error.hidden = !message;
}

function fillFormats() {
	els.format.textContent = '';
	if (!supported.recorder) return;
	const available = new Set();
	FORMATS.forEach((f) => {
		if (f.fallbackFor && f.fallbackFor.some((id) => available.has(id))) return;
		if (!MediaRecorder.isTypeSupported(f.video)) return;
		available.add(f.id);
		const opt = document.createElement('option');
		opt.value = f.id;
		opt.textContent = f.label;
		els.format.appendChild(opt);
	});
	if (!els.format.options.length) {
		const opt = document.createElement('option');
		opt.value = '';
		opt.textContent = '브라우저 기본값';
		els.format.appendChild(opt);
	}
}

function elapsed() {
	const running = state.recorder && state.recorder.state === 'recording' ? performance.now() - state.startedAt : 0;
	return state.elapsedBefore + running;
}

function tickTimer() {
	setText(els.timer, formatClock(elapsed()));
}

function buildAudioTrack() {
	const tracks = [];
	if (state.display) tracks.push(...state.display.getAudioTracks());
	if (state.mic) tracks.push(...state.mic.getAudioTracks());
	if (tracks.length <= 1) return tracks[0] || null;
	// Mix screen audio and mic into one track: MediaRecorder records only one audio track.
	const ctx = getAudioContext();
	if (!ctx) return tracks[0];
	const dest = ctx.createMediaStreamDestination();
	tracks.forEach((track) => {
		const src = ctx.createMediaStreamSource(new MediaStream([track]));
		src.connect(dest);
		state.mixNodes.push(src);
	});
	return dest.stream.getAudioTracks()[0];
}

async function start() {
	showError('');
	if (!supported.display) return showError('이 브라우저는 화면 녹화(getDisplayMedia)를 지원하지 않습니다. 휴대폰이라면 OS의 화면 기록 기능을 써 주세요.');
	if (!supported.recorder) return showError('이 브라우저는 녹화(MediaRecorder)를 지원하지 않습니다.');
	discardResult();
	els.start.disabled = true;
	const fps = Number(els.fps.value) || 30;
	try {
		state.display = await navigator.mediaDevices.getDisplayMedia({
			video: { frameRate: { ideal: fps } },
			audio: els.sysAudio.checked,
		});
	} catch (err) {
		els.start.disabled = false;
		if (err && err.name === 'NotAllowedError') {
			setText(els.status, '화면 선택이 취소되었습니다.');
			return;
		}
		return showError(describeMediaError(err, '화면'));
	}
	if (els.mic.checked) {
		try {
			state.mic = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
		} catch (err) {
			showError(`마이크 없이 녹화합니다. ${describeMediaError(err, '마이크')}`);
		}
	}

	const videoTrack = state.display.getVideoTracks()[0];
	const audioTrack = buildAudioTrack();
	state.hadAudio = !!audioTrack;
	const stream = new MediaStream(audioTrack ? [videoTrack, audioTrack] : [videoTrack]);

	const fmt = FORMATS.find((f) => f.id === els.format.value);
	const mimeType = fmt ? pickMimeType(audioTrack ? [fmt.av, fmt.video] : [fmt.video]) : '';
	const options = {};
	if (mimeType) options.mimeType = mimeType;
	if (els.quality.value) options.videoBitsPerSecond = Number(els.quality.value);

	let recorder;
	try {
		recorder = new MediaRecorder(stream, options);
	} catch (err) {
		cleanupStreams();
		els.start.disabled = false;
		return showError(`녹화를 시작하지 못했습니다: ${err.message}`);
	}
	state.recorder = recorder;
	state.chunks = [];
	recorder.addEventListener('dataavailable', (e) => { if (e.data && e.data.size) state.chunks.push(e.data); });
	recorder.addEventListener('stop', onRecorderStop);
	recorder.addEventListener('error', (e) => showError(`녹화 중 오류: ${(e.error && e.error.message) || '알 수 없는 오류'}`));
	videoTrack.addEventListener('ended', stop);

	els.preview.srcObject = state.display;
	els.preview.hidden = false;
	els.preview.play().catch(() => {});

	recorder.start(1000);
	state.startedAt = performance.now();
	state.elapsedBefore = 0;
	state.timer = setInterval(tickTimer, 250);
	tickTimer();
	els.pause.disabled = false;
	els.stop.disabled = false;
	els.badge.hidden = false;
	els.options.classList.add('is-disabled');
	setText(els.pause, '일시정지');
	const s = videoTrack.getSettings();
	setText(els.status, `녹화 중 · ${s.width || '?'}×${s.height || '?'} · ${recorder.mimeType || mimeType || '기본 형식'} · 오디오 ${state.hadAudio ? '포함' : '없음'}`);
}

function togglePause() {
	const r = state.recorder;
	if (!r) return;
	if (r.state === 'recording') {
		state.elapsedBefore += performance.now() - state.startedAt;
		r.pause();
		setText(els.pause, '재개');
		els.badge.classList.add('is-paused');
		setText(els.badge, '일시정지');
	} else if (r.state === 'paused') {
		state.startedAt = performance.now();
		r.resume();
		setText(els.pause, '일시정지');
		els.badge.classList.remove('is-paused');
		setText(els.badge, 'REC');
	}
	tickTimer();
}

function stop() {
	const r = state.recorder;
	if (r && r.state !== 'inactive') {
		if (r.state === 'recording') state.elapsedBefore += performance.now() - state.startedAt;
		r.stop();
	} else {
		cleanupStreams();
	}
}

function cleanupStreams() {
	clearInterval(state.timer);
	stopStream(state.display);
	stopStream(state.mic);
	state.mixNodes.forEach((n) => n.disconnect());
	state.mixNodes = [];
	state.display = null;
	state.mic = null;
	els.preview.srcObject = null;
	els.preview.hidden = true;
	els.start.disabled = false;
	els.pause.disabled = true;
	els.stop.disabled = true;
	els.badge.hidden = true;
	els.badge.classList.remove('is-paused');
	setText(els.badge, 'REC');
	els.options.classList.remove('is-disabled');
}

function onRecorderStop() {
	const recorder = state.recorder;
	const duration = state.elapsedBefore;
	cleanupStreams();
	state.recorder = null;
	setText(els.timer, formatClock(duration));
	if (!state.chunks.length) {
		setText(els.status, '녹화된 데이터가 없습니다.');
		return;
	}
	const type = (recorder && recorder.mimeType) || state.chunks[0].type || 'video/webm';
	state.blob = new Blob(state.chunks, { type });
	state.chunks = [];
	state.url = URL.createObjectURL(state.blob);
	els.playback.src = state.url;
	els.result.hidden = false;
	const mb = (state.blob.size / (1024 * 1024)).toFixed(1);
	setText(els.resultInfo, `${extForMime(type).toUpperCase()} · ${mb}MB · ${formatClock(duration)} · 오디오 ${state.hadAudio ? '포함' : '없음'}`);
	setText(els.status, '녹화가 끝났습니다. 파일 저장을 눌러야 기기에 남습니다.');
}

function discardResult() {
	if (state.url) URL.revokeObjectURL(state.url);
	state.url = '';
	state.blob = null;
	els.playback.removeAttribute('src');
	els.playback.load();
	els.result.hidden = true;
	setText(els.resultInfo, '');
}

els.start.addEventListener('click', start);
els.pause.addEventListener('click', togglePause);
els.stop.addEventListener('click', stop);
els.download.addEventListener('click', () => {
	if (state.blob) downloadBlob(state.blob, `screen-${fileStamp()}.${extForMime(state.blob.type)}`);
});
els.discard.addEventListener('click', () => {
	discardResult();
	setText(els.timer, '00:00');
	setText(els.status, '녹화 결과를 지웠습니다.');
});

window.addEventListener('beforeunload', (e) => {
	if (state.recorder && state.recorder.state !== 'inactive') {
		e.preventDefault();
		e.returnValue = '';
	}
});
onPageLeave(() => {
	if (state.recorder && state.recorder.state !== 'inactive') state.recorder.stop();
	cleanupStreams();
});

fillFormats();
if (!supported.display) {
	showError('이 브라우저는 화면 녹화(getDisplayMedia)를 지원하지 않습니다. 휴대폰·태블릿 브라우저는 대부분 지원하지 않으니 PC 브라우저에서 열거나 OS의 화면 기록 기능을 써 주세요.');
	els.start.disabled = true;
} else if (!supported.recorder) {
	showError('이 브라우저는 녹화(MediaRecorder)를 지원하지 않습니다.');
	els.start.disabled = true;
}
