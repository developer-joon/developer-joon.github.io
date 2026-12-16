import { $, copyText, store, setStatus, debounce } from './devplus-common.js';
import { marked } from './vendor/marked-18.4.2.esm.js';
import DOMPurify from './vendor/purify-3.5.1.es.js';

const saved = store('markdown');
const input = $('#md-input');
const preview = $('#md-preview');
const status = $('#md-status');
const breaksBox = $('#md-breaks');

const SAMPLE = [
	'# 마크다운 미리보기',
	'',
	'**굵게**, *기울임*, ~~취소선~~, `인라인 코드`, [링크](https://www.breadlab.ai/tools/)',
	'',
	'## 표 (GFM)',
	'',
	'| 도구 | 설명 |',
	'|---|:---:|',
	'| diff | 텍스트 비교 |',
	'| cron | 스케줄 해석 |',
	'',
	'## 할 일 목록',
	'',
	'- [x] 표 지원',
	'- [ ] 할 일 체크',
	'',
	'```js',
	"console.log('hello');",
	'```',
	'',
	'> 인용문',
	'',
	'<script>alert("이 스크립트는 실행되지 않습니다")</script>',
].join('\n');

input.value = saved.get('draft', SAMPLE);
breaksBox.checked = saved.get('breaks', '0') === '1';

let lastHtml = '';

function render() {
	if (!DOMPurify.isSupported) {
		// Without a working sanitizer we never inject HTML.
		preview.textContent = '이 브라우저에서는 HTML 정리기(DOMPurify)를 쓸 수 없어 미리보기를 표시하지 않습니다.';
		lastHtml = '';
		return;
	}
	const raw = marked.parse(input.value, { gfm: true, breaks: breaksBox.checked, async: false });
	const fragment = DOMPurify.sanitize(raw, { USE_PROFILES: { html: true }, RETURN_DOM_FRAGMENT: true });
	preview.replaceChildren(fragment);
	lastHtml = DOMPurify.sanitize(raw, { USE_PROFILES: { html: true } });
}

const saveDraft = debounce(() => {
	saved.set('draft', input.value);
	setStatus(status, `임시 저장됨 (${new Date().toLocaleTimeString('ko-KR')}) · ${input.value.length.toLocaleString()}자`);
}, 600);

input.addEventListener('input', () => { render(); saveDraft(); });
breaksBox.addEventListener('change', () => { saved.set('breaks', breaksBox.checked ? '1' : '0'); render(); });
$('#md-copy-html').addEventListener('click', (event) => copyText(lastHtml, event.currentTarget));
$('#md-copy-md').addEventListener('click', (event) => copyText(input.value, event.currentTarget));
$('#md-clear').addEventListener('click', () => {
	if (!input.value || confirm('입력한 내용과 임시 저장본을 지울까요?')) {
		input.value = '';
		saved.remove('draft');
		render();
		setStatus(status, '지웠습니다.');
	}
});
$('#md-sample').addEventListener('click', () => { input.value = SAMPLE; render(); saveDraft(); });
render();
