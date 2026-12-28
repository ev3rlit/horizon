import {
  above,
  atomic,
  component,
  emit,
  ensure,
  entity,
  equals,
  event,
  increment,
  ref,
  sequence,
  set,
  when,
} from '../../../../packages/engine/src/composition/index.js'
import { command, compileDomain, domain } from '../../../../packages/engine/src/domains/index.js'
import {
  compileNavigation,
  navigate,
  navigation,
  passage,
} from '../../../../packages/engine/src/ai/index.js'
import {
  compileNetwork,
  grant,
  network,
  replica,
  replicate,
  serverOnly,
} from '../../../../packages/engine/src/network/index.js'
import { openCounter, value } from '../../../interface-intent/shop-network.js'

const site = compileDomain(
  domain(
    entity(
      'Scout',
      component('open', 1),
      component('charges', 1),
      when(event('close'), set('open', 0)),
      when(
        event('lift'),
        atomic(
          sequence(
            ensure(above(ref('charges'), 0), 'patrol.empty'),
            increment('charges', -1),
            set('open', 1),
          ),
        ),
      ),
      when(event('walk'), emit('moving')),
    ),
    command('move', 'walk', 'Scout'),
  ),
)
export const nodes: [number, number][] = [
  [-6, 1.8],
  [-2.5, 1.8],
  [-2.5, -3.5],
  [2.5, -3.5],
  [2.5, 1.8],
  [6, 1.8],
]
const edges = [
  [0, 1],
  [1, 4],
  [1, 2],
  [2, 3],
  [3, 4],
  [4, 5],
]
const route = compileNavigation(
  navigate(
    navigation(
      ...edges.map(([from, to]) =>
        passage(from, to, 'move', {
          cost: Math.hypot(nodes[from][0] - nodes[to][0], nodes[from][1] - nodes[to][1]),
          ...(from === 1 && to === 4 && { open: above(ref('open'), 0) }),
        }),
      ),
    ),
    1,
    5,
  ),
  site,
  'Scout',
)
export type Choice = 'open' | 'close' | 'lift'
/** Branch from a fresh deterministic fork at the last bank. No command leaks between runs. */
export function branch(choice: Choice) {
  const { run } = site.create()
  try {
    if (choice !== 'open') run.send('close')
    if (choice === 'lift') run.send('lift')
    const path = value(route.find(run))
    return {
      waypoints: [0, ...path.waypoints],
      cost: path.cost + 3.5,
      charges: run.read(ref('Scout', 'charges')),
    }
  } finally {
    run.dispose()
  }
}

export type Channel = 'HUD' | '안내판' | '자동'
export function market() {
  const counter = openCounter()
  let order: ReturnType<typeof counter.order> | undefined,
    channel: Channel = 'HUD',
    status = '표지에 그려진 상자를 눌러도 주문할 수 있습니다.'
  function buy(route: Channel, blocked = false) {
    if (route === '안내판' && blocked) {
      status = '상자가 표지를 가려 선택할 수 없습니다.'
      return
    }
    channel = route
    if (channel === '자동' && counter.state().items >= 2) {
      status = '목표 수량을 확보해 추가 주문을 멈췄습니다.'
      return
    }
    order = counter.order(channel === '자동' ? 2 - counter.state().items : 2)
    status = order.receipt?.result.ok ? '물자 두 상자를 인수했습니다.' : '잔액이 부족합니다.'
  }
  return {
    buy,
    retry() {
      if (!order) {
        status = '재전송할 주문이 없습니다.'
        return
      }
      const receipt = value(counter.host.receive(counter.ada.id, order.write))
      status = receipt.result.ok
        ? '같은 주문임을 확인해 다시 결제하지 않았습니다.'
        : '같은 주문이 거절 상태로 남았습니다.'
    },
    read: () => ({ ...counter.state(), orders: counter.outputs.length, channel, status }),
    close: counter.close,
  }
}

const repaired = ref('Pump', 'fixed'),
  parts = ref('Pump', 'parts')
const repairs = compileNetwork(
  network(
    domain(
      entity(
        'Pump',
        component('fixed', 0),
        component('parts', 4),
        when(
          event('fit'),
          atomic(
            sequence(
              ensure(equals(ref('fixed'), 0), 'repair.occupied'),
              increment('parts', -1),
              set('fixed', 1),
              emit('mounted'),
            ),
          ),
        ),
      ),
      command('repair', 'fit', 'Pump'),
    ),
    grant('Near', 'repair', 'repair.occupied'),
    grant('Far', 'repair', 'repair.occupied'),
    replicate(repaired, serverOnly()),
    replicate(parts, serverOnly()),
  ),
)
export type Fault = 'delay' | 'loss' | 'reconnect'
/** Real server and replicas, deterministic in-process transport with one delayed write and a dropped snapshot. */
export function rescue(fault: Fault) {
  let events = 0,
    bytes = 0,
    secondsElapsed = 0,
    steps = 0,
    stale = false,
    phase = '수리 요청 대기'
  const host = repairs.server('PumpRoom', {
    onEmit: () => {
      events++
    },
  })
  const near = replica('Near'),
    far = replica('Far')
  function copy<T>(packet: T): T {
    const data = JSON.stringify(packet)
    bytes += new TextEncoder().encode(data).length
    return JSON.parse(data)
  }
  const join = (client: typeof near) => value(client.accept(copy(value(host.join(client.id)))))
  const sync = (client: typeof near) => value(client.accept(copy(value(host.frame(client.id)))))
  join(near)
  join(far)
  const requestA = value(near.act('repair')),
    requestB = value(far.act('repair'))
  const queue: [number, () => void][] = [
    [
      100_000,
      () => {
        phase = '두 구조대가 같은 고정구를 요청했습니다.'
        if (fault === 'reconnect') {
          value(host.leave(far.id))
          far.disconnect()
          phase = '원거리 연결이 끊겼습니다.'
        }
      },
    ],
    [
      350_000,
      () => {
        copy(value(host.receive(near.id, copy(requestA))))
        sync(near)
        if (fault === 'loss') {
          copy(value(host.frame(far.id)))
          phase = '첫 동기화 패킷이 유실됐습니다.'
        } else phase = '근거리 수리 완료, 늦은 요청 대기 중'
      },
    ],
    [
      750_000,
      () => {
        if (fault === 'reconnect') join(far)
        const response = copy(host.receive(far.id, copy(requestB)))
        stale = !response.ok || !response.value.result.ok
        phase = response.ok ? '두 번째 수리 거부' : '이전 연결의 요청 거부'
      },
    ],
    [
      1_250_000,
      () => {
        sync(near)
        sync(far)
        phase = '양쪽의 장비 상태와 부품 잔량을 동기화했습니다.'
      },
    ],
  ]
  return {
    advance(dt: number) {
      secondsElapsed += dt
      const us = Math.round(secondsElapsed * 1e6)
      while (steps < queue.length && us >= queue[steps][0]) {
        const [at, apply] = queue[steps++]
        value(host.advanceToTick(at))
        apply()
      }
    },
    read: () => ({
      events,
      bytes,
      stale,
      phase,
      parts: host.read(parts),
      near: near.read(repaired),
      far: far.read(repaired),
      converged:
        near.read(repaired) === 1 && far.read(repaired) === 1 && near.read(parts) === far.read(parts),
      latency: steps === 0 ? 0 : (queue[steps - 1][0] - queue[0][0]) / 1000,
    }),
    close: host.dispose,
  }
}
