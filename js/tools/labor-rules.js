// 알바·직장인 계산기(주휴수당, 퇴직금, 실업급여)가 함께 쓰는 법정 기준값과 순수 계산 함수.
// DOM에 의존하지 않으므로 node로 바로 검증할 수 있다.

// 최저임금위원회 결정·고용노동부 고시 (minimumwage.go.kr 연도별 최저임금 결정현황)
export const MIN_WAGE = {
	2026: 10320, // 2025.8.5 고시
	2027: 10700  // 2026.8.5 고시
};

// 2026년 근로자 부담 4대보험 요율 (국가법령정보센터 현행 법령 기준)
export const INSURANCE_2026 = {
	pension: 0.0475,         // 국민연금법 부칙(법률 2025.4.2.) 제4조: 2026년 1만분의 475
	health: 0.0719 / 2,      // 국민건강보험법 시행령 제44조: 1만분의 719, 근로자 절반
	longTermRatio: 0.009448 / 0.0719, // 노인장기요양보험법 시행령 제4조: 100만분의 9,448 (건강보험료 대비 비율로 환산)
	employment: 0.018 / 2    // 고용보험료징수법 시행령 제12조: 실업급여 1천분의 18, 근로자 절반
};

// 구직급여 (고용보험법 제45조·제46조, 같은 법 시행령 제68조)
export const UI_BASE_CAP = 113500; // 시행령 제68조①: 2026.1.1 이후 이직자 기초일액 상한
export const UI_RATE = 0.6;
export const UI_MIN_RATE = 0.8;

// 1년 평균 주 수 365/7을 12로 나눈 값 (근로기준법 시행령 제6조②4, 최저임금법 시행령 제5조①3)
export const WEEKS_PER_MONTH = 365 / 7 / 12;

// ---------- 주휴수당·시급 ----------

// 주휴시간: 4주 평균 주 15시간 이상이고 소정근로일을 개근한 경우, 주 40시간을 상한으로 8시간에 비례
export function weeklyHolidayHours(weeklyHours, perfectAttendance = true) {
	if (!(weeklyHours >= 15) || !perfectAttendance) return 0;
	return Math.min(weeklyHours, 40) / 40 * 8;
}

// 월 환산 기준시간: (주 소정근로시간 + 주휴시간) × 365/7/12, 소수점 첫째 자리에서 반올림 (주 40시간 → 209시간)
export function monthlyBaseHours(weeklyHours, holidayHours) {
	return Math.round((weeklyHours + holidayHours) * WEEKS_PER_MONTH);
}

// 가산수당(주 단위). 5인 미만 사업장은 근로기준법 제56조가 적용되지 않으므로 가산분 0.
// 연장·휴일 시간은 소정근로 밖의 시간이므로 기본 시급(100%)도 함께 계산하고,
// 야간 시간은 이미 소정근로·연장·휴일 시간에 포함된 시간이라고 보고 가산분(50%)만 더한다.
export function premiumPay(hourly, { overtime = 0, night = 0, holiday = 0 }, fivePlus) {
	const holidayWithin8 = Math.min(holiday, 8);
	const holidayOver8 = Math.max(holiday - 8, 0);
	const basePart = hourly * (overtime + holiday);
	const premium = fivePlus
		? hourly * (0.5 * overtime + 0.5 * night + 0.5 * holidayWithin8 + 1.0 * holidayOver8)
		: 0;
	return { basePart, premium, total: basePart + premium };
}

export function deduction(monthlyGross, mode) {
	if (mode === 'freelance') {
		const incomeTax = Math.floor(monthlyGross * 0.03);
		const localTax = Math.floor(incomeTax * 0.1);
		return { items: [['사업소득세 3%', incomeTax], ['지방소득세 0.3%', localTax]], total: incomeTax + localTax };
	}
	if (mode === 'insurance') {
		const r = INSURANCE_2026;
		const pension = Math.floor(monthlyGross * r.pension);
		const health = Math.floor(monthlyGross * r.health);
		const longTerm = Math.floor(health * r.longTermRatio);
		const employment = Math.floor(monthlyGross * r.employment);
		return {
			items: [['국민연금 4.75%', pension], ['건강보험 3.595%', health], ['장기요양(건강보험료의 13.14%)', longTerm], ['고용보험 0.9%', employment]],
			total: pension + health + longTerm + employment
		};
	}
	return { items: [], total: 0 };
}

// 월급 → 시급 역산 (최저임금법 시행령 제5조①3). 주 15시간 미만이면 유급 주휴시간이 없다.
export function hourlyFromMonthly(monthly, weeklyHours) {
	const hours = monthlyBaseHours(weeklyHours, weeklyHolidayHours(weeklyHours, true));
	return { hours, hourly: hours > 0 ? monthly / hours : 0 };
}

// ---------- 날짜 ----------

// 'YYYY-MM-DD' → UTC 자정 Date (시간대 영향 없이 일수 계산)
export function parseDate(s) {
	const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || '');
	if (!m) return null;
	const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
	return d.getUTCMonth() === +m[2] - 1 ? d : null;
}

export function daysBetween(a, b) {
	return Math.round((b - a) / 86400000);
}

function lastDayOfMonth(y, m) {
	return new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
}

// date에서 n개월을 뺀 날. 해당 일이 없는 달이면 그 달 말일의 다음 날(=다음 달 1일)부터로 본다.
export function monthsBefore(date, n) {
	const y = date.getUTCFullYear();
	const m = date.getUTCMonth() - n;
	const ty = y + Math.floor(m / 12);
	const tm = ((m % 12) + 12) % 12;
	const d = date.getUTCDate();
	const last = lastDayOfMonth(ty, tm);
	if (d > last) return new Date(Date.UTC(ty, tm, last + 1));
	return new Date(Date.UTC(ty, tm, d));
}

// 입사일로부터 n년이 지나 계속근로 n년을 채운 다음 날(같은 월·일). 2월 29일 입사는 평년에 3월 1일.
export function addYears(date, n) {
	const y = date.getUTCFullYear() + n;
	const m = date.getUTCMonth();
	const d = date.getUTCDate();
	const last = lastDayOfMonth(y, m);
	return new Date(Date.UTC(y, m, d > last ? last + 1 : d));
}

export function formatDate(d) {
	return d.toISOString().slice(0, 10);
}

// ---------- 퇴직금 ----------

// leaveDate: 퇴직일(마지막 근무일의 다음 날). 평균임금 산정기간 = 퇴직일 이전 3개월.
export function averageWagePeriod(leaveDate) {
	const start = monthsBefore(leaveDate, 3);
	const end = new Date(leaveDate.getTime() - 86400000);
	return { start, end, days: daysBetween(start, leaveDate) };
}

export function severance({ joinDate, leaveDate, wages3m, annualBonus = 0, annualLeavePay = 0, periodDays, dailyOrdinary = 0 }) {
	const serviceDays = daysBetween(joinDate, leaveDate);
	const oneYear = leaveDate >= addYears(joinDate, 1);
	const bonusPart = annualBonus * 3 / 12;
	const leavePart = annualLeavePay * 3 / 12;
	const dailyAverage = periodDays > 0 ? (wages3m + bonusPart + leavePart) / periodDays : 0;
	const useOrdinary = dailyOrdinary > dailyAverage;
	const daily = useOrdinary ? dailyOrdinary : dailyAverage;
	const amount = Math.floor(daily * 30 * serviceDays / 365);
	return { serviceDays, oneYear, bonusPart, leavePart, dailyAverage, useOrdinary, daily, amount };
}

// ---------- 구직급여 ----------

// 고용보험법 별표 1
export function benefitDays(insuredYears, age50OrDisabled) {
	const row = age50OrDisabled ? [120, 180, 210, 240, 270] : [120, 150, 180, 210, 240];
	const idx = insuredYears < 1 ? 0 : insuredYears < 3 ? 1 : insuredYears < 5 ? 2 : insuredYears < 10 ? 3 : 4;
	return row[idx];
}

export function jobSeekingDaily({ dailyAverage, dailyHours, leaveYear }) {
	const minWage = MIN_WAGE[leaveYear];
	const hours = Math.min(Math.max(dailyHours, 0), 8);
	const capped = Math.min(dailyAverage, UI_BASE_CAP);
	const normal = Math.floor(capped * UI_RATE);
	const minimum = Math.floor(minWage * hours * UI_MIN_RATE);
	// 기초일액이 최저기초일액보다 낮으면 최저기초일액 × 80% (제45조④·제46조①2),
	// 60%로 계산한 금액이 최저구직급여일액보다 낮아도 최저구직급여일액 (제46조②)
	const daily = Math.max(normal, minimum);
	return { minWage, capped, isCapped: dailyAverage > UI_BASE_CAP, normal, minimum, daily, usedMinimum: minimum > normal };
}
