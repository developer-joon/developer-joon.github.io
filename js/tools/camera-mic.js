import {
	$, setText, stopStream, describeMediaError, downloadBlob, fileStamp,
	pickMimeType, extForMime, onPageLeave, getAudioContext, rmsDb,
} from './device-common.js';

const els = {
	error: $('cm-error'),
	help: $('cm-help'),
	camStart: $('cm-cam-start'),
	camStop: $('cm-cam-stop'),
	camSelect: $('cm-cam-select'),
	camRes: $('cm-cam-res'),
	video: $('cm-video'),
	placeholder: $('cm-video-placeholder'),
	mirror: $('cm-mirror'),
	snapshot: $('cm-snapshot'),
	resOut: $('cm-cam-res-out'),
	fpsOut: $('cm-cam-fps-out'),
	fpsMeasured: $('cm-cam-fps-measured'),
	camLabel: $('cm-cam-label'),
	micStart: $('cm-mic-start'),
	micStop: $('cm-mic-stop'),
	micSelect: $('cm-mic-select'),
	meterBar: $('cm-meter-bar'),
	meterPeak: $('cm-meter-peak'),
	meterDb: $('cm-meter-db'),
	micFormat: $('cm-mic-format'),
	micProcessing: $('cm-mic-processing'),
	micLabel: $('cm-mic-label'),
	rec: $('cm-rec'),
	recStatus: $('cm-rec-status'),
	recAudio: $('cm-rec-audio'),
	stopAll: $('cm-stop-all'),
};

const state = {
	camStream: null,
	micStream: null,
	meterSource: null,
	analyser: null,
	meterRaf: 0,
	fpsHandle: 0,
	recorder: null,
	recUrl: '',
	recTimer: 0,
};

const hasMedia = !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia);

function showError(message) {
	setText(els.error, message);
	els.error.hidden = !message;
}

function handleError(err, what) {
	showError(describeMediaError(err, what));
	if (err && (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError')) els.help.open = true;
}

// ---- device lists ----

async function refreshDevices() {
	if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return;
	const devices = await navigator.mediaDevices.enumerateDevices();
	fillSelect(els.camSelect, devices.filter((d) => d.kind === 'videoinput'), state.camStream, '카메라');
	fillSelect(els.micSelect, devices.filter((d) => d.kind === 'audioinput'), state.micStream, '마이크');
}

function fillSelect(select, devices, stream, word) {
	const current = stream && stream.getTracks()[0] ? stream.getTracks()[0].getSettings().deviceId : select.value;
	select.textContent = '';
	// Before permission is granted, browsers hide labels (and often ids).
	const usable = devices.filter((d) => d.deviceId);
	if (!usable.length) {
		const opt = document.createElement('option');
		opt.value = '';
		opt.textContent = '권한을 허용하면 목록이 나옵니다';
		select.appendChild(opt);
		select.disabled = true;
		return;
	}
	usable.forEach((d, i) => {
		const opt = document.createElement('option');
		opt.value = d.deviceId;
		opt.textContent = d.label || `${word} ${i + 1}`;
		select.appendChild(opt);
	});
	if (current && usable.some((d) => d.deviceId === current)) select.value = current;
	select.disabled = false;
}

// ---- camera ----

function videoConstraints() {
	const c = {};
	if (els.camSelect.value) c.deviceId = { exact: els.camSelect.value };
	const res = els.camRes.value;
	if (res) {
		const [w, h] = res.split('x').map(Number);
		c.width = { ideal: w };
		c.height = { ideal: h };
	}
	return Object.keys(c).length ? c : true;
}

async function startCamera() {
	if (!hasMedia) return showError(describeMediaError({ name: 'TypeError' }));
	showError('');
	stopCamera();
	els.camStart.disabled = true;
	try {
		state.camStream = await navigator.mediaDevices.getUserMedia({ video: videoConstraints(), audio: false });
	} catch (err) {
		els.camStart.disabled = false;
		return handleError(err, '카메라');
	}
	els.video.srcObject = state.camStream;
	els.placeholder.hidden = true;
	els.camStop.disabled = false;
	els.snapshot.disabled = false;
	els.camStart.disabled = false;
	setText(els.camStart, '다시 연결');
	const track = state.camStream.getVideoTracks()[0];
	track.addEventListener('ended', () => stopCamera());
	setText(els.camLabel, track.label || '-');
	els.video.addEventListener('loadedmetadata', updateCamInfo, { once: true });
	updateCamInfo();
	startFpsMeter();
	refreshDevices();
}

function updateCamInfo() {
	const track = state.camStream && state.camStream.getVideoTracks()[0];
	if (!track) return;
	const s = track.getSettings();
	const w = s.width || els.video.videoWidth;
	const h = s.height || els.video.videoHeight;
	setText(els.resOut, w && h ? `${w} × ${h}` : '-');
	setText(els.fpsOut, s.frameRate ? `${Math.round(s.frameRate * 10) / 10} fps` : '-');
}

function startFpsMeter() {
	if (!('requestVideoFrameCallback' in HTMLVideoElement.prototype)) {
		setText(els.fpsMeasured, '- (이 브라우저는 측정 미지원)');
		return;
	}
	let count = 0;
	let windowStart = performance.now();
	const onFrame = (now) => {
		if (!state.camStream) return;
		count++;
		if (now - windowStart >= 1000) {
			setText(els.fpsMeasured, `${Math.round((count * 1000) / (now - windowStart))} fps`);
			count = 0;
			windowStart = now;
			updateCamInfo();
		}
		state.fpsHandle = els.video.requestVideoFrameCallback(onFrame);
	};
	state.fpsHandle = els.video.requestVideoFrameCallback(onFrame);
}

function stopCamera() {
	if (state.fpsHandle && els.video.cancelVideoFrameCallback) els.video.cancelVideoFrameCallback(state.fpsHandle);
	state.fpsHandle = 0;
	stopStream(state.camStream);
	state.camStream = null;
	els.video.srcObject = null;
	els.placeholder.hidden = false;
	els.camStop.disabled = true;
	els.snapshot.disabled = true;
	setText(els.camStart, '카메라 켜기');
	[els.resOut, els.fpsOut, els.fpsMeasured, els.camLabel].forEach((el) => setText(el, '-'));
}

function applyMirror() {
	els.video.classList.toggle('is-mirrored', els.mirror.checked);
}

function snapshot() {
	const v = els.video;
	if (!v.videoWidth) return;
	const canvas = document.createElement('canvas');
	canvas.width = v.videoWidth;
	canvas.height = v.videoHeight;
	const ctx = canvas.getContext('2d');
	if (els.mirror.checked) {
		ctx.translate(canvas.width, 0);
		ctx.scale(-1, 1);
	}
	ctx.drawImage(v, 0, 0, canvas.width, canvas.height);
	canvas.toBlob((blob) => {
		if (blob) downloadBlob(blob, `camera-${fileStamp()}.png`);
	}, 'image/png');
}

// ---- microphone ----

async function startMic() {
	if (!hasMedia) return showError(describeMediaError({ name: 'TypeError' }));
	showError('');
	stopMic();
	els.micStart.disabled = true;
	const audio = els.micSelect.value ? { deviceId: { exact: els.micSelect.value } } : true;
	try {
		state.micStream = await navigator.mediaDevices.getUserMedia({ audio, video: false });
	} catch (err) {
		els.micStart.disabled = false;
		return handleError(err, '마이크');
	}
	els.micStart.disabled = false;
	setText(els.micStart, '다시 연결');
	els.micStop.disabled = false;
	const track = state.micStream.getAudioTracks()[0];
	track.addEventListener('ended', () => stopMic());
	const s = track.getSettings();
	setText(els.micLabel, track.label || '-');
	setText(els.micFormat, `${s.sampleRate ? s.sampleRate + ' Hz' : '-'} / ${s.channelCount || '-'}ch`);
	const onOff = (v) => (v === undefined ? '-' : v ? '켜짐' : '꺼짐');
	setText(els.micProcessing, `${onOff(s.echoCancellation)} · ${onOff(s.noiseSuppression)} · ${onOff(s.autoGainControl)}`);
	startMeter();
	if (typeof MediaRecorder !== 'undefined') {
		els.rec.disabled = false;
		setText(els.recStatus, '버튼을 누르면 바로 5초간 녹음합니다');
	} else {
		setText(els.recStatus, '이 브라우저는 녹음(MediaRecorder)을 지원하지 않습니다');
	}
	refreshDevices();
}

function startMeter() {
	const ctx = getAudioContext();
	if (!ctx) {
		setText(els.meterDb, '이 브라우저는 Web Audio를 지원하지 않습니다');
		return;
	}
	state.meterSource = ctx.createMediaStreamSource(state.micStream);
	state.analyser = ctx.createAnalyser();
	state.analyser.fftSize = 2048;
	// Not connected to the destination: no feedback through the speakers.
	state.meterSource.connect(state.analyser);
	const buf = new Float32Array(state.analyser.fftSize);
	let peak = -Infinity;
	let peakAt = 0;
	const tick = (now) => {
		if (!state.analyser) return;
		state.analyser.getFloatTimeDomainData(buf);
		const db = rmsDb(buf);
		// Map -60..0 dBFS to 0..100%.
		const pct = Math.max(0, Math.min(100, ((db + 60) / 60) * 100));
		if (db > peak || now - peakAt > 1500) {
			peak = db;
			peakAt = now;
		}
		const peakPct = Math.max(0, Math.min(100, ((peak + 60) / 60) * 100));
		els.meterBar.style.width = `${pct}%`;
		els.meterBar.classList.toggle('is-hot', db > -6);
		els.meterPeak.style.left = `${peakPct}%`;
		setText(els.meterDb, Number.isFinite(db) ? `${db.toFixed(1)} dBFS` : '무음');
		state.meterRaf = requestAnimationFrame(tick);
	};
	state.meterRaf = requestAnimationFrame(tick);
}

function stopMic() {
	cancelAnimationFrame(state.meterRaf);
	state.meterRaf = 0;
	if (state.meterSource) state.meterSource.disconnect();
	state.meterSource = null;
	state.analyser = null;
	if (state.recorder && state.recorder.state !== 'inactive') state.recorder.stop();
	clearInterval(state.recTimer);
	stopStream(state.micStream);
	state.micStream = null;
	els.micStop.disabled = true;
	els.rec.disabled = true;
	setText(els.micStart, '마이크 켜기');
	setText(els.recStatus, '마이크를 켜면 쓸 수 있습니다');
	els.meterBar.style.width = '0%';
	els.meterPeak.style.left = '0%';
	[els.meterDb, els.micFormat, els.micProcessing, els.micLabel].forEach((el) => setText(el, '-'));
}

function record5s() {
	if (!state.micStream || (state.recorder && state.recorder.state !== 'inactive')) return;
	const mimeType = pickMimeType(['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus', 'audio/webm']);
	let recorder;
	try {
		recorder = new MediaRecorder(new MediaStream(state.micStream.getAudioTracks()), mimeType ? { mimeType } : undefined);
	} catch (err) {
		setText(els.recStatus, `녹음을 시작하지 못했습니다: ${err.message}`);
		return;
	}
	const chunks = [];
	recorder.addEventListener('dataavailable', (e) => { if (e.data && e.data.size) chunks.push(e.data); });
	recorder.addEventListener('stop', () => {
		clearInterval(state.recTimer);
		els.rec.disabled = !state.micStream;
		if (!chunks.length) return;
		const blob = new Blob(chunks, { type: recorder.mimeType || mimeType || 'audio/webm' });
		if (state.recUrl) URL.revokeObjectURL(state.recUrl);
		state.recUrl = URL.createObjectURL(blob);
		els.recAudio.src = state.recUrl;
		els.recAudio.hidden = false;
		setText(els.recStatus, `녹음 완료 (${extForMime(blob.type).toUpperCase()}, ${Math.round(blob.size / 1024)}KB, 메모리에만 보관)`);
		els.recAudio.play().catch(() => {});
	});
	state.recorder = recorder;
	recorder.start();
	els.rec.disabled = true;
	let left = 5;
	setText(els.recStatus, `녹음 중… ${left}초`);
	state.recTimer = setInterval(() => {
		left--;
		if (left > 0) setText(els.recStatus, `녹음 중… ${left}초`);
		else if (recorder.state !== 'inactive') recorder.stop();
	}, 1000);
}

// ---- speaker test ----

function playTone(pan) {
	const ctx = getAudioContext();
	if (!ctx) return showError('이 브라우저는 Web Audio를 지원하지 않습니다.');
	const t = ctx.currentTime;
	const osc = ctx.createOscillator();
	const gain = ctx.createGain();
	osc.frequency.value = 440;
	gain.gain.setValueAtTime(0, t);
	gain.gain.linearRampToValueAtTime(0.25, t + 0.03);
	gain.gain.setValueAtTime(0.25, t + 0.95);
	gain.gain.linearRampToValueAtTime(0, t + 1);
	let node = osc.connect(gain);
	if (ctx.createStereoPanner) {
		const panner = ctx.createStereoPanner();
		panner.pan.value = pan;
		node = node.connect(panner);
	}
	node.connect(ctx.destination);
	osc.start(t);
	osc.stop(t + 1.05);
}

// ---- wiring ----

function stopAll() {
	stopCamera();
	stopMic();
}

els.camStart.addEventListener('click', startCamera);
els.camStop.addEventListener('click', stopCamera);
els.camSelect.addEventListener('change', () => { if (state.camStream) startCamera(); });
els.camRes.addEventListener('change', () => { if (state.camStream) startCamera(); });
els.mirror.addEventListener('change', applyMirror);
els.snapshot.addEventListener('click', snapshot);
els.micStart.addEventListener('click', startMic);
els.micStop.addEventListener('click', stopMic);
els.micSelect.addEventListener('change', () => { if (state.micStream) startMic(); });
els.rec.addEventListener('click', record5s);
els.stopAll.addEventListener('click', stopAll);
document.querySelectorAll('.cm-app [data-pan]').forEach((btn) => {
	btn.addEventListener('click', () => playTone(Number(btn.dataset.pan)));
});

applyMirror();
if (navigator.mediaDevices && navigator.mediaDevices.addEventListener) {
	navigator.mediaDevices.addEventListener('devicechange', refreshDevices);
}
refreshDevices().catch(() => {});

if (!hasMedia) showError(describeMediaError({ name: 'TypeError' }));

// Release the camera/mic as soon as the tab is hidden or the page is left.
onPageLeave(() => {
	if (state.camStream || state.micStream) {
		stopAll();
		showError('탭을 벗어나 카메라와 마이크를 껐습니다. 다시 켜려면 버튼을 누르세요.');
	}
}, { hidden: true });
