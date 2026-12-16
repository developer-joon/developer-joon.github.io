import { KEYMAP, ROWS, JAMO_KEY, jamoFromEvent, compare, score } from './hangul-core.js';
import { store, el, shuffle } from './fun-common.js';

const db = store('hangul-typing');

const SENTENCES = [
	'가는 말이 고와야 오는 말이 곱다.',
	'낮말은 새가 듣고 밤말은 쥐가 듣는다.',
	'천 리 길도 한 걸음부터.',
	'티끌 모아 태산.',
	'백지장도 맞들면 낫다.',
	'호랑이도 제 말 하면 온다.',
	'세 살 버릇 여든까지 간다.',
	'원숭이도 나무에서 떨어질 때가 있다.',
	'발 없는 말이 천 리 간다.',
	'콩 심은 데 콩 나고 팥 심은 데 팥 난다.',
	'등잔 밑이 어둡다.',
	'소 잃고 외양간 고친다.',
	'우물을 파도 한 우물을 파라.',
	'아니 땐 굴뚝에 연기 날까.',
	'고래 싸움에 새우 등 터진다.',
	'될성부른 나무는 떡잎부터 알아본다.',
	'하늘이 무너져도 솟아날 구멍이 있다.',
	'돌다리도 두들겨 보고 건너라.',
	'개구리 올챙이 적 생각 못 한다.',
	'빈 수레가 요란하다.',
	'시작이 반이다.',
	'말 한마디로 천 냥 빚을 갚는다.',
	'오늘 점심은 따뜻한 국밥으로 먹고 싶다.',
	'퇴근길 지하철에서 읽을 책을 한 권 챙겼다.',
	'비가 올 것 같으니 우산을 꼭 챙겨 가세요.',
	'주말에는 오랜만에 친구와 산책을 하기로 했다.',
	'커피를 마시기 전에 물부터 한 잔 마신다.',
	'내일 아침 회의는 열 시에 시작합니다.',
	'창문을 열었더니 시원한 바람이 들어왔다.',
	'냉장고에 남은 재료로 볶음밥을 만들었다.',
	'버스가 늦게 와서 조금 뛰어야 했다.',
	'새로 산 키보드는 소리가 조용해서 마음에 든다.',
	'저녁에는 가볍게 삼십 분 정도 걷는다.',
	'화분에 물을 주는 것을 또 잊어버렸다.',
	'택배가 도착하면 문 앞에 두고 가 주세요.',
	'따뜻한 차 한 잔이 생각나는 날씨다.',
	'일찍 자고 일찍 일어나는 습관을 들이고 있다.',
	'오늘 할 일을 종이에 적어 두면 마음이 편하다.',
	'동네 빵집에서 갓 구운 식빵을 샀다.',
	'코드를 고치기 전에 테스트부터 돌려 본다.',
	'밤하늘에 별이 유난히 많이 보였다.',
	'엘리베이터가 점검 중이라 계단으로 올라갔다.',
	'닭갈비를 먹으러 춘천까지 다녀왔다.',
	'괜찮다면 잠깐 앉아서 이야기 좀 할까요?',
	'읽지 않은 메일이 쌓여서 하나씩 정리했다.',
];

const WORDS = [
	'사과', '바다', '하늘', '컴퓨터', '키보드', '닭갈비', '김치찌개', '떡볶이', '자전거', '무지개',
	'햇살', '꽃잎', '읽기', '앉다', '없다', '괜찮아', '짜장면', '쌀국수', '빵집', '우산',
	'도서관', '지하철', '엘리베이터', '냉장고', '강아지', '고양이', '다람쥐', '눈사람', '별똥별', '바람개비',
	'소나기', '여름밤', '겨울잠', '손뼉', '빨래', '뚜껑', '쑥갓', '찌개', '꿈나무', '똑딱이',
	'왜냐하면', '외할머니', '원숭이', '의자', '귀걸이', '훨씬', '뒤뜰', '웬일', '흙길', '값어치',
	'몫', '넋', '삶', '젊음', '밟다', '핥다', '옳다', '맑음', '굵다', '여덟',
];

const STAGES = {
	home: { label: '기본 자리', codes: ROWS[1], shift: false },
	top: { label: '윗줄', codes: ROWS[0], shift: false },
	bottom: { label: '아랫줄', codes: ROWS[2], shift: false },
	all: { label: '전체 + 쌍자음', codes: ROWS.flat(), shift: true },
};

const MODE_LABEL = { drill: '자리 연습', word: '낱말 연습', sentence: '짧은 글 연습' };
const DRILL_LEN = 40;
const WORD_COUNT = 10;
const SENTENCE_COUNT = 5;
const BEST_MIN_ACC = 90;

const $ = (id) => document.getElementById(id);
const ui = {
	tabs: document.querySelectorAll('[data-ht-mode]'),
	drill: $('ht-drill'),
	text: $('ht-text'),
	stage: $('ht-stage'),
	strip: $('ht-strip'),
	pad: $('ht-pad'),
	keyboard: $('ht-keyboard'),
	target: $('ht-target'),
	input: $('ht-input'),
	progress: $('ht-progress'),
	cpm: $('ht-cpm'),
	acc: $('ht-acc'),
	restart: $('ht-restart'),
	result: $('ht-result'),
	best: $('ht-best'),
};

let mode = 'drill';
let timer = null;

// ---------- shared stats ----------

function minutesSince(start) {
	return start ? Math.max((performance.now() - start) / 60000, 1 / 600) : 0;
}

function showStats(okStrokes, correct, total, start) {
	const min = minutesSince(start);
	ui.cpm.textContent = min ? String(Math.round(okStrokes / min)) : '0';
	ui.acc.textContent = total ? Math.round((correct / total) * 100) + '%' : '-';
}

function startTicker(fn) {
	stopTicker();
	timer = setInterval(fn, 500);
}

function stopTicker() {
	if (timer) clearInterval(timer);
	timer = null;
}

function finish(bestKey, cpm, acc, label) {
	stopTicker();
	const best = db.get('best', {});
	const prev = best[bestKey];
	let msg = label + ' 완료: ' + cpm + '타/분, 정확도 ' + acc + '%.';
	if (acc >= BEST_MIN_ACC && (!prev || cpm > prev.cpm)) {
		best[bestKey] = { cpm, acc, date: new Date().toISOString().slice(0, 10) };
		db.set('best', best);
		msg += ' 최고 기록을 새로 세웠습니다!';
	} else if (acc < BEST_MIN_ACC) {
		msg += ' 정확도 ' + BEST_MIN_ACC + '% 이상일 때만 최고 기록에 남습니다.';
	}
	ui.result.textContent = msg;
	ui.result.hidden = false;
	renderBest();
}

function renderBest() {
	const best = db.get('best', {});
	ui.best.textContent = '';
	const rows = [];
	for (const key of Object.keys(STAGES)) rows.push(['drill-' + key, '자리 연습 · ' + STAGES[key].label]);
	rows.push(['word', MODE_LABEL.word], ['sentence', MODE_LABEL.sentence]);
	for (const [key, label] of rows) {
		const tr = el('tr');
		const rec = best[key];
		tr.append(el('td', '', label), el('td', '', rec ? rec.cpm + '타' : '-'), el('td', '', rec ? rec.acc + '%' : '-'), el('td', '', rec ? rec.date : '-'));
		ui.best.append(tr);
	}
}

// ---------- 자리 연습 (physical key positions, no IME involved) ----------

const drill = { seq: [], pos: 0, ok: 0, miss: 0, start: null, done: false };

function buildKeyboard() {
	ui.keyboard.textContent = '';
	ROWS.forEach((row, r) => {
		const line = el('div', 'ht-kb__row ht-kb__row--' + r);
		if (r === 2) line.append(keyCap('Shift', '⇧ Shift', '', 'ht-kb__key--wide'));
		for (const code of row) {
			const [normal, shifted] = KEYMAP[code];
			line.append(keyCap(code, normal, shifted || ''));
		}
		if (r === 2) line.append(keyCap('Shift', '⇧ Shift', '', 'ht-kb__key--wide'));
		ui.keyboard.append(line);
	});
}

function keyCap(code, main, sub, extra) {
	const k = el('div', 'ht-kb__key' + (extra ? ' ' + extra : ''));
	k.dataset.code = code;
	if (sub) k.append(el('small', '', sub));
	k.append(el('span', '', main));
	return k;
}

function newDrill() {
	const stage = STAGES[ui.stage.value];
	const pool = [];
	for (const code of stage.codes) {
		pool.push(KEYMAP[code][0]);
		if (stage.shift && KEYMAP[code][1]) pool.push(KEYMAP[code][1]);
	}
	drill.seq = [];
	for (let i = 0; i < DRILL_LEN; i++) {
		let j;
		do { j = pool[Math.floor(Math.random() * pool.length)]; } while (i > 0 && j === drill.seq[i - 1] && pool.length > 1);
		drill.seq.push(j);
	}
	Object.assign(drill, { pos: 0, ok: 0, miss: 0, start: null, done: false });
	ui.result.hidden = true;
	stopTicker();
	renderDrill();
}

function renderDrill() {
	ui.strip.textContent = '';
	const from = Math.max(0, drill.pos - 4);
	drill.seq.slice(from, from + 14).forEach((j, i) => {
		const idx = from + i;
		const cls = idx < drill.pos ? 'ht-jamo ht-jamo--done' : idx === drill.pos ? 'ht-jamo ht-jamo--cur' : 'ht-jamo';
		ui.strip.append(el('span', cls, j));
	});
	ui.progress.textContent = drill.pos + ' / ' + drill.seq.length;
	const next = drill.done ? null : JAMO_KEY[drill.seq[drill.pos]];
	for (const k of ui.keyboard.querySelectorAll('.ht-kb__key')) {
		const on = next && (k.dataset.code === next.code || (next.shift && k.dataset.code === 'Shift'));
		k.classList.toggle('ht-kb__key--next', Boolean(on));
	}
	showStats(drill.ok, drill.ok, drill.ok + drill.miss, drill.start);
}

function flashKey(code) {
	const k = ui.keyboard.querySelector('[data-code="' + code + '"]');
	if (!k) return;
	k.classList.add('ht-kb__key--miss');
	setTimeout(() => k.classList.remove('ht-kb__key--miss'), 250);
}

ui.pad.addEventListener('keydown', (e) => {
	if (mode !== 'drill' || e.ctrlKey || e.metaKey || e.altKey) return;
	const jamo = jamoFromEvent(e.code, e.shiftKey);
	if (!jamo) return;
	e.preventDefault();
	if (drill.done) return;
	if (!drill.start) {
		drill.start = performance.now();
		startTicker(() => showStats(drill.ok, drill.ok, drill.ok + drill.miss, drill.start));
	}
	if (jamo === drill.seq[drill.pos]) {
		drill.ok++;
		drill.pos++;
	} else {
		drill.miss++;
		flashKey(e.code);
	}
	if (drill.pos >= drill.seq.length) {
		drill.done = true;
		const cpm = Math.round(drill.ok / minutesSince(drill.start));
		const acc = Math.round((drill.ok / (drill.ok + drill.miss)) * 100);
		renderDrill();
		finish('drill-' + ui.stage.value, cpm, acc, '자리 연습(' + STAGES[ui.stage.value].label + ')');
		return;
	}
	renderDrill();
});

ui.stage.addEventListener('change', () => { newDrill(); ui.pad.focus(); });

// ---------- 낱말 / 짧은 글 연습 (OS IME input, compared per syllable) ----------

const run = { items: [], idx: 0, start: null, correct: 0, total: 0, okStrokes: 0, composing: false, pendingSubmit: false, justSubmitted: false };

function newRun() {
	run.items = mode === 'word' ? shuffle(WORDS).slice(0, WORD_COUNT) : shuffle(SENTENCES).slice(0, SENTENCE_COUNT);
	Object.assign(run, { idx: 0, start: null, correct: 0, total: 0, okStrokes: 0, pendingSubmit: false, justSubmitted: false });
	ui.input.value = '';
	ui.input.disabled = false;
	ui.result.hidden = true;
	stopTicker();
	renderLine();
}

function liveStats() {
	// count the committed part of the current line too, so the numbers move while typing
	let typed = ui.input.value;
	if (run.composing) typed = Array.from(typed).slice(0, -1).join('');
	const cur = score(typed, run.items[run.idx] || '');
	const curTotal = Array.from(typed).length;
	const curCorrect = cur.correct;
	showStats(run.okStrokes + cur.okStrokes, run.correct + curCorrect, run.total + curTotal, run.start);
}

function renderLine() {
	const target = run.items[run.idx] || '';
	const { states, extra } = compare(ui.input.value, target, run.composing);
	ui.target.textContent = '';
	Array.from(target).forEach((ch, i) => {
		const span = el('span', 'ht-ch ht-ch--' + states[i], ch);
		if (i === Array.from(ui.input.value).length) span.classList.add('ht-ch--cur');
		ui.target.append(span);
	});
	if (extra) ui.target.append(el('span', 'ht-ch ht-ch--err', '+' + extra));
	ui.progress.textContent = Math.min(run.idx + 1, run.items.length) + ' / ' + run.items.length;
	liveStats();
}

function submitLine() {
	run.pendingSubmit = false;
	const typed = ui.input.value;
	if (!typed.trim() || run.idx >= run.items.length) return;
	const s = score(typed, run.items[run.idx]);
	run.correct += s.correct;
	run.total += s.total;
	run.okStrokes += s.okStrokes;
	run.idx++;
	ui.input.value = '';
	run.justSubmitted = true;
	if (run.idx >= run.items.length) {
		const cpm = Math.round(run.okStrokes / minutesSince(run.start));
		const acc = Math.round((run.correct / run.total) * 100);
		ui.input.disabled = true;
		ui.target.textContent = '';
		ui.progress.textContent = run.items.length + ' / ' + run.items.length;
		showStats(run.okStrokes, run.correct, run.total, run.start);
		finish(mode, cpm, acc, MODE_LABEL[mode]);
		return;
	}
	renderLine();
}

function lineFull() {
	return Array.from(ui.input.value).length >= Array.from(run.items[run.idx] || '').length;
}

ui.input.addEventListener('compositionstart', () => { run.composing = true; });
ui.input.addEventListener('compositionupdate', () => { renderLine(); });
ui.input.addEventListener('compositionend', () => {
	run.composing = false;
	// defer: changing the value inside compositionend can confuse some IMEs
	setTimeout(() => {
		if (run.pendingSubmit || lineFull()) submitLine();
		else renderLine();
	}, 0);
});

ui.input.addEventListener('input', (e) => {
	if (!run.start && ui.input.value) {
		run.start = performance.now();
		startTicker(liveStats);
	}
	// the space/Enter that committed the last syllable of the previous line lands here
	if (run.justSubmitted && !ui.input.value.trim()) {
		ui.input.value = '';
		run.justSubmitted = false;
		return;
	}
	run.justSubmitted = false;
	if (e.isComposing) run.composing = true;
	if (!run.composing && lineFull()) {
		submitLine();
		return;
	}
	renderLine();
});

ui.input.addEventListener('keydown', (e) => {
	if (e.key !== 'Enter') return;
	e.preventDefault();
	// Chrome sends Enter before compositionend; Safari after. Submit once the syllable is committed.
	if (run.composing) run.pendingSubmit = true;
	else submitLine();
});

ui.input.addEventListener('paste', (e) => e.preventDefault());
ui.input.addEventListener('drop', (e) => e.preventDefault());

// ---------- mode switching ----------

function setMode(next, focus = true) {
	mode = next;
	for (const t of ui.tabs) t.setAttribute('aria-pressed', String(t.dataset.htMode === mode));
	ui.drill.hidden = mode !== 'drill';
	ui.text.hidden = mode === 'drill';
	if (mode === 'drill') {
		newDrill();
		if (focus) ui.pad.focus();
	} else {
		newRun();
		if (focus) ui.input.focus();
	}
}

for (const t of ui.tabs) t.addEventListener('click', () => setMode(t.dataset.htMode));
ui.restart.addEventListener('click', () => setMode(mode));

buildKeyboard();
renderBest();
setMode('drill', false);
