# 04 · Denim Fabric 사용자 판정과 재합성

[벤치마크](README.md) · [실행 조건과 검산](round-04.ko.md) · [제출본별 수치](round-04.metrics.csv)

## 블라인드 판정

사용자는 **전체 유사도에서 B**를 선택했다. B의 봉제선이 더 자연스럽고 주름과 스티치가 특히 좋았으며, 원단의 미세 질감은 A가 더 잘 살렸다고 평가했다. 이 판단을 받은 뒤 모델을 공개했다. 두 조합을 한 번씩 실행한 결과이며 항목별 점수를 따로 받지는 않았다.

| 후보 | 모델과 추론 수준 | 보고된 후보 수 | 번들 KiB | 계획 단계 |
| --- | --- | ---: | ---: | ---: |
| A | GPT-6.1 Terra Max | 4 | 16.22 | 528 |
| B | GPT-6.3 Astra Medium | 6 | 50.47 | 1,039 |

## 원단과 봉제선을 나눠 본 결과

주 조건은 10 × 10 cm, 512², 시드 오프셋 0이다. 마지막 열은 피드백을 반영해 나중에 만든 시안이다. 사용자 판정과 실험 후보 수에는 두 제출본만 반영했다.

| 관측 항목 | 원본 | A | B | 사후 합성 |
| --- | ---: | ---: | ---: | ---: |
| 원단의 인접 휘도 차이 RMS | 0.04337 | 0.06201 | 0.01309 | 0.04283 |
| 원단의 인접 높이 차이 RMS (µm) | 9.30 | 3.00 | 8.12 | 8.12 |
| 가장 강한 세로 띠의 중심 (가로 %) | 40.63 | 40.63 | 40.82 | 40.82 |
| 띠 안의 가로 휘도 변화 에너지 비중 | 21.78% | 7.26% | 64.57% | 20.48% |
| 띠 안의 가로 높이 변화 에너지 비중 | 57.15% | 94.33% | 63.26% | 63.26% |
| PBR 상관 오차 ↓ | 0 | 0.1512 | 0.0382 | 0.0360 |
| 렌더 특징 거리 × 1,000 ↓ | 0 | 1.830 | 3.257 | 0.951 |

- 원단은 검출한 26픽셀 띠 바깥에서 측정했다. A의 미세 명암 변화는 기준보다 43% 강하고 B는 70% 약했다. 밝기의 세세한 변화는 A가, 높이의 세세한 변화는 B가 원본에 더 가까웠다.
- A는 봉제선 위치를 맞췄지만 가로 높이 변화의 94%가 띠에 몰렸다. B는 봉제선과 천 사이의 높이 변화 비중이 기준에 더 가깝다. 이 수치로 실밥의 연결이나 주름의 자연스러움을 직접 판정할 수는 없다.
- 높이·거칠기·휘도의 세 쌍별 상관계수와 원본 사이의 평균 절대 오차는 B가 작았다. 반면 확산광·방향광·스튜디오 조명 각각 두 스케일의 평균 특징 거리는 A가 작았다. 전체 화면의 특징 거리만 쓰면 사용자가 선호한 B를 놓친다.
- CSV의 `preferredSubmission`은 전체 선호만 뜻한다. 5개 재생 조건별로 같은 해상도의 원본과 상관을 비교했고, 주 조건에 한해 띠 분석과 조명별 거리를 채웠다. 거리와 선호를 종합 점수로 합산하지 않았다.

## 판정 이후의 실험

[재합성 스크립트](../../../scripts/model-benchmark/compose-denim.mjs)는 A의 사선 직조·날실·씨실·섬유·반점만 별도 함수로 추출한다. B의 두 봉제선까지의 거리로 영향 범위를 제한하고 B의 염색 함수에 결을 더한다. 원본과 두 후보의 화상을 섞지 않는다. B의 주름, 스티치, 표면 높이를 만드는 함수는 그대로 쓴다.

512²의 원단 일부(x 300, y 225, 96 × 72)에서 결 강도 90, 145, 190을 시험해 인접 휘도 차이 RMS 0.0304, 0.0473, 0.0616을 관측했다. 전체 원단의 기준을 참고해 강도 136을 선택했다. 같은 자료로 조정하고 평가했으므로 독립 검증이나 새 블라인드 승패로 해석할 수 없다.

- 512²와 1024²에서 B와 합성본의 높이·법선·금속성·주변광 차폐가 전체에서 바이트 단위로 같았다. 주 봉제선 중심부(가로 202/512 이상 216/512 미만)에서 기본색과 거칠기도 두 해상도 모두 일치했다. 천에서는 두 채널이 바뀐다.
- 원본 없는 CPU 재생으로 합성 번들 55,801바이트, 계획 1,129단계를 확인했다. 512² 전체 재생과 분할 재생의 출력도 일치했다. 1024² 확대에서는 합성본의 원단 결이 여전히 원본보다 불규칙하게 보인다. 별도 시드나 GPU에서는 합성본을 검증하지 않았다.
- 로컬 `artifacts/model-benchmark/round-04/hybrid/index.html`에서 네 결과를 나란히 볼 수 있다. 2해상도 × 8보기, 두 장만 표시, 확대 위치 선택과 복귀를 확인했다. 기존 블라인드 화면과 제출본은 보존했다.

### 합성본만 재생하기

[합성 IR](round-04.hybrid.json)은 원본과 두 모델의 제출본 없이 재생할 수 있다. 저장소 루트에서 다음 명령으로 512² 출력을 확인한다.

```sh
study=docs/benchmarks/composable-learning-model-capability
EVERLIGHT_STUDY_MANIFEST="$study/round-04.json" node --import tsx scripts/model-benchmark/replay.mjs "$study/round-04.hybrid.json" "$(mktemp -d)" initial
```

### 재현

[고정 엔진과 로컬 평가 자료](round-04.ko.md)가 있는 환경에서 실행한다. 원본은 계측과 렌더 비교에만 쓴다. 두 입력은 각각 A와 B의 제출본이다.

```sh
export EVERLIGHT_STUDY_MANIFEST="$PWD/docs/benchmarks/composable-learning-model-capability/round-04.json"
p="$PWD/artifacts/model-benchmark/round-04/private"
t=scripts/model-benchmark
out=$(mktemp -d)
node --import tsx "$t/compose-denim.mjs" "$p/773cbd674c/submission/final.json" "$p/b1438df7e7/submission/final.json" "$out/final.json" 136
node --import tsx "$t/replay.mjs" "$out/final.json" "$out/maps" master
for step in measure denim; do
  node --import tsx "$t/$step.mjs" "$out/maps" "$p/reference"
done
node --import tsx "$t/render.mjs" "$out/maps" "$out/rendered" "$p/reference"
unset EVERLIGHT_STUDY_MANIFEST
```
