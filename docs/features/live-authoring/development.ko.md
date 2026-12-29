# Everlight Live Runtime · 단계별 개발 계획

**03 이후 예제 변경** · 실제 관람에는 [EMBER 모터사이클](../../guides/tools/live-runtime.ko.md#ember)을 추가했다. 아래 TALUS 수치와 절차는 기존 인수 시험과 04의 고정 입력으로 유지한다. [실기 결과](implementation.ko.md#results)를 함께 본다.

[기획안](proposal.ko.md) · [02 통합 설계](contract.ko.md) · [기존 엔진 활용](#reuse) · [P0~P5](#phases) · [LR01~12](#runtime-checks) · [LC01~15](#acceptance) · [측정](#measure) · [재현](#baseline) · [모드별 요청](prompt.ko.md)

**한 세션에 CLI로 여러 번 변경을 보내고 에디터와 게임에서 같은 결과를 확인한다.** 명시적으로 남긴 선언은 새 실행에서 다시 편집할 수 있어야 한다. 첫 공개 데모인 [Live Canvas](proposal.ko.md#canvas)에서는 전체 화면으로 조립을 보며 기존 Codex 대화로만 방향을 조정한다.

2026-12-29 · [사용자 결정](../../records/history.ko.md#everlight-live-runtime)과 [기존 분석](analysis.ko.md)을 반영했다. [02 통합 설계](contract.ko.md)에서 P0~P5의 지원 범위와 실패·복구·판정 기준을 정했다. [03 통합 구현과 시험 결과](implementation.ko.md)를 확인하고 [남은 항목](progress.ko.md#resume)부터 이어 간다.

**공통 프로토콜은 JSON-RPC 2.0이다.** [HTTP, WebSocket, Unix Socket, stdio](contract.ko.md#adapters)를 교체해도 메서드·선언·권한·변경 이력은 같은 소유자가 관리한다. [전송 시험](contract.ko.md#transport-tests)은 기존 27개 인수 시험에 포함한다.

## 1. 작업의 단위

| 피처 전체의 모드 | 다음 단계로 넘어갈 근거 |
| --- | --- |
| [01 Ultra · 분석](prompt.ko.md#analysis) | [기존 Canvas 조사](analysis.ko.md)와 [런타임 보충 근거](analysis.ko.md#runtime)에서 현재 동작과 단절을 재현한다. 범위가 달라진 부분만 보충한다. |
| [02 Max · 통합 설계](contract.ko.md) | [실행 경계와 지원 범위](contract.ko.md#boundary), [복구](contract.ko.md#delivery), [시험별 파일](contract.ko.md#matrix)과 [목표](contract.ko.md#measure)를 정했다. |
| [03 Ultra · 통합 구현](prompt.ko.md#implementation) | 한 요청으로 남은 모든 페이즈를 구현한다. 각 구간에서 시험한 뒤 다음 구현으로 이어 간다. `implementation.ko.md`에 공개 사용법·진단·시험·비교 기준을 남긴다. |
| [04 Persistent · 측정과 개선](prompt.ko.md#performance) | `measurements.ko.md`에 명령 처리와 실제 표시 비용, 기준과 후보의 원자료·품질·채택 이유, 누적 한도와 중단 판정을 남긴다. |
| [05 Ultra · 최종 교차 검증](prompt.ko.md#verification) | `final.ko.md`에 다른 시험자의 새 세션·입력, 두 호스트의 동일성, 코드 내보내기, 외부 대화와 첫 관람의 결과를 남긴다. |

[진행 기록](progress.ko.md)에 실행 판본·환경, 구간별 통과·미달·미실행·해당 없음, 최초 차이와 재개 지점, 04 누적 한도를 남긴다. 기존 LC 번호는 유지한다. 이전 분석의 P0~P4를 새 순서에 대응시킬 때는 시험 ID를 기준으로 삼는다.

<a id="reuse"></a>
## 2. 기존 엔진에 맡길 일

### 소유자와 적용 시점

| 이미 있는 경로 | 재사용할 동작 | 연결에 필요한 일 |
| --- | --- | --- |
| [CLI](../../../packages/cli/src/live-world.ts) · [로컬 호스트](../../../examples/multi-world-runtime/serve.mjs) · [에디터 클라이언트](../../../packages/editor/src/live-world/client.ts) | 세션 주소와 권한, 표준 입력 JSON, 요청 번호, 소유자 전달과 최근 관측 결과 | 연결 선택과 공통 RPC 처리를 나눈다. CLI와 에디터가 다른 경로에서도 같은 세대의 결과를 읽는다. |
| [기존 MCP 서버](../../../scripts/runtime-mcp.mjs) · [파이프 시험](../../../tests/interface-mcp.test.mjs) | 자식 프로세스와의 줄 단위 입출력과 쓰기 대기 | Live stdio와 Unix Socket에 한 줄 구분기를 공유한다. 기존 MCP의 초기화·도구·종료 규칙은 독립적으로 유지한다. |
| [runtime.manage](../../../packages/engine/src/declaration/manage.ts) · [런타임 명령](../../../packages/engine/src/declaration/tools.ts) · [변경 검증](../../../packages/engine/src/declaration/reconcile.ts) | `observe/apply/execute/query`, 도메인별 명령과 월드 세대, 일회 연산과 선언 조정의 분리 | `runtime.apply`의 현재 월드 범위를 명시한다. 원본 편집과 일회 실행에 맞는 기존 소유자를 찾고 한 번만 호출한다. |
| [게임 선언과 실행](../../../packages/engine/src/composition/simulation.ts) · [구조 변경](../../../packages/engine/src/composition/structure.ts) · [함수 시험](../../../tests/composition-game-functions.test.ts) | `functions`, 이름 기반 `invoke`, `compileGame`, `Simulation.edit`의 부분 갱신과 재연결, `structuralWork()` | 기존 지원 변경을 먼저 분기한다. 함수 교체는 호환성을 확인하고 [틱 사이의 안정된 경계](contract.ko.md#rebind)에서만 확정한다. |
| [에디터](../../../packages/editor/src/model/editor.ts) · [원본 입출력](../../../packages/engine/src/authoring.ts) | 일반 편집과 이력, `declarationWriter/Reader`, 형식별 오류 위치 | 파일 재적재로 편집 이력을 지우지 않는다. 내보낸 원본과 실행 체크포인트를 독립적으로 검증한다. |
| [공개 Operation](../../../packages/engine/src/operation/index.ts) · [함수 데이터](../../../packages/engine/src/composition/functional.ts) · [컬렉션](../../../packages/engine/src/operation/collection.ts) | `lambda`, `partial`, `invoke`, `pipe`, 필드·컬렉션 변환과 `compile`로 선언을 조합한다. | 입력·단위·읽기 대상을 유지한다. 계산을 다시 연산에 넣고 원형을 여러 위치에 연결한다. 편집 주소와 원본 관계를 남긴다. |
| [모델 작성](../../../packages/engine/src/modeling/project-source.ts) · [문서](../../../packages/engine/src/modeling/project-document.ts) · [계획](../../../packages/engine/src/modeling/project-plan.ts) | `readModelProject → compileModelProject → openModelProject`, `propose → stage → complete`, `stageSource`, `undo/redo`, `packModelProject` | 같은 문서에 값과 구조를 제안한다. 새 모듈과 참조는 일괄 검증한다. 값 변경은 재사용 범위를 측정하고 구조 변경은 재컴파일 비용을 분리한다. |
| [Execution](../../../packages/engine/src/modeling/editing-plan.ts) · [표시 확인](../../../packages/engine/src/modeling/publication-channel.ts) · [차량 출력](../../../examples/procedural-modeling/pickup/live.ts) | 편집 시계와 작업 티켓, `present`와 장치 확인, 출력 무효화와 자원 반납 | 보이는 판과 외부 응답을 잇는다. 기존 카메라와 환경을 살리고 관람 경로에서 편집 입력 구독을 분리한다. |
| [UI 작성](../../../packages/engine/src/ui/authoring.ts) · [위젯 문서](../../../packages/editor/src/panels/widget-document.ts) · [계기판](../../../examples/interface-v3/publish.ts) | `ui.group/use/input`, `editDocument`의 제안·사전 준비·이력, `ui.compile`, `pack/restore` | 같은 요청 추적과 확인 경계를 재사용한다. UI의 원본은 `Definition`이다. 뷰 준비 성공과 실제 표시를 따로 기록한다. |

**공통 책임**은 실행과 문서의 주소·세대, 허용한 동작, 요청의 처리 여부, 관측과 종료다. 한 호스트 안에도 여러 월드나 문서가 있을 수 있다. 실제 변경은 상태·참조·단위와 부수 효과를 아는 기존 소유자가 처리한다. 월드가 없는 에디터 문서, 렌더러가 없는 게임, TALUS가 없는 UI에서 각각 동작해야 한다.

**[02의 연결 계약](contract.ko.md#protocol)**은 기존 `live-world`의 의미를 유지하고 `live` 리소스를 추가한다. `list / observe / query`로 대상을 찾고 `apply / execute / export`로 편집·실행·저장을 구분한다. 공통 호출부는 기존 소유자의 선언과 연산에 위임한다.

| 목적 | 현행 경로 | 03에서 연결할 범위 |
| --- | --- | --- |
| 읽기 | `observe`로 현재 판, `query`로 실행 정보 조회 | 선언의 편집 주소, 실제 값과 발생 시점, 읽기 허용 범위 |
| 바꾸기 | `apply`로 월드 설정, `execute`나 `post`로 한 번의 동작 | 선택된 변경 묶음과 기준 판, 작업 ID, 처리 시점, 성공·거절·진행 중의 구분 |
| 따라가기 | 호스트의 관측 결과와 에디터 구독 | 관측이 끊겼을 때 현재 값부터 다시 읽는다. 중간 화면을 생략해도 요청 결과와 실행 사건을 유실하지 않는다. |
| 남기기 | 게임 선언 JSON·YAML, 모델과 위젯 전달본, 지원되는 실행의 `snapshot` | 저장할 원본 범위·기준 파일, 복원 가능한 상태, 내보낸 코드의 재실행과 독립성 |

한 대상에 대한 변경 묶음을 원자적 검증의 범위로 한다. 서로 다른 게임·문서·저장소를 한 번에 롤백할 수 있다고 가정하지 않는다. 입력 처리 전 거절과 확정 뒤 출력·저장 실패를 구분한다. 확정 후 실패 시 실제 편집을 다시 수행하지 않고 실패한 단계만 복구한다.

<a id="functions"></a>
### 게임 · 이름과 호출을 남기는 합성

[함수 선언 시험](../../../tests/composition-game-functions.test.ts)을 줄인 독립 검산이다. `scaled`의 호출자를 `critical`에 남기고, 한 번 묶은 배율이 공격과 파생값에 함께 쓰이도록 한다. 다음 명령은 서로 독립적인 초기 실행 두 개를 비교한다. **LR07의 실행 중 함수 교체는 별도 인수 조건이다.**

```sh
node --input-type=module --import tsx <<'JS'
import assert from 'node:assert/strict'
import { game, functions, lambda, partial, invoke, multiply, entity, component,
  derive, ref, when, event, increment, payload, compileGame, compareGames
} from 'everlight-engine/composition'
import { declarationWriter, declarationReader } from 'everlight-engine/authoring'

const scaled = lambda(['amount','rate'], ({amount, rate}) => multiply(amount, rate))
const critical = partial(lambda(['rate','amount'],
  ({rate, amount}) => invoke('scaled', amount, rate)), 2)
const source = game(functions({scaled, critical}), entity('Hero',
  component('hp', 100), derive('power', invoke('critical', ref('hp'))),
  when(event('hit'), increment('hp', multiply(-1, invoke('critical', payload()))))))
const original = compileGame(source)
for (const format of ['json', 'yaml']) {
  const saved = declarationWriter(format)(original.ir)
  assert.ok(saved.ok)
  const restored = declarationReader(compileGame)[format](saved.value)
  assert.deepEqual(restored.ir, original.ir)
  assert.ok(compareGames(original, restored).equal)
  const changed = structuredClone(restored.ir)
  changed.functions.critical.bound.rate = 3
  for (const plan of [restored, compileGame(changed)]) {
    const run = plan.create()
    const rate = plan.ir.functions.critical.bound.rate
    run.send('hit', 10)
    const hp = run.read(ref('Hero', 'hp'))
    assert.equal(hp, 100 - 10 * rate)
    assert.equal(run.read(ref('Hero', 'power')), hp * rate)
    console.log(format, rate, hp, hp * rate)
  }
}
JS
```

2026-12-29에 Node.js 24.18.0에서 두 형식 모두 `2 80 160`과 `3 70 210`을 출력했다. 원본의 함수 정의와 호출이 복원됐고 다시 컴파일한 게임이 동등했다. `invoke('scaled', …)`처럼 이름을 명시하면 호출을 유지할 수 있다. 함수를 값으로 직접 적용해 이미 펼쳐진 식에서 원래 함수 이름을 추측하지 않는다. [02 실험](contract.ko.md#evidence)은 두 호출 위치와 본문 교체의 재컴파일, 다른 계획에서 스냅샷 복원 거절도 확인했다.

<a id="operation"></a>
### 모델 · 같은 관계를 공개 함수로 검산하기

끝에서 얼마나 떨어질지만 먼저 정하고, 실제 기준점은 현재 선언에서 읽는다. 아래는 저장소 루트에서 그대로 실행한 독립 계산이다. 차량의 형상은 [TALUS 원본](../../../examples/procedural-modeling/pickup/talus/design.json)의 치수 함수와 [실험의 실제 배치](talus.probe.mts)를 통해 별도로 얻는다. 이 검산을 제품용 두 번째 배치 계산기로 넣지 않는다.

```sh
node --import tsx --input-type=module <<'JS'
import assert from 'node:assert/strict'
import { z } from 'zod'
import { lambda, partial, invoke, math, inputs, list, compile, execute } from 'everlight-engine/operation'
function ok(result) {
  if (!result.ok) throw Error(JSON.stringify(result.error))
  return result.value
}
const schema = { start: z.number(), length: z.number() }
const { start, length } = inputs(schema)
const offset = lambda(['delta', 'anchor'], ({ delta, anchor }) => math.add(anchor, delta))
const front = partial(offset, 460)
const rear = partial(offset, -240)
const end = math.add(start, length)
const positions = list(invoke(front, start), invoke(rear, end))
const plan = ok(compile(positions, { inputs: schema }))
for (const [length, expected] of [[2080, 2880], [1780, 2580], [1830, 2630], [1580, 2380]]) {
  const result = ok(execute(plan, { inputs: { start: 1040, length } }))
  assert.deepEqual(result, [1500, expected])
  console.log(length, result)
}
JS
```

네 입력 모두 앞쪽은 1,500이고 뒤쪽은 순서대로 2,880, 2,580, 2,630, 2,380이다. 한 계획에서 입력을 바꿔 계산했다. `partial`로 만든 거리 규칙을 데이터로 보존하고, `invoke`의 결과를 다시 `list`로 합성했다.

구조가 바뀌어도 게임의 [부분 갱신 시험](../../../tests/composition-function-edits.test.ts)처럼 기존 경로가 처리할 수 있는지 먼저 확인한다. 모델의 `stageSource`와 게임의 `Simulation.edit`은 재사용 범위가 다르다. 새 기본 연산을 제안하려면 [헌법](../../../rules/constitution/README.md)에 따라 가장 작은 실패 선언, 시도한 기존 조합과 다른 도메인에서도 재사용할 이유를 남긴다.

<a id="phases"></a>
## 3. P0~P5 구현 순서

[소유 파일과 시험 연결표](contract.ko.md#matrix)를 따라 이 순서로 진행한다. [공통 계약](contract.ko.md#protocol) → [월드와 게임 입력](contract.ko.md#game) → [함수 변경](contract.ko.md#rebind) → [열린 문서](contract.ko.md#document) → [관람](contract.ko.md#canvas) → [내보내기와 독립 실행](contract.ko.md#export)을 한 통합본에서 검증한다.

| 구간 | 선행 조건 | 구간을 마칠 때 실행할 시험 |
| --- | --- | --- |
| P0 · 공통 RPC와 전송 어댑터 4종 | [02의 연결 계약](contract.ko.md#protocol) | LR01~03 |
| P1 · 게임 상태와 선언 변경 | P0의 대상·권한·결과 조회 | LR04~06 |
| P2 · 함수 합성과 실행 중 교체 | P1의 적용 시점과 상태 관측 | LR07~08 |
| P3 · 열린 에디터 문서와 UI | P0의 공통 호출, P2의 원본 추적 | LR09, LC01~03, LC13~14 |
| P4 · Live Canvas | P3의 문서와 출력 | LC04~10 |
| P5 · 내보내기·복구·전체 통합 | P1~P4에서 검증한 실행과 원본 | LR10~12, LC11~12, LC15, 전체 회귀 |

### P0 · 공통 처리기에 네 어댑터를 연결한다

1. [현재 월드 명령](../../../packages/cli/guides/live-world.ko.md)과 [기존 명령 장부](../../../packages/engine/src/hosting/ledger.ts)의 기준 동작을 보존한다. 세션 소유자와 접속점의 수명을 분리하고 메서드·스키마·권한·효과를 한 표에 선언한다. 공통 처리기 하나가 JSON-RPC 2.0 단건·배치·알림과 오류를 해석한다.
2. 기존 루프백 중계에서 HTTP와 WebSocket을 연결한다. Unix Socket·stdio는 UTF-8 JSON 한 줄을 한 메시지로 읽는 코드를 공유한다. 네 종류를 각각 단독으로 열고, 같은 호스트에 동시에 등록한다. HTTP는 구독할 때만 SSE를 열고 나머지는 같은 연결로 `live.changed`를 보낸다.
3. [호스트의 `--listen`과 CLI의 `--transport`](contract.ko.md#adapters)를 연결한다. 단건 입력은 `params`, `batch live`는 요청 배열이다. stdio에서 `--file -`와 RPC 파이프를 분리하고 지원하지 않는 경로는 명시적으로 거절한다. 기존 `live-world`와 `everlight-mcp`의 사용법을 유지한다.
4. `tests/live-runtime/transports.mjs`로 같은 의미의 요청에 같은 판정이 나오는지 확인한다. 특히 [16조합](contract.ko.md#transport-tests)에서 RPC `id`를 바꿔도 같은 `changeId`가 편집을 한 번만 일으키는지 확인한다. 권한·세대·입력 오류, 기준 충돌과 결과 만료를 함께 검사한다.


### P1 · 게임 상태와 선언을 따로 바꾼다

- 한 경로에서 시험용 체력을 75로 맞추고 다른 경로에서 피해 10을 보낸다. 응답 유실 후 제3의 경로에서 다시 읽어도 체력 65, 피해 1건, 초기 선언 100이다.

- 같은 월드를 CLI와 에디터에서 연다. 화면 없는 실행에서도 같은 순서를 반복한다. 첫 범위는 [상태·시계 설정 패치](../../../packages/engine/src/declaration/schema.ts)와 게임이 허용한 상태 변경이다. 일회 사건은 `post/execute`를 쓴다. 수치 편집은 노출된 도메인 연산과 조건 검사를 거친다.
- 현재 체력 한 건을 조정하는 시험용 요청과 피해 사건의 결과를 구분한다. 전자는 허용된 상태만 수정하고 후자는 규칙과 효과를 실행한다. 둘 다 초기 체력 선언을 바꾸지 않는다. 임의 엔티티·메모리 경로에 대한 쓰기는 열지 않는다.
- 가상 시계와 실제 게임에서 어떤 틱부터 적용했는지 기록한다. 대기 입력과 이미 소비한 사건을 보존하고, 조회·관찰·재시도는 새 게임 효과를 일으키지 않는다. 다른 실행의 시드와 저장 슬롯은 격리한다.

### P2 · 진행 중인 게임에서 합성한 규칙을 바꾼다

- HTTP로 `critical`을 바꾸고 Unix Socket으로 결과를 조회한다. WebSocket과 stdio에서도 같은 80/240을 관찰한다. 본문 변경 시험에서는 전송 역할을 바꾼다. 경로와 무관하게 두 번째 피격 후 50/150이 되어야 한다.

- [공개 함수 예제](#functions)의 `critical`을 기준으로 한정된 첫 교체 범위를 구현한다. 같은 타입의 부분 적용 인수 변경과 함수 본문 교체를 모두 시험한다. 이름과 호출자, 인수·결과 형식, 읽기·쓰기와 외부 효과를 검증한다.
- `replaceFunction`을 `Simulation.edit`의 구조 변경과 합성한다. 같은 원본의 두 호출 위치와 호환성을 검사하고 기존 재연결 경로로 후보를 준비한다. 현재값·시간·난수·대기 입력을 안정된 키로 이관한 뒤 파생값만 다시 계산한다. 초기화·입력 재생·스냅샷 지문 변경으로 상태를 맞추지 않는다.
- 일치하지 않는 상태 구조, 누락·순환 참조와 지원하지 않는 교체는 적용 전에 거절한다. 재시작이 필요하면 이유와 보존 가능한 범위를 표시한다. 선언을 되돌리면 **다음** 사건의 규칙이 돌아온다. 과거의 체력까지 되돌리려면 별도의 실행 복원이 필요하다.

### P3 · 에디터의 같은 원본을 여러 경로에서 편집한다

- 웹 에디터는 HTTP·WebSocket, 로컬 도구는 Unix Socket·stdio로 같은 모델과 UI를 관찰한다. 커서를 들고 전환해 늦은 이전 응답을 거르고 새 구독에서 최신 판을 확인한다. 브라우저 번들에 Node의 소켓·파일 의존성을 넣지 않는다.

- 일반 화면과 외부 제안이 같은 문서의 검증·확정·이력을 통과하게 한다. 편집 필드, 내보내기 원본과 다음 화면 요청이 같은 결과를 읽어야 한다. [깊이 편집 후 원래 길이가 돌아간 반례](analysis.ko.md#display)를 회귀로 고정한다.
- 모델 치수는 기존 `propose → stage → complete`를 먼저 쓴다. 구조 변경은 기존 `stageSource`와 [모듈 편집](../../../examples/procedural-modeling/pickup/project-edits.ts)을 바탕으로 새 경로 추가·삭제, 잠금표와 참조를 함께 검증한다. 일반 편집기의 트리에서 새 그룹과 원본 호출을 찾을 수 있게 한다.
- UI 비교 대상은 `editDocument`로 바꾸고 외부 선택값은 기존 뷰에 공급한다. 준비 중 실패, 확정 직후 실패, 반환 뒤 비동기 출력 실패를 구별한다. 원본판이 같은 40과 60을 구독자가 모두 구별할 수 있어야 한다. 모델 도메인을 열지 않은 채 재접속과 복원을 반복한다.

### P4 · Live Canvas에서 만들면서 의견을 받는다

- 관람 화면은 그대로 둔 채 외부 제작자가 길이 편집과 가로대 추가 사이에 접속 경로를 바꾼다. 문서·카메라·조명과 입력이 보존되고 관람자가 연결을 조작할 일이 없어야 한다.

- [기존 에디터의 TALUS](../../../packages/editor/src/main.tsx)와 동일한 원본을 쓴다. 관람 화면에서 조절기와 입력 구독을 제외한다. 처음에는 바닥과 배경만 준비하고 [스키마](../../../packages/engine/src/modeling/project-schema.ts)가 허용하는 첫 조합부터 실제 그룹을 늘린다. 완성된 차량의 가시성을 순서대로 토글하지 않는다.
- **가장 어려운 구간부터** [측면 구도](../../../examples/procedural-modeling/pickup/studio.ts)에서 긴 적재함 → 마감 중 사용자 개입 → 단축 → 가로대를 WebGPU와 WebGL 2로 확인한다. 앞 차축과 카메라는 고정한다. 확대와 자동 정렬로 차이를 가리지 않는다. 이어서 첫 조합부터 한 작업으로 검증한다.
- 에이전트가 짧고 유효한 변경을 보낸다. “30cm 줄여 줘”는 그때의 원본을 읽어 300 mm를 한 번 빼고, “앞은 그대로”는 차축·캐빈의 계산 결과로 검사한다. [기존 후보 검사](verification/01/preserve.probe.mts)를 쓴다. 일반 대화가 진행 중인 작업을 취소하지 않는다. 명시적 작업 정지, 게임 일시정지와 문서 취소는 각각 구분한다.
- 호스트가 관람 시작 전에 전체 화면을 준비한다. [기존 큐](../../../examples/procedural-modeling/pickup/queue.ts)로 최신 유효 결과를 따라가고, 가려진 창과 포커스만 잃은 창을 구분한다. 이전 장치 응답을 새 출력의 확인으로 세지 않는다. 출력만 다시 열어도 문서와 게임은 유지한다.

### P5 · 남길 변경을 내보내고 독립 실행한다

- 저장 요청의 응답을 끊고 다른 경로에서 영수증을 확인한다. 같은 출력 슬롯의 쓰기 1회와 접속 정보 미포함을 확인한다. EOF·연결 종료·어댑터 해제·소유자 종료를 따로 재현하고 다른 대상과 기존 도구의 회귀를 실행한다.

- 게임은 함수·정의·호출이 남은 JSON과 YAML, 모델과 UI는 각 도메인의 전달본으로 저장한다. 첫 코드 출력은 선택한 게임 선언을 공개 로더로 읽어 실행하는 [TypeScript 모듈](contract.ko.md#export)로 한다. 형식과 실제 지원 범위를 응답에 넣는다. 기존 사용자 파일의 주석·서식과 관계없는 모듈을 보존한다.
- 선택한 선언과 의존성만 내보낸다. 저장 권한, 파일 기준판과 쓰기 실패를 검사한다. 여러 파일의 조건부 교체가 불가능하면 기존 원본을 보존하고 명시적으로 단일 전달본을 내보낸다. 저장 대상이 달라지면 원래 경로에 저장됐다고 보고하지 않는다.
- 원래 호스트를 닫고 새 프로세스에서 다시 연다. 코드와 선언, 체크포인트를 따로 실행해 초기 상태와 이어 할 상태를 구별한다. CLI·편집기·게임·Live Canvas·UI를 함께 실행한 뒤 한 대상씩 닫아 격리와 자원 반납을 확인한다. 실제 사용법, 오류 해결, 유지할 기존 CLI와 공개 API의 가이드·색인·회귀를 마친다.

<a id="runtime-checks"></a>
## 4. 인수 시험과 독립 검산

### 공통 기술과 실행 중인 게임 · LR01~12

각 행은 구현 후의 목표다. 실제 호스트의 세션, 변경 ID, 대상과 세대, 관측한 원본판·실행 시점과 실패 단계를 남긴다. 호출자가 표시와 저장에 관심이 없으면 그 두 결과를 기다리지 않는다.

| ID | 입력과 절차 | 독립 판정 |
| --- | --- | --- |
| LR01 | 같은 세션에 서로 다른 CLI 프로세스로 조회 → 표준 입력 패치 → 재조회 → 두 번째 패치를 보낸다. 에디터로 관찰하고 같은 JSON-RPC 단건과 배치를 HTTP·WebSocket·Unix Socket·stdio에서 각각 단독 및 동시 연결로 보낸다. | 분할·합쳐진 데이터에서 메시지 손실 0건, 역순 응답도 `id`로 연결한다. 최초 프로세스가 종료된 뒤에도 같은 소유자의 변경이 보인다. 에디터를 닫아도 게임이 살아 있고 프로젝트 원본 쓰기는 0회다. |
| LR02 | 이름이 같은 두 대상, 닫힌 세대, 읽기 전용, 플레이 전용, 편집 전용 권한으로 각각 범위 밖의 요청을 보낸다. 소켓 경로 충돌·파이프 누락·잘린 메시지와 크기 초과, 정상·오류·알림 혼합 배치, 알림만 있는 배치와 빈 배열을 시험한다. | 잘못된 대상·권한은 호출 전에 거절한다. 플레이 권한으로 선언 편집, 편집 권한으로 파일 쓰기가 되지 않는다. 혼합 배치의 정상 요청은 성공하고 알림의 응답은 0개다. 빈 배열은 오류 한 건이다. 자동 경로 변경과 허용 대상 외 변경 0건이다. |
| LR03 | 최초 요청과 재시도의 [전송 16조합](contract.ko.md#transport-tests)에서 확정 응답을 유실하고 새 JSON-RPC `id`와 같은 `changeId`로 다시 요청한다. 본문이나 기준을 바꾸고 만료 후에도 재시도한다. | 같은 경로 4개와 다른 경로 12개 모두 추가 편집 0건이다. 보존된 동일 요청은 같은 결과를 반환한다. 다른 내용은 거절한다. 만료 후 결과를 판정할 수 없으면 다시 읽기 전 자동 재실행 0건이다. |
| LR04 | 월드를 한 번 정지해 피해 10을 적용하고 10틱 전진한다. 원래 실행 선언을 재적용한다. 독립 실행과 대조한다. | [기존 시험](../../../tests/multi-world-declaration-reconcile.test.ts)처럼 선언판 0에서 실제 실행만 복귀할 수 있다. 체력 90, 10틱 유지, 독립 실행은 100이다. |
| LR05 | 0판에서 정지와 30 Hz 변경을 함께 보낸다. 별도 초기 상태에서 잘못된 두 번째 경로, 주기 0, 실패하는 `test`, 오래된 기준으로 반복한다. | 정상은 1판에서 두 값이 함께 보인다. 실패하면 첫 변경까지 전부 미적용이며 시계·대기 입력·기존 원본이 유지된다. |
| LR06 | 체력 100, 회복 규칙이 없는 대상의 허용된 현재값만 75로 조정한다. 피해 10을 한 번 보내고 같은 요청을 재전송한다. | 75 → 65, 피해 처리 1건이다. 새 실행은 100이다. 선언판과 편집 이력은 늘지 않는다. 허용하지 않은 필드와 다른 대상은 변하지 않는다. |
| LR07 | 아래 표의 순서로 두 호출처가 공유하는 배율을 2 → 3으로 바꾼다. 별도 실행에서는 같은 결과가 나도록 `scaled`의 본문을 `amount × (rate + 1)`로 교체한다. | 현재 체력 보존, 파생값 즉시 갱신, 경계 이후의 사건부터 새 규칙 적용. 기존 입력의 재실행 0건이다. 배율 변경과 본문 변경은 각각 초기화한 시험으로 비교한다. |
| LR08 | 실행 중 빠진 함수, 인수 수 오류, 순환 호출, 잘못된 결과 타입, 호환되지 않는 상태 구조를 넣는다. 정상 후보 준비 중에도 다음 사건을 보낸다. | 잘못된 후보는 원본·이력·기존 실행을 보존한다. 실패 위치와 이유를 제공한다. 정상 전환 전후 대기 입력의 소비 횟수, 난수와 시간, 효과 순서가 독립 기준과 일치한다. |
| LR09 | 같은 에디터에 열린 모델과 UI, 다른 게임을 구독한다. HTTP 구독 스트림 연결 전 편집, 느린 소비자·끊긴 구독과 커서 전환을 확인한 뒤 한 문서만 닫는다. | 최신 원본·입력·실패 상태를 다시 읽을 수 있다. 화면 생략으로 게임 명령이나 문서 이력이 사라지지 않는다. 다른 대상 권한과 구독은 그대로다. |
| LR10 | 수정한 게임 선언과 선택한 의존성을 JSON·YAML 및 실행 가능한 코드로 내보낸다. 원래 호스트를 닫고 새 프로세스에서 로드한다. | `critical → scaled`와 두 호출처를 찾는다. 100에서 첫 피해 후 70이다. 다른 입력 7에서는 79다. 토큰·세션 주소·관측 이력·현재 체력 50이 초기 선언에 섞이지 않는다. |
| LR11 | 편집 원본 저장과 지원되는 게임의 상태 체크포인트를 따로 복원한다. 타 계획의 체크포인트, 파일 충돌, 쓰기 실패도 시도한다. | 원본은 초기 상태, 일치하는 체크포인트는 저장 시점에서 이어진다. 호환성 실패를 알리고 원본과 현재 실행을 지킨다. 파일 실패 뒤 재저장이 게임 효과를 다시 일으키지 않는다. |
| LR12 | 독립 게임과 에디터 연결 실행, 화면 없는 실행에서 같은 시드·순서·적용 틱으로 반복한다. 개별 전송 해제·파이프 EOF·소유자 종료 중 요청과 새 세대 재접속도 포함한다. | 상태, 사건 순서와 원본의 의미가 일치한다. 종료한 세대의 지연 응답은 새 대상에 전달되지 않는다. 대상 종료 후 잔여 파이프·소켓·구독·핸들·권한 0건이다. |

**LR07의 독립 계산**은 `피해 = 10 × 배율`, `power = 현재 체력 × 배율`이다. 체력과 출력값을 함께 읽어 함수의 두 호출처가 같은 규칙을 쓰는지 확인한다.

| 구간 | 적용 배율 | 체력 | power | 누적 피격 횟수 |
| --- | ---: | ---: | ---: | ---: |
| 시작 | 2 | 100 | 200 | 0 |
| 첫 피격 | 2 | 80 | 160 | 1 |
| 함수만 교체 | 3 | 80 | 240 | 1 |
| 두 번째 피격 | 3 | 50 | 150 | 2 |
| 교체하지 않은 대조군의 두 번째 피격 | 2 | 60 | 120 | 2 |
| 내보낸 규칙으로 새로 시작한 뒤 첫 피격 | 3 | 70 | 210 | 1 |

<a id="acceptance"></a>
### 에디터·UI와 Live Canvas · LC01~15

첫 관람 시험에서는 사용자 한 명과 에이전트 한 명이 한 작업본에서 진행한다. 다른 창과 세션은 격리 시험에 쓴다. 사용자에게 단계 번호나 수치표를 보여 주지 않는다. 아래 순서는 재현할 입력이며 제품의 고정 조립 순서가 아니다.

| ID | 시험자가 바꾸는 조건 | 판정 근거 |
| --- | --- | --- |
| LC01 | 프로젝트 A에 접속해 도구로 편집하고 같은 이름의 다른 세대 B도 연다. 읽기 전용 권한으로 편집·저장을 시도한다. | A의 열린 문서만 한 번 변한다. B·파일·다른 세션은 그대로다. 미허용 요청은 문서 호출 전에 거절된다. |
| LC02 | 응답을 유실시켜 동일 요청을 다시 보낸다. 같은 ID에 다른 내용을 넣고 종료한 세대의 응답도 보낸다. | 같은 요청의 기존 처리 결과를 찾는다. 다른 내용과 오래된 세대는 거절한다. 중복 부품·이력·저장 0건이다. |
| LC03 | 에이전트가 문서를 읽은 뒤 다른 유효한 부품을 추가한 상태에서 길이 변경을 이어 간다. | 기존 문서의 충돌 응답이 있으면 현재 원본을 다시 읽는다. 앞서 추가한 부품을 보존하면서 요청한 변경을 한 번만 적용한다. 길이를 1,780으로 변경한 뒤 일반 편집기에서 깊이를 510 → 515로 바꿔도 길이는 1,780이다. |
| LC04 | 빈 출력에서 첫 조합을 넣고 차체를 키운다. 끊긴 입력, 빠진 정의와 잘못된 단위를 보낸다. | 실제 그룹과 배치가 증가한다. 장면과 표시된 원본을 짝지을 수 있다. 무효한 변경은 정상 원본과 이력을 훼손하지 않는다. |
| LC05 | 한 화면에서 앱을 전환한다. 두 화면에서는 뷰포트가 보이는 채로 Codex에 초점을 준다. | 뷰포트 조작과 제작 도구 노출은 각각 0회다. 포커스만 잃으면 계속 표시하고 숨김에서 복귀하면 최신 유효 결과로 따라잡는다. |
| LC06 | 프레임 제출을 지연시키고 그동안 문서를 두 번 더 편집한다. 장치 손실과 출력 교체를 주입한다. | 표시 대기 없이 문서가 바뀐다. 중간 판은 건너뛸 수 있다. 복구하면 최신 결과가 표시되고 이전 장치의 응답이 새 출력의 확인으로 쓰이지 않는다. 미반납 자원 0개다. |
| LC07 | 실제 조립 중 Codex에 길이 수정을 요청한다. 기존 작업의 결과가 요청 뒤에 화면을 덮도록 시점을 겹친다. | 기존 작업은 계속된다. 다음 편집에서 수정된 길이와 이미 만들어진 부품이 함께 보인다. 후속 가로대의 기준도 새 길이와 맞는다. |
| LC08 | 표시 12판, 문서 13판에서 “적재함만 30cm 줄여 줘”라고 한다. 별도 실행에서 “여기서 멈춰” 후 “계속”을 요청한다. | 일반 피드백은 현재 작업본에서 이어 간다. 명시적으로 멈추면 진행 중이던 변경까지 마칠 수 있고 계속하라는 요청까지 새 작업을 시작하지 않는다. 이력은 유지한다. |
| LC09 | 미리 지정하지 않은 허용 길이, 1,581 mm, 캐빈까지 바꾸는 공유 함수 변경을 각각 제안한다. | 유효한 길이만 새 기준이 된다. 허용 간격이나 유지 조건을 어긴 제안은 이유와 함께 거절한다. 뒤쪽 위치는 아래 식과 일치한다. |
| LC10 | 26그룹에 가로대 두 개를 한 번에 추가하고 외부 대화로 취소·재적용한다. | 26 → 27 → 26 → 27그룹이다. 두 배치가 원형 하나를 공유한다. 마감과 새 길이가 유지되고 취소 시 바로 전 원본과 일치한다. |
| LC11 | 기존 파일 편집과 새 모듈 추가·제거를 각각 실행한다. 잠금표 누락, 참조 순환, 파일 경로 이탈, 파일 변경 충돌과 쓰기 중 실패를 주입한다. | 검증 실패로 일부만 반영되는 경우 0건이다. 저장 실패 시 작업본과 디스크의 차이를 복구할 수 있다. 원래 파일과 관계없는 주석·모듈을 보존한다. |
| LC12 | 저장·종료·재개방한 뒤 1,580 mm로 다시 바꾼다. 같은 원본을 새 문서에서 전체 평가한다. | 아래 좌표, 배치와 형상, 원형 관계, 원본의 의미가 일치한다. 일반 편집 화면에서 가로대 원본을 찾는다. 저장물에 작업 권한·연결 정보가 없다. |
| LC13 | UI 계기판에서 비교 입력을 바꾸고 값만 갱신한 뒤 원본 편집을 취소·재적용한다. | 아래 UI 기대값과 실제 출력이 일치한다. 값 갱신이 원본 편집 이력을 만들지 않는다. 모델링 없이 동일한 외부 연결이 동작한다. |
| LC14 | UI 뷰 준비 실패와 확정 후 표시 실패를 각각 유도한다. 중지·지연 응답·재접속·저장 복원을 두 도메인에서 반복한다. | 준비 실패는 원본을 보존한다. 확정 후 실패는 미표시로 남는다. 같은 요청 정책과 복구 절차로 성공하고 불필요한 게임 명령은 0건이다. |
| LC15 | 첫 관람자가 실제 Codex 대화로 자신이 고른 시점에 개입한다. 제목·해설·검사 표시 없이 한 작업을 무음·정속으로 관찰한다. | 무엇이 바뀌었는지, 무엇이 그대로인지, 이후 부품에 어떤 영향이 남았는지 본인의 말로 기록한다. 대화 문구나 로그를 보여 줘야만 구별하면 미달이다. |

### TALUS 검산표

[기본 파일](../../../examples/procedural-modeling/pickup/talus/project.yaml)의 다른 값은 유지하고 `bedLength`만 2,080으로 시작한다. 캐빈까지 바뀌는 장축 프리셋은 쓰지 않는다. 길이 `L`은 1,450~2,130 mm 범위에서 10 mm 간격이다. 시작 Z는 1,040, 끝은 `1,040 + L`, 뒤 바퀴 중심은 `L + 170`이다. 앞 차축 Z는 −1,650, 캐빈 길이는 2,210, 캐빈 뒤쪽 기준점은 960을 유지한다.

| 독립적으로 확인할 상태 | 그룹 / 배치 | 길이 L | 뒤 바퀴 Z | 앞 / 뒤 가로대 Z |
| --- | ---: | ---: | ---: | ---: |
| 차대 → 캐빈 → 적재함 | 5 / 67 → 11 / 104 → 16 / 122 | 2,080 | 2,250 | 없음 |
| 대화 후 길이 변경 | 16 / 122 | 1,780 | 1,950 | 없음 |
| 마감 | 26 / 198 | 1,780 | 1,950 | 없음 |
| 가로대 추가 | 27 / 200 | 1,780 | 1,950 | 1,500 / 2,580 |
| 다른 입력 예시 | 27 / 200 | 1,830 | 2,000 | 1,500 / 2,630 |
| 재개방 후 길이 변경 | 27 / 200 | 1,580 | 1,750 | 1,500 / 2,380 |

첫 데모에서 길이를 하나만 바꿔 전후를 비교한다. 전체와 근접 화면에서 바퀴·휠하우스 정렬, 테일게이트, 가로대의 접촉·관통, 그림자와 반사를 확인한다. 식과 좌표만으로 조형 품질을 통과시키지 않는다. 다른 시험에서는 시험자가 표에 없는 허용값을 고른다. 표시 판과 연결된 변환을 mm로 환산해 반올림한 뒤 식과 대조하고, 별도 전체 평가와도 비교한다.

### UI 검산표

`pinned=75`, `current=10`, `selected=40`에서 시작한다. 세 계기의 표시값은 `[75,75,10]`이다. `body.children.comparison.inputs.b`를 키로 찾아 `ui.input('selected')`로 연결하면 `[75,75,40]`, 선택값만 60으로 바꾸면 `[75,75,60]`이다. 연결 편집을 취소하면 `[75,75,10]`, 다시 적용하면 `[75,75,60]`으로 돌아온다. 저장본을 재개방할 때는 같은 외부 입력을 별도로 공급한다. [기존 시험](../../../tests/v3-public-review.test.ts)은 전달본에서 40 → 60을 확인한다. Live Runtime의 UI 시험은 열린 문서의 연결 변경과 출력 확인까지 추적한다.

<a id="measure"></a>
## 5. 04 Persistent 측정과 종료 조건

[02에서 고정한 측정 조건](contract.ko.md#measure)은 Apple M1 Max 32 GiB, macOS 26.2(25C56) arm64, Node.js 24.18.0, Chrome 159.0.8154.113, 60 Hz다. 전원을 연결하고 다른 GPU 작업이 없는 상태에서 같은 빌드·어댑터·브라우저 설정을 쓴다. 각 시계에서 직접 잰 구간을 요청 ID로 잇고 동기화하지 않은 시각을 빼지 않는다. 아래 수치는 04의 합격 목표다.

- **04A 공통 기준.** 03 통합본의 단발 CLI는 HTTP, 에디터 연결은 WebSocket으로 고정한다. 같은 장치와 기존 입력을 유지한다. LR06의 회복 없는 대상과 시드 71로 60 Hz 게임을 새 세션 6회 연다. 매회 독립 빌드 CLI 호출로 체력을 99부터 70까지 1씩 내리는 30건을 보낸다. 전후 조회와 변경 ID로 한 번씩 처리됐는지 확인한다. LR07은 같은 시드로 배율 변경과 본문 변경을 각각 새 실행 6회에서 한 번씩 적용한다. LR12는 구독·종료 비용과 미반납 자원을 기록한다.
- **04A 전송 비교.** [전송별 비용](contract.ko.md#measure)을 구분하기 위해 HTTP·WebSocket·Unix Socket·stdio에서 각각 연결 유지 클라이언트로 같은 LR06 입력을 6회 × 30건씩 총 720건 추가 실행한다. 기존 단발 180건과 합산하지 않는다. 연결·인증, 한 메시지 수신 완료부터 적용까지, 호출자 왕복, 종료 시간을 따로 기록한다. 모든 실행에서 호스트 p95 ≤ 50 ms와 누락·중복·미반납 0건을 요구한다. CLI 시작 비용은 단발 시험에서만 판정한다.
- **게임 측정.** 단발 CLI의 각 실행에서 LR06의 완전한 요청 수신 → 실제 적용까지 호스트 p95 ≤ 50 ms, 프로세스를 띄우기 직전 → 최종 응답까지 CLI p95 ≤ 500 ms다. LR07은 수신 → 두 호출처의 동시 확정까지 12건 각각 ≤ 250 ms다. 큐 대기와 검증을 포함하고 실제 틱을 기록한다. 화면 없는 실행에는 그래픽 시간을 요구하지 않는다.
- **04A Live Canvas 기준.** TALUS 시드 42, 1920×1080 원본 출력·`shots.side` 측면 카메라·조명·상세 품질에서 WebGPU와 WebGL 2를 각각 새 세션 6회씩 실행한다. 장치 준비 시간을 따로 기록한다. 각 실행에서 5 → 11 → 16그룹, 2,070부터 1,780까지 10 mm씩 내린 상세 변경 30건, 마감 26 → 가로대 27그룹을 보낸다. 지연을 분리해 재는 시험에서만 측정기가 직전 표시를 확인한 다음 입력을 넣는다. 별도로 LC06~08은 대기 없이 연속 입력과 실제 대화로 검증한다.
- **화면 측정.** 호스트가 완전한 요청을 받은 순간부터 같은 판의 장치 확인과 보이는 출력의 다음 표시 기회를 모두 확인한 통지가 같은 호스트에 도착할 때까지 잰다. 검증·대기·계산·제출 시간을 포함한다. 화면 녹화와 출력 기록을 대조한다. 장치 확인만으로 사람이 실제로 본 시각을 단정하지 않는다. 별도로 실제 대화의 첫 지시 → 첫 형상, 개입 → 새 지시 접수 → 수정 결과 → 후속 부품까지의 시간을 남긴다.
- **완료.** 단발 6회와 어댑터별 연결 유지 6회, 함수 전환 12건에서 각각 위 목표를 충족해야 한다. 또한 각 API의 6회 모두에서 값 변경 30건의 실행별 p95(오름차순 29번째) ≤ 250 ms, 첫 조합을 포함한 각 구조 변경 ≤ 1,000 ms다. 분리 측정 표본 누락·중복 편집·최종 결과 오류·자원 누수는 각 0건이다. 실사용에서는 중간 결과의 교체를 허용한다. LR01~12와 LC01~15, 실제 외부 피드백, 전체 화면과 상세 품질을 보존한다. 중앙값·범위와 최악의 판도 남긴다. 기준이 이미 충족하면 변경 없이 종료한다.
- **04B 개선.** 미달한 원인에만 후보를 만들고 같은 조건과 입력에서 해당 경로별 6회로 비교한다. 분리 측정 표본을 빼거나 해상도·품질을 낮춰 얻은 수치는 폐기한다. 모든 조건을 충족하면 즉시 종료한다.
- **중단.** 04A·04B의 측정·수정·검증·기록을 합쳐 **후보 최대 3개 또는 총 60분 중 먼저 도달한 한도**에서 멈춘다. 어댑터별로 한도를 새로 잡지 않으며 재개해도 누적한다. 한도 내 필수 증거가 부족하거나 목표에 미달하면 미완료다. 마지막으로 검증한 판, 측정 원본, 미달 항목과 재개 지점을 남긴다.

<a id="baseline"></a>
## 6. 지금 재현 가능한 기준과 최종 판정

[02 검산과 추가 회귀](progress.ko.md#design)는 기존 게임의 지원 경계와 코드 템플릿을 확인한다. [03에서 추가할 통합 명령과 소유 파일](contract.ko.md#matrix)은 해당 구현 후에 실행한다.

### 월드와 함수 선언

저장소 루트에서 Node.js 24.18.0으로 실행했다. 첫 명령의 8파일 59건과 두 번째 명령의 초기값·모델 원본 시험 2파일 11건이 통과했다. 이전 Canvas 회귀와 일부 겹쳐 그 수에는 더하지 않는다.

```sh
node --import tsx --test --test-concurrency=2 \
  packages/cli/tests/live-world.test.ts packages/editor/tests/live-world.test.ts \
  tests/multi-world-declaration-reconcile.test.ts tests/multi-world-declaration-operations.test.ts \
  tests/composition-functional.test.ts tests/composition-game-functions.test.ts \
  tests/composition-function-edits.test.ts tests/composition-processor-edits.test.ts
node --import tsx --test --test-concurrency=2 tests/composition-entity-state.test.ts tests/model-project-source.test.ts
```

[실제 CLI·소켓 통합 시험](../../../tests/multi-world-live.mjs)은 기존 빌드 `artifacts/cli/dist/everlight.mjs`와 로컬 포트가 필요하다. `node --import tsx tests/multi-world-live.mjs`로 실행한다. 게임과 에디터의 통신 상대는 시험 코드가 맡는다. [명령과 현재 결과](analysis.ko.md#runtime)를 확인한다. 브라우저·함수 교체·제품 인수 시험은 별개다.

### 모델과 UI

저장소 루트에서 실행한다. 현행 문서의 충돌 반례를 먼저 보존한다. 잘못된 요청의 기존 거절과 앞으로 지원할 정상적인 모듈 추가는 다른 입력으로 시험한다.

```sh
node --import tsx docs/features/live-authoring/talus.probe.mts
node --import tsx --test --test-concurrency=2 tests/model-project-document.test.ts examples/procedural-modeling/pickup/project-edits.test.ts examples/procedural-modeling/pickup/project-cache.test.ts tests/v3-public-review.test.ts
```

2026-12-29 · Node.js 22.16.0에서 CPU 재현과 기존 시험 22개가 통과했다. `pending user preview after late message: model.stale`은 일반 편집기의 동시 입력을 시험한 출력이다. 대화 중 화면 교체의 허용 여부와는 별개다. 위 명령은 외부 대화, 브라우저, 실기, 사용자 관찰이나 LC01~15의 통합 검증을 대신하지 않는다.

**추가로 확인한 두 가지 동작** — 아래는 위 22개와 별도로 메모리에서 실행했다. 제품의 외부 연결 없이 도메인 자체의 동작을 확인한 결과다.

- 모델링은 [실험 코드](talus.probe.mts)의 `bedBars`를 사용했다. 전체 26그룹의 문서에 길이 1,830 mm를 적용한 뒤 가로대만 추가·취소·재적용했다. 배치는 198 → 200 → 198 → 200개, 뒷바퀴 Z는 계속 2,000 mm였다. 가로대는 1,500과 2,630 mm에 놓였고 재적용한 전달본의 바이트가 처음 추가했을 때와 같았다.
- UI는 [전달본 예제](../../../examples/interface-v3/publish.ts)의 `paired`를 `editDocument`로 열고 각 원본을 `ui.compile`로 실행해 `layoutFrame`의 계기 값을 읽었다. 이미 연결된 `selected`를 `current`로 변경 → 취소 → 선택값만 갱신 → 재적용한 결과, 세 번째 값이 40 → 10 → 40 → 60 → 10이었다. 선택값 갱신 전후 문서판은 2로 같았다.

**05의 독립 판정** — 다른 시험자가 새 세션에서 게임 입력과 길이를 새로 고른다. 네 실경로의 단건·배치·알림과 재시도 16조합을 교차 재현하고, 단발 CLI와 연결 유지 측정의 p95를 분리해 계산한다. 같은 시드·틱의 원본, 사건, 체력, 파생값과 새 프로세스에서 불러온 선언·코드·체크포인트를 대조한다. 보존된 원본, 변경별 지시·요청·문서판·표시판·파일판, 원속도 화면 기록, 두 API의 측정 원자료와 회귀 결과를 대조한다. 필요한 대화 구간만 식별 정보를 가리고 연결한다. 제작자 설명, 자동 입력 재생, 실제 대화와 처음 보는 사람의 관찰은 각각 기록한다. 경험·표현 품질·엔진 기여와 재사용·동작과 성능을 따로 판정하며, 필수 검증이 빠지면 데모 완성으로 보고하지 않는다.
