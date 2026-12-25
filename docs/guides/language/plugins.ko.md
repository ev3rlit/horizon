# 필요한 기능만 선택하는 게임 구성

[게임 합성](composition.ko.md) · [시나리오](time-and-data.ko.md) · [언어 서버](../tools/language-server.ko.md)

숲의 성장을 관찰할 때는 `simulation.forest`만 선택합니다. 과수원에서 열매를 따려면 성장과 수확을 함께 요구하는 `genre.orchard`를 선택합니다. 선택으로 사용할 수 있는 기능이 정해지고, `compose`에서 호출한 기능만 게임에 들어갑니다.

[능력 사용과 피격](../gameplay/gameplay.ko.md#선택-파일과-시나리오)에는 `gameplay.abilities` 1판을 선택합니다. 약속한 대상 지정, 비용과 대기 시간까지 같은 게임 선언에 기록됩니다.

## 도구에서 재현하기

작업 트리에서는 `everlight-inspect`를 `node --import tsx scripts/inspect-game.ts`로 바꿔 쓰세요. 설치본의 사례 파일은 `node_modules/everlight-engine/works`에 있습니다.

```sh
everlight-inspect --packages --search=grove.empty
everlight-inspect --plugins=works/grove.plugins.yaml --catalog
everlight-inspect works/grove.compose.yaml --plugins=works/grove.plugins.yaml --at=3s
everlight-inspect --plugins=works/orchard.plugins.yaml --lock
everlight-inspect works/orchard.scenario.yaml --plugins=works/orchard.plugins.yaml --at=3s
everlight-inspect works/orchard.scenario.yaml --plugins=works/orchard.plugins.yaml --ir > fruit.json
everlight-inspect fruit.json --at=3s --verify
```

성목 두 그루에서 시작합니다. 한 계절은 1초입니다. 성목은 묘목과 열매를 하나씩 만들고 지난해 묘목은 빈자리를 채웁니다. 3초 뒤 성목은 여섯 그루, 묘목은 네 그루입니다. 숲에는 열매가 여덟 개 남습니다. 과수원은 1.5초와 2.5초에 하나씩 수확해 여섯 개가 남습니다. 열매가 없으면 `grove.empty`가 발생하고 수량과 출력이 유지됩니다.

[선택 파일](../../schemas/plugins.schema.json)은 직접 요구하는 ID와 정확한 정수 버전을 나열합니다. [해석 결과](../../schemas/pluginLock.schema.json)는 의존 항목을 먼저 나열하고 중복을 제거합니다. 같은 버전의 구현을 바꾸면 이 목록만으로 과거 실행을 재현할 수 없습니다. 실제 보존과 재생에는 입력과 시드, 시간, 게임 규칙이 포함된 시나리오 IR을 사용하세요.

```yaml
kind: plugins
version: 1
requires:
  - {id: genre.orchard, version: 1}
```

`npm run data:check`와 `npm run data:build`는 `works`의 선택 파일을 먼저 검사합니다. `orchard.plugins.yaml`은 같은 기본 이름의 `orchard.scenario.yaml`과 `orchard.compose.yaml`에 적용됩니다. 확장자는 JSON, YAML, YML 중 하나이며 중복 지정은 오류입니다. 선택 파일이 없으면 프로젝트의 기본 기능 목록을 사용합니다. 명령행 검사에서는 선택 파일을 `--plugins`로 명시합니다.

[Studio의 선언 검사](algebra.ko.md#studio에서-같은-위치-확인하기)에서도 원문과 선택 파일을 함께 검사합니다. 호스트에서 `reviewer({registry})`를 사용할 때는 검사 요청의 `plugins`에 선택 파일의 원문, 이름과 형식을 담습니다. 선택이 실패하면 `document`가 `plugins`이고 위치 정보는 선택 파일을 가리킵니다. 선택은 그 요청에만 적용됩니다.

## 호스트에서 조립하기

```js
import assert from 'node:assert/strict'
import { z } from 'zod'
import {
  defineFeature, entity, component, when, event, increment, emit, ref,
  compileGame, expandGame,
} from 'everlight-engine/composition'
import {
  registry, plugin, provides, reads, writes, emits, needs, plugins,
} from 'everlight-engine/plugins'
import { languageTools } from 'everlight-engine/language'
import { reviewer } from 'everlight-engine/review'

const mill = defineFeature(
  z.strictObject({id: z.string(), flour: z.int().nonnegative()}),
  ({id, flour}) => entity(id, component('flour', flour),
    when(event('grind'), increment('flour', 1), emit('ground'))),
)
const host = registry(
  plugin('workshop.mill', 1,
    provides('mill', mill, reads('flour'), writes('flour'), emits('ground'))),
  plugin('town.bakery', 2, needs('workshop.mill', 1)),
)
const request = plugins(needs('town.bakery', 2))
const linked = host.resolve(request)
assert.equal(linked.ok, true)
const {features, lock} = linked.value
assert.deepEqual(lock.packages.map(p => p.id), ['workshop.mill', 'town.bakery'])
const recipe = {version: 1, compose: [features.use('mill', {id:'Quay', flour: 2})]}
const editor = languageTools({registry: host, features})
assert.deepEqual(editor.diagnostics({
  name: 'mill.json', format: 'json', text: JSON.stringify(recipe),
}), [])
const preview = reviewer({registry: host}).preview({
  name: 'mill.json', format:'json', text:JSON.stringify(recipe),
  plugins: {name:'mill.plugins.json', format:'json', text:JSON.stringify(request)},
})
assert.deepEqual(preview.plugins, lock)
const run = compileGame(expandGame(features, recipe)).create()
assert.equal(run.send('grind')[0].name, 'ground')
assert.equal(run.read(ref('Quay', 'flour')), 3)
run.dispose()
const missing = registry().resolve(request)
assert.equal(missing.error.code, 'plugin.missing')
assert.deepEqual(missing.error.path, ['requires', 0])
```

`registryResult`와 `resolve`는 성공 또는 오류 데이터를 반환합니다. `registry`와 `link`는 호환용 예외 API입니다. `search`는 등록한 플러그인의 이름, 제공 기능, 설명과 접근 대상을 검색합니다. `catalog`의 `packages`에 각 기능의 입력 스키마와 권한을, `output`에 공통 출력 스키마 `game.fragments/1`을 싣습니다. `features.catalog()`는 선택한 기능의 호출 스키마입니다. 입력값 간 조건 등 JSON Schema로 완전히 표현되지 않는 제약은 기능 호출 시 검사합니다.

| 오류 | 관측할 정보 |
| --- | --- |
| `plugin.missing`, `plugin.version` | `path`는 선택 파일의 요청, `context.chain`은 의존 경로, `indices`는 각 단계의 요청 순번입니다. |
| `plugin.conflict`, `plugin.cycle`, `plugin.ambiguous` | 두 번째 요청을 가리키며 `cause`에 첫 요청이 남습니다. 실행할 기능을 일부만 반환하지 않습니다. |
| `feature.expand` → `plugin.output` | 생성한 게임 조각이 출력 형식에 맞지 않습니다. 어떤 플러그인과 기능이 만들었는지, 내부 검사가 실패한 원인을 담습니다. |
| `feature.expand` → `plugin.access` | 선언한 읽기, 쓰기, 출력, 명시적 오류 중 빠진 항목과 생성한 조각 안의 경로를 담습니다. 조각에 정의하지 않은 함수를 호출하면 `access`는 `calls`입니다. |

접근 범위는 컴포넌트 이름 기준입니다. 조회, 관계를 경유한 읽기, 파생식, 값 선언과 변경, 복구 분기를 모두 살핍니다. 현재 대상이 없는 동적 시스템도 검사합니다. `raises`는 `reject`, `fail`, `ensure`에서 명시한 코드에 적용됩니다. 산술 오류 등 실행기가 만드는 진단은 별도로 전달됩니다. 생성된 규칙은 이후에도 공통 게임 컴파일러의 참조와 충돌 검사를 받습니다.

호스트가 신뢰하는 구현만 등록합니다. 위 권한은 생성된 선언을 검사하는 계약입니다. JavaScript 함수 내부의 파일·네트워크 접근을 격리하지 않습니다. 선택 문서에는 코드 경로와 설치 URL을 넣을 수 없습니다. 원격 설치와 배포는 다루지 않습니다.

## 옵션에서 다른 개체를 가리키기

방앗간과 제빵소를 같은 목록에 넣습니다. 제빵소가 밀가루를 받을 수 있는 곳은 제분량을 지정한 방앗간입니다. 이 조건은 입력 스키마에 `declares`와 `refersTo`로 기록합니다. 편집기는 `from`의 값을 입력할 때 해당 방앗간을 찾고, 실행기는 펼쳐진 `ref`의 실제 대상을 검사합니다.

```js
import assert from 'node:assert/strict'
import { z } from 'zod'
import {
  compose, declares, refersTo, symbols, defineFeature, library, entity,
  component, when, event, emit, ref, expandGame, compileGame,
} from 'everlight-engine/composition'
import { languageTools } from 'everlight-engine/language'

const stores = compose(declares('workshop'), declares('flour.store', 'flour'))
const mill = defineFeature(z.strictObject({
  name: z.string().meta(symbols(stores)), flour: z.int().nonnegative().optional(),
}), ({name, flour}) => entity(name, flour === undefined ? [] : component('flour', flour)))
const bakery = defineFeature(z.strictObject({
  from: z.string().meta(symbols(refersTo('flour.store'))),
}), ({from}) => entity('Bakery', when(event('check'), emit('stock', ref(from, 'flour')))))
const features = library({mill, bakery})
const source = {version: 1, compose: [
  features.use('bakery', {from: 'Quay'}),
  features.use('mill', {name: 'Hill'}),
  features.use('mill', {name: 'Quay', flour: 4}),
]}
const text = JSON.stringify(source)
const doc = {name: 'town.json', format: 'json', text}
const tools = languageTools({features})
const cursor = text.indexOf('Quay')
assert.deepEqual(tools.complete(doc, cursor).value.map(s => s.label), ['Quay'])
assert.deepEqual(tools.definitions(doc, cursor).value[0].path, ['compose', 2, 'options', 'name'])
const run = compileGame(expandGame(features, source)).create()
assert.equal(run.send('check')[0].value, 4)
run.dispose()
```

표시는 해당 `compose` 목록과 `options` 바로 아래의 식별자에만 적용됩니다. `declares`의 두 번째 인수부터는 같은 옵션에 필요한 필드 이름입니다. `0`과 `false`도 값이 있는 것으로 봅니다. `null`과 생략한 필드는 후보에서 제외합니다. 여러 이름 공간을 `symbols`에 함께 넣으면 일치하는 이름을 한 번씩 제안합니다. 중복 선언을 편집하는 동안에는 모든 정의 위치를 돌려줍니다.

카탈로그의 `x-everlight-symbols`는 [기호 스키마](../../../packages/engine/src/composition/symbols.ts)를 따릅니다. 설정에 잘못된 표시가 있으면 해당 필드의 힌트를 건너뜁니다. 정적 후보는 등록한 기능과 원문에서만 찾으며, 데이터 조회로 채워질 값이나 기본값은 펼칠 때 확정됩니다.
