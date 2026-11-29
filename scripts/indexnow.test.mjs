import assert from 'node:assert/strict'
import test from 'node:test'
import { runCli, submitIndexNow } from './indexnow.mjs'

const KEY = '01234567-AbCdEfgh'
const HOST = 'www.breadlab.ai'
const KEY_LOCATION = `https://${HOST}/${KEY}.txt`
const URL = `https://${HOST}/blog/changed-post`
const valid = { host: HOST, key: KEY, keyLocation: KEY_LOCATION, urlList: [URL] }

function fakeResponse(status) {
  return { status }
}

async function rejectsBeforeFetch(overrides, errorPattern) {
  let fetchCalls = 0
  const fetch = async () => { fetchCalls += 1; return fakeResponse(200) }
  await assert.rejects(submitIndexNow({ ...valid, ...overrides, fetch }), errorPattern)
  assert.equal(fetchCalls, 0)
}

const invalidCases = [
  ['a missing options object', undefined, /options/i],
  ['a foreign host', { ...valid, host: 'breadlab.ai' }, /host/i],
  ['a non-string key', { ...valid, key: 123 }, /key/i],
  ['a short key', { ...valid, key: '1234567' }, /key/i],
  ['a key longer than 128 characters', { ...valid, key: 'a'.repeat(129) }, /key/i],
  ['key whitespace', { ...valid, key: '1234567 a' }, /key/i],
  ['key punctuation', { ...valid, key: '1234567_' }, /key/i],
  ['a relative keyLocation', { ...valid, keyLocation: `/${KEY}.txt` }, /keyLocation/i],
  ['an HTTP keyLocation', { ...valid, keyLocation: `http://${HOST}/${KEY}.txt` }, /keyLocation|https/i],
  ['a foreign keyLocation host', { ...valid, keyLocation: `https://evil.example/${KEY}.txt` }, /keyLocation|host/i],
  ['a keyLocation non-default port', { ...valid, keyLocation: `https://${HOST}:444/${KEY}.txt` }, /keyLocation|port/i],
  ['keyLocation credentials', { ...valid, keyLocation: `https://user:pass@${HOST}/${KEY}.txt` }, /keyLocation|credential/i],
  ['a keyLocation query', { ...valid, keyLocation: `${KEY_LOCATION}?key=${KEY}` }, /keyLocation|query/i],
  ['a keyLocation fragment', { ...valid, keyLocation: `${KEY_LOCATION}#key` }, /keyLocation|fragment/i],
  ['a mismatched key file', { ...valid, keyLocation: `https://${HOST}/different-key.txt` }, /keyLocation|key file/i],
  ['an encoded keyLocation pathname bypass', { ...valid, keyLocation: `https://${HOST}/%30${KEY.slice(1)}.txt` }, /keyLocation|key file/i],
  ['a non-array urlList', { ...valid, urlList: URL }, /urlList/i],
  ['an empty urlList', { ...valid, urlList: [] }, /urlList/i],
  ['more than 10,000 URLs', { ...valid, urlList: Array(10_001).fill(URL) }, /urlList|10.?000/i],
  ['a non-string URL', { ...valid, urlList: [123] }, /urlList|URL/i],
  ['a relative URL', { ...valid, urlList: ['/blog/changed-post'] }, /URL|absolute/i],
  ['an HTTP URL', { ...valid, urlList: [`http://${HOST}/blog/changed-post`] }, /URL|https/i],
  ['a foreign URL host', { ...valid, urlList: ['https://evil.example/blog/changed-post'] }, /URL|host/i],
  ['a URL non-default port', { ...valid, urlList: [`https://${HOST}:444/blog/changed-post`] }, /URL|port/i],
  ['URL credentials', { ...valid, urlList: [`https://user:pass@${HOST}/blog/changed-post`] }, /URL|credential/i],
  ['a URL query', { ...valid, urlList: [`${URL}?preview=1`] }, /URL|query/i],
  ['a URL fragment', { ...valid, urlList: [`${URL}#section`] }, /URL|fragment/i],
  ['duplicate canonical URLs', { ...valid, urlList: [URL, `https://${HOST}:443/blog/changed-post`] }, /duplicate/i],
]

for (const [label, input, expected] of invalidCases) {
  test(`rejects ${label} before fetch`, async () => {
    if (input === undefined) {
      let calls = 0
      await assert.rejects(submitIndexNow(), expected)
      assert.equal(calls, 0)
    } else {
      await rejectsBeforeFetch(input, expected)
    }
  })
}

test('checks the 10,000 URL limit before reading URL elements', async () => {
  let elementReads = 0
  const urlList = new Proxy(Array(10_001), {
    get(target, property, receiver) {
      if (typeof property === 'string' && /^\d+$/.test(property)) elementReads += 1
      return Reflect.get(target, property, receiver)
    },
  })
  await rejectsBeforeFetch({ urlList }, /10.?000/)
  assert.equal(elementReads, 0)
})

test('posts the validated URL snapshot without rereading caller elements', async () => {
  const evilUrl = 'https://evil.example/stolen'
  let elementReads = 0
  let payload
  const urlList = []
  Object.defineProperty(urlList, 0, {
    configurable: true,
    enumerable: true,
    get() {
      elementReads += 1
      return elementReads === 1 ? URL : evilUrl
    },
  })

  await submitIndexNow({
    ...valid,
    urlList,
    fetch: async (_endpoint, init) => { payload = JSON.parse(init.body); return fakeResponse(200) },
  })

  assert.deepEqual(payload.urlList, [URL])
  assert.equal(elementReads, 1)
})

test('copies URL indices without invoking the caller iterator', async () => {
  let iteratorCalls = 0
  let payload
  const urlList = [URL]
  urlList[Symbol.iterator] = () => {
    iteratorCalls += 1
    throw new Error('caller iterator must not run')
  }

  await submitIndexNow({
    ...valid,
    urlList,
    fetch: async (_endpoint, init) => { payload = JSON.parse(init.body); return fakeResponse(200) },
  })

  assert.equal(iteratorCalls, 0)
  assert.deepEqual(payload.urlList, [URL])
})

test('posts one exact ordered payload with fixed endpoint and headers', async () => {
  const secondUrl = `https://${HOST}/guides/seo/`
  const calls = []
  const result = await submitIndexNow({
    ...valid,
    urlList: [secondUrl, URL],
    fetch: async (...args) => { calls.push(args); return fakeResponse(200) },
  })
  assert.equal(result.status, 200)
  assert.equal(calls.length, 1)
  const [endpoint, init] = calls[0]
  assert.equal(endpoint, 'https://api.indexnow.org/indexnow')
  assert.equal(init.method, 'POST')
  assert.deepEqual(init.headers, { 'Content-Type': 'application/json; charset=utf-8' })
  assert.deepEqual(JSON.parse(init.body), {
    host: HOST,
    key: KEY,
    keyLocation: KEY_LOCATION,
    urlList: [secondUrl, URL],
  })
  assert.ok(init.signal instanceof AbortSignal)
})

for (const status of [200, 202]) {
  test(`accepts documented success status ${status}`, async () => {
    const result = await submitIndexNow({ ...valid, fetch: async () => fakeResponse(status) })
    assert.equal(result.status, status)
  })
}

test('rejects undocumented status without leaking credentials or response body', async () => {
  const responseSecret = 'response-body-secret'
  let error
  try {
    await submitIndexNow({
      ...valid,
      fetch: async () => ({ status: 422, text: async () => responseSecret }),
    })
  } catch (caught) { error = caught }
  assert.match(error?.message ?? '', /422/)
  assert.doesNotMatch(error.message, new RegExp(KEY))
  assert.doesNotMatch(error.message, /changed-post|response-body-secret/)
})

test('does not retry a rejected request', async () => {
  let calls = 0
  await assert.rejects(submitIndexNow({
    ...valid,
    fetch: async () => { calls += 1; throw new Error('offline secret detail') },
  }), error => {
    assert.match(error.message, /request failed/i)
    assert.doesNotMatch(error.message, /offline|secret|changed-post/)
    return true
  })
  assert.equal(calls, 1)
})

test('rejects an endpoint override and makes no request', async () => {
  await rejectsBeforeFetch({ endpoint: 'https://evil.example/indexnow' }, /endpoint/i)
})

test('composes the caller signal into the request signal', async () => {
  const controller = new AbortController()
  let requestSignal
  await submitIndexNow({
    ...valid,
    signal: controller.signal,
    fetch: async (_endpoint, init) => { requestSignal = init.signal; return fakeResponse(202) },
  })
  controller.abort()
  assert.equal(requestSignal.aborted, true)
})

function memoryWriter() {
  let text = ''
  return { write: chunk => { text += chunk }, read: () => text }
}

async function invokeCli(argv, env = {}) {
  let fetchCalls = 0
  const stdout = memoryWriter()
  const stderr = memoryWriter()
  const code = await runCli({
    argv,
    env,
    stdout,
    stderr,
    fetch: async () => { fetchCalls += 1; return fakeResponse(202) },
  })
  return { code, fetchCalls, stdout: stdout.read(), stderr: stderr.read() }
}

const env = { INDEXNOW_KEY: KEY, INDEXNOW_KEY_LOCATION: KEY_LOCATION }

test('dry-run validates, redacts the key and performs zero fetches', async () => {
  const result = await invokeCli(['--dry-run', '--url', URL], env)
  assert.equal(result.code, 0)
  assert.equal(result.fetchCalls, 0)
  assert.match(result.stdout, /DRY RUN/)
  assert.match(result.stdout, /www\.breadlab\.ai/)
  assert.match(result.stdout, /\[REDACTED\]\.txt/)
  assert.match(result.stdout, /URL count: 1/)
  assert.match(result.stdout, new RegExp(URL.replaceAll('.', '\\.')))
  assert.doesNotMatch(result.stdout + result.stderr, new RegExp(KEY))
})

test('submit mode requires both credential environment variables before fetch', async () => {
  for (const missingEnv of [
    {},
    { INDEXNOW_KEY: KEY },
    { INDEXNOW_KEY_LOCATION: KEY_LOCATION },
  ]) {
    const result = await invokeCli(['--submit', '--url', URL], missingEnv)
    assert.notEqual(result.code, 0)
    assert.equal(result.fetchCalls, 0)
    assert.doesNotMatch(result.stderr, new RegExp(KEY))
  }
})

test('submit mode sends only explicitly repeated URL arguments', async () => {
  const secondUrl = `https://${HOST}/guides/seo/`
  let captured
  const code = await runCli({
    argv: ['--submit', '--url', URL, '--url', secondUrl],
    env,
    stdout: memoryWriter(),
    stderr: memoryWriter(),
    fetch: async (_endpoint, init) => { captured = JSON.parse(init.body); return fakeResponse(202) },
  })
  assert.equal(code, 0)
  assert.deepEqual(captured.urlList, [URL, secondUrl])
})

const invalidCliCases = [
  ['no mode', ['--url', URL]],
  ['both modes', ['--dry-run', '--submit', '--url', URL]],
  ['an unknown argument', ['--dry-run', '--all']],
  ['a secret-bearing unknown argument', ['--dry-run', `--token=${KEY}`]],
  ['a missing --url value', ['--dry-run', '--url']],
  ['no explicit URL', ['--dry-run']],
  ['a positional URL', ['--dry-run', URL]],
]
for (const [label, argv] of invalidCliCases) {
  test(`CLI rejects ${label} without network`, async () => {
    const result = await invokeCli(argv, env)
    assert.notEqual(result.code, 0)
    assert.equal(result.fetchCalls, 0)
    assert.equal(result.stdout, '')
    assert.doesNotMatch(result.stderr, new RegExp(KEY))
  })
}
