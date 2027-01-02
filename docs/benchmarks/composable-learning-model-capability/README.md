# Composable Learning — Model Capability Benchmark

**01~05 결과 공개 · 2027-01-02 종료**

[생성·평가 사용법](../../guides/rendering/material.ko.md)과 [재합성 가능한 함수](../../../skills/everlight/references/patterns/material-composition.md)를 엔진과 Everlight 스킬에 반영했다. 기존 회차는 당시의 배포본으로 평가했다. 이후 실험에서 새 함수 모음을 제공한다면 엔진·스킬 버전과 사전 제공 범위를 다시 기록한다.

[벤치마크 목록](../README.md) · [실험 절차](protocol.ko.md) · [제작자용 지시문](prompt.ko.txt) · [평가와 기록 양식](evaluation.ko.md) · [01 조건표](round-01.json) · [01 실행 기록](round-01.ko.md) · [01 결과](round-01.results.ko.md) · [측정값 CSV](round-01.metrics.csv)

같은 Everlight와 같은 과제를 받은 AI가 **무엇을 관측하고, 어떤 함수를 선택하며, 실패한 시도를 어떻게 고쳐 나가는가?** 완성된 재질과 그 결과를 만든 과정을 함께 비교한다. 제작자는 공통 스킬에서 도구를 찾아 스스로 실험하고, 평가자는 제출이 끝난 뒤 동일한 기준으로 다시 실행한다.

## 확인할 질문

| 질문 | 첫 회차에서 볼 증거 | 더 필요한 대조 |
| --- | --- | --- |
| 같은 엔진에서 모델 간 차이가 얼마나 남는가 | 재생 성공, 구조와 외관, 후보의 변화, 재사용 가능한 IR | 엔진이 격차를 얼마나 줄였는지는 같은 모델을 다른 엔진 또는 스킬 조건에서도 실행해야 추정할 수 있다. |
| 추론 수준을 높이면 어느 작업이 달라지는가 | 같은 모델 안에서 기능 발견, 가설 검증, 함수 선택, 조정과 최종 선택의 차이 | 복수 실행과 다른 난도의 과제에서 같은 경향이 재현되는지 본다. |
| Everlight에서 무엇을 개선해야 하는가 | 여러 독립 실행에서 같은 호출을 못 찾거나, 같은 표현 한계에 막힌 사례 | 공개 API로 최소 사례를 재현해 기능 부족, 발견 경로, 입력 문제를 구분한다. |
| 어느 단계에서 상위 모델의 개입이 유효한가 | 비용 대비 품질과 각 제출물이 멈춘 지점 | 단독 완주와 중간 인계를 같은 총예산에서 따로 비교한다. |

마지막 질문은 장기적인 활용처다. 첫 회차에서는 가격 순서나 특정 모델의 승리를 전제하지 않는다. 재질은 첫 과제이며 다른 소재와 도메인에서도 관측·합성·수정·재사용을 비교할 수 있다.

## 01 · Volcanic Gravel Ground

[Quixel Megascans의 Volcanic Gravel Ground](https://www.fab.com/listings/3ca1a0c0-7a72-45f2-b7ba-78e47e3f53ff) (`vl1oaicfw`, 3 × 3 m)를 사용한다. Fab에는 확인 당시 `Free` 및 `Allows usage with AI — Yes`로 표시됐다. 로컬 입력은 [프로젝트에 등록한 자료](../../../examples/studio/scripts/coast/sources.json)에서 가져온 PBR 맵이다. 이미 보유한 자료이므로 미공개 외부 표본으로 집계하지 않는다.

자갈의 개별 형상, 입도 분포, 군집, 틈새와 미세 입자는 서로 다른 스케일에서 드러난다. 전체 색과 높이 분포가 맞아도 같은 재질로 보이지 않을 수 있다. 이 설명과 평가 기준은 운영자용이다. 제작자에게는 [다섯 문장의 공통 과제](prompt.ko.txt)만 전달한다.

각 계열에서 사용자가 선택한 최신 버전 하나씩만 비교한다. 모델 버전은 회차 안에서 고정한다.

| 번호 | 모델 ID | 추론 수준 |
| --- | --- | --- |
| 01 | `gpt-6-luna` | Max |
| 02 | `gpt-6.1-terra` | Max |
| 03 | `gpt-6.2-sol` | Medium |
| 04 | `gpt-6.2-sol` | High |
| 05 | `gpt-6.2-sol` | Max |
| 06 | `gpt-6.3-astra` | Medium |
| 07 | `gpt-6.3-astra` | High |

- **03 → 04 → 05**는 6.2 Sol의 Medium·High·Max, **06 → 07**은 6.3 Astra의 Medium·High를 비교한다. 같은 모델에서 추론 수준을 높였을 때 어떤 작업이 달라졌는지 살핀다.
- **01 ↔ 03**은 Luna Max와 Sol Medium, **05 ↔ 06**은 Sol Max와 Astra Medium의 품질과 비용을 비교한다. 모델과 추론 수준이 함께 달라져 어느 한쪽의 효과로 분리할 수 없다.
- **Max는 01·02·05**, **Medium은 03·06**, **High는 04·07**을 비교한다. 같은 추론 수준 이름이 같은 토큰 수나 비용을 보장하지 않는다.

각 조합은 독립적으로 한 번 실행한다. 실행당 최대 30분 동안 초기안 포함 최대 8개 후보를 평가하고 최종본 1개를 제출한다. 총 7회 실행하며 후보는 최대 56개다. 제작 시간의 합은 최대 3시간 30분이며 준비와 독립 평가는 별도다. 통계적 순위나 보편적인 모델 우열을 정하기에는 표본이 작다.

## 02 · Herringbone Parquet

[02 조건표](round-02.json)의 네 조합으로 규칙적인 판재와 목재의 결을 재현한다. [블라인드 비교 절차와 검산](round-02.ko.md)에 공통 입력, 공간 패턴 대조 시험과 평가 방법을 기록한다. 01과 후보 문자 배정을 공유하지 않는다.

## 03 · Peeling Painted Wall

[03 조건표](round-03.json)의 두 조합으로 페인트가 벗겨진 콘크리트 벽을 재현한다. [블라인드 비교와 검산](round-03.ko.md)에 원본 조건과 손상 영역의 관측 방법을 기록한다.

## 04 · Denim Fabric

[04 조건표](round-04.json)의 두 조합으로 데님을 재현했다. [블라인드 비교와 검산](round-04.ko.md) 뒤 사용자는 전체와 봉제선·주름·스티치에서 B, 원단의 미세 질감에서 A를 선호했다. [판정과 별도 합성 시안](round-04.results.ko.md)을 함께 기록했다.

## 05 · Forest Leaves 02

[05 조건표](round-05.json)의 두 조합으로 이끼와 낙엽, 잔가지가 섞인 숲 바닥을 재현한다. [블라인드 비교와 검산](round-05.ko.md)에 색상별 군집과 표면 특성을 비교하는 방법을 기록했다. [사용자 판정과 정량 비교](round-05.results.ko.md)에 잔가지 형태와 색에 대한 피드백도 남겼다.

## 실험에서 엔진으로 옮긴 함수

전체 재질을 완성하는 호출과 특정 이미지의 측정값은 제외했다. 기본 연산만으로 호출할 수 있고 다른 그래프에 연결할 수 있는 정의를 골랐다. 표의 후보 문자는 각 회차의 공개된 배정표를 따른다.

| 원래 제출본 | 선언 파일 | 함수 수 | 다시 쓰는 부분 |
| --- | --- | ---: | --- |
| 01 C | [grains.json](../../../packages/rendering/src/features/material/texture/grains.json) | 4 | 입자 단면, 퇴적, 요철과 경사 |
| 02 C | [timber.json](../../../packages/rendering/src/features/material/texture/timber.json) | 5 | 주기 좌표, 헤링본, 나뭇결과 이음새 |
| 03 A·B | [coating.json](../../../packages/rendering/src/features/material/texture/coating.json) | 9 | 박리, 균열, 노출과 다공성 표면 |
| 04 A·B와 사후 합성 | [cloth.json](../../../packages/rendering/src/features/material/texture/cloth.json) | 10 | 실, 봉제, 주름, 염색과 결 분리 |
| 05 A·B | [scatter.json](../../../packages/rendering/src/features/material/texture/scatter.json) | 6 | 국소 좌표, 이끼, 잎과 줄기 |

기존 제출본과 데님 합성본 9개에서 선택된 정의를 같은 이름의 라이브러리 정의로 교체했다. 원래 정의와의 데이터 일치, 번들 판 일치, 같은 면적에서 CPU로 구운 16²의 네 평면 일치를 확인했다. 작은 격자에서의 재생 호환성 확인이며 고해상도 품질을 다시 평가하지 않았다.

원본과 로컬 제출본 없이도 `node --import tsx --test tests/texture-foundation.test.mjs`로 각 함수의 개별 호출, 직렬화와 재생, 관측식 재합성, 입력 누락 및 마스크 외부 보존을 검산한다. [실행 시편](../../../skills/everlight/scripts/texture.mjs)은 04의 미세 결을 05의 군락 마스크 안에만 적용한다.

## 다른 기록과의 관계

- [Composable Learning](../../features/composable-learning/proposal.ko.md)과 [Spatial Analysis](../../features/spatial-analysis/proposal.ko.md)는 이번에 고정한 엔진 역량이다. [Everlight 스킬](../../../skills/everlight/SKILL.md)은 모든 제작자에게 동일하게 제공한다.
- [기존 04A](../../features/spatial-analysis/improvement.ko.md)는 관측 방식에 따른 차이를 비교했다. 여기서는 관측 방법을 자유롭게 선택하게 한다. 과거 점수와 이번 결과를 합산하지 않는다.
- [지속 평가 벤치마크](../../features/benchmark/README.md)의 제출 보존과 독립 판정 원칙을 참고한다. 이번 회차의 재생·판정 스크립트는 제품 엔진과 분리했다.

## 진행 기록

| 회차 | 준비 상태 | 결과 |
| --- | --- | --- |
| 01 | 엔진·스킬·입력 고정, 독립 실행 환경 7개 검산 | [7개 조합의 모델 배정과 사용자 선호 비교](round-01.results.ko.md) |
| 02 | 동일 엔진·스킬, 헤링본 마루, 4개 조합 | [모델 공개와 사용자 선호](round-02.results.ko.md) · [측정값 CSV](round-02.metrics.csv) |
| 03 | 동일 엔진·스킬, 페인트 벽, 2개 조합 | [모델 공개와 사용자 선호](round-03.results.ko.md) · [측정값 CSV](round-03.metrics.csv) |
| 04 | 동일 엔진·스킬, 데님, 2개 조합 | [데님 결과](round-04.results.ko.md) |
| 05 | 동일 엔진·스킬, 숲 바닥, 2개 조합 | [숲 바닥 결과](round-05.results.ko.md) · [측정값 CSV](round-05.metrics.csv) |

추가 반복과 모델 간 인계는 별도 회차로 설계한다.
