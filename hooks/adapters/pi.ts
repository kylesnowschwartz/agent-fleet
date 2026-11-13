import type { ExtensionAPI, JsonAgentSessionEvent } from '@earendil-works/pi-coding-agent'
import type { Choice } from '../../types'
import { cap, clip, compactionOutput, diffOf, diffRows, relative, tail } from '../acp/events'
import { isRecord } from '../acp/json'
import type { Adapter, Norm } from '../adapter'

// Each line must fail to compile. If pnpm-workspace.yaml drops the package a type lives
// in, the type silently stops checking anything and the line compiles: tsc then reports
// the unused @ts-expect-error, instead of passing misspelt fields.
type Of<K extends JsonAgentSessionEvent['type']> = Extract<JsonAgentSessionEvent, { type: K }>
type Reply = Extract<Of<'message_end'>['message'], { role: 'assistant' }>
export const typed = (e: {
  start: Of<'message_start'>
  end: Reply
  update: Of<'message_update'>
  tool: Of<'tool_execution_start'>
  api: ExtensionAPI
}) => [
  // @ts-expect-error a real message has no such field
  e.start.message.bogus,
  // @ts-expect-error a real Usage has no such field
  e.end.usage.bogus,
  // @ts-expect-error a real stop reason is a string
  e.end.stopReason.bogus,
  // @ts-expect-error a real update event has no such field
  e.update.assistantMessageEvent.bogus,
  // @ts-expect-error a real tool name is a string
  e.tool.toolName.bogus,
  // @ts-expect-error a real ExtensionAPI has no such member
  e.api.bogus,
]

const THINKING = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const

// A read-only run gets pi's reading tools only, and ignores the project's trust-gated .pi resources (-na):
// a project the person once trusted would otherwise load its extensions, which are code; -e extensions
// such as the inbox still load. --no-mcp: a tool list keeps MCP tools unless it names them.
const READ_ONLY = ['--tools', 'read,grep,find,ls', '-na', '--no-mcp']

// The flags that decide which model a run gets: the model check asks pi with the same ones.
const modelFlags = (choice: Choice, agentId: string) => [
  '--session-id',
  `pi-${agentId}`,
  ...(choice.model ? ['--model', choice.model] : []),
  ...(choice.tools === 'read' ? READ_ONLY : []),
]

// pi's openai-codex provider signs in with a ChatGPT account and calls ChatGPT's backend, which is
// outside OpenAI's guidance for third-party tools.
export const BLOCKED_PROVIDER = 'openai-codex'
export const blockedRefusal = (model: string) =>
  `pi would run ${model} through its ${BLOCKED_PROVIDER} provider, which signs in with a ChatGPT account and calls ChatGPT's backend. That is outside OpenAI's guidance for third-party tools, so fleet does not run it and this message did not run. Add a \`model:\` line for a model on another provider, such as one \`pi --list-models\` lists under google or anthropic.`

// get_state's answer: the model pi resolved from the same flags, session and settings as the run.
function modelRefusal(stdout: string): string | undefined {
  for (const line of stdout.split('\n')) {
    const raw = parse(line)
    if (raw?.type !== 'response' || raw.command !== 'get_state') continue
    const model = isRecord(raw.data) && isRecord(raw.data.model) ? raw.data.model : undefined
    if (typeof model?.provider !== 'string') return 'pi named no model it would run, so this message did not run. Add a `model:` line.'
    return model.provider === BLOCKED_PROVIDER ? blockedRefusal(`${model.provider}/${text(model.id)}`) : undefined
  }
  return 'pi did not say which model it would run, so this message did not run.'
}

function parse(line: string): Record<string, unknown> | undefined {
  try {
    const parsed: unknown = JSON.parse(line)
    return isRecord(parsed) && typeof parsed.type === 'string' ? parsed : undefined
  } catch {
    return undefined
  }
}

const text = (value: unknown) => (typeof value === 'string' ? value : '')

// pi's own tools as ACP kinds, so their rows draw and fold as Codex's do; any other tool (an extension's,
// an MCP server's) is `other`, titled with its arguments.
const KINDS: Record<string, string> = {
  read: 'read',
  edit: 'edit',
  write: 'edit',
  bash: 'execute',
  grep: 'search',
  find: 'search',
  ls: 'search',
}

function titleOf(tool: string, args: Record<string, unknown>): string {
  const path = text(args.path)
  switch (tool) {
    case 'read':
      return `Read ${path}`
    case 'edit':
      return `Edit ${path}`
    case 'write':
      return `Write ${path}`
    case 'bash':
      return text(args.command)
    case 'grep':
    case 'find':
      return [tool, text(args.pattern), path].filter(Boolean).join(' ')
    case 'ls':
      return ['ls', path].filter(Boolean).join(' ')
    default:
      return `${tool}: ${JSON.stringify(args)}`
  }
}

// What a finished tool returned: an edit as its changed lines (from the unified patch pi reports), a write
// as the lines it wrote, anything else as its text content. A command keeps the end of a long output, where
// an error usually is and where pi names a nonzero exit code. A failed write is its error: its lines never landed.
function outputOf(tool: string, args: Record<string, unknown>, result: unknown, failed: boolean, cwd: string): string {
  const r = isRecord(result) ? result : {}
  const path = relative(text(args.path), cwd)
  const patch = isRecord(r.details) ? text(r.details.patch) : ''
  const lines = patch.split('\n')
  // One file's patch: its ---/+++ header ends where the first hunk starts. A patch with no hunk falls
  // through to the text, which says what happened.
  const first = lines.findIndex((l) => l.startsWith('@@'))
  if (tool === 'edit' && first >= 0) {
    const hunks = lines.slice(first)
    return diffRows(
      path,
      hunks.filter((l) => l.startsWith('-') || l.startsWith('+')).map((l) => `${l[0]} ${l.slice(1)}`),
    )
  }
  if (tool === 'write' && !failed && typeof args.content === 'string') return diffOf(path, '', args.content)
  const said = (Array.isArray(r.content) ? r.content : []).flatMap((c) => (isRecord(c) && c.type === 'text' ? [text(c.text)] : []))
  const output = said.join('\n').trim()
  return tool === 'bash' ? tail(output, 2000) : cap(output, 2000)
}

export const pi = {
  name: 'pi',
  bin: 'pi',
  about: "pi CLI agent: any provider's model except pi's ChatGPT sign-in, pi's own tools (edits files); never asks you for permission.",
  // A table under a header row: provider, model, then its limits. The blocked provider's models are not offered.
  catalogue: {
    argv: ['pi', '--list-models'],
    ids: (stdout: string) =>
      stdout
        .split('\n')
        .slice(1)
        .map((line) => line.trim().split(/\s+/))
        .filter((cells): cells is [string, string, ...string[]] => cells.length >= 2 && cells[0] !== BLOCKED_PROVIDER)
        .map(([provider, model]) => `${provider}/${model}`),
  },
  tools: ['read', 'write'], // write: pi's default tools, the same as no tools line
  thinking: THINKING,
  // pi's own command, with the inbox extension: nothing to install.
  relay: {},
  // pi's RPC mode answers get_state without calling a model; stdin's end stops it.
  modelGuard: {
    argv: (choice, agentId) => {
      const flags = modelFlags(choice, agentId)
      return ['pi', '--mode', 'rpc', '--offline', ...flags, ...(flags.includes('--no-mcp') ? [] : ['--no-mcp'])]
    },
    stdin: '{"type":"get_state"}\n',
    refusal: modelRefusal,
  },
  start: ({ choice, prompt, agentId, root, inbox }) => ({
    argv: [
      'pi',
      '-p',
      '--mode',
      'json',
      '-e',
      `${root}/pi-extension/inbox.ts`,
      ...modelFlags(choice, agentId),
      ...(choice.thinking ? ['--thinking', choice.thinking] : []),
    ],
    env: { PI_INBOX: inbox ?? '' },
    input: prompt,
  }),
  events: () => {
    let cwd = ''
    // A call's arguments, for its output when it ends: a write's content is only in them.
    const args = new Map<string, Record<string, unknown>>()
    let compactions = 0
    return (line): Norm[] => {
      const raw = parse(line)
      // The session header, which is not one of pi's typed events, names the working folder.
      if (raw?.type === 'session' && typeof raw.cwd === 'string') cwd = raw.cwd.replace(/\/+$/, '')
      // The type is pi's promise about its output, not a check of it: fields stay optional-chained.
      const e = raw as JsonAgentSessionEvent | undefined
      switch (e?.type) {
        case 'message_start':
          if (e.message?.role !== 'assistant') return []
          return [{ k: 'message' }, { k: 'model', name: `${e.message.provider}/${e.message.model}` }]
        case 'message_end': {
          if (e.message?.role === 'user') return [{ k: 'steered' }]
          if (e.message?.role !== 'assistant') return []
          const u = e.message.usage
          const usage = { input: u?.input ?? 0, cacheRead: u?.cacheRead ?? 0, cacheWrite: u?.cacheWrite ?? 0, output: u?.output ?? 0 }
          return e.message.stopReason === 'error'
            ? [
                { k: 'usage', usage },
                { k: 'error', message: e.message.errorMessage ?? 'unknown error' },
              ]
            : [{ k: 'usage', usage }]
        }
        case 'message_update': {
          const d = e.assistantMessageEvent
          if (d?.type === 'text_delta' && typeof d.delta === 'string') return [{ k: 'text', t: d.delta }]
          if (d?.type === 'thinking_delta' && typeof d.delta === 'string') return [{ k: 'thinking', t: d.delta }]
          return []
        }
        case 'tool_execution_start': {
          const given = isRecord(e.args) ? e.args : {}
          const tool = text(e.toolName)
          // A call with no id cannot be matched to its end: it stays a text line.
          if (typeof e.toolCallId !== 'string') return [{ k: 'tool', t: `\n▸ ${clip(`${tool}: ${JSON.stringify(given)}`)}\n` }]
          args.set(e.toolCallId, given)
          const path = text(given.path)
          // Only an absolute path links to its file.
          const absolute = path.startsWith('/') ? path : path && cwd ? `${cwd}/${path}` : ''
          return [
            {
              k: 'call',
              id: e.toolCallId,
              kind: KINDS[tool] ?? 'other',
              title: clip(relative(titleOf(tool, given), cwd)),
              ...(absolute ? { path: absolute } : {}),
            },
          ]
        }
        // pi compacts its own context: a row, as Claude Code shows its own compaction.
        case 'compaction_start':
          compactions += 1
          return [{ k: 'call', id: `pi-compaction-${compactions}`, kind: 'compact', title: 'conversation' }]
        case 'compaction_end': {
          const r = e.result
          const why = e.reason === 'threshold' ? undefined : e.reason
          const output = r
            ? compactionOutput({ before: r.tokensBefore, after: r.estimatedTokensAfter, why, summary: r.summary })
            : e.errorMessage || (e.aborted ? 'Stopped.' : 'pi could not compact.')
          return [{ k: 'called', id: `pi-compaction-${compactions}`, output, failed: r === undefined }]
        }
        case 'tool_execution_end': {
          if (typeof e.toolCallId !== 'string') return []
          const given = args.get(e.toolCallId) ?? {}
          args.delete(e.toolCallId)
          const failed = e.isError === true
          return [{ k: 'called', id: e.toolCallId, output: outputOf(text(e.toolName), given, e.result, failed, cwd), failed }]
        }
        default:
          return []
      }
    }
  },
} as const satisfies Adapter
