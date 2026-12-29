import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Activity, DepEdge, FileNode, TouchKind, ViewMode } from '../types'
import {
  DEFAULT_COLOR,
  EDGE_COLOR,
  HOT_COLOR,
  analyze,
  basename,
  bashTargets,
  dependsOn,
  dirname,
  displayPath,
  groupOf,
  hex,
  isAnalyzable,
  layoutGraph,
  normalizePath,
  rasterize,
  safeLabel,
  toSvg,
} from './graph'
import type { Analysis, GraphEdge, GraphNode } from './graph'

const PANE = 'work-map'
const TITLE = '작업 지도'
const MAX_FILES = 300
const MAX_LOG = 60
const MAX_ANALYZE_BYTES = 1_000_000

const files = atom({ plugin: 'work-map', key: 'files' } as const, [], { shape: 'files-1' })
const edges = atom({ plugin: 'work-map', key: 'edges' } as const, [], { shape: 'edges-1' })
const log = atom({ plugin: 'work-map', key: 'log' } as const, [], { shape: 'log-1' })
const view = atom({ plugin: 'work-map', key: 'view' } as const, 'files')

type Dollar = EngineInterface
type Target = { path: string; kind: TouchKind; mustExist: boolean }

const PALETTE = [0x60a5fa, 0xa78bfa, 0xf472b6, 0x22d3ee, 0x2dd4bf, 0x818cf8, 0xfb7185, 0x38bdf8, 0xc084fc, 0x94a3b8]
const EDITED_COLOR = 0xf59e0b
const CREATED_COLOR = 0x22c55e
const LATEST_FG = 0x111111
const SVG_READ_COLOR = 0x64748b
const CODE_EXT = /\.(?:swift|kt|java|scala|cs|py|ts|tsx|js|jsx|mjs|cjs)$/
const NOISE = ['/tool-results/', '/bundled-skills/', '/.git/', '/node_modules/', '/DerivedData/', '/.claude-plugin/types/']

// 모듈 변수는 리로드마다 새로 시작한다: cwd는 session.start가 다시 채우고, 분석 캐시는 필요할 때 다시 읽는다.
let cwd = '/'
const cache = new Map<string, { mtime: number; an: Analysis }>()
let queue: Promise<void> = Promise.resolve()

const KIND_LABEL: Record<TouchKind, string> = { read: '읽음', edit: '수정', create: '생성' }

function isNoise(path: string): boolean {
  return NOISE.some(part => path.includes(part))
}

async function analysisOf($: Dollar, path: string, isFresh: boolean): Promise<Analysis | null> {
  if (!isAnalyzable(path)) return null
  const cached = cache.get(path)
  if (cached !== undefined && !isFresh) return cached.an
  try {
    const stat = await $.fs.stat(path)
    if (stat.kind !== 'file' || stat.size > MAX_ANALYZE_BYTES) return null
    if (cached !== undefined && cached.mtime === stat.mtimeMs) return cached.an
    const an = analyze(path, await $.fs.read(path))
    cache.set(path, { mtime: stat.mtimeMs, an })
    return an
  } catch {
    cache.delete(path)
    return null
  }
}

/** 파일 하나를 지도에 올리고, 이미 올라온 파일들과의 의존을 다시 잰다. */
async function touch($: Dollar, target: Target, tool: string): Promise<void> {
  const path = normalizePath(target.path.startsWith('/') ? target.path : `${cwd}/${target.path}`)
  if (isNoise(path)) return
  if (target.mustExist) {
    const stat = await $.fs.stat(path).catch(() => null)
    if (stat === null || stat.kind !== 'file') return
  }
  const rel = displayPath(path, cwd)
  const group = groupOf(rel)
  const an = await analysisOf($, path, true)
  let seq = 0
  await update($, files, list => {
    seq = list.reduce((max, node) => Math.max(max, node.lastSeq), 0) + 1
    const found = list.find(node => node.path === path)
    const base: FileNode = found ?? {
      path,
      rel,
      group: group.key,
      groupLabel: group.label,
      reads: 0,
      edits: 0,
      isCreated: false,
      firstSeq: seq,
      lastSeq: seq,
      modules: [],
    }
    const next: FileNode = {
      ...base,
      reads: base.reads + (target.kind === 'read' ? 1 : 0),
      edits: base.edits + (target.kind === 'read' ? 0 : 1),
      isCreated: base.isCreated || target.kind === 'create',
      lastSeq: seq,
      modules: an?.modules ?? base.modules,
    }
    return [...list.filter(node => node.path !== path), next].slice(-MAX_FILES)
  })
  await update($, log, list => [...list, { seq, path, kind: target.kind, tool }].slice(-MAX_LOG))

  const others = (await read($, files)).filter(node => node.path !== path)
  const considered = new Set<string>()
  const found: DepEdge[] = []
  for (const node of others) {
    considered.add(node.path)
    if (an === null) continue
    const other = await analysisOf($, node.path, false)
    if (other === null) continue
    if (dependsOn({ path, an }, { path: node.path, an: other })) found.push({ from: path, to: node.path })
    if (dependsOn({ path: node.path, an: other }, { path, an })) found.push({ from: node.path, to: path })
  }
  await update($, edges, list => [
    ...list.filter(edge => !((edge.from === path && considered.has(edge.to)) || (edge.to === path && considered.has(edge.from)))),
    ...found,
  ])
}

function targetsOf(tool: string, input: Record<string, unknown>, result: unknown): Target[] {
  const text = (value: unknown) => (typeof value === 'string' && value !== '' ? value : null)
  const one = (value: unknown, kind: TouchKind): Target[] => {
    const path = text(value)
    return path === null ? [] : [{ path, kind, mustExist: false }]
  }
  switch (tool) {
    case 'Read':
      return one(input.file_path, 'read')
    case 'Edit':
    case 'MultiEdit':
      return one(input.file_path, 'edit')
    case 'Write': {
      const type = typeof result === 'object' && result !== null ? (result as { type?: unknown }).type : undefined
      return one(input.file_path, type === 'create' ? 'create' : 'edit')
    }
    case 'NotebookEdit':
      return one(input.notebook_path, 'edit')
    case 'Bash': {
      const command = text(input.command)
      return command === null ? [] : bashTargets(command).map(hit => ({ ...hit, mustExist: true }))
    }
    default:
      return []
  }
}

/** 도구 결과를 붙잡지 않도록 기록은 뒤에서 차례로 처리한다(동시 호출끼리 경합도 없앤다). */
function enqueue($: Dollar, targets: Target[], tool: string): void {
  queue = queue
    .then(async () => {
      for (const target of targets) await touch($, target, tool)
    })
    .catch(() => undefined)
}

async function reset($: Dollar): Promise<void> {
  cache.clear()
  await update($, files, () => [])
  await update($, edges, () => [])
  await update($, log, () => [])
}

// ───────────────────────── 그래프 만들기 ─────────────────────────

function statusColor(node: { isCreated: boolean; edits: number }): number {
  if (node.isCreated) return CREATED_COLOR
  return node.edits > 0 ? EDITED_COLOR : DEFAULT_COLOR
}

function groupColors(list: FileNode[]): Map<string, number> {
  const firstSeen = new Map<string, number>()
  for (const node of list) firstSeen.set(node.group, Math.min(firstSeen.get(node.group) ?? Infinity, node.firstSeq))
  const ordered = [...firstSeen.entries()].sort((left, right) => left[1] - right[1])
  return new Map(ordered.map(([group], idx) => [group, PALETTE[idx % PALETTE.length] ?? EDGE_COLOR]))
}

/** 확장자는 코드 파일이면 떼고, 이름이 겹치면 상위 폴더를 붙인다. */
function fileLabels(list: FileNode[]): Map<string, string> {
  const short = (node: FileNode) => basename(node.path).replace(CODE_EXT, '')
  const counts = new Map<string, number>()
  for (const node of list) counts.set(short(node), (counts.get(short(node)) ?? 0) + 1)
  const labels = new Map<string, string>()
  for (const node of list) {
    const name = (counts.get(short(node)) ?? 0) > 1 ? `${basename(dirname(node.path))}/${basename(node.path)}` : short(node)
    labels.set(node.path, safeLabel(name))
  }
  return labels
}

function latestOf(list: FileNode[]): FileNode | undefined {
  return list.reduce<FileNode | undefined>((best, node) => (best === undefined || node.lastSeq > best.lastSeq ? node : best), undefined)
}

type Built = { nodes: GraphNode[]; edges: GraphEdge[]; isolated: { label: string; group: string; color: number }[] }

function buildFileGraph(list: FileNode[], deps: DepEdge[], colors: Map<string, number>): Built {
  const known = new Set(list.map(node => node.path))
  const live = deps.filter(dep => known.has(dep.from) && known.has(dep.to) && dep.from !== dep.to)
  const connected = new Set(live.flatMap(dep => [dep.from, dep.to]))
  const latest = latestOf(list)
  const labels = fileLabels(list)
  const nodes: GraphNode[] = list
    .filter(node => connected.has(node.path))
    .map(node => {
      const isLatest = node.path === latest?.path
      return {
        id: node.path,
        label: labels.get(node.path) ?? '?',
        group: node.group,
        order: node.firstSeq,
        color: colors.get(node.group) ?? EDGE_COLOR,
        fg: isLatest ? LATEST_FG : statusColor(node),
        bg: isLatest ? HOT_COLOR : DEFAULT_COLOR,
      }
    })
  const graphEdges = live.map(dep => ({ from: dep.from, to: dep.to, isHot: dep.from === latest?.path || dep.to === latest?.path }))
  const isolated = list
    .filter(node => !connected.has(node.path))
    .sort((left, right) => left.firstSeq - right.firstSeq)
    .map(node => ({ label: labels.get(node.path) ?? '?', group: node.groupLabel, color: node.path === latest?.path ? HOT_COLOR : statusColor(node) }))
  return { nodes, edges: graphEdges, isolated }
}

function buildModuleGraph(list: FileNode[], deps: DepEdge[], colors: Map<string, number>): Built {
  const groups = new Map<string, { label: string; files: FileNode[] }>()
  for (const node of list) {
    const entry = groups.get(node.group) ?? { label: node.groupLabel, files: [] }
    entry.files.push(node)
    groups.set(node.group, entry)
  }
  const groupOfPath = new Map(list.map(node => [node.path, node.group]))
  const latestGroup = latestOf(list)?.group
  const pairs = new Map<string, GraphEdge>()
  const link = (from: string, to: string) => {
    if (from === to) return
    pairs.set(`${from}\u0000${to}`, { from, to, isHot: from === latestGroup || to === latestGroup })
  }
  for (const dep of deps) {
    const from = groupOfPath.get(dep.from)
    const to = groupOfPath.get(dep.to)
    if (from !== undefined && to !== undefined) link(from, to)
  }
  for (const node of list) {
    for (const name of node.modules) {
      for (const key of groups.keys()) {
        const segs = key.split('/')
        if (segs[0] === name || segs[segs.length - 1] === name) link(node.group, key)
      }
    }
  }
  const connected = new Set([...pairs.values()].flatMap(edge => [edge.from, edge.to]))
  const nodes: GraphNode[] = []
  const isolated: Built['isolated'] = []
  for (const [key, entry] of groups) {
    const status = { isCreated: entry.files.some(node => node.isCreated), edits: entry.files.reduce((sum, node) => sum + node.edits, 0) }
    const label = safeLabel(`${entry.label} (${entry.files.length})`)
    const isLatest = key === latestGroup
    if (connected.has(key)) {
      nodes.push({
        id: key,
        label,
        group: key,
        order: Math.min(...entry.files.map(node => node.firstSeq)),
        color: colors.get(key) ?? EDGE_COLOR,
        fg: isLatest ? LATEST_FG : statusColor(status),
        bg: isLatest ? HOT_COLOR : DEFAULT_COLOR,
      })
    } else {
      isolated.push({ label, group: '', color: isLatest ? HOT_COLOR : statusColor(status) })
    }
  }
  return { nodes, edges: [...pairs.values()], isolated }
}

// ───────────────────────── 등록 ─────────────────────────

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    cwd = e.cwd
    await $.command.register({
      name: 'work-map',
      description: '작업 지도 패널을 연다. files·modules·list로 보기 전환, reset으로 비운다.',
      argumentHint: '[files|modules|list|reset]',
    })
    void $.ui.open({ id: PANE, title: TITLE })
    return next(e)
  })

  on('command.run', { command: 'work-map' }, async ($, e) => {
    const arg = e.args.trim()
    if (arg === 'reset') {
      await reset($)
      return { text: '작업 지도를 비웠습니다.' }
    }
    if (arg === 'files' || arg === 'modules' || arg === 'list') await update($, view, () => arg as ViewMode)
    const opened = await $.ui.open({ id: PANE, title: TITLE, focus: true })
    return { text: opened.isPlaced ? '작업 지도 패널을 열었습니다.' : `작업 지도 패널을 열지 못했습니다: ${opened.reason}` }
  })

  on('tool.call', async ($, e, next) => {
    const ran = await next(e)
    if (ran.deny !== undefined || ran.isError === true) return ran
    const targets = targetsOf(e.tool, e as unknown as Record<string, unknown>, ran.result)
    if (targets.length > 0) enqueue($, targets, e.tool)
    return ran
  }).catch(($, e, next) => next(e)) // 관찰만 하는 훅: 실패해도 도구 결과는 그대로(이미 돈 호출은 다시 돌지 않는다).

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const table = $.ui.resolve(e)
    const { Box, Text, Button, Markdown } = table
    const Raster = 'Raster' in table ? table.Raster : null
    const Svg = 'Svg' in table ? table.Svg : null
    const list = await read($, files)
    const deps = await read($, edges)
    const recent = await read($, log)
    const mode = await read($, view)
    const width = Math.max(24, e.props.bodyColumns - 1)
    const colors = groupColors(list)
    const editedCount = list.filter(node => node.edits > 0).length
    const knownPaths = new Set(list.map(node => node.path))
    const depCount = deps.filter(dep => knownPaths.has(dep.from) && knownPaths.has(dep.to)).length

    const tab = (key: ViewMode, hotkey: string, label: string) => (
      <Button key={`view-${key}`} hotkey={hotkey} label={mode === key ? `▸${label}` : label} onPress={() => void update($, view, () => key).catch(() => undefined)} />
    )

    const header = (
      <Box flexDirection="column">
        <Box gap={1} flexWrap="wrap">
          {tab('files', 'f', '파일')}
          {tab('modules', 'm', '모듈')}
          {tab('list', 'l', '목록')}
          <Button key="reset" dimColor label="비우기" onPress={() => void reset($).catch(() => undefined)} />
        </Box>
        <Text dimColor>
          파일 {list.length} · 수정 {editedCount} · 의존 {depCount} · 모듈 {colors.size}
        </Text>
      </Box>
    )

    if (list.length === 0) {
      return (
        <Box flexDirection="column" gap={1}>
          {header}
          <Text dimColor wrap="wrap">
            아직 읽거나 고친 파일이 없습니다. 작업이 시작되면 읽은 파일·고친 파일과 그 사이 의존 관계가 여기에 실시간으로 그려집니다.
          </Text>
        </Box>
      )
    }

    const legend = (
      <Text wrap="wrap">
        <Text color={hex(EDITED_COLOR)}>■ 수정</Text> <Text color={hex(CREATED_COLOR)}>■ 생성</Text> <Text>■ 읽음</Text>{' '}
        <Text color={hex(HOT_COLOR)}>■ 방금 본 파일</Text> <Text dimColor>· 화살표 ▼는 "위가 아래를 씀", 테두리 색은 모듈</Text>
      </Text>
    )

    const activity = (
      <Box flexDirection="column">
        <Text dimColor>최근 활동</Text>
        {recent
          .slice(-6)
          .reverse()
          .map(item => (
            <Text wrap="truncate-end">
              <Text dimColor>#{item.seq} </Text>
              <Text color={item.kind === 'read' ? undefined : hex(item.kind === 'create' ? CREATED_COLOR : EDITED_COLOR)}>{KIND_LABEL[item.kind]}</Text>{' '}
              {displayPath(item.path, cwd)}
              <Text dimColor> ({item.tool})</Text>
            </Text>
          ))}
      </Box>
    )

    if (mode === 'list') {
      const byGroup = new Map<string, FileNode[]>()
      for (const node of [...list].sort((left, right) => left.firstSeq - right.firstSeq)) byGroup.set(node.groupLabel, [...(byGroup.get(node.groupLabel) ?? []), node])
      const usesOf = (path: string) =>
        deps
          .filter(dep => dep.from === path && knownPaths.has(dep.to))
          .map(dep => basename(dep.to))
          .join(', ')
      const markdown = [...byGroup.entries()]
        .map(([label, nodes]) => {
          const rows = nodes.map(node => {
            const counts = [node.isCreated ? '생성' : '', node.edits > 0 ? `수정 ${node.edits}` : '', node.reads > 0 ? `읽음 ${node.reads}` : ''].filter(Boolean).join(' · ')
            const uses = usesOf(node.path)
            return `- \`${node.rel}\` — ${counts}${uses === '' ? '' : `\n  - 씀 → ${uses}`}`
          })
          return `**${label}** · 파일 ${nodes.length}\n\n${rows.join('\n')}`
        })
        .join('\n\n')
      return (
        <Box flexDirection="column" gap={1}>
          {header}
          <Box flexDirection="column" overflowY="scroll">
            <Markdown text={markdown} />
            {activity}
          </Box>
        </Box>
      )
    }

    const built = mode === 'modules' ? buildModuleGraph(list, deps, colors) : buildFileGraph(list, deps, colors)
    let graph = <Text dimColor>아직 파일 사이 의존 관계가 없습니다. 서로 참조하는 파일을 읽으면 화살표로 이어집니다.</Text>
    let hiddenNote = ''
    if (built.nodes.length > 0) {
      const layout = layoutGraph(built.nodes, built.edges, width)
      if (layout.hidden > 0) hiddenNote = `다른 경로로 이미 이어진 간선 ${layout.hidden}개는 생략했습니다.`
      if (Raster !== null) {
        const picture = rasterize(layout)
        graph = <Raster key="graph" columns={picture.columns} rows={picture.rows} cells={picture.cells} />
      } else if (Svg !== null) {
        graph = <Svg source={toSvg(layout, SVG_READ_COLOR)} alt={`파일 ${built.nodes.length}개와 의존 ${built.edges.length}개의 그래프`} />
      }
    }

    const isolatedByGroup = new Map<string, Built['isolated']>()
    for (const item of built.isolated) isolatedByGroup.set(item.group, [...(isolatedByGroup.get(item.group) ?? []), item])

    return (
      <Box flexDirection="column" gap={1}>
        {header}
        <Box flexDirection="column" gap={1} overflowY="scroll">
          {graph}
          {hiddenNote !== '' && <Text dimColor>{hiddenNote}</Text>}
          {built.isolated.length > 0 && (
            <Box flexDirection="column">
              <Text dimColor>{mode === 'modules' ? '다른 모듈과 연결 없음' : '연결 없는 파일'}</Text>
              {[...isolatedByGroup.entries()].map(([group, items]) => (
                <Text wrap="wrap">
                  {group !== '' && <Text dimColor>{group}: </Text>}
                  {items.map((item, idx) => (
                    <Text color={item.color === DEFAULT_COLOR ? undefined : hex(item.color)}>
                      {idx > 0 ? '  ' : ''}
                      {item.label}
                    </Text>
                  ))}
                </Text>
              ))}
            </Box>
          )}
          {legend}
          {activity}
        </Box>
      </Box>
    )
  })
}
