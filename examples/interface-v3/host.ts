import {
  ui,
  type Part,
  type Definition,
  type UISession,
  type Ports,
  type Fields,
  type Ref,
  type observeInterface,
} from 'everlight-engine/ui'
import type {
  PublicTarget,
  InterfaceCall,
  PublicReceipt,
  InterfaceMarker,
} from 'everlight-engine/interface'
import type { Result } from 'everlight-engine/result'

type Store = ReturnType<typeof observeInterface>
type Activation = { command: Extract<InterfaceCall, { op: 'run' }>; receipt: PublicReceipt }
export type Panel = (key: string, children: Part[]) => Part
function get<T>(result: Result<T>) {
  if (!result.ok) throw Error(result.error.code)
  return result.value
}

/** Only the authorized field and action names become public ports. No owner, receipt or
 * capability is embedded in the definition. The same declaration also runs without a renderer. */
export function publicPanel(target: PublicTarget, group: Panel = ui.group): Definition {
  const { view } = target
  const effects: Record<string, Ref> = {}
  const inputs: Ports = {
    fields: { type: 'record' },
    condition: { type: 'string' },
    readOnly: { type: 'boolean' },
    basis: { type: 'string' },
    order: { type: 'string' },
    status: { type: 'string' },
    delivery: { type: 'string' },
  }
  const children = Object.keys(view.fields).map((name) =>
    ui.text(name, ui.input('fields', name, 'value'), { name }),
  )
  if (view.goal) {
    children.push(ui.text('condition', ui.input('condition')))
    if ('ratio' in view.goal.test) {
      inputs.ratio = { type: 'ratio' }
      inputs.percentage = { type: 'string' }
      children.push(
        ui.text('percent', ui.input('percentage')),
        ui.control('health', { role: 'meter', name: '체력', value: ui.input('ratio'), min: 0, max: 1 }),
      )
    }
  }
  if (target.canSubmit)
    for (const [name, action] of Object.entries(view.actions)) {
      effects[name] = ui.ref(view.id, name, 1)
      const { min, max } = action.value
      if (max - min > 16) throw Error('ui.range')
      for (let quantity = min; quantity <= max; quantity++) {
        children.push(
          ui.control(name + quantity, {
            role: 'button',
            name: name + ' ' + quantity,
            disabled: ui.input('readOnly'),
            outputs: {
              activate: ui.request(name, { quantity: ui.constant(quantity), basis: ui.input('basis') }),
            },
          }),
        )
      }
    }
  children.push(
    ui.text('receipt', ui.input('order')),
    ui.text('status', ui.input('status')),
    ui.text('delivery', ui.input('delivery')),
  )
  return ui.define({
    kind: 'widget',
    id: view.id,
    version: 1,
    inputs,
    effects,
    body: group('body', children),
  })
}
function values(
  { target, stale, receipt }: NonNullable<ReturnType<Store['getSnapshot']>>,
  language = 'ko',
): Fields {
  const { fields, condition, goal } = target.view
  const data: Fields = {
    fields,
    readOnly: stale || !target.canSubmit,
    basis: target.basis ?? '',
    condition:
      language === 'en'
        ? condition === null
          ? 'unknown'
          : condition
            ? 'met'
            : 'missed'
        : condition === null
          ? '확인 불가'
          : condition
            ? '달성'
            : '미달',
    order: receipt?.ref ?? '',
    status: receipt?.status ?? '',
    delivery: receipt?.delivery ?? '',
  }
  if (goal && 'ratio' in goal.test) {
    const [a, b] = goal.test.ratio
    data.ratio = fields[a].value / fields[b].value
    data.percentage = Math.round(Number(data.ratio) * 100) + '%'
  }
  return data
}

/** Mount one independently focusable view of a shared connection. A bridge is permanently
 * revoked when the connection changes identity, even if the next identity has the same name. */
export function mountPublicPanel(owner: Store, group: Panel = ui.group) {
  const first = owner.getSnapshot()
  if (!first) throw Error('interface.unavailable')
  const source = publicPanel(first.target, group)
  let language = 'ko'
  let current: PublicTarget | undefined = first.target
  let result: Activation | undefined
  const plan = get(ui.compile(source))
  const session: UISession = get(
    get(
      plan.prepare(
        {
          id: crypto.randomUUID(),
          inputs: values(first),
          allowed: (ref, args) =>
            !!current &&
            current === owner.getSnapshot()?.target &&
            !owner.getSnapshot()?.stale &&
            ref.pkg === owner.id &&
            ref.version === 1 &&
            current.basis === args.basis &&
            Object.hasOwn(current.view.actions, ref.id),
          request: ({ ref, args }) => {
            if (!current) throw Error('ui.stale')
            const answer = get(owner.submit(current, ref.id, Number(args.quantity)))
            result = answer
            return answer.receipt
          },
        },
        { mode: 'live' },
      ),
    ).commit(),
  )
  function invalidate() {
    unsubscribe()
    current = undefined
    result = undefined
    session.revoke()
  }
  const unsubscribe = owner.subscribe(() => {
    const next = owner.getSnapshot()
    if (!next || !current) {
      invalidate()
      return
    }
    const before = current.view.source,
      after = next.target.view.source
    if (
      before.subject !== after.subject ||
      before.revision !== after.revision ||
      before.generation !== after.generation ||
      before.run !== after.run ||
      current.canSubmit !== next.target.canSubmit
    ) {
      invalidate()
      return
    }
    current = next.target
    if (!session.update(values(next, language)).ok) invalidate()
  })
  return {
    session,
    activate(action: string, value: number) {
      if (!current || !Object.hasOwn(current.view.actions, action)) throw Error('ui.stale')
      const range = current.view.actions[action].value
      if (!Number.isSafeInteger(value) || value < range.min || value > range.max) throw Error('ui.range')
      return activateKey([source.id, 'body', action + value].join('/'))
    },
    activateKey,
    language(lang: 'ko' | 'en') {
      const now = owner.getSnapshot()
      if (!now || now.target !== current) throw Error('ui.stale')
      get(session.update(values(now, lang)))
      language = lang
    },
    close() {
      unsubscribe()
      current = undefined
      result = undefined
      session.dispose()
    },
  }
  function activateKey(key: string) {
    if (!current) throw Error('ui.stale')
    result = undefined
    try {
      get(session.dispatch(key, 'activate'))
    } finally {
      owner.refresh()
    }
    if (!result) throw Error('ui.denied')
    return result as Activation
  }
}

/** Read only currently authorized raw values. Recompute the entire public frame on reset. */
export function publicMarker(
  owner: Store,
  id: string,
  clip: InterfaceMarker['clip'],
  occluded = false,
): InterfaceMarker | undefined {
  const snap = owner.getSnapshot()
  if (!snap || snap.stale) return
  const { view, basis } = snap.target
  const test = view.goal?.test
  if (!test || !('ratio' in test) || !basis) return
  const [current, maximum] = test.ratio
  return {
    id,
    target: view.source.target,
    basis,
    ratio: view.fields[current].value / view.fields[maximum].value,
    clip,
    occluded,
  }
}

/** History views cannot receive a command port or open any subscription to the live game. */
function recorded(fields: Fields, axis: 'block' | 'inline' = 'block') {
  const body = ui.group(
    'body',
    Object.keys(fields).map((k) => ui.text(k, ui.input('sample', k))),
    { layout: ui.distribute(axis, 4) },
  )
  const doc = ui.define({
    kind: 'widget',
    id: 'replay',
    version: 1,
    body,
    inputs: { sample: { type: 'record' } },
  })
  const session = get(
    get(get(ui.compile(doc)).prepare({ inputs: { sample: fields } }, { mode: 'history' })).commit(),
  )
  try {
    return Object.fromEntries(session.read()!.children.map((n) => [n.source.part, n.props.text]))
  } finally {
    session.dispose()
  }
}

/** Distinguish when a replica field was sampled from the time and verdict of the actual effect. */
export function reviewReplica(
  sample: { timeUs: number; sampleUs?: number; cash?: number; items?: number },
  evidence?: { receipt: PublicReceipt; condition: boolean | null },
) {
  return recorded({
    cash: sample.cash ?? '확인 불가',
    items: sample.items ?? '확인 불가',
    timeUs: sample.timeUs,
    sampleUs: sample.sampleUs ?? '확인 불가',
    appliedUs: evidence?.receipt.effectAt?.timeUs ?? '확인 불가',
    status: evidence?.receipt.status ?? '확인 불가',
    condition: evidence?.condition ?? '확인 불가',
  })
}

/** Use only the fields projected by the owner's grant. Hidden amounts are absent. */
export function reviewOrder(
  order: {
    ref: string
    status: string
    recordRevision: number
    reserved?: Record<string, number>
    spent?: Record<string, number> | null
  },
  axis: 'block' | 'inline' = 'block',
) {
  return recorded(
    {
      ref: order.ref,
      status: order.status,
      revision: order.recordRevision,
      ...(order.reserved ? { reserved: order.reserved.coin } : {}),
      ...(order.spent === undefined ? {} : { spent: order.spent?.coin ?? '확인 불가' }),
    },
    axis,
  )
}
