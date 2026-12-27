# 함수 설계 3 · 시간과 동작 전달

[전체 설계](contract.ko.md) · [표기와 원본 대응](catalog.ko.md) · [시험 J](verification.ko.md#j) · [이전](api-02.ko.md) · [다음](api-04.ko.md)

[Curve](#d11) · [Time](#d12) · [Animation Clip](#d13) · [Animation Blending](#d14) · [Retargeting](#d15) · [Root Motion & Motion Warping](#d16)

후보 이름과 값의 관계를 적었다. 작성 시 호출 ID는 첫 인수다. R 기존 경로, P 기본 연산, C 합성·위임, K 계산 방식, E 제작·입출력, O 실행 정책이다. !는 [상태와 시간](semantics.ko.md#state)을 추가로 요구한다.

<a id="d11"></a>

## 11. Curve · 곡선 및 보간

`everlight-engine/curves` · [패키지 계약](packages.ko.md#curves) · 문서 B 369~388행

| B행 | 후보와 값 시그니처 | 분류 | 의미 | 조립·제약·실패 |
| ---: | --- | :---: | --- | --- |
| 369 | `curve.constant(value,domain) → Curve` | C | 상수 곡선 | 한 키와 같은 상수 |
| 370 | `curve.linear(endpoints) → Curve` | R | 선형 곡선 | 동등한 스칼라는 linear 구간 |
| 371 | `curve.step(keys) → Curve` | R | 계단 곡선 | hold에 맞는 키 경계만 |
| 372 | `curve.bezier(points,weights) → Curve` | P | 베지어 곡선 | 시간 역산은 단조 구간만 |
| 373 | `curve.hermite(p0,p1,m0,m1,dt) → Curve` | P | 에르미트 곡선 | 초당 접선에 dt 적용 |
| 374 | `curve.catmullRom(points,knots) → Curve` | C | Catmull-Rom 곡선 | 끝점과 중복 처리 명시 |
| 375 | `curve.bspline(degree,knots,points) → Curve` | K | B-Spline 곡선 | 매듭 수와 차수 검사 |
| 376 | `curve.keyframes(keys) → Curve` | R | 키프레임 기반 곡선 | 기존 track의 키 제한 적용 |
| 377 | `curve.sample(t,curve) → Value` | P | 특정 지점 값 평가 | 끝점과 정의역 정책 명시 |
| 378 | `curve.derivative(side,curve) → Curve` | P | 변화율 계산 | 불연속에서 좌우 구분 |
| 379 | `curve.integral(range,tolerance,curve) → Value+Error` | K | 누적값 계산 | 단위에 매개변수 곱 |
| 380 | `curve.resample(grid,curve) → Keys` | C | 표본 재구성 | 원래 시각 보존 |
| 381 | `curve.smooth(radius,locks,curve) → Curve` | C | 곡선 평활화 | 경계와 보호 키 고정 |
| 382 | `curve.reverse(span,curve) → Curve` | C | 곡선 반전 | 접선 부호도 반전 |
| 383 | `curve.remap(map,curve) → Curve` | C | 입력 범위 재매핑 | 입력축과 값축 구분 |
| 384 | `curve.trim(span,curve) → Curve` | C | 곡선 구간 추출 | 절단 경계에 값과 접선 삽입 |
| 385 | `curve.concat(seam,curves) → Curve` | C | 곡선 연결 | 경계 중복 정책 |
| 386 | `curve.blend(weights,curves) → Curve` | C | 곡선 혼합 | 단위와 정의역 통일 |
| 387 | `curve.simplify(tolerance,curve) → Curve+Loss` | K | 허용 오차 기반 단순화 | 극값·표식 오차 검사 |
| 388 | `curve.fit(samples,metric) → Curve+Error` | K | 표본으로부터 곡선 추정 | 허용 오차와 잔차 반환 |

<a id="d12"></a>

## 12. Time · 시간 변환

`everlight-engine/time` · [패키지 계약](packages.ko.md#time) · 문서 B 394~407행

| B행 | 후보와 값 시그니처 | 분류 | 의미 | 조립·제약·실패 |
| ---: | --- | :---: | --- | --- |
| 394 | `time.offset(delta,t) → Time` | C | 시간 이동 | 같은 시계에서 이동 |
| 395 | `time.scale(rate,origin,t) → Time` | C | 시간 배율 변경 | 원점 기준 유리수 배율 |
| 396 | `time.reverse(span,t) → Time` | C | 역방향 시간 | 끝과 시작 교환 |
| 397 | `time.loop(duration,t) → Time` | R | 반복 | 양의 주기와 loop 경계 |
| 398 | `time.pingPong(duration,t) → Time` | R | 왕복 반복 | pingPong의 반전 지점 단일화 |
| 399 | `time.clamp(range,t) → Time` | C | 시간 범위 제한 | 경계 밖 정지 |
| 400 | `time.normalize(span,t) → Phase` | C | 정규화된 시간 | 길이 0 거절 |
| 401 | `time.quantize(grid,round,t) → Time` | C | 시간 양자화 | 음수와 동률 정책 |
| 402 | `time.remap(curve,t) → TimeMap` | C | 곡선 기반 시간 재매핑 | 비단조는 통과 구간 분할 |
| 403 | `time.phase(period,offset,t) → Phase` | C | 주기 내 위상 계산 | 음수에서도 [0,1) |
| 404 | `time.synchronize(markers,leader,follower) → TimeMap` | C! | 시간 또는 위상 동기화 | 앵커가 없을 때 정책 요구 |
| 405 | `time.resample(from,to,mode) → Sample` | O! | 다른 시계로 표본 변환 | 원본 시각과 나이 보존 |
| 406 | `time.delay(duration,initial,stream) → Stream` | O! | 시간 지연 | 명시 버퍼와 상한 |
| 407 | `time.window(interval,cursor) → Events` | R | 시간 구간 제한 | windowOf에서 시작 제외 |

<a id="d13"></a>

## 13. Animation Clip · 애니메이션 데이터

`@everlight/motion` · [패키지 계약](packages.ko.md#motion) · 문서 B 415~434행

| B행 | 후보와 값 시그니처 | 분류 | 의미 | 조립·제약·실패 |
| ---: | --- | :---: | --- | --- |
| 415 | `clip.define(channels) → Clip` | R | 애니메이션 클립 선언 | clip의 이름 유일성 |
| 416 | `clip.track(unit,keys) → Track` | R | 애니메이션 트랙 선언 | 기존 track 허용 범위 |
| 417 | `clip.channel(key,track) → Channel` | R | 값 채널 선언 | channel 이름 보존 |
| 418 | `clip.keyframe(t,value,ease) → Key` | R | 키프레임 선언 | keyframe의 나가는 구간 |
| 419 | `clip.marker(key,t) → Marker` | R | 동기화 마커 선언 | marker와 표식 위치, 반복은 별도 |
| 420 | `clip.event(marker,payload) → Rule` | C | 이벤트 선언 | 통과 후보만 생성 |
| 421 | `clip.sample(t,clip) → Channels` | R | 클립 표본 평가 | compileClip의 스칼라 표본 |
| 422 | `clip.trim(span,clip) → Clip` | C | 구간 추출 | 경계 키와 마커 이동 |
| 423 | `clip.split(t,clip) → Clips` | C | 클립 분할 | 경계 사건 중복 금지 |
| 424 | `clip.concat(policy,clips) → Clip` | C | 클립 연결 | 시각 재배치와 이음 검증 |
| 425 | `clip.reverse(clip) → Clip` | C | 역재생 클립 생성 | 트랙·마커·접선 방향 반전 |
| 426 | `clip.retime(map,clip) → Clip` | C | 시간 구조 변경 | 다가 역상은 구간별 처리 |
| 427 | `clip.mirror(pairs,clip) → Clip` | C | 대칭 클립 생성 | 이벤트 좌우 의미도 교환 |
| 428 | `clip.extract(channels,clip) → Clip` | C | 특정 트랙 추출 | 원순서 유지 |
| 429 | `clip.merge(clips) → Clip` | R | 트랙 결합 | 중복 채널은 기존 clip에서 실패 |
| 430 | `clip.resample(grid,clip) → Clip+Loss` | C | 표본 주기 변경 | 표식 원시각 유지 |
| 431 | `clip.compress(codec,error,clip) → Blob+Loss` | K | 클립 압축 | 복호 후 관절·접촉 최대 오차 |
| 432 | `clip.reduceKeys(tolerance,clip) → Clip+Loss` | C | 불필요한 키 제거 | curve.simplify와 키 잠금 |
| 433 | `clip.bake(span,rate,source) → Clip+Loss` | E | 계산 결과를 클립으로 저장 | 원본 판과 샘플 조건 |
| 434 | `clip.validate(clip) → Report` | R | 클립 유효성 검사 | compileClip과 확장 채널 검사 |

<a id="d14"></a>

## 14. Animation Blending · 애니메이션 혼합

`@everlight/motion` · [패키지 계약](packages.ko.md#motion) · 문서 B 448~462행

| B행 | 후보와 값 시그니처 | 분류 | 의미 | 조립·제약·실패 |
| ---: | --- | :---: | --- | --- |
| 448 | `animation.blend(weights,motions) → Motion` | C | 애니메이션 가중 혼합 | 같은 시각 자세를 pose.blend |
| 449 | `animation.crossfade(duration,from,to) → Motion` | C! | 시간 기반 전환 | 전환 시작과 중단 시점 저장 |
| 450 | `animation.blendSpace1D(axis,samples) → Motion` | R | 1차원 혼합 공간 | 호환 스칼라 blendTree |
| 451 | `animation.blendSpace2D(points,triangles,input) → Weights` | K | 2차원 혼합 공간 | 삼각형과 바깥 투영 정책 |
| 452 | `animation.blendSpaceND(simplices,point) → Weights` | K | 다차원 혼합 공간 | 퇴화·지원 차원 검사 |
| 453 | `animation.layer(mask,patch,w,motion) → Motion` | C | 레이어 합성 | 시각별 pose.layer |
| 454 | `animation.additive(delta,w,motion) → Motion` | C | 변화량 기반 합성 | 시각별 pose.add |
| 455 | `animation.override(mask,patch,motion) → Motion` | C | 부분 또는 전체 덮어쓰기 | 강도 1인 layer |
| 456 | `animation.transition(condition,curve,a,b) → Motion` | C! | 상태 간 전환 | 중단 정책·활성 전이 명시 |
| 457 | `animation.inertialize(duration,next) → Motion` | K! | 기존 움직임의 관성을 보존하는 전환 | 전환 순간 오프셋과 속도 감쇠 |
| 458 | `animation.synchronize(group,leader,motions) → MotionSet` | C! | 보행 위상 등 동기화 | 위상 지도 공유 |
| 459 | `animation.alignMarkers(markers,source,target) → TimeMap` | C | 마커 기반 시간 정렬 | 대응 누락과 역전 거절 |
| 460 | `animation.select(condition,a,b) → Motion` | C | 조건에 따른 애니메이션 선택 | 선택한 가지에서만 표본 계산 |
| 461 | `animation.sequence(spans,motions) → Motion` | C | 순차 재생 | 구간 나누기와 마커 정책 |
| 462 | `animation.parallel(branches) → MotionSet` | C | 병렬 평가 | 독립 출력 묶음, 스레드 보장 없음 |

<a id="d15"></a>

## 15. Retargeting · 모션 재사용

`@everlight/retarget` · [패키지 계약](packages.ko.md#retarget) · 문서 B 478~490행

| B행 | 후보와 값 시그니처 | 분류 | 의미 | 조립·제약·실패 |
| ---: | --- | :---: | --- | --- |
| 478 | `retarget.map(S1,S2,pairs) → Mapping` | P | 골격 간 관절 대응 | 출발·대상 판과 역할 고정 |
| 479 | `retarget.autoMap(roles,names,S1,S2) → Proposals` | C | 의미·이름 기반 자동 대응 | 동률 후보 자동 확정 금지 |
| 480 | `retarget.chainMap(a,b,axisPolicy) → ChainMap` | C | 관절 사슬 대응 | 호 길이 대응과 여분 관절 |
| 481 | `retarget.alignRest(map,restA,restB) → Alignment` | C | 기본 자세 정렬 | 기준 로컬 차 제거 |
| 482 | `retarget.alignAxes(bases,map) → Alignment` | C | 관절 기준축 정렬 | 축변환의 역과 반사 검사 |
| 483 | `retarget.scaleTranslation(ratio,keys,map) → Mapping` | C | 체형 비율에 따른 이동 조정 | 고관절과 사지 비율 분리 |
| 484 | `retarget.distributeTwist(shares,map) → Mapping` | C | 비틀림 재분배 | 합 1과 축 부호 검사 |
| 485 | `retarget.preserveContact(anchors,map) → Rules` | C | 접촉 위치 유지 | 대상 공간에 다시 풀 목표 생성 |
| 486 | `retarget.pose(map,L1) → L2+Loss` | K | 자세 전달 | 미대응 성분의 기준 자세 선택 |
| 487 | `retarget.clip(map,clip) → Clip+Loss` | E | 애니메이션 전달 | 원시각과 사건 키 유지 |
| 488 | `retarget.motion(map,motion) → Motion` | C! | 연속 모션 전달 | 접촉과 진행 상태 함께 전달 |
| 489 | `retarget.validate(mapping) → Report` | C | 대응 관계 검증 | 필수 역할 누락·중복 쓰기 검사 |
| 490 | `retarget.report(mapping,result) → Report` | C | 누락 및 손실 보고 | 남은 관절과 접촉 잔차 |

<a id="d16"></a>

## 16. Root Motion & Motion Warping

`@everlight/motion` · [패키지 계약](packages.ko.md#motion) · 문서 B 496~508행

| B행 | 후보와 값 시그니처 | 분류 | 의미 | 조립·제약·실패 |
| ---: | --- | :---: | --- | --- |
| 496 | `motion.extractRoot(axes,span,root) → Intent+Residual` | C | 루트 이동량 추출 | 동일 성분 이중 사용 금지 |
| 497 | `motion.removeRoot(extracted,L) → L` | C | 루트 이동 제거 | 추출 변환의 역을 한 번 적용 |
| 498 | `motion.applyRoot(approved,placement) → Placement` | C | 루트 이동 적용 | 승인된 소유자만 배치 합성 |
| 499 | `motion.accumulate(segments) → Rigid` | C | 이동량 누적 | 순환과 역방향 구간순 합성 |
| 500 | `motion.delta(prev,now) → Rigid` | C | 두 시점 사이의 이동량 | 이전 역변환·현재 |
| 501 | `motion.warp(window,target,intent) → Intent` | C | 목표에 맞게 모션 변형 | 충돌 전 남은 구간만 |
| 502 | `motion.orientationWarp(facing,mask,L) → L` | C | 이동 방향 보정 | 상체·발 방향 보정 |
| 503 | `motion.strideWarp(ratio,anchors,L) → L+Rules` | C | 보폭 보정 | 잠근 발을 다시 해결 |
| 504 | `motion.distanceMatch(distance,branch,curve) → Time` | K | 이동 거리 기반 시간 결정 | 단조 구간의 역과 정지 정책 |
| 505 | `motion.speedMatch(desired,observed) → Rate` | C | 목표 속도에 맞게 모션 조정 | 분모 0일 때 정지 규칙 |
| 506 | `motion.align(source,target,motion) → Motion` | C | 시작·종료 위치 정렬 | 회전과 위치를 동일 축으로 |
| 507 | `motion.stitch(seam,clips) → Motion` | C | 여러 모션의 연결 | 정렬·관성 전환·사건 중복 검사 |
| 508 | `motion.project(path,plane,intent) → Intent` | C | 경로 또는 평면에 투영 | 접선이 없으면 거절 |
