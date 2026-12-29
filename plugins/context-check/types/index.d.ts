export type ContextFill = { tokens: number; window: number; percent: number }
export type RateLimitFill = { kind: string; percentUsed: number; resetsAt?: string }
export type Snapshot = { context: ContextFill | null; rateLimits: RateLimitFill[] }
export type CacheWindow = { at: number; ttl: '5m' | '1h' }

declare module 'claude-code' {
  interface PluginState {
    'context-check': { snapshot: Snapshot | null; cache: CacheWindow | null }
  }
}
