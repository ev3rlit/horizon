# 물리와 애니메이션, 시청각 효과

[장기 로드맵](README.md) · [상위 도메인](domains.ko.md) · [단계별 목표](phases.ko.md)

충돌과 이동에서 생긴 사건을 자세·입자·소리로 표현한다. 각 표현은 공통 시간과 사건을 참조하면서 독립적으로 교체할 수 있어야 한다.

[Physics](#physics) · [Animation](#animation) · [VFX](#vfx) · [Audio](#audio)

각 영역의 **현재 범위**는 [2026-12-19 구현 조사](README.md#구현-현황)를 기준으로 한다. 표의 `@engine/` 경로는 엔진이 제공할 기능을 분류한 설계안이다. 코드 예시는 목표 문법을 보여 준다.

## Physics

**현재 범위** — [Polar Relay의 장애물 판정](../../examples/studio/polar-relay/walk.ts)과 [눈·모래·진흙 변형](../../packages/terrain-deformation/README.md)이 있다. 일반 강체에 힘과 관절 제약을 적용하는 솔버는 미확인이다.

[공통 공간 필드](language.ko.md#foundation)가 위치별 값을 정의한다. 물리는 힘과 온도의 단위, 대상과 적용 방식을 정한다. [GPU 입자 실행](execution.ko.md#backend)은 백엔드에서 다룬다.

힘과 질량으로부터 가속도를 구하고 속도와 위치를 적분한다. 물체가 서로 관통하지 않아야 한다는 제약을 명시하고 수치 해법은 솔버가 선택한다.

| 도메인 경로 | 기존 후보명 | 주요 기능 |
| --- | --- | --- |
| `@engine/physics/model` | `@engine/physics` | 물리 시뮬레이션 기반 |
| `@engine/physics/dynamics` | `@engine/dynamics` | 운동 및 힘 |
| `@engine/physics/rigidbody` | `@engine/rigidbody` | 강체 |
| `@engine/physics/softbody` | `@engine/softbody` | 연체 |
| `@engine/physics/collision` | `@engine/collision` | 충돌 감지 |
| `@engine/physics/collider` | `@engine/collider` | 충돌체 |
| `@engine/physics/contact` | `@engine/contact` | 접촉 및 충돌 반응 |
| `@engine/physics/query` | `@engine/physics-query` | Raycast, Sweep, Overlap |
| `@engine/physics/joint` | `@engine/joint` | 관절 및 연결 |
| `@engine/physics/solver` | `@engine/solver` | 수치적 제약 해결 |
| `@engine/physics/character-controller` | `@engine/character-controller` | 캐릭터 물리 이동 |
| `@engine/physics/vehicle` | `@engine/vehicle` | 차량 시뮬레이션 |
| `@engine/physics/cloth` | `@engine/cloth` | 천 시뮬레이션 |
| `@engine/physics/rope` | `@engine/rope` | 로프 및 케이블 |
| `@engine/physics/hair` | `@engine/hair` | 모발 물리 |
| `@engine/physics/fluid` | `@engine/fluid` | 유체 시뮬레이션 |
| `@engine/physics/buoyancy` | `@engine/buoyancy` | 부력 |
| `@engine/physics/destruction` | `@engine/destruction` | 파괴 시뮬레이션 |
| `@engine/physics/fracture` | `@engine/fracture` | 메시 분할 및 파편 |
| `@engine/physics/structural` | `@engine/structural` | 구조적 안정성 |
| `@engine/physics/particles` | `@engine/particles` | CPU/GPU 파티클 |
| `@engine/physics/field` | `@engine/fields` | 힘, 중력, 온도 등의 공간 필드 |
| `@engine/physics/integration` | `@engine/integration` | Euler, Verlet, RK 계열 적분 |

```ts
const Dynamics = dynamics(
    derive(
        Acceleration,
        divide(Force, Mass),
    ),

    integrate(Acceleration, into(Velocity)),
    integrate(Velocity, into(Position)),

    constrain(
        Position,
        nonPenetration(),
    ),
);
```

## Animation

**현재 범위** — [Meridian의 보행 자세](../../examples/studio/meridian/light.wgsl)와 [카메라 보간](../../packages/engine/src/time.ts)이 있다. 스켈레톤 애니메이션이나 클립을 공통 그래프로 조합하는 기능은 미확인이다.

이동 속도에 따라 대기·걷기·달리기 자세를 섞고 지면 높이와 경사에 맞춰 발의 위치를 보정한다.

| 도메인 경로 | 기존 후보명 | 주요 기능 |
| --- | --- | --- |
| `@engine/animation/playback` | `@engine/animation` | 애니메이션 기본 시스템 |
| `@engine/animation/skeleton` | `@engine/skeleton` | 스켈레톤 |
| `@engine/animation/pose` | `@engine/pose` | 자세 데이터 |
| `@engine/animation/clip` | `@engine/animation-clip` | 애니메이션 클립 |
| `@engine/animation/graph` | `@engine/animation-graph` | 애니메이션 그래프 |
| `@engine/animation/blend-tree` | `@engine/blend-tree` | 애니메이션 블렌딩 |
| `@engine/animation/state` | `@engine/animation-state` | 애니메이션 상태 머신 |
| `@engine/animation/ik` | `@engine/ik` | Inverse Kinematics |
| `@engine/animation/fk` | `@engine/fk` | Forward Kinematics |
| `@engine/animation/fullbody-ik` | `@engine/fullbody-ik` | 전신 IK |
| `@engine/animation/retargeting` | `@engine/retargeting` | 애니메이션 리타게팅 |
| `@engine/animation/motion-matching` | `@engine/motion-matching` | 모션 매칭 |
| `@engine/animation/root-motion` | `@engine/root-motion` | 루트 모션 |
| `@engine/animation/procedural` | `@engine/procedural-animation` | 절차적 애니메이션 |
| `@engine/animation/locomotion` | `@engine/locomotion` | 이동 애니메이션 |
| `@engine/animation/morph` | `@engine/morph` | Morph Target, Blend Shape |
| `@engine/animation/facial` | `@engine/facial-animation` | 표정 및 얼굴 애니메이션 |
| `@engine/animation/ragdoll` | `@engine/ragdoll` | 래그돌 |
| `@engine/animation/events` | `@engine/animation-events` | 애니메이션 이벤트 |
| `@engine/animation/tween` | `@engine/tween` | 값 보간 |
| `@engine/animation/timeline` | `@engine/timeline` | 시간축 기반 연출 |

```ts
const Locomotion = animation(
    blendTree(
        bind(speed(self)),

        at(0, clip("idle")),
        at(3, clip("walk")),
        at(7, clip("run")),
    ),

    footIK(),
    groundAlignment(),
    motionWarping(),
);
```

## VFX

**현재 범위** — [해안 물보라](../../src/three/coast/spindrift.ts)와 [안개](../../src/three/valley-fog.ts)를 장면에서 사용한다. 범용 입자 그래프와 충격 효과 라이브러리는 미확인이다.

한 번의 충격에 불꽃, 먼지, 섬광, 충격파와 표면 자국을 함께 발생시키는 효과를 합성한다.

| 도메인 경로 | 기존 후보명 | 주요 기능 |
| --- | --- | --- |
| `@engine/vfx/composition` | `@engine/vfx` | 시각 효과 구성 |
| `@engine/vfx/particle-graph` | `@engine/particle-graph` | 파티클 그래프 |
| `@engine/vfx/emitter` | `@engine/emitter` | 파티클 방출 |
| `@engine/vfx/trail` | `@engine/trail` | 궤적 효과 |
| `@engine/vfx/ribbon` | `@engine/ribbon` | 리본 효과 |
| `@engine/vfx/beam` | `@engine/beam` | 빔 효과 |
| `@engine/vfx/distortion` | `@engine/distortion` | 공간 왜곡 |
| `@engine/vfx/dissolve` | `@engine/dissolve` | 디졸브 |
| `@engine/vfx/volumetric` | `@engine/volumetric-vfx` | 볼륨 기반 시각 효과 |
| `@engine/vfx/presets/fire` | `@engine/fire` | 불꽃 및 연소 표현 |
| `@engine/vfx/presets/smoke` | `@engine/smoke` | 연기 |
| `@engine/vfx/presets/explosion` | `@engine/explosion` | 폭발 시각 효과 |
| `@engine/vfx/presets/lightning` | `@engine/lightning` | 번개 |
| `@engine/vfx/presets/impact` | `@engine/impact` | 충돌 시각 효과 |

```ts
const Impact = vfx(
    parallel(
        particles(sparks()),
        particles(dust()),
        lightFlash(),
        shockwave(),
        decal(),
    ),
);
```

## Audio

**현재 범위** — [Player 환경음](../../examples/studio/player/ambience.ts)과 [Meridian 음향](../../examples/studio/meridian/audio.ts)이 있다. [접촉 규칙](../../works/meridian.ts)이 소리 요청을 출력하고 호스트가 재생한다. 아래 음악 전환 DSL은 제안이다.

전투 상태에 따라 배경 음악을 바꾼다. 예제에서는 전투 진입에 2초, 일상 복귀에 5초를 사용한다.

| 도메인 경로 | 기존 후보명 | 주요 기능 |
| --- | --- | --- |
| `@engine/audio/signal` | `@engine/audio` | 오디오 시스템 |
| `@engine/audio/graph` | `@engine/audio-graph` | 오디오 신호 그래프 |
| `@engine/audio/source` | `@engine/audio-source` | 음원 |
| `@engine/audio/mixer` | `@engine/audio-mixer` | 믹싱 |
| `@engine/audio/spatial` | `@engine/spatial-audio` | 3D 공간 음향 |
| `@engine/audio/acoustics` | `@engine/acoustics` | 음향 전파 |
| `@engine/audio/reverb` | `@engine/reverb` | 잔향 |
| `@engine/audio/occlusion` | `@engine/audio-occlusion` | 장애물에 의한 소리 차단 |
| `@engine/audio/effects` | `@engine/audio-effects` | 필터, 왜곡, 딜레이 |
| `@engine/audio/synthesis` | `@engine/audio-synthesis` | 절차적 음원 생성 |
| `@engine/audio/music` | `@engine/music` | 음악 관리 |
| `@engine/audio/adaptive-music` | `@engine/adaptive-music` | 상황 기반 음악 |
| `@engine/audio/ambient` | `@engine/ambient-audio` | 환경음 |
| `@engine/audio/voice` | `@engine/voice` | 음성 및 대화 |
| `@engine/audio/streaming` | `@engine/audio-streaming` | 오디오 스트리밍 |

```ts
const CombatMusic = music(
    when(
        inCombat(),
        crossfade("battle", seconds(2)),
    ),

    when(
        not(inCombat()),
        crossfade("ambient", seconds(5)),
    ),
);
```

## 검증 예시

한 번의 충돌에 대해 접촉 시각, 자세 변화, 입자와 음향 발생 횟수를 기록한다. 시각 효과를 끄고 재생해도 충돌 결과와 소리가 유지되는지 확인한다.
