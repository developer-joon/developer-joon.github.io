// Shared helpers for the developer tools (category: dev).

export const $ = (selector, root = document) => root.querySelector(selector);

// Create an element. Text is always set via textContent, never innerHTML.
export function el(tag, props = {}, children = []) {
	const node = document.createElement(tag);
	for (const [key, value] of Object.entries(props)) {
		if (key === 'text') node.textContent = value;
		else if (key === 'class') node.className = value;
		else node.setAttribute(key, value);
	}
	for (const child of children) node.append(child);
	return node;
}

export async function copyText(text, button) {
	try {
		await navigator.clipboard.writeText(text);
		flash(button, '복사됨');
	} catch {
		flash(button, '복사 실패');
	}
}

export function copyButton(getText, label = '복사') {
	const button = el('button', { type: 'button', class: 'tool-btn tool-btn--ghost', text: label });
	button.addEventListener('click', () => copyText(getText(), button));
	return button;
}

function flash(button, message) {
	if (!button) return;
	const original = button.dataset.label || button.textContent;
	button.dataset.label = original;
	button.textContent = message;
	setTimeout(() => { button.textContent = original; }, 1200);
}

export function debounce(fn, ms) {
	let timer;
	return (...args) => {
		clearTimeout(timer);
		timer = setTimeout(() => fn(...args), ms);
	};
}

// localStorage wrapper; keys are prefixed with breadlab.tools.<tool>.
export function store(tool) {
	const prefix = `breadlab.tools.${tool}.`;
	return {
		get(key, fallback = null) {
			try {
				const value = localStorage.getItem(prefix + key);
				return value === null ? fallback : value;
			} catch {
				return fallback;
			}
		},
		set(key, value) {
			try { localStorage.setItem(prefix + key, value); } catch { /* private mode */ }
		},
	};
}

// UTF-8 safe Base64 / Base64URL.
export function bytesToBase64(bytes, url = false) {
	let binary = '';
	for (let i = 0; i < bytes.length; i += 0x8000) {
		binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
	}
	const b64 = btoa(binary);
	return url ? b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') : b64;
}

export function base64ToBytes(input) {
	let b64 = input.replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/');
	if (b64.length % 4 === 1) throw new Error('Base64 길이가 올바르지 않습니다.');
	b64 += '='.repeat((4 - (b64.length % 4)) % 4);
	const binary = atob(b64);
	const bytes = new Uint8Array(binary.length);
	for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
	return bytes;
}

export function bytesToHex(bytes) {
	return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function formatKST(date) {
	return new Intl.DateTimeFormat('ko-KR', {
		timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit',
		hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
	}).format(date) + ' KST';
}

export function relativeTime(ms) {
	const abs = Math.abs(ms);
	const units = [['일', 86400000], ['시간', 3600000], ['분', 60000], ['초', 1000]];
	for (const [name, size] of units) {
		if (abs >= size) {
			const n = Math.floor(abs / size);
			return ms < 0 ? `${n}${name} 전` : `${n}${name} 후`;
		}
	}
	return '지금';
}
