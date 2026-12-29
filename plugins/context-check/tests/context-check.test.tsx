import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { On, SessionUsage, TurnUsage } from 'claude-code'

const BAND = {
  plugin: 'context-check',
  component: 'AbovePrompt',
  props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 10, bodyColumns: 120, scroll: { offset: 0, bodyRows: 9 }, view: {} },
} as const

const SURFACES = ['terminal', 'desktop'] as const
const PERCENT = { type: 'Text', text: /^ \d+%$/ } as const
const TOKENS = { type: 'Text', text: /토큰$/ } as const
const BAR = { type: 'Text', text: /^█+$/ } as const

function usageOf(context: SessionUsage['context'], rateLimits: SessionUsage['rateLimits'] = []): SessionUsage {
  return { startedAt: 0, context, rateLimits, cost: { usd: 0 } }
}

// 렌더와 1초 타이머가 엔진 시계를 읽으므로 모든 테스트가 가짜 시계 위에서 돈다.
const DEFAULT_NOW = new Date(2026, 9, 14, 10, 0).getTime()

function serveEngine(on: On, box: { usage: SessionUsage }, now = DEFAULT_NOW) {
  const clock = mock.clock(on, { now })
  on('session.usage', () => ({ value: box.usage }))
  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  on('turn.complete', (_$, e) => ({ text: e.answer }))
  return clock
}

async function startSession($: Engine) {
  await $.session.start({ cwd: '/tmp', surface: 'terminal', isInteractive: true })
}

async function completeTurn($: Engine, agentId?: string) {
  await $.turn.complete({ answer: 'ok', durationMs: 10, isAborted: false, turnId: 't1', reason: 'answer', ...(agentId ? { agentId } : {}) })
}

test('세션 시작 시 사용률·토큰 수를 직전 응답 기준으로 컨텍스트 색 바로 그린다', async ($, on) => {
  serveEngine(on, { usage: usageOf({ tokens: 67500, window: 150000, percent: 45 }) })
  await startSession($)
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...BAND, surface })
    const percent = await ui.find(PERCENT)
    expect(percent?.text).toBe(' 45%')
    expect(percent?.props.color).toBe('cyan')
    expect((await ui.find(TOKENS))?.text).toBe(' · 67,500 / 150,000 토큰')
    const bar = await ui.find(BAR)
    expect(bar?.text).toBe('█'.repeat(11))
    expect(bar?.props.color).toBe('cyan')
    expect((await ui.find({ type: 'Text', text: /^░+$/ }))?.text).toBe('░'.repeat(13))
    expect(await ui.find({ type: 'Text', text: /직전 응답 기준/ })).toBeDefined()
    await ui.unmount()
  }
})

test('70% 이상은 warning, 90% 이상은 error 색으로 그린다', async ($, on) => {
  const box = { usage: usageOf({ tokens: 105000, window: 150000, percent: 70 }) }
  serveEngine(on, box)
  await startSession($)
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect((await ui.find(PERCENT))?.props.color).toBe('warning')
  expect((await ui.find(BAR))?.props.color).toBe('warning')

  box.usage = usageOf({ tokens: 135000, window: 150000, percent: 90 })
  await completeTurn($)
  expect((await ui.find(PERCENT))?.props.color).toBe('error')
  expect((await ui.find(BAR))?.props.color).toBe('error')
  await ui.unmount()
})

test('값이 없으면 0%가 아니라 정보 없음으로 그린다', async ($, on) => {
  serveEngine(on, { usage: usageOf({ window: 150000 }) })
  await startSession($)
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: '정보 없음' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /%/ })).toBeUndefined()
  expect(await ui.find(BAR)).toBeUndefined()
  expect((await ui.find({ type: 'Text', text: /^░+$/ }))?.text).toBe('░'.repeat(24))
  await ui.unmount()
})

test('메인 대화 턴 종료에만 갱신하고 서브에이전트 턴은 무시한다', async ($, on) => {
  const box = { usage: usageOf({ tokens: 15000, window: 150000, percent: 10 }) }
  serveEngine(on, box)
  await startSession($)
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })

  box.usage = usageOf({ tokens: 30000, window: 150000, percent: 20 })
  await completeTurn($, 'agent-1')
  expect((await ui.find(TOKENS))?.text).toBe(' · 15,000 / 150,000 토큰')

  await completeTurn($)
  expect((await ui.find(TOKENS))?.text).toBe(' · 30,000 / 150,000 토큰')
  await ui.unmount()
})

test('구독 한도는 종류별 고유 색 바그래프로 사용·남은 비율과 리셋 시각을 한 줄씩 그린다', async ($, on) => {
  const resetsAt = new Date(2026, 9, 14, 14, 30).toISOString()
  serveEngine(on, {
    usage: usageOf({ tokens: 15000, window: 150000, percent: 10 }, [
      { kind: 'seven_day', percentUsed: 50, resetsAt: new Date(2026, 9, 20, 9, 5).toISOString() },
      { kind: 'five_hour', percentUsed: 23.5, resetsAt },
    ]),
  })
  await startSession($)
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })

  const labels = await ui.findAll({ type: 'Text', text: /^(컨텍스트|5시간 세션|7일 주간) *$/ })
  expect(labels.map(label => label.text.trim())).toEqual(['컨텍스트', '5시간 세션', '7일 주간'])
  expect(labels.map(label => label.props.color)).toEqual(['cyan', 'green', 'magenta'])

  const bars = await ui.findAll(BAR)
  expect(bars.map(bar => bar.text.length)).toEqual([2, 6, 12])
  expect(bars.map(bar => bar.props.color)).toEqual(['cyan', 'green', 'magenta'])

  expect((await ui.find({ type: 'Text', text: ' 23.5%' }))?.props.color).toBe('green')
  expect((await ui.find({ type: 'Text', text: '76.5%' }))?.props.color).toBe('green')
  expect((await ui.find({ type: 'Text', text: ' 50%' }))?.props.color).toBe('magenta')
  expect((await ui.find({ type: 'Text', text: '50%' }))?.props.color).toBe('magenta')
  expect(await ui.find({ type: 'Text', text: ' · 리셋 14:30' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: ' · 리셋 10/20 09:05' })).toBeDefined()
  await ui.unmount()
})

test('구독 한도도 임계치를 넘으면 warning·error 색으로 바뀐다', async ($, on) => {
  serveEngine(on, {
    usage: usageOf({ tokens: 15000, window: 150000, percent: 10 }, [
      { kind: 'five_hour', percentUsed: 75 },
      { kind: 'seven_day', percentUsed: 95 },
    ]),
  })
  await startSession($)
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect((await ui.find({ type: 'Text', text: ' 75%' }))?.props.color).toBe('warning')
  expect((await ui.find({ type: 'Text', text: ' 95%' }))?.props.color).toBe('error')
  const bars = await ui.findAll(BAR)
  expect(bars.map(bar => bar.props.color)).toEqual(['cyan', 'warning', 'error'])
  await ui.unmount()
})

test('설문이 밴드를 차지하면 양보한다', async ($, on) => {
  serveEngine(on, { usage: usageOf({ tokens: 15000, window: 150000, percent: 10 }) })
  on('ui.render', { component: 'AbovePrompt' }, ($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text>survey</Text>
  })
  await startSession($)
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal', props: { ...BAND.props, hasSurvey: true } })
  expect(await ui.find({ type: 'Text', text: /컨텍스트/ })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: 'survey' })).toBeDefined()
  await ui.unmount()
})

const CACHE_START = new Date(2026, 10, 19, 14, 0, 0).getTime()

function cacheUsage(fields: Partial<TurnUsage>): TurnUsage {
  return { input_tokens: 10, output_tokens: 10, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, model: 'test', ...fields }
}

function serveSteps(on: On, box: { usage: TurnUsage | null }) {
  on('turn.step', async function* (_$, e) {
    return { turnId: e.turnId, index: e.index, answer: 'ok', toolUses: [], stopReason: 'end_turn', usage: box.usage }
  })
}

async function runStep($: Engine, agentId?: string) {
  const stream = $.turn.step({ turnId: 't1', index: 0, model: 'test', messageCount: 1, ...(agentId ? { agentId } : {}) })
  for await (const _chunk of stream) { /* 끝까지 읽기만 한다 */ }
}

const CACHE_LEFT = { type: 'Text', text: /^ \d+:\d{2}$/ } as const

test('요청 전엔 캐시 행이 없고, 5분 캐시를 쓰면 요청 시각부터 남은 시간·만료 시각을 그린다', async ($, on) => {
  const clock = serveEngine(on, { usage: usageOf({ tokens: 15000, window: 150000, percent: 10 }) }, CACHE_START)
  serveSteps(on, { usage: cacheUsage({ cache_creation_input_tokens: 5000, ephemeral_5m_input_tokens: 5000, ephemeral_1h_input_tokens: 0 }) })
  await startSession($)
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: /^캐시 *$/ })).toBeUndefined()

  await runStep($)
  await clock.advance(1000)
  const left = await ui.find(CACHE_LEFT)
  expect(left?.text).toBe(' 4:59')
  expect(left?.props.color).toBe('blue')
  expect(await ui.find({ type: 'Text', text: ' 남음 · 5분 캐시 · 만료 14:05' })).toBeDefined()
  await ui.unmount()
})

test('만료 1분 전부터 경고색, 지나면 만료됨으로 바뀐다', async ($, on) => {
  const clock = serveEngine(on, { usage: usageOf({ tokens: 15000, window: 150000, percent: 10 }) }, CACHE_START)
  serveSteps(on, { usage: cacheUsage({ cache_creation_input_tokens: 5000 }) })
  await startSession($)
  await runStep($)
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })

  await clock.advance(4 * 60_000 + 30_000)
  expect((await ui.find(CACHE_LEFT))?.props.color).toBe('warning')

  await clock.advance(60_000)
  expect(await ui.find(CACHE_LEFT)).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: ' 만료됨' })).toBeDefined()
  await ui.unmount()
})

test('1시간 캐시를 쓰면 1시간 기준으로, 읽기만 한 요청은 같은 수명을 처음부터 다시 센다', async ($, on) => {
  const steps = { usage: cacheUsage({ cache_creation_input_tokens: 5000, ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: 5000 }) as TurnUsage | null }
  const clock = serveEngine(on, { usage: usageOf({ tokens: 15000, window: 150000, percent: 10 }) }, CACHE_START)
  serveSteps(on, steps)
  await startSession($)
  await runStep($)
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect((await ui.find(CACHE_LEFT))?.text).toBe(' 60:00')

  await clock.advance(10 * 60_000)
  steps.usage = cacheUsage({ cache_read_input_tokens: 5000 })
  await runStep($)
  await clock.settle()
  expect((await ui.find(CACHE_LEFT))?.text).toBe(' 60:00')
  expect(await ui.find({ type: 'Text', text: /1시간 캐시 · 만료 15:10$/ })).toBeDefined()
  await ui.unmount()
})

test('서브에이전트 요청과 캐시를 건드리지 않은 요청은 캐시 시계를 바꾸지 않는다', async ($, on) => {
  const steps = { usage: cacheUsage({ cache_creation_input_tokens: 5000 }) as TurnUsage | null }
  const clock = serveEngine(on, { usage: usageOf({ tokens: 15000, window: 150000, percent: 10 }) }, CACHE_START)
  serveSteps(on, steps)
  await startSession($)
  await runStep($)
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })

  await clock.advance(60_000)
  await runStep($, 'agent-1')
  steps.usage = cacheUsage({})
  await runStep($)
  steps.usage = null
  await runStep($)
  await clock.settle()
  expect((await ui.find(CACHE_LEFT))?.text).toBe(' 4:00')
  await ui.unmount()
})
