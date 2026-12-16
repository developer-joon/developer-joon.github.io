// Pure password/passphrase generation for /tools/password/ (no DOM).
// Randomness comes from crypto.getRandomValues; `fill` is injectable for tests.

const defaultFill = (array) => crypto.getRandomValues(array);

// Uniform integer in [0, n) using rejection sampling, so there is no modulo bias:
// values >= the largest multiple of n below 2^32 are discarded and redrawn.
export function randomInt(n, fill = defaultFill) {
	if (!Number.isInteger(n) || n < 1 || n > 2 ** 32) throw new RangeError('n must be an integer in 1..2^32');
	const limit = Math.floor(2 ** 32 / n) * n;
	const buf = new Uint32Array(1);
	for (;;) {
		fill(buf);
		if (buf[0] < limit) return buf[0] % n;
	}
}

export const SETS = {
	lower: 'abcdefghijklmnopqrstuvwxyz',
	upper: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ',
	digits: '0123456789',
	symbols: '!@#$%^&*()-_=+[]{};:,.<>/?~|\'"`\\',
};

// Characters that are easy to confuse in many fonts.
export const AMBIGUOUS = 'Il1|O0o`\'"';

export function buildSets({ lower = true, upper = true, digits = true, symbols = false, excludeAmbiguous = false } = {}) {
	const chosen = [];
	for (const [key, on] of [['lower', lower], ['upper', upper], ['digits', digits], ['symbols', symbols]]) {
		if (!on) continue;
		let chars = SETS[key];
		if (excludeAmbiguous) chars = [...chars].filter((c) => !AMBIGUOUS.includes(c)).join('');
		chosen.push(chars);
	}
	return chosen;
}

// With requireEach, passwords missing any chosen set are rejected and regenerated,
// which keeps the result uniform over all valid passwords.
export function generatePassword(length, sets, { requireEach = true, fill = defaultFill } = {}) {
	const alphabet = sets.join('');
	if (!alphabet) throw new Error('문자 종류를 하나 이상 고르세요.');
	if (requireEach && length < sets.length) throw new Error(`선택한 문자 종류(${sets.length}개)를 모두 넣으려면 길이가 ${sets.length} 이상이어야 합니다.`);
	for (;;) {
		let out = '';
		for (let i = 0; i < length; i++) out += alphabet[randomInt(alphabet.length, fill)];
		if (!requireEach || sets.every((set) => [...set].some((c) => out.includes(c)))) return out;
	}
}

function log2Big(n) {
	if (n <= 0n) return -Infinity;
	const bits = n.toString(2).length;
	if (bits <= 53) return Math.log2(Number(n));
	const shift = BigInt(bits - 53);
	return Math.log2(Number(n >> shift)) + Number(shift);
}

// Entropy in bits = log2(number of possible passwords).
// With requireEach, counts only passwords containing every set (inclusion–exclusion).
export function passwordEntropy(length, sets, requireEach = true) {
	const sizes = sets.map((s) => s.length);
	const total = sizes.reduce((a, b) => a + b, 0);
	if (!total || !length) return 0;
	if (!requireEach || sets.length <= 1) return length * Math.log2(total);
	let count = 0n;
	const k = sizes.length;
	for (let mask = 0; mask < 1 << k; mask++) {
		let removed = 0;
		let bitsSet = 0;
		for (let i = 0; i < k; i++) if (mask & (1 << i)) { removed += sizes[i]; bitsSet++; }
		const term = BigInt(total - removed) ** BigInt(length);
		count += bitsSet % 2 ? -term : term;
	}
	return log2Big(count);
}

export function generatePassphrase(words, count, { separator = '-', capitalize = false, fill = defaultFill } = {}) {
	const picked = [];
	for (let i = 0; i < count; i++) {
		let w = words[randomInt(words.length, fill)];
		if (capitalize) w = w[0].toUpperCase() + w.slice(1);
		picked.push(w);
	}
	return picked.join(separator);
}

export function passphraseEntropy(wordCount, listSize) {
	return wordCount * Math.log2(listSize);
}

export function strengthLabel(bits) {
	if (bits < 40) return '매우 약함';
	if (bits < 60) return '약함';
	if (bits < 80) return '보통';
	if (bits < 100) return '강함';
	return '매우 강함';
}
