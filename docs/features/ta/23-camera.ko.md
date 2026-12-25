# TA-23 · 시네마틱 카메라와 색채

[피처 목록](README.md) / Cinematic Camera & Color Science

밝은 하늘에서 어두운 계곡으로 시선을 옮겨도 구도의 중심이 유지되고 그늘과 하이라이트에 질감이 남게 한다.

## 현재 구현과 경계

[카메라 평가](../../../packages/engine/src/time.ts)는 초 단위 경로, 수직 화각과 자유 시점을 지원한다. [런타임](../../../packages/engine/src/runtime.ts)과 [렌더러](../../../src/three/renderer.ts)는 미리보기와 캡처를 연결한다. 아래의 물리 렌즈 및 색 변환은 검토 가능한 선택지다.

[고산 보행](../../../packages/engine/src/walking.ts)은 지표와 수면, 주변 바위의 방향과 크기로 서 있을 높이를 정한다. 바위의 각 삼각형이나 풀잎과 충돌하지는 않는다. 같은 지점을 `T`로 걸은 뒤 `F`로 높이를 바꿔 보며 원경의 군락이 근경의 식생과 이어지는지 확인한다. 고산 Player에서 `M`으로 환경음을 켜면 물길의 방향과 카메라의 회전에 맞춰 좌우 음량이 바뀐다. [촬영과 재현](alpine-guide.ko.md)

## 입력과 출력

눈과 주시점, 화각과 화면비, 시간과 노출을 기록한다. 물리 렌즈를 사용하면 센서 크기와 초점거리의 조합을 명시한다. 선형광 계산과 표시 변환을 한 번씩 수행하고 저장 파일의 색공간을 기록한다.

## 기술 키워드

### 물리 카메라

눈높이에서의 이동 시차와 화각 변화, 촬영 시 흔들림과 관성을 구별한다.

`Physical Camera` · `Sensor Size` · `Focal Length` · `Field of View` · `Perspective Projection` · `Lens Distortion` · `Exposure Value (EV100)` · `Aperture` · `Shutter Speed` · `ISO` · `Depth of Field` · `Circle of Confusion` · `Motion Blur` · `Camera Inertia` · `Camera Damping` · `Camera Height` · `Motion Parallax`

### 색채 과학

색역·작업 공간·표시 변환을 구분한다. 하이라이트와 암부 압축, 적응 속도를 같은 입력 영상에서 비교한다.

`Linear Workflow` · `Scene-referred Rendering` · `HDR Rendering` · `ACES` · `ACEScg` · `AgX` · `Filmic Tone Mapping` · `Color Grading` · `3D LUT` · `White Balance` · `Chromatic Adaptation` · `Gamut Mapping` · `Highlight Roll-off` · `Shadow Toe` · `Histogram-based Exposure` · `Eye Adaptation` · `Local Exposure` · `HDR Output` · `Display Calibration`

## 수용 기준

1. 같은 렌즈와 프레임에서 Studio, Player와 [캡처](../../guides/studies/rendering/capture.ko.md)의 수평선 및 화면 모서리 표적 좌표를 비교한다.
2. 중성 회색·설원·검은 모래를 고정 노출로 비교한다. 시선을 회전했을 때의 밝기 곡선과 클리핑 비율을 남긴다.

관련 피처 · [TA-12 대기와 공간의 깊이](12-atmosphere.ko.md) · [TA-14 자연광과 간접광](14-lighting.ko.md) · [TA-22 움직이는 화면의 안정성](22-temporal.ko.md) · [TA-24 환경 구도와 공간 연출](24-composition.ko.md)
