// 사이드 패널이 멈추지 않도록 WebLLM 엔진을 워커에서 실행한다. WebLLM은 vendor/에 포함된 고정 버전(0.2.89)을 쓴다.
import { WebWorkerMLCEngineHandler } from './vendor/web-llm.js';

const handler = new WebWorkerMLCEngineHandler();
self.onmessage = (msg) => {
	handler.onmessage(msg);
};
