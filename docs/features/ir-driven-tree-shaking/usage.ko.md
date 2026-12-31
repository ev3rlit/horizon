# 합성한 선언을 배포하는 방법

[왕복 게임 재검증](relay.ko.md) · [05 최종 교차 검증](final.ko.md) · [04 측정 결과](results.ko.md) · [구현과 검증](progress.ko.md) · [설계 계약](contract.ko.md) · [설치본 통합 시험](../../../tests/tree-shaking-consumer.mjs)

## 공개 경로 선택

한 기능만 가져오는 호스트는 아래 경로를 사용할 수 있다. 왼쪽은 기존 호출, 오른쪽은 같은 함수 객체를 노출하는 공개 모듈이다. 기존 루트도 지원한다.

| 기존 호출 | 좁은 경로 | 가져올 이름 |
| --- | --- | --- |
| `trajectory.predict` | `@everlight/trajectory/predict` | `predict` |
| `time.loop` | `everlight-engine/time/interval` | `loop` |
| `gait.stance` | `@everlight/locomotion/gait` | `stance` |
| `clip.event` | `@everlight/motion/markers` | `event` |
| `inspect.dependencies` | `@everlight/motion-inspect/trace` | `dependencies` |
| `policy.project` | `@everlight/motion-policy/numeric` | `project` |

```js
import { predict } from '@everlight/trajectory/predict'
const position = predict([0, 0, 0], [0, 4, 0], 1, [0, -6, 0])
// [0, 1, 0]
```

## 두 계산을 한 배포에 넣기

Node 24에서 `"type": "module"`인 독립 소비자에 이 작업본의 `everlight-engine` tarball과 Zod 4를 설치한다. `inputs.js`는 빌드와 실행이 공유하는 스키마다.

```js
import { z } from 'zod'
export const inputs = { t: z.number() }
```

같은 폴더의 `build.mjs`에서 기존 함수 합성으로 식을 만든다. `from`은 이미 읽은 스키마의 위치다. 직접 가져올 구현 목록은 컴파일러가 결정한다.

```js
import { writeFile } from 'node:fs/promises'
import * as operation from 'everlight-engine/operation'
import * as bundle from 'everlight-engine/bundle'
import * as result from 'everlight-engine/result'
import { inputs } from './inputs.js'

const { t } = operation.inputs(inputs)
const twice = operation.partial(operation.math.multiply, 2)
const wave = operation.pipe(operation.math.sin(t), twice)
const source = { inputs, from: { module: './inputs.js', name: 'inputs' } }
const roots = bundle.combine(
  bundle.operation('wind', wave, source),
  bundle.operation('height', operation.math.add(wave, 1), source),
)
const target = bundle.target({ platform: 'node', strict: true })
const files = result.pipe(
  roots,
  result.flatMap(part => bundle.plan(part, target)),
  result.flatMap(plan => bundle.emit(plan)),
)
if (!files.ok) throw new result.EngineFault(files.error)
for (const entry of files.value.entries) await writeFile(entry.name, entry.contents)
await writeFile('plan.json', JSON.stringify(files.value.report))
```

`node build.mjs`를 실행하고 `run.mjs`에서 생성한 모듈을 사용한다. 두 계산은 `math.sin@1`을 공유한다. 각 선언의 호출 경로와 오류 위치는 별도로 남는다.

```js
import assert from 'node:assert/strict'
import { execute } from './deployment.mjs'
const context = { inputs: { t: Math.PI / 2 } }
assert.deepEqual(execute('wind', context), { ok: true, value: 2 })
assert.deepEqual(execute('height', context), { ok: true, value: 3 })
assert.equal(execute('wind', { inputs: { t: 'bad' } }).error.code, 'schema.invalid')
```

`execute`는 한 번 평가할 때 쓴다. 같은 계획을 반복 호출해도 그때의 입력을 사용한다. 포트 열기와 입력 검증, 시계 읽기 순서는 세션의 첫 평가와 같다. 변경을 추적하는 테이블이 있으면 실행이 끝날 때 구독을 해제한다. 결과를 계속 관찰하려면 `plan.open(context)`으로 세션을 열고 사용을 마친 뒤 `dispose()`를 호출한다.

`bundle.emit`이 만든 ESM은 번들러 입력이다. `plan.json`의 `pending`은 아직 파일 크기와 실제 동작을 확인하기 전이다. [esbuild 어댑터](../../../scripts/tree-shaking-build.mjs)는 정적 import, 조건별 파일, 기여 바이트, 청크 연결, 해시와 gzip 9 크기를 수집한다. [설치 시험](../../../tests/tree-shaking-consumer.mjs)은 실행 결과를 먼저 대조하고 `bundle.verify`에 그 근거를 전달한다. `verified`가 된 보고서와 검증한 파일을 함께 보관한다. 검증에 실패하면 이전 배포를 유지한다.

이 어댑터는 생성한 ESM의 앞뒤 공백만 무시한다. 같은 패키지에서 이름 공간 전체를 가져오거나 다시 내보내면 원래 식의 값이 같아도 거부한다. 별도의 초기화나 동적 import가 필요하면 호스트 모듈을 `target.host`에 선언한 뒤 다시 계획한다. 외부 공급자는 패키지 루트와 하위 경로 모두 실제 이름과 설치 버전이 등록 내용과 일치해야 한다. 연산의 `version`과 패키지의 `release`를 각각 확인한다.

## 게임과 편집

- `composition.game`으로 게임을 먼저 조립한 뒤 `bundle.game`에 건넨다. `bundle.combine`은 독립 실행 단위를 합친다. 공유 구현의 마지막 사용처를 지웠을 때는 남은 원본으로 다시 계획한다.
- `fixed`와 `sealed`가 기본이다. 외부 입력은 `events`, 호스트 전달은 `routes`, 읽기·구독·효과·저장·복원은 `observations`에 지정한다. `routes`에는 실제로 연결한 사건만 넣고 호스트가 직접 전달한다. 시뮬레이션의 시간 진행과 전달 순서는 기존 소유자가 담당한다.
- `finite`의 `alternatives`에는 완성된 다른 `Part`를 넣는다. `select(nextRevision, baseRevision)`은 후보 전부를 연결하고 성공할 때 현재 판을 교체한다. 이전에 연 세션의 시간·구독·상태는 그대로 유지된다.
- `open`은 새 선언을 기존 컴파일러로 검증할 수 있도록 전체 기본 구현을 남긴다. 게임 편집이나 추가 수식을 허용할 때는 `interface: 'public'`과 소유자의 권한 검사도 사용한다. `bundle.authorize`가 통과해도 Live와 Progressive의 거부·보류 규칙은 적용된다. 확정 후 다시 `fixed`로 내보낸다.
- 선택만 끄려면 `bundle.target({ ...target, mode: 'full' })`로 다시 계획한다. 이 설정은 편집 권한을 바꾸지 않는다.

### 타이머가 대기 중인 세션 복원

`snapshot`에는 대기 중인 작업이 저장된다. 호스트 콜백과 구독은 세션마다 따로 연결한다. 아래는 `snapshot`과 `restore`를 허용하고 `reply`를 호스트에 전달하도록 선언한 [왕복 시험](../../../tests/tree-shaking-consumer.mjs)의 일부다. `game`은 연결한 계획이며 `original`에는 1,000 µs에 실행될 타이머가 있다.

```js
const replies = []
const saved = JSON.parse(JSON.stringify(original.snapshot()))
const restored = game.restore(saved, {
  onEmit: ({ name, value }) => replies.push([name, value]),
})
try {
  restored.advanceToTick(999)
  assert.deepEqual(replies, [])
  restored.advanceToTick(1000)
  assert.deepEqual(replies, [['reply', 7]])
  restored.send(...replies[0])
} finally {
  restored.dispose()
}
```

복원 전 세션의 출력을 대신 전달하면 복원한 타이머가 실패해도 두 세션의 상태가 같아질 수 있다. 각 세션에서 직접 관찰한 출력과 시각부터 대조한다. `game.restore(saved)`도 계속 쓸 수 있다. `sealed`에서는 새 콜백에도 선언한 효과와 전달 경로만 노출된다.

## 호스트 등록과 복구

`bindings.algebra`, `bindings.ports`, `bindings.processors`는 실제 옵션과 쌍을 이루는 이름 있는 ESM export다. 하나의 정적 export에 서로 다른 호스트 객체를 연결하면 충돌한다. 스키마나 콜백을 바꾸면 출처의 `revision`과 설치 잠금을 갱신한다. 별도 빌드 사이의 임의 함수 동등성은 추론하지 않는다. 외부 모듈은 `bundle.catalog(providers, lockRevision)`에 설치한 패키지의 ID·버전·계약·조건·초기화·지문을 전달한다. 조건별 진입 파일을 검증할 때는 `sha256:` 뒤에 해당 파일의 SHA-256을 붙인다.

| 진단 | 처리 |
| --- | --- |
| `bundle.invalid`, `bundle.conflict` | 처음 실패한 경로에서 원본·단위 ID·모듈 이름과 실제 객체를 확인한다. 계획은 JSON에서 역직렬화하지 않고 원본에서 다시 만든다. |
| `bundle.missing`, `bundle.version`, `bundle.ambiguous` | 같은 조건에서 해석되는 공개 export, 계약 버전과 잠금을 맞춘다. 전체 모드에서도 누락은 실패한다. |
| `bundle.unresolved` | 이름 있는 출처를 연결한다. 초기화 여부가 불분명하면 기본 모드에서 해당 단위를 넓게 보존하고 엄격 모드에서 거부한다. |
| `bundle.stale`, `bundle.unsupported` | 현재 판을 다시 읽고 허용된 완성본으로 재시도한다. 새 범위가 필요하면 배포를 다시 만든다. |
| `bundle.mismatch` | 보고서의 판·공급자·청크를 실제 설치 파일과 대조하고 새로 빌드한다. |

설치한 CLI에서 다음 명령으로 조회한다. `--file`은 현재 프로젝트 안의 로컬 보고서를 가리킨다. CLI는 문서 버전과 내용 지문을 확인한다. 배포 파일 검산은 빌드 어댑터와 실행 시험에서 수행한다.

```sh
everlight describe api plan --module everlight-engine/bundle --json
everlight describe api 'everlight-engine/bundle/game#seal().restore' --json
everlight describe api stance --module @everlight/locomotion/gait --json
everlight describe bundle math.sin@1 --file plan.json --json
```
