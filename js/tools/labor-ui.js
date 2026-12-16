// 알바·직장인 계산기 공용 DOM 도우미. 사용자 입력은 textContent로만 넣는다.

export const won = (n) => Math.floor(n).toLocaleString('ko-KR') + '원';
export const num = (n, digits = 2) => Number(n.toFixed(digits)).toLocaleString('ko-KR');

export function readNumber(el) {
	const v = parseFloat(String(el.value).replace(/,/g, ''));
	return Number.isFinite(v) ? v : 0;
}

export function el(tag, className, text) {
	const node = document.createElement(tag);
	if (className) node.className = className;
	if (text !== undefined) node.textContent = text;
	return node;
}

// rows: [[라벨, 값], ...]
export function table(rows) {
	const t = el('table', 'tool-table');
	const body = document.createElement('tbody');
	rows.forEach(([label, value]) => {
		const tr = document.createElement('tr');
		tr.appendChild(el('td', '', label));
		tr.appendChild(el('td', '', value));
		body.appendChild(tr);
	});
	t.appendChild(body);
	return t;
}

export function list(items, className) {
	const ul = el('ul', className);
	items.forEach((text) => ul.appendChild(el('li', '', text)));
	return ul;
}

export function bindAll(form, handler) {
	form.addEventListener('input', handler);
	form.addEventListener('change', handler);
	form.addEventListener('submit', (e) => { e.preventDefault(); handler(); });
	handler();
}

export function defaultYear() {
	return new Date().getFullYear() >= 2027 ? 2027 : 2026;
}
