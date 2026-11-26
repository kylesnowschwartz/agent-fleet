import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fetchText, MAX_BYTES, MAX_CHARS, refusalOf, textOfHtml } from '../web-fetch.ts'

type Fetcher = typeof fetch
const answering =
  (body: string | Uint8Array, init: ResponseInit & { url?: string } = {}): Fetcher =>
  async (input, options) => {
    assert.equal(options?.method, 'GET')
    const response = new Response(body, { headers: { 'content-type': 'text/html; charset=utf-8' }, ...init })
    Object.defineProperty(response, 'url', { value: init.url ?? String(input) })
    return response
  }

test('only public http and https URLs are fetched', () => {
  assert.equal(refusalOf('https://example.com/a'), undefined)
  assert.equal(refusalOf('http://10.example.com/'), undefined)
  assert.match(refusalOf('file:///etc/passwd') ?? '', /only http and https/)
  assert.match(refusalOf('ftp://example.com') ?? '', /only http and https/)
  assert.match(refusalOf('not a url') ?? '', /is not a URL/)
  for (const local of [
    'http://localhost:3000',
    'http://127.0.0.1',
    'http://192.168.1.4',
    'http://10.0.0.1',
    'http://[::1]/',
    'http://printer.local',
  ])
    assert.match(refusalOf(local) ?? '', /local or private/, local)
})

test('HTML becomes readable text: no scripts or styles, a block per line, links keep their address', () => {
  const html = `<!doctype html><html><head><title>A &amp; B</title><style>p{}</style></head><body>
    <script>alert(1)</script><h1>Heading</h1><p>One&nbsp;<a href="https://x.test/y">link</a> &lt;here&gt;</p>
    <ul><li>first</li><li>second</li></ul><!-- gone --></body></html>`
  assert.equal(textOfHtml(html), 'A & B\n\nHeading\n\nOne link (https://x.test/y) <here>\n\n- first\n- second')
})

test('a page is fetched with GET and comes back as text', async () => {
  const text = await fetchText('https://example.com/', undefined, answering('<p>hello</p>'))
  assert.equal(text, 'hello')
})

test('plain text and JSON come back as they are', async () => {
  const json = await fetchText(
    'https://example.com/a.json',
    undefined,
    answering('{"a":1}', { headers: { 'content-type': 'application/json' } }),
  )
  assert.equal(json, '{"a":1}')
})

test('a failure says what went wrong', async () => {
  await assert.rejects(
    fetchText('https://example.com/', undefined, answering('no', { status: 404, statusText: 'Not Found' })),
    /HTTP 404 Not Found/,
  )
  await assert.rejects(fetchText('file:///etc/passwd'), /web_fetch refused file:\/\/\/etc\/passwd: only http and https/)
  const image = answering(new Uint8Array([1, 2]), { headers: { 'content-type': 'image/png' } })
  await assert.rejects(fetchText('https://example.com/a.png', undefined, image), /it is image\/png, not text/)
  const down: Fetcher = async () => {
    throw new TypeError('fetch failed')
  }
  await assert.rejects(fetchText('https://example.com/', undefined, down), /could not fetch https:\/\/example.com\/: fetch failed/)
})

test('a redirect to a local address is refused', async () => {
  const redirected = answering('secret', { url: 'http://127.0.0.1/admin' })
  await assert.rejects(fetchText('https://example.com/', undefined, redirected), /redirected to http:\/\/127.0.0.1\/admin/)
})

test('a large body is read only up to the byte cap, and long text is cut with a note', async () => {
  const big = 'a'.repeat(MAX_BYTES + 10)
  const text = await fetchText('https://example.com/big.txt', undefined, answering(big, { headers: { 'content-type': 'text/plain' } }))
  assert.ok(text.startsWith('a'.repeat(MAX_CHARS)))
  assert.match(text, new RegExp(`Only the first ${MAX_BYTES} bytes were read. Cut at ${MAX_CHARS} of ${MAX_BYTES} characters.`))
})

test('a stopped call stops its fetch', async () => {
  const stop = new AbortController()
  const waiting: Fetcher = (_input, options) =>
    new Promise((_resolve, reject) => options?.signal?.addEventListener('abort', () => reject(new Error('aborted'))))
  const pending = fetchText('https://example.com/', stop.signal, waiting)
  stop.abort()
  await assert.rejects(pending, /aborted/)
})
