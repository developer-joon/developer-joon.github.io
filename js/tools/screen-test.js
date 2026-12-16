import { $, setText, median } from './device-common.js';

const els = {
	swatches: $('st-swatches'),
	stage: $('st-stage'),
	flasher: $('st-flasher'),
	hint: $('st-hint'),
	close: $('st-close'),
	consent: $('st-flash-consent'),
	reducedNote: $('st-reduced-note'),
	reducedWrap: $('st-reduced-wrap'),
	reducedOverride: $('st-reduced-override'),
	hz: $('st-flash-hz'),
	size: $('st-flash-size'),
	flashStart: $('st-flash-start'),
	info: $('st-info'),
	measure: $('st-measure'),
	measureStatus: $('st-measure-status'),
};

function graySteps(n) {
	const stops = [];
	for (let i = 0; i < n; i++) {
		const v = Math.round((i / (n - 1)) * 255);
		const c = `rgb(${v},${v},${v})`;
		stops.push(`${c} ${(i / n) * 100}%`, `${c} ${((i + 1) / n) * 100}%`);
	}
	return `linear-gradient(90deg, ${stops.join(', ')})`;
}

const PATTERNS = [
	{ name: '검정', bg: '#000000' },
	{ name: '흰색', bg: '#ffffff' },
	{ name: '빨강', bg: '#ff0000' },
	{ name: '초록', bg: '#00ff00' },
	{ name: '파랑', bg: '#0000ff' },
	{ name: '회색 50%', bg: '#808080' },
	{ name: '흑백 그라데이션', bg: 'linear-gradient(90deg, #000000, #ffffff)' },
	{
		name: 'RGB 그라데이션',
		bg: 'linear-gradient(90deg, #000000, #ff0000) top / 100% 33.4% no-repeat, linear-gradient(90deg, #000000, #00ff00) center / 100% 33.4% no-repeat, linear-gradient(90deg, #000000, #0000ff) bottom / 100% 33.4% no-repeat, #000000',
	},
	{ name: '32단계 계조', bg: graySteps(32) },
];

const FLASH_COLORS = ['#ff0000', '#00ff00', '#0000ff', '#ffffff', '#000000'];
const MAX_HZ = 10;

const reducedMotion = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;

const state = {
	mode: null, // 'pattern' | 'flash' | null
	index: 0,
	hintTimer: 0,
	cursorTimer: 0,
	flashTimer: 0,
	flashStep: 0,
	pos: { x: 0, y: 0 },
	drag: null,
};

// ---- stage (fullscreen) ----

function requestFs(el) {
	const fn = el.requestFullscreen || el.webkitRequestFullscreen;
	if (!fn) return false;
	try {
		const p = fn.call(el);
		if (p && p.catch) p.catch(() => {});
		return true;
	} catch (e) {
		return false;
	}
}

function fsElement() {
	return document.fullscreenElement || document.webkitFullscreenElement || null;
}

function exitFs() {
	const fn = document.exitFullscreen || document.webkitExitFullscreen;
	if (fsElement() && fn) {
		const p = fn.call(document);
		if (p && p.catch) p.catch(() => {});
	}
}

function showHint(text) {
	setText(els.hint, text);
	els.hint.classList.add('is-visible');
	clearTimeout(state.hintTimer);
	state.hintTimer = setTimeout(() => els.hint.classList.remove('is-visible'), 2200);
}

function openStage(mode) {
	state.mode = mode;
	els.stage.hidden = false;
	document.documentElement.classList.add('st-locked');
	requestFs(els.stage);
	els.stage.focus({ preventScroll: true });
	nudgeCursor();
}

function closeStage() {
	if (!state.mode) return;
	state.mode = null;
	stopFlash();
	els.stage.hidden = true;
	els.stage.style.background = '';
	document.documentElement.classList.remove('st-locked');
	exitFs();
}

function showPattern(i) {
	state.index = (i + PATTERNS.length) % PATTERNS.length;
	const p = PATTERNS[state.index];
	els.stage.style.background = p.bg;
	nudgeCursor();
	showHint(`${state.index + 1}/${PATTERNS.length} ${p.name} · 클릭/→ 다음 · ← 이전 · Esc 종료`);
}

function nudgeCursor() {
	els.stage.classList.remove('hide-cursor');
	clearTimeout(state.cursorTimer);
	state.cursorTimer = setTimeout(() => els.stage.classList.add('hide-cursor'), 1500);
}

// ---- flasher ----

function flashAllowed() {
	if (!els.consent.checked) return false;
	if (reducedMotion && reducedMotion.matches && !els.reducedOverride.checked) return false;
	return true;
}

function syncFlashGate() {
	const reduced = !!(reducedMotion && reducedMotion.matches);
	els.reducedNote.hidden = !reduced;
	els.reducedWrap.hidden = !reduced;
	els.flashStart.disabled = !flashAllowed();
}

function placeFlasher() {
	const size = els.flasher.offsetWidth;
	const maxX = Math.max(0, window.innerWidth - size);
	const maxY = Math.max(0, window.innerHeight - size);
	state.pos.x = Math.min(maxX, Math.max(0, state.pos.x));
	state.pos.y = Math.min(maxY, Math.max(0, state.pos.y));
	els.flasher.style.transform = `translate(${state.pos.x}px, ${state.pos.y}px)`;
}

function startFlash() {
	if (!flashAllowed()) return;
	const hz = Math.min(MAX_HZ, Math.max(1, Number(els.hz.value) || 3));
	const size = Number(els.size.value) || 100;
	openStage('flash');
	els.stage.style.background = '#000000';
	els.flasher.hidden = false;
	els.flasher.style.width = `${size}px`;
	els.flasher.style.height = `${size}px`;
	state.pos = { x: (window.innerWidth - size) / 2, y: (window.innerHeight - size) / 2 };
	placeFlasher();
	state.flashStep = 0;
	const tick = () => {
		els.flasher.style.background = FLASH_COLORS[state.flashStep % FLASH_COLORS.length];
		state.flashStep++;
	};
	tick();
	state.flashTimer = setInterval(tick, 1000 / hz);
	showHint(`${hz}Hz · 사각형을 드래그하거나 방향키로 옮기세요 · Esc 종료`);
}

function stopFlash() {
	clearInterval(state.flashTimer);
	state.flashTimer = 0;
	els.flasher.hidden = true;
	state.drag = null;
}

// ---- events ----

function onStageKey(e) {
	if (!state.mode) return;
	if (e.key === 'Escape') {
		closeStage();
		return;
	}
	if (state.mode === 'pattern') {
		if (e.key === 'ArrowRight' || e.key === ' ' || e.key === 'Enter' || e.key === 'ArrowDown') {
			e.preventDefault();
			showPattern(state.index + 1);
		} else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
			e.preventDefault();
			showPattern(state.index - 1);
		}
	} else if (state.mode === 'flash') {
		const step = e.shiftKey ? 20 : 2;
		const moves = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
		if (moves[e.key]) {
			e.preventDefault();
			state.pos.x += moves[e.key][0];
			state.pos.y += moves[e.key][1];
			placeFlasher();
		}
	}
}

els.stage.addEventListener('click', () => {
	if (state.mode === 'pattern') showPattern(state.index + 1);
});
els.stage.addEventListener('pointermove', nudgeCursor);
els.stage.addEventListener('pointerdown', nudgeCursor);
els.close.addEventListener('click', (e) => {
	e.stopPropagation();
	closeStage();
});
els.flasher.addEventListener('pointerdown', (e) => {
	state.drag = { dx: e.clientX - state.pos.x, dy: e.clientY - state.pos.y };
	els.flasher.setPointerCapture(e.pointerId);
	e.preventDefault();
});
els.flasher.addEventListener('pointermove', (e) => {
	if (!state.drag) return;
	state.pos.x = e.clientX - state.drag.dx;
	state.pos.y = e.clientY - state.drag.dy;
	placeFlasher();
});
els.flasher.addEventListener('pointerup', () => { state.drag = null; });
els.flasher.addEventListener('click', (e) => e.stopPropagation());

document.addEventListener('keydown', onStageKey);
['fullscreenchange', 'webkitfullscreenchange'].forEach((type) => {
	document.addEventListener(type, () => {
		if (!fsElement() && state.mode) closeStage();
	});
});
window.addEventListener('resize', () => {
	if (state.mode === 'flash') placeFlasher();
	renderInfo();
});
document.addEventListener('visibilitychange', () => {
	if (document.visibilityState === 'hidden') closeStage();
});

PATTERNS.forEach((p, i) => {
	const btn = document.createElement('button');
	btn.type = 'button';
	btn.className = 'st-swatch';
	const chip = document.createElement('span');
	chip.className = 'st-swatch__chip';
	chip.style.background = p.bg;
	const label = document.createElement('span');
	label.textContent = p.name;
	btn.append(chip, label);
	btn.addEventListener('click', () => {
		openStage('pattern');
		showPattern(i);
	});
	els.swatches.appendChild(btn);
});

els.consent.addEventListener('change', syncFlashGate);
els.reducedOverride.addEventListener('change', syncFlashGate);
if (reducedMotion && reducedMotion.addEventListener) reducedMotion.addEventListener('change', syncFlashGate);
els.flashStart.addEventListener('click', startFlash);

// ---- screen info ----

let refreshText = '측정 중…';

function mq(query) {
	return !!(window.matchMedia && window.matchMedia(query).matches);
}

function gamut() {
	if (mq('(color-gamut: rec2020)')) return 'Rec.2020 이상';
	if (mq('(color-gamut: p3)')) return 'Display P3';
	if (mq('(color-gamut: srgb)')) return 'sRGB';
	return '알 수 없음 (브라우저 미지원)';
}

function renderInfo() {
	const dpr = window.devicePixelRatio || 1;
	const s = window.screen;
	const rows = [
		['화면 해상도 (CSS px)', `${s.width} × ${s.height}`],
		['물리 해상도 추정 (× DPR)', `${Math.round(s.width * dpr)} × ${Math.round(s.height * dpr)}`],
		['devicePixelRatio', String(Math.round(dpr * 1000) / 1000)],
		['브라우저 창 안쪽 크기', `${window.innerWidth} × ${window.innerHeight}`],
		['사용 가능 영역', `${s.availWidth} × ${s.availHeight}`],
		['색 깊이 (colorDepth)', `${s.colorDepth}bit`],
		['색 영역 (color-gamut)', gamut()],
		['HDR (dynamic-range: high)', mq('(dynamic-range: high)') ? '지원' : '미지원 또는 꺼짐'],
		['화면 방향', (s.orientation && s.orientation.type) || '-'],
		['주사율 추정', refreshText],
	];
	els.info.textContent = '';
	rows.forEach(([k, v]) => {
		const tr = document.createElement('tr');
		const th = document.createElement('th');
		const td = document.createElement('td');
		th.textContent = k;
		td.textContent = v;
		tr.append(th, td);
		els.info.appendChild(tr);
	});
}

function measureRefresh() {
	els.measure.disabled = true;
	setText(els.measureStatus, '약 2초 동안 측정합니다. 화면을 그대로 두세요.');
	refreshText = '측정 중…';
	renderInfo();
	const deltas = [];
	let last = 0;
	const start = performance.now();
	const step = (now) => {
		if (last) deltas.push(now - last);
		last = now;
		if (now - start < 2000 && document.visibilityState === 'visible') {
			requestAnimationFrame(step);
			return;
		}
		els.measure.disabled = false;
		const m = median(deltas.slice(5));
		if (!Number.isFinite(m) || m <= 0) {
			refreshText = '측정 실패 (탭이 숨겨졌거나 프레임이 부족함)';
		} else {
			refreshText = `약 ${(1000 / m).toFixed(1)}Hz (프레임 ${deltas.length}개, 간격 중앙값 ${m.toFixed(2)}ms)`;
		}
		setText(els.measureStatus, '');
		renderInfo();
	};
	requestAnimationFrame(step);
}

els.measure.addEventListener('click', measureRefresh);

syncFlashGate();
renderInfo();
measureRefresh();
