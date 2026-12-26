# 멀티 월드 공개 API와 실행 규약

[예제 실행](README.md) · [공개 진입점](../../../packages/engine/src/worlds/index.ts) · [전체 예제](../../../examples/multi-world-runtime/headless.mjs) · [검증 기록](progress.ko.md)

## 한 런타임에서 두 전투를 독립적으로 진행하기

Node.js 24에서 저장소 루트의 `npm run build:core`를 먼저 실행한다. 아래 블록은 설치한 `everlight-engine`에서도 같은 공개 경로를 사용한다.

```sh
node --input-type=module <<'JS'
import assert from 'node:assert/strict'
import { at, component, entity, game, increment, ref, seconds, when } from 'everlight-engine/composition'
import { compileWorlds, deriveWorld } from 'everlight-engine/worlds'

const knight = entity('Knight', component('hp', 100),
  when(at(seconds(1)), increment('hp', -10)))
const battle = { id: 'battle', game: game(knight), clock: { hz: 60 } }
const slow = deriveWorld(battle, 'slow', { clock: { hz: 30 } })
const plan = compileWorlds({ version: 1, definitions: [battle, slow] })
const runtime = plan.create()
try {
  const a = runtime.instantiate('battle', 'A', 71)
  const b = runtime.instantiate('battle', 'B', 71)
  const hp = ref('Knight', 'hp')
  runtime.start(a)
  runtime.start(b)
  runtime.pause(a)
  assert.deepEqual(runtime.advance(1), [])
  assert.deepEqual([runtime.read(a, hp), runtime.read(b, hp)], [100, 90])
  const before = runtime.snapshot(b)
  runtime.step(a, 60)
  assert.deepEqual([runtime.read(a, hp), runtime.read(b, hp)], [90, 90])
  assert.deepEqual(runtime.snapshot(b), before)
  runtime.dispose(a)
  const next = runtime.instantiate('slow', 'A', 71)
  runtime.start(next)
  assert.throws(() => runtime.pause(a), /world.stale/)
  assert.deepEqual(runtime.advance(1), [])
  assert.equal(runtime.inspect(next).steps, 30)
  console.log(runtime.list(), plan.definition('slow').spec.origin)
} finally {
  runtime.close()
}
assert.ok(Object.values(runtime.stats()).every(n => n === 0))
JS
```

## 정의를 만들고 연결하기

`compileWorlds(source, options?)`는 TypeScript 값, JSON 또는 YAML을 읽어 얻은 데이터에 같은 검사를 적용한다. 구조 검사를 통과하면 게임, 씬, 컨텍스트와 경로를 연결하고 선언을 동결한다. `compileWorldsResult`는 예외를 잡아 `Result`로 돌려준다. 잘못된 수신 이벤트는 예를 들어 `['routes', 0, 'event']`로 진단한다. `plan.ir`에서 정규화된 선언, `plan.definition(id).source`에서 원본 위치를 읽는다.

| 선언 | 의미 |
| --- | --- |
| [WorldProject](../../schemas/worldProject.schema.json) | `version: 1`과 하나 이상의 `definitions`가 필요하다. `scenes`, `contexts`, `routes`를 선택해 넣는다. |
| `WorldDefinition` | `id`와 기존 `game` 선언이 필수다. `scenes`는 배치 이름과 씬 정의의 쌍, `assets`는 허용한 에셋 ID, `context`는 해당 월드가 고정한 값이다. |
| `deriveWorld(base, id, changes)` | `clock`과 `execution`에서 지정한 필드만 교체한다. 이전 정의는 그대로 두며 결과에 `origin.base`와 교체한 절의 이름을 남긴다. 결과를 다시 파생하거나 원본과 같이 컴파일할 수 있다. |
| `WorldRoute` | 송신 정의의 `output`과 수신 정의의 `event`를 연결한다. `target`으로 엔티티, `field`로 단일 입력 필드를 지정한다. 전송 값은 `출력 × scale + offset`으로 변환한 뒤 `min`, `max`, `integer`와 수신 스키마를 검사한다. |

`plan.create({ load, now })`로 독립 런타임을 만든다. 두 옵션은 생략할 수 있다. `load`는 뷰 자원을 빌리는 함수, `now`는 실행 예산을 재는 밀리초 단위 단조 시계다. 시뮬레이션이 진행할 시간은 호스트가 별도로 제공한다.

## 수명과 오류

| 호출 | 실행 규약 |
| --- | --- |
| `instantiate(definition, name, seed = 0)` | 전용 저장소와 컨텍스트, 배치를 준비하고 `ready` 핸들을 반환한다. 시드는 부호 없는 32비트 정수다. 실패한 준비는 등록하지 않는다. |
| `subscribe(h, fn)`, `start(h)` | 시작 전부터 출력을 구독할 수 있다. `start`만 준비 상태에서 시각 0의 본체와 배치를 한 번 진행하고 `running`으로 바꾼다. 구독 해제 함수를 돌려받는다. |
| `pause(h)`, `step(h, count = 1)`, `resume(h)` | 일시정지한 월드는 호스트가 흘려보낸 시간을 쌓지 않는다. 수동 진행은 1~1,000,000틱이며 상태를 보존한다. 수동 원천인 월드는 실행 중에도 직접 진행할 수 있다. |
| `stop(h)`, `dispose(h)` | 종료 후에도 상태를 검사한다. 해제 시 연결·구독·배치·뷰와 큐가 정리된다. `close()`는 런타임 전체를 정리하며 다시 호출해도 된다. |
| `reset(h)`, `restore(data, name, replace?)` | 후보를 검증한 뒤 교체하고 새 핸들을 반환한다. 재설정은 최초 시드와 정의로 준비한다. 복원으로 이미 사용 중인 이름을 교체하려면 현재 핸들을 넘긴다. |
| `list()`, `inspect(h)`, `entity(h, id)`, `read(h, ref)` | 핸들은 런타임에 속한다. 동명 재생성, 다른 런타임, 복사한 객체, 이전 엔티티 세대로는 조작할 수 없다. |

라이브 월드에서 `post(h, event, value = 1, target?)`는 검증된 입력을 복사해 수신 큐에 넣는다. 대상이 필요하면 `runtime.entity(h, 'Knight')`가 발급한 값을 쓴다. `connect(routeId, from, to)`로 실제 두 수명을 연결해야 전달된다. `disconnect(connection)`로 해제하며 이미 받은 요청은 수신자 소유다. 교체한 실행의 연결과 뷰는 호스트가 다시 연다. [예제 호스트](../../../examples/multi-world-runtime/cast.ts)는 명시적으로 끊었던 경로를 기억한다.

한 월드의 입력은 먼저 받은 순으로 다음 틱 시작에 소비한다. 실행 중 확정된 출력은 `start`·`advance`·`step` 호출이 끝날 때 수신 큐로 이동한다. 한 번의 호출에서 여러 틱을 따라잡아도 순환 연결은 한 번만 건넌다. 큐 한도 `capacity`는 기본 256, 최대 65,536건이다. 수신 거절은 해당 명령을 소비하고 뒤 입력을 처리한다. 송신 이후 전달 실패는 `diagnostics()`에 발신·수신 세대와 `delivered: false`로 남긴다.

입력 거절, 실행 실패와 확정 후 관찰자 오류를 구분한다. 처리할 수 없는 실행 오류는 해당 인스턴스만 `failed`로 격리한다. 다른 월드는 계속 진행하며 `advance`는 실패 목록을 돌려준다. 이미 확정된 출력이나 명령 전체를 되돌리지 않는다. `world.observer`는 구독자 오류를 기록한다. 관찰 중 중첩 진행과 중간 저장은 `world.busy`로 거절한다. [오류 시험](../../../tests/multi-world.test.ts)과 [전달 시험](../../../tests/multi-world-messages.test.ts)에 경계별 사례가 있다.

## 실행 시간과 예산

`advance(seconds, source = 'virtual', limits = {})`가 지정한 원천의 실행 중인 월드만 선택한다. `realtime`에도 실제 경과 초를 전달해야 한다. `manual`은 자동 진행에서 제외한다. 예제의 호스트는 한 프레임당 최대 0.25초를 가상 시계에 제공한다.

- `clock.mode` 기본값은 `fixed`다. 주파수 `hz`는 초당 1~1,000,000회, 기본 60이다. 기준 시각에서 각 기한을 마이크로초로 반올림한다. `variable`은 남은 시간을 한 번에 진행한다. 직접 진행하는 틱은 두 모드 모두 선언 주기를 쓴다.
- `scale`은 0~1,000이며 소수점 여섯 자리까지다. 호스트 시간의 마이크로초 미만 오차와 배율 변환의 나머지를 따로 이월한다. `time`은 초, `steps`는 초기화를 뺀 횟수, `elapsed`는 배분한 누적 마이크로초다.
- `execution.visibility: 'visible'`인 월드를 `setVisible(h, false)`로 숨기면 시간을 적립하지 않는다. 기본 `always`에서는 숨겨도 진행하고 `backgroundSteps`로 한도를 낮출 수 있다.
- 월드와 호출에 각각 `maxSteps`와 `budgetMs`를 지정한다. 월드 기본 한도는 한 호출에 10,000틱이다. 완전한 틱 사이에서 예산을 확인하므로 한 틱의 실행 시간을 강제로 제한하지 않는다. `catchUp`은 남은 지연을 `carry`로 이월하거나 `discard`로 폐기한다.
- 한 라운드에 월드마다 한 번씩 진행한다. 앞선 호출에서 순서를 양보한 횟수, 높은 `priority`, 사전순 ID로 차례를 정한다. 미처리 시간을 폐기해도 진행할 차례는 보존한다. 실시간 예산은 기기마다 달라질 수 있다.

## 씬과 뷰

`place(h, sceneId, name, replace?)`는 현재 월드 시각을 원점으로 하는 게임 선언의 배치다. `scenes(h)`, `readScene(placement, ref)`, `postScene(placement, event, value)`, `unload(placement)`를 사용한다. 같은 문을 두 개 배치하면 로컬 엔티티와 예약이 분리된다. 새 배치의 초기화가 실패하면 기존 문과 대기 입력이 유지된다. 배치 출력을 구독하면 `scene`으로 구분할 수 있다. 월드 간 경로는 본체의 출력만 전송한다.

`await openView(h, { id, camera, target, assets }, mount)`로 화면(`display`)이나 텍스처(`texture`)를 준비한다. 호스트 로더의 서명은 `load(id, signal) → Promise<{ value, release() }>`다. `mount(assets, view)`는 `draw(frame)`와 `dispose()`를 구현해 반환한다. `render(view)`는 동결한 관측값만 전달한다. `closeView(view)`로 뷰만 닫는다. 마지막 참조를 닫으면 대여한 자원을 반환하고 늦게 도착한 결과도 반납한다. [예제 렌더러](../../../examples/multi-world-runtime/render.ts)는 기기와 형상을 공유하고 자세·재질·렌더 타깃을 구분한다. 호스트는 공유된 자원 원본을 변경하지 않아야 한다.

## 저장, 분기와 결정론

[월드 저장본](../../schemas/worldSnapshot.schema.json)은 `kind: 'everlight.world'`, `version: 1`, `profile: 'composition-v1'`을 사용한다. `snapshot(h)`는 확정된 경계에서만 호출한다. JSON 왕복 뒤에도 같은 선언과 정책으로 만든 새 런타임에 복원할 수 있다.

| 범위 | 저장과 복원 규약 |
| --- | --- |
| 본체와 배치 | 기존 `everlight.snapshot`을 사용해 필드, 세대, 난수 스트림, 타이머, 대기 흐름과 선언형 물리 값을 저장한다. 배치의 원점·이름·시드와 시각 0 예약을 대조한다. |
| 시간과 수신 상태 | 실행 상태·시계 정책·누적 시간·나머지·지연·가시성과 순서가 있는 수신 입력을 저장한다. 엔티티 세대를 검증해 새 월드에 연결한다. |
| 컨텍스트 | 로컬 입력 재정의만 저장한다. 상속값은 복원한 런타임에서 다시 읽는다. |
| 호스트 | 구독, 메시지 연결, 뷰, 로더, 소켓, 프로파일, 과거 출력과 실행 중인 작업자는 포함하지 않는다. 호스트 측 상태를 따로 유지해야 한다. |
| 지원하지 않는 상태 | 사용자 정의 대수와 네이티브 프로세서가 있는 실행은 `world.unsupported`로 거절한다. 정의가 다른 저장본, 알 수 없는 버전, 불완전한 배치와 잘못된 시계는 교체 전에 차단한다. |

- `fork(saved, name)`는 실행 중 또는 정지한 저장본에서 `paused` 상태의 예측 월드를 만든다. `post`와 `step`으로 평가한다. 라이브 구독, 뷰, 연결과 재개를 허용하지 않는다. 외부로 보낼 출력은 `requests(h)`에서 읽고 `dispose`로 분기를 닫는다.
- `record(h)`는 고정 간격 실행에서 입력과 출력 요청을 기록한다. `finish()`의 `initial`과 `replay`를 `runtime.replay(initial, replay)`에 준다. [재생 명세](../../schemas/worldReplay.schema.json)의 `step`은 최초 저장 이후 소비한 틱 수다. 마지막 틱과 같은 번호는 대기 입력으로 남는다. 배치 구성이 바뀌면 기록을 무효화한다. 최대 100만 틱, 입력과 요청은 각각 65,536건이다.
- 같은 게임 선언·시드·초기 스냅샷·입력 순서·진행 간격에서 시뮬레이션 내용과 발생한 요청을 대조한다. 녹화는 실시간 프레임 간격, 도구에서 바꾼 설정이나 여러 월드의 스케줄링 이력을 재현하지 않는다. 예측 모드와 원본의 상태가 달라질 수 있어 게임 비교에는 `snapshot.simulation`과 `requests`를 쓴다. `diffWorlds(a, b, limit = 128)`는 전체 저장본에서 경로별 차이와 잘림 여부를 반환한다.
- `evaluateWorlds(plan, saved, jobs, { pool, signal })`의 각 작업은 `{ id, replay, access? }`다. 자체 게임 상태는 분기 안에서만 쓴다. 추가 호스트 자원의 `reads`와 `writes`가 충돌하거나 `effects`가 있으면 직렬로 실행한다. 독립 작업의 결과도 선언 순으로 조립한다. `runs`의 개별 경과와 연산 시간, 전체 `elapsedMs`를 구분한다.
- `everlight-engine/worlds/node`의 `nodeWorldPool(n)`과 `everlight-engine/worlds/web`의 `webWorldPool(n, entry?)`는 1~16개 슬롯을 지원한다. 번들러에는 `everlight-engine/worlds/web-worker` 모듈을 별도 진입점으로 지정할 수 있다. 작업 후 `await pool.close()`를 호출한다. 게임의 일반적인 `advance`는 같은 스레드에서 실행한다.

## 도구 연결과 관측

`manageWorlds(runtime)`의 `dispatch(command, source)`는 [WorldCommand](../../schemas/worldCommand.schema.json)를 검증해 `Result`를 반환한다. 관리자만 전송용 `{ id, generation }`을 현재 핸들로 해석한다. `frame()`은 월드·컨텍스트·연결·슬롯과 최근 조작을 함께 보여 준다. 슬롯과 조작 이력은 각각 최대 64건이다. `saved(slot)`으로 동결한 저장본을 읽고 `forget` 명령으로 슬롯을 해제한다.

`inspectContext(key, h?)`는 값과 제공 범위, 상속 경로를 돌려준다. `applyContext(changes, h?)`와 `subscribeContext(h, key, fn)`을 사용한다. `profile(h)`는 최근 256건의 틱·그리기 시간 분포와 누적 횟수, 대기열·지연·폐기량·소유 버퍼 크기를 보여 준다. `ownedStateBytes`는 본체와 배치의 시뮬레이션 배열 바이트다. 전체 프로세스의 메모리 사용량은 별도로 잰다. `trace(h)`와 `diagnostics()`는 각각 최근 128건을 보관하고 `graph(h)`는 참조·쓰기·출력 의존성을 보여 준다.

## 기존 엔진과의 경계

지형·환경·카메라를 합성하는 [v1 월드 문서](../../schemas/world.schema.json)와 한 스테이지를 교체하는 `Runtime.load`는 기존 형식을 유지한다. 게임 선언, 시뮬레이션, 컨텍스트와 자원 풀을 재사용했다. 월드의 씬 배치는 게임 상태의 단위다. 3D 모델과 카메라는 뷰의 표현 계층에서 다룬다. 제안서의 패키지 분리와 헌법 개정안은 채택하지 않았다.

[헌법](../../../rules/constitution/README.md) 5.1절과 15.1절에 따라 전투 규칙은 기존 `component`·`guard`·`wait`·`emit`으로 구성했다. 장비에 특화된 엔진 연산은 없다. 다음 책임은 기존 연산만 사용했을 때 호출자가 별도로 구현해야 했던 부분이다.

| 사용했던 조합 | 빠진 의미와 추가한 연산 | 다른 사용 사례 |
| --- | --- | --- |
| `compileGame`에서 만든 여러 `Simulation` | 같은 이름의 유효 수명과 독립적인 시간 배분을 `instantiate`와 `advance`로 분리 | 수동 시험과 30 Hz 관찰 창을 60 Hz 전투와 함께 진행 |
| 게임 출력 구독과 입력 전송 | `connect`가 대상 세대와 허가된 변환을 고정하고 전달 시점을 관리 | 미터를 밀리미터로 바꿔 하나의 필드로 보내는 [변환 시험](../../../tests/multi-world-messages.test.ts) |
| 게임 선언과 자원 풀 | `place`가 로컬 시각과 예약을 소유하고 `openView`가 관찰과 자원 수명을 소유 | 같은 문 두 개의 독립 배치, 전투와 미니맵이 같은 상태를 관찰 |
| 시뮬레이션 저장본과 반복 실험 | 월드 큐를 포함해 복원하고 `fork`가 실제 출력 전달을 차단 | 장애 재현용 오프라인 재생과 서로 다른 행동의 동시 평가 |

각 호출은 한 가지 책임을 갖고(원자성), 특정 장비·GPU와 무관하게 쓸 수 있다(독립성). 파생 선언을 다시 합성할 수 있고(합성 가능성), 뷰·시계·소유권을 따로 바꾼다(직교성). 기존 게임 규칙의 의미를 그대로 사용하며(비중복성), 전이와 전달 시점을 타입 및 실패 규약으로 공개한다(예측 가능성). 컴파일한 그래프와 경로, 작업별 접근 선언을 통해 읽기·쓰기·효과를 추적한다(분석 가능성).
