# CLI와 편집기에서 같은 미리보기 검사하기

[SDK 예제](api.ko.md) · [세 언어 실행 예제](../../../examples/reactive-context/README.md) · [도구 서비스](../../../packages/engine/src/context-tools/index.ts) · [CLI 등록](../../../packages/cli/src/context-tools.ts) · [편집기 패널](../../../packages/editor/src/ui/ContextPanel.tsx)

각 도구는 [인벤토리 문서](../../../examples/reactive-context/workbench.ts)를 독립된 사본으로 연다. `version`은 형식 번호, `revision`은 편집 버전이다. 원문의 `sourceRevision`과 번역 카탈로그의 `revision`은 별도로 검사한다. 도구가 보는 수량 2는 문서를 만들 때 기록한 표본이다. 실제 게임에 연결된 수량 조작은 [실행 예제](../../../examples/reactive-context/inventory.ts)에서 한다.

## 실행한 CLI 명령

Node.js 24에서 저장소 루트의 `npm run demo:context`로 `context.json`을 만든다. 음성이 필요 없으면 `npm run demo:context -- --text-only`로 만들 수 있다. 아래 블록은 Bash 스크립트로 실행한다. 처음에 출력한 새 디렉터리에 각 응답이 남는다. CLI 배포본을 설치한 별도 프로젝트에서는 함수 본문을 `node_modules/.bin/everlight "$@"`로, `file`을 `node_modules/@everlight/cli/examples/forge.context.json`으로 바꾸고 출력용 상위 디렉터리를 마련한다.

```sh
set -e -o pipefail
file=artifacts/reactive-context/demo/context.json
out="$(mktemp -d "$PWD/artifacts/reactive-context/tools.XXXXXXXX")"
printf '%s\n' "$out"
everlight_inventory() {
  node --import tsx packages/cli/src/main.ts "$@"
}

everlight_inventory list context -f "$file" --json > "$out/list.json"
everlight_inventory inspect context locale.language --scope play -f "$file" --json > "$out/inspect.json"
everlight_inventory trace context inventory.remaining --scope previewJa -f "$file" --json > "$out/trace.json"
everlight_inventory trace context subtitle --scope previewJa -f "$file" --json > "$out/subtitle.json"
everlight_inventory preview context -f "$file" --read-only --json > "$out/preview.json"
everlight_inventory override context locale.language --scope previewJa --base 1 --value '"en-US"' -f "$file" --json > "$out/override.json"
everlight_inventory override context locale.language --scope previewJa --base 1 --value '"en-US"' -f "$file" --pass-through |
  everlight_inventory inherit context locale.language --scope previewJa --base 2 --stdin --json > "$out/inherit.json"
changes='[{"kind":"set","key":"locale.language","value":"en-US"},{"kind":"set","key":"ui.theme","value":"light"},{"kind":"set","key":"ui.textScale","value":1.5}]'
everlight_inventory apply context --scope previewJa --base 1 --changes "$changes" -f "$file" --json > "$out/batch.json"

everlight_inventory validate localization --locale en-US -f "$file" --json > "$out/validate.json"
everlight_inventory export localization --locale en-US -f "$file" --pass-through > "$out/en.translations.json"
node --input-type=module - "$out/en.translations.json" <<'EDIT' > "$out/edited.translations.json"
import { readFileSync } from 'node:fs'
const sheet = JSON.parse(readFileSync(process.argv[2], 'utf8'))
sheet.rows = sheet.rows.filter(row => row.object === 'iron_sword' && row.field === 'name')
sheet.rows[0].translation = 'Blade'
sheet.rows[0].status = 'approved'
console.log(JSON.stringify(sheet))
EDIT
everlight_inventory import localization --sheet "$out/edited.translations.json" --base 1 -f "$file" --pass-through > "$out/edited.context.json"
everlight_inventory preview context -f "$out/edited.context.json" --json > "$out/translated.json"
if everlight_inventory override context ui.textScale --scope previewJa --base 1 --value 9 -f "$file" --json > "$out/reject.json"; then
  echo "예상한 범위 오류가 발생하지 않았습니다" >&2
  exit 1
else
  test "$?" = 1
fi
```

- 각 호출은 `-f` 또는 `--stdin`에서 새로 시작한다. 연속 편집은 `--pass-through`로 내보낸 문서를 다음 요청에 전달한다. `export localization`의 같은 플래그는 번역 시트만 출력한다. JSON과 YAML을 읽고 명령이 직접 원본을 덮어쓰지 않는다.
- `--value`는 JSON이다. 문자열의 안쪽 큰따옴표가 필요하다. 언어를 영어로 바꾼 사본의 리비전은 2, 같은 사본의 지정을 해제한 뒤는 3이다. `inherit`로 돌아오는 언어는 상위 `project`의 한국어다. `base`가 다르면 `context.revision`이 `["base"]`에 반환된다.
- `--json`은 `protocolVersion`, `requestId`, `ok`와 `value` 또는 `error`를 반환한다. 아래는 위 명령에서 해당 경로의 값 전체를 발췌한 결과다. 요청별 식별자는 매번 달라진다.

### `inspect.json`의 `value.node`

```json
{
  "scope": "play",
  "key": "locale.language",
  "type": "string",
  "value": "ko-KR",
  "provider": "project",
  "path": [
    "play",
    "project"
  ],
  "reads": [],
  "readers": [
    "item.name",
    "inventory.remaining",
    "inventory.equip",
    "ui.direction",
    "font",
    "voice",
    "subtitle",
    "image"
  ],
  "possible": []
}
```

`trace.json`의 `value.node.message`는 화면 문구를 만든 영구 ID와 원문 위치를 가리킨다. `value.trace`에는 `inventory.remaining`, `locale.language`, `inventory.count`가 이 순서로 있다. `subtitle.json`에서는 실제로 선택한 분기에서 `locale.subtitleLanguage`가 `follow`이므로 `locale.language`도 읽는다.

```json
{
  "id": "loc_0003",
  "object": "remaining",
  "field": "value",
  "sourceRevision": 1,
  "file": "examples/reactive-context/source.ts",
  "path": [
    "objects",
    1,
    "children",
    1,
    "value"
  ],
  "requested": "ja-JP",
  "locale": "ja-JP",
  "skipped": []
}
```

### `batch.json`의 `value.views[2]`

```json
{
  "id": "previewJa",
  "kind": "preview",
  "values": {
    "locale.language": "en-US",
    "ui.theme": "light",
    "ui.size": 24,
    "item.name": "Iron Sword",
    "inventory.remaining": "2 items left",
    "inventory.equip": "Equip",
    "voice": "en-US",
    "subtitle": "Iron Sword equipped.",
    "image": "en-US"
  }
}
```

`value.affected`에 `previewJa` 하나만 있다. `changed`는 결과가 달라진 키, `providers`는 공급자가 바뀐 키, `evaluated`는 실제로 계산한 파생 키다. `override.json`에서 영어 전환 후 방향은 계속 왼쪽에서 오른쪽이므로 `ui.direction`은 평가 목록에만 나타난다.

### `validate.json`의 `value`와 번역 가져오기

```json
{
  "revision": 1,
  "action": "validate",
  "coverage": {
    "total": 5,
    "approved": 5,
    "missing": 0,
    "needsReview": 0
  }
}
```

`edited.translations.json`의 한 행만 가져오면 `translated.json`에서 영어 이름만 `Blade`로 바뀐다. 승인 수는 카탈로그에 기록한 상태를 센다. 예제 번역을 제3자가 검수했음을 뜻하지 않는다.

### `reject.json`의 `error`

```json
{
  "kind": "rejection",
  "code": "context.range",
  "phase": "validation",
  "path": [
    "changes",
    0,
    "value"
  ],
  "context": {
    "id": "ui.textScale"
  }
}
```

배율 9는 허용 범위 0.75~2를 벗어나 종료 코드 1이 나온다. 예제의 다른 호출은 모두 종료 코드 0이다. 이 실패로 사본의 리비전과 플레이 상태가 바뀌지 않는다.

## 저장소 밖에서 SDK와 CLI 대조하기

루트에서 `npm run package:core`와 `npm --prefix packages/cli run build`를 차례로 실행하면 두 설치 파일이 생긴다. `npm run test:consumer`와 `npm --prefix packages/cli run test:consumer`를 이미 실행했다면 이 단계는 끝난 상태다. 다음 코드는 캐시에 있는 의존성과 두 설치 파일만 사용한다.

```sh
set -e -o pipefail
core="$PWD/artifacts/everlight-engine-$(node -p "require('./package.json').version").tgz"
cli="$PWD/artifacts/cli/$(node -p "require('./artifacts/cli/build.json').tarball")"
consumer="$(mktemp -d)"
printf '%s\n' "$consumer"
(
  cd "$consumer"
  printf '%s\n' '{"private":true,"type":"module"}' > package.json
  npm install --offline --ignore-scripts --no-audit --no-fund --no-package-lock "$core" "$cli"
  file=node_modules/@everlight/cli/examples/forge.context.json
  node_modules/.bin/everlight preview context --read-only -f "$file" --json > preview.json
  node --input-type=module - "$file" <<'CHECK'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { openContextTools } from 'everlight-engine/context-tools'
const read = file => JSON.parse(readFileSync(file, 'utf8'))
const tool = openContextTools(read(process.argv[2]), { access: 'read' })
const preview = tool.run({ action: 'preview' })
assert.deepEqual(preview, read('preview.json').value)
assert.deepEqual(preview.views.map(view => view.values['item.name']), ['철검', 'Iron Sword', '鉄の剣'])
tool.dispose()
console.log('PASS', preview.views.map(view => view.id))
CHECK
)
```

세 범위 `play`, `previewEn`, `previewJa`가 순서대로 출력된다. 이 검사에서 비교하는 값은 요청마다 달라지는 `requestId`를 제외한 `value` 전체다. [설치형 CLI 시험](../../../packages/cli/tests/context-consumer.mjs)은 상속과 거절, 번역 시트 왕복도 검사한다. [설치형 SDK 시험](../../../tests/context-package.mjs)은 내보낸 스키마 10개를 공개 검증기와 대조한다.

## 캔버스에서 재현하기

1. `npm --prefix packages/editor run dev`로 편집기를 연다. **도구 추가 → 컨텍스트 · 번역**에서 **컨텍스트 문서 열기**로 위 `context.json`을 연다.
2. **범위 계층**에서 `previewJa`를 선택한다. `inventory.remaining`과 `subtitle` 각각에서 **의존성 추적**을 누른다. 공급자와 읽기 경로, 실제 사용한 언어를 위 응답과 대조한다.
3. `ui.textScale`을 9로 재정의해 범위 오류를 확인한다. `locale.language`를 `en-US`로 바꾸면 오른쪽 카드만 영어가 된다. **상속 복원**을 누르면 이 카드는 한국어가 된다. 플레이 범위에는 재정의 버튼이 비활성화된다.
4. **번역** 탭에서 `en-US`를 검증하고 **번역 내보내기**로 시트를 받는다. 위에서 만든 `edited.translations.json`을 **번역 가져오기**로 읽는다. **사본 저장**으로 별도 문서를 내려받고 패널을 닫는다. 원본 파일과 편집기 언어, 실행 중이던 월드는 바뀌지 않는다.

## AI와 호스트 권한

`openContextTools(document, { access: 'read' })`는 조회·추적·검증·내보내기만 허용한다. 사본에서 설정도 바꾸려면 `preview`를 사용한다. 이때 미리보기 바깥에 영향을 주는 변경은 거절된다. 번역 가져오기는 `author`가 필요하다. 기본값은 `author`이므로 비신뢰 호출의 호스트는 권한을 명시한다. 요청에는 호스트 역할을 넣을 수 없다.

CLI의 `--read-only`는 파일과 세션에 대한 변경을 제한하고 사본 미리보기는 허용한다. `import localization`은 `edit` 권한까지 요구한다. 코드와 자원 핸들은 사본에 담기지 않는다. 도구가 연결할 수 있는 연산은 기본 연산과 함께 전달된 카탈로그의 메시지다.

[SDK 시험](../../../tests/context-workbench.test.ts) · [CLI 프로세스 시험](../../../packages/cli/tests/context.test.ts) · [설치형 CLI 시험](../../../packages/cli/tests/context-consumer.mjs) · [편집기 브라우저 대조](../../../packages/editor/tests/context.mjs)
