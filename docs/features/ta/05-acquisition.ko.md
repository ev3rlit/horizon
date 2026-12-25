# TA-05 · 실사 데이터 획득

[피처 목록](README.md) / Photogrammetry & Asset Acquisition

실측 암석과 토양을 실제 크기로 옮기고 태양 방향이 바뀌어도 촬영 당시의 그림자가 남지 않게 한다.

## 현재 구현과 경계

저장소는 [표고 고지](../../../examples/studio/worlds/relief/NOTICE.txt), [툰드라 표면](../../../examples/studio/assets/tundra/sources.json)과 [사막 스캔 원본](../../../examples/studio/assets/desert/sources.json), [참고 사진과 권리](../../references/README.md)를 구분한다. [표면 변환기](../../../examples/studio/scripts/surfaces.mjs)는 이미 확보한 소스를 가공한다. 현장 스캔 복원 전체를 수행하지 않는다.

## 입력과 출력

촬영 세트에 실측 길이, 렌즈, 색표, 광원, 위치와 이용 조건을 연결한다. 작업 결과는 단위가 기록된 메시, 반사색, 기울기·높이·거칠기 맵과 변환 이력이다. 참고 전용 사진은 배포 가능한 표면과 분리한다.

## 기술 키워드

### 현장 획득과 정합

사진의 겹침과 사각지대를 확인하고 기준자를 함께 촬영한다. 광택이 강한 면은 편광별 차이를 비교한다.

`Photogrammetry` · `Structure from Motion (SfM)` · `Multi-View Stereo (MVS)` · `LiDAR Scanning` · `Drone Photogrammetry` · `Cross-polarized Photography` · `Photometric Stereo` · `HDRI Capture` · `Color Calibration` · `Color Checker`

### 광원 분리와 물성 복원

원본과 보정본을 함께 남긴다. 단일 사진의 명암에서 거칠기와 높이가 유일하게 결정된다고 가정하지 않는다.

`De-lighting` · `Shadow Removal` · `Albedo Extraction` · `Reflectance Estimation` · `Roughness Reconstruction` · `Height Reconstruction` · `Texture Reprojection`

### 실시간 에셋 가공

스캔 결손과 겹침을 정리하고 고밀도 원본에서 런타임 메시로 디테일을 옮긴다.

`Scan Cleanup` · `Retopology` · `High-to-Low Baking` · `Seamless Texture Generation` · `Texel Density Normalization` · `Material Scanning`

## 제작 원자료

[DICE의 GDC 발표](https://www.gdcvault.com/play/1023272/Photogrammetry-and-Star-Wars-Battlefront)에서 촬영과 가공 순서를 보고 [코지마 프로덕션 인터뷰](https://www.kojimaproductions.jp/en/Staff-interview-06)에서 암석의 비례와 환경 제작 사례를 확인한다.

## 수용 기준

1. 실측 기준자와 엔진의 길이를 대조한다. 텍셀 밀도와 단위 변환을 변환 기록에서 찾을 수 있어야 한다.
2. 고정 카메라에서 조명을 반 바퀴 돌려 그림자가 중복되는지 확인한다. 원본 주소·저자·이용 조건이 없는 데이터는 배포 목록에서 제외한다.

관련 피처 · [TA-06 물리 기반 재질](06-materials.ko.md) · [TA-08 텍스처 반복 제거](08-anti-tiling.ko.md) · [TA-25 환경 제작 파이프라인](25-pipeline.ko.md)
