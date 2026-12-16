import { $, el, base64ToBytes, formatKST, relativeTime } from './dev-common.js';

const input = $('#jwt-input');
const status = $('#jwt-status');
const headerOut = $('#jwt-header');
const payloadOut = $('#jwt-payload');
const claimsBody = $('#jwt-claims');

const TIME_CLAIMS = { exp: '만료 시각 (exp)', nbf: '사용 시작 시각 (nbf)', iat: '발급 시각 (iat)' };

export function decodePart(part, label) {
	try {
		return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(base64ToBytes(part)));
	} catch {
		throw new Error(`${label}를 디코딩할 수 없습니다. Base64URL로 인코딩된 JSON이 아닙니다.`);
	}
}

export function decodeJwt(token) {
	const parts = token.trim().replace(/^Bearer\s+/i, '').split('.');
	if (parts.length === 5) throw new Error('JWE(암호화된 토큰)입니다. 키 없이는 내용을 볼 수 없습니다.');
	if (parts.length !== 3) throw new Error('JWT는 점(.)으로 구분된 세 부분이어야 합니다.');
	return { header: decodePart(parts[0], '헤더'), payload: decodePart(parts[1], '페이로드'), signature: parts[2] };
}

function claimRows(payload, now) {
	const rows = [];
	for (const [key, label] of Object.entries(TIME_CLAIMS)) {
		if (!(key in payload)) continue;
		const value = payload[key];
		if (typeof value !== 'number') {
			rows.push([label, String(value), '숫자(초 단위 NumericDate)가 아닙니다']);
			continue;
		}
		const date = new Date(value * 1000);
		let note = relativeTime(date - now);
		if (key === 'exp') note = date <= now ? `만료됨 (${note})` : `유효 (${note} 만료)`;
		if (key === 'nbf' && date > now) note = `아직 사용할 수 없음 (${note}부터)`;
		rows.push([label, `${formatKST(date)}\n${date.toISOString()}`, note]);
	}
	return rows;
}

function render() {
	const token = input.value;
	headerOut.textContent = '';
	payloadOut.textContent = '';
	claimsBody.replaceChildren();
	if (!token.trim()) {
		status.className = 'tool-muted';
		status.textContent = 'JWT를 붙여 넣으면 바로 디코딩합니다.';
		return;
	}
	let decoded;
	try {
		decoded = decodeJwt(token);
	} catch (err) {
		status.className = 'tool-error';
		status.textContent = err.message;
		return;
	}
	headerOut.textContent = JSON.stringify(decoded.header, null, 2);
	payloadOut.textContent = JSON.stringify(decoded.payload, null, 2);
	const rows = claimRows(decoded.payload, new Date());
	for (const [label, value, note] of rows) {
		claimsBody.append(el('tr', {}, [el('th', { text: label }), el('td', { class: 'tool-mono', text: value }), el('td', { text: note })]));
	}
	if (!rows.length) claimsBody.append(el('tr', {}, [el('td', { colspan: '3', class: 'tool-muted', text: 'exp, nbf, iat 클레임이 없습니다.' })]));
	status.className = 'tool-muted';
	status.textContent = `디코딩 완료 · 알고리즘 ${decoded.header.alg ?? '없음'} · 서명은 검증하지 않았습니다.`;
}

input.addEventListener('input', render);
render();
