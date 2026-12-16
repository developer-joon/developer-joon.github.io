// 배경 지우기 워커: Transformers.js background-removal 파이프라인을 메인 스레드 밖에서 돌린다.
// 이미지는 페이지에서 넘겨받아 이 기기 안에서만 처리하고, 결과 픽셀(RGBA)만 돌려준다.
import { TF_URL, errorText } from './ai-tf-common.js';

let tf = null;
let segmenter = null;
let loadedKey = '';

function post(type, data, transfer) {
	self.postMessage(Object.assign({ type }, data), transfer || []);
}

async function createPipeline(model, device) {
	return tf.pipeline('background-removal', model, {
		device,
		progress_callback: (p) => {
			if (p.status === 'progress_total') post('progress', { loaded: p.loaded, total: p.total, progress: p.progress });
		}
	});
}

async function load({ model, device }) {
	if (!tf) tf = await import(TF_URL);
	if (segmenter && loadedKey === model + '|' + device) {
		post('ready', { device });
		return;
	}
	if (segmenter) {
		await segmenter.dispose();
		segmenter = null;
		loadedKey = '';
	}
	let used = device;
	try {
		segmenter = await createPipeline(model, device);
	} catch (e) {
		if (device !== 'webgpu') throw e;
		post('fallback', { message: errorText(e) });
		used = 'wasm';
		segmenter = await createPipeline(model, used);
	}
	loadedKey = model + '|' + used;
	post('ready', { device: used });
}

async function run({ image }) {
	if (!segmenter) throw new Error('모델이 아직 준비되지 않았습니다.');
	const input = await tf.RawImage.fromBlob(image);
	// 결과는 원본 크기의 RGBA 이미지이고, 알파 채널이 모델이 예측한 전경 마스크다.
	const out = await segmenter(input);
	const rgba = out.channels === 4 ? out : out.rgba();
	const data = new Uint8ClampedArray(rgba.data);
	post('result', { width: rgba.width, height: rgba.height, data }, [data.buffer]);
}

self.onmessage = async (event) => {
	const msg = event.data || {};
	try {
		if (msg.type === 'load') await load(msg);
		else if (msg.type === 'run') await run(msg);
	} catch (e) {
		post('error', { message: errorText(e) });
	}
};
