# **Everlight — Composable Learning System**

> 실행 가능한 지식을 학습하고, 학습된 지식을 합성하며, 합성된 지식을 다시 발전시키는 선언형 학습 시스템.

**첫 적용 사례는 [Poly Haven 머티리얼 재현](#poly-haven)이다.** 참조 표면의 색과 요철을 만드는 규칙을 학습하고, 그 규칙을 다른 재질에 다시 합성할 수 있는지 확인한다.

2027-01-01 · 개념 제안 · [첫 리뷰와 Poly Haven 적용 방안](review.ko.md) · [재현 실험](verification.ko.md) · [첨부 원문](original.ko.txt) · [개발 피처 목록](../README.md)

원문 20장의 데모 순서를 첫 적용 사례에 맞춰 조정했다. 아래 API와 로드맵은 검토안이며, 구현 및 실험 결과는 포함하지 않는다.

| 항목         | 내용                                |
| ---------- | --------------------------------- |
| 제안 명칭      | Composable Learning               |
| 소속         | Everlight Engine                  |
| 구현 환경      | TypeScript Native                 |
| 학습 대상      | Intermediate Representation (IR)  |
| 실행 환경      | Multi World / Multi Rate          |
| 학습 방식      | 휴리스틱 탐색, 프로그램 합성, 진화 연산, AI 기반 탐색 |
| 최종 산출물     | 실행 및 합성 가능한 IR                    |
| 외부 AI 의존성  | 선택적                               |
| Python 의존성 | 필수 아님                             |

## **1. 제안 배경**

기존 머신러닝 시스템은 주로 신경망의 파라미터를 최적화하여 문제를 해결한다.

그러나 지식은 반드시 신경망의 가중치로 표현될 필요가 없다. 함수, 수학적 표현, 조건, 규칙, 관계, 알고리즘 역시 지식을 표현하는 수단이다.

Everlight는 이미 선언형 IR과 함수 합성을 중심으로 시스템을 구성하고 있다. 따라서 IR을 단순한 프로그램의 중간 표현이 아닌, 학습과 최적화가 가능한 모델로 확장할 수 있다.

또한 Multi World, Multi Rate, Progressive IR, Semantic Query, Custom Metrics 등의 아키텍처는 학습 시스템을 구축하기 위한 기반으로 활용할 수 있다.

본 제안은 이러한 기존 아키텍처를 활용하여 엔진 내부에서 독립적으로 학습하고, 학습된 결과를 엔진의 구성 요소로 재사용할 수 있는 Composable Learning System을 구축하는 것을 목적으로 한다.

## **2. 핵심 철학**

**Knowledge is executable. Knowledge is composable. Knowledge is learnable.**

지식은 실행 가능하고, 합성 가능하며, 학습 가능해야 한다.

Composable Learning에서는 프로그램과 학습된 모델을 별개의 표현 체계로 구분하지 않는다.

| 생성 방식          | 결과물 |
| -------------- | --- |
| 사람이 설계한 지식     | IR  |
| AI가 생성한 지식     | IR  |
| 실험을 통해 발견한 지식  | IR  |
| 기존 지식을 합성한 결과  | IR  |
| 최적화를 통해 개선한 지식 | IR  |

모든 결과물은 동일한 IR 표현 체계 안에서 관리된다.

프로그램과 모델의 차이는 표현 방식이 아니라 그것을 생성하고 검증한 과정에 있다.

## **3. 설계 헌법**

Composable Learning은 다음 원칙을 따른다.

| 원칙                      | 정의                           |
| ----------------------- | ---------------------------- |
| IR as Model             | 실행 가능한 IR을 학습 모델로 취급한다.      |
| Composition First       | 학습된 지식은 다른 지식과 합성할 수 있어야 한다. |
| Semantic Preservation   | 모델 변형 과정에서 타입과 의미적 제약을 보존한다. |
| Learning as Declaration | 학습 과정 자체도 선언형으로 표현한다.        |
| Evaluation First        | 모든 학습 결과는 관측 가능한 근거로 평가한다.   |
| Runtime Native          | 학습 결과는 엔진에서 직접 실행할 수 있어야 한다. |
| AI Optional             | 외부 AI 없이도 기본적인 학습이 가능해야 한다.  |
| Knowledge Reuse         | 검증된 지식을 새로운 문제에 재사용한다.       |
| Strategy Agnostic       | 특정 학습 알고리즘을 강제하지 않는다.        |
| Progressive Learning    | 기존 지식을 유지하면서 점진적으로 개선한다.     |
| Reproducibility         | 실험 조건과 학습 결과를 재현할 수 있어야 한다.  |

## **4. 전체 시스템 아키텍처**

학습된 IR은 실행 환경에 배포되거나 지식 라이브러리에 등록되어 다음 학습에 재사용된다.

전체 시스템은 다음 책임 영역으로 구성한다.

| 시스템                   | 책임            |
| --------------------- | ------------- |
| Learning Declaration  | 학습 의도 및 조건 정의 |
| Model System          | 학습 대상 IR 관리   |
| Search Engine         | 후보 생성 및 탐색    |
| Composition Engine    | 지식 합성 및 재구성   |
| Experiment Runtime    | 멀티 월드 실험 실행   |
| Evaluation System     | 결과 측정 및 평가    |
| Verification System   | 안정성 및 일반화 검증  |
| Knowledge Library     | 학습된 지식의 축적    |
| Learning Orchestrator | 전체 학습 과정 관리   |

## **5. IR as Model**

### **5.1 모델의 정의**

모델은 입력과 상태를 기반으로 결과를 생성하는 실행 가능한 표현이다.

$$
y = M(x,s)
$$

- $M$: 실행 가능한 IR 모델
- $x$: 관측 및 입력
- $s$: 환경 또는 모델의 상태
- $y$: 판단, 예측, 행동 또는 계산 결과

모델의 내부 표현은 제한하지 않는다.

수학적 함수, 조건문, 상태 머신, 필드, 쿼리, 행동 정책, 신경망 호출 등이 모두 모델의 구성 요소가 될 수 있다.

### **5.2 학습 가능한 영역**

| 영역             | 학습 대상         |
| -------------- | ------------- |
| Parameter      | 상수, 가중치, 임계값  |
| Operation      | 연산 및 함수 선택    |
| Structure      | 노드와 연결 관계     |
| Condition      | 판단 조건 및 분기    |
| Composition    | 모델 간 합성 구조    |
| Representation | 관측 및 데이터 표현   |
| State          | 기억 및 상태 관리 방식 |
| Policy         | 행동 결정 전략      |
| Execution      | 실행 계획 및 자원 사용 |
| Strategy       | 학습 방법 자체      |

기존 수치 최적화에서 나아가 모델의 구조와 표현 방식까지 탐색할 수 있도록 한다.

### **5.3 모델 변형 예시**

- Generation 0 — 단순한 거리 기반 판단
- Generation 100 — 다중 조건 기반 판단
- Generation N — 학습된 모델의 합성

학습은 모델을 구성하는 상수만 변경하는 것이 아니라, 문제 해결에 필요한 새로운 연산 관계를 발견하는 과정이 된다.

단, 구조가 복잡해지는 것이 반드시 학습의 성공을 의미하지는 않는다. 동일한 성능을 더 단순한 구조로 달성하는 것 역시 중요한 학습 결과다.

## **6. Declarative Learning**

학습 과정 자체를 선언형 IR로 표현한다.

다음 코드는 제안하는 API의 개념적 예시다.

```typescript
learn({
    model: candidate(initialModel),

    environment: multiWorld({
        count: 1024,
        variation: procedural(),
        execution: headless()
    }),

    observation: compose(
        query(worldState),
        query(spatialContext),
        query(history)
    ),

    objective: maximize(
        successRate,
        efficiency,
        adaptability
    ),

    constraints: [
        maxExecutionTime(),
        maxMemoryUsage(),
        maxModelComplexity(),
        preserveSemantics()
    ],

    strategy: compose(
        generate(),
        mutate(),
        recombine(),
        evaluate(),
        select(),
        simplify()
    ),

    termination: any(
        convergence(),
        budgetExceeded(),
        targetAchieved()
    ),

    output: registerKnowledge()
})
```

학습 시스템은 특정 문제나 도메인에 종속되지 않는다.

게임 AI를 학습하는 것과 수학적 표현을 최적화하는 것, 렌더링 전략을 탐색하는 것 모두 동일한 학습 선언 체계를 활용할 수 있어야 한다.

## **7. Search & Optimization**

### **7.1 학습 전략**

학습 전략은 교체 및 합성이 가능한 구성 요소로 제공한다.

| 전략                    | 목적               | 우선순위 |
| --------------------- | ---------------- | ---- |
| Random Search         | 초기 탐색 및 기준 성능 확보 | P0   |
| Grid Search           | 제한된 파라미터 공간 탐색   | P0   |
| Hill Climbing         | 국소적 성능 개선        | P0   |
| Genetic Algorithm     | 후보 집단의 진화        | P1   |
| Genetic Programming   | IR 구조 진화         | P1   |
| Symbolic Regression   | 수학적 표현 발견        | P1   |
| Simulated Annealing   | 국소 최적점 탈출        | P1   |
| Monte Carlo Search    | 행동 및 전략 탐색       | P2   |
| Bayesian Optimization | 고비용 실험의 효율적 탐색   | P2   |
| Quality Diversity     | 다양한 우수 모델 확보     | P2   |
| Coevolution           | 상호작용하는 모델의 동시 진화 | P2   |
| LLM-guided Search     | 의미론적 구조 탐색       | P2   |
| Meta Learning         | 학습 전략 최적화        | P3   |

특정 알고리즘을 Composable Learning의 본질로 규정하지 않는다.

Composable Learning은 이러한 학습 알고리즘들을 동일한 IR 및 실험 체계 안에서 활용하는 상위 아키텍처다.

### **7.2 IR 변형 연산**

```typescript
mutate(parameter)
mutate(operation)
mutate(condition)
mutate(connection)

insert(operation)
remove(operation)
replace(operation)

recombine(modelA, modelB)
compose(modelA, modelB)

simplify(model)
prune(model)
specialize(model)
generalize(model)
```

변형 과정에서는 문자열 기반 소스 코드 수정 대신 구조화된 IR을 활용한다.

이를 통해 타입, 연산의 입력과 출력, 의존성, 부작용, 실행 제약 등을 검사하면서 유효한 후보 모델을 생성할 수 있다.

### **7.3 탐색 공간의 선언**

모든 IR 영역을 무제한으로 변경하도록 허용하지 않는다.

```typescript
searchSpace({
    parameters: range(0, 100),

    operations: allow(
        add,
        multiply,
        clamp,
        distance,
        weighted,
        when
    ),

    structure: {
        maxDepth: 12,
        maxNodes: 128
    },

    preserve: [
        inputContract,
        outputContract,
        semanticConstraints
    ]
})
```

사용자는 학습 대상과 변경 가능한 영역을 선언한다. 시스템은 해당 범위 내에서 후보를 탐색한다.

## **8. Multi World Learning**

Multi World는 Composable Learning의 핵심 실행 인프라로 활용한다.

하나의 모델을 순차적으로 실험하는 것이 아니라, 다수의 후보 모델을 격리된 월드에서 실행하고 평가한다.

후보 IR을 비교할 때는 각 월드를 동일한 초기 상태에서 시작한다.

### **8.1 월드 실행 전략**

| 기능                    | 목적                |
| --------------------- | ----------------- |
| World Clone           | 동일 조건의 실험 환경 생성   |
| World Snapshot        | 초기 상태 저장 및 복원     |
| World Isolation       | 후보 간 상태 오염 방지     |
| Shared Resources      | 불변 에셋 및 데이터 공유    |
| Headless Execution    | 렌더링 없는 학습 실행      |
| Multi Rate            | 시스템별 실행 주기 조절     |
| Seed Control          | 실험 재현성 확보         |
| World Pool            | 월드 재사용 및 생성 비용 절감 |
| Progressive Injection | 후보 IR의 동적 적용      |
| Batch Execution       | 다수의 실험을 일괄 처리     |

Multi World의 존재 자체가 병렬 실행을 보장하지는 않는다. 실제 병렬성은 워커, 스케줄러, 데이터 격리 및 실행 계획에 의해 결정된다.

### **8.2 환경의 절차적 생성**

동일한 환경만 반복적으로 학습하면 해당 환경에 특화된 모델이 생성될 수 있다.

이를 방지하기 위해 Everlight의 절차적 생성 시스템을 학습 환경 생성에 활용한다.

```typescript
environment(
    compose(
        terrainVariation(),
        entityDistribution(),
        resourceDistribution(),
        weatherVariation(),
        initialStateVariation()
    )
)
```

환경 자체도 합성 가능한 IR이므로 학습 대상뿐 아니라 학습에 사용되는 세계 역시 선언형으로 구성할 수 있다.

## **9. Evaluation System**

학습의 성공 여부는 관측 가능한 메트릭으로 판단한다.

### **9.1 다목적 최적화**

단일 점수를 최대화하는 것만으로는 실제 사용에 적합한 모델을 얻기 어렵다.

$$
F(M)=Q(M)-\lambda C(M)-\mu R(M)
$$

여기서 $Q$는 결과 품질, $C$는 실행 비용, $R$은 위험 또는 제약 위반에 대한 비용이다.

필요에 따라 가중합뿐 아니라 Pareto 최적화와 제약 기반 최적화를 제공한다.

| 평가 영역          | 메트릭 예시          |
| -------------- | --------------- |
| Quality        | 정확도, 성공률, 결과 품질 |
| Performance    | 실행 시간, 처리량      |
| Resources      | CPU, GPU, 메모리   |
| Complexity     | IR 노드 수, 연산 깊이  |
| Robustness     | 환경 변화에 대한 안정성   |
| Generalization | 미학습 환경에서의 성능    |
| Safety         | 제약 위반 횟수        |
| Diversity      | 후보 모델 간 행동 다양성  |

### **9.2 Pareto Frontier**

품질과 실행 비용을 함께 비교해, 다른 후보가 두 기준 모두에서 같거나 더 좋고 적어도 하나에서 더 좋은 경우에만 해당 후보를 제외한다.

항상 하나의 최고 모델만 선택할 필요는 없다.

모바일, 데스크톱, 서버, 오프라인 렌더러 등 실행 환경에 따라 서로 다른 비용과 품질 특성을 가진 모델을 선택할 수 있도록 한다.

이는 Everlight의 Virtualized 아키텍처와도 연결될 수 있다.

## **10. Composable Knowledge Library**

Composable Learning의 장기적인 가치는 학습된 모델 하나가 아니라 지식의 축적에 있다.

검증된 IR은 독립적인 지식 단위로 등록하고 관리한다.

### **10.1 지식 메타데이터**

학습된 모델은 다음 정보를 포함해야 한다.

| 속성             | 설명                 |
| -------------- | ------------------ |
| Identity       | 모델 식별자 및 버전        |
| Semantics      | 모델의 의미와 목적         |
| Contract       | 입력, 출력, 단위 및 상태 제약 |
| Representation | 실행 가능한 IR          |
| Dependencies   | 참조하는 함수 및 모델       |
| Provenance     | 생성 및 학습 이력         |
| Evaluation     | 평가 결과 및 메트릭        |
| Environment    | 학습 및 검증 환경         |
| Cost           | 실행 비용 특성           |
| Compatibility  | 합성 가능한 인터페이스       |
| Limitations    | 확인된 실패 조건 및 한계     |

모델을 단순히 저장하는 것이 아니라 어떤 조건에서 유효한 지식인지를 함께 저장한다.

### **10.2 지식 재사용**

```typescript
compose(
    knowledge("spatial-perception"),
    knowledge("risk-evaluation"),
    knowledge("resource-planning"),
    knowledge("decision-policy")
)
```

새로운 문제에 직면했을 때 기존 모델을 검색하고 합성한 뒤, 부족한 영역만 추가로 학습한다.

이를 통해 이전 학습에 소비한 연산과 경험을 다음 학습에 활용할 수 있다.

## **11. Quality Diversity Learning**

최고 점수를 기록한 모델 하나만 보존하는 방식은 다양한 해결 가능성을 잃을 수 있다.

Composable Learning에서는 서로 다른 특성을 가진 우수 모델을 함께 축적하는 Quality Diversity 방식도 지원한다.

예를 들어 MAP-Elites 방식으로 행동 특성별 우수 모델을 보존할 수 있다.

예를 들어 게임 NPC의 행동 모델을 학습한다면 공격적인 모델, 방어적인 모델, 탐색적인 모델, 자원 효율적인 모델을 각각 확보할 수 있다.

이러한 모델들은 게임 디자인의 재료가 된다.

수백 개의 캐릭터와 행동 패턴을 직접 설계하는 대신, 다양한 행동 특성을 가진 모델을 생성하고 그중 게임에 적합한 모델을 선택하거나 합성할 수 있다.

## **12. AI-Guided Learning**

외부 LLM은 학습 시스템의 필수 구성 요소가 아니라 탐색 공간을 확장하는 선택적 구성 요소로 활용한다.

일반적인 탐색은 TypeScript 내부에서 반복적으로 수행한다.

AI는 기존 탐색 공간에서 발견하기 어려운 새로운 규칙, 수학적 표현, 연산 구조, 관측 방식 등을 제안한다.

AI가 개입할 수 있는 조건 역시 선언형으로 구성한다.

```typescript
when(
    any(
        stagnation(),
        insufficientDiversity(),
        unexplainedFailure()
    ),
    requestDiscovery(agent)
)
```

AI가 제안한 모델은 다른 후보 모델과 동일한 검증 과정을 거쳐야 한다.

AI의 판단을 학습 성공의 근거로 사용하지 않는다. 실제 실험 결과를 기준으로 판단한다.

## **13. 기존 강화학습 시스템과의 관계**

Composable Learning은 기존 Python 기반 강화학습 시스템을 대체하지 않는다.

두 시스템은 동일한 환경과 관측, 행동, 평가 인터페이스를 공유하는 상호 보완적 관계로 구성한다.

| 구분     | Reinforcement Learning | Composable Learning |
| ------ | ---------------------- | ------------------- |
| 기본 구현  | 기존 Python 환경           | TypeScript Native   |
| 주요 모델  | 신경망 정책 등               | 실행 가능한 IR           |
| 최적화 대상 | 정책 및 가치 함수             | 파라미터, 규칙, 구조, 정책    |
| 주요 방식  | 보상 기반 학습               | 탐색, 합성, 진화, 최적화     |
| 학습 환경  | Multi World            | Multi World         |
| 평가     | Reward / Metrics       | Objective / Metrics |
| 결과물    | 학습된 정책                 | 학습된 IR              |
| 외부 AI  | 선택적                    | 선택적                 |

강화학습과 휴리스틱 탐색은 완전히 배타적인 개념이 아니다. IR 정책 역시 보상을 기준으로 학습할 수 있다.

### **Hybrid Learning**

두 학습 체계를 합성하는 것도 허용한다.

```typescript
compose(
    symbolicPerception,
    neuralPrediction,
    learnedHeuristic,
    ruleBasedConstraint,
    actionPolicy
)
```

신경망이 효과적인 영역에서는 신경망을 사용하고, 규칙과 알고리즘이 효과적인 영역에서는 IR을 사용한다.

특정 기술을 강제하지 않고 문제에 적합한 표현을 선택한다.

## **14. Meta Learning**

학습 과정 역시 IR로 표현할 수 있다면, 학습 전략 자체도 학습의 대상이 될 수 있다.

메타러닝에서는 어떤 변형 연산이 효과적인지, 어떤 탐색 전략이 특정 문제에 적합한지, 실험 자원을 어떻게 배분해야 하는지를 최적화한다.

궁극적으로 시스템은 문제 해결 방법뿐 아니라 문제를 해결하는 방법을 발견하는 과정까지 개선할 수 있다.

단, 무제한적인 자기 수정은 허용하지 않는다. 학습 예산, 수정 가능 영역, 평가 기준 및 상위 안전 제약은 독립적으로 관리한다.

## **15. 주요 활용 영역**

Composable Learning은 게임 AI 전용 시스템이 아니다.

| 도메인                        | 학습 및 최적화 대상     |
| -------------------------- | --------------- |
| Gameplay AI                | 행동, 판단, 전략      |
| Gameplay Ability           | 스킬 조합 및 효과      |
| Game Balance               | 난이도, 보상, 성장 곡선  |
| Procedural Modeling        | 형태 생성 규칙        |
| Procedural Landscape       | 지형 및 식생 분포      |
| Material                   | 수학적 텍스처 표현      |
| Rendering                  | 컬링, LOD, 샘플링 전략 |
| Virtualized Representation | 표현 선택 및 전환 정책   |
| Virtualized Field          | 필드 근사 및 갱신 전략   |
| Virtualized Radiance       | 조명 캐싱 및 샘플링     |
| Physics                    | 솔버 선택 및 근사 연산   |
| Animation                  | 움직임 및 제어 정책     |
| Navigation                 | 경로 및 군집 이동      |
| Game Server                | 자원 할당 및 스케줄링    |
| Engine Runtime             | 실행 계획 및 병렬화 전략  |

특히 엔진 내부의 최적화 문제에 활용할 수 있다는 점이 중요하다.

개발자가 모든 환경에 적합한 최적의 알고리즘을 직접 설계하는 대신, 여러 후보 알고리즘을 생성하고 실제 벤치마크를 통해 적합한 전략을 발견할 수 있다.

## **16. 함수 및 연산 체계**

다음 함수들은 구현을 강제하는 목록이 아니라 필요한 의미론적 역량을 정의하기 위한 후보군이다.

| 카테고리           | 함수 후보                                              |
| -------------- | -------------------------------------------------- |
| Learning       | `learn`, `train`, `refine`, `discover`             |
| Model          | `model`, `candidate`, `population`, `ensemble`     |
| Generation     | `generate`, `sample`, `initialize`, `seed`         |
| Mutation       | `mutate`, `insert`, `replace`, `remove`, `perturb` |
| Composition    | `compose`, `recombine`, `merge`, `specialize`      |
| Search         | `explore`, `exploit`, `search`, `optimize`         |
| Selection      | `select`, `rank`, `filter`, `elite`, `pareto`      |
| Evaluation     | `evaluate`, `measure`, `score`, `benchmark`        |
| Objective      | `maximize`, `minimize`, `target`, `constraint`     |
| Experiment     | `experiment`, `trial`, `replicate`, `simulate`     |
| Environment    | `variation`, `snapshot`, `restore`, `clone`        |
| Verification   | `validate`, `verify`, `compare`, `regression`      |
| Simplification | `simplify`, `prune`, `compress`, `canonicalize`    |
| Knowledge      | `register`, `retrieve`, `reuse`, `transfer`        |
| Termination    | `convergence`, `stagnation`, `budget`, `until`     |
| Meta Learning  | `adapt`, `tuneStrategy`, `allocateBudget`          |

기존 엔진에 동일하거나 유사한 의미를 가진 함수가 존재한다면 신규 함수를 생성하기보다 기존 함수를 재사용하고 합성하는 것을 우선한다.

## **17. 학습 관측 및 디버깅**

학습은 블랙박스 형태로 실행되어서는 안 된다.

에디터 및 CLI를 통해 학습의 진행 상태와 모델의 변화 과정을 관측할 수 있어야 한다.

### **Learning Inspector**

아래는 에디터 시안에 사용한 예시 수치다. 248세대까지 후보를 약 25만 3천 회 평가했고 최고 적합도는 0.962라고 가정한다.

| 후보 | 적합도 | IR 노드 수 |
| --- | ---: | ---: |
| 0248-A | 96.2% | 42 |
| 0248-B | 93.8% | 26 |
| 0248-C | 91.5% | 18 |

관측 가능한 정보에는 학습 세대, 후보 모델, 모델 계보, IR Diff, 평가 결과, 실패 원인, 실행 비용, 환경별 성능, 지식 재사용 이력 등이 포함된다.

기존 화이트보드 기반 에디터에서는 이러한 정보를 모델 그래프, 월드 뷰포트, 메트릭 차트 등의 독립적인 캔버스 오브젝트로 표현할 수 있다.

## **18. 검증 및 안정성**

학습된 모델을 실제 엔진에 적용하기 전 다음 검증을 수행한다.

| 검증                    | 목적               |
| --------------------- | ---------------- |
| Type Validation       | 타입 및 인터페이스 검증    |
| Semantic Validation   | 의미적 제약 보존        |
| Deterministic Test    | 재현 가능한 결과 확인     |
| Resource Validation   | 실행 시간 및 메모리 제한   |
| Holdout Evaluation    | 미학습 환경 검증        |
| Stress Test           | 극단적 환경에서의 안정성    |
| Regression Test       | 기존 기능 및 성능 저하 확인 |
| Composition Test      | 다른 모델과의 합성 검증    |
| Complexity Validation | 불필요한 구조 팽창 방지    |

학습 과정에서는 다음 문제를 특히 고려해야 한다.

- **Reward Hacking:** 실제 목적과 다른 방식으로 평가 점수만 높이는 문제.
- **Overfitting:** 특정 월드 또는 시드에서만 효과적인 모델.
- **Program Bloat:** 성능 개선 없이 IR 구조가 지속적으로 복잡해지는 문제.
- **Semantic Drift:** 반복적인 변형 과정에서 모델의 본래 의미가 변경되는 문제.
- **Search Explosion:** 합성 가능한 함수의 증가에 따라 탐색 공간이 급격히 확대되는 문제.
- **Knowledge Pollution:** 검증되지 않은 모델이 지식 라이브러리에 축적되는 문제.

학습 모델은 실행 예산과 허용된 부작용을 제한하고, 검증된 모델만 운영 환경에 승격할 수 있도록 한다.

## **19. 개발 로드맵**

| 페이즈 | 목표 | 범위 |
| --- | --- | --- |
| P0 · Learning Foundation | 학습 시스템의 최소 기반 | IR 모델과 학습 선언, 파라미터 탐색과 Hill Climbing, Multi World 실험, 메트릭 기반 평가, 시드와 실험 재현성 |
| P1 · Structural Learning | IR 구조 학습 | 타입 안전한 IR 변형, Genetic Programming, 모델 교차와 합성, Symbolic Regression, IR 단순화와 검증 |
| P2 · Knowledge Ecosystem | 지식 축적과 재사용 | Knowledge Library, 모델 계보와 버전 관리, Quality Diversity, 다목적 최적화, 학습 관측 에디터 |
| P3 · Hybrid Intelligence | 학습 체계의 결합 | LLM-guided Discovery, 기존 강화학습 시스템 연동, 신경망과 IR의 합성, 다중 모델 공동 학습 |
| P4 · Meta Learning | 학습 전략 최적화 | 학습 전략 IR, 적응형 탐색, 실험 자원 자동 배분, 도메인 간 지식 전이 |

## **20. 첫 적용 사례와 검증 후보**

<a id="poly-haven"></a>

### 첫 적용 사례 — Poly Haven 머티리얼 재현

Poly Haven의 참조 표면과 Everlight가 만든 표면을 나란히 놓는다. 정면에서 색이 비슷해 보여도 옆에서 빛을 비추면 한쪽의 작은 돌기가 밋밋하게 보일 수 있다. 학습한 요철 규칙을 적용했을 때 밑색은 그대로 유지되고, 빛이 움직일 때 드러나는 표면의 굴곡이 참조에 얼마나 가까워지는지 비교한다.

**검증할 가설**은 한 재질에서 학습한 함수와 노이즈 조합을 편집 가능한 IR로 저장하면, 다른 재질에서도 그 일부를 꺼내 합성하고 필요한 부분만 다시 학습할 수 있다는 것이다.

#### 비교 방법 제안

1. **기준을 고정한다.** [Poly Haven 목록](../procedural-material/catalog/polyhaven-878.tsv)에서 기존 [재질 비교 기록 · 02 작업본](../spatial-analysis/baseline.ko.md#L23) (`../composition-search/material-04b.ko.md`)이 있는 `concrete_debris`를 예시로 삼는다. 참조 맵은 평가에만 쓰고, [기존 절차적 재질 선언](../procedural-material/catalog/progress.ko.md)과 학습 후보를 같은 물리 크기·시드·카메라·조명으로 렌더링한다.
2. **구조와 수치를 함께 비교한다.** [함수 합성 자동 탐색 제안 · 02 작업본](../spatial-analysis/baseline.ko.md#L22) (`../composition-search/proposal.ko.md`)을 바탕으로 안료와 요철을 만드는 함수의 연결과 계수를 탐색한다. 저해상도에서 안료만 조정한 후보가 앞서도 고해상도에서 요철이 부족할 수 있다. 합성한 결과를 다시 실행해 색·거칠기·법선 오차와 IR 노드 수, 실행 비용을 함께 기록한다.
3. **편집과 복원을 확인한다.** 학습한 선언에서 요철 깊이(`normalDepthM`)만 바꾼다. 밑색은 유지되면서 비스듬한 빛 아래 굴곡이 달라져야 한다. 값을 되돌리면 이전 결과가 재현돼야 한다.
4. **다른 재질에 재사용한다.** 학습에서 제외한 재질에 저장한 요철 규칙을 합성한다. 같은 평가 횟수로 처음부터 탐색한 경우와 비교해 품질과 비용을 기록한다. 후보 선정에 쓰지 않은 조명과 시점에서도 두 결과를 대조한다.

결과물은 **다시 실행하고 편집할 수 있는 재질 IR, 학습 계보와 재현 조건, 기존 선언·학습 결과·재사용 결과의 비교 자료**다. 원본 텍스처 없이 실행할 수 없거나, 조명을 바꾸면 개선이 사라지거나, 저장한 규칙을 다른 재질에 합성할 수 없다면 해당 항목은 미달로 기록한다. 대상 재질의 범위와 정량 합격선은 기준 측정 후 정한다.

### 후속 검증 후보

| 후보 | 검증할 내용 |
| --- | --- |
| Symbolic Discovery | 관측 데이터를 설명하는 수학식을 IR로 발견하고 단순화한다. 학습에 쓰지 않은 데이터로 수치 오차를 확인한다. |
| Autonomous Navigation | 다양한 장애물 환경에서 목표까지 이동하는 정책을 학습하고 기존 알고리즘과 성공률·거리·계산 비용을 비교한다. |
| Engine Optimization | 대규모 인스턴싱에서 시각적 오차 한도를 지키면서 실행 비용을 줄이는 LOD와 컬링 정책을 탐색한다. |

## **21. 성공 기준**

초기 구현은 다음 조건을 충족하는 것을 목표로 한다.

| 검증 항목               | 성공 조건                     |
| ------------------- | ------------------------- |
| Native Learning     | Python 및 외부 LLM 없이 학습 가능  |
| Executable Model    | 학습 결과를 엔진에서 직접 실행         |
| Structural Learning | 파라미터뿐 아니라 IR 구조 개선        |
| Parallel Evaluation | 격리된 다수의 월드에서 후보 평가        |
| Reproducibility     | 동일 조건의 실험 재현              |
| Knowledge Reuse     | 기존 학습 모델을 새로운 모델에 합성      |
| Generalization      | 미학습 환경에서도 유효한 성능 확보       |
| Efficiency          | 기준 탐색 방식 대비 평가 비용 측정 및 개선 |
| Observability       | 학습 과정과 모델 변경 이력 확인        |
| Compatibility       | 기존 강화학습 및 엔진 시스템과 공존      |

구체적인 처리량과 성능 목표는 기존 엔진의 벤치마크를 확보한 이후 설정한다.

## **22. 구현 전 검토 사항**

본 제안서는 지금까지 논의된 Everlight 아키텍처를 기반으로 작성한 개념 설계이며, 실제 코드베이스를 검사한 결과는 아니다.

구현에 앞서 기존 IR의 타입 시스템, 변형 가능성, Multi World의 격리 수준, Progressive IR의 적용 방식, 메트릭 수집 구조, Python 강화학습 연동 인터페이스를 확인해야 한다.

제안된 함수와 시스템 명칭은 확정된 API가 아니다. 기존 구현을 우선적으로 재사용하며, 실제로 부족한 의미론적 역량만 추가한다.

또한 Composable Learning은 본 제안에서 사용하는 아키텍처 명칭이다. 프로그램 합성, 유전 프로그래밍, 기호 회귀, 휴리스틱 탐색, 메타러닝 등 기존 연구 분야의 성과를 통합하는 방향이며, 독립적인 신규 학습 알고리즘이라고 주장하지 않는다.

## **23. 궁극적인 비전**

선언, 합성, 실행, 관측, 평가, 학습이 동일한 IR 생태계에서 순환한다.

Everlight는 단순히 사람이 프로그램을 작성하는 엔진에서, 새로운 프로그램과 지식을 발견할 수 있는 엔진으로 발전한다.

함수는 지식을 표현하는 어휘가 된다.

IR은 실행 가능한 모델이 된다.

합성은 새로운 지식을 구성하는 수단이 된다.

월드는 실험실이 된다.

메트릭은 학습의 근거가 된다.

그리고 학습된 지식은 다시 엔진의 구성 요소가 된다.

**Composable Learning**

*Learn knowledge. Compose knowledge. Execute knowledge.*

최종적으로 추구하는 것은 모든 문제의 해결 방법을 미리 구현해 놓은 엔진이 아니다.

새로운 문제가 주어졌을 때 기존 지식을 활용하고, 부족한 지식을 발견하며, 발견한 지식을 다시 축적할 수 있는 엔진이다.

이는 Everlight가 추구해 온 철학의 자연스러운 확장이다.

> 수천 개의 기능을 가진 엔진보다, 수천 개의 기능을 자연스럽게 만들어낼 수 있는 엔진.
>
> 그리고 이제는 그 기능을 스스로 발견하고 개선할 수 있는 엔진.
