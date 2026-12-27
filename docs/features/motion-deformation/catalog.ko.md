# 함수 사전 · 원자료에서 구현 단위까지

[03 설치본 대조](progress.ko.md) · [대조기](../../../scripts/motion-packages.mjs). 각 행의 B행 번호로 `dist/motion/exports.json`을 찾으면 설치 모듈, 실제 함수, 관련 도메인 시험을 확인할 수 있다. `hit`는 함수로 접근 가능하다는 뜻이다. 각 인수 조합의 인수 시험은 별도로 판정한다.

[통합 설계](contract.ko.md) · [패키지](packages.ko.md) · [의미와 수치](semantics.ko.md) · [기술 영역 대조](analysis.ko.md) · [예시에서만 사용한 이름](#examples) · [추가 함수](extensions.ko.md)

**문서 B의 표 628행을 원래 순서로 보존했다.** `clip.compress`가 431행과 1039행에 같은 의미로 나와 서로 다른 이름은 627개다. 아래에는 표 밖의 호출·연산 35개와 입력 1개도 따로 판정했다. 같은 이름을 두 번 구현하지 않는다. 분류별 수는 배포 함수 수와 다르다.

| 사전 | 원자료의 영역 | 행 | 통합 시험 |
| --- | --- | ---: | :---: |
| [공간과 골격](api-01.ko.md) | [1 Transform](api-01.ko.md#d01) · [2 Quaternion](api-01.ko.md#d02) · [3 Skeleton](api-01.ko.md#d03) · [4 Joint Selection](api-01.ko.md#d04) | 75 | [H](verification.ko.md#h) |
| [자세와 리그, 제약 해결](api-02.ko.md) | [5 Pose](api-02.ko.md#d05) · [6 Mask & Weight](api-02.ko.md#d06) · [7 Rig](api-02.ko.md#d07) · [8 Constraint](api-02.ko.md#d08) · [9 Kinematics](api-02.ko.md#d09) · [10 Solver](api-02.ko.md#d10) | 129 | [I](verification.ko.md#i) |
| [시간과 동작 전달](api-03.ko.md) | [11 Curve](api-03.ko.md#d11) · [12 Time](api-03.ko.md#d12) · [13 Animation Clip](api-03.ko.md#d13) · [14 Animation Blending](api-03.ko.md#d14) · [15 Retargeting](api-03.ko.md#d15) · [16 Root Motion & Motion Warping](api-03.ko.md#d16) | 95 | [J](verification.ko.md#j) |
| [가중치와 형상 변형](api-04.ko.md) | [17 Skin Weight](api-04.ko.md#d17) · [18 Skinning](api-04.ko.md#d18) · [19 Morph & Blend Shape](api-04.ko.md#d19) · [20 Geometric Deformation](api-04.ko.md#d20) · [21 Muscle & Tissue](api-04.ko.md#d21) | 82 | [K](verification.ko.md#k) |
| [장과 신호, 절차적 모션](api-05.ko.md) | [22 Field](api-05.ko.md#d22) · [23 Signal](api-05.ko.md#d23) · [24 Procedural Motion](api-05.ko.md#d24) | 55 | [L](verification.ko.md#l) |
| [궤적과 접촉, 모션 검색](api-06.ko.md) | [25 Trajectory](api-06.ko.md#d25) · [26 Gait & Locomotion](api-06.ko.md#d26) · [27 Contact & Balance](api-06.ko.md#d27) · [28 Motion Matching](api-06.ko.md#d28) | 64 | [M](verification.ko.md#m) |
| [동역학과 물리 제어](api-07.ko.md) | [29 Dynamics](api-07.ko.md#d29) · [30 Secondary Motion](api-07.ko.md#d30) · [31 Cloth & Soft Body](api-07.ko.md#d31) · [32 Physical Animation](api-07.ko.md#d32) | 59 | [N](verification.ko.md#n) |
| [얼굴과 가닥](api-08.ko.md) | [33 Facial Animation](api-08.ko.md#d33) · [34 Hair & Fur](api-08.ko.md#d34) | 31 | [O](verification.ko.md#o) |
| [제작과 실행, 검사](api-09.ko.md) | [35 Animation Authoring](api-09.ko.md#d35) · [36 Animation Optimization](api-09.ko.md#d36) · [37 Inspection & Validation](api-09.ko.md#d37) | 38 | [P](verification.ko.md#p) |

### 표를 읽는 방법

| 기호 | 행 | 구현 판단 |
| --- | ---: | --- |
| R | 22 | 기존 공개 경로로 내릴 수 있는 부분이다. 아래 대응표의 조건을 만족할 때만 사용한다. |
| P | 95 | 독자적인 입력·출력 의미가 필요한 기본 연산 후보. 조립 가능한 데이터 생성자도 포함한다. 공통 언어의 명령 추가를 뜻하지 않는다. |
| C | 414 | `defineFeature`나 기존 연산으로 합성·위임한다. 진단과 편집 경로를 보존한다. |
| K | 66 | 알고리즘 선택 또는 전문 계산 구현이다. 같은 계약과 오차를 만족하는 구현은 교체할 수 있다. |
| E | 18 | 편집·제작·기록 경계다. 사본을 만드는 순수 계산과 호스트의 저장 효과를 분리한다. |
| O | 13 | 실행 정책이다. 요청한 예산·주기와 실제 방법을 기록한다. |

`!`가 붙은 52개 행은 직전 상태와 시각을 암묵적으로 읽기 쉬운 호출이다. [상태 규칙](semantics.ko.md#state)을 의무화한다. 완성한 상태를 명시적으로 매개변수로 받는 조회, 미리 선언하는 설정, 이후에 열리는 실행의 상태는 이 표시와 구분한다.

사전의 `pose.layer(mask,patch,w,L) → L`은 **값 계약**이다. 실제 작성은 `pose.layer('wave', mask, patch, w, walk)` 또는 `pipe(walk, partial(pose.layer, 'wave', mask, patch, w))`다. 값은 원본 참조나 상수이고 작성 결과는 직렬화할 수 있는 선언이다. `solver.solve`도 작성하는 순간 실행하지 않는다. 실제 계산의 실패는 `Result`와 원본 경로를 통해 반환한다. 기존 공개 함수의 인수 순서와 반환형은 유지한다.

| 축약 | 뜻과 검사 |
| --- | --- |
| F, X[A,B], Q, TRS | 좌표 프레임, A에서 B로 가는 변환, XYZW 단위 회전, 로컬 이동·회전·배율. `Rigid`는 회전과 이동만 갖는다. |
| S, L, Patch, Delta, G | 판이 있는 골격, 완전한 부모 기준 자세, 일부 성분, 기준과의 변화량, 골격 공간 누적 자세. `DeltaK`는 형상 델타다. |
| K, Geometry, Draft, Binding | 원본 형상·위상 키, 그 키를 가진 위치와 속성, 편집 중인 영향, 검증된 K와 S의 관계. |
| Path, Motion, Intent, Goal | 경로나 관절 경로, 시각에서 표본을 만드는 선언, 게임에 제안할 요청, 해결기의 목표다. 같은 좌표여도 형식이 바뀌면 어댑터가 필요하다. |
| Rule, Problem, Method, Solution | 조건과 잔차, 미지수와 제약 묶음, 해결 방법과 한도, 상태와 관측 결과다. |
| `+`, `[]`, `?`, Loss | 출력이 여럿인 기록, 순서 있는 배열, 부재 가능성, 변환 전후 차이와 원본 위치다. 화면용 이름은 키가 아니다. |

## R로 분류한 호출의 실제 경로

| 후보 | 기존 함수와 재사용 경계 |
| --- | --- |
| `skeleton.define/joint/merge/validate` | [joint](../../../packages/engine/src/animation/joint.ts)와 [compileSkeleton](../../../packages/engine/src/animation/skeleton.ts)의 `skeleton`·`joint`를 쓴다. 원본 키·역할·판 검사는 별도로 더한다. |
| `kinematics.twoBone` | [twoBone과 reach](../../../packages/engine/src/animation/constraints.ts)는 사슬과 제약을 선언한다. 해는 리그에서 읽는다. |
| `curve.linear/step/keyframes`, `time.loop/pingPong` | [track](../../../packages/engine/src/animation/track.ts)의 `linear`·`hold`·`track`·`loop`·`pingPong`을 그 경계가 일치하는 스칼라에 사용한다. 일반 시간 함수나 불규칙한 외부 키에는 확장 표본기가 필요하다. |
| `time.window` | [windowOf](../../../packages/engine/src/execution/types.ts)는 사건을 소비한 구간만 담당한다. 값의 잘라내기는 시간과 곡선으로 조립한다. |
| `clip.define/track/channel/keyframe/sample/merge/validate` | [clip·channel·compileClip](../../../packages/engine/src/animation/clip.ts), `track`·`keyframe`과 계획의 `read`. 채널 합치기와 시간상 이어 붙이기를 구분한다. |
| `clip.marker` | [기존 marker](../../../packages/engine/src/animation/marker.ts)는 `marker(at,...effects)`다. 사전의 `key,t`는 동기화 표식의 식별 자료다. 실제 통과 효과만 기존 경로로 보내며 이름·위상은 따로 보존한다. |
| `animation.blendSpace1D` | [blendTree](../../../packages/engine/src/animation/tree.ts)에서 같은 단위의 스칼라 축과 호환 채널에 한한다. |
| `field.scalar/sample` | [field](../../../packages/engine/src/field/index.ts)와 [sampleField](../../../packages/engine/src/field/operations.ts)의 XZ 격자와 표본을 쓴다. 3D 벡터장이나 기하학적 거리는 신설 계약이다. |

<a id="examples"></a>

## 표 밖의 예시 전수 대조

A는 첫 첨부, B는 두 번째 첨부의 1부터 센 줄 번호다. `pipe`·`partial`은 기존 작성 함수이고 `compose`는 목록을 평탄화한다. `range`·`filter`·`map`·`union`·`intersection`·`difference`는 [Collection](../../../packages/engine/src/operation/collection.ts)의 입력 제약을 따른다. 구조 경로는 검증한 단일 키 표를 거친 뒤 집합 연산에 사용한다. 단순 집합에는 가중치의 최댓값·최솟값 의미가 없다.

| 원문 | 표기 | 결정 | 계약 | 적용 |
| --- | --- | --- | --- | --- |
| A34 · B332 | `pose.reach` | 기존 02 유지 | `chain,goal,policy,L → L+Contact` | 두 마디 독립 해의 편의 함수. 공유 사슬은 문제로 묶는다. |
| A79 | `skeleton.limit` | 합성 | `limits,S → S` | 허용 범위를 골격에 선언하고 constraint.limit로 내린다. |
| A80 | `skeleton.roles` | 합성 | `pairs,S → S` | skeleton.role을 반복한다. 역할 개수를 검사한다. |
| A126 · A128 | `rig.ik` | 합성 | `chain,goal,rig → RigSpec` | 절대 위치 목표와 pole을 추가한다. |
| A134 · A411 | `rig.solve` | 위임 | `input,rig → Solution` | rig.evaluate → solver.solve. solve 전에는 자세를 변경하지 않는다. |
| A192 | `motion.match` | 위임 | `query,db → Selection` | motionSearch.query와 rank·select로 분리한다. |
| A193 | `animation.sample` | 분리 | `selection,t → Patch+Coeffs` | 스칼라 clip.sample과 부분 자세 pose.sample을 구분한다. |
| A194 | `animation.retarget` | 분리 | `map,input → Output+Loss` | 입력 종류별 retarget.pose·clip·motion을 고른다. |
| A195 | `animation.warp` | 위임 | `window,target,intent → Intent` | motion.warp 한 경로로 통일한다. |
| A237 | `skin.weights.automatic` | 합성 | `method,S,K → Draft` | nearest·envelope·heat·geodesic·voxel 중 하나와 설정을 저장한다. |
| A309 | `deform.surfaceRelax` | 위임 | `pins,metric,geo → Geometry` | deform.relax로 통일한다. |
| A350 | `dynamics.cloth` | 위임 | `panels,points → Problem` | cloth.define 뒤 봉제와 제약을 선언한다. |
| A351 | `dynamics.collide` | 합성 | `shapes,body → Rules` | constraint.collision 또는 secondary.collide에 연결한다. |
| A352 | `dynamics.solve` | 위임 | `dt,problem → PhysicalFrame` | dynamics.step이 solver.solve를 호출한다. |
| A397 | `motion.trajectory` | 위임 | `path,speed → Trajectory` | 목표점만 있으면 경로 공급자를 먼저 요구한다. |
| A399 · B1202 | `gait.generate` | 추가 | `gait,path → StepPlan` | locomotion이 위상·사지·접지 구간을 결합한다. |
| A445 | `physics.targetPose` | 위임 | `map,L → Goal` | controller.targetPose로 통일한다. |
| A446 | `physics.jointMotor` | 합성 | `goal,gains,limit → Drive` | controller.pd 또는 pid와 dynamics.motor로 펼친다. |
| A447 | `physics.balance` | 위임 | `support,state → Goals` | controller.balance와 balance.adjust를 사용한다. |
| A448 | `physics.solve` | 위임 | `dt,loads,problem → PhysicalFrame` | dynamics.step 한 곳에서만 적분한다. |
| A484 | `facial.layer` | 합성 | `mask,layer,face → FaceFrame` | facial.blend로 채널별 우선순위를 적용한다. |
| A486 | `facial.lookAt` | 위임 | `target,eyes → Rules` | facial.gaze로 통일한다. |
| A516 | `intent.move` | 추가 | `destination,speed → Intent` | 도착 허용 반경·시각과 경로 기준을 둔다. |
| A517 | `intent.avoid` | 추가 | `obstacles,intent → Intent` | 충돌체 판과 필수 회피 거리를 지정한다. |
| A518 | `intent.maintainBalance` | 추가 | `support,margin,intent → Intent` | 지지 여유를 조건으로 전달한다. |
| A519 | `intent.reach` | 추가 | `target,effector,intent → Intent` | 물체 표면의 접촉 프레임과 만료 시각을 보존한다. |
| A520 · A524 | `motion.generate` | 추가 | `providers,intent,observation → Candidates` | 검색·규칙·물리·학습을 같은 관측에서 비교한다. |
| A549 | `constraint.lookAt` | 위임 | `axis,target,up → Rule` | constraint.aim에 위임한다. |
| A550 | `constraint.reach` | 합성 | `chain,goal → Rules` | 위치 목표와 필요하면 방향·굽힘을 따로 선언한다. |
| A552 | `constraint.jointLimit` | 위임 | `dof,min,max → Rule` | constraint.limit에 위임한다. |
| A555 | `solver.resolve` | 위임 | `method,problem → Solution` | solver.initial 뒤 solver.solve만 호출한다. |
| A558 | `solver.iterative` | 분리 | `algorithm,budget → Method` | 반복만으로 알고리즘이 결정되지 않는다. 방식과 허용치를 명시한다. |
| B108 | `collection.map` | 기존 | `source,selector → Operation` | 행 계산이며 JS 객체 생성 반복은 작성 시점으로 분리한다. |
| B1176 | `field.modulate` | 합성 | `gain,field → Field` | 무차원 신호를 해당 시계로 선택해 크기만 변경한다. |
| B1201 | `input.direction` | 입력 | `Direction` | 함수 없음. 방향에 속력을 곱해 속도를 만든다. |
| B1288 | `geometry.raycast` | 추가 | `origin,dir,range,surface → Hit[]` | geometry의 공간 질의로 거리·면 키·무게중심 좌표를 돌려준다. |

[검산기](check.mjs)는 원문을 제공하면 행 번호·이름·역할·표 밖의 한정 이름을 다시 추출해 대조한다. 이미지 검색 링크와 화면에 붙은 숫자는 함수나 기술 요구에 포함하지 않았다.
