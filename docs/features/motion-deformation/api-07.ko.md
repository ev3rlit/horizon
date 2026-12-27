# 함수 설계 7 · 동역학과 물리 제어

[전체 설계](contract.ko.md) · [표기와 원본 대응](catalog.ko.md) · [시험 N](verification.ko.md#n) · [이전](api-06.ko.md) · [다음](api-08.ko.md)

[Dynamics](#d29) · [Secondary Motion](#d30) · [Cloth & Soft Body](#d31) · [Physical Animation](#d32)

후보 이름과 값의 관계를 적었다. 작성 시 호출 ID는 첫 인수다. R 기존 경로, P 기본 연산, C 합성·위임, K 계산 방식, E 제작·입출력, O 실행 정책이다. !는 [상태와 시간](semantics.ko.md#state)을 추가로 요구한다.

<a id="d29"></a>

## 29. Dynamics · 동역학

`@everlight/dynamics` · [패키지 계약](packages.ko.md#dynamics) · 문서 B 867~882행

| B행 | 후보와 값 시그니처 | 분류 | 의미 | 조립·제약·실패 |
| ---: | --- | :---: | --- | --- |
| 867 | `dynamics.mass(kg) → Mass` | P | 질량 선언 | 양의 질량과 고정점 분리 |
| 868 | `dynamics.inertia(tensor,frame) → Inertia` | P | 관성 특성 선언 | 질량중심 기준 대칭 양의 정부호 |
| 869 | `dynamics.velocity(vector,frame) → Velocity` | P | 속도 상태 | m/s |
| 870 | `dynamics.angularVelocity(omega,frame) → Spin` | P | 각속도 상태 | rad/s |
| 871 | `dynamics.force(at,vector) → Load` | P | 힘 적용 선언 | 작용점과 N |
| 872 | `dynamics.torque(axis,value) → Torque` | P | 회전력 적용 선언 | N·m, 축 정규화 |
| 873 | `dynamics.impulse(point,momentum,id) → Impulse` | P | 충격량 적용 선언 | N·s, 같은 키 한 번 |
| 874 | `dynamics.gravity(acceleration,mass) → Load` | C | 중력 | 질량과 중력의 곱 |
| 875 | `dynamics.drag(medium,relativeV,area) → Load` | C | 항력 | 상대 운동 반대 방향 |
| 876 | `dynamics.damping(rate,velocity) → Load` | C | 감쇠 | 비음수 감쇠 |
| 877 | `dynamics.friction(pair,mu,normal) → Rule` | C | 마찰 | 마찰 한도와 접선 |
| 878 | `dynamics.spring(a,b,k,rest) → ForcePair` | C | 스프링 관계 | 늘어난 길이에 비례 |
| 879 | `dynamics.motor(joint,target,limits) → Drive` | C | 구동기 | 축과 힘·토크 상한 |
| 880 | `dynamics.integrate(method,loads) → Prediction` | K! | 시간 적분 | 시간 적분만 수행 |
| 881 | `dynamics.predict(loads,horizon) → Prediction` | C! | 다음 상태 예측 | 별도 후보, 외부 효과 0 |
| 882 | `dynamics.step(problem,substeps) → PhysicalFrame` | K! | 시뮬레이션 단계 실행 | 적분·제약·속도 갱신 |

<a id="d30"></a>

## 30. Secondary Motion · 부수 움직임

`@everlight/secondary` · [패키지 계약](packages.ko.md#secondary) · 문서 B 896~905행

| B행 | 후보와 값 시그니처 | 분류 | 의미 | 조립·제약·실패 |
| ---: | --- | :---: | --- | --- |
| 896 | `secondary.springBone(chain,stiffness,goal) → Patch` | C! | 탄성 골격 | 동적 끝점을 관절축에 복원 |
| 897 | `secondary.chain(links,pins) → Problem` | C | 연속 관절 동역학 | 연결 간격과 굽힘 제한 |
| 898 | `secondary.inertia(acceleration,ratio) → Load` | C | 관성 반응 | 기준계 가속도와 반대 |
| 899 | `secondary.followThrough(target,delay) → Patch` | C! | 후속 움직임 | 여진과 수렴 기준 |
| 900 | `secondary.drag(velocity,rate) → Load` | C | 움직임 지연 | 감쇠력으로 전개 |
| 901 | `secondary.wind(field,frame,area) → Load` | C | 바람 반응 | 풍속에서 힘으로 변환 |
| 902 | `secondary.collide(colliders,thickness) → Rules` | C | 충돌 대응 | 표면 판과 간격 검사 |
| 903 | `secondary.limit(chain,angles) → Rules` | C | 움직임 범위 제한 | constraint.limit에 위임 |
| 904 | `secondary.pin(anchor,point) → Rule` | C | 고정점 설정 | 앵커 판과 자유도 |
| 905 | `secondary.reset(reason,initial) → State` | C! | 초기 상태 복원 | 이전 속도·승수 제거 |

<a id="d31"></a>

## 31. Cloth & Soft Body · 천과 연성 물체

`@everlight/cloth` · [패키지 계약](packages.ko.md#cloth) · 문서 B 913~929행

| B행 | 후보와 값 시그니처 | 분류 | 의미 | 조립·제약·실패 |
| ---: | --- | :---: | --- | --- |
| 913 | `cloth.define(K,panels,mass) → Cloth` | P | 천 구조 선언 | 원본 코너와 시뮬레이션 점 구분 |
| 914 | `cloth.pin(anchors,cloth) → Rules` | C | 고정 정점 설정 | 봉제점과 고정점 충돌 검사 |
| 915 | `cloth.stretch(edges,compliance) → Rules` | C | 인장 제약 | 날실·씨실 휴지 길이 |
| 916 | `cloth.shear(cells,compliance) → Rules` | C | 전단 제약 | 전단 방향 지정 |
| 917 | `cloth.bend(faces,compliance) → Rules` | C | 굽힘 제약 | 공유 변과 기준각 |
| 918 | `cloth.seam(sideA,sideB,map) → Rules` | C | 봉제 연결 | 길이 차와 짝 누락 검사 |
| 919 | `cloth.thickness(length,cloth) → Cloth` | C | 충돌 두께 | 양의 접촉 간격 |
| 920 | `cloth.selfCollision(pairs,budget,cloth) → Rules` | K! | 자체 충돌 | 이웃 제외·초과 시 보고 |
| 921 | `cloth.aerodynamics(wind,normals,velocity) → Loads` | C | 공기역학적 반응 | 양면 상대풍과 면적 |
| 922 | `cloth.tether(point,pin,max) → Rule` | C | 고정점 거리 제한 | 최대 길이 단측 제한 |
| 923 | `softBody.define(cells,rest,mass) → SoftBody` | P | 연성 물체 선언 | 방향 있는 유효 셀 |
| 924 | `softBody.elasticity(model,modulus,body) → SoftBody` | C | 탄성 | 단위와 안정 범위 |
| 925 | `softBody.volume(target,body) → Rules` | C | 부피 제약 | 부호 반전 검사 |
| 926 | `softBody.shapeMatching(clusters,rest,current) → Goals` | K | 원래 형상 복원 | 최적 강체와 퇴화 검사 |
| 927 | `softBody.pressure(pressure,surface) → Loads` | C | 내부 압력 | 닫힌 면의 바깥 방향 |
| 928 | `softBody.plasticity(yield,creep,body) → RestState` | C! | 영구 변형 | 소성 변형 판 따로 저장 |
| 929 | `softBody.fracture(threshold,bonds,body) → TopologyRequest` | C! | 파괴 및 분리 | 새 연결은 모델링 승인 후 |

<a id="d32"></a>

## 32. Physical Animation · 물리적 캐릭터 제어

`@everlight/physical-control` · [패키지 계약](packages.ko.md#physical-control) · 문서 B 935~950행

| B행 | 후보와 값 시그니처 | 분류 | 의미 | 조립·제약·실패 |
| ---: | --- | :---: | --- | --- |
| 935 | `ragdoll.define(bodies,joints,map) → Ragdoll` | P | 물리 골격 선언 | 물리 키와 골격 대응 분리 |
| 936 | `ragdoll.fromSkeleton(S,profile) → Ragdoll` | C | 골격 기반 물리 구조 생성 | 질량·충돌체 결정 근거 |
| 937 | `ragdoll.collider(bone,shape,offset) → Collider` | C | 관절별 충돌 형상 설정 | 자기 충돌 그룹 명시 |
| 938 | `ragdoll.joint(bodies,anchors,limits) → Rules` | C | 물리 관절 연결 | 중복 자유도 검사 |
| 939 | `ragdoll.activate(region,mode,body) → Transition` | C! | 물리 제어 활성화 | 해제 시 속도 인계 |
| 940 | `controller.targetPose(L,map) → Goal` | C | 목표 자세 설정 | 물리 관절 기준으로 변환 |
| 941 | `controller.targetVelocity(rates,map) → Goal` | C | 목표 속도 설정 | 목표 속도 단위 확인 |
| 942 | `controller.pd(kp,kd,error,rateError) → Drive` | C | PD 제어기 | 각도 최단 오차와 감쇠 |
| 943 | `controller.pid(gains,error,limit) → Drive` | C! | PID 제어기 | 포화 때 적분 정지 |
| 944 | `controller.stiffness(k,drive) → Drive` | C | 자세 추종 강성 | 축별 비음수 강성 |
| 945 | `controller.damping(d,drive) → Drive` | C | 제어 감쇠 | 축별 비음수 감쇠 |
| 946 | `controller.maxForce(limit,drive) → Drive` | C | 최대 구동력 | 힘과 토크 한도 분리 |
| 947 | `controller.track(goals,state) → Drives` | C! | 목표 상태 추종 | 목표만 읽고 적분은 한 번 |
| 948 | `controller.balance(com,support,limits) → Goals` | C | 균형 제어 | 지지 한계 밖이면 재디딤 |
| 949 | `controller.recover(phase,support,state) → Transition` | C! | 안정 상태 복구 | 넘어짐·일어서기·권한 인계 |
| 950 | `physics.blendPose(mask,physical,animated) → L` | C | 물리 자세와 애니메이션 자세 혼합 | 표시용 혼합, 몸 위치 재확정 금지 |
