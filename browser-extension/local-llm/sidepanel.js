// Bread Lab 로컬 LLM 사이드 패널. 사이트 도구(/tools/local-llm/)의 로직을 확장 프로그램용으로 옮긴 것.
// 대화 내용은 어떤 서버로도 보내지 않는다. 네트워크는 모델 파일(Hugging Face)과 모델 실행 코드(GitHub)를 받을 때만 쓴다.
import { grabPageText, insertIntoTarget } from './page-text.js';
import { TASKS, MAX_INPUT_CHARS } from './prompts.js';

// size: 가중치 파일 합계(반올림). VRAM은 WebLLM model_list의 vram_required_MB를 읽는다.
const MODELS = [
	{ base: 'Qwen2.5-0.5B-Instruct', name: 'Qwen2.5 0.5B Instruct', size: '약 280MB', ko: '한국어 가능(단순한 답)', license: 'Apache 2.0' },
	{ base: 'Qwen2.5-1.5B-Instruct', name: 'Qwen2.5 1.5B Instruct', size: '약 870MB', ko: '한국어 양호 · 추천', license: 'Apache 2.0' },
	{ base: 'Qwen2.5-3B-Instruct', name: 'Qwen2.5 3B Instruct', size: '약 1.7GB', ko: '한국어 가장 나음', license: 'Qwen Research License(비상업)' },
	{ base: 'Llama-3.2-1B-Instruct', name: 'Llama 3.2 1B Instruct', size: '약 700MB', ko: '한국어 약함', license: 'Llama 3.2 Community License' },
	{ base: 'Llama-3.2-3B-Instruct', name: 'Llama 3.2 3B Instruct', size: '약 1.8GB', ko: '한국어 보통', license: 'Llama 3.2 Community License' },
	{ base: 'gemma-2-2b-it', name: 'Gemma 2 2B IT', size: '약 1.5GB', ko: '한국어 보통(영어 중심)', license: 'Gemma Terms of Use' },
	{ base: 'Phi-3.5-mini-instruct', name: 'Phi-3.5 mini Instruct', size: '약 2.2GB', ko: '한국어 약함(영어 중심)', license: 'MIT' }
];

const $ = (id) => document.getElementById(id);
const els = {
	gpu: $('llm-gpu'),
	models: $('llm-models'),
	load: $('llm-load'),
	progress: $('llm-progress'),
	progressText: $('llm-progress-text'),
	loaded: $('llm-loaded'),
	storage: $('llm-storage'),
	system: $('llm-system'),
	temp: $('llm-temp'),
	tempValue: $('llm-temp-value'),
	log: $('llm-log'),
	input: $('llm-input'),
	send: $('llm-send'),
	stop: $('llm-stop'),
	clear: $('llm-clear'),
	page: $('llm-page'),
	question: $('llm-question'),
	ask: $('llm-ask'),
	stats: $('llm-stats'),
	notice: $('llm-notice'),
	error: $('llm-error')
};

let webllm = null;
let engine = null;
let loadedId = null;
let useF16 = false;
let loading = false;
let generating = false;
let messages = [];
let pendingPrompt = null;
let lastPendingAt = 0;
const rows = [];

function modelId(m) {
	return m.base + (useF16 ? '-q4f16_1-MLC' : '-q4f32_1-MLC');
}

function selectedModel() {
	const checked = els.models.querySelector('input[name="llm-model"]:checked');
	return checked ? MODELS[Number(checked.value)] : null;
}

function showError(text) {
	els.error.textContent = text || '';
	els.error.hidden = !text;
}

function showNotice(text) {
	els.notice.textContent = text || '';
	els.notice.hidden = !text;
}

function updateButtons() {
	els.load.disabled = !webllm || loading || generating;
	els.send.disabled = !loadedId || loading || generating;
	els.page.disabled = !webllm || loading || generating;
	els.ask.disabled = !webllm || loading || generating;
	els.stop.disabled = !generating;
	els.clear.disabled = generating;
	rows.forEach((r) => { r.del.disabled = loading || generating; });
}

function formatBytes(n) {
	if (!n && n !== 0) return '-';
	if (n >= 1e9) return (n / 1e9).toFixed(2) + 'GB';
	if (n >= 1e6) return (n / 1e6).toFixed(0) + 'MB';
	return (n / 1e3).toFixed(0) + 'KB';
}

// ---- 모델 목록 ----

function renderModels(selectedIndex) {
	els.models.textContent = '';
	rows.length = 0;
	MODELS.forEach((m, i) => {
		const label = document.createElement('label');
		label.className = 'llm-model';

		const radio = document.createElement('input');
		radio.type = 'radio';
		radio.name = 'llm-model';
		radio.value = String(i);
		radio.checked = i === selectedIndex;
		radio.addEventListener('change', () => {
			chrome.storage.local.set({ modelIndex: i }).catch(() => {});
		});

		const body = document.createElement('span');
		body.className = 'llm-model__body';

		const title = document.createElement('strong');
		title.textContent = m.name;
		const badge = document.createElement('span');
		badge.className = 'llm-badge';
		badge.textContent = '캐시됨';
		badge.hidden = true;
		title.appendChild(badge);

		const meta = document.createElement('span');
		meta.className = 'llm-model__meta';
		meta.textContent = '다운로드 ' + m.size;

		const ko = document.createElement('span');
		ko.className = 'llm-model__meta';
		ko.textContent = m.ko;

		const lic = document.createElement('span');
		lic.className = 'llm-model__meta llm-model__license';
		lic.textContent = '라이선스: ' + m.license;

		body.append(title, meta, ko, lic);

		const del = document.createElement('button');
		del.type = 'button';
		del.className = 'btn btn--ghost llm-model__delete';
		del.textContent = '캐시 삭제';
		del.hidden = true;
		del.addEventListener('click', (e) => {
			e.preventDefault();
			removeFromCache(m);
		});

		label.append(radio, body, del);
		els.models.appendChild(label);
		rows.push({ model: m, meta, badge, del, cached: false });
	});
}

function fillVram() {
	rows.forEach((r) => {
		const rec = webllm.prebuiltAppConfig.model_list.find((x) => x.model_id === modelId(r.model));
		let text = '다운로드 ' + r.model.size;
		if (rec && rec.vram_required_MB) text += ' · GPU 메모리 약 ' + (rec.vram_required_MB / 1024).toFixed(1) + 'GB';
		r.meta.textContent = text;
	});
}

async function refreshCache() {
	if (!webllm) return;
	for (const r of rows) {
		let cached = false;
		try {
			cached = await webllm.hasModelInCache(modelId(r.model));
		} catch (e) {
			cached = false;
		}
		r.cached = cached;
		r.badge.hidden = !cached;
		r.del.hidden = !cached;
	}
	updateStorage();
}

async function updateStorage() {
	if (!navigator.storage || !navigator.storage.estimate) return;
	try {
		const est = await navigator.storage.estimate();
		els.storage.textContent = '확장 프로그램 저장 공간: 약 ' + formatBytes(est.usage) + ' / 한도 약 ' + formatBytes(est.quota);
	} catch (e) {
		els.storage.textContent = '';
	}
}

async function removeFromCache(m) {
	const id = modelId(m);
	if (!window.confirm(m.name + ' 모델 파일을 삭제할까요? 다시 쓰려면 새로 내려받아야 합니다.')) return;
	showError('');
	try {
		if (engine && loadedId === id) {
			await engine.unload();
			loadedId = null;
			els.loaded.textContent = '(불러온 모델 없음)';
		}
		await webllm.deleteModelAllInfoInCache(id);
	} catch (e) {
		showError('삭제 중 오류: ' + (e && e.message ? e.message : e));
	}
	updateButtons();
	refreshCache();
}

// ---- 엔진 ----

function onProgress(report) {
	els.progress.hidden = false;
	els.progress.value = Math.round((report.progress || 0) * 100);
	els.progressText.textContent = report.text || '';
}

function resetEngine(reason) {
	try {
		if (engine && engine.worker) engine.worker.terminate();
	} catch (e) { /* ignore */ }
	engine = null;
	loadedId = null;
	loading = false;
	generating = false;
	els.loaded.textContent = '(불러온 모델 없음)';
	showError(reason);
	updateButtons();
}

function createEngine() {
	const config = { initProgressCallback: onProgress };
	let worker;
	try {
		worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
	} catch (e) {
		return new webllm.MLCEngine(config);
	}
	worker.addEventListener('error', () => {
		resetEngine('워커에서 오류가 났습니다. 네트워크 상태를 확인하고 다시 시도해 주세요. 반복되면 더 작은 모델을 고르세요.');
	});
	return new webllm.WebWorkerMLCEngine(worker, config);
}

async function loadSelected() {
	const m = selectedModel();
	if (!m || !webllm) return;
	const id = modelId(m);
	if (loadedId === id) {
		els.progressText.textContent = '이미 불러온 모델입니다.';
		return;
	}
	showError('');
	loading = true;
	updateButtons();
	els.progress.hidden = false;
	els.progress.value = 0;
	els.progressText.textContent = '준비 중…';
	try {
		if (!engine) engine = createEngine();
		await engine.reload(id);
		loadedId = id;
		els.loaded.textContent = '(' + m.name + ')';
		els.progressText.textContent = '준비 완료.';
	} catch (e) {
		loadedId = null;
		els.loaded.textContent = '(불러온 모델 없음)';
		showError('모델을 불러오지 못했습니다: ' + (e && e.message ? e.message : e) + ' — GPU 메모리가 부족하면 더 작은 모델을 고르세요.');
	} finally {
		loading = false;
		updateButtons();
		refreshCache();
	}
	if (loadedId && pendingPrompt) {
		const p = pendingPrompt;
		pendingPrompt = null;
		showNotice(p.notice || '');
		sendText(p.text, p);
	}
}

// ---- 대화 ----

function appendMessage(role, text) {
	const div = document.createElement('div');
	div.className = 'llm-msg llm-msg--' + role;
	const who = document.createElement('span');
	who.className = 'llm-msg__who';
	who.textContent = role === 'user' ? '나' : '모델';
	const body = document.createElement('div');
	body.className = 'llm-msg__body';
	body.textContent = text;
	div.append(who, body);
	els.log.appendChild(div);
	els.log.scrollTop = els.log.scrollHeight;
	return body;
}

function buildRequestMessages(systemOverride) {
	const system = systemOverride || els.system.value.trim();
	return system ? [{ role: 'system', content: system }].concat(messages) : messages.slice();
}

// opts.fresh: 페이지·선택 글에서 온 작업은 이전 대화를 비우고 보낸다(4k 컨텍스트를 넘지 않게).
// opts.label: 대화창에 보여 줄 짧은 표시(긴 본문을 다시 찍지 않기 위해).
// opts.system: 작업 전용 시스템 프롬프트(prompts.js).
// opts.insert: 결과를 원래 입력 칸에 넣거나 복사하는 버튼을 붙인다. opts.target = { tabId, frameId, editable }
async function sendText(text, opts) {
	opts = opts || {};
	if (!text || !engine || !loadedId || generating || loading) return;
	showError('');
	if (opts.fresh) {
		// 엔진 resetChat은 생성 요청과 겹칠 수 있어 부르지 않는다. 앞선 대화와 이어지지 않으면 WebLLM이 알아서 새로 시작한다.
		messages = [];
		els.log.textContent = '';
		els.stats.textContent = '';
	}
	messages.push({ role: 'user', content: text });
	appendMessage('user', opts.label || text);
	const bubble = appendMessage('assistant', '…');
	generating = true;
	updateButtons();

	let reply = '';
	let usage = null;
	try {
		const chunks = await engine.chat.completions.create({
			messages: buildRequestMessages(opts.system),
			temperature: Number(els.temp.value),
			stream: true,
			stream_options: { include_usage: true }
		});
		for await (const chunk of chunks) {
			const delta = chunk.choices && chunk.choices[0] && chunk.choices[0].delta ? chunk.choices[0].delta.content : '';
			if (delta) {
				reply += delta;
				bubble.textContent = reply;
				els.log.scrollTop = els.log.scrollHeight;
			}
			if (chunk.usage) usage = chunk.usage;
		}
	} catch (e) {
		showError('생성 중 오류: ' + (e && e.message ? e.message : e) + ' — 대화가 길어 컨텍스트를 넘었다면 "대화 지우기" 후 다시 시도하세요.');
	} finally {
		generating = false;
		if (reply) {
			messages.push({ role: 'assistant', content: reply });
			if (opts.insert) addResultActions(bubble, reply.trim(), opts.target);
		} else {
			messages.pop();
			bubble.textContent = '(응답을 받지 못했습니다)';
		}
		showStats(usage);
		updateButtons();
	}
}

// 다듬기·말투 바꾸기 결과 아래에 붙는 버튼. 넣기가 안 되면 복사로 대신한다.
function addResultActions(bubble, text, target) {
	const row = document.createElement('div');
	row.className = 'row';
	const status = document.createElement('span');
	status.className = 'muted small';

	if (target && target.editable && target.tabId) {
		const put = document.createElement('button');
		put.type = 'button';
		put.className = 'btn';
		put.textContent = '원래 자리에 넣기';
		put.addEventListener('click', async () => {
			try {
				const results = await chrome.scripting.executeScript({
					target: { tabId: target.tabId, frameIds: [target.frameId || 0] },
					func: insertIntoTarget,
					args: [text]
				});
				const ok = results && results[0] && results[0].result;
				status.textContent = ok ? '넣었습니다. 페이지에서 Ctrl+Z(⌘Z)로 되돌릴 수 있는 경우가 많습니다.' : '원래 입력 칸을 찾지 못했습니다. 복사해서 붙여 넣어 주세요.';
				if (ok) put.disabled = true;
			} catch (e) {
				status.textContent = '넣을 수 없습니다(페이지를 새로 고쳤거나 이동했을 수 있음). 복사해서 붙여 넣어 주세요.';
			}
		});
		row.appendChild(put);
	}

	const copy = document.createElement('button');
	copy.type = 'button';
	copy.className = 'btn btn--ghost';
	copy.textContent = '복사';
	copy.addEventListener('click', async () => {
		try {
			await navigator.clipboard.writeText(text);
			status.textContent = '복사했습니다.';
		} catch (e) {
			status.textContent = '복사하지 못했습니다. 답을 직접 선택해 복사해 주세요.';
		}
	});
	row.append(copy, status);
	bubble.parentNode.appendChild(row);
	els.log.scrollTop = els.log.scrollHeight;
}

function send() {
	const text = els.input.value.trim();
	if (!text || !loadedId || generating || loading) return;
	els.input.value = '';
	sendText(text, {});
}

function showStats(usage) {
	if (!usage) {
		els.stats.textContent = '';
		return;
	}
	let text = usage.completion_tokens + '토큰';
	if (usage.extra && usage.extra.decode_tokens_per_s) text += ' · ' + usage.extra.decode_tokens_per_s.toFixed(1) + ' tok/s';
	els.stats.textContent = text;
}

function clearChat() {
	messages = [];
	els.log.textContent = '';
	els.stats.textContent = '';
	if (engine && loadedId) engine.resetChat().catch(() => {});
}

// ---- 페이지·선택 텍스트에서 온 요청 ----

function truncate(text) {
	const clean = (text || '').trim();
	if (clean.length <= MAX_INPUT_CHARS) return { text: clean, cut: false, total: clean.length };
	return { text: clean.slice(0, MAX_INPUT_CHARS), cut: true, total: clean.length };
}

function cutNotice(t, what) {
	if (!t.cut) return '';
	return what + ' 전체 ' + t.total.toLocaleString() + '자 중 앞부분 ' + MAX_INPUT_CHARS.toLocaleString() + '자만 모델에 넣었습니다(모델 컨텍스트 4,096토큰 제한).';
}

// kind: prompts.js의 TASKS 키. extra: { title, question, target }
function runTask(kind, rawText, extra) {
	extra = extra || {};
	const task = TASKS[kind];
	const t = truncate(rawText);
	if (!task) return;
	if (!t.text) {
		showError(kind === 'page' || kind === 'ask' ? '이 페이지에서 읽을 글을 찾지 못했습니다.' : '보낼 글이 없습니다. 글을 선택하거나 입력 칸에 글이 있는지 확인하세요.');
		return;
	}
	let label;
	let notice;
	if (kind === 'ask') {
		label = '[페이지에 질문] ' + extra.question;
		notice = '페이지 본문 ' + t.text.length.toLocaleString() + '자를 넣었습니다' + (t.cut ? '(전체 ' + t.total.toLocaleString() + '자 중 앞부분, 모델 컨텍스트 4,096토큰 제한).' : '(본문 전체).');
	} else if (kind === 'page') {
		label = '[' + task.name + '] ' + (extra.title || '현재 페이지');
		notice = cutNotice(t, '페이지 본문');
	} else {
		label = '[' + task.name + '] ' + t.text.slice(0, 80) + (t.text.length > 80 ? '…' : '');
		notice = cutNotice(t, '선택한 글');
	}
	const opts = { label: label, fresh: true, system: task.system, insert: !!task.insert, target: extra.target, text: task.user(t.text, extra.question), notice: notice };

	if (loadedId && !loading && !generating) {
		showNotice(notice);
		sendText(opts.text, opts);
		return;
	}
	if (generating || loading) {
		showNotice('지금 다른 작업 중입니다. 끝난 뒤 다시 시도해 주세요.');
		return;
	}
	pendingPrompt = opts;
	const sel = selectedModel();
	const row = sel ? rows.find((r) => r.model === sel) : null;
	if (webllm && row && row.cached) {
		showNotice('캐시된 모델을 불러온 뒤 바로 보냅니다. ' + notice);
		loadSelected();
	} else {
		showNotice('모델을 고르고 불러오면 "' + task.name + '" 요청을 바로 보냅니다. ' + notice);
	}
}

function handlePending(p) {
	if (!p || !p.at || p.at <= lastPendingAt) return;
	lastPendingAt = p.at;
	chrome.storage.session.remove('pending').catch(() => {});
	if (p.kind === 'error-msg') {
		showError(p.text);
		return;
	}
	runTask(p.kind, p.text, { title: p.title, target: { tabId: p.tabId, frameId: p.frameId, editable: p.editable } });
}

async function readActiveTab() {
	const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
	if (!tab) throw new Error('활성 탭을 찾지 못했습니다');
	const results = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: grabPageText });
	return (results && results[0] && results[0].result) || { title: '', text: '' };
}

const NO_ACCESS = '이 탭의 글을 읽을 권한이 없습니다. 해당 페이지에서 툴바의 확장 프로그램 아이콘을 다시 눌러 패널을 열거나, 페이지를 우클릭해 "Bread Lab LLM → 이 페이지 요약"을 쓰세요. (chrome:// 페이지와 웹 스토어는 읽을 수 없습니다)';

async function summarizeActiveTab() {
	showError('');
	let r;
	try {
		r = await readActiveTab();
	} catch (e) {
		// activeTab 권한은 툴바 아이콘이나 우클릭 메뉴를 누른 탭에만 주어진다.
		showError(NO_ACCESS);
		return;
	}
	runTask('page', r.text, { title: r.title });
}

async function askActiveTab() {
	const question = els.question.value.trim();
	if (!question) {
		els.question.focus();
		return;
	}
	showError('');
	let r;
	try {
		r = await readActiveTab();
	} catch (e) {
		showError(NO_ACCESS);
		return;
	}
	els.question.value = '';
	runTask('ask', r.text, { question: question });
}

// ---- 초기화 ----

async function detectGpu() {
	if (!('gpu' in navigator)) {
		return { ok: false, reason: '이 브라우저에서 WebGPU를 쓸 수 없습니다.' };
	}
	try {
		const adapter = await navigator.gpu.requestAdapter();
		if (!adapter) {
			return { ok: false, reason: 'WebGPU 어댑터를 찾지 못했습니다(하드웨어 가속이 꺼져 있거나 GPU가 차단 목록에 있을 수 있음).' };
		}
		return { ok: true, f16: adapter.features.has('shader-f16') };
	} catch (e) {
		return { ok: false, reason: 'WebGPU 어댑터 요청 중 오류가 났습니다.' };
	}
}

async function init() {
	els.temp.addEventListener('input', () => { els.tempValue.textContent = Number(els.temp.value).toFixed(1); });
	els.load.addEventListener('click', loadSelected);
	els.send.addEventListener('click', send);
	els.stop.addEventListener('click', () => { if (engine && generating) engine.interruptGenerate(); });
	els.clear.addEventListener('click', clearChat);
	els.page.addEventListener('click', summarizeActiveTab);
	els.ask.addEventListener('click', askActiveTab);
	els.question.addEventListener('keydown', (e) => {
		if (e.key === 'Enter' && !e.isComposing) {
			e.preventDefault();
			askActiveTab();
		}
	});
	els.input.addEventListener('keydown', (e) => {
		if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
			e.preventDefault();
			send();
		}
	});

	let selectedIndex = 1;
	try {
		const saved = await chrome.storage.local.get('modelIndex');
		if (Number.isInteger(saved.modelIndex) && MODELS[saved.modelIndex]) selectedIndex = saved.modelIndex;
	} catch (e) { /* ignore */ }

	const gpu = await detectGpu();
	useF16 = !!gpu.f16;
	renderModels(selectedIndex);
	updateButtons();
	updateStorage();
	if (!gpu.ok) {
		els.gpu.className = 'llm-gpu llm-gpu--bad';
		els.gpu.textContent = gpu.reason + ' 최신 Chrome 데스크톱에서 하드웨어 가속을 켜고 다시 열어 주세요.';
		return;
	}

	webllm = await import('./vendor/web-llm.js');
	els.gpu.className = 'llm-gpu llm-gpu--ok';
	els.gpu.textContent = 'WebGPU 사용 가능' + (useF16 ? ' · q4f16 모델 사용' : ' · q4f32 모델 사용');
	fillVram();
	updateButtons();
	await refreshCache();

	chrome.storage.onChanged.addListener((changes, area) => {
		if (area === 'session' && changes.pending && changes.pending.newValue) handlePending(changes.pending.newValue);
	});
	try {
		const { pending } = await chrome.storage.session.get('pending');
		handlePending(pending);
	} catch (e) { /* ignore */ }
}

init();
