/** Tools linked to an existing owner. No wire credentials or approvals are saved with the workspace. */
import { ui, type Definition, type UISession, type observeInterface } from 'everlight-engine/ui'
import type { DelegationHost, DelegationReview, MarkerCommand } from 'everlight-engine/interface'
import type { Result } from 'everlight-engine/result'
import { catalog, sample, workspace } from './fleet.js'

function ok<T>(r: Result<T>) {
  if (!r.ok) throw Error(r.error.code)
  return r.value
}

type Offer = { target: string; host: DelegationHost; ticket: DelegationReview }
const buy = ui.ref('market', 'buy', 1)

/** Combine a workspace's comparison tool with one separately authorized purchase. */
export const purchaseDesk: Definition = {
  ...workspace,
  id: 'purchaseDesk',
  inputs: { ...workspace.inputs, offer: { type: 'record' } },
  effects: { buy },
  body: ui.group(
    'desk',
    [
      workspace.body!,
      ui.control('buy', {
        role: 'button',
        name: ui.input('offer', 'target'),
        outputs: {
          activate: ui.request('buy', {
            target: ui.input('offer', 'target'),
            quantity: ui.input('offer', 'quantity'),
          }),
        },
      }),
    ],
    { layout: ui.distribute('block', 4) },
  ),
}

export function openDesk(doc: Definition, first: Offer) {
  let selected = { ...first },
    generation = 1
  const inputs = () => ({
    ...sample,
    offer: { target: selected.target, quantity: selected.ticket.selected.value, generation },
  })
  const session = ok(
    ok(
      ok(ui.compile(doc, catalog, { providers: [buy] })).prepare(
        {
          inputs: inputs(),
          id: crypto.randomUUID(),
          allowed: (ref, args) => {
            const { target, host, ticket } = selected
            return (
              ref.pkg === buy.pkg &&
              ref.id === buy.id &&
              ref.version === buy.version &&
              ticket.selected.action === ref.id &&
              args.target === target &&
              args.quantity === ticket.selected.value &&
              host.review('Ada', ticket.plan) === ticket
            )
          },
          request: () => {
            const { host, ticket } = selected
            const id = 'order' + crypto.randomUUID().replaceAll('-', '')
            const status = host.submit('helper', id, ticket)
            if (status !== 'accepted') throw Error(status)
            return id
          },
        },
        { mode: 'live' },
      ),
    ).commit(),
  )
  return {
    session,
    select(next: Offer) {
      if (
        selected.host === next.host &&
        selected.ticket === next.ticket &&
        selected.target === next.target
      )
        return
      selected = { ...next }
      generation++
      // Retiring the old press must survive a switch back to the very same target.
      session.invalidate()
      ok(session.update(inputs()))
    },
  }
}

/** A marker picker opts in to sharing the live HUD's authorized selection. */
export function connectMarkerInspection(owner: ReturnType<typeof observeInterface>) {
  const tool = ui.tool({
    id: 'inspection',
    version: 1,
    inputs: { target: { type: 'string' }, hp: { type: 'number' } },
    body: ui.group('selection', [ui.text('target', ui.input('target')), ui.text('hp', ui.input('hp'))]),
  })
  const plan = ok(ui.compile(tool))
  let active: UISession | undefined,
    closed = false
  function clear() {
    active?.revoke()
    active = undefined
  }
  const off = owner.subscribe(clear)
  return {
    read: () => active?.read() ?? null,
    select(hit: MarkerCommand | undefined) {
      clear()
      const current = owner.getSnapshot()
      if (closed || !hit || !current || current.stale) return false
      const { view, basis } = current.target
      if (
        hit.basis !== basis ||
        hit.id !== view.id ||
        hit.target !== view.source.target ||
        !Object.hasOwn(view.fields, 'hp')
      )
        return false
      active = ok(
        ok(
          plan.prepare(
            { inputs: { target: view.source.target, hp: view.fields.hp.value } },
            { mode: 'sample' },
          ),
        ).commit(),
      )
      return true
    },
    close() {
      closed = true
      off()
      clear()
    },
  }
}
