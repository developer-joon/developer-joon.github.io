import { MIN_WAGE, WEEKS_PER_MONTH, weeklyHolidayHours, monthlyBaseHours, premiumPay, deduction, hourlyFromMonthly } from './labor-rules.js';
import { won, num, readNumber, el, table, list, bindAll, defaultYear } from './labor-ui.js';

const $ = (id) => document.getElementById(id);

function selectedYear() {
	return Number($('hw-year').value);
}

function renderPay() {
	const out = $('hw-result');
	out.replaceChildren();
	const year = selectedYear();
	const minWage = MIN_WAGE[year];
	const hourly = readNumber($('hw-hourly'));
	const weekly = readNumber($('hw-weekly'));
	const attended = $('hw-attend').checked;
	const fivePlus = $('hw-fiveplus').checked;
	const extra = { overtime: readNumber($('hw-overtime')), night: readNumber($('hw-night')), holiday: readNumber($('hw-holiday')) };
	const mode = document.querySelector('input[name="hw-deduct"]:checked').value;

	if (hourly <= 0 || weekly <= 0) {
		out.appendChild(el('p', 'tool-muted', '시급과 주 소정근로시간을 입력하세요.'));
		return;
	}
	if (weekly > 40) {
		out.appendChild(el('p', 'tool-error', '소정근로시간은 법정근로시간(주 40시간) 안에서 정합니다. 40시간을 넘는 시간은 아래 연장근로 칸에 넣으세요.'));
		return;
	}

	const holidayHours = weeklyHolidayHours(weekly, attended);
	const holidayPay = hourly * holidayHours;
	const premium = premiumPay(hourly, extra, fivePlus);
	const weekBase = hourly * weekly;
	const weekTotal = weekBase + holidayPay + premium.total;
	const monthHours = monthlyBaseHours(weekly, holidayHours);
	const monthBase = hourly * monthHours;
	const monthExtra = premium.total * WEEKS_PER_MONTH;
	const monthGross = monthBase + monthExtra;
	const ded = deduction(monthGross, mode);

	out.appendChild(el('h3', '', '주휴수당'));
	if (weekly < 15) {
		out.appendChild(el('p', 'labor-warn', `주 ${num(weekly)}시간은 15시간 미만이라 주휴수당 대상이 아닙니다 (근로기준법 제18조제3항).`));
	} else if (!attended) {
		out.appendChild(el('p', 'labor-warn', '그 주의 소정근로일을 개근하지 않으면 주휴수당이 생기지 않습니다 (근로기준법 시행령 제30조제1항).'));
	} else {
		out.appendChild(el('p', 'labor-big', won(holidayPay)));
		out.appendChild(el('p', 'tool-muted', `주휴시간 = min(${num(weekly)}, 40) ÷ 40 × 8 = ${num(holidayHours)}시간 → ${num(holidayHours)} × ${won(hourly)}`));
	}

	out.appendChild(el('h3', '', '주급'));
	const weekRows = [
		[`소정근로 ${num(weekly)}시간`, won(weekBase)],
		[`주휴 ${num(holidayHours)}시간`, won(holidayPay)]
	];
	if (premium.basePart > 0) weekRows.push(['연장·초과·휴일근로 기본분(100%)', won(premium.basePart)]);
	if (premium.premium > 0) weekRows.push(['연장·야간·휴일 가산분', won(premium.premium)]);
	weekRows.push(['주급 합계', won(weekTotal)]);
	out.appendChild(table(weekRows));
	if (!fivePlus && (extra.overtime || extra.night || extra.holiday)) {
		out.appendChild(el('p', 'tool-muted', '상시 4명 이하 사업장은 근로기준법 제56조·기간제법 제6조(가산수당)가 적용되지 않아 가산분을 0원으로 계산했습니다. 일한 시간만큼의 기본 시급은 받습니다.'));
	}

	out.appendChild(el('h3', '', '월 환산'));
	const monthRows = [
		[`월 기준시간 (${num(weekly)} + ${num(holidayHours)}) × 365 ÷ 7 ÷ 12`, `${monthHours}시간`],
		['기본급 + 주휴수당', won(monthBase)]
	];
	if (monthExtra > 0) monthRows.push(['연장·야간·휴일 (주 금액 × 365/7/12)', won(monthExtra)]);
	monthRows.push(['월 환산 세전 합계', won(monthGross)]);
	ded.items.forEach(([label, v]) => monthRows.push([label, '−' + won(v)]));
	if (ded.total > 0) monthRows.push(['공제 후 예상 수령액', won(monthGross - ded.total)]);
	out.appendChild(table(monthRows));
	if (mode === 'insurance') {
		out.appendChild(el('p', 'tool-muted', '4대보험은 2026년 근로자 부담 요율로 단순 계산했습니다. 국민연금 기준소득월액 상·하한, 비과세 수당, 근로소득세(간이세액표)는 반영하지 않았습니다.'));
	}

	out.appendChild(el('h3', '', `${year}년 최저임금 비교`));
	if (hourly < minWage) {
		out.appendChild(el('p', 'labor-bad', `입력한 시급 ${won(hourly)}은 ${year}년 최저임금 ${won(minWage)}보다 ${won(minWage - hourly)} 적습니다.`));
	} else {
		out.appendChild(el('p', 'labor-good', `입력한 시급은 ${year}년 최저임금 ${won(minWage)} 이상입니다.`));
	}
}

function renderReverse() {
	const out = $('hw-rev-result');
	out.replaceChildren();
	const year = selectedYear();
	const minWage = MIN_WAGE[year];
	const monthly = readNumber($('hw-monthly'));
	const weekly = readNumber($('hw-rev-weekly'));
	if (monthly <= 0 || weekly <= 0) {
		out.appendChild(el('p', 'tool-muted', '월급과 주 소정근로시간을 입력하세요.'));
		return;
	}
	if (weekly > 40) {
		out.appendChild(el('p', 'tool-error', '주 소정근로시간은 40시간 이하로 입력하세요.'));
		return;
	}
	const { hours, hourly } = hourlyFromMonthly(monthly, weekly);
	const holidayHours = weeklyHolidayHours(weekly, true);
	out.appendChild(el('p', 'labor-big', `시급 약 ${num(hourly, 0)}원`));
	out.appendChild(table([
		['주 소정근로시간 + 유급 주휴시간', `${num(weekly)} + ${num(holidayHours)}시간`],
		['월 기준시간 (× 365 ÷ 7 ÷ 12, 반올림)', `${hours}시간`],
		['시급 = 월급 ÷ 월 기준시간', `${num(hourly)}원`],
		[`${year}년 최저임금 × ${hours}시간`, won(minWage * hours)]
	]));
	if (hourly < minWage) {
		out.appendChild(el('p', 'labor-bad', `최저임금 미달 가능성: ${year}년 최저임금(${won(minWage)})보다 시간당 약 ${num(minWage - hourly, 0)}원, 월 약 ${won(minWage * hours - monthly)} 부족합니다.`));
	} else {
		out.appendChild(el('p', 'labor-good', `${year}년 최저임금(${won(minWage)}) 이상입니다.`));
	}
	out.appendChild(list([
		'월급에는 매월 1회 이상 정기적으로 받는 임금(기본급, 고정 수당, 매월 나오는 상여금·식비 등)을 넣고, 연장·야간·휴일근로 수당은 빼야 최저임금 비교가 맞습니다 (최저임금법 제6조제4항).',
		'수습 3개월 감액, 감시·단속적 근로 등 예외는 반영하지 않았습니다.'
	], 'tool-muted'));
}

$('hw-year').value = String(defaultYear());
bindAll($('hw-form'), renderPay);
bindAll($('hw-rev-form'), renderReverse);
$('hw-year').addEventListener('change', renderReverse);
