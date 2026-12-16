import { createStore, createTimer, shuffle, formatTime, onVisibility, reducedMotion, el } from './game-common.js';

const SIZES = [3, 4, 5];
const store = createStore('number-order');
const $ = (id) => document.getElementById(id);
const board = $('no-board');
const msg = $('no-msg');
const pausedEl = $('no-paused');

const timer = createTimer();
let size = 3;
let next = 1;
let misses = 0;
let tick = null;

function stats() {
	const total = size * size;
	$('no-next').textContent = next <= total ? next : '끝';
	$('no-time').textContent = formatTime(timer.elapsed());
	$('no-miss').textContent = misses;
	const best = store.get('best-' + size, null);
	$('no-best').textContent = best ? formatTime(best) : '-';
}

function newGame() {
	timer.reset();
	clearInterval(tick);
	next = 1;
	misses = 0;
	board.textContent = '';
	board.style.setProperty('--size', size);
	const nums = shuffle(Array.from({ length: size * size }, (_, i) => i + 1));
	nums.forEach((n) => {
		const b = el('button', 'no-cell', String(n));
		b.type = 'button';
		b.addEventListener('click', () => tap(b, n));
		board.appendChild(b);
	});
	msg.className = 'game-msg';
	msg.textContent = '1부터 순서대로 누르세요. 1을 누르면 시간이 시작됩니다.';
	stats();
}

function tap(button, n) {
	if (!pausedEl.hidden || next > size * size) return;
	if (n !== next) {
		misses++;
		msg.className = 'game-msg game-msg--bad';
		msg.textContent = `${n}이(가) 아니라 ${next}을(를) 찾아보세요.`;
		if (!reducedMotion) {
			button.classList.remove('game-shake');
			void button.offsetWidth; // restart the animation
			button.classList.add('game-shake');
		}
		stats();
		return;
	}
	if (n === 1) { timer.start(); tick = setInterval(stats, 100); }
	button.classList.add('is-done');
	button.disabled = true;
	next++;
	msg.className = 'game-msg';
	msg.textContent = next <= size * size ? `좋아요. 다음은 ${next}` : '';
	if (next > size * size) finish();
	stats();
}

function finish() {
	const time = timer.stop();
	clearInterval(tick);
	const best = store.get('best-' + size, null);
	const isBest = best === null || time < best;
	if (isBest) store.set('best-' + size, time);
	msg.className = 'game-msg game-msg--good';
	msg.textContent = `완료! ${formatTime(time)}` + (misses ? `, 잘못 누른 횟수 ${misses}번` : ', 한 번도 틀리지 않았어요') + (isBest ? ' · 최고 기록!' : '');
	stats();
}

const sizeBox = $('no-sizes');
SIZES.forEach((s) => {
	const b = el('button', '', `${s}×${s} (1~${s * s})`);
	b.type = 'button';
	b.setAttribute('aria-pressed', String(s === size));
	b.addEventListener('click', () => {
		size = s;
		sizeBox.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
		newGame();
	});
	sizeBox.appendChild(b);
});

$('no-new').addEventListener('click', newGame);
pausedEl.addEventListener('click', () => {
	pausedEl.hidden = true;
	if (next > 1 && next <= size * size) { timer.resume(); tick = setInterval(stats, 100); }
});
onVisibility(() => {
	if (timer.running()) { timer.pause(); clearInterval(tick); pausedEl.hidden = false; }
});

newGame();
