export type Choice = {
  model?: string
  tools?: string
  thinking?: string
}
declare module 'claude-code' {
  interface EngineInterface {
    fleetSteps: { wait: (input: { agentId: string; turnId: string }) => Promise<void> }
    fleetChildren: { wait: (input: { key: string }) => Promise<void> }
  }
}
