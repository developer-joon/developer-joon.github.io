import { $, setText } from './device-common.js';

const els = {
	error: $('gp-error'),
	waiting: $('gp-waiting'),
	deadzone: $('gp-deadzone'),
	deadzoneOut: $('gp-deadzone-out'),
	pads: $('gp-pads'),
};

// Names for the W3C "standard" mapping (Xbox / PlayStation).
const STANDARD_BUTTONS = [
	'A / ✕', 'B / ○', 'X / □', 'Y / △', 'LB / L1', 'RB / R1', 'LT / L2', 'RT / R2',
	'Back / Share', 'Start / Options', 'L스틱 누름', 'R스틱 누름', '↑', '↓', '←', '→', 'Home', '터치패드',
];

const DRIFT_MS = 3000;
const cards = new Map(); // index -> card state
let raf = 0;

const magnitude = (x, y) => Math.sqrt(x * x + y * y);
const deadzone = () => Number(els.deadzone.value) || 0;

function el(tag, className, text) {
	const node = document.createElement(tag);
	if (className) node.className = className;
	if (text != null) node.textContent = text;
	return node;
}

function sticksFor(pad) {
	// Standard mapping: left stick axes 0/1, right stick 2/3. Otherwise pair axes in order.
	const sticks = [];
	const n = pad.mapping === 'standard' ? Math.min(4, pad.axes.length) : pad.axes.length;
	for (let i = 0; i + 1 < n; i += 2) {
		const name = pad.mapping === 'standard' ? (i === 0 ? '왼쪽 스틱' : '오른쪽 스틱') : `축 ${i}·${i + 1}`;
		sticks.push({ name, ax: i, ay: i + 1 });
	}
	return sticks;
}

function vibrationSupport(pad) {
	const act = pad.vibrationActuator;
	if (act && typeof act.playEffect === 'function') {
		const effects = act.effects || (act.type ? [act.type] : ['dual-rumble']);
		if (effects.includes('dual-rumble')) return 'dual-rumble';
	}
	if (pad.hapticActuators && pad.hapticActuators[0] && typeof pad.hapticActuators[0].pulse === 'function') return 'pulse';
	return null;
}

function vibrate(index, strong, weak) {
	const pad = navigator.getGamepads()[index];
	if (!pad) return;
	const kind = vibrationSupport(pad);
	if (kind === 'dual-rumble') {
		pad.vibrationActuator.playEffect('dual-rumble', { startDelay: 0, duration: 600, strongMagnitude: strong, weakMagnitude: weak }).catch(() => {});
	} else if (kind === 'pulse') {
		pad.hapticActuators[0].pulse(Math.max(strong, weak), 600);
	}
}

function buildCard(pad) {
	const root = el('section', 'gp-card');
	const head = el('div', 'gp-card__head');
	head.append(el('h3', null, `#${pad.index} ${pad.id}`));
	const meta = el('p', 'tool-muted', `배치(mapping): ${pad.mapping || '비표준'} · 버튼 ${pad.buttons.length}개 · 축 ${pad.axes.length}개`);
	head.append(meta);
	root.append(head);

	// Sticks
	const sticksWrap = el('div', 'gp-sticks');
	const sticks = sticksFor(pad).map((s) => {
		const box = el('div', 'gp-stick');
		box.append(el('h4', null, s.name));
		const circle = el('div', 'gp-stick__circle');
		const dz = el('div', 'gp-stick__dz');
		const dot = el('div', 'gp-stick__dot');
		circle.append(dz, dot);
		const readout = el('p', 'gp-stick__readout', '-');
		const drift = el('p', 'gp-stick__drift tool-muted', '드리프트: 측정 전');
		box.append(circle, readout, drift);
		sticksWrap.append(box);
		return { ...s, dz, dot, readout, drift, maxRest: 0 };
	});
	if (sticks.length) root.append(sticksWrap);

	const tools = el('div', 'tool-row');
	const driftBtn = el('button', 'tool-btn tool-btn--ghost', '드리프트 측정 (3초)');
	driftBtn.type = 'button';
	tools.append(driftBtn);
	const vibKind = vibrationSupport(pad);
	const vibButtons = [
		['약한 진동', 0, 0.6],
		['강한 진동', 1, 0],
		['둘 다', 1, 1],
	].map(([label, strong, weak]) => {
		const b = el('button', 'tool-btn tool-btn--ghost', label);
		b.type = 'button';
		b.disabled = !vibKind;
		b.addEventListener('click', () => vibrate(pad.index, strong, weak));
		tools.append(b);
		return b;
	});
	tools.append(el('span', 'tool-muted', vibKind ? '' : '이 브라우저·패드는 진동 API를 지원하지 않습니다'));
	if (!sticks.length) driftBtn.disabled = true;
	root.append(tools);

	// Buttons
	root.append(el('h4', null, '버튼'));
	const btnGrid = el('div', 'gp-buttons');
	const buttons = pad.buttons.map((_, i) => {
		const cell = el('div', 'gp-btn');
		const label = pad.mapping === 'standard' && STANDARD_BUTTONS[i] ? `${i} · ${STANDARD_BUTTONS[i]}` : `버튼 ${i}`;
		cell.append(el('span', 'gp-btn__label', label));
		const bar = el('div', 'gp-btn__bar');
		const fill = el('div', 'gp-btn__fill');
		bar.append(fill);
		const val = el('span', 'gp-btn__val', '0.00');
		cell.append(bar, val);
		btnGrid.append(cell);
		return { cell, fill, val };
	});
	root.append(btnGrid);

	// Axes
	root.append(el('h4', null, '모든 축'));
	const axGrid = el('div', 'gp-axes');
	const axes = pad.axes.map((_, i) => {
		const row = el('div', 'gp-axis');
		row.append(el('span', 'gp-axis__label', `축 ${i}`));
		const bar = el('div', 'gp-axis__bar');
		const fill = el('div', 'gp-axis__fill');
		bar.append(fill);
		const val = el('span', 'gp-axis__val', '0.000');
		row.append(bar, val);
		axGrid.append(row);
		return { fill, val };
	});
	root.append(axGrid);

	const card = { id: pad.id, nb: pad.buttons.length, na: pad.axes.length, root, sticks, buttons, axes, driftBtn, vibButtons, driftUntil: 0 };
	driftBtn.addEventListener('click', () => {
		card.sticks.forEach((s) => { s.maxRest = 0; setText(s.drift, '드리프트: 측정 중… 스틱에서 손을 떼세요'); });
		card.driftUntil = performance.now() + DRIFT_MS;
		driftBtn.disabled = true;
	});
	return card;
}

function updateCard(card, pad, now) {
	const dz = deadzone();
	card.sticks.forEach((s) => {
		const x = pad.axes[s.ax] || 0;
		const y = pad.axes[s.ay] || 0;
		const m = magnitude(x, y);
		// Clamp the dot to the circle (some pads report corners beyond radius 1).
		const k = m > 1 ? 1 / m : 1;
		s.dot.style.left = `${50 + x * k * 50}%`;
		s.dot.style.top = `${50 + y * k * 50}%`;
		s.dot.classList.toggle('is-out', m > dz);
		s.dz.style.width = s.dz.style.height = `${dz * 100}%`;
		setText(s.readout, `X ${x.toFixed(3)}  Y ${y.toFixed(3)}  거리 ${m.toFixed(3)}`);
		if (card.driftUntil) s.maxRest = Math.max(s.maxRest, m);
	});
	if (card.driftUntil && now >= card.driftUntil) {
		card.driftUntil = 0;
		card.driftBtn.disabled = false;
		card.sticks.forEach((s) => {
			const verdict = s.maxRest > dz ? '데드존보다 큼: 드리프트 의심' : '데드존 안: 정상 범위';
			setText(s.drift, `드리프트: 최대 ${s.maxRest.toFixed(3)} (${verdict})`);
			s.drift.classList.toggle('tool-error', s.maxRest > dz);
		});
	}
	pad.buttons.forEach((b, i) => {
		const ui = card.buttons[i];
		if (!ui) return;
		const v = typeof b === 'object' ? b.value : b;
		const pressed = typeof b === 'object' ? b.pressed : b > 0.5;
		ui.cell.classList.toggle('is-pressed', pressed);
		ui.fill.style.width = `${Math.round(v * 100)}%`;
		setText(ui.val, v.toFixed(2));
	});
	pad.axes.forEach((v, i) => {
		const ui = card.axes[i];
		if (!ui) return;
		// Bar grows from the centre: left for negative, right for positive.
		const pct = Math.min(1, Math.abs(v)) * 50;
		ui.fill.style.left = v < 0 ? `${50 - pct}%` : '50%';
		ui.fill.style.width = `${pct}%`;
		setText(ui.val, v.toFixed(3));
	});
}

function loop(now) {
	// Chrome returns snapshots, so read getGamepads() every frame.
	let pads = [];
	try {
		pads = navigator.getGamepads() || [];
	} catch (e) {
		// Blocked by a permissions policy.
	}
	const seen = new Set();
	for (const pad of pads) {
		if (!pad || !pad.connected) continue;
		seen.add(pad.index);
		let card = cards.get(pad.index);
		if (!card || card.id !== pad.id || card.nb !== pad.buttons.length || card.na !== pad.axes.length) {
			if (card) card.root.remove();
			card = buildCard(pad);
			cards.set(pad.index, card);
			els.pads.append(card.root);
		}
		updateCard(card, pad, now);
	}
	cards.forEach((card, index) => {
		if (!seen.has(index)) {
			card.root.remove();
			cards.delete(index);
		}
	});
	els.waiting.hidden = cards.size > 0;
	raf = requestAnimationFrame(loop);
}

function startLoop() {
	if (!raf) raf = requestAnimationFrame(loop);
}

els.deadzone.addEventListener('input', () => setText(els.deadzoneOut, deadzone().toFixed(2)));

if (!navigator.getGamepads) {
	setText(els.error, '이 브라우저는 Gamepad API를 지원하지 않습니다.');
	els.error.hidden = false;
	els.waiting.hidden = true;
} else {
	window.addEventListener('gamepadconnected', startLoop);
	window.addEventListener('gamepaddisconnected', startLoop);
	startLoop();
}
