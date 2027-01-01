---
id: patterns
kind: index
title: 재사용할 패턴
summary: 능력 수명, 군락 배치, 거리별 표현, 가시성, 전송 비용을 독립적으로 설계한다.
---

- [재질 함수 추출과 구조 보존형 재합성](material-composition.md) · 공유할 형상과 바꿀 채널을 나눈다.
- [재질 생성과 GPU Compute](material-gpu-compute.md) · 실행 계획을 유지하며 시드를 바꾸고 필요한 통계만 읽는다.
- [부품과 곡면 합성](parametric-modeling.md) · 단면, 반복, 치수, 배치와 표면의 역할을 구분해 엔진 함수로 합성한다.
- [성장과 피부 연결](continuous-skin.md) · 체형과 자세를 따로 조절하고, 움직이는 관절에서도 피부·무늬·털이 이어지게 한다.
- [조건부 부여와 회수](conditional-grant.md) · 들어오거나 장착했을 때 생기고 이탈하거나 해제하면 사라진다.
- [주기적인 효과](periodic-effect.md) · 언제 다시 실행할 수 있는지, 얼마가 실제로 증가했는지 확인한다.
- [서식 조건으로 군락 배치하기](ecological-distribution.md) · 지형과 빛으로 밀도를 정하고 수종·수령·지피층을 함께 조율한다.
- [대규모 인스턴싱과 공간 분할](large-scale-instancing.md) · 반복 생성할 후보와 공간별로 정렬해 상주시킬 레코드를 고른다.
- [거리별 표현과 피복 보존](distance-representation.md) · 개별 메시, 단순화한 잎, 군집과 임포스터 사이에서 실루엣을 유지한다.
- [가시성 선별과 그림자](visibility-culling.md) · 카메라·광원에 필요한 집합을 구분하고 GPU 선별의 손익을 측정한다.
- [캐시 수명과 GPU 전송](cache-invalidation.md) · 갱신 원인, 상주 데이터, 부분 전송과 장치 복구 경계를 정한다.
- [가시 목록이 바뀔 때 슬롯 유지하기](stable-instance-slots.md) · 회전할 때 전송 범위가 커지는 원인을 찾고 조밀한 배치를 유지한다.
