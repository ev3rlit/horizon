import {
  component,
  compileGame,
  entity,
  event,
  game,
  increment,
  ref,
  when,
} from 'everlight-engine/composition'
import {
  bindAuthoringBranch,
  openSession,
  openAuthoring,
  resolveBindings,
  type AuthoringBranch,
  type Review,
  type Values,
  type Version,
} from 'everlight-engine/live'
import { z } from 'zod'
import { createPassage, fitsPassage, passageCheck, type Passage } from './physics'
import type { Wing } from './geometry'

export const initial = {
  common: 2400,
  east: 2400,
  west: 2400,
  tree: 3,
  material: 'v1',
  light: 550,
} as const
const fields = Object.keys(initial)
const wings = ['east', 'west'] as const
const width = z.int().min(1, { abort: true }).max(7999, { abort: true })
const roomSchema = z.strictObject({
  common: width,
  east: width,
  west: width,
  tree: z.number().min(0).max(8),
  material: z.enum(['v1', 'v2']),
  light: z.number().min(0).max(1000),
})
export const projectWorldSchema = z
  .strictObject({
    main: z.strictObject({
      revision: z.int().nonnegative().lt(Number.MAX_SAFE_INTEGER),
      values: roomSchema,
    }),
    draft: roomSchema,
    cart: z.strictObject({ wing: z.enum(wings), x: z.number(), y: z.number(), z: z.number() }),
  })
  .refine(({ main, cart }) => fitsPassage(main.values, cart), { path: ['cart'] })
export type ProjectWorld = z.infer<typeof projectWorldSchema>

/** A narrower edit materializes one exception. Matching the definition restores inheritance. */
export function inheriting(v: Values) {
  return wings.filter((key) => v[key] === v.common)
}
export function changeDefinition(v: Values, common: number) {
  return resolveBindings({ common }, Object.fromEntries(inheriting(v).map((key) => [key, 'common'])))
}
export function room(v: Values) {
  return {
    common: Number(v.common),
    east: Number(v.east),
    west: Number(v.west),
    tree: Number(v.tree),
    light: Number(v.light),
    material: String(v.material),
  }
}
function invalid(v: Values, previous: Values, mode: 'edit' | 'undo' | 'redo') {
  const result = roomSchema.safeParse(v)
  if (!result.success)
    return result.error.issues.some(({ path }) => ['common', 'east', 'west'].includes(String(path[0])))
      ? '입구 폭은 1~7999 mm 범위입니다.'
      : '잘못된 환경 값입니다.'
  if (
    mode === 'edit' &&
    v.common !== previous.common &&
    inheriting(previous).some((key) => v[key] !== v.common)
  )
    return '공통 정의의 변경에는 상속 중인 모든 입구가 필요합니다.'
}
const gamePlan = compileGame(
  game(
    entity(
      'player',
      component('hp', 100),
      component('key', 0),
      when(event('damage'), increment('hp', -10)),
      when(event('key'), increment('key', 1)),
    ),
  ),
)

/** Both a local panel and an external contributor use the same Live owner and revision checks. */
export function contributor(b: AuthoringBranch, writer: string) {
  const live = openSession({ session: 'facility' })
  const target = live.register(bindAuthoringBranch(b))
  const grant = crypto.randomUUID()
  live.grant(grant, { writer, permissions: ['read', 'edit'], targets: [target] })
  let sequence = 0
  async function write(request: { values: Values } | { history: 'undo' | 'redo' }, id = target.id) {
    const params = {
      ...request,
      target: { ...target, id },
      baseRevision: b.read().revision,
      changeId: { writer, sequence: id === target.id ? ++sequence : 1 },
    }
    const response = (await live.dispatch(
      JSON.stringify({ jsonrpc: '2.0', id: sequence, method: 'live.apply', params }),
      grant,
    )) as {
      result?: { status: string; error?: { code: string } }
      error?: { data: { code: string } }
    }
    if (response?.result?.status !== 'applied')
      throw Error(response?.error?.data.code ?? response?.result?.error?.code ?? '편집이 거절됐습니다.')
  }
  return {
    write,
    close() {
      live.revoke(grant)
      live.close()
    },
  }
}

export async function startWorkspace(snapshot?: ProjectWorld) {
  const saved = snapshot === undefined ? undefined : projectWorldSchema.parse(snapshot)
  const passage = await createPassage(saved?.main.values ?? initial, saved?.cart)
  const disposals = [passage.close]
  try {
    return bindWorkspace(passage, saved, disposals)
  } catch (error) {
    for (const dispose of disposals.reverse()) dispose()
    throw error
  }
}

function bindWorkspace(passage: Passage, saved: ProjectWorld | undefined, disposals: (() => void)[]) {
  let pair: { review: Review; target: Version; t: Passage; k: Passage } | undefined
  const doc = openAuthoring({
    values: saved?.main.values ?? initial,
    revision: saved?.main.revision ?? 100,
    participants: [passage],
    validate: invalid,
    writable: (k) => fields.includes(k),
    checks: {
      passage: (...args) =>
        pair ? passageCheck(pair.review, pair.target, pair.t.read(), pair.k.read())(...args) : undefined,
    },
    derived: { east: ['east-contact'], west: ['west-contact'] },
  })
  disposals.push(doc.close)
  const b = doc.branch('B')
  // Rebase B on the restored A. Resolve inherited openings before applying
  // independent overrides, even if both were edited before export.
  if (saved)
    b.batch([{ set: changeDefinition(saved.main.values, saved.draft.common) }, { set: saved.draft }])
  const worker = contributor(b, 'editor')
  disposals.push(worker.close)
  const player = gamePlan.create({ seed: 7 })
  disposals.push(() => player.dispose())
  const hp = ref('player', 'hp'),
    key = ref('player', 'key')
  const running = new Set<Passage>()
  let step = 0,
    closed = false,
    request = 0
  function clear() {
    request++
    if (pair)
      for (const port of [pair.t, pair.k]) {
        running.delete(port)
        port.close()
      }
    pair = undefined
  }
  async function edit(patch: Values) {
    const before = b.read()
    await worker.write({ values: patch })
    if (before !== b.read()) clear()
  }
  async function compare(selection: readonly string[]) {
    clear()
    const job = request
    const r = doc.review(b, selection)
    if (r.conflicts.length || !r.writes.length) throw Error('변경을 선택하고 충돌을 해결하세요.')
    const target = doc.read()
    const t = await createPassage(target.values)
    try {
      const k = await createPassage(r.values)
      if (
        closed ||
        job !== request ||
        r.targetRevision !== doc.read().revision ||
        r.sourceRevision !== b.read().revision
      ) {
        t.close()
        k.close()
        return
      }
      pair = { review: r, target, t, k }
    } catch (e) {
      t.close()
      throw e
    }
  }
  function push(where: Wing, review = false) {
    const targets = review ? (pair ? [pair.t, pair.k] : []) : [passage]
    for (const p of targets) {
      p.push(where)
      running.add(p)
    }
  }
  function advance() {
    player.advanceToTick(Math.round((++step * 1e6) / 60))
    for (const p of running) if (p.step().step >= 120) running.delete(p)
  }
  return {
    doc,
    b,
    passage,
    clear,
    compare,
    edit,
    push,
    advance,
    history: (history: 'undo' | 'redo') => worker.write({ history }),
    get tick() {
      return step
    },
    get pair() {
      return pair
    },
    get moving() {
      return running.size > 0
    },
    park(z: number, wing: Wing) {
      if (passage.park(z, wing)) {
        running.delete(passage)
        return true
      }
      return false
    },
    get hp() {
      return player.read(hp)
    },
    get key() {
      return player.read(key)
    },
    event: (id: 'key' | 'damage') => player.send(id),
    close() {
      if (!closed) {
        closed = true
        clear()
        running.clear()
        for (const dispose of disposals.reverse()) dispose()
      }
    },
  }
}
export type Workspace = Awaited<ReturnType<typeof startWorkspace>>
