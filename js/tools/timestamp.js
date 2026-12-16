import { $, el, copyButton, formatKST, relativeTime } from './dev-common.js';

const nowSec = $('#ts-now-sec');
const nowMs = $('#ts-now-ms');
const tsInput = $('#ts-input');
const tsResult = $('#ts-result');
const dtInput = $('#ts-datetime');
const dtZone = $('#ts-zone');
const dtResult = $('#ts-dt-result');

$('#ts-now-copy').append(copyButton(() => nowSec.textContent, '초 복사'), copyButton(() => nowMs.textContent, '밀리초 복사'));

function tick() {
	const now = Date.now();
	nowSec.textContent = String(Math.floor(now / 1000));
	nowMs.textContent = String(now);
}
tick();
setInterval(tick, 1000);

// Guess the unit from magnitude: up to 1e11 is seconds (until year 5138),
// then milliseconds, microseconds, nanoseconds.
export function detect(raw) {
	const value = raw.trim();
	if (!/^-?\d+(\.\d+)?$/.test(value)) throw new Error('숫자만 입력하세요.');
	const n = Number(value);
	const abs = Math.abs(n);
	if (abs < 1e11) return { ms: n * 1000, unit: '초(s)' };
	if (abs < 1e14) return { ms: n, unit: '밀리초(ms)' };
	if (abs < 1e17) return { ms: n / 1000, unit: '마이크로초(µs)' };
	return { ms: n / 1e6, unit: '나노초(ns)' };
}

// Convert a datetime-local value interpreted in the chosen zone to epoch ms.
export function toEpoch(value, zone) {
	const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?/.exec(value);
	if (!m) throw new Error('날짜와 시간을 입력하세요.');
	const [y, mo, d, h, mi, s = '0'] = m.slice(1);
	if (zone === 'local') return new Date(+y, mo - 1, +d, +h, +mi, +s).getTime();
	const utc = Date.UTC(+y, mo - 1, +d, +h, +mi, +s);
	return zone === 'kst' ? utc - 9 * 3600 * 1000 : utc;
}

function rows(target, pairs) {
	target.replaceChildren(...pairs.map(([label, value]) => el('tr', {}, [
		el('th', { text: label }),
		el('td', { class: 'tool-mono', text: value }),
		el('td', {}, [copyButton(() => value)]),
	])));
}

function error(target, message) {
	target.replaceChildren(el('tr', {}, [el('td', { class: 'tool-error', text: message })]));
}

function convertTimestamp() {
	if (!tsInput.value.trim()) { tsResult.replaceChildren(); return; }
	try {
		const { ms, unit } = detect(tsInput.value);
		const date = new Date(ms);
		if (Number.isNaN(date.getTime())) throw new Error('표현할 수 있는 날짜 범위를 벗어났습니다.');
		rows(tsResult, [
			['인식한 단위', unit],
			['KST (UTC+9)', formatKST(date)],
			['UTC (ISO 8601)', date.toISOString()],
			['브라우저 현지 시간', date.toString()],
			['지금 기준', relativeTime(ms - Date.now())],
		]);
	} catch (err) {
		error(tsResult, err.message);
	}
}

function convertDate() {
	if (!dtInput.value) { dtResult.replaceChildren(); return; }
	try {
		const ms = toEpoch(dtInput.value, dtZone.value);
		rows(dtResult, [
			['Unix 초', String(Math.floor(ms / 1000))],
			['Unix 밀리초', String(ms)],
			['UTC (ISO 8601)', new Date(ms).toISOString()],
		]);
	} catch (err) {
		error(dtResult, err.message);
	}
}

tsInput.addEventListener('input', convertTimestamp);
dtInput.addEventListener('input', convertDate);
dtZone.addEventListener('change', convertDate);
$('#ts-use-now').addEventListener('click', () => { tsInput.value = nowSec.textContent; convertTimestamp(); });
