import { EncryptedPDFError, PDFDocument, degrees } from './vendor/pdf-lib-1.17.1.esm.min.js';
import { baseName, downloadBlob, el, formatBytes, setupFilePicker } from './file-common.js';
import { zipStore } from './zip-store.js';

const $ = (id) => document.getElementById(id);
const status = $('pdf-status');
const fileList = $('pdf-files');
const toolsBox = $('pdf-tools');

// files: [{ name, size, doc, pages: [{ index, baseRotation, rotate }] }]
let files = [];
let busy = false;

function finalPages() {
	return files.flatMap((file) => file.pages.map((page) => ({ file, page })));
}

function setStatus(text, isError = false) {
	status.textContent = text;
	status.className = isError ? 'tool-error' : 'tool-muted';
}

function move(array, from, to) {
	if (to < 0 || to >= array.length) return;
	const [item] = array.splice(from, 1);
	array.splice(to, 0, item);
}

function render() {
	let number = 0;
	fileList.replaceChildren(...files.map((file, fi) => {
		const pages = file.pages.map((page, pi) => {
			number++;
			const total = (page.baseRotation + page.rotate) % 360;
			return el('div', { className: 'ft-page' }, [
				el('div', { className: 'ft-page__sheet', style: `transform: rotate(${total}deg)`, text: String(number) }),
				el('span', { className: 'tool-muted', text: `원본 ${page.index + 1}쪽` }),
				el('div', { className: 'ft-page__btns' }, [
					el('button', { type: 'button', title: '앞으로', 'aria-label': `${number}쪽 앞으로`, text: '◀', disabled: pi === 0, onclick: () => { move(file.pages, pi, pi - 1); render(); } }),
					el('button', { type: 'button', title: '90° 회전', 'aria-label': `${number}쪽 회전`, text: '↻', onclick: () => { page.rotate = (page.rotate + 90) % 360; render(); } }),
					el('button', { type: 'button', title: '뒤로', 'aria-label': `${number}쪽 뒤로`, text: '▶', disabled: pi === file.pages.length - 1, onclick: () => { move(file.pages, pi, pi + 1); render(); } }),
					el('button', { type: 'button', title: '삭제', 'aria-label': `${number}쪽 삭제`, text: '✕', onclick: () => {
						file.pages.splice(pi, 1);
						if (!file.pages.length) files.splice(fi, 1);
						render();
					} }),
				]),
			]);
		});
		return el('li', { className: 'ft-item' }, [
			el('div', { className: 'ft-item__body' }, [
				el('div', { className: 'ft-item__name', text: file.name }),
				el('div', { className: 'tool-muted', text: `${formatBytes(file.size)} · 남은 페이지 ${file.pages.length} / ${file.doc.getPageCount()}` }),
				el('div', { className: 'ft-pages' }, pages),
			]),
			el('div', { className: 'ft-item__actions' }, [
				el('button', { type: 'button', className: 'tool-btn tool-btn--ghost ft-small', text: '▲', 'aria-label': '파일 위로', disabled: fi === 0, onclick: () => { move(files, fi, fi - 1); render(); } }),
				el('button', { type: 'button', className: 'tool-btn tool-btn--ghost ft-small', text: '▼', 'aria-label': '파일 아래로', disabled: fi === files.length - 1, onclick: () => { move(files, fi, fi + 1); render(); } }),
				el('button', { type: 'button', className: 'tool-btn tool-btn--ghost ft-small', text: '빼기', onclick: () => { files.splice(fi, 1); render(); } }),
			]),
		]);
	}));
	const count = finalPages().length;
	toolsBox.hidden = count === 0;
	if (!busy) setStatus(count ? `파일 ${files.length}개, 최종 ${count}쪽` : '');
}

async function addFiles(list) {
	busy = true;
	const errors = [];
	for (const file of list) {
		setStatus(`읽는 중… ${file.name}`);
		try {
			const bytes = await file.arrayBuffer();
			const doc = await PDFDocument.load(bytes, { updateMetadata: false });
			const pages = doc.getPages().map((p, index) => ({ index, baseRotation: ((p.getRotation().angle % 360) + 360) % 360, rotate: 0 }));
			if (!pages.length) throw new Error('페이지가 없는 PDF입니다.');
			files.push({ name: file.name, size: file.size, doc, pages });
		} catch (e) {
			const encrypted = e instanceof EncryptedPDFError || /encrypted/i.test((e && e.message) || '');
			errors.push(encrypted
				? `${file.name}: 암호가 걸린 PDF라서 열 수 없습니다. PDF 뷰어에서 암호를 해제한 사본을 만든 뒤 다시 넣어 주세요.`
				: `${file.name}: PDF를 읽지 못했습니다. 손상되었거나 PDF가 아닌 파일일 수 있습니다.`);
		}
	}
	busy = false;
	render();
	if (errors.length) setStatus(errors.join(' / '), true);
}

// Builds a PDF from [{ file, page }] entries. Pages from the same source are
// copied in one copyPages() call so shared fonts/images are not duplicated.
async function build(entries) {
	const out = await PDFDocument.create();
	const copiedBySource = new Map();
	for (const file of new Set(entries.map((e) => e.file))) {
		const mine = entries.filter((e) => e.file === file);
		const copied = await out.copyPages(file.doc, mine.map((e) => e.page.index));
		copiedBySource.set(file, copied);
	}
	const cursor = new Map();
	for (const entry of entries) {
		const i = cursor.get(entry.file) || 0;
		cursor.set(entry.file, i + 1);
		const page = copiedBySource.get(entry.file)[i];
		page.setRotation(degrees((entry.page.baseRotation + entry.page.rotate) % 360));
		out.addPage(page);
	}
	return out.save();
}

// "1-3, 5, 8-" -> [[1,2,3],[5],[8..last]] (1-based, validated)
function parseRanges(text, last) {
	const groups = [];
	for (const raw of text.split(',')) {
		const part = raw.trim();
		if (!part) continue;
		const m = part.match(/^(\d+)?\s*(-)?\s*(\d+)?$/);
		if (!m || (!m[1] && !m[3])) throw new Error(`"${part}"는 올바른 범위가 아닙니다.`);
		const from = m[1] ? Number(m[1]) : 1;
		const to = m[2] ? (m[3] ? Number(m[3]) : last) : from;
		if (from > to) throw new Error(`"${part}"는 시작 쪽이 끝 쪽보다 큽니다.`);
		if (from < 1 || to > last) throw new Error(`"${part}"는 1~${last}쪽 범위를 벗어납니다.`);
		const group = [];
		for (let n = from; n <= to; n++) group.push(n);
		groups.push({ label: from === to ? `${from}` : `${from}-${to}`, pages: group });
	}
	if (!groups.length) throw new Error('페이지 범위를 입력해 주세요. 예: 1-3, 5');
	return groups;
}

function outName(suffix) {
	const first = files[0] ? baseName(files[0].name) : 'document';
	return `${first}${files.length > 1 ? '_merged' : ''}${suffix}.pdf`;
}

async function run(task) {
	if (busy) return;
	busy = true;
	setStatus('PDF를 만드는 중…');
	try {
		await task();
		busy = false;
		render();
		setStatus('완료했습니다. 다운로드를 확인하세요.');
	} catch (e) {
		busy = false;
		setStatus(e.message || 'PDF를 만들지 못했습니다.', true);
	}
}

$('pdf-save').addEventListener('click', () => run(async () => {
	const bytes = await build(finalPages());
	downloadBlob(new Blob([bytes], { type: 'application/pdf' }), outName(''));
}));

$('pdf-extract').addEventListener('click', () => run(async () => {
	const all = finalPages();
	const groups = parseRanges($('pdf-ranges').value, all.length);
	const bytes = await build(groups.flatMap((g) => g.pages.map((n) => all[n - 1])));
	downloadBlob(new Blob([bytes], { type: 'application/pdf' }), outName('_pages'));
}));

async function splitToZip(groups) {
	const all = finalPages();
	const outputs = [];
	for (const group of groups) {
		setStatus(`나누는 중… ${outputs.length + 1} / ${groups.length}`);
		const bytes = await build(group.pages.map((n) => all[n - 1]));
		outputs.push({ name: outName(`_p${group.label}`), data: bytes });
	}
	if (outputs.length === 1) {
		downloadBlob(new Blob([outputs[0].data], { type: 'application/pdf' }), outputs[0].name);
	} else {
		downloadBlob(new Blob(zipStore(outputs), { type: 'application/zip' }), outName('_split').replace(/\.pdf$/, '.zip'));
	}
}

$('pdf-split').addEventListener('click', () => run(async () => {
	await splitToZip(parseRanges($('pdf-ranges').value, finalPages().length));
}));

$('pdf-each').addEventListener('click', () => run(async () => {
	const count = finalPages().length;
	await splitToZip(Array.from({ length: count }, (_, i) => ({ label: String(i + 1), pages: [i + 1] })));
}));

setupFilePicker({
	zone: $('pdf-drop'),
	input: $('pdf-input'),
	button: $('pdf-pick'),
	accept: (file) => file.type === 'application/pdf' || /\.pdf$/i.test(file.name),
	onFiles: (list) => { if (!busy) addFiles(list); },
});
