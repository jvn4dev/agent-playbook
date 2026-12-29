// 작업 지도의 순수 계산부: 소스 분석(의존 추출) · 모듈 그룹 · 계층 레이아웃 · Raster/SVG 그리기.
// $를 쓰지 않으므로 테스트에서 그대로 불러 검증한다.

// ───────────────────────── 경로 ─────────────────────────

export function normalizePath(path: string): string {
  const isAbsolute = path.startsWith('/')
  const parts: string[] = []
  for (const seg of path.split('/')) {
    if (seg === '' || seg === '.') continue
    if (seg === '..') {
      parts.pop()
      continue
    }
    parts.push(seg)
  }
  return (isAbsolute ? '/' : '') + parts.join('/')
}

export function dirname(path: string): string {
  const idx = path.lastIndexOf('/')
  return idx <= 0 ? '/' : path.slice(0, idx)
}

export function basename(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1)
}

function extOf(path: string): string {
  const name = basename(path)
  const idx = name.lastIndexOf('.')
  return idx <= 0 ? '' : name.slice(idx + 1).toLowerCase()
}

export function homeOf(cwd: string): string | null {
  const hit = /^\/(?:Users|home)\/[^/]+/.exec(cwd)
  return hit === null ? null : hit[0]
}

/** 작업 디렉터리 기준 상대 경로, 홈 아래면 `~/…`, 그 밖은 절대 경로. */
export function displayPath(abs: string, cwd: string): string {
  if (cwd !== '/' && abs.startsWith(cwd + '/')) return abs.slice(cwd.length + 1)
  const home = homeOf(cwd)
  if (home !== null && abs.startsWith(home + '/')) return '~' + abs.slice(home.length)
  return abs
}

const CONTAINERS = new Set(['Features', 'features', 'Packages', 'packages', 'apps', 'libs', 'modules', 'Modules', 'mods', 'plugins', 'services', 'Services'])

/** 파일이 속한 모듈. `Features/X`·`Packages/X` 같은 묶음 폴더는 그 아래 한 단계까지, 그 외는 앞 두 단계. */
export function groupOf(rel: string): { key: string; label: string } {
  const dirs = rel.split('/').slice(0, -1)
  if (dirs.length === 0) return { key: '.', label: '(루트)' }
  for (let idx = 0; idx < dirs.length - 1; idx++) {
    if (CONTAINERS.has(dirs[idx] ?? '')) {
      return { key: dirs.slice(0, idx + 2).join('/'), label: dirs.slice(idx, idx + 2).join('/') }
    }
  }
  const key = dirs.slice(0, Math.min(2, dirs.length)).join('/')
  return { key, label: key }
}

// ───────────────────────── Bash 명령에서 읽은·고친 파일 ─────────────────────────

const READERS = new Set(['cat', 'head', 'tail', 'sed', 'nl', 'less', 'more', 'bat', 'awk'])
const FILE_LIKE = /[A-Za-z0-9_)\]-]\.[A-Za-z0-9]{1,8}$/

function shellWords(text: string): string[] {
  const words: string[] = []
  for (const hit of text.matchAll(/"((?:\\.|[^"\\])*)"|'([^']*)'|(\S+)/g)) words.push(hit[1] ?? hit[2] ?? hit[3] ?? '')
  return words
}

/**
 * `cat`·`head`·`sed -n`처럼 파일을 읽는 명령의 대상, `sed -i`와 `>`·`>>` 리다이렉트 대상(수정)을 뽑는다.
 * 존재 여부는 부르는 쪽이 확인한다. heredoc이 있으면 첫 줄만 본다.
 */
export function bashTargets(command: string): { path: string; kind: 'read' | 'edit' }[] {
  const text = command.includes('<<') ? (command.split('\n')[0] ?? '') : command
  const out: { path: string; kind: 'read' | 'edit' }[] = []
  for (const part of text.split(/&&|\|\||[;|\n]/)) {
    const words = shellWords(part.trim())
    words.forEach((word, idx) => {
      const target = word === '>' || word === '>>' ? words[idx + 1] : /^>>?[^>&]/.test(word) ? word.replace(/^>>?/, '') : undefined
      if (target !== undefined && FILE_LIKE.test(target) && !target.startsWith('/dev/')) out.push({ path: target, kind: 'edit' })
    })
    let first = 0
    while (first < words.length && /^\w+=/.test(words[first] ?? '')) first++
    const name = basename(words[first] ?? '')
    if (!READERS.has(name)) continue
    const isEdit = name === 'sed' && words.some(word => /^-[a-zA-Z]*i/.test(word) || word === '--in-place')
    for (let idx = first + 1; idx < words.length; idx++) {
      const word = words[idx] ?? ''
      if (word === '>' || word === '>>' || word.startsWith('>') || word === '<') {
        idx++
        continue
      }
      if (word.startsWith('-') || /[*?$`<>{}]/.test(word) || !FILE_LIKE.test(word)) continue
      out.push({ path: word, kind: isEdit ? 'edit' : 'read' })
    }
  }
  return out
}

// ───────────────────────── 소스 분석 ─────────────────────────

export type Analysis = {
  family: string
  /** 최상위에 선언한 타입 이름(심볼 기반 언어). */
  decls: string[]
  /** 대문자로 시작하는 식별자(자기 선언 제외). */
  refs: Set<string>
  /** 이 파일이 가져오는 파일: 절대 경로 또는 `/`로 시작하는 경로 접미사. */
  importPaths: string[]
  /** `import Foo`처럼 이름으로 가져오는 모듈. */
  modules: string[]
}

const EXT_FAMILY: Record<string, string> = {
  swift: 'apple', m: 'apple', mm: 'apple', h: 'apple',
  kt: 'jvm', kts: 'jvm', java: 'jvm', scala: 'jvm',
  cs: 'cs',
  ts: 'js', tsx: 'js', js: 'js', jsx: 'js', mjs: 'js', cjs: 'js', mts: 'js', cts: 'js',
  py: 'py',
  c: 'c', cc: 'c', cpp: 'c', cxx: 'c', hpp: 'c', hh: 'c',
}

/** 같은 언어군 안에서 "다른 파일이 선언한 타입 이름을 쓰면 의존"으로 보는 언어군. */
const SYMBOLIC = new Set(['apple', 'jvm', 'cs'])

export function isAnalyzable(path: string): boolean {
  return EXT_FAMILY[extOf(path)] !== undefined
}

/** 주석과 문자열 리터럴을 공백으로 지운다(줄바꿈은 유지). */
function stripCode(src: string, family: string, ext: string): string {
  const hashComment = family === 'py'
  const singleQuote = ext !== 'swift'
  const tripleQuote = family === 'py' || family === 'apple' || family === 'jvm'
  const chunks: string[] = []
  let start = 0
  let idx = 0
  const blank = (text: string) => text.replace(/[^\n]/g, ' ')
  while (idx < src.length) {
    const ch = src[idx]
    const nx = src[idx + 1]
    let end = -1
    if (!hashComment && ch === '/' && nx === '/') {
      end = src.indexOf('\n', idx)
      if (end < 0) end = src.length
    } else if (!hashComment && ch === '/' && nx === '*') {
      const close = src.indexOf('*/', idx + 2)
      end = close < 0 ? src.length : close + 2
    } else if (hashComment && ch === '#') {
      end = src.indexOf('\n', idx)
      if (end < 0) end = src.length
    } else if (ch === '"' || (singleQuote && ch === "'") || (family === 'js' && ch === '`')) {
      const isTriple = tripleQuote && src.startsWith(ch.repeat(3), idx)
      const quote = isTriple ? ch.repeat(3) : ch
      let pos = idx + quote.length
      while (pos < src.length) {
        if (src[pos] === '\\') {
          pos += 2
          continue
        }
        if (src.startsWith(quote, pos)) {
          pos += quote.length
          break
        }
        if (!isTriple && ch !== '`' && src[pos] === '\n') break
        pos++
      }
      end = Math.min(pos, src.length)
    }
    if (end < 0) {
      idx++
      continue
    }
    chunks.push(src.slice(start, idx), blank(src.slice(idx, end)))
    idx = end
    start = end
  }
  chunks.push(src.slice(start))
  return chunks.join('')
}

const DECL =
  /^\s*(?:@[\w.]+(?:\([^)]*\))?\s+)*(?:(?:public|private|fileprivate|internal|open|final|indirect|nonisolated|package|abstract|sealed|data|inner|value|annotation|static|partial|readonly|export|default|enum(?=\s+class))\s+)*(?:class|struct|enum|protocol|actor|typealias|interface|object|record|trait|fun\s+interface)\s+([A-Z][A-Za-z0-9_]{2,})/
const OBJC_DECL = /^\s*@(?:interface|protocol|implementation)\s+([A-Z][A-Za-z0-9_]{2,})/
const IDENT = /\b[A-Z][A-Za-z0-9_]{2,}\b/g
const SWIFT_IMPORT = /^\s*(?:@[\w.]+(?:\([^)]*\))?\s+)*import\s+(?:(?:class|struct|enum|protocol|func|var|let|typealias)\s+)?([A-Za-z_]\w*)/gm
const C_INCLUDE = /^\s*#\s*(?:include|import)\s*"([^"\n]+)"/gm
const C_SYSTEM = /^\s*#\s*(?:include|import)\s*<([^>/\n]+)/gm
const OBJC_MODULE = /^\s*@import\s+([A-Za-z_]\w*)/gm
const JS_FROM = /\b(?:import|export)\b[^'"`;]*?\bfrom\s*['"]([^'"\n]+)['"]/g
const JS_BARE = /\bimport\s*['"]([^'"\n]+)['"]/g
const JS_CALL = /\b(?:require|import)\s*\(\s*['"]([^'"\n]+)['"]\s*\)/g
const JS_EXTS = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.mts', '.cts', '.d.ts']

function jsCandidates(base: string): string[] {
  const out = [base]
  for (const ext of JS_EXTS) out.push(base + ext)
  for (const ext of JS_EXTS) out.push(base + '/index' + ext)
  const jsExt = /\.(?:js|jsx|mjs|cjs)$/.exec(base)
  if (jsExt !== null) {
    const stem = base.slice(0, -jsExt[0].length)
    for (const ext of JS_EXTS) out.push(stem + ext)
  }
  return out
}

function packageName(spec: string): string {
  const parts = spec.split('/')
  return spec.startsWith('@') ? parts.slice(0, 2).join('/') : (parts[0] ?? spec)
}

function pythonImports(path: string, src: string, importPaths: string[], modules: string[]): void {
  for (const line of src.split('\n')) {
    const from = /^\s*from\s+(\.*)([\w.]*)\s+import\s+(.+)$/.exec(line)
    if (from !== null) {
      const dots = (from[1] ?? '').length
      const mod = from[2] ?? ''
      const names = (from[3] ?? '')
        .replace(/[()\\]/g, '')
        .split(',')
        .map(part => part.trim().split(/\s+/)[0] ?? '')
        .filter(name => /^\w+$/.test(name))
      if (dots > 0) {
        let base = dirname(path)
        for (let step = 1; step < dots; step++) base = dirname(base)
        const root = mod === '' ? base : `${base}/${mod.replace(/\./g, '/')}`
        if (mod !== '') importPaths.push(`${root}.py`, `${root}/__init__.py`)
        for (const name of names) importPaths.push(`${root}/${name}.py`, `${root}/${name}/__init__.py`)
      } else if (mod !== '') {
        const suffix = '/' + mod.replace(/\./g, '/')
        importPaths.push(`${suffix}.py`, `${suffix}/__init__.py`)
        for (const name of names) importPaths.push(`${suffix}/${name}.py`)
        modules.push(mod.split('.')[0] ?? mod)
      }
      continue
    }
    const plain = /^\s*import\s+([\w., ]+)$/.exec(line)
    if (plain === null) continue
    for (const part of (plain[1] ?? '').split(',')) {
      const mod = part.trim().split(/\s+/)[0] ?? ''
      if (mod === '') continue
      const suffix = '/' + mod.replace(/\./g, '/')
      importPaths.push(`${suffix}.py`, `${suffix}/__init__.py`)
      modules.push(mod.split('.')[0] ?? mod)
    }
  }
}

export function analyze(path: string, src: string): Analysis {
  const ext = extOf(path)
  const family = EXT_FAMILY[ext] ?? ''
  const decls = new Set<string>()
  const refs = new Set<string>()
  const importPaths: string[] = []
  const modules: string[] = []
  if (family === '') return { family, decls: [], refs, importPaths, modules }

  const code = stripCode(src, family, ext)

  if (SYMBOLIC.has(family)) {
    const maxDepth = family === 'cs' ? 1 : 0
    let depth = 0
    for (const line of code.split('\n')) {
      if (depth <= maxDepth) {
        const hit = DECL.exec(line) ?? OBJC_DECL.exec(line)
        if (hit?.[1] !== undefined) decls.add(hit[1])
      }
      for (const ch of line) {
        if (ch === '{') depth++
        else if (ch === '}') depth = Math.max(0, depth - 1)
      }
    }
    for (const hit of code.matchAll(IDENT)) refs.add(hit[0])
    for (const name of decls) refs.delete(name)
  }

  if (ext === 'swift') {
    for (const hit of code.matchAll(SWIFT_IMPORT)) if (hit[1] !== undefined) modules.push(hit[1])
  }

  if ((family === 'apple' && ext !== 'swift') || family === 'c') {
    for (const hit of src.matchAll(C_INCLUDE)) {
      const spec = hit[1] ?? ''
      importPaths.push(spec.includes('..') ? normalizePath(`${dirname(path)}/${spec}`) : '/' + spec.replace(/^\.\//, ''))
    }
    for (const hit of src.matchAll(C_SYSTEM)) if (hit[1] !== undefined) modules.push(hit[1])
    for (const hit of src.matchAll(OBJC_MODULE)) if (hit[1] !== undefined) modules.push(hit[1])
  }

  if (family === 'js') {
    const specs = new Set<string>()
    for (const pattern of [JS_FROM, JS_BARE, JS_CALL]) {
      for (const hit of src.matchAll(pattern)) if (hit[1] !== undefined) specs.add(hit[1])
    }
    for (const spec of specs) {
      if (spec.startsWith('.')) importPaths.push(...jsCandidates(normalizePath(`${dirname(path)}/${spec}`)))
      else modules.push(packageName(spec))
    }
  }

  if (family === 'py') pythonImports(path, src, importPaths, modules)

  return { family, decls: [...decls], refs, importPaths: [...new Set(importPaths)], modules: [...new Set(modules)].slice(0, 40) }
}

/** `user`가 `target`을 쓰는가(가져오기 경로 일치, 또는 같은 언어군에서 target의 최상위 타입 이름을 참조). */
export function dependsOn(user: { path: string; an: Analysis }, target: { path: string; an: Analysis }): boolean {
  if (user.path === target.path) return false
  if (user.an.importPaths.some(spec => target.path.endsWith(spec))) return true
  if (SYMBOLIC.has(user.an.family) && user.an.family === target.an.family) {
    return target.an.decls.some(name => user.an.refs.has(name))
  }
  return false
}

// ───────────────────────── 레이아웃 ─────────────────────────

export type GraphNode = {
  id: string
  label: string
  /** 같은 묶음끼리 가까이 놓기 위한 정렬 키. */
  group: string
  /** 처음 등장 순서(안정 정렬용). */
  order: number
  color: number
  fg: number
  bg: number
}

/** `from`이 `to`를 쓴다: 화살표는 `to`를 가리킨다. */
export type GraphEdge = { from: string; to: string; isHot: boolean }

export type LaidBox = { id: string; x: number; y: number; w: number; label: string; color: number; fg: number; bg: number }
export type Wire = { points: [number, number][]; isHot: boolean }
export type Arrow = { x: number; y: number; isUp: boolean; isHot: boolean }
export type Junction = { x: number; y: number; isTop: boolean; isHot: boolean }
export type Layout = { columns: number; rows: number; boxes: LaidBox[]; wires: Wire[]; arrows: Arrow[]; junctions: Junction[] }

const GAP = 2
const BOX_ROWS = 3
const MAX_COLUMNS = 512
const MAX_ROWS = 256

type LNode = {
  id: string
  real: GraphNode | null
  w: number
  x: number
  layer: number
  pos: number
  preds: LNode[]
  succs: LNode[]
  outSegs: Seg[]
  inSegs: Seg[]
}

type Seg = { upper: LNode; lower: LNode; isFirst: boolean; isLast: boolean; isDown: boolean; isUp: boolean; isHot: boolean; sx: number; tx: number }

type LEdge = { upper: string; lower: string; isDown: boolean; isUp: boolean; isHot: boolean }

function center(node: LNode): number {
  return node.x + (node.w - 1) / 2
}

function average(values: number[], fallback: number): number {
  return values.length === 0 ? fallback : values.reduce((sum, val) => sum + val, 0) / values.length
}

/** 순환을 끊어 위→아래 방향 간선으로 바꾼다. 서로 쓰는 두 파일은 한 간선에 양쪽 화살표로 합친다. */
function orient(nodes: GraphNode[], edges: GraphEdge[]): LEdge[] {
  const adjacency = new Map<string, GraphEdge[]>()
  for (const edge of edges) {
    const list = adjacency.get(edge.from) ?? []
    list.push(edge)
    adjacency.set(edge.from, list)
  }
  const state = new Map<string, 1 | 2>()
  const merged = new Map<string, LEdge>()
  const add = (upper: string, lower: string, isDown: boolean, isHot: boolean) => {
    const key = `${upper}\u0000${lower}`
    const found = merged.get(key)
    if (found === undefined) merged.set(key, { upper, lower, isDown, isUp: !isDown, isHot })
    else {
      if (isDown) found.isDown = true
      else found.isUp = true
      found.isHot = found.isHot || isHot
    }
  }
  // DFS 역방향 간선(스택 위 노드로 가는 간선)만 뒤집으면 DAG가 된다.
  const visit = (id: string) => {
    state.set(id, 1)
    for (const edge of adjacency.get(id) ?? []) {
      const seen = state.get(edge.to)
      if (seen === 1) add(edge.to, edge.from, false, edge.isHot)
      else {
        add(edge.from, edge.to, true, edge.isHot)
        if (seen === undefined) visit(edge.to)
      }
    }
    state.set(id, 2)
  }
  for (const node of nodes) if (!state.has(node.id)) visit(node.id)
  return [...merged.values()]
}

/** 다른 경로로 이미 닿는 간선(A→B→C가 있을 때 A→C)을 그림에서 뺀다. 양방향·강조 간선은 남긴다. */
function reduceTransitive(ledges: LEdge[]): { kept: LEdge[]; hidden: number } {
  const succs = new Map<string, string[]>()
  for (const edge of ledges) succs.set(edge.upper, [...(succs.get(edge.upper) ?? []), edge.lower])
  const reachesWithout = (from: string, to: string): boolean => {
    const stack = (succs.get(from) ?? []).filter(next => next !== to)
    const seen = new Set(stack)
    while (stack.length > 0) {
      const cur = stack.pop() as string
      for (const next of succs.get(cur) ?? []) {
        if (next === to) return true
        if (!seen.has(next)) {
          seen.add(next)
          stack.push(next)
        }
      }
    }
    return false
  }
  const kept = ledges.filter(edge => edge.isUp || edge.isHot || !reachesWithout(edge.upper, edge.lower))
  return { kept, hidden: ledges.length - kept.length }
}

/** 가운데를 줄임표로 줄인다. */
export function shorten(text: string, max: number): string {
  if (text.length <= max) return text
  const head = Math.ceil((max - 1) / 2)
  const tail = Math.floor((max - 1) / 2)
  return text.slice(0, head) + '…' + text.slice(text.length - tail)
}

/** 폭에 들어갈 때까지 한 줄에 놓는 상자 수를 먼저 줄이고, 그래도 넘치면 라벨을 줄인다. */
export function layoutGraph(nodes: GraphNode[], edges: GraphEdge[], maxWidth: number, labelMax = 24): Layout & { hidden: number } {
  // 한 줄 상자 수를 너무 줄이면 세로로 길게 늘어지므로, 라벨을 조금 줄이는 쪽을 먼저 해 본다.
  const attempts: [number, number][] = [
    [labelMax, 1], [labelMax, 0.8], [20, 1], [20, 0.8], [16, 1], [16, 0.8], [14, 1], [14, 0.8],
    [12, 1], [12, 0.8], [16, 0.6], [12, 0.6], [10, 0.6], [8, 0.6], [8, 0.45],
  ]
  // 폭 안에 드는 배치 중 "높이 + 라벨을 자른 정도"가 가장 작은 것을 고른다.
  let best: { laid: Layout & { hidden: number }; score: number } | null = null
  let last: (Layout & { hidden: number }) | null = null
  for (const [max, ratio] of attempts) {
    const shortened = nodes.map(node => ({ ...node, label: shorten(node.label, max) }))
    last = layoutOnce(shortened, edges, maxWidth, Math.floor(maxWidth * ratio))
    if (last.columns > maxWidth) continue
    const cutShare = nodes.length === 0 ? 0 : nodes.filter(node => node.label.length > max).length / nodes.length
    const score = last.rows + 3 * (labelMax - max) * cutShare
    if (best === null || score < best.score) best = { laid: last, score }
  }
  return best?.laid ?? (last as Layout & { hidden: number })
}

function layoutOnce(nodes: GraphNode[], edges: GraphEdge[], maxWidth: number, capacity: number): Layout & { hidden: number } {
  const width = Math.max(20, Math.min(MAX_COLUMNS, maxWidth))
  const known = new Set(nodes.map(node => node.id))
  const valid = edges.filter(edge => edge.from !== edge.to && known.has(edge.from) && known.has(edge.to))
  const sorted = [...nodes].sort((left, right) => left.order - right.order)
  const { kept: ledges, hidden } = reduceTransitive(orient(sorted, valid))

  // 1) 위상 순서 + 폭 제한 계층 배치
  const lnodes = new Map<string, LNode>()
  for (const node of sorted) {
    lnodes.set(node.id, { id: node.id, real: node, w: node.label.length + 4, x: 0, layer: 0, pos: 0, preds: [], succs: [], outSegs: [], inSegs: [] })
  }
  const predsOf = new Map<string, string[]>()
  const succsOf = new Map<string, string[]>()
  for (const edge of ledges) {
    predsOf.set(edge.lower, [...(predsOf.get(edge.lower) ?? []), edge.upper])
    succsOf.set(edge.upper, [...(succsOf.get(edge.upper) ?? []), edge.lower])
  }
  const indegree = new Map(sorted.map(node => [node.id, (predsOf.get(node.id) ?? []).length]))
  const ready = sorted.filter(node => indegree.get(node.id) === 0).map(node => node.id)
  const topo: string[] = []
  while (ready.length > 0) {
    const id = ready.shift() as string
    topo.push(id)
    for (const next of succsOf.get(id) ?? []) {
      const left = (indegree.get(next) ?? 0) - 1
      indegree.set(next, left)
      if (left === 0) ready.push(next)
    }
  }
  for (const node of sorted) if (!topo.includes(node.id)) topo.push(node.id)
  const layerWidth: number[] = []
  const fits = (layer: number, w: number) => (layerWidth[layer] ?? -GAP) + GAP + w <= capacity
  const occupy = (layer: number, w: number, sign: 1 | -1) => {
    layerWidth[layer] = (layerWidth[layer] ?? -GAP) + sign * (GAP + w)
  }
  for (const id of topo) {
    const node = lnodes.get(id) as LNode
    let layer = 0
    for (const pred of predsOf.get(id) ?? []) layer = Math.max(layer, (lnodes.get(pred)?.layer ?? 0) + 1)
    while (!fits(layer, node.w) && (layerWidth[layer] ?? -GAP) >= 0) layer++
    node.layer = layer
    occupy(layer, node.w, 1)
  }
  // 의존 대상 쪽으로 끌어내려 긴 간선을 줄인다.
  for (const id of [...topo].reverse()) {
    const node = lnodes.get(id) as LNode
    const succs = succsOf.get(id) ?? []
    if (succs.length === 0) continue
    const limit = Math.min(...succs.map(succ => lnodes.get(succ)?.layer ?? 0)) - 1
    for (let layer = limit; layer > node.layer; layer--) {
      if (fits(layer, node.w)) {
        occupy(node.layer, node.w, -1)
        node.layer = layer
        occupy(layer, node.w, 1)
        break
      }
    }
  }

  // 끌어내리고 남은 빈 계층을 없앤다.
  const used = [...new Set([...lnodes.values()].map(node => node.layer))].sort((left, right) => left - right)
  for (const node of lnodes.values()) node.layer = used.indexOf(node.layer)

  // 2) 긴 간선에 중간 점(더미)을 넣어 인접 계층 구간으로 쪼갠다.
  const layerCount = Math.max(1, used.length)
  const layers: LNode[][] = Array.from({ length: layerCount }, () => [])
  for (const node of lnodes.values()) layers[node.layer]?.push(node)
  const segs: Seg[] = []
  let dummyCount = 0
  for (const edge of ledges) {
    const upper = lnodes.get(edge.upper) as LNode
    const lower = lnodes.get(edge.lower) as LNode
    let prev = upper
    for (let layer = upper.layer + 1; layer <= lower.layer; layer++) {
      const isLast = layer === lower.layer
      const cur: LNode = isLast
        ? lower
        : { id: `~${dummyCount++}`, real: null, w: 1, x: 0, layer, pos: 0, preds: [], succs: [], outSegs: [], inSegs: [] }
      if (!isLast) layers[layer]?.push(cur)
      const seg: Seg = { upper: prev, lower: cur, isFirst: prev === upper, isLast, isDown: edge.isDown, isUp: edge.isUp, isHot: edge.isHot, sx: 0, tx: 0 }
      segs.push(seg)
      prev.succs.push(cur)
      cur.preds.push(prev)
      prev.outSegs.push(seg)
      cur.inSegs.push(seg)
      prev = cur
    }
  }

  // 3) 계층 안 순서: 모듈끼리 묶은 뒤 무게중심 스윕으로 교차를 줄인다.
  for (const layer of layers) {
    layer.sort((left, right) => {
      const lg = left.real?.group ?? left.preds[0]?.real?.group ?? ''
      const rg = right.real?.group ?? right.preds[0]?.real?.group ?? ''
      if (lg !== rg) return lg < rg ? -1 : 1
      return (left.real?.order ?? 1e9) - (right.real?.order ?? 1e9)
    })
    layer.forEach((node, idx) => (node.pos = idx))
  }
  for (let iter = 0; iter < 8; iter++) {
    const isDown = iter % 2 === 0
    const order = isDown ? layers.slice(1) : layers.slice(0, -1).reverse()
    for (const layer of order) {
      const keyed = layer.map(node => {
        const around = isDown ? node.preds : node.succs
        return { node, key: average(around.map(other => other.pos), node.pos) }
      })
      keyed.sort((left, right) => left.key - right.key || left.node.pos - right.node.pos)
      keyed.forEach((item, idx) => {
        item.node.pos = idx
        layer[idx] = item.node
      })
    }
  }

  // 4) 가로 좌표: 이웃 중심을 따라가되 겹치지 않게. 중간 점끼리는 한 칸만 띄운다.
  const gapAfter = (layer: LNode[], idx: number) => {
    const next = layer[idx + 1]
    return next !== undefined && next.real === null && layer[idx]?.real === null ? 1 : GAP
  }
  const pack = (layer: LNode[]) => {
    let minX = 0
    layer.forEach((node, idx) => {
      node.x = Math.max(node.x, minX)
      minX = node.x + node.w + gapAfter(layer, idx)
    })
  }
  for (const layer of layers) {
    for (const node of layer) node.x = 0
    pack(layer)
  }
  const place = (layer: LNode[], wants: number[]) => {
    const first = layer[0]
    if (first === undefined) return
    const targets = layer.map((node, idx) => Math.round((wants[idx] ?? center(node)) - (node.w - 1) / 2))
    layer.forEach((node, idx) => (node.x = targets[idx] ?? 0))
    pack(layer)
    // 붐벼서 오른쪽으로 밀린 만큼 계층 전체를 되돌린다(간격 유지, 0 아래로는 안 감).
    const excess = Math.round(average(layer.map((node, idx) => node.x - (targets[idx] ?? node.x)), 0))
    const shift = Math.min(Math.max(0, excess), first.x)
    for (const node of layer) node.x -= shift
    let maxRight = width
    for (let idx = layer.length - 1; idx >= 0; idx--) {
      const node = layer[idx] as LNode
      node.x = Math.max(0, Math.min(node.x, maxRight - node.w))
      maxRight = node.x - gapAfter(layer, idx - 1)
    }
    pack(layer)
  }
  for (let iter = 0; iter < 6; iter++) {
    const isDown = iter % 2 === 0
    const order = isDown ? layers.slice(1) : layers.slice(0, -1).reverse()
    for (const layer of order) {
      place(
        layer,
        layer.map(node => average((isDown ? node.preds : node.succs).map(center), center(node))),
      )
    }
  }
  const minX = Math.min(...layers.flat().map(node => node.x))
  for (const node of layers.flat()) node.x -= minX

  // 5) 포트: 상자 아랫변·윗변에 간선마다 자리를 나눠 준다.
  for (const node of layers.flat()) {
    const spread = (list: Seg[], other: (seg: Seg) => LNode, assign: (seg: Seg, x: number) => void) => {
      if (node.real === null) {
        for (const seg of list) assign(seg, node.x)
        return
      }
      const ordered = [...list].sort((left, right) => center(other(left)) - center(other(right)))
      const inner = node.w - 2
      ordered.forEach((seg, idx) => assign(seg, node.x + 1 + Math.floor(((idx + 0.5) * inner) / ordered.length)))
    }
    spread(node.outSegs, seg => seg.lower, (seg, x) => (seg.sx = x))
    spread(node.inSegs, seg => seg.upper, (seg, x) => (seg.tx = x))
  }
  // 들어오는 간선이 하나뿐인데 한두 칸 어긋나면, 이웃과 안 부딪히는 한 상자를 옮겨 곧게 편다.
  for (const layer of layers) {
    layer.forEach((node, idx) => {
      const only = node.inSegs.length === 1 ? node.inSegs[0] : undefined
      if (only === undefined) return
      const delta = only.sx - only.tx
      if (delta === 0 || Math.abs(delta) > 2) return
      const prev = layer[idx - 1]
      const next = layer[idx + 1]
      const newX = node.x + delta
      if (newX < 0 || newX + node.w > width) return
      if (prev !== undefined && prev.x + prev.w + gapAfter(layer, idx - 1) > newX) return
      if (next !== undefined && newX + node.w + gapAfter(layer, idx) > next.x) return
      node.x = newX
      for (const seg of node.inSegs) seg.tx += delta
      for (const seg of node.outSegs) seg.sx += delta
    })
  }

  // 6) 계층 사이 통로: 꺾이는 간선마다 가로 트랙을 배정하고 세로 좌표를 정한다.
  const boxes: LaidBox[] = []
  const wires: Wire[] = []
  const arrows: Arrow[] = []
  const junctions: Junction[] = []
  let y = 0
  for (let layerIdx = 0; layerIdx < layers.length; layerIdx++) {
    const layer = layers[layerIdx] ?? []
    for (const node of layer) {
      if (node.real !== null) {
        const real = node.real
        boxes.push({ id: real.id, x: node.x, y, w: node.w, label: real.label, color: real.color, fg: real.fg, bg: real.bg })
      } else {
        const seg = node.inSegs[0]
        wires.push({ points: [[node.x, y], [node.x, y + BOX_ROWS - 1]], isHot: seg?.isHot ?? false })
      }
    }
    if (layerIdx === layers.length - 1) {
      y += BOX_ROWS
      break
    }
    const between = segs.filter(seg => seg.upper.layer === layerIdx)
    const tracks: Seg[][] = []
    const trackOf = new Map<Seg, number>()
    const bent = between.filter(seg => seg.sx !== seg.tx).sort((left, right) => Math.min(left.sx, left.tx) - Math.min(right.sx, right.tx))
    for (const seg of bent) {
      const lo = Math.min(seg.sx, seg.tx)
      const hi = Math.max(seg.sx, seg.tx)
      const clashes = (track: number) =>
        (tracks[track] ?? []).some(other => !(Math.max(other.sx, other.tx) + 1 < lo || hi + 1 < Math.min(other.sx, other.tx))) ||
        bent.some(other => {
          const otherTrack = trackOf.get(other)
          if (otherTrack === undefined) return false
          return (other.sx === seg.tx && otherTrack >= track) || (other.tx === seg.sx && otherTrack <= track)
        })
      let chosen = tracks.findIndex((_, idx) => !clashes(idx))
      if (chosen < 0) {
        chosen = tracks.length
        tracks.push([])
      }
      tracks[chosen]?.push(seg)
      trackOf.set(seg, chosen)
    }
    const head = y + BOX_ROWS
    const tail = head + tracks.length + 1
    for (const seg of between) {
      const track = trackOf.get(seg)
      const points: [number, number][] =
        track === undefined
          ? [[seg.sx, head], [seg.sx, tail]]
          : [[seg.sx, head], [seg.sx, head + 1 + track], [seg.tx, head + 1 + track], [seg.tx, tail]]
      wires.push({ points, isHot: seg.isHot })
      const upArrow = seg.isFirst && seg.isUp
      const downArrow = seg.isLast && seg.isDown
      if (upArrow) arrows.push({ x: seg.sx, y: head, isUp: true, isHot: seg.isHot })
      if (downArrow) arrows.push({ x: seg.tx, y: tail, isUp: false, isHot: seg.isHot })
      if (seg.upper.real !== null && !upArrow) junctions.push({ x: seg.sx, y: head - 1, isTop: false, isHot: seg.isHot })
      if (seg.lower.real !== null && !downArrow) junctions.push({ x: seg.tx, y: tail + 1, isTop: true, isHot: seg.isHot })
    }
    y = tail + 1
  }

  const columns = Math.min(MAX_COLUMNS, Math.max(1, ...layers.flat().map(node => node.x + node.w)))
  return { columns, rows: Math.min(MAX_ROWS, Math.max(1, y)), boxes, wires, arrows, junctions, hidden }
}

// ───────────────────────── Raster ─────────────────────────

export const DEFAULT_COLOR = 0x01000000
export const EDGE_COLOR = 0x6b7280
export const HOT_COLOR = 0xeab308

const UP = 1
const DOWN = 2
const LEFT = 4
const RIGHT = 8
const MASK_GLYPH: Record<number, string> = {
  [UP]: '│', [DOWN]: '│', [UP | DOWN]: '│',
  [LEFT]: '─', [RIGHT]: '─', [LEFT | RIGHT]: '─',
  [DOWN | RIGHT]: '╭', [DOWN | LEFT]: '╮', [UP | RIGHT]: '╰', [UP | LEFT]: '╯',
  [UP | DOWN | RIGHT]: '├', [UP | DOWN | LEFT]: '┤', [DOWN | LEFT | RIGHT]: '┬', [UP | LEFT | RIGHT]: '┴',
  [UP | DOWN | LEFT | RIGHT]: '┼',
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

export function toBase64(bytes: Uint8Array): string {
  const out: string[] = []
  for (let idx = 0; idx < bytes.length; idx += 3) {
    const b0 = bytes[idx] ?? 0
    const b1 = bytes[idx + 1] ?? 0
    const b2 = bytes[idx + 2] ?? 0
    const triple = (b0 << 16) | (b1 << 8) | b2
    out.push(
      B64[(triple >> 18) & 63] ?? '',
      B64[(triple >> 12) & 63] ?? '',
      idx + 1 < bytes.length ? (B64[(triple >> 6) & 63] ?? '') : '=',
      idx + 2 < bytes.length ? (B64[triple & 63] ?? '') : '=',
    )
  }
  return out.join('')
}

/** Raster에 넣을 수 있는 한 칸 폭 문자만 남긴다. */
export function safeLabel(text: string): string {
  let out = ''
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 63
    out += (code >= 0x20 && code <= 0x7e) || ch === '…' ? ch : '?'
  }
  return out
}

export function rasterize(layout: Layout): { columns: number; rows: number; cells: string; glyphs: string[] } {
  const { columns, rows } = layout
  const size = columns * rows
  const glyph = new Array<string>(size).fill(' ')
  const fg = new Uint32Array(size).fill(DEFAULT_COLOR)
  const bg = new Uint32Array(size).fill(DEFAULT_COLOR)
  const mask = new Uint8Array(size)
  const hot = new Uint8Array(size)
  const at = (x: number, y: number) => (x >= 0 && y >= 0 && x < columns && y < rows ? y * columns + x : -1)

  for (const wire of layout.wires) {
    for (let idx = 0; idx + 1 < wire.points.length; idx++) {
      const [ax, ay] = wire.points[idx] as [number, number]
      const [bx, by] = wire.points[idx + 1] as [number, number]
      const stepX = Math.sign(bx - ax)
      const stepY = Math.sign(by - ay)
      let cx = ax
      let cy = ay
      const mark = (x: number, y: number, bit: number) => {
        const cell = at(x, y)
        if (cell < 0) return
        mask[cell] = (mask[cell] ?? 0) | bit
        if (wire.isHot) hot[cell] = 1
      }
      mark(cx, cy, 0)
      while (cx !== bx || cy !== by) {
        const nx = cx + stepX
        const ny = cy + stepY
        mark(cx, cy, stepX > 0 ? RIGHT : stepX < 0 ? LEFT : stepY > 0 ? DOWN : UP)
        mark(nx, ny, stepX > 0 ? LEFT : stepX < 0 ? RIGHT : stepY > 0 ? UP : DOWN)
        cx = nx
        cy = ny
      }
    }
  }
  for (let cell = 0; cell < size; cell++) {
    const bits = mask[cell] ?? 0
    if (bits === 0) continue
    glyph[cell] = MASK_GLYPH[bits] ?? '┼'
    fg[cell] = hot[cell] === 1 ? HOT_COLOR : EDGE_COLOR
  }

  for (const box of layout.boxes) {
    const put = (x: number, y: number, ch: string, color: number, back = DEFAULT_COLOR) => {
      const cell = at(x, y)
      if (cell < 0) return
      glyph[cell] = ch
      fg[cell] = color
      bg[cell] = back
    }
    const right = box.x + box.w - 1
    for (let x = box.x; x <= right; x++) {
      const isLeft = x === box.x
      const isRight = x === right
      put(x, box.y, isLeft ? '╭' : isRight ? '╮' : '─', box.color)
      put(x, box.y + 2, isLeft ? '╰' : isRight ? '╯' : '─', box.color)
    }
    put(box.x, box.y + 1, '│', box.color)
    put(right, box.y + 1, '│', box.color)
    const text = ` ${box.label} `
    for (let idx = 0; idx < box.w - 2; idx++) put(box.x + 1 + idx, box.y + 1, text[idx] ?? ' ', box.fg, box.bg)
  }
  for (const junction of layout.junctions) {
    const cell = at(junction.x, junction.y)
    if (cell < 0) continue
    glyph[cell] = junction.isTop ? '┴' : '┬'
    fg[cell] = junction.isHot ? HOT_COLOR : EDGE_COLOR
  }
  for (const arrow of layout.arrows) {
    const cell = at(arrow.x, arrow.y)
    if (cell < 0) continue
    glyph[cell] = arrow.isUp ? '▲' : '▼'
    fg[cell] = arrow.isHot ? HOT_COLOR : EDGE_COLOR
  }

  const words = new Uint32Array(size * 3)
  for (let cell = 0; cell < size; cell++) {
    words[cell * 3] = (glyph[cell] ?? ' ').codePointAt(0) ?? 0x20
    words[cell * 3 + 1] = fg[cell] ?? DEFAULT_COLOR
    words[cell * 3 + 2] = bg[cell] ?? DEFAULT_COLOR
  }
  return { columns, rows, cells: toBase64(new Uint8Array(words.buffer)), glyphs: glyph }
}

/** 디버깅·테스트용: Raster 글자만 줄 단위 문자열로. */
export function renderText(layout: Layout): string {
  const { columns, glyphs } = rasterize(layout)
  const lines: string[] = []
  for (let row = 0; row * columns < glyphs.length; row++) lines.push(glyphs.slice(row * columns, (row + 1) * columns).join('').replace(/\s+$/, ''))
  return lines.join('\n')
}

// ───────────────────────── SVG (데스크톱·VS Code·모바일) ─────────────────────────

export function hex(color: number): string {
  return '#' + (color & 0xffffff).toString(16).padStart(6, '0')
}

function escapeXml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

export function toSvg(layout: Layout, readColor: number): string {
  const cw = 8
  const ch = 18
  const px = (x: number) => x * cw + cw / 2
  const py = (y: number) => y * ch + ch / 2
  const parts: string[] = []
  const strokeOf = (isHot: boolean) => (isHot ? hex(HOT_COLOR) : hex(EDGE_COLOR))
  for (const wire of [...layout.wires].sort((left, right) => Number(left.isHot) - Number(right.isHot))) {
    const points = wire.points.map(([x, y]) => `${px(x)},${py(y)}`).join(' ')
    parts.push(`<polyline points="${points}" fill="none" stroke="${strokeOf(wire.isHot)}" stroke-width="${wire.isHot ? 2 : 1.4}" stroke-linejoin="round"/>`)
  }
  for (const junction of layout.junctions) {
    const y1 = junction.isTop ? py(junction.y) - ch : py(junction.y) + ch
    parts.push(`<line x1="${px(junction.x)}" y1="${py(junction.y)}" x2="${px(junction.x)}" y2="${y1}" stroke="${strokeOf(junction.isHot)}" stroke-width="1.4"/>`)
  }
  for (const box of layout.boxes) {
    const x0 = px(box.x)
    const y0 = py(box.y)
    const x1 = px(box.x + box.w - 1)
    const y1 = py(box.y + 2)
    const isLatest = box.bg !== DEFAULT_COLOR
    parts.push(
      `<rect x="${x0}" y="${y0}" width="${x1 - x0}" height="${y1 - y0}" rx="5" fill="${isLatest ? hex(box.bg) : hex(box.color)}" fill-opacity="${isLatest ? 0.9 : 0.14}" stroke="${hex(box.color)}" stroke-width="1.5"/>`,
      `<text x="${(x0 + x1) / 2}" y="${py(box.y + 1) + 4}" text-anchor="middle" font-family="ui-monospace,Menlo,monospace" font-size="12" fill="${hex(isLatest ? 0x000000 : box.fg === DEFAULT_COLOR ? readColor : box.fg)}">${escapeXml(box.label)}</text>`,
    )
  }
  // 화살촉 끝은 상자 테두리에 닿게: 아래 화살표는 다음 줄(윗변), 위 화살표는 윗줄(아랫변).
  for (const arrow of layout.arrows) {
    const cx = px(arrow.x)
    const tip = arrow.isUp ? py(arrow.y - 1) : py(arrow.y + 1)
    const base = arrow.isUp ? tip + 8 : tip - 8
    parts.push(
      `<line x1="${cx}" y1="${py(arrow.y)}" x2="${cx}" y2="${base}" stroke="${strokeOf(arrow.isHot)}" stroke-width="1.4"/>`,
      `<polygon points="${cx - 5},${base} ${cx + 5},${base} ${cx},${tip}" fill="${strokeOf(arrow.isHot)}"/>`,
    )
  }
  const width = layout.columns * cw
  const height = layout.rows * ch
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${parts.join('')}</svg>`
}
