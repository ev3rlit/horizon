# 함수 설계 6 · 궤적과 접촉, 모션 검색

[전체 설계](contract.ko.md) · [표기와 원본 대응](catalog.ko.md) · [시험 M](verification.ko.md#m) · [이전](api-05.ko.md) · [다음](api-07.ko.md)

[Trajectory](#d25) · [Gait & Locomotion](#d26) · [Contact & Balance](#d27) · [Motion Matching](#d28)

후보 이름과 값의 관계를 적었다. 작성 시 호출 ID는 첫 인수다. R 기존 경로, P 기본 연산, C 합성·위임, K 계산 방식, E 제작·입출력, O 실행 정책이다. !는 [상태와 시간](semantics.ko.md#state)을 추가로 요구한다.

<a id="d25"></a>

## 25. Trajectory · 이동 궤적

`@everlight/trajectory` · [패키지 계약](packages.ko.md#trajectory) · 문서 B 771~784행

| B행 | 후보와 값 시그니처 | 분류 | 의미 | 조립·제약·실패 |
| ---: | --- | :---: | --- | --- |
| 771 | `trajectory.define(samples,space,clock) → Path` | P | 궤적 선언 | 시각 엄격 증가 |
| 772 | `trajectory.fromPath(path,speed) → Trajectory` | C | 경로에서 궤적 생성 | 호 길이와 시간 대응 |
| 773 | `trajectory.fromVelocity(origin,v,horizon) → Trajectory` | C | 속도에서 궤적 생성 | 속도 m/s와 예측 길이 |
| 774 | `trajectory.predict(p,v,s,a?) → Vec3` | K | 위치·속도와 일정한 가속도로 s초 뒤의 위치 예측 | 예측 판 구분, 확정 이동 없음 |
| 775 | `trajectory.sample(t,path) → Frame` | C | 특정 시점의 위치·방향 조회 | 위치·방향·표본 시점 |
| 776 | `trajectory.velocity(t,path) → Velocity` | C | 이동 속도 조회 | 초당 거리 |
| 777 | `trajectory.acceleration(t,path) → Acceleration` | C | 가속도 조회 | 속도 미분 |
| 778 | `trajectory.curvature(t,path) → Curvature` | C | 곡률 조회 | 정지점 정의 불가 보고 |
| 779 | `trajectory.smooth(locks,radius,path) → Trajectory` | C | 궤적 평활화 | 접촉 앵커와 끝점 보존 |
| 780 | `trajectory.limitSpeed(maxSpeed,path) → Trajectory` | C | 속도 제한 | 길이 대비 시간 하한 |
| 781 | `trajectory.limitAcceleration(maxAccel,path) → Trajectory` | C | 가속도 제한 | 가속 한도와 지연 보고 |
| 782 | `trajectory.project(surface,path) → Trajectory` | C | 지형 또는 공간에 투영 | 지면 판 고정 |
| 783 | `trajectory.blend(w,a,b) → Trajectory` | C | 궤적 혼합 | 시각·공간 재표본 후 합성 |
| 784 | `trajectory.distance(span,path) → Length+Error` | K | 궤적 거리 측정 | 구간 호 길이와 적분 오차 |

<a id="d26"></a>

## 26. Gait & Locomotion · 보행

`@everlight/locomotion` · [패키지 계약](packages.ko.md#locomotion) · 문서 B 798~816행

| B행 | 후보와 값 시그니처 | 분류 | 의미 | 조립·제약·실패 |
| ---: | --- | :---: | --- | --- |
| 798 | `gait.define(limbs,offsets,duty) → Gait` | P | 보행 패턴 선언 | 모든 사지 키 일치 |
| 799 | `gait.phase(t,gait) → Phase` | C | 현재 보행 위상 | 주기 내 [0,1) |
| 800 | `gait.cycle(period,gait) → Gait` | C | 보행 주기 | 양의 초 |
| 801 | `gait.limb(key,foot,chain) → Limb` | C | 보행에 참여하는 사지 정의 | 사지당 말단 지정 |
| 802 | `gait.stride(distance,gait) → Gait` | C | 보폭 설정 | 한 주기 전진 거리 |
| 803 | `gait.frequency(hz,gait) → Gait` | C | 보행 빈도 | 주기와 모순이면 거절 |
| 804 | `gait.dutyFactor(duty,gait) → Gait` | C | 접지 시간 비율 | 접지 비율 0~1 |
| 805 | `gait.phaseOffset(key,offset,gait) → Gait` | C | 사지별 위상 차이 | 위상 단위는 주기 비율 |
| 806 | `gait.stance(phase,duty) → Bool` | C | 접지 단계 계산 | 시작 포함, 이탈 제외 |
| 807 | `gait.swing(phase,duty) → Bool` | C | 공중 이동 단계 계산 | stance의 여집합 |
| 808 | `gait.footTrajectory(arc,start,end,phase) → Point` | C | 발 이동 궤적 생성 | 지지 중 고정, 공중 높이 |
| 809 | `gait.transition(sync,a,b) → GaitPlan` | C! | 보행 패턴 전환 | 남은 지지 시간 보존 |
| 810 | `gait.adapt(speed,slope,gait) → GaitPlan` | C | 속도 및 지형에 따른 조정 | 도달 길이와 보폭 제한 |
| 811 | `locomotion.steer(heading,intent) → Intent` | C | 이동 방향 제어 | 이동 방향과 시선 분리 |
| 812 | `locomotion.turn(yawRate,intent) → Intent` | C | 방향 전환 | 각속도 상한 |
| 813 | `locomotion.stop(decel,state) → Intent` | C | 정지 동작 | 정지 거리와 마지막 지지점 |
| 814 | `locomotion.step(foot,goal,plan) → StepPlan` | C! | 발 디딤 동작 | 디딤 키 한 개 |
| 815 | `trajectory.predict(p,v,s,a) → Vec3` | C | 게임이 정한 가속도로 도약 위치 예측 | 접지와 이륙은 게임 규칙이 결정 |
| 816 | `locomotion.land(impact,support) → Landing` | C! | 착지 동작 | 같은 접촉의 중복 착지 차단 |

### 도약을 게임에서 조립하기

`locomotion.jump`를 제거했다. 이전 호출을 옮길 때는 [궤적 예측](../../../packages/trajectory/src/predict.ts)에 가속도를 직접 넘긴다. 아래 예제는 기존 중력값을 유지한다. 시간이 음수이면 `trajectory.horizon`이 발생한다. 가속도를 생략하면 등속 운동을 예측한다.

```ts
import * as trajectory from '@everlight/trajectory/predict'

const position = trajectory.predict([0, 0, 0], [0, 4, 0], 0.25, [0, -9.80665, 0])
```

`@everlight/trajectory`의 `trajectory.predict`와 같은 함수다. [기린의 점프](../../../examples/giraffe-spin/athletics.js)는 게임이 정한 최고점에서 초기 속도를 구하고, 하강 중에 발밑 지형에 닿으면 착지한다. 점프를 허용할지 여부는 [게임의 행동 선언](../../../examples/giraffe-spin/abilities.ts)이 결정한다.

<a id="d27"></a>

## 27. Contact & Balance · 접촉과 균형

`@everlight/contact` · [패키지 계약](packages.ko.md#contact) · 문서 B 822~836행

| B행 | 후보와 값 시그니처 | 분류 | 의미 | 조립·제약·실패 |
| ---: | --- | :---: | --- | --- |
| 822 | `contact.detect(shapes,query) → Hits` | K | 접촉 감지 | 실제·예측 접촉 구분 |
| 823 | `contact.project(point,surface) → Anchor` | C | 표면 위 접촉점 계산 | 점·법선·표면 판 보존 |
| 824 | `contact.normal(hit) → Normal` | C | 접촉면 법선 조회 | 가역 공간으로 변환 |
| 825 | `contact.lock(anchor,owner) → Lock` | C! | 접촉점 유지 | 지지체 로컬 좌표로 보관 |
| 826 | `contact.release(reason,lock) → Release` | C! | 접촉 해제 | 해당 세대에서 한 번 |
| 827 | `contact.plan(trajectory,gait,hits) → Plan` | C | 미래 접촉 계획 | 시점·사지·지지체 명시 |
| 828 | `contact.predict(plan,horizon) → Forecast` | K | 접촉 발생 예측 | 실제 사건 발행 금지 |
| 829 | `contact.slip(lock,actual) → Length` | C | 미끄러짐 측정 | 접선 방향 상대 이동량 |
| 830 | `contact.supportPolygon(points,plane) → Support` | K | 지지 영역 계산 | 점·선분·볼록 다각형 구분 |
| 831 | `balance.centerOfMass(masses,G) → Point` | C | 무게중심 계산 | kinematics.centerOfMass와 동일 |
| 832 | `balance.project(com,gravity,plane) → Point` | C | 무게중심을 지지면에 투영 | 평행 투영 불가 보고 |
| 833 | `balance.margin(point,support) → Length` | C | 균형 안정 여유 계산 | 안쪽 양수, 바깥 음수 |
| 834 | `balance.adjust(margin,limits,pose) → Rules` | C | 균형을 위한 자세 목표 생성 | 골반과 계획 발의 목표만 |
| 835 | `balance.recover(state,limits) → Intent` | C! | 균형 회복 목표 생성 | 재디딤·손 짚기 우선순위 |
| 836 | `balance.validate(support,state) → Report` | C | 균형 상태 평가 | 정적 여유와 동적 안정 구분 |

<a id="d28"></a>

## 28. Motion Matching · 데이터 기반 모션 검색

`@everlight/motion-search` · [패키지 계약](packages.ko.md#motion-search) · 문서 B 842~857행

| B행 | 후보와 값 시그니처 | 분류 | 의미 | 조립·제약·실패 |
| ---: | --- | :---: | --- | --- |
| 842 | `motionDatabase.define(schema,assets) → DB` | P | 모션 데이터베이스 선언 | 판·표본률·기준 골격 고정 |
| 843 | `motionDatabase.add(clips,db) → DB` | E | 모션 데이터 추가 | 표본 키 유일성 |
| 844 | `motionDatabase.index(method,db) → Index` | K | 검색 인덱스 생성 | 원본 판과 거리 정의 고정 |
| 845 | `motionFeature.pose(joints,G) → Features` | C | 자세 특징 추출 | 루트 상대 위치와 방향 |
| 846 | `motionFeature.velocity(prev,dt,G) → Features` | C | 속도 특징 추출 | 속도 기준 시각 일치 |
| 847 | `motionFeature.trajectory(offsets,path) → Features` | C | 궤적 특징 추출 | 미래 표본의 상대 좌표 |
| 848 | `motionFeature.contact(locks) → Features` | C | 접촉 특징 추출 | 잠금 키와 마스크 |
| 849 | `motionFeature.normalize(stats,features) → Features` | C | 특징 정규화 | 학습 집합 통계 고정, 영 분산 제외 |
| 850 | `motionFeature.weight(scales,features) → Features` | C | 특징별 가중치 | 음수·전부 0 거절 |
| 851 | `motionSearch.query(features,requirements) → Query` | C | 검색 조건 생성 | 스키마와 DB 판 대조 |
| 852 | `motionSearch.distance(query,row) → Cost` | C | 특징 거리 계산 | 항목별 정규화 제곱합 |
| 853 | `motionSearch.filter(query,rows) → Candidates` | C | 후보 필터링 | 금지 태그·필수 접촉 먼저 |
| 854 | `motionSearch.nearest(k,query,index) → Hits` | K | 최근접 모션 검색 | 정확 검색과 동률 대조 |
| 855 | `motionSearch.rank(costs,hits) → Ranking` | C | 후보 순위 결정 | 총비용·자산 키·표본순 |
| 856 | `motionSearch.select(history,ranking) → Selection` | C! | 최종 모션 선택 | 빈 집합 정책과 차선 기록 |
| 857 | `motionSearch.continuity(previous,candidate) → Cost` | C | 기존 모션과의 연속성 평가 | 점프·재선택 벌점 분해 |
