# BASALT REACH · D22에서 바위를 지나 뒤돌아봐도 같은 억새가 보이게 만들기

카메라를 조금 돌렸는데 인스턴스 버퍼 대부분을 다시 쓴다면, 바위가 바뀌었는지 **배열 안의 순서만 바뀌었는지**부터 비교합니다. [D21](wilderness.ko.md)의 배치 원칙을 화산섬에 적용한 [D22](../../../examples/rendering/basalt/verification.ko.md)는 개체의 위치, 현재 보이는 집합, GPU에 올릴 위치를 따로 관리합니다.

## Shader pass bindings · 셰이더가 읽는 값은 어디서 오는가
<!-- everlight {"key":"composition","keywords":["shader pass bindings","shader composition","WGSL module","render graph dependencies","texture binding","host upload","binding mismatch","D22","basalt reach"],"apiRefs":["@everlight/rendering#define","@everlight/rendering#module","@everlight/rendering#wgsl","@everlight/rendering#pass.host","@everlight/rendering#pass.raster","@everlight/rendering#pass.image","@everlight/rendering#read","@everlight/rendering#write","@everlight/rendering#sampler","@everlight/rendering/host#createRenderer","@everlight/rendering/host#HostContext.writeTexture"],"exampleRefs":["basalt-reach"]} -->

이삭에 결을 더할 때는 샘플링할 텍스처부터 고르고, 그 값을 **누가 만들고 어떤 이름과 단위로 읽는지** 거꾸로 따라갑니다. [D22의 합성 함수](../../../examples/rendering/basalt/scene.ts)는 렌더 문서, 카메라 입력, 호스트 모듈을 연결합니다. 프레임을 진행하고 정리하는 곳은 [실행 호스트](../../../examples/rendering/basalt/level.ts)입니다.

| 값 | 공급과 수명 | 소비 지점과 확인할 계약 |
| --- | --- | --- |
| `shoreMap` | `mapIsland` → `basalt.seed` → `ctx.writeTexture`. `planting` 주기의 `update.once()`와 `lifetime.external()` | `atmosphere`의 `reads`, `tiled` 샘플러와 `coastAt`. `read`의 `as`를 바꾸면 WGSL 이름도 바꿉니다. |
| `grainMap` | [암석 법선 맵](../../../examples/rendering/basalt/materials.ts)을 밉별로 올립니다. | 공통 함수 `basalt`를 쓰는 `slope`·`offshore`·`stones` 세 패스에서 모두 읽습니다. 한 패스만 수정하면 나머지 프로그램의 바인딩이 빠집니다. |
| `silkRoots` | `visibleCells` → `basalt.select` → `ctx.writeBuffer`. 이전 내용에 대한 부분 변경을 선언합니다. | `step: 'instance'`, 위치 0·1에 `root`·`variation`이 각각 `vec4f`입니다. 인스턴스 수는 유효한 32비트 단어 수 ÷ 8입니다. |
| `basalt.look` | `cameraAt`에서 카메라 방향과 바람 스위치, 높이 배율을 바꿉니다. | `vec4f(input('basalt.look'))` → `u.look.zw`. 뿌리 재생성 없이 바람과 높이를 바꿉니다. |
| `radiance`와 `depth` | `slope`가 색상 출력을 시작하고 뒤 패스가 같은 단계 순서로 색과 깊이를 이어갑니다. | 후속 색상 쓰기는 `mode: 'modify'`입니다. `develop`이 색과 이삭의 피복률을 읽어 `image`를 만들고 `display`가 표시합니다. |

`wgsl`로 조각을 이어 붙이면 문자열이 합쳐집니다. D22에서는 각 패스가 필요한 리소스를 직접 선언합니다. 여러 패스에 같은 함수를 이식할 때는 공개 함수 `module`로 함수 본문과 `reads`, `samplers`를 묶고 `program.uses`에 모듈 ID를 넣을 수 있습니다. 호스트의 `operations` 키와 셰이더의 모듈 ID는 서로 다른 이름입니다.

다음은 셰이더 모듈의 입력과 호스트 출력을 연결하는 독립 예제입니다. 저장소 루트에서 Node 24로 실행하면 물가와 8m 떨어진 곳을 나타내는 두 표본을 한 번 올립니다. `survey`의 `writes`를 비우면 계획 검사가 실패합니다. 두 번째 프레임에는 `foam`과 `show`만 실행됩니다. 기록 장치로 바인딩과 제출을 검사하며, 셰이더의 픽셀 출력은 실기에서 확인해야 합니다.

```sh
node --import tsx --input-type=module <<'JS'
import assert from 'node:assert/strict'
import { render, feature, texture, extent, lifetime, cycle, update, pass,
  read, write, module as shader, sampler, wgsl } from '@everlight/rendering'
import { createRenderer } from '@everlight/rendering/host'
import { createRecordingDevice } from '@everlight/rendering/device'

const world = { id: 'bay', revision: 1, meshes: [], surfaces: [], textures: [],
  instances: [], lights: [], environment: {} }
const camera = { position: [0, 0, 1], rotation: [0, 0, 0, 1], near: 0.1, fov: 1 }
const sample = shader('sampleBay', {
  description: 'Read distance from the green channel.',
  reads: [read('shoreMap')], samplers: { coast: sampler({ filter: 'linear' }) },
  code: wgsl`fn distanceAt(uv: vec2f) -> f32 {
    return textureSampleLevel(shoreMap, coast, uv, 0.).g * 31.875;
  }`,
})
const document = render.define('bay', feature('tide',
  { category: 'environment', description: 'Visualize a static shoreline.' },
  cycle('bake', { update: update.once() }),
  texture('shoreMap', { size: extent.fixed(2, 1), lifetime: lifetime.external(), format: 'rgba8unorm' }),
  texture('image', { format: 'rgba8unorm' }),
  pass.host('survey', { cycle: 'bake', operation: 'fillBay', writes: [write('shoreMap')] }),
  sample,
  pass.image('foam', {
    writes: [write('image')],
    program: { uses: ['sampleBay'], code: wgsl`fn kernel(id: vec3u) -> Out {
      let d = distanceAt((vec2f(id.xy) + .5) / view.outputSize);
      return Out(vec4f(vec3f(1. - smoothstep(0., 8., d)), 1.));
    }` },
  }),
  pass.present('show', { from: 'image' }),
))
const host = { id: 'bay', operations: { fillBay(ctx) {
  ctx.writeTexture('shoreMap', { x: 0, y: 0, width: 2, height: 1 },
    new Uint8Array([0, 0, 0, 255, 0, 64, 0, 255]))
} } }
for (const compute of [true, false]) {
  const device = createRecordingDevice({ compute })
  const renderer = createRenderer({ device, modules: [host] })
  try {
    const view = await renderer.view({ id: 'bay', world, document, camera, size: [1920, 1080] })
    for (const i of [0, 1]) {
      device.clear()
      view.render({ time: i / 60, delta: 1 / 60, cut: i === 0 })
      const ran = view.inspect().passes.filter(p => p.state === 'ran').map(p => p.pass)
      assert.deepEqual(ran, i === 0 ? ['survey', 'foam', 'show'] : ['foam', 'show'])
      assert.equal(device.commands.filter(c => c.kind === 'writeTexture').length, 1 - i)
      console.log(device.language, i, ran.join(','))
    }
  } finally {
    renderer.dispose()
    device.dispose()
  }
}
JS
```

## Stable instance slots · 작은 회전에서 전체 전송이 생기는 이유
<!-- everlight {"key":"slots","keywords":["stable instance slots","dense compaction","camera rotation","dirty ranges","partial buffer uploads","buffer generation","afterSubmit","instance reordering","stable slot reuse"],"apiRefs":["@everlight/rendering/features#farSurface.white","@everlight/rendering/host#farSpace.changedWords","@everlight/rendering/host#HostContext.state","@everlight/rendering/host#HostContext.generation","@everlight/rendering/host#HostContext.writeBuffer","@everlight/rendering/host#HostContext.afterSubmit"],"exampleRefs":["basalt-reach"]} -->

1. [배치](../../../examples/rendering/basalt/island.ts)의 키를 월드 셀, 후보 번호와 시드에 고정합니다. `farSurface.white`에는 정수 좌표를 줍니다. [선별](../../../examples/rendering/basalt/geometry.ts)은 보수적인 여유를 두고 카메라를 양자화해 매번 모든 후보를 순회하는 비용을 줄입니다. 정밀한 카메라는 계속 렌더링에 씁니다.
2. [조밀한 저장 공간](../../../examples/rendering/basalt/residency.ts)에서 원본 페이지와 페이지 내 순번으로 개체를 식별합니다. 한 번의 선별에서 같은 페이지는 한 번만 넣습니다. 남은 개체가 새 그리기 범위 안에 있고 슬롯 소유자도 같으면 자리를 유지합니다. 빈 곳에는 새로 들어온 개체와 범위 끝에서 밀려난 개체만 넣습니다. 원본 순서와 속성이 변하면 디렉터리부터 다시 만듭니다. 그리기 순서가 중요한 반투명 표면에는 별도 정렬이 필요합니다.
3. `farSpace.changedWords`는 32비트 **단어** 단위의 반열린 구간을 반환합니다. `ctx.writeBuffer(name, start * 4, next.subarray(start, end))`에서 목적지 오프셋만 바이트로 바꿉니다. D22는 레코드 정렬 8단어와 병합 간격 96단어를 사용합니다. 병합 간격을 늘리면 호출은 줄어도 쓰는 바이트가 늘 수 있습니다.
4. 길이가 다른 배열을 바로 비교하면 새 배열 전체가 선택됩니다. 저장 용량이 고정되고 이전 내용이 유효하다면 공통 길이만 비교하고 늘어난 꼬리를 추가합니다. 줄어든 꼬리는 그리기 수에서 제외합니다. 개체가 0개인 패스는 생략합니다.
5. `ctx.state('view', ...)`에 버퍼별로 **마지막 채택 프레임**의 스냅숏과 세대를 보관합니다. 같은 배열을 제자리 수정하면 변경을 찾지 못합니다. 첫 사용·세대 변경 때는 전체를 다시 쓰고 즉시 쓰기의 기준점은 `ctx.afterSubmit`에서만 교체합니다. 실패한 프레임의 콜백은 버려지므로 다음 프레임에는 마지막 채택본에서 다시 비교합니다. 채택은 GPU 완료를 기다리지 않습니다.
6. D22는 즉시 씁니다. 예산을 둔 지연 업로드로 바꾼다면 `writeBuffer`의 `later`가 마지막 쓰기를 알릴 때까지 원본을 보존하고, 대기 중인 범위를 완료 처리하지 않습니다. 세대가 사라지면 대기 중인 쓰기와 콜백도 사라집니다. 이때는 이전 세대의 대기를 취소하고 새 저장소에 전체 유효 범위를 다시 올립니다.

`basalt-reach@turn`은 월드 원점에서 수평각을 0에서 0.04라디안으로 바꿉니다. [동일 집합과 버퍼 복원 시험](../../../examples/rendering/basalt/residency.test.ts)에서 셀 순서대로 압축했을 때의 2,122,368바이트가 슬롯을 유지하면 89,600바이트로 줄었습니다. 전체 유효 자료는 2,198,080바이트입니다. 분모는 이 시점의 유효 레코드이며 수치에는 병합한 틈도 포함됩니다. FPS나 전체 GPU 대역폭의 개선율로 해석하지 않습니다.

## Plume coverage · 근경 이삭의 결을 군락까지 잇기
<!-- everlight {"key":"coverage","keywords":["plume coverage","alpha coverage","cutout vegetation","silvergrass","wind LOD","foliage silhouette","grass cards","lod popping"],"apiRefs":["@everlight/rendering/features#farSurface.white","@everlight/rendering#pass.raster","@everlight/rendering#input","@everlight/rendering#pass.image"],"exampleRefs":["basalt-reach"]} -->

지표를 먼저 표본화해 노출된 바위와 길을 피하고, 흙과 빛 조건에 따라 군락의 크기와 색을 바꿉니다. D22는 512m 사방을 8m 셀로 나누고 시드 22539로 돌 497,155개와 억새 234,716포기를 배치합니다. 한 포기에 이삭 7개이므로 1,643,012개가 월드에 있습니다. 첫 시점에 제출한 58,594개는 돌과 여러 식생 층을 합산한 수입니다. 이삭 수와 제출 수를 나눠 컬링 비율을 구할 수 없습니다.

- **두 번 선별합니다.** 셀은 카메라 위치 1m와 수평각 0.04라디안 간격으로 넉넉하게 고릅니다. [셰이더](../../../examples/rendering/basalt/plumes.ts)는 실제 뿌리까지의 거리로 잎 폭을 8~12.5m에서 줄이고, 군락 하부를 6~11.5m에서 먼저 드러냅니다. 이삭 부분의 군락 마스크는 18~30m에서 드러납니다. 셀 경계와 시각적 전환 거리를 일치시키면 회전할 때 포기 전체가 튈 수 있습니다.
- **뿌리와 바람의 위상을 공유합니다.** 근접 잎과 이삭, 군락의 기준 높이는 같은 뿌리에서 얻습니다. 월드 좌표와 개체별 변이, 시간으로 휨을 만들고 끝으로 갈수록 변위를 키웁니다. `B`로 바람을 끄고 `Space`로 시간을 고정한 채 같은 구간을 왕복합니다. 그래도 풀이 눕는다면 층마다 높이 배율, 뿌리 위치, 피복 전환이 일치하는지 먼저 확인합니다.
- **이삭의 외곽과 안쪽을 따로 봅니다.** [재료](../../../examples/rendering/basalt/materials.ts)와 이삭 셰이더에서 여러 형태와 반전, 폭과 색을 섞습니다. 줄기와 이삭의 접합부에 정점 열을 나눠 긴 삼각형이 경계를 가로지르지 않게 합니다. 밉을 만들 때 알파를 미리 곱한 색을 평균하고 읽을 때 알파로 복원합니다. 약한 가장자리를 버린 뒤 남은 피복을 색상 출력의 알파에 담아 마지막 영상 패스가 경계를 완화합니다. 다른 효과가 알파를 덮어쓴다면 별도 채널이 필요합니다.

2번 시점에서 낱개 이삭이 빗살처럼 반복되는지, 1번에서 걷다가 3번으로 옮겼을 때 군락의 밝기와 실루엣이 남는지 봅니다. 이 거리는 D22의 화각과 자산 크기에 맞췄습니다. 다른 초종에는 화면상 폭과 배경 대비를 기준으로 다시 정합니다.

## Shoreline reflection · 절벽 아래 반사광과 포말 묶기
<!-- everlight {"key":"shore","keywords":["shoreline reflection","coastline distance field","sea foam","shore map","coastal shadows","ocean glare"],"apiRefs":["@everlight/rendering#update.once","@everlight/rendering#cycle","@everlight/rendering#lifetime.external","@everlight/rendering/host#HostContext.writeTexture","@everlight/rendering#texture"],"exampleRefs":["basalt-reach"]} -->

정지한 절벽 뒤에서도 햇빛이 바다 위에 길게 이어진다면 물결보다 **차폐를 계산한 공간**을 먼저 확인합니다. [해안 지도](../../../examples/rendering/basalt/shore.ts)는 섬의 높이와 실제 암초 삼각형의 가장 높은 지점을 1m 간격의 1024² 격자에 모읍니다. 지표와 바다 양쪽에서 같은 월드 좌표를 씁니다.

| RGBA8 채널 | 굽는 값 | [수면 함수](../../../examples/rendering/basalt/light.ts)에서 읽는 값 |
| --- | --- | --- |
| R | 해수면 위 높이 × 2 | 정규화 표본 × 127.5m. 절벽과의 교차 근사 |
| G | 두 방향으로 훑은 물가까지의 거리 × 8 | 표본 × 31.875m. 파도에 따라 포말이 생기는 폭 |
| B | 고정된 저녁 햇빛 방향으로 누적한 차폐 높이 × 32 | 포화된 0~1 차폐 신호. 반사광을 줄이는 마스크 |

지도 끝에서는 반대편 해안이 반복되지 않도록 좌표를 제한하고 바깥 바다로 섞습니다. 물결로 흔든 방향을 따라 7번 높이를 읽고 반사광과 포말을 조정합니다. 높이장에는 돌출된 절벽 아래 빈 공간이 남지 않습니다. 3번에서 돌 뒤의 밝은 띠와 지도 끝의 이음새를, 4번에서 카메라에 붙어 움직이는 무늬를 확인합니다.

고정 섬과 태양이면 `cycle`의 `update.once()`로 충분합니다. 태양 방향이 바뀌면 B를, 암초나 수위가 바뀌면 관련 채널을 다시 계산해야 합니다. `lifetime.external()`은 내용 변경을 감지하지 않습니다. 동적 장면으로 옮길 때는 변경 입력과 갱신 주기를 선언하고 재계산한 데이터를 다시 올립니다.

## Moving camera profiling · 두 프레임의 전송과 이동 구간의 시간 구분하기
<!-- everlight {"key":"measurement","keywords":["moving camera profiling","native 4K","editor rollback","frame time p95","D22 profiling","camera path benchmark"],"apiRefs":["@everlight/rendering/device#createRecordingDevice","@everlight/rendering/device#displayTrace","@everlight/rendering/host#createRenderer"],"exampleRefs":["basalt-reach"]} -->

```sh
everlight find guide 'stable instance slots' --limit 3
everlight describe api '@everlight/rendering/host#HostContext.generation,@everlight/rendering/host#HostContext.afterSubmit'
everlight describe example basalt-reach@default,basalt-reach@turn,basalt-reach@crossing --json --read-only
```

`describe example basalt-reach`만 실행하면 기본 변형이 열립니다. `find example basalt`의 `variants`를 먼저 보거나 위처럼 세 변형을 함께 지정합니다. 검사 기록을 연결한 색인에서 [기록 장치의 입력](../../../examples/rendering/basalt/checks.ts)과 `frame-0`, `frame-1`을 프로필별로 비교합니다. `rootWrites`와 `rootBytes`는 뿌리 버퍼에 쓴 횟수와 바이트, `visibleBytes`는 유효한 레코드의 크기입니다.

| 변형 | 두 표본 사이에 바꾼 것 | 두 번째 표본에서 확인한 전송 |
| --- | --- | --- |
| `default` | 같은 1번 시점에서 1/60초 진행, 바람 끄기, 높이 1 → 0.65 | 0회, 0바이트 |
| `turn` | 같은 시각과 원점에서 수평각만 0 → 0.04라디안 | 14회, 89,600바이트 |
| `crossing` | 4번 경로의 5초 → 17초 두 위치 | 18회, 901,856바이트 |

`wgsl-4k`와 `glsl-4k`는 3840×2160의 제출을 기록합니다. 이미지 선로딩과 실기 셰이더 실행을 생략합니다. `crossing`은 두 위치를 건너뛴 차이이므로 연속 이동 중의 프레임당 전송량으로 쓰면 안 됩니다. 기록이 없는 색인에서는 [검사 자료를 연결](../../../packages/cli/guides/commands.ko.md)한 뒤 다시 조회합니다.

실기에서는 `npm run demo:graphics -- --port 5197`로 [D22](http://127.0.0.1:5197/rendering/demos/?d=D22)를 열고 `P`로 계측합니다. 실제 API와 출력·내부 크기를 확인한 뒤 같은 경로, 시각과 표본 수로 비교합니다. [기존 M1 Max 기록](../../../examples/rendering/basalt/verification.ko.md)은 고정 시점 180개와 4번 이동 시점 720개 제출 간격을 분리합니다. 이동 계측은 장면 시각 약 1.9~13.9초입니다. `crossing`과 시작점과 끝점이 모두 다릅니다.

| 4K 이동 구간 원자료 | 평균 FPS | 제출 간격 P95 | 최대 간격 |
| --- | ---: | ---: | ---: |
| [WebGPU](../../../examples/rendering/basalt/measurements/webgpu-2160.json) | 60.00 | 17.9ms | 19.2ms |
| [WebGL 2](../../../examples/rendering/basalt/measurements/webgl2-2160.json) | 60.00 | 18.2ms | 20.3ms |

[검산](../../../tests/everlight-skill-basalt.test.mjs)에서는 표본 수 × 1,000을 전체 간격의 합(ms)으로 나눠 평균 FPS를 구하고, 간격을 오름차순으로 정렬해 720개 중 684번째를 P95로 읽습니다. 이 표본으로 매 프레임 16.67ms 이내이거나 다른 기기에서도 같다고 보장할 수 없습니다. 실제 표시 간격과 고정 시점의 GPU 타임스탬프도 이동 구간의 제출 간격과 구분합니다.

에디터에서 `?project=open`으로 열어 시간을 고정합니다. 1번에서 억새 높이를 0.65배, 2번에서 1.40배로 바꾼 뒤 각각 원복합니다. [검증 스크립트](../../../examples/rendering/basalt/verify.mjs)처럼 두 시점 모두 변경 시 화면이 달라지고 원복 시 채널 절대 오차 평균이 0.1 미만인지 확인합니다. 슬라이더 숫자만 돌아오면 화면 복구를 놓칠 수 있습니다.
