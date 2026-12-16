import { $, el, store } from './dev-common.js';

const TYPES = { A: 1, NS: 2, CNAME: 5, SOA: 6, PTR: 12, MX: 15, TXT: 16, AAAA: 28, SRV: 33, DS: 43, DNSKEY: 48, HTTPS: 65, CAA: 257 };
const TYPE_NAMES = Object.fromEntries(Object.entries(TYPES).map(([k, v]) => [v, k]));
const STATUS = ['NOERROR', 'FORMERR', 'SERVFAIL', 'NXDOMAIN', 'NOTIMP', 'REFUSED'];
const ALL_TYPES = ['A', 'AAAA', 'CNAME', 'MX', 'TXT', 'NS', 'SOA', 'CAA'];

const RESOLVERS = {
	cloudflare: {
		label: 'Cloudflare (1.1.1.1)',
		url: (name, type) => `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(name)}&type=${type}`,
		headers: { accept: 'application/dns-json' },
	},
	google: {
		label: 'Google (8.8.8.8)',
		url: (name, type) => `https://dns.google/resolve?name=${encodeURIComponent(name)}&type=${type}`,
		headers: {},
	},
};

const saved = store('dns');
const nameInput = $('#dns-name');
const typeSelect = $('#dns-type');
const resolverSelect = $('#dns-resolver');
const result = $('#dns-result');

nameInput.value = saved.get('name', '');
resolverSelect.value = saved.get('resolver', 'cloudflare');

export function normalizeName(raw) {
	const value = raw.trim();
	if (!value) throw new Error('도메인을 입력하세요.');
	let host;
	try {
		host = new URL(/^[a-z]+:\/\//i.test(value) ? value : `http://${value}`).hostname;
	} catch {
		throw new Error('도메인 형식이 올바르지 않습니다.');
	}
	host = host.replace(/\.$/, '');
	if (!/^[a-z0-9_-]+(\.[a-z0-9_-]+)*$/i.test(host) || host.length > 253) {
		throw new Error('도메인 형식이 올바르지 않습니다.');
	}
	return host;
}

async function query(resolverKey, name, type) {
	const resolver = RESOLVERS[resolverKey];
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), 8000);
	try {
		const res = await fetch(resolver.url(name, type), { headers: resolver.headers, signal: controller.signal });
		if (!res.ok) throw new Error(`HTTP ${res.status}`);
		return await res.json();
	} catch (err) {
		return { error: err.name === 'AbortError' ? '시간 초과(8초)' : err.message };
	} finally {
		clearTimeout(timer);
	}
}

function recordsTable(records) {
	const tbody = el('tbody');
	for (const r of records) {
		tbody.append(el('tr', {}, [
			el('td', { text: r.name }),
			el('td', { text: TYPE_NAMES[r.type] || String(r.type) }),
			el('td', { text: String(r.TTL) }),
			el('td', { class: 'dns-data', text: r.data }),
		]));
	}
	return el('table', { class: 'tool-table' }, [
		el('thead', {}, [el('tr', {}, ['이름', '타입', 'TTL', '값'].map((h) => el('th', { text: h })))]),
		tbody,
	]);
}

function answerBlock(resolverKey, data) {
	const box = el('div', { class: 'dns-answer' }, [el('h4', { text: RESOLVERS[resolverKey].label })]);
	if (data.error) {
		box.append(el('p', { class: 'tool-error', text: `조회 실패: ${data.error}` }));
		return box;
	}
	const status = STATUS[data.Status] || `RCODE ${data.Status}`;
	const flags = data.AD ? ' · DNSSEC 검증됨(AD)' : '';
	box.append(el('p', { class: `dns-status dns-status--${data.Status === 0 ? 'ok' : 'bad'}`, text: status + flags }));
	if (data.Answer && data.Answer.length) {
		box.append(recordsTable(data.Answer));
	} else {
		box.append(el('p', { class: 'tool-muted', text: '응답 레코드가 없습니다.' }));
		if (data.Authority && data.Authority.length) {
			box.append(el('p', { class: 'tool-muted', text: 'Authority 섹션:' }), recordsTable(data.Authority));
		}
	}
	return box;
}

function answerKey(data) {
	if (data.error) return null;
	const values = (data.Answer || []).map((r) => `${r.type} ${r.data.toLowerCase().replace(/\.$/, '')}`).sort();
	return `${data.Status}|${values.join(',')}`;
}

async function lookup(types) {
	let name;
	try {
		name = normalizeName(nameInput.value);
	} catch (err) {
		result.replaceChildren(el('p', { class: 'tool-error', text: err.message }));
		return;
	}
	nameInput.value = name;
	saved.set('name', name);
	saved.set('resolver', resolverSelect.value);
	const resolvers = resolverSelect.value === 'both' ? ['cloudflare', 'google'] : [resolverSelect.value];

	result.replaceChildren(el('p', { class: 'tool-muted', text: `${name} 조회 중…` }));
	const sections = await Promise.all(types.map(async (type) => {
		const answers = await Promise.all(resolvers.map((r) => query(r, name, type)));
		const section = el('section', { class: 'dns-section' });
		const heading = el('h3', { text: `${type} 레코드` });
		if (resolvers.length === 2 && !answers.some((a) => a.error)) {
			const same = answerKey(answers[0]) === answerKey(answers[1]);
			heading.append(el('span', { class: `dns-compare dns-compare--${same ? 'same' : 'diff'}`, text: same ? '두 리졸버 결과 일치' : '결과 다름' }));
		}
		section.append(heading, el('div', { class: `dns-grid dns-grid--${resolvers.length}` }, answers.map((a, i) => answerBlock(resolvers[i], a))));
		return section;
	}));
	result.replaceChildren(...sections);
}

$('#dns-form').addEventListener('submit', (event) => {
	event.preventDefault();
	lookup([typeSelect.value]);
});
$('#dns-all').addEventListener('click', () => lookup(ALL_TYPES));
