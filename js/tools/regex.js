import { $, el, debounce, store } from './dev-common.js';

const TIMEOUT_MS = 1000;
const saved = store('regex');
const pattern = $('#re-pattern');
const text = $('#re-text');
const status = $('#re-status');
const preview = $('#re-preview');
const table = $('#re-matches');
const flagBoxes = [...document.querySelectorAll('.re-flag')];

let worker = null;
let timer = null;

pattern.value = saved.get('pattern', '(\\d{4})-(\\d{2})-(\\d{2})');
text.value = saved.get('text', '배포일: 2026-12-18, 회고: 2026-12-31');
const savedFlags = saved.get('flags', 'g');
for (const box of flagBoxes) box.checked = savedFlags.includes(box.value);

function stopWorker() {
	clearTimeout(timer);
	if (worker) worker.terminate();
	worker = null;
}

function setStatus(message, isError = false) {
	status.className = isError ? 'tool-error' : 'tool-muted';
	status.textContent = message;
}

function renderPreview(source, matches) {
	const nodes = [];
	let pos = 0;
	for (const m of matches) {
		if (m.index < pos) continue;
		nodes.push(source.slice(pos, m.index));
		nodes.push(el('mark', { class: m.text ? '' : 're-empty', text: m.text }));
		pos = m.index + m.text.length;
	}
	nodes.push(source.slice(pos));
	preview.replaceChildren(...nodes);
}

function renderTable(matches) {
	const groupCount = Math.max(0, ...matches.map((m) => m.groups.length));
	const names = matches[0] && matches[0].named ? Object.keys(matches[0].named) : [];
	const head = ['#', '위치', '매치', ...Array.from({ length: groupCount }, (_, i) => `그룹 ${i + 1}`), ...names.map((n) => `<${n}>`)];
	const rows = matches.map((m, i) => el('tr', {}, [
		el('td', { text: String(i + 1) }),
		el('td', { text: String(m.index) }),
		el('td', { class: 'tool-mono', text: m.text }),
		...Array.from({ length: groupCount }, (_, g) => el('td', { class: 'tool-mono', text: m.groups[g] ?? '(없음)' })),
		...names.map((n) => el('td', { class: 'tool-mono', text: m.named[n] ?? '(없음)' })),
	]));
	table.replaceChildren(el('thead', {}, [el('tr', {}, head.map((h) => el('th', { text: h })))]), el('tbody', {}, rows));
}

function run() {
	stopWorker();
	const flags = flagBoxes.filter((b) => b.checked).map((b) => b.value).join('');
	saved.set('pattern', pattern.value);
	saved.set('flags', flags);
	saved.set('text', text.value.slice(0, 5000));
	if (!pattern.value) {
		setStatus('정규식을 입력하세요.');
		preview.textContent = text.value;
		table.replaceChildren();
		return;
	}
	const source = text.value;
	worker = new Worker(new URL('./regex-worker.js', import.meta.url));
	worker.onmessage = ({ data }) => {
		stopWorker();
		if (data.error) {
			setStatus(`정규식 오류: ${data.error}`, true);
			preview.textContent = source;
			table.replaceChildren();
			return;
		}
		renderPreview(source, data.matches);
		renderTable(data.matches);
		setStatus(data.truncated
			? `매치가 너무 많아 처음 ${data.matches.length}개까지만 표시합니다.`
			: `${data.matches.length}개 매치`);
	};
	timer = setTimeout(() => {
		stopWorker();
		setStatus(`${TIMEOUT_MS / 1000}초 안에 끝나지 않아 중단했습니다. 중첩된 반복((a+)+ 같은 패턴)으로 백트래킹이 폭발했을 수 있습니다.`, true);
		preview.textContent = source;
		table.replaceChildren();
	}, TIMEOUT_MS);
	worker.postMessage({ pattern: pattern.value, flags, text: source });
}

const scheduled = debounce(run, 250);
pattern.addEventListener('input', scheduled);
text.addEventListener('input', scheduled);
for (const box of flagBoxes) box.addEventListener('change', run);
run();
