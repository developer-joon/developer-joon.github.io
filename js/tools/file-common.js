// Shared helpers for the browser-only file tools (image, exif, pdf, qr).
// Nothing here sends data anywhere: files are read with the File API and
// results are handed back as Blob object URLs that are revoked after use.

export function formatBytes(n) {
	if (!Number.isFinite(n)) return '-';
	if (n < 1024) return n + ' B';
	if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
	return (n / 1024 / 1024).toFixed(2) + ' MB';
}

export function baseName(filename) {
	const i = filename.lastIndexOf('.');
	return i > 0 ? filename.slice(0, i) : filename;
}

// Small DOM builder. Text is always set via textContent, never innerHTML.
export function el(tag, props = {}, children = []) {
	const node = document.createElement(tag);
	for (const [key, value] of Object.entries(props)) {
		if (value == null || value === false) continue;
		if (key === 'text') node.textContent = value;
		else if (key === 'className') node.className = value;
		else if (key.startsWith('on') && typeof value === 'function') node.addEventListener(key.slice(2), value);
		else node.setAttribute(key, value === true ? '' : value);
	}
	for (const child of [].concat(children)) {
		if (child == null || child === false) continue;
		node.append(child instanceof Node ? child : String(child));
	}
	return node;
}

// Wires a drop zone + hidden <input type=file> (+ optional clipboard paste).
// `accept(file)` filters files; `onFiles(files)` receives the accepted ones.
export function setupFilePicker({ zone, input, button, onFiles, accept = () => true, paste = false }) {
	const deliver = (list) => {
		const files = Array.from(list || []).filter(accept);
		if (files.length) onFiles(files);
	};
	if (button) button.addEventListener('click', () => input.click());
	input.addEventListener('change', () => {
		deliver(input.files);
		input.value = '';
	});
	zone.addEventListener('dragover', (event) => {
		event.preventDefault();
		zone.classList.add('is-dragover');
	});
	zone.addEventListener('dragleave', () => zone.classList.remove('is-dragover'));
	zone.addEventListener('drop', (event) => {
		event.preventDefault();
		zone.classList.remove('is-dragover');
		deliver(event.dataTransfer && event.dataTransfer.files);
	});
	if (paste) {
		document.addEventListener('paste', (event) => {
			const target = event.target;
			if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
			const files = event.clipboardData && event.clipboardData.files;
			if (files && files.length) {
				event.preventDefault();
				deliver(files);
			}
		});
	}
}

export function downloadBlob(blob, filename) {
	const url = URL.createObjectURL(blob);
	const link = el('a', { href: url, download: filename });
	document.body.append(link);
	link.click();
	link.remove();
	// Give the browser time to start the download before releasing the memory.
	setTimeout(() => URL.revokeObjectURL(url), 30000);
}

// Makes names unique inside one ZIP: a.jpg, a (2).jpg, ...
export function uniqueNames(names) {
	const seen = new Map();
	return names.map((name) => {
		const key = name.toLowerCase();
		const count = (seen.get(key) || 0) + 1;
		seen.set(key, count);
		if (count === 1) return name;
		const dot = name.lastIndexOf('.');
		return dot > 0 ? `${name.slice(0, dot)} (${count})${name.slice(dot)}` : `${name} (${count})`;
	});
}

// Decodes an image file with EXIF orientation applied.
// Falls back to <img>, which also honours orientation in current browsers.
export async function decodeImage(file) {
	if (typeof createImageBitmap === 'function') {
		try {
			return await createImageBitmap(file, { imageOrientation: 'from-image' });
		} catch (e) {
			// Fall through to <img> (e.g. older Safari without the options bag).
		}
	}
	const url = URL.createObjectURL(file);
	try {
		const img = new Image();
		img.src = url;
		await img.decode();
		return img;
	} finally {
		URL.revokeObjectURL(url);
	}
}

export function imageSize(source) {
	return {
		width: source.naturalWidth || source.width,
		height: source.naturalHeight || source.height,
	};
}

export function releaseImage(source) {
	if (source && typeof source.close === 'function') source.close();
}

export function canvasToBlob(canvas, type, quality) {
	return new Promise((resolve, reject) => {
		canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('이미지 인코딩에 실패했습니다.'))), type, quality);
	});
}

// Browsers silently fall back to PNG for unsupported encoder types,
// so check the type of the blob that actually comes back.
export async function canEncode(type) {
	try {
		const canvas = document.createElement('canvas');
		canvas.width = canvas.height = 2;
		const blob = await canvasToBlob(canvas, type, 0.8);
		return blob.type === type;
	} catch (e) {
		return false;
	}
}
