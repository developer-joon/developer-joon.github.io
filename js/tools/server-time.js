// Ticketing server-time estimator for /tools/server-time/.
// The Supabase function reads a site's HTTP Date header (1 s resolution) and
// reports when it made the request on its own clock. Each probe narrows the
// interval of possible offsets (site clock - this device clock); probes are
// timed to land on the site's second boundary so the interval halves each time.

const FUNCTION_URL = 'https://uoexlthefwuawlbzxwik.supabase.co/functions/v1/server-time';
const STORAGE_KEY = 'breadlab.tools.server-time.settings';
const FALLBACK_SITES = [
	{ key: 'nol-ticket', label: 'NOL 티켓 (구 인터파크 티켓)' },
	{ key: 'melon-ticket', label: '멜론티켓' },
	{ key: 'yes24-ticket', label: 'YES24 티켓' },
	{ key: 'ticketlink', label: '티켓링크' },
	{ key: 'korail', label: '코레일' },
	{ key: 'srt', label: 'SRT' },
	{ key: 'timeticket', label: '타임티켓' },
	{ key: 'naver-booking', label: '네이버 예약' },
	{ key: 'weverse-shop', label: '위버스샵' },
	{ key: 'megabox', label: '메가박스' },
	{ key: 'lottecinema', label: '롯데시네마' },
];
const MAX_PROBES_PER_SYNC = 10;
const MAX_PROBES_PER_MINUTE = 30;
const MAX_FAILURES = 3;
const MIN_GAP_MS = 150;
const GOOD_ENOUGH_MS = 15; // stop once the half-width of the interval is this small
const KST_OFFSET_MS = 9 * 3600 * 1000; // Korea has no DST

const $ = (id) => document.getElementById(id);
const el = {
	site: $('st-site'), sync: $('st-sync'), siteLabel: $('st-site-label'),
	clock: $('st-clock'), time: $('st-time'), date: $('st-date'), status: $('st-status'),
	device: $('st-device'), offset: $('st-offset'), error: $('st-error'), rtt: $('st-rtt'),
	fn: $('st-fn'), target: $('st-target'), beep: $('st-beep'), flash: $('st-flash'),
	beepTest: $('st-beep-test'), countdown: $('st-countdown'),
};

const state = {
	samples: [],
	result: null, // estimate being built by the running sync
	shown: null, // last finished estimate; the clock keeps using it during a re-sync
	syncToken: 0,
	syncing: false,
	interrupted: false,
	probeLog: [], // timestamps of recent probes, for the per-minute cap
	prevRemaining: null,
};

// ---------- estimation (pure) ----------

// For one sample, device time t0..t1 brackets the call to the function.
// net = round trip minus the function's own time after it started the upstream
// request. With a symmetric path the upstream request started at t0 + net/2
// (device clock) and the site stamped its Date somewhere in the next `win` ms.
// Date is floor(site time), so: Date <= stampTime + offset < Date + 1000.
function estimate(samples) {
	let tightLo = -Infinity, tightHi = Infinity, looseLo = -Infinity, looseHi = Infinity;
	samples.forEach((s, i) => {
		const rtt = s.t1 - s.t0;
		const proc = Math.max(0, s.functionNow - s.fetchStartedAt);
		const net = Math.max(0, rtt - proc);
		const win = Math.max(0, s.fetchEndedAt - s.fetchStartedAt);
		// No assumption about the path: the upstream request started between t0 and t0 + net.
		looseLo = Math.max(looseLo, s.serverEpochMs - (s.t0 + net + win));
		looseHi = Math.min(looseHi, s.serverEpochMs + 1000 - s.t0);
		// The first call may include a cold start before the upstream request,
		// which breaks the symmetric-path assumption, so it only counts loosely.
		if (i === 0 && samples.length > 1) return;
		const start = s.t0 + net / 2;
		tightLo = Math.max(tightLo, s.serverEpochMs - (start + win));
		tightHi = Math.min(tightHi, s.serverEpochMs + 1000 - start);
	});
	if (looseLo > looseHi) return { consistent: false };
	const tightOk = tightLo <= tightHi;
	const lo = tightOk ? Math.max(tightLo, looseLo) : looseLo;
	const hi = tightOk ? Math.min(tightHi, looseHi) : looseHi;
	return {
		consistent: true,
		offset: (lo + hi) / 2,
		halfWidth: (hi - lo) / 2,
		looseHalfWidth: (looseHi - looseLo) / 2,
	};
}

function sampleStats(samples) {
	const nets = samples.map((s) => Math.max(0, (s.t1 - s.t0) - Math.max(0, s.functionNow - s.fetchStartedAt)));
	const rtts = samples.map((s) => s.t1 - s.t0);
	const wins = samples.map((s) => Math.max(0, s.fetchEndedAt - s.fetchStartedAt));
	// Device-clock error vs the function's clock, from the sample with the smallest net delay.
	let best = 0;
	nets.forEach((n, i) => { if (n < nets[best]) best = i; });
	const b = samples[best];
	const functionOffset = b.functionNow - (b.t1 - nets[best] / 2);
	return {
		rtt: median(rtts),
		win: median(wins),
		functionOffset,
		functionError: nets[best] / 2,
		// Expected device-clock delay from sending a probe to the site stamping its Date.
		lead: median(samples.map((s, i) => nets[i] / 2 + wins[i] / 2)),
	};
}

function median(values) {
	const sorted = [...values].sort((a, b) => a - b);
	const mid = Math.floor(sorted.length / 2);
	return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

// Send the next probe so the site stamps its Date right at a second boundary
// if the current estimate is correct; either outcome then cuts the interval.
function nextProbeAt(now, offset, lead) {
	const earliest = now + MIN_GAP_MS;
	const k = Math.ceil((earliest + lead + offset) / 1000);
	return k * 1000 - offset - lead;
}

// ---------- probing ----------

function sleep(ms) {
	return new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)));
}

function probesInLastMinute(now) {
	state.probeLog = state.probeLog.filter((t) => now - t < 60000);
	return state.probeLog.length;
}

async function probe(siteKey) {
	state.probeLog.push(Date.now());
	const t0 = Date.now();
	const response = await fetch(`${FUNCTION_URL}?site=${encodeURIComponent(siteKey)}`, { cache: 'no-store' });
	const t1 = Date.now();
	const body = await response.json().catch(() => ({}));
	if (!response.ok) throw new Error(body.error || `http_${response.status}`);
	return { t0, t1, ...body };
}

const ERROR_TEXT = {
	upstream_cached: '사이트가 CDN 캐시 응답을 돌려줘서 시각을 믿을 수 없습니다.',
	upstream_unreachable: '함수가 사이트에 접속하지 못했습니다(5초 제한).',
	upstream_no_date: '사이트 응답에 Date 헤더가 없습니다.',
	unknown_site: '지원하지 않는 사이트입니다.',
};

async function sync() {
	const token = ++state.syncToken;
	const siteKey = el.site.value;
	state.samples = [];
	state.result = null;
	state.syncing = true;
	state.interrupted = false;
	el.sync.disabled = true;
	let failures = 0;
	let lastError = '';

	try {
		for (let n = 0; n < MAX_PROBES_PER_SYNC; n++) {
			if (state.result && state.samples.length >= 3 && state.result.halfWidth <= GOOD_ENOUGH_MS) break;
			if (probesInLastMinute(Date.now()) >= MAX_PROBES_PER_MINUTE) {
				lastError = `대상 사이트 보호를 위해 1분에 ${MAX_PROBES_PER_MINUTE}회까지만 요청합니다. 잠시 뒤 다시 맞춰 주세요.`;
				break;
			}
			if (state.result) {
				const stats = sampleStats(state.samples);
				await sleep(nextProbeAt(Date.now(), state.result.offset, stats.lead) - Date.now());
			} else if (n > 0) {
				await sleep(MIN_GAP_MS + Math.random() * 100);
			}
			if (token !== state.syncToken) return;
			setStatus(`맞추는 중… (${n + 1}/${MAX_PROBES_PER_SYNC})`);

			let sample;
			try {
				sample = await probe(siteKey);
			} catch (error) {
				if (token !== state.syncToken) return;
				failures++;
				lastError = ERROR_TEXT[error.message] || '서버 시간 함수에 연결하지 못했습니다. 잠시 뒤 다시 시도해 주세요.';
				if (failures >= MAX_FAILURES) break;
				continue;
			}
			if (token !== state.syncToken) return;
			state.samples.push(sample);
			let result = estimate(state.samples);
			if (!result.consistent) {
				// Samples disagree by more than the error bounds allow: a load balancer
				// with unsynchronised servers, or a clock step. Start over from this sample.
				state.samples = [sample];
				result = estimate(state.samples);
				lastError = '응답마다 서버 시각이 어긋나 측정을 처음부터 다시 했습니다(여러 대의 서버가 서로 다른 시계를 쓰는 경우).';
			}
			state.result = result;
		}
	} finally {
		if (token === state.syncToken) {
			state.syncing = false;
			el.sync.disabled = false;
		}
	}

	if (token !== state.syncToken) return;
	if (!state.result) {
		setStatus(lastError || '측정하지 못했습니다.', true);
		return;
	}
	const r = state.result;
	state.shown = r;
	setStatus(`측정 완료: 샘플 ${state.samples.length}개. ${lastError}`.trim(), Boolean(lastError));
	renderStats(r);
}

function setStatus(text, isError = false) {
	el.status.textContent = text;
	el.status.className = isError ? 'tool-error' : 'tool-muted';
}

// ---------- rendering ----------

function pad(n, width = 2) {
	return String(n).padStart(width, '0');
}

function formatKst(ms) {
	const d = new Date(ms + KST_OFFSET_MS);
	return {
		time: `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}.${pad(d.getUTCMilliseconds(), 3)}`,
		date: `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} (KST)`,
	};
}

function formatDelta(ms, ahead, behind) {
	const word = ms >= 0 ? ahead : behind;
	return `${(Math.abs(ms) / 1000).toFixed(3)}초 ${word}`;
}

function renderStats(r) {
	const stats = sampleStats(state.samples);
	el.offset.textContent = `사이트 시계가 이 기기보다 ${formatDelta(r.offset, '빠름', '느림')}`;
	el.error.textContent = `±${Math.round(r.halfWidth)}ms (경로가 대칭이라고 가정하지 않으면 ±${Math.round(r.looseHalfWidth)}ms)`;
	el.rtt.textContent = `브라우저↔함수 ${Math.round(stats.rtt)}ms, 함수↔사이트 ${Math.round(stats.win)}ms (중앙값)`;
	el.fn.textContent = `이 기기 시계가 Supabase 서버보다 ${formatDelta(-stats.functionOffset, '빠름', '느림')} (±${Math.round(stats.functionError)}ms)`;
}

function clearStats() {
	for (const node of [el.offset, el.error, el.rtt, el.fn]) node.textContent = '-';
	el.time.textContent = '--:--:--.---';
	el.date.textContent = '';
}

function flash(long) {
	if (!el.flash.checked) return;
	el.clock.classList.remove('st-flash', 'st-flash--long');
	void el.clock.offsetWidth; // restart the animation
	el.clock.classList.add(long ? 'st-flash--long' : 'st-flash');
}

let audioContext = null;
function beep(long) {
	if (!el.beep.checked || !audioContext) return;
	const osc = audioContext.createOscillator();
	const gain = audioContext.createGain();
	const now = audioContext.currentTime;
	const duration = long ? 0.8 : 0.15;
	osc.frequency.value = long ? 1320 : 880;
	gain.gain.setValueAtTime(0.25, now);
	gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
	osc.connect(gain).connect(audioContext.destination);
	osc.start(now);
	osc.stop(now + duration);
}

function unlockAudio() {
	try {
		audioContext = audioContext || new AudioContext();
		audioContext.resume();
	} catch {
		audioContext = null;
	}
}

function parseTarget(value) {
	const m = /^(\d{2}):(\d{2})(?::(\d{2}))?/.exec(value || '');
	if (!m) return null;
	return (Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3] || 0)) * 1000;
}

function renderCountdown(serverNow) {
	const targetOfDay = parseTarget(el.target.value);
	if (targetOfDay === null) {
		el.countdown.textContent = '오픈 시각을 입력하면 서버 시각 기준으로 남은 시간을 보여 줍니다.';
		state.prevRemaining = null;
		return;
	}
	const kstNow = serverNow + KST_OFFSET_MS;
	const dayStart = kstNow - (((kstNow % 86400000) + 86400000) % 86400000);
	let target = dayStart + targetOfDay - KST_OFFSET_MS;
	if (serverNow - target > 60000) target += 86400000;
	const remaining = target - serverNow;

	const prev = state.prevRemaining;
	// The windows keep a frame that resumes after the tab was hidden from firing late.
	if (prev !== null && prev > 10000 && remaining <= 10000 && remaining > 9000) { beep(false); flash(false); }
	if (prev !== null && prev > 0 && remaining <= 0 && remaining > -1000) { beep(true); flash(true); }
	state.prevRemaining = remaining;

	if (remaining > 0) {
		const total = Math.ceil(remaining / 100) / 10;
		const h = Math.floor(total / 3600);
		const m = Math.floor((total % 3600) / 60);
		const s = (total % 60).toFixed(1).padStart(4, '0');
		el.countdown.textContent = `오픈까지 ${h ? `${h}시간 ` : ''}${pad(m)}분 ${s}초`;
	} else {
		el.countdown.textContent = `오픈 시각이 ${(-remaining / 1000).toFixed(1)}초 지났습니다.`;
	}
	el.countdown.classList.toggle('st-countdown--soon', remaining > 0 && remaining <= 10000);
}

function frame() {
	const now = Date.now();
	el.device.textContent = formatKst(now).time;
	const estimateNow = state.shown || state.result;
	if (estimateNow) {
		const serverNow = now + estimateNow.offset;
		const f = formatKst(serverNow);
		el.time.textContent = f.time;
		el.date.textContent = f.date;
		renderCountdown(serverNow);
	} else {
		state.prevRemaining = null;
		el.countdown.textContent = state.syncing ? '서버 시각을 맞추는 중입니다.' : '';
	}
	requestAnimationFrame(frame);
}

// ---------- settings ----------

function loadSettings() {
	try {
		return JSON.parse(localStorage.getItem(STORAGE_KEY)) || {};
	} catch {
		return {};
	}
}

function saveSettings() {
	try {
		localStorage.setItem(STORAGE_KEY, JSON.stringify({
			site: el.site.value,
			target: el.target.value,
			beep: el.beep.checked,
			flash: el.flash.checked,
		}));
	} catch {
		// Private mode: settings just are not remembered.
	}
}

async function loadSites() {
	try {
		const response = await fetch(`${FUNCTION_URL}?list=1`, { cache: 'no-store' });
		const body = await response.json();
		if (Array.isArray(body.sites) && body.sites.length) return body.sites;
	} catch {
		// Fall through to the built-in list.
	}
	return FALLBACK_SITES;
}

function renderSites(sites, selected) {
	el.site.replaceChildren(...sites.map((s) => {
		const option = document.createElement('option');
		option.value = s.key;
		option.textContent = s.label;
		return option;
	}));
	if (sites.some((s) => s.key === selected)) el.site.value = selected;
	el.siteLabel.textContent = el.site.selectedOptions[0]?.textContent || '';
}

async function init() {
	const settings = loadSettings();
	renderSites(FALLBACK_SITES, settings.site);
	el.target.value = settings.target || '';
	el.beep.checked = Boolean(settings.beep);
	el.flash.checked = settings.flash !== false;
	clearStats();
	requestAnimationFrame(frame);

	el.site.addEventListener('change', () => {
		el.siteLabel.textContent = el.site.selectedOptions[0]?.textContent || '';
		saveSettings();
		state.shown = null;
		clearStats();
		sync();
	});
	el.sync.addEventListener('click', () => sync());
	// Browsers only start audio after a user gesture; a saved "beep on" needs one click.
	document.addEventListener('pointerdown', () => { if (el.beep.checked) unlockAudio(); }, { once: true });
	el.target.addEventListener('change', () => { state.prevRemaining = null; saveSettings(); });
	el.flash.addEventListener('change', saveSettings);
	el.beep.addEventListener('change', () => { if (el.beep.checked) unlockAudio(); saveSettings(); });
	el.beepTest.addEventListener('click', () => {
		unlockAudio();
		const wasChecked = el.beep.checked;
		el.beep.checked = true;
		beep(false);
		el.beep.checked = wasChecked;
	});
	document.addEventListener('visibilitychange', () => {
		if (document.hidden && state.syncing) {
			state.syncToken++; // abandon the running sync; no probes while hidden
			state.syncing = false;
			state.interrupted = true;
			el.sync.disabled = false;
			setStatus('탭이 가려져서 측정을 멈췄습니다. 다시 보이면 이어서 맞춥니다.');
		} else if (!document.hidden && state.interrupted) {
			sync();
		}
	});

	const sites = await loadSites();
	renderSites(sites, el.site.value);
	if (!document.hidden) sync();
	else state.interrupted = true;
}

init();
