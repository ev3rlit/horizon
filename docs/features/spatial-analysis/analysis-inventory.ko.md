# Spatial Analysis 01 Ultra 기능 대응표

[전체 결론](analysis.ko.md) · [실행 구조](analysis-architecture.ko.md) · [실험](analysis-evidence.ko.md) · [제안 원문](original.ko.txt) · [누락·공개 경로 검산](inventory.check.mjs)

## 읽는 법

원문 번호와 이름은 추적용이다. 구현 이름은 마지막 열의 실제 소스를 따른다. 각 행은 적힌 입력과 결과 범위에서 우선할 작업 하나를 분류한다. **직접**은 해당 범위의 공개 기능을 그대로 사용, **합성**은 기존 함수와 유한 표본의 조합, **공개**는 내부 구현 또는 오프라인 도구의 공개·일반화, **확장**은 기존 기능의 입력·결과·실행 계약 확장, **신규**는 조사한 경로에서 일반형에 필요한 기본 연산을 찾지 못한 경우, **중복**은 별도 커널이 불필요한 경우다. 제안 이름과 같은 공개 API가 있다는 뜻으로 읽지 않는다.

합성에는 세 경로가 있다. [행과 수식](../../../packages/engine/src/operation/collection.ts#L25)은 저장할 수 있는 선언으로, [래스터 단계](../../../packages/rendering/src/features/material/runtime-raster.ts#L6)는 전용 데이터로, 서로 다른 자료형 사이의 변환·순회·버퍼 준비는 호스트 결합으로 본다. 전수 쌍 비교는 표본 수의 제곱만큼 비교하며, 수식이 존재해도 모든 중첩이 단일 계획에서 실행되거나 색인을 사용한다는 보장은 없다. 각 행은 소스 대조이며 실행한 항목은 아래 명령과 실험 문서에서 구별한다.

## 재사용 우선순위를 바꾸는 근거

1. [material 공개 경로](../../../packages/rendering/src/features/material/index.ts#L47)와 [runtime](../../../packages/rendering/src/features/material/runtime.ts#L4)을 따라가면 침식·팽창·거리·연결 성분·변경 영역 처리가 이미 있다. 생성과 관측이 같은 경계 규약을 공유할 수 있다. [이미지 마스크](../../../packages/rendering/src/features/material/image-filter.ts#L38)의 시각용 값과 원래 라벨·거리를 구분한다.
2. [representation 통계](../../../packages/rendering/src/representation/statistics.ts#L15)는 [재질 내부 상관 구현](../../../packages/rendering/src/representation/domains/spatial.ts#L2)을 사용한다. 수학적 공통 부분을 하위에 두면 이 의존과 재구현을 함께 줄일 수 있다. [물 표면의 역변환](../../../packages/rendering/src/features/water/fourier.ts#L14), [64² 분리 DFT](../../../packages/rendering/src/representation/domains/spatial.ts#L76), [재질 2×2 잔차](../../../packages/rendering/src/features/material/research-metrics.ts#L44)는 서로 다른 출력을 낸다. 마지막 두 결과는 위상 복원에 쓸 수 없다.
3. 메트릭 분위수는 올림 순위, 재질은 선형 보간, 래스터의 [range](../../../packages/rendering/src/features/material/runtime-raster.ts#L281)는 반올림 순위다. 예컨대 [0,10]의 중앙값이 각각 0, 5, 10에 대응한다. range는 선택한 값으로 다시 정규화하므로 순위값 자체를 반환하지 않는다. 비교 가능성의 기준은 연산 이름과 함께 추정 규약이다.
4. [지형 분석](../../../packages/engine/src/analysis.ts#L87), [높이 래스터](../../../packages/rendering/src/features/terrain/flow.ts#L155), [재질 필터](../../../packages/rendering/src/features/material/runtime-raster.ts#L132), [보간 격자](../../../packages/rendering/src/features/field/raster.ts#L311)는 기울기 계산을 반복한다. 한쪽 차분, 외삽 고정, 반복, 보간의 차이가 있으므로 내부 공식을 공유하더라도 경계와 단위는 보존한다.
5. [계측의 Welford](../../../packages/engine/src/metrics/query.ts#L38), [재질의 온라인 교차 모멘트](../../../packages/rendering/src/features/material/research-metrics.ts#L70), [표현 타일의 병합](../../../packages/rendering/src/representation/statistics.ts#L136)에서 공통으로 필요한 값은 유효 측도·평균·중심 모멘트다. 최종 표준편차나 타일별 상관계수를 단순 평균할 수 없다. FFT·연결 성분에도 이 병합 규칙을 적용할 수 없다.

## 공개 경로와 소유 범위

검산은 패키지 진입점에서 대표 함수의 존재를 검사한다. 내부 파일의 `export`만으로 공개 기능이라 판정하지 않았다.

| 공개 경로 | 확인한 범위 | 이 경로에서 구한 한계 |
|---|---|---|
| `everlight-engine/operation` | collection의 avg·groupBy·zip·flatMap과 geometry의 면적·체적·교점 | [벡터 차원](../../../packages/engine/src/operation/vector.ts#L7)은 2~4로 제한된다. 긴 특징 벡터는 행 축약이 필요하다. |
| `everlight-engine/field` | gradient·divergence·curl | [Jacobian](../../../packages/engine/src/field/volume.ts#L328)은 내부 계산이다. |
| `@everlight/rendering/features` | 2D 표본·배수·기울기·푸리에 역변환 | [격자](../../../packages/rendering/src/features/field/raster.ts#L85)는 원점과 정방 간격을 갖는다. |
| `@everlight/rendering/material` | processRaster·createRasterProcessor·compareMaterial | [연구용 공개 목록](../../../packages/rendering/src/features/material/research.ts#L1)에 pearson·quantile은 없다. [라벨](../../../packages/rendering/src/features/material/runtime-raster.ts#L211)과 [최근접 키](../../../packages/rendering/src/features/material/runtime-raster.ts#L248)는 Float32 정수 정밀도로 2²⁴칸을 넘기지 못한다. |
| `@everlight/rendering/representation` | statistics의 spatial·compareSpatial | [입력 창](../../../packages/rendering/src/representation/domains/spatial.ts#L83)은 부분 패치로 나눌 수 있지만 전체 64²를 중복·누락 없이 채워야 한다. 이때 모집단 분산도 직접 반환한다. |
| `@everlight/rendering/lighting` | [조명 정책과 투영, 캐시](../../../packages/rendering/src/lighting/index.ts#L1) | [필름 비교](../../../packages/rendering/src/lighting/metrics.ts#L380)와 [품질 판단](../../../packages/rendering/src/lighting/metrics.ts#L432)은 이 진입점에 노출되지 않는다. |

재질 도메인에는 [원본 식별·검증](../../../packages/rendering/src/features/material/research-reference.ts#L90), [조건 행렬](../../../packages/rendering/src/features/material/research-benchmark.ts#L89), [외관 투표 집계](../../../packages/rendering/src/features/material/research-benchmark.ts#L193), [구조·파라미터 후보 탐색](../../../packages/rendering/src/features/material/research-search.ts#L174)까지 있다. 기존 후보 탐색은 호스트가 지정한 구조와 슬롯, 자원 제약을 소비한다. 공간 관측 계층은 측정 결과만 반환하고, 이 실험에서는 탐색이나 투표를 실행하지 않았다.

## 4 · 6 · 7 공간과 비교 계약

시간은 [시계 변환](../../../packages/engine/src/sequence/clock.ts#L10), 형상은 [변환 역할](../../../packages/engine/src/field/volume.ts#L242), 원점과 격자 간격은 [래스터 정의](../../../packages/rendering/src/features/field/raster.ts#L4)를 따른다. 1D 신호, 2D 격자, 3D 체적과 3D + 시간 관측은 같은 행 축약식에 입력할 수 있다. N차원으로 옮길 수 있는 부분은 표본별 수식과 측도 집계다. 이웃·미분·방향·연결의 의미는 각 표현에 남는다. Float32 격자에 기록된 값은 이후 Float64로 축약해도 원래 양자화 오차가 사라지지 않는다.

### 4.1 지원 데이터 표현

| 원문 항목 | 분류 | 의미와 적용 한계 | 소스 |
|---|---|---|---|
| `Scalar Field` | 직접 | 2D 스칼라 및 3D 체적의 표본화·보간을 재사용한다. | [격자](../../../packages/engine/src/field/scalar.ts#L51) [체적격자](../../../packages/engine/src/field/volume.ts#L29) |
| `Vector Field` | 직접 | 3개 성분과 좌표 변환 역할을 명시한다. 법선과 위치는 같은 변환을 쓰지 않는다. | [벡터장](../../../packages/engine/src/field/volume.ts#L78) [변환](../../../packages/engine/src/field/volume.ts#L242) |
| `Tensor Field` | 확장 | 여러 성분을 묶을 수 있다. 텐서 축의 공변·반변 규약과 대칭성 보존이 추가된다. | [벡터장](../../../packages/engine/src/field/volume.ts#L78) [도함수](../../../packages/engine/src/field/volume.ts#L328) |
| `Regular Grid` | 직접 | 정방 간격 2D 또는 3D 규칙 표본. 배열 길이만으로 면적은 알 수 없다. | [생성](../../../packages/rendering/src/features/field/raster.ts#L85) [체적격자](../../../packages/engine/src/field/volume.ts#L29) |
| `Sparse Grid` | 확장 | 블록과 누락 상태는 있다. 희소 셀의 유효 측도와 블록 간 이웃 교환이 필요하다. | [점유](../../../packages/rendering/src/representation/voxel.ts#L99) [보관](../../../packages/rendering/src/representation/archive.ts#L40) |
| `Point Set` · `Point Cloud` | 합성 | 좌표·속성 행으로 사상해 집계한다. 광선 선택용 블록은 범용 이웃 색인을 제공하지 않는다. | [점](../../../packages/rendering/src/representation/points.ts#L32) [행변환](../../../packages/engine/src/operation/collection.ts#L25) |
| `Mesh` | 직접 | 삼각망, 면적·부피·광선 표본을 재사용한다. | [면적](../../../packages/engine/src/operation/analysis.ts#L56) [광선](../../../packages/engine/src/operation/analysis.ts#L130) |
| `Graph` | 확장 | 연결·경로는 도메인별로 나뉘었다. 노드·변 방향과 가중치·중복 규약을 정한다. | [연결체 · 02 작업본](baseline.ko.md#L18) (`../../../packages/engine/src/physics/program-motion.ts#L112`) [경로](../../../packages/engine/src/ai/navigation.ts#L22) |
| `Implicit Function` | 직접 | 거리장과 필드의 위치별 표본을 읽는다. 임의 콜백의 이동성을 보장하지 않는다. | [필드](../../../packages/engine/src/field/volume.ts#L351) [필드식](../../../packages/engine/src/field/operations.ts#L12) |
| `Sampled Function` | 직접 | 지정한 유한 격자에 표본화한다. 축소 전 필터를 확인한다. | [지형격자](../../../packages/engine/src/analysis.ts#L25) [재표본](../../../packages/rendering/src/features/field/raster.ts#L367) |
| `Spatial Collection` | 합성 | 개체의 좌표와 속성을 투영한 뒤 일반 행 연산을 적용한다. | [행질의](../../../packages/engine/src/declaration/query.ts#L20) [행변환](../../../packages/engine/src/operation/collection.ts#L25) |

### 4.3 공통 분석 컨텍스트

| 원문 항목 | 분류 | 의미와 적용 한계 | 소스 |
|---|---|---|---|
| `Coordinate Space` | 직접 | 출발·도착 좌표와 점·벡터 역할을 유지한다. | [좌표](../../../packages/engine/src/spatial/index.ts#L326) [변환](../../../packages/engine/src/field/volume.ts#L242) |
| `Bounds` · `Resolution` · `Spacing` | 합성 | 범위·표본 수·물리 간격을 함께 보존한다. 격자 꼭짓점과 셀 중심에 따라 분모가 달라진다. | [지형격자](../../../packages/engine/src/analysis.ts#L25) [생성](../../../packages/rendering/src/features/field/raster.ts#L85) [체적격자](../../../packages/engine/src/field/volume.ts#L29) |
| `Units` · `Channels` | 확장 | 필드 단위와 채널은 있다. 색 공간, 법선 축, 길이 단위, 추정과 실측을 비교기에 전달해야 한다. | [체적격자](../../../packages/engine/src/field/volume.ts#L29) [채널](../../../packages/rendering/src/features/material/image-channel.ts#L61) |
| `Boundary Mode` | 직접 | 래스터의 clamp·repeat와 필드별 허용 정책을 따른다. 중앙차분의 경계 효과를 명시한다. | [단계](../../../packages/rendering/src/features/material/runtime-raster.ts#L9) [격자](../../../packages/engine/src/field/scalar.ts#L51) |
| `Validity Mask` · `Sampling Weight` | 합성 | 유효 양의 측도만 선별해 분자·분모를 합산한다. 격자 간격이 다르면 셀 개수만 비교하지 않는다. | [가중합](../../../docs/features/spatial-analysis/probe.mjs#L37) [추정](../../../packages/rendering/src/representation/statistics.ts#L107) |

### 6.2 Spatial Fingerprint

| 원문 항목 | 분류 | 의미와 적용 한계 | 소스 |
|---|---|---|---|
| `Spatial Data` | 중복 | 기존 필드·격자·점 표현을 유지한다. 모든 데이터를 하나의 밀집 형식으로 복제할 필요가 없다. | [체적격자](../../../packages/engine/src/field/volume.ts#L29) [점](../../../packages/rendering/src/representation/points.ts#L32) |
| `Spatial Descriptor` | 확장 | 선택한 특징의 레코드는 직렬화 가능하다. 출처·맥락·버전·유효성·대형 결과 참조를 묶는 공통 계약이 필요하다. | [직렬화](../../../packages/rendering/src/representation/statistics.ts#L264) [저장식](../../../docs/features/spatial-analysis/probe.mjs#L64) |
| `Spatial Fingerprint` | 합성 | 선택한 특징을 동일 규약으로 정규화해 저장한다. 서로 다른 입력이 같은 요약을 가질 수 있다. | [행변환](../../../packages/engine/src/operation/collection.ts#L25) [산술](../../../packages/engine/src/operation/math.ts#L17) |
| `Spatial Metrics` | 합성 | 특징별 부호 차와 독립 거리에서 파생 스칼라를 정의한다. | [메트릭식 · 02 작업본](baseline.ko.md#L9) (`../../../packages/engine/src/metrics/expression.ts#L26`) [비교](../../../packages/rendering/src/representation/domains/spatial.ts#L145) |
| `Spatial Profile` | 합성 | 직렬화한 연산 선언을 스키마와 함께 다시 컴파일한다. 모든 공간 커널의 호출까지 저장되지는 않는다. | [입력](../../../packages/engine/src/operation/plan.ts#L39) [저장식](../../../docs/features/spatial-analysis/probe.mjs#L64) |

### 7.2 비교 방식

| 원문 항목 | 분류 | 의미와 적용 한계 | 소스 |
|---|---|---|---|
| `Pointwise` | 합성 | 같은 좌표와 지원 범위에서 쌍별 차를 구한다. | [쌍](../../../packages/engine/src/operation/collection.ts#L113) [산술](../../../packages/engine/src/operation/math.ts#L17) |
| `Statistical` | 합성 | 구간·누적·모멘트별 오차를 유지한다. | [그룹](../../../packages/engine/src/operation/collection.ts#L289) [시계열](../../../packages/engine/src/metrics/query.ts#L32) |
| `Structural` | 직접 | 높이 마스크의 면적·지름·방향 차를 얻는다. | [구조](../../../packages/rendering/src/features/material/research-metrics.ts#L115) [비교](../../../packages/rendering/src/features/material/research-quality.ts#L148) |
| `Spectral` | 직접 | 동일 64² 기준창의 대역 차를 얻는다. | [비교](../../../packages/rendering/src/representation/domains/spatial.ts#L145) |
| `Topological` | 확장 | 라벨 배열 식별자 대신 연결·구멍의 대응 규칙이 필요하다. | [라벨](../../../packages/rendering/src/features/material/runtime-raster.ts#L211) [검사](../../../packages/engine/src/operation/analysis.ts#L193) |
| `Perceptual` | 확장 | 촬영 조건을 맞춘 외관 지표에서 사람 평가와의 관계를 검증해야 한다. | [외관](../../../packages/rendering/src/features/material/research-metrics.ts#L202) |
| `Multi-scale` | 합성 | 공통 대역별로 같은 비교를 반복한다. | [재표본](../../../packages/rendering/src/features/field/raster.ts#L367) [재표본](../../../packages/rendering/src/features/material/research-samples.ts#L282) |
| `Conditional` | 합성 | 영역·채널·마스크 조건을 동일하게 고정한다. | [행변환](../../../packages/engine/src/operation/collection.ts#L25) [가중합](../../../docs/features/spatial-analysis/probe.mjs#L37) |

## 5 · 7.1 · 10 공통 분석 함수

원문 후보 113개를 각각 대조했다. 직접 23개, 합성 71개, 공개 7개, 확장 8개, 신규 2개, 중복 2개다. 이 집계에서 도메인 항목과 단계별 재분류를 제외했다.

### 5.1 Statistical Analysis

| 원문 항목 | 분류 | 의미와 적용 한계 | 소스 |
|---|---|---|---|
| `mean` | 직접 | 산술평균은 avg, 빈 집합은 null. 면적 가중 평균은 합 두 개와 분모 검사로 구성한다. | [집계](../../../packages/engine/src/operation/collection.ts#L159) |
| `median` | 합성 | 표본 정렬 후 중앙 순위를 취한다. 짝수일 때 두 값의 평균과 하위 순위는 다르다. | [정렬](../../../packages/engine/src/operation/collection.ts#L325) [시계열](../../../packages/engine/src/metrics/query.ts#L32) |
| `variance` | 합성 | 평균을 뺀 제곱의 평균. 시계열은 모집단 분산, 표본 보정·가중치는 따로 선언한다. | [집계](../../../packages/engine/src/operation/collection.ts#L159) [시계열](../../../packages/engine/src/metrics/query.ts#L32) |
| `standardDeviation` | 합성 | 같은 분모의 분산에 제곱근. 분산이 유효할 때만 계산한다. | [제곱근](../../../packages/engine/src/operation/math.ts#L42) [시계열](../../../packages/engine/src/metrics/query.ts#L32) |
| `histogram` | 합성 | 고정 경계에 따라 구간을 부여하고 개수를 센다. 빈 구간도 보존한다. 계측 버킷의 축과 구별한다. | [그룹](../../../packages/engine/src/operation/collection.ts#L289) [계측버킷](../../../packages/engine/src/metrics/schema.ts#L39) |
| `quantile` | 공개 | 정렬 표본의 선형 보간을 일반화한다. 계측의 올림 순위와 raster 범위 조정의 최근접 순위가 다르다. | [분위수](../../../packages/rendering/src/features/material/research-samples.ts#L104) [시계열](../../../packages/engine/src/metrics/query.ts#L32) |
| `skewness` | 합성 | 중심 3차 모멘트 / σ³. 상수 입력은 미정으로 남긴다. | [산술](../../../packages/engine/src/operation/math.ts#L17) [집계](../../../packages/engine/src/operation/collection.ts#L159) |
| `kurtosis` | 합성 | 중심 4차 모멘트 / σ⁴. 초과 첨도는 3을 뺀다는 규약이 필요하다. | [산술](../../../packages/engine/src/operation/math.ts#L17) [집계](../../../packages/engine/src/operation/collection.ts#L159) |
| `entropy` | 합성 | 양의 확률만 −Σp log p, 로그 밑과 구간을 고정한다. | [각·지수·로그](../../../packages/engine/src/operation/math.ts#L73) [분기](../../../packages/engine/src/operation/logic.ts#L21) |
| `covariance` | 합성 | 정렬된 관측 쌍에서 중심화한 곱의 평균. 두 채널의 유효 영역을 교집합으로 좁힌다. | [쌍](../../../packages/engine/src/operation/collection.ts#L113) [집계](../../../packages/engine/src/operation/collection.ts#L159) |
| `jointDistribution` | 합성 | 같은 위치의 두 구간을 복합 키로 집계한다. co-occurrence는 오프셋이 추가된다. | [그룹](../../../packages/engine/src/operation/collection.ts#L289) [쌍](../../../packages/engine/src/operation/collection.ts#L113) |
| `conditionalDistribution` | 합성 | 조건으로 거른 뒤 남은 질량으로 재정규화한다. 빈 조건은 판정 불가다. | [행변환](../../../packages/engine/src/operation/collection.ts#L25) [그룹](../../../packages/engine/src/operation/collection.ts#L289) |
| `localStatistics` | 합성 | 유한한 영역별 집계 또는 창별 필터. 이동창 상태의 자동 재사용은 별도 문제다. | [행변환](../../../packages/engine/src/operation/collection.ts#L25) [그룹](../../../packages/engine/src/operation/collection.ts#L289) |

### 5.2 Frequency Analysis

| 원문 항목 | 분류 | 의미와 적용 한계 | 소스 |
|---|---|---|---|
| `fft` | 합성 | 비정규화 복소 역변환 앞뒤에 켤레를 적용하면 정방 2ⁿ 격자의 순변환이다. 버퍼 준비는 호스트 몫이다. | [역변환](../../../packages/rendering/src/features/water/fourier.ts#L14) |
| `powerSpectrum` | 합성 | 실수·허수 제곱합을 표본 수 제곱으로 나누면 이산 모드별 평균제곱 기여량이다. 공개 64² 결과는 이미 구간화됐다. | [역변환](../../../packages/rendering/src/features/water/fourier.ts#L14) [DFT](../../../packages/rendering/src/representation/domains/spatial.ts#L76) |
| `radialSpectrum` | 합성 | 24개 출력을 옥타브별 4방향 합으로 축약한다. 밀도는 각 환대의 폭 또는 모드 수 규약이 필요하다. | [공간통계](../../../packages/rendering/src/representation/domains/spatial.ts#L83) [DFT](../../../packages/rendering/src/representation/domains/spatial.ts#L76) |
| `directionalSpectrum` | 합성 | 같은 각의 옥타브들을 더한다. 파수 방향은 줄무늬의 접선과 수직이다. | [공간통계](../../../packages/rendering/src/representation/domains/spatial.ts#L83) [DFT](../../../packages/rendering/src/representation/domains/spatial.ts#L76) |
| `frequencyBands` | 직접 | 64² 한정 평균 제거 후 6옥타브 × 4방향 에너지. DC, 위상, 사용자 경계는 반환하지 않는다. | [공개경로](../../../packages/rendering/src/representation/statistics.ts#L15) [DFT](../../../packages/rendering/src/representation/domains/spatial.ts#L76) |
| `dominantFrequency` | 합성 | 순변환 후 DC를 제외한 최대 전력의 파수를 선택한다. 대역 합만으로 정확한 주기를 복원할 수 없다. | [역변환](../../../packages/rendering/src/features/water/fourier.ts#L14) [정렬](../../../packages/engine/src/operation/collection.ts#L325) |
| `spectralSlope` | 합성 | 양수 대역에서 log 주파수 대비 log 전력의 회귀 기울기. 대역 합과 평균 전력을 혼용하지 않는다. | [각·지수·로그](../../../packages/engine/src/operation/math.ts#L73) [집계](../../../packages/engine/src/operation/collection.ts#L159) |
| `spectralEntropy` | 합성 | 전력을 총합으로 나눠 엔트로피를 구한다. 상수창의 AC 총합은 0이다. | [공간통계](../../../packages/rendering/src/representation/domains/spatial.ts#L83) [각·지수·로그](../../../packages/engine/src/operation/math.ts#L73) |
| `wavelet` | 확장 | 2×2 평균의 잔차 에너지는 이미 있다. Haar의 세 상세 방향과 부호를 보존하려면 계수 출력과 홀수 길이 처리를 정한다. | [잔차](../../../packages/rendering/src/features/material/research-metrics.ts#L44) [분할](../../../packages/engine/src/operation/collection.ts#L121) |
| `spectralAnisotropy` | 합성 | 방향별 전력으로 두 배 각의 원형 평균 길이를 구한다. 네 방향의 분해능에 한계가 있다. | [DFT](../../../packages/rendering/src/representation/domains/spatial.ts#L76) [삼각함수](../../../packages/engine/src/operation/math.ts#L61) |

### 5.3 Spatial Correlation

| 원문 항목 | 분류 | 의미와 적용 한계 | 소스 |
|---|---|---|---|
| `autocorrelation` | 직접 | 64²의 x,y축 1·2·4·8칸 이동마다 겹치는 쌍의 Pearson 계수와 상수 플래그. 주기 래핑은 하지 않는다. | [공간통계](../../../packages/rendering/src/representation/domains/spatial.ts#L83) [Pearson](../../../packages/rendering/src/features/material/research-metrics.ts#L70) |
| `crossCorrelation` | 공개 | 두 필드의 이동 상관은 내부 함수가 계산한다. 재질 비교는 정해진 채널의 상관 차만 노출한다. | [Pearson](../../../packages/rendering/src/features/material/research-metrics.ts#L70) [높이](../../../packages/rendering/src/features/material/research-quality.ts#L185) |
| `correlationLength` | 합성 | 관측한 상관값이 처음 기준 이하가 되는 거리. 구간 내 교차가 없으면 하한만 보고하고 간격을 곱한다. | [공간통계](../../../packages/rendering/src/representation/domains/spatial.ts#L83) |
| `pairCorrelation` | 합성 | 자기 자신을 제외한 거리 구간별 쌍을 밀도와 고리 면적으로 나눈다. 유한 관측창 가장자리 보정은 별도다. | [펼치기](../../../packages/engine/src/operation/collection.ts#L64) [정규화](../../../packages/engine/src/operation/vector.ts#L69) |
| `variogram` | 합성 | 거리별 (값 차이)² 평균의 절반. 쌍수와 방향도 남긴다. | [쌍](../../../packages/engine/src/operation/collection.ts#L113) [산술](../../../packages/engine/src/operation/math.ts#L17) |
| `coOccurrence` | 합성 | 이동시켜 정렬한 두 범주의 결합 빈도. 대칭화 여부와 유효 쌍만 반영한다. | [쌍](../../../packages/engine/src/operation/collection.ts#L113) [그룹](../../../packages/engine/src/operation/collection.ts#L289) |
| `spatialCovariance` | 합성 | 거리별 중심화 곱의 평균. 전역 평균과 겹침 영역 평균을 구분한다. | [펼치기](../../../packages/engine/src/operation/collection.ts#L64) [집계](../../../packages/engine/src/operation/collection.ts#L159) |
| `moransI` | 합성 | 중심 편차의 가중쌍 합 / 편차 제곱합 × N/가중치 합. 자기 가중치와 고립점 정책을 명시한다. | [펼치기](../../../packages/engine/src/operation/collection.ts#L64) [집계](../../../packages/engine/src/operation/collection.ts#L159) |
| `ripleyK` | 합성 | 평면 균질 과정에서 거리 r 이내 순서쌍 수 × 면적 / N(N−1). 경계 보정과 비균질 과정은 별도 가정이다. | [펼치기](../../../packages/engine/src/operation/collection.ts#L64) [정규화](../../../packages/engine/src/operation/vector.ts#L69) |

### 5.4 Gradient & Differential Analysis

| 원문 항목 | 분류 | 의미와 적용 한계 | 소스 |
|---|---|---|---|
| `gradient` | 직접 | 2D 등간격 중앙차분 또는 3D 보간장 미분. 좌표 변환 시 기울기를 역전치로 옮긴다. | [필터](../../../packages/rendering/src/features/material/runtime-raster.ts#L132) [필드](../../../packages/engine/src/field/volume.ts#L351) |
| `gradientMagnitude` | 직접 | 높이 래스터의 두 미분 성분의 노름. 경사각으로 변환하려면 arctan이 필요하다. | [경사](../../../packages/rendering/src/features/terrain/flow.ts#L155) [벡터](../../../packages/engine/src/operation/vector.ts#L60) |
| `gradientDistribution` | 합성 | 물리 간격으로 미분한 뒤 크기 또는 성분별 구간화. 무효 이웃을 먼저 제외한다. | [필터](../../../packages/rendering/src/features/material/runtime-raster.ts#L132) [그룹](../../../packages/engine/src/operation/collection.ts#L289) |
| `divergence` | 직접 | 3D 벡터장 Jacobian의 대각합. 관측 공간의 축과 단위를 맞춘다. | [발산·회전](../../../packages/engine/src/field/volume.ts#L406) |
| `curl` | 직접 | 3D 오른손 좌표계에서 교차 편미분의 차. 좌표계의 반전이 부호에 영향을 준다. | [발산·회전](../../../packages/engine/src/field/volume.ts#L406) |
| `laplacian` | 직접 | 등간격 높이 격자의 5점 차분 / 간격². 지형 분석과 렌더링의 외곽 처리가 다르다. | [곡률](../../../packages/rendering/src/features/terrain/flow.ts#L158) [지형행](../../../packages/engine/src/analysis.ts#L87) |
| `hessian` | 합성 | 축별 차분을 재적용해 2차 및 혼합 편미분을 모은다. 두 번의 중앙차분은 한 칸 5점식과 다르다. | [필터](../../../packages/rendering/src/features/material/runtime-raster.ts#L132) [격자결합](../../../packages/rendering/src/features/field/raster.ts#L335) |
| `curvature` | 직접 | 매개 곡면 곡률을 직접 계산한다. 높이장의 라플라시안을 일반 곡면의 평균 곡률로 해석할 수 없다. | [곡률](../../../packages/engine/src/operation/surface.ts#L68) [곡률](../../../packages/rendering/src/features/terrain/flow.ts#L158) |
| `jacobian` | 공개 | 벡터장 편도함수의 열은 내부에 있다. 발산·회전 결과만으로 전체 행렬을 복원할 수 없다. | [도함수](../../../packages/engine/src/field/volume.ts#L328) [발산·회전](../../../packages/engine/src/field/volume.ts#L406) |
| `structureTensor` | 합성 | 기울기 외적의 각 성분을 같은 창으로 평활한다. 2×2 고윳값 차로 선형성을 추정한다. | [필터](../../../packages/rendering/src/features/material/runtime-raster.ts#L132) [격자결합](../../../packages/rendering/src/features/field/raster.ts#L335) [커널](../../../packages/rendering/src/features/material/runtime-raster.ts#L160) |

### 5.5 Density & Neighborhood Analysis

| 원문 항목 | 분류 | 의미와 적용 한계 | 소스 |
|---|---|---|---|
| `density` | 합성 | 유효한 점의 개수 / 면적·체적. 격자 값의 단순 평균과 단위가 다르다. | [축약](../../../packages/engine/src/operation/collection.ts#L220) [가중합](../../../docs/features/spatial-analysis/probe.mjs#L37) |
| `localDensity` | 합성 | 구역 또는 반경별 계수 / 유효 면적. 잘린 창을 보정한다. | [행변환](../../../packages/engine/src/operation/collection.ts#L25) [그룹](../../../packages/engine/src/operation/collection.ts#L289) |
| `kernelDensity` | 합성 | 거리별 정규화 커널의 가중합. 대역폭과 차원에 따라 분모를 정한다. | [펼치기](../../../packages/engine/src/operation/collection.ts#L64) [각·지수·로그](../../../packages/engine/src/operation/math.ts#L73) |
| `nearestNeighbor` | 직접 | 래스터의 임계점 집합에서 최근접의 1부터 시작하는 인덱스. 점 블록의 광선 선택은 임의 점 KNN과 다르다. | [최근접](../../../packages/rendering/src/features/material/runtime-raster.ts#L241) [선택](../../../packages/rendering/src/representation/points.ts#L117) |
| `neighborDistribution` | 합성 | 각 중심에서 이웃 수·거리 통계를 다시 분포로 모은다. | [펼치기](../../../packages/engine/src/operation/collection.ts#L64) [그룹](../../../packages/engine/src/operation/collection.ts#L289) |
| `radiusNeighbors` | 합성 | 한 중심에서 거리 ≤ r인 유한 점 목록을 필터링한다. 공간 색인을 요구하지 않는다. | [행변환](../../../packages/engine/src/operation/collection.ts#L25) [정규화](../../../packages/engine/src/operation/vector.ts#L69) |
| `kNearestNeighbors` | 합성 | 중심별로 거리·안정 ID 순 정렬 후 k개 제한. 전수 비교의 규모 한계가 남는다. | [정렬](../../../packages/engine/src/operation/collection.ts#L325) [정규화](../../../packages/engine/src/operation/vector.ts#L69) |
| `clusterDistribution` | 합성 | 이진 격자 성분별 면적 분포. 임의 점 군집은 거리·최소량·연결의 정의가 추가된다. | [라벨](../../../packages/rendering/src/features/material/runtime-raster.ts#L211) [그룹](../../../packages/engine/src/operation/collection.ts#L289) |
| `occupancy` | 직접 | 복셀 구간별 점유·비점유·미상·미제공을 구분해 센다. 미상을 빈 공간으로 간주하지 않는다. | [점유](../../../packages/rendering/src/representation/voxel.ts#L99) |
| `coverage` | 직접 | 조건이 일치하는 표본에서 가중 피복률을 구한다. 다층 중첩에는 공동 표본이 필요하다. | [추정](../../../packages/rendering/src/representation/statistics.ts#L107) [관측](../../../packages/rendering/src/representation/statistics.ts#L159) |
| `distanceField` | 직접 | 2D 임계점 집합 거리(m) 또는 구·폐곡면의 부호 거리. 부호와 대상의 정의를 구분한다. | [최근접](../../../packages/rendering/src/features/material/runtime-raster.ts#L241) [발산·회전](../../../packages/engine/src/field/volume.ts#L406) |

### 5.6 Topology & Connectivity

| 원문 항목 | 분류 | 의미와 적용 한계 | 소스 |
|---|---|---|---|
| `connectedComponents` | 직접 | 2D 임계 마스크 4/8 연결과 repeat/clamp 지원. 라벨은 최소 선형 주소 기반이며 0은 배경이다. | [파이프라인](../../../packages/rendering/src/features/material/runtime-raster.ts#L264) [라벨](../../../packages/rendering/src/features/material/runtime-raster.ts#L211) |
| `componentDistribution` | 합성 | 배경을 제외하고 라벨별 셀 수 × 셀 면적을 분포로 모은다. | [라벨](../../../packages/rendering/src/features/material/runtime-raster.ts#L211) [그룹](../../../packages/engine/src/operation/collection.ts#L289) |
| `connectivity` | 합성 | 두 표본의 양의 라벨 일치로 연결성을 검사한다. 물리 구조의 활성 연결도 따로 존재한다. | [라벨](../../../packages/rendering/src/features/material/runtime-raster.ts#L211) [연결체 · 02 작업본](baseline.ko.md#L18) (`../../../packages/engine/src/physics/program-motion.ts#L112`) |
| `skeletonize` | 공개 | 오프라인 도구의 반복 세선화를 분리해야 한다. 종료와 경계 보존을 시험해야 한다. | [오프라인골격](../../../docs/features/procedural-material/catalog/improvement/structure.mjs#L43) |
| `branchDistribution` | 공개 | 골격상 분기 후보를 추출하는 도구가 있다. 길이·차수별 분포까지 공개하는 계약이 필요하다. | [오프라인골격](../../../docs/features/procedural-material/catalog/improvement/structure.mjs#L43) |
| `junctionDensity` | 공개 | 인접 분기점을 하나로 묶고 면적으로 나눈다. 오프라인 도구의 이웃 규약에 의존한다. | [오프라인골격](../../../docs/features/procedural-material/catalog/improvement/structure.mjs#L43) |
| `cycleDetection` | 확장 | 일반 그래프 순환에는 방향성과 방문 상태가 필요하다. 무방향 그래프는 E−V+연결 성분 수로도 검출한다. | [연결체 · 02 작업본](baseline.ko.md#L18) (`../../../packages/engine/src/physics/program-motion.ts#L112`) [검사](../../../packages/engine/src/operation/analysis.ts#L193) |
| `pathLengthDistribution` | 확장 | 경로에 따른 길이는 얻는다. 그래프에서 경로 집합을 고르는 시작점·분기·순환 규칙이 더 필요하다. | [경로](../../../packages/engine/src/ai/navigation.ts#L22) [길이](../../../packages/engine/src/operation/curve.ts#L77) |
| `eulerCharacteristic` | 합성 | 중복 제거한 복합체의 정점−변+면. 3D 셀까지 포함하면 체적 셀 수도 뺀다. | [축약](../../../packages/engine/src/operation/collection.ts#L220) [검사](../../../packages/engine/src/operation/analysis.ts#L193) |
| `bettiNumbers` | 신규 | 일반 차수별 독립 순환은 경계 행렬의 계수체별 랭크가 필요하다. 평면 β₀는 라벨 수로 충분하다. | [라벨](../../../packages/rendering/src/features/material/runtime-raster.ts#L211) [검사](../../../packages/engine/src/operation/analysis.ts#L193) |
| `persistentHomology` | 신규 | 여과 순서에 따라 생성·소멸을 짝짓는 연산이 필요하다. 여러 임계치의 성분 수만으로 수명을 정할 수 없다. | [라벨](../../../packages/rendering/src/features/material/runtime-raster.ts#L211) [검사](../../../packages/engine/src/operation/analysis.ts#L193) |

### 5.7 Morphological Analysis

| 원문 항목 | 분류 | 의미와 적용 한계 | 소스 |
|---|---|---|---|
| `threshold` | 직접 | scan 폭 0은 기준 이상이면 1. 폭이 있으면 연속 마스크다. | [필터](../../../packages/rendering/src/features/material/runtime-raster.ts#L132) |
| `erosion` | 직접 | 사각 이웃 최솟값. 이진 마스크와 회색조 모두 적용할 수 있다. | [필터](../../../packages/rendering/src/features/material/runtime-raster.ts#L132) [단계](../../../packages/rendering/src/features/material/runtime-raster.ts#L9) |
| `dilation` | 직접 | 사각 이웃 최댓값. 반경은 표본 단위다. | [필터](../../../packages/rendering/src/features/material/runtime-raster.ts#L132) [단계](../../../packages/rendering/src/features/material/runtime-raster.ts#L9) |
| `opening` | 합성 | 같은 구조 요소로 침식 후 팽창한다. | [파이프라인](../../../packages/rendering/src/features/material/runtime-raster.ts#L264) |
| `closing` | 합성 | 같은 구조 요소로 팽창 후 침식한다. | [파이프라인](../../../packages/rendering/src/features/material/runtime-raster.ts#L264) |
| `boundary` | 합성 | 마스크−침식은 안쪽 경계, 팽창−침식은 양측 띠다. | [파이프라인](../../../packages/rendering/src/features/material/runtime-raster.ts#L264) [격자결합](../../../packages/rendering/src/features/field/raster.ts#L335) |
| `distanceTransform` | 중복 | 경계 마스크를 distance 단계에 전달하면 §5.5와 같은 거리 커널이다. 공집합의 실패를 보존한다. | [최근접](../../../packages/rendering/src/features/material/runtime-raster.ts#L241) [격자결합](../../../packages/rendering/src/features/field/raster.ts#L335) |
| `shapeDistribution` | 합성 | 성분별 면적·둘레·장축비를 계산한 뒤 특징별 분포를 만든다. | [라벨](../../../packages/rendering/src/features/material/runtime-raster.ts#L211) [그룹](../../../packages/engine/src/operation/collection.ts#L289) |
| `compactness` | 합성 | 평면 4πA/P². 격자에서 노출된 변을 세면 대각선의 길이에 편향이 생긴다. | [라벨](../../../packages/rendering/src/features/material/runtime-raster.ts#L211) [집계](../../../packages/engine/src/operation/collection.ts#L159) |
| `elongation` | 합성 | 좌표 공분산의 최대/최소 고윳값 비의 제곱근. 점·선의 퇴화 처리가 필요하다. | [그룹](../../../packages/engine/src/operation/collection.ts#L289) [제곱근](../../../packages/engine/src/operation/math.ts#L42) |
| `surfaceArea` | 직접 | 삼각형 면적의 합. 높이장의 수평 투영 넓이와 구별한다. | [면적](../../../packages/engine/src/operation/analysis.ts#L56) |
| `volume` | 직접 | 방향 있는 폐곡면의 부피. 개방면과 뒤집힌 공동을 먼저 검사한다. | [체적](../../../packages/engine/src/operation/analysis.ts#L63) |
| `fractalDimension` | 합성 | 상자 폭의 역수와 점유 상자 수의 로그 회귀. 유한 스케일에 대한 추정치다. | [그룹](../../../packages/engine/src/operation/collection.ts#L289) [각·지수·로그](../../../packages/engine/src/operation/math.ts#L73) |

### 5.8 Orientation Analysis

| 원문 항목 | 분류 | 의미와 적용 한계 | 소스 |
|---|---|---|---|
| `orientationDistribution` | 공개 | 높이 기울기 방향 빈도가 재질 내부와 도구에 있다. 공개 비교는 두 분포의 차를 준다. | [구조](../../../packages/rendering/src/features/material/research-metrics.ts#L115) [오프라인방향](../../../docs/features/procedural-material/catalog/improvement/structure.mjs#L144) |
| `dominantOrientation` | 합성 | Σw sin(2θ), Σw cos(2θ)의 atan2를 절반으로 줄인다. 결과 벡터가 0이면 주축이 미정이다. | [삼각함수](../../../packages/engine/src/operation/math.ts#L61) [각·지수·로그](../../../packages/engine/src/operation/math.ts#L73) |
| `anisotropy` | 합성 | 축 방향 2차 원형 모멘트의 크기. 직교하는 두 강한 축은 서로 상쇄될 수 있다. | [DFT](../../../packages/rendering/src/representation/domains/spatial.ts#L76) [삼각함수](../../../packages/engine/src/operation/math.ts#L61) |
| `isotropy` | 중복 | 같은 정규화 지수의 보수라면 1−비등방성으로 충분하다. 모든 회전각에 대한 불변성 증명은 별개다. | [삼각함수](../../../packages/engine/src/operation/math.ts#L61) |
| `directionalCoherence` | 합성 | 구조 텐서 고윳값의 차를 합으로 나눈다. 에너지가 0인 창을 분리한다. | [격자결합](../../../packages/rendering/src/features/field/raster.ts#L335) [제곱근](../../../packages/engine/src/operation/math.ts#L42) |
| `orientationEntropy` | 합성 | 방향별 질량을 정규화한 뒤 엔트로피를 구한다. 빈 구간 수를 고정한다. | [그룹](../../../packages/engine/src/operation/collection.ts#L289) [각·지수·로그](../../../packages/engine/src/operation/math.ts#L73) |
| `alignment` | 합성 | 단위 벡터 내적. 앞뒤가 같은 축은 절댓값이나 제곱을 택한다. | [벡터](../../../packages/engine/src/operation/vector.ts#L60) [정규화](../../../packages/engine/src/operation/vector.ts#L69) |

### 5.9 Multi-scale Analysis

| 원문 항목 | 분류 | 의미와 적용 한계 | 소스 |
|---|---|---|---|
| `scaleSpace` | 합성 | 동일 표본 간격에서 σ를 바꿔 평활한다. 양방향 필터를 켜면 선형 가우시안과 달라진다. | [커널](../../../packages/rendering/src/features/material/runtime-raster.ts#L160) [파이프라인](../../../packages/rendering/src/features/material/runtime-raster.ts#L264) |
| `pyramid` | 합성 | 범위와 원점을 고정해 반복 재표본화한다. 단계마다 표본 중심을 기록한다. | [재표본](../../../packages/rendering/src/features/field/raster.ts#L367) [파이프라인](../../../packages/rendering/src/features/material/runtime-raster.ts#L264) |
| `gaussianPyramid` | 합성 | 평활 후 축소해 접힘을 줄인다. 물리 단위 σ를 각 단계의 칸 수로 환산한다. | [커널](../../../packages/rendering/src/features/material/runtime-raster.ts#L160) [재표본](../../../packages/rendering/src/features/field/raster.ts#L367) |
| `laplacianPyramid` | 합성 | 현재 단계에서 상위 단계의 확대값을 빼고 최상위 잔차를 남긴다. | [재표본](../../../packages/rendering/src/features/field/raster.ts#L367) [격자결합](../../../packages/rendering/src/features/field/raster.ts#L335) |
| `multiScaleStatistics` | 합성 | 같은 집계식을 단계마다 적용한다. 중복 표본을 한 모집단으로 합치지 않는다. | [재표본](../../../packages/rendering/src/features/field/raster.ts#L367) [집계](../../../packages/engine/src/operation/collection.ts#L159) |
| `multiScaleCorrelation` | 합성 | 서로 다른 물리 범위를 64²로 맞춰 반복 관측한다. 같은 픽셀 시차가 같은 실제 거리는 아니다. | [재표본](../../../packages/rendering/src/features/material/research-samples.ts#L282) [공간통계](../../../packages/rendering/src/representation/domains/spatial.ts#L83) |
| `scaleDistribution` | 합성 | 성분 지름·전력 대역 등 길이 척도별 질량을 정의한다. 둘의 단위가 다르다. | [라벨](../../../packages/rendering/src/features/material/runtime-raster.ts#L211) [그룹](../../../packages/engine/src/operation/collection.ts#L289) |
| `scalePersistence` | 확장 | 스케일별 라벨은 독립적이다. 중첩과 병합·분할에 따른 동일 구조 추적이 필요하다. | [라벨](../../../packages/rendering/src/features/material/runtime-raster.ts#L211) [재표본](../../../packages/rendering/src/features/field/raster.ts#L367) |

### 7.1 비교 함수

| 원문 항목 | 분류 | 의미와 적용 한계 | 소스 |
|---|---|---|---|
| `absoluteDistance` | 합성 | 차이의 절댓값. 별도로 후보−기준을 유지한다. | [산술](../../../packages/engine/src/operation/math.ts#L17) [절댓값](../../../packages/engine/src/operation/math.ts#L29) |
| `relativeDistance` | 합성 | 절대오차 / 기준 크기. 기준이 0이면 양쪽 0과 일방 0을 구별한다. | [산술](../../../packages/engine/src/operation/math.ts#L17) [분기](../../../packages/engine/src/operation/logic.ts#L21) |
| `euclideanDistance` | 직접 | 2~4차원 벡터의 거리. 더 긴 특징은 제곱 차의 합과 제곱근으로 합성한다. | [정규화](../../../packages/engine/src/operation/vector.ts#L69) |
| `cosineDistance` | 합성 | 1−정규화 내적. 영벡터에는 방향이 없다. | [벡터](../../../packages/engine/src/operation/vector.ts#L60) [정규화](../../../packages/engine/src/operation/vector.ts#L69) |
| `wassersteinDistance` | 합성 | 1D 공통 지지점에 질량이 모인 분포의 W₁은 누적 확률 차의 절댓값 × 구간 폭의 합. 19분위 차는 근사이며 다변량 최적수송은 별도다. | [축약](../../../packages/engine/src/operation/collection.ts#L220) [분위수](../../../packages/rendering/src/features/material/research-samples.ts#L104) |
| `jensenShannonDistance` | 합성 | 공통 혼합분포에 대한 양쪽 KL 평균의 제곱근. 0항은 건너뛰고 로그 밑을 맞춘다. | [각·지수·로그](../../../packages/engine/src/operation/math.ts#L73) [분기](../../../packages/engine/src/operation/logic.ts#L21) |
| `histogramIntersection` | 합성 | 정규화한 대응 구간별 최솟값 합. TV의 보수와 같다. | [집계](../../../packages/engine/src/operation/collection.ts#L159) [RGB](../../../packages/rendering/src/features/material/research-metrics.ts#L26) |
| `spectralDistance` | 직접 | 24개 전력 차이의 L₁ 합 / 기준 전력. 기준만 0이면 null인 비대칭 오차다. | [비교](../../../packages/rendering/src/representation/domains/spatial.ts#L145) |
| `correlationDistance` | 직접 | 8시차의 상관 계수 차 중 최댓값. 상수 플래그가 다르면 1이다. | [비교](../../../packages/rendering/src/representation/domains/spatial.ts#L145) [상관차](../../../packages/rendering/src/features/material/research-metrics.ts#L70) |
| `topologicalDistance` | 확장 | 성분 수 차는 합성 가능하다. 일반 그래프나 지속성 도표의 대응·편집 비용 정의가 추가된다. | [라벨](../../../packages/rendering/src/features/material/runtime-raster.ts#L211) [검사](../../../packages/engine/src/operation/analysis.ts#L193) |
| `structuralSimilarity` | 합성 | 국소 평균·분산·공분산과 고정한 동적 범위로 SSIM을 구성할 수 있다. 동일 위치를 비교할 때만 쓴다. | [커널](../../../packages/rendering/src/features/material/runtime-raster.ts#L160) [격자결합](../../../packages/rendering/src/features/field/raster.ts#L335) |
| `perceptualDistance` | 확장 | 패치·기울기 오차가 있다. 관찰 조건과 인간 판정에 대한 교정 없이 일반 지각 거리로 사용할 근거가 없다. | [외관](../../../packages/rendering/src/features/material/research-metrics.ts#L202) [품질](../../../packages/rendering/src/lighting/metrics.ts#L432) |

### 10 Spatiotemporal Analysis 확장

| 원문 항목 | 분류 | 의미와 적용 한계 | 소스 |
|---|---|---|---|
| `temporalCorrelation` | 합성 | 같은 위치를 시각 쌍으로 정렬하고 시간 지연별 상관을 계산한다. 불규칙 간격에 유의한다. | [시간축](../../../packages/engine/src/sequence/clock.ts#L10) [쌍](../../../packages/engine/src/operation/collection.ts#L113) |
| `temporalVariance` | 직접 | 동일 계측 시계열 창의 모집단 분산. 공간 좌표 전체를 계측 라벨로 만들지 않는다. | [시계열](../../../packages/engine/src/metrics/query.ts#L32) |
| `changeRate` | 합성 | 물리 시간 차로 나눈 관측 차이. 누적 카운터의 재시작 보정과 다르다. | [시간축](../../../packages/engine/src/sequence/clock.ts#L10) [변화율](../../../packages/engine/src/metrics/query.ts#L136) |
| `motionDistribution` | 합성 | 동일 ID 궤적의 시간당 변위와 방향을 구간화한다. | [그룹](../../../packages/engine/src/operation/collection.ts#L289) [정규화](../../../packages/engine/src/operation/vector.ts#L69) |
| `spatiotemporalSpectrum` | 확장 | 공간 복소 계수를 시간축으로 변환해야 한다. 고정 대역 에너지에서 시간 위상을 되찾을 수 없다. | [역변환](../../../packages/rendering/src/features/water/fourier.ts#L14) [시간축](../../../packages/engine/src/sequence/clock.ts#L10) |
| `stability` | 합성 | 연속 관측의 변화량 또는 분산이 허용 범위 이내인지 판정한다. 저빈도 관측은 깜박임을 놓칠 수 있다. | [시계열](../../../packages/engine/src/metrics/query.ts#L32) [절댓값](../../../packages/engine/src/operation/math.ts#L29) |
| `persistence` | 확장 | 시간 연결과 병합·소멸·결측 처리에 따라 수명이 달라진다. 같은 라벨을 유지한다는 보장이 없다. | [시간축](../../../packages/engine/src/sequence/clock.ts#L10) [라벨](../../../packages/rendering/src/features/material/runtime-raster.ts#L211) |
| `eventDensity` | 합성 | 구역별 사건 수 / 유효 노출 시간 / 면적. 서로 다른 관측 주기를 보정한다. | [시간축](../../../packages/engine/src/sequence/clock.ts#L10) [그룹](../../../packages/engine/src/operation/collection.ts#L289) |
| `trajectoryDistribution` | 합성 | 안정 ID별 시각 정렬 후 경로 길이·체류 시간의 분포를 만든다. ID 재사용을 구별한다. | [정렬](../../../packages/engine/src/operation/collection.ts#L325) [그룹](../../../packages/engine/src/operation/collection.ts#L289) |

## 9 도메인별 74개 항목

### 9.1 Image Analysis

| 원문 항목 | 분류 | 의미와 적용 한계 | 소스 |
|---|---|---|---|
| `Color Histogram` | 합성 | 선형 RGB의 동일 구간을 집계한다. 재질 내부의 고정 8³ 구간은 공개 비교에서 차이만 보인다. | [그룹](../../../packages/engine/src/operation/collection.ts#L289) [RGB](../../../packages/rendering/src/features/material/research-metrics.ts#L26) |
| `Color Palette` | 합성 | 빈도 상위 구간 중심을 대표색으로 선택할 수 있다. 지각적 군집화는 추가 선택이다. | [정렬](../../../packages/engine/src/operation/collection.ts#L325) [그룹](../../../packages/engine/src/operation/collection.ts#L289) |
| `Luminance Distribution` · `Contrast Analysis` | 합성 | 동일 색 공간에서 휘도 분포와 표준편차 대비를 계산한다. | [휘도](../../../packages/rendering/src/features/material/research-samples.ts#L97) [집계](../../../packages/engine/src/operation/collection.ts#L159) |
| `Edge Analysis` · `Image Sharpness` | 합성 | 기울기 밀도와 이차차분 분산을 이용할 수 있다. 노이즈와 선명도가 함께 증가할 수 있다. | [경사](../../../packages/rendering/src/features/field/raster.ts#L311) [곡률](../../../packages/rendering/src/features/terrain/flow.ts#L158) |
| `Saliency` | 신규 | 주목 영역은 별도의 관찰 모델 또는 정의된 주목도 연산이 필요하다. 대비만으로 주목을 증명할 수 없다. | [외관](../../../packages/rendering/src/features/material/research-metrics.ts#L202) |
| `Composition Analysis` | 합성 | 구획별 질량과 밝기 중심을 지표로 쓸 수 있다. 미적 판정은 남는다. | [그룹](../../../packages/engine/src/operation/collection.ts#L289) [가중합](../../../docs/features/spatial-analysis/probe.mjs#L37) |
| `Perceptual Features` | 확장 | 고정 패치 통계 이상을 원하면 관찰자·특징 추출 버전과 검증을 명시한다. | [외관](../../../packages/rendering/src/features/material/research-metrics.ts#L202) |

### 9.2 Texture & Material Analysis

| 원문 항목 | 분류 | 의미와 적용 한계 | 소스 |
|---|---|---|---|
| `Grain Distribution` | 합성 | 임계 성분의 면적에서 등가 지름을 구한다. 실제 입자 분할에 적합한 기준은 도메인 몫이다. | [라벨](../../../packages/rendering/src/features/material/runtime-raster.ts#L211) [그룹](../../../packages/engine/src/operation/collection.ts#L289) |
| `Crack Topology` | 공개 | 골격·끝점·분기 분석은 카탈로그 도구에 있다. | [오프라인골격](../../../docs/features/procedural-material/catalog/improvement/structure.mjs#L43) |
| `Seamlessness` | 합성 | 마주 보는 가장자리 차를 내부 이웃 차와 비교한다. seamless 필터의 호출은 검사가 아니다. | [쌍](../../../packages/engine/src/operation/collection.ts#L113) [마스크](../../../packages/rendering/src/features/material/image-filter.ts#L18) |
| `Tiling Periodicity` | 공개 | 오프라인 반복 측정이 있다. 8칸 초과 반복은 고정 시차만으로 확인하기 어렵다. | [오프라인주기](../../../docs/features/procedural-material/catalog/improvement/structure.mjs#L114) [공간통계](../../../packages/rendering/src/representation/domains/spatial.ts#L83) |
| `Height Distribution` · `Normal Distribution` · `Roughness Distribution` | 합성 | 높이·법선·거칠기의 정렬 분포를 얻는다. 공개 비교는 분위 차를 제공하고 원분포를 돌려주지 않는다. | [분위수](../../../packages/rendering/src/features/material/research-samples.ts#L104) [비교](../../../packages/rendering/src/features/material/research-quality.ts#L148) |
| `PBR Channel Correlation` | 직접 | 높이와 거칠기의 상관 차를 측정한다. 값의 부호나 임의 채널 쌍은 따로 추출해야 한다. | [높이](../../../packages/rendering/src/features/material/research-quality.ts#L185) [Pearson](../../../packages/rendering/src/features/material/research-metrics.ts#L70) |
| `Material Perceptual Similarity` | 확장 | 같은 광원·마스크 캡처에 적용한다. 사람의 물질 판정에 대한 별도 검증이 필요하다. | [캡처](../../../packages/rendering/src/features/material/research-quality.ts#L213) [외관](../../../packages/rendering/src/features/material/research-metrics.ts#L202) |

### 9.3 Terrain Analysis

| 원문 항목 | 분류 | 의미와 적용 한계 | 소스 |
|---|---|---|---|
| `Elevation Distribution` · `Slope Distribution` · `Aspect Distribution` | 합성 | 행의 고도·경사·사면 방향을 구간화한다. 평탄한 면의 방향 표식을 제외한다. | [지형행](../../../packages/engine/src/analysis.ts#L87) [그룹](../../../packages/engine/src/operation/collection.ts#L289) |
| `Ridge Distribution` · `Valley Distribution` | 합성 | 곡률 부호별 후보를 묶을 수 있다. 능선·계곡 선망은 추가 기준이 필요하다. | [곡률](../../../packages/rendering/src/features/terrain/flow.ts#L158) [라벨](../../../packages/rendering/src/features/material/runtime-raster.ts#L211) |
| `Drainage Network` | 직접 | 유출 방향과 기여 면적을 읽는다. | [유로](../../../packages/rendering/src/features/terrain/flow.ts#L40) [집수](../../../packages/rendering/src/features/terrain/flow.ts#L107) |
| `Watershed` | 합성 | 배수 경로가 닿는 출구별로 셀을 묶는다. 같은 높이와 폐분지 처리에 의존한다. | [유로](../../../packages/rendering/src/features/terrain/flow.ts#L40) [그룹](../../../packages/engine/src/operation/collection.ts#L289) |
| `Erosion Pattern` | 확장 | 유로와 곡률은 대리값이다. 전후 지형과 퇴적·유실량이 필요하다. | [집수](../../../packages/rendering/src/features/terrain/flow.ts#L107) [곡률](../../../packages/rendering/src/features/terrain/flow.ts#L158) |
| `Terrain Roughness` · `Terrain Ruggedness` | 합성 | 국소 잔차 분산과 이웃 고도 차 제곱합을 물리 길이별로 보고한다. | [경사](../../../packages/rendering/src/features/terrain/flow.ts#L155) [집계](../../../packages/engine/src/operation/collection.ts#L159) |

### 9.4 Vegetation Analysis

| 원문 항목 | 분류 | 의미와 적용 한계 | 소스 |
|---|---|---|---|
| `Species Distribution` | 합성 | 종별 개체 수와 조사 면적을 같이 기록한다. | [그룹](../../../packages/engine/src/operation/collection.ts#L289) |
| `Canopy Coverage` | 합성 | 수관이 겹치는 광선 표본을 한 번만 센다. | [결합](../../../packages/rendering/src/representation/statistics.ts#L183) [추정](../../../packages/rendering/src/representation/statistics.ts#L107) |
| `Vegetation Density` · `Cluster Distribution` · `Size Distribution` · `Age Distribution` | 합성 | 밀도·군집·크기·나이 속성을 구역과 라벨별로 축약한다. 나이가 없는 관측에서 추론하지 않는다. | [그룹](../../../packages/engine/src/operation/collection.ts#L289) [라벨](../../../packages/rendering/src/features/material/runtime-raster.ts#L211) |
| `Environmental Correlation` | 합성 | 같은 위치의 환경값과 개체 밀도를 공분산으로 비교한다. | [쌍](../../../packages/engine/src/operation/collection.ts#L113) [집계](../../../packages/engine/src/operation/collection.ts#L159) |
| `Biodiversity` | 합성 | 종별 비율의 엔트로피를 구한다. | [그룹](../../../packages/engine/src/operation/collection.ts#L289) [각·지수·로그](../../../packages/engine/src/operation/math.ts#L73) |
| `Spatial Competition` | 확장 | 거리와 수관 겹침은 관측 가능하다. 자원과 종에 따른 경쟁의 의미가 추가된다. | [정규화](../../../packages/engine/src/operation/vector.ts#L69) [점](../../../packages/rendering/src/representation/points.ts#L32) |

### 9.5 Geometry Analysis

| 원문 항목 | 분류 | 의미와 적용 한계 | 소스 |
|---|---|---|---|
| `Surface Curvature` | 직접 | 매개 곡면에서 계산한다. 삼각망 꼭짓점 평균에는 별도 근사가 필요하다. | [곡률](../../../packages/engine/src/operation/surface.ts#L68) |
| `Normal Distribution` | 합성 | 넓이 가중 법선 방향을 같은 기준축으로 집계한다. | [법선](../../../packages/engine/src/operation/analysis.ts#L142) [그룹](../../../packages/engine/src/operation/collection.ts#L289) |
| `Shape Descriptor` · `Silhouette Analysis` · `Surface Complexity` | 합성 | 면적·부피 비, 투영 광선 마스크, 요소 수를 이용한다. 시점과 표본밀도를 고정한다. | [면적](../../../packages/engine/src/operation/analysis.ts#L56) [광선](../../../packages/engine/src/operation/analysis.ts#L130) [검사](../../../packages/engine/src/operation/analysis.ts#L193) |
| `Geometric Symmetry` | 합성 | 변환한 표면 표본에서 원표면까지 양방향 거리로 주어진 대칭 가설을 평가한다. | [근접](../../../packages/engine/src/operation/analysis.ts#L108) |
| `Thickness Distribution` | 합성 | 폐곡면의 내부 방향으로 다음 교점을 표본화한다. 자기 교점과 열린 면을 제외한다. | [광선](../../../packages/engine/src/operation/analysis.ts#L130) [법선](../../../packages/engine/src/operation/analysis.ts#L142) |
| `Chamfer Distance` · `Hausdorff Distance` | 합성 | 양방향 최근접 거리에서 평균과 최댓값을 구분한다. 유한 표본의 최대는 연속 표면의 정확한 상한을 주지 않는다. | [근접](../../../packages/engine/src/operation/analysis.ts#L108) [집계](../../../packages/engine/src/operation/collection.ts#L159) [정규화](../../../packages/engine/src/operation/vector.ts#L69) |
| `Representation Error` | 확장 | 표현 선택을 위한 관측 조건 검사는 있다. 표현 간 동일 표본과 오차 기준이 필요하다. | [대조](../../../packages/engine/src/observation/match.ts#L54) [선택](../../../packages/rendering/src/representation/planner.ts#L215) |

### 9.6 Volume & Field Analysis

| 원문 항목 | 분류 | 의미와 적용 한계 | 소스 |
|---|---|---|---|
| `Density Distribution` | 합성 | 유효 복셀 체적을 가중치로 둔다. | [체적격자](../../../packages/engine/src/field/volume.ts#L29) [그룹](../../../packages/engine/src/operation/collection.ts#L289) |
| `Volume Occupancy` | 직접 | 부분 영역의 점유를 읽는다. | [점유](../../../packages/rendering/src/representation/voxel.ts#L99) |
| `Field Continuity` · `Boundary Complexity` | 합성 | 이웃 점프 및 경계 마스크의 면적·연결 성분 수를 본다. 수학적 연속 증명은 되지 않는다. | [필드](../../../packages/engine/src/field/volume.ts#L351) [라벨](../../../packages/rendering/src/features/material/runtime-raster.ts#L211) |
| `Turbulence Spectrum` | 확장 | 2D 단면 관측에서 3D 벡터 에너지의 구각 적분으로 확장해야 한다. | [역변환](../../../packages/rendering/src/features/water/fourier.ts#L14) [벡터장](../../../packages/engine/src/field/volume.ts#L78) |
| `Vorticity Distribution` · `Flow Coherence` · `Divergence Distribution` | 합성 | 회전의 크기, 단위 유속 간 내적, 발산값을 구간화한다. | [발산·회전](../../../packages/engine/src/field/volume.ts#L406) [벡터](../../../packages/engine/src/operation/vector.ts#L60) [그룹](../../../packages/engine/src/operation/collection.ts#L289) |
| `Field Interaction` | 합성 | 동시 표본의 결합 통계다. 원인 추론은 포함하지 않는다. | [쌍](../../../packages/engine/src/operation/collection.ts#L113) [집계](../../../packages/engine/src/operation/collection.ts#L159) |

### 9.7 Radiance Analysis

| 원문 항목 | 분류 | 의미와 적용 한계 | 소스 |
|---|---|---|---|
| `Luminance Distribution` · `Dynamic Range` | 합성 | 선형 휘도와 양수 분위 비를 쓴다. 노출·클리핑을 고정한다. | [필름](../../../packages/rendering/src/lighting/metrics.ts#L380) [정렬](../../../packages/engine/src/operation/collection.ts#L325) |
| `Light Density` | 합성 | 동일 체적의 광원 수를 센다. | [그룹](../../../packages/engine/src/operation/collection.ts#L289) [가중합](../../../docs/features/spatial-analysis/probe.mjs#L37) |
| `Chromaticity Distribution` | 합성 | 정해진 색 공간의 색도 좌표 분포. 검정은 제외한다. | [산술](../../../packages/engine/src/operation/math.ts#L17) [그룹](../../../packages/engine/src/operation/collection.ts#L289) |
| `Shadow Distribution` | 합성 | 같은 광선에서 차폐 비율을 구한다. | [결합](../../../packages/rendering/src/representation/statistics.ts#L183) [그룹](../../../packages/engine/src/operation/collection.ts#L289) |
| `Radiance Directionality` | 합성 | 입체각과 에너지로 방향 모멘트를 가중한다. | [벡터](../../../packages/engine/src/operation/vector.ts#L60) [집계](../../../packages/engine/src/operation/collection.ts#L159) |
| `Spatial Light Variation` | 합성 | 선형 공간에서 인접 밝기 변화를 측정한다. | [경사](../../../packages/rendering/src/features/field/raster.ts#L311) [필름](../../../packages/rendering/src/lighting/metrics.ts#L380) |
| `Illumination Consistency` | 공개 | 기준·후보 필름의 오차 대역을 비교한다. 동일 노출과 관측 조건에 한정한다. | [필름](../../../packages/rendering/src/lighting/metrics.ts#L380) [품질](../../../packages/rendering/src/lighting/metrics.ts#L432) |
| `Temporal Stability` | 확장 | 같은 표면의 시각 정렬과 가림 이탈을 구분해야 한다. | [필름](../../../packages/rendering/src/lighting/metrics.ts#L380) [시간축](../../../packages/engine/src/sequence/clock.ts#L10) |

### 9.8 Gameplay Spatial Analysis

| 원문 항목 | 분류 | 의미와 적용 한계 | 소스 |
|---|---|---|---|
| `Entity Density` · `Encounter Distribution` | 합성 | 개체 및 조우 사건을 구역별로 집계한다. 사건 중복과 노출 시간을 관리한다. | [행질의](../../../packages/engine/src/declaration/query.ts#L20) [그룹](../../../packages/engine/src/operation/collection.ts#L289) |
| `Navigation Coverage` | 합성 | 탐색 가능한 표본 비율을 같은 이동 규칙하에 센다. | [경로](../../../packages/engine/src/ai/navigation.ts#L22) [축약](../../../packages/engine/src/operation/collection.ts#L220) |
| `Resource Distribution` | 합성 | 자원량과 배치 수를 구분한다. | [행질의](../../../packages/engine/src/declaration/query.ts#L20) [그룹](../../../packages/engine/src/operation/collection.ts#L289) |
| `Influence Field` | 합성 | 거리 감쇠 기여를 합한다. | [필드](../../../packages/engine/src/field/volume.ts#L351) [집계](../../../packages/engine/src/operation/collection.ts#L159) |
| `Accessibility` | 합성 | 도달 여부·비용을 출발점별로 요약한다. | [경로](../../../packages/engine/src/ai/navigation.ts#L22) [그룹](../../../packages/engine/src/operation/collection.ts#L289) |
| `Visibility Distribution` | 합성 | 관찰 지점별 광선 적중과 가림을 집계한다. | [광선](../../../packages/engine/src/operation/analysis.ts#L130) [그룹](../../../packages/engine/src/operation/collection.ts#L289) |
| `Activity Heatmap` | 합성 | 체류 시간으로 가중한다. | [시간축](../../../packages/engine/src/sequence/clock.ts#L10) [그룹](../../../packages/engine/src/operation/collection.ts#L289) |
| `Level Balance` | 확장 | 공간적 편차 외에 정책별 플레이 결과가 필요하다. | [경로](../../../packages/engine/src/ai/navigation.ts#L22) [월드](../../../packages/engine/src/worlds/index.ts#L41) |

유체는 §9.6의 유속장, 파티클은 §5.5 점 분포와 §10 궤적을 사용한다. 물리는 [활성 구조 성분 · 02 작업본](baseline.ko.md#L18) (`../../../packages/engine/src/physics/program-motion.ts#L112`)을 내부에서 계산한다. 재사용하려면 이 경로를 일반화해야 한다. 응력과 변형은 텐서 기준축과 하중 조건이 더 필요하다.

## 8 · 11 · 13 · 14 · 16 · 18 합성과 실행 경계

| 제안 기능 | 분류 | 적용 범위와 남는 일 | 근거 |
|---|---|---|---|
| 프로파일 재합성·조건·지역 | 합성 | 같은 입력 참조와 필터를 조합해 영역·마스크별로 재컴파일한다. | [저장식](../../../docs/features/spatial-analysis/probe.mjs#L64) [행변환](../../../packages/engine/src/operation/collection.ts#L25) |
| 다중 스케일·다중 필드 | 합성 | 물리 범위를 맞춰 단계별로 재표본화한 뒤 조인한다. 격자 결합은 행열 크기만 검사하므로 원점·간격은 호출자가 검증한다. | [재표본](../../../packages/rendering/src/features/field/raster.ts#L367) [격자결합](../../../packages/rendering/src/features/field/raster.ts#L335) |
| AI 관측, 평가식, 다목적 비용 | 합성 | 특징별 후보−기준과 비용을 독립 보존한다. 정규화·가중치·편집은 실험자가 고른다. | [조건](../../../docs/features/spatial-analysis/probe.mjs#L90) [계측](../../../packages/engine/src/operation/profile.ts#L16) |
| 별도 자동 학습·그래프 생성기 | 중복 | 조건 판정과 후보 변경의 책임을 분리하면 관측기에 들어갈 이유가 없다. | [판정](../../../packages/engine/src/observation/match.ts#L100) |
| Lazy Evaluation | 확장 | 선택 분기의 지연 평가는 있다. 호스트가 미리 만든 래스터나 DFT까지 실행을 생략하려면 요구 출력과 의존성을 계획에 넣어야 한다. | [분기](../../../packages/engine/src/operation/logic.ts#L21) [계획](../../../packages/engine/src/operation/plan.ts#L128) |
| Shared Intermediate Results | 합성 | 한 창의 24개 대역과 8개 상관값을 재사용한다. 별개 프로파일 간 동일 계산의 자동 공유는 검증되지 않았다. | [공간통계](../../../packages/rendering/src/representation/domains/spatial.ts#L83) [DFT](../../../packages/rendering/src/representation/domains/spatial.ts#L76) |
| Content-addressed Cache | 확장 | 버전·타일 보관을 활용하되 입력 내용, 유효 마스크, 문맥, 연산·프로파일 버전, 수치 규약까지 키에 반영한다. 유사도 요약으로 동일성을 판단하지 않는다. | [버전](../../../packages/rendering/src/representation/planner.ts#L59) [보관](../../../packages/rendering/src/representation/archive.ts#L40) |
| Progressive Analysis | 합성 | 단계별 관측과 비용 규칙을 조합할 수 있다. 축소에서 사라지는 세부 지표로 조기 탈락시키지 않는다. | [점진계획](../../../packages/engine/src/progressive/plan.ts#L67) [판정](../../../packages/engine/src/observation/match.ts#L100) |
| Incremental Analysis | 직접 | 래스터의 지역 단계는 이전 입력·결과와 영향 반경을 활용한다. 이력 만료·분기·전역 연산은 전체 실행으로 복귀한다. | [갱신](../../../packages/rendering/src/features/material/runtime-raster.ts#L295) [반경](../../../packages/rendering/src/features/material/runtime-raster.ts#L52) |
| Virtualized Analysis | 확장 | 계층적 통계 타일, 페이지와 점유 상태가 있다. 부분 관측의 가중치와 전역 경계 처리를 고정한다. | [계층](../../../packages/rendering/src/representation/statistics.ts#L227) [보관](../../../packages/rendering/src/representation/archive.ts#L40) [점유](../../../packages/rendering/src/representation/voxel.ts#L99) |
| 히스토그램·스펙트럼·오차 지도·벡터·등고선·그래프·비교 뷰 | 확장 | 편집기 투영에 결과 참조, 선택 영역, 공통 좌표와 해상도를 전달한다. 전용 워크스페이스 완성 여부는 확인되지 않았다. | [투영](../../../packages/editor/src/live/projection.ts#L39) [영역](../../../packages/rendering/src/features/material/runtime-raster.ts#L95) |
| 신규 패키지 일괄 분리 | 중복 | 행·필드·표현·관측의 기존 경계를 유지하고 독립 검증 가능한 공통 함수부터 추출한다. | [입력](../../../packages/engine/src/operation/plan.ts#L39) [필드](../../../packages/engine/src/field/volume.ts#L351) [대조](../../../packages/engine/src/observation/match.ts#L54) |

§15의 CLI 문법은 설계 예시다. 현재 발견 경로에서 조회한 대상은 엔진 API다. 실제 분석 명령의 설치나 실행을 뜻하지 않는다.

### 12.1 목표 표현 방식

| 원문 항목 | 분류 | 의미와 적용 한계 | 소스 |
|---|---|---|---|
| `Reference-based` | 직접 | 고정 재질 조건이나 관측창 기준 결과와 대조한다. | [비교](../../../packages/rendering/src/features/material/research-quality.ts#L148) [비교](../../../packages/rendering/src/representation/domains/spatial.ts#L145) |
| `Constraint-based` | 합성 | 상·하한을 합성하며 구간이 걸칠 때 판정을 보류한다. | [판정](../../../packages/engine/src/observation/match.ts#L100) [조건](../../../docs/features/spatial-analysis/probe.mjs#L90) |
| `Distribution-based` | 합성 | 목표 분포를 같은 구간으로 정규화한다. | [그룹](../../../packages/engine/src/operation/collection.ts#L289) [쌍](../../../packages/engine/src/operation/collection.ts#L113) |
| `Relative` | 합성 | 이전 오차와 현 오차의 방향을 비교한다. | [산술](../../../packages/engine/src/operation/math.ts#L17) [분기](../../../packages/engine/src/operation/logic.ts#L21) |
| `Multi-reference` | 합성 | 각 특징 입력의 관측 조건과 단위를 먼저 맞춘다. | [입력](../../../packages/engine/src/operation/plan.ts#L39) [대조](../../../packages/engine/src/observation/match.ts#L54) |
| `Cost-constrained` | 합성 | 비용 한도를 제약으로 둔다. 장치 실측이 없는 값은 미상이다. | [계측](../../../packages/engine/src/operation/profile.ts#L16) [선택](../../../packages/rendering/src/representation/planner.ts#L215) |

### 14.6 Execution Backend

| 원문 항목 | 분류 | 의미와 적용 한계 | 소스 |
|---|---|---|---|
| `CPU` | 직접 | CPU 연산 계획과 래스터 함수를 실행할 수 있다. | [실행](../../../packages/engine/src/operation/plan.ts#L293) [파이프라인](../../../packages/rendering/src/features/material/runtime-raster.ts#L264) |
| `SIMD / WASM` | 신규 | 해당 분석용 SIMD/WASM 낮춤 경로는 확인하지 못했다. 백엔드 추가는 실측 후 결정한다. | [역변환](../../../packages/rendering/src/features/water/fourier.ts#L14) [배치](../../../packages/engine/src/execution/batch.ts#L44) |
| `Worker` | 확장 | 실행 어댑터, 버퍼 소유권·취소·결과 병합을 정해야 한다. | [작업자](../../../packages/engine/src/execution/batch-worker.ts#L51) [배치](../../../packages/engine/src/execution/batch.ts#L44) |
| `GPU Compute` | 확장 | GPU 디스패치와 푸리에 패스가 있다. 분석 프로파일의 장치 내 축약과 회수 경로는 검증 전이다. | [디스패치](../../../packages/rendering/src/device/webgpu/device.ts#L600) [GPU경로](../../../packages/rendering/src/features/water/fourier.ts#L59) |
| `Streaming` | 확장 | 페이지별로 가능한 결합식과 경계 이웃, 전역 창을 구분한다. | [보관](../../../packages/rendering/src/representation/archive.ts#L40) [공간통계](../../../packages/rendering/src/representation/domains/spatial.ts#L83) |
| `Remote Execution` | 확장 | 분산 실행 수명은 있으나 원격 분석의 입력·결과 소유권과 재시도 계약을 붙여야 한다. | [원격](../../../packages/engine/src/execution/batch.ts#L230) [배치](../../../packages/engine/src/execution/batch.ts#L44) |

### 15.1 조회 대상

| 원문 항목 | 분류 | 의미와 적용 한계 | 소스 |
|---|---|---|---|
| `Feature Query` | 합성 | 레코드에서 특징을 투영한다. | [행변환](../../../packages/engine/src/operation/collection.ts#L25) [입력](../../../packages/engine/src/operation/plan.ts#L39) |
| `Metric Query` | 직접 | 선언된 스칼라 계측 창을 질의한다. | [메트릭식 · 02 작업본](baseline.ko.md#L9) (`../../../packages/engine/src/metrics/expression.ts#L26`) [시계열](../../../packages/engine/src/metrics/query.ts#L32) |
| `Difference Query` | 합성 | 부호 차와 절대오차를 각각 노출해 정렬한다. | [산술](../../../packages/engine/src/operation/math.ts#L17) [정렬](../../../packages/engine/src/operation/collection.ts#L325) |
| `Region Query` · `Scale Query` · `Channel Query` | 합성 | 위치·스케일·채널을 행 속성으로 보존한 뒤 선택한다. 분석 실행 전에 걸러지는지는 별도 문제다. | [행변환](../../../packages/engine/src/operation/collection.ts#L25) [그룹](../../../packages/engine/src/operation/collection.ts#L289) |
| `History Query` | 확장 | 스칼라 창을 넘어 이전 상세 결과와 이력의 연결이 필요하다. | [시계열](../../../packages/engine/src/metrics/query.ts#L32) [보관](../../../packages/rendering/src/representation/archive.ts#L40) |
| `Comparison Query` | 합성 | 동일한 관측 조건의 후보끼리 비교한다. | [그룹](../../../packages/engine/src/operation/collection.ts#L289) [정렬](../../../packages/engine/src/operation/collection.ts#L325) |
| `Cost Query` | 합성 | 실행별 측정 레코드를 받아 예산을 판정한다. | [계측](../../../packages/engine/src/operation/profile.ts#L16) [선택](../../../packages/rendering/src/representation/planner.ts#L215) |

### 15.2 분석 결과 저장

| 원문 항목 | 분류 | 의미와 적용 한계 | 소스 |
|---|---|---|---|
| `단일 평가 수치` · `반복 평가 추이` | 직접 | 스칼라와 창 집계를 보관한다. 후보마다 계측 라벨을 늘리지 않는다. | [메트릭식 · 02 작업본](baseline.ko.md#L9) (`../../../packages/engine/src/metrics/expression.ts#L26`) [시계열](../../../packages/engine/src/metrics/query.ts#L32) |
| `Histogram` · `Spectrum` | 확장 | 구간 경계·대역 정의·배열을 직렬화한 결과로 보관한다. 계측 버킷만으로 복구되지 않는다. | [직렬화](../../../packages/rendering/src/representation/statistics.ts#L264) [계측버킷](../../../packages/engine/src/metrics/schema.ts#L39) |
| `Spatial Map` | 직접 | 위치별 결과를 격자·필드로 유지한다. | [생성](../../../packages/rendering/src/features/field/raster.ts#L85) [체적격자](../../../packages/engine/src/field/volume.ts#L29) |
| `Topology Graph` | 확장 | 정점·변·공간 참조의 공통 저장 형식이 필요하다. | [연결체 · 02 작업본](baseline.ko.md#L18) (`../../../packages/engine/src/physics/program-motion.ts#L112`) [보관](../../../packages/rendering/src/representation/archive.ts#L40) |
| `Descriptor` | 확장 | 통계 타일 직렬화를 임의 특징과 출처로 확장한다. | [직렬화](../../../packages/rendering/src/representation/statistics.ts#L264) [보관](../../../packages/rendering/src/representation/archive.ts#L40) |
| `분석 프로파일` | 합성 | 선언을 저장하고 입력 스키마와 연산 버전을 함께 기록한다. | [입력](../../../packages/engine/src/operation/plan.ts#L39) [저장식](../../../docs/features/spatial-analysis/probe.mjs#L64) |

### 17 기존 기반 기술과의 관계

| 원문 항목 | 분류 | 의미와 적용 한계 | 소스 |
|---|---|---|---|
| `Virtualized Field` | 합성 | 필드 표본과 미분을 분석으로 연결한다. | [필드](../../../packages/engine/src/field/volume.ts#L351) [경사](../../../packages/rendering/src/features/field/raster.ts#L311) |
| `Virtualized Representation` | 직접 | 관측 조건·예산별 표현 선택과 조건부 통계가 있다. | [추정](../../../packages/rendering/src/representation/statistics.ts#L107) [선택](../../../packages/rendering/src/representation/planner.ts#L215) |
| `Virtualized Radiance` | 공개 | 필름 오차와 물리량 검사를 기존 조명 조건에서 재사용한다. | [필름](../../../packages/rendering/src/lighting/metrics.ts#L380) [물리](../../../packages/rendering/src/lighting/metrics.ts#L328) |
| `Procedural Modeling` | 직접 | 형상의 기본량·검사를 적용한다. | [검사](../../../packages/engine/src/operation/analysis.ts#L193) [면적](../../../packages/engine/src/operation/analysis.ts#L56) |
| `Procedural Material` | 직접 | 표면 관측과 래스터 변환을 이용한다. | [비교](../../../packages/rendering/src/features/material/research-quality.ts#L148) [파이프라인](../../../packages/rendering/src/features/material/runtime-raster.ts#L264) |
| `Procedural Landscape` | 직접 | 지형 분석 채널을 사용한다. | [지형결과](../../../packages/engine/src/analysis.ts#L69) |
| `Multi-world` | 확장 | 월드 결과별 시각·기준·시드의 정렬을 명시한다. | [월드](../../../packages/engine/src/worlds/index.ts#L41) [대조](../../../packages/engine/src/observation/match.ts#L54) |
| `Multi-rate` | 합성 | 다른 주기의 표본을 같은 관측 시각으로 변환한 뒤 비교한다. | [시간축](../../../packages/engine/src/sequence/clock.ts#L10) [쌍](../../../packages/engine/src/operation/collection.ts#L113) |
| `Progressive IR` | 확장 | 점진 계획에 커널별 영향 영역을 결합해야 한다. | [점진계획](../../../packages/engine/src/progressive/plan.ts#L67) [갱신](../../../packages/rendering/src/features/material/runtime-raster.ts#L295) |
| `Metrics` | 직접 | 스칼라 조회와 추이를 담당한다. | [메트릭식 · 02 작업본](baseline.ko.md#L9) (`../../../packages/engine/src/metrics/expression.ts#L26`) [시계열](../../../packages/engine/src/metrics/query.ts#L32) |
| `Query` | 합성 | 행 투영과 분석 레코드의 조인을 구별한다. | [행질의](../../../packages/engine/src/declaration/query.ts#L20) [행변환](../../../packages/engine/src/operation/collection.ts#L25) |
| `Composable Learning` | 합성 | 오차를 읽어 어떤 가설과 IR을 바꿀지는 사용자 또는 AI가 결정한다. | [조건](../../../docs/features/spatial-analysis/probe.mjs#L90) [비교](../../../packages/rendering/src/features/material/research-quality.ts#L148) |

### 19 구현 범위 및 우선순위

| 원문 항목 | 분류 | 의미와 적용 한계 | 소스 |
|---|---|---|---|
| `기존 수학 함수 검토` | 직접 | 집계·비선형 함수부터 확인한다. | [집계](../../../packages/engine/src/operation/collection.ts#L159) [각·지수·로그](../../../packages/engine/src/operation/math.ts#L73) |
| `기존 필드 연산 검토` | 직접 | 공간별 미분과 경계를 확인한다. | [필드](../../../packages/engine/src/field/volume.ts#L351) [경사](../../../packages/rendering/src/features/field/raster.ts#L311) |
| `기존 이미지 처리 검토` | 직접 | 채널 해석과 마스크 처리를 확인한다. | [마스크](../../../packages/rendering/src/features/material/image-filter.ts#L18) [채널](../../../packages/rendering/src/features/material/image-channel.ts#L61) |
| `기존 Metrics 검토` | 직접 | 시계열 스키마와 분모를 확인한다. | [메트릭식 · 02 작업본](baseline.ko.md#L9) (`../../../packages/engine/src/metrics/expression.ts#L26`) [시계열](../../../packages/engine/src/metrics/query.ts#L32) |
| `기존 Query 검토` | 직접 | 행과 정적 자료의 경계를 확인한다. | [행질의](../../../packages/engine/src/declaration/query.ts#L20) [행변환](../../../packages/engine/src/operation/collection.ts#L25) |
| `기존 IR 실행 구조 검토` | 직접 | 입력·계획·실행 경계를 확인한다. | [입력](../../../packages/engine/src/operation/plan.ts#L39) [실행](../../../packages/engine/src/operation/plan.ts#L293) |
| `기존 GPU Compute 검토` | 직접 | GPU 호출 경로를 소스로 확인했다. 성능은 별도 측정 대상이다. | [디스패치](../../../packages/rendering/src/device/webgpu/device.ts#L600) [GPU경로](../../../packages/rendering/src/features/water/fourier.ts#L59) |
| `Spatial Data Abstraction` | 확장 | P0. 기존 자료형 위에 관측 문맥을 붙인다. | [좌표](../../../packages/engine/src/spatial/index.ts#L326) [체적격자](../../../packages/engine/src/field/volume.ts#L29) |
| `Sampling & Region Selection` | 합성 | P0. 영역과 표본 중심을 명시한다. | [지형격자](../../../packages/engine/src/analysis.ts#L25) [행변환](../../../packages/engine/src/operation/collection.ts#L25) |
| `Statistical Analysis` | 합성 | P0. 가중 모멘트·구간 질량을 우선한다. | [집계](../../../packages/engine/src/operation/collection.ts#L159) [그룹](../../../packages/engine/src/operation/collection.ts#L289) |
| `Frequency Analysis` | 확장 | P0. 64² 기준에서 시작해 대역과 단위를 노출한다. | [역변환](../../../packages/rendering/src/features/water/fourier.ts#L14) [DFT](../../../packages/rendering/src/representation/domains/spatial.ts#L76) |
| `Spatial Correlation` | 공개 | P0. 임의 두 채널과 유효 쌍 규약을 공유한다. | [Pearson](../../../packages/rendering/src/features/material/research-metrics.ts#L70) [공간통계](../../../packages/rendering/src/representation/domains/spatial.ts#L83) |
| `Gradient Analysis` | 직접 | P0. 중앙차분·체적 미분을 재사용한다. | [필터](../../../packages/rendering/src/features/material/runtime-raster.ts#L132) [발산·회전](../../../packages/engine/src/field/volume.ts#L406) |
| `Descriptor & Fingerprint` | 확장 | P0. 버전·관측 맥락을 직렬화한다. | [직렬화](../../../packages/rendering/src/representation/statistics.ts#L264) [저장식](../../../docs/features/spatial-analysis/probe.mjs#L64) |
| `Comparison Functions` | 합성 | P0. 특징별 방향과 독립 비용을 유지한다. | [산술](../../../packages/engine/src/operation/math.ts#L17) [비교](../../../packages/rendering/src/representation/domains/spatial.ts#L145) |
| `Declarative Analysis Profile` | 확장 | P0. 저장된 분석식에서 커널 입출력 의미를 추적한다. | [입력](../../../packages/engine/src/operation/plan.ts#L39) [파이프라인](../../../packages/rendering/src/features/material/runtime-raster.ts#L264) |
| `Metrics & Query Integration` | 확장 | P0. 상세 결과 참조와 계측을 분리한다. | [행질의](../../../packages/engine/src/declaration/query.ts#L20) [메트릭식 · 02 작업본](baseline.ko.md#L9) (`../../../packages/engine/src/metrics/expression.ts#L26`) |
| `Image / Texture Analysis Profile` | 합성 | P0. 선형 채널·주파수·경사·이음새를 엮는다. | [채널](../../../packages/rendering/src/features/material/image-channel.ts#L61) [비교](../../../packages/rendering/src/features/material/research-quality.ts#L148) |
| `Morphological Analysis` | 직접 | P1. 사각 구조 요소의 침식·팽창은 즉시 사용한다. | [필터](../../../packages/rendering/src/features/material/runtime-raster.ts#L132) [파이프라인](../../../packages/rendering/src/features/material/runtime-raster.ts#L264) |
| `Topology & Connectivity` | 확장 | P1. 임계 성분을 출발점으로 분기를 다룬다. | [라벨](../../../packages/rendering/src/features/material/runtime-raster.ts#L211) [오프라인골격](../../../docs/features/procedural-material/catalog/improvement/structure.mjs#L43) |
| `Orientation Analysis` | 공개 | P1. 방향량과 빈도를 따로 보존한다. | [오프라인방향](../../../docs/features/procedural-material/catalog/improvement/structure.mjs#L144) [구조](../../../packages/rendering/src/features/material/research-metrics.ts#L115) |
| `Density & Neighborhood` | 합성 | P1. 작은 점집합에서 전수 방식으로 검산한다. | [정규화](../../../packages/engine/src/operation/vector.ts#L69) [그룹](../../../packages/engine/src/operation/collection.ts#L289) |
| `Multi-scale Analysis` | 합성 | P1. 대역 제한과 피라미드를 구성한다. | [재표본](../../../packages/rendering/src/features/field/raster.ts#L367) [커널](../../../packages/rendering/src/features/material/runtime-raster.ts#L160) |
| `Progressive Evaluation` | 합성 | P1. 관측 단계별 중단 조건을 선언한다. | [점진계획](../../../packages/engine/src/progressive/plan.ts#L67) [판정](../../../packages/engine/src/observation/match.ts#L100) |
| `PBR Channel Analysis` | 직접 | P1. 고정 채널 관계는 P0 비교에도 사용할 수 있다. | [높이](../../../packages/rendering/src/features/material/research-quality.ts#L185) [비교](../../../packages/rendering/src/features/material/research-quality.ts#L148) |
| `Terrain Analysis` | 직접 | P1. 기존 지형 채널을 교차 기준으로 삼는다. | [지형결과](../../../packages/engine/src/analysis.ts#L69) [유로](../../../packages/rendering/src/features/terrain/flow.ts#L40) |
| `Vegetation Analysis` | 합성 | P1. 점과 환경 채널을 결합한다. | [점](../../../packages/rendering/src/representation/points.ts#L32) [그룹](../../../packages/engine/src/operation/collection.ts#L289) |
| `GPU Analysis Backend` | 확장 | P2. CPU 기준과 전송 포함 비용을 대조한다. | [GPU경로](../../../packages/rendering/src/features/water/fourier.ts#L59) [디스패치](../../../packages/rendering/src/device/webgpu/device.ts#L600) |
| `Sparse Data Analysis` | 확장 | P2. 미상과 비점유를 구분한다. | [점유](../../../packages/rendering/src/representation/voxel.ts#L99) [보관](../../../packages/rendering/src/representation/archive.ts#L40) |
| `Chunk & Streaming Analysis` | 확장 | P2. 전달 영역과 결합 가능한 요약량을 명시한다. | [반경](../../../packages/rendering/src/features/material/runtime-raster.ts#L52) [병합](../../../packages/rendering/src/representation/statistics.ts#L136) |
| `Incremental Analysis` | 확장 | P2. 영역 및 행 변경을 전역 무효화와 구분한다. | [갱신](../../../packages/rendering/src/features/material/runtime-raster.ts#L295) [색인](../../../packages/engine/src/composition/materialized.ts#L148) |
| `Shared Intermediate Cache` | 확장 | P2. 입력 버전·정밀도·커널·영역이 같은 중간값만 공유한다. | [버전](../../../packages/rendering/src/representation/planner.ts#L59) [갱신](../../../packages/rendering/src/representation/statistics.ts#L240) |
| `Batch Evaluation` | 확장 | P2. 실행 호스트에 분석용 어댑터를 연계한다. | [배치](../../../packages/engine/src/execution/batch.ts#L44) [작업자](../../../packages/engine/src/execution/batch-worker.ts#L51) |
| `Geometry Analysis` | 합성 | P2. 기본 형상량과 양방향 표본 오차를 구성한다. | [면적](../../../packages/engine/src/operation/analysis.ts#L56) [근접](../../../packages/engine/src/operation/analysis.ts#L108) |
| `Volume & Field Analysis` | 합성 | P2. 물리 미분과 점유를 모은다. | [필드](../../../packages/engine/src/field/volume.ts#L351) [점유](../../../packages/rendering/src/representation/voxel.ts#L99) |
| `Radiance Analysis` | 공개 | P2. 관측광 조건과 필름 오차를 결합한다. | [필름](../../../packages/rendering/src/lighting/metrics.ts#L380) [물리](../../../packages/rendering/src/lighting/metrics.ts#L328) |
| `Spatiotemporal Analysis` | 확장 | P3. 정렬·지속성·시공간 대역을 검증한다. | [시간축](../../../packages/engine/src/sequence/clock.ts#L10) [월드](../../../packages/engine/src/worlds/index.ts#L41) |
| `Perceptual Analysis` | 확장 | P3. 독립 관찰자 평가와의 관계를 검증한다. | [외관](../../../packages/rendering/src/features/material/research-metrics.ts#L202) [품질](../../../packages/rendering/src/lighting/metrics.ts#L432) |
| `Advanced Topological Analysis` | 신규 | P3. 고차 구멍과 여과에 대한 기본 연산을 검토한다. | [라벨](../../../packages/rendering/src/features/material/runtime-raster.ts#L211) [검사](../../../packages/engine/src/operation/analysis.ts#L193) |
| `Cross-representation Evaluation` | 확장 | P3. 같은 관측량으로 재표본화한 증거가 필요하다. | [대조](../../../packages/engine/src/observation/match.ts#L54) [선택](../../../packages/rendering/src/representation/planner.ts#L215) |
| `Multi-world Comparison` | 확장 | P3. 세계별 기준·시계·실행 조건을 정렬한다. | [월드](../../../packages/engine/src/worlds/index.ts#L41) [시간축](../../../packages/engine/src/sequence/clock.ts#L10) |
| `Gameplay Spatial Analysis` | 합성 | P3. 공간 질의 결과를 플레이 관측과 함께 해석한다. | [행질의](../../../packages/engine/src/declaration/query.ts#L20) [경로](../../../packages/engine/src/ai/navigation.ts#L22) |
| `Editor Analysis Workspace` | 확장 | P3. 동일한 결과와 선택 영역을 여러 투영에서 참조해야 한다. | [투영](../../../packages/editor/src/live/projection.ts#L39) |

<a id="texture"></a>

## 첫 도메인 · Texture Analysis 함수 47개 대조

[도메인 제안서의 분석 함수](../composable-learning/texture-analysis/proposal.ko.md#L34) 중 공통 표에 같은 철자로 나온 25개는 위 §5와 §7.1의 판정·근거를 따른다. 색상·통계 4개, 주파수 8개, 공간 5개, 구조 7개, 지각 1개다. 나머지 이름 22개는 다음과 같다. 이 별도 대조는 Spatial Analysis 원문의 305개 집계에 더하지 않는다.

| 도메인 이름 | 분류 | 적용 조건 | 근거 |
| --- | --- | --- | --- |
| `palette` | 합성 | 색 구간의 질량 순으로 대표 색과 비중을 뽑는다. 근접 색 병합과 색 공간은 프로파일에 둔다 | [구간](../../../packages/rendering/src/features/material/research-metrics.ts#L26) [정렬](../../../packages/engine/src/operation/collection.ts#L325) |
| `contrast` | 합성 | 선형 휘도의 표준편차 또는 명시한 국소 범위로 계산한다. 조명 캡처 대비와 알베도 대비를 구별한다 | [휘도](../../../packages/rendering/src/features/material/research-samples.ts#L97) [패치](../../../packages/rendering/src/features/material/research-metrics.ts#L146) |
| `saturation` | 공개 | 기존 보정용 평균은 채널 최대−최소 차이다. HSV 채도와 구분하고 값의 분포를 요구하면 집계 전 값을 보존한다 | [보정 계산](../../../packages/rendering/src/features/material/research-samples.ts#L207) |
| `colorCorrelation` · `channelCorrelation` | 공개 | 같은 격자의 색 또는 PBR 채널로 짝지은 Pearson이다. 유효 쌍과 상수 플래그를 유지한다 | [상관](../../../packages/rendering/src/features/material/research-metrics.ts#L70) [채널 대조](analysis-material.ko.md#relationship) |
| `localVariance` · `spatialDensity` | 합성 | 물리 창별 중심 제곱 평균과 유효 면적당 개수로 구성한다 | [집계](../../../packages/engine/src/operation/collection.ts#L159) [창 실행](ir.probe.mjs#L50) |
| `stationarity` | 합성 | 위치가 다른 같은 크기 창의 모멘트와 상관 변화로 비균일성을 진단한다. 유한 자료로 정상성을 증명할 수 없다 | [고정 창](../../../packages/rendering/src/representation/domains/spatial.ts#L83) |
| `edgeDensity` · `edgeOrientation` | 합성 | 기울기 크기 임계값과 노출 면적, 축 방향의 각도 분포를 사용한다. 경계 접선과 기울기는 직교한다 | [기울기](../../../packages/rendering/src/features/material/runtime-raster.ts#L143) |
| `periodicity` | 합성 | 대역과 비영 지연의 상관 피크로 반복을 찾는다. 기본 주기와 배수를 구분할 때 원래 계수를 보존한다 | [주파수 대조](inventory.check.mjs) [공개 상관](../../../packages/rendering/src/representation/domains/spatial.ts#L134) |
| `heightDistribution` · `roughnessDistribution` · `metallicDistribution` | 합성 | 같은 표본의 높이 영점·배율을 맞춘 후 채널마다 구간과 분위수를 선언한다. 상수 금속성과 입력 누락을 구별한다 | [표본](../../../packages/rendering/src/features/material/bake.ts#L184) [분위수](../../../packages/rendering/src/features/material/research-samples.ts#L104) |
| `slopeDistribution` · `normalDistribution` | 합성 | 경사량과 법선 구면 분포를 구별한다. 접선 성분 길이만으로 방위각을 복구할 수 없다 | [법선](../../../packages/rendering/src/features/material/bake.ts#L174) [접선](../../../packages/rendering/src/features/material/research-metrics.ts#L35) |
| `surfaceCurvature` | 확장 | 매개 곡면의 곡률을 기준으로 높이 맵의 물리 간격과 표면 매개화를 정해 비교한다 | [곡률](../../../packages/engine/src/operation/surface.ts#L68) |
| `surfaceVariation` | 합성 | 물리 길이별 높이·거칠기·법선의 변화량을 각각 유지한다 | [잔차 에너지](../../../packages/rendering/src/features/material/research-metrics.ts#L44) |
| `gramMatrix` | 합성 | 정렬된 특징 행렬의 채널별 내적 합으로 표현할 수 있다. 어떤 특징을 추출하고 정규화할지는 별도 선택이다 | [행 집계](../../../packages/engine/src/operation/collection.ts#L159) |
| `featureDistance` · `multiScaleSimilarity` | 합성 | 특징별 단위와 거리, 스케일별 가중치를 따로 지정한다. 지각 품질에 대한 근거가 필요하다 | [거리](../../../packages/rendering/src/features/material/research-metrics.ts#L13) [외관](../../../packages/rendering/src/features/material/research-metrics.ts#L202) |
| `patchDistribution` | 공개 | 내부 16·32칸 패치의 휘도·대비·기울기와 유효 영역 선택을 재사용한다. 임의 물리 크기는 추가 계약이다 | [패치](../../../packages/rendering/src/features/material/research-metrics.ts#L146) |

## 검증 범위와 재현

저장소 루트에서 실행한다. API 검색은 후보를 찾는 단계다. 소스 모듈을 직접 가져오는 테스트와 공개 패키지에서 가져오는 검산을 구분했다.

```sh
node --import tsx packages/cli/src/main.ts find guide 'spatial analysis' --limit 3
node --import tsx packages/cli/src/main.ts get api --module everlight-engine/operation
node --import tsx docs/features/spatial-analysis/inventory.check.mjs
node --import tsx --test packages/rendering/tests/{representation-domains-spatial,procedural-runtime-fields,representation-domains-statistics,representation-domains-voxel,representation-domains-points}.test.ts tests/{analysis,metrics-query,metrics-window,operation-analysis-geometry}.test.ts
```

- 마지막 명령은 Bash·Zsh 중괄호 전개를 사용했다. 9개 파일에서 **48개 통과, 실패·건너뜀 0개**였다. [대역·창 검사](../../../packages/rendering/tests/representation-domains-spatial.test.ts#L33), [래스터 지역과 전역 처리](../../../packages/rendering/tests/procedural-runtime-fields.test.ts#L124), [지형](../../../tests/analysis.test.ts), [계측](../../../tests/metrics-query.test.ts), [기하](../../../tests/operation-analysis-geometry.test.ts)가 포함된다. 전체 엔진 회귀, 브라우저, 장치 실행 및 성능 증거는 이 수치에 포함하지 않는다.
- 검산 코드는 원문 표의 절 번호와 이름을 함께 대조한다. 같은 이름이 다른 절에 반복될 수 있다. 113개 함수와 74개 도메인 기능을 포함한 **305개 표 항목**의 누락·중복·분류 표기와 소스 링크를 검사한다. 표의 모든 수식이나 적용 가설의 실행을 뜻하지 않는다.
- 별도의 공개 경로 검산에서 64칸에 4주기와 5주기인 코사인파의 상대 대역 차는 2.22×10⁻¹⁶, 8칸 이동 상관 차는 0.302836, 최대 상관 차는 0.365757이었다. 같은 대역의 두 다른 패턴을 구분하려면 시차나 원래 주파수 계수가 필요하다. 4주기파에서 역변환을 이용한 전력과 공개 대역의 합은 0.5로 일치했다.
- 1×1 패치 하나만 넣은 공간 통계와 모든 값보다 높은 임계값으로 만든 거리 변환이 각각 실패했다. 불완전한 관측과 빈 대상에 0을 채워 넣으면 이 실패를 감춘다.
- 기울기 1인 선형 램프에서 clamp의 끝은 0.5, 안쪽은 1이다. 또 원점이 다른 같은 크기의 두 격자가 그대로 결합된다. 이 동작 때문에 프로파일의 비교 전제에 경계 정책과 표본 좌표를 포함해야 한다.

- [불변 입력 계약을 의도적으로 어긴 대조](inventory.check.mjs#L145)에서 같은 래스터의 첫 값을 배열에 직접 쓰면 이전 기울기 0.5가 반환됐고 전체 재실행은 0이었다. [정상 편집](../../../packages/rendering/src/features/field/raster.ts#L125)으로 새 판을 만들면 모든 셀이 전체 재실행과 일치했다. 동일 객체를 다시 읽는 최적화에 내용 동일성까지 맡기면 안 된다.
