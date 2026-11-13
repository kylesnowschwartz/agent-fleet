import { codex } from './adapters/codex'
import { pi } from './adapters/pi'

// The harnesses this plugin can drive; their names are derived from here, not listed twice.
export const HARNESSES = [codex, pi] as const
export type HarnessName = (typeof HARNESSES)[number]['name']
