# Everlight Engine — Multi-World Runtime Architecture 제안서

[피처 개요](README.md) · [현재 구현과 개발 순서](development.ko.md) · [설계 헌법](../../../rules/constitution/README.md)

> **문서 상태** — 전달받은 제안서 23장의 순서와 내용을 유지하고, 시각화와 진행 표시를 표와 목록으로 정리했다. 아래 API와 CLI는 제안 예시다. 22장은 헌법 개정 후보이며 채택 여부는 별도 검토한다.

## 1. 제안 배경

기존 게임 엔진에서는 하나의 게임 프로세스 안에서 주된 게임 세계를 실행하고, 캐릭터 미리보기, 에디터 시뮬레이션, 리플레이, 별도의 물리 공간 등의 요구사항을 개별적인 기능으로 해결하는 경우가 많다.

그러나 하나의 런타임이 반드시 하나의 세계만 실행해야 할 근본적인 이유는 없다.

Everlight는 World를 독립적인 실행 및 시뮬레이션 단위로 정의하고, 하나의 런타임에서 여러 World를 동시에 실행할 수 있는 구조를 기본 아키텍처로 채택한다.

이를 통해 게임플레이, 렌더링, 시뮬레이션, 에디터, 테스트, AI 등 다양한 영역의 요구사항을 하나의 일관된 실행 모델로 해결하는 것을 목표로 한다.

## 2. 핵심 설계 철학

> World는 독립적으로 정의, 생성, 실행, 정지, 관찰 및 복제할 수 있는 시뮬레이션 단위이며, 하나의 Runtime은 여러 World를 동시에 실행할 수 있다.

Multi-World는 특수한 게임 기능이 아닌 엔진의 기본 실행 모델이다.

- 하나의 프로젝트는 여러 World를 정의할 수 있다.
- 하나의 World 정의로부터 여러 실행 인스턴스를 생성할 수 있다.
- World는 독립적인 상태와 실행 정책을 가진다.
- World는 렌더링 없이도 존재하고 실행될 수 있다.
- World는 다른 World의 존재를 전제하지 않는다.
- World 간 상호작용은 명시적으로 정의한다.
- 물리적인 컴퓨팅 자원은 런타임 차원에서 효율적으로 공유한다.
- 선언과 실행 인스턴스를 분리한다.

이 구조는 Everlight의 기존 핵심 철학과 연결된다.

> 수천 개의 기능을 가진 엔진보다, 수천 개의 기능을 자연스럽게 만들어낼 수 있는 엔진.

Multi-World 자체가 다양한 기능을 만들어내는 범용적인 기반이 되어야 한다.

## 3. 전체 아키텍처

### 3.1 구성 요소의 책임

| 구성 요소            | 책임                      |
| ---------------- | ----------------------- |
| Project          | 게임 전체의 선언 및 리소스 정의      |
| Runtime          | World 인스턴스의 실행과 자원 관리   |
| World Definition | World의 구성 및 실행 정책 선언    |
| World Instance   | 실제 실행 중인 독립적인 세계        |
| Scene Definition | 공간과 엔티티 구성의 선언          |
| Scene Instance   | World에 배치된 Scene의 실행 상태 |
| Entity           | World 내부의 개별 존재         |
| Component        | Entity를 구성하는 데이터        |
| System           | World의 상태를 처리하는 로직      |
| Context          | 실행 환경 및 반응형 상태 제공       |

## 4. World와 Scene의 분리

World와 Scene은 동일한 개념으로 취급하지 않는다.

**World는 실행 환경이며, Scene은 세계를 구성하는 합성 가능한 선언 단위이다.**

Scene은 자체적으로 게임 루프를 소유하지 않는다. World에 인스턴스화되었을 때 해당 World의 실행 정책에 따라 동작한다.

Scene은 다음과 같은 다양한 대상을 표현할 수 있다.

| Scene 유형          | 예시               |
| ----------------- | ---------------- |
| Level Scene       | 스테이지, 던전, 맵      |
| Environment Scene | 지형, 하늘, 조명       |
| Character Scene   | 플레이어, NPC, 몬스터   |
| Object Scene      | 건물, 무기, 차량       |
| UI Scene          | HUD, 메뉴, 인벤토리    |
| Cinematic Scene   | 연출 공간, 컷신        |
| Composite Scene   | 여러 Scene을 합성한 공간 |

Scene은 특정 유형에 종속되지 않으며, 2D와 3D를 혼합하여 구성할 수도 있다.

```ts
const city = scene("city", {
    scenes: [
        terrain,
        downtown,
        residential,
        underground,
    ],
    entities: [
        globalLighting,
        environmentAudio,
    ],
});
```

동일한 Scene 정의는 여러 World에서 재사용할 수 있으며, 하나의 World 안에서도 여러 번 인스턴스화할 수 있다.

## 5. 선언과 실행 인스턴스의 분리

World 정의는 실행 상태를 포함하지 않는 재사용 가능한 선언이다.

```ts
const battle = world("battle", {
    scenes: [
        battlefield,
        combatants,
    ],
    systems: [
        movement,
        physics,
        combat,
        animation,
    ],
    clock: fixedRate(60),
});
```

이 선언으로부터 여러 실행 인스턴스를 생성할 수 있다.

```ts
const battleA = instantiate(battle);
const battleB = instantiate(battle);
const battleC = instantiate(battle);
```

세 인스턴스는 동일한 World 정의를 사용하지만 서로 독립적인 상태를 가진다.

이 구조를 통해 World 정의의 재사용, 멀티플레이 매치 생성, 자동화 테스트, 시뮬레이션 병렬 실행을 동일한 방식으로 처리한다.

## 6. World 생명주기

모든 World는 명시적인 생명주기를 가진다.

### 6.1 기본 API

| API             | 책임               |
| --------------- | ---------------- |
| `world()`       | World 정의 생성      |
| `instantiate()` | 실행 인스턴스 생성 및 초기화 |
| `start()`       | 실행 시작            |
| `pause()`       | 자동 실행 일시정지       |
| `resume()`      | 실행 재개            |
| `step()`        | 지정된 단계만큼 수동 실행   |
| `stop()`        | 실행 종료            |
| `dispose()`     | 소유 리소스 및 상태 해제   |

### 6.2 확장 API

| API          | 책임                   |
| ------------ | -------------------- |
| `reset()`    | 초기 상태로 복귀            |
| `snapshot()` | World 상태 캡처          |
| `restore()`  | 캡처된 상태 복원            |
| `fork()`     | 현재 상태로부터 독립 World 생성 |
| `inspect()`  | 실행 상태 및 내부 데이터 관찰    |

World의 실행 중단과 리소스 해제는 구분한다. `stop()`은 실행을 종료하지만 상태를 유지할 수 있으며, `dispose()`는 해당 인스턴스의 생명주기를 최종 종료한다.

## 7. 상태 격리와 리소스 공유

Multi-World의 핵심은 모든 것을 분리하는 것이 아니라, **독립적이어야 하는 상태와 공유할 수 있는 자원을 구분하는 것**이다.

| World 소유                    | Runtime 공유                     |
| --------------------------- | ------------------------------ |
| Entity Registry             | Asset Registry                 |
| Component Storage           | Mesh Assets                    |
| Scene Instances             | Texture Assets                 |
| System State                | Shader Modules                 |
| Physics State               | GPU Device                     |
| Simulation Clock            | Worker Pool                    |
| Random State                | Audio Device                   |
| Event Queue                 | Network Transport              |
| Local Context               | File System                    |
| Runtime Material Parameters | Immutable Material Definitions |
| Render Target               | GPU Resource Allocator         |

공유 리소스는 가능한 한 불변 데이터로 관리한다.

예를 들어 동일한 캐릭터 모델을 100개의 World에서 사용하더라도 메시와 텍스처를 100번 복제할 필요는 없다.

공유 리소스에는 참조 관리와 생명주기 관리가 필요하다. 특정 World가 종료되더라도 다른 World가 사용 중인 리소스는 유지되어야 한다.

## 8. 독립적인 시간 시스템

시간은 Runtime 전체에 고정된 단일 값이 아니라, 각 World가 소유하는 실행 컨텍스트이다.

| 시간 모델         | 설명                 |
| ------------- | ------------------ |
| Real Time     | 실제 경과 시간 기반        |
| Fixed Time    | 일정한 시뮬레이션 간격       |
| Variable Time | 가변 Delta Time 기반   |
| Virtual Time  | 실제 시간과 독립적인 논리적 시간 |
| Manual Time   | 명시적인 명령으로만 진행      |
| Scaled Time   | 지정된 배율로 진행         |

```ts
const gameplay = world("gameplay", {
    clock: realtime(),
    simulation: fixedRate(60),
});

const preview = world("preview", {
    clock: realtime(),
    simulation: fixedRate(30),
});

const simulation = world("simulation", {
    clock: virtualTime(),
    simulation: unbounded(),
});

const editor = world("editor", {
    clock: manualTime(),
});
```

### 시간 독립성 시뮬레이션

아래는 동일한 런타임 안에서 World별 시간 배율과 실행 상태가 독립적으로 유지되는 개념을 보여주는 예시다.

| World | 상태 | 시간 배율 | 표시 시각 |
| --- | --- | --- | --- |
| Gameplay | Running | 1.0× | 116.3초 |
| Preview | Running | 0.5× | 58.2초 |
| Simulation | Running | 5.0× | 581.5초 |

세 시계를 함께 초기화한 뒤 같은 실제 시간이 흘렀을 때의 예시다. 표시값은 소수 첫째 자리로 반올림했으며, 엔진 성능 측정값이 아니다.

이를 통해 게임 세계를 일시정지하더라도 UI, 캐릭터 미리보기, 배경 시뮬레이션 등은 계속 실행할 수 있다.

## 9. World Scheduler

Runtime은 여러 World를 관리하는 상위 스케줄러를 제공한다.

각 World는 내부적으로 독립적인 System Execution Graph를 구성하고, Runtime Scheduler는 World 간 실행 정책과 컴퓨팅 자원 배분을 담당한다.

### 9.1 실행 정책

| 정책                   | 설명               |
| -------------------- | ---------------- |
| Priority             | World 실행 우선순위    |
| Tick Rate            | 목표 시뮬레이션 주기      |
| Frame Budget         | 프레임당 실행 비용 제한    |
| Time Budget          | 일정 시간 내 실행 비용 제한 |
| Background Execution | 비활성 World 실행 정책  |
| Visibility Policy    | 화면에 보이지 않을 때의 처리 |
| Catch-up Policy      | 밀린 시뮬레이션 처리 정책   |
| Parallel Policy      | 병렬 실행 허용 범위      |
| Suspension Policy    | 자원 부족 시 일시 중단 정책 |

```ts
const preview = world("preview", {
    execution: {
        priority: low(),
        tickRate: fixedRate(30),
        visibility: visibleOnly(),
    },
});

const gameplay = world("gameplay", {
    execution: {
        priority: high(),
        tickRate: fixedRate(60),
    },
});
```

### 9.2 World별 스케줄링 예시

같은 시각에 시작한 뒤 60 Hz 게임플레이가 두 번 진행될 동안 30 Hz 미리보기는 한 번 진행한다. 가변 고속 시뮬레이션은 할당된 예산 안에서 진행한다.

동시 실행이 반드시 물리적인 병렬 실행을 의미하지는 않는다.

실제 병렬 실행은 데이터 의존성, 읽기·쓰기 충돌, Worker 간 데이터 전달 비용 등을 분석하여 안전한 경우에만 수행한다.

## 10. 렌더링과 World의 분리

World는 렌더링 대상이 될 수 있지만, 렌더링의 존재를 전제하지 않는다.

Rendering은 World의 상태를 시각적으로 표현하는 소비자 중 하나로 취급한다.

### 지원해야 하는 렌더링 관계

| 관계                               | 활용              |
| -------------------------------- | --------------- |
| One World → One View             | 일반적인 게임 화면      |
| One World → Multiple Views       | 미니맵, 분할 화면      |
| Multiple Worlds → One Display    | 게임 화면과 캐릭터 미리보기 |
| World → Texture                  | 포털, 모니터, UI     |
| World → No View                  | 서버, 테스트, 시뮬레이션  |
| Multiple Worlds → Multiple Views | 에디터, 디버깅        |

```ts
const mainView = view({
    world: gameplay,
    camera: playerCamera,
    target: display(),
});

const characterView = view({
    world: preview,
    camera: previewCamera,
    target: texture("character-preview"),
});
```

Everlight의 WebGPU 기반 렌더러는 GPU Device를 공유하면서 World별 렌더링 데이터, Camera, Render Target을 독립적으로 관리하는 방향으로 설계한다.

## 11. 반응형 Context 시스템과의 통합

기존에 제안된 반응형 컨텍스트 시스템은 Multi-World 아키텍처의 핵심 기반이 된다.

Context는 적용 범위에 따라 계층적으로 구성할 수 있다.

| Context Scope | 예시               |
| ------------- | ---------------- |
| Runtime       | 언어, 접근성, 플랫폼     |
| World         | 시간, 난이도, 환경 설정   |
| Scene         | 지역 날씨, 지역 규칙     |
| Entity        | 개별 상태, 속성, 지역 설정 |

상위 Context의 변경은 해당 값을 상속하거나 구독하는 하위 Context에 반응형으로 전달된다.

예를 들어 Runtime의 언어 설정이 변경되면 여러 World의 UI가 동시에 변경될 수 있다. 반면 Preview World에서만 별도의 언어를 지정하는 것도 가능하다.

World의 독립적인 시간이나 물리 상태는 전역 Context 변경으로 인해 의도치 않게 영향을 받지 않아야 한다.

## 12. World 간 상호작용

World 간 상태 격리를 기본으로 하되, 필요한 경우 명시적인 통신과 데이터 교환을 지원한다.

| 방식            | 책임                   |
| ------------- | -------------------- |
| Message       | 다른 World에 데이터 전달     |
| Event         | 명시적으로 허용된 이벤트 전달     |
| Command       | 다른 World에 작업 요청      |
| Snapshot      | 특정 시점의 상태 전달         |
| Query         | 읽기 전용 상태 조회          |
| Transfer      | 엔티티 상태를 다른 World로 이전 |
| Render Output | 다른 World의 시각적 결과 사용  |

```ts
connect(gameplay, preview, {
    messages: [
        characterAppearanceChanged,
        equipmentChanged,
    ],
});
```

예를 들어 플레이어가 장비를 변경하면 Gameplay World의 장비 변경 메시지를 Preview World로 전달하여 캐릭터 미리보기를 갱신할 수 있다.

다른 World의 변경 가능한 메모리에 직접 접근하는 방식은 기본적으로 허용하지 않는다.

Entity 참조 역시 World의 식별 범위를 포함해야 한다.

```ts
type EntityRef = {
    worldId: WorldId;
    entityId: EntityId;
    generation: number;
};
```

World가 종료되거나 Entity가 제거되었을 때 오래된 참조를 감지할 수 있어야 한다.

## 13. Snapshot, Restore, Fork

World의 상태를 독립적으로 관리하면 상태 캡처 및 분기 기능으로 확장할 수 있다.

| 기능       | 의미                   |
| -------- | -------------------- |
| Snapshot | 특정 시점의 상태 기록         |
| Restore  | 기록된 상태로 복원           |
| Clone    | 동일한 상태의 독립 인스턴스 생성   |
| Fork     | 현재 상태에서 새로운 실행 경로 분기 |
| Replay   | 기록된 입력 및 이벤트 재실행     |
| Diff     | 두 World 상태 간 차이 분석   |

```ts
const initial = snapshot(gameplay);

const branchA = fork(initial);
const branchB = fork(initial);

await parallel(
    simulate(branchA, attack),
    simulate(branchB, defend),
);

const result = compare(
    inspect(branchA),
    inspect(branchB),
);
```

### 활용 가능성

| 분야      | 활용                  |
| ------- | ------------------- |
| AI      | 여러 행동의 미래 결과 평가     |
| 게임 밸런싱  | 동일 조건에서 전투 결과 비교    |
| 디버깅     | 특정 시점으로 복귀          |
| 리플레이    | 이전 상태 및 행동 재현       |
| 자동화 테스트 | 동일 초기 조건 반복 실행      |
| 네트워크    | Rollback 및 상태 재조정   |
| 에디터     | 실행 전 상태 복원          |
| 게임플레이   | 분기 세계, 시간 역행, 미래 예측 |

단, 완전한 Snapshot과 결정론적 재현을 위해서는 ECS 데이터뿐 아니라 난수 상태, 물리 엔진 내부 상태, 시스템 상태, 이벤트 큐, 타이머 및 외부 입력까지 고려해야 한다.

외부 네트워크 요청이나 파일 변경과 같은 부수 효과는 자동으로 복원할 수 없으므로 별도의 정책이 필요하다.

따라서 Snapshot과 Fork는 초기 아키텍처에서 확장 가능성을 확보하되, 완전한 구현은 후속 단계에서 진행한다.

## 14. 공간형 캔버스 에디터와의 통합

Multi-World는 Everlight의 공간형 캔버스 에디터에 특히 적합하다.

모든 Viewport는 특정 World와 Camera를 관찰하는 독립적인 캔버스 오브젝트로 정의할 수 있다.

에디터 자체가 단일 World에 종속되지 않도록 설계한다.

| 캔버스 오브젝트           | 연결 대상              |
| ------------------ | ------------------ |
| Viewport           | World + Camera     |
| Hierarchy          | World 또는 Scene     |
| Inspector          | Entity / Component |
| System Graph       | World의 실행 그래프      |
| Profiler           | Runtime 또는 World   |
| Timeline           | World Clock        |
| Physics Debugger   | World Physics      |
| Context Inspector  | 특정 Context Scope   |
| Simulation Monitor | Headless World     |
| World Manager      | 전체 World Registry  |

사용자는 여러 World를 동일한 캔버스에서 관찰하고, 각각 실행하거나 정지하고, 상태를 비교할 수 있다.

## 15. CLI와의 통합

모든 World 관리 기능은 에디터뿐 아니라 CLI에서도 동일하게 제공한다.

Verb-first 명령 체계를 적용한 예시는 다음과 같다.

```sh
everlight list worlds
everlight inspect world gameplay
everlight create world battle --from battle-definition
everlight start world battle
everlight pause world gameplay
everlight step world simulation --ticks 100
everlight snapshot world gameplay --output state.json
everlight fork world gameplay --name prediction
everlight profile world simulation
everlight dispose world prediction
```

CLI는 독립적인 실행 로직을 구현하지 않고, Runtime이 제공하는 동일한 World 관리 API를 사용한다.

이를 통해 AI, 자동화 테스트, CI/CD, 외부 도구에서도 World를 동일한 방식으로 조작할 수 있다.

## 16. 관측성 시스템

World는 독립적인 관측 단위로 취급한다.

모든 주요 메트릭, 로그, 트레이스는 World 식별자를 포함할 수 있어야 한다.

| 메트릭                        | 설명              |
| -------------------------- | --------------- |
| `world_instances`          | 활성 World 수      |
| `world_tick_duration`      | Tick 처리 시간      |
| `world_tick_rate`          | 실제 실행 주기        |
| `world_tick_lag`           | 목표 실행 주기 대비 지연  |
| `world_entity_count`       | Entity 수        |
| `world_component_count`    | Component 수     |
| `world_system_duration`    | System별 실행 비용   |
| `world_memory_usage`       | World 소유 메모리    |
| `world_render_duration`    | 렌더링 비용          |
| `world_draw_calls`         | Draw Call 수     |
| `world_physics_duration`   | 물리 처리 비용        |
| `world_job_queue_size`     | 대기 중인 작업 수      |
| `world_message_queue_size` | World 간 메시지 대기열 |
| `world_snapshot_size`      | Snapshot 크기     |

### Runtime Observatory

활성 World 3개, 전체 엔티티 14.2K개, CPU 사용률 42%를 가정한 **관측 화면용 가상 데이터**다. 실제 측정값이 아니다.

| World | CPU 사용률 |
| --- | --- |
| Gameplay | 24% |
| Preview | 6% |
| Simulation | 12% |

World별 틱 처리 시간은 별도 차트에서 비교한다.

World ID와 Entity ID처럼 높은 카디널리티를 가지는 값은 메트릭 레이블에 무제한으로 사용하지 않는다. 상세 식별 정보는 로그 및 트레이스와 연계하여 관리한다.

## 17. 실제 게임 개발에서의 활용

Multi-World를 통해 별도의 특수 시스템을 만들지 않고도 다양한 요구사항을 해결할 수 있다.

| 요구사항           | Multi-World 활용                |
| -------------- | ----------------------------- |
| 메인 메뉴          | Menu World                    |
| 실제 게임          | Gameplay World                |
| 캐릭터 선택         | Character Selection World     |
| 장비 미리보기        | Preview World                 |
| 스테이지 전환        | World 또는 Scene 교체             |
| 다음 스테이지 준비     | 백그라운드 World 초기화               |
| 미니맵            | 동일 World의 추가 Camera           |
| 포털             | 다른 World의 Render Output       |
| 컷신             | Cinematic World               |
| 리플레이           | Replay World                  |
| 전투 시뮬레이션       | Headless World                |
| 멀티플레이 매치       | 매치별 World Instance            |
| 서버 테스트         | 독립적인 Test World               |
| 게임 밸런싱         | 반복 생성되는 Simulation World      |
| 에셋 편집          | Asset Preview World           |
| Play In Editor | Editor World에서 생성한 Play World |
| 시간 역행          | Snapshot / Restore            |
| AI 미래 예측       | Forked World                  |

특히 게임플레이를 위한 기능과 개발 도구를 위한 기능이 동일한 기반 아키텍처 위에서 동작한다는 점이 중요하다.

## 18. 패키지 구조 제안

기존 Everlight의 패키지 구조에 맞추어 조정하되, 논리적으로는 다음과 같은 책임 분리를 권장한다.

```text
packages/
├── core/
│   ├── declaration/
│   ├── composition/
│   ├── context/
│   ├── reactive/
│   └── lifecycle/
│
├── runtime/
│   ├── application/
│   ├── world/
│   ├── registry/
│   ├── scheduler/
│   ├── clock/
│   ├── messaging/
│   └── resource-budget/
│
├── world/
│   ├── definition/
│   ├── instance/
│   ├── scene/
│   ├── entity/
│   ├── component/
│   ├── system/
│   ├── query/
│   ├── relationship/
│   └── snapshot/
│
├── systems/
│   ├── rendering/
│   ├── physics/
│   ├── animation/
│   ├── audio/
│   ├── input/
│   └── navigation/
│
├── infrastructure/
│   ├── webgpu/
│   ├── workers/
│   ├── assets/
│   ├── memory/
│   ├── storage/
│   └── observability/
│
├── editor/
│   ├── canvas/
│   ├── viewport/
│   ├── world-manager/
│   ├── inspector/
│   └── profiler/
│
└── cli/
    ├── commands/
    └── runtime-client/
```

위 구조는 논리적 책임의 분류이며, 모든 디렉터리를 별도의 배포 패키지로 분리해야 한다는 의미는 아니다. 기존 코드와 의존성을 고려하여 실제 패키지 경계를 결정한다.

## 19. 단계별 구현 마일스톤

| 단계 | 목표 | 작업 |
| --- | --- | --- |
| Phase 1 — Multi-World Foundation | 독립적인 World 실행 기반 확보 | World Definition / Instance 분리, World Registry, World Lifecycle, World별 Entity 및 Component Storage, World별 Clock, 복수 World 동시 실행 |
| Phase 2 — Scene & Rendering | 실제 2D·3D 게임에서 활용 | Scene Definition / Instance, Scene Composition, Scene Loading / Unloading, World별 Camera 및 View, 공유 GPU 및 Asset Resource, Headless World |
| Phase 3 — Scheduling & Isolation | 안정적인 다중 실행 환경 구축 | World Scheduler, World별 Tick Rate, System Dependency Graph, World 간 메시지 전달, Resource Budget, 안전한 병렬 실행 |
| Phase 4 — Editor & Observability | 개발 도구와 실행 모델 통합 | World Manager, 다중 World Viewport, Context Inspector, World Profiler, CLI World Commands, World별 로그 및 메트릭 |
| Phase 5 — Advanced Simulation | 상태 분기 및 시뮬레이션 확장 | Snapshot / Restore, Deterministic Execution Profile, World Fork, Replay, State Diff, 병렬 시뮬레이션 및 평가 |

초기 단계에서는 복잡한 병렬 처리나 완전한 상태 복제보다, 여러 World가 독립적으로 생성되고 실행되며 종료될 수 있다는 사실을 먼저 검증한다.

## 20. 검증 프로젝트 및 인수 기준

Multi-World는 아키텍처 문서만으로 완성되었다고 판단하지 않는다. 실제 게임과 시뮬레이션을 통해 검증한다.

| 검증 프로젝트                | 인수 기준                       |
| ---------------------- | --------------------------- |
| 2D 게임 + UI World       | 게임 일시정지 중 UI가 정상 동작         |
| 3D 게임 + Preview World  | 두 World를 동시에 렌더링            |
| Multi-Scene Game       | Scene을 동적으로 로딩 및 해제         |
| Multi-Instance Battle  | 동일 정의로 생성된 World의 상태 격리     |
| Headless Simulation    | GPU 없이 게임 규칙 실행             |
| Multi-Viewport Editor  | 서로 다른 World를 동시에 관찰         |
| World Lifecycle Test   | 반복 생성 및 종료 후 리소스 누수 없음      |
| Shared Asset Test      | World 간 불필요한 에셋 복제 없음       |
| Scheduler Test         | 서로 다른 Tick Rate 정상 유지       |
| Message Isolation Test | 명시적 연결 없이 상태 변경 전파 없음       |
| Snapshot Test          | 지원되는 상태의 정확한 복원             |
| Fork Test              | 분기된 World가 원본 상태에 영향을 주지 않음 |

성능 목표는 실제 하드웨어와 게임 규모를 기반으로 별도 벤치마크를 통해 설정한다. 특정 World 수나 엔티티 수를 근거 없이 목표 성능으로 확정하지 않는다.

## 21. 기술적 위험 및 대응 방안

| 위험 요소                | 대응 방안                           |
| -------------------- | ------------------------------- |
| World 간 상태 오염        | 소유권 및 접근 범위 명시                  |
| 전역 싱글턴 의존성           | World Context 기반 의존성 제공         |
| 공유 리소스 조기 해제         | 참조 및 생명주기 관리                    |
| World 증가에 따른 메모리 사용량 | 불변 에셋 공유, 지연 초기화                |
| 특정 World의 CPU 독점     | 우선순위 및 실행 Budget                |
| GPU 작업 과부하           | Render Scheduling 및 가시성 정책      |
| 병렬 처리 경쟁 조건          | 읽기·쓰기 의존성 분석                    |
| World 간 참조 무효화       | World ID 및 Generation 기반 Handle |
| 메시지 전달 순서 불일치        | 전달 시점과 순서 정책 명시                 |
| 비결정론적 시뮬레이션          | 결정론적 실행 프로파일 제공                 |
| Snapshot 불완전성        | 시스템별 상태 캡처 계약                   |
| 외부 부수 효과 중복          | 시뮬레이션용 I/O 정책 및 격리              |
| Web Worker 통신 비용     | 작업 단위 최적화 및 데이터 전달 최소화          |
| 복잡한 API 증가           | 원자적 기능과 합성 중심 설계                |

특히 TypeScript와 WebGPU 환경에서 Worker 기반 병렬 처리와 GPU 명령 제출은 서로 다른 제약을 가진다. Multi-World를 지원한다는 이유만으로 World마다 별도의 Worker나 GPU Device를 생성하지 않는다.

## 22. 아키텍처 헌법에 추가할 원칙

**Article 01 — World Independence**

World는 독립적인 상태, 시간, 실행 정책 및 생명주기를 가진다.

**Article 02 — Multi-World by Default**

하나의 Runtime은 여러 World를 동시에 실행할 수 있으며, 단일 World 실행을 전제하지 않는다.

**Article 03 — Declaration and Instance Separation**

모든 World 및 Scene의 선언은 실제 실행 인스턴스와 분리한다.

**Article 04 — Scene Composability**

Scene은 특정 게임 장르나 공간 유형에 종속되지 않는 합성 가능한 구성 단위이다.

**Article 05 — Explicit Interaction**

World 간 상태 전달과 상호작용은 명시적으로 선언되어야 한다.

**Article 06 — Rendering Independence**

World의 존재와 실행은 렌더링에 종속되지 않는다.

**Article 07 — Resource Sharing**

논리적 상태는 격리하되 물리적 컴퓨팅 자원은 효율적으로 공유한다.

**Article 08 — Observable Execution**

모든 World는 독립적으로 관찰하고 분석할 수 있어야 한다.

**Article 09 — Unified Control**

에디터, CLI, AI 및 외부 도구는 동일한 Runtime 실행 모델과 관리 API를 사용한다.

**Article 10 — Composable Capabilities**

Multi-World 기반으로 합성할 수 있는 기능을 불필요하게 독립적인 특수 시스템으로 구현하지 않는다.

## 23. 최종 제안

Everlight는 Multi-World를 선택적인 확장 기능이 아닌 **엔진의 기본 실행 아키텍처**로 채택한다.

이 구조의 궁극적인 목적은 World의 개수를 늘리는 것이 아니다.

독립적인 세계를 정의하고, 실행하고, 조합하고, 관찰하는 능력을 엔진의 근본적인 구성 요소로 제공함으로써 다양한 게임 및 개발 요구사항을 자연스럽게 해결하는 것이다.

Everlight는 단일 게임 세계를 실행하는 엔진에서 출발하되, 여러 독립적인 세계를 실행할 수 있는 범용 시뮬레이션 런타임으로 확장될 수 있어야 한다.

> 하나의 Runtime에서 하나의 세계만 실행해야 할 이유는 없다.
>
> 세계는 선언할 수 있어야 하고, 독립적으로 실행할 수 있어야 하며, 필요한 만큼 생성하고 합성할 수 있어야 한다.

**제안서 적용 범위:** 본 문서는 기존 Everlight의 선언형 아키텍처, 함수 합성, 반응형 Context, ECS, WebGPU, 공간형 캔버스 에디터 및 CLI 설계 방향을 기반으로 작성하였다. 현재 Horizon 저장소의 실제 구현을 검토하지는 않았으므로 API 명칭, 패키지 경계, 생명주기 세부 규칙 및 구현 순서는 코드베이스 검토 후 확정해야 한다.
