// WebLLM 엔진을 메인 스레드 밖에서 돌려, 생성 중에도 페이지가 멈추지 않게 한다.
import { WebWorkerMLCEngineHandler } from 'https://cdn.jsdelivr.net/npm/@mlc-ai/web-llm@0.2.89/+esm';

const handler = new WebWorkerMLCEngineHandler();
self.onmessage = (msg) => {
	handler.onmessage(msg);
};
