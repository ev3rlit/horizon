import { ref, type Output } from '../../packages/engine/src/composition/index.js'
import { compileRecovery, hp, methods, type Method } from './scout-domain.js'
import {
  compileInterface,
  createApprovalHost,
  judgeGoal,
  type PlanBinding,
} from 'everlight-engine/interface'
import * as ui from '../../packages/engine/src/ui/index.js'

const action = (method: Method) => ({
  min: 1,
  max: 1,
  effects: [methods[method].resource + '.consume', 'hp.add', 'consumed.emit', 'healed.emit'],
})
export const scoutSpec = {
  target: 'Scout',
  clock: 'battle',
  fields: {
    hp: { meaning: 'health', unit: 'point' },
    maxHp: { meaning: 'health', unit: 'point' },
    mana: { meaning: 'mana', unit: 'point' },
    potions: { meaning: 'potion', unit: 'bottle' },
  },
  actions: { potion: action('potion'), spell: action('spell') },
  goal: { id: 'recover', fields: ['hp', 'maxHp'], ratio: ['hp', 'maxHp'] },
} as const
const ports = compileInterface(scoutSpec)
const controls = ui.flow(
  ui.layer('main', { order: 0 }),
  ui.screen('HUD', { layer: 'main' }),
  ui.start('HUD'),
  ui.input('Drink'),
  ui.command('potion'),
  ui.on('UsePotion', 'Drink', ui.submit('potion')),
)

/** Compile both ways to recover once, then open independent executions of the same battle. */
export function compileScout(options: Parameters<typeof compileRecovery>[0] = {}) {
  const { world, predicate, satisfied } = compileRecovery(options)
  function open(
    id: string,
    {
      publish,
      isolated = true,
    }: {
      publish?: (name: string) => void
      isolated?: boolean
    } = {},
  ) {
    const { run, act } = world.create({ onEmit: ({ name }) => publish?.(name) })
    let commit = 0
    const receipts: ReturnType<typeof act>[] = []
    const port = ports.open({
      run: id,
      generation: run.generation,
      reads: predicate.reads,
      stamp: () => ({ commit, timeUs: run.tick }),
      read: (name) => run.read(ref('Scout', name)),
      condition: () => satisfied(run),
      access: () => ({
        subject: 'Ada',
        revision: 1,
        fields: Object.keys(scoutSpec.fields),
        actions: Object.keys(scoutSpec.actions),
      }),
      act: (name) => execute(name).ok,
    })
    function execute(name: string) {
      const result = act(name)
      receipts.push(result)
      if (result.ok || result.error.context.committed === true) changed()
      return result
    }
    function changed() {
      commit++
      port.refresh()
    }
    const history: ReturnType<typeof port.observe>[] = []
    const stop = port.subscribe((sample) => {
      if (history.at(-1)?.commit !== sample.commit) history.push(sample)
    })
    let pending: number[] = []
    function change(amount: number, time = run.time) {
      run.advanceTo(time)
      run.send('change', amount)
      changed()
    }
    function preview(method: Method) {
      if (!isolated) throw new Error('preview.unsupported')
      // Restore only the game. Never pass the live publishers into the preview.
      const copy = world.game.restore(run.snapshot())
      try {
        for (const amount of pending) copy.send('change', amount)
        const result = world.connect(copy).act(method)
        return {
          method,
          commit,
          pending: [...pending],
          applied: result.ok,
          hp: copy.read(hp),
          satisfied: satisfied(copy),
          required: { [methods[method].resource]: 1 },
        }
      } finally {
        copy.dispose()
      }
    }

    function propose(method: Method) {
      const forecast = preview(method)
      const binding: PlanBinding = {
        scope: id,
        clock: 'battle',
        intent: 'recover',
        actor: 'Scout',
        step: 'heal',
        version: 1,
        revision: 1,
        plan: method,
        planRevision: 1,
        generation: run.generation,
        delegate: 'Helper',
        target: 'Scout',
        action: method,
        value: 1,
        effects: scoutSpec.actions[method].effects,
      }
      const host = createApprovalHost({
        owner: 'Ada',
        binding,
        limits: { potions: 1, mana: 0 },
        expiresUs: 1_000_000,
        inspect: () => ({
          binding,
          timeUs: run.tick,
          cost: forecast.required,
          satisfied: satisfied(run),
          allowed:
            forecast.applied &&
            forecast.satisfied &&
            forecast.commit === commit &&
            forecast.pending.length === pending.length &&
            pending.every((n, i) => n === forecast.pending[i]),
        }),
      })
      return {
        forecast: structuredClone(forecast),
        approve: host.approve,
        read: host.read,
        submit: (delegate: string, request: string) => host.submit(delegate, request, binding),
        commit: (request: string) =>
          host.commit(request, () => {
            for (const amount of pending.splice(0)) change(amount)
            // A subscriber to a queued change may have committed or queued another input.
            // Only the reviewed sequence may precede the delegated action.
            if (commit !== forecast.commit + forecast.pending.length || pending.length)
              return { status: 'rejected' }
            const result = execute(method)
            if (result.ok || result.error.context.committed === true) return { status: 'applied' }
            return { status: result.error.context.committed === false ? 'rejected' : 'unknown' }
          }),
      }
    }
    return {
      port,
      history,
      receipts,
      change,
      propose,
      preview,
      queueDamage(...amounts: number[]) {
        if (amounts.some((n) => !Number.isFinite(n) || n < 0)) throw new RangeError('damage')
        pending = amounts.map((n) => -n)
      },
      close() {
        stop()
        port.close()
        run.dispose()
      },
    }
  }
  // A trusted owner persists a correlation record alongside the actual suspended rule.
  function defer(scope: string, request: number) {
    const run = world.game.create()
    try {
      run.send('delayed', request)
      return {
        // Request numbers and generations can coincide across independent battles.
        snapshot: { scope, game: run.snapshot() },
        link: { scope, request, target: 'Scout', generation: run.generation },
      }
    } finally {
      run.dispose()
    }
  }
  function resume(
    saved: { snapshot: { scope: string; game: unknown }; link?: ReturnType<typeof defer>['link'] },
    scope: string,
    request: number,
  ) {
    const events: Output[] = []
    const run = world.game.restore(saved.snapshot.game, { onEmit: (event) => events.push(event) })
    try {
      run.advanceTo(1)
      const { link } = saved
      const effect =
        saved.snapshot.scope === scope &&
        link?.scope === scope &&
        link.request === request &&
        link.generation === run.generation
          ? events.find((e) => e.name === 'resolved' && e.entity === link.target && e.value === request)
          : undefined
      return {
        hp: run.read(hp),
        recovered: satisfied(run),
        completion: effect ? 'met' : 'unknown',
        effect,
      }
    } finally {
      run.dispose()
    }
  }
  return { world, predicate, open, defer, resume }
}

type Scout = ReturnType<ReturnType<typeof compileScout>['open']>

let scoutInput = 0

/** Connect key, button and gamepad activations to a single owner command. */
export function mountScoutHud({ port }: Scout) {
  let input: string | undefined
  let accepted = false
  const flow = ui.linkFlow(controls, {
    commands: {
      potion: () => {
        const id = input ?? 'in-scout' + ++scoutInput
        input = undefined
        return port.invoke(id, 'potion', 1)
      },
    },
  })
  const screen = new ui.Screen({
    command(name) {
      const result = flow.send(name)
      accepted = result.ok && result.value.commands[0].accepted
    },
  })
  const stop = port.subscribe(({ values, condition }) => {
    const ratio = values.hp / values.maxHp
    if (!Number.isFinite(ratio)) return screen.clear()
    screen.commit([
      {
        kind: 'panel',
        id: 'scout',
        children: [
          { kind: 'text', id: 'percent', value: Math.round(100 * ratio) + '%' },
          { kind: 'progress', id: 'health', label: '체력', value: ratio },
          {
            kind: 'text',
            id: 'status',
            value: condition === null ? '미확인' : condition ? '달성' : '미달',
          },
          { kind: 'button', id: 'potion', label: '물약', command: 'Drink', children: [] },
        ],
      },
    ])
  })
  function drink(id: string, via: 'button' | 'pad') {
    input = id
    accepted = false
    if (via === 'button') screen.press('potion')
    else {
      screen.focus('potion')
      screen.pad({ accept: true })
      screen.pad({})
    }
    input = undefined
    return accepted
  }
  function close() {
    stop()
    screen.clear()
  }
  return { screen, drink, close }
}

const scenario = compileScout()

function delegate(scout: Scout) {
  const plan = scout.propose('potion')
  plan.approve('Ada')
  const request = 'heal-1'
  plan.submit('Helper', request)
  const result = plan.commit(request)
  if (result.status !== 'applied') throw new Error('Unexpected healing result: ' + result.status)
  return result
}

/** Hold an approved, committed recovery still while the caller repeats its reads. */
export function probeScout() {
  const scout = scenario.open('probe')
  try {
    delegate(scout)
    return {
      read: scout.port.observe,
      stats: () => ({ ...scout.port.stats(), records: scout.history.length }),
      close: scout.close,
    }
  } catch (error) {
    scout.close()
    throw error
  }
}

/** Replay one battle without a renderer and show the difference between reaching 80% and finishing there. */
export function demoScout() {
  const scout = scenario.open('demo')
  try {
    const plan = delegate(scout)
    const immediate = scout.port.observe()
    scout.change(-10, 1)
    return {
      plan,
      command: scout.receipts[0],
      delivery: scout.receipts[0].ok ? 'delivered' : 'failed',
      evidence: scout.history.map(({ commit, timeUs, condition }) => ({ commit, timeUs, condition })),
      immediate,
      final: scout.port.observe(),
      reach: judgeGoal('reach', scout.history, 1_000_000, true),
      at: judgeGoal('at', scout.history, 1_000_000, true),
    }
  } finally {
    scout.close()
  }
}
