# Everlight 메트릭 시스템 제안서

[피처 개요](README.md) · [피처 목록](../README.md) · [설계 헌법](../../../rules/constitution/README.md)

> **구현 안내** · 실제 선언 문법과 시간 단위는 [공개 API](api.ko.md)에서 확인합니다. 7장의 실행 예제와 [패키지 예제](../../../examples/metrics/headless.mjs)는 그대로 실행할 수 있습니다. 나머지 코드 블록과 대시보드 수치는 설계 의도를 설명하는 예시입니다.

**메트릭은 게임 세계에서 무엇이 얼마나 발생했고 시간에 따라 어떻게 바뀌었는지 기록합니다.** 예를 들어 현재 미수령 보상 수는 보상 목록에서 바로 셀 수 있습니다. 수락 이후의 처치 수에는 기준값이, 최근 5초간의 초당 피해량에는 피해가 발생한 시점과 양이 필요합니다.

Prometheus의 메트릭, 레이블, 집계, 질의, 기록 규칙과 알림 규칙에서 아이디어를 가져왔습니다. Everlight에서는 기존 집계와 반응형 컨텍스트를 활용하고, 관측값의 이력과 시간 구간을 다루는 기능을 확장합니다.

## 1. 메트릭 시스템의 활용 범위

| 영역 | 메트릭 예시 | 활용 |
| --- | --- | --- |
| 전투 | 누적 피해량, DPS, 처치 수 | 전투 분석, 업적 |
| 퀘스트 | 몬스터 처치 수, 아이템 획득 수 | 진행도 및 완료 판정 |
| 레드닷 | 미수령 보상 수, 미확인 아이템 수 | 반응형 UI |
| 업적 | 누적 이동 거리, 사망 횟수 | 달성 조건 |
| 경제 | 재화 획득량, 소비량 | 인게임 경제 분석 |
| AI | 적 탐지 횟수, 공격 성공률 | 행동 판단 |
| 월드 | 지역별 인구, 자원량 | 동적 월드 변화 |
| 물리 | 충돌 횟수, 활성 RigidBody 수 | 물리 성능 분석 |
| 렌더링 | Draw Call, GPU Time | 렌더링 프로파일링 |
| ECS | 엔티티 수, 시스템 실행 시간 | 런타임 분석 |
| 네트워크 | RTT, 패킷 손실률 | 네트워크 품질 분석 |
| 오디오 | 활성 음원 수, 주파수 강도 | 환경 및 게임플레이 연동 |
| 디버깅 | 이벤트 발생량, 오류 횟수 | 문제 탐색 |

중요한 것은 엔진 개발자와 게임 개발자가 동일한 메트릭 인터페이스를 사용할 수 있다는 점입니다.

## 2. 전체 아키텍처

### 어떤 데이터를 어디에서 읽는가

| 질문 | 입력과 계산 | 결과를 사용하는 곳 |
| --- | --- | --- |
| 받을 보상이 몇 개인가? | 플레이어의 보상 레코드 → 미수령 건수 집계 | 컨텍스트 → 메뉴·미리보기 |
| 수락 후 숲에서 고블린을 몇 마리 잡았나? | 확정된 처치 사건 → 누적값 집계 → 수락 기준값 차감 | 퀘스트 규칙 → 완료 상태 확정 → 컨텍스트 → HUD |
| 최근 5초 DPS는 얼마인가? | 피해 이력 → 시뮬레이션 시간 구간 선택 → 피해량 합계 ÷ 5초 | 보스 규칙과 전투 차트가 같은 결과 사용 |
| 프레임 시간의 99번째 백분위수는 얼마인가? | 실제 시간 기준 표본 → 분포 집계 → 분위수 계산 | 프로파일러 |

### 기존 기능과 확장 범위

- **ECS·레코드·이벤트**가 원본 상태와 사건을 제공합니다. 현재 상태로 답할 수 있는 질의는 기록 단계를 생략합니다.
- **메트릭**은 관측할 사건·값, 단위, 레이블, 소유자, 시간 기준과 보존 정책을 등록합니다. 누적값, 기준값, 시간별 표본과 만료 시점을 관리합니다.
- **[선언형 집계](../aggregation/README.md)**가 행을 걸러 그룹별 값을 계산합니다. 메트릭은 선택한 이력을 이 집계의 입력으로 제공하고 결과를 다시 질의하거나 구독할 수 있게 합니다.
- **[반응형 컨텍스트](../reactive-context/api.ko.md)**가 확정된 결과를 입력으로 받아 화면별 상속, 파생 계산과 변경 알림을 처리합니다. 게임과 화면의 연결은 [인벤토리 예제](../../../examples/reactive-context/inventory.ts)처럼 초기값을 읽고 이후 변경을 구독합니다.
- **게임 규칙**은 권한이 있는 시뮬레이션에서 완료 여부, 보상, AI 행동을 결정합니다. 게임 판정은 화면을 열거나 닫아도 동일하게 진행됩니다.

## 3. 기본 메트릭 타입

### 관측값을 기록하는 방식

| 타입 | 의미 | 사용 사례 |
| --- | --- | --- |
| Counter | 같은 소유자와 기록 기간 안에서 단조 증가하는 누적값 | 처치 수, 누적 피해량 |
| Gauge | 증가하거나 감소하는 현재 값 | 체력, 현재 인구 |
| Histogram | 구간별 관측값 분포 | 프레임 시간, 피해량 분포 |
| Summary | 관측값의 통계 요약 | 평균, 분위수 |

### 값을 가져오고 합성하는 방식

| 개념 | 책임 | 예시 |
| --- | --- | --- |
| Observable | 기존 상태나 질의의 확정된 값을 읽고 변경을 구독합니다. 이력이 필요할 때만 기록 정책을 붙입니다. | 인벤토리 수량, 미수령 보상 수 |
| Derived | 다른 관측값과 질의를 계산식으로 합성합니다. 게임용 집계는 질의에서, 표시용 합계와 문구는 컨텍스트에서 계산합니다. | 최근 5초 DPS, 메인 메뉴 합계 |

두 개념은 값을 얻는 방법을 나타냅니다. 같은 질의 결과를 여러 화면이 공유해도 별도 카운터를 만들지 않습니다. 파생 결과 자체의 과거 값이 필요하면 10장의 기록 규칙을 추가합니다.

### 메트릭 선언

```ts
const kills = counter("combat.kills", {
    labels: {
        monster: string(),
        weapon: string(),
        region: string(),
    },
    scope: "player",
    clock: "simulation",
    persistence: "save",
    retention: minutes(10),
});
```

```ts
const frameTime = histogram("engine.frame.duration", {
    unit: "milliseconds",
    buckets: [1, 2, 4, 8, 16, 33, 66],
    scope: "world",
    clock: "wall",
    retention: minutes(10),
});
```

처치 수는 플레이어별 누적값을 저장하고 최근 10분의 증분 이력을 유지합니다. 이력이 만료되어도 누적값과 진행 중인 퀘스트의 기준값은 유지합니다. `persistence: "save"`는 메트릭 저장 정책 후보입니다. 컨텍스트 입력의 `persistence`와는 별개입니다.

## 4. Label 기반 다차원 메트릭

몬스터 처치라는 하나의 메트릭을 기록하면서 다양한 차원을 부여할 수 있습니다.

```ts
increment(kills, {
    monster: "goblin",
    weapon: "sword",
    region: "forest",
});
```

그러면 동일한 메트릭으로 다음과 같은 조회가 가능해집니다.

- 전체 몬스터 처치 수
- 고블린 처치 수
- 검으로 처치한 몬스터 수
- 숲에서 처치한 몬스터 수
- 숲에서 검으로 처치한 고블린 수
- 최근 10분간 몬스터 처치 수
- 지역별 몬스터 처치 비율

새로운 퀘스트나 업적을 추가할 때마다 별도의 카운터를 구현할 필요가 줄어듭니다.

## 5. 선언형 메트릭 조회

메트릭 질의의 결과는 단위, 시간 기준, 소유 범위를 유지합니다. 다음 세 식은 각각 숲에서 처치한 고블린 수, 최근 5초간 초당 피해량, 무기별 처치 수를 구하는 제안 문법입니다.

```ts
const forestKills = sum(select(kills, { monster: "goblin", region: "forest" }))
const recentDps = rate(select("combat.damage.dealt"), seconds(5))
const byWeapon = groupBy(select(kills), "weapon", sum)
```

| 기능 | 기존 기능을 활용하는 방법 | 추가로 정의할 내용 |
| --- | --- | --- |
| 조회와 집계 | `rows.where`, `project`, `groupBy`, `reduce`와 `sum`, `count`, `avg`, `min`, `max`를 합성합니다. | 레이블과 관측값을 타입이 있는 행으로 변환합니다. 누적값은 레이블별 최신 값만 합산합니다. |
| 파생과 구독 | [`rows.derive`](../../../packages/engine/src/composition/aggregate-query.ts)로 결과를 발행하고 `scope.subscribe`로 특정 키, `scope.observe`로 일괄 변경을 구독합니다. | 원본 질의와 컨텍스트 입력의 연결, 초기 동기화, 해제 시점을 선언합니다. |
| 시간과 변화량 | 기존 시계와 단위 연산을 사용합니다. | `window`로 구간을 선택하고 `offset`으로 기준 시각을 옮깁니다. `delta`는 두 값의 차이, `increase`는 구간의 누적 증가량, `rate`는 단위 시간당 증가량입니다. |
| 분포와 통계 | 공통 집계와 수학 연산으로 표현할 수 있는 계산은 재사용합니다. | `quantile`, `variance`, `stddev`의 표본 범위와 근사 허용 여부를 정합니다. |

시간 구간을 선택한 뒤에는 같은 집계 연산으로 다시 조합합니다. 기록이 충분한 구간에 사건이 없으면 증가량은 0입니다. 보존 기간이 짧아 구간을 복원할 수 없으면 이력 부족을 보고합니다. 현재 구현은 `window + offset`이 `retention`을 넘는 선언을 실행 전에 거부합니다.

## 6. 퀘스트 시스템

숲의 사냥꾼은 숲에서 고블린을 30마리 처치하면 완료됩니다. 5장에서 정의한 `forestKills`를 두 조건에 공통으로 사용하므로 무기를 바꾸어도 진행도가 이어집니다.

```ts
// 누적 실적을 인정하는 경우
quest("forest_hunter", { progress: forestKills, completeWhen: atLeast(30) })

// 수락한 뒤의 실적만 인정하는 경우
quest("forest_hunter", {
    progress: increase(forestKills, since("quest.accepted")),
    completeWhen: atLeast(30),
})
```

| 시점 | 숲의 고블린 누적 처치 | 누적 실적 인정 | 수락 이후만 인정 |
| --- | ---: | ---: | ---: |
| 수락 | 18 | 18/30 | 0/30 |
| 숲 밖에서 고블린 1마리 처치 | 18 | 18/30 | 0/30 |
| 숲에서 12마리 추가 처치 | 30 | 완료 | 12/30 |
| 숲에서 18마리 더 처치 | 48 | 완료 | 완료 |

1. **수락** 시 해당 월드·플레이어·퀘스트 인스턴스에 현재 합계 18을 저장합니다. 같은 틱에서는 수락 사건까지 확정된 처치를 기준값에 포함합니다. 재수락하면 새 인스턴스의 기준값을 잡습니다.
2. **판정** 시 권한이 있는 게임 규칙이 누적값과 기준값의 차이를 읽습니다. 진행 중인 퀘스트가 처음 30 이상이 될 때 완료를 한 번 확정합니다. 보상 수령은 원본의 완료·수령 상태를 확인하는 별도 명령입니다.
3. **표시** 시 확정된 진행도와 완료 상태를 한 번에 컨텍스트에 전달합니다. 열려 있는 화면은 표시 문구를 갱신하고, 나중에 연 화면은 현재 값을 먼저 읽습니다. 화면을 다시 열어도 완료 사건을 재발행하지 않습니다.

## 7. 레드닷 시스템

미수령 보상 3개, 읽지 않은 우편 5개, 수령 가능한 업적 보상 1개가 있으면 메인 메뉴에는 9를 표시합니다. 한 번에 보상 하나를 받고 새 우편 하나가 도착하면 하위 메뉴 두 곳은 갱신되지만 합계는 여전히 9입니다.

### 실행 예제 · 한 질의와 세 화면

현재 [집계 API](../aggregation/README.md)와 [컨텍스트 API](../reactive-context/api.ko.md)로 이 동작을 확인할 수 있습니다. 각 행은 플레이어 A에게 표시할 알림 한 건입니다. `facet`으로 같은 시점의 세 건수를 구하고, 하나의 구독에서 `apply`를 한 번 호출합니다. 첫 확정 이후 화면을 열어 초기값도 확인합니다.

저장소 루트에서 `npm run build:core`로 코어를 빌드한 뒤 아래 블록을 루트의 `red-dot.mts`로 저장하고 Node.js 24에서 `node red-dot.mts`로 실행합니다. 모든 단언을 통과하면 출력 없이 종료합니다.

```ts
import assert from 'node:assert/strict'
import { rows } from 'everlight-engine/composition'
import { call, compileContexts, read, set } from 'everlight-engine/context'

const keys = ['quest', 'mail', 'achievement'] as const
const count = (kind: string) => [
  rows.where(rows.eq(rows.field('kind'), kind)),
  rows.reduce(rows.count()),
]
const counts = rows.derive(rows.pipe(rows.read('input'), rows.facet({
  quest: count('quest'), mail: count('mail'), achievement: count('achievement'),
})))

const live = compileContexts({
  version: 1,
  inputs: keys.map(id => ({
    id, type: 'number', default: 0, integer: true, min: 0,
    scopes: ['player'], persistence: 'transient',
  })),
  derived: [{
    id: 'menu.total', type: 'number',
    value: call('sum', call('sum', read('quest'), read('mail')), read('achievement')),
  }],
}).create()
const player = live.open({ id: 'playerA', kind: 'player' })
const other = live.open({ id: 'playerB', kind: 'player' })
const stop = counts.subscribe(value => {
  const result = value as Record<typeof keys[number], number>
  player.apply(keys.map(key => set(key, result[key])))
})
function publish(tick: number, sizes: [number, number, number]) {
  const rows = keys.flatMap((kind, i) => Array.from({ length: sizes[i] }, () => ({ kind })))
  counts.commit({ rows, tick, revision: 1 })
}

publish(1, [3, 5, 1])
const views = ['play', 'previewEn', 'previewJa'].map(id =>
  live.open({ id, kind: 'screen', parent: player.id }),
)
const totals = () => views.map(view => view.read('menu.total'))
assert.deepEqual(totals(), [9, 9, 9])
const updates = views.map(() => [] as unknown[])
const unsubscribe = views.map((view, i) => view.subscribe('menu.total', n => updates[i].push(n)))
publish(2, [2, 6, 1])
assert.equal(views[0].read('quest'), 2)
assert.equal(views[0].read('mail'), 6)
assert.deepEqual(updates, [[], [], []])
publish(3, [1, 6, 1])
assert.deepEqual(updates, [[8], [8], [8]])
assert.equal(other.read('menu.total'), 0)
assert.throws(() => views[0].apply([set('quest', 999)]), /context.scopeKind/)
unsubscribe.forEach(release => release())
stop()
counts.dispose()
live.dispose()
```

이 예제는 확정된 입력으로 집계와 변경 전파를 검증합니다. 실제 게임에서는 플레이어의 접근 권한을 적용한 뒤 미수령·미확인 상태인 행만 공급합니다. 이미 실행 중인 질의에 연결하면 현재 결과도 읽어야 합니다. `subscribe`는 연결 시점의 값을 즉시 보내지 않습니다.

### 화면 연결 제안

```ts
redDot("quest", { count: read("quest"), visible: above(read("quest"), 0) })
redDot("main_menu", { count: read("menu.total"), visible: above(read("menu.total"), 0) })
```

[현재 화면 바인딩](../../../packages/engine/src/ui/presentation.ts)은 문구와 접근성 이름을 전달하고 `watch`로 추가 키의 변화를 감시할 수 있습니다. 레드닷의 숫자와 표시 여부를 위젯에 연결하는 API는 제안 단계입니다. 합계만 표시하는 위젯은 `menu.total`을 구독하고, 하위 메뉴도 그리는 화면은 해당 키들의 변경을 함께 관찰합니다.

## 8. 전투 분석 시스템

### 피해가 더 들어오지 않아도 바뀌는 DPS

```ts
const dps = derive("combat.dps", recentDps)
const criticalRate = derive("combat.critical_rate",
    whenPositive(select("combat.total_hits"), total =>
        divide(select("combat.critical_hits"), total)))
```

5장의 `recentDps`는 시뮬레이션 시각 `t`에서 **(t − 5초, t]**에 발생한 피해의 합을 5초로 나눕니다. 구간의 왼쪽 경계에 도달한 표본은 제외하고 현재 틱의 피해는 포함합니다. 치명타율은 총 명중 수가 0이면 미정으로 두고 화면에 ‘—’로 표시합니다.

| 시뮬레이션 시각 | 변화 | 구간 피해량 | DPS |
| --- | --- | ---: | ---: |
| 10초 | 100 피해 | 100 | 20 |
| 12초 | 50 피해 | 150 | 30 |
| 15초 | 10초의 피해 만료 | 50 | 10 |
| 17초 | 12초의 피해 만료 | 0 | 0 |

메트릭은 다음 표본이 만료될 시각에도 질의를 다시 평가하도록 예약합니다. 같은 틱의 만료와 신규 피해를 모두 반영한 뒤 한 번만 결과를 발행합니다. 월드가 일시정지되면 구간도 멈춥니다. 복원 시 남은 표본에서 다음 만료 시각을 다시 구합니다.

### 전투 메트릭 대시보드 · 예시 데이터

| 누적 피해량 | 현재 DPS | 치명타율 |
| ---: | ---: | ---: |
| 128,450 | 4,280 | 32.8% |

시간별 DPS 차트는 가로축에 0~35초를 5초 간격으로, 세로축에 0~8,000 DPS를 2,000 간격으로 표시합니다.

| 스킬 | 피해량 비중 |
| --- | ---: |
| 기본 공격 | 42% |
| 화염구 | 28% |
| 폭발 | 18% |
| 지속 피해 | 12% |

전투 차트는 확정된 DPS를 구독합니다. NPC 행동과 보스 패턴에는 시뮬레이션의 정확한 값을 사용합니다. 화면 갱신 주기나 차트의 표본 수는 판정에 영향을 주지 않습니다.

## 9. 프로파일링 및 엔진 관측성

[멀티 월드 API](../multi-world-runtime/api.ko.md)의 `profile(handle)`은 이미 월드별 틱·그리기 시간 분포와 대기열 등의 정보를 제공합니다. 이 정보를 기존 관측값의 공급원으로 활용합니다. 아래 목록은 공통 인터페이스로 노출할 이름 후보입니다.

```text
engine.frame.duration
engine.frame.fps

render.draw_calls
render.triangles
render.gpu.duration
render.texture.memory

ecs.entity.count
ecs.component.count
ecs.system.duration

physics.collision.count
physics.step.duration

memory.heap.used
memory.allocation.count

scheduler.task.pending
scheduler.worker.utilization
```

### 엔진 프로파일러 · 예시 데이터

| FPS | 프레임 시간 | 엔티티 수 |
| ---: | ---: | ---: |
| 60 | 16.4 ms | 12,480 |

CPU와 GPU의 실행 시간을 같은 차트에 표시합니다. 가로축은 1~8, 세로축은 8~24 ms 범위를 4 ms 간격으로 표시합니다.

| 시스템 | CPU 실행 시간 |
| --- | ---: |
| Rendering | 3.8 ms |
| Physics | 2.4 ms |
| Animation | 1.6 ms |
| AI | 0.8 ms |
| Gameplay | 0.5 ms |

공간형 캔버스 에디터에서는 메트릭 차트 자체를 독립적인 캔버스 오브젝트로 제공할 수 있습니다.

뷰포트 옆에 GPU 프로파일러를 배치하거나, 전투 로직 노드 옆에 실시간 DPS 차트를 배치하거나, 퀘스트 정의 옆에 진행도와 관련 메트릭을 배치하는 방식입니다.

## 10. Recording Rule과 Alerting Rule

**기록 규칙**은 다시 사용할 질의에 이름을 붙이고 필요한 경우 결과를 시계열로 보관합니다. **알림 규칙**은 정해진 조건을 통과할 때 사건을 발생시킵니다. 파생식은 값을 계산하고, 게임 규칙은 그 값을 읽어 효과를 실행합니다.

```ts
const density = derive("world.population_density",
    whenPositive(select("world.area"), area =>
        divide(select("world.population"), area)))

rule("overpopulation", {
    when: crossesAbove(previous(density), density, 1000),
    then: emit("world.overpopulated"),
})
```

면적은 km², 밀도는 명/km²로 가정합니다. 첫 유효 값은 비교 기준으로 저장합니다. 밀도가 990 → 1,010 → 1,020으로 바뀌면 두 번째 값에서만 사건이 발생합니다. 면적이 0이면 밀도를 미정으로 두고 다음 유효 값부터 기준을 다시 잡습니다.

[기존 집계의 임계값 비교](../../../packages/engine/src/composition/aggregation.ts)를 활용합니다. 게임 규칙은 이전 값과 현재 값을 같은 소유 범위에서 비교하고, 처리 결과로 다시 집계할 변화는 다음 시뮬레이션 단계에 전달합니다. 컨텍스트 구독자가 직접 게임 효과를 실행하면 화면 수에 따라 사건이 중복될 수 있습니다.

이를 통해 게임 세계의 정량적 상태 자체가 새로운 게임플레이를 만들어낼 수 있습니다.

예를 들어 지역별 몬스터 처치량이 급증하면 몬스터가 다른 지역으로 이동하거나, 특정 자원의 소비량이 생산량을 초과하면 시장 가격이 상승하는 시스템도 표현할 수 있습니다.

## 11. 메트릭의 Scope와 생명주기

**메트릭 범위는 기록이 누구에게 속하는지 정합니다. 컨텍스트 범위는 현재 값을 어디에서 받아오는지 정합니다.** 한 플레이어의 HUD와 미리보기는 같은 처치 기록을 읽으면서 서로 다른 언어와 배율을 사용할 수 있습니다.

| 구분 | 메트릭 소유 범위 | 컨텍스트 공급 범위 |
| --- | --- | --- |
| 식별 | 실행 중인 월드와 소유자 인스턴스, 메트릭 정의, 레이블 | 범위와 키, 가장 가까운 공급자 |
| 상속 | 다른 소유자의 기록과 독립적이며 합산은 명시적으로 요청 | 부모의 입력을 상속하고 허용된 키만 로컬로 지정 |
| 변경 | 권한과 수집 규칙을 통과한 사건·상태 | 입력의 `scopes`, `authority`, `boundary` 제약을 검사 |
| 종료 | 소유자의 종료·저장 정책에 따라 기록을 정리 | 화면 종료 시 해당 구독을 해제하고 원본 기록은 유지 |

### 메트릭 소유 범위 후보

| Scope | 생명주기 |
| --- | --- |
| Engine | 엔진 실행 전체 |
| Project | 프로젝트 전체 |
| World | 월드 인스턴스 |
| Level | 레벨 인스턴스 |
| Session | 게임 세션 |
| Player | 플레이어 |
| Entity | 엔티티 |
| Encounter | 개별 전투 |
| Quest | 퀘스트 인스턴스 |

### 월드를 교체하거나 복원할 때

```ts
select(kills, { world: simulationA, player: playerA })
```

`simulationA`는 [월드 런타임](../../../packages/engine/src/worlds/runtime.ts)이 발급한 유효한 `WorldHandle`입니다. 선언에는 월드 참조를 담고 실행할 때 해당 런타임의 핸들에 연결합니다. 이름과 세대 번호만 복사한 객체는 사용할 수 없습니다. 플레이어 소유 기록을 읽을 때는 해당 월드에서 유효한 플레이어도 지정합니다.

월드 교체 시 이전 핸들에 연결된 구독과 만료 예약을 해제합니다. 이전 세대에서 늦게 도착한 변경은 폐기합니다. 저장본을 복원할 때만 저장된 기록을 새 인스턴스에 명시적으로 연결하며, 같은 이름으로 새 월드를 열면 독립적으로 시작합니다. [월드 컨텍스트](../../../packages/engine/src/worlds/contexts.ts)는 런타임 아래 월드 범위를 엽니다. 7장의 플레이어·화면 계층은 예제가 별도로 구성한 범위입니다.

이를 활용하면 여러 시뮬레이션 월드의 결과를 비교하는 것도 가능해집니다. AI가 서로 다른 전투 밸런스를 가진 월드를 동시에 실행하고, 메트릭을 통해 결과를 평가하는 구조까지 확장할 수 있습니다.

## 12. 반드시 고려해야 할 설계 문제

### 수집 비용과 정확성

| 문제 | 설계 방향 |
| --- | --- |
| Label Cardinality 폭증 | 고유 엔티티 ID는 일반 Label과 분리 |
| 매 프레임 수집 비용 | 배치 집계, 샘플링, 워커별 버퍼 |
| 메모리 무한 증가 | Ring Buffer, Retention 정책 |
| 퀘스트 진행도 유실 | 영속 상태 및 저장 정책 |
| 멀티플레이 치팅 | 서버 권위 메트릭 |
| 병렬 실행 | 워커별 집계 후 병합 |
| 리플레이 및 롤백 | 시뮬레이션 Tick 기반 기록 |
| 순환 의존성 | 파생 메트릭 의존성 그래프 검증 |
| 조건 반복 실행 | Edge Trigger, Cooldown, Once |
| 시간 기준 차이 | Simulation Time과 Wall Clock 분리 |

특히 **게임플레이에 사용되는 메트릭과 관측성에 사용되는 메트릭은 정확성 요구사항이 다릅니다.**

| 구분 | Gameplay Metric | Telemetry Metric |
| --- | --- | --- |
| 정확성 | 정확해야 함 | 근사치 허용 |
| 데이터 유실 | 허용하지 않음 | 일부 허용 |
| 샘플링 | 원칙적으로 불가 | 가능 |
| 롤백 | 지원 필요 | 선택적 |
| 영속성 | 필요에 따라 보장 | 제한적 보관 |
| 시간 기준 | 시뮬레이션 시간 | 실제 시간 |

### 확정과 실패 처리

1. **시뮬레이션 판정**에 필요한 누적값과 기준값은 게임 상태와 같은 확정 단위로 다룹니다. 취소된 변경은 누적값에 반영하지 않습니다. 서버가 판정하는 게임에서는 서버가 확정한 값만 사용합니다. [컨텍스트 컴파일러](../../../packages/engine/src/context/compile.ts)는 `tick` 파생식이 `frame` 입력을 읽는 연결을 거부합니다. 게임 출력 수집기는 `simulation` 시계를 요구하고, 화면 연결은 `frame` 시점의 `transient` 입력만 허용합니다.
2. **화면 갱신**에는 같은 확정 시점의 값을 모아 `scope.apply` 한 번으로 전달합니다. [컨텍스트 실행기](../../../packages/engine/src/context/runtime.ts)는 영향받는 범위를 모두 확정한 뒤 구독자에게 알립니다. 알림 중 같은 실행기에 다시 쓰는 요청은 거부합니다. 화면 연결이 실패하면 마지막 확정 결과를 다시 읽어 동기화합니다. 이미 확정된 처치나 보상 지급을 재실행하지 않습니다.
3. **구독 해제**는 소유자가 담당합니다. 화면을 닫으면 화면의 구독을 해제합니다. 공유하는 원본 질의의 구독은 연결을 소유한 플레이어나 월드가 종료될 때 해제합니다. 화면의 유무와 관계없이 게임 판정에 필요한 기록은 계속 수집합니다.

### 저장과 복원

| 저장 대상 | 보관할 값 | 복원 절차 |
| --- | --- | --- |
| 게임 저장본 | 소유자별 누적값, 퀘스트 기준값과 완료·수령 상태, 판정에 필요한 구간 표본과 이전 임계값 상태 | 같은 틱으로 함께 복원하고 만료 예약을 재구성합니다. 이미 처리한 사건은 중복 집계하지 않습니다. |
| 화면 컨텍스트 | 언어·배율 등 사용자 설정은 `profile`로 저장합니다. 표시용 건수는 `transient` 입력으로 둡니다. | 게임 상태에서 건수를 다시 읽고 화면에 공급합니다. |
| 텔레메트리 | 선언한 보존 기간과 표본 예산 안에서 관리합니다. | 이전 실행 기록과 새 실행의 값을 구분합니다. 게임 판정에 사용하지 않습니다. |

`scope.profile()`은 로컬에서 지정한 변경 가능한 프로필 입력만 담습니다. 반면 [월드 스냅샷](../../../packages/engine/src/worlds/instance.ts)은 [월드에 직접 지정한 입력](../../../packages/engine/src/worlds/contexts.ts)을 별도로 복사합니다. `transient`만으로 월드 저장본에서 빠진다고 가정할 수 없습니다. 표시용 건수는 7장처럼 화면을 위한 별도 컨텍스트에 연결하고, 게임 기록의 저장·롤백 규약은 메트릭 설계에서 명시합니다.

### 인수 기준

| 재현 조건 | 기대 결과 | 검증 범위 |
| --- | --- | --- |
| 7장의 세 화면에서 3·5·1 → 2·6·1 → 1·6·1을 적용 | 합계 알림은 화면마다 처음 변경에 0회, 다음 변경에 1회입니다. 다른 플레이어는 0을 유지하고 화면의 직접 쓰기는 거부됩니다. | [세 화면 예제](../../../examples/metrics/headless.mjs) |
| 숲에서 18마리 처치 후 수락하고 12마리 추가 처치한 시점에 저장·복원 | 12/30에서 다시 시작하고 추가 18마리째에 한 번 완료됩니다. 재접속으로 보상을 중복 지급하지 않습니다. | [수락과 완료](../../../tests/metrics-rules.test.ts) · [수령 예제](../../../examples/metrics/headless.mjs) |
| 8장의 피해 두 건 이후 입력을 중단하고 15초 직전에 일시정지·재개 | 정지 중 DPS는 30을 유지하고 시뮬레이션 15초에 10, 17초에 0이 됩니다. | [일시정지와 복원](../../../tests/metrics-worlds.test.ts) |
| 같은 이름으로 월드를 교체한 뒤 이전 구독의 결과와 만료 알림을 전달 | 새 월드의 기록과 화면은 그대로이며 이전 구독과 예약은 남지 않습니다. | [월드와 장면 격리](../../../tests/metrics-worlds.test.ts) |
| 화면 갱신 실패 후 다시 연결하고 동일한 입력을 롤백·재생 | 최신 값으로 동기화되고 연속 실행과 누적값·완료 상태·외부 보상 지급 횟수가 일치합니다. | [화면 오류와 롤백](../../../examples/metrics/headless.mjs) · [게임 연동](../../../tests/metrics-processor.test.ts) |

보상 수령 예제는 프로세스 안에서 유지하는 원장으로 중복 지급을 검증합니다. 실제 서비스는 지급 기록과 중복 방지 키를 함께 영속화해야 합니다.

## 13. 패키지 구조 제안

공개 경로는 `everlight-engine/metrics`입니다. [구현 모듈](../../../packages/engine/src/metrics/index.ts)은 계측기와 선언 검증, 기록, 시간 구간, 파생식, 알림, 저장본, 게임 수집기와 화면 연결을 제공합니다. 아래는 초기 제안의 책임 분류입니다.

[설계 헌법 제15.1절](../../../rules/constitution/README.md)에 따라 공통 집계, 반응형 계산, 게임 규칙은 기존 모듈을 사용합니다.

```text
metrics/
  instruments/   카운터, 게이지, 분포와 요약
  registry/      타입, 단위, 레이블, 소유 범위와 정책
  collectors/    확정된 사건과 런타임 관측값 수집
  storage/       기록 보존, 저장과 복원
  timeseries/    기준값, 시간 구간, 표본 만료와 변화량
  bindings/      집계 입력과 컨텍스트 연결, 구독 해제
  exporters/     외부 관측 시스템으로 전송
```

편집기의 메트릭 탐색기, 차트, 인스펙터, 프로파일러와 대시보드는 공개 질의를 사용하는 소비자입니다. Prometheus와 OpenTelemetry로 내보내는 기능은 선택 사항입니다. 외부 전송 실패는 게임 판정과 별도로 보고합니다.

## 14. Everlight에서의 핵심 가치

메트릭을 엔진의 핵심 인프라로 제안합니다. 각 개념은 게임 세계에 관한 서로 다른 질문에 답합니다.

| 개념 | 질문 |
| --- | --- |
| ECS | 세계는 무엇으로 구성되어 있는가? |
| Event | 세계에서 무엇이 발생했는가? |
| Metric | 어떤 범위에서 얼마나 발생했고 시간에 따라 어떻게 변했는가? |
| Query | 관측값을 어떤 조건으로 모아 무엇을 계산하는가? |
| Reactive Context | 확정된 값을 어느 화면이 공유하고 무엇을 다르게 표시하는가? |
| Rule | 어떤 조건에서 어떤 사건이나 효과를 발생시키는가? |
| Function Composition | 이 모든 것을 어떻게 결합하는가? |

예를 들어 AI가 같은 초기 상태에서 두 월드를 실행해 보스 밸런스를 비교할 수 있습니다. 같은 시뮬레이션 구간의 피해량과 처치 시간을 비교하고, 실행 비용은 실제 시간으로 따로 측정합니다.

**세계에서 발생하는 모든 관측 가능한 현상은 메트릭으로 표현할 수 있으며, 메트릭은 선언적으로 조회·합성·구독할 수 있어야 한다.**

이 원칙은 설계 제안입니다. 실제로 기록할 대상과 비용은 개발자가 선택합니다. 현재 상태만 필요하면 기존 질의를 사용하고, 과거와 비교할 때는 필요한 기준값이나 시계열을 선언합니다.
