# 위치에서 높이와 기온 읽기

`everlight-engine/field`의 `sample`은 위치에서 값을 읽는 [단위 식](../language/units.ko.md)을 만든다. 지면과 대기는 다른 값을 담지만 같은 방법으로 조회할 수 있다. 아래 예제는 가로 3개, 세로 2개의 관측값으로 직사각형을 채운다.

```js
import assert from 'node:assert/strict'
import { axis, lattice, point, sample, scalarField, space } from 'everlight-engine/field'
import { celsius, convert, difference, kelvin, measureResult, quantity } from 'everlight-engine/units'

const ridge = space('Ridge', 'm')
const stations = lattice(ridge, axis(-10, 10, 3), axis(0, 4, 2))
const ground = scalarField(stations, 'm', [100, 120, 140, 140, 160, 180])
const air = scalarField(stations, 'degC', [-10, -5, 0, -2, 3, 8])
const here = point(ridge, 5, 2)

const above = difference(quantity('m', 152), sample(ground, here))
const outside = sample(air, here)
assert.deepEqual(measureResult(above).value, quantity('m', 2))
assert.deepEqual(measureResult(outside).value, celsius(1.5))
const copy = JSON.parse(JSON.stringify(convert(outside, 'K')))
assert.deepEqual(measureResult(copy).value, kelvin(274.65))
```

`space`에는 좌표계 이름과 수평 길이 단위(`m`, `cm`, `km`)를 쓴다. `point`의 첫 수는 X이고 둘째 수는 Z다. 위치와 격자의 이름·단위는 모두 같아야 한다. TypeScript는 리터럴로 선언한 두 공간이 다르면 합성을 거부한다. JSON·YAML은 같은 관계를 컴파일 때 검사한다. 격자의 수평 단위는 필드 값의 단위와 독립이다.

## 격자 배치와 경계

`axis(min, max, count)`는 양 끝을 포함하고 일정한 간격을 가진다. 각 축은 2개 이상의 표본이 필요하다. 배열은 가장 작은 Z의 행부터 X가 증가하는 순으로 채운다. 첫 예의 좌표 (10, 0)에서 지면은 140 m이고 기온은 0 °C다. 인라인 선언 하나에 최대 65,536개를 담는다. 같은 큰 선언을 여러 번 포함하면 전체 문서의 크기 제한도 적용된다.

| 선택 | 값과 동작 |
| --- | --- |
| `filter` | 기본값인 `linear`는 네 꼭짓점으로 쌍선형 보간한다. `nearest`는 같은 거리에서 큰 인덱스를 선택한다. `monotone`은 X와 Z 순으로 단조 3차 보간하며 끝에서 마지막 표본을 반복한다. |
| `edge` | 기본값인 `reject`는 영역 바깥에서 `field.outside`를 돌려준다. `clamp`는 각 좌표를 해당 축의 가장 가까운 경계까지 제한한다. |

여러 위치를 검사할 때는 `compileFieldResult`로 한 번 준비한다. 원본 선언의 사본과 수치 배열은 실행 계획에 속한다. 반환하는 `bounds`는 모든 표본의 최솟값과 최댓값이라서 일정한 필드에서는 두 값이 같을 수 있다.

```js
import assert from 'node:assert/strict'
import { axis, compileFieldResult, lattice, point, scalarField, space } from 'everlight-engine/field'

const site = space('Site', 'm')
const tiles = lattice(site, axis(0, 2, 2), axis(0, 4, 2))
const plan = compileFieldResult(scalarField(tiles, 'm', [10, 15, 25, 35], { filter: 'nearest' }))
assert.ok(plan.ok)
assert.equal(plan.value.read(point(site, 1, 2)).value.value, 35)
const outside = plan.value.read(point(site, 1, -1))
assert.equal(outside.error.code, 'field.outside')
assert.deepEqual(outside.error.path, ['z'])
```

## 제작 파일과 진단

아래 문서를 `station.measure.yaml`로 저장해 `everlight-inspect station.measure.yaml`로 검사하면 기온 1.5 °C가 나온다. `--ir`은 원래 식을 돌려준다. `field` 안의 값만 별도 문서로 저장하면 검사기는 표본 배열 대신 좌표계, 축, 보간 방식, 경계 정책과 값의 범위를 보여 준다.

```yaml
kind: sample
field:
  kind: scalarField
  version: 1
  lattice:
    space: {id: Ridge, unit: m}
    x: {min: -10, max: 10, count: 3}
    z: {min: 0, max: 4, count: 2}
  unit: degC
  values: [-10, -5, 0, -2, 3, 8]
  filter: linear
  edge: reject
at:
  space: {id: Ridge, unit: m}
  x: 5
  z: 2
```

[필드 스키마](../../schemas/field.schema.json)와 [계산식 스키마](../../schemas/measure.schema.json)는 각각 `everlight-inspect --schema=field`와 `--schema=measure`로 읽을 수 있다. 배열 길이가 격자 크기와 다르면 `field.shape`, 축이 뒤집히면 `field.axis`, 인접한 점을 수치로 구별할 수 없으면 `field.resolution`이다. 위치의 이름이 다르면 `field.space`, 길이 단위가 다르면 `unit.mismatch`가 발생한다. 위의 네 번째 기온을 −300으로 바꾸면 `unit.absoluteZero`가 `field.values[3]`을 가리킨다.

## 많은 위치를 한 번에 읽기

`readMany`는 한 좌표계의 X와 Z를 별도 배열로 받는다. 두 배열은 같은 길이의 `Float32Array` 또는 `Float64Array`여야 한다. 반환하는 `values`는 호출자가 소유하는 새 `Float64Array`다. 원래 열을 순서대로 읽으므로 결과의 인덱스가 입력의 인덱스와 일치한다.

```js
import assert from 'node:assert/strict'
import { axis, compileField, lattice, scalarField, space } from 'everlight-engine/field'

const ridge = space('Ridge', 'm')
const sites = lattice(ridge, axis(-10, 10, 3), axis(0, 4, 2))
const air = compileField(scalarField(sites, 'degC', [-10, -5, 0, -2, 3, 8]))
const x = Float64Array.of(-10, 5, 10)
const z = Float32Array.of(0, 2, 4)
const readings = air.readMany(ridge, x, z)
assert.ok(readings.ok)
assert.equal(readings.value.unit, 'degC')
assert.deepEqual([...readings.value.values], [-10, 1.5, 8])
z[2] = 5
assert.deepEqual(air.readMany(ridge, x, z).error.path, ['z', 2])
```

잘못된 위치가 있으면 부분 결과를 폐기한다. 앞에서부터 첫 오류의 축과 인덱스를 보고하고 입력 배열을 그대로 보존한다. 두 열 길이가 다르면 `field.length`, 공유 메모리나 이미 이전한 버퍼를 넘기면 `field.buffer`, 유한수가 아닌 좌표는 `math.nonFinite`다. 검사 도중에 다른 작업자가 값을 바꿀 수 있는 공유 메모리는 로컬 배열로 복사한 후 넘긴다.

## 고도 자료의 일부를 보관하기

`elevationPatch`는 `decodeElevation`으로 연 중앙 표고 자료의 원하는 구역을 [공간 필드](../../schemas/field.schema.json)로 추출한다. 위치는 X·Z축이 각각 −16,000~16,000 m인 원래 좌표계를 사용하고 이름은 자료의 `id`를 따른다. 표본은 미터 단위의 원래 높이다. 침식과 세부 지형 등 월드에서 더한 변형은 포함하지 않는다.

```js
import assert from 'node:assert/strict'
import { compileField, elevationPatch, point, sample } from 'everlight-engine/field'
import { measureResult, quantity } from 'everlight-engine/units'

const survey = {
  id: 'Pass',
  side: 5,
  heights: Float32Array.from({length: 25}, (_, i) => 300 + i)
}
const patch = elevationPatch(survey, { column: 1, row: 1, columns: 3, rows: 3 })
assert.ok(patch.ok)
const field = compileField(JSON.parse(JSON.stringify(patch.value)))
const center = point(field.lattice.space, 0, 0)
assert.deepEqual(measureResult(sample(patch.value, center)).value, quantity('m', 312))
assert.equal(field.lattice.x.min, -8000)
assert.equal(field.read(point(center.space, -8100, 0)).error.code, 'field.outside')
```

`column`과 `row`는 첫 표본의 인덱스이며 0부터 센다. `columns`와 `rows`는 각 축의 표본 수다. 예를 들어 인접한 두 구역의 경계 표본을 공유하려면 다음 시작 열은 `column + columns - 1`로 계산한다.

- `ir.lattice`는 원래 격자다. `ir.window`는 그 안의 선택 영역이고 `plan.lattice`는 실제 조회할 수 있는 좌표와 표본 수다. 소수 좌표를 원래 격자에서 계산한 뒤 배열의 주소만 바꾼다.
- `padding: 1`이면 3차 보간에 필요한 이웃을 상하좌우 한 칸씩 더 저장한다. 전체 지형 경계에서는 끝 값을 반복한다. 이웃을 포함한 `(columns + 2) × (rows + 2)`가 65,536 이하여야 한다. 여백은 조회 가능 범위와 `bounds`에서 제외한다.
- `window`와 `padding`은 `scalarField`의 마지막 인자로도 지정할 수 있다. 이때 `values`는 선택한 영역과 여백만 담고 X가 먼저 증가한다. `window`가 없으면 전체 격자, `padding`이 없으면 여백 0칸이다. 구역이 범위를 벗어나면 `field.window`가 문제 항목을 가리킨다.

저장소의 `npm run test:field:survey`는 고도 자료 6개를 열어 원본 16비트 정수에서 계산한 꼭짓점과 기존 `readElevation`의 보간값을 따로 검증한다. 이어 지면보다 2 m 위에서 수직 운동을 시작하고 중간 저장·복원 결과를 대조한다. 이 검사는 물체가 1초 뒤 예상 높이에 있는지 확인한다. 접촉이나 착지 판정은 따로 실행해야 한다.

## 움직이는 위치에서 읽기

게임의 `sampleAt`은 `coordinates` 안의 두 식을 평가한 뒤 필드 단위로 표현한 수치를 반환한다. `point`를 넘기면 위치를 고정할 수 있다. 컴파일할 때 격자와 좌표계, 배열을 검사한다. 파생 값으로 선언하면 참조한 좌표가 바뀔 때 계산한다. 스냅샷에는 원본 필드와 두 좌표 식이 남는다.

```js
import assert from 'node:assert/strict'
import { axis, lattice, scalarField, space } from 'everlight-engine/field'
import {
  coordinates, sampleAt, component, derive, game, entity, when, event, set, payload,
  ref, compileGame, restoreGame,
} from 'everlight-engine/composition'

const ridge = space('Ridge', 'm')
const air = scalarField(lattice(ridge, axis(-10, 10, 3), axis(0, 4, 2)),
  'degC', [-10, -5, 0, -2, 3, 8])
const position = coordinates(ridge, ref('x'), ref('z'))
const probe = entity('Probe', component('x', 5), component('z', 2),
  derive('air', sampleAt(air, position)), when(event('move'), set('x', payload())))
const run = compileGame(game(probe)).create()
assert.equal(run.read(ref('Probe','air')), 1.5)
const outside = run.trySend('move', 11)
assert.equal(outside.error.code, 'field.outside')
assert.equal(outside.error.context.committed, false)
assert.equal(run.read(ref('Probe','x')), 5)
const resumed = restoreGame(JSON.parse(JSON.stringify(run.snapshot())))
resumed.send('move', -10)
assert.equal(resumed.read(ref('Probe','air')), -6)
run.dispose()
resumed.dispose()
```

실행 중 실패한 호출 위치는 `path`, 문제가 된 축과 좌표는 `cause.path`와 `cause.context`에서 읽는다. 한 행동에서 여러 값을 함께 바꿀 때는 [`atomic`과 `recover`](../language/algebra.ko.md)를 조합해 영역 밖에서 전부 취소하고 다른 행동을 실행할 수 있다. 수치 식에 직접 좌표를 넣을 때는 선언자가 좌표의 단위를 맞춘다. 단위가 붙은 고정 위치 계산은 `sample`을 사용한다.

두 좌표를 갱신하는 컴포넌트가 서로 다른 단위와 주기를 선언하면 [`lookup`과 신호 변환](../language/signals.ko.md#움직이는-센서에서-기온-읽기)을 쓴다. `npm run test:field:survey`는 지형 여섯 곳의 구역별 원본 높이와 60 Hz 관측값을 대조한다. 각 지형의 중앙 구역을 `.signals.json`과 `.replay.json`으로도 저장한다.

```sh
npm run test:field:survey
npm run game:inspect -- artifacts/field-survey/jungfrau.signals.json --replay=artifacts/field-survey/jungfrau.replay.json --at=4s --verify
```

## 지면 높이와 기울기를 함께 읽기

높이 필드에 주변을 얼마나 넓게 살필지 지정하면 한 지점의 위치와 단위 법선을 함께 얻는다. 다음 경사로는 X 방향으로 4 m 이동할 때 1 m 높아진다. 출력 좌표는 `[x, y, z]` 순서이며 위쪽은 +Y다.

```js
import assert from 'node:assert/strict'
import { space, point, lattice, axis, scalarField, surface, compileSurfaceResult } from 'everlight-engine/field'
import { convert, quantity } from 'everlight-engine/units'

const dock = space('Dock', 'm')
const map = lattice(dock, axis(0, 4, 2), axis(0, 2, 2))
const deck = scalarField(map, 'm', [0, 1, 0, 1])
const ramp = surface(deck, convert(quantity('cm', 10), 'm'))
const plan = compileSurfaceResult(ramp)
if (!plan.ok) assert.fail(JSON.stringify(plan.error))
const hit = plan.value.read(point(dock, 2, 1))
if (!hit.ok) assert.fail(JSON.stringify(hit.error))
assert.deepEqual(hit.value.position, [2, 0.5, 1])
const [x, y, z] = hit.value.normal
assert.ok(Math.abs(x / y + 0.25) < 1e-12 && z === 0)
const path = plan.value.readMany(dock, Float32Array.of(0, 2, 4), Float32Array.of(1, 1, 1))
if (!path.ok) assert.fail(JSON.stringify(path.error))
assert.deepEqual([...path.value.heights], [0, 0.5, 1])
assert.deepEqual([...path.value.normals.slice(3, 6)], hit.value.normal)
console.log(JSON.stringify(ramp))
```

- `surface(field, radius)`는 순수 선언이다. 높이와 반경은 격자 좌표와 같은 길이 단위로 선언한다. 반경은 양수다. `surfaceResult`는 앞선 `elevationPatch` 등에서 발생한 실패를 전파한다. `compileSurfaceResult`는 좌표와 단위를 검증하고 반경 식을 한 번 계산한다.
- 각 축에서 현재 위치 양쪽의 높이 차이를 실제 표본 간 거리로 나눈다. 주변 표본이 영역을 벗어나면 격자 경계까지만 사용한다. 모서리에서도 평면의 기울기를 보존한다. `nearest` 필터에서 양쪽 표본이 같은 칸에 들어오면 그 축의 기울기는 0이다. 반경은 물체의 접촉 범위와 데이터 해상도에 맞춰 정한다.
- 중심점이 영역 밖이면 `reject`는 `field.outside`를 반환한다. `clamp`는 수평 위치를 유지하고 경계의 높이를 연장한다. 바깥으로 향하는 축의 기울기는 0이다. 표본이 너무 가까워 위치를 구별할 수 없거나 기울기가 표현 범위를 벗어나면 `field.resolution`이 해당 축을 가리킨다.
- `readMany`의 `heights[i]`는 i번째 높이다. `normals`의 `3*i`부터 세 값이 같은 지점의 법선이다. 실패 위치에는 축과 0부터 시작하는 행 번호가 함께 담긴다.

위 코드를 실행해 얻은 파일을 `ramp.surface.json`으로 저장한다. `dock.point.yaml`에 아래 좌표를 쓰면 동일한 지점을 CLI로 조회할 수 있다. `--point`는 일반 필드에도 쓸 수 있다.

```yaml
space: {id: Dock, unit: m}
x: 2
z: 1
```

```sh
everlight-inspect ramp.surface.json --point=dock.point.yaml
everlight-inspect ramp.surface.json --ir
everlight-inspect --schema=surface
```

Studio의 `선언 검사`에서 지면을 열면 격자 범위와 보간 방식에 더해 계산한 표본 반경을 확인할 수 있다. 위 예제의 표본 반경은 0.1 m다. `reviewer().validate(file)`과 `reviewer().preview(file)`는 모두 `surface`에 같은 요약을 담는다. 원래 격자의 수치 배열은 응답에 복사하지 않는다. 반경이 0이면 `field.radius`, 높이와 좌표의 길이 단위가 다르면 `unit.mismatch`가 해당 원문을 가리킨다.

필드와 지면의 검사 결과에서 표시할 항목은 [공개 검사 도구](../tools/inspection.ko.md)로 편집할 수 있다. `fieldInspector()`의 좌표계와 격자 행을 `surfaceInspector()`도 사용한다. Studio에서 내보낸 도구를 `everlight-inspect ramp.surface.json --inspector=landing.inspector.json`으로 재사용할 수 있다.
