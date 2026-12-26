# 선언형 집계와 반응형 질의

**엔진 핵심 피처** · [피처 목록](../README.md) · [모델 질의](../entity-modeling-language/queries.ko.md) · [신호](../../guides/language/signals.ko.md) · [설계 헌법](../../../rules/constitution/README.md)

**어느 항로에 방어 시설을 더 배치해야 할까?** Saltwake의 마지막 웨이브에는 원본 편성 기준으로 북쪽에 8척, 남쪽에 21척이 등장한다. 총 체력은 북쪽이 1,410 HP, 남쪽이 816 HP다. 적의 수와 총 체력 중 무엇을 기준으로 삼느냐에 따라 방어 전략이 달라진다.

게임 제작자가 항로별 전력을 한 번 선언하면 AI는 총 체력이 가장 높은 항로를 고르고, HUD는 두 항로의 전력을 함께 표시하고, 테스트는 편성의 균형을 확인할 수 있다. [MongoDB의 집계 파이프라인](https://www.mongodb.com/docs/manual/core/aggregation-pipeline/)처럼 각 연산의 출력을 다음 연산의 입력으로 사용한다. Everlight에서는 집계 결과를 시간에 따라 바뀌는 신호와 게임 규칙에도 연결한다.

여러 월드에서 재사용하거나 능력치·지형과 함께 계산하려면 [Composable Operation](../composable-operation/README.md)의 `collection`을 사용한다. 같은 실행기를 쓰며 `rows`의 식과 섞을 수 있다.

## 현재 가능한 표현

- [엔티티 질의](../../../packages/engine/src/composition/schema.ts)는 조건, 관계 탐색, 공간 범위, 정렬과 개수 제한을 지원한다. [관계의 `count`](../../../packages/engine/src/composition/relations.ts)는 한 엔티티에 연결된 관계 중 속성 조건을 만족하는 건수를 센다.
- [레코드 선언](../../../packages/compose/src/module.ts)은 `where`, `project`, `sorted`, `first`, `some`, `length`와 이름 붙인 뷰를 합성한다. 항로 목록을 알면 각 항로에 대해 필터를 적용하고 결과 길이를 구할 수 있다.
- [Saltwake의 자동 플레이 전략](../../../examples/saltwake/pilots.ts)과 [계획 화면](../../../examples/saltwake/main.ts)은 [항로별 전력 질의](../../../examples/saltwake/game.ts)를 공유한다. 게임의 저장 형식을 유지하도록 기존 도착 예정 뷰를 읽어 별도로 집계한다.

## 제공하는 기능

`everlight-engine/composition`의 `rows` 또는 `@everlight/compose`의 `aggregation`을 사용한다. [합성 함수](../../../packages/engine/src/composition/aggregation.ts)가 [레코드 선언](../../../packages/engine/src/composition/record-language.ts)을 만들면 [실행기](../../../packages/engine/src/composition/aggregation-plan.ts)가 질의를 처리한다. [헌법 제15.1절](../../../rules/constitution/README.md)에 따라 `pipe`와 `facet` 같은 편의 함수는 작성할 때 공개 연산으로 펼쳐진다. JSON과 YAML에는 함수가 남지 않는다.

| 기능 | 연산과 동작 |
| --- | --- |
| 입력과 합성 | ECS 질의 결과, 관계, 게임 레코드, 정적 카탈로그와 이름 붙인 뷰를 읽는다. `pipe`로 연결한 결과에 다시 이름을 붙여 다른 선언에서 사용한다. |
| 필터와 투영 | `where`로 행을 고르고 `project`로 필요한 필드와 계산한 값을 구성한다. 집계 결과에도 같은 연산을 적용한다. |
| 관계와 목록 펼치기 | `lookup`으로 키에 대응하는 데이터를 연결한다. `flatMap`으로 중첩 목록을 펼쳐 한 입력에서 여러 행을 만든다. |
| 그룹화 | `groupBy`는 단일 필드, 복합 키 또는 계산식의 값이 같은 행을 모아 키마다 결과 한 행을 만든다. `summarize`는 전체 입력에서 결과 한 행을 만들고 `reduce`는 지표 하나의 값만 반환한다. |
| 누적과 통계 | `fold`는 초깃값과 누적식을 받아 값을 구한다. `count`, `sum`, `avg`, `min`, `max`와 `distinct`로 건수, 합계, 평균, 최솟값, 최댓값과 중복을 제거한 목록을 구한다. |
| 정렬과 선택 | `sortBy`에 여러 정렬 키와 방향을 지정한다. `limit`, `first`로 상위 N개나 대표 행을 선택한다. |
| 다중 집계 | `facet`으로 같은 시점의 입력에서 항로별 전력과 함종별 수량처럼 기준이 다른 결과를 함께 구한다. |
| 반응형 집계 | `derive`로 집계 결과를 신호로 제공한다. 규칙은 값의 변화나 임계값 통과를 관찰하고, UI는 같은 결과를 구독한다. |
| 선언과 검증 | TypeScript, JSON, YAML에서 같은 타입·단위·의존성을 표현한다. 직접 연결된 투영·그룹 결과의 필드 이름은 컴파일 시 검사한다. 동적 입력은 실행 시 검사하며 집계 오류에 지표 이름과 행 위치를 포함한다. |
| 실행 계획과 관측 | 읽는 필드와 관계를 추적한다. 연산 결합, 중간 배열 생략, 공통 입력 공유와 증분 계산을 지원하고 실행 계획에서 적용 여부와 처리 행 수를 확인할 수 있게 한다. |

## 항로별 전력을 계산하고 다시 질의하기

[도착 예정 목록](../../../examples/saltwake/game.ts)의 각 행에는 항로와 함종이 있다. 함종으로 [함선 정의](../../../examples/saltwake/content.ts)를 조회해 출항 시 체력을 가져온다. 전투 중 남은 체력을 집계하려면 입력을 현재 함대와 각 함선의 현재 체력으로 바꾼다.

다음 예제는 함종 두 개로 만든 작은 편성이다. `field`는 현재 행을 읽고, `lookup`은 키로 값을 찾는다. `facet`에 도달하기 전까지 계산한 항로별 전력은 두 분기가 공유한다.

```ts
import { rows as a } from 'everlight-engine/composition'

const threatByLane = a.pipe(
  a.read('input'),
  a.project({
    lane: a.field('lane'),
    hp: a.lookup(a.read('data.units'), a.field('hull'), 'hp'),
  }),
  a.groupBy({ lane: a.field('lane') }, {
    enemies: a.count(),
    totalHp: a.sum(a.field('hp')),
    averageHp: a.avg(a.field('hp')),
    strongestHp: a.max(a.field('hp')),
  }),
)

const plan = a.compileQuery({
  data: { units: { skiff: { hp: 32 }, whale: { hp: 1050 } } },
  value: a.pipe(threatByLane, a.facet({
    priority: [a.sortBy(a.desc('totalHp'), a.asc('lane')), a.first()],
    heavyLanes: [a.where(a.op('lt', 1000, a.field('totalHp')))],
  })),
})
const result = plan.read([
  { lane: 'south', hull: 'skiff' },
  { lane: 'south', hull: 'skiff' },
  { lane: 'north', hull: 'whale' },
])
```

`priority`는 북쪽 행을 반환하고 `heavyLanes`에는 북쪽 행만 남는다. HUD가 적 수로 정렬해도 AI의 선택은 유지된다. 실제 플레이에서는 시드에 따라 항로가 뒤바뀔 수 있으므로 두 소비자 모두 같은 실행의 `arrivals`를 읽는다.

## 집계 결과로 게임 규칙 만들기

지역별 위협도는 살아 있는 적의 공격력 합계로 정의한다. 적이 지역을 옮기면 출발지와 도착지의 합계가 함께 바뀐다. 아래 [레코드 규칙](../../../packages/engine/src/composition/record-rules.ts)은 `units` 배열이 있는 상태에 연결한다. `update` 명령은 새 편성을 입력받아 수도의 위협도가 5,000을 넘는 순간에만 지원군을 요청한다.

```ts
import { rows as a } from 'everlight-engine/composition'

const regionalThreat = a.pipe(
  a.read('state.units'),
  a.where(a.op('lt', 0, a.field('hp'))),
  a.groupBy({ region: a.field('region') }, {
    power: a.sum(a.field('attack')),
    population: a.count(),
  }),
)
const capitalPower = a.valueFor(regionalThreat, { region: 'Capital' }, 'power', 0)
const program: a.Program = {
  data: {},
  views: { regionalThreat, capitalPower },
  signals: ['capitalPower'],
  commands: {
    update: [
      a.bind('previous', a.view('capitalPower')),
      a.set('units', a.read('input')),
      a.when(a.crossesAbove(a.read('previous'), a.view('capitalPower'), 5000), [
        a.emit('Reinforce', 'Capital'),
      ]),
    ],
  },
}
```

집계는 읽기 전용이다. 규칙은 `Reinforce` 이벤트로 지원을 요청한다. 수도에 적이 없을 때는 이 규칙이 지정한 기본값 0을 사용한다. 위협도가 계속 기준을 초과하는 동안에는 추가 요청을 보내지 않는다.

같은 연산으로 공격자별 피해량, 소유자별 인벤토리 무게, 도시별 생산량과 소비량의 차이, 서식지별 개체 수, 에디터의 컴포넌트별 엔티티 수를 구할 수 있다.

## 입력과 구독

- `compileQuery({ value, data, views })`가 반환한 계획은 `read(input, tick)`으로 반복 실행한다. `plan.ir`을 JSON이나 YAML로 내보낸 뒤 파싱해서 다시 컴파일할 수 있다. `result`는 독립 질의의 최종 뷰 이름으로 예약한다.
- 레코드 세션에서는 `session.subscribe('regionalThreat', listener)`로 구독한다. 성공한 명령이 끝나거나 예약된 틱의 전후 처리가 모두 끝났을 때 결과가 달라지면 새 값과 이전 값을 전달한다. 반환된 함수로 구독을 해제한다. 상태를 직접 수정하는 코드는 알림을 발생시키지 않는다. `signals`에 등록한 숫자 뷰는 `run.readSample(ref('Defense', 'capitalPower'))`처럼 해당 프로세서 ID로 읽는다.
- 독립 입력에는 `a.derive(value)`를 사용한다. 호스트가 `signal.commit({ rows, tick, revision })`을 호출하면 확정된 값을 동결해 구독자에게 전달한다. 첫 커밋 이후 값이 같으면 버전만 갱신한다. 호스트가 취소한 후보는 커밋하지 않는다.
- `a.fromQuery(run, 'Knights', { mass: ref('Mass') }, visible)`와 `a.fromCatalog(catalog, query, visible)`는 커밋 가능한 스냅샷을 만든다. 호스트가 접근 가능한 엔티티 ID 또는 카탈로그 행을 판정하는 함수를 제공한다. 기존 질의에서 선택한 결과에 가시성을 적용하므로 질의 자체의 조건·정렬·제한과 필드 접근 권한은 호스트가 허용한 범위로 구성한다. 버전에는 틱, 구조 리비전과 사용 가능한 카탈로그 스키마 버전이 포함된다.

## 결과가 지켜야 할 규칙

- **입력 범위** — 접근 권한을 적용한 뒤 집계한다. 한 질의와 모든 분기는 동일한 확정 시점을 읽고 카탈로그와 실행 상태의 버전을 기록한다. 취소된 변경이나 확정 전 중간값을 구독자에게 전달하지 않는다.
- **행의 의미** — 관계를 포함해도 원본 행 수는 유지한다. 목록을 명시적으로 펼쳤을 때만 연결 건수만큼 행이 생긴다. 예를 들어 장비 두 개를 가진 기사 한 명은 기사 수로는 1명, 장비를 펼친 뒤에는 2건이다.
- **빈 입력** — 그룹화 결과는 빈 목록이다. 전체 입력의 건수와 합계는 0, 평균·최솟값·최댓값과 첫 행은 값 없음으로 표현한다. 존재하지 않는 필드 참조는 오류다.
- **타입과 순서** — 합계와 평균은 입력 단위를 보존한다. 단위가 있는 값은 `quantity` 형식을 쓰고, 서로 다른 단위는 `a.convert(a.field('mass'), 'kg')`처럼 변환한다. 빈 입력의 합계는 단위 정보가 없는 숫자 0이다. 그룹 키와 `distinct`는 문자열·유한한 숫자·불리언·null을 허용한다. 그룹과 중복 제거 결과는 최초 등장 순서를 유지한다. 순서에 민감한 누적과 대표 행 선택에는 입력 순서와 동률 해소 기준을 명시한다.
- **실행의 일관성** — 행 추가·삭제, 키 이동, 값 변경에 대한 증분 계산은 같은 시점의 전체 재계산과 일치해야 한다. 최댓값을 가진 행이 삭제되거나 마지막 행이 빠져 그룹이 사라지는 경우도 포함한다.

## 검증 기준

| 검증 대상 | 비교 기준 |
| --- | --- |
| Saltwake | 원본 다섯 웨이브와 빈 편성에서 항로별 척수와 총 HP를 독립적인 `filter`와 `reduce` 계산과 대조한다. 시드가 적용된 경우에는 해당 실행의 도착 목록으로 비교한다. |
| 재합성과 직렬화 | 집계 결과를 다시 필터링·정렬·집계한다. TypeScript, JSON, YAML의 선언을 왕복한 뒤 결과 타입, 값, 순서와 읽기 의존성을 비교한다. |
| 관계와 권한 | 장비가 없거나 여러 개인 기사, 접근할 수 없는 기사를 섞어 관계 포함 전후와 펼친 뒤의 건수를 확인한다. 비공개 행은 모든 분기에서 제외한다. |
| 반응형 규칙 | 수도 위협도가 4,900 → 5,100 → 5,200 → 4,800 → 5,100으로 확정되면 지원 요청은 두 번 발생한다. 취소된 변경은 요청을 만들지 않는다. |
| 실행 비용 | 같은 데이터와 변경 기록으로 전체 재계산과 최적화한 계획을 대조한다. 결과의 일치를 확인하고 입력 행 수, 그룹 수, 변경 비율별 처리 시간과 할당량을 기록한다. |

## 캐시를 명시적으로 선택하기

한 번만 조회하거나 매번 대부분의 행이 달라지는 경우에는 `plan.read(rows)`를 쓴다. 이 경로는 입력을 검사하고 전체 결과를 계산한다. 기본 실행기는 필터·투영·목록 펼치기와 집계를 결합해 중간 배열을 생략한다. `{ fuse: false }`로 결합을 끌 수 있다. `derive`도 스냅샷을 받아 전체 계산 후 결과가 달라졌을 때 알린다.

같은 집계를 반복해서 읽고 일부 행만 바뀐다면 [변경 추적](../../../packages/engine/src/composition/change-set.ts)과 [증분 집계](../../../packages/engine/src/composition/materialized.ts)를 연결한다. 기존 실험 옵션 `{ incremental: true }`는 제거했다. 캐시는 실행 중인 입력과 질의에 귀속되며 직렬화한 선언이나 세이브에는 포함되지 않는다.

```ts
import { rows as a } from 'everlight-engine/composition'

const fleet = a.track([
  { id: 1, lane: 'north', hp: 100 },
  { id: 2, lane: 'south', hp: 40 },
])
const query = a.compileQuery({
  value: a.pipe(
    a.read('input'),
    a.groupBy({ lane: a.field('lane') }, { total: a.sum(a.field('hp')) }),
    a.sortBy(a.desc('total')),
  ),
})
const view = query.materialize(fleet)
const stop = view.subscribe(({ revision, groups }) => console.log(revision, groups))
fleet.commit([{ id: 1, patch: { hp: 80 } }])
view.read() // [{ lane: 'north', total: 80 }, { lane: 'south', total: 40 }]
fleet.commit([{ remove: 2 }, { insert: { id: 3, lane: 'north', hp: 25 } }])
view.read() // [{ lane: 'north', total: 105 }]
stop()
view.dispose()
fleet.dispose()
```

- **입력 소유권** — `a.track(rows, 'id')`는 처음 한 번 입력을 복사한다. 행 키는 고유한 문자열 또는 안전한 정수다. 이후 호스트는 `commit(edits, expectedRevision?)`으로 변경만 보낸다. 같은 ID의 여러 수정은 한 묶음의 최종 상태로 합치고 원래 값으로 돌아오면 건너뛴다. 삭제 후 같은 키로 추가하면 마지막 순서에 들어간다. 직접 수정한 원본 배열은 추적하지 않는다.
- **공통 변경 기록** — 여러 질의가 하나의 입력을 공유한다. `source.subscribe`는 확정 버전과 행별 이전 값, 이후 값, 바뀐 필드를 받는다. 오래된 버전이나 잘못된 편집, 집계 준비 실패는 이전 버전을 유지한다. 모든 연결된 뷰가 갱신된 뒤 구독자를 호출하며 구독자 오류는 확정된 변경을 되돌리지 않는다.
- **레코드** — `query.materialize(session.track('ships', 'id'))`로 연결한다. `insert`, `patch`, `remove`를 성공한 명령 또는 한 틱 단위로 모은다. 실행 중 `set`으로 테이블을 통째로 교체하는 프로그램은 추적 등록을 거부한다. 직접 상태 변경이나 외부 포트가 수행하는 변경은 추적하지 않는다. 실패 시 복구 범위는 추적하는 행 편집이며 외부 부수 효과까지 취소하지 않는다. 원본 배열에서 행을 찾거나 삭제하는 비용은 별도다.
- **ECS** — `run.track({ hp: ref('Health'), lane: ref('Lane') }, visible)`은 지정한 컴포넌트가 모두 있고 접근 가능한 엔티티를 입력으로 만든다. 변경된 슬롯과 구조 편집에 관련된 ID를 읽는다. 기존 구조 편집 자체의 재연결 비용은 남는다. 가시성 판정은 ID별로 고정한다. 접근 권한이 달라지거나 체크포인트를 복원하면 새로 연결한다. 이미 확정된 월드의 투영이나 뷰 갱신에 실패하면 해당 입력을 닫고 오류를 보고한다. 관계 탐색과 복합 ECS 질의에는 `fromQuery`를 쓴다.
- **평가 범위** — 처음 연결할 때만 전체 입력을 읽는다. 이후에는 질의가 읽는 필드가 바뀐 행과 새 행만 평가한다. 삭제는 저장된 기여분을 제거하고 그룹 키가 바뀌면 두 그룹을 갱신한다. `min`, `max`, `distinct`와 그룹 순서는 정렬 인덱스로 유지한다. 합계와 평균은 이진 부동소수점 값을 정확히 누적한 다음 합계를 반올림한다. 예를 들어 `[1e16, 1, -1e16]`의 합은 두 실행 경로에서 모두 1이다.
- **지원하는 선언** — `input`에서 시작하는 행 단위 `where`, `project`, `flatMap`과 한 번의 `groupBy`, `summarize`, `reduce`를 지원한다. 그룹 뒤에 `sortBy`, 고정 `limit`, `first`를 붙일 수 있다. 임의의 `fold`, 시계나 다른 뷰에 의존하는 식, `facet`과 다단 집계는 연결 시 오류를 반환한다. 이 경우 `plan.read`를 사용한다.
- **결과 비용** — `view.subscribe`는 순위 제한을 적용하기 전 변경된 그룹의 이전·이후 결과를 전달한다. `view.read()`는 반환할 그룹 수에 비례해 목록을 만든다. 변경된 그룹의 `distinct` 결과는 고유값 개수만큼 출력 비용이 든다. 인덱스에는 행별 기여분과 그룹별 상태를 보관한다.

## 실행 계획과 측정

`plan.analysis`에서 읽는 경로와 결합한 연산 수를 확인한다. `view.dependencies`는 갱신을 유발하는 입력 필드다. `view.statistics()`는 초기 구축을 포함한 누적 평가 행 수(`scanned`), 삭제를 포함한 처리 행 수(`updated`), 갱신한 그룹 수의 누계(`affected`)와 현재 그룹 수(`groups`)를 보여 준다.

[벤치마크](../../../tests/composition-aggregation-bench.mjs)는 생존 필터, 항로와 HP 투영, 항로별 건수·합계·최댓값을 사용한다. Node.js 24.18.0에서 입력과 편집 목록은 미리 만들고 24번 실행한 중앙값을 기록했다. 전체 계산은 스냅샷 검사를 포함한다. 증분 계산은 변경 검증, 커밋, 인덱스 갱신과 전체 결과 목록 읽기를 포함한다. 각 프레임에서 결과와 평가 행 수를 검증하고 할당량은 별도 실행에서 V8 힙 샘플링으로 추정했다.

| 입력 행 / 그룹 | 변경 행 / 영향 그룹 | 전체 계산 (ms) | 연산 결합 (ms) | 증분 계산 (ms) | 증분 평가 행 | 전체 / 증분 추정 할당 (MB) |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1,000 / 10 | 0 / 0 | 0.7319 | 0.8723 | 0.0025 | 0 | 0.994 / 0.002 |
| 1,000 / 10 | 1 / 1 | 0.6619 | 0.7891 | 0.0199 | 1 | 0.937 / 0.023 |
| 1,000 / 10 | 10 / 1 | 0.6724 | 0.7524 | 0.0913 | 10 | 0.986 / 0.121 |
| 1,000 / 10 | 10 / 10 | 0.6497 | 0.7688 | 0.0897 | 10 | 0.934 / 0.142 |
| 1,000 / 10 | 1,000 / 10 | 0.6610 | 0.7924 | 5.5926 | 1,000 | 0.960 / 9.477 |
| 5,000 / 100 | 0 / 0 | 3.3759 | 3.4256 | 0.0089 | 0 | 4.939 / 0.008 |
| 5,000 / 100 | 1 / 1 | 3.4001 | 3.4122 | 0.0246 | 1 | 4.973 / 0.023 |
| 5,000 / 100 | 50 / 1 | 3.4175 | 3.4188 | 0.3125 | 50 | 4.980 / 0.508 |
| 5,000 / 100 | 50 / 50 | 3.4775 | 3.3554 | 0.4061 | 50 | 5.042 / 0.752 |
| 5,000 / 100 | 5,000 / 100 | 3.4861 | 3.6058 | 25.9029 | 5,000 | 4.992 / 45.127 |

입력 복사와 인덱스 구축·해제를 별도로 8회 측정한 중앙값은 1,000행에서 4.70ms, 5,000행에서 19.28ms였다. 5,000행 중 50행을 바꾸면 한 그룹에 모인 경우 전체 계산 대비 약 10.9배, 50개 그룹에 분산된 경우 약 8.6배 빨랐다. 모든 행을 바꾸면 증분 처리가 약 7.4배 오래 걸렸다. 캐시를 켤 때는 반복 횟수, 실제 변경 비율, 결과 크기를 함께 고려한다.

```sh
node --import tsx --test tests/composition-aggregation.test.ts tests/composition-change-set.test.ts
npm --prefix examples/saltwake test
node --import tsx tests/composition-aggregation-bench.mjs
```
