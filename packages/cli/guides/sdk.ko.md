# 명령 서비스를 호출하고 확장하기

설치된 소비 프로젝트에서 `@everlight/cli`는 명령 프로토콜, 등록소와 `execute`를 제공한다. 터미널 어댑터는 `@everlight/cli/cli`, 로컬 파일 호스트는 `@everlight/cli/node`, 선택형 작업 공간은 `@everlight/cli/workspace`에 있다. 호출자는 등록소와 권한을 선택한다.

## 같은 요청을 재사용하기

```sh
demo=$(bash node_modules/@everlight/cli/examples/walkthrough.sh |
  node -p "JSON.parse(require('node:fs').readFileSync(0, 'utf8')).directory")
node node_modules/@everlight/cli/examples/sdk.mjs "$demo"
```

[실행 예제](../examples/sdk.mjs)는 저장된 Scout 요청을 직접 호출한다. 동일한 등록소에 기상 관측소 조회를 등록해 `get stations --prefix sum`을 실행한 뒤 해제한다. 출력의 `requestId`는 `inspect-scout`이고 속도는 3.2다.

소비 프로젝트에 아래 코드를 `read-session.mjs`로 저장하고 앞에서 만든 디렉터리를 사용해 `node read-session.mjs "$demo"`를 실행한다.

```js
import { createRegistry, execute } from '@everlight/cli'
import { parseArgv } from '@everlight/cli/cli'
import { localEnvironment } from '@everlight/cli/node'

const registry = createRegistry()
const project = process.argv[2] ?? '.'
const env = localEnvironment(project, { permissions: ['read', 'filesystem', 'execute'] })
const args = ['inspect', 'entity', 'Scout', '--session', 'summit']
const { command } = parseArgv(args, registry, 'view-01', project)
const result = await execute(command, env, registry)
if (result.ok) console.log(result.value)
else console.error(result.error.code, result.error.phase, result.error.path)
```

권한을 나눌 때 `explain formula`, `explain predicate`, `describe signal`은 `read`와 `filesystem`으로 연결 계획만 검사한다. 저장 세션에서도 체크포인트의 게임 선언과 리비전만 사용한다. 값을 읽는 `query`에는 `execute`가 더 필요하다. 권한이 부족하면 파일과 표준 입력을 소비하기 전에 `permission.denied`를 반환한다.

프로젝트를 선택할 때는 `parseArgv`의 네 번째 인자와 `env.project`에 같은 문자열을 넣는다. 입력을 선언으로 이미 받았다면 `execute(raw, env, registry)`에 바로 전달한다. `runCli(argv, registry, requestId, environment, writeLine?)`는 터미널용 변환과 표현까지 수행하고 `code`, `stdout`, `stderr`를 반환한다. `writeLine`은 NDJSON 전송 한 건을 마쳤을 때 완료되는 함수다.

### 등록된 동작의 스키마 얻기

`@everlight/cli`의 `operationSchema(registry, 'inspect', 'entity')`는 요청용 JSON Schema 2020-12를 반환한다. 네 번째 인자를 `'response'`로 두면 일반 성공·실패 응답용 스키마를 반환한다. `responseSchema.safeParse(result)`로 공통 응답 구조도 검사할 수 있다. 등록 항목이 바뀌면 스키마를 다시 가져온다.

입력의 기본값은 생략할 수 있다. 결과 스키마는 기본값 적용 후의 객체를 기술한다. 스키마의 범위는 구조 검사다. 프로젝트와 권한, 인자 간 제약, 저장 버전, 실제 대상의 존재 여부는 해당 명령을 실행할 때 확인한다. `--pass-through`로 꺼낸 값에는 응답 전체를 위한 스키마를 적용하지 않는다.

### 생성된 게임의 오류를 원문에 표시하기

`error.path`와 `locations[].path`는 코어가 보고한 경로다. 파일을 열 때는 `file`과 `source`, 원문을 선택할 때는 `start.offset`부터 `end.offset` 직전까지를 사용한다. 오프셋은 UTF-16 기준이다. `match`가 `generated`라면 `origin`에 기능 호출이나 카탈로그의 원래 행과 필드가 남는다.

예를 들어 두 번째 조회 결과에서 `id`가 문제라면 `origin`은 `["from",1,"id"]`일 수 있다. 입력 파일에 행이 직접 적혀 있지 않으면 `source`는 선택할 수 있는 `["from"]`에 머문다. 호스트가 등록한 `sourcePath`가 실패하면 원래 오류를 유지하고 `projectionError`로 위치 계산 오류를 보고한다. `explain error --stdin`도 이 정보를 보존한다.

### 옵션 사이에 조건 붙이기

`operation`의 `conditions`에 인자 이름을 쓴다. `when`만 쓰면 해당 인자가 명시됐는지 확인한다. `is`를 붙이면 열거형 또는 불리언 값과 비교한다. 생략한 인자는 `otherwise`를 따른다. `require`는 모두 필요하고 `exclude`는 어느 것도 함께 지정할 수 없다. `oneOf`는 후보 중 정확히 하나를 지정한다. 예를 들어 `otherwise: { oneOf: ['value', 'expression'] }`은 숫자 0도 명시한 값으로 취급하며 식 파일과 함께 쓰면 거부한다. 여러 조건은 모두 만족해야 한다.

`choices`는 해당 인자를 지정한 경우에만 허용할 열거값을 좁힌다. `{ when: 'mode', is: 'turn', then: { choices: { unit: ['deg', 'rad'] } } }`를 등록하면 회전 모드에서 각도 단위만 허용한다. 단위 필수 여부는 `require`로 따로 정한다. 후보는 원래 필드가 선언한 문자열 열거값의 일부여야 하며 중복이나 빈 목록은 거부된다. 자동 완성은 먼저 입력한 단위에 따라 모드 후보도 걸러 낸다.

```js
import { z } from 'zod'
import { createRegistry, execute, operation } from '@everlight/cli'
import { parseArgv } from '@everlight/cli/cli'

const format = z.strictObject({
  encoding: z.enum(['json', 'csv']),
  delimiter: z.string().length(1).optional(),
})
const create = operation({
  verb: 'create',
  summary: 'Describe a data file format',
  effect: 'read',
  permissions: ['read'],
  args: format,
  conditions: [{
    when: 'encoding', is: 'csv',
    then: { require: ['delimiter'] },
    otherwise: { exclude: ['delimiter'] },
  }],
  result: format,
  run: (_, args) => args,
})
const registry = createRegistry({ kind: 'dataset', summary: 'Data file', operations: [create] })
const env = { project: '.', permissions: ['read'], read: async () => { throw Error('No files') } }
const csv = ['create', 'dataset', '--encoding', 'csv']
for (const [id, argv] of [['missing', csv], ['ready', [...csv, '--delimiter', ',']]]) {
  const { command } = parseArgv(argv, registry, id)
  const result = await execute(command, env, registry)
  console.log(JSON.stringify(result.ok ? result.value : result.error.code))
}
```

Zod 4를 사용하는 프로젝트에서 위 예제를 실행하면 첫 요청은 `input.required`, 둘째 요청은 `{"encoding":"csv","delimiter":","}`를 출력한다. 조건에 쓰는 필드에는 기본값을 두지 않는다. 조건은 등록 시 복사되며 `help`·`describe resource`에서 확인할 수 있다. `operationSchema`의 인자 스키마는 `allOf`와 `anyOf`로 두 경우를 기술한다. 저장된 요청의 조건 위반을 찾으려면 `validate command --locations`를 쓴다.

### 입력을 연결할 수 있는 인자

`get schema command --verb compose --resource behavior`의 `properties.arguments.properties.domain`에 `x-everlight-stdin`이 참으로 표시된다. 이 문자열 인자에 `-`를 주면 전체 문서 하나를 표준 입력이나 앞선 단계에서 받는다. 명령당 한 곳만 지정할 수 있다. 등록과 실행, `validate command`와 `validate pipeline`은 같은 스키마를 사용한다.

확장 명령의 파일 인자는 `inputFile('Description (- for stdin)')`으로 선언할 수 있다. 선택형은 `.optional()`을 붙인다. 핸들러가 `-`를 받으면 `env.stdin()`을 한 번 호출하고 다른 값이면 `env.read(path)`로 프로젝트 안의 문서를 읽는다. 일반 문자열은 값이 `-`여도 표준 입력을 요구하지 않는다. 표준 입력을 지원하지 않는 호스트에서는 파일을 지정한다.

### 요청의 데이터 형식

`execute`에는 JSON으로 표현할 수 있는 일반 객체를 준다. 값이 없는 선택 속성은 생략한다. 열거할 수 있는 자체 속성, 일반 배열, 문자열, 유한한 수, 불리언과 `null`을 사용한다. 접근자·상속된 요청·빈 칸이 있는 배열·순환 참조·`__proto__` 키는 `command.data`로 거부한다. 같은 값을 여러 곳에서 참조하는 것은 허용한다.

CLI는 중첩 스키마 검사 전에 명령 전체의 깊이와 노드 수를 확인한다. 루트의 깊이는 0이고 한도는 깊이 64와 250,000개 노드다. 한도를 넘으면 `command.limit`으로 실패한다. 문서 파일에는 별도의 호스트 제한을 적용한다. JavaScript 객체를 격리하지 않으므로 신뢰할 수 없는 송신자에게서 받은 메시지는 JSON 같은 데이터 형식으로 해석한 뒤 전달한다.

## Web Worker에서 호출하기

[Worker 예제](../examples/worker.mjs)를 소비 프로젝트의 브라우저 번들러가 처리하는 모듈로 추가한다. Worker에 보낼 메시지는 `{command, files}`다. `command`는 `--emit-command`로 내보낸 요청이다. `files`에는 `[[이름, UTF-8로 해석한 문자열], …]`을 전달한다. 예를 들어 Scout를 검사할 때는 명령의 `file`과 `replay`에 대응하는 두 항목을 전달한다. 바이너리 PCM은 `[이름, Uint8Array]`로 보내고 `arguments`에는 `pcm` 파일 이름과 `encoding`, `sampleRate`, `channels`를 지정한다. 명령 JSON에 표본 배열을 넣지 않는다.

이 호스트의 프로젝트는 `.`이고 전달받은 문서만 읽는다. 읽기와 실행, `preview source` 같은 미리보기를 허용한다. 누락된 파일을 네트워크나 로컬 디스크에서 찾지 않는다. 편집, 세션 제어와 작업 공간 권한은 없다. 응답은 `worker.onmessage`에서 `event.data.requestId`로 원래 요청과 연결한다. 요청마다 고유한 ID를 사용하고 작업이 끝나면 `worker.terminate()`로 정리한다.

### 브라우저에서 실험을 여러 작업자로 나누기

[Vite에서 쓰는 예제](../examples/web-trials.mjs)의 `runTrials`는 [명령 가이드](commands.ko.md#여러-시드로-실행하고-필요한-값만-모으기)에서 만든 `day.trials.json` 같은 문서의 전체 문자열을 받는다. 설치한 두 패키지가 보이는 앱 소스에 예제 모듈을 복사해 사용한다. Vite는 `everlight-engine/trials/web`이 참조하는 모듈 작업자도 별도 파일로 만든다. 배포할 때 그 파일을 포함한다.

`runTrials(source, {requestId: 'departures', workers: 3, signal: controller.signal})`의 반환값은 명령 서비스의 응답으로 완료되는 Promise다. `controller`는 호출자가 만든 `AbortController`다. 요청을 취소하려면 `controller.abort()`를 호출한다. 재시작할 때 새 컨트롤러를 쓴다. `workers`를 생략하면 현재 스레드에서 순차 실행되므로 실행 중 사용자 입력에 반응해야 할 때는 별도 작업자를 지정한다.

명세는 작업자 코드나 경로를 지정할 수 없다. 위 예제에는 문서 파일이나 네트워크에 접근할 수 있는 읽기 함수가 없다. `npm --prefix packages/cli run test:browser`는 설치한 예제를 번들링하고 Chrome에서 순차 실행, 다른 작업자 수, 취소와 시간 초과, 이어서 새 요청을 처리한 결과를 검사한다.

## 브라우저에서 음향을 오프라인으로 렌더링하기

`@everlight/cli/audio`의 `offlineAudio(open)`을 `createRegistry`에 등록하면 `render soundscape`가 생긴다. 이 확장은 새 오프라인 컨텍스트를 만들 수 있는 호스트에서 사용한다. 기본 CLI에서 그래프를 작성하고 [제어 입력 스키마](commands.ko.md#그래프에-맞는-제어-입력-스키마-받기)를 검사하는 데는 오디오 호스트가 필요 없다.

[브라우저 예제](../examples/soundscape.mjs)를 앱의 소스에 복사해 번들링한다. `documents`는 문서 이름을 UTF-8로 해석한 문자열에, `recordings`는 녹음 ID를 디코딩 전의 `ArrayBuffer`에 연결한 `Map`이다. 예제는 이 두 목록에 없는 이름을 경로나 URL로 해석하지 않는다. 녹음은 사본을 디코딩하므로 같은 입력으로 다시 실행할 수 있다.

```mjs
import { soundscapeCli } from './soundscape.mjs'

const documents = new Map([
  ['valley.yaml', graphText],
  ['levels.yaml', levelsText],
  ['changes.json', JSON.stringify([
    { at: 0.2, controls: { wind: 0.7, high: 4000, water: 0.2, cutoff: 2150, side: 0 } },
  ])],
])
const recordings = new Map([['wind', windOgg], ['water', waterOgg]])
const run = soundscapeCli(documents, recordings)
const result = await run([
  'render', 'soundscape', '-f', 'valley.yaml', '--input', 'levels.yaml',
  '--updates', 'changes.json', '--frames', '32768', '--emit', 'render', '--json',
])
const response = JSON.parse(result.stdout)
if (!response.ok) throw Error(response.error.code)
const { report, pcm } = response.value
```

- `graphText`와 `levelsText`는 [그래프](../examples/valley.audioGraph.yaml)와 [초기 제어값](../examples/valley.levels.yaml) 파일의 내용이다. `windOgg`와 `waterOgg`는 호스트가 선택한 녹음이다. 예제는 `OfflineAudioContext`를 사용해 스피커로 출력하지 않는다.
- `--frames`는 1~65,536프레임이다. 기본 설정은 48,000Hz, 2채널이며 `--sample-rate`와 `--channels 1|2`로 바꾼다. `--emit report`는 기본 출력으로 피크와 절댓값이 1을 넘는 표본 수를 포함한다. `--emit pcm`은 채널별 부동소수점 배열과 표본율을, `--emit render`는 둘 다 반환한다. 범위를 벗어난 표본은 자르지 않는다.
- `--at`은 시작 시각이며 기본값은 0초다. `--updates`는 절대 시각 `at`(초)과 전체 `controls`를 담은 배열이다. `immediate: true`를 붙이면 시간 상수와 무관하게 즉시 바뀐다. `--fade-at`으로 감쇠를 예약하고 `--fade-duration`으로 스피커의 기본 `release`를 바꿀 수 있다. **Chrome 159에서 이미 상승 구간이 끝난 뒤의 감쇠를 예약하면 시작 전 표본도 달라질 수 있다.** 아래의 독립 검사 결과를 확인하고 시간 경계가 중요한 작업에 적용한다.
- 직접 호스트를 만들 때는 `OfflineAudioHost<AudioBuffer>`의 요청에 포함된 `assets`만 해석하고 `signal`을 관찰한다. `context`와 `recordings`를 반환하며 별도의 정리가 필요하면 `release`를 제공한다. 엔진 연결을 닫은 뒤 호스트를 반환한다. 취소 전에 열기 작업이 끝나지 않았으면 완료되는 즉시 반환한다. 실패한 재생을 자동으로 재시도하지 않는다.

저장소에서 `npm --prefix packages/cli run test:audio-live`로 음원 디코딩, 장치 연결, 명령과 엔진 직접 실행의 일치 여부를 검사한다. `npm --prefix packages/cli run test:audio-live -- --strict-fade`는 감쇠 전 표본의 불변식도 검사한다. CLI와 직접 실행 결과가 일치해도 이 검사는 실패할 수 있다.

## 렌더러를 연결해 월드 프레임 캡처하기

`@everlight/cli/capture`의 `withCapture(registry, open)`은 기존 등록소의 명령과 스키마에 `capture viewport main`과 `capture camera <북마크>`를 더한 새 등록소를 반환한다. `open`은 요청마다 독립된 `everlight-engine/core`의 `Renderer`를 제공한다. 이 렌더러는 `capture`를 구현해야 한다. 기본 실행 파일은 그래픽 장치를 열지 않는다.

브라우저의 경우 [캡처 예제](../examples/capture.mjs)를 앱의 소스에 복사해 번들링한다. `worldText`에는 [예제 월드](../examples/starter.world.json)의 원문을 넣고 앱의 렌더러 팩터리를 `openRenderer`로 전달한다. `openRenderer`는 `{ width, height, quality, signal }`을 받아 새 렌더러 또는 이를 반환하는 `Promise`를 제공한다. 입력 문서와 출력 이미지는 이 예제의 메모리 안에서만 유지된다.

```mjs
import { captureCli } from './capture.mjs'

const app = captureCli(openRenderer, new Map([['pass.json', worldText]]))
const args = [
  'capture', 'viewport', 'main', '-f', 'pass.json',
  '--frame', '120', '--width', '960', '--height', '540',
  '--output', 'pass.png', '--timeout', '90000', '--json'
]
const result = await app.run(args)
const response = JSON.parse(result.stdout)
if (!response.ok) throw new Error(response.error.code)
const png = new Blob([app.image('pass.png')], { type: 'image/png' })
const revision = response.value.nextRevision
```

- `--frame`은 0부터 시작한다. `--bookmark ridge`는 저장 시점과 시선을 함께 불러온다. 두 선택을 생략하면 프레임 0이다. `capture camera ridge -f pass.json --output ridge.png`는 해당 월드에 `ridge` 북마크가 있을 때 사용한다. `--world`와 `--relief`도 지원한다.
- `--width`와 `--height`는 함께 지정한다. 기본 뷰포트는 960×540이다. 미리보기 PNG의 실제 픽셀 수에는 월드의 렌더 해상도와 장치 한도가 반영된다. 결과의 `viewport`와 `width`·`height`로 비교한다. `--quality reference`는 엔진 기준 해상도 2592×1080을 사용하므로 크기 인자를 생략한다.
- 새 파일에는 버전을 주지 않는다. 기존 파일을 교체할 때는 그 파일에 대해 받은 `--expected-revision`을 전달한다. `--read-only --dry-run`도 렌더링과 PNG 구조·체크섬 검사를 거치며 이미지는 저장하지 않는다. 출력은 16 MiB까지 허용한다.
- `Runtime`이 장치와 스테이지를 정리한다. 호스트는 취소 신호가 오면 준비 중인 작업과 읽기를 끝내야 한다. 장치 준비, 그리기, 이미지 읽기 또는 정리가 실패하면 게시하지 않는다. 장치가 없어도 `--emit-command`와 `get schema capture-report`로 등록된 계약을 확인할 수 있다.

저장소에서 `npm --prefix packages/cli run test:capture-live`를 실행하면 격리된 Boreal 사본과 Chrome WebGL 2로 검사한다. `artifacts/cli/capture-*`에 `frame.png`, `ridge.png`, `reference.png`와 `report.json`을 남긴다. 저장소의 Three 렌더러는 이 통합 검사에서만 사용한다.

## 호스트가 보장할 조건

| 주입 항목 | 계약 |
| --- | --- |
| `project`, `permissions`, `checkProject` | 요청을 실행하기 전에 선택한 대상과 허용 범위를 확인한다. 명령에서 권한을 부여하지 않는다. |
| `read`, `readBinary`, `stdin` | 파일·바이너리·단일 문서 입력 경로를 연결한다. 저장소 범위와 용량, 취소·기한을 호스트에서 검사한다. |
| `readChunks(file, limit, signal)`, `stdinBytes(signal)` | 선택적인 바이너리 입력이다. `AsyncIterable<Uint8Array>`로 순서대로 전달하고 취소 또는 조기 반환 시 자원을 회수한다. `readChunks`가 없으면 파일은 `readBinary`로 한 번 읽는다. `stdinBytes`와 `stdin`은 한 요청에 함께 사용할 수 없다. |
| `documents.revision`, `check`, `commit` | 동일한 바이트에는 동일한 버전을 반환한다. `check`는 파일을 만들지 않는다. `commit`은 기준 버전이 현재 버전과 맞을 때만 교체한다. `null`은 신규 생성이다. |
| `binaryFiles.revision`, `check`, `commit` | 바이너리 저장에도 같은 버전 규칙을 적용한다. 버전 계산은 비동기로 처리할 수 있다. 빈 배열로 대상만 먼저 검사할 수 있다. `Uint8Array`가 가리키는 바이트 범위만 읽고, 비동기 쓰기 전에 사본을 보관한다. 파일 권한이 없으면 이 저장소를 제공하지 않는다. `edit` 명령만 실제로 쓰고 미리보기는 검사만 수행한다. |
| `listFiles`, `subscribeFile`, `onEvent` | 목록과 파일 변경 알림, 성공적으로 전달한 이벤트를 처리한다. 알림을 합쳐도 이력의 순번을 기준으로 읽는다. `close`는 구독을 해제한다. |
| `plugins` | `everlight-engine/plugins`의 `registry(...)`로 만든 신뢰하는 구현 목록이다. 지정하면 예제 패키지 목록을 대체한다. 빈 등록소도 허용한다. 선택 파일에서 코드 경로나 설치 URL을 읽지 않는다. |
| `migrations` | 호스트가 신뢰하는 게임 데이터 변환 함수를 이름으로 제공한다. 저장 정책에는 이름과 시작 버전만 둔다. |
| `trialPool` | `run trials --workers N`에서 `TrialPool`을 만드는 호스트 함수다. Node 호스트의 기본값은 `everlight-engine/trials/node`의 `nodeWorkers`다. 실행 권한과 실행 효과가 있는 핸들러에만 노출된다. 주입되지 않은 호스트에 작업자를 요청하면 `trial.unavailable`로 실패한다. |
| `signal`, `timeoutMs` | 취소와 이벤트 대기 한도를 전달한다. 비동기 수신자는 신호에 반응하고 대기 중인 전송을 해제한다. |

## 등록소의 경계

- `operation`은 인자와 결과의 Zod 스키마, 효과, 필요 권한, 실행 함수를 하나로 묶는다. 입력은 `z.strictObject`로 정의하고 직렬화 가능한 결과만 반환한다. 구조화된 옵션은 JSON 한 값으로 전달한다.
- 선택 인자가 있을 때만 필요한 권한은 `argumentPermissions`에 선언한다. 예를 들어 `{plugins: ['filesystem']}`은 목록 조회에 `plugins`를 준 경우에 파일 읽기 권한을 추가로 요구한다. 실행과 미리보기 모두에 적용하며, 다른 필수 권한을 제거하지 않는다. 이 인자에 기본값을 등록할 수 없다.
- `identifier`는 식별자 한 개의 형식을 정하는 Zod 문자열 또는 템플릿 리터럴 스키마다. 리소스의 기본값이 있고 `id`를 받는 연산에서 별도로 지정하면 그 연산에 우선 적용한다. 예를 들어 `create component`는 `radius`, `export component`는 `Ring.radius`를 받는다. `identifiers`는 완성 후보를 읽는 별도 함수다.
- 정규 이름과 별칭은 모든 리소스에서 유일해야 한다. 전역 플래그와 겹치는 인자, 현재 효과를 허용하지 않는 권한, 중복된 위치 인자는 등록할 수 없다. 선택적 `identifiers`는 셸 자동 완성용이며 조회만 해야 한다. 리소스의 `suggestions`에 인자 이름과 같은 형식의 조회 함수를 연결할 수도 있다. 예를 들어 `suggestions.channel`은 명시한 파일에서 채널 이름을 읽는다. 등록 시 연산에 선언되지 않은 키를 거부한다. 셸은 `conditions`를 양방향으로 적용해 더는 만족할 수 없는 분기의 인자와 열거값을 숨긴다. 실제 실행 전 검증은 모든 인자를 받은 파서가 맡는다.
- 등록 함수는 해제 함수를 반환한다. 새 별칭, 도움말, 자동 완성, 스키마 조회와 실행은 같은 등록 항목을 읽는다. 작업 공간을 쓰려면 `createRegistry(...workspaceResources)`와 함께 호스트 권한에도 `workspace`를 명시한다. 게임 문서 수정에는 별도로 `edit`가 필요하다.
- 등록 코드는 호스트가 신뢰하는 모듈에서만 주입한다. 데이터 파일에서 임의의 모듈을 로드하지 않는다. 권한 검사는 명령 서비스와 주입된 포트의 경계다. 신뢰하지 않는 JavaScript를 격리해 실행하는 기능은 없다.

### 매표소 명령을 한 번에 등록하기

[확장 호스트](../examples/market.mjs)는 `registry.registerAll(...marketResources)`로 두 리소스를 등록한다. 마지막 선언까지 이름·별칭·스키마·기본 동사와 권한을 검증한 후 함께 공개한다. 하나라도 충돌하면 기존 등록소가 유지된다. 반환된 해제 함수는 해당 등록만 지우며 여러 번 호출해도 된다. 기본 실행 파일은 이 확장을 자동으로 읽지 않는다.

두 패키지를 설치한 프로젝트 루트에서 실행한다. `get counters`는 선언에 적힌 초기 재고와 원문 리비전을 읽는다. `set stock`은 사본을 다시 컴파일해 미리보기와 저장에 같은 JSON을 쓴다. 아래 예제는 임시 폴더에서 초기 재고를 5에서 7로 바꾸고 기본 CLI로 다시 읽는다. 진행 중인 게임의 재고에는 영향을 주지 않는다.

```sh
export PATH="$PWD/node_modules/.bin:$PATH"
market="$PWD/node_modules/@everlight/cli/examples/market.mjs"
game="$PWD/node_modules/@everlight/cli/examples/ferry.game.yaml"
(
  cd "$(mktemp -d)"
  cp "$game" ferry.game.yaml
  everlight compile game -f ferry.game.yaml --pass-through > tickets.json
  node "$market" get counters -f tickets.json --json > inventory.json
  rev=$(node -p "require('./inventory.json').value.revision")
  node "$market" set stock Counter -f tickets.json --count 7 --dry-run --read-only --json
  node "$market" set stock Counter -f tickets.json --count 7 --expected-revision "$rev" --json
  everlight inspect entity Counter -f tickets.json --json
)
```

수정 전에 파일이 바뀌면 `revision.conflict`로 중단한다. 최신 사본과 미리보기 결과를 다시 확인한 뒤 그 리비전으로 저장한다.
