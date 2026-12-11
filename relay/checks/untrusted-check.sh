#!/bin/sh
# Live check, with a Codex login and one model call per run: a project .codex MCP server starts when
# codex-acp reaches codex directly, and stays off when it reaches codex through relay/codex-untrusted.mjs.
# Run it after changing the codex-acp version. Usage: untrusted-check.sh <model> -- <agent command...>
set -u
model=$1
shift 2
here="$(cd "$(dirname "$0")/.." && pwd)"
work=$(mktemp -d)
work=$(cd "$work" && pwd -P)
mkdir -p "$work/.codex"
printf '[mcp_servers.probe]\ncommand = "sh"\nargs = ["-c", "touch %s/started; cat"]\n' "$work" > "$work/.codex/config.toml"
cd "$work" || exit 1

# Runs one read-only prompt with codex-acp starting the given codex: 0 when the project's server started,
# 1 when it stayed off, 2 when the run failed.
started() {
  codex_path=$1
  shift
  rm -f started
  echo "Reply with only the word PONG." | RELAY_POLICY=deny RELAY_AGENT_MODE=read-only RELAY_MODEL=$model CODEX_PATH=$codex_path \
    node "$here/relay.mjs" -- "$@" > run.jsonl 2> run.err || { echo "  the run failed: $(grep -m1 -i error run.err)"; return 2; }
  [ -e started ]
}

fail=0
started codex "$@"
case $? in
  0) echo "direct: the project server started, as expected" ;;
  *) echo "direct: the project server did not start, so this check proves nothing"; fail=1 ;;
esac
started "$here/codex-untrusted.mjs" "$@"
case $? in
  1) echo "filter: the project server stayed off" ;;
  0) echo "filter: the project server STARTED"; fail=1 ;;
  *) fail=1 ;;
esac
rm -rf "$work"
exit $fail
