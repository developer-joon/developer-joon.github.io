import { SNIPPETS } from './code-typing-snippets.js';
import { createStore, createTimer, formatTime, onVisibility, el } from './game-common.js';

const store = createStore('code-typing');
const $ = (id) => document.getElementById(id);
const codeEl = $('ct-code');
const input = $('ct-input');
const msg = $('ct-msg');
const pausedEl = $('ct-paused');

const timer = createTimer();
let lang = '전체';
let snippet = null;
let spans = [];
let typed = 0;
let errors = 0;
let done = false;
let tick = null;
let prevLen = 0; // input length after the last processed event

function pick() {
	const pool = SNIPPETS.filter((s) => (lang === '전체' || s.lang === lang) && s !== snippet);
	snippet = pool[Math.floor(Math.random() * pool.length)] || SNIPPETS[0];
	reset();
}

function reset() {
	timer.reset();
	clearInterval(tick);
	typed = 0;
	errors = 0;
	done = false;
	input.value = '';
	prevLen = 0;
	codeEl.textContent = '';
	spans = [];
	for (const ch of snippet.code) {
		const span = el('span', ch === '\n' ? 'ct-nl' : '', ch === '\n' ? '↵' : ch);
		codeEl.appendChild(span);
		if (ch === '\n') codeEl.appendChild(document.createTextNode('\n'));
		spans.push(span);
	}
	$('ct-lang').textContent = snippet.lang;
	msg.textContent = '코드 영역을 누르고 입력을 시작하세요. 첫 글자를 치는 순간 시간이 흐릅니다.';
	msg.className = 'game-msg';
	render();
	stats();
}

function render() {
	const v = input.value;
	spans.forEach((span, i) => {
		let cls = span.classList.contains('ct-nl') ? 'ct-nl' : '';
		if (i < v.length) cls += v[i] === snippet.code[i] ? ' ct-ok' : ' ct-bad';
		else if (i === v.length && !done) cls += ' ct-cur';
		span.className = cls.trim();
	});
}

function correctCount() {
	let n = 0;
	for (let i = 0; i < input.value.length; i++) if (input.value[i] === snippet.code[i]) n++;
	return n;
}

function wpm() {
	const min = timer.elapsed() / 60000;
	return min > 0 ? Math.round(correctCount() / 5 / min) : 0;
}

function accuracy() {
	return typed ? Math.round(((typed - errors) / typed) * 100) : 100;
}

function stats() {
	$('ct-wpm').textContent = wpm();
	$('ct-acc').textContent = accuracy() + '%';
	$('ct-time').textContent = formatTime(timer.elapsed());
	$('ct-best').textContent = store.get('best', 0);
}

function onInput(from) {
	if (done) { input.value = input.value.slice(0, from); return; }
	const target = snippet.code;
	if (input.value.length > target.length) input.value = input.value.slice(0, target.length);
	const v = input.value;
	if (!timer.running() && v.length > 0) {
		if (timer.elapsed() === 0) { timer.start(); tick = setInterval(stats, 200); }
		else timer.resume();
		pausedEl.hidden = true;
	}
	for (let i = from; i < v.length; i++) {
		typed++;
		if (v[i] !== target[i]) errors++;
	}
	prevLen = v.length;
	render();
	if (v.length === target.length) finish();
}

function finish() {
	done = true;
	timer.stop();
	clearInterval(tick);
	const result = { wpm: wpm(), acc: accuracy(), lang: snippet.lang };
	const best = store.get('best', 0);
	if (result.wpm > best) store.set('best', result.wpm);
	const history = [result].concat(store.get('history', [])).slice(0, 5);
	store.set('history', history);
	stats();
	render();
	const wrong = snippet.code.length - correctCount();
	msg.className = 'game-msg ' + (wrong ? 'game-msg--bad' : 'game-msg--good');
	msg.textContent = `완료! ${result.wpm} WPM, 정확도 ${result.acc}%` +
		(wrong ? `, 틀린 채로 남은 글자 ${wrong}개` : ', 오타 없이 마무리') +
		(result.wpm > best ? ' · 최고 기록 갱신' : '') + '. Enter로 다음 코드';
	showHistory();
}

function showHistory() {
	const box = $('ct-records');
	box.textContent = '';
	const history = store.get('history', []);
	if (!history.length) return;
	box.appendChild(el('span', '', '최근 기록'));
	const ol = el('ol');
	history.forEach((h) => ol.appendChild(el('li', '', `${h.lang} · ${h.wpm} WPM · 정확도 ${h.acc}%`)));
	box.appendChild(ol);
}

input.addEventListener('input', () => onInput(Math.min(prevLen, input.value.length)));
input.addEventListener('paste', (e) => e.preventDefault());
input.addEventListener('keydown', (e) => {
	if (done && e.key === 'Enter') { e.preventDefault(); pick(); return; }
	if (e.key === 'Tab' && !done) {
		// Tab fills the run of spaces the snippet expects at the cursor.
		e.preventDefault();
		let n = 0;
		while (snippet.code[input.value.length + n] === ' ') n++;
		if (!n) return;
		input.value += ' '.repeat(n);
		onInput(prevLen);
	}
	if (e.key.startsWith('Arrow') || e.key === 'Home' || e.key === 'End') e.preventDefault();
});
// Keep the caret at the end so the input always lines up with the snippet.
input.addEventListener('select', () => input.setSelectionRange(input.value.length, input.value.length));

$('ct-next').addEventListener('click', pick);
$('ct-restart').addEventListener('click', () => { reset(); input.focus(); });
pausedEl.addEventListener('click', () => { pausedEl.hidden = true; input.focus(); });

const langs = ['전체'].concat([...new Set(SNIPPETS.map((s) => s.lang))]);
const langBox = $('ct-langs');
langs.forEach((name) => {
	const b = el('button', '', name);
	b.type = 'button';
	b.setAttribute('aria-pressed', String(name === lang));
	b.addEventListener('click', () => {
		lang = name;
		langBox.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
		pick();
	});
	langBox.appendChild(b);
});

onVisibility(() => {
	if (timer.running()) { timer.pause(); pausedEl.hidden = false; stats(); }
});

pick();
showHistory();
