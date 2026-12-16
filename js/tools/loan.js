// 대출 이자 계산기: 원리금균등 / 원금균등 / 만기일시, 거치기간 지원.
const KEY = 'breadlab.tools.loan.';

// Monthly schedule. Amounts are rounded to whole won each month; the last payment absorbs the remainder.
export function schedule({ principal, annualRate, months, method, grace = 0 }) {
	const r = annualRate / 100 / 12;
	const rows = [];
	let balance = principal;
	const g = method === 'bullet' ? 0 : Math.min(Math.max(0, grace), months - 1);
	const repayMonths = months - g;
	let fixedPayment = 0;
	if (method === 'annuity') {
		fixedPayment = r === 0 ? principal / repayMonths : (principal * r * Math.pow(1 + r, repayMonths)) / (Math.pow(1 + r, repayMonths) - 1);
		fixedPayment = Math.round(fixedPayment);
	}
	const equalPrincipal = Math.round(principal / repayMonths);

	for (let i = 1; i <= months; i++) {
		const interest = Math.round(balance * r);
		let pay = 0;
		if (method === 'bullet') pay = i === months ? balance : 0;
		else if (i <= g) pay = 0;
		else if (i === months) pay = balance;
		else if (method === 'annuity') pay = Math.min(balance, fixedPayment - interest);
		else pay = Math.min(balance, equalPrincipal);
		balance -= pay;
		rows.push({ month: i, payment: pay + interest, principal: pay, interest, balance });
	}
	const totalInterest = rows.reduce((s, x) => s + x.interest, 0);
	return { rows, totalInterest, totalPayment: principal + totalInterest, fixedPayment, grace: g };
}

/* ---------------- DOM ---------------- */

function store(v) { try { localStorage.setItem(KEY + 'inputs', JSON.stringify(v)); } catch (e) { /* private mode */ } }
function load() { try { return JSON.parse(localStorage.getItem(KEY + 'inputs') || 'null'); } catch (e) { return null; } }

function init() {
	const root = document.getElementById('loan-app');
	if (!root) return;
	const $ = (id) => document.getElementById(id);
	const won = (v) => Math.round(v).toLocaleString('ko-KR') + '원';
	const f = { amount: $('loan-amount'), rate: $('loan-rate'), term: $('loan-term'), unit: $('loan-unit'), method: $('loan-method'), grace: $('loan-grace') };

	const saved = load();
	if (saved) Object.keys(f).forEach((k) => { if (saved[k] !== undefined) f[k].value = saved[k]; });

	function stat(id, text) { $(id).textContent = text; }

	function render() {
		const state = {};
		Object.keys(f).forEach((k) => { state[k] = f[k].value; });
		store(state);

		const principal = Math.max(0, parseFloat(f.amount.value) || 0) * 10000;
		const annualRate = Math.max(0, parseFloat(f.rate.value) || 0);
		const termN = Math.max(0, parseInt(f.term.value, 10) || 0);
		const months = f.unit.value === 'y' ? termN * 12 : termN;
		const graceN = Math.max(0, parseInt(f.grace.value, 10) || 0);
		const method = f.method.value;
		f.grace.disabled = method === 'bullet';
		const err = $('loan-error');
		err.textContent = '';
		const body = $('loan-body');
		body.textContent = '';
		if (!principal || !months) { err.textContent = '대출금과 기간을 입력하세요.'; return; }
		if (months > 600) { err.textContent = '기간은 최대 50년(600개월)까지 계산합니다.'; return; }
		if (method !== 'bullet' && graceN >= months) err.textContent = '거치기간이 전체 기간보다 길어 마지막 1개월에 상환하도록 줄였습니다.';

		const s = schedule({ principal, annualRate, months, method, grace: graceN });
		const firstRepay = s.rows[s.grace] || s.rows[0];
		const last = s.rows[s.rows.length - 1];
		if (method === 'annuity') stat('loan-monthly', won(s.fixedPayment));
		else if (method === 'equal') stat('loan-monthly', `${won(firstRepay.payment)} → ${won(last.payment)}`);
		else stat('loan-monthly', won(s.rows[0].interest));
		$('loan-monthly-label').textContent = method === 'annuity' ? '월 상환액 (원금+이자)' : method === 'equal' ? '월 상환액 (첫 상환 → 마지막)' : '월 이자 (만기에 원금 일시 상환)';
		stat('loan-grace-pay', s.grace ? won(s.rows[0].payment) : '-');
		stat('loan-interest', won(s.totalInterest));
		stat('loan-total', won(s.totalPayment));

		const frag = document.createDocumentFragment();
		s.rows.forEach((x) => {
			const tr = document.createElement('tr');
			[x.month, won(x.payment), won(x.principal), won(x.interest), won(x.balance)].forEach((v, i) => {
				const td = document.createElement('td');
				td.textContent = i === 0 ? `${v}회` : v;
				td.className = 'life-num';
				tr.appendChild(td);
			});
			if (x.month <= s.grace) tr.title = '거치기간';
			frag.appendChild(tr);
		});
		body.appendChild(frag);
	}

	Object.values(f).forEach((el) => el.addEventListener('input', render));
	render();
}

if (typeof document !== 'undefined') init();
