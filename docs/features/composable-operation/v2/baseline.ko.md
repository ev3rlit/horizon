# Collections 비교 실험과 재현 절차

[기술 제안서](proposal.ko.md) · [단계별 구현 계획](development.ko.md) · [v1 측정 기록](../v1/README.md#측정)

> 아래 생성식 교체 명령과 예상 카운터는 v1 전용이다. 현재 구현은 [M0 이후의 실행 명령](progress.ko.md)을 사용한다.

**기준**은 2026-12-26의 `cc845458`이다. 아래 숫자는 v1의 관측값이다. v2의 예상 성능이나 구현 완료 기준과 구분한다. 저장소 루트에서 설치된 프로젝트 의존성과 Node.js로 실행한다.

## 1. 첫 행을 찾는 비용과 한 행을 변경하는 비용

전체 20,000행 중 첫 행의 체력은 12, 나머지는 4다. 모든 행이 생존 조건을 만족한다. 두 집계 모두 최초 결과는 생존 20,000척과 총 체력 80,008이다. 첫 행의 체력을 0으로 바꾸면 19,999척과 79,996이 된다.

| v1 선언 | 실행 방식 | 최초 scanned | 변경으로 증가한 scanned |
| --- | --- | ---: | ---: |
| `fields({ n: count(living), health: sum(living, hp) })` | 공유 뷰와 전체 평가 | 40,000 | 39,998 |
| `summarize(living, …)` | 결합과 증분 평가 | 20,000 | 1 |

[전체 평가](../../../../packages/engine/src/composition/aggregation-plan.ts#L181)는 각 집계에 들어온 행을 센다. 첫 식의 필터는 공유되고 집계 두 개가 각각 19,999건을 받는다. [증분 평가](../../../../packages/engine/src/composition/materialized.ts#L330)는 변경 후 기여분을 다시 계산한 원본 행을 센다. **39,998은 원본 표를 읽은 횟수나 속도 배수가 아니다.**

첫 행을 찾는 별도 실험에서 C++20 `views::filter` 후 첫 역참조, Rust `filter().next()`, LINQ to Objects `Where().First()`는 조건을 각 1회 평가했다. Everlight의 `first(filter(...))`는 20,000회, 존재 여부만 묻는 `some`은 1회였다. 첫 세 구현은 같은 체력 배열에서 조건 함수 안의 카운터를 증가시켰다. 이는 조건 평가 횟수만 비교한 결과다.

아래 명령은 **Everlight 쪽**을 재현한다. 측정용 포트는 호출 횟수를 관찰하는 수단이다. 포트 읽기를 생략할 수 있다는 근거가 되지 않는다. v2의 조기 종료는 포트 없는 순수 식에 실행기 계측을 붙여 별도로 검증한다.

```bash
node --import tsx --input-type=module <<'JS'
import assert from 'node:assert/strict'
import { z } from 'zod'
import { rows } from './packages/engine/src/composition/index.ts'
import { collection as c, compile, execute, compare, math, inputs, field, fields } from './packages/engine/src/operation/index.ts'
const schemas = { fleet: z.array(z.object({id:z.number(),hp:z.number()})) }
const { fleet } = inputs(schemas), hp = field('hp')
const data = Array.from({length:20000}, (_,id) => ({ id, hp:id ? 4 : 12 }))
function take(result) {
  if (!result.ok) throw Error(JSON.stringify(result.error))
  return result.value
}
let calls = 0
const ports = { probe:rows.port('query', {}, 1, () => n => { calls++; return Number(n) }) }
const pred = compare.above(rows.op('probe',hp),0)
for (const [name,expr] of [['first(filter)',c.first(c.filter(fleet,pred))],['some',c.some(fleet,pred)]]) {
  calls = 0
  const plan = take(compile(expr,{ inputs:schemas, ports }))
  const result = take(execute(plan,{ inputs:{ fleet:data } }))
  console.log(name, {result, predicateCalls:calls})
}
const mapped = c.first(c.map(fleet, math.divide(1,hp)))
const failure = execute(take(compile(mapped,{inputs:schemas})),{inputs:{fleet:[{id:0,hp:12},{id:1,hp:0}]}})
console.log('first(map(1/hp))',JSON.stringify(failure))
const living = c.filter(fleet,compare.above(hp,0))
const forms = {
  separate: fields({n:c.count(living), health:c.sum(living,hp)}),
  summary: c.summarize(living,{n:c.count, health:g=>c.sum(g,hp)}),
}
for (const [name,x] of Object.entries(forms)) {
  const plan = take(compile(x,{inputs:schemas}))
  const table = rows.track(data)
  const session = take(plan.open({inputs:{fleet:table}}))
  assert.deepEqual(session.read(),{n:20000,health:80008})
  const before = session.statistics()
  table.commit([{id:0,patch:{hp:0}}])
  assert.deepEqual(session.read(),{n:19999,health:79996})
  console.log(name,session.mode,plan.explain().optimizations,{initialScanned:before.scanned, additionalScanned:session.statistics().scanned-before.scanned})
  session.dispose()
}
JS
```

`first(map(1/hp))`의 두 번째 입력이 0인 경우 v1은 `operation.failed`, 선언 경로 `["args",0,"by"]`, 행 경로 `[1]`을 반환한다. 이 반례를 조기 종료의 회귀 검사로 유지한다.

## 2. 기존 벤치마크의 분포를 확인한다

[기존 생성기](../../../../tests/operation-bench.mjs#L22)는 선형 합동 난수의 연속된 두 출력을 각각 16과 100으로 나눈 나머지를 쓴다. 시드 73에서 매 행의 첫 출력은 짝수, 다음은 홀수다. 따라서 초기 항로는 짝수 8개뿐이고 초기 체력에는 0이 없다. 출력의 그룹 수는 [상수 16](../../../../tests/operation-bench.mjs#L77)이다. 편집 단계의 체력은 별도 식으로 바뀐다.

아래 명령은 원본 파일을 쓰지 않고 해당 리비전의 생성식만 메모리에서 바꾼다. 항로는 상위 4비트, 체력은 전체 32비트를 0 이상 100 미만으로 환산해 정한다. 실행 결과에 실제 그룹 수와 초기 제외 행 수를 표시한다. 생성기 수정 이후에는 이 명령 대신 새 벤치마크의 입력 검사를 사용한다.

```bash
node --input-type=module <<'JS' | node --import tsx --input-type=module
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
let source = readFileSync('tests/operation-bench.mjs', 'utf8')
for (const [from, to] of [
  ["'../packages/", "'./packages/"],
  ['random() % 16', 'random() >>> 28'],
  ['random() % 100', 'Math.floor(random() * 100 / 4294967296)'],
  ['groups: 16,', 'groups: snapshot.read().length, rejected: data.filter(r => !r.hp).length,'],
]) {
  assert.ok(source.includes(from), from)
  source = source.replaceAll(from, to)
}
console.log(source)
JS
```

## 3. 보정한 분포에서의 시간

Apple M1 Max, Node.js 22.16.0, 시드 73, 20,000행, 실제 16개 그룹, 초기 제외 187행이다. 20회 예열 후 각 60회, 한 행 변경은 600회 측정했다. 아래는 비교 당시 한 실행의 기록이다.

| 경로 | 중앙값(ms) | p95(ms) |
| --- | ---: | ---: |
| 컴파일 | 0.176 | 0.610 |
| 기존 `rows.compileQuery`의 읽기 | 19.5 | 32.5 |
| 새 계획의 전체 갱신 | 10.2 | 15.1 |
| 결합·상수 접기·공유를 끈 전체 갱신 | 10.5 | 17.3 |
| 한 행 편집 제출 | 0.0189 | 0.0661 |

변경 시간은 이미 열린 표에서 `commit`을 호출하는 구간이다. 초기 인덱스 구축, 매번 전체 결과를 읽는 소비자와 화면 갱신 비용이 빠져 있다. 일부 편집은 기존 값과 같을 수 있다. 전체 갱신과 변경 제출은 서로 다른 작업이다. 세 최적화를 함께 끈 결과만으로 결합 하나의 효과를 추론할 수 없다. 기존 질의와 새 계획의 입력 검증 경로도 다르다. [구현 계획](development.ko.md)의 첫 단계에서 이 차이를 분리한다.

## 4. 문서 작성 시점의 재검증

2026-12-26에 `650648b0`에서 위 두 명령을 다시 실행했다. 두 선언의 결과와 처리 건수, 조건 평가 횟수, 역수 계산의 실패 위치, 보정한 입력 분포가 일치했다. 같은 환경에서 재실행한 전체 갱신 중앙값은 6.72ms, 한 행 편집 제출은 0.0168ms였다. 실행 간 차이가 있어 한 번의 시간 측정을 통과 기준으로 고정하지 않는다.

[구현 계획의 회귀 검사](development.ko.md#모든-단계의-검증과-기록) 58개가 통과했다. 제안서 첫 예제도 TypeScript 7.0.2의 엄격 모드로 검사하고 체력이 12와 0인 두 행에 실행했다. 두 작성법 모두 생존 수 1과 총 체력 12를 반환했다. 이 검사는 현재 API와 대조군을 확인한 것으로, 제안한 최적화의 검증은 각 구현 단계에 남아 있다.
