// Safe expression evaluator for the calculator. No eval/Function:
// tokenizer + recursive descent parser that computes while parsing.
//
// Grammar (lowest to highest precedence):
//   expr    := term (('+' | '-') term)*
//   term    := unary (('*' | '/') unary | implicit-multiplication)*
//   unary   := ('+' | '-') unary | power
//   power   := postfix ('^' unary)?          right associative, -2^2 = -4
//   postfix := primary ('!' | '%')*
//   primary := number | constant | func primary | '(' expr ')'
// Missing closing parentheses at the end are closed automatically.

export class CalcError extends Error {}

const FUNCS = ['asin', 'acos', 'atan', 'sin', 'cos', 'tan', 'sqrt', 'log', 'ln'];
const CONSTS = { 'π': Math.PI, pi: Math.PI, e: Math.E };
const SYMBOLS = { '×': '*', '÷': '/', '−': '-', '√': 'sqrt', '²': '^2' };

export function tokenize(src) {
	const s = String(src).replace(/[×÷−√²]/g, (c) => SYMBOLS[c]);
	const tokens = [];
	let i = 0;
	while (i < s.length) {
		const c = s[i];
		if (c === ' ') { i++; continue; }
		const num = /^(\d+\.?\d*|\.\d+)(e[+-]?\d+)?/i.exec(s.slice(i));
		if (num) {
			tokens.push({ type: 'num', value: parseFloat(num[0]) });
			i += num[0].length;
			continue;
		}
		const word = /^(π|[a-z]+)/i.exec(s.slice(i));
		if (word) {
			const w = word[0].toLowerCase();
			if (FUNCS.includes(w)) tokens.push({ type: 'func', value: w });
			else if (w in CONSTS) tokens.push({ type: 'num', value: CONSTS[w], constant: true });
			else throw new CalcError('알 수 없는 이름: ' + word[0]);
			i += word[0].length;
			continue;
		}
		if ('+-*/^()!%'.includes(c)) {
			tokens.push({ type: 'op', value: c });
			i++;
			continue;
		}
		throw new CalcError('알 수 없는 문자: ' + c);
	}
	return tokens;
}

function factorial(n) {
	if (!Number.isInteger(n) || n < 0) throw new CalcError('n!은 0 이상의 정수만 가능합니다');
	if (n > 170) throw new CalcError('결과가 너무 큽니다');
	let r = 1;
	for (let k = 2; k <= n; k++) r *= k;
	return r;
}

function applyFunc(name, x, angle) {
	const toRad = angle === 'deg' ? Math.PI / 180 : 1;
	let r;
	switch (name) {
		case 'sin': r = Math.sin(x * toRad); break;
		case 'cos': r = Math.cos(x * toRad); break;
		case 'tan':
			if (angle === 'deg' && Math.abs(x % 180) === 90) throw new CalcError('tan 값이 정의되지 않습니다');
			r = Math.tan(x * toRad);
			break;
		case 'asin': r = Math.asin(x) / toRad; break;
		case 'acos': r = Math.acos(x) / toRad; break;
		case 'atan': r = Math.atan(x) / toRad; break;
		case 'sqrt': r = Math.sqrt(x); break;
		case 'log': r = Math.log10(x); break;
		case 'ln': r = Math.log(x); break;
	}
	if (Number.isNaN(r)) throw new CalcError(name + ' 정의역을 벗어났습니다');
	// sin(180°) etc. come out as ~1e-16; treat as exact zero.
	if (['sin', 'cos', 'tan'].includes(name) && Math.abs(r) < 1e-14) r = 0;
	return r;
}

export function evaluate(src, options = {}) {
	const angle = options.angle === 'rad' ? 'rad' : 'deg';
	const tokens = tokenize(src);
	if (tokens.length === 0) throw new CalcError('수식을 입력하세요');
	let pos = 0;
	const peek = () => tokens[pos];
	const isOp = (v) => peek() && peek().type === 'op' && peek().value === v;

	function expr() {
		let v = term();
		while (isOp('+') || isOp('-')) {
			const op = tokens[pos++].value;
			const r = term();
			v = op === '+' ? v + r : v - r;
		}
		return v;
	}

	function term() {
		let v = unary();
		for (;;) {
			if (isOp('*') || isOp('/')) {
				const op = tokens[pos++].value;
				const r = unary();
				if (op === '/' && r === 0) throw new CalcError('0으로 나눌 수 없습니다');
				v = op === '*' ? v * r : v / r;
			} else if (peek() && (peek().type === 'func' || isOp('(') || peek().constant)) {
				// implicit multiplication: 2π, 3(4+1), (1+2)(3+4), 2sin(30)
				v *= unary();
			} else {
				return v;
			}
		}
	}

	function unary() {
		if (isOp('-')) { pos++; return -unary(); }
		if (isOp('+')) { pos++; return unary(); }
		return power();
	}

	function power() {
		const base = postfix();
		if (isOp('^')) {
			pos++;
			const exp = unary();
			const r = Math.pow(base, exp);
			if (Number.isNaN(r)) throw new CalcError('거듭제곱을 계산할 수 없습니다');
			return r;
		}
		return base;
	}

	function postfix() {
		let v = primary();
		while (isOp('!') || isOp('%')) {
			v = tokens[pos++].value === '!' ? factorial(v) : v / 100;
		}
		return v;
	}

	function primary() {
		const t = peek();
		if (!t) throw new CalcError('수식이 완성되지 않았습니다');
		if (t.type === 'num') { pos++; return t.value; }
		if (t.type === 'func') { pos++; return applyFunc(t.value, postfix(), angle); }
		if (isOp('(')) {
			pos++;
			const v = expr();
			if (isOp(')')) pos++;
			else if (peek()) throw new CalcError('괄호가 맞지 않습니다');
			return v;
		}
		throw new CalcError(t.value === ')' ? '괄호가 맞지 않습니다' : '연산자 위치가 잘못되었습니다: ' + t.value);
	}

	const result = expr();
	if (pos < tokens.length) throw new CalcError(isOp(')') ? '괄호가 맞지 않습니다' : '수식을 해석할 수 없습니다');
	if (!Number.isFinite(result)) throw new CalcError('결과가 너무 크거나 정의되지 않습니다');
	return result;
}

// Round to 12 significant digits so 0.1+0.2 shows 0.3. Returns a plain
// string the tokenizer can read back (no thousands separators).
export function formatNumber(n) {
	if (n === 0) return '0';
	const rounded = Number(n.toPrecision(12));
	const abs = Math.abs(rounded);
	if (abs >= 1e15 || abs < 1e-9) {
		return rounded.toExponential(11).replace(/\.?0+e/, 'e');
	}
	return String(rounded);
}
