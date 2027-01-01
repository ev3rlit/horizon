# Virtualized Radiance 검산 기록

[첫 리뷰](review.ko.md) · [제안서 원문](proposal.ko.md)

2027-01-01 KST · 저장소 루트, Node.js 22.16.0, 로컬 `main`의 `5d271bee7a3e`와 당시 작업 폴더를 사용했다. 아래 셸 블록은 각각 루트에서 실행할 수 있다. 공개 API를 호출한 결과, 수식과 셰이더 분기의 독립 검산, 저장된 실기 자료의 재확인을 구분한다.

<a id="windows"></a>

## 1. 밝기가 같은 두 건물을 구별하는 관측

한 픽셀 안에 투영 면적이 같은 창 두 개가 있다. 유리 자체는 두 경우 모두 면적 전체를 차지한다. 발광 세기만 왼쪽과 오른쪽에서 바꾼다. 선형 무채색 세 채널에 같은 수를 넣고 첫 채널을 읽는다. 오른쪽을 가리는 물체는 검고, 마지막 열은 왼쪽 창만 비추는 이상적인 단위 반사율 거울을 가정한다.

| 창의 값 | 전체 평균 | 평균 × 가시율 | 오른쪽을 가린 픽셀 | 왼쪽만 비추는 거울 |
| --- | ---: | ---: | ---: | ---: |
| 10, 0 | 5 | 2.5 | 5 | 10 |
| 0, 10 | 5 | 2.5 | 0 | 0 |

[면적 통계](../../../packages/rendering/src/representation/statistics.ts#L106)는 실제 엔진으로 계산했다. 가림과 거울은 검산용 가중치로 직접 계산했다. 가림막이 픽셀의 절반을 차지하므로 분모는 계속 2다. 거울은 그 자체로 왼쪽 창 하나를 선택한 별도 관측이다.

두 번째 검사는 [표준 집계 공급자](../../../packages/rendering/src/representation/providers.ts#L86)의 출력 계약을 [관측 조건](../../../packages/engine/src/observation/match.ts#L51)에 대조한다. 색은 제공한다. 원본 ID를 요구하면 `lost`, 휘도 오차 보증을 요구하면 `unknown`, 다른 방향을 요구하면 `condition`이 나왔다. 피복 오차가 0이어도 휘도 오차에 대한 증거가 되지 않는다. `luminanceAbs`와 0.1은 검사에 넣은 임의의 키와 허용치다.

```sh
node --import tsx --input-type=module <<'JS'
import assert from 'node:assert/strict'
import * as representation from '@everlight/rendering/representation'
import * as observation from 'everlight-engine/observation'

const domain = { basis: 'facade', measure: 'projected', band: 'pixel', direction: [0, 0, 1] }
const windowTile = (id, l) => representation.statistics.estimate(
  { ...domain, id }, [{ weight: 1, coverage: 1, color: [l, l, l] }],
)
const mean = tile => representation.statistics.read(tile).color[0]
const states = [[10, 0], [0, 10]]
const rows = states.map(([left, right]) => {
  const a = windowTile('left', left)
  const b = windowTile('right', right)
  const parent = representation.statistics.combine('facade', [a, b])
  const clear = mean(parent)
  const masked = (mean(a) * 1 + mean(b) * 0) / 2
  const mirror = mean(a)
  return [clear, clear * 0.5, masked, mirror]
})
assert.deepEqual(rows, [[5, 2.5, 5, 10], [5, 2.5, 0, 0]])
console.log(rows)

const program = representation.compile({
  version: 1, subject: 'facade',
  offers: [{ id: 'parent', use: 'statistics.estimate@1', from: 'windows',
    options: { ...domain, id: 'facade' } }],
  demands: [{ id: 'eye', requires: ['color'] }],
}, { windows: {
  provides: ['areaSamples', 'color', 'sourceId'],
  conditions: { ...domain, direction: domain.direction.join(',') },
  bounds: { coverageAbs: { value: 0, proof: 'bound' } },
} }, representation.standard)
const supply = program.offers[0].supply
const reasons = q => observation.match(q, supply).reasons.map(r => r.kind)
assert.deepEqual(reasons({ requires: ['color'] }), [])
assert.deepEqual(reasons({ requires: ['sourceId'] }), ['lost'])
assert.deepEqual(reasons({ requires: ['color'], max: { luminanceAbs: 0.1 } }), ['unknown'])
assert.deepEqual(reasons({ requires: ['color'], conditions: { direction: '1,0,0' } }), ['condition'])
console.log(supply)
JS
```

<a id="covariance"></a>

## 2. 창 네 개의 점등·가림 256가지

네 창은 각각 0 또는 10이고, 각 창 앞의 가시율은 0 또는 1이다. 같은 크기의 창에 대해 16개 점등 배치와 16개 가림 배치를 모두 대조했다. 각 배치를 같은 횟수로 검사하므로 이 비율을 실제 서울의 발생 빈도로 해석할 수 없다.

- `wrong = 172`였다. 평균 두 개의 곱이 창별로 곱한 뒤 평균한 값과 다른 경우다. 최대 절대 오차는 2.5였다.
- 모집단 표준편차의 곱이 0.1을 넘는 196건을 더 잘게 나눈다고 가정하면, 남는 60건 중 허용 오차 위반은 0건이었다. 정확히 일치하는 경우도 24건 더 나눠야 할 만큼 이 판정은 보수적이다.
- 전수 자료로 두 표준편차를 구했다. 실행 중 가시율의 분산을 저렴하게 알아낼 수 있는지, 더 세분해도 비용이 줄어드는지는 미검증이다.

```sh
node --input-type=module <<'JS'
import assert from 'node:assert/strict'
const mean = xs => xs.reduce((a, b) => a + b, 0) / xs.length
const sigma = xs => Math.sqrt(mean(xs.map(x => (x - mean(xs)) ** 2)))
const bits = mask => [0, 1, 2, 3].map(i => (mask >> i) & 1)
let wrong = 0, refined = 0, worst = 0
for (let a = 0; a < 16; a++) {
  const L = bits(a).map(x => 10 * x)
  for (let b = 0; b < 16; b++) {
    const V = bits(b)
    const exact = mean(L.map((x, i) => x * V[i]))
    const coarse = mean(L) * mean(V)
    const error = Math.abs(exact - coarse)
    const bound = sigma(L) * sigma(V)
    assert(error <= bound + 1e-12)
    if (error > 0) wrong++
    if (bound > 0.1) refined++
    else assert(error <= 0.1)
    worst = Math.max(worst, error)
  }
}
console.log({ wrong, refined, worst })
JS
```

<a id="shadow"></a>

## 3. 같은 광량을 나누면 가림 판정이 바뀌는 경우

[직접광 셰이더](../../../packages/rendering/src/features/lighting/lights.ts#L86)의 작은 항에 대한 분기만 옮겼다. 세 채널이 같고, 다른 빛은 1이며, 같은 곳의 지역광을 합친 그림자 적용 전 기여는 0.125다. 그림자를 조회하면 항상 가시율 0을 돌려준다고 가정한다.

| 표현 | 가시율 조회 횟수 | 다른 빛까지 포함한 합 |
| --- | ---: | ---: |
| 기여가 각각 1/512인 64개 | 0 | 1.125 |
| 기여가 1/8인 1개 | 1 | 1 |

첫 경우에는 매번 `1/512 ≤ 0.002 × (1 + 누적값)`이라 가림 검사를 건너뛴다. [그림자 타일이 없으면 1을 돌려주는 처리](../../../packages/rendering/src/features/shadow/local.ts#L222)와 구별하려고 가시율을 고정했다. 이 검산은 분기의 효과를 보여 준다. 실제 장치에서 타일 배정, 픽셀 밝기나 성능을 측정한 결과로 일반화할 수 없다.

```sh
node --input-type=module <<'JS'
import assert from 'node:assert/strict'
function local(count) {
  const other = 1, light = 0.125 / count, visibility = 0
  let sum = 0, checks = 0
  for (let i = 0; i < count; i++) {
    if (light <= (other + sum) * 0.002) sum += light
    else {
      sum += light * visibility
      checks++
    }
  }
  return { total: other + sum, checks }
}
assert.deepEqual(local(64), { total: 1.125, checks: 0 })
assert.deepEqual(local(1), { total: 1, checks: 1 })
console.log(local(64), local(1))
JS
```

<a id="gi"></a>

## 4. 이전 Virtualized GI에서 확인한 두 한계

[16셀 기하 상한](../virtualized-gi/v1/evidence/04/ceiling.json)과 [C6 진단 결과](../virtualized-gi/v1/evidence/04/reports/C6-stages.json)에서 거대 구조물 FHD만 읽었다. 두 자료의 실험 조건은 [당시 측정 기록](../virtualized-gi/v1/measurements.ko.md)에 있다.

- 16개 행으로 덮을 수 있는 낙관적 상한은 697,998 / 2,043,463 = 34.16%다. 인스턴스당 최소 한 행을 써야 하는 당시 조건에서 90%에 도달하려면 면적만 따져도 163개 인스턴스 이상이 필요했다.
- C6의 15초 곡선에서는 WebGPU 442회, WebGL 2 378회의 수요가 모두 주 화면 비용으로 보류됐다. 두 경로 모두 게시 횟수는 0이었다. 여기서 수요 횟수는 광원 수와 무관하다. 장면과 측정 방식에 따른 결과이며 이번 검토에서는 저장 자료만 읽었다.

```sh
node --input-type=module <<'JS'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
const read = file => JSON.parse(readFileSync('docs/features/virtualized-gi/v1/evidence/04/' + file))
const tower = read('ceiling.json').find(r => r.id === 'tower-fhd')
assert.equal(tower.upper, 697998)
assert.equal(tower.den, 2043463)
assert.equal(tower.instancesFor90, 163)
console.log('upper %', (100 * tower.upper / tower.den).toFixed(2))
const rows = read('reports/C6-stages.json').filter(r => r.mode === 'curve' && r.id === 'tower-fhd')
assert.deepEqual(rows.map(r => r.api).sort(), ['webgl2', 'webgpu'])
for (const r of rows) {
  assert.equal(r.events.published.count, 0)
  assert.equal(r.demanded, r.decisions.foreground)
  console.log(r.api, r.demanded, r.events.published.count)
}
JS
```

<a id="tests"></a>

## 5. 현재 소스에서 실행한 관련 시험

첫 명령 35건, 두 번째 명령 3건이 통과했다. 첫 묶음은 면적·방향·권한·예산, 대기 전달, 조명 경로와 가상화 GI의 복원·무효화·계측을 검사한다. 두 번째 묶음은 [면광원과 발광 삼각형의 해석값 비교 및 광원 순서](../../../packages/rendering/tests/offline-transport.test.ts#L253), [두 픽셀 발광선의 이동·소등·가림](../../../packages/rendering/tests/tracing-resident-denoise.test.ts#L246)을 검사한다.

```sh
node --import tsx --test --test-concurrency=1 \
  packages/rendering/tests/representation-domains-statistics.test.ts \
  packages/rendering/tests/representation-contract.test.ts \
  packages/rendering/tests/representation-planner.test.ts \
  packages/rendering/tests/virtualized-gi/p3.test.ts \
  packages/rendering/tests/virtualized-gi/p4-edits.test.ts \
  packages/rendering/tests/virtualized-gi/p5-foreground.test.ts \
  packages/rendering/tests/lighting.test.ts \
  packages/rendering/tests/far-surface-light.test.ts

node --import tsx --test --test-concurrency=1 --test-name-pattern='direct area-light MIS|multiple analytic sources|native two-pixel emissive line' \
  packages/rendering/tests/offline-transport.test.ts \
  packages/rendering/tests/tracing-resident-denoise.test.ts
```

기존 CPU·기록 장치 시험이다. 새 광원 집계 경로, 서울 야경의 화질, 대규모 동적 광원, 두 백엔드의 실기 비용은 이 결과에서 판정할 수 없다.
