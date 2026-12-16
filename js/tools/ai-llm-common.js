// WebLLM(WebGPU)으로 작은 언어 모델을 불러오는 공용 패널. AI 글 다듬기 같은 도구가 쓴다.
// 버전과 모델 ID가 /tools/local-llm/ 과 같아서, 같은 출처(breadlab.ai)에서는 Cache Storage의 모델 파일을 함께 쓴다.

export const WEBLLM_URL = 'https://cdn.jsdelivr.net/npm/@mlc-ai/web-llm@0.2.89/+esm';

// size: mlc-ai 저장소 ndarray-cache.json의 가중치 합계(반올림).
export const LLM_MODELS = [
	{ base: 'Qwen2.5-0.5B-Instruct', name: 'Qwen2.5 0.5B Instruct', size: '약 280MB', note: '가볍고 빠르다. 결과가 단순하고 실수가 잦다' },
	{ base: 'Qwen2.5-1.5B-Instruct', name: 'Qwen2.5 1.5B Instruct', size: '약 870MB', note: '한국어 품질이 더 낫다 · 추천' }
];

export function llmModelId(m, f16) {
	return m.base + (f16 ? '-q4f16_1-MLC' : '-q4f32_1-MLC');
}

export async function detectWebGPU() {
	if (!('gpu' in navigator)) return { ok: false, reason: '이 브라우저는 WebGPU를 지원하지 않습니다.' };
	try {
		const adapter = await navigator.gpu.requestAdapter();
		if (!adapter) return { ok: false, reason: 'WebGPU는 있지만 사용할 수 있는 GPU 어댑터를 찾지 못했습니다(하드웨어 가속이 꺼져 있거나 GPU가 차단 목록에 있을 수 있음).' };
		return { ok: true, f16: adapter.features.has('shader-f16') };
	} catch (e) {
		return { ok: false, reason: 'WebGPU 어댑터 요청 중 오류가 났습니다.' };
	}
}

function el(tag, className, text) {
	const node = document.createElement(tag);
	if (className) node.className = className;
	if (text) node.textContent = text;
	return node;
}

// root 안에 GPU 상태, 모델 선택, 불러오기 버튼, 진행률, 캐시 삭제를 그린다.
// onChange(): 모델 준비 상태가 바뀔 때마다 호출된다.
export function createLlmPanel(root, { onChange = () => {}, name = 'ai-llm-model' } = {}) {
	const gpuEl = el('p', 'ai-status', 'WebGPU 지원 여부를 확인하는 중…');
	const list = el('div', 'ai-models');
	const row = el('div', 'tool-row');
	const loadBtn = el('button', 'tool-btn', '모델 불러오기');
	loadBtn.type = 'button';
	loadBtn.disabled = true;
	const loadedEl = el('span', 'tool-muted', '불러온 모델 없음');
	row.append(loadBtn, loadedEl);
	const progress = el('progress', 'ai-progress');
	progress.max = 100;
	progress.value = 0;
	progress.hidden = true;
	const progressText = el('p', 'tool-muted ai-progress-text');
	const errorEl = el('p', 'tool-error');
	errorEl.hidden = true;
	root.append(gpuEl, list, row, progress, progressText, errorEl);

	let webllm = null;
	let engine = null;
	let f16 = false;
	let loadedId = null;
	let loading = false;
	let busy = false;
	const rows = [];

	function showError(text) {
		errorEl.textContent = text || '';
		errorEl.hidden = !text;
	}

	function update() {
		loadBtn.disabled = !webllm || loading || busy;
		rows.forEach((r) => { r.del.disabled = loading || busy; });
		onChange();
	}

	LLM_MODELS.forEach((m, i) => {
		const label = el('label', 'ai-model');
		const radio = document.createElement('input');
		radio.type = 'radio';
		radio.name = name;
		radio.value = String(i);
		if (i === LLM_MODELS.length - 1) radio.checked = true;
		const body = el('span', 'ai-model__body');
		const title = el('strong', '', m.name);
		const badge = el('span', 'ai-badge', '캐시됨');
		badge.hidden = true;
		title.appendChild(badge);
		body.append(title, el('span', 'ai-model__meta', '다운로드 ' + m.size + ' · ' + m.note), el('span', 'ai-model__meta', '라이선스: Apache 2.0'));
		const del = el('button', 'tool-btn tool-btn--ghost ai-model__delete', '모델 캐시 삭제');
		del.type = 'button';
		del.hidden = true;
		del.addEventListener('click', (e) => {
			e.preventDefault();
			removeFromCache(m);
		});
		label.append(radio, body, del);
		list.appendChild(label);
		rows.push({ model: m, badge, del });
	});

	function selected() {
		const checked = list.querySelector('input:checked');
		return checked ? LLM_MODELS[Number(checked.value)] : null;
	}

	async function refreshCache() {
		if (!webllm) return;
		for (const r of rows) {
			let cached = false;
			try {
				cached = await webllm.hasModelInCache(llmModelId(r.model, f16));
			} catch (e) {
				cached = false;
			}
			r.badge.hidden = !cached;
			r.del.hidden = !cached;
		}
	}

	async function removeFromCache(m) {
		const id = llmModelId(m, f16);
		if (!window.confirm(m.name + ' 모델 파일을 이 브라우저 캐시에서 삭제할까요? /tools/local-llm/ 페이지와 같은 캐시를 쓰므로 거기서도 다시 내려받아야 합니다.')) return;
		showError('');
		try {
			if (engine && loadedId === id) {
				await engine.unload();
				loadedId = null;
				loadedEl.textContent = '불러온 모델 없음';
			}
			await webllm.deleteModelAllInfoInCache(id);
		} catch (e) {
			showError('삭제 중 오류: ' + (e && e.message ? e.message : e));
		}
		update();
		refreshCache();
	}

	function onProgress(report) {
		progress.hidden = false;
		progress.value = Math.round((report.progress || 0) * 100);
		progressText.textContent = report.text || '';
	}

	function resetEngine(reason) {
		try {
			if (engine && engine.worker) engine.worker.terminate();
		} catch (e) { /* ignore */ }
		engine = null;
		loadedId = null;
		loading = false;
		loadedEl.textContent = '불러온 모델 없음';
		showError(reason);
		update();
	}

	function createEngine() {
		const config = { initProgressCallback: onProgress };
		let worker;
		try {
			worker = new Worker(new URL('./ai-llm-worker.js', import.meta.url), { type: 'module' });
		} catch (e) {
			// 모듈 워커를 못 쓰면 메인 스레드에서 돌린다(생성 중 화면이 잠깐씩 멈출 수 있음).
			return new webllm.MLCEngine(config);
		}
		worker.addEventListener('error', () => {
			resetEngine('워커에서 오류가 났습니다. 네트워크 상태를 확인하고 다시 시도해 주세요. 반복되면 더 작은 모델을 고르세요.');
		});
		return new webllm.WebWorkerMLCEngine(worker, config);
	}

	async function load() {
		const m = selected();
		if (!m || !webllm) return;
		const id = llmModelId(m, f16);
		if (loadedId === id) {
			progressText.textContent = '이미 불러온 모델입니다.';
			return;
		}
		showError('');
		loading = true;
		loadedId = null;
		update();
		progress.hidden = false;
		progress.value = 0;
		progressText.textContent = '준비 중…';
		try {
			if (!engine) engine = createEngine();
			await engine.reload(id);
			loadedId = id;
			loadedEl.textContent = '불러온 모델: ' + m.name + (f16 ? ' (q4f16)' : ' (q4f32)');
			progressText.textContent = '준비 완료.';
		} catch (e) {
			loadedId = null;
			loadedEl.textContent = '불러온 모델 없음';
			showError('모델을 불러오지 못했습니다: ' + (e && e.message ? e.message : e) + ' — GPU 메모리가 부족하면 더 작은 모델을 고르세요.');
		} finally {
			loading = false;
			update();
			refreshCache();
		}
	}

	loadBtn.addEventListener('click', load);

	(async () => {
		const gpu = await detectWebGPU();
		if (!gpu.ok) {
			gpuEl.className = 'ai-status ai-status--bad';
			gpuEl.textContent = gpu.reason + ' 이 도구는 WebGPU가 꼭 필요합니다. 데스크톱의 최신 Chrome 또는 Edge에서 열어 주세요.';
			return;
		}
		f16 = !!gpu.f16;
		const gpuText = 'WebGPU 사용 가능' + (f16 ? ' · shader-f16 지원(q4f16 모델 사용)' : ' · shader-f16 미지원(q4f32 모델 사용)');
		gpuEl.className = 'ai-status ai-status--ok';
		gpuEl.textContent = gpuText + ' · WebLLM 불러오는 중…';
		try {
			webllm = await import(WEBLLM_URL);
		} catch (e) {
			gpuEl.className = 'ai-status ai-status--bad';
			gpuEl.textContent = 'WebLLM 라이브러리를 CDN에서 불러오지 못했습니다. 네트워크 또는 광고 차단 확장 프로그램을 확인해 주세요.';
			return;
		}
		gpuEl.textContent = gpuText;
		update();
		refreshCache();
	})();

	return {
		engine: () => engine,
		isReady: () => !!(engine && loadedId) && !loading,
		setBusy(value) {
			busy = !!value;
			update();
		}
	};
}
