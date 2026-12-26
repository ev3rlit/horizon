# 01 분석의 추가 재현 실험

[공동 진행 기록과 판정](progress.ko.md) · [기존 실행 실험](verification.ko.md) · [기존 렌더링 실험](../rendering/v2/verification.ko.md)

최종 기준은 `31c3b7b8`이다. `650648b0`에서 시작한 조사 중 Composable Operation v2가 합쳐져 먼저 작성한 11건을 다시 검증하고 V4를 추가했다. 제품 코드 변경 없이 CPU와 모의 장치로 실행했다. 아래 출력은 **수정 전 관측값**이다. 결함이 재현되어도 기록과 일치할 수 있다. 수정 이후의 합격 여부는 [공동 인수 조건](development.ko.md)과 [렌더링 계획](../rendering/v2/development.ko.md)으로 판정한다.

저장소 루트에서 아래 명령을 실행하면 각 JavaScript 블록을 별도 프로세스에서 실행한다. 한 사례만 확인하려면 `for` 반복문 안에서 해당 이름만 선택한다. Node 버전에 따라 출력의 공백이나 줄바꿈이 다를 수 있다.

```sh
python3 - <<'PY'
from pathlib import Path
import os, re, subprocess
text = Path('docs/features/execution/evidence.ko.md').read_text()
cases = re.findall(r'^## ([WVR]\d+) .*?^```js\n(.*?)\n```\n\n```text\n(.*?)\n```$', text, re.M|re.S)
assert len(cases) == 12
for name, source, recorded in cases:
    env = dict(os.environ, NO_COLOR='1')
    env.pop('FORCE_COLOR', None)
    if name == 'R2':
        env['TSX_TSCONFIG_PATH'] = 'examples/rendering/tsconfig.json'
    result = subprocess.run(['node','--import','tsx','--input-type=module'],
        input=source, env=env, text=True, stdout=subprocess.PIPE, check=True)
    match = result.stdout.strip() == recorded.strip()
    print(name, '기록과 일치' if match else '차이 있음')
    if not match:
        print(result.stdout)
PY
```

<a id="W1"></a>

## W1 · 월드 진행 주기와 입력이 보이는 첫 기한

60 Hz와 120 Hz 월드에서 같은 규칙을 실행한다. p는 물리, c는 전투 판정, a는 정기 AI를 대신한 타이머다. 첫 줄은 Hz, 누적 µs, 확정 µs, 대기 입력 수, 관측 출력 수다. first는 물리 기한과 입력 누적값, cap은 누적 월드 스텝과 출력 수, end는 전체 순서와 입력 처리 횟수다.

```js
import { game, entity, component, when, event, increment, emit, frequency, ref }
  from './packages/engine/src/composition/index.ts'
import { compileWorlds } from './packages/engine/src/worlds/index.ts'
const g = game(entity('Actor', component('on', 0),
  when(event('press'), increment('on', 1)),
  when(frequency(120), emit('p', ref('on'))),
  when(frequency(60), emit('c')), when(frequency(10), emit('a'))))
for (const hz of [60,120]) {
  const r = compileWorlds({version:1, definitions:[{id:'arena', game:g, clock:{hz}}]}).create()
  let h = r.instantiate('arena','A')
  const trace = []
  const watch = () => r.subscribe(h, ({output:o}) =>
    trace.push([o.name, Math.round(o.time*1e6), o.value]))
  watch()
  r.start(h)
  r.advance(.01)
  r.post(h,'press')
  r.pause(h)
  r.advance(1)
  const saved = r.snapshot(h)
  console.log(hz, saved.clock.elapsed, saved.simulation.tick, saved.inbox.length, trace.length)
  h = r.restore(JSON.parse(JSON.stringify(saved)), 'A', h)
  watch()
  r.resume(h)
  r.advance(.006667)
  console.log('first', trace.filter(x=>x[0]==='p'))
  r.advance(.083333, 'virtual', {maxSteps:1})
  console.log('cap', r.inspect(h).steps, trace.length)
  r.advance(0)
  console.log('end', trace.map(x=>x[0]).join(''), r.read(h,ref('Actor','on')))
  r.close()
}
```

```text
60 10000 0 1 0
first [ [ 'p', 8333, 1 ], [ 'p', 16667, 1 ] ]
cap 2 6
end ppcppcppcppcppcppca 1
120 10000 8333 1 1
first [ [ 'p', 8333, 0 ], [ 'p', 16667, 1 ] ]
cap 3 4
end ppcppcppcppcppcppca 1
```

<a id="W2"></a>

## W2 · 종료 사건, 관찰자 재진입과 스텝 실패

33,333 µs의 종료를 세 방법으로 흉내 낸다. during은 알림 안에서 정지를 요청한다. after는 두 스텝에서 돌아온 뒤 정지한다. fault는 같은 시각에 실패시킨다. 출력 목록, 확정한 스텝 수, 상태, advance 오류와 진단을 비교한다.

```js
import { game, entity, when, emit, frequency, at, seconds, fail }
  from './packages/engine/src/composition/index.ts'
import { compileWorlds } from './packages/engine/src/worlds/index.ts'
for (const mode of ['during','after','fault']) {
  const g = game(entity('Actor', when(frequency(120), emit('p')),
    when(frequency(60), emit('c')), when(frequency(10), emit('a')),
    when(at(seconds(.033333)), mode==='fault' ? fail('end') : emit('end'))))
  const r = compileWorlds({version:1, definitions:[{id:'arena',game:g,clock:{hz:60}}]}).create()
  const h = r.instantiate('arena','A'), t = []
  r.subscribe(h, ({output:o}) => {
    t.push(o.name)
    if (o.name==='end' && mode==='during') r.stop(h)
  })
  r.start(h)
  const errors = r.advance(.1, 'virtual', mode==='after' ? {maxSteps:2} : {})
  if (mode==='after') r.stop(h)
  const s = r.inspect(h)
  console.log(mode, t.join(''), s.steps, s.status, errors.map(x=>x.code),
    r.diagnostics().map(x=>[x.code,x.cause?.code]))
  r.close()
}
```

```text
during ppcppcendppcppcppcppca 6 running [] [ [ 'world.observer', 'world.busy' ] ]
after ppcppcend 2 stopped [] []
fault ppcppc 1 failed [ 'end' ] [ [ 'end', undefined ] ]
```

<a id="W3"></a>

## W3 · 같은 시각의 순서와 주기 허용 범위

규칙의 선언 순서만 뒤집어 100 ms에 발생한 출력을 읽는다. 마지막 줄은 각각 1,001 Hz 규칙과 월드의 컴파일 결과다.

```js
import { game, entity, when, emit, frequency, compileGame, compileGameResult }
  from './packages/engine/src/composition/index.ts'
import { compileWorldsResult } from './packages/engine/src/worlds/index.ts'
for (const rates of [[120,60,10],[10,60,120]]) {
  const last = []
  const plan = compileGame(game(entity('Actor',
    ...rates.map(hz => when(frequency(hz), emit('x',hz))))))
  plan.create({onEmit:o=>{ if (o.time===.1) last.push(o.value) }}).advanceTo(.1)
  console.log(last)
}
const rule = compileGameResult(game(entity('X', when(frequency(1001), emit('x')))))
const world = compileWorldsResult({version:1, definitions:[
  {id:'W', game:game(entity('X')), clock:{hz:1001}}]})
console.log(rule.ok || rule.error.code, world.ok || world.error.code)
```

```text
[ 120, 60, 10 ]
[ 10, 60, 120 ]
schedule.frequency true
```

<a id="V1"></a>

## V1 · 값 읽기, 강제 재평가, 계산과 통지 실패

두 소비자를 같은 세션에 대한 두 번의 호출로 모사한다. 각 행은 동작, 현재 값, 누적 평가 횟수, 첫 구독자의 누적 알림 수다. 마지막에는 두 번째 구독자가 의도적으로 예외를 낸다.

```js
import { z } from 'zod'
import { inputs, compile, math } from './packages/engine/src/operation/index.ts'
const schema = { wet: z.number() }
const plan = compile(math.squareRoot(inputs(schema).wet), { inputs:schema }).value
let wet = 4, notices = 0
const s = plan.open({inputs:{wet:()=>wet}}).value
s.subscribe(()=>notices++)
const row = label => console.log(label, s.read(), s.statistics().evaluations, notices)
row('open')
s.read(); s.read(); row('views A+B')
s.refresh(); row('same')
wet = 9
s.refresh(); s.refresh(); row('A+B refresh')
wet = -1
row(s.refresh().error.code)
s.subscribe(()=>{throw Error('observer')})
wet = 16
try { s.refresh() } catch (e) { row(e.message) }
s.dispose()
```

```text
open 2 1 0
views A+B 2 1 0
same 2 2 0
A+B refresh 3 4 1
math.negativeRoot 3 5 1
observer 4 6 2
```

<a id="V2"></a>

## V2 · 표가 바뀌었지만 합계가 같은 경우

증분 세션에서 합계를 13으로 유지한 채 두 행을 수정한 다음 합계를 16으로 바꾼다. 열은 실행 방식, 표 판 번호, 합계, 알림 수와 전체 평가 횟수다.

```js
import { z } from 'zod'
import { rows } from './packages/engine/src/composition/index.ts'
import { inputs, compile, collection, field } from './packages/engine/src/operation/index.ts'
const schema = { ships: z.array(z.object({id:z.string(), hp:z.number()})) }
const t = rows.track([{id:'a',hp:4},{id:'b',hp:9}])
const plan = compile(collection.sum(inputs(schema).ships, field('hp')), {inputs:schema}).value
const s = plan.open({inputs:{ships:t}}).value
let n = 0
s.subscribe(()=>n++)
const log = () => console.log(s.mode.kind,t.revision,s.read(),n,s.statistics().evaluations)
log()
t.commit([{id:'a',patch:{hp:5}}, {id:'b',patch:{hp:8}}])
log()
t.commit([{id:'a',patch:{hp:8}}])
log()
s.dispose()
t.dispose()
```

```text
incremental 0 13 0 0
incremental 1 13 0 0
incremental 2 16 1 0
```

<a id="V3"></a>

## V3 · 격자 결과의 소유권

같은 결과 참조를 두 소비자에게 건넨 상황을 모사한다. 바깥 객체와 내부 배열의 동결 여부, 첫 소비자가 수정한 뒤 다른 소비자가 읽은 값, 새 조회 결과를 출력한다.

```js
import { axis, lattice, space, scalarField, compileField } from './packages/engine/src/field/index.ts'
const valley = space('valley','m')
const grid = lattice(valley,axis(0,1,2),axis(0,1,2))
const plan = compileField(scalarField(grid,'normalized',[0.2,0.4,0.6,0.8],{edge:'clamp',filter:'linear'}))
const sample = () => plan.readMany(valley,Float64Array.of(0.5),Float64Array.of(0.5)).value
const A = sample(), B = A
A.values[0] = 0
console.log(Object.isFrozen(A),Object.isFrozen(A.values),B.values[0],sample().values[0])
```

```text
true false 0 0.5
```

<a id="V4"></a>

## V4 · 같은 집계 계획과 서로 다른 시계 바인딩

Composable Operation v2가 합쳐진 뒤 추가한 실험이다. 같은 필터 위에서 합계와 건수를 계산하는 계획을 두 번 연다. 첫 실행에는 숫자 10, 둘째에는 매번 10을 반환하는 함수를 넣는다. 열은 시계 함수 사용 여부, 계획에서의 증분 가능성, 실제 세션 방식, 시계 함수 호출 수, 갱신 후 결과다.

```js
import { z } from 'zod'
import { rows } from './packages/engine/src/composition/index.ts'
import { collection as c, compare, compile, field, fields, inputs }
  from './packages/engine/src/operation/index.ts'
const schema = {fleet:z.array(z.object({id:z.number(), hp:z.number(), shield:z.number()}))}
const active = c.filter(inputs(schema).fleet,compare.above(field('shield'),0))
const summary = fields({health:c.sum(active,field('hp')), ships:c.count(active)})
const plan = compile(summary,{inputs:schema}).value
for (const live of [false,true]) {
  let reads = 0
  const fleet = rows.track([{id:1,hp:2,shield:1}])
  const tick = live ? () => { reads++; return 10 } : 10
  const s = plan.open({inputs:{fleet},tick}).value
  fleet.commit([{id:1,patch:{hp:5}}])
  console.log(live, plan.explain().incremental.fleet.eligible, s.mode.kind, reads, s.read())
  s.dispose()
  fleet.dispose()
}
```

```text
false true incremental 0 { health: 5, ships: 1 }
true true full 2 { health: 5, ships: 1 }
```

<a id="R1"></a>

## R1 · 스키마 간 재검사와 장치 요구 보존

행과 열 순서는 Document, Feature, Material이다. 각각 같은 파서 반환 객체와 복제본을 세 파서에 넣는다. 뒤쪽 네 행은 컴퓨트가 없는 모의 역량에서 원본, 인스턴스 변경, 정의 변경, 대체 구현 추가 순으로 요구 목록과 선택 결과를 보여 준다. 패스 자체는 컴퓨트를 요구하지 않는다.

```js
import { parseDocument, parseFeature, parseMaterial, material, module, render, parameter, defineFeature,
  withParameters, implementation, extend, compilePlanResult } from './packages/rendering/src/index.ts'
import { bloom } from './packages/rendering/src/features/index.ts'
import { color, image, write, show, webgl } from './packages/rendering/tests/graph-fixtures.ts'
const parse = [parseDocument, parseFeature, parseMaterial]
const inputs = [
  render.define('yard', bloom()), bloom(),
  material('rock', {sets:['opaque'], modules:[
    module('rock.surface', {description:'Rock', code:'', fills:'material.surface'})]}),
]
function check(f, x) {
  try { f(x); return 'ok' } catch(e) { return e.data?.code ?? String(e) }
}
for (const [i, input] of inputs.entries()) {
  const x = parse[i](input)
  console.log(i, parse.map(f => check(f, x)), parse.map(f => check(f, structuredClone(x))))
}
const draw = () => [color('out'), image('make', {writes: [write('out')]}), show('out')]
const def = defineFeature({id:'haze', category:'test', description:'test', needs:['compute'],
  parameters:{amount:parameter.number(1, 'amount')}, build: draw})
for (const f of [def(), withParameters(def(),{amount:2}), withParameters(def,{amount:2})(),
                 extend(def(), implementation('alt',{},...draw()))]) {
  const r = compilePlanResult(render.define('room', f), webgl)
  console.log(f.implementations.map(x => x.needs), r.ok ? r.value.selected[0].implementation : r.error.code)
}
```

```text
0 [ 'ok', 'ok', 'ok' ] [ 'ok', 'render.schema', 'render.schema' ]
1 [ 'ok', 'ok', 'ok' ] [ 'render.schema', 'ok', 'render.schema' ]
2 [ 'ok', 'ok', 'ok' ] [ 'render.schema', 'render.schema', 'ok' ]
[ [ 'compute' ] ] render.unsupported
[ [ 'compute' ] ] render.unsupported
[ undefined ] default
[ undefined, [ 'compute' ] ] alt
```

<a id="R2"></a>

## R2 · 낮 장면을 JSON으로 저장한 뒤 Bloom 수정

원본, 저장한 IR의 매개변수만 고친 결과, 새 옵션으로 다시 전개한 결과를 비교한다. 문서 해시, 기록된 [강도, 단계 수], 컴퓨트 지원·미지원 계획의 [유니폼 강도, 축소 패스 수] 순서다. 별칭 해석에는 examples/rendering/tsconfig.json을 사용한다.

```js
import { render, parseDocument } from './packages/rendering/src/index.ts'
import { bloom } from './packages/rendering/src/features/index.ts'
import { createRecordingDevice } from './packages/rendering/src/device/recording.ts'
import { document } from './examples/rendering/physical/document.ts'
const make = (intensity,levels) => render.define('yard',document,
  render.remove('bloom'),bloom({intensity,levels}))
const old = make(.02,7)
const edited = JSON.parse(JSON.stringify(old))
const params = edited.features.find(f=>f.id==='bloom').parameters
params.intensity.value = .8
params.levels.value = 5
for (const d of [old, parseDocument(edited), make(.8,5)]) {
  const p = d.features.find(f=>f.id==='bloom').parameters
  const plans = [true,false].map(compute => {
    const plan = render.compile(d, createRecordingDevice({compute}).capabilities)
    const apply = plan.passes.find(x=>x.pass.id==='bloom.apply').pass
    return [apply.uniforms.bloom_intensity.value,
      plan.passes.filter(x=>/^bloom\.down\d+$/.test(x.pass.id)).length]
  })
  console.log(render.hash(d), [p.intensity.value,p.levels.value], plans)
}
```

```text
0o1n6pjsti41m8k6r8y9cf [ 0.02, 7 ] [ [ 0.02, 7 ], [ 0.02, 7 ] ]
0ziczeosz1t261ou742d95 [ 0.8, 5 ] [ [ 0.02, 7 ], [ 0.02, 7 ] ]
1594plfinoo1cicpz6c5eo [ 0.8, 5 ] [ [ 0.8, 5 ], [ 0.8, 5 ] ]
```

<a id="R3"></a>

## R3 · 거부된 월드 교체와 두 뷰의 바람 누적

실제 cloudHost의 x 이동량을 측정하기 위해 모의 장치가 기록하는 노출 유니폼에 연결한다. 첫 실험은 3초와 4초 사이에 같은 ID의 잘못된 후보를 주입한다. 둘째 실험은 A의 1초, B의 2초 호출 순서만 바꾸고 A를 3초에 다시 그린다. 각 뷰의 시각은 단조 증가한다.

```js
import { setup, world, uniformsOf } from './packages/rendering/tests/host-kit.ts'
import { cloudHost } from './packages/rendering/src/features/cloud/host.ts'
import { sceneHost } from './packages/rendering/src/host/scene.ts'

const w = (v, revision, ok=true) => world('valley', {revision,
  environment: {'weather.wind':[v,0,0], ...(ok ? {required:1} : {})}})
const drift = work => work('output.encode').map(x => uniformsOf(x).exposure[0])
for (const reject of [false,true]) {
  const scene = sceneHost()
  const exposure = c => c.input('cloud.drift')[0] * c.input('required')
  const {view,work,renderer} = setup({modules:[cloudHost(),
    {...scene,inputs:{...scene.inputs,'camera.exposure':exposure}}]})
  const a = await view({world:w(10,1)})
  a.render({time:3,delta:3})
  if (reject) await a.update({world:w(20,2,false)}).catch(e => console.log(e.data.code))
  a.render({time:4,delta:1})
  console.log('reject',reject,drift(work))
  renderer.dispose()
}
for (const nextWind of [2,4]) for (const order of ['AB','BA']) {
  const scene = sceneHost()
  const inputs = {...scene.inputs, 'camera.exposure':c => c.input('cloud.drift')[0]}
  const {view,work,renderer} = setup({modules:[cloudHost(), {...scene,inputs}]})
  const views = {A:await view({id:'A',world:w(2,1)}), B:await view({id:'B',world:w(2,1)})}
  for (const id of order) {
    const time = id==='A' ? 1 : 2
    views[id].render({time,delta:time})
  }
  await views.A.update({world:w(nextWind,2)})
  views.A.render({time:3,delta:2})
  console.log(nextWind,order,drift(work))
  renderer.dispose()
}
```

```text
reject false [ 30, 40 ]
render.missingInput
reject true [ 30, 10 ]
2 AB [ 2, 4, 6 ]
2 BA [ 4, 2, 6 ]
4 AB [ 2, 4, 8 ]
4 BA [ 4, 2, 10 ]
```

<a id="R4"></a>

## R4 · 같은 시각에 공유 주기를 진행하는 두 뷰

작은 그래프에서 텍스처 수명을 명시적으로 world로 정한다. 기본 대기 기능과 달리 보간은 끄고 두 뷰가 공유하는 출력 하나만 둔다. 뷰 수, 시간(초), 누적 그리기 횟수, 각 뷰가 읽은 텍스처를 기록한다. 텍스처 이름은 이 모의 장치에서 할당한 값이다.

```js
import { setup, output } from './packages/rendering/tests/host-kit.ts'
import { render, feature, texture, pass, write, cycle, update, extent, lifetime }
  from './packages/rendering/src/index.ts'
const document = render.define('clouds',feature('sky',{category:'test', description:'Test.'},
  cycle('sky.make',{update:update.frequency(8), parts:4}),
  texture('sky.color',{format:'rgba16float',size:extent.fixed(16,16),
    lifetime:lifetime.persistent('world')}),
  pass.image('sky.draw',{cycle:'sky.make',writes:[write('sky.color',{as:'color'})],
    program:'fn kernel(id: vec3u) -> Out { return Out(vec4f(1.0)); }'})),output('sky.color'))
for (const views of [1,2]) {
  const {view,work,renderer} = setup()
  const list = []
  for (let i=0; i<views; i++) list.push(await view({id:'view'+i,document,cycleBudget:1}))
  for (const t of [0,.125,.14,.16,.175]) {
    for (const v of list) v.render({time:t,delta:1/60})
    console.log(views,t,work('sky.draw').length,work('output.encode').slice(-views).map(w =>
      (w.bindings ?? w.batches[0].bindings).find(b=>b.name==='source').texture))
  }
  renderer.dispose()
}
```

```text
1 0 1 [ 'sky.color#3' ]
1 0.125 2 [ 'sky.color#3' ]
1 0.14 3 [ 'sky.color#3' ]
1 0.16 4 [ 'sky.color#3' ]
1 0.175 5 [ 'sky.color#2' ]
2 0 1 [ 'sky.color#3', 'sky.color#3' ]
2 0.125 3 [ 'sky.color#3', 'sky.color#3' ]
2 0.14 5 [ 'sky.color#3', 'sky.color#2' ]
2 0.16 5 [ 'sky.color#2', 'sky.color#2' ]
2 0.175 5 [ 'sky.color#2', 'sky.color#2' ]
```

<a id="R5"></a>

## R5 · 크기 변경에 따른 재계획과 제출 실패 후 재시도

너비, 실패 주입 여부, time 읽기 수, 누적 제출 수, 마지막 채택 프레임, 업로드가 호출된 프레임 목록이다. 이 기준 코드의 view.ts에서 time은 491행과 542행에서 각각 한 번, 514행에서 계획마다 한 번 읽힌다. 따라서 이 경로에서만 읽기 수에서 2를 빼 계획 횟수를 추론한다. 코드 변경 뒤에는 호출 위치를 다시 확인한다.

```js
import { setup } from './packages/rendering/tests/host-kit.ts'
import { sceneHost } from './packages/rendering/src/host/scene.ts'
const scene = sceneHost(), runs = []
const upload = c => { runs.push(c.frame); scene.operations['scene.upload'](c) }
const { device, view, all, renderer } = setup({modules:[
  {...scene, operations:{...scene.operations,'scene.upload':upload}}]})
const v = await view()
let fail = false
const begin = device.begin.bind(device)
device.begin = n => {
  const e = begin(n)
  return {...e, submit() { if (fail) throw Error('injected'); e.submit() }}
}
for (const [size,bad,t] of [[64,false,0],[128,false,1],[128,true,2],[128,false,2]]) {
  await v.update({size:[size,32]})
  fail = bad
  let timeReads = 0
  try { v.render({get time() { timeReads++; return t }, delta:1}) }
  catch (e) { if (!bad || e.message!=='injected') throw e; console.log(e.message) }
  console.log(size, bad, timeReads, all('submit').length, v.inspect().frame, runs)
}
renderer.dispose()
```

```text
64 false 3 1 0 [ 0 ]
128 false 4 2 1 [ 0, 1 ]
injected
128 true 3 2 1 [ 0, 1, 2 ]
128 false 3 3 2 [ 0, 1, 2, 2 ]
```
