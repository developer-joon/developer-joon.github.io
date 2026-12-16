import { parseDate, formatDate, averageWagePeriod, severance } from './labor-rules.js';
import { won, num, readNumber, el, table, list, bindAll } from './labor-ui.js';

const $ = (id) => document.getElementById(id);
let autoDays = true;

function render() {
	const out = $('sv-result');
	out.replaceChildren();
	const joinDate = parseDate($('sv-join').value);
	const leaveDate = parseDate($('sv-leave').value);
	if (!joinDate || !leaveDate) {
		out.appendChild(el('p', 'tool-muted', '입사일과 퇴직일을 입력하세요.'));
		return;
	}
	if (leaveDate <= joinDate) {
		out.appendChild(el('p', 'tool-error', '퇴직일은 입사일보다 뒤여야 합니다.'));
		return;
	}

	const period = averageWagePeriod(leaveDate);
	$('sv-period').textContent = `평균임금 산정기간: ${formatDate(period.start)} ~ ${formatDate(period.end)} (${period.days}일)`;
	if (autoDays) $('sv-days').value = String(period.days);
	const periodDays = readNumber($('sv-days'));
	const wages3m = readNumber($('sv-wages'));
	if (wages3m <= 0 || periodDays <= 0) {
		out.appendChild(el('p', 'tool-muted', '최근 3개월 임금 총액과 산정기간 일수를 입력하세요.'));
		return;
	}

	const r = severance({
		joinDate, leaveDate, wages3m, periodDays,
		annualBonus: readNumber($('sv-bonus')),
		annualLeavePay: readNumber($('sv-leavepay')),
		dailyOrdinary: readNumber($('sv-ordinary'))
	});
	const under15 = $('sv-under15').checked;

	if (!r.oneYear || under15) {
		const reasons = [];
		if (!r.oneYear) reasons.push(`계속근로기간이 1년 미만입니다 (${r.serviceDays}일).`);
		if (under15) reasons.push('4주 평균 1주 소정근로시간이 15시간 미만입니다.');
		out.appendChild(el('p', 'labor-bad', '법정 퇴직금 지급 대상이 아닐 가능성이 큽니다'));
		out.appendChild(list(reasons.concat('근로자퇴직급여 보장법 제4조제1항 단서: 계속근로기간 1년 미만, 4주 평균 1주 소정근로시간 15시간 미만인 근로자는 퇴직급여제도 적용에서 빠집니다. 회사 규정으로 더 주는 경우는 예외입니다.')));
		out.appendChild(el('p', 'tool-muted', '참고로 아래는 지급 대상이라고 가정했을 때의 계산값입니다.'));
	}

	out.appendChild(el('h3', '', '예상 퇴직금 (세전)'));
	out.appendChild(el('p', 'labor-big', won(r.amount)));
	const rows = [
		['재직일수', `${r.serviceDays.toLocaleString('ko-KR')}일`],
		['3개월 임금 총액 (A)', won(wages3m)],
		['연간 상여금 × 3/12 (B)', won(r.bonusPart)],
		['연차수당 × 3/12 (C)', won(r.leavePart)],
		[`1일 평균임금 (A+B+C) ÷ ${periodDays}일`, `${num(r.dailyAverage)}원`]
	];
	if (r.useOrdinary) rows.push(['1일 통상임금 (평균임금보다 커서 적용)', `${num(r.daily)}원`]);
	rows.push([`퇴직금 = ${num(r.daily)} × 30 × ${r.serviceDays} ÷ 365`, won(r.amount)]);
	out.appendChild(table(rows));
	out.appendChild(el('p', 'tool-muted', '원 미만은 버렸습니다. 퇴직소득세는 계산하지 않았으므로 실제 입금액은 이보다 적을 수 있습니다.'));
}

$('sv-days').addEventListener('input', () => { autoDays = $('sv-days').value === ''; });
$('sv-leave').addEventListener('change', () => { autoDays = true; });
bindAll($('sv-form'), render);
