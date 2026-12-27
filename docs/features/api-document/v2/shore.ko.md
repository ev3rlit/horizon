# 검은 모래 해안에 체적 구름과 물을 놓고 시간축 렌더링 적용하기

검은 모래 지형을 걷다 수면에 가까워지는 장면을 만든다. 물리 기반 조명과 구름을 한 장면에 넣을 때는 [물 예제의 `waterScene`](../../../../examples/rendering/water/stage.ts)에서 시작할 수 있다. 이 함수는 지형과 하늘을 인자로 받고 월드, 카메라, 호스트 모듈까지 돌려준다. 예제에 있는 함수이므로 저장소에서 가져온다.

**가이드 초안 · 검증 범위** — 아래의 작은 해안은 [Passage](../../../../examples/passage/README.md)의 요구를 분리해 만든 실험이다. 이 문서의 코드로 두 종류의 기록 장치에 프레임을 제출했다. 실제 화면, 모래의 질감과 주행 성능은 아직 평가하지 않았다. [재현과 판정](verification.ko.md)

## 검은 모래 지형과 물리 기반 조명

먼저 지형을 그릴 수 있는 좌표와 물 높이를 정한다. 아래에서는 X가 증가할수록 높이가 낮아지는 경사면을 쓰고 수면은 0m에 둔다. 검은 모래의 색과 거칠기는 예제에서 정한 시험값이다. [다층 재질](../../../../examples/rendering/terrain/ground.ts)을 참고하면 이 자리에 입자, 젖은 영역과 돌을 더할 수 있다.

[`waterScene`의 지형 분기](../../../../examples/rendering/water/stage.ts)는 `ground`를 주면 `terrain`과 재질을 추가하고, `fieldHost`가 `terrain.heights`를 공급하게 한다. `terrainHost`에는 같은 재질 ID를 넘긴다. `ground`를 생략한 [잔잔한 바다](../../../../examples/rendering/water/calm.scene.ts)에서는 이 지형이 그려지지 않는다.

기본 장면이 이미 맡은 일을 확인하려면 아래처럼 선언을 살펴본다. 이 코드는 구조를 확인하는 독립 예시다. 같은 기능을 장면에 한 번 더 넣을 필요가 없다.

```js
import { render } from '@everlight/rendering'
import { terrain, deferredLighting } from '@everlight/rendering/features'

const ground = terrain({ size: [257, 257] })
console.log(ground.features.map(part => part.id))
console.log(render.describeFeature(deferredLighting()).modifies)
```

`terrain()`은 여러 기능을 담은 문서를 만든다. 그 안의 기능은 `features`에서 찾는다. `deferredLighting()`은 개별 기능이므로 바로 계약을 읽을 수 있다. 기본 장면은 표면의 빛 반응, 직접광과 하늘에서 오는 간접광을 위해 `surfaceShading`, `deferredLighting`, `imageBasedLighting`을 조합한다.

## 체적 구름과 물을 같은 장면에 넣기

[구름 예제](../../../../examples/rendering/sky/sunset.scene.ts)의 구름층, 그림자, 시야와 하늘 전체를 위한 계산을 가져온다. 물 예제가 이미 선언한 `skySlots()`와 `atmosphere()`는 생략한다. 바람의 방향이나 파도가 작품에 맞는지는 별도로 정한다. 여기서는 구름을 움직이는 환경 바람과 파도 스펙트럼의 바람을 따로 지정했다.

아래 두 코드 블록을 순서대로 이어 쓴다. 저장소 루트에서 [렌더링 예제의 경로 설정](../../../../examples/rendering/tsconfig.json)을 사용한다.

```js
import { render } from '@everlight/rendering'
import { color, defineMaterial, surface } from '@everlight/rendering/material'
import {
  fields, gridOf, rasterizeField, terrainMaterial,
  cloudLayer, cloudShadows, cloudView, cloudDome,
  spectralWaves, windSea, waterMesh, foamPattern, waterShading, temporalResolve,
} from '@everlight/rendering/features'
import { waterScene } from './examples/rendering/water/stage.ts'

const heights = rasterizeField(
  fields.multiply(fields.coordinate('x'), -0.08),
  gridOf({ size: [512, 512], spacing: 2 }),
)
const sand = terrainMaterial(defineMaterial('darkSand',
  surface.of({ color: color.rgb(0.025, 0.022, 0.02), roughness: 0.84 }),
))
const shore = {
  id: 'shore', ground: { heights, material: sand },
  sky: [cloudLayer(), cloudShadows(), cloudView(), cloudDome()],
  water: [
    spectralWaves({ systems: [windSea({ wind: [4.2, 1.5], fetch: 30000 })] }),
    waterMesh(), foamPattern(), waterShading(),
  ],
  environment: { 'weather.cloudCoverage': 0.4, 'weather.wind': [8, 0, 3] },
  sun: { elevation: 14 }, eye: [-12, 3, 0], look: { azimuth: 0, pitch: -6 },
}
const base = waterScene(shore)
```

## 시간축 렌더링으로 교체하기

`render.describeFeature(temporalResolve())`에서 필수 입력 `scene.color`, `scene.depth`와 사용하는 셰이더 모듈 `frame.position`을 확인한다. `gbuffer.motion`과 `scene.reactive`는 선택 입력이다. 이동하는 캐릭터의 잔상은 실제 화면에서 따로 검사해야 한다.

여기서는 [시간축 복원 테스트의 교체 방법](../../../../packages/rendering/tests/gpu/temporal.world.ts)을 쓴다. 같은 `resolve` 단계의 출력을 맡던 기능을 빼고 새 기능을 넣는다. `base`의 월드와 호스트 모듈을 보존한다.

```js
const document = render.define('shore', base.document,
  render.remove('resolve.bilinear', 'feature'), temporalResolve(),
)
const scene = { ...base, document }
```

| 관찰한 문제 | 확인할 곳 | 다음 행동 |
| --- | --- | --- |
| `render.ambiguousOrder`와 `scene.resolved` | 같은 단계에서 `resolve.bilinear`와 `temporal.sharpen`이 모두 쓴다. | 위 코드처럼 하나만 선택한다. 이 장면에서는 기존 보간을 유지할 이유가 없다. |
| `frame.position`을 찾지 못한다. | [Passage 전용 패스](../../../../examples/passage/scene.ts)가 공통 프레임 모듈을 사용하지 않는다. | 공통 프레임이 포함된 예제에서 시작하거나 전용 패스가 제공할 자원을 먼저 정한다. |
| `frame()`을 넣어도 `scene.color`를 쓰는 패스가 없다. | 선언한 자원과 실제로 값을 쓰는 패스를 구별한다. | 선형 장면색과 깊이를 기록하는 경로를 연결한다. [전용 지형에서 깊이를 쓴 실험](../../../../examples/passage/docs/features/graphics/verification.ko.md)을 참고한다. |

## 장면을 바꾼 뒤 확인할 것

1. `render.inspect`로 `terrain.draw`가 깊이를, 조명과 수면·구름 합성이 장면색을 쓰는지 확인한다.
2. `render.diff`로 보간 교체 전후를 비교한다. 이 물 장면에서는 `water.reactive`도 추가돼 `temporal.prepare`에 입력을 준다. 다른 장면에 같은 패스가 항상 생긴다고 가정하지 않는다.
3. 실기에서는 고정 카메라, 고속 횡이동, 컷 직후와 연속 이동을 나눠 본다. 재생 시각 120초에 조작권을 넘기는 순간에도 같은 카메라라면 이전 프레임을 유지할 수 있는지 확인한다. [Passage의 컷과 연속 이동](../../../../examples/passage/docs/features/graphics/verification.ko.md#컷과-연속-이동)
