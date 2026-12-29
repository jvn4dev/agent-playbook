import { atom, read, update } from 'claude-code'
import type { Register, EngineInterface } from 'claude-code'

const suggestions = atom({ plugin: 'next-step', key: 'suggestions' } as const, null)

const MODEL = 'haiku'
const MAX_ITEMS = 3
const PROMPT_CHARS = 2000
const ANSWER_CHARS = 6000

const SYSTEM = `너는 코딩 에이전트 사용자의 "다음 할 일"을 제안한다.
직전 사용자 요청과 에이전트 답변을 보고, 사용자가 다음에 입력할 만한 프롬프트를 최대 ${MAX_ITEMS}개 만든다.
- 사용자가 직접 입력창에 칠 문장 그대로, 사용자가 쓴 언어로, 각 40자 이내.
- 답변이 남긴 확인 질문·후속 작업·검증·커밋 같은 자연스러운 다음 단계를 우선한다.
- 이미 끝난 일이나 답변과 무관한 일은 제안하지 않는다.
- 출력은 JSON 문자열 배열 하나만. 제안할 게 없으면 [].`

function clip(text: string, limit: number): string {
  return text.length <= limit ? text : `…${text.slice(text.length - limit)}`
}

// 모델이 코드펜스나 설명을 덧붙여도 첫 JSON 배열만 꺼낸다.
function parseItems(text: string): string[] {
  const match = text.match(/\[[\s\S]*\]/)
  if (match === null) return []
  try {
    const parsed: unknown = JSON.parse(match[0])
    if (!Array.isArray(parsed)) return []
    return parsed
      .filter((item): item is string => typeof item === 'string')
      .map(item => item.trim())
      .filter(item => item.length > 0)
      .slice(0, MAX_ITEMS)
  } catch {
    return []
  }
}

// 직전 요청과 답변으로 다음 작업 후보를 만든다. 실패하면 빈 목록.
async function suggest($: EngineInterface, prompt: string, answer: string): Promise<string[]> {
  const reply = await $.model.complete({
    model: MODEL,
    system: SYSTEM,
    prompt: `[사용자 요청]\n${clip(prompt, PROMPT_CHARS)}\n\n[에이전트 답변]\n${clip(answer, ANSWER_CHARS)}`,
    maxTokens: 400,
    effort: 'low',
  })
  return reply.isAnswered ? parseItems(reply.text) : []
}

export const register: Register = on => {
  let lastPrompt = ''
  // 새 요청이 오면 이전 턴용 제안 생성 결과는 버린다.
  let pendingTurnId: string | null = null

  on('prompt.submit', async ($, e, next) => {
    if (e.isMeta !== true) {
      // 알림·예약 실행이 연 턴은 사용자 요청이 아니므로 직전 요청으로 기억하지 않는다.
      if (e.origin.kind === 'composer') lastPrompt = e.text
      pendingTurnId = null
      // 제안 정리가 실패해도 사용자의 제출은 막지 않는다.
      await update($, suggestions, () => null).catch(() => undefined)
    }
    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    // 서브에이전트 턴·중단된 턴은 제안하지 않는다.
    if (e.agentId === undefined && !e.isAborted && e.answer.trim().length > 0) {
      pendingTurnId = e.turnId
      // 턴 종료를 막지 않도록 기다리지 않는다. 실패하면 조용히 제안 없이 둔다.
      const turnId = e.turnId
      void suggest($, lastPrompt, e.answer)
        .then(items => {
          if (pendingTurnId !== turnId) return
          return update($, suggestions, () => (items.length === 0 ? null : { turnId, items }))
        })
        .catch(() => undefined)
    }
    return next(e)
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey || e.props.isWorking || e.props.view.agentId !== undefined) return next(e)
    const current = await read($, suggestions)
    if (current === null) return next(e)

    const { Box, Button, Text } = $.ui.resolve(e)
    return (
      <Box flexDirection="column">
        <Text dimColor>다음 작업 · 누르거나 빈 입력창에서 숫자</Text>
        {current.items.map((item, index) => (
          <Button
            key={`next-${index + 1}`}
            label={item}
            hotkey={String(index + 1)}
            plain
            onPress={() => $.prompt.fill({ text: item })}
          />
        ))}
      </Box>
    )
  })
}
