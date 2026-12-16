import { $, el } from './devplus-common.js';
import { CATEGORIES, STATUS_CODES } from './http-status-data.js';

const search = $('#hs-search');
const tabs = $('#hs-tabs');
const list = $('#hs-list');
const count = $('#hs-count');
let category = 'all';

function addTab(id, label) {
	const button = el('button', { type: 'button', class: 'hs-tab', 'aria-pressed': id === category ? 'true' : 'false', text: label });
	button.addEventListener('click', () => {
		category = id;
		for (const b of tabs.children) b.setAttribute('aria-pressed', b === button ? 'true' : 'false');
		render();
	});
	tabs.append(button);
}

addTab('all', '전체');
for (const c of CATEGORIES) addTab(c.id, c.label);

function bullets(title, items) {
	return el('div', { class: 'hs-block' }, [
		el('strong', { text: title }),
		el('ul', {}, items.map((item) => el('li', { text: item }))),
	]);
}

function card(entry, open) {
	const details = el('details', { class: `hs-card hs-${String(entry.code)[0]}xx`, id: `code-${entry.code}` });
	if (open) details.open = true;
	details.append(
		el('summary', {}, [el('span', { class: 'hs-code', text: String(entry.code) }), el('span', { class: 'hs-name', text: entry.name })]),
		el('p', { text: entry.summary }),
		bullets('흔한 원인', entry.causes),
		bullets('확인·해결 방법', entry.fixes),
		el('p', { class: 'tool-muted', text: `근거: ${entry.ref}` }),
	);
	return details;
}

function render() {
	const q = search.value.trim().toLowerCase();
	const matches = STATUS_CODES.filter((entry) => {
		if (category !== 'all' && String(entry.code)[0] !== category) return false;
		if (!q) return true;
		if (/^\d{1,3}$/.test(q)) return String(entry.code).startsWith(q);
		const hay = [entry.code, entry.name, entry.summary, ...entry.causes, ...entry.fixes].join(' ').toLowerCase();
		return q.split(/\s+/).every((word) => hay.includes(word));
	});
	list.replaceChildren(...matches.map((entry) => card(entry, matches.length <= 3)));
	count.textContent = matches.length
		? `${matches.length}개 코드`
		: '찾는 코드가 없습니다. 숫자(예: 404)나 키워드(예: 타임아웃, 쿠키)로 검색해 보세요.';
}

search.addEventListener('input', render);

// /tools/http-status/#404 opens that code directly.
const fromHash = /^#(?:code-)?(\d{3})$/.exec(location.hash);
if (fromHash) search.value = fromHash[1];
render();
