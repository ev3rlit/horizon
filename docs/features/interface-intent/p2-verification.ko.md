# P2 01 재현 실험

> **통합 전 기록** · 당시의 지시와 측정 결과를 보존한다. 현재 작업 순서는 [통합 계획](development.ko.md)과 [전체 프롬프트](prompt.ko.md)를 따른다.

[분석 결과와 최초 차이](bound-p2-analysis.ko.md) · [P2 완료 조건](bound-development.ko.md#p2-표현과-도구) · [실행 기록](bound-progress.ko.md#p2-01-ultra-표현과-도구-분석)

2026-12-26의 P0·P1 완료본을 조사한 기록이다. 일부 실험은 당시의 미지원 응답까지 확인한다. 이후 기능을 추가한 사본에서는 달라진 응답을 분석할 때 사용한다.

## 실행 방법

Node.js 24.18.0과 설치된 의존성을 사용한다. 저장소 루트에서 `npm run build:core`와 `npm --prefix packages/cli run build`로 코어·API 목록과 CLI를 준비한다. 05의 동일 빌드가 있으면 그대로 사용한다. 아래 명령은 이 문서의 여섯 블록을 각각 새 프로세스에서 실행하고 첫 불일치에서 멈춘다. 개별 블록은 `node --import tsx --input-type=module`의 표준 입력으로도 실행할 수 있다. 임시 CLI 입력과 V8 기록, 마지막 블록의 공개 자료는 `artifacts/interface-intent/p2-01` 아래의 새 폴더에 생성한다.

```sh
python3 - <<'PY'
from pathlib import Path
import re, subprocess
doc = Path('docs/features/interface-intent/p2-verification.ko.md').read_text()
cases = re.findall(r'^```js\n(.*?)\n```$', doc, re.M | re.S)
assert len(cases) == 6
for name, code in zip(['owner', 'cli', 'mcp', 'hud', 'alerts', 'public'], cases):
    subprocess.run(['node', '--import', 'tsx', '--input-type=module'],
                   input=code, text=True, check=True)
    print(name, 'OK', flush=True)
PY
```

## 주문 확인과 직접 구매

[상점](../../../examples/interface-intent/shop.ts)에서 UI 위임을 재생한다. 같은 조건의 새 실행을 열어 주체 전환과 지연 표본을 주입한다. 마지막 직접 주문은 중복 소비가 보이는지 확인하는 대조군이다.

<details>
<summary>재현 코드</summary>

```js
import assert from 'node:assert/strict'
import { demoShop, openShop } from './examples/interface-intent/shop.ts'
import { openCounter, value } from './examples/interface-intent/shop-network.ts'

const screen = demoShop()
assert.deepEqual(screen.outputs, [2])
console.log(screen.initial.request, screen.delayed, screen.confirmed, screen.fresh)
const shop = openShop(),
  v = shop.viewer('Ada'),
  log = []
const stop = v.client.subscribe((x) => log.push(x))
try {
  const order = shop.propose()
  assert.ok(order.approval.approve('Ada'))
  assert.equal(order.submit('helper', 'R1').status, 'accepted')
  assert.equal(order.execute('helper', 'R1').status, 'applied')
  const original = v.client.observe(),
    late = v.frame()
  assert.deepEqual(original, screen.initial.observation)
  v.authenticate('Bo')
  assert.equal(late(), false)
  const bo = v.client.observe()
  assert.deepEqual(bo.values, { stock: 6 })
  assert.equal(bo.condition, null)
  assert.deepEqual(bo.actions, {})
  assert.deepEqual(v.client.buyResult('other', 2), { accepted: false })
  assert.equal(order.confirm('Bo', 'R1'), undefined)
  assert.equal(order.confirm('helper', 'R1'), 'applied')
  assert.ok(order.retry().ok)
  assert.deepEqual(shop.counter.outputs, [2])
  console.log(
    'old',
    original.values,
    'current',
    bo,
    'history',
    log.map((x) => x.values),
  )
  v.authenticate('Ada')
  assert.equal(late(), false)
  console.log(log.map((x) => [x.subject, x.revision, x.commit]))
  stop()
  // Separate direct action on the other port, not confirmation of the delegated request.
  assert.equal(v.client.buyResult('R1', 2).status, 'applied')
  assert.deepEqual(v.client.buyResult('R1', 2), { accepted: false })
  assert.deepEqual(shop.counter.outputs, [2, 2])
  assert.deepEqual(shop.counter.state(), { stock: 4, cash: 4, items: 4 })
  console.log('direct + delegated', shop.counter.state(), order.report().ledger.requests)
} finally {
  shop.close()
}

const raw = openCounter()
try {
  const write = value(raw.ada.act('buy', 2))
  assert.equal(raw.host.receive('Bo', write).error.code, 'network.authority')
  const receipt = value(raw.host.receive('Ada', write))
  assert.deepEqual(value(raw.host.receive('Ada', write)), receipt)
  assert.equal(raw.host.receive('Ada', { ...write, value: 1 }).error.code, 'network.conflict')
  assert.deepEqual(raw.outputs, [2])
  value(raw.host.send('emptyStock', 0, 'Counter'))
  assert.equal(raw.ada.actions()[0].id, 'buy')
  assert.equal(raw.order(1).receipt.result.error.code, 'network.actionRejected')
} finally {
  raw.close()
}

const rejected = openShop(),
  w = rejected.viewer('Ada')
try {
  rejected.change('emptyStock', 0)
  const error = w.client.buyResult('empty', 1)
  w.authenticate('Bo')
  console.log('previous result', error, 'after switch', w.client.observe())
  assert.deepEqual(error, { accepted: true, status: 'rejected', delivery: 'none' })
  assert.deepEqual(w.client.observe().values, { stock: 0 })
} finally {
  rejected.close()
}
```

</details>

## CLI의 입력과 권한

실제 CLI를 하위 프로세스로 실행한다. 성공과 예상 거절의 종료 코드, 공개 정보, 원래 주문에 남은 효과를 검사한다. 마지막에 서로 다른 주체의 자료를 강제로 섞는 줄은 지연 오류를 무조건 표시하는 소비자의 반례다. 이 혼합은 현행 UI에서 자동으로 일어나지 않는다.

<details>
<summary>재현 코드</summary>

```js
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { compileScout } from './examples/interface-intent/scout.ts'
import { openShop } from './examples/interface-intent/shop.ts'
import { shopDocument, openCounter, value } from './examples/interface-intent/shop-network.ts'

const root = 'artifacts/interface-intent/p2-01'
mkdirSync(root, { recursive: true })
const dir = mkdtempSync(root + '/cli-')
function cli(command, input, expected) {
  const args = [...command.split(' '), '--read-only', '--json']
  if (input) args.push('--stdin')
  const p = spawnSync(process.execPath, ['artifacts/cli/dist/everlight.mjs', ...args], {
    input: JSON.stringify(input),
    encoding: 'utf8',
  })
  const r = JSON.parse(p.stdout || p.stderr)
  console.log(command, p.status, r.error?.code ?? 'ok')
  assert.equal(p.status, expected ? 1 : 0)
  assert.equal(r.error?.code, expected)
  return r
}
const scout = compileScout().world.ir
const shop = openShop(),
  counter = openCounter()
try {
  const order = shop.propose(),
    viewer = shop.viewer('Ada')
  assert.ok(order.approval.approve('Ada'))
  order.submit('helper', 'R1')
  order.execute('helper', 'R1')
  const active = viewer.client.observe()
  const ada = value(counter.host.frame('Ada')),
    bo = value(counter.host.frame('Bo'))
  const catalog = cli('get api --module interface').value
  console.log(catalog.objects.InterfaceSession.methods, cli('get capabilities').value)
  for (const id of ['buy', 'potion']) {
    assert.equal(cli('find api ' + id).value.total, 0)
    assert.deepEqual(cli('find capability --query ' + id).value, [])
  }
  cli('get interface', undefined, 'resource.unknown')
  cli('get actions', undefined, 'input.required')
  cli('get actions --peer Ada', active, 'input.conflict')
  cli('get actions', active, 'schema.invalid')
  cli('get actions --peer Ada', scout, 'input.conflict')
  const commands = cli('get actions', scout).value
  console.log(commands)
  for (const id of ['potion', 'spell'])
    console.log(cli('simulate action ' + id, scout).value.outputs.map((x) => [x.name, x.value]))
  cli('get actions', shopDocument, 'input.required')
  const buy = cli('get actions --peer Ada', shopDocument).value
  assert.deepEqual(buy, [{ id: 'buy', input: { kind: 'integer', min: 1, max: 3 } }])
  assert.deepEqual(cli('get actions --peer Ada', ada).value, buy)
  assert.deepEqual(cli('get actions --peer Bo', bo).value, [])
  cli('get actions --peer Bo', ada, 'network.recipient')
  assert.deepEqual(cli('get actions', ada).value, buy)
  console.log(cli('describe action buy --peer Ada --emit schema', ada).value)
  cli('describe action buy --peer Bo', bo, 'domain.command')
  const inspected = cli('inspect network --peer Ada --request-id R1', shopDocument)
  assert.equal(inspected.requestId, 'R1')
  const fresh = inspected.value
  assert.deepEqual([fresh.session, fresh.processed], ['inspector', 0])
  cli('get actions --project ' + dir + ' --session Shop', undefined, 'schema.invalid')
  cli('get actions --project ' + dir + ' --room Shop --peer Ada', undefined, 'input.read')
  console.log('live', active.values, 'inspector', fresh)
  const replay = (peer, actions, code) => {
    const file = dir + '/steps.json'
    writeFileSync(file, JSON.stringify(actions))
    const r = cli('replay network --peer ' + peer + ' --actions ' + file, shopDocument, code)
    const o = r.value ?? r.observed
    console.log(o.peer, o.tick, o.processed, o.values, o.steps[0]?.deliveries)
    return o
  }
  const sync = { kind: 'sync', at: 0.05 }
  const act = { kind: 'act', id: 'buy', value: 3, at: 0 }
  const steps = [{ ...act, value: 2, repeat: 2 }, { kind: 'confirm', sequence: 1, at: 0 }, sync]
  assert.equal(replay('Ada', steps).processed, 1)
  const err = 'supply.insufficient'
  const last = { ...act, at: 0.05 }
  const stale = replay('Ada', [act, last], err)
  const current = replay('Ada', [act, sync, last], err)
  const denied = replay('Bo', steps, 'network.authority')
  assert.deepEqual([stale.values['Counter.cash'], current.values['Counter.cash']], [20, 8])
  assert.deepEqual(denied.values, { 'Counter.stock': 8 })
  // Late replay error from Ada. No public error-delivery channel exists on the viewer.
  viewer.authenticate('Bo')
  const now = viewer.client.observe()
  assert.deepEqual(now.values, { stock: 6 })
  assert.equal(current.peer, 'Ada')
  assert.deepEqual(current.actions, buy)
  assert.equal(Object.hasOwn(now.values, 'cash'), false)
  assert.equal({ ...now.values, ...current.values }['Counter.cash'], 8)
  cli('run action potion --session scout', undefined, 'permission.denied')
  cli('run room shop --peer Ada --action buy --value 2', undefined, 'permission.denied')
  assert.deepEqual(shop.counter.outputs, [2])
  assert.equal(order.report().ledger.requests, 1)
} finally {
  counter.close()
  shop.close()
}
```

</details>

## 로컬 MCP 도구와 세션

[표준 입출력 서버](../../../scripts/runtime-mcp.mjs)를 두 번 열어 같은 도구 호출 25개를 전송한다. 기존 [런타임 예제](../../../examples/multi-world-runtime/room.runtime.json)를 양성 대조로 쓴다. 일반 모드에서 프로젝트를 실행해 V8 계수가 실제로 증가하는지 확인한다.

<details>
<summary>재현 코드</summary>

```js
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync, readdirSync, mkdirSync, mkdtempSync } from 'node:fs'
import { compileScout, scoutSpec } from './examples/interface-intent/scout.ts'
import { openShop, shopInterface } from './examples/interface-intent/shop.ts'
const read = (p) => JSON.parse(readFileSync(p, 'utf8'))
const project = read('examples/multi-world-runtime/room.runtime.json')
const [{ operation }, { change }, { query }] = read('examples/multi-world-runtime/room.requests.json')
const shop = openShop(),
  scout = compileScout().open('battle')
const viewer = shop.viewer('Ada'),
  order = shop.propose()
order.approval.approve('Ada')
order.submit('helper', 'R1')
order.execute('helper', 'R1')
const ada = viewer.client.observe()
viewer.authenticate('Bo')
const bo = viewer.client.observe()
const checks = [
  ['validate', { project }],
  ['compile', { project }],
  ['analyze', { project, operation }],
  ['explain', { project }],
  ['diff', { before: project, after: project }],
  ['get_schema', { id: 'runtimeRequest' }],
  ...[shopInterface, scoutSpec, ada, bo, scout.port.observe()].map((project) => ['validate', { project }]),
  ['observe'],
  ['observe', { subject: 'Ada', request: 'R1' }],
  ['get_actions', { subject: 'Bo' }],
  ['buy', { quantity: 2 }],
  ['potion'],
  ['run', { project }],
  ['observe'],
  ['observe', { subject: 'Bo' }],
  ['query', { query }],
  ['execute', { operation }],
  ['apply', { change }],
  ['observe'],
  ['close'],
  ['observe'],
]
const protocolVersion = '2025-11-25'
const input =
  [
    {
      id: 'init',
      method: 'initialize',
      params: { protocolVersion, capabilities: {}, clientInfo: { name: 'test', version: '1' } },
    },
    { method: 'notifications/initialized' },
    { id: 'list', method: 'tools/list' },
    ...checks.map(([name, args], id) => ({
      id,
      method: 'tools/call',
      params: { name: 'everlight.' + name, arguments: args ?? {} },
    })),
  ]
    .map((x) => JSON.stringify({ jsonrpc: '2.0', ...x }))
    .join('\n') + '\n'
const root = 'artifacts/interface-intent/p2-01'
mkdirSync(root, { recursive: true })
for (const ro of [true, false]) {
  const dir = mkdtempSync(root + '/coverage-')
  const p = spawnSync(process.execPath, ['scripts/runtime-mcp.mjs', ...(ro ? ['--read-only'] : [])], {
    input,
    encoding: 'utf8',
    env: { ...process.env, NODE_V8_COVERAGE: dir },
    maxBuffer: 16 * 1024 * 1024,
  })
  assert.equal(p.status, 0, p.stderr)
  const [init, list, ...replies] = p.stdout
    .trim()
    .split('\n')
    .map((x) => JSON.parse(x))
  assert.equal(init.result.protocolVersion, protocolVersion)
  const tools = list.result.tools.map((t) => t.name)
  assert.equal(tools.length, ro ? 6 : 13)
  const codes = replies.map((r, id) => {
    assert.equal(id, r.id)
    const data = r.result?.structuredContent
    return r.error?.code ?? data?.error?.code ?? (data?.ok ? 'ok' : 'missing')
  })
  console.log({ ro, tools, codes })
  assert.deepEqual(codes.slice(0, 11), [...Array(6).fill('ok'), ...Array(5).fill('schema.invalid')])
  assert.deepEqual(
    codes.slice(11),
    ro
      ? Array(14).fill(-32602)
      : [
          'runtime.session',
          'schema.invalid',
          -32602,
          -32602,
          -32602,
          'ok',
          'ok',
          'schema.invalid',
          'ok',
          'ok',
          'ok',
          'ok',
          'ok',
          'runtime.session',
        ],
  )
  if (!ro)
    assert.deepEqual(
      [17, 22].map((i) => replies[i].result.structuredContent.value.revision),
      [0, 1],
    )
  const file = readdirSync(dir).find((x) => x.startsWith('coverage-'))
  const state = read(dir + '/' + file).result.find((f) => f.url.endsWith('/dist/core/declaration/state.js'))
  for (const name of ['run', 'Live']) {
    const count = state.functions.find((f) => f.functionName === name).ranges[0].count
    assert.equal(count, ro ? 0 : 1)
    console.log(name, count)
  }
}
assert.deepEqual(shop.counter.outputs, [2])
assert.equal(scout.receipts.length, 0)
shop.close()
scout.close()
```

</details>

## 키 입력과 화면 설정

버튼과 키가 명령까지 도달하는지 공개 관측과 영수증으로 확인한다. 고정 영문 문구는 수동으로 주입한다. 동작 줄이기는 모의 장치에서 섬광을 추가한 횟수로만 확인한다.

<details>
<summary>재현 코드</summary>

```js
import assert from 'node:assert/strict'
import { compileScout, mountScoutHud } from './examples/interface-intent/scout.ts'
import { presentationHost } from './packages/game-ui/src/presentation.ts'
const events = []
const scout = compileScout({ potions: 2 }).open('battle', { publish: (id) => events.push(id) })
const hud = mountScoutHud(scout),
  screen = hud.screen
const show = () => [
  screen.item('percent').text,
  screen.item('status').text,
  screen.item('potion').node.label,
  screen.item('status').node.announce ?? null,
  scout.port.observe().condition,
  scout.receipts.length,
  events.length,
]
try {
  console.log(scout.port.observe(), show())
  assert.ok(screen.key('Tab') && screen.key('Enter'))
  assert.equal(scout.receipts.length, 0)
  assert.ok(hud.drink('i1', 'button'))
  assert.equal(scout.port.invoke('i1', 'potion', 1), false)
  assert.ok(screen.key('Space'))
  console.log('after Space', show())
  const en = {
    locale: 'en',
    direction: 'ltr',
    size: 24,
    theme: 'dark',
    version: 1,
    family: 'sans-serif',
    labels: {},
    text: {},
  }
  screen.presentContext(en)
  console.log('English', show())
  screen.presentContext({
    ...en,
    size: 28,
    version: 2,
    labels: { potion: 'Potion' },
    text: { status: 'Met' },
  })
  scout.change(-15)
  assert.deepEqual(show(), ['65%', 'Met', 'Potion', null, false, 1, 2])
  assert.ok(scout.port.invoke('i2', 'potion', 1))
  console.log('fresh input', show(), events)
} finally {
  hud.close()
  scout.close()
}

// Device-free control for the reduced-motion setting.
let reduce = false,
  flashes = 0
globalThis.matchMedia = () => ({ matches: reduce })
globalThis.document = {
  body: {
    append() {
      flashes++
    },
  },
  createElement() {
    return {
      style: {},
      setAttribute() {},
      animate() {
        return {}
      },
      getAnimations() {
        return []
      },
      remove() {},
    }
  },
}
const host = presentationHost((e) => {
  throw e
})
const flash = [{ route: { kind: 'flash', color: '#ff6600', duration: 0.2 } }]
host.present(flash)
assert.equal(flashes, 1)
reduce = true
host.present(flash)
reduce = false
assert.equal(flashes, 1)
host.dispose()
```

</details>

## 알림 두 건과 재전달

[이전 경고 실험](representation.ko.md#r2--똑같은-경고-두-건과-같은-경고의-재전달을-구분한다)에서 재전달을 둘째 사건 뒤로 늦췄다. 수신자가 발행 키를 보존한다. 실제 소리와 섬광은 출력하지 않는다.

<details>
<summary>재현 코드</summary>

```js
import assert from 'node:assert/strict'
import {
  entity,
  component,
  increment,
  emit,
  ref,
  when,
  event,
  seconds,
  publisher,
  ok,
  err,
  issue,
} from './packages/engine/src/composition/index.ts'
import { command, compileDomain, domain, tone, flash } from './packages/engine/src/domains/index.ts'
const bell = compileDomain(
  domain(
    entity('Bell', component('count', 0), when(event('strike'), increment('count', 1), emit('danger', 1))),
    command('ring', 'strike', 'Bell'),
    tone('danger', { frequency: 440, gain: 0.1, duration: seconds(0.1) }),
    flash('danger', { color: '#ff6600', duration: seconds(0.2) }),
  ),
)
const calls = [],
  seen = new Map()
const sink = publisher({ stream: 'Alerts', policy: { kind: 'idempotent', capacity: 4 } }, (item) => {
  calls.push(item.key)
  if (!seen.has(item.key)) seen.set(item.key, item.data)
  return calls.length === 1 ? err(issue('alert.noAck')) : ok(null)
})
const { run, act } = bell.create({ publishers: [sink] })
try {
  assert.equal(act('ring').error.context.committed, true)
  const first = sink.pending()[0].key
  assert.ok(act('ring').ok)
  assert.ok(sink.retry(first).ok)
  assert.deepEqual(calls, ['Alerts.1.0', 'Alerts.2.0', 'Alerts.1.0'])
  assert.deepEqual([seen.size, run.read(ref('Bell', 'count')), sink.pending().length], [2, 2, 0])
  const pair = [...seen.values()]
  assert.deepEqual(pair[0], pair[1])
  console.log(
    calls,
    bell.present(pair).map((p) => p.route.kind),
  )
} finally {
  run.dispose()
}
```

</details>

## 공개 자료 여섯 개

호스트가 실험 참가자에게 제공할 공개 결과만 별도 폴더에 만든다. B·C는 초기 네트워크 표본이고 D~F는 응답을 잃는 별도 실행이다. 참가자는 공개 CLI를 먼저 사용하고, 이 코드와 생성 과정을 보지 않은 상태에서 A~F만 읽는다.

<details>
<summary>재현 코드</summary>

```js
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { compileScout } from './examples/interface-intent/scout.ts'
import { openShop } from './examples/interface-intent/shop.ts'
import { openCounter, value } from './examples/interface-intent/shop-network.ts'
const root = 'artifacts/interface-intent/p2-01'
mkdirSync(root, { recursive: true })
const dir = mkdtempSync(root + '/blind-')
const save = (id, x) => writeFileSync(dir + '/' + id + '.json', JSON.stringify(x, null, 2) + '\n')
const s = compileScout({ potions: 0 }).open('battle')
const c = openCounter(),
  b = openShop({ loseReply: true }),
  v = b.viewer('Ada')
save('A', s.port.observe())
save('B', value(c.host.frame('Ada')))
save('C', value(c.host.frame('Bo')))
save('D', v.client.buyResult('ask', 2))
save('E', v.client.observe())
v.authenticate('Bo')
save('F', v.client.buyResult('again', 2))
console.log(dir)
s.close()
b.close()
c.close()
```

</details>
