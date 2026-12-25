# Everlight 실시간 렌더링 기능 원장

[현재 개발 순서](../../../docs/roadmap/reference.ko.md) · 아래 P0–P8은 기존 실시간 경로의 분류다. 과거 측정값은 당시 빌드의 기록이다.

**목표**　개발자가 TypeScript로 월드와 렌더링 정책을 작성하고, 같은 장면을 Studio에서 편집하고 Player에서 걷고 지정 프레임으로 촬영한다. 첫 품질 기준은 라우마강을 따라 걸을 때 물속의 돌, 젖은 강둑, 이끼와 먼 산이 하나의 공간으로 보이는 것이다.

**범위**　12개 분야, 172개 기능. 체크박스 하나가 기능 하나다. P0–P8은 첫 적용 순서이며 분야 번호와 별개다. 같은 문제를 푸는 기법은 대조 실험을 거쳐 조합을 고른다. 모든 효과를 동시에 켤 필요는 없다.

**현재 진척**　2026-12-18 기준 37개 항목에서 수용 기준을 확인했다. 렌더링 기반 9개, HDR 1개, 바위 재질 3개, 강물 7개, 가상화 지오메트리 17개다. 남은 135개에는 일부 구현한 기능도 포함한다. 당장 검증할 장면은 잔디 없는 롬스달렌 강변(M04, M15–M31)이다. 기존 검증 대기 항목은 **E12**의 메모리 한도 확대, **H01·H02·H04–H07**의 시간축 안정화, **G06·G10**의 GPU 가시성과 상세도 전환 검증, **W07·W08**의 수위와 파고 변화다.

**기록 규칙**　구현 일부가 있으면 각 절의 ‘현재’에 기록한다. 체크는 해당 줄의 수용 기준과 재현 가능한 근거를 함께 남겼을 때만 한다. 기존 기능도 같은 기준으로 확인한다. 보류하거나 대체한 항목은 이유와 비교 결과를 남긴다.

## 개발 순서

| 단계 | 먼저 만들 것 | 다음 단계로 넘어갈 근거 |
| --- | --- | --- |
| P0 | Render Graph, G-Buffer / MRT, Depth Pyramid, GPU Profiling | 장면을 한 번만 그리고 요청한 중간 결과만 생성한다. 기본 경로의 픽셀과 GPU 비용을 비교한다. |
| P1 | Motion Vector, Temporal Reprojection, TAA | 카메라 회전, 풀잎, 물결에서 떨림과 잔상을 각각 측정한다. 컷과 임의 탐색에서 이력이 섞이지 않는다. |
| P2 | PBR, GTAO, Contact Shadows | 같은 바위의 역광·그늘·젖은 면과 바닥 접점을 근접 촬영한다. |
| P3 | 수심, 굴절, Flow Map, Shoreline Blending | 수위를 바꿔도 잠긴 돌이 이어지고 장애물 뒤 물결의 방향이 맞는다. |
| P4 | GPU Culling, Meshlet, Screen Space Error LOD | 가시성 제거 전후의 실루엣과 패스별 제출량을 함께 비교한다. |
| P5 | Virtual Texturing, Displacement, 절차적 자연물 배치 | 지표와 수십 km 원경 사이를 이동해도 타일 경계나 배치 변화가 튀지 않는다. |
| P6 | Dynamic GI, Reflection, Shadow Cache | 태양과 차폐체를 움직일 때 누광, 지연, 화면 밖 반사 오류를 확인한다. |
| P7 | Volumetric Atmosphere, 날씨, 식생 상호작용 | 비와 바람을 바꾸면 구름·수면·토양·식생이 서로 맞게 반응한다. |
| P8 | Temporal Upscaling, Dynamic Resolution, 카메라와 색 관리 | 같은 연출에서 해상도별 시간·잔상·세부 묘사와 출력 색을 대조한다. |

### TypeScript로 사용하는 엔진

개발자는 지형 표고와 침식, 강 폭·수심·유속, 바위 분포와 이끼, 조명과 반사, 렌더러의 품질 정책을 타입으로 조합한다. [World](../../../packages/engine/src/world.ts)와 [Runtime](../../../packages/engine/src/runtime.ts)을 공통 진입점으로 유지한다. 월드 파일에는 검증 가능한 데이터만 저장한다. 미지원 설정은 타입과 런타임 진단에서 구분한다.

- **제작**　TypeScript의 지형·물·바위·조명·카메라 설정을 같은 월드 문서로 직렬화한다. 편집, 되돌리기, 다시 열기와 프레임 지정 촬영을 왕복 시험한다.
- **실행**　Everlight가 렌더 그래프와 품질 정책을 관리한다. Three.js의 카메라·리소스와 TSL을 사용하고 필요한 연산은 WGSL로 구현한다. GPU 병렬 처리는 렌더 패스와 컴퓨트 패스로 나눈다.
- **호환성**　WebGPU를 주 경로로 삼고 WebGL 2에서 같은 결과를 낼 수 없는 기능은 대체 경로와 차이를 명시한다. 장치 한도 초과, 셰이더 오류, 장치 분리 시 기존 작업을 보호한다.

### 검증 장면과 측정 방법

- [Romsdalen](../worlds/08-romsdalen.json)의 `stones`와 `reach`에서 젖은 자갈과 물속 바위를 확인한다. 370–405프레임의 이동 구간과 전체 721프레임 보행 경로를 구분한다.
- [Jungfrau](../worlds/07-jungfrau.json)의 `cushion`에서 미세 식생을, [Stokksnes](../worlds/04-stokksnes.json)에서 해안선을, [Rime](../worlds/00-rime.json)에서 구조물과 밝은 발광부를 대조한다.
- [현장 사진](../../../docs/references/README.md)과 동일 카메라의 변경 전후, 효과를 끈 대조군을 함께 본다. 스틸로 경계를 살피고 연속 프레임으로 떨림·잔상·전환을 확인한다. 픽셀 차이는 재현성 검사에 쓴다.
- [기존 기준](../../../docs/guides/architecture/scope.ko.md)에 따라 Apple Silicon에서 내부 1920×800, 30fps의 33.3ms를 먼저 측정한다. 다음 목표는 60fps의 16.7ms와 2592×1080 고품질 미리보기다. CPU 제출, GPU 타임스탬프, 완료 대기, 실제 재생의 중앙값과 p95를 구분한다. 캡처와 성능 측정은 별도로 한다.
- 기본 검사에는 `npm test`와 `npm run build`를 쓴다. 장면별 GPU 회귀, 기기·브라우저·해상도·시드·옵션·표본 수와 한계를 구현 기록에 남긴다.

## 구현과 검증 기록

### 첫 실행

`npm --prefix examples/studio run dev`에서 Romsdalen의 `stones` 또는 `reach`를 연다. **속성(I) → 환경 → 렌더 패스**에서 **강물 · 수심과 굴절**, **바위 · 젖음과 GGX 반사**, **바위 · 화면 크기별 정밀도**를 독립적으로 켜고 끈다. **수면 → 수중 감쇠**에서 빨강·초록·파랑을 바꾸면 지형을 다시 생성하지 않고 다음 프레임에 반영된다. 화면 크기별 정밀도를 켜면 **바위 허용 오차**를 픽셀 단위로 조절할 수 있다. 값이 작을수록 미세한 형태를 더 멀리까지 유지한다. 기본 예제 중 Romsdalen만 세 옵션을 켰다. Player에서는 빌드 후 `npm --prefix examples/studio run play:romsdalen -- --bookmark=stones --gate`로 바로 확인한다.

Studio와 Player의 **F8**과 **Shift+F8**은 최종 색상, 깊이, 법선, 재질, 카메라 속도, 그림자, 식생 LOD를 순환한다. 깊이 화면에서 **[** 와 **]** 로 단계를 바꾼다. 백틱 키로 성능 패널을 열 수 있다. 진단 중에도 촬영 파일에는 최종 색상이 담긴다.

기존 TypeScript 호스트에서는 [ThreeRenderer](../../../src/three/renderer.ts)를 다음과 같이 사용할 수 있다. `world`는 파싱한 산악 하천 월드다. 예산은 선택 사항이며 바이트 단위다.

```ts
const renderer = await ThreeRenderer.create(canvas, { previewTargetBudgetBytes: 256 * 1024 ** 2 })
const engine = new Runtime(renderer, generate)
renderer.resize(canvas.clientWidth, canvas.clientHeight)
world.render.passes = { ...world.render.passes, waterRefraction: true, rockBRDF: true }
world.render.rockPixelError = 1.4 // 화면에서 추정한 오차, 단위 px
if (world.water) world.water.extinction = [2.25, 0.94, 1.18] // RGB 순서, 단위 m⁻¹
await engine.load(JSON.stringify(world), { bookmark: 'stones' })
renderer.setDebugView('depth', 3)
engine.draw()
console.log(renderer.frameGraph, renderer.targetBudget, renderer.memory)
renderer.setDebugView('color')
engine.draw()
```

산악 하천 월드에 `water.shoreDepth`가 있으면 굴절 경로를 사용할 수 있다. `water.extinction`은 RGB별 0–16 m⁻¹, `render.rockPixelError`는 0.25–8 px 범위다. 둘 다 같은 월드를 연 상태에서 값을 조절할 수 있다. 처음 굴절을 켜거나 바위 단계 선택을 추가·제거하면 스테이지가 교체되며 기존 지형과 배치 데이터를 재사용한다.

### 2026-12-16 · Apple Silicon, Chromium, WebGPU와 WebGL 2

| 항목 | 구현과 재현 방법 | 확인한 범위 |
| --- | --- | --- |
| E01–E03 | [그래프 컴파일러와 풀](../../../packages/scene/src/render-graph.ts), [실행 경로](../../../src/three/frame-pipeline.ts), [단위 검사](../../../tests/render-graph.test.ts) | 출력부터 역추적해 실행할 패스를 정한다. 외부 입력과 내보낼 결과의 수명을 구분한다. 호환 타깃 재사용, 별도 스테이지의 독립 소유, 실패와 이중 해제를 검사한다. |
| E04, E05 | [표면 버퍼](../../../src/three/surface-buffer.ts), [깊이 피라미드](../../../src/three/depth-pyramid.ts), `npm --prefix examples/studio run test:frame-pipeline` | 한 번의 불투명 지오메트리 제출로 HDR·월드 법선·재질 ID·카메라 속도·가시율·식생 단계를 쓴다. 8개 크기 × 두 깊이 방향에서 API마다 5,916개 축소 결과를 원본을 직접 스캔한 CPU 값과 대조했다. 타깃 하나만 허용한 경로도 시험했다. |
| C01, E15, E17 | [표면 기준 장면](../tests/surface-probe.mjs)과 [고정 시점 비교](../tests/frame-pipeline.mjs) | 선형 밝기 4를 보존하고 직접 출력과 합성 출력의 PNG가 일치했다. Rime과 Romsdalen에서 진단 → 촬영 → 복귀, 네 번의 크기 변경 뒤 타깃·텍스처·지오메트리 개수를 확인했다. 결과는 `artifacts/frame-pipeline/{webgpu,webgl}/`에 남긴다. |
| E12 | [미리보기 예산](../../../src/three/frame-budget.ts), [단위 검사](../tests/frame-pipeline.test.ts) | HDR·MSAA·블룸·진단·전체 깊이 단계·선택적 수면 타깃의 픽셀 용량을 보수적으로 계산한다. Rime에서 4MiB 한도로 내부 322×134, 지정 촬영 2592×1080과 복귀를 확인했다. 버퍼를 포함하는 Three 추적치는 중복 합산하지 않는다. 에셋·그림자·반사·드라이버 메모리의 통합 제어는 남아 있다. |
| E13 | `npm --prefix examples/studio run test:incremental`, `npm --prefix examples/studio run test:lifetime` | 23개 증분 편집을 전체 생성과 비교했다. 9개 월드 교체와 중단 시험에서 워커 46개를 순차 생성했고 동시 최대 1개, 종료 뒤 워커·리스너·관찰자·예약 콜백은 0개였다. 픽셀 해시 검사 결과는 아래에 별도로 기록했다. |
| E14 | [타임스탬프](../../../src/three/diagnostics.ts), `renderer.timer.sample(() => engine.draw(), true)` | WebGPU의 실제 패스 이름과 쿼리 위치를 연결한다. 같은 이름의 중첩 구간은 한 번만 센다. WebGL 2는 하나의 경과 시간 쿼리로 전체 제출을 감싼다. 기기 분리 중 대기하던 쿼리는 `npm --prefix examples/studio run test:loss`로 폐기를 확인한다. 타이머 미지원이나 무효 표본은 미측정으로 표시한다. |
| G03 | [바위 단계 선택](../../../src/three/crag-lod.ts), [검사](../tests/crag-lod.test.ts), `npm --prefix examples/studio run test:crag-error` | 스캔 15종의 최상세 메시와 나머지 세 단계 사이에서 정점·면 중심의 양방향 거리를 쟀다. 각 단계의 95백분위 중 최댓값은 정규화한 길이의 5.4943%, 2.0198%, 0.8231%다. 실제 크기·거리·화각·내부 해상도로 투영한 뒤 단계를 선택한다. 배치·피킹 ID·원점 이동·시점 복귀를 검사했다. |
| M01, M02, M09 | [직접광과 재질](../../../src/three/brdf.ts), [GPU 기준 장면](../tests/brdf-probe.mjs), `npm --prefix examples/studio run test:brdf` | 10개 기준 구와 32,768개 방향 표본을 사용한다. 독립적으로 계산한 Smith 가림과 GGX 적분을 대조했다. 고정 미세 요철 앞에서 카메라를 16번 옮겼을 때 픽셀별 밝기 변동의 RMS는 0.3085에서 0.1959로, 밝기 평균은 0.2932에서 0.2569로 변했다. 단위는 선형 밝기다. 결과는 `artifacts/brdf/{webgpu,webgl}/`에 남긴다. |
| W01, W02, W04, W05 | [강물 광학](../../../src/three/river-optics.ts), [수조 기준 장면](../tests/river-probe.mjs), `npm --prefix examples/studio run test:river` | 45° 시선에서 1m 강바닥과 19cm 깊이의 돌을 약 99.5cm와 18.6cm로 구분했다. 굴절 위치, 전경과 화면 밖 표본 차단, RGB 투과율, 수직·45°·접선 반사율을 CPU 계산과 대조했다. `stones`, `reach`에서 지오메트리 제출량이 같고 RGBA16F 타깃 한 장이 추가된다. 두 API에서 감쇠 계수를 변경한 뒤 복원했을 때 원본과 픽셀이 일치했다. 비교 PNG와 수치는 `artifacts/river/{webgpu,webgl}/`에 남긴다. |
| W10 | [경사 강둑 검사](../tests/river-bank-probe.mjs), `npm --prefix examples/studio run test:river` | 20% 경사에서 수위 −20cm부터 +20cm까지 2.5cm 간격으로 17단계를 검사했다. API 두 개, 깊이 두 방향, 대각선 두 방향에서 총 8,982,664픽셀을 확인했다. 마른 부분의 반사와 14cm보다 깊은 부분의 빈틈은 0건이었다. 삼각형 대각선을 뒤집었을 때 수면 피복률 차이는 최대 0.00036이었다. 실제 협곡 전체의 물가에는 추가 검사가 필요하다. |

### Romsdalen 보행 비용과 비교 화면

`NATIVE_GPU=1 npm --prefix examples/studio run bench:river`로 두 API에서 같은 370–405프레임을 비교한다. Apple M1 Max, macOS 26.2, Chromium 156.0.8078.4, 내부 1920×800, MSAA 4× 조건이다. **기존**은 굴절·GGX·화면별 바위 정밀도를 끈 대조군이고 **적용**은 예제 기본 설정이다. 두 설정을 교대로 네 묶음씩 실행했다. 매번 12프레임을 준비한 뒤 36프레임씩, 설정별 총 144프레임을 기록했다. GPU 쿼리 24개는 별도로 수집했다.

| API | 설정 | CPU 제출 p50 / p95 | 완료 대기 포함 p50 / p95 | GPU 쿼리 p50 / p95 |
| --- | --- | --- | --- | --- |
| WebGPU | 기존 | 2.4 / 4.1 ms | 28.6 / 30.9 ms | 29.03 / 30.21 ms |
| WebGPU | 적용 | 3.6 / 5.3 ms | 28.2 / 30.2 ms | 28.97 / 29.56 ms |
| WebGL 2 | 기존 | 3.3 / 4.2 ms | 42.4 / 43.9 ms | 유효 표본 0 / 24 |
| WebGL 2 | 적용 | 3.9 / 4.9 ms | 43.7 / 45.8 ms | 유효 표본 0 / 24 |

- **측정 범위**　완료 대기에는 CPU 제출과 GPU 완료 펜스가 포함된다. 한 번에 한 프레임만 제출한 결과다. 30초 연속 재생은 다음과 같이 별도로 측정한다. 이번 구간의 WebGPU p95는 33.3ms 안에 들었다. WebGL 2는 이 기준을 넘었다. 두 설정의 작은 차이로 속도 향상을 단정하지 않는다.
- **신뢰도**　WebGL 2의 단일 타이머가 쿼리 시작부터 결과 수신까지의 경과 시간보다 큰 값을 반환했다. 두 API에서 시계 정밀도 여유 0.2ms를 넘는 표본을 폐기한다. 정상 프레임의 성능 패널은 GPU를 강제로 기다리지 않는다.
- **자원**　이 해상도에서 수면용 RGBA16F 한 장은 11.72MiB다. 바위 단계 선택만 바꿨을 때 전체 제출 삼각형은 `stones`에서 1,288만 → 1,193만 개, 낮은 `shore`에서 1,100만 → 1,179만 개로 변했다. 원경과 극근접에서 비용 변화 방향이 다르다.
- **재현 파일**　[측정 스크립트](../tests/river-quality.mjs)가 `artifacts/river-quality/{webgpu,webgl}/`에 `report.json`, `samples.json`과 `stones`, `reach`, `shore`, `close` 네 시점의 동일 카메라 PNG를 저장한다. `off`와 `on`을 같은 배율로 비교한다. 앞의 두 시점은 월드 북마크, 뒤의 두 시점은 397프레임의 근접 검사 카메라다.
- **비교 화면**　측정이 끝나면 `artifacts/river-quality/compare.html`을 열어 장면과 API를 고르고 가운데 선을 움직인다. 보관한 결과에서 `npm --prefix examples/studio run bench:river -- --compare`를 실행하면 두 보고서의 월드 해시와 해상도, PNG 16장의 SHA-256을 대조하고 [비교 화면](../tests/river-compare.html)을 다시 만든다.

### 30초 경로의 연속 재생

`NATIVE_GPU=1 npm --prefix examples/studio run bench:river -- --playback`으로 예제 기본 설정을 재생했다. 애니메이션 루프 안에서 캡처·타임스탬프·GPU 완료 대기를 수행하지 않았다. 화면 갱신 콜백 간격을 사용한 결과로, 실제 디스플레이의 표시 시각이나 완성된 게임 전체의 성능은 따로 검증한다.

| 내부 해상도 | API | 재생한 프레임 수 | 평균 프레임률 | 프레임 간격 p50 / p95 |
| --- | --- | --- | --- | --- |
| 1920×800 | WebGPU | 1,193 | 39.74fps | 25.9 / 27.7ms |
| 1920×800 | WebGL 2 | 836 | 27.85fps | 36.5 / 38.9ms |
| 1728×720 | WebGPU | 1,338 | 44.59fps | 22.8 / 24.7ms |
| 1728×720 | WebGL 2 | 926 | 30.83fps | 33.0 / 35.3ms |
| 1536×640 | WebGPU | 1,503 | 50.08fps | 20.6 / 21.8ms |
| 1536×640 | WebGL 2 | 1,066 | 35.50fps | 28.9 / 30.6ms |

해상도별로 같은 월드와 4× MSAA를 사용했다. 예를 들어 `WIDTH=1536 HEIGHT=640 OUT=artifacts/cinematic/scale80 NATIVE_GPU=1 npm --prefix examples/studio run bench:river -- --playback`으로 별도 폴더에 결과를 남긴다. WebGL 2의 1728×720에서는 평균이 30fps를 넘어도 p95가 33.3ms보다 길다. 1536×640의 p95는 30.6ms, 최장 프레임은 34.3ms다. 해상도 자동 변경은 적용하지 않았다.

**검증 자료**　`npm test`에서 205개 검사가 통과했다. `npm run build`는 성공했고 기존 번들 크기 경고가 있다. `npm --prefix examples/studio run test:alpine-views`로 네 경관의 251장을 저장하고 재방문·표면·반사·거리별 화면을 대조했다. `npm --prefix examples/studio run test:hmr`, `test:origin`, `test:depth`, `test:capture`도 통과했다. 별도의 시연 영상은 소리 없이 24fps로 렌더링했으며 18초 동안의 432프레임과 재생 시각을 FFmpeg와 ffprobe로 확인했다.

**아직 확인할 점**

- 바위의 픽셀 오차는 시점과의 거리로 환산한 표본 추정치다. 화면 가장자리의 최대 윤곽 오차와 단계 사이 부드러운 전환은 G10에서 다룬다. 캐시를 쓰는 그림자는 미세 변위를 적용한 근접 바위에만 변형된 메시를 사용한다. 나머지는 고정 크기별 메시를 유지한다.
- 진단용 표면 버퍼는 단일 표본이며 투명 수면을 제외한다. 속도는 카메라와 원점 이동까지 다룬다. 풀·물결의 변형 속도와 시간축 이력은 H01부터 검증한다. 깊이 단계는 요청할 때만 만들며 가시성 제거는 G06에서 검증한다.
- 굴절은 평평한 수면의 위쪽 시점과 화면 안에 있는 불투명 표면에 한정한다. 불연속이나 화면 경계에서 원래 위치의 투과색으로 돌아간다. [라우마강 현장 사진](../../../docs/references/alpine/README.md)의 녹색 물빛과 젖은 암석을 참고했다. RGB 감쇠 계수는 장면을 위해 조정했으며 현장의 실측 자료는 확보하지 못했다.
- `NATIVE_GPU=1 npm --prefix examples/studio run test:shaders`는 [실제 렌더러가 생성한 WGSL](../tests/shader-uniformity.mjs)에서 Three.js의 미분 진단 비활성화 지시문을 뺀 사본만 별도로 컴파일한다. [그림자 표본](../../../src/three/contact.ts)은 그림자 영역 안팎의 분기 전에, [이끼 추적](../../../src/three/turf-material.ts)은 픽셀마다 종료 시점이 달라지는 반복문 전에 화면 미분을 평가한다. M1 Max에서 기본 9개 월드와 시네마틱 장면의 서로 다른 프래그먼트 셰이더 86개가 통과했다. 그중 그림자 비교를 사용한 모듈은 49개였다.
- **미해결**　`NATIVE_GPU=1 npm --prefix examples/studio run test:lifetime`은 9개 월드를 네 번씩 전환하며 72 → 192 → 72프레임의 360×150 PNG가 바이트 단위로 일치하는지 검사한다. WebGPU의 36회 중 Landmannalaugar와 Jungfrau에서 각각 한 번씩 불일치했다. 8비트 RGB 평균 절대 차이는 각각 0.225와 0.063, p99는 5와 2, 최대는 93과 46이었다. 두 월드는 가상화 지오메트리를 끈 상태였다. 같은 시점만 연속해서 그린 Jungfrau에서도 간헐적으로 재현됐다. 위 셰이더 수정 전후에 같은 이미지 쌍을 얻었으므로 두 문제를 구분한다. 원인은 미확정이다. WebGL 2 대조군은 36회 일치했다. 양쪽 모두 종료 후 워커·콜백·관찰자·이벤트 수신기는 0개였다. [수명 검사](../tests/lifetime.mjs)는 일치 기준을 그대로 두고 월드별 실패 화면 두 장과 RGB 차이를 남긴다.

## 01. Geometry · 지오메트리 (21)

현재 [적응형 지형](../../../packages/engine/src/adaptive.ts), [지형 범위 제거](../../../src/three/terrain-ranges.ts)와 [크기별 바위 메시](../../../src/three/crags.ts)가 있다. 산악 월드에서 `render.rockPixelError`를 지정하면 [투영 크기와 표면 오차](../../../src/three/crag-lod.ts)로 바위 단계를 선택한다. 가시성은 본 카메라와 반사·그림자 카메라를 구분해 검증한다.

- [x] G01 · P4 · **Virtualized Geometry** — 화면에 필요한 고밀도 메시 페이지만 올리고 미도착 시 상위 메시로 빈 구멍을 막는다.
- [x] G02 · P4 · **Meshlet / Cluster** — 정점·삼각형 상한과 경계 구를 가진 묶음으로 분할하고 원본 면의 누락·중복을 검사한다.
- [x] G03 · P4 · **Screen Space Error LOD** — 투영 오차로 지형과 바위의 단계를 선택하고 시야각과 해상도별 픽셀 오차를 기록한다.
- [x] G04 · P4 · **GPU-Driven Rendering** — GPU에서 가시 목록을 압축하고 CPU 기준 목록과 일치하는지 비교한다.
- [x] G05 · P4 · **Indirect Draw** — GPU가 생성한 인덱스·인스턴스 수로 읽기 되돌림 없이 그린다. 0개와 최대치도 시험한다.
- [ ] G06 · P4 · **Hi-Z Occlusion Culling** — 깊이 피라미드로 확실히 가려진 묶음만 제외하고 급회전에서 잘못 사라진 면을 센다.
- [x] G07 · P4 · **Adaptive Tessellation** — 시점에 따라 가까운 면을 세분화하고 인접 단계 사이의 균열을 검사한다.
- [x] G08 · P5 · **Micro Displacement** — 작은 굴곡이 윤곽과 그림자에 함께 나타나도록 정점을 변위한다.
- [x] G09 · P5 · **Geometry Streaming** — 이동 방향으로 메시를 미리 읽고 급격한 위치 변경 시 오래된 요청을 취소한다.
- [ ] G10 · P4 · **Seamless LOD Transition** — 전환 구간을 왕복하며 경계 픽셀의 위치·밝기 급변과 단계 진동을 측정한다.
- [x] G11 · P4 · **Hierarchical LOD** — 바위 한 개 안에서도 그룹별 오차에 따라 세분화하고 해상도를 높일 때 세 단계 이상의 단조로운 상세도 증가를 확인한다.
- [x] G12 · P4 · **Cluster DAG** — 서로 다른 페이지의 부모를 한꺼번에 교체한다. 모든 교체에서 바깥 모서리가 같고 최종 면의 방향·중복도가 원본과 같아야 한다.
- [ ] G13 · P4 · **Software Rasterization** — 작은 삼각형을 컴퓨트로 그린다. 표본 규칙, 깊이 충돌, 경계 누락과 크기별 손익분기점을 하드웨어 결과와 대조한다.
- [x] G14 · P4 · **Hardware Rasterization** — WebGPU로 정점을 가져와 간접 그리기를 실행한다. 같은 상세도에서 일반 그리기 대비 강둑과 굽이의 8비트 RGB 평균 절대 오차를 각각 0.5 미만으로 유지한다.
- [ ] G15 · P4 · **Visibility Buffer** — 픽셀별 가시 삼각형을 기록한 뒤 재질을 계산한다. UV 경계와 미분, 물과 겹친 면, 다중 표본의 일치율과 대역폭을 검사한다.
- [x] G16 · P4 · **Geometry Compression** — 인덱스를 클러스터 단위로 압축하고 임의 페이지를 복원한다. 16비트 원시 인덱스보다 작은지와 정점 속성·면 방향 보존을 검사한다.

### 다음 핵심 과제 5개

- [x] G17 · P4 · **GPU에서 직접 수행하는 Cluster DAG 순회** — 그룹 의존성과 화면 오차로 GPU가 활성 클러스터를 선택하고 간접 그리기에 전달한다. 빈 집합, 최대 용량, 일부 페이지만 도착한 경우와 시점 이동에서 독립 CPU 선택기와 ID를 대조한다.
- [x] G18 · P4 · **압축된 정점과 클러스터의 GPU 직접 스트리밍** — 위치·법선·UV와 로컬 삼각형을 페이지에 함께 담는다. GPU에 압축 상태로 올려 그릴 때 해제한다. 요청 취소·슬롯 재사용·저예산·손상 시 부모 유지와 상주 바이트 상한을 검사한다.
- [x] G19 · P4 · **수백만 삼각형의 고밀도 실사 스캔 자산 적용** — 원본 출처와 해시, 실제 원본 면 수, 런타임에 선택한 면 수를 구분한다. 원본 합계 200만 면 이상인 실사 자산으로 근접·원경을 촬영하고 복제나 세분화로 늘린 면을 원본에 넣지 않는다.
- [x] G20 · P4 · **산악 지형 전체의 가상화** — 근경부터 외곽 링까지 전 영역을 계층화한다. 롬스달렌과 융프라우에서 경계, 강과의 접점, 그림자·반사, 충돌용 표고, 원점 이동과 메모리 한도를 검사한다.
- [x] G21 · P5 · **마이크로폴리곤과 디스플레이스먼트** — 화면 오차로 세분화를 조절하고 높이장으로 실제 정점을 변위한다. 이음새의 연속성, 근접 윤곽·법선과 그림자 변화, 전환 시 진동과 삼각형 상한을 대조한다.

### 가상화 지오메트리 실행과 검증

첫 적용 범위는 융프라우와 롬스달렌의 스캔 바위 15종이다. 위 12개 핵심 기술은 G01–G04, G06, G09, G11–G16에 대응한다. G05는 간접 그리기, G07·G08은 실제 표면 디테일 생성, G10은 전환 품질에 대한 별도 검사다. 체크는 이 범위의 수용 기준을 뜻한다.

1. `npm --prefix examples/studio run build:virtual`로 [변환기](../scripts/build-virtual-crags.ts)를 실행한다. 이미 생성한 파일은 `npm --prefix examples/studio run build:virtual -- --check`로 다시 만들어 바이트 단위로 비교한다.
2. `npm --prefix examples/studio run build` 후 `npm --prefix examples/studio run play:virtual -- --gate`로 GPU 경로를 연다. `--clusters`를 더하면 메시릿별로 색이 다르다. Player에서 **I**로 상세 페이지·오류·GPU 집계와 시간 측정을 확인한다. 혼합 경로는 `npm --prefix examples/studio run play:romsdalen -- --standard-depth --virtual=hybrid --gate`로 연다.
3. `npm --prefix examples/studio run dev`로 띄운 로컬 주소에서 `/player.html?world=08-romsdalen.json&standardDepth&virtual=hardware&clusters`를 연다. Studio는 `/?world=08-romsdalen.json&standardDepth`에서 **속성 → 환경 → 렌더 패스**를 열고 **바위 · 화면 크기별 정밀도**와 **가상화 지오메트리 · 바위**를 켠다. [월드 스키마](../../../packages/engine/src/world.ts)에서 `render.rockPixelError`와 `render.virtualGeometry`를 함께 지정한다.

```ts
world.render.rockPixelError = 1.4
world.render.virtualGeometry = {
  pages: 256, reads: 12, raster: 'hardware', occlusion: true, debug: false
}
```

- **변환과 정확성**　[meshoptimizer](https://github.com/zeux/meshoptimizer)의 WASM으로 최대 정점 64개·삼각형 64개의 메시릿을 만든다. 서로 닿은 메시릿을 모아 경계를 고정하고 단순화·재분할한다. [검사](../tests/virtual-geometry.test.ts)는 그룹 교체 전후의 방향 있는 경계, 정점 위치·법선·UV와 최종 삼각형을 원본에 대조한다. 모든 단계 합계 114,148면, 1,943클러스터, 269페이지다. [페이지](../../../src/three/virtual/archive.ts)에는 16비트 정점 번호표와 8비트 로컬 인덱스가 들어간다. 원시 16비트 인덱스는 684,888바이트, 경계 구를 포함한 바이너리는 566,160바이트, 메타데이터는 별도 59,068바이트다. 기존 정점 사전과 원본 파일은 계속 필요하다.
- **선택과 스트리밍**　[TypeScript 런타임](../../../src/three/virtual/runtime.ts)이 본 카메라와 수면 반사의 시야를 합치고 작은 바위는 기존 저해상도 메시 두 단계를 쓴다. [선택기](../../../src/three/virtual/selection.ts)는 누적 오차·크기·초점거리와 경계 구까지의 거리로 세분화를 결정한다. [캐시](../../../src/three/virtual/residency.ts)는 루트 15장을 고정하고 상세 페이지만 예산에 넣는다. 선형 이동을 네 번의 제출만큼, 최대 3 m까지 예측한다. 현재 요청이 예측 요청보다 우선한다. 2 m를 넘는 이동에서는 예측을 중단한다. 불필요한 읽기는 취소하고 손상·미도착 시 부모를 유지한다. 웹은 HTTP Range를 사용한다. 서버가 전체 파일을 주면 재사용하며 Electron은 로컬 번들을 한 번 읽는다. 정지 화면 내보내기는 전체 페이지를 확보한 뒤 일반 경로를 쓴다.
- **래스터**　[연결 코드](../../../src/three/virtual/raster.ts)에서 Three.js r187의 [MeshletDrawingPipeline](https://github.com/mrdoob/three.js/blob/r187/examples/jsm/pipelines/MeshletDrawingPipeline.js)과 [VisibilityBufferDrawingPipeline](https://github.com/mrdoob/three.js/blob/r187/examples/jsm/pipelines/VisibilityBufferDrawingPipeline.js)을 선택한다. WebGPU 표준 깊이에서 TSL로 생성한 WGSL이 메시릿 컬링, Hi-Z, 간접 그리기를 수행한다. 혼합 경로는 `maxRasterSize=2`로 컴퓨트 래스터와 가시성 버퍼를 쓴다. 역방향 깊이와 WebGL 2에서는 동일한 DAG를 일반 경로로 그린다. 그림자는 기존 고정 메시를 유지한다.
- **GPU 직접 경로**　`npm --prefix examples/studio run play:direct -- --bookmark=stones --gate` 또는 `raster: 'direct'`를 쓴다. [GPU 코드](../../../src/three/virtual/gpu.ts)가 의존 순서대로 페이지 교체를 판정하고 부모가 모두 준비된 면만 교체한다. GPU가 실제 선택한 클러스터의 로컬 인덱스, 최대 정점 수와 인스턴스 수로 `drawIndirect`를 실행한다. 시야와 반사 범위에 들어오는 바위 인스턴스의 선별은 CPU가 담당한다. 프레임 제출 후 비동기로 받는 값은 다음 요청의 우선순위와 통계다. WebGPU의 두 깊이 규약을 지원하며 WebGL 2에서는 기존 CPU 선택기를 쓴다. 이 경로에서 Hi-Z는 아직 쓰지 않는다.
- **그리기 순서**　인스턴스 → 디렉터리의 페이지 → 페이지 안의 메시릿 순서를 유지한다. 128개씩 처리하며 페이지마다 16비트 표시 마스크와 16비트 시작 위치를 한 단어에 저장한다. 작업 그룹 안에서는 두 배열을 번갈아 쓰며 일곱 번의 병렬 누적합으로 위치를 구한다. 마지막 그룹의 빈 칸도 0으로 참여한다. GPU에서 그룹별 합계를 누적한 뒤 각 페이지가 자기 구간에 명령을 기록한다. CPU 동기화는 없다. 이 순서는 같은 입력과 상주 페이지에 대한 보장이다. 모든 GPU와 세션에서 똑같은 픽셀을 보장하지는 않는다.
- **압축과 상주 한도**　[AVG2](../../../src/three/virtual/packed.ts)는 위치·팔면체 법선·UV를 정점당 16바이트, 로컬 인덱스 3개를 면당 4바이트에 저장한다. [페이지 캐시](../../../src/three/virtual/stream.ts)는 최대 256 KiB씩 인접 요청을 모은다. 체크섬과 인덱스를 확인한 바이트를 GPU 저장 버퍼에 복사하고 정점 셰이더에서 해제한다. 고정 루트와 `pages`개 상세 슬롯, GPU에 올릴 동일 크기의 호스트 버퍼를 쓴다. 별도 저해상도 프록시와 그림자, 기존 라이브러리의 메모리는 이 한도에 포함하지 않는다. 손상된 상세 페이지의 의존 계열은 세분화에서 제외한다.
- **재빌드**　`npm --prefix examples/studio run build:direct -- --check`는 [고정한 원본](../assets/virtual/sources.json)을 SHA-256으로 검증하고 스캔과 바위의 AVG 파일을 다시 만들어 바이트 단위로 대조한다. 원본이 없을 때만 내려받아 `SCAN_CACHE` 또는 `artifacts/next/source`에 둔다. 텍스처 변환을 포함한 재생성은 FFmpeg를 설치한 뒤 `npm --prefix examples/studio run build:direct`를 사용한다. 일반 빌드는 저장소의 변환 결과를 사용하므로 원본 다운로드가 필요 없다.

### GPU 직접 경로 실측 · 2026-12-17

- `npm test`의 [압축·상주 검사](../tests/packed-geometry.test.ts)는 손상된 페이지, 요청 취소 후 늦게 도착한 데이터, 슬롯 재사용, 예산별 부모 우선 순서와 Electron의 로컬 범위 읽기를 검사한다. [GPU 대조 검사](../tests/direct-kernel.ts)는 원본 15종을 최대 1,024개 배치하고 상세 예산 0·17·254장을 적용한다. 원점 이동과 빈 배치, 128칸 작업 그룹의 경계 전후(63·64·65개 인스턴스), 전체 세분화를 포함한 51개 경우에서 CPU와 GPU의 클러스터 ID·순서·면 수·간접 명령 인자가 일치했다. 간접 그리기 45회, 동일 조건 반복 15쌍을 확인했다. 254장 예산에서 60개는 257,964면, 1,024개는 69,632클러스터와 4,402,583면이었다. 이 수치는 인스턴스 부하 시험용으로 실사 스캔 원본의 면 수와 별개다.
- [이전 코드](https://github.com/ev3rlit/horizon/blob/a7f4651c31d46e1ebfc1756a5775ae4536d70513/src/three/virtual/gpu.ts)에서 원자적 증가로 인덱스를 발급했을 때 60개 바위의 4,080개 메시릿 중 최대 3,923개가 두 번째 제출에서 다른 순번으로 그려졌다. 누적합 적용 후에는 반복한 모든 간접 명령과 가시 목록의 32비트 단어가 일치했다. 대형 스캔 두 개도 전체 상세도에서 44,206개 메시릿을 정렬 없이 디렉터리 순서와 대조한다.
- `NATIVE_GPU=1 WIDTH=1920 HEIGHT=800 CELLS=832 OUT=artifacts/next/gpu-v1 npm --prefix examples/studio run test:direct`로 [비교 이미지와 JSON](../tests/direct-geometry.mjs)을 만든다. Apple M1 Max, Chromium, WebGPU 역방향 깊이에서 강둑의 45개 상세 바위가 양쪽 모두 1,828개 클러스터를 선택했다. 상세 면은 104,539개, 장면의 호출 수는 CPU 선택·일반 그리기 176회와 GPU 직접 경로 135회였다. 강둑·강 굽이·절벽·지정 프레임 출력에서 8비트 RGB 평균 절대 차이는 각각 0.068·0.028·0.006·0.063, p99는 2·1·0·2였다. 두 번의 별도 실행에서 지정 프레임의 일반 경로는 평균 0.036만큼 달랐고 직접 경로의 이미지는 일치했다.
- 강둑 직접 경로는 163개 상세 페이지와 루트의 정점·인덱스 1,135,928바이트를 전송했다. 압축 슬롯은 3,158,060바이트, 직접 경로용 GPU 저장·간접 버퍼의 배열 크기 합계는 순서 계산용 107,328바이트를 포함해 6,606,932바이트다. 아래 기존 경로의 361,131바이트에는 공유 정점이 빠져 있다. 전송량과 장면 전체 메모리를 구분해서 본다.

### 고밀도 실사 스캔 · G19

- [Coastal Cliff 04](https://polyhaven.com/a/coastal_cliff_04) 1,537,926면과 [Coast Land Rocks 02](https://polyhaven.com/a/coast_land_rocks_02) 1,291,146면은 Rob Tuytel과 Rico Cilliers가 제작해 [CC0로 공개한 자산](https://polyhaven.com/license)이다. 합계 2,829,072면은 원본 glTF의 인덱스 수를 3으로 나눈 값이다. 롬스달렌에 연출용으로 배치했으며 현지 지질 표본이나 복제·세분화로 늘린 면을 뜻하지 않는다. [원본 해시](../assets/virtual/sources.json)와 [변경 고지](../assets/virtual/NOTICE.txt)를 함께 보관한다.
- `npm --prefix examples/studio run play:geology -- --bookmark=outcrop --paused --gate`에서 **I**를 누르면 선택 면 수와 스캔별 상세 슬롯의 합계를 볼 수 있다. [배치 예제](../host/geology.ts)에 월드 좌표(m)와 Y·X·Z축 회전각(`yaw`, `pitch`, `roll`, 도), 배율을 지정한다. [로더](../../../src/three/virtual/scans.ts)가 색상 4K, OpenGL 법선 2K, AO·거칠기·금속성 1K와 월드의 젖은 표면·조명·안개를 결합한다. 그림자와 WebGL 2는 최초 고정 메시 5,348면과 4,204면을 사용한다. 보행 고도는 원래 지형을 따른다.
- `NATIVE_GPU=1 WIDTH=1920 HEIGHT=800 OUT=artifacts/next/geology npm --prefix examples/studio run test:geology -- --full`로 [근접·절벽·전경·복귀 촬영](../tests/geology.mjs)과 [전체 상세도 검사](../tests/direct-kernel.ts)를 실행한다. M1 Max, WebGPU 역방향 깊이, 832셀, 스캔별 상세 슬롯 1,024개에서 두 스캔이 선택한 면 수는 근접 719,676면, 전경 388,972면이었다. 같은 시점으로 복귀한 뒤 8비트 RGB 평균 차이는 0.001 미만이었다. 고정 슬롯 버퍼 합계는 37,585,440바이트이며 텍스처와 나머지 버퍼는 별도다.
- [지면 맞춤](../../../src/three/virtual/scan-shape.ts)은 선택 사항이다. `embed`로 열린 가장자리를 묻을 깊이(m)를 정한다. 최초 메시에서 위치가 같은 UV 절단선을 하나로 합치고, 가장자리와 지표면을 비교한 뒤 필요한 거리만큼 전체를 아래로 옮긴다. GPU, 물길과 그림자에 같은 행렬을 쓴다. `ALL_SCANS=1 node --import tsx --test examples/studio/tests/river-site.test.ts`로 [원본과 최초 메시의 둘레](../tests/river-site.test.ts)를 대조했다. 방향이 있는 경계 4,578개와 2,886개가 각각 일치했다. 192·320·832셀 지형에서 절벽은 18cm, 강둑은 3.5cm 이상 묻혔다. 지면 검사는 원본 높이 삼각형과 둘레의 2.5cm 이하 간격 표본을 사용한다.
- 전체 상세도 검사는 두 자산을 각각 최대 예산으로 올려 간접 그리기와 GPU 목록을 읽는다. 최종 24,031개와 20,175개 메시릿이 중복·누락 없이 원본 면 수와 일치했다. `--gl`은 WebGL 2의 고정 메시 검사용이다. 배포 경로는 `ASAR=artifacts/everlight-engine-0.2.0.asar NATIVE_GPU=1 npm --prefix examples/studio run test:geology:player`로 멈춘 화면에서도 페이지가 다 도착하고 오류가 없는지 검사한다.

### 산악 지형 전체의 가상화 · G03, G20

- `npm --prefix examples/studio run play:geology -- --terrain-pages --bookmark=valley --gate`로 연다. Studio에서는 **산악 지형 · 페이지 스트리밍**을 켠다. 월드의 `render.virtualGeometry.terrain`에 `{ pages: 512, uploads: 32, pixelError: 1 }`을 지정한다. `pages`는 상세 슬롯 수, `uploads`는 한 번에 설치할 최대 슬롯 수다. `pixelError: 0`이면 예산 안에서 전부 최상세를 요청한다. HUD의 표시용 메모리는 색상 패스의 정점 속성과 인덱스 버퍼 할당량이다.
- [별도 워커](../../../src/three/virtual/terrain.worker.ts)가 [지형 계층](../../../src/three/virtual/terrain-plan.ts)을 만든다. 중앙부는 삼각형 이진 트리의 연속 구간으로, 외곽 64개 링은 공간상 가까운 구역으로 나눈다. 페이지당 원본 최대 1,024면을 경계 고정 세 단계로 저장한다. 물가 ±0.45 m 띠와 교차하는 면은 보존한다. 수평면에서 뒤집힌 면이나 원래 정점을 덮지 못하는 근사 단계는 버린다. 상세도를 정하는 값은 원래 정점 위치에서 측정한 높이 차이를 가장 가까운 경계 상자 거리로 투영한 추정치다. 화면의 모든 픽셀에 대한 보증은 아니다.
- [표시용 메모리](../../../src/three/virtual/terrain.ts)는 저해상도 전체 표면과 한정된 상세 슬롯으로 구성한다. 원본 CPU 지형에서 필요한 정점·법선·식생·풍화 속성을 가져온다. 주 시야와 수면 반사를 합친다. 슬롯이 부족하면 투영 오차가 큰 쪽을 먼저 올리고 남은 곳은 저해상도를 유지한다. 디스크에서 높이장을 스트리밍하지는 않는다. 보행은 원본 CPU 지형을 유지하고, 방향광의 그림자에는 전체 위치와 인덱스만 별도로 쓴다.
- `TERRAIN_TEST_CELLS=832 node --import tsx --test examples/studio/tests/terrain-pages.test.ts`는 [독립 경계 검사](../tests/terrain-pages.test.ts)로 롬스달렌 1,901개·융프라우 1,846개 구역의 항목을 검증한다. 두 곳 모두 외곽 128개 구역을 포함한다. 원본 각각 1,456,408면과 1,459,552면을 누락·중복 없이 복원했다. 롬스달렌의 물가 29,139면은 모든 단계에서 일치했다. 0개·9개·전체 슬롯, 프레임별 업로드 한도, 퇴출, 거울 시야에서만 보이는 구역, 원점 이동과 보행 높이도 확인한다.
- `NATIVE_GPU=1 WIDTH=1440 HEIGHT=600 OUT=artifacts/next/land1 npm --prefix examples/studio run test:terrain-pages`로 [색상·법선·그림자와 원점 이동](../tests/terrain-pages.mjs)을 대조한다. M1 Max, WebGPU, 832셀에서 롬스달렌·융프라우의 근경은 각각 253,779면과 248,141면이었다. 원래 렌더와 8비트 RGB 평균 차이는 0.1421과 0.1638, 이동 후 복귀한 화면끼리는 모두 0.001 미만이었다. 표시용 26,311,644 / 25,761,132바이트, 그림자용 26,217,780 / 26,274,372바이트를 썼다. 워커의 첫 준비에는 약 2.0 / 1.9초가 들었다. WebGL 2 대체 경로도 960×400, 320셀에서 `--gl --skip-exact`로 검사했다.

아래 값은 슬롯 제한이 없는 832셀 지형의 선택 후 최대 표본 오차와 [6 m 거리 바위의 추정 오차](../tests/crag-lod.test.ts)다. 단위는 내부 렌더 픽셀이고 지형 목표는 1, 바위 목표는 1.4다. 슬롯에 비해 수요가 크면 목표를 초과할 수 있다.

| 세로 화각 | 내부 높이 | 롬스달렌 지형 | 융프라우 지형 | 폭 0.28 m 바위 |
| --- | ---: | ---: | ---: | ---: |
| 38° | 360 | 0.9994 | 0.9989 | 1.3842 |
| 38° | 720 | 0.9986 | 0.9996 | 1.0218 |
| 38° | 1440 | 0.9761 | 0.9991 | 0.8355 |
| 67° | 360 | 0.9998 | 0.9999 | 0.7201 |
| 67° | 720 | 0.9989 | 0.9987 | 0.5315 |
| 67° | 1440 | 0.9914 | 0.9996 | 1.0631 |

### 마이크로폴리곤과 디스플레이스먼트 · G07, G08, G21

- `npm --prefix examples/studio run build` 후 `npm --prefix examples/studio run play:cinematic -- --bookmark=outcrop --paused --gate`로 G17–G21을 함께 연다. **I**로 상세 면 수를 보고 **Space**로 재생한다. Studio는 **근접 바위 · 미세 변위**를 켠다. 월드에 `render.virtualGeometry.micro`를 추가하면 기본값은 바위 5개, 합계 512,000면, 투영 오차 설정 1.35픽셀, 정규화한 변위 진폭 0.009다. `triangles: 0`이면 끈다.
- [워커](../../../src/three/virtual/micro.worker.ts)가 가까운 바위의 [세 단계 삼각형과 변위](../../../src/three/virtual/micro-mesh.ts)를 만든다. 긴 변을 양쪽에서 함께 나누고 반대 방향으로 겹친 스캔 면도 같은 대각선을 쓴다. UV 절단선 양쪽의 위치와 법선을 공유한다. 변위 중 면의 부호 있는 투영 넓이가 시작값의 1/8 미만이 될 수 있으면 해당 정점의 변위를 줄인다.
- [런타임](../../../src/three/virtual/micro.ts)이 시야와 수면 반사에 필요한 바위를 골라 화면상 크기로 단계를 정한다. GPU는 같은 위치와 법선을 보간해 본 화면과 그림자에 반영한다. 전환 구간에서는 다음 단계의 시작 면이 앞 단계의 끝 면을 그대로 나눈다. 기본 캐시는 6종까지 유지하고 삼각형 상한을 넘기면 단계를 낮추거나 기존 가상화 경로에 맡긴다.
- 적용 대상은 기존 근접 바위 15종이다. 굴곡은 물체 좌표계의 절차적 높이장에서 생성한다. 두 대형 스캔은 자체 원본 디테일을 사용한다. 현재 방식은 CPU 워커의 세분화와 GPU 보간을 결합한다. 모든 면이 1픽셀 이하가 되지는 않는다. 우선순위 교체와 지형 전체의 전환 안정성은 G10에서 다룬다.
- `ALL_MICRO=1 node --import tsx --test examples/studio/tests/micro-geometry.test.ts`로 [15종·3단계 전수 검사](../tests/micro-geometry.test.ts)를 실행한다. 합계 3,184,501면에서 이음새 중복 정점 47,948개의 위치와 법선을 대조했다. 기본 및 최대 진폭 0.018에서 보간 구간 전체를 독립적인 이차식으로 검사했다. 시작 면에 투영한 넓이의 최소 비율은 0.1250099였으며 뒤집힘이 없었다.
- `NATIVE_GPU=1 npm --prefix examples/studio run test:micro`로 [윤곽·법선·그림자 검사](../tests/micro-geometry.mjs)를 실행한다. M1 Max, WebGPU, 768×512에서 [시험 바위](../tests/micro-probe.ts)의 앞면 80,101개 중 30,826개의 투영 넓이가 1픽셀² 미만이었다. 같은 메시에서 진폭 0과 0.009를 비교하면 흑백 경계가 바뀐 픽셀은 윤곽 1,079개, 바닥 그림자 1,024개였다. 법선 영상에서 8비트 채널 차이가 4 이상인 픽셀은 120,832개였다. 2단계 끝과 3단계 시작 사이에서 윤곽·그림자 경계는 각 1픽셀 달랐다. 단계 경계 ±3% 왕복 120회 동안 단계 교체가 없었다. `--gl`도 같은 판정 기준을 통과했다.

### 다섯 기능의 통합 검사

- `NATIVE_GPU=1 WIDTH=1920 HEIGHT=800 VIEWS=stones,outcrop,strata,valley,lip,run,cross,peaks,outcrop npm --prefix examples/studio run test:geology -- --terrain --micro --flow --full --capture`로 [근경에서 원경까지](../tests/geology.mjs) 그린다. M1 Max, WebGPU, 832셀의 `stones`에서 근접 바위 5개가 21,490면에서 494,018면으로 세분화됐다. `outcrop`은 근접 바위 503,962면, 대형 스캔 719,676면, 지형 295,156면이었다. 첫 이동 직후 저장한 PNG와 모든 페이지가 도착한 뒤의 화면을 비교했다. 마지막 페이지를 설치한 뒤 근경 그림자를 한 번 더 그린 결과 9개 표본의 모든 RGB 채널이 일치했다. 새 브라우저로 다시 실행했을 때도 저장 시점과 렌더 완료 시점이 일치했다. 두 실행 사이에는 `lip`에서 11픽셀, `run`에서 34픽셀이 달랐다. 채널별 평균 절대 차이는 각각 0.000022와 0.000058이었다.
- `NATIVE_GPU=1 WIDTH=3840 HEIGHT=1600 CELLS=832 VIEWS=run,lip,outcrop,peaks,cross,valley OUT=artifacts/next/gallery npm --prefix examples/studio run test:geology -- --terrain --micro --flow --capture`로 [여섯 시점](GUIDE.md#다섯-기능을-함께-켠-롬스달렌)을 저장한다. 6장 모두 PNG와 렌더 완료 화면의 8비트 RGB가 픽셀 단위로 일치했다. README에는 해당 PNG를 JPEG 4:4:4로 변환해 넣었다. 화질 대조에는 변환 전 PNG를 사용했다.
- `NATIVE_GPU=1 WIDTH=960 HEIGHT=400 CELLS=320 npm --prefix examples/studio run test:geology -- --terrain --micro --flow --capture --cycles`로 네 시점을 6회 순환했다. 24장 모두 저장과 렌더 완료 시점의 RGB가 일치했다. 첫 순환 뒤 같은 시점의 유니폼 버퍼 수는 334, 331, 334, 331개로 각각 유지됐다. `--gl`에서는 대형 스캔만 고정 메시로 대체해 검사한다. 패키징 후 `ASAR=artifacts/everlight-engine-0.2.0.asar NATIVE_GPU=1 npm --prefix examples/studio run test:geology:player -- --terrain-pages --micro --river-flow`로 [Electron 정지 화면과 HUD](../tests/geology-player.mjs)를 확인한다.

### 다섯 기능과 강물의 재생 성능

- `NATIVE_GPU=1 npm --prefix examples/studio run bench:cinematic -- --route --audit --playback`으로 롬스달렌을 검사한다. Apple M1 Max, Chromium 156, WebGPU 역방향 깊이, 4× MSAA, 내부 1920×800, 지형 832셀, 강물 흐름 포함이다. [측정 코드](../tests/cinematic-walk.mjs)는 프레임별 GPU 완료 대기, 별도 타임스탬프 질의와 실시간 재생을 나눠 기록한다. 측정 중에는 화면을 저장하지 않는다.

| 측정 구간 | 표본 수 | 중앙값 | p95 | 최댓값 |
| --- | ---: | ---: | ---: | ---: |
| 0–720프레임의 CPU 제출 | 721 | 4.5ms | 7.2ms | 10.9ms |
| 같은 구간, GPU 완료 대기 포함 | 721 | 31.9ms | 36.0ms | 41.7ms |
| 30프레임마다 별도로 측정한 GPU 패스 구간 | 25 | 36.04ms | 40.11ms | 52.30ms |
| 30초 실제 재생의 프레임 간격 | 1,050 | 29.9ms | 31.9ms | 33.7ms |

- 그리기 순서를 고정한 뒤 평균 35.00fps로 재생됐다. 직전 실행은 평균 34.98fps였다. 각 한 차례 측정한 값이므로 두 실행의 차이로 속도 개선을 판단하지 않는다. [경사면 굴절 보정 전](https://github.com/ev3rlit/horizon/tree/aded64f97cf053c5a455a0c1189239b15cad7c8a)은 평균 34.58fps였고, 프레임별 대기 검사에서 52번 프레임이 한 번 105.8ms 걸렸다. 같은 경로를 두 번 반복했을 때 같은 프레임은 38.2ms, 36.1ms였다. 두 회차 1,442프레임의 최댓값은 50.1ms였다. 일시 지연의 원인은 확인되지 않았다. 30fps를 매 프레임 보장하지 않는다.
- `REPEAT=2 NATIVE_GPU=1 npm --prefix examples/studio run bench:cinematic -- --route --audit`는 [전송과 셰이더 생성 검사](../tests/geometry-audit.mjs)를 덧붙인다. 지형은 페이지가 교체되거나 그릴 면이 바뀔 때만 해당 버퍼를 갱신한다. 미세 변위는 모든 바위에서 동일한 위치·법선 속성과 셰이더를 사용한다. 370–405프레임을 예열한 뒤 실제 `GPUQueue.writeBuffer` 호출량은 프레임당 평균 2.15MB였고 미세 변위 셰이더 재생성은 0회였다. 이 수치에 텍스처 전송과 GPU 내부 읽기·쓰기는 포함되지 않는다.

### 롬스달렌 실측

`npm test`는 페이지 손상·취소·퇴출·예측 우선순위·원본 복원을 검사한다. [GPU 검사](../tests/virtual-geometry.mjs)는 `NATIVE_GPU=1 WIDTH=1920 HEIGHT=800 CELLS=832 FRAMES=96 OUT=artifacts/virtual/full npm --prefix examples/studio run test:virtual -- --walk`로 재현한다. 표준 깊이 WebGPU를 지원하는 장치에서 `--studio`를 추가하면 정지 상태에서의 클러스터 준비와 경로 전환도 검사한다. Apple M1 Max, Chromium 156, 4× MSAA 설정에서 측정했다. 세 경로 모두 가상화 지오메트리를 켰다. 일반 경로도 같은 상세도를 선택한다. 호출 수는 강둑 장면 전체이며 RGB 오차는 일반 경로에 대한 채널별 절대 차이의 평균이다. 이동은 370–405프레임 36개에서 프레임마다 GPU 완료까지 기다린 경과 시간이다. 단일 실행이므로 성능 보장값으로 사용하지 않는다.

| 표준 깊이 WebGPU | 강둑 그리기 호출 | 강둑 RGB 평균 / p99 | 강의 굽이 RGB 평균 | 이동 중앙값 / p95 |
| --- | ---: | ---: | ---: | ---: |
| 일반 | 176 | 0 / 0 | 0 | 28.65 / 30.70 ms |
| GPU 메시릿 | 75 | 0.057 / 1 | 0.043 | 30.25 / 40.20 ms |
| 혼합 | 177 | 0.168 / 3 | 0.129 | 37.45 / 98.40 ms |

- 강둑에서 시야에 포함한 바위 2,391개 중 45개가 상세 경로를 썼다. 상세 페이지 163개와 루트를 합쳐 361,131바이트를 읽었다. 이 값은 페이지 데이터만 집계한다. 메타데이터·공유 정점·조립 메시와 전체 GPU 사용량은 별도다.
- GPU 명령에서 간접 그리기와 컴퓨트 컬링, Hi-Z, 혼합 모드의 소프트웨어 래스터 실행을 확인했다. Hi-Z를 끄면 GPU 집계는 6,951에서 7,656으로 늘었다. 두 시점의 Hi-Z 전후 RGB 오차 p99는 0이지만 최대는 19와 26이다. 급회전에서 오차를 분류할 때까지 G06은 열어 둔다.
- 강둑의 역방향 깊이와 WebGL 2 대체 경로는 각각 평균 0.130과 1.112였다. GPU 메시릿의 호출 감소가 이동 시간 개선으로 이어지지 않아 기존 월드의 기본 설정을 유지한다. 고해상도 PNG와 수치는 `artifacts/virtual/full/`에 기록된다.

## 02. Terrain · 지형 (12)

현재 [표고와 지표](../../../packages/engine/src/terrain.ts), [충적지](../../../packages/engine/src/alpine.ts), [배수](../../../packages/engine/src/drainage.ts), [표면 질의](../../../packages/engine/src/rocks.ts)를 사용한다. 지형이 바뀌면 보행 높이와 물·바위의 배치도 함께 검증한다.

- [ ] T01 · P5 · **Geometry Clipmap** — 카메라 주변에 중첩 격자를 갱신하고 현재 적응형 메시와 이동 비용·경계 오차를 비교한다.
- [ ] T02 · P5 · **Virtual Texturing** — 타일별 상주 상태와 상위 밉 대체를 구현하고 고속 이동 중 빈 타일을 검사한다.
- [ ] T03 · P5 · **Runtime Virtual Texture** — 지형과 바위·도로가 공유하는 재질을 타일에 기록하고 편집 영역만 갱신한다.
- [ ] T04 · P5 · **Hydraulic Erosion** — 유량에 따라 침식과 운반을 계산하고 물·퇴적물의 수지 오차를 측정한다.
- [ ] T05 · P5 · **Thermal Erosion** — 안식각을 넘는 사면의 암설을 이동시키고 질량 보존과 수렴을 확인한다.
- [ ] T06 · P3 · **Sediment Deposition** — 강의 유속과 굽이에 따라 모래·자갈이 쌓이는 위치와 입도를 구분한다.
- [ ] T07 · P5 · **Geological Strata** — 지층의 주향과 경사가 절벽과 인접 타일에서 끊기지 않도록 한다.
- [ ] T08 · P2 · **Terrain Material Blending** — 흙·모래·암석·이끼를 경사·습도·퇴적량으로 섞고 가중치 합을 검사한다.
- [ ] T09 · P2 · **Height-Based Blending** — 표면 높이에 따라 틈부터 흙과 이끼가 차오르는지 확대해 본다.
- [ ] T10 · P7 · **Terrain Deformation** — 발자국·차량 자국·진흙 변형이 보행과 그림자에 반영되고 재생 시 재현되게 한다.
- [ ] T11 · P3 · **Distance Field** — 물과 물체의 부호 있는 거리장을 만들고 알려진 형태에서 거리 오차를 측정한다.
- [ ] T12 · P2 · **Terrain Object Integration** — 바위 밑동의 묻힘, 흙 부착, 접촉 그림자를 함께 조정하고 떠 있는 바위를 검출한다.

## 03. Material · 재질 (31)

현재 [고산 표면](../../../src/three/alpine.ts)과 [툰드라](../../../src/three/tundra.ts)에 스캔, 다축 투영과 습도 표현이 있다. Romsdalen에서는 스캔의 거칠기와 젖은 정도로 바위의 GGX 직접광을 조절한다. 간접광은 아직 근사식이다.

- [x] M01 · P2 · **Physically Based Rendering** — 선형 색공간에서 금속도·거칠기·반사율을 일관되게 해석하고 기준 구를 렌더링한다.
- [x] M02 · P2 · **GGX BRDF** — 미세면 분포·가림·프레넬 항을 결합하고 극단적 거칠기와 스치는 시각에서 에너지를 검사한다.
- [ ] M03 · P2 · **Image Based Lighting** — 주변광과 거칠기별 반사 환경을 미리 필터링해 같은 하늘 아래 재질을 비교한다.
- [ ] M04 · P2 · **Layered Material** — 바탕 암석 위 흙·이끼·수막의 순서와 피복률에 따른 반응을 검증한다.
- [ ] M05 · P2 · **Detail Normal Mapping** — 근거리 미세 법선을 더하고 먼 거리에서는 필터링해 반짝임을 억제한다.
- [ ] M06 · P5 · **Parallax Occlusion Mapping** — 낮은 시선에서 높이맵의 시차와 가려짐을 표현하고 탐색 횟수를 제한한다.
- [ ] M07 · P2 · **Triplanar Mapping** — 절벽과 바위의 세 투영축에서 색과 법선의 방향이 자연스럽게 이어지게 한다.
- [ ] M08 · P2 · **Stochastic Texturing** — 회전·이동한 표본을 섞어 반복을 줄이고 원래 대비와 법선 방향을 보존한다.
- [x] M09 · P2 · **Specular Anti-Aliasing** — 픽셀 안의 법선 분산에 따라 반사 폭을 보정하고 이동 중 밝기 변화를 비교한다.
- [ ] M10 · P7 · **Subsurface Scattering** — 잎·눈·피부의 두께와 역광에 따른 투과색을 기준 표본과 비교한다.
- [ ] M11 · P3 · **Dynamic Wetness** — 수분이 늘고 마를 때 색·거칠기·반사율이 연속적으로 바뀌게 한다.
- [ ] M12 · P5 · **Material Weathering** — 풍화와 변색을 노출 방향·배수·오목한 면에 연동한다.
- [ ] M13 · P5 · **Procedural Decals** — 균열·얼룩·흙을 투영하고 경계 늘어짐과 깊이 충돌을 점검한다.
- [ ] M14 · P2 · **Material Graph** — 타입이 있는 TS 재질 함수를 조합하고 공통 하위식·오류 위치·라이브 편집 복구를 확인한다.
- [ ] M15 · P2 · **PBR Source Data** — 실측 폭과 색 공간을 기록하고 RGB 알베도·법선·거칠기·높이·AO를 분리해 보존한다. 주요 근접 재질은 1K와 4K–8K를 동일 시야에서 비교한다.
- [ ] M16 · P2 · **Layered Material Compiler** — TypeScript 레이어를 TSL로 합성해 WGSL·GLSL에서 실행하고, 비활성 레이어 제거와 채널별 디버그 뷰를 검증한다.
- [ ] M17 · P2 · **Macro Variation** — 월드 좌표와 시드로 지층·광물·퇴적 색을 분리하고 장거리 반복과 카메라 이동 중 패턴 고정을 확인한다.
- [ ] M18 · P2 · **Reoriented Normal Mapping (RNM)** — 기준 법선과 미세 법선을 재배향하고 평면·급경사·회전 타일에서 기울기 합성과 비교한다.
- [ ] M19 · P2 · **Procedural Material Masks** — 고도·경사·방향·침식·습도·퇴적·곡률·배수를 조합한다. 각 마스크 단독 출력과 혼합 가중치 합을 검사한다.
- [ ] M20 · P2 · **Curvature Mask** — 볼록한 마모면과 오목한 침전부를 분리하고 지형 상세도 전환과 바위 이음새를 검사한다.
- [ ] M21 · P3 · **Sediment Map** — T06의 유속·유량·굽이 자료로 입도와 퇴적 깊이를 저장하고 여울과 모래톱의 분포를 대조한다.
- [ ] M22 · P2 · **Texture Arrays** — 재질별 물리 크기와 채널 순서를 고정한다. 밉·반복·색 공간·층간 누출·GPU 수명과 두 백엔드를 검사한다.
- [ ] M23 · P2 · **Mesh-Terrain Blending / Rock & Terrain Blending** — T12와 연계해 바위 밑동과 지면이 퇴적·수분·법선 정보를 공유하게 한다. 접점의 밝은 테두리를 검사한다.
- [ ] M24 · P2 · **Material Editor** — 레이어 순서·폭·높이·거칠기·마스크를 실시간 편집하고 단독 보기·원복·저장 후 재현성을 확인한다.
- [ ] M25 · P2 · **Procedural Noise Library** — 아래 패턴별 시드 재현성, 타일 경계, 방향성, 주파수별 필터와 원경 깜빡임을 검사한다.

### 계곡 전체의 품질 판정

먼저 계곡을 내려다보며 능선의 겹침, 사면과 강의 연결, 숲과 자갈톱의 큰 형태를 본다. 다음으로 눈높이에서 걷고 강을 건너며 시야가 열리는 순간, 광원과 구름 그림자, 반사와 원경의 안정성을 확인한다. 마지막에만 근접 촬영으로 재질을 검사한다. 세 시점은 같은 시간·기상에서 비교하고 조명 실험은 지형과 카메라를 고정한다.

### 30cm 근접 촬영을 위한 여섯 과제

잔디와 셸을 끄고 카메라에서 **지형 목표점까지 30cm**인 두 구도와 지상 **높이 30cm**인 사선 구도를 분리한다. 같은 월드·시드·태양·노출·프레임을 사용한다. 가까운 돌이 뒤쪽 돌을 가리는지, 접점이 뜨는지, 카메라 이동 시 경계가 튀는지 확인한다.

- [ ] M26 · P2 · **4K–8K PBR 텍스처** (M15) — 실측 폭을 유지한 자갈부터 색·법선·거칠기·AO·변위 원본을 확보한다. 1K·4K·8K의 세부 묘사와 메모리를 비교한다.
- [ ] M27 · P2 · **지표 Micro Displacement와 실제 입체 자갈** (G08) — 정점 변위로 가림과 시차를 만들고 분리된 돌의 옆면·윤곽·접촉 그림자를 사선에서 검사한다.
- [ ] M28 · P2 · **침식·곡률·퇴적량 기반 재질 분포** (M19–M21) — 오목한 퇴적부와 깎인 능선의 입도·노출 비율을 비교하고 침식 및 유사 이동 자료로 보정한다.
- [ ] M29 · P2 · **바위와 지면의 정밀한 경계 혼합** (M23) — 변위한 지표와 바위가 같은 접촉 높이를 읽게 하고 경사·수위가 바뀌어도 틈과 관통을 검사한다.
- [ ] M30 · P2 · **RNM 기반 다중 스케일 디테일 노멀** (M18) — 변위면·스캔·미세 입자를 재배향한다. 평면 보존과 축 방향, 카메라 이동 중 반짝임을 확인한다.
- [ ] M31 · P2 · **레이어별 실시간 머티리얼 에디터** (M24) — Studio에서 재질별 피복·강도와 미세 높이를 편집하고 단독 보기·원복·저장과 재로드를 확인한다.

**진행 기록**　[자갈 근접 검사](../tests/gravel.mjs)를 `npm --prefix examples/studio run test:gravel` 또는 `npm --prefix examples/studio run test:gravel -- --gl`로 실행한다. 롬스달렌의 `layeredMaterials`와 `gravelRelief`가 켜지면 2m 폭의 [4K 자갈 원본](../assets/alpine/gravel/NOTICE.txt)에서 만든 색·법선과 1K 높이·AO·거칠기를 쓴다. [근접 메시](../../../src/three/gravel.ts)는 카메라 주변 2.5m 영역의 정점을 변위한다. [재질](../../../src/three/gravel-material.ts)은 두 주파수의 법선을 RNM으로 합성한다. Studio 환경 탭에서 암반 밝기·자갈·모래·지의류·미세 법선·변위 범위를 편집할 수 있다. 현재 높이장은 연속 표면이다. 돌마다 분리된 형상, 큰 바위와의 변위 높이 공유, 퇴적물 수지, 레이어 단독 보기와 8K 비교는 미검증이다.

### 잔디 없이 검증하는 다층 지표

**현재 구현**　[롬스달렌](../worlds/08-romsdalen.json)의 `render.passes.layeredMaterials`가 켜져 있다. [원본 가공](../scripts/bake-materials.mjs)은 [출처와 해시](../assets/tundra/sources.json)를 확인한 1K 재질 4종에서 알베도 RGB·AO와 법선 XY·거칠기·상대 높이를 [두 텍스처 배열](../../../src/three/bank-maps.ts)로 나눠 로드한다. [지표 셰이더](../../../src/three/layered-material.ts)는 암반·자갈·모래·지의류를 높이로 섞고 수막을 적용한다. 암반·자갈·모래에 확률적 타일링을 쓴다. 절벽은 기존 삼축 투영을 유지한다. [바위 접점](../../../src/three/ground-contact.ts)은 초점 주변 96m 정사각형 안에서 512² 높이 표본으로 흙 부착 범위를 근사한다.

**현재 패턴**　시드가 있는 Value와 6옥타브 fBm, Worley F2−F1, 도메인 워프, 능선 모양 변환과 하천 방향을 따른 비등방성 표본을 쓴다. 퇴적 띠는 경사·수면 높이·배수와 수로 방향을 입력으로 쓴다. 입도별 유사 이동 시뮬레이션(M21), 근접 지표의 실제 변위, 4K 이상 원본 비교는 남아 있다.

**재현**　`npm --prefix examples/studio run test:materials`와 `npm --prefix examples/studio run test:materials -- --gl`은 잔디 없이 동일 시드·198프레임으로 `stones`, `shoal`, `soil`, `grains`의 기존·신규 월드와 PNG를 `artifacts/materials/{webgpu,webgl}/`에 쓴다. [화면 검사](../tests/materials.mjs)는 식생 인스턴스 수, 재질 전환과 근접 화면 반복 오차를 확인한다. [단위 검사](../tests/layered-material.test.ts)는 주기 경계의 최근접 거리, 지형 교체·복구와 재질 갱신 조건을 검증한다. 이 결과만으로 실사 품질을 판정하지 않는다.

**작업 순서**　① PBR 원본 보존(M15, M22) → ② TS 레이어 컴파일(M14, M16) → ③ Height-Based Blending(T09) → ④ Stochastic Tiling(M08) → ⑤ 절차적 마스크(M17, M19–M21) → ⑥ 바위와 지면 연결(M23) → ⑦ 지표 Micro Displacement(G08의 바위 작업을 지면으로 확장) → ⑧ Virtual Texturing(T02, T03) → ⑨ 재질 편집기(M24) → ⑩ 룩 승인 후 샘플 수·GPU 시간·메모리 최적화.

**합성 규칙**　Triplanar Mapping(M07)으로 절벽 투영을 잡고 Detail Normal Mapping(M05)과 RNM(M18)을 비교한다. Wetness Model(M11)은 어두워짐과 거칠기·반사를 함께 바꾼다. Parallax Occlusion Mapping(M06)은 비스듬한 시점에서 실제 변위와 대조한다. 아래는 최종 설계이며 개별 레이어의 구현 완료를 의미하지 않는다.

| 순서 | 표면 | 분포를 결정하는 입력 |
| --- | --- | --- |
| L0 | 기반 암반 | 지질·절리·암석 방향 |
| L1 | 풍화 암석 | 침식과 노출 시간 |
| L2 | 파쇄석 | 경사·절벽 아래 퇴적 |
| L3 | 자갈 | 유속·수로·퇴적 |
| L4 | 모래 | 낮은 유속과 굽이 안쪽 |
| L5 | 토양 | 평탄도와 퇴적 깊이 |
| L6 | 진흙 | 수분과 배수 |
| L7 | 이끼 | 습도·그늘·바위 틈 |
| L8 | 풀과 부식토 | 토심과 일조. 잔디 없는 기준에서는 풀을 끈다 |
| L9 | 눈 | 고도·경사·풍향 |
| L10 | 수막 | 강우·수면 거리·공기 노출 |
| L11 | 미세 표면 | 균열·입자·요철과 픽셀 크기 |

| 패턴 후보 | 지표에서의 역할 |
| --- | --- |
| Hash / White Noise, Sparse Impulse / Splatter | 불규칙한 광물 입자와 얼룩의 중심 분포 |
| Value, Gradient / Perlin, Simplex / OpenSimplex | 연속적인 습도와 토양 변화, 3차원 원석 내부의 결 |
| fBm, Ridged Multifractal, Billow | 큰 지질 변화, 날카로운 능선, 둥근 흙덩이 |
| Worley F1, F2−F1, Voronoi | 자갈 중심과 경계, 다각형 절리와 균열 |
| Domain Warp, Curl / Flow Noise | 휘어진 광맥과 흐름을 따라 굽는 퇴적 띠 |
| Anisotropic Noise, Gabor | 방향성이 있는 모래결과 층리 |
| Blue Noise | 표본 위치 분산용. 입자 색이나 퇴적량과 분리한다 |

침식·유량·곡률은 지형에서 구한다. 노이즈는 이 자료를 바탕으로 경계와 미세 분포를 바꾼다. 같은 카메라·조명·시드에서 잔디·피복·셸·풀 그림자를 끄고 강둑, 지면 근접, 계곡 전경을 비교한다. 물가의 띠, 반복 무늬, 공중에 뜬 바위와 이동 중 반짝임을 각각 판정한다.

## 04. Global Illumination · 전역 조명 (11)

현재 [조명과 대기 합성](../../../src/three/shading.ts)에 직접광과 주변광 근사가 있다. 하늘빛만 있는 장면, 색벽, 작은 틈을 각각 대조군으로 사용한다.

- [ ] I01 · P6 · **Dynamic Global Illumination** — 태양과 차폐체를 움직여 간접광 갱신 지연과 빛샘을 측정한다.
- [ ] I02 · P6 · **Diffuse Global Illumination** — 이웃한 표면으로 번지는 확산광의 색과 세기를 기준 장면에서 확인한다.
- [ ] I03 · P6 · **Screen Space GI** — 화면의 깊이·법선·복사휘도에서 간접광을 추정하고 화면 경계에서 대체 광원으로 전환한다.
- [ ] I04 · P6 · **DDGI** — 프로브별 방향성 조도와 거리 정보를 갱신하고 얇은 벽을 관통하는 빛의 오차를 잰다.
- [ ] I05 · P6 · **Radiance Cache** — 위치·방향별 빛을 재사용하고 지오메트리와 조명 변경 시 해당 영역만 무효화한다.
- [ ] I06 · P6 · **Light Probe Volume** — 공간의 조명을 보간하고 실내외 경계와 비어 있는 프로브를 시험한다.
- [ ] I07 · P6 · **Multi-Bounce Lighting** — 반사 횟수에 따른 밝기 수렴과 과도한 에너지 증가를 검사한다.
- [ ] I08 · P2 · **Bent Normal** — 주변광이 들어오는 방향을 계산하고 골짜기와 암석 틈에서 방향성을 확인한다.
- [ ] I09 · P2 · **Sky Occlusion** — 하늘 가시율을 계곡·바위 아래·탁 트인 지점에서 비교한다.
- [ ] I10 · P6 · **Dynamic Skylight** — 태양 고도와 구름이 바뀔 때 하늘과 지물의 주변광 색이 일치하도록 한다.
- [ ] I11 · P6 · **Lighting Denoiser** — 저표본 조명의 노이즈를 줄이고 얇은 틈의 번짐과 이동 잔상을 비교한다.

## 05. Shadow & Contact · 그림자와 접촉 (11)

현재 [광역 그림자](../../../src/three/renderer.ts), [근거리 그림자](../../../src/three/contact.ts), [접지 차폐](../../../src/three/occlusion.ts)를 함께 사용한다. 10cm 자갈과 수 km 산의 적정 해상도를 분리한다.

- [ ] S01 · P6 · **Cascaded Shadow Maps** — 시야를 거리별로 나누고 경계에서 그림자 밝기와 위치가 튀지 않도록 한다.
- [ ] S02 · P6 · **Virtual Shadow Maps** — 화면에 필요한 그림자 페이지만 할당하고 누락과 메모리 상한을 검사한다.
- [ ] S03 · P6 · **Shadow Cache** — 고정 장면에서 재생성을 생략하고 광원·물체·원점 변경 시 필요한 맵만 갱신한다.
- [ ] S04 · P2 · **Contact Shadows** — 자갈·풀·바위 아래의 작은 그림자를 복원하고 물체에서 떨어지는 현상을 측정한다.
- [ ] S05 · P6 · **PCSS** — 차폐체와 수광면의 거리에 따라 반그림자 폭이 달라지는지 확인한다.
- [ ] S06 · P2 · **GTAO** — 깊이와 법선으로 지평각을 구해 주변광 차폐를 계산하고 반경별 후광을 검사한다.
- [ ] S07 · P2 · **Multi-Bounce AO** — 밝은 자갈 틈의 간접광을 보정하고 직접광의 중복 감쇠를 막는다.
- [ ] S08 · P6 · **Distance Field AO** — 화면 밖의 차폐체가 만드는 그늘과 화면 공간 차폐를 자연스럽게 이어 준다.
- [ ] S09 · P2 · **Micro Shadowing** — 작은 표면 굴곡이 빛을 가리는 정도를 입사각별로 비교한다.
- [ ] S10 · P7 · **Cloud Shadows** — 구름의 위치·고도·바람과 지면 그림자의 이동을 대조한다.
- [ ] S11 · P7 · **Translucent Shadows** — 잎의 두께·피복률에 따른 투과색과 그림자 농도를 검증한다.

## 06. Water · 강과 물 (16)

현재 [수면 격자](../../../src/three/water-grid.ts)는 지형 삼각형을 공유한다. [수면 셰이더](../../../src/three/shading.ts)는 [수중 표면](../../../src/three/alpine.ts) 위에 반사와 포말을 합성한다. 평면 수면과 근사 물결을 기준으로 굴절과 실제 흐름을 따로 검증한다.

- [x] W01 · P3 · **Scene Depth Sampling** — 불투명 장면 깊이와 수면의 차로 물속 경로를 계산해 강바닥과 돌 윗면을 구분한다.
- [x] W02 · P3 · **Physical Water Absorption** — 미터 단위 경로와 색상별 흡수 계수로 빛을 감쇠하고 깊이에 따른 투과율을 검사한다.
- [ ] W03 · P3 · **Water Scattering** — 탁도·유입광 방향에 따라 물속 산란을 조정하고 흡수와 따로 비교한다.
- [x] W04 · P3 · **Screen Space Refraction** — 수면 법선으로 장면 색과 깊이를 재표본화하고 물 위 전경이 물속으로 번지지 않게 한다.
- [x] W05 · P3 · **Fresnel Reflection** — 수직과 수평 시선에서 반사·투과 비율을 기준값과 대조한다.
- [x] W06 · P3 · **Flow Map** — 강의 굽이와 수심에 따른 속도 벡터를 만들고 유선으로 역류와 단절을 확인한다.
- [ ] W07 · P3 · **Shallow Water Simulation** — 바닥 높이와 유량으로 수위·유속을 적분하고 정수 평형, 질량과 시간 간격 안정성을 검증한다.
- [ ] W08 · P3 · **Wave Displacement** — 수면 정점의 높이와 법선을 함께 바꾸고 물가에서 지면을 뚫는 파도를 검사한다.
- [x] W09 · P3 · **Obstacle Interaction** — 돌의 수면 단면으로 흐름을 갈라 상류 정체와 하류의 물결을 재현한다.
- [x] W10 · P3 · **Shoreline Blending** — 수위를 연속 변경해 직선 띠·뜬 틈·마른 땅 위 반사와 삼각형 경계를 검사한다.
- [ ] W11 · P3 · **Dynamic Foam** — 유속 변화와 장애물에 따라 포말을 생성·운반·소멸시키고 정수에서 사라지게 한다.
- [ ] W12 · P3 · **Shoreline Wetness** — 물이 빠진 뒤 땅과 바위 벽에 남는 젖은 띠와 건조 시간을 확인한다.
- [ ] W13 · P7 · **Caustics** — 수면 굴절광의 집광 무늬를 물속 표면에만 적용하고 수심과 탁도에 따라 감쇠한다.
- [ ] W14 · P7 · **Sediment Transport** — 부유물 농도를 유속으로 이동시키고 바닥의 침식·퇴적량과 대조한다.
- [ ] W15 · P7 · **Ripple Simulation** — 물체·발걸음의 충격 위치에서 퍼지는 파문의 속도와 감쇠를 재현한다.
- [ ] W16 · P7 · **Waterfall & Spray** — 낙차의 물줄기·착수 포말·비말이 연결되고 바람과 중력에 반응하도록 한다.

### 경사진 강바닥의 굴절 · W04

- [수면 셰이더](../../../src/three/river-optics.ts)는 원래 시선과 굴절 방향의 예상 지점에서 깊이를 읽는다. 예상 지점의 주변 네 표본을 투영 공간에서 보간하고, 깊이 차에 원근을 반영해 할선법으로 교차 위치를 한 번 보정한다. 굴절색과 RGB 감쇠에 같은 경로를 쓴다. 물 위 물체가 걸리거나 교차점이 화면 밖에 있으면 원래 위치의 색을 사용한다. 한 겹의 깊이 버퍼로 가려진 뒷면까지 복원할 수는 없다.
- `NATIVE_GPU=1 npm --prefix examples/studio run test:river`에서 [257×257 수조](../tests/river-probe.mjs)의 바닥 색에 투영 좌표를 기록하고 [스넬의 법칙과 광선·평면 교차](../tests/river.mjs)로 별도 계산한 좌표와 대조한다. 수심 1m 지점을 중심으로 바닥 기울기 −0.65, −0.30, 0, 0.15, 0.32와 카메라 높이·수평 거리 (2m, 2m), (1.5m, 4m)를 조합했다. M1 Max에서 WebGPU·WebGL 2의 일반·역방향 깊이 총 40회 중 최대 오차는 위치 0.275픽셀 미만, 광로 길이 2.23cm 미만이었다. 같은 WebGPU 역방향 깊이 10개 조건에서 [기존 계산](https://github.com/ev3rlit/horizon/blob/aded64f97cf053c5a455a0c1189239b15cad7c8a/src/three/river-optics.ts)의 최대 위치 오차는 28.26픽셀이었다.
- 수면 위 50cm의 물체는 굴절색에 들어오지 않았고 19cm 아래로 옮긴 물체의 파랑 채널은 원래 값 8이었다. 이 검사는 불투명 물체에 한정한다. 물결에 따른 수면 높이 변화는 W08에 남아 있다.

### 수심과 바위에 따른 흐름 · W06, W09

- `npm --prefix examples/studio run play:cinematic -- --bookmark=lip --paused --gate`에서 **Space**로 재생한다. 강물만 비교할 때는 `npm --prefix examples/studio run play:romsdalen -- --river-flow --bookmark=stones --gate`로 연다. Studio의 **강물 · 수심과 바위에 따른 흐름**은 `render.passes.riverFlow`를 켠다. 강의 기준 방향과 폭은 `terrain.elevation.alpine.bench.course`가 정한다. 기존 월드의 기본값은 그대로다.
- [워커](../../../src/three/river.worker.ts)가 물길 중심을 기준으로 896×224셀을 표본화한다. 롬스달렌에서는 셀당 25cm로 길이 224m, 폭 56m다. [속도 계산](../../../src/three/river-field.ts)은 수심의 1.5제곱에 비례하는 전도도를 이웃 간 조화평균으로 연결한다. 두 끝이 연결된 물길만 풀고 육지와 바위 경계의 수직 유량을 0으로 둔다. 일반 바위는 크기별 메시의 위아래 단면, 열린 스캔은 고정 메시와 지면을 쓴다. LOD를 전환해도 이 단면이 흔들리지 않는다.
- [셰이더](../../../src/three/river-flow.ts)는 802,816바이트 RGBA8 텍스처의 앞 두 채널에서 유속을, 나머지 두 채널에서 순·역방향 물결 세기를 읽는다. 평균 흐름을 계속 이동시키고 국소적인 차이만 두 겹으로 나눠 주기적으로 초기화한다. 영역 가장자리와 강을 가로지르는 방향에서는 균일한 흐름으로 돌아간다. 유속과 유향은 실시간으로 조절한다. 이 모델은 고정 수면의 정상 흐름 근사다. 수위 변화, 쇄파, 거품 수송과 실측 유량 보정은 범위에 포함하지 않았다.
- [수로 검사](../tests/river-flow.test.ts)는 일정한 수심, 다른 수심 두 층, 막힌 수로, 굽이, 수중·공중·수면의 장애물을 검사한다. 두 굽이를 통과하는 유선은 정방향과 역방향 모두 마른 셀을 넘지 않았고 반대 방향으로 돌아온 위치 차이는 0.1셀 미만이었다. 832셀 [실제 장면 검사](../tests/river-site.test.ts)에서 내부 유동 셀 48,210개, 스캔·바위의 수면 차단 셀 1,459·877개, 237회 반복 후 상대 잔차 2.24×10⁻⁷, 895개 단면의 최대 유량을 최솟값으로 나눈 비율과 1의 차이는 2.19×10⁻⁷이었다.
- `NATIVE_GPU=1 npm --prefix examples/studio run test:river`에서 [셰이더 출력](../tests/river-velocity-probe.mjs)을 WebGPU와 WebGL 2 부동소수점 타깃으로 읽었다. 폭 2m 장애물 바로 앞의 진행 속도는 열린 수로의 약 9.5%였다. 흐름을 뒤집으면 물결이 발생하는 쪽이 바뀌고 속도 0에서 멈췄다. 0.82초 뒤 기울기 성분의 평균 차이는 0.256, 같은 시각을 다시 그렸을 때 차이는 0이었다.

## 07. Reflection · 반사 (8)

현재 [반사 카메라](../../../src/three/oblique.ts)에서 수면 아래를 자르고 반해상도로 렌더링한다. 반사에 포함하는 풀잎과 지형의 비용을 따로 비교한다.

- [ ] R01 · P6 · **Screen Space Reflection** — 깊이로 교차점을 찾고 화면 끝·뒤쪽 표면에서 신뢰도와 누락을 확인한다.
- [ ] R02 · P6 · **Hierarchical SSR** — 깊이 계층으로 빈 구간을 건너뛰고 선형 탐색 대비 탐색 횟수와 적중률을 잰다.
- [ ] R03 · P3 · **Planar Reflection** — 정방향·역방향 깊이와 원점 이동에서 수면 클리핑, 반사 정렬, 중복 렌더를 검사한다.
- [ ] R04 · P6 · **Reflection Probe** — 화면 밖 장면을 프로브에서 보완하고 인접 영역 간 전환을 확인한다.
- [ ] R05 · P6 · **Rough Reflection** — 거칠기에 따라 반사 폭을 넓히고 표면 경계의 빛 번짐을 검사한다.
- [ ] R06 · P6 · **Temporal Reflection** — 반사 이력을 안정화하고 이동 물체·물결의 오래된 반사를 제거한다.
- [ ] R07 · P6 · **Hybrid Reflection** — 평면·화면 공간·프로브의 가중치를 신뢰도와 비용에 따라 선택해 이중 반사를 막는다.
- [ ] R08 · P6 · **Specular Occlusion** — 가려진 틈에서 반사광이 새는 현상을 줄이고 거칠기별 세기를 대조한다.

## 08. Vegetation · 식생과 자연환경 (12)

현재 [식생 분포](../../../packages/engine/src/sward.ts), [근거리 이끼](../../../packages/engine/src/turf.ts), [GPU 생육 계산](../../../src/three/grass-growth.ts)과 [타일](../../../src/three/grass-tiles.ts)이 있다. 같은 시드에서 원점 이동과 품질 변경이 배치를 흔들지 않아야 한다.

- [ ] V01 · P5 · **GPU Procedural Placement** — 후보 생성·선별·배치를 GPU에서 수행하고 CPU 기준의 밀도와 위치를 대조한다.
- [ ] V02 · P5 · **Biome System** — 고도·기후·토양별 군집 규칙을 월드에서 편집하고 경계 이행을 확인한다.
- [ ] V03 · P5 · **Ecological Distribution** — 일조량·배수·수분 조건별로 종과 밀도가 바뀌는지 표본을 센다.
- [ ] V04 · P5 · **Hierarchical Scattering** — 큰 바위 주변에 암설과 식생을 군집시키고 관통·균일 반복을 검사한다.
- [ ] V05 · P5 · **Ground Cover** — 낙엽·풀·이끼·잔돌을 지표에 접지하고 거리별 피복률을 측정한다.
- [ ] V06 · P2 · **Procedural Moss** — 바위 모서리·틈·그늘의 습도와 방향에 따라 이끼의 두께와 면적을 바꾼다.
- [ ] V07 · P4 · **Vegetation LOD** — 개별 잎·포기·군락 전환에서 명도와 피복률이 유지되는지 왕복 측정한다.
- [ ] V08 · P5 · **Impostor Rendering** — 원거리 식생을 다각도 이미지로 대체하고 회전 시 실루엣과 조명 변화를 대조한다.
- [ ] V09 · P7 · **Wind Simulation** — 광역 돌풍과 줄기·잎의 반응 속도를 분리하고 뿌리는 고정한다.
- [ ] V10 · P7 · **Foliage Translucency** — 역광에서 잎이 빛을 통과시키는 방향과 두께별 색을 확인한다.
- [ ] V11 · P7 · **Vegetation Interaction** — 이동체에 눌리는 풀과 원래 자세로 복원되는 시간을 재생한다.
- [ ] V12 · P7 · **Seasonal Variation** — 같은 위치·시드에서 계절별 생육과 색 변화를 비교한다.

## 09. Atmosphere · 대기와 날씨 (12)

현재 [고지대 대기](../../../src/three/weather.ts), [구름 셀](../../../src/three/cloud-cells.ts)과 [층 안개](../../../src/three/mist.ts)가 있다. 수면 반사와 본 카메라가 같은 시각의 하늘을 공유하는지도 확인한다.

- [ ] A01 · P7 · **Atmospheric Scattering** — 태양 고도와 관측자 위치에 따른 대기 투과·산란을 지면부터 상공까지 검증한다.
- [ ] A02 · P7 · **Rayleigh Scattering** — 파장별 산란이 푸른 하늘과 먼 능선의 색에 반영되는지 확인한다.
- [ ] A03 · P7 · **Mie Scattering** — 태양 주변 전방 산란과 에어로졸 농도에 따른 대비를 비교한다.
- [ ] A04 · P7 · **Volumetric Fog** — 공간 밀도와 광원 차폐를 시선 방향으로 적분하고 얇은 구조물의 누광을 검사한다.
- [ ] A05 · P7 · **Volumetric Clouds** — 구름 안팎의 밀도·그림자·이동을 고도별로 검사하고 광선 행진 비용을 잰다.
- [ ] A06 · P7 · **Multiple Scattering** — 두꺼운 구름 속 다중 산란에 따른 밝기와 에너지 수렴을 확인한다.
- [ ] A07 · P7 · **Volumetric Lighting** — 산과 구조물이 가로막은 광선이 안개 속에서 갈라지는지 검사한다.
- [ ] A08 · P7 · **Local Fog Volume** — 강과 계곡의 국소 밀도장을 편집하고 겹친 영역과 경계의 연속성을 확인한다.
- [ ] A09 · P7 · **Weather Front** — 이동하는 기상 전선을 따라 구름·습도·강수량이 순차적으로 변하게 한다.
- [ ] A10 · P7 · **Dynamic Rain** — 빗줄기와 충돌, 지면 수분과 웅덩이를 연결하고 차폐된 영역을 확인한다.
- [ ] A11 · P7 · **Snow Accumulation** — 경사와 풍향에 따른 적설·융설량이 시간과 지표에 반영되게 한다.
- [ ] A12 · P7 · **Wind Field** — 구름·식생·물결·비말이 공유하는 위치별 바람을 화살표로 검증한다.

### 계곡 안개와 하늘 캐시

- **A04** · [WebGPU 계산 패스](../../../src/three/valley-fog.ts)가 고산 지형에서 160×80개 방향을 병렬로 처리한다. 방향마다 63개 구간에 두 표본씩 놓고 안개와 그중 햇빛이 닿는 양을 누적한다. 수면에 비친 지점과 본 화면은 수평 습도를 공유한다. 두 시점의 누적값은 별도 채널에 보관하고, 각 표면이 자기 깊이에서 읽는다. 지평선과 카메라 근처에 표본을 더 배분한다.
- **A05** · [하늘 패스](../../../src/three/weather.ts)는 본 화면과 반사에 독립된 HDR 텍스처를 유지한다. 시점·투영·광원·구름·바람 이동량·노이즈 버전과 출력 크기가 일치할 때 재사용한다. 안개 높이와 반경은 안개 격자만 갱신하고, 농도는 합성할 때 반영한다. 재생 중 입력이 바뀌면 같은 프레임에 다시 계산한다. 이전 프레임의 색을 혼합하지 않는다.
- **비용과 범위** · 안개 격자는 스테이지마다 RGBA16F 160×80×64 한 개로 6.25 MiB를 쓴다. 기존 하늘·반사 타깃처럼 미리보기 그래프 예산 밖이다. [접촉 음영](../../../src/three/occlusion.ts) 두 장을 한 텍스처의 R·G 채널로 묶어 샘플 텍스처 16개 한도에 맞춘다. WebGL 2와 `mistCulling: false`는 픽셀별 안개 경로를 사용한다. `render.passes.weatherCache: false`로 하늘 재사용과 안개 격자를 함께 끌 수 있다.
- **검증** · [화면 검사](../tests/weather-cache.mjs)는 256회 적분 기준과 비교하고 [성능 검사](../tests/weather-bench.mjs)는 전 구간에 분포한 72프레임, 같은 시점 36회, 30초 재생을 분리한다. 프레임마다 GPU 완료를 기다린 시간의 역수를 재생 FPS로 쓰지 않는다. 산과 얇은 구조물의 실제 차폐, 국소 누광과 구름 내부의 정량 검사는 A04·A05에 남아 있다.

## 10. Temporal Rendering · 시간축 렌더링 (10)

현재 [시간 평가](../../../packages/engine/src/time.ts)와 [프레임 탐색](../../../packages/engine/src/runtime.ts)은 지정 시각을 직접 계산한다. 시간축 기능을 추가해도 독립 캡처는 시작 이력과 예열 범위를 명시해 반복 가능하게 한다.

- [ ] H01 · P1 · **Motion Vector** — 현재·이전 카메라와 물체 변형을 반영해 화면 속도를 출력하고 정지·회전·원점 이동을 시험한다.
- [ ] H02 · P1 · **Temporal Anti-Aliasing** — 이동 중 풀잎·난간·수면의 떨림과 흐림을 MSAA 및 고해상도 기준과 비교한다.
- [ ] H03 · P8 · **Temporal Super Resolution** — 여러 프레임으로 출력 해상도를 복원하고 네이티브 해상도와 세부 묘사·비용을 비교한다.
- [ ] H04 · P1 · **Temporal Reprojection** — 이전 픽셀을 현재 화면에 대응시키고 알려진 카메라 이동에서 재투영 오차를 잰다.
- [ ] H05 · P1 · **History Rejection** — 컷·탐색·해상도·월드 변경과 급격한 색 변화에서 잘못된 이력을 폐기한다.
- [ ] H06 · P1 · **Disocclusion Detection** — 바위 뒤 새로 보인 배경을 구별하고 잔상이 남는 프레임 수를 잰다.
- [ ] H07 · P1 · **Reactive Mask** — 물·투명체·입자처럼 기하 속도만으로 설명할 수 없는 색 변화의 이력 비중을 낮춘다.
- [ ] H08 · P6 · **Temporal Denoising** — 저표본 효과의 분산을 줄이고 움직임과 얇은 물체의 세부를 보존한다.
- [ ] H09 · P8 · **Dynamic Resolution** — GPU 시간에 따라 내부 크기를 조절하고 진동·시야각 변화·기준 캡처 오염을 막는다.
- [ ] H10 · P1 · **Jittered Sampling** — 프레임별 투영 오프셋을 적용하고 속도·반사·선택 좌표에 남는 흔들림을 제거한다.

## 11. Camera & Post Processing · 카메라와 후처리 (11)

현재 [렌더러](../../../src/three/renderer.ts)에서 노출, ACES 필름 톤 매핑과 블룸을 사용한다. [기준 캡처](../../../packages/engine/src/policy.ts)는 프레이밍과 시간, 색공간을 유지해야 한다.

- [x] C01 · P0 · **HDR Pipeline** — 밝기 1을 넘는 값을 합성까지 유지하고 톤 매핑·출력 변환은 한 번만 수행한다.
- [ ] C02 · P8 · **Physical Camera** — 조리개·셔터·ISO와 초점거리의 단위와 노출 관계를 기준 차트로 확인한다.
- [ ] C03 · P8 · **Auto Exposure** — 밝은 하늘에서 그늘로 이동할 때 노출 적응 속도와 컷 초기화를 검증한다.
- [ ] C04 · P8 · **Local Exposure** — 하늘·암벽의 동시 세부를 복원하고 윤곽에 생기는 후광을 측정한다.
- [ ] C05 · P8 · **Filmic Tone Mapping** — 명암 단계표에서 하이라이트 압축과 중립 회색·색상 보존을 비교한다.
- [ ] C06 · P8 · **Color Grading LUT** — 색보정 LUT를 적용하고 항등 LUT와 이중 감마 오류를 검사한다.
- [ ] C07 · P8 · **Cinematic Depth of Field** — 초점 거리와 착란원으로 전후경 흐림을 계산하고 경계 번짐을 확인한다.
- [ ] C08 · P8 · **Motion Blur** — 셔터 시간과 물체별 속도로 궤적을 만들고 정지와 컷에서 잔상을 방지한다.
- [ ] C09 · P8 · **Physically Based Bloom** — 밝은 영역의 광량 분포와 노출 반응을 측정하고 해상도 전환 시 얼룩을 검사한다.
- [ ] C10 · P8 · **Lens Effects** — 광원 가시성에 따라 플레어와 렌즈 효과를 조절하고 차폐 시 잔광을 검사한다.
- [ ] C11 · P8 · **Contrast Adaptive Sharpening** — 국소 대비에 따라 선명도를 조절하고 과도한 테두리와 노이즈 증폭을 잰다.

## 12. Rendering Architecture · 엔진 기반 (17)

현재 [장치 진단과 타임스탬프](../../../src/three/diagnostics.ts), [컴파일 워커](../../../src/host/worker.ts), [셰이더 검증](../../../src/three/validation.ts), [픽셀 비교](../../../tests/pixels.mjs)를 사용한다. 측정을 위해 추가한 읽기와 동기화는 일반 프레임에 넣지 않는다.

- [x] E01 · P0 · **Render Graph** — 읽기·쓰기 의존성으로 실제 패스를 정렬하고 순환·누락·중복 쓰기를 거부한다. 출력에 불필요한 패스는 실행하지 않는다.
- [x] E02 · P0 · **Resource Lifetime Tracking** — 그래프 자원의 첫 쓰기·마지막 읽기와 소유자를 추적하고 교체·실패·종료에서 해제를 검사한다.
- [x] E03 · P0 · **Transient Resource Pool** — 수명이 겹치지 않는 호환 타깃을 재사용하고 리사이즈·복구 반복에서 할당 상한을 확인한다.
- [x] E04 · P0 · **G-Buffer / MRT** — 필요한 깊이·법선·재질·속도를 한 번의 지오메트리 제출로 출력하고 부착 한도와 대체 경로를 검증한다.
- [x] E05 · P0 · **Depth Pyramid** — 깊이를 보수적으로 축소하고 홀수 크기·하늘·정방향과 역방향 깊이를 CPU 기준과 대조한다.
- [ ] E06 · P4 · **Compute Pipeline** — 컴퓨트 작업의 입력·출력과 실행 순서를 관리하고 CPU 기준 및 대체 경로와 비교한다.
- [ ] E07 · P4 · **GPU Scene** — 객체·변환·재질을 GPU에 보관하고 변경된 범위만 전송하는지 측정한다.
- [ ] E08 · P4 · **Pipeline State Cache** — 동일한 상태 조합을 재사용하고 반복 전환 시 컴파일 횟수를 기록한다.
- [ ] E09 · P4 · **Shader Permutation** — 유형별 변형을 제한하고 모든 지원 조합의 빌드와 오류 복구를 시험한다.
- [ ] E10 · P4 · **Async Shader Compilation** — 새 셰이더가 준비되는 동안 기존 월드를 그리며 실패 시 이전 상태로 복구한다.
- [ ] E11 · P5 · **Asset Streaming** — 거리·화면 크기별 요청 우선순위, 취소, 대체 에셋과 캐시 퇴출을 검증한다.
- [ ] E12 · P0 · **GPU Memory Budget** — 타깃·밉·버퍼·MSAA를 포함한 추정치와 계측 가능 범위를 구분하고 초과 시 품질을 조절한다.
- [x] E13 · P0 · **Worker-based Generation** — 월드 생성과 증분 편집을 워커에서 수행하고 취소·전송·교체·종료 시 누수를 검사한다.
- [x] E14 · P0 · **GPU Profiling** — 실제 패스와 타임스탬프를 연결하고 겹친 구간, 미지원 기기와 무효 표본을 구분한다.
- [x] E15 · P0 · **Render Debug Views** — 깊이·법선·그림자·LOD와 패스별 비용을 확인하고 최종 색 화면으로 복귀한다.
- [ ] E16 · P8 · **Quality Scalability** — 장치 한도와 목표 시간에 따라 품질을 선택하고 월드·카메라·시드가 바뀌지 않게 한다.
- [x] E17 · P0 · **Visual Regression Testing** — 고정 프레임과 동일 조건의 재렌더를 자동 비교하고 실패한 화면과 수치를 남긴다.

## 구현에 참고할 원자료

기존 자료는 논문과 사전 원고 20편, 기술 보고서·제작사 발표·전문서 4건이다. 로컬 PDF는 기존 20건 358쪽에 아래 18건 678쪽을 더해 총 38건 1,036쪽이다. Hi-Z는 기존 DOI 항목과 같은 연구이며 이번에 원문을 확보했다. `artifacts/cinematic/research/index.html`에서 분야·저자·제목·기능 ID로 검색할 수 있고 `index.json`에는 URL, 페이지 수와 SHA-256이 있다. 로컬 자료는 Git 추적 대상에서 제외된다. 아래 실험은 Everlight에서 검증할 가설이다. 논문에 나온 수치와 플랫폼은 이 엔진의 실측값으로 쓰지 않는다. 원문은 저자와 발행처 링크에서 확인할 수 있다.

### 가상화 지오메트리와 하천 원문 및 검증 과제

논문 12편, 전문서 한 장과 기술 발표·강의 5건을 `artifacts/virtual/research/`에 수집했다. `index.html`에서 검색하고 `index.json`에서 원문 주소와 SHA-256을 확인한다. 발표 자료의 페이지 번호는 PDF 기준이다. `npm --prefix examples/studio run research:virtual`로 [고정한 색인](../../../docs/guides/studies/rendering/virtual-geometry-papers.json)의 공개 PDF를 로컬에서 재구성하고 SHA-256을 검증한다. PDF 원문은 Git에 포함하지 않는다.

| 대상 | 출처와 공개 PDF | 적용 또는 후속 실험 |
| --- | --- | --- |
| G01, G03, G09, G11–G18 | Brian Karis, Rune Stubbe, Graham Wihlidal · SIGGRAPH 2021 강의 · [Nanite: A Deep Dive](https://advances.realtimerendering.com/s2021/Karis_Nanite_SIGGRAPH_Advances_2021_final.pdf) | 46–50쪽의 병합·재분할, 62–68쪽의 투영 오차, 122–129쪽의 스트리밍을 기준으로 부모 교체와 미도착 페이지 처리를 검증한다. |
| G01, G11–G14 | Brian Karis · HPG 2022 기조 발표 · [Journey to Nanite](https://www.highperformancegraphics.org/slides22/Journey_to_Nanite.pdf) | 장면 복잡도를 높이면서 CPU 선택과 GPU 래스터의 비용을 분리하고 병목이 이동하는 구간을 찾는다. |
| G10–G12 | Cignoni, Ganovelli, Gobbetti, Marton, Ponchio, Scopigno · IEEE Visualization 2005 · [Batched Multi Triangulation](https://vcgdata.isti.cnr.it/Publications/2005/CGGMPS05/BatchedMT_Vis05.pdf) | 다수의 부모가 다른 페이지에 나뉘었을 때 모든 의존성이 충족된 묶음만 교체하고 양쪽의 경계 모서리를 대조한다. |
| G02, G04 | Jensen, Frisvad, Bærentzen · JCGT 2023 · [Performance Comparison of Meshlet Generation Strategies](https://jcgt.org/published/0012/02/01/paper.pdf) | 정점 재사용률, 클러스터 반경, 컬링 뒤 삼각형 수로 분할 전략을 비교한다. |
| G04–G06 | Ulrich Haar, Sebastian Aaltonen · SIGGRAPH 2015 강의 · [GPU-Driven Rendering Pipelines](https://advances.realtimerendering.com/s2015/aaltonenhaar_siggraph2015_combined_final_footer_220dpi.pdf) | GPU가 압축한 가시 목록과 CPU 판정 결과를 비교하고 빈 목록과 최대 용량의 간접 그리기를 시험한다. |
| G04, G05, G17 | Guy E. Blelloch · Synthesis of Parallel Algorithms 1993, 1장 · [Prefix Sums and Their Applications](https://www.cs.cmu.edu/~guyb/papers/Ble93.pdf) | PDF 12–13쪽의 순서 보존 분할과 [GPU Gems 3의 병렬 누적합](https://developer.nvidia.com/gpugems/gpugems3/part-vi-gpu-computing/chapter-39-parallel-prefix-sum-scan-cuda)을 참고해 클러스터 출력 순서를 검증한다. |
| E05, G06 | Greene, Kass, Miller · SIGGRAPH 1993 · [Hierarchical Z-Buffer Visibility](https://www.cs.princeton.edu/courses/archive/spr01/cs598b/papers/greene93.pdf) | 화면 가장자리와 빈 픽셀에서 차폐를 끈 화면과 비교하고 급회전 직후 잘못 제외한 클러스터를 센다. |
| G09, G16, G18, G19 | Yoon, Lindstrom · IEEE TVCG 2007 · [Random-Accessible Compressed Triangle Meshes](https://www.vacet.org/publications/Yoon_Vis2007.pdf) | 임의 순서에서 페이지 하나를 복원할 때 읽은 바이트와 추가로 필요한 정점 사전 크기를 함께 잰다. |
| G02, G16, G18 | Kuth 외 · VMV 2024 · [Towards Practical Meshlet Compression](https://gpuopen.com/download/publications/Towards_Practical_Meshlet_Compression_paper.pdf) | 묶음 내부 인덱스와 정점 재매핑 표의 비용을 분리하고 원본 삼각형 방향과 UV를 복원한다. |
| G13, G14 | Laine, Karras · HPG 2011 · [High-Performance Software Rasterization on GPUs](https://research.nvidia.com/sites/default/files/pubs/2011-08_High-Performance-Software-Rasterization/laine2011hpg_paper.pdf) | 미세 삼각형의 크기와 경사에 따라 두 래스터 경로의 픽셀 포함 규칙과 깊이 일치율을 측정한다. |
| G15 | Burns, Hunt · JCGT 2013 · [The Visibility Buffer: A Cache-Friendly Approach to Deferred Shading](https://jcgt.org/published/0002/02/04/paper.pdf) | 가시성 ID에서 복원한 보간 좌표와 미분값을 기존 셰이더에 대조해 젖은 돌의 반사와 UV 경계를 검사한다. |
| G03, G20 | Cignoni, Ganovelli, Gobbetti, Marton, Ponchio, Scopigno · Eurographics 2003 · [BDAM – Batched Dynamic Adaptive Meshes for High Performance Terrain Visualization](https://vcg.isti.cnr.it/Publications/2003/CGGMPS03a/bdam.pdf) | 4–5쪽의 연속성 조건을 참고해 지형 페이지의 모든 상세 단계에서 방향이 있는 경계를 대조한다. |
| G07, G21 | Fisher, Fatahalian, Boulos, Akeley, Mark, Hanrahan · SIGGRAPH Asia 2009 · [DiagSplit: Parallel, Crack-free, Adaptive Tessellation for Micropolygon Rendering](https://graphics.stanford.edu/papers/diagsplit/diagSplitPaper.pdf) | 공유 변에서 서로 다른 삼각형이 같은 분할점을 얻는지와 카메라 이동 시 단계 변화 횟수를 확인한다. |
| G08, G21 | Nießner, Loop · ACM TOG 2013 · [Analytic Displacement Mapping using Hardware Tessellation](https://niessnerlab.org/papers/2013/3analytic/niessner2013analytic.pdf) | UV 절단선에 걸친 변위의 연속성과 변위 후 법선의 방향을 검사한다. |
| G07, G08, G21 | Maggiordomo, Moreton, Tarini · ACM TOG 2023 · [Micro-Mesh Construction](https://d1qx31qr3h6wln.cloudfront.net/publications/MicroMesh_generation.pdf) | 기준 삼각형의 면 수와 변위된 미세 삼각형 수를 나누어 집계하고 인접 변의 위치를 대조한다. |
| W06, W09 | Alex Vlachos · SIGGRAPH 2010 강의 · [Water Flow in Portal 2](https://advances.realtimerendering.com/s2010/Vlachos-Waterflow%28SIGGRAPH%202010%20Advanced%20RealTime%20Rendering%20Course%29.pdf) | 24–25쪽의 두 겹 이동을 참고해 위상 경계, 주기 후 반복, 정지와 유향 반전을 GPU에서 확인한다. |
| W06, W09 | Peytavie, Dupont, Guérin, Cortial, Benes, Gain, Galin · Pacific Graphics 2019 · [Procedural Riverscapes](https://www.cs.purdue.edu/homes/bbenes/papers/Peytavie19CGF.pdf) | 8–9쪽의 흐름 애니메이션을 참고해 굽이의 유선과 수심에 따른 속도 차이를 검사한다. |
| W06, W07 | Robert Bridson, Matthias Müller-Fischer · SIGGRAPH 2007 강의 · [Fluid Simulation](https://www.cs.ubc.ca/~rbridson/fluidsimulation/fluids_notes.pdf) | 48–50쪽의 불완전 촐레스키 전처리를 참고해 잔차와 별도로 단면별 유량과 막힌 면의 누수를 측정한다. |

### 논문

| 대상 | 저자·발표 연도와 원문 | 첫 실험 |
| --- | --- | --- |
| E05, G06 | Greene, Kass, Miller (1993), [Hierarchical Z-Buffer Visibility](https://doi.org/10.1145/166117.166147) | 가장 먼 깊이를 보존하는 축소가 화면 경계와 빈 픽셀에서 가시 물체를 잘못 가리지 않는지 검사한다. |
| H01–H07, H10 | Yang, Liu, Salvi (2020), [A Survey of Temporal Antialiasing Techniques](https://diglib.eg.org/items/cfa6a05c-53b3-4ee1-979d-48abc6225f6b) | 재투영·이력 검증·누적을 따로 켜고 풀잎의 떨림과 수면 잔상을 분리 측정한다. |
| W07, W09–W12 | Chentanez, Müller (2010), [Real-time Simulation of Large Bodies of Water with Small Scale Details](https://diglib.eg.org/items/d0320015-4b07-416b-8f41-047485c9f7f3) | 수위가 오르내리는 경사면과 얕은 물의 돌 주변에서 물의 부피와 젖은 경계 이동을 기록한다. |
| W08–W09 | Yuksel, House, Keyser (2007), [Wave Particles](https://www.cemyuksel.com/research/waveparticles/waveparticles.pdf) | 장애물 뒤 잔물결을 큰 흐름과 분리해 퍼짐과 감쇠를 잰다. |
| W04, W13 | Mayer, Assarsson, Sintorn (2026), [Ultrafast Screen-Space Refractions and Caustics via Newton’s Method](https://jcgt.org/published/0015/01/03/paper-lowres.pdf) | 잠긴 물체의 위치를 광선 기준과 대조하고 화면 가장자리와 깊이 불연속에서 수렴 실패를 기록한다. |
| W04, W11, W13 | Ojeda, Susín (2013, 사전 원고), [Real-time Rendering of Enhanced Shallow Water Fluid Simulations](https://web.mat.upc.edu/toni.susin/files/hybrid_lbmsw_rend_new.pdf) | 물결 크기별로 법선을 나누고 정지한 포말과 흐름을 따라가는 포말을 비교한다. |
| W04, R01–R02 | McGuire, Mara (2014), [Efficient GPU Screen-Space Ray Tracing](https://jcgt.org/published/0003/04/04/) | 가느다란 바위 실루엣이 빠지는 비율을 선형 행진과 계층 탐색에서 대조한다. |
| M01–M02, M09 | Heitz (2014), [Understanding the Masking-Shadowing Function in Microfacet-Based BRDFs](https://jcgt.org/published/0003/02/03/) | 거칠기와 시선 각도를 바꿔 젖은 암석의 반사 에너지와 마스킹을 검사한다. |
| M02, W05 | Walter 외 (2007), [Microfacet Models for Refraction through Rough Surfaces](https://diglib.eg.org/items/590e957c-92d6-4d8f-9c4c-c23ec106ecda) | GGX의 법선 분포를 적분하고 거친 바위의 반사와 물 경계의 반사·굴절을 구분해 검사한다. |
| M05, M09 | Tokuyoshi, Kaplanyan (2021), [Stable Geometric Specular Antialiasing with Projected-Space NDF Filtering](https://yusuketokuyoshi.com/papers/2021/Tokuyoshi2021SAA.pdf) | 가까운 젖은 돌과 멀리 있는 자갈에 법선 변화량 기반 필터를 적용하고 카메라 이동 시 밝기 변동을 비교한다. |
| M07–M08, T08 | Mikkelsen (2022), [Practical Real-Time Hex-Tiling](https://jcgt.org/published/0011/03/05/) | 반복 주기, 경계 대비, 회전한 법선 방향과 텍스처 접근 수를 잰다. |
| G03, G07 | Hoppe (1997), [View-Dependent Refinement of Progressive Meshes](https://hhoppe.com/proj/vdrpm/) | 시야각과 해상도를 바꾸며 화면상 추정 오차와 실제 바위 윤곽 위치의 차이를 측정한다. |
| G03, G10 | Hoppe (1998), [Smooth View-Dependent Level-of-Detail Control and its Application to Terrain Rendering](https://hhoppe.com/proj/svdlod/) | 같은 시점 왕복과 고도 변경에서 단계 전환의 위치 변화와 전환 비용을 비교한다. |
| T01, G10 | Losasso, Hoppe (2004), [Geometry Clipmaps](https://hhoppe.com/proj/geomclipmap/) | 지형 격자 이동 중 공유 경계의 높이 차이와 갱신한 정점 수를 기록한다. |
| T04–T06 | Šťava 외 (2008), [Interactive Terrain Modeling Using Hydraulic Erosion](https://diglib.eg.org/server/api/core/bitstreams/2604bead-2bac-4c13-8c24-638ef7464e11/content) | 강변 단면에서 깎인 토사와 운반·퇴적량을 비교한다. |
| S04, S06 | McGuire, Mara, Luebke (2012), [Scalable Ambient Obscurance](https://research.nvidia.com/publication/2012-06_scalable-ambient-obscurance) | 바위 아래 화면 공간 차폐의 반경과 해상도를 바꿔 실루엣에 생기는 후광과 처리 시간을 비교한다. |
| I04, I06 | Majercik 외 (2019), [Dynamic Diffuse Global Illumination with Ray-Traced Irradiance Fields](https://jcgt.org/published/0008/02/01/) | 얇은 바위 뒤 누광과 프로브 갱신 지연을 측정한다. 광선 질의 경로는 별도로 평가한다. |
| I11, R06, H05 | Schied 외 (2017), [Spatiotemporal Variance-Guided Filtering](https://research.nvidia.com/labs/rtr/publication/schied2017spatiotemporal/) | 저표본 간접광에서 분산 추정과 경계 보존 필터를 분리해 잔상과 비용을 비교한다. |
| A01–A03, A06 | Bruneton, Neyret (2008), [Precomputed Atmospheric Scattering](https://diglib.eg.org/items/0af15b7c-795a-4cca-97d3-4cc9b99126e4) | 같은 태양 고도에서 지평선과 고산의 색 변화를 대조하고 사전 계산 표의 오차를 잰다. |
| C01–C03 | Reinhard 외 (2002), [Photographic Tone Reproduction for Digital Images](https://icg.gwu.edu/sites/g/files/zaxdzs6126/files/downloads/Photographic%20Tone%20Reproduction%20for%20Digital%20Images.pdf) | 밝은 구름과 어두운 강바닥이 함께 있을 때 하이라이트와 암부가 보존되는지 현행 ACES 경로와 대조한다. |

### 기술 보고서·제작사 발표·전문서

| 대상 | 원자료 | 첫 실험 |
| --- | --- | --- |
| E01–E03 | O’Donnell, GDC 2017, [FrameGraph · Extensible Rendering Architecture in Frostbite](https://media.gdcvault.com/gdc2017/Presentations/ODonnell_Yuriy_FrameGraph.pdf) | 출력에서 역으로 의존성을 추적하고, 생존 구간이 겹치지 않는 호환 타깃의 물리 할당 수를 검사한다. |
| S06–S07, R08 | Jimenez 외, ATVI-TR-16-01 (2016), [Practical Realtime Strategies for Accurate Indirect Occlusion](https://www.activision.com/cdn/research/PracticalRealtimeStrategiesTRfinal.pdf) | 바위와 자갈의 접촉부에서 간접광 차폐와 다중 반사를 분리해 검사한다. |
| V01–V04 | van Muijden, GDC 2017, [GPU-Based Procedural Placement in Horizon Zero Dawn](https://www.guerrilla-games.com/read/gpu-based-procedural-placement-in-horizon-zero-dawn) | 지형 경사와 습도에 따른 식생 밀도와 타일 재방문 시 동일 시드의 배치를 검사한다. |
| W01, W04 | Sousa, GPU Gems 2 19장, [Generic Refraction Simulation](https://developer.nvidia.com/gpugems/gpugems2/part-ii-shading-lighting-and-shadows/chapter-19-generic-refraction-simulation) | 굴절 표본이 수면 앞 전경에 닿을 때 해당 픽셀의 원래 위치로 돌아가는 마스크를 시험한다. |
