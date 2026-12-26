# **Everlight Engine — 성공 판단 및 평가 벤치마킹 제안서**

*AI-Native Engine Evaluation Framework · v0.1*

## **1. 평가 목적**

Everlight의 성공은 엔진이 얼마나 많은 기능을 제공하는지가 아니라, **AI가 얼마나 높은 품질의 결과물을, 얼마나 빠르게, 얼마나 자유롭게 만들어낼 수 있는가**로 판단한다.

기존 게임 엔진의 벤치마크는 주로 FPS, 메모리 사용량, 렌더링 처리량, 물리 연산 성능 등을 평가한다. Everlight는 이러한 전통적인 성능 평가에 더해 AI의 구현 생산성, 표현력, 자율성, 탐색 능력까지 평가해야 한다.

궁극적으로 다음 세 가지 질문에 답할 수 있어야 한다.

- 동일한 AI가 Everlight를 사용하면 다른 엔진보다 더 뛰어난 결과물을 만들어낼 수 있는가?
- 동일한 품질의 결과물을 더 적은 시간과 비용으로 구현할 수 있는가?
- AI의 능력이 발전함에 따라 엔진을 통해 달성할 수 있는 품질의 상한도 함께 높아지는가?

## **2. 핵심 평가 체계**

## **Everlight Intelligence-to-Creation Benchmark**

지능을 실제 창작물로 전환하는 엔진의 역량 평가

**Quality**

결과물 품질

25%

**Expressiveness**

표현력

20%

**Velocity**

구현 생산성

15%

**Autonomy**

자율 구현 능력

15%

**Adaptability**

변경 및 확장 유연성

10%

**Discoverability**

엔진 탐색 능력

5%

**Performance**

런타임 성능

10%

초기 제안 가중치이며, 실제 평가 결과에 따라 조정한다.

7개 평가 영역을 독립적으로 측정한다. 종합 점수가 높더라도 특정 영역에서 치명적인 한계가 발견된다면 성공으로 판단하지 않는다.

예를 들어 구현 생산성이 아무리 높아도 AAA급 품질에 도달하지 못한다면 Everlight의 궁극적인 목표를 달성했다고 볼 수 없다.

## **3. 세부 평가 지표**

### **3.1 Quality — 결과물 품질**

AI가 만들어낸 결과물의 절대적인 완성도를 평가한다.

| 평가 항목                  | 측정 대상           |
| ---------------------- | --------------- |
| Visual Fidelity        | 그래픽의 시각적 완성도    |
| Art Direction          | 아트 스타일의 일관성     |
| Animation Quality      | 애니메이션의 자연스러움    |
| Interaction Quality    | 조작감과 상호작용 완성도   |
| Gameplay Depth         | 게임플레이의 깊이       |
| Environmental Detail   | 환경의 밀도와 디테일     |
| Audio Integration      | 사운드와 연출의 통합     |
| Functional Correctness | 요구사항 충족 및 정상 동작 |

그래픽 품질은 단순히 폴리곤 수나 텍스처 해상도로 판단하지 않는다. 최종적으로 사용자에게 전달되는 경험을 평가한다.

평가 방식은 다음 세 가지를 병행한다.

- 자동화된 기능 및 렌더링 검증
- 동일한 레퍼런스를 기준으로 한 멀티모달 AI 평가
- 엔진 정보를 공개하지 않는 인간 평가자의 블라인드 평가

AAA급 품질은 단일 점수로 증명하기 어렵기 때문에 실제 상용 게임의 특정 장면과 기능을 참조 기준으로 삼는다.

### **3.2 Expressiveness — 표현력**

AI가 기존에 준비되지 않은 요구사항을 얼마나 자연스럽게 구현할 수 있는지 평가한다.

| 지표                           | 측정 방법                   |
| ---------------------------- | ----------------------- |
| Requirement Coverage         | 전체 요구사항 중 구현 완료 비율      |
| Composition Coverage         | 기존 기능의 합성만으로 구현한 비율     |
| Engine Modification Rate     | 엔진 자체의 수정이 필요했던 요구사항 비율 |
| Custom Implementation Cost   | 신규 기능 구현에 소요된 비용        |
| Workaround Rate              | 비정상적인 우회 구현 비율          |
| Unsupported Requirement Rate | 구현 불가능한 요구사항 비율         |

핵심 지표는 다음과 같다.

\\[ C=\frac{N\_{\text{composition}}}{N\_{\text{requirements}}}\times100 \\]

합성 가능률(Composition Coverage)이 높을수록 기존 엔진의 역량을 활용하여 새로운 요구사항을 해결할 수 있다는 의미다.

단, 합성 가능률 100% 자체가 목표는 아니다. 필요한 경우 AI가 새로운 원자적 기능을 자연스럽게 추가할 수 있어야 한다.

### **3.3 Velocity — 구현 생산성**

| 지표                     | 의미                  |
| ---------------------- | ------------------- |
| Time to First Run      | 최초 실행 가능한 결과물까지의 시간 |
| Time to First Playable | 최초 플레이 가능한 상태까지의 시간 |
| Time to Target Quality | 목표 품질에 도달하기까지의 시간   |
| Token Consumption      | 전체 구현에 사용된 AI 토큰    |
| Tool Calls             | 도구 호출 횟수            |
| Iteration Count        | 목표 달성까지의 반복 횟수      |
| Build Latency          | 코드 변경 후 실행까지의 지연    |
| Feedback Latency       | 변경 결과를 확인하기까지의 시간   |

여기서 가장 중요한 것은 Time to Target Quality다.

단순히 빠르게 결과물을 만들어내는 것보다 동일한 품질에 얼마나 빠르게 도달하는지가 중요하다.

**시간 대비 결과물 품질**

벤치마크에서 기대하는 성장 곡선의 예시실측 데이터가 아닌 목표 개념도. 동일 품질에 도달하는 시간과 최종 품질의 상한을 모두 비교한다.

### **3.4 Autonomy — 자율 구현 능력**

| 지표                         | 측정 대상                |
| -------------------------- | -------------------- |
| Autonomous Completion Rate | 인간 개입 없이 완료한 작업 비율   |
| Human Intervention Count   | 인간의 직접적인 개입 횟수       |
| Self-Recovery Rate         | AI가 스스로 오류를 해결한 비율   |
| Self-Validation Rate       | AI가 자체적으로 결과를 검증한 비율 |
| Blocked Time               | 해결하지 못한 문제로 정체된 시간   |
| Repeated Failure Rate      | 동일한 오류의 반복 발생 비율     |

특히 오류 발생 자체를 부정적으로 평가하지 않는다.

오류를 발견하고, 원인을 분석하고, 수정하고, 재검증하는 과정까지 자율적으로 수행할 수 있다면 엔진은 AI에게 효과적인 피드백 환경을 제공하고 있는 것이다.

### **3.5 Adaptability — 변경 및 확장 유연성**

최초 구현 이후 요구사항이 변경되는 상황을 평가한다.

| 지표                     | 측정 대상                  |
| ---------------------- | ---------------------- |
| Change Completion Time | 변경 요구사항 구현 시간          |
| Change Amplification   | 변경에 영향을 받은 코드 및 선언의 범위 |
| Regression Rate        | 변경 이후 기존 기능의 실패 비율     |
| State Preservation     | 변경 과정에서 런타임 상태 보존 여부   |
| Reusability            | 기존 구현의 재사용 비율          |
| Architecture Rework    | 구조적 재설계 필요 여부          |

선언형과 함수 합성의 실제 가치가 가장 명확하게 드러나는 평가 영역이다.

처음부터 잘 만드는 능력뿐만 아니라, 이미 만들어진 것을 자유롭게 변경할 수 있는 능력을 검증한다.

### **3.6 Discoverability — 엔진 탐색 능력**

| 지표                        | 측정 대상               |
| ------------------------- | ------------------- |
| Capability Discovery Time | 필요한 엔진 기능을 찾는 시간    |
| Discovery Accuracy        | 올바른 API를 찾은 비율      |
| Context Consumption       | 탐색에 사용한 컨텍스트 크기     |
| API Hallucination Rate    | 존재하지 않는 API를 호출한 비율 |
| Source Exploration Cost   | 코드베이스 직접 탐색 비용      |
| First Attempt Success     | 최초 API 사용 성공률       |

Everlight에 대한 사전 지식이 없는 AI에게 엔진을 제공하고, API 조회 및 계층적 Skills만으로 작업을 완료할 수 있는지 검증한다.

### **3.7 Performance — 런타임 성능**

| 영역     | 측정 지표                       |
| ------ | --------------------------- |
| 렌더링    | FPS, GPU Frame Time, 1% Low |
| CPU    | Frame Time, 스레드 활용률         |
| 메모리    | RAM, VRAM, Allocation       |
| ECS    | Entity 및 Component 처리량      |
| 시뮬레이션  | Tick 처리량, 동시 실행 월드 수        |
| 실행 계획  | 컴파일 시간, 스케줄링 비용             |
| 병렬 처리  | 코어 증가에 따른 처리량 확장성           |
| 멀티 레이트 | 실행 주기별 비용 및 지연              |
| 스트리밍   | 로딩 시간, 프레임 지연               |
| 안정성    | 장시간 실행 시 메모리 증가, 오류율        |

선언형이라는 이유로 런타임 성능의 저하를 당연하게 받아들이지 않는다. 다만 최적화의 필요성은 실측을 통해 판단한다.

## **4. 벤치마크 워크로드 설계**

단순한 기술 데모 하나만으로는 엔진의 전체적인 역량을 평가할 수 없다. 서로 다른 창작 요구사항과 기술적 복잡성을 가진 표준 워크로드를 구성한다.

### **Level 1. Atomic Benchmark**

개별 기능의 정확성, 사용성, 성능을 평가한다.

| ID  | 벤치마크             | 주요 평가 대상                    |
| --- | ---------------- | --------------------------- |
| A01 | 엔티티 생성 및 제거      | ECS                         |
| A02 | 컴포넌트 동적 합성       | 선언형 구조                      |
| A03 | 대규모 데이터 필터링 및 집계 | Collection, Lazy Evaluation |
| A04 | 사용자 정의 어트리뷰트 연산  | GAS, 함수 합성                  |
| A05 | 입력 액션 및 축 매핑     | Input System                |
| A06 | 이벤트 기반 상태 변경     | Reactive Context            |
| A07 | 실행 계획의 병렬 처리     | Scheduler                   |
| A08 | 독립적인 월드 생성 및 실행  | Multi-world                 |
| A09 | 서로 다른 주기의 연산 실행  | Multi-rate Execution        |
| A10 | 신규 기능 탐색 및 사용    | API Discovery               |

Level 1은 엔진의 기본적인 정확성과 회귀 테스트를 담당한다.

### **Level 2. System Benchmark**

여러 기능을 합성하여 하나의 완성된 시스템을 구현한다.

| ID  | 벤치마크           | 주요 평가 대상                         |
| --- | -------------- | -------------------------------- |
| S01 | 인벤토리 및 장비 시스템  | 데이터 모델링                          |
| S02 | 버프 및 디버프 시스템   | GAS, 시간 제어                       |
| S03 | 퀘스트 및 업적 시스템   | 조건, 이벤트, 메트릭                     |
| S04 | 절차적 지형 생성      | PCG, Collection                  |
| S05 | 실시간 전투 시스템     | 물리, 애니메이션, GAS                   |
| S06 | 동적 날씨 및 환경 변화  | 렌더링, 반응형 상태                      |
| S07 | NPC 행동 및 의사결정  | 상태, 조건, 실행 계획                    |
| S08 | 멀티플레이 동기화      | 네트워킹                             |
| S09 | 대규모 에이전트 시뮬레이션 | ECS, 병렬 실행                       |
| S10 | 런타임 월드 및 규칙 변경 | Multi-world, Progressive Editing |

Level 2에서는 시스템 구현 과정에서 엔진 수정이 얼마나 발생하는지를 중점적으로 관찰한다.

### **Level 3. Experience Benchmark**

실제 게임이나 시네마틱에 가까운 결과물을 구현한다.

[Extremely Powerful Capybaras Review - Niche Gamer](https://images.openai.com/static-rsc-4/TcDJUWTw0LhDKQL9Qop0Mb4h3pXtQbNgPBhd-xGTAO27Gu3G4EFMqNR3dOzapQFV59Ng7okm261aYG-Hr5ZYjGy_KuBxzRTfMUkJebiSs91fcL0oZwSE59Vv6eCa6sJatcWp55ZixxJqUt48-ss3sKWNONd_KgWUhqo1DA85H0o?purpose=inline)

**E01. Auto Battle**

동물 캐릭터 기반 자동 전투 게임. 유닛, 스펠, 카드 선택, 성장 시스템을 포함한다.

평가: 게임플레이 합성, GAS, 밸런싱, 반복 구현

[Scenario | The Creative AI Infrastructure](https://images.openai.com/static-rsc-4/J6qOIv59vAvvgaWp6DEJuOfT2RpoS7A7rhbUR_zrgZlEU6OOAzoJNaOKHhytBGmUVvpuXfGgW3w6_1lAIjsvAA1pXIvm320jH4cF6fmCeiI-wIcR59YmcSAOmnnbBZmH4JKZZuHjsH0MYrPVYOcyXR1tOWxiDsRzao5f4exBmP0?purpose=inline)

**E02. Megastructure Exploration**

광활한 외계 행성과 거대 구조물을 탐험하는 3D 월드.

평가: 대규모 월드, 스트리밍, PBR, 환경 렌더링

[5Dim | Online multiplayer space strategy game](https://images.openai.com/static-rsc-4/Y7UiovB3kFJfrZ2ldaE75pMHsvUzXPzjxZCeNmSCTcpP_G_bm4T8Jd_hSbbyHaugYDxiUX7pjylsRhTJFtW7K83LhNA1rqhVuVfcAZ7mCYPKQVLx9eOLWM8Ao1x5IhixT1Kca2CbecB3czKf-CuNuPRgDQi2-Nx1PP7TdOdLqLc?purpose=inline)

**E03. Space War Cinematic**

대규모 우주 함대 전투를 실시간으로 연출하는 시네마틱.

평가: VFX, 조명, 카메라, 타임라인, GPU 처리

[Art of Destruction on Steam](https://images.openai.com/static-rsc-4/XKvkKLb6RTfxOvXJGYh7TozKkdM7ByywV0bNpiVBpbSpirXtITcx208zDIpnwThKQ_s4wAc6Dmyi_6uCq3lK-EhuUsIGfBYBag7gbqHlXVsVde-x7qsiBepVvu4pIX7SK_keKlUjpNCz2akRu-rRd9UbeubdHD9rZ7KWtuOhJ8I?purpose=inline)

**E04. Destruction Sandbox**

건축물의 물리적 파괴와 환경 상호작용을 구현한 샌드박스.

평가: 물리, 동적 지오메트리, 상태 변경

[Mix of Civilization and Cities Skylines in New City Builder. In Memoriapolis, We’ll Guide Our City Through 2,500 Years of History - gamepressure.com](https://images.openai.com/static-rsc-4/UVKaspDgaL3rR-U_MQdBCFZr-0_YOr530jCvcTFup_9Rmo16uAUn3x6pbfhEExsuhgwEDphLjg42yn0tx1zB-GB7RloEAcFSzRVjRzhNnesQ9xcxPI0dxnu6-U2WBYNUGobR2snlTCagCgDJQg0i6lM5tXZCWfe4Pe57XOtpjQE?purpose=inline)

**E05. Living World**

수천 개의 독립적인 에이전트가 활동하는 시뮬레이션 월드.

평가: ECS, 스케줄링, 멀티 레이트, 관측성

기존에 Everlight를 활용하여 구현하고자 했던 게임과 시네마틱 아이디어들을 표준 벤치마크로 활용할 수 있다. 단순한 데모가 엔진의 발전을 측정하는 지속적인 평가 자산이 되는 것이다.

### **Level 4. Unseen Benchmark**

가장 중요한 벤치마크다.

엔진 개발 과정에서 사전에 고려하지 않았던 새로운 요구사항을 AI에게 제공한다.

예를 들어 다음과 같은 복합적인 요구사항이다.

> 서로 다른 시간의 흐름을 가진 세 개의 월드가 존재한다. 한 월드에서 발생한 물리적 사건은 다른 월드의 환경과 생태계에 영향을 미친다. 플레이어는 실시간으로 월드를 이동하며 각 월드의 규칙을 변경할 수 있다.

이러한 요구사항을 위해 전용 시스템을 미리 구현하지 않는다.

AI가 기존 엔진의 기능을 발견하고 합성하여 해결하거나, 필요한 최소한의 기능만 확장하도록 한다.

이미 준비된 데모를 잘 구현하는 엔진과 새로운 상상을 잘 구현하는 엔진을 구분하기 위한 평가다.

## **5. 핵심 실험 — 엔진 간 비교**

### **5.1 비교 대상**

| 엔진            | 비교 목적            |
| ------------- | ---------------- |
| Unreal Engine | AAA급 품질 및 고급 시스템 |
| Unity         | 범용적인 게임 개발 생산성   |
| Godot         | 경량 엔진 및 개발 접근성   |
| Three.js      | 웹 기반 3D 구현 생산성   |
| Everlight     | AI 네이티브 설계의 효과   |

모든 엔진이 동일한 기능과 목적을 가지고 있지는 않으므로, 각 워크로드의 비교 가능 범위를 명시한다.

### **5.2 통제 변수**

엔진 자체의 효과를 측정하기 위해 다음 조건을 통제한다.

| 통제 변수 | 조건                 |
| ----- | ------------------ |
| AI 모델 | 동일 모델 및 추론 설정      |
| 프롬프트  | 동일한 요구사항           |
| 실행 환경 | 동일한 하드웨어 또는 동등한 환경 |
| 에셋    | 동일한 원본 에셋          |
| 시간 예산 | 동일한 최대 구현 시간       |
| 토큰 예산 | 동일한 최대 사용량         |
| 도구 접근 | 각 엔진의 공식 도구 허용     |
| 인간 개입 | 동일한 개입 정책          |
| 초기 상태 | 신규 프로젝트 또는 동등한 템플릿 |
| 평가 기준 | 사전에 정의된 동일한 성공 조건  |

각 실험은 독립적인 세션에서 반복 수행한다. 성공률, 중앙값, 편차, 실패 사례를 함께 기록한다.

### **5.3 비교 결과 매트릭스**

아래는 실제 측정값이 아닌, 결과 보고서의 형태를 보여주기 위한 가상 데이터다.

### **Engine Capability Profile**

비교 엔진 A

비교 엔진 B

Everlight 목표

가상의 역량 프로파일. 실제 엔진의 성능이나 우열을 나타내지 않는다.

## **6. 핵심 실험 — AI 모델 발전에 따른 확장성**

Everlight가 특정 AI 모델에만 최적화되어 있는지, 더 뛰어난 AI의 능력을 실제 결과물로 전환할 수 있는지 검증한다.

동일한 엔진 버전과 동일한 요구사항을 유지하면서 AI 모델의 역량만 변경한다.

**Intelligence Scaling Benchmark**

AI의 역량 증가에 따른 결과물 품질의 변화 — 가설실측 결과가 아닌 검증 대상 가설이다.

AI의 역량이 향상되어도 엔진의 제약 때문에 결과물 품질이 더 이상 높아지지 않는다면, 엔진이 병목이 되고 있다는 의미다.

이를 Intelligence Scaling Efficiency라고 정의할 수 있다.

\\[ ISE=\frac{\Delta Q}{\Delta I} \\]

- \\(Q\\): 결과물 품질 점수
- \\(I\\): 독립적인 AI 역량 평가 점수

다만 AI 역량은 단일 숫자로 완전히 표현하기 어렵다. 따라서 이 지표는 모델 간 상대적인 변화 추세를 파악하는 보조 지표로 사용한다.

## **7. 핵심 실험 — 요구사항 변경 스트레스 테스트**

게임 개발에서는 최초 구현보다 지속적인 변경이 더 많은 비용을 발생시키기도 한다.

따라서 하나의 게임을 완성한 뒤 단계적으로 요구사항을 변경한다.

1. **Initial Implementation**

   캐릭터가 적을 자동으로 공격하는 전투 게임을 구현한다.
2. **Rule Change**

   공격 대상과 피해량 계산 공식을 사용자 정의 방식으로 변경한다.
3. **System Expansion**

   속성 상성, 보호막, 반사 피해, 연쇄 공격을 추가한다.
4. **Architecture Change**

   하나의 전투 월드를 여러 개의 독립적인 전투 월드로 확장한다.
5. **Execution Change**

   물리, AI, 전투, 렌더링의 실행 주기를 독립적으로 변경한다.
6. **Runtime Mutation**

   실행 중에 게임 규칙과 캐릭터 능력을 변경한다.
7. **Unanticipated Requirement**

   이전 전투의 결과가 다른 월드의 전투 규칙에 영향을 주도록 변경한다.

각 단계에서 구현 시간, 기존 코드 수정 범위, 엔진 수정 여부, 회귀 오류, 토큰 사용량을 측정한다.

**요구사항 복잡도 증가에 따른 변경 비용**

목표는 요구사항이 복잡해져도 변경 비용이 급격하게 증가하지 않는 구조다.

## **8. 핵심 실험 — 구현 병목 분석**

Everlight의 목적을 고려하면 성공률만큼이나 중요한 것이 **AI가 어디에서 막히는가**이다.

실패하거나 정체된 모든 작업을 분류한다.

| 병목 유형             | 원인                   | 개선 대상                 |
| ----------------- | -------------------- | --------------------- |
| Discovery Block   | 필요한 기능을 찾지 못함        | API Discovery         |
| Knowledge Block   | 사용 방법을 이해하지 못함       | Skills, Documentation |
| Expression Block  | 요구사항을 표현할 수 없음       | 함수 및 선언 구조            |
| Composition Block | 기능 간 합성이 불가능함        | 인터페이스 계약              |
| Execution Block   | 실행 계획이 정상적으로 동작하지 않음 | Runtime               |
| Feedback Block    | 결과 또는 오류를 확인할 수 없음   | Observability         |
| Performance Block | 성능 한계로 요구사항 달성 불가    | 최적화                   |
| Quality Block     | 목표 품질에 도달할 수 없음      | 렌더링 및 시스템             |
| Model Block       | AI 자체의 추론 및 구현 실패    | 모델 역량                 |
| Environment Block | 외부 도구, 권한, 환경 문제     | 개발 환경                 |

이를 기반으로 Engine Friction Rate라는 지표를 도입한다.

\\[ EFR=\frac{T\_{\text{engine-related blockage}}}{T\_{\text{total}}}\times100 \\]

전체 구현 시간 중 엔진 자체의 문제로 소비한 시간의 비율이다.

### **AI 작업 시간 구성 예시**

가상의 100분 구현 세션

35%

30%

15%

20%

창작 및 설계

**35분**

정상적인 구현

**30분**

실험 및 검증

**15분**

엔진으로 인한 정체

**20분**

Engine Friction Rate

# **20%**

이 지표는 엔진의 다음 개발 우선순위를 결정하는 데 직접적으로 활용할 수 있다.

실제 게임을 구현하는 AI가 API 탐색에서 가장 많은 시간을 소비한다면 API Discovery를 개선하고, 표현력에서 막힌다면 합성 구조를 개선하는 것이다.

## **9. 아키텍처 효과 검증 — Ablation Test**

지금까지 도입한 아키텍처가 실제로 가치가 있는지도 검증해야 한다.

특정 기능을 활성화하거나 비활성화한 상태에서 동일한 작업을 수행한다.

| 실험   | 비교 조건                        | 검증 목적       |
| ---- | ---------------------------- | ----------- |
| AB01 | API Discovery ON/OFF         | 탐색 비용 감소    |
| AB02 | 계층적 Skills ON/OFF            | 컨텍스트 효율성    |
| AB03 | 함수 합성 / 직접 구현                | 표현력 및 생산성   |
| AB04 | Lazy Plan / Eager Execution  | 분석 및 최적화 효과 |
| AB05 | Multi-world / 단일 월드          | 병렬 실험 능력    |
| AB06 | Observability ON/OFF         | 자율적인 오류 해결  |
| AB07 | Multi-rate / Single-rate     | 실행 효율성      |
| AB08 | Progressive Editing / 전체 재실행 | 반복 구현 속도    |
| AB09 | 자동 병렬화 ON/OFF                | 런타임 확장성     |

이러한 실험은 기존에 설계한 기능을 무조건 유지하는 것이 아니라, 실제로 효과가 있는지를 판단하기 위한 것이다.

아키텍처의 철학이 훌륭하더라도 실질적인 효과가 없거나 오히려 복잡성을 증가시킨다면 개선하거나 제거할 수 있어야 한다.

## **10. 종합 점수 산정**

각 평가 영역을 0\~100점으로 정규화하고 가중치를 적용한다.

\\[ \begin{aligned} EBS={}&0.25Q+0.20E+0.15V\\\ &+0.15A+0.10F+0.05D+0.10P \end{aligned} \\]

- Q: Quality
- E: Expressiveness
- V: Velocity
- A: Autonomy
- F: Adaptability
- D: Discoverability
- P: Performance

### **Everlight Benchmark Score Simulator**

평가 점수를 변경하여 종합 점수와 최소 통과 조건을 확인할 수 있다.

종합 점수

# **82.8**

/ 100

최소 기준 충족

Quality

25%

80

Expressiveness

20%

85

Velocity

15%

85

Autonomy

15%

80

Adaptability

10%

85

Discoverability

5%

90

Performance

10%

80

최소 기준: Quality 80점 이상, Performance 70점 이상, 모든 영역 60점 이상. 실제 AAA급 품질 인증을 의미하지 않는다.초기값으로 재설정

단, 원시 측정값을 점수로 변환하는 정규화 규칙은 벤치마크 실행 전에 정의하고 고정해야 한다. 결과를 확인한 이후에 평가 기준을 변경해서는 안 된다.

## **11. 목표 성공 기준**

다음 수치는 실측 결과가 아닌 초기 연구 목표다. 최초 베이스라인을 확보한 이후 현실적인 목표로 조정한다.

| 핵심 지표                | 1차 목표      | 장기 목표          |
| -------------------- | ---------- | -------------- |
| 요구사항 구현 성공률          | 80%        | 95% 이상         |
| 기존 기능 합성 가능률         | 70%        | 90% 이상         |
| 엔진 수정 필요율            | 20% 이하     | 5% 이하          |
| 자율 구현 완료율            | 70%        | 95% 이상         |
| API 탐색 정확도           | 90%        | 98% 이상         |
| 자체 오류 해결률            | 70%        | 90% 이상         |
| Engine Friction Rate | 20% 이하     | 5% 이하          |
| 동일 품질 구현 시간          | 비교군의 70%   | 비교군의 20% 이하    |
| 동일 품질 토큰 사용량         | 비교군의 80%   | 비교군의 30% 이하    |
| 요구사항 변경 비용           | 비교군의 70%   | 비교군의 30% 이하    |
| 결과물 품질               | 목표 레퍼런스 접근 | 목표 레퍼런스와 동등 이상 |

장기적으로 동일한 품질을 기존 엔진 대비 5배 빠르게 구현하는 것을 도전적인 연구 목표로 설정할 수 있다.

다만 속도 향상을 위해 품질 기준을 낮추는 것은 허용하지 않는다.

## **12. 벤치마크 자동화 아키텍처**

벤치마크 자체도 선언형으로 정의하는 것이 Everlight의 방향과 일치한다.

**Benchmark Definition**

요구사항 · 제약 조건 · 성공 기준 · 예산

**Benchmark Orchestrator**

실험 통제 · 실행 환경 · 반복 실행

AI Agent A

독립 세션

AI Agent B

독립 세션

AI Agent C

독립 세션

Everlight

Comparison Engines

### **Evidence Collection**

Execution Trace

Runtime Metrics

Token Usage

Source Diff

Rendered Output

Test Results

**Evaluation & Regression Analysis**

정량 평가 · 품질 평가 · 병목 분석 · 버전 비교

Everlight에 계획 중인 관측성 시스템을 활용하면 엔진 내부의 실행 정보와 AI의 구현 과정을 함께 분석할 수 있다.

### **벤치마크 선언 예시**

다음 코드는 실제 API가 아닌 제안하는 인터페이스의 예시다.

```typescript
const suite = benchmark.define(
  benchmark.scenario("auto-battle",
    requirement.from("auto-battle.md"),

    environment.cleanProject(),
    environment.fixedHardware(),

    budget.time(minutes(60)),
    budget.tokens(500_000),

    policy.noHumanIntervention(),

    evaluate.functionalCorrectness(),
    evaluate.visualQuality(),
    evaluate.compositionCoverage(),
    evaluate.engineFriction(),
    evaluate.runtimePerformance(),

    benchmark.repeat(5)
  )
);
```

실행 환경과 평가 기준을 선언하고, 실제 실행은 별도로 수행한다.

```typescript
const plan = benchmark.compile(suite);

const result = await benchmark.run(plan, {
  engine: "everlight",
  model: selectedModel
});
```

벤치마크 정의와 실행 계획을 분리한다면 동일한 시나리오를 다른 엔진, 모델, 하드웨어에서 반복 실행하기도 용이해진다.

## **13. 실험 결과 저장**

벤치마크 결과는 단순한 종합 점수로만 저장하지 않는다.

| 저장 항목               | 목적         |
| ------------------- | ---------- |
| Engine Version      | 엔진 버전별 비교  |
| Model Version       | AI 모델별 비교  |
| Benchmark Version   | 요구사항 변경 추적 |
| Environment         | 실행 환경 재현   |
| Prompt & Context    | AI 입력 재현   |
| Tool Trace          | 구현 과정 분석   |
| Source Diff         | 변경 범위 분석   |
| Runtime Metrics     | 성능 분석      |
| Screenshots & Video | 결과물 품질 비교  |
| Failure Records     | 실패 유형 분석   |
| Evaluation Results  | 점수 산정 근거   |
| Cost Records        | 구현 비용 분석   |

실험 결과를 지속적으로 축적하면 Everlight의 아키텍처 변경이 AI의 구현 능력에 어떤 영향을 미쳤는지 확인할 수 있다.

## **14. 지속적인 발전 추적**

엔진 버전이 올라갈 때마다 동일한 벤치마크를 실행한다.

### **Engine Evolution Dashboard**

버전별 목표 변화 예시 — 가상 데이터

결과물 품질구현 생산성자율성표현력

0255075100v0.1v0.2v0.3v0.4v0.5v1.0

### **Engine Friction Rate**

0%25%50%75%100%v0.1v0.2v0.3v0.4v0.5v1.0

이러한 평가 체계를 기반으로 하면 다음 버전에서 어떤 기능을 구현해야 하는지 단순한 직관이 아니라 실험 결과에 근거하여 결정할 수 있다.

## **15. 벤치마크 구현 로드맵**

| 단계 | 핵심 목표     | 구현 내용                          |
| -- | --------- | ------------------------------ |
| P0 | 측정 기반 확보  | 실행 시간, 토큰, 도구 호출, 오류 기록        |
| P0 | 표준 시나리오   | Atomic 및 System Benchmark      |
| P1 | 자율성 평가    | 인간 개입, 오류 해결, 실패 분류            |
| P1 | 표현력 평가    | 합성률, 엔진 수정률, 변경 비용             |
| P1 | 품질 평가     | 스크린샷, 영상, 기능 검증                |
| P2 | 반복 실험 자동화 | 독립 실행 환경, 결과 저장                |
| P2 | 아키텍처 검증   | Ablation Test                  |
| P3 | 엔진 간 비교   | Unreal, Unity, Godot 등         |
| P3 | 미지의 요구사항  | Unseen Benchmark               |
| P4 | AI 역량 확장성 | Intelligence Scaling Benchmark |
| P4 | 지속적인 개선   | 자동 회귀 검증 및 병목 분석               |

모든 평가 시스템을 한 번에 구축할 필요는 없다. 초기에는 실제 게임 구현 과정에서 발생하는 마찰을 기록하는 것만으로도 충분히 가치 있는 데이터를 확보할 수 있다.

## **16. 최우선 핵심 지표 — One Thing**

만약 단 하나의 벤치마크에 먼저 집중해야 한다면, 다음 지표를 제안한다.

**Autonomous Time to Target Quality (ATTQ)**

*인간의 개입 없이 사전에 정의된 목표 품질에 도달하기까지 소요된 시간.*

이 지표는 다음 요소들의 영향을 종합적으로 받는다.

- 엔진 기능을 발견하는 능력
- 요구사항을 표현하는 능력
- 기능을 합성하는 능력
- 실제 구현 생산성
- 오류를 해결하는 능력
- 결과물을 검증하는 능력
- 최종 결과물의 품질

### **Autonomous Time to Target Quality**

가상의 실험 결과 예시 · 동일한 품질 기준

비교 엔진 A

240분

비교 엔진 B

180분

Everlight

45분

비교 엔진 A 대비

# **5.33×**

빠른 목표 품질 도달

구현 시간 감소

# **81.25%**

목표 품질에 도달하지 못한 실험은 실패로 기록하고, 완료한 실험의 시간만 따로 비교하여 성공률이 낮은 엔진이 유리해지는 오류를 방지한다.

ATTQ를 주 지표로 삼고, Engine Friction Rate를 원인 분석 지표로 활용하는 것이 가장 효과적이라고 생각한다.

## **17. 최종 성공의 정의**

Everlight의 성공은 다음 네 가지 조건을 동시에 달성하는 것이다.

| 성공 조건           | 의미                        |
| --------------- | ------------------------- |
| Higher Ceiling  | 더 높은 품질에 도달할 수 있다.        |
| Lower Friction  | 구현 과정에서 기술적인 막힘이 적다.      |
| Faster Creation | 동일한 품질을 더 빠르게 구현한다.       |
| Greater Freedom | 새로운 요구사항을 자유롭게 표현하고 변경한다. |

**Everlight는 AI가 얼마나 많은 코드를 작성했는지가 아니라, AI의 지능이 얼마나 효과적으로 창작물로 전환되었는지를 평가하는 엔진이어야 한다.**

이번 제안서는 현재 코드베이스의 실측 결과가 아닌 목표 기반 평가 설계안이다. 평가 가중치, 목표 수치, 비교 엔진, 워크로드는 초기 제안으로 설정했다. 실제 벤치마크를 수행하면서 검증하고 조정해야 한다.

특히 최초 작업으로는 벤치마크 프레임워크 전체를 구현하기보다 기존 Everlight 데모 하나를 선정하여 ATTQ와 Engine Friction Rate의 베이스라인을 확보하는 것을 권장한다. 이것만으로도 이후 엔진 개발 방향을 판단할 수 있는 실증적인 기준점이 생긴다.