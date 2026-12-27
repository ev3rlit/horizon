# 원자료에서 함수와 시험 찾기

[설계 근거](analysis.ko.md) · [함수 사전](catalog.ko.md) · [구현 순서](verification.ko.md#phases) · [재현](verification.ko.md#run)

첫 첨부 A의 1~12절 표에 있는 135개 항목에서 출발해 실제로 열어 볼 함수를 하나씩 골랐다. 예를 들어 `Automatic Weighting`의 시작점은 열 확산이고 [같은 표](api-04.ko.md#d17)에서 거리·봉투·표면 최단거리·복셀도 비교할 수 있다. 여러 작업을 묶은 기술은 연결한 시험과 [상세 계약](semantics.ko.md)을 함께 읽는다. 시험은 목표이며 숫자 검산을 통과한 범위는 별도다.

| 원문 | 기술 | 대표 연산 | 시험 |
| --- | --- | --- | --- |
| A15 | Skeleton | [`skeleton.define`](api-01.ko.md#d03) | [H](verification.ko.md#h) |
| A16 | Pose | [`pose.rest`](api-02.ko.md#d05) | [I](verification.ko.md#i) |
| A17 | Animation | [`animation.transition`](api-03.ko.md#d14) | [J](verification.ko.md#j) |
| A18 | Rigging | [`rig.control`](api-02.ko.md#d07) | [I](verification.ko.md#i) |
| A19 | Kinematics | [`kinematics.chain`](api-02.ko.md#d09) | [I](verification.ko.md#i) |
| A20 | Constraints | [`constraint.position`](api-02.ko.md#d08) | [I](verification.ko.md#i) |
| A21 | Skinning | [`deform.skin`](api-04.ko.md#d18) | [K](verification.ko.md#k) |
| A22 | Deformation | [`deform.displace`](api-04.ko.md#d20) | [K](verification.ko.md#k) |
| A23 | Retargeting | [`retarget.pose`](api-03.ko.md#d15) | [J](verification.ko.md#j) |
| A24 | Motion Synthesis | [`motion.generate`](catalog.ko.md#examples) | [T](verification.ko.md#t) |
| A25 | Motion Matching | [`motionSearch.select`](api-06.ko.md#d28) | [M](verification.ko.md#m) |
| A26 | Locomotion | [`locomotion.step`](api-06.ko.md#d26) | [M](verification.ko.md#m) |
| A27 | Secondary Motion | [`secondary.chain`](api-07.ko.md#d30) | [N](verification.ko.md#n) |
| A28 | Facial Animation | [`facial.blend`](api-08.ko.md#d33) | [O](verification.ko.md#o) |
| A29 | Physical Animation | [`controller.track`](api-07.ko.md#d32) | [N](verification.ko.md#n) |
| A30 | Procedural Animation | [`motion.propagate`](api-05.ko.md#d24) | [L](verification.ko.md#l) |
| A31 | Animation Authoring | [`animation.bake`](api-09.ko.md#d35) | [P](verification.ko.md#p) |
| A32 | Animation Optimization | [`animation.lod`](api-09.ko.md#d36) | [P](verification.ko.md#p) |
| A56 | Joint | [`skeleton.joint`](api-01.ko.md#d03) | [H](verification.ko.md#h) |
| A57 | Bone | [`joint.path`](api-01.ko.md#d04) | [H](verification.ko.md#h) |
| A58 | Hierarchy | [`joint.parent`](api-01.ko.md#d04) | [H](verification.ko.md#h) |
| A59 | Rest Pose | [`pose.rest`](api-02.ko.md#d05) | [I](verification.ko.md#i) |
| A60 | Bind Pose | [`skin.bind`](api-04.ko.md#d18) | [K](verification.ko.md#k) |
| A61 | Local Transform | [`pose.get`](api-02.ko.md#d05) | [I](verification.ko.md#i) |
| A62 | Global Transform | [`pose.forward`](api-02.ko.md#d05) | [I](verification.ko.md#i) |
| A63 | Joint Limit | [`constraint.limit`](api-02.ko.md#d08) | [I](verification.ko.md#i) |
| A64 | Socket | [`skeleton.socket`](api-01.ko.md#d03) | [H](verification.ko.md#h) |
| A65 | Virtual Bone | [`skeleton.virtualJoint`](api-01.ko.md#d03) | [H](verification.ko.md#h) |
| A66 | Joint Chain | [`joint.chain`](api-01.ko.md#d04) | [H](verification.ko.md#h) |
| A67 | Joint Mask | [`mask.fromHierarchy`](api-02.ko.md#d06) | [I](verification.ko.md#i) |
| A68 | Joint Role | [`skeleton.role`](api-01.ko.md#d03) | [H](verification.ko.md#h) |
| A69 | Skeleton Mapping | [`retarget.map`](api-03.ko.md#d15) | [J](verification.ko.md#j) |
| A104 | Forward Kinematics | [`pose.forward`](api-02.ko.md#d05) | [I](verification.ko.md#i) |
| A105 | Inverse Kinematics | [`kinematics.inverse`](api-02.ko.md#d09) | [I](verification.ko.md#i) |
| A106 | Full Body IK | [`kinematics.fullBody`](api-02.ko.md#d09) | [I](verification.ko.md#i) |
| A107 | Spline IK | [`kinematics.spline`](api-02.ko.md#d09) | [I](verification.ko.md#i) |
| A108 | Pole Vector | [`constraint.pole`](api-02.ko.md#d08) | [I](verification.ko.md#i) |
| A109 | Aim Constraint | [`constraint.aim`](api-02.ko.md#d08) | [I](verification.ko.md#i) |
| A110 | Parent Constraint | [`constraint.parent`](api-02.ko.md#d08) | [I](verification.ko.md#i) |
| A111 | Orientation Constraint | [`constraint.rotation`](api-02.ko.md#d08) | [I](verification.ko.md#i) |
| A112 | Distance Constraint | [`constraint.distance`](api-02.ko.md#d08) | [I](verification.ko.md#i) |
| A113 | Space Switching | [`rig.switchSpace`](api-02.ko.md#d07) | [I](verification.ko.md#i) |
| A114 | Driven Key | [`rig.map`](api-02.ko.md#d07) | [I](verification.ko.md#i) |
| A115 | Twist Distribution | [`rig.twistDistribution`](api-02.ko.md#d07) | [I](verification.ko.md#i) |
| A116 | Corrective Rig | [`rig.corrective`](api-02.ko.md#d07) | [I](verification.ko.md#i) |
| A148 | Sampling | [`pose.sample`](api-02.ko.md#d05) | [I](verification.ko.md#i) |
| A149 | Timing | [`time.remap`](api-03.ko.md#d12) | [J](verification.ko.md#j) |
| A150 | Blending | [`animation.blendSpace2D`](api-03.ko.md#d14) | [J](verification.ko.md#j) |
| A151 | Layering | [`pose.layer`](api-02.ko.md#d05) | [I](verification.ko.md#i) |
| A152 | Additive | [`pose.add`](api-02.ko.md#d05) | [I](verification.ko.md#i) |
| A153 | Masking | [`mask.combine`](api-02.ko.md#d06) | [I](verification.ko.md#i) |
| A154 | Synchronization | [`animation.alignMarkers`](api-03.ko.md#d14) | [J](verification.ko.md#j) |
| A155 | Transition | [`animation.inertialize`](api-03.ko.md#d14) | [J](verification.ko.md#j) |
| A156 | Root Motion | [`motion.extractRoot`](api-03.ko.md#d16) | [J](verification.ko.md#j) |
| A157 | Motion Warping | [`motion.warp`](api-03.ko.md#d16) | [J](verification.ko.md#j) |
| A158 | Retargeting | [`retarget.motion`](api-03.ko.md#d15) | [J](verification.ko.md#j) |
| A159 | Animation Events | [`clip.event`](api-03.ko.md#d13) | [J](verification.ko.md#j) |
| A160 | Compression | [`clip.compress`](api-03.ko.md#d13) | [J](verification.ko.md#j) |
| A221 | Linear Blend Skinning | [`skin.linearBlend`](api-04.ko.md#d18) | [K](verification.ko.md#k) |
| A222 | Dual Quaternion Skinning | [`skin.dualQuaternion`](api-04.ko.md#d18) | [K](verification.ko.md#k) |
| A223 | Hybrid Skinning | [`skin.hybrid`](api-04.ko.md#d18) | [K](verification.ko.md#k) |
| A224 | Weight Painting | [`skin.weights.assign`](api-04.ko.md#d17) | [K](verification.ko.md#k) |
| A225 | Automatic Weighting | [`skin.weights.heat`](api-04.ko.md#d17) | [K](verification.ko.md#k) |
| A226 | Weight Normalization | [`skin.weights.normalize`](api-04.ko.md#d17) | [K](verification.ko.md#k) |
| A227 | Weight Transfer | [`skin.weights.transfer`](api-04.ko.md#d17) | [K](verification.ko.md#k) |
| A228 | Weight Smoothing | [`skin.weights.smooth`](api-04.ko.md#d17) | [K](verification.ko.md#k) |
| A229 | Influence Pruning | [`skin.weights.prune`](api-04.ko.md#d17) | [K](verification.ko.md#k) |
| A230 | Corrective Skinning | [`skin.corrective`](api-04.ko.md#d18) | [K](verification.ko.md#k) |
| A231 | GPU Skinning | [`deform.skin`](api-04.ko.md#d18) | [K](verification.ko.md#k) |
| A288 | 기하학적 변형 | [`deform.twist`](api-04.ko.md#d20) | [K](verification.ko.md#k) |
| A289 | 표면 변형 | [`deform.shrinkwrap`](api-04.ko.md#d20) | [K](verification.ko.md#k) |
| A290 | 형태 합성 | [`deform.morph`](api-04.ko.md#d19) | [K](verification.ko.md#k) |
| A291 | 공간 변형 | [`deform.lattice`](api-04.ko.md#d20) | [K](verification.ko.md#k) |
| A292 | 골격 변형 | [`deform.skin`](api-04.ko.md#d18) | [K](verification.ko.md#k) |
| A293 | 근육 변형 | [`deform.tissue`](api-04.ko.md#d21) | [K](verification.ko.md#k) |
| A294 | 물리 변형 | [`softBody.elasticity`](api-07.ko.md#d31) | [N](verification.ko.md#n) |
| A295 | 장 기반 변형 | [`field.warp`](api-05.ko.md#d22) | [L](verification.ko.md#l) |
| A335 | Spring Bone | [`secondary.springBone`](api-07.ko.md#d30) | [N](verification.ko.md#n) |
| A336 | Verlet Dynamics | [`dynamics.integrate`](api-07.ko.md#d29) | [N](verification.ko.md#n) |
| A337 | Position Based Dynamics | [`solver.pbd`](api-02.ko.md#d10) | [I](verification.ko.md#i) |
| A338 | XPBD | [`solver.xpbd`](api-02.ko.md#d10) | [I](verification.ko.md#i) |
| A339 | Cloth Simulation | [`cloth.define`](api-07.ko.md#d31) | [N](verification.ko.md#n) |
| A340 | Hair Simulation | [`strand.simulate`](api-08.ko.md#d34) | [O](verification.ko.md#o) |
| A341 | Jiggle Physics | [`secondary.followThrough`](api-07.ko.md#d30) | [N](verification.ko.md#n) |
| A342 | Wind Response | [`secondary.wind`](api-07.ko.md#d30) | [N](verification.ko.md#n) |
| A343 | Collision Constraints | [`constraint.collision`](api-02.ko.md#d08) | [I](verification.ko.md#i) |
| A380 | Oscillator | [`signal.oscillator`](api-05.ko.md#d23) | [L](verification.ko.md#l) |
| A381 | Gait Generator | [`gait.generate`](catalog.ko.md#examples) | [M](verification.ko.md#m) |
| A382 | Foot Placement | [`contact.project`](api-06.ko.md#d27) | [M](verification.ko.md#m) |
| A383 | Foot Locking | [`contact.lock`](api-06.ko.md#d27) | [M](verification.ko.md#m) |
| A384 | Ground Adaptation | [`gait.adapt`](api-06.ko.md#d26) | [M](verification.ko.md#m) |
| A385 | Balance Control | [`balance.adjust`](api-06.ko.md#d27) | [M](verification.ko.md#m) |
| A386 | Trajectory Prediction | [`trajectory.predict`](api-06.ko.md#d25) | [M](verification.ko.md#m) |
| A387 | Path Following | [`trajectory.fromPath`](api-06.ko.md#d25) | [M](verification.ko.md#m) |
| A388 | Noise Motion | [`motion.noise`](api-05.ko.md#d24) | [L](verification.ko.md#l) |
| A389 | Phase Synchronization | [`gait.phaseOffset`](api-06.ko.md#d26) | [M](verification.ko.md#m) |
| A390 | Contact Planning | [`contact.plan`](api-06.ko.md#d27) | [M](verification.ko.md#m) |
| A391 | Reactive Motion | [`motion.follow`](api-05.ko.md#d24) | [L](verification.ko.md#l) |
| A431 | Ragdoll | [`ragdoll.define`](api-07.ko.md#d32) | [N](verification.ko.md#n) |
| A432 | Active Ragdoll | [`controller.track`](api-07.ko.md#d32) | [N](verification.ko.md#n) |
| A433 | PD Controller | [`controller.pd`](api-07.ko.md#d32) | [N](verification.ko.md#n) |
| A434 | Joint Motor | [`dynamics.motor`](api-07.ko.md#d29) | [N](verification.ko.md#n) |
| A435 | Pose Tracking | [`controller.targetPose`](api-07.ko.md#d32) | [N](verification.ko.md#n) |
| A436 | Physical Blending | [`physics.blendPose`](api-07.ko.md#d32) | [N](verification.ko.md#n) |
| A437 | Impact Response | [`dynamics.impulse`](api-07.ko.md#d29) | [N](verification.ko.md#n) |
| A438 | Balance Recovery | [`balance.recover`](api-06.ko.md#d27) | [M](verification.ko.md#m) |
| A439 | Get-up Motion | [`controller.recover`](api-07.ko.md#d32) | [N](verification.ko.md#n) |
| A440 | Muscle Actuation | [`muscle.force`](api-04.ko.md#d21) | [K](verification.ko.md#k) |
| A470 | FACS | [`facial.actionUnit`](api-08.ko.md#d33) | [O](verification.ko.md#o) |
| A471 | Blend Shape | [`deform.morph`](api-04.ko.md#d19) | [K](verification.ko.md#k) |
| A472 | Viseme | [`facial.viseme`](api-08.ko.md#d33) | [O](verification.ko.md#o) |
| A473 | Lip Sync | [`facial.lipSync`](api-08.ko.md#d33) | [O](verification.ko.md#o) |
| A474 | Eye Tracking | [`facial.gaze`](api-08.ko.md#d33) | [O](verification.ko.md#o) |
| A475 | Blink | [`facial.blink`](api-08.ko.md#d33) | [O](verification.ko.md#o) |
| A476 | Jaw Control | [`facial.jaw`](api-08.ko.md#d33) | [O](verification.ko.md#o) |
| A477 | Facial Correctives | [`facial.corrective`](api-08.ko.md#d33) | [O](verification.ko.md#o) |
| A478 | Emotion Blending | [`facial.emotion`](api-08.ko.md#d33) | [O](verification.ko.md#o) |
| A479 | Facial Retargeting | [`facial.retarget`](api-08.ko.md#d33) | [O](verification.ko.md#o) |
| A500 | Motion Matching | [`motionSearch.select`](api-06.ko.md#d28) | [M](verification.ko.md#m) |
| A501 | Pose Search | [`motionFeature.pose`](api-06.ko.md#d28) | [M](verification.ko.md#m) |
| A502 | Motion Graph | [`motionGraph.plan`](extensions.ko.md#synthesis) | [T](verification.ko.md#t) |
| A503 | Motion Field | [`motionField.sample`](extensions.ko.md#synthesis) | [T](verification.ko.md#t) |
| A504 | Motion Warping | [`motion.warp`](api-03.ko.md#d16) | [J](verification.ko.md#j) |
| A505 | Motion Stitching | [`motion.stitch`](api-03.ko.md#d16) | [J](verification.ko.md#j) |
| A506 | Motion Generation | [`motion.generate`](catalog.ko.md#examples) | [T](verification.ko.md#t) |
| A507 | Neural Animation | [`policy.infer`](extensions.ko.md#policy) | [U](verification.ko.md#u) |
| A508 | Learned Controller | [`policy.observe`](extensions.ko.md#policy) | [U](verification.ko.md#u) |
| A534 | CCD | [`solver.ccd`](api-02.ko.md#d10) | [I](verification.ko.md#i) |
| A535 | FABRIK | [`solver.fabrik`](api-02.ko.md#d10) | [I](verification.ko.md#i) |
| A536 | Jacobian | [`solver.jacobian`](api-02.ko.md#d10) | [I](verification.ko.md#i) |
| A537 | Analytical Solver | [`solver.analytical`](api-02.ko.md#d10) | [I](verification.ko.md#i) |
| A538 | Least Squares | [`solver.leastSquares`](api-02.ko.md#d10) | [I](verification.ko.md#i) |
| A539 | PBD | [`solver.pbd`](api-02.ko.md#d10) | [I](verification.ko.md#i) |
| A540 | XPBD | [`solver.xpbd`](api-02.ko.md#d10) | [I](verification.ko.md#i) |
| A541 | Iterative Solver | [`solver.iterations`](api-02.ko.md#d10) | [I](verification.ko.md#i) |

## 통합과 도구

A 13절의 선택적 실행과 피드백은 [상태 경계](semantics.ko.md#state)에서, A 16절의 일곱 가지 기반은 [조립과 교체](contract.ko.md#composition)에서 다룬다.

| 원문 | 비교 대상 | 적용 근거 |
| --- | --- | --- |
| A581 | Unreal Engine | [원자료와 설계 결정](analysis.ko.md#sources) |
| A582 | Houdini | [원자료와 설계 결정](analysis.ko.md#sources) |
| A583 | Blender | [원자료와 설계 결정](analysis.ko.md#sources) |
| A584 | Maya | [원자료와 설계 결정](analysis.ko.md#sources) |
| A585 | Unity | [원자료와 설계 결정](analysis.ko.md#sources) |
| A586 | NVIDIA Omniverse | [원자료와 설계 결정](analysis.ko.md#sources) |
| A587 | Cascadeur | [원자료와 설계 결정](analysis.ko.md#sources) |

## 두 우선순위를 함께 적용한 결과

왼쪽은 원자료의 요청 순서, 오른쪽은 최초 기능과 완성 범위가 다른 경우의 단계다. P0에서 기초 자료와 기존 동작을 보존하고 P1에서 결합하는 경우를 구분했다. 학습은 물리·검색 기준을 확보한 뒤 P4에서 대조한다.

| 원문 | 영역 | 제안 순위 | 연결 단계 |
| --- | --- | :---: | :---: |
| A599 | Skeleton | P0 | P0 |
| A600 | Pose | P0 | P0 |
| A601 | Rigging | P0 | P0→P1 |
| A602 | Deformation | P0 | P0→P1 |
| A603 | Skinning | P0 | P0→P1 |
| A604 | Animation | P1 | P1 |
| A605 | Retargeting | P1 | P1 |
| A606 | Solver | P1 | P0→P1 |
| A607 | Procedural Animation | P1 | P1 |
| A608 | Secondary Motion | P2 | P2 |
| A609 | Facial Animation | P2 | P2 |
| A610 | Locomotion | P2 | P2 |
| A611 | Motion Matching | P2 | P2 |
| A612 | Physical Animation | P3 | P3 |
| A613 | Muscle & Tissue | P3 | P3 |
| A614 | Neural Animation | P3 | P4 |
| B1259 | Transform / Quaternion | P0 | P0 |
| B1260 | Skeleton / Joint | P0 | P0 |
| B1261 | Pose / Weight / Mask | P0 | P0 |
| B1262 | Curve / Signal / Time | P0 | P0 |
| B1263 | Skinning / Morph | P0 | P0→P1 |
| B1264 | Constraint / Kinematics | P0 | P0 |
| B1265 | Solver | P0 | P0→P1 |
| B1266 | Field / Deformation | P1 | P1 |
| B1267 | Rig / Animation Clip | P1 | P1 |
| B1268 | Blending / Retargeting | P1 | P1 |
| B1269 | Trajectory / Motion Warping | P1 | P1 |
| B1270 | Gait / Contact / Balance | P2 | P2 |
| B1271 | Motion Matching | P2 | P2 |
| B1272 | Dynamics / Secondary Motion | P2 | P2 |
| B1273 | Facial / Hair / Cloth | P2 | P2 |
| B1274 | Physical Animation | P3 | P3 |
| B1275 | Muscle / Tissue | P3 | P3 |
| B1276 | Learned Motion | P4 | P4 |

## 두 번째 첨부의 상위 조합

B X의 11개 재사용 행은 [분석](analysis.ko.md)에, B XI의 세 사례는 [데모](demos.ko.md)에 있다. 아래 B XIII의 출발점은 상세 구현에서 같은 결과를 만드는 여러 조각으로 펼쳐진다.

| 원문 | 사례 | 조합의 재료 | 대표 연산 | 시험 |
| --- | --- | --- | --- | --- |
| B1304 | 호흡 애니메이션 | Signal + Pose + Morph | [`motion.breathe`](api-05.ko.md#d24) | [L](verification.ko.md#l) |
| B1305 | 머리카락 움직임 | Skeleton + Dynamics + Constraint | [`strand.simulate`](api-08.ko.md#d34) | [O](verification.ko.md#o) |
| B1306 | 나무 흔들림 | Field + Signal + Pose | [`motion.sway`](api-05.ko.md#d24) | [L](verification.ko.md#l) |
| B1307 | 발 고정 | Contact + Constraint + Solver | [`rig.footPlant`](api-02.ko.md#d07) | [I](verification.ko.md#i) |
| B1308 | 표정 | Weight + Morph + Pose | [`facial.expression`](api-08.ko.md#d33) | [O](verification.ko.md#o) |
| B1309 | 근육 움직임 | Pose + Field + Deformation | [`deform.muscle`](api-04.ko.md#d21) | [K](verification.ko.md#k) |
| B1310 | 절차적 보행 | Trajectory + Gait + Constraint | [`gait.adapt`](api-06.ko.md#d26) | [M](verification.ko.md#m) |
| B1311 | 반동 | Curve + Signal + Pose Delta | [`motion.recoil`](api-05.ko.md#d24) | [L](verification.ko.md#l) |
| B1312 | 로봇 제어 | Kinematics + Constraint + Controller | [`controller.track`](api-07.ko.md#d32) | [N](verification.ko.md#n) |
| B1313 | 천 시뮬레이션 | Geometry + Dynamics + Solver | [`cloth.define`](api-07.ko.md#d31) | [N](verification.ko.md#n) |
| B1314 | 모션 매칭 | Collection + Feature Extraction + Search | [`motionSearch.rank`](api-06.ko.md#d28) | [M](verification.ko.md#m) |
