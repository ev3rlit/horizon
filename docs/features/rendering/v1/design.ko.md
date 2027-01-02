# 렌더링 설계

[개요](README.md) · [제안서](proposal.ko.md) · [설계 헌법](../../../../rules/constitution/README.md)

**렌더링 기능은 데이터다.** 셰이더 코드까지 포함해 문서 하나로 직렬화된다. 컴파일러가 이 문서와 장치의 역량을 받아 실행 계획을 만들고, 호스트가 프레임마다 계획을 스케줄링하고, 얇은 백엔드가 GPU 명령으로 바꾼다.

```text
render.define(...)  ->  Document  ->  compilePlan  ->  Plan  ->  scheduleFrame  ->  Device
   함수 합성              JSON         역량·의존성       JSON       갱신 주기·해상도    WebGPU / WebGL 2
```

타입의 원본은 [`ir/types.ts`](../../../../packages/rendering/src/ir/types.ts), [`shader/types.ts`](../../../../packages/rendering/src/shader/types.ts), [`device/types.ts`](../../../../packages/rendering/src/device/types.ts), [`scene/types.ts`](../../../../packages/rendering/src/scene/types.ts), [`host/types.ts`](../../../../packages/rendering/src/host/types.ts)다.

## 핵심 결정

| 문제                                         | 결정                                                                                                                                       | 근거                                                                             |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------- |
| WebGPU와 WebGL 2의 셰이더를 어떻게 함께 쓰나 | WGSL로 한 번 쓴다. 엔진이 구문 트리로 읽어 필요한 함수만 연결하고 GLSL ES 3.00도 만든다.                                                   | 제안서 4.3의 합성 계층. 두 언어로 따로 쓰면 결과가 갈라진다.                     |
| 컴퓨트가 없는 장치                           | 텍셀별 계산은 `image` 패스의 `kernel`로 선언한다. 백엔드가 컴퓨트나 전체 화면 그리기로 실행한다. 흩어 쓰기가 필요할 때만 구현을 따로 둔다. | 기존 구름 Optical Depth가 이 방식으로 두 API에서 같은 값을 냈다.                 |
| 여러 기능이 `scene.color`를 고칠 때의 순서   | 자원이 단계 목록을 선언하고 쓰기가 단계를 지정한다. 같은 단계에 순서가 정해지지 않은 쓰기가 둘 있으면 오류다.                              | 헌법 4장: 효과의 순서가 불명확하면 원인을 분석할 수 있어야 한다.                 |
| 같은 자원 덮어쓰기                           | 쓸 때마다 새 버전이 되고 읽기는 버전을 가리킨다. 뷰마다 자원을 따로 갖는다.                                                                | 기존 렌더러에서 반사 카메라가 주 카메라의 하늘을 덮어쓴 사례                     |
| 기능 사이의 의존                             | 기능은 서로를 모른다. 자원 이름이나 슬롯의 뜻만 안다. 모듈은 자신이 읽는 자원을 함께 갖고 다닌다.                                          | 헌법 3.8, 제안서 2.2                                                             |
| 환경 Field                                   | 위치를 받아 값을 돌려주는 슬롯이다. 텍스처, 버퍼, 절차적 함수, 시뮬레이션 중 무엇이 채워도 된다.                                           | 제안서 8.1                                                                       |
| CPU 작업                                     | 문서는 작업의 이름만 적고 호스트가 등록된 코드를 실행한다.                                                                                 | 선언을 직렬화할 수 있게 유지한다.                                                |
| 큰 좌표                                      | 1,024 m 정수 셀과 셀 안의 좌표로 올리고 셰이더에서 카메라 기준으로 뺀다.                                                                   | 정수 뺄셈이라 GPU 컴파일러가 정밀도를 바꾸지 못한다. Unreal LWC와 같은 목적이다. |
| 깊이                                         | 어디서나 reversed-Z와 무한 far를 쓴다. 가까운 쪽이 1이다.                                                                                  | Reed의 깊이 정밀도 분석                                                          |
| 화면 방향                                    | 모든 장치에서 첫 행이 위쪽이다. WebGL 2는 정점 출력에서 뒤집고 표시할 때 되돌린다.                                                         | 화면 공간 셰이더에 분기가 없다.                                                  |
| 조명 경로                                    | 불투명은 지연 셰이딩, 물과 투명 물체와 파티클은 순방향으로 그린다.                                                                         | 제안서 6.5의 Hybrid. AO·SSR·GI가 표면 정보를 읽어야 한다.                        |

## 엔진과 예제의 경계

**엔진은 만드는 수단을 제공한다.** [폴더 구조 규칙](../../../../rules/folder-structure/README.md)에 따라 재사용할 선언은 `libraries/`에, 환경별 조합은 `packs/`에, 장면의 연출과 조작은 `examples/`에 둔다.

| `packages/rendering`                                                        | 라이브러리·팩·예제의 결과물 |
| --------------------------------------------------------------------------- | -------------------------------- |
| 노이즈, 마스크, 높이 혼합, 레이어 합성, 투영, 노멀 연산, 표준 매개변수 표면 | 바위, 이끼, 모래, 금속, 콘크리트 |
| 필드 연산, 지형 생성과 침식 연산, 분포 연산                                 | 완성된 산악 지형과 숲            |
| 물리 매개변수를 받는 대기, 구름, 파도 계산                                  | 노을, 폭풍 하늘, 특정 바다와 강  |
| 파티클의 생성, 힘, 충돌, 그리기 연산                                        | 비, 눈, 반딧불                   |

- 엔진 패키지에는 특정 물질이나 장소의 이름과 그 수치를 넣지 않는다. 기본값은 중립적이거나 물리적인 값이다.
- 예제는 공개된 진입점만 쓴다. 예제를 만들 때 비공개 코드나 긴 셰이더가 필요하면 엔진에 연산이 빠진 것이므로 연산을 추가한다.
- 합성한 결과는 다시 다른 합성의 입력이 된다.

근거는 헌법의 Built-in by Composition 원칙과 사용자의 결정이다.

## 기능끼리 만나는 자원

| 자원                  | 형식                      | 내용과 단계                                                                                                                                                       |
| --------------------- | ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `scene.depth`         | `depth32float`, render    | reversed depth. 단계 `occluder → opaque`. `occluder`는 이전 프레임의 깊이로 보였던 것만 그린 상태로, 남은 것의 가림 판정에 쓴다. 다른 기능은 `opaque`를 읽고 쓴다 |
| `gbuffer.albedo`      | `rgba8unorm-srgb`, render | rgb 확산 색, a 재질 AO. 단계 `opaque`, `decal`                                                                                                                    |
| `gbuffer.normal`      | `rgba16float`, render     | xy 팔면체 월드 노멀, z roughness, w metallic. 단계 `opaque`, `decal`                                                                                              |
| `gbuffer.material`    | `rgba8unorm`, render      | r 셰이딩 모델 번호/255, g 투과·피하 산란, b 습윤, a 반응 마스크. 단계 `opaque`, `decal`                                                                           |
| `gbuffer.motion`      | `rg16float`, render       | 현재 UV − 이전 UV. 지터를 뺀 값. 단계 `opaque`                                                                                                                    |
| `scene.reactive`      | `r8unorm`, render         | 유리, 물, 파티클처럼 `gbuffer.motion`이 따르지 않는 것이 픽셀을 덮는 비율. 그리는 기능이 `max`로 섞는다                                                           |
| `scene.color`         | `rgba16float`, render     | 장면 기준 선형 휘도(노출 전). 단계 `emissive`, `lighting`, `sky`, `water`, `volume`, `particles`                                                                  |
| `scene.resolved`      | `rgba16float`, output     | 시간축 처리나 확대를 거친 선형 색. 만드는 기능은 하나다. 단계 `resolve`, `depthOfField`, `motionBlur`, `bloom`, `lens`, `film`                                    |
| `display.color`       | `rgba8unorm`, output      | 화면 부호화된 색. 단계 `toneMapping`, `overlay`                                                                                                                   |
| `lighting.shadow`     | `rgba8unorm`, render      | r 태양 가시성, g 접촉 그림자, b·a 예비                                                                                                                            |
| `lighting.occlusion`  | `rgba8unorm`, render      | rgb bent normal(0.5 중심), a 간접광 가시성                                                                                                                        |
| `lighting.indirect`   | `rgba16float`, render     | 확산 간접 조도. a는 신뢰도이며 모자란 만큼 하늘 조도로 채운다.                                                                                                    |
| `lighting.reflection` | `rgba16float`, render     | 정반사 입사 휘도. a는 신뢰도이며 모자란 만큼 프로브와 하늘로 채운다.                                                                                              |

`lighting.*`은 선택적으로 읽는다. 없으면 조명 패스가 기본값으로 동작하므로, 기능을 빼도 다른 기능을 고칠 필요가 없다.

## 슬롯

월드 위치 인자는 카메라 셀 기준 상대 좌표(m)다. 절대 좌표가 필요하면 `world.absolute` 모듈로 셀과 셀 안 좌표를 얻는다.

| 슬롯                                        | 서명                                                                           | 채우지 않았을 때                                         |
| ------------------------------------------- | ------------------------------------------------------------------------------ | -------------------------------------------------------- |
| `material.surface`                          | `fn material_surface(input: SurfaceInput) -> Surface`                          | 표 기반 PBR                                              |
| `material.offset`                           | `fn material_offset(input: VertexInput, time: f32) -> vec3f`                   | 0                                                        |
| `sun.visibility`                            | `fn sun_visibility(p: vec3f, n: vec3f) -> f32`                                 | 1                                                        |
| `light.visibility`                          | `fn light_visibility(light: u32, p: vec3f, n: vec3f) -> f32`                   | 1; `light`는 `scene.lights`의 원소 번호                  |
| `cloud.transmittance`                       | `fn cloud_transmittance(p: vec3f) -> f32`                                      | 1                                                        |
| `sky.radiance`                              | `fn sky_radiance(direction: vec3f, roughness: f32) -> vec3f`                   | 단색 하늘                                                |
| `sky.irradiance`                            | `fn sky_irradiance(normal: vec3f) -> vec3f`                                    | 단색 하늘                                                |
| `sky.reflection`                            | `fn sky_reflection(direction: vec3f, roughness: f32) -> vec3f`                 | `sky.radiance`; 영상 기반 조명이 미리 거른 하늘로 채운다 |
| `environment.probes`                        | `fn environment_probes(p: vec3f, direction: vec3f, roughness: f32) -> vec4f`   | 0; 지역 프로브의 휘도, a는 신뢰도이며 rgb에 곱해져 있다  |
| `environment.radiance`                      | `fn environment_radiance(p: vec3f, direction: vec3f, roughness: f32) -> vec3f` | `sky.reflection` 위에 `environment.probes`를 얹은 값     |
| `sun.radiance`                              | `fn sun_radiance(p: vec3f) -> vec3f`                                           | 입력 `sun.illuminance`                                   |
| `atmosphere.aerial`                         | `fn atmosphere_aerial(uv: vec2f, distance: f32) -> vec4f`                      | `vec4f(0,0,0,1)`; rgb 산란, a 투과율                     |
| `volume.medium`                             | `fn volume_medium(p: vec3f) -> vec4f`                                          | 0; rgb 산란 계수, a 소멸 계수, 1/m                       |
| `volume.integrated`                         | `fn volume_integrated(uv: vec2f, distance: f32) -> vec4f`                      | `vec4f(0,0,0,1)`                                         |
| `terrain.height`                            | `fn terrain_height(p: vec2f) -> f32`                                           | 매우 낮은 값(지형 없음)                                  |
| `terrain.normal`                            | `fn terrain_normal(p: vec2f) -> vec3f`                                         | 위쪽                                                     |
| `surface.deformation`                       | `fn surface_deformation(p: vec2f) -> vec4f`                                    | 0; 높이 변화, 압축, 교란, 노출                           |
| `environment.wind`                          | `fn environment_wind(p: vec3f) -> vec3f`                                       | 입력 `weather.wind`, m/s                                 |
| `environment.moisture` · `wetness` · `snow` | `fn environment_moisture(p: vec3f) -> f32`                                     | 입력값                                                   |
| `environment.temperature`                   | `fn environment_temperature(p: vec3f) -> f32`                                  | 입력값, °C                                               |
| `water.surface`                             | `fn water_surface(p: vec2f) -> vec4f`                                          | 매우 낮은 값; 높이와 노멀 xz, 거품                       |
| `water.flow`                                | `fn water_flow(p: vec2f) -> vec2f`                                             | 0, m/s                                                   |
| `probe.irradiance`                          | `fn probe_irradiance(p: vec3f, n: vec3f) -> vec4f`                             | 0; a는 신뢰도                                            |

교체할 수 있는 계산도 슬롯이다. BRDF의 항은 `brdf.distribution`·`masking`·`fresnel`·`diffuse`, 광원 후보 목록은 `lighting.candidates`, 노출은 `exposure.factor`·`weight`, 색 보정과 톤 곡선은 `grade.scene`·`grade.display`·`tone.curve`, 조리개 모양과 렌즈의 투과율은 `lens.aperture`·`lens.transmission`이 맡는다. 서명은 [`lighting/`](../../../../packages/rendering/src/features/lighting)과 [`post/`](../../../../packages/rendering/src/features/post)에 있다.

## 시간축 처리

`temporalResolve`가 `bilinearResolve`를 대신한다. 합성에서 하나를 빼고 다른 하나를 넣는 것 말고는 바꿀 것이 없다. 렌더 크기는 뷰의 `scale`로 정하고 프레임마다 바꿔도 된다. 기록이 출력 크기이므로 크기가 바뀌어도 이어진다. 출력 크기나 월드가 바뀌거나 `cut`을 주면 기록을 버린다.

다른 기능은 슬롯으로만 시간축 처리를 안다. 채우는 기능이 없으면 모든 프레임이 완성된 그림이라는 뜻의 값이 된다.

| 슬롯                | 뜻                                                                           | 기본값        |
| ------------------- | ---------------------------------------------------------------------------- | ------------- |
| `temporal.phase`    | 평균할 프레임의 번호. 노이즈의 시드에 더한다                                 | 0             |
| `temporal.jitter`   | `scene.resolved`의 위치에서 `scene.*`, `gbuffer.*`의 같은 위치까지의 UV 거리 | 0             |
| `temporal.detail`   | 텍스처를 거르는 넓이의 배율                                                  | 1             |
| `exposure.previous` | 측광보다 먼저 실행되는 패스가 쓰는 노출. 가중치에만 쓴다                     | 카메라의 노출 |

`scene.resolved`를 읽으면서 깊이나 움직임도 읽는 패스는 `temporal.jitter`를 더한다. `view.jitter`를 직접 읽으면 시간축 처리가 없는 문서까지 흔들린다.

재투영, 이웃 색 범위 제한, 드러난 곳의 판정, 누적은 모듈 `temporal.reprojection` · `motion` · `clip` · `sampling` · `validity` · `accumulation`이다. `accumulateOverTime`은 이것들로 AO, 반사, 간접광 같은 신호를 프레임에 걸쳐 평균하는 패스를 만든다.

## 카메라 효과

`scene.resolved`의 단계가 빛이 지나는 순서를 정한다. 문서에 적은 순서는 상관없다. 한 단계에 두 효과가 쓰거나 자기 단계를 다시 읽으면 컴파일 오류다. 사용자의 효과도 단계 사이에 같은 방법으로 들어간다.

| 효과           | 단계           | 따르는 값                                                                   |
| -------------- | -------------- | --------------------------------------------------------------------------- |
| `depthOfField` | `depthOfField` | 카메라의 화각, 조리개, 초점 거리와 센서 높이. 조리개 모양은 `lens.aperture` |
| `motionBlur`   | `motionBlur`   | 카메라의 셔터 시간이나 `shutterAngle`. 움직임은 `scene.motion`              |
| `lensEffects`  | `lens`         | 색수차의 폭과 렌즈 투과율 `lens.transmission`. 기본값은 코사인 네제곱 법칙  |
| `filmGrain`    | `film`         | 노출된 밝기의 제곱근에 비례하는 편차. 프레임 번호가 같으면 무늬도 같다      |

## 갱신 주기와 완료 상태

패스는 `cycle`에 속할 수 있다. 주기가 시작될 때 입력을 고정하고, 마지막 부분이 끝나야 결과를 공개한다. 그 전까지 소비자는 직전에 완성된 결과를 읽는다. `interpolate`를 선언하면 직전 결과와 새 결과를 섞으며, 다음 결과가 늦으면 새 결과에서 멈춘다. 하늘의 8 Hz 갱신, 프로브, 구름 그림자가 같은 규칙을 쓴다.

어떤 패스가 언제 실행되는지는 뷰의 시각과 프레임 번호만으로 정해진다. 같은 프레임 입력을 처음부터 넣으면 같은 화면이 나온다.

## 준비 상태

`renderer.view()`는 문서의 모든 파이프라인이 준비된 뒤에 끝난다. 그 전에는 뷰가 없으므로 일부만 그려진 화면이 나올 수 없다. 문서나 디버그 뷰를 바꾸면 새 파이프라인이 모두 준비될 때까지 이전 문서로 계속 그린다. 잃어버린 장치를 다시 만드는 동안에는 마지막 화면이 남는다. 캡처는 이 약속을 그대로 기다린다.

`progress`는 준비된 파이프라인 수와 전체 수를 알려 주므로, 페이지가 진행 상황을 보여 줄 수 있다. 링크는 8 ms씩 나누어 실행하고 긴 셰이더부터 컴파일한다. WebGL 2에서는 드라이버가 첫 프레임에 나머지를 컴파일할 수 있으므로, 그 프레임이 끝날 때까지 가림막을 유지한다.

셰이더와 파이프라인은 내용으로 구분한다. 내용이 같은 프로그램은 장치 하나에서 한 번만 컴파일하고, 바뀌는 숫자는 상수 대신 유니폼으로 둔다. 첫 실행 시간은 서로 다른 셰이더의 수와 각 셰이더가 선언한 텍스처 종류의 수로 거의 정해진다.

## 실패로부터 정한 규칙

기존 렌더러의 기록에서 가져왔다.

- 패스 안에서 다른 뷰를 그리지 않는다.
- 패스별 GPU 시간은 겹칠 수 있으므로 더하지 않는다. 구간의 합집합을 쓴다.
- GPU 시간을 재지 못하면 비워 둔다. CPU 시간으로 대신하지 않는다.
- Hi-Z는 가장 먼 값을 남기고, 이전 프레임으로 거른 물체를 같은 프레임에 다시 검사한다.
- 보이는 목록은 누적합으로 압축한다. 원자적 덧붙이기는 순서가 바뀌어 화면이 깜빡였다.
- 그리기 호출이나 삼각형 수가 줄었다고 빨라졌다고 말하지 않는다. 시간을 잰다.
- 두 API의 결과를 서로 비교한다. 한쪽만 반복하면 일관된 오류를 놓친다.
