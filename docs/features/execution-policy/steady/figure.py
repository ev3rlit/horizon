"""Render a Markdown-friendly static figure from the verified 1,000-tick table."""

import csv
import math
import os
from collections import defaultdict
from html import escape
from pathlib import Path
from statistics import median

root = Path(os.environ.get("STEADY_OUT", Path(__file__).resolve().parent))
series = defaultdict(list)
with (root / "windows.tsv").open() as f:
    for row in csv.DictReader(f, delimiter="\t"):
        last = int(row["last"])
        assert last == int(row["first"]) + 999
        series[row["id"], row["runtime"], row["side"], last].append(float(row["mean"]))
assert len(series) == 120 and all(len(samples) == 4 for samples in series.values())

ink, soft, grid = "#172c3d", "#526476", "#d8e1e8"
colors = {"S": "#764ba0", "M": "#00796b"}
print('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1160 894" role="img" aria-labelledby="title desc">')
print('<title id="title">Node와 Bun의 1,000틱 구간별 평균 응답 시간</title>')
print('<desc id="desc">마을, 지형, 편향 배치 순서로 왼쪽은 Node, 오른쪽은 Bun이다. '
      '각 구간은 네 번의 평균 중 중앙값이다. 같은 행은 세로축이 같다. 원자료는 windows.tsv에 있다.</desc>')
print('<rect width="1160" height="894" fill="#fbfcfe" rx="16"/>')
print('<style>text{font-family:system-ui,"Apple SD Gothic Neo","Noto Sans KR",sans-serif;'
      'font-variant-numeric:tabular-nums}</style>')


def label(x, y, text, size=15, color=soft, weight=400, anchor="start"):
    print(f'<text x="{x:.2f}" y="{y:.2f}" fill="{color}" font-size="{size}" '
          f'font-weight="{weight}" text-anchor="{anchor}">{escape(str(text))}</text>')


def line(x1, y1, x2, y2, color=grid, width=1, dash=""):
    print(f'<line x1="{x1:.2f}" y1="{y1:.2f}" x2="{x2:.2f}" y2="{y2:.2f}" '
          f'stroke="{color}" stroke-width="{width}" {dash}/>')


def mark(x, y, side, desc):
    title = f"<title>{escape(desc)}</title>"
    if side == "S":
        print(f'<circle cx="{x:.2f}" cy="{y:.2f}" r="4.5" fill="{colors[side]}">{title}</circle>')
    else:
        print(f'<rect x="{x-4:.2f}" y="{y-4:.2f}" width="8" height="8" fill="{colors[side]}">{title}</rect>')


label(36, 47, "1,000틱 구간별 평균 응답 시간", 27, ink, 700)
label(36, 79, "세션당 512틱 예열 후 10,000틱 측정   ·   네 번의 중앙값   ·   같은 행은 세로축이 같습니다", 16)
for i, (side, name) in enumerate([("S", "싱글 스레드"), ("M", "멀티코어")]):
    left = 836 + i * 161
    line(left, 41, left + 38, 41, colors[side], 3)
    mark(left + 19, 41, side, name)
    label(left + 47, 47, name, 16, ink, 550)

cases = [("E2", "마을 11개", 9), ("E3", "지형 22×22 · 소유자 4명", 4), ("E5", "편향 배치 6개", 2)]
for index, (case, title, workers) in enumerate(cases):
    top = 108 + index * 249
    line(36, top, 1124, top)
    peak = max(median(v) for k, v in series.items() if k[0] == case)
    step = next(x for x in [.1, .2, .25, .3, .4, .5, 1, 1.5, 2, 2.5, 3, 4, 5, 10] if x*4 >= peak * 1.03)
    for column, host in enumerate(["node", "bun"]):
        x = 85 + 558 * column
        caption = f"{host.title()}    /    {title}    ·    워커 {workers}개"
        label(x - 49, top + 34, caption, 19, ink, 650)
        label(x + 470, top + 34, "ms/틱", 15, soft, 500, "end")
        start, floor = top + 58, top + 203
        for i in range(5):
            y = floor - (floor - start)*i/4
            line(x, y, x + 412, y)
            label(x-13, y+5, f"{step*i:g}", anchor="end")
        for i in (0, 2, 4, 6, 9):
            label(x+412*i/9, floor+25, f"{(i+1)*1000:,}", 14, anchor="middle")
        for side in "SM":
            coords = []
            for i in range(10):
                last = (i+1)*1000
                value = median(series[case, host, side, last])
                assert math.isfinite(value) and 0 < value < 4*step
                xx, yy = x + 412*i/9, floor - (floor - start)*value/(4*step)
                coords.append((xx, yy, value))
            points = " ".join(f"{a:.2f},{b:.2f}" for a, b, _ in coords)
            print(f'<polyline points="{points}" fill="none" stroke="{colors[side]}" '
                  'stroke-width="3" stroke-linejoin="round"/>')
            for i, (xx, yy, value) in enumerate(coords):
                mark(xx, yy, side, f"{i*1000+1:,}~{(i+1)*1000:,}틱 · {value:.3f} ms")
            label(x+427, coords[-1][1]+5, f"{coords[-1][2]:.2f}", 16, colors[side], 650)
label(580, 870, "가로축은 각 구간의 마지막 틱입니다", 14, soft, 400, "middle")
print("</svg>")
