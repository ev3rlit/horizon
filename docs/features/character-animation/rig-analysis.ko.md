# 01 Ultra · 관절 자세와 목표 입력의 재사용 범위

[제안서 v2](proposal-v2.ko.md#pose) · [재현 코드](rig.probe.mts) · [현행 사용 가이드](../../guides/presentation/animation.ko.md#두-마디-팔로-움직이는-손잡이-잡기)

**손잡이의 XYZ를 따로 입력해도 현재 두 마디 IK 해법으로 손목을 맞출 수 있다.** [공개 리그](../../../packages/engine/src/animation/rig.ts#L131)가 받는 값은 시간과 선택적인 구동축 하나다. [R7](rig.probe.mts#L160)에서는 그 안의 계산 단계를 직접 연결해서 세 축을 시험했다. 외부 목표를 표현할 때 먼저 확장할 곳은 입력 연결이다.

저장소 루트에서 아래 명령을 실행했다. R1~R6은 현재 공개 진입점의 소스를 불러오며 R7만 두 내부 함수를 직접 사용한다. 총 7건 통과, 실패·건너뜀 0건이다. 수치 대조의 절대오차 허용치는 `10⁻¹⁰`이다. 제안서의 A·B·E·F 중 아래에 적은 경계만 다룬다.

```sh
node --import tsx docs/features/character-animation/rig.probe.mts
```

## 조각에서 자세까지

| 시험 | 확인한 결과 | 설계에 남는 조건 |
| --- | --- | --- |
| [R1 · 조각과 FK](rig.probe.mts#L25) | 자식부터 조립한 팔과 부모부터 조립한 팔을 비교했다. `partial`과 `pipe`로 만든 리그가 직접 호출과 같았다. JSON·YAML 복원 후 0, 0.5, 1, 0.25초에 `compileClip.read → compileSkeleton.read`와 `compileRig.read`가 일치했다. `readInto`가 낸 1 m 손목 위치도 `(cos(πt/2), sin(πt/2), 0)`과 일치했다. 부모 누락, 중복, 순환, 다른 공간을 거절했다. | [부모 우선 계산](../../../packages/engine/src/animation/skeleton.ts#L133)은 변환을 부모 값 위에 누적한다. `JointPose`를 로컬 입력으로 다시 쓰면 부모 변환이 중복된다. 조각을 재정렬할 때 동등성을 비교할 기준은 키별 자세다. |
| [R2 · 스칼라 합성](rig.probe.mts#L54) | 보행 20°, 팔 동작 60°, 변화량 10°에서 `blend(20,60,w) + 10w`는 `w = 0, ½, 1`일 때 20°, 45°, 70°였다. 보행 0.75초에 팔 동작을 끄면 30°다. 같은 `swing`을 읽는 두 관절은 항상 함께 움직였다. | [Operation](../../../packages/engine/src/operation/math.ts)으로 값의 혼합과 가산을 표현할 수 있다. 시험은 도 단위 채널에서 수를 꺼내 같은 단위로 되돌렸다. 입력을 공유한 두 관절 중 하나만 바꾸려면 관절별 로컬 값에 접근하거나 서로 다른 입력을 선언해야 한다. |
| [R3 · 회전의 반례](rig.probe.mts#L90) | 길이 1 m의 팔을 +170°에서 −170°로 섞을 때 중간 손목 X는 +1 m다. 끝을 같은 방향인 +190°로 쓰면 중간 X는 −1 m다. 시간 트랙의 첫 경우도 중간값은 0°다. | [구동축 혼합](../../../packages/engine/src/animation/blend.ts#L40)은 숫자 경로를 따른다. 여러 바퀴 도는 바퀴와 최단호 회전을 구별한다. 전자를 보존하고 후자의 보간 계약을 추가해야 한다. |
| [R4 · 시간 정밀도](rig.probe.mts#L101) | 첫 키 0.25초는 `animation.origin`, 0초 다음에 둔 `Math.fround(1/30)`초는 `animation.precision`이다. 같은 1/30초 값을 조회에 사용하면 33,333 µs의 값이 나온다. | [작성한 키의 정수 µs 검사와 표본 반올림](../../../packages/engine/src/animation/track.ts#L86)을 구별한다. 외부 키 전체를 기존 트랙으로 무조건 바꾸면 시간 정보를 잃는다. |

R1의 제네릭 함수는 `partial(a.rig<typeof limb, typeof motion>, limb)`로 인수를 구체화했다. 이 사례에서 v2의 JavaScript 예처럼 `partial(a.rig, limb)`만 쓰면 TypeScript 7.0.2의 엄격 검사에서 `TS2345`가 발생했다. 실행 선언은 같다.

R2에서 전신 클립의 `step` 채널을 상체 클립에서 빼면 [블렌드 트리 연결](../../../packages/engine/src/animation/tree.ts#L125)이 `animation.channelMissing`을 반환한다. 대신 `clip(full, upper)`로 두 클립을 합치면 [겹치는 `swing`](../../../packages/engine/src/animation/clip.ts#L89)이 `animation.duplicate`를 일으킨다. 상체 동작에서 생략한 성분을 아래 자세에서 이어받는 규칙과 같은 성분의 덮어쓰기 순서가 필요하다. 이 두 실패는 기존 채널 검사를 유지할 이유이기도 하다.

## 손잡이 위치를 어디에서 넣는가

길이가 각각 1 m인 팔에 어깨, 팔꿈치, 손목을 놓고, 팔의 자손에 속하지 않는 별도 루트 관절을 목표로 쓴다. [현재 제약 연결](../../../packages/engine/src/animation/constraints.ts#L98)은 관절 키와 직접 연결된 두 뼈를 검사한다. 없는 목표 `BikeGrip`에는 `animation.joint`, 자기 손목에는 `animation.constraintCycle`이 발생했다.

| 경로 | 입력과 결과 |
| --- | --- |
| [R5 · 골격에 입력](rig.probe.mts#L123) | `compileSkeleton(arm).read({targetX: quantity('m', 1)})`은 가이드 X를 1 m로 옮긴다. 손목 X는 2 m로 남는다. 이 공개 계산은 FK까지만 한다. |
| [R5 · 리그에 입력](rig.probe.mts#L123) | 리그에 `targetX` 채널이 없으면 [연결](../../../packages/engine/src/animation/rig.ts#L175)에서 `animation.missingInput`이다. 0 m와 4 m의 상수 클립을 `blendTree`에 두면 구동축 한 개로 손목을 움직일 수 있다. 목표 1 m에서 손목 X는 1 m, 팔꿈치 Y는 √3/2 m다. 목표 3 m에서 `clamp` 잔차는 1 m다. |
| [R5 · 축 바깥](rig.probe.mts#L139) | 목표 5 m를 요청해도 [블렌드 구간 끝](../../../packages/engine/src/animation/profile.ts#L14)에서 가이드가 4 m에 멈춘다. IK의 잔차는 2 m로 보고된다. 실제 요청과 손목 사이 3 m 중 1 m가 축 선택에서 사라진다. |
| [R7 · 내부 함수 대조](rig.probe.mts#L160) | XYZ에 `slide` 세 개를 연결하고 `(1,0,0)`, `(0,1,1)`, `(5,0,0)`, `(−0.5,0,0.5)`, `(1,0,0)` m를 차례로 입력했다. 매번 손목은 `p × min(1, 2/‖p‖)`와 일치했다. 5 m의 경우 잔차는 3 m다. |

R7은 [`prepareSkeleton`](../../../packages/engine/src/animation/skeleton.ts#L154)의 `sample`로 외부 물리량을 검사하고 `solve`로 FK를 수행한 뒤, 같은 골격 순서와 버퍼에 [`prepareConstraints.apply`](../../../packages/engine/src/animation/constraints.ts#L195)를 호출했다. 클립을 다시 만들지 않고 같은 해법을 재사용했다. [공개 모듈](../../../packages/engine/src/animation/index.ts)은 이 두 내부 함수를 노출하지 않는다. 이 실험은 목표를 이미 몸 공간으로 변환해 둔 경우다. 월드에서 몸으로의 변환, 동시에 확정된 두 입력의 선택, 이동 권한과 접촉 사건 처리는 검증 범위 밖이다.

[R6](rig.probe.mts#L147)에서 `reject` 정책의 3 m 목표는 `animation.unreachable`로 실패했으며 직전 출력은 그대로였다. 같은 계획에서 발급한 두 버퍼는 따로 유지되며 다른 계획에 건네면 `animation.buffer`다. [`readInto`](../../../packages/engine/src/animation/rig.ts#L255)는 내부 계산이 성공한 뒤에만 대상에 복사한다. 이 결과는 순차 호출의 실패 격리를 보장하는 근거다. 같은 계획의 내부 작업 공간에 동시에 쓰거나 표시 중인 버퍼를 덮어써도 된다는 근거는 없다.

## 02에서 판단할 것

1. **구동값과 관절 자세의 경계.** 기존 스칼라 클립과 `drive`를 유지한다. 특정 관절만 덮어쓰거나 기준 자세와의 차를 적용할 때 로컬 자세를 노출할 위치를 정한다. 비가환 회전 두 개의 순서, `q`와 `−q`, 부모가 회전한 뒤의 자식 위치로 검증한다. 현재 [관절 변환](../../../packages/engine/src/animation/joint.ts#L61)은 위치와 회전만 담는다. 배율과 전단이 있는 FK에는 별도 표현 결정이 필요하다.
2. **입력의 출처.** 채널·외부 입력 중 각 구동값의 소유자를 고정하고 중복과 누락을 진단한다. 목표 위치, 좌표 변환과 해당 틱의 증거를 함께 고정한다. 가이드에 넣기 전의 원래 목표와 해결 잔차를 모두 추적한다. [발 접지](../../../packages/engine/src/animation/projection.ts#L83)는 리그와 같은 공간의 표면을 준비할 때 컴파일한다. 매 틱 바뀌는 지면과 손잡이를 같은 판으로 선택하는 경로를 확인해야 한다.
3. **제약 뒤 재합성.** 손목을 맞춘 뒤 어깨를 다시 돌리면 손목 목표의 충족 여부도 바뀐다. [기존 제약의 읽기·쓰기와 순서](../../../packages/engine/src/animation/constraints.ts#L150)를 이용해 다시 풀 범위와 새 접촉 판정의 확정 시점을 정한다. 공유할 계획과 실행별 작업 공간, 수락한 출력의 보유 기간도 구분한다.
