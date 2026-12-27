import { z } from 'zod'
import { cards } from '../../../../../examples/spellimals/cards'
import { journal, resume, simulate, verdict } from '../../../../../examples/spellimals/journey'
import { draft, select } from '../../../../../examples/spellimals/learning/draft'
import { observe, reward } from '../../../../../examples/spellimals/learning/task'
import { decisions, slots } from './decisions'
import { bundled, equal, type Source } from './files'
import type { Report } from './types'

const stages = ['before', 'after'] as const
type Stage = (typeof stages)[number]
type Scope = { sourceRef: string; runId: string; attemptId: string; hostId: string }
type Model = { before: string; after: string; schedule: unknown }
type Meta = { spec_sha256: string; space_sha256: string; task: string }
const digest = z.string().regex(/^[a-f0-9]{64}$/)
const ending = z.enum(['dawn', 'dusk', 'draw'])
const action = z.int().min(0).max(41)
const game = z.object({
  seed: z.uint32(),
  round: z.literal(5),
  log: journal,
  party: z.unknown(),
  actions: z.array(action).length(4),
  verdict: z.object({ frame: z.uint32(), damage: z.tuple([z.uint32(), z.uint32()]), outcome: ending }),
  spec_sha256: digest.optional(),
  space_sha256: digest.optional(),
  controller: z.string().optional(),
  manual: z.boolean().optional(),
})
type Game = z.infer<typeof game>
const input = z.object({
  observation: z.array(z.number()).length(1694),
  mask: z.array(z.boolean()).length(42),
})
const probeSet = z.array(input).length(64)
const answerSet = z.object({ inputs: probeSet, actions: z.array(action).length(64) })
const normalization = z.object({
  mean: z.array(z.number()).length(1694),
  variance: z.array(z.number().nonnegative()).length(1694),
  count: z.number().positive(),
  clip: z.number().positive(),
  epsilon: z.number().positive(),
})
const config = z.object({
  stage: z.enum(stages),
  modelSeed: z.literal(71),
  schedule: z.unknown(),
  normObs: z.literal(true),
  normReward: z.literal(false),
  mode: z.literal('smoke'),
})
const point = z.object({
  manual: z.literal(false).optional(),
  controller: z.never().optional(),
  seed: z.uint32(),
  slot: z.string(),
  episode: z.literal(1),
  actions: z.array(action).length(4),
  reward: z.array(z.number()).length(4),
  outcome: ending,
})
const policy = z.object({
  manual: z.literal(false).optional(),
  stage: z.enum(stages),
  modelSeed: z.literal(71),
  purpose: z.literal('check'),
  task: z.string(),
  specSha256: digest,
  bundleId: digest,
  journeys: z.array(point).length(4),
})
const scores = z.object({
  purpose: z.literal('check'),
  spec_sha256: digest,
  space_sha256: digest,
  task: z.string(),
  auto: z.unknown(),
  policies: z.array(policy).length(2),
  comparisons: z
    .array(z.object({ before: z.unknown(), after: z.unknown(), modelSeed: z.literal(71) }))
    .length(1),
})
function expect(ok: unknown, message: string): asserts ok {
  if (!ok) throw Error(message)
}
function sourceGames(src: Source, name: string, count: number) {
  const games: Game[] = []
  src.lines(name, ({ value, line }) => {
    const r = game.safeParse(value).data
    expect(r && r.log.turns.length === 4 && r.seed === r.log.seed, '잘못된 경기 · ' + line)
    games.push(r)
  })
  expect(games.length === count, '경기 수 ' + games.length + ' / ' + count)
  return games
}
function prefix(row: Game, turn: number) {
  return resume({ ...row.log, turns: row.log.turns.slice(0, turn) })
}
function total(values: number[]) {
  return values.reduce((sum, n) => sum + Math.round(n * 10), 0) / 10
}
function rewards(row: Game) {
  return [...row.log.turns.slice(1), row.verdict].map((turn, i) => reward(i + 2, turn.outcome))
}
function explain(current: ReturnType<typeof resume>, menu: ReturnType<typeof draft>, n: number) {
  const pick = select(menu, n).picks[0]
  const label = cards.get(pick.card)!.title
  return pick.target === undefined ? label : label + ' · ' + current.party.dawn.units[pick.target].name
}
async function loadBundle(
  src: Source,
  stage: Stage,
  meta: Meta,
  training: Model,
  inputs: z.infer<typeof probeSet>,
) {
  const dir = 'run/' + stage + '/'
  const identity = src.text(dir + 'bundle.id')?.trim()
  expect(
    identity === training[stage] && identity === (await src.hash(dir + 'hashes.json')),
    stage + ' 묶음 지문 불일치',
  )
  const hashes = z.record(z.string(), digest).safeParse(src.json(dir + 'hashes.json')).data
  expect(
    hashes && equal(Object.keys(hashes).sort(), [...bundled].sort()),
    stage + ' 정책 파일 목록 불일치',
  )
  const model = src.files.has(dir + 'model.zip')
  for (const name of bundled) {
    if (name === 'model.zip' && !model) continue
    expect(hashes[name] === (await src.hash(dir + name)), stage + '/' + name + ' 지문 불일치')
  }
  expect(
    hashes['space.json'] === meta.space_sha256 && hashes['spec.json'] === meta.spec_sha256,
    stage + ' 정책 명세 불일치',
  )
  const stats = normalization.safeParse(src.json(dir + 'normalization.json')).data
  const setup = config.safeParse(src.json(dir + 'training.json')).data
  expect(
    stats && setup && setup.stage === stage && equal(setup.schedule, training.schedule),
    stage + ' 정규화 또는 훈련 설정 불일치',
  )
  const saved = answerSet.safeParse(src.json(dir + 'probes.json')).data
  expect(saved && equal(saved.inputs, inputs), stage + ' 원시 관측 또는 마스크 불일치')
  if (!model) src.problem(dir + 'model.zip', '저장된 답 · 모델 재검증 불가')
  return { actions: saved.actions, model }
}
function verifyFight(row: Game, i: number, current: ReturnType<typeof resume>) {
  const fight = simulate(current)
  const { outcome, frame, damage } = row.log.turns[i] ?? row.verdict
  expect(equal(verdict(fight), { outcome, frame, damage }), row.seed + ' · 전투 재생 불일치 ' + (i + 1))
  return fight
}
async function probes(src: Source, report: Report, meta: Meta, training: Model, replay: boolean) {
  const inputs = probeSet.safeParse(src.json('probes.json')).data
  expect(inputs, '고정 입력 형식이 다릅니다.')
  const [a, b] = await Promise.all(stages.map((stage) => loadBundle(src, stage, meta, training, inputs)))
  const games = sourceGames(src, 'probes.json.ndjson', 16)
  const pairs: Report['comparison']['probes'] = []
  for (const [n, row] of games.entries()) {
    expect(row.seed === 110000 + n && !row.controller, '고정 입력 시드 불일치')
    for (let i = 0; i < 4; i++) {
      const index = 4 * n + i
      const current = prefix(row, i),
        menu = draft(current)
      expect(
        equal(inputs[index].mask, menu.mask) &&
          row.actions[i] === menu.auto &&
          equal(select(menu, menu.auto), row.log.turns[i].choice),
        '고정 입력 손패 불일치 · ' + index,
      )
      if (replay)
        expect(
          equal(observe(current, verifyFight(row, i, current), menu), inputs[index].observation),
          '고정 관측 재생 불일치 · ' + index,
        )
      const before = a.actions[index],
        after = b.actions[index]
      expect(menu.mask[before] && menu.mask[after], '금지된 답 · ' + index)
      pairs.push({
        index,
        matchingKeys: report.rows
          .filter(
            ({ before }) =>
              before &&
              before.seed === row.seed &&
              before.round === current.round &&
              equal(before.log, current.log) &&
              equal(before.party, current.party) &&
              equal(before.point.observation, inputs[index].observation) &&
              equal(before.point.mask, inputs[index].mask),
          )
          .map((r) => r.key),
        seed: row.seed,
        round: i + 1,
        before,
        after,
        beforeLabel: explain(current, menu, before),
        afterLabel: explain(current, menu, after),
      })
    }
    const final = prefix(row, 4)
    expect(equal(final.party, row.party), '마지막 무리 불일치')
    if (replay) verifyFight(row, 4, final)
  }
  report.comparison.probes = pairs
  report.comparison.changed = pairs.filter((p) => p.before !== p.after).length
  report.comparison.modelVerified = a.model && b.model
}
function fork(src: Source, meta: Meta, replay: boolean) {
  const pair = sourceGames(src, 'pair.ndjson', 2)
  return pair.map((row, n) => {
    expect(
      row.seed === 47341 &&
        row.controller === (n === 0 ? 'auto' : 'manual') &&
        row.spec_sha256 === meta.spec_sha256 &&
        row.space_sha256 === meta.space_sha256,
      '분기 원본 불일치',
    )
    for (let i = 0; i < 4; i++) {
      const game = prefix(row, i),
        menu = draft(game)
      const choice = i === 0 && n === 1 ? 0 : menu.auto
      expect(
        row.actions[i] === choice && equal(select(menu, choice), row.log.turns[i].choice),
        '독립 자동 선택 불일치',
      )
      if (replay) verifyFight(row, i, game)
    }
    const final = prefix(row, 4)
    expect(equal(row.party, final.party), '분기 최종 무리 불일치')
    if (replay) verifyFight(row, 4, final)
    return { actions: row.actions, reward: total(rewards(row)) }
  })
}
function score(label: string, rows: { reward: number[]; outcome: string }[], expected: unknown) {
  const wins = rows.filter((r) => r.outcome === 'dawn').length
  const draws = rows.filter((r) => r.outcome === 'draw').length
  const sum = total(rows.flatMap((r) => r.reward))
  const played = rows.length
  expect(
    equal({ wins, draws, played, rate: wins / played, meanReward: sum / played }, expected),
    label + ' 점수표 불일치',
  )
  return { label, wins, draws, losses: played - wins - draws, reward: sum, total: played }
}
function evaluations(src: Source, scope: Scope, meta: Meta, training: Model, replay: boolean) {
  const summary = scores.safeParse(src.json('comparison/scores.json')).data
  expect(
    summary &&
      summary.spec_sha256 === meta.spec_sha256 &&
      summary.space_sha256 === meta.space_sha256 &&
      summary.task === meta.task,
    '평가 명세 불일치',
  )
  const auto = sourceGames(src, 'comparison/auto.ndjson', 4)
  for (const [i, row] of auto.entries()) {
    expect(row.seed === 110000 + i && !row.controller && !row.manual, '자동 경기 누락·중복 또는 수정')
    for (let j = 0; j < 4; j++) {
      const state = prefix(row, j),
        menu = draft(state)
      expect(
        row.actions[j] === menu.auto && equal(select(menu, menu.auto), row.log.turns[j].choice),
        '자동 경기 선택 불일치',
      )
      if (replay) verifyFight(row, j, state)
    }
    const final = prefix(row, 4)
    expect(equal(final.party, row.party), '자동 경기 무리 불일치')
    if (replay) verifyFight(row, 4, final)
  }
  const out = [
    score(
      '자동',
      auto.map((r) => ({ reward: rewards(r), outcome: r.verdict.outcome })),
      summary.auto,
    ),
  ]
  for (const [i, stage] of stages.entries()) {
    const role = 'check-' + stage
    const evaluation = policy.safeParse(src.json(role + '/evaluation.json')).data
    expect(
      evaluation &&
        evaluation.stage === stage &&
        evaluation.task === meta.task &&
        evaluation.specSha256 === meta.spec_sha256 &&
        evaluation.bundleId === training[stage] &&
        equal(evaluation, summary.policies[i]),
      stage + ' 정책·점검 경기 불일치',
    )
    const result = decisions(
      src,
      role + '/records.ndjson',
      { ...scope, role, session: undefined },
      1694,
      42,
      replay,
    )
    expect(result.rows.length === 20 && !result.recoveries, stage + ' 점검 원본 누락')
    for (const [s, game] of evaluation.journeys.entries()) {
      const steps = result.rows.filter((r) => r.slot === game.slot && r.decision > 0)
      expect(
        game.slot === slots[s] &&
          game.seed === 110000 + s &&
          steps.length === 4 &&
          steps.every((r) => r.event.seed === game.seed) &&
          equal(
            steps.map((r) => r.event.action),
            game.actions,
          ) &&
          equal(
            steps.map((r) => r.event.point.reward),
            game.reward,
          ) &&
          steps[3].event.verdict.outcome === game.outcome,
        stage + ' 점검 시드·결과 불일치',
      )
    }
    out.push(score(i ? '갱신 후' : '갱신 전', evaluation.journeys, summary.comparisons[0][stage]))
  }
  return out
}
export async function compare(
  src: Source,
  report: Report,
  scope: Scope,
  meta: Meta,
  training: Model,
  replay: boolean,
) {
  const corrupted = new Set(src.issues.map((x) => x.file))
  async function inspect(file: string, sources: string[], work: () => void | Promise<void>) {
    try {
      expect(!sources.some((s) => corrupted.has(s)), '관련 파일 무결성 불일치')
      await work()
    } catch (e) {
      src.problem(file, e instanceof Error ? e.message : '비교 불가')
    }
  }
  await inspect('probes.json', ['probes.json', 'probes.json.ndjson', 'run/train.json'], () =>
    probes(src, report, meta, training, replay),
  )
  await inspect('pair.ndjson', ['pair.ndjson'], () => {
    report.comparison.fork = fork(src, meta, replay)
  })
  await inspect(
    'comparison/scores.json',
    [
      'comparison/auto.ndjson',
      'comparison/scores.json',
      ...stages.map((s) => 'check-' + s + '/evaluation.json'),
    ],
    () => {
      report.comparison.scores = evaluations(src, scope, meta, training, replay)
    },
  )
  report.checks.push({
    label: '정책 묶음',
    status: report.comparison.modelVerified
      ? '지문 일치'
      : report.comparison.probes.length
        ? '모델 재검증 불가'
        : '비교 불가',
  })
}
