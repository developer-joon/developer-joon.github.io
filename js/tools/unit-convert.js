// 단위 변환. Each unit has a factor to the category's base unit; temperature uses functions.
const KEY = 'breadlab.tools.unit-convert.';
const PYEONG = 400 / 121; // 1평 = 400/121 ㎡ (약 3.305785㎡)

export const CATEGORIES = {
	area: {
		name: '넓이',
		units: [
			['m2', '제곱미터 (㎡)', 1],
			['pyeong', '평', PYEONG],
			['cm2', '제곱센티미터 (㎠)', 1e-4],
			['km2', '제곱킬로미터 (㎢)', 1e6],
			['a', '아르 (a)', 100],
			['ha', '헥타르 (ha)', 1e4],
			['ft2', '제곱피트 (ft²)', 0.09290304],
			['acre', '에이커 (ac)', 4046.8564224],
		],
	},
	length: {
		name: '길이',
		units: [
			['m', '미터 (m)', 1],
			['mm', '밀리미터 (mm)', 1e-3],
			['cm', '센티미터 (cm)', 1e-2],
			['km', '킬로미터 (km)', 1e3],
			['in', '인치 (in)', 0.0254],
			['ft', '피트 (ft)', 0.3048],
			['yd', '야드 (yd)', 0.9144],
			['mi', '마일 (mi)', 1609.344],
			['nmi', '해리 (NM)', 1852],
			['ja', '자 (尺, 10/33 m)', 10 / 33],
		],
	},
	weight: {
		name: '무게',
		units: [
			['kg', '킬로그램 (kg)', 1],
			['mg', '밀리그램 (mg)', 1e-6],
			['g', '그램 (g)', 1e-3],
			['t', '톤 (t)', 1e3],
			['oz', '온스 (oz)', 0.028349523125],
			['lb', '파운드 (lb)', 0.45359237],
			['don', '돈 (3.75g)', 0.00375],
			['nyang', '냥 (37.5g)', 0.0375],
			['geun', '근 (600g, 고기 기준)', 0.6],
		],
	},
	volume: {
		name: '부피',
		units: [
			['l', '리터 (L)', 1],
			['ml', '밀리리터 (mL)', 1e-3],
			['m3', '세제곱미터 (㎥)', 1e3],
			['cc', '시시 (cc)', 1e-3],
			['tsp', '티스푼 (5mL)', 0.005],
			['tbsp', '테이블스푼 (15mL)', 0.015],
			['cup', '컵 (200mL, 국내 계량컵)', 0.2],
			['floz', '미국 액량 온스 (fl oz)', 0.0295735295625],
			['gal', '미국 갤런 (gal)', 3.785411784],
			['doe', '되 (약 1.8L)', 1.8],
		],
	},
	temp: {
		name: '온도',
		units: [
			['c', '섭씨 (℃)'],
			['f', '화씨 (℉)'],
			['k', '켈빈 (K)'],
		],
	},
	data: {
		name: '데이터 용량',
		units: [
			['B', '바이트 (B)', 1],
			['bit', '비트 (bit)', 1 / 8],
			['KB', '킬로바이트 (KB, 1000)', 1e3],
			['MB', '메가바이트 (MB)', 1e6],
			['GB', '기가바이트 (GB)', 1e9],
			['TB', '테라바이트 (TB)', 1e12],
			['KiB', '키비바이트 (KiB, 1024)', 1024],
			['MiB', '메비바이트 (MiB)', 1024 ** 2],
			['GiB', '기비바이트 (GiB)', 1024 ** 3],
			['TiB', '테비바이트 (TiB)', 1024 ** 4],
		],
	},
	speed: {
		name: '속도',
		units: [
			['kmh', '킬로미터/시 (km/h)', 1 / 3.6],
			['ms', '미터/초 (m/s)', 1],
			['mph', '마일/시 (mph)', 0.44704],
			['kn', '노트 (kn)', 1852 / 3600],
			['fts', '피트/초 (ft/s)', 0.3048],
		],
	},
};

const toKelvin = { c: (v) => v + 273.15, f: (v) => (v - 32) * 5 / 9 + 273.15, k: (v) => v };
const fromKelvin = { c: (k) => k - 273.15, f: (k) => (k - 273.15) * 9 / 5 + 32, k: (k) => k };

export function convert(cat, value, from, to) {
	if (cat === 'temp') return fromKelvin[to](toKelvin[from](value));
	const units = CATEGORIES[cat].units;
	const f = units.find((u) => u[0] === from)[2];
	const t = units.find((u) => u[0] === to)[2];
	return (value * f) / t;
}

export function formatNumber(v) {
	if (!Number.isFinite(v)) return '-';
	if (v === 0) return '0';
	const a = Math.abs(v);
	if (a >= 1e15 || a < 1e-6) return v.toExponential(6).replace(/\.?0+e/, 'e');
	return v.toLocaleString('ko-KR', { maximumSignificantDigits: 10 });
}

export const PYEONG_M2 = PYEONG;

function store(name, v) { try { localStorage.setItem(KEY + name, v); } catch (e) { /* private mode */ } }
function load(name) { try { return localStorage.getItem(KEY + name); } catch (e) { return null; } }

function init() {
	const root = document.getElementById('uc-app');
	if (!root) return;
	const $ = (id) => document.getElementById(id);
	const catSel = $('uc-cat'), fromSel = $('uc-from'), input = $('uc-value'), body = $('uc-body');

	Object.entries(CATEGORIES).forEach(([key, c]) => catSel.appendChild(new Option(c.name, key)));

	function fillUnits(selected) {
		fromSel.textContent = '';
		CATEGORIES[catSel.value].units.forEach((u) => fromSel.appendChild(new Option(u[1], u[0])));
		if (selected && CATEGORIES[catSel.value].units.some((u) => u[0] === selected)) fromSel.value = selected;
	}

	function render() {
		const v = parseFloat(input.value);
		body.textContent = '';
		CATEGORIES[catSel.value].units.forEach((u) => {
			const tr = document.createElement('tr');
			const name = document.createElement('td');
			name.textContent = u[1];
			const val = document.createElement('td');
			val.className = 'life-num';
			val.textContent = Number.isFinite(v) ? formatNumber(convert(catSel.value, v, fromSel.value, u[0])) : '-';
			if (u[0] === fromSel.value) tr.style.fontWeight = '700';
			tr.append(name, val);
			body.appendChild(tr);
		});
		store('state', JSON.stringify({ cat: catSel.value, from: fromSel.value, value: input.value }));
	}

	let state = null;
	try { state = JSON.parse(load('state') || 'null'); } catch (e) { state = null; }
	if (state && CATEGORIES[state.cat]) catSel.value = state.cat;
	fillUnits(state && state.from);
	if (state && state.value !== undefined) input.value = state.value;

	catSel.addEventListener('change', () => { fillUnits(); render(); });
	fromSel.addEventListener('change', render);
	input.addEventListener('input', render);
	render();

	// 아파트 평형 표
	const rateInput = $('uc-rate'), aptBody = $('uc-apt-body');
	const AREAS = [39, 49, 59, 74, 84, 101, 114, 135];
	function renderApt() {
		const rate = Math.min(100, Math.max(50, parseFloat(rateInput.value) || 75)) / 100;
		aptBody.textContent = '';
		AREAS.forEach((m2) => {
			const tr = document.createElement('tr');
			const supply = m2 / rate;
			[`${m2}㎡`, `${(m2 / PYEONG).toFixed(1)}평`, `약 ${supply.toFixed(0)}㎡`, `약 ${(supply / PYEONG).toFixed(0)}평형`].forEach((txt, i) => {
				const td = document.createElement('td');
				td.textContent = txt;
				if (i) td.className = 'life-num';
				tr.appendChild(td);
			});
			aptBody.appendChild(tr);
		});
		store('rate', rateInput.value);
	}
	const savedRate = load('rate');
	if (savedRate) rateInput.value = savedRate;
	rateInput.addEventListener('input', renderApt);
	renderApt();

	// 평 <-> ㎡ 빠른 변환
	const p = $('uc-py'), m = $('uc-m2');
	p.addEventListener('input', () => { const v = parseFloat(p.value); m.value = Number.isFinite(v) ? +(v * PYEONG).toFixed(4) : ''; });
	m.addEventListener('input', () => { const v = parseFloat(m.value); p.value = Number.isFinite(v) ? +(v / PYEONG).toFixed(4) : ''; });
}

if (typeof document !== 'undefined') init();
