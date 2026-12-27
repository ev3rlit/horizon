# 함수 설계 1 · 공간과 골격

[전체 설계](contract.ko.md) · [표기와 원본 대응](catalog.ko.md) · [시험 H](verification.ko.md#h) · [다음](api-02.ko.md)

[Transform](#d01) · [Quaternion](#d02) · [Skeleton](#d03) · [Joint Selection](#d04)

후보 이름과 값의 관계를 적었다. 작성 시 호출 ID는 첫 인수다. R 기존 경로, P 기본 연산, C 합성·위임, K 계산 방식, E 제작·입출력, O 실행 정책이다. !는 [상태와 시간](semantics.ko.md#state)을 추가로 요구한다.

<a id="d01"></a>

## 1. Transform · 공간 변환

`everlight-engine/spatial` · [패키지 계약](packages.ko.md#spatial) · 문서 B 19~38행

| B행 | 후보와 값 시그니처 | 분류 | 의미 | 조립·제약·실패 |
| ---: | --- | :---: | --- | --- |
| 19 | `transform.identity(F) → X[F,F]` | P | 항등 변환 | 단위와 축을 보존 |
| 20 | `transform.translation(v:F) → X[F,F]` | P | 이동 변환 생성 | 길이 단위 확인 |
| 21 | `transform.rotation(q) → Rigid` | P | 회전 변환 생성 | 단위 회전만 |
| 22 | `transform.scale(s3) → Affine` | P | 크기 변환 생성 | 0 성분은 역변환 불가로 표시 |
| 23 | `transform.trs(t,q,s) → TRS` | P | 이동·회전·크기 결합 | 열벡터 T·R·S |
| 24 | `transform.compose(X[B,C],X[A,B]) → X[A,C]` | P | 공간 변환 합성 | 오른쪽부터 적용 |
| 25 | `transform.inverse(X[A,B]) → X[B,A]` | P | 역변환 | 특이 판정 후 역산 |
| 26 | `transform.relative(parent,child) → Local` | C | 두 변환의 상대 관계 | inverse(parent)·child |
| 27 | `transform.interpolate(a,b,w) → TRS` | C | 변환 보간 | 회전 최단호, 전단은 거절 |
| 28 | `transform.decompose(Affine) → TRS+error` | P | 변환 성분 분해 | 전단 잔차와 반사 축 보고 |
| 29 | `transform.applyPoint(X,p) → Point` | P | 위치 변환 | w=1로 이동 포함 |
| 30 | `transform.applyVector(X,v) → Vector` | P | 방향 벡터 변환 | w=0으로 이동 제외 |
| 31 | `transform.applyNormal(X,n) → Normal` | P | 법선 변환 | 역전치 후 정규화 |
| 32 | `transform.toLocal(parent,world) → Local` | C | 로컬 공간 변환 | relative와 동일 |
| 33 | `transform.toGlobal(parent,local) → Global` | C | 상위 기준 공간 변환 | compose로 전개 |
| 34 | `transform.changeBasis(sourceBasis,targetBasis,X) → Affine` | C | 좌표 기준 변환 | 입출력 축을 각각 변환 |
| 35 | `transform.reflect(plane) → Affine` | P | 평면 기준 반사 | 단위 법선과 평면 오프셋 사용 |
| 36 | `transform.lookAt(origin,target,up) → Rigid` | C | 목표 방향의 변환 생성 | 시선 0 또는 평행 up 진단 |
| 37 | `transform.align(from,to,axis) → Rigid` | C | 축 정렬 | 반대 방향은 축 선택 필수 |
| 38 | `transform.extractTwist(axis,Rigid) → Quat` | C | 축 방향 비틀림 추출 | quat.swingTwist의 twist |

<a id="d02"></a>

## 2. Quaternion · 회전 연산

`everlight-engine/spatial` · [패키지 계약](packages.ko.md#spatial) · 문서 B 46~63행

| B행 | 후보와 값 시그니처 | 분류 | 의미 | 조립·제약·실패 |
| ---: | --- | :---: | --- | --- |
| 46 | `quat.identity(frame) → Q` | P | 기본 회전 | XYZW=(0,0,0,1) |
| 47 | `quat.fromEuler(order,angles) → Q` | P | 오일러 각 변환 | 내재·외재와 rad 명시 |
| 48 | `quat.fromAxisAngle(axis,angle) → Q` | P | 축과 각도로 생성 | 영축 거절 |
| 49 | `quat.fromMatrix(R) → Q` | P | 행렬에서 회전 추출 | 정규 직교와 양의 행렬식 요구 |
| 50 | `quat.fromTo(a,b,pole) → Q` | P | 두 방향 사이의 회전 | 대척 방향에서 pole 사용 |
| 51 | `quat.multiply(q2,q1) → Q` | P | 회전 합성 | q1 먼저 적용 |
| 52 | `quat.inverse(Q) → Q` | P | 역회전 | 켤레 회전 |
| 53 | `quat.normalize(Vec4) → Q` | P | 정규화 | 영 길이 거절 |
| 54 | `quat.dot(Q,Q) → Scalar` | P | 내적 | 부호를 유지한 내적 |
| 55 | `quat.angle(Q,Q) → rad` | C | 회전 사이의 각도 | 절대 내적으로 최소각 |
| 56 | `quat.slerp(a,b,w) → Q` | P | 구면 선형 보간 | 최단호와 180° 동률 규칙 |
| 57 | `quat.nlerp(a,b,w) → Q` | C | 정규화 선형 보간 | 부호 정렬 후 선형 혼합 |
| 58 | `quat.squad(q0,c0,c1,q1,w) → Q` | C | 부드러운 회전 곡선 보간 | 제어 회전과 두 구면 보간 |
| 59 | `quat.swingTwist(axis,q) → Swing+Twist` | P | Swing과 Twist 분해 | 분해 불능이면 기준 twist 요구 |
| 60 | `quat.log(Q) → Vec3` | P | 로그 공간 변환 | 주값 반각 벡터, 항등은 0 |
| 61 | `quat.exp(Vec3) → Q` | P | 지수 공간 변환 | 반각 벡터의 역변환 |
| 62 | `quat.average(Q[],weights,ref) → Q` | K | 가중 회전 평균 | 기준 반구 정렬과 평균 잔차 |
| 63 | `quat.rotateVector(Q,v) → Vector` | P | 벡터 회전 | 길이 보존 |

<a id="d03"></a>

## 3. Skeleton · 골격 생성 및 합성

`@everlight/articulation` · [패키지 계약](packages.ko.md#articulation) · 문서 B 79~99행

| B행 | 후보와 값 시그니처 | 분류 | 의미 | 조립·제약·실패 |
| ---: | --- | :---: | --- | --- |
| 79 | `skeleton.define(space,parts) → S` | R | 골격 선언 | skeleton으로 조립 |
| 80 | `skeleton.joint(key,parent,steps) → Joint` | R | 관절 선언 | joint로 선언 |
| 81 | `skeleton.chain(prefix,n,spacing,S) → S` | C | 연속 관절 생성 | n개 고유 키와 끝 역할 |
| 82 | `skeleton.branch(parent,fragment,S) → S` | C | 관절 분기 생성 | 연결점 1개 요구 |
| 83 | `skeleton.attach(sockets,parts,S) → S` | C | 다른 골격 연결 | 범위별 키 재지정과 축 정렬 |
| 84 | `skeleton.detach(cut,S) → Parts+Map` | C | 부분 골격 분리 | 분리한 루트의 공간 기록 |
| 85 | `skeleton.merge(parts) → S` | R | 골격 결합 | skeleton의 부모 후행 선언 허용 |
| 86 | `skeleton.extract(keys,closure,S) → S+Map` | C | 부분 골격 추출 | 필요한 조상 포함 정책 |
| 87 | `skeleton.insert(edge,joint,S) → S+Map` | P | 관절 삽입 | 분할 전후 기준 위치 검사 |
| 88 | `skeleton.remove(key,childPolicy,S) → S+Map` | P | 관절 제거 | 자손·가중치 고아 거절 |
| 89 | `skeleton.reparent(key,parent,keep,S) → S+Map` | P | 부모 관계 변경 | 순환과 전단 거절 |
| 90 | `skeleton.rename(key,label,S) → S` | C | 관절 이름 변경 | 표시명 변경은 키 보존 |
| 91 | `skeleton.mirror(plane,keyMap,S) → S+Map` | C | 대칭 골격 생성 | 좌우 역할·회전축도 반사 |
| 92 | `skeleton.orient(key,basis,S) → S+Map` | C | 관절 기준축 설정 | 기준 축 판 갱신 |
| 93 | `skeleton.resample(chain,n,S) → S+Map` | C | 관절 사슬 재분할 | 호 길이와 부모 기여도 보존 |
| 94 | `skeleton.scale(factor,S) → S+Map` | C | 골격 크기 변환 | 길이와 소켓 오프셋 동시 갱신 |
| 95 | `skeleton.rest(locals,S) → S` | P | 기본 자세 정의 | 기준 판 갱신 후 바인딩 재검사 |
| 96 | `skeleton.role(key,role,S) → S` | C | 관절 의미 부여 | 역할 다중성 명시 |
| 97 | `skeleton.socket(key,offset,S) → S` | C | 부착 지점 정의 | 소켓과 부모 관절 분리 |
| 98 | `skeleton.virtualJoint(refs,formula,S) → S` | C | 가상 관절 정의 | 계산 순환 금지, 기본 영향 없음 |
| 99 | `skeleton.validate(S) → Report` | R | 골격 유효성 검사 | compileSkeleton 및 확장 키 검증 |

<a id="d04"></a>

## 4. Joint Selection · 관절 선택

`@everlight/articulation` · [패키지 계약](packages.ko.md#articulation) · 문서 B 122~137행

| B행 | 후보와 값 시그니처 | 분류 | 의미 | 조립·제약·실패 |
| ---: | --- | :---: | --- | --- |
| 122 | `joint.select(predicate,S) → Keys` | C | 관절 선택 | 관절 표와 collection.filter |
| 123 | `joint.byName(label,S) → Keys` | C | 이름 기반 선택 | 중복 이름 전부 반환 |
| 124 | `joint.byRole(role,S) → Keys` | C | 의미 기반 선택 | 필수 단수는 별도 검사 |
| 125 | `joint.byTag(tag,S) → Keys` | C | 태그 기반 선택 | 등록한 태그만 |
| 126 | `joint.parent(key,S) → Key?` | C | 부모 관절 조회 | 루트이면 없음 |
| 127 | `joint.children(key,S) → Keys` | C | 자식 관절 조회 | 직접 자식만 |
| 128 | `joint.ancestors(key,S) → Keys` | C | 조상 관절 조회 | 직계 부모부터 루트까지 |
| 129 | `joint.descendants(key,S) → Keys` | C | 하위 관절 조회 | 자기 제외 하위 트리 |
| 130 | `joint.path(from,to,S) → Path` | C | 두 관절 사이 경로 | 공통 조상 없는 경우 실패 |
| 131 | `joint.root(key,S) → Key` | C | 루트 관절 조회 | 지정한 가지의 루트 |
| 132 | `joint.leaves(S) → Keys` | C | 말단 관절 조회 | 자식이 없는 키 |
| 133 | `joint.chain(from,to,S) → Chain` | C | 관절 사슬 선택 | 조상에서 자손 방향만 |
| 134 | `joint.depth(key,S) → Count` | C | 계층 깊이 조회 | 루트 0 |
| 135 | `joint.nearest(p,metric,G) → Key` | C | 가장 가까운 관절 조회 | 같은 공간 거리와 키 동률 규칙 |
| 136 | `joint.distance(a,b,metric,G) → Length` | C | 관절 간 거리 | 직선 또는 사슬 길이 구분 |
| 137 | `joint.symmetry(key,pairs) → Key` | C | 대칭 관절 조회 | 대칭 두 번이면 원래 키 |
