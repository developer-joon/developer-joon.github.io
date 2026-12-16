// Shared helpers for the second batch of developer tools (diff, yaml-json, cron, color,
// markdown, http-status, password, sql-format). Kept separate from other tool helpers
// so each batch can ship independently.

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
		remove(key) {
			try { localStorage.removeItem(prefix + key); } catch { /* private mode */ }
		},
	};
}

export function setStatus(node, message, isError = false) {
	node.className = isError ? 'tool-error' : 'tool-muted';
	node.textContent = message;
}
