// Runs the regex off the main thread so a catastrophic pattern can be killed.
const MAX_MATCHES = 1000;

self.onmessage = ({ data: { pattern, flags, text } }) => {
	let re;
	try {
		re = new RegExp(pattern, flags);
	} catch (err) {
		self.postMessage({ error: err.message });
		return;
	}
	const global = re.global || re.sticky;
	const unicode = re.unicode || re.unicodeSets;
	const matches = [];
	let truncated = false;
	let m;
	while ((m = re.exec(text)) !== null) {
		matches.push({ index: m.index, text: m[0], groups: m.slice(1), named: m.groups || null });
		if (!global) break;
		if (matches.length >= MAX_MATCHES) { truncated = true; break; }
		if (m[0] === '') {
			// Avoid an infinite loop on empty matches; step over a whole code point with the u flag.
			const code = text.codePointAt(re.lastIndex);
			re.lastIndex += unicode && code > 0xffff ? 2 : 1;
		}
	}
	self.postMessage({ matches, truncated });
};
