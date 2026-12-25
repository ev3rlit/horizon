# TA-25 · 환경 제작 파이프라인

[피처 목록](README.md) / Technical Art Pipeline

원자료를 수정하면 영향을 받는 데이터만 다시 만들고, 월드와 변환 기록을 다른 제작자가 재현할 수 있어야 한다.

## 현재 구현과 경계

[표고 준비](../../../examples/studio/scripts/relief.mjs), [표면 가공](../../../examples/studio/scripts/surfaces.mjs), [스키마](../../schemas/world.schema.json)와 [생성 키](../../../packages/engine/src/compile.ts)가 출발점이다. 아래의 외부 도구는 대안이며 필수 설치 목록은 [의존성 문서](../../guides/architecture/dependencies.ko.md)에 따른다.

[마스크 내보내기](../../../examples/studio/scripts/bake-masks.mjs)는 한 영역을 선형 16비트 PNG 7장으로 저장한다. [제작 실습](analysis-guide.ko.md)에 좌표·단위·양자화 오차와 방향 코드를 복원하는 방법을 적었다. `--tiles=3`은 전체 유역을 먼저 계산하고 이웃 1셀을 포함해 3×3으로 자른다. 따로 구운 유역 간의 유입 복구와 마스크 재가져오기는 지원하지 않는다.

## 입력과 출력

원본 식별자와 사용 조건, 해시, 도구 버전, 좌표·색공간, 변환 설정과 시드를 받는다. 출력은 가공물, 설정, 검증 결과와 재빌드에 필요한 의존 관계다. 원본과 수동 보정층의 소유권을 구분한다.

## 기술 키워드

### 제작 도구

지형·메시·재질·스캔·공간 정보 도구의 입출력 단위를 합의한다. 도구 교체 시 기준 지형과 색표를 다시 처리한다.

`Houdini` · `Houdini HeightField` · `Houdini Digital Assets (HDA)` · `Houdini Engine` · `Gaea` · `World Machine` · `World Creator` · `Blender` · `Geometry Nodes` · `ZBrush` · `Substance 3D Designer` · `Substance 3D Sampler` · `RealityCapture / RealityScan` · `Metashape` · `QGIS` · `GDAL`

### 제작과 가공

재생성 가능한 노드와 아티스트 원본을 구분한다. 가공된 데이터의 축 방향, 크기, 빈 영역과 오류를 검사한다.

`Procedural Authoring` · `Non-destructive Workflow` · `Data-driven Authoring` · `Node-based Generation` · `Parameterized Assets` · `Asset Baking` · `Terrain Baking` · `Mask Baking` · `Automated LOD Generation` · `Automated HLOD Generation` · `Asset Validation` · `Material Validation` · `Shader Variant Management`

### 의존성과 교환 형식

변환 설정 변경이 영향을 주는 출력만 새로 만든다. 지원 형식과 후보 형식을 구분한다.

`Dependency Graph` · `Incremental Build` · `Content-addressable Cache` · `Deterministic Generation` · `USD` · `MaterialX` · `OpenEXR` · `KTX2`

## 수용 기준

1. 같은 원본과 설정을 두 번 처리해 출력 해시 또는 허용 오차를 기록한다. 색만 수정했을 때 지형·식생 키가 유지되는지 검사한다.
2. `npm run test:consumer`로 독립 코어에서 예제 월드를 읽는다. 가공물마다 원본 저자와 라이선스를 역추적한다.

관련 피처 · [TA-04 지형 분석과 환경 데이터](04-analysis.ko.md) · [TA-05 실사 데이터 획득](05-acquisition.ko.md) · [TA-21 스트리밍과 리소스 관리](21-streaming.ko.md) · [TA-26 렌더링 검증](26-validation.ko.md)
