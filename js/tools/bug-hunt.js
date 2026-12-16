import { QUESTIONS } from './bug-hunt-questions.js';
import { createStore, createTimer, shuffle, onVisibility, el } from './game-common.js';

const ROUND = 10;
const LIMIT = 30000; // ms per question

const store = createStore('bug-hunt');
const $ = (id) => document.getElementById(id);
const board = $('bh-board');
const msg = $('bh-msg');
const explain = $('bh-explain');
const nextBtn = $('bh-next');
const pausedEl = $('bh-paused');

const timer = createTimer();
let queue = [];
let index = 0;
let score = 0;
let streak = 0;
let answered = true;
let tick = null;

function stats() {
	$('bh-score').textContent = score;
	$('bh-streak').textContent = streak;
	$('bh-best').textContent = store.get('best', 0);
	$('bh-best-streak').textContent = store.get('bestStreak', 0);
}

function start() {
	queue = shuffle(QUESTIONS).slice(0, ROUND);
	index = 0;
	score = 0;
	streak = 0;
	$('bh-start').hidden = true;
	show();
}

function show() {
	const q = queue[index];
	answered = false;
	explain.hidden = true;
	nextBtn.hidden = true;
	msg.className = 'game-msg';
	msg.textContent = `${index + 1} / ${ROUND} · ${q.lang} · 의도: ${q.goal}`;
	board.textContent = '';
	q.code.forEach((line, i) => {
		const b = el('button', 'bh-line');
		b.type = 'button';
		b.appendChild(el('span', 'bh-no', String(i + 1)));
		b.appendChild(el('code', '', line || ' '));
		if (!line.trim()) b.disabled = true;
		b.addEventListener('click', () => answer(i));
		board.appendChild(b);
	});
	timer.start();
	clearInterval(tick);
	tick = setInterval(update, 100);
	update();
	stats();
}

function update() {
	const left = Math.max(0, LIMIT - timer.elapsed());
	$('bh-time').textContent = Math.ceil(left / 1000) + '초';
	$('bh-bar').style.width = (left / LIMIT) * 100 + '%';
	if (left === 0 && !answered) answer(-1);
}

function answer(choice) {
	if (answered) return;
	answered = true;
	timer.pause();
	clearInterval(tick);
	const q = queue[index];
	const lines = board.querySelectorAll('.bh-line');
	lines.forEach((b) => { b.disabled = true; });
	lines[q.bug].classList.add('bh-line--bug');
	if (choice === q.bug) {
		const gained = 10 + Math.floor((LIMIT - timer.elapsed()) / 1000);
		score += gained;
		streak++;
		if (streak > store.get('bestStreak', 0)) store.set('bestStreak', streak);
		msg.className = 'game-msg game-msg--good';
		msg.textContent = `정답! +${gained}점 (기본 10 + 남은 초)`;
	} else {
		if (choice >= 0) lines[choice].classList.add('bh-line--wrong');
		streak = 0;
		msg.className = 'game-msg game-msg--bad';
		msg.textContent = choice < 0 ? `시간 초과. 버그는 ${q.bug + 1}번째 줄입니다.` : `아쉽네요. 버그는 ${q.bug + 1}번째 줄입니다.`;
	}
	explain.textContent = q.explain;
	explain.hidden = false;
	nextBtn.textContent = index + 1 < ROUND ? '다음 문제' : '결과 보기';
	nextBtn.hidden = false;
	nextBtn.focus();
	stats();
}

function next() {
	index++;
	if (index < ROUND) { show(); return; }
	const best = store.get('best', 0);
	if (score > best) store.set('best', score);
	board.textContent = '';
	explain.hidden = true;
	nextBtn.hidden = true;
	msg.className = 'game-msg game-msg--good';
	msg.textContent = `라운드 끝! ${score}점` + (score > best ? ' · 최고 점수 갱신' : '') + '.';
	$('bh-start').textContent = '한 판 더';
	$('bh-start').hidden = false;
	$('bh-start').focus();
	stats();
}

$('bh-start').addEventListener('click', start);
nextBtn.addEventListener('click', next);
pausedEl.addEventListener('click', () => {
	pausedEl.hidden = true;
	if (!answered) { timer.resume(); tick = setInterval(update, 100); }
});

// Number keys 1-9 pick a line.
document.addEventListener('keydown', (e) => {
	if (answered || !pausedEl.hidden || e.ctrlKey || e.metaKey || e.altKey) return;
	const n = Number(e.key);
	const lines = board.querySelectorAll('.bh-line');
	if (n >= 1 && n <= lines.length && !lines[n - 1].disabled) answer(n - 1);
});

onVisibility(() => {
	if (!answered && timer.running()) {
		timer.pause();
		clearInterval(tick);
		pausedEl.hidden = false;
	}
});

stats();
