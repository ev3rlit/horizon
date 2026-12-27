# Everlight Engine Core · v0.2.0

여러 게임 월드를 함께 실행하려면 [선언형 공개 API](../../features/declaration-api/README.md)에서 시작하세요. `everlight-engine`의 `runtime`, `world`, `entity`, `component`로 만든 프로젝트를 JSON으로 저장하고 CLI와 `everlight-mcp`에서 검증할 수 있습니다.

게임 규칙과 시간축은 `everlight-engine/composition`에서 가져옵니다. [함수 합성 사용 가이드](../language/composition.ko.md)의 첫 예제는 로컬 패키지만 설치해도 실행할 수 있습니다.

데스크톱 UI와 GPU 백엔드에 독립적인 ESM 라이브러리입니다. 데이터 검증에 Zod, 오류 위치에 jsonc-parser, 달력 계산에 temporal-polyfill을 사용합니다. `everlight-engine/authoring`과 `everlight-inspect`에서만 YAML 파서를 사용합니다. npm에 게시하지 않는 로컬 패키지입니다. 저장소에서 `npm run package:core`를 실행하고 `artifacts/`에 만들어진 파일을 사용할 프로젝트로 복사하세요.

[시간과 게임 데이터](../language/time-and-data.ko.md)에는 `everlight-engine/time`, `everlight-engine/game-data` 예제와 `everlight-data` CLI 사용법이 있습니다. 원본 데이터를 변환할 때만 Go 도구 체인이 필요합니다.

```sh
npm install ./everlight-engine-0.2.0.tgz
npm exec -- everlight-inspect --help
```

Node.js 24에서 다음 코드를 `survey.mjs`로 저장하고 `node survey.mjs`로 실행할 수 있습니다.

```js
import { readFileSync } from 'node:fs'
import { parseWorld, compile, evaluate } from 'everlight-engine/core'

const path = import.meta.resolve('everlight-engine/worlds/01-boreal.json')
const world = parseWorld(readFileSync(new URL(path), 'utf8'))
const geometry = compile(world)
const frame = evaluate(world, 9)

console.log(world.name, frame.pose.eye)
console.log(geometry.terrain.indices.length / 3, geometry.sections.length)
```

기본 예제의 9초 위치는 `[-361, 265, 1160]`이며 지형 삼각형은 294,912개, 구조물 단면은 3,351개입니다. `compile`은 형상과 노이즈 데이터를 만듭니다. 매 프레임에는 `evaluate`를 호출하면 됩니다.

여러 월드를 교체하려면 `Renderer` 계약을 구현하고 `new Runtime(renderer, compileExample)`을 생성합니다. 번들의 `examples/compile.mjs`에서 표고가 있는 월드와 없는 월드를 모두 처리하는 함수를 볼 수 있습니다. `await runtime.load(jsonText)`로 월드를 올리고 `runtime.clock.seek(9)`, `runtime.draw()`를 차례로 호출합니다. 사용이 끝나면 `await runtime.dispose()`로 정리합니다. `examples/headless.mjs`는 단일 호스트에서 11개 월드를 교체합니다.

[사막과 산맥의 배치 예제](../../features/ta/landscape-guide.ko.md)는 `terrainProbe(geometry.terrain, x, z)`의 `shelter`, `runoff`, `windShadow`를 사용합니다. 제공되지 않은 속성은 생략합니다. 직접 `generateParts`를 호출할 때 식생만 바꾸면 `windShadow`, 너덜만 바꾸면 `shelter`와 `runoff`를 기존 지형의 위치·위상과 함께 넘깁니다. 편집기의 `terrain.probe`도 같은 보간 결과를 사용합니다.

[3D 씬 가이드](../presentation/scene.ko.md)에서 모델과 재질을 공유하고 게임 신호로 카메라와 캐릭터를 움직이는 방법을 설명합니다. `everlight-engine/scene`에서 씬을 컴파일하고 렌더러 없이 상태를 검사할 수 있습니다.

공간 변환과 거리 계산에 쓰는 Three.js의 CPU 수학 코드만 번들에 포함합니다. 네이티브 코드나 렌더러를 설치하지 않고도 Node.js에서 형상을 만들고 검사할 수 있습니다. 3D 화면이 필요하면 전체 소스의 `packages/rendering` 구현을 참고하세요.

## 지형 분석

공개 코어의 `analysisRegion(x, z, span)`으로 범위를 지정하고 `sampleTerrainGrid(bed, region, side)`로 셀 중심의 높이를 읽습니다. `analyzeTerrain(grid, heading)`은 경사각, 내리막 방위, 높이 라플라시안, 하류 인덱스, 집수 셀 수와 바람 노출을 반환합니다. [예제와 16비트 내보내기](../../features/ta/analysis-guide.ko.md)에서 좌표계와 단위를 확인하세요.

## 표고 자료를 사용한 촬영 경로 검사

같은 프로젝트에 다음 코드를 `relief.mjs`로 저장하고 `node relief.mjs`로 실행합니다. 이 예제는 패키지의 공개 경로에서 월드와 두 종류의 표고를 읽습니다. `compile`의 세 번째 인자에 중앙 격자를, 네 번째에 원경 격자를 전달합니다. 지형 ID가 다른 격자를 주거나 필요한 표고를 빠뜨리면 오류를 반환합니다.

```js
import { readFile } from 'node:fs/promises'
import { parseWorld, compile, decodeElevation, surveyCamera, terrainProbe } from 'everlight-engine/core'

const asset = (file) => new URL(import.meta.resolve('everlight-engine/worlds/' + file))
const w = parseWorld(await readFile(asset('05-landmannalaugar.json'), 'utf8'))
const id = w.terrain.elevation.id
const bytes = await readFile(asset('relief/' + id + '.r16.gz'))
const grid = await decodeElevation(id, bytes)
const outer = await readFile(asset('relief/surround/' + id + '.r16.gz'))
const wide = await decodeElevation(id + '-surround', outer)
const { terrain } = compile(w, w.render.terrainCells, grid, wide)
const report = surveyCamera(w, terrain)
console.log(w.name, report.frames, report.minimum.meters.toFixed(3))
const [x, , z] = w.camera[0].eye
console.log(terrainProbe(terrain, x, z))
```

기본 경로는 721개 표본, 최소 지면 간격 5.679 m입니다. `terrainProbe`는 해당 지형 삼각형의 세 꼭짓점, 지면 높이 `bed`, 면 경사 `slope`(도), 수평 최장 변 `span`(m)을 반환합니다. 높이만 필요하면 `surfaceAt(terrain, x, z)`를 씁니다. 로드가 완료된 런타임에서는 `runtime.terrain.probe(x,z)`, `bed(x,z)`, `floor(x,z)`로 현재 지형을 조회할 수 있습니다. `floor`는 물과 지면 중 높은 쪽을 선택합니다. 월드를 교체한 뒤에는 새 `runtime.terrain`을 사용하세요.

데스크톱의 촬영 위치 이동과 같은 동작은 `runtime.placeCamera(x, z, 1.7)`로 시작합니다. 적용 후 `runtime.draw()`를 호출합니다. 표고 범위는 두 축 각각 ±16,000 m입니다. 자료 배포에는 패키지의 `examples/studio/worlds/relief/NOTICE.txt`를 포함해 출처와 가공 고지를 유지해야 합니다.

### 카메라 투영

월드에 `projection`을 생략하면 각 키프레임의 세로 시야각 `fov`를 보간합니다. 고정 렌즈는 카메라의 위치·주시점 트랙과 독립적으로 합성합니다. 기존 버전 1 월드의 키프레임과 북마크에는 계속 `fov`를 저장합니다. 고정 렌즈를 제거하면 이 값이 다시 적용됩니다.

```js
import { compileProjection, orthographic, override, perspective, projection, world } from 'everlight-engine/core'

const overhead = world('Overhead', w, projection(orthographic(16)))
const portrait = world('Portrait', overhead, override(projection(orthographic(10))))
const close = world('Close', overhead, override(projection(perspective(35))))
const gate = compileProjection(overhead.projection, 16 / 9, { near: 0.1, far: 100 })
```

위 예시의 `w`는 투영 방식이 지정되지 않은 기존 월드입니다. 월드 JSON에서 `"projection": { "kind": "orthographic", "height": 16 }`은 세로 16m를 뜻합니다. 가로 길이는 세로 길이와 화면비의 곱이며 카메라로부터의 거리에 영향을 받지 않습니다. `perspective(35)`는 세로 시야각 35°를 뜻합니다. 시야각은 0° 초과 180° 미만입니다.

`compileProjection`은 화면비와 클리핑 거리(m)를 검증하고 로컬 −Z 방향의 대칭 투영 범위를 반환합니다. 직교 투영에서는 가까운 면의 거리로 0도 쓸 수 있습니다. 먼 면은 항상 가까운 면보다 멀어야 합니다. 오류를 데이터로 처리하려면 `compileProjectionResult`를 사용합니다. 월드의 투영 방식을 바꿀 때는 `runtime.load(next, true)`로 새 렌더링 단계를 준비합니다. 화면 크기가 바뀌면 같은 렌즈를 새 화면비로 다시 계산합니다.

### 긴 이동 경로에 맞춘 삼각형 분포

적응형 표고 지형에서 촬영할 두 지점 사이를 자세하게 만들려면 `terrain.elevation.detailLine`을 사용합니다. 두 끝점의 좌표는 `[x, z]`, 단위는 m입니다. `radius`는 세분화 밀도를 결정하는 기준 거리입니다. 128~2,048 m 사이의 값으로 설정합니다. 낮출수록 선 가까이에 삼각형을 집중합니다. `terrainCells`가 정하는 월드 전체 예산을 나눠 쓰므로 다른 곳의 지표 높이도 달라질 수 있습니다.

`lineFromTrack`은 첫 카메라와 마지막 카메라의 X, Z를 1 m 단위로 반올림한 **선분**을 돌려줍니다. 두 점이 겹치거나 좌표가 ±14,500 m 밖이면 `undefined`입니다. 굽은 경로의 중간 키는 따르지 않습니다. 아래 예시는 시작점과 끝점이 다른 경우에만 기존 설정을 교체합니다.

```js
import { readFileSync } from 'node:fs'
import { lineFromTrack, parseWorld, serializeWorld } from 'everlight-engine/core'

const path = new URL(import.meta.resolve('everlight-engine/worlds/03-krossa.json'))
const world = parseWorld(readFileSync(path, 'utf8'))
const line = lineFromTrack(world.camera)
if (line && world.terrain.elevation?.sampling === 'adaptive') {
  world.terrain.elevation.detailLine = line
  console.log(serializeWorld(world))
}
```

구간은 저장된 월드의 일부입니다. 이후 카메라를 움직이거나 키를 편집해도 지형이 자동으로 변하지 않습니다. 필요할 때 함수를 다시 호출해 구간을 갱신하세요. `compile`로 새 메시를 만들고 `surveyCamera`로 지면과 수면 위의 여유를 다시 확인하세요.

### 중앙 지형과 원경 함께 그리기

`terrain.elevation.surround`를 켜면 `compile`의 네 번째 인자로 원경 격자를 전달합니다. 압축 해제할 때 ID에 `-surround`를 붙입니다. 두 표고 자료를 잘못된 순서로 전달하면 로드가 실패합니다. 데스크톱 워커와 `examples/compile.mjs`에서는 이 과정을 처리합니다.

```js
import { readFile } from 'node:fs/promises'
import { compile, decodeElevation, parseWorld } from 'everlight-engine/core'

const asset = (file) => new URL(import.meta.resolve('everlight-engine/worlds/' + file))
const world = parseWorld(await readFile(asset('03-krossa.json'), 'utf8'))
const field = world.terrain.elevation
field.surround = true
const file = field.id + '.r16.gz'
const centre = await decodeElevation(field.id, await readFile(asset('relief/' + file)))
const wide = await decodeElevation(field.id + '-surround', await readFile(asset('relief/surround/' + file)))
const { terrain } = compile(world, world.render.terrainCells, centre, wide)
const draw = terrain.surround ?? terrain
console.log('추가 정점', (draw.positions.length - terrain.positions.length) / 3)
```

`terrain`에는 중앙 32 km 지형, `terrain.surround`에는 이를 포함한 80 km 지형이 들어 있습니다. 지면 높이와 경로 검사는 항상 `terrain`을 씁니다. 원경을 지원하는 백엔드는 위의 `draw`에서 정점과 인덱스, 적설 마스크를 꺼내 한 번 그리면 됩니다. 수면도 같은 삼각형 위에 생성합니다. 두 지형의 배열은 같은 메모리를 공유합니다. 워커에서 버퍼를 넘길 때 각 버퍼를 한 번만 전송하세요.

## 구름 그림자와 태양 방향

툰드라와 사막의 `environment.cloudBase`는 구름 밑면의 월드 Y 좌표입니다. −500~6,000 m 사이에서 조절합니다. 생략하면 880 m이고 구름층은 그 위로 840 m까지 이어집니다. `evaluate`가 돌려주는 `frame.cloudBase`는 기본값까지 반영한 수치입니다. 구름 그림자를 계산하는 예제도 같은 높이를 씁니다. 낮은 안개의 중심은 `environment.mist.height`로 독립적으로 조절합니다.

배포한 코어의 `examples/cloud-light.mjs`로 GPU 없이 지표에 도달할 직사광의 비율을 추정할 수 있습니다. 아래 두 번째 명령은 터미널의 현재 경로에서 월드를 열고 두 번째 인자로 북마크를 찾습니다.

```sh
node node_modules/everlight-engine/examples/cloud-light.mjs
node node_modules/everlight-engine/examples/cloud-light.mjs node_modules/everlight-engine/worlds/03-krossa.json braids
```

기본 파일은 패키지에 포함된 Krossá입니다. 첫 북마크 전경·중경·원경에서 구름을 통과하는 직사광 비율은 0.815, 0.993, 0.703으로 추정됩니다. 구름 그림자를 먼 쪽으로 옮기려고 방위각 102°와 고도 19°를 사용하면 각각 0.818, 0.463, 0.232입니다. 지형의 그림자와 법선, 시선 방향은 최종 렌더에서 확인하세요. `lightMeter(noise)`는 예제에서 내보내는 함수입니다. `compile`이 만든 `noise`를 전달하고 반환된 함수에 월드 절대 좌표와 `evaluate` 결과를 줍니다.

## 편집용 재로드

`runtime.load(jsonText, true)`는 재생 위치와 자유 카메라를 유지합니다. `Stage`의 선택적 콜백 `canReuse(next: World): boolean`이 참을 반환하면 기존 스테이지의 `draw(frame)`을 호출하고 컴파일과 prepare를 건너뜁니다. 컴파일러 출력과 백엔드 자원이 모두 유효할 때만 참을 반환하세요. 예를 들어 사용자 컴파일러가 카메라 위치로 지형을 생성한다면 카메라 변경도 재생성 조건입니다.

콜백을 생략하면 재로드마다 전체 경로를 실행합니다. `runtime.load(jsonText)`는 항상 전체 생성과 첫 프레임 검증을 수행합니다. 처음 준비한 자료를 캡처하는 백엔드에서는 매 프레임 바뀌는 값을 `Frame`에서 읽어야 합니다.

## 기존 호스트에 연결하기

`Renderer` 구현에는 장면을 만드는 `prepare`, 크기를 결정하는 `resize`, 장치를 정리하는 `dispose`가 필요합니다. 장면은 `Stage.draw`와 `Stage.dispose`를 제공합니다. PNG가 필요할 때만 `Renderer.capture`를 구현합니다. TypeScript 선언도 tarball에 들어갑니다.

```ts
import { Runtime, compile, type Renderer } from 'everlight-engine/core'

async function still(renderer: Renderer, source: string) {
  const runtime = new Runtime(renderer, async world => compile(world))
  try {
    renderer.resize(1920, 800)
    await runtime.load(source, { frame: 240 })
    return await runtime.capture({ frame: 240, quality: 'reference' })
  } finally {
    await runtime.dispose()
  }
}
```

`load(source, { frame: 240 })`은 경로 카메라를 10초에 정지시키고 이 시점으로 첫 화면을 그립니다. 내장 Krossá의 경우 `load(source, { bookmark: 'braids' })`로 북마크에 기록한 시각과 자유 시점을 함께 불러올 수 있습니다. 두 형식 모두 요청한 시점으로 첫 제출까지 성공해야 기존 월드를 교체합니다. 시작 시점과 편집 상태 유지 옵션은 각각 따로 씁니다.

열린 월드에서는 `seekFrame(240)`으로 경로의 해당 시각에 정지하거나 `recall('braids')`로 북마크를 복원하고 `draw()`로 그립니다. `frameAt(240)`은 현재 시점에 영향을 주지 않는 평가입니다. `capture`의 기본 자세는 경로의 해당 프레임이고 `manual: true`를 주면 현재 자유 시점을 사용할 수 있습니다. 반환값은 PNG 바이트입니다. 미리보기 크기를 쓸 때는 `quality: 'preview'`를 사용합니다.

렌더러를 직접 구현할 때는 `capture(stage, frame, restore, size)`의 두 프레임을 읽기 전용으로 다룹니다. `size`가 없고 `frame === restore`이면 저장용 프레임을 그린 직후가 원래 화면과 같으므로 복원용 렌더를 생략할 수 있습니다. 크기를 바꾸거나 두 객체가 다르면 저장 직후 원래 화면으로 돌아옵니다.

`runtime.update(source)`는 자원 교체가 필요 없을 때 즉시 문서를 교체하고 true를 반환합니다. 다음 프레임 제출은 호스트가 담당합니다. false면 `await runtime.load(source, true)`를 사용합니다. 실시간 호스트에서 무거운 작업을 분리하려면 생성 함수에 전달되는 `AbortSignal`을 따르세요. 새 요청이 앞선 요청을 밀어낸 경우 `load`의 결과는 false입니다. 검증 오류와 생성 실패는 예외로 전달됩니다.

`Stage.edit`을 구현한 경우 세 번째 생성 인자로 마지막 확정 자료와 키가 전달됩니다. `changedParts`와 `generateParts`로 필요한 결과만 교체합니다. 첫 제출까지 이전 자료를 보존하고 제출 결과에 따라 `commit` 또는 `rollback`합니다. 코어는 특정 GPU 자원의 수명이나 복사 비용을 추측하지 않습니다.

새 `Stage`를 게시하기 전에 비동기 검사가 필요하면 `ready?: Promise<void>`를 제공합니다. 코어는 검사를 기다리는 동안 이전 장면을 그릴 수 있습니다. 검사가 거부되거나 더 최근의 요청이 들어오면 새 장면을 폐기합니다. 종료 시 대기 중인 검사를 정리한 뒤 렌더러를 닫습니다. 기존 장면을 직접 수정하는 `Stage.edit`는 동기 작업입니다.

## 재질 자동 관리

`materialWorld(world)`는 원본 문서를 바꾸지 않고 렌더링에 적용할 설정을 반환합니다. `materialBudget(world.render.materialStreaming, scanMiB)`는 전체 한도와 스캔 및 일반 재질에 배정할 바이트를 반환합니다. 기본값은 자동이고 `false`로 끌 수 있습니다. 직접 구현한 렌더러는 수요 평가와 GPU 할당을 연결해야 합니다. 기본 ThreeRenderer에는 이 연결이 포함됩니다.

[기본 설정과 PBR 모델 216개 측정](../studies/rendering/material-streaming.ko.md)

## 스캔 텍스처 예산

`TextureBudget`은 GPU 없이도 사용할 수 있습니다. 장면마다 한 개를 두고 같은 맵을 사용하는 인스턴스와 반사 패스에는 같은 키를 부여합니다. 예산, 고정 비용과 요청 크기는 바이트 단위입니다. `mipBytes`는 기본값으로 RGBA8의 전체 밉 체인을 계산합니다.

```js
import { TextureBudget, mipBytes } from 'everlight-engine/core'

const pool = new TextureBudget(136 * 2 ** 20, 15 * (mipBytes(256) + 4))
const plan = pool.plan([{
  key: 'basalt',
  bytes: 2 * mipBytes(2048) + mipBytes(1024),
  visible: 450,
  predicted: 510,
}])
```

매 프레임 전체 수요를 전달합니다. `visible`과 `predicted`는 현재와 예측 중요도이며 0은 수요가 없다는 뜻입니다. `admitted`에는 기존 예약을 포함해 사용 가능한 키가 들어갑니다. 로더는 새로 필요한 키만 읽고 `retire`에 든 키는 마지막 혼합과 바인딩 해제, 자원 폐기를 마친 뒤 `pool.release(key)`로 반환합니다. `waiting`은 반환을 기다리는 수, `denied`는 예산 밖으로 밀린 수입니다. 다음 프레임에서 다시 평가합니다.

[월드 설정과 측정 결과](../studies/rendering/texture-budget.ko.md) · [Three.js 연결부](../../../src/three/virtual/scan-budget.ts)

## 좌표와 시간

오른손 좌표계, +Y 위, −Z 정면, 미터와 초를 씁니다. 카메라는 위치와 월드 공간 주시점 및 수직 화각(도)을 받습니다. 수평 화각 자료를 옮길 때는 `verticalFov(horizontal, width / height)`를 사용합니다. 표준 시간 격자는 초당 24프레임이고 필요하면 `frameAt(index, rate)`로 다른 비율을 명시합니다.


## GPU 없이 경로 검사하기

```sh
node node_modules/everlight-engine/examples/check-world.mjs ./edited.json --frame=240 --json
```

이 예제는 파일과 지정 프레임을 검증하고, `surveyCamera(world, geometry.terrain)`로 편집기에서 선택 가능한 프레임을 순회합니다. 반환값의 `minimum`은 최소 수직 간격과 프레임 번호, 표면 종류입니다. 지형 밖에만 머문 경로에서는 null입니다. `outside`, `submerged`, `noDirection`에는 각각 지형 범위 밖, 지형 또는 수면과 접촉하거나 그 아래에 있는 시점, 1cm 미만의 시선 길이를 관측한 첫 프레임과 횟수를 기록합니다. 해당 표본이 없으면 null입니다. 건물이나 바위와의 충돌 및 프레임 사이의 경로는 검사 대상에 포함하지 않습니다.
