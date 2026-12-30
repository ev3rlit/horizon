# Procedural Morphing · 단면을 변형하고 연결하기

호스의 입구를 고정한 채 출구를 40 cm 당기고 가운데 반지름을 90%로 줄여 보자. 단면마다 이동량과 굵기의 영향을 따로 정하면 금속 이음쇠의 크기를 유지할 수 있다. [호스](../../../examples/procedural-morphing/hose.ts)와 [파이프 연결부](../../../examples/procedural-morphing/sleeve.ts)는 같은 선언을 다시 열거나 정점 버퍼로 직접 계산하는 두 경로를 보여 준다.

| 하고 싶은 일 | 사용할 함수 | 결과 |
| --- | --- | --- |
| 점마다 영향을 받을 단면과 비율을 정한다 | [morph.sites](#sites) | 원본에 묶인 대응표 |
| 변위 식을 합성한다 | [morph.offset](#offset) | 다음 함수에 넘길 조각 |
| 식을 저장하고 입력만 바꿔 재생한다 | [morph.compile](#compile) | 실행 계획과 독립 세션 |
| 한 자세를 보관하고 가중치로 재생한다 | [morph.capture](#capture) | `deform.morph`의 타깃 |
| 두 테두리 사이에 면을 만든다 | [morph.bridge](#bridge) | 새 표면을 출력하는 조각 |
| 같은 연결부를 자세마다 갱신한다 | [deform.bindBridge](#bind-bridge) | 인덱스, 평가 함수, 원본 기여도 |
| 위치·법선·접선을 함께 갱신한다 | [deform.mapVertices](#map-vertices) | 변형된 표시 버퍼 |

**실행 방법**　각 절의 JavaScript 코드는 독립적으로 실행할 수 있다. 저장소 루트에서 Node.js 24로 아래처럼 실행한다. 예제의 `unwrap`은 성공한 `Result`에서 값을 꺼내고 실패하면 `EngineFault`를 던진다. 복구할 입력은 먼저 `ok`를 검사한다. 동기 예외를 던지는 함수는 `result.attempt`로 감싸 같은 형태로 처리할 수 있다.

```sh
node --import tsx --input-type=module <<'JS'
import { hosePreset } from './examples/procedural-morphing/hose.ts'
import { sleeve } from './examples/procedural-morphing/sleeve.ts'
console.log(hosePreset().bounds.max[0].toFixed(3), sleeve().joint.faceKeys.length)
JS
```

호스의 X 최댓값과 연결부 삼각형 수인 `2.424 64`가 나온다. 아래에서 각 코드를 시험할 때는 `JS` 사이의 내용을 통째로 교체한다. [Live Canvas에서 재생하고 폭을 편집하는 방법](../tools/live-runtime.ko.md#morph)도 참고한다.

<a id="sites"></a>

## morph.sites · 영향받을 점과 단면 정하기
<!-- everlight {"key":"sites","keywords":["morph.sites","stations","axis","단면 대응","마스크","키"],"apiRefs":["@everlight/deformation#morph.sites"],"exampleRefs":["modeling/morph-hose"]} -->

`morph.sites(model, layout)`은 원본 점 키와 단면의 대응을 준비한다. 아래 두 점 중 두 번째 점에만 변위의 절반을 적용한다. 시작과 끝이 겹치면 `morph.correspondence`가 반환된다. 끝점을 옮기고 다시 묶으면 두 점의 가중치는 `0,0.5`가 된다.

```js
import { geometry } from 'everlight-engine/geometry'
import { morph } from '@everlight/deformation'
import { unwrap } from './examples/procedural-morphing/hose.ts'

const rod = geometry.create({ key: 'rod', positions: [[0, 0, 0], [0, 2, 0]] })
const bind = (end) => morph.sites(rod, {
  address: { kind: 'axis', start: [0, 0, 0], end },
  select: { mask: { [rod.pointKeys[1]]: 0.5 } },
})
const failed = bind([0, 0, 0])
if (!failed.ok) console.log(failed.error.code)
const sites = unwrap(bind([0, 2, 0]))
console.log(sites.rows.map((row) => row.weight).join(','))
```

- `model`은 `Geometry` 또는 `{ surface, groups }`다. `select`에는 점 키 목록이나 `part`·`role`·`site` 조건과 `mask`를 준다. 조건을 모두 만족하는 그룹에 속하면 선택된다. 여러 그룹에 속해도 한 번만 적용한다. 마스크가 있으면 생략한 키의 가중치는 0이다.
- `axis`의 길이는 10⁻¹²보다 커야 한다. 기본 이동률은 축에 투영한 위치를 0~1로 제한한 값이고 굵기 영향도는 1이다. 두 끝의 값을 지정하면 그 사이를 선형 보간한다.
- `stations`에서는 각 선택점이 정확히 한 중심에서 `radius` 미만의 거리에 있어야 한다. 겹치는 단면에서는 `keys`와 `byPoint`로 0부터 시작하는 중심 번호를 직접 지정할 수 있다. 두 방식 모두 중심마다 `fields`가 필요하다.
- `fields`는 `carry`와 `wall`을 각각 0~1로 정한 행 목록 또는 두 Operation 문서다. 식은 단면 번호 `k`와 정규화한 위치 `t`로 준비할 때 평가한다. 움직이는 중심은 `{ ...sites, current: centers }`로 같은 개수와 순서를 유지한다. 원본 판·위상·점 순서가 바뀌면 새 원본에서 다시 묶는다.

<a id="offset"></a>

## morph.offset · 직접 호출과 파이프 합성
<!-- everlight {"key":"offset","keywords":["morph.offset","procedural morphing","displacement","partial","pipe","변위 합성"],"apiRefs":["@everlight/deformation#morph.offset","everlight-engine/operation#partial","everlight-engine/operation#pipe","everlight-engine/animation#animationRecipe"],"exampleRefs":["modeling/morph-hose"]} -->

`morph.offset(options, field, surface)`에서 `field`는 한 점의 **변위**를 만드는 순수 식이다. 적용 후 위치는 `현재 위치 + 가중치 × 변위`다. [단면 식](../../../examples/procedural-morphing/span.ts)은 `travel × carry + radial × wall × (width − 1)`을 한 번 계산한다. 두 번째 변형이 첫 번째 결과를 읽어야 할 때는 조각을 차례로 넘긴다.

```js
import * as operation from 'everlight-engine/operation'
import * as animation from 'everlight-engine/animation'
import * as result from 'everlight-engine/result'
import { morph } from '@everlight/deformation'
import { hoseSection, hoseSource, unwrap } from './examples/procedural-morphing/hose.ts'
import { span } from './examples/procedural-morphing/span.ts'

const first = morph.offset(hoseSection, span, { input: 'surface' })
const lift = (id) => operation.partial(
  morph.offset, { ...hoseSection, id, params: {} },
  () => operation.vector.vec3(0, 0.02, 0),
)
const compose = (id) => animation.animationRecipe({ result: operation.pipe(first, lift(id)) })
const duplicate = result.attempt(() => compose(hoseSection.id))
if (!duplicate.ok) console.log(duplicate.error.code)
const plan = unwrap(morph.compile({ ...hoseSource(), ...compose('lift') }))
console.log(plan.source.program.compose.length)
```

같은 `id`로 서로 다른 두 단계를 묶으면 `animation.duplicate`가 발생한다. 두 번째 이름을 `lift`로 바꾸면 호스를 변형한 다음 2 cm 들어 올리는 두 단계가 연결된다. 입력을 직접 받는 `morph.offset(hoseSection, span, surface)`과 `operation.partial(morph.offset, hoseSection, span)(surface)`은 같은 선언을 만든다.

- `options.sites`와 `params`는 입력 또는 앞선 조각의 출력 참조다. `surface`에는 표면 참조나 앞선 조각을 준다. `width`는 양수인 배율이고 `travel`은 같은 좌표계의 XYZ 이동량이다. `points`·`seed`·`tick`·`constructor`·`prototype`은 매개변수 이름으로 쓸 수 없다.
- `field(point, inputs)`는 `position`·`rest`·`radial`·`carry`·`wall`을 읽어 점마다 XYZ 벡터 하나를 반환한다. Operation 연산으로 식을 만들고 프레임마다 바뀌는 값은 입력으로 받는다. 사용자 정의 포트는 외부 상태를 읽지 않는 `query`로 등록하고 재개방할 때 같은 공급자를 연결한다.
- `directions.kind`가 `surface`면 면에서 방향을 갱신한다. 평활 그룹을 줄 때는 코너마다 하나씩 준다. `difference`는 양수 `step`으로 미분을 근사한다. `columns`에는 마스크 적용 전 위치 변환의 미분 벡터 세 개를 계산하는 문서를 준다. 면이 접히면 변위의 크기와 경계 가중치를 먼저 살핀다.

<a id="compile"></a>

## morph.compile · 연결한 계획에서 잘못된 입력 복구하기
<!-- everlight {"key":"compile","keywords":["morph.compile","Animation Source","세션","재생","마지막 성공","sampleMismatch"],"apiRefs":["@everlight/deformation#morph.compile","@everlight/deformation#morph.sites"],"exampleRefs":["modeling/morph-hose","modeling/morph-sleeve"]} -->

`morph.compile(document, provider?)`은 표면과 식의 연결을 검사하고 실행 계획을 돌려준다. [저장된 호스 선언](../../features/procedural-morphing/span.source.json)을 그대로 쓰고 표면만 두 점으로 줄이면 실제로 어디가 움직이는지 쉽게 확인할 수 있다.

```js
import { morph } from '@everlight/deformation'
import { geometry } from 'everlight-engine/geometry'
import { hoseSource, unwrap } from './examples/procedural-morphing/hose.ts'

const saved = JSON.parse(JSON.stringify(hoseSource()))
const plan = unwrap(morph.compile(saved))
const surface = geometry.create({ key: 'probe', positions: [[0, 0, 0], [1, 1, 0]] })
const section = unwrap(morph.sites(surface, {
  address: { kind: 'axis', start: [0, 0, 0], end: [0, 1, 0] },
}))
const session = unwrap(plan.open({}, { surface, section }))
try {
  const frame = (width) => session.evaluate({ travel: [0, 0.4, 0], width })
  const before = unwrap(frame(0.9))
  const failed = frame(0)
  if (!failed.ok) console.log(failed.error.code, failed.error.path.at(-1), session.read() === before)
  console.log(unwrap(frame(1)).values.result.positions[1].join(','))
} finally {
  session.dispose()
}
```

폭 0에서 `schema.invalid width true`가 나온다. `read()`는 마지막 성공 프레임을 유지하고, 폭 1로 다시 평가하면 끝점이 `1,1.4,0`이 된다. 최초 성공 전에는 `read()`가 `undefined`다.

- 기본 공급자는 버전 1의 `animation.source`와 `morph@1`을 사용한다. 표면 단계, `section@1`, `displacement@1`, `ratio`와 시계를 맞춘다. 알 수 없는 라이브러리라면 저장한 판을 확인하고, 별도 연산이나 자산이 있다면 그 선언을 처리할 공급자를 넘긴다.
- `plan.open(assets, bindings)`은 고정 입력을 복사한다. 프레임마다 변하는 값은 `evaluate`로 넘긴다. 창이나 미리보기마다 별도 세션을 열면 한쪽의 실패와 해제가 다른 쪽에 영향을 주지 않는다.
- `session.sample`로 묶은 값끼리는 같은 세션의 가장 최근 표본을 쓴다. `morph.sampleMismatch`가 발생하면 바뀐 값까지 포함해 입력 전체를 다시 묶는다. 해제 후 `operation.closed`가 발생하면 같은 계획에서 새 세션을 연다.

<a id="capture"></a>

## morph.capture · 선택한 한 자세를 타깃으로 보관하기
<!-- everlight {"key":"capture","keywords":["morph.capture","morph target","bind","타깃","포즈 저장"],"apiRefs":["@everlight/deformation#morph.capture","@everlight/deformation#deform.morph"],"exampleRefs":["modeling/morph-hose"]} -->

`morph.capture(key, base, result)`로 추출한 타깃을 `deform.morph`에 주면 기준 표면에서 해당 자세까지의 차이에 가중치를 곱한다. 출구를 0.4 m 옮긴 자세를 절반으로 재생하면 0.2 m 이동한다.

```js
import { deform, morph } from '@everlight/deformation'
import { hose, unwrap } from './examples/procedural-morphing/hose.ts'

const model = hose()
try {
  const base = model.surface
  const pose = model.frame(0.4, 0.9)
  const reversed = { ...pose, winding: pose.winding.map((sign) => -sign) }
  const failed = morph.capture('held', base, reversed)
  if (!failed.ok) console.log(failed.error.code)
  const held = unwrap(morph.capture('held', base, pose))
  const half = deform.morph([held], [0.5], base)
  console.log((half.positions.at(-1)[0] - base.positions.at(-1)[0]).toFixed(2))
} finally {
  model.session.dispose()
}
```

- 비어 있지 않은 이름을 사용한다. 한 번에 재생할 타깃끼리는 이름을 다르게 준다. 두 표면 모두 `bind` 단계이며 공간·원본 키·판·위상과 점·면·코너의 순서가 같아야 한다.
- 예제는 면 방향을 일부러 뒤집어 `morph.captureUnsupported`를 재현한 뒤 원래 표본으로 복구한다. UV, 면 감김, 방향 채널의 유무, 접선의 네 번째 성분은 타깃에 담을 수 없다. 반사가 꼭 필요하면 반사까지 적용한 새 기준에서 자세를 다시 구한다. `animation.stage`이면 스키닝 전에 추출한다.
- 가중치 0은 원본, 1은 기록한 자세다. 회전처럼 중간 경로가 휘어지는 변형은 각도 입력을 바꾸며 식을 다시 평가한다. 양끝 위치를 선형 혼합하면 가운데서 반경이 줄어들 수 있다.

<a id="bridge"></a>

## morph.bridge · 두 테두리를 선언으로 연결하기
<!-- everlight {"key":"bridge","keywords":["morph.bridge","boundary","inset","연결면","파이프"],"apiRefs":["@everlight/deformation#morph.bridge","@everlight/deformation#morph.compile"],"exampleRefs":["modeling/morph-sleeve"]} -->

`morph.bridge(options, lower, upper)`로 같은 자세에서 얻은 두 테두리를 잇는다. `lower`와 `upper`에는 입력 참조나 앞에서 변형한 표면 조각을 넘긴다. 하단 테두리의 점 키 하나를 중복해 대응 오류를 확인한 뒤 올바른 키로 다시 연결한다.

```js
import { morph } from '@everlight/deformation'
import * as animation from 'everlight-engine/animation'
import * as result from 'everlight-engine/result'
import { cap, ring } from './examples/procedural-morphing/sleeve.ts'
import { unwrap } from './examples/procedural-morphing/hose.ts'

const bottom = cap('bottom', ring(0))
const top = cap('top', ring(1))
const edge = (g) => ({ points: [...g.pointKeys], cutFaces: [...g.faceKeys] })
const join = (lowerLoop) => morph.bridge({
  id: 'sleeve', lowerLoop, upperLoop: edge(top), inset: [],
  steps: 4, handles: [1 / 3, 1 / 3], flip: false,
}, { input: 'bottom' }, { input: 'top' })

const bad = edge(bottom)
bad.points[1] = bad.points[0]
const failed = result.attempt(() => join(bad))
if (!failed.ok) console.log(failed.error.code)
const input = { contract: 'surface.bind@1', clock: 'pose' }
const plan = unwrap(morph.compile({
  kind: 'animation.source', version: 1, id: 'pipe', library: 'morph@1',
  inputs: { bottom: { ...input, source: 'bottom' }, top: { ...input, source: 'top' } },
  ...animation.animationRecipe({ joint: join(edge(bottom)) }),
}))
const session = unwrap(plan.open())
try {
  const joint = unwrap(session.evaluate({ bottom, top })).values.joint
  console.log(joint.positions.length, joint.faceKeys.length)
} finally {
  session.dispose()
}
```

- 양쪽의 공간·단계·시계가 맞아야 한다. 각 루프에는 실제 면에 쓰이는 서로 다른 점 키를 둘레 순서대로 3개 이상 지정한다. `cutFaces`에는 제거할 원본 면 키를 중복 없이 담는다. 반환 조각은 새 연결면을 선택한다. 잘라낸 부모 표면이 필요하면 노드의 `lower`·`upper` 출력도 요청한다.
- `inset: []`이면 두 루프의 점 수가 같아야 하며 같은 순번끼리 이어진다. 개수가 다르면 아래쪽 점마다 위쪽 표면의 `{ key, factor }` 목록을 하나씩 준다. 각 목록은 비어 있지 않아야 하고 가중치는 음이 아니며 합은 1에서 10⁻⁹ 이내여야 한다.
- `steps`는 1~1024 정수, `handles`는 양 끝 거리 대비 접선 길이 두 개로 각각 0 이상이다. `flip`은 감김과 접선 방향을 함께 뒤집는다. 예제의 `morph.correspondence`는 키 중복을 제거하면 해소된다. 정상 출력은 `40 64`다. 면이 접히면 루프 시작점과 순회 방향을 먼저 맞춘다.

<a id="bind-bridge"></a>

## deform.bindBridge · 고정된 인덱스와 원본 기여도 재사용하기
<!-- everlight {"key":"bind-bridge","keywords":["deform.bindBridge","contributors","원본 추적","기여도","목과 턱"],"apiRefs":["@everlight/deformation#deform.bindBridge"],"exampleRefs":["modeling/morph-sleeve","modeling/giraffe-throat"]} -->

`deform.bindBridge(count, rimCount, steps, handles, flip?)`은 연결 규칙과 인덱스를 한 번 준비한다. 같은 위상을 유지하면서 현재 자세의 위치와 법선만 `evaluate`에 넣는다. [기린의 목과 턱](../../../examples/procedural-modeling/castella/throat.ts)은 머리 쪽에 추가 테두리를 둔다.

```js
import { deform } from '@everlight/deformation'
import * as result from 'everlight-engine/result'
import { ring } from './examples/procedural-morphing/sleeve.ts'

const bridge = deform.bindBridge(8, 0, 4, [1 / 3, 1 / 3])
const lower = ring(0)
const upper = ring(1)
const failed = result.attempt(() => bridge.evaluate(lower, upper.slice(1)))
if (!failed.ok) console.log(failed.error.code)
const surface = bridge.evaluate(lower, upper)
console.log(surface.positions.length / 3, bridge.indices.length / 3)
console.log(bridge.contributors(16).map((c) => c.weight).join(','))
```

- `count`는 3 이상인 정수다. 아래와 위의 `{ point, normal }` 배열에 각각 그 수만큼 표본을 준다. `rimCount`는 별도로 붙일 바깥 테두리의 점 수다. 없으면 0, 있으면 `evaluate(lower, upper, rim)`의 세 번째 배열 길이와 일치시킨다. `steps`는 1~1024 정수, `handles`는 음이 아닌 유한수 두 개이며 `flip`의 기본값은 `false`다.
- 위쪽 표본이 7개면 `morph.correspondence`가 발생한다. 8개로 복구하면 `40 64`가 나온다. 분할 수나 점 수를 바꾸면 인덱스도 다시 만든다.
- `contributors`에는 **정점 번호**를 넣는다. 삼각형 번호와 코너 번호를 알고 있다면 `bridge.indices[3 * triangle + corner]`로 변환한다. 가운데 16번 정점의 양쪽 위치 가중치는 `0.5,0.5`다. `handle`은 별도의 부호 있는 접선 계수이므로 위치 가중치에 더하지 않는다.

<a id="map-vertices"></a>

## deform.mapVertices · 법선과 접선을 보존하며 가운데만 휘기
<!-- everlight {"key":"map-vertices","keywords":["deform.mapVertices","normal","tangent","Float32Array","법선","접선","버퍼 변형"],"apiRefs":["@everlight/deformation#deform.mapVertices"],"exampleRefs":["modeling/morph-sleeve","modeling/giraffe-growth"]} -->

`deform.mapVertices(source, field, step?)`의 `field(x, y, z, index)`는 변형 후 **절대 위치**를 반환한다. 아래 곡선은 양쪽 끝에서 변위와 기울기가 0이다. 가운데 높이 0.5에서만 X 방향으로 최대 0.15 m 이동한다.

```js
import { deform } from '@everlight/deformation'
import * as result from 'everlight-engine/result'
import { ring } from './examples/procedural-morphing/sleeve.ts'

const bridge = deform.bindBridge(8, 0, 4, [1 / 3, 1 / 3])
const base = bridge.evaluate(ring(0), ring(1))
const failed = result.attempt(() => deform.mapVertices(base, (x, y, z) => [0, y, z]))
if (!failed.ok) console.log(failed.error.code)
const bent = deform.mapVertices(base, (x, y, z) => [
  x + 0.15 * 16 * y ** 2 * (1 - y) ** 2, y, z,
])
const i = 3 * 16
console.log(base.positions[i], bent.positions[i].toFixed(2))
```

- `source`의 위치와 법선은 정점당 XYZ 3개, 선택적인 접선은 XYZW 4개를 담은 `Float32Array`다. 접선 W는 ±1이다. 방향 벡터는 길이가 0이 되지 않게 한다. 출력은 새 위치·방향 버퍼를 쓰고 나머지 속성은 유지한다.
- 각 점에서 원래 위치와 세 축으로 조금씩 옮긴 위치까지 총 네 번 호출한다. `index`는 같으므로 부위 선택에 쓸 수 있다. 난수나 매 호출마다 달라지는 상태를 읽으면 방향 계산이 어긋난다. `step`은 유한한 양수이며 기본값은 로컬 단위 10⁻⁵다.
- X축을 완전히 눌러 없애면 `animation.singular`가 발생한다. 원본의 X를 유지하고 휨만 더하면 `1 1.15`가 나온다. 음의 축척으로 방향이 뒤집히면 `morph.fold`가 발생한다. 반사는 감김을 함께 바꿀 수 있는 표면 연산에서 처리한다. [기린 성장](../../../examples/procedural-modeling/castella/growth.ts)에서는 [공통 단면 식](../../../examples/procedural-morphing/span.ts)의 변위를 원래 위치에 더한다.

## CLI로 함수에서 예제까지 따라가기

```sh
node --import tsx packages/cli/src/main.ts describe api '@everlight/deformation#morph.offset' --json
node --import tsx packages/cli/src/main.ts find example --api '@everlight/deformation#morph.offset' --json
node --import tsx packages/cli/src/main.ts describe example modeling/morph-hose --read-only --json
node --import tsx packages/cli/src/main.ts describe guide 'presentation/morphing#offset' --json
```

`examples`에는 소스에서 가져온 짧은 호출이, `exampleRefs`에는 호출까지 추적한 예제 ID가 들어간다. `guideRefs`로 위 각 절을 열 수 있다. `candidate`는 정적으로 찾은 호출 경로다. 실제 수치와 복구 동작은 [모핑 시험](../../../tests/motion-procedural.test.ts)과 [가이드 실행 시험](../../../tests/api-guide-morphing.test.ts)에서 확인한다.

```sh
node --import tsx --test tests/motion-procedural.test.ts tests/api-guide-morphing.test.ts
```
