// 탭 안에서 실행되는 함수들. chrome.scripting.executeScript({ func })로 직렬화되어 들어가므로 바깥 변수를 쓰면 안 된다.
// 확장 프로그램의 격리된 실행 환경(isolated world)에서 돌아서 페이지 스크립트와 변수를 공유하지 않는다.

export function grabPageText() {
	const root = document.querySelector('article') || document.querySelector('main') || document.querySelector('[role="main"]') || document.body;
	const text = (root ? root.innerText : '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
	return { title: document.title || '', text: text };
}

// 우클릭한 시점의 입력 칸과 선택 범위를 기억해 둔다. 선택이 없으면 입력 칸 전체가 대상이다.
export function captureTarget() {
	const el = document.activeElement;
	const t = { kind: 'none', text: '' };
	const textInput = el && (el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && /^(text|search|email|url|tel)?$/i.test(el.getAttribute('type') || '')));
	if (textInput && !el.readOnly && !el.disabled) {
		let start = el.selectionStart;
		let end = el.selectionEnd;
		if (start === end) {
			start = 0;
			end = el.value.length;
		}
		Object.assign(t, { kind: 'input', el: el, start: start, end: end, text: el.value.slice(start, end) });
	} else if (el && el.isContentEditable) {
		const sel = window.getSelection();
		let range = sel && sel.rangeCount ? sel.getRangeAt(0).cloneRange() : null;
		if (!range || range.collapsed || !el.contains(range.commonAncestorContainer)) {
			range = document.createRange();
			range.selectNodeContents(el);
		}
		Object.assign(t, { kind: 'ce', el: el, range: range, text: range.toString() });
	} else {
		t.text = String(window.getSelection() || '');
	}
	window.__breadlabLlmTarget = t;
	return { editable: t.kind !== 'none', text: t.text };
}

// captureTarget으로 기억한 자리에 text를 넣는다. 가능하면 execCommand로 넣어 되돌리기(Ctrl+Z)와 input 이벤트가 살아 있게 한다.
export function insertIntoTarget(text) {
	const t = window.__breadlabLlmTarget;
	if (!t || t.kind === 'none' || !t.el || !t.el.isConnected) return false;
	t.el.focus();
	if (t.kind === 'input') {
		t.el.setSelectionRange(t.start, t.end);
		let ok = false;
		try { ok = document.execCommand('insertText', false, text); } catch (e) { ok = false; }
		if (!ok || t.el.value.slice(t.start, t.start + text.length) !== text) {
			t.el.setRangeText(text, t.start, t.end, 'end');
			t.el.dispatchEvent(new Event('input', { bubbles: true }));
		}
		t.end = t.start + text.length;
		return true;
	}
	const sel = window.getSelection();
	sel.removeAllRanges();
	sel.addRange(t.range);
	let ok = false;
	try { ok = document.execCommand('insertText', false, text); } catch (e) { ok = false; }
	if (!ok) {
		t.range.deleteContents();
		t.range.insertNode(document.createTextNode(text));
		t.el.dispatchEvent(new Event('input', { bubbles: true }));
	}
	window.__breadlabLlmTarget = { kind: 'none', text: '' };
	return true;
}
