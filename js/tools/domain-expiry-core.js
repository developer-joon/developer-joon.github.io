// 도메인 만료일 조회(RDAP) 순수 함수. DOM에 의존하지 않는다.

export const BOOTSTRAP_URL = 'https://data.iana.org/rdap/dns.json';
export const MAX_DOMAINS = 20;

// 입력 한 줄을 호스트 이름(퓨니코드, 소문자)으로 바꾼다. 잘못된 값이면 null.
export function normalizeDomain(input) {
	let value = String(input || '').trim();
	if (!value) return null;
	if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) value = 'http://' + value;
	let host;
	try {
		host = new URL(value).hostname;
	} catch {
		return null;
	}
	host = host.replace(/\.$/, '').toLowerCase();
	if (host.startsWith('www.')) host = host.slice(4);
	if (!host.includes('.') || /^[\d.]+$/.test(host) || host.includes(':')) return null;
	return host;
}

export function parseDomainList(text) {
	const seen = new Set();
	const domains = [];
	const invalid = [];
	String(text || '').split(/[\s,]+/).forEach((line) => {
		if (!line) return;
		const host = normalizeDomain(line);
		if (!host) invalid.push(line);
		else if (!seen.has(host)) { seen.add(host); domains.push(host); }
	});
	return { domains, invalid };
}

// IANA bootstrap 파일에서 가장 긴 접미사가 맞는 RDAP 서버를 찾는다.
export function findRdapBase(bootstrap, host) {
	let best = null;
	let bestLen = -1;
	for (const [suffixes, urls] of bootstrap.services || []) {
		for (const suffix of suffixes) {
			const s = suffix.toLowerCase();
			if ((host === s || host.endsWith('.' + s)) && s.length > bestLen) {
				const url = urls.find((u) => u.startsWith('https://')) || urls[0];
				if (url) { best = url.endsWith('/') ? url : url + '/'; bestLen = s.length; }
			}
		}
	}
	return best;
}

// 서브도메인을 넣었을 때를 위해 한 단계씩 줄여 볼 후보. 최소 두 단계까지만.
export function candidateNames(host) {
	const labels = host.split('.');
	const out = [];
	for (let i = 0; i <= labels.length - 2; i++) out.push(labels.slice(i).join('.'));
	return out;
}

function eventDate(data, action) {
	const ev = (data.events || []).find((e) => e.eventAction === action);
	return ev && ev.eventDate ? new Date(ev.eventDate) : null;
}

function registrarName(data) {
	const entity = (data.entities || []).find((e) => (e.roles || []).includes('registrar'));
	if (!entity) return null;
	const fn = ((entity.vcardArray && entity.vcardArray[1]) || []).find((x) => x[0] === 'fn');
	return (fn && fn[3]) || entity.handle || null;
}

export function parseRdap(data) {
	return {
		name: (data.ldhName || '').toLowerCase() || null,
		unicodeName: data.unicodeName || null,
		expiration: eventDate(data, 'expiration'),
		registration: eventDate(data, 'registration'),
		lastChanged: eventDate(data, 'last changed'),
		registrar: registrarName(data),
		status: Array.isArray(data.status) ? data.status : [],
		nameservers: (data.nameservers || []).map((n) => (n.ldhName || '').toLowerCase()).filter(Boolean)
	};
}

export function daysLeft(expiration, now = new Date()) {
	if (!expiration) return null;
	return Math.floor((expiration.getTime() - now.getTime()) / 86400000);
}

export function urgency(days) {
	if (days === null) return 'unknown';
	if (days < 0) return 'expired';
	if (days <= 30) return 'danger';
	if (days <= 90) return 'warn';
	return 'ok';
}

function icsDate(date) {
	return date.toISOString().slice(0, 10).replace(/-/g, '');
}

// 만료 N일 전 하루 종일 일정을 담은 iCalendar 텍스트.
export function buildIcs(entries, daysBefore = 30, now = new Date()) {
	const stamp = now.toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
	const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//breadlab.ai//domain-expiry//KO', 'CALSCALE:GREGORIAN'];
	entries.forEach(({ domain, expiration }) => {
		if (!expiration) return;
		const remind = new Date(expiration.getTime() - daysBefore * 86400000);
		const start = remind > now ? remind : now;
		const end = new Date(start.getTime() + 86400000);
		lines.push(
			'BEGIN:VEVENT',
			`UID:${domain}-${icsDate(expiration)}@breadlab.ai`,
			`DTSTAMP:${stamp}`,
			`DTSTART;VALUE=DATE:${icsDate(start)}`,
			`DTEND;VALUE=DATE:${icsDate(end)}`,
			`SUMMARY:도메인 갱신: ${domain} (만료 ${expiration.toISOString().slice(0, 10)})`,
			`DESCRIPTION:${domain} 만료일은 ${expiration.toISOString().slice(0, 10)}(UTC)입니다. 등록기관에서 갱신하세요.`,
			'END:VEVENT'
		);
	});
	lines.push('END:VCALENDAR');
	return lines.join('\r\n') + '\r\n';
}
