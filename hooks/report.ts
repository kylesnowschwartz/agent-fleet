import type { TurnStepChunk, TurnUsage } from 'claude-code'
import type { Adapter, Usage } from './adapter'
import type { Inbox } from './steer'
import { undeliveredNotice } from './steer'
import { answeredBy, type StepWriter } from './writer'

export type Totals = { -readonly [K in keyof Usage]: Usage[K] }
export type Finished = { signed: string; usage: TurnUsage | null; chunks: TurnStepChunk[] }

export function finish(args: {
  readonly adapter: Adapter
  readonly notices: readonly string[]
  readonly stopped: 'limit' | undefined
  readonly timeoutMinutes: number
  readonly report: string
  readonly answeredBy: string
  readonly failure: string
  readonly steered: number
  readonly inbox: Inbox | undefined
  readonly denied: readonly string[] // the permission requests refused during the run, as requestOf names them
  readonly total: Totals
  readonly writer: StepWriter // the run's: an answer said before its last step-ending chunk is said again
}): Finished {
  const name = args.adapter.name
  const chunks: TurnStepChunk[] = []
  let report = args.report
  const say = (t: string) => chunks.push(args.writer.say(t))
  if (!args.writer.spoke && !args.failure && report.trim()) say(report.trim())
  if (args.stopped === 'limit') {
    const partial = report.trim()
    const notice = `${name} ran past ${args.timeoutMinutes} minutes and was stopped.`
    report = partial ? `${partial}\n\n${notice}` : notice
    say(partial ? `\n\n${notice}` : notice)
  }
  if (args.failure) {
    report = args.failure
    say(`\n${args.failure}`)
  }
  if (args.notices.length > 0 && !args.failure) {
    const said = args.notices.join('\n')
    report = `${report.trim()}\n\n${said}`
    say(`\n\n${said}`)
  }
  const undelivered = undeliveredNotice(args.inbox, args.steered, name)
  if (undelivered) {
    const partial = report.trim()
    report = partial ? `${partial}\n\n${undelivered}` : undelivered
    say(`\n\n${undelivered}`)
  }
  if (args.denied.length > 0) {
    const refused = `${name} was denied permission to:\n${args.denied.map((request) => `- ${request}`).join('\n')}`
    const partial = report.trim()
    report = partial ? `${partial}\n\n${refused}` : refused
    say(`\n\n${refused}`)
  }
  const named = args.failure ? '' : args.answeredBy
  const usage: TurnUsage | null = named
    ? {
        model: named,
        input_tokens: args.total.input,
        output_tokens: args.total.output,
        cache_read_input_tokens: args.total.cacheRead,
        cache_creation_input_tokens: args.total.cacheWrite,
      }
    : null
  const answer = report.trim()
  // A genuine answer is always signed; an unknown model is said, never guessed.
  const signedBy = args.stopped === undefined && !args.failure
  const by = named === '' ? 'model not reported' : named
  const line = `\n\n${answeredBy(name, by)}`
  const signed = signedBy ? `${answer}${line}` : answer
  if (signedBy) say(line)
  return { signed, usage, chunks }
}
