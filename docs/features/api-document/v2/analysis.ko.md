# API Document v2 · 01 Passage 합성 정보 조사

[진행 기록](progress.ko.md) · [시험 기준](development.ko.md#baseline) · [관측값과 파일별 해시](baseline.json) · [실험 원문](verification.ko.md) · [02에서 결정할 항목](#questions)

**검은 모래 해안을 만들 때 가장 먼저 끊기는 경로는 사용법에서 실행 예제로 가는 길이다.** 현재 CLI는 공개 API 다섯 개의 서명과 호출 예를 모두 보여 준다. `temporalResolve`가 기본 보간을 대체한다는 설명도 있다. 하지만 네 검색의 상위 세 절 어디에도 이 조합을 시작할 예제가 없었다. 다섯 상세에 나온 호출 예 9개는 전부 테스트였다.

지금 같은 요구를 받으면 [잔잔한 바다](../../../../examples/rendering/water/calm.scene.ts#L12)에서 [waterScene](../../../../examples/rendering/water/stage.ts#L72)으로 들어가 `ground`와 `sky` 입력을 확인한다. [해질녘 구름](../../../../examples/rendering/sky/sunset.scene.ts#L17)을 참고하고 [보간을 교체하는 테스트](../../../../packages/rendering/tests/gpu/temporal.world.ts#L151)를 따라간다. 이 경로로 해안을 합성했다. **이미 만든 Passage의 전용 패스에 같은 복원을 붙이는 작업**은 별개다. [R1](#rendering)에서 공통 프레임과 장면색을 공급하는 단계가 빠져 있음을 확인했다.

<a id="inputs"></a>

## 어떤 입력을 읽었나

2026-12-26 KST · `8368ed7776f97b3c7f0549421bbf268b489485e0`과 미커밋 작업 트리 · macOS arm64 · Node 22.16.0 · npm 10.9.2 · TypeScript 7.0.2 · tsx 4.23.15 · Vite 8.4.2. 설치된 의존성을 사용했다.

- [입력 목록](baseline.json)의 `sha256`에는 이번 조사에 관련된 수정 34개와 미추적 96개, 별도 참조 파일을 구분했다. Passage 47개 전부가 미추적이다. `examples/rendering`은 수정 6개와 미추적 25개, `packages/rendering`은 수정 22개와 미추적 5개다. 루트 `package.json`, 엔진 소스, 테스트, v2 초안과 벤치마크 기록도 포함했다. 해시는 파일을 대조하는 용도다. HEAD만 복제하면 미추적 입력은 복구되지 않는다.
- 루트에서 읽은 `dist/core/api.json`은 6,162,478바이트, `schemaVersion=2`, 색인 내부 `hash=sha256:17770319b3a4723d558965e24251f41d51e0b99d9d7b82fd922d324c77a8aee7`이다. 파일 바이트 SHA-256은 `c3c0eb84376ac248f63b1212744a9b84b06dd396824cb56838c370f1cb3f2f56`이다. [메모리 재생성](verification.ko.md#L7)에서 `compileIndex`가 반환한 내부 해시가 디스크와 일치했다. 배포 파일을 덮어쓰지 않았다.
- [기존 로더](../../../../packages/cli/src/node.ts#L244)는 프로젝트와 CLI 순서로 `everlight-engine/api.json`을 찾는다. 이 체크아웃의 CLI 쪽 후보는 네 위치 모두 `MODULE_NOT_FOUND`였다. [조회 계층](../../../../packages/cli/src/functions.ts#L15)에서 보이는 `api.index`만으로는 어느 경로가 실패했는지 알 수 없다.

| `get api --json` 실행 위치 | 프로젝트에서 해석한 경로 또는 첫 오류 | 실제 관측 |
| --- | --- | --- |
| 루트 | `dist/core/api.json` | 로더와 같은 바이트, 82개 모듈 |
| `examples/rendering` | 같은 루트 파일 | 같은 바이트, 82개 모듈 |
| `examples/passage` | `MODULE_NOT_FOUND` | 종료 1, `api.index` |
| `examples/deskwar` | `ERR_PACKAGE_PATH_NOT_EXPORTED` | 종료 1, `api.index`. 설치된 `everlight-engine` 0.2.0에는 `./api.json` export가 없다. |

두 실패 위치에서 `--project ../..`를 붙인 결과는 루트의 82개 모듈 응답과 동일했다. 설치 버전 문자열은 루트와 DESK WAR가 모두 0.2.0이었다. 실제 파일과 내보내는 경로까지 확인해야 한다.

<details>
<summary>프로젝트별 로더 대조 명령</summary>

```sh
for name in rendering passage deskwar; do
  (cd "examples/$name" && node --import tsx ../../packages/cli/src/main.ts get api --json)
done
for name in passage deskwar; do
  (cd "examples/$name" && node --import tsx ../../packages/cli/src/main.ts get api --project ../.. --json)
done
node --import tsx --input-type=module <<'NODE'
import { createRequire } from 'node:module'
import { readFileSync, realpathSync } from 'node:fs'
import { resolve, relative } from 'node:path'
import { localEnvironment } from './packages/cli/src/node.ts'

for (const dir of ['.', 'examples/rendering', 'examples/passage', 'examples/deskwar']) {
  const actual = await localEnvironment(dir).apiIndex()
  const candidates = []
  for (const from of [dir + '/package.json', 'packages/cli/src/node.ts']) {
    try {
      const path = realpathSync(createRequire(resolve(from)).resolve('everlight-engine/api.json'))
      candidates.push([relative('.', path), readFileSync(path, 'utf8') === actual])
    } catch (e) { candidates.push(e.code) }
  }
  console.log(dir, candidates, actual ? JSON.parse(actual).hash : 'absent')
}
NODE
```

</details>

<a id="queries"></a>

## Q1과 Q2 · 어떤 답까지 찾았나

저장소 루트에서 [사용법 조회 순서](../../../../rules/engine-usage/README.md)를 따랐다. 가이드 7개 주제, 47편, 423절에서 `uses`가 `@everlight/rendering` 계열을 가리킨 절은 0개다. 공개 모듈 82개 중 렌더링 계열은 8개였고 `features`에 함수 234개, 타입 53개, 상수 12개가 있었다.

```sh
everlight_probe() { node --import tsx packages/cli/src/main.ts "$@" --json; }
everlight_probe get guide
everlight_probe get api
everlight_probe get api --module @everlight/rendering/features
for term in '검은 모래' '체적 구름' '시간축 렌더링' temporalResolve; do
  everlight_probe find guide "$term" --limit 3
  everlight_probe find api "$term" --module @everlight/rendering/features --limit 3
done
everlight_probe describe guide 'world/terrain#8'
everlight_probe describe api terrain,cloudLayer,waterShading,deferredLighting,temporalResolve --module @everlight/rendering/features
```

**A**는 루트의 현행 색인이다. **B**는 [비교 명령](verification.ko.md#L35)에서 `parseGuide`로 [초안 한 편](shore.ko.md)을 `rendering/shore`로 추가해 같은 `runCli`에 주입한 메모리 색인이다. B의 내부 해시는 `8f05fc268cd1…`이다. 검색식과 순위 계산은 동일하다. 아래 `#번호`는 B에 추가한 글의 절이다. [각 검색의 실제 상위 세 ID와 역참조](baseline.json#L321)를 저장했다. 04의 정식 발행본·독립 에이전트 비교는 아직 실행하지 않았다.

### Q1 · 상위 세 개에서 본문을 열 수 있는가

| 입력 | A 전체 건수와 첫 절 | 첫 절이 다루는 내용 | B 전체 건수와 실제 사용 절 순위 |
| --- | --- | --- | --- |
| 검은 모래 | 23 · [world/terrain#8](../../../guides/world/terrain.ko.md#L100) | Studio의 암반 재질 전처리와 투영 | 28 · 2위 소개, 3위 [#2 지형과 조명](shore.ko.md#L7) |
| 체적 구름 | 40 · [world/worlds#8](../../../guides/world/worlds.ko.md#L81) | 월드의 `environment.cloudBase` 등 데이터 계약 | 45 · 1위 소개, 2위 [#3 구름과 물](shore.ko.md#L26) |
| 시간축 렌더링 | 90 · [world/crossing#6](../../../guides/world/crossing.ko.md#L70) | 이동 중 원점 변경 경계 검사 | 95 · 1위 소개, 2위 [#4 보간 교체](shore.ko.md#L62) |
| temporalResolve | 8 · [architecture/core#1](../../../guides/architecture/core.ko.md#L1) | `temporal-polyfill`, `import.meta.resolve` | 11 · 1위 #3의 import, 2위 [#4 보간 교체](shore.ko.md#L62) |

반환 ID를 `describe guide`로 다시 열었다. `검은 모래`의 2위 [검은 모래와 얕은 물](../../../guides/world/terrain.ko.md#L155)은 `water.shoreDepth`를 0.06m로 설정한 Studio 관찰이다. 물가 표현을 참고할 수 있지만 현재 `waterScene`으로 이어지는 경로는 없다.

A는 **0/4**, B는 **4/4**에서 해당 조합의 본문으로 갈 수 있었다. [토큰 분리](../../../../packages/capability/src/query.ts#L4)로 `temporalResolve`가 두 낱말로 나뉘고 [절 검색](../../../../packages/capability/src/guide.ts#L21)은 일부만 맞아도 후보로 남긴다. 검색 건수에는 다른 맥락이 포함된다.

같은 입력을 `find api`로 검색하면 `features`에서 한국어 세 표현은 각각 정상 종료 0건, `temporalResolve`는 11건 중 정확한 함수가 1위였다. 영어 `cloud`는 3위에 `cloudLayer`, `lighting`은 1위에 `deferredLighting`이 나왔다. `water` 166건 중 상위 셋에는 `waterShading`이 없었다. [목록과 검색의 차이](baseline.json#L37) 때문에 모듈 목록도 살펴야 한다.

### Q2 · API 상세에서 어디로 갈 수 있는가

| `@everlight/rendering/features` 공개 이름 | 현재 상세에서 얻은 단서 | A 호출 예 수 | B 연결 절과 소스에서 더 확인한 것 |
| --- | --- | ---: | --- |
| [terrain](../../../../packages/rendering/src/features/terrain/index.ts#L172) | `terrain.heights`, `fieldHost`, `terrainHost` | 2 | #5, #2 · [지형 문서](../../../../examples/rendering/terrain/range.ts#L43)와 `ground` 분기. #5는 패스 이름뿐이다. |
| [cloudLayer](../../../../packages/rendering/src/features/cloud/layer.ts#L29) | `skySlots`, `cloudHost`와 구름 계산 | 2 | #3 · [하늘 예제](../../../../examples/rendering/sky/sunset.scene.ts#L15)의 네 구름 선언을 사용한다. 물 장면에 있는 하늘 슬롯과 대기는 중복시키지 않는다. |
| [waterShading](../../../../packages/rendering/src/features/water/shade.ts#L9) | `waterMesh`, `lightingSlots`, `waterSlots`, `surfaces` | 2 | #3 · [바다 입력](../../../../examples/rendering/water/calm.scene.ts#L12)의 파도, 메시, 거품, 수면 셰이딩 |
| [deferredLighting](../../../../packages/rendering/src/features/lighting/deferred.ts#L12) | G-buffer를 조명해 `scene.color`에 쓴다. | 1 | #2 · [공통 구성](../../../../examples/rendering/water/stage.ts#L91)이 표면 셰이딩과 직접광을 이미 추가한다. |
| [temporalResolve](../../../../packages/rendering/src/features/temporal/resolve.ts#L32) | `bilinearResolve`를 대신해 `scene.resolved`를 만든다. | 2 | #4, #3 · #4를 열어 `render.remove('resolve.bilinear', 'feature')`와 대체 선언을 확인했다. |

A의 [호출 예 원본 9곳](baseline.json#L269)은 모두 `packages/rendering/tests/`다. 다섯 공개 경로 조회는 **5/5**, 가이드 역참조는 A **0/5**, B **5/5**다. B에서 링크 한 개가 실제 호출을 보장하지 않는 반례가 있다.

- [문서 수집기](../../../../packages/capability/src/guides.ts#L7)는 `docs/guides` 아래에서 README와 최상위 `studies`를 제외한다. `docs/features`의 이 초안과 Passage 내부 기록은 대상 밖이다. [절 연결](../../../../packages/capability/src/guides.ts#L80)은 문서 전체의 import와 절 안의 코드 토큰을 사용한다.
- [#5](shore.ko.md#L83)의 `terrain.draw`는 [패스 ID](../../../../packages/rendering/src/features/terrain/draw.ts#L246)다. 전체 이름이 없자 수집기가 앞 이름 `terrain`으로 돌아갔다. 비교 명령에서 `const text = readFileSync(file, 'utf8')`로 초안을 읽은 뒤 `parseGuide(text, id, published).sections.at(-1).uses`를 대조했다. 메모리에서 `text.replaceAll('terrain.draw', 'probe.draw')`만 적용하면 `render.diff`와 `render.inspect`는 남고 `#terrain`만 사라졌다. [상세의 짧은 절 우선 정렬](../../../../packages/capability/src/api.ts#L399) 때문에 이 절이 실제 선언 절보다 먼저 보인다.
- `find guide waterScene`은 32건, `find guide Passage`는 4건이지만 상위 세 절에 해당 예제는 없다. `describe api waterScene`은 `api.missing`이다. [예제의 로컬 함수](../../../../examples/rendering/water/stage.ts#L72)다. [등록부](../../../../packages/cli/src/index.ts#L86)와 아래 네 명령의 [실제 실패](baseline.json#L176)를 대조했다. `example` 세 명령은 모두 종료 1, `resource.unknown`이다.

```sh
everlight_probe describe api waterScene
everlight_probe get example
everlight_probe find example 물
everlight_probe describe example rendering/water/calm
```

<a id="symbols"></a>

## 왜 실제 호출이 빠졌나

[공개 패키지 탐색](../../../../packages/capability/src/workspace.ts#L64)은 루트와 `packages/*`를 대상으로 한다. [호출 수집](../../../../packages/capability/src/examples.ts#L54)은 각 패키지의 `tsconfig.json`에 들어간 파일 중 `tests`와 `examples`를 읽는다. 루트의 `examples/` 안에 있다는 사실만으로 수집되지는 않는다.

| 별도로 연 프로젝트 | 기본 패키지와 겹친 비선언 루트 파일 | 해당 프로젝트만 수집기에 넣었을 때 표시된 대상 / 발췌 |
| --- | ---: | ---: |
| [rendering](../../../../examples/rendering/tsconfig.json) | 0 / 68 | 199 / 315 |
| [passage](../../../../examples/passage/tsconfig.json) | 0 / 15 | 37 / 55 |
| [deskwar](../../../../examples/deskwar/tsconfig.json) | 0 / 8 | 8 / 10 |
| DESK WAR에서 gameplay 경로 한 개를 엔진 소스에 연결한 임시 설정 | 0 / 8 | 26 / 39 |

위 표의 마지막 열은 **별도 진단 실험**이다. 각 프로젝트의 타입 검사기로 호출이 가리키는 선언을 확인하고, [현재 생성기](../../../../packages/capability/src/compile.ts#L55)와 같은 방식으로 만든 조회 대상에 기존 `collectUsage`를 적용했다. 전체 색인을 바꿔 재발행했을 때의 수량은 측정하지 않았다.

| 원인 | 확인한 최소 반례 | 이 차이를 놓치면 생기는 오류 |
| --- | --- | --- |
| 실제 호출이 없음 | 렌더링 예제 프로젝트에 `temporalResolve` 호출 0건. 보간 제거와 교체는 [GPU 테스트 구성](../../../../packages/rendering/tests/gpu/temporal.world.ts#L151)에 있다. | 테스트와 배포 예제를 같은 출처로 간주한다. |
| 심볼이 다른 곳을 가리킴 | Passage의 [render.define](../../../../examples/passage/scene.ts#L181)은 43자다. 검사기가 가리킨 곳은 [객체의 축약 속성](../../../../packages/rendering/src/render.ts#L38)이고 공개 함수의 선언은 [compose.ts](../../../../packages/rendering/src/ir/compose.ts#L130)다. | 이름과 길이만 검사하면 실제 연결 실패를 놓친다. |
| 설치된 선언과 소스 차이 | [battle.ts](../../../../examples/deskwar/battle.ts#L141)의 `readGrants / revoke / grant`는 설치본 `runtime.d.ts`의 505 / 749 / 699행이다. 임시 설정에서는 [엔진 runtime.ts](../../../../packages/engine/src/gameplay/abilities/runtime.ts#L2343)의 2343 / 5277 / 4157행에 연결됐다. | [파일·행·멤버명 비교](../../../../packages/capability/src/examples.ts#L74)가 실패한다. 경로 대조 후 세 메서드의 후보 → 표시는 각각 4 → 2, 1 → 1, 5 → 2였다. |
| 발췌 길이 | [외계 하늘 구름](../../../../examples/rendering/sky/alien.scene.ts#L41)은 공백 정리 후 166자다. `cloudLayer` 3 → 2. Passage의 [두 이미지 패스](../../../../examples/passage/scene.ts#L158)는 509자와 197자, `feature` 세 호출은 584·326·1,067자다. | [160자 제한](../../../../packages/capability/src/examples.ts#L144)이 중요한 장면 구성까지 지운다. |
| 중복과 개수 제한 | `deferredLighting` 5 → 1, `terrain` 3 → 2, `waterShading` 1 → 1. `terrain`은 물·지형 예제가 남고 [하늘 쪽 호출](../../../../examples/rendering/sky/stage.ts#L101)이 빠졌다. `pass.image` 5건 중 짧은 3건에서 143·133행만 남았다. | [같은 코드 제거와 최대 2개 선택](../../../../packages/capability/src/examples.ts#L166) 후의 발췌로 전체 사용처를 복원할 수 없다. |
| 입력에 따라 비활성 | `calm.scene.ts`는 `waterShading()`을 직접 호출하고 `ground`를 생략한다. `waterScene`은 [조건에 따라](../../../../examples/rendering/water/stage.ts#L88) `terrain()` 또는 `terrainSlots()`를 선택하고 [호스트도 분기](../../../../examples/rendering/water/stage.ts#L137)한다. | 호출 위치를 안다는 이유로 실제 장면에 지형을 그렸다고 주장한다. |

<details>
<summary>프로젝트 경계, 선언 위치, 호출 길이와 선택 결과를 다시 확인하는 명령</summary>

루트에서 실행한다. 출력은 호출 이름, 파일, 행, 길이, 선언 파일과 행 순이다. 진단하는 이름만 골라 출력하며 발췌 선택에는 기존 수집기를 그대로 사용한다. 네 번째 설정만 임시 폴더에 쓴다. 이 경로 대조로 설치본과 소스의 동작이 동일하다고 결론 내릴 수는 없다.

```sh
node --import tsx --input-type=module <<'NODE'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { relative, resolve } from 'node:path'
import { API, compact, lineOf, originalSymbol, SyntaxKind, visit } from './packages/capability/src/typescript.ts'
import { collectUsage, lastName } from './packages/capability/src/examples.ts'
import { discoverPackages } from './packages/capability/src/workspace.ts'

const root = process.cwd(), read = path => JSON.parse(readFileSync(path, 'utf8'))
const idx = read('dist/core/api.json')
const targets = [
  ...idx.functions.map(({ id, name, aliases, source }) =>
    ({ id, names: [name, ...aliases].map(lastName), source })),
  ...idx.types.flatMap(t => t.members.filter(m => m.signatures).map(m =>
    ({ id: t.id + '.' + m.name, names: [m.name], source: m.source, member: true }))),
]
const api = new API({ cwd: root })
const paths = Object.fromEntries(Object.entries(read('tsconfig.json').compilerOptions.paths)
  .map(([k, arr]) => [k, arr.map(p => resolve(p))]))
paths['everlight-engine/gameplay'] = [resolve('packages/engine/src/gameplay/index.ts')]
const alt = resolve(mkdtempSync(resolve(tmpdir(), 'deskwar-check-')), 'tsconfig.json')
writeFileSync(alt, JSON.stringify({ extends: resolve('examples/deskwar/tsconfig.json'), compilerOptions: { paths } }))
const names = new Set('terrain cloudLayer waterShading deferredLighting temporalResolve waterScene feature image define readGrants grant revoke'.split(' '))
const short = file => relative(root, file)
try {
  const defaults = new Set(discoverPackages(api, root).flatMap(p =>
    api.parseConfigFile(resolve(p.directory, 'tsconfig.json')).fileNames.map(f => resolve(f))))
  for (const dir of ['rendering', 'passage', 'deskwar', 'deskwar-source']) {
    const cfg = dir === 'deskwar-source' ? alt : resolve('examples', dir, 'tsconfig.json')
    const snap = api.updateSnapshot({ openProjects: [cfg] })
    const project = snap.getProject(cfg), checker = project.checker
    const files = project.rootFiles.map(f => resolve(f)).filter(f => !f.endsWith('.d.ts'))
    console.log(dir, files.filter(f => defaults.has(f)).length, '/', files.length)
    for (const f of files) {
      const file = project.program.getSourceFile(f), calls = []
      visit(file, n => {
        if (n.kind !== SyntaxKind.CallExpression) return
        const c = n.expression.kind === SyntaxKind.PropertyAccessExpression ? n.expression.name : n.expression
        if (c.kind === SyntaxKind.Identifier && names.has(c.text)) calls.push([c, n])
      })
      if (!calls.length) continue
      checker.getSymbolAtLocation(calls.map(([c]) => c)).forEach((s, i) => {
        if (!s) return
        const sym = originalSymbol(checker, s)
        const decl = (sym.valueDeclaration ?? sym.declarations[0])?.resolve()
        if (!decl) return
        const [c, call] = calls[i], src = decl.getSourceFile()
        console.log(c.text, short(f), lineOf(file, call.getStart(file)), compact(call.getText()).length,
          short(src.fileName), lineOf(src, decl.getStart(src)))
      })
    }
    const host = { updateSnapshot: () => ({ getProject: () => project, dispose() {} }) }
    const shown = collectUsage(host, root, [{ directory: root }], targets)
    console.log('targets / snippets', shown.size, [...shown.values()].flat().length)
    for (const [id, rows] of shown) if (names.has(lastName(id)))
      console.log(id, rows.map(r => r.file + ':' + r.line))
    snap.dispose()
  }
} finally { api.close() }
NODE
```

</details>

<a id="rendering"></a>

## R1~R3 · 무엇을 실제로 합성할 수 있나

[오프라인 설명과 자원 검사](verification.ko.md#L98)를 먼저 실행했다. [관측값](baseline.json#L449)에서 잔잔한 바다의 `scene.depth` 작성자는 `geometry.drawEarly`와 `geometry.drawLate`다. `scene.resolved`는 `resolve.bilinear`와 `bloom.apply`가 쓴다. 폭풍의 `scene.color`는 발광·주변광·직접광·하늘·구름이 쓰고 `resolve.bilinear`가 읽는다. 같은 자원의 작성자가 여러 명이라는 사실만으로 충돌을 판정하면 정상 계획도 거부하게 된다.

| 시험과 설정 | 기대한 첫 진단 또는 성공 | 두 장치 구성에서 실제로 확인한 결과 |
| --- | --- | --- |
| [R1 원본과 실패 명령](verification.ko.md#L215) · Passage 그대로 | 원본 계획이 유효하다. | `surveyLand → surveyWeather → sky → expose → shutter → screen` 여섯 패스 |
| R1 · `temporalResolve()` 추가 | 모듈이나 슬롯 누락 | `render.unknownModule` · `temporal.reprojection`이 쓰는 `frame.position` 선언이 없다. |
| R1 · `frame()`도 추가 | 장면색 생산자 누락 | `render.missingProducer` · `temporal.prepare`가 `scene.color`를 읽지만 쓰는 패스가 없다. |
| [R2 해안 대조 명령](verification.ko.md#L129) · 기본 보간 유지 후 시간축 복원 추가 | 같은 단계에서 출력 경쟁 | `render.ambiguousOrder` · `scene.resolved`의 `resolve` 단계에서 `resolve.bilinear`와 `temporal.sharpen`이 충돌했다. |
| R2 · 기본 보간 제거 후 교체 | 중복 해소 | `resolve.bilinear`만 제거됐다. `water.reactive`와 `temporal.prepare / accumulate / sharpen`이 추가되고 `water.shade`의 `programs`가 바뀌었다. |
| R3 · 같은 해안에서 `ground`만 생략 | `terrain.draw`가 빠지고 `water.shade`는 유지된다. | 기본·시간축 두 복원 방식 모두 지형 패스가 빠지고 물은 남았다. [지형 없는 조건](baseline.json#L617)은 계획까지만 확인했다. |
| R3 · `ground`와 시간축 복원을 적용한 해안 | 640 × 360, 0초와 1/60초 각각 제출 | WGSL·compute 허용과 GLSL·compute 미허용에서 각 2회 제출. [두 번째 프레임과 변경 목록](baseline.json#L485)을 저장했다. |

[Passage](../../../../examples/passage/scene.ts#L150)는 `expose → negative → shutter → film → screen` 경로를 사용한다. `temporalResolve`는 `frame.position`과 `scene.color`, `scene.depth`를 요구한다. [실패 메시지](baseline.json#L465)는 처음 막힌 지점을 보여 준다. 장면색 하나만 더 쓰면 전체 계약을 충족한다는 뜻으로 읽을 수 없다.

성공한 대조군의 최소 변경은 [해안 초안의 세 번째 코드](shore.ko.md#L62)다. 지형 없는 시간축 대조군은 [검사 명령](verification.ko.md#L129)의 `openSea`를 만든 직후 아래 코드를 넣어 추가로 확인했다.

```js
const openTemporal = render.compile(render.define('sea', waterScene(withoutGround).document,
  render.remove('resolve.bilinear', 'feature'), temporalResolve()), cap)
const seaPasses = new Set(openTemporal.passes.map(p => p.pass.id))
assert.ok(!seaPasses.has('terrain.draw') && seaPasses.has('water.shade'))
assert.ok(!seaPasses.has('resolve.bilinear') && seaPasses.has('temporal.prepare'))
```

R3에서는 두 번째 프레임에 `terrain.draw`, `cloud.trace`, `lighting.direct`, `water.shade`, `cloud.composite`, 추가된 네 패스와 `present.show`의 `ran` 상태를 확인했다. 계획에서 `terrain.draw → scene.depth`, `water.shade / cloud.composite → scene.color`, `water.reactive → scene.reactive`가 모두 `temporal.prepare`로 연결됐다. [기록 장치](../../../../packages/rendering/src/device/recording.ts)는 호스트 명령과 제출을 기록한다. 실제 WebGPU 및 WebGL 2 드라이버의 셰이더 실행, 화면, 프레임 시간은 미측정이다.

<a id="gameplay"></a>

## G1 · DESK WAR에서 같은 누락이 생기는가

```sh
everlight_probe find guide 채집 --limit 3
everlight_probe find guide Gather --limit 3
everlight_probe describe guide 'gameplay/gameplay#3'
everlight_probe describe api AbilitySystem.grant,AbilitySystem.readGrants,AbilitySystem.revoke --module gameplay
sed -n '96,125p' docs/guides/gameplay/gameplay.ko.md | node --import tsx --input-type=module
```

`채집`은 0건, `Gather`는 [gameplay/gameplay#3](../../../guides/gameplay/gameplay.ko.md#L91) 한 건이었다. 본문의 코드는 실행됐고 `clip`의 세 메서드를 직접 호출한다. [세 API 상세](baseline.json#L422)도 각각 `@instance`와 테스트 두 건을 반환했다. 하지만 세 메서드 모두 연결 가이드가 없었다. 수집기는 지역 변수 `clip`의 타입을 추론하지 않는다. 반대로 이 절의 `uses` 9개에는 [다른 절에서 import한 두 이름](../../../guides/gameplay/gameplay.ko.md#L285)이 [문자열 `apply`와 속성명 `effect`](../../../guides/gameplay/gameplay.ko.md#L105)로도 잡혔다.

[기존 시험](../../../../examples/deskwar/battle.test.ts#L76)에 체류 중 핸들 동일성, 재진입, 명령이 없는 대조군을 추가해 별도로 실행했다. [채집 분기](../../../../examples/deskwar/battle.ts#L141)는 채집 명령과 거리 1.27 미만을 함께 요구한다. [효과 선언](../../../../examples/deskwar/arsenal.ts#L225)에서 `Bundle`은 6, `Budget`은 4초마다 2다. **40 → 80틱의 증가분 8 중 채집은 6**이다.

| 20Hz 틱 | 0 | 40 | 80 | 81 | 131 | 160 | 200 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Gather 보유 수 | 0 | 1 | 1 | 0 | 0 | 1 | 1 |
| 명령군 Stock | 65 | 71 | 79 | 79 | 79 | 87 | 93 |
| 무명령군 Stock | 65 | 65 | 67 | 67 | 67 | 69 | 69 |

40틱과 80틱은 같은 핸들이었다. 81틱 이탈 후 132틱에 다시 명령했다. 160틱의 핸들은 달랐고, 200틱에 첫 핸들을 재사용하자 `Rejected / RemovedAbility`와 `stateCommitted=false`가 나왔다. [관측 행](baseline.json#L631)은 이 설정의 채집과 기본 수입을 구별한다. 다른 게임 규칙으로의 전이는 04의 T3에서 확인한다.

<details>
<summary>기존 시험에 없는 체류·재진입·기본 수입 대조 명령</summary>

```sh
node --import tsx --input-type=module <<'NODE'
import assert from 'node:assert/strict'
import { battle } from './examples/deskwar/battle.ts'
import { pads, point } from './examples/deskwar/board.ts'
const g = battle(), idle = battle()
try {
  const u = g.units.find(x => !x.side && x.kind === 'Clip')
  const rows = []
  let first
  for (let t = 0; t <= 200; t++) {
    if (t === 1 || t === 132) g.command([u], pads[0])
    if (t === 81) g.command([u], point(-6, -1))
    if (t) { g.step(); idle.step() }
    if (![0, 40, 80, 81, 131, 160, 200].includes(t)) continue
    const grants = u.actor.readGrants({ definition: 'Gather' })
    if (t === 40) first = grants[0]
    if (t === 80) assert.deepEqual(grants[0], first)
    if (t === 160) assert.notDeepEqual(grants[0], first)
    rows.push([t, grants.length, g.bases[0].read('Stock'), idle.bases[0].read('Stock')])
  }
  assert.deepEqual(rows, [
    [0,0,65,65], [40,1,71,65], [80,1,79,67], [81,0,79,67],
    [131,0,79,67], [160,1,87,69], [200,1,93,69],
  ])
  const { status, stateCommitted, failures } = u.actor.tryActivate(first)
  assert.deepEqual([status, stateCommitted, failures[0].code], ['Rejected', false, 'RemovedAbility'])
  console.log(JSON.stringify({ rows, status, stateCommitted, code: failures[0].code }))
} finally { g.dispose(); idle.dispose() }
NODE
```

</details>

<a id="checks"></a>

## 기존 회귀와 E4 평가 준비

[개발 계획의 네 명령](development.ko.md#baseline)과 [기존 실험의 여섯 명령 블록](verification.ko.md)을 재실행했다. [검사별 명령·종료 코드](baseline.json#L686)와 [공개 API 분류 누락 원문](baseline.json#L745)을 별도로 저장했다.

| 검사 | 기대와 실제 |
| --- | --- |
| 기존 회귀 | capability·CLI·시간축·시작 가이드 46/46, DESK WAR 1/1, 두 패키지 타입 검사 통과. 실험 원문의 22/22는 46건과 겹친다. |
| 예제별 환경 | `npm --prefix examples/passage test` 20/20. 루트에서 `render.test.ts`만 직접 실행하면 `@everlight/rendering`을 찾지 못해 `ERR_MODULE_NOT_FOUND`가 났다. Passage 폴더에서 해당 TS 설정과 Vite 상대 경로를 사용하면 통과했다. |
| 추가 타입 검사 | `node node_modules/typescript/bin/tsc --noEmit -p examples/<프로젝트>/tsconfig.json`에서 passage·deskwar는 종료 0이다. rendering은 [yard-masks.test.ts 51행](../../../../examples/rendering/execution/measure/yard-masks.test.ts#L51)에서 `TS2352` 한 건으로 종료 1이다. 단언한 타입에 필요한 `individual`, `missing`, `timed`, `gpu` 등이 빠져 있다. 현재 작업 트리에서 관찰한 값이며 발생 커밋은 조사하지 않았다. |
| 공개 API 분류 | `npm run check:public-api`는 종료 1이다. 진입점 `everlight-engine/execution`과 `@everlight/rendering/integration`, worlds 30개, rendering 계열 30개가 빠졌다. 이전 [계획](development.ko.md#baseline)의 총수와 분포가 같다. 03·05에서 `publicApi.diagnostics`와 경로·이름별 양방향 차집합을 확인한다. |
| 평가 도구 단위 시험 | `node --import tsx --test --test-reporter=spec tests/capability-eval.test.ts` 24/24. 기존 채점과 집계 범위다. |
| E4 관련 모의 통합 | 이전 진행 기록(`docs/features/benchmark/progress.ko.md` 17행)의 공개 사본 누출을 아래 명령에서 다시 확인했다. 기대 종료 0, 실제 종료 1. 독립 채점과 재집계까지의 실동작은 미완료다. |

```sh
(cd evals && node --import tsx capability/self-test.ts)
git grep -nE 'capability-discovery|evals/capability|capability-eval' HEAD -- docs/features/engine-skills/proposal.ko.md
git ls-tree -r --name-only HEAD -- examples/passage docs/features/api-document/v2 docs/features/benchmark/contract.ko.md docs/features/benchmark/progress.ko.md
```

```text
The agent workspace still mentions the evaluation:
docs/features/engine-skills/proposal.ko.md
```

1. [self-test.ts 83행](../../../../evals/capability/self-test.ts#L83)은 HEAD로 [공개 사본](../../../../evals/capability/workspace.ts#L101)을 만든다. 마지막 `ls-tree`는 빈 결과였다. 이 사본에는 미추적 Passage, v2 초안과 새 벤치마크 계약·진행 기록이 없다. [제외·행 필터](../../../../evals/capability/workspace.ts#L18)에 없는 [Engine Skills 제안서](../../engine-skills/proposal.ko.md#L416)의 HEAD 7·416행이 남아 [141행](../../../../evals/capability/workspace.ts#L141)에서 중단됐다. 이 단계는 문제를 탐지했다. 원문과 검사기는 유지했다.
2. 이후 동작은 **소스 검토**로 확인했다. 준비에 성공하면 [별도 채점 사본](../../../../evals/capability/workspace.ts#L149)에 채점 파일 3개를 추가한다. [실행기](../../../../evals/capability/run.ts#L148)는 실행 종료 후 `solution/game.ts` 한 파일을 복사해 [채점](../../../../evals/capability/run.ts#L90)한다. 여러 파일의 일관된 주기별 제출, 중간 성공 뒤 최종 실패, 최초 통과 시각은 이 경로로 검증할 수 없다.
3. [기존 A/B/C](../../../../evals/capability/run.ts#L56)는 저장소·서명·사용 예의 비교다. [v2 조건](development.ko.md#evaluation)은 가이드와 예제 조회·검증 근거를 하나씩 추가한다. 기존 실험의 조건명, 패치와 색인 해시만으로는 v2의 공개 입력 전체가 같음을 보장할 수 없다. 실제 에이전트 비교 0회. 공개 사본 격리, 미커밋 입력 포함 여부와 [제출 보존 계약](../../benchmark/prompt.ko.md#공동-합격-조건)을 모의 세션에서 먼저 확인해야 한다.

<a id="questions"></a>

## 02 Max에서 결정할 항목

| 근거와 재사용할 코드 | 결정해야 할 질문 |
| --- | --- |
| **P0** · [가이드 수집](../../../../packages/capability/src/guides.ts), [공통 물 장면](../../../../examples/rendering/water/stage.ts), [단일 Everlight Skill 방향](../../engine-skills/proposal.ko.md) | 사용자가 보게 될 해안과 채집 안내는 어디에 두고, 실제 진입점과 공통 구성 중 어느 파일에서 발췌할까? Studio 관찰·공개 예제·테스트를 어떻게 구분하고 절이 이동해도 찾게 할까? |
| **P1** · [공개 심볼 추출](../../../../packages/capability/src/extract.ts), [호출 수집](../../../../packages/capability/src/examples.ts), [색인 스키마](../../../../packages/capability/src/schema.ts) | 호출 전체와 표시용 두 개를 언제 분리할까? 공개 별칭·축약 속성·설치본 인스턴스·로컬 함수의 동일성을 무엇으로 확인할까? `terrain.draw`, 지역 변수, 세 번째 호출, 동일 이름의 타 모듈에서 틀린 연결을 어떻게 거부할까? |
| **P1** · [CLI 리소스](../../../../packages/cli/src/api.ts), [등록부](../../../../packages/cli/src/index.ts#L86), [로더](../../../../packages/cli/src/node.ts#L244) | `get/find/describe example`의 필터, 정렬, 페이지와 양방향 참조를 어떻게 표현할까? 정상 빈 검색·누락·모호성·설치본 차이·이전 형식·손상·부분 자료를 구별하고 실패 시 어느 색인을 보존할까? |
| **P2** · [기능 계약](../../../../packages/rendering/src/ir/feature.ts), [계획 검사](../../../../packages/rendering/src/compile/inspect.ts), [기록 장치](../../../../packages/rendering/src/device/recording.ts), [게임 시험](../../../../examples/deskwar/battle.test.ts#L76) | `ground` 생략·미확인·활성, 의도한 실패와 실행 성공, 보유와 지급을 어느 근거로 구분할까? 셰이더·엔진·검사기·장치가 바뀌면 어떤 관측을 다시 얻어야 할까? 읽기 전용 조회가 예제를 실행하지 않게 할 경계는 어디인가? |
| **E4와 04** · [격리와 제출](../../../../evals/capability/workspace.ts), [기존 평가 계약](../../benchmark/prompt.ko.md#공동-합격-조건) | 동일한 공개 예제 묶음과 각 조건의 차이를 어떻게 증명할까? 격리, 제출 간격, 최초·최종 통과, 근거 없는 주장 집계, 독립 T1~T3 판정과 시간·토큰 예산을 어떻게 검증할까? |

이 항목은 [02의 결정 입력](prompt.ko.md#contract)이다. 현재 결과로 확인한 범위는 공개 기능 탐색, 조합을 안내할 자료의 누락, 두 도메인의 실행 대조까지다. 에이전트가 의도를 해석하고 선택할 때 어느 정도 개선되는지는 04 실측 전에 판정할 수 없다.
