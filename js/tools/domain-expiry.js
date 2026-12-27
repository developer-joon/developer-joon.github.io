import { BOOTSTRAP_URL, MAX_DOMAINS, parseDomainList, findRdapBase, candidateNames, parseRdap, daysLeft, urgency, buildIcs } from './domain-expiry-core.js';
import { $, el, store } from './dev-common.js';

const saved = store('domain-expiry');
let bootstrapPromise = null;
let lastResults = [];

function loadBootstrap() {
	if (!bootstrapPromise) {
		bootstrapPromise = fetch(BOOTSTRAP_URL).then((res) => {
			if (!res.ok) throw new Error('bootstrap');
			return res.json();
		}).catch((err) => {
			bootstrapPromise = null;
			throw err;
		});
	}
	return bootstrapPromise;
}

async function fetchRdap(base, name) {
	const res = await fetch(`${base}domain/${encodeURIComponent(name)}`, { headers: { Accept: 'application/rdap+json, application/json' } });
	if (res.status === 404) return null;
	if (!res.ok) throw new Error(`HTTP ${res.status}`);
	return res.json();
}

async function lookup(bootstrap, host) {
	const base = findRdapBase(bootstrap, host);
	if (!base) return { domain: host, error: '이 최상위 도메인은 RDAP 조회를 지원하지 않습니다.' };
	for (const name of candidateNames(host)) {
		try {
			const data = await fetchRdap(base, name);
			if (data) return { domain: name, ...parseRdap(data) };
		} catch {
			return { domain: host, error: '레지스트리 서버가 응답하지 않았습니다. 잠시 후 다시 시도하세요.' };
		}
	}
	return { domain: host, error: '등록 정보를 찾지 못했습니다. 등록되지 않은 도메인일 수 있습니다.' };
}

const dateFmt = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit' });
const fmt = (d) => (d ? dateFmt.format(d) : '-');

function daysLabel(days) {
	if (days === null) return '만료일 정보 없음';
	if (days < 0) return `${-days}일 지남`;
	if (days === 0) return '오늘 만료';
	return `${days.toLocaleString('ko-KR')}일 남음`;
}

function renderResults(results) {
	const out = $('#de-result');
	out.replaceChildren();
	const sorted = [...results].sort((a, b) => {
		const da = a.error ? Infinity : (daysLeft(a.expiration) ?? Infinity);
		const db = b.error ? Infinity : (daysLeft(b.expiration) ?? Infinity);
		return da - db;
	});
	sorted.forEach((r) => {
		const card = el('section', { class: 'de-card' });
		const title = el('h3', { text: r.unicodeName && r.unicodeName !== r.domain ? `${r.unicodeName} (${r.domain})` : r.domain });
		card.append(title);
		if (r.error) {
			card.append(el('p', { class: 'tool-error', text: r.error }));
			out.append(card);
			return;
		}
		const days = daysLeft(r.expiration);
		card.append(el('p', { class: `de-days de-days--${urgency(days)}`, text: daysLabel(days) }));
		const rows = [
			['만료일', fmt(r.expiration)],
			['등록일', fmt(r.registration)],
			['최근 변경', fmt(r.lastChanged)],
			['등록기관', r.registrar || '-'],
			['상태', r.status.length ? r.status.join(', ') : '-'],
			['네임서버', r.nameservers.length ? r.nameservers.join(', ') : '-']
		];
		const table = el('table', { class: 'tool-table' });
		const body = el('tbody');
		rows.forEach(([k, v]) => body.append(el('tr', {}, [el('th', { text: k }), el('td', { text: v })])));
		table.append(body);
		card.append(table);
		out.append(card);
	});
	const withDate = results.filter((r) => !r.error && r.expiration);
	$('#de-ics').hidden = withDate.length === 0;
}

async function run(e) {
	if (e) e.preventDefault();
	const status = $('#de-status');
	const { domains, invalid } = parseDomainList($('#de-input').value);
	status.textContent = '';
	if (invalid.length) status.textContent = `도메인 형식이 아닌 값은 건너뜁니다: ${invalid.slice(0, 5).join(', ')}`;
	if (domains.length === 0) {
		if (!invalid.length) status.textContent = '조회할 도메인을 입력하세요.';
		return;
	}
	if (domains.length > MAX_DOMAINS) {
		status.textContent = `한 번에 ${MAX_DOMAINS}개까지 조회합니다. 앞의 ${MAX_DOMAINS}개만 조회합니다.`;
		domains.length = MAX_DOMAINS;
	}
	saved.set('list', domains.join('\n'));
	const button = $('#de-submit');
	button.disabled = true;
	button.textContent = '조회 중…';
	try {
		const bootstrap = await loadBootstrap();
		lastResults = [];
		for (const host of domains) {
			lastResults.push(await lookup(bootstrap, host));
			renderResults(lastResults);
		}
	} catch {
		status.textContent = 'IANA RDAP 목록을 불러오지 못했습니다. 네트워크를 확인하고 다시 시도하세요.';
	} finally {
		button.disabled = false;
		button.textContent = '조회';
	}
}

function downloadIcs() {
	const days = Number($('#de-remind').value) || 30;
	const entries = lastResults.filter((r) => !r.error && r.expiration).map((r) => ({ domain: r.domain, expiration: r.expiration }));
	if (!entries.length) return;
	const blob = new Blob([buildIcs(entries, days)], { type: 'text/calendar;charset=utf-8' });
	const a = el('a', { href: URL.createObjectURL(blob), download: 'domain-renewal.ics' });
	document.body.append(a);
	a.click();
	setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}

$('#de-input').value = saved.get('list', '');
$('#de-form').addEventListener('submit', run);
$('#de-ics-btn').addEventListener('click', downloadIcs);
