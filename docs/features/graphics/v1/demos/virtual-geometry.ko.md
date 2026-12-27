# D01 스캔 바위의 가상화 지오메트리

이 문서는 `0ca3018f`까지 구현한 CPU 선택 경로와 당시의 측정 기록이다. 현재 WebGPU 기본값과 새 비교 결과는 [GPU 계층 순회와 하이브리드 래스터](gpu-geometry.ko.md)에 정리했다.

[WebGPU로 열기](http://127.0.0.1:5198/rendering/demos/?d=D01&api=webgpu&h=1080&profile=1&vg=cpu) · [WebGL 2로 열기](http://127.0.0.1:5198/rendering/demos/?d=D01&api=webgl2&h=1080&profile=1) · [데모 조작법](showcase.ko.md)

기본 설정에서 스캔 바위 8종을 198곳에 배치한다. 카메라와 내부 렌더 크기로 각 위치에 필요한 상세도를 정하고, 같은 부위가 여러 곳에 필요하면 한 번만 읽는다. 절차적으로 만든 주상절리는 엔진 인스턴스 LOD를 쓴다. 스캔을 끄면 바위와 해당 페이지 요청이 함께 빠진다.

| 조작 | 확인할 변화 |
| --- | --- |
| W·S / 5 | 계단 오르내리기 / 뒤돌아보기. 자유 탐색 중에는 K로 기본 경로 복귀 |
| 1 | 화면 오차 기준 → 원본 전체 → 기본 메시 → 화면 오차 기준 |
| 2 | 상세 페이지를 버리고 기본 메시 8개만 유지한다. 다시 누르면 필요한 부위를 읽는다. |
| 3 | 암벽의 중간 페이지 하나를 읽을 수 없게 만든다. 형제 그룹 전체가 준비될 때까지 부모를 표시한다. 다시 누르면 복구한다. |
| 4 | 기본·중간·원본 단계를 청록·황동·밝은 노랑으로 구분한다. |
| G | VG 줄에서 상주 수와 전체 페이지 수, 상주 MiB, 원본 대비 선택 삼각형 비율과 진행 중인 읽기 수를 확인한다. |

## 공용 엔진에서의 사용

1. [빌더](../../../../../packages/rendering/src/virtual/builder.ts)를 `@everlight/rendering/geometry-build`에서 가져온다. `await buildVirtualMesh(mesh, {leafTriangles})`가 반환한 `mesh`를 디렉터리에 넣고 `payloads`를 페이지 단위로 저장한다. D01은 [glTF와 재질 바인딩을 변환하는 스크립트](../../../../../examples/rendering/demos/outcrop/build.ts)에서 두 번 공간 분할하고 경계 정점을 고정했다. 전송할 때만 [바이트를 재배열하고 gzip을 적용](../../../../../examples/rendering/demos/outcrop/transport.ts)한다.
2. `@everlight/rendering/host`의 `openGeometrySource(meshes, read, signal)`에 읽기 함수를 전달한다. `read(page, signal)`은 요청한 페이지의 압축을 푼 EVG1 바이트를 반환한다. [길이·체크섬·인덱스·속성 검사](../../../../../packages/rendering/src/virtual/codec.ts) 후 각 파일의 정점과 인덱스만으로 그릴 수 있다. 실행 중에는 원본 glTF의 전체 정점 사전이 필요 없다.
3. [D01의 선언](../../../../../examples/rendering/demos/outcrop/index.ts)처럼 `createVirtualGeometry(source, {bytes, concurrency})`로 월드 세션을 만든다. 월드에는 원본 메시 ID로 인스턴스를 선언한다. 다른 메시를 섞을 수 있으며 기본 메시를 등록할 때는 `source.roots` 객체를 그대로 사용한다.
4. [플레이어](../../../../../examples/rendering/demos/player.ts)처럼 각 프레임에 `stream.resolve(world, views, policy)`를 한 번 호출한다. `views`에 그 월드를 공유할 모든 카메라와 내부 크기를 넣는다. 결과의 `world`를 렌더러에 넘기고 `stats`를 프로파일에 기록한다. 세션을 끝낼 때 `stream.dispose()`로 읽기를 취소한다.

[선택기](../../../../../packages/rendering/src/virtual/selection.ts)는 화면에 투영한 오차와 15% 전환 여유를 사용한다. 화면 밖에는 그림자를 위한 기본 메시가 남는다. [캐시](../../../../../packages/rendering/src/virtual/residency.ts)는 상위 페이지와 형제 묶음까지 예산에 들어오는 요청을 채택한다. 우선순위가 비슷하면 이미 채택한 묶음을 유지하고, 남는 공간은 최근에 사용한 묶음부터 보존한다. 실패한 읽기는 대기 프레임 수를 늘려 가며 재시도한다.

[월드 합성](../../../../../packages/rendering/src/virtual/world.ts)은 준비된 형제 묶음으로만 부모를 대체한다. [공용 장면 패커](../../../../../packages/rendering/src/scene/pack.ts)가 새 페이지를 같은 프레임에 업로드하고 본체와 그림자 목록을 함께 바꾼다. 퇴거한 정점·인덱스 범위는 재사용한다. 페이지 선택과 요청은 CPU가 처리한다. WebGPU에서는 기존의 2단계 가림 판정을 켰고 WebGL 2에서는 엔진의 비컴퓨트 경로를 쓴다. 지원 범위는 강체 메시다. GPU의 페이지 피드백과 계층 순회, 전용 래스터라이저, 스키닝 메시의 페이지 분할은 포함하지 않는다.

## 1080p 측정

2026-12-27에 Apple M1 Max, Chrome 159.0.8154.113, 1280×720 브라우저 영역과 1920×1080 내부 해상도를 사용했다. `5543ba77` 시점의 런타임과 `92b84818`을 같은 브라우저에서 순서대로 실행했다. S로 카메라를 계단 아래에 고정하고 초기 24프레임 이후 프로파일을 다시 시작했다. 각 조건을 한 번씩 측정했으며 최초 로딩과 이동 구간은 FPS 집계에서 제외했다. FPS는 완료된 브라우저 프레임 간격 평균의 역수다.

| API | 프레임 간격 수 | 평균 ms | FPS | P95 ms | 프로파일 원자료 |
| --- | ---: | ---: | ---: | ---: | --- |
| WebGPU | 102 → 96 | 22.87 → 20.49 | 43.7 → 48.8 | 33.34 → 33.34 | [전](geometry/webgpu/before-profile.json) · [후](geometry/webgpu/after-profile.json) |
| WebGL 2 | 95 → 103 | 30.17 → 21.68 | 33.1 → 46.1 | 49.99 → 33.34 | [전](geometry/webgl2/before-profile.json) · [후](geometry/webgl2/after-profile.json) |

- WebGPU 타임스탬프 구간의 합집합은 평균 22.66ms(99개)에서 20.17ms(93개)로 변했다. WebGL 2 경과 쿼리는 92.54ms(21개)와 63.22ms(50개)였다. 쿼리의 수집 범위와 표본 수가 달라 두 API의 GPU 값을 직접 비교하지 않는다.
- 스캔 바위의 인스턴스별 선택 삼각형 합은 2,223,510개 중 471,784개였다. 그림자용 기본 메시가 포함되며 화면 밖 제거 전이다. WebGL 2에서 별도로 계측한 프레임당 제출 삼각형은 1,776,539개에서 425,717개로 줄었다. WebGPU 간접 드로의 삼각형 수는 집계하지 못해 HUD에 대시로 표시한다.
- 드로 호출은 WebGPU 17→94회, WebGL 2 17→47회로 늘었다. CPU 시간도 각각 2.53→2.84ms, 2.52→2.74ms로 늘었다. 이번 수치는 가상화, 기둥 LOD, 가림 판정과 대기 변경의 합산 효과다. 60FPS나 다른 기기에서의 개선을 보장하지 않는다.
- D01은 대기 원근 적분을 재사용하고 날씨 지도·구름 그림자를 4Hz, 하늘 돔을 2Hz로 갱신한다. 날씨 지도 패스 실행은 WebGPU 102/102→8/96회, WebGL 2 95/95→8/103회였다. 바람에 따른 구름 형태의 이동, 화면 광선 표본과 시간축 복원은 매 프레임 실행한다. 다른 장면은 기존 갱신 주기를 유지한다.

### 페이지·예산·복구

D01 기본 정책은 목표 오차 5px, 최대 동시 읽기 4개, 압축 해제 후 페이지 예산 2.75MiB다. 원본 전체 모드에서는 모든 페이지가 들어가도록 예산을 늘린다. 이 예산은 상주·조립 중·읽기 예약 페이지를 포함한다. GPU 버퍼의 여유 공간, 텍스처, 브라우저 캐시와 드라이버 메모리는 별도다.

- 시작점에서 두 API 모두 56페이지 중 40개를 읽었다. 기본 8페이지의 압축 파일 합은 172,031B다. 상세 32개를 합친 HTTP 응답 본문은 1,849,209B였다. 기존 원본 2개는 2,018,640B였다. 매니페스트와 텍스처, HTTP 헤더는 이 비교에서 제외했다. 전체 56개의 압축 파일 합은 2,965,611B로 원본보다 크다.
- 정지 구간에 상세 요청 누계는 32회로 유지됐다. 상주 2,834,944B에서 예산 때문에 5개 그룹을 보류해 10곳은 더 거친 메시를 사용했다. 5px은 선택 기준이며 항상 보장되는 오차 상한은 아니다.
- 전체 표시에서 56개가 상주하고 원본 삼각형을 모두 선택했다. 캐시를 비우면 8개가 남았다. 복원 후 460,695개, 의도적으로 한 파일을 누락했을 때 211,314개, 복구 후 다시 460,695개를 선택했다. 접근하면서 생긴 LOD 이력이 초기화되므로 복구 전후는 같은 초기화 조건에서 비교했다.
- [에셋 검사](../../../../../examples/rendering/demos/outcrop/archive.test.ts)는 24개 부모의 경계와 자식 경계를 대조하고 원본 87,213개 삼각형의 방향, 좌표, 법선, UV, 접선 보존을 검사한다. [장면 업로드 검사](../../../../../packages/rendering/tests/virtual-world.test.ts)는 부분 업로드와 중복 제출, 그림자 목록, 예산 축소를 다룬다.

| 기록 | WebGPU | WebGL 2 |
| --- | --- | --- |
| 장치·요청·조작 | [전](geometry/webgpu/before.json) · [후](geometry/webgpu/after.json) | [전](geometry/webgl2/before.json) · [후](geometry/webgl2/after.json) |
| HUD 화면 | [전](geometry/webgpu/before.jpg) · [후](geometry/webgpu/after.jpg) | [전](geometry/webgl2/before.jpg) · [후](geometry/webgl2/after.jpg) |

## 재현

저장소 루트에서 실행한다. 브라우저 검사는 `npm run demo:graphics`로 연 로컬 서버를 사용한다. 배포 빌드는 `npm run build:graphics` 후 `artifacts/demos`를 정적 서버로 제공한다. `DEMO_BASE`와 선택 인자 `GEOMETRY_BASE`에 각각 현재와 이전 서버의 `/rendering/demos/`까지 포함한 URL을 지정하면 전후를 함께 기록한다.

```sh
TSX_TSCONFIG_PATH=examples/rendering/tsconfig.json node --import tsx examples/rendering/demos/outcrop/build.ts
npm --prefix packages/rendering run check
node_modules/.bin/tsc --noEmit -p examples/rendering/tsconfig.json
node --import tsx --test packages/rendering/tests/{scene-pack,cloud,sky-lighting,virtual-*}.test.ts
npm run test:graphics
VIRTUAL_PATH=cpu node examples/rendering/demos/verify-geometry.mjs webgpu 1080
node examples/rendering/demos/verify-geometry.mjs webgl2 1080
node docs/features/graphics/v1/demos/geometry/check.mjs
```

마지막 명령은 저장한 원자료에서 프레임 통계와 날씨 지도 실행 수를 다시 계산하고 두 API의 정지·누락·복구 상태를 비교한다.
