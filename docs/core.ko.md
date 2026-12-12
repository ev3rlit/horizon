# Astra Engine Core · v0.1

데스크톱 UI와 GPU 백엔드에 독립적인 ESM 라이브러리입니다. 빌드한 tarball을 로컬 프로젝트에 설치합니다. 패키지의 런타임 의존성은 Zod입니다.

```sh
npm install ./astra-engine-0.1.0.tgz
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

여러 월드를 교체하려면 `Renderer` 계약을 구현하고 `new Runtime(renderer, async world => compile(world))`를 생성합니다. `await runtime.load(jsonText)`로 월드를 올리고 `runtime.clock.seek(9)`, `runtime.draw()`를 차례로 호출합니다. 사용이 끝나면 `runtime.dispose()`로 정리합니다. 번들에 포함된 `examples/headless.mjs`에서 단일 렌더러에 두 월드를 교체하는 코드를 확인할 수 있습니다.

이 패키지는 네이티브 코드와 Three.js를 포함하지 않습니다. 3D 화면이 필요하면 전체 소스의 `src/three` 구현을 참고하세요.
