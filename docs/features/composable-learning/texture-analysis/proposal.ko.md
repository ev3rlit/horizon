# Texture & Material Analysis

**Spatial Analysis의 첫 도메인 · Composable Learning의 머티리얼 실험**

2027-01-01 · [Spatial Analysis](../../spatial-analysis/proposal.ko.md) · [01 전체 분석](../../spatial-analysis/analysis.ko.md) · [47개 함수 대조](../../spatial-analysis/analysis-inventory.ko.md#texture) · [Composable Learning](../proposal.ko.md) · [제안 원문 16개 절](original.ko.txt) · [기존 역량과 검산](#evidence) · [벤치마크](#benchmark) · [우선순위와 완료 조건](#delivery)

**Texture Analysis는 참조와 후보에서 같은 특성을 재고 차이를 돌려준다. 외부 AI는 그 차이를 해석하고 다음에 고칠 생성 규칙을 고른다.** 예를 들어 색 분포가 같은 두 표면에서도 줄무늬 간격이 두 배가 되면 주파수와 일정 거리의 자기상관이 달라진다. 이때 AI가 먼저 받을 정보는 어느 축에서 반복이 얼마나 줄었는지다.

[Spatial Analysis](../../spatial-analysis/proposal.ko.md#boundary)가 공간 표본, 공통 통계·주파수·상관·미분, 특징 저장과 비교를 담당한다. 이 문서는 이미지와 머티리얼이 채널과 물리 기준을 해석하고 공통 함수를 합성하는 방법을 다룬다. [Composable Learning](../proposal.ko.md#responsibilities)은 그 결과를 활용한다. 도메인 패키지 위치, 함수 이름, 스키마와 임계값은 제안이며 실제 실행한 경로는 [검산](#evidence)에 표시한다.

<a id="boundary"></a>

## 1. 한 번의 실험에서 주고받는 것

| 순서 | 실행 주체와 입력 | 돌려주는 결과 |
| --- | --- | --- |
| 1. 비교 조건 선택 | 사람 또는 AI가 관측할 특성, 단위, 좌표계, 허용 오차와 비용 한도를 선언한다. | 재사용할 분석 프로파일과 별도의 평가 기준 |
| 2. 참조 분석 | 허가된 평가 환경에서 참조 맵의 출처·판·물리 범위를 확인하고 프로파일을 실행한다. | 참조 Spatial Descriptor와 누락 사유. 입력과 계산 조건이 같으면 재사용한다. |
| 3. 후보 생성 | Everlight가 기존 머티리얼 IR을 검증하고 지정한 시드·크기에서 실행한다. | 채널별 표본, 필요할 때 조명 시편, 실제 생성 비용 |
| 4. 후보 분석과 비교 | Texture Analysis가 동일한 프로파일로 후보의 특징을 추출하고 비교 가능성을 검사한다. | 참조값, 후보값, 차이의 방향과 크기, 세부 분포, 비교하지 못한 이유 |
| 5. 질의와 판단 | AI가 오차가 큰 특성, 보존할 채널, 이전 반복과의 차이를 질의한다. | 기각·유지·추가 측정 중 하나를 고른 이유와 다음 가설 |
| 6. 재실행과 보존 | AI가 기존 함수의 입력 또는 연결을 고친 뒤 같은 조건에서 재실행한다. 사람이나 AI가 결과를 선택한다. | 다시 합성할 수 있는 생성 IR과 별도 검증 기록 |

분석 패키지는 이미지나 필드를 입력으로 받는다. 재질 생성, 파라미터 변경, 후보 탐색·선정, 중단 결정이나 운영 환경 반영 권한은 갖지 않는다. AI가 외부 최적화 도구를 사용할 경우에도 입력 범위와 선택 근거를 기록한다. 정적 표본 분석은 월드 없이 실행하며, 시간에 따라 달라지는 표면에는 관측한 시점과 상태의 판을 추가한다.

**산출물을 분리한다.** 배포할 생성 IR에는 함수 정의, 참조하는 연산의 판, 유한한 파라미터와 시드를 둔다. 분석 프로파일·특징 데이터·평가식·시편·실험 이력은 평가 쪽에 둔다. 원본 파일, 좌표별 표본, 원본을 복원할 수 있는 계수 표나 주파수 배열을 생성 IR에 넣지 않는다. 원본과 분석 캐시에 접근할 수 없는 환경에서 최종 IR을 다시 실행해 검증한다.

<a id="profiles"></a>

## 2. 분석 함수와 평가 함수의 합성

생성 함수는 표면을 만든다. 분석 함수는 표면에서 값을 추출한다. 비교 함수는 같은 의미의 두 값을 받아 거리를 구한다. 평가 함수는 거리와 비용에 작업별 허용 범위나 가중치를 적용한다. 이를 분리하면 **평가 가중치만 바꿀 때는 원본을 다시 분석할 필요가 없다.**

### 04A 이후의 관측 순서

[나무판과 벽돌의 기록](../../spatial-analysis/improvement.ko.md)을 반영해 높이 맵에서 [공통 구조 관측](../../spatial-analysis/proposal.ko.md#structure)을 먼저 실행한다. 원본 파일명, 제품 분류, 다른 제작자의 결과를 단서로 제공하지 않는다. 축별 물리 간격과 유효 범위, 방향과 이방성, 직선 지지율, 반복 간격 후보와 불확실성을 전달한다. 필요하면 다른 축을 함께 이동해 줄 사이의 어긋남을 확인한다. 높이가 없을 때 휘도에서 얻은 추정을 실측 높이로 표시하지 않는다.

AI가 [가설과 생성 골격](../proposal.ko.md#structure)을 정하면 동일한 관측을 후보에 적용한다. 강한 직선이 사라지거나 새로 생긴 경우, 간격이나 방향이 어긋난 경우를 구분한다. 모호한 결과는 추가 관측 대상으로 남긴다. 구조가 확인된 뒤에 색, 거칠기, 높이 분포와 채널 관계를 다룬다. 필수 구조 실패와 미측정을 구분하며 둘 다 외관 점수만으로 채택할 수 없다. 규칙적인 구조가 약한 원본에 격자를 강제하지 않는다.

[후속 검산](../../spatial-analysis/structure.ko.md)에서 판재의 세로 홈은 돌아왔지만 선형 RGB 평균이 원본보다 낮았다. 벽돌은 반복 간격을 맞췄지만 줄눈의 반복을 과장했다. [제작 도구](../../spatial-analysis/structure.ko.md#usage)에서는 높이 폭, 8방향 연결 입자의 지름, 방향 분포, 42개 축별 자기상관, 중립 높이 이상 면적률 오차와 휘도·거칠기·높이 간 관계를 골격과 별도로 보호할 수 있다. 보호 항목과 허용치는 첫 편집 전에 고정한다. 지정한 준거를 넘거나 필수 채널을 측정할 수 없으면 교체를 보류한다.

### 같이 변하는 표면 특성

[기존 6종 검토](../../spatial-analysis/refinement.ko.md#review)에서 두 제작 방식 모두 거칠기 표준편차가 0이었다. 원본 판재와 벽돌의 높이·거칠기 상관은 각각 −0.527, −0.385였고 나머지 네 재질의 절댓값은 0.11 미만이었다. 모든 돌출부를 똑같이 매끄럽게 만드는 규칙은 피한다.

재질 어댑터에서 공통 [스케일별 잔차](../../spatial-analysis/proposal.ko.md#refinement)를 높이·선형 휘도·거칠기에 적용한다. [PBR 프로파일](../../../../scripts/composable-learning/pbr.mjs)은 상하위 높이 구간의 거칠기 차이와 채널 상관, 법선 기울기·방향 분포를 구분한다. 평균과 표준편차가 가까워도 반대 부위에 광택이 생길 수 있다. 법선 축, 높이 영점, 색 변환, 유효 영역과 채널 출처를 확인한다. 누락·추정·상수로 상관을 구할 수 없으면 해당 근거는 `need`로 남긴다.

[재합성 예제](../../spatial-analysis/refinement.ko.md#usage)에서 생성 필드를 공유하거나 일부에만 적용하고 관측을 반복한다. 보정 곡선은 값의 분포를 바꾸므로 적용 뒤에는 스케일별 변화와 공간적 관계도 다시 확인한다.

<a id="conditional"></a>

### 경계와 내부를 분리해 조명 아래에서 확인한다

[6종 실험](../../spatial-analysis/reconstruction.ko.md)에서 확산광의 휘도 통계가 여섯 재질 모두 개선돼도 사광은 두 재질만 개선됐다. [현재 제작 도구](../../../../scripts/composable-learning/conditions.mjs)는 높이·휘도·법선 기울기·거칠기의 값과 공간 미분 조건으로 표본을 나눈다. 한 조건 안에서 표본 수·점유율, 높이·휘도·거칠기·법선의 평균과 표준편차, 조건부 채널 상관을 함께 비교한다. 기울기 구간은 용도에 따라 선언하고 원본·후보에 같은 단위를 쓴다.

확산광·사광·합성 스튜디오 조명 중 필요한 관측을 선택한다. [동일한 CPU 평면 시편](../../spatial-analysis/conditional.ko.md#usage)에서 표시 휘도의 세 대역과 축별 경계 반응을 따로 읽는다. 입력 알베도의 선형 휘도와 렌더링 후의 밝기를 섞지 않는다. 색 공간·법선 축·금속성 등 필요한 근거가 빠진 조명 행은 `need`로 둔다. 시편을 확인한 사람이 내리는 판단과 각 지표의 판정을 구분한다.

### 분석 함수 후보

[원문 §5](original.ko.txt#L104)의 후보를 입력과 관찰 목적에 따라 구분한다. 한 프로파일에서 필요한 항목만 선택한다. 함수가 반환한 중간값은 다른 분석의 입력으로 다시 쓸 수 있다.

| 분석 | 함수 후보 | 기록하거나 구분할 것 |
| --- | --- | --- |
| 색상·통계 | `histogram`, `mean`, `variance`, `quantile`, `palette`, `contrast`, `saturation`, `colorCorrelation` | 전달 함수, 채널, 구간 경계, 알파·마스크, 분산과 분위수의 계산 규칙 |
| 주파수 | `fft`, `powerSpectrum`, `radialSpectrum`, `wavelet`, `frequencyBands`, `dominantFrequency`, `spectralSlope`, `spectralAnisotropy` | 평균 제거, 창·경계, 정규화, 축별 간격, 대역 에너지와 우세 방향. 방사형 평균만으로는 방향을 판정하지 않는다. |
| 공간 | `autocorrelation`, `crossCorrelation`, `localVariance`, `spatialDensity`, `coOccurrence`, `pairCorrelation`, `nearestNeighbor`, `stationarity` | 변위 벡터와 단위, 유효한 표본 쌍 수, 반복 경계 여부, 위치별 편차 |
| 구조 | `edgeDensity`, `edgeOrientation`, `structureTensor`, `connectedComponents`, `componentDistribution`, `skeletonize`, `branchDistribution`, `curvature`, `periodicity`, `shapeDistribution` | 경계 추출법, 임계값, 연결 규칙, 길이·면적·분기, 타일을 가로지르는 연결 |
| PBR 표면 | `heightDistribution`, `slopeDistribution`, `normalDistribution`, `roughnessDistribution`, `metallicDistribution`, `surfaceCurvature`, `channelCorrelation`, `surfaceVariation` | 채널별 분포와 공통 마스크 안의 관계. 예를 들어 돌출부와 함몰부의 거칠기 차이를 따로 비교한다. |
| 지각 특성 | `gramMatrix`, `featureDistance`, `patchDistribution`, `multiScaleSimilarity`, `perceptualDistance` | 기초 지표가 놓친 차이를 독립 시각 평가로 확인했을 때 검토한다. 사용한 특징 추출기, 입력 변환과 판을 고정한다. |

### 합성 규칙

- **순서가 있는 계산**은 앞 단계의 출력을 다음 단계의 입력으로 넘긴다. 예를 들어 선형 휘도 → 평균 제거 → 주파수 변환 → 전력 스펙트럼 → 대역 에너지 순이다. 방향성과 방사형 분포는 같은 전력 스펙트럼에서 분기한다.
- **독립적인 계산**은 같은 원본이나 공통 중간값을 읽고 이름이 있는 결과를 함께 반환한다. 히스토그램의 출력을 그대로 FFT에 넣지 않는다. 합성한 프로파일도 다시 다른 프로파일에 넣을 수 있다.
- **합성 전 검증**에서 채널·단위·값 형태·좌표계가 맞는지 확인한다. 이름과 의미가 모두 같은 항목은 공유하고, 같은 이름에 다른 계산을 연결하면 경로와 충돌 원인을 돌려준다. 필요한 변환은 명시한다.
- **비교 기준은 별도 선언**으로 둔다. 동일 표면에 대한 통계 비교, 정렬된 타일의 문양 비교, 렌더링 비용 비교를 독립적으로 구성한다. 평가식을 바꾼 뒤에는 같은 판의 기준과 후보를 다시 채점한다.

아래는 [원문 §7](original.ko.txt#L237)을 공통 연산과 도메인 입력으로 분리한 **제안 문법**이다. `textureAnalysis.channels`는 도메인이 맵의 의미와 좌표를 확인해 공간 입력을 제공하는 부분이다. `spatialAnalysis`는 이 입력에 대한 계산을 선언한다. 현재 실행 가능한 질의는 [검산 코드](probe.mjs#L61)에 있다.

```ts
const color = spatialAnalysis.compose({
  histogram: spatialAnalysis.histogram({ channel: 'linearRgb', bins: 64 }),
  variance: spatialAnalysis.variance({ channel: 'luminance' }),
})
const scales = spatialAnalysis.compose({
  bands: spatialAnalysis.frequencyBands({ channel: 'luminance', unit: 'cycles/m', edges: [0, 2, 8, 32] }),
  repeat: spatialAnalysis.autocorrelation({ channel: 'luminance', offsetM: [0.5, 0] }),
})
const common = spatialAnalysis.compose({ color, scales })
const soil = spatialAnalysis.compose({ common, grain })
const wood = spatialAnalysis.compose({ common, orientation })
const rock = spatialAnalysis.compose({ common, fracture, surface })

const reference = spatialAnalysis.analyze(textureAnalysis.channels(referenceMaps), rock)
const candidate = spatialAnalysis.analyze(textureAnalysis.channels(generatedMaps), rock)
const differences = spatialAnalysis.compare(reference, candidate)
const evaluation = spatialAnalysis.evaluate({ differences, costs: measuredCosts }, qualityAndCost)
```

여기서 `grain`, `orientation`, `fracture`, `surface`는 선택한 함수들로 미리 구성한 하위 프로파일이다. `measuredCosts`는 같은 후보의 직렬화·실행에서 측정한 비용이고 `qualityAndCost`는 별도로 선언한 기준이다. 모래·암석의 입자에는 위치에 덜 민감한 분포와 이웃 관계를 우선한다. 벽돌·타일에는 반복 주기, 줄눈 폭과 방향을 추가하고, 문양의 위치까지 고정한 경우에만 정렬한 영역의 대응 오차와 SSIM을 쓴다.

<a id="fingerprint"></a>

## 3. 텍스처의 Spatial Descriptor와 Spatial Fingerprint

[원문 §6](original.ko.txt#L201)의 Texture Fingerprint를 [두 가지 공통 표현](../../spatial-analysis/proposal.ko.md#descriptor)으로 확장한다. 원본과 후보 각각에서 추출한 상세 특징·분포와 출처는 **Spatial Descriptor**에 담는다. 검색이나 빠른 비교에 필요한 특징만 골라 정규화하면 **Spatial Fingerprint**가 된다. 색 분포 요약이 같아도 구조가 다를 수 있다. 캐시의 입력 동일성은 별도의 내용 지문과 해석 조건으로 확인한다.

| 묶음 | 필요한 정보 | 사용하는 이유 |
| --- | --- | --- |
| 출처 | 원전·에셋·채널 식별자, 실제 파일 또는 생성 IR과 의존성의 지문, 시드·입력값 | 원본 판 변경과 다른 시드·후보를 구별하고 평가 자료의 유출을 추적한다. |
| 표본 | 원래 격자와 분석 격자, 물리 크기와 픽셀 간격, 크롭·방향·좌표계, 경계 처리, 마스크, 필터와 유효 대역 | 같은 물리 영역과 관측 가능한 크기만 비교한다. |
| 채널 의미 | 색 공간, 인코딩, 법선 기준, 높이 영점·배율·단위·분해능, 측정·생성·추정 여부, 불확실성과 누락 사유 | 의미가 다른 두 수치가 같은 단위로 보이는 오류를 막는다. |
| 분석 선언 | 스키마와 프로파일 판, 함수별 판·인자, 정규화와 정밀도, 의존한 중간 결과 | 계산 결과의 재현과 선택적 무효화에 쓴다. |
| 결과 | 항목별 식별자·값·단위·표본 수·상태, 분포의 구간 경계, 큰 결과의 위치와 지문 | AI는 요약으로 시작하고 필요한 분포나 범위만 추가 조회한다. |

### 비교 전 검사

1. 참조와 후보의 물리 범위와 공통 표본 대역을 먼저 맞춘다. 해상도별로 같은 물리 주파수를 비교하고, 어느 한쪽에 없는 고주파는 미측정으로 기록한다. 원본을 확대해 새 근거를 만들지 않는다. 실제 크기를 모르면 픽셀 단위 실험으로 명시하고 미터 단위 판정은 보류한다.
2. 색은 선언한 공간으로 변환한다. 거칠기·높이에는 색 전달 함수를 적용하지 않는다. 법선은 좌표 기준을 맞추고 필터링 후 정규화한다. RGB에서 추정한 높이·거칠기와 원본 PBR 맵에서 측정한 값은 구분한다. 금속도 누락을 자동으로 0으로 간주하지 않는다.
3. [기존 높이 비교 반례](../review-revised.ko.md#L20)에서는 m 단위라도 중립면이 달라 음수 변위가 사라졌다. 절대 높이 비교에는 양쪽의 영점·배율 근거가 필요하다. 영점이 없으면 가능한 경우 상대 분포만 표시한다. 모든 맵에 한 가지 중립면을 강제하지 않는다.
4. 상수 필드의 우세 주파수·정규화한 상관계수, 유효 표본이 없는 마스크, 지원하지 않는 해상도에는 값과 함께 상태를 반환한다. 정의할 수 없는 값은 `null`과 사유로 남긴다. 필수 항목이 없으면 종합 판정을 보류하고, 서로 모순되는 단위·범위는 비교 전에 거부한다.

### 캐시와 요청 비용

참조 특징은 **입력 내용과 해석 조건, 요청한 분석의 의존성**으로 식별한다. 같은 파일이라도 크롭·색 공간·필터·분석 함수 판이 달라지면 영향을 받은 결과만 다시 구한다. 생성 후보는 실제 IR과 의존 함수 판, 파라미터·시드·표본 조건 또는 생성한 표본의 지문으로 구분한다. 서로 다른 자료의 출처와 접근 권한은 캐시 적중으로 합치지 않는다.

AI가 색상 차이만 요청하면 법선 분석·FFT·렌더링은 생략할 수 있다. 이후 방향성까지 요청하면 이미 유효한 휘도와 전력 스펙트럼을 공유한다. 캐시에 없는 값, 계산이 필요 없었던 값과 실제 측정값 0을 구분한다. 비교식과 가중치는 비교·평가 결과의 캐시 키에만 반영한다. 계산 근거가 필요하면 원시 측정치까지 추적한다.

[헌법 §14.3](../../../../rules/constitution/README.md#L776)에 따라 지연 실행, 배치, 중간값 재사용과 CPU·GPU 선택은 실행 계획에서 결정한다. 128² 기초 통계 → 256² 주파수·공간 → 1024² 구조·표면 → 4096² 최종 확인은 예시다. 분석 대역이 맞지 않으면 더 정밀한 표본을 요청하거나 판정을 유보한다. 배치 순서와 캐시 유무에 따라 허용 오차 밖으로 결과가 달라지면 실패다.

<a id="comparison"></a>

## 4. 오차, 비용과 다음 질의

AI가 읽는 비교 결과는 특징 데이터 두 개와 비교 함수에서 나온다. 각 행은 실험·후보·기준·프로파일·함수 판과 표본 조건으로 거슬러 올라갈 수 있어야 한다. 다음은 [제안 원문 §8](original.ko.txt#L283)의 수치 예다. 실측치는 [아래 검산](#evidence)에 구분했다.

```json
{
  "metric": "frequency.highBandEnergy",
  "unit": "fraction",
  "reference": 0.45,
  "candidate": 0.28,
  "delta": -0.17,
  "relativeError": 0.3778
}
```

- 스칼라의 방향은 `delta = candidate − reference`로 고정한다. 이 예에서 후보의 고주파 에너지 비중은 참조보다 17%p 낮다. 절대 오차는 `|delta|`, 상대 오차는 `|delta| / |reference|`다. 기준이 0이거나 선언한 분해능보다 작으면 상대 오차는 비우고 절대 오차를 표시한다. 기존 카탈로그의 [분해능을 하한으로 둔 상대 오차](../../procedural-material/catalog/quality.ko.md#measure)는 별도의 비교식으로 식별하고 기존 점수의 의미를 유지한다.
- 분포에는 비교한 구간과 거리, 구간별 증감을 함께 남긴다. 방향은 축의 대칭과 각도 주기를 선언한다. 거리 하나로 변화 방향을 복원하려 하지 않는다. 단위가 다른 오차를 정렬할 때는 양의 허용 오차로 나눈 값처럼 의미가 분명한 비교 기준을 쓴다.
- **기준과의 차이**와 **직전 실행에서의 개선**은 서로 다르다. 같은 참조와 조건에서 이전 오차에서 현재 오차를 뺀 값이 양수라면 그 항목이 개선된 것이다. 함수 한 곳의 영향을 보려면 나머지 입력과 시드를 고정한 대조군을 둔다. 의존 관계만으로 원인을 확정하지 않는다.

| AI가 묻는 질문 | 반환할 근거 |
| --- | --- |
| 어떤 항목이 가장 많이 벗어났는가 | 허용 범위 초과 항목을 정렬한 상위 N개, 원래 값과 단위, 누락 항목 별도 목록 |
| 어떤 함수 변경이 영향을 줬는가 | 변경 전후 그래프 식별자와 호출 경로, 같은 조건에서의 차이, 보존할 다른 채널의 회귀 |
| 개선이 지속되는가 | 반복별 지표와 비용 추이, 동일 시드를 짝지은 차이, 시드별 편차·최악 조건·빠진 관측 |
| 어떤 후보를 유지할 것인가 | 품질과 비용을 따로 표시한 결과, 필요할 때만 참조·후보·차분 시편을 읽을 수 있는 위치 |

**다목적 평가**에서는 특성 오차, 직렬화한 IR과 필수 의존성의 바이트 수, 호출·계획 노드 수, 생성 시간, 분석 시간, 메모리, 해상도·시드 안정성과 반복 경계의 불연속을 각각 제공한다. 타일링을 요구하는 경우 맞은편 경계와 내부 이웃의 값·기울기 차이를 비교한다. 사용자나 AI가 종합식을 선택하면 단위별 기준량으로 정규화한 뒤 `L = w_t E_texture + w_s C_size + w_c C_compute`처럼 합성할 수 있다. 가중치와 함께 정규화 방식·목표 방향·필수 보존 조건을 기록한다. 비용 절감으로 필수 품질 실패나 자료 누락을 상쇄하지 않는다.

**다음 실험의 예**　콘크리트의 색 분포가 맞는데 고주파 에너지가 낮다면 AI는 먼저 해당 대역을 양쪽에서 관측할 수 있는지 확인한다. 관측할 수 있으면 입자 크기만 바꿔 주파수와 자기상관을 다시 잰다. 간격이 회복돼도 균열의 분기 수가 어긋나면 연결 구조를 다음 가설로 삼는다. 이 순서는 AI의 선택이며 분석기 안에 고정하지 않는다.

### GPU 반복 평가와 내보내기

[Icelandic Lava Rock의 실행 비용과 검산](lava-rock/performance.ko.md)을 기준으로 목적별 경로를 구분한다.

| 필요한 결과 | 실행 방법 | 512² 논리 데이터 |
|---|---|---:|
| 화면에서의 외관 | 표시용 패킹과 입력 변경 시 갱신 | 4 MiB |
| 물리 채널과 내보내기 | 전체 정밀도 GPU Compute로 네 평면 생성 | 16 MiB |
| 두 채널의 평균·분산·상관 | 생성과 블록 집계 결합, 마지막 두 텍셀만 읽기 | 중간·최종 합계 133,152 B, 반환 32 B |

높이는 깊이의 절반을 뺀 m 단위로 비교하고 거칠기는 저장된 네제곱 값에서 복원한다. 표시용 거칠기에는 미해상 경사 분산이 더해진다. 후보 판정에는 물리 채널을 사용한다. 시드 변경은 노이즈와 셀 사이의 상대 간격을 유지한다. 고정해야 하는 난수원까지 함께 바뀌는 그래프는 이 묶음 갱신을 사용하지 않는다.

<a id="evidence"></a>

## 5. 기존 엔진으로 어디까지 가능한가

공개 호출은 `@everlight/rendering/material`을 `material`, `@everlight/rendering/features`를 `features`, `everlight-engine/operation`을 `operation`으로 표기한다. 아래의 기존 재질 비교 경로는 그대로 사용할 수 있다. [공개 진입점](../../../../packages/rendering/src/features/material/research.ts)에서 개별 분석 함수를 프로파일로 조립하는 기능까지 제공하는지는 별도로 구분했다.

| 경로 | 현재 코드에서 확인한 동작 | 보강할 지점 |
| --- | --- | --- |
| 참조와 표본 | [원전 검증](../../../../packages/rendering/src/features/material/research-reference.ts#L55), [`material.materialSamples`](../../../../packages/rendering/src/features/material/bake.ts#L184), [`material.resampleMaterial`](../../../../packages/rendering/src/features/material/research-samples.ts#L283)을 활용한다. [내부 격자 정렬](../../../../packages/rendering/src/features/material/research-samples.ts#L165)은 물리 범위를 확인하고 축별로 성긴 쪽에 맞춘다. | 표본의 영점, 마스크, 유효 대역과 누락 사유를 특징 데이터까지 전달한다. |
| 고정된 재질 비교 | [`material.compareMaterial`](../../../../packages/rendering/src/features/material/research-quality.ts#L148)은 진단과 종합 판정을 반환한다. 내부에 [RGB 8×8×8 히스토그램과 상관계수](../../../../packages/rendering/src/features/material/research-metrics.ts#L25), [연결 성분·방향 등 구조 계산](../../../../packages/rendering/src/features/material/research-metrics.ts#L143)이 있다. | 현재 개별 함수는 이 공개 진입점에서 직접 조립할 수 없다. 채널, 구간, 변위, 단위와 불능 조건을 선언할 수 있게 하고, 기존 비교 결과를 회귀 시험으로 고정한다. |
| 주파수 | [공개 공간 통계](../../../../packages/rendering/src/representation/domains/spatial.ts#L118)는 64² 창의 대역 전력과 자기상관을 함께 구한다. [기존 에너지 계산](../../../../packages/rendering/src/features/material/research-metrics.ts#L42)은 2×2 블록 평균에서 벗어난 제곱합을 단계별로 구한다. [수면용 CPU 변환](../../../../packages/rendering/src/features/water/fourier.ts#L13)은 2의 거듭제곱인 정사각형에 정규화하지 않은 역변환을 제공한다. | [대역과 상관의 반례](../../spatial-analysis/analysis-evidence.ko.md#shape)를 함께 확인한다. 아래 검산은 실수 입력의 스펙트럼 크기에 한정해 이 변환을 활용했다. 범용 순방향 FFT·직사각형·위상·창·스케일의 계약은 별도로 검증한다. [GPU 렌더 패스](../../../../packages/rendering/src/features/water/fourier.ts#L104)는 이번 검산에서 실행하지 않았다. |
| 기초 통계 | [재질 분위수](../../../../packages/rendering/src/features/material/research-samples.ts#L103)는 정렬된 값 사이를 보간한다. [메트릭 조회](../../../../packages/engine/src/metrics/query.ts#L32)는 수집한 값의 순위로 분위수를 구한다. [메트릭 히스토그램](../../../../packages/engine/src/metrics/schema.ts#L39)은 계측 구간을 선언한다. | 같은 이름의 통계라도 표본·축·보간 방식이 다르면 구분한다. 예를 들어 두 수 0과 1의 중앙값은 선형 보간 시 0.5이고 최근접 순위법에서는 0이다. |
| 질의와 이력 | [`operation.collection`](../../../../packages/engine/src/operation/collection.ts#L25)으로 정적 행을 변환·필터·정렬·제한한다. 반복 관측은 필요할 때 [`metrics.define`과 `metrics.view` · 02 작업본](../../spatial-analysis/baseline.ko.md#L9) (`../../../../packages/engine/src/metrics/expression.ts#L26`)에 연결한다. | [Composable Operation](../../composable-operation/README.md)과 [Composable Metrics · 02 작업본](../../spatial-analysis/baseline.ko.md#L25) (`../../composable-metrics/README.md`)를 사용한다. 정적 비교를 위해 게임 월드나 별도 질의 언어를 만들 필요는 없다. |
| 구조와 관측 자료 | 카탈로그에 [연결·분기·반복·방향 분석](../../procedural-material/catalog/improvement/structure.mjs)이 있고, [프로젝트 도구](../../../../examples/rendering/materials/tool.ts#L326)와 [CLI](../../../../packages/cli/src/material.ts#L101)가 결과를 요약한다. | 오프라인 분석 도구의 정의와 한계를 대조한 뒤 공통 계산을 추린다. CLI 요약에는 조건, 지문, 근거의 위치와 누락 원인을 남기고 필요한 상세 자료만 읽는다. |
| 평가 조건과 시각 평가 | [`material.materialConditions`, `material.gradeMaterialMatrix`](../../../../packages/rendering/src/features/material/research-benchmark.ts#L28)로 조건을 열거하고 누락·중복을 검사한다. [`material.gradeMaterialVotes`](../../../../packages/rendering/src/features/material/research-benchmark.ts#L193)로 독립 관찰자의 판정을 집계할 수 있다. | 조건을 실제로 실행한 기록과 구분한다. 제작 방식과 후보 이름을 가린 시편에 대한 독립 판정, AI가 본 자료와 추론 비용을 별도로 연결한다. |

<a id="probe"></a>

## 6. 검산 — 색이 같은 줄무늬에서 놓치는 차이

[실행 코드](probe.mjs)는 2 m × 2 m 안에서 값 0.25와 0.75가 번갈아 나오는 무채색 줄무늬를 만든다. 기준은 가로로 네 주기다. 간격·축·시작점 중 한 가지만 바꾸고, 경계를 연결해 가로 0.5 m만큼 떨어진 값의 자기상관을 잰다. **32², 64², 128², 256²에서 모두 아래와 같았다.** 축은 값이 변하는 축이다. [후속 01 검산](../../spatial-analysis/analysis-evidence.ko.md#controls)은 흐림·잡음·경계·연결성을 추가했다. [실제 Poly Haven 관측](../../spatial-analysis/analysis-material.ko.md)에서는 채널 관계와 최종 영상이 각각 어떤 변화에 반응하는지 확인했다.

| 후보 | 평균 | 색 분포 거리 `colorTV` | 기존 `lumaEnergyTV` | 우세 주파수(주기/m) | 축 | 가로 자기상관 |
| --- | ---: | ---: | ---: | ---: | --- | ---: |
| 기준 그대로 | 0.5 | 0 | 0 | 2 | x | 1 |
| 간격 두 배 | 0.5 | 0 | 0 | 1 | x | −1 |
| 90° 회전 | 0.5 | 0 | 0 | 2 | y | 1 |
| 한 주기의 ¼ 평행 이동 | 0.5 | 0 | 1 | 2 | x | 1 |

기존 계산은 짧은 변이 8이 되거나 여덟 대역을 채우면 멈춘다. 이 표본에서 기준과 두 배 간격의 경계는 모두 마지막 8×8 격자의 칸 경계에 놓인다. 평행 이동한 줄무늬는 칸 내부를 가르므로 잔차가 생긴다. **이 대역 거리만 보면 간격 변화는 놓치고 시작점 변화에는 민감하다.** 간격은 주파수로, 회전은 축으로 구분할 수 있다. 위치에 의미가 있는 텍스처라면 위상 차이도 따로 평가한다.

[측정 코드](probe.mjs#L19)는 평균을 뺀 뒤 전체 전력과 분산의 일치를 검산하며, 상수 입력은 우세 주파수와 상관계수를 비운다. [질의 코드](probe.mjs#L61)는 `operation.inputs`로 받은 행에서 차이를 구해 `operation.collection.map → filter → sortBy → limit`을 한 번 컴파일하고 네 번 실행한다. 간격을 두 배로 바꾸면 자기상관은 −2, 주파수는 −1 주기/m만큼 달라진다. 각각의 실험용 허용 오차를 0.25로 두면 초과 항목이 8배, 4배 순으로 반환된다. 평균은 달라지지 않아 제외된다.

높이 자료를 주지 않았으므로 [검사한 모든 재질 비교](probe.mjs#L84)의 상태는 `incomplete`, 종합 점수 `emss`는 `null`이었다. 위 값은 개별 진단이다. 이 대조는 주기적 합성 입력에서 관측의 한계를 보여 준다. 실제 암석의 재현도나 추론 비용 감소를 측정한 결과는 아니다.

저장소 루트에서 다음과 같이 다시 확인한다. 첫 명령은 제안서의 대조 실험이다. 이번에 통과한 기존 머티리얼·계측·메트릭 시험 33개와 푸리에 직접합 대조 1개도 함께 적었다.

```sh
node --import tsx docs/features/composable-learning/texture-analysis/probe.mjs
node --import tsx --test packages/rendering/tests/procedural-research-{quality,evidence,benchmark}.test.ts \
  docs/features/procedural-material/catalog/improvement/measurement.test.mjs \
  tests/metric-expression-projection.test.ts tests/metric-expression-publication.test.ts
node --import tsx --test --test-name-pattern='Fourier transform: it equals the direct sum' packages/rendering/tests/water.test.ts
```

<a id="benchmark"></a>

## 7. Poly Haven에서 무엇을 검증할 것인가

**같은 품질을 얻는 데 AI가 이미지를 읽는 횟수와 비용을 줄일 수 있는가?** [Poly Haven 목록](../../procedural-material/catalog/polyhaven-878.tsv)에서 흙·콘크리트·암석·나무·모래·벽돌을 구분한다. 자연물의 통계와 벽돌의 규칙성을 모두 시험한다. [기존 자료 분리 원칙](../../procedural-material/catalog/quality.ko.md)에 따라 같은 촬영에서 나온 크롭·해상도·색 변형은 한 묶음으로 관리한다.

이미 목표에 맞춘 카탈로그와 열어 본 원본은 개발·회귀에 쓴다. 새로운 원본에 대한 시험은 독립된 계보를 확보하고 절차를 고정한 뒤 실행한다. 이미 관찰한 [Quixel Icelandic Lava Rock(`tfyhfgzl`) 재현 결과](lava-rock/result.ko.md)는 외부 사례로 별도 기록하며 미사용 표본 수에 더하지 않는다.

**암석에 적용할 가설**　용암암에서 함몰된 곳의 밑색이 더 어둡다는 가설을 시험한다면 먼저 높이·밑색·거칠기 맵이 같은 위치를 가리키는지 확인한다. 참조와 후보 각각에서 상대 높이가 하위 20%인 영역과 상위 20%인 영역의 평균 휘도와 거칠기 차이를 구한다. 채널별 분포는 비슷해도 이 관계가 다르면 AI는 요철과 안료가 같은 필드를 공유하는 후보와 분리한 후보를 같은 시드로 비교할 수 있다. 이 관측만으로 재료의 물리적 원인을 확정할 수 없다. 높이나 정합 근거가 부족하면 판정을 보류한다.

| 방식 | 개선 중 AI에게 제공할 근거 | 후보를 확정하는 방법 |
| --- | --- | --- |
| A · 시각 비교 | 동일 조건의 참조·후보 시편만 본다. | 이미지로 고른다. |
| B · 메트릭 비교 | 프로파일에 따른 수치·분포·누락 사유만 본다. | 이미지 없이 고른다. |
| C · 메트릭과 최종 시각 검증 | B와 같은 자료로 후보를 추린다. | 마지막 한 번만 같은 조명 시편을 보고 고르거나 기각한다. 기각도 결과로 센다. |

세 방식 모두 동일한 도구·모델 판, 목표에 맞춰 조정하지 않은 초기 IR, 동일한 함수 목록과 자원 상한에서 시작한다. 시드·표본 조건을 짝짓고 세션과 수정 이력은 분리한다. 공통으로 실행 오류와 비용은 볼 수 있다. 실험 중에 정한 분석과 독립 채점에 쓸 고정 기준을 구분한다. 별도 평가자는 **확정 후 세 방식 모두**에서 같은 수치와 같은 조명 시편을 검토한다. 이 결과를 개선 세션으로 돌려주지 않는다.

1. **질감과 구조**　계열별 필수 특성·허용 폭·보존 채널을 먼저 정한다. 시드별·물리 대역별 결과와 최악값, 반복 경계, 실패·기권과 누락을 함께 기록한다. 임의 배치의 암석은 입경·방향·높이와 거칠기의 관계를, 벽돌은 줄눈과 주기·행 이동을 우선 확인한다.
2. **시각 검증**　동일 노출·카메라·크기에서 평면과 구체를 정면광·사광·움직이는 광원으로 비교한다. 실제 변위는 형상을 바꾸는 경로에서 실루엣과 가림을 본다. 좌우 순서와 제작 방식을 가리고 독립 판정과 프로파일별 순위의 일치도, 점수는 높은데 시각적으로 실패한 사례를 남긴다. [기존 평가 함수](../../../../packages/rendering/src/features/material/research-benchmark.ts#L193)를 쓸 때는 유효한 독립 투표가 24개 미만이면 판정을 보류한다.
3. **추론과 실행 비용**　입력·출력·이미지 토큰, AI가 읽은 이미지 수, 호출·시도 횟수, 실제 과금과 경과 시간을 잰다. 원본 최초 분석, 캐시 적중, 후보 생성, 분석·렌더링, 외부 검증 비용을 분리한다. 계측할 수 없는 값은 미측정으로 둔다. 이미지 수만으로 추론 비용 절감을 단정하지 않는다.
4. **크기와 재사용**　같은 채널·범위·목표 해상도에서 원본 파일과 직렬화한 생성 IR 및 필수 의존성을 비교한다. 압축 방식과 공유 자산의 포함 여부를 밝힌다. 노드 수, 시간, 메모리와 함께 원본 없이 재생한 결과를 남긴다. 다른 재질에서 함수를 재사용할 때와 새로 합성할 때의 차이도 잰다.

품질을 통과한 짝의 비용 차이와 전체 성공률을 같이 보고한다. 실패한 시도의 비용도 포함한다. [원문 §13](original.ko.txt#L495)의 **유사도 90%**는 프로파일별 검토 목표다. 점수 변환과 시각 판정의 관계를 별도 자료로 검증하기 전에는 보편 합격선으로 쓰지 않는다. 기존 EMSS와 이 비율은 서로 대체할 수 없다. [Spatial Analysis가 제안한 이미지 분석 횟수 90% 감소](../../spatial-analysis/proposal.ko.md#benchmark)는 A 대비 비용 가설로 따로 측정한다.

<a id="delivery"></a>

## 8. 도입 순서와 완료 근거

[원문 §12](original.ko.txt#L445)의 `texture-analysis/`는 논리적인 도메인 경계다. 공통 측정은 [Spatial Analysis의 개발 계획](../../spatial-analysis/proposal.ko.md#delivery)을 따르고, 이 문서에서는 이미지·머티리얼의 입력 변환과 프로파일 및 시각 검증을 정한다. 원문에서 P2에 묶였던 GPU와 지각 분석은 각각 공통 계획의 P2, P3에 대응한다.

| 우선순위 제안 | 범위와 의존성 | 인수 시험 예 |
| --- | --- | --- |
| P0 · Phase 1 | 색·통계, 주파수, 상관, 기울기를 합성한다. 참조 Descriptor를 재사용하고 후보와의 차이를 질의한다. | §6에서 간격과 축의 변화를 검출하고, 평행 이동에는 주파수와 자기상관이 유지되는지 본다. 상수·기준값 0·단위 불일치·누락을 처리한다. 프로파일을 다시 합성하고 캐시 유무와 비교식 변경 전후의 원시 특징이 일치하는지 검사한다. |
| P1 · Phase 2 | P0의 표본·단위 계약 위에 구조, PBR 표면, 단계적 평가, IR 비용을 연결한다. | 같은 분포에서 균열 연결만 바꾼 반례, 표면의 높이와 거칠기 관계만 뒤집은 반례를 검출한다. 해상도별 미측정과 실제 0을 구별하고 시드·타일 경계·비용을 보고한다. |
| P2 · Phase 3 | 측정한 병목에 한해 공통 GPU 분석, 타일과 중간 결과 공유를 적용한다. | CPU와 허용 오차 안에서 대조하고 전송을 포함한 시간을 잰다. |
| P3 · Phase 4 | 시각 평가에서 확인한 오판에 지각 특성을 검토한다. | 추가 지표가 보지 않은 시편의 오판을 줄이는지 대조한다. |

### 피처 전체의 검증 순서

[개발 모드](../../../../rules/development-mode/README.md)는 각 피처 전체에 적용한다. 아래는 [Spatial Analysis](../../spatial-analysis/proposal.ko.md#delivery)와 Composable Learning이 공유하는 첫 도메인의 검증이다. [03 통합 구현·검증](../../spatial-analysis/progress.ko.md#run03) 이후 [04A 개발 비교](../../spatial-analysis/improvement.ko.md) 18실행·72평가와 [후속 구조 검산](../../spatial-analysis/structure.ko.md) 6실행·19평가를 한 번씩 집계했다. [누적 24실행·91평가](../../spatial-analysis/evidence-structure/verdict.json)로 개발 실행 상한에 도달했다. 독립 시각 검증과 정식 비용 비교는 미실행이다.

- **01 Ultra**　현행 함수·공개 범위·시각 시편과 비용 계측 경로를 조사하고 재현 가능한 반례로 공백을 확인한다.
- **02 Max**　전체 범위의 입력·출력·단위·실패·캐시·접근 경계와 독립 인수 시험을 정한다. 시각 평가와 비용을 기록할 수 있는지 확인한다.
- **03 Ultra**　확정한 모든 페이즈를 한 번의 구현 요청에서 순서대로 시험하고 통합한다. 기존 머티리얼, CLI, 질의 및 시편 경로까지 연결하고 회귀를 확인한다.
- **04 Persistent**　기본 요청은 아래 개발 검증에 한정한다. 이미 충족한 항목은 변경하지 않는다.
- **05 Ultra**　독립된 자료와 환경에서 최종 IR의 재생·합성, 수치와 시각 판정, 비용과 실패 사례를 재검증한다. 미사용 자료를 확보하지 못하면 일반화는 미완료다.

<a id="pilot"></a>

**04 개발 검증**　[공유 완료 기준](../../spatial-analysis/acceptance.ko.md#development04)에 따라 여섯 재질의 A/B/C를 한 번씩 비교한다. 18실행으로 시작하고 최대 24실행·후보 평가 96회에서 종료한다. 아래 [정식 비교](../../spatial-analysis/acceptance.ko.md#formal04)는 별도 요청 시 같은 원장의 잔여 한도에서 진행한다.

**04 정식 비교 한도**　정식 비교에서는 계열당 한 원본을 고정한다. 04A에서 6개 원본 × 3개 방식 × 독립 실행 3회로 기준과 변동 폭을 잰다. 한 실행은 최초 평가를 포함해 후보 평가 10회 이내다. 04B에서는 부족한 관측 또는 평가식을 한 번에 한 곳씩 바꾸고 같은 조건으로 최대 두 차례 재측정한다. 총 162개 실행, 후보 평가 1,620회 이내로 제한하며 재개 시 누적한다. 이 숫자는 설계 예이며 실제 성능이나 확정 예산을 뜻하지 않는다.

**04 정식 비교의 완료와 중단**　개선 전후를 같은 장치와 자료에서 짝지어 비교한다. C가 A의 계열별 성공률을 유지하거나 높이고 필수 특성과 독립 시각 검증을 통과하며, 짝별 AI 추론 비용 절감의 중앙값이 04A의 동일 조건 반복 변동 폭을 넘어야 한다. 변동 폭은 각 원본에서 A의 세 비용 중 최댓값과 최솟값의 차이를 구한 뒤 여섯 값의 중앙값으로 정한다. B의 이미지 없는 판단 근거, 생성 IR의 크기 감소와 원본 없는 재생, 시드·해상도별 보존 결과도 확인한다. 비용과 품질을 확인할 짝이 없는 계열은 통과시키지 않는다. 조건을 충족하면 종료하고, 한도에 먼저 이르면 미완료로 남겨 마지막 결과와 미달 사유·재개 조건을 기록한다.

[원문 §15](original.ko.txt#L542)의 완료 근거는 재현 가능한 분석 선언과 특징 데이터, 두 입력의 동일 조건 비교, 이미지 없이 내린 판단과 후속 실험, 조합 가능한 평가식, 비용 대조표, 해상도·시드별 결과, 원본보다 작은 독립 실행 IR이다. [Composable Learning의 성공 기준](../proposal.ko.md#texture-analysis)과 함께 확인한다.
