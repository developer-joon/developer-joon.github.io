// Runs the WebLLM engine off the main thread so the page stays responsive while the model works.
import { WebWorkerMLCEngineHandler } from 'https://cdn.jsdelivr.net/npm/@mlc-ai/web-llm@0.2.89/+esm';

const handler = new WebWorkerMLCEngineHandler();
self.onmessage = (msg) => {
	handler.onmessage(msg);
};
