// Menu data and pure filter logic for the lunch picker (no DOM).

export const KINDS = ['한식', '중식', '일식', '양식', '분식', '아시안', '패스트푸드'];
export const BASES = ['국물', '면', '밥', '기타'];
export const PRICES = { 1: '1만 원 미만', 2: '1만~1만5천 원', 3: '1만5천 원 이상' };
export const SPICY = { 0: '안 매움', 1: '약간 매움', 2: '매움' };

const K = { 한: '한식', 중: '중식', 일: '일식', 양: '양식', 분: '분식', 아: '아시안', 패: '패스트푸드' };
const B = { 국: '국물', 면: '면', 밥: '밥', 기: '기타' };

// name|종류|형태|가격대(1~3)|매운맛(0~2)|혼밥(1/0)
const RAW = `
김치찌개|한|국|1|1|1
된장찌개|한|국|1|0|1
순두부찌개|한|국|1|1|1
부대찌개|한|국|2|1|0
감자탕|한|국|2|1|0
뼈해장국|한|국|1|1|1
순대국밥|한|국|1|0|1
돼지국밥|한|국|1|0|1
콩나물국밥|한|국|1|0|1
설렁탕|한|국|2|0|1
갈비탕|한|국|2|0|1
육개장|한|국|1|2|1
삼계탕|한|국|3|0|1
닭볶음탕|한|국|3|1|0
비빔밥|한|밥|1|1|1
돌솥비빔밥|한|밥|2|1|1
제육볶음|한|밥|1|1|1
불고기 백반|한|밥|2|0|1
생선구이 정식|한|밥|2|0|1
쌈밥 정식|한|밥|2|0|0
김치볶음밥|한|밥|1|1|1
낙지볶음|한|밥|2|2|1
물냉면|한|면|2|0|1
비빔냉면|한|면|2|1|1
칼국수|한|면|1|0|1
닭갈비|한|기|2|1|0
보쌈|한|기|3|0|0
삼겹살|한|기|3|0|0
짜장면|중|면|1|0|1
짬뽕|중|면|1|2|1
울면|중|면|1|0|1
볶음밥|중|밥|1|0|1
마파두부밥|중|밥|1|1|1
잡채밥|중|밥|1|0|1
마라탕|중|국|2|2|1
탕수육|중|기|2|0|0
마라샹궈|중|기|3|2|0
양장피|중|기|3|1|0
돈카츠|일|밥|2|0|1
초밥|일|밥|3|0|1
규동|일|밥|1|0|1
가츠동|일|밥|1|0|1
연어덮밥|일|밥|2|0|1
텐동|일|밥|2|0|1
카레라이스|일|밥|1|0|1
라멘|일|면|2|0|1
우동|일|면|1|0|1
소바|일|면|2|0|1
오코노미야키|일|기|2|0|0
파스타|양|면|2|0|1
리조또|양|밥|2|0|1
오므라이스|양|밥|1|0|1
함박스테이크|양|밥|2|0|1
피자|양|기|3|0|0
스테이크|양|기|3|0|1
샐러드|양|기|2|0|1
샌드위치|양|기|1|0|1
브런치 플레이트|양|기|2|0|1
떡볶이|분|기|1|1|1
순대|분|기|1|0|1
만두|분|기|1|0|1
김밥|분|밥|1|0|1
참치마요 덮밥|분|밥|1|0|1
라면|분|면|1|1|1
쫄면|분|면|1|1|1
잔치국수|분|면|1|0|1
비빔국수|분|면|1|1|1
수제비|분|국|1|0|1
쌀국수|아|면|2|0|1
분짜|아|면|2|0|1
팟타이|아|면|2|0|1
나시고랭|아|밥|2|1|1
똠얌꿍|아|국|2|2|1
반미|아|기|1|0|1
커리와 난|아|기|2|1|1
월남쌈|아|기|2|0|0
햄버거|패|기|1|0|1
치킨버거|패|기|1|0|1
핫도그|패|기|1|0|1
타코|패|기|2|1|1
부리또|패|기|2|1|1
치킨|패|기|3|0|0
`;

export const MENU = RAW.trim().split('\n').map((line) => {
	const [name, k, b, price, spicy, solo] = line.split('|');
	return { name, kind: K[k], base: B[b], price: Number(price), spicy: Number(spicy), solo: solo === '1' };
});

// 'YYYY-MM-DD' in local time
export function today(d = new Date()) {
	const p = (n) => String(n).padStart(2, '0');
	return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
}

function dayNumber(ymd) {
	const [y, m, d] = ymd.split('-').map(Number);
	return Date.UTC(y, m - 1, d) / 86400000;
}

// Names decided within the last `days` days, today included (days=5: today and the 4 days before).
export function recentNames(recent, now, days = 5) {
	const t = dayNumber(now);
	const names = new Set();
	for (const r of recent) {
		const diff = t - dayNumber(r.date);
		if (diff >= 0 && diff < days) names.add(r.name);
	}
	return names;
}

// f: { kinds: [], bases: [], maxPrice: 1..3, spicy: 'any'|'mild'|'hot', soloOnly: bool }
export function filterMenu(items, f, exclude = new Set()) {
	return items.filter((m) =>
		f.kinds.includes(m.kind) &&
		f.bases.includes(m.base) &&
		m.price <= f.maxPrice &&
		(f.spicy === 'any' || (f.spicy === 'mild' ? m.spicy === 0 : m.spicy > 0)) &&
		(!f.soloOnly || m.solo) &&
		!exclude.has(m.name));
}

export function pickN(items, n, rand = Math.random) {
	const pool = items.slice();
	const out = [];
	while (out.length < n && pool.length) out.push(pool.splice(Math.floor(rand() * pool.length), 1)[0]);
	return out;
}

export function describe(m) {
	return [m.kind, m.base, PRICES[m.price], SPICY[m.spicy]].join(' · ');
}

export function voteText(cands, url) {
	const lines = ['오늘 점심 후보, 번호로 투표해 주세요!'];
	cands.forEach((m, i) => lines.push((i + 1) + '. ' + m.name + ' (' + describe(m) + ')'));
	lines.push('', '오늘 뭐 먹지? ' + url);
	return lines.join('\n');
}
