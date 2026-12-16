import { $, copyText, store, setStatus } from './devplus-common.js';
import { loadAll, dump, CORE_SCHEMA, mergeTag } from './vendor/js-yaml-5.6.0.esm.min.js';

// YAML 1.2 core schema plus `<<` merge keys (common in docker-compose and CI files).
const LOAD_SCHEMA = CORE_SCHEMA.withTags(mergeTag);

const saved = store('yaml-json');
const input = $('#yj-input');
const output = $('#yj-output');
const status = $('#yj-status');
const indentSelect = $('#yj-indent');

indentSelect.value = ['2', '4'].includes(saved.get('indent')) ? saved.get('indent') : '2';

function indent() {
	saved.set('indent', indentSelect.value);
	return Number(indentSelect.value);
}

// JSON.parse error positions differ by browser; Safari gives none.
function jsonErrorPosition(message, text) {
	const lc = /line (\d+) column (\d+)/i.exec(message);
	if (lc) return { line: Number(lc[1]), column: Number(lc[2]) };
	const pos = /position (\d+)/i.exec(message);
	if (!pos) return null;
	const lines = text.slice(0, Number(pos[1])).split('\n');
	return { line: lines.length, column: lines[lines.length - 1].length + 1 };
}

function fail(summary, detail) {
	setStatus(status, summary, true);
	output.textContent = detail;
}

function yamlToJson() {
	const text = input.value;
	if (!text.trim()) { setStatus(status, 'YAML을 입력하세요.', true); output.textContent = ''; return; }
	let docs;
	try {
		docs = loadAll(text, { schema: LOAD_SCHEMA });
	} catch (err) {
		if (err && err.mark) {
			fail(`YAML 오류: ${err.mark.line + 1}행 ${err.mark.column + 1}열 — ${err.reason || err.message}`, err.message);
		} else {
			fail('YAML을 해석하지 못했습니다.', String(err && err.message ? err.message : err));
		}
		return;
	}
	const value = docs.length === 0 ? null : docs.length === 1 ? docs[0] : docs;
	let json;
	try {
		json = JSON.stringify(value, null, indent());
	} catch (err) {
		fail('JSON으로 바꿀 수 없는 값이 있습니다.', err.message);
		return;
	}
	output.textContent = json ?? 'null';
	setStatus(status, docs.length > 1
		? `YAML 문서 ${docs.length}개를 JSON 배열로 변환했습니다.`
		: 'YAML → JSON 변환 완료');
}

function jsonToYaml() {
	const text = input.value;
	if (!text.trim()) { setStatus(status, 'JSON을 입력하세요.', true); output.textContent = ''; return; }
	let value;
	try {
		value = JSON.parse(text);
	} catch (err) {
		const where = jsonErrorPosition(err.message, text);
		if (where) {
			const line = text.split('\n')[where.line - 1] ?? '';
			fail(`JSON 오류: ${where.line}행 ${where.column}열 근처`,
				`${line}\n${' '.repeat(Math.max(0, where.column - 1))}^\n\n${err.message}`);
		} else {
			fail('JSON 오류', err.message);
		}
		return;
	}
	try {
		output.textContent = dump(value, { indent: indent(), lineWidth: -1, noRefs: true });
		setStatus(status, 'JSON → YAML 변환 완료');
	} catch (err) {
		fail('YAML로 바꾸지 못했습니다.', err.message);
	}
}

$('#yj-to-json').addEventListener('click', yamlToJson);
$('#yj-to-yaml').addEventListener('click', jsonToYaml);
$('#yj-swap').addEventListener('click', () => {
	if (!output.textContent) return;
	input.value = output.textContent;
	output.textContent = '';
	setStatus(status, '결과를 입력 칸으로 옮겼습니다.');
});
$('#yj-copy').addEventListener('click', (event) => copyText(output.textContent, event.currentTarget));
indentSelect.addEventListener('change', () => saved.set('indent', indentSelect.value));
