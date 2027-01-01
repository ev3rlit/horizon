# 골격을 유지하면서 요철·색·거칠기를 다시 합성하는 방법

후속 [실제 Poly Haven 6종 재합성](reconstruction.ko.md)에서 이 방법을 검증했다. 이 문서의 합성 입력과 이전 원장 기록은 그대로 유지한다.

2027-01-01 · [공통 공간 관측](proposal.ko.md#refinement) · [AI의 함수 선택](../composable-learning/proposal.ko.md#refinement) · [실행 예제](../../../tests/spatial-analysis/refinement/example.mjs) · [원본 없이 재생할 생성 IR](evidence-refinement/material.json)

**어떤 크기의 변화가 어디에 생기는지를 따로 제어한다.** 합성 표본에서 줄무늬 간격을 125 mm로 유지하고 높이의 미세 변화를 목표 0.197 mm에 대해 0.193 mm까지 재현했다. 거칠기와 법선 기울기의 상관은 전체에 같은 세기로 요철을 준 경우 −0.014, 돌출부에서 강화한 경우 −0.322였다. 목표는 −0.324였다. 평균 기울기와 법선 분포에는 오차가 남았다.

[실제 6종](#review)은 이전 실행의 기록을 다시 읽었다. [새 재합성 시험](#synthetic)에는 해석식으로 만든 입력만 썼다. 04 누적 **24실행·91평가**와 [교체 보류 판정](evidence-structure/verdict.json)을 그대로 둔다. 이 검산으로 실제 재질의 개선율이나 시각 품질을 추론할 수 없다.

<a id="review"></a>

## 1. 기존 주 오차가 커진 이유

[04A](improvement.ko.md)의 B는 재질별로 사전에 정한 주 오차를 줄였다. [그다음 실험](structure.ko.md)은 같은 원본의 구조를 먼저 관측하고 별도 골격을 합성했다. 기존 B에서 세부 층만 분리해 옮긴 실험은 없었다. 함수 선택·편집 횟수와 목표가 달라 어느 한 요인을 유일한 원인으로 볼 수 없다.

[동결 관측 재검산](evidence-refinement/review.json)에서 별도 평가 시드의 주 오차를 대조했다. 길이는 아래 표에서만 mm로 환산했다. 반복 오차는 두 축 42개 지연의 평균 절대차, 방향 오차는 기울기 방향 분포의 총변동거리다. 서로 다른 단위와 특성을 합산하지 않는다.

| 재질 | 주 오차 | 기존 B | 확인한 골격 | 마감 후 | 원본 거칠기 표준편차 | 원본 높이·거칠기 상관 |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| 모래 | 높이 폭 mm | 0.397 | 20.887 | 7.837 | 0.02172 | +0.016 |
| 진흙 | 입자 지름 mm | 0.947 | 27.693 | 27.693 | 0.02289 | −0.088 |
| 판재 | 높이 폭 mm | 0.052 | 2.394 | 0.188 | 0.03336 | −0.527 |
| 벽돌 | 반복 | 0.03250 | 0.12273 | 0.12273 | 0.09601 | −0.385 |
| 콘크리트 | 입자 지름 mm | 7.884 | 32.709 | 32.709 | 0.00956 | +0.068 |
| 암석 | 방향 | 0.03675 | 0.06936 | 0.06936 | 0.01584 | +0.101 |

- **마감에서 바꿀 수 있는 항목이 제한됐다.** 종전 `finish`는 골격의 높이 필드를 고정하고 깊이 배율과 색·거칠기를 바꿨다. 양의 배율은 높이 폭을 바꾼다. 순위로 분할한 영역, 정규화한 자기상관, 정규화한 방향 분포는 대체로 유지된다. 실제 네 재질에서 골격과 마감의 주 오차 차이는 각 원래 단위로 2×10⁻⁹ 미만이었다. 두 높이 폭은 줄었어도 B의 오차보다 컸다.
- **같은 간격에도 구조의 강도와 분포가 다르다.** [벽돌](evidence-structure/results/s04/3.json)은 가로 17칸·세로 9칸을 맞췄지만 반 칸 이동의 상관 이득은 [원본](evidence-structure/results/s04/target.json) 0.086에 대해 0.400이었다. 암석은 주축이 146.23°와 146.02°로 가까워도 이방성이 0.569와 0.659였다. 간격·주축 외에 이동 이득의 양방향 오차와 전체 분포를 확인한다.
- **높이 변화량과 법선은 서로 다른 정보다.** 벽돌의 미세 높이 표준편차는 원본 1.082 mm, 마감 1.087 mm였지만 평균 법선 기울기는 6.16°와 14.23°였다. 같은 크기의 요철도 방향과 경계 형상에 따라 기울기가 달라진다.
- **거칠기의 공간 변화가 사라졌다.** 기존 B와 새 마감 모두 6종에서 표준편차가 0이었다. 상수 채널의 상관은 정의되지 않는다. 원본의 높이·거칠기 관계도 재질마다 달라 공통 부호를 강제하지 않는다. 이는 PBR을 재현하지 못한 별도의 원인이며 높이만으로 계산한 주 오차 증가에 직접 기여하지 않는다.

[검산 코드](../../../tests/spatial-analysis/refinement/review.mjs)는 이전 출력의 검증된 재생 평면과 원본 평가 창을 읽어 독립 집계값을 대조한다. JSON의 `stage`는 각 단계의 제작·평가 오차다. `sdR`, `hr`, `tilt`(도), `fineH`(mm) 등은 원본·기존 B·마감 순서다. `pitchMM`은 표본 간격이다. `normalTV`는 B와 마감 각각의 원본 대비 거리다. 원본 표본을 문서나 생성 IR에 저장하지 않는다.

## 2. 추가한 공통 관측과 재질 관측

[공통 구현](../../../packages/engine/src/observation/analysis/residuals.ts)은 2D 스칼라 격자를 받는다. `scaleProfile`은 `input → moments`를 합성한 선언이다. 호스트가 기존 Haar 저주파 계수를 2로 나눠 2×2 블록 평균을 얻고 반복한다. `scaleDescriptor`가 필요한 필드를 그 프로파일에 바인딩해 표준편차를 별도 프로파일 식별자로 투영한다. `scaleResiduals`는 기존 `compare`로 차이를 계산한다. 블록 준비와 편집 순서는 호스트에 남아 있다.

| 기본 행 | 측정량 | 해석 |
| --- | --- | --- |
| `micro` | 원래 값에서 각 2×2 블록 평균을 뺀 값의 표준편차 | 아주 작은 변화의 진폭 |
| `meso` | 각 2×2 평균에서 상위 8×8 평균을 뺀 값의 표준편차 | 그 사이 크기의 변화 |
| `macro` | 8×8 평균들의 표준편차 | 큰 구역 사이의 차이 |

기본 `levels = 3`의 상위 블록은 8칸이다. 다른 수준을 쓰면 한 변이 `2 ** levels`칸이다. 각 행에 물리적 표본 간격과 블록 폭, 축 단위와 값 단위, 두 입력의 측정·파생·추정 출처가 남는다. 완전한 균등 가중 격자에서 세 표준편차의 제곱합은 전체 분산이다. [교차 시험](../../../tests/spatial-analysis/refinement/scales.test.ts)은 재질 높이와 지형을 같은 선언으로 처리한다. 전체 분산 21이 같아도 세 진폭이 (1, 2, 4)에서 (2, 1, 4)로 바뀌면 차이는 (+1, −1, 0)이다.

블록은 격자 원점에 고정된다. 줄무늬를 한 칸 옮겨도 위와 같은 차이가 생길 수 있다. 위치가 자유로운 자연물에는 다른 시작점의 창, 반복·방향·연결성 관측을 함께 쓰는 것이 좋다. 중심 표본, 호환되는 좌표·단위·인코딩·격자, 완전한 블록과 균일한 가중치가 필요하다. 조건이 맞지 않으면 `need`다. 해상도가 다르면 같은 물리 범위와 공통 대역을 먼저 정한다.

[재질 관측](../../../scripts/composable-learning/pbr.mjs)은 기존 `materialSpatialSource`와 `materialNormalDistribution`을 사용한다. `pbrProfile`의 출력을 다른 분석식에 합성할 수 있다.

- `scale.{height,luminance,roughness}.{micro,meso,macro}`는 높이(m), 선형 휘도, 거칠기를 각각 관측한다.
- `heightRoughness`, `pbr.luminanceRoughness`, `pbr.tiltRoughness`는 위치가 대응하는 두 채널의 상관이다. `pbr.roughnessContrast`는 높이 상위 20%와 하위 20%의 평균 거칠기 차이다. 경계 동률을 포함하며 구간을 구분할 수 없으면 보류한다.
- `pbr.red/green/blue`는 선형 채널 평균이다. `pbr.normalTilt`는 평균 기울기(rad), `pbr.normalTV`는 법선의 12×16 방향 구간과 극점 질량을 합쳐 비교한 총변동거리다. 축 규약이 빠진 법선이나 추정한 채널은 실측 보호 조건을 충족할 수 없다.
- 실측 높이가 불완전하거나 일부만 덮인 표면은 제작 세션에서 보류한다. 색·거칠기·법선이 누락된 경우 관련 관측만 보류한다. 유효한 높이만으로 색이나 법선의 합격을 대체하지 않는다.

<a id="usage"></a>

## 3. AI가 사용할 편집 경로

[제작 세션](../../../scripts/composable-learning/author.mjs)은 원본과 시드, 필수 조건을 고정한다. AI는 집계값과 함수 계약을 받고 가설, 대안, 반증 조건과 편집을 제시한다. 다음 코드는 [시험 입력](../../../tests/spatial-analysis/refinement/fixture.mjs)을 쓰는 고정 예시다. 루트에서 `node --import tsx --input-type=module`의 표준 입력으로 실행한다.

```js
import { openAuthoring } from './scripts/composable-learning/author.mjs'
import { sample, hypothesis, sketch, jointPolicy, finer, conditioned } from './tests/spatial-analysis/refinement/fixture.mjs'

const { send } = await openAuthoring(sample(), { seed: 17, policy: jointPolicy })
await send(hypothesis)
const base = await send(sketch)
const lock = base.declaration.bundle.digest
const first = await send(finer(lock))
const transfer = await send({ op: 'fit', digest: first.declaration.bundle.digest })
if (transfer.state !== 'ok' || transfer.warnings.length) throw Error('Check the channel data')
const next = await send(conditioned(lock, transfer.fit))
console.log(first.review.status, next.review.status)
console.table(next.measured.rows.filter(r => r.id.includes('Roughness')))
```

1. `sketch`는 골격을 실행한다. 구조를 통과해야 세부 관측과 식별자를 사용할 수 있다. 기존 `finish`도 유지한다. `refine`은 확인한 골격의 호출과 출력 참조를 보존하고, 그 위에 넣을 전체 층을 다시 선언한다. 직전 편집이 자동으로 누적되지 않는다. 가설 또는 골격을 새로 제출하면 이전 확인이 무효가 된다.
2. [층 선언](../../../scripts/composable-learning/layers.mjs)의 `compose`에 기존 필드를 넣고 `displace`의 `amount`를 필드 출력과 연결한다. 이 필드는 안료와 거칠기에도 쓸 수 있다. `surface@1` 뒤에 선언 순서대로 `displace@1`과 `calibrate@1`을 붙인다. 층 하나 안에서는 변위가 먼저다. 층은 최대 8개다. 타입과 단위, 호출 순서, 미사용 노드와 외부 읽기를 검사한다.
3. `fit`은 구조가 통과한 최근 편집의 식별자로만 요청한다. 호스트가 완전한 선형 RGB와 거칠기를 대상으로 기존 `fitMaterial`을 호출해 최대 17개 절점의 곡선과 채도·색 이득, 경고를 전달한다. 상수 거칠기에는 먼저 변화하는 필드가 필요하다. 곡선의 채택과 적용은 AI의 별도 편집이다. `calibrate.response`를 쓰면 보정 후 거칠기에 정규화한 표면 높이의 영향을 더할 수 있다.
4. 편집마다 실제 표면을 다시 구워 구조를 확인한다. 실패하면 세부 관측을 제공하지 않는다. [보호 조건](../../../scripts/composable-learning/review.mjs)은 기존 `evaluate`가 판정한다. 필수 조건이 없거나 필수 근거가 빠지면 `need`, 필수 실패가 있으면 `fail`이다. 최종 채택은 사용자가 정한 용도와 외부 검증에 달려 있다.

[관측 행](../../../scripts/composable-learning/residual.mjs)의 `delta`는 후보에서 원본을 뺀 값이다. `distance`는 절대 오차다. `change`는 현재 오차에서 **확인한 골격**의 오차를 뺀 값으로 음수면 개선이다. `drift`는 현재 측정값과 골격 측정값 차이의 절댓값이다. 거리를 측정하는 행은 목표를 0으로 둔다. 원본에서 같은 거리인 두 분포도 서로 다를 수 있어 거리 행의 `drift`는 미정으로 둔다.

| 지키려는 조건 | `checks[].from` 예시 | 단위와 판단 |
| --- | --- | --- |
| 기존 주 오차 | `error.step`, `error.size`, `error.pitch`, `error.axis` | 높이 폭·입자 지름은 m, 반복·방향은 무차원이다. 이전 성과를 지키려면 허용할 절대 오차를 고정한다. |
| 원본을 넘어서 과장된 이음 | `error.geometry.rows`, `error.geometry.columns` | 이동 전후 상관 이득의 차이를 양쪽으로 제한한다. |
| 골격과 비교한 변화 | `drift.geometry.pitch0`, `drift.geometry.lines0`, `drift.scale.height.macro` | 간격·큰 대역은 m, 직선 지지율은 무차원이다. |
| 세부 개선 방향 | `change.scale.height.micro`, `change.step` | 0 이하로 제한하면 골격의 해당 오차보다 악화될 수 없다. |
| 관계와 분포 | `error.heightRoughness`, `error.pbr.tiltRoughness`, `error.pbr.normalTilt`, `error.pbr.normalTV` | 상관·분포 거리와 평균 기울기(rad)를 각각 검사한다. |

<a id="synthetic"></a>

## 4. 합성 대조에서 확인한 것

1 m 정사각형을 128×128로 나누고 16칸마다 4칸 폭의 돌기를 둔 독립 입력을 만들었다. 서로 다른 주기와 방향의 사인·코사인을 더해 높이와 색, 거칠기를 정의했다. 기준 법선은 높이의 중심차분에서 구했다. 제작 쪽은 `stripes → noise → remap → blend`와 표면 연산을 쓴다. 입력을 생성 IR에 연결하지 않는다.

[단계별 32개 관측값](evidence-refinement/synthetic.json) · [조건부 변위와 보정이 담긴 생성 IR](evidence-refinement/material.json) · [세션 및 원본 없는 재생 시험](../../../tests/spatial-analysis/refinement/session.test.mjs)

| 관측 | 목표 | 골격 | 첫 변위 | 세밀한 변위 | 분포 보정 | 돌출부 강화 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 반복 간격 mm | 125 | 125 | 125 | 125 | 125 | 125 |
| 미세 높이 표준편차 mm | 0.197 | 0 | 0.258 | 0.187 | 0.187 | 0.193 |
| 큰 블록 높이 표준편차 mm | 0.023 | 0 | 0.244 | 0.046 | 0.046 | 0.047 |
| 거칠기 표준편차 | 0.1327 | 0 | 0.1309 | 0.1306 | 0.1323 | 0.1323 |
| 높이·거칠기 상관 | −0.9905 | 미정 | −1.0000 | −0.9994 | −0.9905 | −0.9904 |
| 법선 기울기·거칠기 상관 | −0.3242 | 미정 | −0.0060 | −0.0125 | −0.0142 | −0.3222 |
| 평균 법선 기울기 rad | 0.1737 | 0.0001 | 0.0635 | 0.0524 | 0.0524 | 0.0530 |

- **첫 변위가 실패한 이유**　주기가 맞아도 38 mm 크기·1.4 mm 진폭의 요철이 큰 블록의 변화를 허용치 0.1 mm 이상으로 키웠다. 같은 골격에서 15.625 mm·0.88 mm로 편집해 9개 조건을 통과했다. 두 파라미터를 함께 바꿔 각각의 효과는 분리하지 않았다.
- **보정만으로 남은 문제**　밝기와 거칠기 분포를 맞춘 뒤에도 기울기·거칠기 상관 오차는 0.310이었다. 이 상관 오차를 0.1 이하로 제한한 별도 10개 조건으로 모든 편집을 대조했다. 보정 전후 모두 이 조건에서는 실패했다.
- **구조를 활용한 편집**　같은 보정 곡선을 유지하고 기본 변위를 0.79 mm로 줄였다. 돌출부에서만 같은 미세 필드로 0.40 mm를 더했다. 외부는 `amount = 0.5`로 두어 추가 변위를 0으로 만들었다. 높이의 미세 변화 오차는 0.004 mm 미만이고 상관 오차는 0.002 미만이다. 시드 17의 곡선을 고정해 53에서도 10개 조건을 통과했다. 이는 두 시드의 합성 검산이다.
- **남은 한계**　최종 평균 기울기 오차는 약 0.121 rad, 법선 분포 거리는 0.495였다. 큰 스케일의 거칠기 진폭은 보정 전 0.00220에서 보정 후 0.00468로 원본 0.00212보다 멀어졌다. 법선 기울기 자체와 반사 외관까지 필요한 작업이라면 이 항목을 따로 제한하고 조명과 시점을 바꿔 검토한다. 이 예제의 법선은 생성한 요철에서 계산한다. 독립적인 법선 제어, 시각적 동등성, 여러 해상도에서의 보존은 확인하지 않았다.

## 5. 재검산

작업 트리 루트에서 Node 24와 설치된 작업 공간 의존성을 사용한다. 첫 세 명령에는 원본 재질이 필요 없다.

```sh
node --import tsx --test tests/spatial-analysis/refinement/*.test.* packages/rendering/tests/material-displacement.test.ts
node --import tsx tests/spatial-analysis/refinement/example.mjs
node --import tsx tests/spatial-analysis/refinement/example.mjs --ir
node --import tsx tests/spatial-analysis/dev04/verify.mjs
node --import tsx tests/spatial-analysis/structure/verify.mjs
PH04=../procedural-material-03/artifacts/catalog/04 node --import tsx tests/spatial-analysis/refinement/review.mjs
```

마지막 명령은 로컬 Poly Haven 평가 창과 기존 `artifacts`의 재생 평면이 있어야 한다. 저장된 [관측 수치](evidence-refinement/review.json)만 읽을 때는 이 파일들이 필요 없다. 검산은 새 후보를 등록하거나 원장을 갱신하지 않는다.
