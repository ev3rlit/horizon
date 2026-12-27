# 함수 설계 5 · 장과 신호, 절차적 모션

[전체 설계](contract.ko.md) · [표기와 원본 대응](catalog.ko.md) · [시험 L](verification.ko.md#l) · [이전](api-04.ko.md) · [다음](api-06.ko.md)

[Field](#d22) · [Signal](#d23) · [Procedural Motion](#d24)

후보 이름과 값의 관계를 적었다. 작성 시 호출 ID는 첫 인수다. R 기존 경로, P 기본 연산, C 합성·위임, K 계산 방식, E 제작·입출력, O 실행 정책이다. !는 [상태와 시간](semantics.ko.md#state)을 추가로 요구한다.

<a id="d22"></a>

## 22. Field · 공간적 영향

`everlight-engine/field` · [패키지 계약](packages.ko.md#field) · 문서 B 679~698행

| B행 | 후보와 값 시그니처 | 분류 | 의미 | 조립·제약·실패 |
| ---: | --- | :---: | --- | --- |
| 679 | `field.constant(value,domain) → Field` | C | 균일 필드 | 범위와 단위 지정 |
| 680 | `field.scalar(grid,space,unit) → Field` | R | 스칼라 필드 | 기존 XZ 스칼라 격자 |
| 681 | `field.vector(components,frame) → Field` | P | 벡터 필드 | 각 성분의 차원 일치 |
| 682 | `field.distance(source,metric) → Field` | K | 거리 필드 | 공간 거리와 표면 거리 구분 |
| 683 | `field.signedDistance(closedSurface,sign) → Field` | K | 부호 있는 거리 필드 | 폐쇄·내외부 기준 검사 |
| 684 | `field.gradient(stencil,field) → Field` | K | 공간 변화율 | 길이로 나눈 단위, 경계 명시 |
| 685 | `field.divergence(stencil,vectorField) → Field` | K | 벡터장 발산 | 같은 좌표계의 대각 미분 합 |
| 686 | `field.curl(stencil,vectorField) → Field` | K | 벡터장 회전 | 3차원 회전 방향과 축 |
| 687 | `field.noise(seed,scale,space) → Field` | P | 노이즈 필드 | 위치·시각·시드 고정 |
| 688 | `field.radial(center,profile) → Field` | C | 방사형 필드 | 중심 방향의 영점 처리 |
| 689 | `field.directional(axis,strength) → Field` | C | 방향성 필드 | 단위 방향과 크기 구분 |
| 690 | `field.vortex(axis,core,falloff) → Field` | C | 소용돌이 필드 | 중심축의 속도 상한 |
| 691 | `field.falloff(metric,curve,field) → Field` | C | 거리에 따른 감쇠 | 반경 0 검사 |
| 692 | `field.sample(point,field) → Sample` | R | 공간 위치에서 평가 | XZ는 sampleField, 3D는 확장 |
| 693 | `field.transform(X,field) → Field` | P | 필드 공간 변환 | 좌표 역매핑과 값 역할별 변환 |
| 694 | `field.warp(displacement,field) → Field` | C | 다른 필드로 공간 왜곡 | 변위의 길이 단위 필수 |
| 695 | `field.mask(mask,field) → Field` | C | 영향 범위 제한 | 동일 정의역·판 |
| 696 | `field.blend(weight,a,b) → Field` | C | 필드 혼합 | 좌표·단위·시계 일치 |
| 697 | `field.advect(velocity,field) → Field` | K! | 벡터장을 따라 값 이동 | 역추적 스텝과 경계 유출량 |
| 698 | `field.integrate(region,field) → Integral+Error` | K | 필드 누적 계산 | 면적·부피·오차 단위 |

<a id="d23"></a>

## 23. Signal · 시간에 따른 신호

`everlight-engine/signals` · [패키지 계약](packages.ko.md#signals) · 문서 B 720~739행

| B행 | 후보와 값 시그니처 | 분류 | 의미 | 조립·제약·실패 |
| ---: | --- | :---: | --- | --- |
| 720 | `signal.constant(quantity,clock) → Signal` | C | 상수 신호 | 값·범위·시계 선언 |
| 721 | `signal.sine(hz,phase,amp) → Signal` | C | 사인파 | t초에 sin(2πft+φ) |
| 722 | `signal.cosine(hz,phase,amp) → Signal` | C | 코사인파 | sine과 위상 π/2 차 |
| 723 | `signal.triangle(hz,phase) → Signal` | C | 삼각파 | 절점에서 기울기 구분 |
| 724 | `signal.sawtooth(hz,phase) → Signal` | C | 톱니파 | 주기 끝을 시작에 귀속 |
| 725 | `signal.pulse(width,hz,phase) → Signal` | C | 펄스 신호 | 폭과 경계 포함 방향 |
| 726 | `signal.noise(seed,hz,clock) → Signal` | C | 시간 기반 노이즈 | 표본 순서 독립 |
| 727 | `signal.oscillator(waveform,clock,params) → Signal` | P | 주기적 신호 생성 | 위상 초기값 명시 |
| 728 | `signal.envelope(curve,span,signal) → Signal` | C | 신호 강도 변화 | 시각별 진폭 계수 |
| 729 | `signal.phaseShift(radians,signal) → Signal` | C | 위상 이동 | 위상 단위 확인 |
| 730 | `signal.frequency(hz,oscillator) → Signal` | C! | 주파수 설정 | 가변 주파수의 위상 누적 |
| 731 | `signal.amplitude(amount,signal) → Signal` | C | 진폭 설정 | 출력 단위 재계산 |
| 732 | `signal.modulate(modulator,signal) → Signal` | C | 다른 신호로 변조 | 무차원 게인 또는 명시 변환 |
| 733 | `signal.sampleHold(cadence,initial,signal) → Signal` | O! | 표본 유지 | hold와 허용 나이 |
| 734 | `signal.lowPass(cutoff,signal) → Signal` | C! | 저주파 통과 필터 | 양의 차단 주파수와 초기값 |
| 735 | `signal.highPass(cutoff,signal) → Signal` | C! | 고주파 통과 필터 | 원 신호에서 동기 저역값 제거 |
| 736 | `signal.smooth(halfLife,signal) → Signal` | C! | 신호 평활화 | 반감기와 초기값 |
| 737 | `signal.derivative(signal) → Signal` | C! | 변화율 | 이전 표본 차와 실제 시간차 |
| 738 | `signal.integrate(initial,signal) → Signal` | C! | 누적값 | 적분 규칙·단위·재개 값 |
| 739 | `signal.resample(clock,policy,signal) → Signal` | O! | 시계 간 표본 변환 | 시계 대응과 미래값 정책 |

<a id="d24"></a>

## 24. Procedural Motion · 절차적 모션

`@everlight/procedural-motion` · [패키지 계약](packages.ko.md#procedural-motion) · 문서 B 747~761행

| B행 | 후보와 값 시그니처 | 분류 | 의미 | 조립·제약·실패 |
| ---: | --- | :---: | --- | --- |
| 747 | `motion.oscillate(signal,axis,mask) → L` | C | 주기적 움직임 | 운동축과 자세 단위 연결 |
| 748 | `motion.sway(wind,flexibility,mask) → Delta` | C | 흔들림 | 바람을 굽힘각으로 변환 |
| 749 | `motion.breathe(phase,profile,chest) → Delta+Coeffs` | C | 호흡 움직임 | 흉부와 모프의 위상 공유 |
| 750 | `motion.follow(target,gain,limits) → Motion` | C! | 대상 추종 | 최대 속도 제한 |
| 751 | `motion.lag(delay,source) → Motion` | C! | 지연 추종 | 지연 이력과 초기 자세 |
| 752 | `motion.spring(stiffness,drag,target) → Motion` | C! | 탄성 움직임 | 위치와 속도 복원 |
| 753 | `motion.noise(seed,amplitude,mask) → Delta` | C | 불규칙한 움직임 | 관절 키별로 시드 분리 |
| 754 | `motion.recoil(impulse,curve,axis) → Delta` | C! | 반동 | 발사 키당 한 펄스 |
| 755 | `motion.shake(seed,envelope,axes) → Delta` | C | 진동 | 카메라와 본체 채널 분리 |
| 756 | `motion.anticipate(span,curve,target) → Motion` | C | 움직임 전 예비 동작 | 예비 동작 구간 명시 |
| 757 | `motion.overshoot(peak,curve,motion) → Motion` | C | 목표 초과 후 복귀 | 목표 초과 한도 |
| 758 | `motion.settle(damping,target) → Motion` | C! | 안정 상태 복귀 | 정지 오차와 시간 상한 |
| 759 | `motion.propagate(chain,delay,source) → Motion` | C! | 계층을 따라 움직임 전달 | 마디별 지연과 경계 상태 |
| 760 | `motion.phaseOffset(offsets,signal) → Signals` | C | 대상별 위상 차이 적용 | 관절 키별 위상 |
| 761 | `motion.distribute(weights,delta,chain) → Patch` | C | 움직임을 여러 관절에 분산 | 총 각도 보존 |
