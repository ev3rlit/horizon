# JSON과 YAML 언어 서버

[검사와 미리보기](../language/algebra.ko.md) · [저장 파일](../gameplay/persistence.ko.md) · [합성 예제](../../../works/expedition.compose.yaml)

## 편집기에서 실행하기

설치한 코어 패키지의 프로그램은 `everlight-lsp`입니다. 편집기에서 프로그램을 `node_modules/.bin/everlight-lsp`, 인수를 `["--stdio"]`로 설정합니다. 작업 트리에서는 `node --import tsx scripts/language-server.ts --stdio`를 쓸 수 있습니다. 전송은 표준 입출력으로 고정합니다. 문서 선택 범위를 프로젝트의 게임 선언 JSON과 YAML로 한정하세요. URI로 파일을 열지 않으므로 저장하기 전의 새 문서도 검사할 수 있습니다.

```yaml
version: 1
compose:
  - use: traveller
    options: {id: Scout, heat: 80, pace: 4}
  - use: crosswind
    options: {interval: 2, cooling: 10}
```

`use: tra`에서 `traveller`를 고릅니다. `options`에서 이미 쓴 필드는 제외하며, `traveller`에는 `insulation`과 `shelterSeconds`를 제안합니다. `heat`를 102로 바꾸면 허용 구간 오류가 나타납니다. 80으로 되돌리면 오류가 사라집니다. 완성 대상은 스키마의 속성, 고정 값과 열거 값입니다. 편집 중인 임시 문서로 경로를 찾으며 검사는 실제 원문으로 수행합니다.

[문서 변경](https://github.com/microsoft/language-server-protocol/blob/gh-pages/_specifications/lsp/3.17/textDocument/didChange.md)은 전체 교체와 범위 수정을 지원합니다. 위치는 [UTF-16의 0부터 시작하는 행과 열](https://github.com/microsoft/language-server-protocol/blob/gh-pages/_specifications/lsp/3.17/types/position.md)입니다. [진단](https://github.com/microsoft/language-server-protocol/blob/gh-pages/_specifications/lsp/3.17/language/publishDiagnostics.md)에 현재 버전과 엔진 오류 코드를 포함하고, `data`에 원래 오류 경로와 원문 경로를 남깁니다. 이전 버전의 변경은 무시합니다. 문서를 닫을 때 진단을 지우고 내용을 해제합니다. 문서 하나는 4 MiB, 한 번에 보내는 진단은 200건으로 제한합니다.

한도를 넘으면 첫 진단의 `data.total`에 전체 수와 `data.omitted`에 생략한 수를 기록합니다. 메시지에도 한 번만 안내합니다. 예를 들어 243개 항목이 잘못되면 앞 200건의 위치와 생략한 43건이 표시됩니다. 오류를 고친 다음 변경 내용으로 다시 검사하면 뒤쪽 진단도 확인할 수 있습니다.

[참조 오류](../language/algebra.ko.md#참조-오류의-위치-읽기)는 각 위치의 `data.reference`에서 읽기·쓰기 구분과 영향을 받는 개체 수를 확인합니다. 한 위치에 여러 개체가 연결돼도 진단은 하나입니다. 참조 조사 자체가 끝나기 전에 작업 한도에 닿으면 첫 진단에 `data.referenceIncomplete`가 추가됩니다. 이때 총수는 지금까지 확인한 수입니다.

## 여러 단계에서 공유하는 값 찾기

`withValue`의 `effects` 안에서 수치식의 `kind`를 입력하면 [`local`](../language/algebra.ko.md#여러-단계에서-같은-값-쓰기)을 제안합니다. `id`에는 현재 범위의 이름만 보입니다. 예를 들어 `quote`를 한 번 더 선언하는 경우에는 안쪽 초기값에 쓰인 `local('quote')`에서 바깥 선언으로 이동합니다. 안쪽 본문에 쓰인 같은 식에서는 안쪽 선언으로 이동합니다. 형제 분기의 이름과 연산의 `options` 안에 있는 데이터는 후보에 포함하지 않습니다.

선언을 다 작성하기 전에도 JSON과 YAML의 현재 버퍼에서 탐색합니다. 아직 일치하는 개체가 없는 시스템에서도 동작합니다. 사용 위치의 이름이 없으면 `binding.scope`가 그 `id`를 가리킵니다.

## 복구 규칙에서 오류와 값의 출처 찾기

[오류의 관측값을 읽는 식](../language/algebra.ko.md#복구-규칙에서-부족한-양-계산하기) `reported`는 복구 처리기의 수식에서만 제안합니다. 스키마에서 `x-everlight-binds`가 지정한 이름은 그 아래 필드에서 유효합니다. `x-everlight-requires`가 붙은 후보는 해당 이름이 있는 범위에서만 나타납니다. 컴파일러는 편집기의 제안 여부와 별개로 실제 사용 위치를 검사합니다.

`recover` 안의 `handlers[i].code`에서는 보호하는 본문의 `ensure`·`reject`·`fail`에 작성한 코드를 제안합니다. `kind`가 지정되면 일치하는 종류만 남깁니다. 먼저 일치하는 처리기나 안쪽 처리기가 이미 받은 오류는 제외합니다. 안쪽 처리기가 새로 발생시킨 오류는 바깥에서도 받을 수 있습니다.

처리기에서 `reported`의 `id`에 `st`를 입력하면 해당 오류에 기록된 `stock`을 제안합니다. 정의로 이동하면 같은 오류를 발생시키는 곳에서 `stock`을 기록한 위치를 모두 보여 줍니다. 한 코드가 여러 위치에서 다른 항목을 기록한다면 모든 후보가 항상 존재한다고 보장할 수 없습니다. 이런 경우 `reported('stock', 0)`처럼 대체식을 지정하세요.

이 기능은 편집 중인 원문에서 명시한 오류를 찾습니다. 조건이나 플러그인을 실행하지 않으며 연산 중 계산된 오류와 다른 반응 규칙에서 전파된 오류는 제안 범위에 포함하지 않습니다. 컴파일한 게임의 가능한 실패 경로는 [실패 경로 보고서](../language/algebra.ko.md#실패가-전달되는-위치-확인하기)에서 검사하세요.

## 단위와 신호 연결 검사

[단위 계산](../language/units.ko.md)은 재귀 식 안에서도 단위 후보를 보여 줍니다. 예를 들어 100 m를 5 kg으로 나누면 `unit.operation`이 분모를 가리킵니다. `kg`를 `s`로 고치면 그 자리에서 오류가 사라집니다. `.measure.yaml`이나 `.measure.json` 이름을 쓰면 루트 연산을 작성하는 도중에도 해당 스키마로 완성합니다.

[신호 연결](../language/signals.ko.md)에서 `bindings[].signal.source.ref`와 `bindings[].target.ref`를 편집하면 파일의 `game`에 선언한 엔티티와 컴포넌트로 이동할 수 있습니다. `lookup`을 사용한 경우 `steps[].z.source.ref` 안에서도 같은 기능을 사용할 수 있습니다. 중첩한 조회의 각 좌표도 추적합니다. 읽기에는 파생값도 제안하고, 쓰기에는 수정 가능한 컴포넌트만 제안합니다. 연결 시점에 단위·범위·시계·좌표계를 확인합니다. 입력이 갱신된 뒤의 범위 위반은 Studio에서 해당 시각을 실행해 확인합니다.

[음량계와 수직 운동](../language/domains.ko.md)은 단독 선언으로도 검사합니다. `kind: meter`에서는 `analysis.kind`에 `rms`와 `peak`를 제안하고, `kind: verticalBody`에서는 높이·속도·중력 식의 단위와 범위를 검증합니다. 작성 중인 파일 이름에 `.meter.` 또는 `.motion.`을 넣으면 루트 타입을 완성하기 전에도 해당 항목을 제안합니다.

정적 검사는 게임 시간을 진행하지 않습니다. Studio의 선언 검사와 CLI의 `preview source`로 시각을 지정하면 현재 값을 단위와 함께 볼 수 있습니다. 소리 입력 없이 음량계만 열었을 때 진폭은 초깃값 0입니다. 수직 운동의 적분 중 수치 오류가 발생하면 해당 대입이 갱신하려던 높이나 속도를 선택합니다.

## 지형과 기온 표본 검사

[공간 필드](../world/field.ko.md)는 `.field.json`이나 `.field.yaml`로 작성할 수 있습니다. 축마다 표본 수와 양 끝 좌표를 넣습니다. 언어 서버는 `filter`에 `linear`, `nearest`, `monotone`을 제안하고, 좌표계에는 길이 단위만 제안합니다. 기온이 절대 영도보다 낮으면 원본 배열의 해당 수치를 선택합니다.

Studio에서 필드를 열면 좌표계와 두 축의 범위, 표본의 최솟값과 최댓값, 보간 방식과 영역 밖 처리 방식을 확인할 수 있습니다. 같은 필드를 `sample` 안에 넣으면 지정한 위치의 측정값을 보여 줍니다. 영역 밖 위치에서 `edge`가 `reject`이면 `at.x` 또는 `at.z`가 진단 위치입니다. 필드와 측정값을 검사할 때는 게임 시간이 진행되지 않습니다.

## 입력 필드에서 정의로 이동하기

`payload`의 `field`를 쓰면 이 규칙을 시작한 이벤트에서 이름과 수치 범위를 가져옵니다. [도메인 명령](../language/domains.ko.md#손님이-정할-수-있는-주문-항목)의 기본값이나 실험·월드의 입력에서는 이미 적은 필드를 빼고 제안합니다. 명령의 `input.fields`에서 값을 바꿀 수 있는 항목을 고를 때도 원래 이벤트의 범위를 확인할 수 있습니다. `sweep`은 선택한 레이어의 모든 물체가 받을 수 있는 이벤트만 제안합니다.

```js
import assert from 'node:assert/strict'
import { languageTools } from 'everlight-engine/language'
import { game, entity, when, event, field, integerInput, payload, emit }
  from 'everlight-engine/composition'

const cargo = game(entity('Dock',
  when(event('load', field('quantity', integerInput(1, 8))), emit('loaded', payload('qua')))))
const tools = languageTools()
const file = { name: 'dock.game.json', format: 'json', text: JSON.stringify(cargo) }
const cursor = file.text.lastIndexOf('"qua"') + 4
const [choice] = tools.complete(file, cursor).value
assert.equal(choice.detail, 'integer ≥ 1 ≤ 8')
const text = file.text.slice(0, choice.start) + choice.text + file.text.slice(choice.end)
assert.deepEqual(tools.diagnostics({ ...file, text }), [])
const [origin] = tools.definitions({ ...file, text }, cursor).value
assert.deepEqual(origin.path, ['entities', 0, 'rules', 0, 'trigger', 'fields', 0, 'id'])
assert.equal(text.slice(origin.start, origin.end), '"quantity"')
```

[정의로 이동](https://github.com/microsoft/language-server-protocol/blob/gh-pages/_specifications/lsp/3.17/language/definition.md)은 열려 있는 같은 문서에서 수신 규칙의 이벤트와 필드, 연결된 관측 신호, 충돌체의 엔티티, `grant`가 허용한 명령을 찾습니다. 여러 규칙으로 보내는 입력에는 각 규칙의 위치를 반환합니다. 여러 엔티티에 적용되는 시스템의 같은 선언은 한 번만 표시합니다.

`definitions(file, offset)`의 `start`와 `end`는 UTF-16 오프셋입니다. 주석이나 숫자를 선택하면 빈 목록을 받습니다. 문법이 잘못된 경우에는 `Result`가 실패합니다. 미완성인 글자를 임시로 대체하는 동작은 자동 완성에만 사용합니다. 기능이 생성한 내부 규칙과 다른 문서의 선언으로 이동하는 기능은 지원하지 않습니다.

## 검사 범위

[이벤트 묶음과 전달 결과](../language/algebra.ko.md#한-틱의-여러-명령을-처리하기), `game.failures` 보고서는 각자 스키마로 검사합니다. 묶음만 열면 필드의 수치 형식까지 검사합니다. 이름과 범위가 해당 이벤트와 맞는지는 게임을 담은 실험이나 실제 전송에서 확인합니다.

[실험](trials.ko.md)에서는 게임 규칙을 실행하지 않고 관측값과 각 기록의 입력을 확인합니다. `signals`의 엔티티를 지정하면 해당 엔티티의 컴포넌트를, 입력 대상을 지정하면 해당 대상의 규칙과 시스템이 받는 이벤트를 제안합니다. 반대로 이벤트를 먼저 쓰면 입력을 받을 수 있는 엔티티를 제안합니다. 단일 `.recording.json`과 저장한 `.trialReport.json`은 각 스키마를 검사합니다.

[구역 선언](../gameplay/streaming.ko.md)은 중복 좌표와 인라인 게임을 검사합니다. 물체의 `entity` 제안은 같은 구역에서 가져오며 외부 에셋은 불러오지 않습니다.

게임과 기능 합성, 시나리오, 도메인, 네트워크, 월드, 스냅샷과 저장 파일은 Studio와 같은 연결 검사를 통과해야 합니다. 초기 수치와 참조를 확인하되 입력과 예약된 행동을 진행하지 않습니다. 시간 선언과 데이터 묶음은 컴파일하거나 카탈로그로 엽니다. 행동, 의도, 편집, 저장 정책, 작업, UI, 조회, 구조 변경과 리플레이 파일에서는 스키마를 검사합니다. 다른 파일에 정의된 도메인과 행동의 연결이나 실제 실행은 `everlight-inspect`로 확인하세요.

실행 파일에는 동봉한 기능 라이브러리와 카탈로그가 들어 있습니다. 초기화할 때 `initializationOptions.plugins`에 [플러그인 선택 선언](../language/plugins.ko.md)을 객체로 넣으면 선택한 기능으로 검사하고 자동 완성합니다. 예를 들어 아래 설정은 `grove`만 제안합니다. 선택에 실패하면 초기화 오류의 `data.issue`와 원인 경로를 확인하세요. 편집 중인 선택 파일은 등록된 ID와 버전을 제안합니다. 선택 파일을 편집해도 이미 시작한 서버의 구성은 유지합니다.

```json
{"plugins":{"kind":"plugins","version":1,"requires":[{"id":"simulation.forest","version":1}]}}
```

외부 플러그인이나 다른 데이터가 필요한 도구에서는 `everlight-engine/language`에 직접 주입하세요. 문서가 실행할 코드를 지정하지 않습니다.

```js
import assert from 'node:assert/strict'
import { z } from 'zod'
import { languageTools } from 'everlight-engine/language'
import { library, defineFeature, entity, component } from 'everlight-engine/composition'

const features = library({
  lantern: defineFeature(z.strictObject({ lumens: z.number().positive() }),
    light => entity('Lantern', component('power', light.lumens))),
})
const tools = languageTools({ features })
const file = { name: 'cave.yaml', format: 'yaml', text: 'version: 1\ncompose:\n  - use: lan' }
const result = tools.complete(file, file.text.length)
assert.deepEqual(result.value.map(item => item.label), ['lantern'])
const [edit] = result.value
const text = file.text.slice(0, edit.start) + edit.text + '\n    options: {lumens: 40}'
assert.deepEqual(tools.diagnostics({ ...file, text }), [])
```

`complete(file, offset)`는 UTF-16 오프셋을 받아 `Result`에 제안을 담습니다. 제안의 `start`부터 `end` 직전까지를 `text`로 바꾸세요. `diagnostics(file)`의 위치는 Studio와 같은 1부터 시작하는 행과 열, 0부터 시작하는 오프셋입니다. 표준 입출력 연동과 문서 변경 검사는 `npm run test:language`, 설치한 명령과 예제 검사는 `npm run test:consumer`로 실행합니다.

[키프레임 트랙](../presentation/animation.ko.md)은 `.track.json`·`.track.yaml` 파일과 `kind: track`으로 판별합니다. `mode`에 한 번·반복·왕복 재생을, `keys[i].ease.kind`에 구간 보간 방식을 제안합니다. 입력한 글자로 후보를 좁힐 수 있습니다. 시각 순서, 마이크로초 정밀도, 키 값의 단위와 산술 오류를 Studio 검사와 같은 위치에 표시합니다.

[애니메이션 클립](../presentation/animation.ko.md#발-높이와-관절-각도를-함께-읽기)은 `.clip.json`·`.clip.yaml` 파일과 `kind: clip`으로 판별합니다. `channels[i].track`에도 단일 트랙과 같은 후보를 제안합니다. 중복 채널의 두 번째 이름과 키프레임의 잘못된 시각을 해당 위치에 표시합니다. 정적 검사는 재생하지 않습니다. Studio에서 검사 시각을 주면 모든 채널을 그 시각에 읽습니다.

[블렌드 트리](../presentation/animation.ko.md#이동-속도에-맞춰-동작-섞기)는 `.blendTree.json`·`.blendTree.yaml` 파일과 `kind: blendTree`로 판별합니다. 두 번째 기준점부터 `clip.channels[i].id`에 첫 클립의 이름 중 아직 사용하지 않은 채널을 제안합니다. 정의로 이동하면 첫 클립에서 이름을 선언한 위치가 열립니다. 기준점 단위와 오름차순, 빠진 채널과 개별 키는 Studio와 같은 컴파일러로 검사합니다.

[재생 시계](../presentation/animation.ko.md#동작-하나만-멈추고-이어서-재생하기)는 `.playhead.json`·`.playhead.yaml` 파일과 `kind: playhead`로 판별합니다. `seek`가 사용할 위치 식에서 `payload`의 `field`를 편집하면 그 명령을 시작한 이벤트에 속하는 필드만 제안합니다. 정의로 이동하면 `controls[i].trigger.fields`의 원래 이름을 선택합니다. 잘못된 필드명은 실행 전에 진단합니다. 계산한 시간이 음수가 되는 등 실제 동작 중에 일어난 오류는 Studio나 `everlight-inspect`에서 해당 시각까지 실행해 확인하세요.

시나리오의 `compose[i].options`에서도 같은 필드를 완성하거나 정의로 이동할 수 있습니다. 편집기는 기능 카탈로그에서 옵션 스키마의 `x-everlight-kind`가 `playhead`인 항목을 찾습니다. `library({ lift: domainFeatures.playhead })`처럼 이름을 바꿔 등록해도 동작합니다. 이름만 `playhead`인 다른 기능은 이 규칙을 물려받지 않습니다. 완성이나 정의 이동을 위해 기능을 펼치지 않습니다.

### 값 변경 규칙의 전후 값

[열의 변경에 반응하는 규칙](../language/algebra.ko.md#값이-달라진-순간에-반응하기) 안에서 `payload`의 `field`에 커서를 두면 `before`와 `after`를 제안합니다. 두 이름에서 정의로 이동하면 해당 `changed` 트리거의 `source.component`를 선택합니다. 예를 들어 `decreased(ref('Beacon', 'health'))`에서 두 필드는 모두 `health`를 가리킵니다.

### 관절에서 선언 위치로 이동하기

[관절 계층과 동작](../presentation/animation.ko.md#이동-속도에서-발끝까지-한-번에-계산하기)은 `.skeleton.json`·`.rig.json`과 대응하는 YAML 파일을 지원합니다. `parent`에는 같은 계층에서 자기 자신과 그 아래 자손을 제외한 관절을 제안합니다. `drive`의 `id`에서는 관절이 요구하는 단위와 맞는 채널을 제안합니다. 혼합 트리에서 같은 채널을 여러 클립이 공급하면 정의로 이동할 때 각 클립의 실제 위치를 받습니다.

`declarationSource(text, format, file).span(path)`은 성공한 선언에서도 원문의 정확한 범위를 찾습니다. 없는 경로에는 `source.missing`을 반환합니다. 아래 예제에서 부모 이름으로 이동한 범위와 파일에서 해당 관절을 직접 찾은 범위가 같습니다.

```js
import assert from 'node:assert/strict'
import { declarationSource } from 'everlight-engine/authoring'
import { languageTools } from 'everlight-engine/language'
import { reviewer } from 'everlight-engine/review'
import { skeleton, space, joint, offset } from 'everlight-engine/animation'

const leg = skeleton(space('Walker', 'm'),
  joint('Toe', 'Ankle', offset('m', 0, 0, 0.2)),
  joint('Ankle', null, offset('m', 0, 0.1, 0)))
const text = JSON.stringify(leg, null, 2)
const doc = { text, format: 'json', name: '발.skeleton.json' }
const from = languageTools().definitions(doc, text.indexOf('Ankle'))
if (!from.ok) assert.fail(JSON.stringify(from.error))
const [target] = from.value
assert.deepEqual(target.path, ['joints', 1, 'id'])
const exact = declarationSource(text, 'json', doc.name).span(target.path)
if (!exact.ok) assert.fail(JSON.stringify(exact.error))
assert.equal(target.start, exact.value.start.offset)
assert.equal(target.end, exact.value.end.offset)
const review = reviewer().preview(doc)
if (!review.ok) assert.fail(JSON.stringify(review.error))
assert.deepEqual(review.posture.sources[1], exact.value)
assert.deepEqual(review.posture.pose.joints.Toe.position, [0, 0.1, 0.2])
```

## 제약에 쓸 관절 찾기

[손잡이 예제](../presentation/animation.ko.md#두-마디-팔로-움직이는-손잡이-잡기)의 `chain.root`에서 두 마디가 이어지는 시작점을 고릅니다. `hinge`에는 다시 자식이 있는 바로 아래 관절, `tip`에는 해당 중간 관절의 자식을 제안합니다. `target`에는 시작점과 그 자식들을 제외한 관절을 제안합니다. 한쪽 팔을 움직이며 다른 쪽 팔이 쥔 물건을 잡을 수도 있습니다. 제약 여러 개를 연결해 순환이 생기면 컴파일러가 `animation.constraintCycle`을 반환합니다.

이름 위에서 정의로 이동하면 실제 관절의 `id`가 선택됩니다. `drive`를 작성할 때는 모든 기준점에 같은 단위로 한 번씩 등장하는 채널만 제안합니다. 한 클립의 단위나 이름이 달라지면 후보에서 사라집니다.

## 지면의 표본 반경 검사

`.surface.yaml` 또는 `.surface.json`의 `field`와 `radius`를 함께 검사합니다. [경사로 예제](../world/field.ko.md#지면-높이와-기울기를-함께-읽기)에서 반경 0은 `radius.value`에 `field.radius` 진단을 만듭니다. 같은 문서에서 양수로 바꾸면 해당 진단을 지웁니다. 보간 방식은 `field.filter`에서 선택합니다. 단위 변환식도 [일반 단위 계산](../language/units.ko.md) 규칙을 따릅니다.

### 지면에서 발을 띄울 거리 연결하기

[발 보정](../presentation/animation.ko.md#경사진-지면에서-발바닥-맞추기)의 `constraints[i].projection.clearance`가 `drive`이면 `id` 위치에서 골격과 단위가 같은 길이 채널을 제안한다. 블렌드 트리에서는 모든 정지점에 같은 이름과 단위의 채널이 하나씩 있어야 한다. **정의로 이동**은 해당 이름이 선언된 각 클립으로 연결된다. 회전용 각도 채널은 길이에 연결할 수 없다.

## 프로젝트별 확장자와 스키마

[검증기 모음](../language/schemas.ko.md)을 `initializationOptions.schemas`에 전달하면 편집기에서 자체 파일 확장자를 쓸 수 있습니다. 문서의 `kind`가 등록되어 있으면 해당 형식을 우선합니다. 작성 중인 빈 `.music.json`에는 `id`, `kind`, `parts`와 `version`을 제안합니다. `.soundtrack.yaml`은 `music`과 `outputs`를, `.emission.json`은 공간·위치·법선과 시드를 받습니다. `.schemaSet.json`에서 검증기 이름을 잘못 쓰면 `schemas.binding`이 해당 값의 위치를 알려 줍니다.

## 합성한 선언에서 이름 찾기

[음악](../presentation/audio.ko.md), [입자](../presentation/vfx.ko.md), [검사 도구](inspection.ko.md), [스키마 모음](../language/schemas.ko.md)의 중첩 선언에서 이름을 완성하거나 정의로 이동할 수 있습니다.

- 교체·제거할 항목의 `id`는 그 편집 직전의 정의를 가리킵니다. 같은 이름으로 두 번 교체했으면 두 번째 편집에서 첫 번째 교체로 이동합니다.
- 음악의 `fade.target`은 최종 음원과 연결됩니다. 뒤에 추가한 음원도 보입니다. 재생 기록의 `outputs[].name`에는 발신자에 맞는 전환 경로를 제안합니다. 다른 장치로 보낸 출력은 그대로 기록할 수 있습니다.
- 입자의 `after`에는 최종 효과에서 선택할 수 있는 선행 층을 제안합니다. 이미 고른 이름과 순환을 만드는 후보를 제외합니다. 예를 들어 불꽃 다음에 연기, 연기 다음에 잔광이 시작한다면 불꽃의 선행 층으로 잔광을 고를 수 없습니다.
- `useSchema.key`에서는 호스트가 설치한 검증기 이름을 제안합니다. `id`에 쓰는 프로젝트 별칭과 구분합니다.

작성 중인 입력은 이름과 편집 순서만 읽습니다. 완성된 문서는 컴파일러로 검사합니다. `music.target`, `vfx.dependency`, `inspector.unknown` 같은 오류는 해당 원문 위치를 가리킵니다. 진단을 만들기 위해 소리를 재생하거나 입자를 생성하지 않습니다.

## 선택한 플러그인의 참조 완성

`initializationOptions.plugins`에 [전투 선택 파일](../gameplay/gameplay.ko.md#선택-파일과-시나리오)의 내용을 전달합니다. `strike`에서 `actor: Lost`를 입력하면 `composition.invalid`가 `Lost`를 가리킵니다. 값의 첫 글자 앞에서 완성을 요청하면 에너지를 지정한 `Ranger`가 나옵니다. 바꾼 뒤 정의로 이동하면 첫 번째 `combatant`의 `id`가 선택됩니다. `cooldown: 1ns`의 원인 `ability.duration`도 해당 값에 표시됩니다.

[필드의 이름 공간과 참조](../language/plugins.ko.md#옵션에서-다른-개체를-가리키기)는 기능을 등록한 쪽이 선언합니다. 편집 중에는 선택한 카탈로그의 정보만 사용합니다. 실제 피해나 재사용 가능 여부는 입력을 실행하는 시나리오 검사에서 확인합니다.
