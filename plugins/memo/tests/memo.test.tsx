import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { On } from 'claude-code'

const PANE = {
  plugin: 'memo',
  component: 'Pane',
  props: { title: '메모장', isFocused: true, bodyColumns: 100, placement: 'dock', scroll: { offset: 0, bodyRows: 30 }, view: {} },
  requestId: 'memo',
} as const

type Sent = { text: string; origin: string | undefined; asUser: true | undefined }
type World = { stored: Map<string, unknown>; opens: string[]; sent: Sent[] }

function serveWorld(on: On, initial: Record<string, unknown> = {}): World {
  const world: World = { stored: new Map(Object.entries(initial)), opens: [], sent: [] }
  mock.clock(on, { now: 1_700_000_000_000 })
  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  on('command.register', (_$, e) => ({ value: { command: e.name } }))
  on('ui.open', (_$, e) => {
    world.opens.push(e.id)
    return { value: { isPlaced: true as const } }
  })
  on('ui.toast', () => ({ value: undefined }))
  on('store.get', (_$, e) => ({ value: world.stored.get(e.key) }))
  on('store.set', (_$, e) => {
    world.stored.set(e.key, e.value)
    return { value: undefined }
  })
  on('prompt.submit', (_$, e) => {
    const origin = e.origin as { kind: string; asUser?: true } | undefined
    world.sent.push({ text: e.text, origin: origin?.kind, asUser: origin?.asUser })
    return { text: e.text }
  })
  return world
}

async function startSession($: Engine) {
  await $.session.start({ cwd: '/tmp', surface: 'terminal', isInteractive: true })
}

test('세션 시작에 패널을 열고 저장된 메모를 불러온다', async ($, on) => {
  const world = serveWorld(on, { notes: [{ id: 'a', text: '어제 적은 메모', isTodo: false, isDone: false, createdAt: 1 }] })
  await startSession($)
  expect(world.opens).toEqual(['memo'])
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: '어제 적은 메모' })).toBeDefined()
  await ui.unmount()
})

test('입력창에 적고 Enter를 누르면 메모가 추가되고 저장된다', async ($, on) => {
  const world = serveWorld(on)
  await startSession($)
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    await ui.input({ key: 'new', text: `목록 썸네일 버그 확인 (${surface})` })
    expect(await ui.find({ type: 'Text', text: `목록 썸네일 버그 확인 (${surface})` })).toBeDefined()
    await ui.unmount()
  }
  const stored = world.stored.get('notes') as { text: string; isTodo: boolean }[]
  expect(stored).toHaveLength(2)
  expect(stored[0]?.isTodo).toBe(false)
})

test('"[] 내용" 또는 할 일 모드로 적으면 체크박스가 생기고 토글할 수 있다', async ($, on) => {
  const world = serveWorld(on)
  await startSession($)
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })

  await ui.input({ key: 'new', text: '[] 릴리즈 노트 쓰기' })
  await ui.press({ key: 'mode' })
  await ui.input({ key: 'new', text: '테스트 돌리기' })
  const boxes = await ui.findAll({ type: 'Button', text: '[ ]' })
  expect(boxes).toHaveLength(2)
  expect(await ui.find({ type: 'Text', text: /할 일 2\/2 남음/ })).toBeDefined()

  const firstKey = boxes[0]?.key ?? ''
  await ui.press({ key: firstKey })
  expect(await ui.findAll({ type: 'Button', text: '[x]' })).toHaveLength(1)
  expect((await ui.find({ type: 'Text', text: '릴리즈 노트 쓰기' }))?.props.strikethrough).toBe(true)
  expect(await ui.find({ type: 'Text', text: /할 일 1\/2 남음/ })).toBeDefined()

  await ui.press({ key: 'clear-done' })
  expect(await ui.find({ type: 'Text', text: '릴리즈 노트 쓰기' })).toBeUndefined()
  expect((world.stored.get('notes') as unknown[]).length).toBe(1)
  await ui.unmount()
})

test('보내기 버튼은 메모를 사용자의 말로 클로드에게 제출한다', async ($, on) => {
  const world = serveWorld(on)
  await startSession($)
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.input({ key: 'new', text: 'TodoItem 동등성 비교에 완료 상태가 빠진 이유 설명해줘' })
  const sendButton = await ui.find({ type: 'Button', text: '보내기' })
  await ui.press({ key: sendButton?.key ?? '' })
  expect(world.sent).toEqual([{ text: 'TodoItem 동등성 비교에 완료 상태가 빠진 이유 설명해줘', origin: 'plugin', asUser: true }])

  await ui.input({ key: 'new', text: '[] 린트 돌리기' })
  await ui.input({ key: 'new', text: '[] 커밋하기' })
  await ui.press({ key: 'send-todos' })
  expect(world.sent[1]?.text).toBe('다음 할 일을 순서대로 처리해줘:\n- 린트 돌리기\n- 커밋하기')
  await ui.unmount()
})

test('삭제 버튼은 그 메모만 지운다', async ($, on) => {
  const world = serveWorld(on)
  await startSession($)
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.input({ key: 'new', text: '첫째' })
  await ui.input({ key: 'new', text: '둘째' })
  const deletes = await ui.findAll({ type: 'Button', text: '삭제' })
  await ui.press({ key: deletes[0]?.key ?? '' })
  expect(await ui.find({ type: 'Text', text: '첫째' })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: '둘째' })).toBeDefined()
  expect((world.stored.get('notes') as { text: string }[]).map(note => note.text)).toEqual(['둘째'])
  await ui.unmount()
})
