# Passage 1차 데모 · 그래픽스 판단 근거

[회고와 우선순위](priorities.ko.md) · [실행 방법](../../../README.md)

2026-12-26 · Node.js v22.16.0 · 작업 트리 기준. 조사 시점의 HEAD는 `86c6b7576a`이며 **데모와 일부 변경은 커밋 전**이다. 아래 명령은 Passage 소스와 저장소 의존성이 있는 작업 트리에서 실행한다.

이번에 확인한 범위는 소스, CPU 수치, 장치에 제출할 명령과 자원 추정치다. 1차 제작 때 WebGPU에서 인트로 끝부분, 승하차·가속·제동과 재탑승을 직접 확인했다. 이번 회고에서는 GPU 실측을 추가하지 않았다. [기존 화면](../intro/sequence.ko.md#실시간-화면-기록)은 초기 구도 자료로만 쓴다.

## 지형의 표본 간격

[생성](../../../relief.wgsl)과 [GPU 조회](../../../contact.wgsl), [CPU 보간](../../../terrain.ts)이 같은 비선형 좌표를 쓴다. 2048개 표본 중 한쪽 1024칸에 지수 5.6을 배분한다. 한 축의 절대 좌표가 `s`미터인 지점에서 바깥쪽 한 칸의 간격은 `(28 + s) × (exp(5.6 / 1024) − 1)`로 환산할 수 있다.

| 축 좌표의 절댓값 | 0m 부근 | 190m | 500m | 1,000m | 2,800m |
| --- | ---: | ---: | ---: | ---: | ---: |
| 한 칸의 간격 | 0.154m | 1.195m | 2.895m | 5.637m | 15.508m |

X와 Z에 독립적으로 적용한다. 돌문의 중심 `(62, 16, −190)`에서 1.195m는 **Z축 간격**이다. 표본 사이에서도 보간한 높이를 얻을 수 있다. 이 수치는 실제 높이 오차나 화면에 보이는 가장 작은 무늬의 크기를 뜻하지 않는다. 고정 높이장이 표현할 수 있는 형상의 밀도를 보여 준다.

```sh
node -e 'for (const s of [0,190,500,1000,2800]) console.log(s, (28+s)*Math.expm1(5.6/1024))'
```

## 현재 장면과 공통 깊이 실험

[실제 선언](../../../scene.ts)을 Vite로 읽어 [기록 장치](../../../../../packages/rendering/src/device/recording.ts)에서 시각 96초와 96.016초를 제출했다. 두 번째 프레임의 [`inspectRender`](../../../../../packages/rendering/src/host/inspect.ts)를 비교했다. WGSL과 GLSL 각 3개 구성 × 2개 내부 크기에서 아래 결과가 같았다.

| 출력 1392 × 600 고정 | 내부 1392 × 600 | 내부 928 × 400 | 두 번째 프레임에 실행한 작업 |
| --- | ---: | ---: | --- |
| `passage` · 실제 장면 | 43.97 MiB | 43.08 MiB | 하늘 → 장면 합성 → 셔터 → 표시 |
| `single` · 진단용 지형 + 공간 보간 | 51.12 MiB | 45.81 MiB | 깊이·단색 → 공간 보간 → 톤 매핑 → 표시 |
| `temporal` · 같은 진단용 지형 + 시간축 복원 | 86.16 MiB | 75.54 MiB | 깊이·단색 → 준비 → 누적 → 선명화 → 톤 매핑 → 표시 |

단위는 **선언에서 추정한 뷰 자원 크기**다. 브라우저가 실제로 점유한 메모리, 전송량, GPU 실행 시간과 구별한다. 기록 장치는 셰이더 계획과 명령 구성을 검사하며 픽셀을 그리지 않는다.

1. **기존 데모의 해상도 조절 범위**. 높이장 32 MiB와 반복 무늬 4 MiB는 고정이다. 내부 크기를 ⅔로 바꾸면 `clouds`는 1,670,400 → 742,400바이트로 줄었다. `negative`와 `film`은 각각 3,340,800바이트로 유지됐다. 둘 다 `extent.output()`이므로 주 장면의 픽셀 수는 줄지 않는다. 이 실험의 `scale`은 뷰 옵션이다. 데모의 URL `width`는 출력 자체를 바꾼다.
2. **연결 가능성**. 현재 `land`와 `traceBasin`을 그대로 빌려 [전체 화면 래스터 패스](../../../../../packages/rendering/tests/gpu/atmosphere.experiments.ts)에서 광선 거리로부터 역깊이를 썼다. 정적인 지형은 [카메라와 깊이로 움직임을 추정](../../../../../packages/rendering/src/features/common/temporal.ts)할 수 있다. 표면색은 단색이고 수면은 여전히 0m로 합쳐진다. 실제 강바닥·메시·인물·바이크·그림자와의 결합은 검증하지 않았다.
3. **비용을 비교할 수 있는 쌍**. `single`과 `temporal`에서 복원 방법만 바꿨다. 원래 내부 크기에서는 자원 추정치가 36,748,800바이트(약 35.05 MiB) 늘었다. `passage`와 진단용 장면은 포함된 사물이 다르므로 두 행의 차이를 기능 도입 비용으로 쓰면 안 된다.

**패스 수로 놓치는 비용**. [주 장면의 셰이더](../../../landscape.wgsl)에는 지형을 찾는 `traceBasin`의 반복 상한 230회와 수면에 비치는 지형을 찾는 `reflection`의 상한 42회가 있다. 광선이 일찍 부딪히면 중단하며, 물이 보이지 않는 픽셀은 수면 계산을 건너뛴다. 두 값은 평균 작업량이 아니다. 물가와 능선에서 각각 지형과 반사를 한 항목씩 교체한 뒤 실제 GPU 시간을 비교해야 원인을 좁힐 수 있다.

### 컷과 연속 이동

[`drawAt`](../../../scene.ts)이 뷰로 보내는 `cut`도 기록했다. [카메라 경로](../../../sequence.ts)와 [경계 테스트](../../../sequence.test.ts)를 대조했다.

| 입력 | 현재 `cut` | 다음에 검증할 동작 |
| --- | --- | --- |
| 45초 직전 → 45초 | 참 | 앞쪽 카메라에서 뒤쪽 카메라로 바뀐다. 과거 화면을 버린다. |
| 108초 직전 → 108초 | 참 | 위치·주시점·시야각이 이어진다. 음악 구간만 바뀌었다면 누적을 유지한다. |
| 120초 직전 → 120초 → 첫 도보 입력 상태 | 거짓 → 거짓 | 카메라와 조작 주체를 한 번만 넘긴다. |
| 120초 → 41.5초 | 참 | 되감기 전의 화면을 쓰지 않는다. |
| 41.5초 → 41.7초 | 거짓 | 시간 차만으로는 짧은 탐색과 늦은 프레임을 구별할 수 없다. 사용자가 탐색한 사건을 따로 전달한다. |

이는 현재 화면에서 잔상을 관찰했다는 의미가 아니다. 이후 [과거 화면을 쓰는 경로](../../../../../packages/rendering/src/host/view.ts)를 적용할 때의 회귀 사례다.

<details>
<summary>실행 계획, 자원과 컷을 재현하는 명령</summary>

저장소 루트에서 실행한다. 임시 선언은 메모리에만 만든다. `head`는 현재 셰이더 함수 순서를 전제로 하는 실험용 추출이다.

```sh
cd examples/passage
node --import tsx --input-type=module <<'PROBE'
import { runnerImport } from 'vite'
import { readFileSync } from 'node:fs'
import config from './vite.config.ts'
import { startJourney } from './vehicle.ts'
import { createRenderer, inspectRender } from '../../packages/rendering/src/host/index.ts'
import { createRecordingDevice } from '../../packages/rendering/src/backend.ts'
import { render, feature, pass, write, read, sampler } from '../../packages/rendering/src/index.ts'
import {
  frame,
  bilinearResolve,
  temporalResolve,
  simpleToneMap,
  present,
} from '../../packages/rendering/src/features/index.ts'

const { module: scene } = await runnerImport('./scene.ts', {
  configFile: false,
  resolve: config.resolve,
})
const basin = scene.plan.features.find((f) => f.id === 'basin')
const head = (file, end) => readFileSync(file + '.wgsl', 'utf8').split('fn ' + end)[0]
const hill = feature(
  'probe',
  { category: 'geometry', description: 'Relief depth test.' },
  pass.raster('probe.ground', {
    reads: [read('relief')],
    samplers: { smoothLand: sampler({ filter: 'linear' }) },
    depth: { resource: 'scene.depth', stage: 'opaque', clear: 0 },
    writes: [write('scene.color', { as: 'color', stage: 'lighting' })],
    program: {
      uses: ['frame.position'],
      code:
        head('contact', 'walkerOrigin') +
        head('landscape', 'stoneNormal') +
        `
      struct Found { @builtin(frag_depth) depth:f32, @location(0) color:vec4f }
      @fragment fn fragment(in:Screen) -> Found {
        let ray = frame_ray(in.uv);
        let t = traceBasin(vec3f(view.cell)*1024.0 + view.origin, ray);
        if(t > 6500.0) { discard; }
        return Found(view.near / (t * dot(ray,view.forward)), vec4f(1.0));
      }`,
    },
  }),
)
const test = (name, resolve) =>
  render.define(name, basin, frame(), hill, resolve(), simpleToneMap(), present())
const plans = [scene.plan, test('single', bilinearResolve), test('temporal', temporalResolve)]
for (const compute of [true, false])
  for (const document of plans)
    for (const scale of [
      [1, 1],
      [2, 3],
    ]) {
      const device = createRecordingDevice({ compute }),
        film = scene.production()
      const renderer = createRenderer({ device, modules: [film.module] })
      try {
        const view = await renderer.view({
          id: 'intro',
          document,
          scale,
          world: scene.world,
          camera: film.lens(96),
          size: [1392, 600],
        })
        await film.drawAt(view, -1, 96)
        await film.drawAt(view, 96, 96.016)
        const info = inspectRender(view)
        console.log(
          device.language,
          document.id,
          view.inspect().renderSize,
          info.memory.estimatedBytes,
          Object.fromEntries(info.resources.map((r) => [r.id, r.estimatedBytes])),
          info.passes
            .filter((p) => p.state === 'ran')
            .map((p) => p.id)
            .join(','),
        )
      } finally {
        renderer.dispose()
        device.dispose()
      }
    }

const film = scene.production()
const view = {
  update() {},
  render({ time, cut, delta }) {
    console.log({ time, cut, delta })
  },
}
for (const t of [45, 108, 120]) await film.drawAt(view, t - 1 / 60, t)
await film.drawAt(
  view,
  120,
  120,
  startJourney(() => 8),
)
await film.drawAt(view, 120, 41.5)
await film.drawAt(view, 41.5, 41.7)
PROBE
```

</details>

## 캐릭터 가져오기

[`loadGltf`](../../../../../packages/rendering/src/scene/gltf.ts)에 삼각형 하나, 관절 하나, 정점 가중치, 위치 키 두 개와 모프 타깃을 공급했다. **메시 1개와 인스턴스 1개**가 나왔고 `notes`에 애니메이션 미로딩, 스킨 미로딩과 바인드 자세 유지, 모프 타깃 미로딩과 기본 형상 사용이 각각 기록됐다. 파일 로더에서 [렌더 월드](../../../../../packages/rendering/src/scene/types.ts)로 가는 이 경로에 한정한 결과다. 엔진의 [리그·클립·IK](../../../../../packages/engine/src/animation/index.ts)는 별도로 존재한다.

<details>
<summary>로컬 데이터로 glTF 읽기를 재현하는 명령</summary>

저장소 루트에서 실행한다. `triangle.bin`은 아래 `load`가 메모리에서 공급한다.

```sh
cd examples/passage
node --import tsx --input-type=module <<'PROBE'
import { loadGltf } from '../../packages/rendering/src/host/index.ts'
const position = Float32Array.of(0, 0, 0, 1, 0, 0, 0, 1, 0)
const arrays = [
  position,
  new Uint8Array(12),
  Float32Array.of(1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0),
  Float32Array.of(0, 1),
  Float32Array.of(0, 0, 0, 0, 1, 0),
]
let offset = 0
const bufferViews = arrays.map(({ byteLength }) => {
  const byteOffset = offset
  offset += byteLength
  return { buffer: 0, byteOffset, byteLength }
})
const accessors = ['VEC3', 'VEC4', 'VEC4', 'SCALAR', 'VEC3'].map((type, i) => ({
  type,
  bufferView: i,
  componentType: i === 1 ? 5121 : 5126,
  count: i < 3 ? 3 : 2,
}))
Object.assign(accessors[0], { min: [0, 0, 0], max: [1, 1, 0] })
Object.assign(accessors[3], { min: [0], max: [1] })
const input = {
  asset: { version: '2.0' },
  scene: 0,
  scenes: [{ nodes: [0, 1] }],
  nodes: [{ mesh: 0, skin: 0 }, {}],
  skins: [{ joints: [1] }],
  meshes: [
    {
      primitives: [
        { attributes: { POSITION: 0, JOINTS_0: 1, WEIGHTS_0: 2 }, targets: [{ POSITION: 0 }] },
      ],
    },
  ],
  animations: [
    {
      samplers: [{ input: 3, output: 4 }],
      channels: [{ sampler: 0, target: { node: 1, path: 'translation' } }],
    },
  ],
  buffers: [{ uri: 'triangle.bin', byteLength: offset }],
  bufferViews,
  accessors,
}
const result = await loadGltf(JSON.stringify(input), {
  load: async () => Buffer.concat(arrays.map((a) => Buffer.from(a.buffer))),
})
console.log(result.meshes.length, result.instances.length, result.notes)
PROBE
```

</details>

## 실행한 회귀 검사

저장소 루트에서 실행했다. Passage 20건과 렌더링 패키지의 관련 7개 파일 64건이 통과했다. 도보·승하차·카메라와 명령 기록, 지형·구름·재질·물·시간축·가져오기·제출 시각을 다룬다. 자동 검사가 예술적 완성도까지 판정하지는 않는다.

```sh
npm --prefix examples/passage test
node --import tsx --test --test-concurrency=1 --test-reporter=spec \
  packages/rendering/tests/{scene-gltf,temporal,terrain,cloud,material,water,submission-timing}.test.ts
```

## 다음 실기 비교

**아래는 제안한 실험 절차다.** [기존 실행기](../../../playback.mjs)는 브라우저에서 관측한 카메라 제출 간격과 조작 흐름을 검사한다. 같은 틱의 주행을 반복하고 GPU 완료 시간을 대응시키려면 입력 기록과 장치 계측을 별도로 연결해야 한다.

| 고정할 입력 | 보존하거나 비교할 대상 |
| --- | --- |
| 15초 물가, 41.5초 헬멧, 51.5초 차체, 98초 역광 | 동일 카메라·음원 시각의 원본과 후보. 검은 모래의 젖음 경계, 물체 윤곽, 빛이 비치는 위치를 따로 확인한다. |
| 44~46초, 107~109초, 119~120초와 첫걸음 | 프레임 단위 잔상과 가림 해제, 카메라·음원 시각, 인계 횟수. 재생과 직접 탐색을 구분한다. |
| 능선 → 탑승 → 돌문 통과 → 선회·제동 → 하차 → 다시 걷기 | 같은 시작 상태와 틱별 입력을 기록해 재생한다. 바위 앞뒤 가림, 손발 접촉, 부양 높이, 하차 위치와 재탑승을 검사한다. |

- **기준 측정**. 장치·브라우저·전원 상태·출력·내부 크기와 시드를 고정한다. [실기 제한](../../../../../docs/features/rendering/v3/contract.ko.md#rd-01--허용-경로와-중단)을 따라 공용 잠금 아래 WebGPU와 WebGL 2를 한 번에 하나씩 검사한다. 각 조건을 예열 후 5회 반복해 구간별 프레임 간격 p95, 50ms 초과 수, 유효 GPU 시간·결측 사유, 최초 지형 읽기와 첫 조작까지의 시간을 남긴다. 5회 중앙값과 최솟값·최댓값을 기록하면 기준 측정은 완료다.
- **해상도 구분**. [재생기](../../../main.ts)는 높이를 `round(width / 2.32)`로 정한다. 기본 1392 × 600, `width=1920`은 1920 × 828이다. [제안서](../intro/proposal.ko.md#실시간-성능을-검증하는-방법)의 일반 1920 × 1080 목표(60fps, p95 18.5ms 이내, GPU 14ms 이내, 50ms 초과 0회)는 그 크기로 별도 시험해야 한다. 720p 검증 뒤에만 1080p로 올린다.
- **완료 조건**. 기준 변동 폭을 보고 비교 전 허용할 비용 상한과 개선할 화면 영역을 기록한다. 같은 시각·입력에서 목표 영역이 개선되고 위 표의 인계·가림·접촉 회귀가 없으며 두 API에서 비용 상한을 지킨 자료를 남긴다. 측정되지 않은 GPU 시간은 미확인으로 둔다.
- **중단 조건**. 첫 실험은 기준 1개와 변경안 최대 2개, 조건당 5회다. 실기 제한에 따른 장치 손실·멈춤·시간 초과는 즉시 중단한다. 안을 모두 써도 기준에 미달하면 미완료로 남기고 마지막 정상 프레임, 미달 조건과 다음에 확인할 원인을 보존한다.
