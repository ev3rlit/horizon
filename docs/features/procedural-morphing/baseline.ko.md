# Procedural Morphing · 기존 엔진으로 확인한 범위

[기획안](proposal.ko.md) · [01 전체 시스템 분석과 추가 검산](analysis.ko.md#run) · [02 통합 설계와 검산](contract.ko.md#witness) · [단계별 개발 계획](development.ko.md) · [모드별 프롬프트](prompt.ko.md)

2026-12-30, 로컬 `main`의 HEAD `038106814c13`, Node.js 24.18.0, Prettier 3.10.2. 저장소 루트에서 실행했다. 다른 작업의 미커밋 변경이 있는 작업본으로 [함수 전개](../../../packages/engine/src/composition/functional.ts)와 [Operation 정규화](../../../packages/engine/src/operation/normal.ts)도 수정된 상태였다. 아래 검산은 현행 소스에서의 동작만 다룬다. 계획된 API, 발행 패키지, 처리 시간, 화면 품질은 검증 범위 밖이다.

<a id="delta"></a>

## 순서를 바꾸거나 끝 모양만 저장하면 무엇이 달라지는가

[형상 변형](../../../packages/deformation/src/index.ts)과 [타깃 모핑](../../../packages/deformation/src/morph.ts)을 한 삼각형에 적용한다. 길이 방향은 Y축이다. `deform.taper(1, -0.1, g)`의 두 번째 값은 축 좌표에 곱하는 기울기다. [`operation.modifier.taper(g, endScale)`](../../../packages/engine/src/operation/modifier.ts)는 경계 상자의 중심과 높이 구간을 사용한다. 매개변수를 그대로 옮길 수 없다.


```sh
node --import tsx --input-type=module <<'NODE'
import assert from 'node:assert/strict'
import * as operation from 'everlight-engine/operation'
import { geometry } from 'everlight-engine/geometry'
import { deform, morph } from '@everlight/deformation'

const rest = geometry.create({
  key: 'strip',
  positions: [[0, 0, 0], [1, 1, 0], [0, 2, 0]],
  pointKeys: ['root', 'side', 'tip'],
  corners: [0, 1, 2],
})
const lengthen = operation.partial(deform.stretch, 1, 1.5)
const narrow = operation.partial(deform.taper, 1, -0.1)
const forward = operation.pipe(rest, lengthen, narrow)
const reverse = operation.pipe(rest, narrow, lengthen)
assert.deepEqual(forward.positions[1], [0.85, 1.5, 0])
assert.deepEqual(reverse.positions[1], [0.9, 1.5, 0])

const widen = factor => deform.stretch(0, factor, rest)
const double = morph.target('double', rest, morph.delta(rest, widen(2)))
const triple = morph.target('triple', rest, morph.delta(rest, widen(3)))
assert.equal(deform.morph([double, triple], [1, 1], rest).positions[1][0], 4)
assert.equal(deform.stretch(0, 3, widen(2)).positions[1][0], 6)

const target = morph.target('form', rest, morph.delta(rest, forward))
const local = morph.mask({ root: 0, side: 0.5, tip: 1 }, target)
const at = t => deform.morph([local], [t], rest).positions
assert.deepEqual(at(0.5)[1], [0.9625, 1.125, 0])
assert.deepEqual(at(1)[2], [0, 3, 0])
assert.deepEqual(at(0), rest.positions)

const twist = t => deform.twist(1, Math.PI * t, rest)
const end = morph.target('turn', rest, morph.delta(rest, twist(1)))
const radius = g => Math.hypot(g.positions[1][0], g.positions[1][2])
assert.ok(Math.abs(radius(twist(0.5)) - 1) < 1e-12)
assert.ok(radius(deform.morph([end], [0.5], rest)) < 1e-12)
console.log('order, mask, rewind, twist OK')
NODE
```

| 관찰 | 실행 결과 | 설계에 주는 제약 |
| --- | --- | --- |
| 옆점을 늘리고 가늘게 만들기 | 늘린 뒤 가늘게 만들면 X는 0.85, 역순은 0.9 | 순차 합성의 작성 순서를 보존한다. |
| X를 각각 2배·3배로 바꾸는 두 변형 | 원본 1에 변위 1과 2를 더하면 4, 순서대로 배율을 곱하면 6 | 같은 표본을 읽는 두 갈래와 직전 결과를 읽는 두 단계를 구분한다. |
| 옆점에 마스크 0.5, 전체 강도 0.5 | [0.9625, 1.125, 0] | 한 점의 영향도와 전체 강도를 곱한다. 매번 기준 형상에서 읽어 0으로 복원한다. |
| 반 바퀴 비틀기의 중간 | 각도를 절반으로 평가하면 반지름 1, 끝점 사이 직선 보간은 10⁻¹² 미만 | 끝 표본을 타깃으로 저장해도 중간 궤적은 사라진다. 대체 실행은 중간 모양의 오차까지 확인해야 한다. |

<a id="operation"></a>

## 직선 구간은 이미 선언으로 합성할 수 있다

한쪽 표면의 네 점에서 첫 가중치는 Y축 이동, 둘째는 X축 변위에 쓴다. 두 점이 같은 양만큼 이동하면 그 사이 길이가 유지된다. `move`와 `add`는 여기서 만든 작성 함수다. [`operation.collection.map`](../../../packages/engine/src/operation/collection.ts)이 작성 중 식을 전개하고, [`operation.modifier.deform`](../../../packages/engine/src/operation/modifier.ts)이 계산한 변위를 적용한다.


```sh
node --import tsx --input-type=module <<'NODE'
import assert from 'node:assert/strict'
import { z } from 'zod'
import * as operation from 'everlight-engine/operation'
import { geometry } from 'everlight-engine/geometry'

const get = r => {
  assert.ok(r.ok, JSON.stringify(r.error))
  return r.value
}
const strip = geometry.create({
  key: 'sleeve',
  positions: [[0, 0, 0], [1, 1, 0], [1, 2, 0], [1, 3, 0]],
  corners: [0, 1, 2, 0, 2, 3],
})
const inputs = { age: z.number(), width: z.number().positive() }
const { age, width } = operation.inputs(inputs)
const rise = operation.math.multiply(0.4, operation.math.smoothstep(0.14, 1, age))
const inset = operation.math.interpolate(
  0,
  operation.math.subtract(width, 1),
  operation.math.smoothstep(0.08, 0.95, age),
)
const weights = operation.list(
  operation.vector.vec2(0, 0), operation.vector.vec2(0.5, 1),
  operation.vector.vec2(1, 0), operation.vector.vec2(1, 0),
)
const move = (weight, vector) => row => operation.vector.scale(vector, weight(row))
const add = (a, b) => row => operation.vector.add(a(row), b(row))
const extend = move(operation.vector.x, operation.vector.vec3(0, rise, 0))
const narrow = move(operation.vector.y, operation.vector.vec3(inset, 0, 0))
const offsets = add(extend, narrow)
const edit = (delta, mesh) =>
  operation.modifier.deform(mesh, operation.collection.map(weights, delta))
const compile = expr => get(operation.compile(expr, { inputs }))
const plan = compile(edit(offsets, strip))
const piped = operation.pipe(strip, operation.partial(edit, offsets))
assert.deepEqual(compile(piped).document, plan.document)
assert.deepEqual(compile(operation.curry(edit)(offsets)(strip)).document, plan.document)

const saved = compile(JSON.parse(JSON.stringify(plan.document)))
let w = 0.76
const live = get(saved.open({ inputs: { age: 1, width: () => w } }))
try {
  const first = live.read()
  assert.deepEqual(first.positions, [[0, 0, 0], [0.76, 1.2, 0], [1, 2.4, 0], [1, 3.4, 0]])
  w = 0
  assert.equal(live.refresh().ok, false)
  assert.equal(live.read(), first)
  w = 1
  assert.deepEqual(get(live.refresh()).positions[1], [1, 1.2, 0])
  w = 0.76
  assert.deepEqual(get(live.refresh()), first)
  assert.deepEqual(get(operation.execute(plan, { inputs: { age: 0, width: 1 } })).positions, strip.positions)
} finally {
  live.dispose()
}
console.log('declaration, reload, edit, recovery OK')
NODE
```

직접 호출, 부분 적용 후 파이프, 커링으로 만든 문서가 같았다. 직렬화한 `plan.document`를 **같은 입력 스키마와 함께** 다시 컴파일했다. 폭 0은 거부되고 마지막 성공 결과를 유지했다. 1로 바꾼 뒤 0.76을 다시 주면 첫 결과와 같았다. 끝의 두 점은 모두 0.4만큼 올라가면서 간격 1을 유지했다.

이 예에서는 점 순서에 맞춰 가중치 네 쌍을 직접 적었다. X축 변위도 원래 X가 1인 한쪽 면에만 맞는다. 다른 해상도, 반대쪽 면, 자세에 따라 휘는 중심선, 여러 메시의 대응을 처리하지 않는다. **일반화할 부분은 점마다 같은 덧셈을 다시 만드는 비용보다, 어떤 기준으로 어떤 점을 따라갈지 작품마다 다시 쓰는 비용이다.**

<a id="cost"></a>

## 기존 기린의 작성량

[성장](../../../examples/procedural-modeling/castella/growth.ts), [얼굴](../../../examples/procedural-modeling/castella/portrait.ts), [목과 머리의 연결](../../../examples/procedural-modeling/castella/throat.ts)을 파일 단위로 센다. 저장소 포매터를 거쳐 빈 줄과 줄 시작 공백 뒤 `//`인 줄만 제외한다. 줄 사이에 LF 하나를 넣고 마지막 LF 없이 UTF-8 바이트를 센다.


```sh
node --import tsx --input-type=module <<'NODE'
import { readFileSync } from 'node:fs'
import { format, resolveConfig } from 'prettier'

for (const file of ['growth.ts', 'portrait.ts', 'throat.ts']) {
  const path = 'examples/procedural-modeling/castella/' + file
  const text = await format(readFileSync(path, 'utf8'), { ...await resolveConfig(path), filepath: path })
  const lines = text.split('\n').filter(line => line.trim() && !line.trimStart().startsWith('//'))
  console.log(file, lines.length, Buffer.byteLength(lines.join('\n')))
}
NODE
```

| 파일 | 행 | 바이트 |
| --- | ---: | ---: |
| growth.ts | 265 | 9,356 |
| portrait.ts | 130 | 4,726 |
| throat.ts | 192 | 7,393 |
| 합계 | 587 | 21,475 |

이 세 파일에는 보행 접지, 얼굴 조형과 경계 재구성도 포함돼 있다. 전부 없앨 수 있는 중복량으로 해석하면 안 된다. [04 비교 규칙](development.ko.md#measure)에 따라 같은 기능을 구현한 파일과 옮긴 코드까지 센다.

<a id="regression"></a>

## 기존 회귀 시험

```sh
node --import tsx --test --test-concurrency=2 \
  tests/operation-modifier.test.ts tests/motion-shape.test.ts \
  tests/progressive-castella-growth.test.ts tests/progressive-castella-neck.test.ts \
  tests/progressive-castella-face.test.ts tests/progressive-castella-throat.test.ts
```

**33개 통과, 실패·건너뜀 0개.** [선언형 수정 10개](../../../tests/operation-modifier.test.ts), [모프와 스키닝 등 10개](../../../tests/motion-shape.test.ts), 기린의 [성장 5개](../../../tests/progressive-castella-growth.test.ts)·[목 2개](../../../tests/progressive-castella-neck.test.ts)·[얼굴 4개](../../../tests/progressive-castella-face.test.ts)·[이음새 2개](../../../tests/progressive-castella-throat.test.ts)다. 기존 시험은 CPU의 계산 결과를 검증한다. [Live Canvas 브라우저 시험](../../../tests/live-runtime/castella-growth.mjs)과 새 통합본의 비교는 이후 단계에서 별도로 수행한다.
