import { $, el, copyButton } from './dev-common.js';

const ipBody = $('#myip-ip');
const infoBody = $('#myip-info');
const button = $('#myip-check');

const ENDPOINTS = [
	['IPv4', 'https://api.ipify.org?format=json'],
	['IPv6', 'https://api6.ipify.org?format=json'],
];

function row(label, value, copy = true) {
	return el('tr', {}, [
		el('th', { text: label }),
		el('td', { class: 'tool-mono', text: value }),
		el('td', {}, copy ? [copyButton(() => value)] : []),
	]);
}

async function fetchIp(url) {
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), 6000);
	try {
		const res = await fetch(url, { signal: controller.signal, cache: 'no-store' });
		if (!res.ok) throw new Error(`HTTP ${res.status}`);
		const data = await res.json();
		return String(data.ip);
	} finally {
		clearTimeout(timer);
	}
}

button.addEventListener('click', async () => {
	button.disabled = true;
	ipBody.replaceChildren(row('상태', '조회 중…', false));
	const results = await Promise.allSettled(ENDPOINTS.map(([, url]) => fetchIp(url)));
	ipBody.replaceChildren(...results.map((r, i) => {
		const label = ENDPOINTS[i][0];
		if (r.status === 'fulfilled') return row(label, r.value);
		return row(label, label === 'IPv6' ? '없음 (IPv6 연결이 없거나 조회 실패)' : '조회 실패 (광고 차단기나 네트워크 정책을 확인하세요)', false);
	}));
	button.disabled = false;
});

function browserInfo() {
	const info = [
		['User-Agent', navigator.userAgent],
		['언어', (navigator.languages || [navigator.language]).join(', ')],
		['시간대', `${Intl.DateTimeFormat().resolvedOptions().timeZone} (UTC${formatOffset(-new Date().getTimezoneOffset())})`],
		['화면 해상도', `${screen.width} × ${screen.height} (배율 ${window.devicePixelRatio})`],
		['브라우저 창 크기', `${window.innerWidth} × ${window.innerHeight}`],
		['색 깊이', `${screen.colorDepth} bit`],
		['CPU 논리 코어', String(navigator.hardwareConcurrency ?? '알 수 없음')],
		['쿠키 사용', navigator.cookieEnabled ? '예' : '아니요'],
		['온라인 상태', navigator.onLine ? '온라인' : '오프라인'],
	];
	if (navigator.userAgentData) {
		const brands = navigator.userAgentData.brands.map((b) => `${b.brand} ${b.version}`).join(', ');
		info.splice(1, 0, ['브라우저(Client Hints)', brands], ['플랫폼', navigator.userAgentData.platform || '알 수 없음']);
	}
	return info;
}

function formatOffset(minutes) {
	const sign = minutes >= 0 ? '+' : '-';
	const abs = Math.abs(minutes);
	return `${sign}${String(Math.floor(abs / 60)).padStart(2, '0')}:${String(abs % 60).padStart(2, '0')}`;
}

const info = browserInfo();
infoBody.replaceChildren(...info.map(([label, value]) => row(label, value)));
$('#myip-copy-all').append(copyButton(() => info.map(([k, v]) => `${k}: ${v}`).join('\n'), '브라우저 정보 전체 복사'));
