import { $, copyText, store, bytesToHex } from './dev-common.js';

const saved = store('uuid');
const version = $('#uuid-version');
const count = $('#uuid-count');
const upper = $('#uuid-upper');
const hyphens = $('#uuid-hyphens');
const output = $('#uuid-output');
const status = $('#uuid-status');

version.value = saved.get('version', 'v4');

const format = (hex) => `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;

// UUIDv7 (RFC 9562): 48-bit Unix ms timestamp, version, 12-bit rand_a,
// variant, 62-bit rand_b. rand_a is used as a counter within the same
// millisecond so bulk-generated IDs stay sorted (RFC 9562 section 6.2, method 1).
let lastMs = -1;
let counter = 0;

export function uuidv7(now = Date.now()) {
	let ms = now;
	if (ms <= lastMs) {
		ms = lastMs;
		counter++;
		if (counter > 0xfff) { ms++; counter = 0; }
	} else {
		counter = crypto.getRandomValues(new Uint16Array(1))[0] & 0x7ff; // leave headroom for increments
	}
	lastMs = ms;
	const bytes = crypto.getRandomValues(new Uint8Array(16));
	for (let i = 0; i < 6; i++) bytes[i] = Math.floor(ms / 2 ** (8 * (5 - i))) & 0xff;
	bytes[6] = 0x70 | (counter >> 8);
	bytes[7] = counter & 0xff;
	bytes[8] = 0x80 | (bytes[8] & 0x3f);
	return format(bytesToHex(bytes));
}

function generate() {
	const n = Math.min(1000, Math.max(1, Math.floor(Number(count.value)) || 1));
	count.value = String(n);
	saved.set('version', version.value);
	const ids = [];
	for (let i = 0; i < n; i++) {
		let id = version.value === 'v7' ? uuidv7() : crypto.randomUUID();
		if (!hyphens.checked) id = id.replace(/-/g, '');
		if (upper.checked) id = id.toUpperCase();
		ids.push(id);
	}
	output.value = ids.join('\n');
	status.textContent = `UUID ${version.value} ${n.toLocaleString()}개 생성`;
}

$('#uuid-generate').addEventListener('click', generate);
$('#uuid-copy').addEventListener('click', (e) => copyText(output.value, e.currentTarget));
generate();
