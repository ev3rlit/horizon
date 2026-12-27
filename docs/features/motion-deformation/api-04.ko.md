# 함수 설계 4 · 가중치와 형상 변형

[전체 설계](contract.ko.md) · [표기와 원본 대응](catalog.ko.md) · [시험 K](verification.ko.md#k) · [이전](api-03.ko.md) · [다음](api-05.ko.md)

[Skin Weight](#d17) · [Skinning](#d18) · [Morph & Blend Shape](#d19) · [Geometric Deformation](#d20) · [Muscle & Tissue](#d21)

후보 이름과 값의 관계를 적었다. 작성 시 호출 ID는 첫 인수다. R 기존 경로, P 기본 연산, C 합성·위임, K 계산 방식, E 제작·입출력, O 실행 정책이다. !는 [상태와 시간](semantics.ko.md#state)을 추가로 요구한다.

<a id="d17"></a>

## 17. Skin Weight · 스키닝 가중치 생성

`@everlight/skinning` · [패키지 계약](packages.ko.md#skinning) · 문서 B 524~538행

| B행 | 후보와 값 시그니처 | 분류 | 의미 | 조립·제약·실패 |
| ---: | --- | :---: | --- | --- |
| 524 | `skin.weights.define(K,S,rows) → Draft` | P | 정점별 영향력 선언 | 점과 관절 키 보존 |
| 525 | `skin.weights.assign(point,list,draft) → Draft` | C | 관절 영향력 지정 | 수동 목록 전체 교체 |
| 526 | `skin.weights.nearest(metric,points,S) → Scores` | C | 거리 기반 자동 가중치 | 거리 동률을 키순 처리 |
| 527 | `skin.weights.envelope(radii,segments,K) → Scores` | C | 관절 영향 범위 기반 가중치 | 끝점 캡과 범위 지정 |
| 528 | `skin.weights.heat(mesh,seeds,bc) → Scores` | K | 열 확산 기반 가중치 | 고립 성분과 경계값 진단 |
| 529 | `skin.weights.geodesic(surface,seeds) → Scores` | K | 지오데식 거리 기반 가중치 | 연결되지 않은 섬은 제외 |
| 530 | `skin.weights.voxel(grid,seeds,K) → Scores` | K | 복셀 기반 가중치 | 해상도와 누출 검사 |
| 531 | `skin.weights.normalize(locks,draft) → Influences` | C | 정점별 가중치 정규화 | 점별 weight.normalize |
| 532 | `skin.weights.smooth(adjacency,passes,draft) → Draft` | C | 인접 정점 가중치 평활화 | weight.smooth와 이음새 정책 |
| 533 | `skin.weights.prune(count,draft) → Draft+Loss` | C | 영향 관절 수 제한 | weight.prune 뒤 명시적 정규화 |
| 534 | `skin.weights.mirror(pointPairs,jointPairs,draft) → Draft` | C | 대칭 가중치 생성 | 양쪽 키 일대일 |
| 535 | `skin.weights.transfer(map,draft) → Draft+Loss` | C | 메시 간 가중치 전달 | 대응 판·보간 계수 검사 |
| 536 | `skin.weights.remap(mapping,draft) → Draft+Loss` | C | 골격 변경에 따른 영향 재매핑 | 관절 병합 항을 합산 |
| 537 | `skin.weights.lock(entries,draft) → Draft` | C | 특정 가중치 보호 | 고정 합 1 초과 실패 |
| 538 | `skin.weights.validate(K,S,rows) → Report` | P | 가중치 유효성 검사 | 총합·중복·범위·빈 행 검사 |

<a id="d18"></a>

## 18. Skinning · 골격 기반 변형

`@everlight/skinning` · [패키지 계약](packages.ko.md#skinning) · 문서 B 552~563행

| B행 | 후보와 값 시그니처 | 분류 | 의미 | 조립·제약·실패 |
| ---: | --- | :---: | --- | --- |
| 552 | `skin.bind(K,S,weights,bind) → Binding` | P | 골격과 형상 연결 | 기준과 영향 판을 포함 |
| 553 | `skin.rebind(changes,binding) → Binding+Loss` | C | 기준 자세 또는 골격 변경 | 새 후보 검증 후 교체 |
| 554 | `skin.unbind(binding) → Geometry+Loss` | C | 바인딩 제거 | 기준 원본 참조 반환 |
| 555 | `skin.inverseBind(Gbind,B) → InverseTable` | K | 역바인드 행렬 생성 | 역·바인드 공간 확인 |
| 556 | `skin.palette(binding,G) → Palette` | K | 변형용 관절 변환 배열 생성 | 인덱스 순서와 평가 행 분리 |
| 557 | `skin.linearBlend(palette,weights,geo) → Geometry` | K | 선형 블렌드 스키닝 | 혼합 선형부 특이 검사 |
| 558 | `skin.dualQuaternion(palette,weights,geo) → Geometry` | K | Dual Quaternion 스키닝 | 강체와 반구 정렬 검사 |
| 559 | `skin.hybrid(map,lbs,dqs) → Geometry` | C | 스키닝 방식 혼합 | 점별 혼합과 방향 재계산 |
| 560 | `skin.corrective(pose,fix,geo) → Geometry` | C | 관절 변형 보정 | deform.corrective에 위임 |
| 561 | `skin.transfer(map,newK,binding) → Binding+Loss` | C | 다른 형상에 바인딩 전달 | 가중치 전이 후 재결합 |
| 562 | `skin.bounds(geo) → Bounds` | C | 변형된 형상의 경계 계산 | deform.bounds와 동일 |
| 563 | `deform.skin(binding,G,method,geo) → Geometry` | P | 선택한 스키닝 방식 적용 | 기준 공간을 한 번 소비 |

<a id="d19"></a>

## 19. Morph & Blend Shape · 형태 합성

`@everlight/deformation` · [패키지 계약](packages.ko.md#deformation) · 문서 B 577~588행

| B행 | 후보와 값 시그니처 | 분류 | 의미 | 조립·제약·실패 |
| ---: | --- | :---: | --- | --- |
| 577 | `morph.target(key,K,deltas) → Target` | P | 목표 형상 선언 | 위치·방향 정의역 구분 |
| 578 | `morph.delta(base,target) → DeltaK` | P | 기준 형상과의 차이 계산 | 동일 원본 점 대응 필수 |
| 579 | `morph.blend(coefficients,targets) → DeltaK` | C | 여러 목표 형상 합성 | 계수 합 1 요구 없음 |
| 580 | `morph.interpolate(w,a,b) → DeltaK` | C | 형태 사이 보간 | 같은 공간·위상 |
| 581 | `morph.inBetween(knots,targets,w) → DeltaK` | C | 중간 목표 형상 정의 | 중간 키 중복 거절 |
| 582 | `morph.mask(weights,target) → Target` | C | 부분 형상 변형 | 점과 코너의 대응 사용 |
| 583 | `morph.mirror(plane,pairs,target) → Target` | C | 대칭 목표 형상 생성 | 위치 차에는 이동 미적용 |
| 584 | `morph.transfer(map,target) → Target+Loss` | C | 다른 메시로 목표 형상 전달 | 부모 대응과 공간 기저 |
| 585 | `morph.corrective(driver,target) → Correction` | C | 특정 조건의 보정 형상 | 적용 단계와 특징량 고정 |
| 586 | `morph.compress(codec,tolerance,target) → Blob+Loss` | K | 형태 변화량 압축 | 방향각과 위치 오차 |
| 587 | `morph.validate(K,targets) → Report` | C | 위상 및 정점 대응 검사 | 개수·키·기준 판 대조 |
| 588 | `deform.morph(targets,coefficients,geo) → Geometry` | P | Morph Target 적용 | 스킨 전 기준 델타 적용 |

<a id="d20"></a>

## 20. Geometric Deformation · 기하학적 변형

`@everlight/deformation` · [패키지 계약](packages.ko.md#deformation) · 문서 B 604~628행

| B행 | 후보와 값 시그니처 | 분류 | 의미 | 조립·제약·실패 |
| ---: | --- | :---: | --- | --- |
| 604 | `deform.translate(v,geo) → Geometry` | C | 형상 이동 | 점은 평행이동, 방향 유지 |
| 605 | `deform.rotate(pivot,q,geo) → Geometry` | C | 형상 회전 | 기준 중심과 방향 회전 |
| 606 | `deform.scale(pivot,factors,geo) → Geometry` | C | 형상 크기 변경 | 감기·접선 부호 대조 |
| 607 | `deform.bend(axis,angle,span,geo) → Geometry` | P | 굽힘 | 굽힐 길이와 방향 명시 |
| 608 | `deform.twist(axis,profile,geo) → Geometry` | P | 비틀림 | 축 위치별 각도 |
| 609 | `deform.taper(axis,radius,geo) → Geometry` | C | 점진적인 굵기 변화 | 단면 축소 허용 범위 |
| 610 | `deform.stretch(axis,factor,geo) → Geometry` | C | 늘이기 | 길이 축과 횡방향 정책 |
| 611 | `deform.squash(axis,factor,geo) → Geometry` | C | 압축 | 부피 보존은 명시 옵션 |
| 612 | `deform.shear(matrix,geo) → Geometry` | C | 전단 변형 | 전단 행렬 그대로 보관 |
| 613 | `deform.inflate(distance,normals,geo) → Geometry` | C | 팽창 | 영 법선·뒤집힘 진단 |
| 614 | `deform.displace(field,geo) → Geometry` | P | 필드 기반 변위 | 변위 길이·공간·최대 경계 |
| 615 | `deform.noise(seed,scale,geo) → Geometry` | C | 노이즈 기반 변위 | 노이즈 장을 길이로 변환 |
| 616 | `deform.wave(phase,wavelength,geo) → Geometry` | C | 파동 변형 | 진행축과 매질 기준 |
| 617 | `deform.ripple(center,time,profile,geo) → Geometry` | C | 파문 변형 | 중심 특이점 처리 |
| 618 | `deform.smooth(adjacency,passes,geo) → Geometry` | K | 표면 평활화 | 경계 잠금과 동기 갱신 |
| 619 | `deform.relax(pins,metric,geo) → Geometry` | K | 표면 장력 완화 | 잔차와 반복 상한 |
| 620 | `deform.project(target,direction,geo) → Geometry` | K | 다른 형상에 투영 | 빗나간 점의 보존 정책 |
| 621 | `deform.shrinkwrap(target,offset,geo) → Geometry` | C | 목표 표면에 밀착 | 투영 후 표면 간격 |
| 622 | `deform.lattice(grid,basis,geo) → Geometry` | K | 격자 기반 변형 | 셀 밖 외삽 규칙 |
| 623 | `deform.cage(cage,coords,geo) → Geometry` | K | 제어 형상 기반 변형 | 닫힘과 좌표 합 검사 |
| 624 | `deform.spline(path,frame,geo) → Geometry` | K | 곡선 기반 변형 | 비틀림 연속성·영 접선 검사 |
| 625 | `deform.wrap(source,bind,geo) → Geometry` | K | 다른 형상의 움직임 추종 | 원본 표면 부착점의 상대 변위 |
| 626 | `deform.deltaMush(rest,adjacency,passes,geo) → Geometry` | K | 변형 왜곡 평활화 | 평활 기준에서 국부 차 복원 |
| 627 | `deform.preserveVolume(region,reference,geo) → Geometry` | K | 부피 보존 보정 | 닫힌 영역의 부호 부피와 잔차 |
| 628 | `deform.corrective(fixes,driver,geo) → Geometry` | C | 추가 변형 보정 | 바인드·골격·접선 공간 구별 |

<a id="d21"></a>

## 21. Muscle & Tissue · 근육과 생체 조직

`@everlight/tissue` · [패키지 계약](packages.ko.md#tissue) · 문서 B 642~659행

| B행 | 후보와 값 시그니처 | 분류 | 의미 | 조립·제약·실패 |
| ---: | --- | :---: | --- | --- |
| 642 | `muscle.define(key,length,sections) → Muscle` | P | 근육 구조 선언 | 기준 길이 양수 |
| 643 | `muscle.attach(origin,insertion,muscle) → Muscle` | C | 골격에 근육 연결 | 뼈 공간 앵커 두 개 |
| 644 | `muscle.fiber(direction,muscle) → Muscle` | C | 근섬유 방향 선언 | 단위 섬유 방향 |
| 645 | `muscle.activate(input,muscle) → Activation` | C | 근육 활성도 설정 | [0,1]과 포화 보고 |
| 646 | `muscle.contract(activation,curve,muscle) → Length` | C | 근육 수축 | 최소 수축 길이 |
| 647 | `muscle.relax(decay,muscle) → Activation` | C! | 근육 이완 | 이전 활성과 이완 시간 |
| 648 | `muscle.bulge(length,volume,muscle) → Radius` | C | 수축에 따른 팽창 | 부피 기준 단면 반경 |
| 649 | `muscle.tension(length,speed,model) → Force` | K | 근육 장력 계산 | 양의 장력과 상한 |
| 650 | `muscle.force(tension,fiber,anchors) → Forces` | C | 근육 힘 계산 | 양 끝 반대 방향 |
| 651 | `tendon.define(rest,law) → Tendon` | P | 힘줄 구조 선언 | 길이와 인장 응답 |
| 652 | `tendon.attach(anchors,muscle,tendon) → Link` | C | 근육과 골격 연결 | 연결 키와 방향 검사 |
| 653 | `tissue.define(cells,rest,material) → Tissue` | P | 생체 조직 선언 | 폐쇄 셀과 밀도 |
| 654 | `tissue.elasticity(modulus,tissue) → Tissue` | C | 탄성 설정 | 양수와 단위 검사 |
| 655 | `tissue.compressibility(bulk,tissue) → Tissue` | C | 압축 특성 설정 | 체적 응답 범위 |
| 656 | `tissue.slide(pairs,friction,tissue) → Rules` | C | 조직 간 미끄러짐 | 접선 마찰과 법선 분리 |
| 657 | `tissue.bind(surface,cells) → TissueBinding` | K | 조직과 표면 연결 | 셀 좌표와 표면 대응 보존 |
| 658 | `deform.muscle(activation,binding,geo) → Geometry` | C | 근육 변형 적용 | 형상 출력과 힘 구분 |
| 659 | `deform.tissue(state,binding,geo) → Geometry` | C | 조직 변형 적용 | 지방층·피부 변위와 방향 갱신 |
