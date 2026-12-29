export type Note = {
  id: string
  text: string
  isTodo: boolean
  isDone: boolean
  createdAt: number
}

export type EntryMode = 'memo' | 'todo'

declare module 'claude-code' {
  interface PluginState {
    memo: { notes: Note[]; mode: EntryMode }
  }
}
