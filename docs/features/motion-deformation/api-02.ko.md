# 함수 설계 2 · 자세와 리그, 제약 해결

[전체 설계](contract.ko.md) · [표기와 원본 대응](catalog.ko.md) · [시험 I](verification.ko.md#i) · [이전](api-01.ko.md) · [다음](api-03.ko.md)

[Pose](#d05) · [Mask & Weight](#d06) · [Rig](#d07) · [Constraint](#d08) · [Kinematics](#d09) · [Solver](#d10)

후보 이름과 값의 관계를 적었다. 작성 시 호출 ID는 첫 인수다. R 기존 경로, P 기본 연산, C 합성·위임, K 계산 방식, E 제작·입출력, O 실행 정책이다. !는 [상태와 시간](semantics.ko.md#state)을 추가로 요구한다.

<a id="d05"></a>

## 5. Pose · 자세 생성과 합성

`@everlight/pose` · [패키지 계약](packages.ko.md#pose) · 문서 B 149~175행

| B행 | 후보와 값 시그니처 | 분류 | 의미 | 조립·제약·실패 |
| ---: | --- | :---: | --- | --- |
| 149 | `pose.rest(S) → L` | C | 기본 자세 생성 | 영 구동과 선언한 기준 TRS 구분 |
| 150 | `pose.identity(S) → L` | C | 항등 로컬 변환 자세 | 모든 행 이동 0·회전 항등·배율 1 |
| 151 | `pose.fromTransforms(S,locals) → L` | P | 변환 집합에서 자세 생성 | 한 키 한 행 검사 |
| 152 | `pose.sample(boundClip,t) → Patch+Coeffs` | P | 애니메이션에서 자세 추출 | 누락 성분 비트 유지 |
| 153 | `pose.drive(channels,S) → L` | C | 입력 신호로 자세 구동 | 기존 Pose<C>와 외부 포트 연결 |
| 154 | `pose.get(key,L) → TRS` | C | 특정 관절 자세 조회 | 부모 기준으로 읽기 |
| 155 | `pose.set(key,TRS,L) → L` | C | 특정 관절 자세 교체 | 자손의 누적값 무효화 |
| 156 | `pose.patch(patch,L) → L` | C | 부분 자세 적용 | fill과 같은 성분 규칙 |
| 157 | `pose.fill(Patch,L) → L` | P | 누락된 관절 자세 채우기 | 누락만 L에서 복사 |
| 158 | `pose.extract(mask,L) → Patch` | C | 부분 자세 추출 | 선택한 성분만 포함 |
| 159 | `pose.mix(w,target,L) → L` | C | 두 자세 혼합 | layer로 전개 |
| 160 | `pose.blend(weights,L[]) → L` | K | 여러 자세 가중 혼합 | 양수 합·회전 기준·동률 고정 |
| 161 | `pose.layer(mask,patch,w,L) → L` | C | 부분 자세 레이어 적용 | 존재하는 성분만 혼합 |
| 162 | `pose.delta(ref,L) → Delta` | P | 기준 자세와의 변화량 계산 | 기준 키와 양의 배율비 |
| 163 | `pose.add(delta,w,L) → L` | P | 변화량 합성 | 오른쪽 회전 곱 |
| 164 | `pose.subtract(delta,L) → L` | C | 자세 변화량 제거 | 역회전·역비로 전체 변화 제거 |
| 165 | `pose.scaleDelta(w,delta) → Delta` | C | 변화량 크기 조절 | 회전 항등에서 보간 |
| 166 | `pose.mask(mask,L) → Patch` | C | 마스크 기반 자세 제한 | extract와 동일, 0은 누락 |
| 167 | `pose.mirror(map,plane,L) → L` | C | 대칭 자세 생성 | 기준축과 로컬 프레임 복원 |
| 168 | `pose.forward(L) → G` | K | 로컬 자세에서 해결된 자세 생성 | 부모 우선 누적 아핀 |
| 169 | `pose.toLocal(G) → L` | P | 해결된 자세에서 로컬 자세 복원 | 전단·특이 부모 실패 |
| 170 | `pose.at(key,G) → X` | C | 특정 관절의 공간 변환 조회 | 키와 골격 판 대조 |
| 171 | `pose.distance(metric,L,L) → Cost` | C | 자세 사이의 거리 측정 | 관절별 단위 정규화 |
| 172 | `pose.velocity(prev,dt,L) → Velocity` | C | 두 시점 자세의 변화율 계산 | 각속도는 상대 회전 로그의 두 배 |
| 173 | `pose.predict(velocity,horizon,L) → L` | C | 미래 자세 예측 | 외삽 한도 필수 |
| 174 | `pose.normalize(L) → L` | C | 회전 등 자세 표현 정규화 | 단위 회전 복구 범위 기록 |
| 175 | `pose.validate(S,L) → Report` | C | 자세 유효성 검사 | 누락·중복·비유한 값 검사 |

<a id="d06"></a>

## 6. Mask & Weight · 가중치와 마스크

`everlight-engine/weights` · [패키지 계약](packages.ko.md#weights) · 문서 B 193~208행

| B행 | 후보와 값 시그니처 | 분류 | 의미 | 조립·제약·실패 |
| ---: | --- | :---: | --- | --- |
| 193 | `weight.constant(domain,w) → Weights` | C | 균일 가중치 | 단위 구간과 키 판 |
| 194 | `weight.fromAttribute(attr,domain) → Weights` | C | 속성 기반 가중치 | 정의역이 다르면 매핑 요구 |
| 195 | `weight.fromDistance(metric,falloff,points) → Scores` | C | 거리 기반 가중치 | 거리 단위와 반경 검사 |
| 196 | `weight.fromField(field,samples) → Scores` | C | 공간 필드 기반 가중치 | 위치와 표본 시점 고정 |
| 197 | `weight.normalize(groups,locks,scores) → Weights` | C | 가중치 정규화 | 고정 몫 보존, 남은 합 0 검사 |
| 198 | `weight.clamp(lo,hi,weights) → Weights` | C | 가중치 범위 제한 | 직접 지정한 범위만 절단 |
| 199 | `weight.smooth(adjacency,passes,weights) → Weights` | K | 가중치 평활화 | 동기식 이웃 갱신과 경계 고정 |
| 200 | `weight.threshold(min,weights) → Keys` | C | 임계값 기반 선택 | 하한 포함 |
| 201 | `weight.prune(curve,weights) → Weights` | C | 작은 가중치 제거 | 허용 범위 재검사 |
| 202 | `weight.remap(count,locks,weights) → Draft+Loss` | C | 가중치 범위 변환 | 동률 키순, 원본 보존 |
| 203 | `weight.transfer(correspondence,weights) → Draft+Loss` | C | 다른 대상에 가중치 전달 | 부모 계수 합 1 |
| 204 | `mask.fromSelection(keys,domain) → Mask` | C | 선택 집합에서 마스크 생성 | 선택 1, 나머지 0 |
| 205 | `mask.fromHierarchy(root,S) → Mask` | C | 계층 기반 마스크 생성 | 자기 포함 하위 트리 |
| 206 | `mask.invert(domain,mask) → Mask` | C | 마스크 반전 | 전체 집합에서 1−w |
| 207 | `mask.feather(radius,adjacency,mask) → Mask` | C | 마스크 경계 완화 | 경계에서 감쇠 |
| 208 | `mask.combine(op,a,b) → Mask` | C | 마스크 결합 | max·min·선택 차집합 |

<a id="d07"></a>

## 7. Rig · 제어 구조

`@everlight/rigging` · [패키지 계약](packages.ko.md#rigging) · 문서 B 226~255행

| B행 | 후보와 값 시그니처 | 분류 | 의미 | 조립·제약·실패 |
| ---: | --- | :---: | --- | --- |
| 226 | `rig.define(S,parts) → RigSpec` | P | 리그 선언 | 제어 키 공간과 출력 선언 |
| 227 | `rig.control(key,frame,rest) → Control` | P | 제어점 선언 | 입력 핸들과 관절 구분 |
| 228 | `rig.parameter(name,range,unit) → Param` | C | 제어 매개변수 선언 | 기본값 범위 검사 |
| 229 | `rig.channel(param,clock) → Channel` | C | 제어 채널 선언 | 공급자 1개 |
| 230 | `rig.bind(target,driver,rig) → RigSpec` | P | 제어점과 대상 연결 | 쓰기 충돌 검사 |
| 231 | `rig.drive(values,rig) → RigInput` | C | 값으로 제어 채널 구동 | 단위·시계·공개 포트 |
| 232 | `rig.map(channel,curve,target) → Driver` | C | 제어값과 관절 변화 대응 | 시간 대신 제어값 축 사용 |
| 233 | `rig.space(parent,offset) → Frame` | C | 제어 공간 정의 | 공간 의존성 등록 |
| 234 | `rig.switchSpace(newFrame,anchor,control) → Control` | C! | 제어 기준 공간 전환 | 전환 직전 월드값 보존 |
| 235 | `rig.group(keys,rig) → Group` | C | 제어점 그룹 구성 | 그룹 참조는 멤버로 전개 |
| 236 | `rig.mirror(pairs,rig) → RigSpec` | C | 대칭 리그 생성 | 관절과 제어 키 함께 대칭 |
| 237 | `rig.expose(ports,rig) → RigSpec` | C | 외부 제어 인터페이스 공개 | 비공개 경로 차단 |
| 238 | `rig.compose(parts) → RigSpec` | C | 여러 리그 결합 | 범위 분리 후 관계 병합 |
| 239 | `rig.evaluate(input,L,rig) → RigFrame` | C | 제어값에서 자세 계산 | 제약 목록과 기준 자세를 분리 |
| 240 | `rig.bake(frames,range,rig) → Clip+Loss` | E | 리그 결과를 애니메이션으로 변환 | 새 자산에 해를 기록 |
| 241 | `rig.validate(rig) → Report` | C | 리그 계약 검증 | 미등록 제어와 순환 진단 |
| 247 | `rig.footRoll(phase,pivots,rig) → RigSpec` | C | 발뒤꿈치·발가락 회전 제어 | 뒤꿈치→발볼→발끝 |
| 248 | `rig.fingerCurl(curl,chain,rig) → RigSpec` | C | 손가락 굽힘 | 마디별 제한각 |
| 249 | `rig.spineBend(curve,spine,rig) → RigSpec` | C | 척추 굽힘 | 호 길이 가중 분산 |
| 250 | `rig.twistDistribution(axis,shares,rig) → RigSpec` | C | 비틀림 분산 | 총 비틀림과 부호 보존 |
| 251 | `rig.stretchLimb(ratio,chain,rig) → RigSpec` | C | 사지 길이 조정 | 길이 갱신 뒤 IK 재검사 |
| 252 | `rig.ikFkBlend(w,fk,ik) → RigFrame` | C | IK와 FK 자세 혼합 | 혼합 뒤 필수 접촉 재검사 |
| 253 | `rig.lookAt(joint,target,rig) → RigSpec` | C | 시선 제어 | aim 제약을 추가 |
| 254 | `rig.footPlant(feet,surface,rig) → RigSpec` | C | 지면에 발 고정 | 접촉 잠금과 위치·방향 제약 |
| 255 | `rig.corrective(feature,curve,rig) → RigSpec` | C | 자세에 따른 보정 제어 | 자세 특징을 보정 계수로 |

<a id="d08"></a>

## 8. Constraint · 제약 조건

`everlight-engine/constraints` · [패키지 계약](packages.ko.md#constraints) · 문서 B 265~292행

| B행 | 후보와 값 시그니처 | 분류 | 의미 | 조립·제약·실패 |
| ---: | --- | :---: | --- | --- |
| 265 | `constraint.position(point,target) → Rule` | P | 위치 제약 | 위치 오차 m |
| 266 | `constraint.rotation(joint,goal) → Rule` | P | 회전 제약 | 최단 회전각 rad |
| 267 | `constraint.transform(frame,target) → Rules` | C | 공간 변환 제약 | 위치·회전 허용치 분리 |
| 268 | `constraint.distance(a,b,length) → Rule` | P | 거리 유지 | 거리 차 m |
| 269 | `constraint.angle(a,b,angle) → Rule` | P | 각도 유지 | 지정 축의 각도 rad |
| 270 | `constraint.axis(frame,axis) → Rule` | P | 특정 축으로 움직임 제한 | 자유축 이외 성분 제거 |
| 271 | `constraint.plane(point,plane) → Rule` | P | 평면 제약 | 부호 거리와 허용 측 |
| 272 | `constraint.aim(axis,target,up) → Rule` | P | 목표 방향 제약 | 일치 목표의 영 방향 검사 |
| 273 | `constraint.parent(parent,offset,child) → Rules` | C | 부모 변환 추종 | 추종과 계층 편집 구분 |
| 274 | `constraint.limit(dof,min,max) → Rule` | P | 이동·회전 범위 제한 | 범위 밖 위반량만 |
| 275 | `constraint.hinge(a,b,axis,range) → Rules` | C | 경첩 운동 제약 | 한 회전 자유도 유지 |
| 276 | `constraint.ballSocket(a,b,cone) → Rules` | C | 구형 관절 제약 | 앵커 일치와 원뿔각 |
| 277 | `constraint.pole(chain,pole) → Rule` | P | 관절 굽힘 방향 제약 | 굽힘 평면을 선택 |
| 278 | `constraint.path(point,path,u) → Rule` | C | 경로 추종 | 경로 매개변수 고정 여부 |
| 279 | `constraint.surface(point,surface,gap) → Rule` | C | 표면 접촉 | 표면 판·원점과 여유 |
| 280 | `constraint.collision(shapes,thickness) → Rule` | P | 충돌 및 관통 방지 | 한쪽 부등식과 쌍 키 |
| 281 | `constraint.balance(com,support,margin) → Rule` | C | 균형 유지 | 지지 영역 안쪽 거리 |
| 282 | `constraint.symmetry(pairs,plane) → Rules` | C | 대칭 관계 유지 | 반사된 지점과 축 |
| 283 | `constraint.volume(cell,restVolume) → Rule` | P | 부피 보존 | 부호 있는 부피 차 m³ |
| 284 | `constraint.stretch(edge,ratio) → Rule` | C | 길이 변화 제한 | 정지 길이로 정규화 |
| 285 | `constraint.bend(faces,restAngle) → Rule` | P | 굽힘 제약 | 공유 변의 이면각 |
| 286 | `constraint.twist(frame,axis,range) → Rule` | P | 비틀림 제약 | 축 회전 구간 |
| 287 | `constraint.weight(w,rule) → Rule` | C | 제약 가중치 | 연성 목표의 비용만 조절 |
| 288 | `constraint.priority(tier,rule) → Rule` | C | 제약 우선순위 | 강제 조건과 우선순위 구분 |
| 289 | `constraint.compliance(alpha,rule) → Rule` | C | 제약의 유연성 | XPBD용 차원 있는 유연도 |
| 290 | `constraint.tolerance(eps,rule) → Rule` | C | 허용 오차 | 잔차와 같은 단위 |
| 291 | `constraint.enable(condition,rule) → Rule` | C | 조건부 활성화 | 비활성 이유 보관 |
| 292 | `constraint.residual(state,rule) → Residual` | P | 제약 오차 측정 | 원 단위와 정규화 오차 |

<a id="d09"></a>

## 9. Kinematics · 운동학

`@everlight/kinematics` · [패키지 계약](packages.ko.md#kinematics) · 문서 B 318~330행

| B행 | 후보와 값 시그니처 | 분류 | 의미 | 조립·제약·실패 |
| ---: | --- | :---: | --- | --- |
| 318 | `kinematics.forward(L) → G` | C | 순운동학 | pose.forward와 동일 |
| 319 | `kinematics.inverse(problem,method) → Solution` | C | 역운동학 | solver.solve로 위임 |
| 320 | `kinematics.twoBone(chain,pole) → ChainSpec` | R | 두 뼈 기반 IK | twoBone의 강체 두 마디 |
| 321 | `kinematics.chain(joints,goals) → Problem` | C | 관절 사슬 IK 문제 구성 | 연결이 끊기면 실패 |
| 322 | `kinematics.fullBody(dofs,goals,limits) → Problem` | C | 전신 IK 문제 구성 | 공유 골반 변수 하나 |
| 323 | `kinematics.spline(chain,curve,up) → Problem` | C | 곡선 기반 IK | 호 길이와 회전 연속성 |
| 324 | `kinematics.jacobian(state,dofs,rules) → Matrix` | K | 관절 변화에 대한 미분 관계 | 행별 단위와 열 순서 |
| 325 | `kinematics.endEffector(chain) → Key` | C | 말단 제어점 조회 | 말단 하나 확인 |
| 326 | `kinematics.reachability(chain,goal) → Interval+Error` | C | 목표 도달 가능성 평가 | 제한 고려 여부를 보고 |
| 327 | `kinematics.workspace(limits,sampler) → Region` | K | 관절의 도달 가능 공간 | 근삿값과 표본 해상도 기록 |
| 328 | `kinematics.centerOfMass(masses,G) → Point` | C | 무게중심 계산 | 양수 총질량으로 나눔 |
| 329 | `kinematics.velocity(J,rates) → Velocity` | C | 운동학적 속도 계산 | 공간 일치 후 J·dq |
| 330 | `kinematics.acceleration(J,Jdot,rates,accel) → Acceleration` | C | 운동학적 가속도 계산 | J·ddq와 Jdot·dq 합 |

<a id="d10"></a>

## 10. Solver · 문제 해결

`everlight-engine/solver` · [패키지 계약](packages.ko.md#solver) · 문서 B 338~357행

| B행 | 후보와 값 시그니처 | 분류 | 의미 | 조립·제약·실패 |
| ---: | --- | :---: | --- | --- |
| 338 | `solver.define(space,parts) → Problem` | P | 해결 문제 선언 | 변수·조건·단위 묶음 |
| 339 | `solver.variable(key,dof,bounds) → Variable` | P | 해결 대상 변수 선언 | 고정 자유도 제외 |
| 340 | `solver.objective(metric,target) → Objective` | P | 최적화 목표 선언 | 잔차 척도 선언 |
| 341 | `solver.constraints(rules,problem) → Problem` | C | 제약 조건 연결 | 안정 키로 중복 검사 |
| 342 | `solver.initial(state,problem) → Problem` | C | 초기 상태 설정 | 초기값 범위 검사 |
| 343 | `solver.analytical(model) → Method` | K | 해석적 해결 방법 | 지원한 닫힌 해만 |
| 344 | `solver.ccd(order) → Method` | K | CCD 알고리즘 선택 | 회전 사슬 말단에서 역순 |
| 345 | `solver.fabrik(lengths,pins) → Method` | K | FABRIK 알고리즘 선택 | 왕복 사슬 투영 |
| 346 | `solver.jacobian(step,damping) → Method` | K | Jacobian 기반 해결 | 도함수와 스텝 제한 |
| 347 | `solver.leastSquares(regularization) → Method` | K | 최소제곱 해결 | 단위 보정과 랭크 결손 진단 |
| 348 | `solver.pbd(passes) → Method` | K | 위치 기반 동역학 | 위치 투영과 반복 수 고정 |
| 349 | `solver.xpbd(dt,compliance) → Method` | K | 확장 위치 기반 동역학 | 제약별 승수와 하위 스텝 |
| 350 | `solver.iterations(n,method) → Method` | C | 반복 횟수 설정 | 양의 상한 필수 |
| 351 | `solver.tolerance(limits,method) → Method` | C | 수렴 허용 오차 | 단위별 종료 기준 |
| 352 | `solver.damping(damping,method) → Method` | C | 수치적 감쇠 설정 | 지원 방식에서만 적용 |
| 353 | `solver.warmStart(cache,problem) → Problem` | C! | 이전 해 활용 | 동일 판과 간격만 허용 |
| 354 | `solver.solve(method,problem) → Solution` | K | 문제 해결 | 상태·잔차·종료 사유 반환 |
| 355 | `solver.residual(key,solution) → Residual` | C | 잔차 조회 | 원 조건으로 역추적 |
| 356 | `solver.convergence(solution) → Status` | C | 수렴 상태 조회 | 수렴·정체·불능·한도 구분 |
| 357 | `solver.diagnostics(solution) → Report` | C | 실패 및 충돌 원인 조회 | 활성 조건과 충돌 집합 |
