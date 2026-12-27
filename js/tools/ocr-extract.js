// OCR 결과 텍스트에서 정보를 뽑는 순수 함수. DOM에 의존하지 않는다.

function uniq(list) {
	return [...new Set(list.map((s) => s.trim()).filter(Boolean))];
}

// OCR이 숫자 사이에 넣는 공백과 비슷한 기호를 정리한다.
export function cleanText(text) {
	return String(text || '')
		.replace(/\r\n?/g, '\n')
		.replace(/[‐-―−]/g, '-')
		.replace(/(\d)[ \t]*([-.,:])[ \t]*(?=\d)/g, '$1$2')
		.replace(/[ \t]+\n/g, '\n')
		.replace(/\n{3,}/g, '\n\n')
		.trim();
}

const PHONE = /(?<![\d-])(?:0(?:1[016789]|2|[3-6][1-5]|70|50\d?)[- ]?\d{3,4}[- ]?\d{4}|1[5-9]\d{2}-\d{4})(?![\d-])/g;
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const URL_RE = /\b(?:https?:\/\/[^\s<>"']+|www\.[^\s<>"']+|[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.(?:com|net|org|kr|io|ai|dev|app|co\.kr|go\.kr|or\.kr)(?:\/[^\s<>"']*)?)/g;
const BIZ_NO = /(?<!\d)\d{3}-\d{2}-\d{5}(?!\d)/g;
const DATE_RE = /(?<!\d)(?:(?:19|20)\d{2}\s*[.\-/년]\s*\d{1,2}\s*[.\-/월]\s*\d{1,2}\s*일?|\d{1,2}\s*월\s*\d{1,2}\s*일)/g;
const TIME_RE = /(?<![\d:])(?:[01]?\d|2[0-3]):[0-5]\d(?::[0-5]\d)?(?![\d:])/g;
const AMOUNT = /(?:₩\s?\d{1,3}(?:,\d{3})+|₩\s?\d+|\d{1,3}(?:,\d{3})+\s?원|\d+\s?원)/g;
const TOTAL_LINE = /(합\s*계|총\s*액|총\s*금\s*액|결\s*제\s*금\s*액|받\s*을\s*금\s*액|청\s*구\s*금\s*액|TOTAL)/i;

function amountValue(s) {
	return Number(s.replace(/[^\d]/g, ''));
}

export function extractInfo(raw) {
	const text = cleanText(raw);
	const amounts = uniq(text.match(AMOUNT) || []);
	let total = null;
	text.split('\n').forEach((line) => {
		if (!TOTAL_LINE.test(line)) return;
		const found = line.match(AMOUNT) || line.match(/\d{1,3}(?:,\d{3})+/g);
		if (found) {
			const value = Math.max(...found.map(amountValue));
			if (!total || value > total.value) total = { value, line: line.trim() };
		}
	});
	return {
		text,
		phones: uniq(text.match(PHONE) || []),
		emails: uniq(text.match(EMAIL) || []),
		urls: uniq((text.replace(EMAIL, ' ').match(URL_RE) || []).map((u) => u.replace(/[.,)]+$/, ''))),
		dates: uniq(text.match(DATE_RE) || []),
		times: uniq(text.match(TIME_RE) || []),
		amounts,
		bizNumbers: uniq(text.match(BIZ_NO) || []),
		total
	};
}
