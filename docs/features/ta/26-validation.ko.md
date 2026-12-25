# TA-26 · 렌더링 검증

[피처 목록](README.md) / Rendering Validation

정지 화면의 차이, 움직일 때만 생기는 결함, 실행 비용을 분리해서 보고한다. 같은 입력을 다른 사람이 다시 실행할 수 있어야 한다.

## 현재 구현과 경계

[실험 기록](../../records/terrain-verification.ko.md), [원시 표본](../../measurements), [캡처](../../guides/studies/rendering/capture.ko.md)와 [성능 요약](../../../examples/studio/scripts/profile-summary.mjs)이 있다. 과거 기록은 해당 빌드와 장치에 한정한다. 패스 트레이싱과 모든 진단 뷰가 현재 제공되는 것은 아니다.

[지형 분석 실습](analysis-guide.ko.md)에는 [Studio와 마스크 대조](../../measurements/ta/analysis-map.json) 및 [CPU 측정값](../../measurements/ta/analysis-cpu.json)이 있다. 지도에 표시된 숫자, 하류 방향 코드, 픽셀 변화, 지형 조회 횟수를 각각 확인한다.

[사막·산맥 검증](landscape-guide.ko.md)은 [프레임별 기록](../../measurements/ta/landscape/samples.json.gz)과 [요약](../../measurements/ta/landscape/results.json)을 보관한다. `npm --prefix examples/studio run report:landscape`는 원본 PNG와 표본의 SHA-256을 대조하고 분위수를 다시 계산한 다음 오프라인 비교 화면을 만든다.

[고산 초지 실험](../../../examples/studio/tests/alpine.mjs)의 원시 프레임 간격을 [별도 검사](../../../examples/studio/tests/alpine-records.test.mjs)로 다시 집계한다. 이미지 저장은 별도 실행으로 분리하고 [오프라인 비교기](../../../examples/studio/scripts/alpine-report.mjs)에 시점과 조건을 연결한다. [초지 실험과 측정값](alpine-guide.ko.md)에서 범위와 한계를 확인한다.

## 입력과 출력

월드·시드·카메라·시간·해상도·백엔드·장치·워밍업·캐시 상태를 고정한다. 변경점 하나만 바꿔 A/B 렌더, 관심 영역 차이, 원시 프레임 시간과 요약을 저장한다. 사진과 실제 구도가 다를 때는 직접 픽셀 점수를 품질 판정에 쓰지 않는다.

## 기술 키워드

### 시각적 검증

기준 렌더와 카메라·조명을 일치시킨다. 휘도, 색상, 공간 주파수와 시간 변동을 구분해 확인한다.

`Path-traced Reference Rendering` · `Ground Truth Rendering` · `Reference Photography Matching` · `Camera Matching` · `Lighting Matching` · `A/B Comparison` · `Image Difference` · `False Color Visualization` · `Luminance Analysis` · `Histogram Analysis` · `Spatial Frequency Analysis` · `SSIM` · `FLIP` · `Temporal Flicker Analysis` · `Visual Regression Testing`

### 디버그 뷰

재질, 조명, 기하, 상주 상태와 움직임 중 어디서 오차가 생기는지 분리한다.

`Albedo Only` · `Lighting Only` · `Direct Lighting Only` · `Indirect Lighting Only` · `Specular Only` · `Roughness View` · `World Normal View` · `Depth View` · `Wireframe` · `Texel Density` · `Material Complexity` · `Shader Complexity` · `Overdraw` · `LOD Visualization` · `Streaming Residency` · `Terrain Mask Visualization` · `Motion Vector Visualization`

### 성능 검증

CPU 제출, GPU 처리와 표시 간격을 별도로 기록한다. 수집할 수 없는 항목은 미측정으로 표기한다.

`GPU Timestamp Queries` · `GPU Frame Capture` · `CPU Profiling` · `GPU Profiling` · `Frame Time Distribution` · `p50 / p95 / p99` · `1% Low / 0.1% Low` · `Frame Pacing` · `GPU Occupancy` · `Memory Bandwidth` · `VRAM Residency` · `Cache Hit Rate` · `Pipeline Statistics` · `Shader Instruction Count` · `Texture Fetch Count` · `Triangle Throughput` · `Fill Rate` · `RenderDoc` · `NVIDIA Nsight Graphics` · `PIX` · `Radeon GPU Profiler` · `Xcode Metal Frame Capture` · `Metal System Trace`

## 판단 기준

저장소의 [첫 실기 목표](../../guides/architecture/scope.ko.md)는 Apple Silicon 내부 1920×800에서 33.3ms다. 비교할 때 출력 크기, 전원 조건, 샘플 수와 제외 구간을 함께 적는다. 이전 빌드 결과, 소프트웨어 렌더 또는 별도의 분석 도구 처리 시간으로 목표 달성을 판정하지 않는다.

## 수용 기준

1. `npm run check`, `npm test`, `npm run build`에서 실패를 먼저 분리한다. 화면을 바꾸면 해당 장면에서 별도 렌더 검증을 수행한다.
2. 광역 전망, 밀집 초지, 지면 근접, 먼 산, 급회전, 최초 진입, 재방문, 장시간 정지와 연속 이동을 서로 다른 구간으로 기록한다.
3. 평균 FPS, 프레임 시간 백분위, 초기 로드·스트리밍·캐시, CPU/GPU·패스별 시간, 메모리·VRAM을 가능한 범위에서 남긴다. 오프라인 출력 재생률과 실시간 속도를 구분한다.

관련 피처 · [TA-04 지형 분석과 환경 데이터](04-analysis.ko.md) · [TA-19 초대형 월드 렌더링](19-large-world.ko.md) · [TA-20 GPU 중심 렌더링](20-gpu.ko.md) · [TA-21 스트리밍과 리소스 관리](21-streaming.ko.md) · [TA-22 움직이는 화면의 안정성](22-temporal.ko.md) · [TA-23 시네마틱 카메라와 색채](23-camera.ko.md) · [TA-29 TA 아키텍처와 개발 순서](29-architecture.ko.md)
