# 범위 확장 분석 · 관절에서 움직이는 세계까지

[통합 설계](contract.ko.md) · [이전 분석](../character-animation/analysis.ko.md) · [기존 함수와 후보의 차이](catalog.ko.md) · [추가할 영역](extensions.ko.md) · [연구 근거](#sources)

**이전 설계가 직접 다루는 질문은 “이 자세에서 이 점은 어디 있는가”였다.** 다음 과제는 “무엇을 움직이고, 여러 목표가 충돌하면 무엇을 유지하며, 그 동작을 다음 체형과 다음 환경에서 다시 쓸 수 있는가”다. 이 질문은 관절이 없는 천이나 성장하는 가지에도 적용된다.

## 원자료와의 대조

이름으로 바로 찾으려면 [기술과 대표 함수의 대응표](trace.ko.md)를 연다. 원래 우선순위와 새 인수 시험도 함께 찾을 수 있다.

A는 사용자가 제공한 669행의 3D 캐릭터·생명체 기술 도메인 문서다. B는 1,317행의 함수 후보 문서다. 행 번호는 첫 줄부터 센다. 두 문서에서 ‘현행’이라고 부른 내용에는 제안 API가 섞여 있다. 아래에서 **현재**는 저장소 소스로 확인한 범위, 나머지는 확장 설계다.

| A의 절 | 빠뜨리기 쉬운 요구 | 이 설계에서 찾을 곳 |
| --- | --- | --- |
| 1 전체 | 18개 도메인의 제작·제어·표시·최적화 연결 | [패키지 관계](packages.ko.md)와 [실행 흐름](semantics.ko.md) |
| 2 Skeleton | 부모·뼈·기준과 바인드·로컬과 누적·제한·가상 관절·역할·사슬·마스크·소켓·대응 | [1~4](api-01.ko.md), [5~6](api-02.ko.md#d05), [15](api-03.ko.md#d15) |
| 3 Rigging | 제어와 해결 분리, FK·IK·전신·스플라인·pole·aim·부모·방향·거리·공간 전환·구동 키·비틀림·보정 | [7~10](api-02.ko.md#d07), [공유 관절](semantics.ko.md#solve) |
| 4 Animation | 보간·반복·역재생·혼합 공간·레이어·가산·마스크·동기화·관성 전환·루트·워핑·리타기팅·사건·압축 | [11~16](api-03.ko.md), [표식 소유자](semantics.ko.md#motion) |
| 5 Skinning | 손으로 칠하기·자동 생성·평활화·전이·가지치기·정규화·LBS·DQS·혼합·보정·GPU | [17~18](api-04.ko.md#d17), [가중치와 공간](semantics.ko.md#shape) |
| 6 Deformation | 기하·표면·형태·공간·골격·근육과 힘줄 및 지방·물리·장 기반 변형 | [19~21](api-04.ko.md#d19), [형상 편집과 표본](extensions.ko.md#model) |
| 7 Secondary | 스프링 골격·Verlet·PBD·XPBD·천·머리카락·연조직 흔들림·바람·충돌 | [29~31](api-07.ko.md), [34](api-08.ko.md#d34), [상태](semantics.ko.md#state) |
| 8 Procedural | 발 위치·고정·지형 적응·예측·경로 추종·위상·노이즈·접촉 계획과 외부 반응 | [22~24](api-05.ko.md), [25~27](api-06.ko.md), [거미](demos.ko.md#spider) |
| 9 Physical | 물리 골격·능동 추종·모터·충격·회복·일어서기·근육 구동과 독립 월드 | [32](api-07.ko.md#d32), [학습과 제어](extensions.ko.md#policy) |
| 10 Facial | FACS 기반 행동 단위·블렌드 셰이프·비짐·립싱크·눈·턱·감정·조합 보정과 얼굴 간 전달 | [33](api-08.ko.md#d33), [얼굴](semantics.ko.md#face) |
| 11 Synthesis | 자세 검색·전이 그래프·모션 필드·워핑·이어 붙이기·생성·신경망·학습 제어 | [28](api-06.ko.md#d28), [의도와 합성](extensions.ko.md#synthesis) |
| 12 Solver | 해석적 해·CCD·FABRIK·야코비안·최소제곱·PBD·XPBD·반복 종료와 관찰 | [10](api-02.ko.md#d10), [비교와 판정](semantics.ko.md#solve) |
| 13 통합 | 필요한 출력만 선택하고 물리와 IK의 피드백 범위를 한정한다. | [실행](semantics.ko.md#state) |
| 14 참고 시스템 | 7개 도구의 실제 설계와 적용 한계 | [원자료 비교](#sources) |
| 15 우선순위 | A의 P0~P3와 B의 P0~P4 통합 | [의존 순서](verification.ko.md#phases) |
| 16 재사용 | 골격·자세·모션·제약·변형·장과 해결기의 일곱 축 | [합성 규칙](contract.ko.md#composition) |

B I~IX의 모든 표는 [행 번호가 붙은 함수 사전](catalog.ko.md)에 있다. B X의 네 계층은 공통 엔진 → 기본 값과 연산 → 도메인 조립 → 작품별 동작으로 읽는다. B XI의 나무·거미·인간은 [D1~D3](demos.ko.md)의 입력과 판정으로 바꿨다. XII의 우선순위와 XIII의 `rig.footPlant` 예는 각각 [단계별 인수](verification.ko.md)와 [조립 예](contract.ko.md#foot)에 반영했다.

### B X의 재사용 관계를 검증하는 방법

●는 예시의 핵심, ○는 보조, –는 그 예에서 보통 불필요한 값이다. **패키지 의존 표로 그대로 옮기면 안 된다.** 예를 들어 바람 없는 천에는 장이 없어도 된다. 실제로는 선언이 읽는 값과 제공자가 필요하다.

| 예시 | Pose | Constraint | Field | Signal | Solver | Geometry | Weight |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Rigging | ● | ● | – | ○ | ● | – | ○ |
| Skinning | ● | – | – | – | – | ● | ● |
| Morph | ○ | – | ○ | ○ | – | ● | ● |
| Locomotion | ● | ● | ○ | ● | ● | ○ | ○ |
| Facial | ● | ○ | – | ● | ○ | ● | ● |
| Cloth | ○ | ● | ● | ○ | ● | ● | ○ |
| Hair | ○ | ● | ● | ○ | ● | ● | ○ |
| Muscle | ● | ● | ○ | ○ | ● | ● | ● |
| Ragdoll | ● | ● | ○ | ○ | ● | ○ | ○ |
| Modeling | – | ○ | ● | ○ | ○ | ● | ● |
| VFX | – | ○ | ● | ● | ○ | ○ | ○ |

같은 원시 연산을 다른 대상에 쓰는 검사도 둔다. 호흡은 파형으로 흉부와 모프를 함께 움직이고, 반동은 사건 시각에서 시작한 곡선을 자세 변화로 바꾼다. 가닥과 천은 서로 다른 기하에 같은 길이 조건을 선언한다. 표정과 근육은 관절·장·모프의 서로 다른 조합이다. 나무와 입자는 같은 바람을 읽고, 로봇과 보행 생물은 같은 도달 조건을 다른 구동기에 전달한다. 모션 검색은 특징 추출과 집합 순위를 분리한다. 두 재료의 값이 같아도 단위·의미가 다르면 변환을 요구한다.

## 현행 엔진에서 재사용하는 지점

2026-12-27, 기준 HEAD `7a650d61`과 당시 작업 트리에서 CLI의 가이드·공개 목록을 확인하고 소스와 시험을 대조했다. API 색인은 빌드 시점의 정보다. 작업 트리와 다를 때 소스와 실제 시험을 우선한다.

```sh
node --import tsx packages/cli/src/main.ts find guide 관절
node --import tsx packages/cli/src/main.ts get api
node --import tsx packages/cli/src/main.ts get api --module composition
node --import tsx packages/cli/src/main.ts get api --module animation
node --import tsx packages/cli/src/main.ts describe api compileRig,compileQuery,defineFeature,twoBone,readSurface
node --import tsx packages/cli/src/main.ts get example --module @everlight/rendering/features
```

| 확인한 경계 | 채택한 방법과 교정 |
| --- | --- |
| [전개](../../../packages/engine/src/composition/library.ts)·[목록 조립](../../../packages/engine/src/composition/dsl.ts#L54)·[함수 연결](../../../packages/engine/src/result.ts#L112) | `compose`는 목록을 펼친다. 순서·해결·병렬 실행 의미를 부여하지 않는다. 현재 `pipe`의 타입 오버로드는 한 번에 변환 다섯 개까지다. 긴 예시는 중간 결과와 이름 붙인 조각으로 나눈다. |
| [Collection](../../../packages/engine/src/operation/collection.ts#L174)·[수식 세션](../../../packages/engine/src/operation/session.ts) | 스칼라 키 집합, 필터·그룹·합·정렬로 마스크와 검색 기준을 만든다. 구조화한 경로를 임의 문자열로 합치지 않는다. 행 수식의 map과 작성 단계의 관절 조각 생성을 구분한다. 가중치 합이 맞아도 중복은 별도로 검사한다. |
| [강체 계산](../../../packages/engine/src/animation/rigid.ts)·[리그](../../../packages/engine/src/animation/rig.ts)·[제약](../../../packages/engine/src/animation/constraints.ts) | 같은 강체 사슬의 FK와 두 마디 해를 재사용한다. 내부 배열 함수에 새 공개 이름을 모두 붙이지 않는다. 전단·비균일 배율과 전신의 공유 자유도는 [이전 반례](../character-animation/rig-analysis.ko.md)에서 구별한다. |
| [신호](../../../packages/engine/src/signals/index.ts)·[필드](../../../packages/engine/src/field/index.ts)·[단위 목록](../../../packages/engine/src/units/catalog.ts) | 기존 XZ 표본과 m/s·rad·kg·N 등을 사용한다. 3D 벡터장, N·m·N·s·kg·m²·Pa와 제약별 유연도는 차원이 있는 추가 자료가 필요하다. 모르는 단위를 ratio로 바꾸지 않는다. |
| [형상](../../../packages/engine/src/modeling/mesh.ts)·[가져오기](../../../packages/rendering/src/scene/gltf.ts) | [동일한 베이크, 다른 원본의 반례](../character-animation/modeling-analysis.ko.md) 때문에 위상 전이와 손실은 원본에서 기록한다. 정적 로더의 생략 진단을 동적 지원 근거로 삼지 않는다. |
| [이동](../../../packages/engine/src/physics/index.ts#L149)·[실행](../../../packages/engine/src/execution/types.ts)·[월드](../../../packages/engine/src/worlds/execution.ts) | XZ 이동 검사를 유지한다. 관성·회전·동적 접촉을 갖는 물리 골격에는 별도 상태가 필요하다. `same`·`before`·`hold`·`windowOf`, 후보 확정과 폐기, 세대 검사를 공유한다. |
| [표시 그룹](../../../packages/rendering/src/integration/group.ts)·[관측](../../../packages/engine/src/inspection/index.ts) | 한 번 쉬었던 뷰의 [이전 표면 반례](../character-animation/rendering-analysis.ko.md)를 유지한다. 해결 잔차와 뷰 이력·CPU 시간·장치 시간은 다른 항목으로 조회한다. |

<a id="sources"></a>

## 외부 기술에서 가져올 판단 기준

아래 첫 열은 원 제작사 문서와 원 논문에서 확인한 비교점이다. 오른쪽은 Everlight에 적용할 설계 판단이다. 기능 이름이나 화면이 같다고 같은 결과가 보장되지는 않는다.

| 자료와 관찰 | 설계에 반영한 것 |
| --- | --- |
| Houdini의 관절 계층과 리그 계산 그래프는 각각 편집할 수 있는 자료다. [KineFX](https://www.sidefx.com/docs/houdini/character/kinefx/skeletons.html) · [APEX](https://www.sidefx.com/docs/houdini/character/kinefx/apexgraphbasics.html) | 관절의 안정 키와 평가 행을 분리한다. 리그를 조립한 뒤 제어 입력과 요청이 들어오면 평가한다. |
| 천·머리카락·연체에서 명시적 제약을 구성한다. [Vellum](https://www.sidefx.com/docs/houdini/nodes/sop/vellumconstraints.html) · [Chaos Cloth](https://dev.epicgames.com/documentation/en-us/unreal-engine/panel-cloth-editor-overview) | 제작 패널·가이드, 시뮬레이션 점, 표시 정점의 대응을 분리하고 봉제·고정·굽힘을 공유한다. |
| Unreal의 전신 IK에는 복수 목표와 관절 설정이 있고 워핑에는 대상이 있다. [Control Rig](https://dev.epicgames.com/documentation/unreal-engine/control-rig-full-body-ik-in-unreal-engine) · [IK Rig](https://dev.epicgames.com/documentation/unreal-engine/ik-rig-solvers-in-unreal-engine) · [Motion Warping](https://dev.epicgames.com/documentation/unreal-engine/motion-warping-in-unreal-engine) | 공유 골반을 한 문제로 풀고, 좌석 보정은 충돌 전에 요청으로 합친다. |
| 애니메이션 그래프에서 후보 선택과 자세 처리를 연결할 수 있다. [Animation Blueprint](https://dev.epicgames.com/documentation/unreal-engine/animation-blueprint-nodes-in-unreal-engine) · [Pose Search 예제](https://dev.epicgames.com/documentation/unreal-engine/game-animation-sample-project-in-unreal-engine) | 후보의 시각·비용과 실제 자세 샘플링을 분리한다. 지연이나 다른 검색기의 영향을 비교할 수 있게 한다. |
| 학습 자료를 쓰는 변형과 물리 동작 정책의 목적은 다르다. [ML Deformer](https://dev.epicgames.com/documentation/en-us/unreal-engine/ml-deformer-framework-in-unreal-engine) · [DeepMimic](https://xbpeng.github.io/projects/DeepMimic/index.html) | 표면 델타와 구동기 명령을 다른 포트로 낸다. 실행 중 학습을 기본 동작으로 넣지 않는다. |
| Blender는 상대 형태 키와 형상 노드를 제공한다. [Shape Keys](https://docs.blender.org/manual/en/5.0/animation/shape_keys/introduction.html) · [Geometry Nodes Modifier](https://docs.blender.org/manual/en/5.3/modeling/modifiers/geometry_nodes.html) | Armature·Constraints·Modifier를 가져올 때 기준 형상, 적용 공간과 순서, 베이크 손실을 기록한다. |
| Maya에서 제어 속성이 다른 속성을 구동하고 체형 간 모션을 전달한다. [Driven Key](https://help.autodesk.com/view/MAYAUL/2026/ENU/?guid=GUID-2C048635-CDD2-4CF7-820D-A032204C8CE8) · [HumanIK](https://help.autodesk.com/cloudhelp/2026/ENU/Maya-CharacterAnimation/files/GUID-EDBDA3DB-4715-40EF-9ADF-412F78BFF98E.htm) | 시간 이외의 축으로도 곡선을 평가한다. 역할·기준축·접촉의 전이 품질과 Deformer 손실을 보고한다. |
| Unity의 재생 그래프와 리그 레이어는 애니메이터 연결과 활성 순서를 다룬다. [Playables·Animator](https://docs.unity3d.com/ja/current/ScriptReference/Playables.AnimationPlayableUtilities.PlayAnimatorController.html) · [RigLayer](https://docs.unity3d.com/ja/Packages/com.unity.animation.rigging%401.2/api/UnityEngine.Animations.Rigging.RigLayer.html) | Mecanim 같은 상태 전환, 구동 시계, 제약 순서를 서로 교체 가능한 입력으로 둔다. |
| NVIDIA Omniverse 기반 Isaac Sim은 관절 명령을 묶어서 전달한다. [Articulation Controller](https://docs.isaacsim.omniverse.nvidia.com/6.0.1/robot_simulation/articulation_controller.html) | 목표와 실제 물리 결과를 분리하고 같은 축에 명령 소유자 하나만 허용한다. |
| Cascadeur는 제작 중 물리 보정안을 제시한다. [AutoPhysics](https://cascadeur.com/help/tools/autophysics) | 원본, 제안한 보정, 채택 후 결과를 따로 비교하고 되돌릴 수 있게 한다. |

[OpenUSD의 골격 자료](https://openusd.org/26.08/api/_usd_skel__schemas.html)와 [glTF 2.0](https://registry.khronos.org/glTF/specs/2.0/glTF-2.0.html#skins)도 비교했다. 골격과 클립의 관절 순서, 메시별 바인딩, 부분 채널을 중립 키로 연결하는 이유다. 형식 전체를 왕복할 수 있다는 의미는 아니다.
