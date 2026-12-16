import { $, copyText, store, bytesToBase64, base64ToBytes, bytesToHex } from './dev-common.js';

const saved = store('encode');
const input = $('#enc-input');
const output = $('#enc-output');
const status = $('#enc-status');
const format = $('#enc-format');
const urlSafe = $('#enc-b64url');
const plus = $('#enc-plus');

format.value = saved.get('format', 'base64');

function syncOptions() {
	urlSafe.closest('label').hidden = format.value !== 'base64';
	plus.closest('label').hidden = format.value !== 'url';
	saved.set('format', format.value);
}

export function encode(text, fmt, { b64url = false, spaceAsPlus = false } = {}) {
	if (fmt === 'base64') return bytesToBase64(new TextEncoder().encode(text), b64url);
	const encoded = encodeURIComponent(text);
	return spaceAsPlus ? encoded.replace(/%20/g, '+') : encoded;
}

export function decode(text, fmt, { spaceAsPlus = false } = {}) {
	if (fmt === 'base64') {
		let bytes;
		try {
			bytes = base64ToBytes(text);
		} catch {
			throw new Error('올바른 Base64 문자열이 아닙니다.');
		}
		try {
			return { text: new TextDecoder('utf-8', { fatal: true }).decode(bytes) };
		} catch {
			return { text: bytesToHex(bytes), binary: true };
		}
	}
	try {
		return { text: decodeURIComponent(spaceAsPlus ? text.replace(/\+/g, ' ') : text) };
	} catch {
		throw new Error('잘못된 퍼센트 인코딩(%XX)이 있습니다.');
	}
}

function run(direction) {
	const options = { b64url: urlSafe.checked, spaceAsPlus: plus.checked };
	try {
		if (direction === 'encode') {
			output.value = encode(input.value, format.value, options);
			status.className = 'tool-muted';
			status.textContent = '인코딩 완료';
		} else {
			const result = decode(input.value, format.value, options);
			output.value = result.text;
			status.className = 'tool-muted';
			status.textContent = result.binary
				? 'UTF-8 텍스트가 아닌 바이너리라서 16진수(hex)로 표시합니다.'
				: '디코딩 완료';
		}
	} catch (err) {
		output.value = '';
		status.className = 'tool-error';
		status.textContent = err.message;
	}
}

format.addEventListener('change', syncOptions);
$('#enc-encode').addEventListener('click', () => run('encode'));
$('#enc-decode').addEventListener('click', () => run('decode'));
$('#enc-swap').addEventListener('click', () => { input.value = output.value; output.value = ''; });
$('#enc-copy').addEventListener('click', (e) => copyText(output.value, e.currentTarget));
syncOptions();
