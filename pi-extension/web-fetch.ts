import type { ExtensionAPI } from '@earendil-works/pi-coding-agent'

// A research run's one web tool: GET an http or https URL and read it as text. It writes nothing to disk
// and runs no command. pi loads it only for `tools: research`, named in that run's --tools list.

export const TOOL = 'web_fetch'
export const TIMEOUT_MS = 20_000
// What is read off the wire, before any HTML is reduced to text.
export const MAX_BYTES = 2_000_000
// What the model gets back.
export const MAX_CHARS = 60_000

// Hosts on this machine or its private network: a research run reads the public web only. A name that
// resolves to such an address is not caught here.
const LOCAL_HOST = /^(localhost|.*\.localhost|.*\.local|0\.0\.0\.0|\[?::1?\]?|\[?f[cd][0-9a-f]{2}:.*|\[?fe80:.*)$/i
const PRIVATE_V4 = /^(127|10|0)\.|^192\.168\.|^169\.254\.|^172\.(1[6-9]|2\d|3[01])\./
const V4 = /^\d+\.\d+\.\d+\.\d+$/

export function refusalOf(raw: string): string | undefined {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return `${JSON.stringify(raw)} is not a URL.`
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return `only http and https URLs can be fetched, not ${url.protocol}`
  const host = url.hostname
  if (LOCAL_HOST.test(host) || (V4.test(host) && PRIVATE_V4.test(host)))
    return `${host} is a local or private address, which a research run does not fetch.`
  return undefined
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }
const decoded = (text: string) =>
  text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, name: string) => {
    if (name[0] === '#') {
      const code = name[1] === 'x' || name[1] === 'X' ? Number.parseInt(name.slice(2), 16) : Number.parseInt(name.slice(1), 10)
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole
    }
    return ENTITIES[name.toLowerCase()] ?? whole
  })

// HTML as readable text: no scripts, styles or markup, one line per block, a link's address after its text.
export function textOfHtml(html: string): string {
  const title = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1]?.trim()
  const body = html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style|noscript|svg|template|head|iframe)\b[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/<a\b[^>]*\bhref\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a\s*>/gi, (_, href: string, inner: string) =>
      href.startsWith('#') || href.startsWith('javascript:') ? inner : `${inner} (${href})`,
    )
    .replace(/<li\b[^>]*>/gi, '\n- ')
    .replace(/<(br|hr)\b[^>]*>/gi, '\n')
    .replace(
      /<\/?(p|div|section|article|main|header|footer|nav|aside|h[1-6]|ul|ol|table|tr|pre|blockquote|dl|dt|dd|figure)\b[^>]*>/gi,
      '\n',
    )
    .replace(/<\/t[dh]\s*>/gi, '\t')
    .replace(/<[^>]+>/g, '')
  const text = decoded(body)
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

// One fetch as the text the model reads; a failure throws with what went wrong, which pi reports as the
// call's error.
export async function fetchText(raw: string, signal?: AbortSignal, fetcher: typeof fetch = fetch): Promise<string> {
  const refused = refusalOf(raw)
  if (refused) throw new Error(`web_fetch refused ${raw}: ${refused}`)
  const timeout = AbortSignal.timeout(TIMEOUT_MS)
  const both = signal ? AbortSignal.any([signal, timeout]) : timeout
  let response: Response
  try {
    response = await fetcher(raw, {
      method: 'GET',
      redirect: 'follow',
      signal: both,
      headers: { accept: 'text/html,text/plain,*/*;q=0.5' },
    })
  } catch (error) {
    if (timeout.aborted) throw new Error(`web_fetch gave up on ${raw} after ${TIMEOUT_MS / 1000} seconds.`)
    throw new Error(`web_fetch could not fetch ${raw}: ${error instanceof Error ? error.message : String(error)}`)
  }
  // A redirect may land anywhere, so where it landed is checked too.
  const landed = response.url || raw
  const moved = landed !== raw ? refusalOf(landed) : undefined
  if (moved) throw new Error(`web_fetch refused ${raw}: it redirected to ${landed}, and ${moved}`)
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
