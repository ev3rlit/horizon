"""Build the two figures from the checked TSVs only."""

import math
from html import escape
from statistics import median

from diagnostics import base, table


def canvas(width, height, description):
    out = [
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {width} {height}" role="img">',
        f"<title>{escape(description)}</title>",
        '<style>text{font-family:system-ui,"Apple SD Gothic Neo","Noto Sans KR",sans-serif;fill:#192e45;font-variant-numeric:tabular-nums}.n{font-weight:650}.hint{fill:#4a5d74}</style>',
        f'<rect width="{width}" height="{height}" rx="12" fill="#f7fafc"/>',
    ]

    def text(x, y, value, size=14, anchor="start", mode=""):
        out.append(
            f'<text x="{x:.2f}" y="{y:.2f}" font-size="{size}" text-anchor="{anchor}" class="{mode}">{escape(str(value))}</text>'
        )

    def line(x, y, x1, y1, color="#d9e1ec", weight=1):
        out.append(
            f'<line x1="{x:.2f}" y1="{y:.2f}" x2="{x1:.2f}" y2="{y1:.2f}" stroke="{color}" stroke-width="{weight}" stroke-linecap="round"/>'
        )

    def dot(x, y, color, r=5):
        out.append(f'<circle cx="{x:.2f}" cy="{y:.2f}" r="{r}" fill="{color}"/>')

    def save(name):
        (base / name).write_text("\n".join([*out, "</svg>"]) + "\n")

    return text, line, dot, save


def overview():
    labels = [
        "마을 17개 · 직렬 → 적응형",
        "마을 17개 · 기존 자동 → 적응형",
        "마을 100개 · 직렬 → 적응형",
        "반복 지형 · 직렬 → 적응형",
        "반복 지형 · 고정 2 → 적응형",
        "반복 지형 · 가용량 → 적응형",
        "반복 지형 · 사용자 함수 → 적응형",
        "고정 2 · 새로 생성 → 재사용",
        "동일 경로 · 직렬 → 직렬",
        "가중치 변화 · 직렬 → 적응형",
        "가중치 변화 · 가용량 → 적응형",
        "가중치 변화 · 처리량 → 지연",
        "균등 · 순환 → 균형",
        "편향 · 순환 → 균형",
        "공유 · 고정 2+2 → 순차",
        "공유 · 순차 → 플랜 상한 2+2",
        "공유 · 순차 → 공동 배분",
        "단일 지형 · 로컬 → 준비 1",
        "단일 지형 · 로컬 → 준비 2",
        "마을 · 계속 실행 → 4개로 복원",
        "마을 · 4개로 복원 → 2개로 복원",
    ]
    text, line, dot, save = canvas(1050, 897, "04A 전체 수명 처리량 비율과 네 쌍의 범위")
    text(29, 40, "04A   전체 수명 기준 처리량", 24, mode="n")
    text(
        29,
        70,
        "점은 네 쌍의 중앙값이고 선은 최솟값부터 최댓값까지입니다.  1배보다 크면 오른쪽 정책이 빠릅니다.",
        15,
        mode="hint",
    )
    tbl = table("A", "groups")
    for k, env in enumerate(["node", "chrome"]):
        rows = [r for r in tbl if r["host"] == env]
        assert len(rows) == len(labels)
        left = 369 + 339 * k

        def pos(x):
            return left + 94 * math.log2(float(x) / 0.5)

        text(left, 111, ["Node 24", "Chrome 159"][k], 18, mode="n")
        for ratio in [0.5, 1, 2]:
            x = pos(ratio)
            line(x, 146, x, 851, ("#74869b" if ratio == 1 else "#dae1e9"), (1.7 if ratio == 1 else 1))
            text(x, 135, f"{ratio:g}×", 13, "middle", "hint")
        for i, (r, label) in enumerate(zip(rows, labels)):
            y = 165 + 33.6 * i
            if not k:
                text(27, y + 5, r["id"], 13, mode="hint")
                text(66, y + 5, label, 14)
                if i in [2, 8, 11, 13, 16, 18]:
                    line(27, y + 17, 1023, y + 17)
            color = "#03766b" if float(r["speed"]) > 1 else "#b55521"
            line(pos(r["min"]), y, pos(r["max"]), y, color, 2.5)
            dot(pos(r["speed"]), y, color)
            text(left + 307, y + 5, "%.2f×" % float(r["speed"]), 14, "end", "n")
    text(
        27,
        878,
        "Apple M1 Max  ·  실행마다 새 프로세스 또는 새 전경 페이지  ·  처리량 배수 = A 전체 시간 / B 전체 시간  ·  로그 눈금",
        13,
        mode="hint",
    )
    save("overview.svg")


def adaptive():
    rows = table("B1", "sessions")
    text, line, dot, save = canvas(1024, 593, "04B 반복 지형의 워커 선택과 초기 탐색 이후 누적 시간")
    text(31, 40, "반복 지형   |   첫 세 번의 탐색 이후", 23, mode="n")
    text(
        31,
        69,
        "각 열기는 4개 지형을 16회 계산합니다. 누적 시간은 네 쌍의 중앙값으로, 첫 3회 비용은 전체 성능표에 포함했습니다.",
        14,
        mode="hint",
    )
    points = []
    for host in ["node", "chrome"]:
        values = {}
        for side in ["A", "B"]:
            pick = [r for r in rows if r["host"] == host and r["side"] == side]
            assert len(pick) == 64
            paths = [[r for r in pick if r["key"] == key] for key in sorted({r["key"] for r in pick})]
            values[side] = [
                (
                    median([sum(float(r["span"]) for r in run[3 : i + 1]) for run in paths]),
                    sorted(set(r[i]["actual"] for r in paths)),
                )
                for i in range(16)
            ]
        points.append(values)
    top = math.ceil(max(v[s][-1][0] for v in points for s in ["A", "B"]) / 200) * 200
    for k, v in enumerate(points):
        left = 78 + k * 490
        text(left - 28, 115, ["Node", "Chrome"][k], 20, mode="n")

        def x(i):
            return left + 31.5 * (i - 2)

        def y(ms):
            return 355 - 215 * ms / top

        for ms in range(0, top + 1, 200):
            line(x(2), y(ms), x(15), y(ms))
            text(left - 10, y(ms) + 4, ms, 12, "end", "hint")
        for i in range(2, 16):
            text(x(i), 380, i + 1, 12, "middle", "hint")
        for side, color, offset, name in [("A", "#b55521", 0, "03"), ("B", "#03766b", 43, "04B")]:
            rowY = 442 + offset
            text(left - 43, rowY + 5, name, 13, mode="n")
            for i in range(2, 16):
                n, choices = v[side][i]
                if i > 2:
                    line(x(i - 1), y(v[side][i - 1][0]), x(i), y(n), color, 3)
                dot(x(i), y(n), color, 4)
                text(x(i), rowY + 5, "/".join(choices), 12, "middle", "n")
                line(x(i) - 8, rowY + 12, x(i) + 8, rowY + 12, color, 3)
        text(left, 410, "열기 순번별 실제 워커 수", 13, mode="hint")
    line(35, 538, 60, 538, "#b55521", 4)
    text(70, 543, "03", 14, mode="n")
    line(123, 538, 148, 538, "#03766b", 4)
    text(158, 543, "04B", 14, mode="n")
    text(
        240, 543, "0은 로컬 실행입니다. 개선판은 14번째에 로컬 실행을 다시 확인했습니다.", 14, mode="hint"
    )
    save("adaptive.svg")


def varying():
    """Keep all four order blocks visible, including brief reversals."""
    entries = table("A", "sessions")
    text, line, dot, save = canvas(1024, 495, "04A E4 열기별 누적 시간 차이와 세 번의 부하 분포")
    text(29, 42, "같은 총량에서 작업 분포를 바꿨을 때", 23, mode="n")
    text(
        29,
        71,
        "누적 시간 차이(ms) = 처리량 우선(D) − 지연 우선(T)   ·   0 아래에서는 D가 더 일찍 끝났습니다.",
        15,
        mode="hint",
    )
    colors = ["#03766b", "#b55521", "#5856a9", "#3576b0"]
    for i, host in enumerate(["node", "chrome"]):
        left = 74 + 489 * i
        selected = [r for r in entries if r["host"] == host and r["policy"] == "T"]
        labels = sorted(set(r["key"] for r in selected))
        assert len(labels) == 4

        def x(j):
            return left + (j - 1) * 11.6

        lower, upper, step = (-200, 50, 50) if i == 0 else (-16, 8, 4)

        def y(v):
            return 163 + 203 * (upper - v) / (upper - lower)

        text(left - 32, 112, ["Node 24", "Chrome 159"][i], 18, mode="n")
        for start, label in [(1, "균등"), (13, "편향"), (25, "균등")]:
            text(x(start + 5.5), 144, label, 13, "middle", "hint")
            if start > 1:
                line(x(start - 0.5), 128, x(start - 0.5), 370, "#c1cedb")
        for v in range(lower, upper + 1, step):
            line(x(1), y(v), x(36), y(v), "#627a93" if not v else "#d6e1e9", 1.6 if not v else 1)
            text(left - 11, y(v) + 4, v, 12, "end", "hint")
        for j in [1, 6, 12, 18, 24, 30, 36]:
            text(x(j), 390, j, 13, "middle", "hint")
        for k, key in enumerate(labels):
            values = [float(r["adaptiveMinusOther"]) for r in selected if r["key"] == key]
            assert len(values) == 36 and min(values) >= lower and max(values) <= upper
            for j, value in enumerate(values, 1):
                if j > 1:
                    line(x(j - 1), y(values[j - 2]), x(j), y(value), colors[k], 2.1)
                if j in (1, 12, 24, 36):
                    dot(x(j), y(value), colors[k], 3.2)
            dot(left + 105 * k, 423, colors[k], 4.5)
            text(left + 105 * k + 11, 428, key, 13, mode="n")
    text(
        29,
        470,
        "가로축은 열기 순번입니다. 색은 각각 한 쌍의 실행을 나타냅니다. 두 환경의 세로축 범위가 다릅니다.",
        14,
        mode="hint",
    )
    save("distribution.svg")


if __name__ == "__main__":
    overview()
    varying()
    if (base / "B1/sessions.tsv").exists():
        adaptive()
