import { evaluate, formatNumber } from './calc-parser.js';
import { initExchange } from './calc-exchange.js';

const PREFIX = 'breadlab.tools.calculator.';
const HISTORY_MAX = 50;

function load(key, fallback) {
	try {
		const raw = localStorage.getItem(PREFIX + key);
		return raw === null ? fallback : JSON.parse(raw);
	} catch (e) {
		return fallback;
	}
}

function save(key, value) {
	try { localStorage.setItem(PREFIX + key, JSON.stringify(value)); } catch (e) { /* private mode */ }
}

// Thousands separators for display only; the expression keeps plain numbers.
function groupDigits(text) {
	return text.replace(/\d+(\.\d+)?(e[+-]?\d+)?/gi, (m, frac, exp) => {
		if (exp) return m;
		const [int, dec] = m.split('.');
		return int.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (dec !== undefined ? '.' + dec : '');
	});
}

const root = document.getElementById('calc');
const $ = (sel) => root.querySelector(sel);

const state = {
	expr: '',
	justEvaluated: false,
	angle: load('angle', 'deg') === 'rad' ? 'rad' : 'deg',
	inverse: false,
	memory: Number(load('memory', 0)) || 0,
	history: Array.isArray(load('history', [])) ? load('history', []).slice(0, HISTORY_MAX) : [],
};

const exprEl = $('#calc-expr');
const previewEl = $('#calc-preview');
const memEl = $('#calc-mem');
const historyEl = $('#calc-history');

function render() {
	exprEl.textContent = state.expr ? groupDigits(state.expr) : '0';
	previewEl.classList.remove('tool-error');
	if (state.justEvaluated || !state.expr) {
		previewEl.textContent = ' ';
	} else {
		try {
			previewEl.textContent = '= ' + groupDigits(formatNumber(evaluate(state.expr, { angle: state.angle })));
		} catch (e) {
			previewEl.textContent = ' ';
		}
	}
	$('[data-key="angle"]').textContent = state.angle === 'deg' ? 'DEG' : 'RAD';
	$('[data-key="inv"]').setAttribute('aria-pressed', String(state.inverse));
	root.querySelectorAll('[data-trig]').forEach((btn) => {
		btn.textContent = btn.dataset.trig + (state.inverse ? '⁻¹' : '');
	});
	const memText = groupDigits(formatNumber(state.memory));
	memEl.textContent = state.memory !== 0 ? 'M ' + memText : '';
	$('#calc-mem-value').textContent = memText;
}

function renderHistory() {
	historyEl.textContent = '';
	if (state.history.length === 0) {
		const li = document.createElement('li');
		li.className = 'tool-muted';
		li.textContent = '아직 계산 기록이 없습니다.';
		historyEl.appendChild(li);
		return;
	}
	state.history.forEach((item) => {
		const li = document.createElement('li');
		const btn = document.createElement('button');
		btn.type = 'button';
		btn.className = 'calc-history__item';
		btn.title = '결과를 계산기에 넣기';
		const expr = document.createElement('span');
		expr.className = 'calc-history__expr';
		expr.textContent = groupDigits(item.expr) + ' =';
		const res = document.createElement('strong');
		res.textContent = groupDigits(item.result);
		btn.append(expr, res);
		btn.addEventListener('click', () => {
			insertValue(item.result);
			selectTab('calc');
		});
		li.appendChild(btn);
		historyEl.appendChild(li);
	});
}

function showError(message) {
	previewEl.textContent = message;
	previewEl.classList.add('tool-error');
}

// Insert a number (memory recall, history) as its own operand.
function insertValue(value) {
	const v = value.startsWith('-') ? '(' + value + ')' : value;
	if (state.justEvaluated || !state.expr) state.expr = v;
	else if (/[\d.)πe!%]$/.test(state.expr)) state.expr += '×' + v;
	else state.expr += v;
	state.justEvaluated = false;
	render();
}

function append(text) {
	if (state.justEvaluated) {
		// After "=", a digit or function starts a new expression; an operator continues from the result.
		if (/^[\d.(πe]|^[a-z√]/.test(text)) state.expr = '';
		state.justEvaluated = false;
	}
	state.expr += text;
	render();
}

function currentValue() {
	if (!state.expr) return 0;
	return evaluate(state.expr, { angle: state.angle });
}

function equals() {
	if (!state.expr || state.justEvaluated) return;
	try {
		const result = formatNumber(evaluate(state.expr, { angle: state.angle }));
		state.history.unshift({ expr: state.expr, result });
		state.history = state.history.slice(0, HISTORY_MAX);
		save('history', state.history);
		renderHistory();
		state.expr = result;
		state.justEvaluated = true;
		render();
	} catch (e) {
		showError(e.message);
	}
}

function toggleSign() {
	state.justEvaluated = false;
	const wrapped = /\(-(\d+\.?\d*(?:e[+-]?\d+)?)$/.exec(state.expr);
	if (wrapped) {
		state.expr = state.expr.slice(0, wrapped.index) + wrapped[1];
	} else {
		const num = /(\d+\.?\d*(?:e[+-]?\d+)?)$/.exec(state.expr);
		if (num && state.expr.startsWith('-') && num.index === 1) state.expr = num[1];
		else if (num) state.expr = state.expr.slice(0, num.index) + '(-' + num[1];
		else state.expr += '(-';
	}
	render();
}

function memoryOp(kind) {
	try {
		if (kind === 'mc') state.memory = 0;
		if (kind === 'm+') state.memory = Number(formatNumber(state.memory + currentValue()));
		if (kind === 'm-') state.memory = Number(formatNumber(state.memory - currentValue()));
		if (kind === 'mr') { insertValue(formatNumber(state.memory)); return; }
		save('memory', state.memory);
		render();
	} catch (e) {
		showError(e.message);
	}
}

function press(key) {
	switch (key) {
		case '=': return equals();
		case 'ac': state.expr = ''; state.justEvaluated = false; return render();
		case 'back':
			if (state.justEvaluated) { state.expr = ''; state.justEvaluated = false; return render(); }
			state.expr = state.expr.replace(/(asin\(|acos\(|atan\(|sin\(|cos\(|tan\(|log\(|ln\(|.)$/, '');
			return render();
		case 'sign': return toggleSign();
		case 'angle':
			state.angle = state.angle === 'deg' ? 'rad' : 'deg';
			save('angle', state.angle);
			return render();
		case 'inv': state.inverse = !state.inverse; return render();
		case 'sin': case 'cos': case 'tan':
			return append((state.inverse ? 'a' : '') + key + '(');
		case 'recip':
			if (state.expr) { state.expr = '1÷(' + state.expr + ')'; state.justEvaluated = false; return render(); }
			return append('1÷(');
		case 'mc': case 'mr': case 'm+': case 'm-': return memoryOp(key);
		default: return append(key);
	}
}

root.addEventListener('click', (event) => {
	const btn = event.target.closest('button[data-key]');
	if (btn && root.contains(btn)) press(btn.dataset.key);
});

const KEYMAP = { '*': '×', '/': '÷', '-': '−', '+': '+', '^': '^', '(': '(', ')': ')', '.': '.', '%': '%', '!': '!', 'Enter': '=', '=': '=', 'Backspace': 'back', 'Escape': 'ac', 'Delete': 'ac', 'p': 'π', 'e': 'e' };

document.addEventListener('keydown', (event) => {
	if (event.ctrlKey || event.metaKey || event.altKey) return;
	if ($('#calc-panel-calc').hidden) return;
	const target = event.target.closest ? event.target : document.body;
	if (target.closest('input, select, textarea')) return;
	// Enter on a focused button should activate that button, not "=".
	if (event.key === 'Enter' && target.closest('button')) return;
	let key = null;
	if (/^\d$/.test(event.key)) key = event.key;
	else if (event.key in KEYMAP) key = KEYMAP[event.key];
	if (key === null) return;
	event.preventDefault();
	press(key);
});

$('#calc-mode').addEventListener('change', (event) => {
	root.classList.toggle('calc--sci', event.target.checked);
	save('sci', event.target.checked);
});
$('#calc-mode').checked = load('sci', false) === true;
root.classList.toggle('calc--sci', $('#calc-mode').checked);

$('#calc-history-clear').addEventListener('click', () => {
	state.history = [];
	save('history', state.history);
	renderHistory();
});

// Tabs
const tabs = Array.from(root.querySelectorAll('[role="tab"]'));
function selectTab(name) {
	tabs.forEach((tab) => {
		const active = tab.dataset.tab === name;
		tab.setAttribute('aria-selected', String(active));
		tab.tabIndex = active ? 0 : -1;
		$('#calc-panel-' + tab.dataset.tab).hidden = !active;
	});
	if (name === 'fx') initExchange();
}
tabs.forEach((tab) => tab.addEventListener('click', () => selectTab(tab.dataset.tab)));

render();
renderHistory();
