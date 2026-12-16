// 연봉 실수령액 계산기 (2026년 기준 추정치).
const KEY = 'breadlab.tools.salary.';

// 4대보험 근로자 부담분 (2026년)
export const RATES = {
	pension: 0.0475,          // 국민연금 9.5%의 절반 (2026.1.1.부터)
	pensionMin: 410000,       // 기준소득월액 하한 (2026.7.~2027.6.)
	pensionMax: 6590000,      // 기준소득월액 상한 (2026.7.~2027.6.)
	health: 0.0719 / 2,       // 건강보험료율 7.19%의 절반
	healthMaxEmployee: 4591740, // 월 건강보험료 상한 9,183,480원의 절반
	healthMinEmployee: 10080,   // 월 건강보험료 하한 20,160원의 절반
	ltcOfHealth: 0.9448 / 7.19, // 장기요양보험료율 0.9448% ÷ 건강보험료율 7.19% (약 13.14%)
	employment: 0.009,        // 고용보험 실업급여 근로자 부담 0.9%
};

// 근로소득 간이세액표(소득세법 시행령 별표 2) 작성 산식.
// 아래 상수는 별표 2의 표 금액을 재현하는 값이다(2023.2.28. 개정 별표의 7,106칸 중 7,095칸 일치를 확인).
const TABLE_PENSION_RATE = 0.045;
const TABLE_PENSION_CAP = 4490000;
const floor10 = (v) => Math.floor(v / 10) * 10;

export function earnedIncomeDeduction(g) {
	let d;
	if (g <= 5e6) d = g * 0.7;
	else if (g <= 15e6) d = 3.5e6 + (g - 5e6) * 0.4;
	else if (g <= 45e6) d = 7.5e6 + (g - 15e6) * 0.15;
	else if (g <= 1e8) d = 12e6 + (g - 45e6) * 0.05;
	else d = 14.75e6 + (g - 1e8) * 0.02;
	return Math.min(d, 2e7);
}

// "특별소득공제 및 특별세액공제 중 일부" 계산식 (별표 2 제1호)
export function tableSpecialDeduction(g, n) {
	if (g > 1.2e8) return 0;
	if (n <= 2) {
		const base = n === 1 ? 3.1e6 : 3.6e6;
		if (g <= 3e7) return base + g * 0.04;
		if (g <= 4.5e7) return base + g * 0.04 - (g - 3e7) * 0.05;
		if (g <= 7e7) return base + g * (n === 1 ? 0.015 : 0.02);
		return base + g * (n === 1 ? 0.005 : 0.01);
	}
	const extra = Math.max(0, g - 4e7) * 0.04;
	if (g <= 3e7) return 5e6 + g * 0.07 + extra;
	if (g <= 4.5e7) return 5e6 + g * 0.07 - (g - 3e7) * 0.05 + extra;
	if (g <= 7e7) return 5e6 + g * 0.05 + extra;
	return 5e6 + g * 0.03 + extra;
}

const BRACKETS = [[14e6, 0.06], [50e6, 0.15], [88e6, 0.24], [150e6, 0.35], [300e6, 0.38], [500e6, 0.40], [1e9, 0.42], [Infinity, 0.45]];
export function progressiveTax(base) {
	let tax = 0, prev = 0;
	for (const [cap, rate] of BRACKETS) {
		if (base <= prev) break;
		tax += (Math.min(base, cap) - prev) * rate;
		prev = cap;
	}
	return tax;
}

export function tableEarnedCredit(tax, g) {
	const credit = tax <= 5e5 ? tax * 0.55 : 275000 + (tax - 5e5) * 0.3;
	const cap = g <= 5.5e7 ? 660000 : g <= 7e7 ? 630000 : 500000;
	return Math.min(credit, cap);
}

// 월 급여(비과세 제외) 1천만원 이하: 연간 세액을 계산해 12로 나눈다.
export function annualTaxSteps(monthly, n) {
	const g = monthly * 12;
	const deduction = earnedIncomeDeduction(g);
	const income = g - deduction;
	const personal = 1.5e6 * n;
	const pension = floor10(Math.min(monthly, TABLE_PENSION_CAP) * TABLE_PENSION_RATE) * 12;
	const special = tableSpecialDeduction(g, n);
	const base = Math.max(0, income - personal - pension - special);
	const calculated = progressiveTax(base);
	const credit = tableEarnedCredit(calculated, g);
	const determined = Math.max(0, calculated - credit);
	return { g, deduction, income, personal, pension, special, base, calculated, credit, determined, monthly: floor10(determined / 12) };
}

export function childCreditMonthly(k) {
	if (k <= 0) return 0;
	if (k === 1) return 20830;
	return 45830 + (k - 2) * 33330;
}

// 간이세액 (자녀세액공제 전). 1천만원 초과분은 별표 2의 가산 산식을 따른다.
// 간이세액표는 월급여를 구간(150만원 미만 5천원, 300만원 미만 1만원, 1천만원 미만 2만원 단위)으로 나누고
// 구간 중간값으로 세액을 정한다.
export function tableMidpoint(monthly) {
	if (monthly >= 1e7) return 1e7;
	const step = monthly < 1.5e6 ? 5000 : monthly < 3e6 ? 10000 : 20000;
	return Math.floor(monthly / step) * step + step / 2;
}

export function simplifiedTax(monthly, n) {
	if (monthly <= 1e7) {
		const t = annualTaxSteps(tableMidpoint(monthly), n).monthly;
		return t < 1000 ? 0 : t; // 소액부징수
	}
	const t10 = annualTaxSteps(1e7, n).monthly;
	let add;
	if (monthly <= 14e6) add = (monthly - 1e7) * 0.98 * 0.35 + 25000;
	else if (monthly <= 28e6) add = 1397000 + (monthly - 14e6) * 0.98 * 0.38;
	else if (monthly <= 30e6) add = 6610600 + (monthly - 28e6) * 0.98 * 0.40;
	else if (monthly <= 45e6) add = 7394600 + (monthly - 30e6) * 0.40;
	else if (monthly <= 87e6) add = 13394600 + (monthly - 45e6) * 0.42;
	else add = 31034600 + (monthly - 87e6) * 0.45;
	return floor10(t10 + add);
}

export function calculate({ annual, nonTax, family, children }) {
	const gross = Math.floor(annual / 12);
	const exempt = Math.min(Math.max(0, nonTax), gross);
	const taxable = gross - exempt;

	const pensionBase = Math.floor(Math.min(Math.max(taxable, RATES.pensionMin), RATES.pensionMax) / 1000) * 1000;
	const pension = taxable > 0 ? floor10(pensionBase * RATES.pension) : 0;
	let health = floor10(taxable * RATES.health);
	health = taxable > 0 ? Math.min(Math.max(health, RATES.healthMinEmployee), RATES.healthMaxEmployee) : 0;
	const ltc = floor10(health * RATES.ltcOfHealth);
	const employment = floor10(taxable * RATES.employment);

	const n = Math.max(1, family);
	const k = Math.max(0, Math.min(children, n - 1));
	const taxBeforeChild = simplifiedTax(taxable, n);
	const childCredit = childCreditMonthly(k);
	const incomeTax = Math.max(0, taxBeforeChild - childCredit);
	const localTax = floor10(incomeTax * 0.1);

	const deductions = pension + health + ltc + employment + incomeTax + localTax;
	return {
		gross, exempt, taxable, pensionBase, pension, health, ltc, employment,
		taxBeforeChild, childCredit, incomeTax, localTax, deductions,
		net: gross - deductions,
		steps: taxable <= 1e7 ? annualTaxSteps(tableMidpoint(taxable), n) : null,
		n, k,
	};
}

/* ---------------- DOM ---------------- */

function store(v) { try { localStorage.setItem(KEY + 'inputs', JSON.stringify(v)); } catch (e) { /* private mode */ } }
function load() { try { return JSON.parse(localStorage.getItem(KEY + 'inputs') || 'null'); } catch (e) { return null; } }

function init() {
	const root = document.getElementById('sal-app');
	if (!root) return;
	const $ = (id) => document.getElementById(id);
	const won = (v) => Math.round(v).toLocaleString('ko-KR') + '원';
	const fields = { annual: $('sal-annual'), nonTax: $('sal-nontax'), family: $('sal-family'), children: $('sal-children') };

	const saved = load();
	if (saved) Object.keys(fields).forEach((k) => { if (saved[k] !== undefined) fields[k].value = saved[k]; });

	function row(body, labelText, value, note, strong) {
		const tr = document.createElement('tr');
		const a = document.createElement('td');
		const b = document.createElement('td');
		const c = document.createElement('td');
		a.textContent = labelText;
		b.textContent = value;
		b.className = 'life-num';
		c.textContent = note || '';
		c.className = 'tool-muted';
		if (strong) tr.style.fontWeight = '700';
		tr.append(a, b, c);
		body.appendChild(tr);
	}

	function render() {
		const input = {
			annual: Math.max(0, parseFloat(fields.annual.value) || 0) * 10000,
			nonTax: Math.max(0, parseFloat(fields.nonTax.value) || 0),
			family: Math.min(11, Math.max(1, parseInt(fields.family.value, 10) || 1)),
			children: Math.max(0, parseInt(fields.children.value, 10) || 0),
		};
		store({ annual: fields.annual.value, nonTax: fields.nonTax.value, family: fields.family.value, children: fields.children.value });
		const err = $('sal-error');
		err.textContent = input.children > input.family - 1 ? '자녀 수는 본인을 뺀 공제대상가족 수보다 많을 수 없어 가족 수 - 1명으로 계산했습니다.' : '';

		const r = calculate(input);
		$('sal-net').textContent = won(r.net);
		$('sal-net-year').textContent = `연 환산 약 ${won(r.net * 12)} · 월 공제 합계 ${won(r.deductions)}`;

		const body = $('sal-body');
		body.textContent = '';
		row(body, '월 급여 (연봉 ÷ 12)', won(r.gross));
		row(body, '비과세', won(r.exempt), '식대 등');
		row(body, '과세 대상 급여', won(r.taxable), '4대보험·세금 계산 기준');
		row(body, '국민연금', won(r.pension), `기준소득월액 ${won(r.pensionBase)} × 4.75%`);
		row(body, '건강보험', won(r.health), '× 3.595%');
		row(body, '장기요양보험', won(r.ltc), '건강보험료 × 13.14%');
		row(body, '고용보험', won(r.employment), '× 0.9%');
		row(body, '소득세 (간이세액)', won(r.incomeTax), r.childCredit ? `자녀 공제 전 ${won(r.taxBeforeChild)} - 자녀 ${r.k}명 ${won(r.childCredit)}` : `공제대상가족 ${r.n}명`);
		row(body, '지방소득세', won(r.localTax), '소득세 × 10%');
		row(body, '공제 합계', won(r.deductions), '', true);
		row(body, '월 실수령액', won(r.net), '', true);

		const sb = $('sal-steps');
		sb.textContent = '';
		if (r.steps) {
			const s = r.steps;
			row(sb, '연간 총급여', won(s.g), '간이세액표 구간 중간값 × 12');
			row(sb, '근로소득공제', '- ' + won(s.deduction));
			row(sb, '근로소득금액', won(s.income));
			row(sb, '인적공제 (기본공제)', '- ' + won(s.personal), `150만원 × ${r.n}명`);
			row(sb, '연금보험료공제', '- ' + won(s.pension), '간이세액표 반영 기준');
			row(sb, '특별소득공제 등', '- ' + won(s.special), '간이세액표 계산식');
			row(sb, '과세표준', won(s.base));
			row(sb, '산출세액', won(s.calculated), '기본세율 6~45%');
			row(sb, '근로소득세액공제', '- ' + won(s.credit));
			row(sb, '결정세액 (연)', won(s.determined));
			row(sb, '월 간이세액 (÷ 12)', won(s.monthly), '10원 미만 버림, 1,000원 미만은 0원');
			if (r.childCredit) row(sb, '자녀세액공제 (월)', '- ' + won(r.childCredit), `8세 이상 20세 이하 자녀 ${r.k}명`);
		} else {
			row(sb, '월 과세 급여 1,000만원 초과', won(r.taxBeforeChild), '1,000만원일 때 세액 + 초과분 가산 산식');
		}
	}

	Object.values(fields).forEach((el) => el.addEventListener('input', render));
	render();
}

if (typeof document !== 'undefined') init();
