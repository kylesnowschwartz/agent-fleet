---
name: delegate
description: "This skill should be loaded before starting a fleet:codex agent, or any fleet agent. It covers how to brief the worker, set its option lines, pick a model tier, run workers in parallel, steer them, and check what they hand back."
---

# Delegating to a fleet agent

A fleet agent runs another coding harness, such as the Codex CLI, as a Claude Code subagent.

## Brief it fully

The worker starts with no context. Every brief names:

- The goal.
- The exact folder: a git worktree for code changes.
- The files or area to touch.
- The constraints.
- The commands that prove the work.
- The commit rule: the worker commits its own work, one conventional commit per change, and does not push or merge.
- The report wanted: commits, test counts, judgement calls, and every sandbox block it met.

## Put option lines first

Option lines go at the very top of the prompt, one per line, before the task:

```
model: <tier or model id>
tools: read
thinking: <level>
```

- `model:` with a tier picks the newest listed model of that tier. With no model line, the agent runs the default tier. The agent type's description lists the tiers.
- `tools: read` makes the run read-only, for review or investigation.
- `thinking:` sets the reasoning effort.

A prompt of only `fleet-help` lists the options without running a worker.

## Choose a tier

- Fast tier: mechanical, fully specified edits only. Give it explicit steps, including the commit. It can stop at a sandbox error instead of requesting approval, or leave a commit undone.
- Balanced and workhorse tiers: ordinary coding.
- Frontier tier: the hardest work.

## Run workers in parallel

- Start parallel workers in one message.
- Give each worker its own worktree. A worktree has one git index, so a plain `git commit` sweeps in another worker's staged files.
- When two workers must share a worktree, tell each to commit only its own paths: `git commit -m "<message>" -- <paths>`.
- When one slice needs another's code to compile, run them in order.

## Steer a running worker

- `SendMessage` to the agent reaches the worker at its next step.
- A message starting `interrupt:` stops the current step first.
- After the worker finishes, a follow-up `SendMessage` continues the same worker with its context.
- Text typed into the agent's own view may not reach the worker; use `SendMessage`.

## Check the hand-back

- Treat the report as a claim: read the diff and run the tests yourself.
- The answer ends with the model that ran.
- A refusal or a denied permission is stated in the hand-back.

## Permissions

- Auto mode: the worker runs with the person's Codex permission profile, and Codex's own reviewer decides what leaves the sandbox.
- Other modes: a permission request shows as a dialog, except a plain `git add` or `git commit`.
- Plan mode and `tools: read` are read-only.
