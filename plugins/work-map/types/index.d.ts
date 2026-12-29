export type TouchKind = 'read' | 'edit' | 'create'

/** 이번 세션에 읽거나 고친 파일 하나. */
export type FileNode = {
  /** 정규화한 절대 경로(식별자). */
  path: string
  /** 작업 디렉터리 기준 상대 경로, 홈 아래면 `~/…`. */
  rel: string
  group: string
  groupLabel: string
  reads: number
  edits: number
  isCreated: boolean
  firstSeq: number
  lastSeq: number
  /** `import Foo` 등 이름으로 가져온 모듈(모듈 그래프용). */
  modules: string[]
}

/** `from` 파일이 `to` 파일을 쓴다. */
export type DepEdge = { from: string; to: string }

export type Activity = { seq: number; path: string; kind: TouchKind; tool: string }

export type ViewMode = 'files' | 'modules' | 'list'

declare module 'claude-code' {
  interface PluginState {
    'work-map': {
      files: Shaped<FileNode[]>
      edges: Shaped<DepEdge[]>
      log: Shaped<Activity[]>
      view: ViewMode
    }
  }
}
