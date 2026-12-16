// Pure cron parser for /tools/cron/ (no DOM). Vixie/cronie-style 5-field cron, plus an
// optional leading seconds field (6 fields), names (JAN, MON) and @macros.

export class CronError extends Error {}

const MONTH_NAMES = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const DOW_NAMES = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
const DOW_KO = ['일요일', '월요일', '화요일', '수요일', '목요일', '금요일', '토요일'];

const SPECS = {
	second: { label: '초', min: 0, max: 59 },
	minute: { label: '분', min: 0, max: 59 },
	hour: { label: '시', min: 0, max: 23 },
	dom: { label: '일', min: 1, max: 31 },
	month: { label: '월', min: 1, max: 12, names: MONTH_NAMES, nameBase: 1 },
	dow: { label: '요일', min: 0, max: 7, names: DOW_NAMES, nameBase: 0 },
};

export const MACROS = {
	'@yearly': '0 0 1 1 *',
	'@annually': '0 0 1 1 *',
	'@monthly': '0 0 1 * *',
	'@weekly': '0 0 * * 0',
	'@daily': '0 0 * * *',
	'@midnight': '0 0 * * *',
	'@hourly': '0 * * * *',
};

function quartzCheck(token, fieldLabel) {
	if (token.includes('?')) {
		throw new CronError(`${fieldLabel} 필드의 "?"는 Quartz·AWS EventBridge 문법입니다. 표준(Vixie) cron에는 없으니 "*"로 바꾸세요.`);
	}
	if (token.includes('#')) {
		throw new CronError(`${fieldLabel} 필드의 "#"(N번째 요일)은 Quartz·AWS 확장 문법이라 표준 cron에서는 해석하지 않습니다.`);
	}
	if (/^(L|LW|L-\d+|\d+L|\d+W|[A-Z]{3}L)$/i.test(token)) {
		throw new CronError(`${fieldLabel} 필드의 "L"/"W"(마지막 날, 가까운 평일)는 Quartz·AWS 확장 문법이라 표준 cron에서는 해석하지 않습니다.`);
	}
}

function parseValue(raw, spec, fieldLabel) {
	if (/^\d+$/.test(raw)) {
		const n = Number(raw);
		if (n < spec.min || n > spec.max) {
			throw new CronError(`${fieldLabel} 값 ${raw}이(가) 허용 범위 ${spec.min}~${spec.max}를 벗어났습니다.`);
		}
		return n;
	}
	if (spec.names) {
		const idx = spec.names.indexOf(raw.toUpperCase());
		if (idx >= 0) return idx + spec.nameBase;
	}
	throw new CronError(`${fieldLabel} 필드에서 "${raw}"을(를) 해석할 수 없습니다.`);
}

// Returns { source, items: [{ lo, hi, step, star, single, open }], set: Uint8Array, star }
export function parseField(source, key) {
	const spec = SPECS[key];
	const label = spec.label;
	if (source === '') throw new CronError(`${label} 필드가 비어 있습니다.`);
	const set = new Uint8Array(spec.max + 1);
	const items = [];
	for (const part of source.split(',')) {
		if (part === '') throw new CronError(`${label} 필드에 빈 항목이 있습니다(쉼표 확인).`);
		quartzCheck(part, label);
		const pieces = part.split('/');
		if (pieces.length > 2) throw new CronError(`${label} 필드 "${part}"에 "/"가 두 번 있습니다.`);
		const [rangePart, stepPart] = pieces;
		let step = 1;
		if (stepPart !== undefined) {
			if (!/^\d+$/.test(stepPart) || Number(stepPart) < 1) {
				throw new CronError(`${label} 필드 "${part}"의 간격은 1 이상의 정수여야 합니다.`);
			}
			step = Number(stepPart);
		}
		let lo;
		let hi;
		let star = false;
		let single = false;
		if (rangePart === '*') {
			lo = spec.min;
			hi = key === 'dow' ? 6 : spec.max;
			star = true;
		} else if (rangePart.includes('-')) {
			const bounds = rangePart.split('-');
			if (bounds.length !== 2) throw new CronError(`${label} 필드 범위 "${rangePart}"가 올바르지 않습니다.`);
			lo = parseValue(bounds[0], spec, label);
			hi = parseValue(bounds[1], spec, label);
			if (lo > hi) throw new CronError(`${label} 필드 범위 "${rangePart}"의 시작이 끝보다 큽니다. 표준 cron은 거꾸로 된 범위를 허용하지 않습니다.`);
		} else {
			lo = parseValue(rangePart, spec, label);
			// "a/n" means "from a to max every n" (Vixie cron behaviour).
			hi = stepPart !== undefined ? (key === 'dow' ? 6 : spec.max) : lo;
			single = stepPart === undefined;
			if (key === 'dow' && lo === 7 && stepPart !== undefined) hi = 7;
		}
		for (let v = lo; v <= hi; v += step) set[key === 'dow' && v === 7 ? 0 : v] = 1;
		const open = !star && !single && !rangePart.includes('-'); // "a/n"
		items.push({ lo, hi, step, star, single, open });
	}
	return { source, items, set, star: source.startsWith('*') };
}

export function parseCron(expression) {
	let expr = expression.trim().replace(/\s+/g, ' ');
	if (!expr) throw new CronError('cron 표현식을 입력하세요.');
	let macro = null;
	if (expr.startsWith('@')) {
		const name = expr.toLowerCase();
		if (name === '@reboot') throw new CronError('@reboot는 부팅 시 한 번 실행하는 특수 문자열이라 다음 실행 시각을 계산할 수 없습니다.');
		if (!MACROS[name]) throw new CronError(`알 수 없는 매크로 ${expr}입니다. @yearly, @annually, @monthly, @weekly, @daily, @midnight, @hourly를 지원합니다.`);
		macro = name;
		expr = MACROS[name];
	}
	const parts = expr.split(' ');
	if (parts.length === 7) {
		throw new CronError('필드가 7개입니다. 초·연도를 포함한 Quartz 형식으로 보입니다. 이 도구는 5필드(표준)와 6필드(맨 앞이 초)만 해석합니다.');
	}
	if (parts.length !== 5 && parts.length !== 6) {
		throw new CronError(`필드가 ${parts.length}개입니다. "분 시 일 월 요일" 5개(또는 맨 앞에 초를 붙인 6개)여야 합니다.`);
	}
	const hasSeconds = parts.length === 6;
	if (hasSeconds && /^\d{4}(-\d{4})?$/.test(parts[5])) {
		throw new CronError('마지막 필드가 연도처럼 보입니다. AWS EventBridge의 "분 시 일 월 요일 연도" 형식은 지원하지 않습니다. 6필드는 맨 앞을 초로 해석합니다.');
	}
	const [second, minute, hour, dom, month, dow] = hasSeconds ? parts : ['0', ...parts];
	return {
		expression: expr,
		macro,
		hasSeconds,
		second: parseField(second, 'second'),
		minute: parseField(minute, 'minute'),
		hour: parseField(hour, 'hour'),
		dom: parseField(dom, 'dom'),
		month: parseField(month, 'month'),
		dow: parseField(dow, 'dow'),
	};
}

// Vixie cron: if either day field starts with "*", both must match (AND);
// if both are restricted, either may match (OR).
export function dayMatches(cron, dayOfMonth, weekday) {
	const domOk = cron.dom.set[dayOfMonth] === 1;
	const dowOk = cron.dow.set[weekday] === 1;
	if (cron.dom.star || cron.dow.star) return domOk && dowOk;
	return domOk || dowOk;
}

// Next `count` run times strictly after `from` (Date), evaluating the schedule in a
// fixed UTC offset (minutes). KST is UTC+9 with no daylight saving time.
// Returns an array of Date objects (absolute instants).
export function nextRuns(cron, from, count = 10, offsetMinutes = 540, maxYears = 30) {
	const shift = offsetMinutes * 60000;
	const unit = cron.hasSeconds ? 1000 : 60000;
	let t = Math.floor((from.getTime() + shift) / unit) * unit + unit; // wall-clock ms
	const lastYear = new Date(t).getUTCFullYear() + maxYears;
	const runs = [];
	while (runs.length < count) {
		const d = new Date(t);
		const y = d.getUTCFullYear();
		if (y > lastYear) break;
		const mo = d.getUTCMonth();
		const day = d.getUTCDate();
		const h = d.getUTCHours();
		const mi = d.getUTCMinutes();
		if (!cron.month.set[mo + 1]) { t = Date.UTC(y, mo + 1, 1); continue; }
		if (!dayMatches(cron, day, d.getUTCDay())) { t = Date.UTC(y, mo, day + 1); continue; }
		if (!cron.hour.set[h]) { t = Date.UTC(y, mo, day, h + 1); continue; }
		if (!cron.minute.set[mi]) { t = Date.UTC(y, mo, day, h, mi + 1); continue; }
		if (cron.hasSeconds && !cron.second.set[d.getUTCSeconds()]) { t += 1000; continue; }
		runs.push(new Date(t - shift));
		t += unit;
	}
	return runs;
}

// ---------- Korean description ----------

const pad = (n) => String(n).padStart(2, '0');

const UNIT = {
	second: { fmt: (v) => `${v}초`, step: '초' },
	minute: { fmt: (v) => `${v}분`, step: '분' },
	hour: { fmt: (v) => `${v}시`, step: '시간' },
	dom: { fmt: (v) => `${v}일`, step: '일' },
	month: { fmt: (v) => `${v}월`, step: '개월' },
	dow: { fmt: (v) => DOW_KO[v % 7], step: '일' },
};

function isAll(field) {
	return field.items.length === 1 && field.items[0].star && field.items[0].step === 1;
}

function singles(field) {
	return field.items.every((item) => item.single) ? field.items.map((item) => item.lo) : null;
}

function describeField(field, key) {
	const { fmt, step } = UNIT[key];
	return field.items.map((item) => {
		if (item.single) return fmt(item.lo);
		const range = `${fmt(item.lo)}~${fmt(item.hi)}`;
		if (item.step === 1) return item.star ? `매${step}` : range;
		if (item.star) return `${item.step}${step}마다`;
		if (item.open) {
			return `${fmt(item.lo)}부터 ${item.step}${step}마다`;
		}
		return `${range} 사이 ${item.step}${step}마다`;
	}).join(', ');
}

function describeTime(cron) {
	const H = cron.hour;
	const M = cron.minute;
	const S = cron.second;
	const hs = singles(H);
	const ms = singles(M);
	const ss = cron.hasSeconds ? singles(S) : [0];
	if (hs && ms && ss && hs.length * ms.length * ss.length <= 6) {
		const times = [];
		for (const h of hs) for (const m of ms) for (const s of ss) {
			times.push(cron.hasSeconds && s !== 0 ? `${pad(h)}:${pad(m)}:${pad(s)}` : `${pad(h)}:${pad(m)}`);
		}
		return times.join(', ');
	}
	let time;
	if (isAll(H)) {
		if (isAll(M)) time = '매분';
		else time = ms ? `매시 ${describeField(M, 'minute')}` : describeField(M, 'minute');
	} else if (isAll(M)) {
		time = `${describeField(H, 'hour')} 동안 매분`;
	} else if (ms) {
		time = `${describeField(H, 'hour')} ${describeField(M, 'minute')}`;
	} else {
		time = `${describeField(H, 'hour')} 동안 ${describeField(M, 'minute')}`;
	}
	if (cron.hasSeconds) {
		if (isAll(S)) time = time === '매분' ? '매초' : `${time} 매초`;
		else if (time === '매분' && !ss) time = describeField(S, 'second');
		else if (!(ss && ss.length === 1 && ss[0] === 0)) time = `${time} ${describeField(S, 'second')}`;
	}
	return time;
}

function describeDays(cron) {
	const monthAll = isAll(cron.month);
	const domAll = isAll(cron.dom);
	const dowAll = isAll(cron.dow);
	const monthly = monthAll ? '매월 ' : '';
	const dom = `${monthly}${describeField(cron.dom, 'dom')}`;
	const dow = `매주 ${describeField(cron.dow, 'dow')}`;
	let days;
	if (domAll && dowAll) days = '매일';
	else if (!cron.dom.star && !cron.dow.star) days = `${dom} 또는 ${dow}`;
	else if (!domAll && !dowAll) days = `${dow} 중 일(日) 필드 "${cron.dom.source}"에도 맞는 날`;
	else if (!domAll) days = dom;
	else days = dow;
	const months = monthAll ? '' : `${describeField(cron.month, 'month')}`;
	return [months, days].filter(Boolean).join(' ');
}

export function describe(cron) {
	const days = describeDays(cron);
	const time = describeTime(cron);
	if (days === '매일' && (time === '매분' || time === '매초')) return `${time} 실행`;
	return `${days} ${time}${time.endsWith('마다') || time.endsWith('매분') || time.endsWith('매초') ? '' : '에'} 실행`;
}
