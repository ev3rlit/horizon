# 플러그인 확장 · 게임플레이와 시뮬레이션, 장르

[장기 로드맵](README.md) · [상위 도메인과 의존성](domains.ko.md) · [단계별 목표](phases.ko.md)

게임이 선택한 규칙만 합성한다. 게임플레이와 시뮬레이션은 서로 독립적으로 쓸 수 있고, 장르 플러그인은 필요한 기능을 의존성으로 선언한다. [게임 AI](ai.ko.md#ai)와 [네트워크](state.ko.md#networking)는 두 플러그인을 설치하지 않아도 사용할 수 있어야 한다.

| 플러그인 | 후보 수 | 사용할 때 |
| --- | ---: | --- |
| [게임플레이](#gameplay) | 78 | 캐릭터의 행동, 보상, 전투나 거래 규칙이 필요할 때 |
| [시뮬레이션](#simulation) | 18 | 생태계, 교통, 생산망 같은 모델을 선택할 때 |
| [장르](#genre-packages) | 25 | 여러 게임에서 재사용할 규칙 조합으로 시작할 때 |

**현재 범위**는 [2026-12-19 구현 조사](README.md#구현-현황)에 따른다. 도메인 경로와 플러그인 구성은 설계안이다.

## Gameplay

**현재 범위** — [탐험자의 보온과 이동 규칙](../../works/library.ts), [두 장면이 공유하는 발걸음](../../works/footsteps.ts)이 있다. [체력과 피격](../../tests/composition.test.ts)은 합성 테스트용 예제다. 전투·인벤토리·퀘스트 시스템은 미확인이다.

피해, 성장, 소유권, 거래 같은 게임 규칙을 [공통 합성 연산](language.ko.md#game-algebra)으로 표현한다. 특정 장르의 예외 처리가 코어에 들어가지 않도록 규칙 간 의존성과 효과를 드러낸다.

### 캐릭터 및 상호작용

입력 장치가 보낸 이동 의도를 받아 스태미나, 장비, 지면 상태에 따라 속도를 정한다. [물리 엔진](motion.ko.md#physics)은 요청된 변위와 충돌체로 실제 이동 가능한 거리를 계산한다. 같은 충돌 검사를 캐릭터가 없는 카메라에도 쓸 수 있다.

| 도메인 경로 | 기존 후보명 | 주요 기능 |
| --- | --- | --- |
| `@plugin/gameplay/composition` | `@engine/gameplay` | 게임플레이 기반 |
| `@plugin/gameplay/character` | `@engine/character` | 캐릭터 구성 |
| `@plugin/gameplay/movement` | `@engine/movement` | 이동 및 이동 규칙 |
| `@plugin/gameplay/interaction` | `@engine/interaction` | 상호작용 |
| `@plugin/gameplay/attributes` | `@engine/attributes` | 속성 및 파생 속성 |
| `@plugin/gameplay/modifiers` | `@engine/modifiers` | 속성 변경자 |
| `@plugin/gameplay/resources` | `@engine/resources` | 체력, 마나, 스태미나 |
| `@plugin/gameplay/abilities` | `@engine/abilities` | 어빌리티 |
| `@plugin/gameplay/effects` | `@engine/effects` | 지속 효과 및 상태 이상 |
| `@plugin/gameplay/ownership` | `@engine/ownership` | 소유권 |
| `@plugin/gameplay/faction` | `@engine/faction` | 진영 및 관계 |
| `@plugin/gameplay/team` | `@engine/team` | 팀 |
| `@plugin/gameplay/spawning` | `@engine/spawning` | 엔티티 생성 규칙 |
| `@plugin/gameplay/respawn` | `@engine/respawn` | 재생성 |
| `@plugin/gameplay/life-death` | `@engine/life-death` | 생존 및 사망 규칙 |
| `@plugin/gameplay/abilities/cooldown` | `@engine/cooldown` | 재사용 대기시간 |
| `@plugin/gameplay/abilities/targeting` | `@engine/targeting` | 대상 선택 |

### 전투 시스템

| 도메인 경로 | 기존 후보명 | 주요 기능 |
| --- | --- | --- |
| `@plugin/gameplay/combat` | `@engine/combat` | 전투 규칙 |
| `@plugin/gameplay/combat/damage` | `@engine/damage` | 피해 계산 |
| `@plugin/gameplay/combat/healing` | `@engine/healing` | 회복 |
| `@plugin/gameplay/combat/armor` | `@engine/armor` | 방어 및 저항 |
| `@plugin/gameplay/combat/critical` | `@engine/critical` | 치명타 |
| `@plugin/gameplay/combat/weapon` | `@engine/weapon` | 무기 |
| `@plugin/gameplay/combat/projectile` | `@engine/projectile` | 게임 투사체 |
| `@plugin/gameplay/combat/hitbox` | `@engine/hitbox` | 피격 판정 |
| `@plugin/gameplay/combat/melee` | `@engine/melee` | 근접 전투 |
| `@plugin/gameplay/combat/ranged` | `@engine/ranged` | 원거리 전투 |
| `@plugin/gameplay/combat/aggro` | `@engine/aggro` | 어그로 |
| `@plugin/gameplay/combat/threat` | `@engine/threat` | 위협도 |
| `@plugin/gameplay/combat/combo` | `@engine/combo` | 연계 공격 |
| `@plugin/gameplay/combat/log` | `@engine/combat-log` | 전투 기록 |
| `@plugin/gameplay/effects/status` | `@engine/status-effect` | 상태 이상 |
| `@plugin/gameplay/effects/buff` | `@engine/buff` | 버프 및 디버프 |

### 아이템 및 성장

| 도메인 경로 | 기존 후보명 | 주요 기능 |
| --- | --- | --- |
| `@plugin/gameplay/inventory` | `@engine/inventory` | 인벤토리 |
| `@plugin/gameplay/crafting` | `@engine/crafting` | 제작 |
| `@plugin/gameplay/progression` | `@engine/progression` | 성장 |
| `@plugin/gameplay/inventory/item` | `@engine/item` | 아이템 |
| `@plugin/gameplay/inventory/equipment` | `@engine/equipment` | 장비 |
| `@plugin/gameplay/inventory/loot` | `@engine/loot` | 전리품 |
| `@plugin/gameplay/inventory/loot-table` | `@engine/loot-table` | 확률 기반 보상 |
| `@plugin/gameplay/crafting/recipe` | `@engine/recipe` | 제작법 |
| `@plugin/gameplay/progression/experience` | `@engine/experience` | 경험치 |
| `@plugin/gameplay/progression/leveling` | `@engine/leveling` | 레벨 |
| `@plugin/gameplay/progression/skill-tree` | `@engine/skill-tree` | 스킬 트리 |
| `@plugin/gameplay/progression/talent` | `@engine/talent` | 특성 |
| `@plugin/gameplay/progression/upgrade` | `@engine/upgrade` | 강화 |
| `@plugin/gameplay/progression/achievement` | `@engine/achievement` | 업적 |

### 게임 콘텐츠

| 도메인 경로 | 기존 후보명 | 주요 기능 |
| --- | --- | --- |
| `@plugin/gameplay/quest` | `@engine/quest` | 퀘스트 |
| `@plugin/gameplay/dialogue` | `@engine/dialogue` | 대화 |
| `@plugin/gameplay/narrative` | `@engine/narrative` | 서사 및 분기 |
| `@plugin/gameplay/encounter` | `@engine/encounter` | 인카운터 |
| `@plugin/gameplay/checkpoint` | `@engine/checkpoint` | 체크포인트 |
| `@plugin/gameplay/tutorial` | `@engine/tutorial` | 튜토리얼 |
| `@plugin/gameplay/quest/objective` | `@engine/objective` | 목표 |
| `@plugin/gameplay/encounter/dungeon` | `@engine/dungeon` | 던전 |
| `@plugin/gameplay/encounter/wave` | `@engine/wave` | 웨이브 |
| `@plugin/gameplay/match/mode` | `@engine/game-mode` | 게임 모드 |
| `@plugin/gameplay/match/rules` | `@engine/game-rules` | 승리·패배 및 게임 규칙 |
| `@plugin/gameplay/match/scoring` | `@engine/scoring` | 점수 |
| `@plugin/gameplay/match/ranking` | `@engine/ranking` | 랭킹 |
| `@plugin/gameplay/match/season` | `@engine/season` | 시즌 |
| `@plugin/gameplay/match/reward` | `@engine/reward` | 보상 |

### 경제 및 사회

| 도메인 경로 | 기존 후보명 | 주요 기능 |
| --- | --- | --- |
| `@plugin/gameplay/economy` | `@engine/economy` | 경제 시스템 |
| `@plugin/gameplay/social` | `@engine/social` | 사회적 관계 |
| `@plugin/gameplay/economy/currency` | `@engine/currency` | 화폐 |
| `@plugin/gameplay/economy/market` | `@engine/market` | 시장 |
| `@plugin/gameplay/economy/trade` | `@engine/trade` | 거래 |
| `@plugin/gameplay/economy/shop` | `@engine/shop` | 상점 |
| `@plugin/gameplay/economy/production` | `@engine/production` | 생산 |
| `@plugin/gameplay/economy/consumption` | `@engine/consumption` | 소비 |
| `@plugin/gameplay/economy/logistics` | `@engine/logistics` | 물류 |
| `@plugin/gameplay/economy/population` | `@engine/population` | 인구 |
| `@plugin/gameplay/social/reputation` | `@engine/reputation` | 평판 |
| `@plugin/gameplay/social/party` | `@engine/party` | 파티 |
| `@plugin/gameplay/social/guild` | `@engine/guild` | 길드 |

### 게임플레이 UI

게임 상태에서 표시할 값과 허용할 입력을 정한다. 레이아웃과 렌더링에는 [엔진 UI](interaction.ko.md#ui)를 사용한다. 전용 서버는 전투와 인벤토리 규칙만 선택하고 이 화면들을 제외할 수 있다.

| 도메인 경로 | 기존 후보명 | 주요 기능 |
| --- | --- | --- |
| `@plugin/gameplay/ui/inventory` | `@engine/ui-inventory` | 인벤토리 UI |
| `@plugin/gameplay/ui/combat` | `@engine/ui-combat` | 전투 UI |
| `@plugin/gameplay/ui/dialogue` | `@engine/ui-dialogue` | 대화 UI |

## Simulation

엔진 [런타임](execution.ko.md#runtime)은 시계와 예약 실행, 상태 변경, 입력 재생을 담당한다. 이 플러그인은 그 위에서 어떤 변수를 갱신하고 어떤 방정식과 규칙을 적용할지 정의한다. [네트워크 지연 실험](state.ko.md#networking)과 기본 타이머는 이 플러그인에 의존하지 않는다.

**현재 범위** — [시간 기반 수치 시뮬레이션](../../packages/engine/src/composition/simulation.ts)에 이벤트와 리플레이를 넣고 상태를 관측할 수 있다. 아래 자율 건설자와 경제·생태계 모델은 목표다.

[환경](environment.ko.md#terrain--environment)에서 온도와 수분을 읽고 생물의 성장과 번식 규칙을 합성해 개체군 변화를 계산한다. 창발 행동은 여러 규칙을 함께 실행해 관찰하고 검증할 대상으로 둔다.

자원 수집, 건설, 수리 능력을 조합해 구조물을 확장하면서 안정성을 유지하는 건설자를 표현한다.

| 도메인 경로 | 기존 후보명 | 주요 기능 |
| --- | --- | --- |
| `@plugin/simulation/model` | `@engine/simulation` | 시뮬레이션 기반 |
| `@plugin/simulation/discrete-event` | `@engine/discrete-event` | 이산 사건 시뮬레이션 |
| `@plugin/simulation/continuous` | `@engine/continuous` | 연속 시간 시뮬레이션 |
| `@plugin/simulation/agent-based` | `@engine/agent-based` | 에이전트 기반 모델 |
| `@plugin/simulation/cellular-automata` | `@engine/cellular-automata` | 셀룰러 오토마타 |
| `@plugin/simulation/differential` | `@engine/differential` | 미분방정식 |
| `@plugin/simulation/thermal` | `@engine/thermal` | 열 전달 |
| `@plugin/simulation/electricity` | `@engine/electricity` | 전기 네트워크 |
| `@plugin/simulation/energy` | `@engine/energy` | 에너지 생산 및 소비 |
| `@plugin/simulation/traffic` | `@engine/traffic` | 교통 시뮬레이션 |
| `@plugin/simulation/ecosystem` | `@engine/ecosystem` | 생태계 |
| `@plugin/simulation/chemistry` | `@engine/chemistry` | 화학적 상호작용 모델 |
| `@plugin/simulation/orbital` | `@engine/orbital` | 궤도 역학 |
| `@plugin/simulation/construction` | `@engine/construction` | 건설 및 구조물 생성 |
| `@plugin/simulation/automation` | `@engine/automation` | 자동화 및 생산라인 |
| `@plugin/simulation/emergence` | `@engine/emergence` | 창발적 행동 모델링 |
| `@plugin/simulation/ecosystem/dynamics` | `@engine/ecology` | 생태계 시뮬레이션 |
| `@plugin/simulation/ecosystem/growth` | `@engine/growth` | 성장 및 번식 |

```ts
const Builder = entity(
    autonomousAgent(),

    goals(
        expandStructure(),
        maintainStability(),
    ),

    capabilities(
        collectResources(),
        generateGeometry(),
        construct(),
        repair(),
    ),
);
```

## Genre Packages

**현재 범위** — [공유 기능 목록](../../works/library.ts)에는 탐험자·바람·두 장면의 선언이 있다. 아래 장르 단위 라이브러리의 배포나 실행은 확인하지 못했다.

장르별로 별도 실행기나 엔티티 저장소를 만들지 않는다. 각 장르는 합성 가능한 선언을 반환하며 사용자가 일부 규칙을 교체할 수 있어야 한다. 예를 들어 실시간 전략에 생존, 도시 건설, 환경 파괴, 생태계 시뮬레이션을 결합한다.

| 도메인 경로 | 기존 후보명 | 주요 기능 |
| --- | --- | --- |
| `@plugin/genre/fps` | `@game/fps` | 1인칭 슈팅 |
| `@plugin/genre/tps` | `@game/tps` | 3인칭 슈팅 |
| `@plugin/genre/rpg` | `@game/rpg` | RPG |
| `@plugin/genre/arpg` | `@game/arpg` | 액션 RPG |
| `@plugin/genre/mmorpg` | `@game/mmorpg` | MMORPG |
| `@plugin/genre/rts` | `@game/rts` | 실시간 전략 |
| `@plugin/genre/tbs` | `@game/tbs` | 턴제 전략 |
| `@plugin/genre/moba` | `@game/moba` | MOBA |
| `@plugin/genre/survival` | `@game/survival` | 생존 |
| `@plugin/genre/sandbox` | `@game/sandbox` | 샌드박스 |
| `@plugin/genre/adventure` | `@game/adventure` | 어드벤처 |
| `@plugin/genre/platformer` | `@game/platformer` | 플랫포머 |
| `@plugin/genre/roguelike` | `@game/roguelike` | 로그라이크 |
| `@plugin/genre/tower-defense` | `@game/tower-defense` | 타워 디펜스 |
| `@plugin/genre/city-builder` | `@game/city-builder` | 도시 건설 |
| `@plugin/genre/factory` | `@game/factory` | 공장 자동화 |
| `@plugin/genre/management` | `@game/management` | 경영 시뮬레이션 |
| `@plugin/genre/racing` | `@game/racing` | 레이싱 |
| `@plugin/genre/flight` | `@game/flight` | 비행 시뮬레이션 |
| `@plugin/genre/space` | `@game/space` | 우주 시뮬레이션 |
| `@plugin/genre/destruction` | `@game/destruction` | 환경 파괴 중심 게임 |
| `@plugin/genre/horror` | `@game/horror` | 공포 게임 |
| `@plugin/genre/puzzle` | `@game/puzzle` | 퍼즐 |
| `@plugin/genre/card` | `@game/card` | 카드 게임 |
| `@plugin/genre/visual-novel` | `@game/visual-novel` | 비주얼 노벨 |

```ts
const Game = game(
    rts(),
    survival(),
    cityBuilding(),
    dynamicDestruction(),
    ecosystemSimulation(),
);
```

## 검증 예시

건설과 생존 규칙에 같은 자원 소비 선언을 사용한다. 두 규칙이 마지막 자원을 동시에 요청할 때 소비 기록과 잔량이 일치하는지 확인한다.
