# Spatial Analysis · 기존 엔진 대조와 검산

2027-01-01 · [제안서](proposal.ko.md) · [입력과 계산식](probe.mjs) · [기존 기능 대조](#reuse) · [실행 명령](#commands) · [후속 01 Ultra 전체 분석](analysis.ko.md)

**확인한 범위**　머티리얼 높이 맵과 지형 표고를 같은 단위·위치의 행으로 바꾼 뒤, 한 번 저장한 Everlight 연산 문서로 전체와 지역의 면적 가중 통계를 구했다. 좌표를 맞추는 부분은 실험 코드가 맡았다. 이 검산만으로 공간 입력을 자동 해석하는 프로파일, Descriptor 저장소, 캐시, CLI나 GPU 분석이 구현됐다고 볼 수 없다.

<a id="plane"></a>

## 1. 같은 수치가 다른 공간을 뜻하는 두 경우

2 m × 2 m 영역에서 중심을 원점으로 하고 높이를 `h(x,z) = 0.5 + z/4` m로 정했다. 북쪽은 −Z다. [머티리얼 시편](../../../packages/rendering/src/features/material/bake.ts#L65)은 위에서부터 +Y 쪽을 먼저 읽는다. [지형 격자](../../../packages/engine/src/analysis.ts#L25)는 위에서부터 −Z 쪽을 먼저 읽는다. 실험에서는 두 좌표가 같은 위치를 가리키도록 `z = −y`로 대응시키고, 이를 뒤집은 후보를 별도로 만들었다.

| 대조 | 전체 평균 높이 | 0.5 m 초과 면적률 | 북쪽 평균 | 남쪽 평균 | 내리막 방위 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 지형 표고 | 0.5 m | 50% | 0.375 m | 0.625 m | 0° |
| 축을 맞춘 머티리얼 높이 | 0.5 m | 50% | 0.375 m | 0.625 m | 0° |
| 남북이 뒤집힌 머티리얼 높이 | 0.5 m | 50% | 0.625 m | 0.375 m | 180° |

[검산](probe.mjs#L105)은 4², 8², 16², 32²에서 일치했다. 축을 맞춘 두 높이 배열은 모든 셀에서 같았다. 방위는 채널을 정렬한 뒤 같은 지형 미분 규칙을 적용한 값이다. 서로 뒤집힌 후보의 평균·면적률·경사각이 같아도 북쪽 평균은 0.25 m 차이가 난다. 위치와 방향을 보존하는 평가에는 지역과 축에 대한 관측이 필요하다.

두 번째 대조는 높이 배열을 그대로 두고 셀 간격만 두 배로 해석했다. 원래 경사각은 **14.03624°**, 같은 높이 변화가 두 배 길이에 걸치는 경우는 **7.12502°**였다. 각각 `atan(1/4)`, `atan(1/8)`을 도로 변환한 값과 0.00001° 이내에서 일치했다. 앞의 네 해상도 검사는 물리 영역을 유지했다. 이 대조에서는 영역이 달라졌다. 두 경우를 구별하려면 해상도와 간격을 함께 기록해야 한다.

### 행과 연산 문서에 무엇이 담겼나

1. [두 입력 경로](probe.mjs#L71)에서 `material.surface.of` · `material.bakeMaterial` · `material.materialSamples`와 `everlight.sampleTerrainGrid`를 사용했다. 표본은 셀 중심, 가중치는 바닥에 투영한 면적이다. 실제 지형의 경사진 표면적을 계산하지 않았다.
2. [입력 스키마와 합성식](probe.mjs#L17)에서 유효하고 면적이 양수인 표본만 고른다. 평균은 `Σ(높이 × 면적) / Σ면적`, 면적률은 `Σ(조건을 만족하는 면적) / Σ유효 면적`이다. 같은 함수를 전체, 북쪽과 남쪽에 다시 합성한다.
3. [컴파일과 재실행](probe.mjs#L64)에서 `operation.compile`의 `document`만 JSON으로 왕복한다. 입력 스키마를 다시 제공해 컴파일하고 `operation.execute`에 각 입력을 전달한다. 이 문서는 **관측식**이다. 측정된 배열, 입력 스키마 객체나 완성된 Spatial Descriptor는 포함하지 않는다.
4. [불균일한 가중치와 결측](probe.mjs#L155)에서 유효한 두 높이 0.25 m와 0.75 m의 면적을 1 m²와 3 m²로 주면 평균은 0.625 m, 면적률은 75%다. 유효하지 않은 큰 값과 면적 0인 행은 분모에서 제외한다. 북쪽에 유효한 값이 없으면 개수와 면적은 0이고 평균과 비율은 `null`이다. 음수 면적은 입력에서 거부했다.
5. [3D 독립 대조](probe.mjs#L145)에서는 같은 높이식을 2×2×2 격자에 올렸다. `field.gradient`로 원점에서 구한 기울기는 [0, 0, 0.25]였다. 3D 입력에는 기존 필드 함수를 직접 사용했다. 2D의 행 집계가 모든 3D 관측을 지원한다는 증거로 사용하지 않는다.

<a id="target"></a>

### 원본 없이도 목표 범위를 평가할 수 있는가

[별도 평가식](probe.mjs#L90)은 앞에서 측정한 북쪽 평균 높이만 입력으로 받는다. 허용 범위를 0.25~0.50 m로 정하고 `operation.math.clampTo`로 구한 범위 안의 가장 가까운 값을 측정값에서 뺐다. 축이 맞으면 위반량은 0, 뒤집으면 +0.125 m였다. 0.125 m를 입력한 대조는 −0.125 m, 유효 표본이 없는 북쪽은 `null`이었다. 이 기준은 연산의 방향을 확인하기 위해 정했다. 평가식을 실행할 때 이미지를 다시 읽거나 생성 IR을 고치지 않는다.

<a id="conditions"></a>

## 2. 값에 앞서 비교 조건을 확인한다

[검산의 관측 요구](probe.mjs#L177)에 높이 채널, 북쪽 −Z, 셀 중심 표본, 높이 오차 상한 1 mm를 지정했다. `observation.match`는 조건이 같고 오차 상한 0.5 mm를 보장한 제공안을 받아들였다. +Z를 북쪽으로 선언하고 0.5 mm **추정치**만 제공하자 `condition`과 `estimate`가 함께 반환됐다. 수치는 계약을 시험하기 위한 입력이다. 코드가 표본을 보고 실제 오차나 방향을 알아낸 것은 아니다. 따라서 잘못 붙인 메타데이터를 잡으려면 1절 같은 수치 대조도 필요하다.

`observation.atLeast`의 하한을 0.7로 놓고 [0.4, 0.6]에서 거짓, [0.6, 0.8]에서 보류, [0.7, 0.8]에서 참을 확인했다. 저해상도 결과의 추정 평균만 보고 세밀한 분석을 생략할 수는 없다. 결정할 수 있는 범위를 증명할 때 이 구간 판정을 재사용한다.

<a id="reuse"></a>

## 3. 현행 경로와 남은 공백

[설계 헌법 제14장](../../../rules/constitution/README.md#L711)을 기준으로 실제 소유자가 있는 계산부터 조사했다. 아래 표에는 소스에서 확인한 기능과 첫 구현 전에 확인할 사항을 나눴다. 실행한 대조와 시험은 1·2·4절에 한정한다.

| 책임 | 기존 경로 | 더 필요한 근거 또는 연결 |
| --- | --- | --- |
| 공간과 관측 | [좌표 변환](../../../packages/engine/src/spatial/index.ts#L326), [관측 시점 고정](../../../packages/engine/src/observation/index.ts#L44), [요구와 제공의 대조](../../../packages/engine/src/observation/match.ts#L54) | 요청·제공 조건에 표본 위치, 측도, 필터, 물리 대역과 오차 근거를 매핑한다. 조건 대조와 접근 권한 검사를 각각 적용한다. |
| 2D 필드와 표면 | [격자·단위·보간·경계](../../../packages/engine/src/field/scalar.ts#L51), [단건·일괄 읽기](../../../packages/engine/src/field/index.ts#L67), [연산에서 읽는 포트](../../../packages/engine/src/field/operations.ts#L12) | 인라인 스칼라 격자는 [65,536개](../../../packages/engine/src/field/scalar.ts#L16) 제한이 있다. 큰 이미지를 통째로 선언에 넣기 전에 창·타일 변환과 이웃 경계를 시험한다. |
| 지형과 3D 필드 | [지형 미분과 배수](../../../packages/engine/src/analysis.ts#L87), [부피장 기울기](../../../packages/engine/src/field/volume.ts#L323), [벡터장 발산과 회전](../../../packages/engine/src/field/volume.ts#L351) | 지형의 단측·중앙 차분과 삼선형 보간의 미분은 경계와 위치에 따라 다를 수 있다. 같은 이름만으로 섞지 않는다. |
| 기하 | [`operation.geometry` 공개 목록](../../../packages/engine/src/operation/geometry.ts#L288), [면적·중심·닫힌 입체 부피](../../../packages/engine/src/operation/analysis.ts#L56), [근접점·교차](../../../packages/engine/src/operation/analysis.ts#L108) | 기하 질의를 재사용한다. 특징 분포와 메시·점군 비교에는 표면 표본의 가중치와 양방향 거리 정의가 추가로 필요하다. |
| 이미지와 재질 | [원본과 공통 격자](../../../packages/rendering/src/features/material/research-samples.ts#L164), [히스토그램·대역·상관·구조](../../../packages/rendering/src/features/material/research-metrics.ts#L26), [기존 재질 대조 실험](../composable-learning/texture-analysis/proposal.ko.md#probe) | 2×2 잔차 에너지로 놓친 주기를 기존 실험으로 재현했다. 채널 해석과 원본 검증은 도메인에 둔다. 내부 측정 함수를 개별 공개 프로파일로 쓸 수 있는지 구별한다. |
| 주파수와 GPU | [고정 64² 창의 공개 대역·상관](../../../packages/rendering/src/representation/domains/spatial.ts#L83), [수면용 CPU 역변환](../../../packages/rendering/src/features/water/fourier.ts#L14), [GPU 푸리에 패스](../../../packages/rendering/src/features/water/fourier.ts#L59), [머티리얼 베이크](../../../packages/rendering/src/features/material/device-bake.ts#L220) | 초기에는 실수 입력의 크기 스펙트럼을, [후속 실험](analysis-evidence.ko.md#controls)에서는 공개 전력·상관과 [국소 래스터 갱신](analysis-evidence.ko.md#cost)을 검증했다. 일반 격자·정규화·창·위상과 장치 간 정밀도는 추가 검증 대상이다. |
| 선언·통계·비용 | [연산 입력과 계획](../../../packages/engine/src/operation/plan.ts#L39), [컬렉션 집계](../../../packages/engine/src/operation/collection.ts#L159), [실행 측정](../../../packages/engine/src/operation/profile.ts#L16), [행 단위 갱신](../../../packages/engine/src/composition/materialized.ts#L148) | 스칼라 집계와 질의는 기존 IR로 구성한다. 행 단위 갱신만으로 이웃 참조나 전역 변환의 영향 범위를 보장할 수 없다. 실제 장치 시간과 메모리는 별도 계측한다. |
| Metrics와 Query | [`metrics.define` · `metrics.view` · 02 작업본](baseline.ko.md#L9) (`../../../packages/engine/src/metrics/expression.ts#L26`), [`query.rows`](../../../packages/engine/src/declaration/query.ts#L20), [조회 권한 · 02 작업본](baseline.ko.md#L13) (`../../../packages/engine/src/metrics/measurement-access.ts#L96`) | 월드의 가시 엔티티와 정적 표본을 구분한다. 정적 행은 `operation.inputs`로 받는다. 실험별 Descriptor·대형 결과물·계측 수치를 잇는 조회는 후속 설계다. |

[기존 줄무늬 실험](../composable-learning/texture-analysis/probe.mjs)은 색 분포가 같은 두 패턴의 주파수·자기상관과 오차 정렬을 확인한다. 이번 실험은 좌표계, 면적 가중치, 지역과 결측을 추가로 확인한다. 두 실험 모두 합성 입력을 사용한다. [실제 Poly Haven 개발 자료의 검산](../composable-learning/review-revised.ko.md#L20)은 별도 기록이다.

<a id="commands"></a>

## 4. 다시 실행하기

2027-01-01, Node.js 22.16.0, 작업 트리의 소스에서 확인했다. 저장소 루트에서 의존성이 설치된 상태로 실행한다. 검산 스크립트는 참조 이미지나 장치를 요구하지 않는다.

```sh
node --import tsx docs/features/spatial-analysis/probe.mjs
node --import tsx docs/features/composable-learning/texture-analysis/probe.mjs
node --import tsx --test tests/analysis.test.ts \
  tests/composition-field-{surface,batch}.test.ts \
  tests/operation-analysis{,-geometry}.test.ts \
  tests/modeling-{surface,distance}-volume.test.ts \
  tests/metric-expression-{projection,publication}.test.ts \
  packages/rendering/tests/procedural-research-{quality,evidence,benchmark}.test.ts
```

이 초기 대조에서 두 스크립트의 단언이 모두 통과했고, 선택한 기존 시험은 **59개 통과, 실패·건너뜀 0개**였다. 전체 엔진 회귀, GPU, 희소·스트리밍·증분 실행, 실제 A/B/C 비용과 독립 시각 평가는 실행하지 않았다. [후속 검산](analysis-evidence.ko.md#replay)은 별도 집계했다.
