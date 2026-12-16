// 음성 받아쓰기 워커: Transformers.js의 Whisper 파이프라인을 메인 스레드 밖에서 돌린다.
// 오디오는 페이지에서 16kHz 모노 Float32Array로 바꿔 넘겨받고, 결과 텍스트만 돌려준다. 네트워크로는 아무것도 보내지 않는다.
import { TF_URL, errorText } from './ai-tf-common.js';

let tf = null;
let asr = null;
let loadedKey = '';

function post(type, data) {
	self.postMessage(Object.assign({ type }, data));
}

// WebGPU: 인코더는 fp32, 디코더는 4비트(q4). WASM(CPU): 둘 다 8비트(q8).
function dtypeFor(device) {
	return device === 'webgpu' ? { encoder_model: 'fp32', decoder_model_merged: 'q4' } : 'q8';
}

async function createPipeline(model, device) {
	return tf.pipeline('automatic-speech-recognition', model, {
		device,
		dtype: dtypeFor(device),
		progress_callback: (p) => {
			if (p.status === 'progress_total') post('progress', { loaded: p.loaded, total: p.total, progress: p.progress });
		}
	});
}

async function load({ model, device }) {
	if (!tf) tf = await import(TF_URL);
	const key = model + '|' + device;
	if (asr && loadedKey === key) {
		post('ready', { device });
		return;
	}
	if (asr) {
		await asr.dispose();
		asr = null;
		loadedKey = '';
	}
	let used = device;
	try {
		asr = await createPipeline(model, device);
	} catch (e) {
		if (device !== 'webgpu') throw e;
		// WebGPU로 세션을 못 만들면 WASM(CPU)으로 다시 시도한다.
		post('fallback', { message: errorText(e) });
		used = 'wasm';
		asr = await createPipeline(model, used);
	}
	loadedKey = model + '|' + used;
	post('ready', { device: used });
}

async function run({ audio, language }) {
	if (!asr) throw new Error('모델이 아직 준비되지 않았습니다.');
	const streamer = new tf.WhisperTextStreamer(asr.tokenizer, {
		callback_function: (text) => post('partial', { text })
	});
	const output = await asr(audio, {
		language: language || null,
		task: 'transcribe',
		return_timestamps: true,
		chunk_length_s: 30,
		stride_length_s: 5,
		streamer
	});
	post('result', { text: output.text || '', chunks: output.chunks || [] });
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
