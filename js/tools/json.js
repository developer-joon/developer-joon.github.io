import { $, copyText, store } from './dev-common.js';

const saved = store('json');
const input = $('#json-input');
const output = $('#json-output');
const status = $('#json-status');
const indentSelect = $('#json-indent');
const sortBox = $('#json-sort');

indentSelect.value = saved.get('indent', '2');
sortBox.checked = saved.get('sort', '0') === '1';

export function sortKeys(value) {
	if (Array.isArray(value)) return value.map(sortKeys);
	if (value && typeof value === 'object') {
		const sorted = {};
		for (const key of Object.keys(value).sort()) sorted[key] = sortKeys(value[key]);
		return sorted;
	}
	return value;
}

// Browsers report JSON.parse errors differently: Chrome/Firefox include
// "line X column Y" or "position N"; Safari has no position at all.
export function errorPosition(message, text) {
	const lc = /line (\d+) column (\d+)/i.exec(message);
	if (lc) return { line: Number(lc[1]), column: Number(lc[2]) };
	const pos = /position (\d+)/i.exec(message);
	if (!pos) return null;
	const before = text.slice(0, Number(pos[1]));
	const lines = before.split('\n');
	return { line: lines.length, column: lines[lines.length - 1].length + 1 };
}

function showError(err, text) {
	const where = errorPosition(err.message, text);
	let detail = err.message;
	if (where) {
		const line = text.split('\n')[where.line - 1] ?? '';
		detail = `${where.line}행 ${where.column}열 근처\n\n${line}\n${' '.repeat(Math.max(0, where.column - 1))}^\n\n${err.message}`;
	}
	status.className = 'tool-error';
	status.textContent = '유효하지 않은 JSON입니다.';
	output.textContent = detail;
}

function run(minify) {
	const text = input.value;
	saved.set('indent', indentSelect.value);
	saved.set('sort', sortBox.checked ? '1' : '0');
	if (!text.trim()) {
		status.className = 'tool-muted';
		status.textContent = 'JSON을 입력하세요.';
		output.textContent = '';
		return;
	}
	let value;
	try {
		value = JSON.parse(text);
	} catch (err) {
		showError(err, text);
		return;
	}
	if (sortBox.checked) value = sortKeys(value);
	const indent = indentSelect.value === 'tab' ? '\t' : Number(indentSelect.value);
	const result = minify ? JSON.stringify(value) : JSON.stringify(value, null, indent);
	output.textContent = result;
	status.className = 'tool-muted';
	status.textContent = `유효한 JSON · ${new TextEncoder().encode(result).length.toLocaleString()} bytes`;
}

$('#json-pretty').addEventListener('click', () => run(false));
$('#json-minify').addEventListener('click', () => run(true));
$('#json-copy').addEventListener('click', (e) => copyText(output.textContent, e.currentTarget));
