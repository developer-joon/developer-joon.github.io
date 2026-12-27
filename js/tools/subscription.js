import { CYCLES, CATEGORIES, USAGE, summarize } from './subscription-core.js';
import { won, el, table } from './labor-ui.js';

const $ = (id) => document.getElementById(id);
const STORAGE_KEY = 'breadlab.subscriptions.v1';

function load() {
	try {
		const data = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]');
		return Array.isArray(data) ? data : [];
	} catch {
		return [];
	}
}

let items = load();

function save() {
	try {
		localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
	} catch {
		// 저장소를 쓸 수 없으면 이번 화면에서만 계산한다.
	}
}

function fillSelect(select, entries) {
	entries.forEach(([value, label]) => {
		const option = el('option', '', label);
		option.value = value;
		select.appendChild(option);
	});
}

function renderList() {
	const wrap = $('sub-list');
	wrap.replaceChildren();
	if (items.length === 0) {
		wrap.appendChild(el('p', 'tool-muted', '아직 추가한 구독이 없습니다. 위에서 서비스를 추가하세요.'));
		return;
	}
	const t = el('table', 'tool-table sub-table');
	const head = document.createElement('thead');
	const hr = document.createElement('tr');
	['서비스', '결제 금액', '인원', '분류', '사용', ''].forEach((h) => hr.appendChild(el('th', '', h)));
	head.appendChild(hr);
	t.appendChild(head);
	const body = document.createElement('tbody');
	items.forEach((item, index) => {
		const tr = document.createElement('tr');
		tr.appendChild(el('td', '', item.name));
		tr.appendChild(el('td', '', `${CYCLES[item.cycle]} ${won(item.price)}`));
		tr.appendChild(el('td', '', `${item.people}명`));
		tr.appendChild(el('td', '', item.category));
		tr.appendChild(el('td', '', USAGE[item.usage]));
		const td = document.createElement('td');
		const btn = el('button', 'tool-btn tool-btn--ghost sub-remove', '삭제');
		btn.type = 'button';
		btn.setAttribute('aria-label', `${item.name} 삭제`);
		btn.addEventListener('click', () => {
			items.splice(index, 1);
			save();
			render();
		});
		td.appendChild(btn);
		tr.appendChild(td);
		body.appendChild(tr);
	});
	t.appendChild(body);
	wrap.appendChild(t);
}

function renderResult() {
	const out = $('sub-result');
	out.replaceChildren();
	if (items.length === 0) {
		out.appendChild(el('p', 'tool-muted', '구독을 추가하면 월·연 합계가 여기에 나옵니다.'));
		return;
	}
	const s = summarize(items);
	out.appendChild(el('h3', '', `구독 ${s.count}개, 한 달에`));
	out.appendChild(el('p', 'labor-big', won(s.monthly)));
	out.appendChild(table([
		['1년이면', won(s.yearly)],
		['하루로 나누면', won(s.daily)]
	]));

	out.appendChild(el('h3', 'sub-gap', '비싼 순서 (1인 월 부담액)'));
	out.appendChild(table(s.sorted.map((r) => [r.name, won(r.monthly)])));

	out.appendChild(el('h3', 'sub-gap', '분류별 월 합계'));
	out.appendChild(table(s.byCategory.map(([cat, v]) => [cat, `${won(v)} (${Math.round(v / s.monthly * 100)}%)`])));

	out.appendChild(el('h3', 'sub-gap', '거의 안 쓰는 구독'));
	if (s.rarely.length === 0) {
		out.appendChild(el('p', 'tool-muted', '"거의 안 씀"으로 표시한 구독이 없습니다.'));
	} else {
		out.appendChild(el('p', 'labor-warn', `${s.rarely.map((r) => r.name).join(', ')}을(를) 해지하면 1년에 ${won(s.rarelyYearly)}을 아낄 수 있습니다.`));
	}
}

function render() {
	renderList();
	renderResult();
}

function init() {
	fillSelect($('sub-cycle'), Object.entries(CYCLES).map(([v, l]) => [v, `${l} 결제`]));
	fillSelect($('sub-category'), CATEGORIES.map((c) => [c, c]));
	fillSelect($('sub-usage'), Object.entries(USAGE));

	$('sub-form').addEventListener('submit', (e) => {
		e.preventDefault();
		const name = $('sub-name').value.trim();
		const price = parseFloat(String($('sub-price').value).replace(/,/g, ''));
		const people = parseInt($('sub-people').value, 10);
		const error = $('sub-error');
		error.textContent = '';
		if (!name) { error.textContent = '서비스 이름을 입력하세요.'; return; }
		if (!Number.isFinite(price) || price <= 0) { error.textContent = '결제 금액을 0보다 크게 입력하세요.'; return; }
		items.push({
			name: name.slice(0, 40),
			price,
			cycle: $('sub-cycle').value,
			people: Number.isFinite(people) && people >= 1 ? people : 1,
			category: $('sub-category').value,
			usage: $('sub-usage').value
		});
		save();
		$('sub-name').value = '';
		$('sub-price').value = '';
		$('sub-people').value = '1';
		$('sub-name').focus();
		render();
	});

	$('sub-clear').addEventListener('click', () => {
		if (items.length === 0 || !confirm('추가한 구독을 모두 지울까요?')) return;
		items = [];
		save();
		render();
	});

	render();
}

init();
