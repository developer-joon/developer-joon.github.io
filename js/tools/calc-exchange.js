// Exchange-rate tab. Rates: ExchangeRate-API open access endpoint (no key, CORS enabled).
const API_URL = 'https://open.er-api.com/v6/latest/USD';
const CACHE_KEY = 'breadlab.tools.calculator.rates';
const MAX_AGE_MS = 6 * 60 * 60 * 1000;

const CURRENCIES = [
	['KRW', '대한민국 원'], ['USD', '미국 달러'], ['JPY', '일본 엔'], ['EUR', '유로'],
	['CNY', '중국 위안'], ['GBP', '영국 파운드'], ['AUD', '호주 달러'], ['CAD', '캐나다 달러'],
	['HKD', '홍콩 달러'], ['SGD', '싱가포르 달러'], ['TWD', '대만 달러'], ['VND', '베트남 동'],
	['THB', '태국 바트'], ['PHP', '필리핀 페소'], ['IDR', '인도네시아 루피아'], ['MYR', '말레이시아 링깃'],
	['CHF', '스위스 프랑'], ['NZD', '뉴질랜드 달러'], ['INR', '인도 루피'],
];
// Quoted per 100 units in Korea (e.g. 100엔 = 0,000원).
const PER_100 = ['JPY', 'VND', 'IDR'];

const $ = (id) => document.getElementById(id);
let started = false;
let data = null; // { rates, updatedUnix, fetchedAt }

function readCache() {
	try {
		const c = JSON.parse(localStorage.getItem(CACHE_KEY));
		return c && c.rates && c.rates.KRW ? c : null;
	} catch (e) {
		return null;
	}
}

function writeCache(c) {
	try { localStorage.setItem(CACHE_KEY, JSON.stringify(c)); } catch (e) { /* private mode */ }
}

function fmt(n, maxDigits) {
	const digits = maxDigits !== undefined ? maxDigits : (Math.abs(n) >= 100 ? 2 : Math.abs(n) >= 1 ? 4 : 6);
	return new Intl.NumberFormat('ko-KR', { maximumFractionDigits: digits }).format(n);
}

function fmtTime(unixSec) {
	return new Intl.DateTimeFormat('ko-KR', {
		timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
	}).format(new Date(unixSec * 1000)) + ' (KST)';
}

// Units of `to` per 1 unit of `from`, via the USD base.
function rate(from, to) {
	return data.rates[to] / data.rates[from];
}

function parseAmount(text) {
	const n = Number(String(text).replace(/[,\s]/g, ''));
	return Number.isFinite(n) ? n : NaN;
}

function render() {
	const out = $('fx-result');
	const sub = $('fx-sub');
	if (!data) return;
	const from = $('fx-from').value;
	const to = $('fx-to').value;
	const amount = parseAmount($('fx-amount').value);
	out.classList.remove('tool-error');
	if (Number.isNaN(amount)) {
		out.textContent = '금액을 숫자로 입력하세요.';
		out.classList.add('tool-error');
		sub.textContent = '';
		return;
	}
	out.textContent = fmt(amount, 2) + ' ' + from + ' = ' + fmt(amount * rate(from, to), 2) + ' ' + to;
	const lines = ['1 ' + from + ' = ' + fmt(rate(from, to)) + ' ' + to, '1 ' + to + ' = ' + fmt(rate(to, from)) + ' ' + from];
	[from, to].filter((c, i, a) => PER_100.includes(c) && a.indexOf(c) === i).forEach((c) => {
		const other = c === from ? to : from;
		if (other !== c) lines.push('100 ' + c + ' = ' + fmt(100 * rate(c, other)) + ' ' + other);
	});
	sub.textContent = lines.join('\n');
}

function renderTable() {
	const body = $('fx-table');
	body.textContent = '';
	CURRENCIES.filter(([code]) => code !== 'KRW').forEach(([code, name]) => {
		const unit = PER_100.includes(code) ? 100 : 1;
		const tr = document.createElement('tr');
		const c1 = document.createElement('td');
		c1.textContent = name + ' (' + code + ')';
		const c2 = document.createElement('td');
		c2.textContent = unit + ' ' + code;
		const c3 = document.createElement('td');
		c3.textContent = fmt(unit * rate(code, 'KRW'), 2) + '원';
		tr.append(c1, c2, c3);
		body.appendChild(tr);
	});
}

function setStatus(text, isError) {
	const el = $('fx-status');
	el.textContent = text;
	el.classList.toggle('tool-error', Boolean(isError));
}

function apply(c, note) {
	data = c;
	$('fx-updated').textContent = fmtTime(c.updatedUnix);
	setStatus(note || '', Boolean(note));
	render();
	renderTable();
}

async function load() {
	const cached = readCache();
	if (cached && Date.now() - cached.fetchedAt < MAX_AGE_MS) {
		apply(cached);
		return;
	}
	setStatus('환율을 불러오는 중…');
	try {
		const res = await fetch(API_URL);
		if (!res.ok) throw new Error('HTTP ' + res.status);
		const json = await res.json();
		if (json.result !== 'success' || !json.rates || !json.rates.KRW) throw new Error('bad response');
		const c = { rates: json.rates, updatedUnix: json.time_last_update_unix, fetchedAt: Date.now() };
		writeCache(c);
		apply(c);
	} catch (e) {
		if (cached) {
			apply(cached, '최신 환율을 불러오지 못해 이 브라우저에 저장된 이전 환율로 계산합니다. 기준 시각을 확인하세요.');
		} else {
			setStatus('환율을 불러오지 못했습니다. 인터넷 연결을 확인한 뒤 페이지를 새로고침하세요.', true);
			$('fx-result').textContent = '—';
		}
	}
}

export function initExchange() {
	if (started) return;
	started = true;
	const from = $('fx-from');
	const to = $('fx-to');
	CURRENCIES.forEach(([code, name]) => {
		from.add(new Option(code + ' · ' + name, code));
		to.add(new Option(code + ' · ' + name, code));
	});
	from.value = 'USD';
	to.value = 'KRW';
	['input', 'change'].forEach((type) => {
		$('fx-amount').addEventListener(type, render);
		from.addEventListener(type, render);
		to.addEventListener(type, render);
	});
	$('fx-swap').addEventListener('click', () => {
		const f = from.value;
		from.value = to.value;
		to.value = f;
		render();
	});
	load();
}
