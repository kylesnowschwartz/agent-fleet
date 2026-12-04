// A harness's text tool lines (the relay's interrupt line) are not calls to the step tool
// (hooks/acp/steps.ts), so the agent list's row for the agent shows the latest one (run.ts and the
// AgentRow hook in register.ts).
export type Activity = { readonly step: string; readonly tools: number }

// A harness names its own tools: control characters (escape sequences) never reach the terminal.
export const stepOf = (line: string) =>
  line
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, '')
    .trim()
    .replace(/^▸\s*/, '')
    .replace(/\s+/g, ' ')
    .slice(0, 80)

// A model id as the person reads it: the text after the last slash, without a leading region prefix (us., eu., ap.).
export const shortModelOf = (model: string | undefined) => stepOf((model ?? '').split('/').at(-1) ?? '').replace(/^[a-z]{2}\./, '')
