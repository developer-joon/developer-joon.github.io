import { extractInfo } from './ocr-extract.js';
import { $, el, copyButton } from './dev-common.js';

const TESSERACT_URL = 'https://cdn.jsdelivr.net/npm/tesseract.js@7.0.0/dist/tesseract.esm.min.js';
const MAX_SIDE = 4000;

let Tesseract = null;
let worker = null;
let workerLang = null;
let currentFile = null;
let lastResult = null;

const statusEl = $('#so-status');
const runBtn = $('#so-run');
const progress = $('#so-progress');
const progressText = $('#so-progress-text');

function setStatus(text, kind = '') {
	statusEl.textContent = text;
	statusEl.className = 'ai-status' + (kind ? ` ai-status--${kind}` : '');
}

const STEP = {
	'loading tesseract core': '엔진 내려받는 중',
	'initializing tesseract': '엔진 준비 중',
	'loading language traineddata': '언어 데이터 내려받는 중',
	'initializing api': '인식 준비 중',
	'recognizing text': '글자 인식 중'
};

function onLog(m) {
	if (!m || !m.status) return;
	const label = STEP[m.status] || m.status;
	if (typeof m.progress === 'number') {
		progress.hidden = false;
		progress.value = Math.round(m.progress * 100);
		progressText.textContent = `${label}… ${Math.round(m.progress * 100)}%`;
	} else {
		progressText.textContent = `${label}…`;
	}
}

async function getWorker(lang) {
	if (worker && workerLang === lang) return worker;
	if (worker) { await worker.terminate(); worker = null; }
	if (!Tesseract) Tesseract = (await import(TESSERACT_URL)).default;
	worker = await Tesseract.createWorker(lang.split('+'), 1, { logger: onLog });
	workerLang = lang;
	return worker;
}

function setFile(file) {
	if (!file || !file.type.startsWith('image/')) {
		setStatus('이미지 파일만 읽을 수 있습니다. PNG, JPG, WebP 스크린샷을 넣어 주세요.', 'bad');
		return;
	}
	currentFile = file;
	const preview = $('#so-preview');
	if (preview.src) URL.revokeObjectURL(preview.src);
	preview.src = URL.createObjectURL(file);
	preview.hidden = false;
	$('#so-file-info').textContent = `${file.name || '붙여 넣은 이미지'} · ${(file.size / 1024).toFixed(0)}KB`;
	runBtn.disabled = false;
	setStatus('이미지를 불러왔습니다. 글자 읽기를 누르세요.', 'ok');
}

// 너무 큰 이미지는 줄여서 메모리 사용을 막는다.
async function prepareImage(file) {
	const bitmap = await createImageBitmap(file);
	const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
	if (scale === 1) { bitmap.close(); return file; }
	const canvas = document.createElement('canvas');
	canvas.width = Math.round(bitmap.width * scale);
	canvas.height = Math.round(bitmap.height * scale);
	canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
	bitmap.close();
	return canvas;
}

const SECTIONS = [
	['total', '합계로 보이는 금액'],
	['amounts', '금액'],
	['dates', '날짜'],
	['times', '시간'],
	['phones', '전화번호'],
	['emails', '이메일'],
	['urls', '링크·도메인'],
	['bizNumbers', '사업자등록번호']
];

function renderInfo(info) {
	const box = $('#so-info');
	box.replaceChildren();
	let any = false;
	SECTIONS.forEach(([key, label]) => {
		let values = info[key];
		if (key === 'total') values = info.total ? [`${info.total.value.toLocaleString('ko-KR')}원  (${info.total.line})`] : [];
		if (!values || values.length === 0) return;
		any = true;
		const section = el('div', { class: 'so-group' }, [el('h3', { text: label })]);
		const list = el('ul', { class: 'so-list' });
		values.forEach((v) => {
			const copyValue = key === 'total' ? String(info.total.value) : v;
			list.append(el('li', {}, [el('span', { class: 'so-value', text: v }), copyButton(() => copyValue)]));
		});
		section.append(list);
		box.append(section);
	});
	if (!any) box.append(el('p', { class: 'tool-muted', text: '전화번호, 이메일, 링크, 날짜, 금액 같은 정보는 찾지 못했습니다. 아래 전체 텍스트를 확인하세요.' }));
}

async function run() {
	if (!currentFile) return;
	runBtn.disabled = true;
	progress.hidden = false;
	progress.value = 0;
	setStatus('글자를 읽는 중입니다. 처음에는 엔진과 언어 데이터를 내려받아 시간이 더 걸립니다.');
	try {
		const w = await getWorker($('#so-lang').value);
		const image = await prepareImage(currentFile);
		const { data } = await w.recognize(image);
		lastResult = extractInfo(data.text);
		$('#so-text').value = lastResult.text;
		renderInfo(lastResult);
		$('#so-output').hidden = false;
		const conf = Math.round(data.confidence || 0);
		setStatus(lastResult.text ? `인식을 마쳤습니다. 평균 인식 신뢰도 ${conf}%` : '글자를 찾지 못했습니다. 더 선명한 이미지로 다시 시도해 보세요.', lastResult.text ? (conf >= 70 ? 'ok' : 'warn') : 'warn');
		progressText.textContent = '';
	} catch (err) {
		setStatus('엔진이나 언어 데이터를 불러오지 못했습니다. 네트워크를 확인하고 다시 시도하세요.', 'bad');
		progressText.textContent = String(err && err.message ? err.message : err).slice(0, 200);
	} finally {
		progress.hidden = true;
		runBtn.disabled = false;
	}
}

function downloadText() {
	const text = $('#so-text').value;
	if (!text) return;
	const a = el('a', { href: URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' })), download: 'screenshot-text.txt' });
	document.body.append(a);
	a.click();
	setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}

$('#so-file').addEventListener('change', (e) => setFile(e.target.files[0]));
const drop = $('#so-drop');
drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('so-drop--over'); });
drop.addEventListener('dragleave', () => drop.classList.remove('so-drop--over'));
drop.addEventListener('drop', (e) => {
	e.preventDefault();
	drop.classList.remove('so-drop--over');
	setFile(e.dataTransfer.files[0]);
});
document.addEventListener('paste', (e) => {
	const item = [...(e.clipboardData?.items || [])].find((i) => i.type.startsWith('image/'));
	if (item) { e.preventDefault(); setFile(item.getAsFile()); }
});
runBtn.addEventListener('click', run);
$('#so-download').addEventListener('click', downloadText);
$('#so-text-copy').replaceWith(Object.assign(copyButton(() => $('#so-text').value, '전체 복사'), { id: 'so-text-copy' }));
setStatus('스크린샷을 고르거나, 끌어다 놓거나, Ctrl+V(⌘+V)로 붙여 넣으세요.');
