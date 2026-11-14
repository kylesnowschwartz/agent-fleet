---
name: models
description: "Check the fleet model file against each harness's live model list, and update it on the person's choice."
disable-model-invocation: true
---

# Check the fleet model file

The model file `~/.claude/agent-fleet/models.json` names literal model ids. This check compares them with what each harness lists today.

1. Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/models-check.mjs"`. It prints JSON and changes no file. Per harness it gives:
   - `notListed`: names whose model the harness no longer lists;
   - `sameFamily`: other listed models of the same provider and family that no name uses (the family is the id with version numbers replaced by `#`; the check does not know which one is newer);
   - `thinkingUnsupported`: names with a `thinking` level on a model that the list says has no thinking support;
   - `unusedProviders`: providers in the list that no name uses;
   - `skipped`: harnesses not checked, and why.
2. Tell the person the differences in plain words, one line each. If there are none, say so and stop.
3. Ask which changes to make. Offer concrete edits, such as "point `fast` at `google/gemini-3.8-flash`" or "remove `thinking` from `kimi-fast`".
4. Edit the model file only for the changes the person chose. Keep its other entries and formatting.
5. Tell the person a new or changed name works at the next fleet agent start with no restart. The list of names in the agent type's description is from session start, so a restart is needed only to show new names there.

Never print credentials or environment variable values, and never edit the file without the person's choice.
