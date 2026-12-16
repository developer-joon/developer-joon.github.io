// Transformers.js를 쓰는 브라우저 AI 도구(음성 받아쓰기, 배경 지우기)가 함께 쓰는 값과 함수.
// 워커와 페이지 양쪽에서 import 한다. DOM은 건드리지 않는다.

export const TF_VERSION = '4.3.2';
export const TF_URL = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@' + TF_VERSION + '/dist/transformers.min.js';

// Transformers.js가 모델 파일과 ONNX Runtime WASM을 저장하는 Cache Storage 이름(env.cacheKey 기본값).
export const TF_CACHE = 'transformers-cache';

export async function hasWebGPU() {
	if (typeof navigator === 'undefined' || !('gpu' in navigator)) return false;
	try {
		return !!(await navigator.gpu.requestAdapter());
	} catch (e) {
		return false;
	}
}

export function formatBytes(n) {
	if (!n && n !== 0) return '-';
	if (n >= 1e9) return (n / 1e9).toFixed(2) + 'GB';
	if (n >= 1e6) return (n / 1e6).toFixed(0) + 'MB';
	return (n / 1e3).toFixed(0) + 'KB';
}

// 캐시에 이 모델 저장소의 파일이 하나라도 있는지. 키는 https://huggingface.co/<repo>/resolve/... 형태다.
export async function isModelCached(repo) {
	if (typeof caches === 'undefined') return false;
	try {
		if (!(await caches.has(TF_CACHE))) return false;
		const cache = await caches.open(TF_CACHE);
		const keys = await cache.keys();
		return keys.some((req) => req.url.indexOf('/' + repo + '/') !== -1);
	} catch (e) {
		return false;
	}
}

// transformers-cache 전체를 지운다. 같은 사이트의 다른 Transformers.js 도구가 받은 모델도 함께 지워진다.
export async function clearTfCache() {
	if (typeof caches === 'undefined') return false;
	return caches.delete(TF_CACHE);
}

export function errorText(e) {
	return e && e.message ? e.message : String(e);
}
