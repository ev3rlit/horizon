# TA-21 · 스트리밍과 리소스 관리

[피처 목록](README.md) / Streaming & Memory

월드를 바꾸거나 같은 지점으로 돌아올 때 불필요한 생성을 피하고, 준비 실패 시 마지막 정상 화면을 유지한다.

## 현재 구현과 경계

[생성 키](../../../packages/engine/src/compile.ts), [워커](../../../src/host/generator.worker.ts)와 [런타임](../../../packages/engine/src/runtime.ts)이 바뀐 부분을 준비하고 시험 렌더 후 교체한다. 전체 지형의 연속 타일 스트리밍과 희소 텍스처 상주 관리는 후속 과제다.

고산 지표는 [타일 창](../../../src/three/tile-window.ts) 주위와 이전 방문지의 CPU 배열을 재사용한다. 기준 표고는 처음에 읽고 카메라에 가까운 둔덕과 잎의 묶음을 바꾼다. [재방문 실험](../../../examples/studio/tests/alpine-recall.mjs)은 저장 비용과 제출 지연을 분리한다. [초지 실험과 측정값](alpine-guide.ko.md)에서 범위와 한계를 확인한다.

## 입력과 출력

월드 입력과 원본 버전, 구역별 요청 우선순위와 메모리 한도에서 준비·사용·폐기할 데이터를 정한다. 활성 버퍼의 소유권을 보존하고 늦게 끝난 옛 요청이 새 결과를 덮지 않게 한다.

## 기술 키워드

### 공간과 수명

처음 진입하는 구역과 재방문하는 구역의 로드·디코딩·업로드를 나눈다. 사용 중인 자원은 퇴출 대상에서 제외한다.

`World Partition` · `Spatial Partitioning` · `Tile-based Streaming` · `Asynchronous Loading` · `Predictive Streaming` · `Prefetching` · `Streaming Budget` · `Residency Management`

### 텍스처와 기하

압축 형식별 화질, 밉 상주량과 장치 지원을 기록한다. 디스크 크기와 실제 GPU 상주량을 구분한다.

`Virtual Texturing` · `Sparse Virtual Textures` · `Texture Streaming` · `Mip Streaming` · `Geometry Streaming` · `GPU Decompression` · `Texture Compression` · `BC5 / BC7 / ASTC` · `Texture Atlasing` · `Texture Arrays`

### 캐시와 프레임 예산

셰이더 최초 컴파일, 버퍼 할당과 파일 읽기를 별도로 계측한다. 타임아웃과 취소 경로에서도 자원을 정리한다.

`Resource Pooling` · `LRU Cache` · `Disk Cache` · `Shader Precompilation` · `Pipeline State Object Cache` · `Background Processing` · `Frame Budget Scheduling`

## 수용 기준

1. `npm --prefix examples/studio run test:incremental`로 색·식생·지형 편집에 따른 재생성 범위를 구분하고 취소 후 정상 상태를 확인한다.
2. `npm --prefix examples/studio run test:lifetime`과 반복 로드에서 해제되지 않은 자원, 최초·재방문 지연과 최악 프레임을 기록한다.

관련 피처 · [TA-19 초대형 월드 렌더링](19-large-world.ko.md) · [TA-20 GPU 중심 렌더링](20-gpu.ko.md) · [TA-25 환경 제작 파이프라인](25-pipeline.ko.md) · [TA-26 렌더링 검증](26-validation.ko.md)
