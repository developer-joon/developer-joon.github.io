// 글자수 세기: counting is pure; the DOM part only runs in the browser.
const KEY = 'breadlab.tools.char-count.';

const segmenter = typeof Intl !== 'undefined' && Intl.Segmenter ? new Intl.Segmenter('ko', { granularity: 'grapheme' }) : null;

export function graphemes(text) {
	if (segmenter) return Array.from(segmenter.segment(text), (s) => s.segment);
	return Array.from(text);
}

// EUC-KR-style count: ASCII 1 byte, everything else 2 bytes (한글 2바이트 방식).
export function legacyBytes(text) {
	let n = 0;
	for (const ch of text) n += ch.codePointAt(0) < 0x80 ? 1 : 2;
	return n;
}

// 200자 원고지 근사: 한 줄 20칸, 문단(줄바꿈)마다 새 줄에서 시작, 10줄 = 1매.
export function manuscriptPages(text) {
	if (!text.trim()) return 0;
	let rows = 0;
	for (const para of text.replace(/\r\n?/g, '\n').split('\n')) {
		const len = graphemes(para).length;
		rows += Math.max(1, Math.ceil(len / 20));
	}
	return rows / 10;
}

export function countText(raw) {
	const text = raw.replace(/\r\n?/g, '\n');
	const chars = graphemes(text);
	const noSpace = chars.filter((c) => !/^\s+$/.test(c));
	const trimmed = text.trim();
	return {
		withSpaces: chars.length,
		withoutSpaces: noSpace.length,
		lines: text === '' ? 0 : text.split('\n').length,
		words: trimmed === '' ? 0 : trimmed.split(/\s+/).length,
		utf8: new TextEncoder().encode(text).length,
		legacy: legacyBytes(text),
		pages: manuscriptPages(text),
	};
}

function store(name, value) {
	try {
		if (value === null) localStorage.removeItem(KEY + name);
		else localStorage.setItem(KEY + name, value);
	} catch (e) { /* private mode */ }
}
function load(name) {
	try { return localStorage.getItem(KEY + name); } catch (e) { return null; }
}

function init() {
	const root = document.getElementById('cc-app');
	if (!root) return;
	const $ = (id) => document.getElementById(id);
	const text = $('cc-text');
	const target = $('cc-target');
	const basis = $('cc-basis');
	const fmt = (n) => n.toLocaleString('ko-KR');

	const saved = load('draft');
	if (saved) text.value = saved;
	const savedTarget = load('target');
	if (savedTarget) target.value = savedTarget;
	const savedBasis = load('basis');
	if (savedBasis) basis.value = savedBasis;

	let saveTimer = 0;
	function render() {
		const c = countText(text.value);
		$('cc-with').textContent = fmt(c.withSpaces);
		$('cc-without').textContent = fmt(c.withoutSpaces);
		$('cc-lines').textContent = fmt(c.lines);
		$('cc-words').textContent = fmt(c.words);
		$('cc-utf8').textContent = fmt(c.utf8);
		$('cc-legacy').textContent = fmt(c.legacy);
		$('cc-pages').textContent = c.pages.toLocaleString('ko-KR', { maximumFractionDigits: 1 });

		const goal = Math.max(0, parseInt(target.value, 10) || 0);
		const current = basis.value === 'without' ? c.withoutSpaces : c.withSpaces;
		const bar = $('cc-bar');
		const pct = goal ? Math.min(100, (current / goal) * 100) : 0;
		bar.firstElementChild.style.width = pct + '%';
		bar.classList.toggle('is-over', goal > 0 && current > goal);
		bar.setAttribute('aria-valuenow', String(Math.round(pct)));
		const label = basis.value === 'without' ? '공백 제외' : '공백 포함';
		$('cc-goal').textContent = goal
			? `${label} ${fmt(current)} / ${fmt(goal)}자 (${Math.round((current / goal) * 100)}%)` +
				(current > goal ? ` · ${fmt(current - goal)}자 초과` : ` · ${fmt(goal - current)}자 남음`)
			: '목표 글자수를 입력하면 진행률을 보여 줍니다.';
	}

	function scheduleSave() {
		clearTimeout(saveTimer);
		saveTimer = setTimeout(() => {
			store('draft', text.value ? text.value : null);
			$('cc-saved').textContent = text.value ? '이 브라우저에 자동 저장됨' : '';
		}, 400);
	}

	text.addEventListener('input', () => { render(); scheduleSave(); });
	target.addEventListener('input', () => { store('target', target.value); render(); });
	basis.addEventListener('change', () => { store('basis', basis.value); render(); });
	root.querySelectorAll('[data-goal]').forEach((btn) => {
		btn.addEventListener('click', () => {
			target.value = btn.dataset.goal;
			store('target', target.value);
			render();
		});
	});
	$('cc-clear').addEventListener('click', () => {
		if (text.value && !window.confirm('입력한 글과 자동 저장본을 모두 지울까요?')) return;
		text.value = '';
		store('draft', null);
		$('cc-saved').textContent = '';
		render();
		text.focus();
	});
	if (saved) $('cc-saved').textContent = '저장해 둔 글을 불러왔습니다.';
	render();
}

if (typeof document !== 'undefined') init();
