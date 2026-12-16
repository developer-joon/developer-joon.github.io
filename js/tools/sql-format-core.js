// Keyword-based SQL formatter for /tools/sql-format/ (no DOM, no SQL grammar).
// It tokenizes SQL, then breaks lines before major clauses. It does not validate SQL.

export function tokenize(sql) {
	const tokens = [];
	let i = 0;
	const n = sql.length;
	const push = (type, value) => tokens.push({ type, value });
	while (i < n) {
		const c = sql[i];
		const rest = sql.slice(i, i + 2);
		if (/\s/.test(c)) { i++; continue; } // whitespace is regenerated
		if (rest === '--') {
			let j = sql.indexOf('\n', i);
			if (j < 0) j = n;
			push('line-comment', sql.slice(i, j).trimEnd());
			i = j;
			continue;
		}
		if (rest === '/*') {
			let j = sql.indexOf('*/', i + 2);
			j = j < 0 ? n : j + 2;
			push('block-comment', sql.slice(i, j));
			i = j;
			continue;
		}
		if (c === "'" || c === '"' || c === '`') {
			// Quoted string/identifier; a doubled quote escapes itself. Backslash escapes are kept as-is.
			let j = i + 1;
			while (j < n) {
				if (sql[j] === '\\' && c === "'") { j += 2; continue; }
				if (sql[j] === c) {
					if (sql[j + 1] === c) { j += 2; continue; }
					j++;
					break;
				}
				j++;
			}
			push(c === "'" ? 'string' : 'ident', sql.slice(i, j));
			i = j;
			continue;
		}
		if (c === '[') {
			// T-SQL bracketed identifier.
			let j = sql.indexOf(']', i);
			j = j < 0 ? n : j + 1;
			push('ident', sql.slice(i, j));
			i = j;
			continue;
		}
		if (c === '$') {
			// PostgreSQL dollar-quoted string ($$...$$ or $tag$...$tag$) or $1 placeholder.
			const tag = /^\$[A-Za-z_]?[A-Za-z0-9_]*\$/.exec(sql.slice(i));
			if (tag) {
				let j = sql.indexOf(tag[0], i + tag[0].length);
				j = j < 0 ? n : j + tag[0].length;
				push('string', sql.slice(i, j));
				i = j;
				continue;
			}
		}
		const num = /^(?:0x[0-9a-f]+|\d+\.?\d*(?:e[+-]?\d+)?|\.\d+(?:e[+-]?\d+)?)/i.exec(sql.slice(i));
		if (num) { push('number', num[0]); i += num[0].length; continue; }
		const word = /^(?:[A-Za-z_\u0080-￿][\w$\u0080-￿]*|[@:$?][\w$]*)/.exec(sql.slice(i));
		if (word && (word[0].length > 1 || /[A-Za-z_?\u0080-￿]/.test(word[0]))) {
			push('word', word[0]);
			i += word[0].length;
			continue;
		}
		const op = /^(?:::|<=>|<>|!=|<=|>=|\|\||->>|->|=>|[-+*/%=<>!~^&|.,;()])/.exec(sql.slice(i));
		if (op) { push(op[0] === '(' || op[0] === ')' || op[0] === ',' || op[0] === ';' || op[0] === '.' ? op[0] : 'op', op[0]); i += op[0].length; continue; }
		push('op', c);
		i++;
	}
	return tokens;
}

// Multi-word clauses are matched greedily before single words.
const CLAUSES = [
	'INSERT INTO', 'DELETE FROM', 'GROUP BY', 'ORDER BY', 'PARTITION BY', 'UNION ALL', 'UNION DISTINCT',
	'LEFT OUTER JOIN', 'RIGHT OUTER JOIN', 'FULL OUTER JOIN', 'LEFT JOIN', 'RIGHT JOIN', 'FULL JOIN',
	'INNER JOIN', 'CROSS JOIN', 'NATURAL JOIN', 'CROSS APPLY', 'OUTER APPLY', 'ON CONFLICT', 'ON DUPLICATE KEY UPDATE',
	'SELECT DISTINCT', 'INSERT', 'SELECT', 'FROM', 'WHERE', 'HAVING', 'LIMIT', 'OFFSET', 'FETCH', 'UNION', 'INTERSECT', 'EXCEPT',
	'VALUES', 'UPDATE', 'SET', 'JOIN', 'WITH', 'RETURNING', 'WINDOW', 'QUALIFY', 'MERGE', 'WHEN MATCHED', 'WHEN NOT MATCHED',
];

const KEYWORDS = new Set(`
ADD ALL ALTER AND ANY AS ASC BETWEEN BY CASCADE CASE CAST CHECK COLLATE COLUMN CONSTRAINT CREATE CROSS CURRENT_DATE
CURRENT_TIME CURRENT_TIMESTAMP DATABASE DEFAULT DELETE DESC DISTINCT DROP ELSE END EXCEPT EXISTS FALSE FETCH FIRST FOR
FOREIGN FROM FULL GROUP HAVING IF ILIKE IN INDEX INNER INSERT INTERSECT INTERVAL INTO IS JOIN KEY LATERAL LEFT LIKE LIMIT
MATCHED MERGE NATURAL NEXT NOT NULL NULLS OFFSET ON ONLY OR ORDER OUTER OVER PARTITION PRIMARY RECURSIVE REFERENCES
REPLACE RETURNING RIGHT ROW ROWS SELECT SET TABLE THEN TO TOP TRUE TRUNCATE UNION UNIQUE UPDATE USING VALUES VIEW WHEN
WHERE WINDOW WITH APPLY CONFLICT DO NOTHING DUPLICATE QUALIFY ASC DESC IGNORE TEMPORARY TEMP VIEW BEGIN COMMIT ROLLBACK
`.trim().split(/\s+/));

const NEWLINE_LOGIC = new Set(['AND', 'OR']);

function matchClause(tokens, i) {
	for (const clause of CLAUSES) {
		const parts = clause.split(' ');
		let ok = true;
		for (let k = 0; k < parts.length; k++) {
			const t = tokens[i + k];
			if (!t || t.type !== 'word' || t.value.toUpperCase() !== parts[k]) { ok = false; break; }
		}
		if (ok) return parts.length;
	}
	return 0;
}

function caseWord(value, mode) {
	if (mode === 'upper') return value.toUpperCase();
	if (mode === 'lower') return value.toLowerCase();
	return value;
}

// Decide whether a space is needed between two adjacent tokens in output.
function needsSpace(prev, cur, before) {
	if (!prev) return false;
	// Unary sign: "= -1", "(-1", ", +2", "THEN -1".
	if ((prev.value === '-' || prev.value === '+') && (!before || before.type === 'op' || before.type === '(' || before.type === ','
		|| (before.type === 'word' && KEYWORDS.has(before.value.toUpperCase())))) return false;
	if (cur.type === ',' || cur.type === ';' || cur.type === ')' || cur.type === '.') return false;
	if (prev.type === '(' || prev.type === '.') return false;
	if (cur.type === '(') {
		// Function call: no space after a non-keyword word (COUNT(, my_fn().
		if (prev.type === 'word' && !KEYWORDS.has(prev.value.toUpperCase())) return false;
		if (prev.type === 'ident') return false;
	}
	if (prev.value === '::' || cur.value === '::') return false;
	return true;
}

export function formatSql(sql, { indent = '  ', keywordCase = 'upper' } = {}) {
	const tokens = tokenize(sql);
	const lines = [];
	let line = '';
	let depth = 0; // indentation level for clauses
	const stack = []; // per open paren: { subquery, savedDepth }
	let clause = ''; // current major clause
	let prev = null;
	let before = null; // token before prev, for unary sign detection
	let caseDepth = 0;

	const newline = (level = depth) => {
		if (line.trim()) lines.push(line.trimEnd());
		line = indent.repeat(Math.max(0, level));
		prev = null;
		before = null;
	};
	const write = (token, text) => {
		if (needsSpace(prev, token, before) && line.trim()) line += ' ';
		line += text;
		before = prev;
		prev = token;
	};

	for (let i = 0; i < tokens.length; i++) {
		const t = tokens[i];
		const upper = t.type === 'word' ? t.value.toUpperCase() : '';
		const inParenList = stack.length && !stack[stack.length - 1].subquery;

		if (t.type === 'line-comment') { write(t, t.value); newline(); continue; }
		if (t.type === 'block-comment') { write(t, t.value); continue; }

		if (t.type === 'word' && !inParenList) {
			// "ON CONFLICT ... DO UPDATE SET": keep DO UPDATE together.
			const afterDo = i > 0 && tokens[i - 1].type === 'word' && tokens[i - 1].value.toUpperCase() === 'DO';
			const len = afterDo ? 0 : matchClause(tokens, i);
			if (len) {
				const words = tokens.slice(i, i + len).map((w) => caseWord(w.value, keywordCase)).join(' ');
				const key = words.toUpperCase();
				newline(depth);
				write({ type: 'word', value: words }, words);
				clause = key;
				i += len - 1;
				// Clause body goes on the next line, one level deeper, for list-like clauses.
				if (/^(SELECT|SELECT DISTINCT|GROUP BY|ORDER BY|SET|PARTITION BY)$/.test(key)) newline(depth + 1);
				continue;
			}
		}
		if (t.type === 'word' && !inParenList && (upper === 'AND' || upper === 'OR') && NEWLINE_LOGIC.has(upper)) {
			// Keep BETWEEN x AND y together.
			const lookback = tokens.slice(Math.max(0, i - 4), i).map((x) => (x.type === 'word' ? x.value.toUpperCase() : ''));
			if (!(upper === 'AND' && lookback.includes('BETWEEN') && !lookback.slice(lookback.lastIndexOf('BETWEEN')).includes('AND'))) {
				newline(depth + 1);
				write(t, caseWord(t.value, keywordCase));
				continue;
			}
		}
		if (t.type === 'word' && (upper === 'ON' || upper === 'USING') && !inParenList && /JOIN|APPLY/.test(clause)) {
			newline(depth + 1);
			write(t, caseWord(t.value, keywordCase));
			continue;
		}
		if (t.type === 'word' && upper === 'CASE') {
			caseDepth++;
			write(t, caseWord(t.value, keywordCase));
			continue;
		}
		if (t.type === 'word' && caseDepth && (upper === 'WHEN' || upper === 'ELSE')) {
			newline(depth + 1 + caseDepth);
			write(t, caseWord(t.value, keywordCase));
			continue;
		}
		if (t.type === 'word' && caseDepth && upper === 'END') {
			newline(depth + caseDepth);
			caseDepth--;
			write(t, caseWord(t.value, keywordCase));
			continue;
		}
		if (t.type === '(') {
			const next = tokens[i + 1];
			const subquery = !!next && next.type === 'word' && /^(SELECT|WITH)$/i.test(next.value);
			write(t, '(');
			stack.push({ subquery, savedDepth: depth, savedClause: clause });
			if (subquery) depth += 1;
			continue;
		}
		if (t.type === ')') {
			const frame = stack.pop();
			if (frame && frame.subquery) {
				depth = frame.savedDepth;
				clause = frame.savedClause;
				newline(depth);
			}
			write(t, ')');
			continue;
		}
		if (t.type === ',') {
			write(t, ',');
			if (!inParenList && /^(SELECT|SELECT DISTINCT|GROUP BY|ORDER BY|SET|PARTITION BY|VALUES|WITH|FROM)$/.test(clause)) {
				newline(depth + 1);
			}
			continue;
		}
		if (t.type === ';') {
			write(t, ';');
			newline(0);
			lines.push('');
			depth = 0;
			stack.length = 0;
			clause = '';
			caseDepth = 0;
			continue;
		}
		const text = t.type === 'word' && KEYWORDS.has(upper) ? caseWord(t.value, keywordCase) : t.value;
		write(t, text);
	}
	if (line.trim()) lines.push(line.trimEnd());
	while (lines.length && lines[lines.length - 1] === '') lines.pop();
	return lines.join('\n');
}

export function minifySql(sql, { keywordCase = 'keep' } = {}) {
	const tokens = tokenize(sql).filter((t) => t.type !== 'line-comment' && t.type !== 'block-comment');
	let out = '';
	let prev = null;
	for (const t of tokens) {
		const upper = t.type === 'word' ? t.value.toUpperCase() : '';
		const text = t.type === 'word' && KEYWORDS.has(upper) ? caseWord(t.value, keywordCase) : t.value;
		const wordish = (x) => x && (x.type === 'word' || x.type === 'number' || x.type === 'string' || x.type === 'ident');
		// Only keep a space where two word-like tokens or two operators would merge.
		if (prev && ((wordish(prev) && wordish(t)) || (prev.type === ')' && wordish(t)) || (prev.type === 'op' && t.type === 'op'))) out += ' ';
		out += text;
		prev = t;
	}
	return out;
}
