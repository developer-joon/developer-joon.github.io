import { $, el, copyButton, debounce, bytesToHex } from './dev-common.js';

const ALGORITHMS = ['SHA-1', 'SHA-256', 'SHA-384', 'SHA-512'];

const textInput = $('#hash-text');
const fileInput = $('#hash-file');
const status = $('#hash-status');
const resultBody = $('#hash-result');
const upper = $('#hash-upper');

let lastDigests = null;
let runId = 0;

export async function digestAll(data) {
	const entries = await Promise.all(ALGORITHMS.map(async (alg) => [alg, bytesToHex(new Uint8Array(await crypto.subtle.digest(alg, data)))]));
	return Object.fromEntries(entries);
}

function render() {
	resultBody.replaceChildren();
	if (!lastDigests) return;
	for (const alg of ALGORITHMS) {
		const value = upper.checked ? lastDigests[alg].toUpperCase() : lastDigests[alg];
		resultBody.append(el('tr', {}, [
			el('th', { text: alg }),
			el('td', { class: 'tool-mono', text: value }),
			el('td', {}, [copyButton(() => value)]),
		]));
	}
}

async function hash(data, label) {
	const id = ++runId;
	status.className = 'tool-muted';
	status.textContent = '계산 중…';
	const digests = await digestAll(data);
	if (id !== runId) return; // a newer input replaced this one
	lastDigests = digests;
	status.textContent = label;
	render();
}

textInput.addEventListener('input', debounce(() => {
	fileInput.value = '';
	const bytes = new TextEncoder().encode(textInput.value);
	hash(bytes, `텍스트 ${bytes.length.toLocaleString()} bytes (UTF-8)`);
}, 200));

fileInput.addEventListener('change', async () => {
	const file = fileInput.files[0];
	if (!file) return;
	textInput.value = '';
	status.className = 'tool-muted';
	status.textContent = `${file.name} 읽는 중…`;
	try {
		const buffer = await file.arrayBuffer();
		hash(buffer, `파일 ${file.name} · ${file.size.toLocaleString()} bytes`);
	} catch {
		status.className = 'tool-error';
		status.textContent = '파일을 읽지 못했습니다. 파일이 너무 크면 브라우저 메모리가 부족할 수 있습니다.';
	}
});

upper.addEventListener('change', render);
hash(new Uint8Array(0), '빈 입력의 해시');
