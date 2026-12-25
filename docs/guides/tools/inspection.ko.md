# 검사 도구를 선언하고 공유하기

`everlight-engine/inspection`의 검사 도구는 **입력에서 지정한 값을 읽어 순서가 있는 텍스트 행으로 만드는 선언**이다. 게임·지면·측정 기록은 별도로 전달한다. 선언에는 파일 위치나 월드 상태가 필요 없다. CLI에서 검토한 도구와 같은 JSON 또는 YAML을 다른 프로젝트에서 다시 사용할 수 있다.

## 기본 도구에서 파생하기

[지면 예제](../world/field.ko.md#지면-높이와-기울기를-함께-읽기)의 `ramp.surface.json`에서 격자 크기를 숨기고 반경 제목과 단위를 바꾼다. 이 예제의 표준 출력을 `landing.inspector.json`으로 저장한다.

```js
import {
  inspector, surfaceInspector, removeReadout, replaceReadout, readout, valueAt, labels,
} from 'everlight-engine/inspection'

const radius = readout(
  'radius', '접촉 반경', valueAt('radius', 'value'), ' ',
  labels(valueAt('radius', 'unit'), { m: '미터', cm: '센티미터' }),
)
const landing = inspector('Landing',
  surfaceInspector(),
  removeReadout('grid'),
  replaceReadout(radius),
)
console.log(JSON.stringify(landing, null, 2))
```

```sh
everlight-inspect landing.inspector.json
everlight-inspect ramp.surface.json --inspector=landing.inspector.json
everlight-inspect --schema=inspector
```

첫 명령의 `inspection.rows`에는 각 행을 선언한 경로 `source`와 참조하는 입력 경로 `reads`가 있다. `inspection.steps`는 추가, 삭제, 교체의 순서를 기록한다. 삭제·교체의 `previous`를 따라가면 이전 행이 정의된 위치를 찾을 수 있다. 두 번째 명령은 [지면 요약](../world/field.ko.md)을 읽어 `inspection.values`에 행을 채운다. 마지막 값은 `0.1 미터`다. `--point`는 독립적인 지점 조회이므로 `--inspector`와 동시에 지정하면 오류가 난다.

`fieldInspector()`의 행 ID는 `frame`, `grid`, `east`, `south`, `bounds`, `filter`, `edge`다. `surfaceInspector()`는 이 선언을 통째로 포함하고 `radius` 한 행을 추가한다. 행 교체는 순서를 유지한다. 삭제한 ID를 새로 추가하면 맨 뒤에 배치한다. 하위 도구는 선언된 자리에서 차례로 적용된다. 바깥에서 정의한 행을 하위 도구에서도 교체할 수 있다.

## 독립적인 데이터 읽기

```js
import assert from 'node:assert/strict'
import {
  inspector, readout, valueAt, compileInspectorResult,
} from 'everlight-engine/inspection'

const sample = inspector('Clock',
  readout('tick', '첫 프레임', valueAt('frames', 0, 'tick'), ' 틱'),
)
const result = compileInspectorResult(sample)
assert.ok(result.ok)
const plan = result.value
const first = plan.read({ frames: [{ tick: 0 }] })
assert.ok(first.ok)
assert.equal(first.value[0].value, '0 틱')
assert.deepEqual(plan.rows[0].reads, [['frames', 0, 'tick']])
const missing = plan.read({ frames: [] })
assert.equal(missing.ok, false)
assert.equal(missing.error.code, 'inspector.missing')
console.log(JSON.stringify(plan.ir))
```

위 출력을 `clock.inspector.json`으로 저장하고 `everlight-inspect clock.inspector.json --input=record.json`으로 실행한다. `record.json`의 내용은 `{"frames":[{"tick":0}]}`이다. `--ir`로는 값을 채우기 전의 선언만 내보낸다. `inspectorResult`는 다른 선언을 만드는 과정에서 이미 발생한 `Result` 실패도 그대로 전달한다. `compileInspectorResult`는 도구를 검증해 원본과 분리된 읽기 전용 실행 계획을 만든다. 새 선언의 재료로 `plan.ir`을 전달할 수 있다.

TypeScript에서 입력 형식을 알고 있다면 `valuesOf<T>()`로 선택자를 만든다.

```ts
import { valuesOf } from 'everlight-engine/inspection'
const pick = valuesOf<{ frames: readonly { tick: number }[] }>()
const firstTick = pick('frames', 0, 'tick')
```

## 실패 위치와 경계

| 코드 | 확인할 위치 |
| --- | --- |
| `inspector.duplicate` | 중복된 ID. `context.previous`에 앞선 정의의 경로가 있다. |
| `inspector.unknown` | 삭제 또는 교체 시점에 활성 상태인 행이 없는 ID |
| `inspector.missing` | 처음으로 읽을 수 없는 `path` 원소. `context.input`에는 전체 선택 경로가 있다. |
| `inspector.scalar` | 객체·배열을 값으로 표시하려 한 선택자 |
| `inspector.size` | 표시값의 합계가 UTF-16 코드 단위 262,144자를 넘게 만든 조각 |

배열의 순번은 0부터 시작하는 정수로, 객체의 키는 문자열로 지정한다. 유한 수, 문자열, 참거짓, `null`을 텍스트로 변환한다. `labels`에 일치하는 키가 없으면 원래 값을 표시한다. 표시 문자열에는 코드나 마크업을 실행하는 기능이 없다. 직접 입력한 데이터도 엔진의 [공통 선언 검사](../language/algebra.ko.md)를 거친다. 순환 참조와 접근자 프로퍼티가 있는 입력은 거부한다. 한 행이라도 읽지 못하면 전체 읽기가 실패하며, 같은 계획으로 수정된 입력을 다시 읽을 수 있다.

## Studio에서 검사 결과 바꾸기

1. **선언 검사**에서 필드나 지면을 열고 검사를 실행한다. 오른쪽 결과 아래 **검사 도구**를 펼치면 기본 선언 전체와 변경 이력을 볼 수 있다.
2. **저장**으로 도구 원문을 별도 파일로 내보낸다. **열기**로 JSON이나 YAML 도구를 읽거나 펼친 도구 영역에 파일을 놓는다. `.inspector.json`, `.inspector.yaml`을 파일명으로 쓰면 다른 선언과 구별하기 쉽다.
3. 변경 이력의 행을 누르면 해당 연산이 선택된다. 교체나 삭제 옆의 **이전 정의**는 직전 행의 원문으로 이동한다. 원문을 편집한 동안은 오래된 위치가 표시되지 않는다.
4. **도구 적용**을 누르면 워커가 현재의 필드 또는 지면 요약을 읽는다. 실패하면 위에 있는 마지막 성공 결과가 유지된다. **오류 위치**에서 선택자를 수정해 다시 적용한다. **복원**으로 기본 도구로 돌아간다.

도구 영역에 포커스가 있으면 `Ctrl/Cmd+Enter`는 도구 적용, `Ctrl/Cmd+S`는 도구 원문 저장, `Ctrl/Cmd+O`는 도구 열기다. **저장**은 아직 적용하지 않은 편집도 포함한다. 원문을 수정하기 전에는 파일의 CRLF까지 보존한다.

성공한 도구는 검사 창 안에서 필드와 지면에 각각 기억된다. 같은 종류의 새 선언에도 그 요약으로 다시 검증한다. 창을 닫은 뒤 다시 사용할 도구는 파일로 저장한다. 문서당 최대 크기는 4 MiB다. 검사 도구가 게임 선언이나 실행 중인 월드를 수정할 수는 없다.
