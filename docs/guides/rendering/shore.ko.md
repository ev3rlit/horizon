# 검은 모래 해안에 체적 구름과 물을 놓고 시간축 렌더링 적용하기

[해안 장면](../../../examples/rendering/water/shore.scene.ts)은 [물 예제의 `waterScene`](../../../examples/rendering/water/stage.ts)에서 출발합니다. [입력을 만드는 함수](../../../examples/rendering/water/shore.ts)에서 해안과 바다를 번갈아 보고, 움직이는 물에서 이전 프레임을 얼마나 쓸지 결정하는 복원 방식을 바꿔 봅니다. 두 함수는 이 저장소의 예제에서 가져옵니다.

## 검은 모래 지형과 물리 기반 조명
<!-- everlight {"key":"ground","exampleRefs":["rendering/terrain/valley","rendering/water/shore"]} -->

수면 높이를 0m로 두고 X축을 따라 1m 갈 때마다 8cm씩 낮아지는 경사면을 만듭니다. `shoreInput(false)`는 `ground`를 생략합니다. `true`이면 높이 격자와 모래 재질을 함께 줍니다. 색과 거칠기는 이 예제에서 선택한 값입니다. [계곡의 다층 재질](../../../examples/rendering/terrain/ground.ts)에서 입자와 돌을 섞는 방법도 볼 수 있습니다.

<!-- excerpt {"file":"examples/rendering/water/shore.ts","from":26,"to":34} -->
```ts
  if (!ground) return stage
  const heights = rasterizeField(
    fields.multiply(fields.coordinate('x'), -0.08),
    gridOf({ size: [512, 512], spacing: 2 }),
  )
  const material = terrainMaterial(defineMaterial('darkSand',
    surface.of({ color: color.rgb(0.025, 0.022, 0.02), roughness: 0.84 }),
  ))
  return { ...stage, ground: { heights, material } }
```

`waterScene`은 `ground`가 있으면 `terrain`과 재질을 넣고, `fieldHost`를 통해 `terrain.heights`를 공급합니다. `terrainHost`에는 같은 재질 ID를 줍니다. 기본 장면은 이미 `surfaceShading`, `deferredLighting`, `imageBasedLighting`으로 표면의 반응과 직접광·간접광을 계산합니다.

아래 코드는 이 구조를 따로 확인하는 예시입니다. 지형은 문서 안의 여러 기능으로 펼쳐집니다. 직접광은 개별 기능이므로 곧바로 계약을 읽습니다. 확인한 기능을 기본 장면에 또 넣으면 중복됩니다.

```js
import { render } from '@everlight/rendering'
import { terrain, deferredLighting } from '@everlight/rendering/features'

const ground = terrain({ size: [257, 257] })
console.log(ground.features.map(part => part.id))
console.log(render.describeFeature(deferredLighting()).modifies)
```

## 체적 구름과 물을 같은 장면에 넣기
<!-- everlight {"key":"water","exampleRefs":["rendering/water/calm","rendering/sky/sunset","rendering/water/shore"]} -->

[잔잔한 바다](../../../examples/rendering/water/calm.scene.ts)에는 `ground`와 `sky`가 모두 없습니다. [석양 예제](../../../examples/rendering/sky/sunset.scene.ts)에서 구름층과 그림자, 시야, 하늘 전체를 위한 계산만 골라 `sky`에 넣습니다. 공통 함수가 이미 제공하는 `skySlots()`와 `atmosphere()`를 유지합니다. 파도는 `water`에 두고, 파도 스펙트럼의 바람과 구름을 이동시키는 환경 바람을 각각 정합니다.

<!-- excerpt {"file":"examples/rendering/water/shore.ts","from":5,"to":6} -->
```ts
import { cloudLayer, cloudShadows, cloudView, cloudDome } from '@everlight/rendering/features'
import { spectralWaves, windSea, waterMesh, foamPattern, waterShading } from '@everlight/rendering/features'
```

<!-- excerpt {"file":"examples/rendering/water/shore.ts","from":14,"to":21} -->
```ts
    sky: [cloudLayer(), cloudShadows(), cloudView(), cloudDome()],
    water: [
      spectralWaves({ systems: [windSea({ wind: [4.2, 1.5], fetch: 30000 })] }),
      waterMesh(),
      foamPattern(),
      waterShading(),
    ],
    environment: { 'weather.cloudCoverage': 0.4, 'weather.wind': [8, 0, 3] },
```

## 시간축 렌더링으로 교체하기
<!-- everlight {"key":"resolve","keywords":["시간축 복원","TAA"],"exampleRefs":["rendering/water/shore","passage"]} -->

시간축 복원(TAA)을 쓰려면 기본 이중선형 보간을 빼고 `temporalResolve()`를 넣습니다. `makeShore`의 `resolve`를 `bilinear`로 두면 원래 장면이 나옵니다. `temporal`로 바꾸면 월드와 호스트 모듈, 카메라와 크기는 유지하고 문서만 바꿉니다.

<!-- excerpt {"file":"examples/rendering/water/shore.ts","from":7,"to":7} -->
```ts
import { temporalResolve } from '@everlight/rendering/features'
```

<!-- excerpt {"file":"examples/rendering/water/shore.ts","from":39,"to":44} -->
```ts
  const base = waterScene(shoreInput(options.ground))
  if (options.resolve === 'bilinear') return base
  const document = render.define('shore', base.document,
    render.remove('resolve.bilinear', 'feature'), temporalResolve(),
  )
  return { ...base, document }
```

`render.describeFeature(temporalResolve())`로 필수 입력 `scene.color`, `scene.depth`와 셰이더 모듈 `frame.position`을 확인하세요. `gbuffer.motion`과 `scene.reactive`는 선택 입력입니다. 첫 진단을 해결한 뒤 다음 입력도 확인해야 합니다.

| 첫 진단 | 원인과 대응 |
| --- | --- |
| [해안](../../../packages/rendering/tests/shore.test.ts)에서 `render.ambiguousOrder` | `resolve.bilinear`와 `temporal.sharpen`이 같은 `resolve` 단계에서 모두 `scene.resolved`에 씁니다. 기존 보간을 위와 같이 제거하세요. 뒤 단계의 블룸은 유지합니다. |
| [Passage](../../../examples/passage/scene.ts)에서 `render.unknownModule` | `temporal.reprojection`이 요구하는 `frame.position` 모듈이 전용 장면에 없습니다. 공통 프레임을 갖춘 물 장면에서 시작하거나 전용 출력 경로에 필요한 입력을 설계하세요. |
| [Passage에 프레임을 더한 경우](../../../examples/passage/composition.test.ts) `render.missingProducer` | `frame()`으로 자원을 선언해도 `temporal.prepare`가 읽는 `scene.color`를 쓰는 패스가 없습니다. 선형 장면색과 깊이를 공급할 경로를 먼저 연결하세요. |

## 장면을 바꾼 뒤 확인할 것
<!-- everlight {"key":"inspect","exampleRefs":["rendering/water/shore"]} -->

저장소 루트에서 아래 명령으로 깊이 자원을 누가 쓰고 읽는지 확인합니다. 이 도구는 지정한 예제 모듈을 실행하므로 신뢰하는 장면에만 사용하세요.

```sh
TSX_TSCONFIG_PATH=examples/rendering/tsconfig.json node --import tsx packages/rendering/tools/render.ts \
  explain scene.depth --scene examples/rendering/water/shore.scene.ts --backend offline --frames 2
```

1. `render.inspect`에서 `terrain.draw`가 깊이를, 물과 구름이 장면색을 쓰는지 확인합니다. 지형을 빼면 이 지형 패스가 사라지고 `water.shade`는 남습니다.
2. `render.diff`로 교체 전후를 비교합니다. 이 장면에서는 `water.reactive`가 추가되어 `scene.reactive`를 기록합니다. 복원 준비 패스는 깊이, 장면색과 이 반응 값을 읽습니다.
3. [두 프레임 시험](../../../packages/rendering/tests/shore.test.ts)은 기록 장치에 호스트가 제출한 명령을 확인합니다. 실제 GPU에서 화면과 속도를 확인하려면 고정 카메라, 고속 횡이동과 컷 직후를 따로 재생해 잔상과 프레임 시간을 살펴보세요.
