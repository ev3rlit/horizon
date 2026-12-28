# D01의 GPU 계층 순회와 하이브리드 래스터

[WebGPU 기본 실행](http://127.0.0.1:5198/rendering/demos/?d=D01&api=webgpu&h=1080&profile=1) · [GPU 순회만](http://127.0.0.1:5198/rendering/demos/?d=D01&api=webgpu&h=1080&profile=1&vg=gpu) · [CPU 선택](http://127.0.0.1:5198/rendering/demos/?d=D01&api=webgpu&h=1080&profile=1&vg=cpu) · [WebGL 2](http://127.0.0.1:5198/rendering/demos/?d=D01&api=webgl2&h=1080&profile=1)

D01은 스캔한 바위 8종을 198곳에 놓는다. 56페이지 중 기본 8개는 항상 유지하고 화면 오차 5px, 페이지 예산 2.75MiB, 동시 요청 4개를 적용한다. 기둥과 계단은 기존 메시 경로를 사용한다. `W`와 `S`로 이동하고 `1`로 전체·기본·적응형을 전환한다. `2`는 캐시 비우기와 복원, `3`은 페이지 누락과 복구, `4`는 상세도 색상, `5`는 돌아보기, `G`는 계측 패널이다.

| 경로 | 화면 오차와 상세도 선택 | 페이지 요청 우선순위 | 카메라 래스터 |
| --- | --- | --- | --- |
| `vg=cpu` 또는 WebGL 2 | CPU | CPU | 하드웨어 |
| `vg=gpu` | GPU | GPU, 비동기 회수 | 하드웨어 |
| `vg=hybrid` 또는 WebGPU 기본값 | GPU | GPU, 비동기 회수 | 작은 투영은 컴퓨트, 나머지는 하드웨어 |

## D01 실측 결과

Apple M1 Max, Chrome 159.0.8154.113, Metal 3, 1920×1080. 기존 CPU 선택 빌드 `0ca3018f`와 GPU 통합 빌드 `ed6cbe59`를 비교했다. **이 장면에서 하이브리드의 평균 FPS는 기존 CPU 선택 대비 정지 시 4.9%, 이동 시 5.1% 낮았다.** 화면 오차, 날씨 지도 갱신 주기, 구름, 간접광과 시간축 복원 등 장면 설정은 유지했다.

| WebGPU | 구간 | 프레임 간격 수 | 평균 ms | FPS | CPU 제출 ms | GPU ms | GPU 표본 수 |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 기존 CPU 선택 | 정지 | 195 | 19.83 | 50.43 | 2.62 | 19.45 | 191 |
| GPU 순회 + 하드웨어 | 정지 | 194 | 19.93 | 50.17 | 2.87 | 19.55 | 190 |
| GPU 순회 + 하이브리드 | 정지 | 187 | 20.85 | 47.95 | 3.05 | 20.33 | 182 |
| 기존 CPU 선택 | 계단 이동 | 204 | 19.93 | 50.17 | 5.08 | 19.60 | 199 |
| GPU 순회 + 하드웨어 | 계단 이동 | 200 | 20.08 | 49.79 | 4.76 | 19.81 | 191 |
| GPU 순회 + 하이브리드 | 계단 이동 | 192 | 21.01 | 47.61 | 4.93 | 20.54 | 183 |

두 실행의 프레임 간격을 합친 뒤 평균 간격의 역수로 FPS를 계산했다. 모든 WebGPU 구간의 P95는 33.34ms 수준이었다. 정지 시 하이브리드 FPS는 순방향 47.90, 역방향 48.00이었다. 이동 중 GPU 순회와 하드웨어 조합은 CPU 제출 시간을 5.08ms에서 4.76ms로 줄였으나 전체 프레임 간격은 소폭 늘었다. WebGL 2는 같은 CPU 선택 경로에서 정지 46.57 → 47.29 FPS, 이동 45.74 → 45.74 FPS였다. WebGL 2는 한 방향으로 측정했다. API마다 GPU 시간 수집 방식과 표본 수가 다르다.

| 하이브리드 GPU 패스 | 정지 ms | 이동 ms |
| --- | ---: | ---: |
| 계층 순회 | 0.025 | 0.025 |
| 경로 분류와 가시성 초기화 | 0.047 | 0.051 |
| 역방향 깊이 결정 | 0.244 | 0.181 |
| 삼각형 소유자 결정 | 0.250 | 0.189 |
| 표면 복원 | 0.346 | 0.327 |

개별 GPU 패스의 측정 구간은 겹칠 수 있으므로 합산하지 않는다. 프레임 GPU 시간은 타임스탬프 구간의 합집합이다. 정지 카메라에서 세 경로 모두 원본 2,223,510개 중 471,784개를 선택했다. 순방향 하이브리드 마지막 보고에서 컴퓨트 래스터는 40,965개를 처리하고 53,505픽셀을 덮었다. 화면의 약 2.6%에 불과하지만 전체 가시성 버퍼를 초기화하고 전체 화면에서 복원 패스를 실행한다. 작은 삼각형을 하드웨어에서 덜 그려 얻은 이득으로 이 비용을 상쇄하지 못했다. 다음 최적화 후보는 가시성이 있는 타일만 복원하는 방식이다.

### 스트리밍과 화면

- 정지 구간에는 초기 상세 요청 32회에서 증가하지 않았다. 하이브리드 상주량은 두 번 모두 40/56페이지였고 순방향 2,834,944바이트, 역방향 2,840,500바이트였다. 한 프레임의 198개 배치에서 총 1,386개 노드 중 360개를 방문했다. 5개 그룹은 예산 때문에 보류됐고 10곳에 상위 페이지를 유지했다.
- 전체 모드에서 56페이지, 2,223,510개가 선택됐다. 캐시를 비운 직후 8페이지와 138,818개가 남았다. 적응형으로 복원한 뒤 선택한 460,695개는 파일 하나를 누락시키자 211,314개가 됐고 복구 뒤 다시 460,695개가 됐다. 접근 경로의 상세도 이력이 초기화되므로 복구 직전과 직후를 비교했다.
- [하드웨어 이미지](gpu-geometry/images/gpu.png)와 [하이브리드 이미지](gpu-geometry/images/hybrid.png)는 같은 시각과 카메라에서 501,477개를 선택했다. 하이브리드는 이 중 31,273개를 컴퓨트에서 그렸다. 2,073,600픽셀 중 하나 이상의 RGB 채널이 달라진 픽셀은 20,702개, 채널당 평균 절대 차이는 0.00354/255, 최대 차이는 3/255였다. 이 비교는 특정 프레임에서 두 래스터 경로가 얼마나 비슷한지 평가한다. 카메라 이동 전체의 팝인이나 절대적인 사실감까지 평가하지 않는다.
- [GPU 테스트 기록](gpu-geometry/hardware.txt)에는 66개 배치, 6프레임의 계층 선택·피드백 대조와 근평면, 가림, 동률, 빈 프레임을 검증한 결과가 있다. 두 테스트 파일의 8건 중 2건이 실기 검사다. [조합 테스트](../../../../../packages/rendering/tests/virtual-resolve.test.ts)는 깊이 보존과 디버그 뷰 전환도 확인한다.

### 원자료와 검증 범위

[순방향](gpu-geometry/forward/) · [역방향](gpu-geometry/reverse/) · [WebGL 2](gpu-geometry/webgl2/) · [픽셀 비교](gpu-geometry/images/comparison.json) · [HUD 화면](gpu-geometry/forward/after.jpg) · [재계산 코드](gpu-geometry/check.mjs)

각 폴더에서 `before`는 기존 빌드, `gpu`는 GPU 순회와 하드웨어 조합, `after`는 새 빌드의 API별 기본값이다. `-profile.json.gz`와 `-walk.json.gz`는 각각 정지·이동 중 HUD가 내려준 프레임별 JSON을 gzip 압축한 파일이다. `node docs/features/graphics/v1/demos/gpu-geometry/check.mjs`로 보관한 원자료의 통계·예산·복구 상태·PNG 차이를 다시 계산할 수 있다.

그래픽 데모 73건, 관련 렌더러 테스트 211건, 두 TypeScript 검사와 배포 빌드가 통과했다. 렌더링 패키지 전체 `tests/*.test.ts`는 660건 중 659건이 통과했다. [animated-gltf.test.ts](../../../../../packages/rendering/tests/animated-gltf.test.ts#L34)는 경고 3개를 기대하지만 정적 로더가 `JOINTS_0`, `WEIGHTS_0` 경고를 포함해 5개를 낸다. 기존 커밋 `0ca3018f`에서도 동일하게 실패했다. 이 작업은 해당 로더나 단언을 수정하지 않았다.

## 공용 엔진에서 합성하기

아래는 기존 장면에 넣을 부분이다. 한 스트림을 유지하고, 문서를 만들 때 선택한 경로를 프레임에도 동일하게 적용한다. [D01 장면 구성](../../../../../examples/rendering/demos/scene.ts)과 [제출부](../../../../../examples/rendering/demos/player.ts)에 실제 호출 순서가 있다.

```ts
const path = device.capabilities.supports.includes('compute') ? 'hybrid' : 'cpu'
const geometry = f.geometry({
  occlusion: true,
  virtual: path !== 'cpu',
  virtualRaster: path === 'hybrid',
})
const stream = createVirtualGeometry(source, { bytes: maxBytes, concurrency: 4 })

// 매 프레임 원본 월드와 각 뷰의 내부 해상도를 전달한다.
const result = stream.resolve(world, views, { path, pixels: 5, bytes: budget })
await view.update({ world: result.world, camera: views[0].camera })
view.render(tick)
stream.feedback([view.inspect()])
```

- [월드 게시](../../../../../packages/rendering/src/virtual/gpu.ts)는 상주 후보를 만들고 원본 인스턴스의 변환·재질을 보존한다. GPU 경로에서 CPU 선택기를 다시 실행하지 않는다. GPU 후보를 받을 수 없는 문서로 제출하면 렌더러가 거절한다. 뷰를 여러 개 쓰면 제출 성공 후 보고서 배열을 한 번에 넘긴다. 요청 우선순위는 뷰별 최댓값, 선택 통계는 첫 유효 뷰 기준이다. 장면 종료 시 `stream.dispose()`로 전송을 정리한다.
- [계층 저장](../../../../../packages/rendering/src/virtual/hierarchy.ts)은 배치마다 선행 순회 순서와 하위 트리 끝 위치, 다음 상주 슬롯을 저장한다. [호스트](../../../../../packages/rendering/src/host/virtual.ts)는 배치·슬롯 대응이나 GPU 버퍼가 바뀔 때만 계층을 다시 올린다. 카메라와 오차 기준은 매 프레임 입력이다.
- [순회 패스](../../../../../packages/rendering/src/features/geometry/hierarchy.ts)는 배치마다 한 GPU 호출에서 투영 오차와 시야를 계산한다. 이전에 세분한 부위에는 15% 여유를 둔다. 자식 묶음이 모두 준비됐을 때만 부모를 대체한다. 현재 프레임의 선택 결과는 GPU에서 카메라와 그림자에 전달한다. 프레임마다 부모 페이지별 최대 요청 오차와 네 개의 헤더 값을 돌려준다. D01에서 240바이트이며 별도 래스터 카운터는 12바이트다.
- 브라우저의 파일 요청·검사·압축 해제·예산 관리·업로드는 [기존 캐시](../../../../../packages/rendering/src/virtual/residency.ts)가 담당한다. 늦게 도착한 피드백은 다음 로딩에만 사용한다. 원본 교체, 캐시 초기화, 경로·예산·오차 변경 전의 응답은 세대 번호로 걸러낸다. 페이지 예산에는 상주·조립·예약 중인 페이로드가 포함된다. 텍스처와 GPU 버퍼, 브라우저와 드라이버 메모리는 별도다.
- [전용 래스터](../../../../../packages/rendering/src/features/geometry/raster.ts)는 화면에 작게 투영된 강체 페이지를 모아 간접 디스패치한다. 경계 구의 가까운 점을 기준으로 반경이 `min(250, 4 × √삼각형수)` 픽셀 이하인 경우만 보낸다. 면적이 작아도 근평면을 가로지르거나 슬롯·삼각형 번호가 16비트 표현을 넘는 경우에는 하드웨어가 그린다. 불투명 단면 표준 재질에 한정하며 변위, 알파 테스트, 양면, 투명, 발광 및 별도 재질 프로그램은 하드웨어 경로에 남긴다.
- 첫 패스가 역방향 깊이 최댓값을 정하고 두 번째 패스가 같은 깊이의 삼각형 중 소유자를 정한다. [표면 복원](../../../../../packages/rendering/src/features/geometry/resolve.ts)은 원근 보정 보간, UV 미분과 밉 선택, 법선·접선·모션을 복원하고 같은 깊이와 G-buffer에 기록한다. 가까운 하드웨어 표면은 그대로 남는다. 이 과정에서 조기 가림용 깊이를 다시 지우지 않도록 회귀 검사를 추가했다.

## 수치 읽기

`VG`의 퍼센트는 스캔 바위의 원본 2,223,510개에 대한 상세도 선택 삼각형 비율이다. 화면 밖 그림자용 기본 메시도 포함한다. `카메라 △`는 가림 판정을 거쳐 카메라로 제출한 일반 메시와 컴퓨트 페이지를 한 번씩 센다. `SW`에는 GPU 컴퓨트가 처리한 삼각형 수와 하드웨어 깊이 비교 전 덮인 픽셀 수를 표시한다. 최종 화면에서 보이는 픽셀 수는 더 작을 수 있다. 페이지 통계와 래스터 통계는 각각 `feedbackFrame`, `rasterFrame`에 해당하는 지연 표본이다.

## 범위와 한계

현재 구현은 정적 강체 페이지에 적용되는 Everlight의 가상화 지오메트리다. 스키닝·형상 변형 메시에는 적용하지 않는다. 계층 메타데이터는 배치마다 전체 트리를 유지하며 상주 후보도 장면 슬롯을 차지한다. 각 배치의 트리 내부는 순차 순회한다. 가시성 버퍼는 내부 픽셀당 8바이트로 1080p에서 약 15.82MiB이며 장치의 저장 버퍼 한도를 확인해야 한다. 2.75MiB 페이지 예산과 별개다. 이 장면만으로 상용 Nanite와 동등한 처리 규모나 성능을 입증할 수 없다.

## 재현 절차

저장소 루트에서 실행한다. 기준본은 CPU 페이지 선택까지 적용된 `0ca3018f`, 비교본은 현재 변경을 적용한 빌드다. 이전 [CPU 스트리밍 도입 비교](virtual-geometry.ko.md)의 수치와는 비교 대상이 다르다.

```sh
npm --prefix packages/rendering run check
node_modules/.bin/tsc --noEmit -p examples/rendering/tsconfig.json
npm run test:graphics
node --import tsx --test --test-concurrency=3 packages/rendering/tests/{virtual-*,gpu-hierarchy,scene-pack,sky-lighting,host,host-parts,geometry,frame-contract,character-geometry,shadow-*,graphics-final-frame-ground,character-shadow-history,group,cloud}.test.ts
(
  cd packages/rendering
  EVERLIGHT_RASTER_GPU=1 EVERLIGHT_HIERARCHY_GPU=1 node --import tsx --test --test-concurrency=1 tests/gpu-hierarchy.test.ts tests/virtual-raster.test.ts
)
```

두 리비전에서 각각 `npm run build:graphics`로 만든 `artifacts/demos`의 내용을 정적 서버의 서로 다른 디렉터리에 둔다. 아래 예시는 같은 로컬 서버에서 `vg-0ca3018f`와 `vgpu1` 디렉터리를 제공할 때다. [측정 스크립트](../../../../../examples/rendering/demos/bench-geometry.mjs)는 저장소의 GPU 잠금을 확보한 뒤 순서대로 실행한다.

```sh
GEOMETRY_BASE=http://127.0.0.1:5199/vg-0ca3018f/rendering/demos/ \
DEMO_BASE=http://127.0.0.1:5199/vgpu1/rendering/demos/ \
DEMO_OUT=artifacts/profile/comparison \
node --import tsx examples/rendering/demos/bench-geometry.mjs 1080
node docs/features/graphics/v1/demos/gpu-geometry/check.mjs artifacts/profile/comparison
```

[실시간 측정](../../../../../examples/rendering/demos/verify-geometry.mjs)은 시작 카메라를 계단 아래에 고정하고 로딩과 초기 컴파일을 제외한다. 프로파일러를 초기화하고 90개 이상의 프레임 간격을 모은 뒤 W로 카메라의 z가 9.3m에서 4.5m 이하가 될 때까지 걷는다. 프로파일러는 최대 120개 간격을 보관한다. 움직임 구간의 마지막 위치와 표본 수는 프레임 간격에 따라 조금씩 달라진다. 전후 두 장면 모두 1280×720 브라우저 뷰포트에서 내부 1920×1080으로 그린다. WebGPU는 CPU → GPU → 하이브리드 순서와 역순을 각각 실행한다. WebGL 2는 CPU 경로의 호환성을 확인한다.

[화면 비교](../../../../../examples/rendering/demos/compare-geometry.mjs)는 별도 실행이다. 1920×1080 뷰포트에서 HUD를 숨기고 시뮬레이션 시간만 1/60초 간격으로 진행한다. 같은 121번째 프레임에서 카메라와 선택 삼각형 수가 같은지 먼저 확인한다. 두 PNG의 RGB 채널 절대 차이와 한 채널이라도 16단계를 넘는 픽셀 비율을 계산한다. 비율 2%는 깊이 손실 같은 큰 회귀를 잡기 위해 정한 검사 기준이다. 이 실행의 프레임 시간은 성능 표본에서 제외한다.
