// Pure keyboard-test logic: layout data and counters. No DOM access, so it can be tested in Node.

// Key: [code, label, widthUnits=1, heightUnits=1]. A null code is an empty gap of the given width.
const k = (code, label, w = 1, h = 1) => ({ code, label, w, h });
const gap = (w) => ({ code: null, label: '', w, h: 1 });

const HANGUL = {
	KeyQ: 'ㅂ', KeyW: 'ㅈ', KeyE: 'ㄷ', KeyR: 'ㄱ', KeyT: 'ㅅ', KeyY: 'ㅛ', KeyU: 'ㅕ', KeyI: 'ㅑ', KeyO: 'ㅐ', KeyP: 'ㅔ',
	KeyA: 'ㅁ', KeyS: 'ㄴ', KeyD: 'ㅇ', KeyF: 'ㄹ', KeyG: 'ㅎ', KeyH: 'ㅗ', KeyJ: 'ㅓ', KeyK: 'ㅏ', KeyL: 'ㅣ',
	KeyZ: 'ㅋ', KeyX: 'ㅌ', KeyC: 'ㅊ', KeyV: 'ㅍ', KeyB: 'ㅠ', KeyN: 'ㅜ', KeyM: 'ㅡ',
};

const letters = (s) => s.split('').map((c) => k(`Key${c}`, c));

function mainBlock({ korean, mac }) {
	const fn = [k('Escape', 'Esc'), gap(1)];
	for (let i = 1; i <= 12; i++) {
		fn.push(k(`F${i}`, `F${i}`));
		if (i === 4 || i === 8) fn.push(gap(0.5));
	}
	const numbers = [k('Backquote', '`'), ...'1234567890'.split('').map((d) => k(`Digit${d}`, d)), k('Minus', '-'), k('Equal', '='), k('Backspace', mac ? 'delete' : 'Backspace', 2)];
	const top = [k('Tab', 'Tab', 1.5), ...letters('QWERTYUIOP'), k('BracketLeft', '['), k('BracketRight', ']'), k('Backslash', korean ? '₩' : '\\', 1.5)];
	const home = [k('CapsLock', mac ? 'caps lock' : 'Caps Lock', 1.75), ...letters('ASDFGHJKL'), k('Semicolon', ';'), k('Quote', "'"), k('Enter', mac ? 'return' : 'Enter', 2.25)];
	const bottom = [k('ShiftLeft', 'Shift', 2.25), ...letters('ZXCVBNM'), k('Comma', ','), k('Period', '.'), k('Slash', '/'), k('ShiftRight', 'Shift', 2.75)];
	let space;
	if (mac) {
		space = [k('ControlLeft', 'control', 1.25), k('AltLeft', 'option', 1.25), k('MetaLeft', 'command', 1.5), k('Space', '', 7), k('MetaRight', 'command', 1.5), k('AltRight', 'option', 1.25), k('ControlRight', 'control', 1.25)];
	} else if (korean) {
		// KS 106: 한자 and 한/영 keys beside the space bar.
		space = [k('ControlLeft', 'Ctrl', 1.25), k('MetaLeft', 'Win', 1.25), k('AltLeft', 'Alt', 1.25), k('Lang2', '한자', 1.25), k('Space', '', 3.75), k('Lang1', '한/영', 1.25), k('AltRight', 'Alt', 1.25), k('MetaRight', 'Win', 1.25), k('ContextMenu', 'Menu', 1.25), k('ControlRight', 'Ctrl', 1.25)];
	} else {
		space = [k('ControlLeft', 'Ctrl', 1.25), k('MetaLeft', 'Win', 1.25), k('AltLeft', 'Alt', 1.25), k('Space', '', 6.25), k('AltRight', 'Alt', 1.25), k('MetaRight', 'Win', 1.25), k('ContextMenu', 'Menu', 1.25), k('ControlRight', 'Ctrl', 1.25)];
	}
	const rows = [fn, numbers, top, home, bottom, space];
	if (korean) {
		rows.forEach((row) => row.forEach((key) => { if (HANGUL[key.code]) key.sub = HANGUL[key.code]; }));
	}
	return { id: 'main', units: 15, rows };
}

function navBlock({ mac }) {
	const rows = mac
		? [
			[k('F13', 'F13'), k('F14', 'F14'), k('F15', 'F15')],
			[k('Insert', 'fn'), k('Home', 'home'), k('PageUp', 'page up')],
			[k('Delete', 'del ⌦'), k('End', 'end'), k('PageDown', 'page down')],
		]
		: [
			[k('PrintScreen', 'PrtSc'), k('ScrollLock', 'ScrLk'), k('Pause', 'Pause')],
			[k('Insert', 'Ins'), k('Home', 'Home'), k('PageUp', 'PgUp')],
			[k('Delete', 'Del'), k('End', 'End'), k('PageDown', 'PgDn')],
		];
	rows.push([gap(3)]);
	rows.push([gap(1), k('ArrowUp', '↑'), gap(1)]);
	rows.push([k('ArrowLeft', '←'), k('ArrowDown', '↓'), k('ArrowRight', '→')]);
	return { id: 'nav', units: 3, rows };
}

function numpadBlock({ mac }) {
	const rows = mac
		? [
			[gap(4)],
			[k('NumLock', 'clear'), k('NumpadEqual', '='), k('NumpadDivide', '/'), k('NumpadMultiply', '*')],
			[k('Numpad7', '7'), k('Numpad8', '8'), k('Numpad9', '9'), k('NumpadSubtract', '-')],
			[k('Numpad4', '4'), k('Numpad5', '5'), k('Numpad6', '6'), k('NumpadAdd', '+')],
			[k('Numpad1', '1'), k('Numpad2', '2'), k('Numpad3', '3'), k('NumpadEnter', 'enter', 1, 2)],
			[k('Numpad0', '0', 2), k('NumpadDecimal', '.')],
		]
		: [
			[gap(4)],
			[k('NumLock', 'Num'), k('NumpadDivide', '/'), k('NumpadMultiply', '*'), k('NumpadSubtract', '-')],
			[k('Numpad7', '7'), k('Numpad8', '8'), k('Numpad9', '9'), k('NumpadAdd', '+', 1, 2)],
			[k('Numpad4', '4'), k('Numpad5', '5'), k('Numpad6', '6')],
			[k('Numpad1', '1'), k('Numpad2', '2'), k('Numpad3', '3'), k('NumpadEnter', 'Enter', 1, 2)],
			[k('Numpad0', '0', 2), k('NumpadDecimal', '.')],
		];
	return { id: 'numpad', units: 4, rows };
}

export function buildLayout({ korean = false, mac = false } = {}) {
	const opts = { korean, mac };
	return [mainBlock(opts), navBlock(opts), numpadBlock(opts)];
}

export function layoutCodes(layout) {
	const codes = [];
	layout.forEach((section) => section.rows.forEach((row) => row.forEach((key) => { if (key.code) codes.push(key.code); })));
	return codes;
}

// Tracks keys held at the same time (for N-key rollover tests).
export function createRolloverTracker() {
	const pressed = new Set();
	let max = 0;
	return {
		down(code) {
			pressed.add(code);
			if (pressed.size > max) max = pressed.size;
			return pressed.size;
		},
		up(code) {
			pressed.delete(code);
			return pressed.size;
		},
		clear() { pressed.clear(); },
		reset() { pressed.clear(); max = 0; },
		has(code) { return pressed.has(code); },
		get size() { return pressed.size; },
		get max() { return max; },
		list() { return [...pressed]; },
	};
}

// Flags a key that goes down again within thresholdMs of its previous (non-repeat) keydown.
export function createChatterDetector(thresholdMs = 50) {
	const lastDown = new Map();
	let threshold = thresholdMs;
	return {
		setThreshold(ms) { threshold = ms; },
		// Returns the interval in ms if it looks like chattering, otherwise null.
		keydown(code, time, repeat = false) {
			if (repeat) return null;
			const prev = lastDown.get(code);
			lastDown.set(code, time);
			if (prev === undefined) return null;
			const interval = time - prev;
			return interval >= 0 && interval < threshold ? interval : null;
		},
		reset() { lastDown.clear(); },
	};
}

export const LOCATION_NAMES = ['표준', '왼쪽', '오른쪽', '숫자패드'];
