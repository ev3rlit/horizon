# Everlight Engine

# **Declarative by Design.**

# **Composable by Nature.**

# **Data-Driven by Definition.**

# **Data-Oriented by Execution.**

# **AI-Native by Architecture.**

**An engine that turns imagination into game worlds.**

## Engine Philosophy

> We are rethinking how we express games.
>
> **Learning a few simple concepts should let us create countless worlds.**
>
> We measure the engine’s progress by the variety of worlds we can express through new combinations of those same concepts.
>
> Every feature must be expressible as a declaration.
>
> Every declaration must be composable.
>
> Every composition must be usable as a feature in its own right.
>
> Every feature must be reusable as a library.
>
> Every library must expand what the engine can express.
>
> When a feature resists declarative expression, we stay with the problem. We revisit what the feature means and discover the concepts and composition rules we need to express it.
>
> Developers and AI should be free to focus on imagination and creativity without getting lost in implementation details.
>
> Every game we build should improve the engine. As the engine evolves, we should be able to express more complex and beautiful worlds at lower cost.

## Core Paradigms

**Functional Composition + Declarative Programming + Data-Driven Design + Data-Oriented Design + ECS + Reactive Programming + Event-Driven Architecture + Effect System + Relational Modeling + Graph-Based Execution + Rule-Based Programming + Constraint-Based Programming + Schema-Driven Development + Compiler Optimization + AI-Native Architecture**

Declarative programming and functional composition guide every design decision. We draw on other paradigms as needed.

**Object-oriented programming is optional. Composition is essential.**

## 모션·리깅·형상 변형

저장소 루트에 의존성을 설치한 상태에서 Node.js 24로 실행한다.

```sh
npm --prefix examples/motion-deformation run dev
```

이 폴더 안에서는 `npm run dev`를 사용한다. WebGL 2를 지정하려면 `npm run dev -- --webgl`로 연다. 이미 개발용 데스크톱 에디터를 열었다면 프로젝트 메뉴의 **예제 · 모션·리깅·형상 변형** 또는 **프로젝트 폴더 열기**에서 이 폴더를 선택한다. 웹 에디터에서는 월드 열기의 에디터 예제에서 같은 이름을 고른다. 웹에서는 불러온 월드의 사본을 저장한다.

**플레이 시작**을 누르고 01을 선택한다. 앞판을 0.20 m 밀었을 때 발은 어느 선에 남는지 본다. **한 번 밀기**를 누른 뒤 **다시 시도**와 **보조판 → 제거**를 선택해 같은 입력을 반복한다. 골격과 접촉 표시는 나중에 켜도 된다.

| 구역 | 다음에 해 볼 일 |
| --- | --- |
| 01 디딤판 | 보조판을 더 멀리 보내고 발을 옮기는 순간에 멈춘다. 접촉 후보와 발을 뗀 틱을 확인한다. |
| 02 손잡이 벽 | 벽을 0.30 m 올리고 잡는다. 팔 길이를 0.65 m에서 0.75 m로 바꿔 다시 잡는다. 엄지 접촉을 끄고 반복한다. |
| 03 비틀림 축 | 90°에서 중앙 띠를 클릭한다. 세 소매의 같은 점에 어떤 뼈가 작용하고 반지름이 어떻게 달라지는지 확인한다. |
| 04 압력대 | 같은 힘으로 누른 뒤 강성만 바꿔 본다. 팔의 각도를 유지한 채 근육 보정도 바꿔 본다. |
| 05A 낙하대 | 중력을 9.81, 1.62, 0 m/s²로 바꿔 두 공을 놓는다. 탄성막 장력만 낮추고 중심 처짐과 이탈을 비교한다. |
| 05B 바람길 | 돌풍을 한 번 보내고 핀을 푼 뒤 반복한다. 천·줄·가지 끝이 가라앉는 순서를 살핀다. |
| 06 몸 만들기 | 다리 수와 길이를 바꿔 원형과 비교한다. **이 몸 기억** 후 01·05·07에서 가져온다. |
| 07 조립대 | 받침에 올린 몸을 급정지시키거나 고리를 잡거나 소매를 비튼다. 05A에서 공을 넘긴 뒤 07에서 회수한다. |

### 조작과 저장

- 화면을 클릭한 뒤 WASD로 걷는다. 빈 곳이나 오른쪽 버튼을 끌어 둘러본다. 번호나 E로 확대하고 휠로 거리를 바꾼다. Esc로 돌아가고 Home으로 입구에 간다.
- 손잡이를 끌거나, 위아래 키로 조작 항목을 고르고 좌우 키로 한 눈금씩 바꾼다. Enter로 선택한 동작을 실행한다. R은 현재 설정으로 다시 시도한다. 기본값은 해당 장치의 초기값까지 되돌린다.
- 일시 정지 뒤 한 틱씩 전진하거나 ¼배속으로 본다. **비교 기준 고정** 후 원본 편집에서 값을 바꾸고 **편집 적용 → 입력 재생**으로 확인한다. 그래프는 선택 중인 장치의 최근 6초만 보존한다. 같은 틱에 관측한 항목끼리 비교한다.
- **프로젝트에 남기기**에서 바뀔 초기값을 확인한다. 07은 비어 있는 자리 한 곳에 **새 배치로 복제**할 수 있다. 최신 적용 후 07′에서 따로 조작한다. 실행 중이던 자세·속도는 초기값으로 쓰지 않는다.
- **실행 정지**로 편집본으로 돌아온다. **월드 저장**은 실제 프로젝트 파일을 바꾼다. 실험만 할 때는 저장할 필요가 없다.

[월드 초기값](worlds/hall.world.yaml) · [게임 씬 배치](game/hall.runtime.json) · [실행과 입력](src/hall.ts) · [기획서](../../docs/features/motion-deformation/demo-world.ko.md) · [구현 범위와 검증](../../docs/features/motion-deformation/demo-world-03.ko.md)

### 검사

이 폴더에서 `npm test`와 `npm run check`를 실행한다. 실기는 [공용 보호 조건](../../docs/features/character-animation/contract-verification.ko.md#measure)을 적용한 뒤 저장소 루트에서 진행한다. 첫 명령을 마친 후 결과를 확인하고 다음 API를 실행한다. 저장 실험에는 임시 복사본을 쓴다.

```sh
node --import tsx examples/motion-deformation/tests/device.mjs webgpu
node --import tsx examples/motion-deformation/tests/device.mjs webgl2
```
