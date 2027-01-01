# Virtualized Field 검산과 재현

[피처 개요](README.md) · [첫 리뷰](review.ko.md) · [제안서](proposal.ko.md)

2027-01-01 · Node.js 22.16.0 · 기준 HEAD `d3a9ab0ca71e`에 로컬 변경이 있는 작업 트리. 아래 명령은 의존성이 설치된 저장소 루트에서 실행한다. `tsx`로 현행 소스를 불러왔다. 패키지 배포본, 브라우저, GPU, 실시간 성능은 검증 범위에서 제외했다.

<a id="transport"></a>

## 1. 이류에서 격자 밖으로 나가지 않으면 질량이 보존되는가

[기존 이류](../../../packages/engine/src/field/volume.ts#L142)는 도착 격자점에서 속도를 거슬러 올라간 위치의 스칼라 값을 읽는다. 1 m 간격의 3×2×2 격자에서 모든 X행의 밀도는 `[0, 1, 0] kg/m³`, X속도는 `[0, 0.5, 0] m/s`로 두었다. Y·Z속도는 0이다. 1초 후 가운데 점은 x = 0.5 m를 읽어 0.5가 된다.

| 측정 | 결과 |
| --- | --- |
| `field.integrate`로 계산한 전후 적분값 | 1 → 0.5 kg |
| `integralChange`와 `outside` | −0.5와 0 |
| 반환 격자의 `revision`과 `sampledAt` | 입력과 같은 `A`와 0 |

이 속도장은 양 끝에서 유량이 0이고 내부 발산이 0이 아니다. 물질을 따라 값을 옮기는 식과 밀도의 연속 방정식은 이 조건에서 서로 다른 답을 낸다. 이 결과는 수동 스칼라 이류를 그대로 썼을 때 질량 보존을 보장할 수 없다는 반례다. 일반적인 손실률이나 비압축성 유동의 정확도를 추정할 수는 없다. 보존형 수송법과의 차이는 [Lentine 외의 질량·운동량 보존 연구](https://pages.cs.wisc.edu/~aanjneya/papers/MMCFS/paper.html)도 참고할 수 있다.

<a id="fog"></a>

## 2. 안개의 전체 구간 투과율로 가려진 구간까지 판단할 수 있는가

한 변이 1 m인 상자에서 x를 미터 단위의 수치로 두고 소광계수를 `σₜ(x) = 2x m⁻¹`로 정했다. x = 0부터 +X 방향으로 거리 s까지 적분하면 투과율은 `T(s) = exp(−s²)`이다. 기준값은 해석식으로 계산했다. [PBRT의 매질 투과율 정의](https://pbr-book.org/4ed/Volume_Scattering/Transmittance)

[복셀 변환](../../../packages/rendering/src/representation/voxel.ts#L75)은 셀 중심을 한 번 읽고, [광선 적분](../../../packages/rendering/src/representation/voxel.ts#L124)은 셀을 통과한 길이에 해당 값을 곱한다. 아래 값은 소수 여섯 자리로 반올림했다.

| 축당 셀 수 | 관측 끝점(m) | 해석값 | 복셀 결과 | 절대 오차 |
| ---: | ---: | ---: | ---: | ---: |
| 1 | 1 | 0.367879 | 0.367879 | 0 |
| 1 | 0.5 | 0.778801 | 0.606531 | 0.172270 |
| 2 | 0.5 | 0.778801 | 0.778801 | 0 |
| 2 | 0.25 | 0.939413 | 0.882497 | 0.056916 |
| 4 | 0.25 | 0.939413 | 0.939413 | 0 |

가시 판정이 `T ≥ 0.7`이면 한 셀로 0.5 m까지 관측할 때 참과 거짓이 바뀐다. 이 선형 예에서는 셀 경계에서 적분이 정확해진다. 임의의 매질과 관측 끝점에 이 결과를 보장할 수는 없다. 이 검산은 소광에 한정되며 조명과 다중 산란을 평가하지 않는다.

<details>
<summary>이류와 투과율을 재현하는 명령</summary>

```bash
node --import tsx --input-type=module <<'JS'
import assert from 'node:assert/strict'
import { field } from 'everlight-engine/field'
import * as representation from '@everlight/rendering/representation'

const base = { space: 'room', origin: [0, 0, 0], step: [1, 1, 1],
  size: [3, 2, 2], clock: 'sim', sampledAt: 0, expiresAt: 1, revision: 'A' }
const row = (unit, values) => field.scalar({ ...base, unit, values: Array(4).fill(values).flat() })
const rho = row('kg/m^3', [0, 1, 0])
const vx = row('m/s', [0, 0.5, 0])
const zero = field.constant(vx, 0)
const wind = field.vector(vx, zero, zero)
const next = field.advect(wind, rho, 1, 'reject')
const before = field.integrate(rho).value
const after = field.integrate(next.field).value
assert.deepEqual([before, after, next.integralChange, next.outside], [1, 0.5, -0.5, 0])
console.log('advection', before, after, next.integralChange, next.outside,
  next.field.revision, next.field.sampledAt)
assert.throws(() => field.vector(vx, zero, { ...zero, revision: 'B' }), /field.domain/)
assert.throws(() => field.sample(rho, [1, 0, 0], 2), /field.expired/)

const fog = field.scalar({ ...base, size: [2, 2, 2], unit: '1/m', values: [0, 2, 0, 2, 0, 2, 0, 2] })
const ray = { origin: [0, 0.5, 0.5], direction: [1, 0, 0] }
for (const n of [1, 2, 4]) {
  const grid = { origin: base.origin, size: [n, n, n], cellM: 1 / n }
  assert.throws(() => representation.voxel.sample(rho, grid, 0))
  const block = representation.voxel.sample(fog, grid, 0)
  for (const end of [1, 0.5, 0.25]) {
    const T = representation.voxel.integrate(block, ray, end).transmission
    const ref = Math.exp(-end * end)
    assert.ok(T !== null)
    if (Number.isInteger(end * n)) assert.ok(Math.abs(T - ref) < 1e-12)
    console.log('fog', n, end, T, ref, Math.abs(T - ref))
  }
}
JS
```

</details>

<a id="meaning"></a>

## 3. 같은 이름의 연산과 캐시가 보장하는 범위

| 검산 | 결과 | 해석 |
| --- | --- | --- |
| `F = x + 2y + 3z`를 (0.5, 0.5, 0.5)에서 읽기 | 엔진과 렌더링 모두 3 | 같은 점의 값은 일치한다. |
| 같은 지점의 기울기 | `field.gradient`는 [1, 2, 3], `features.fields.gradient`는 [1, 3] | XYZ와 XZ의 차이다. 축을 명시해야 같은 결과로 합성할 수 있다. |
| `observation.match`에 허용 오차 0.01과 추정치 0.001 전달 | 기본은 `estimate` 거절, 추정 허용 시 수락, 근거 누락 시 `unknown` | 수치와 증거의 종류를 함께 검사한다. |
| `observation.atLeast`에 [0.60, 0.78]과 문턱 0.7 전달 | `null` | 범위가 문턱을 가로지르면 판정을 유보할 수 있다. |
| 모래에 하중을 두 번 가한 뒤 첫 위치 재조회 | 타일 한 장은 −0.021480 m → 0 m, 두 장은 −0.021480 m 유지 | 첫 조건에서 한 장이 퇴출됐다. 이 경로만으로 발자국의 영속성을 얻을 수 없다. |

모래 실험에서 각 하중은 720 N, 0.2초, 16 cm 정사각형이다. 두 하중 사이에 시간 진행이나 복구를 호출하지 않았다. 관측한 값은 [국소 변형 타일](../../../packages/terrain-deformation/src/field.ts#L92)의 높이이며 모래 질량과는 구분한다. `#deformation`은 루트 [패키지의 내부 별칭](../../../package.json)이다.

<details>
<summary>기울기, 관측 증거와 타일 퇴출을 재현하는 명령</summary>

```bash
node --import tsx --input-type=module <<'JS'
import assert from 'node:assert/strict'
import { field } from 'everlight-engine/field'
import * as features from '@everlight/rendering/features'
import * as observation from 'everlight-engine/observation'
import * as deformation from '#deformation'

const f = field.scalar({ space: 'room', unit: 'K', origin: [0, 0, 0],
  step: [1, 1, 1], size: [2, 2, 2], values: [0, 1, 2, 3, 3, 4, 5, 6] })
const g = features.fields.add(features.fields.coordinate('x'),
  features.fields.multiply(2, features.fields.altitude()),
  features.fields.multiply(3, features.fields.coordinate('z')))
const p = [0.5, 0.5, 0.5]
const point = field.sample(f, p)
const projected = features.evaluateField(JSON.parse(JSON.stringify(g)))(...p)
const xyz = field.gradient(f, p)
const xz = features.evaluateField(features.fields.gradient(g, 0.25))(...p)
assert.deepEqual([point, projected, xyz, xz], [3, 3, [1, 2, 3], [1, 3]])
console.log('sample and gradients', point, projected, xyz, xz)

const want = { requires: ['T'], max: { absT: 0.01 } }
const offer = { provides: ['T'], bounds: { absT: { value: 0.001, proof: 'estimate' } } }
assert.equal(observation.match(want, offer).reasons[0].kind, 'estimate')
assert.equal(observation.match({ ...want, estimated: true }, offer).ok, true)
assert.equal(observation.match(want, { provides: ['T'] }).reasons[0].kind, 'unknown')
assert.equal(observation.atLeast([0.60, 0.78], 0.7), null)

for (const maxTiles of [1, 2]) {
  const sand = new deformation.DeformationField({ material: 'sand', maxTiles })
  const load = { x: 0.16, z: 0.16, width: 0.16, length: 0.16, duration: 0.2, normalForce: 720 }
  sand.apply(load)
  const first = sand.heightAt(0.16, 0.16)
  sand.apply({ ...load, x: 0.48 })
  const revisit = sand.heightAt(0.16, 0.16)
  assert.ok(first < 0)
  assert.equal(revisit, maxTiles === 1 ? 0 : first)
  console.log('sand', maxTiles, first, revisit, sand.stats.evictions)
}
JS
```

</details>

<a id="time"></a>

## 4. 시계가 다른 두 작업 사이에서 이벤트를 읽을 수 있는가

외부 입력과 10 Hz 소비자를 [실행 계획](../../../packages/engine/src/execution/link.ts#L71)에 연결했다. 서로 다른 시계에는 명시적 시계 매핑도 제공했다.

| 읽는 방식 | 같은 시계 | 서로 다른 시계와 매핑 |
| --- | --- | --- |
| `hold`로 값 읽기 | 성공 | 성공 |
| `windowOf`로 이벤트 구간 읽기 | 성공 | `execution.clock` 거절 |

이 검사는 계획 연결만 확인한다. 양방향으로 물질량을 교환하거나 틱 경계를 바꿔도 합이 일치하는지는 별도 검증이 필요하다.

<details>
<summary>외부 입력과 실행 계획의 연결을 재현하는 명령</summary>

```bash
node --import tsx --input-type=module <<'JS'
import assert from 'node:assert/strict'
import * as execution from 'everlight-engine/execution'
import * as composition from 'everlight-engine/composition'

for (const cross of [false, true]) {
  for (const mode of ['hold', 'windowOf']) {
    const event = mode === 'windowOf'
    const read = { from: { port: 'dust' }, mode, ...(cross ? { map: 'bridge' } : {}) }
    const child = { kind: 'unit', id: 'air', clock: 'sim', work: 'air',
      when: composition.frequency(10), reads: { input: read } }
    const result = execution.compileExecution({
      version: 1,
      sources: { dust: { clock: cross ? 'ground' : 'sim', contract: 'amount' } },
      maps: cross ? { bridge: { from: 'ground', to: 'sim' } } : {},
      root: { kind: 'group', id: 'room', pause: 'inherit',
        inputs: { dust: { port: 'dust' } }, outputs: {}, children: [child] }
    }, {
      contracts: { amount: event ? 'event' : 'value' },
      work: { air: { executor: 'cpu', inputs: { input: 'amount' },
        outputs: {}, writes: ['air'], effects: [] } }
    })
    const status = result.ok ? 'ok' : result.error.code
    console.log(cross ? 'two clocks' : 'one clock', mode, status)
    assert.equal(status, cross && event ? 'execution.clock' : 'ok')
  }
}
JS
```

</details>

<a id="particles"></a>

## 5. 현재 VFX와 원문의 입자 비용

두 불꽃 레이어의 입자 수 합이 16,384일 때 계획 생성에 성공하고 16,385일 때 `vfx.capacity`로 거절됐다. [현재 계획의 상한](../../../packages/engine/src/vfx/plan.ts#L96)이다. 장치에서 처리 가능한 입자 수를 측정한 값은 아니다.

<details>
<summary>두 VFX 레이어의 합계 경계를 재현하는 명령</summary>

```bash
node --import tsx --input-type=module <<'JS'
import assert from 'node:assert/strict'
import { vfx } from 'everlight-engine'

for (const n of [8192, 8193]) {
  const source = vfx.vfx('Dust', vfx.sparks('a', 8192), vfx.sparks('b', n))
  const result = vfx.compileVfxResult(source)
  const status = result.ok ? 'ok' : result.error.code
  assert.equal(status, n === 8192 ? 'ok' : 'vfx.capacity')
  console.log('capacity', 8192 + n, status)
}
JS
```

</details>

[§19](proposal.ko.md#s19)와 [§25](proposal.ko.md#s25)에 나온 가정으로 비용을 다시 계산했다. 상태 하나를 32 B로 두고 60 Hz마다 전부 한 번 읽고 한 번 쓰면 다음과 같다. 표는 십진 단위다.

| 명시적 입자 | 상태 한 벌 | 두 벌 | 읽기와 쓰기 합계 |
| ---: | ---: | ---: | ---: |
| 1억 | 3.2 GB | 6.4 GB | 384 GB/s |
| 1천만(논리적 10억의 1%) | 320 MB | 640 MB | 38.4 GB/s |

WebGPU 기본 한도는 저장 버퍼 바인딩 하나에 128 MiB, 버퍼 하나에 256 MiB다. [W3C WebGPU 한도 표](https://www.w3.org/TR/webgpu/#limits)

기본 한도에서 한 바인딩 범위에는 32 B 상태 4,194,304개가 들어간다. 1천만 개는 최소 3개, 1억 개는 최소 24개 범위로 나누어야 한다. 이 값은 동시에 바인딩 가능한 개수를 의미하지 않는다. 실제 계획은 [장치가 노출하는 한도](../../../packages/rendering/src/device/webgpu/capabilities.ts#L115)를 확인해야 한다. 정렬, 충돌, 렌더링, 전송 및 추가 버퍼 비용은 계산에서 제외했다.

<a id="tests"></a>

## 6. 기존 회귀 시험

아래 두 묶음의 145개와 42개, [구름·대기 시험](#cloud) 17개를 합쳐 기존 시험 총 204개가 통과했다. 실패와 건너뛴 시험은 없었다. [여섯 도메인의 통합 시험](proposal.ko.md#acceptance)은 앞으로 검증할 항목이다.

```bash
node --import tsx --test --test-concurrency=2 \
  tests/composition-field-batch.test.ts tests/composition-field-surface.test.ts \
  tests/motion-composition.test.ts tests/motion-extended-sampling.test.ts \
  tests/execution-clock.test.ts tests/composition-vfx-profile.test.ts tests/deformation.test.ts \
  packages/rendering/tests/field-program.test.ts packages/rendering/tests/field.test.ts \
  packages/rendering/tests/representation-contract.test.ts packages/rendering/tests/representation-stream.test.ts \
  packages/rendering/tests/representation-domains-statistics.test.ts packages/rendering/tests/representation-domains-voxel.test.ts \
  packages/rendering/tests/virtualized-gi/p0.test.ts packages/rendering/tests/water.test.ts \
  examples/rendering/copperbend/ecology.test.ts

node --import tsx --test --test-concurrency=2 \
  tests/operation-domains.test.ts tests/multi-world-execution-restore.test.ts \
  tests/multi-world-execution-inputs.test.ts packages/rendering/tests/representation-planner.test.ts \
  packages/rendering/tests/procedural-runtime-fields.test.ts packages/rendering/tests/representation-residency.test.ts
```

<a id="cloud"></a>

## 7. 구름과 안개의 기존 동작

[구름과 안개 시험](../../../packages/rendering/tests/cloud.test.ts#L166)은 구름 피복에 공간식을 연결하고, 하늘을 그리는 순서와 매질 적분에 필요한 입력을 확인한다. 수평 바람이 (10, 2) m/s일 때 서로 다른 갱신 횟수에서 시각 9초의 누적 이동이 모두 (90, 18) m인지 검사한다. [대기 시험](../../../packages/rendering/tests/atmosphere.test.ts#L41)에는 기둥을 통과한 광학 깊이를 해석식과 대조하는 계산이 있다.

```bash
node --import tsx --test --test-concurrency=2 packages/rendering/tests/cloud.test.ts packages/rendering/tests/atmosphere.test.ts
```

이 시험은 CPU 계산 및 기록 장치로 확인한 계획과 입력을 다룬다. 구름과 그림자의 실기 영상 일치, 응결·강수의 질량 보존, 먼지와 광수송의 통합 동작은 검증하지 않았다.

## 원문 대조

[첨부 보관본](original.ko.txt)은 첨부 파일과 바이트 단위로 일치한다. 파일 크기는 78,296 B이고 SHA-256은 `634a1114326271a037be2ec946a7c955d1b7cb498f491022338591b83f8eaf80`이다. [개정 제안서](proposal.ko.md)에서 31개 장의 순서와 원문 참고 링크 56개의 주소를 대조했다. 외부 링크의 현재 내용과 가용성은 검증하지 않았다.
