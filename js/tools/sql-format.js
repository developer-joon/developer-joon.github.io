import { $, copyText, store, setStatus } from './devplus-common.js';
import { formatSql, minifySql } from './sql-format-core.js';

const saved = store('sql-format');
const input = $('#sql-input');
const output = $('#sql-output');
const status = $('#sql-status');
const caseSelect = $('#sql-case');
const indentSelect = $('#sql-indent');

caseSelect.value = ['upper', 'lower', 'keep'].includes(saved.get('case')) ? saved.get('case') : 'upper';
indentSelect.value = ['2', '4', 'tab'].includes(saved.get('indent')) ? saved.get('indent') : '2';

function options() {
	saved.set('case', caseSelect.value);
	saved.set('indent', indentSelect.value);
	return {
		keywordCase: caseSelect.value,
		indent: indentSelect.value === 'tab' ? '\t' : ' '.repeat(Number(indentSelect.value)),
	};
}

function run(minify) {
	const sql = input.value;
	if (!sql.trim()) {
		setStatus(status, 'SQL을 입력하세요.', true);
		output.textContent = '';
		return;
	}
	const opts = options();
	const result = minify ? minifySql(sql, opts) : formatSql(sql, opts);
	output.textContent = result;
	setStatus(status, minify
		? `압축 완료: ${sql.length.toLocaleString()}자 → ${result.length.toLocaleString()}자 (주석 제거)`
		: `정리 완료: ${result.split('\n').length.toLocaleString()}줄`);
}

$('#sql-format').addEventListener('click', () => run(false));
$('#sql-minify').addEventListener('click', () => run(true));
$('#sql-copy').addEventListener('click', (event) => copyText(output.textContent, event.currentTarget));
input.addEventListener('keydown', (event) => {
	if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) { event.preventDefault(); run(false); }
});
