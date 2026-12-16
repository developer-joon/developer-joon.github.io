import { $, el, copyButton, store } from './dev-common.js';

const saved = store('cidr');
const input = $('#cidr-input');
const result = $('#cidr-result');

export function parseIp(text) {
	const parts = text.split('.');
	if (parts.length !== 4) throw new Error(`IPv4 주소가 아닙니다: ${text}`);
	let n = 0;
	for (const part of parts) {
		if (!/^(0|[1-9]\d{0,2})$/.test(part) || Number(part) > 255) {
			throw new Error(`옥텟이 0~255 범위의 숫자가 아닙니다: ${text}`);
		}
		n = n * 256 + Number(part);
	}
	return n;
}

export const ipToString = (n) => [24, 16, 8, 0].map((s) => (n >>> s) & 255).join('.');
const prefixToMask = (p) => (p === 0 ? 0 : (0xffffffff << (32 - p)) >>> 0);

function maskToPrefix(mask) {
	const inverted = ~mask >>> 0;
	if ((inverted & (inverted + 1)) !== 0) throw new Error('서브넷 마스크의 1 비트가 연속되지 않습니다.');
	return 32 - Math.log2(inverted + 1);
}

// Accepts "10.0.0.1/24", "10.0.0.1 255.255.255.0", or a bare IP (/32).
export function calculate(text) {
	const value = text.trim();
	if (!value) throw new Error('IP/CIDR을 입력하세요.');
	const [ipPart, maskPart, extra] = value.split(/\s*\/\s*|\s+/);
	if (extra !== undefined) throw new Error('형식: 192.168.0.10/24 또는 192.168.0.10 255.255.255.0');
	const ip = parseIp(ipPart);
	let prefix = 32;
	if (maskPart !== undefined) {
		if (/^\d{1,2}$/.test(maskPart)) {
			prefix = Number(maskPart);
			if (prefix > 32) throw new Error('프리픽스는 0~32 사이여야 합니다.');
		} else {
			prefix = maskToPrefix(parseIp(maskPart));
		}
	}
	const mask = prefixToMask(prefix);
	const network = (ip & mask) >>> 0;
	const broadcast = (network | (~mask >>> 0)) >>> 0;
	const total = 2 ** (32 - prefix);
	let first = network + 1, last = broadcast - 1, usable = total - 2;
	if (prefix >= 31) { first = network; last = broadcast; usable = total; } // RFC 3021 /31, single host /32
	return { ip, prefix, mask, network, broadcast, first, last, usable, total };
}

export function classify(ip) {
	const inRange = (cidr) => { const r = calculate(cidr); return ((ip & r.mask) >>> 0) === r.network; };
	if (inRange('10.0.0.0/8') || inRange('172.16.0.0/12') || inRange('192.168.0.0/16')) return '사설 (RFC 1918)';
	if (inRange('100.64.0.0/10')) return 'CGNAT 공유 주소 (RFC 6598)';
	if (inRange('127.0.0.0/8')) return '루프백';
	if (inRange('169.254.0.0/16')) return '링크 로컬';
	if (inRange('224.0.0.0/4')) return '멀티캐스트';
	if (inRange('0.0.0.0/8') || inRange('240.0.0.0/4')) return '예약됨';
	return '공인';
}

const binary = (n) => [24, 16, 8, 0].map((s) => ((n >>> s) & 255).toString(2).padStart(8, '0')).join('.');

function render() {
	saved.set('input', input.value);
	if (!input.value.trim()) { result.replaceChildren(); return; }
	let r;
	try {
		r = calculate(input.value);
	} catch (err) {
		result.replaceChildren(el('tr', {}, [el('td', { class: 'tool-error', text: err.message })]));
		return;
	}
	const pairs = [
		['CIDR 표기', `${ipToString(r.network)}/${r.prefix}`],
		['네트워크 주소', ipToString(r.network)],
		['브로드캐스트 주소', r.prefix >= 31 ? '없음 (/31, /32)' : ipToString(r.broadcast)],
		['서브넷 마스크', ipToString(r.mask)],
		['와일드카드 마스크', ipToString(~r.mask >>> 0)],
		['호스트 범위', `${ipToString(r.first)} ~ ${ipToString(r.last)}`],
		['사용 가능한 호스트 수', r.usable.toLocaleString()],
		['전체 주소 수', r.total.toLocaleString()],
		['입력 IP 종류', classify(r.ip)],
		['마스크 2진수', binary(r.mask)],
	];
	result.replaceChildren(...pairs.map(([label, value]) => el('tr', {}, [
		el('th', { text: label }),
		el('td', { class: 'tool-mono', text: value }),
		el('td', {}, [copyButton(() => value)]),
	])));
}

input.value = saved.get('input', '192.168.0.10/24');
input.addEventListener('input', render);
render();
