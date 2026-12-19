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

프로젝트를 선택할 때는 `parseArgv`의 네 번째 인자와 `env.project`에 같은 문자열을 넣는다. 입력을 선언으로 이미 받았다면 `execute(raw, env, registry)`에 바로 전달한다. `runCli(argv, registry, requestId, environment, writeLine?)`는 터미널용 변환과 표현까지 수행하고 `code`, `stdout`, `stderr`를 반환한다. `writeLine`은 NDJSON 전송 한 건을 마쳤을 때 완료되는 함수다.

## 호스트가 보장할 조건

| 주입 항목 | 계약 |
| --- | --- |
| `project`, `permissions`, `checkProject` | 요청을 실행하기 전에 선택한 대상과 허용 범위를 확인한다. 명령에서 권한을 부여하지 않는다. |
| `read`, `readBinary`, `stdin` | 파일·바이너리·단일 문서 입력 경로를 연결한다. 저장소 범위와 용량, 취소·기한을 호스트에서 검사한다. |
| `documents.revision`, `check`, `commit` | 동일한 바이트에는 동일한 버전을 반환한다. `check`는 파일을 만들지 않는다. `commit`은 기준 버전이 현재 버전과 맞을 때만 교체한다. `null`은 신규 생성이다. |
| `listFiles`, `subscribeFile`, `onEvent` | 목록과 파일 변경 알림, 성공적으로 전달한 이벤트를 처리한다. 알림을 합쳐도 이력의 순번을 기준으로 읽는다. `close`는 구독을 해제한다. |
| `signal`, `timeoutMs` | 취소와 이벤트 대기 한도를 전달한다. 비동기 수신자는 신호에 반응하고 대기 중인 전송을 해제한다. |

## 등록소의 경계

- `operation`은 인자와 결과의 Zod 스키마, 효과, 필요 권한, 실행 함수를 하나로 묶는다. 입력은 `z.strictObject`로 정의하고 직렬화 가능한 결과만 반환한다. 구조화된 옵션은 JSON 한 값으로 전달한다.
- 정규 이름과 별칭은 모든 리소스에서 유일해야 한다. 전역 플래그와 겹치는 인자, 현재 효과를 허용하지 않는 권한, 중복된 위치 인자는 등록할 수 없다. 선택적 `identifiers`는 셸 자동 완성용이며 조회만 해야 한다.
- 등록 함수는 해제 함수를 반환한다. 새 별칭, 도움말, 자동 완성, 스키마 조회와 실행은 같은 등록 항목을 읽는다. 작업 공간을 쓰려면 `createRegistry(...workspaceResources)`와 함께 호스트 권한에도 `workspace`를 명시한다. 게임 문서 수정에는 별도로 `edit`가 필요하다.
- 등록 코드는 호스트가 신뢰하는 모듈에서만 주입한다. 데이터 파일에서 임의의 모듈을 로드하지 않는다. 권한 검사는 명령 서비스와 주입된 포트의 경계다. 신뢰하지 않는 JavaScript를 격리해 실행하는 기능은 없다.
