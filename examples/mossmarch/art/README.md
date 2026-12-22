# 도토리 원정대 원화

이 게임을 위해 내장 imagegen으로 그린 숲과 두 진영입니다. 외부 이미지 주소나 폰트를 불러오지 않습니다. 원본 크기에서 WebP로 패키징했습니다.

- `woodland.webp`는 1024×1536 전장입니다. 북쪽 버섯 성과 남쪽 도토리 성 사이에 두 나무다리가 있습니다.
- `allies.webp`, `foes.webp`는 각 진영의 2×2 초상화입니다. 방패병, 궁수, 마법사, 공성병 순서로 읽습니다.
- `march.webp`, `raid.webp`는 위 초상화를 기준으로 한 4×4 동작 시트입니다. 각 줄에는 한 병종의 두 걸음과 준비, 타격 자세가 담겨 있습니다.
- [프레임 좌표](../atlas.ts)는 무기가 움직여도 발이 땅에 닿도록 가로 중심과 발 높이를 기록합니다. 네 자세에 같은 배율을 씁니다.

제목과 단추에 쓴 `jua.woff2`는 `@fontsource/jua@5.3.1`의 `jua-korean-400-normal.woff2`입니다. [SIL Open Font License 1.1](Jua-LICENSE.txt)을 HTML과 배포물의 `THIRD-PARTY-NOTICES.txt`에 함께 싣습니다.
