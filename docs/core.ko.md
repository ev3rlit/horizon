# Astra Engine Core · v0.3.0

데스크톱 UI와 GPU 백엔드에 독립적인 ESM 라이브러리입니다. 빌드한 tarball을 로컬 프로젝트에 설치합니다. 런타임 의존성은 데이터 검증용 Zod와 오류 위치를 찾기 위한 jsonc-parser입니다. npm에 게시하지 않는 로컬 패키지입니다. 저장소에서 `npm run package:core`를 실행하고 `artifacts/`에 만들어진 파일을 사용할 프로젝트로 복사하세요.

```sh
npm install ./astra-engine-0.3.0.tgz
```

Node.js 24에서 다음 코드를 `survey.mjs`로 저장하고 `node survey.mjs`로 실행할 수 있습니다.

```js
import { readFileSync } from 'node:fs'
import { parseWorld, compile, evaluate } from 'astra-engine/core'

const path = import.meta.resolve('astra-engine/worlds/01-boreal.json')
const world = parseWorld(readFileSync(new URL(path), 'utf8'))
const geometry = compile(world)
const frame = evaluate(world, 9)

console.log(world.name, frame.pose.eye)
console.log(geometry.terrain.indices.length / 3, geometry.sections.length)
```

기본 예제의 9초 위치는 `[-361, 265, 1160]`이며 지형 삼각형은 294,912개, 구조물 단면은 3,351개입니다. `compile`은 형상과 노이즈 데이터를 만듭니다. 매 프레임에는 `evaluate`를 호출하면 됩니다.

여러 월드를 교체하려면 `Renderer` 계약을 구현하고 `new Runtime(renderer, compileExample)`을 생성합니다. 번들의 `examples/compile.mjs`에서 표고가 있는 월드와 없는 월드를 모두 처리하는 함수를 볼 수 있습니다. `await runtime.load(jsonText)`로 월드를 올리고 `runtime.clock.seek(9)`, `runtime.draw()`를 차례로 호출합니다. 사용이 끝나면 `await runtime.dispose()`로 정리합니다. `examples/headless.mjs`는 단일 호스트에서 열 월드를 차례로 엽니다.

이 패키지는 네이티브 코드와 Three.js를 포함하지 않습니다. 3D 화면이 필요하면 전체 소스의 `src/three` 구현을 참고하세요.

## 표고 자료를 사용한 촬영 경로 검사

같은 프로젝트에 다음 코드를 `relief.mjs`로 저장하고 `node relief.mjs`로 실행합니다. 이 예제는 패키지의 공개 경로 두 개를 통해 월드와 표고를 각각 읽습니다. `compile`의 세 번째 인자로 압축 해제한 격자를 전달합니다. 지형 ID가 다른 격자를 주거나 필요한 표고를 빠뜨리면 오류를 반환합니다.

```js
import { readFile } from 'node:fs/promises'
import { parseWorld, compile, decodeElevation, surveyCamera, terrainProbe } from 'astra-engine/core'

const asset = (file) => new URL(import.meta.resolve('astra-engine/worlds/' + file))
const w = parseWorld(await readFile(asset('05-landmannalaugar.json'), 'utf8'))
const id = w.terrain.elevation.id
const bytes = await readFile(asset('relief/' + id + '.r16.gz'))
const grid = await decodeElevation(id, bytes)
const { terrain } = compile(w, w.render.terrainCells, grid)
const report = surveyCamera(w, terrain)
console.log(w.name, report.frames, report.minimum.meters.toFixed(3))
const [x, , z] = w.camera[0].eye
console.log(terrainProbe(terrain, x, z))
```

기본 경로는 721개 표본, 최소 지면 간격 3.920 m입니다. `terrainProbe`는 해당 지형 삼각형의 세 꼭짓점, 지면 높이 `bed`, 면 경사 `slope`(도), 수평 최장 변 `span`(m)을 반환합니다. 높이만 필요하면 `surfaceAt(terrain, x, z)`를 씁니다. 로드가 완료된 런타임에서는 `runtime.terrain.probe(x,z)`, `bed(x,z)`, `floor(x,z)`로 현재 지형을 조회할 수 있습니다. `floor`는 물과 지면 중 높은 쪽을 선택합니다. 월드를 교체한 뒤에는 새 `runtime.terrain`을 사용하세요.

`07-wadi-rum.json`처럼 `terrain.elevation.dunes.bankHeight`가 있는 월드에서는 `terrain.sandBudget`이 정점별 이동량 `offsets`(m), 침식량 `removed`와 퇴적량 `deposited`(m³)를 제공합니다. 런타임에서 `runtime.terrain.sand?.offset(x, z)`를 호출하면 같은 삼각형 안에서 보간한 이동량을 읽습니다. 양수는 퇴적, 음수는 침식입니다. `heightSampler`는 재분배 전의 절차적 높이를 반환합니다. 바위 접지와 카메라에는 최종 지표를 읽는 `surfaceAt`이나 `floor`를 사용하세요.

데스크톱의 촬영 위치 이동과 같은 동작은 `runtime.placeCamera(x, z, 1.7)`로 시작합니다. 적용 후 `runtime.draw()`를 호출합니다. 표고 범위는 두 축 각각 ±16,000 m입니다. 자료 배포에는 패키지의 `worlds/relief/NOTICE.txt`를 포함해 출처와 가공 고지를 유지해야 합니다.

### 긴 이동 경로에 맞춘 삼각형 분포

적응형 표고 지형에서 촬영할 두 지점 사이를 자세하게 만들려면 `terrain.elevation.detailLine`을 사용합니다. 두 끝점의 좌표는 `[x, z]`, 단위는 m입니다. `radius`는 세분화 밀도를 결정하는 기준 거리입니다. 128~2,048 m 사이의 값으로 설정합니다. 낮출수록 선 가까이에 삼각형을 집중합니다. `terrainCells`가 정하는 월드 전체 예산을 나눠 쓰므로 다른 곳의 지표 높이도 달라질 수 있습니다.

`lineFromTrack`은 첫 카메라와 마지막 카메라의 X, Z를 1 m 단위로 반올림한 **선분**을 돌려줍니다. 두 점이 겹치거나 좌표가 ±14,500 m 밖이면 `undefined`입니다. 굽은 경로의 중간 키는 따르지 않습니다. 아래 예시는 시작점과 끝점이 다른 경우에만 기존 설정을 교체합니다.

```js
import { readFileSync } from 'node:fs'
import { lineFromTrack, parseWorld, serializeWorld } from 'astra-engine/core'

const path = new URL(import.meta.resolve('astra-engine/worlds/03-krossa.json'))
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
import { compile, decodeElevation, parseWorld } from 'astra-engine/core'

const asset = (file) => new URL(import.meta.resolve('astra-engine/worlds/' + file))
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

### 정밀 표고와 산지 표면 읽기

`09-black-mountains.json`의 중앙 지형은 `relief/black.r16.gz`와 `relief/detail/black.r16.gz`를 함께 사용합니다. 위 예제에서 중앙 격자를 `await decodeElevation(field.id, await readFile(asset('relief/' + file)), await readFile(asset('relief/detail/' + file)))`로 읽으세요. `examples/compile.mjs`의 `readSurvey(field)`는 `field.piedmont.inset`이 있을 때만 세 번째 인자를 준비합니다. 원경은 위와 같습니다.

`compile`로 한 번 만든 지형에 `substrateAt(terrain, x, z)`를 호출하면 최종 삼각형에서 보간한 `rock`, `gravel`, `sand`, `earth`의 바탕 비율과 지면 이동량 `offset`(m)을 얻습니다. 지표 재질이 있는 월드에 한해 `runtime.terrain.piedmont.sample(x, z)`로도 같은 값을 읽습니다. `terrain.piedmont.budget`과 `runtime.terrain.piedmont.budget`은 분석 격자에서 계산한 침식·퇴적·잔류·유출 부피(m³)입니다. 별도로 적용되는 융기와 바람은 포함하지 않습니다.

시드 변경으로 촬영 경로와 북마크를 새 지면에 맞출 때는 이전 월드가 열린 상태에서 `await runtime.load(nextJson, { fitSurvey: true })`를 호출합니다. 성공한 뒤 `serializeWorld(runtime.world)`를 저장하면 보정된 시점이 남습니다. 수직 좌표를 유지하려면 일반 로드를 사용하세요. [생성 조건과 비교 방법](https://github.com/ev3rlit/horizon/blob/terrain/economical-ranges/docs/mountains.ko.md)에서 실측 기준과 시드 변형을 구분해 설명합니다.

## 길을 따라 189 m 지점의 지면과 렌즈 구하기

아래 코드는 `astra-engine/core`를 설치한 Node.js에서 실행할 수 있습니다. 첫 지점으로부터 189 m는 수평면을 따라 측정한 길이입니다. 보행 시점에는 실제로 만들어진 지형의 삼각형을 사용합니다. 북마크에 넣을 `eye`, `target`, 수직 `fov`를 그대로 얻습니다.

```js
import { readFile } from 'node:fs/promises'
import { compile, decodeElevation, parseWorld, surfaceAt, trailGuide } from 'astra-engine/core'

const read = (file) => readFile(new URL(import.meta.resolve('astra-engine/worlds/' + file)))
const world = parseWorld((await read('06-skye.json')).toString('utf8'))
const { id, trail } = world.terrain.elevation
const grid = await decodeElevation(id, await read('relief/' + id + '.r16.gz'))
const { terrain } = compile(world, world.render.terrainCells, grid)
const guide = trailGuide(trail)
const floor = (x, z) => surfaceAt(terrain, x, z)
const pose = guide.pose(189, floor, { height: 1.7, fov: 40 })
const back = guide.pose(189, floor, { height: 1.7, fov: 40, reverse: true })
console.log(guide.length, pose, back)
```

[길 생성과 지표 맞춤](https://github.com/ev3rlit/horizon/blob/terrain/economical-ranges/docs/ranges.ko.md)에 접선 길이와 종단 경사 제어를 설명했습니다. `guide.nearest(x, z)`는 지나온 거리 `station`과 길 중심까지의 평면 거리 `distance`를 m로 반환합니다. 임의의 위치에서 `Runtime.followTrail(true)`를 호출하면 가장 가까운 지점을 기준으로 걷기를 시작합니다.

`extendCamera`는 기존 경로를 따라가다 원하는 자세에 도착하는 구간을 추가합니다. 위 예제에서 불러온 `world`, `terrain`으로 다음 코드를 이어서 실행하세요.

```js
const { extendCamera, surveyCamera: survey, serializeWorld: encode } = await import('astra-engine/core')
const to = world.bookmarks.find((m) => m.id === 'aerie')
const extended = extendCamera(world, to, { seconds: 26, side: -45 })
console.log(extended.camera.length, survey(extended, terrain))
const saved = encode(extended)
```

새 파일은 `saved` 문자열로 저장합니다. 지형과 시드는 그대로이므로 지면 검사는 처음 만든 메시를 재사용합니다. `extendCamera`가 반환하는 것은 월드 데이터입니다. 지표와 카메라 사이의 간격 검사는 호출자가 별도로 실행합니다. [접선을 유지하는 방법과 60초 예제](https://github.com/ev3rlit/horizon/blob/terrain/economical-ranges/docs/camera-extend.ko.md)도 참고하세요.

## 구름 그림자와 태양 방향

툰드라의 `environment.cloudBase`는 구름 밑면의 월드 Y 좌표입니다. −500~6,000 m 사이에서 조절합니다. 생략하면 880 m이고 구름층은 그 위로 840 m까지 이어집니다. `evaluate`가 돌려주는 `frame.cloudBase`는 기본값까지 반영한 수치입니다. 구름 그림자를 계산하는 예제도 같은 높이를 씁니다. 낮은 안개의 중심은 `environment.mist.height`로 독립적으로 조절합니다.

배포한 코어의 `examples/cloud-light.mjs`로 GPU 없이 지표에 도달할 직사광의 비율을 추정할 수 있습니다. 아래 두 번째 명령은 터미널의 현재 경로에서 월드를 열고 두 번째 인자로 북마크를 찾습니다.

```sh
node node_modules/astra-engine/examples/cloud-light.mjs
node node_modules/astra-engine/examples/cloud-light.mjs node_modules/astra-engine/worlds/03-krossa.json braids
```

기본 파일은 패키지에 포함된 Krossá입니다. 첫 북마크 전경·중경·원경에서 구름을 통과하는 직사광 비율은 0.815, 0.993, 0.703으로 추정됩니다. 구름 그림자를 먼 쪽으로 옮기려고 방위각 102°와 고도 19°를 사용하면 각각 0.818, 0.463, 0.232입니다. 지형의 그림자와 법선, 시선 방향은 최종 렌더에서 확인하세요. `lightMeter(noise)`는 예제에서 내보내는 함수입니다. `compile`이 만든 `noise`를 전달하고 반환된 함수에 월드 절대 좌표와 `evaluate` 결과를 줍니다.

## 편집용 재로드

`runtime.load(jsonText, true)`는 재생 위치와 자유 카메라를 유지합니다. `Stage`의 선택적 콜백 `canReuse(next: World): boolean`이 참을 반환하면 기존 스테이지의 `draw(frame)`을 호출하고 컴파일과 prepare를 건너뜁니다. 컴파일러 출력과 백엔드 자원이 모두 유효할 때만 참을 반환하세요. 예를 들어 사용자 컴파일러가 카메라 위치로 지형을 생성한다면 카메라 변경도 재생성 조건입니다.

콜백을 생략하면 재로드마다 전체 경로를 실행합니다. `runtime.load(jsonText)`는 항상 전체 생성과 첫 프레임 검증을 수행합니다. 처음 준비한 자료를 캡처하는 백엔드에서는 매 프레임 바뀌는 값을 `Frame`에서 읽어야 합니다.

## 기존 호스트에 연결하기

`Renderer` 구현에는 장면을 만드는 `prepare`, 크기를 결정하는 `resize`, 장치를 정리하는 `dispose`가 필요합니다. 장면은 `Stage.draw`와 `Stage.dispose`를 제공합니다. PNG가 필요할 때만 `Renderer.capture`를 구현합니다. TypeScript 선언도 tarball에 들어갑니다.

```ts
import { Runtime, compile, type Renderer } from 'astra-engine/core'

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

## 좌표와 시간

오른손 좌표계, +Y 위, −Z 정면, 미터와 초를 씁니다. 카메라는 위치와 월드 공간 주시점 및 수직 화각(도)을 받습니다. 수평 화각 자료를 옮길 때는 `verticalFov(horizontal, width / height)`를 사용합니다. 표준 시간 격자는 초당 24프레임이고 필요하면 `frameAt(index, rate)`로 다른 비율을 명시합니다.


## GPU 없이 경로 검사하기

```sh
node node_modules/astra-engine/examples/check-world.mjs ./edited.json --frame=240 --json
```

이 예제는 파일과 지정 프레임을 검증하고, `surveyCamera(world, geometry.terrain)`로 편집기에서 선택 가능한 프레임을 순회합니다. 반환값의 `minimum`은 최소 수직 간격과 프레임 번호, 표면 종류입니다. 지형 밖에만 머문 경로에서는 null입니다. `outside`, `submerged`, `noDirection`에는 각각 지형 범위 밖, 지형 또는 수면과 접촉하거나 그 아래에 있는 시점, 1cm 미만의 시선 길이를 관측한 첫 프레임과 횟수를 기록합니다. 해당 표본이 없으면 null입니다. 건물이나 바위와의 충돌 및 프레임 사이의 경로는 검사 대상에 포함하지 않습니다.
