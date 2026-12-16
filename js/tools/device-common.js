// Shared helpers for the device check tools (camera-mic, keyboard, screen-test, screen-record, gamepad).
// Everything here runs on-device; nothing is uploaded.

export const $ = (id) => document.getElementById(id);

export function setText(el, text) {
	if (el) el.textContent = text == null ? '' : String(text);
}

export function stopStream(stream) {
	if (!stream) return;
	stream.getTracks().forEach((track) => track.stop());
}

// Korean explanation for getUserMedia / getDisplayMedia errors.
export function describeMediaError(err, what = '장치') {
	const name = err && err.name;
	switch (name) {
		case 'NotAllowedError':
		case 'PermissionDeniedError':
			return `${what} 권한이 거부되었거나 요청이 취소되었습니다. 아래 "권한이 거부됐을 때" 안내대로 브라우저와 OS 설정을 확인한 뒤 새로고침하세요.`;
		case 'NotFoundError':
		case 'DevicesNotFoundError':
			return `연결된 ${what}를 찾지 못했습니다. 장치 연결 상태를 확인하세요.`;
		case 'NotReadableError':
		case 'TrackStartError':
			return `${what}를 열 수 없습니다. 다른 앱(화상회의, 녹화 프로그램 등)이 사용 중이거나 OS에서 접근을 막았을 수 있습니다.`;
		case 'OverconstrainedError':
			return `선택한 ${what}나 설정(해상도 등)을 이 장치가 지원하지 않습니다. 다른 장치나 설정을 골라 보세요.`;
		case 'SecurityError':
			return '보안 정책 때문에 장치에 접근할 수 없습니다. HTTPS 주소에서 열었는지, iframe 안에서 연 것은 아닌지 확인하세요.';
		case 'AbortError':
			return `${what}를 여는 중에 문제가 생겨 중단되었습니다. 다시 시도해 보세요.`;
		case 'TypeError':
			return '이 브라우저나 연결(HTTP)에서는 이 기능을 쓸 수 없습니다. HTTPS 주소의 최신 브라우저에서 열어 주세요.';
		default:
			return `${what}를 시작하지 못했습니다: ${(err && err.message) || name || '알 수 없는 오류'}`;
	}
}

export function downloadBlob(blob, filename) {
	const url = URL.createObjectURL(blob);
	const a = document.createElement('a');
	a.href = url;
	a.download = filename;
	document.body.appendChild(a);
	a.click();
	a.remove();
	setTimeout(() => URL.revokeObjectURL(url), 10000);
}

const pad2 = (n) => String(n).padStart(2, '0');

// 20261230-091502
export function fileStamp(d = new Date()) {
	return `${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}-${pad2(d.getHours())}${pad2(d.getMinutes())}${pad2(d.getSeconds())}`;
}

// 65000 -> "01:05", 3725000 -> "1:02:05"
export function formatClock(ms) {
	const total = Math.max(0, Math.floor(ms / 1000));
	const h = Math.floor(total / 3600);
	const m = Math.floor((total % 3600) / 60);
	const s = total % 60;
	return h > 0 ? `${h}:${pad2(m)}:${pad2(s)}` : `${pad2(m)}:${pad2(s)}`;
}

// First MIME type the recorder supports, or '' (let the browser choose).
export function pickMimeType(candidates, isSupported) {
	const check = isSupported || ((t) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(t));
	for (const type of candidates) {
		if (type && check(type)) return type;
	}
	return '';
}

export function extForMime(mime) {
	const m = String(mime || '').toLowerCase();
	if (m.includes('mp4')) return 'mp4';
	if (m.includes('ogg')) return 'ogg';
	return 'webm';
}

// Run fn when the page is being left. With {hidden: true} it also runs when the tab is hidden.
export function onPageLeave(fn, { hidden = false } = {}) {
	window.addEventListener('pagehide', fn);
	if (hidden) {
		document.addEventListener('visibilitychange', () => {
			if (document.visibilityState === 'hidden') fn();
		});
	}
}

let sharedAudioCtx = null;
// One AudioContext per page, created on a user gesture.
export function getAudioContext() {
	const Ctx = window.AudioContext || window.webkitAudioContext;
	if (!Ctx) return null;
	if (!sharedAudioCtx || sharedAudioCtx.state === 'closed') sharedAudioCtx = new Ctx();
	if (sharedAudioCtx.state === 'suspended') sharedAudioCtx.resume();
	return sharedAudioCtx;
}

// Root-mean-square level of a Float32 time-domain buffer, as dBFS (-Infinity for silence).
export function rmsDb(samples) {
	let sum = 0;
	for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i];
	const rms = Math.sqrt(sum / (samples.length || 1));
	return rms > 0 ? 20 * Math.log10(rms) : -Infinity;
}

export function median(values) {
	if (!values.length) return NaN;
	const sorted = [...values].sort((a, b) => a - b);
	const mid = sorted.length >> 1;
	return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}
