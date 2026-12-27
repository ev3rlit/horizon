# 함수 설계 8 · 얼굴과 가닥

[전체 설계](contract.ko.md) · [표기와 원본 대응](catalog.ko.md) · [시험 O](verification.ko.md#o) · [이전](api-07.ko.md) · [다음](api-09.ko.md)

[Facial Animation](#d33) · [Hair & Fur](#d34)

후보 이름과 값의 관계를 적었다. 작성 시 호출 ID는 첫 인수다. R 기존 경로, P 기본 연산, C 합성·위임, K 계산 방식, E 제작·입출력, O 실행 정책이다. !는 [상태와 시간](semantics.ko.md#state)을 추가로 요구한다.

<a id="d33"></a>

## 33. Facial Animation · 얼굴 애니메이션

`@everlight/face` · [패키지 계약](packages.ko.md#face) · 문서 B 966~981행

| B행 | 후보와 값 시그니처 | 분류 | 의미 | 조립·제약·실패 |
| ---: | --- | :---: | --- | --- |
| 966 | `facial.define(profile,channels,bindings) → FaceSpec` | P | 얼굴 제어 구조 선언 | 좌우·강도·중립 자세 |
| 967 | `facial.actionUnit(au,side,strength) → FaceControl` | C | FACS 기반 얼굴 움직임 | 행위 단위와 표정 이름 구분 |
| 968 | `facial.expression(preset,weight) → FaceLayer` | C | 표정 선언 | 프리셋의 계수 묶음 |
| 969 | `facial.emotion(mapping,params) → FaceLayer` | C | 감정 기반 제어값 생성 | 작품별 매핑, 감정 추정 없음 |
| 970 | `facial.viseme(label,amount) → FaceControl` | C | 발음별 입 모양 | 언어와 발음판 |
| 971 | `facial.phonemeMap(language,table) → VisemeMap` | P | 음소와 입 모양 대응 | 미등록 음소 정책 |
| 972 | `facial.lipSync(cues,map,clock) → FaceLayer` | C! | 음성 기반 입 모양 생성 | 원 음성 시각·선행·겹침 |
| 973 | `facial.jaw(hinge,open) → Patch` | C | 턱 제어 | 턱 회전과 모프 분담 |
| 974 | `facial.gaze(target,eyes) → Rules` | C | 시선 제어 | 수렴 거리와 안구 각도 |
| 975 | `facial.blink(seed,profile) → FaceLayer` | C! | 눈 깜빡임 | 양쪽 눈과 재개 시각 |
| 976 | `facial.saccade(target,limits) → FaceLayer` | C! | 빠른 안구 이동 | 점프 속도와 고정 구간 |
| 977 | `facial.pupil(light,curve) → MaterialParam` | C | 동공 크기 제어 | 눈동자 재질 범위 |
| 978 | `facial.asymmetry(offsets,layer) → FaceLayer` | C | 비대칭 표정 | 좌우 차이 한도 |
| 979 | `facial.blend(priority,masks,layers) → FaceFrame` | C | 표정 혼합 | 소유자 충돌과 포화량 |
| 980 | `facial.corrective(driver,shapes,frame) → Corrections` | C | 복합 표정 보정 | 이중 보정 방지 |
| 981 | `facial.retarget(map,frame) → FaceFrame+Loss` | C | 얼굴 간 움직임 전달 | 누락 채널·좌우 기준 |

<a id="d34"></a>

## 34. Hair & Fur · 머리카락과 털

`@everlight/strands` · [패키지 계약](packages.ko.md#strands) · 문서 B 987~1001행

| B행 | 후보와 값 시그니처 | 분류 | 의미 | 조립·제약·실패 |
| ---: | --- | :---: | --- | --- |
| 987 | `strand.define(roots,curves) → Groom` | P | 가닥 구조 선언 | 가닥·가이드 원본 키 |
| 988 | `strand.root(face,barycentric,K) → Anchor` | P | 표면 부착 위치 선언 | 합 1과 면 판 |
| 989 | `strand.guide(root,knots) → Guide` | C | 가이드 곡선 선언 | 노드 순서와 꼬임 방향 |
| 990 | `strand.interpolate(guides,weights,seed) → Strands` | K | 가이드 사이 가닥 생성 | 뿌리 고정과 재현 가능한 분포 |
| 991 | `strand.length(profile,strands) → Strands` | C | 가닥 길이 설정 | 양의 호 길이 |
| 992 | `strand.width(profile,strands) → Strands` | C | 가닥 굵기 설정 | 반경과 지름 구분 |
| 993 | `strand.clump(groups,amount,strands) → Strands` | C | 가닥 뭉침 | 뭉치 대표와 경계 |
| 994 | `strand.curl(pitch,radius,strands) → Strands` | C | 곱슬 형태 | 기준 프레임 연속성 |
| 995 | `strand.frizz(seed,profile,strands) → Strands` | C | 불규칙한 잔털 | 가닥 키별 난수 |
| 996 | `strand.comb(field,mask,strands) → Strands` | C | 방향 정렬 | 두피 접선에 투영 |
| 997 | `strand.trim(length,strands) → Groom+Map` | E | 가닥 길이 조정 | 뿌리·제어 키 보존 |
| 998 | `strand.bind(anchors,surface) → RootFrames` | K | 움직이는 표면에 연결 | 실제 변형 표면에서 복원 |
| 999 | `strand.simulate(guides,forces,method) → GuideState` | K! | 가닥 동역학 | 가이드만 한 번 적분 |
| 1000 | `strand.collide(shapes,guides) → Rules` | C | 충돌 대응 | 몸·가닥의 간격 명시 |
| 1001 | `strand.lod(budget,importance,groom) → Plan` | O | 가닥 상세도 조절 | 유지할 뿌리·폭·전환 명시 |
