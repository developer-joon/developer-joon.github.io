// Builds the text that goes inside a QR code for each content type.

// Wi-Fi QR (ZXing format): \ ; , : " must be backslash-escaped.
export function escapeWifi(value) {
	return String(value).replace(/([\\;,:"])/g, '\\$1');
}

export function wifiPayload({ ssid, password = '', auth = 'WPA', hidden = false }) {
	const type = auth === 'nopass' ? 'nopass' : auth;
	let out = `WIFI:T:${type};S:${escapeWifi(ssid)};`;
	if (type !== 'nopass') out += `P:${escapeWifi(password)};`;
	if (hidden) out += 'H:true;';
	return out + ';';
}

// vCard 3.0 text value escaping (RFC 2426): backslash, comma, semicolon, newline.
export function escapeVcard(value) {
	return String(value)
		.replace(/\\/g, '\\\\')
		.replace(/,/g, '\\,')
		.replace(/;/g, '\\;')
		.replace(/\r\n|\r|\n/g, '\\n');
}

export function vcardPayload({ lastName = '', firstName = '', org = '', title = '', phone = '', email = '', url = '' }) {
	const fullName = [lastName, firstName].filter(Boolean).join(' ');
	const lines = ['BEGIN:VCARD', 'VERSION:3.0', `N:${escapeVcard(lastName)};${escapeVcard(firstName)};;;`, `FN:${escapeVcard(fullName)}`];
	if (org) lines.push(`ORG:${escapeVcard(org)}`);
	if (title) lines.push(`TITLE:${escapeVcard(title)}`);
	if (phone) lines.push(`TEL;TYPE=CELL:${escapeVcard(phone)}`);
	if (email) lines.push(`EMAIL;TYPE=INTERNET:${escapeVcard(email)}`);
	if (url) lines.push(`URL:${escapeVcard(url)}`);
	lines.push('END:VCARD');
	return lines.join('\r\n');
}

export function emailPayload({ to, subject = '', body = '' }) {
	const query = [];
	if (subject) query.push('subject=' + encodeURIComponent(subject));
	if (body) query.push('body=' + encodeURIComponent(body));
	return `mailto:${to.trim()}${query.length ? '?' + query.join('&') : ''}`;
}

export function telPayload(number) {
	return 'tel:' + String(number).replace(/[^\d+]/g, '');
}

export function urlPayload(url) {
	const trimmed = String(url).trim();
	return /^[a-z][a-z0-9+.-]*:/i.test(trimmed) ? trimmed : 'https://' + trimmed;
}
