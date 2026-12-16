import { $, el, copyText, store, setStatus } from './devplus-common.js';
import { diffLines, diffChars, sideBySide, unifiedHunks, unifiedText, stats, DiffTooLargeError } from './diff-core.js';

const MAX_RENDER_ROWS = 5000;

const saved = store('diff');
const inputA = $('#diff-a');
const inputB = $('#diff-b');
const ignoreWs = $('#diff-ignore-ws');
const ignoreCase = $('#diff-ignore-case');
const fullView = $('#diff-full');
const viewSelect = $('#diff-view');
const status = $('#diff-status');
const output = $('#diff-output');
let lastUnified = '';
let hasResult = false;

ignoreWs.checked = saved.get('ignoreWs', '0') === '1';
ignoreCase.checked = saved.get('ignoreCase', '0') === '1';
fullView.checked = saved.get('full', '0') === '1';
viewSelect.value = saved.get('view', 'split') === 'unified' ? 'unified' : 'split';

function saveOptions() {
	saved.set('ignoreWs', ignoreWs.checked ? '1' : '0');
	saved.set('ignoreCase', ignoreCase.checked ? '1' : '0');
	saved.set('full', fullView.checked ? '1' : '0');
	saved.set('view', viewSelect.value);
}

function segments(parts, cls) {
	const frag = document.createDocumentFragment();
	for (const part of parts) {
		if (part.changed) frag.append(el('span', { class: cls, text: part.text }));
		else frag.append(document.createTextNode(part.text));
	}
	return frag;
}

function codeCell(kind, content) {
	const td = el('td', { class: `diff-code diff-${kind}` });
	if (typeof content === 'string') td.textContent = content;
	else if (content) td.append(content);
	return td;
}

function numCell(n) {
	return el('td', { class: 'diff-num', text: n === undefined ? '' : String(n + 1) });
}

function renderSplit(hunks, linesA, linesB) {
	const table = el('table', { class: 'diff-table diff-table--split' });
	const tbody = el('tbody');
	let count = 0;
	for (const hunk of hunks) {
		if (count >= MAX_RENDER_ROWS) break;
		if (!fullView.checked) {
			const tr = el('tr', { class: 'diff-hunk' });
			tr.append(el('td', { colspan: '4', text: hunk.header }));
			tbody.append(tr);
		}
		for (const row of sideBySide(hunk.lines)) {
			if (count++ >= MAX_RENDER_ROWS) break;
			const tr = el('tr');
			if (row.type === 'equal') {
				tr.append(numCell(row.a), codeCell('equal', linesA[row.a]), numCell(row.b), codeCell('equal', linesB[row.b]));
			} else if (row.type === 'change') {
				const inline = diffChars(linesA[row.a], linesB[row.b]);
				tr.append(
					numCell(row.a), codeCell('del', inline ? segments(inline.left, 'diff-char-del') : linesA[row.a]),
					numCell(row.b), codeCell('ins', inline ? segments(inline.right, 'diff-char-ins') : linesB[row.b]),
				);
			} else if (row.type === 'delete') {
				tr.append(numCell(row.a), codeCell('del', linesA[row.a]), numCell(), codeCell('empty', ''));
			} else {
				tr.append(numCell(), codeCell('empty', ''), numCell(row.b), codeCell('ins', linesB[row.b]));
			}
			tbody.append(tr);
		}
	}
	table.append(tbody);
	return { node: table, truncated: count > MAX_RENDER_ROWS };
}

function renderUnified(hunks, linesA, linesB) {
	const table = el('table', { class: 'diff-table diff-table--unified' });
	const tbody = el('tbody');
	let count = 0;
	for (const hunk of hunks) {
		if (count >= MAX_RENDER_ROWS) break;
		if (!fullView.checked) {
			const tr = el('tr', { class: 'diff-hunk' });
			tr.append(el('td', { colspan: '3', text: hunk.header }));
			tbody.append(tr);
		}
		// Pair delete/insert runs so changed lines get char-level highlight here too.
		const rows = sideBySide(hunk.lines);
		const dels = [];
		const ins = [];
		const flush = () => {
			for (const r of dels) tbody.append(r);
			for (const r of ins) tbody.append(r);
			dels.length = 0;
			ins.length = 0;
		};
		for (const row of rows) {
			if (count++ >= MAX_RENDER_ROWS) break;
			if (row.type === 'equal') {
				flush();
				const tr = el('tr');
				tr.append(numCell(row.a), numCell(row.b), codeCell('equal', ' ' + linesA[row.a]));
				tbody.append(tr);
				continue;
			}
			let inline = null;
			if (row.type === 'change') inline = diffChars(linesA[row.a], linesB[row.b]);
			if (row.a !== undefined) {
				const tr = el('tr');
				const content = document.createDocumentFragment();
				content.append('-');
				content.append(inline ? segments(inline.left, 'diff-char-del') : linesA[row.a]);
				tr.append(numCell(row.a), numCell(), codeCell('del', content));
				dels.push(tr);
			}
			if (row.b !== undefined) {
				const tr = el('tr');
				const content = document.createDocumentFragment();
				content.append('+');
				content.append(inline ? segments(inline.right, 'diff-char-ins') : linesB[row.b]);
				tr.append(numCell(), numCell(row.b), codeCell('ins', content));
				ins.push(tr);
			}
		}
		flush();
	}
	table.append(tbody);
	return { node: table, truncated: count > MAX_RENDER_ROWS };
}

function run() {
	saveOptions();
	hasResult = true;
	output.replaceChildren();
	lastUnified = '';
	let result;
	try {
		result = diffLines(inputA.value, inputB.value, {
			ignoreWhitespace: ignoreWs.checked,
			ignoreCase: ignoreCase.checked,
		});
	} catch (err) {
		setStatus(status, err instanceof DiffTooLargeError ? err.message : `비교 중 오류: ${err.message}`, true);
		return;
	}
	const { linesA, linesB, ops } = result;
	const { added, removed } = stats(ops);
	const context = fullView.checked ? Infinity : 3;
	const hunks = fullView.checked
		? [{ header: '', lines: ops.map((op) => ({ ...op })) }]
		: unifiedHunks(ops, linesA, linesB, context);
	lastUnified = unifiedText(unifiedHunks(ops, linesA, linesB, 3), '원본', '변경본');
	if (!added && !removed) {
		setStatus(status, `두 텍스트가 같습니다. (원본 ${linesA.length}줄, 변경본 ${linesB.length}줄${ignoreWs.checked || ignoreCase.checked ? ', 무시 옵션 적용' : ''})`);
		if (!fullView.checked) return;
	} else {
		setStatus(status, `추가 ${added}줄, 삭제 ${removed}줄 (원본 ${linesA.length}줄, 변경본 ${linesB.length}줄)`);
	}
	const rendered = viewSelect.value === 'unified'
		? renderUnified(hunks, linesA, linesB)
		: renderSplit(hunks, linesA, linesB);
	output.append(rendered.node);
	if (rendered.truncated) {
		output.append(el('p', { class: 'tool-muted', text: `화면에는 처음 ${MAX_RENDER_ROWS.toLocaleString()}줄만 표시했습니다. 전체 결과는 "unified diff 복사"로 받으세요.` }));
	}
}

$('#diff-run').addEventListener('click', run);
$('#diff-swap').addEventListener('click', () => {
	[inputA.value, inputB.value] = [inputB.value, inputA.value];
	if (hasResult) run();
});
$('#diff-copy').addEventListener('click', (event) => {
	if (!lastUnified) run();
	copyText(lastUnified, event.currentTarget);
});
for (const control of [ignoreWs, ignoreCase, fullView, viewSelect]) {
	control.addEventListener('change', () => { saveOptions(); if (hasResult) run(); });
}
for (const area of [inputA, inputB]) {
	area.addEventListener('keydown', (event) => {
		if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) { event.preventDefault(); run(); }
	});
}
