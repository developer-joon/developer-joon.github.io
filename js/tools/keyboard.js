import { $, setText } from './device-common.js';
import { buildLayout, layoutCodes, createRolloverTracker, createChatterDetector, LOCATION_NAMES } from './keyboard-core.js';

const STORE_KEY = 'breadlab.tools.keyboard.layout';

const els = {
	layout: $('kb-layout'),
	mac: $('kb-mac'),
	chatterMs: $('kb-chatter-ms'),
	reset: $('kb-reset'),
	area: $('kb-area'),
	board: $('kb-board'),
	tested: $('kb-tested'),
	now: $('kb-now'),
	max: $('kb-max'),
	repeat: $('kb-repeat'),
	chatter: $('kb-chatter'),
	key: $('kb-key'),
	code: $('kb-code'),
	keycode: $('kb-keycode'),
	location: $('kb-location'),
	mods: $('kb-mods'),
	isRepeat: $('kb-isrepeat'),
	held: $('kb-held'),
	chatterLog: $('kb-chatter-log'),
};

// Keys whose browser default (scroll, focus move, reload, menu…) would disturb the test.
const BLOCKED = new Set([
	'Tab', 'Space', 'Backspace', 'Enter', 'NumpadEnter', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
	'PageUp', 'PageDown', 'Home', 'End', 'Quote', 'Slash', 'AltLeft', 'AltRight', 'ContextMenu',
	'F1', 'F2', 'F3', 'F4', 'F5', 'F6', 'F7', 'F8', 'F9', 'F10',
]);

const rollover = createRolloverTracker();
const chatter = createChatterDetector(Number(els.chatterMs.value) || 50);
const tested = new Set();
const chatterCodes = new Set();
let keyEls = new Map();
let layoutCodeSet = new Set();
let repeatCount = 0;
let chatterCount = 0;

function loadPrefs() {
	try {
		const saved = JSON.parse(localStorage.getItem(STORE_KEY) || 'null');
		if (saved) {
			if (saved.layout === 'ko' || saved.layout === 'ansi') els.layout.value = saved.layout;
			els.mac.checked = !!saved.mac;
			return;
		}
	} catch (e) { /* private mode */ }
	els.mac.checked = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
	els.layout.value = (navigator.language || '').startsWith('ko') ? 'ko' : 'ansi';
}

function savePrefs() {
	try {
		localStorage.setItem(STORE_KEY, JSON.stringify({ layout: els.layout.value, mac: els.mac.checked }));
	} catch (e) { /* private mode */ }
}

function render() {
	const layout = buildLayout({ korean: els.layout.value === 'ko', mac: els.mac.checked });
	els.board.textContent = '';
	keyEls = new Map();
	layout.forEach((section) => {
		const sec = document.createElement('div');
		sec.className = `kb-section kb-section--${section.id}`;
		sec.style.setProperty('--cols', section.units * 4);
		section.rows.forEach((row) => row.forEach((key) => {
			const div = document.createElement('div');
			div.style.gridColumn = `span ${key.w * 4}`;
			if (key.h > 1) div.style.gridRow = `span ${key.h}`;
			if (!key.code) {
				div.className = 'kb-gap';
			} else {
				div.className = 'kb-key';
				div.dataset.code = key.code;
				const label = document.createElement('span');
				label.textContent = key.label;
				div.appendChild(label);
				if (key.sub) {
					const sub = document.createElement('small');
					sub.textContent = key.sub;
					div.appendChild(sub);
				}
				div.title = key.code;
				keyEls.set(key.code, div);
				if (tested.has(key.code)) div.classList.add('is-tested');
				if (chatterCodes.has(key.code)) div.classList.add('is-chatter');
				if (rollover.has(key.code)) div.classList.add('is-down');
			}
			sec.appendChild(div);
		}));
		els.board.appendChild(sec);
	});
	layoutCodeSet = new Set(layoutCodes(layout));
	updateStats();
}

function updateStats() {
	const testedInLayout = [...tested].filter((c) => layoutCodeSet.has(c)).length;
	setText(els.tested, `${testedInLayout} / ${layoutCodeSet.size}`);
	setText(els.now, rollover.size);
	setText(els.max, rollover.max);
	setText(els.repeat, repeatCount);
	setText(els.chatter, chatterCount);
	setText(els.held, rollover.size ? rollover.list().join(' + ') : '-');
}

function modifiers(e) {
	const mods = [];
	if (e.shiftKey) mods.push('Shift');
	if (e.ctrlKey) mods.push('Ctrl');
	if (e.altKey) mods.push(els.mac.checked ? 'Option' : 'Alt');
	if (e.metaKey) mods.push(els.mac.checked ? 'Command' : 'Meta');
	if (e.getModifierState) {
		if (e.getModifierState('CapsLock')) mods.push('CapsLock 켜짐');
		if (e.getModifierState('NumLock')) mods.push('NumLock 켜짐');
	}
	return mods.length ? mods.join(', ') : '없음';
}

function showEvent(e) {
	setText(els.key, e.key === ' ' ? '(Space)' : e.key);
	setText(els.code, e.code || '(빈 값)');
	setText(els.keycode, e.keyCode);
	setText(els.location, `${e.location} (${LOCATION_NAMES[e.location] || '-'})`);
	setText(els.mods, modifiers(e));
	setText(els.isRepeat, e.repeat ? 'true' : 'false');
}

function logChatter(code, interval) {
	if (chatterCount === 1) els.chatterLog.textContent = '';
	const li = document.createElement('li');
	li.textContent = `${new Date().toLocaleTimeString()} · ${code} · ${Math.round(interval)}ms 만에 다시 눌림`;
	els.chatterLog.prepend(li);
	while (els.chatterLog.children.length > 20) els.chatterLog.lastChild.remove();
}

function onKeyDown(e) {
	const blockable = !e.ctrlKey && !e.metaKey;
	if (blockable && BLOCKED.has(e.code)) e.preventDefault();
	showEvent(e);
	if (!e.code) return;
	if (e.repeat) {
		repeatCount++;
		updateStats();
		return;
	}
	const interval = chatter.keydown(e.code, e.timeStamp, false);
	if (interval !== null) {
		chatterCount++;
		chatterCodes.add(e.code);
		logChatter(e.code, interval);
	}
	rollover.down(e.code);
	tested.add(e.code);
	const el = keyEls.get(e.code);
	if (el) {
		el.classList.add('is-down', 'is-tested');
		if (chatterCodes.has(e.code)) el.classList.add('is-chatter');
	}
	updateStats();
}

function releaseAll() {
	rollover.clear();
	keyEls.forEach((el) => el.classList.remove('is-down'));
	updateStats();
}

function onKeyUp(e) {
	const blockable = !e.ctrlKey && !e.metaKey;
	if (blockable && BLOCKED.has(e.code)) e.preventDefault();
	if (!e.code) return;
	// macOS swallows keyup of other keys while Command is held, so clear everything on Command up.
	if (e.code === 'MetaLeft' || e.code === 'MetaRight') {
		releaseAll();
		return;
	}
	rollover.up(e.code);
	const el = keyEls.get(e.code);
	if (el) el.classList.remove('is-down');
	updateStats();
}

function resetAll() {
	tested.clear();
	chatterCodes.clear();
	rollover.reset();
	chatter.reset();
	repeatCount = 0;
	chatterCount = 0;
	els.chatterLog.textContent = '';
	const li = document.createElement('li');
	li.className = 'tool-muted';
	li.textContent = '아직 없음';
	els.chatterLog.appendChild(li);
	[els.key, els.code, els.keycode, els.location, els.mods, els.isRepeat].forEach((el) => setText(el, '-'));
	render();
	els.area.focus();
}

els.area.addEventListener('keydown', onKeyDown);
els.area.addEventListener('keyup', onKeyUp);
els.area.addEventListener('blur', releaseAll);
els.area.addEventListener('focus', () => els.area.classList.add('is-focused'));
els.area.addEventListener('blur', () => els.area.classList.remove('is-focused'));
els.area.addEventListener('click', () => els.area.focus());
window.addEventListener('blur', releaseAll);
els.layout.addEventListener('change', () => { savePrefs(); render(); });
els.mac.addEventListener('change', () => { savePrefs(); render(); });
els.chatterMs.addEventListener('change', () => {
	const ms = Math.min(500, Math.max(5, Number(els.chatterMs.value) || 50));
	els.chatterMs.value = ms;
	chatter.setThreshold(ms);
});
els.reset.addEventListener('click', resetAll);

loadPrefs();
render();
