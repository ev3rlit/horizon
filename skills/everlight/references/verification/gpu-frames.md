---
id: verification/gpu-frames
kind: verification
parent: verification
title: WebGPU와 WebGL 2의 프레임 비용과 화면 안정성
summary: 같은 장면에서 제출량, GPU 시간, 프레임 간격과 윤곽 떨림을 분리해 원인을 좁힌다.
keywords: [GPU profiling, frame time, performance regression, D21, FPS, GPU, WebGL2, 성능, 프로파일링, 식생, 컬링, LOD, 떨림, 잔상]
related: [verification/rendering, verification/vegetation-regression, verification/camera-path]
guideRefs: [rendering/wilderness#measurement]
exampleRefs: [vast-wilderness]
tests: [packages/rendering/tests/submission-timing.test.ts, packages/rendering/tests/host.test.ts, examples/rendering/meadow/optics.test.ts, examples/rendering/meadow/receivers.test.ts]
---

[장면의 계획과 실행](rendering.md)에서 제출 경로를 먼저 확인한다. [D21 초원](../../../../docs/features/graphics/v3/wilderness-persistent.ko.md)은 원본 FHD·4K에서 같은 장면을 두 API로 재생하는 사례다.
이동할 때만 느려지거나 에디터에서 바꾼 값이 남으면 [D22의 고정 구도와 이동 구간 대조](camera-path.md)를 따른다.

### 프레임이 떨어질 때

1. 빌드, 기기, 내부 픽셀 수, 시드, 표현 거리, 바람과 입력 경로를 맞춘다. 같은 GPU에서 두 실행을 겹치지 않는다. 실행 순서를 바꾸며 반복하고 시스템 부하를 함께 기록한다. 실시간 이동은 같은 프레임 번호에서도 위치가 다를 수 있다.
2. [측정기](../../../../examples/rendering/meadow/persistent.mjs)처럼 예열과 캡처를 제외한다. 총 간격 수를 총 경과 초로 나눠 FPS를 구한다. 회차별 평균, 긴 간격의 수와 p95·p99를 함께 밝힌다. `requestAnimationFrame` 타임스탬프로 계산한 간격과 실제 패널 표시 간격은 구분한다.
3. [제출과 응답](../../../../examples/rendering/meadow/profile.ts)을 뷰·제출 번호로 연결한다. GPU 응답 누락과 무효 사유를 남긴다. 응답 수신 지연은 실행 시간과 분리한다. [WebGPU](../../../../packages/rendering/src/device/webgpu/timer.ts)의 겹치는 패스 구간은 합집합으로 센다. [WebGL 2](../../../../packages/rendering/src/device/webgl2/timer.ts)의 전체 경과 질의와 패스별 시계를 같은 척도로 해석하지 않는다.
4. [가림 검사](../../../../examples/rendering/meadow/gaps.ts)가 해당 시점에서 실제로 켜졌는지 확인한다. 후보 수, 선별 비용, 최종 제출량, 한도 초과 시 직접 제출, 깊이 검사 후 남은 픽셀을 구분한다. 원인 판정은 같은 API에서 해당 경로 하나만 바꾸고 화면과 시간 모두 대조한다.

### 식생이 떨리거나 눕는 것처럼 보일 때

- 시계와 렌더링을 유지하고 바람만 끈다. [연속 화면 검사](../../../../examples/rendering/meadow/stability.mjs)로 하늘과 수관 경계의 프레임 간 밝기 변화량 및 공간 대비를 함께 본다. 투영 지터, 피복 표본과 재투영을 확인한다.
- [접근 검사](../../../../examples/rendering/meadow/stems.probe.ts)처럼 같은 뿌리와 끝점의 월드 좌표를 추적한다. 길이가 변하면 성장 입력을, 길이가 고정되면 가림·폭·LOD 교대와 시간축 처리를 조사한다.

[CLI와 브라우저의 후보 대조](../../../../tests/everlight-wilderness-browser.mjs)는 검사 결과를 포함한 색인과 같은 소스로 만든 그래픽스 빌드를 사용한다. D21 전체 테스트에는 `Float16Array`를 기본 지원하는 Node 24를 권장한다. 카메라별 수목·후보·근접 잎 수가 같아도 픽셀과 시간은 별도로 확인한다.

저장된 D21 기록을 브라우저 없이 재계산한다. 새 성능 측정은 이 검산과 구분한다.

```sh
dir=docs/features/graphics/v3/verification/wilderness-persistent
node "$dir/check.mjs"
node "$dir/check-stability.mjs"
node "$dir/check-stems.mjs"
node "$dir/check-views.mjs"
node "$dir/check-flight.mjs"
```
