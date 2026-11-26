import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fetchText, isPrivateAddress, type Lookup, MAX_BYTES, MAX_CHARS, MAX_REDIRECTS, refusalOf, textOfHtml } from '../web-fetch.ts'

type Fetcher = typeof fetch
// Every name resolves to one public address, unless a test says otherwise.
const PUBLIC: Lookup = async () => [{ address: '93.184.216.34' }]
const answering =
  (body: string | Uint8Array, init: ResponseInit = {}): Fetcher =>
  async (_input, options) => {
    assert.equal(options?.method, 'GET')
    assert.equal(options?.redirect, 'manual')
    return new Response(body, { headers: { 'content-type': 'text/html; charset=utf-8' }, ...init })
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
    'http://2130706433/',
    'http://0x7f.1/',
    'http://0177.0.0.1/',
    'http://[::ffff:127.0.0.1]/',
    'http://[::ffff:a00:1]/',
    'http://[fd00::1]/',
    'http://[fe80::1]/',
    'http://[::]/',
    'http://0.0.0.0/',
  ])
    assert.match(refusalOf(local) ?? '', /local or private/, local)
})

test('addresses are judged by their range, an IPv4-mapped IPv6 one by its IPv4 address', () => {
  for (const address of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '169.254.169.254', '::1', 'fc00::1', '::ffff:192.168.0.1', '::ffff:7f00:1'])
    assert.equal(isPrivateAddress(address), true, address)
  for (const address of ['93.184.216.34', '2606:2800:220:1::1', '::ffff:5db8:d822']) assert.equal(isPrivateAddress(address), false, address)
})

test('a name that resolves to a private address is refused before any request', async () => {
  let requested = 0
  const fetcher: Fetcher = async () => {
    requested += 1
    return new Response('secret')
  }
  const mixed: Lookup = async () => [{ address: '93.184.216.34' }, { address: '127.0.0.1' }]
  await assert.rejects(fetchText('http://localtest.me/', undefined, fetcher, mixed), /resolves to 127.0.0.1, a local or private address/)
  assert.equal(requested, 0)
})

test('HTML becomes readable text: no scripts or styles, a block per line, links keep their address', () => {
  const html = `<!doctype html><html><head><title>A &amp; B</title><style>p{}</style></head><body>
    <script>alert(1)</script><h1>Heading</h1><p>One&nbsp;<a href="https://x.test/y">link</a> &lt;here&gt;</p>
    <ul><li>first</li><li>second</li></ul><!-- gone --></body></html>`
  assert.equal(textOfHtml(html), 'A & B\n\nHeading\n\nOne link (https://x.test/y) <here>\n\n- first\n- second')
})

test('HTML with unclosed tags converts in linear time', () => {
  const unclosed = `<p>a</p>${'<script>x'.repeat(180_000)}`
  const started = Date.now()
  assert.equal(textOfHtml(unclosed), 'a')
  textOfHtml('<div><a href="x">'.repeat(150_000))
  assert.ok(Date.now() - started < 2000, `took ${Date.now() - started} ms`)
})

test('a page is fetched with GET and comes back as text', async () => {
  const text = await fetchText('https://example.com/', undefined, answering('<p>hello</p>'), PUBLIC)
  assert.equal(text, 'hello')
})

test('plain text and JSON come back as they are', async () => {
  const json = await fetchText(
    'https://example.com/a.json',
    undefined,
    answering('{"a":1}', { headers: { 'content-type': 'application/json' } }),
    PUBLIC,
  )
  assert.equal(json, '{"a":1}')
})

test('a failure says what went wrong', async () => {
  await assert.rejects(
    fetchText('https://example.com/', undefined, answering('no', { status: 404, statusText: 'Not Found' }), PUBLIC),
    /HTTP 404 Not Found/,
  )
  await assert.rejects(fetchText('file:///etc/passwd'), /web_fetch refused file:\/\/\/etc\/passwd: only http and https/)
  const image = answering(new Uint8Array([1, 2]), { headers: { 'content-type': 'image/png' } })
  await assert.rejects(fetchText('https://example.com/a.png', undefined, image, PUBLIC), /it is image\/png, not text/)
  const down: Fetcher = async () => {
    throw new TypeError('fetch failed')
  }
  await assert.rejects(fetchText('https://example.com/', undefined, down, PUBLIC), /could not fetch https:\/\/example.com\/: fetch failed/)
  const unknown: Lookup = async () => {
    throw new Error('ENOTFOUND')
  }
  await assert.rejects(fetchText('https://nowhere.test/', undefined, down, unknown), /nowhere.test could not be resolved: ENOTFOUND/)
})

// A fetcher that answers each URL from a table, and records each URL it was asked for.
function site(pages: Record<string, () => Response>) {
  const asked: string[] = []
  const fetcher: Fetcher = async (input, options) => {
    assert.equal(options?.redirect, 'manual')
    asked.push(String(input))
    const page = pages[String(input)]
    return page ? page() : new Response('missing', { status: 404 })
  }
  return { asked, fetcher }
}
const moved = (location: string) => () => new Response(null, { status: 302, headers: { location } })

test('each redirect hop is checked before it is requested, so a hop to a private address is never fetched', async () => {
  const { asked, fetcher } = site({ 'https://example.com/': moved('http://127.0.0.1/admin') })
  await assert.rejects(fetchText('https://example.com/', undefined, fetcher, PUBLIC), /it redirected to http:\/\/127.0.0.1\/admin/)
  assert.deepEqual(asked, ['https://example.com/'])
  const resolving: Lookup = async (host) => [{ address: host === 'inside.test' ? '10.0.0.5' : '93.184.216.34' }]
  const named = site({ 'https://example.com/': moved('http://inside.test/') })
  await assert.rejects(fetchText('https://example.com/', undefined, named.fetcher, resolving), /resolves to 10.0.0.5/)
  assert.deepEqual(named.asked, ['https://example.com/'])
})

test('a public redirect is followed, with a relative location, and the note says where it landed', async () => {
  const { fetcher } = site({
    'https://example.com/': moved('/next'),
    'https://example.com/next': () => new Response('<p>there</p>', { headers: { 'content-type': 'text/html' } }),
  })
  assert.equal(await fetchText('https://example.com/', undefined, fetcher, PUBLIC), 'there\n\n[Redirected to https://example.com/next.]')
})

test(`more than ${MAX_REDIRECTS} redirects stop the fetch`, async () => {
  const loop = site({ 'https://example.com/': moved('https://example.com/') })
  await assert.rejects(fetchText('https://example.com/', undefined, loop.fetcher, PUBLIC), /more than 5 redirects/)
  assert.equal(loop.asked.length, MAX_REDIRECTS + 1)
})

test('a large body is read only up to the byte cap, and long text is cut with a note', async () => {
  const big = 'a'.repeat(MAX_BYTES + 10)
  const text = await fetchText(
    'https://example.com/big.txt',
    undefined,
    answering(big, { headers: { 'content-type': 'text/plain' } }),
    PUBLIC,
  )
  assert.ok(text.startsWith('a'.repeat(MAX_CHARS)))
  assert.match(text, new RegExp(`Only the first ${MAX_BYTES} bytes were read. Cut at ${MAX_CHARS} of ${MAX_BYTES} characters.`))
})

test('a stopped call stops its fetch', async () => {
  const stop = new AbortController()
  const waiting: Fetcher = (_input, options) =>
    new Promise((_resolve, reject) => options?.signal?.addEventListener('abort', () => reject(new Error('aborted'))))
  const pending = fetchText('https://example.com/', stop.signal, waiting, PUBLIC)
  await new Promise((resolve) => setTimeout(resolve, 10))
  stop.abort()
  await assert.rejects(pending, /aborted/)
})
