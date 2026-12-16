import { createStore, randInt, onVisibility, el } from './game-common.js';

const ROUNDS = 5;
const store = createStore('reaction');
const $ = (id) => document.getElementById(id);
const pad = $('rx-pad');
const title = $('rx-title');
const sub = $('rx-sub');

// idle -> waiting -> go -> (shown) -> waiting ... -> done
let state = 'idle';
let times = [];
let faults = 0;
let goAt = 0;
let waitTimer = null;

function setPad(cls, big, small) {
	pad.className = 'rx-pad rx-pad--' + cls;
	title.textContent = big;
	sub.textContent = small;
}

function stats() {
	$('rx-round').textContent = Math.min(times.length + 1, ROUNDS) + ' / ' + ROUNDS;
	$('rx-last').textContent = times.length ? times[times.length - 1] + 'ms' : '-';
	$('rx-faults').textContent = faults;
	const best = store.get('bestAvg', null);
	$('rx-best').textContent = best ? best + 'ms' : '-';
}

function wait() {
	state = 'waiting';
	setPad('wait', '기다리세요…', '초록색으로 바뀌면 바로 누르세요');
	waitTimer = setTimeout(() => {
		state = 'go';
		goAt = performance.now();
		setPad('go', '지금!', '');
	}, randInt(1500, 4500));
}

function press() {
	if (state === 'idle' || state === 'shown' || state === 'done') {
		if (state === 'idle' || state === 'done') { times = []; faults = 0; }
		stats();
		wait();
	} else if (state === 'waiting') {
		clearTimeout(waitTimer);
		faults++;
		state = 'shown';
		setPad('fault', '너무 빨랐어요!', '색이 바뀌기 전에 눌렀습니다. 이 라운드는 다시 합니다. 눌러서 계속');
		stats();
	} else if (state === 'go') {
		const ms = Math.round(performance.now() - goAt);
		times.push(ms);
		if (times.length < ROUNDS) {
			state = 'shown';
			setPad('result', ms + 'ms', '눌러서 다음 라운드');
		} else {
			finish();
		}
		stats();
	}
}

function finish() {
	state = 'done';
	const avg = Math.round(times.reduce((a, b) => a + b, 0) / times.length);
	const best = store.get('bestAvg', null);
	const isBest = best === null || avg < best;
	if (isBest) store.set('bestAvg', avg);
	const history = [{ avg, faults }].concat(store.get('history', [])).slice(0, 5);
	store.set('history', history);
	setPad('result', '평균 ' + avg + 'ms', (isBest ? '최고 기록! ' : '') + `${times.join(' · ')}ms · 눌러서 다시 시작`);
	showHistory();
}

function showHistory() {
	const box = $('rx-records');
	box.textContent = '';
	const history = store.get('history', []);
	if (!history.length) return;
	box.appendChild(el('span', '', '최근 평균 기록'));
	const ol = el('ol');
	history.forEach((h) => ol.appendChild(el('li', '', `${h.avg}ms` + (h.faults ? ` (반칙 ${h.faults}회)` : ''))));
	box.appendChild(ol);
}

// pointerdown reacts faster than click.
pad.addEventListener('pointerdown', (e) => { e.preventDefault(); press(); });
pad.addEventListener('keydown', (e) => {
	if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) { e.preventDefault(); press(); }
});

onVisibility(() => {
	if (state === 'waiting' || state === 'go') {
		clearTimeout(waitTimer);
		state = 'shown';
		setPad('fault', '일시정지', '탭을 벗어나 이번 라운드를 취소했습니다. 눌러서 다시');
	}
});

stats();
showHistory();
