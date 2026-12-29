# Everlight Progressive Composition · 01 Ultra 전체 시스템 분석

2026-12-29 · [기획안](proposal.ko.md) · [실험 3종](baseline.ko.md) · [경계 검사 9개](analysis.probe.mjs) · [인수 시험 대조](#cases) · [실행 기록과 재현 명령](progress.ko.md) · [02에서 이어갈 피드백](feedback.ko.md)

이 문서는 03 구현 전의 관찰 기록이다. 현재 [사용법](usage.ko.md)과 [대조 결과](progress.ko.md#implementation)는 따로 기록했다.

**현재 엔진은 ‘어디까지 나눌지’와 ‘그 결과가 무엇인지’를 이미 계산한다.** 남은 문제는 선택한 묶음이 원본 소유자에게 유효한 한 변경인지, 확정된 결과에서 다음 입력을 어떻게 이어갈지다. 01의 권고는 새 기본 연산을 추가하기 전에 기존 Operation의 결과와 소유자의 확정 응답을 연결해 보는 것이다.

| 사용자가 바꾸고 싶은 것 | 재사용할 경로 | 합성을 보존하려면 |
| --- | --- | --- |
| 같은 오토바이를 한 번에, 단계별로, 두 부품씩 조립 | `collection.flatMap`, `chunk`, `pipe`, `partial` | 작성 시점의 단계 이름과 순서를 보존한다. 완성한 원본에서 추측하지 않는다. |
| 화면 없이 계산을 조금씩 진행 | `lambda`, `collection.reduce`, `compile`, `Plan.open` | 직전 결과와 다음 입력을 넘긴다. 앞에서부터 매번 다시 계산하는 비용을 따로 본다. |
| 시트를 고친 뒤 새 부품을 조립 | 모델 문서의 `edit`, `stageSource`, `complete` | 최신 판의 원문과 새 변경을 함께 확인한다. 어느 단위까지 되돌릴지는 작성 경험에 영향을 준다. |
| 작업 중 새 지시를 받거나 연결을 교체 | Execution의 작업 수명, Live의 요청 장부와 원본 소유자 | 요청 도착, 소유자 확정, 표시, 저장을 각각 확인한다. 채팅 입력을 시작했다고 진행 중인 변경을 취소하지 않는다. |

이 문서는 현재 구현의 관찰 결과와 02에 넘길 판단을 구분한다. `assembly`, `progressive`는 [기획안의 표기](proposal.ko.md#author)다. 새 엔진 API, 진행 세션, 저장 형식은 구현하지 않았다.

<a id="result"></a>

## 1. 같은 결과를 얻었다고 해도 작업이 같았던 것은 아니다

### EMBER에서 한 번 되돌려 보니

15개 그룹의 차체를 열고 시트를 790에서 840 mm로 올리면서 마감 세 그룹을 붙였다. 시작 문서 판은 두 경로 모두 0이다. [검사 06](analysis.probe.mjs#L261)에서 **두 최종 패키지는 바이트까지 같았다.** 모두 18개 그룹, 112개 배치, 시트 840 mm, 전조등 815 mm였다.

| 변경 방법 | 엔진이 다시 만든 그룹 | 완료 판 | 한 번 되돌린 뒤 시트 |
| --- | --- | ---: | ---: |
| `edit`로 시트를 확정한 뒤 그 원본에 마감을 추가 | 시트 1개, 이어 마감 3개 | 2 | 840 mm |
| 차체의 원문에서 시트와 마감을 함께 바꿔 한 번에 제출 | 18개 전부 | 1 | 790 mm |

이 차이는 두 가지 설계 판단으로 이어진다. 첫째, 관람자가 전조등을 보기 전에 시트를 고칠 수 있어야 한다면 그 시점에 실제 편집 가능한 원본이 있어야 한다. 둘째, 화면에 여러 변경을 한꺼번에 보여 주더라도 편집 이력을 합칠지는 별개로 정해야 한다. **표시 간격, 한 번에 확정하는 범위, 재계산 범위를 같은 숫자로 다루지 않는 편이 좋다.**

### 순서를 보존해도 쪼개면 의미가 깨진다

[검사 05](analysis.probe.mjs#L238)는 월드 A를 멈추고 존재하지 않는 월드를 한 번 진행한다. 요청 순서는 동일하다.

```ts
const ops = [world.pause(world.ref('A')), world.step(world.ref('none'), 10)]
runtime.execute(s, sequence(...ops))          // 사전 검사 실패 후 A는 running
// 새로 연 동일한 월드에서
for (const op of ops) runtime.execute(s, op)  // 두 번째 요청 실패 후 A는 paused
```

[월드 연산 실행기](../../../packages/engine/src/declaration/operations.ts#L67)는 한 요청 안에서 전체를 사전 검사한다. 실행 도중 실패한 경우에는 이미 완료된 연산도 있을 수 있다. 따라서 `sequence`의 자식이 배열이라는 사실만으로 그 사이에 확정 지점을 만들 수 없다. 다른 도메인에서도 최소 반례가 나온다. 새 모듈과 잠금표를 별개로 제출하면 어느 쪽을 먼저 제출해도 `model.project.lock`으로 거절된다.

**02의 출발점**　소유자가 독립적으로 수락할 수 있는 최소 변경을 먼저 얻고 그 위에서만 분할식을 적용한다. 계산식의 부분 결과를 관찰하는 일과 편집 이력을 남기는 일을 구별한다. 순서 보존은 필요하지만 그것만으로는 충분하지 않다.

<a id="author"></a>

## 2. 함수 합성으로 이미 표현할 수 있는 것

### 경계는 언제 사라지는가

[검사 01](analysis.probe.mjs#L41)에서 `[[a],[b,c]]`와 `[[a,b],[c]]`를 펼치면 둘 다 `[a,b,c]`다. 전체에서 두 개씩 묶은 결과는 같지만 단계 안에서 두 개씩 묶은 결과는 다르다. 원래 단계에 의미가 있다면 펼치기 전에 이름·순서·변경 키를 남겨야 한다.

| 공개 경로 | 실제 역할 | 재사용 판단 |
| --- | --- | --- |
| [`everlight-engine/composition`](../../../packages/engine/src/composition/dsl.ts#L54) | `compose`가 한 겹을 펼쳐 순서와 항목을 유지한다. [`composeResult`](../../../packages/engine/src/composition/parts.ts)는 바깥 결과의 실패를 처리한다. | 먼저 구성한 항목을 다시 합성한다. 사라진 단계 이름을 복원할 수 없다. |
| [`everlight-engine`](../../../packages/engine/src/declaration/composition.ts#L18) | 루트 `compose`는 일부 구성요소의 ID 충돌도 검사한다. `sequence`는 게임 효과와 런타임 연산을 구분한다. | 해당 도메인의 검증을 유지한다. 모든 연산에 공통인 이력 경계로 확대하지 않는다. |
| [`@everlight/compose`](../../../packages/compose/src/module.ts#L58) | 이름이 있는 명령과 단계를 결합한다. `replace`와 `insertStage`는 위치가 바뀌어도 이름으로 편집하고 `lower`는 레코드 프로그램을 만든다. | 배열 인덱스에 의존하지 않는 선례다. `initialize/before/after`는 이 프로그램의 실행 시점이다. |
| [`pipe`](../../../packages/engine/src/result.ts#L112), [`partial`·`curry`](../../../packages/engine/src/composition/functional.ts#L245) | `pipe(value, …)`는 값을 먼저 받고, 부분 적용은 앞 인자를 고정하며 커링은 차례로 인자를 모은다. | 일반 함수는 작성 시 실행한다. `partial(c.chunk, 2)`는 인자 순서가 틀린다. 크기를 먼저 받는 짧은 함수를 쓴다. |
| [`lambda`·`invoke`](../../../packages/engine/src/composition/functional.ts#L184), [선택자 작성](../../../packages/engine/src/operation/authoring.ts) | 작성 콜백을 한 번 호출해 본문을 남긴다. `Lambda`의 부분 적용은 `bound`를 보존하고 실제 함수 데이터에 `invoke`하면 치환된다. 이름으로 호출한 게임 함수는 참조로 남는다. | 저장할 것은 선언과 입력이다. TS 함수, 실행 중인 클로저, 소유자의 권한을 저장 대상으로 두지 않는다. |

### 같은 계산에 여러 작성법을 쓸 수 있다

다음 네 식은 [동일한 입력 스키마](analysis.probe.mjs#L41)에서 컴파일한 `plan.document`를 JSON으로 비교했을 때 일치했다. 저장한 문서를 다시 컴파일해 같은 결과도 확인했다.

```js
const split = (n, xs) => c.chunk(xs, n)
const pairs = lambda(['xs'], ({ xs }) => c.chunk(xs, 2))

c.chunk(ids, 2)
pipe(ids, partial(split, 2))
curry(split)(2)(ids)
invoke(JSON.parse(JSON.stringify(pairs)), ids)
```

- [`chunk`](../../../packages/engine/src/operation/collection.ts#L121)는 양의 안전한 정수로 크기를 **작성 시** 확인한다. `lambda(['n','xs'], ({n,xs}) => c.chunk(xs,n))`는 `n`이 숫자 대신 기호인 시점에 `operation.chunk`로 실패한다. 크기를 바꿔 식을 다시 작성하는 경우와 실행 중 입력으로 받는 경우를 구별한다.
- `chunk`는 중복된 값도 그대로 둔다. `chunk([], 2)`에 해당하는 계산은 `[]`지만 `list(ids)`로 빈 목록을 감싸면 `[[]]`가 나온다. 비어 있는 묶음이 원본 쓰기 한 건을 발생시키지 않도록 별도 판단이 필요하다. 같은 대상의 두 번 수정과 같은 요청의 재전송도 ID 하나만으로는 구별되지 않는다.
- [정규화 문서](../../../packages/engine/src/operation/normal.ts#L20)의 `version: 1`, `value`와 `views`는 계산을 보관한다. [링크 과정](../../../packages/engine/src/operation/plan.ts#L130)에서 입력 스키마와 허용한 포트를 다시 결합한다. 원래 작성 단계의 이름, 모듈에서의 주소, 진행 중인 요청을 이 문서에서 복원할 수는 없다.
- [실행 최적화](../../../packages/engine/src/operation/sequence.ts#L33)는 정규화한 본문이 `chunk`의 알려진 조합과 일치하는지 검사한다. 작성자가 저장한 임의 힌트를 신뢰하지 않는다. 비용이 문제일 때 기존 선언을 유지하면서 실행 계획을 바꾸는 선례다.

<a id="calculation"></a>

## 3. 순수 계산과 열린 입력

### 모든 중간값을 구하는 데 새 연산이 필요한가

`2 → ×3 → +4 → ×2`의 중간값 `[6, 10, 20]`을 두 방식으로 구했다. 첫 번째는 [기존 연산만으로 만든 선언](analysis.probe.mjs#L74)이다. `apply`는 `이전 값 × factor + delta`를 표현하는 직렬화 가능한 함수다.

```js
const ends = c.range(1, math.add(c.count(changes), 1))
const states = c.map(ends, n => c.reduce(c.limit(changes, n), start, apply))
```

두 번째는 같은 `reduce` 계획을 한 번 컴파일하고 직전 값을 다음 한 행의 `start`로 넘긴다. 길이 16 이상은 2에서 시작해 1씩 더했다. 두 경로의 모든 중간값을 대조했다.

| 변경 수 | 앞에서부터 다시 계산한 `scanned` | 직전 결과를 이어 쓴 `scanned` 합계 |
| ---: | ---: | ---: |
| 3 | 9 | 3 |
| 16 | 152 | 16 |
| 32 | 560 | 32 |
| 64 | 2,144 | 64 |
| 128 | 8,384 | 128 |

첫 식은 이 입력에서 `n + n(n+1)/2`에 해당하는 행을 읽었다. 두 번째는 한 행씩 별도 세션을 열고 해제한다. 이 수치는 `statistics().scanned`다. 세션 생성, 복사, 유효성 검사나 전체 시간의 비율을 뜻하지 않는다. **순수한 누적 결과를 표현할 수 없다는 근거로 새 `scan`을 도입할 이유는 없다.** 일반화할 때는 매번 상태 전체를 복사하는 비용, 변경된 앞부분을 다시 계산할 범위, 외부 입력을 다시 읽는 시점부터 확인해야 한다.

### 현재 목록과 확정된 변경은 서로 다르다

[검사 03](analysis.probe.mjs#L114)은 [`rows.track`](../../../packages/engine/src/composition/change-set.ts#L270)으로 만든 빈 표에 `A`, `B`, `C`를 차례로 넣는다. `c.chunk(keys, 2)`를 필터링하면 덜 찬 마지막 묶음을 제외할 수 있다.

| 입력 상태 | 현재 `chunk` 결과 | 둘씩 찬 묶음만 선택 |
| --- | --- | --- |
| A | A | 없음 |
| A, B | AB | AB |
| A, B, C | AB · C | AB |
| A, B, C, D | AB · CD | AB · CD |
| 앞의 A 삭제 | BC · D | BC |

- C가 마지막 변경인지, 아직 D가 도착하지 않았는지는 표 내용만으로 알 수 없다. 완료 신호나 명시한 경계가 없으면 C를 언제 확정해야 할지 정할 수 없다. 도착한 패킷마다 `chunk`를 적용하면 `[A] + [B,C]`와 `[A,B,C]`가 다른 결과를 낸다.
- AB를 이미 적용했는데 A가 삭제되면 다시 계산한 첫 묶음은 BC다. **몇 묶음 처리했는지**만 저장하면 B가 재실행되거나 C가 누락될 수 있다. 보존된 변경 키와 실제 원본을 대조하고, 확정한 부분을 수정하는 요청은 별도 변경으로 처리할지 결정해야 한다.
- 같은 계획을 두 번 열어 세 번 추가한 표와 한 번에 추가한 표를 비교했다. 현재 결과는 같았고 `scanned`는 각각 6과 3이었다. 이 식의 `mode.kind`는 `full`이다. 변경을 구독해도 항상 변경된 행만 계산하지는 않는다.
- 숫자 키를 넣어 문자열 스키마가 거절한 경우에는 표의 판이 3에 머물렀다. 구독자가 D 통지를 받다 예외를 던진 경우에는 호출이 실패해도 표는 이미 판 4였고 두 번째 묶음 CD가 보였다. [준비 → 설치 → 통지](../../../packages/engine/src/composition/change-set.ts#L235) 중 어느 단계가 실패했는지가 재시도를 결정한다.

[Operation 세션](../../../packages/engine/src/operation/session.ts#L89)은 입력 하나에만 변경 표를 연결할 수 있다. 두 표를 동시에 넣으면 `operation.source`다. 일반 입력에는 값이나 읽기 함수를 연결하고 `refresh`한다. 같은 결과를 내는 두 변경은 [구독](../../../packages/engine/src/operation/session.ts#L179)에서 생략될 수 있다. 구독 횟수는 진행 기록을 대체할 수 없다.

[`compile`](../../../packages/engine/src/operation/plan.ts#L268)은 여러 세션을 열 수 있는 계획을 만든다. [`execute`](../../../packages/engine/src/operation/index.ts#L40)는 한 번 읽고 해제한다. 반면 [`rows.compileQuery`](../../../packages/engine/src/composition/aggregate-query.ts#L17)는 호출하면서 이미 실행을 연다. 같은 쿼리 객체를 두 소비자에게 건네서는 통계와 수명이 분리되지 않는다. `rowsOf`의 예상 변경 반영은 [엔진 소유의 연결](../../../packages/engine/src/composition/change-set.ts#L43)을 사용한다. 외부 표에서 임의 판의 전체 목록을 얻을 수 있다는 가정도 피한다.

<a id="execution"></a>

## 4. Execution이 보장하는 범위

[검사 04](analysis.probe.mjs#L168)는 `event`로 깨우는 작업 하나에 시각 1·1·2, 판 1·2·3인 세 입력을 넣었다. `maxTurns: 1`이더라도 첫 호출의 한 턴에 두 입력이 들어갔다.

| 호출 | 관찰 | 판단 |
| --- | --- | --- |
| 같은 요청을 세 번 진행 | 첫 턴 `[1,2]`와 예산 대기, 다음 `[3]`, 마지막 통지 0건 | 턴 수로 부품 수를 지정할 수 없다. 완료된 요청을 다시 보내도 과거 영수증이 나오지 않는다. |
| 같은 계획의 다른 세션을 준비 중으로 둔 채 새 번호·일시정지·스냅샷 요청 | 셋 모두 `execution.pending` | 소유자에게 제출된 변경을 어떻게 마무리할지와 다음 제출을 멈추는 일을 구분한다. |
| 세션 해제 뒤 이전 완료를 원래 세션과 새 세대에 전달 | `execution.closed`, `execution.staleCompletion` | 이전 실행의 응답으로 새 실행을 전진시키지 않는다. |
| 확정 거절, 재시도 불가 | `advance`는 보고서를 반환했지만 영수증은 `failed`, 이후 `execution.failed` | 보고서를 받았다는 사실만으로 다음 변경을 선택할 수 없다. |

[Execution의 입력 표식](../../../packages/engine/src/execution/types.ts#L49)은 범위·출처·시각·판을 가리킨다. 선언 본문과 입력 종료를 실어 나르지 않는다. [세션](../../../packages/engine/src/execution/session.ts#L54), [작업 선택과 확정](../../../packages/engine/src/execution/lane.ts#L349), [스냅샷](../../../packages/engine/src/execution/snapshot.ts#L27)은 시계와 작업 수명을 담당한다. 월드의 [선택적 입력 제한](../../../packages/engine/src/worlds/execution-inputs.ts)은 생산자가 소비자보다 빠를 때 참고할 수 있지만 현재 월드의 설정값을 모든 도메인의 한도로 삼을 근거는 없다.

모델 편집은 이미 [편집 계획](../../../packages/engine/src/modeling/editing-plan.ts)과 [작업 채널](../../../packages/engine/src/modeling/publication-channel.ts#L21)을 통해 준비, 완료 통지, 소유자 확정과 해제를 처리한다. 상위 계층이 같은 요청을 다시 확정하면 중복이 생긴다. [게임의 지연된 효과](../../../packages/engine/src/composition/continuation.ts#L108)는 게임 규칙과 명령 경로를, [시퀀스 분할](../../../packages/engine/src/sequence/declaration.ts#L114)은 클립의 시간 구간을 대상으로 한다. 두 기능 모두 임의 원본 변경의 승인과 재개를 맡지 않는다.

<a id="model"></a>

## 5. 모델링에서 실제로 줄일 수 있는 코드

### 세 가지 입력을 구별한다

1. [기존 EMBER](../../../examples/procedural-modeling/motorcycle/design.ts#L11)는 부품 본문을 한 번 쓰고 누적 조립 단계를 만든다. `motorcycleProject`는 루트와 모듈을 만들고 `extendMotorcycle`는 최신 원본에서 없는 그룹과 함수를 골라 두 파일의 원문 위치·이전 다이제스트와 새 잠금값을 준비한다. 5·8·12·15·18그룹에서 배치는 30·52·75·90·112개다. `wheel` 한 그룹에 위치가 두 개라 총 위치는 19개다. 생성된 112개 배치를 112개의 독립 편집으로 볼 수 없다.
2. 기준판 `65189177`의 촬영용 도구(`git show 65189177:docs/features/live-authoring/ember/parts.mts`)는 5단계의 목록에서 18개 그룹을 얻고 `trim`으로 뒤의 함수와 그룹을 제거한다. [실제 명령](../live-authoring/ember/commands.ko.md)은 15번째에 시트를 수정하고, 마감 뒤 전조등 수정·되돌리기·다시 하기를 진행한다. [기준 실험](baseline.ko.md#source)에서 같은 수정 순서의 5단계 패키지와 촬영본이 일치했다. 같은 높이로 완성본을 직접 생성하면 파싱한 루트와 모듈은 같아도 루트 텍스트와 다이제스트가 다르다.
3. 비교를 위해 [검사 09](analysis.probe.mjs#L405)에서 **18개 함수를 처음부터 포함**하고 그룹만 1~18개로 바꾼 원본을 각각 새로 열었다. 18개 시점 모두 촬영 기록의 배치 수와 일치했다. 따라서 화면과 배치 수만 같아도 실행 중 새 함수가 도착했는지 알 수 없다. 열린 입력을 검증할 때는 시작 시점에 없던 함수가 어느 판에서 생겼는지 확인해야 한다.

[값 변경](../../../packages/engine/src/modeling/project-source.ts#L385)은 원문의 해당 값을 갱신한다. 구조 변경은 [문서의 준비·확정](../../../packages/engine/src/modeling/project-document.ts#L248)에서 판과 원본을 확인한다. [확장 판정](../../../packages/engine/src/modeling/project-plan.ts#L70)은 앞선 그룹의 순서와 선언, 기존 모듈 함수 본문, 시드·입력·제한, 잠금 규약 등을 비교한다. 기존 문서가 가진 캐시만 재사용할 수 있다. [회귀 시험](../../../tests/live-runtime/extension.test.ts#L46)은 입력이나 기존 함수·순서·시드를 바꾼 확장도 확인한다. 키가 같다는 이유만으로 메시를 물려줄 수 없다.

### 추가 작성량의 기준

[같은 포매터와 집계법](baseline.ko.md#cost)을 적용했다. 숫자는 파일별로 빈 줄과 독립 `//` 주석을 뺀 행과 UTF-8 바이트의 합계다. [재현 명령](progress.ko.md#cost)에 파일 목록이 있다.

| 범위 | 행 | 바이트 |
| --- | ---: | ---: |
| 부품 5종과 공통 `workshop.ts` | 1,010 | 25,261 |
| 두 경로가 함께 쓰는 [외부 명령 처리](../../../examples/procedural-modeling/author.mts) | 102 | 3,922 |
| [프로젝트와 원본 확장](../../../examples/procedural-modeling/motorcycle/design.ts) | 100 | 4,039 |
| [기본 5단계 진입부](../../../examples/procedural-modeling/motorcycle/author.mts) | 12 | 431 |
| 5단계를 유지하면서 18그룹 변형까지 제공할 때 추가 | 68 | 2,371 |

조립·명령 코드는 214행에서 282행으로 늘었다. 부품 본문과 공통 형상 도구까지 합치면 1,224행에서 1,292행이다. 여기에는 공용 전송 클라이언트, 렌더러, 편집기, 시험이 들어 있지 않다. 새 방식 때문에 이 경로를 바꿔야 한다면 그 차이도 04에서 별도로 공개해야 한다.

| [촬영용 추가 파일](../live-authoring/ember/parts.mts) 구간 | 행 | 줄일 후보 |
| --- | ---: | --- |
| 가져오기와 단계·그룹 목록 재구성, 4~19행 | 8 + 8 | 단계 원본에서 순서와 키를 한 번 파생한다. |
| `trim`, 21~46행 | 25 | 확장할 함수와 그룹을 고른 뒤 원본 변경을 한 번만 만든다. |
| 명령 변환과 열기·확장 연결, 47~68행 | 5 + 17 | 공통 작성 도구에 같은 단위 목록을 전달할 수 있는지 검토한다. |
| 높이 조절과 마무리, 69~73행 | 5 | 두 진입부에서 같은 조절 선언을 재사용한다. |

단계 목록 재구성과 `trim` 33행을 전부 없애도 35행이다. **목표 34행을 달성하려면 명령 처리나 조절 선언의 중복도 줄여야 한다.** 아직 절감량을 실측한 단계는 아니다. 모델링의 잠금·원문 처리는 모델링 계층에 두고 공통 진행 코드가 JSON 파일 형식을 알지 않게 하는 편이 맞다.

<a id="live"></a>

## 6. UI·게임·Live Runtime과 저장 경계

### 직접 실행과 재전송

[검사 07](analysis.probe.mjs#L337)에서 체력 100인 게임에 같은 변경 번호로 10의 피해를 두 번 보냈다. [게임 소유자](../../../packages/engine/src/live/game.ts#L187)를 직접 두 번 호출하면 80이 된다. 네트워크 없이도 [Live 세션의 `dispatch`](../../../packages/engine/src/live/session.ts#L256)를 통하면 재시도는 이전 영수증을 받아 90을 유지한다. 따라서 PC10에서 순수 도메인 동작을 비교할 때와 중복 요청을 시험할 때의 ‘직접 호출’ 기준이 다르다.

- 한 JSON-RPC 배치에 피해 10, 현재 체력 관찰, 예상 체력 100을 조건으로 한 상태 설정을 넣었다. 이 실행의 배치 내부 관찰은 100, 이후 관찰은 90, 상태 설정은 `live.stale`로 거절됐다. [요청 분배](../../../packages/engine/src/live/rpc.ts#L103)는 독립적으로 진행하고 같은 대상의 쓰기만 줄을 세운다. 100이라는 읽기 결과를 모든 환경에 보장하지 않는다. 선행 결과가 필요하면 확인 후 다음 요청을 보낸다.
- 같은 세션·대상 세대·작성자·순번과 동일한 변경은 보관 중인 결과를 다시 얻는다. 다른 내용은 `live.conflict`다. 유효한 요청이 거절돼도 번호가 소비된다. 시험에서 보관 수를 2로 제한하고 세 번째 변경 뒤 첫 요청을 조회·재전송하자 `expired`였고 추가 피해는 없었다. 기본 256건과 보관 바이트 상한은 영구 기록을 보장하지 않는다.
- `accepted`는 확정을 기다려야 한다. 응답을 잃으면 같은 식별자로 결과부터 조회한다. `expired`나 `unknown`만으로 새 번호를 발급해 효과를 반복할 수 없다. 실제 원본·세대·결과를 대조할 수 없는 경우에는 미확정 상태가 필요하다. `nextSequence`는 다음 요청 번호이고 편집한 그룹 수는 아니다.
- [CLI 작성기](../../../examples/procedural-modeling/author.mts#L38)는 실행마다 대상을 관찰하고 확장 전에 원본을 조회한다. 직접 호출, HTTP, WebSocket, Unix Socket, stdio에 공통 분할 의미를 얹을 수 있다. stdio는 [연결된 스트림 또는 파일 기술자](../../../scripts/live/client.mjs#L242)가 필요하다. 세션 파일만으로 새 프로세스가 옛 파이프를 복원하지 못한다. [전송 시험](../../../tests/live-runtime/transports.mjs)과 [함수 교체 시험](../../../tests/live-runtime/game-transports.mjs)은 4×4 전송 조합을 확인했다. 진행 중인 묶음을 새 CLI가 자동 복구하는 동작은 별도 문제다.

### 같은 정책을 UI에 가져갈 때

[검사 08](analysis.probe.mjs#L368)에서 [현재 위젯 소유자](../../../packages/editor/src/live/documents.ts#L268)는 제안 두 개를 배열로 함께 넘기자 `live.invalid`로 거절하고 판 0을 유지했다. 한 번에 한 제안을 보낼 수 있다. 여러 개를 하나의 변경으로 보장하는 기능은 이 경로에 없다.

| 관찰 | 원본 판 | 입력 버전 | 비교 위젯의 세 번째 값 |
| --- | ---: | ---: | ---: |
| 최초 상태와 잘못된 제안 직후 | 0 | 0 | 10 |
| `current`에서 `selected`로 연결 변경 | 1 | 1 | 40 |
| `selected`에 60 입력 | 1 | 2 | 60 |
| 정의 변경 되돌리기 | 2 | 3 | 10 |
| 다시 하기 | 3 | 4 | 60 |
| [내보낸 원본](../../../packages/engine/src/live/export.ts#L72)을 새 소유자에서 열기 | 0 | 0 | 40 |

60을 입력하기 전후의 저장 원본은 동일했다. 다시 열어 60을 보려면 그 입력도 제공해야 한다. UI 원본, 런타임 상태, 남은 작업, 요청 장부, 표시 확인은 서로 다른 정보다. 모델도 빈 상태의 판 `null`과 첫 열기의 판 `0`이 다르므로 진행 위치를 판 번호 하나로 표현하기 어렵다. [Live Canvas](../live-authoring/implementation.ko.md)는 확정된 상태를 보여 주는 소비자다. 전체 화면과 외부 대화 방식은 그대로 유지할 수 있다.

<a id="surface"></a>

## 7. 공개 API와 현재 배포 경로

[현재 패키지의 내보내기](../../../package.json#L201), [소스 경로 매핑](../../../tsconfig.json#L32), [CLI의 발행 색인](../../../packages/capability/src/main.ts)을 따로 검사했다. 재현은 [실행 기록](progress.ko.md#cli)에 있다.

| 확인한 경로 | 관찰 | 해석 |
| --- | --- | --- |
| `find guide 'Progressive Composition' --limit 3` | 상위 세 건은 오디오·의존성·실행 관련 절이었다. | 이 이름의 기능이 구현됐다는 근거가 없다. |
| `describe api` | `composition`의 5개 함수, `operation`의 `collection.chunk/flatMap/reduce`와 `compile`, `execution`의 `compileExecution`을 찾았다. `pipe`의 원래 ID는 `everlight-engine/result#pipe`다. | 별칭과 정의를 구분한다. `collection.chunk`의 예제 조회는 두 색인 모두 0건이지만 [실제 시험](../../../tests/operation-position.test.ts)은 존재한다. |
| `--module authoring` | `api.module`. 같은 이름의 모듈 셋이 후보로 나온다. | `everlight-engine/authoring` 전체 경로를 지정하면 두 색인에서 `readModelProjectSync`를 찾는다. |
| 기존 로컬 `dist` | `live` 색인 조회는 `api.module`이고 일반 Node의 가져오기는 `ERR_MODULE_NOT_FOUND`였다. `node --import tsx`는 현재 소스를 읽는다. | 현재 빌드 산출물만으로 소스의 지원 여부를 판정할 수 없다. |
| 임시 출력으로 코어 컴파일 및 색인 재생성 | 일반 Node에서 `live/authoring/operation/execution/modeling`을 가져왔고 새 색인에서 `everlight-engine/live#openSession`도 찾았다. | 이번 소스에서 재현한 공개 경로다. 별도 의존성으로 설치한 배포 패키지까지 입증하지 않는다. |

<a id="cases"></a>

## 8. P0~P5와 PC01~PC12의 현재 위치

아래 판정은 **01에서 확인한 기존 역량**에 대한 것이다. 각 행의 근거 번호는 [검사 파일](analysis.probe.mjs)에서 같은 번호의 시험을 뜻한다. [03 인수 시험](development.ko.md#cases)은 별도다.

| 단계·시험 | 확인된 범위 | 부족한 부분 또는 미확인 | 근거 |
| --- | --- | --- | --- |
| P0·P1 / PC01 | 동일 ID 열의 1·5·18·9·11 분할과 두 개씩 묶는 네 작성법의 정규화 | 모든 분할을 실제 편집 이력으로 적용하는 공통 경로 미지원 | [기준 1](baseline.ko.md#groups), 01 |
| P1 / PC02 | 14→16과 14→15→17 차이, 잘못된 크기 거절 | 필수 경계와 누락·중복·순서 위반을 판정할 소유자 조건이 없음 | 01·05 |
| P1 / PC03 | 한 겹 펼치기와 원본별 거절 가능 | 빈 묶음, 중첩 키와 검증 단위를 보존하는 일반 계약 미지원 | 01·05·06 |
| P0·P2 / PC04 | 순수 계산의 20과 대조군 36, 모든 중간값과 순회 수 재현 | 앞선 입력을 고친 뒤 다시 시작할 위치는 미정 | [기준 3](baseline.ko.md#fold), 02 |
| P2·P4 / PC05 | 변경 표에 새로운 행 추가와 짧은 묶음 구분 가능 | 공급 종료, 대기·상한, 확정된 부분의 변경 처리 미지원 | 03 |
| P2 / PC06 | 계획 공유와 세션 격리, 준비 중 거절, 늦은 응답 차단 | 소유자 결과를 모르는 채 종료된 작업의 재개는 미확인 | 03·04 |
| P2~P4 / PC07 | 준비 실패와 통지 실패 분리, 원본 판과 재전송 검사 | 서로 다른 소유자의 응답에 진행 키를 결합하는 계약 미지원 | 03~07 |
| P0·P3 / PC08 | 5단계 실제 편집, 18개 개별 시점의 배치 수, 보관본과의 일치 | 신규 경로로 18회 연속 편집 및 임의 시점의 외부 개입 미실행 | [기준 2](baseline.ko.md#source), 06·09 |
| P0·P3 / PC09 | 파일 잠금, 이력, 같은 파일의 다른 재계산 범위, 확장 거절 | 모든 새 분할의 원문 보존과 미도착 함수 추가는 미확인 | 06·09, [확장 시험](../../../tests/live-runtime/extension.test.ts) |
| P4 / PC10 | 직접 세션 호출, 16가지 전송 쌍, 중복·만료 처리 | 새 진행 세션의 연결 교체 미실행. 직접 소유자에는 같은 보호가 없다. | 07, [전송 재현](progress.ko.md#tests) |
| P3·P5 / PC11 | 제안 1개, 입력·판·이력 분리, 배열 거절 재현 | 모델과 위젯이 같은 정책 선언을 소비하는 연결 미지원 | 08 |
| P5 / PC12 | 임시 컴파일, API 조회, UI 원본 재개, 모델 재편집 | 별도 설치 소비자, 신규 에디터·독립 실행·실기·관람 미실행 | 08, [공개 경로](#surface) |

<a id="next"></a>

## 9. 02 Max에서 검토할 최소 범위

1. **분할식은 기존 연산으로 시작한다.** 단계별 변경 키를 먼저 보존한다. `map/flatMap/chunk/filter/reduce`로 표현한 결과를 다시 조합하고, 반복되는 표현에만 펼쳐 볼 수 있는 편의 함수를 검토한다. 임의의 작성 함수를 중단하는 연산이나 모델링 전용 모드를 공통층에 넣을 근거는 없다.
2. **가장 작은 미해결 사례를 먼저 푼다.** A 한 개가 도착했을 때 끝인지 알 수 없고, AB를 제출한 직후 응답이 끊기면 목록만으로는 확정 여부를 알 수 없다. 입력 종료와 원본 소유자의 결과가 추가로 필요하다. 기존 입력·이벤트와 확인 경로로 표현할 수 있는지 먼저 시도한다. 이것이 곧 새 IR 노드가 필요하다는 결론은 아니다.
3. **검증할 범위를 보존한다.** 쪼갤 수 있는 원본 변경, 화면에만 보이는 중간값, 한 번에 되돌릴 범위가 언제 같아야 하는지 비교한다. 02에서 [설계 헌법 5.1·14.2·15.1](../../../rules/constitution/README.md)에 따라 기존 조합이 실패한 사례가 남을 때만 새 기본 연산을 평가한다.

첫 대화는 [시트와 마감을 함께 바꾼 두 결과](#result)로 시작하는 것이 좋다. 최종 화면이 같아도 ‘되돌리기 한 번’의 의미가 달랐다. 이 선택이 기존 [피드백 A~D](feedback.ko.md)에 미치는 영향만 갱신하고 나머지 쟁점은 다음 회차로 이어 간다.
