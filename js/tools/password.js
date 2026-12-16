// Nothing on this page is stored: no localStorage, no network requests.
import { $, el, copyText, setStatus } from './devplus-common.js';
import {
	buildSets, generatePassword, passwordEntropy, generatePassphrase, passphraseEntropy, strengthLabel,
} from './password-core.js';
import { EFF_SHORT_WORDS } from './password-words.js';

const form = {
	modePassword: $('#pw-mode-password'),
	length: $('#pw-length'),
	lengthOut: $('#pw-length-out'),
	lower: $('#pw-lower'),
	upper: $('#pw-upper'),
	digits: $('#pw-digits'),
	symbols: $('#pw-symbols'),
	ambiguous: $('#pw-ambiguous'),
	requireEach: $('#pw-require'),
	words: $('#pw-words'),
	wordsOut: $('#pw-words-out'),
	separator: $('#pw-separator'),
	capitalize: $('#pw-capitalize'),
	count: $('#pw-count'),
};
const passwordOptions = $('#pw-password-options');
const phraseOptions = $('#pw-phrase-options');
const status = $('#pw-status');
const entropyOut = $('#pw-entropy');
const list = $('#pw-list');
let results = [];

function clampInt(input, min, max) {
	const n = Math.min(max, Math.max(min, Math.round(Number(input.value) || min)));
	input.value = String(n);
	return n;
}

function generate() {
	const isPassword = form.modePassword.checked;
	passwordOptions.hidden = !isPassword;
	phraseOptions.hidden = isPassword;
	form.lengthOut.textContent = form.length.value;
	form.wordsOut.textContent = form.words.value;
	const count = clampInt(form.count, 1, 50);
	let bits;
	try {
		if (isPassword) {
			const length = Number(form.length.value);
			const sets = buildSets({
				lower: form.lower.checked, upper: form.upper.checked, digits: form.digits.checked,
				symbols: form.symbols.checked, excludeAmbiguous: form.ambiguous.checked,
			});
			const requireEach = form.requireEach.checked;
			results = Array.from({ length: count }, () => generatePassword(length, sets, { requireEach }));
			bits = passwordEntropy(length, sets, requireEach);
			setStatus(status, `문자 ${sets.join('').length}종 중에서 ${length}자`);
		} else {
			const words = Number(form.words.value);
			results = Array.from({ length: count }, () => generatePassphrase(EFF_SHORT_WORDS, words, {
				separator: form.separator.value, capitalize: form.capitalize.checked,
			}));
			bits = passphraseEntropy(words, EFF_SHORT_WORDS.length);
			setStatus(status, `단어 ${EFF_SHORT_WORDS.length.toLocaleString()}개 목록에서 ${words}개`);
		}
	} catch (err) {
		results = [];
		list.replaceChildren();
		entropyOut.textContent = '';
		setStatus(status, err.message, true);
		return;
	}
	entropyOut.textContent = `엔트로피 약 ${bits.toFixed(1)}비트 · ${strengthLabel(bits)}`;
	list.replaceChildren(...results.map((value) => {
		const button = el('button', { type: 'button', class: 'tool-btn tool-btn--ghost pw-copy', text: '복사' });
		button.addEventListener('click', () => copyText(value, button));
		return el('li', {}, [el('code', { class: 'pw-value', text: value }), button]);
	}));
}

for (const input of document.querySelectorAll('#pw-form input, #pw-form select')) {
	input.addEventListener(input.type === 'range' ? 'input' : 'change', generate);
}
$('#pw-generate').addEventListener('click', generate);
$('#pw-copy-all').addEventListener('click', (event) => copyText(results.join('\n'), event.currentTarget));
generate();
