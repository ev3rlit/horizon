# 사본에서 실행하는 명령 예제

[설치 안내](../README.md)대로 두 패키지를 설치한 프로젝트 루트에서 Bash로 실행한다. 아래 준비 단계는 `everlight`가 들어 있는 디렉터리를 PATH에 추가하고 새 폴더로 이동한다. 이후 예제는 그 안의 사본만 사용한다. 모든 파일 경로는 선택한 프로젝트 기준이다. 현재 디렉터리를 유지하고 싶으면 [자동 예제](../examples/walkthrough.sh)를 사용한다.

```sh
set -o pipefail
export PATH="$PWD/node_modules/.bin:$PATH"
cliExamples="$PWD/node_modules/@everlight/cli/examples"
demo=$(mktemp -d)
cp -R node_modules/everlight-engine/works "$demo/works"
cp -R node_modules/@everlight/cli/examples "$demo/examples"
mkdir -p "$demo/worlds/relief"
cp node_modules/everlight-engine/worlds/relief/stokksnes.r16.gz "$demo/worlds/relief/"
cp node_modules/everlight-engine/worlds/01-boreal.json "$demo/worlds/"
cd "$demo"
pwd
```

## 먼저 실행할 수 있는 기능 찾기

```sh
everlight get contexts --json
everlight get resources --json
everlight get verbs --resource entity --json
everlight describe resource entity --json
everlight describe verb query --json
everlight find capabilities --query 'heat pace'
everlight describe capability traveller --json
everlight get operations --json
everlight get schemas --json
everlight get schema entity-query --json
everlight get schema command --verb inspect --resource entity --pass-through > inspect.command.schema.json
everlight get schema response --verb inspect --resource entity --pass-through > inspect.response.schema.json
everlight get schema session-event --pass-through > event.schema.json
everlight help set feature
```

리소스는 명령의 대상이다. `ent`·`entities`는 정규 이름 `entity`로 해석된다. `capability`는 게임 조각을 만드는 등록 기능이고 `operation`은 수식에서 사용할 수 있는 수치 연산이다. `get contexts`는 선택한 프로젝트와 호스트 권한을 표시한다.

요청을 생성하는 도구에는 `command` 스키마를, 일반 JSON 응답을 읽는 도구에는 `response` 스키마를 제공한다. 두 선택자를 생략하면 공통 형식만 받는다. `--verb`와 `--resource`를 함께 지정하면 해당 동작의 식별자·인자·세션 조건과 성공 결과가 반영된다. 실패 응답에는 코어 오류와 선택적인 원문 위치·관찰 결과가 들어간다. NDJSON으로 구독할 때는 줄마다 `session-event`를 사용한다.

### 엔진 사용법 찾기

`guide`는 엔진 가이드이고 `api`는 TypeScript에서 가져다 쓰는 모든 공개 선언이다. 함수뿐 아니라 메서드, 타입, 객체의 필드와 상수도 나온다.

```sh
everlight get guide
everlight find guide 'vegetation placement'
everlight describe guide start
everlight describe guide scene#3
everlight get api
everlight get api --module gameplay
everlight find api grant --module gameplay --kind method
everlight describe api AbilitySystem.grant,AbilitySystem.revoke,CastSpec.triggers
everlight describe api cast,effect --module gameplay
```

처음이라면 `describe guide start`로 작은 게임을 하나 만들어 본다. `describe guide`는 짧은 가이드는 전체를, 긴 가이드는 소개와 절 목록을 보여 준다. 절은 `scene#3`처럼 번호로 연다. 검색어를 자동 번역하지 않으므로 영어 기술어나 공개 심벌명으로 먼저 검색한다. 결과가 적으면 단어를 줄이거나 문서에 쓰인 원문으로 찾는다.

`get api --module`은 함수, 메서드가 있는 객체, 타입과 상수로 나눠 보여 준다. `describe api`에 객체 이름을 넣으면 생성자, 메서드와 필드가 나오고 `객체.메서드`를 넣으면 시그니처, 관련 타입, 실제 호출 예와 관련 가이드가 나온다. 같은 이름이 여러 모듈에 있으면 `--module`로 좁힌다. `import: Type only`로 표시된 이름은 값으로 가져올 수 없으며 다른 호출이 돌려주는 객체의 타입이다. `webglScene()`처럼 괄호로 끝나는 이름은 그 호출이 돌려주는 이름 없는 객체다. `--kind`에는 `function`, `class`, `method`, `property`, `type`, `interface`, `enum`, `object`, `constant`를 쓴다.

### 배포에 포함한 연산과 제외한 연산 확인하기

`everlight-engine/bundle`의 빌드 계획이나 검증 결과에서 보고서를 `report.json`으로 저장했다면 `everlight describe bundle math.sin@1 --file report.json --json`으로 해당 판의 제공자를 찾는다. 연산 대신 `wave`처럼 빌드에 넘긴 선언 ID를 쓰면 그 선언이 사용하는 항목을 볼 수 있다. `--offset`은 건너뛸 개수이고 `--limit`은 한 번에 받을 개수다. 기본값은 10건이며 최대 100건이다.

`kept`의 `origin.path`는 원본 위치이고 `origin.document`는 컴파일한 문서의 위치다. `witness`는 시작점에서 해당 호출까지 이어지는 경로다. `removed`는 계획에서 제외한 항목이다. 결과 파일에도 없는지 확인하려면 `status`가 `verified`인 보고서에서 `absentInOutput`을 본다. `pending`은 아직 출력 파일을 검증하기 전이다.

명령은 로컬 파일의 형식과 내용 지문을 검사한다. `bundle.mismatch`가 나오면 같은 빌드의 원본 보고서를 다시 저장한다. `bundle.missing`이면 제공자의 버전이 포함된 전체 키나 선언 ID를 확인한다. 조회 중에는 보고서가 가리키는 코드를 실행하지 않는다.

### 가이드에서 예제의 실행 근거까지 따라가기

검은 모래가 있는 해안을 만들 때는 `find guide`에서 시작한다. 절 번호 대신 `rendering/shore#resolve`처럼 가이드에 붙인 키를 쓰면 절이 이동해도 다시 열 수 있다. `describe guide`의 `links`에서 관련 API와 예제로 이동한다. `describe api`는 가이드에서 소개한 절을 `guideRefs`에, 실제 호출을 포함하는 예제를 `exampleRefs`에 표시한다.

```sh
everlight find guide 'temporalResolve'
everlight describe guide 'rendering/shore#resolve'
everlight describe api temporalResolve --module @everlight/rendering/features
everlight get examples --module @everlight/rendering/features
everlight find example --api '@everlight/rendering/features#waterShading' --limit 1 --offset 0 --json
everlight find example --api '@everlight/rendering/features#terrain'
everlight describe example rendering/water/calm --json
everlight describe example shore@base,shore@default --json
everlight describe example passage@temporal,passage@frame-temporal --json
everlight find example --module gameplay --api grant --json
```

`find example`은 검색어, `--api`, `--module`을 함께 쓸 수 있다. `terrain`처럼 여러 공개 선언에 해당하는 이름은 모듈을 지정한다. `--api`가 있으면 `callCount`는 서로 다른 호출 위치 수이고 `call`은 첫 위치와 경유한 함수다. 목록과 검색은 기본 10건이며 `--limit`은 1~100, `--offset`은 건너뛸 개수다. `index.fileHash`가 바뀌면 첫 페이지부터 다시 읽는다.

`calm`도 지형 검색 결과에 나온다. 공통 함수에 `terrain()`이 있지만 이 예제는 `ground`를 생략해 그 분기가 `excluded`다. `candidate`는 소스에서 막힌 조건이 없는 경로이고 `unknown`은 정적으로 판단할 수 없는 경로다. `describe example`의 `calls`는 소스의 경로를, `checks`는 선택한 변형의 발행 당시 관측을 보여 준다. 예를 들어 `shore@base`는 기본 보간을 유지하고 `shore@default`는 시간축 복원으로 교체한다. 변형을 생략하면 `default`를 연다.

검사 결과는 `matched`(기대 일치), `failed`(불일치 또는 오류), `stale`(입력 변경 또는 확인 불가), `unverified`(결과 없음)로 구분한다. 거부를 기대한 검사는 `matched`와 `observed.outcome: rejected`가 함께 나온다. 기록 장치에 제출한 결과와 실기 측정도 구분한다. 조회는 검사나 예제 코드를 실행하지 않는다.

`index.origin`과 `index.path`에서 실제로 읽은 색인을 확인한다. `sourceAccess: reference`의 경로는 원본 저장소 기준이다. 프로젝트가 다른 엔진 버전을 선택했다면 `--project`로 발행본이 있는 루트를 지정한다. 형식 2로는 기존 API와 가이드를 조회할 수 있다. 예제 조회에는 형식 3과 호환 CLI가 필요하다. 선택된 색인이 손상되면 `api.index` 오류와 원인을 확인한다.

저장소의 `npm run build:core`는 예제를 실행하지 않아 검사 결과가 `unverified`다. 실행 근거가 필요할 때는 저장소 루트에서 다음 두 명령을 순서대로 실행한다. 첫 명령이 실패하면 로그와 보고서의 차이를 먼저 확인한다.

```sh
node --import tsx scripts/check-api-examples.mjs --output artifacts/example-checks/checks.json
node --import tsx packages/capability/src/main.ts --checks artifacts/example-checks/checks.json --output dist/core/api.json
```

이후 `passage@temporal`의 `matched`는 `frame.position`이 없어 컴파일이 거부된 결과와 일치한다는 뜻이다. `shore@default`의 `recording`은 두 프레임이 기록 장치에 제출됐다는 뜻이다. GPU 화질과 비용은 따로 측정해야 한다. 변경 뒤에는 색인을 다시 만들어야 이전 결과의 `stale` 여부가 반영된다.

### VAST WILDERNESS에서 대규모 식생 배치와 부분 전송 찾기

[식생 가이드](../../../docs/guides/rendering/wilderness.ko.md)에서 `vegetation placement`로 군락 배치, `LOD transition`으로 피복 전환, `incremental upload`로 전송 비용을 찾는다. 가이드의 `links`에서 공개 경로를 가져와 예제의 실제 호출 위치까지 확인한다.

```sh
everlight find guide 'large scale instancing' --limit 3
everlight describe guide 'rendering/wilderness#residency' --json
everlight describe api '@everlight/rendering/host#farSpace.changedWords'
everlight find example --api '@everlight/rendering/features#farSurface.white'
everlight describe example vast-wilderness@default,vast-wilderness@extreme --json --read-only
everlight describe example vast-wilderness@forest,vast-wilderness@flight --json --read-only
```

`default`와 `extreme`은 같은 초원의 개별 잎과 이삭 거리만 바꾼다. `forest`와 `flight`는 각각 숲길과 이동 중인 카메라다. `checks[].observed.facts`의 `input`에서 설정을 먼저 읽고 `frame-0`과 `frame-1`의 `candidates`, `visibleLeaves`, `cellBytes`를 비교한다. `cellBytes`는 이름이 `Cells`로 끝나는 버퍼 쓰기만 더한 값이다. 0이어도 다른 전송과 그리기는 남는다.

[기록 검사](../../../examples/rendering/meadow/checks.ts)는 WGSL 11개 변형과 GLSL 숲길·×8에서 3840×2160으로 두 프레임을 제출한다. 실시간 장면과 지형·수목 조사, 선별과 렌더 그래프를 공유한다. `preload=false`로 정적 이미지와 정점 업로드를 생략하고 셰이더는 실행하지 않는다. `ran`은 제출한 패스 이름이고 GPU 시간은 실기에서 수집한다.

### BASALT REACH에서 셰이더 연결과 회전 비용 찾기

[D22 제작 가이드](../../../docs/guides/rendering/basalt.ko.md)는 `shader pass bindings`에서 호스트가 쓰는 텍스처와 셰이더 모듈을 직접 연결한다. `stable instance slots`는 카메라를 조금 돌릴 때 버퍼 대부분을 다시 쓰는 문제를 다룬다. 이삭 외곽은 `plume coverage`, 수면의 밝은 띠는 `shoreline reflection`, 이동 중 끊김은 `moving camera profiling`으로 찾는다.

```sh
everlight find guide 'shader pass bindings' --limit 3
everlight find guide 'stable instance slots' --limit 3
everlight describe guide 'rendering/basalt#composition,rendering/basalt#slots' --json
everlight describe api '@everlight/rendering#module,@everlight/rendering#read,@everlight/rendering#sampler'
everlight describe api '@everlight/rendering/host#HostContext.generation,@everlight/rendering/host#HostContext.afterSubmit'
everlight find example --api '@everlight/rendering/host#farSpace.changedWords'
everlight describe example basalt-reach@default,basalt-reach@turn,basalt-reach@crossing --json --read-only
```

`describe example basalt-reach`는 기본 변형만 연다. `find example basalt --json`의 `variants`에서 비교할 이름을 찾아 `@` 뒤에 지정한다. `calls`에서 [변경 구간 계산](../../../examples/rendering/basalt/residency.ts)과 [실제 버퍼 쓰기](../../../examples/rendering/basalt/scene.ts)를 대조한다. `checks`에 관측이 있다면 같은 `profile`을 골라 `observed.facts`에서 `input`을 먼저 읽는다. `frame-1`의 `rootBytes`와 `rootWrites`를 `visibleBytes`와 비교한다. `default`는 바람과 높이 등만 바꾼 경우, `turn`은 같은 시각에 조금 회전한 경우, `crossing`은 같은 경로의 서로 떨어진 두 위치다.

[기록 검사](../../../examples/rendering/basalt/checks.ts)는 4K 두 프레임에서 `Roots`로 끝나는 버퍼에 쓴 양을 합산한다. 이 값이 0이어도 렌더링은 계속된다. 셰이더 실행 시간과 화면 품질은 [별도 실기 기록](../../../examples/rendering/basalt/verification.ko.md)에서 확인한다.

### 엔진 함수만 찾기

`function`은 위의 `api` 가운데 함수만 다룬다. 빌드할 때 소스에서 만든 목록을 읽으므로 설치한 엔진에 실제로 있는 함수만 나온다.

```sh
everlight get functions
everlight get functions --module composition
everlight find function 'temporary amount' --module composition --limit 5
everlight find function --returns Condition --accepts Expression --module composition
everlight describe function spawn,despawn --json
```

`get`은 모듈마다 용도와 함수 개수를 보여 준다. `--module`을 지정하면 그 모듈의 모든 함수를 반환 타입별로 묶어 설명 첫 문장과 함께 보여 준다. 함수 이름을 모를 때는 여기서 고른다. 설명이 없는 함수는 `undescribed`에 이름만 나온다. `find`는 이름과 설명에서 같은 낱말을 찾아 시그니처와 설명 첫 문장을 보여 준다. `describe`는 관련 타입, 실제 호출 예, 다른 공개 경로와 소스 위치까지 보여 준다. 설명은 영어이므로 영어로 검색한다. 이름이 같은 함수가 여러 모듈에 있으면 모두 나오며 `composition#sequence`처럼 모듈을 붙여 하나를 고른다.

### 저장 전에 옵션 조합 검사하기

입력 파일을 열지 않고 명령을 저장할 때도 옵션 사이의 조건을 검사한다. 예를 들어 `convert`에는 `--to`가 필요하고, 두 수치를 더하는 `sum`에는 `--with`가 필요하다. `f32le` 바이너리를 읽는 명령에는 `--sample-rate`와 `--channels`를 둘 다 지정한다.

```sh
everlight help query meter
everlight get schema command --verb query --resource meter --pass-through > pcm.command.schema.json
everlight query meter -f examples/music.meter.yaml --pcm music.f32 \
  --encoding f32le --sample-rate 48000 --channels 2 --emit-command > pcm.command.json
everlight validate command -f pcm.command.json --json
code=0
everlight compose measure convert --stdin --emit-command --json > incomplete.json || code=$?
test "$code" -eq 1
node -e "const a=require('node:assert/strict'), e=require('./incomplete.json').error
  a.equal(e.code,'input.required')
  a.deepEqual(e.path,['arguments','to'])"
```

이 단계에서는 `music.f32`가 없어도 된다. 파일 내용과 범위, 다른 문서와의 연결은 실제 실행 시 검사한다. 여러 명령을 연결하면 `run pipeline`이 첫 단계를 실행하기 전에 모든 단계의 옵션을 검사한다.

## 파일명과 문서 종류로 검증기 찾기

`get schema`는 CLI의 명령, 응답과 선언 스키마를 제공한다. 엔진에서 파일을 여는 규칙은 `schema-set`에 있다. `get document-types`와 `export document-type`은 `-f`를 생략하면 설치된 엔진의 표준 모음을 사용한다. 아래 항구 프로젝트에서는 `.arrangement.yaml`과 `.music.json`이 같은 검증기를 가리킨다.

```sh
everlight compile schema-set --pass-through > builtin.schemaSet.json
everlight get document-types --pass-through > builtin-types.json
everlight validate schema-set -f examples/harbor.schemaSet.yaml --pass-through |
  everlight inspect schema-set --stdin --pass-through > harbor-types.json
everlight explain schema-set -f examples/harbor.schemaSet.yaml --pass-through > harbor-type-edits.json
everlight query document-type -f examples/harbor.schemaSet.yaml \
  --filename dusk.arrangement.yaml --pass-through > dusk-type.json
everlight query document-type -f examples/harbor.schemaSet.yaml \
  --filename dusk.arrangement.yaml --tag soundtrack --pass-through > cue-type.json
everlight export document-type arrangement -f examples/harbor.schemaSet.yaml --pass-through > dusk.schema.json
everlight export document-type music --pass-through > music.schema.json
node -e "const a=require('node:assert/strict')
  a.equal(require('./harbor-types.json').schemas.id,'Harbor')
  a.equal(require('./dusk-type.json').id,'arrangement')
  a.equal(require('./cue-type.json').id,'cue')
  a.deepEqual(require('./dusk.schema.json'),require('./music.schema.json'))"
```

`--tag`는 문서 루트의 `kind` 값이다. 등록된 값이 있으면 파일명보다 우선한다. `--filename`은 파일을 열지 않고 이름만 검사한다. 두 기준에 맞는 항목이 없으면 `null`을 반환한다. `--inspector`로 `inspect schema-set`의 `id`, `entries`와 `steps`를 읽을 수 있다. `explain schema-set`은 교체·삭제한 항목의 이전 원문 범위도 보여 준다.

### 표준 모음에서 프로젝트용 별칭 만들기

기본 모음에서 `emission`을 제외하고 `arrangement`를 음악 파일의 별칭으로 추가한다. 이어서 같은 이름을 재생 기록에 연결하고, 마지막에 적용된 참조를 독립 선언으로 꺼낸다.

```sh
everlight create schema-set Deck --base standard --pass-through |
  everlight compose schema-set --stdin --remove emission --pass-through > deck-base.schemaSet.json
everlight create document-type arrangement --key music --pass-through |
  everlight compose schema-set -f deck-base.schemaSet.json --with - --pass-through > deck.schemaSet.json
everlight create document-type arrangement --key soundtrack --tags '["deck.score"]' --pass-through |
  everlight compose schema-set -f deck.schemaSet.json --replace - --pass-through > updated.schemaSet.json
everlight export document-type arrangement -f updated.schemaSet.json --emit reference --pass-through |
  everlight create schema-set Scores --with - --pass-through > scores.schemaSet.json
everlight get document-types -f deck.schemaSet.json --pass-through > deck-types.json
everlight query document-type -f scores.schemaSet.json --tag deck.score --pass-through > deck-score.json
node -e "const a=require('node:assert/strict'), entries=require('./deck-types.json')
  a(!entries.some(e=>e.id==='emission'))
  a.equal(entries.find(e=>e.id==='arrangement').key,'music')
  a.equal(require('./deck-score.json').key,'soundtrack')"
```

`create schema-set`은 `--base standard`를 생략하면 빈 모음에서 시작한다. `--with`에는 참조, 편집, 중첩한 모음 또는 순서가 있는 배열을 쓸 수 있다. `--replace`에는 바꿀 항목과 같은 ID의 참조를 준다. `--tags`를 생략한 별칭은 파일명에만 반응한다. `--key`가 가리키는 검증기는 호스트에서 미리 등록해야 한다. 선언에서 지정한 코드나 주소를 읽어 오지 않는다.

### 최종 정의를 찾아 파일 구조 확인하기

`resolve document-type`은 지정한 모음에서 현재 유효한 선언의 원문 범위를 돌려준다. `validate document-type`에서 `-f`는 모음이고 `--input`은 검사할 문서다. 모음을 생략하면 표준 모음에서 찾는다. 아래는 `.game.yaml`의 파일 구조를 확인한 다음 실제 게임으로 연결하는 예제다.

```sh
everlight resolve document-type arrangement -f examples/harbor.schemaSet.yaml \
  --pass-through > arrangement-origin.json
everlight validate document-type -f examples/harbor.schemaSet.yaml \
  --input examples/harbor.game.yaml --pass-through |
  everlight validate game --stdin --json > harbor-check.json
everlight validate document-type replay --input examples/ferry.replay.json --json > ferry-shape.json
node -e "const a=require('node:assert/strict')
  a.deepEqual(require('./arrangement-origin.json').source.source,['parts',2])
  a.equal(require('./harbor-check.json').value.valid,true)
  a.equal(require('./ferry-shape.json').value.key,'replay')"
```

문서 형식 ID를 지정하면 그 검증기를 쓴다. 생략하면 문서의 `kind`, 파일명 순서로 확인한다. 둘 다 없거나 모음에 맞는 항목이 없으면 `document-type.unmatched`로 종료한다. 특히 표준 입력의 배열에는 `replay`처럼 형식을 직접 지정한다. 구조 검사는 선언의 필드와 값만 확인한다. 다른 이름과의 연결, 단위 관계, 실행 조건은 이어서 해당 리소스의 `validate`로 검사한다.

## 편집 중인 파일에 프로젝트 스키마 적용하기

`complete source`와 `diagnose source`의 `--schemas`는 이 요청에 사용할 형식 모음을 받는다. 다음 예는 빈 `.spark.json`에서 방출 지점의 필드를 제안받고, 내용을 채운 뒤 같은 규칙으로 진단한다.

```sh
everlight create document-type spark --key emission --pass-through |
  everlight create schema-set Dock --with - --pass-through > dock.schemaSet.json
printf '{}' > foam.spark.json
everlight complete source -f foam.spark.json --offset 1 --schemas dock.schemaSet.json --json > foam-suggestions.json
cp examples/deck.emission.json foam.spark.json
everlight diagnose source -f foam.spark.json --schemas dock.schemaSet.json --json > foam-check.json
node -e "const a=require('node:assert/strict')
  a.deepEqual(require('./foam-suggestions.json').value.map(item=>item.label),['space','position','normal','seed'])
  a.equal(require('./foam-check.json').value.valid,true)"
```

`--schemas -`로 형식 모음을 전달할 때는 편집 중인 파일에 `-f`를 쓴다. 편집 진단은 문서에 문제가 있어도 `value.valid`와 `diagnostics`를 반환한다. 모음 자체를 연결할 수 없으면 해당 파일의 오류로 명령이 실패한다. `kind`를 빠뜨린 악보처럼 연결 검사가 필요한 초안은 파일명으로 완성 후보를 찾더라도 진단이 게임 기준으로 나올 수 있다. 이때 `validate document-type`으로 해당 파일의 구조를 확인한다.

## 등록한 패키지를 골라 의존성 확인하기

```sh
everlight get packages --json
everlight find packages --query grove.empty
everlight describe package gameplay.harvest
everlight select package gameplay.harvest --release 1 --pass-through |
  everlight compose plugins -f works/grove.plugins.yaml --with - --pass-through |
  everlight validate plugins --stdin --pass-through > picking.plugins.json
everlight explain plugins -f picking.plugins.json --json
everlight resolve plugins -f works/orchard.plugins.yaml --pass-through > orchard.lock.json
everlight verify plugins -f works/orchard.plugins.yaml --against orchard.lock.json --json
```

`package`와 `plugin`은 같은 리소스다. `select`에는 정수 버전을 명시한다. 선택 파일에는 요구하는 패키지만 기록한다. `compose`는 두 파일의 요청을 순서대로 합치고, 의존성·버전·기능 이름 충돌을 검사한다. 합성한 선택 파일을 다시 입력으로 쓸 수 있다.

`resolve`가 출력하는 잠금 파일에는 의존 항목이 먼저 나오고 같은 항목은 한 번만 들어간다. 위 과수원 예제의 순서는 `simulation.forest`, `gameplay.harvest`, `genre.orchard`다. `verify`는 저장한 순서와 버전을 비교한다. 같은 버전의 구현이 바뀌었는지는 확인할 수 없다. 재현에 필요한 규칙과 입력은 컴파일된 시나리오로 보관한다.

### 선택 파일로 게임과 시나리오 실행하기

```sh
forest=works/grove.plugins.yaml
orchard=works/orchard.plugins.yaml
story=works/orchard.scenario.yaml
everlight inspect entity Pear -f works/grove.compose.yaml --plugins "$forest" --at 3s --json
everlight preview source -f "$story" --plugins "$orchard" --at 3s --json
everlight inspect entity Pear -f "$story" --plugins "$orchard" --at 3s --json
everlight compile scenario -f "$story" --plugins "$orchard" --pass-through > orchard.ir.json
everlight verify replay -f "$story" --plugins "$orchard" --against orchard.ir.json --at 3s
everlight replay scenario -f orchard.ir.json --at 3s --trace --json
printf 'version: 1\ncompose:\n  - use: ha' |
  everlight complete source --stdin --plugins "$orchard" --json |
  node -e "require('node:assert/strict').equal(JSON.parse(require('node:fs').readFileSync(0, 'utf8')).value[0].label, 'harvest')"
```

3초에 성목 6그루, 묘목 4그루가 있다. 숲의 열매는 8개다. 과수원은 1.5초와 2.5초에 하나씩 따서 6개가 남는다. `--plugins`는 현재 요청의 `compose`에 사용할 기능 목록을 선택한다. 다른 명령이나 세션에 선택 설정이 남지 않는다. 파일 경로를 주거나 `--plugins -`로 검증한 선택을 전달한다. 선택 자체를 표준 입력으로 검증할 때는 `validate plugins --stdin`을 사용한다.

시나리오 편집과 의도 검사에 같은 파일을 지정할 수 있다. 별도의 합성 선언과 재생을 대조할 때는 `verify replay`에 비교 대상의 `--against-plugins`를 추가한다. 컴파일된 시나리오와 저장한 세션은 원본 선택 파일 없이 재생할 수 있다.

### 편집기에서 여는 프로젝트 폴더 검사하기

폴더의 `everlight.project.json`은 월드와 게임의 시작 파일, 의존성, 작업 공간을 가리킨다. 프로젝트 조립용 레시피는 `get schema project`, 폴더 설정은 `get schema project-manifest`로 구별한다.

```sh
mkdir -p basecamp/levels
cp examples/studio/worlds/01-boreal.json basecamp/levels/boreal.json
cp works/expedition.compose.yaml basecamp/walk.yaml
cat > basecamp/everlight.project.json <<'JSON'
{
  "kind": "everlight.project", "version": 1, "id": "basecamp", "name": "설원 기지",
  "entrypoints": {"world": "levels/boreal.json", "game": "walk.yaml"},
  "dependencies": {}, "workspaces": []
}
JSON
everlight get schema project-manifest --pass-through > folder.schema.json
everlight validate project -f basecamp/everlight.project.json --read-only --json > basecamp.checked.json
everlight validate game -f basecamp/walk.yaml --read-only --json > walk.checked.json
node -e "const check=require('node:assert/strict'),r=require('./basecamp.checked.json').value
  check.deepEqual(r.manifest,require('./basecamp/everlight.project.json'))
  check.equal(require('./walk.checked.json').value.valid,true)"
```

경로는 설정 파일이 있는 폴더를 기준으로 쓴다. `validate project`는 참조한 문서의 JSON·YAML 문법과 월드 선언을 검사한다. 게임 연결은 위의 `validate game`으로 따로 점검한다. `dependencies`를 설치하거나 편집기를 실행하지 않는다.

### 선택한 기능으로 엔티티와 프로젝트 조립하기

```sh
everlight get capabilities --plugins "$forest" --json
everlight find capabilities --query trees --plugins "$orchard" --json
everlight describe capability grove --plugins "$forest"
everlight get schema composition --plugins "$orchard" --pass-through > orchard.schema.json
printf '%s' '{"trees": 2, "capacity": 15}' |
  everlight create entity Apple --with grove --plugins "$forest" --stdin --pass-through > apple.json
everlight compose game -f works/grove.compose.yaml --with apple.json --plugins "$forest" --pass-through |
  everlight simulate game --stdin --at 3s --json
everlight create project garden --with works/grove.compose.yaml --plugins "$forest"
everlight compile project -f garden.project.json --pass-through |
  everlight simulate world --stdin --at 3s --json
```

`compose game`은 합성할 두 조각에 한 선택을 적용한다. 서로 다른 선택이 필요하면 각 게임을 먼저 컴파일한 후 합친다. `create project`와 `compose project`는 선택 파일로 해석한 조각을 프로젝트에 넣는다. 저장 후에는 원본 패키지 구현을 불러오지 않는다. `compose network`에서도 게임을 해석할 때 선택을 사용할 수 있다. 전송할 필드는 `--with`로 따로 지정한다.

### 빈 엔티티로 시작해 움직임 만들기

보행자는 초마다 두 칸씩 이동한다. 달리기 선수는 보행자와 같은 거리 필드를 쓰고, 보폭과 이동 규칙만 바꿔 초마다 세 칸씩 두 번 움직인다. 두 선언을 합친 게임을 2초간 실행해 각각 네 칸과 열두 칸을 걸었는지 검사한다.

```sh
everlight create entity Walker --pass-through |
  everlight compose entity Walker --stdin --with examples/walker.parts.yaml --pass-through |
  everlight validate entity --stdin --pass-through > walker.json
everlight override entity Runner -f walker.json --with examples/runner.replacements.yaml \
  --pass-through > runner.json
everlight compose game -f walker.json --with runner.json --pass-through |
  everlight simulate game --stdin --at 2s --json > race.json
node -e "const a=require('node:assert/strict'), values=require('./race.json').value.state.values
  a.deepEqual([values['Walker.distance'],values['Runner.distance']],[4,12])"
```

`compose entity`와 `override entity`의 ID는 결과 이름이다. 두 명령 모두 원본을 그대로 두고 새 선언을 반환한다. `--with`에는 한 부품이나 배열, 표준 입력은 `-`를 지정한다. 빈 배열은 원래 멤버를 그대로 둔다.

- `compose`는 템플릿·컴포넌트·관계·규칙을 추가한다. 같은 그룹에 중복된 이름을 넣으면 `composition.duplicate`가 발생한다.
- `override`는 기존 컴포넌트·관계·이름 있는 규칙을 제자리에서 교체한다. 대상이 없으면 `composition.missing`이다. 이름 없는 규칙은 교체할 수 없다.
- 전체 템플릿과 두 명령의 부품 형식은 각각 `get schema entity`, `get schema entity-part`, `get schema entity-replacement`로 확인한다. `validate entity`는 템플릿 안의 형식과 이름 충돌을 확인한다. 다른 엔티티와의 연결이나 실행 가능 여부는 게임을 조립한 뒤 검사한다.

### 수치 타입의 독립 속성 조합하기

`create numeric`은 타입·범위·기본값을 한 객체나 배열로 받아 `create component --type`에 전달할 수 있는 수치 타입을 만든다. `compose numeric`으로 속성을 추가하고 `override numeric`으로 직접 지정한 속성을 교체한다.

```sh
printf '%s\n' '[{"max":1},{"type":"number"},{"default":0.4},{"min":0}]' |
  everlight create numeric --stdin --pass-through > gauge.type.json
printf '%s\n' '{"default":0.8}' |
  everlight override numeric -f gauge.type.json --with - --pass-through > gauge.filled.json
printf '%s\n' '{"immutable":true}' |
  everlight compose numeric -f gauge.filled.json --with - --pass-through |
  everlight create component Charge --type - --pass-through > gauge.column.json
node -e "const a=require('node:assert/strict')
  a.deepEqual(require('./gauge.column.json').schema,{type:'number',min:0,max:1,default:0.8,immutable:true})
  a.equal(require('./gauge.type.json').default,0.4)"
```

`default`·`initialize`·`computed`는 한 필드에서 같은 자리를 쓴다. 두 개를 공급하면 `field.duplicate`, 공급한 적이 없는 속성을 교체하면 `field.missing`이다. 배열 안의 `{"kind":"override","item":{"default":0.8}}`은 원래 속성 앞에도 올 수 있다. `get schema numeric-part`에서 허용한 속성을 확인한다.

### 수치 타입을 구조체의 필드로 조립하기

`create property`는 필드에 이름을 붙인다. `create struct`와 `compose struct`에는 필드, `{"kind":"constraint","condition":…}` 형태의 제약, 완성된 구조체 또는 이를 섞은 배열을 넣을 수 있다. 다른 구조체를 필드로 감싸려면 먼저 `create property`를 거친다. `--condition`에는 `create predicate`의 결과나 그 배열을 준다.

```sh
printf '%s\n' '{"type":"number","min":0,"default":70}' |
  everlight create property current --stdin --pass-through |
  everlight create struct --stdin --pass-through > reserve.base.json
printf '%s\n' '{"type":"number","exclusiveMin":0,"default":100}' |
  everlight create property maximum --stdin --pass-through > reserve.maximum.json
cat > reserve.limit.yaml <<'YAML'
kind: not
condition:
  kind: above
  left: { kind: ref, component: Reserve, path: [current] }
  right: { kind: ref, component: Reserve, path: [maximum] }
YAML
everlight compose struct -f reserve.base.json --with reserve.maximum.json \
  --condition reserve.limit.yaml --pass-through |
  everlight create component Reserve --type - --pass-through > reserve.column.json
node -e "const a=require('node:assert/strict'), s=require('./reserve.column.json').schema
  a.deepEqual(Object.keys(s.fields),['current','maximum'])
  a.equal(s.constraints.length,1)"
```

공개 `struct` 함수는 필드 이름을 정렬하고 제약의 선언 순서를 유지한다. 같은 이름의 필드는 `field.duplicate`로 거절된다. 필드 참조와 초기값이 제약을 만족하는지는 실제 배치를 포함한 `create game`에서 확인한다.

### 같은 배치에서 지정한 초기값 교체하기

`create values`는 컴포넌트 한 개에 공급할 값을 만든다. `compose entity`로 서로 다른 필드를 합칠 수 있다. 이미 공급한 필드를 바꿀 때는 같은 이름으로 `override entity`를 호출한다. 아래에서는 `maximum`을 유지하며 `current`만 45에서 47로 바꾼다.

```sh
printf '%s\n' '{"type":"struct","fields":{"current":{"type":"integer","min":0},"maximum":{"type":"integer","min":1}}}' |
  everlight create component Health --type - --pass-through > medic.health.json
printf '%s\n' '{"current":45,"maximum":50}' |
  everlight create values Health --stdin --pass-through > medic.initial.json
everlight create entity Medic --pass-through |
  everlight compose entity Medic --stdin --with medic.health.json --pass-through |
  everlight compose entity Medic --stdin --with medic.initial.json --pass-through > medic.json
printf '%s\n' '{"current":47}' |
  everlight create values Health --stdin --pass-through |
  everlight override entity Medic -f medic.json --with - --pass-through |
  everlight create game --stdin --pass-through |
  everlight inspect component Medic.Health --stdin --json > medic.result.json
node -e "const a=require('node:assert/strict'), fields=require('./medic.result.json').value.fields
  a.deepEqual(Object.fromEntries(fields.map(f=>[f.ref.path[0],f.value])),{current:47,maximum:50})
  a.equal(require('./medic.json').values.Health.current,45)"
```

다른 이름으로 파생할 때는 `compose entity Healer -f medic.json --with medic.initial.json`처럼 새 계층에 값을 공급한다. 해당 계층에 없는 값을 교체하면 `field.missing`, 같은 필드를 두 번 공급하거나 두 번 교체하면 `field.duplicate`다. `--json`에서 `error.path`는 충돌한 두 번째 입력, `error.context.previous`는 첫 번째 입력이다. 두 위치가 원문에 있으면 `locations`에서 파일과 범위를 함께 얻는다.

### 공유 초기값을 바꾸기 전에 배치별 영향 확인하기

앞의 `Medic`에서 두 치료사를 만든다. Ada는 직접 지정한 체력 43을 쓰고 Sol은 기반의 45를 받는다. `--template Medic`을 지정하면 공유 입력을 바꾸고, 생략하면 선택한 배치만 바꾼다.

```sh
printf '%s\n' '{"current":43}' |
  everlight create values Health --stdin --pass-through |
  everlight compose entity Ada -f medic.json --with - --pass-through > medic.ada.json
printf '%s\n' '[]' |
  everlight compose entity Sol -f medic.json --with - --pass-through > medic.sol.json
everlight create game -f medic.ada.json --pass-through |
  everlight compose game --stdin --with medic.sol.json --pass-through > healers.game.json
everlight create initial-change Ada.Health.current --template Medic --value 48 --pass-through > shared.change.json
everlight plan initial-changes -f healers.game.json --with shared.change.json --read-only --json > healers.plan.json
everlight create initial-change Ada.Health.current --value 44 --pass-through |
  everlight compose initial-changes -f shared.change.json --with - --pass-through > both.changes.json
everlight edit game -f healers.game.json --with both.changes.json --pass-through > revised.healers.json
everlight get entities -f revised.healers.json --select Health.current --json > healers.after.json
node -e "const a=require('node:assert/strict')
  const rows=require('./healers.plan.json').value.items
  a.deepEqual(rows.map(r=>[r.source.ref.entity,r.before.initial,r.after.initial,r.effective]),[
    ['Ada',43,43,undefined],['Sol',45,48,0]])
  a.deepEqual(require('./healers.after.json').value.items.map(r=>r.values['Health.current']),[44,48])
  a.equal(require('./healers.game.json').templates.Medic.values.Health.current,45)"
```

`plan initial-changes`는 실행하지 않고 두 계획의 필드 입력을 대조한다. `matched`에는 개인값이 공유값을 가리는 배치도 센다. `edits`는 해당 필드에 공급한 변경 번호를 상속 순서대로 나열하고, `effective`는 최종 입력을 제공한 변경 번호다. 번호는 0부터 시작한다. 기존 입력이 우선하면 `effective`는 없다. `--offset`과 `--limit`으로 결과를 나눌 수 있다.

`edit game`은 새 선언을 출력한다. 기존 세션에는 영향을 주지 않는다. 계산 필드 편집은 `field.readOnly`로 거부한다. 잘못된 값이나 제약 충돌은 미리보기의 `locations`에서 게임과 변경 문서의 위치를 확인한다.

### 실행 중 개체를 다시 생성하고 구성을 바꾸기

앞에서 수정한 두 치료사를 세션에 배치한다. Ada를 같은 ID로 다시 만들고 Sol이 상속한 체력을 분리한 뒤 배지를 붙인다. 네 명령 모두 적용할 변경 목록을 출력한다. `compose changes`로 순서를 정한 뒤 한 번에 적용한다.

```sh
everlight create session field-team -f revised.healers.json --json > field-team.json
everlight despawn entity Ada --pass-through > leave.json
everlight export entity Ada -f revised.healers.json --pass-through |
  everlight spawn entity --stdin --pass-through |
  everlight compose changes -f leave.json --with - --pass-through > return.json
everlight detach component Sol.Health --pass-through |
  everlight compose changes -f return.json --with - --pass-through > remove-health.json
printf '%s\n' '{"type":"boolean","default":true}' |
  everlight create component Badge --type - --pass-through |
  everlight attach component Badge --to entity/Sol --stdin --pass-through |
  everlight compose changes -f remove-health.json --with - --pass-through > roster.json
everlight plan changes --session field-team -f roster.json --read-only --json > roster.plan.json
base=$(node -p "require('./field-team.json').value.revision")
everlight apply changes --session field-team -f roster.json --expected-revision "$base" --json > roster.done.json
everlight inspect entity Sol --session field-team --json > sol.json
node -e "const a=require('node:assert/strict')
  a.deepEqual(require('./roster.done.json').value,{...require('./roster.plan.json').value,applied:true})
  a.deepEqual(require('./sol.json').value.status.values,{Badge:true})"
```

`spawn entity`에는 `create game`에 배치할 때와 같은 개체 선언이나 순서가 있는 배열을 준다. 생성에 필요한 필드와 중복 ID는 현재 세계에서 검사한다. 같은 ID로 다시 생성하면 이전 핸들은 무효가 된다. `attach component Badge --to Sol`처럼 선언을 생략하면 게임에 등록된 데이터 타입을 사용한다. 상속받은 컴포넌트를 분리하고 같은 타입을 다시 붙이면 스키마의 기본값에서 시작한다. 누락된 필수값이나 이름 충돌로 한 단계가 실패하면 목록 전체가 거부된다.

### 여러 선언으로 게임 조립하기

앞에서 만든 `walker.json`과 `runner.json`으로 팀을 구성한다. 두 선수의 순서는 유지하면서 Walker의 이동 방식만 바꾼다.

```sh
everlight create game -f walker.json --fragment --pass-through > solo.game.json
everlight compose game -f solo.game.json --with runner.json --pass-through > team.game.json
everlight override entity Walker -f walker.json --with examples/runner.replacements.yaml --pass-through |
  everlight override game -f team.game.json --with - --pass-through |
  everlight simulate game --stdin --at 2s --json > fast.json
node -e "const a=require('node:assert/strict'), v=require('./fast.json').value.state.values
  a.deepEqual([v['Walker.distance'],v['Runner.distance']],[12,12])"
```

- `create game`은 입력을 생략하면 빈 게임을 만든다. `-f` 또는 `--stdin`으로 엔티티, 시스템, 질의, 관계 타입, 게임 전체, 명시적인 `{kind: override, item: …}` 조각 또는 그 배열을 읽는다. `compose game`은 첫 문서에 `--with` 문서를 순서대로 합친 뒤 연결을 검증한다. 조각의 입력 규격은 `get schema game-fragment`로 조회한다.
- `create game`, `compose game`, `override game`은 기본으로 게임 전체를 연결한다. 일부 선언을 먼저 묶을 때는 `--fragment`를 붙인다. 예를 들어 장착 관계와 카탈로그만 먼저 조립한 다음 `Stock` 개체를 추가할 수 있다. 문서 형식과 합성 충돌은 즉시 검사한다. 마지막 조립에서 `--fragment`를 빼거나 `validate game`을 실행해 실제 배치까지 확인한다. 연결에 실패한 조각으로 세션을 시작할 수 없다.
- 기능을 호출하는 `compose` 문서도 한 파일로 사용할 수 있다. `--plugins`는 이러한 문서에 적용한다. 기능이 여러 조각을 생성해도 각 호출은 한 번만 평가한다. 실패한 조각의 `locations`는 해당 호출의 `options`를 가리킨다.
- `override game`의 `--with`는 기존 ID의 엔티티나 시스템 하나 또는 배열이다. `get schema game-replacement`로 규격을 확인한다. ID가 없거나 여러 후보를 가리키면 교체할 수 없다. `create`·`compose`·`override`는 모두 게임 선언을 반환한다.
- 조립이나 연결이 실패하면 `--json`의 `error.path`에 엔진의 경로가 남는다. `locations[].file`과 `source`는 실제로 수정할 문서와 그 안의 경로다. 예를 들어 표준 입력으로 보낸 엔티티의 첫 컴포넌트에 `Health` 타입을 정의하면 `types.Health.fields.current.default` 오류는 `-`의 `components[0].schema.fields.current.default`를 가리킨다. 상속한 필드 값이 충돌하면 서로 다른 두 선언의 위치도 확인한다.

### 같은 규칙을 여러 엔티티에 적용하기

`distance`와 `stride`가 모두 있는 선수에게만 추가 이동을 적용한다. `Pace`는 1초에 두 번 한 칸씩 이동하고, `Finish`는 여기에 `lap`을 수신하면 세 칸을 더 가는 규칙을 덧붙인다. 위의 `team.game.json`에서 입력 없이 1초를 진행한다.

```sh
everlight create system Pace --query '["distance","stride"]' -f examples/sprint.rule.yaml --pass-through |
  everlight compose system Finish --stdin --with examples/lap.rule.yaml --pass-through |
  everlight validate system --stdin --pass-through > finish.system.json
everlight compose game -f team.game.json --with finish.system.json --pass-through > relay.game.json
everlight explain system Finish -f relay.game.json --json
everlight simulate game -f relay.game.json --at 1s --json > relay.json
node -e "const a=require('node:assert/strict'), v=require('./relay.json').value.state.values
  a.deepEqual([v['Walker.distance'],v['Runner.distance']],[4,8])"
```

`create system`은 규칙 한 개 또는 배열을 받는다. `compose system`은 기존 시스템의 조회 조건과 빈 결과 허용 여부를 유지하며 `--with`에 담긴 규칙을 순서대로 뒤에 붙인다. `get schema rule`과 `get schema system`으로 각각의 형식을 확인한다.

`validate system`은 선언 자체를 검사한다. 어떤 엔티티가 일치하는지, 규칙이 무엇을 읽고 쓰는지는 게임으로 연결할 때 결정한다. 일치하는 엔티티가 나중에 합류할 수 있다면 만들 때 `--allow-empty`를 지정한다. 합류한 엔티티의 주기 타이머는 그 시각에 시작한다.

### 조건을 다시 평가하는 값 찾기

```sh
everlight explain rule 'Scout#1' -f works/expedition.compose.yaml --json > cold-rule.json
node -e "const {watches,reads}=require('./cold-rule.json').value
  require('node:assert/strict').deepEqual(watches,['Scout.warmth'])
  require('node:assert/strict').ok(reads.includes('Scout.speed'))"
everlight create formula game-time --pass-through |
  everlight query formula Scout -f works/expedition.compose.yaml \
    --at 5.5s --expression - --json > elapsed.json
node -e "require('node:assert/strict').equal(require('./elapsed.json').value.value,5.5)"
```

`get rules`와 `explain rule`의 `watches`는 조건을 다시 평가하게 하는 입력이다. `reads`에는 효과가 읽는 값도 포함된다. Scout의 온기가 45 아래로 내려가면 그때의 속도로 `cold`를 출력한다. 속도만 바뀌어도 같은 출력을 반복하지 않는다. 이벤트나 주기로 동작하는 규칙은 `watches`가 없다.

관찰식 `gameTime`은 선택한 시뮬레이션의 시작부터 지난 초를 읽으며 의존성에 `$time`이 표시된다. 시각이 들어간 조건으로 동작을 예약할 때는 주기 등 평가할 시점을 명시한다.

### 연결된 규칙을 다른 게임에 사용하기

서쪽 카메라에 연결된 촬영 규칙을 꺼내 동쪽 카메라에 적용한다. 먼저 어떤 시스템이 어느 엔티티에 연결되었는지 확인한다.

```sh
survey=examples/survey.game.yaml
everlight get systems -f "$survey" --entity West --json
everlight get components -f "$survey" --entity East --json
everlight get rules -f "$survey" --system Shutter --json
everlight explain rule 'Shutter/West#shoot' -f "$survey" --json
everlight export entity East -f "$survey" --pass-through > east.camera.json
everlight export rule 'Shutter/West#shoot' -f "$survey" --pass-through |
  everlight create system Backup --query '["frames"]' --stdin --pass-through |
  everlight compose game -f east.camera.json --with - --pass-through |
  everlight simulate game --stdin --at 1s --json > backup.json
node -e "require('node:assert/strict').equal(require('./backup.json').value.state.values['East.frames'],60)"
```

- `get systems`에는 아직 연결된 엔티티가 없는 시스템도 나온다. `rules`는 선언한 규칙 수이고 `matches`는 해당 시스템과 일치하는 전체 엔티티 수다. `get rules`는 실제 연결된 규칙을 컴파일 순서로 보여 준다. `--system`과 `--entity`를 함께 지정할 수 있다.
- `get components`는 엔티티 순서로 원래 선언의 ID와 종류, 게임 안의 경로를 보여 준다. 세 목록 모두 `matched`에 필터를 통과한 전체 개수가 들어간다. `--offset`은 0부터, `--limit`은 기본 100개, 최대 10,000개다.
- `explain system`, `explain component`, `explain rule`은 시계를 진행하지 않는다. `export entity East`, `export component West.frames`, `export system Shutter`와 `export rule`의 결과는 게임에 다시 쓸 수 있는 선언이다. 값이 바뀐 후에도 컴포넌트 선언에는 초기값이 남아 있다.
- 목록, 설명과 내보내기는 게임, 시나리오, 도메인, 신호, 네트워크, 게임이 있는 월드, 스냅샷의 게임 선언을 읽는다. `--session`을 대신 쓰면 저장된 체크포인트에서 읽는다. 목록과 설명에는 세션 버전이 함께 나온다. 선언을 내보낼 때는 세션 정보가 섞이지 않는다.

## 선언 종류를 모를 때

```sh
everlight validate source -f examples/studio/worlds/01-boreal.json
everlight preview source -f works/expedition.scenario.yaml --data works/data/catalog.json --at 5.5s --json
everlight validate source -f works/expedition.compose.yaml --pass-through |
  everlight preview source --stdin --at 5s --read-only
```

`source`의 별칭은 `declaration`이다. Studio와 같은 코어 검사기가 게임, 기능 조합, 시나리오, 월드, 도메인, 네트워크, 스냅샷, 저장 파일, 방 기록, 구역 선언, 실험 묶음, 측정식, 공간 필드, 트랙, 신호, 음량계와 수직 운동을 구분한다. 시나리오가 카탈로그를 참조하면 `--data`로 해당 번들을 제공한다.

- `validate source`는 참조와 초기 상태를 확인한다. 0초에 실행 예정인 규칙도 진행하지 않는다. 성공하면 종류와 엔티티·규칙 수를 알려 준다. `--pass-through`는 검증된 원래 선언을 다음 단계에 전달한다.
- `preview source`는 사본을 실행해 시각, 출력 횟수와 복구된 오류 수를 보여 준다. `--at`은 경과 초 또는 기간이다. 생략하면 저장 지점이나 선언의 마지막 입력 시점이 기본값이다. 원문 위치와 원인은 실패 응답의 `locations`와 `error`에 남는다.
- 개별 엔티티 상태와 상세 이력이 필요하면 아래의 `inspect`나 `replay`를 사용한다.

### 작성 중인 원문 확인하기

```sh
printf 'version: 1\ncompose:\n  - use: tra' | everlight complete source --stdin --json
printf '%s' '{"version":1,"compose":[{"use":"tra' | everlight diagnose source --stdin --json
everlight diagnose source -f examples/expedition.autosave.yaml --json
```

`complete source`는 파일을 수정하지 않고 후보와 교체할 범위를 준다. `--offset`을 생략하면 입력 끝에 커서를 놓는다. `start`와 `end`는 원문의 0부터 세는 UTF-16 위치다. `start` 이상 `end` 미만 구간만 `text`로 교체한다. 예제 첫 입력의 후보는 `traveller`다. 셸 명령어 자동완성은 기존 `everlight complete --`를 사용한다.

`diagnose source`는 편집기용 진단 목록을 조회한다. 목록을 얻으면 종료 코드는 0이고 문제가 있으면 `value.valid`가 거짓이다. 언어 서버처럼 실행하지 않고 진단한다. 위에서 열거한 게임 선언에는 연결 검사도 수행하며, 행동·저장 정책·리플레이 등의 문서는 구조를 확인한다. 마이그레이션 함수와 참조는 `validate persistence`와 `simulate persistence`로 확인한다. 빌드 파이프라인을 중단하려면 해당 종류의 `validate`를 쓴다. 작성 중인 입력을 자동 적용하지 않는다.

### 입력을 선언한 위치 찾기

`resolve source`는 선택한 필드나 이벤트를 정의한 같은 문서의 위치를 찾는다. `--offset`과 `--path` 중 하나를 지정한다. 예제는 `buy`가 허용하는 마지막 `quantity` 참조에서 원래 이벤트의 수량 선언으로 이동한다.

```sh
document=examples/shop.domain.yaml
cursor=$(node -p "require('node:fs').readFileSync('$document','utf8').lastIndexOf('quantity')+2")
everlight resolve source -f "$document" --offset "$cursor" --pass-through > definitions.json
node -e "const a=require('node:assert/strict'), text=require('node:fs').readFileSync('$document','utf8')
  const [d]=require('./definitions.json')
  a.equal(text.slice(d.start,d.end),'quantity')
  a.deepEqual(d.path,['game','entities',0,'rules',0,'trigger','fields',0,'id'])"
```

결과 배열의 `path`는 선언 경로다. `start`와 `end`는 `complete source`와 같은 UTF-16 단위다. 한 입력에 여러 수신 규칙이 있으면 여러 위치가 반환된다. 주석·숫자와 다른 문서를 읽어야 하는 참조에는 빈 배열을 받는다. 구문이 끊긴 입력은 오류다. 커서 주변의 임시 보정은 자동 완성에서만 수행한다.

### 오류에 쓰인 값의 출처 두 곳 확인하기

빵 한 개에 밀가루 2와 발효종 1이 든다. 두 재료를 확인하는 조건이 같은 `bakery.short` 코드를 쓰고, 각 조건은 `available`에 해당 재료의 재고를 기록한다. 처리기 안의 `reported`에서 두 조건으로 이동한다.

```sh
bakery=examples/bakery.game.yaml
stockPath='["entities",0,"rules",0,"effects",0,"handlers",0,"effects",0,"value","right","left","id"]'
everlight resolve source -f "$bakery" --path "$stockPath" --pass-through > bakery.origins.json
firstPath=$(node -p "JSON.stringify(require('./bakery.origins.json')[0].path)")
everlight inspect source -f "$bakery" --path "$firstPath" --json > bakery.token.json
everlight export source -f "$bakery" --path '["entities",0,"rules",0,"effects",0]' --pass-through |
  everlight validate effect --stdin --json
everlight simulate game -f "$bakery" --replay examples/bakery.replay.json --at 500ms \
  --json > bakery.orders.json
node -e "const a=require('node:assert/strict'),t=require('./bakery.token.json').value
  a.equal(require('./bakery.origins.json').length,2)
  a.equal(t.text,'available')
  a.deepEqual(require('./bakery.orders.json').value.outputs.map(e=>[e.name,e.value]),
    [['missing',2],['missing',1],['baked',2]])"
```

`--path`는 JSON 배열이다. 오류 응답에서 `locations[i].source`를 복사할 때는 같은 원문 파일을 사용한다. 배열 번호는 정수, 객체 키는 문자열이다. `[]`는 원문 전체를 선택한다. 없는 경로는 `source.missing`으로 실패한다. `inspect source`는 UTF-16 위치와 따옴표·이스케이프를 포함한 원문을 보여 주고 `export source`는 해석한 값만 추출한다. `resolve source`는 문자열 참조의 정의를 찾는다. 어떤 조건이 실제로 실패했는지는 재생 결과를 함께 확인한다.

### 기능 호출을 조립해 게임과 시나리오에 쓰기

`create call`은 옵션을 선택한 기능에 넣어 검사한 뒤 원래 옵션이 든 `{use, options}`를 돌려준다. `compose calls`의 양쪽에는 호출 하나나 배열을 넣는다. 합친 호출은 다시 합치거나 `create scenario`의 입력으로 쓸 수 있다.

```sh
features=examples/archery.plugins.yaml
storyFile=examples/archery.scenario.yaml
everlight export call 0 -f "$storyFile" --pass-through > ranger.call.json
printf '%s' '{"id":"Tower","health":10}' |
  everlight create call combatant --plugins "$features" --stdin --pass-through |
  everlight compose calls -f ranger.call.json --with - --plugins "$features" --pass-through > field.calls.json
everlight export call 3 -f "$storyFile" --pass-through |
  everlight compose calls -f field.calls.json --with - --plugins "$features" --pass-through > drill.calls.json
everlight compile calls -f drill.calls.json --plugins "$features" --pass-through > drill.compose.json
everlight compile calls -f drill.calls.json --plugins "$features" --emit fragments --pass-through |
  everlight create game --stdin --pass-through > drill.game.json
everlight create replay --game drill.game.json --event arrow --entity Tower --at 0s --pass-through |
  everlight simulate game -f drill.game.json --replay - --at 250ms --json > drill.shot.json
node -e "const a=require('node:assert/strict'), s=require('./drill.shot.json').value.state.values
  a.deepEqual(require('./drill.compose.json').compose,require('./drill.calls.json'))
  a.deepEqual([s['Tower.health'],s['Ranger.energy']],[4,5])"
```

- `export call 3`은 0부터 세어 네 번째 호출을 꺼낸다. `export calls`는 번호를 생략해 전체 목록을 꺼낸다. 원문을 읽을 때는 플러그인을 실행하지 않는다.
- `compile calls`는 게임의 합성 선언을 만든다. `--emit fragments`는 등록한 기능을 펼친 게임 조각을 돌려준다. 다른 개체와의 참조는 `create game`, `compile game` 또는 `create scenario`에서 전체를 연결할 때 검사한다.
- `get schema feature-calls`는 직접 지정한 호출 하나나 목록의 형식이다. 옵션의 실제 제약은 `get schema composition --plugins`로 확인한다. `from`으로 자료를 조회하는 호출은 `export call`로 꺼내 `create scenario --data` 또는 `compose scenario --data`에 넘긴다.

### 훈련장 시나리오에서 사수의 정의와 재사용 시각 확인하기

`examples/archery.plugins.yaml`은 `gameplay.abilities` 1판을 선택한다. 사수 Ranger가 쓰는 두 기술은 같은 에너지 8과 재사용 시각을 공유한다. East의 방패를 내린 뒤 East, West, East 순서로 조준한다.

```sh
rangeStory=examples/archery.scenario.yaml
rangeFeatures=examples/archery.plugins.yaml
offset=$(node -e "const s=require('node:fs').readFileSync(process.argv[1],'utf8')
  console.log(s.indexOf('actor: Ranger')+'actor: '.length)" "$rangeStory")
everlight complete source -f "$rangeStory" --plugins "$rangeFeatures" --offset "$offset" \
  --json > archer.names.json
everlight resolve source -f "$rangeStory" --plugins "$rangeFeatures" --offset "$offset" \
  --pass-through > archer.location.json
everlight compile scenario -f "$rangeStory" --plugins "$rangeFeatures" --pass-through > archery.ir.json
everlight simulate scenario -f archery.ir.json --at 625ms --json > archery.report.json
node -e "const a=require('node:assert/strict'), v=require('./archery.report.json').value
  a.deepEqual(require('./archer.names.json').value.map(o=>o.label),['Ranger'])
  a.deepEqual(require('./archer.location.json')[0].path,['compose',0,'options','id'])
  a.deepEqual(v.outputs.filter(o=>o.name==='ready').map(o=>o.value),[250000,375000,625000])
  a.deepEqual(v.outputs.filter(o=>o.name==='contact').map(o=>[o.entity,o.value]),[['East',4],['West',0],['East',0]])
  a.equal(v.state.values['Ranger.energy'],0)"
```

`complete source`와 `resolve source`에는 같은 선택 파일을 지정한다. 이 예제에서 `energy`를 갖는 사수만 `actor` 후보에 포함된다. 컴파일한 시나리오는 선택 파일 없이 재생할 수 있다. `spark`를 250ms보다 1µs 이르게 보내면 `ability.cooldown`이 발생한다. 진단은 실패한 기술의 `cooldown`을 가리킨다. 실제로 기다려야 하는 시각은 사수의 `readyAt`에서 읽는다.

## 게임 검증부터 재생까지

```sh
game=works/expedition.compose.yaml
inputs=works/expedition.replay.json
everlight validate game -f "$game" --json
everlight validate game -f "$game" --pass-through |
  everlight compile game --stdin --pass-through |
  everlight replay game --stdin --replay "$inputs" --at 5.5s --trace --json
everlight verify replay -f "$game" --against works/expedition.yaml --replay "$inputs" --at 5.5s --json
everlight explain component Scout.speed -f "$game"
everlight explain system Crosswind -f "$game"
everlight simulate game -f "$game" --replay "$inputs" --at 5s --json
```

`validate`는 입력 구조와 연결을 검사한다. `--pass-through`는 검증된 입력을 다음 단계로 보낸다. `compile`은 다시 실행할 수 있는 중간 표현(IR)을 만든다. `verify replay`는 두 게임을 같은 입력으로 대조한다. 시나리오는 자체 시계·시드·입력을 포함한다. 외부 카탈로그를 쓰면 `--data works/data/catalog.json`을 지정한다.

```sh
everlight query catalog --data works/data/catalog.json -f works/data/romsdalen.query.yaml
everlight replay scenario -f works/expedition.scenario.yaml --data works/data/catalog.json --at 5.5s --json
```

### 아이템 정의와 개체 분리하기

카탈로그에 검과 도끼의 정의를 넣고 검 하나만 세계에 배치한다. `compile catalog`는 색인과 키를 검증하고 `compose game`에 전달할 게임 조각을 만든다. 게임에 배치한 `Sword`가 참조하는 키는 `sword`다.

```sh
cat > item-book.json <<'JSON'
{
  "format": "everlight.game-data/1",
  "schemaVersion": 1,
  "rows": [{"id":"sword","hands":1},{"id":"axe","hands":2}],
  "collections": {"ItemDefinition":{
    "key":["id"],"rows":[0,1],"indexes":[{"name":"byHands","fields":["hands"]}]
  }},
  "links": []
}
JSON
everlight compile catalog -f item-book.json --pass-through > item-book.game.json
printf '%s\n' '{"type":"asset","collection":"ItemDefinition","version":1,"immutable":true}' |
  everlight create component Definition --type - --pass-through > definition.json
everlight create entity Sword --pass-through |
  everlight compose entity Sword --stdin --with definition.json --pass-through > blank-sword.json
printf '%s\n' '"sword"' |
  everlight create values Definition --stdin --pass-through |
  everlight compose entity Sword -f blank-sword.json --with - --pass-through |
  everlight compose game -f item-book.game.json --with - --pass-through > sword.game.json
everlight export catalog -f sword.game.json --pass-through > item-book.export.json
printf '%s\n' '{"select":{"kind":"index","collection":"ItemDefinition","index":"byHands","key":[2]},"follow":[]}' |
  everlight query catalog --data item-book.export.json --stdin --json > two-handed.json
node -e "const a=require('node:assert/strict')
  a.deepEqual(require('./sword.game.json').entities.map(e=>e.id),['Sword'])
  a.deepEqual(require('./item-book.export.json'),require('./item-book.json'))
  a.deepEqual(require('./two-handed.json').value.items,[{id:'axe',hands:2}])"
```

`export catalog`는 `--session`에서도 현재 게임의 정적 정의를 반환한다. 세계에 도끼가 없어도 도끼의 정의는 조회할 수 있다. 버전이 어긋나거나 정의에 없는 키를 참조하면 코어가 해당 초기값을 `field.invalid`로 거절한다.

### 스냅샷에서 엔티티와 수식 조회하기

5초에 저장한 원정을 두 번 열어 본다. `--at`을 생략하면 저장 시점에서 멈춘다. `--at 5.5s`는 원정 시작부터 지난 절대 시간이다. 각 명령은 스냅샷을 복원한 뒤 메모리에서만 진행한다.

```sh
everlight create snapshot -f works/expedition.compose.yaml --replay works/expedition.replay.json \
  --at 5s --pass-through > summit.snapshot.json
everlight inspect entity Scout -f summit.snapshot.json --json
everlight inspect entity Scout -f summit.snapshot.json --at 5.5s --trace --json
everlight get entities -f summit.snapshot.json --at 5.5s --predicate examples/cold.predicate.yaml \
  --select speed,warmth --json
everlight query formula Scout --stdin --expression examples/scout.formula.yaml \
  --at 5.5s --json < summit.snapshot.json
```

속도는 4에서 3.2로 바뀌고 `cold`가 한 번 발생한다. 조건에 맞는 Scout의 온기는 40이고 온기를 속도로 나눈 값은 12.5다. `query predicate`도 같은 방법으로 평가한다. `explain formula`와 `explain predicate`는 저장된 게임 선언으로 읽을 필드와 연산을 확인한다.

스냅샷에는 지난 출력 이력이 없다. `--trace`도 복원 뒤의 관찰만 보여 준다. 이전 시각은 `runtime.time`으로 거절한다. 스냅샷을 읽을 때는 `--replay`, `--seed`, `--clock`, `--data`, `--plugins`를 추가할 수 없다. 공간 질의에는 물체 선언까지 보존한 도메인 세션이나 원본 도메인이 필요하다.

### 수식과 조건을 만들어 다시 조회하기

Scout의 온기를 현재 속도로 나누고, 평소보다 느리면서 단열 값이 0인지 검사한다. `--with`는 다른 수식, `--value`는 숫자 한 개를 받는다.

```sh
everlight create formula ref speed --pass-through > speed.expr.json
everlight create formula ref warmth --pass-through |
  everlight compose formula divide --stdin --with speed.expr.json --pass-through |
  everlight validate formula --stdin --pass-through > pace.expr.json
everlight create formula ref pace --pass-through |
  everlight create predicate below -f speed.expr.json --with - --pass-through > slower.json
everlight create formula ref insulation --pass-through |
  everlight create predicate equals --stdin --value 0 --pass-through |
  everlight compose predicate and -f slower.json --with - --pass-through |
  everlight validate predicate --stdin --pass-through > exposed.json
everlight query formula Scout -f works/expedition.compose.yaml --replay works/expedition.replay.json \
  --tick 5500000 --expression pace.expr.json --emit value --pass-through > warmth-per-speed.json
everlight query predicate Scout -f works/expedition.compose.yaml --replay works/expedition.replay.json \
  --tick 5000000 --expression exposed.json --emit value --pass-through > before-cold.json
everlight query predicate Scout -f works/expedition.compose.yaml --replay works/expedition.replay.json \
  --tick 5500000 --expression exposed.json --emit value --pass-through > after-cold.json
node -e "const a=require('node:assert/strict')
  a.equal(require('./warmth-per-speed.json'),12.5)
  a.equal(require('./before-cold.json'),false)
  a.equal(require('./after-cold.json'),true)"
```

- `create formula ref speed`는 현재 엔티티에서, `ref Scout.speed`는 지정한 엔티티에서 읽는다. `ref speed --via guide`는 `guide` 관계를 따라간다. `literal --value 0`은 숫자, `payload`와 `payload after`는 규칙으로 들어온 값과 그 필드를 참조한다.
- `game-time`은 초, `game-tick`은 정수 마이크로초다. `sine 2s --phase 0.5`에서 주기는 2초이고 초기 위상은 0.5라디안이다.
- `compose formula`의 `add`, `multiply`, `divide`, `min`, `max`, `magnitude`는 두 수식을 받고 `square-root`는 하나를 받는다. `create predicate`에서 `above`, `below`, `equals`, `at-least`로 비교한다. `compose predicate and`와 `or`는 조건이나 배열을 입력 순서대로 묶는다. `not`은 조건 한 개를 뒤집는다.
- `validate`는 독립 선언의 구조를 검사한다. `explain`은 연결된 게임에서 읽는 열과 연산을 표시한다. 이벤트를 처리할 때만 있는 `payload`를 관찰식에 쓰거나 상수를 0으로 나누면 게임에 연결하는 단계에서 거부된다.

### 현재 엔티티와 관계 대상의 수치 필드 지정하기

앞에서 만든 `medic.json`의 `Health.current`를 읽고 변경한다. 규칙에서 `--path`는 컴포넌트 아래의 필드 이름을 순서대로 나열한 JSON 배열이다.

```sh
everlight create formula ref Health --path '["current"]' --pass-through > medic.current.json
everlight create effect increment Health --path '["current"]' --value -7 --pass-through > medic.loss.json
cat > medic.access.yaml <<'YAML'
reads: [{ kind: ref, component: Health, path: [current] }]
writes: [{ kind: ref, component: Health, path: [current] }]
emits: []
YAML
everlight create trigger event injury --pass-through |
  everlight create rule treat --stdin --effects medic.loss.json --access medic.access.yaml --pass-through |
  everlight compose entity Medic -f medic.json --with - --pass-through |
  everlight create game --stdin --pass-through > medic.game.json
printf '%s\n' '[{"at":0.5,"event":"injury","entity":"Medic","value":0}]' > medic.replay.json
everlight query formula Medic -f medic.game.json --replay medic.replay.json --at 1s \
  --expression medic.current.json --emit value --pass-through > medic.after.json
everlight export rule 'Medic#treat' -f medic.game.json --emit access --pass-through > medic.local.json
everlight explain rule 'Medic#treat' -f medic.game.json --json > medic.bound.json
node -e "const a=require('node:assert/strict'), v=require('./medic.bound.json').value
  a.equal(require('./medic.after.json'),38)
  a.deepEqual(v.access,require('./medic.local.json'))
  a.deepEqual(v.reads,['Medic.Health.current'])
  a.deepEqual(v.writes,v.reads)"
```

- `create formula ref Health --via ally --path '["pool","current"]'`은 `ally` 관계를 따라간 뒤 `Health.pool.current`를 읽는다.
- 소유자를 지정하면 `create formula ref Medic.Health.current`처럼 전체 주소를 쓸 수 있다. 주소 안의 필드와 `--path`를 동시에 지정할 수 없다.
- `create trigger changed`와 `deadline`, `create boost`, 컴포넌트를 대상으로 하는 `create effect`에도 같은 경로를 쓴다. 깊이는 1~32이며 각 원소는 엔진 식별자 하나다.
- `create rule --access`는 `get schema rule-access`에 맞는 `reads`·`writes`·`emits`와 선택적인 `relations`를 받는다. `increment`는 이전 값을 읽고 새 값을 쓰므로 두 목록에 모두 지정한다. 관계 개수를 읽으면 그 이름을 `relations`에 넣는다. 게임에 연결할 때 선언에서 빠진 접근은 `rule.access`로 거절된다.
- `compose rule`은 원래 선언을 유지한다. `export rule --emit access`는 재사용할 로컬 계약을 돌려주며 선언이 없으면 `rule.access.missing`을 반환한다. `explain rule`은 그 계약과 연결된 필드 경로·출력·관계 읽기를 함께 보여 준다.

### 같은 초로 보이는 두 틱 구분하기

`simulate`·`replay`의 게임, 시나리오, 재생 시계, 신호, 음량계, 수직 운동과 `create snapshot`·`inspect snapshot`에서 `--tick`으로 절대 시각을 지정할 수 있다. 단위는 정수 마이크로초다. `--at`과 동시에 지정할 수 없다.

`get entities`·`inspect entity`, `get timers`·`inspect timer`, `query formula`·`query predicate`·`query route`, `inspect save`·`inspect slot`에서도 같은 틱을 지정할 수 있다. `--session`은 저장된 시각에서 읽는다. 저장 내용을 유지한 채 다른 시각을 보려면 `export snapshot`으로 꺼낸 뒤 조회한다.

```sh
lateBell=examples/bell.game.yaml
everlight create replay --game "$lateBell" --event move --at 250ms --value 9007112854740990 --pass-through |
  everlight create snapshot -f "$lateBell" --replay - --tick 9007112854740989 --pass-through > late.snapshot.json
everlight inspect snapshot -f late.snapshot.json --tick 9007112854740989 --json > before.frame.json
everlight inspect snapshot -f late.snapshot.json --tick 9007112854740990 --json > after.frame.json
everlight get timers -f late.snapshot.json --tick 9007112854740989 --json > ringing.next.json
everlight inspect entity Bell -f late.snapshot.json --tick 9007112854740990 --json > ringing.now.json
node -e "const pending=require('./ringing.next.json').value,ring=require('./ringing.now.json').value,check=require('node:assert/strict');check.equal(pending.items[0].due,ring.tick);check.equal(ring.outputs[0].value,ring.tick)"
node -e "const a=require('./before.frame.json').value,b=require('./after.frame.json').value,check=require('node:assert/strict');check.equal(a.state.time,b.state.time);check.equal(a.tick+1,b.tick);check.deepEqual(a.outputs,[]);check.deepEqual(b.outputs.map(e=>e.value),[b.tick])"
```

- `--tick`을 지정하면 출력의 `tick`은 실제 도달한 시각이다. 실행 중간에 멈추면 `observed.tick`을 확인한다. 소수 초 필드가 같은 두 시각도 구분된다. 저장본은 항상 엔진의 `tick`을 포함한다.
- 달력의 시간 변환 범위는 별도다. 현재 공개 `clock.timeAt`은 86,400초까지 받는다. 그보다 늦은 시각을 지정하면 게임 결과와 틱은 유지하고 달력 문자열 `time` 또는 `worldTime` 대신 `clockError.code`에 `clock.range`를 보고한다.

### 규칙을 분리해 다시 연결하기

`get rules`로 조회한 `Shutter/West#shoot`는 서쪽 카메라에 할당된 규칙이다. 여기서 `shoot`가 원래 규칙의 이름이다. 같은 촬영 주기와 효과를 새 시스템에 연결한다.

```sh
surveyFile=examples/survey.game.yaml
everlight export rule 'Shutter/West#shoot' -f "$surveyFile" --emit effects --pass-through > shutter.effects.json
everlight export rule 'Shutter/West#shoot' -f "$surveyFile" --emit trigger --pass-through |
  everlight create rule shoot --stdin --effects shutter.effects.json --pass-through |
  everlight validate rule --stdin --pass-through > capture.rule.json
everlight create system CameraRig -f capture.rule.json --query '["frames","ready"]' --pass-through > rig.system.json
everlight export entity West -f "$surveyFile" --pass-through |
  everlight compose game --stdin --with rig.system.json --pass-through |
  everlight simulate game --stdin --at 1s --json > camera.frame.json
node -e "require('node:assert/strict').equal(require('./camera.frame.json').value.state.values['West.frames'], 60)"
everlight compose rule -f capture.rule.json --with shutter.effects.json --pass-through |
  everlight validate rule --stdin --json
```

`create rule`에서 이름을 생략하면 익명 규칙이다. `--effects`와 `compose rule --with`는 효과 한 개 또는 배열을 받는다. 위의 마지막 명령은 기존 효과 뒤에 같은 효과를 추가해 두 개가 됐는지 보여 준다. `validate rule`은 선언 형식을 검사한다. 실제 컴포넌트, 입력 필드, 쓰기 권한은 게임과 함께 검증한다.

포트 계약이 있는 규칙은 전체를 `export rule`로 꺼내 `compose rule`에 넘기면 계약을 유지한다. 나눠서 조립할 때는 `export rule --emit ports` 결과를 `create rule --ports`에 전달한다. 새 장치의 신호나 입력 포트로 계약을 추가하려면 `attach port`를 사용한다.

### 비용과 대기시간을 두 표적이 공유하는 기술 만들기

`create effect`로 기술을 이루는 효과를 만든다. `Ranger.energy`와 `Ranger.readyAt`은 사수의 값이고 `health`는 입력을 받은 표적의 값이다.

```sh
everlight create effect cooldown Ranger.readyAt --duration 250ms --pass-through > bow.cooldown.json
everlight create effect spend Ranger.energy --value 3 --pass-through > bow.cost.json
everlight create effect damage health --value 6 --pass-through > bow.hit.json
everlight create formula ref health --pass-through |
  everlight create effect emit contact --expression - --pass-through |
  everlight compose effect sequence -f bow.hit.json --with - --pass-through |
  everlight compose effect sequence -f bow.cost.json --with - --pass-through |
  everlight compose effect ability -f bow.cooldown.json --with - --pass-through > bow.shot.json
everlight create trigger event arrow --target required --pass-through |
  everlight create rule shoot --stdin --effects bow.shot.json --pass-through > bow.rule.json

everlight create component energy --initial 9 --pass-through > bow.energy.json
everlight create component readyAt --initial 0 --pass-through > bow.ready.json
everlight create entity Ranger --pass-through |
  everlight compose entity Ranger --stdin --with bow.energy.json --pass-through |
  everlight compose entity Ranger --stdin --with bow.ready.json --pass-through |
  everlight create game --stdin --pass-through > bow.actor.json
everlight create component health --initial 10 --pass-through > bow.health.json
for target in North South; do
  everlight create entity "$target" --pass-through |
    everlight compose entity "$target" --stdin --with bow.health.json --pass-through |
    everlight compose entity "$target" --stdin --with bow.rule.json --pass-through > "$target.bow.json"
done
everlight compose game -f bow.actor.json --with North.bow.json --pass-through |
  everlight compose game --stdin --with South.bow.json --pass-through > bow.game.json
everlight create replay --game bow.game.json --at 0s --event arrow --entity North --pass-through > bow.first.json
everlight compose replay --game bow.game.json -f bow.first.json --at 250ms --event arrow --entity South --pass-through |
  everlight simulate game -f bow.game.json --replay - --at 250ms --json > bow.result.json
node -e "const a=require('node:assert/strict'),r=require('./bow.result.json').value
  a.deepEqual(r.outputs.map(e=>e.value),[4,4])
  a.equal(r.state.values['Ranger.energy'],3)
  a.equal(r.state.values['Ranger.readyAt'],500000)"
```

`spend`와 `damage`는 `--value` 대신 `--expression`으로 가격이나 피해량을 계산할 수 있다. 두 값은 양수여야 한다. 무료 기술은 비용 단계를 생략한다. `cooldown`에는 `--duration`을 지정한다. `--via`로 연결된 개체의 열을 선택할 때는 소유자 이름을 생략한다.

`compose effect ability`는 입력과 선택적 `--with`를 순서대로 묶는다. 이전 단계의 결과가 보이고, 뒤 단계가 거절되면 비용과 재사용 예약, 출력이 함께 취소된다. 이 범위에 `wait`를 넣으면 게임 컴파일 단계에서 `atomic.unsupported`가 발생한다. 완성한 게임은 별도 플러그인 없이 실행한다.

### 발사 전에 잔액과 남은 시간 조회하기

앞에서 만든 `bow.game.json`과 첫 발을 담은 `bow.first.json`을 사용한다. 이 예제에서 한 틱은 1µs다.

```sh
everlight create formula ref readyAt --pass-through > bow.due.json
everlight compose formula remaining-ticks -f bow.due.json --pass-through > bow.left.json
everlight create predicate ready -f bow.due.json --pass-through > bow.time.json
everlight create formula ref energy --pass-through |
  everlight create predicate affords --stdin --value 3 --pass-through |
  everlight compose predicate and -f bow.time.json --with - --pass-through > bow.can-fire.json

for tick in 249999 250000; do
  everlight query formula Ranger -f bow.game.json --replay bow.first.json --tick "$tick" \
    --expression bow.left.json --emit value --pass-through > "bow.left.$tick.json"
  everlight query predicate Ranger -f bow.game.json --replay bow.first.json --tick "$tick" \
    --expression bow.can-fire.json --emit value --pass-through > "bow.allowed.$tick.json"
done
node -e "const a=require('node:assert/strict')
  a.deepEqual([249999,250000].map(t=>[
    require('./bow.left.'+t+'.json'), require('./bow.allowed.'+t+'.json')
  ]),[[1,false],[0,true]])"
```

`remaining-ticks`와 `ready`의 입력은 재사용할 수 있는 절대 시각을 보관하는 컴포넌트 참조다. `affords`는 잔액의 참조와 비용을 받는다. 비용식 파일은 `--with`로 지정한다. 연결된 지갑을 참조하려면 `create formula ref energy --via owner`처럼 만든 식을 전달한다. `ready`가 참이어도 에너지가 모자라면 두 조건의 `and`는 거짓이다. 이 조회는 상태를 바꾸지 않는다. 발사 시점에 비용과 재사용 조건을 다시 검사한다.

### 거부할 때 읽을 값 선언하기

제분소가 곡물 2개를 먼저 배정한 뒤 주문 수량을 확인한다. 바로 그때 남은 재고와 주문량을 `mill.short`에 기록한다. 다음 절에서도 이 파일들을 사용한다.

```sh
everlight create formula ref Mill.grain --pass-through > mill.grain.json
everlight create formula payload --pass-through > mill.order.json
everlight create detail available --expression mill.grain.json --pass-through |
  everlight create reason mill.short --with - --pass-through > mill.reason.json
everlight create detail ordered --expression mill.order.json --pass-through |
  everlight compose reason -f mill.reason.json --with - --pass-through > mill.short.json
everlight create predicate at-least -f mill.grain.json --with mill.order.json --pass-through |
  everlight compose effect ensure -f mill.short.json --with - --pass-through > mill.check.json
everlight create effect increment Mill.grain --value -2 --pass-through |
  everlight compose effect sequence --stdin --with mill.check.json --pass-through |
  everlight compose effect atomic --stdin --pass-through > mill.reserve.json
everlight validate effect -f mill.reserve.json --json
```

`create detail`은 `--value 0` 같은 상수도 받는다. `create reason`의 `--with`를 생략하면 코드만 담는다. `compose reason`은 관측값 한 개나 배열을 순서대로 덧붙인다. 최대 32개이며, 중복 이름과 참조는 게임을 컴파일할 때 검사한다.

`compose effect ensure`의 `--with`에는 조건식이 필요하다. 무조건 거부하려면 `compose effect reject -f mill.short.json`, 실패로 처리하려면 `compose effect fail -f mill.short.json`을 사용한다. 관측값 계산 자체가 실패하면 그 앞의 값과 `context.failedDetail`, 원인 오류를 확인한다.

### 저장 후 복구 처리기에서 부족한 양 계산하기

주문 7개에서 거부 직전 남은 4개를 뺀다. 처리기가 125ms를 기다리는 도중에 저장해도 부족분은 3개다. 앞 절의 `mill.reserve.json`을 사용한다.

```sh
everlight create formula reported ordered --pass-through > mill.ordered.json
everlight create formula reported available --pass-through |
  everlight compose formula multiply --stdin --value -1 --pass-through |
  everlight compose formula add -f mill.ordered.json --with - --pass-through |
  everlight create effect emit missing --expression - --pass-through > mill.missing.json
everlight create effect wait 125ms --pass-through |
  everlight compose effect sequence --stdin --with mill.missing.json --pass-through |
  everlight create handler mill.short --kind rejection --stdin --pass-through |
  everlight compose effect recover -f mill.reserve.json --with - --pass-through > mill.recover.json
everlight create trigger event bake --pass-through |
  everlight create rule bake --stdin --effects mill.recover.json --pass-through > mill.bake.json
everlight create entity Mill --pass-through > mill.entity.json
everlight create component grain --initial 6 --pass-through |
  everlight compose entity Mill -f mill.entity.json --with - --pass-through |
  everlight compose entity Mill --stdin --with mill.bake.json --pass-through |
  everlight create game --stdin --pass-through > mill.game.json
everlight create replay --game mill.game.json --event bake --at 0s --value 7 --pass-through |
  everlight create snapshot -f mill.game.json --replay - --at 100ms --pass-through > mill.wait.json
everlight inspect snapshot -f mill.wait.json --at 125ms --json > mill.done.json
node -e "const a=require('node:assert/strict'),r=require('./mill.done.json').value
  a.equal(r.state.values['Mill.grain'],6)
  a.deepEqual(r.outputs.map(e=>[e.name,e.value]),[['missing',3]])"
```

`reported`는 가장 가까운 복구 처리기가 받은 오류의 수치만 읽는다. 이름이 없을 때 사용할 상수는 `--value 0`, 식은 `--fallback mill.grain.json`으로 지정한다. 이미 기록된 0은 그대로 읽는다. 대체값이 없으면 `recovery.missingDetail`과 원래 오류가 함께 남는다. 처리기 밖에서 사용하면 게임 컴파일 단계에서 `recovery.scope`가 발생한다.

`compose handler -f first.json --with next.json`으로 여러 처리기를 묶을 수 있다. 같은 코드에 대해 `--kind rejection`처럼 구체적인 처리기를 앞에 둔다. 먼저 일치하는 처리기가 뒤의 처리기를 가리면 컴파일러가 `recovery.shadowed`로 진단한다. `explain failures -f mill.game.json --locations`로 가능한 경로를 실행 전에 확인한다.

```sh
everlight explain rule 'Mill#bake' -f mill.game.json --json > mill.linked.json
node -e "const a=require('node:assert/strict'),r=require('./mill.linked.json').value
  a.deepEqual(r.detailReads,['Mill.grain'])
  a.deepEqual(r.reported.map(x=>[x.id,x.optional]),[['ordered',false],['available',false]])
  for(const x of r.reported) a.deepEqual(x.handler,r.handlers[0].path)"
```

`detailReads`는 이유를 기록할 때 읽는 컴포넌트 목록이다. `reported`의 각 항목에는 값 이름과 사용 위치(`path`), 읽을 오류를 결정하는 처리기의 위치(`handler`), 대체값 존재 여부(`optional`)가 있다. 경로는 컴파일러가 연결한 선언을 기준으로 한다. 시뮬레이션을 실행하거나 저장 세션을 갱신하지 않고 확인할 수 있다.

### 대기한 주문마다 처음 계산한 수량 유지하기

배송을 시작할 때 남은 재고의 절반을 예약하고 100ms 후에 발송한다. 25ms 간격으로 두 주문을 보내면 초기 재고 100개 중 첫 주문에 50개, 둘째 주문에 25개가 배정된다. 예약 후에 재고를 다시 나누면 다른 수량이 나온다.

```sh
everlight create formula ref stock --pass-through |
  everlight compose formula divide --stdin --value 2 --pass-through > depot.half.json
everlight create formula local batch --pass-through > depot.qty.json
everlight compose formula multiply -f depot.qty.json --value -1 --pass-through |
  everlight create effect increment stock --expression - --pass-through > depot.debit.json
everlight create effect wait 100ms --pass-through |
  everlight compose effect sequence -f depot.debit.json --with - --pass-through > depot.reserve.json
everlight create effect emit shipped --expression depot.qty.json --pass-through |
  everlight compose effect sequence -f depot.reserve.json --with - --pass-through |
  everlight compose effect with-value batch --stdin --expression depot.half.json --pass-through > depot.ship.json
everlight create trigger event ship --pass-through |
  everlight create rule dispatch --stdin --effects depot.ship.json --pass-through > depot.rule.json
everlight create entity Depot --pass-through > depot.entity.json
everlight create component stock --initial 100 --pass-through |
  everlight compose entity Depot -f depot.entity.json --with - --pass-through |
  everlight compose entity Depot --stdin --with depot.rule.json --pass-through |
  everlight create game --stdin --pass-through > depot.game.json
everlight explain rule 'Depot#dispatch' -f depot.game.json --json > depot.linked.json
everlight create replay --game depot.game.json --event ship --at 0s --value 0 --pass-through |
  everlight compose replay --game depot.game.json --stdin --event ship --at 25ms --value 0 --pass-through |
  everlight create snapshot -f depot.game.json --replay - --at 50ms --pass-through > depot.wait.json
everlight inspect snapshot -f depot.wait.json --at 125ms --json > depot.done.json
node -e "const a=require('node:assert/strict'),r=require('./depot.done.json').value
  a.deepEqual(require('./depot.linked.json').value.bindings.map(x=>[x.id,x.uses.length]),[['batch',2]])
  a.equal(r.state.values['Depot.stock'],25)
  a.deepEqual(r.outputs.map(e=>[e.time,e.name,e.value]),[[0.1,'shipped',50],[0.125,'shipped',25]])"
```

`compose effect with-value batch`는 진입할 때 `--expression`의 식 또는 `--value`의 상수를 한 번 평가한다. 효과 묶음에 `--with`로 다른 효과를 덧붙일 수 있다. 실행 순서가 중요하면 예제처럼 `sequence`를 먼저 만든다. `local batch`는 가장 가까운 같은 이름의 선언을 읽는다. 같은 이름을 중첩해도 안쪽 초기식에서는 바깥 값을 쓴다. 선언 범위 밖에서 읽으면 게임을 컴파일할 때 `binding.scope`가 해당 `id`를 가리킨다.

`explain rule`의 `bindings`는 각 선언의 위치와 사용 위치를 연결한다. 저장한 수량은 재개 시점의 재고로 재계산할 수 없으므로 신뢰하는 스냅샷을 사용한다. 코어가 `local`과 `withValue`를 함께 제공할 때 두 작성 모드가 등록된다.

### 묶음으로 나누어떨어지는 수량인지 검사하기

앞에서 만든 창고에서 두 개씩 한 묶음으로 포장할 수 있는지 조회한다. 배송 전에는 50묶음이 되지만 예약 후 남은 25개는 한 개가 남는다. `safe-integer`는 식의 결과를 반올림하지 않는다.

```sh
everlight create predicate safe-integer -f depot.half.json --pass-through > depot.whole.json
everlight create predicate above -f depot.half.json --value 0 --pass-through |
  everlight compose predicate and --stdin --with depot.whole.json --pass-through > depot.pairs.json
everlight query predicate Depot -f depot.game.json --at 0s --expression depot.pairs.json \
  --emit value --pass-through > depot.before.json
everlight query predicate Depot -f depot.wait.json --at 50ms --expression depot.pairs.json \
  --emit value --pass-through > depot.after.json
node -e "const a=require('node:assert/strict')
  a.equal(require('./depot.before.json'),true)
  a.equal(require('./depot.after.json'),false)"
```

`safe-integer`만 사용하면 0과 음수도 허용한다. 하한과 상한은 각각 −9,007,199,254,740,991과 9,007,199,254,740,991이다. 양수 조건은 `above`로 따로 선언한다. 입력 이벤트가 처음부터 정수만 받는다면 `create event-field take --type integer --min 1 --max 20`처럼 허용 범위를 지정한다. 이 조회 조건에는 코어의 `isSafeInteger`가 필요하다.

### 조건이 맞을 때만 확률 분기 실행하기

10ms마다 불꽃을 낼지 결정하되, 예열하는 첫 120ms에는 난수를 뽑지 않는다. `chance`에 넣는 값은 0에서 1까지의 확률이다. 이 예제의 0.4는 40%를 뜻한다.

```sh
everlight create formula game-tick --pass-through |
  everlight create predicate above --stdin --value 120000 --pass-through > gate.hot.json
everlight create effect emit spark --value 1 --pass-through |
  everlight compose effect chance --stdin --probability 0.4 --pass-through |
  everlight compose effect guard --stdin --with gate.hot.json --pass-through > gate.flash.json
everlight create trigger every 10ms --pass-through |
  everlight create rule flash --stdin --effects gate.flash.json --pass-through > gate.rule.json
everlight create entity Gate --pass-through |
  everlight compose entity Gate --stdin --with gate.rule.json --pass-through |
  everlight create game --stdin --pass-through > gate.game.json
everlight simulate game -f gate.game.json --seed 42 --at 750ms --trace --json > gate.run.json
everlight create snapshot -f gate.game.json --seed 42 --at 325ms --pass-through |
  everlight inspect snapshot --stdin --at 750ms --trace --json > gate.resume.json
node -e "const a=require('node:assert/strict')
  const r=require('./gate.run.json').value,s=require('./gate.resume.json').value
  const dice=r.decisions.filter(d=>d.kind==='chance')
  a.equal(dice.length,63)
  a.ok(dice.every(d=>d.time>0.12 && d.accepted===(d.sample<0.4)))
  a.equal(r.outputs.length,dice.filter(d=>d.accepted).length)
  a.deepEqual(s.decisions,r.decisions.filter(d=>d.time>0.325))
  a.deepEqual(s.outputs,r.outputs.filter(e=>e.time>0.325))"
```

`guard`는 `--with`의 조건이 거짓이면 본문을 생략하고 성공한다. `immune-when`은 조건이 참이면 `effect.immune`으로 거부한다. 같은 조건 파일을 사용할 때 참과 거짓이 의미하는 바를 구별한다. `chance`는 해당 분기에 도달할 때만 난수를 뽑는다. 스냅샷은 그때까지 사용한 난수 상태를 보관한다. 원자적 효과 내부의 난수 사용은 게임을 컴파일할 때 `atomic.unsupported`로 거부된다.

### 양쪽 바퀴의 감속을 따로 취소하거나 함께 해제하기

수레의 기본 속도는 10이다. 바퀴마다 진흙을 밟을 때 3초간 감속하고, 같은 대상의 `mud`는 두 겹까지만 남긴다. 왼쪽만 털 때는 `cancel`로 왼쪽 바퀴가 건 감속을 취소한다. 세차할 때는 `dispel`로 그룹 전체를 씻어낸다.

```sh
everlight create formula payload --pass-through |
  everlight create boost Cart.speed --expression - --duration 3s --pass-through |
  everlight compose boost mud --stdin --mode stack --limit 2 --owner source --pass-through > cart.mud.json
everlight create effect cancel Cart.speed --group mud --pass-through > cart.remove.json
everlight create effect dispel Cart.speed --group mud --pass-through > cart.wash.json
for event in mud remove wash; do
  everlight create trigger event "$event" --target required --pass-through |
    everlight create rule "$event" --stdin --effects "cart.$event.json" --pass-through > "cart.$event.rule.json"
done
everlight create component speed --initial 10 --pass-through > cart.speed.json
everlight create entity Cart --pass-through |
  everlight compose entity Cart --stdin --with cart.speed.json --pass-through |
  everlight compose entity Cart --stdin --with cart.wash.rule.json --pass-through |
  everlight create game --stdin --pass-through > cart.base.json
for wheel in Left Right; do
  everlight create entity "$wheel" --pass-through |
    everlight compose entity "$wheel" --stdin --with cart.mud.rule.json --pass-through |
    everlight compose entity "$wheel" --stdin --with cart.remove.rule.json --pass-through > "$wheel.cart.json"
done
everlight compose game -f cart.base.json --with Left.cart.json --pass-through |
  everlight compose game --stdin --with Right.cart.json --pass-through > cart.game.json
everlight create replay --game cart.game.json --event mud --entity Left --at 0s --value -1 --pass-through |
  everlight compose replay --game cart.game.json --stdin --event mud --entity Right --at 100ms --value -3 --pass-through |
  everlight compose replay --game cart.game.json --stdin --event mud --entity Left --at 200ms --value -2 --pass-through |
  everlight compose replay --game cart.game.json --stdin --event remove --entity Left --at 300ms --pass-through |
  everlight compose replay --game cart.game.json --stdin --event wash --entity Cart --at 400ms --pass-through > cart.replay.json
everlight create snapshot -f cart.game.json --replay cart.replay.json --at 200ms --pass-through > cart.saved.json
for ms in 200 300 400; do
  everlight inspect snapshot -f cart.saved.json --at "${ms}ms" --trace --json > "cart.$ms.json"
done
node -e "const a=require('node:assert/strict')
  const states=[200,300,400].map(t=>require('./cart.'+t+'.json').value)
  a.deepEqual(states.map(s=>s.state.values['Cart.speed']),[5,7,10])
  a.deepEqual(states[2].effects.map(e=>[e.kind,e.amount]),[['cancel',-2],['dispel',-3]])"
```

구조체의 수치 필드에는 `Bell.Sound.radius`처럼 엔티티부터 시작하는 전체 경로를 쓴다. `create boost Bell.Sound.radius --duration 1s --value 2`로 선언하고 `get boosts --target Bell.Sound.radius -f bell.json`으로 조회할 수 있다. `create trigger deadline Bell.Schedule.due`처럼 마감 시각을 담은 필드도 같은 방식으로 가리킨다. 선언 JSON에서는 `entity`, `component`, `path` 배열을 구분한다.

`create boost`의 `--value`는 고정 수치, `--expression`은 적용할 때 읽을 수식이다. `--curve hold`가 기본이며 `pulse`는 중간 시점에 최대 강도에 도달한다. 기간은 1ms 이상이어야 한다.

`compose boost`는 기존 효과를 받아 이름과 정책을 정한다. 같은 대상과 이름에 서로 다른 정책을 지정하면 게임을 컴파일할 때 `effect.conflict`가 발생한다. `--mode stack --limit 2`는 세 번째 효과를 적용할 때 가장 오래된 효과를 밀어낸다. `refresh`는 기존 강도와 소유자를 유지하고 시간을 다시 세며, `replace`는 새 강도와 소유자를 사용한다. 처음 이름을 붙일 때의 기본값은 `replace`와 `--owner source`다. 기존에 이름 붙인 효과를 다시 합성할 때 생략한 정책은 유지된다. `--owner target`은 효과의 수명을 대상에 연결한다. `cancel`은 효과를 발생시킨 개체와 세대가 일치할 때만 적용된다.

### 활성 효과의 출처와 만료 시각 찾기

`get boosts`는 선언 또는 스냅샷을 해당 시각까지 재생해 활성 효과를 나열한다. 바로 앞의 `cart.saved.json`을 사용한다.

```sh
everlight get boosts -f cart.saved.json --target Cart.speed --group mud --limit 1 --json > cart.page.json
everlight get boosts -f cart.saved.json --source Right --owner Right --at 300ms --json > cart.right.json
everlight get boosts -f cart.saved.json --entity Cart --at 400ms --json > cart.clean.json
for tick in 5499999 5500000; do
  everlight get boosts -f works/expedition.compose.yaml --replay works/expedition.replay.json \
    --tick "$tick" --target Scout.insulation --json > "shelter.$tick.json"
done
node -e "const a=require('node:assert/strict'),p=require('./cart.page.json').value
  a.deepEqual([p.matched,p.items.length],[2,1])
  a.deepEqual(require('./cart.right.json').value.items.map(x=>[x.source,x.amount]),[['Right',-3]])
  a.equal(require('./cart.clean.json').value.matched,0)
  const shelter=require('./shelter.5499999.json').value.items[0]
  a.deepEqual([shelter.start,shelter.end,shelter.amount],[2.5,5.5,20])
  a.equal(require('./shelter.5500000.json').value.matched,0)"
```

`tick`은 정수 마이크로초, `time`·`start`·`end`는 초 단위다. 종료 시각은 포함하지 않는다. `amount`는 선언이 적용될 때의 강도이고, `pulse`가 참이면 시간에 따라 실제 기여량이 달라진다. 최종 속도는 `inspect entity Cart`로 확인한다.

`--target`은 컴포넌트 하나, `--entity`는 그 개체에 걸린 효과 전부를 선택한다. `--source`는 효과를 적용한 개체, `--owner`는 수명을 결정하는 개체를 뜻한다. 대상이 소유한 효과는 출처가 사라진 뒤에도 출처 이름으로 조회할 수 있다. `--offset`과 `--limit`은 필터를 적용한 뒤에 동작한다. `--session`은 저장된 시점과 리비전을 읽는다. 재생이 실패하면 가능한 경우 중단된 시점의 요청 페이지가 `observed.boosts`에 남는다.

### 대기 중인 효과를 저장하고 이어서 실행하기

연료를 4로 채우고 125ms를 기다린다. 이어서 1을 쓰고 잔량을 한 번 출력한다. 먼저 두 묶음을 선언하고 `sequence`로 둘을 합친다.

```sh
everlight create effect set fuel --value 4 --pass-through > fill.effect.json
everlight create effect wait 125ms --pass-through |
  everlight compose effect sequence -f fill.effect.json --with - --pass-through > fill-and-wait.json
everlight create effect increment fuel --value -1 --pass-through > consume.effect.json
everlight create formula ref fuel --pass-through |
  everlight create effect emit remaining --expression - --pass-through |
  everlight compose effect sequence -f consume.effect.json --with - --pass-through > report-fuel.json
everlight compose effect sequence -f fill-and-wait.json --with report-fuel.json --pass-through |
  everlight validate effect --stdin --pass-through > burn.sequence.json
everlight create trigger at 0s --pass-through |
  everlight create rule burn --stdin --effects burn.sequence.json --pass-through > burn.rule.json
everlight create entity Tank --pass-through > tank.entity.json
everlight create component fuel --initial 0 --pass-through |
  everlight compose entity Tank -f tank.entity.json --with - --pass-through |
  everlight compose entity Tank --stdin --with burn.rule.json --pass-through |
  everlight create game --stdin --pass-through > fuel.game.json
everlight create snapshot -f fuel.game.json --at 100ms --pass-through |
  everlight inspect snapshot --stdin --at 125ms --json > fuel.frame.json
node -e "const r=require('./fuel.frame.json').value; require('node:assert/strict').deepEqual(r.outputs.map(e=>[e.name,e.value]),[['remaining',3]])"
```

- `set`·`increment`·`emit`은 `--value` 또는 `--expression` 중 하나를 받는다. `increment Tank.fuel`은 엔티티를 직접 지정하고 `increment fuel --via supply`는 관계를 따라간다. `wait`에는 시간만 지정한다.
- `compose effect`는 효과 한 개 또는 목록을 받아 `sequence`, `parallel`, `atomic`으로 묶는다. 기존 묶음은 한 효과로 보존한다. `validate effect`는 구조만 확인한다. 중첩과 대기·쓰기 조합의 실행 가능 여부는 게임 컴파일러가 판단한다.

### 타이머가 다시 실행될 시각 확인하기

서쪽 카메라는 1초에 60장을 촬영하고 매 1/60초마다 센서값을 따로 읽는다. `frequency`는 구간마다 횟수를 맞춘다. `every`는 1/60초를 마이크로초 단위로 반올림한 16,667µs 간격을 유지한다. 1초 시점에는 촬영 60회, 센서 읽기 59회다.

```sh
survey=examples/survey.game.yaml
everlight get timers -f "$survey" --entity West --at 1s --json > pending.json
everlight simulate game -f "$survey" --at 1s --json > survey.json
everlight create snapshot -f "$survey" --at 16667us --pass-through |
  everlight inspect timer 'Shutter/West#shoot' --stdin --json > shot.json
node -e "const a=require('node:assert/strict'), p=require('./pending.json').value
  const s=require('./survey.json').value.state.values
  a.deepEqual([s['West.frames'],s['West.samples']],[60,59])
  a.deepEqual(p.items.map(t=>[t.rule,t.due]),[['West#sample',1000020],['Shutter/West#shoot',1016667]])
  const t=require('./shot.json').value
  a.deepEqual([t.tick,t.origin,t.due],[16667,0,33333])"
```

- `tick`은 조회 시각, `due`는 다음 실행 시각, `origin`은 빈도 규칙이 그 엔티티에 처음 적용된 시각이다. 세 수치는 마이크로초다. `trigger`는 원래 선언을 유지하므로 `time`·`period`·`window`는 초 단위다. `path`는 컴파일한 게임 안의 규칙 경로다.
- `get timers`는 현재 예약된 규칙을 시각 순으로 표시한다. 같은 시각에는 선언 순서를 따른다. 대기 중인 효과와 리플레이 입력은 포함하지 않는다. `matched`는 전체 건수다. `--offset`으로 앞부분을 건너뛰고 `--limit`으로 최대 10,000건까지 지정할 수 있다. 기본값은 100건이다.
- `inspect timer 'West#mark'`로 1회 규칙을 조회하면 실행 후 `due`가 `null`이다. 등록되지 않은 ID는 `timer.missing`이다. 게임·도메인·시나리오·스냅샷을 입력할 수 있다. `--session 이름`으로 조회하면 저장된 시점을 사용하고 변경하지 않는다. 실행이 중단되면 `observed.timers`에서 같은 시각에 남은 규칙을 확인할 수 있다.

### 움직이는 예약 시각 확인하기

`deadline`은 컴포넌트에 담긴 절대 시각을 정수 마이크로초로 읽는다. `Bell.due`가 바뀌면 기존 예약을 교체한다. 현재 시각 또는 그보다 작은 값을 쓰면 예약이 풀린다.

```sh
bell=examples/bell.game.yaml
moves=examples/bell.replay.json
everlight create trigger deadline due --json
everlight inspect timer 'Bell#notify' -f "$bell" --replay "$moves" --at 400ms --json
everlight get timers -f "$bell" --replay "$moves" --at 500ms --json
everlight create snapshot -f "$bell" --replay "$moves" --at 625ms --pass-through > bell.snapshot.json
everlight inspect timer 'Bell#notify' -f bell.snapshot.json --json
everlight inspect snapshot -f bell.snapshot.json --at 2s --json > bell.frame.json
node -e "const r=require('./bell.frame.json').value; require('node:assert/strict').deepEqual(r.outputs.map(e=>[e.name,e.value]),[['ring',750000]])"
```

400ms에는 `due`가 600,000이다. 500ms에는 남은 예약이 없고 625ms에 새로 예약해 750ms에 한 번 울린다. `inspect timer`는 해제되거나 소비된 규칙의 `due`를 `null`로 표시한다. `get timers`에는 실행할 예약만 나온다.

다른 엔티티의 시각은 `create trigger deadline Bell.due`로 직접 참조하거나 `create trigger deadline due --via bell`로 관계를 따라간다. 연속적으로 변하는 식은 연결 시 `schedule.continuous`, 정수 마이크로초가 아닌 입력은 실행 시 `schedule.deadline`으로 거부된다. 연결된 코어에서 동적 예약을 지원할 때 `create trigger --help`의 `--mode` 선택지에 `deadline`이 나타난다.

### 실제 체력 변화에만 반응하기

`Beacon.health`의 범위는 0~30이다. `adjust` 입력으로 25씩 세 번 줄이고 10을 회복한다. 피격량은 규칙에서 `before`와 `after`의 차로 계산한다.

```sh
health=examples/health.game.yaml
adjust=examples/health.replay.json
everlight create trigger changed Beacon.health --direction decrease --pass-through > less.health.json
everlight explain rule 'Panel#hit' -f "$health" --json > hit.detail.json
everlight replay game -f "$health" --replay "$adjust" --tick 750000 --json > health.events.json
everlight create snapshot -f "$health" --replay "$adjust" --tick 500000 --pass-through |
  everlight inspect snapshot --stdin --tick 750000 --json > health.resumed.json
node -e "const a=require('node:assert/strict'),rule=require('./hit.detail.json').value,log=require('./health.events.json').value
  a.deepEqual(rule.watches,['Beacon.health'])
  a.deepEqual(rule.trigger,require('./less.health.json'))
  a.deepEqual(log.outputs.map(e=>[e.name,e.value]),[['hit',25],['hit',5],['recovered',10],['remaining',5],['remaining',0]])
  a.deepEqual(require('./health.resumed.json').value.outputs,log.outputs.slice(3))"
```

`--direction`은 `any`, `increase`, `decrease` 중 하나다. 생략하면 증가와 감소를 모두 관찰한다. `changed health`는 현재 엔티티, `changed health --via guard`는 관계로 찾은 엔티티에 연결한다. 이 트리거에는 게임에 보낼 입력 이름이 없다.

체력이 이미 0일 때는 피격음이 발생하지 않는다. 회복한 뒤에도 지연된 `remaining`은 피격 직후의 값 5와 0을 전달한다. 시계에 따라 계속 변하는 열을 바로 관찰하면 연결할 때 `reactive.continuous`가 된다.

### 보조 입력으로 연결하기

```sh
everlight validate replay -f "$inputs" --pass-through |
  everlight verify replay -f "$game" --against works/expedition.yaml --replay - --at 5.5s --json
everlight validate plugins -f "$orchard" --pass-through |
  everlight inspect entity Pear -f "$story" --plugins - --at 3s --json |
  node -e "const r=JSON.parse(require('node:fs').readFileSync(0,'utf8'))
    require('node:assert/strict').equal(r.value.status.values.fruit,6)"
everlight validate actions --domain examples/beacon.domain.yaml -f examples/beacon.actions.yaml --pass-through |
  everlight replay domain -f examples/beacon.domain.yaml --actions - --json
```

`--replay`, `--clock`, `--data`, `--plugins`, `--actions`, `--predicate`와 `--query` 등 문서 입력은 명령 스키마에서 `x-everlight-stdin`이 참일 때 `-`를 받을 수 있다. `--stdin`과 합해 한 곳만 지정한다. 확인할 두 게임에서 재생 입력이나 시계를 공유하면 `verify replay`가 요청당 한 번 읽은 같은 원문으로 두 실행을 준비한다. 다음 요청은 원문을 다시 읽는다.

## 달력 시각과 실행 시간 변환하기

서울 오전 8시부터 실행 1초마다 게임 안에서 한 시간이 흐른다. 오전 10시 30분은 실행 2.5초다. `query clock`은 양쪽 방향으로 시각을 찾고 `--layout`을 주면 Go 시간 형식으로도 표시한다.

```sh
everlight create clock --origin 2026-12-19T08:00:00+09:00 --zone Asia/Seoul \
  --rate 1h --elapsed 1s --pass-through > seoul.clock.json
everlight validate clock -f works/expedition.clock.yaml --json
everlight compile clock -f works/expedition.clock.yaml --pass-through > base.clock.json
everlight query clock -f seoul.clock.json --at 2s500ms --layout 15:04:05 --json > seoul.time.json
everlight query clock -f seoul.clock.json --at 2026-12-19T01:30:00Z --json > seoul.elapsed.json
printf '%s\n' '{"kind":"shift","by":"2h30m"}' |
  everlight compose clock -f base.clock.json --with - --pass-through > late.clock.json
everlight query clock -f late.clock.json --at 0 --json > late.time.json
node -e "const a=require('node:assert/strict'), t=require('./seoul.time.json').value
  a.deepEqual(require('./base.clock.json'),require('./seoul.clock.json'))
  a.equal(t.formatted,'10:30:00')
  a.equal(require('./late.time.json').value.time,t.time)
  a.equal(require('./seoul.elapsed.json').value.elapsed,2.5)"
```

- `--origin`에는 오프셋 또는 `Z`가 있는 RFC 3339 시각을 쓴다. `--zone`으로 UTC나 IANA 이름을 줄 수 있다. `--rate`와 `--elapsed`는 각각 게임 시간과 실행 시간의 양수 구간이며 기본값은 모두 1초다.
- `compose clock --with`는 `get schema clock-adjustment` 형식 한 개나 배열을 시작 시각에 순서대로 적용한다. 일광절약시간이 바뀌는 곳에서는 달력으로 다음 날 같은 시각이 24시간 뒤와 다를 수 있다.
- `validate clock --pass-through`는 입력 선언을 전달한다. `compile clock`은 구간 표기를 정규화한다. `query clock`에 달력 시각을 주면 그 시각에 도달한 첫 실행 틱과 해당 달력 시각을 반환한다. 게임이나 세션을 진행시키지 않는다.

## 엔티티 질의와 관찰식

`inspect entity`의 `status.values`와 `get entities`의 각 `values`에는 엔티티 ID를 제외한 전체 필드 이름이 나온다. `--select Stock`은 해당 구성의 모든 값을, `--select Stock.quantity,Stock.info.owner`는 명시한 필드만 읽는다. 태그는 `--with`로 검사하며 값은 없다. 선택적 필드를 지정하지 않았으면 해당 키가 없다. `false`, `null`, 빈 배열은 그대로 표시한다. 맵과 배열은 각각 하나의 값이다. `--sort`와 `--where`는 수치 필드에만 쓴다.

```sh
everlight get entities -f "$game" --replay "$inputs" --at 5.5s \
  --with component:heat --where 'speed < 4' --select speed,warmth --sort speed:asc --limit 10
everlight get entities -f "$game" --replay "$inputs" --at 5.5s --query examples/cold-party.query.yaml
everlight get entities -f "$game" --replay "$inputs" --at 5.5s --predicate examples/cold.predicate.yaml
everlight explain formula Scout -f "$game" --expression examples/scout.formula.yaml
everlight query formula Scout -f "$game" --replay "$inputs" --at 5.5s --expression examples/scout.formula.yaml
```

`--where`는 컴포넌트와 숫자의 단일 비교다. 지원 기호는 `<`, `<=`, `==`, `!=`, `>=`, `>`다. 복합 조건은 `--predicate` 또는 질의 파일의 `predicate`에 엔진 조건식을 넣는다. `--query`와 개별 질의 옵션은 동시에 지정하지 않는다. `matched`는 개수 제한 전 결과다. 관계를 따라가려면 `--related-to entity/Scout --relation follows`처럼 출발점과 관계를 함께 지정한다. 수식과 조건식은 명시적인 참조와 등록 연산으로 작성한다. `query formula`의 예제 결과는 `warmth / speed`의 값 12.5다.

게임에서 선언한 질의를 실행하려면 `get entities -f guild.json --named Nearby`처럼 이름을 준다. 엔진이 먼저 선언의 정렬, 제한과 관계 포함을 적용한다. 추가 조건과 `--limit`은 이 결과 안에서만 처리한다.

- `--related-to Sun --relation members`는 역방향 역할로 길드원을 조회한다. `--related-to Sun --relation Membership --reverse`도 같은 방향이다. 연결이 없는 역할은 빈 목록을 반환한다. 선언과 연결 어디에도 없는 이름은 `query.relation`으로 거절한다.
- `--include Learned,Progress`는 각 결과의 `relations`에 해당 연결을 담는다. 이름 질의에 이미 있는 관계도 유지한다. 역방향을 따라가도 연결의 `from`과 `to`는 선언한 방향이다. 관계의 숙련도나 단계는 `fields`에서 읽는다.
- `--query` 문서에서는 `{"related":{"entity":"Sun","relation":"Membership","reverse":true},"include":["Learned","Progress"]}`처럼 쓴다. 세션에서도 같은 조건을 쓸 수 있다.

### 게임에 질의를 등록하고 조건 좁히기

앞에서 만든 Medic은 부상 전 `Health.current`가 45, 부상 후에는 38이다. 살아 있으며 현재 체력이 40보다 낮은 대상을 찾는다. `Living`은 게임에 넣기 전에도 다른 질의의 재료로 쓸 수 있다.

```sh
everlight create predicate above -f medic.current.json --value 0 --pass-through |
  everlight create query Living --requires '["Health"]' --predicate - --pass-through > living.query.json
cat > low.terms.yaml <<'YAML'
where:
  kind: below
  left: { kind: ref, component: Health, path: [current] }
  right: 40
orderBy:
  - { value: { kind: ref, component: Health, path: [current] }, direction: asc }
limit: 2
YAML
everlight compose query Critical -f living.query.json --with low.terms.yaml --pass-through |
  everlight compose game -f medic.game.json --with - --pass-through > triage.game.json
everlight get queries -f triage.game.json --json > triage.queries.json
everlight export query Critical -f triage.game.json --pass-through > urgent.query.json
everlight get entities --named Critical -f triage.game.json --json > stable.json
everlight get entities --named Critical -f triage.game.json --replay medic.replay.json \
  --at 1s --select Health.current --json > critical.json
node -e "const a=require('node:assert/strict')
  a.deepEqual(require('./triage.queries.json').value.items,[require('./urgent.query.json')])
  a.deepEqual(require('./stable.json').value.items,[])
  a.deepEqual(require('./critical.json').value.items,[{id:'Medic',values:{'Health.current':38}}])"
```

- `get schema named-query`는 게임에 등록하는 선언, `get schema query-terms`는 합성할 조건, `get schema entity-query`는 실행 시 적용할 추가 필터다. `get schema query`는 게임 데이터 카탈로그의 조회 형식이다.
- `compose query`의 `--with`는 조건 객체 또는 완성된 질의를 받는다. 엔진의 `refine`은 필수 컴포넌트와 포함할 관계를 합치고 두 조건을 모두 만족하도록 한다. 새 정렬·제한·순회·공간 범위를 주면 해당 설정이 교체된다.
- `create query`의 `--include`, `--order-by`는 JSON 배열, `--traverse`와 `--within`은 JSON 객체다. 예를 들어 `--traverse '{"start":"A","relation":"Supplies"}'`로 시작점과 관계를 지정한다. 공간 범위는 좌표, 중심, 반경, 단위와 좌표계를 담는다.

## 같은 검사 도구로 여러 응답 읽기

[scout.inspector.yaml](../examples/scout.inspector.yaml)은 Scout 조회의 JSON 응답을 받아 열과 보온의 합, 이동 속도를 두 줄로 표시한다. 한 번 만든 도구를 서로 다른 시각에 재사용해 보자.

```sh
panel=examples/scout.inspector.yaml
everlight validate inspection -f "$panel" --json
for at in 5s 5.5s; do
  everlight inspect entity Scout -f works/expedition.compose.yaml \
    --replay works/expedition.replay.json --at "$at" --json |
    everlight query inspection -f "$panel" --input - --pass-through > "readings-$at.json"
done
everlight explain inspection -f "$panel" --json > panel-history.json
node -e "const a=require('node:assert/strict')
  a.deepEqual(require('./readings-5s.json').map(r=>r.value),['40 + 20 = 60','Scout · 4'])
  a.deepEqual(require('./readings-5.5s.json').map(r=>r.value),['40 + 0 = 40','Scout · 3.2'])
  a.deepEqual(require('./panel-history.json').value.steps[3].previous.source,['parts',0,'parts',0])"
```

- `get schema inspector`는 엔진의 검사 도구 선언 규격이다. 도구 파일을 읽을 때는 `inspection`을 쓴다. `--workspace`에서 쓰는 `inspector`는 작업 공간의 창을 가리킨다.
- `compile inspection`은 재사용할 선언, `--emit rows`는 유효한 행과 입력 경로, `--emit steps`는 선언 순서에 따른 편집 이력을 반환한다. `inspect inspection`은 목록과 이력에 `--input`으로 읽은 값을 함께 보여 준다.
- `query inspection --row speed`는 모든 행을 성공적으로 읽은 뒤 해당 행만 골라낸다. 입력에 필요한 필드가 없으면 선언의 첫 실패 위치를 알려 주고 일부 결과를 내보내지 않는다. `--input`의 경로는 JSON 또는 YAML의 최상위부터 시작한다. 예제의 `value`는 `--json` 응답에 들어 있는 값이다.
- `explain inspection`은 Studio와 같은 원문 위치로 행을 추적한다. `steps[].source`는 해당 연산이고 `previous`는 교체하거나 지운 직전 정의다. `start.offset`과 `end.offset`은 UTF-16 기준으로 시작과 끝 다음을 가리킨다.

### 검사 행 만들고 교체하기

`--path`는 객체의 키와 배열의 0부터 시작하는 인덱스를 순서대로 적는 JSON 배열이다. 다음 예제는 Scout의 이동 속도만 표시하는 도구를 만들고, 같은 ID의 행을 교체한 뒤 다시 꺼낸다.

```sh
everlight create readout speed --label '이동 속도' \
  --path '["value","status","values","speed"]' --pass-through |
  everlight create inspection Walk --with - --pass-through > walk.inspector.json
everlight create readout speed --label '이동 속도' --prefix 'Scout · ' \
  --path '["value","status","values","speed"]' --pass-through |
  everlight compose inspection -f walk.inspector.json --replace - --pass-through > walk-v2.json
everlight inspect entity Scout -f works/expedition.compose.yaml \
  --replay works/expedition.replay.json --at 5.5s --json |
  everlight query inspection -f walk-v2.json --input - --pass-through > walk-values.json
everlight export readout speed -f walk-v2.json --pass-through > speed-row.json
everlight compose inspection -f walk-v2.json --remove speed --pass-through |
  everlight get readouts --stdin --pass-through > empty-rows.json
node -e "const a=require('node:assert/strict')
  a.equal(require('./walk-values.json')[0].value,'Scout · 3.2')
  a.deepEqual(require('./speed-row.json'),require('./walk-v2.json').parts[1].row)
  a.deepEqual(require('./empty-rows.json'),[])
  a.equal(require('./walk.inspector.json').parts.length,1)"
```

- `create readout`에는 `--path`와 함께 `--labels '{"true":"열림","false":"닫힘"}'`, `--prefix`, `--suffix`를 쓸 수 있다. 한 행에서 여러 값을 읽을 때는 `--content '[{"kind":"valueAt","path":["inside"]}," / ",{"kind":"valueAt","path":["capacity"]}]'`를 사용한다.
- `create inspection`은 빈 도구에서 시작한다. `--base field` 또는 `--base surface`를 지정하면 엔진의 기본 도구를 첫 부분에 넣는다. `--with`는 하나의 행, 중첩한 검사 도구, 교체·삭제 명령 또는 이들을 섞은 배열을 받는다.
- `compose inspection`에는 `--with`, `--replace`, `--remove` 중 하나만 지정한다. 교체는 위치를 유지하고, 삭제한 뒤 다시 추가한 행은 맨 뒤에 놓인다. `get readouts`와 `export readout`은 현재 적용되는 선언을 돌려준다. 편집 이력까지 보관하려면 `compile inspection --pass-through`로 도구 전체를 저장한다.

## 키프레임 트랙에서 값 읽기

승강대가 한 번에 1초씩 4 m를 오르내린다. 첫 키의 `smoothStep`은 구간의 시작과 끝에서 속도가 0이 되는 방식으로 두 값을 잇는다. 마지막 키의 400 cm는 계산식에서 m로 바꾼다.

```sh
everlight get schema track --json
everlight validate track -f examples/lift.track.yaml --pass-through |
  everlight compile track --stdin --pass-through > lift.track.json
everlight inspect track -f lift.track.json --at 250ms --json > lift.up.json
everlight query track -f lift.track.json --at 1.75s --pass-through > lift.down.json
everlight connect track -f lift.track.json --pass-through |
  everlight query formula Scout -f works/expedition.compose.yaml --at 1.75s \
    --expression - --json > lift.clock.json
node -e "const a=require('node:assert/strict'), up=require('./lift.up.json').value
  a.equal(up.track.duration,1)
  a.deepEqual(up.value,{kind:'quantity',unit:'m',value:0.625})
  a.deepEqual(up.value,require('./lift.down.json'))
  a.equal(up.value.value,require('./lift.clock.json').value.value)"
```

- `inspect track`은 한 방향의 길이(초), 키 개수, 값 범위, 재생 방식과 지정 시각의 값을 보여 준다. 기본 시각은 0초다. `query track --at`은 계산된 수량만 반환한다.
- `connect track`은 시뮬레이션 시각을 읽는 게임 수식을 만든다. `--expression`으로 경과 초를 계산하는 다른 식을 줄 수 있다. 예를 들어 `{"kind":"add","left":{"kind":"gameTime"},"right":-1}`을 주면 1초 뒤부터 재생한다. 게임 수식의 결과는 트랙 단위의 숫자다.
- `once`는 끝에서 정지하고 `loop`는 끝에 도착할 때 처음으로 돌아간다. `pingPong`은 끝에서 반대로 재생한다. 키 시각은 0부터 시작해 마이크로초 단위로 증가한다. 키마다 다음 구간을 `hold`, `linear` 또는 `smoothStep`으로 지정한다. 원본 키 식은 `compile track` 후에도 남는다.

### 키프레임 만들고 이어 붙이기

첫 키는 0 m, 다음 키는 400 cm를 m로 바꾼 식이다. 두 키로 앞에서 사용한 승강대 트랙을 만들고 2초에 멈추는 별도 트랙을 만든다.

```sh
everlight create measure --unit m --value 0 --pass-through |
  everlight create keyframe --stdin --at 0s --ease smoothStep --pass-through > base.key.json
everlight create measure --unit cm --value 400 --pass-through |
  everlight compose measure convert --stdin --to m --pass-through |
  everlight create keyframe --stdin --at 1s --pass-through |
  everlight create track -f base.key.json --with - --unit m --mode pingPong \
    --pass-through > climb.json
everlight export keyframe 1 -f climb.json --pass-through > summit.key.json
everlight create measure --unit m --value 0 --pass-through |
  everlight create keyframe --stdin --at 2s --pass-through |
  everlight compose track -f climb.json --with - --mode once --pass-through > up-and-down.json
everlight query track -f up-and-down.json --at 1.75s --pass-through > descent.json
node -e "const a=require('node:assert/strict')
  a.deepEqual(require('./climb.json'),require('./lift.track.json'))
  a.equal(require('./summit.key.json').value.kind,'convert')
  a.deepEqual(require('./descent.json'),{kind:'quantity',unit:'m',value:1})"
```

- `create keyframe`은 측정식을 그대로 저장한다. `--ease`의 기본값은 `linear`다. `export keyframe`은 0부터 세는 번호로 키 하나를 반환한다.
- `create track`은 키 한 개 또는 배열을 읽고 `--with`가 있으면 그 뒤에 덧붙인다. 트랙 하나에 2~4,096개의 키가 필요하다. 기본 재생 방식은 `once`다.
- `compose track`에는 키 추가(`--with`), 재생 방식 변경(`--mode`) 중 하나 이상을 지정한다. 기존 트랙 파일은 수정하지 않는다. 키 시각의 순서나 단위가 잘못되면 `error.path`에는 조립한 트랙의 키 번호, `locations[].source`에는 해당 입력의 위치가 표시된다.

### Studio와 같은 구간 미리보기

```sh
everlight preview source -f examples/lift.track.yaml --at 1.75s --read-only --json > curve.json
node -e "const a=require('node:assert/strict'), v=require('./curve.json').value
  a.equal(v.time,1.75)
  a.equal(v.track.preview.position,0.25)
  a.equal(v.track.preview.value,0.625)
  a.deepEqual(v.track.preview.ticks,[0,1000000])
  a.deepEqual(v.track.preview.values,[0,4])"
```

`validate source`는 키 개수와 값 범위를 확인한다. `preview source`에서만 `track.preview`가 추가된다. `position`은 지정한 시각을 반복·왕복 방식에 맞춰 트랙 안으로 옮긴 위치(초)다. 각 키에 해당하는 `ticks`는 정수 마이크로초, `values`는 트랙 단위로 계산한 값, `easing`은 엔진이 사용하는 보간 코드다. 선언을 편집하려면 `compile track`으로 원래 식과 보간 이름을 받아 사용한다.

## 클립에서 보행 자세 읽기

발 높이(`clearance`)는 0.25초마다 방향을 바꾼다. 발목 각도(`pitch`)는 0.5초 동안 −20°에서 30°로 바뀐 뒤 멈춘다. 같은 시각에 두 채널을 함께 읽고, 각도 하나만 꺼내 라디안으로 변환할 수도 있다.

```sh
everlight validate clip -f examples/stride.clip.yaml --pass-through |
  everlight compile clip --stdin --pass-through > stride.clip.json
everlight inspect clip -f stride.clip.json --at 250ms --json > stride.info.json
everlight query clip -f stride.clip.json --at 750ms --pass-through > pose.json
everlight preview source -f stride.clip.json --at 750ms --json > stride.preview.json
everlight query clip -f stride.clip.json --at 750ms --channel pitch --pass-through |
  everlight compose measure convert --stdin --to rad --pass-through |
  everlight query measure --stdin --pass-through > pitch.rad.json
node -e "const a=require('node:assert/strict'), first=require('./stride.info.json').value
  const later=require('./pose.json')
  a.equal(first.clip.duration,0.5)
  a.equal(first.pose.pitch.value,5)
  a.deepEqual(first.pose.clearance,{kind:'quantity',unit:'m',value:0.16})
  a.deepEqual(first.pose.clearance,later.clearance)
  a.equal(later.pitch.value,30)
  a.deepEqual(later,require('./stride.preview.json').value.clip.pose)
  a.equal(require('./pitch.rad.json').value,Math.PI/6)"
```

`clip.duration`은 마지막 키의 시각이다. 트랙마다 원래 길이와 반복 방식이 유지된다. `inspect clip`의 기본 시각은 0초다. `query clip`은 `--at`이 필요하며 `--channel`을 생략하면 채널 이름을 키로 하는 객체가 나온다. `get schema pose`로 그 형식을 확인할 수 있다.

### 채널 조립과 추출

발 높이와 발목 각도를 따로 꺼낸다. 각도 트랙에 다시 이름을 붙여 발 높이 클립 뒤에 넣으면 기존 순서와 재생 방식이 유지된다.

```sh
everlight get channels -f examples/stride.clip.yaml --json > stride.channels.json
everlight export channel clearance -f examples/stride.clip.yaml --pass-through |
  everlight create clip --stdin --pass-through > barefoot.clip.json
everlight export channel pitch -f examples/stride.clip.yaml --emit track --pass-through |
  everlight create channel pitch --stdin --pass-through |
  everlight compose clip -f barefoot.clip.json --with - --pass-through > assembled.clip.json
node -e "const a=require('node:assert/strict')
  a.deepEqual(require('./stride.channels.json').value.map(c=>c.id),['clearance','pitch'])
  a.deepEqual(require('./assembled.clip.json'),require('./stride.clip.json'))"
```

`create clip`은 채널 한 개, 클립 한 개 또는 두 종류가 섞인 배열을 읽는다. `--with`가 있으면 순서대로 덧붙인다. `compose clip`의 첫 입력은 기존 클립이며 `--with`가 필요하다. 채널은 1~128개이고 이름은 고유해야 한다. 같은 이름이 있으면 `error.context.first`에 처음 등장한 번호가 0부터 표시된다. `error.path`는 조립한 클립의 경로이고 `locations[].source`는 입력 파일의 경로다.

### 보행 클립으로 발끝 위치 읽기

`Walker`의 발목에서 발끝까지는 아래로 8cm, 앞으로 20cm다. 250ms에 클립의 `clearance`는 16cm, `pitch`는 5°다. 발목을 올린 뒤 회전하고 그 좌표계에서 발끝으로 이동한다.

```sh
walker=examples/walker.skeleton.yaml
everlight validate skeleton -f "$walker" --pass-through |
  everlight inspect skeleton --stdin --json > walker.rest.json
everlight compile skeleton -f "$walker" --emit inputs --pass-through > walker.inputs.json
everlight query clip -f examples/stride.clip.yaml --at 250ms --pass-through |
  everlight query skeleton -f "$walker" --pose - --joint Toe --pass-through > toe.json
node -e "const a=require('node:assert/strict'),v=require('./walker.rest.json').value
  a.deepEqual(v.skeleton.order,['Ankle','Toe'])
  a.deepEqual(v.rest.joints.Toe.position,[0,0,0.2])
  a.deepEqual(require('./walker.inputs.json').map(x=>x.id),['clearance','pitch'])
  const toe=require('./toe.json'),angle=Math.PI/36
  a.equal(toe.space.unit,'m')
  a.ok(Math.abs(toe.position[1]-(0.24-0.08*Math.cos(angle)-0.2*Math.sin(angle)))<1e-12)"
```

- `--pose`가 없으면 각 입력을 0으로 둔 기준 자세를 읽는다. `inspect skeleton`은 선언 순서와 계산 순서, 채널별 단위와 사용 위치를 포함한다. `query skeleton`에서 `--joint`를 생략하면 모든 관절이 나온다. 위치는 `space.unit`, 회전은 `[x,y,z,w]` 순서의 단위 쿼터니언이다.
- `--pose`는 채널 이름별 수량을 받는다. `get schema pose`로 입력 모양을, `get schema joint-pose`로 계산 결과를 확인한다. 필요한 채널과 단위는 `compile skeleton --emit inputs`에 나온다. 추가 채널은 허용한다. 선언한 각도가 `deg`일 때 `rad`를 보내면 `unit.mismatch`와 해당 입력 위치가 돌아온다.
- 원문에 관절 위치를 표시하려면 `everlight preview source -f examples/walker.skeleton.yaml --json`을 쓴다. `value.posture.sources`에는 선언 순서로 `Toe`와 `Ankle` 이름의 UTF-16 시작 위치와 끝 다음 위치가 담긴다. 정적 계층은 `--at`을 주어도 시각 0의 기준 자세를 반환한다. `validate source`는 계층만 연결한다.

### 이동과 회전을 순서대로 작성하기

발목의 고정 높이를 정하고 위로 미끄러지는 단계와 돌리는 단계를 차례로 더한다. 마지막 명령은 완성된 발목을 예제에서 꺼내 대조한다.

```sh
everlight create joint-step offset --unit m --xyz '[0,0.08,0]' --pass-through |
  everlight create joint Ankle --stdin --pass-through > fixed.ankle.json
everlight create joint-step slide --axis y --unit m --drive clearance --pass-through |
  everlight compose joint -f fixed.ankle.json --with - --pass-through > sliding.ankle.json
everlight create joint-step turn --axis x --unit deg --drive pitch --pass-through |
  everlight compose joint -f sliding.ankle.json --with - --pass-through > ankle.joint.json
everlight export joint Ankle -f examples/walker.skeleton.yaml --pass-through > example.ankle.json
node -e "require('node:assert/strict').deepEqual(require('./ankle.joint.json'),require('./example.ankle.json'))"
```

- `offset`은 길이 단위와 `--xyz`를 받는다. `slide`와 `turn`은 `--axis x|y|z`나 `--vector '[0,2,0]'`로 방향을 지정한다. 축 정규화와 영벡터 검사는 전체 계층을 컴파일할 때 수행한다.
- `--drive`는 채널 이름, `--value`는 상수다. 둘 다 `--unit`이 필요하다. 이동은 `m`·`cm`·`km`, 회전은 `deg`·`rad`를 쓴다. 길이는 계층의 단위와 같아야 한다.
- `--measure`는 수량이나 변환식에서 단위를 얻어 원래 식을 보존한다. 예를 들어 `everlight create measure --unit deg --value 90 --pass-through | everlight create joint-step turn --axis y --measure - --json`으로 회전을 만들 수 있다.

### 뒤에 오는 부모 관절 연결하기

발끝만 먼저 저장했다가 같은 좌표계를 사용하는 발목을 나중에 합친다. 각각의 변환 순서와 단위는 그대로 유지된다.

```sh
walker=examples/walker.skeleton.yaml
everlight export joint Toe -f "$walker" --emit steps --pass-through |
  everlight create joint Toe --parent Ankle --stdin --pass-through |
  everlight create skeleton Walker --unit m --stdin --pass-through > toes.json
everlight export joint Ankle -f "$walker" --pass-through |
  everlight compose skeleton -f toes.json --with - --pass-through |
  everlight validate skeleton --stdin --pass-through > foot.json
everlight get joints -f foot.json --pass-through > joints.json
everlight compile skeleton -f "$walker" --pass-through > checked.walker.json
node -e "const a=require('node:assert/strict')
  a.deepEqual(require('./foot.json'),require('./checked.walker.json'))
  a.deepEqual(require('./joints.json').map(j=>j.id),['Toe','Ankle'])"
```

- `create joint`에서 `--parent`를 생략하면 뿌리 관절이다. 단계 한 개나 배열을 읽는다. 빈 관절도 만들 수 있다. `compose joint --with`는 이동과 회전 단계를 원래 순서 뒤에 더한다.
- `create skeleton`과 `compose skeleton`은 관절, 계층 조각, 두 종류가 섞인 배열을 받는다. 전체 관절은 최대 512개, 관절별 변환은 32개다. 좌표계 이름과 길이 단위가 다른 조각은 조립할 수 없다. `toes.json`만 검사하면 아직 `Ankle`이 없어서 `animation.parent`가 된다.
- `get joints`는 선언 순서를 유지한다. 계산 순서는 `inspect skeleton`의 `skeleton.order`를 확인한다. `export joint`는 요청한 이름이 중복되어 있으면 `joint.ambiguous`로 거부한다.

### 관절과 클립을 한 리그로 묶기

`create rig`는 계층의 각 구동 입력을 동작의 채널에 연결한다. `compile rig --emit bindings`로 입력을 사용한 경로와 값을 공급하는 트랙의 경로를 함께 볼 수 있다.

```sh
everlight create rig -f examples/walker.skeleton.yaml --motion examples/stride.clip.yaml --pass-through |
  everlight validate rig --stdin --pass-through > stride.rig.json
everlight compile rig -f stride.rig.json --emit bindings --pass-through > stride.bindings.json
everlight inspect rig -f stride.rig.json --at 250ms --json > step.frame.json
everlight compile rig -f stride.rig.json --emit motion --pass-through |
  everlight compose rig -f stride.rig.json --motion - --pass-through |
  everlight query rig --stdin --at 250ms --joint Toe --pass-through > step.toe.json
node -e "const a=require('node:assert/strict'),f=require('./step.frame.json').value
  const tip=require('./step.toe.json'),links=require('./stride.bindings.json')
  a.deepEqual(links.map(x=>x.id),['clearance','pitch'])
  a.deepEqual(tip.position,f.pose.joints.Toe.position)
  a.ok(Math.abs(tip.position[1]-0.1428732756031287)<1e-12)
  a.equal(f.rig.driver,null)"
```

- `compose rig --skeleton`이나 `compose rig --motion`은 지정한 부분만 교체한 뒤 기존 제약까지 다시 연결한다. `compile rig --emit skeleton|motion|rest`로 계층, 동작, 기준 자세를 각각 추출할 수 있다. 기준 자세와 첫 키의 자세는 다를 수 있다.
- 단일 클립에는 구동값이 없다. 블렌드 트리를 연결하면 `inspect rig`와 `query rig`에서 `--driver`로 축 단위의 수치를, `--measure`로 단위가 있는 식을 지정할 수 있다. 생략하면 첫 기준점이 선택된다. 원문 위치가 필요한 `preview source`는 `--measure`를 받는다.
- 입력 이름을 찾지 못하면 `animation.missingInput`이 계층의 구동 입력을, 단위가 다르면 `unit.mismatch`가 동작의 트랙 단위를 가리킨다. `error.path`는 조립한 리그 기준이고 `locations[].source`는 원래 파일 기준이다.

### 발끝의 경로를 한 번에 읽기

`trace rig`는 지정한 관절 하나를 여러 시각에서 읽는다. 시간 간격이 일정할 필요가 없고, 같은 시각이 여러 번 나와도 각 행이 보존된다.

```sh
everlight create rig -f examples/walker.skeleton.yaml --motion examples/stride.clip.yaml --pass-through > trace.rig.json
printf '%s\n' '- at: 250ms' '- at: 0' '- at: 250ms' '- at: 0.75' |
  everlight trace rig -f trace.rig.json --joint Toe --timeline - --pass-through > toe.path.json
node -e "const a=require('node:assert/strict'),p=require('./toe.path.json')
  a.deepEqual(p.frames.map(f=>f.time),[0.25,0,0.25,0.75])
  a.deepEqual(p.frames[0],p.frames[2])
  a.notDeepEqual(p.frames[0].rotation,p.frames[1].rotation)"
```

- `get schema rig-timeline`은 1~4096개 표본으로 이루어진 배열의 규격이다. `at`은 초 단위 수나 기간 문자열이다. 블렌드 트리는 각 표본에 `driver: {kind: quantity, unit: m/s, value: 5}` 같은 수량이나 단위 변환식을 더할 수 있다. 생략한 행은 매번 첫 기준점을 사용한다.
- 결과는 `get schema joint-trace`로 확인한다. 위치와 회전은 `query rig --joint`와 순서가 같다. 잘못된 행이 있으면 전체 요청이 실패한다. `locations[].source`의 첫 번호가 입력에서 문제가 생긴 행이다. 관절 변환 자체의 실패는 리그 원문을 가리킨다.

### 팔이 손잡이에 닿는지 확인하기

지면에 목표를 투영하는 제약을 쓰는 경우 `inspect rig --trace`의 `contacts`에 제약 번호, 접촉 위치, 지면 법선, 간격과 보정된 목표를 담는다. `get schema contact-sample`로 한 항목의 구조를 확인한다. 아래 손잡이처럼 투영하지 않는 제약에서는 이 필드가 없다.

`grab.rig.yaml`은 길이가 각각 1m인 위팔과 아래팔로 움직이는 손잡이를 잡는 예제다. `Wrist`가 닿지 않으면 `outside: clamp`에 따라 닿을 수 있는 가장 가까운 지점까지 팔을 편다.

```sh
arm=examples/grab.rig.yaml
everlight compile rig -f "$arm" --emit steps --pass-through > arm.steps.json
everlight inspect rig -f "$arm" --at 250ms --trace --json > arm.near.json
everlight inspect rig -f "$arm" --at 750ms --trace --json > arm.far.json
node -e "const a=require('node:assert/strict'),near=require('./arm.near.json').value
  const far=require('./arm.far.json').value
  a.deepEqual(far.constraints.steps,require('./arm.steps.json'))
  a.equal(near.constraints.results[0].status,'reached')
  a.deepEqual(near.pose.joints.Wrist.position,[1,0,0])
  a.equal(far.constraints.results[0].status,'clamped')
  a.equal(far.constraints.results[0].residual,1)
  a.deepEqual(far.pose.joints.Wrist.position,[2,0,0])"
```

- `compile rig --emit constraints`는 선언한 순서를, `--emit steps`는 읽고 바꾸는 관절과 의존 관계를 실행 순서로 보여 준다. `after`는 먼저 계산해야 하는 제약의 선언 번호다. 번호는 0부터 시작한다.
- `inspect rig --trace`는 한 자세의 제약 계산을 설명한다. `distance`와 `residual`은 좌표계의 길이 단위다. `trace rig --joint Wrist --timeline`은 여러 자세에서 손목의 경로를 읽는다. `outside: reject`로 도달하지 못하면 `animation.unreachable`, 목표 참조 위치, 실패한 `observed.sample` 번호와 `observed.time`을 반환한다. 성공한 앞 표본은 보내지 않는다.

`everlight preview source -f examples/grab.rig.yaml --at 750ms --json`의 `value.posture.constraints`는 Studio와 같은 실행 순서로 손목, 목표, 선행 제약, 도달 결과와 목표 이름의 원문 범위를 제공한다. 이 필드는 제약 원문 추적을 제공하는 코어에서 제약이 있는 리그를 읽을 때 나온다. `resolve source`로 목표 관절이 선언된 위치를 찾고 `complete source`로 순환을 만들지 않는 후보를 확인한다.

### 두 마디 팔에 목표를 지정하기

기존 팔의 계층과 동작을 분리해 제약이 없는 리그를 만든다. 손잡이를 향하는 제약을 더하고 원래 예제와 같은지 확인한다.

```sh
everlight compile rig -f examples/grab.rig.yaml --emit motion --pass-through > handle.clip.json
everlight compile rig -f examples/grab.rig.yaml --emit skeleton --pass-through |
  everlight create rig --stdin --motion handle.clip.json --pass-through > free.arm.json
everlight create two-bone --root Shoulder --hinge Elbow --tip Wrist --pole y --pass-through |
  everlight create reach --stdin --target Handle --outside clamp --pass-through |
  everlight compose rig -f free.arm.json --with - --pass-through > linked.arm.json
everlight export constraint 0 -f linked.arm.json --emit chain --pass-through > arm.chain.json
everlight get constraints -f examples/grab.rig.yaml --pass-through > grab.constraints.json
node -e "const a=require('node:assert/strict'),arm=require('./linked.arm.json')
  a.deepEqual(arm.constraints,require('./grab.constraints.json'))
  a.deepEqual(arm.constraints[0].chain,require('./arm.chain.json'))"
```

- `--pole`은 굽힘 방향의 기준 축이다. `--vector '[0,-2,0]'`처럼 직접 지정할 수도 있다. `create reach`는 `create constraint`의 별칭이다. `--outside`의 기본값은 `reject`다.
- `get constraints`와 `export constraint`는 참조를 고치기 전에도 선언 순서로 읽는다. `compose rig --with`는 제약 하나 또는 목록을 덧붙인 뒤 전체를 다시 연결한다. 빈 목록은 입력 리그를 그대로 돌려준다. `--with`, `--skeleton`, `--motion`은 한 번에 하나만 쓴다.

### 발바닥을 경사로에 맞추기

[한 걸음](../examples/free-step.rig.yaml)은 `Guide`의 X 위치를 움직이는 `stride`와 발목을 띄울 간격 `lift`를 담고 있다. `Hip → Knee → Ankle`을 두 마디로 연결하고 [경사로](../examples/ramp.surface.json)의 법선에 발목의 로컬 Y축을 맞춘다.

```sh
everlight create two-bone --root Hip --hinge Knee --tip Ankle --pole z --pass-through |
  everlight create reach --stdin --target Guide --pass-through |
  everlight compose constraint --stdin --surface examples/ramp.surface.json \
    --drive lift --align-to-normal y --pass-through |
  everlight compose rig -f examples/free-step.rig.yaml --with - --pass-through > dock-step.rig.json
for at in 0s 500ms 1s; do
  everlight inspect rig -f dock-step.rig.json --at "$at" --trace --pass-through > "foot-$at.json"
done
everlight export constraint 0 -f dock-step.rig.json --emit clearance --pass-through > lift-channel.json
node -e "const a=require('node:assert/strict')
  a.deepEqual(require('./lift-channel.json'),{kind:'drive',id:'lift',unit:'m'})
  for(const [at,dist] of [['0s',0],['500ms',0.162],['1s',0]]){
    const frame=require('./foot-'+at+'.json'), sole=frame.pose.joints.Sole.position
    a.equal(frame.constraints.results[0].status,'reached')
    const gap=Math.hypot(...frame.contacts[0].position.map((v,i)=>v-sole[i]))
    a.ok(Math.abs(gap-dist)<1e-12)
  }"
```

- `--surface`와 함께 `--drive lift` 또는 `--clearance distance.json`을 쓴다. `--drive`는 지면 길이 단위를 쓰는 채널이다. `--clearance`는 거리 식이나 내보낸 채널 선언을 받는다. 두 번째 지면을 지정할 때 기존 정렬 축은 유지된다.
- 투영만 선언한 뒤 `compose constraint --stdin --align-to-normal y`로 정렬을 추가해도 된다. `--vector '[0,1,0]'`은 직접 지정한 로컬 축이다. `export constraint 0 --emit reach`는 투영 전 제약을, `--emit surface`와 `--emit clearance`는 그 조각을 추출한다.
- `compose rig --with`에서 관절·채널·좌표계·축·고정 간격의 유효성을 확인한다. 채널의 음수 간격과 격자 밖의 목표는 해당 시각을 읽을 때 드러난다. `contacts[].position`은 지면 표본이고 `goal`은 간격을 반영한 목표다. 실제 발바닥 위치와의 차이는 위 예제처럼 따로 확인한다. 이 연산은 한 점을 기준으로 정렬하며 마찰이나 몸 전체의 균형을 계산하지 않는다.

### 한 제약의 접촉과 도달 상태를 여러 시각에서 비교하기

[앞에서 만든 보행 리그](#발바닥을-경사로에-맞추기)의 제약 0을 중간, 처음, 끝, 중간 순서로 읽는다. 시각은 입력 순서를 따르며 반복할 수 있다.

```sh
printf '%s\n' '[{"at":"500ms"},{"at":0},{"at":"1s"},{"at":0.5}]' |
  everlight trace constraint 0 -f dock-step.rig.json --timeline - --pass-through > foot-path.json
printf '%s\n' '[{"at":"250ms"},{"at":"750ms"}]' |
  everlight trace constraint 0 -f examples/grab.rig.yaml --timeline - --pass-through > hand-path.json
node -e "const a=require('node:assert/strict'), leg=require('./foot-path.json')
  a.equal(leg.tip,'Ankle')
  a.deepEqual(leg.frames.map(f=>f.contact.clearance),[0.252,0.09,0.09,0.252])
  a.deepEqual(leg.frames[0],leg.frames[3])
  const hand=require('./hand-path.json')
  a.deepEqual(hand.frames.map(f=>f.result.status),['reached','clamped'])
  a.equal(hand.frames[1].result.residual,1)
  a.equal(hand.frames[1].contact,undefined)"
```

- 제약 번호는 원본 선언에서 0부터 센다. 각 항목의 `tip`은 계산된 끝 관절 자세, `result`는 해당 제약의 도달 상태다. 지면에 투영한 제약에서만 `contact`가 나온다. 여러 제약의 실행 순서가 달라져도 선언 번호를 기준으로 연결한다.
- `trace rig`와 같은 `rig-timeline` 입력을 받는다. 최대 4,096개 시각과 각 시각의 선택적 `driver` 식을 지정할 수 있다. `get schema constraint-timeline`으로 응답 본문을 확인한다. 중간에 리그 계산이 실패하면 `observed.sample`과 `observed.time`으로 첫 실패 지점을 확인한다. 계산 도중 취소하거나 실패하면 앞선 자세도 출력하지 않는다.

### 속도별 자세와 기준점 읽기

`gait.blendTree.yaml`은 정지·걷기·달리기를 각각 0, 3, 7 m/s에 놓는다. 걷기의 원자료는 10.8 km/h를 m/s로 바꾸는 식이다. 걷기 클립에서 채널 순서를 뒤집어도 같은 이름끼리 대응한다.

```sh
everlight validate blend-tree -f examples/gait.blendTree.yaml --pass-through |
  everlight compile blend-tree --stdin --pass-through > gait.tree.json
everlight inspect blend-tree -f gait.tree.json --at 500ms --driver 5 --json > gait.info.json
everlight create measure --unit km/h --value 10.8 --pass-through |
  everlight compose measure convert --stdin --to m/s --pass-through |
  everlight query blend-tree -f gait.tree.json --measure - --at 500ms --channel heel \
    --pass-through > heel.json
node -e "const a=require('node:assert/strict'), v=require('./gait.info.json').value
  a.deepEqual(v.blendTree.stops,[0,3,7])
  a.deepEqual(v.pose.heel,{kind:'quantity',unit:'m',value:0.25})
  a.deepEqual(v.pose.angle,{kind:'quantity',unit:'deg',value:40})
  a.equal(require('./heel.json').value,0.125)
  a.equal(require('./gait.tree.json').stops[1].at.kind,'convert')"
```

`--driver`는 트리에 선언된 단위로 읽는 숫자다. `--measure`는 그 단위로 계산되는 식이다. 둘 중 하나를 지정하거나 생략해 첫 기준점을 선택한다. 축의 범위를 벗어나면 가장 가까운 끝의 클립을 사용한다. `query blend-tree`는 `--at`이 필요하며 `--channel`을 생략하면 전체 자세를 돌려준다. `get schema blend-tree`로 엔진의 `blendTree` 선언 형식을 확인할 수 있다.

### 기준점 조립하기

기존 트리에서 정지와 달리기 기준점은 그대로 꺼낸다. 걷기는 클립과 속도 식을 각각 추출해 다시 결합한다.

```sh
everlight export blend-stop 0 -f gait.tree.json --pass-through > idle.stop.json
everlight export blend-stop 1 -f gait.tree.json --emit measure --pass-through > walk.speed.json
everlight export blend-stop 1 -f gait.tree.json --emit clip --pass-through |
  everlight create blend-stop --stdin --measure walk.speed.json --pass-through |
  everlight create blend-tree --unit m/s -f idle.stop.json --with - --pass-through > stroll.tree.json
everlight export blend-stop 2 -f gait.tree.json --pass-through |
  everlight compose blend-tree -f stroll.tree.json --with - --pass-through > rebuilt.tree.json
node -e "const a=require('node:assert/strict')
  a.deepEqual(require('./rebuilt.tree.json'),require('./gait.tree.json'))
  a.equal(require('./walk.speed.json').source.unit,'km/h')"
```

`create blend-tree`는 기준점 하나나 배열을 읽고 `--with`가 있으면 뒤에 이어 붙인다. `compose blend-tree`는 기존 트리에 기준점 하나나 배열을 더한다. 한 트리에 2~128개가 필요하며 각 측정식을 같은 단위로 계산한 값이 앞의 값보다 커야 한다. 첫 클립의 채널 이름과 단위가 나머지 클립에도 있어야 한다. `export blend-stop`의 번호는 0부터 시작한다.

### 한 시각에서 기준점별 값 비교하기

`preview source`는 시각을 고정하고 각 기준점의 값을 채널별 배열로 돌려준다. `get schema blend-preview`로 배열 형식을 확인한다. 마지막 클립의 `heel`이 어느 선언과 대응하는지 찾으려면 `resolve source`에 원문 안의 UTF-16 위치를 전달한다.

```sh
gait=examples/gait.blendTree.yaml
everlight preview source -f "$gait" --at 500ms --json > gait.slice.json
heel=$(node -e "const s=require('node:fs').readFileSync(process.argv[1],'utf8')
  console.log(s.lastIndexOf('heel')+2)" "$gait")
everlight resolve source -f "$gait" --offset "$heel" --pass-through > heel.origin.json
node -e "const a=require('node:assert/strict'), p=require('./gait.slice.json').value.blendTree.preview
  a.deepEqual(p.stops,[0,3,7])
  a.deepEqual(p.channels[0],{id:'heel',unit:'m',values:[0,0.125,0.375]})
  a.deepEqual(p.channels[1],{id:'angle',unit:'deg',values:[-10,20,60]})
  a.deepEqual(require('./heel.origin.json')[0].path,['stops',0,'clip','channels',0,'id'])"
```

## 물방울과 파문의 시각 읽기

`examples/spray.vfx.yaml`은 물방울 세 개가 사라진 뒤 10ms가 지나면 파문이 퍼지는 효과다. 발생 지점과 난수 시드는 `examples/deck.emission.json`에 따로 있다. `--at`은 발생 후 경과한 초 또는 기간이다. 기본값은 0이다.

```sh
everlight validate vfx -f examples/spray.vfx.yaml --pass-through |
  everlight compile vfx --stdin --emit order --pass-through > splash-order.json
everlight create readout slots --label '입자 슬롯' --path '["capacity"]' --pass-through |
  everlight create inspection Budget --with - --pass-through |
  everlight inspect vfx -f examples/spray.vfx.yaml --inspector - --pass-through > splash-plan.json
everlight query vfx -f examples/spray.vfx.yaml --emission examples/deck.emission.json \
  --at 250ms --emit columns --pass-through > splash-columns.json
everlight inspect vfx -f examples/spray.vfx.yaml --emission examples/deck.emission.json \
  --at 500ms --pass-through > splash-gap.json
everlight query vfx -f examples/spray.vfx.yaml --emission examples/deck.emission.json \
  --at 510ms --pass-through > splash-ring.json
node -e "const a=require('node:assert/strict'), plan=require('./splash-plan.json')
  a.deepEqual(require('./splash-order.json'),['water','ripple'])
  a.deepEqual(plan.vfx.layers.map(x=>[x.id,x.offset]),[['ripple',0],['water',1]])
  a.equal(plan.inspection.values[0].value,'4')
  a.deepEqual(require('./splash-columns.json').ages,[-1,0.25])
  a.deepEqual(require('./splash-gap.json').frame.layers,[])
  a.equal(require('./splash-ring.json').layers[0].id,'ripple')"
```

`compile vfx --emit layers`의 `offset`과 `count`는 입자 슬롯의 시작과 개수다. 버퍼의 `positions`와 `velocities`는 슬롯당 XYZ 세 값이고 `ages`, `radii`, `opacities`는 선언된 레이어마다 한 값이다. 아직 시작하지 않았거나 끝난 레이어의 나이는 -1이다. 기본 `query vfx`는 그 시각에 보이는 레이어만 돌려준다. `inspect vfx`에서는 `--inspector`로 계획 요약을 읽거나 `--emission`으로 프레임을 함께 받을 수 있다.

### 지면에서 발생 지점 가져오기

`create emission`은 미터 단위의 위치와 법선, 0부터 4,294,967,295까지의 정수 시드를 받는다. `--point`에는 `query surface`에서 얻은 지면 표본을 넘긴다. 직접 지정할 때는 `--space`와 두 XYZ 벡터를 함께 쓴다.

```sh
everlight create emission --space Deck --position '[2,0.03,-1]' --normal '[0,3,0]' \
  --seed 1234 --pass-through |
  everlight validate emission --stdin --pass-through > launch.json
everlight inspect emission -f launch.json --pass-through > direction.json
everlight query surface -f examples/ramp.surface.json --point examples/dock.point.json --pass-through |
  everlight create emission --point - --seed 41 --pass-through > dock-hit.json
everlight compose emission -f dock-hit.json --seed 0 --pass-through |
  everlight query vfx -f examples/spray.vfx.yaml --emission - --at 250ms --pass-through > dock-splash.json
node -e "const a=require('node:assert/strict'), d=require('./direction.json')
  a.deepEqual(d.input.normal,[0,3,0])
  a.deepEqual(d.normal,[0,1,0])
  const hit=require('./dock-hit.json'), frame=require('./dock-splash.json')
  a.equal(hit.seed,41)
  a.deepEqual(hit.position,[2,0.5,1])
  a.equal(frame.space.id,'Dock')
  a.ok(frame.layers[0].points[0].position[0]<hit.position[0])"
```

`compose emission --point`은 좌표계와 위치, 법선을 함께 바꾼다. `--seed`만 바꾸면 위치와 법선은 유지된다. 법선이 영벡터이거나 지면의 길이 단위가 m 이외이면 오류가 난다.

### 레이어의 출처와 곡선 읽기

`get vfx-layers`는 버퍼에 남은 순서대로 레이어 선언을 반환한다. `explain vfx`의 `steps`에서는 교체·삭제 명령과 직전 정의를, `layers`에서는 현재 유효한 정의의 파일과 범위를 확인한다. 아래 예제는 물방울의 반경 곡선을 별도 트랙으로 읽는다.

```sh
everlight get vfx-layers -f examples/spray.vfx.yaml --pass-through > splash-layers.json
everlight explain vfx -f examples/spray.vfx.yaml --pass-through > splash-origins.json
everlight export vfx-layer water -f examples/spray.vfx.yaml --emit radius --pass-through |
  everlight query track --stdin --at 250ms --pass-through > splash-radius.json
node -e "const a=require('node:assert/strict')
  a.deepEqual(require('./splash-layers.json').map(x=>x.id),['ripple','water'])
  a.deepEqual(require('./splash-origins.json').layers[1].source.source,['parts',1])
  a.deepEqual(require('./splash-radius.json'),{kind:'quantity',unit:'m',value:0.08})"
```

`export vfx-layer`는 기본으로 레이어 전체를 내보낸다. `--emit`으로 `motion`, `appearance`, `radius`, `opacity`를 선택할 수 있다.

### 금속에 부딪히는 효과 만들기

엔진의 기본 충격 효과를 넣고 먼지와 섬광을 제거한다. 같은 ID의 불꽃 레이어를 교체하면 슬롯 순서는 유지된다. 명령은 새 선언을 반환하므로 원본을 보관하고 다른 변형도 만들 수 있다.

```sh
everlight create vfx Metal --base impact --pass-through |
  everlight compose vfx --stdin --remove dust --pass-through |
  everlight compose vfx --stdin --remove flash --pass-through > quiet.vfx.json
everlight create vfx-layer sparks --preset sparks --count 6 --pass-through |
  everlight compose vfx -f quiet.vfx.json --replace - --pass-through > metal.vfx.json
everlight inspect vfx -f metal.vfx.json --emission examples/deck.emission.json \
  --at 100ms --pass-through > metal-hit.json
node -e "const a=require('node:assert/strict'), effect=require('./metal-hit.json')
  a.equal(effect.vfx.capacity,8)
  a.deepEqual(effect.frame.layers.map(x=>[x.id,x.points.length]),[['sparks',6],['shockwave',1],['decal',1]])"
```

`create vfx`에서 `--base`를 생략하면 빈 효과로 시작한다. `create vfx-layer`의 프리셋은 `sparks`, `dust`, `flash`, `shockwave`, `decal`이다. `--count`는 불꽃과 먼지에 쓴다. `create vfx`와 `compose vfx`는 `--with`에 레이어·효과·병렬 그룹·편집 명령 하나 또는 순서가 있는 배열을 받는다. 서로를 참조하는 레이어는 함께 넘긴다. `compose vfx`에는 `--with`, `--replace`, `--remove` 중 하나를 지정한다.

### 물방울 효과를 처음부터 조립하기

분사 속도 3m/s, 분사각 0도, 수직 가속도 −9.81m/s²를 물리량으로 지정한다. 반경은 250ms까지 커지고 불투명도는 500ms까지 줄어든다. 파문은 물방울의 수명이 끝나고 10ms 뒤에 나타난다.

```sh
everlight create measure --unit deg --value 0 --pass-through > cone.json
everlight create measure --unit m/s2 --value -9.81 --pass-through > pull.json
everlight create measure --unit m/s --value 3 --pass-through |
  everlight create vfx-motion spray --speed - --spread cone.json --acceleration pull.json \
    --count 3 --pass-through > jet.json
splash_key() {
  everlight create measure --unit "$1" --value "$2" --pass-through |
    everlight create keyframe --stdin --at "$3" --pass-through
}
splash_key m 0.03 0s > small.key.json
splash_key m 0.08 250ms |
  everlight create track -f small.key.json --with - --unit m --pass-through > size.track.json
splash_key normalized 1 0s > opaque.key.json
splash_key normalized 0 500ms |
  everlight create track -f opaque.key.json --with - --unit normalized --pass-through > fade.track.json
everlight create vfx-appearance --shape disc --color '#ddeeff' \
  --radius size.track.json --opacity fade.track.json --pass-through |
  everlight create vfx-layer water --motion jet.json --appearance - --pass-through > water.json
everlight create vfx-layer ripple --preset shockwave --pass-through |
  everlight compose vfx-layer --stdin --after water --delay 10ms --pass-through > ripple.json
node -p "JSON.stringify([require('./ripple.json'),require('./water.json')])" |
  everlight create vfx Spray --with - --pass-through > spray-again.json
everlight compile vfx -f examples/spray.vfx.yaml --pass-through > spray-original.json
node -e "require('node:assert/strict').deepEqual(require('./spray-again.json'),require('./spray-original.json'))"
```

`create vfx-motion stationary`는 움직이지 않는 입자를 선언한다. `spray`의 `--speed`에는 m/s 단위의 식이나 범위, `--spread`에는 deg 또는 rad 단위의 반각을 쓴다. 반경과 불투명도에는 한 번 재생하는 `once` 트랙이 필요하다. `compose vfx-layer`로 의존 대상과 지연을 거듭 추가할 수 있다. 모든 의존 대상의 존재 여부와 순환은 효과로 합친 시점에 검사한다.

### 겹친 충격을 같은 시각에서 읽기

`examples/ricochet.vfx-sequence.json`에는 벽에 부딪히는 불꽃 묶음 두 개가 있다. `--at`은 기록 전체에서의 시각이다. `frames`의 `index`는 기록 순서, `at`은 해당 묶음의 발생 시각, `frame.time`은 발생 후 경과한 시간이다.

```sh
everlight validate vfx-sequence -f examples/ricochet.vfx-sequence.json --pass-through |
  everlight compile vfx-sequence --stdin --pass-through > ricochet.json
everlight inspect vfx-sequence -f ricochet.json --at 500ms --pass-through > ricochet-at.json
everlight query vfx-sequence -f ricochet.json --at 600ms --pass-through > ricochet-later.json
everlight query vfx-sequence -f ricochet.json --at 250ms --pass-through > ricochet-early.json
node -e "const a=require('node:assert/strict'), hit=require('./ricochet-at.json')
  a.deepEqual(hit.sequence,{effect:'Brass',bursts:2,duration:0.75,peak:24})
  a.deepEqual(hit.frames.map(f=>[f.index,f.at,f.frame.time]),[[0,0.25,0.25],[1,0.4,0.1]])
  a.deepEqual(require('./ricochet-later.json').map(f=>f.index),[1])
  a.deepEqual(require('./ricochet-early.json').map(f=>f.index),[0])"
```

`inspect vfx-sequence`는 `--at`을 생략하면 계획 요약만 돌려준다. `--inspector`로 `effect`, `bursts`, `duration`, `peak`를 읽을 수 있다. `query vfx-sequence`의 기본 시각은 0초다. 지연 중인 효과도 슬롯을 예약하지만 그 시각에 보이는 입자가 없으면 결과에서 빠진다. 재생 시각을 앞뒤로 바꿔도 기록은 그대로다.

### 충격 기록 만들고 분기하기

첫 충격은 250ms에 남기고 다음 충격을 400ms에서 480ms로 옮긴다. 아래 명령은 앞 예제의 `ricochet.json`을 읽어 별도의 기록을 만든다.

```sh
everlight compile vfx-sequence -f ricochet.json --emit effect --pass-through > brass.json
everlight export burst 0 -f ricochet.json --emit input --pass-through |
  everlight create burst --stdin --at 250ms --pass-through |
  everlight create vfx-sequence -f brass.json --with - --pass-through > first-hit.json
everlight export burst 1 -f ricochet.json --pass-through |
  everlight compose vfx-sequence -f first-hit.json --with - --pass-through > both-hits.json
everlight export burst 1 -f ricochet.json --emit input --pass-through |
  everlight create burst --stdin --at 480ms --pass-through |
  everlight branch vfx-sequence -f both-hits.json --at 250ms --with - --pass-through > later-hit.json
everlight get bursts -f later-hit.json --pass-through > hits.json
everlight branch vfx-sequence -f later-hit.json --at 250ms --pass-through > cut-hit.json
node -e "const a=require('node:assert/strict'), inputs=require('./hits.json')
  a.deepEqual(require('./both-hits.json'),require('./ricochet.json'))
  a.deepEqual(inputs.map(b=>[b.at,b.input.seed]),[[0.25,41],[0.48,42]])
  a.deepEqual(require('./cut-hit.json'),require('./first-hit.json'))"
```

`branch vfx-sequence`는 기준 시각과 같은 틱의 기록을 전부 유지한다. `--with`를 생략하면 이후 기록만 빠진다. 추가분은 기준 시각 이상이어야 하며 중간에 더 이른 시각이 나오면 실패한다. `compose vfx-sequence --effect`는 발생 기록을 유지하면서 공통 효과를 바꾼다. 기록은 최대 4,096건이며 동시에 16,384개까지 입자 슬롯을 예약할 수 있다.

### 명중한 지점에 불꽃 남기기

300ms에 표적 `Plate`를 맞힌 명령이 낸 `spark`를 골라 발생 기록에 넣는다. 450ms에 다시 읽으면 첫 불꽃은 150ms 동안 움직였다.

```sh
everlight create vfx Strike --base impact --pass-through > strike.json
everlight simulate action fire -f examples/plate.domain.json --at 300ms --pass-through |
  everlight query bursts --stdin --output spark --space Range --seed 41 --pass-through |
  everlight create vfx-sequence -f strike.json --with - --pass-through > strike-tape.json
everlight inspect vfx-sequence -f strike-tape.json --at 450ms --pass-through > strike-frame.json
node -e "const a=require('node:assert/strict'), [hit]=require('./strike-tape.json').bursts
  a.deepEqual([hit.at,hit.input.position,hit.input.seed],[0.3,[0,0,7],41])
  a.equal(require('./strike-frame.json').frames[0].frame.time,0.15)"
```

`simulate action`은 임시 도메인을 지정 시각까지 진행한 뒤 한 명령의 `action-receipt`만 돌려준다. 같은 시각에 재생된 이전 출력까지 확인하려면 `simulate domain`을 쓴다. `query bursts`에는 한 명령의 결과를 전달한다. 접촉점이나 대상과 이름이 맞는 출력이 없으면 빈 배열이다. 빗나가 명령 자체가 거부되면 `simulate action`은 실패하며 결과를 다음 단계로 넘기지 않는다. `--space`는 미터 좌표계의 이름이다. 한 번의 명중에 여러 출력이 있으면 코어가 출력 순서대로 시드를 증가시키고 32비트 최댓값 다음에는 0을 쓴다. 다음 명령의 첫 시드는 호출자가 정한다.

## 단위가 있는 식 계산하기

100m를 5초에 이동한 속도를 계산하고 km/h로 바꾼다. `compose measure`는 계산 과정을 보존한다. `validate measure --pass-through`로 검증한 식을 저장하고, `query measure`로 필요할 때 값을 구한다.

```sh
everlight create measure --unit s --value 5 --pass-through > travel-time.json
everlight create measure --unit m --value 100 --pass-through |
  everlight compose measure per --stdin --with travel-time.json --pass-through |
  everlight compose measure convert --stdin --to km/h --pass-through |
  everlight validate measure --stdin --pass-through > speed.measure.json
everlight query measure -f speed.measure.json --pass-through > speed.quantity.json
everlight query measure -f examples/cruise.measure.yaml --pass-through > cruise.quantity.json
everlight create measure --unit normalized --value 0.5 --pass-through |
  everlight compose measure remap --stdin --with examples/gravity.ranges.yaml --pass-through |
  everlight query measure --stdin --pass-through > gravity.quantity.json
node -e "const a=require('node:assert/strict')
  a.equal(require('./speed.measure.json').source.kind,'per')
  a.deepEqual(require('./cruise.quantity.json'),{kind:'quantity',unit:'m/s',value:20})
  a.deepEqual(require('./speed.quantity.json'),{kind:'quantity',unit:'km/h',value:72})
  a.deepEqual(require('./gravity.quantity.json'),{kind:'quantity',unit:'m/s2',value:11})"
```

- `get schema unit`, `get schema quantity`, `get schema measure`, `get schema measure-ranges`에서 단위, 값, 식과 구간 쌍의 형식을 확인한다. 서로 다른 단위의 관계와 수치 범위는 엔진이 검사한다.
- `sum`과 `difference`는 두 단위가 같아야 한다. `times`와 `per`는 엔진에 정의된 곱셈·나눗셈 관계를 사용한다. `--with`로 오른쪽 피연산자를 지정하고 같은 물리량의 단위는 `convert --to`로 명시적으로 변환한다.
- `remap`의 `--with`에는 `from`과 `to` 두 구간을 지정한다. 위 예제는 0~1을 가속도 2~20m/s²로 선형 변환한다. `m/s2`가 가속도의 단위 이름이다. 구간을 벗어난 입력이나 분모가 0인 식은 실패한다. 오류 경로는 합친 식의 경로이고 `locations`는 해당 피연산자를 읽은 파일의 위치다.

### 기온과 온도차 계산하기

새벽 −12°C에서 낮 8°C까지 기온은 20K 올랐다. 두 측정값을 빼면 변화량인 `deltaK`를 얻는다. 변화량은 음수일 수 있다. 반면 측정값은 절대 영도 아래로 내려갈 수 없다.

```sh
everlight create measure --unit degC --value -12 --pass-through > dawn.json
everlight create measure --unit degC --value 8 --pass-through |
  everlight compose measure difference --stdin --with dawn.json --pass-through > rise.json
everlight query measure -f rise.json --json
everlight create measure --unit degC --value -5 --pass-through |
  everlight compose measure sum --stdin --with rise.json --pass-through |
  everlight compose measure convert --stdin --to K --pass-through |
  everlight query measure --stdin --json > forecast.json
node -e "require('node:assert/strict').deepEqual(require('./forecast.json').value,
  {kind:'quantity',unit:'K',value:288.15})"
```

온도 측정값끼리 더하면 `unit.operation`, 절대 영도 미만이면 `unit.absoluteZero`가 발생한다. 서로 다른 눈금으로 측정한 값은 `convert`로 단위를 맞추고 뺀다.

### 관측 위치와 격자 만들기

격자 이름과 위치 이름은 같은 좌표계를 가리킨다. 축의 양 끝 좌표와 표본 수를 정한 뒤 가장 작은 Z에서 시작해 X가 증가하는 순서로 표본을 채운다. 같은 격자에 기온과 지면 높이를 따로 기록할 수 있다.

```sh
everlight create point Ridge --unit m --x 5 --z 2 --pass-through > location.json
everlight create lattice Ridge --unit m \
  --x '{"min":-10,"max":10,"count":3}' --z '{"min":0,"max":4,"count":2}' \
  --pass-through > stations.json
everlight export field -f examples/ridge.air.json --emit readings --pass-through |
  everlight create field --stdin --lattice stations.json --pass-through > air.field.json
printf '%s\n' '{"unit":"m","values":[100,120,140,140,160,180]}' |
  everlight create field --stdin --lattice stations.json --pass-through > ground.field.json
everlight query field -f ground.field.json --point location.json --json > elevation.json
node -e "const a=require('node:assert/strict')
  a.deepEqual(require('./air.field.json'),require('./examples/ridge.air.json'))
  a.deepEqual(require('./elevation.json').value,{kind:'quantity',unit:'m',value:150})"
```

`create lattice`는 축 형식을 검사한다. `create field`에서 엔진이 축의 순서, 부동소수점 해상도, 표본 수, 물리적 범위를 확인한다. 기본 보간은 `linear`이고 경계 정책은 `reject`다. `--filter nearest|linear|monotone`과 `--edge reject|clamp`로 바꿀 수 있다.

`export field --emit lattice`는 원래 격자를, `--emit readings`는 저장한 순서의 값과 단위를 돌려준다. 후자는 여백도 포함한다. 구역을 다시 조립할 때는 원래 `--window '{"column":1,"row":0,"columns":2,"rows":2}'`와 `--padding 1`, 보간 방식, 경계 정책도 지정한다. 전체 선언을 그대로 보관하려면 `compile field --pass-through`를 쓴다.

### 위치에서 기온 읽기

능선의 격자는 X축에 표본 3개, Z축에 2개가 있다. 두 좌표는 미터, 표본은 섭씨 온도다. `inspect field`로 조회 가능한 축과 범위(−10~8°C)를 확인하고, X가 5m이고 Z가 2m인 위치를 읽는다.

```sh
everlight validate field -f examples/ridge.air.json --pass-through |
  everlight compile field --stdin --pass-through > ridge.field.json
everlight inspect field -f ridge.field.json --json
everlight query field -f ridge.field.json --point examples/ridge.point.json --json
everlight query field -f ridge.field.json --point examples/ridge.point.json --emit measure --pass-through |
  everlight compose measure convert --stdin --to K --pass-through |
  everlight query measure --stdin --json > ridge.kelvin.json
node -e "require('node:assert/strict').deepEqual(require('./ridge.kelvin.json').value,
  {kind:'quantity',unit:'K',value:274.65})"
```

단일 조회의 기본 결과는 1.5°C다. `--emit measure`는 격자와 좌표를 포함하는 `sample` 식을 반환한다. 좌표계의 이름이나 길이 단위가 다르면 각각 `field.space`와 `unit.mismatch`가 발생한다. 격자 밖에서 `edge: reject`는 좌표를 가리키는 `field.outside`를, `edge: clamp`는 가장 가까운 경계에서 읽은 값을 돌려준다. `get schema field`와 `get schema point`로 두 문서의 형식을 확인할 수 있다.

### 경로를 따라 여러 지점 읽기

한 좌표계 안에서 `x[i]`와 `z[i]`가 한 지점이다. 같은 위치가 여러 번 등장해도 순서를 보존한다. 다음 예제는 능선의 두 끝과 앞에서 읽은 관측 지점을 한 번에 조회한다.

```sh
everlight query field -f ridge.field.json --columns examples/ridge.route.yaml --pass-through > route.temperatures.json
node -e "require('node:assert/strict').deepEqual(require('./route.temperatures.json'),
  {unit:'degC',values:[-10,1.5,8]})"
```

`--point`와 `--columns` 중 하나만 쓴다. `--emit`은 단일 지점에서만 지원한다. `get schema field-columns`와 `get schema field-readings`로 입력과 결과를 확인한다. 한 번에 최대 65,536개 지점까지 받는다. 길이가 다르면 `field.length`를 반환한다. 한 좌표라도 범위를 벗어나 `field.outside`가 발생하면 부분 결과 없이 해당 축과 인덱스를 반환한다.

### 경사로의 높이와 법선 읽기

[경사로](../examples/ramp.surface.json)는 X 방향으로 4 m를 갈 때 1 m 높아진다. 반경은 10 cm를 m로 변환하는 식으로 선언했다. [한 지점](../examples/dock.point.json)과 [이동 경로](../examples/dock.route.yaml)의 가운데 표본을 비교할 수 있다.

```sh
ramp=examples/ramp.surface.json
everlight validate surface -f "$ramp" --json
everlight inspect surface -f "$ramp" --json > ramp-summary.json
everlight query surface -f "$ramp" --point examples/dock.point.json --pass-through > dock-hit.json
everlight query surface -f "$ramp" --columns examples/dock.route.yaml --pass-through > dock-path.json
everlight export surface -f "$ramp" --emit radius --pass-through |
  everlight query measure --stdin --pass-through > dock-radius.json
node -e "const a=require('node:assert/strict')
  const p=require('./dock-hit.json'), route=require('./dock-path.json')
  a.deepEqual(p.position,[2,0.5,1])
  a.deepEqual(route.heights,[0,0.5,1])
  a.deepEqual(route.normals.slice(3,6),p.normal)
  a.ok(Math.abs(p.normal[0]/p.normal[1]+0.25)<1e-12)
  a.equal(require('./ramp-summary.json').value.surface.radius.value,0.1)
  a.deepEqual(require('./dock-radius.json'),{kind:'quantity',unit:'m',value:0.1})"
```

- `compile surface`는 원래 반경 식을 보존하고 `inspect surface`는 평가한 반경과 격자·높이 범위를 보여 준다. `export surface --emit field`로 높이 필드를 분리할 수 있다.
- `--point`는 위치와 위쪽 단위 법선을 각각 `[x,y,z]` 순서로 반환한다. `--columns`는 `heights[i]`와 `normals`의 `3*i`부터 세 값을 한 쌍으로 사용한다. 한 번에 32,768개 지점까지 받는다. `get schema surface-point`, `get schema surface-columns`와 `get schema surface-readings`로 입출력 구조를 확인한다.
- 두 축의 길이나 좌표계가 다르거나, `reject`인 경사로를 벗어나면 결과 전체가 실패한다. `field.outside`의 경로가 `["x",1]`이면 두 번째 지점의 X 좌표를 확인한다. `field.resolution`은 지정한 반경으로 주변 두 좌표나 기울기를 수치로 구별할 수 없다는 뜻이다.

### 높이 필드와 반경 식으로 지면 만들기

격자의 좌표와 높이, 평가한 반경은 같은 길이 단위여야 한다. 10 cm를 m로 변환하는 식을 전달하면 평가값은 0.1 m이고 원래 식도 남는다.

```sh
everlight create lattice Dock --unit m \
  --x '{"min":0,"max":4,"count":2}' --z '{"min":0,"max":2,"count":2}' \
  --pass-through > dock-grid.json
printf '%s\n' '{"unit":"m","values":[0,1,0,1]}' |
  everlight create field --stdin --lattice dock-grid.json --pass-through > deck.field.json
everlight create measure --unit cm --value 10 --pass-through |
  everlight compose measure convert --stdin --to m --pass-through |
  everlight create surface -f deck.field.json --radius - --pass-through > deck.surface.json
everlight create measure --unit m --value 0.25 --pass-through |
  everlight compose surface -f deck.surface.json --radius - --pass-through > broad.surface.json
everlight export surface -f deck.surface.json --emit radius --pass-through |
  everlight compose surface -f broad.surface.json --field deck.field.json --radius - \
    --pass-through > restored.surface.json
node -e "const a=require('node:assert/strict'), deck=require('./deck.surface.json')
  a.deepEqual(deck,require('./examples/ramp.surface.json'))
  a.equal(require('./broad.surface.json').radius.value,0.25)
  a.deepEqual(require('./restored.surface.json'),deck)"
```

`create surface`는 `-f`에 높이 필드를, `--radius`에 반경 식 파일을 받는다. `compose surface`는 기존 지면에 `--field` 또는 `--radius`를 지정한다. 두 조각을 함께 교체하면 단위를 바꾼 결과 전체를 검증한다. 이 명령들은 원본을 그대로 두고 새 선언을 출력한다.

### 지면 검사 도구의 표시 항목 바꾸기

`inspect field`와 `inspect surface`에서 `--inspector`는 각 선언의 요약을 입력으로 받는다. 검사 행은 요약의 최상위 키인 `lattice`, `bounds`, `filter`, `edge` 등에 접근한다. 지면의 `radius`는 계산을 마친 반경이다.

```sh
everlight create inspection Landing --base surface --pass-through |
  everlight compose inspection --stdin --remove grid --pass-through > landing-base.json
everlight create readout radius --label '접촉 반경' \
  --content '[{"kind":"valueAt","path":["radius","value"]}," ",{"kind":"valueAt","path":["radius","unit"],"labels":{"m":"미터","cm":"센티미터"}}]' \
  --pass-through |
  everlight compose inspection -f landing-base.json --replace - --pass-through > landing.inspector.json
everlight inspect surface -f examples/ramp.surface.json \
  --inspector landing.inspector.json --pass-through > landing-report.json
everlight create inspection Weather --base field --pass-through |
  everlight inspect field -f examples/ridge.air.json --inspector - --pass-through > weather-report.json
everlight inspect surface -f examples/ramp.surface.json \
  --point examples/dock.point.json --pass-through > dock-report.json
node -e "const a=require('node:assert/strict')
  const panel=require('./landing-report.json').inspection
  a.equal(panel.values.length,7)
  a.deepEqual(panel.values.at(-1),{id:'radius',label:'접촉 반경',value:'0.1 미터'})
  a.deepEqual(panel.steps.at(-1).previous,['parts',0,'parts',1])
  a.equal(require('./weather-report.json').inspection.values[0].value,'Ridge · m')
  a.deepEqual(require('./dock-report.json').value.position,[2,0.5,1])"
```

`--point`를 쓰면 요약과 해당 위치의 `value`를 함께 받는다. `--inspector`와 동시에 지정할 수 없다. 선언 전체를 다음 명령으로 넘길 때는 `compile surface --pass-through`를 쓴다. `landing.inspector.json`을 Studio의 선언 검사에서 열어 같은 행을 재사용할 수 있다.

### 표고 파일에서 지면 높이 읽기

`inspect elevation`은 원본 표고 격자의 한 변에 있는 표본 수와 전체 개수를 반환한다. `export elevation`은 0부터 세는 열·행과 표본 수로 구역을 잘라 별도의 공간 필드로 내보낸다. 아래 구역은 Stokksnes 중심에서 북쪽으로 4 km 떨어진 경사면을 포함한다.

```sh
everlight inspect elevation stokksnes --json
everlight export elevation stokksnes --column 508 --row 380 --columns 9 --rows 9 \
  --pass-through > stokksnes.field.json
everlight create point stokksnes --unit m --x 0 --z -4000 --pass-through |
  everlight query field -f stokksnes.field.json --point - --json > slope.json
node -e "require('node:assert/strict').deepEqual(require('./slope.json').value,
  {kind:'quantity',unit:'m',value:423.5})"
```

- 기본 경로는 프로젝트의 `worlds/relief/<id>.r16.gz`다. 다른 프로젝트 내부 디렉터리는 `--relief`로 지정한다. 자료 출처와 이용 조건은 원본의 `examples/studio/worlds/relief/NOTICE.txt`를 참고한다.
- 중앙 격자의 X와 Z 좌표(미터)를 유지한다. 결과는 침식 등 월드 가공 전의 고도다. 주변 지형은 읽지 않는다.
- 각 축에서 2개 이상의 표본을 고른다. 세제곱 보간에 필요한 한 칸 여백까지 포함해 `(columns + 2) × (rows + 2)`가 65,536 이하여야 한다. 이웃 구역을 이어 읽으려면 한쪽의 마지막 열이나 행을 다음 구역의 시작으로 삼는다. 여백은 조회 범위에서 제외된다.

## 게임 출력에 반응하는 음악 살펴보기

`examples/port.music.yaml`에서는 `Watch`가 `engage`를 내면 2초 동안 전투 음악으로 전환한다. `Port`는 기본 `Combat`을 포함하고 경보음을 더한다. `clear` 신호를 받았을 때 일상 음악으로 돌아가는 시간은 5초에서 3초로 바꿨다.

```sh
everlight validate music -f examples/port.music.yaml --pass-through |
  everlight compile music --stdin --pass-through > port.music.json
everlight compile music -f port.music.json --emit routes --pass-through > port-routes.json
everlight explain music -f examples/port.music.yaml --pass-through > port-origins.json
everlight create readout watch --label '발신자' --path '["routes",0,"entity"]' --pass-through |
  everlight create inspection Signals --with - --pass-through |
  everlight inspect music -f port.music.json --inspector - --pass-through > port-summary.json
node -e "const a=require('node:assert/strict'), r=require('./port-summary.json')
  a.deepEqual(r.music.stems.map(s=>s.id),['ambient','battle','siren'])
  a.deepEqual(require('./port-routes.json').map(s=>[s.id,s.target,s.duration]),
    [['engage',1,2],['clear',0,3],['alarm',2,1]])
  a.equal(r.inspection.values[0].value,'Watch')
  const edit=require('./port-origins.json').steps.at(-1)
  a.deepEqual(edit.previous.source,['parts',0,'parts',3])"
```

`compile music --emit stems|routes|steps`에서 `target`은 0부터 시작하는 음원 인덱스이고 `duration`은 초다. 첫 음원이 게인 1로 시작한다. 음원과 출력 이름은 겹칠 수 있어 `steps[].scope`가 `stem`인지 `route`인지도 확인한다. `explain music`은 중첩한 원본과 교체·삭제 직전 정의의 원문 범위를 함께 표시한다.

### 음악에 음원과 전환 규칙 추가하기

다음은 항구 예제와 같은 악보를 만드는 과정이다. `Combat`에서 정의한 `clear` 규칙은 `Port`에서 한 번 교체한다. 중첩한 악보와 편집 이력이 모두 남는다.

```sh
everlight create music-stem ambient --pass-through |
  everlight create music Combat --with - --pass-through > opening.music.json
everlight create music-stem battle --pass-through |
  everlight compose music -f opening.music.json --with - --pass-through > pair.music.json
everlight create music-route engage --target battle --entity Watch --duration 2s --pass-through |
  everlight compose music -f pair.music.json --with - --pass-through > encounter.music.json
everlight create music-route clear --target ambient --duration 5s --pass-through |
  everlight compose music -f encounter.music.json --with - --pass-through > combat.music.json
everlight create music Port --with combat.music.json --pass-through > bay.music.json
everlight create music-stem siren --pass-through |
  everlight compose music -f bay.music.json --with - --pass-through > dock.music.json
everlight create music-route alarm --target siren --duration 1s --pass-through |
  everlight compose music -f dock.music.json --with - --pass-through > alarm.music.json
everlight create music-route clear --target ambient --duration 3000ms --pass-through |
  everlight compose music -f alarm.music.json --replace - --pass-through > built.music.json
everlight compile music -f examples/port.music.yaml --pass-through > expected.music.json
everlight compose music -f built.music.json --remove alarm --scope route --pass-through |
  everlight compose music --stdin --remove siren --scope stem --pass-through |
  everlight compile music --stdin --emit stems --pass-through > quiet-stems.json
node -e "const a=require('node:assert/strict')
  a.deepEqual(require('./built.music.json'),require('./expected.music.json'))
  a.deepEqual(require('./quiet-stems.json').map(s=>s.id),['ambient','battle'])"
```

`--with`는 음원, 전환 규칙, 악보, 편집 선언 하나 또는 순서 있는 배열을 받는다. 규칙에서 참조하는 대상은 합친 결과에서 찾는다. `--replace`는 이미 있는 출력 이름에 적용한다. 이름이 같아도 음원과 출력은 서로 다른 항목이라 `--remove`에는 항상 `--scope`를 지정한다. 시간은 정수 마이크로초로 표현할 수 있어야 하며 0초면 즉시 전환한다. 적어도 한 음원은 남아야 한다.

### 현재 쓰는 음원과 규칙만 옮기기

`compile music --emit routes`는 음원의 슬롯 번호를 보여준다. 다른 악보에 옮길 때는 `get music-routes`로 대상의 이름을 유지한 선언을 얻는다. 다음 예는 편집 기록을 제외한 음원과 규칙만 모아서 같은 순서로 연결한다.

```sh
portScore=examples/port.music.yaml
everlight get music-stems -f "$portScore" --pass-through |
  everlight create music Flat --with - --pass-through > flat-base.music.json
everlight get music-routes -f "$portScore" --pass-through |
  everlight compose music -f flat-base.music.json --with - --pass-through > flat.music.json
everlight export music-route clear -f flat.music.json --pass-through > effective-clear.json
everlight resolve music-route clear -f "$portScore" --pass-through > clear-origin.json
everlight export music-stem battle -f "$portScore" --pass-through > battle-stem.json
node -e "const a=require('node:assert/strict')
  a.equal(require('./flat.music.json').parts.length,6)
  a.equal(require('./effective-clear.json').fade.duration,3)
  a.deepEqual(require('./clear-origin.json').source,['parts',3,'route'])
  a.deepEqual(require('./battle-stem.json'),{kind:'stem',id:'battle'})"
```

`resolve`는 교체된 규칙의 최종 정의를 찾는다. 교체 전 위치도 필요하면 `explain music`을 쓴다. `everlight complete -- compose music -f examples/port.music.yaml --scope route --remove ''`로 현재 삭제할 수 있는 규칙 이름을 확인할 수 있다.

### 재생에서 확정된 출력만 추출하기

`get outputs`는 게임의 `onEmit`으로 관찰한 출력을 시간과 전달 순서대로 돌려준다. 망루를 1.5초까지 재생해서 같은 음악과 결합하면 예제에 저장된 기록을 복원할 수 있다.

```sh
everlight compile soundtrack -f examples/watch.soundtrack.json --emit music --pass-through > watch.music.json
everlight get outputs Watch -f examples/watch.game.json --replay examples/watch.replay.json \
  --at 1.5s --pass-through |
  everlight create soundtrack -f watch.music.json --with - --pass-through > replayed.soundtrack.json
everlight get outputs -f examples/watch.game.json --replay examples/watch.replay.json \
  --tick 1000000 --pass-through > before-return.json
node -e "const a=require('node:assert/strict')
  a.deepEqual(require('./replayed.soundtrack.json'),require('./examples/watch.soundtrack.json'))
  a.deepEqual(require('./before-return.json').map(o=>o.name),['engage','alarm'])"
```

엔티티 이름을 생략하면 모든 발신자를 포함한다. 게임의 기본 시각은 마지막 입력 시각이다. `--tick`은 절대 마이크로초이며 `--at`과 함께 쓸 수 없다. 스냅샷에서는 저장한 시점 이후에 새로 발생한 출력만 받을 수 있다. 원자적 동작을 취소하면서 되돌린 출력은 제외한다. 실행이 중단되면 `--json` 오류 응답의 `observed.outputs`에서 그때까지 확정된 출력을 확인할 수 있다.

출력과 진단은 각각 최대 4,096건까지 관찰한다. 어느 쪽이든 한도를 넘으면 `output.incomplete`로 실패한다. `--pass-through`로 완전한 배열을 얻으려면 엔티티를 고르거나 스냅샷에서 시작해 시간 구간을 줄인다.

### 경보가 전환을 가로챈 시각 읽기

`examples/watch.soundtrack.json`에는 망루의 출력 세 건이 있다. 전투 음악으로 넘어가던 중 1초에 경보가 울리고 1.5초에 복귀가 시작된다. 마지막 전환은 앞서 섞이던 세 음원의 게인에서 출발한다. 재생 장치나 오디오 파일은 필요 없다.

```sh
everlight validate soundtrack -f examples/watch.soundtrack.json --pass-through |
  everlight compile soundtrack --stdin --pass-through > watch.soundtrack.json
everlight compile soundtrack -f watch.soundtrack.json --emit outputs --pass-through > watch-outputs.json
everlight inspect soundtrack -f watch.soundtrack.json --at 1s500ms --pass-through > watch-mix.json
everlight query soundtrack -f watch.soundtrack.json --at 6.5s --pass-through > watch-end.json
everlight preview source -f watch.soundtrack.json --at 1.5 --json > watch-source.json
node -e "const a=require('node:assert/strict'), r=require('./watch-mix.json')
  a.deepEqual(require('./watch-outputs.json').map(o=>o.name),['engage','alarm','clear'])
  a.equal(r.frame.output,2)
  r.frame.gains.forEach((g,i)=>a(Math.abs(g-[0.5,0.5,Math.SQRT1_2][i])<1e-12))
  a.deepEqual(r.frame,require('./watch-source.json').value.music.frame)
  a.deepEqual(require('./watch-end.json').gains,[1,0,0])"
```

`compile soundtrack --emit music|outputs|transitions`으로 음악 선언, 모든 출력, 실제로 일어난 전환을 각각 얻는다. `transitions[].tick`과 `length`의 단위는 마이크로초다. 게인은 `music.stems` 순서이고 `frame.output`은 해당 전환을 일으킨 출력의 인덱스다. 발신자가 다르거나 같은 전환을 반복한 출력은 기록에 남고 전환 수는 늘지 않을 수 있다.

`inspect soundtrack`은 시각을 생략하면 계획만 돌려준다. `--at`에는 0 이상의 시각을 쓴다. `--inspector`는 요약의 `music`, `outputs`, `transitions`와 `duration`에 적용한다. `query soundtrack`은 코어 재생기의 전체 시각 범위를 지원한다. 기본값은 0초다. 음수 시각에는 첫 음원만 들리고 24시간을 넘어 끝나는 전환도 조회할 수 있다.

### 같은 신호로 다른 음악 재생하기

앞서 분리한 망루 음악과 세 출력을 다시 합친 뒤 항구의 음악으로 바꾼다. 두 기록은 같은 1.5초에 복귀를 시작한다. 항구에서는 복귀 시간이 3초여서 4.5초에 끝난다. 원본은 6.5초까지 걸린다.

```sh
everlight compile soundtrack -f watch.soundtrack.json --emit music --pass-through |
  everlight create soundtrack --stdin --with watch-outputs.json --pass-through > watch-again.json
everlight compose soundtrack -f watch-again.json --music port.music.json --pass-through |
  everlight inspect soundtrack --stdin --pass-through > port-take.json
everlight branch soundtrack -f watch.soundtrack.json --at 1s --pass-through > alarm-only.json
everlight query soundtrack -f alarm-only.json --at 2s --pass-through > siren.json
node -e "const a=require('node:assert/strict')
  a.deepEqual(require('./watch-again.json'),require('./watch.soundtrack.json'))
  a.equal(require('./port-take.json').soundtrack.duration,4.5)
  a.deepEqual(require('./alarm-only.json').outputs.map(o=>o.name),['engage','alarm'])
  a.deepEqual(require('./siren.json').gains,[0,0,1])"
```

`--with`에는 한 출력 또는 시간 순서대로 정렬한 배열을 전달한다. `compose soundtrack`은 기존 출력 뒤에 덧붙인다. `branch soundtrack`은 기준 틱까지 온 출력을 전부 남긴다. 같은 시각의 추가 출력은 그 뒤에 들어간다. `--with`를 생략하면 그 시각 뒤의 기록이 사라진다. 최대 4,096건 제한은 남긴 출력과 추가 출력의 합계에 적용된다.

### 음악을 PCM으로 섞어 음량 측정하기

`mix soundtrack`은 활성 음원마다 같은 구간을 담은 PCM 블록을 받아 코어의 `mixInto`로 섞는다. `--start`는 첫 프레임의 절대 번호다. 디코딩과 구간 자르기는 호스트가 맡는다. 예제에서는 계산 과정을 따라가기 쉽도록 초당 4프레임, 채널 2개, 길이 4프레임인 입력을 쓴다. 6번 프레임은 복귀가 시작되는 1.5초에 해당한다.

```sh
everlight get schema soundtrack-sources --pass-through > stems.schema.json
everlight mix soundtrack -f examples/watch.soundtrack.json --start 6 \
  --sources examples/watch.sources.yaml --pass-through > watch-block.json
everlight mix soundtrack -f examples/watch.soundtrack.json --start 6 \
  --sources examples/watch.sources.yaml --emit pcm --pass-through |
  everlight query meter -f examples/music.meter.yaml --pcm - --emit replay --pass-through |
  everlight replay meter -f examples/music.meter.yaml --replay - --json > watch-level.json
node -e "const a=require('node:assert/strict'), b=require('./watch-block.json')
  a.equal(b.report.frames,4)
  a.equal(b.report.overloads,0)
  a.equal(b.pcm.channels.length,2)
  a.ok(Math.abs(b.pcm.channels[0][0]-(0.25+0.1*Math.SQRT1_2))<1e-7)
  a.ok(require('./watch-level.json').value.state.values['Music.amplitude']>0)"
```

`--sources`는 음원 ID에서 `{sampleRate, channels}`로 이어지는 JSON 또는 YAML 문서다. `channels`의 각 배열은 한 채널의 샘플이다. 모든 활성 음원에 대해 같은 주파수와 채널 수, 길이를 사용한다. 음소거된 음원도 −1부터 1까지의 유한한 값을 제공해야 한다. 코어 범위는 1~1,000,000Hz, 1~32채널, 1~65,536프레임이다. CLI의 문서당 4MiB 및 250,000개 노드 한도에 맞춰 큰 입력은 블록으로 나눠 읽는다.

| 옵션 | 결과 |
| --- | --- |
| `--emit mix` | 기본값이다. `pcm`과 `report`를 함께 반환한다. |
| `--emit report` | 시작 프레임, 길이, 잘라내기 전 최대 절댓값, 범위 초과 및 잘라낸 샘플 수를 읽는다. |
| `--policy reject` | 기본값이다. 한 샘플이라도 범위를 벗어나면 `audio.overload`와 절대 프레임을 보고한다. |
| `--policy clip` | ±1로 제한한다. 잘라낸 샘플 수는 `clipped`에 남는다. |
| `--policy float` | 범위 밖 샘플도 유지한다. 이 경우 계측기에 전달하기 전에 진폭 범위를 확인한다. |

## 오디오 그래프 배선과 제어값 확인하기

`examples/valley.audioGraph.yaml`은 초지의 바람 경로를 재사용하고 계곡에서 물소리를 합친다. 최종 출력 `main`을 교체해 두 버스를 받는다. 이 예제에서 `wind`와 `water`는 그래프에 연결할 녹음의 ID다. 조회 과정에서는 음원 파일이나 재생 장치를 열지 않는다.

```sh
valleyGraph=examples/valley.audioGraph.yaml
valleyLevels=examples/valley.levels.yaml
everlight validate audio-graph -f "$valleyGraph" --pass-through |
  everlight compile audio-graph --stdin --emit assets --pass-through > valley-assets.json
everlight inspect audio-graph -f "$valleyGraph" --input "$valleyLevels" --pass-through > valley-sample.json
everlight query audio-graph -f "$valleyGraph" --input - --pass-through < "$valleyLevels" > valley-slots.json
everlight explain audio-graph -f "$valleyGraph" --pass-through > valley-origins.json
node -e "const a=require('node:assert/strict'), view=require('./valley-sample.json')
  a.deepEqual(require('./valley-assets.json'),['wind','water'])
  a.deepEqual(view.graph.output.inputs,[0,1])
  a.deepEqual(view.graph.controls.map(r=>r.id),['high','wind','cutoff','side','water'])
  a.deepEqual(view.values,[4000,0.4,2150,-0.33,0.7])
  a.deepEqual(view.values,require('./valley-slots.json'))
  const edit=require('./valley-origins.json').steps.at(-1)
  a.deepEqual(edit.previous.source,['parts',0,'parts',1])"
```

- `compile audio-graph --emit buses|output|controls|assets|unused|steps`로 실행 순서, 최종 출력, 입력 슬롯, 필요한 녹음, 사용하지 않는 버스, 편집 이력을 각각 읽는다. `output.inputs`와 각 `mix.inputs`는 `buses` 배열의 인덱스다.
- `query audio-graph --input`은 제어값을 ID로 받아 `controls` 순서의 배열로 돌려준다. 제어값 누락·범위 초과·등록되지 않은 이름은 입력에서 진단한다. 주파수는 Hz, 좌우 위치는 비율, 게인은 0~1 사이의 값이다.
- `inspect audio-graph`에는 현재 제어값을 담은 `--input` 또는 요약을 읽을 `--inspector`를 붙일 수 있다. `explain`의 `source`는 교체된 정의를 가리키고 `steps[].previous`는 바로 전 정의를 가리킨다.

### 음원을 버스와 스피커에 연결하기

바람을 반복 재생할 버스와 스피커로 시작한다. 강물 버스를 추가하고 `unused`로 확인한 뒤, 두 버스를 모두 받도록 스피커를 교체한다.

```sh
everlight create audio-bus air --asset wind --loop --pass-through > air.bus.json
everlight create audio-speaker main --inputs '["air"]' --gain 0.84 --attack 600ms --release 110ms --pass-through |
  everlight create audio-graph Meadow --with air.bus.json --speaker - --pass-through > meadow.audioGraph.json
everlight create audio-bus river --asset water --pass-through |
  everlight compose audio-graph -f meadow.audioGraph.json --with - --pass-through > with-river.json
everlight compile audio-graph -f with-river.json --emit unused --pass-through > unused-buses.json
everlight create audio-speaker main --inputs '["air","river"]' --gain 0.84 --attack 600ms --release 110ms --pass-through |
  everlight compose audio-graph -f with-river.json --replace - --pass-through |
  everlight compile audio-graph --stdin --emit assets --pass-through > connected-assets.json
node -e "const a=require('node:assert/strict')
  a.deepEqual(require('./unused-buses.json'),['river'])
  a.deepEqual(require('./connected-assets.json'),['wind','water'])"
```

- `create audio-bus blend --inputs '["river","air"]'`는 순서대로 입력을 합친다. `--asset`을 쓰는 버스에만 `--loop`를 붙일 수 있다. `create audio-bus`와 `compose audio-bus`의 `--with`로 처리 단계 한 개 또는 배열을 순서대로 붙인다.
- `create audio-graph --with`에는 버스, 스피커, 완성한 그래프 또는 순서가 있는 목록을 넣을 수 있다. `--speaker`는 맨 뒤에 붙는다. `compose audio-graph`는 `--with`로 추가하고 `--replace`로 같은 ID의 버스나 스피커를 교체하며 `--remove ID`로 제거한다. 편집 결과에는 스피커 한 개와 유효한 입력 연결이 있어야 한다.
- 개별 부품을 선언할 때는 연결할 다른 부품이 없어도 된다. 그래프 생성과 편집 시 엔진이 합성 결과를 컴파일한다. 원본은 유지되고 성공한 결과를 `--pass-through`로 다음 명령에 전달할 수 있다.

### 제어와 처리 단계로 계곡 소리 재구성하기

저역 통과 필터, 좌우 위치, 게인 순서로 두 버스를 만든다. 같은 절차를 재사용하면서 녹음과 제어 이름, 응답 시간을 바꿀 수 있다. 마지막에 계곡 예제와 IR 전체를 비교한다.

```sh
valley_bus() {
  local bus=$1 asset=$2 freq=$3 ceiling=$4 cutoffTime=$5 gainTime=$6
  everlight create audio-control "$freq" --unit Hz --min 100 --max "$ceiling" --tau "$cutoffTime" --pass-through |
    everlight create audio-stage --mode lowpass --resonance-db -3 --with - --pass-through |
    everlight create audio-bus "$bus" --asset "$asset" --loop --with - --pass-through > "$bus.filter.json"
  if [ "$bus" = river ]; then
    everlight create audio-control side --unit ratio --tau 120ms --pass-through |
      everlight create audio-stage --mode pan --with - --pass-through
  else
    everlight create audio-stage --mode pan --value 0 --pass-through
  fi | everlight compose audio-bus -f "$bus.filter.json" --with - --pass-through > "$bus.pan.json"
  everlight create audio-control "$asset" --unit normalized --tau "$gainTime" --pass-through |
    everlight create audio-stage --mode gain --with - --pass-through |
    everlight compose audio-bus -f "$bus.pan.json" --with - --pass-through > "$bus.ready.json"
}
valley_speaker() {
  everlight create audio-speaker main --inputs "$1" --gain 0.84 --attack 600ms --release 110ms --pass-through
}
valley_bus air wind high 11300 210ms 190ms
valley_bus river water cutoff 9500 250ms 210ms
valley_speaker '["air"]' |
  everlight create audio-graph Meadow --with air.ready.json --speaker - --pass-through |
  everlight create audio-graph Valley --with - --pass-through |
  everlight compose audio-graph --stdin --with river.ready.json --pass-through > valley-base.json
valley_speaker '["air","river"]' |
  everlight compose audio-graph -f valley-base.json --replace - --pass-through > valley-built.json
everlight compile audio-graph -f examples/valley.audioGraph.yaml --pass-through > valley-original.json
node -e "require('node:assert/strict').deepEqual(require('./valley-built.json'),require('./valley-original.json'))"
```

- `create audio-control`의 `--unit normalized`는 기본 범위가 0~1, `ratio`는 −1~1이다. `Hz`는 `--min`과 `--max`를 모두 지정한다. `--tau`는 목표값에 접근하는 시간 상수이며 생략하면 즉시 적용한다. 같은 제어를 여러 곳에 쓸 때 범위는 같아야 하고 시간 상수는 달라도 된다.
- `create audio-stage`에서 `--value`는 게인, 좌우 위치 또는 Hz 단위 주파수다. `--with`에는 제어 선언이나 측정식을 전달한다. `--resonance-db`는 `lowpass`에서만 유효하다. 각 단계의 단위와 범위는 엔진이 검사하며 원래 식은 그대로 보존한다.

### 출력에 연결된 버스와 제어의 원문 찾기

`get`은 현재 출력으로 이어지는 선언을 실행 순서대로 나열한다. `export`는 그중 하나를 다시 쓸 수 있게 꺼내고 `resolve`는 원문에서 해당 선언의 범위를 찾는다. 아래에서는 중첩과 교체가 끝난 그래프를 같은 소리를 내는 한 층으로 펼친다.

```sh
valleySource=examples/valley.audioGraph.yaml
everlight get audio-buses -f "$valleySource" --pass-through > live-buses.json
everlight export audio-speaker main -f "$valleySource" --pass-through |
  everlight create audio-graph Flat --with live-buses.json --speaker - --pass-through > flat.audioGraph.json
everlight query audio-graph -f flat.audioGraph.json --input examples/valley.levels.yaml --pass-through > flat-values.json
everlight export audio-bus river -f "$valleySource" --emit stages --pass-through > river-stages.json
everlight resolve audio-speaker main -f "$valleySource" --pass-through > main-origin.json
everlight explain audio-control cutoff -f "$valleySource" --pass-through > cutoff-uses.json
node -e "const a=require('node:assert/strict'), cutoff=require('./cutoff-uses.json')
  a.deepEqual(require('./flat-values.json'),[4000,0.4,2150,-0.33,0.7])
  a.deepEqual(require('./main-origin.json').source,['parts',2,'bus'])
  a.equal(cutoff.slot,2)
  a.deepEqual(cutoff.uses[0].control,require('./river-stages.json')[0].value)"
```

- `get audio-controls`, `export audio-control`, `resolve audio-control`은 슬롯마다 처음 연결된 제어를 사용한다. `explain audio-control`은 같은 슬롯을 쓰는 모든 처리 단계의 버스, 단계 번호, 시간 상수와 원문 범위를 보여준다.
- `get audio-buses`에는 출력에 연결된 버스만 들어간다. `compile audio-graph --emit unused`로 나머지 버스 ID를 볼 수 있다. `compose audio-graph --remove`의 자동완성은 미사용 버스를 포함한다. 실제 제거 후 배선은 다시 검증한다.

### 그래프에 맞는 제어 입력 스키마 받기

`describe audio-graph`는 입력할 녹음 ID, 제어 슬롯과 `inputSchema`를 함께 출력한다. `--emit schema`를 붙이면 해당 그래프의 제어값에 적용할 JSON Schema만 얻는다. 녹음 파일이나 장치를 열기 전에 편집기와 자동화 도구가 입력을 검사할 수 있다.

```sh
everlight describe audio-graph -f examples/valley.audioGraph.yaml --emit schema --pass-through > valley-controls.schema.json
node -e "const a=require('node:assert/strict'), s=require('./valley-controls.schema.json')
  a.deepEqual(s.required,['high','wind','cutoff','side','water'])
  a.deepEqual([s.properties.cutoff.minimum,s.properties.cutoff.maximum,s.properties.cutoff.description],[100,9500,'Hz'])
  a.equal(s.additionalProperties,false)"
```

입력은 제어 이름으로 값을 찾으므로 키의 순서는 자유롭다. 경곗값을 포함하며 이름이 같은 슬롯은 한 번만 입력한다. 고정값만 있는 그래프에는 빈 객체 `{}`를 넣는다. 그래프 편집으로 출력에 연결된 제어가 달라지면 스키마를 다시 받는다. 최종 값 판정은 `query audio-graph --input`에서 엔진이 수행한다.

## 갑판에서 첫 접촉과 미끄러짐 확인하기

`controller`는 같은 좌표계에서 원판을 이동한다. 예제에서 반지름 25cm인 방문자는 `(1, 2)`에서 `(5, 4)`로 이동을 요청한다. `cast`는 교체된 칸막이와의 첫 접촉을 찾는다. `move`는 칸막이를 따라 움직인 결과까지 계산한다. 위치와 거리는 좌표계의 길이 단위를 따른다.

```sh
deckPlan=examples/deck.controller.yaml
crossing=examples/cross.move.yaml
everlight validate controller -f "$deckPlan" --pass-through |
  everlight compile controller --stdin --emit obstacles --pass-through > deck-walls.json
everlight query controller cast -f "$deckPlan" --input "$crossing" --pass-through > deck-first.json
everlight query controller move -f "$deckPlan" --input "$crossing" --pass-through > deck-path.json
everlight query controller -f "$deckPlan" --input "$crossing" --emit position --pass-through |
  everlight query controller open -f "$deckPlan" --input - --pass-through > deck-open.json
everlight explain controller -f "$deckPlan" --input "$crossing" --pass-through > deck-trace.json
node -e "const a=require('node:assert/strict'), m=require('./deck-path.json'), hit=require('./deck-first.json')
  a.equal(require('./deck-open.json'),true)
  a.equal(m.state,'slid')
  a.deepEqual(m.legs[0].hit,hit)
  a.equal(hit.fraction,0.4375)
  a.equal(hit.position.x,2.75)
  a.equal(hit.contacts[0].point.x,3)
  a.deepEqual([m.position.x,m.position.z],[2.75,4])
  a.deepEqual(require('./deck-walls.json').map(o=>o.id),['rail','screen'])
  a.deepEqual(require('./deck-trace.json').movement.legs[0].hit.contacts[0].source.source,['parts',0,'parts',3,'obstacle'])"
```

- `query controller open`은 점 하나를 받아 놓을 수 있는지 검사한다. `cast`와 `move`는 `from`과 `to`가 있는 이동 요청을 받는다. 첫 접촉이 없으면 `cast`는 `null`을 반환한다. 처음부터 겹쳤다면 오류의 위치 목록에서 시작점과 장애물 선언을 함께 확인할 수 있다.
- `query controller`의 기본 연산은 `move`다. `--emit position|distance|state|legs`로 일부만 꺼낸다. `arrived`는 목표 도달, `slid`는 방향을 바꾼 뒤의 이동 완료, `blocked`는 정지, `limit`은 방향 전환 한도 도달을 뜻한다. `fraction`은 해당 구간에서 요청한 변위에 대한 비율이다.
- `inspect controller`는 `--input`으로 이동 경로를, `--inspector`로 사용자 지정 읽기 항목을 더한다. `compile controller --emit radius|response|obstacles|steps`로 반지름·응답·장애물·편집 이력을 조회한다. 이 명령은 게임 시간과 엔티티 상태를 변경하지 않는다.

### 장애물과 이동 요청을 직접 만들기

갑판의 난간과 비품을 따로 만든다. 비품 묶음에서 원통을 치우고 칸막이를 옮긴다. 이동 응답을 `stop`으로 바꾸면 첫 접촉 지점에서 멈춘다.

```sh
deck_point() {
  everlight create point Deck --unit m --x "$1" --z "$2" --pass-through
}
deck_wall() {
  deck_point "$3" "$4" > deck-min.json
  deck_point "$5" "$6" |
    everlight create obstacle "$1" --shape "$2" --min deck-min.json --max - --pass-through
}
deck_wall rail enclosure 0 0 8 6 |
  everlight create obstacle-group --with - --pass-through > rail.group.json
deck_wall screen block 2 1 2 4 |
  everlight create obstacle-group --with - --pass-through > screen.group.json
deck_point 1 3 > drum-center.json
everlight create measure --unit m --value 0.45 --pass-through |
  everlight create obstacle drum --shape post --center drum-center.json --radius - --pass-through |
  everlight compose obstacle-group -f screen.group.json --with - --pass-through |
  everlight compose obstacle-group -f rail.group.json --with - --pass-through |
  everlight compose obstacle-group --stdin --remove drum --pass-through > clear.group.json
deck_wall screen block 3 1 3 5 |
  everlight compose obstacle-group -f clear.group.json --replace - --pass-through > shift.group.json
everlight create measure --unit cm --value 25 --pass-through |
  everlight compose measure convert --stdin --to m --pass-through |
  everlight create controller Visitor --space Deck --unit m --radius - --limit 4 --with shift.group.json --pass-through > visitor.controller.json
deck_point 1 2 > crossing-from.json
deck_point 5 4 |
  everlight create move-query --from crossing-from.json --to - --pass-through > crossing.json
everlight compose controller -f visitor.controller.json --response stop --pass-through |
  everlight query controller --stdin --input crossing.json --pass-through > visitor-stop.json
everlight compile controller -f examples/deck.controller.yaml --pass-through > visitor-original.json
node -e "const a=require('node:assert/strict'), m=require('./visitor-stop.json')
  a.deepEqual(require('./visitor.controller.json'),require('./visitor-original.json'))
  a.equal(m.state,'blocked')
  a.deepEqual([m.position.x,m.position.z],[2.75,2.875])"
```

- `create obstacle`에서 `block`과 `enclosure`는 두 점, `post`는 중심과 반지름 측정식을 받는다. `obstacle-group`의 `--with`에는 부품 한 개, 배열 또는 다른 묶음을 쓴다. 그룹 안의 참조는 컨트롤러를 만들 때 최종 순서로 해석한다.
- `create controller`의 기본값은 `--response slide --limit 6`이다. `compose controller`로 `--with`, `--replace`, `--remove`, `--radius` 또는 `--response` 중 한 가지를 수정한다. `--response slide`에 한해 `--limit`을 1~32로 지정할 수 있다. 엔진은 반지름과 좌표계, 교체 대상, 울타리 사이의 여유를 재검사한다. 원래 선언은 보존된다.

### 교체한 장애물의 원문과 현재 배치 꺼내기

`get obstacles`는 코어가 편집을 반영한 순서로 유효한 선언만 반환한다. `export obstacle`과 `resolve obstacle`은 가장 최근에 적용한 선언과 해당 선언의 위치를 각각 반환한다. 아래에서 삭제한 `drum`은 보이지 않고 `screen`은 교체된 x=3 위치에 있다.

```sh
visitorPlan=examples/deck.controller.yaml
everlight get obstacles -f "$visitorPlan" --pass-through > deck-active.json
everlight export obstacle screen -f "$visitorPlan" --pass-through > deck-screen.json
everlight resolve obstacle screen -f "$visitorPlan" --pass-through > deck-origin.json
node -e "const a=require('node:assert/strict'), objects=require('./deck-active.json')
  a.deepEqual(objects.map(o=>o.id),['rail','screen'])
  a.deepEqual(objects[1],require('./deck-screen.json'))
  a.equal(objects[1].min.x,3)
  a.deepEqual(require('./deck-origin.json').source,['parts',0,'parts',3,'obstacle'])"
```

`create controller --with deck-active.json`으로 현재 배치를 다른 컨트롤러에 재사용할 수 있다. 원래 교체·제거 과정도 필요하면 `compile controller`의 전체 선언을 보관한다. `compose controller --remove`에 제공되는 이름도 최신 배치를 따른다.

### 실제 도착점에서 다음 목표로 이동하기

`simulate controller`는 첫 점에서 출발해 나머지 절대 좌표를 차례로 방문한다. 예제에서 방문자는 칸막이를 통과할 수 없어 `(2.75, 4)`에 도착한다. 이곳에서 `(1, 4)`로 돌아온 뒤 같은 좌표를 한 번 더 지정하면 거리는 늘지 않는다.

```sh
walkDeck=examples/deck.controller.yaml
stops=examples/deck.path.yaml
everlight simulate controller -f "$walkDeck" --input "$stops" --pass-through > walk.json
everlight simulate controller -f "$walkDeck" --input "$stops" --emit contacts --pass-through > touches.json
everlight simulate controller -f "$walkDeck" --input "$stops" --emit position --pass-through |
  everlight query controller open -f "$walkDeck" --input - --pass-through > finish.json
node -e "const a=require('node:assert/strict'), r=require('./walk.json'), c=require('./touches.json')
  a.deepEqual(r.steps.map(s=>s.movement.state),['slid','arrived','arrived'])
  a.equal(r.steps[1].movement.legs[0].from.x,2.75)
  a.equal(r.steps[2].movement.distance,0)
  a.equal(r.distance,Math.hypot(1.75,0.875)+1.125+1.75)
  a.deepEqual(c.map(h=>[h.step,h.leg,h.id]),[[0,0,'screen']])
  a.equal(require('./finish.json'),true)"
```

- `get schema waypoints`는 시작점을 포함한 2~4,096개 점의 형식을 설명한다. 모두 컨트롤러와 같은 좌표계와 길이 단위를 쓴다. `get schema controller-route`로 전체 결과 형식을 조회한다.
- `--emit positions`는 출발점과 각 이동 직후 위치, `position`은 마지막 위치, `distance`는 실제 이동한 거리의 합, `states`는 각 이동의 상태다. `blocked`와 `limit`도 도달 위치가 있어 다음 목표로 계속한다. `contacts`의 `step`과 `leg`는 각각 이동과 그 안의 구간을 0부터 센다.
- 실행 중 좌표가 거부되면 오류의 원래 경로, `observed.step`과 입력 위치를 반환한다. 완성된 경로만 성공 결과로 내보낸다.

## 음량계와 수직 운동 실행하기

음량계는 녹음에서 측정한 `amplitudeSample` 이벤트의 `level`을 받아 0~1 사이의 진폭을 저장한다. 수직 운동은 위를 양의 방향으로 둔다. 예제의 돌은 100m에서 정지한 상태로 출발한다. 중력의 크기는 12N을 3kg으로 나눈 4m/s²다.

```sh
everlight validate meter -f examples/music.meter.yaml --json
everlight compile meter -f examples/music.meter.yaml --emit amplitude --pass-through > amplitude.signal.json
everlight compile motion -f examples/stone.motion.yaml --emit gravity --pass-through > gravity.inlet.json
everlight compile meter -f examples/music.meter.yaml --pass-through > music.game.json
everlight compile motion -f examples/stone.motion.yaml --emit entity --pass-through |
  everlight compose game -f music.game.json --with - --pass-through > fall.game.json
everlight explain motion -f examples/stone.motion.yaml --json
everlight simulate motion -f examples/stone.motion.yaml --at 1s --trace --json > fall.result.json
everlight get timers -f fall.game.json --at 1s --json
node -e "const a=require('node:assert/strict'), v=require('./fall.result.json').value.state.values
  a.ok(Math.abs(v['Stone.height']-98)<1e-10)
  a.ok(Math.abs(v['Stone.velocity']+4)<1e-10)"
```

- `get schema meter`와 `get schema motion`으로 입력 스키마를 읽는다. `motion`의 원문과 실행 결과에는 코어의 `kind: verticalBody`가 들어 있다. `validate`의 `kind`는 요청한 리소스 이름이다.
- 기본 `compile` 결과는 독립 실행할 게임이다. `--emit entity`는 엔티티, `--emit amplitude`는 음량계의 출력 신호, `--emit gravity`는 물체의 입력 포트를 반환한다. 각 포트에는 단위, 허용 구간과 갱신 주기가 있다.
- `replay meter`와 `replay motion`에는 `--replay`를 지정한다. `inspect entity`, `get timers`, `create snapshot`, `create session`에서도 두 원문을 사용할 수 있다. 물체는 초당 60번 높이와 속도를 갱신한다. 이 예제는 지면을 지정하지 않아 계속 낙하한다. 수직 운동은 공기 저항을 계산하지 않는다.
- 계산 결과가 유한수 범위를 넘으면 실행이 멈춘다. `error.path`에는 생성된 적분 규칙의 경로가 남고 `locations[].source`는 원문의 높이, 속도 또는 지면 선언을 가리킨다. 별도 재생 파일의 잘못된 이벤트는 그 파일의 해당 입력에서 확인할 수 있다.

### 경사면 위에서 낙하하고 착지하기

[표고 예제](#표고-파일에서-지면-높이-읽기)의 `stokksnes.field.json`을 사용한다. 물체의 초기 높이는 지면 높이에 2 m를 더한 식이다. 중력의 크기가 4 m/s²이고 처음 속도가 0이므로 1초 뒤 4 m/s로 닿는다.

```sh
everlight create point stokksnes --unit m --x 0 --z -4000 --pass-through |
  everlight query field -f stokksnes.field.json --point - --emit measure --pass-through > ground-height.json
printf '%s\n' '{"unit":"m","min":0,"max":1200}' > ground-range.json
printf '%s\n' '{"unit":"m/s2","min":0,"max":20}' > pull-range.json
everlight create floor -f ground-height.json --accepts ground-range.json --impact land \
  --pass-through > slope.floor.json
everlight create measure --unit m --value 2 --pass-through |
  everlight compose measure sum -f ground-height.json --with - --pass-through > release-height.json
everlight create measure --unit m/s2 --value 4 --pass-through |
  everlight create motion Rock --cadence physics --frequency 60 --height release-height.json \
    --gravity - --accepts pull-range.json --pass-through |
  everlight compose motion --stdin --floor slope.floor.json --pass-through > landing.motion.json
everlight compile motion -f landing.motion.json --emit floor --pass-through > rock.in.json
everlight compile motion -f landing.motion.json --emit grounded --pass-through > rock.out.json
everlight simulate motion -f landing.motion.json --at 3s --json > touchdown.json
everlight create snapshot -f landing.motion.json --at 999999us --pass-through |
  everlight inspect snapshot --stdin --at 3s --json > resumed-landing.json
node -e "const a=require('node:assert/strict'), v=require('./touchdown.json').value
  const after=require('./resumed-landing.json').value
  a.deepEqual(v.state,after.state)
  a.deepEqual(v.outputs,after.outputs)
  a.deepEqual(v.outputs.map(o=>[o.time,o.name]),[[1,'land']])
  a.ok(Math.abs(v.outputs[0].value-4)<1e-9)
  a.equal(v.state.values['Rock.height'],423.5)
  a.equal(v.state.values['Rock.velocity'],0)
  a.equal(v.state.values['Rock.grounded'],1)"
```

- `create floor`는 높이 식을 검사하고 허용 구간과 출력 이름으로 지면 선언을 만든다. `--impact`를 생략하면 착지해도 이벤트를 보내지 않는다. `get schema floor`로 구조를 확인한다.
- `create motion --floor`로 처음부터 지면을 지정하거나 `compose motion --floor`로 추가·교체할 수 있다. 이때 엔진이 지면의 단위·범위와 물체의 초기 높이를 함께 확인한다. 물체가 지면보다 낮게 시작하면 `motion.penetration`이다.
- `--emit floor`는 물리 스텝별 지면 높이 입력(m), `--emit grounded`는 정지 접촉 여부를 나타내는 신호(0 또는 1)를 반환한다. 지면을 생략한 물체에서 요청하면 `port.missing`이다.

`examples/stone.motion.yaml`과 `examples/ledge.floor.yaml`도 함께 사용할 수 있다. 이 경우 시작 높이는 100 m, 착지 높이는 98 m다.

### 착지 시각을 기록하고 파문 재생하기

`Rock.grounded`가 0에서 1로 바뀌면 `Ring`이 착지 시각을 기록한다. 착지 전에는 트랙의 첫 키를 사용한다. 착지 후에는 현재 시각에서 착지 시각을 뺀 만큼 트랙을 읽는다. 위에서 만든 `landing.motion.json`을 사용한다.

```sh
everlight create component origin --initial 0 --pass-through > ring.origin.json
everlight create component started --initial 0 --min 0 --max 1 --pass-through > ring.started.json
everlight connect track -f examples/ripple.track.yaml --expression examples/ripple.elapsed.yaml \
  --pass-through | everlight create component radius --expression - --pass-through > radius.json
everlight create entity Ring --pass-through |
  everlight compose entity Ring --stdin --with ring.origin.json --pass-through |
  everlight compose entity Ring --stdin --with ring.started.json --pass-through |
  everlight compose entity Ring --stdin --with radius.json --pass-through |
  everlight compose entity Ring --stdin --with examples/touchdown.rule.yaml --pass-through > ring.json
everlight compile motion -f landing.motion.json --emit entity --pass-through |
  everlight compose game --stdin --with ring.json --pass-through > ripple.game.json
everlight explain component Ring.radius -f ripple.game.json --json > radius.report.json
everlight inspect entity Ring -f ripple.game.json --at 1.25s --json > ripple.json
everlight create snapshot -f ripple.game.json --at 1.25s --pass-through |
  everlight inspect entity Ring --stdin --at 1.5s --json > ripple.resumed.json
node -e "const a=require('node:assert/strict')
  a.deepEqual(require('./radius.report.json').value.writers.map(r=>r.id),['Rock#integrate','Ring#0'])
  a.deepEqual(require('./ripple.json').value.status.values,{origin:1,started:1,radius:1})
  a.equal(require('./ripple.resumed.json').value.status.values.radius,2)"
```

- `create component`에는 소유자 이름을 붙이지 않는다. `--initial`은 초기값을 저장할 칸을 만든다. 허용 구간을 지정할 때는 `--min`과 `--max`를 함께 준다. `--expression`은 식으로 값을 계산하는 읽기 전용 칸을 만든다.
- 식의 구조는 만들 때 검사한다. 이름 참조와 초기값의 범위는 게임을 조립할 때 코어가 확인한다. 게임에 들어간 뒤에는 `export component Ring.radius`처럼 엔티티 이름을 붙인다. `explain component`는 반경에 영향을 주는 물리 규칙과 착지 규칙을 모두 보여 준다.

### PCM을 측정해 입력 기록 만들기

`create meter`에서 `--frequency`는 `--window` 동안의 측정 횟수다. 기본 구간은 1초, 기본 분석법은 `rms`(실효값)다. 각 구간의 최대 절댓값을 원하면 `--analysis peak`를 사용한다. `--cadence`는 신호를 연결할 때 비교할 시계 이름이다.

```sh
everlight create meter Music --cadence audio --frequency 2 --pass-through > music.meter.json
everlight query meter -f music.meter.json --pcm examples/chorus.pcm.yaml --json > chorus.reading.json
everlight query meter -f music.meter.json --pcm - --emit replay --pass-through \
  < examples/chorus.pcm.yaml > chorus.replay.json
everlight replay meter -f music.meter.json --replay chorus.replay.json --at 500ms --json
node -e "const a=require('node:assert/strict'), page=require('./chorus.reading.json').value
  a.deepEqual([page.frames,page.pending],[4,0])
  a.deepEqual(page.inputs.map(e=>[e.at,e.value.level]),[[0.5,0.5],[1,0]])
  a.deepEqual(page.inputs,require('./chorus.replay.json'))"
```

`get schema pcm`에서 입력 형태를 확인할 수 있다. `sampleRate`는 초당 프레임 수다. `channels`는 길이가 같은 채널 1~32개로 이뤄진 배열이다. 각 값은 −1~1 범위의 유한수여야 한다. `examples/chorus.pcm.yaml`의 두 채널은 위상이 반대지만 첫 두 프레임의 실효값은 0.5다.

`frames`는 읽은 전체 프레임 수, `pending`은 아직 측정 구간을 채우지 못한 프레임 수다. 엔진은 마지막 구간에 무음을 덧붙이지 않는다. `--emit replay`로는 완성된 구간의 입력만 최대 4,096건 내보낸다. 다음 명령이 미완성 구간까지 이어서 측정하지는 않는다.

### 인터리브 PCM 파일과 파이프 읽기

같은 표본을 왼쪽·오른쪽 순으로 번갈아 저장한다. `--encoding f32le`는 헤더가 없는 리틀 엔디언 32비트 부동소수점 입력이다. `--sample-rate`는 초당 프레임 수, `--channels`는 한 프레임의 채널 수다.

```sh
node -e "const b=Buffer.alloc(32)
  ;[0.5,-0.5,-0.5,0.5,0,0,0,0].forEach((x,i)=>b.writeFloatLE(x,4*i))
  process.stdout.write(b)" > chorus.f32le
everlight query meter -f music.meter.json --pcm chorus.f32le \
  --encoding f32le --sample-rate 4 --channels 2 --json > binary.reading.json
node -e "require('node:assert/strict').deepEqual(
  require('./binary.reading.json').value,require('./chorus.reading.json').value)"
everlight query meter -f music.meter.json --pcm - --encoding f32le --sample-rate 4 --channels 2 \
  --emit replay --pass-through < chorus.f32le |
  everlight replay meter -f music.meter.json --replay - --at 500ms --json
```

- 입력은 256 MiB까지, 채널은 1~32개다. 긴 파일도 Node 호스트는 블록 단위로 읽는다. 압축 음원은 먼저 디코딩하고 채널 순서와 샘플링 레이트를 확인한다.
- 프레임이 중간에서 잘리면 `pcm.truncated`가 발생한다. 유한하지 않거나 범위 밖인 샘플은 `audio.sample`의 `context.frame`과 `context.byteOffset`으로 찾는다. 프레임과 바이트 위치는 0부터 시작한다. 오류가 발생하면 이전 블록의 결과도 발행하지 않는다.
- `--pcm -`는 표준 입력을 단독으로 사용한다. `--timeout`은 표준 입력을 읽는 전체 시간의 한도다. `run pipeline` 안에서 바이너리 표준 입력은 첫 단계에만 지정한다. 단계 사이에는 JSON을 전달한다. 바이너리 파일은 후속 단계에서도 지정할 수 있다.

### 단위가 있는 값으로 물체 만들기

```sh
everlight create measure --unit m --value 100 --pass-through > drop.height.json
everlight create measure --unit kg --value 3 --pass-through > drop.mass.json
printf '%s\n' '{"unit":"m/s2","min":0,"max":20}' > gravity.range.json
everlight create measure --unit N --value 12 --pass-through |
  everlight compose measure per --stdin --with drop.mass.json --pass-through |
  everlight create motion Stone --cadence physics --frequency 60 --height drop.height.json \
    --gravity - --accepts gravity.range.json --pass-through > stone.motion.json
everlight simulate motion -f stone.motion.json --at 1s --json
```

`--height`에는 m, `--gravity`에는 m/s², 선택 항목인 `--velocity`에는 m/s로 평가되는 단위 식을 지정한다. 초기 속도의 기본값은 0이다. `--accepts`는 `get schema range` 형식으로 허용할 중력 범위를 지정한다. 단위·범위 오류의 위치는 해당 식이나 구간을 제공한 입력에 표시된다.

### 달력 시각에 음량을 바꿔 낙하 운동 재생하기

`examples/fall.scenario.yaml`의 시계는 실행 1초에 한 시간씩 흐른다. 23시 30분에 음량을 0.5로 바꾸는 입력이 있다. 같은 시각에는 물리 타이머가 먼저 실행되므로 30번째 틱의 중력은 여전히 2m/s²다. 31번째 틱부터 중력이 11m/s²가 된다.

```sh
fallStory=examples/fall.scenario.yaml
everlight get schema wiring --json
everlight validate scenario -f "$fallStory" --json
everlight explain scenario -f "$fallStory" --json > fall.graph.json
everlight simulate scenario -f "$fallStory" --at 2026-12-19T23:30:00Z --json > fall.half.json
everlight replay scenario -f "$fallStory" --at 1s --json > fall.midnight.json
everlight compile scenario -f "$fallStory" --pass-through > fall.ir.json
everlight verify replay -f "$fallStory" --against fall.ir.json --at 1s --json
node -e "const a=require('node:assert/strict'), v=require('./fall.midnight.json').value
  a.equal(require('./fall.graph.json').value.links[0].target,'Stone.gravity')
  a.equal(require('./fall.half.json').value.state.values['Stone.gravity'],2)
  a.equal(v.state.values['Stone.gravity'],11)
  a.equal(v.state.values['Stone.height'],97.875)"
```

`validate scenario`는 배선이 있으면 `links`에 연결 수를 표시한다. `explain`, `simulate`, `replay`의 `links`에는 각 연결의 규칙, 출발점, 도착점, 출력 범위가 들어 있다. 원문을 보관하려면 `validate scenario --pass-through`를 쓴다. `compile scenario`가 만드는 IR에는 배선이 게임 규칙으로 들어가므로 원문의 연결 목록은 생략된다.

### 공개 포트와 사용 규칙 찾기

`get ports`는 게임에 공개된 입출력만 보여 준다. 예제에서 `Stone.gravity`는 입력 포트이고 `Stone.height`와 `Stone.velocity`는 내부 값이다. 연결 뒤의 게임 IR이나 저장한 세션에도 포트와 규칙의 요구 조건이 남는다.

```sh
everlight get ports -f fall.ir.json --direction input --unit m/s2 --json
everlight inspect port Stone.gravity -f fall.ir.json --json > gravity.port.json
everlight explain rule 'Link#physics' -f fall.ir.json --json
everlight export port Music.amplitude -f fall.ir.json --emit signal --pass-through > music.out.json
everlight export port Stone.gravity -f fall.ir.json --emit inlet --pass-through > stone.in.json
node -e "const a=require('node:assert/strict')
  a.equal(require('./gravity.port.json').value.uses[0].rule,'Link#physics')
  a.deepEqual(require('./music.out.json'), require('./amplitude.signal.json'))
  a.deepEqual(require('./stone.in.json'), require('./gravity.inlet.json'))"
```

- `--entity Stone`으로 소유자를 고른다. `--direction input`과 `--direction output`에는 양방향 포트도 포함된다. 양방향만 고르려면 `--direction both`를 쓴다.
- `inspect port`의 `uses`는 해당 포트를 명시적으로 요구하는 규칙이다. `matched`는 전체 개수다. `--offset`과 `--limit`으로 사용처나 포트 목록을 나눠 읽는다. `path`는 연결된 게임 IR 안의 경로다.
- `export port`의 기본 결과는 방향·범위·좌표계·시계를 담은 `get schema port` 형식이다. `--emit signal`은 출력, `--emit inlet`은 입력 방향이 있어야 한다. 저장한 세션을 읽으려면 파일 대신 `--session <이름>`을 지정한다.

### 엔티티에 포트 공개하기

앞에서 만든 `walker.json`은 한 걸음에 2m를 이동한다. 보폭 `Walker.stride`를 0~10m 출력으로 공개하고 `move` 규칙이 그 포트를 요구하도록 선언한다. 마지막에 다시 게임으로 연결하면 엔진이 두 선언의 호환성을 확인한다.

```sh
printf '%s\n' '{"unit":"m","min":0,"max":10}' |
  everlight create port Walker.stride --direction output --cadence walk --frequency 1 \
    --stdin --pass-through > stride.signal.json
everlight create game -f walker.json --pass-through |
  everlight export rule 'Walker#move' --stdin --pass-through |
  everlight attach port --stdin --with stride.signal.json --pass-through > step.rule.json
everlight attach port -f walker.json --with stride.signal.json --pass-through |
  everlight override entity Walker --stdin --with step.rule.json --pass-through |
  everlight create game --stdin --pass-through > walk.game.json
everlight inspect port Walker.stride -f walk.game.json --json > stride.use.json
node -e "const v=require('./stride.use.json').value
  require('node:assert/strict').equal(v.uses[0].rule, 'Walker#move')"
```

- `create port`의 입력은 `get schema range` 형식이다. `--direction output`은 변환 전 신호를, `--direction input`은 입력 포트를 만든다. 좌표계는 기본 `scalar`이며 `--space`로 지정할 수 있다. 입력에는 `--frequency`가 필요하다. 출력에는 시계 이름만 지정할 수 있다.
- `attach port`의 `--with`는 단일 선언이나 배열이다. 엔티티에 같은 칸의 두 방향을 공개하면 `both`가 된다. 파생 값은 출력만 허용한다. 규칙에서는 같은 요구 조건을 한 번만 기록한다.
- `create port`는 선언 구조를 검사한다. 엔티티에 붙일 때 범위·초기값·시계를 확인하고 게임에 연결할 때 규칙이 요구한 포트가 실제로 공개됐는지 확인한다. `attach port`의 결과를 다시 합성할 수 있다.

### 상속한 두 필드를 신호로 연결하기

`Level.current`와 `Level.base`는 서로 다른 필드다. 초당 두 번 A의 현재 값을 B의 기준값으로 전달한다. 1초 뒤 B의 현재 값은 그대로다. `create port`는 주소 형식을 확인하고 `create signals`는 해당 필드의 존재, 타입, 범위와 쓰기 가능 여부를 확인한다.

```sh
printf '%s\n' '{"type":"struct","fields":{"base":{"type":"number","default":0.8,"min":0,"max":1},"current":{"type":"number","default":0.5,"min":0,"max":1}}}' |
  everlight create component Level --type - --pass-through > level.column.json
everlight create entity Meter --pass-through |
  everlight compose entity Meter --stdin --with level.column.json --pass-through > meter.base.json
for id in A B; do
  everlight create entity "$id" --pass-through |
    everlight compose entity "$id" --stdin --with meter.base.json --pass-through > "$id.meter.json"
done
everlight create game -f A.meter.json --pass-through |
  everlight compose game --stdin --with B.meter.json --pass-through > meters.game.json
printf '%s\n' '{"unit":"normalized","min":0,"max":1}' > meter.range.json
everlight create port B.Level.base --direction input --cadence tick --frequency 2 \
  -f meter.range.json --pass-through > meter.in.json
everlight create port A.Level.current --direction output --cadence tick --frequency 2 \
  -f meter.range.json --pass-through |
  everlight connect port --stdin --target meter.in.json --pass-through |
  everlight create signals Bridge --stdin --game meters.game.json --pass-through |
  everlight simulate signals --stdin --at 1s --json > meters.run.json
node -e "const v=require('./meters.run.json').value.state.values
  require('node:assert/strict').deepEqual([v['A.Level.base'],v['B.Level.base'],v['B.Level.current']],[0.8,0.5,0.5])"
```

`attach port`로 엔티티에 공개하는 계약은 현재 컴포넌트 단위다. 구조체 속 필드에 연결한 위 신호는 `get ports`에 공개 계약으로 등록되지 않는다.

### 음량에서 중력까지 연결하기

앞에서 만든 `music.out.json`과 `stone.in.json`은 서로 다른 시계와 단위를 쓴다. `--sample`로 물리 시계에 맞춰 읽고 `--remap`으로 진폭 0~1을 중력 2~20m/s²로 바꾼다.

```sh
everlight connect port -f music.out.json --target stone.in.json --sample \
  --remap examples/gravity.remap.yaml --pass-through > fall.binding.json
everlight create wiring Link -f fall.binding.json --pass-through > fall.wiring.json
everlight validate wiring -f fall.wiring.json --game fall.game.json --json
everlight compile wiring -f fall.wiring.json --game fall.game.json --emit signals --pass-through |
  everlight replay signals --stdin --replay chorus.replay.json --at 1s --json > fall.chorus.json
node -e "const v=require('./fall.chorus.json').value
  require('node:assert/strict').equal(v.state.values['Stone.height'],97.875)"
```

- `compose port --with`는 출력 신호에 변환 한 개 또는 배열을 순서대로 덧붙인다. `get schema signal-step`에서 `sample`, `convert`, `clamp`, `remap`, `reframe`, `lookup`, `animate`, `blend`의 형식을 확인한다. 위의 `connect port`에서 `--sample`과 `--remap`을 지정하면 기존 변환 뒤에 두 단계가 이 순서로 추가된다.
- `connect port`는 한 연결을 만든다. `create wiring`은 연결 한 개나 배열에 이름을 붙이고 `compose wiring --with`는 기존 묶음 뒤에 연결을 추가한다. 이 단계에서는 선언 구조를 검사한다.
- `validate wiring --game`은 실제 게임의 포트, 변환 결과, 시계, 중복 쓰기를 검사한다. `compile wiring --game`의 기본 결과는 독립 실행할 게임 IR이다. `--emit signals`를 붙이면 원래 게임과 연결 선언이 함께 남는다.

### 위치 신호로 기온계 연결하기

관측기의 X는 m, Z는 cm다. Z를 m로 바꿔 두 신호를 `Ridge` 격자에 연결한다. 온도를 K로 변환한 뒤 계기판의 4 Hz 시계로 읽는다.

```sh
sensors=examples/ridge.sensors.game.yaml
everlight export port Probe.x -f "$sensors" --emit signal --pass-through > ridge.x.json
everlight export port Probe.z -f "$sensors" --emit signal --pass-through > ridge.z.json
everlight export port Gauge.air -f "$sensors" --emit inlet --pass-through > ridge.in.json
printf '%s\n' '{"kind":"convert","to":"m"}' |
  everlight compose port -f ridge.z.json --with - --pass-through |
  everlight connect field -f examples/ridge.air.json --x ridge.x.json --z - \
    --pass-through > ridge.temperature.json
printf '%s\n' '{"kind":"convert","to":"K"}' |
  everlight compose port -f ridge.temperature.json --with - --pass-through |
  everlight connect port --stdin --target ridge.in.json --sample --pass-through |
  everlight create signals Survey --game "$sensors" --stdin --pass-through > survey.signals.json
everlight create replay --game "$sensors" --at 300ms --event move --value 400 \
  --pass-through > probe.move.json
everlight replay signals -f survey.signals.json --replay probe.move.json --at 250ms --json > before-move.json
everlight replay signals -f survey.signals.json --replay probe.move.json --at 500ms --json > after-move.json
node -e "const a=require('node:assert/strict'), v=require('./after-move.json').value
  a.deepEqual(v.links[0].sources,['Probe.x','Probe.z'])
  a.equal(require('./before-move.json').value.state.values['Gauge.air'],274.65)
  a.equal(v.state.values['Gauge.air'],278.65)"
```

`connect field` 검사는 필드의 표본과 두 신호의 선언 구조를 다룬다. 출력은 X 신호 뒤에 필드와 Z 신호를 담은 `lookup` 단계를 붙인 신호다. `create signals`에서 실제 게임에 연결하면 두 축의 시계·단위·좌표계와 허용 범위를 함께 검사한다. 이동 입력이 0.3초에 Z를 2 m에서 4 m로 바꾸므로 첫 표시는 1.5°C, 다음 표시는 5.5°C에 해당한다.

### 승강대 신호로 바닥 움직이기

`Stage.elapsed`의 값은 게임의 경과 초다. 이 신호를 승강대 트랙의 재생 위치로 쓰고 4 Hz 물리 시계에서 높이를 읽어 `Stone.floor`에 연결한다.

```sh
rider=examples/rider.motion.yaml
everlight compile motion -f "$rider" --emit entity --pass-through |
  everlight compose game -f examples/stage.entity.yaml --with - --pass-through > platform.game.json
everlight compile motion -f "$rider" --emit floor --pass-through > platform.in.json
everlight export port Stage.elapsed -f platform.game.json --emit signal --pass-through > now.signal.json
everlight connect track -f examples/lift.track.yaml --signal now.signal.json --pass-through |
  everlight connect port --stdin --target platform.in.json --sample --pass-through |
  everlight create signals Ride --game platform.game.json --stdin --pass-through > ride.signals.json
everlight simulate signals -f ride.signals.json --at 1.25s --json > airborne.json
everlight create snapshot -f ride.signals.json --at 1.25s --pass-through |
  everlight inspect snapshot --stdin --at 3s --json > landed.json
node -e "const a=require('node:assert/strict'), v=require('./airborne.json').value.state.values
  a.deepEqual([v['Stone.floor'],v['Stone.height'],v['Stone.grounded']],[3.375,3.75,0])
  a.deepEqual(require('./landed.json').value.outputs.map(o=>[o.time,o.name,o.value]),[[2,'land',8]])"
```

1초에 바닥과 돌이 함께 4 m에 닿는다. 1.25초에는 바닥이 돌보다 0.375 m 아래에 있다. 도중에 저장했다가 다시 시작해도 2초에 8 m/s로 한 번 착지한다.

`connect track --signal`은 원래 시계를 유지하며 신호에 `animate` 단계를 추가한다. `--expression`과 동시에 사용할 수 없다. 시간 신호는 초 단위이고 좌표계는 `scalar`여야 한다. 다른 단위의 입력은 값의 의미에 맞게 명시적으로 바꾼다. 예를 들어 정규화된 진폭을 0~1초 범위로 옮기려면 먼저 `compose port`로 `remap`을 붙인다. 실제 포트와 범위는 `create signals`로 연결할 때 확인한다.

### 게임을 진행하면서 승강대만 멈추기

`playhead`는 재생 위치와 재생 여부를 가진 엔티티다. 이 예의 `Lift`는 게임 시작과 함께 움직이고 250 ms에서 멈춘 뒤 750 ms부터 이어 간다. 물리 시계는 계속 진행한다.

```sh
liftClock=examples/lift.playhead.yaml
everlight validate playhead -f "$liftClock" --pass-through |
  everlight compile playhead --stdin --emit entity --pass-through > lift.entity.json
everlight compile motion -f examples/rider.motion.yaml --emit entity --pass-through |
  everlight compose game -f lift.entity.json --with - --pass-through > lift.game.json
everlight compile motion -f examples/rider.motion.yaml --emit floor --pass-through > floor.in.json
everlight compile playhead -f "$liftClock" --emit time --pass-through |
  everlight connect track -f examples/lift.track.yaml --signal - --pass-through |
  everlight connect port --stdin --target floor.in.json --sample --pass-through |
  everlight create signals Ride --game lift.game.json --stdin --pass-through > lift.signals.json
everlight preview source -f "$liftClock" --at 500ms --json > lift.preview.json
everlight create snapshot -f lift.signals.json --at 500ms --pass-through |
  everlight inspect snapshot --stdin --at 1s --json > lift.resume.json
everlight replay playhead -f "$liftClock" --replay examples/lift.controls.json \
  --at 1.5s --trace --json > lift.seek.json
node -e "const a=require('node:assert/strict'), v=require('./lift.resume.json').value.state
  a.deepEqual(require('./lift.preview.json').value.playhead.state,{position:250000,playing:false})
  a.deepEqual([v.time,v.values['Lift.elapsed'],v.values['Stone.floor']],[1,0.5,2])
  a.equal(require('./lift.seek.json').value.state.values['Lift.position'],375000)"
```

- `validate`·`explain`·`simulate`·`replay playhead`와 기본 `compile playhead`는 시계 단독으로 게임을 연결한다. `compile playhead --emit entity`로 꺼낸 부품에 외부 참조가 있으면 해당 엔티티를 함께 조립해야 한다. `--emit feature`는 시나리오 편집용 기능 호출을 만든다.
- `--emit time`은 초 단위 신호로 트랙·클립·블렌드 트리의 `--signal`에 연결한다. `--emit playing`은 0 또는 1의 정규화 신호다. `--emit position`은 정수 마이크로초 위치를 읽는 참조식이다.
- 예제 입력은 1.25초에 `scrub`으로 0.125초 위치를 지정한다. 1.5초에는 375,000 µs가 되고 1.75초에 `reset`으로 0에서 정지한다. `validate source`는 재생하지 않으며 `preview source`는 지정 시점까지 재생한 상태를 보여 준다.

### 수신기 없이 승강대 높이 읽기

재생 시계가 공개하는 경과 시간에 0~4m 트랙을 연결한다. 시계는 0.25초에서 0.75초까지 멈춘다. 게임 시각이 1초일 때 트랙 위치는 0.5초이고 높이는 2m다.

```sh
lift=examples/arrival.playhead.yaml
everlight compile playhead -f "$lift" --emit time --pass-through |
  everlight connect track -f examples/lift.track.yaml --signal - --pass-through > height.signal.json
everlight describe signal -f "$lift" --signal height.signal.json --json > height.info.json
everlight query signal -f "$lift" --signal height.signal.json --at 500ms --json > lift.paused.json
everlight query signal -f "$lift" --signal height.signal.json --tick 1000000 --emit quantity --pass-through |
  everlight compose measure convert --stdin --to cm --pass-through |
  everlight query measure --stdin --pass-through > height.cm.json
node -e "const a=require('node:assert/strict'),info=require('./height.info.json').value
  a.deepEqual(info.reads,['Lift.elapsed'])
  a.deepEqual(info.output,{unit:'m',min:0,max:4})
  a.equal(require('./lift.paused.json').value.value,0.625)
  a.deepEqual(require('./height.cm.json'),{kind:'quantity',unit:'cm',value:200})"
```

- `describe signal`은 게임을 실행하지 않고 공개 포트와 신호의 호환성을 검사한다. `origin`은 단위와 좌표계를 정한 신호 내부 경로다. `--emit range`로 결과 범위만 꺼낸다.
- `query signal`은 지정한 시점의 `time`, `tick`과 `value`를 함께 준다. `--emit value`는 숫자만, `--emit quantity`는 단위를 담은 수량을 반환한다. `-f`에 스냅샷을 줄 수 있다. 저장된 시점을 읽을 때는 파일과 시각 대신 `--session 이름`을 쓴다.
- 관찰할 수 있는 대상은 공개한 출력이다. 별도 표본을 저장해야 하는 `atTick` 단계는 `signal.sampleRequiresState`로 거부한다. 이때는 수신기를 연결한 `signals` 선언으로 재생한다.

### 다음 마커까지 진행하기

승강대는 0.5초 동안 멈춘다. 게임 시각 875ms에서 승강대의 재생 위치는 375ms다. 도착음은 재생 위치 500ms를 통과할 때 울린다.

```sh
arrival=examples/arrival.playhead.yaml
everlight preview source -f "$arrival" --at 875ms --json > arrival.preview.json
ringTick=$(node -p "require('./arrival.preview.json').value.playhead.state.nextMarker.tick")
everlight simulate playhead -f "$arrival" --tick "$ringTick" --json > arrival.bell.json
everlight get timers -f "$arrival" --tick "$ringTick" --json > arrival.pending.json
node -e "const a=require('node:assert/strict'),p=require('./arrival.preview.json').value.playhead.state
  a.equal(p.position,375000)
  a.deepEqual(p.nextMarker,{index:0,position:500000,tick:1000000})
  a.deepEqual(require('./arrival.bell.json').value.outputs.map(o=>[o.name,o.value]),[['bell',1000000]])
  a.equal(require('./arrival.pending.json').value.items[0].due,1250000)"
```

`nextMarker`의 `index`는 원문 순번, `position`은 재생 위치, `tick`은 현재 예약된 게임 시각이다. 두 시각의 단위는 마이크로초다. 그 전에 정지하거나 탐색하면 예약이 바뀔 수 있다. 마커가 있는 시계의 `preview source`는 실제 출력 중 마지막 8건을 `playhead.state.recent`로 보여 준다. `get timers`는 현재 예약된 규칙을 엔진의 실행 순서대로 반환한다. `compile playhead --emit feature`로 시나리오에 넣어도 마커가 유지된다.

### 마커를 조립하고 재예약 확인하기

하나의 효과나 효과 목록을 받아 `create marker`로 재생 위치에 놓는다. 같은 위치에 앞의 효과를 유지한 채 더하려면 `compose marker`를 쓴다.

```sh
arrival=examples/arrival.playhead.yaml
everlight export marker 0 -f "$arrival" --emit effects --pass-through |
  everlight create marker --at 500ms --stdin --pass-through > chime.json
everlight create effect emit ramp --value 1 --pass-through |
  everlight compose marker -f chime.json --with - --pass-through > ramp.marker.json
everlight get controls -f examples/lift.playhead.yaml --pass-through |
  everlight create playhead Lift --stdin --markers ramp.marker.json --pass-through > platform.json
everlight export marker 1 -f "$arrival" --pass-through |
  everlight compose playhead -f platform.json --markers - --pass-through > platform.ready.json
everlight get markers -f platform.ready.json --json > platform.markers.json
everlight inspect marker 0 -f platform.ready.json --at 500ms --json > platform.paused.json
everlight inspect marker 0 -f platform.ready.json --at 1.5s --replay examples/lift.controls.json --json > platform.seek.json
everlight simulate playhead -f platform.ready.json --tick 1250000 --json > platform.frame.json
node -e "const a=require('node:assert/strict')
  a.equal(require('./platform.markers.json').value.length,2)
  a.equal(require('./platform.paused.json').value.due,null)
  a.equal(require('./platform.seek.json').value.due,1625000)
  a.deepEqual(require('./platform.frame.json').value.outputs.map(o=>o.name),['bell','ramp','open'])"
```

- `get markers`는 선언 순서로 돌려준다. `inspect marker`와 `export marker`의 번호는 0부터 시작한다. `inspect marker`는 해당 시계의 재생 위치 `position`, 게임 시각 `tick`과 현재 예약 `due`를 정수 마이크로초로 표시한다. 멈춰 있거나 이미 지났다면 `due`는 `null`이다.
- `create playhead`와 `compose playhead`에서 `--with`는 제어, `--markers`는 마커를 하나 또는 목록으로 추가한다. 두 옵션을 함께 쓸 수 있다. 마커를 시계에 연결할 때 코어가 시각의 마이크로초 정밀도, 0초 금지, 시계의 내부 열 변경과 개수 제한을 검사한다.
- 탐색으로 건너뛴 마커는 울리지 않는다. 예제의 `scrub`은 1.25초에 125ms 위치로 돌아가므로 다음 500ms 통과는 게임 시각 1.625초에 예약된다.

### 이벤트 필드와 시간 트리거 만들기

가변 길이의 장면을 편집한다고 하자. `jump`의 `position`은 실수 초, `take`는 정수 촬영 번호다. 두 필드를 순서대로 연결하고, 위치를 읽는 식을 재생 제어에 넘긴다.

```sh
everlight create event-field position --type number --min 0 --max 60 --pass-through |
  everlight create trigger event jump --label '장면 이동' --fields - --pass-through > scene.trigger.json
everlight create event-field take --type integer --min 1 --max 20 --pass-through |
  everlight compose trigger -f scene.trigger.json --with - --pass-through > cut.trigger.json
everlight create formula payload position --pass-through > dest.expression.json
everlight create trigger at 0s --pass-through |
  everlight create control play --stdin --pass-through > open.control.json
everlight create control seek -f cut.trigger.json --expression dest.expression.json --pass-through |
  everlight create playhead Film -f open.control.json --with - --pass-through > film.playhead.json
everlight create replay --game film.playhead.json --event jump --at 1s \
  --value '{"position":2.25,"take":3}' --pass-through |
  everlight replay playhead -f film.playhead.json --replay - --at 1250ms --json > cut.frame.json
node -e "require('node:assert/strict').equal(require('./cut.frame.json').value.state.values['Film.position'], 2500000)"
```

- `create trigger every 250ms`는 주기를, `create trigger frequency --count 3 --window 2s`는 2초에 세 번 실행할 일정을 선언한다. `--window`의 기본값은 1초다.
- `--fields`와 `compose trigger --with`는 필드 한 개 또는 비어 있지 않은 배열을 받는다. 이벤트 하나에 최대 32개를 선언할 수 있다. 파일이나 표준 입력을 받는 경우에만 파일시스템 권한이 필요하다.
- 트리거를 만드는 단계에서는 선언 형식을 검사한다. 재생 시계나 게임에 연결하면 코어가 중복 필드와 시간 해상도까지 검사한다. 예를 들어 1초에 1,001번 실행하는 일정은 연결할 때 `schedule.frequency`로 거부된다.

### 재생 제어 조립하기

`get controls`로 선언 순서대로 제어를 꺼내 다른 이름의 시계를 만들 수 있다. 아래 예제는 시작 조건만 남긴 뒤 기존 탐색 식과 트리거를 다시 결합한다.

```sh
liftClock=examples/lift.playhead.yaml
everlight get controls -f "$liftClock" --pass-through |
  everlight create playhead Standby --stdin --pass-through > standby.playhead.json
everlight export control 0 -f "$liftClock" --emit trigger --pass-through |
  everlight create control play --stdin --pass-through |
  everlight create playhead Car --stdin --pass-through > car.playhead.json
everlight export control 3 -f "$liftClock" --emit seconds --pass-through > jump.seconds.json
everlight export control 3 -f "$liftClock" --emit trigger --pass-through |
  everlight create control seek --stdin --expression jump.seconds.json --pass-through |
  everlight compose playhead -f car.playhead.json --with - --pass-through > jump.playhead.json
everlight create replay --game jump.playhead.json --at 400ms --event scrub --value 2 --pass-through |
  everlight replay playhead -f jump.playhead.json --replay - --at 500ms --json > jumped.json
node -e "const a=require('node:assert/strict')
  a.equal(require('./standby.playhead.json').controls.length,5)
  a.equal(require('./jumped.json').value.state.values['Car.position'],2100000)"
```

`export control`의 번호는 0부터 시작한다. 기본 결과는 제어 전체다. `create control`은 `play`·`pause`·`resume`·`stop`·`seek` 중 하나와 게임 트리거를 받는다. `seek`에만 `--expression`으로 초 단위 수식 파일을 지정한다. `create playhead`는 제어 하나나 배열을 받고 `--with`로 다른 제어를 추가할 수 있다. `compose playhead`는 기존 시계에 추가한다. 한 시계에는 1~128개가 필요하며 같은 이벤트나 같은 시각·주기를 중복 등록할 수 없다. 서로 다른 주기가 한 시점에 겹치면 선언 순서대로 실행된다.

### 보행 자세를 시계에 연결하기

`Stage.elapsed`의 시각을 두 채널이 함께 읽는다. `ankle.inlets.yaml`은 `clearance`를 `Ankle.height`에, `pitch`를 `Ankle.pitch`에 보낸다. 각 포트는 1초에 네 번 갱신된다.

```sh
everlight compose game -f examples/stage.entity.yaml --with examples/ankle.entity.yaml \
  --pass-through > gait.game.json
everlight export port Stage.elapsed -f gait.game.json --emit signal --pass-through |
  everlight connect clip -f examples/stride.clip.yaml --signal - \
    --targets examples/ankle.inlets.yaml --sample --pass-through |
  everlight create signals Step --stdin --game gait.game.json --pass-through > gait.signals.json
everlight simulate signals -f gait.signals.json --at 490ms --json > gait.tick.json
everlight create snapshot -f gait.signals.json --at 475ms --pass-through |
  everlight inspect snapshot --stdin --at 750ms --json > gait.resume.json
node -e "const a=require('node:assert/strict')
  const early=require('./gait.tick.json').value.state.values
  const late=require('./gait.resume.json').value.state.values
  a.equal(early['Ankle.height'],0.16)
  a.equal(early['Ankle.pitch'],5)
  a.equal(late['Ankle.height'],0.16)
  a.equal(late['Ankle.pitch'],30)"
```

- `connect clip --signal`의 기본 결과는 채널별 신호 모음이다. `--channel pitch`는 한 신호만 반환해 `connect port`에 넘길 수 있다.
- `--targets`는 `get schema clip-targets` 형식의 입력 포트를 받아 채널 순서대로 연결 배열을 만든다. 필요한 채널만 지정할 수 있다. `--channel`과 함께 쓰지 않는다. `--sample`은 포트마다 해당 시계에 맞춘 표본 추출을 추가한다.
- 원래 신호의 변환은 유지된다. 여러 채널이 같은 신호를 복제하면 전체 선언이 엔진의 크기 제한을 넘을 수 있다. 이때는 필요한 채널만 골라 연결한다. `create signals`가 게임을 기준으로 단위·범위·시계를 확인한다.

### 속도로 걷기와 달리기 섞기

`Runner.speed`는 km/h 단위다. `pace.steps.yaml`은 이 값을 m/s로 환산하고 2~6 m/s 안으로 제한한 뒤 0~1로 바꾼다. 첫 예시의 10.8 km/h는 3 m/s이므로 걷기 신호와 달리기 신호를 3 대 1로 섞는다.

```sh
everlight compose game -f examples/stage.entity.yaml --with examples/runner.entity.yaml --pass-through |
  everlight compose game --stdin --with examples/ankle.entity.yaml --pass-through > run.game.json
everlight export port Stage.elapsed -f run.game.json --emit signal --pass-through > run.time.json
everlight connect clip -f examples/stride.clip.yaml --channel clearance --signal run.time.json \
  --pass-through > walk.signal.json
everlight connect track -f examples/sprint.track.yaml --signal run.time.json \
  --pass-through > sprint.signal.json
printf '%s\n' '{"unit":"m","min":0,"max":0.3}' |
  everlight create port Ankle.height --direction input --cadence rig --frequency 4 \
    --stdin --pass-through > ankle.height.json
everlight export port Runner.speed -f run.game.json --emit signal --pass-through |
  everlight compose port --stdin --with examples/pace.steps.yaml --pass-through |
  everlight compose port -f walk.signal.json --with sprint.signal.json --weight - --pass-through |
  everlight connect port --stdin --target ankle.height.json --sample --pass-through |
  everlight create signals Stride --game run.game.json --stdin --pass-through > run.signals.json
everlight simulate signals -f run.signals.json --at 250ms --json > walking.json
everlight create replay --game run.game.json --at 600ms --event drive --value 28.8 --pass-through |
  everlight replay signals -f run.signals.json --replay - --at 750ms --json > sprinting.json
node -e "const a=require('node:assert/strict'), walk=require('./walking.json').value
  a.deepEqual(walk.links[0].sources,['Stage.elapsed','Stage.elapsed','Runner.speed'])
  a.equal(walk.state.values['Ankle.height'],0.195)
  a.equal(require('./sprinting.json').value.state.values['Ankle.height'],0.3)"
```

`compose port --with`는 기본적으로 변환 단계나 배열을 받는다. `--weight`를 지정하면 `--with`에는 두 번째 신호, `--weight`에는 혼합 비율을 내는 신호가 필요하다. 두 출력의 단위·좌표계와 세 신호의 시계가 맞아야 한다. 비율이 0이나 1이어도 두 신호의 계약을 모두 검사한다. 이 예에서 28.8 km/h는 달리기로 제한되지만 54 km/h를 넘기면 입력 자체가 범위를 벗어나 그 틱의 쓰기가 거부된다.

### 이동 속도로 두 채널을 함께 구동하기

`Stage.elapsed`는 초, `Runner.speed`는 km/h 단위다. 속도를 m/s로 바꾼 뒤 두 신호를 `gait.blendTree.yaml`에 연결한다. 300 ms에 18 km/h로 올리면 4 Hz 시계의 다음 표본인 500 ms에서 5 m/s에 해당하는 자세가 적용된다.

```sh
everlight compose game -f examples/stage.entity.yaml --with examples/runner.entity.yaml --pass-through |
  everlight compose game --stdin --with examples/ankle.entity.yaml --pass-through > gait.game.json
everlight export port Stage.elapsed -f gait.game.json --emit signal --pass-through > gait.time.json
printf '%s\n' '{"kind":"convert","to":"m/s"}' > gait.convert.json
everlight export port Runner.speed -f gait.game.json --emit signal --pass-through |
  everlight compose port --stdin --with gait.convert.json --pass-through |
  everlight connect blend-tree -f examples/gait.blendTree.yaml --signal gait.time.json \
    --driver - --targets examples/gait.inlets.yaml --sample --pass-through |
  everlight create signals Gait --game gait.game.json --stdin --pass-through > gait.signals.json
everlight create replay --game gait.game.json --at 300ms --event drive --value 18 --pass-through |
  everlight replay signals -f gait.signals.json --replay - --at 500ms --json > gait.replayed.json
node -e "const a=require('node:assert/strict'), v=require('./gait.replayed.json').value
  a.deepEqual(v.links.map(l=>l.sources),Array(2).fill(['Stage.elapsed','Runner.speed']))
  a.equal(v.state.values['Ankle.height'],0.25)
  a.equal(v.state.values['Ankle.pitch'],40)"
```

`connect blend-tree`의 `--driver`는 축을 구동하는 신호 파일이다. `query blend-tree --driver 5`는 한 시점의 값을 직접 지정한다. 연결할 때 `--channel heel`을 쓰면 한 신호를 얻고, `--targets`에 채널 이름별 입력 포트를 주면 지정한 채널만 첫 클립 순서대로 연결한다. 둘 다 생략하면 전체 신호를 이름별로 받는다. `--sample`은 입력 포트를 지정했을 때 그 포트의 시계로 표본을 읽는다. 시각과 속도 신호의 변환 결과가 같은 시계를 쓰는지, 단위와 범위가 맞는지는 `create signals`에서 검사한다.

### 시계와 입력을 넣어 시나리오 만들기

지금까지 만든 부품을 하나의 원문으로 합친다. 먼저 두 기능 호출을 만들고, 23시 30분에 진폭을 바꾸는 입력과 `fall.wiring.json`을 연결한다.

```sh
everlight create clock --origin 2026-12-19T23:00:00Z --rate 1h --pass-through > fall.clock.json
everlight compile meter -f music.meter.json --emit feature --pass-through > music.call.json
everlight compile motion -f stone.motion.json --emit feature --pass-through > stone.call.json
everlight create cue --at 2026-12-19T23:30:00Z --event amplitudeSample --entity Music \
  --value '{"level":0.5}' --pass-through > volume.cue.json
everlight create scenario --clock fall.clock.json -f music.call.json --pass-through |
  everlight compose scenario --stdin --with stone.call.json --pass-through |
  everlight compose scenario --stdin --with fall.wiring.json --pass-through |
  everlight compose scenario --stdin --with volume.cue.json --pass-through > authored.scenario.json
everlight verify replay -f authored.scenario.json --against examples/fall.scenario.yaml --at 1s --json
everlight replay scenario -f authored.scenario.json --at 1s --json > authored.result.json
node -e "const a=require('node:assert/strict'), v=require('./authored.result.json').value
  a.equal(v.state.values['Stone.height'],97.875)
  a.equal(v.inputs[0].at,0.5)
  a.equal(v.links[0].source,'Music.amplitude')"
```

- `create scenario`에 시계와 첫 기능을 지정한다. `--seed`는 기본 0이다. `compose scenario`는 기존 시나리오 원문을 받아 `--with`에 있는 조각을 더한다. 두 명령 모두 게임을 실행하지 않고 전체 연결을 검사한다.
- `get schema scenario-part`는 기능 호출, 배선, 예약 입력 또는 이들의 배열을 허용한다. 함께 있어야 유효한 부품은 한 배열로 전달한다. 예를 들어 `create scenario`에 두 기능과 배선을 한 번에 줄 수 있다. 같은 이름의 배선 묶음은 순서대로 합쳐진다.
- `create cue --at`에는 초, Go 기간, RFC 3339 시각을 쓴다. 컴파일 전에는 기간과 달력 표기가 남는다. 같은 시각의 입력은 작성 순서대로 처리한다.
- 카탈로그를 조회하는 시나리오에는 `--schema-version`과 `--data`를 지정한다. 기존 시나리오를 합성할 때는 원문에 기록한 버전을 사용한다. 별도 기능을 선택한 경우 각 단계에 `--plugins`도 지정한다. `compile scenario`가 만든 배포용 IR은 참조가 이미 풀려 있어 새 조각을 더하려면 원문을 사용한다.

## 같은 틱에 여러 신호 연결하기

`examples/gravity.signals.yaml`에는 연결 두 개가 있다. `Audio.level`은 0~1을 중력 가속도 2~20m/s²로 변환하고, `Player.tension`은 표시판의 `Display.gauge`로 보낸다. 물리 시계의 한 틱에서는 두 입력을 먼저 읽고 두 출력을 함께 적용한다. 그 뒤 `Body`가 그 시점의 중력을 출력한다.

```sh
wiring=examples/gravity.signals.yaml
everlight validate signals -f "$wiring" --pass-through > wired.json
everlight explain signals -f wired.json --json > links.json
everlight preview source -f wired.json --at 1s --json > wiring.preview.json
everlight simulate signals -f wired.json --at 1s --trace --json > gravity.json
everlight compile signals -f wired.json --pass-through |
  everlight simulate game --stdin --at 1s --trace --json > gravity.game-run.json
node -e "const a=require('node:assert/strict'), v=require('./gravity.json').value
  a.deepEqual(v.links,require('./links.json').value.links)
  a.deepEqual(require('./wiring.preview.json').value.signals.values.map(x=>x.value),[11,0.75])
  a.deepEqual(v.outputs.map(e=>e.value),Array(60).fill(11))
  a.equal(v.state.values['Display.gauge'],0.75)
  a.deepEqual(v.state,require('./gravity.game-run.json').value.state)"
everlight explain failures 'Link#physics' -f wired.json --locations --json
```

`preview source`는 시계와 연결 수, 앞쪽 연결의 출력값과 단위를 보여 준다. `get schema signals`는 전체 문서, `get schema signal-binding`은 한 연결의 형식을 보여 준다. `validate signals --pass-through`는 원래 선언을 전달하고 `compile signals --pass-through`는 별도 연결 문서 없이 실행할 수 있는 게임을 전달한다. `explain signals`에는 연결별 입력·출력·규칙 이름과 실제 도달 범위, 컴파일된 그래프가 들어 있다.

`replay signals --replay`에 시간순 입력 배열을 지정할 수 있다. `inspect entity`, `get timers`, `create recording`과 `create session`도 원래 신호 문서를 받는다. 입력 하나가 범위를 벗어나면 같은 주기의 모든 쓰기가 거부된다. 오류의 `path`는 생성된 게임의 실행 경로이고, `locations[].source`는 원래 신호 문서의 위치다. 게임이나 세션만 저장하면 원본 신호 문서의 위치 정보는 남지 않는다.

### 신호 연결을 한 개씩 조립하기

위의 `wired.json`에서 기본 게임과 두 연결을 분리한다. 같은 순서로 조립하면 원래 문서가 나오는지 확인한다.

```sh
node -e "const f=require('node:fs'), {game,bindings}=require('./wired.json')
  f.writeFileSync('stage.json',JSON.stringify(game))
  f.writeFileSync('sound.json',JSON.stringify(bindings[0]))
  f.writeFileSync('gauge.json',JSON.stringify(bindings[1]))"
everlight create signals Link --game stage.json -f sound.json --pass-through |
  everlight compose signals --stdin --with gauge.json --pass-through > rebuilt.json
node -e "require('node:assert/strict').deepEqual(require('./rebuilt.json'),require('./wired.json'))"
```

`Link`는 컴파일러가 추가할 엔티티 이름이다. `--game`에는 게임 선언을, 주 입력에는 한 연결이나 배열을 지정한다. 기능을 호출하는 조립 문서는 `compile game --pass-through`로 게임을 먼저 꺼낸다. `compose signals`는 앞선 순서를 유지하고 `--with`의 연결을 덧붙인다. 같은 대상을 두 번 쓰면 `signal.writer`가 발생한다. 오류 경로는 전체 연결 순번을 유지하고 진단 위치는 실제로 해당 연결을 입력한 파일을 가리킨다.

## 명령 파일과 오류

패키지의 Scout 요청은 현재 프로젝트의 `works/expedition.compose.yaml`과 `works/expedition.replay.json`을 읽는다. 처음에 준비한 사본에서 그대로 실행할 수 있다.

```sh
everlight --request examples/inspect-scout.command.json --read-only --json > scout-saved.json
node -e "const a=require('node:assert/strict'), r=require('./scout-saved.json')
  a.equal(r.requestId,'inspect-scout-001')
  a.equal(r.value.status.values.speed,3.2)"
```

```sh
everlight inspect ent Scout -f "$game" --replay "$inputs" --at 5.5s \
  --request-id scout-01 --emit-command > scout.command.json
everlight validate command -f scout.command.json --json
everlight --request scout.command.json --read-only --json
everlight validate command -f scout.command.json --format yaml --pass-through |
  everlight --request - --input-format yaml --read-only --json
```

명령 자체를 검증하면 예상 효과와 권한을 알 수 있다. 대상 데이터와 버전은 실행하거나 미리 볼 때 확인한다. `--request`는 저장된 요청 ID를 보존한다. 프로젝트 문자열도 호스트의 명시적 선택과 일치해야 한다. 명령을 파일에서 읽으면 실제 입력을 표준 입력으로 전달할 수 있다. 명령을 표준 입력에서 읽은 경우 같은 스트림을 다시 사용하지 않는다.

`validate command --locations`나 `--request 파일 --locations`로 명령 원문에서 오류 위치를 찾는다. 가령 시간 단위를 포함하는 문자열 대신 숫자를 주면 다음처럼 잘못된 값을 선택할 수 있다.

```sh
node -e "const r=require('./scout.command.json')
  r.arguments.at=5
  console.log(JSON.stringify(r))" > invalid.command.json
if everlight --request invalid.command.json --locations --json > invalid.response.json; then exit 1; fi
node -e "const a=require('node:assert/strict'), r=require('./invalid.response.json')
  a.equal(r.error.code,'schema.invalid')
  a.deepEqual(r.locations[0].source,['arguments','at'])"
```

프로젝트·동사·리소스·인자 오류는 요청의 필드를 가리킨다. 호스트 권한에는 문서 위치가 없다. 실행 대상에 이미 진단이 있으면 그 문서의 위치를 유지한다. 저장한 `validate command`의 입력까지 표시하려면 저장할 때도 `--locations`를 지정한다.

```sh
everlight validate game -f "$game" --pass-through --emit-command > validate.command.json
everlight --request validate.command.json --read-only | everlight compile game --stdin --json
```

`--pass-through`는 명령을 저장할 때 넣는다. 실행 시에는 저장된 옵션을 사용한다. 성공한 경우 원래 명령과 동일하게 선언만 전달하고 실패 시 요청 ID를 포함한 오류를 반환한다. 스트림의 출력 형식은 실행할 때 선택한다.

### YAML과 JSON으로 선언 다시 읽기

```sh
everlight compile game -f "$game" --format yaml --pass-through > scout.ir.yaml
everlight validate game -f scout.ir.yaml --format json --pass-through |
  everlight inspect entity Scout --stdin --input-format json --replay "$inputs" --at 5.5s --json
```

`--pass-through`와 `--emit-command`로 내보낸 YAML은 같은 객체를 여러 곳에서 사용해도 별칭이 생기지 않는다. 원문이 서로 다른 두 위치에서 같은 부분을 참조하면 각각의 값으로 기록한다. 유한한 수와 문자열 등 완결된 선언만 전달한다. 출력기 한도를 초과하면 `declaration.limit` 오류로 종료한다.

### 저장한 명령으로 파이프라인 만들기

```sh
everlight compile game --stdin --pass-through --request-id lower --emit-command > lower.json
everlight inspect entity Scout --stdin --replay "$inputs" --at 5.5s \
  --request-id read --emit-command > read.json
everlight compose pipeline -f validate.command.json --with lower.json --pass-through |
  everlight compose pipeline --stdin --with read.json --pass-through > scout.pipeline.json
everlight validate pipeline -f scout.pipeline.json --json
everlight run pipeline -f scout.pipeline.json --read-only --json |
  node -e "require('node:assert/strict').equal(JSON.parse(require('node:fs').readFileSync(0,'utf8')).value.result.status.values.speed,3.2)"
```

`compose pipeline`은 명령이나 기존 파이프라인 두 개를 순서대로 합친다. `get schema pipeline`에서 형식을 볼 수 있다. 각 단계는 서로 다른 요청 ID를 쓴다. 1~64개의 완결된 명령이 들어간다. 첫 단계도 표준 입력을 받을 수 있다. 그때는 파이프라인 자체를 파일로 지정한다.

- `validate pipeline`은 전체 단계의 등록 상태, 인자 스키마, 권한과 연결을 점검한다. 각 단계가 읽는 실제 선언과 앞 단계가 만든 값은 실행할 때 검증한다.
- 이전 단계는 `--pass-through`로 선언을 내보낸다. 다음 단계는 `--stdin`이나 `-f -`, 또는 `--domain -`처럼 표준 입력을 지원하는 경로 인자 한 곳으로 받는다. 중간 전달은 각 4 MiB 이하의 JSON 한 건이다. 마지막 단계에도 전달을 지정한 경우 `run pipeline --pass-through`로 결과를 꺼내 별도 명령에 연결할 수 있다.
- 조회·비공개 실행·미리보기만 허용한다. 문서 변경, 세션 변경, 구독, 파이프라인의 중첩 실행은 거부한다. 권한은 호스트에서 부여한 범위로 제한된다.
- 실패하면 즉시 중단한다. `error`에 원래 오류를 유지하고 `observed.pipeline`에 실패한 단계의 인덱스와 요청 ID, 완료된 요청 ID 목록을 기록한다. 중간 입력의 `locations[].file`은 `-`다. 해당 위치는 직전 단계가 보낸 JSON을 기준으로 한다. 중단된 시뮬레이션의 부분 결과는 `observed.step`에서 확인한다.

경로 파일은 그대로 두고 직전 단계의 도메인을 연결하려면 `--domain -`를 사용한다. 이 예제는 앞에서 만든 Scout 파이프라인과 같은 규칙으로 명령 세 개를 합친다.

```sh
everlight compile domain -f examples/depot.domain.yaml --pass-through \
  --request-id depot --emit-command > domain.command.json
everlight compose behavior Drone -f examples/home.navigate.yaml --domain - --otherwise land \
  --pass-through --request-id navigate --emit-command > navigate.command.json
everlight simulate behavior --stdin --domain examples/depot.domain.yaml \
  --request-id fly --emit-command > fly.command.json
everlight compose pipeline -f domain.command.json --with navigate.command.json --pass-through |
  everlight compose pipeline --stdin --with fly.command.json --pass-through > pilot.pipeline.json
everlight run pipeline -f pilot.pipeline.json --read-only --json |
  node -e "const v=JSON.parse(require('node:fs').readFileSync(0,'utf8')).value
    require('node:assert/strict').deepEqual([v.completed,v.result.decision.receipt.command],[['depot','navigate','fly'],'bridge'])"
```

### 입력을 한 건씩 만들고 합치기

다음 명령은 서쪽 부두에 500ms 시점의 화물 접수와 무게 보정을 차례로 예약한다. 접수된 7.5kg은 1초 뒤 반영된다. 먼저 적용된 −1.5kg 보정까지 합쳐 최종 무게는 6kg이다.

```sh
cargo=examples/cargo.game.yaml
everlight create replay --game "$cargo" --at 500ms --event receive --entity West \
  --value '{"crates":3,"kg":2.5}' --pass-through |
  everlight compose replay --stdin --game "$cargo" --at 0.5 --event adjust --entity West \
    --value -1.5 --pass-through > cargo.replay.json
everlight validate replay -f cargo.replay.json --game "$cargo" --json
everlight validate replay -f cargo.replay.json --game "$cargo" --pass-through |
  everlight simulate game -f "$cargo" --replay - --at 2s --json > cargo.result.json
node -e "const a=require('node:assert/strict'), r=require('./cargo.replay.json'), game=require('./cargo.result.json').value
  a.deepEqual(r.map(x=>x.event),['receive','adjust'])
  a.equal(game.state.values['West.loaded'],6)"
```

- `--at`은 경과 초 또는 기간이다. 같은 시각에는 입력 순서가 유지된다. 끝보다 이른 시각에 추가하면 엔진이 거부한다. `--event`와 `--entity`의 자동 완성은 `--game`에 지정한 파일에서 읽는다.
- `create replay`와 `compose replay`에는 `--game`으로 게임이나 도메인을 지정한다. 기능 조합에는 `--plugins`도 쓸 수 있다. `validate replay`만 쓸 때는 게임을 생략해 구조와 순서만 검사할 수 있다. 게임을 연결하면 `linked`가 참이고 이벤트, 대상, 입력값 범위까지 검사한다. 이 세 명령은 게임을 진행하지 않는다.
- 잘못된 기존 입력은 `locations`에서 찾는다. 추가하려던 입력이 거부되면 응답의 `error.path`는 합친 배열에서 그 입력이 차지할 자리다. 기존 입력 파일에는 해당 행이 없다.

### 메시지를 꺼내 새 묶음 만들기

같은 창고로 들어오는 두 입력을 각각 만들고, 첫 번째만 꺼내 다시 묶는다. 이 과정에서 게임에 이벤트를 보내거나 시각을 진행하지 않는다.

```sh
dock=examples/cargo.game.yaml
everlight create message --event receive --entity West --value '{"crates":3,"kg":2.5}' \
  --game "$dock" --pass-through |
  everlight validate message --stdin --game "$dock" --pass-through > unload.message.json
everlight create message --event adjust --entity West --value -1.5 --pass-through |
  everlight compose batch -f unload.message.json --with - --game "$dock" --pass-through > dock.batch.json
everlight export message 0 -f dock.batch.json --pass-through |
  everlight create batch --stdin --game "$dock" --pass-through > first.batch.json
node -e "const a=require('node:assert/strict'), both=require('./dock.batch.json').items
  a.deepEqual(both.map(m=>m.event),['receive','adjust'])
  a.deepEqual(require('./first.batch.json').items,[both[0]])"
```

- `create message`는 값이 없을 때 코어 기본값 1을 쓴다. `validate message --pass-through`와 `export message`는 생략된 값도 그대로 보존한다. 번호는 0부터 시작한다.
- `create batch`의 `-f` 또는 `--stdin`과 `compose batch`의 양쪽 입력에는 메시지, 메시지 배열, 완성된 묶음을 쓸 수 있다. `get schema batch-fragment`로 확인한다. 빈 배열은 빈 묶음이다. `--event`로 직접 입력할 때는 파일 옵션과 함께 쓰지 않는다.
- `--game`을 지정하면 `validate message`와 묶음 조립 단계에서도 수신자와 값의 범위를 검사한다. 오류의 `path`에는 전체 입력 순서가, `locations`에는 원본 파일과 필드 위치가 남는다.

### 여러 입력을 한 시각에 예약하기

`batch`는 시각이 없는 입력들을 나열한다. `create batch`로 한 건을 만들고 `compose batch`로 두 묶음을 앞에서부터 이어 붙인다. 중첩된 묶음도 같은 방식으로 합칠 수 있다. `compile batch`는 모든 항목을 `--at` 한 시각에 예약해 재생 입력 배열을 반환한다.

```sh
everlight create batch --event receive --entity West --value '{"crates":3,"kg":2.5}' \
  --pass-through > receive.batch.json
everlight create batch --event adjust --entity West --value -1.5 --pass-through |
  everlight compose batch -f receive.batch.json --with - --game "$cargo" --pass-through > cargo.batch.json
everlight validate batch --game "$cargo" -f cargo.batch.json --json
everlight compile batch --game "$cargo" -f cargo.batch.json --at 500ms --pass-through > scheduled.json
node -e "require('node:assert/strict').deepEqual(require('./scheduled.json'),require('./cargo.replay.json'))"
everlight compile batch --game "$cargo" -f cargo.batch.json --at 4s --replay scheduled.json --pass-through |
  everlight validate replay --game "$cargo" --stdin --json
```

`--game`은 만들기·합성·검사에서는 선택이고, 재생 입력으로 컴파일할 때는 필수다. `--replay`를 함께 주면 원래 입력 뒤에 묶음을 추가한다. 두 시각이 같으면 원래 입력이 먼저 실행된다. 묶음과 재생 배열은 각각 최대 4,096건이다. `get schema batch`와 `get schema delivery`에서 입력 묶음과 처리 결과의 형식을 확인할 수 있다.

### 묶음 일부를 보내고 이어서 실행하기

`simulate batch`는 새 게임의 0초 시점에 묶음을 한 건씩 보낸다. 먼저 전부 연결할 수 있는지 확인하므로 잘못된 인자가 하나라도 있으면 한 건도 보내지 않는다. 연결 후에는 입력마다 처리 결과가 따로 남는다. `--limit`으로 한 번에 시도할 건수를 정한다.

```sh
everlight simulate batch -f cargo.batch.json --game "$cargo" --limit 1 --emit continuation \
  --pass-through > cargo.pending.json
everlight resume batch -f cargo.pending.json --emit delivery --pass-through |
  everlight validate delivery --stdin --json > cargo.delivery.json
node -e "const a=require('node:assert/strict'), r=require('./cargo.delivery.json').value
  a.deepEqual([r.items,r.remaining,r.errors],[1,0,0])"
```

기본 결과의 `delivery.items`에 입력별 출력과 오류가 들어 있다. `pending`에는 아직 시도하지 않은 입력만 들어 있다. `--emit delivery`는 코어 보고서를 꺼내고, `--emit continuation`은 코어 스냅샷과 `pending`을 함께 저장할 수 있게 한다. `get schema batch-continuation`으로 CLI의 재개 파일 형식을 조회할 수 있다. 재개할 때 파일의 게임과 남은 입력을 다시 검사한다. 세션 파일은 읽거나 바꾸지 않는다.

```sh
if everlight simulate batch -f examples/tickets.batch.yaml --game examples/ferry.game.yaml \
    --emit continuation --json > split-tickets.json
then
  exit 1
fi
node -e "const a=require('node:assert/strict'), r=require('./split-tickets.json')
  a.equal(r.error.code,'route.none')
  a.equal(r.observed.failedIndex,2)
  a.deepEqual([r.observed.delivery.items.length,r.observed.pending.items.length],[3,1])
  console.log(JSON.stringify(r.observed.continuation))" |
  everlight resume batch --stdin --json > final-ticket.json
node -e "const a=require('node:assert/strict'), r=require('./final-ticket.json').value
  a.equal(r.state.values['Counter.stock'],3)
  a.deepEqual(r.delivery.items.map(x=>x.event),['sell'])"
```

첫 미처리 오류에서 기본적으로 멈추고 종료 코드 1을 돌려준다. `locations`는 실패한 규칙, `observed.inputLocations`는 그 입력의 원문을 가리킨다. 시도한 입력은 실패해도 소비된다. `--on-error continue`를 주면 엔진이 허용하는 한 다음 입력도 보내고, 첫 오류와 전체 처리 내역을 보고한다. 실행기가 중단되어 남은 입력이나 스냅샷을 얻을 수 없으면 `pendingError` 또는 `continuationError`에 사유가 남는다. 오류 후 이어서 실행하려면 위 예제처럼 `observed.continuation`이 있는지 먼저 확인한다.

### 입력과 관찰 시각을 한 문서로 넘기기

`replay` 문서는 시간순 입력 배열이다. `recording`에는 그 입력과 시드, 끝 시각, 관찰할 시각이 들어간다. 게임은 별도로 제공하므로 같은 명세를 서로 다른 게임에 적용할 수 있다.

```sh
ferry=examples/ferry.game.yaml
everlight create recording -f "$ferry" --replay examples/ferry.replay.json --pass-through |
  everlight validate recording --stdin --game "$ferry" --pass-through > ferry.recording.json
everlight replay recording -f ferry.recording.json --game "$ferry" --offset 1 --limit 1 --json > interrupted.json
everlight replay recording -f ferry.recording.json --game "$ferry" --offset 2 --limit 1 --json > resumed.json
node -e "const a=require('node:assert/strict'), p=require('./interrupted.json').value, q=require('./resumed.json').value
  a.deepEqual([p.next,q.next],[2,null])
  a.deepEqual([p,q].map(x=>[x.frames[0].tick,x.frames[0].state.values['Counter.stock']]),[[1000000,4],[1000000,3]])
  a.equal(p.frames[0].error.code,'route.none')"
everlight verify recording -f ferry.recording.json --game "$ferry" --json
```

- `create recording`은 게임·도메인의 입력이나 시나리오에 담긴 일정을 검증한다. `--at`을 생략하면 마지막 입력 시각까지, 입력이 없으면 0초까지 기록한다. `--step`은 추가 관찰 주기다. `--samples`에 초, 기간 문자열, 시계가 있는 경우 달력 시각을 JSON 배열로 지정할 수 있다. 명세의 `through`, `step`, `samples`는 초 단위다. 관찰 시각은 실행 시 틱 단위로 정렬·중복 제거된다.
- `validate recording`은 문서만 주면 구조와 입력 순서를 확인한다. `--game`을 함께 주면 실제 게임에서 각 이벤트를 받을 수 있는지 검사하고 `linked`를 참으로 표시한다. 시나리오에서 게임만 꺼낼 때는 `compile scenario --emit game`을 쓴다.
- `replay recording`은 코어가 내보낸 프레임을 읽는다. 처리 중단은 해당 프레임의 `error`에 남고 코어가 계속할 수 있는 입력은 후속 프레임에 나타난다. 문서·연결 오류는 명령 자체가 실패한다. `--offset`은 0부터 세는 프레임 번호, `--limit`은 한 번에 읽는 수다. 기본 32개, 최대 128개다. `next`가 `null`이면 끝이다. 각 호출이 처음부터 재생하므로 페이지를 넘길 때 게임과 명세를 그대로 유지한다.
- `verify recording`은 두 실행의 모든 프레임을 대조한다. `--against`로 다른 게임도 비교할 수 있다. 일치한 중단 수는 `interruptions`, 최초 차이는 `replay.diverged`의 `path`와 `context.tick`에서 확인한다.

```sh
everlight compile scenario -f "$story" --plugins "$orchard" --emit game --pass-through > pear.game.json
everlight create recording -f "$story" --plugins "$orchard" --at 3s --step 500ms --samples '["250ms","1.25s"]' --pass-through |
  everlight verify recording --stdin --game pear.game.json --json
```

### 촬영 시각에 맞춰 관찰하기

초당 60장씩 촬영하는 카메라에서 규칙과 관찰 시각을 일치시킨다. 첫 프레임은 촬영 전 상태다. 1초까지 총 61프레임이 기록된다.

```sh
everlight create game -f examples/shutter.entity.yaml --pass-through > camera.game.json
everlight create recording -f camera.game.json --frequency 60 --at 1s --pass-through > frames.json
everlight replay recording -f frames.json --game camera.game.json --limit 64 --json > shots.json
node -e "const a=require('node:assert/strict'), p=require('./shots.json').value
  a.equal(p.next,null)
  a.equal(p.frames.length,61)
  a.deepEqual(p.frames.slice(0,4).map(f=>f.tick),[0,16667,33333,50000])
  a.equal(p.frames.at(-1).state.values['Camera.frames'],60)"
everlight verify recording -f frames.json --game camera.game.json --json
```

`--frequency 60`은 한 구간에 60회 관찰하며 기본 구간은 1초다. `--frequency 60000 --window 1001s`는 1,001초에 60,000회 관찰한다. 엔진이 매 관찰 시각을 시작점과 순번으로 정한다. 구간은 정수 마이크로초로 표현할 수 있어야 하고 이웃한 두 관찰 사이에 최소 1ms가 필요하다.

고정 간격인 `--step 0.016666666666666666`은 16,667µs를 반복해 더하므로 두 번째 관찰이 33,334µs에 온다. 촬영 시각과 어긋나 위 게임에서 1초까지 119프레임이 생긴다. `--frequency`와 `--step`은 같이 지정할 수 없다. 두 방식 모두 `--samples`로 원하는 시각을 추가할 수 있다. 엔진이 같은 시각의 관찰 요청을 합친다. 입력 처리 중단으로 생긴 프레임은 별도로 남는다.

### 여러 시드로 실행하고 필요한 값만 모으기

같은 출항 기록을 시드 7과 3으로 실행하고, 한 번도 판매하지 않은 오후를 추가한다. 앞에서 만든 `ferry.recording.json`과 게임에 같은 매표소가 있어야 한다.

```sh
everlight create trials morning --game "$ferry" -f ferry.recording.json \
  --signals '["Counter.stock"]' --seeds '[7,3]' --pass-through > morning.trials.json
printf '%s\n' '{"through":0,"seed":15}' |
  everlight compose trials afternoon -f morning.trials.json --with - --pass-through > day.trials.json
everlight validate trials -f day.trials.json --json
everlight compile trials -f day.trials.json --pass-through |
  everlight run trials --stdin --pass-through > tickets.report.json
everlight validate trial-report -f tickets.report.json --json
everlight inspect trial morning-7 -f tickets.report.json --json |
  node -e "const t=JSON.parse(require('node:fs').readFileSync(0,'utf8')).value.result.value
    const a=require('node:assert/strict')
    a.deepEqual(t.ticks,[0,1000000,1000000])
    a.deepEqual(t.cursors,[0,3,4])
    a.deepEqual(t.values['Counter.stock'],[5,4,3])"
```

- `create trials`은 게임과 재생 명세를 묶는다. `--signals`는 읽을 `엔티티.컴포넌트` 이름의 배열이다. `--seeds`가 있으면 명세의 시드를 지정한 값들로 바꾸고 이름에 붙인다. 생략하면 명세의 시드와 지정한 이름으로 한 번 실행한다. `compose trials`로 실행을 추가하거나 관측값을 늘릴 수 있다. 기존 실행에도 추가 관측값을 적용한다.
- `run trials`의 결과는 선언 순서대로 `morning-7`, `morning-3`, `afternoon`이다. `ticks`는 마이크로초, `cursors`는 각 시점에 소비한 입력 수다. `events`에 판정·출력·효과·오류가 담긴다. 중단 뒤에도 끝까지 처리한 행은 `complete`가 참이다. 실행에 실패하거나 끝까지 가지 못한 행이 있으면 종료 코드 1과 첫 오류를 돌려준다. 다른 실행을 포함한 결과는 `--json` 응답의 `observed.runs`에서 읽는다.
- `--signals`에는 `["Rowan.Health.current","Rowan.Health.ratio","Mira.Health.current"]`처럼 수치 필드의 전체 경로를 지정할 수 있다. 결과의 `values`에서도 같은 경로로 시계열을 찾는다. 중복 경로, 누락된 필드와 수치가 아닌 값은 실행 전에 거절한다.
- 코어는 최대 128개 관측값과 2,048개 실행을 허용한다. 행마다 JSON 값 250,000개, 전체 4,000,000개까지 수집한다. `trial.captureLimit`은 한 행의 수집이 실패한 경우다. `trial.reportLimit`이면 전체 결과를 내보낼 수 없다. `--pass-through`로 다른 명령에 넘길 때는 선언의 노드 제한과 4 MiB 제한도 적용된다. 큰 실험은 관측 대상을 줄이거나 시드 묶음을 나누어 저장한다.
- `validate trial-report`는 저장한 결과의 구조를 검사한다. `inspect trial`은 다시 실행하지 않고 이름 하나로 결과를 찾는다. 일치하는 이름이 여러 개면 조회가 실패한다.

### 작업자를 지정해 같은 결과 얻기

```sh
everlight validate task -f examples/ferry.task.yaml --json
everlight run trials -f day.trials.json --workers 2 --task examples/ferry.task.yaml \
  --timeout 10000 --pass-through > workers.report.json
cmp tickets.report.json workers.report.json
```

기본 실행은 현재 프로세스에서 순서대로 처리한다. `--workers`에 1~16을 주면 호스트가 제공한 작업자로 분할한다. 실제 작업자 수는 실행 수를 넘지 않는다. `--workers 1`도 별도 작업자를 만든다. 결과와 실패한 행의 인덱스는 원래 선언 순서를 따른다.

`--task`는 작업자를 지정했을 때 사용할 선언이다. 예제는 전체 8초 안에 `trial.worker`가 발생할 때만 20밀리초 뒤 한 번 더 시도한다. `--timeout`은 밀리초 단위 상한이다. 정책의 시간 제한과 이 상한 중 짧은 쪽을 사용한다. 표준 입력을 읽는 동안 상한을 넘기면 `input.timeout`, 분할 실행 중이면 `task.timeout`이다. 취소·시간 초과·작업자 통신 실패로 실행이 끝나면 개별 작업자의 부분 결과는 내보내지 않는다.

### 실험을 원하는 시각까지만 관찰하기

`compile trials --at`과 `run trials --at`은 각 실행의 끝 시각에 상한을 둔다. 예를 들어 500ms를 지정하면 250ms에 끝나는 실행은 그대로 유지하고 1초에 끝나는 실행은 500ms까지만 진행한다. 뒷부분의 입력도 선언에 남으며 유효성 검사를 받는다. 상한을 적용한 결과에 더 긴 시간을 다시 지정해도 늘어나지 않는다. 전체를 다시 실행할 때는 원래 선언을 사용한다.

```sh
everlight compile trials -f day.trials.json --at 500ms --pass-through |
  everlight run trials --stdin --workers 2 --pass-through > early.report.json
everlight run trials -f day.trials.json --at 500ms --pass-through | cmp early.report.json -
everlight validate source -f examples/coast.streaming.yaml --json
everlight preview source -f day.trials.json --at 750ms --json
if everlight preview source -f day.trials.json --at 1s --json > service-failure.json
then
  exit 1
fi
node -e "const a=require('node:assert/strict'), p=require('./service-failure.json')
  a.equal(p.error.code,'trial.unhandled')
  a.deepEqual(p.locations[0].source,['runs',0,'recording','inputs',2])"
```

`run trials`로는 미처리 오류 뒤에 실행이 이어진 경우도 보고서에서 확인할 수 있다. `preview source`는 Studio와 같이 첫 미처리 오류를 실패로 보고한다. 이 예제에서는 1초에 들어온 세 번째 입력과 이어진 두 규칙의 위치가 `locations`에 담긴다. 구역 선언은 내장 게임만 검사하고 외부 게임은 `streaming.deferred`에 목록으로 표시한다. 실제로 구역을 활성화하고 저장하려면 [구역 전환 예제](#구역을-떠났다가-돌아오기)를 따른다.

### 거부 직전의 수치 확인하기

훈련장에서 두 번째 기술을 1µs 앞당긴다. `simulate`가 실패할 때 나온 응답만 저장해 두면 게임을 다시 실행하지 않고 거부 조건과 원문 위치를 확인할 수 있다.

```sh
node -e "const fs=require('node:fs')
  process.stdout.write(fs.readFileSync('examples/archery.scenario.yaml','utf8')
    .replace('at: 250ms','at: 249.999ms'))" > early.scenario.yaml
if everlight simulate scenario -f early.scenario.yaml --plugins examples/archery.plugins.yaml \
    --at 625ms --json > early.failure.json; then
  exit 1
else
  test "$?" -eq 1
fi
everlight explain error -f early.failure.json --json > early.reason.json
node -e "const a=require('node:assert/strict'), r=require('./early.reason.json').value
  a.equal(r.diagnostics[0].code,'ability.cooldown')
  a.deepEqual(r.diagnostics[0].context.details,{readyAt:250000,remainingTicks:1})
  a.deepEqual(r.locations[0].details,r.diagnostics[0].context.details)"
```

일반 텍스트 출력은 `readyAt=250000 remainingTicks=1`을 표시한다. `error.context.details`와 해당 `locations`의 `details`는 판정할 때 평가한 수치다. 원자적 효과가 취소되면 저장된 상태와 다를 수 있다. 오류에 임의로 들어 있는 문맥 전체를 터미널에 출력하지 않는다. 원문 위치에는 코어 식별자를 이름으로 쓰는 숫자가 최대 32개 들어갈 수 있다.

### 한 번의 컴파일로 여러 참조 오류 찾기

빵집 사본에서 재료 이름만 바꾸고 사용처를 그대로 둔다. 아래 검사는 식과 거부 조건의 관측값, 재고를 쓰는 위치까지 한 번에 찾는다.

```sh
node -e "const fs=require('node:fs')
  process.stdout.write(fs.readFileSync('examples/bakery.game.yaml','utf8')
    .replace('id: flour','id: meal').replace('id: starter','id: culture'))" > old-stock.game.yaml
everlight diagnose source -f old-stock.game.yaml --json > old-stock.sites.json
if everlight compile game -f old-stock.game.yaml --json > old-stock.failure.json; then
  exit 1
else
  test "$?" -eq 1
fi
everlight explain error -f old-stock.failure.json --json > old-stock.report.json
node -e "const a=require('node:assert/strict'),r=require('./old-stock.report.json').value
  const {sites,total,complete,omitted}=r.diagnostics[0].references
  a.deepEqual([total,complete,omitted],[6,true,0])
  a.deepEqual(sites.map(s=>s.access),['read','read','write','read','read','write'])
  a.deepEqual(require('./old-stock.sites.json').value.diagnostics,r.locations)"
writePath=$(node -p "JSON.stringify(require('./old-stock.report.json').value.locations[2].source)")
everlight inspect source -f old-stock.game.yaml --path "$writePath" --json
```

`references.sites`에는 위치별로 읽기·쓰기·관계 참조의 종류(`access`), 영향받은 개체 수(`affected`), 누락 또는 읽기 전용인 대상의 예와 개수(`examples`)가 있다. 원문 위치는 각 `locations[i].reference`와 함께 본다. 여러 오류가 한 규칙에서 발견돼도 각각의 위치가 있다. `cause`는 원인이 된 별도의 오류를 가리킨다.

`total`은 확인한 위치 수이고 `omitted`는 그중 보고서에 담지 못한 수다. `complete`가 거짓이면 검사 한도에 도달해 미확인 위치가 더 있을 수 있다. 첫 위치의 `referenceIncomplete`와 `explain error`의 `truncated`도 확인한다. `validate error --pass-through`는 원래 오류를 보존한다.

### 규칙의 오류와 원문 확인하기

실행 전에 가능한 오류 경로를 확인하려면 규칙 ID를 생략해 전체를 보거나, ID 하나로 좁힌다.

```sh
everlight explain failures -f "$game" --json
everlight explain failures 'Harvest/Pear#0' -f "$story" --plugins "$orchard" --locations --json
everlight explain failures -f orchard.ir.json --pass-through |
  everlight validate failures --stdin --json
```

`handled`는 오류 종류와 코드에 맞는 처리기를, `unhandled`는 해당 범위를 벗어날 수 있는 경로를 나열한다. `via`는 파생값의 계산을 일으킨 쓰기 위치다. 예를 들어 과수원에서는 열매가 없을 때 `grove.empty`가 발생할 수 있다. 이 분석은 게임을 실행하지 않으며 실제로 오류가 발생하는 입력까지 찾아주지는 않는다.

`--locations`는 원문이 있을 때 보고서와 경로별 위치를 함께 돌려준다. `generated`는 규칙을 만든 기능의 호출 위치를 가리킨다. 세션에서 분석하거나 `--pass-through`로 보고서만 전달할 때는 생략한다. `validate failures`는 저장한 보고서의 구조를 검사한다.

실행 중 처리기가 다시 실패할 수도 있다. 매표소에서 같은 시각에 네 입력을 보낸다. 두 번째 입력의 가게 폐쇄는 우회 안내로 처리한다. 세 번째 입력의 부두 폐쇄는 처리기를 찾지만 대체 경로가 없어 실행이 멈춘다.

```sh
if everlight replay game -f examples/ferry.game.yaml \
    --replay examples/ferry.replay.json --json > stopped.json
then
  exit 1
fi
node -e "const r=require('./stopped.json'), a=require('node:assert/strict')
  a.equal(r.error.code,'route.none')
  a.equal(r.error.cause.code,'dock.closed')
  a.deepEqual(r.observed.diagnosticHandling,['handled','handled','unhandled'])
  a.equal(r.observed.replayCursor,3)
  a.equal(r.observed.state.values['Counter.stock'],4)"
```

- `diagnosticHandling`은 `diagnostics`와 같은 순서다. `handled`는 처리기가 선택됐다는 뜻이다. `unhandled`는 처리되지 않은 오류다. 처리기를 찾은 뒤 다른 오류가 발생해도 앞의 진단을 바꾸지 않는다.
- 실패 응답의 `observed.replayCursor`는 중단된 실행기가 이미 소비한 재생 입력 수다. 위 사례에서는 세 번째 입력이 포함되고 네 번째 입력은 실행되지 않았다. 타이머·연속 작업은 `error.context.source`와 `consumed`를 확인한다.
- 세션 명령은 후보에서 오류가 났을 때 `observed.applied`가 거짓이다. 이 경우에 관찰한 출력과 진단은 세션에 게시되지 않는다. 후보 이력의 마지막 512개 이벤트에서 출력과 진단을 읽으며 그보다 앞서 밀려난 이벤트 수는 `omitted`로 표시한다. 게시된 진단의 처리 여부는 `watch events --filter 'diagnostic.*'`의 `handling`에 있다. 해당 값이 없는 이전 세션의 처리 여부는 추정하지 않는다.

아래 첫 명령은 일부러 없는 엔티티를 조회한다. 실패 응답에서 `error.code`, `phase`, `path`, `context`, 선택적인 `cause`를 검사한다. `explain error`는 원인과 병렬 분기 오류를 별도로 보여 준다.

```sh
if ! everlight inspect entity Missing -f "$game" --json > failure.json
then
  everlight explain error -f failure.json
fi
```

게임·시나리오·리플레이 등을 읽고 원문과 연결할 수 있으면 오류 응답에 `locations`가 있다. 각 항목의 `file`은 프로젝트 기준 파일명이고 `-`는 표준 입력이다. 줄과 열은 1부터, UTF-16 단위의 `offset`은 0부터 센다. 원문에서 `text.slice(start.offset, end.offset)`을 선택하면 해당 범위를 확인할 수 있다. `get schema source-location`으로 필드 정의를 얻는다.

- `exact`는 오류 지점, `ancestor`는 가장 가까운 상위 선언, `generated`는 합성 호출, `syntax`는 구문 오류를 가리킨다. 카탈로그로 생성한 경우 `origin`에는 원본 질의와 결과 행 번호가 함께 남는다.
- 표준 입력이나 파일을 해석하지 못하면 `error.code`는 `input.syntax`다. 현재 코어의 구문 오류 코드는 `error.cause.code`에 `declaration.invalid`로 보존한다. 이전 개발본은 같은 위치에 `syntax.invalid`를 사용했다. 실행 중 수집한 `diagnostics`의 위치는 같은 순서의 `diagnosticLocations`에 있다.
- 검증기 하나가 상세 200건을 넘기면 첫 위치의 `omitted`와 `error.context.omittedIssues`에 생략 수가 들어간다. `diagnose source`와 `explain error`는 하위 원인까지 합해 처음 200건을 보여 준다. 생략된 위치가 있으면 `locationSummary`에 전체 건수 `total`, 그중 원인에 속한 건수 `causes`, 상세에서 빠진 건수 `omitted`가 들어간다. `explain error`의 `truncated`도 참이다. 터미널의 기본 오류 표시는 이 중 32개 위치까지다.
- 수식·조건식의 `error.path`는 엔진이 컴파일한 식의 경로다. `--where`와 `--predicate`를 결합하면 엔진의 `conditions[1]`이 조건식 파일의 루트에 해당한다. `locations[].source`는 사용자가 입력한 파일 안의 경로다. `--query`로 지정한 파일에서는 `predicate` 아래를 가리킨다.
- 게임이 중단된 프레임에서 조회도 실패하면 `error`와 `locations`에 실행 실패를, `observed.observationError`와 `observed.observationLocations`에 조회 실패를 담는다. 원문을 알 수 없는 오류에는 위치를 붙이지 않는다.
- `--navigation`의 비용·명령 오류는 경로 파일을 가리킨다. UI 패널을 합칠 때 중복 ID의 `path`는 합친 트리의 인덱스이며 `source`는 원래 패널 파일의 인덱스다. UI 입력은 `actions` 아래의 경로와 원본 배열의 위치를 함께 보존한다.
- 경로와 범위는 문서를 읽은 시점 기준이다. 실행 중인 세션의 저장 상태만으로 최초 선언 파일의 위치를 추측하지 않는다.

## 카메라 경로와 북마크 읽기

카메라 조회에는 지형 생성이나 게임 실행이 필요 없다. `inspect camera`는 시간 코드와 전체 길이, 마지막 프레임을 보여 주고 `query camera`는 카메라의 위치·주시점·시야각을 반환한다.

```sh
pass=examples/starter.world.json
everlight get camera -f "$pass" --pass-through > pass.keys.json
everlight inspect camera -f "$pass" --frame 360 --json > pass.frame.json
everlight query camera -f "$pass" --at 15s --pass-through > pass.pose.json
node -e "const a=require('node:assert/strict'),view=require('./pass.frame.json').value
  a.deepEqual([view.fps,view.lastFrame,view.timecode],[24,720,'00:15:00'])
  a.equal(view.keys,require('./pass.keys.json').length)
  a.deepEqual(view.pose,require('./pass.pose.json'))
  a.deepEqual(view.pose.eye,[-42.5,370,1160])"
```

- `--frame`은 0부터 시작한다. `--at`은 초나 기간이다. `--bookmark`는 저장한 카메라와 프레임을 함께 사용한다. 셋 중 하나만 지정하며 생략하면 첫 프레임을 읽는다. 연속 시각을 가장 가까운 프레임으로 표시하므로 마지막 프레임의 시간이 경로 끝을 넘으면 실제 끝 시각을 사용한다.
- 저장소에서 `everlight get bookmarks --world 04-stokksnes --project examples/studio --json`으로 목록을 보고 `everlight inspect bookmark still --world 04-stokksnes --project examples/studio --json`으로 복원한다. 카메라 경로의 같은 번호와 다른 시점일 수 있다. 원래 선언을 추출하려면 `export bookmark still`을 쓴다.
- `--world 01-boreal`은 프로젝트의 `worlds/01-boreal.json`을 가리킨다. 다른 경로는 `--file`로, 전체 월드 JSON이나 YAML은 `--stdin`으로 읽을 수 있다.

`run world`, `run project`, `simulate world`와 `test world|project`에도 같은 선택자를 쓸 수 있다. `run`은 실제 런타임에서 저장한 시점을 복원하고, `simulate`는 그 시각의 게임과 카메라를 계산한다. `test`는 그 시각까지 재생을 검증한다. `--against`를 쓸 때는 목표에서 시각을 읽으므로 시점을 따로 지정할 수 없다.

```sh
pass=examples/starter.world.json
everlight run world -f "$pass" --frame 360 --json > pass.run.json
everlight simulate world -f "$pass" --at 15s --json > pass.sim.json
node -e "const a=require('node:assert/strict'), live=require('./pass.run.json').value,
  sample=require('./pass.sim.json').value
  a.equal(live.frame.t,15)
  a.deepEqual(live.frame.pose,sample.frame.pose)"
```

선택자를 생략한 `run`과 `test`는 월드의 마지막 시각을 쓴다. `simulate`는 별도 재생 입력의 마지막 시각 또는 0초를 쓴다. 예를 들어 24fps의 132번 프레임은 5.5초다.

### 북마크 작성과 월드 합성

`create bookmark`는 코어가 현재 월드에서 수용할 수 있는 북마크 선언을 한 개 만든다. `compose bookmark`는 `--with`로 받은 선언 하나나 배열을 순서대로 덧붙여 확인한 월드를 반환한다. 두 명령 모두 입력 파일을 그대로 둔다.

```sh
pass=examples/starter.world.json
everlight query camera -f "$pass" --at 15s --pass-through |
  everlight create bookmark ridge -f "$pass" --label '고갯마루' --frame 72 --pose - --pass-through |
  everlight compose bookmark -f "$pass" --with - --pass-through > ridge.world.json
everlight inspect bookmark ridge -f ridge.world.json --json > ridge.view.json
node -e "const a=require('node:assert/strict'),r=require('./ridge.view.json').value
  a.equal(r.time,3)
  a.equal(r.bookmark.label,'고갯마루')
  a.deepEqual(r.pose.eye,[-42.5,370,1160])"
```

- `--pose`를 생략하면 경로의 해당 시점을 쓴다. `--at`의 위치는 연속 시각에서 계산하고 저장 프레임은 가장 가까운 정수로 표시한다. `--bookmark`로 기존 시점을 복원해 새 이름을 붙일 수도 있다.
- `--label`의 기본값은 ID다. `--reference`는 선언에 함께 보존할 참조 ID다. `--pose`에는 `query camera`가 내보낸 위치·주시점·시야각을 넣는다.
- 구조물과 같은 ID, 중복된 북마크, 월드 끝을 넘는 프레임은 엔진이 거부한다. 가져올 배열이 비었으면 원래 월드를 반환한다. `get bookmarks --pass-through`와 함께 다른 월드의 시점을 옮길 수 있다.

### 카메라 경로 바꾸기

`compose camera`는 변경이 반영된 전체 월드를 반환한다. `--pose`에는 `query camera`의 출력이나 같은 형식의 자세를 전달한다. 다음은 처음 시점을 15초 지점에도 넣는 예다.

```sh
pass=examples/starter.world.json
everlight query camera -f "$pass" --frame 0 --pass-through |
  everlight compose camera -f "$pass" --pose - --at 15s --pass-through > pass.loop.json
everlight get camera -f pass.loop.json --pass-through > pass.loop.keys.json
node -e "const a=require('node:assert/strict'),keys=require('./pass.loop.keys.json')
  a.deepEqual(keys.map(k=>k.at),[0,15,30])
  a.deepEqual(keys[1],{...keys[0],at:15})"
```

- `--pose`에는 `--frame`이나 `--at`이 필요하다. Studio와 같은 `setKey`가 가장 가까운 프레임을 찾고 반 프레임보다 가까운 키는 원래 시각을 유지하며 교체한다. 키 64개를 채웠을 때도 기존 키는 수정할 수 있다.
- `--bookmark ridge`만 지정하면 저장한 시점과 프레임으로 키를 만든다. 경로에 있는 키만 바꾸며 북마크는 그대로다.
- `--with pass.loop.keys.json`으로 전체 경로를 교체할 수 있다. 새 경로가 짧아져 원래 월드의 북마크를 읽을 수 없으면 오류가 그 북마크를 가리킨다. 합성 입력 파일은 덮어쓰지 않는다.

### 경로 편집을 검토하고 적용하기

대상 월드를 직접 수정하려면 `plan camera`로 기준 버전과 각 시각의 변경 전후를 확인한다. `--pass-through`는 대상, 기준 버전, 완성된 경로를 담은 `camera-edit`를 반환한다. 계획에 사용한 자세 파일이 나중에 바뀌어도 이 경로가 적용된다. 예제는 월드 **사본**만 편집한다.

```sh
cp examples/starter.world.json take.world.json
everlight query camera -f take.world.json --at 0s --pass-through |
  everlight plan camera -f take.world.json --frame 240 --pose - --pass-through > take.edit.json
everlight diff camera-edit -f take.edit.json --json > take.diff.json
everlight apply camera-edit -f take.edit.json --dry-run --read-only --json > take.dry.json
node -e "const a=require('node:assert/strict'),p=require('./take.diff.json').value
  a.deepEqual(p,require('./take.dry.json').value)
  a.equal(p.changes[0].at,10)
  a.equal(p.changes[0].before,null)
  a.equal(require('./take.world.json').camera.length,2)"
everlight apply camera-edit -f take.edit.json --json > take.applied.json
node -e "const a=require('node:assert/strict'),p=require('./take.applied.json').value
  a.equal(p.applied,true)
  a.equal(require('./take.world.json').camera.length,3)
  console.log(JSON.stringify(p.undo))" |
  everlight apply camera-edit --stdin --json > take.undone.json
node -e "require('node:assert/strict').deepEqual(
  require('./take.world.json'),require('./examples/starter.world.json'))"
```

`diff camera`, `plan camera`, `set camera`와 `apply camera`의 입력 방식은 `compose camera`와 같다. 변경 대상은 `-f` 또는 `--world`로 지정한 일반 파일이다. `set`과 `apply`의 실제 쓰기에는 `--expected-revision`이 필요하며, `apply camera-edit`는 계획에 기록된 버전도 확인한다. 다른 곳이 바뀌었으면 `revision.conflict`로 거부한다.

키 수가 같으면 바뀐 숫자의 원문만 교체한다. 추가·삭제로 키 수가 달라지면 `camera` 목록을 다시 쓰므로 그 안의 주석과 표기가 달라질 수 있다. 나머지 바이트는 유지한다. `undo`는 직전의 경로 값을 복원한다. 차이가 없으면 파일 교체와 `undo`가 모두 생략된다.

## Boreal 변경안 확정하기

```sh
cp examples/studio/worlds/01-boreal.json boreal.json
everlight diff feature east-guard height 510m -f boreal.json
everlight plan -f examples/boreal.edit.yaml --pass-through > spire.plan.json
everlight apply -f spire.plan.json --dry-run --read-only --json
everlight apply -f spire.plan.json --json
everlight inspect feature east-guard -f boreal.json --json
everlight inspect feature west-guard -f boreal.json --json
```

동쪽은 510 m, 서쪽은 470 m다. `apply`를 같은 변경안으로 반복하면 `revision.conflict`다. 새 계획을 받아 바뀐 부분을 다시 검토한다. `--world 01-boreal`은 프로젝트의 `worlds/01-boreal.json`을 가리킨다. `-f boreal.json`과는 다른 파일이다. `set feature`로 바로 수정할 때도 `--expected-revision`이 필요하다. 길이는 `m`, 각도는 `deg`, 구획·구간 수는 단위 없는 정수를 사용한다.

### 여러 속성을 함께 바꾸고 되돌리기

```sh
everlight plan feature east-guard height 550m -f boreal.json --pass-through > east.json
everlight plan feature corona yaw -21deg -f boreal.json --pass-through |
  everlight compose world-edit -f east.json --with - --pass-through > pair.json
everlight diff -f pair.json
everlight apply -f pair.json --json > changed.json
node -p "JSON.stringify(require('./changed.json').value.undo)" |
  everlight apply --stdin --json > restored.json
everlight inspect feature east-guard -f boreal.json --json
```

`compose world-edit`는 두 변경안을 입력 순서대로 합치고 현재 버전을 고정한다. 같은 월드만 지정할 수 있고 기준 버전이 충돌하거나 같은 속성이 두 번 나오면 실패한다. 합성 결과를 다음 합성에 다시 사용할 수 있다. 한 번에 최대 256개 속성을 검증하고 한 파일에 저장한다.

예제는 동쪽 첨탑을 550 m로 바꾸고 고리의 방향도 수정한 뒤 두 속성을 원래 값으로 돌린다. 마지막 조회는 다시 510 m다. `value.undo`는 직전 변경 결과의 버전에서만 적용된다. 되돌린 결과의 `undo`는 다시 실행할 때 쓴다. 값이 그대로인 속성은 생략하며 변경이 하나도 없으면 `undo`가 없다. 원본의 들여쓰기와 주석을 복구하지는 않는다.

## 세션과 이벤트

세션은 명시적으로 요청한 시점까지만 진행한다. 새 세션의 기본 시각은 0초다. `step`의 시각은 누적된 절대 시각이다. 결과의 `revision`을 다음 변경의 기준으로 쓴다.

`inspect session summit --json`의 `value`에는 서로 다른 세 번호가 있다.

- `revision`은 세션 파일 전체에 대한 값이다. 파일을 바꿀 때 `--expected-revision`에 넣는다.
- `generation`은 세션의 게시 순서다. 시간만 진행해도 바뀔 수 있다.
- `structureRevision`은 복원한 시뮬레이션의 구조 버전이다. 구조 변경 목록에 `{"kind":"atRevision","revision":1}`을 넣을 때 현재 숫자를 사용한다. 조건을 만족하지 않으면 `ecs.staleRevision`으로 거절한다. `plan changes`가 돌려주는 후보의 버전은 적용 전까지 사용할 수 없다.

한 목록에서 `requireLink`로 기존 소유권을 확인하고 관계 변경과 `batch` 입력을 함께 제시할 수 있다. 마지막 입력이나 제약이 실패하면 세션 파일, 이벤트 이력, 대기 작업이 함께 보존된다. `watch events`에는 입력으로 발생한 출력과 효과가 기록된다. 조건 검사는 엔티티의 변경 이벤트를 만들지 않는다.

```sh
everlight create session summit -f "$game" --replay "$inputs" --at 5s --json > first.json
everlight get sessions
everlight export snapshot --session summit --pass-through > five.json
revision=$(node -p "require('./first.json').value.revision")
everlight step session summit --at 5.5s --expected-revision "$revision" --json > second.json
everlight inspect entity Scout --session summit --trace
everlight watch events --session summit --filter 'output.*' --format ndjson
everlight validate snapshot -f five.json --pass-through | everlight import session rescue --stdin
everlight plan changes --session summit -f examples/party.changes.yaml
revision=$(node -p "require('./second.json').value.revision")
everlight rollback session summit -f five.json --expected-revision "$revision"
```

- `send event shelter --entity Scout --session summit`과 `apply changes --session summit -f examples/party.changes.yaml`도 현재 버전이 필요하다. `--dry-run`은 게시하지 않는다.
- `.everlight.session.summit.json`은 체크포인트와 세대, 최근 512건의 이벤트를 함께 보관한다. `import session`은 게임 스냅샷을 새 이름으로 복원한다. 원래 세션의 달력, 도메인 부가 선언과 이력은 옮기지 않는다.
- `watch events --json`에서 받은 `value.cursor`를 다음 `--after`에 넣는다. NDJSON은 마지막으로 처리한 행의 `sequence`를 쓴다. 순번은 게임 시간을 되돌려도 증가한다. `cursor.expired`가 나오면 현재 상태를 다시 읽고 보존된 범위에서 시작한다.
- `--follow`의 제한 시간에는 첫 파일 읽기도 포함된다. `task.timeout`이 발생하면 `observed.cursor`는 확인을 마친 마지막 순번이다. 필터에 맞는 이벤트가 없어도 커서가 진행할 수 있다. 첫 읽기를 끝내지 못했다면 지정한 `--after` 값이 남고, 생략했다면 0이다.
- `--follow --limit 1 --timeout 5000`을 붙이면 다음 일치 이벤트까지 최대 5초간 기다린다. 대기 중 취소는 Ctrl+C다. 다른 프로세스도 같은 로컬 프로젝트를 지정해야 한다.
- 실패의 `error.context.committed`는 엔진 내부에서 해당 입력이 남긴 효과다. `observed.applied`는 파일 저장 여부다. 일부 효과가 있던 실패도 파일 세션에는 게시하지 않는다.

### 아이템의 현재 소유자를 확인한 다음 이전하기

`Owns`의 역방향 이름은 `owner`다. `--from Sword --to A`는 이번 변경 직전에 검의 소유자가 A였는지 검사한다. 확인과 이전을 하나의 목록으로 적용하므로 소유자나 구조 버전이 바뀌면 목록 전체가 거절된다.

`create relation-type`의 `--from`과 `--to`에는 양 끝에 필요한 컴포넌트 목록을 JSON으로 준다. 이 예제의 빈 목록은 필요한 컴포넌트가 없다는 뜻이다. `--incoming '{"max":1}'`, `--fields`, `--unique`, `--constraints`로 수량과 필드 규칙도 선언한다. `create relation`의 `--to`는 대상 엔티티 ID다.

`get relation-types`는 타입 목록을 보여 준다. `get relations`는 정방향 이름과 양 끝점, 기본값을 반영한 필드, 선언 경로를 보여 준다. `--from`·`--to`·`--relation`으로 좁힐 수 있다. `export relation`은 선언에서 생략한 필드를 그대로 생략한다. 역방향 이름으로 이웃을 찾으려면 아래의 `get entities`를 사용한다.

```sh
everlight create relation-type Owns --from '[]' --to '[]' --inverse owner --owned \
  --fields '{"slot":{"type":"integer","min":1,"max":4,"default":1}}' --pass-through > owns.type.json
everlight create relation Owns --to Sword --pass-through > holds.sword.json
everlight create entity A --pass-through |
  everlight compose entity A --stdin --with holds.sword.json --pass-through > bag-a.json
everlight create entity B --pass-through > bag-b.json
everlight create entity Sword --pass-through > sword.json
everlight create game -f owns.type.json --pass-through |
  everlight compose game --stdin --with sword.json --pass-through |
  everlight compose game --stdin --with bag-a.json --pass-through |
  everlight compose game --stdin --with bag-b.json --pass-through > custody.json
everlight export relation-type Owns -f custody.json --pass-through > declared.owns.json
everlight export relation Owns --from A --to Sword -f custody.json --pass-through > placed.owns.json
node -e "const a=require('node:assert/strict')
  a.deepEqual(require('./declared.owns.json'),require('./owns.type.json'))
  a.deepEqual(require('./placed.owns.json'),require('./holds.sword.json'))"
everlight create session custody -f custody.json --json > custody.start.json
version=$(node -p "require('./custody.start.json').value.structureRevision")
revision=$(node -p "require('./custody.start.json').value.revision")
everlight create change --require-link owner --from Sword --to A \
  --at-revision "$version" --pass-through > owner.guard.json
everlight disconnect relation Owns --from A --to Sword --pass-through > release.json
everlight connect relation Owns --from B --to Sword --pass-through > acquire.json
everlight patch relation Owns --from B --to Sword --fields '{"slot":3}' --pass-through > slot.json
everlight compose changes -f owner.guard.json --with release.json --pass-through |
  everlight compose changes --stdin --with acquire.json --pass-through |
  everlight compose changes --stdin --with slot.json --pass-through > move-sword.json
everlight plan changes --session custody -f move-sword.json --read-only --json > custody.plan.json
everlight apply changes --session custody -f move-sword.json --expected-revision "$revision" --json > custody.move.json
everlight get relations --session custody --to Sword --json > custody.links.json
everlight get entities --session custody --related-to Sword --relation owner --json > custody.owner.json
node -e "const a=require('node:assert/strict')
  a.deepEqual(require('./custody.owner.json').value.items.map(x=>x.id),['B'])
  a.deepEqual(require('./custody.move.json').value,{...require('./custody.plan.json').value,applied:true})
  a.deepEqual(require('./custody.links.json').value.items.map(x=>[x.from,x.relation,x.to,x.fields.slot]),[['B','Owns','Sword',3]])"
```

`connect relation`, `disconnect relation`, `patch relation`은 세션에 적용할 변경 목록을 만든다. `patch`에는 수정할 필드만 넣는다. `disconnect`에서 대상이 하나라면 `--to`를 생략할 수 있다. `--if-present`는 연결이 없어도 통과하지만 후보가 여럿이면 `ecs.ambiguous`로 거절된다. `plan changes`로 적용 결과를 미리 확인하고 `apply changes`로 확정한다.

`--require-link Owns --from A --to Sword`로 같은 조건을 정방향으로 표현할 수 있다. 이전이 끝난 뒤 두 조건 모두 `relation.required`로 거절된다. `--at-revision`은 엔진의 구조 버전, `--expected-revision`은 세션 파일 버전이다.

### 소유자와 보관 슬롯 수를 수식으로 읽기

위의 검 이전 결과를 사용한다. `count`는 현재 엔티티의 관계를 센다. `--entity`로 출발점을 고정하면 다른 엔티티에서 평가해도 그 출발점을 쓴다. `--where`에는 정확히 일치해야 하는 관계 필드를 JSON으로 준다.

```sh
everlight create formula count Owns --entity B --where '{"slot":3}' --pass-through > occupied.formula.json
everlight query formula Sword -f custody.json --expression occupied.formula.json --emit value --json > before-count.json
everlight query formula Sword --session custody --expression occupied.formula.json --emit value --json > after-count.json
everlight create formula count owner --pass-through |
  everlight query formula Sword --session custody --expression - --emit value --json > owner-count.json
node -e "const a=require('node:assert/strict')
  a.deepEqual(['before','after','owner'].map(key=>require('./'+key+'-count.json').value),[0,1,1])"
```

`create component usedSlots --expression occupied.formula.json`처럼 계산 컴포넌트로 만들 수도 있다. 게임에 등록하지 않은 관계 이름이나 출발점은 연결할 때 `query.reference`로, 알려지지 않은 관계 필드는 `query.field`로 거절된다.

### 두 창고 사이에서 재고를 한 번에 옮기기

A의 재고는 6개, B의 재고는 9개다. 두 창고의 상한은 각 10개다. `debit`과 `credit`을 같은 묶음으로 보낸다. A에서 4개를 뺄 수 있어도 B가 4개를 받을 수 없으면 두 값과 예약 알림이 모두 그대로여야 한다.

```sh
node "$cliExamples/stockroom.mjs" > stockroom.game.json
everlight create session warehouse -f stockroom.game.json --json > stockroom.start.json
revision=$(node -p "require('./stockroom.start.json').value.revision")
layout=$(node -p "require('./stockroom.start.json').value.structureRevision")
stock_move() {
  local body
  body=$(printf '{"amount":%s}' "$1")
  everlight create message --event credit --entity B --value "$body" --pass-through > stock.credit.json
  everlight create batch --event debit --entity A --value "$body" --pass-through |
    everlight compose batch --stdin --with stock.credit.json --pass-through |
    everlight create change --at-revision "$layout" --stdin --pass-through
}
stock_move 4 > too-many.json
if everlight apply changes --session warehouse -f too-many.json \
    --expected-revision "$revision" --json > denied-move.json; then
  exit 1
fi
everlight inspect session warehouse --json > stockroom.unchanged.json
stock_move 1 > move-one.json
everlight apply changes --session warehouse -f move-one.json \
  --expected-revision "$revision" --json > stockroom.moved.json
next=$(node -p "require('./stockroom.moved.json').value.revision")
everlight step session warehouse --at 1s --expected-revision "$next" --json > stockroom.later.json
everlight watch events --session warehouse --filter 'output.*' --json > stockroom.events.json
node -e "const a=require('node:assert/strict')
  const start=require('./stockroom.start.json').value, same=require('./stockroom.unchanged.json').value
  const denied=require('./denied-move.json')
  a.equal(denied.error.code,'field.range')
  a.deepEqual(denied.locations[0].source,['checkpoint','game','types','Units'])
  a.equal(same.revision,start.revision)
  a.equal(same.state.waiting,0)
  a.deepEqual(same.state.values,{'A.Units':6,'B.Units':9})
  const moved=require('./stockroom.moved.json').value
  a.deepEqual(moved.state.values,{'A.Units':5,'B.Units':10})
  a.equal(moved.state.waiting,1)
  a.equal(require('./stockroom.later.json').value.state.waiting,0)
  a.deepEqual(require('./stockroom.events.json').value.events.map(e=>[e.data.name,e.data.value]),
    [['Debited',1],['Received',1]])"
```

`--at-revision`은 변경 목록 안에 구조 버전 조건을 넣는다. `--expected-revision`은 저장할 세션의 버전을 검사한다. 거절된 요청 뒤에는 같은 두 버전으로 수량을 고쳐 다시 보낼 수 있다.

실패한 요청에서 `error.path`는 코어가 반환한 경로다. 이 예제의 `locations[0]`은 저장한 세션에서 `Units`의 상한을 정의한 위치를 가리킨다. 새 엔티티의 필수 입력이 빠졌다면 코어가 제공한 생성 요청 위치도 함께 표시한다. 여러 변경이 같은 타입을 선언하면 어느 선언이 원인인지 추측하지 않는다.

### 아이템의 저장 필드를 한 번에 변경하기

`create change --store`는 실행 중인 엔티티의 문자열, 참조, 불리언, 맵, 배열 같은 저장 필드에 쓸 값을 JSON으로 받는다. 문자열 값은 `--value '"fine"'`처럼 따옴표까지 전달한다. 수치는 게임 규칙의 효과로 변경한다. 선언의 초기값은 `edit game`에서 따로 편집한다.

검에는 `Stock.labels` 맵, `Stock.modifiers` 배열과 선택적인 `Stock.note` 필드가 있다. `create map`에 키의 타입을 `--key`로 주고 값의 타입을 파일이나 표준 입력으로 준다. 키는 문자열·정수·열거형 중 하나다. `create array`는 원소 타입을 받는다. 여기서는 `--unique-by name`으로 같은 이름의 수식어가 두 번 들어가는 것을 막는다.

```sh
printf '%s\n' '{"type":"string"}' |
  everlight create map --key '{"type":"string"}' --max-length 4 --default '[]' --stdin --pass-through |
  everlight create property labels --stdin --pass-through |
  everlight create struct --stdin --pass-through > stock.base.json
printf '%s\n' '{"type":"struct","fields":{"name":{"type":"string","minLength":1},"amount":{"type":"number"}}}' |
  everlight create array --unique-by name --max-length 8 --default '[]' --stdin --pass-through |
  everlight create property modifiers --stdin --pass-through |
  everlight compose struct -f stock.base.json --with - --pass-through > stock.bonuses.json
printf '%s\n' '{"type":"string","optional":true,"nullable":true}' |
  everlight create property note --stdin --pass-through |
  everlight compose struct -f stock.bonuses.json --with - --pass-through |
  everlight create component Stock --type - --pass-through > stock-column.json
everlight create entity Sword --pass-through |
  everlight compose entity Sword --stdin --with stock-column.json --pass-through |
  everlight create game --stdin --pass-through > smithy.game.json
everlight create session smithy -f smithy.game.json --json > smithy.json
base=$(node -p "require('./smithy.json').value.revision")
layout=$(node -p "require('./smithy.json').value.structureRevision")
everlight create change --at-revision "$layout" --store Sword.Stock.labels \
  --value '[["rank","fine"],["hue","blue"]]' --pass-through > labels.changes.json
everlight create change --store Sword.Stock.modifiers \
  --value '[{"name":"wind","amount":5},{"name":"armor","amount":8}]' --pass-through |
  everlight compose changes -f labels.changes.json --with - --pass-through > modifiers.changes.json
everlight create change --store Sword.Stock.note --value null --pass-through |
  everlight compose changes -f modifiers.changes.json --with - --pass-through > sword.changes.json
everlight plan changes --session smithy -f sword.changes.json --read-only --json > smithy-preview.json
everlight apply changes --session smithy -f sword.changes.json \
  --expected-revision "$base" --json > smithy-applied.json
everlight inspect entity Sword --session smithy --json > sword.json
node -e "const a=require('node:assert/strict'), v=require('./sword.json').value.status.values
a.deepEqual(require('./smithy-applied.json').value,{...require('./smithy-preview.json').value,applied:true})
a.deepEqual(v['Stock.labels'],[['hue','blue'],['rank','fine']])
a.deepEqual(v['Stock.modifiers'].map(m=>m.name),['wind','armor'])
a.equal(v['Stock.note'],null)"
```

맵의 값은 키와 값을 짝지은 배열로 입력한다. 코어는 키 타입을 유지하고 키에 따라 맵을 정렬한다. 일반 배열의 수식어 순서는 입력과 같다. `--unique-values`를 맵에 지정하면 값의 중복도 거절한다.

`create changes -f`에는 기존 변경 한 건 또는 목록을 넣어도 된다. `--at-revision`은 목록 맨 앞에 구조 버전 조건을 추가한다. `compose changes`는 두 입력의 순서를 보존한다. 관계, 저장 필드와 이벤트 묶음을 함께 적용할 때도 하나라도 실패하면 전체를 게시하지 않는다. `watch events --session smithy --filter entity.store`에서 바뀐 엔티티, 컴포넌트와 필드 경로를 볼 수 있다.

### 저장된 값에서 선언 위치로 이동하기

`inspect component`는 한 컴포넌트 또는 그 안의 한 필드를 조회한다. 바로 앞 예제에서 만든 `smithy` 세션으로 변경 전후의 라벨을 비교할 수 있다.

```sh
everlight inspect component Sword.Stock.labels --session smithy --json > labels-state.json
everlight inspect component Sword.Stock --session smithy --json > stock-state.json
node -e "const a=require('node:assert/strict'), f=require('./labels-state.json').value.fields[0]
a.deepEqual(f.definition,['types','Stock','fields','labels'])
a.deepEqual(f.initial,[])
a.deepEqual(f.value,[['hue','blue'],['rank','fine']])
const all=require('./stock-state.json').value.fields
a.deepEqual(all.find(x=>x.ref.path[0]==='labels'),f)
const note=all.find(x=>x.ref.path[0]==='note')
a.equal(Object.hasOwn(note,'initial'),false)
a.equal(note.value,null)"
```

- 엔티티와 컴포넌트 뒤에는 필드 이름을 최대 32단계까지 붙일 수 있다. 각 이름은 최대 64자다. 긴 경로도 그대로 지정하면 된다.
- `definition`은 필드 정의, `placement`는 개체 배치, `inputs`는 초기값을 공급한 위치들이다. 경로는 연결된 게임 선언 기준이다. `bases`에는 해당 컴포넌트를 구성한 기반과 개체 이름이 들어 있다.
- `schema`는 값의 타입과 제약이다. 엔진이 따로 보고한 초기값은 `initial`에, 현재 읽은 값은 `value`에 담긴다. 값이 없는 키는 생략한다. 태그는 `spec`에 선언이 남고 `fields`는 빈 목록이다.
- 게임과 스냅샷은 `-f`로 열 수 있다. `--at` 또는 `--tick`을 지정하면 그 시점까지 재생한다. 열린 세션에서는 현재 시점과 파일 버전을 함께 돌려준다. `explain component`는 필드의 의존성과 쓰기 규칙을 따라간다.

### 같은 실행을 처음부터 다시 시작하기

`restart session`은 세션을 만들 때 연결한 게임, 시드와 예약 입력을 사용해 0틱에서 다시 시작한다. 시나리오의 달력과 도메인의 행동 연결도 유지한다. 시작 뒤에 보낸 입력과 구조 변경은 재적용하지 않는다. 이벤트 이력의 순번은 계속 증가하므로 이전 커서에서 `session.restarted`를 볼 수 있다.

```sh
everlight create session ascent -f "$game" --replay "$inputs" --at 5s --json > ascent.json
revision=$(node -p "require('./ascent.json').value.revision")
everlight restart session ascent --read-only --dry-run --json > from-start.json
everlight restart session ascent --expected-revision "$revision" --json > restarted.json
node -e "const a=require('node:assert/strict'), before=require('./ascent.json').value,
  preview=require('./from-start.json').value, now=require('./restarted.json').value
a.equal(before.tick,5000000)
a.equal(preview.applied,false)
a.deepEqual(now,{...preview,applied:true})
a.equal(now.tick,0)
a.equal(now.generation,before.generation+1)
a.ok(now.latest>before.latest)"
```

원본 파일을 편집해도 기존 세션과 재시작 결과는 달라지지 않는다. 편집한 선언으로 시작하려면 `create session`에 새 이름과 파일을 준다. 저장해 둔 특정 시점은 `import session`으로 새 세션에 복원하거나 호환되는 체크포인트를 `rollback session`으로 되돌린다. 가져온 세션의 시작 기준은 가져온 게임, 시드와 예약 입력이다.

### 마지막 1 µs까지 보존하기

`create session`과 `step session`에서 `--tick`은 시작점부터 센 정수 마이크로초다. `--at`과 함께 쓸 수 없다. 생성 시 둘 다 생략하면 0이고, 진행 시 하나를 지정해야 한다. 세션 결과의 `tick`과 새 `session.*` 이벤트의 `data.tick`은 체크포인트와 같은 정수다. 예전 이벤트에 없는 틱은 초에서 추정하지 않는다.

`Stopwatch`는 `start`를 받은 뒤 1,001 µs를 기다렸다가 실제 틱 차이를 출력한다. 아래 두 목표 시점은 부동소수점 초로는 같지만 두 번째 틱에만 출력이 생긴다.

```sh
everlight create session stopwatch -f examples/stopwatch.game.yaml --tick 9007112854739989 \
  --json > stopwatch.json
revision=$(node -p "require('./stopwatch.json').value.revision")
everlight send event start --session stopwatch --expected-revision "$revision" --json > started.json
revision=$(node -p "require('./started.json').value.revision")
everlight step session stopwatch --tick 9007112854740989 --expected-revision "$revision" \
  --json > before.json
revision=$(node -p "require('./before.json').value.revision")
everlight step session stopwatch --tick 9007112854740990 --expected-revision "$revision" \
  --json > due.json
cursor=$(node -p "require('./before.json').value.latest")
everlight watch events --session stopwatch --after "$cursor" --filter output.elapsed --json > elapsed.json
node -e "const a=require('node:assert/strict'), before=require('./before.json').value, due=require('./due.json').value
  a.equal(before.state.time,due.state.time)
  a.equal(due.tick-before.tick,1)
  a.deepEqual(require('./elapsed.json').value.events.map(e=>e.data.value),[1001])"
```

### 입력 이벤트와 값의 범위 확인하기

`get events`는 현재 게임에서 보낼 수 있는 입력 이벤트를 나열한다. `watch events`는 세션에서 이미 발생한 알림을 읽는다. 파일과 세션 중 하나를 선택한다. `--entity West`를 덧붙이면 서쪽 부두에 연결된 규칙만 표시한다. 조회는 이벤트를 보내거나 시간을 진행하지 않는다.

```sh
cargo=examples/cargo.game.yaml
everlight get events -f "$cargo" --json
everlight describe event receive -f "$cargo" --entity West --emit schema --pass-through > receive.schema.json
everlight create session freight -f "$cargo" --json > ready.json
everlight describe event receive --session freight --json
revision=$(node -p "require('./ready.json').value.revision")
everlight send event receive --entity West --session freight --value '{"crates":3,"kg":2.5}' \
  --expected-revision "$revision" --json > waiting.json
revision=$(node -p "require('./waiting.json').value.revision")
everlight step session freight --at 1s --expected-revision "$revision" --json > unloaded.json
everlight watch events --session freight --filter output.weighed --format ndjson
node -e "const a=require('node:assert/strict'), s=require('./receive.schema.json'), w=require('./waiting.json').value.state, v=require('./unloaded.json').value.state.values
  a.deepEqual(s.required,['crates','kg'])
  a.deepEqual([w.values['West.stock'],w.waiting,v['West.loaded'],v['East.loaded']],[3,1,7.5,0])"
```

`describe event`의 `handlers`는 연결된 규칙과 엔티티, `fields`는 각 입력 항목의 이름과 수치 제약이다. `valueRequired`와 `valueSchema`는 `--value`에 필요한 JSON을 설명한다. `--emit schema`는 값의 JSON Schema만 돌려준다. `receive`에는 1~24의 정수 `crates`와 0.25~40 사이 무게 `kg`가 모두 필요하다. `adjust`는 숫자 하나를 받고 생략하면 1을 쓴다.

상자 수는 즉시 증가한다. 별도 프로세스가 1초로 진행할 때 같은 입력에서 상자당 무게를 읽어 7.5kg을 더한다. `input.field`가 발생하면 `error.path`로 필드를 찾는다. 거부된 입력은 파일에 반영되지 않는다. `replay streaming`의 `send` 단계도 같은 값 형식을 사용한다.

### 한 창고에만 화물 접수하기

두 창고가 같은 규칙을 쓰더라도 `--target required`로 수신자를 필수로 지정할 수 있다. 아래 명령은 기존 규칙에서 화물 필드와 효과를 가져와 두 창고에 새 규칙을 연결한다.

```sh
depots=examples/cargo.game.yaml
everlight export rule 'Loading/West#0' -f "$depots" --emit effects --pass-through > load.effects.json
everlight export rule 'Loading/West#0' -f "$depots" --emit trigger --pass-through |
  everlight compose trigger --stdin --target required --pass-through |
  everlight create rule accept --stdin --effects load.effects.json --pass-through |
  everlight create system Dispatch --stdin --query '["stock","loaded"]' --pass-through > dispatch.system.json
everlight export entity East -f "$depots" --pass-through > east.depot.json
everlight export entity West -f "$depots" --pass-through |
  everlight compose game --stdin --with east.depot.json --pass-through |
  everlight compose game --stdin --with dispatch.system.json --pass-through > depots.game.json
everlight describe event receive -f depots.game.json --json > depots.receive.json
everlight create replay --game depots.game.json --event receive --entity East --at 0s \
  --value '{"crates":3,"kg":2.5}' --pass-through |
  everlight simulate game -f depots.game.json --replay - --at 1s --json > depots.frame.json
node -e "const a=require('node:assert/strict'), v=require('./depots.frame.json').value.state.values
  a.equal(require('./depots.receive.json').value.target,'required')
  a.deepEqual([v['West.loaded'],v['East.loaded']],[0,7.5])"
```

새로 선언할 때는 `create trigger event receive --target required`를 쓴다. `compose trigger --with`로 필드를 추가해도 수신 조건은 유지된다. `get events`와 `describe event`에 `target`이 `required`로 표시되면 `send event`와 `create replay`에 `--entity East`처럼 실제 수신자를 지정한다. 생략하면 코어가 `input.targetRequired`로 거부한다. `describe event --entity East`는 조회 범위만 좁히므로 전송할 때도 수신자를 적어야 한다.

### 전송 메시지 하나의 스키마 받기

`get schema event-message`는 어떤 게임에도 쓸 수 있는 묶음 항목의 기본 형식이다. `describe event receive --emit message-schema`는 현재 게임이나 세션에서 허용되는 이벤트 이름, 수신자 목록과 값의 범위를 한 번에 내보낸다. `--entity West`로 조회한 규격은 West만 허용한다. 이때 `entity`를 빠뜨린 전체 전송도 거부한다.

```sh
freightGame=examples/cargo.game.yaml
everlight describe event receive -f "$freightGame" --entity West --emit message-schema \
  --pass-through > west.receive.schema.json
everlight create batch --game "$freightGame" --event receive --entity West \
  --value '{"crates":3,"kg":2.5}' --pass-through > west.batch.json
node -e "const a=require('node:assert/strict'), s=require('./west.receive.schema.json'),
  item=require('./west.batch.json').items[0], p=s.properties
  a.equal(item.event,p.event.const)
  a.deepEqual(p.entity.enum,[item.entity])
  a.ok(s.required.includes('entity'))
  a.deepEqual(p.value.required,['crates','kg'])"
```

`--emit schema`는 예전과 같이 `value`만 설명한다. `--emit message-schema`의 대상은 `batch.items`의 한 항목이므로 시각 `at`은 넣지 않는다. 패키지나 게임이 바뀌면 스키마를 다시 받아야 한다. 메시지 형식이 맞아도 전송 시점의 잔액이나 재사용 대기 시간에 따라 실행이 거부될 수 있다.

### 세션에 묶음을 한 번에 반영하기

앞에서 만든 `cargo.batch.json`의 두 입력을 새 세션에 보낸다. 먼저 미리보기에서 내용을 확인한 뒤 처음 읽은 버전으로 저장한다.

```sh
everlight create session pier -f "$cargo" --at 500ms --json > pier.json
revision=$(node -p "require('./pier.json').value.revision")
everlight send batch --session pier -f cargo.batch.json --expected-revision "$revision" \
  --dry-run --read-only --json > pier.preview.json
everlight send batch --session pier -f cargo.batch.json --expected-revision "$revision" \
  --json > pier.sent.json
everlight watch events --session pier --filter session.batched --format ndjson
node -e "const a=require('node:assert/strict'), p=require('./pier.preview.json').value, r=require('./pier.sent.json').value
  a.deepEqual(r,{...p,applied:true})
  a.deepEqual([r.generation,r.state.time,r.delivery.items.length],[2,0.5,2])"
```

`send batch`는 세션의 현재 시각에서 순서대로 실행한다. 모두 성공해야 체크포인트와 기록을 한 번에 저장하고 `session.batched`에 처리 건수를 남긴다. 빈 묶음은 새 버전을 만들지 않는다. 세션은 자동으로 선택하지 않는다.

오류가 나면 `observed.applied`가 `false`이고 파일에는 앞서 성공한 입력도 반영되지 않는다. `--on-error continue`로 살펴본 뒷부분도 같다. `observed.pending`은 임시 실행기에 남은 입력이다. 원래 세션에 다시 시도할 때는 전체 묶음을 고쳐서 보낸다. 일부만 보내고 이어서 살펴보려면 [`simulate batch`와 `resume batch`](#묶음-일부를-보내고-이어서-실행하기)를 쓴다.

### 엔티티 변경 구독하기

```sh
everlight watch entity Scout --session summit --filter 'output.*' --format ndjson
everlight watch entity Scout --session summit --filter 'output.*' --emit-command > events.command.json
everlight --request events.command.json --format ndjson
everlight inspect session rescue --json > before-party.json
base=$(node -p "require('./before-party.json').value.revision")
cursor=$(node -p "require('./before-party.json').value.latest")
everlight apply changes --session rescue -f examples/party.changes.yaml --expected-revision "$base"
everlight watch entities --session rescue --after "$cursor" --filter 'entity.*'
everlight watch entity Guide --session rescue --after "$cursor" --format ndjson
```

`watch entity`는 동일한 세션 이력에서 값과 효과의 대상, 출력과 행동의 주체, 구조 편집의 소유자를 기준으로 고른다. 이름은 정확히 일치해야 한다. `Guide`가 나중에 등장하거나 이미 사라진 경우에도 같은 이름의 이력을 받을 수 있다. 이름을 생략하면 모든 엔티티를 본다.

- `entity.spawn`, `entity.despawn`, `entity.attach`, `entity.detach`, `entity.connect`, `entity.disconnect`는 확정된 변경 묶음의 연산이다. 공통 `generation`과 0부터 시작하는 `data.index`로 묶음과 순서를 식별한다. 연결은 관계를 소유한 엔티티에 기록한다. 각 연산의 중간 상태를 별도로 확정하지 않는다.
- `--after`, `--limit`, `--follow`와 취소는 `watch events`와 같다. 일치하지 않은 행도 읽은 커서에 반영하므로 순번에 빈 구간이 생길 수 있다. 이력에 보존된 변경만 전달한다. 롤백 알림과 오류를 포함한 전체 경과는 `watch events`에서 확인한다.

### 다른 프로젝트로 옮길 저장 파일 만들기

```sh
policy=examples/expedition.persistence.yaml
everlight validate persistence -f "$policy"
everlight create save night -f "$policy" --session summit --pass-through > night.json
everlight inspect save -f night.json --at 5.5s --trace --json
everlight validate save -f night.json --pass-through | everlight import session morning --stdin
everlight inspect entity Scout --session morning
```

`create save`는 지정한 세션에서 이동 가능한 저장 선언 하나를 만든다. 예제에서는 리디렉션으로 새 파일에 보관한다. 게임 ID와 슬롯 이름, 게임 데이터 버전, 저장 번호 1과 엔진 체크포인트가 포함된다. `inspect save`는 사본을 진행하므로 이 예제의 조회 시점은 5.5초이고 가져온 세션은 5초에서 시작한다. 이전 출력은 재발행하지 않는다. `import session`은 신뢰할 수 있는 저장 파일이나 스냅샷을 새 이름에 복원한다. 저장 파일에는 공개하지 않은 상태도 있다.

`validate persistence`는 호스트에 등록한 변환만 허용한다. 기본 CLI는 외부 변환 코드를 로드하지 않는다. `validate save`는 체크포인트 내부 참조를 복원해 확인한다. 특정 게임의 최신 버전으로 바꾸는 단계는 포함하지 않는다. 저장 시점보다 앞선 시각을 지정하면 `runtime.time`이 발생한다. 예를 들어 손상된 저장 파일의 `error.path`가 `["cursor"]`이면 `locations[].source`에서 실제 파일 경로 `["snapshot","cursor"]`를 찾는다. 바깥쪽의 저장 번호 오류는 `["revision"]`에 표시된다.

### 자동 저장 시점 확인하기

```sh
triggers=examples/expedition.autosave.yaml
times='["5s","5.25s","5.5s","6s","6s","7s"]'
everlight simulate persistence dusk -f "$triggers" --session summit --steps "$times" --json
everlight simulate persistence dusk -f "$triggers" --session summit --steps "$times" --pass-through |
  everlight inspect save --stdin
everlight simulate persistence dusk -f "$triggers" --session summit --at 7s
```

엔진이 `saveOnChange`를 세션 사본에 연결한다. 시각마다 변경을 처리한 뒤 메모리 저장이 끝나기를 기다린다. 원본 세션과 프로젝트 슬롯은 바뀌지 않는다.

- 위의 시각 목록에서 보온 효과가 만료된 5.5초와 체온이 떨어진 6초에 저장한다. 번호는 0, 0, 1, 2, 2, 2다. 마지막 저장 시각 `savedAt`은 6초, 실행 종료 시각 `state.time`은 7초다.
- 7초까지 한 번에 진행하면 엔진이 한 묶음의 변경을 7초에 한 번 저장한다. `--at` 또는 최대 256개 시각이 담긴 `--steps` 중 하나를 사용한다.
- 저장이 없으면 번호는 0이고 `savedAt`은 `null`이다. `--pass-through`는 마지막으로 저장된 선언만 전달하며 저장이 없으면 `save.missing`으로 실패한다. 실제 슬롯은 다음 명령으로 별도 저장한다.

### 저장 슬롯 갱신하기

```sh
everlight save slot ridge -f "$policy" --session summit --dry-run --read-only
everlight save slot ridge -f "$policy" --session summit --json > saved.json
everlight get slots -f "$policy"
everlight inspect slot ridge -f "$policy" --at 5.5s --trace
number=$(node -p "require('./saved.json').value.revision")
origin=$(node -p "require('./saved.json').value.source.revision")
everlight save slot ridge -f "$policy" --session summit --expected-revision "$number" --session-revision "$origin"
everlight export slot ridge -f "$policy" --pass-through | everlight import session outpost --stdin
```

`save slot`은 프로젝트에 `.everlight.save.<게임 ID>.<슬롯>.json`을 쓴다. 정책 ID는 사용자가 선택한다. 정책에 게임 선언의 지문이 없으므로 호스트가 게임과 정책의 대응을 확인한다. 파일 시스템이 대소문자를 구별하지 않으면 대소문자만 다른 ID는 함께 저장할 수 없다.

- 첫 저장은 `--expected-revision`을 생략하거나 0을 준다. 다음에는 **대상 슬롯의 정수 저장 번호**가 필요하다. 충돌 시 새 버전을 검토한 뒤 다시 요청한다. 자동 재시도는 없다.
- `--session-revision`은 캡처할 원본 세션의 버전이다. 지정하지 않으면 읽어 온 세션을 사용한다. 저장된 사본의 출처는 응답의 `source`에서 확인한다. 두 파일을 함께 잠그지 않는다.
- `get slots`는 이름만 열거한다. `inspect slot`과 `export slot`은 정책에 등록된 변환을 메모리에서만 적용한다. 높은 게임 버전이나 변환이 누락된 이전 버전은 거부한다. 변환 결과를 보관하려면 새 세션으로 가져온 뒤 슬롯의 기존 번호를 지정해 저장한다.

## 합성, 빌드와 목표 검사

```sh
printf '%s\n' '{"heat":75,"pace":6}' |
  everlight create entity Guide --with traveller --stdin --pass-through |
  everlight compose game -f "$game" --with - --pass-through > party.json
everlight get entities -f party.json --select heat,pace
everlight create project trip --with "$game" --replay "$inputs"
everlight inspect project -f trip.project.json
everlight build -f trip.project.json --output peak.json
everlight run world -f peak.json --at 5.5s --json
everlight test world -f peak.json --json
everlight solve intent -f works/scout.intent.yaml --pass-through |
  everlight replay scenario --stdin --at 8s
```

`create project`는 월드 기초 선언과 순서가 있는 조각을 CLI 전용 파일에 넣는다. 기본 월드는 [starter.world.json](../examples/starter.world.json)이다. `compose project --with`로 추가할 때는 프로젝트의 현재 버전이 필요하다. `build`로 만든 파일은 엔진 월드다. 기존 출력 파일을 갱신할 때는 **출력 월드**의 버전을 지정한다. 외부 표고 데이터는 `--relief`로 디렉터리를 지정하고 배포 시 별도로 제공한다. `run`은 렌더링 장치 없이 프레임과 지형 통계를 계산한다.

조각을 추가할 때 합성한 월드의 `error.path`와 원문의 `locations[].source`는 다를 수 있다. 다음 예제에서 두 번째 Scout를 만든 기능은 추가 파일의 첫 호출이다. 변경은 거부되고 기존 프로젝트의 바이트는 그대로 유지된다.

```sh
cp trip.project.json original.project.json
rev=$(everlight inspect project -f trip.project.json --json | node -p "JSON.parse(require('node:fs').readFileSync(0,'utf8')).value.revision")
if everlight compose project -f trip.project.json --with "$game" --expected-revision "$rev" \
  --json > duplicate-traveller.json
then
  exit 1
fi
cmp original.project.json trip.project.json
node -e "const a=require('node:assert/strict'), d=require('./duplicate-traveller.json').locations[0]
  a.deepEqual(d.path,['simulation','game','entities',1,'id'])
  a.deepEqual(d.source,['compose',0,'options'])
  a.equal(d.file,process.argv[1])
  a.equal(d.match,'generated')" "$game"
```

조각을 저장한 뒤 프로젝트만 검사하면 위치는 `parts` 안을 가리킨다. 새 시나리오를 붙일 때는 예약된 입력이 시간순으로 정렬되거나 카탈로그 한 행에서 여러 입력이 생길 수 있다. 코어에서 원래 입력의 행 번호를 받지 못할 때는 `match: "ancestor"`와 함께 원본 `inputs` 목록을 표시한다.

### 오류가 난 월드에서 후속 입력 확인하기

`run world`와 `run project`는 실제 런타임이 표시한 상태를 반환한다. 엔진이 소비한 입력이나 예약을 거부한 뒤 같은 시각의 다음 작업을 처리할 수 있다. 다음은 매표소가 대체 경로를 찾지 못한 직후 판매 한 건이 반영되는 예다.

```sh
printf '%s' '[{"at":1,"event":"fallback","value":1},{"at":1,"event":"sell","value":1}]' > boarding.json
everlight compose world -f examples/starter.world.json --with examples/ferry.game.yaml \
  --replay boarding.json --pass-through > pier.world.json
everlight run world -f pier.world.json --at 1s --json > pier.run.json
if everlight simulate world -f pier.world.json --at 1s --json > pier.error.json; then exit 1; fi
node -e "const a=require('node:assert/strict'), view=require('./pier.run.json').value
  const errors=view.simulation.diagnostics.entries
  a.deepEqual(errors.map(e=>[e.tick,e.handling,e.error.code]),
    [[1000000,'handled','dock.closed'],[1000000,'unhandled','route.none']])
  a.equal(view.simulation.values['Counter.stock'],4)
  a.equal(view.diagnosticLocations[1][0].file,'pier.world.json')
  a.equal(require('./pier.error.json').error.code,'route.none')"
```

`simulation.diagnostics`에는 최근 항목 `entries`, 전체 건수 `total`과 생략 건수 `omitted`가 있다. `diagnosticLocations`의 각 배열은 그 순서에 맞는 원문 위치다. `simulate world`는 검사용으로 첫 미처리 오류에서 실패하며 `--trace` 유무에 따라 성공 여부가 달라지지 않는다. 타임라인이 이전 오류를 생략했다면 별도의 비공개 시뮬레이션으로 최초 오류를 확인한다.

`test world`는 독립 재생의 일치 여부와 오류를 검사한다. `--against`를 지정하면 목표를 통과한 intent의 재생과 비교한다. `test intent -f works/scout.intent.yaml`은 원본의 3초 열 71이 목표 65와 달라 실패한다. `solve intent`는 선언된 후보에서 해를 찾아 검증한다. `--emit change --pass-through`로 받은 변경을 `plan scenario -f <시나리오> --change <변경>`으로 확인한다. `apply scenario`도 기존 시나리오의 기준 버전이 필요하다.

목표가 빗나간 지점은 원문과 관찰 결과를 함께 본다. 아래 예제는 `goals[0]`의 실제 텍스트와 3초에 기록된 열을 출력한다.

```sh
if everlight test intent -f works/scout.intent.yaml --json > missed.json
then
  exit 1
fi
node -e "const r=require('./missed.json'), p=r.locations[0], a=require('node:assert/strict')
  a.deepEqual(p.source,['goals',0])
  a.equal(r.observed.checks[0].actual,71)
  console.log(require('node:fs').readFileSync(p.file,'utf8').slice(p.start.offset,p.end.offset))
  console.log(r.observed.checks[0])"
```

`plan scenario`와 `apply scenario`는 수정한 값이 잘못됐으면 `--change` 문서의 `edits[i].to.value`를 가리킨다. 원래 옵션의 오류는 시나리오에 표시한다. 한 번에 여러 값이 실패할 수 있으므로 각 `locations` 항목의 `file`을 따로 확인한다.

## 구역을 떠났다가 돌아오기

게임마다 별도 시계를 쓰는 부두와 마을이다. 서쪽 부두에서 배를 부른 뒤 0.75초에 떠나고 동쪽 마을에서 20초를 보낸다. 돌아온 부두는 0.75초부터 이어져 부두 시각 2초에 배가 도착한다.

```sh
coast=examples/coast.streaming.yaml
everlight validate streaming -f "$coast"
everlight select chunks -f "$coast" --x -1 --z 2 --json
everlight compile streaming -f "$coast" --pass-through |
  everlight replay streaming --stdin --seed 7 --assets examples/coast.assets.yaml \
    --actions examples/coast.actions.yaml --read-only --json > visit.json
node -e "const v=require('./visit.json').value, a=require('node:assert/strict')
  a.deepEqual(v.steps[5].resumed,['west'])
  a.equal(v.steps[6].tick,750000)
  a.deepEqual(v.events.map(e=>[e.chunk,e.output.time,e.output.name]),[['west',2,'arrival']])
  a.equal(v.steps[12].value,1)"
```

- `select chunks`는 미터 단위의 x·z를 엔진에 전달해 선언 순서의 구역 ID를 받는다. 예제에서 x가 −64 이상 0 미만이면 서쪽이다. `validate streaming`과 `compile streaming`은 포함된 게임과 격자를 검사한다. 외부 게임은 ID만 확인한다.
- `--assets`의 키는 외부 게임 ID이고 값은 프로젝트 기준의 게임 파일 경로다. 해당 구역에 진입할 때만 파일을 연다. URL이나 경로를 구역 선언에 직접 넣지 않는다. 파일이 없거나 손상되면 `observed.active`와 `observed.failedStep`에서 유지된 구역과 실패한 단계 번호를 확인한다.
- `--actions`는 순서가 있는 1~1024개 입력이다. `focus`로 구역을 선택하고 `send`로 이벤트를 보내며 `step`은 명시한 구역만 절대 시각까지 진행한다. `read`로 값을 관찰하고 `query`로 활성 구역에서 컴포넌트를 모두 갖춘 엔티티를 찾는다. `suspend`는 활성 구역을 저장하고 모두 내린다.
- 이 재생의 저장소는 프로세스 안에만 있다. `events`는 단계 번호(0부터)와 구역별 출력·복구된 오류·미처리 오류를 발생 순서대로 최대 4,096개 기록한다. 생략한 건수는 `omitted`다. `get schema streaming-actions`로 입력 형식을 확인할 수 있다.

### 다른 프로세스에서 부두로 돌아오기

```sh
everlight replay streaming -f "$coast" --assets examples/coast.assets.yaml \
  --actions examples/coast.depart.yaml --seed 7 --pass-through > departure.json
everlight replay streaming -f "$coast" --assets examples/coast.assets.yaml \
  --actions examples/coast.return.yaml --saves departure.json --json > arrival.json
node -e "const a=require('node:assert/strict'), trip=require('./arrival.json').value
  a.deepEqual(require('./departure.json').map(s=>[s.slot,s.revision,s.snapshot.tick]),
    [['west',1,750000],['east',1,20000000]])
  a.deepEqual(trip.steps[0].resumed,['west'])
  a.equal(trip.steps[1].tick,750000)
  a.deepEqual(trip.events.map(e=>e.output.name),['arrival'])"
```

- `--emit saves`로 마지막 활성 구역까지 일시 중단하고 선언 순서대로 엔진의 `Save` 배열을 받는다. `--pass-through`만 지정하면 이 배열을 바로 전달한다. `--saves -`는 셸 파이프와 저장한 파이프라인 양쪽에서 받을 수 있다.
- `--saves`는 기존 저장본을 읽어 전용 메모리에 올린다. 입력 파일을 갱신하지 않는다. 새 결과는 별도 경로에 저장한다. 방문하지 않은 구역의 상태와 저장 번호는 유지된다. 새 구역에만 `--seed`를 사용한다. 외부 게임 경로와 현재 시야는 저장되지 않으므로 매번 `--assets`와 `focus`를 지정한다.
- `get schema streaming-saves`로 형식을 확인한다. 월드 ID, 구역, 중복, 저장 버전과 각 스냅샷을 검사한다. 방문할 때 연결된 게임이 저장본과 다르면 `snapshot.plan`과 함께 구역과 저장본의 위치를 제공한다. 배열 전체가 한 문서의 크기 제한을 따른다.

### 구역 경계를 넘는 첫 접촉

```sh
everlight replay streaming -f examples/pass.streaming.yaml \
  --actions examples/pass.actions.yaml --json |
  node -e "const v=JSON.parse(require('node:fs').readFileSync(0,'utf8')).value, a=require('node:assert/strict')
    a.deepEqual(v.steps[1].hit.point,[-0.25,0,3])
    a.deepEqual(v.steps[1].hit,v.steps[3].hit)
    a.deepEqual([v.steps[2].value,v.steps[4].value,v.steps[7].value],[0,2,2])"
```

구의 중심은 구역 안의 좌표다. 구를 쓸고 지나가는 `sweep`의 시작과 끝은 월드 기준 미터 좌표다. `probe`는 첫 접촉을 읽고, `act`는 다시 판정해 첫 대상에만 이벤트를 전달한다. 위 예제에서 통행 두 건을 한 번 전달하고 구역을 떠났다가 돌아와도 여전히 두 건이다.

- 빗나가면 `probe`는 `hit: null`, `act`는 `physics.miss`를 돌려준다. 먼저 닿을 수 있는 구역이 비활성이면 `stream.unloaded`가 그 구역을 가리킨다. 이때 `focus`로 활성 범위를 바꾼 다음 다시 시도한다.
- `observed.failedStep`은 실패한 단계의 인덱스다. `error.context.committed`가 참인 경우 중단 전의 확정 출력이 남을 수 있다. `events`의 `recovered`와 `unhandled`는 코어가 분류한 값이다. 게임 규칙의 오류는 재방문 시점에 읽어 둔 외부 파일이나 해당 구역 안의 선언을 선택한다.

## 도메인, 경로, 입력과 네트워크

```sh
everlight get entities -f examples/beacon.domain.yaml --within sphere:0,0,0,5m --layer default
everlight replay domain -f examples/beacon.domain.yaml --actions examples/beacon.actions.yaml
everlight simulate behavior -f examples/beacon.behavior.yaml --domain examples/beacon.domain.yaml --at 500ms
everlight query route Drone -f examples/depot.domain.yaml --navigation examples/home.navigate.yaml
everlight compose behavior Drone -f examples/home.navigate.yaml --domain examples/depot.domain.yaml \
  --otherwise land --pass-through |
  everlight simulate behavior --stdin --domain examples/depot.domain.yaml
everlight simulate ui -f examples/summit.ui.yaml --world peak.json --at 5.5s --actions examples/summit.ui-actions.yaml
everlight replay network -f examples/lift.network.yaml --peer Ada \
  --replay examples/lift.replay.json --actions examples/lift.peer.yaml
```

행동의 `--domain`, 경로의 `--navigation`, UI의 `--world`·`--actions`·`--with`는 경로 대신 `-`를 받아 표준 입력을 읽는다. 한 명령에 한 입력만 표준 입력을 사용할 수 있다.

```sh
everlight compile domain -f examples/depot.domain.yaml --pass-through |
  everlight compose behavior Drone -f examples/home.navigate.yaml --domain - --otherwise land --pass-through |
  everlight simulate behavior --stdin --domain examples/depot.domain.yaml
everlight simulate ui -f examples/summit.ui.yaml --actions - < examples/summit.ui-actions.yaml
```

공간 조회는 도메인의 구체와 레이어를 사용한다. `query route`는 선언한 통로의 비용과 조건을 읽어 경로를 반환한다. 행동은 한 번의 판단에 첫 통로만 이동한다. `run behavior` 또는 `run action`으로 명시한 세션에 적용할 때는 현재 버전을 지정한다. `simulate ui`는 화면 선언의 값과 입력에 따른 명령을 검사한다. `replay network`는 프로세스 안의 서버와 복제본을 연결한다. `--peer`는 재생할 관점이며 외부 네트워크 인증을 제공하지 않는다.

복제 권한은 각 필드의 전체 경로에 적용된다. `Rowan.Health.current`를 소유자에게만 보이고 `Rowan.Health.maximum`을 모두에게 공개할 수 있다. 소유자도 `server` 권한이 지정된 현재 체력을 직접 쓸 수 없다. `replay network`에서 `sample`은 마지막으로 수신한 상태를 읽는다. 같은 시각에 서버가 처리한 피해까지 반영하려면 먼저 `sync`를 넣는다. `run room --field`에도 같은 경로를 쓴다.

### 한 행동의 출력과 전체 재생 구분하기

표적에 예약한 명중과 지금 실행하는 발사가 모두 300밀리초에 일어난다. `simulate action --emit outputs`는 선택한 명령의 처리 결과에서 출력만 꺼낸다. `simulate domain --emit outputs`는 같은 시각까지 타이머와 다른 입력이 발생시킨 출력도 포함한다.

```sh
printf '%s' '[{"at":0.3,"event":"hit","entity":"Plate"}]' > plate.replay.json
everlight simulate action fire -f examples/plate.domain.json --at 300ms \
  --replay plate.replay.json --emit outputs --pass-through > fire-outputs.json
everlight simulate domain fire -f examples/plate.domain.json --at 300ms \
  --replay plate.replay.json --emit outputs --pass-through > plate-outputs.json
everlight replay domain -f examples/beacon.domain.yaml --actions examples/beacon.actions.yaml \
  --emit outputs --pass-through > beacon-outputs.json
node -e "const a=require('node:assert/strict')
  const fire=require('./fire-outputs.json')
  a.equal(fire.length,1)
  a.deepEqual(require('./plate-outputs.json'),[fire[0],fire[0]])
  a.deepEqual(require('./beacon-outputs.json').map(o=>o.name),['click'])"
```

배열을 `create soundtrack --with`에 바로 전달할 수 있다. 접촉점이 필요할 때는 `simulate action`의 기본값인 `--emit receipt`를 쓴다. `simulate domain`과 `replay domain`은 기본적으로 `--emit report`로 동작한다. 실행 추적은 보고서에서만 지원한다. 전체 재생에서 일부 기록이 생략되면 출력 배열 요청은 `output.incomplete`로 끝난다.

### 승강대의 표시 바늘과 경과 시간 읽기

재생 시계에 `pitch` 채널을 연결하고 각도 신호로 `needle` 아이콘을 돌린다. 게임 시각 1초에 경과 시간은 0.5초, 바늘은 30°를 가리킨다.

```sh
panel=examples/lift.ui.yaml
panelClock=examples/arrival.playhead.yaml
everlight compile playhead -f "$panelClock" --emit time --pass-through |
  everlight connect clip -f examples/stride.clip.yaml --channel pitch --signal - --pass-through |
  everlight connect ui needle -f "$panel" --game "$panelClock" --rotation - --motion essential --pass-through |
  everlight validate ui --game "$panelClock" --stdin --pass-through > lift.hud.json
everlight create session dial -f "$panelClock" --tick 1000000 --json > dial.created.json
everlight inspect ui -f lift.hud.json --world examples/starter.world.json \
  --session dial --read-only --json > dial.frame.json
node -e "const a=require('node:assert/strict'),v=require('./dial.frame.json').value
  const item=id=>v.items.find(x=>x.id===id)
  a.equal(v.session.revision,require('./dial.created.json').value.revision)
  a.equal(v.at,1)
  a.equal(item('position').text,'0.5')
  a.ok(Math.abs(item('needle').radians-Math.PI/6)<1e-12)"
```

- `connect ui`는 원본을 유지하고 선택한 아이콘의 회전을 담은 화면을 반환한다. 고정 회전은 `deg` 또는 `rad` 수량을 쓴다. 신호로 회전할 때는 `--game`으로 공개 출력을 가진 게임·재생 시계·월드·스냅샷을 지정한다. `validate ui`도 `--game`을 주면 구조 검사 뒤 실제 신호를 연결해 본다.
- `inspect ui`와 `simulate ui`는 월드에 포함한 게임을 사용한다. 세션을 사용할 때는 게임이 없는 배경 월드를 준다. 버튼 입력의 결과는 `commands`로만 돌려준다. 각도는 각 아이콘의 중앙을 기준으로 하며 시계 방향이 양수다.
- `--motion essential`은 방향처럼 필요한 정보, `--motion decorative`는 장식에 사용한다. CLI는 화면에 전달된 라디안 값을 보여 준다. 동작 줄이기는 그리기 장치에서 적용한다.

### 공개 API와 저장된 명령으로 같은 행동 만들기

```sh
(
  cd examples
  everlight --request flight.command.json --read-only --json > ../flight.ir.json
)
everlight simulate behavior -f flight.ir.json --domain examples/depot.domain.yaml --json |
  node -e "require('node:assert/strict').equal(JSON.parse(require('node:fs').readFileSync(0,'utf8')).value.decision.receipt.command,'bridge')"
```

예제 명령의 프로젝트는 현재 디렉터리 `.`이고 지도와 도메인은 이 디렉터리에서 읽는다. 같은 행동을 직접 선언한 [flight.mjs](../examples/flight.mjs)는 `everlight-engine`을 설치한 소비 프로젝트의 `node_modules/@everlight/cli/examples`에서 `node flight.mjs`로 실행할 수 있다. 한 번 판단할 때마다 경로를 다시 확인한다. 첫 번째 다리를 건넌 뒤 통로가 닫히면 우회하고, 기지에 도착하면 착륙한다.

### 명령의 입력 범위와 예약 실행

```sh
crate=examples/crate.domain.yaml
everlight get actions -f "$crate"
everlight describe action pack -f "$crate" --json
everlight get schema command-input --pass-through
everlight simulate domain pack -f "$crate" --value 3
everlight validate actions -f examples/crate.actions.yaml --domain "$crate" --pass-through > loads.json
everlight replay domain -f "$crate" --actions loads.json --json |
  node -e "require('node:assert/strict').equal(JSON.parse(require('node:fs').readFileSync(0,'utf8')).value.state.values['Crate.amount'],3.875)"
everlight create session dock -f "$crate" --json > dock.json
base=$(node -p "require('./dock.json').value.revision")
everlight run action pack --value 3 --session dock --expected-revision "$base" --dry-run --read-only
everlight run action pack --value 3 --session dock --expected-revision "$base" --json > packed.json
base=$(node -p "require('./packed.json').value.revision")
everlight run behavior -f examples/crate.behavior.yaml --session dock --expected-revision "$base" --json |
  node -e "require('node:assert/strict').equal(JSON.parse(require('node:fs').readFileSync(0,'utf8')).value.state.values['Crate.amount'],6)"
everlight watch events --session dock --filter behavior.selected --format ndjson
```

- `pack`은 1부터 3까지의 정수를 받고, `balance`는 −0.5부터 0.5까지의 실수를 받는다. 끝값을 포함한다. 값을 생략하면 선언한 기본값을 쓴다. `input`이 없는 `restock`은 고정 명령으로 값을 직접 지정할 수 없다.
- `validate actions`는 시간순, 명령 이름과 입력값을 실행 전에 확인한다. `replay domain`은 재생 시각에 도달한 명령을 실행한다. 실행 중 값이 거부되면 `domain.argument`와 선행 명령까지의 관찰 결과를 반환한다. 일정에는 기본값을 사용한 명령, 실수 −0.125 입력, 구체와 접촉해 3을 적재하는 동작이 있다.
- AI도 같은 제약을 적용한다. 명령을 실행할 때의 인수는 `decision.attempts[].value`에 남고 세션에서는 `behavior.selected`의 `arguments`에 명시한 값과 시도 번호가 남는다. 경로 도착 명령에는 `compose behavior --otherwise <명령> --otherwise-value <수치>`를 쓸 수 있다.

### 고객이 지정할 수 있는 주문 항목 확인하기

상점은 단가를 7로 정하고 고객에게 수량·배송료만 공개한다. 판매 이벤트는 수량 12개까지 처리할 수 있지만 `buy` 명령으로는 1~4개만 받는다. 배송료는 0~8이다. `--value`를 생략하면 상점이 선언한 수량 1과 배송료 0을 쓴다. 값을 주면 공개 항목을 모두 채워야 한다. 빠진 필드나 추가한 단가는 저장 전에 거부된다.

```sh
shop=examples/shop
order='{"quantity":3,"freight":2.5}'
everlight simulate domain buy -f "$shop.domain.yaml" --value "$order" --json > shop.local.json
everlight compose network -f "$shop.domain.yaml" --with "$shop.fields.yaml" \
  --grants "$shop.grants.yaml" --pass-through > shop.network.json
everlight create room grocery -f shop.network.json --json > shop.room.json
base=$(node -p "require('./shop.room.json').value.revision")
if everlight run room grocery --peer Ada --action buy --value "$order" --lost-replies 3 \
    --expected-revision "$base" --json > shop.lost.json
then
  exit 1
fi
node -e "const a=require('node:assert/strict'), r=require('./shop.lost.json')
  a.equal(r.error.code,'network.unavailable')
  a.deepEqual([r.observed.applied,r.observed.deliveries,r.observed.room.receipts],[true,3,1])
  const request=r.observed.request
  console.log(JSON.stringify({...request,value:{freight:2.5,quantity:3}}))" |
  everlight confirm room grocery --peer Ada --stdin --json > shop.receipt.json
everlight inspect room grocery --peer Ada --json > shop.view.json
everlight get outbox grocery --json > shop.outputs.json
node -e "const a=require('node:assert/strict'), p=require('./shop.view.json').value, local=require('./shop.local.json').value
  a.equal(require('./shop.receipt.json').value.result.ok,true)
  a.doesNotMatch(JSON.stringify(p),/unitCost|orderSigned/)
  a.deepEqual([p.processed,p.fields[0].value,local.state.values['Shop.sales']],[1,23.5,23.5])
  a.deepEqual(require('./shop.outputs.json').value.outputs.map(x=>x.output),local.outputs)"
```

응답을 세 번 잃었어도 같은 요청에 대한 영수증과 매출 알림은 한 건씩이다. 같은 요청을 확인할 때 JSON 객체의 항목 순서는 달라도 된다. 같은 순번에 다른 수량을 보내면 `network.conflict`다. `--field`로 직접 값을 보내는 경로는 숫자 하나만 받는다.

`simulate domain`, `run action`, AI의 `perform`은 같은 도메인 계약을 따른다. `send event`와 `send batch`는 전체 이벤트를 다룰 수 있는 로컬 게임 제어용이다. 고객에게는 `inspect room --peer`의 결과처럼 각 고객에게 공개한 정보만 전달한다. 프로젝트 파일이나 전체 제어 권한을 넘기지 않는다.

### 피어에게 공개된 명령과 입력 스키마만 전달하기

네트워크나 로컬 방에서는 `--peer`로 누구에게 공개된 명령인지 지정한다. 다른 프로세스로 보낼 때는 `inspect network` 또는 `inspect room`이 만든 피어 스냅샷을 전달한다. 받은 쪽은 원래 게임이나 방 파일 없이도 명령 목록과 입력 범위를 확인할 수 있다.

```sh
everlight get actions -f shop.network.json --peer Ada --json
everlight get actions --room grocery --peer Bo --json
everlight describe action buy --room grocery --peer Ada --emit schema --pass-through > buy.schema.json
everlight inspect room grocery --peer Ada --pass-through > ada.packet.json
everlight describe action buy -f ada.packet.json --peer Ada --emit schema --pass-through > customer.schema.json
node -e "const a=require('node:assert/strict'), s=require('./customer.schema.json')
  a.deepEqual(s,require('./buy.schema.json'))
  a.deepEqual(s.required,['quantity','freight'])
  a.equal(s.properties.quantity.maximum,4)
  a.equal(s.additionalProperties,false)
  a.doesNotMatch(JSON.stringify(s),/unitCost|orderSigned/)"
everlight inspect network -f shop.network.json --peer Ada --pass-through |
  everlight get actions --stdin --peer Ada --json
```

`--emit schema`는 명시적으로 지정할 `--value`의 JSON Schema를 반환한다. 값 자체를 생략하면 기본값이 적용된다. 고정 명령의 스키마 `{"not":{}}`는 어떤 명시적 값도 받지 않는다는 의미다. 피어 스냅샷을 읽을 때 `--peer`를 지정하면 수신자도 검사한다. 이 검사는 사용자 인증을 제공하지 않는다. 도메인 파일이나 도메인 세션을 직접 조회하면 호스트의 기본값을 포함한 전체 명령이 나온다.

### 피어별 구매 권한과 유실된 응답 확인하기

```sh
store=examples/counter
everlight compose network -f "$store.domain.yaml" --with "$store.fields.yaml" \
  --contract "$store.contract.yaml" --grants "$store.grants.yaml" --pass-through > store.json
everlight inspect network -f store.json --peer Bo --json
everlight inspect network -f store.json --peer Ada --json
everlight replay network -f store.json --peer Ada --actions "$store.orders.yaml" --json
everlight replay network -f store.json --peer Ada --actions "$store.recover.yaml" --json |
  node -e "const v=JSON.parse(require('node:fs').readFileSync(0,'utf8')).value
    require('node:assert/strict').deepEqual([v.epoch,v.processed,v.values['Counter.cash'],v.values['Counter.items'],v.steps[0].confirmation.epoch],[2,1,8,3,1])"
```

게임 또는 도메인과 `--with`의 복제 필드를 합친다. `--grants`는 피어별로 실행할 수 있는 행동과 공개 가능한 거부 코드를 추가한다. `--contract`는 필드 정책을 검사한다. 도메인의 화면·음향 경로는 서버에 포함하지 않는다. 이 예제에서 Bo는 재고만 본다. Ada는 잔액과 보유 수량도 보고 `buy`로 1~3개를 구매할 수 있다. 가격은 서버에만 있다. 서버 선언 `store.json`은 비공개 정보를 담는다.

각 재생은 독립적인 프로세스 내부 서버로 시작한다. `act`는 행동 ID와 선택적인 `value`를 보내고 `send`는 쓰기 권한이 있는 필드에 입력을 전달한다. 두 경우 모두 다음 설정을 사용할 수 있다.

- `repeat`로 같은 요청을 1~3회 전송한다. `lostReplies`는 서버 처리 후 앞선 응답 0~3개를 버리는 로컬 실험이다. 첫 예제는 같은 주문을 네 번 전달하고 한 번 차감한다.
- 모든 응답을 잃은 경우 기본 동작은 실패다. `observed.unconfirmed`에는 요청 번호와 전달 횟수가 남는다. `observed.values`는 마지막으로 동기화한 값이므로 이 값만 보고 미처리로 판단할 수 없다.
- `onUnavailable: confirm`은 재접속해 원래 응답을 조회한다. `confirm` 단계에 이번 재생에서 전송한 `sequence`를 지정할 수도 있다. 코어가 보관하는 최근 64개 안에서 원래 세대와 시각을 돌려준다. 주문을 다시 실행하지 않는다. 허용한 거부 사유만 알 수 있다.

### 서버의 게임을 저장하고 새 ID로 재개하기

```sh
everlight create save base -f examples/lift.persistence.yaml \
  --network examples/lift.network.yaml --server-id stageOne \
  --replay examples/lift.replay.json --peer Ada --actions examples/lift.peer.yaml \
  --at 51ms --pass-through > base.json
everlight inspect network -f examples/lift.network.yaml --peer Ada \
  --save base.json --server-id stageTwo --at 100ms --json
everlight validate save -f base.json --pass-through |
  everlight replay network -f examples/lift.network.yaml --peer Bo \
    --save - --server-id stageThree --at 100ms --json
```

51ms에 이미 반영된 스위치 명령은 복원 이후 다시 처리되지 않는다. 100ms에 Ada는 위치 10.01과 횟수 1을 보고 Bo는 위치만 본다. 저장 파일에는 서버의 전체 게임과 비공개 값이 포함된다. 신뢰하는 호스트에서만 읽는다. `--peer`와 `--actions`는 저장 직전 재생할 입력을 정하며 생략할 때는 둘 다 뺀다.

`--save`를 읽으면 게임 선언이 현재 네트워크와 일치해야 한다. 시드와 재생 입력은 저장 파일에서 복구한다. 시각을 생략하면 저장 시점 또는 마지막 피어 입력까지 진행한다. 기존 서버의 피어와 전달 기록은 복원되지 않는다. 파일에 과거 서버 이름이 없으므로 호출자가 새 `--server-id`를 지정해야 한다.

### 방을 저장하고 조회하기

```sh
everlight create room tram -f examples/lift.network.yaml --replay examples/lift.replay.json --json > tram.json
everlight get rooms
everlight inspect room tram --peer Bo --at 100ms --read-only --json
everlight step room tram --at 100ms --dry-run --read-only
base=$(node -p "require('./tram.json').value.revision")
everlight step room tram --at 100ms --expected-revision "$base" --json > advanced.json
everlight validate room -f .everlight.room.tram.json --pass-through |
  everlight inspect room --stdin --peer Bo --json |
  node -e "const v=JSON.parse(require('node:fs').readFileSync(0,'utf8')).value
    require('node:assert/strict').deepEqual(v.fields.map(x=>[x.field,x.value]),[['Lift.x',10.01]])"
everlight get outbox tram --json
```

`create room`은 네트워크 선언과 선택한 시드·재생 입력으로 새 방을 만든다. 프로젝트의 `.everlight.room.<이름>.json`에 권한, 전체 게임, 상대별 최근 처리 결과와 미전달 출력이 들어 있다. 호스트 전용 파일이다. `validate room --pass-through`도 전체 기록을 출력하므로 신뢰하는 로컬 처리에만 쓴다. 파일은 CLI의 4 MiB 제한을 받는다.

- `inspect room tram`은 저장 파일을 요약한다. `--peer Bo`를 주면 Bo에게 보이는 패킷만 반환한다. `--at`으로 미래를 조회해도 저장하지 않는다. `room.pending`은 저장된 미전달 출력 수이고 `outputs`는 조회 중 새로 발생한 출력 수다. `-f` 또는 `--stdin`으로 받은 별도 파일도 검증·조회할 수 있다.
- `step room`은 절대 시각까지 진행한다. `--expected-revision`은 `value.revision`에 있는 파일의 SHA-256이다. `value.room.revision`은 엔진의 정수 저장 번호다. 기존 방을 재개할 때와 변경할 때 각각 번호가 증가한다. 한 명령은 모든 검사를 마친 최종 기록만 파일에 한 번 저장한다.
- `get outbox`는 호스트의 미전달 목록을 반환한다. 한 저장 번호의 출력을 모두 전달한 뒤 `acknowledge outbox tram --through <저장 번호> --expected-revision <파일 버전>`으로 해당 번호까지 확인한다. 호스트가 전달 대상을 관리한다. 중복 처리를 막을 키는 방·저장 번호·출력 인덱스다. 이 CLI는 외부로 출력을 보내지 않는다.

### 원래 주문을 재실행하지 않고 확인하기

앞에서 만든 `store.json`으로 방을 열고 피어 Ada가 물건 세 개를 구매한다. 호스트가 처리한 다음 응답 세 번을 버려 첫 명령의 종료 코드가 1이 되는 상황을 재현한다. 각 명령은 별도 프로세스에서 실행된다.

```sh
everlight create room market -f store.json --json > market.json
base=$(node -p "require('./market.json').value.revision")
code=0
everlight run room market --peer Ada --action buy --value 3 --lost-replies 3 \
  --expected-revision "$base" --json > lost.json || code=$?
test "$code" -eq 1
node -e "const x=require('./lost.json'), a=require('node:assert/strict')
  a.equal(x.error.code,'network.unavailable')
  a.deepEqual([x.observed.applied,x.observed.outcome,x.observed.deliveries],[true,'unconfirmed',3])
  process.stdout.write(JSON.stringify(x.observed.request))" > order.json
everlight confirm room market --peer Ada -f order.json --read-only --json > found.json
everlight confirm room market --peer Ada --sequence 1 --json |
  node -e "const v=JSON.parse(require('node:fs').readFileSync(0,'utf8')).value
    require('node:assert/strict').deepEqual(v,require('./found.json').value)
    require('node:assert/strict').equal(v.result.ok,true)"
everlight inspect room market --peer Ada --json
everlight get outbox market --json > pending.json
node -e "const rows=require('./pending.json').value.outputs
  require('node:assert/strict').deepEqual(rows.map(r=>[r.output.name,r.output.value]),[['supplied',3]])"
```

- `run room`은 한 번에 한 명령을 요청한다. `--action buy --value 3` 또는 피어가 쓸 수 있는 `--field Lift.count --value 1`처럼 지정한다. `--lost-replies`는 이 로컬 실험에서만 응답을 버린다. 주문은 한 번만 반영되어 잔액 8, 보유 수량 3, 재고 5가 된다.
- 종료 코드 1이면 `error.code`와 `observed`를 확인한다. 잘못된 인수, 권한 부족, 파일 경합은 저장하지 않는다. 처리된 거부는 기록을 남기며 `observed.outcome`이 `rejected`다. 세 번 모두 응답을 잃으면 `unconfirmed`다. `observed.applied`가 참이면 새 처리 기록이 저장됐다. `--dry-run`은 저장하지 않는다.
- `confirm room`은 원래 처리 결과를 조회한다. 거부된 주문도 조회에 성공하면 종료 코드 0이며 `value.result.ok`가 거짓이다. 최근 64개는 피어별 `--sequence`로 찾을 수 있다. 같은 번호의 다른 주문과 구별하려면 `value.request` 또는 `observed.request`를 그대로 `-f`나 `--stdin`으로 전달한다. 보관 기간이 지난 입력은 `network.expired`다. 이 경우 주문 결과를 단정하지 않는다.

### 플러그인의 복제 계약 검사

```sh
everlight validate replication-contract -f examples/lift.contract.yaml
everlight get replication-fields -f examples/lift.contract.yaml --pass-through > requested.json
everlight compose network -f examples/lift.network.yaml --contract examples/lift.contract.yaml \
  --pass-through > linked.json
everlight inspect network -f linked.json --peer Ada --json
everlight inspect network -f linked.json --peer Bo --json
```

`validate replication-contract`는 선언의 구조와 요구사항 수를 확인한다. 예제의 `requested.json`에는 복제를 요청한 두 필드만 있다. 호스트가 보낼 필드는 호스트 선언에서 명시한다. `--contract`는 일치 여부만 검사하고 전송 대상을 추가하지 않는다. 기존 게임과 필드 목록에서 시작할 때는 `compose network -f game.json --with fields.json --contract contract.yaml`로 함께 연결할 수 있다.

`Lift.x`는 두 관점에 보인다. `Lift.count`는 Ada에게만 보이고 `Lift.fuel`은 어느 쪽에도 전달되지 않는다. 호스트 IR인 `linked.json`에는 비공개 상태와 계약도 있으므로 클라이언트용 결과로 공유하지 않는다. 계약과 다른 공개 대상을 설정하면 `network.contractScope`가 호스트의 정책을, `network.contract`가 원인이 된 계약 조항을 가리킨다.

## 작업 공간을 별도로 편집하기

```sh
everlight create workspace -f examples/boreal.workspace.json --workspace --output comparison.json --json > layout.json
everlight inspect workspace -f comparison.json --workspace --selection scene=west-guard
everlight plan workspace --workspace -f examples/boreal.workspace-edit.yaml
base=$(node -p "require('./layout.json').value.nextRevision")
everlight apply workspace --workspace -f examples/boreal.workspace-edit.yaml --expected-revision "$base"
```

템플릿 없이 시작하려면 `create workspace summit --world 01-boreal --workspace --output summit.yaml`을 사용한다. `create inspector`에 `--target feature/east-guard` 또는 `--target selection/scene`과 캔버스의 `--x`, `--y` 좌표를 지정한다. `dock inspector`, `float viewport`, `activate inspector` 등은 작업 공간 파일과 기준 버전이 필요하다. `value.undo`는 현재 저장본을 되돌릴 수 있는 변경안이다. 월드 파일은 수정하지 않는다.

CLI는 작업 공간을 파일로 검사하고 다시 연다. 실행 중인 Studio에 도구 배치를 직접 복원하는 호스트 연결은 아직 제공되지 않는다. Studio에서 파일이 갱신되는 검사는 월드 선언에 한정된다.
