export type ProgressSource = 'model' | 'todo'

export type Progress = {
  summary: string
  percent: number
  source: ProgressSource
}

declare module 'claude-code' {
  interface PluginState {
    'task-progress': { progress: Progress | null; isDone: boolean; frame: number }
  }
}
