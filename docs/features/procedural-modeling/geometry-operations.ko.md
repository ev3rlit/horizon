# 선언형 형상 연산

같은 타이어를 네 곳에 쓰려면 고무 단면을 한 번 회전시켜 메시를 만들고 바퀴 위치를 행렬 네 개로 계산한다. `geometry.instances`는 이 행렬에 원형 하나를 연결한다. 다른 반지름을 시험할 때는 컴파일한 계획에 새 입력만 넘긴다.

## 타이어 한 개와 배치 네 개

아래 예는 반지름과 폭 방향 좌표를 미터로 적는다. 회전축은 Y다. 마지막에 Z축을 중심으로 −90° 회전하면 차축이 X와 나란해진다. 앞뒤 차축 간격은 3.5 m다.

```ts
import { z } from 'zod'
import {
  collection, compile, execute, fields, geometry, inputs, math, transform, vector,
} from 'everlight-engine/operation'

const schema = { radius: z.number().min(0.35).max(0.55) }
const { radius } = inputs(schema)
const tire = geometry.material(
  geometry.revolve([[0.25, -0.09], [radius, -0.11], [radius, 0.11], [0.25, 0.09]], 32, true),
  'rubber',
)
const placements = collection.map(collection.range(0, 4), (i) => {
  const side = math.subtract(math.multiply(2, math.remainder(i, 2)), 1)
  const rear = math.multiply(3.5, math.floor(math.divide(i, 2)))
  return transform.compose(
    transform.translate(vector.vec3(math.multiply(0.8, side), radius, rear)),
    transform.rotateZ(math.radians(-90)),
  )
})
const plan = compile(fields({
  parts: geometry.instances(tire, placements),
  report: geometry.validate(tire),
}), { inputs: schema })
if (!plan.ok) throw Error(JSON.stringify(plan.error))

for (const radius of [0.4, 0.5]) {
  const result = execute(plan.value, { inputs: { radius } })
  if (!result.ok) throw Error(JSON.stringify(result.error))
  const { parts, report } = result.value
  if (!report.valid || !report.closed) throw Error(JSON.stringify(report))
  const model = geometry.materialize(parts)
  if (!model.ok) throw Error(JSON.stringify(model.error))
  console.log(radius, model.value.meshes.length, model.value.instances.length)
}
```

두 실행 모두 메시 하나와 인스턴스 네 개를 만든다. `plan.value.document`를 JSON으로 저장해 두고 같은 입력 스키마로 다시 컴파일할 수 있다. `geometry.materialize`는 실행 결과를 렌더러의 `ModelArtifact`로 변환하는 함수다. 장면에 넘길 때는 `modelWorld`를 쓴다. 원형의 동일성으로 버퍼를 공유하므로 인스턴스 목록을 JSON으로 복제하기 전에 변환한다.

## 픽업트럭의 실제 타이어

[앱과 에디터의 바퀴 조립](../../../examples/procedural-modeling/pickup/running-gear.ts)은 [타이어 선언](../../../examples/procedural-modeling/pickup/tyre-operation.ts)의 `formTyre`와 기존 금속 휠 조립 `cast`를 차례로 호출한다. 타이어 직경, 폭, 림 직경이 달라지면 `tyrePlan`을 새 치수로 실행한다. 적재함 길이만 바꾸면 [조립 세션](../../../examples/procedural-modeling/pickup/assembly.ts)이 기존 메시를 재사용하고 뒤 차축 위치만 바꾼다.

1. 입력은 밀리미터 단위의 반지름, 전체 폭, 림 반지름이다. 타이어와 림의 반지름 차이가 110 mm 미만이면 조립을 시작하기 전에 거부한다.
2. `geometry.box`로 바깥쪽 트레드 블록을 만들고 기울인 뒤 `geometry.bounds`로 Y 방향 돌출량을 구한다. `rows.letIn`으로 이 값을 반지름에서 뺀 결과를 한 번만 계산해 양쪽에 쓴다.
3. `collection.flatMap`은 56개 회전 위치마다 블록 7개를 배치한다. `collection.map`은 측면 표시 60개를 만든다. [Press.pads](../../../examples/procedural-modeling/pickup/forming.ts)는 한 번의 조립에서 같은 치수의 직육면체를 재사용한다. 트레드 5종과 표시 1종을 원래 면 순서대로 넣는다.
4. 몸체 단면 14점과 리브 4개는 `Press.spin`에서 미터로 변환하고 회전시킨다. 이 경로와 `geometry.revolve`는 같은 CPU 메시 생성기를 사용한다. 기존 정점 순서와 UV를 보존하기 위해 편집 도중에는 원래 표시용 버퍼를 그대로 조립한다. 완성된 고무와 트레드 메시 2개를 네 바퀴에 공유한다.

### 재현과 측정

[회귀 시험](../../../examples/procedural-modeling/pickup/tyre-operation.test.ts)은 교체 전 커밋 `4e65668e`의 휠을 기준으로 삼는다. 프리셋 3개, 치수 3개의 양쪽 경계, 원복을 미리보기와 상세에서 각각 비교한다. 20개 조건에서 휠 메시 8개와 배치 32개의 버퍼, 재질, 위치, 정점·면 식별자가 일치했다. 직경 15단계와 폭 17단계의 255개 조합에서 양쪽 어깨가 명목 반지름에 닿았다. 세 프리셋의 몸체와 리브는 `geometry.revolve`와 `geometry.validate`로 각각 검사했다. 15개 회전체 모두 닫혀 있고 자기 교차가 없었다. 이 검사는 슬라이더를 움직일 때 실행하지 않는다.

Node.js 24.18.0에서 `4e65668e`와 `e293a41e`를 같은 방법으로 비교했다. 각 상세 수준에서 기본값의 폭을 235~315 mm로 5 mm씩 바꾸며 한 바퀴 예열 후 네 바퀴 측정했다. `layout` 계산은 측정 전에 마치고, 새 `Press` 생성부터 `wheels.build`, 직전 결과를 넘긴 `bake('wheel', previous)`까지 68회 측정한 값 중 오름차순 65번째를 p95로 사용했다.

| 휠 조립 CPU 시간 | 이전 p95 | 변경 후 p95 |
| --- | ---: | ---: |
| 미리보기 | 22.8 ms | 18.6 ms |
| 상세 | 42.6 ms | 29.5 ms |

이 수치는 로컬 단일 실행에서 얻었다. 차량 전체의 입력부터 화면 표시까지 걸리는 시간과 GPU 성능은 측정하지 않았다.

## 구현 범위

| 단계 | 공개 이름 | 사용 방법과 조건 |
| --- | --- | --- |
| P0 | `math` | 라디안 삼각함수와 역함수, `atan2(y, x)`, 거듭제곱·지수·자연로그, `ceil`, `sign`, `fract`, `smoothstep`, 도·라디안 변환을 기존 수치 연산에 합성한다. |
| P0 | `vector` | 2~4차원 성분과 산술, 내적·외적, 길이·거리, 정규화·보간, 투영·반사와 극·원통·구면 좌표를 계산한다. `cylindrical(r, a, x)`의 회전축은 X다. |
| P0 | `transform` | 이동, 축 회전, 크기, 반사, 방향 정렬, 시선, 역행렬을 열 우선 행렬로 다룬다. `compose(A, B)`는 B를 먼저 적용한다. 점, 방향, 법선은 각각 `point`, `direction`, `normal`로 변환한다. |
| P0 | `geometry` | 상자·평면·구·원기둥·원뿔·캡슐·토러스와 단면, 돌출, 회전체, 튜브, 격자 면을 만든다. `transform`은 좌표를 바꾸고 `instance`는 배치만 지정한다. `merge`는 같은 재질과 같은 종류의 속성을 요구한다. |
| P1 | `curve` | 직선·원호·Bézier·Catmull–Rom·B-spline·NURBS를 [0, 1]에서 평가한다. `sample`은 매개변수 간격, `resample`은 호 길이를 기준으로 점을 나눈다. 직선에서 프레네 법선은 정의되지 않는다. |
| P1 | `surface` | 패치·Bézier·NURBS, 로프트, 직선 연결, Coons, 회전, 스윕과 법선·곡률을 제공한다. `trim`은 직사각형 매개변수 영역을 자른다. `stitch`는 앞 면의 V=1과 뒷면의 V=0에서 위치를 검사해 이음 점을 공유한다. 접선·곡률 연속성은 별도로 검사한다. |
| P1 | `modifier` | `bevel`, `chamfer`, `fillet`은 직육면체의 12개 모서리에 적용한다. `inset`, `extrude`는 닫힌 입체의 삼각형 한 면을 편집한다. 두께, 세분화, 평활화, 용접, 점 변형, 변위, 테이퍼, 비틀기, 휘기도 지원한다. |
| P2 | `geometry` | 경계, 면적, 체적, 표면의 면적 가중 중심, 최근접점, 거리, 접촉, 포함, 광선 교차, 면 위의 위치·법선과 위상 진단을 제공한다. `intersect`는 두 표면의 접촉을 뜻한다. 완전히 들어간 입체의 포함 여부는 `contains`로 점을 검사한다. |

## 검증과 저장

- [계획](../../../packages/engine/src/operation/plan.ts)은 기존 입력 스키마, 컬렉션 연산, 실행 세션과 순수 질의 포트를 사용한다. 저장한 선언에는 연산 이름과 인수를 남긴다. 호스트가 같은 이름에 다른 구현을 연결하면 컴파일이 거부된다.
- [메시 변환](../../../packages/engine/src/operation/geometry-mesh.ts)은 같은 위치를 공유하고 UV와 법선을 면 모서리별로 보존한다. [출력](../../../packages/engine/src/operation/geometry-artifact.ts)에서 표시할 속성이 다른 정점만 다시 나눈다.
- 열린 판도 `validate`를 통과할 수 있다. 입체가 필요하면 `valid`와 `closed`를 함께 검사한다. 자기 교차를 확인하기 전에 다른 검사에서 중단되면 `selfIntersection`은 `null`이다. `volume`과 `contains`는 닫히고 방향이 일관된 입체를 요구한다.
- [곡면 시험](../../../tests/operation-surface.test.ts), [편집 시험](../../../tests/operation-modifier.test.ts), [형상 시험](../../../tests/operation-geometry-quality.test.ts), [장면 전달 시험](../../../tests/operation-geometry.test.ts)은 CPU에서 실행한다. 이 시험으로 GPU의 화면 품질이나 실시간 프레임 속도를 판정하지 않는다.

```sh
node --import tsx --test --test-concurrency=3 tests/operation*.test.ts
npm run test:pickup
npm run test:consumer
```
