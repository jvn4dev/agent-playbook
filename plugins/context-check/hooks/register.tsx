import { atom, read, update } from 'claude-code'
import type { Register, EngineInterface, Color, TurnUsage } from 'claude-code'

import type { CacheWindow, RateLimitFill, Snapshot } from '../types'

const snapshot = atom({ plugin: 'context-check', key: 'snapshot' } as const, null)
const cacheWindow = atom({ plugin: 'context-check', key: 'cache' } as const, null)

const WARN_PERCENT = 70
const DANGER_PERCENT = 90
const BAR_WIDTH = 24
const BAR_FULL = '█'
const BAR_EMPTY = '░'

// 항목별 고유 색상: 컨텍스트와 각 구독 한도 창을 한눈에 구분한다.
const CONTEXT_COLOR: Color = 'cyan'
const RATE_LIMIT_STYLE: Record<string, { label: string; color: Color; order: number }> = {
  five_hour: { label: '5시간 세션', color: 'green', order: 0 },
  seven_day: { label: '7일 주간', color: 'magenta', order: 1 },
  spend_limit: { label: '지출 한도', color: 'yellow', order: 2 },
}
const UNKNOWN_LIMIT_COLOR: Color = 'blue'
const CACHE_COLOR: Color = 'blue'
const CACHE_LABEL = '캐시'
const TTL_MS = { '5m': 5 * 60_000, '1h': 60 * 60_000 } as const
// 만료 1분 전부터 경고색으로 바꿔 "지금 보내야 싸다"를 알린다.
const CACHE_WARN_MS = 60_000
const TICK_MS = 1000

// 이번 요청이 캐시를 읽거나 썼다면 그 수명을, 건드리지 않았다면 null을 돌려준다.
// 두 수명을 함께 썼으면 짧은 쪽이 먼저 사라지므로 5분으로 본다.
function cacheTtlOf(usage: TurnUsage | null, previous: CacheWindow | null): CacheWindow['ttl'] | null {
  if (usage === null) return null
  if (usage.cache_creation_input_tokens > 0) {
    if ((usage.ephemeral_5m_input_tokens ?? 0) > 0) return '5m'
    if ((usage.ephemeral_1h_input_tokens ?? 0) > 0) return '1h'
    return '5m'
  }
  // 읽기만 했으면 마지막으로 쓴 수명이 그대로 다시 시작된다.
  if (usage.cache_read_input_tokens > 0) return previous?.ttl ?? '5m'
  return null
}

function formatRemaining(ms: number): string {
  const totalSeconds = Math.ceil(ms / 1000)
  return `${Math.floor(totalSeconds / 60)}:${twoDigits(totalSeconds % 60)}`
}

function formatTokens(count: number): string {
  return String(count).replace(/\B(?=(\d{3})+(?!\d))/g, ',')
}

// 사용률이 임계치를 넘으면 항목 색 대신 경고·위험 색으로 바꾼다.
function colorFor(percent: number, base: Color): Color {
  if (percent >= DANGER_PERCENT) return 'error'
  if (percent >= WARN_PERCENT) return 'warning'
  return base
}

function filledCells(percent: number): number {
  return Math.min(BAR_WIDTH, Math.max(0, Math.round((percent / 100) * BAR_WIDTH)))
}

// 한글은 터미널에서 2칸을 차지하므로 표시 폭 기준으로 라벨을 맞춘다.
function displayWidth(text: string): number {
  let width = 0
  for (const char of text) width += char.codePointAt(0)! > 0x2e7f ? 2 : 1
  return width
}

function padLabel(text: string, width: number): string {
  return text + ' '.repeat(Math.max(0, width - displayWidth(text)))
}

function twoDigits(value: number): string {
  return value < 10 ? `0${value}` : String(value)
}

function formatReset(resetsAt: string | undefined, now: Date): string | null {
  if (resetsAt === undefined) return null
  const reset = new Date(resetsAt)
  if (Number.isNaN(reset.getTime())) return null
  const clock = `${twoDigits(reset.getHours())}:${twoDigits(reset.getMinutes())}`
  const sameDay = reset.getFullYear() === now.getFullYear() && reset.getMonth() === now.getMonth() && reset.getDate() === now.getDate()
  return sameDay ? clock : `${reset.getMonth() + 1}/${reset.getDate()} ${clock}`
}

function formatPercent(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(1)
}

function styleOf(limit: RateLimitFill): { label: string; color: Color; order: number } {
  return RATE_LIMIT_STYLE[limit.kind] ?? { label: limit.kind, color: UNKNOWN_LIMIT_COLOR, order: 99 }
}

async function refresh($: EngineInterface): Promise<void> {
  let next: Snapshot = { context: null, rateLimits: [] }
  try {
    const usage = await $.session.usage()
    const { tokens, window, percent } = usage.context
    next = {
      context: tokens === undefined || percent === undefined ? null : { tokens, window, percent },
      rateLimits: usage.rateLimits.map(limit => ({ kind: limit.kind, percentUsed: limit.percentUsed, resetsAt: limit.resetsAt })),
    }
  } catch {
    // 값을 가져올 수 없으면 '정보 없음'으로 그린다. 0%로 추정하지 않는다.
  }
  await update($, snapshot, () => next)
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await refresh($)
    // 남은 시간이 초 단위로 줄어드는 걸 보여주려고 1초마다 다시 그린다.
    $.clock.every(TICK_MS, () => $.ui.invalidate('ui.render'))
    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    // agentId가 있으면 서브에이전트의 턴이므로 메인 대화 턴만 갱신한다.
    if (e.agentId === undefined) await refresh($)
    return next(e)
  })

  // 캐시 수명은 응답이 끝난 때가 아니라 요청을 보낸 순간부터 센다.
  on('turn.step', async function* ($, e, next) {
    if (e.agentId !== undefined) return yield* next(e)
    const sentAt = await $.clock.now()
    const result = yield* next(e)
    const previous = await read($, cacheWindow)
    const ttl = cacheTtlOf(result.usage, previous)
    if (ttl !== null) await update($, cacheWindow, () => ({ at: sentAt, ttl }))
    return result
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey) return next(e)

    const snap = await read($, snapshot)
    const { Box, Text } = $.ui.resolve(e)
    const fill = snap?.context ?? null
    const limits = [...(snap?.rateLimits ?? [])].sort((lhs, rhs) => styleOf(lhs).order - styleOf(rhs).order)
    const cache = await read($, cacheWindow)
    const labelWidth = Math.max(displayWidth('컨텍스트'), displayWidth(CACHE_LABEL), ...limits.map(limit => displayWidth(styleOf(limit).label)))
    // 리셋 날짜 판정과 캐시 남은 시간이 같은 '지금'을 보도록 엔진 시계 한 번만 읽는다.
    const nowMs = await $.clock.now()
    const now = new Date(nowMs)
    const cacheTotalMs = cache === null ? 0 : TTL_MS[cache.ttl]
    const cacheLeftMs = cache === null ? 0 : Math.max(0, cache.at + cacheTotalMs - nowMs)
    const cacheFilled = cache === null ? 0 : filledCells((cacheLeftMs / cacheTotalMs) * 100)
    const cacheColor: Color = cacheLeftMs <= CACHE_WARN_MS ? 'warning' : CACHE_COLOR
    const cacheExpiry = cache === null ? null : new Date(cache.at + cacheTotalMs)

    const contextFilled = fill === null ? 0 : filledCells(fill.percent)
    const contextColor = fill === null ? CONTEXT_COLOR : colorFor(fill.percent, CONTEXT_COLOR)

    return (
      <Box flexDirection="column">
        <Box>
          <Text color={CONTEXT_COLOR} bold>{padLabel('컨텍스트', labelWidth)} </Text>
          {contextFilled > 0 && <Text color={contextColor}>{BAR_FULL.repeat(contextFilled)}</Text>}
          {contextFilled < BAR_WIDTH && <Text dimColor>{BAR_EMPTY.repeat(BAR_WIDTH - contextFilled)}</Text>}
          {fill === null ? (
            <Text dimColor> 정보 없음</Text>
          ) : (
            <Text color={contextColor} bold tabular> {fill.percent}%</Text>
          )}
          {fill !== null && (
            <Text dimColor> · {formatTokens(fill.tokens)} / {formatTokens(fill.window)} 토큰</Text>
          )}
          <Text dimColor> · 직전 응답 기준</Text>
        </Box>
        {cache !== null && (
          <Box>
            <Text color={CACHE_COLOR} bold>{padLabel(CACHE_LABEL, labelWidth)} </Text>
            {cacheFilled > 0 && <Text color={cacheColor}>{BAR_FULL.repeat(cacheFilled)}</Text>}
            {cacheFilled < BAR_WIDTH && <Text dimColor>{BAR_EMPTY.repeat(BAR_WIDTH - cacheFilled)}</Text>}
            {cacheLeftMs > 0 && <Text color={cacheColor} bold tabular> {formatRemaining(cacheLeftMs)}</Text>}
            {cacheLeftMs > 0 && (
              <Text dimColor> 남음 · {cache.ttl === '1h' ? '1시간' : '5분'} 캐시 · 만료 {twoDigits(cacheExpiry!.getHours())}:{twoDigits(cacheExpiry!.getMinutes())}</Text>
            )}
            {cacheLeftMs === 0 && <Text color="warning" bold> 만료됨</Text>}
            {cacheLeftMs === 0 && <Text dimColor> · 다음 요청은 대화 전체를 다시 캐시에 씀</Text>}
          </Box>
        )}
        {limits.map(limit => {
          const style = styleOf(limit)
          const used = Math.max(0, limit.percentUsed)
          const filled = filledCells(used)
          const color = colorFor(used, style.color)
          const remaining = Math.max(0, 100 - used)
          const reset = formatReset(limit.resetsAt, now)
          return (
            <Box>
              <Text color={style.color} bold>{padLabel(style.label, labelWidth)} </Text>
              {filled > 0 && <Text color={color}>{BAR_FULL.repeat(filled)}</Text>}
              {filled < BAR_WIDTH && <Text dimColor>{BAR_EMPTY.repeat(BAR_WIDTH - filled)}</Text>}
              <Text color={color} bold tabular> {formatPercent(used)}%</Text>
              <Text dimColor> 사용 · </Text>
              <Text color={style.color} tabular>{formatPercent(remaining)}%</Text>
              <Text dimColor> 남음</Text>
              {reset !== null && <Text dimColor> · 리셋 {reset}</Text>}
            </Box>
          )
        })}
      </Box>
    )
  })
}
