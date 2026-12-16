import { $, el, store, setStatus, debounce } from './devplus-common.js';
import { parseCron, nextRuns, describe, CronError } from './cron-core.js';

const saved = store('cron');
const input = $('#cron-input');
const zoneSelect = $('#cron-zone');
const status = $('#cron-status');
const desc = $('#cron-desc');
const fieldsBody = $('#cron-fields tbody');
const runsBody = $('#cron-runs tbody');
const result = $('#cron-result');

const OFFSETS = { KST: 540, UTC: 0 };
const FIELD_LABELS = [['second', '초'], ['minute', '분'], ['hour', '시'], ['dom', '일'], ['month', '월'], ['dow', '요일']];

input.value = saved.get('expr', '0 9 * * 1-5');
zoneSelect.value = saved.get('zone', 'KST') === 'UTC' ? 'UTC' : 'KST';

const pad = (n) => String(n).padStart(2, '0');
const WEEK = ['일', '월', '화', '수', '목', '금', '토'];

function formatIn(date, offsetMinutes, label) {
	const d = new Date(date.getTime() + offsetMinutes * 60000);
	return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} (${WEEK[d.getUTCDay()]}) ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())} ${label}`;
}

function relative(ms) {
	const s = Math.round(ms / 1000);
	if (s < 60) return `${s}초 후`;
	const m = Math.floor(s / 60);
	if (m < 60) return `${m}분 후`;
	const h = Math.floor(m / 60);
	if (h < 48) return `${h}시간 ${m % 60}분 후`;
	return `${Math.floor(h / 24)}일 후`;
}

function render() {
	const expr = input.value;
	saved.set('expr', expr);
	saved.set('zone', zoneSelect.value);
	let cron;
	try {
		cron = parseCron(expr);
	} catch (err) {
		result.hidden = true;
		setStatus(status, err instanceof CronError ? err.message : `해석 오류: ${err.message}`, true);
		return;
	}
	result.hidden = false;
	setStatus(status, cron.macro ? `${cron.macro} = ${cron.expression}` : `${cron.hasSeconds ? '6필드(초 포함)' : '5필드'} 표현식으로 해석했습니다.`);
	desc.textContent = `${describe(cron)} (${zoneSelect.value} 기준)`;

	fieldsBody.replaceChildren();
	for (const [key, label] of FIELD_LABELS) {
		if (key === 'second' && !cron.hasSeconds) continue;
		const field = cron[key];
		const values = [];
		field.set.forEach((on, v) => { if (on) values.push(v); });
		const shown = values.length > 24 ? `${values.slice(0, 24).join(', ')} … (${values.length}개)` : values.join(', ');
		fieldsBody.append(el('tr', {}, [
			el('th', { scope: 'row', text: label }),
			el('td', { class: 'devplus-mono', text: field.source }),
			el('td', { text: shown }),
		]));
	}

	const now = new Date();
	const offset = OFFSETS[zoneSelect.value];
	const runs = nextRuns(cron, now, 10, offset);
	runsBody.replaceChildren();
	if (!runs.length) {
		runsBody.append(el('tr', {}, [el('td', { colspan: '4', class: 'tool-error', text: '앞으로 30년 안에 실행되는 시각이 없습니다. 존재하지 않는 날짜(예: 2월 30일)인지 확인하세요.' })]));
		return;
	}
	runs.forEach((run, i) => {
		runsBody.append(el('tr', {}, [
			el('td', { text: String(i + 1) }),
			el('td', { class: 'devplus-mono', text: formatIn(run, 540, 'KST') }),
			el('td', { class: 'devplus-mono', text: formatIn(run, 0, 'UTC') }),
			el('td', { text: relative(run.getTime() - now.getTime()) }),
		]));
	});
}

input.addEventListener('input', debounce(render, 200));
zoneSelect.addEventListener('change', render);
for (const button of document.querySelectorAll('[data-cron]')) {
	button.addEventListener('click', () => { input.value = button.dataset.cron; render(); });
}
render();
