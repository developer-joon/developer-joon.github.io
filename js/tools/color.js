import { $, el, copyText, store, setStatus, debounce } from './devplus-common.js';
import {
	parseColor, toHex, formatRgb, formatHsl, formatOklch, contrast, formatRatio,
	LEVELS, suggestLightness, ColorError,
} from './color-core.js';

const saved = store('color');
const sides = {
	fg: { text: $('#color-fg'), picker: $('#color-fg-picker'), formats: $('#color-fg-formats'), note: $('#color-fg-note'), fallback: '#777777' },
	bg: { text: $('#color-bg'), picker: $('#color-bg-picker'), formats: $('#color-bg-formats'), note: $('#color-bg-note'), fallback: '#ffffff' },
};
const status = $('#color-status');
const ratioOut = $('#color-ratio');
const levelsBody = $('#color-levels tbody');
const preview = $('#color-preview');
const suggestions = $('#color-suggest');

for (const [key, side] of Object.entries(sides)) {
	side.text.value = saved.get(key, side.fallback);
}

function read(side) {
	try {
		const parsed = parseColor(side.text.value);
		side.text.removeAttribute('aria-invalid');
		return parsed;
	} catch (err) {
		side.text.setAttribute('aria-invalid', 'true');
		throw err;
	}
}

function renderFormats(side, parsed) {
	side.formats.replaceChildren();
	const rows = [['HEX', toHex(parsed.rgb)], ['RGB', formatRgb(parsed.rgb)], ['HSL', formatHsl(parsed.rgb)], ['OKLCH', formatOklch(parsed.rgb)]];
	for (const [name, value] of rows) {
		const button = el('button', { type: 'button', class: 'tool-btn tool-btn--ghost color-copy', text: '복사' });
		button.addEventListener('click', () => copyText(value, button));
		side.formats.append(el('tr', {}, [el('th', { scope: 'row', text: name }), el('td', { class: 'devplus-mono', text: value }), el('td', {}, [button])]));
	}
	side.picker.value = toHex(parsed.rgb);
	side.note.textContent = parsed.outOfGamut ? '입력한 OKLCH 색은 sRGB 범위를 벗어나서, 같은 명도·색상에서 채도를 줄여 가장 가까운 sRGB 색으로 바꿨습니다.' : '';
}

function render() {
	let fg;
	let bg;
	try {
		fg = read(sides.fg);
		bg = read(sides.bg);
	} catch (err) {
		setStatus(status, err instanceof ColorError ? err.message : String(err), true);
		return;
	}
	saved.set('fg', sides.fg.text.value.trim());
	saved.set('bg', sides.bg.text.value.trim());
	setStatus(status, '');
	renderFormats(sides.fg, fg);
	renderFormats(sides.bg, bg);

	// Evaluate contrast on the 8-bit colors that will actually be rendered.
	const fgRgb = parseColor(toHex(fg.rgb)).rgb;
	const bgRgb = parseColor(toHex(bg.rgb)).rgb;
	const ratio = contrast(fgRgb, bgRgb);
	ratioOut.textContent = formatRatio(ratio);

	levelsBody.replaceChildren();
	for (const level of LEVELS) {
		const pass = ratio >= level.min;
		levelsBody.append(el('tr', {}, [
			el('td', { text: level.label }),
			el('td', { text: `${level.min}:1 이상` }),
			el('td', { class: pass ? 'color-pass' : 'color-fail', text: pass ? '통과' : '미달' }),
		]));
	}

	preview.style.color = toHex(fgRgb);
	preview.style.backgroundColor = toHex(bgRgb);

	suggestions.replaceChildren();
	for (const target of [4.5, 7]) {
		const name = target === 4.5 ? 'AA 일반 텍스트(4.5:1)' : 'AAA 일반 텍스트(7:1)';
		if (ratio >= target) {
			suggestions.append(el('li', { text: `${name}: 이미 통과합니다.` }));
			continue;
		}
		const s = suggestLightness(fgRgb, bgRgb, target);
		if (!s) {
			suggestions.append(el('li', { text: `${name}: 같은 색상·채도로는 명도를 바꿔도 이 배경에서 통과할 수 없습니다. 배경색을 바꿔 보세요.` }));
			continue;
		}
		const hex = toHex(s.rgb);
		const apply = el('button', { type: 'button', class: 'tool-btn tool-btn--ghost color-copy', text: '적용' });
		apply.addEventListener('click', () => { sides.fg.text.value = hex; render(); });
		const swatch = el('span', { class: 'color-swatch', 'aria-hidden': 'true' });
		swatch.style.backgroundColor = hex;
		suggestions.append(el('li', {}, [
			`${name}: 텍스트 색을 `, swatch, el('code', { text: hex }),
			`(HSL 명도 ${s.delta > 0 ? '+' : ''}${s.delta.toFixed(1)}%p)로 바꾸면 ${formatRatio(s.ratio)} `, apply,
		]));
	}
}

const update = debounce(render, 150);
for (const side of Object.values(sides)) {
	side.text.addEventListener('input', update);
	side.picker.addEventListener('input', () => { side.text.value = side.picker.value; render(); });
}
$('#color-swap').addEventListener('click', () => {
	[sides.fg.text.value, sides.bg.text.value] = [sides.bg.text.value, sides.fg.text.value];
	render();
});
render();
