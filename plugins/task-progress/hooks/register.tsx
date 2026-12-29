import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Progress } from '../types'

const progressAtom = atom({ plugin: 'task-progress', key: 'progress' } as const, null)
const doneAtom = atom({ plugin: 'task-progress', key: 'isDone' } as const, false)
const frameAtom = atom({ plugin: 'task-progress', key: 'frame' } as const, 0)

const TOOL_NAME = 'report_progress'
const FULL_TOOL_NAME = `mcp__task-progress__${TOOL_NAME}`
const BAR_WIDTH = 20
const TICK_MS = 400
const FRAMES_PER_TIP = 15

// 게임 로딩 화면처럼: 춤추는 마스코트, 깜빡이는 바 머리, 늘어나는 말줄임표, 돌아가는 팁.
const MASCOT = ["(>'-')>", "^('-')^", "<('-'<)", "^('-')^"]
const DONE_MASCOT = "\\('o')/"
const HEADS = ['▶', '▷']
const DOTS = ['', '.', '..', '...']
const STAGES: ReadonlyArray<{ until: number; label: string }> = [
  { until: 20, label: '탐색' },
  { until: 50, label: '전투' },
  { until: 80, label: '보스전' },
  { until: 100, label: '마무리' },
]
const TIPS = [
  'TIP: 로딩 화면을 노려봐도 속도는 빨라지지 않습니다.',
  'TIP: 버그는 다 고친 줄 알았을 때 가장 강해집니다.',
  'TIP: 진행률은 모델의 자기 신고입니다. 너무 믿지 마세요.',
  'TIP: 커피 한 잔 하기 딱 좋은 시간입니다.',
  'TIP: 테스트 없는 리팩터링은 세이브 없는 보스전입니다.',
  'TIP: "금방 끝나요"는 이 세계관에서 가장 위험한 주문입니다.',
  'TIP: 스택 트레이스는 아래에서 위로 읽으면 이야기가 됩니다.',
  'TIP: 잘 쓴 커밋 메시지는 미래의 나에게 남기는 공략집입니다.',
]

// 다른 플러그인이 prompt.compose를 가로채 시스템 프롬프트 섹션이 빠질 수 있어, 사용 지침은 도구 설명에 싣는다.
const DESCRIPTION = [
  '사용자 화면의 프롬프트 위 "작업 진행 표시줄"(한 문장 요약 + 퍼센트 바)을 갱신한다. 표시만 바꾸며 다른 효과는 없다.',
  '- 도구를 쓰는 작업을 시작하면 첫 도구 호출과 같은 응답에서 한 번 호출한다(summary: 이번 요청 전체를 한 문장으로, percent: 0~10).',
  '- summary는 진행 바 오른쪽에 붙는 게임 로딩 문구다. "~하는 중" 꼴로 끝내고 마침표·말줄임표는 붙이지 않는다(표시줄이 점을 애니메이션으로 붙인다). 예: "로그인 화면 고치는 중", 100일 땐 "~ 완료".',
  '- 주요 단계(조사 끝, 구현 끝, 검증 끝 등)를 넘길 때마다 summary를 지금 하는 일로 바꾸고 percent를 요청 전체 대비 솔직하게 갱신한다. 다른 도구 호출과 같은 응답에 병렬로 보내 턴을 늘리지 않는다.',
  '- 최종 답을 쓰기 직전에 percent 100으로 한 번 호출한다.',
  '- 도구 없이 바로 답하는 짧은 질문에는 호출하지 않는다. summary는 사용자의 응답 언어로 25자 안팎.',
].join('\n')

type TaskEntry = { status: string; activeForm: string }

function clampPercent(value: unknown): number {
  const num = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(num)) return 0
  return Math.max(0, Math.min(100, Math.round(num)))
}

function todoProgress(entries: TaskEntry[]): Progress | null {
  const live = entries.filter(entry => entry.status !== 'deleted')
  if (live.length === 0) return null
  const completed = live.filter(entry => entry.status === 'completed').length
  const current = live.find(entry => entry.status === 'in_progress')
  return {
    summary: current?.activeForm ?? (completed === live.length ? '할 일 목록을 모두 마쳤습니다' : '다음 할 일을 준비하는 중'),
    percent: Math.round((completed / live.length) * 100),
    source: 'todo',
  }
}

function bar(percent: number, frame: number, isDone: boolean): { filled: string; head: string; empty: string } {
  const cells = Math.round((percent / 100) * BAR_WIDTH)
  if (isDone || cells >= BAR_WIDTH) return { filled: '█'.repeat(BAR_WIDTH), head: '', empty: '' }
  return { filled: '█'.repeat(cells), head: HEADS[frame % HEADS.length]!, empty: '·'.repeat(BAR_WIDTH - cells - 1) }
}

function stageLabel(percent: number): string {
  return (STAGES.find(stage => percent < stage.until) ?? STAGES[STAGES.length - 1]!).label
}

function loadingText(summary: string): string {
  // 모델이 붙인 마침표·말줄임표는 떼고 애니메이션 점으로 대신한다.
  return summary.replace(/[.。…\s]+$/u, '')
}

async function applyTodo($: EngineInterface, entries: TaskEntry[], isModelReporting: boolean): Promise<void> {
  // 모델이 이번 턴에 직접 진행률을 보고했다면 그 값을 우선한다.
  if (isModelReporting) return
  const next = todoProgress(entries)
  if (next === null) return
  // 표시 갱신 실패가 할 일 도구 호출 자체를 막지 않게 삼킨다.
  await update($, progressAtom, () => next).catch(() => undefined)
}

export const register: Register = on => {
  // TaskCreate/TaskUpdate로 만든 할 일 목록. 모델이 직접 진행률을 보고하지 않은 턴의 대체 지표다.
  const tasks = new Map<string, TaskEntry>()
  let isModelReporting = false
  let ticker: { cancel: () => void } | null = null
  let tipSeed = 0

  function stopTicker(): void {
    ticker?.cancel()
    ticker = null
  }

  on('session.start', async ($, e, next) => {
    await $.tool.register({
      name: TOOL_NAME,
      description: DESCRIPTION,
      inputSchema: {
        type: 'object',
        properties: {
          summary: { type: 'string', description: '지금 하는 작업을 요약한 한 문장' },
          percent: { type: 'number', minimum: 0, maximum: 100, description: '이번 요청 전체 대비 완료율' },
        },
        required: ['summary', 'percent'],
      },
      isDeferred: false,
    })
    return next(e)
  })

  on('tool.call', async ($, e, next) => {
    if (e.tool === FULL_TOOL_NAME) {
      const input = e as unknown as { summary?: unknown; percent?: unknown }
      const summary = typeof input.summary === 'string' ? input.summary.trim() : ''
      if (summary !== '') {
        isModelReporting = true
        const reported: Progress = { summary, percent: clampPercent(input.percent), source: 'model' }
        await update($, progressAtom, () => reported).catch(() => undefined)
      }
      // tool.call에서 바로 답해 권한 확인을 건너뛴다(매 호출마다 승인 프롬프트가 뜨지 않게).
      return { result: '진행 표시를 갱신했습니다.' }
    }

    if (e.tool === 'TodoWrite') {
      const result = await next(e)
      await applyTodo($, e.todos.map(todo => ({ status: todo.status, activeForm: todo.activeForm })), isModelReporting)
      return result
    }

    if (e.tool === 'TaskCreate') {
      const result = await next(e)
      const match = JSON.stringify(result.result ?? '').match(/#(\d+)|"id"\s*:\s*"?(\w+)"?/)
      const taskId = match?.[1] ?? match?.[2]
      if (taskId !== undefined) {
        tasks.set(taskId, { status: 'pending', activeForm: e.activeForm ?? e.subject })
        await applyTodo($, [...tasks.values()], isModelReporting)
      }
      return result
    }

    if (e.tool === 'TaskUpdate') {
      const result = await next(e)
      const prev = tasks.get(e.taskId)
      if (prev !== undefined) {
        tasks.set(e.taskId, {
          status: e.status ?? prev.status,
          activeForm: e.activeForm ?? e.subject ?? prev.activeForm,
        })
        await applyTodo($, [...tasks.values()], isModelReporting)
      }
      return result
    }

    return next(e)
  })

  on('prompt.submit', async ($, e, next) => {
    isModelReporting = false
    // 표시 초기화 실패가 프롬프트 제출을 막지 않게 삼킨다.
    await update($, progressAtom, () => null).catch(() => undefined)
    await update($, doneAtom, () => false).catch(() => undefined)
    stopTicker()
    tipSeed = Math.floor(Math.random() * TIPS.length)
    ticker = $.clock.every(TICK_MS, () => {
      update($, frameAtom, frame => frame + 1).catch(() => undefined)
    })
    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    stopTicker()
    await update($, doneAtom, () => true)
    return next(e)
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const progress = await read($, progressAtom)
    if (e.props.hasSurvey || progress === null) return next(e)

    const isDone = (await read($, doneAtom)) && !e.props.isWorking
    const frame = await read($, frameAtom)
    const { Box, Text } = $.ui.resolve(e)
    const { filled, head, empty } = bar(progress.percent, frame, isDone)
    const color = isDone ? 'success' : 'claude'
    const mascot = isDone ? DONE_MASCOT : MASCOT[frame % MASCOT.length]!
    const tag = isDone ? '★ STAGE CLEAR ★' : `[${stageLabel(progress.percent)}]`
    const text = isDone ? loadingText(progress.summary) : `${loadingText(progress.summary)}${DOTS[frame % DOTS.length]}`
    const tip = TIPS[(Math.floor(frame / FRAMES_PER_TIP) + tipSeed) % TIPS.length]!
    const todoNote = progress.source === 'todo' ? ' (할 일 기준)' : ''

    return (
      <Box flexDirection="column">
        <Text wrap="truncate-end">
          <Text color={color}>{mascot.padEnd(8)}</Text>
          <Text dimColor>▕</Text>
          <Text color={color}>{filled}{head}</Text>
          <Text dimColor>{empty}▏</Text>
          <Text bold> {String(progress.percent).padStart(3)}% </Text>
          <Text color={isDone ? 'success' : 'warning'} bold={isDone}>{tag} </Text>
          <Text dimColor={isDone}>{text}</Text>
          <Text dimColor>{todoNote}</Text>
        </Text>
        {isDone ? null : (
          <Text dimColor wrap="truncate-end">
            {'        '}{tip}
          </Text>
        )}
      </Box>
    )
  })
}
