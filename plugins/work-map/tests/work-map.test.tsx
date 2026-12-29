import { describe, expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { On } from 'claude-code'

import { analyze, bashTargets, dependsOn, groupOf, layoutGraph, renderText, toSvg } from '../hooks/graph'

const CWD = '/Users/dev/app'

const SOURCES: Record<string, string> = {
  [`${CWD}/App/Features/Album/Domain/AlbumRepository.swift`]: [
    'import Foundation',
    'import Common',
    '// Album 은 주석 안에서만 언급되면 안 센다: NotUsed',
    'final class AlbumRepository {',
    '  struct State {}',
    '  func load() -> Album { Album(id: "AlbumMapper") }',
    '}',
  ].join('\n'),
  [`${CWD}/App/Features/Album/Domain/Album.swift`]: 'public struct Album {\n  let id: String\n}\n',
  [`${CWD}/App/Features/Album/View/AlbumView.swift`]: 'import SwiftUI\nstruct AlbumView: View {\n  let repo: AlbumRepository\n  var body: some View { Text("x") }\n}\n',
  [`${CWD}/Common/Sources/Logger.swift`]: 'enum Logger {}\n',
  [`${CWD}/README.md`]: '# readme\n',
}

// 실제 세션의 도구 유니온(MCP 포함)은 너무 커서 리터럴 인자 추론이 TS2589로 터진다: 느슨하게 넘긴다.
async function callTool($: Engine, input: { tool: string } & Record<string, unknown>): Promise<void> {
  await ($.tool as unknown as { call: (arg: unknown) => Promise<unknown> }).call(input)
}

const PANE = {
  plugin: 'work-map',
  component: 'Pane',
  requestId: 'work-map',
  props: { title: '작업 지도', isFocused: false, bodyColumns: 70, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} },
} as const

function serveWorld(on: On, written: Record<string, 'create' | 'update'> = {}) {
  on('command.register', () => ({ value: { command: 'work-map' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('fs.stat', (_, e) => {
    const src = SOURCES[e.path]
    if (src === undefined) throw new Error('ENOENT')
    return { value: { kind: 'file', size: src.length, mtimeMs: 1, isLink: false } }
  })
  on('fs.read', (_, e) => {
    const src = SOURCES[e.path]
    if (src === undefined) throw new Error('ENOENT')
    return { value: src }
  })
  on('tool.call', (_, e) => {
    const input = e as unknown as { tool: string; file_path?: string }
    if (input.tool === 'Write') return { result: { type: written[input.file_path ?? ''] ?? 'update', filePath: input.file_path ?? '', content: '', structuredPatch: [], originalFile: null } } as never
    return { result: {} } as never
  })
}

describe('graph', () => {
  test('Swift 최상위 타입만 선언으로 보고, 주석·문자열 속 이름은 참조로 세지 않는다', async () => {
    const repo = analyze('/a/AlbumRepository.swift', SOURCES[`${CWD}/App/Features/Album/Domain/AlbumRepository.swift`] ?? '')
    expect(repo.decls).toEqual(['AlbumRepository'])
    expect(repo.refs.has('Album')).toBe(true)
    expect(repo.refs.has('NotUsed')).toBe(false)
    expect(repo.refs.has('AlbumMapper')).toBe(false)
    expect(repo.modules).toEqual(['Foundation', 'Common'])
  })

  test('TS 상대 경로 import를 파일 의존으로 잇는다', async () => {
    const user = { path: '/m/hooks/register.tsx', an: analyze('/m/hooks/register.tsx', "import { a } from './graph'\nimport type { B } from '../types'\n") }
    const graph = { path: '/m/hooks/graph.ts', an: analyze('/m/hooks/graph.ts', 'export const a = 1') }
    const types = { path: '/m/types/index.d.ts', an: analyze('/m/types/index.d.ts', 'export type B = 1') }
    expect(dependsOn(user, graph)).toBe(true)
    expect(dependsOn(user, types)).toBe(true)
    expect(dependsOn(graph, user)).toBe(false)
  })

  test('모듈 묶음: Features/X는 한 단계 아래까지, 그 외는 앞 두 단계', async () => {
    expect(groupOf('App/Features/Album/Domain/A.swift').label).toBe('Features/Album')
    expect(groupOf('Common/Sources/Logger.swift').label).toBe('Common/Sources')
    expect(groupOf('README.md').label).toBe('(루트)')
  })

  test('Bash 명령에서 읽기·수정 대상을 뽑는다', async () => {
    expect(bashTargets("sed -n '1,20p' App/A.swift && cat B.swift | head -5")).toEqual([
      { path: 'App/A.swift', kind: 'read' },
      { path: 'B.swift', kind: 'read' },
    ])
    expect(bashTargets("sed -i '' 's/a.b/c/' C.swift")).toEqual([{ path: 'C.swift', kind: 'edit' }])
    expect(bashTargets("cat > D.swift <<'EOF'\nlet x = cat E.swift\nEOF")).toEqual([{ path: 'D.swift', kind: 'edit' }])
    expect(bashTargets('ls -la && git status')).toEqual([])
  })

  test('레이아웃: 화살표가 의존 대상을 가리키고, 순환도 그리며, 폭을 넘지 않는다', async () => {
    const node = (id: string, order: number) => ({ id, label: id, group: 'g', order, color: 0x60a5fa, fg: 0x01000000, bg: 0x01000000 })
    const nodes = [node('View', 0), node('Repository', 1), node('Model', 2), node('Mapper', 3)]
    const edges = [
      { from: 'View', to: 'Repository', isHot: false },
      { from: 'Repository', to: 'Model', isHot: true },
      { from: 'Repository', to: 'Mapper', isHot: false },
      { from: 'Mapper', to: 'Model', isHot: false },
      { from: 'Model', to: 'Repository', isHot: false },
    ]
    const layout = layoutGraph(nodes, edges, 40)
    const text = renderText(layout)
    expect(layout.columns <= 40).toBe(true)
    for (const name of ['View', 'Repository', 'Model', 'Mapper']) expect(text).toContain(name)
    expect(text).toContain('▼')
    expect(text).toContain('▲')
    const lines = text.split('\n')
    const row = (name: string) => lines.findIndex(line => line.includes(name))
    expect(row('View') < row('Repository')).toBe(true)
    expect(row('Repository') < row('Mapper')).toBe(true)

    const svg = toSvg(layout, 0x64748b)
    expect(svg.startsWith('<svg')).toBe(true)
    expect(svg).toContain('>Repository</text>')
    expect(svg).toContain('<polygon')
  })
})

describe('패널', () => {
  test('Read·Edit·Write·Bash로 만진 파일과 의존을 모아 터미널에선 Raster로 그린다', async ($, on) => {
    const clock = mock.clock(on)
    serveWorld(on, { [`${CWD}/App/Features/Album/View/AlbumView.swift`]: 'create' })
    await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })

    await callTool($, { tool: 'Read', file_path: `${CWD}/App/Features/Album/Domain/AlbumRepository.swift` })
    await callTool($, { tool: 'Edit', file_path: `${CWD}/App/Features/Album/Domain/Album.swift`, old_string: 'a', new_string: 'b' })
    await callTool($, { tool: 'Write', file_path: `${CWD}/App/Features/Album/View/AlbumView.swift`, content: 'x' })
    await callTool($, { tool: 'Bash', command: 'cat Common/Sources/Logger.swift missing.swift && head -3 README.md' })
    await clock.settle()

    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    expect((await ui.find({ type: 'Text', text: /파일 5 · 수정 2 · 의존 2 · 모듈 3/ }))?.text).toContain('파일 5')
    const raster = await ui.find({ type: 'Raster' })
    expect(raster?.props.key).toBe('graph')
    expect((await ui.find({ type: 'Text', text: /Logger/ }))?.text).toContain('Logger')
    expect((await ui.find({ type: 'Text', text: /#5 읽음 README\.md/ }))?.text).toContain('(Bash)')
    await ui.unmount()

    // 데스크톱은 Raster가 없어 Svg로 그린다(테스트 트리엔 Svg가 빈 칸으로만 잡혀 그림 자체는 toSvg 테스트로 본다).
    const desktop = await $.ui.mount({ ...PANE, surface: 'desktop' })
    expect(await desktop.find({ type: 'Raster' })).toBeUndefined()
    expect(await desktop.find({ type: 'Text', text: /아직 파일 사이 의존/ })).toBeUndefined()
    await desktop.unmount()
  })

  test('목록 보기는 모듈별 경로·쓰는 파일을, 모듈 보기는 import로 이어진 모듈을 보여 준다', async ($, on) => {
    const clock = mock.clock(on)
    serveWorld(on)
    await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
    await callTool($, { tool: 'Read', file_path: `${CWD}/App/Features/Album/Domain/AlbumRepository.swift` })
    await callTool($, { tool: 'Read', file_path: `${CWD}/App/Features/Album/Domain/Album.swift` })
    await callTool($, { tool: 'Read', file_path: `${CWD}/Common/Sources/Logger.swift` })
    await clock.settle()

    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    await ui.press({ key: 'view-list' })
    const markdown = await ui.find({ type: 'Markdown' })
    expect(String(markdown?.props.text)).toContain('`App/Features/Album/Domain/AlbumRepository.swift`')
    expect(String(markdown?.props.text)).toContain('씀 → Album.swift')

    await ui.press({ key: 'view-modules' })
    expect(await ui.find({ type: 'Raster' })).toBeDefined()
    await ui.unmount()
  })

  test('비우기 버튼은 지도를 비운다', async ($, on) => {
    const clock = mock.clock(on)
    serveWorld(on)
    await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
    await callTool($, { tool: 'Read', file_path: `${CWD}/README.md` })
    await clock.settle()

    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    await ui.press({ key: 'reset' })
    await clock.settle()
    expect((await ui.find({ type: 'Text', text: /아직 읽거나 고친 파일이 없습니다/ }))?.text).toContain('아직')
    await ui.unmount()
  })
})
