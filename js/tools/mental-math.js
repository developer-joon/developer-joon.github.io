import { createStore, createTimer, randInt, onVisibility, el } from './game-common.js';

const DURATION = 60000;

export const LEVELS = {
	low: '초등 저학년',
	high: '초등 고학년',
	adult: '성인'
};

// Returns { text, answer }. Answers are always non-negative integers.
export function makeProblem(level, random = Math.random) {
	const r = (a, b) => randInt(a, b, random);
	const ops = level === 'low' ? ['+', '-'] : ['+', '-', '×', '÷'];
	const op = ops[r(0, ops.length - 1)];
	let a;
	let b;
	if (level === 'low') {
		if (op === '+') { a = r(1, 10); b = r(1, 10); } else { a = r(2, 20); b = r(1, Math.min(a, 10)); }
	} else if (level === 'high') {
		if (op === '+') { a = r(10, 99); b = r(10, 99); }
		else if (op === '-') { a = r(20, 99); b = r(10, a); }
		else if (op === '×') { a = r(2, 9); b = r(2, 9); }
		else { b = r(2, 9); a = b * r(2, 9); }
	} else {
		if (op === '+') { a = r(100, 999); b = r(10, 999); }
		else if (op === '-') { a = r(100, 999); b = r(10, a); }
		else if (op === '×') { a = r(12, 99); b = r(2, 9); }
		else { b = r(3, 12); a = b * r(6, 30); }
	}
	const answer = op === '+' ? a + b : op === '-' ? a - b : op === '×' ? a * b : a / b;
	return { text: `${a} ${op === '-' ? '−' : op} ${b}`, answer };
}

const root = typeof document !== 'undefined' && document.getElementById('mm-app');
if (root) init();

function init() {
	const store = createStore('mental-math');
	const $ = (id) => document.getElementById(id);
	const input = $('mm-input');
	const msg = $('mm-msg');
	const pausedEl = $('mm-paused');
	const timer = createTimer();
	let level = 'low';
	let problem = null;
	let correct = 0;
	let wrong = 0;
	let playing = false;
	let tick = null;

	function stats() {
		$('mm-time').textContent = Math.ceil(Math.max(0, DURATION - timer.elapsed()) / 1000) + '초';
		$('mm-correct').textContent = correct;
		$('mm-wrong').textContent = wrong;
		$('mm-best').textContent = store.get('best-' + level, 0);
	}

	function nextProblem() {
		problem = makeProblem(level);
		$('mm-problem').textContent = problem.text + ' = ?';
		input.value = '';
	}

	function start() {
		correct = 0;
		wrong = 0;
		playing = true;
		input.disabled = false;
		$('mm-start').hidden = true;
		msg.className = 'game-msg';
		msg.textContent = '답을 입력하면 맞는 순간 다음 문제로 넘어갑니다.';
		nextProblem();
		input.focus();
		timer.start();
		clearInterval(tick);
		tick = setInterval(update, 100);
		stats();
	}

	function update() {
		stats();
		if (timer.elapsed() >= DURATION) finish();
	}

	function finish() {
		playing = false;
		timer.stop();
		clearInterval(tick);
		input.disabled = true;
		input.value = '';
		$('mm-problem').textContent = '끝!';
		const best = store.get('best-' + level, 0);
		if (correct > best) store.set('best-' + level, correct);
		msg.className = 'game-msg game-msg--good';
		msg.textContent = `${LEVELS[level]} · 정답 ${correct}개, 오답 ${wrong}개` + (correct > best ? ' · 최고 기록!' : '');
		$('mm-start').textContent = '다시 하기';
		$('mm-start').hidden = false;
		stats();
	}

	input.addEventListener('input', () => {
		input.value = input.value.replace(/\D/g, '');
		if (playing && input.value !== '' && Number(input.value) === problem.answer) {
			correct++;
			msg.className = 'game-msg game-msg--good';
			msg.textContent = '정답!';
			nextProblem();
			stats();
		}
	});
	input.addEventListener('keydown', (e) => {
		if (e.key !== 'Enter' || !playing || input.value === '') return;
		e.preventDefault();
		wrong++;
		msg.className = 'game-msg game-msg--bad';
		msg.textContent = `${problem.text} = ${problem.answer}`;
		nextProblem();
		stats();
	});
	$('mm-skip').addEventListener('click', () => {
		if (!playing) return;
		wrong++;
		msg.className = 'game-msg game-msg--bad';
		msg.textContent = `${problem.text} = ${problem.answer}`;
		nextProblem();
		input.focus();
		stats();
	});
	$('mm-start').addEventListener('click', start);

	const levelBox = $('mm-levels');
	Object.entries(LEVELS).forEach(([key, label]) => {
		const b = el('button', '', label);
		b.type = 'button';
		b.setAttribute('aria-pressed', String(key === level));
		b.addEventListener('click', () => {
			if (playing) return;
			level = key;
			levelBox.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
			stats();
		});
		levelBox.appendChild(b);
	});

	pausedEl.addEventListener('click', () => {
		pausedEl.hidden = true;
		if (playing) { timer.resume(); tick = setInterval(update, 100); input.focus(); }
	});
	onVisibility(() => {
		if (playing && timer.running()) { timer.pause(); clearInterval(tick); pausedEl.hidden = false; }
	});

	input.disabled = true;
	stats();
}
