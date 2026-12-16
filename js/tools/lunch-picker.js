import { MENU, KINDS, BASES, PRICES, SPICY, today, recentNames, filterMenu, pickN, describe, voteText } from './lunch-core.js';
import { store, reducedMotion, copyText, el } from './fun-common.js';

const db = store('lunch-picker');
const RECENT_DAYS = 5;
const PAGE_URL = location.origin + location.pathname;

const $ = (id) => document.getElementById(id);
const ui = {
	kinds: $('lp-kinds'),
	bases: $('lp-bases'),
	price: $('lp-price'),
	spicy: $('lp-spicy'),
	solo: $('lp-solo'),
	noRecent: $('lp-norecent'),
	count: $('lp-count'),
	reel: $('lp-reel'),
	reelName: $('lp-reel-name'),
	reelInfo: $('lp-reel-info'),
	pick: $('lp-pick'),
	decide: $('lp-decide'),
	vote: $('lp-vote'),
	voteBox: $('lp-vote-box'),
	voteList: $('lp-vote-list'),
	voteText: $('lp-vote-text'),
	copy: $('lp-copy'),
	status: $('lp-status'),
	recent: $('lp-recent'),
	clearRecent: $('lp-clear-recent'),
	form: $('lp-form'),
	cName: $('lp-c-name'),
	cKind: $('lp-c-kind'),
	cBase: $('lp-c-base'),
	cPrice: $('lp-c-price'),
	cSpicy: $('lp-c-spicy'),
	cSolo: $('lp-c-solo'),
	custom: $('lp-custom'),
};

const asList = (v) => (Array.isArray(v) ? v : []);
let custom = asList(db.get('custom', []));
let recent = asList(db.get('recent', []));
let current = null;
let spinning = false;

function checkboxes(container, values, name) {
	for (const v of values) {
		const label = el('label', 'lp-check');
		const box = el('input');
		box.type = 'checkbox';
		box.name = name;
		box.value = v;
		box.checked = true;
		label.append(box, document.createTextNode(' ' + v));
		container.append(label);
	}
}

function options(select, entries) {
	for (const [value, text] of entries) {
		const o = el('option', '', text);
		o.value = value;
		select.append(o);
	}
}

function checked(container) {
	return Array.from(container.querySelectorAll('input:checked')).map((b) => b.value);
}

function allMenu() {
	return MENU.concat(custom);
}

function candidates() {
	const f = {
		kinds: checked(ui.kinds),
		bases: checked(ui.bases),
		maxPrice: Number(ui.price.value),
		spicy: ui.spicy.value,
		soloOnly: ui.solo.checked,
	};
	const all = filterMenu(allMenu(), f);
	if (!ui.noRecent.checked) return { list: all, fallback: false };
	const fresh = filterMenu(allMenu(), f, recentNames(recent, today(), RECENT_DAYS));
	// if every match was eaten recently, fall back to all matches rather than nothing
	return fresh.length ? { list: fresh, fallback: false } : { list: all, fallback: all.length > 0 };
}

function updateCount() {
	const { list, fallback } = candidates();
	ui.count.textContent = '조건에 맞는 메뉴 ' + list.length + '개' + (fallback ? ' (최근에 먹은 메뉴밖에 없어 제외하지 않음)' : '');
	ui.pick.disabled = list.length === 0 || spinning;
}

function setStatus(text) {
	ui.status.textContent = text;
}

function showResult(m) {
	ui.reelName.textContent = m.name;
	ui.reelInfo.textContent = describe(m) + (m.solo ? ' · 혼밥 가능' : '');
}

function spin(list, chosen, done) {
	if (reducedMotion() || list.length < 2) {
		showResult(chosen);
		done();
		return;
	}
	ui.reel.classList.add('lp-reel--spin');
	ui.reelInfo.textContent = '';
	let delay = 40;
	let elapsed = 0;
	const step = () => {
		if (elapsed > 1500) {
			ui.reel.classList.remove('lp-reel--spin');
			showResult(chosen);
			done();
			return;
		}
		ui.reelName.textContent = list[Math.floor(Math.random() * list.length)].name;
		elapsed += delay;
		delay = Math.min(delay * 1.15, 260);
		setTimeout(step, delay);
	};
	step();
}

ui.pick.addEventListener('click', () => {
	const { list } = candidates();
	if (!list.length || spinning) return;
	// avoid showing the same menu twice in a row when there is a choice
	const pool = list.length > 1 && current ? list.filter((m) => m.name !== current.name) : list;
	const chosen = pickN(pool, 1)[0];
	spinning = true;
	ui.pick.disabled = true;
	ui.decide.disabled = true;
	setStatus('');
	spin(list, chosen, () => {
		spinning = false;
		current = chosen;
		ui.pick.textContent = '다시 뽑기';
		ui.decide.disabled = false;
		updateCount();
	});
});

ui.decide.addEventListener('click', () => {
	if (!current) return;
	recent.push({ name: current.name, date: today() });
	recent = recent.slice(-30);
	db.set('recent', recent);
	setStatus(current.name + '(으)로 결정! 최근 ' + RECENT_DAYS + '일 동안은 뽑기에서 빠집니다.');
	ui.decide.disabled = true;
	renderRecent();
	updateCount();
});

ui.vote.addEventListener('click', () => {
	const { list } = candidates();
	const cands = pickN(list, 3);
	ui.voteList.textContent = '';
	for (const m of cands) {
		const li = el('li');
		li.append(el('strong', '', m.name), el('span', 'tool-muted', ' ' + describe(m)));
		ui.voteList.append(li);
	}
	ui.voteText.value = voteText(cands, PAGE_URL);
	ui.voteBox.hidden = cands.length === 0;
	setStatus(cands.length < 3 ? '조건에 맞는 메뉴가 ' + cands.length + '개뿐이라 후보가 적습니다.' : '');
});

ui.copy.addEventListener('click', async () => {
	const ok = await copyText(ui.voteText.value);
	setStatus(ok ? '투표 문구를 복사했습니다. 메신저에 붙여 넣으세요.' : '복사하지 못했습니다. 아래 글을 직접 선택해 복사해 주세요.');
});

function renderRecent() {
	ui.recent.textContent = '';
	const now = today();
	const rows = recent.filter((r) => recentNames([r], now, RECENT_DAYS).size).reverse();
	if (!rows.length) {
		ui.recent.append(el('li', 'tool-muted', '최근 ' + RECENT_DAYS + '일 동안 결정한 메뉴가 없습니다.'));
		return;
	}
	for (const r of rows) ui.recent.append(el('li', '', r.date + ' ' + r.name));
}

ui.clearRecent.addEventListener('click', () => {
	recent = [];
	db.set('recent', recent);
	renderRecent();
	updateCount();
});

function renderCustom() {
	ui.custom.textContent = '';
	if (!custom.length) {
		ui.custom.append(el('li', 'tool-muted', '추가한 메뉴가 없습니다.'));
		return;
	}
	custom.forEach((m, i) => {
		const li = el('li');
		const del = el('button', 'tool-btn tool-btn--ghost lp-del', '삭제');
		del.type = 'button';
		del.addEventListener('click', () => {
			custom.splice(i, 1);
			db.set('custom', custom);
			renderCustom();
			updateCount();
		});
		li.append(el('strong', '', m.name), el('span', 'tool-muted', ' ' + describe(m) + (m.solo ? ' · 혼밥 가능' : '') + ' '), del);
		ui.custom.append(li);
	});
}

ui.form.addEventListener('submit', (e) => {
	e.preventDefault();
	const name = ui.cName.value.trim().slice(0, 30);
	if (!name) return;
	if (allMenu().some((m) => m.name === name)) {
		setStatus('"' + name + '"은(는) 이미 목록에 있습니다.');
		return;
	}
	custom.push({
		name,
		kind: ui.cKind.value,
		base: ui.cBase.value,
		price: Number(ui.cPrice.value),
		spicy: Number(ui.cSpicy.value),
		solo: ui.cSolo.checked,
		custom: true,
	});
	db.set('custom', custom);
	ui.cName.value = '';
	setStatus('"' + name + '"을(를) 추가했습니다.');
	renderCustom();
	updateCount();
});

checkboxes(ui.kinds, KINDS, 'kind');
checkboxes(ui.bases, BASES, 'base');
options(ui.cKind, KINDS.map((k) => [k, k]));
options(ui.cBase, BASES.map((b) => [b, b]));
options(ui.cPrice, Object.entries(PRICES));
options(ui.cSpicy, Object.entries(SPICY));

for (const node of [ui.kinds, ui.bases, ui.price, ui.spicy, ui.solo, ui.noRecent]) node.addEventListener('change', updateCount);

renderRecent();
renderCustom();
updateCount();
