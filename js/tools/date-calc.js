// 날짜 계산기. Dates are handled as plain {y, m, d} and converted to a day serial
// with Date.UTC, so the user's timezone can never shift a date by one day.
const KEY = 'breadlab.tools.date-calc.';
const DAY = 86400000;
const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];

// 관공서 공휴일 (대체공휴일·선거일 포함). 2026: 우주항공청 월력요항 + 노동절·제헌절 공휴일 지정(2026.5.1. 시행).
// 2027: 우주항공청 2027년도 월력요항(2026.6.29. 발표).
export const HOLIDAYS = {
	'2026-01-01': '1월 1일',
	'2026-02-16': '설날 연휴', '2026-02-17': '설날', '2026-02-18': '설날 연휴',
	'2026-03-01': '3·1절', '2026-03-02': '대체공휴일(3·1절)',
	'2026-05-01': '노동절',
	'2026-05-05': '어린이날',
	'2026-05-24': '부처님오신날', '2026-05-25': '대체공휴일(부처님오신날)',
	'2026-06-03': '전국동시지방선거일',
	'2026-06-06': '현충일',
	'2026-07-17': '제헌절',
	'2026-08-15': '광복절', '2026-08-17': '대체공휴일(광복절)',
	'2026-09-24': '추석 연휴', '2026-09-25': '추석', '2026-09-26': '추석 연휴',
	'2026-10-03': '개천절', '2026-10-05': '대체공휴일(개천절)',
	'2026-10-09': '한글날',
	'2026-12-25': '기독탄신일',
	'2027-01-01': '1월 1일',
	'2027-02-06': '설날 연휴', '2027-02-07': '설날', '2027-02-08': '설날 연휴', '2027-02-09': '대체공휴일(설날)',
	'2027-03-01': '3·1절',
	'2027-05-01': '노동절', '2027-05-03': '대체공휴일(노동절)',
	'2027-05-05': '어린이날',
	'2027-05-13': '부처님오신날',
	'2027-06-06': '현충일',
	'2027-07-17': '제헌절', '2027-07-19': '대체공휴일(제헌절)',
	'2027-08-15': '광복절', '2027-08-16': '대체공휴일(광복절)',
	'2027-09-14': '추석 연휴', '2027-09-15': '추석', '2027-09-16': '추석 연휴',
	'2027-10-03': '개천절', '2027-10-04': '대체공휴일(개천절)',
	'2027-10-09': '한글날', '2027-10-11': '대체공휴일(한글날)',
	'2027-12-25': '기독탄신일', '2027-12-27': '대체공휴일(기독탄신일)',
};
export const HOLIDAY_YEARS = [2026, 2027];

export function parseDate(s) {
	const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || '');
	if (!m) return null;
	const y = +m[1], mo = +m[2], d = +m[3];
	if (mo < 1 || mo > 12 || d < 1 || d > daysInMonth(y, mo)) return null;
	return { y, m: mo, d };
}
export const isLeap = (y) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
export const daysInMonth = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
export const serial = (dt) => Math.round(Date.UTC(dt.y, dt.m - 1, dt.d) / DAY);
export function fromSerial(n) {
	const x = new Date(n * DAY);
	return { y: x.getUTCFullYear(), m: x.getUTCMonth() + 1, d: x.getUTCDate() };
}
export const pad = (n) => String(n).padStart(2, '0');
export const iso = (dt) => `${dt.y}-${pad(dt.m)}-${pad(dt.d)}`;
export const weekday = (dt) => WEEKDAYS[new Date(Date.UTC(dt.y, dt.m - 1, dt.d)).getUTCDay()];
export const label = (dt) => `${dt.y}년 ${dt.m}월 ${dt.d}일 (${weekday(dt)})`;
export function today() {
	const n = new Date();
	return { y: n.getFullYear(), m: n.getMonth() + 1, d: n.getDate() };
}
export const diffDays = (a, b) => serial(b) - serial(a);
export const addDays = (dt, n) => fromSerial(serial(dt) + n);

// Month/year arithmetic clamps to the last day of the month (1/31 + 1개월 = 2/28 또는 2/29).
export function addMonths(dt, months) {
	const total = dt.y * 12 + (dt.m - 1) + months;
	const y = Math.floor(total / 12), m = (total % 12) + 1;
	return { y, m, d: Math.min(dt.d, daysInMonth(y, m)) };
}

// D-day. inclusive=true counts the start day as day 1 (기념일 방식).
export function dday(from, to, inclusive) {
	const n = diffDays(from, to);
	if (n > 0) return { text: `D-${n}`, n, detail: `${n.toLocaleString('ko-KR')}일 남음` };
	if (n === 0) return { text: 'D-Day', n, detail: inclusive ? '오늘이 1일째' : '오늘' };
	const past = -n;
	return inclusive
		? { text: `D+${past}`, n, detail: `오늘이 ${(past + 1).toLocaleString('ko-KR')}일째` }
		: { text: `D+${past}`, n, detail: `${past.toLocaleString('ko-KR')}일 지남` };
}

// 두 날짜 사이: 일수, 주+일, 개월+일 (a <= b 로 정렬해서 계산).
export function between(a, b, includeEnd) {
	let start = a, end = b;
	if (serial(a) > serial(b)) { start = b; end = a; }
	const days = diffDays(start, end) + (includeEnd ? 1 : 0);
	let months = (end.y - start.y) * 12 + (end.m - start.m);
	if (serial(addMonths(start, months)) > serial(end)) months -= 1;
	const restDays = diffDays(addMonths(start, months), end) + (includeEnd ? 1 : 0);
	return { days, weeks: Math.floor(days / 7), weekRest: days % 7, months, restDays, years: Math.floor(months / 12), yearMonths: months % 12 };
}

// 만 나이. 2/29 출생자는 평년에는 3/1에 나이가 오른다고 본다(민법 제160조 제3항: 해당일이 없으면 그 월의 말일로 기간 만료).
export function manAge(birth, ref) {
	let age = ref.y - birth.y;
	let bm = birth.m, bd = birth.d;
	if (bm === 2 && bd === 29 && !isLeap(ref.y)) { bm = 3; bd = 1; }
	if (ref.m < bm || (ref.m === bm && ref.d < bd)) age -= 1;
	return age;
}
export function nextBirthday(birth, ref) {
	for (const y of [ref.y, ref.y + 1]) {
		let cand = { y, m: birth.m, d: birth.d };
		if (birth.m === 2 && birth.d === 29 && !isLeap(y)) cand = { y, m: 3, d: 1 };
		if (serial(cand) >= serial(ref)) return cand;
	}
	return null;
}

export function anniversaries(start) {
	const list = [];
	for (const n of [100, 200, 300, 365, 400, 500, 600, 700, 800, 900, 1000, 1500, 2000, 3000]) {
		list.push({ name: `${n.toLocaleString('ko-KR')}일`, date: addDays(start, n - 1) });
	}
	for (let y = 1; y <= 10; y++) list.push({ name: `${y}주년`, date: addMonths(start, y * 12) });
	return list.sort((p, q) => serial(p.date) - serial(q.date));
}

// 근무일수: start..end 포함, 주말 제외, 선택 시 공휴일 제외.
export function workdays(a, b, excludeHolidays) {
	let s = serial(a), e = serial(b);
	if (s > e) [s, e] = [e, s];
	let count = 0, weekend = 0;
	const holidays = [];
	for (let n = s; n <= e; n++) {
		const dt = fromSerial(n);
		const wd = new Date(n * DAY).getUTCDay();
		if (wd === 0 || wd === 6) { weekend++; continue; }
		const h = HOLIDAYS[iso(dt)];
		if (excludeHolidays && h) { holidays.push({ date: dt, name: h }); continue; }
		count++;
	}
	const y1 = fromSerial(s).y, y2 = fromSerial(e).y;
	const covered = y1 >= HOLIDAY_YEARS[0] && y2 <= HOLIDAY_YEARS[HOLIDAY_YEARS.length - 1];
	return { count, total: e - s + 1, weekend, holidays, covered };
}

/* ---------------- DOM ---------------- */

function store(name, v) { try { localStorage.setItem(KEY + name, v); } catch (e) { /* private mode */ } }
function load(name) { try { return localStorage.getItem(KEY + name); } catch (e) { return null; } }

function init() {
	const root = document.getElementById('dc-app');
	if (!root) return;
	const $ = (id) => document.getElementById(id);
	const t = today();
	const fmt = (n) => n.toLocaleString('ko-KR');

	// tabs
	const tabs = root.querySelectorAll('.life-tabs [role="tab"]');
	function selectTab(id) {
		tabs.forEach((b) => {
			const on = b.dataset.panel === id;
			b.setAttribute('aria-selected', String(on));
			b.tabIndex = on ? 0 : -1;
			$(b.dataset.panel).hidden = !on;
		});
		store('tab', id);
	}
	tabs.forEach((b) => b.addEventListener('click', () => selectTab(b.dataset.panel)));
	const savedTab = load('tab');
	selectTab(savedTab && $(savedTab) ? savedTab : tabs[0].dataset.panel);

	// default dates
	root.querySelectorAll('input[type="date"][data-today]').forEach((el) => { if (!el.value) el.value = iso(t); });
	root.querySelectorAll('input[type="date"][data-saved]').forEach((el) => {
		const v = load('date.' + el.id);
		if (v && parseDate(v)) el.value = v;
		el.addEventListener('change', () => store('date.' + el.id, el.value));
	});

	const out = (id, lines) => {
		const el = $(id);
		el.textContent = '';
		lines.forEach((line, i) => {
			if (i) el.appendChild(document.createElement('br'));
			el.appendChild(document.createTextNode(line));
		});
	};
	const need = (id) => {
		const v = parseDate($(id).value);
		return v;
	};

	// D-day
	function renderDday() {
		const target = need('dc-dd-target');
		const base = need('dc-dd-base') || t;
		if (!target) return out('dc-dd-out', ['날짜를 선택하세요.']);
		const inc = $('dc-dd-inclusive').checked;
		const r = dday(base, target, inc);
		$('dc-dd-big').textContent = r.text;
		out('dc-dd-out', [`기준일 ${label(base)} → 대상일 ${label(target)}`, r.detail]);
	}
	['dc-dd-target', 'dc-dd-base', 'dc-dd-inclusive'].forEach((id) => $(id).addEventListener('input', renderDday));

	// add / subtract
	function renderAdd() {
		const base = need('dc-add-base');
		const n = parseInt($('dc-add-n').value, 10);
		if (!base || !Number.isFinite(n)) return out('dc-add-out', ['날짜와 숫자를 입력하세요.']);
		const sign = $('dc-add-sign').value === '-' ? -1 : 1;
		const unit = $('dc-add-unit').value;
		let r;
		if (unit === 'd') r = addDays(base, sign * n);
		else if (unit === 'w') r = addDays(base, sign * n * 7);
		else if (unit === 'm') r = addMonths(base, sign * n);
		else r = addMonths(base, sign * n * 12);
		const unitName = { d: '일', w: '주', m: '개월', y: '년' }[unit];
		$('dc-add-big').textContent = label(r);
		const lines = [`${label(base)} ${sign > 0 ? '+' : '-'} ${fmt(n)}${unitName}`];
		if ((unit === 'm' || unit === 'y') && r.d !== base.d) lines.push(`${r.m}월에는 ${base.d}일이 없어 그 달의 마지막 날로 맞췄습니다.`);
		out('dc-add-out', lines);
	}
	['dc-add-base', 'dc-add-n', 'dc-add-sign', 'dc-add-unit'].forEach((id) => $(id).addEventListener('input', renderAdd));

	// between
	function renderBetween() {
		const a = need('dc-bt-a'), b = need('dc-bt-b');
		if (!a || !b) return out('dc-bt-out', ['두 날짜를 선택하세요.']);
		const r = between(a, b, $('dc-bt-inc').checked);
		$('dc-bt-big').textContent = `${fmt(r.days)}일`;
		out('dc-bt-out', [
			`${fmt(r.weeks)}주 ${r.weekRest}일`,
			`${fmt(r.months)}개월 ${r.restDays}일` + (r.years ? ` (${r.years}년 ${r.yearMonths}개월 ${r.restDays}일)` : ''),
		]);
	}
	['dc-bt-a', 'dc-bt-b', 'dc-bt-inc'].forEach((id) => $(id).addEventListener('input', renderBetween));

	// age
	function renderAge() {
		const birth = need('dc-age-birth');
		const ref = need('dc-age-ref') || t;
		if (!birth) return out('dc-age-out', ['생년월일을 선택하세요.']);
		if (serial(birth) > serial(ref)) return out('dc-age-out', ['기준일이 생년월일보다 빠릅니다.']);
		const age = manAge(birth, ref);
		const nb = nextBirthday(birth, ref);
		$('dc-age-big').textContent = `만 ${age}세`;
		const lines = [
			`연 나이 ${ref.y - birth.y}세 (기준연도 - 출생연도) · 세는 나이 ${ref.y - birth.y + 1}세`,
			`태어난 날부터 ${fmt(diffDays(birth, ref))}일 지났습니다 (출생일을 1일로 세면 ${fmt(diffDays(birth, ref) + 1)}일째).`,
		];
		if (nb) {
			const left = diffDays(ref, nb);
			lines.push(left === 0 ? '오늘이 생일입니다.' : `다음 생일 ${label(nb)}까지 ${fmt(left)}일`);
		}
		if (birth.m === 2 && birth.d === 29) lines.push('2월 29일생은 평년에는 3월 1일에 나이가 한 살 오르는 것으로 계산했습니다.');
		out('dc-age-out', lines);
	}
	['dc-age-birth', 'dc-age-ref'].forEach((id) => $(id).addEventListener('input', renderAge));

	// anniversaries
	function renderAnniv() {
		const start = need('dc-an-start');
		const body = $('dc-an-body');
		body.textContent = '';
		if (!start) return;
		for (const a of anniversaries(start)) {
			const tr = document.createElement('tr');
			const left = diffDays(t, a.date);
			[a.name, label(a.date), left > 0 ? `D-${fmt(left)}` : left === 0 ? 'D-Day' : `${fmt(-left)}일 지남`].forEach((txt, i) => {
				const td = document.createElement('td');
				td.textContent = txt;
				if (i === 2) td.className = 'life-num';
				tr.appendChild(td);
			});
			if (left >= 0 && !body.querySelector('.is-next')) tr.className = 'is-next';
			body.appendChild(tr);
		}
		const next = body.querySelector('.is-next');
		if (next) next.style.fontWeight = '700';
	}
	$('dc-an-start').addEventListener('input', renderAnniv);

	// workdays
	function renderWork() {
		const a = need('dc-wk-a'), b = need('dc-wk-b');
		if (!a || !b) return out('dc-wk-out', ['기간을 선택하세요.']);
		const ex = $('dc-wk-hol').checked;
		const r = workdays(a, b, ex);
		$('dc-wk-big').textContent = `${fmt(r.count)}일`;
		const lines = [`전체 ${fmt(r.total)}일 중 주말 ${fmt(r.weekend)}일` + (ex ? `, 평일 공휴일 ${r.holidays.length}일 제외` : ' 제외')];
		if (ex && !r.covered) lines.push(`주의: 공휴일 데이터는 ${HOLIDAY_YEARS.join('·')}년만 들어 있습니다. 그 밖의 연도는 주말만 뺐습니다.`);
		if (ex && r.holidays.length) lines.push('제외한 공휴일: ' + r.holidays.map((h) => `${h.date.m}/${h.date.d} ${h.name}`).join(', '));
		out('dc-wk-out', lines);
	}
	['dc-wk-a', 'dc-wk-b', 'dc-wk-hol'].forEach((id) => $(id).addEventListener('input', renderWork));

	renderDday(); renderAdd(); renderBetween(); renderAge(); renderAnniv(); renderWork();
}

if (typeof document !== 'undefined') init();
