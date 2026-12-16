// AI 글 다듬기: WebLLM으로 작은 언어 모델을 브라우저에서 돌려 글을 고치고, 번역하고, 요약한다.
// 입력한 글과 결과는 어떤 서버로도 보내지 않는다. 네트워크는 라이브러리와 모델 파일을 받을 때만 쓴다.
import { createLlmPanel } from './ai-llm-common.js';
import { MODES, buildMessages, cleanOutput } from './ai-writer-prompts.js';

const MAX_CHARS = 1500;
const $ = (id) => document.getElementById(id);
const els = {
	llm: $('aw-llm'),
	modes: $('aw-modes'),
	input: $('aw-input'),
	count: $('aw-count'),
	run: $('aw-run'),
	stop: $('aw-stop'),
	output: $('aw-output'),
	copy: $('aw-copy'),
	stats: $('aw-stats'),
	error: $('aw-error')
};

let generating = false;
let result = '';
let panel = null;

function showError(text) {
	els.error.textContent = text || '';
	els.error.hidden = !text;
}

function updateButtons() {
	const len = els.input.value.trim().length;
	els.run.disabled = !panel || !panel.isReady() || generating || len === 0 || len > MAX_CHARS;
	els.stop.disabled = !generating;
	els.copy.disabled = generating || !result;
}

function updateCount() {
	const len = els.input.value.length;
	els.count.textContent = len.toLocaleString() + ' / ' + MAX_CHARS.toLocaleString() + '자';
	els.count.classList.toggle('tool-error', len > MAX_CHARS);
	updateButtons();
}

function renderModes() {
	MODES.forEach((m, i) => {
		const label = document.createElement('label');
		label.className = 'aw-mode';
		const radio = document.createElement('input');
		radio.type = 'radio';
		radio.name = 'aw-mode';
		radio.value = m.id;
		if (i === 0) radio.checked = true;
		const span = document.createElement('span');
		span.textContent = m.label;
		label.append(radio, span);
		els.modes.appendChild(label);
	});
}

function selectedMode() {
	const checked = els.modes.querySelector('input:checked');
	return MODES.find((m) => checked && m.id === checked.value) || MODES[0];
}

async function run() {
	const text = els.input.value.trim();
	const engine = panel.engine();
	if (!text || !engine || !panel.isReady() || generating) return;
	showError('');
	generating = true;
	result = '';
	els.output.textContent = '…';
	els.stats.textContent = '';
	panel.setBusy(true);
	updateButtons();

	let usage = null;
	try {
		// 이전 요청의 대화 기록이 섞이지 않도록 매번 시스템+사용자 메시지 두 개만 보낸다.
		const chunks = await engine.chat.completions.create({
			messages: buildMessages(selectedMode(), text),
			temperature: 0.3,
			stream: true,
			stream_options: { include_usage: true }
		});
		for await (const chunk of chunks) {
			const delta = chunk.choices && chunk.choices[0] && chunk.choices[0].delta ? chunk.choices[0].delta.content : '';
			if (delta) {
				result += delta;
				els.output.textContent = result;
			}
			if (chunk.usage) usage = chunk.usage;
		}
	} catch (e) {
		showError('생성 중 오류: ' + (e && e.message ? e.message : e) + ' — 글이 길면 나눠서 넣어 보세요.');
	} finally {
		generating = false;
		result = cleanOutput(result);
		els.output.textContent = result || '(결과를 받지 못했습니다)';
		if (usage) {
			let s = '생성 ' + usage.completion_tokens + '토큰';
			if (usage.extra && usage.extra.decode_tokens_per_s) s += ' · ' + usage.extra.decode_tokens_per_s.toFixed(1) + ' tok/s';
			els.stats.textContent = s;
		}
		panel.setBusy(false);
		updateButtons();
	}
}

async function copy() {
	if (!result) return;
	try {
		await navigator.clipboard.writeText(result);
		els.stats.textContent = '복사했습니다.';
	} catch (e) {
		showError('클립보드에 복사하지 못했습니다. 결과를 직접 선택해 복사해 주세요.');
	}
}

panel = createLlmPanel(els.llm, { onChange: updateButtons, name: 'aw-model' });
renderModes();
els.input.addEventListener('input', updateCount);
els.run.addEventListener('click', run);
els.stop.addEventListener('click', () => {
	const engine = panel.engine();
	if (engine && generating) engine.interruptGenerate();
});
els.copy.addEventListener('click', copy);
updateCount();
