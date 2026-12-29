import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { EntryMode, Note } from '../types'

const PANE = 'memo'
const TITLE = '메모장'
const STORE_KEY = 'notes'
const MAX_NOTES = 200
const TODO_PREFIX = /^(?:-\s*)?\[\s?\]\s*/

const notes = atom({ plugin: 'memo', key: 'notes' } as const, [])
const mode = atom({ plugin: 'memo', key: 'mode' } as const, 'memo')

type Dollar = EngineInterface

function isNote(value: unknown): value is Note {
  if (typeof value !== 'object' || value === null) return false
  const row = value as Record<string, unknown>
  return typeof row.id === 'string' && typeof row.text === 'string' && typeof row.isTodo === 'boolean' && typeof row.isDone === 'boolean'
}

async function persist($: Dollar, list: Note[]): Promise<void> {
  await $.store.set(STORE_KEY, list)
}

async function change($: Dollar, fn: (list: Note[]) => Note[]): Promise<void> {
  const list = await update($, notes, current => fn(current ?? []))
  await persist($, list ?? [])
}

/** 입력 텍스트를 메모로 추가한다. `[] 내용`·`- [ ] 내용`은 모드와 관계없이 할 일로 들어간다. */
async function addNote($: Dollar, raw: string, entryMode: EntryMode): Promise<Note | null> {
  const hasTodoPrefix = TODO_PREFIX.test(raw)
  const text = raw.replace(TODO_PREFIX, '').trim()
  if (text === '') return null
  const createdAt = await $.clock.now()
  const note: Note = {
    id: `${createdAt.toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    text,
    isTodo: hasTodoPrefix || entryMode === 'todo',
    isDone: false,
    createdAt,
  }
  await change($, list => [...list, note].slice(-MAX_NOTES))
  return note
}

async function send($: Dollar, text: string): Promise<void> {
  const sent = await $.prompt.submit({ text, asUser: true })
  if (sent.drop !== undefined) {
    $.ui.toast(`보내지 못했습니다: ${sent.drop}`)
    return
  }
  $.ui.toast('클로드에게 보냈습니다.')
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'memo',
      description: '메모장 패널을 연다. 텍스트를 붙이면 바로 메모로 추가한다 ("[] 내용"은 할 일).',
      argumentHint: '[메모 내용]',
    })
    const stored = await $.store.get(STORE_KEY)
    const list = Array.isArray(stored) ? stored.filter(isNote) : []
    await update($, notes, () => list)
    void $.ui.open({ id: PANE, title: TITLE })
    return next(e)
  })

  on('command.run', { command: 'memo' }, async ($, e) => {
    const text = e.args.trim()
    if (text !== '') {
      const note = await addNote($, text, await read($, mode))
      return { text: note === null ? '빈 메모는 추가하지 않습니다.' : `메모장에 추가했습니다: ${note.text}` }
    }
    const opened = await $.ui.open({ id: PANE, title: TITLE, focus: true })
    return { text: opened.isPlaced ? '메모장 패널을 열었습니다.' : `메모장 패널을 열지 못했습니다: ${opened.reason}` }
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const elements = $.ui.resolve(e)
    const { Box, Text, Button } = elements
    // Input은 터미널·데스크톱 표면에만 있다. 없는 표면에서는 /memo 명령으로 추가하도록 안내한다.
    const Input = 'Input' in elements ? elements.Input : null
    const list = await read($, notes)
    const entryMode = await read($, mode)
    const todos = list.filter(note => note.isTodo)
    const openTodos = todos.filter(note => !note.isDone)
    const doneCount = todos.length - openTodos.length

    return (
      <Box flexDirection="column" gap={1}>
        <Box gap={1}>
          <Button
            key="mode"
            hotkey="m"
            label={entryMode === 'todo' ? '☐ 할 일 모드' : '✎ 메모 모드'}
            onPress={() => void update($, mode, current => (current === 'todo' ? 'memo' : 'todo'))}
          />
          {Input !== null ? (
            <Input
              key="new"
              autoFocus
              placeholder={entryMode === 'todo' ? '할 일 입력 후 Enter' : '메모 입력 후 Enter ("[] 내용"은 할 일)'}
              value=""
              submitLabel="추가"
              onSubmit={value => void addNote($, value, entryMode)}
            />
          ) : (
            <Text dimColor>이 화면에서는 /memo [내용] 으로 추가하세요.</Text>
          )}
        </Box>

        {list.length === 0 && <Text dimColor>아직 메모가 없습니다. 위 입력창에 적고 Enter를 누르세요.</Text>}

        {list.length > 0 && (
          <Box flexDirection="column">
            {list.map(note => (
              <Box key={`row-${note.id}`} gap={1}>
                {note.isTodo ? (
                  <Button
                    key={`toggle-${note.id}`}
                    plain
                    label={note.isDone ? '[x]' : '[ ]'}
                    onPress={() => void change($, rows => rows.map(row => (row.id === note.id ? { ...row, isDone: !row.isDone } : row)))}
                  />
                ) : (
                  <Text dimColor> • </Text>
                )}
                <Box flexGrow={1}>
                  <Text strikethrough={note.isDone} dimColor={note.isDone} wrap="wrap">
                    {note.text}
                  </Text>
                </Box>
                <Button key={`send-${note.id}`} plain label="보내기" onPress={() => void send($, note.text)} />
                <Button key={`del-${note.id}`} plain dimColor label="삭제" onPress={() => void change($, rows => rows.filter(row => row.id !== note.id))} />
              </Box>
            ))}
          </Box>
        )}

        {list.length > 0 && (
          <Box gap={1} flexWrap="wrap">
            {openTodos.length > 0 && (
              <Button
                key="send-todos"
                hotkey="s"
                label={`미완료 할 일 ${openTodos.length}개 보내기`}
                onPress={() => void send($, `다음 할 일을 순서대로 처리해줘:\n${openTodos.map(note => `- ${note.text}`).join('\n')}`)}
              />
            )}
            {doneCount > 0 && (
              <Button key="clear-done" label={`완료 ${doneCount}개 지우기`} onPress={() => void change($, rows => rows.filter(row => !(row.isTodo && row.isDone)))} />
            )}
            <Button key="clear-all" dimColor label="전체 삭제" onPress={() => void change($, () => [])} />
          </Box>
        )}

        <Text dimColor>
          {list.length}개 메모 · 할 일 {openTodos.length}/{todos.length} 남음 · /memo [내용]으로도 추가
        </Text>
      </Box>
    )
  })
}
