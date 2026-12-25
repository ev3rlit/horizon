# TA-24 · 환경 구도와 공간 연출

[피처 목록](README.md) / Environmental Composition

스스로 걷다가 다음 풍경을 발견하고 뒤돌아보며 이동 거리를 실감하도록 동선과 지형을 배치한다.

## 현재 구현과 경계

[전망 탐색](../../guides/world/scouting.ko.md), [지형 단면](../../guides/world/sections.ko.md), [능선 맞추기](../../guides/world/ridge.ko.md)와 [시차 관찰](../../guides/world/motion.ko.md)을 활용한다. 자동으로 계산한 가시성은 구도 선택의 근거 중 하나다. 나미브의 `crest` → `lee` → `pan` → `clay`에서 거리에 따른 표면을 보고 산맥의 `pass`와 `moss`에서 좁은 사면과 탁 트인 저지대를 대조한다.

## 입력과 출력

경로와 눈높이, 시야각, 후보 봉우리와 전경 장애물에서 시간별 가시 구간과 가려진 지점을 얻는다. 목적지를 처음 본 위치, 다시 보이는 위치와 돌아보는 위치를 서로 다른 북마크로 저장한다.

## 기술 키워드

### 구도와 깊이

전경의 프레임, 중경의 길과 원경의 기준물을 구분한다. 넓게 비워 둔 영역과 명암의 무게도 기록한다.

`Environmental Composition` · `Landscape Composition` · `Macro Composition` · `Visual Hierarchy` · `Shape Language` · `Silhouette Design` · `Visual Weight` · `Focal Point` · `Leading Lines` · `Negative Space` · `Foreground Framing` · `Foreground / Midground / Background` · `Depth Layering` · `Atmospheric Perspective` · `Scale Cues` · `Relative Scale` · `Parallax`

### 이동과 발견

여러 관찰점의 가시권을 분석한다. 계곡의 좁은 입구를 통과할 때 가려진 산이 드러나는 순간과 우회로의 구도를 함께 본다.

`Landmark Design` · `Sightline Analysis` · `Viewshed Analysis` · `Occlusion and Reveal` · `Compression and Release` · `Vista Design` · `Visual Rhythm` · `Contrast Hierarchy` · `Environmental Storytelling` · `Traversal-driven Composition` · `Camera Path Analysis` · `Cognitive Mapping`

## 수용 기준

1. [눈높이 경로](../../guides/world/ground.ko.md)에서 주봉이 처음 보이는 지점과 완전히 드러나는 지점의 거리, 투영 높이와 가시 구간을 기록한다.
2. 정방향·역방향·측면 우회에서 실제 눈높이로 이동하며 랜드마크의 재발견 여부를 확인한다. 카메라 경로와 자유 이동 결과를 모두 남긴다.

관련 피처 · [TA-01 대규모 지형 생성](01-terrain.ko.md) · [TA-03 산맥과 암석 형성](03-mountains.ko.md) · [TA-19 초대형 월드 렌더링](19-large-world.ko.md) · [TA-23 시네마틱 카메라와 색채](23-camera.ko.md) · [TA-26 렌더링 검증](26-validation.ko.md)
