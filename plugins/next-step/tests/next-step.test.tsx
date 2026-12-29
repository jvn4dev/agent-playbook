import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { On, ModelCompleteInput } from 'claude-code'

const BAND = {
  plugin: 'next-step',
  surface: 'terminal',
  component: 'AbovePrompt',
  props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 10, bodyColumns: 120, scroll: { offset: 0, bodyRows: 9 }, view: {} },
} as const

const USAGE = { input_tokens: 10, output_tokens: 10, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }

function serveModel(on: On, box: { reply: string; asks: ModelCompleteInput[]; delayMs?: number }, clock: ReturnType<typeof mock.clock>) {
  on('model.complete', async (_$, e) => {
    box.asks.push(e)
    if (box.delayMs) await clock.sleep(box.delayMs)
    return { value: { isAnswered: true, text: box.reply, usage: USAGE } }
  })
  on('prompt.submit', (_$, e) => ({ text: e.text }))
  on('turn.complete', (_$, e) => ({ text: e.answer }))
}

async function submit($: Engine, text: string) {
  await $.prompt.submit({ text, wait: false, origin: { kind: 'composer' } })
}

async function completeTurn($: Engine, fields: { answer?: string; turnId?: string; agentId?: string; isAborted?: boolean } = {}) {
  const { answer = '작업을 끝냈어요. 커밋할까요?', turnId = 't1', agentId, isAborted = false } = fields
  await $.turn.complete({ answer, durationMs: 10, isAborted, turnId, reason: 'answer', ...(agentId ? { agentId } : {}) })
}

test('턴이 끝나면 직전 요청·답변으로 제안을 만들어 숫자 단축키 버튼으로 그리고, 누르면 입력창에 채운다', async ($, on) => {
  const clock = mock.clock(on)
  const box = { reply: '```json\n["커밋해줘", "테스트 돌려줘", "PR 올려줘", "넷째"]\n```', asks: [] as ModelCompleteInput[] }
  serveModel(on, box, clock)
  const filled: string[] = []
  on('prompt.fill', (_, e) => {
    filled.push(e.text)
    return { isFilled: true, text: e.text, cursor: e.text.length }
  })

  await submit($, '버그 고쳐줘')
  await completeTurn($)
  await clock.settle()

  expect(box.asks[0]?.model).toBe('haiku')
  expect(String(box.asks[0]?.prompt)).toContain('버그 고쳐줘')
  expect(String(box.asks[0]?.prompt)).toContain('커밋할까요?')

  const ui = await $.ui.mount(BAND)
  const buttons = await ui.findAll({ type: 'Button' })
  expect(buttons.map(button => button.props.label)).toEqual(['커밋해줘', '테스트 돌려줘', 'PR 올려줘'])
  expect(buttons.map(button => button.props.hotkey)).toEqual(['1', '2', '3'])

  await ui.press({ key: 'next-2' })
  expect(filled).toEqual(['테스트 돌려줘'])
  await ui.unmount()
})

test('새 요청을 보내면 제안이 사라지고, 그 전에 늦게 도착한 이전 턴 제안은 버린다', async ($, on) => {
  const clock = mock.clock(on)
  const box = { reply: '["커밋해줘"]', asks: [] as ModelCompleteInput[], delayMs: 1000 }
  serveModel(on, box, clock)

  await submit($, '첫 요청')
  await completeTurn($)
  await submit($, '다음 요청')
  await clock.advance(1000)

  const ui = await $.ui.mount(BAND)
  expect(await ui.find({ type: 'Button' })).toBeUndefined()

  box.delayMs = 0
  await completeTurn($, { turnId: 't2' })
  await clock.settle()
  expect((await ui.find({ type: 'Button' }))?.props.label).toBe('커밋해줘')

  await submit($, '또 다른 요청')
  expect(await ui.find({ type: 'Button' })).toBeUndefined()
  await ui.unmount()
})

test('서브에이전트 턴·중단된 턴·빈 답변은 제안을 만들지 않는다', async ($, on) => {
  const clock = mock.clock(on)
  const box = { reply: '["커밋해줘"]', asks: [] as ModelCompleteInput[] }
  serveModel(on, box, clock)

  await submit($, '요청')
  await completeTurn($, { agentId: 'agent-1' })
  await completeTurn($, { isAborted: true })
  await completeTurn($, { answer: '  ' })
  await clock.settle()
  expect(box.asks).toHaveLength(0)
})

test('작업 중이거나 설문이 있으면 양보하고, 모델이 JSON이 아닌 답을 주면 아무것도 그리지 않는다', async ($, on) => {
  const clock = mock.clock(on)
  const box = { reply: '["커밋해줘"]', asks: [] as ModelCompleteInput[] }
  serveModel(on, box, clock)
  await submit($, '요청')
  await completeTurn($)
  await clock.settle()

  for (const props of [{ isWorking: true }, { hasSurvey: true }]) {
    const ui = await $.ui.mount({ ...BAND, props: { ...BAND.props, ...props } })
    expect(await ui.find({ type: 'Button' })).toBeUndefined()
    await ui.unmount()
  }

  box.reply = '제안할 게 없어요'
  await submit($, '요청 2')
  await completeTurn($, { turnId: 't2' })
  await clock.settle()
  const ui = await $.ui.mount(BAND)
  expect(await ui.find({ type: 'Button' })).toBeUndefined()
  await ui.unmount()
})
