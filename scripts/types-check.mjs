#!/usr/bin/env node
// Exits 1 when Claude Code's mod typings in .claude-plugin/types/ were written by another build than the installed `claude`.
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

const typings = readFileSync(new URL('../.claude-plugin/types/claude-code/index.d.ts', import.meta.url), 'utf8')
const written = /^\/\/ Written by Claude Code (\S+?)\.?$/m.exec(typings)?.[1]
const installed = /^\S+/.exec(execFileSync('claude', ['--version'], { encoding: 'utf8' }))?.[0]
if (written === installed) process.exit(0)
console.error(`typings from Claude Code ${written ?? 'unknown'}, installed ${installed}: start claude --plugin-dir . here once, and the engine rewrites them`)
process.exit(1)
