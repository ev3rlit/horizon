import {
  createInterfaceHost,
  type InterfaceSession,
  type InterfaceSource,
} from 'everlight-engine/interface'
import { openPlannedScout } from './planned-scout.js'
import { compileScout, scoutSpec } from './scout.js'
import { openHud } from './hud.js'
import type { Observation } from './hud-presentation.js'

// Three live sources, one subject per connection. The comparison widget receives neither a host
// nor a way to choose a principal. The operator can relinquish control but cannot restore it.
export function openLookout() {
  const mission = openPlannedScout()
  const other = [10, 100].map((initial) => compileScout({ initial }).open(crypto.randomUUID()))
  const ports = [mission.port, ...other.map((s) => s.port)]
  const ids: string[] = ports.map(() => crypto.randomUUID())
  const names = ['Scout', 'Pine', 'Gale']
  function source(port: InterfaceSession, index: number): InterfaceSource {
    return {
      id: ids[index],
      definition: scoutSpec,
      criterion: { metric: 'hp', minimum: 80, unit: 'percent' },
      actions: {},
      observe(subject) {
        // Only the two allies expose their health to both viewers. The policy below
        // removes inventory from those views even for the owner.
        if (index === 0 && subject !== 'Ada') throw Error('denied')
        const view = port.observe()
        return index === 0 ? view : { ...view, subject }
      },
      execute() {
        return { status: 'rejected', delivery: 'none' }
      },
    }
  }
  const host = createInterfaceHost(ports.map(source), () => crypto.randomUUID())
  const ally = { revision: 1, fields: ['hp', 'maxHp'], actions: [] }
  const team = Object.fromEntries(ids.slice(1).map((id) => [id, ally]))
  host.setPolicy('Ada', { ...team, [ids[0]]: { ...ally, fields: Object.keys(scoutSpec.fields) } })
  host.setPolicy('Bo', team)
  const display = host.attach('Ada', true)
  const terminal = host.attach('Ada', true)
  const hud = openHud(display.connection)
  const plan = mission.compare()
  let operator = true
  let busy = false
  let closed = false
  function read(reverse: boolean) {
    if (closed) throw Error('closed')
    const catalog = hud.list()
    if (!catalog.ok) throw Error('catalog')
    let inventory: Record<string, number> | undefined
    const units = catalog.value.map(({ id }) => {
      const index = ids.indexOf(id)
      const result = hud.read(id)
      if (!result.ok || index < 0) throw Error('observation')
      const view = result.value as Observation & { target: string }
      if (index === 0) inventory = view.values
      return {
        id,
        name: names[index],
        target: view.target,
        basis: view.basis,
        hp: view.values.hp,
        maxHp: view.values.maxHp,
        ratio: view.values.hp / view.values.maxHp,
        slot: index,
      }
    })
    if (!operator) return { units }
    const state = mission.host.read()
    const active = units.find((unit) => unit.id === ids[0])
    if (!active || !inventory || state.revoked) return { units }
    const { potions, mana } = inventory
    return {
      units,
      comparison: {
        id: active.id,
        basis: active.basis,
        goal: Number(state.intent.arguments.percent),
        throughUs: mission.throughUs,
        potions,
        mana,
        spent: state.spent.potions,
        applied: state.orders.some((order) => order.status === 'applied'),
        allowed: !!plan.selected && !busy && state.requests === 0,
        selected: plan.selected,
        rows: mission.sorted(reverse).map(({ id, hp, cost, reason }) => ({
          id,
          hp,
          potions: cost.potions ?? 0,
          mana: cost.mana ?? 0,
          ...(reason ? { reason } : {}),
        })),
      },
    }
  }
  async function execute(basis: string) {
    if (closed || !operator || busy) return false
    const current = read(false).comparison
    if (!current?.allowed || current.basis !== basis || current.selected !== 'potion') return false
    busy = true
    try {
      if (!mission.approve()) return false
      const status = await mission.apply()
      return operator && !closed && status === 'applied'
    } finally {
      busy = false
      // A switch can land after the debit but before the commit promise resolves.
      // P3 fences revocation during that interval. Finish it without undoing the debit.
      if ((!operator || closed) && !mission.host.read().revoked) mission.host.revoke('Ada')
    }
  }
  function observeOnly() {
    if (!operator || closed) return
    operator = false
    mission.host.revoke('Ada')
    terminal.authenticate('Bo')
    display.authenticate('Bo')
  }
  return {
    client: Object.freeze({ read, execute, observeOnly, onInvalidate: display.connection.onInvalidate }),
    terminal,
    mission,
    close() {
      if (closed) return
      closed = true
      mission.host.revoke('Ada')
      hud.close()
      terminal.close()
      display.close()
      host.close()
      mission.close()
      other.forEach((s) => s.close())
    },
  }
}
