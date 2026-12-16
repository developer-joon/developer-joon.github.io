// 컨텍스트 메뉴와 툴바 아이콘을 사이드 패널에 연결한다. 모델은 사이드 패널에서만 실행된다.
import { grabPageText, captureTarget } from './page-text.js';

const ROOT = 'breadlab-llm';
const MENUS = [
	{ id: 'summarize', title: '요약', contexts: ['selection'] },
	{ id: 'translate', title: '번역(한↔영)', contexts: ['selection'] },
	{ id: 'explain', title: '설명', contexts: ['selection'] },
	{ id: 'proofread', title: '맞춤법·문장 다듬기', contexts: ['selection', 'editable'] },
	{ id: 'tone', title: '말투 바꾸기', contexts: ['selection', 'editable'] },
	{ id: 'tone-polite', parentId: 'tone', title: '공손하게', contexts: ['selection', 'editable'] },
	{ id: 'tone-short', parentId: 'tone', title: '짧게', contexts: ['selection', 'editable'] },
	{ id: 'tone-friendly', parentId: 'tone', title: '친근하게', contexts: ['selection', 'editable'] },
	{ id: 'error', title: '에러 메시지 해석', contexts: ['selection'] },
	{ id: 'page', title: '이 페이지 요약', contexts: ['page'] }
];
const REWRITE = new Set(['proofread', 'tone-polite', 'tone-short', 'tone-friendly']);

chrome.runtime.onInstalled.addListener(() => {
	chrome.contextMenus.removeAll(() => {
		chrome.contextMenus.create({ id: ROOT, title: 'Bread Lab LLM', contexts: ['selection', 'editable', 'page'] });
		for (const m of MENUS) {
			chrome.contextMenus.create({ id: m.id, parentId: m.parentId || ROOT, title: m.title, contexts: m.contexts });
		}
	});
});

chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});

function queue(pending) {
	// 사이드 패널은 storage.session의 pending 값을 읽어 자동으로 요청을 보낸다.
	pending.at = Date.now();
	return chrome.storage.session.set({ pending: pending });
}

function errorText(e) {
	return '이 페이지의 글을 읽지 못했습니다(' + (e && e.message ? e.message : e) + '). chrome:// 페이지나 웹 스토어 페이지는 확장 프로그램이 읽을 수 없습니다.';
}

chrome.contextMenus.onClicked.addListener((info, tab) => {
	if (!tab) return;
	const kind = String(info.menuItemId);
	// sidePanel.open은 사용자 동작에 바로 이어서 호출해야 하므로 await보다 먼저 부른다.
	chrome.sidePanel.open({ windowId: tab.windowId }).catch(() => {});
	const target = { tabId: tab.id, frameIds: [info.frameId || 0] };

	if (kind === 'page') {
		chrome.scripting.executeScript({ target: { tabId: tab.id }, func: grabPageText })
			.then((results) => {
				const r = results && results[0] && results[0].result;
				return queue({ kind: 'page', title: r ? r.title : '', text: r ? r.text : '' });
			})
			.catch((e) => queue({ kind: 'error-msg', text: errorText(e) }));
		return;
	}

	// 선택한 글을 탭에서 직접 읽는다(info.selectionText는 줄바꿈이 사라져 스택 트레이스가 뭉개진다).
	// 다듬기·말투 바꾸기는 결과를 원래 자리에 되돌려 넣을 수 있도록 입력 칸과 선택 범위도 탭 안에 기억해 둔다.
	chrome.scripting.executeScript({ target: target, func: captureTarget })
		.then((results) => {
			const r = results && results[0] && results[0].result;
			const text = (r && r.text) || info.selectionText || '';
			const editable = REWRITE.has(kind) && !!(r && r.editable);
			return queue({ kind: kind, text: text, tabId: tab.id, frameId: info.frameId || 0, editable: editable });
		})
		.catch(() => queue({ kind: kind, text: info.selectionText || '', editable: false }));
});
