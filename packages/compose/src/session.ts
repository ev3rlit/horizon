import {
  compileGame,
  game,
  records,
  rows,
  type GamePlan,
  type Processor,
} from 'everlight-engine/composition'
import { AbilityRuntime, gameplay, gameplayPorts, type GameplayContent } from 'everlight-engine/gameplay'
import { lower, speculate, type Module } from './module.js'

/** Compile once through the public linker. The host supplies schemas, ports,
 * content and clock. Derivatives share registrations, never mutable state. */
export function scenario<T extends object>(spec: {
  id: string
  version: number
  schema: { parse(input: unknown): T }
  initial: NoInfer<T>
  content: GameplayContent
  module: Module
  clock?: Parameters<typeof lower>[1]
  ports?: rows.Ports
}) {
  const abilities: Processor<AbilityRuntime> = AbilityRuntime.processor()
  const ports = gameplayPorts(abilities)
  for (const key of Object.keys(spec.ports ?? {}))
    if (Object.hasOwn(ports, key)) throw Error('Duplicate port ' + key)
  const book = rows.rules(records(spec.id, spec.version, spec.schema), { ...ports, ...spec.ports })
  const options = { processors: [abilities, book] }
  const program = lower(spec.module, spec.clock)
  function compile(content: GameplayContent = spec.content, world = program): GamePlan {
    return compileGame(game(gameplay(content), book.declare(spec.initial, world)), options)
  }
  const plan = compile()
  const derive = (source: Module) => compile(spec.content, lower(source, spec.clock))
  function open(snapshot: unknown, seed: number, compiled = plan) {
    const run = snapshot === undefined ? compiled.create({ seed }) : compiled.restore(snapshot)
    const api = run.processor(abilities),
      session = run.processor(book)
    const actor = (id: number) => {
      const current = api.resolveSystem(id)
      if (!current) throw Error('Unregistered actor ' + id)
      return current
    }
    return { compiled, run, api, actor, state: session.state, session, tick: () => session.step() }
  }
  return { abilities, book, options, program, compile, plan, derive, open }
}

type Binding<I, O> = (session: rows.RuleSession<unknown>) => (input: I) => O
export const reader =
  <O, I = void>(name: string): Binding<I, O> =>
  (session) =>
  (input) =>
    session.read(name, input) as O
export const sender =
  <I = void>(name: string): Binding<NoInfer<I>, boolean> =>
  (session) =>
  (input) =>
    session.command(name, input)
export function bindings<T extends Record<string, Binding<never, unknown>>>(
  session: rows.RuleSession<unknown>,
  methods: T,
) {
  return Object.fromEntries(Object.entries(methods).map(([k, bind]) => [k, bind(session)])) as {
    [K in keyof T]: ReturnType<T[K]>
  }
}

type Branch = { run: { dispose(): void }; tick(): void }
/** All comparisons start at the same saved instant. Only the branches advance. */
export function forecast<T extends Branch, R>(
  open: () => T,
  steps: number,
  prepare: (fork: T) => void,
  inspect: (trial: T, compare: () => T) => R,
) {
  if (!Number.isSafeInteger(steps) || steps < 0) throw Error('Invalid forecast horizon')
  return speculate(open, (fork) => {
    const trial = fork()
    let compared = false
    return inspect(trial, () => {
      if (compared) throw Error('Already compared')
      compared = true
      const baseline = fork()
      for (const branch of [trial, baseline]) {
        prepare(branch)
        for (let i = 0; i < steps; i++) branch.tick()
      }
      return baseline
    })
  })
}

export function paired<T extends { id: number }, R>(before: T[], after: T[], map: (a: T, b: T) => R) {
  const ends = new Map(after.map((row) => [row.id, row]))
  return before.flatMap((row) => {
    const end = ends.get(row.id)
    return end ? [map(row, end)] : []
  })
}

// A release discriminator, not an integrity check. Full validation of the
// resulting save still belongs to GamePlan.restore.
type Release = [length: number, polynomial31: number, polynomial131: number]
function recognized(value: unknown, versions: Release[]) {
  const text = JSON.stringify(value)
  if (!text || !versions.some(([size]) => size === text.length)) return false
  let a = 0,
    b = 0
  for (let i = 0; i < text.length; i++) {
    a = (Math.imul(31, a) + text.charCodeAt(i)) >>> 0
    b = (Math.imul(131, b) + text.charCodeAt(i)) >>> 0
  }
  return versions.some(([size, x, y]) => size === text.length && x === a && y === b)
}
export function upgradeProgram(
  id: string,
  program: rows.Program,
  versions: Release[],
  legacyField?: string,
) {
  return (snapshot: unknown): unknown => {
    if (!snapshot || typeof snapshot !== 'object' || !('game' in snapshot)) return snapshot
    const game = snapshot.game
    if (!game || typeof game !== 'object' || !('processors' in game) || !Array.isArray(game.processors))
      return snapshot
    const saved = game.processors.find((p) => p?.id === id)
    const params = saved?.parameters
    if (!params || typeof params !== 'object') return snapshot
    const legacy =
      legacyField !== undefined &&
      Object.hasOwn(params, legacyField) &&
      !Object.hasOwn(params, 'program')
    if (!legacy && !recognized(params.program, versions)) return snapshot
    const processors = game.processors.map((p) =>
      p === saved
        ? { ...p, parameters: legacy ? { initial: params, program } : { ...params, program } }
        : p,
    )
    return { ...snapshot, game: { ...game, processors } }
  }
}
