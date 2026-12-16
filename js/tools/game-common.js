// Shared helpers for the /tools/ mini games: records in localStorage, a pausable timer, shuffle.

export const reducedMotion =
	typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

// localStorage wrapper. Keys become breadlab.tools.<game>.<key>; failures (private mode) are ignored.
export function createStore(game) {
	const prefix = 'breadlab.tools.' + game + '.';
	return {
		get(key, fallback) {
			try {
				const raw = localStorage.getItem(prefix + key);
				return raw === null ? fallback : JSON.parse(raw);
			} catch (e) {
				return fallback;
			}
		},
		set(key, value) {
			try {
				localStorage.setItem(prefix + key, JSON.stringify(value));
			} catch (e) {
				/* storage unavailable */
			}
		}
	};
}

// Fisher-Yates shuffle. Returns a new array.
export function shuffle(list, random = Math.random) {
	const a = list.slice();
	for (let i = a.length - 1; i > 0; i--) {
		const j = Math.floor(random() * (i + 1));
		[a[i], a[j]] = [a[j], a[i]];
	}
	return a;
}

export function randInt(min, max, random = Math.random) {
	return min + Math.floor(random() * (max - min + 1));
}

// Stopwatch that can be paused. elapsed() returns milliseconds.
export function createTimer(now = () => performance.now()) {
	let startedAt = null;
	let acc = 0;
	return {
		start() { acc = 0; startedAt = now(); },
		pause() { if (startedAt !== null) { acc += now() - startedAt; startedAt = null; } },
		resume() { if (startedAt === null) startedAt = now(); },
		stop() { this.pause(); return acc; },
		reset() { acc = 0; startedAt = null; },
		running() { return startedAt !== null; },
		elapsed() { return acc + (startedAt === null ? 0 : now() - startedAt); }
	};
}

export function formatTime(ms) {
	const total = Math.max(0, ms) / 1000;
	const m = Math.floor(total / 60);
	const s = total - m * 60;
	return m > 0 ? m + ':' + s.toFixed(1).padStart(4, '0') : s.toFixed(1) + '초';
}

// Calls onHide when the tab becomes hidden and onShow when it is visible again.
export function onVisibility(onHide, onShow) {
	document.addEventListener('visibilitychange', () => {
		if (document.hidden) onHide();
		else if (onShow) onShow();
	});
}

export function el(tag, className, text) {
	const node = document.createElement(tag);
	if (className) node.className = className;
	if (text !== undefined) node.textContent = text;
	return node;
}
