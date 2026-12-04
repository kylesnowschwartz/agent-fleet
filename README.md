# fleet

A Claude Code plugin that adds the subagent types `fleet:codex` and `fleet:pi`. Claude writes the task; the Codex CLI or the pi CLI does the work with its own login and tools. The agent shows in Claude Code's agent list, streams its steps, and takes follow-up messages. Their work costs no Claude tokens.

## Set up

Needs Node 22.18 or later on PATH, and at least one of:

- the [Codex CLI](https://github.com/openai/codex) installed and signed in, and npm on PATH;
- the [pi CLI](https://github.com/earendil-works/pi) (`npm install -g @earendil-works/pi-coding-agent`) with a provider set up.

From a clone of this repository:

```
claude plugin marketplace add /path/to/agent-fleet
claude plugin install fleet@agent-fleet
```

Restart Claude Code afterwards, so it sees `codex` and `pi` on PATH; an agent type registers only for a CLI it finds. The first run installs Codex's ACP adapter, `@agentclientprotocol/codex-acp`, into `~/.claude/agent-fleet/acp/` with `npm ci` from the lockfile in `relay/codex-acp/`.

## Use

Ask in plain language: "Have codex review src/api". With no option lines a worker can do everything its harness allows: read and edit files, run commands, and search the web with the harness's own web tools. Optional lines at the top of the prompt set options, and carry over to that agent's follow-ups; `tools: read` makes a run read-only.

| Line | Effect |
| --- | --- |
| `model: <name>` | A model and thinking level named in the model file (see Settings) |
| `model: <model>` | The Codex model, on the default model provider of your Codex config |
| `model: <provider>/<id>` | Model `id` on the model provider `provider`, which must be a `[model_providers]` entry in your Codex config (`~/.codex/config.toml`), for example `daybreak/gpt-6-sol`. A provider name has only letters, digits, `_`, `-` and `.`; any other is refused. Tier words do not apply after the slash |
| `model: <tier>` | The newest model of that tier that Codex lists: `luna` (fast), `terra` (balanced), `sol` (workhorse) or `astra` (frontier); a tier with no listed model is refused. With no model line, the first message runs the model file's default, else the newest listed `sol` model, then Codex's own default when none is listed; follow-ups keep the agent's model |
| `tools: read` | Read-only, whatever the permission mode |
| `thinking: <level>` | Reasoning effort, `minimal` to `persistent`; an unknown level is refused |
| `brief: <path>` | Puts the text of that file before this message's task, for this message only; not kept for follow-ups. The path is absolute with no spaces (it cannot be quoted), and the file is at most 65,536 bytes; a relative, missing, unreadable or larger file is refused |
| `fleet-help` | Lists the options instead of running Codex |

For pi, a model line takes a pi `--model` pattern, best as `provider/id` from `pi --list-models`, the same form a Codex model line takes for a provider of the Codex config; pi has no tiers, and with no model line pi runs the model file's default, else its own default. `thinking:` takes `off` to `max`.

A message to a running agent reaches Codex or pi at its next step; a message starting `interrupt:` stops the current step first. Before that, a `Worker activity:` line records what the run did, from its tool calls: the files it changed, the commands it ran (as the harness titles them) and how many URLs it fetched, each list capped. A run that did none of these has no such line. A pi answer adds a `Worker tokens:` line after it, with the tokens the run's model calls sent and received, summed across the turn, and how many calls there were; a Codex answer has none, since Codex reports only its context size. An answer ends with the model the harness reports, or `model not reported`.

The worker process of an agent started with a name (`Agent({ name: 'worker-a' })`) gets that name in `FLEET_AGENT_NAME`, on every turn and when the agent is continued, so a tool server its harness starts can tell which worker it serves; an unnamed agent's process has no such variable. It also gets the model the run passes to the harness in `FLEET_AGENT_MODEL`, a model-file name resolved to its full id (`model: deep` gives `google/gemini-2.5-pro`); a run on the harness's own default model has no such variable.

The plugin's `fleet:delegate` skill tells Claude how to brief, run, steer and check a fleet agent; Claude loads it before starting the first one.

## Permissions

- **Read-only** (plan mode, or `tools: read`): Codex runs in its read-only sandbox with every MCP server and plugin switched off. It refuses to run in a project that has its own `.codex` folder, since Codex would load that folder's config as trusted.
- **Otherwise:** Codex works in its workspace sandbox and asks before going past it. Codex also edits outside a Git repository.
- A Codex question shows in Claude Code's dialog with only a one-time allow and a deny, so no approval outlives the run. No answer, or `claude -p`, is a deny. Bypass mode approves every question; don't-ask mode denies every one.
- Codex's sandbox keeps `.git` read-only, so it asks before each `git add` and `git commit`. In the default mode fleet allows a plain `git add` or `git commit` once without asking you, and shows it as a step. Anything else is asked: `--amend`, any option before the subcommand, shell operators or substitution, and every other git write.
- **Auto mode:** Codex runs with a permission profile from your Codex config, by default your config's own default profile, so the approver your config names decides what leaves the sandbox. With Codex's auto review that is its reviewer, not you, including for network requests if the profile allows them; a request the reviewer denies is blocked and does not reach you. Anything Codex still hands to fleet shows in the dialog. A read-only run stays read-only. With the setting `off`, auto mode asks you as the default mode does.
- The first prompt of a new Codex session opens with a short note from fleet, before your task: request approval and retry when the sandbox blocks a command, commit only its own work in its folder, and list every sandbox block in its report. A read-only run gets a read-only version without the commit line. When the folder holds `CLAUDE.md` and no `AGENTS.md`, the first prompt of a new Codex or pi session also tells the worker to read `CLAUDE.md`, which neither harness loads, and that the task wins where the two differ.
- When Codex starts its own subagent, fleet approves that `Agent` call without asking you.
- fleet's code registers `fleet:codex`; `agents/codex.md` declares the same agent so tools that identify a plugin's agents by their files, such as a permission gate on `Agent` calls, can find it.
- Codex loads your own `~/.codex` config and instructions files.
- **pi never asks for permission**, in any mode: there are no dialogs for a pi agent. Outside read-only it has pi's default tools (read, bash, edit, write) and runs them as you, with no sandbox; a project's `.pi` resources load only where you have trusted the project in pi.
- **pi read-only** (plan mode, or `tools: read`): pi gets only its `read`, `grep`, `find` and `ls` tools, no MCP servers, and none of the project's `.pi` resources. Your own pi extensions still load.

## Settings

In `/config`, or `pluginConfigs` in `settings.json`:

- `timeoutMinutes` (default 30): a longer run is stopped; its partial output is kept.
- `codexAutoProfile` (default `default`): the permission profile a Codex agent runs with when it starts while Claude Code is in auto mode. `default` is the default profile of your Codex config; a name picks another profile from that config; `off` keeps the dialog. A name with characters other than letters, digits, `_`, `-`, `.` and `:` is ignored, and fleet says so in its log at session start.
- `codexAcp` (default `pinned`): `pinned` installs the locked codex-acp, hash-checked, with no install scripts. `latest` installs the newest codex-acp from npm once per Claude Code session.

### Model file

`~/.claude/agent-fleet/models.json` is optional. It names model combinations for each harness, picked with a `model: <name>` line.

| Field | What it is |
| --- | --- |
| `<harness>` | A top-level key: `codex` or `pi` |
| `<harness>.models.<name>` | One combination; a name has only letters, digits, `_`, `-` and `.` |
| `model` | Required: a model id or `provider/id`, or for Codex a tier word, read as a `model:` line reads it |
| `thinking` | Optional: one of the harness's `thinking:` levels |
| `about` | Optional: what the combination is for, shown in the agent description; without it the description shows `model` |
| `<harness>.default` | Optional: the name a first message with no model line runs |

```json
{
  "pi": {
    "default": "fast",
    "models": {
      "fast": { "model": "google/gemini-2.5-flash", "thinking": "low", "about": "quick lookups and easy edits" },
      "deep": { "model": "google/gemini-2.5-pro", "thinking": "high" }
    }
  },
  "codex": { "models": { "review": { "model": "astra", "thinking": "high" } } }
}
```

A `model:` line's value is a name from the file first, then a tier word, then a model id. A combination's `thinking` applies unless the prompt has its own `thinking:` line. A first message with no model line runs the file's default, then the default tier, then the harness's own default. fleet reads the file at session start and again at each agent start, so a new or changed name works at the next agent start without a restart. The list of names in the agent type's description is from session start; a restart refreshes it. An invalid part (bad JSON, an unknown harness, a bad name, a missing `model`, a `thinking` level the harness does not take, a `default` that names no entry) is skipped, the rest is kept, and fleet logs one line per skipped part when it reads a changed file.

### Model file check

At session start, at most once a day per harness, fleet compares the file's ids with the model list it already fetches in the background, and logs one line naming each name whose id the harness no longer lists; an id on a provider the harness does not list at all (pi lists only providers it has a credential for; Codex lists only its default provider, so it lists no `provider/id`) is not reported. It records the time in `~/.claude/agent-fleet/models-checked.json` and stays silent when a harness cannot list its models.

When the harness's cached model list is not empty, the agent type's description leaves out each name whose id that list lacks, by the same rule. A run that names one still goes to the harness.

`/fleet:models` runs `node scripts/models-check.mjs`, shows the differences, and edits the model file only for the changes you choose. The script alone changes no file. For each harness in the model file whose CLI is on PATH, it runs the harness's model list command (`pi --list-models`, `codex debug models`) and reports:

- names whose model is not in the list (a Codex tier word is not checked);
- other listed models of the same provider and family that no name uses, where the family is the model id with each version number replaced by `#` (`gemini-3.7-flash` and `gemini-3.8-flash` are both `gemini-#-flash`); the check does not say which is newer;
- names with a `thinking` level on a model the list marks as having no thinking support;
- providers in the list that no name uses;
- harnesses it skipped, and why.

It prints JSON, or plain lines with `--text`. `--file <path>` reads another model file. It exits 0 when it ran, differences or not, and 2 for a bad argument or an unreadable or invalid model file.

Claude Code does not know a Codex model's context size and would stop the agent at 200k tokens. While a Claude model is the main one, fleet sets `CLAUDE_CODE_MAX_CONTEXT_TOKENS` to 1000000000, unless you set it yourself, and removes its own value when `/model` switches to a non-Claude model.

## Develop

`package.json` pins pnpm 12.15.0. Where corepack's pnpm shim fails, `npx -y pnpm@12.15.0 <script>` runs the same version.

```
pnpm install
pnpm typecheck   # needs Claude Code's mod typings in .claude-plugin/types/
pnpm lint        # Biome: format and lint
pnpm test        # claude plugin test . ; give it a throwaway HOME
pnpm test:relay  # the relay against a fake ACP agent, and each harness's agent file
pnpm test:mcp    # the step server
pnpm test:scripts  # the model file check against recorded list output
pnpm types:check   # the typings match the installed claude
node scripts/contacts-check.mjs   # the installed codex and pi still answer as fleet reads them
```

`scripts/contacts-check.mjs` probes each point where fleet relies on another party's format: `codex debug models`, `codex mcp list --json --disable plugins`, `codex app-server`, `pi --list-models`, every flag fleet passes to `pi -p --mode json` with the session line and the missing-credential line it prints, and a pi major version matching the one in `package.json`. It runs in an empty home with a cleared environment, needs no login and makes no model call, and takes the argv and parsers from `hooks/adapters/`. It prints one line per failed contact point and exits 1. Run it with `node`, not through pnpm: pnpm puts the type-only pi in `node_modules/.bin` ahead of the installed one.

`.github/workflows/contacts.yml` runs daily and by hand from the Actions tab. It installs the newest Claude Code, Codex CLI and pi, prints their versions, then runs the contact check and every test suite but `typecheck`, which needs the typings only an interactive session writes. It uses no secrets; GitHub's own notification reports a failed run.

To run the plugin from this folder, start `claude --plugin-dir .` here. For that session it takes the place of the installed copy, and Claude Code reloads the hooks module when a file changes, so a change needs no version bump and no reinstall. A release is needed only to update the copy that other sessions install.

The typings in `.claude-plugin/types/` are ignored by Git; Claude Code writes them for the running build when it loads the plugin with `--plugin-dir`. `claude plugin validate --strict .` does not pass on this checkout: it reports type errors for the dependencies when `node_modules` is absent, and a digest error when it is present.

How the parts fit:

- `relay/relay.mjs` is a committed bundle of `relay/src/relay.mts`, which drives an ACP agent and prints its updates as lines. Run `pnpm build:relay` after changing `relay/src/` or the ACP SDK version, and commit the result.
- `pi-extension/inbox.ts` is the pi extension every pi run loads: it delivers messages to a running agent from its inbox file.
- `relay/codex-acp/` is the lockfile codex-acp installs from; `hooks/install.ts` runs the install.
- `hooks/acp/` is the generic ACP client; `pnpm lint` fails if it imports anything outside its folder.
- `hooks/record.ts` keeps one record per agent in Claude Code's store, so an agent continued in a new process keeps its session, mode and last answer.
- Codex's tool calls reach Claude Code as calls to the MCP tool `step` (`mcp/step.mts`), which runs nothing: fleet answers each with what Codex reported.
- `relay/checks/` holds live checks to run by hand against a real ACP agent.

## Release

The plugin version sits in `.claude-plugin/plugin.json` and in the `fleet` entry of `.claude-plugin/marketplace.json`.

1. `pnpm bump-version patch` (or `minor`, `major`, or an exact version such as `0.8.0`) sets it in both files.
2. `pnpm check-version` exits nonzero when the files carry different versions.
3. Commit as `chore: release <version>`.

## Adding an adapter

A harness is added one of two ways:

- **It speaks the Agent Client Protocol (ACP)**, through an npm adapter package or from its own binary. It runs behind `relay/relay.mjs`, and `hooks/acp/` does the parsing. `hooks/adapters/codex.ts` is the worked example.
- **It has its own output format**, such as a JSON line stream. Its own command runs directly, and the adapter parses its lines into fleet's events (`Norm` in `hooks/acp/norm.ts`) and takes messages to a running agent its own way. `hooks/adapters/pi.ts` is the worked example: `pi --mode json`, and the `pi-extension/inbox.ts` extension that reads the inbox file.

Steps:

1. **Lock the ACP package (ACP over npm only).** Create `relay/<name>-acp/package.json` naming the package, and run `npm install --package-lock-only` there to write `package-lock.json`. `relay/codex-acp/` is the example.
2. **Write the adapter.** Create `hooks/adapters/<name>.ts` exporting `const <name> = { ... } as const satisfies Adapter`. The fields of `Adapter` (`hooks/adapter.ts`):

   | Field | What it is for |
   | --- | --- |
   | `name` | The agent type's suffix: `fleet:<name>` |
   | `bin` | The CLI that must be on PATH at session start for the agent type to register |
   | `about` | The first sentence of the agent type's description |
   | `catalogue` | The command that lists models, and `ids()` to parse its output |
   | `tiers` | Optional: tier words a `model:` line may give, each with what it is for, and `belongs()` to say whether a model id is in a tier; a tier picks the first matching id in `catalogue` order; `default` names the tier a first message with no model line runs, before the harness's own default |
   | `tools` | The values a `tools:` line may take, each with one sentence on what the worker can do under it; the first is the read-only one |
   | `thinking` | The values a `thinking:` line may take; empty refuses the line |
   | `modelRefused()` | Optional: given the resolved model value, why it cannot run; the message is refused with that text |
   | `unsafeReadOnly` | Optional: a project folder whose presence refuses a read-only run |
   | `readOnlyGuard` | Optional: a command run before a read-only run, whose output gives the environment that makes it safe |
   | `workerNote()` | Optional: a short text, given whether the run is read-only, put before the first prompt of an agent's harness session; without it the prompt goes unchanged |
   | `relay` | `{}` without an npm package; in the npm case, `install` with the folder name, package, lockfile paths from step 1, and entry script |
   | `start()` | The command a run spawns. ACP: call `acpStart()` from `hooks/acp/spec.ts` with an `AcpSpec` that maps permission modes to the agent's modes; `installed` is the entry script in the npm case. Own format: the harness's own argv, with the prompt as `input` |
   | `events()` | The line parser. ACP: return `relayEvents()` from `hooks/acp/events.ts`. Own format: a parser of its own |
   | `failure()` | Optional: turns a known exit and stderr into a plain message |

3. **Register it.** Add it to `HARNESSES` in `hooks/harnesses.ts`.
4. **Declare its agent file.** Create `agents/<name>.md` with `name: <name>` and a `description` in its front matter, as `agents/codex.md` does. `pnpm test:relay` fails for a registered harness without one.
5. **Test it.** Create `tests/adapters/<name>.test.ts`, modelled on `tests/adapters/codex.test.ts` (an npm install, the relay's output lines and the read-only guard), `tests/adapters/no-install.test.ts` (a binary that speaks ACP) or `tests/adapters/pi.test.ts` (its own format). If the install folder names a version, derive it from the pinned package file as `hooks/install.ts` does, and add a check like `relay/test/codex-acp-pin.test.mjs` that the lockfile matches that file.
6. **Prove it.** Run `pnpm typecheck`, `pnpm lint`, `pnpm test` and `pnpm test:relay`. For an ACP agent, run the live relay checks against the real agent: `RELAY_STEER=steering relay/checks/check.sh <workdir> <model> <bad-model> -- <agent command>` (`RELAY_STEER=prompt` for an agent without the steering extension). For its own format, run its real command once and feed the lines through `events()`.

Not covered by these steps: the `codexAcp` setting (`.claude-plugin/plugin.json`, read in `hooks/register.ts`) applies only to Codex, and the shared test helpers in `tests/helpers.ts` fake a Codex agent.

## Credit

Built from [claude-code-subagent-harnesses](https://github.com/SeanLF/claude-code-subagent-harnesses) by Sean Floyd, under the MIT licence in `LICENSE`. The relay bundles the [ACP TypeScript SDK](https://github.com/agentclientprotocol/typescript-sdk) (Apache-2.0) and zod (MIT); their licences are in `relay/THIRD_PARTY_LICENSES`.
