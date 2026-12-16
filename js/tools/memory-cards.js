import { createStore, createTimer, shuffle, formatTime, onVisibility, reducedMotion, el } from './game-common.js';

const LEVELS = {
	easy: { label: '쉬움 4×3', cols: 4, pairs: 6 },
	normal: { label: '보통 4×4', cols: 4, pairs: 8 },
	hard: { label: '어려움 6×5', cols: 6, pairs: 15 }
};
const EMOJI = ['🍎', '🍌', '🍇', '🍓', '🍉', '🥕', '🌽', '🍞', '🧀', '🐶', '🐱', '🐰', '🐻', '🐼', '🐸', '🐧', '🦊', '🐢', '🌻', '⭐', '🚗', '🚀', '⚽', '🎈'];

const store = createStore('memory-cards');
const $ = (id) => document.getElementById(id);
const board = $('mc-board');
const msg = $('mc-msg');
const pausedEl = $('mc-paused');

const timer = createTimer();
let level = 'easy';
let open = [];
let moves = 0;
let matched = 0;
let lock = false;
let tick = null;

function bestText() {
	const best = store.get('best-' + level, null);
	return best ? `${formatTime(best.time)} · ${best.moves}번` : '-';
}

function stats() {
	$('mc-moves').textContent = moves;
	$('mc-time').textContent = formatTime(timer.elapsed());
	$('mc-pairs').textContent = matched + ' / ' + LEVELS[level].pairs;
	$('mc-best').textContent = bestText();
}

function newGame() {
	const { cols, pairs } = LEVELS[level];
	timer.reset();
	clearInterval(tick);
	open = [];
	moves = 0;
	matched = 0;
	lock = false;
	board.textContent = '';
	board.style.setProperty('--cols', cols);
	const faces = shuffle(EMOJI).slice(0, pairs);
	shuffle(faces.concat(faces)).forEach((face, i) => {
		const card = el('button', 'mc-card');
		card.type = 'button';
		card.dataset.face = face;
		card.setAttribute('aria-label', (i + 1) + '번 카드, 뒤집혀 있음');
		card.appendChild(el('span', 'mc-face', face));
		card.addEventListener('click', () => flip(card, i));
		board.appendChild(card);
	});
	msg.className = 'game-msg';
	msg.textContent = '카드 두 장을 뒤집어 같은 그림을 찾으세요.';
	stats();
}

function flip(card, i) {
	if (lock || card.classList.contains('is-open') || !pausedEl.hidden) return;
	if (!timer.running()) {
		if (timer.elapsed() === 0) timer.start(); else timer.resume();
		clearInterval(tick);
		tick = setInterval(stats, 200);
	}
	card.classList.add('is-open');
	card.setAttribute('aria-label', (i + 1) + '번 카드, ' + card.dataset.face);
	open.push(card);
	if (open.length < 2) return;
	moves++;
	const [a, b] = open;
	open = [];
	if (a.dataset.face === b.dataset.face) {
		a.classList.add('is-done');
		b.classList.add('is-done');
		a.disabled = b.disabled = true;
		matched++;
		if (matched === LEVELS[level].pairs) finish();
	} else {
		lock = true;
		setTimeout(() => {
			[a, b].forEach((c) => {
				c.classList.remove('is-open');
				c.setAttribute('aria-label', c.getAttribute('aria-label').replace(/, .*$/, ', 뒤집혀 있음'));
			});
			lock = false;
		}, reducedMotion ? 600 : 800);
	}
	stats();
}

function finish() {
	const time = timer.stop();
	clearInterval(tick);
	const best = store.get('best-' + level, null);
	const isBest = !best || time < best.time || (time === best.time && moves < best.moves);
	if (isBest) store.set('best-' + level, { time, moves });
	msg.className = 'game-msg game-msg--good';
	msg.textContent = `다 찾았어요! ${formatTime(time)}, ${moves}번 만에` + (isBest ? ' · 최고 기록!' : '');
	stats();
}

const levelBox = $('mc-levels');
Object.entries(LEVELS).forEach(([key, cfg]) => {
	const b = el('button', '', cfg.label);
	b.type = 'button';
	b.setAttribute('aria-pressed', String(key === level));
	b.addEventListener('click', () => {
		level = key;
		levelBox.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
		newGame();
	});
	levelBox.appendChild(b);
});

$('mc-new').addEventListener('click', newGame);
pausedEl.addEventListener('click', () => {
	pausedEl.hidden = true;
	if (timer.elapsed() > 0 && matched < LEVELS[level].pairs) { timer.resume(); tick = setInterval(stats, 200); }
});
onVisibility(() => {
	if (timer.running()) { timer.pause(); clearInterval(tick); pausedEl.hidden = false; }
});

newGame();
