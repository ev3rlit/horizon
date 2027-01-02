# 높이를 고정하고 벽돌의 줄눈과 표면을 다듬기

2027-01-01 · [공간 관측](proposal.ko.md#conditional) · [제작과 피드백](../composable-learning/proposal.ko.md#conditional) · [이전 6종 실험](reconstruction.ko.md) · [직접 편집한 세 가지 구성](../../../tests/spatial-analysis/conditional/brick.mjs)

**3안은 벽돌 한 장씩의 색과 세로 줄눈을 살렸다. 2안은 가로 줄눈이 덜 도드라진다.** 같은 조명에서 둘을 보고 어떤 질감을 살릴지 정할 수 있도록 세 안을 모두 남겼다. 이전 6종의 선택은 유지한다.

![왼쪽부터 이전 재합성, 1안, 2안, 3안. 위부터 확산광, 사광, 합성 스튜디오 조명](evidence-conditional/brick.png)

왼쪽부터 [이전 재합성](../../../libraries/materials/reconstructions/base/brick_4.json) · [1안](../../../libraries/materials/reconstructions/edits/brick-1-ir.json) · [2안](../../../libraries/materials/reconstructions/edits/brick-2-ir.json) · [3안](../../../libraries/materials/reconstructions/edits/brick-3-ir.json)이다. 위부터 확산광, 사광, 합성 스튜디오 조명이다. 0.5 m 정사각형을 128²로 실행하고 두 배로 확대했다. 그림에는 절차적으로 생성한 표면만 썼다.

## 벽돌에서 직접 해 본 편집

기존 IR은 높이 폭이 5.897 mm로 원본 5.887 mm와 가까웠다. 반면 법선의 평균 기울기는 0.341 rad로 원본 0.107 rad보다 컸다. 높이 전체를 낮추면 이미 맞춘 높이와 반복을 잃을 수 있다. 그래서 생성한 높이 배열을 고정하고 음영에 쓰는 기울기를 별도로 조정했다.

1. **[1안](evidence-conditional/brick-1-report.json)**　전체 기울기를 0.29배로 조절하고 줄눈 바깥에만 미세 법선을 더했다. 줄눈에는 밝은 색을 입히고 기울어진 부분에서 거칠기를 낮췄다. 세로 이음은 드러났지만 긴 가로 줄눈까지 밝아졌다.
2. **[2안](evidence-conditional/brick-2-report.json)**　행을 따라가는 `stripes`와 `brickPattern.edge`를 겹쳐 가로와 세로 줄눈에 다른 세기를 줬다. `cellId`에 연결한 색과 거칠기로 벽돌마다 구운 색을 달리했다. 가로 줄눈의 반응과 법선 분포가 가장 가까웠지만 표면 입자도 밋밋해졌다.
3. **[3안](evidence-conditional/brick-3-report.json)**　줄눈 띠를 좁히고 기존 먼지 필드를 색과 거칠기에 38% 섞었다. 기울기 반응은 6°부터 시작했다. 사광 오차는 이전보다 71.0% 줄었고 세로 줄눈의 대비도 살아났다. 다만 가로 줄눈은 여전히 강하고 벽돌의 불규칙한 모서리와 얼룩은 부족해 보인다.

### 같은 높이에서 달라진 점

| 측정 | 원본 또는 목표 | 이전 재합성 | 1안 | 2안 | 3안 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 반복 주 오차 | 0 | 0.02681 | 0.02681 | 0.02681 | 0.02681 |
| 법선 분포 TV | 0 | 0.3439 | 0.2065 | 0.1674 | 0.1946 |
| 평균 법선 기울기 rad | 0.1075 | 0.3412 | 0.1229 | 0.0914 | 0.1176 |
| 확산광 세로 줄눈 방향 반응 ΔX | −0.0402 | −0.0060 | −0.0347 | −0.0316 | −0.0430 |
| 확산광 가로 줄눈 방향 반응 ΔY | −0.0309 | −0.0279 | −0.0475 | −0.0271 | −0.0451 |
| 가파른 곳의 기울기·거칠기 상관 | −0.2321 | +0.0664 | −0.0957 | −0.1591 | −0.2647 |
| 완만한 곳의 기울기·거칠기 상관 | +0.0782 | +0.0710 | +0.0407 | −0.1375 | −0.1176 |
| 확산광 휘도 오차 | 0 | 0.0920 | 0.1167 | 0.1481 | 0.0957 |
| 사광 휘도 오차 | 0 | 0.2394 | 0.1506 | 0.1144 | 0.0695 |
| 스튜디오 휘도 오차 | 0 | 0.1259 | 0.1114 | 0.1433 | 0.0764 |
| 세 대역 질감 오차 | 0 | 0.1262 | 0.1441 | 0.2658 | 0.1688 |
| PBR 관계 오차 | 0 | 0.0739 | 0.0550 | 0.1871 | 0.1396 |

모든 시안에서 기존 구조 검사를 통과했고 높이 16,384개가 이전 재합성본과 일치했다. ΔX는 가로 방향으로 이동해 세로 경계를 가로지를 때의 반응이다. 개별 줄눈을 식별한 값은 아니다. 기울기·거칠기 상관은 법선 기울기와 거칠기의 피어슨 상관이다. 마지막 두 행은 [6종 실험의 계산식](reconstruction.ko.md)을 그대로 사용한다.

**사용자 피드백(2027-01-01).** 현재 수준으로 충분하므로 풍화 흔적을 추가하지 않고 벽돌 편집을 마쳤다. 세 시안은 비교용으로 보존한다. 한 번에 여러 값을 조정했으므로 단일 함수의 효과로 해석할 수 없다.

<a id="archive"></a>

## 6종에서 전체 통계가 놓친 것

시드 101의 원본·기존 B·이전 재합성본을 같은 조건에서 [다시 관측했다](evidence-conditional/archive.json). 아래 수치는 새 편집 전 결과다. 높이의 중앙차분 기울기 크기를 0.1 m/m 기준으로 나눴다. 경계를 제외한 126²개 중심을 사용했다. 이 기준은 이번 진단용이며 모든 재질에 적용할 품질 하한으로 정하지 않았다.

| 재질 | 가파른 부분 비율, 원본 → 재합성 | 그 안에서 법선 기울기·거칠기 상관, 원본 → 재합성 |
| --- | ---: | ---: |
| 모래 | 66.8% → 72.5% | −0.144 → +0.020 |
| 진흙 | 77.2% → 83.7% | −0.240 → +0.011 |
| 판재 | 12.1% → 18.5% | +0.604 → +0.341 |
| 벽돌 | 62.7% → 84.4% | −0.232 → +0.066 |
| 콘크리트 | 2.1% → 0.8% | +0.191 → +0.023 |
| 암석 | 2.3% → 3.6% | +0.144 → +0.089 |

모래와 진흙은 상관이 거의 사라졌다. 판재에서는 양의 관계가 약해졌다. 콘크리트의 재합성본에서 이 조건에 드는 표본은 126개뿐이다. 조건 안의 평균이나 상관만 보면 면적 자체가 달라진 사실을 놓친다. 벽돌 3안도 높이를 고정했으므로 가파른 부분 비율 84.4%는 남아 있다.

[과거 독립 계산과의 대조](../../../tests/spatial-analysis/conditional/archive.mjs)는 18개 창의 확산광 경계 반응·직선 지지율 두 축씩 72건과 12개 생성 표면의 세 조명별 오차 36건이다. 총 108건의 최대 절대차는 1.48×10⁻¹⁴ 미만이다. 같은 조명기를 사용했으므로 조명 모델 자체의 현실성에 관한 검증은 별도다.

<a id="usage"></a>

## 직접 사용하는 방법

[제작 세션](../../../scripts/composable-learning/author.mjs)에 원하는 조건과 조명만 지정한다. 기존처럼 `hypothesis → sketch → refine` 순서로 편집한다. 제작자가 후보마다 조건을 갈아 끼우지 않도록 세션이 입력을 복사하고 원본의 집계값을 보관한다. 정책 없이도 시안을 보고 편집할 수 있다. 이 경우 자동 채택은 없다.

```js
const observation = {
  regions: [
    { id: 'steep', where: [{ input: 'h', field: 'gradient', unit: 'm/m', min: 0.1 }] },
    { id: 'gentle', where: [{ input: 'h', field: 'gradient', unit: 'm/m', max: 0.1 }] },
  ],
  lights: ['diffuse', 'directional', 'studio'],
}
const host = await openAuthoring(reference, { seed: 101, observation })
const source = host.observation.reference.rows['region.steep.tiltRoughness']
```

- [공통 조건](../../../packages/engine/src/observation/analysis/conditions.ts)은 `conditionalDescriptor(plan, bindings, where)`로 실행한다. `value`·`gradient`·`laplacian` 구간은 하한 포함, 상한 제외다. 여러 조건은 모두 만족해야 한다. 마스크를 만들기 전 원래 간격과 경계 조건으로 미분한다. 기존 `moments`·`pair`·`correlation`·`select` 등의 계획을 재사용한다. `selected`와 `eligible`은 전체 창의 표본 수이며 지역별 실제 수와 질량은 각 특징의 `n`·`mass`다. 조건이 다른 선언끼리는 직접 비교하지 않는다.
- [재질 관측](../../../scripts/composable-learning/conditions.mjs)의 조건 입력은 `h` 높이(m), `y` 선형 휘도, `r` 거칠기, `tilt` 법선 기울기(rad)다. 화면에는 기존 [CPU 개발용 조명](../procedural-material/catalog/improvement/light.mjs)의 평면과 동일한 표시 변환을 쓴다. `studio`는 합성 조명이다. 표시 RGB의 가중합을 사용하며 물리 휘도와 구분한다. 노출·시점·해상도를 바꾸면 재관측한다.
- `render.diffuse.edgeX`는 [같은 축에서 높이 차의 절댓값이 큰 표본 쌍](../../../packages/engine/src/observation/math/edge.ts) 상위 10%에 대해 `sign(Δh) × ΔY`를 평균한다. 반대 방향은 부호로 정렬한다. 동률은 행 우선 순서를 유지하고 동률 여부와 유효 차분 수를 남긴다. 평탄한 축·희소 표본을 성공으로 세지 않는다. `region.steep.directionalSD`는 가파른 곳에서 사광으로 본 밝기의 표준편차다.
- `measured.rows`에는 부호가 있는 차이, 절대 오차, 골격 대비 변화와 표본 근거가 남는다. `error.render.directional.mean`, `drift.geometry.pitch0` 등을 기존 평가식에 연결할 수 있다. 조건부 상관이 상수 입력으로 미정이거나, 기본 16표본 미만이거나, 필수 채널이 추정·누락되면 관련 근거는 `need`다. 현재 재질 경로는 정합된 완전한 2D 평면과 선형 색, 위쪽이 +Y인 법선, 명시적 금속성 자료를 조명 관측에 사용한다.
- [표면 함수](../../../packages/rendering/src/features/material/conditions.ts)는 기존 문법을 따른다. 패턴의 거리 포트 또는 `contourDistance@1`의 국소 근삿값을 `edgeBand@1`에 넣어 `value`와 `outside`를 얻는다. 평탄한 필드의 등치선 근사는 부정확하므로 패턴이 직접 주는 거리를 우선한다. 좌표 변환이 있으면 거리도 그 공간의 값이다. 한 층의 적용 순서는 `displace → scaleSlope → fineSlope → calibrate → respond`다. 높이를 바꿀 때는 중립값 0.5의 변위를 쓴다. 음영만 바꿀 때는 기울기와 미해상 분산을 각각 배율과 그 제곱으로 조절하고 마스크를 미세 기울기에 곱한다. `respond`는 해당 시점의 법선과 바탕 법선 사이의 각도를 코사인 공간에서 부드럽게 보간해 마스크에 곱하고 색과 거칠기에 공유한다.
- 생성 IR에는 원본·관측 마스크·렌더링 결과를 넣지 않는다. 관측한 위치 관계를 설명할 함수를 제작자가 고르고, 생성 필드에서 마스크를 다시 계산한다.

## 검산

[독립 수식으로 만든 직사각형 타일](../../../tests/spatial-analysis/conditional/example.mjs)에서 1 mm 줄눈 변위, 내부 미세 법선, 조건부 색·거칠기를 순서대로 붙였다. [집계](evidence-conditional/synthetic.json)에서 반복 간격 156.25 mm와 125 mm가 유지됐다. 변위 뒤 법선 분포 TV는 0.674였고 미세 법선을 더한 뒤 0.083이었다. 마감 후 기울기·거칠기 상관은 경사부 −0.250, 내부 +0.769였다. 이 표본의 목표는 각각 −0.306, +0.875다. 의도한 두 관계의 방향을 재현했다.

[벽돌 제작 기록](evidence-conditional/ledger.jsonl)은 과거 04 및 6종 선택과 분리했다. 공개된 시드 101에서 한 재질을 직접 편집한 1실행·3평가다. 3안에서 멈추고 공유 잔량은 131실행·1,469평가로 기록했다. 새 A/B/C 비교, 미사용 시드 일반화, 실제 GPU 실행, 사람의 선호도 판정, 비용 검증은 하지 않았다.

Node 24와 작업 공간 의존성을 사용한다. 아래 첫 묶음은 원본 파일 없이 실행한다. 비교 그림은 열 순서를 인수로 정한다.

```sh
mkdir -p artifacts/spatial-conditional
node --import tsx scripts/composable-learning/author.mjs conditions
node --import tsx --test tests/spatial-analysis/conditional/*.test.*
node --import tsx tests/spatial-analysis/conditional/example.mjs
node --import tsx tests/spatial-analysis/conditional/view.mjs 1 2 3
cmp artifacts/spatial-conditional/preview.png docs/features/spatial-analysis/evidence-conditional/brick.png
```

다음 검산은 [기존 6종 실행 캐시](reconstruction.ko.md)와 동일한 개발용 원본이 필요하다. 고정한 선언과 관측 기록을 대조한다.

```sh
export PH04=../procedural-material-03/artifacts/catalog/04
node --import tsx tests/spatial-analysis/conditional/archive.mjs > artifacts/spatial-conditional/check.json
cmp artifacts/spatial-conditional/check.json docs/features/spatial-analysis/evidence-conditional/archive.json
for i in 1 2 3
do
  node --import tsx tests/spatial-analysis/conditional/brick.mjs "$i" || break
done
```
