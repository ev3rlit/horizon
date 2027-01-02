# Everlight 가이드

엔진을 이해하고 사용하는 데 필요한 내용을 주제별로 모았습니다. 앞의 여덟 주제는 **엔진의 구조와 사용법**을 다룹니다. 마지막의 [실험과 분석](#실험과-분석)은 특정 시점에 측정한 결과입니다.

## 시작하기

규칙, 테스트와 화면을 갖춘 작은 게임을 처음부터 만들고, 다음에 필요한 기능을 찾는 방법을 설명합니다.

- [새 게임 시작하기](start.ko.md)

## 엔진 구조

한 프레임이 만들어지는 과정, 코어 패키지, 개발 범위와 의존성을 설명합니다.

- [한 월드가 한 프레임이 되기까지](architecture/architecture.ko.md)
- [Everlight Engine Core · v0.2.0](architecture/core.ko.md)
- [여러 CPU 코어로 월드와 Execution 실행하기](architecture/multicore.ko.md)
- [규칙 계획과 엔티티 행의 분리](architecture/entity-rows.ko.md)
- [오류 데이터와 복구 연산](architecture/error-model.ko.md)
- [Everlight Engine의 개발 범위](architecture/scope.ko.md)
- [외부 에셋과 의존성 · v0.2.0](architecture/dependencies.ko.md)

## 게임 언어

게임을 데이터로 선언하고 함수로 합성하는 방법입니다. 처음이라면 여기서 시작하세요.

- [함수 합성으로 게임 만들기](language/composition.ko.md)
- [Game Algebra와 오류 처리](language/algebra.ko.md)
- [게임 시간과 게임 데이터](language/time-and-data.ko.md)
- [서로 다른 주기로 전투와 화면 실행하기](language/execution.ko.md)
- [게임의 서로 다른 신호 연결하기](language/signals.ko.md)
- [단위가 있는 계산](language/units.ko.md)
- [하나의 실행에 충돌, 상태, 화면, 소리 연결하기](language/domains.ko.md)
- [필요한 기능만 선택하는 게임 구성](language/plugins.ko.md)
- [프로젝트에서 쓸 선언 형식 고르기](language/schemas.ko.md)
- [의도에서 검증된 시나리오까지](language/intent.ko.md)

## 게임플레이

능력과 AI, 이동, 네트워크, 저장과 구역 전환을 다룹니다.

- [여러 장치에서 같은 점프 의도 받기](gameplay/semantic-input.ko.md)
- [능력의 조건과 결과 조합하기](gameplay/gameplay.ko.md)
- [관찰한 값으로 행동 고르기](gameplay/ai.ko.md)
- [벽과 기둥 사이에서 이동하기](gameplay/physics.ko.md)
- [권한과 상태 복제](gameplay/network.ko.md)
- [저장 슬롯과 이어 하기](gameplay/persistence.ko.md)
- [플레이어가 이동하는 동안 구역을 바꾸기](gameplay/streaming.ko.md)

## 화면과 소리

애니메이션, 3D 씬, 게임 UI, 입자와 음악을 만듭니다.

- [시간에 따른 값의 변화](presentation/animation.ko.md)
- [Everlight 3D 씬](presentation/scene.ko.md)
- [선언형 3D 모델링](presentation/modeling.ko.md)
- [Procedural Morphing · 단면 변형과 연결, 오류 복구](presentation/morphing.ko.md)
- [화면 노드와 React TSX](presentation/game-ui.ko.md)
- [충격의 순간부터 입자를 재생하기](presentation/vfx.ko.md)
- [게임 신호에 맞춰 음악 전환하기](presentation/audio.ko.md)

## 렌더링

장면을 구성하는 예제와 기능을 찾아 입력을 바꾸고 계획을 검사합니다.

- [절차적 텍스처 IR을 만들고 PBR 채널을 검산하기](rendering/material.ko.md)
- [검은 모래 해안에 체적 구름과 물을 놓고 시간축 렌더링 적용하기](rendering/shore.ko.md)
- [VAST WILDERNESS · 수백만 식생 후보를 배치하고 거리별 피복과 전송 비용 비교하기](rendering/wilderness.ko.md)
- [BASALT REACH · 셰이더 입출력 연결, 슬롯 유지, 이삭과 해안 표현, 이동 중 계측](rendering/basalt.ko.md)
- [한 장면에서 GPU 실시간 경로 추적과 제작 출력을 바꾸기](rendering/tracing.ko.md)
- [같은 카메라에서 직접광과 런타임 하이브리드 조명 비교하기](rendering/hybrid-lighting.ko.md)
- [Virtualized Radiance로 두 창의 밝기와 거울 반사 비교하기](rendering/radiance.ko.md)

## 월드와 촬영

지형을 만들고 구도를 찾아 카메라로 촬영합니다.

- [월드 제작 실습](world/worlds.ko.md)
- [사진에서 걸어 다닐 수 있는 지형으로](world/terrain.ko.md)
- [위치에서 높이와 기온 읽기](world/field.ko.md)
- [아이슬란드 지형 실습](world/fieldkit.ko.md)
- [비구름 아래 이끼밭과 황새풀 습지](world/photo-worlds.ko.md)
- [사진에서 재질색 고르기](world/pigments.ko.md)
- [지형에서 촬영 지점 찾기](world/scouting.ko.md)
- [사진으로 구도 찾기](world/finder.ko.md)
- [사진에서 능선을 따라 카메라 맞추기](world/ridge.ko.md)
- [파노라마에서 촬영 방향 고르기](world/panorama.ko.md)
- [카메라에서 지형까지의 거리 재기](world/sections.ko.md)
- [지표 1.7 m 위를 따라가는 카메라](world/ground.ko.md)
- [움직이는 카메라로 지형의 크기를 읽는 방법](world/motion.ko.md)
- [Krossá의 설산까지 한 번에 날아가기](world/crossing.ko.md)
- [같은 월드를 한 프레임씩 촬영하기](world/sequence.ko.md)

## 검사와 편집 도구

선언을 편집하고 검사하며 여러 조건에서 반복 실행합니다.

- [Live Runtime으로 실행 중인 게임과 열린 문서 편집하기](tools/live-runtime.ko.md)
- [JSON과 YAML 언어 서버](tools/language-server.ko.md)
- [검사 도구를 선언하고 공유하기](tools/inspection.ko.md)
- [여러 입력과 시드로 게임 규칙 검증하기](tools/trials.ko.md)

## 실험과 분석

문제를 재현하고 여러 방법을 비교한 기록입니다. 수치는 문서에 적힌 버전과 장비에서 측정했으므로 현재 엔진에서는 다를 수 있습니다.

### 렌더링

- [설산을 넘을 때 왜 구름에 가로줄이 생길까](studies/rendering/altitude.ko.md)
- [소프트웨어 렌더러에서 고해상도 PNG를 저장할 때](studies/rendering/capture.ko.md)
- [21 km를 한 번에 촬영할 때 삼각형을 어디에 쓸까](studies/rendering/fit-terrain.ko.md)
- [21km 횡단 중 능선의 흔들림 줄이기](studies/rendering/lod.ko.md)
- [자동 재질 관리와 PBR 모델 216개 실측](studies/rendering/material-streaming.ko.md)
- [마터호른에서 나나이트의 이득은 어디서 생기는가](studies/rendering/nanite-matterhorn.ko.md)
- [50km에서 1mm를 보는 방법](studies/rendering/precision.ko.md)
- [호수에는 구름이 있고 하늘에는 없었던 이유](studies/rendering/sky-views.ko.md)
- [고개를 넘어서도 끊어지지 않는 능선](studies/rendering/surround.ko.md)
- [스캔 텍스처 예산과 화질 비교](studies/rendering/texture-budget.ko.md)

### 작품별 기록

- [Brimvík · 해식 협곡](studies/worlds/brimvik.ko.md)
- [마터호른 고갯길 · 암반 재질 자동 전환](studies/worlds/matterhorn-adaptive.ko.md)
- [마터호른 고갯길의 다중 스케일 실사 재질](studies/worlds/matterhorn-materials.ko.md)
- [마터호른 고갯길 · 카메라 이동에 따른 실사 재질 선로딩](studies/worlds/matterhorn-prediction.ko.md)
- [마터호른 고갯길 · 30cm에서 200m까지](studies/worlds/matterhorn-rocks.ko.md)
- [마터호른 · 빙하호의 아침](studies/worlds/matterhorn.ko.md)
- [MERIDIAN · 백색 해안](studies/worlds/meridian.ko.md)
- [Polar Relay · 설원 장면과 빛의 경로](studies/worlds/polar-relay-winter.ko.md)
- [Polar Relay · Everlight R4](studies/worlds/polar-relay.ko.md)
- [Everlight Reference · 작업등 아래의 간접광](studies/worlds/reference.ko.md)
