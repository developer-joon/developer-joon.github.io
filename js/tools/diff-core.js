// Pure diff logic for /tools/diff/ (no DOM). Myers O(ND) shortest edit script.

export const LIMITS = {
	maxChars: 2_000_000, // per side
	maxLines: 50_000, // per side
	maxEdits: 3_000, // Myers D cap after trimming common prefix/suffix
	maxInlineChars: 1_000, // per line, for char-level highlight
	maxInlineEdits: 300,
};

export class DiffTooLargeError extends Error {}

export function splitLines(text) {
	if (text === '') return [];
	const lines = text.split(/\r\n|\r|\n/);
	if (lines[lines.length - 1] === '') lines.pop(); // trailing newline is not a line
	return lines;
}

export function normalizer({ ignoreWhitespace = false, ignoreCase = false } = {}) {
	return (line) => {
		let s = line;
		if (ignoreWhitespace) s = s.replace(/\s+/g, ' ').trim();
		if (ignoreCase) s = s.toLowerCase();
		return s;
	};
}

// Myers diff over two arrays of comparable primitives.
// Returns ops: [{ type: 'equal'|'delete'|'insert', a, b }] where a/b are indexes
// into the input arrays (a for equal/delete, b for equal/insert).
export function myers(a, b, maxEdits = Infinity) {
	const ops = [];
	let start = 0;
	let endA = a.length;
	let endB = b.length;
	while (start < endA && start < endB && a[start] === b[start]) {
		ops.push({ type: 'equal', a: start, b: start });
		start++;
	}
	const tail = [];
	while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
		endA--;
		endB--;
		tail.push({ type: 'equal', a: endA, b: endB });
	}
	const n = endA - start;
	const m = endB - start;
	const middle = [];
	if (n === 0) {
		for (let j = 0; j < m; j++) middle.push({ type: 'insert', b: start + j });
	} else if (m === 0) {
		for (let i = 0; i < n; i++) middle.push({ type: 'delete', a: start + i });
	} else {
		const max = n + m;
		const offset = max + 1;
		const v = new Int32Array(2 * max + 3);
		const trace = [];
		let found = false;
		const limit = Math.min(max, maxEdits);
		for (let d = 0; d <= limit && !found; d++) {
			for (let k = -d; k <= d; k += 2) {
				let x;
				if (k === -d || (k !== d && v[offset + k - 1] < v[offset + k + 1])) x = v[offset + k + 1];
				else x = v[offset + k - 1] + 1;
				let y = x - k;
				while (x < n && y < m && a[start + x] === b[start + y]) { x++; y++; }
				v[offset + k] = x;
				if (x >= n && y >= m) { found = true; break; }
			}
			trace.push(v.slice(offset - d, offset + d + 1));
		}
		if (!found) throw new DiffTooLargeError('too many edits');
		// Backtrack from (n, m).
		let x = n;
		let y = m;
		for (let d = trace.length - 1; d >= 0; d--) {
			const k = x - y;
			let prevK;
			let prevX;
			let prevY;
			if (d > 0) {
				const prev = trace[d - 1]; // index = k + (d - 1)
				const at = (kk) => prev[kk + d - 1];
				prevK = (k === -d || (k !== d && at(k - 1) < at(k + 1))) ? k + 1 : k - 1;
				prevX = at(prevK);
				prevY = prevX - prevK;
			} else {
				prevX = 0;
				prevY = 0;
			}
			while (x > prevX && y > prevY) {
				x--; y--;
				middle.push({ type: 'equal', a: start + x, b: start + y });
			}
			if (d > 0) {
				if (x === prevX) middle.push({ type: 'insert', b: start + prevY });
				else middle.push({ type: 'delete', a: start + prevX });
			}
			x = prevX;
			y = prevY;
		}
		middle.reverse();
	}
	tail.reverse();
	return ops.concat(middle, tail);
}

// Line diff of two texts. Throws DiffTooLargeError when limits are exceeded.
export function diffLines(textA, textB, options = {}) {
	if (textA.length > LIMITS.maxChars || textB.length > LIMITS.maxChars) {
		throw new DiffTooLargeError(`한쪽 입력이 ${LIMITS.maxChars.toLocaleString()}자를 넘습니다.`);
	}
	const linesA = splitLines(textA);
	const linesB = splitLines(textB);
	if (linesA.length > LIMITS.maxLines || linesB.length > LIMITS.maxLines) {
		throw new DiffTooLargeError(`한쪽 입력이 ${LIMITS.maxLines.toLocaleString()}줄을 넘습니다.`);
	}
	// Map each normalized line to an integer so the inner loop compares numbers.
	const norm = normalizer(options);
	const ids = new Map();
	const toId = (line) => {
		const key = norm(line);
		let id = ids.get(key);
		if (id === undefined) { id = ids.size; ids.set(key, id); }
		return id;
	};
	const a = linesA.map(toId);
	const b = linesB.map(toId);
	let ops;
	try {
		ops = myers(a, b, options.maxEdits ?? LIMITS.maxEdits);
	} catch (err) {
		if (err instanceof DiffTooLargeError) {
			throw new DiffTooLargeError(`서로 다른 줄이 너무 많습니다(편집 ${LIMITS.maxEdits.toLocaleString()}회 초과). 범위를 나눠서 비교하세요.`);
		}
		throw err;
	}
	return { linesA, linesB, ops };
}

// Character-level diff between two lines. Returns null when the lines are too long
// or too different for a useful highlight.
export function diffChars(lineA, lineB) {
	const a = Array.from(lineA);
	const b = Array.from(lineB);
	if (a.length > LIMITS.maxInlineChars || b.length > LIMITS.maxInlineChars) return null;
	let ops;
	try {
		ops = myers(a, b, LIMITS.maxInlineEdits);
	} catch {
		return null;
	}
	const left = [];
	const right = [];
	const push = (list, text, changed) => {
		const last = list[list.length - 1];
		if (last && last.changed === changed) last.text += text;
		else list.push({ text, changed });
	};
	for (const op of ops) {
		if (op.type === 'equal') { push(left, a[op.a], false); push(right, b[op.b], false); }
		else if (op.type === 'delete') push(left, a[op.a], true);
		else push(right, b[op.b], true);
	}
	return { left, right };
}

// Side-by-side rows. Adjacent delete/insert runs are paired as 'change' rows.
// Row: { type: 'equal'|'change'|'delete'|'insert', a?: index, b?: index }
export function sideBySide(ops) {
	const rows = [];
	let i = 0;
	while (i < ops.length) {
		const op = ops[i];
		if (op.type === 'equal') { rows.push({ type: 'equal', a: op.a, b: op.b }); i++; continue; }
		const dels = [];
		const ins = [];
		while (i < ops.length && ops[i].type !== 'equal') {
			if (ops[i].type === 'delete') dels.push(ops[i].a);
			else ins.push(ops[i].b);
			i++;
		}
		const pairs = Math.min(dels.length, ins.length);
		for (let p = 0; p < pairs; p++) rows.push({ type: 'change', a: dels[p], b: ins[p] });
		for (let p = pairs; p < dels.length; p++) rows.push({ type: 'delete', a: dels[p] });
		for (let p = pairs; p < ins.length; p++) rows.push({ type: 'insert', b: ins[p] });
	}
	return rows;
}

// Unified diff hunks with `context` lines around each change.
// Returns [{ header, lines: [{ type, text, a?, b? }] }]
export function unifiedHunks(ops, linesA, linesB, context = 3) {
	const changeIdx = [];
	ops.forEach((op, idx) => { if (op.type !== 'equal') changeIdx.push(idx); });
	if (!changeIdx.length) return [];
	const ranges = [];
	for (const idx of changeIdx) {
		const lo = Math.max(0, idx - context);
		const hi = Math.min(ops.length - 1, idx + context);
		const last = ranges[ranges.length - 1];
		if (last && lo <= last[1] + 1) last[1] = Math.max(last[1], hi);
		else ranges.push([lo, hi]);
	}
	return ranges.map(([lo, hi]) => {
		const lines = [];
		let aStart = null;
		let bStart = null;
		let aCount = 0;
		let bCount = 0;
		// Position in A/B where the hunk starts, even if the first op lacks one side.
		let aPos = 0;
		let bPos = 0;
		for (let j = 0; j < lo; j++) {
			if (ops[j].type !== 'insert') aPos++;
			if (ops[j].type !== 'delete') bPos++;
		}
		for (let j = lo; j <= hi; j++) {
			const op = ops[j];
			if (op.type === 'equal') {
				lines.push({ type: 'equal', text: linesA[op.a], a: op.a, b: op.b });
				aCount++; bCount++;
			} else if (op.type === 'delete') {
				lines.push({ type: 'delete', text: linesA[op.a], a: op.a });
				aCount++;
			} else {
				lines.push({ type: 'insert', text: linesB[op.b], b: op.b });
				bCount++;
			}
		}
		aStart = aCount ? aPos + 1 : aPos;
		bStart = bCount ? bPos + 1 : bPos;
		return { header: `@@ -${aStart},${aCount} +${bStart},${bCount} @@`, lines };
	});
}

export function unifiedText(hunks, nameA = 'a', nameB = 'b') {
	const out = [`--- ${nameA}`, `+++ ${nameB}`];
	for (const hunk of hunks) {
		out.push(hunk.header);
		for (const line of hunk.lines) {
			out.push((line.type === 'equal' ? ' ' : line.type === 'delete' ? '-' : '+') + line.text);
		}
	}
	return out.join('\n');
}

export function stats(ops) {
	let added = 0;
	let removed = 0;
	for (const op of ops) {
		if (op.type === 'insert') added++;
		else if (op.type === 'delete') removed++;
	}
	return { added, removed };
}
