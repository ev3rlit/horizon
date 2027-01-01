# Everlight — Composable Learning

**AI-driven Heuristic Learning through Executable IR**

2027-01-01 · 개정 제안 · [개정안 리뷰](review-revised.ko.md) · [Poly Haven 원본 검산](verification-revised.ko.md) · [수정 원문](revised.ko.txt) · [초안](proposal-initial.ko.md) · [첫 리뷰](review.ko.md) · [초안 CPU 검산](verification.ko.md) · [피처 목록](../README.md)

**외부 AI 에이전트가 가설을 세우고 프로그램을 개선한다. Everlight는 그 프로그램을 검증하고 실행해 판단에 필요한 근거를 돌려준다.** 발견한 지식은 사람이 작성한 프로그램과 같은 Everlight IR로 저장하고 다시 합성한다.

같은 엔진과 스킬을 쓰는 독립 에이전트의 관측·합성·개선 과정과 결과는 [Model Capability Benchmark](../../benchmarks/composable-learning-model-capability/README.md)에서 비교한다. 첫 과제는 Volcanic Gravel Ground 재현이다.

공간 데이터를 관측할 때는 [Spatial Analysis](../spatial-analysis/proposal.ko.md)를 사용한다. 첫 적용 사례는 [Texture & Material Analysis](texture-analysis/proposal.ko.md)를 통한 [Poly Haven 머티리얼 재현](#poly-haven)이다. [책임](#responsibilities) · [AI 인터페이스](#interface) · [구현 범위](#scope) · [검증 기준](#texture-analysis)

| 항목 | 내용 |
| --- | --- |
| 제안 명칭 | Composable Learning |
| 목적 | AI 에이전트의 실험 기반 프로그램 발견 및 개선 |
| 학습 주체 | 외부 AI Agent |
| 학습 대상 | 실행 가능한 Everlight IR |
| 학습 결과 | 기존 Everlight IR |
| 실행 환경 | 기존 TypeScript Runtime |
| 핵심 기반 | IR, 함수 합성, Multi World, Progressive IR, Metrics · Query. 공간 관측에는 Spatial Analysis와 도메인 프로파일을 사용한다. |
| 구현 방향 | 기존 엔진 역량의 재사용 및 AI 접근성 확보 |
| 자동 탐색 알고리즘 | 엔진의 필수 책임에서 제외 |
| 기존 강화학습 | 독립적으로 유지 |

## 1. 제안 배경

AI 에이전트는 문제를 분석하고, 프로그램을 작성하고, 실행 결과를 관찰하면서 해결 방법을 개선할 수 있다. 이때 모델의 가중치는 그대로 둔다. 실험으로 확인한 지식은 다음에 실행할 프로그램에 남는다.

Everlight는 함수 합성과 선언형 IR로 프로그램을 표현한다. 프로그램을 점진적으로 변경하고, 여러 월드에서 실행하고, 상태를 질의하고, 메트릭을 수집하는 기능을 AI가 실험에 활용할 수 있다. 이 활용 방식을 **Composable Learning**이라고 부른다.

## 2. 핵심 정의

> Composable Learning은 AI 에이전트가 실행 가능한 IR을 생성하고 변경하며, 엔진을 통해 실험하고 관측함으로써 목적에 적합한 프로그램을 발견하고 개선하는 학습 방식이다.

AI가 추론하고 학습하는 동안 Everlight는 실험 환경을 제공한다. AI가 고친 프로그램은 기존 타입과 스키마로 검증하고 기존 런타임에서 실행한다.

## 3. 설계 헌법

Composable Learning은 Everlight의 기존 설계 철학을 계승한다.

| 원칙 | 정의 |
| --- | --- |
| AI as Learner | 학습과 탐색의 주체는 AI 에이전트다. |
| IR as Model | 실행 가능한 IR을 학습 결과로 취급한다. |
| Engine as Environment | 엔진은 실행 및 실험 환경을 제공한다. |
| Composition First | 학습된 결과는 기존 함수 및 IR과 합성할 수 있어야 한다. |
| Semantic Control | AI는 엔진을 의미론적으로 제어할 수 있어야 한다. |
| Observable Execution | 실행 결과는 관측하고 분석할 수 있어야 한다. |
| Progressive Experiment | 기존 프로그램을 유지하면서 점진적으로 실험할 수 있어야 한다. |
| No Algorithm Lock-in | 엔진은 특정 학습 및 탐색 방법을 강제하지 않는다. |
| No Separate Model Format | 학습 전용 모델 표현 체계를 만들지 않는다. |
| Reuse First | 기존 엔진 기능으로 표현할 수 있는 기능을 중복 구현하지 않는다. |

**학습 방법은 AI 에이전트가 결정한다.** 문제에 따라 직접 추론하거나, 수학적 탐색을 수행하거나, 여러 후보를 만들거나, 기존 알고리즘을 활용할 수 있다.

<a id="responsibilities"></a>

## 4. 책임의 분리

### 4.1 AI Agent의 책임

AI 에이전트는 학습 과정 전반에 대한 판단과 제어를 수행한다.

| 책임 | 내용 |
| --- | --- |
| Problem Understanding | 해결해야 할 문제 분석 |
| Hypothesis | 문제 해결을 위한 가설 수립 |
| Planning | 실험 방법 및 순서 결정 |
| IR Generation | 새로운 IR 작성 |
| IR Modification | 기존 IR의 구조 및 파라미터 변경 |
| Capability Extension | 필요한 경우 새로운 연산의 추가 제안 및 구현 |
| Experiment Design | 실행 환경 및 실험 조건 결정 |
| Evaluation Design | 관측할 특성과 비교 방법을 선택하고, 평가 함수와 보존 조건을 합성 |
| Analysis | 측정값과 출력의 차이를 해석하고 실패 원인에 대한 가설 수립 |
| Selection | 적합한 후보 선택 |
| Iteration | 다음 실험 및 개선 방향 결정 |
| Completion | 학습 종료 및 최종 결과 결정 |

AI는 개별 측정값과 실제 출력을 함께 해석한다. 가설이 틀렸다면 기존 구조를 버리고 다른 프로그램을 제안할 수 있다.

### 4.2 Everlight의 책임

Everlight는 AI가 이러한 작업을 수행할 수 있는 환경을 제공한다.

| 책임 | 내용 |
| --- | --- |
| Capability Discovery | 사용 가능한 함수 및 기능 조회 |
| IR Access | IR 조회, 생성, 변경 및 적용 |
| Validation | 타입, 구조, 실행 가능성 검증 |
| Execution | IR 실행 |
| Simulation | 월드 및 환경 시뮬레이션 |
| Experiment Control | 실험 환경 생성, 초기화, 복제 및 제어 |
| Observation | 실행 상태 및 결과 관측 |
| Measurement | 선언한 분석·비교·평가 함수를 실행하고 특성별 차이, 누락 사유와 비용을 제공한다. 공간 관측의 공통 계산은 [Spatial Analysis](../spatial-analysis/proposal.ko.md#boundary)가 맡는다. |
| Rendering | 시각적 결과 생성 |
| Diagnostics | 오류 및 실패 정보 제공 |
| Resource Control | 실행 시간 및 자원 제한 |
| Persistence | 기존 저장 체계를 통한 IR 및 결과 저장 |

후보 생성, 탐색 전략 결정, 최종 선택은 에이전트가 맡는다. 엔진에서 사용 가능한 도구가 후보를 추천하더라도 그 추천을 채택할지는 에이전트가 판단한다.

## 5. 전체 학습 흐름

| AI 에이전트가 판단하는 일 | Everlight가 제공하는 근거 |
| --- | --- |
| 문제를 분석하고 가설과 비교 조건을 정한다. | 사용 가능한 함수, 타입, 제약, 기준 IR을 제공한다. |
| 원본에서 바꿀 부분을 고르고 후보 IR을 작성한다. | 변경의 유효성을 검사하고 오류 위치와 원인을 돌려준다. |
| 실행할 후보와 관측할 내용을 고른다. | 지정된 조건에서 실행하고 요청한 특성, 기준과의 차이, 비용과 추가로 확인할 수 있는 중간 결과를 제공한다. |
| 가설을 수정하거나 후보를 채택하고 실험을 마친다. | 선택한 IR과 실험 결과를 기존 저장 방식으로 남긴다. |

이 흐름에서 실험 순서와 횟수는 문제에 따라 달라진다. AI는 한 후보를 깊이 분석하거나 여러 후보를 일괄 실행할 수 있다. 평가 방법이나 환경을 바꿀 때에는 변경한 조건을 기록하고 같은 조건에서 기준과 후보를 다시 비교한다.

## 6. IR as Model

기존 Everlight IR이 모델의 역할을 한다. 신경망이 가중치와 연산 구조에 지식을 담듯이, 여기서는 함수·조건·관계와 이들의 합성에 지식을 담는다.

| 지식의 형태 | IR 표현 |
| --- | --- |
| 수학적 관계 | Expression |
| 경험적 판단 | Condition / Rule |
| 공간적 특성 | Field |
| 행동 전략 | Policy |
| 생성 규칙 | Procedural IR |
| 데이터 관계 | Query |
| 실행 전략 | Execution Plan |
| 복합적인 문제 해결 방법 | Composed IR |

예를 들어 암석 표면을 재현하는 머티리얼 IR은 그 암석의 생성 규칙을 표현한다. 발견한 IR도 기존 프로그램과 같은 방식으로 실행한다.

## 7. Composable Knowledge

AI가 입자, 균열, 침식, 풍화를 각각 표현하는 함수를 발견했다면 네 함수를 연결해 하나의 표면을 만들 수 있다. 합성 결과도 같은 방식으로 실험하고 편집할 수 있다.

```text
입자 분포와 균열 패턴 → 표면 생성 → 침식 → 풍화 → 다시 합성할 수 있는 머티리얼 IR
```

각 함수의 입력과 출력, 단위와 의존성은 기존 선언에 남긴다. 기존 IR 저장, 에셋 관리, 함수 등록과 버전 관리를 활용한다.

## 8. 기존 엔진 아키텍처의 활용

다음 표는 실험에 활용할 후보와 각 역할을 정리한 것이다. 기능별 지원 범위와 외부 AI가 접근할 수 있는 경로는 실제 사용 과정에서 확인한다.

| 기존 시스템 | Composable Learning에서의 역할 |
| --- | --- |
| IR | AI가 작성하고 변경하는 프로그램 |
| Function Composition | 지식을 표현하고 합성하는 수단 |
| Function Registry | AI가 사용 가능한 연산을 탐색하는 수단 |
| Progressive IR | 실행 중 프로그램의 점진적 변경 |
| Multi World | 독립적인 실험 환경 |
| Multi Rate | 실험별 실행 주기 제어 |
| Lazy Evaluation | 프로그램 실행 계획 구성 |
| Semantic Query | 의미론적 상태 관측 |
| Semantic Input | 실행 환경에 대한 제어 |
| Custom Metrics | AI가 선택한 특성 차이와 비용을 질의하고 평가 기준을 합성하는 수단 |
| Remote Runtime | 외부 AI와 실행 환경의 연결 |
| Procedural Generation | 실험 환경 및 데이터 생성 |
| Virtualized Representation | 실험에 필요한 표현 수준 선택 |
| Real-time Renderer | 빠른 시각적 결과 확인 |
| Offline Renderer | 고품질 결과 및 기준 데이터 생성 |
| Editor / CLI | AI가 엔진 기능에 접근하는 인터페이스 |

기존 기능으로 먼저 실험하고, 제어와 관측이 어려운 부분을 보강한다. [공간 입력과 공통 연산](../spatial-analysis/verification.ko.md#reuse)과 [텍스처에 특화된 관측](texture-analysis/proposal.ko.md#evidence)의 소유자를 구분한다. 시뮬레이션의 승패나 단순 실행 시간처럼 공간 의미가 없는 측정은 기존 경로를 그대로 쓴다.

<a id="interface"></a>

## 9. AI Interface

AI가 엔진을 활용하는 데 필요한 네 가지 동작은 다음과 같다.

| 동작 | AI가 확인할 내용 | 접근 수단 |
| --- | --- | --- |
| Discover | 무엇을 사용할 수 있는가? | 함수 등록 정보, API 문서, 타입과 스키마 |
| Control | 무엇을 어떤 범위에서 바꿀 수 있는가? | IR 편집, 월드 제어, Semantic Input |
| Execute | 어떤 조건에서 실행할 수 있는가? | 런타임, 시뮬레이션, 렌더링 |
| Observe | 무엇이 달라졌고 어떤 근거가 있는가? | Semantic Query, 메트릭, 시각적 결과 |

### 9.1 Discover — 역량 탐색

AI가 코드베이스 전체를 다시 읽지 않고도 함수의 의미와 입출력, 제약, 실행 가능한 환경, 관련 함수와 사용 사례를 찾을 수 있어야 한다. 기존 CLI의 [API 문서와 예제 조회](#cli)를 우선 활용한다.

### 9.2 Control — IR 및 환경 제어

AI는 기존 IR을 조회하고, 새로 작성하거나, 일부만 수정할 수 있어야 한다. 기존 편집 기능과 해당 도메인이 지원하는 Progressive IR 경로를 사용한다. 변경안은 기존 타입 및 구조 검증을 거쳐 실험 환경에 적용한다.

### 9.3 Execute — 실행

AI가 작성한 IR은 목적에 맞는 기존 런타임에서 실행한다.

| 실행 형태 | 활용 사례 |
| --- | --- |
| Function Evaluation | 수학적 표현 및 계산식 |
| Collection Processing | 데이터 분석 및 분포 계산 |
| Geometry Generation | 절차적 모델링 |
| Texture Generation | 머티리얼 생성 |
| Rendering | 시각적 결과 평가 |
| World Simulation | 게임 로직 및 물리 |
| Batch Execution | 여러 실험의 일괄 실행 |
| Benchmark | 엔진 성능 및 실행 비용 측정 |

### 9.4 Observe — 관측

이미지, 수치, 필드, 지오메트리, 이벤트, 상태, 오류, 실행 비용을 관측할 수 있어야 한다. 공간 관측에서는 [Spatial Descriptor](../spatial-analysis/proposal.ko.md#descriptor)에 조건·출처·함수 버전과 상세 특징을 남긴다. 필요하면 검색용 Spatial Fingerprint를 추출한다. AI는 오차의 방향과 누락 사유를 조회하고 필요한 분포·중간값·시편을 선택해 읽는다.

## 10. Multi World Experiment

AI는 여러 가설을 독립적으로 시험할 수 있다. 서로 다른 IR을 같은 조건에서 비교하거나 동일한 IR을 다른 조건에서 실행한다.

### 10.1 동일 조건 비교

여러 IR을 비교할 때는 초기 상태와 입력, 시드를 고정한다. 실험에 필요한 상태가 복원되는지 확인한 뒤 월드 복제, 스냅샷 또는 초기화를 활용한다.

### 10.2 환경 변화 실험

하나의 IR을 다양한 월드에서 실행하여 일반화 가능성을 검증할 수 있다.

예를 들어 AI가 이동 정책을 발견했다면 다양한 지형, 장애물 배치, 초기 상태에서 해당 정책을 검증할 수 있다.

### 10.3 실험 중 동적 변경

Progressive IR을 지원하는 경로에서는 실험 중에 프로그램을 바꿀 수 있다. 정확한 비교가 필요하면 초기 상태를 복원하거나 새 월드에서 실험한다. 편집 전에 누적된 상태가 프로그램 간 성능 차이로 해석되지 않도록 적용 시점과 조건을 명시한다.

### 10.4 Multi World의 선택적 활용

수학적 함수, 머티리얼의 개별 채널, 데이터 분포는 함수만 실행해 평가할 수 있다. 독립적인 월드 상태나 시간 흐름이 필요할 때 Multi World를 활용한다.

## 11. Evaluation & Feedback

AI가 문제에 맞는 평가 기준을 정한다. **특성 추출 → 두 결과의 비교 → 오차와 비용의 평가**를 독립된 함수로 합성한다. 같은 관측에 가중치만 바꾸면 추출 결과를 재사용할 수 있다. 필수 항목이 빠지면 사유를 남기고 판정을 보류한다. 기존 함수로 표현할 수 없는 의미는 엔진의 확장 절차를 따른다. 공간 문제에서는 [참조, 목표 범위, 분포, 상대 개선, 여러 참조와 비용 제약](../spatial-analysis/proposal.ko.md#evaluation)을 합성할 수 있다.

### 11.1 정량적 평가

| 영역 | 평가 예시 |
| --- | --- |
| 수학 | 오차, 정확도 |
| 머티리얼 | 색 분포, 크기별 에너지, 방향·자기상관, 균열 연결, PBR 채널 관계와 조명 반응 |
| 모델링 | 형태 오차, 표면 특성 |
| 물리 | 에너지 보존, 기준 시뮬레이션 오차 |
| 게임 로직 | 성공률, 자원 소비, 행동 결과 |
| 렌더링 | 프레임 시간, 시각적 품질 |
| 런타임 | 처리량, 메모리, 실행 시간 |

### 11.2 정성적 평가

AI는 렌더링 이미지, 애니메이션, 레벨 구성과 행동 패턴도 살펴볼 수 있다. 예를 들어 [높이 오차가 줄어도 조명 시편은 같았던 실험](review-revised.ko.md#L20)에서는 변위가 실제 형상에 적용되는지 확인해야 한다. 수치와 외관의 판정이 엇갈리면 조건과 관측 경로를 점검하고 필요한 분석을 추가한다.

### 11.3 진단 정보

실패한 실험도 다음 가설의 근거다. 엔진은 가능한 범위에서 원인을 추적할 정보를 제공한다.

| 정보 | 활용 |
| --- | --- |
| Validation Error | 잘못된 IR 수정 |
| Runtime Error | 실행 실패 원인 분석 |
| Execution Trace | 연산 흐름 및 병목 확인 |
| Resource Usage | 과도한 비용 분석 |
| Intermediate Output | 문제 발생 단계 식별 |
| World State | 환경 변화 분석 |
| Metric History | 시간에 따른 결과 분석 |

### 같은 생성 규칙으로 후보를 반복 평가할 때

[용암암 검산](texture-analysis/lava-rock/performance.ko.md)에서 높이와 거칠기의 관계를 빠르게 관측하는 경로를 확인했다. 기존 CPU 평가에서는 같은 구조 안의 공통 상수를 공유해도 512² 생성에 약 22초가 걸렸다. GPU에서도 시드마다 문서와 뷰를 새로 만들면 준비 비용이 누적됐다.

1. AI가 가설과 평가할 특징을 정한다. 같은 격자와 규칙을 쓰는 후보는 선언한 입력만 바꾸고 같은 뷰와 실행 계획을 유지한다. 관측 기록에는 실제 시드와 파라미터를 함께 남긴다.
2. 채널 상관으로 판단 가능한 가설은 GPU에서 집계한다. 구조, 경계, 국소 오차가 중요한 경우 기존 관측식과 시각 검토를 추가한다. 통계 하나로 후보를 자동 채택하지 않는다.
3. 선택한 값을 원래 생성 IR에 명시하고 원본 없이 다시 실행한다. 저장한 시드별 정적 IR과의 대조, CPU 기준의 물리 채널 검산과 사용자 피드백을 유지한다. 비용은 최초 준비, 값 변경, 결과 읽기, 내보내기로 나눠 기록한다.

<a id="poly-haven"></a>

## 12. 첫 적용 사례 — Poly Haven 머티리얼 재현

**Procedural Material Discovery**의 첫 검증 대상은 [Poly Haven 머티리얼](../procedural-material/catalog/polyhaven-878.tsv)이다. 사람이 수행하던 참조 분석, 함수 합성, 계수 조정, 렌더링 비교를 AI 에이전트가 직접 이어 간다.

### 12.1 목표

참조 표면과 생성한 표면을 나란히 놓고 빛을 움직인다. 정면에서 색이 비슷해 보여도 비스듬한 빛 아래에서 한쪽의 돌기나 균열만 사라질 수 있다. AI는 이 차이를 설명하는 가설을 세우고 해당 채널의 생성 규칙을 바꾼다. 목표는 **원본 텍스처 없이도 표면의 시각적·물리적 특성을 재현하는 절차적 머티리얼 IR**이다.

<a id="structure"></a>

### 12.2 공간 구조에서 출발하는 함수 선택과 합성

[04A](../spatial-analysis/improvement.ko.md)에서 나무판 B는 높이 범위를 맞추면서 방향 오차가 커졌다. C는 마지막에 세로 홈의 누락을 발견했지만 이미 후보를 동결했다. 벽돌 B는 제작 중 축별 반복 신호를 볼 수 있었다. 이 차이는 **무엇을 만들지 판단하는 관측을 첫 편집 앞으로 옮길 이유**다. 두 사례만으로 특정 함수나 관측의 인과 효과를 확정하지 않는다.

| 시점 | AI가 결정하고 남길 것 | 엔진이 제공할 것 |
| --- | --- | --- |
| 첫 편집 전 | 큰 구조, 중간 반복, 미세 변화 중 무엇이 지배적인지 설명한다. 다른 가능한 설명과 이를 기각할 관측도 적는다. | [공통 구조 프로파일](../spatial-analysis/proposal.ko.md#structure), 좌표·간격·유효 범위, 이전 관측과 충돌하는 근거 |
| 골격 작성 | 필요한 공간 관계를 만들 함수와 출력 포트를 직접 고른다. 좌표 변환, 분할·반복, 불규칙한 필드와 혼합 순서를 IR로 선언한다. | 같은 함수 목록과 타입·단위·입출력 계약, 참조 및 실행 검증 |
| 골격 검산 | 예상한 변화와 실제 잔차를 비교한다. 줄눈이 없거나 반대 축에 불필요한 선이 생기면 함수나 연결을 바꾼다. 근거가 부족하면 관측을 추가하거나 보류한다. | 동일한 조건에서 골격을 실행해 방향, 직선, 간격과 교차 이동을 별도 행으로 반환한다. |
| 표면 합성 | 통과한 구조를 보존하면서 미세 요철과 안료·거칠기의 공유 범위를 정한다. 최종 후보에서도 필수 구조를 다시 확인한다. | 구조의 필수 조건과 외관·비용을 분리해 평가한다. 실패한 구조를 좋은 종합 점수로 덮지 않는다. |
| 지식 보존 | 채택과 기각 근거, 다른 시드에서 깨지는 조건과 재사용 가능한 함수 합성을 남긴다. | 원본 없이 실행할 생성 IR, 재실행할 분석 IR, 별도 판정 기록을 구분한다. |

예를 들어 한 축에 긴 홈이 반복되면 평행 분할과 길게 늘린 불규칙 필드를 대조할 수 있다. 줄마다 이음이 어긋나는지 확인하려면 두 축을 함께 이동한 상관을 본다. 방향성이 있어도 위치가 정렬되지 않으면 좌표 변환과 불규칙한 필드를 조합할 수 있다. 함수는 재질명으로 지정하지 않는다. 서로 다른 IR도 필요한 구조를 재현하면 같은 기준으로 인정한다.

**실제 제작 경로**　[구조 관측 후 함수 선택 실험](../spatial-analysis/structure.ko.md)에서 판재 제작자는 `stripes → combine`에 방향을 조정한 `noise`를 혼합했다. 벽돌 제작자는 `brickPattern`의 `brick`과 `cellId`를 연결하고 줄눈을 색에도 썼다. [시편과 가설](../spatial-analysis/evidence-structure/comparison.html)에서 어떤 관측으로 이 연결을 골랐는지 볼 수 있다.

[제작 세션](../spatial-analysis/structure.ko.md#usage)을 열 때 호스트가 원본·시드·보존 조건을 고정한다. AI에 공개하는 첫 응답은 구조 집계다. 가설과 대안, 구별 방법을 제출하면 기존 함수를 탐색할 수 있다. 가설을 바꾸면 이전 골격의 확인도 무효가 된다. 표면 합성 뒤에는 구조와 보존 조건을 다시 검사한다. 필수 항목이 실패하면 변경을 다시 검토하고, 자료가 부족하면 추가 관측을 요청한다. 제품에 쓸 IR을 선택하는 책임은 AI 또는 사용자에게 남긴다.

<a id="refinement"></a>

**구조를 유지하는 재합성**　[후속 검토](../spatial-analysis/refinement.ko.md#review)에서 기존 B와 새 골격의 마감본 모두 6종의 거칠기가 상수였다. 평균을 맞춰도 어느 위치가 더 거친지는 재현할 수 없었다. 새 제작 경로에서는 다음 결정을 분리한다.

1. 원본과 비교할 주 오차, 유지할 구조, 표면에 필요한 채널 관계를 정한다. 간격뿐 아니라 줄 사이 이동의 강도와 방향 분포도 확인한다. 한 항목의 개선으로 다른 필수 조건의 손실을 덮지 않는다.
2. 확인한 `sketch`의 식별자를 고정한다. [잔차 행](../spatial-analysis/refinement.ko.md#usage)의 부호로 어느 물리 크기의 변화가 과한지 판단한다. `refine`은 같은 골격에 층을 다시 합성한다. 골격 자체를 바꾸려면 새로 확인한다.
3. 요철·안료·거칠기가 함께 변할 부분과 따로 변할 부분을 정한다. 예컨대 골격의 마스크를 미세 변위의 세기에 연결하고, 같은 입자를 안료와 거칠기에 서로 다른 비율로 섞는다. 필요한 경우 `fit`으로 얻은 보정 곡선을 검토하고 `calibrate@1`에 직접 연결한다. 상수 마스크에는 먼저 공간 변화를 만든다.
4. [실행한 표면](../../../tests/spatial-analysis/refinement/example.mjs)에서 원본 대비 오차와 골격 대비 변화를 다시 잰다. 구조·세부 대역·채널 관계가 충돌하면 어떤 조건이 깨졌는지 남기고 해당 층을 바꾸거나 되돌린다. AI가 통과한 구성과 실패 조건의 재사용 여부를 정한다. 엔진은 자동으로 채택하거나 탐색하지 않는다.

<a id="conditional"></a>

**사용자와 함께 다듬는 표면**　[6종 재합성](../spatial-analysis/reconstruction.ko.md)에서 구조 유지와 주 오차 보존, 질감 및 PBR 관계 개선을 함께 만족한 경우가 17/18건이었다. 시드 101에서 판재와 벽돌의 높이 대역 오차는 커졌고, 법선 분포가 개선된 재질은 0종, 사광에서 개선된 재질은 2종이었다. 판재 세로 홈과 벽돌 세로 줄눈의 확산광 경계 반응은 원본 크기의 약 51%, 15%에 그쳤다. 전체 평균이 좋아진 뒤에도 어떤 부위를 어떻게 바꿀지 판단할 근거가 필요하다.

- 먼저 [조건별 관측](../spatial-analysis/proposal.ko.md#conditional)으로 차이가 집중되는 위치와 조명을 찾는다. 경사와 법선, 색과 거칠기의 관계를 같은 구간에서 확인하고 평균과 상관의 부호를 구분한다.
- **한 가지 가설부터 직접 시도한다.** 높이 폭은 맞고 사광에서 너무 거칠면 높이를 고정하고 법선 세기를 바꿔 본다. 줄눈의 밝기가 다르면 생성 패턴이 내는 경계 거리에서 띠를 만들고, 같은 띠와 반대편 마스크에 서로 다른 미세 기울기와 채널 반응을 연결한다. [실행 가능한 편집](../../../tests/spatial-analysis/conditional/brick.mjs)에서처럼 효과가 서로 다른 층은 다시 합성할 수 있게 남긴다.
- [편집 전후를 같은 조명으로 나란히](../spatial-analysis/conditional.ko.md) 놓고, 좋아진 부분과 잃은 부분을 적는다. 예를 들어 “세로 줄눈은 남기고 가로 줄눈의 대비를 낮춰 달라”는 피드백은 다음 편집에서 어느 마스크를 바꿀지 정하는 근거다. 이때 사용자가 선호한 결과, 측정한 사실과 AI의 해석을 구분한다. 매번 자동 탐색이나 완전한 점수 체계를 만들 필요는 없다.

### 12.2.1 가설을 바꾸는 예시

아래 암석 예시는 AI가 관측 결과에 따라 가설을 바꾸는 과정을 설명한다. 연산과 숫자는 실험 아이디어다. 실제로 실행한 API와 측정값은 [기존 그래프 검산](verification.ko.md)에 따로 기록했다.

| 실험 | AI가 시도하는 합성 | 결과를 보고 내릴 수 있는 판단 |
| --- | --- | --- |
| 01 · 구조 관측 | 방향, 선의 연속성과 간격, 높은 영역의 크기 분포를 관측한다. | 강한 주기와 긴 직선이 없고 입자가 보이면 불규칙한 필드와 셀 경계 가설을 비교한다. |
| 02 · 결정 구조 | 주파수 16의 노이즈에 주파수 8의 보로노이 패턴을 곱한다. | 결정 크기와 경계가 지나치게 균일하면 위치와 크기 분포를 바꾼다. |
| 03 · 불규칙한 분포 | 저주파 노이즈(4)로 보로노이 패턴(8)의 좌표를 왜곡하고 다중 주파수 노이즈(fBm, 24)와 섞는다. 예시 혼합 비율은 0.35다. | 경계 형태와 색상, 크기별 주파수 분포를 기준 시편과 다시 비교한다. |
| N · 표현의 확장 | 기존 함수를 조합해도 표현할 수 없는 관계를 밝히고 필요한 수학식이나 연산을 제안한다. | 새 연산이 필요하면 일반 엔진 개발·검증 절차에 따라 구현하고 다른 합성에도 쓸 수 있는지 확인한다. |

**기존 그래프에서 시작하는 실험 예시.** [첫 리뷰](review.ko.md)에서 다룬 `concrete_debris`는 안료와 요철에 같은 필드 정의를 서로 다른 크기로 호출한다. AI는 두 층이 신호를 공유하는 경우와 분리하는 경우를 비교할 수 있다.

1. **Discover** — [카탈로그 예제](../../../examples/rendering/materials/catalog/index.ts)에서 재질을 열고 [두 필드 호출](../../../examples/rendering/materials/catalog/art-detail.ts#L159)의 좌표, 적용 영역, 단위와 연결을 확인한다.
2. **Control** — AI가 바꿀 연결을 선택한다. 기존 그래프에서 호출을 전개하고 요철 입력 하나를 안료 신호에 연결한 변경안을 만든다. 원본은 유지하고, 유효한 후보와 해당 후보의 실행 계획이 일치하는지 확인한다.
3. **Execute** — 같은 물리 크기와 시드로 원본과 후보를 실행한다. 채널은 월드 없이 비교하고, 조명 반응은 같은 카메라와 조명 조건에서 관측한다.
4. **Observe** — 밑색이 보존됐는지, 법선과 높이가 어느 크기에서 달라졌는지 확인한다. AI가 관측 근거를 보고 연결을 유지하거나 되돌리고, 필요하면 다른 가설로 넘어간다.

[이전 CPU 실험](verification.ko.md)에서는 두 재질의 연결 변경과 복원을 확인했다. `concrete_debris`의 미세 요철 깊이를 0으로 바꾸자 128 격자의 중앙 표본에서 보이지 않던 법선 차이가 1024 격자에서 드러났다. 저해상도에서 차이가 없을 때 더 촘촘한 격자를 시험할 이유다. 실제 Poly Haven 원본에 대한 품질 개선과 AI의 자율적인 실험 수행은 별도로 검증해야 한다.

### 12.3 Spatial Analysis의 첫 도메인과 시각적 평가

[Texture & Material Analysis](texture-analysis/proposal.ko.md#profiles)는 [공통 분석 함수](../spatial-analysis/proposal.ko.md#profiles)에 색 공간, 높이 영점, 법선, 반복 경계와 PBR 채널의 관계를 더한다. AI가 암석의 균열이나 목재의 방향성 등 필요한 프로파일을 고르면 엔진은 같은 조건에서 참조와 후보를 분석하고 [특성별 차이와 비용](texture-analysis/proposal.ko.md#comparison)을 반환한다.

| 평가 방법 | 관측 대상 |
| --- | --- |
| Color Histogram | 색상 분포 |
| Spatial & Structural Analysis | 공간 밀도와 자기상관, 연결 성분의 크기와 분기 |
| Frequency Analysis | 물리 대역별 에너지, 반복 간격과 축. [줄무늬 대조 실험](texture-analysis/proposal.ko.md#probe)에서 간격·회전·평행 이동을 분리했다. |
| SSIM | 위치가 의미 있는 문양에서 정렬된 영역의 구조적 유사도 |
| Height Comparison | 영점과 배율을 확인한 높이 분포, 기울기와 부호 |
| Normal Comparison | 표면 방향 분포 |
| Roughness Comparison | 거칠기 분포와 돌출부·함몰부의 차이 |
| Multi-light Rendering | 다양한 조명에서의 반응 |
| Performance Metrics | 직렬화한 크기, 노드 수, 생성·분석 시간, 메모리 |
| Visual Inspection | 같은 노출과 카메라에서 정면광·사광·움직이는 조명으로 확인한 자연스러움과 구조 |

필요한 관측을 실험별로 선택한다. 실제 크기와 색 공간, 법선 방향, 높이 기준을 확인하고 [참조 자료와 평가 조건](../procedural-material/catalog/quality.ko.md)을 고정한다. 기존에 목표 원본을 보고 맞춘 재질은 회귀 기준으로 쓴다. 미사용 원본에서의 재사용 효과를 검증할 때는 해당 원본에 맞춘 계수나 보정값이 시작점에 포함되지 않도록 한다.

### 12.4 최종 결과

발견한 표면은 기존 머티리얼 IR로 저장한다. 입자·균열·침식·풍화를 독립 함수로 분리해 다른 재질에 합성하고 직접 작성할 때와 품질·비용을 비교한다. 분석 프로파일·특징 데이터·평가식은 검증 자료로 관리한다. 원본 텍스처와 분석 캐시에 접근할 수 없는 환경에서 생성 IR만으로 재생 가능한지 확인한다.

## 13. 다양한 도메인으로의 확장

공간 데이터는 [도메인별 프로파일](../spatial-analysis/proposal.ko.md#domains)로 관측한다. [동일한 연산 문서를 재질 높이와 지형 표고에 적용한 검산](../spatial-analysis/verification.ko.md#plane)처럼 공통 집계는 공유하고 좌표와 채널의 해석은 각 도메인이 맡는다. AI는 결과를 바탕으로 가설과 생성 IR을 수정한다.

| 도메인 | AI가 발견하거나 개선할 수 있는 대상 |
| --- | --- |
| Procedural Material | 텍스처 및 표면 생성 규칙 |
| Procedural Modeling | 형태 및 구조 생성 규칙 |
| Procedural Landscape | 지형, 침식, 식생 분포 |
| Virtualized Field | 필드 근사 및 갱신 규칙 |
| Virtualized Radiance | 조명 샘플링 및 캐싱 정책 |
| Virtualized Representation | 표현 선택 및 전환 정책 |
| Physics | 물리 근사식 및 솔버 구성 |
| Animation | 움직임 및 제어 규칙 |
| Gameplay | 행동, 스킬, 상호작용 |
| Game Balance | 성장 곡선, 난이도, 보상 |
| Navigation | 이동 및 군집 행동 |
| Rendering | 품질과 비용 사이의 최적화 |
| Runtime | 실행 계획 및 스케줄링 |
| Game Server | 처리량 및 자원 할당 정책 |

### 13.1 Procedural Landscape

AI는 참조 환경에서 관찰한 지형의 분포, 식생 밀도, 침식 패턴, 암석 구조를 재현하는 필드와 생성 규칙을 탐색할 수 있다.

### 13.2 Virtualized Representation

AI는 동일한 대상을 표현하는 Mesh, Voxel, Point Cloud, Statistical Representation 등의 결과를 비교할 수 있다.

거리, 화면 점유율, 시각적 오차, 실행 비용에 따라 어떤 표현을 선택하는 것이 적합한지 실험하고 정책 IR을 작성할 수 있다.

### 13.3 Virtualized Field

고정밀 시뮬레이션을 기준으로 저비용 근사 표현을 발견할 수 있다.

AI는 기준 시뮬레이션과 근사 시뮬레이션의 결과를 비교하고, 오차 및 실행 비용을 분석하여 필드의 계산 규칙을 변경한다.

### 13.4 Virtualized Radiance

오프라인 렌더러를 기준으로 리얼타임 렌더링의 조명 표현을 개선할 수 있다.

AI는 샘플링, 캐싱, 공간적 근사, 갱신 주기 등의 정책을 변경하고 시각적 결과와 실행 비용을 비교한다.

### 13.5 Engine Optimization

AI는 기존 알고리즘과 새 알고리즘을 같은 벤치마크로 비교한다. 실행 기록에서 병목을 찾고 해당 부분의 IR이나 실행 전략을 개선한다.

## 14. Real-time & Offline Learning

오프라인 렌더러는 고품질 기준 자료를 만드는 데 활용하고, 실시간 렌더러는 여러 후보를 빠르게 비교하고 실행 비용을 측정하는 데 활용할 수 있다. AI가 목적에 맞는 렌더러와 정밀도를 선택하고 기존 실행 인터페이스를 통해 결과를 받는다.

## 15. 기존 강화학습과의 관계

기존 Python 기반 강화학습은 독립적으로 유지한다. AI가 해당 환경이나 학습기를 실험 수단으로 선택할 수도 있다.

| 구분 | 기존 강화학습 구현 | Composable Learning |
| --- | --- | --- |
| 학습 주체 | 학습 알고리즘 | AI Agent |
| 학습 방식 | 보상 기반 정책 개선 | 추론 및 프로그램 개선 |
| 주요 표현 | 정책 및 모델 | 기존 IR |
| 엔진의 역할 | 시뮬레이션 환경 | 실험 및 관측 환경 |
| 실행 제어 | 학습기 | AI Agent |
| 탐색 전략 | 알고리즘이 결정 | AI가 결정 |
| 결과 선택 | 학습 과정의 기준 | AI의 분석 및 판단 |
| 외부 의존성 | 기존 Python 환경 | AI Agent 접근 환경 |

이 표는 Everlight에서의 역할 분담을 설명한다. 강화학습과 휴리스틱 탐색은 함께 쓰일 수 있다. 보상을 사용하지 않는 자동 탐색도 있다.

## 16. AI 접근 방식

기존 CLI, Remote Runtime, IR 편집 인터페이스, Semantic Query와 Metrics를 우선 활용한다. AI가 이 경로로 실험을 수행할 수 있으면 전용 API나 `learn` 명령을 추가할 필요가 없다.

<a id="cli"></a>

### 16.1 CLI로 기능 찾기

저장소 루트에서 다음 명령으로 머티리얼 모듈의 공개 API, 선택한 함수의 시그니처와 실제 사용 예제를 조회할 수 있다.

```sh
node --import tsx packages/cli/src/main.ts get api --module @everlight/rendering/material
node --import tsx packages/cli/src/main.ts describe api '@everlight/rendering/material#createMaterialGraph,@everlight/rendering/material#bakeMaterial,@everlight/rendering/material#compareMaterial'
node --import tsx packages/cli/src/main.ts find example --api '@everlight/rendering/material#bakeMaterial'
```

마지막 명령은 `rendering/materials/finish`의 [호출 위치](../../../examples/rendering/materials/tool.ts#L295)를 알려준다. 조회만으로 시편이 실행되지는 않는다. IR 조회·편집·검증과 실행, 결과 확인은 [재현 코드](verification.ko.md)에서 볼 수 있다. [수정 원문 §16.1](revised.ko.txt#L642)에 적힌 가상 CLI는 필요한 작업을 설명하는 예시다.

### 16.2 AI의 실험 제어

AI는 필요에 따라 여러 실행 요청을 구성할 수 있다.

```plaintext
AI Agent
    ├── Experiment A
    │     ├── Material IR A
    │     └── Render / Metrics
    │
    ├── Experiment B
    │     ├── Material IR B
    │     └── Render / Metrics
    │
    └── Experiment C
          ├── Material IR C
          └── Render / Metrics
```

AI는 [허용 오차를 넘긴 특성, 직전 후보와의 차이, 시드별 편차](texture-analysis/proposal.ko.md#comparison)를 조회해 다음 실험과 유지할 후보를 결정한다.

## 17. 관측 및 에디터 활용

사람과 AI는 기존 화이트보드 에디터에서 월드 뷰포트, IR 그래프, 메트릭 차트, 디버깅 기능을 조합해 같은 실험을 검토할 수 있다. 사람도 기존 편집 기능으로 IR을 고치거나 평가 기준을 바꿀 수 있다.

**실험 작업 공간 예시 · Experiment 042**

참조 표면과 후보를 나란히 두고 옆에 IR 그래프와 아래 지표를 표시한다. 수치는 화면 구성을 설명하기 위한 예시다.

| 색상 | 구조 | 주파수 | 법선 |
| ---: | ---: | ---: | ---: |
| 0.92 | 0.81 | 0.88 | 0.76 |

> AI 실험 메모 — 색상과 주파수 분포는 개선됐지만 표면 방향 분포에 차이가 남았다. 다음 실험에서는 법선 생성 IR을 변경한다.

## 18. 실행 안정성 및 제약

AI가 실험을 주도하는 동안에도 기존 런타임의 실행 제약을 적용한다.

| 제약 | 목적 |
| --- | --- |
| IR Validation | 잘못된 프로그램 실행 방지 |
| Type Safety | 입력 및 출력 계약 보존 |
| Execution Budget | 무제한 실행 방지 |
| Resource Budget | CPU, GPU, 메모리 사용 제한 |
| World Isolation | 실험 간 상태 오염 방지 |
| Cancellation | 실행 중단 및 자원 반환 |
| Snapshot / Reset | 실험 조건 복원 |
| Permission Boundary | 허용되지 않은 외부 부작용 제한 |
| Diagnostics | 실패 원인 확인 |

실험 환경과 운영 환경의 변경 권한을 분리한다. 실험에서 선택한 IR이 운영 중인 월드에 자동으로 반영되지 않도록 한다. AI가 새로운 함수나 엔진 소스 코드를 작성하는 경우에도 기존 개발 및 검증 절차를 적용한다.

## 19. 학습 결과의 검증

발견한 프로그램이 어떤 조건에서 유효한지 확인한다. AI는 문제에 맞춰 다음 검증을 기존 테스트, 벤치마크, 월드 실행과 메트릭 기능으로 수행할 수 있다.

| 검증 | 목적 |
| --- | --- |
| Reproduction | 동일 조건에서 결과 재현 |
| Generalization | 새로운 환경에서의 유효성 확인 |
| Regression | 기존 결과 대비 성능 저하 확인 |
| Stress Test | 극단적인 조건에서의 안정성 |
| Performance Test | 실행 비용 확인 |
| Composition Test | 다른 IR과의 합성 가능성 확인 |
| Reference Comparison | 목표 결과와의 차이 확인 |

학습 전용 검증 시스템을 따로 구축할 필요는 없다. 최종 IR과 검증 근거는 기존 저장 체계를 통해 관리한다. 기준 입력, 변경한 부분, 비교 조건, 측정 결과와 미확인 범위를 함께 남긴다.

<a id="scope"></a>

## 20. 구현 범위

먼저 AI가 기존 기능으로 한 번의 실험을 끝까지 수행할 수 있는지 확인한다. 필요한 역량이 이미 갖춰져 있으면 추가 구현 없이 사용한다. 실험이 막히면 그 원인을 재현하고, 해당 기능을 소유한 기존 시스템에서 접근성·제어·관측의 공백을 해결한다.

### 20.1 확보해야 하는 역량

| 역량 | 확인 사항 |
| --- | --- |
| Function Discovery | AI가 함수의 의미와 사용 방법을 조회할 수 있는가? |
| IR Inspection | 기존 IR의 구조를 파악할 수 있는가? |
| IR Editing | IR을 생성, 추가, 변경할 수 있는가? |
| IR Validation | 변경된 IR을 실행 전에 검증할 수 있는가? |
| Execution | 다양한 형태의 IR을 실행할 수 있는가? |
| Experiment Control | 실험 환경을 독립적으로 제어할 수 있는가? |
| Observation | 원본과 후보에 같은 분석을 적용해 차이의 방향과 크기, 조건, 누락 원인과 시각적 근거를 조회할 수 있는가? |
| Custom Evaluation | 분석 프로파일과 평가식을 각각 선언하고 다시 합성해 품질과 비용을 독립적으로 비교할 수 있는가? |
| Batch Execution | 여러 실험을 효율적으로 실행할 수 있는가? |
| Result Access | 이미지, 메트릭, 오류 등의 결과를 AI가 조회할 수 있는가? |

### 20.2 구현하지 않는 것

다음 기능은 Composable Learning의 필수 구현 범위에서 제외한다.

| 제외 대상 | 이유 |
| --- | --- |
| Automatic Code Generation | AI가 직접 수행 |
| Candidate Generator | AI가 후보를 작성 |
| Automatic Mutation | AI가 IR을 직접 변경 |
| Search Strategy Engine | AI가 탐색 전략을 결정 |
| Evolutionary Learning System | 필요할 때 AI가 활용할 수 있는 방법 |
| Automatic Selection | AI가 결과를 분석하고 선택 |
| Learning Orchestrator | AI가 실험 흐름을 제어 |
| Meta Learning System | 별도의 시스템을 요구하지 않음 |
| Dedicated Model Registry | 기존 IR 및 에셋 관리 활용 |
| Dedicated Learning Runtime | 기존 런타임 활용 |
| Dedicated Learning Editor | 기존 에디터 활용 |
| Dedicated Learning Language | 기존 선언형 표현 활용 |

AI는 필요에 따라 [함수 합성 자동 탐색 제안 · 02 작업본](../spatial-analysis/baseline.ko.md#L22) (`../composition-search/proposal.ko.md`)의 방법이나 기존 [재질 탐색 함수](../../../packages/rendering/src/features/material/research-search.ts#L174)를 선택할 수 있다. 특정 탐색기나 전용 패키지를 먼저 구축할 필요는 없다.

<a id="validation"></a>

## 21. 개발 및 검증 단계

**첫 단계에서 확인할 것은 AI가 기존 엔진만으로 어디까지 실험할 수 있는가이다.** 다음 다섯 과제는 수정 원문의 검증 순서다. 실제 작업에는 [피처 전체의 개발 모드](../../../rules/development-mode/README.md)를 적용한다.

| 순서 | 검증 과제 | 완료를 입증할 근거 |
| --- | --- | --- |
| 01 · Existing Capability Audit | IR, CLI, Progressive IR, Multi World, Metrics, 렌더링, 원격 제어의 접근 경로를 조사한다. | AI가 직접 사용할 수 있는 기능과 미지원 경로를 재현 명령 및 관측 결과로 구분한다. |
| 02 · AI Experiment Validation | 기존 기능만으로 AI가 IR을 작성하고 실행 결과에 따라 고친다. | 기준 IR, 변경 내용, 실제 출력, 다음 변경을 선택한 이유와 재실행 결과를 남긴다. |
| 03 · Capability Gap Resolution | 재현한 접근·관측·제어·실행 공백을 보강한다. 공통 공간 연산은 [Spatial Analysis의 개발 순서](../spatial-analysis/proposal.ko.md#delivery)에 연결한다. | 막혔던 입력의 재실행과 회귀 시험 결과를 남긴다. 공백이 없으면 기존 경로로 충족한 근거를 제시한다. |
| 04 · Material Discovery | Poly Haven에서 시각 비교, 메트릭 비교, 메트릭과 최종 시각 검증을 대조한다. | 기준과 후보의 시편, 개선한 IR, 품질과 추론·생성 비용, 다른 재질에 합성한 결과를 남긴다. |
| 05 · Cross-domain Validation | 모델링·필드·렌더링·물리 등 다른 도메인에서 같은 접근을 시험한다. | 다른 도메인에서도 AI가 기능을 찾고 IR을 고쳐 결과를 비교한 사례와 남은 제약을 기록한다. |

반복 개선을 계획할 때는 같은 시편·시드·조명·장치에서 기준을 측정하고, 달성할 품질과 유지할 항목, 시도 횟수나 시간·비용의 상한을 정한다. 목표를 충족하면 종료한다. 한도 안에 충족하지 못하면 미완료로 기록하고 마지막 검증 결과와 남은 문제를 남긴다.

## 22. 성공 기준

AI가 기존 엔진을 활용해 실제 문제를 얼마나 효과적으로 해결하고 개선했는지 평가한다.

| 검증 항목 | 성공 조건 |
| --- | --- |
| AI Autonomy | AI가 실험의 방향과 방법을 직접 결정할 수 있다. |
| IR Control | AI가 IR을 생성하고 변경하고 추가할 수 있다. |
| Executability | 작성된 IR을 기존 런타임에서 실행할 수 있다. |
| Observability | 실행 결과와 실패 원인을 충분히 관측할 수 있다. |
| Experimentability | 다양한 조건에서 반복적인 실험을 수행할 수 있다. |
| Improvement | 기준 IR보다 개선된 결과를 실험으로 확인할 수 있다. |
| Reusability | 발견된 IR을 기존 프로그램과 합성할 수 있다. |
| Reproducibility | 주요 실험 결과를 재현할 수 있다. |
| Domain Independence | 특정 도메인 전용 학습 시스템 없이 활용할 수 있다. |
| Minimal Implementation | 기존 엔진 기능의 중복 구현을 최소화한다. |

절차적 머티리얼은 기존 수동 제작과 같은 품질 조건에서 비교한다. 목표까지 걸린 시간, 실험 횟수, AI 사용 비용, 최종 IR 복잡도와 실행 비용을 측정한다. 구체적인 목표값은 초기 실험으로 기준 데이터를 확보한 뒤 정한다.

<a id="texture-analysis"></a>

### 22.1 Spatial Analysis를 적용한 첫 도메인의 검증 기준

[조건부 재합성 검산](../spatial-analysis/conditional.ko.md)은 합성 표면의 독립 계산, 과거 6종의 수치 대조와 벽돌 한 종의 수동 편집을 구분한다. 같은 높이에서 사광 오차를 줄인 편집도 완만한 면의 채널 관계를 해칠 수 있다. 각 시안을 다시 열어 사용자 피드백을 받도록 하고, 기존 실험의 채택 결과는 유지한다.

[재합성 검산](../spatial-analysis/refinement.ko.md#synthetic)은 별도의 합성 입력으로 큰 구조를 바꾸는 편집이 거부되는지, 온전한 생성 IR만으로 다시 실행되는지, 밝기와 거칠기 분포를 맞춘 뒤에도 채널 관계의 실패를 찾아내는지 확인한다. 실재 재질의 개선과 새로운 AI 제작 실험은 이 검산에서 판단하지 않는다.

[04A 개발 검증](../spatial-analysis/improvement.ko.md)에서 B는 이미지 없이 6종 모두의 주 오차를 줄였지만 3종의 보조 오차는 커졌다. [후속 검산](../spatial-analysis/structure.ko.md)에서는 구조를 먼저 본 AI가 만든 6개 골격 모두 구조 기준과 원본 없는 재생을 통과했다. 기존 B와 대조했을 때 5종에서 보조 오차가 감소했고 6종에서 주 오차가 커졌다. 기존 성과를 보존하는 사후 기준으로 교체할 IR은 없었다. [누적 24실행·91평가](../spatial-analysis/evidence-structure/verdict.json)에서 개발을 위한 추가 제작을 중단했다. 정식 품질·비용 판정은 남아 있다.

**AI가 이미지 없이도 어떤 특성이 어느 방향으로 어긋났는지 찾아낼 수 있는가?** [첫 대조 실험](texture-analysis/proposal.ko.md#probe)에서는 색 분포가 같고 기존 에너지 거리도 0인 줄무늬의 간격이 두 배가 됐다. 우세 주파수는 2에서 1 주기/m로, 가로 0.5 m 자기상관은 1에서 −1로 변했다. 이때 다음 가설은 색을 보존하면서 반복 간격을 조정하는 것이다. [Spatial Analysis 01의 실제 Poly Haven 검산](../spatial-analysis/analysis-material.ko.md#seeds)에서는 같은 입력 포트 변경으로 세 시드 모두 높이별 밝기 차가 개선됐고 법선 에너지 거리는 악화됐다. [점수와 영상이 엇갈린 대조](../spatial-analysis/analysis-material.ko.md#appearance)도 함께 본다.

[Poly Haven 벤치마크](texture-analysis/proposal.ko.md#benchmark)에서는 동일한 초기 IR과 예산으로 **A 시각 비교, B 메트릭만 사용, C 메트릭과 마지막 시각 검증**을 시험한다. 독립 평가자가 세 결과를 같은 조건에서 채점한다. 시드·해상도·반복 경계에서 품질이 유지되는지, 원본보다 작은 IR로 재생되는지, 실제 토큰과 비용이 줄었는지 각각 확인한다. 프로파일별 90% 목표는 시각 판정과의 관계를 검증한 뒤 확정한다.

[Spatial Analysis 전체 분석](../spatial-analysis/analysis.ko.md) · [Spatial Analysis 검증 계획](../spatial-analysis/proposal.ko.md#benchmark) · [Texture Analysis 원문](texture-analysis/original.ko.txt) · [도메인 제안서](texture-analysis/proposal.ko.md) · [현재 엔진으로 실행하는 대조 실험](texture-analysis/probe.mjs) · [완료 조건과 실험 한도 제안](texture-analysis/proposal.ko.md#delivery)

## 23. 장기적인 가능성

AI는 기존 지식을 다른 문제에 적용하고, 여러 IR을 합성해 새 프로그램을 만들 수 있다. 반복 실험으로 기존 알고리즘의 한계를 확인하면 새로운 알고리즘을 작성할 수도 있다. 기존 기능으로 가능한 범위에서 시작하고 전용 지식 전이나 메타러닝 시스템은 미리 구축하지 않는다.

## 24. Non-Goals

본 제안의 범위를 명확히 하기 위해 다음 사항을 목표에서 제외한다.

- 엔진 자체의 인공지능 모델 개발
- LLM의 가중치 학습 및 파인튜닝
- 범용 머신러닝 프레임워크 구축
- 기존 Python 강화학습 시스템의 재작성
- 자동 프로그램 생성 시스템 구축
- 자동 휴리스틱 탐색 알고리즘 구현
- 학습 전용 모델 포맷 정의
- 학습 전용 런타임 구축
- AI 에이전트의 자체적인 추론 및 계획 기능 구현
- 엔진 내부의 자율적인 소스 코드 수정 및 배포

## 25. 구현 전 검토 지침

실제 구현에 앞서 다음 원칙에 따라 기존 코드베이스를 검토한다.

1. 기존 엔진만으로 AI 주도의 실험이 가능한지 확인한다.
2. 이미 존재하는 함수 및 인터페이스를 우선 활용한다.
3. 공통 공간 관측은 [Spatial Analysis](../spatial-analysis/proposal.ko.md#boundary)에, 채널과 물질의 해석은 도메인 프로파일에 둔다. 기존 통계·신호 처리·표본화·메트릭 기능을 먼저 재사용한다.
4. 실제 실험에서 발견된 역량 부족을 근거로 개선한다.
5. 개선된 기능은 Composable Learning뿐 아니라 일반적인 엔진 활용에서도 재사용할 수 있도록 한다.
6. 새로운 학습 알고리즘의 구현보다 AI의 접근성, 제어성, 관측성을 우선한다.
7. 기존 엔진의 헌법과 함수 합성 철학을 유지한다.

이 문서는 AI가 Everlight를 활용하는 방식에 관한 제안이다. 각 역량의 지원 수준과 추가 구현의 필요성은 실제 실험으로 확인한다. [첫 리뷰](review.ko.md)와 [CPU 검산](verification.ko.md)은 초안의 머티리얼 사례에 대해 확인한 범위를 기록한다.

## 26. 최종 비전

> AI reasons.
>
> IR represents knowledge.
>
> Everlight executes.
>
> Observation provides evidence.

AI는 문제를 이해하고 해결 방법을 생각한다. IR은 발견한 지식을 실행 가능한 프로그램으로 표현한다. Everlight는 프로그램을 실행하고 결과를 관측할 수 있게 한다. AI는 그 근거로 가설을 다시 검토하고 프로그램을 개선한다.

**Composable Learning**

*Reason. Compose. Execute. Observe. Refine.*

> AI가 자유롭게 실험하고, 지식을 발견하고, 발견한 지식을 실행 가능한 프로그램으로 표현할 수 있는 엔진을 만든다.
