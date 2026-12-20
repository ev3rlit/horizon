# Verb-First CLI & Programmable Game Engine
## 선언형 게임 엔진의 CLI-First 및 AI-Native 제어 아키텍처 설계 제안서

---

# 1. 제안 배경

우리 게임 엔진은 선언형 프로그래밍과 함수 합성을 근본적인 설계 철학으로 삼는다.

게임 로직, 렌더링, 물리, UI, 에셋, 애니메이션, AI, 이벤트, 시스템 및 패키지 자체를 독립적이고 합성 가능한 선언으로 표현한다.

게임 엔진 에디터 역시 엔진의 선언형 UI를 기반으로 제작하며, 모든 편집 기능을 독립적인 Editor Object로 제공하고 무한 캔버스, 탭, 분할 화면, 도킹 등의 작업 공간을 자유롭게 합성할 수 있도록 한다.

CLI 역시 이러한 철학의 예외가 되어서는 안 된다.

CLI를 단순한 프로젝트 생성, 빌드, 테스트 및 실행 도구로 취급하지 않고, 엔진과 에디터의 모든 의미적 기능을 프로그래밍 방식으로 제어할 수 있는 독립적인 개발 인터페이스로 발전시킨다.

특히 Kubernetes의 `kubectl`이 제공하는 Verb-First Resource Model, Terraform의 선언형 적용 방식, Unix의 파이프라인 철학, K9s의 컨텍스트 기반 탐색 방식을 참고한다.

이를 우리 엔진의 Game Algebra, Package Composition, Progressive JSON, Incremental Compilation, Live Runtime 및 AI-Native Architecture와 결합한다.

---

# 2. 핵심 비전

**GUI is optional. Programmability is fundamental.**

GUI는 선택적인 표현 인터페이스이며, 프로그래밍 가능성은 엔진의 근본적인 속성이어야 한다.

GUI 에디터에서 수행할 수 있는 모든 의미적 편집 작업은 CLI에서도 수행할 수 있어야 한다.

CLI를 통해 다음 작업이 가능해야 한다.

- 게임 전체 생성 및 구성
- 게임 시스템 및 패키지 합성
- 엔티티와 컴포넌트 편집
- 월드 및 지형 생성
- 머티리얼과 셰이더 구성
- 게임 UI 제작
- 에셋 생성 및 편집
- 게임 규칙 변경
- 실시간 게임 실행 및 제어
- 에디터 작업 공간 구성
- 캔버스 오브젝트 생성 및 배치
- 테스트 및 시뮬레이션
- 성능 측정 및 실행 계획 분석
- AI 기반 실시간 게임 제작

CLI만으로도 게임을 처음부터 구성하고 실행하고 테스트하고 빌드할 수 있는 환경을 목표로 한다.

---

# 3. 핵심 패러다임

**Verb-First + Resource-Oriented + CLI-First + API-First + Headless-First + Schema-Driven + Declarative Commands + Functional Composition + Machine-Readable Output + Progressive JSON + Live Control + AI-Native Architecture**

CLI는 엔진의 기능을 단순히 나열하는 도구가 아니다.

엔진의 공통 연산과 리소스 체계를 외부에 표현하는 하나의 프로그래밍 인터페이스다.

---

# 4. 참고 아키텍처 및 기술

| 레퍼런스 | 참고할 설계 개념 |
|---|---|
| kubectl | Verb-First 명령 체계, Resource Model |
| Kubernetes CRD | 확장 가능한 리소스 등록 |
| Kubernetes Controller | Desired State 및 Reconciliation |
| K9s | 컨텍스트 기반 리소스 탐색 및 TUI |
| Terraform | 선언형 구성, Plan, Apply |
| Git | 변경 이력, Diff, Revision |
| Unix Pipeline | 독립적인 명령과 데이터 흐름의 합성 |
| jq | 구조화된 데이터 조회 및 변환 |
| SQL | 선언형 조회 및 실행 계획 분석 |
| Unity CLI | Headless 실행, 빌드 및 에디터 자동화 |
| JSON Patch | 구조화된 부분 변경 |
| JSON Schema | 명령 및 리소스 스키마 |
| MCP | AI 에이전트의 도구 기반 제어 |

각 기술의 장점을 참고하되 특정 제품의 명령 체계를 그대로 복제하지 않는다.

우리 엔진의 선언형 프로그래밍과 함수 합성 철학에 적합한 공통 의미 체계를 구축한다.

---

# 5. Verb-First CLI

## 5.1. 기본 명령 구조

CLI의 기본 명령 체계는 Verb First를 채택한다.

```text
engine <verb> <resource> [identifier] [arguments] [options]
```

예시:

```bash
engine create entity player
engine get entities
engine inspect entity player
engine patch entity player
engine delete entity enemy

engine create material concrete
engine compose material concrete
engine inspect material concrete

engine create workspace gameplay
engine open workspace gameplay

engine capture viewport main
engine explain system movement
```

명령어의 첫 번째 위치에는 수행할 연산을 지정하고, 두 번째 위치에는 연산의 대상을 지정한다.

## 5.2. Verb First를 선택하는 이유

우리 엔진은 수많은 독립적인 도메인과 리소스를 제공한다.

그러나 각 도메인에서 수행하는 기본적인 연산은 상당 부분 공통화할 수 있다.

```text
create
get
inspect
compose
patch
validate
explain
watch
delete
```

엔티티, 머티리얼, 셰이더, 월드, UI, 패키지, 에디터 오브젝트 모두 이러한 공통 연산의 대상이 될 수 있다.

새로운 도메인이 추가될 때마다 완전히 새로운 CLI 문법을 학습할 필요가 없도록 한다.

## 5.3. Verb First와 Noun First 비교

| 작업 | Verb First | Noun First |
|---|---|---|
| 엔티티 생성 | `engine create entity` | `engine entity create` |
| 머티리얼 조회 | `engine get material` | `engine material get` |
| 패키지 합성 | `engine compose package` | `engine package compose` |
| 시스템 분석 | `engine explain system` | `engine system explain` |
| 월드 검증 | `engine validate world` | `engine world validate` |
| 뷰포트 캡처 | `engine capture viewport` | `engine viewport capture` |

Verb First를 기본으로 하되, 프로젝트 실행이나 도움말처럼 리소스를 요구하지 않는 명령도 허용한다.

```bash
engine run
engine build
engine version
engine help
```

Verb First를 기계적으로 모든 명령에 강제하기보다 의미적 일관성을 우선한다.

---

# 6. CLI Algebra

CLI의 명령 체계 역시 엔진의 Game Algebra와 유사한 합성 철학을 적용한다.

```text
Command = Verb × Resource × Arguments × Context
```

하나의 명령은 다음 요소로 구성된다.

| 요소 | 의미 |
|---|---|
| Verb | 수행할 연산 |
| Resource | 연산의 대상 유형 |
| Identifier | 구체적인 대상 |
| Arguments | 연산에 필요한 입력 |
| Context | 프로젝트, 세션, 권한 및 실행 환경 |
| Result | 구조화된 실행 결과 |
| Effects | 연산이 발생시키는 상태 변경 및 부수 효과 |

CLI 명령을 단순한 문자열로만 취급하지 않는다.

파싱된 명령은 타입과 스키마를 가진 의미적 연산으로 변환된다.

```typescript
interface CommandDeclaration {
    readonly verb: VerbId;
    readonly resource?: ResourceRef;
    readonly arguments: ArgumentDeclaration;
    readonly context: ExecutionContext;
}
```

CLI, GUI, SDK, MCP 및 AI가 동일한 Command Declaration을 생성하고 사용할 수 있도록 한다.

---

# 7. 공통 Verb 체계

공통 Verb의 개수는 가능한 한 제한적으로 유지하고, 리소스와 Capability를 지속적으로 확장한다.

## 7.1. Resource Operations

| Verb | 의미 |
|---|---|
| `create` | 새로운 리소스 생성 |
| `get` | 리소스 또는 목록 조회 |
| `describe` | 리소스의 명세 및 구조 조회 |
| `inspect` | 상세 상태 및 내부 정보 조회 |
| `find` | 조건 기반 리소스 검색 |
| `edit` | 편집 환경 열기 |
| `set` | 특정 속성 변경 |
| `patch` | 선언의 부분 변경 |
| `delete` | 리소스 삭제 |
| `copy` | 리소스 복제 |
| `move` | 리소스 위치 변경 |
| `rename` | 리소스 이름 변경 |
| `watch` | 리소스 변경 구독 |

## 7.2. Composition Operations

| Verb | 의미 |
|---|---|
| `compose` | 여러 선언 및 기능 합성 |
| `extend` | 기존 선언 확장 |
| `override` | 기존 기능 및 정책 재정의 |
| `merge` | 선언 병합 |
| `attach` | 구성 요소 연결 |
| `detach` | 구성 요소 분리 |
| `connect` | 의미적 관계 생성 |
| `disconnect` | 관계 제거 |
| `instantiate` | 선언의 인스턴스 생성 |
| `configure` | 매개변수 및 정책 구성 |

## 7.3. Declaration Operations

| Verb | 의미 |
|---|---|
| `apply` | 선언 상태 적용 |
| `validate` | 선언 유효성 검증 |
| `compile` | 선언 컴파일 |
| `resolve` | 의존성 및 참조 해석 |
| `explain` | 의미 및 실행 계획 분석 |
| `diff` | 변경 전후 비교 |
| `plan` | 적용 예정 변경 분석 |
| `preview` | 변경 결과 미리보기 |
| `commit` | 변경 확정 |
| `rollback` | 이전 선언 버전 복구 |
| `import` | 외부 선언 및 리소스 가져오기 |
| `export` | 선언 및 리소스 내보내기 |

## 7.4. Runtime Operations

| Verb | 의미 |
|---|---|
| `run` | 프로젝트 및 런타임 실행 |
| `start` | 실행 시작 |
| `stop` | 실행 종료 |
| `pause` | 실행 일시 정지 |
| `resume` | 실행 재개 |
| `restart` | 런타임 재시작 |
| `step` | 프레임 또는 틱 단위 실행 |
| `simulate` | 시뮬레이션 |
| `capture` | 이미지 및 영상 캡처 |
| `profile` | 실행 성능 분석 |
| `benchmark` | 성능 측정 |
| `test` | 테스트 실행 |
| `trace` | 실행 흐름 추적 |
| `record` | 실행 상태 및 입력 기록 |
| `replay` | 기록된 실행 재생 |

## 7.5. Editor Operations

| Verb | 의미 |
|---|---|
| `open` | 작업 공간 및 오브젝트 열기 |
| `close` | 작업 공간 및 오브젝트 닫기 |
| `select` | 대상 선택 |
| `focus` | 특정 작업 대상 집중 |
| `place` | 작업 오브젝트 배치 |
| `resize` | 오브젝트 크기 변경 |
| `dock` | 오브젝트 도킹 |
| `split` | 작업 영역 분할 |
| `group` | 오브젝트 그룹화 |
| `ungroup` | 그룹 해제 |
| `zoom` | 확대 및 축소 |
| `pan` | 캔버스 이동 |

## 7.6. Data Operations

| Verb | 의미 |
|---|---|
| `query` | 선언형 데이터 조회 |
| `filter` | 조건 기반 필터링 |
| `project` | 필요한 필드 추출 |
| `sort` | 데이터 정렬 |
| `aggregate` | 데이터 집계 |
| `count` | 데이터 개수 계산 |
| `transform` | 데이터 변환 |
| `format` | 출력 형식 변환 |

위 목록은 장기적인 공통 어휘 후보이며, 모든 Verb를 초기 버전에서 구현할 필요는 없다.

의미가 중복되는 연산은 통합하고, 공통 Verb와 도메인 고유 연산을 명확하게 구분한다.

---

# 8. Resource-Oriented Architecture

## 8.1. 모든 주요 엔진 대상을 Resource로 표현

CLI에서 제어할 수 있는 엔진 및 에디터의 주요 대상을 Resource로 표현한다.

Resource는 타입, 식별자, 스키마, 상태, Capability 및 지원 연산을 가진다.

## 8.2. 엔진 리소스

| 도메인 | Resource |
|---|---|
| Project | project, configuration, build |
| World | world, scene, region, chunk |
| ECS | entity, component, archetype, system |
| Relation | relation, hierarchy, ownership |
| Graphics | camera, light, renderer, render-pass |
| Material | material, shader, texture, sampler |
| Geometry | mesh, geometry, spline, field |
| Asset | asset, prefab, model, animation-clip |
| Environment | terrain, biome, vegetation, weather |
| Physics | collider, rigidbody, joint, simulation |
| Animation | animation, skeleton, pose, timeline |
| Audio | audio-source, mixer, audio-graph |
| UI | ui, widget, theme, layout |
| Gameplay | ability, effect, attribute, rule |
| AI | agent, behavior, statechart, navigation |
| Networking | session, replication, connection |
| Package | package, module, capability |
| Compiler | declaration, ir, execution-plan |
| Runtime | runtime, event, snapshot, metric |

## 8.3. 에디터 리소스

| 도메인 | Resource |
|---|---|
| Workspace | workspace, workspace-package |
| Canvas | canvas, frame, group, connection |
| Editor Object | editor-object, inspector, viewport |
| Layout | layout, tab, split, dock |
| Development | terminal, code-editor, document |
| Debugging | profiler, debugger, test-runner |
| AI | ai-session, ai-task, generation |
| Collaboration | collaborator, comment, review |

모든 내부 객체를 무조건 Resource로 노출하지 않는다.

독립적인 식별, 조회, 변경, 관리 및 외부 제어가 필요한 대상을 중심으로 Resource를 정의한다.

---

# 9. Extensible Resource Registry

Kubernetes CRD와 유사한 개념으로 엔진의 Resource Type을 동적으로 등록할 수 있도록 한다.

새로운 엔진 패키지가 추가될 때마다 CLI 코어를 직접 수정하지 않고도 새로운 Resource를 제어할 수 있어야 한다.

```typescript
const MaterialResource = defineResource(
    kind("material"),

    schema(MaterialSchema),

    identity(MaterialId),

    supports(
        create(),
        get(),
        inspect(),
        patch(),
        compose(),
        validate(),
        delete(),
        watch(),
    ),
);
```

Resource가 등록되면 지원하는 연산을 CLI에서 사용할 수 있다.

```bash
engine create material concrete
engine get materials
engine inspect material concrete
engine patch material concrete
engine watch materials
```

새로운 생태계 시뮬레이션 패키지를 추가하는 경우:

```typescript
const EcosystemResource = defineResource(
    kind("ecosystem"),

    schema(EcosystemSchema),

    supports(
        create(),
        get(),
        inspect(),
        patch(),
        simulate(),
        watch(),
    ),
);
```

```bash
engine create ecosystem alpine
engine simulate ecosystem alpine
engine inspect ecosystem alpine
```

Resource Schema만으로 모든 도메인 동작이 자동 구현되는 것은 아니다.

각 Resource는 공통 연산의 실행 의미, 검증 규칙 및 필요한 핸들러를 제공해야 한다.

Registry는 이를 CLI, GUI, SDK 및 AI 인터페이스에 일관되게 노출하는 역할을 담당한다.

---

# 10. Verb × Resource Capability Matrix

모든 Verb가 모든 Resource에 적용되는 것은 아니다.

각 Resource가 지원하는 연산을 명시적으로 선언한다.

| Verb | Entity | Material | World | Package | Viewport |
|---|---|---|---|---|---|
| create | O | O | O | O | O |
| get | O | O | O | O | O |
| inspect | O | O | O | O | O |
| patch | O | O | O | O | O |
| compose | O | O | O | O | 조건부 |
| simulate | - | - | O | - | - |
| capture | - | - | O | - | O |
| dock | - | - | - | - | O |
| compile | - | O | O | O | - |
| watch | O | O | O | O | O |

Capability Matrix는 다음 기능의 기반이 된다.

- CLI 명령 유효성 검사
- Shell 자동 완성
- 동적 도움말 생성
- GUI 메뉴 구성
- 인스펙터 기능 노출
- MCP 도구 생성
- AI 의사결정 스키마 생성
- 권한 및 접근 정책
- 자동 문서화
- 기능 동등성 검증

지원하지 않는 조합은 실행 이전에 명확한 진단 정보를 제공한다.

---

# 11. Resource Declaration Model

Resource는 가능한 한 공통 선언 구조를 사용한다.

```yaml
apiVersion: engine/v1
kind: Entity

metadata:
  name: player

spec:
  components:
    transform:
      position: [0, 0, 0]

    health:
      max: 100

    movement:
      speed: 5
```

Resource의 실제 실행 상태는 선언 상태와 구분한다.

```yaml
apiVersion: engine/v1
kind: Entity

metadata:
  name: player
  revision: 42

spec:
  components:
    health:
      max: 100

status:
  health:
    current: 80

  lifecycle: active
```

## 11.1. Resource 구성 요소

| 영역 | 책임 |
|---|---|
| `apiVersion` | 선언 및 프로토콜 버전 |
| `kind` | Resource 유형 |
| `metadata` | 식별자, 태그, 버전 |
| `spec` | 선언된 구성 및 의도 |
| `status` | 관측된 실행 상태 |

`spec`은 Desired State를 표현하며, `status`는 엔진이 관측한 상태를 표현한다.

이 구조는 관리 가능한 Resource의 공통 표현이며, 모든 Game IR 노드와 ECS 컴포넌트에 동일한 객체 구조를 강제하지 않는다.

런타임에서는 데이터 지향적인 저장 구조와 최적화된 실행 표현을 사용한다.

---

# 12. Declarative CLI와 Imperative CLI

CLI는 명령형 인터페이스와 선언형 인터페이스를 모두 제공한다.

## 12.1. 명령형 인터페이스

```bash
engine create entity player

engine attach component health \
  --to entity/player

engine set entity player health.max 200
```

## 12.2. 선언형 인터페이스

```yaml
kind: Entity

metadata:
  name: player

spec:
  components:
    health:
      max: 200
```

```bash
engine apply -f player.yaml
```

두 인터페이스는 동일한 의미적 선언 변경으로 변환될 수 있어야 한다.

명령형 CLI는 사용자의 조작 의도를 전달하는 편리한 표현이며, 엔진 내부의 게임 정의까지 명령형으로 변경하는 것을 의미하지 않는다.

단, 다음과 같은 런타임 연산은 Desired State의 변경이 아닌 명시적인 Effect로 처리한다.

```bash
engine pause runtime main
engine step runtime main --ticks 10
engine capture viewport main
engine simulate world main --duration 60s
```

선언 편집과 실행 제어를 의미적으로 구분한다.

---

# 13. Unified Command Protocol

GUI, CLI, SDK, MCP 및 외부 API가 동일한 Command Protocol을 사용한다.

```json
{
  "protocolVersion": "1",
  "requestId": "req-001",
  "verb": "compose",
  "resource": {
    "kind": "material",
    "id": "concrete"
  },
  "arguments": {
    "features": [
      "weathering",
      "cracks",
      "microSurface"
    ]
  },
  "context": {
    "session": "main",
    "expectedRevision": 42
  }
}
```

CLI에서는 다음과 같이 표현할 수 있다.

```bash
engine compose material concrete \
  --with weathering,cracks,microSurface \
  --session main \
  --expected-revision 42
```

GUI에서는 머티리얼 에디터를 통해 동일한 연산을 생성한다.

AI는 구조화된 JSON으로 동일한 연산을 생성한다.

모든 인터페이스가 동일한 의미적 연산을 공유한다.

---

# 14. 전체 시스템 아키텍처

```text
┌──────────────────────────────────────────────┐
│               Authoring Clients              │
│                                              │
│ GUI / CLI / TUI / SDK / MCP / AI / Remote API│
└───────────────────────┬──────────────────────┘
                        │
                        ▼
┌──────────────────────────────────────────────┐
│             Unified Command Protocol         │
│                                              │
│ Verb / Resource / Arguments / Context        │
└───────────────────────┬──────────────────────┘
                        │
                        ▼
┌──────────────────────────────────────────────┐
│          Command & Resource Registry         │
│                                              │
│ Schema / Capability / Discovery / Permission │
└───────────────────────┬──────────────────────┘
                        │
                        ▼
┌──────────────────────────────────────────────┐
│              Semantic Operations             │
│                                              │
│ Query / Mutation / Composition / Effect      │
└───────────────┬─────────────────┬────────────┘
                │                 │
                ▼                 ▼
┌───────────────────────┐ ┌────────────────────┐
│    Engine Services    │ │   Editor Services  │
│                       │ │                    │
│ World / ECS / Assets  │ │ Workspace / Canvas │
│ Compiler / Runtime    │ │ Object / Layout    │
└───────────────┬───────┘ └──────────┬─────────┘
                │                   │
                ▼                   ▼
┌──────────────────────────────────────────────┐
│      Declaration Store & Transaction Layer   │
│                                              │
│ Game IR / Workspace IR / Revision / History  │
└───────────────────────┬──────────────────────┘
                        │
                        ▼
┌──────────────────────────────────────────────┐
│       Incremental Compiler & Live Runtime    │
│                                              │
│ CPU / GPU / ECS / Reactive UI / Simulation   │
└──────────────────────────────────────────────┘
```

GUI는 CLI 실행 파일을 내부적으로 호출할 필요가 없다.

CLI 역시 GUI의 마우스와 키보드를 자동 조작하는 방식에 의존하지 않는다.

두 인터페이스 모두 공통 의미적 서비스와 명령 체계를 사용한다.

---

# 15. GUI-CLI Feature Parity

GUI 에디터에서만 수행할 수 있는 의미적 편집 기능을 만들지 않는 것을 원칙으로 한다.

## 15.1. 에디터 오브젝트 제어

```bash
engine create workspace technical-art

engine create viewport world-preview \
  --target world/main

engine create inspector material-inspector \
  --target material/concrete

engine create editor-object shader-editor \
  --type shader-editor
```

## 15.2. 캔버스 배치

```bash
engine place viewport world-preview \
  --canvas main \
  --x 0 --y 0

engine resize viewport world-preview \
  --width 1280 \
  --height 720

engine place inspector material-inspector \
  --canvas main \
  --x 1400 --y 0
```

## 15.3. 탭 및 분할 화면

```bash
engine create tab-group material-workspace

engine attach editor-object shader-editor \
  --to tab-group/material-workspace

engine split workspace technical-art \
  --direction horizontal

engine dock inspector material-inspector \
  --side right
```

## 15.4. 작업 공간 저장 및 합성

```bash
engine export workspace technical-art \
  --format yaml

engine compose workspace advanced \
  --with technical-art,level-design

engine apply -f workspace.yaml
```

GUI가 연결되어 있다면 CLI에서 수행한 변경 사항이 실시간으로 에디터에 반영된다.

GUI가 존재하지 않더라도 작업 공간 선언을 생성하고 수정하고 저장할 수 있어야 한다.

## 15.5. 기능 동등성의 범위

기능 동등성은 모든 마우스 이동과 픽셀 단위 상호작용을 CLI로 복제하는 것을 의미하지 않는다.

예를 들어 지형 브러시의 모든 마우스 이동을 그대로 재현하기보다 다음과 같은 의미적 편집 연산을 제공한다.

```bash
engine sculpt terrain alpine \
  --brush raise \
  --position 100,200 \
  --radius 20 \
  --strength 0.5
```

GUI와 CLI가 동일한 편집 결과를 표현할 수 있는 것이 핵심이다.

---

# 16. Schema-Driven CLI

엔진의 모든 Capability를 수동으로 CLI 명령어에 연결하는 방식은 지양한다.

기능과 Resource의 스키마를 기반으로 CLI 인터페이스를 생성할 수 있도록 한다.

```typescript
const MountainTerrain = defineCapability(
    id("terrain.mountains"),

    parameters(
        height(meters()),
        seed(integer()),
        erosion(boolean()),
    ),

    provides(Terrain),
);
```

등록된 Capability는 범용 호출 인터페이스를 통해 사용할 수 있다.

```bash
engine invoke terrain.mountains \
  --height 3000m \
  --seed 42 \
  --erosion true
```

동일한 스키마로 도움말을 생성한다.

```bash
engine invoke terrain.mountains --help
```

```text
Capability: terrain.mountains

Parameters:
  --height     Distance
  --seed       Integer
  --erosion    Boolean

Provides:
  Terrain

Live editing:
  Supported
```

하나의 기능 정의로 다음 인터페이스를 확장할 수 있도록 한다.

```text
Capability Definition
        │
        ├── TypeScript API
        ├── JSON Schema
        ├── YAML Declaration
        ├── CLI Command
        ├── Shell Completion
        ├── GUI Inspector
        ├── MCP Tool
        ├── AI Tool Schema
        ├── Validation
        └── Documentation
```

**Define Once, Expose Everywhere.**

복잡한 도메인별 GUI와 CLI 편의 명령은 추가로 구현할 수 있지만, 실행 의미와 검증 규칙을 중복 정의하지 않는다.

---

# 17. Discoverability — 기능 탐색

인간과 AI가 엔진의 소스코드를 분석하지 않고도 사용 가능한 기능을 탐색할 수 있어야 한다.

```bash
engine get resources

engine get verbs

engine get capabilities

engine describe resource material

engine describe verb compose

engine describe capability terrain.mountains

engine get schema material --json

engine find capabilities --query "snow deformation"
```

Resource가 지원하는 연산을 조회한다.

```bash
engine get verbs --resource material --json
```

```json
{
  "resource": "material",
  "verbs": [
    "create",
    "get",
    "inspect",
    "patch",
    "compose",
    "validate",
    "delete",
    "watch"
  ]
}
```

AI는 필요한 기능과 스키마만 선택적으로 조회한다.

엔진의 기능이 수천 개로 증가하더라도 모든 기능의 명세를 AI 컨텍스트에 한 번에 포함하지 않는다.

---

# 18. Machine-Readable Output

CLI는 인간뿐만 아니라 프로그램과 AI가 사용하는 인터페이스다.

모든 주요 명령은 구조화된 출력 형식을 지원한다.

```bash
engine get entity player --format json
```

```json
{
  "apiVersion": "engine/v1",
  "kind": "Entity",
  "metadata": {
    "name": "player",
    "revision": 42
  },
  "spec": {
    "health": {
      "max": 100
    }
  },
  "status": {
    "health": {
      "current": 80
    },
    "position": [10, 0, 20]
  }
}
```

## 18.1. 출력 형식

| 형식 | 용도 |
|---|---|
| `text` | 인간이 읽는 일반 출력 |
| `table` | 리소스 목록 |
| `json` | 프로그램 및 AI |
| `ndjson` | 독립적인 이벤트 스트리밍 |
| `yaml` | 선언 편집 |
| `markdown` | 문서 및 보고서 |
| `csv` | 정형 데이터 분석 |
| `binary` | 대규모 데이터 전송 |

## 18.2. 출력 규칙

- 표준 출력에는 요청한 결과 데이터를 제공한다.
- 로그 및 진단 정보는 표준 오류와 구분한다.
- JSON 출력에 ANSI 색상 코드를 포함하지 않는다.
- 성공 및 실패를 명확한 종료 코드로 표현한다.
- 오류는 안정적인 기계 판독용 코드로 제공한다.
- 출력 스키마에 버전을 부여한다.
- 스트리밍 모드에서는 독립적인 결과 단위를 제공한다.
- 비대화형 실행에서는 사용자 입력을 무기한 기다리지 않는다.

## 18.3. 구조화된 오류

```json
{
  "status": "error",
  "code": "CAPABILITY_DEPENDENCY_MISSING",
  "message": "Terrain deformation requires physics contacts.",
  "resource": "terrain/alpine",
  "diagnostics": [
    {
      "path": "/features/deformation",
      "requires": "physics.contact"
    }
  ],
  "suggestions": [
    {
      "verb": "compose",
      "resource": "world/main",
      "arguments": {
        "feature": "physics.contact"
      }
    }
  ]
}
```

AI가 자연어 오류 메시지를 추측하여 수정 방법을 결정하는 부담을 줄인다.

---

# 19. Progressive JSON 네이티브 지원

Progressive JSON Processing을 CLI의 핵심 기능으로 제공한다.

```bash
engine apply --stdin --progressive
```

일반적인 JSON 문서의 전체 수신이 완료되기 전에도 의미적으로 완성된 operation을 추출할 수 있어야 한다.

```json
{
  "operations": [
    {
      "verb": "compose",
      "resource": "world/main",
      "arguments": {
        "feature": "terrain.mountains"
      }
    },
    {
      "verb": "compose",
      "resource": "world/main",
      "arguments": {
        "feature": "atmosphere.physical"
      }
    },
    {
      "verb": "compose",
      "resource": "world/main",
      "arguments": {
        "feature": "vegetation.alpine"
      }
    }
  ]
}
```

첫 번째 operation이 완성되면 검증과 리소스 준비를 시작한다.

AI가 다음 operation을 생성하는 동안 엔진은 이전 operation을 처리할 수 있다.

```text
AI Generation
[Decision A][Decision B][Decision C][Decision D]

Engine Processing
            [Prepare A]
                        [Prepare B]
                                    [Prepare C]
                                                [Prepare D]
```

검증된 독립 작업은 가능한 한 병행한다.

실제 변경의 확정은 유효한 트랜잭션 경계에서 수행한다.

## 19.1. 입력 형식의 구분

| 형식 | 처리 방식 |
|---|---|
| Complete JSON | 전체 문서 검증 후 처리 |
| Progressive JSON | 완성된 하위 구조를 점진적으로 추출 |
| NDJSON | 독립적인 JSON 레코드 단위 처리 |
| YAML | 선언 문서 단위 처리 |
| Binary Stream | 대규모 리소스 및 데이터 전송 |

Progressive JSON과 NDJSON을 동일한 개념으로 취급하지 않는다.

특히 AI Structured Outputs에서 일반 JSON 객체가 스트리밍되는 상황을 직접 지원하는 것이 핵심이다.

## 19.2. 적용 정책

```bash
engine apply -f game.json --atomic

engine apply --stdin --progressive

engine apply --stdin --progressive --dry-run
```

- Atomic Mode: 전체 요청을 검증하고 하나의 단위로 확정한다.
- Progressive Mode: 검증된 변경 그룹부터 순차적으로 확정한다.
- Dry Run Mode: 실제 상태를 변경하지 않고 검증한다.

스트림이 중단되거나 최종 문서가 잘못된 경우, 미확정 변경은 폐기한다.

이미 확정된 변경의 처리 방식은 Progressive Mode의 명시적인 트랜잭션 및 복구 정책을 따른다.

---

# 20. AI-Native CLI

## 20.1. 핵심 가치

**게임 개발 속도를 AI의 코드 생성 속도가 아니라 AI의 의사결정 속도에 가깝게 만든다.**

기존 AI 기반 게임 개발은 AI가 구현 코드를 작성하고, 파일을 수정하고, 시스템을 통합하고, 빌드하고, 오류를 해결하는 과정에 많은 비용을 사용한다.

우리 엔진은 이미 검증된 기능과 패키지를 AI가 탐색하고 선택하고 합성할 수 있도록 한다.

```text
Human Intent
    → AI Decision
    → Structured JSON
    → CLI / Command Protocol
    → Semantic Validation
    → Incremental Compilation
    → Live Runtime
```

GPT Decision API, JEV 및 유사한 AI 의사결정·구조화 출력 기술을 활용할 수 있는 인터페이스를 구축한다.

특정 AI 제공자에 종속되지 않는다.

## 20.2. AI와 CLI의 직접 연결

```bash
ai-generator \
  | engine apply --stdin --progressive
```

AI가 구조화된 선언을 생성하는 동안 게임 세계가 실시간으로 변화한다.

GUI 에디터가 연결되어 있다면 작업 공간과 게임 세계의 변경도 동시에 관찰할 수 있다.

## 20.3. AI의 역할

- 개발자의 의도 해석
- Resource 및 Capability 탐색
- 기능 및 패키지 선택
- 매개변수 결정
- 선언 합성
- 게임 규칙 구성
- 작업 공간 생성
- 구조화된 JSON 편집 연산 생성
- 실행 결과 평가
- 성능 및 품질 개선
- 새로운 기능이 필요한 경우 Primitive 개발

AI는 기존 기능을 사용할 때 엔진 내부 구현을 반복적으로 생성할 필요가 없어야 한다.

---

# 21. AI Autonomous Development Loop

CLI를 통해 AI가 게임을 지속적으로 관측하고 수정하고 평가할 수 있도록 한다.

```text
Observe
    ↓
Decide
    ↓
Compose
    ↓
Validate
    ↓
Apply
    ↓
Evaluate
    ↓
Observe
```

## 21.1. 상태 관측

```bash
engine inspect world main --json

engine get entities --json

engine get metrics --json
```

## 21.2. 시각적 관측

```bash
engine capture viewport main \
  --output screenshot.png
```

## 21.3. 수정

```bash
engine patch material concrete \
  --set roughness=0.8
```

## 21.4. 검증

```bash
engine validate world main

engine test gameplay

engine benchmark rendering
```

## 21.5. 결과 평가

```bash
engine capture viewport main \
  --output updated.png

engine get metrics --json
```

AI는 실제 게임 화면, 실행 상태, 테스트 결과 및 성능 지표를 기반으로 다음 의사결정을 수행한다.

AI가 수행하는 작업은 권한, 실행 예산, 최대 반복 횟수 및 취소 정책을 적용할 수 있어야 한다.

---

# 22. Persistent Daemon Architecture

CLI 실행 프로세스와 엔진 런타임의 생명주기를 분리한다.

CLI 명령을 실행할 때마다 엔진 전체를 초기화하지 않는다.

```bash
engine start daemon

engine create runtime adventure

engine start runtime adventure
```

다른 터미널에서 동일한 런타임에 연결한다.

```bash
engine inspect runtime adventure

engine apply -f world.json \
  --session adventure

engine apply --stdin \
  --session adventure \
  --progressive
```

```text
CLI A ──────────┐
CLI B ──────────┤
GUI Editor ─────┤
AI Agent ───────┼── Engine Daemon
MCP Client ─────┤         │
Remote SDK ─────┘         ├── Game Runtime
                          ├── Editor Runtime
                          ├── Headless Runtime
                          └── Simulation Runtime
```

Daemon은 다음 책임을 담당한다.

- 런타임 세션 관리
- 명령 전달
- 이벤트 스트리밍
- 트랜잭션 관리
- 클라이언트 연결
- 권한 및 인증
- 리소스 예산
- 작업 취소
- 실행 상태 관측

CLI가 종료되더라도 지속 실행하도록 설정된 게임 런타임은 유지된다.

브라우저 기반 WebGPU 런타임은 브라우저 내부에서 실행될 수 있으므로, Daemon은 반드시 모든 런타임을 동일한 프로세스에서 실행해야 하는 것은 아니다.

---

# 23. Context & Session Management

여러 프로젝트와 런타임을 동시에 관리할 수 있도록 Context를 제공한다.

```bash
engine get contexts

engine use context adventure

engine get runtimes

engine inspect runtime main
```

명시적인 Context 지정도 지원한다.

```bash
engine get entities \
  --context adventure \
  --session main
```

Context에는 다음 정보가 포함될 수 있다.

| 항목 | 의미 |
|---|---|
| Project | 현재 프로젝트 |
| Endpoint | 연결할 엔진 서비스 |
| Runtime | 실행 중인 런타임 |
| Workspace | 현재 작업 공간 |
| Namespace | 리소스 이름 범위 |
| Credentials | 인증 정보 참조 |
| Output Policy | 기본 출력 형식 |

AI와 자동화 도구에서는 가능한 한 대상 프로젝트와 세션을 명시하도록 한다.

잘못된 런타임이나 프로젝트를 변경하는 문제를 방지한다.

---

# 24. Headless-First Architecture

GUI 에디터가 없어도 엔진의 주요 기능을 실행할 수 있어야 한다.

```bash
engine run --headless

engine simulate world main --duration 60s

engine test --all

engine benchmark ecs --entities 100000

engine build --target web
```

Headless 환경은 다음 분야에 활용한다.

- CI/CD
- AI 기반 게임 개발
- 자동 테스트
- 게임 서버
- 대규모 시뮬레이션
- 게임 밸런싱
- 부하 테스트
- 절차적 에셋 생성
- 회귀 테스트
- 클라우드 기반 게임 제작
- 원격 개발

렌더링이 필요한 경우 Offscreen Rendering 환경을 별도로 제공한다.

Headless 실행과 GPU 없는 실행을 동일한 개념으로 취급하지 않는다.

---

# 25. Unix Pipeline & Command Composition

CLI는 Unix Pipeline을 통해 다른 프로그램과 자유롭게 연결할 수 있어야 한다.

```bash
engine get entities --json \
  | jq '.items[] | select(.health.current < 20)'
```

엔진 자체의 선언형 데이터 연산도 제공할 수 있다.

```bash
engine get entities --json \
  | engine filter --where 'health.current < 20' \
  | engine project id,health \
  | engine format table
```

패키지와 선언도 파이프라인으로 합성한다.

```bash
engine export package @game/survival --json \
  | engine validate --stdin \
  | engine apply --stdin
```

이 예시에서 `validate`는 성공 시 입력 선언을 전달하는 파이프라인 모드를 사용한다고 가정한다. 실제 명령 규격에서 출력 계약을 명확하게 정의한다.

## 25.1. 파이프라인 설계 원칙

- 명령은 가능한 한 독립적인 책임을 가진다.
- 명령의 입력 및 출력 타입을 명시한다.
- 출력 결과를 다른 명령의 입력으로 사용할 수 있어야 한다.
- 불필요한 상태 변경을 최소화한다.
- 조회 및 변환과 부수 효과를 구분한다.
- 스트리밍 입력과 출력을 지원한다.
- 실패 전파 및 종료 코드 정책을 정의한다.

엔진의 함수 합성 철학을 터미널의 데이터 흐름에도 적용한다.

---

# 26. Declarative Query

게임 세계와 에디터 상태를 선언적으로 조회할 수 있도록 한다.

```bash
engine get entities \
  --where 'health.current < 20' \
  --sort health.current \
  --limit 10 \
  --json
```

```bash
engine get entities \
  --with component:rigidbody \
  --tag enemy
```

관계 기반 조회도 지원한다.

```bash
engine get entities \
  --related-to entity/player \
  --relation owns
```

공간 기반 조회:

```bash
engine get entities \
  --within sphere:0,0,0,100m
```

실제 Query는 엔진의 타입 기반 Query IR로 변환한다.

문자열 기반 조건을 임의의 JavaScript 코드로 실행하지 않는다.

스키마 검증, 타입 검사 및 데이터 접근 최적화를 수행할 수 있는 제한된 선언형 표현을 사용한다.

---

# 27. Package Composition CLI

패키지를 독립적인 합성 대상으로 취급한다.

```bash
engine find packages --query survival

engine describe package @game/survival
```

패키지 합성:

```bash
engine compose package tactical-survival \
  --with @game/survival \
  --with @game/tactical-combat \
  --with @engine/weather \
  --with @engine/destruction
```

합성 결과 검증:

```bash
engine validate package tactical-survival

engine explain package tactical-survival
```

기능 확장 및 재정의:

```bash
engine extend package tactical-survival \
  --with @community/realistic-weather

engine override package tactical-survival \
  --target damage-policy \
  --with realistic-damage
```

패키지 내보내기:

```bash
engine export package tactical-survival \
  --format json
```

패키지 합성 시 다음 정보를 검증한다.

- 버전 호환성
- 의존성
- Capability 충족 여부
- 심볼 충돌
- 리소스 소유권
- 상태 변경 충돌
- 실행 백엔드 호환성
- 합성 제약
- 라이선스 및 배포 정책

---

# 28. Plan, Diff & Explain

Terraform 및 SQL의 분석 방식을 참고하여 실행 이전과 이후의 의미적 정보를 제공한다.

## 28.1. Plan

```bash
engine plan -f changes.json
```

적용 예정 변경 사항을 분석한다.

```text
Plan:

  + Create material concrete
  + Compose terrain.deformation
  ~ Update world vegetation density
  ~ Recompile terrain shader
  - Remove deprecated weather system

Affected resources:
  5

Runtime restart:
  Not required
```

## 28.2. Diff

```bash
engine diff world main \
  --revision 41:42
```

선언의 변경 전후를 비교한다.

## 28.3. Explain

```bash
engine explain system movement --json
```

```json
{
  "system": "movement",
  "reads": [
    "Velocity",
    "DeltaTime"
  ],
  "writes": [
    "Position"
  ],
  "execution": {
    "backend": "wasm-simd",
    "storage": "SoA",
    "parallelizable": true
  },
  "optimizations": [
    "loop-fusion",
    "query-specialization"
  ]
}
```

컴파일러가 선택한 실행 계획, 데이터 접근 구조, 최적화 및 의존성을 관측할 수 있도록 한다.

위 출력은 목표 형식의 예시이며 실제 최적화 결과를 보장하는 것은 아니다.

---

# 29. Event Streaming & Observability

CLI는 요청과 응답뿐만 아니라 지속적인 이벤트 스트리밍을 지원한다.

```bash
engine watch events --format ndjson
```

```json
{"event":"entity.created","id":"player"}
{"event":"declaration.updated","revision":43}
{"event":"compile.completed","durationMs":12}
{"event":"material.updated","id":"concrete"}
```

특정 이벤트만 구독할 수 있다.

```bash
engine watch events \
  --filter 'combat.*' \
  --format ndjson
```

성능 지표 구독:

```bash
engine watch metrics \
  --interval 1s \
  --format ndjson
```

Resource 변경 구독:

```bash
engine watch entities

engine watch materials

engine watch workspace technical-art
```

스트리밍에는 다음 기능을 고려한다.

- 이벤트 순서 및 Sequence ID
- 재연결 및 Resume Cursor
- 필터링
- Backpressure
- 이벤트 버퍼 제한
- 구독 취소
- 전송 실패 감지
- 이벤트 손실 정책

게임의 고빈도 내부 이벤트를 무조건 외부로 전달하지 않는다.

외부 관측 목적에 적합한 이벤트 스트림과 샘플링 정책을 제공한다.

---

# 30. Transactional CLI

복합적인 게임 변경을 안전하게 적용할 수 있도록 한다.

```bash
engine apply changes.json --dry-run

engine apply changes.json --atomic

engine apply changes.json --progressive

engine apply changes.json --expected-revision 42
```

명시적인 트랜잭션도 지원할 수 있다.

```bash
TX=$(engine begin transaction --format id)

engine create entity enemy --transaction "$TX"

engine attach component health \
  --to entity/enemy \
  --transaction "$TX"

engine commit transaction "$TX"
```

## 30.1. 트랜잭션 처리 과정

```text
Receive
    → Parse
    → Resolve
    → Validate
    → Stage
    → Compile
    → Prepare Resources
    → Commit
    → Publish Events
```

실패 시 기존 실행 상태를 최대한 유지한다.

## 30.2. 변경 관리

| 기능 | 목적 |
|---|---|
| Revision | 선언 버전 관리 |
| Expected Revision | 동시 편집 충돌 감지 |
| Transaction | 복합 변경의 원자성 |
| Checkpoint | 복구 지점 |
| Rollback | 이전 선언 복구 |
| Undo / Redo | 편집 이력 관리 |
| Idempotency Key | 중복 요청 방지 |
| Cancellation | 진행 중인 작업 취소 |
| Timeout | 실행 시간 제한 |

선언 변경의 원자성과 외부 부수 효과의 원자성을 구분한다.

이미 진행된 물리 시뮬레이션이나 외부 시스템에 전달된 Effect는 단순한 선언 롤백만으로 복구할 수 없을 수 있다.

---

# 31. Visual Feedback & Capture

CLI에서 실제 게임의 시각적 결과를 확인할 수 있도록 한다.

```bash
engine capture viewport main \
  --width 1920 \
  --height 1080 \
  --output screenshot.png
```

```bash
engine capture camera player \
  --output player-view.png
```

```bash
engine record viewport main \
  --duration 10s \
  --output preview.mp4
```

지원할 관측 대상:

- 게임 화면
- 특정 카메라
- 에디터 캔버스
- 머티리얼 프리뷰
- 에셋 프리뷰
- UI 화면
- 렌더 패스
- Depth Buffer
- Normal Buffer
- G-Buffer
- Shadow Map
- Debug Overlay

AI가 렌더링 결과를 평가하고 구조화된 JSON을 통해 게임을 수정하는 피드백 루프를 지원한다.

---

# 32. TUI — Terminal User Interface

K9s와 유사한 컨텍스트 기반 리소스 탐색 환경을 제공할 수 있다.

```bash
engine tui
```

```text
┌──────────────────────────────────────────────┐
│ ENGINE TUI / Project Adventure / Live        │
├──────────────┬───────────────────────────────┤
│ Resources    │ Entity: Player                │
│              │                               │
│ Worlds       │ Position: [10, 0, 20]         │
│ Entities     │ Health:   80 / 100            │
│ Materials    │ Components: 8                 │
│ Systems      │                               │
│ Packages     │ Declaration / Runtime State   │
│ Workspaces   │                               │
├──────────────┴───────────────────────────────┤
│ Events / Metrics / Diagnostics               │
├──────────────────────────────────────────────┤
│ > compose world weather.dynamic              │
└──────────────────────────────────────────────┘
```

TUI는 다음 기능을 제공할 수 있다.

- Resource 탐색
- 검색 및 필터링
- 상태 조회
- 선언 편집
- 패키지 탐색
- 실행 중인 런타임 관리
- 이벤트 스트림
- 성능 지표
- 테스트 결과
- 명령어 실행
- 컨텍스트 전환
- 단축키 및 사용자 정의 작업

TUI 역시 별도의 엔진 제어 체계를 구축하지 않는다.

공통 Command Registry 및 Resource Registry를 사용하는 추가 프런트엔드로 제공한다.

---

# 33. CLI, MCP, SDK 및 Remote API

모든 외부 인터페이스는 동일한 의미 체계를 공유한다.

```text
Command & Resource Registry
    │
    ├── CLI Adapter
    ├── TUI Adapter
    ├── GUI Adapter
    ├── TypeScript SDK
    ├── MCP Adapter
    ├── HTTP Adapter
    ├── WebSocket Adapter
    └── AI Decision Adapter
```

| 인터페이스 | 주요 목적 |
|---|---|
| CLI | 터미널 및 자동화 |
| TUI | 터미널 기반 탐색 |
| GUI | 시각적 편집 |
| SDK | 프로그램 내부 제어 |
| MCP | AI 도구 기반 제어 |
| HTTP | 원격 요청 |
| WebSocket | 실시간 양방향 연결 |
| AI Decision Adapter | 구조화된 의사결정 연동 |

MCP를 구현하기 위해 CLI의 텍스트 출력을 다시 파싱하는 구조를 기본으로 삼지 않는다.

공통 서비스와 스키마를 통해 직접 연동한다.

---

# 34. CLI 자체의 Package Composition

CLI 명령과 명령어 그룹 역시 합성 가능한 패키지로 제공한다.

```typescript
const EngineCLI = cli(
    ResourceCommands,
    DeclarationCommands,
    RuntimeCommands,
    PackageCommands,
    CompilerCommands,
);
```

에디터 CLI:

```typescript
const EditorCLI = compose(
    EngineCLI,
    WorkspaceCommands,
    CanvasCommands,
    EditorObjectCommands,
);
```

서버 전용 CLI:

```typescript
const ServerCLI = cli(
    RuntimeCommands,
    SimulationCommands,
    NetworkingCommands,
    PersistenceCommands,
    ProfilerCommands,
);
```

Technical Artist 전용 CLI:

```typescript
const TechnicalArtistCLI = cli(
    AssetCommands,
    MaterialCommands,
    ShaderCommands,
    GeometryCommands,
    RenderingCommands,
    CaptureCommands,
);
```

새로운 패키지가 제공하는 Resource와 Capability를 등록하면 CLI의 기능도 함께 확장된다.

---

# 35. 패키지 아키텍처

CLI 전용 기능은 엔진 코어 및 에디터 패키지와 구분한다.

```text
project/
├── packages/
│   ├── engine/
│   │   ├── core/
│   │   ├── algebra/
│   │   ├── schema/
│   │   ├── composition/
│   │   ├── resource/
│   │   ├── capability/
│   │   ├── command/
│   │   ├── protocol/
│   │   ├── progressive-json/
│   │   ├── compiler/
│   │   ├── runtime/
│   │   └── transaction/
│   │
│   ├── editor/
│   │   ├── core/
│   │   ├── workspace/
│   │   ├── object/
│   │   ├── canvas/
│   │   ├── layout/
│   │   └── commands/
│   │
│   ├── cli/
│   │   ├── core/
│   │   ├── parser/
│   │   ├── registry/
│   │   ├── schema/
│   │   ├── composition/
│   │   ├── commands/
│   │   ├── completion/
│   │   ├── help/
│   │   ├── formatter/
│   │   ├── diagnostics/
│   │   ├── context/
│   │   ├── session/
│   │   ├── transport/
│   │   ├── streaming/
│   │   ├── pipeline/
│   │   ├── engine/
│   │   ├── editor/
│   │   ├── daemon/
│   │   └── tui/
│   │
│   └── integrations/
│       ├── mcp/
│       ├── ai/
│       ├── http/
│       └── websocket/
│
└── apps/
    ├── cli/
    ├── daemon/
    ├── editor/
    └── playground/
```

## 35.1. Engine Foundation

| 패키지 | 책임 |
|---|---|
| `@engine/resource` | 공통 Resource 모델 |
| `@engine/resource-registry` | Resource 등록 및 탐색 |
| `@engine/capability` | 기능 및 지원 연산 |
| `@engine/command` | 의미적 명령 규격 |
| `@engine/command-registry` | 명령 등록 및 실행 |
| `@engine/protocol` | 공통 제어 프로토콜 |
| `@engine/progressive-json` | 점진적 JSON 처리 |
| `@engine/query` | 선언형 데이터 조회 |
| `@engine/transaction` | 트랜잭션 및 변경 확정 |
| `@engine/diagnostics` | 공통 진단 정보 |

## 35.2. CLI Foundation

| 패키지 | 책임 |
|---|---|
| `@cli/core` | CLI 공통 기반 |
| `@cli/parser` | 인자 및 옵션 파싱 |
| `@cli/grammar` | Verb-First 문법 |
| `@cli/registry` | CLI 명령 노출 |
| `@cli/schema` | 스키마 기반 명령 생성 |
| `@cli/composition` | 명령 그룹 합성 |
| `@cli/completion` | Shell 자동 완성 |
| `@cli/help` | 동적 도움말 |
| `@cli/formatter` | 출력 형식 변환 |
| `@cli/diagnostics` | CLI 오류 표현 |
| `@cli/config` | CLI 설정 |
| `@cli/pipeline` | 파이프라인 처리 |

## 35.3. Connectivity & Runtime

| 패키지 | 책임 |
|---|---|
| `@cli/context` | 프로젝트 및 연결 컨텍스트 |
| `@cli/session` | 런타임 세션 |
| `@cli/transport` | 통신 어댑터 |
| `@cli/streaming` | 표준 입출력 스트리밍 |
| `@cli/subscription` | 이벤트 구독 |
| `@cli/remote` | 원격 엔진 제어 |
| `@cli/daemon` | Daemon 제어 인터페이스 |
| `@cli/auth` | 인증 및 권한 전달 |

## 35.4. Domain Commands

| 패키지 | 책임 |
|---|---|
| `@cli/engine` | 엔진 제어 명령 |
| `@cli/editor` | 에디터 제어 명령 |
| `@cli/workspace` | 작업 공간 명령 |
| `@cli/package` | 패키지 합성 |
| `@cli/compiler` | 컴파일 및 실행 계획 |
| `@cli/assets` | 에셋 관리 |
| `@cli/testing` | 테스트 |
| `@cli/benchmark` | 성능 측정 |
| `@cli/capture` | 시각적 결과 캡처 |
| `@cli/tui` | 터미널 UI |

## 35.5. AI & External Integration

| 패키지 | 책임 |
|---|---|
| `@integration/mcp` | MCP 도구 노출 |
| `@integration/ai` | AI Provider 추상화 |
| `@integration/ai-decision` | 구조화된 AI 의사결정 |
| `@integration/structured-output` | AI 출력 연동 |
| `@integration/http` | HTTP API |
| `@integration/websocket` | 양방향 실시간 연결 |

패키지 명칭은 논리적 책임을 나타내는 설계 후보이며 실제 배포 단위는 구현 과정에서 조정한다.

---

# 36. 의존성 및 책임 분리

```text
CLI Application
       │
       ▼
@cli/*
       │
       ├──────────→ @editor/*
       │                 │
       ▼                 ▼
          @engine/*
               │
               ▼
       Platform & Runtime
```

다음 의존성 원칙을 유지한다.

- 엔진은 CLI에 의존하지 않는다.
- 엔진은 에디터에 의존하지 않는다.
- CLI 코어는 에디터에 의존하지 않는다.
- 에디터 제어 기능은 선택적으로 CLI에 합성한다.
- 에디터는 엔진의 공통 Command 및 Resource 체계를 사용한다.
- MCP와 외부 API는 공통 서비스에 의존한다.
- CLI는 GUI가 없는 환경에서도 독립적으로 실행된다.

Daemon의 실제 세션 관리 및 서비스 구현은 CLI 프런트엔드와 분리한다.

CLI는 Daemon을 실행하고 연결하고 제어하는 클라이언트 역할을 담당할 수 있다.

---

# 37. 보안 및 권한 관리

AI가 엔진과 에디터의 모든 의미적 기능에 접근할 수 있다는 것이 모든 권한을 무조건 부여한다는 의미는 아니다.

| 권한 | 범위 |
|---|---|
| Read | 선언 및 상태 조회 |
| Preview | 변경 미리보기 |
| Edit | 게임 선언 편집 |
| Execute | 런타임 및 시뮬레이션 실행 |
| Workspace | 작업 공간 변경 |
| Asset | 에셋 생성 및 편집 |
| Filesystem | 파일 접근 |
| Network | 외부 네트워크 접근 |
| Package | 패키지 설치 및 실행 |
| Publish | 결과물 배포 |
| Administration | 엔진 및 세션 관리 |

다음 기능을 고려한다.

- Capability 기반 권한
- Resource 범위 제한
- 프로젝트별 접근 제어
- 세션별 권한
- AI 작업 권한
- 외부 패키지 실행 격리
- 명령 실행 감사 기록
- 실행 시간 제한
- CPU 및 GPU 예산
- 메모리 예산
- 작업 취소
- 위험한 변경에 대한 승인 정책

권한 검증은 CLI에만 구현하지 않고 공통 서비스 계층에서 수행한다.

다른 인터페이스를 사용하여 권한 검증을 우회할 수 없어야 한다.

---

# 38. CLI 사용성 설계

CLI는 AI뿐만 아니라 인간 개발자에게도 편리해야 한다.

## 38.1. Shell Completion

```bash
engine compose <TAB>
```

지원하는 Resource 유형을 자동 완성한다.

```bash
engine compose material <TAB>
```

사용 가능한 머티리얼 식별자를 자동 완성한다.

## 38.2. 동적 도움말

```bash
engine --help

engine compose --help

engine compose material --help
```

## 38.3. 공통 옵션

| 옵션 | 역할 |
|---|---|
| `--context` | 프로젝트 및 연결 컨텍스트 |
| `--session` | 런타임 세션 |
| `--namespace` | Resource 범위 |
| `--format` | 출력 형식 |
| `--stdin` | 표준 입력 사용 |
| `--file` | 파일 입력 |
| `--progressive` | 점진적 처리 |
| `--atomic` | 원자적 적용 |
| `--dry-run` | 실제 적용 없는 검증 |
| `--timeout` | 실행 시간 제한 |
| `--expected-revision` | 변경 충돌 방지 |
| `--transaction` | 트랜잭션 지정 |
| `--quiet` | 최소 출력 |
| `--verbose` | 상세 출력 |
| `--no-color` | 색상 출력 비활성화 |
| `--non-interactive` | 비대화형 실행 |

## 38.4. Alias

```bash
engine get ent

engine get mat

engine get ws
```

Resource의 단수형, 복수형 및 별칭을 Registry에서 관리한다.

단, 별칭 충돌을 방지하고 AI 및 자동화에서는 정규화된 명칭 사용을 권장한다.

---

# 39. 핵심 성능 지표

CLI 자체의 성능을 엔진의 주요 품질 지표로 관리한다.

| 지표 | 검증 목적 |
|---|---|
| CLI Startup Latency | CLI 초기 실행 시간 |
| Command Dispatch Latency | 명령 전달 지연 |
| Resource Discovery Latency | 기능 탐색 속도 |
| Schema Resolution Latency | 스키마 조회 속도 |
| Time to First Operation | 첫 번째 유효 연산 처리 시간 |
| Time to First Visual Change | 첫 번째 시각적 변화까지의 시간 |
| Progressive Throughput | 초당 처리 가능한 선언 수 |
| Live Edit Latency | 실시간 변경 반영 시간 |
| Incremental Compile Latency | 증분 컴파일 시간 |
| Session Reconnect Time | 런타임 재연결 시간 |
| Event Delivery Latency | 이벤트 전달 지연 |
| Pipeline Throughput | 파이프라인 처리량 |
| Runtime Frame Impact | CLI 편집의 프레임 영향 |
| AI Token Cost | AI 작업에 필요한 토큰 비용 |
| AI Operation Success Rate | AI 연산 성공률 |
| GUI-CLI Parity | 의미적 기능 동등성 |
| Headless Coverage | GUI 없이 수행 가능한 기능 비율 |
| Command Schema Coverage | 스키마가 정의된 명령 비율 |

GUI-CLI Parity는 지원 대상 의미적 편집 기능을 기준으로 100%를 장기 목표로 설정한다.

새로운 GUI 편집 기능을 추가할 때 공통 명령 체계를 통해 외부에서도 사용할 수 있는지 검증한다.

---

# 40. 구현 로드맵

## Phase 0. Semantic Command Foundation

- Verb 규격
- Resource 규격
- Command Declaration
- Resource Registry
- Command Registry
- Capability Matrix
- 공통 스키마
- 구조화된 오류
- 권한 모델

## Phase 1. Basic Verb-First CLI

- CLI 인자 파싱
- Verb-First 문법
- Resource 조회
- Resource 생성 및 변경
- JSON 출력
- YAML 및 JSON 입력
- 동적 도움말
- Shell 자동 완성

## Phase 2. Headless Engine

- 프로젝트 관리
- 엔진 실행
- 컴파일
- 빌드
- 테스트
- 시뮬레이션
- Resource 탐색
- 실행 계획 분석

## Phase 3. Live Runtime Control

- Persistent Daemon
- Runtime Session
- Context 관리
- 실시간 선언 편집
- 이벤트 구독
- Transaction
- Revision
- Rollback

## Phase 4. Progressive JSON

- Incremental JSON Parsing
- Operation Boundary Detection
- Streaming Validation
- Dependency Resolution
- Incremental Compilation
- Progressive Application
- Backpressure
- Cancellation

## Phase 5. Editor Feature Parity

- Workspace 제어
- Editor Object 제어
- Canvas 배치
- 탭 및 분할 화면
- 인스펙터 제어
- 뷰포트 제어
- 작업 공간 저장 및 합성
- GUI와 CLI의 실시간 동기화

## Phase 6. AI-Native Integration

- AI Decision Interface
- GPT Decision API 및 JEV 연동 검토
- Structured Outputs
- Capability Discovery
- 동적 AI 스키마
- MCP
- 시각적 피드백
- 자동 테스트
- AI 기반 점진적 게임 개발

## Phase 7. CLI Ecosystem

- CLI Package Composition
- 사용자 정의 Resource
- 도메인 고유 Verb 확장
- Unix Pipeline
- 선언형 Query
- 원격 개발
- TUI
- 다중 사용자 및 AI 협업

---

# 41. 핵심 검증 시나리오

다음 시나리오를 통해 CLI 아키텍처의 실질적인 가치를 검증한다.

## Scenario A. CLI-Only Game Development

GUI 에디터를 실행하지 않고 CLI만으로 게임을 생성한다.

```bash
engine create project adventure

engine create world main

engine compose world main \
  --with terrain.mountains,atmosphere.physical

engine create entity player

engine compose entity player \
  --with locomotion,first-person-camera

engine run
```

## Scenario B. Live Editor Control

실행 중인 GUI 에디터의 작업 공간을 CLI로 구성한다.

```bash
engine create workspace technical-art

engine create viewport world-preview

engine create inspector material-inspector

engine place viewport world-preview \
  --x 0 --y 0

engine place inspector material-inspector \
  --x 1400 --y 0
```

## Scenario C. AI Progressive Generation

AI의 구조화된 JSON 출력을 CLI에 연결한다.

```bash
ai-generator \
  | engine apply --stdin --progressive
```

전체 AI 응답이 완료되기 전에 첫 번째 유효한 게임 변경이 발생하는지 검증한다.

## Scenario D. Resource Extensibility

새로운 패키지를 등록한 후 CLI 코어를 수정하지 않고 새로운 Resource를 조회하고 편집할 수 있는지 검증한다.

## Scenario E. GUI-CLI Semantic Parity

동일한 편집 작업을 GUI와 CLI에서 각각 수행한 후 생성된 Game IR 및 선언 상태가 의미적으로 동일한지 검증한다.

## Scenario F. Runtime State Preservation

실행 중인 게임에 새로운 기능을 추가하거나 기존 규칙을 변경하더라도 관련 없는 플레이어 상태와 런타임 리소스가 유지되는지 검증한다.

## Scenario G. AI Development Efficiency

동일한 게임 기능을 다음 두 방식으로 제작하여 비교한다.

- 기존 AI 코드 생성 기반 개발
- 구조화된 JSON 및 기능 합성 기반 개발

비교 대상:

- 생성 시간
- 첫 번째 실행 가능 결과까지의 시간
- 토큰 사용량
- 코드 생성량
- 수정 횟수
- 오류 발생률
- 검증 실패율
- 최종 게임 품질

---

# 42. CLI 설계 헌법

1. CLI는 엔진의 핵심 개발 인터페이스다.
2. CLI의 기본 문법은 Verb First를 따른다.
3. 소수의 공통 Verb와 확장 가능한 Resource 체계를 지향한다.
4. 모든 Resource는 지원하는 Capability를 명시한다.
5. 새로운 Resource는 CLI 코어 수정 없이 등록할 수 있어야 한다.
6. GUI에서만 접근 가능한 의미적 편집 기능을 만들지 않는다.
7. CLI, GUI, SDK, MCP 및 AI는 공통 명령 체계를 사용한다.
8. 모든 주요 명령은 기계가 읽을 수 있는 출력을 제공한다.
9. 명령과 Resource의 스키마를 외부에서 탐색할 수 있어야 한다.
10. 기능 정의로부터 CLI 인터페이스를 생성할 수 있어야 한다.
11. Progressive JSON을 네이티브 기능으로 지원한다.
12. 실행 중인 엔진을 실시간으로 편집할 수 있어야 한다.
13. CLI와 런타임의 생명주기를 분리한다.
14. GUI가 없는 환경에서도 게임을 제작하고 실행할 수 있어야 한다.
15. CLI 명령과 명령 그룹도 합성할 수 있어야 한다.
16. 조회, 선언 변경 및 부수 효과를 명확하게 구분한다.
17. 모든 변경은 검증 가능하고 관측 가능하며 추적 가능해야 한다.
18. 실행 계획과 변경 영향 범위를 설명할 수 있어야 한다.
19. 인간과 AI가 동일한 의미적 기능에 접근할 수 있어야 한다.
20. 특정 AI 모델이나 외부 서비스에 엔진을 종속시키지 않는다.
21. 엔진은 CLI 및 GUI 에디터의 존재를 전제로 하지 않는다.
22. CLI의 발전은 엔진의 근본적인 선언형 및 함수 합성 철학을 유지해야 한다.

---

# 43. 궁극적인 목표

우리 엔진의 CLI는 기존 게임 엔진에서 제공하는 보조적인 명령줄 도구를 목표로 하지 않는다.

엔진의 모든 주요 기능을 탐색하고, 합성하고, 실행하고, 편집하고, 분석할 수 있는 프로그래밍 가능한 게임 제작 플랫폼을 목표로 한다.

개발자는 GUI 없이도 게임을 제작할 수 있으며, AI는 대량의 구현 코드를 생성하지 않고도 엔진의 기능을 선택하고 합성할 수 있다.

새로운 엔진 패키지가 추가될 때마다 Resource Registry와 Capability Registry가 확장되고, CLI, GUI, MCP 및 AI의 표현력도 함께 발전한다.

CLI 명령어의 개수를 무한히 증가시키는 것이 아니라, 공통 연산과 리소스의 합성을 통해 엔진의 표현력을 확장한다.

게임도 합성하고, 시스템도 합성하고, 패키지도 합성하고, 엔진도 합성하고, 에디터도 합성하며, 엔진을 제어하는 CLI 자체도 합성한다.

---

# 44. 최종 선언

**Everything is Programmable.**

**Every Resource is Discoverable.**

**Every Capability is Describable.**

**Every Supported Operation is Accessible.**

**Every Command is Structured.**

**Every Valid Change is Observable.**

**Every Interface shares the same Semantics.**

---

**Verb-First by Grammar.**

**Resource-Oriented by Architecture.**

**Schema-Driven by Definition.**

**Composable by Nature.**

**Headless by Design.**

**Progressive by Processing.**

**AI-Native by Integration.**

**Live by Execution.**

---

GUI는 엔진의 기능을 시각적으로 표현하는 인터페이스다.

CLI는 엔진의 기능을 프로그래밍 가능한 형태로 표현하는 인터페이스다.

AI는 엔진의 기능을 이해하고 선택하고 합성하는 의사결정 주체다.

이들은 서로 다른 기능 체계를 가지지 않는다.

**하나의 엔진, 하나의 의미 체계, 그리고 무한히 확장 가능한 제작 인터페이스.**

---

# 45. 설계 검증 및 유의사항

본 제안서의 명령어, 타입, Resource 명세, 패키지 명칭 및 프로젝트 구조는 설계 후보이며 확정된 구현 명세가 아니다.

Verb First를 기본 명령 문법으로 제안하지만, 모든 도메인 고유 연산을 공통 Verb에 강제로 맞추지는 않는다.

특히 다음 기술적 과제는 프로토타입을 통해 검증해야 한다.

- 공통 Verb의 의미적 일관성
- Resource Registry의 확장성
- 동적 명령 및 스키마 생성
- GUI-CLI 기능 동등성
- 선언 변경과 런타임 Effect의 구분
- Progressive JSON의 트랜잭션 경계
- 다중 클라이언트의 동시 편집
- Daemon과 브라우저 런타임의 연결
- 대규모 이벤트 스트리밍
- AI 기능 탐색 및 컨텍스트 비용
- 외부 패키지 실행 격리
- 실시간 편집의 CPU 및 GPU 영향
- 선언 및 런타임 상태 복구

GPT Decision API와 JEV는 AI 의사결정 및 구조화 출력 기술의 연동 후보로 다룬다. 구체적인 제품 명세와 지원 기능은 실제 연동 단계에서 확인하며, 현재 확인되지 않은 API 기능을 엔진 설계의 필수 전제로 삼지 않는다.

Kubernetes, K9s, Terraform, Unity 및 기타 도구는 아키텍처 레퍼런스이며 해당 제품의 모든 기능을 그대로 구현하는 것을 목표로 하지 않는다.

CLI의 최종적인 성공 기준은 명령어의 개수가 아니다.

**소수의 일관된 연산과 확장 가능한 리소스 체계만으로 인간과 AI가 얼마나 자유롭고 빠르게 게임 세계를 표현하고 제어할 수 있는가에 있다.**