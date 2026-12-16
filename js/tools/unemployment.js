import { MIN_WAGE, UI_BASE_CAP, parseDate, formatDate, averageWagePeriod, benefitDays, jobSeekingDaily } from './labor-rules.js';
import { won, num, readNumber, el, table, list, bindAll } from './labor-ui.js';

const $ = (id) => document.getElementById(id);
let autoDays = true;

function render() {
	const out = $('ub-result');
	out.replaceChildren();
	const leaveDay = parseDate($('ub-leave').value);
	if (!leaveDay) {
		out.appendChild(el('p', 'tool-muted', '이직일(마지막 근무일)을 입력하세요.'));
		return;
	}
	const year = leaveDay.getUTCFullYear();
	if (!MIN_WAGE[year]) {
		out.appendChild(el('p', 'tool-error', '이 계산기는 2026년 1월 1일 ~ 2027년 12월 31일 이직자만 계산합니다. 그 전 이직자는 상한액이 다릅니다 (고용보험법 시행령 부칙 제4조, 대통령령 제35934호).'));
		return;
	}

	// 피보험자격 상실일(이직일 다음 날) 이전 3개월을 평균임금 산정기간으로 본다.
	const period = averageWagePeriod(new Date(leaveDay.getTime() + 86400000));
	$('ub-period').textContent = `평균임금 산정기간: ${formatDate(period.start)} ~ ${formatDate(period.end)} (${period.days}일)`;
	if (autoDays) $('ub-days').value = String(period.days);

	const direct = readNumber($('ub-daily-direct'));
	const wages3m = readNumber($('ub-wages'));
	const days = readNumber($('ub-days'));
	const dailyAverage = direct > 0 ? direct : (days > 0 ? wages3m / days : 0);
	const dailyHours = readNumber($('ub-hours'));
	if (dailyAverage <= 0 || dailyHours <= 0) {
		out.appendChild(el('p', 'tool-muted', '최근 3개월 임금 총액(또는 1일 평균임금)과 1일 소정근로시간을 입력하세요.'));
		return;
	}

	const r = jobSeekingDaily({ dailyAverage, dailyHours, leaveYear: year });
	const insured = Number($('ub-insured').value);
	const age50 = $('ub-age50').checked || $('ub-disabled').checked;
	const bdays = benefitDays(insured, age50);

	out.appendChild(el('h3', '', '예상 구직급여'));
	out.appendChild(el('p', 'labor-big', `1일 ${won(r.daily)} × ${bdays}일 = ${won(r.daily * bdays)}`));
	const rows = [
		['1일 평균임금 (기초일액)', `${num(dailyAverage)}원`],
		[`기초일액 상한 적용 (${won(UI_BASE_CAP)})`, r.isCapped ? `${won(r.capped)}으로 제한` : '해당 없음'],
		['기초일액 × 60%', won(r.normal)],
		[`하한: ${year}년 최저임금 ${won(r.minWage)} × ${num(Math.min(dailyHours, 8), 1)}시간 × 80%`, won(r.minimum)],
		['구직급여일액', won(r.daily) + (r.usedMinimum ? ' (하한액 적용)' : '')],
		['소정급여일수', `${bdays}일 (${age50 ? '50세 이상·장애인' : '50세 미만'})`]
	];
	out.appendChild(table(rows));
	const notes = [
		'실업 신고일부터 7일은 대기기간이라 지급하지 않습니다 (고용보험법 제49조). 위 총액은 소정급여일수를 모두 받았을 때의 금액입니다.',
		'수급기간은 이직일 다음 날부터 12개월이고, 그 안에 남은 일수만 받을 수 있습니다 (제48조).'
	];
	if (year === 2027) {
		notes.unshift('2027년 이직자: 상한액은 2026년 12월 현재 시행령 기준(기초일액 113,500원, 일 68,100원)으로 계산했습니다. 2027년 최저임금으로 계산한 하한액(1일 8시간 68,480원)이 이보다 높아 하한액이 적용됩니다(제46조제2항). 2027년 상한액 개정 여부는 확인하지 못했습니다.');
	}
	out.appendChild(list(notes, 'tool-muted'));
}

$('ub-days').addEventListener('input', () => { autoDays = $('ub-days').value === ''; });
$('ub-leave').addEventListener('change', () => { autoDays = true; });
bindAll($('ub-form'), render);
