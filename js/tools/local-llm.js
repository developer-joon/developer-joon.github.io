// 브라우저 로컬 LLM: WebLLM(WebGPU)으로 모델을 내려받아 이 기기 안에서만 대화한다.
// 대화 내용은 어떤 서버로도 보내지 않는다. 모델 가중치는 CDN(Hugging Face)에서 받아 브라우저 캐시에 저장된다.

const WEBLLM_URL = 'https://cdn.jsdelivr.net/npm/@mlc-ai/web-llm@0.2.89/+esm';
const CHAT_KEY = 'breadlab.tools.local-llm.chat';

// size: 가중치 파일 합계(ndarray-cache.json 기준, 반올림). VRAM은 WebLLM model_list의 vram_required_MB를 읽는다.
const MODELS = [
	{ base: 'Qwen2.5-0.5B-Instruct', name: 'Qwen2.5 0.5B Instruct', size: '약 280MB', ko: '한국어 가능(짧고 단순한 답 위주)', note: '가장 가볍다. 첫 체험·저사양 노트북용', license: 'Apache 2.0' },
	{ base: 'Qwen2.5-1.5B-Instruct', name: 'Qwen2.5 1.5B Instruct', size: '약 870MB', ko: '한국어 양호 · 추천', note: '크기 대비 한국어가 가장 무난하다', license: 'Apache 2.0' },
	{ base: 'Qwen2.5-3B-Instruct', name: 'Qwen2.5 3B Instruct', size: '약 1.7GB', ko: '한국어 가장 나음', note: 'GPU 메모리에 여유가 있을 때', license: 'Qwen Research License(비상업)' },
	{ base: 'Llama-3.2-1B-Instruct', name: 'Llama 3.2 1B Instruct', size: '약 700MB', ko: '한국어 약함(공식 지원 언어 아님)', note: '영어 대화용 경량 모델', license: 'Llama 3.2 Community License' },
	{ base: 'Llama-3.2-3B-Instruct', name: 'Llama 3.2 3B Instruct', size: '약 1.8GB', ko: '한국어 보통(공식 지원 언어 아님)', note: '영어 품질이 더 필요할 때', license: 'Llama 3.2 Community License' },
	{ base: 'gemma-2-2b-it', name: 'Gemma 2 2B IT', size: '약 1.5GB', ko: '한국어 보통(영어 중심)', note: 'Google의 경량 모델', license: 'Gemma Terms of Use' },
	{ base: 'Phi-3.5-mini-instruct', name: 'Phi-3.5 mini Instruct', size: '약 2.2GB', ko: '한국어 약함(영어 중심)', note: '영어 추론·요약, 메모리를 가장 많이 쓴다', license: 'MIT' }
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
	stats: $('llm-stats'),
	error: $('llm-error'),
	popupOpen: $('llm-popup-open')
};

let webllm = null;
let engine = null;
let loadedId = null;
let useF16 = false;
let loading = false;
let generating = false;
let messages = [];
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

function updateButtons() {
	const ready = !!webllm;
	els.load.disabled = !ready || loading || generating;
	els.send.disabled = !loadedId || loading || generating;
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

function renderModels() {
	els.models.textContent = '';
	rows.length = 0;
	MODELS.forEach((m, i) => {
		const label = document.createElement('label');
		label.className = 'llm-model';

		const radio = document.createElement('input');
		radio.type = 'radio';
		radio.name = 'llm-model';
		radio.value = String(i);
		if (i === 1) radio.checked = true;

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
		ko.textContent = m.ko + ' · ' + m.note;

		const lic = document.createElement('span');
		lic.className = 'llm-model__meta llm-model__license';
		lic.textContent = '라이선스: ' + m.license;

		body.append(title, meta, ko, lic);

		const del = document.createElement('button');
		del.type = 'button';
		del.className = 'tool-btn tool-btn--ghost llm-model__delete';
		del.textContent = '캐시 삭제';
		del.hidden = true;
		del.addEventListener('click', (e) => {
			e.preventDefault();
			removeFromCache(m);
		});

		label.append(radio, body, del);
		els.models.appendChild(label);
		rows.push({ model: m, meta, badge, del });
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
		r.badge.hidden = !cached;
		r.del.hidden = !cached;
	}
	updateStorage();
}

async function updateStorage() {
	if (!navigator.storage || !navigator.storage.estimate) {
		els.storage.textContent = '이 브라우저는 저장 공간 추정(navigator.storage.estimate)을 지원하지 않습니다.';
		return;
	}
	try {
		const est = await navigator.storage.estimate();
		els.storage.textContent = '이 사이트가 쓰는 저장 공간: 약 ' + formatBytes(est.usage) + ' / 브라우저가 허용한 한도 약 ' + formatBytes(est.quota);
	} catch (e) {
		els.storage.textContent = '저장 공간 정보를 읽지 못했습니다.';
	}
}

async function removeFromCache(m) {
	const id = modelId(m);
	if (!window.confirm(m.name + ' 모델 파일을 이 브라우저 캐시에서 삭제할까요? 다시 쓰려면 새로 내려받아야 합니다.')) return;
	showError('');
	try {
		if (engine && loadedId === id) {
			await engine.unload();
			loadedId = null;
			els.loaded.textContent = '불러온 모델 없음';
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
	els.loaded.textContent = '불러온 모델 없음';
	showError(reason);
	updateButtons();
}

function createEngine() {
	const config = { initProgressCallback: onProgress };
	let worker;
	try {
		worker = new Worker(new URL('./local-llm-worker.js', import.meta.url), { type: 'module' });
	} catch (e) {
		// 모듈 워커를 못 쓰는 환경이면 메인 스레드에서 돌린다(생성 중 화면이 잠깐씩 멈출 수 있음).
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
		els.loaded.textContent = '불러온 모델: ' + m.name + (useF16 ? ' (q4f16)' : ' (q4f32)');
		els.progressText.textContent = '준비 완료. 아래에서 대화를 시작하세요.';
	} catch (e) {
		loadedId = null;
		els.loaded.textContent = '불러온 모델 없음';
		showError('모델을 불러오지 못했습니다: ' + (e && e.message ? e.message : e) + ' — GPU 메모리가 부족하면 더 작은 모델을 고르세요.');
	} finally {
		loading = false;
		updateButtons();
		refreshCache();
	}
}

// ---- 대화 ----

function saveChat() {
	try {
		sessionStorage.setItem(CHAT_KEY, JSON.stringify(messages));
	} catch (e) { /* private mode 등 */ }
}

function restoreChat() {
	try {
		const raw = sessionStorage.getItem(CHAT_KEY);
		const parsed = raw ? JSON.parse(raw) : [];
		if (Array.isArray(parsed)) {
			messages = parsed.filter((x) => x && (x.role === 'user' || x.role === 'assistant') && typeof x.content === 'string');
		}
	} catch (e) {
		messages = [];
	}
	messages.forEach((msg) => appendMessage(msg.role, msg.content));
}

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

function buildRequestMessages() {
	const system = els.system.value.trim();
	return system ? [{ role: 'system', content: system }].concat(messages) : messages.slice();
}

async function send() {
	const text = els.input.value.trim();
	if (!text || !engine || !loadedId || generating || loading) return;
	showError('');
	els.input.value = '';
	messages.push({ role: 'user', content: text });
	appendMessage('user', text);
	const bubble = appendMessage('assistant', '…');
	generating = true;
	updateButtons();

	let reply = '';
	let usage = null;
	try {
		const chunks = await engine.chat.completions.create({
			messages: buildRequestMessages(),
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
		} else {
			messages.pop();
			bubble.textContent = '(응답을 받지 못했습니다)';
		}
		saveChat();
		showStats(usage);
		updateButtons();
		els.input.focus();
	}
}

function showStats(usage) {
	if (!usage) {
		els.stats.textContent = '';
		return;
	}
	let text = '생성 ' + usage.completion_tokens + '토큰';
	if (usage.extra && usage.extra.decode_tokens_per_s) text += ' · 생성 속도 ' + usage.extra.decode_tokens_per_s.toFixed(1) + ' tok/s';
	if (usage.extra && usage.extra.prefill_tokens_per_s) text += ' · 입력 처리 ' + usage.extra.prefill_tokens_per_s.toFixed(1) + ' tok/s';
	els.stats.textContent = text;
}

function clearChat() {
	messages = [];
	els.log.textContent = '';
	els.stats.textContent = '';
	saveChat();
	if (engine && loadedId) engine.resetChat().catch(() => {});
}

// ---- 초기화 ----

async function detectGpu() {
	if (!('gpu' in navigator)) {
		return { ok: false, reason: '이 브라우저는 WebGPU를 지원하지 않습니다.' };
	}
	try {
		const adapter = await navigator.gpu.requestAdapter();
		if (!adapter) {
			return { ok: false, reason: 'WebGPU는 있지만 사용할 수 있는 GPU 어댑터를 찾지 못했습니다(하드웨어 가속이 꺼져 있거나 GPU가 차단 목록에 있을 수 있음).' };
		}
		return { ok: true, f16: adapter.features.has('shader-f16') };
	} catch (e) {
		return { ok: false, reason: 'WebGPU 어댑터 요청 중 오류가 났습니다.' };
	}
}

async function init() {
	// ?popup=1: 다른 사이트를 보면서 쓸 수 있게 채팅 부분만 남긴 작은 창 모드. 같은 출처라 모델 캐시를 그대로 쓴다.
	if (new URLSearchParams(location.search).get('popup') === '1') {
		document.body.classList.add('llm-popup');
	}
	els.popupOpen.addEventListener('click', () => {
		window.open('/tools/local-llm/?popup=1', 'breadlab-llm', 'width=420,height=720');
	});
	els.temp.addEventListener('input', () => { els.tempValue.textContent = Number(els.temp.value).toFixed(1); });
	els.load.addEventListener('click', loadSelected);
	els.send.addEventListener('click', send);
	els.stop.addEventListener('click', () => { if (engine && generating) engine.interruptGenerate(); });
	els.clear.addEventListener('click', clearChat);
	els.input.addEventListener('keydown', (e) => {
		// 한글 IME 조합 중 Enter는 무시해야 마지막 글자가 두 번 들어가지 않는다.
		if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
			e.preventDefault();
			send();
		}
	});

	restoreChat();
	updateButtons();
	updateStorage();

	const gpu = await detectGpu();
	useF16 = !!gpu.f16;
	renderModels();
	updateButtons();
	if (!gpu.ok) {
		els.gpu.className = 'llm-gpu llm-gpu--bad';
		els.gpu.textContent = gpu.reason + ' 데스크톱의 최신 Chrome 또는 Edge에서 열어 주세요. 모바일 기기나 오래된 GPU에서는 동작하지 않을 수 있습니다.';
		return;
	}
	els.gpu.className = 'llm-gpu llm-gpu--ok';
	els.gpu.textContent = 'WebGPU 사용 가능' + (useF16 ? ' · shader-f16 지원(q4f16 모델 사용)' : ' · shader-f16 미지원(q4f32 모델 사용)') + ' · WebLLM 불러오는 중…';

	try {
		webllm = await import(WEBLLM_URL);
	} catch (e) {
		els.gpu.className = 'llm-gpu llm-gpu--bad';
		els.gpu.textContent = 'WebLLM 라이브러리를 CDN에서 불러오지 못했습니다. 네트워크 또는 광고 차단 확장 프로그램을 확인해 주세요.';
		return;
	}
	els.gpu.textContent = 'WebGPU 사용 가능' + (useF16 ? ' · shader-f16 지원(q4f16 모델 사용)' : ' · shader-f16 미지원(q4f32 모델 사용)');
	fillVram();
	updateButtons();
	refreshCache();
}

init();
