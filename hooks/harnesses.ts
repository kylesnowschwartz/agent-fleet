import { codex } from './adapters/codex'

// The harnesses this plugin can drive; their names are derived from here, not listed twice.
export const HARNESSES = [codex] as const
export type HarnessName = (typeof HARNESSES)[number]['name']
