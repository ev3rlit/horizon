"""Post hoc descriptive contrasts for the fixed cohorts. No engine or runner dependency."""

import csv
import gzip
import json
import os
import statistics
import sys
from collections import Counter
from pathlib import Path

base = Path(os.environ.get("POLICY04_OUT", Path(__file__).resolve().parent))
med = statistics.median


def table(phase, name):
    with (base / phase / (name + ".tsv")).open() as f:
        return list(csv.DictReader(f, delimiter="\t"))


def print_block(name, fields, rows):
    print("\n", name, len(rows))
    for field in fields.split():
        values = [float(r[field]) for r in rows if r[field] != "-"]
        if values:
            print(field, round(med(values), 3), end="   ")
    print()


def collect(phase):
    directory = base / phase
    preps = []
    impact = []
    for f in sorted((directory / "data").glob("*.gz")):
        with gzip.open(f) as handle:
            data = json.load(handle)
        t = data["trial"]
        if t["id"] not in ("E3", "E4") or t["policy"] != "D":
            continue
        seq = []
        for index, decision in enumerate(data["decisions"]):
            action = [e for e in data["events"] if e["loop"] == index]
            cost = sum(e["end"] - e["start"] for e in action)
            inside = sum(e["marks"][-1] - e["marks"][0] for e in action)
            after = decision["after"]
            seq.append(
                dict(
                    key=t["key"],
                    env=t["host"],
                    experiment=t["id"],
                    side=t["side"],
                    version=t["version"],
                    n=index + 1,
                    width=after["actual"],
                    created=after["launched"],
                    reused=after["reused"],
                    reason=after["reason"],
                    winner=after.get("winner"),
                    costUs=int(inside * 1000 / t["settings"]["rounds"] + 0.5),
                    score=after["scores"].get(str(after["width"])),
                    fullScore=after["scores"].get("4"),
                    openMs=round(action[0]["end"] - action[0]["start"], 6),
                    totalMs=round(cost, 6),
                )
            )
        preps.append(seq)
        if phase == "B1":
            warm = next(x for x in seq if x["reused"] == 4)
            times = [(e["end"] - e["start"], e["loop"] + 1) for e in data["events"] if e["op"] == "round"]
            # The 95th percentile of 256 samples is rank 244. Count local
            # rounds among the 13 slowest, breaking duration ties by order.
            tail = sorted(times, key=lambda p: -p[0])[:13]
            total = sum(e["end"] - e["start"] for e in data["events"] if e["loop"] >= 3)
            impact.append(
                dict(
                    key=t["key"],
                    host=t["host"],
                    order=t["order"],
                    side=t["side"],
                    version=t["version"],
                    firstFullReuse=warm["n"],
                    warmCostUs=warm["costUs"],
                    resultingScoreUs=warm["score"],
                    firstThreeMs=round(
                        sum(e["end"] - e["start"] for e in data["events"] if e["loop"] < 3), 6
                    ),
                    afterThreeMs=round(total, 6),
                    localRounds=sum(seq[i - 1]["width"] == 0 for _, i in times),
                    localInSlowest13=sum(seq[i - 1]["width"] == 0 for _, i in tail),
                    open14InSlowest13=sum(i == 14 for _, i in tail),
                    open14Ms=seq[13]["totalMs"],
                    switches=sum(a["width"] != b["width"] for a, b in zip(seq, seq[1:])),
                )
            )
    if not preps:
        return
    header = list(preps[0][0])
    with (directory / "adaptive.tsv").open("w") as f:
        tsv = csv.DictWriter(f, fieldnames=header, delimiter="\t", lineterminator="\n")
        tsv.writeheader()
        for seq in preps:
            tsv.writerows(seq)
    if impact:
        with (directory / "impact.tsv").open("w") as f:
            tsv = csv.DictWriter(f, fieldnames=list(impact[0]), delimiter="\t", lineterminator="\n")
            tsv.writeheader()
            tsv.writerows(impact)
    for env, code, side in sorted(
        set((s[0]["env"], s[0]["experiment"], s[0]["side"] if phase != "A" else "*") for s in preps)
    ):
        runs = [
            s
            for s in preps
            if s[0]["env"] == env and s[0]["experiment"] == code and side in ("*", s[0]["side"])
        ]
        print(phase, code, env, side, "count", len(runs))
        print("choices", Counter(",".join(str(r["width"]) for r in s) for s in runs))
        print("opens 1,2,3,4,5,6,11,12,13: elapsed,open,observed,score4")
        for i in (0, 1, 2, 3, 4, 5, 10, 11, 12):
            print(
                i + 1,
                *[
                    round(med([s[i][k] for s in runs]), 2)
                    for k in ("totalMs", "openMs", "costUs", "fullScore")
                ],
            )
        probes = [next((i for i, r in enumerate(s) if r["reused"] == 4), None) for s in runs]
        print(
            "first fully reused 4-worker observation",
            Counter(i + 1 if i is not None else None for i in probes),
        )
        print(
            "cheaper than the prior open but still not selected after the confirmation hold",
            sum(
                s[i]["costUs"] < s[i - 1]["costUs"] and s[i + 2]["width"] != 4
                for s, i in zip(runs, probes)
                if i and i + 2 < len(s)
            ),
        )
        print("after first three", round(med(sum(x["totalMs"] for x in s[3:]) for s in runs), 3))
    if phase != "A":
        return
    arms = table(phase, "arms")
    pairs = table(phase, "pairs")
    for env in ["node", "chrome"]:
        for order in ["world", "batch"]:
            keys = [
                r["key"]
                for r in pairs
                if r["host"] == env and r["B"] == "together" and r["first"] == order
            ]
            for side in ["A", "B"]:
                print_block(
                    (env, order, side),
                    "wall open elapsed world95 batch95 probe",
                    [r for r in arms if r["key"] in keys and r["side"] == side],
                )
        for exp, condition in [
            ("E3", "G"),
            ("E4", "G"),
            ("E4", "D"),
            ("E4", "T"),
            ("E5", "R"),
            ("E5", "B"),
            ("E7", "D"),
            ("E7", "prepare1"),
            ("E7", "prepare2"),
            ("E8", "stay4"),
            ("E8", "4to4"),
            ("E8", "4to2"),
        ]:
            rows = [
                r
                for r in arms
                if r["host"] == env
                and r["id"] == exp
                and r["policy"] == condition
                and (exp != "E5" or r["input"] == "skew")
            ]
            print_block(
                (env, exp, condition),
                "wall open work first p95 p99 overlap spread95 localReduction save close mid resume boundaryGap tail60",
                rows,
            )
        for code, size, policy in [
            ("E2", "17", "S"),
            ("E2", "17", "D"),
            ("E2", "100", "S"),
            ("E2", "100", "D"),
        ]:
            keys = [
                r["key"]
                for r in pairs
                if r["host"] == env and r["id"] == code and r["input"] == size and r["A"] == "S"
            ]
            rows = [r for r in arms if r["key"] in keys and r["policy"] == policy]
            print_block(
                (env, size, policy), "wall first first20 last100 periodicMs ordinary95 p95 p99", rows
            )


if __name__ == "__main__":
    collect(sys.argv[1] if len(sys.argv) > 1 else "A")
