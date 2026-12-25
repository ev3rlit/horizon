# 게임 AI와 내비게이션

[장기 로드맵](README.md) · [상위 도메인](domains.ko.md) · [단계별 목표](phases.ko.md)

## AI

엔진은 관찰값을 받아 행동을 고르고 경로를 찾는 공통 연산을 제공한다. 체력, 적대 관계, 교전 조건은 [게임플레이 플러그인](gameplay.ko.md#gameplay)이 공급한다. [게임 제작을 돕는 AI](authoring.ko.md#ai-native)는 제작 도구에 속한다.


**현재 범위** — [현재 공개 연산](../../packages/engine/src/composition/dsl.ts)으로 조건과 효과를 표현할 수 있다. 행동 트리, 목표 계획, 내비게이션 메시 기반 경로 탐색은 미확인이다.

체력이 낮으면 후퇴하고, 적이 보이면 교전하며, 그 외에는 순찰하는 판단을 선언한다. 행동 트리도 전투·연출과 같은 효과 및 시간 연산을 사용한다.

| 도메인 경로 | 기존 후보명 | 주요 기능 |
| --- | --- | --- |
| `@engine/ai/behavior` | `@engine/ai` | AI 기본 시스템 |
| `@engine/ai/agent` | `@engine/agent` | 자율 에이전트 |
| `@engine/ai/agent-memory` | `@engine/agent-memory` | 에이전트 기억 |
| `@engine/ai/perception` | `@engine/perception` | 시각, 청각, 감지 |
| `@engine/ai/blackboard` | `@engine/blackboard` | AI 공유 상태 |
| `@engine/ai/decision` | `@engine/decision` | 의사결정 모델 |
| `@engine/ai/planning` | `@engine/planning` | 계획 수립 |
| `@engine/ai/navigation` | `@engine/navigation` | 내비게이션 |
| `@engine/ai/tactical-ai` | `@engine/tactical-ai` | 전술적 의사결정 |
| `@engine/ai/decision/behavior-tree` | `@engine/behavior-tree` | 행동 트리 |
| `@engine/ai/decision/utility-ai` | `@engine/utility-ai` | 효용 기반 의사결정 |
| `@engine/ai/decision/goap` | `@engine/goap` | 목표 기반 행동 계획 |
| `@engine/ai/decision/htn` | `@engine/htn` | 계층적 작업 계획 |
| `@engine/ai/navigation/navmesh` | `@engine/navmesh` | 내비게이션 메시 |
| `@engine/ai/navigation/pathfinding` | `@engine/pathfinding` | A\*, Dijkstra, Flow Field |
| `@engine/ai/navigation/steering` | `@engine/steering` | 조향 행동 |
| `@engine/ai/navigation/crowd` | `@engine/crowd` | 군중 시뮬레이션 |
| `@engine/ai/navigation/flocking` | `@engine/flocking` | 군집 행동 |
| `@engine/ai/navigation/formation` | `@engine/formation` | 대형 및 편대 |
| `@engine/ai/navigation/influence-map` | `@engine/influence-map` | 영향력 지도 |

```ts
const EnemyBehavior = behavior(
    selector(
        when(
            below(health(self), percent(20)),
            retreat(),
        ),

        when(
            enemyVisible(),
            engage(),
        ),

        patrol(),
    ),
);
```

## 검증 예시

같은 행동 선택기에 먼저 경로를 순찰하는 드론을 연결하고, 이후 체력과 적대 관계를 읽는 경비병을 연결한다. 전투 플러그인을 제외한 빌드에서도 드론이 목적지에 도달해야 한다. 경비병이 읽는 체력 선언이 없으면 컴파일 단계에서 해당 참조를 알려야 한다.
