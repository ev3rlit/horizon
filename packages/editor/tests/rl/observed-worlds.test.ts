import assert from 'node:assert/strict'
import test from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { address, forWorld } from '../../src/live-world/observation'
import { EnvironmentView, ParallelEnvironments } from '../../src/rl/platform/Environment'
import type { Step } from '../../src/rl/platform/types'

const row: Step = {
  sessionRef: 'one',
  slot: 'north',
  generation: 1,
  key: 'sample',
  episode: 3,
  decision: 1,
  reward: 0,
  terminal: false,
  worker: 0,
}
const otherSession = { ...row, key: 'other', sessionRef: 'two' }
const next = { ...row, key: 'next', decision: 2, reward: -0.125, terminal: true }
const reset = { ...row, key: 'reset', episode: 4, generation: 2 }

function view(steps: Step[], selected?: Step, loading = false) {
  return renderToStaticMarkup(
    createElement(EnvironmentView, {
      steps,
      selected,
      loading,
      fields: ['speed', 'position'],
      onSelect: () => {},
    }),
  )
}

test('a read-only pin requires the same id and generation in both world projections', () => {
  const pin = address({ id: 'area@1', generation: 2 })
  const matches = forWorld(pin, (entry: { name: string; version: number }) => ({
    id: entry.name,
    generation: entry.version,
  }))
  assert.ok(matches({ name: 'area@1', version: 2 }))
  assert.ok(!matches({ name: 'area@1', version: 3 }))
  assert.ok(!matches({ name: 'area', version: 2 }))
})

test('the environment list shows latest commits by session and slot, including zero values', () => {
  const html = renderToStaticMarkup(
    createElement(ParallelEnvironments, {
      steps: [row, otherSession, next],
      selected: row,
      select: () => {},
    }),
  )
  assert.equal(html.match(/data-slot="north"/g)?.length, 2)
  assert.match(html, /data-rl-key="next" aria-pressed="true"/)
  assert.match(html, /data-rl-key="other" aria-pressed="false"/)
  assert.match(html, /워커 0/)
  assert.match(html, /-0.125/)
  assert.doesNotMatch(html, /data-rl-key="sample"/)
})

test('explicit timeline navigation can traverse a reset, never a different slot or session', () => {
  const html = view([row, otherSession, { ...row, key: 'another', slot: 'south' }, next, reset], next)
  assert.match(html, /type="range" min="0" max="2"/)
  assert.match(html, /data-rl-key="next"/)
  assert.match(html, /이 스텝에는 관측값이 없습니다/)
  for (const change of [
    { generation: 2 },
    { episode: 4 },
    { decision: 2 },
    { slot: 'south' },
    { key: 'lost' },
    { sessionRef: 'two' },
  ]) {
    const gone = view([row], { ...row, ...change, observation: [1234] })
    assert.match(gone, /선택한 스텝이 현재 기록에 없습니다/)
    assert.doesNotMatch(gone, /1234|data-rl-key/)
  }
})

test('only loaded step detail exposes pre-action observations and masks, including action zero', () => {
  const detail = {
    ...next,
    agents: [{ name: 'pilot', action: 0, mask: [true, false, true] }],
    observation: [-0.625, 1],
  }
  const html = view([row, next], detail)
  assert.match(html, /speed/)
  assert.match(html, />-0.625</)
  assert.match(html, /보상 <code data-reward="-1">-0.125</)
  assert.match(html, /행동 <code>0</)
  assert.match(html, /허용 2 \/ 3/)
  assert.match(html, /0, 2/)
  const loading = view([row, next], detail, true)
  assert.match(loading, /불러오는 중/)
  assert.doesNotMatch(loading, /speed|pilot|-0.625/)
})

test('observation rendering bounds the grid and handles all-zero vectors without NaN', () => {
  const zeros = view([row], { ...row, observation: Array(1694).fill(0) })
  assert.equal(zeros.match(/<path /g)?.length, 3) // two navigation icons plus one signed grid bucket
  assert.doesNotMatch(zeros, /NaN|Infinity/)
  const wide = view([row], { ...row, observation: Array.from({ length: 65536 }, (_, i) => i - 37) })
  assert.match(wide, /65536개/)
  assert.match(wide, /0–2047/)
  assert.equal(wide.match(/h\.92v\.91/g)?.length, 2048)
})
