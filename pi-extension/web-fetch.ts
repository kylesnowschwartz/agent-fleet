import { lookup } from 'node:dns/promises'
import { BlockList, isIP } from 'node:net'
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent'

// A research run's one web tool: GET an http or https URL and read it as text. It writes nothing to disk
// and runs no command. pi loads it only for `tools: research`, named in that run's --tools list.

export const TOOL = 'web_fetch'
export const TIMEOUT_MS = 20_000
// What is read off the wire, before any HTML is reduced to text.
export const MAX_BYTES = 2_000_000
// What the model gets back.
export const MAX_CHARS = 60_000

// A refused host is on this machine or a private network: a research run reads the public web only.
const LOCAL_NAME = /^(localhost|.*\.localhost|.*\.local|.*\.internal)$/i
const BLOCKED = new BlockList()
for (const [net, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['224.0.0.0', 3],
] as const)
  BLOCKED.addSubnet(net, prefix, 'ipv4')
for (const [net, prefix] of [
  ['::', 128],
  ['::1', 128],
  ['fc00::', 7],
  ['fe80::', 10],
  ['ff00::', 8],
  ['64:ff9b::', 96],
] as const)
  BLOCKED.addSubnet(net, prefix, 'ipv6')

// An IPv6 address that carries an IPv4 one (::ffff:a.b.c.d, ::a.b.c.d) is judged by the IPv4 address.
function embeddedV4(address: string): string | undefined {
  const m = /^::(?:ffff:)?(?:([0-9a-f]{1,4}):([0-9a-f]{1,4})|(\d+\.\d+\.\d+\.\d+))$/i.exec(address)
  if (!m) return undefined
  if (m[3]) return m[3]
  const hi = Number.parseInt(m[1] ?? '0', 16)
  const lo = Number.parseInt(m[2] ?? '0', 16)
  return `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`
}

export function isPrivateAddress(address: string): boolean {
  const bare = address.replace(/^\[|\]$/g, '').replace(/%.*$/, '')
  const v4 = isIP(bare) === 6 ? embeddedV4(bare) : bare
  if (v4 !== undefined && isIP(v4) === 4) return BLOCKED.check(v4, 'ipv4')
  return isIP(bare) === 6 ? BLOCKED.check(bare, 'ipv6') : false
}

// URL parsing writes every IPv4 form (decimal 2130706433, hex 0x7f.1, octal 0177.0.0.1) as a.b.c.d, so the
// literal checked here is the one fetch connects to.
export function refusalOf(raw: string): string | undefined {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return `${JSON.stringify(raw)} is not a URL.`
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return `only http and https URLs can be fetched, not ${url.protocol}`
  const host = url.hostname
  if (LOCAL_NAME.test(host) || isPrivateAddress(host)) return `${host} is a local or private address, which a research run does not fetch.`
  return undefined
}

export type Lookup = (host: string) => Promise<readonly { address: string }[]>
const systemLookup: Lookup = (host) => lookup(host, { all: true, verbatim: true })

// Every address the name resolves to must be public. fetch resolves the name again when it connects, so a
// name whose answer changes between this lookup and that connection can still reach a private address.
async function resolvedRefusal(raw: string, resolve: Lookup): Promise<string | undefined> {
  const refused = refusalOf(raw)
  if (refused) return refused
  const host = new URL(raw).hostname.replace(/^\[|\]$/g, '')
  if (isIP(host) !== 0) return undefined
  let addresses: readonly { address: string }[]
  try {
    addresses = await resolve(host)
  } catch (error) {
    return `${host} could not be resolved: ${error instanceof Error ? error.message : String(error)}`
  }
  if (addresses.length === 0) return `${host} resolves to no address.`
  const blocked = addresses.find((a) => isPrivateAddress(a.address))
  return blocked ? `${host} resolves to ${blocked.address}, a local or private address, which a research run does not fetch.` : undefined
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }
const decoded = (text: string) =>
  text.replace(/&(#x[0-9a-f]{1,8}|#\d{1,8}|[a-z]{1,10});/gi, (whole, name: string) => {
    if (name[0] === '#') {
      const code = name[1] === 'x' || name[1] === 'X' ? Number.parseInt(name.slice(2), 16) : Number.parseInt(name.slice(1), 10)
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole
    }
    return ENTITIES[name.toLowerCase()] ?? whole
  })

// HTML longer than this is cut before conversion.
export const MAX_HTML_CHARS = MAX_BYTES
const SKIPPED = new Set(['script', 'style', 'noscript', 'svg', 'template', 'head', 'iframe', 'title'])
const BLOCKS = new Set([
  'p',
  'div',
  'section',
  'article',
  'main',
  'header',
  'footer',
  'nav',
  'aside',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'ul',
  'ol',
  'table',
  'tr',
  'pre',
  'blockquote',
  'dl',
  'dt',
  'dd',
  'figure',
  'br',
  'hr',
])
const TAG = /^<(\/?)([a-zA-Z][a-zA-Z0-9-]*)/

// HTML as readable text: no scripts, styles or markup, one line per block, a link's address after its text.
// One pass over the input: each search starts where the last ended, so the time is linear in its length.
export function textOfHtml(input: string): string {
  const html = input.length > MAX_HTML_CHARS ? input.slice(0, MAX_HTML_CHARS) : input
  const lower = html.toLowerCase()
  const out: string[] = []
  const titleAt = lower.indexOf('<title')
  const titleOpen = titleAt < 0 ? -1 : html.indexOf('>', titleAt)
  const titleEnd = titleOpen < 0 ? -1 : lower.indexOf('</title', titleOpen)
  const title = titleEnd < 0 ? undefined : html.slice(titleOpen + 1, titleEnd).trim()
  let href: string | undefined
  let at = 0
  while (at < html.length) {
    const open = html.indexOf('<', at)
    if (open < 0) {
      out.push(html.slice(at))
      break
    }
    out.push(html.slice(at, open))
    if (html.startsWith('<!--', open)) {
      const close = html.indexOf('-->', open + 4)
      at = close < 0 ? html.length : close + 3
      continue
    }
    const close = html.indexOf('>', open + 1)
    if (close < 0) break
    const tag = TAG.exec(html.slice(open, Math.min(close + 1, open + 64)))
    at = close + 1
    if (!tag) continue
    const ending = tag[1] === '/'
    const name = (tag[2] ?? '').toLowerCase()
    if (!ending && SKIPPED.has(name)) {
      const end = lower.indexOf(`</${name}`, at)
      const after = end < 0 ? -1 : html.indexOf('>', end)
      at = after < 0 ? html.length : after + 1
      continue
    }
    if (name === 'a') {
      if (ending) {
        if (href && !href.startsWith('#') && !href.startsWith('javascript:')) out.push(` (${href})`)
        href = undefined
      } else href = /\bhref\s*=\s*["']([^"']+)["']/i.exec(html.slice(open, close))?.[1]
    } else if (name === 'li' && !ending) out.push('\n- ')
    else if ((name === 'td' || name === 'th') && ending) out.push('\t')
    else if (BLOCKS.has(name)) out.push('\n')
  }
  const text = decoded(out.join(''))
    .split('\n')
    .map((line) => line.replace(/[ \t\f\v\r]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  return title ? `${decoded(title)}\n\n${text}` : text
}

// The body, at most MAX_BYTES of it; cut says whether there was more.
async function bodyOf(response: Response): Promise<{ bytes: Uint8Array; cut: boolean }> {
  const reader = response.body?.getReader()
  if (!reader) return { bytes: new Uint8Array(), cut: false }
  const parts: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) return { bytes: joined(parts, size), cut: false }
    parts.push(value)
    size += value.byteLength
    if (size >= MAX_BYTES) {
      await reader.cancel().catch(() => {})
      return { bytes: joined(parts, size).slice(0, MAX_BYTES), cut: true }
    }
  }
}

function joined(parts: Uint8Array[], size: number): Uint8Array {
  const all = new Uint8Array(size)
  let at = 0
  for (const part of parts) {
    all.set(part, at)
    at += part.byteLength
  }
  return all
}

const TEXTUAL = /^(text\/|application\/(json|xml|xhtml\+xml|javascript|ld\+json|rss\+xml|atom\+xml)|[^;]*\+(json|xml))/i

export const MAX_REDIRECTS = 5
const REDIRECT = new Set([301, 302, 303, 307, 308])

// One fetch as the text the model reads; a failure throws with what went wrong, which pi reports as the
// call's error. Redirects are followed here, one hop at a time, each checked before it is requested.
export async function fetchText(
  raw: string,
  signal?: AbortSignal,
  fetcher: typeof fetch = fetch,
  resolve: Lookup = systemLookup,
): Promise<string> {
  const timeout = AbortSignal.timeout(TIMEOUT_MS)
  const both = signal ? AbortSignal.any([signal, timeout]) : timeout
  let url = raw
  let response!: Response
  for (let hop = 0; ; hop += 1) {
    const refused = await resolvedRefusal(url, resolve)
    if (refused)
      throw new Error(
        url === raw ? `web_fetch refused ${raw}: ${refused}` : `web_fetch refused ${raw}: it redirected to ${url}, and ${refused}`,
      )
    try {
      response = await fetcher(url, {
        method: 'GET',
        redirect: 'manual',
        signal: both,
        headers: { accept: 'text/html,text/plain,*/*;q=0.5' },
      })
    } catch (error) {
      if (timeout.aborted) throw new Error(`web_fetch gave up on ${raw} after ${TIMEOUT_MS / 1000} seconds.`)
      throw new Error(`web_fetch could not fetch ${url}: ${error instanceof Error ? error.message : String(error)}`)
    }
    const location = REDIRECT.has(response.status) ? response.headers.get('location') : null
    if (location === null) break
    await response.body?.cancel().catch(() => {})
    if (hop >= MAX_REDIRECTS) throw new Error(`web_fetch stopped at ${url}: more than ${MAX_REDIRECTS} redirects.`)
    url = new URL(location, url).href
  }
  const landed = url
  if (!response.ok) throw new Error(`web_fetch got HTTP ${response.status} ${response.statusText} from ${landed}.`)
  const type = response.headers.get('content-type') ?? ''
  if (type && !TEXTUAL.test(type)) throw new Error(`web_fetch read nothing from ${landed}: it is ${type.split(';')[0]}, not text.`)
  let read: { bytes: Uint8Array; cut: boolean }
  try {
    read = await bodyOf(response)
  } catch (error) {
    if (timeout.aborted) throw new Error(`web_fetch gave up reading ${landed} after ${TIMEOUT_MS / 1000} seconds.`)
    throw new Error(`web_fetch could not read ${landed}: ${error instanceof Error ? error.message : String(error)}`)
  }
  const body = new TextDecoder().decode(read.bytes)
  const html = /html/i.test(type) || (!type && /^\s*<(!doctype html|html)/i.test(body))
  const text = html ? textOfHtml(body) : body
  const shown = text.length > MAX_CHARS ? text.slice(0, MAX_CHARS) : text
  const notes = [
    landed !== raw ? `Redirected to ${landed}.` : '',
    read.cut ? `Only the first ${MAX_BYTES} bytes were read.` : '',
    text.length > MAX_CHARS ? `Cut at ${MAX_CHARS} of ${text.length} characters.` : '',
  ].filter(Boolean)
  return notes.length > 0 ? `${shown}\n\n[${notes.join(' ')}]` : shown
}

export default function (pi: ExtensionAPI) {
  pi.registerTool({
    name: TOOL,
    label: 'Web fetch',
    description: `Fetch a public http or https URL with GET and return its text; an HTML page comes back as readable text. At most ${MAX_CHARS} characters, ${TIMEOUT_MS / 1000} seconds per fetch. It cannot post, search or download files.`,
    promptSnippet: 'web_fetch: read a public web page or text file by URL',
    // A JSON schema, as TypeBox would build it: the extension imports nothing pi does not load itself.
    parameters: {
      type: 'object',
      properties: { url: { type: 'string', description: 'The http or https URL to fetch' } },
      required: ['url'],
      additionalProperties: false,
    } as never,
    async execute(_id: string, params: { url?: unknown }, signal: AbortSignal | undefined) {
      const text = await fetchText(typeof params.url === 'string' ? params.url : '', signal)
      return { content: [{ type: 'text' as const, text }], details: {} }
    },
  })
}
