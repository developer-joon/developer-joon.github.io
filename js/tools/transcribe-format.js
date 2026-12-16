// Whisper 결과(chunks: [{ timestamp: [start, end], text }])를 화면용 텍스트와 SRT로 바꾼다.

function pad(n, size) {
	return String(n).padStart(size, '0');
}

export function formatTime(sec, sep) {
	const ms = Math.max(0, Math.round((sec || 0) * 1000));
	const h = Math.floor(ms / 3600000);
	const m = Math.floor((ms % 3600000) / 60000);
	const s = Math.floor((ms % 60000) / 1000);
	return pad(h, 2) + ':' + pad(m, 2) + ':' + pad(s, 2) + sep + pad(ms % 1000, 3);
}

// 마지막 조각은 끝 시각이 null로 올 수 있어 다음 조각의 시작이나 전체 길이로 채운다.
export function normalizeChunks(chunks, duration) {
	const list = (chunks || []).filter((c) => c && typeof c.text === 'string' && c.text.trim());
	return list.map((c, i) => {
		const start = c.timestamp && typeof c.timestamp[0] === 'number' ? c.timestamp[0] : 0;
		let end = c.timestamp && typeof c.timestamp[1] === 'number' ? c.timestamp[1] : null;
		if (end === null || end < start) {
			const next = list[i + 1];
			end = next && next.timestamp && typeof next.timestamp[0] === 'number' ? next.timestamp[0] : (duration || start);
		}
		return { start, end: Math.max(end, start), text: c.text.trim() };
	});
}

export function toTimestampedText(segments) {
	return segments.map((s) => '[' + formatTime(s.start, '.').slice(0, 8) + ' → ' + formatTime(s.end, '.').slice(0, 8) + '] ' + s.text).join('\n');
}

export function toSrt(segments) {
	return segments.map((s, i) => (i + 1) + '\n' + formatTime(s.start, ',') + ' --> ' + formatTime(s.end, ',') + '\n' + s.text + '\n').join('\n');
}
