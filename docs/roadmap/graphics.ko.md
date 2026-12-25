# 렌더링과 머티리얼

[장기 로드맵](README.md) · [상위 도메인](domains.ko.md) · [단계별 목표](phases.ko.md)

표면이 빛에 반응하는 방식과 카메라가 그 결과를 화면에 담는 방식을 분리한다. 같은 재질을 여러 렌더링 경로에서 비교할 수 있어야 한다.

[Graphics](#graphics) · [Materials](#materials)

각 영역의 **현재 범위**는 [2026-12-19 구현 조사](README.md#구현-현황)를 기준으로 한다. 표의 `@engine/` 경로는 엔진이 제공할 기능을 분류한 설계안이다. 코드 예시는 목표 문법을 보여 준다.

## Graphics

**현재 범위** — [WebGPU·WebGL 2 렌더러](../../src/three/renderer.ts)가 [렌더 그래프](../../packages/scene/src/render-graph.ts)를 사용한다. [CPU 경로 추적](../guides/studies/worlds/reference.ko.md)은 별도 검증 경로다. [블룸 검사에서 확인한 차이](README.md#검증-기록)도 참고한다.

렌더 패스가 읽고 쓰는 자원과 의존성을 선언한다. 주력 백엔드 후보는 WebGPU다. 전용 하드웨어 광선 추적 지원을 전제하지 않고, 장치에 따라 컴퓨트 기반 구현이나 별도 백엔드를 검토한다.

GPU 버퍼와 장치별 파이프라인은 [실행 백엔드](execution.ko.md#backend)에, 노이즈와 공간 필드는 [기반 수학](language.ko.md#foundation)에 둔다.

### 그래픽스 기반

| 도메인 경로 | 기존 후보명 | 주요 기능 |
| --- | --- | --- |
| `@engine/graphics/rendering` | `@engine/rendering` | 렌더링 파이프라인 |
| `@engine/graphics/render-graph` | `@engine/render-graph` | 렌더 패스 의존성 및 실행 |
| `@engine/graphics/shader` | `@engine/shader` | 선언형 셰이더 구성 |
| `@engine/graphics/shader-graph` | `@engine/shader-graph` | 셰이더 그래프 |
| `@engine/graphics/mesh` | `@engine/mesh` | 메시 데이터 및 렌더링 |
| `@engine/graphics/instancing` | `@engine/instancing` | 인스턴싱 |
| `@engine/graphics/batching` | `@engine/batching` | Draw Call 배칭 |
| `@engine/graphics/culling` | `@engine/culling` | 가시성 검사 |
| `@engine/graphics/camera` | `@engine/camera` | 카메라 및 투영 |
| `@engine/graphics/viewport` | `@engine/viewport` | 뷰포트 및 렌더 타깃 |

### 라이팅 및 실시간 렌더링 기술

| 도메인 경로 | 기존 후보명 | 주요 기능 |
| --- | --- | --- |
| `@engine/graphics/lighting` | `@engine/lighting` | Directional, Point, Spot, Area Light |
| `@engine/graphics/volumetrics` | `@engine/volumetrics` | 볼류메트릭 렌더링 |
| `@engine/graphics/raytracing` | `@engine/raytracing` | 소프트웨어 기반 광선 추적 |
| `@engine/graphics/pathtracing` | `@engine/pathtracing` | 경로 추적 렌더링 |
| `@engine/graphics/denoising` | `@engine/denoising` | 노이즈 제거 |
| `@engine/graphics/visibility-buffer` | `@engine/visibility-buffer` | 가시성 기반 렌더링 |
| `@engine/graphics/lighting/pbr` | `@engine/pbr` | 물리 기반 렌더링 |
| `@engine/graphics/lighting/brdf` | `@engine/brdf` | GGX, Cook-Torrance, Disney BRDF |
| `@engine/graphics/lighting/shadows` | `@engine/shadows` | CSM, PCF, PCSS, VSM |
| `@engine/graphics/lighting/gi` | `@engine/gi` | 실시간 간접광 |
| `@engine/graphics/lighting/reflections` | `@engine/reflections` | SSR, Reflection Probe |
| `@engine/graphics/lighting/ambient-occlusion` | `@engine/ambient-occlusion` | SSAO, GTAO |
| `@engine/graphics/lighting/ibl` | `@engine/ibl` | Image-Based Lighting |
| `@engine/graphics/lighting/light-probes` | `@engine/light-probes` | 공간 기반 조명 샘플링 |
| `@engine/graphics/volumetrics/atmosphere` | `@engine/atmosphere` | 대기 산란 |
| `@engine/graphics/volumetrics/clouds` | `@engine/clouds` | 볼류메트릭 구름 |
| `@engine/graphics/volumetrics/fog` | `@engine/fog` | 안개 및 높이 기반 안개 |

### 포스트 프로세싱

| 도메인 경로 | 기존 후보명 | 주요 기능 |
| --- | --- | --- |
| `@engine/graphics/postprocess` | `@engine/postprocess` | 후처리 파이프라인 |
| `@engine/graphics/postprocess/antialiasing` | `@engine/antialiasing` | FXAA, SMAA, TAA, MSAA |
| `@engine/graphics/postprocess/tonemapping` | `@engine/tonemapping` | ACES, AgX, Reinhard |
| `@engine/graphics/postprocess/exposure` | `@engine/exposure` | 자동 노출 및 눈 적응 |
| `@engine/graphics/postprocess/color-grading` | `@engine/color-grading` | LUT, 색 보정 |
| `@engine/graphics/postprocess/bloom` | `@engine/bloom` | 빛 번짐 |
| `@engine/graphics/postprocess/depth-of-field` | `@engine/depth-of-field` | 피사계 심도 |
| `@engine/graphics/postprocess/motion-blur` | `@engine/motion-blur` | 모션 블러 |
| `@engine/graphics/postprocess/lens` | `@engine/lens` | 렌즈 왜곡, 플레어 |
| `@engine/graphics/postprocess/film` | `@engine/film` | 필름 그레인, 비네팅 |
| `@engine/graphics/postprocess/upscaling` | `@engine/upscaling` | 공간 및 시간 기반 업스케일링 |
| `@engine/graphics/postprocess/outline` | `@engine/outline` | 아웃라인 및 윤곽선 |

### 렌더링 스타일

- **Photorealistic** — 물리 기반 재질과 사실적인 조명
- **Stylized** — 셀 셰이딩과 비사실적 렌더링(NPR)
- **Cinematic** — 영화적 조명, 카메라와 후처리
- **Planetary** — 행성 규모 지형과 대기 산란

```ts
const Cinematic = () => rendering(
    pbr(),
    globalIllumination(),
    volumetricLighting(),
    temporalAntialiasing(),
    autoExposure(),
    toneMapping("ACES"),
    depthOfField(),
    colorGrading(),
    filmGrain(),
);
```

## Materials

**현재 범위** — [물리 기반 표면 계산](../../src/three/brdf.ts), [광물층 혼합](../../src/three/layered-material.ts), [재질 스트리밍](../guides/studies/rendering/material-streaming.ko.md)이 있다. 아래 범용 머티리얼 선언과 재질 라이브러리 전체는 목표다.

기본 표면 위에 균열, 물자국, 모서리 마모와 이끼를 겹쳐 오래된 콘크리트를 만든다. 각 층에 쓰인 마스크와 패턴은 다른 재질에서도 재사용한다.

| 도메인 경로 | 기존 후보명 | 주요 기능 |
| --- | --- | --- |
| `@engine/graphics/material` | `@engine/material` | 머티리얼 정의 및 합성 |
| `@engine/graphics/material/layer` | `@engine/material-layer` | 다중 재질 레이어 |
| `@engine/graphics/material/surface` | `@engine/surface` | 표면 속성 |
| `@engine/graphics/material/pattern` | `@engine/pattern` | 절차적 패턴 |
| `@engine/graphics/material/mask` | `@engine/mask` | 마스크 생성 및 합성 |
| `@engine/graphics/material/blending` | `@engine/blending` | 색상 및 필드 혼합 |
| `@engine/graphics/material/projection` | `@engine/projection` | UV, Triplanar Projection |
| `@engine/graphics/material/displacement` | `@engine/displacement` | 표면 변위 |
| `@engine/graphics/material/normal-map` | `@engine/normal-map` | 노멀맵 생성 |
| `@engine/graphics/material/parallax` | `@engine/parallax` | Parallax Occlusion Mapping |
| `@engine/graphics/material/subsurface` | `@engine/subsurface` | Subsurface Scattering |
| `@engine/graphics/material/anisotropy` | `@engine/anisotropy` | 이방성 반사 |
| `@engine/graphics/material/transmission` | `@engine/transmission` | 투과, 굴절 |
| `@engine/graphics/material/weathering` | `@engine/weathering` | 풍화, 부식, 오염 |
| `@engine/graphics/material/decals` | `@engine/decals` | 데칼 및 표면 흔적 |
| `@engine/graphics/material/library` | `@engine/material-library` | 재사용 가능한 재질 라이브러리 |

### 절차적 재질 라이브러리

| 분류 | 재질 |
| --- | --- |
| 건축 | 콘크리트, 벽돌, 시멘트, 석고 |
| 금속 | 철판, 강철, 알루미늄, 구리 |
| 자연 | 암석, 흙, 모래, 자갈 |
| 식생 | 나무껍질, 나뭇잎, 잔디 |
| 환경 | 눈, 얼음, 진흙, 물 |
| 산업 | 녹, 도장, 용접, 패널 |
| 생물 | 피부, 털, 비늘 |
| 특수 | 유리, 플라스틱, 발광체, 홀로그램 |

```ts
const WeatheredConcrete = material(
    concrete(),
    microPores(),
    cracks(),
    waterStains(),
    edgeWear(),
    mossAccumulation(),
    roughnessVariation(),
);
```

## 검증 예시

[작업등 실험](../guides/studies/worlds/reference.ko.md)처럼 카메라와 광원을 고정하고 직접광과 간접광의 선형 휘도를 각각 대조한다. 노출과 색 보정은 비교 후 적용한다.
