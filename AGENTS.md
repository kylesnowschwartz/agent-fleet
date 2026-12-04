# Working on fleet

## Harness parity

Every capability fleet offers for one harness works for every other harness.

A change that adds or changes any of these for one adapter ships the same capability for the other adapters in the same change, with tests for each adapter:

- an option line (`model:`, `tools:`, `thinking:`, `brief:` and any new one);
- a model file field;
- a model-selection rule, such as a name, a tier word or a `provider/id` form;
- a credential path.

When a harness cannot support a capability, the page under `docs/` that covers it states that limit.

## Checks

```
pnpm lint && pnpm test && pnpm test:relay && pnpm test:mcp && pnpm test:scripts
node scripts/contacts-check.mjs
```

`pnpm typecheck` needs the typings a `claude --plugin-dir .` session writes (see `docs/development.md`).
