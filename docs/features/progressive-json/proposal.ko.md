# Progressive JSON & AI-Native Live Game Development
## AI 의사결정 기반 초고속 실시간 게임 개발 아키텍처 도입 제안서

## 1. 제안 배경

우리 엔진은 선언형 프로그래밍과 함수 합성을 근본적인 설계 철학으로 삼으며, 게임의 모든 기능을 분석 가능하고 직렬화 가능한 선언으로 표현하는 것을 목표로 한다.

게임 로직, UI, 렌더링, 물리, 에셋, 애니메이션, 전투, AI, 오디오, 환경, 시스템 및 패키지 자체를 합성 가능한 구조로 제공한다.

TypeScript를 기본 개발 언어로 사용하되, JSON, YAML 등의 데이터 표현 형식으로도 동일한 게임을 구성할 수 있도록 한다.

이러한 아키텍처의 특성을 활용하여 **Progressive JSON Processing, AI Decision-Driven Development, Live Composition을 엔진과 CLI의 네이티브 기능으로 도입**할 것을 제안한다.

본 제안의 핵심은 단순히 JSON을 실시간으로 처리하거나 게임의 핫 리로드를 지원하는 것이 아니다.

GPT Decision API, JEV와 같은 AI 기반 의사결정 및 구조화된 출력 기술을 활용하여, AI가 대량의 구현 코드를 생성하지 않고도 게임을 실시간으로 구성하고 발전시킬 수 있는 개발 체계를 구축하는 것이다.

AI의 응답이 생성되는 동안 게임 세계가 실제로 변화하고, 개발자는 게임을 플레이하면서 지속적으로 게임을 제작하고 수정할 수 있어야 한다.

---

## 2. 핵심 비전

**게임 개발 속도를 AI의 코드 생성 속도가 아니라 AI의 의사결정 속도에 가깝게 만든다.**

기존 AI 기반 게임 개발은 AI에게 게임의 구현 방법을 추론하고, 소스 코드를 생성하고, 시스템을 연결하고, 오류를 수정하도록 요구한다.

우리 엔진에서는 AI가 이미 구현되고 검증된 Primitive, Combinator, Composition, Library, Package를 선택하고 합성하는 데 집중하도록 한다.

게임 개발을 코드 생성 중심의 문제에서 다음과 같은 문제로 전환한다.

- 의도 해석
- 기능 탐색
- 의사결정
- 기능 선택
- 매개변수 결정
- 선언 합성
- 구조화된 출력
- 의미 검증
- 실시간 실행
- 결과 평가 및 개선

AI가 무엇을 만들지 결정하면 엔진이 그것을 어떻게 실행할지 책임진다.

궁극적으로 게임 개발과 게임 실행 사이의 경계를 제거하고, 인간과 AI가 실시간으로 게임 세계를 공동 제작할 수 있는 환경을 구축한다.

---

## 3. 핵심 패러다임

**Declarative Programming + Functional Composition + Data-Driven Design + Data-Oriented Execution + AI-Native Architecture + Decision-Driven Development + Structured Outputs + Progressive JSON + Streaming Execution + Incremental Compilation + Live Composition + Reactive Runtime + Transactional Editing**

본 제안은 기존 엔진 철학을 변경하는 것이 아니라, 선언형 프로그래밍과 함수 합성이 제공하는 가능성을 AI 기반 실시간 개발 환경으로 확장하는 것이다.

---

## 4. AI-Native Development의 핵심 가치

### 4.1. Code Generation에서 Decision Generation으로

기존 AI 개발 방식에서는 게임 기능을 추가하기 위해 AI가 직접 구현 코드를 생성해야 한다.

```text
Human Intent
    → AI Reasoning
    → Code Generation
    → Code Integration
    → Build
    → Debugging
    → Execution
```

우리 엔진에서는 다음과 같은 개발 방식을 추구한다.

```text
Human Intent
    → AI Decision
    → Structured Declaration
    → Semantic Validation
    → Incremental Execution
```

AI가 구현 세부사항을 매번 생성하지 않고, 엔진에 존재하는 기능과 패키지를 선택하고 합성하도록 한다.

이를 통해 AI의 추론 비용, 토큰 사용량, 코드 생성 시간, 시스템 통합 비용 및 반복적인 오류 수정 비용을 줄이는 것을 목표로 한다.

### 4.2. GPT Decision API 및 JEV 기반 개발

GPT Decision API, JEV 및 유사한 AI 의사결정·구조화 출력 기술을 활용할 수 있는 엔진 인터페이스를 구축한다.

AI는 엔진이 제공하는 기능의 명세, 타입, 스키마, 제약 조건, 의존성 및 합성 규칙을 기반으로 게임에 필요한 결정을 생성한다.

AI의 주요 역할은 다음과 같다.

- 게임 개발자의 의도 해석
- 필요한 엔진 기능 탐색
- 적절한 패키지 선택
- 기능 간 호환성 판단
- 게임 규칙 및 관계 구성
- 매개변수와 품질 정책 결정
- 구조화된 JSON 선언 생성
- 기존 게임 선언에 대한 변경 연산 생성
- 실행 결과를 기반으로 후속 의사결정 수행

특정 AI 모델이나 API에 엔진을 종속시키지 않는다.

AI 기술은 교체 가능한 의사결정 백엔드로 취급하며, 모든 AI는 공통 선언 프로토콜을 통해 엔진과 상호작용하도록 한다.

### 4.3. Structured Outputs as Executable Game Declarations

AI가 생성하는 구조화된 JSON을 단순한 응답 데이터가 아니라 실행 가능한 게임 선언으로 취급한다.

JSON Schema와 엔진의 의미 체계를 활용하여 AI가 생성할 수 있는 출력 구조를 정의한다.

예를 들어 다음과 같은 AI 의사결정 결과를 직접 엔진에 전달할 수 있다.

```json
{
  "operations": [
    {
      "op": "compose",
      "target": "world",
      "feature": "terrain.mountains",
      "parameters": {
        "height": 3000,
        "erosion": true
      }
    },
    {
      "op": "compose",
      "target": "world",
      "feature": "atmosphere.physical"
    },
    {
      "op": "compose",
      "target": "world",
      "feature": "vegetation.alpine"
    }
  ]
}
```

AI는 지형 생성 알고리즘이나 대기 산란 셰이더를 직접 작성하지 않는다.

필요한 기능을 선택하고 매개변수를 결정하면 엔진이 이를 검증하고 실행한다.

### 4.4. AI 추론 비용의 구조적 절감

엔진의 기능이 충분히 축적될수록 AI가 수행해야 하는 작업은 구현에서 의사결정으로 이동한다.

| 작업 | 기존 AI 개발 | 우리 엔진 |
|---|---|---|
| 지형 생성 | 알고리즘 및 코드 생성 | 지형 패키지 선택 |
| 렌더링 | 셰이더 및 파이프라인 구현 | 렌더링 기능 합성 |
| 전투 | 전투 시스템 구현 | 전투 규칙 및 효과 선언 |
| UI | UI 코드 및 스타일 생성 | UI 컴포넌트 합성 |
| 게임 규칙 | 명령형 코드 작성 | 조건, 이벤트, 효과 선언 |
| 수정 | 소스 코드 탐색 및 변경 | 선언 그래프 부분 수정 |
| 최적화 | 코드 분석 및 재작성 | 실행 정책 및 품질 설정 |
| 검증 | 컴파일 및 디버깅 | 타입 및 의미 검증 |

복잡한 새로운 Primitive를 개발할 때는 높은 수준의 추론 능력을 가진 AI를 활용하고, 이미 존재하는 기능을 합성하거나 수정할 때는 빠르고 저렴한 AI 모델을 활용할 수 있다.

엔진의 표현력이 높아질수록 일상적인 게임 제작에 필요한 AI의 추론 부담을 줄이는 구조를 추구한다.

---

## 5. Progressive JSON Processing

### 5.1. 개념

일반적인 JSON 처리 방식에서는 전체 JSON 문서가 완성될 때까지 기다린 후 파싱하고 실행한다.

Progressive JSON Processing은 JSON 스트림을 수신하는 도중 의미적으로 완성된 하위 구조와 편집 연산을 추출하여 순차적으로 처리하는 방식이다.

```text
Traditional JSON

Receive → Receive → Receive → Parse → Validate → Execute
```

```text
Progressive JSON

Receive Operation A → Validate A → Execute A
    Receive Operation B → Validate B → Execute B
        Receive Operation C → Validate C → Execute C
```

전체 AI 응답이 완료되지 않았더라도 독립적으로 처리할 수 있는 선언부터 게임 세계에 반영한다.

### 5.2. JSON 스트리밍 처리 예시

```json
{
  "operations": [
    {
      "op": "add",
      "path": "/world/terrain",
      "value": {
        "type": "mountains",
        "height": 3000
      }
    },
    {
      "op": "add",
      "path": "/world/lighting",
      "value": {
        "type": "physicalSunlight"
      }
    },
    {
      "op": "add",
      "path": "/world/vegetation",
      "value": {
        "type": "alpineGrass",
        "density": 0.85
      }
    }
  ]
}
```

첫 번째 operation이 완성되면 지형 생성을 시작하고, 두 번째 operation이 완성되면 조명 시스템을 구성하며, 세 번째 operation이 완성되면 식생 생성을 시작한다.

AI가 다음 선언을 생성하는 동안 엔진은 이전 선언을 처리할 수 있다.

단, 의미적으로 완성되지 않았거나 의존성이 충족되지 않은 선언은 실행하지 않고 대기한다.

### 5.3. 핵심 원칙

- 전체 JSON 문서의 완료를 기다리지 않는다.
- 완성된 의미 단위만 추출한다.
- 부분 JSON을 임의로 실행하지 않는다.
- 선언의 의존성과 타입을 검증한다.
- 독립적인 작업은 가능한 한 병행 처리한다.
- 변경이 필요한 부분만 컴파일한다.
- 검증되지 않은 변경으로 기존 게임 상태를 손상시키지 않는다.
- 실패한 변경은 안전하게 취소하거나 롤백한다.

---

## 6. AI와 엔진의 파이프라인 병렬화

AI가 JSON을 생성하는 과정과 엔진이 JSON을 실행하는 과정을 분리하고 중첩시킨다.

```text
AI Generation:
[Decision A][Decision B][Decision C][Decision D]

Engine Processing:
            [Execute A]
                        [Execute B]
                                    [Execute C]
                                                [Execute D]
```

실제 실행에서는 독립적인 작업을 병행할 수 있도록 한다.

AI가 조명에 대한 결정을 생성하는 동안 엔진은 지형을 생성할 수 있고, AI가 게임 규칙을 구성하는 동안 엔진은 에셋을 준비할 수 있다.

이를 통해 다음과 같은 지연 시간을 줄이는 것을 목표로 한다.

- Time to First Declaration
- Time to First Visual Change
- Time to First Interactive World
- Time to First Playable Game
- Time to Complete Generation
- Time to Apply Modification

최종 생성 시간뿐만 아니라 사용자가 첫 번째 결과를 경험하기까지 걸리는 시간을 핵심 성능 지표로 취급한다.

---

## 7. 전체 시스템 아키텍처

```text
Human Intent
      │
      ▼
AI Decision Layer
GPT Decision API / JEV / Other AI Providers
      │
      ▼
Structured JSON Output
      │
      ▼
Streaming Transport
      │
      ▼
Progressive JSON Parser
      │
      ▼
Semantic Operation Dispatcher
      │
      ▼
Schema & Type Validation
      │
      ▼
Dependency Resolution
      │
      ▼
Incremental Compiler
      │
      ▼
Transactional Reconciler
      │
      ▼
Data-Oriented Runtime
      │
      ▼
Real-time Game World
      │
      ▼
Visual / State / Performance Feedback
      │
      └──────────→ AI Decision Layer
```

AI의 의사결정과 게임 세계의 실행 결과가 지속적으로 연결되는 폐쇄형 피드백 루프를 구축한다.

AI가 게임을 생성하고, 엔진이 실행하고, 실행 결과를 AI가 평가하여 다음 결정을 생성한다.

---

## 8. 엔진 및 CLI 네이티브 지원

Progressive JSON을 AI 전용 기능으로 구현하지 않는다.

엔진 자체의 범용 프로그래밍 인터페이스로 제공하며, AI는 해당 인터페이스를 사용하는 여러 클라이언트 중 하나로 취급한다.

### 8.1. CLI 인터페이스

```bash
# 엔진 실행 및 실시간 편집 대기
engine run --live

# JSON 선언 적용
engine apply game.json

# YAML 선언 적용
engine apply game.yaml

# 표준 입력을 통한 JSON 수신
engine apply --stdin

# Progressive JSON 처리
engine apply --stdin --progressive

# 실행 중인 엔진에 선언 전달
engine patch --live --stdin

# 파일 변경 감시
engine watch ./game

# 현재 게임 선언 조회
engine inspect --json

# 사용 가능한 기능 조회
engine capabilities --json

# 기능의 스키마 조회
engine schema terrain --json

# 합성 가능 여부 검증
engine validate game.json

# 물리적 실행 계획 조회
engine explain --json

# 이전 버전으로 복구
engine rollback
```

### 8.2. AI 출력과 CLI의 직접 연결

```bash
ai-generator | engine apply --stdin --progressive
```

AI의 구조화된 JSON 출력을 별도의 코드 생성 및 빌드 과정 없이 엔진으로 전달한다.

### 8.3. 외부 인터페이스

다음 인터페이스는 모두 동일한 엔진 편집 프로토콜을 사용하도록 한다.

- CLI 및 Standard Input
- TypeScript SDK
- HTTP API
- WebSocket
- MCP
- Engine Editor
- External Automation Tools
- AI Agents
- Remote Development Clients

---

## 9. Semantic Editing Protocol

엔진의 모든 편집 및 합성 작업을 구조화된 연산으로 표현한다.

| 연산 | 의미 |
|---|---|
| `add` | 선언 추가 |
| `remove` | 선언 제거 |
| `replace` | 선언 교체 |
| `merge` | 선언 병합 |
| `compose` | 기능 및 패키지 합성 |
| `extend` | 기존 기능 확장 |
| `override` | 기존 기능 재정의 |
| `configure` | 매개변수 및 정책 변경 |
| `move` | 선언 위치 변경 |
| `copy` | 선언 복제 |
| `instantiate` | 엔티티 및 에셋 인스턴스 생성 |
| `import` | 패키지 가져오기 |
| `validate` | 선언 검증 |
| `commit` | 변경 그룹 확정 |
| `rollback` | 변경 복구 |

표준 JSON Patch를 활용할 수 있는 영역은 활용하되, 게임 도메인의 의미를 표현하기 위한 엔진 전용 연산을 확장한다.

단순한 JSON 트리 수정뿐만 아니라 기능 합성, 패키지 구성, 엔티티 관계, 실행 정책 변경까지 표현할 수 있어야 한다.

---

## 10. AI Capability Registry

AI가 엔진의 전체 소스코드를 분석하지 않고도 엔진의 기능을 이해하고 사용할 수 있도록 기능 레지스트리를 구축한다.

각 Primitive, Combinator, Composition 및 Package는 기계가 읽을 수 있는 명세를 제공한다.

```json
{
  "id": "terrain.deformation",
  "description": "Supports deformable terrain surfaces",
  "category": "terrain",
  "parameters": {
    "maxDepth": {
      "type": "number",
      "unit": "meters"
    },
    "recoveryTime": {
      "type": "number",
      "unit": "seconds"
    }
  },
  "requires": [
    "terrain.heightfield",
    "physics.contact"
  ],
  "provides": [
    "terrain.deformation"
  ],
  "supportsLiveEditing": true,
  "serializable": true
}
```

레지스트리는 다음 정보를 제공해야 한다.

- 기능의 의미와 목적
- 입력 및 출력 타입
- 매개변수 스키마
- 기본값 및 허용 범위
- 필요한 의존성
- 제공하는 Capability
- 다른 기능과의 호환성
- 합성 제약
- 상태 변경 범위
- 예상 실행 비용
- 지원 실행 백엔드
- 실시간 변경 가능 여부
- 사용 예시

AI가 엔진을 탐색하고 기능을 선택하는 데 필요한 정보를 구조화하여 제공한다.

---

## 11. AI 전용 의사결정 인터페이스

AI가 사용할 수 있는 엔진 API를 제공한다.

```typescript
searchCapabilities(intent)
describeCapability(id)
findCompatiblePackages(requirements)

getGameSchema()
getCurrentDeclaration()
getRuntimeState()

composeGame(declarations)
validateComposition(graph)
estimateCost(graph)

patchDeclaration(operations)
compileGame(graph)
previewGame()

runSimulation(scenario)
runTests()
evaluatePerformance()
captureFrame()
```

AI는 필요한 기능의 스키마만 동적으로 조회하고, 해당 기능에 대한 구조화된 의사결정을 생성한다.

수천 개의 엔진 기능을 매번 AI의 컨텍스트에 포함하지 않고, 필요한 기능을 검색하고 선택적으로 제공하는 방식을 추구한다.

이를 통해 엔진의 규모가 증가하더라도 AI의 컨텍스트 비용이 무제한으로 증가하지 않도록 한다.

---

## 12. Progressive Game Generation

게임을 한 번에 완성하는 대신 점진적으로 구성하고 발전시킨다.

| 단계 | 생성 대상 |
|---|---|
| Stage 1 | 기본 월드, 좌표계, 카메라 |
| Stage 2 | 지형, 환경, 조명 |
| Stage 3 | 플레이어, 이동, 충돌 |
| Stage 4 | 에셋, 구조물, 식생 |
| Stage 5 | 게임 규칙, 전투, 상호작용 |
| Stage 6 | UI, 애니메이션, 오디오 |
| Stage 7 | AI, 시뮬레이션, 콘텐츠 |
| Stage 8 | 시각적 품질 및 성능 개선 |

이 단계는 고정된 생성 순서가 아니라 예시이며, 실제 생성 순서는 기능 의존성, 사용자 의도, 비용 및 우선순위에 따라 결정한다.

사용자는 전체 게임이 완성되기 전에도 이미 구성된 세계를 탐험하고 플레이할 수 있어야 한다.

---

## 13. Progressive Fidelity

게임의 기능뿐만 아니라 시각적 품질과 시뮬레이션의 정밀도도 점진적으로 발전시킨다.

| 영역 | 초기 표현 | 점진적 품질 향상 |
|---|---|---|
| 지형 | 기본 Heightfield | 침식, 변형, 고해상도 지형 |
| 에셋 | 기본 형상 | 고밀도 절차적 모델링 |
| 머티리얼 | 단색 및 기본 PBR | 절차적 재질, 풍화, 미세 표면 |
| 조명 | 직접광 | GI, 반사, 볼류메트릭 |
| 식생 | 기본 인스턴스 | 고밀도 식생 및 상호작용 |
| 캐릭터 | 기본 모델 | 리깅, IK, 모션 매칭 |
| 물리 | 기본 충돌 | 정밀한 시뮬레이션 |
| UI | 기본 정보 | 디자인 시스템 및 애니메이션 |
| AI | 기본 행동 | 복합적인 의사결정 및 계획 |
| 오디오 | 기본 음원 | 공간 음향 및 동적 음악 |

엔진은 가능한 한 빠르게 초기 결과를 제공하고, 이후 백그라운드에서 더 높은 품질의 리소스와 시스템을 준비하여 교체한다.

---

## 14. Live Composition

게임 실행 중에도 새로운 기능과 패키지를 합성할 수 있도록 한다.

예를 들어 플레이어가 게임 세계를 탐험하는 동안 AI에게 다음과 같이 요청할 수 있다.

> 저 산맥 뒤에 거대한 도시를 만들어줘. 차량이 자율적으로 이동하고, 밤에는 건물의 조명이 켜지도록 해줘.

AI는 필요한 기능을 탐색하고 구조화된 선언을 생성한다.

```json
{
  "operations": [
    {
      "op": "compose",
      "target": "world",
      "feature": "city.procedural"
    },
    {
      "op": "compose",
      "target": "world",
      "feature": "traffic.simulation"
    },
    {
      "op": "compose",
      "target": "world",
      "feature": "lighting.dayNightReactive"
    }
  ]
}
```

엔진은 해당 선언을 수신하는 동안 도시를 점진적으로 생성하고, 준비된 기능을 기존 세계에 추가한다.

플레이어는 게임을 종료하거나 전체 프로젝트를 다시 빌드하지 않고 변화하는 세계를 경험할 수 있어야 한다.

---

## 15. Incremental Compilation & Reactive Runtime

모든 변경에 대해 게임 전체를 재컴파일하지 않는다.

선언 그래프의 의존성을 기반으로 변경의 영향을 받는 부분만 식별하고 갱신한다.

| 변경 대상 | 처리 방식 |
|---|---|
| 조명 색상 | GPU Uniform 갱신 |
| UI 색상 | 해당 UI 노드 갱신 |
| 머티리얼 속성 | 관련 GPU 리소스 갱신 |
| 전투 수치 | 관련 표현식 및 Effect 갱신 |
| AI 행동 | 행동 그래프 교체 |
| 게임 규칙 | 관련 실행 계획 재컴파일 |
| 지형 | 영향받는 청크 재생성 |
| 식생 | 해당 영역 인스턴스 갱신 |
| 셰이더 | 관련 파이프라인 재컴파일 |
| 패키지 | 의존성 분석 및 시스템 재구성 |

기존 선언과 새로운 선언을 비교하여 최소한의 변경으로 게임 세계를 발전시킨다.

컴파일, 에셋 생성 및 GPU 리소스 준비 과정은 가능한 한 백그라운드에서 수행한다.

---

## 16. Desired State와 Runtime State의 분리

실시간 개발을 위해 선언 상태와 실제 실행 상태를 분리한다.

```text
Desired State
게임이 어떻게 구성되어야 하는가

Runtime State
현재 게임 세계에서 실제로 어떤 일이 일어나고 있는가
```

선언이 변경되더라도 기존 게임 상태를 가능한 한 유지해야 한다.

예를 들어 새로운 전투 시스템이나 UI를 추가하더라도 다음 상태가 불필요하게 초기화되어서는 안 된다.

- 플레이어 위치
- 체력 및 자원
- 인벤토리
- 게임 진행도
- 엔티티 식별자
- NPC 상태
- 물리 시뮬레이션 상태
- 월드 시간
- 카메라 상태

상태 보존이 불가능한 구조 변경에 대해서는 명시적인 상태 마이그레이션 정책을 적용한다.

---

## 17. Transactional Live Editing

AI가 생성하는 JSON 스트림은 항상 완전하거나 올바르다고 가정하지 않는다.

실시간 편집을 지원하면서도 기존 게임 세계의 정합성을 유지해야 한다.

이를 위해 다음 기능을 제공한다.

- 선언 단위 검증
- 변경 그룹 및 Transaction
- 의존성 충족 여부 확인
- 원자적 변경 적용
- Revision 관리
- Undo 및 Redo
- Rollback
- 상태 마이그레이션
- 충돌 감지
- 동시 편집 제어
- 안전한 프레임 및 틱 경계에서 변경 적용
- 실패한 변경의 격리
- GPU 리소스의 안전한 교체

완성된 operation은 즉시 준비할 수 있지만, 실제 게임 상태에 대한 확정은 유효한 transaction 경계를 기준으로 수행한다.

AI 출력이 중단되거나 최종 JSON 문서가 잘못된 경우에도 기존에 실행 중인 게임 세계를 보호한다.

---

## 18. AI Feedback Loop

AI가 생성한 결과를 직접 평가하고 개선할 수 있도록 엔진의 상태와 실행 결과를 구조화하여 제공한다.

피드백 대상은 다음과 같다.

- 렌더링 스크린샷
- 게임 세계 상태
- 엔티티 및 컴포넌트 상태
- 게임 규칙 검증 결과
- 플레이 가능 여부
- CPU 및 GPU 실행 시간
- 메모리 사용량
- 프레임 시간
- Draw Call
- 컴파일 오류
- 기능 합성 오류
- 리소스 예산
- 테스트 결과
- 게임플레이 통계

```text
AI Decision
    → JSON Declaration
    → Live Execution
    → Runtime Observation
    → AI Evaluation
    → Next Decision
```

AI는 전체 게임을 다시 생성하지 않고 평가 결과를 기반으로 필요한 부분만 수정한다.

궁극적으로 AI가 게임을 지속적으로 제작하고 평가하고 개선할 수 있는 자율적인 개발 루프를 구축한다.

---

## 19. 신규 패키지 및 라이브러리

### Progressive JSON & Protocol

| 패키지 | 역할 |
|---|---|
| `@engine/progressive-json` | 점진적 JSON 파싱 |
| `@engine/declaration-stream` | 선언 스트리밍 |
| `@engine/protocol` | 공통 편집 프로토콜 |
| `@engine/operations` | 의미 기반 편집 연산 |
| `@engine/patch` | 선언 부분 변경 |
| `@engine/transport` | 스트리밍 전송 추상화 |

### AI-Native Development

| 패키지 | 역할 |
|---|---|
| `@engine/ai-decision` | AI 의사결정 인터페이스 |
| `@engine/ai-provider` | AI 제공자 추상화 |
| `@engine/structured-output` | 구조화된 선언 생성 및 검증 |
| `@engine/capability-registry` | 기능 명세 및 검색 |
| `@engine/semantic-search` | 의미 기반 기능 탐색 |
| `@engine/schema-export` | AI용 스키마 제공 |
| `@engine/context-builder` | AI 컨텍스트 구성 |
| `@engine/ai-authoring` | AI 게임 제작 |
| `@engine/ai-feedback` | 실행 결과 전달 |
| `@engine/ai-evaluation` | 게임 결과 평가 |
| `@engine/ai-optimization` | AI 기반 최적화 |
| `@engine/mcp` | AI 에이전트 연동 |

### Live Runtime & Compiler

| 패키지 | 역할 |
|---|---|
| `@engine/live` | 실시간 엔진 편집 |
| `@engine/live-composition` | 실행 중 기능 합성 |
| `@engine/incremental-compiler` | 증분 컴파일 |
| `@engine/invalidation` | 변경 영향 분석 |
| `@engine/reconciler` | 선언 및 실행 상태 동기화 |
| `@engine/state-migration` | 런타임 상태 변환 |
| `@engine/transaction` | 원자적 변경 |
| `@engine/revision` | 선언 버전 관리 |
| `@engine/rollback` | 변경 복구 |
| `@engine/progressive-assets` | 점진적 에셋 생성 |
| `@engine/progressive-fidelity` | 점진적 품질 향상 |

### Development Infrastructure

| 패키지 | 역할 |
|---|---|
| `@engine/cli` | 명령줄 인터페이스 |
| `@engine/daemon` | 지속 실행 엔진 제어 |
| `@engine/remote` | 외부 엔진 제어 |
| `@engine/live-feedback` | 실시간 개발 피드백 |
| `@engine/benchmark` | 성능 측정 |
| `@engine/inspector` | 선언 및 실행 상태 관측 |
| `@engine/explain` | 실행 계획 분석 |

---

## 20. 핵심 성능 지표

AI-Native 실시간 개발 환경의 성능을 별도의 핵심 엔진 품질 지표로 관리한다.

| 지표 | 의미 |
|---|---|
| Time to First Decision | 첫 번째 AI 의사결정 생성 시간 |
| Time to First Declaration | 첫 번째 유효 선언 수신 시간 |
| Time to First Visual Change | 첫 번째 시각적 변화까지의 시간 |
| Time to First Interactive World | 상호작용 가능한 세계 생성 시간 |
| Time to First Playable Game | 플레이 가능한 게임 생성 시간 |
| Declaration Apply Latency | 선언 수신부터 적용까지의 지연 |
| Incremental Compile Latency | 부분 컴파일 지연 |
| Live Edit Latency | 실시간 편집 반영 지연 |
| AI Token Cost | 게임 생성 및 수정에 필요한 토큰 비용 |
| Decision Reuse Rate | 기존 기능을 활용한 의사결정 비율 |
| Composition Success Rate | 기능 합성 성공률 |
| Validation Failure Rate | 선언 검증 실패율 |
| State Preservation Rate | 변경 과정에서의 상태 보존율 |
| Runtime Frame Impact | 실시간 편집이 프레임에 미치는 영향 |
| Package Reuse Rate | 기존 패키지 재사용률 |

특히 기존 코드 생성 기반 AI 개발과 동일한 기능을 구현하는 데 필요한 시간, 토큰, 수정 횟수 및 오류율을 비교하여 아키텍처의 실질적인 가치를 검증한다.

---

## 21. 단계별 구현 방향

### Phase 1. Structured Declaration

- 직렬화 가능한 Game IR
- Primitive 및 Combinator 스키마
- Capability Registry
- JSON 기반 게임 선언
- 구조화된 출력 검증

### Phase 2. Progressive JSON

- Incremental JSON Parser
- 완성된 operation 추출
- 선언 스트리밍 프로토콜
- CLI Standard Input 연동
- 부분 선언 검증

### Phase 3. Live Composition

- 실행 중 선언 변경
- 증분 컴파일
- 변경 영향 분석
- Transactional Editing
- Runtime State 보존
- Revision 및 Rollback

### Phase 4. AI Decision Integration

- GPT Decision API 및 JEV 연동 검토
- AI Provider 추상화
- 동적 스키마 제공
- 구조화된 AI 의사결정
- Capability 기반 기능 탐색
- AI 출력과 엔진 CLI 직접 연결

### Phase 5. Progressive Game Generation

- 점진적 월드 생성
- 점진적 에셋 생성
- 점진적 게임플레이 구성
- Progressive Fidelity
- 게임 실행과 개발의 동시 진행

### Phase 6. Autonomous Development Loop

- AI 실행 결과 평가
- 자동 테스트
- 시각적 피드백
- 성능 기반 최적화
- 선언 자동 수정
- 반복적인 자율 게임 개발

---

## 22. 아키텍처 설계 원칙

1. AI는 구현자가 아니라 의사결정자이자 합성자가 될 수 있어야 한다.
2. 엔진은 AI가 생성한 구조화된 선언을 직접 이해하고 실행할 수 있어야 한다.
3. 모든 공개 엔진 기능은 가능한 한 기계가 읽을 수 있는 스키마를 제공한다.
4. 모든 기능은 선언형 및 함수 합성 철학을 유지한다.
5. 전체 응답의 완료를 기다리지 않고 유효한 선언부터 처리한다.
6. AI의 생성과 엔진의 실행은 가능한 한 병행한다.
7. 모든 변경은 분석 가능하고 검증 가능하며 추적 가능해야 한다.
8. 기존 게임 상태를 최대한 보존한다.
9. 실시간 편집은 런타임의 안정성과 성능을 훼손하지 않아야 한다.
10. 특정 AI 모델이나 API에 엔진을 종속시키지 않는다.
11. AI 전용 기능이 아니라 엔진의 범용 프로그래밍 인터페이스로 제공한다.
12. 새로운 기능을 개발할 때마다 AI가 활용할 수 있는 엔진의 표현력이 증가해야 한다.

---

## 23. 궁극적인 목표

우리 엔진은 단순히 AI가 코딩하기 편리한 게임 엔진을 목표로 하지 않는다.

AI가 게임을 표현하는 공통 언어와 기능 생태계를 이해하고, 의사결정을 내리고, 구조화된 선언을 생성하며, 엔진이 이를 실시간으로 실행할 수 있는 플랫폼을 목표로 한다.

AI의 응답이 생성되는 동안 게임이 만들어지고, 개발자가 게임을 플레이하는 동안 새로운 기능이 추가되며, 실행 결과를 기반으로 게임의 품질이 지속적으로 발전한다.

게임 제작에 필요한 시간을 코드 생성량에 비례하는 구조에서 벗어나게 한다.

엔진의 기능과 패키지가 충분히 축적될수록 AI는 더 적은 추론과 더 적은 토큰으로 더 복잡한 게임을 구성할 수 있어야 한다.

**게임 개발을 Code Generation Problem에서 Decision, Composition and Optimization Problem으로 전환한다.**

---

## 24. 최종 선언

**AI decides.**

**JSON describes.**

**Composition builds.**

**The compiler optimizes.**

**The runtime executes.**

**The world evolves.**

AI는 결정하고, JSON은 표현하며, 합성은 게임을 구성하고, 컴파일러는 최적화하며, 런타임은 실행하고, 게임 세계는 지속적으로 발전한다.

**Declarative by Design.**

**Composable by Nature.**

**Data-Driven by Definition.**

**Data-Oriented by Execution.**

**AI-Native by Architecture.**

**Progressive by Generation.**

**Live by Default.**

궁극적으로 게임을 완성한 후 플레이하는 것이 아니라, 게임을 플레이하면서 게임을 만들어가는 초고속 AI-Native 게임 개발 환경을 구축한다.

---

## 25. 기술 검증 및 유의사항

본 제안의 API, 패키지 명칭, JSON 프로토콜 및 실행 구조는 설계 후보이며 확정된 구현 명세가 아니다.

GPT Decision API 및 JEV의 구체적인 제품 명세, 지원 인터페이스, 스트리밍 방식과 제약 조건은 실제 연동 단계에서 확인한다. 특정 API의 기능을 사전에 가정하지 않으며, 구조화된 출력과 AI 의사결정을 지원하는 다양한 기술을 수용할 수 있도록 설계한다.

Progressive JSON은 전체 JSON의 유효성이 확정되기 전에 일부 선언을 처리하므로, 의미적으로 완성된 operation의 추출, 의존성 검증, transaction 경계 및 실패 복구가 반드시 필요하다.

개발 속도, 토큰 비용 절감, 실시간 반영 성능 및 생산성 향상은 프로토타입과 비교 벤치마크를 통해 검증한다.