# MapSynth 재현 기록

[분석과 Everlight 적용안](../mapsynth.ko.md) · [측정 CSV](result.csv) · [기본 네 종의 A/B 출력](ab.md) · [입력 16개 식별값](inputs.sha256)

2026-12-27, macOS 26.2 arm64, Rust 1.100.0, release, 기본 CPU 기능으로 실행했다. [MapSynth 고정 판본](https://github.com/xirtus/Mapsynth/tree/2c8be180657b053fc8b63aac1c7341d3ec8683d2)의 [Cargo.lock](https://github.com/xirtus/Mapsynth/blob/2c8be180657b053fc8b63aac1c7341d3ec8683d2/Cargo.lock)을 사용했다. 원본 프로젝트의 [MPL-2.0 표기](https://github.com/xirtus/Mapsynth/blob/2c8be180657b053fc8b63aac1c7341d3ec8683d2/Cargo.toml#L1-L14)와 [Poly Haven 에셋의 CC0 표기](https://polyhaven.com/license)를 구분한다. 엔진에 외부 소스나 원본 스캔을 포함하지 않았다.

## 입력과 실행 방법

Everlight 루트에서 시작한다. [공식 API](https://polyhaven.com/our-api)의 `/files/{id}`에서 확인한 1K JPEG 주소를 사용한다. `diff`, `nor_gl`, `rough` 각 다섯 장과 암벽의 `disp` 한 장이다. 이 실행에서는 16개 모두 응답의 파일 크기와 MD5에 일치했다. 재현 시 [SHA-256 목록](inputs.sha256)과 다르면 새 입력으로 구분한다. `fit`은 [체크아웃 안에도 파일을 쓴다](https://github.com/xirtus/Mapsynth/blob/2c8be180657b053fc8b63aac1c7341d3ec8683d2/src/bin/mapsynth.rs#L333-L345). 아래 명령은 임시 복제본을 사용하며 원본 프리셋과 다른 이름으로 저장한다.

```sh
set -eu
evidence="$PWD/docs/features/procedural-material/verification"
work=$(mktemp -d)
refs="$work/refs"
mkdir "$refs"
git clone https://github.com/xirtus/Mapsynth.git "$work/Mapsynth"
cd "$work/Mapsynth"
git checkout --detach 2c8be180657b053fc8b63aac1c7341d3ec8683d2
cp "$evidence/mapsynth_probe.rs" examples/everlight_probe.rs

while read -r sum file; do
  id=${file%_1k.jpg}
  id=${id%_gl}
  id=${id%_*}
  curl -fsS -A 'Everlight/1.0 (local procedural material comparison)' \
    "https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/$id/$file" -o "$refs/$file"
done < "$evidence/inputs.sha256"
(cd "$refs" && shasum -a 256 -c "$evidence/inputs.sha256")

cargo +1.100.0 test --release --locked --test grow --test preset --test solid --test events
cargo +1.100.0 test --release --locked --test holo_fit real_polyhaven -- --nocapture
cargo +1.100.0 run --release --locked --example everlight_probe -- \
  "$refs" "$work/concrete" > "$work/result.csv"
cargo +1.100.0 build --release --locked --bin mapsynth
bin=target/release/mapsynth
"$bin" list | awk '{counts[$2]++} END {for (k in counts) print k, counts[k]}'
"$bin" ab --size 1024 --seed 7 --refs "$refs" --out "$work/ab"
"$bin" oracle rock_face_04 --refs "$refs" --out "$work/oracle"
for kind in auto wind_sand; do
  "$bin" holo-fit --target docs/maxvalue/holo-beyond-nanite/real_fits/sand_01.mstat \
    --kind "$kind" --size 64 --tile-m 1.5 --passes 3 --out "$work/$kind"
done
"$bin" fit --refs "$refs" --engine rock --scan rock_face_04 --name everlight_rock_p1 \
  --size-m 2 --passes 1 --out "$work/rock-fit"
printf 'Outputs in %s\n' "$work"
```

[실험 코드](mapsynth_probe.rs)는 참조와 같은 크기의 각 텍셀 중심을 샘플링한다. 상단을 +Y로 두고 원래 법선을 보존했다. 표시용 JPEG는 [기본 비교 시트](https://github.com/xirtus/Mapsynth/blob/2c8be180657b053fc8b63aac1c7341d3ec8683d2/src/ab.rs#L272-L290)에서 한 변을 절반으로 줄인 출력이다. [보정 전](raw.jpg)과 [보정 후](tone.jpg) 모두 수치 계산은 축소·JPEG 저장 전에 했다. 거칠기는 `f64`로 평균과 모집단 표준편차를 계산했다. 콘크리트 CSV 행과 두 사진은 같은 환경에서 두 번 실행해 일치했다. [기본 A/B 출력](ab.md)에 찍힌 생성 시간은 단일 실행의 로그다.

## 통과한 시험과 확인하지 않은 범위

| 대상 | 통과 | 확인한 내용 |
| --- | ---: | --- |
| [`grow`](https://github.com/xirtus/Mapsynth/blob/2c8be180657b053fc8b63aac1c7341d3ec8683d2/tests/grow.rs) | 4 | 기본 재질 높이의 결정성, 양축의 경계 단차, 업로드 형식, 기준광 반응 |
| [`preset`](https://github.com/xirtus/Mapsynth/blob/2c8be180657b053fc8b63aac1c7341d3ec8683d2/tests/preset.rs) | 3 | 템플릿 직렬화, 이전 이름 읽기, 내장 프리셋 전체의 64² 생성과 값 범위 |
| [`solid`](https://github.com/xirtus/Mapsynth/blob/2c8be180657b053fc8b63aac1c7341d3ec8683d2/tests/solid.rs) | 5 | 상태와 거리 변화, 시드 재현, 목재·벽돌·콘크리트의 절단면과 파단면 양쪽에서 내부 무늬 보존 |
| [`events`](https://github.com/xirtus/Mapsynth/blob/2c8be180657b053fc8b63aac1c7341d3ec8683d2/tests/events.rs) | 11 | 국소 변경, 경계 넘김, 수분·다짐과 회복, 부분 갱신과 전체 갱신의 일치 |
| [`holo_fit` 중 `real_polyhaven`](https://github.com/xirtus/Mapsynth/blob/2c8be180657b053fc8b63aac1c7341d3ec8683d2/tests/holo_fit.rs#L323-L365) | 1 | 저장된 네 개의 통계 프로필에서 같은 거리 함수로 본 시작과 최종값 |

총 24개가 통과했다. 전체 Rust 시험과 GPU 시험은 실행하지 않았다. [`solid_gpu`](https://github.com/xirtus/Mapsynth/blob/2c8be180657b053fc8b63aac1c7341d3ec8683d2/tests/solid_gpu.rs#L91-L131)는 재질별 6,000점에서 색·거칠기·금속성·법선 오차를 센다. 반환 버퍼의 높이는 해당 판정에서 빠져 있다. Everlight에서는 높이를 미터로 대조하고 비유한 값과 잘못된 법선 축도 따로 거부하는 방안을 제안한다.

<a id="fit"></a>

## 탐색 결과 해석

**Rock Face 04.** 기본 `ab`와 별도로 폭 2 m를 지정하고 [`fit`](https://github.com/xirtus/Mapsynth/blob/2c8be180657b053fc8b63aac1c7341d3ec8683d2/src/fit.rs#L135-L238)을 한 차례 돌렸다. 256² 탐색 비용은 5.681에서 3.998로 내려갔다. 1K에서 밝기 거리 1.71 dB, 기울기 거리 2.92 dB였다. 기본 `rock_face`의 2.18/3.18 dB와 비교하면 두 값은 작아졌지만 결 강도는 기본 0.06에서 재적합 후 0.21로 바뀌어 참조 0.07과 멀어졌다. `align_grain=0`이라 이 항목은 탐색 비용에서 빠진다. 같은 스캔에서 적합하고 평가했으므로 다른 암벽으로 일반화하는지는 모른다.

`oracle`은 재적합한 파일 대신 [내장 `rock_face_04`](https://github.com/xirtus/Mapsynth/blob/2c8be180657b053fc8b63aac1c7341d3ec8683d2/presets/rock_face_04.preset#L1-L26)를 사용했다. [높이 미분과 법선 경사의 상관](https://github.com/xirtus/Mapsynth/blob/2c8be180657b053fc8b63aac1c7341d3ec8683d2/src/stack.rs#L196-L223)은 합성 1.000, 스캔 0.582였다. 합성 법선은 같은 높이의 중앙 차분으로 만들었으므로 자기 일관성을 보여 준다. 참조 변위 1단위당 0.0572 m는 [법선으로 추정한 값](https://github.com/xirtus/Mapsynth/blob/2c8be180657b053fc8b63aac1c7341d3ec8683d2/src/bin/mapsynth.rs#L147-L166)이다. 절대 깊이를 실측하거나 합성본의 사실성이 우월하다고 판정할 근거로 쓸 수 없다.

**저장된 미세 표면 통계.** [저자의 참조 프로필 제작 기록](https://github.com/xirtus/Mapsynth/blob/2c8be180657b053fc8b63aac1c7341d3ec8683d2/docs/maxvalue/holo-beyond-nanite/real_fits/RESULTS.md)을 따라가고, 저장소에 포함된 `.mstat`을 그대로 입력했다. 위 JPEG 16개와 별개이며 원본 PNG로 통계를 다시 만들지는 않았다. 네 대상 모두 64², 3회 탐색, 프로필에 기록된 물리 폭을 썼다. [시험](https://github.com/xirtus/Mapsynth/blob/2c8be180657b053fc8b63aac1c7341d3ec8683d2/tests/holo_fit.rs#L344-L364)에는 구 거리와 새 거리를 직접 비교하는 조건도 있다. 아래에는 같은 [해상도 보정 거리](https://github.com/xirtus/Mapsynth/blob/2c8be180657b053fc8b63aac1c7341d3ec8683d2/src/micro_stats.rs#L524-L559)의 전후 값만 짝지었다.

| 통계 입력 | 폭 | 시작 → 최종 | 선택 |
| --- | ---: | ---: | --- |
| `dark_rock` | 2.421 m | 4.4107 → 2.8075 | basalt |
| `gravel_ground_01` | 3.000 m | 2.5654 → 1.1717 | basalt |
| `clean_pebbles` | 2.000 m | 2.8389 → 0.9941 | basalt |
| `sand_01` | 1.500 m | 3.3870 → 1.8811 | basalt |

`sand_01`에서 [CLI의 `auto` 경로](https://github.com/xirtus/Mapsynth/blob/2c8be180657b053fc8b63aac1c7341d3ec8683d2/src/bin/mapsynth.rs#L742-L805)는 [결정질 후보](https://github.com/xirtus/Mapsynth/blob/2c8be180657b053fc8b63aac1c7341d3ec8683d2/src/holo_fit.rs#L423-L453)만 고른다. 같은 목표에 `wind_sand`를 지정하니 4.1249에서 1.2851로 낮아졌다. 시작점과 시드, 평가 횟수가 달라서 최적화 알고리즘의 우열을 뜻하지 않는다. 자동 탐색의 후보 범위를 기록해야 같은 결과를 해석할 수 있다.
