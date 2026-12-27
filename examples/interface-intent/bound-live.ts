import {
  createInterfaceHost,
  createInterfaceEvents,
  type InterfaceBinding,
  type InterfaceEndpoint,
  type InterfaceHandoff,
  type InterfaceSnapshot,
  type PublicDescription,
} from 'everlight-engine/interface'
import { createAlerts } from './alerts.js'
import { openShop, approveOrder, shopInterface, stockGoal } from './shop.js'
import type { ShopOptions } from './shop-network.js'
import { compileScout, scoutSpec } from './scout.js'
import { methods, recoveryRatio } from './scout-domain.js'

type Subject = 'Ada' | 'Bo' | 'helper'
type Options = ShopOptions & { initial?: number; maxHp?: number; potions?: number }
const descriptions: Record<string, PublicDescription> = {
  counter: {
    title: 'Shop · 상점',
    definition: shopInterface,
    test: { field: 'items', atLeast: stockGoal, unit: shopInterface.fields.items.unit },
    arguments: { buy: { unit: shopInterface.fields.items.unit } },
    reasons: ['supply.insufficient', 'network.actionRejected'],
  },
  scout: {
    title: 'Scout · 정찰병',
    definition: scoutSpec,
    test: { ratio: scoutSpec.goal.ratio, atLeast: recoveryRatio },
    arguments: Object.fromEntries(
      Object.entries(methods).map(([action, { resource }]) => [
        action,
        { unit: scoutSpec.fields[resource].unit, resource },
      ]),
    ),
    reasons: ['empty'],
  },
}

function stamp({ commit, timeUs }: InterfaceSnapshot) {
  return { commit, timeUs }
}

/** Keep all command ports, policies and the original delegated write in the parent. */
export function openExample(options: Options = {}) {
  const shop = openShop(options)
  const scout = compileScout({ potions: 2, ...options }).open('battle')
  const host = createInterfaceHost(descriptions)
  const events = createInterfaceEvents()
  const alerts = createAlerts(events.publish)
  const viewers = { Ada: shop.viewer('Ada'), Bo: shop.viewer('Bo') }
  let orderRef: string | undefined
  let closed = false
  const scoutEndpoint: InterfaceEndpoint = {
    observe: scout.port.observe,
    events,
    submit(input, action, value) {
      const count = scout.receipts.length
      scout.port.invoke(input, action, value)
      const result = scout.receipts[count]
      if (!result) return { status: 'rejected', delivery: 'none' }
      if (result.ok || result.error.context.committed === true)
        return {
          status: 'applied',
          delivery: result.ok ? 'delivered' : 'failed',
          effectAt: stamp(scout.port.observe()),
        }
      return { status: 'rejected', delivery: 'none', reason: result.error.code }
    },
  }
  function bind(
    subject: Subject,
    control: boolean,
    revision: number,
    restricted: boolean,
  ): InterfaceBinding {
    const targets: Record<string, InterfaceEndpoint> = {}
    if (subject === 'Ada' || subject === 'Bo') {
      const viewer = viewers[restricted ? 'Bo' : subject]
      const observe = () => ({ ...viewer.client.observe(), subject, revision })
      targets.counter = { observe }
      if (subject === 'Ada' && !restricted) {
        targets.scout = {
          ...(control ? scoutEndpoint : { events }),
          observe: () => {
            const sample = scout.port.observe()
            return { ...sample, revision: sample.revision + revision }
          },
        }
        if (control)
          targets.counter.submit = (input, _action, quantity) => {
            const result = viewer.purchase(input, quantity)
            if (!result.accepted) return { status: 'rejected', delivery: 'none' }
            const { status, delivery, reason } = result
            return {
              status,
              delivery,
              ...(reason ? { reason } : {}),
              ...(status === 'applied'
                ? { effectAt: { commit: result.commit, timeUs: result.atUs } }
                : {}),
            }
          }
      }
    }
    return { subject, control, targets }
  }
  function connect(subject: Subject, control: boolean) {
    let revision = 0
    const { replace, ...client } = host.connect(bind(subject, control, revision, false))
    return {
      ...client,
      readOnly: !control,
      authenticate(next: Subject, restricted = false) {
        replace(bind(next, control, ++revision, restricted))
      },
    }
  }
  function delegate() {
    if (closed) throw Error('interface.closed')
    if (orderRef) return orderRef
    const order = approveOrder(shop)
    const initial = order.report()
    const request = initial.request
    if (!request) throw Error('interface.unavailable')
    const { actor, action, value } = order.current
    function result(): InterfaceHandoff['result'] {
      const { result, delivery, receipt } = order.report()
      const status = result?.status ?? 'unknown'
      return {
        status,
        delivery,
        ...(order.expired() ? { expired: true } : {}),
        ...(status === 'applied' && result
          ? { effectAt: { commit: result.commit, timeUs: result.atUs } }
          : {}),
        ...(status === 'rejected' && receipt && !receipt.result.ok
          ? { reason: receipt.result.error.code }
          : {}),
      }
    }
    const original = structuredClone(order.current)
    orderRef = host.track({
      actor: actor!,
      delegate: request.caller,
      id: 'counter',
      action,
      value,
      result: result(),
      read: result,
      authorized: () =>
        order.current.delegate === request.caller &&
        order.current.actor === actor &&
        order.current.generation === original.generation &&
        order.current.scope === original.scope,
      confirm() {
        const answer = order.confirm(request.caller, request.id)
        if (!answer) return
        return result()
      },
    })
    return orderRef
  }
  return {
    shop,
    scout,
    connect,
    delegate,
    stats: host.stats,
    alert: alerts.alert,
    get alertCalls() {
      return alerts.calls
    },
    close() {
      if (closed) return
      closed = true
      host.close()
      alerts.close()
      scout.close()
      shop.close()
    },
  }
}
