// 사다리 타기 · 돌림판 · 랜덤 뽑기. All randomness comes from crypto.getRandomValues.
const KEY = 'breadlab.tools.random-picker.';

/* ---------------- randomness ---------------- */

export function randomUint32() {
	return crypto.getRandomValues(new Uint32Array(1))[0];
}
// Uniform integer in [0, n) without modulo bias.
export function randomInt(n) {
	if (n <= 0) throw new RangeError('n must be positive');
	const limit = Math.floor(0x100000000 / n) * n;
	let x;
	do { x = randomUint32(); } while (x >= limit);
	return x % n;
}
// Uniform float in [0, 1) with 53 bits.
export function randomFloat() {
	const [a, b] = crypto.getRandomValues(new Uint32Array(2));
	return ((a >>> 5) * 67108864 + (b >>> 6)) / 9007199254740992;
}
export function shuffle(list) {
	const a = list.slice();
	for (let i = a.length - 1; i > 0; i--) {
		const j = randomInt(i + 1);
		[a[i], a[j]] = [a[j], a[i]];
	}
	return a;
}
export function weightedIndex(weights) {
	const total = weights.reduce((s, w) => s + w, 0);
	let r = randomFloat() * total;
	for (let i = 0; i < weights.length; i++) {
		r -= weights[i];
		if (r < 0) return i;
	}
	return weights.length - 1;
}

/* ---------------- ladder ---------------- */

// rungs[row][gap] = true when a horizontal line joins column gap and gap+1 on that row.
// Adjacent rungs on one row are not allowed. Regenerates until every gap has at least one rung.
export function makeLadder(cols, rows) {
	for (;;) {
		const rungs = [];
		for (let r = 0; r < rows; r++) {
			const row = new Array(cols - 1).fill(false);
			for (let g = 0; g < cols - 1; g++) {
				if (g > 0 && row[g - 1]) continue;
				row[g] = randomInt(2) === 1;
			}
			rungs.push(row);
		}
		let ok = true;
		for (let g = 0; g < cols - 1 && ok; g++) ok = rungs.some((row) => row[g]);
		if (ok) return rungs;
	}
}
// Returns the visited columns per row boundary: [{row, from, to}] plus the final column.
export function tracePath(rungs, start) {
	let c = start;
	const steps = [];
	rungs.forEach((row, r) => {
		let to = c;
		if (row[c]) to = c + 1;
		else if (c > 0 && row[c - 1]) to = c - 1;
		steps.push({ row: r, from: c, to });
		c = to;
	});
	return { steps, end: c };
}

/* ---------------- DOM ---------------- */

function save(name, value) { try { localStorage.setItem(KEY + name, JSON.stringify(value)); } catch (e) { /* private mode */ } }
function load(name) { try { return JSON.parse(localStorage.getItem(KEY + name) || 'null'); } catch (e) { return null; } }

const COLORS = ['#e74c3c', '#3498db', '#2ecc71', '#f39c12', '#9b59b6', '#1abc9c', '#e67e22', '#34495e', '#e84393', '#00b894', '#6c5ce7', '#d35400'];
const reducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

function setupCanvas(canvas, height) {
	const dpr = window.devicePixelRatio || 1;
	const width = Math.max(280, canvas.parentElement.clientWidth - 2);
	const w = Math.min(640, width);
	canvas.style.height = height + 'px';
	canvas.width = Math.round(w * dpr);
	canvas.height = Math.round(height * dpr);
	const ctx = canvas.getContext('2d');
	ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
	return { ctx, w, h: height };
}

function fitText(ctx, text, maxWidth) {
	if (ctx.measureText(text).width <= maxWidth) return text;
	let t = text;
	while (t.length > 1 && ctx.measureText(t + '…').width > maxWidth) t = t.slice(0, -1);
	return t + '…';
}

function initTabs(root) {
	const tabs = root.querySelectorAll('.life-tabs [role="tab"]');
	const select = (id) => {
		tabs.forEach((b) => {
			const on = b.dataset.panel === id;
			b.setAttribute('aria-selected', String(on));
			b.tabIndex = on ? 0 : -1;
			document.getElementById(b.dataset.panel).hidden = !on;
		});
		save('tab', id);
		root.dispatchEvent(new CustomEvent('rp-tab', { detail: id }));
	};
	tabs.forEach((b) => b.addEventListener('click', () => select(b.dataset.panel)));
	const saved = load('tab');
	select(saved && document.getElementById(saved) ? saved : tabs[0].dataset.panel);
}

function initLadder(root) {
	const $ = (id) => document.getElementById(id);
	const countSel = $('rp-l-count'), names = $('rp-l-names'), results = $('rp-l-results');
	const canvas = $('rp-l-canvas'), picks = $('rp-l-picks'), out = $('rp-l-out'), hide = $('rp-l-hide');
	for (let i = 2; i <= 12; i++) countSel.appendChild(new Option(`${i}명`, String(i)));

	const saved = load('ladder') || {};
	countSel.value = String(saved.count || 4);
	let nameVals = saved.names || [];
	let resultVals = saved.results || [];
	let ladder = null; // { rungs, names, results, revealed: Set }
	let animating = 0;

	function buildInputs() {
		const n = +countSel.value;
		[[names, nameVals, (i) => `참가자 ${i + 1}`], [results, resultVals, (i) => (i === 0 ? '당첨' : '꽝')]].forEach(([box, vals, def]) => {
			box.textContent = '';
			for (let i = 0; i < n; i++) {
				const inp = document.createElement('input');
				inp.type = 'text';
				inp.maxLength = 20;
				inp.value = vals[i] !== undefined ? vals[i] : def(i);
				inp.setAttribute('aria-label', `${box === names ? '참가자' : '결과'} ${i + 1}`);
				inp.addEventListener('input', persist);
				box.appendChild(inp);
			}
		});
	}
	function values(box) { return Array.from(box.querySelectorAll('input'), (i, k) => i.value.trim() || `${k + 1}`); }
	function persist() {
		nameVals = Array.from(names.querySelectorAll('input'), (i) => i.value);
		resultVals = Array.from(results.querySelectorAll('input'), (i) => i.value);
		save('ladder', { count: +countSel.value, names: nameVals, results: resultVals });
	}

	function geometry(w, h, cols, rows) {
		const top = 40, bottom = h - 40;
		const xs = Array.from({ length: cols }, (_, i) => (w / cols) * (i + 0.5));
		const ys = Array.from({ length: rows }, (_, r) => top + ((bottom - top) / (rows + 1)) * (r + 1));
		return { top, bottom, xs, ys };
	}

	function pathPoints(start, geo) {
		const { steps, end } = tracePath(ladder.rungs, start);
		const pts = [[geo.xs[start], geo.top]];
		steps.forEach((s) => {
			pts.push([geo.xs[s.from], geo.ys[s.row]]);
			if (s.to !== s.from) pts.push([geo.xs[s.to], geo.ys[s.row]]);
		});
		pts.push([geo.xs[end], geo.bottom]);
		return { pts, end };
	}

	function draw(partial) {
		const cols = ladder.names.length, rows = ladder.rungs.length;
		const { ctx, w, h } = setupCanvas(canvas, Math.max(320, rows * 28 + 80));
		const geo = geometry(w, h, cols, rows);
		ctx.clearRect(0, 0, w, h);
		ctx.font = '13px system-ui, sans-serif';
		ctx.textAlign = 'center';
		ctx.textBaseline = 'middle';
		const colW = w / cols - 6;
		ctx.strokeStyle = '#b5bcc4';
		ctx.lineWidth = 2;
		geo.xs.forEach((x, i) => {
			ctx.beginPath(); ctx.moveTo(x, geo.top); ctx.lineTo(x, geo.bottom); ctx.stroke();
			ctx.fillStyle = '#222';
			ctx.fillText(fitText(ctx, ladder.names[i], colW), x, geo.top - 18);
		});
		ladder.rungs.forEach((row, r) => row.forEach((on, g) => {
			if (!on) return;
			ctx.beginPath(); ctx.moveTo(geo.xs[g], geo.ys[r]); ctx.lineTo(geo.xs[g + 1], geo.ys[r]); ctx.stroke();
		}));
		const shownEnds = new Set();
		const paths = [...ladder.revealed].map((s) => ({ s, ...pathPoints(s, geo), frac: 1 }));
		if (partial) paths.push({ s: partial.start, ...pathPoints(partial.start, geo), frac: partial.frac });
		paths.forEach((p) => {
			ctx.strokeStyle = COLORS[p.s % COLORS.length];
			ctx.lineWidth = 4;
			drawPolyline(ctx, p.pts, p.frac);
			if (p.frac >= 1) shownEnds.add(p.end);
		});
		geo.xs.forEach((x, i) => {
			const visible = !hide.checked || shownEnds.has(i);
			ctx.fillStyle = visible ? '#222' : '#999';
			ctx.fillText(visible ? fitText(ctx, ladder.results[i], colW) : '?', x, geo.bottom + 18);
		});
	}

	function drawPolyline(ctx, pts, frac) {
		const segs = [];
		let total = 0;
		for (let i = 1; i < pts.length; i++) {
			const len = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
			segs.push(len); total += len;
		}
		let remain = total * frac;
		ctx.beginPath();
		ctx.moveTo(pts[0][0], pts[0][1]);
		for (let i = 1; i < pts.length && remain > 0; i++) {
			const t = Math.min(1, remain / segs[i - 1]);
			ctx.lineTo(pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * t, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * t);
			remain -= segs[i - 1];
		}
		ctx.stroke();
	}

	function reveal(start) {
		return new Promise((resolve) => {
			if (ladder.revealed.has(start)) return resolve();
			const finish = () => { ladder.revealed.add(start); draw(); renderOut(); resolve(); };
			if (reducedMotion()) return finish();
			const id = ++animating;
			const t0 = performance.now(), dur = 1400;
			const step = (now) => {
				if (id !== animating) return resolve();
				const frac = Math.min(1, (now - t0) / dur);
				draw({ start, frac });
				if (frac < 1) requestAnimationFrame(step);
				else finish();
			};
			requestAnimationFrame(step);
		});
	}

	function renderOut() {
		out.textContent = '';
		[...ladder.revealed].sort((a, b) => a - b).forEach((s) => {
			const li = document.createElement('li');
			li.textContent = `${ladder.names[s]} → ${ladder.results[tracePath(ladder.rungs, s).end]}`;
			out.appendChild(li);
		});
	}

	function build() {
		persist();
		animating++;
		const n = +countSel.value;
		// Results are secretly shuffled to bottom slots. A uniform permutation composed with any ladder
		// permutation is uniform, so every participant gets every result with probability exactly 1/n.
		ladder = { rungs: makeLadder(n, Math.max(8, n * 2)), names: values(names), results: shuffle(values(results)), revealed: new Set() };
		picks.textContent = '';
		ladder.names.forEach((name, i) => {
			const b = document.createElement('button');
			b.type = 'button';
			b.className = 'tool-btn tool-btn--ghost';
			b.textContent = name;
			b.style.borderColor = COLORS[i % COLORS.length];
			b.addEventListener('click', () => reveal(i));
			picks.appendChild(b);
		});
		$('rp-l-all').disabled = false;
		draw();
		renderOut();
	}

	countSel.addEventListener('change', () => { persist(); buildInputs(); persist(); });
	$('rp-l-build').addEventListener('click', build);
	$('rp-l-all').addEventListener('click', async () => {
		if (!ladder) return;
		for (let i = 0; i < ladder.names.length; i++) await reveal(i);
	});
	hide.addEventListener('change', () => { if (ladder) draw(); });
	window.addEventListener('resize', () => { if (ladder && !document.getElementById('rp-p-ladder').hidden) draw(); });
	root.addEventListener('rp-tab', (e) => { if (e.detail === 'rp-p-ladder' && ladder) draw(); });
	buildInputs();
}

function initWheel(root) {
	const $ = (id) => document.getElementById(id);
	const list = $('rp-w-items'), canvas = $('rp-w-canvas'), result = $('rp-w-result'), spinBtn = $('rp-w-spin');
	let items = load('wheel') || [['치킨', 1], ['피자', 1], ['짜장면', 1], ['김밥', 1], ['떡볶이', 1]];
	let angle = 0; // radians, wheel rotation
	let spinning = false;

	function persist() { save('wheel', items); }
	function valid() { return items.map(([t, w], i) => ({ t: t.trim() || `${i + 1}`, w: Math.max(0, Number(w) || 0), i })).filter((x) => x.w > 0); }

	function renderList() {
		list.textContent = '';
		items.forEach((it, idx) => {
			const row = document.createElement('div');
			row.className = 'tool-row';
			const text = document.createElement('input');
			text.type = 'text'; text.maxLength = 30; text.value = it[0];
			text.setAttribute('aria-label', `항목 ${idx + 1}`);
			const weight = document.createElement('input');
			weight.type = 'number'; weight.min = '0'; weight.step = '1'; weight.value = it[1];
			weight.setAttribute('aria-label', `항목 ${idx + 1} 가중치`);
			const del = document.createElement('button');
			del.type = 'button'; del.className = 'tool-btn tool-btn--ghost'; del.textContent = '삭제';
			text.addEventListener('input', () => { items[idx][0] = text.value; persist(); draw(); });
			weight.addEventListener('input', () => { items[idx][1] = weight.value; persist(); draw(); });
			del.addEventListener('click', () => { if (items.length <= 2) return; items.splice(idx, 1); persist(); renderList(); draw(); });
			del.disabled = items.length <= 2;
			row.append(text, weight, del);
			list.appendChild(row);
		});
	}

	function draw() {
		const { ctx, w, h } = setupCanvas(canvas, 360);
		const cx = w / 2, cy = h / 2 + 8, r = Math.min(w, h) / 2 - 20;
		ctx.clearRect(0, 0, w, h);
		const v = valid();
		const total = v.reduce((s, x) => s + x.w, 0);
		if (!total) {
			ctx.fillStyle = '#999'; ctx.textAlign = 'center'; ctx.font = '14px system-ui, sans-serif';
			ctx.fillText('가중치가 0보다 큰 항목이 필요합니다', cx, cy);
			return;
		}
		let a = angle - Math.PI / 2;
		v.forEach((x) => {
			const span = (x.w / total) * Math.PI * 2;
			ctx.beginPath(); ctx.moveTo(cx, cy); ctx.arc(cx, cy, r, a, a + span); ctx.closePath();
			ctx.fillStyle = COLORS[x.i % COLORS.length]; ctx.fill();
			ctx.strokeStyle = '#fff'; ctx.lineWidth = 2; ctx.stroke();
			ctx.save();
			ctx.translate(cx, cy); ctx.rotate(a + span / 2);
			ctx.fillStyle = '#fff'; ctx.font = 'bold 14px system-ui, sans-serif'; ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
			ctx.fillText(fitText(ctx, x.t, r * 0.7), r - 12, 0);
			ctx.restore();
			a += span;
		});
		ctx.beginPath(); ctx.arc(cx, cy, 16, 0, Math.PI * 2); ctx.fillStyle = '#fff'; ctx.fill();
		// pointer at top
		ctx.beginPath(); ctx.moveTo(cx - 12, cy - r - 14); ctx.lineTo(cx + 12, cy - r - 14); ctx.lineTo(cx, cy - r + 8); ctx.closePath();
		ctx.fillStyle = '#222'; ctx.fill();
	}

	function spin() {
		const v = valid();
		const total = v.reduce((s, x) => s + x.w, 0);
		if (spinning || !total) return;
		const k = weightedIndex(v.map((x) => x.w));
		// sector k spans [start, end) measured clockwise from the pointer when angle = 0
		let start = 0;
		for (let i = 0; i < k; i++) start += (v[i].w / total) * Math.PI * 2;
		const span = (v[k].w / total) * Math.PI * 2;
		const landing = start + span * (0.1 + 0.8 * randomFloat());
		const current = ((angle % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
		const targetMod = (Math.PI * 2 - landing) % (Math.PI * 2);
		const delta = ((targetMod - current) + Math.PI * 2) % (Math.PI * 2) + Math.PI * 2 * 5;
		const done = () => { spinning = false; spinBtn.disabled = false; result.textContent = `결과: ${v[k].t}`; };
		result.textContent = '';
		if (reducedMotion()) { angle += delta; draw(); return done(); }
		spinning = true; spinBtn.disabled = true;
		const from = angle, t0 = performance.now(), dur = 4000;
		const ease = (t) => 1 - Math.pow(1 - t, 3);
		const step = (now) => {
			const t = Math.min(1, (now - t0) / dur);
			angle = from + delta * ease(t);
			draw();
			if (t < 1) requestAnimationFrame(step); else done();
		};
		requestAnimationFrame(step);
	}

	$('rp-w-add').addEventListener('click', () => { if (items.length >= 24) return; items.push([`항목 ${items.length + 1}`, 1]); persist(); renderList(); draw(); });
	spinBtn.addEventListener('click', spin);
	window.addEventListener('resize', () => { if (!document.getElementById('rp-p-wheel').hidden) draw(); });
	root.addEventListener('rp-tab', (e) => { if (e.detail === 'rp-p-wheel') draw(); });
	renderList();
	draw();
}

function initDraw() {
	const $ = (id) => document.getElementById(id);
	const f = { mode: $('rp-d-mode'), max: $('rp-d-max'), names: $('rp-d-names'), k: $('rp-d-k'), dup: $('rp-d-dup'), teams: $('rp-d-teams') };
	const saved = load('draw');
	if (saved) Object.keys(f).forEach((key) => {
		if (saved[key] === undefined) return;
		if (f[key].type === 'checkbox') f[key].checked = saved[key]; else f[key].value = saved[key];
	});
	const err = $('rp-d-error');

	function persist() {
		const v = {};
		Object.keys(f).forEach((key) => { v[key] = f[key].type === 'checkbox' ? f[key].checked : f[key].value; });
		save('draw', v);
	}
	function syncMode() {
		const byName = f.mode.value === 'names';
		$('rp-d-max-wrap').hidden = byName;
		$('rp-d-names-wrap').hidden = !byName;
	}
	function pool() {
		if (f.mode.value === 'names') return f.names.value.split(/[\n,]/).map((s) => s.trim()).filter(Boolean);
		const max = Math.min(100000, Math.max(1, parseInt(f.max.value, 10) || 0));
		return Array.from({ length: max }, (_, i) => String(i + 1));
	}
	function chips(box, values) {
		box.textContent = '';
		values.forEach((v) => { const s = document.createElement('span'); s.textContent = v; box.appendChild(s); });
	}

	$('rp-d-go').addEventListener('click', () => {
		persist(); err.textContent = '';
		const p = pool();
		const k = Math.max(1, parseInt(f.k.value, 10) || 1);
		if (!p.length) { err.textContent = '뽑을 대상을 입력하세요.'; return; }
		if (!f.dup.checked && k > p.length) { err.textContent = `중복 없이 뽑으려면 ${p.length}개 이하로 입력하세요.`; return; }
		if (k > 1000) { err.textContent = '한 번에 1,000개까지 뽑을 수 있습니다.'; return; }
		let picked;
		if (f.dup.checked) picked = Array.from({ length: k }, () => p[randomInt(p.length)]);
		else {
			// partial Fisher-Yates over indices
			const idx = p.map((_, i) => i);
			picked = [];
			for (let i = 0; i < k; i++) {
				const j = i + randomInt(idx.length - i);
				[idx[i], idx[j]] = [idx[j], idx[i]];
				picked.push(p[idx[i]]);
			}
		}
		chips($('rp-d-out'), picked);
	});

	$('rp-d-team-go').addEventListener('click', () => {
		persist(); err.textContent = '';
		const people = f.names.value.split(/[\n,]/).map((s) => s.trim()).filter(Boolean);
		const t = Math.max(2, parseInt(f.teams.value, 10) || 2);
		if (people.length < t) { err.textContent = '팀 나누기는 이름 목록을 쓰며, 팀 수보다 사람이 많아야 합니다.'; return; }
		const mixed = shuffle(people);
		const teams = Array.from({ length: t }, () => []);
		mixed.forEach((name, i) => teams[i % t].push(name));
		const box = $('rp-d-team-out');
		box.textContent = '';
		teams.forEach((members, i) => {
			const d = document.createElement('div');
			const h = document.createElement('strong');
			h.textContent = `${i + 1}팀 (${members.length}명)`;
			const ol = document.createElement('ol');
			members.forEach((m) => { const li = document.createElement('li'); li.textContent = m; ol.appendChild(li); });
			d.append(h, ol);
			box.appendChild(d);
		});
	});

	f.mode.addEventListener('change', () => { syncMode(); persist(); });
	Object.values(f).forEach((el) => el.addEventListener('change', persist));
	syncMode();
}

function init() {
	const root = document.getElementById('rp-app');
	if (!root) return;
	initLadder(root);
	initWheel(root);
	initDraw();
	initTabs(root);
}

if (typeof document !== 'undefined') init();
