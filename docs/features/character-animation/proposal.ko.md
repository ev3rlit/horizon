# 캐릭터와 애니메이션 · 스킨을 가진 자산에서 움직이는 표면까지

[피처 목록](../README.md) · [Graphics v1 02](references.ko.md#scene) · [리그와 변형 분석](references.ko.md#scene) · [접지](references.ko.md#contact) · [모션](references.ko.md#history)

**5순위 제안 · 별도 세션에서 개발한다.** 첫 결과는 관절 둘과 한 삼각형으로 확인한다. 자산의 스킨·클립·모프를 가져와 한 번 평가한 자세로 본체와 그림자를 변형하고, 다른 뷰에서도 각자의 직전 자세로 움직임을 구한다. 인물 모델 제작과 Passage 교체는 이후 작업이다.

## 현재 경계

[렌더링 로더](../../../packages/rendering/src/scene/gltf.ts)의 `loadGltf`는 정적 형태를 만들고 스킨·애니메이션·모프를 건너뛴 사유를 `notes`로 남긴다. [Passage의 최소 입력](references.ko.md#passage)으로 메시 1개·배치 1개·생략 진단 3개를 재현했다. 이 호출과 [기존 정적 테스트](../../../packages/rendering/tests/scene-gltf.test.ts)는 유지한다.

엔진의 [애니메이션 연산](../../../packages/engine/src/animation/index.ts)에는 `track`, `clip`, `blendTree`, `playhead`, `compileRig`, `twoBone`, `footIK`가 있다. [`Clip`](../../../packages/engine/src/animation/clip.ts)의 채널은 단위가 있는 스칼라다. [glTF 2.0의 스킨·노드·보간](https://registry.khronos.org/glTF/specs/2.0/glTF-2.0.html)에 필요한 회전과 행렬 의미를 정한 뒤 연결해야 한다. 회전 네 성분의 독립 선형 보간으로 대신하면 반대 부호의 동일 회전 사이에서 길이가 0이 될 수 있다.

## 제안 인터페이스

다음은 모듈 사이에서 주고받을 데이터의 초안이다. 가져오기에서 접근자 범위와 노드 순환을 검사하고, 바이너리 자료는 버전 있는 자산 참조로 보존한다. 표본 시각과 버퍼는 실행 때 공급한다.

```ts
type CharacterSource = Readonly<{
  asset: string
  revision: number
  skin: number
  clips: readonly number[]
  root: number
  rootMotion: 'game' | 'clipIntent'
  cloth: 'off' | 'visual'
}>
type SkinBinding = Readonly<{
  meshNode: number
  paletteToJoint: readonly number[]
  inverseBind: Float32Array             // 관절당 열 우선 float 16개
}>
type PoseSample = Readonly<{
  instance: string
  generation: number
  tick: number
  bindingRevision: number
  matrices: Float32Array
  morph: Float32Array
}>
declare function bindCharacter(source: CharacterSource, parts: DecodedCharacter): Result<SkinBinding>
declare function characterGeometry(options: { path: 'auto' | 'cpu' }): Feature
```

`DecodedCharacter`는 노드 계층·인덱스·정점 속성·모프 델타·클립 채널을 포함한 새 가져오기 결과다. 스킨 번호와 노드 이름을 혼동하지 않는다. 인덱스로 연결하고 이름은 진단에만 쓴다. 조립은 `캐릭터 자산 + 행동에 따른 재생 규칙 + 접촉 목표 → 평가한 자세 → 변형 정보가 있는 기존 인스턴스` 순이다. 규칙 교체와 자산 교체를 각각 검사한다.

| 책임 | 구현 방향과 거절할 경우 |
| --- | --- |
| 관절·모프 가져오기 | `JOINTS_0/WEIGHTS_0`와 `skin.joints` 순서를 보존하고 리그 순서로 명시적으로 대응시킨다. 역바인드 생략은 항등이다. 가중치 합을 정규화하고 총합 0·범위 밖 번호·비유한 수를 거절한다. 추가 영향 집합·지원 밖 보간은 명시적 진단 또는 지원 경로를 선택한다. 조용히 앞 네 개만 남기지 않는다. |
| 클립과 애니메이션 그래프 | 게임 상태와 신호 → 재생 시각 → 보행 속도·선회량으로 블렌드 → 탑승 상태 전환 → 제약. 위치 m, 회전 단위 쿼터니언, 시간 초의 변환 지점을 고정한다. STEP과 LINEAR부터 지원하며 회전은 최단호 보간한다. CUBICSPLINE은 접선과 시간 간격을 보존하는 별도 구현 전에는 거절한다. |
| 모션 워핑·IK | 승차 구간과 좌석 목표를 선언하고 구간 끝까지 남은 루트 오차를 분배한다. `clipIntent`는 이동 요청만 낸다. 충돌을 거쳐 게임이 확정한 변환을 딱 한 번 쓴다. 그 위치에서 양발은 2순위의 지면 판, 양손은 같은 틱의 손잡이 변환을 읽는다. 도달 불가 시 가장 가까운 허용 해와 잔차를 남긴다. |
| 스키닝 | 모프 델타를 먼저 적용한다. 메시 로컬 팔레트는 `inverse(meshWorld) × jointWorld × inverseBind`다. 가중 결과에 메시 변환을 한 번 적용한다. 법선은 변환의 역전치와 정규화, 접선은 재직교화를 검사한다. 특이 행렬을 거절한다. |
| GPU와 대체 경로 | WebGPU에서 역량에 따라 변형 버퍼를 한 번 생성하거나 정점 단계에서 팔레트를 읽는다. WebGL 2는 정점 텍스처·균일 자료 한도를 확인한다. 초과 시 같은 CPU 변형 결과를 올린다. 보수적 경계와 본체·깊이·광원 시점에서 같은 자세를 재사용한다. |
| 시간축과 의복 | 뷰마다 마지막으로 수락한 동일 인스턴스·세대·바인딩 판의 팔레트와 모프를 잡아 둔다. 없으면 모션 0·반응도 1이다. 천은 후속 선택 기능으로 부착점·중력·바람·고정 시간 간격·최대 반복을 선언한다. 꺼도 접지와 게임 위치는 유지한다. |

**독립 기대값**. 메시 변환과 역바인드가 항등이고 정점 (1,0,0)에 X 모프 +0.2를 가중치 0.5로 적용한다. 관절 0은 고정, 1은 Y로 2 m 이동하며 영향은 각각 0.25와 0.75다. 결과는 (1.1,1.5,0)이다. 팔레트와 인덱스를 동시에 뒤집어도 같아야 한다. 메시와 두 관절의 공통 부모를 X로 10 m 옮기면 월드 X는 11.1 m다. 한 뷰가 한 틱을 건너뛰면 두 뷰의 현재 정점은 같고 이전 정점은 달라야 한다.

## 별도 세션의 완료 조건

1. **01 Ultra**에서 최소 입력과 두 순서의 팔레트, 정적 로더의 생략 진단, [기존 리그 시험](../../../tests/composition-rig.test.ts)을 고정한다.
2. **02 Max**에서 접근자·보간 지원표, 시간 단위와 루트 소유자, 새 자산의 버전과 자세 보유 한도를 결정한다. 같은 선언을 저장하고 다시 열어 관절 대응표가 같아야 한다.
3. **03 Ultra**에서 가져오기 → CPU 참조 → 두 렌더 계획 → 본체·모션·그림자를 잇는다. 잘못된 관절·특이 변환·이전 세대·제출 거절을 주입한다. 현재 자세의 오염과 중복 이동은 0건이다. 워핑·IK와 시각용 천은 이 기준 위에 각각 켜고 끈다.
4. **04 Persistent**에서 [공통 실기 제한](references.ko.md#measure)을 먼저 지킨다. API별 같은 2관절, 64관절 입력을 각 60 Hz 240프레임, 1뷰·2뷰로 CPU 경로 3회씩 측정한다. p95와 업로드량의 범위를 기록하면 기준 측정을 끝낸다. 후보는 최대 2개, 각 3회다. 정점 최대 오차 0.1 mm 이내, 고정 접지 1 mm 이내, 그림자 누락·이력 혼선 0건, 64관절 2뷰에서 기준보다 업로드량이 줄고 시간 p95 중앙값이 기준 3회 최댓값 이하여야 채택한다. 성공하면 종료한다. 한도 도달·실기 중단·결측 시 **미완료**로 마지막 입력·비용·미달 조건·재개 요건을 남긴다.
5. **05 Ultra**에서 독립 행렬 계산과 두 뷰의 수락 순번, 저장 후 복원한 재생 위치와 정적 로더 회귀를 대조한다.

개발은 캐릭터 가져오기·자세·변형 모듈과 전용 시험에서 시작한다. 1순위의 공통 패킹과 3순위의 이력 의미를 바꾸지 않는다. 2순위가 준비되기 전에는 고정 경사면과 손잡이 좌표를 쓴다.
