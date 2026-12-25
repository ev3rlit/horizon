# Everlight 3D 씬

`everlight-engine/scene`에서 모델과 재질을 등록하고, 그 자원을 사용하는 노드와 게임 신호를 한 선언으로 합성합니다. 한 번 컴파일한 계획으로 여러 실행 상태를 만들 수 있습니다. 코어에서 계획과 상태를 검사하는 데 그래픽 장치가 필요하지 않습니다.

## 함께 움직이는 카메라와 표지판

```js
import { orthographic } from 'everlight-engine/core'
import { box, model } from 'everlight-engine/modeling'
import {
  scene, geometry, material, group, mesh, camera, instances,
  hemisphere, compileScene, createSceneState,
} from 'everlight-engine/scene'

const timber = scene(
  geometry('plank', model(box())),
  material('oak', { shading: 'lambert', color: '#b37643' }),
)
const rig = scene(
  group('cart', { position: [3, 0, 0] }),
  mesh('sign', 'plank', 'oak', { parent: 'cart', scale: [2, 1, 0.1] }),
  camera('eye', orthographic(12), { parent: 'cart', near: 0.1, far: 80, position: [0, 0, 8] }),
)
const village = scene(
  timber, rig,
  hemisphere('sky', { color: '#fffbe6', ground: '#a9d1e3', intensity: 1.5 }),
  instances('posts', 'plank', 'oak', 20),
)
const plan = compileScene(JSON.parse(JSON.stringify(village)))
const state = createSceneState(plan)
state.pose('cart').x = 5
const posts = state.batch('posts')
posts.push(1, 0, 0, 0.2, 2, 0.2)
console.log(plan.nodes.length, posts.count) // 5 1
```

- `scene(...parts)`는 단일 선언, 배열과 다른 씬을 받습니다. 조합 중 발생한 오류를 값으로 전달하려면 `sceneResult`와 `compileSceneResult`를 사용합니다. 공개 형식은 [scene3d 버전 1](../../schemas/scene.schema.json)입니다.
- 노드는 씬 전체에서 고유한 ID를 씁니다. 형상·재질·텍스처·셰이더는 별도 자원 이름 공간을 공유합니다. 앞뒤 선언 순서와 무관하게 이름으로 연결합니다. `parent`는 공간 계층을 만들며, 씬을 중첩하는 것만으로 부모가 바뀌지 않습니다.
- 위치는 부모 기준 미터, 회전은 XYZ 오일러 라디안, 배율은 양수입니다. 방향광과 반구광의 기본 위치는 [0, 1, 0]이고 다른 노드는 원점입니다. 카메라는 로컬 −Z를 바라봅니다. 직교 투영은 세로 길이를 미터로, 원근 투영은 수직 시야각을 도로 받습니다.
- `directional`의 `target`은 목표 노드입니다. 생략하면 월드 원점을 바라봅니다. `shadow`의 폭·높이·근면·원면은 미터, `resolution`은 한 변의 픽셀 수입니다. 메시마다 `castShadow`와 `receiveShadow`를 지정합니다.
- `plan.ir`는 원래 선언의 불변 사본입니다. `nodes`, `resources`, `inputs`의 `source`가 원본 위치를 가리킵니다. `order`는 부모부터 방문하는 노드 인덱스 순서이고 `reads`는 게임에서 읽는 항목입니다. 중복 이름, 없는 참조, 부모 순환, 깊이 128 초과, 전체 인스턴스 용량 100만 초과는 컴파일 오류입니다.

## 게임 상태와 연결

```js
import { compileGame, game, entity, component, ref } from 'everlight-engine/composition'
import { expose, signal } from 'everlight-engine/signals'
import { range } from 'everlight-engine/units'
import { drive } from 'everlight-engine/scene'

const east = signal(ref('Driver', 'east'), range('m', -20, 20), 'simulation')
const simulation = compileGame(game(expose(entity('Driver', component('east', 7)), east)))
const following = compileScene(scene(village, drive('cart', 'x', east)), simulation)
const moving = createSceneState(following)
moving.sample(simulation.create())
console.log(moving.pose('cart').x) // 7
```

각 채널은 하나의 공개 스칼라 신호를 받습니다. 위치는 `m`, 회전은 `rad`, 배율은 양수 범위의 `ratio`, 가시성은 `normalized`이며 0보다 크면 표시합니다. `sample`은 모든 신호의 읽기와 검증이 끝난 뒤에 값을 적용합니다. `trySample`이 실패하면 이전 채널 값들이 유지됩니다. 게임 시간을 진행시키거나 게임 상태를 수정하지 않습니다.

## 실행과 자원 수명

- `batch(id).push(x, y, z, sx, sy, sz, rx, ry, rz, color)`는 인스턴스 하나를 씁니다. 기본 순서는 XYZ이고 YXZ도 지정할 수 있습니다. 배율 0은 효과의 시작과 소멸에 쓸 수 있습니다. 색상을 쓰려면 `colors: true`를 선언합니다. 색상은 sRGB 정수 또는 `#RRGGBB`입니다. 용량 초과 시 기본 정책은 거부입니다. `overflow: 'truncate'`는 초과분에 대해 false를 반환하고 `dropped`를 늘립니다. `clear()`는 개수와 누락 수를 초기화합니다.
- 저장소의 `packages/scene/src/scene.ts`가 WebGL 실행을 담당합니다. `webglScene(canvas, plan, 'eye', assets)`로 만들고 반환된 `state`에 프레임 데이터를 씁니다. `resize(width, height, pixelRatio)` 후 `draw(run)`을 호출하면 신호를 읽고 변경된 인스턴스 버퍼를 올린 뒤 렌더링합니다. 게임 신호가 없으면 `draw()`로 호출합니다. 그린 뒤 `screen(x,y,z)`는 캔버스 좌측 상단 기준 CSS 픽셀을 돌려줍니다.
- 모델을 생략한 `geometry`에는 호스트가 같은 이름의 삼각형 배열을 제공합니다. 위치와 법선은 Float32 세 성분, 선택 색상은 선형 RGB, UV는 두 성분입니다. 텍스처는 RGBA8 배열과 폭·높이를 받습니다. 축소와 확대 필터를 각각 선택할 수 있습니다. 재질은 PBR, Lambert 조명, 무조명, 독립 셰이더와 색상·텍스처·투명도·혼합 방식·깊이 쓰기를 지원합니다.
- 기존 재질의 `extension` 이름과 `textures` 목록이 호스트 확장의 의존성을 나타냅니다. 실행 코드와 장치 객체는 선언 바깥의 `assets.extensions`에서 공급합니다. 이식할 때는 새 호스트에서도 해당 이름의 구현을 제공해야 합니다. 한 재질에 `extension`과 `shader`를 함께 지정할 수 없습니다.
- `dispose()`는 어댑터가 만든 공유 형상, 텍스처, 재질, 인스턴스, 그림자와 렌더러를 해제합니다. 반복 호출해도 안전합니다. 외부에서 제공한 원본 배열은 호출자가 관리합니다.

## 커스텀 셰이더 등록과 바인딩

씬은 프로그램 이름과 입력을 선언합니다. 코드는 렌더링 호스트의 프로그램 목록에 등록합니다. 한 프로그램을 여러 이름의 셰이더에서 서로 다른 입력으로 사용할 수 있습니다. 같은 셰이더를 여러 재질에 연결하면 해당 씬 안에서 입력을 공유합니다.

앞의 마을 예제에서 사용한 `east`와 `simulation`으로 깃발을 움직입니다.

```js
import { pbr, shader, timeUniform, signalUniform, uniform } from 'everlight-engine/scene'

const flag = scene(
  shader('flutter', 'breeze',
    timeUniform('elapsed'),
    signalUniform('cartX', 'm', east),
    uniform('amplitude', 0.12),
  ),
  pbr('cloth', { shader: 'flutter', color: '#f56533', roughness: 0.82 }),
  mesh('banner', 'plank', 'cloth', { parent: 'cart', scale: [1.5, 1, 0.04] }),
)
const festival = compileScene(scene(following.ir, flag), simulation)
const frame = createSceneState(festival)
frame.sample(simulation.create(), 1.5)
console.log(frame.uniforms[0][0], frame.uniforms[1][0]) // 1.5 7
```

저장소의 WebGL 어댑터에 다음과 같이 등록합니다. 아래 코드는 브라우저에서 실행합니다.

```ts
import { webglScene, type GLSLProgram } from './packages/scene/src/scene'
const breeze: GLSLProgram = {
  kind: 'surface',
  inputs: { elapsed: 'float', cartX: 'float', amplitude: 'float' },
  vertex: 'transformed.y += amplitude * sin(3.0 * elapsed + cartX + position.x);',
}
const stage = webglScene(canvas, festival, 'eye', { shaders: new Map([['breeze', breeze]]) })
stage.resize(1280, 800)
stage.draw(simulation.create(), 1.5)
stage.dispose()
```

| 입력 선언 | 의미 | WebGL 타입 |
| --- | --- | --- |
| `uniform(name, ...values)` | 상수 1~4개 | float, vec2, vec3, vec4 |
| `timeUniform(name)` | 호출자가 넘긴 화면 시간(초) | float |
| `signalUniform(name, unit, ...signals)` | 같은 단위와 시계의 스칼라 신호 1~4개 | float, vec2, vec3, vec4 |
| `textureUniform(name, id)` | 등록한 2D 텍스처 | sampler2D |

- `shaderResult`는 합성 과정의 오류를 값으로 반환합니다. 컴파일러는 이름 중복, 텍스처 참조, 단위, 좌표 공간, 신호의 시간 기준을 확인합니다. `plan.uniforms`에서 입력별 선언 위치와 관측 인덱스를 볼 수 있습니다.
- `timeUniform`을 쓴 경우 `sample(run, seconds)`와 `draw(run, seconds)`에 0 이상의 시간을 명시합니다. 정지와 재생은 호스트가 결정합니다. 게임 신호가 없으면 첫 인자로 `undefined`를 넘깁니다. 같은 신호는 자세와 셰이더에서 한 번만 읽습니다. 시간 또는 신호 검증이 실패하면 두 곳 모두 이전 값이 유지됩니다.
- 어댑터가 `inputs`와 선언을 대조한 뒤 두 단계의 GLSL 코드에 uniform 선언을 추가합니다. 이름이 빠지거나 타입이 다르면 마운트가 실패합니다. GPU 컴파일·링크 오류는 첫 렌더링 때 `scene.shaderCompile`로 보고합니다.
- `kind: 'surface'`는 기존 조명과 합성합니다. `vertex`에서 변형할 위치는 `transformed`, `color`에서 기본색은 `diffuseColor`, `normal`에서 조명 법선은 `normal`, `fragment`에서 출력색은 `gl_FragColor`입니다. 무조명 재질은 법선 단계를 지원하지 않습니다. 정점 변형은 색상 패스에 적용되며 기본 그림자 패스는 원본 형상을 사용합니다.
- `kind: 'program'`은 `vertex`와 `fragment` 각각에 GLSL의 `main`을 작성하고 `material('ink', { shading: 'custom', shader: 'fade' })`처럼 연결합니다. 색상과 조명 계산은 해당 프로그램이 맡습니다. 현재 실행 어댑터는 WebGL용 GLSL을 지원합니다.

## PBR 재질

`pbr(id, options)`는 `material(id, { shading: 'pbr', ...options })`로 합성됩니다. 기본값은 금속도 0, 거칠기 1입니다. 두 값의 범위는 0~1입니다. 색상 문자열은 sRGB입니다. 이미지가 sRGB로 저장되었으면 `texture('albedo', 'linear', 'linear', 'srgb')`처럼 지정합니다. 생략 시 원본 채널 값을 그대로 사용합니다.

| 속성 | 텍스처 채널과 적용 방법 |
| --- | --- |
| `map` | 기본색과 곱하는 RGB 및 불투명도에 곱하는 A |
| `aoMap` | R, `aoIntensity`로 간접광 차폐 강도 조절 |
| `roughnessMap` | G, `roughness`와 곱함 |
| `metalnessMap` | B, `metalness`와 곱함. 맵만 지정하면 계수 1 |
| `normalMap` | 접선 공간 RGB, `normalScale`로 X·Y 조절 |
| `emissiveMap` | RGB, `emissive`와 `emissiveIntensity`를 곱함. 맵만 지정하면 흰색과 강도 1 |

차폐·거칠기·금속도는 한 텍스처의 R·G·B 채널을 공유할 수 있습니다. 이 세 맵과 법선 맵에는 선형 데이터가 필요합니다. 기본 재질 맵을 사용하는 외부 형상에는 UV가 있어야 합니다.
