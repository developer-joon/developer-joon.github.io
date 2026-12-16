// Pure Hangul helpers for the typing practice page (no DOM).
//
// Keystroke rule (두벌식 표준 자판 기준):
// - 자판에 키가 하나로 있는 자모는 1타: 기본 자음, ㅏ ㅐ ㅑ ㅓ ㅔ ㅕ ㅗ ㅛ ㅜ ㅠ ㅡ ㅣ
// - Shift와 함께 누르는 ㄲ ㄸ ㅃ ㅆ ㅉ ㅒ ㅖ도 1타 (Shift는 세지 않는다)
// - 두 키를 이어 쳐야 하는 겹모음 ㅘ ㅙ ㅚ ㅝ ㅞ ㅟ ㅢ, 겹받침 ㄳ ㄵ ㄶ ㄺ ㄻ ㄼ ㄽ ㄾ ㄿ ㅀ ㅄ는 2타
// - 한글이 아닌 글자(공백, 문장부호, 숫자, 영문)는 1타
// 예: 닭 = ㄷ ㅏ ㄹ ㄱ = 4타, 까 = ㄲ ㅏ = 2타, 왜 = ㅇ ㅗ ㅐ = 3타

const CHO = 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ';
const JUNG = 'ㅏㅐㅑㅒㅓㅔㅕㅖㅗㅘㅙㅚㅛㅜㅝㅞㅟㅠㅡㅢㅣ';
const JONG = ['', 'ㄱ', 'ㄲ', 'ㄳ', 'ㄴ', 'ㄵ', 'ㄶ', 'ㄷ', 'ㄹ', 'ㄺ', 'ㄻ', 'ㄼ', 'ㄽ', 'ㄾ', 'ㄿ', 'ㅀ', 'ㅁ', 'ㅂ', 'ㅄ', 'ㅅ', 'ㅆ', 'ㅇ', 'ㅈ', 'ㅊ', 'ㅋ', 'ㅌ', 'ㅍ', 'ㅎ'];

const SPLIT = {
	'ㄳ': 'ㄱㅅ', 'ㄵ': 'ㄴㅈ', 'ㄶ': 'ㄴㅎ', 'ㄺ': 'ㄹㄱ', 'ㄻ': 'ㄹㅁ', 'ㄼ': 'ㄹㅂ', 'ㄽ': 'ㄹㅅ',
	'ㄾ': 'ㄹㅌ', 'ㄿ': 'ㄹㅍ', 'ㅀ': 'ㄹㅎ', 'ㅄ': 'ㅂㅅ',
	'ㅘ': 'ㅗㅏ', 'ㅙ': 'ㅗㅐ', 'ㅚ': 'ㅗㅣ', 'ㅝ': 'ㅜㅓ', 'ㅞ': 'ㅜㅔ', 'ㅟ': 'ㅜㅣ', 'ㅢ': 'ㅡㅣ',
};

// 두벌식 physical key layout: KeyboardEvent.code -> [normal, shifted]
export const KEYMAP = {
	KeyQ: ['ㅂ', 'ㅃ'], KeyW: ['ㅈ', 'ㅉ'], KeyE: ['ㄷ', 'ㄸ'], KeyR: ['ㄱ', 'ㄲ'], KeyT: ['ㅅ', 'ㅆ'],
	KeyY: ['ㅛ'], KeyU: ['ㅕ'], KeyI: ['ㅑ'], KeyO: ['ㅐ', 'ㅒ'], KeyP: ['ㅔ', 'ㅖ'],
	KeyA: ['ㅁ'], KeyS: ['ㄴ'], KeyD: ['ㅇ'], KeyF: ['ㄹ'], KeyG: ['ㅎ'],
	KeyH: ['ㅗ'], KeyJ: ['ㅓ'], KeyK: ['ㅏ'], KeyL: ['ㅣ'],
	KeyZ: ['ㅋ'], KeyX: ['ㅌ'], KeyC: ['ㅊ'], KeyV: ['ㅍ'], KeyB: ['ㅠ'], KeyN: ['ㅜ'], KeyM: ['ㅡ'],
};

export const ROWS = [
	['KeyQ', 'KeyW', 'KeyE', 'KeyR', 'KeyT', 'KeyY', 'KeyU', 'KeyI', 'KeyO', 'KeyP'],
	['KeyA', 'KeyS', 'KeyD', 'KeyF', 'KeyG', 'KeyH', 'KeyJ', 'KeyK', 'KeyL'],
	['KeyZ', 'KeyX', 'KeyC', 'KeyV', 'KeyB', 'KeyN', 'KeyM'],
];

// jamo -> { code, shift }
export const JAMO_KEY = {};
for (const code of Object.keys(KEYMAP)) {
	KEYMAP[code].forEach((j, i) => { JAMO_KEY[j] = { code, shift: i === 1 }; });
}

export function jamoFromEvent(code, shift) {
	const pair = KEYMAP[code];
	if (!pair) return null;
	return (shift && pair[1]) || pair[0];
}

// Split text into the sequence of 두벌식 key presses (Shift not counted).
export function keys(text) {
	const out = [];
	for (const ch of text) {
		const c = ch.charCodeAt(0);
		if (c >= 0xac00 && c <= 0xd7a3) {
			const s = c - 0xac00;
			pushJamo(out, CHO[Math.floor(s / 588)]);
			pushJamo(out, JUNG[Math.floor((s % 588) / 28)]);
			const t = JONG[s % 28];
			if (t) pushJamo(out, t);
		} else {
			pushJamo(out, ch);
		}
	}
	return out;
}

function pushJamo(out, j) {
	const split = SPLIT[j];
	if (split) out.push(split[0], split[1]);
	else out.push(j);
}

export function strokes(text) {
	return keys(text).length;
}

function isPrefix(a, b) {
	if (a.length > b.length) return false;
	for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
	return true;
}

// Per-character state of the target while the user types.
// While the IME is composing, the last typed syllable is unfinished: it is "pending"
// as long as its key sequence can still grow into the target (e.g. 달 on the way to 다리).
export function compare(typed, target, composing) {
	const t = Array.from(typed);
	const g = Array.from(target);
	const states = g.map((_, i) => {
		if (i >= t.length) return 'todo';
		if (composing && i === t.length - 1) {
			return isPrefix(keys(t[i]), keys(g.slice(i).join(''))) ? 'pending' : 'err';
		}
		return t[i] === g[i] ? 'ok' : 'err';
	});
	const extra = Math.max(0, t.length - g.length);
	return { states, extra };
}

// Final score for one finished line: correct characters and their keystrokes.
export function score(typed, target) {
	const t = Array.from(typed);
	const g = Array.from(target);
	let correct = 0;
	let okStrokes = 0;
	for (let i = 0; i < g.length; i++) {
		if (t[i] === g[i]) {
			correct++;
			okStrokes += strokes(g[i]);
		}
	}
	return { correct, total: Math.max(t.length, g.length), okStrokes };
}
