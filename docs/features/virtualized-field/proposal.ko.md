# Virtualized Field System

*Everlight Foundation Architecture Proposal*

2027-01-01 · **아키텍처 개정 제안** · [피처 개요](README.md) · [결정 이력](../../records/history.ko.md#virtualized-field) · [첨부 원문](original.ko.txt) · [첫 리뷰](review.ko.md) · [검산과 재현](verification.ko.md)

**가상화된 필드를 기반으로 Radiance, Matter, Particle, Physics, Cloud와 Volumetric Field를 발전시킨다.** 여섯 도메인은 같은 세계의 상태를 서로 다른 위치·방향·시간 범위에서 읽는다. 그 상태를 변경할 권한과 변화 법칙은 해당 도메인에 둔다.

[여섯 도메인의 역할](#domains) · [공통 규칙](#shared) · [표현과 상태 변경](#s10) · [실행과 시간](#s12) · [P0~P4](#s27) · [검증 입력과 기대값](#acceptance)

먼지가 햇빛을 가리는 정도를 구할 때는 광선이 끝나는 지점까지의 소광계수가 필요하다. 그 먼지가 얼마나 가라앉았는지 구할 때는 지면으로 옮긴 질량과 위치가 필요하다. 같은 먼지를 두 방식으로 읽어도 질량은 한 번만 센다. 이 구분을 P0에서 정하고 안개와 모래로 먼저 검증한다.

> 원문의 31개 장과 참고 링크를 유지하고, 현행 엔진 검토를 반영해 책임 분담과 개발 순서를 개정했다. 아래의 도메인 연결과 검증 기준은 앞으로 만들 기능을 설명한다. 현재 동작을 확인한 범위는 [기존 구현 대조표](review.ko.md#inventory)와 [검산 기록](verification.ko.md)에 있다.

| 항목     | 내용                                                         |
| ------ | ---------------------------------------------------------- |
| 시스템 명칭 | Virtualized Field System                                   |
| 분류     | Foundation Architecture                                    |
| 대상 엔진  | Everlight / Horizon                                        |
| 첫 범위 | P0에서 원본의 소유권, 읽기 조건, 변경 권한과 보존 의무를 정의 |
| 설계 철학  | Declarative, Composable, Semantic, Virtualized             |
| 장기 적용 대상 | Radiance · Matter · Particle · Physics · Cloud · Volumetric Field |
| 연계 분야 | VFX · Fluid · Atmosphere · Terrain · 생태계 |
| 실행 환경  | Realtime / Offline                                         |
| 문서 상태  | Architecture Proposal                                      |

<a id="s1"></a>

## 1. 제안 배경

기존 게임 엔진은 세계를 구성하는 다양한 현상을 각각 독립적인 도메인 시스템으로 구현한다.

지형은 Terrain System으로, 입자는 Particle System으로, 유체는 Fluid Simulation으로, 안개와 구름은 Volumetric System으로, 빛은 Lighting System으로 처리한다.

이러한 구분은 각 도메인의 특수한 문제를 해결하는 데 효과적이지만, 서로 다른 현상들이 공유하는 본질적인 특성과 연산을 재사용하기 어렵게 만든다.

예를 들어 사람이 모래 위를 걸을 때 발생하는 현상은 기존 엔진에서 다음과 같이 분리된다.

| 현상          | 기존 처리 방식             |
| ----------- | -------------------- |
| 지표면의 모래     | Terrain Material     |
| 발자국         | Decal / Displacement |
| 흩어지는 모래     | Particle System      |
| 공중에 떠다니는 먼지 | Volumetric VFX       |
| 바람에 의한 이동   | Wind Simulation      |
| 모래의 퇴적      | Terrain Modification |

그러나 이들은 본질적으로 동일한 물질이 외력과 환경에 의해 이동하고 분포를 변화시키는 과정이다.

이와 같은 문제는 모래뿐 아니라 유체, 눈, 구름, 안개, 빛, 열, 에너지, 식생 및 다양한 VFX에서도 동일하게 발생한다.

본 제안은 이러한 현상들을 표현하는 공통적인 최상위 추상화로서 **Virtualized Field System**을 도입하는 것을 목표로 한다.

<a id="s2"></a>

## 2. 시스템의 정의

Virtualized Field System은 공간과 시간에 존재하는 상태 및 분포를 선언하고, 그 변화와 상호작용을 정의하며, 필요한 정밀도와 표현 방식으로 구체화하는 기반 시스템이다.

핵심은 Field의 의미가 실제 자료구조, 계산 방식, 저장 위치, 해상도, 표현 방식에 종속되지 않는다는 것이다.

| 구성 | 내용 |
| --- | --- |
| Virtualized Field | Domain · State · Distribution · Evolution · Coupling |
| 대상 | Matter(물질) · Radiance(빛) · Fluid(유체) · Atmosphere(대기) · Force(힘) · Thermal(열) · Acoustic(음향) · Population(군집) · Information(정보) |
| Field Composition & Execution | 합성 · 변화 · 상호작용 · 가상화 |
| Virtualized Representation | Discrete · Continuous · Statistical · Spectral · Analytical |
| 사용 목적 | Simulation · Observation |

Virtualized Field는 특정 렌더링 기술이나 물리 Solver를 의미하지 않는다.

다양한 현상을 정의하고 합성하며, 적합한 실행 모델과 표현 모델을 선택할 수 있는 공통적인 아키텍처를 의미한다.

<a id="s3"></a>

## 3. 설계 헌법

저장소의 [설계 헌법](../../../rules/constitution/README.md) 제14장과 제15장에 따라 다음 원칙을 이 피처에 적용한다.

**제1조. 존재의 표현은 개별 객체로 제한되지 않는다.**

세계의 상태는 Entity, Collection, 연속적인 Field, 확률분포 또는 이들의 조합으로 표현할 수 있어야 한다.

**제2조. 의미와 실체를 분리한다.**

Field의 의미론적 정의는 메모리 구조, 저장소, 계산 장치 및 렌더링 방식으로부터 독립적이어야 한다.

**제3조. 통계와 확률분포는 일급 구성 요소다.**

통계적 표현은 단순한 최적화 기법이 아니라 세계를 정의하는 본질적인 수단으로 취급한다.

**제4조. 현상은 규칙의 합성으로 구성한다.**

특정 물질이나 자연현상을 하드코딩하기보다 특성, 변화 법칙, 상호작용의 합성으로 정의한다.

**제5조. 해상도는 고정되지 않는다.**

공간적 해상도, 시간적 해상도, 상태의 정밀도 및 표현의 정밀도는 독립적으로 제어할 수 있어야 한다.

**제6조. 관측과 시뮬레이션을 분리한다.**

렌더링을 위해 모든 시뮬레이션 상태를 개별적으로 표현할 필요는 없으며, 시뮬레이션 또한 화면의 프레임에 종속되지 않는다.

**제7조. 현실의 물리 법칙을 강제하지 않는다.**

현실적인 물리 현상뿐 아니라 사용자 정의 물리 법칙, 초현실적 현상 및 예술적 표현을 지원해야 한다.

**제8조. 품질의 상한선을 리얼타임 성능으로 제한하지 않는다.**

오프라인 렌더링과 고정밀 시뮬레이션을 통해 표현 품질의 상한선을 확보하고, 리얼타임 실행에서는 가상화와 적응형 계산을 활용한다.

**제9조. 표현의 가상화가 세계의 연속성을 훼손해서는 안 된다.**

표현 전환으로 인해 중요한 물리적 상태, 개체의 정체성, 인과관계 및 보존되어야 하는 물리량이 소실되어서는 안 된다.

**제10조. 공통 추상화와 도메인 특수화를 구분한다.**

공통으로 선언할 것은 값의 의미, 관측·변환 조건, 의존성과 효과다. 접촉, 수송, 응결과 광수송을 푸는 방법은 각 도메인이 선택한다.

<a id="s4"></a>

## 4. Everlight Foundation Architecture 내의 위치

Entity는 개별 존재와 정체성을, Collection은 집합과 관계를, Field는 정의역에 걸친 상태와 분포를 기술한다. 같은 모래를 개별 알갱이, 입자의 집합, 지역별 질량 밀도로 질의할 수 있다. 이 세 관점이 각각 원본을 복제해 소유할 필요는 없다.

기존 Everlight의 선언형 IR, 함수 합성, Lazy Evaluation, Collection, Multi-world, Multi-rate, Virtualized Representation과 상호 보완적인 관계를 형성한다.

| 계층 | 구성 |
| --- | --- |
| Application & Domain Systems | VFX · Terrain · Fluid · Cloud · Weather · Matter · Radiance · Physics · Destruction · Vegetation · Acoustics · Generative Art |
| Foundation Architecture | Entity · Collection · Virtualized Field · Multi-world · Multi-rate · Virtualized Representation |
| Declarative Execution Core | IR · Function Composition · Lazy Evaluation · Execution Planner |
| 실행 | CPU Runtime · GPU Runtime |
| 렌더링 | Realtime Renderer · Offline Renderer |

### 4.1 기존 시스템과의 관계

| 시스템                        | 역할            | Virtualized Field와의 관계    |
| -------------------------- | ------------- | ------------------------- |
| Entity                     | 개별 존재와 정체성    | Field의 원천, 관측자, 상호작용 대상   |
| Collection                 | 데이터의 집합       | 명시적으로 구체화된 Field 데이터 관리   |
| IR                         | 의미와 실행 의도     | Field 정의 및 연산 그래프 표현      |
| Lazy Evaluation            | 지연 평가         | 필요한 영역과 상태만 계산            |
| Multi-world                | 독립적인 세계       | 서로 다른 Field 및 물리 법칙 구성    |
| Multi-rate                 | 독립적인 실행 주기    | 현상별 시뮬레이션 주기 관리           |
| Virtualized Representation | 표현 방식의 가상화    | Field의 관측 및 표현 전략         |
| Virtualized Matter         | 물질의 다중 스케일 표현 | Matter 도메인으로 특수화          |
| Virtualized Radiance       | 빛과 복사 에너지     | Radiance 도메인으로 특수화        |
| Procedural Modeling        | 절차적 형상 생성     | Field 기반 형상 및 공간 분포 생성    |
| Physics                    | 물리적 상호작용      | Field와 Entity 간 힘 및 상태 전달 |
| Render Graph               | 렌더링 실행 의존성    | Field 샘플링 및 표현 결과 렌더링     |

기존 [Virtualized Radiance](#radiance)와 [Virtualized Multi-scale Matter](#s15)의 설계에서 공통으로 필요한 규칙을 추린다. 기존 공개 선언과 데이터의 의미를 유지하면서 연결 가능한 부분부터 적용한다. 검토에 사용한 [인접 피처의 설계 자료](review.ko.md#related)와 현재 구현의 범위를 구분한다.

<a id="domains"></a>

### 4.2 여섯 도메인이 공유하는 것과 각자 결정하는 것

| 도메인 | 공통 필드로 묻는 질문 | 도메인이 결정하는 규칙 | 첫 검증 |
| --- | --- | --- | --- |
| [Radiance · 복사휘도](#radiance) | 어느 시각, 위치, 방향, 파장 범위에서 얼마의 빛이 오는가 | 광원, 차폐, 반사·방출·산란 경로와 적분 | 원경 평균이 같은 두 광원 배치에서 특정 반사 방향의 차이를 보존한다. |
| [Matter · 물질](#s15) | 이 구역에 어떤 물질이 얼마만큼 있고 어디로 이동했는가 | 원천별 귀속, 상변화, 다짐, 침식, 퇴적과 이력 | 지표에서 빠진 만큼만 공중에 들어가고 재퇴적 후에도 위치와 성분이 맞는다. |
| [Particle · 입자](#particles) | 어떤 위치와 속도 분포를 몇 개의 표본으로 나타낼 것인가 | 생성과 소멸, 표본 키, 가중치, 개체 이력과 물질 소유권의 위임 여부 | 표시 표본 수를 바꿔도 질량이 늘지 않고, 식별이 필요한 충돌 이력은 유지된다. |
| [Physics · 물리](#physics) | 어느 위치에서 어떤 힘이 작용했고 한 구간에 얼마의 충격량이 전달됐는가 | 운동 상태, 접촉 판정, 경계 조건, 제약과 반작용 | 같은 접촉을 다시 읽거나 표시 주기를 바꿔도 충격량과 변형을 중복 적용하지 않는다. |
| [Cloud · 구름](#cloud) | 고도와 시각에 따라 구름은 어디에 있고 바람에 얼마나 이동했는가 | 피복·형태·이동, 물리 모드의 수분과 응결·강수 과정 | 같은 시점의 구름 본체와 지면 그림자가 같은 구름 상태를 참조한다. |
| [Volumetric Field · 체적장](#volume) | 공간의 어느 구간에 어떤 양이 분포하며 광선이 매질을 얼마나 통과하는가 | 매질별 밀도와 광학 계수의 관계, 셀·경계·누락 구간의 의미와 적분 방식 | 전체 구간과 중간에 가려진 구간의 투과율을 각각 검증한다. |

체적장은 온도·속도·밀도처럼 부피 안에 정의된 값도 담는다. 빛을 계산할 때는 이 가운데 어떤 값을 어떤 근거로 소광·산란·방출 계수로 변환했는지 명시한다. 구름은 체적장의 한 공급자이며, 안개·연기·먼지도 같은 관측 경로를 사용할 수 있다. Radiance는 이 계수와 광원·방향을 결합해 빛을 계산한다.

### 4.3 기존 엔진과의 접점

| 책임 | 우선 재사용할 경로 | Field가 추가로 선언할 정보 |
| --- | --- | --- |
| 계산 합성 | [Operation](../../../packages/engine/src/operation/index.ts), [공간 질의](../../../packages/engine/src/field/operations.ts), [체적 계산](../../../packages/engine/src/field/volume.ts), [렌더링 식](../../../packages/rendering/src/features/field/node.ts) | 정의역, 단위, 측정 범위, 허용하는 변환과 손실 |
| 실행과 확정 | [Execution](../../../packages/engine/src/execution/link.ts), [월드 상태](../../../packages/engine/src/worlds/execution.ts) | 읽는 버전과 시간 구간, 쓰기 권한, 중복 처리와 보존 의무 |
| 관측과 가상화 | [Observation](../../../packages/engine/src/observation/match.ts), [Virtualized Representation](../virtualized-representation/implementation.ko.md) | 요청할 물리량, 오차 근거, 유효 기간, 정밀도를 높일 조건 |
| 표현과 계산 장치 | [공간식 평가](../../../packages/rendering/src/features/field/evaluate.ts), [셰이더 생성](../../../packages/rendering/src/features/field/source.ts), 기존 렌더 그래프 | 지원하는 연산과 정밀도, 장치 한도, 대체 경로 또는 거절 사유 |

필드 전용 저장소·스케줄러·표현 선택기를 새로 두지 않는다. 기존 선언을 합성해도 사라지는 의미를 반례로 확인한 뒤 그 부분만 확장한다.

<a id="s5"></a>

## 5. 핵심 추상화

<a id="shared"></a>

**필드 선언을 연결할 때 먼저 확인할 다섯 가지 질문**

1. **누가 확정했는가?** 원본의 소유자, 월드와 세대, 원본 버전, 생산 시계와 유효 구간을 식별한다. 순수한 파생식은 입력의 출처를 이어받는다.
2. **어디서 무엇을 재는가?** 좌표계·축·단위와 함께 점의 값, 면적·부피 평균, 누적량, 방향과 시간의 범위를 구분한다. 경계 밖, 미측정, 실제 0도 구분한다.
3. **어떤 계산인가?** 질의와 순수한 변환은 다시 합성할 수 있다. 세계를 바꾸는 연산은 읽기·쓰기 대상, 효과, 확정 조건을 공개한다.
4. **무엇을 지켜야 하는가?** 물질량과 운동량, 개체의 정체성, 공간 분포와 시각적 품질 중 필요한 항목을 명시한다. 서로 대체할 수 없는 항목마다 별도 근거를 둔다.
5. **답할 수 있는가?** 허용 오차와 지연, 상한·추정·미확인의 구분을 대조한다. 더 정밀하게 읽어도 근거가 부족하면 미확정 또는 거절 사유를 돌려준다.

### 5.1 Field의 구성 요소

모든 Field는 다음과 같은 의미론적 구성 요소를 가질 수 있다.

| 구성 요소          | 정의                |
| -------------- | ----------------- |
| Domain         | Field가 정의되는 공간    |
| State          | Field가 나타내는 상태    |
| Distribution   | 상태의 공간적·확률적 분포    |
| Evolution      | 시간에 따른 변화 법칙      |
| Boundary       | 공간의 경계 및 경계 조건    |
| Constraint     | 유지되어야 하는 제약       |
| Coupling       | 다른 Field와의 상호작용   |
| Observation    | 상태를 관측하는 방법       |
| Representation | 상태를 구체적으로 표현하는 방법 |
| Execution      | 계산 및 실행 정책        |

아래는 첨부에 실린 의사 코드다. 기존 [이벤트 필드와 공간 연산의 호출 표기](review.ko.md#inventory)를 고려해 공개 API 이름은 통합 설계에서 정한다.

```text
field(
    domain(...),
    state(...),
    distribution(...),
    evolution(...),
    boundary(...),
    constraints(...),
    coupling(...),
    observation(...),
    representation(...),
    execution(...)
)
```

모든 구성 요소가 반드시 존재해야 하는 것은 아니다.

시간에 따라 변화하지 않는 지형의 고도 Field는 Evolution을 가지지 않아도 되며, 순수하게 시각적인 Field는 물리적 보존 법칙을 요구하지 않을 수 있다.

### 5.2 Field와 Entity의 관계

Entity와 Field는 경쟁하는 개념이 아니다.

Entity는 개별적인 정체성과 상태가 중요한 대상을 표현하고, Field는 공간적 분포와 집합적 상태가 중요한 대상을 표현한다.

| 대상             | 적합한 표현                         |
| -------------- | ------------------------------ |
| 플레이어 캐릭터       | Entity                         |
| 특정 나무          | Entity                         |
| 숲의 전체 밀도       | Field                          |
| 개별적으로 추적하는 물방울 | Entity 또는 Particle Collection  |
| 바다의 유속         | Field                          |
| 모래폭풍           | Field                          |
| 상호작용 중인 모래 입자  | Discrete Collection            |
| 공중의 먼지 분포      | Statistical / Continuous Field |

Field에서 개별 상태를 구체화할 수 있으며, Entity의 상태를 Field에 반영할 수도 있다.

예를 들어 자동차는 Entity이지만, 자동차가 발생시키는 열, 바람, 압력, 먼지는 Field로 표현할 수 있다.

<a id="s6"></a>

## 6. 수학적 기반

### 6.1 일반적인 Field

일반적인 Field는 특정 정의역에서 상태 공간으로의 매핑으로 표현한다.

$$
F:\Omega\times T\rightarrow S
$$

여기서 $\Omega$는 정의역, $T$는 시간, $S$는 상태 공간이다.

정의역은 반드시 3차원 유클리드 공간일 필요는 없다.

2차원 표면, 곡선, 메시의 표면, 방향 공간, 주파수 공간, 위상공간 등으로 확장할 수 있어야 한다.

### 6.2 지원해야 하는 Field 유형

| 유형                    | 의미                 | 활용            |
| --------------------- | ------------------ | ------------- |
| Scalar Field          | 위치별 스칼라 값          | 온도, 밀도, 고도    |
| Vector Field          | 위치별 벡터             | 바람, 속도, 힘     |
| Tensor Field          | 위치별 텐서             | 응력, 변형        |
| Probability Field     | 위치별 확률분포           | 물질 특성, 입자 분포  |
| Random Field          | 공간적 상관성을 가진 확률적 상태 | 자연 패턴, 난류     |
| Phase-space Field     | 위치와 운동 상태의 분포      | 입자 운동론        |
| Spectral Field        | 주파수별 특성            | 빛, 음향, 파동     |
| Signed Distance Field | 경계까지의 부호 있는 거리     | 형상, 충돌        |
| Directional Field     | 방향에 따른 상태          | 복사휘도, 방향성 산란  |
| Semantic Field        | 사용자 정의 상태 및 의미     | 게임플레이, 정보 VFX |

이러한 유형은 고정된 클래스 계층보다는 상태 타입과 연산 능력의 조합으로 표현하는 것이 적합하다.

### 6.3 확률분포를 통한 상태 정의

일반적인 Field가 위치마다 하나의 값을 반환한다면, 확률적인 Field는 위치마다 가능한 상태들의 분포를 반환할 수 있다.

$$
F(x,t)\rightarrow\mathcal{P}(S)
$$

이를 통해 개별 입자를 명시적으로 저장하지 않고도 다음과 같은 상태를 표현할 수 있다.

| 통계량                | 활용           |
| ------------------ | ------------ |
| Mean               | 평균 크기, 평균 속도 |
| Variance           | 상태의 다양성      |
| Covariance         | 특성 간 상관관계    |
| Density            | 단위 공간당 존재량   |
| Probability        | 상태 발생 가능성    |
| Moments            | 분포의 집합적 특성   |
| Correlation        | 공간적·시간적 연관성  |
| Anisotropy         | 방향에 따른 분포 차이 |
| Frequency Spectrum | 스케일별 패턴의 구성  |

단, 평균과 분산만으로 모든 분포를 표현할 수 있는 것은 아니다.

다봉 분포, 비정규 분포, 공간적 상관관계, 개별 이력이 중요한 상태를 지원하기 위해 히스토그램, 혼합 분포, 경험적 분포 및 명시적 샘플을 함께 사용할 수 있어야 한다.

### 6.4 위상공간 기반 표현

입자의 위치와 속도를 함께 분포로 표현할 수 있다.

$$
f(x,v,t)
$$

이 경우 밀도는 속도 공간에 대한 적분으로 얻을 수 있다.

$$
\rho(x,t)=\int f(x,v,t)\,dv
$$

평균 속도와 운동량 또한 해당 분포로부터 계산할 수 있다.

적분 결과의 의미는 분포의 단위에 달려 있다. 질량을 위치와 속도에 배분한 분포라면 속도에 대해 적분했을 때 질량 밀도를 얻는다. 개수를 배분했다면 수밀도를 얻는다. 한 위치의 속도 확률을 1로 정규화했다면 그 값만으로는 전체 질량을 알 수 없다.

두 위치의 주변분포가 같아도 함께 움직이는 정도는 다를 수 있다. 상관관계가 필요한 소비자에게는 공동분포나 검증된 상관 모델을 제공한다. 표본의 정체성까지 요구하면 생성 키와 이력을 보존하거나 해당 질의를 거절한다.

이러한 접근은 대규모 입자, 기체, 먼지, 군집 및 운동론적 시뮬레이션의 기반이 될 수 있다.

다만 고차원 분포를 직접 저장하는 것은 비용이 클 수 있으므로 모멘트 기반 근사, 샘플링, 희소 표현 등을 지원해야 한다.

<a id="s7"></a>

## 7. Virtualization Architecture

가상화는 단순히 거리 기반 LOD를 적용하는 것이 아니다.

Field의 정의를 유지하면서 실제로 상태를 저장하고 계산하고 표현하는 방법을 독립적으로 변경하는 것이다.

### 7.1 가상화 대상

| 가상화 영역         | 선택 가능한 전략                                |
| -------------- | ---------------------------------------- |
| Spatial        | Grid, Sparse Grid, Octree, Adaptive Mesh |
| Temporal       | Fixed-rate, Multi-rate, Event-driven     |
| State          | Explicit, Implicit, Statistical          |
| Precision      | Quantized, FP16, FP32, 고정밀 계산            |
| Storage        | CPU Memory, GPU Memory, Streaming        |
| Evaluation     | Lazy, Eager, Analytical, Cached          |
| Simulation     | Discrete, Continuous, Hybrid             |
| Representation | Mesh, Particle, Volume, Splat, Spectral  |
| Observation    | Camera, Sensor, Query, Metric            |

이러한 전략은 서로 독립적으로 선택할 수 있어야 한다.

예를 들어 GPU에 저장된 희소 밀도 Field를 10Hz로 시뮬레이션하면서 60Hz로 볼류메트릭 렌더링하는 것이 가능해야 한다.

### 7.2 Multi-scale Field

동일한 Field를 서로 다른 공간 해상도로 구체화하는 개념입니다.

| 스케일       | 표현 대상              |
| --------- | ------------------ |
| Macro     | 전체적인 형태, 대규모 흐름    |
| Meso      | 군집, 소용돌이, 중간 규모 구조 |
| Micro     | 개별 입자, 세부적인 상호작용   |
| Sub-micro | 미세 표면, 통계적 광학 특성   |

스케일은 거리만으로 결정하지 않는다.

관측 해상도, 게임플레이 중요도, 물리적 상호작용, 시뮬레이션 오차, 시간적 변화율 및 사용 가능한 자원에 따라 결정한다.

### 7.3 Materialization과 Dematerialization

Field는 필요에 따라 명시적인 상태로 구체화할 수 있어야 한다.

| 변환 | 입력 → 출력 |
| --- | --- |
| Materialize | Implicit / Statistical Field(함수 · 분포 · 집합적 상태) → Explicit State(Particles · Cells · Entities · Samples) |
| Aggregate | Explicit State → Implicit / Statistical Field |

구체화된 상태를 다시 집합적 상태로 변환할 수 있어야 하지만, 이러한 변환이 항상 가역적인 것은 아니다.

원본 상태를 정확히 복원해야 하는 경우에는 지속적인 식별자, 상태 이력 또는 잔차 데이터를 별도로 보존한다.

표시용 입자와 복셀을 나란히 만들 수 있다. 두 표현이 같은 양을 나타내는 구간에서는 출처와 적용 범위를 대조해 소광이나 피복을 중복해서 합산하지 않는다. 물질 계산을 입자에 맡기려면 [상태 이전 절차](#s10)를 별도로 거친다.

<a id="s8"></a>

## 8. Field Algebra

아래 목록은 원문이 제시한 연산의 의미를 분류한 것이다. 실제 호출을 설계할 때는 [기존 연산과의 대조](review.ko.md#inventory)를 먼저 적용한다.

| 판단 | 예와 처리 |
| --- | --- |
| 직접 사용 | 3D 격자의 `field.sample`, `field.gradient`, `field.curl`, `field.integrate` 등은 기존 입력 조건을 유지한다. |
| 기존 합성 | 구역별 입자량은 `operation.collection.groupBy`로 집계하고 부피로 나눈다. 표시용 패턴은 `features.fields`의 산술·좌표 연산으로 구성한다. |
| 명시적 변환 | XYZ 기울기에서 수평 성분을 택할 때 축과 좌표계를 적는다. [같은 선형장의 두 기울기](verification.ko.md#meaning)가 일치하려면 미분 방법과 경계 처리도 맞아야 한다. |
| 의미가 부족한 경우 | 표본의 역추적만으로 질량 수송을 보장할 수 없다. [이류 반례](verification.ko.md#transport)에 맞춰 경계를 지나는 양과 수지를 검증할 수 있는 도메인 연산을 정한다. |

### 8.1 생성 및 정의

| 함수 후보              | 역할                      |
| ------------------ | ----------------------- |
| `constant`         | 일정한 상태 정의               |
| `field`            | Field 구성                |
| `fromFunction`     | 수학적 함수 기반 정의            |
| `fromCollection`   | Collection으로부터 Field 생성 |
| `fromGeometry`     | 형상 기반 Field 생성          |
| `fromTexture`      | 텍스처 기반 Field 생성         |
| `fromDistribution` | 확률분포 기반 정의              |
| `fromSamples`      | 샘플 데이터 기반 재구성           |
| `fromSpectrum`     | 주파수 기반 정의               |

### 8.2 합성 및 변환

| 함수 후보                | 역할            |
| -------------------- | ------------- |
| `compose`            | Field 연산 합성   |
| `combine`            | 복수 Field 결합   |
| `add`, `subtract`    | 상태의 가감        |
| `multiply`, `divide` | 상태의 곱셈 및 나눗셈  |
| `blend`              | 가중 결합         |
| `mask`               | 특정 영역 제한      |
| `remap`              | 값의 범위 및 의미 변환 |
| `transform`          | 좌표 또는 상태 변환   |
| `warp`               | 정의역 왜곡        |
| `project`            | 다른 정의역으로 투영   |
| `convolve`           | 커널 기반 합성      |
| `filter`             | 특정 성분 추출      |

단위, 좌표계, 상태 타입이 호환되지 않는 연산은 검증 단계에서 탐지할 수 있어야 한다.

### 8.3 공간 연산

| 함수 후보         | 역할            |
| ------------- | ------------- |
| `sample`      | 특정 위치의 상태 조회  |
| `gradient`    | 스칼라장의 기울기     |
| `divergence`  | 벡터장의 발산       |
| `curl`        | 벡터장의 회전       |
| `laplacian`   | 공간적 변화의 이차 미분 |
| `integrate`   | 영역에 대한 적분     |
| `interpolate` | 샘플 간 보간       |
| `distance`    | 거리 기반 상태 정의   |
| `falloff`     | 거리에 따른 감쇠     |
| `restrict`    | 정의역의 일부 추출    |
| `extend`      | 정의역 확장        |

### 8.4 확률 및 통계 연산

| 함수 후보         | 역할        |
| ------------- | --------- |
| `uniform`     | 균등분포      |
| `gaussian`    | 정규분포      |
| `poisson`     | 포아송 분포    |
| `weighted`    | 가중 분포     |
| `mixture`     | 복합 분포     |
| `condition`   | 조건부 분포    |
| `correlate`   | 상관관계 정의   |
| `expectation` | 기대값 계산    |
| `variance`    | 분산 계산     |
| `covariance`  | 공분산 계산    |
| `histogram`   | 경험적 분포 구성 |
| `resample`    | 재샘플링      |
| `estimate`    | 집합적 특성 추정 |

### 8.5 시간 및 변화 연산

| 함수 후보        | 역할           |
| ------------ | ------------ |
| `evolve`     | 시간에 따른 상태 변화 |
| `advect`     | 속도장에 따른 이동   |
| `diffuse`    | 확산           |
| `transport`  | 상태 또는 물질 전달  |
| `accumulate` | 누적           |
| `decay`      | 감쇠           |
| `react`      | 상태 간 반응      |
| `source`     | 상태 발생        |
| `sink`       | 상태 제거        |
| `relax`      | 평형 상태로 수렴    |
| `oscillate`  | 진동           |
| `propagate`  | 파동 및 신호 전파   |

### 8.6 가상화 연산

| 함수 후보         | 역할               |
| ------------- | ---------------- |
| `materialize` | 명시적인 상태로 구체화     |
| `aggregate`   | 집합적 상태로 변환       |
| `reconstruct` | 집합적 상태로부터 표현 재구성 |
| `refine`      | 정밀도 증가           |
| `coarsen`     | 정밀도 감소           |
| `partition`   | 공간 분할            |
| `stream`      | 상태 스트리밍          |
| `cache`       | 계산 결과 재사용        |
| `invalidate`  | 변경된 영역의 캐시 무효화   |
| `quantize`    | 정밀도 양자화          |
| `observe`     | 목적에 맞는 상태 관측     |

이 API 목록은 구현된 함수의 목록이 아니라 설계 후보군이다. 기존 함수 및 IR 연산과 중복되는 경우 반드시 재사용하거나 통합한다.

<a id="s9"></a>

## 9. Field Coupling

Field 간의 상호작용은 본 시스템의 핵심 역량이다.

개별 Field가 독립적으로 변화하는 것에 그치지 않고, 다른 Field의 상태를 읽거나 물질과 에너지를 전달할 수 있어야 한다.

### 9.1 상호작용 모델

| 유형                  | 예시                          |
| ------------------- | --------------------------- |
| One-way Coupling    | 바람이 먼지를 이동시킴                |
| Two-way Coupling    | 유체가 물체를 움직이고 물체가 유체의 흐름을 변경 |
| State Transfer      | 지표면의 모래가 부유 입자로 전환          |
| Reaction            | 온도와 수분에 따른 증발               |
| Constraint Coupling | 압력과 밀도의 관계                  |
| Boundary Coupling   | 지형과 유체의 충돌                  |
| Optical Coupling    | 안개 밀도에 따른 빛의 산란             |
| Semantic Coupling   | 위험도 Field에 따른 생명체의 행동 변화    |

### 9.2 물질과 환경의 상호작용

바람을 읽어 먼지의 이동을 계산하는 경우에는 공기의 상태를 변경할 권한이 필요하지 않다. 먼지가 공기에 미치는 반작용까지 계산한다면 어느 구간의 운동량을 양쪽 상태에 어떻게 반영하는지 정한다. 양쪽의 변경에는 [전달과 보존 규칙](#s10)을 적용한다.

먼지를 빛에 연결할 때는 질량 밀도(kg/m³)에 입자 성질과 파장에 맞는 질량 소광계수(m²/kg)를 곱해 소광계수(1/m)를 얻는 방법을 쓸 수 있다. 변환의 근거가 없으면 밀도를 소광계수로 읽지 않는다. [기존 복셀 변환](../../../packages/rendering/src/representation/voxel.ts#L75)도 역미터 단위를 요구한다.

### 9.3 인과관계와 실행 의존성

Field 간 상호작용은 명시적인 의존성을 가져야 한다.

순환 의존성이 존재하는 경우 무한한 즉시 재평가가 발생해서는 안 된다.

물질이 빛을 가리고 빛이 온도를 바꾸는 순환은 이전 확정값을 읽거나, 상호 의존하는 계산을 한 솔버에 묶어 잔차와 반복 상한을 선언한다. 수렴하지 않으면 해당 변경을 확정하지 않고 마지막 유효 상태와 실패 원인을 남긴다.

이를 통해 Field Coupling은 기존 Everlight의 선언형 실행 그래프와 결합할 수 있다.

<a id="s10"></a>

## 10. 보존 법칙과 상태 연속성

가상화 과정에서 가장 중요한 문제는 세계의 연속성을 유지하는 것이다.

개별 입자를 통계적인 Field로 전환하거나, 연속적인 Field를 다시 입자로 구체화할 때 중요한 상태가 소실될 수 있다.

### 10.1 보존 가능한 상태

| 상태          | 보존 목적           |
| ----------- | --------------- |
| Mass        | 물질의 총량 유지       |
| Momentum    | 운동 상태 유지        |
| Energy      | 에너지 전달의 일관성     |
| Charge      | 전하량 유지          |
| Composition | 물질의 구성 비율 유지    |
| Identity    | 개별 개체의 정체성 유지   |
| History     | 변형 및 상호작용 이력 유지 |

모든 Field가 모든 보존 법칙을 적용받는 것은 아니다.

물리적 시뮬레이션은 도메인별 보존 법칙을 선언하고, 예술적인 VFX는 의도적으로 이를 무시하거나 다른 규칙을 적용할 수 있어야 한다.

### 10.2 표현을 바꾸는 경우

관측자가 읽을 원본과 시각을 고정한다. 입자, 복셀, 통계로 변환할 때 보존하는 값, 잃는 정보, 오차의 근거와 재구성 조건을 기록한다. 표현을 만들거나 폐기해도 소유권·질량·충돌 이력은 바뀌지 않는다. 이미지를 부드럽게 전환하려고 두 표현을 겹쳐도 같은 물질의 기여는 한 번만 반영한다.

### 10.3 상태나 계산 책임을 옮기는 경우

물질이나 운동량을 실제로 주고받거나 일부 영역의 계산을 입자에 위임할 때는 원천, 목적지, 범위, 성분별 양, 시간 구간, 전달 식별자와 양쪽 버전을 명시한다. 출발지 차감과 도착지 반영을 한 번에 확정한다. 한쪽 검증이 실패하면 양쪽 모두 직전 상태를 유지한다. 재시도와 복원에서 같은 이전을 두 번 적용하지 않는다.

각 구역에서 보존하기로 정한 양의 전후 차이를 유입·유출과 명시한 생성·소멸에 대조한다. 닫힌 구역 안에서 모래를 옮기기만 했다면 원천별·성분별 합이 유지된다. 전체 합이 같아도 다른 구역에 쌓였거나 개체 하나가 중복되면 실패다. 계산 책임만 옮겼다면 확정 시점의 각 몫은 한 소유자에게만 귀속된다.

| 닫힌 구역의 모래에 가한 변화 | 지표 | 공중 | 합계 |
| --- | ---: | ---: | ---: |
| 처음 | 1,000 g | 0 g | 1,000 g |
| 100 g을 띄운다 | 900 g | 100 g | 1,000 g |
| 먼지의 표시를 입자에서 체적으로 바꾸고 화면에서 제외한다 | 900 g | 100 g | 1,000 g |
| 화면 밖에서 30 g이 다시 쌓인다 | 930 g | 70 g | 1,000 g |
| 저장하고 복원한 뒤 처음 위치를 다시 관측한다 | 930 g | 70 g | 1,000 g |

표의 수치는 이동량을 직접 입력한 검증 사례다. 실제 하중에서 몇 g이 떠오를지를 예측하는 일은 물질과 접촉 모델이 맡는다. [현재 변형 타일의 퇴출 사례](verification.ko.md#meaning)처럼 표시 데이터가 사라질 때에도 영속적인 지표 변화는 원본에서 복원할 수 있어야 한다.

<a id="s11"></a>

## 11. Virtualized Representation 통합

동일한 Field는 관측 목적에 따라 다양한 방식으로 표현할 수 있다.

| 표현 | 의미 |
| --- | --- |
| Discrete | 개별 입자 |
| Voxel | 공간 격자 |
| Continuous | 연속 밀도장 |
| Statistical | 확률적 표현 |
| Spectral | 주파수 표현 |
| Implicit | 암시적 형상 |

| Representation | 주요 용도            |
| -------------- | ---------------- |
| Mesh           | 명시적인 표면          |
| Particle       | 개별 입자            |
| Point Cloud    | 공간 샘플            |
| Splat          | 확률적 또는 집합적 시각 표현 |
| Ribbon         | 궤적 및 흐름          |
| Voxel          | 이산적인 공간 분포       |
| Volume         | 연속적인 광학적 밀도      |
| Surface        | 경계 및 표면          |
| Statistical    | 미세한 분포와 집합적 특성   |
| Spectral       | 주파수 기반 특성        |
| Analytical     | 수학적 함수 기반 상태     |
| Implicit       | 암시적으로 정의된 형상     |

표현 선택에는 광선의 끝점, 관측 방향과 면적, 관측 시각, 허용 오차와 지연을 포함한다. 동일한 매질도 화면 표시와 게임플레이의 가시성 판정에는 다른 정밀도가 필요할 수 있다.

[안개 검산](verification.ko.md#fog)에서는 한 셀로 1 m 전체를 읽으면 정확했지만 0.5 m 앞에 벽을 두자 투과율이 기준값 0.778801에서 0.606531로 달라졌다. 문턱이 0.7이면 판정이 뒤집힌다. 전체 구간의 오차를 부분 구간에 그대로 쓰지 않는다. 오차 범위가 문턱에 걸치면 더 정밀한 표현을 요청하고, 예산 안에서 확정할 수 없으면 판정을 유보한다.

<details>
<summary>첨부 참고 링크 6개</summary>

- [Heterogeneities in granular materials - Physics Today](https://images.openai.com/static-rsc-4/NACAwth-3Nlo8YOmkzXnpJhCAVmJtRAbaYJo4mfwYAakWKBzH7wLMsSdD9lEQkyTG4PGayD57We-NFfeX1OjbZzCjoQloBzj59GJaJeN1voC0ldcxeUNW_2xhE9wSbhD18kP5JuGtn35ZrWotsda_GNVrPkQg49TK10A4LnfTlw?purpose=inline)
- [Simple Smoke Solver from Scratch | SideFX](https://images.openai.com/static-rsc-4/SocE3JhkcNlZF4qbo7jnfZXeVjYvZabaUhvAiLwGkqtv9Dp7QmTuABRvfNISE9MdPmThREvzXgZk_1_6l1ZDJOuTITz5SHWzX65T4-bYC9N45740VfV4TBj1BA4QbNIY3SGJZXOLoc0ES3tYR8ABnPQrYyHmaePKZHvWpjeLkkI?purpose=inline)
- [Publications | Disney Research Studios](https://images.openai.com/static-rsc-4/bDXyf90IuYpOA-1sCV9rFXi34awacaSBbQ04ySkrDFA3aUtaFhuOCf8znlhX5YPwuVx0hiqoMx4bA3ZW6psAaKoXW5_RM0DCxzs3-Uy3UTfE1-QNruPvukfjnYN0eWRmMYOH_QQcGhsMDurJjdu_6LroxqYJUQtOJRges3hrwC4?purpose=inline)
- [galactic dynamics - Are there some (simple) mathematical models which can simulate the cellular/web structure of the universe? - Astronomy Stack Exchange](https://images.openai.com/static-rsc-4/y2yUEw33f8oH2U6kmR8XK6hFtxkLgEfs94vSMUUtaSc_Ixurppcq6Ztn8FkJZsY9F0l0QHfUkdV-7_bVvcquf6Gj_LsF4shFF0TxoMp0XNefvDODCbwQB_QUp3WXBXbrYonKETnyP2idcnmCDLFZ2m1l2adIi2_xlbvlCCPUTsc?purpose=inline)
- [Two Source Wave Interference Surface in Blue Cyan White and Pink on Dark Navy Background, Physics 3D Illustration](https://images.openai.com/static-rsc-4/zyhipyfTSuO3Z6ql4PmCfct_YMUoVdOYHTHhWvecAOi2n1F53FHOJJB2HO88fz3TDpYKAA403p2ndSpfAl1CXfgOwi3erLBFEyFzS_xjWxMMOAHiGKNn1TJIkczy6a14YR9rm0p44K4ZKz8pjn4Oz3lUgaegOwU8yhNcvvKpRVc79dNN7Zsvmh6x2bVS5GP0?purpose=inline)
- [Signed Distance Fields - Graphics - Thrive Development Forum](https://images.openai.com/static-rsc-4/tYT8eaN0OkFrJxMDUnpER0hdJT8NA3Fp9tISqXiWKnaooZdYHWsPaS9Xj4fpx_1p9CjEqWh6jtnXZlL9tnGsdZC89veMQady7Cq1wmuSdK8K8yBbGw9WHF8uCPnK0kzyW-LFBQyFfqcFAmpVJAfP05VeQjmJMrRnsIEG_hOr0Wk?purpose=inline)

</details>

<a id="s12"></a>

## 12. Execution Architecture

### 12.1 읽기와 변경의 실행 경로

저작자는 필드의 의미와 의존성을 선언한다. 기존 컴파일러가 정의역·축·단위·시간·효과를 검사하고, 실행 계획은 요청에 따라 필요한 계산을 선택한다. 관측 요구가 표현 선택과 실행의 입력이 되므로 모든 필드를 일괄 계산한 뒤 관측하는 순서로 고정하지 않는다.

| 경로 | 실행 순서 | 실패 시 동작 |
| --- | --- | --- |
| 읽기 | Observation이 권한과 버전을 확인한다. Virtualized Representation이 필요한 범위와 정밀도에 맞는 제공자를 찾는다. 기존 연산과 렌더링 그래프가 계산한다. | 오래되거나 손실이 큰 사본은 거절한다. 명시적으로 허용한 대체 표현을 쓰거나 미확정 사유를 반환한다. |
| 변경 | Execution이 의존성과 시각을 맞춘다. 도메인 솔버가 다음 상태와 전달량을 제안한다. 소유자가 제약과 수지를 검사해 함께 확정한다. | 유효하지 않은 변경은 폐기한다. 직전 확정 상태를 유지하고 실패한 규칙을 기록한다. |
| 재사용 | 원본 버전과 계산 조건을 대조한다. 영향을 받은 범위와 이웃만 갱신하고 소비자의 오차·시점 조건을 다시 확인한다. | 영향 범위를 증명할 수 없으면 해당 결과를 다시 계산한다. 사본의 부재를 빈 공간으로 처리하지 않는다. |

### 12.2 실행 모델

| 모델           | 특성                 |
| ------------ | ------------------ |
| Stateless    | 시간과 입력으로 상태를 직접 계산 |
| Stateful     | 이전 상태를 기반으로 변화     |
| Analytical   | 해석적 함수로 상태 계산      |
| Numerical    | 수치해석 기반 계산         |
| Stochastic   | 확률적 샘플링 기반 계산      |
| Event-driven | 사건 발생 시 상태 변경      |
| Hybrid       | 복수 실행 모델 결합        |

단순한 불꽃이나 마법의 궤적은 Stateless 방식으로 계산할 수 있다.

유체의 난류, 물질의 퇴적, 물리적 파괴와 같이 이전 상태가 중요한 현상은 Stateful 방식이 필요하다.

이 두 방식을 동일한 Field 그래프에서 합성할 수 있어야 한다.

### 12.3 Lazy Evaluation

Field를 선언하는 순간 모든 공간을 계산하지 않는다.

필요한 영역과 시간, 상태 속성, 해상도를 기준으로 평가한다.

예를 들어 구름의 색상과 밀도만 필요한 렌더링 작업은 내부의 모든 기상 상태를 직접 조회할 필요가 없을 수 있다.

다만 필요한 상태가 다른 물리량에 의존한다면 실행 계획에 해당 의존성을 포함해야 한다. 화면에 보이지 않는다는 이유로 낙하·퇴적·충돌·예약한 사건을 취소하지 않는다. 나중에 계산해도 중간 관측과 사건 순서까지 보존할 수 있을 때만 계산을 미룬다.

### 12.4 GPU 중심 실행

대규모 계산은 GPU 상주를 후보로 둔다. [WebGPU 버퍼 한도](../../../packages/rendering/src/device/webgpu/capabilities.ts#L115)와 [WebGL 2의 텍스처·간접 실행 제약](../../../packages/rendering/src/device/webgl2/context.ts#L162)을 조회해 분할, 래스터 또는 CPU 경로를 선택한다. 대체 경로에도 같은 상태·관측 조건을 적용한다. 충족할 수 없으면 미지원으로 보고한다.

| 기술                  | 역할                 |
| ------------------- | ------------------ |
| GPU Resident State  | CPU-GPU 전송 최소화     |
| Compute Shader      | 병렬 Field 평가        |
| Structure of Arrays | 속성별 효율적인 메모리 접근    |
| GPU Compaction      | 활성 상태만 밀집 처리       |
| Prefix Sum          | 분포 및 샘플 할당         |
| Indirect Dispatch   | GPU 주도 실행          |
| Indirect Draw       | GPU 주도 렌더링         |
| Sparse Allocation   | 필요한 공간만 할당         |
| Spatial Hashing     | 공간적 이웃 탐색          |
| Kernel Fusion       | 중간 데이터 및 메모리 접근 감소 |
| Resource Aliasing   | 수명이 겹치지 않는 자원 재사용  |

WebGPU 환경의 버퍼 크기 제한, 바인딩 제한, 지원 기능 및 장치별 성능 차이를 고려해야 한다.

수억 개의 상태를 단일 GPU 버퍼에 저장할 수 있다는 가정을 해서는 안 된다.

<a id="s13"></a>

## 13. Multi-rate Execution 통합

모든 Field를 동일한 시간 간격으로 평가할 필요는 없다.

| 현상           | 예시 실행 주기          |
| ------------ | ----------------- |
| 직접 상호작용하는 물질 | 60\~240Hz         |
| 근거리 유체       | 30\~120Hz         |
| 일반적인 VFX     | 30\~60Hz          |
| 원거리 입자 군집    | 10\~30Hz          |
| 대규모 대기 흐름    | 1\~10Hz           |
| 장기적인 침식과 퇴적  | 0.1\~1Hz 또는 가속 시간 |

위 주기는 초기 설계 예시이며 실제 요구 사항과 Solver 안정성에 따라 결정한다.

동일한 세계에서 서로 다른 시뮬레이션 주기를 사용하는 예시다.

| 현상 | 예시 주기 |
| --- | --- |
| Interaction | 120 Hz |
| Fluid | 60 Hz |
| VFX | 30 Hz |
| Atmosphere | 10 Hz |
| Environment | 1 Hz |

서로 다른 실행 주기의 Field를 결합할 때는 보간, 서브스텝, 시간적 누적 및 교환 시점의 동기화가 필요하다.

첫 결합은 [하나의 시계에서 서로 다른 주기](verification.ko.md#time)를 사용한다. 바람의 최신값, 질량 유량(g/s), 이미 누적한 전달량(g)의 읽기를 구분한다. 60 Hz 생산자가 1 g씩 보낸 여섯 사건은 같은 0.1초 구간을 읽는 10 Hz 소비자에게 총 6 g으로 한 번만 전달돼야 한다. 누적값에 시간 간격을 다시 곱하지 않는다.

현행 Execution은 매핑된 외부 값의 `hold`를 허용하지만 시계를 가로지르는 이벤트 `windowOf`는 거절한다. 서로 다른 시계의 전달은 구간 경계와 누락·중복 처리를 설계해 검증할 때까지 지원 범위에서 분리한다.

<a id="s14"></a>

## 14. 도메인 Solver Architecture

필드는 풀 문제의 입력·출력과 제약을 정하고, 해법마다 지원하는 조건을 공개한다. 아래 표는 선택지를 설명한다. 모든 해법의 구현을 이번 피처의 완료 조건으로 삼지 않는다.

| Solver              | 활용 도메인           |
| ------------------- | ---------------- |
| Analytical Motion   | 불꽃, 궤적, 마법       |
| Eulerian Grid       | 연기, 대기, 기체       |
| Lagrangian Particle | 개별 입자 운동         |
| SPH                 | 입자 기반 유체         |
| PIC / FLIP          | 액체 및 자유 표면       |
| APIC                | 입자-격자 간 운동 전달    |
| MPM                 | 모래, 눈, 변형 가능한 물질 |
| DEM                 | 입상 물질의 접촉과 마찰    |
| PBD / XPBD          | 위치 기반 제약 및 물리    |
| Shallow Water       | 얕은 수역, 홍수        |
| Reaction-Diffusion  | 반응, 확산, 패턴       |
| Wave Solver         | 파동, 음향           |
| Radiative Transfer  | 복사 에너지 전달        |
| Agent-based         | 군집 및 생명체         |
| Custom Rule         | 사용자 정의 세계의 법칙    |

Solver는 지원하는 상태 타입, 경계 조건, 정밀도, 안정성 조건, 보존 특성 및 실행 장치를 명시해야 한다.

실행 계획기는 이러한 능력을 기반으로 적합한 Solver를 선택하거나 사용자 지정 Solver를 실행한다.

<a id="physics"></a>

### 14.1 Physics와 힘의 교환

[조합형 물리](review.ko.md#related)에 위치별 바람·압력·중력과 경계 형상을 입력한다. 물리는 몸체의 운동, 구간별 접촉과 충격량을 확정한다. 물질은 접촉 결과와 면적, 재료 상태를 읽어 다짐과 이동을 구분한다. 표시용 표면에서 얻은 깊이만으로 접촉 사실을 만들지 않는다.

힘(N)은 시간에 대해 적분해야 충격량(N·s)이 된다. 이미 구간에 대해 적분한 충격량은 한 번만 반영한다. 두 물체가 교환한 운동량과 외부에서 받은 운동량을 분리한다. 반작용을 계산하지 않는 바람 입력은 단방향으로 표시한다. [천의 풍하중 계산](../../../packages/cloth/src/wind.ts#L35)은 이러한 입력을 검토할 기존 사례다.

<a id="s15"></a>

## 15. Matter Domain

[Virtualized Multi-scale Matter](review.ko.md#related)는 물질의 성분, 각 몫의 소유권, 이동과 보존을 맡는다. Field는 같은 원천을 구역별 밀도·성분·속도 등으로 읽는 방법을 연결한다. Matter 자체의 첫 검증 대상은 MICRO WORLD로 유지한다. 이 제안의 모래 검산은 그중 표현 전환과 상태 변경의 경계를 작은 입력으로 확인한다.

### 15.1 물질의 정의

물질은 특정 이름이나 클래스가 아니라 물리적 특성들의 조합으로 정의할 수 있어야 한다.

| 특성                 | 역할     |
| ------------------ | ------ |
| Density            | 밀도     |
| Mass               | 질량     |
| Granularity        | 입상 특성  |
| Cohesion           | 응집력    |
| Friction           | 마찰     |
| Viscosity          | 점성     |
| Elasticity         | 탄성     |
| Plasticity         | 소성     |
| Compressibility    | 압축성    |
| Moisture           | 수분     |
| Temperature        | 온도     |
| Porosity           | 공극률    |
| Adhesion           | 부착력    |
| Permeability       | 투과성    |
| Optical Properties | 광학적 특성 |

모래, 흙, 진흙, 눈, 물 등은 이러한 특성의 서로 다른 조합과 구성 법칙을 가진 물질로 정의한다.

### 15.2 모래의 상태 변화

| 상태 | 의미 |
| --- | --- |
| Settled | 지면에 정착한 모래 |
| Displaced | 외력에 의해 이동하는 모래 |
| Suspended | 공기 중에 부유하는 입자 |
| Deposited | 다시 지면에 쌓이는 모래 |

이들은 별개의 물질이 아니라 동일한 물질의 운동 및 분포 상태다.

사용자의 행동에 따라 발자국이 생기고, 모래가 튀어 오르며, 먼지가 바람에 의해 이동하고, 다시 지면에 쌓이는 과정이 연결되어야 한다.

<details>
<summary>첨부 참고 링크 4개</summary>

- [Macro photo of fine grains of sand on a beach..](https://images.openai.com/static-rsc-4/HgJgan7My5ghu25FPmMU2icbl3RcrKGuIinkIrQaX4oLGdvcRrtjZtm1-vW8K11jpuL6FDC864LnrKT2jXbzmr5R2UplsBRxgno-qybI7XKiBF3e_3F5bs3cFP_oub0gkkVP7pZ2N8w0ZxzyYxhugHmZvJVaSrIrGOc2SGFQE6Zc8wwVDNXjf-B_gzKdOct0?purpose=inline)
- [Chaussures Zephyr GTX MID MK2 Lowa - Desert - Acheter en ligne - Magasin en ligne MILITARY](https://images.openai.com/static-rsc-4/Fts1Hs_Tzv9A-yhlEYjD84CpCFJjaZUCoi-Q39wXPB7kSnmPApwLpvsWmXaZHwT3v123lAwIdY4AgKlaIhr3sxMX5erWFkqWTnmEXAGXbqUFdGinyAwXGSOsm-rj3nMo3NrDJsxzGxgMgSA7_-306lbFcPizY5Fgfh5X0qRl7YI?purpose=inline)
- [Download Rugged Boots Dusty Trail Walk Wallpaper | Wallpapers.com](https://images.openai.com/static-rsc-4/7umPm5f1uVKGNuwHoxB7K9rUs8zUuBdywc-d62xA7VN1o5krUyhuU32Hv9VXottU6nSFmcrwLy4OghVvt0rDsGYBUPGkX42F2b8QGuLdsX8IQPq2BnETqEm729FHAsm1ZOBs1xsEMa9I0mFy_SP4W444C4fE0biinR4L7BNXFbQ?purpose=inline)
- [Une vue aérienne des dunes de sable dans le désert photo – Image gratuite de Animal sur Unsplash](https://images.openai.com/static-rsc-4/ORqBjVlB5vWhI-x8tn3k__S5xwQLJTpZmhPk9T1QUAphzJaq5ro8maBrcZfnDrgSS40PxZToDCmuXPhom3d06gkCvWYBVtI5B_WuTHBw7_9BUkuptcTQ1ZqVNTSzWwLgdc00ofrmhBPHhhA-zTtaDtI39Zrbvcb1AUFvjLaEtQc?purpose=inline)

</details>

### 15.3 선언형 구성 예시

원문 의사 코드

```text
const sand = matterField(
    properties(
        density(...),
        granularity(...),
        friction(...),
        cohesion(...),
        moisture(...)
    ),

    evolution(
        gravity(),
        granularFlow(),
        compaction()
    ),

    coupling(
        pressure(character),
        collision(terrain),
        advection(wind),
        erosion(),
        deposition()
    ),

    representation(
        adaptive(
            surface(),
            discrete(),
            volume(),
            statistical()
        )
    )
);
```

위 코드는 목표 API의 개념적 표현이며 현재 엔진에서 실행 가능한 코드임을 의미하지 않는다.

<a id="s16"></a>

## 16. Fluid Domain

Fluid Domain은 액체와 기체의 흐름을 표현한다.

### 16.1 핵심 상태

| Field       | 역할        |
| ----------- | --------- |
| Velocity    | 유체의 이동    |
| Pressure    | 압력        |
| Density     | 밀도        |
| Temperature | 온도        |
| Vorticity   | 회전 및 소용돌이 |
| Viscosity   | 점성        |
| Surface     | 자유 표면     |
| Composition | 혼합 물질의 구성 |

유체의 운동은 필요에 따라 Navier–Stokes 방정식 또는 도메인에 적합한 근사 모델을 사용한다.

비압축성 유체의 대표적인 운동 방정식은 다음과 같다.

$$
\frac{\partial\mathbf{u}}{\partial t} +(\mathbf{u}\cdot\nabla)\mathbf{u} =-\frac{1}{\rho}\nabla p +\nu\nabla^2\mathbf{u} +\mathbf{f}
$$

$$
\nabla\cdot\mathbf{u}=0
$$

이러한 방정식을 엔진의 공통 Field 연산과 도메인 Solver를 통해 구성할 수 있어야 한다.

속도장을 따라 색이나 온도 값을 역추적하는 경우와 밀도의 보존형 수송을 구별한다. [기존 이류 검산](verification.ko.md#transport)에서는 경계 밖을 읽지 않아도 발산이 있는 유동에서 적분값이 1 kg에서 0.5 kg으로 줄었다. 보존형 수송은 구역 경계의 유량, 최종 총량, 도착 분포를 검증한다. 비압축성 모델에는 속도장의 발산과 경계 조건도 별도로 검사한다.

### 16.2 목표 표현

Ocean & Wave · River & Flow · Splash & Droplets · Smoke & Gas

수면, 물방울, 물보라, 거품, 물안개를 서로 다른 표현으로 처리하더라도 물질의 의미와 필요한 상태 전달은 유지할 수 있어야 한다.

<details>
<summary>첨부 참고 링크 4개</summary>

- [AI can predict when massive rogue waves will strike next | Live Science](https://images.openai.com/static-rsc-4/0Dt9G5mWOOJgeRiwsrdlPt83sFXRXP8nDTwqaYXhc3I-mMp3JyllYRtnBxIVBRg9GMvB4_EacuVoFLHqVf8tEL-pxGzUZV5UUnbaIyIa_4UtyINkX7LKetDQzlBYo-ac6Frw9UUDG7lgyHIv4NVMiL0ZKVzJrLdnByqWznOxIHU?purpose=inline)
- [Сила и красота горных рек: как природа формирует уникальные ландшафты](https://images.openai.com/static-rsc-4/4MGlH-CiUdpDAfgw7JuvBdu_FcwaAhL_vatzEVOYxjG07aOPcpcbkgbaV_3uRT9nYrVBAa7wsoVdtFUqBWAINbh5U1Bi2Yjmo5gu1h3YsKVbPJGSFm4F-QFFwrS0ZvyTBhvOBQXs5Pu5UkIx0Pd1vr3Je_l-XfN3WeGNEf1UpeA?purpose=inline)
- [Seedance 2.0 Pro vs Kling 2.6: Motion Quality Compared | Blog Picasso IA](https://images.openai.com/static-rsc-4/1byhJWI0Ik2UCq-cN2U7K3cx5Oagx7Dx2Pp45z4WOmGIHkYl569ztBYe0gxcxIuuzg_mMPDExzT_ICZcOLHDERcf9axq5_8NpSKbkbMvSLcgU3X_ZkPOuty6T1uEzCtqdseBSt5e5zct1vhDCmQ-ZGSq1tutSCrUEUUS-JaStFw?purpose=inline)
- [Highly Detailed Smoke - Blender Tests - Blender Artists Community](https://images.openai.com/static-rsc-4/e7MdX9G4N6_Hyh-qWKOPUeyZGxQp-pQt-GZrELP4NQjRcFjwzw5FRb4e_q67GlV-h9KftVBDbJ3PVu9q7gjV4cLfepHEFyk1Pwh_nzHLsz94BrkCSa2sIqTr2wKLdweJT6MJWw7UquEHXmpCOz39KB-mxfZIRD9rX7xUB8achKw?purpose=inline)

</details>

<a id="s17"></a>

## 17. Atmosphere & Volumetric Domain

구름은 공간에 분포하는 물질과 그 변화를 제공한다. 체적장은 그 분포를 포함해 온도·속도·광학 계수 등을 공간에서 읽는 방식을 제공한다. 복사휘도는 광선과 매질의 상호작용을 계산한다.

<a id="volume"></a>

### 17.1 Volumetric Field와 안개

안개는 미세 입자의 개별 표현 없이 연속적인 밀도와 광학적 특성으로 표현할 수 있다.

| 상태             | 역할           |
| -------------- | ------------ |
| Density        | 안개의 공간적 분포   |
| Velocity       | 안개의 흐름       |
| Extinction     | 빛의 감쇠        |
| Scattering     | 산란           |
| Absorption     | 흡수           |
| Phase Function | 방향에 따른 산란 특성 |
| Emission       | 자체 발광        |
| Temperature    | 열에 의한 변화     |

현재 [매질 적분 경로](../../../packages/rendering/src/features/fog/march.ts#L9)는 매질을 읽고 카메라 방향으로 산란한 빛과 투과율을 낸다. [복셀 적분](../../../packages/rendering/src/representation/voxel.ts#L124)은 지정된 광선 구간의 소광을 검산할 수 있다. 두 경로를 대조할 때는 산란과 방출을 제외하고 동일한 시작점·방향·끝점에서 투과율을 비교한다.

빛의 투과율은 다음과 같이 표현할 수 있다.

$$
T(s)=\exp\left(-\int_0^s\sigma_t(u)\,du\right)
$$

여기서 $\sigma_t$는 공간에 분포하는 소광 계수다.

투과율은 광선의 시작점과 끝점에 따라 달라진다. 복셀의 중심 표본, 셀 평균 밀도, 구간의 광학 깊이를 구분한다. 측정하지 못한 구간이 있으면 해당 범위를 보고한다. 두 구간을 이어 붙일 때는 길이가 겹치는 부분에 같은 매질이 두 번 들어가지 않도록 한다.

<a id="cloud"></a>

<details>
<summary>첨부 참고 링크 3개</summary>

- [Volumetric clouds and weather effects in modern games | Cinevva](https://images.openai.com/static-rsc-4/tH8hO40ASRHlur27HQVI9FBgNw-LHzyBTKD9S4dqeEYwBdFwD6JGjioY6eNcHO04uTGYRqx0Isgyoh1rCCP2pWeB1M__AVYyrdpX2ABALiDIUI_E0agVrJ6jZ8VAJohAI-5gor970RrBBM3qFzJAHYB1o93Gqjvhq6ll0lwFCCw?purpose=inline)
- [AI Super Resolution: Image & Video Upscaler for High Resolution | AIAI.com](https://images.openai.com/static-rsc-4/38fGTGXQkACG22G_RBI9wQ8ekUJPgr2ebfnI5P7-h2AvD3Efr8qgHG5J0vzHX3OfHYt9jBeTheXo_l04UvdKRj_2c5InJZFDYz8ek3-N5UAyjGrXWiZpscjLIsfxO7ELx72zhQb3CAltl01pLwBtlLbEeZBRWlvULhAcAw5871w?purpose=inline)
- [Top view of majestic scenic mountain range with  evening fog above a river](https://images.openai.com/static-rsc-4/XuY5DDtSHJ8bNMOPtRZLQ_qgSUiTKR_9hZIDEzSjMvjy52F-APc2pekexl66YYNFMrc9QXs920uIh4PDVrQQyDnGWs7Nf_ztNJiRdEMG5288RCwJZRaj5G25WrpjYFmLTMA73XqIn7DTZPVESSh4K7VI7tACvv-R4k0Bkh9FE7dbkn073VEBu-Itu5DksMSL?purpose=inline)

</details>

### 17.2 구름

현재 [구름층](../../../packages/rendering/src/features/cloud/layer.ts#L26)은 피복·종류·고도별 형태 등을 교체할 수 있다. [바람과 누적 이동](../../../packages/rendering/src/features/cloud/host.ts#L31), [구름 그림자](../../../packages/rendering/src/features/cloud/shadow.ts#L18), [시야](../../../packages/rendering/src/features/cloud/view.ts#L32)와 [하늘 전체의 관측](../../../packages/rendering/src/features/cloud/dome.ts#L18)을 첫 연결 대상으로 삼는다. 시뮬레이션이 누적 이동을 제공하면 각 카메라가 이를 다시 적분하지 않는다.

장기적으로 다음 상태를 조합할 수 있도록 한다.

| Field       | 역할            |
| ----------- | ------------- |
| Humidity    | 수증기 분포        |
| Temperature | 고도별 온도        |
| Pressure    | 대기압           |
| Velocity    | 상승기류 및 바람     |
| Condensate  | 응결된 물과 얼음의 분포 |
| Turbulence  | 난류            |
| Radiance    | 태양광과 대기광      |

먼저 절차적 피복과 형태를 고정하고 바람·시각·시점만 바꾼다. 구름 본체와 그림자가 참조한 원본 버전, 공간 범위, 시각과 지연을 대조한다. 이전 그림자를 허용하는 경우에는 그 시간 차이도 기록한다. 실제 수분 순환을 추가할 때는 수증기·응결수·강수 사이의 이동량을 별도로 확정한다. 표시용 피복률만으로 강수량을 추론하지 않는다.

<details>
<summary>첨부 참고 링크 3개</summary>

- [Above The Clouds  Free Stock Photo - Public Domain Pictures](https://images.openai.com/static-rsc-4/q-TVzLjCHinX8iDctxlwAWH3UJGd02RMqEtkUsmtpt78nCSWdDw3GCoWC0hoYUc1zasTGNeVm_zRl39Pafbd_UVjXr7lk9XMGmMlACBRpISi4SXeiPvtzizUKhKfnWIPLHuhG53OLclZwEKq7HRJ_RqfbCeWHQpl6bk_zkKCfUo?purpose=inline)
- [Avviso meteo, grosso sistema temporalesco verso la Sardegna: nelle prossime ore nubifragi e forti colpi di vento attesi](https://images.openai.com/static-rsc-4/EXKwuKeUCcdrQZG-UrZj6023DeaVibZBkHxJVDzmzojFDg-sTC9VPpLslgBM8ioOtm2luzsM1Xf56s0l5F2GbR8ZI39lDkqwgiwxcetd_t6-_CDWfr7MEba62tD0SBajOeH-hUzv8AvXtbi3RfpDeYS0eGcfLm3tL1V_r7YTR5o?purpose=inline)
- [【Hill民Story】山系攝影遊記：性價比極高的高山之旅 - 台灣合歡山 - Greenpeace 綠色和平 | 香港](https://images.openai.com/static-rsc-4/C7yH8SSv1wf2liEw1PBaXqmPqo1WPBriR7x6hecBeRFv_y64rwf2EZUqv1tDmxJXlG1NBA0j7TQ-MXuAP2pElGwlS5eQ9sL3ZQyQlJPHQmP0byTnGrsALj0Q5RLfp8yXRXyjJd_vTf3Xfi--Rf77IzHAqMwG3TXDJcC1FqR8K4U?purpose=inline)

</details>

### 17.3 환경의 순환

물, 수증기, 구름, 비, 토양 수분을 각각 별도의 연출로 처리하지 않고 상태 전달과 변화로 연결할 수 있어야 한다.

열과 복사 에너지가 증발에 영향을 주면 어느 구간의 흡수 에너지가 어떤 온도 변화와 물질 전달을 일으켰는지 남긴다. 화면의 색이나 노출 변경은 수분 수지에 영향을 주지 않는다.

이는 장기적인 확장 목표이며, 초기부터 완전한 기상 및 수문학 시뮬레이션을 구현해야 한다는 의미는 아니다.

<a id="radiance"></a>

### 17.4 Radiance와 매질의 연결

[Virtualized Radiance](review.ko.md#related)의 복사휘도 `L(x, ω, λ, t)`는 같은 위치에서도 방향과 파장, 시각에 따라 달라진다. 체적장은 광경로가 만나는 매질과 계수를 제공한다. 복사휘도 계산은 광원·경계와 산란을 포함해 관측 방향으로 전해진 빛을 구한다. 구름 그림자에 포함된 감쇠를 같은 태양광 구간에 다시 곱하지 않는다.

지표의 조도, 카메라 방향의 빛, 젖은 표면에 비친 특정 방향의 빛은 서로 다른 관측이다. [기존 Virtualized GI가 제공하는 결과](../virtualized-gi/v1/progress.ko.md)는 지원하는 표면과 방향 범위에서만 활용한다. 방향을 잃은 평균값으로 특정 방향의 질의에 답할 수 없으면 원본에서 다시 계산하거나 미확정으로 남긴다.

<a id="s18"></a>

## 18. VFX Domain

<a id="particles"></a>

### Particle과 물질의 관계

| 입자의 역할 | 유지할 상태 | 표현을 해제할 때 |
| --- | --- | --- |
| 해석적으로 재생하는 불꽃 | 발생 시각, 원천, 시드와 궤적 규칙 | 같은 키와 시각으로 필요한 표본만 다시 계산한다. |
| 공중 먼지의 표시 표본 | 원본 버전, 표본의 가중치, 담당 영역과 유효 시각 | 표본 수를 바꾸어도 원본 질량과 퇴적 속도를 바꾸지 않는다. |
| 충돌·퇴적을 계산하는 입자 | 위임받은 물질량, 위치·속도, 충돌 이력과 소유 범위 | 다음 소유자가 양과 필요한 이력을 인수한 뒤에만 제거한다. |

통계로 묶은 입자에서 다시 표본을 만들 수 있어도 개별 이력은 복구되지 않을 수 있다. 입자를 식별해야 하는 소비자가 있다면 식별자와 잔차를 남기거나 축약을 거절한다.

VFX는 Virtualized Field의 표현 자유도와 시각적 품질을 검증하는 핵심 응용 분야다.

목표는 단순한 Particle System이 아니라 **현상 자체를 설계하고 원하는 아트룩으로 표현할 수 있는 범용 제작 환경**을 제공하는 것이다.

### 18.1 시각적 목표

| 아트룩 | 목표 |
| --- | --- |
| Photorealism | 자연현상의 극사실적 재현 |
| Stylized | 서브컬처 및 비현실적 전투 연출 |
| Information | 홀로그램 및 정보 전달형 VFX |
| Abstract | 수학적 생성 예술 |
| Cosmic | 천체 규모의 현상 |
| Non-physical | 사용자 정의 물리 법칙 |

<details>
<summary>첨부 참고 링크 6개</summary>

- [Photo workshops and adventures](https://images.openai.com/static-rsc-4/MX0kycGgykjdAOj-v2VubN1RhjrNTWnvdsvCafJ8WNvovAvhFqEhHqFaWt1fLaYEZ0lG3P1owYsIc0oZaDgBp-ZmCsMd_iUYSyoCqVRPmjctzX7XApgIaR6OKDICSOjTOlHfs6d9neCWy9r6X1hyynCfVp33J1PezSHaW1VZXEo?purpose=inline)
- [スマホゲーム 属性相性 連鎖コンボ ― “弱点を突く一撃”が戦局をひっくり返す快感の本質 - 絶対にやるべき人気の無料アプリ情報局](https://images.openai.com/static-rsc-4/XrlKYA4c38VSiNTLL1pWASTz03_cBpQdK-GeH_umRWQI6_wJprDBvzvEgJhX-3HMrvTG8zZ5xQW4cTpFly1yoEIeLhX2QGSWgoOu7B4aDFQJCXr7mktHm8LfSXgDxV0Y4EXbsIpNq78lM1EIjs4CeiBjJh1GydnLF-8AVy1obec?purpose=inline)
- [Niagaraエフェクトの大規模バンドル「Big Niagara Bundle」を無料で提供中！　バラエティ豊かな453種類のVFX（Unreal Engine 7月のスポンサーコンテンツ）](https://images.openai.com/static-rsc-4/UpkzC0Mg_e5R2kqhRrtT4ME8LMbDrTsX1TEa54mLD5y9cIYnYyS2woNfx94K4-ZVercoNVlPJfTMl7GIAiKiefGFLpGFovFkXuftFJcBh-Mi_rc8hjWnyBFM_PBncSSnA8mguHyLfuOi5SsMyALdZxsN3rhrAQh6_tU8yt-oZAQ?purpose=inline)
- [Animatediff Motion LoRA Collection | Weird Wonderful AI Art](https://images.openai.com/static-rsc-4/yb0VTG0gFCgbPcDMY3CwOcRSuN5odIMSf2Wh8sbceNyCwpdygxeK0buqCDX4t5hLRk78IKbwRTfvKwIUQZhxNde5xLTdQyInbNJ8wTDtoHSWkcG4j5FyxFbAs_tTsFuqCgQCzZZtIDLMJsbqB5lgZYWBVV7d2GtGwu7ROd6rJ68?purpose=inline)
- [Vibrant cosmic nebula with stars — Free Download Wallpapers in Full HD, 4K, 5K](https://images.openai.com/static-rsc-4/9eB-LwyhN_wBY0Fwqwgk9jGQWMkPqM7eCC_FW-cONXbjMtG4cihBpLsA_ENgVIy6DNt9YCxS9qxXiSH0w1NLDW-BBkc3M9sBJoic0zeRTfp2HTiRZ0E0G0YxkPi0Upi-aXXfK2Wpcb_s1xesxAe9FjtwPqQMYXEoNj65g3Oo340?purpose=inline)
- [【奇幻文學】3I/ATLAS：來自星辰的召喚與地球的揚升](https://images.openai.com/static-rsc-4/yEkhwi8iNzROqXTPc4x1-jtYbVLQscUjq4LCBArebMLUkjMGd1OMPq3WYak9iezuVAREfxMbzEQG4sN8vsX8dXpbLBVZ1N803EuO7Y1Y1jVAw_vnO4uiFLzdkkYGQ-M9nD2jR6wiLLYzTajvk82FGleHPOcCsUtYhVqerrzoxMg?purpose=inline)

</details>

### 18.2 현상과 아트룩의 분리

동일한 폭발 현상을 사실적인 불꽃, 애니메이션 스타일, 홀로그램 또는 추상적인 예술로 표현할 수 있어야 한다.

**Explosion Phenomenon** — Energy · Expansion · Density · Turbulence · Decay

**Composable Look Development** — Physical · Stylized · Digital · Artistic

<details>
<summary>첨부 참고 링크 4개</summary>

- [Oratory Ordnance — Cannonball of Death](https://images.openai.com/static-rsc-4/i7f3BUa63Azd2W5HK3FtRWc-TIKmURgrryE1g4iKpZyyTAcMHX6fbLqfP8o9aGMo-6CkNF5QH9FhhSXfjqyidEXJI0RD1vS355T37eY2YsCyAtPCV_Kk_LKQo2GIFD4--WKHobAwt3a4QEZEvbwsmi5M8oxb-SdwZMpga0h4Olg?purpose=inline)
- [Home • Vortex Sky X Wiki](https://images.openai.com/static-rsc-4/dczb584Bvxr1f-iRVE3bUWtTtumnF2W689cRXIXehpBIp8gpwNZX2m5UK_BYLtNyaLwfLk3fZnRWCwT0glnnY4wVYzfXyudlfIwd5ff1POEKDMI9NxARyv1Xvziw2isAcThI5Q_Y80dTvM7hQDWOpNiV3f72fswqIAb1S2o-cdc?purpose=inline)
- [Futuristic Particles cosmic explosion shockwave blue energy space 3d rendering](https://images.openai.com/static-rsc-4/lf2ZrBtUPEX7XyyOwDNHNSEnK7pcYCjvoynkMNC1edHJ-rdfiKoF9AKlo1PF6Wem4kmBgSlUVzqoD2BX_6svXEQGUQWDPiwbVZojqP4bKbZ1hV9ZQSKL9tGiV1ZRyDuIABW9akNjK1pWiuF0L9QFEt4zIUgEM9PemnqTFnGieiP2dWP5JzHwZ_SRdqaLB6HO?purpose=inline)
- [Ink splash black water swirl paint splatters fluid](https://images.openai.com/static-rsc-4/41xPL5RPyolA2D648azenefCbhy2cHn01rS79NkLyiKYFyjISusk4w-Cl962n9_LQqvdxfN4qlI6jy-4tYbYz0o-exZqKqIXAemdFbTT6HDrp5pBR_oARWtLCQ-Ow9efJfdIVwnkam3Xfl3SWZrhKQoFnUYCaw4OBPyZjg17wFA54B9Ege20Qpbc_P3hM0gi?purpose=inline)

</details>

### 18.3 Look Development 연산

| 분류          | 함수 후보                                    |
| ----------- | ---------------------------------------- |
| Color       | `palette`, `gradient`, `remapColor`      |
| Shape       | `stretch`, `warp`, `fragment`, `sharpen` |
| Motion      | `swirl`, `pulse`, `exaggerate`           |
| Temporal    | `timeWarp`, `freeze`, `afterimage`       |
| Optical     | `scatter`, `absorb`, `refract`           |
| Emission    | `glow`, `blackbody`, `spectralEmission`  |
| Stylization | `posterize`, `outline`, `halftone`       |
| Statistical | `jitter`, `redistribute`, `resample`     |
| Composition | `blend`, `layer`, `mask`                 |

Look Development는 셰이더 프리셋에 한정하지 않는다.

형태, 움직임, 시간, 색상, 광학적 특성 및 통계적 표현을 합성할 수 있어야 한다.

<a id="s19"></a>

## 19. Massive Particle Architecture

수십만 개부터 수억 개 이상의 입자 규모를 지원하는 것은 주요 목표 중 하나다.

그러나 모든 입자를 항상 명시적으로 저장하고 계산하는 것을 목표로 하지 않는다.

### 19.1 명시적 입자의 비용

**Massive Particle 비용 모델**

| 입력 | 예시 설정 | 선택 범위 |
| --- | --- | --- |
| 입자 수 | 100,000,000개 | 10만 · 100만 · 1천만 · 1억 · 10억 |
| 입자당 상태 크기 | 32 B | 16 B · 32 B · 64 B |
| 시뮬레이션 주기 | 60 Hz | 10 Hz · 30 Hz · 60 Hz · 120 Hz |

| 이론적 비용 | 계산 | 결과 |
| --- | --- | --- |
| 단일 상태 버퍼 | 1억 × 32 B | 3.200 GB |
| 이중 상태 버퍼 | 2 × 3.200 GB | 6.400 GB |
| 전체 상태 읽기 및 쓰기 대역폭 | 3.200 GB × 2 × 60 Hz | 384.00 GB/s |

모든 입자의 전체 상태를 매번 읽고 쓰는 경우의 이론적 비용입니다. 충돌, 정렬, 렌더링 및 추가 버퍼 비용은 제외합니다.

입자당 32바이트를 사용한다면 1억 개의 입자는 단일 상태 버퍼만 3.2GB를 필요로 한다.

60Hz로 전체 상태를 읽고 쓸 경우 이론적으로 초당 384GB의 메모리 대역폭이 필요하다.

따라서 수억 개 규모의 현상을 표현하려면 명시적 입자 수와 논리적으로 표현되는 입자 수를 분리해야 한다.

### 19.2 Massive Particle 전략

| 전략                       | 목적               |
| ------------------------ | ---------------- |
| Stateless Evaluation     | 입자별 상태 저장 제거     |
| Procedural Sampling      | 필요할 때 입자 생성      |
| Statistical Aggregation  | 집합적 상태로 표현       |
| Sparse Simulation        | 활성 공간만 계산        |
| Adaptive Materialization | 상호작용 영역만 구체화     |
| Attribute Compression    | 상태 저장 비용 감소      |
| GPU-driven Execution     | CPU 개입 최소화       |
| Particle Streaming       | 공간별 상태 상주 관리     |
| Subpixel Representation  | 미세 입자의 통계적 광학 표현 |

### 19.3 Stateless Particle

초기 상태와 시간만으로 계산 가능한 입자는 이전 프레임의 상태를 저장하지 않아도 된다.

$$
P(t)=P_0+V_0t+\frac{1}{2}gt^2
$$

초기 위치와 속도를 결정론적인 Seed로 생성한다면 필요할 때 동일한 입자를 다시 계산할 수 있다.

이 방식은 불꽃, 마법, 빗방울, 홀로그램, 반복적인 VFX 등에 유용하다.

충돌 및 물질 퇴적처럼 이력이 중요한 경우에는 Stateful 방식으로 전환하거나 해당 상태를 별도로 관리해야 한다.

### 19.4 현행 VFX에서 출발하는 방법

[현재 VFX 계획](verification.ko.md#particles)은 총 16,384개까지 허용하며 [방출기](../../../packages/engine/src/vfx/emitter.ts#L22)는 용량에 비례해 초기 속도를 저장한다. 이전 프레임의 위치가 필요 없어도 저장 비용은 남는다. 같은 시드로 전체를 계산한 결과와 일부 구역만 다시 생성한 결과를 대조한다. 이력 없는 입자에 먼저 적용하고, 충돌 이력이 필요한 입자는 별도 비용으로 집계한다.

<a id="s20"></a>

## 20. Spectral & Multi-frequency Representation

광학적 파장, 공간 주파수와 시간 주파수를 구분한다. 광원의 파장별 분포를 요구하는 관측에 지형이나 구름의 공간 주파수 분해 결과를 전달할 수 없다. 정의역과 기준 단위, 생략한 대역, 해당 관측에서의 오차를 기록한다.

복잡한 자연현상은 여러 스케일과 주파수의 합성으로 구성할 수 있다.

| 스케일 | 구성 성분 |
| --- | --- |
| Macro | 전체적인 형태 |
| Meso | 군집과 소용돌이 |
| Micro | 미세한 난류 |
| Subpixel | 통계적 디테일 |

네 스케일의 성분을 합성한다(Composite).

| 기술                     | 활용             |
| ---------------------- | -------------- |
| Multi-frequency Noise  | 다중 스케일 자연 패턴   |
| Fourier Representation | 주파수 기반 상태      |
| Wavelet Representation | 공간적으로 국소화된 주파수 |
| Curl Noise             | 회전하는 흐름        |
| Power Spectrum         | 스케일별 에너지 분포    |
| Blue Noise Sampling    | 균일한 확률적 샘플링    |
| Stochastic Shading     | 미세한 광학적 디테일    |
| Spectral Filtering     | 해상도에 맞는 성분 선택  |

화면 해상도보다 작은 디테일은 직접 구체화하는 대신 적절한 통계적 또는 주파수 기반 표현을 활용할 수 있다.

단, 주파수 합성은 실제 물리적 난류나 모든 자연현상을 자동으로 재현하는 방법은 아니다. 필요한 경우 물리 Solver와 결합한다.

<a id="s21"></a>

## 21. Realtime & Offline Architecture

Everlight의 리얼타임 렌더러와 오프라인 렌더러를 모두 활용한다.

두 렌더러는 동일한 의미론적 Field 정의를 공유하되, 서로 다른 실행 및 관측 정책을 적용할 수 있어야 한다.

| 항목     | Realtime   | Offline     |
| ------ | ---------- | ----------- |
| 공간 해상도 | 적응형        | 고정밀 또는 적응형  |
| 입자 구체화 | 예산 기반      | 더 높은 정밀도 허용 |
| 시간 단계  | 제한적        | 정밀 서브스텝     |
| 광학 계산  | 근사 및 캐싱    | 고정밀 적분      |
| 산란     | 제한적 다중 산란  | 높은 샘플 수     |
| 시뮬레이션  | 성능과 안정성 균형 | 품질 중심       |
| 메모리    | 엄격한 예산     | 더 큰 예산 허용   |
| 실행 시간  | 프레임 예산     | 결과 품질 중심    |

### 21.1 개발 철학

먼저 해석식과 작은 CPU 계산으로 정답을 확인한다. 기존 [오프라인 재질 연결](../../../packages/rendering/src/offline/material.ts#L64)은 월드 공간의 무차원 스칼라를 받으므로 모든 체적장의 기준 계산으로 사용할 수 없다. 물리량과 경로를 대조할 수 있는 경우에만 오프라인 결과를 기준으로 채택한다.

1. 현상의 의미론적 정의와 Field 합성 구조를 확보한다.
2. 오프라인 또는 비실시간 환경에서 목표 시각적 품질을 확보한다.
3. 정확도와 성능을 측정할 수 있는 기준 결과물을 구축한다.
4. 가상화, 캐싱, 적응형 해상도, 통계적 표현을 적용한다.
5. 리얼타임 실행에서 품질 손실과 자원 비용을 검증한다.

초기부터 특정 FPS를 달성하기 위해 표현 가능한 현상의 범위를 제한하지 않는다.

다만 오프라인과 리얼타임에서 다른 Solver나 근사 방식을 사용할 경우 결과가 완전히 동일하다고 보장할 수는 없다. 의미론적 일관성과 허용 오차를 기준으로 검증한다.

<a id="s22"></a>

## 22. Multi-world 및 Progressive IR 통합

### 22.1 Multi-world

동일한 Field 정의를 여러 월드에서 독립적으로 실행할 수 있어야 한다.

예를 들어 동일한 구름 형성 조건을 유지하면서 온도, 바람, 습도, 중력 또는 물리 법칙만 변경한 수백 개의 월드를 구성할 수 있다.

이를 활용하면 절차적 콘텐츠 생성, 물리적 실험, VFX 탐색, 환경 시뮬레이션, 자동화된 품질 평가를 수행할 수 있다.

공유 가능한 불변 IR, 머티리얼, Field 정의, 정적 자원은 공유하고, 월드별로 변화하는 상태는 분리한다.

같은 시각에 분기한 두 월드에서 한쪽의 바람만 바꿔도 다른 쪽의 부유량과 구름 이동은 유지돼야 한다. 저장할 때는 확정한 원본과 전달 이력, 재생성이 가능한 파생물을 구분한다. 장치에만 남은 필수 상태를 복원할 수 없으면 저장 성공으로 처리하지 않는다.

### 22.2 Progressive IR

실행 중인 Field의 정의를 점진적으로 변경할 수 있어야 한다.

| 변경 유형       | 처리 전략          |
| ----------- | -------------- |
| 색상 및 아트룩 변경 | 표현 단계 재평가      |
| 분포 파라미터 변경  | 영향 영역 재계산      |
| 바람 및 힘 변경   | 다음 시뮬레이션 단계 반영 |
| 표시 해상도 변경 | 원본을 유지하고 필요한 표현만 다시 계산 |
| 계산 격자나 Solver 변경 | 보존량과 이력 이전을 검증한 뒤 확정하거나 명시적으로 재시작 |
| 물질 법칙 변경    | 호환성 검증 후 적용    |
| 그래프 구조 변경   | 의존성 재분석        |

모든 변경이 기존 상태를 그대로 유지할 수 있는 것은 아니다.

변경의 종류에 따라 상태 이전, 체크포인트 복원, 부분 재시작 또는 전체 재시작을 선택할 수 있어야 한다.

<a id="s23"></a>

## 23. Field Authoring & Look Development Workspace

Everlight의 화이트보드 기반 에디터에서 Field 자체를 관측하고 편집할 수 있는 제작 환경을 제공한다.

Field Authoring Workspace에서는 동일한 Field를 여러 Projection에서 동시에 관측한다.

### 23.1 핵심 편집 기능

| 기능                       | 역할                    |
| ------------------------ | --------------------- |
| Field Graph              | Field의 합성 및 의존성 편집    |
| Spatial Inspector        | 공간별 상태 조회             |
| Density Projection       | 밀도 분포 시각화             |
| Vector Projection        | 속도 및 힘의 방향 시각화        |
| Statistical Inspector    | 분포, 평균, 분산 조회         |
| Spectrum Inspector       | 주파수 성분 조회             |
| Temporal Navigation      | 시간 이동 및 상태 관측         |
| Representation Inspector | 가상화 상태 및 전환 확인        |
| Solver Inspector         | 반복 횟수, 수렴 상태, 오차      |
| Look Development         | 시각적 표현 편집             |
| Shared Selection         | 여러 Projection 간 선택 공유 |
| Live Editing             | Progressive IR 기반 편집  |

Field는 최종 렌더링 결과만 보여주는 블랙박스가 되어서는 안 된다.

사용자와 AI가 상태의 변화, 계산 과정, 공간적 분포 및 성능 비용을 직접 관측할 수 있어야 한다.

공중의 먼지 한 구역을 선택하면 같은 확정 시각의 질량, 표시 표본 수, 소광계수와 카메라까지의 투과율을 나란히 본다. 원본 버전, 단위 변환, 기여한 광선 구간과 오차 근거를 따라가며 색을 편집했을 때 질량이 바뀌지 않았는지 확인한다.

<a id="s24"></a>

## 24. Observability & Debugging

기존 [Metrics](../../../packages/engine/src/metrics/index.ts)와 관측 경로를 활용한다. 아래 이름은 후보이며 각 값에는 월드와 시각, 측정 범위·단위, 집계 방법과 측정 또는 추정 여부를 붙인다.

### 24.1 필수 메트릭

| 메트릭                          | 의미                 |
| ---------------------------- | ------------------ |
| `field.active_cells`         | 활성 공간 셀 수          |
| `field.logical_population`   | 논리적 존재량 또는 추정 개체 수 |
| `field.materialized_samples` | 명시적으로 구체화된 샘플 수    |
| `field.memory_bytes`         | Field 메모리 사용량      |
| `field.evaluate_time`        | 평가 비용              |
| `field.solver_time`          | Solver 실행 비용       |
| `field.cache_hit_ratio`      | 캐시 적중률             |
| `field.refinement_count`     | 정밀도 증가 횟수          |
| `field.coarsening_count`     | 정밀도 감소 횟수          |
| `field.conservation_error`   | 보존 법칙 오차           |
| `field.residual`             | 수치해석 잔차            |
| `field.representation_error` | 표현 근사 오차           |

### 24.2 Debug View

Density Heatmap · Velocity Vector · Adaptive Resolution · Vorticity

이러한 관측 기능은 에디터뿐 아니라 CLI, Metric Query 및 Remote Runtime에서도 접근할 수 있는 방향으로 설계한다.

AI가 화면만 보는 것이 아니라 실제 상태와 메트릭을 조회하여 문제를 분석할 수 있도록 한다.

<details>
<summary>첨부 참고 링크 4개</summary>

- [Dedalus Project - Gallery](https://images.openai.com/static-rsc-4/iQJ3UVBn_hduA5OWmAdm4DN2YU1RH9Xp4JjDLTbAybodf_OHWbteN0E-O0vC-U1zi4eE-Akw4R0T4NVN57Qm-YJhSKXN6ADJ3SkZrHSYj6wcppPnWLYUzbSvH94GYMuamv5T0a1ccB9LWTRNr9vvOQyHaIqyo98WmklyTV9wd9Y?purpose=inline)
- [40.1. Basic Graphics Generation](https://images.openai.com/static-rsc-4/38tTuiIU8s_f8RwDm2YiIrg1_REmQPhZHik9L9iJD__vjOpQJmhPzvynfSI760JNHp2RMBgKYzl5mBWJ3WeaSoA_k1bUVI0VwFm2LRkKed1PkSfc7J5BeL1uUxv0RPGmZTEW_sQq1S2ZWkTgED9Uv6JVrDI73G841q3YpMJ2vOE?purpose=inline)
- [octree mesh - contour surfaces - ParaView Support - ParaView](https://images.openai.com/static-rsc-4/4Bs9vcuLj_DA3AmTbesdUYXF9z3sQO43DiLGyY7W0EGGMRz7HSuHAelfKfkWgmHL-j40cxWU06fR-L_qOgSbTcr_zuKLmvzwqiaygiG2mUXRSC5z2LzuqvJ-w-nrhZfZiebj2LHuslpqNmXp-bN6btPzZ8LZCqJtSX15uNWqs20?purpose=inline)
- [Max Planck Institute for Meteorology: Climate and Weather Extremes](https://images.openai.com/static-rsc-4/ZEs6842ifQEtI8GaMeF-9wRP90ZsK0BcBWESy6BwfZl-a2DG0EZ2IVcPewk227Qk1rXpuZ7CiR4wDLbvlzdshJ27mtu8WsZhnB28rwLK83-90PeWsnc1DIOYxC1ZjiHTCDx6WoC7f25UcGdHyu1YlhiUyxOagGxGFHUbmD3a2Og?purpose=inline)

</details>

<a id="s25"></a>

## 25. 성능 및 확장성 목표

본 시스템은 개별 입자 수뿐 아니라 표현 가능한 세계의 규모를 확장하는 것을 목표로 한다.

### 25.1 논리적 규모와 물리적 규모의 분리

**가상화된 입자 규모 모델**

| 항목 | 예시 설정 및 계산 결과 |
| --- | --- |
| 논리적으로 표현하는 입자 수 | 10억 개 (선택지 1천만 · 1억 · 10억) |
| 명시적 구체화 비율 | 1.0% |
| 명시적 입자 | 10,000,000개 |
| 집합적으로 표현되는 입자 | 990,000,000개 |
| 명시적 상태 버퍼 비용 | 10,000,000 × 32 B = 0.320 GB |

개념적인 비용 모델입니다. 집합적 Field의 저장 및 계산 비용은 별도로 발생합니다.

### 25.2 단계별 검증 규모

| 단계          | 검증 대상                       |
| ----------- | --------------------------- |
| Baseline    | 10만\~100만 개 명시적 입자          |
| Large       | 100만\~1,000만 개 명시적 입자       |
| Massive     | 1억 개 규모의 명시적 또는 혼합 표현       |
| Virtualized | 10억 개 이상 규모의 논리적 분포         |
| Extreme     | 개별 입자 수를 명시하지 않는 연속적·통계적 세계 |

이 수치는 성능 보장치가 아니라 벤치마크 및 연구 목표다.

명시적인 입자 시뮬레이션과 통계적으로 표현되는 입자 규모는 반드시 구분하여 보고한다.

<a id="s26"></a>

## 26. 기술 검증 데모

아래 여섯 항목은 첨부 원문의 장기 검증 후보로 보관한다. 먼저 [수치 검증](#acceptance)과 기존 피처의 검증 사례를 활용한다. 개별 데모의 제작과 완료 판정은 [기술 데모 기획과 제작 규칙](../../../rules/technical-demos/README.md)에 따른다.

### 26.1 DUST — Granular Interaction

모래 위를 걷는 캐릭터와 환경의 상호작용을 구현한다.

| 검증 항목                | 목표              |
| -------------------- | --------------- |
| Matter Field         | 모래의 공간적 분포      |
| Force Coupling       | 발에 의한 압력과 변위    |
| Materialization      | 상호작용 영역의 입자 구체화 |
| Deposition           | 모래의 재퇴적         |
| Terrain Integration  | 지속적인 발자국과 지형 변화 |
| Volumetric Rendering | 공중에 부유하는 먼지     |

<details>
<summary>첨부 참고 링크 3개</summary>

- [Walking Boots Pictures | Download Free Images on Unsplash](https://images.openai.com/static-rsc-4/QEk84UW9JtF_FgD6VQTfC7Hh2w9ufEGRb5wIDlh_ZCz6IaufePPLhakPhE3EbYizNOKplfX0TWKO3jzitD8Js02xGwF1ovC9YvkK4-CGGo24V5sIjB8FwxO99Hz36fDFaZcdHYbHOY-1V3M92gXSFa0xOHZ3tVnhNiCQ24Qw9GQ?purpose=inline)
- [Hi-Tec Men’s Cascade Mid WP  | Macpac](https://images.openai.com/static-rsc-4/0oVd7eU-odyHsO0CDXpGsDwmiLd0zn_fijDQr3TD0eoqpI7hL6XreJLjMyYfrSl3mqxuB1akjFjNHpRyAyKvXVjpbk5CFdg6e_OoV03-bhKkQc5FXSjl_MSXyawrbLgTdlGz3i7YLAZxoZQUl7NgI6pEuoPVLX5uu9MHyPXMXA4?purpose=inline)
- [Close-up of hiker legs walking on a dusty trail at sunset.](https://images.openai.com/static-rsc-4/Zl8KGo_5m3aHuxcEcvqaiBF32nkDxNyVR13WAhyu4uUJjtNcqSEnfxCQ6rZvta3mwP3qT2Hak7i7ccfeHbmaMZeE7icdoJbMPuUr0y9q0uvaSRcHFpkKTgu_fLDwpAFlwzhilIVtT5CTQAGFYwZQsJ9itpyJcYED5fFvamggIfgsvlT7a8-j6Szqyz8wdsmd?purpose=inline)

</details>

### 26.2 TEMPEST — Atmosphere & Weather

대규모 대기와 기상 현상을 검증한다.

구름, 안개, 바람, 강수 및 빛의 상호작용을 공통 Field 기반에서 구성한다.

<details>
<summary>첨부 참고 링크 3개</summary>

- [Vaulted Shelf Clouds Engulfing Jagged Alpine Ridge, Storm Building Over Dark Valley - Free Stock Video | Pikwizard](https://images.openai.com/static-rsc-4/jt39CR1pgQOEfOWBWxc3lr0ogAO99gh0V9gO-NxvChshnQdHqws38PrCJLt2gEtSqHky7gs7LnXJaFAlNncLcEhimyCzBGT9LVl4eAP__A-DwQvmXw5gn4Mstmmsfb6CzhauSrFo9XTBfKL6_UpI6WLyoLbCntm-_rR0iu0fCPo?purpose=inline)
- [Travel Photography Winners VIEPA 2024 — Sommer Photo Festival Vienna](https://images.openai.com/static-rsc-4/ln6K8K0EtKenOLJ6-pxAg0wgxtXHD_F40GbQv1hqc_MHZwtBaarMWr-t0vTw2PoGA1TLGTaaIF67eXOTMOC_8tN1SlaHDJ2JmqMDd1p6GyUnJtjLBG8U9Qjih1G4aFL68KFqTFCna_zsRaWnx071wzwAhM7pOl4z0YnF6RW22uw?purpose=inline)
- [「午後から雷雨」が多い理由——山の対流性降水を理解する - YAMATOMO マガジン](https://images.openai.com/static-rsc-4/y_airAw5eyeuF3c7Id0P-as5LZ_p-naQEqvdJuW10OpcrM59GL3duMRm0lQ-Ix-gjzwEEg1lKNm4f-KDKgcwG4JUHt7LEahdo348yD7H8BXmMBaIhix8awmx8M-G0wcWVOFXb0CQtuwoTflKGABitBlNcGOMazm_g0BiCxkUa5I?purpose=inline)

</details>

### 26.3 FLOW — Fluid Dynamics

연속적인 유체 흐름과 개별 물방울, 물보라, 거품, 물안개의 전환을 검증한다.

<details>
<summary>첨부 참고 링크 3개</summary>

- [Top 8 Renewable Energy Innovation Documentaries: Explore Future Technologies](https://images.openai.com/static-rsc-4/J6mP7FuRhl3sqUlbrv5w-ATqaYpkaBIcf6UxLvFaKne2WJKSFJO3ak_ev5r0_owaB0w0CCshT2EaQEKKbQJ1pGu2vmxVJEbgRvmUUhjirz7pYbh1tKnYtjM27JNAJcv8V6eavv2YVDgYfT_tHCrUa4JMEIsYgJ8e1QpbZ5QaNQU?purpose=inline)
- [Houdini Waterfall Simulation In A Mountain Scene](https://images.openai.com/static-rsc-4/xDgG443axaH09X5wrWOr4nkf9AMWyHahQ3DNyYMQYiGcDLTn9bb5VR9t7tLz8lEuWt4x0l5kgKGzwxV9XCGBQvP9e__OC8Q3Bpkj4NEwCp6cFkTqOgdPM-j9cdGuYQBoD_bZ5EatR4hzNg5bYLWKfL0vqdvJvHa5AS2HQol8YrU?purpose=inline)
- [WordPress photo 6836a2994b | WordPress.org](https://images.openai.com/static-rsc-4/VMI_DU8oBK6yRvc25McmD6Dc6_UJ0oVHpce0u0rw9BATV0uf8qibqqhuE2LobJajwLOc73BiKAR8yXMwgdT_BCxFuzVTZyNHhn-xUMGnUvmScB9megRb9HRQy0QQ-kihdXxENc2rmQQhO-OAKLaZjuRpIaDnlxKUeJBi4qZUOik?purpose=inline)

</details>

### 26.4 SPECTRUM — Universal Look Development

동일한 현상 정의에 서로 다른 아트룩을 적용하여 포토리얼리즘부터 비현실적인 예술 표현까지 전환할 수 있는지를 검증한다.

<details>
<summary>첨부 참고 링크 3개</summary>

- [Particle Universe :: Behance](https://images.openai.com/static-rsc-4/kyZZVO3On_zuk-bOQjtIJy61ZzAEiH2qKxFm9d151uXcajtSpb2-dwcZJTOxbD9pQVQ0y0UyL4AbDCowT7E6e5hrJWut6dAH3hkj0KvwtfDeKGu7MwX0jAJNfNzfe0E_SN_UCSyusLwmRl00XJpdL4p1BK6tSUU8S-rKiVRPGWg?purpose=inline)
- [Dernières histoires: top scénarios RPG | Questsmith | Questsmith](https://images.openai.com/static-rsc-4/LibWvgVZAILcMhATDSBcaKeb9uVV5x4cgibiyhKAuPNInPgWb0PHYni_dSuZgURkNg3lmyEI6k1MYvmYeK_gR_wSZDvMSyRb5p4vMAQXpjacF8HZOCq-jhv3JvG_fBKOywAUOaSv_NeRoc4wE4z6JeZ47N9YeWvCgAAERZuvoeA?purpose=inline)
- [SMOKESIM® | Expert Smoke Control CFD Analysis](https://images.openai.com/static-rsc-4/9Bp2AnsKGbCyi75X51Z8nmc1pJHqO5srL1wMUqo13ANKFtrrBqdbd7kkD7j_gEJJCFNnUW1SvuZ6H1peaqTnSpL9zMLbdMdaLZ5xeK659RRI28UTwFXUSugrMVNQujq-FyG76-LiP43QippGTJSUwUcSohurcZcvzjxASC0_XVw?purpose=inline)

</details>

### 26.5 NEBULA — Massive Statistical Field

개별 입자 수를 고정하지 않고 광대한 공간의 통계적 분포, 다중 스케일, 광학적 표현을 검증한다.

<details>
<summary>첨부 참고 링크 3개</summary>

- [The Enigmatic Signal of ASKAP J1832-0911  | Skylit Studio](https://images.openai.com/static-rsc-4/4Me-Sl4D6k6muDLrXeXkXZjRikXoiq_sDIk4j2MGT-ttfpLB4tA0sxghx2u3TporJmKKbe4Am--g7BH58J_D1IQHweusz2x0NfMPQ9EpB4EAta8nfLuLDIKgpwOt1VXqekBxJ2r_PNAfkmBBjYhvYCT2h0g3KnQMZbFihXoSdiU?purpose=inline)
- [Bright dense star field of the Milky Way galaxy with glowing galactic center, cosmic dust clouds and countless stars in deep space.](https://images.openai.com/static-rsc-4/LuPX2bB7AhbLfcaafmS_pwHqYq4Ou9pkbgKlYL0kjINBvxZFxKxzkLozuQvng1V-H3yZSo1VDV714N7hhMI1H9WbWCfSqoq2Lyp7SMkioT2G8ZAtF5faULLUlmt1HurklvYVqpoxAzr-vQXiyiUpwOb1smRQQmLnYip5TaLeBacJu471NHhI0FFYf_i8xQS0?purpose=inline)
- [100+ Vesmír bezplatné obrázky](https://images.openai.com/static-rsc-4/hmid1s9OCcHmxk6M2yVe8sCvC7II9CmMlAFV2B0b0FOJSHXN91Om_SEbl6INJd-0OoXNQ-qvXYztO4sHI15L0_txd1aslieKjnIGAxqdgOchCBaClP6nfzl5q-ooD6EXm09rBmypWlPn2RltAvs9mXaK1OFBNZcq6yZjliQYXeA?purpose=inline)

</details>

### 26.6 ECOSYSTEM — Coupled Environment

최종적으로 지형, 식생, 대기, 유체, 물질, 빛이 서로 연결된 살아 있는 환경을 구성한다.

<details>
<summary>첨부 참고 링크 3개</summary>

- [4K Image Generation with AI Models | Eachlabs](https://images.openai.com/static-rsc-4/UuERnRhEH5RAj5va9VVfOpjiAyfYoXoL3M3t2fc4EoIPUM7HDmuhL0RueU6b8bns_5Jlbw38k-LXD69uwSBajrdEyMJrZG0fitp0dj5cNpx2ztRNTlptvxgW88Gwr5N0KIvc2k88p_eiidSL4EkDJhj4KfYh2TkBfUWMayOo8vY?purpose=inline)
- [Mokradła kluczowe dla zagrożonych ptaków i bioróżnorodności](https://images.openai.com/static-rsc-4/KVkqTdTDwbkqawnAsIrZ8DAR9dLIroDlTIaXtQD_x22QR8NWf4k192m4PXwHnABt-jeR8lEDvoOkmy0lN0KbWH1lxi-GbDe2KMb8X6Fnhl6wXhBhVA0_pT1V6Q3VOzi076Rh7MTHatoQ_TWqQ9FqIQetIRm1GVrJwY55Y-y39gQ?purpose=inline)
- [Veo Video Generation Models - Segmind](https://images.openai.com/static-rsc-4/l7EyrtnbujR6ieB0aRXr4YhOUeMS5vX5ILmFUfjvoVUsItS85228t2-Ns3Ae8UGs10UteeYCzMDTnmptyPctKsvCBVOMb7GK_DV55QqWK--eYjhStPh4-sNVt3ZaQp2F8IACTPoPbXvL99y6V2VFjWFFMSCey3yLFW6_3G8sfyc?purpose=inline)

</details>

<a id="s27"></a>

## 27. 개발 로드맵

**P0에서 상태의 소유권과 보존 의무를 정한다.** 원문 Phase 2에 있던 판단을 앞당겼다. P1에서 입자와 복셀을 교체하기 전에 무엇을 버려도 되는지 알아야 한다. 수송·접촉은 P2에서 그 규칙에 따라 계산한다. 아래 P0~P4는 한 피처 안의 의존 순서다. 다른 피처에 붙은 같은 번호와는 독립적이다.

### P0 · 공통 의미와 기존 연산 연결

우선 2D 지표와 3D 스칼라장·벡터장에서 시작한다. [다섯 가지 질문](#shared)을 기존 Field·Operation·Execution·Observation·Virtualized Representation 선언에 대조한다. 공통 항목과 매질·물질별 추가 조건을 구분하고 기존 표현을 연결할 때의 단위, 좌표, 시각과 권한 검사를 명시한다.

**완료 근거**　선형장에서 축을 명시하면 두 계산 결과를 대조할 수 있다. 축 누락, 기한이 지난 입력, kg/m³에서 1/m로의 근거 없는 변환과 소유자가 겹치는 물질 변경을 각각 사유와 함께 거절한다. 순수한 읽기는 원본을 바꾸지 않는다.

### P1 · 안개 관측과 무상태 입자

P0의 읽기 조건을 적용해 소광장을 해석식·격자·복셀로 읽는다. 광선 길이와 가림 깊이를 바꾸고 구름의 시야·그림자가 참조한 시점을 비교한다. 무상태 입자는 같은 원천의 표본을 필요한 영역에 다시 만든다. [Copperbend](../virtualized-representation/copperbend-fields.ko.md)의 토양·식생과 표시용 자료를 분리한 기존 사례도 대조한다.

**완료 근거**　[부분 광선](verification.ko.md#fog)에서 틀린 가시성 판정을 막는다. 같은 조건의 재생성은 같은 표본을 낸다. 카메라 수, 표시 해상도와 캐시 퇴출이 구름의 누적 이동이나 같은 날의 생육을 바꾸지 않는다.

### P2 · 모래의 이동과 서로 다른 실행 주기

P0의 소유권 규칙과 P1의 표현 전환을 결합한다. 물리 접촉, 지표에서 부유 입자로의 이동, 바람에 의한 수송, 재퇴적을 한 시계의 여러 주기로 평가한다. 충돌 이력과 귀속을 넘기고 출발·도착 양쪽의 변경을 함께 확정한다.

**완료 근거**　[모래 1 kg 사례](#s10)에서 퇴출·재방문·저장 복원과 재시도 후에도 지표 930 g, 공중 70 g이 남는다. 최종 위치와 각 원천의 기여가 맞으며 한쪽만 실패했을 때 어느 쪽도 변경되지 않는다. 구간 경계의 사건도 한 번만 센다.

### P3 · 물질·물리·구름·체적장과 빛의 결합

P1·P2의 결과를 이어서 관측용 광학 계수와 물질 수지를 함께 검증한다. 기존 Radiance와 Matter의 고유 규칙을 유지한다. 유체·입상체·응결 등 더 복잡한 해법과 파장별 광수송은 필요한 관측과 안정성 검사를 충족하는 경우에만 채택한다.

**완료 근거**　[여섯 도메인을 잇는 검증](#acceptance)에서 입력 하나를 바꿔 영향받아야 할 값과 그대로여야 할 값을 모두 대조한다. 단방향 외력과 양방향 교환을 구별하고 보존·경계·수렴 조건에 실패한 변경은 확정하지 않는다.

### P4 · 대규모 분포와 실행 비용

앞 단계의 입력과 기대값을 유지한 채 희소 저장, 계층형 통계, 장치별 분할과 스트리밍을 비교한다. 멀티 월드에서 상태와 변경 이력의 격리를 확인한다. 실시간·오프라인 관측과 실행 중 편집에서도 같은 계약을 사용한다.

**완료 근거**　관측 오차·상태 보존을 지키는 조건에서 활성 셀과 명시적 입자 수, 분포가 나타내는 양, 최대 상주량, 전송량과 프레임 시간 p95를 장치별로 기록한다. [§25의 규모](#s25)는 연구 목표다. 논리적 규모와 실제 계산한 수를 따로 보고한다.

<a id="s28"></a>

## 28. 검증 및 성공 기준

<a id="acceptance"></a>

**여섯 도메인을 함께 검증하는 입력**　같은 위치에 있는 모래와 구름, 같은 시계와 광원을 사용한다. 물리 접촉으로 모래가 떠오르면 Matter가 이동량을 확정한다. Particle이 그중 공중에 있는 몫을 표본으로 나타내고 Volumetric Field가 질량 밀도와 광학 계수를 제공한다. Cloud가 태양광 경로에 놓인 구름의 분포를 제공하면 Radiance가 관측자 쪽으로 오는 빛을 계산한다.

아래는 후속 통합 시험의 기대값이다. 출발 질량과 이동량은 [§10의 고정 입력](#s10)을 사용한다. 처음에는 광학 계산이 물질에 열을 되돌려 주지 않는 단방향 조건으로 둔다. 각 행은 초기 상태를 복원한 다음 한 조건씩 바꿔 비교한다.

| 바꿀 조건 | 달라져야 할 결과 | 유지하거나 거절해야 할 결과 |
| --- | --- | --- |
| 가림 깊이를 1 m에서 0.5 m로 줄인다. [선형 소광장](verification.ko.md#fog)을 사용한다. | 투과율 기준값이 약 0.367879에서 0.778801로 바뀐다. | 문턱 0.7의 판정은 거짓에서 참으로 바뀐다. 근거가 부족한 경로는 재계산하거나 미확정으로 남긴다. |
| 먼지를 입자로 그리던 영역 일부를 복셀로 전환한다. | 표시용 입자 수가 줄어든다. | 퇴적 전 지표 900 g과 공중 100 g을 유지한다. 겹친 표본과 복셀로 같은 소광을 두 번 더하지 않는다. |
| 일정한 힘 10 N을 0.1초 가한 접촉 기록을 같은 식별자로 다시 보낸다. | 중복임을 보고한다. | 총 충격량은 1 N·s다. 변형과 이동을 한 번만 반영한다. |
| 퇴적 직전에 카메라를 돌려 표시 타일을 해제한다. | 표시 자료가 사라진 동안에도 퇴적은 진행된다. | 복원 후 지표 930 g과 공중 70 g, 도착 위치가 일치한다. |
| 같은 구름을 보는 두 번째 카메라를 추가한다. | 관측 방향이 하나 늘어난다. | 같은 시각의 누적 이동은 한 시점으로 볼 때와 같다. |
| 구름만 태양광 경로 안으로 옮긴다. | 구름을 통과하는 직달광이 줄고 해당 지점의 그림자가 달라진다. | 모래의 질량과 충격량은 그대로다. |
| 두 광원의 총 발광량을 유지하며 켜진 위치만 바꾼다. | 한 광원만 비추는 반사 방향의 결과가 달라진다. | 두 광원을 같은 가중치로 읽는 원경 평균은 같다. 방향 정보가 없는 요약으로 반사를 확정하지 않는다. |
| 주기를 바꾸고 동일한 여섯 전달 사건을 재생한다. | 소비자 호출 횟수와 회당 처리량이 달라진다. | 같은 전체 구간의 합은 6 g이다. 경계의 사건이 누락되거나 중복되지 않는다. |

### 28.1 아키텍처 검증

| 검증 항목  | 성공 기준                             |
| ------ | --------------------------------- |
| 범용성    | 서로 다른 도메인이 공통 Field IR을 활용        |
| 합성 가능성 | 기존 연산의 합성으로 새로운 현상 구성             |
| 표현 독립성 | 동일한 Field를 복수 Representation으로 관측 |
| 실행 독립성 | 의미 정의를 유지하면서 실행 정책 변경             |
| 시간 독립성 | 서로 다른 실행 주기의 Field 결합             |
| 확장성    | 사용자 정의 Field 및 Solver 추가 가능       |

### 28.2 물리적 검증

| 검증 항목  | 측정 방법                       |
| ------ | --------------------------- |
| 질량 보존  | 초기·최종 질량 및 전달량 비교           |
| 운동량 보존 | 폐쇄계 및 외력 조건별 비교             |
| 수치 안정성 | 장시간 실행 및 극단 조건 테스트          |
| 해상도 수렴 | 해상도 증가에 따른 결과 비교            |
| 상태 전환  | Materialize/Aggregate 전후 오차 |
| 경계 조건  | 충돌 및 공간 경계 검증               |
| 재현성    | 동일 입력과 Seed에 따른 결과 비교       |

### 28.3 시각적 검증

| 검증 항목                     | 목표                  |
| ------------------------- | ------------------- |
| Photorealism              | 실제 자연현상과 유사한 시각적 특성 |
| Look Diversity            | 서로 다른 아트룩 구성 가능     |
| Temporal Stability        | 깜빡임 및 불연속 최소화       |
| Multi-scale Detail        | 근경부터 원경까지 자연스러운 표현  |
| Representation Transition | 전환 시 시각적 이질감 최소화    |
| Environmental Response    | 외력과 환경에 따른 일관된 반응   |

### 28.4 성능 검증

프레임 시간, 시뮬레이션 시간, GPU 메모리, 활성 셀 수, 명시적 입자 수, 논리적 분포 규모, 메모리 대역폭 및 근사 오차를 함께 측정한다.

해석해·독립 CPU 계산·검증된 오프라인 결과 중 같은 물리량을 재는 경로를 기준으로 삼는다. 기기와 백엔드, 해상도, 입력 기록, 시드와 예열 조건을 고정한다. 사용하는 장치가 달라지면 측정 결과를 분리한다.

<a id="modes"></a>

### 28.5 피처 전체의 개발과 판정

[개발 모드 규칙](../../../rules/development-mode/README.md)을 P0~P4 전체에 적용한다. 다음 절차는 향후 작업 기준이다. 실험 횟수는 개정 제안의 권장값이다.

| 단계 | 완료 조건 |
| --- | --- |
| 01 Ultra · 전체 분석 | 여섯 도메인의 기존 선언과 소비 경로를 대조하고, 재사용·변환·거절이 필요한 경우를 재현한다. |
| 02 Max · 통합 설계 | 모든 페이즈의 책임, 대안, 의존 관계, 실패 동작과 검증 입력을 함께 정한다. 보존·정확도 허용치와 백엔드별 비용 예산을 고정한다. |
| 03 Ultra · 통합 구현 | 설계 완료 후 한 요청에서 남은 페이즈를 모두 연결한다. 각 페이즈의 정상·거부·회귀 시험을 거쳐 다음 구현을 이어 가고, 마지막에 실제 소비 경로에서 통합 검증한다. |
| 04 Persistent · 측정과 개선 | 고정 입력으로 기준과 후보를 각각 5회 재생한다. 모든 실행에서 보존·판정·복원과 품질 기준을 지키고 프레임 시간 p95의 중앙값과 최대 상주량이 예산 안이면 종료한다. |
| 05 Ultra · 최종 교차 검증 | 다른 검증자가 같은 원시 입력과 독립 기준값으로 의미·품질·성능 결과를 재현한다. 미실행 필수 항목이 있으면 미완료로 기록한다. |

**04 중단 조건**　기준 측정에서 이미 통과하면 추가 변경 없이 끝낸다. 미달 항목의 변경안은 재개분을 포함해 최대 3개까지 검증한다. 한도 내에 모든 조건을 충족하지 못하면 미완료로 종료하고 입력, 마지막 결과, 미달 항목과 재개 조건을 남긴다.

<a id="s29"></a>

## 29. 주요 위험 요소 및 대응

| 위험 요소          | 대응 방향                           |
| -------------- | ------------------------------- |
| 과도한 추상화        | 서로 다른 실제 도메인으로 공통화 범위 검증        |
| 범용 연산의 성능 저하   | 실행 계획 최적화 및 전문화된 GPU Kernel     |
| 상태 전환 시 정보 손실  | Representation Contract 및 상태 보존 |
| 물리적 불안정성       | Solver별 안정성 조건과 오차 관리           |
| Field 간 순환 의존성 | 시간 단계 및 반복 Solver               |
| 공간적 불연속        | 경계 교환 및 보간                      |
| 시간적 깜빡임        | 결정론적 샘플링 및 Temporal Coherence   |
| GPU 메모리 한계     | Sparse Storage 및 Streaming      |
| 도메인별 요구사항 충돌   | 공통 인터페이스와 도메인 특수화 분리            |
| AI의 잘못된 함수 합성  | 타입, 단위, 제약 및 IR 검증              |
| 디버깅 복잡성        | Field Projection 및 메트릭 제공       |
| 기존 시스템과 중복     | 코드베이스 조사 및 기존 연산 재사용            |

가장 경계해야 할 것은 Virtualized Field라는 이름 아래 모든 시스템을 무리하게 하나의 구현으로 통합하는 것이다.

공통화의 목적은 도메인의 차이를 제거하는 것이 아니라, 도메인들이 공유하는 본질적인 구조와 연산을 재사용하는 데 있다.

<a id="s30"></a>

## 30. 궁극적인 목표

장기 목표는 [여섯 도메인](#domains)이 서로의 내부 저장 형식을 몰라도 같은 세계의 변화를 주고받을 수 있게 하는 것이다.

흙이 실제로 이동하고, 발자국이 물질의 변화로 남으며, 먼지가 바람을 따라 이동한다. 물이 흐르고 증발하며, 구름이 형성되고, 비가 내려 다시 지형과 물질에 영향을 준다.

빛은 이러한 환경을 통과하면서 산란하고 흡수된다.

동시에 현실에 존재하지 않는 물리 법칙, 수학적인 패턴, 예술적인 에너지와 움직임, 수억 개 규모의 입자 표현까지 동일한 기반에서 구성할 수 있다.

사용자는 모든 입자와 객체를 직접 정의하는 대신, 세계에 존재하는 상태와 분포, 변화 법칙 및 상호작용을 선언한다.

엔진은 이를 필요한 공간적·시간적 정밀도에서 구체화하고, 관측 목적에 적합한 형태로 표현한다.

<details>
<summary>첨부 참고 링크 4개</summary>

- [配音魔方 - 一键式配音创作平台](https://images.openai.com/static-rsc-4/kuvK4lOzGtDBmthxguzLHqzOq-YVFlNhVOLkE2RMxpFsP_XNXzCzXKLML9NspAyQyLuwWMaIO9NJMxULkvK_h-JO1oIWd8gVHNEECeVowgzuaApkxz2U8UJktkTCS9kzcI1eOZt9M1kOhhMTp-_LmTO6FsEwXe6kSirATYMTPrY?purpose=inline)
- [Leadership in the Face of Adversity](https://images.openai.com/static-rsc-4/-WP-pEJLSDuMs3OEelu1GdZqT8UOuZNbNBMhe2GCHWS2ImnoNxTj-ksaOmfVVKxp7ae1jyrrkty0IvU7L56zzCiE0r15GTXI5vkv1Losr23SvS8GhxPFAPvacd5fZrBM7IOmwNdv6L7L13abpmsrFSkmBd4Xoz5kndyQaZdAuaE?purpose=inline)
- [Energetic Particles Logo Reveal 4k :: Behance](https://images.openai.com/static-rsc-4/CbjE0d5mVZL6dKs4BH5eSyI4cpuHdlEJxwx-MULzvXTTatix4_BuKu3FgqHlUp-7zryXeOJUG7aGLW0DcSQg5kEqdVFnWg5C-3EcmoPUCWUi2YsyxhzD6ZJuyq6hLWQDVhUy6Usi61HAMvJn_8n2iZqu53xuzNK25_JWJHB1Gi8?purpose=inline)
- [20 Best AI Landscape Prompts â€” 4K Cinematic Nature & Scenery (2026)](https://images.openai.com/static-rsc-4/AuSoVie40KZ7S_MaAdYQ1lEruA-TTo8amp9Qs_3gcGBHMv5EX3Xl0JHttr041PG5CfeNu82aCuyhn65BI5VerTN67DqGdcSpRtXkcZF4QW5fHzW6LdZOWtrEeMETDTnBsMSaNxBDsCnjbN6gGXxEnk84jJT6UCk54krH2t8bGGk?purpose=inline)

</details>

<a id="s31"></a>

## 31. 최종 아키텍처 정의

가상화된 필드는 정의역에 따른 값과 분포, 그 값을 읽거나 변경하는 조건을 선언하는 공통 기반이다. 원본의 변경은 상태 소유자가 확정한다. 소비자는 관측 목적과 허용 오차를 정하고, 실행 환경은 이 조건을 지키는 표현과 계산 방법을 선택한다.

**EVERLIGHT — Declarative & Composable World Architecture**

| 기반 | 역할 |
| --- | --- |
| Entity | 개별 존재 |
| Collection | 집합과 관계 |
| Field | 상태와 분포 |
| Declarative IR & Function Composition | 의미와 변화 법칙의 선언 |
| Execution | 의존성, 실행 주기, 시간 구간, 변경의 확정과 폐기 |
| Observation | 관측 권한, 원본과 시점, 허용 오차와 정보 손실 |
| Virtualized Representation | 필요한 형태와 정밀도로 세계를 구체화 |
| 도메인별 규칙 | 광수송, 물질의 귀속과 이동, 입자 이력, 접촉, 구름 형성, 체적 적분 |
| 실행 환경 | Realtime · Offline |

### 핵심 철학

> 세계는 반드시 개별 객체의 집합일 필요가 없다.
>
> 세계는 공간과 시간에 존재하는 상태와 분포, 그리고 그 상태를 변화시키는 법칙으로 정의할 수 있다.
>
> 상태의 의미는 저장 구조와 실행 방식, 해상도 및 표현 방식으로부터 독립적이어야 한다.
>
> 우리는 세계를 직접 구성하는 대신, 세계가 구성되고 변화하는 조건을 선언한다.

**Define the field. Compose the laws. Materialize the world.**

### 개정 범위와 남은 검증

[첨부 원문](original.ko.txt)의 도식과 수식, 비용 예시를 정리하고 [현행 구현에 대한 리뷰](review.ko.md)를 반영했다. [회귀 시험과 검산](verification.ko.md)은 기존 기능의 범위를 보여 준다. 여섯 도메인의 통합 동작, 솔버의 수렴성, WebGPU와 WebGL 2의 실제 품질·비용은 후속 검증 대상이다. 이번 개정에서는 신규 공개 API나 패키지 경계를 확정하지 않았다.
