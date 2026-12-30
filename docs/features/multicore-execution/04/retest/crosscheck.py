"""P3, checked from bytes without JavaScript, engine calls or host probes.

This is a verifier for the recorded stop. A nonempty product campaign must
never be accepted by a verifier for a zero-pair campaign.
"""
import csv
import gzip
import json
import sys
from collections import Counter
from datetime import datetime, timezone
from decimal import Decimal as D
from hashlib import sha256
from pathlib import Path

HERE = Path(__file__).resolve().parent
DATA = HERE / "data"
TABLES = HERE / "tables"
OLD = HERE.parent
DESIGN = OLD.parent / "02/measurement"
REGISTERED = "1d021149422fe2bfb04464a33fc77f768b8e7e460014676531369f152243fe45"
SMALL = {"auto-32-2-prepare": "AA", "worldAuto-10-4-unsupported": "AA",
         "sync-10-0": "BB", "fallback-1025-0-1-division": "AA"}
PROFILE = "worldProfile-100-4"
WEB = {f"batch-32-0-{adds}" for adds in (1, 8, 32)} | {"fallback-1025-0-1-target"}


def digest(path):
    return sha256(path.read_bytes()).hexdigest()


def read(path):
    return json.loads(path.read_bytes())


def raw(path):
    return json.loads(gzip.decompress(path.read_bytes()), parse_float=D)


def table(name, directory=TABLES):
    with (directory / (name + ".tsv")).open() as stream:
        return list(csv.DictReader(stream, delimiter="\t"))


def strings(row):
    return {k: str(v) for k, v in row.items()}


def check_files(parent, listing, count):
    names = set()
    for line in (parent / listing).read_text().splitlines():
        expected, name = line.split("  ")
        assert name not in names and digest(parent / name) == expected, name
        names.add(name)
    assert len(names) == count


def check_schedule(reg):
    seed = reg["seed"]
    slots = []

    def generate(stage, items, rounds):
        for block in range(1, rounds + 1):
            def key(domain, item):
                text = "/".join([seed, domain, stage, str(block), *item])
                return sha256(text.encode()).hexdigest()

            for item in sorted(items, key=lambda x: key("shuffle", x)):
                orders = ["AB", "BA"]
                if int(key("order", item)[0], 16) % 2:
                    orders.reverse()
                for order in orders:
                    slots.append(dict(no=len(slots) + 1, stage=stage, id=item[0],
                                      role=item[1], block=block, order=order))

    generate("P0", list(SMALL.items()), 5)
    generate("P1", [(PROFILE, "AA"), (PROFILE, "BB")], 5)
    generate("P1", [(PROFILE, "AB")], 23)
    generate("P2", [(k, "AB") for k in SMALL], 23)
    generate("P3", [(k, "trace") for k in [*SMALL, PROFILE]], 1)
    assert len(slots) == 300 and slots == reg["slots"]


def check_journal(reg):
    assert {p.name for p in DATA.iterdir()} == {"events.jsonl", "host.json.gz"}
    body = (DATA / "events.jsonl").read_bytes()
    assert body.endswith(b"\n")
    lines = body.splitlines()
    events = [json.loads(line) for line in lines]
    assert [e["kind"] for e in events] == ["open", "host", "halt"]
    for i, event in enumerate(events):
        assert event["seq"] == i
        assert event["previous"] == (sha256(lines[i-1]).hexdigest() if i else None)
    opening, host, halt = events
    assert opening["registration"] == digest(HERE / "registration.json") == REGISTERED
    start = opening["start"]
    assert start == 1798559555000
    assert start <= opening["at"] <= host["at"] <= halt["at"] < start + 170 * 60000
    assert halt["no"] == 0 and halt["reason"] == "clock"
    assert host["ref"] == {"file": "host.json.gz", "digest": digest(DATA / "host.json.gz")}
    recorded = raw(DATA / "host.json.gz")
    point = recorded["point"]
    where = datetime.fromisoformat(point["at"].replace("Z", "+00:00")).timestamp() * 1000
    assert opening["at"] <= where <= host["at"]
    assert point["power"] == "Now drawing from 'AC Power'"
    assert point["thermal"].splitlines() == [
        "Note: No " + k + " has been recorded" for k in
        ("thermal warning level", "performance warning level", "CPU power status")]
    session = opening["session"]
    baseline = read(OLD.parent / "03/baseline.json")
    machine = baseline["machine"].copy()
    assert machine.pop("chrome") == reg["web"]["chrome"]
    assert session["machine"] == {**machine, "v8": "13.6.233.17-node.50",
                                  "args": ["--expose-gc"], "cores": 10}
    assert session["head"] == baseline["revision"]
    assert session["lockfile"] == baseline["lockfile"]["sha256"]
    assert session["conditionSet"] == digest(OLD / "conditions.mjs")
    b3 = read(OLD / "campaigns.json")["B3"]
    assert session["build"] == b3["source"] and session["tree"] == b3["tree"]
    return recorded["clock"], dict(start=start, opened=opening["at"], halted=halt["at"])


def stats(host, name, xs, start=0):
    # Work backwards from the highest sample. In particular rank 7783
    # leaves precisely 409 larger values in the 8192-sample Node sequence.
    assert xs and all(type(x) is int and x >= 0 for x in xs)
    values = sorted((x for x in xs if x or name == "empty"), reverse=True)
    n = len(values)

    def percentile(p):
        return values[n * (100-p) // 100] if n else "-"

    return dict(host=host, probe=name, first=start + 1, last=start + len(xs),
                samples=len(xs), zeros=xs.count(0), ranked=n,
                min_ns=values[-1] if n else "-", p50_ns=percentile(50),
                p90_ns=percentile(90), rank95=n - n // 20, p95_ns=percentile(95),
                p99_ns=percentile(99), max_ns=values[0] if n else "-",
                over_ns_limit=sum(x > 250 for x in xs), allowed_over=n // 20)


def admissible(record):
    def within(samples):
        return 20 * sum(x > 250 for x in samples) <= len(samples)
    positive = [x for x in record["consecutive"] if x > 0]
    return len(positive) >= 128 and within(positive) and within(record["empty"])


def check_clocks(node, reg):
    saved = OLD / "followup/data/clock.json.gz"
    assert digest(saved) == reg["web"]["source"]
    web = raw(saved)
    assert web["secure"] and web["isolated"] and web["complete"]
    assert web["meta"]["chrome"] == reg["web"]["chrome"]
    web_ns = {k: [int(x * 1000) for x in web[k]] for k in ("consecutive", "empty")}
    rows, segments = [], []
    for host, record in (("node", node), ("web", web_ns)):
        for kind in ("consecutive", "empty"):
            xs = record[kind]
            assert len(xs) == 8192
            rows.append(stats(host, kind, xs))
            for i in range(0, len(xs), 1024):
                segments.append(stats(host, kind, xs[i:i+1024], i))
        assert not admissible(record), host
    assert list(map(strings, rows)) == table("clock")
    assert list(map(strings, segments)) == table("segments")
    assert rows[2]["min_ns"] == reg["web"]["minimumNs"] and reg["web"]["guard"] is None
    for row in rows:
        print(row["host"], row["probe"], "p95", row["p95_ns"], "ns, over 250",
              row["over_ns_limit"], "allowed", row["allowed_over"])


def check_budget(timings, reg):
    old = table("decisions", OLD / "tables")
    previous = table("ledger", OLD / "followup/tables")
    history = {r["id"]: r for r in previous}
    targets = {r["case"]: r for r in old if r["status"] in ("miss", "unresolved")}
    assert set(targets) == set(history) == set(reg["history"]) == set(SMALL) | {PROFILE} | WEB
    ledger = table("ledger")
    assert len(ledger) == len({r["id"] for r in ledger}) == len(history) == 9
    unused = Counter()
    for row in ledger:
        case = row["id"]
        original, receipt = targets[case], history[case]
        host = "web" if case in WEB else "node"
        used = int(original["pairs_used"]) + int(receipt["added"])
        assert used == int(receipt["total"]) == (5 if host == "web" else 15)
        assert reg["history"][case] == dict(stage=original["evidence_build"], status=original["status"],
                                            reason=original["miss"], prior=used)
        balance = 46 + (20 if case == PROFILE else 10) + (2 if host == "node" else 0)
        unused[host] += balance
        assert row == strings(dict(host=host, id=case, metric="speed" if case == PROFILE else "p95",
            evidence=original["evidence_build"], previous=original["status"],
            stage="P1" if case == PROFILE else "P2", admission="clock", control="not-run",
            product="not-run", trace="not-run", added=0, total=used, unused=balance,
            cap=used + balance, retained=original["status"]))
    counts = Counter(r["status"] for r in old)
    prior = sum(int(r["pairs_used"]) for r in old)
    more = sum(int(r["added"]) for r in previous)
    assert (prior, more, unused["node"], unused["web"]) == (790, 20, 300, 224)
    totals = dict(**timings, prior=prior, followup=more, added=0, total=prior+more,
                  nodeUnused=unused["node"], webUnused=unused["web"], **counts)
    assert [strings(totals)] == table("totals")
    print("P0 clock stop, zero charges; P1/P2 withheld; 9 inherited decisions; P3", dict(counts))


def check():
    assert __debug__
    check_files(OLD, "tables/observations.sha256", 180)
    check_files(OLD / "followup", "tables/receipts.sha256", 6)
    check_files(HERE, "tables/receipts.sha256", 7)
    reg = read(HERE / "registration.json")
    for name, value in reg["sources"].items():
        assert digest(HERE / name) == value, name
    design = read(DESIGN / "plan.json")
    assert design["environment"]["maxClockNs"] == 250
    assert design["environment"]["clockSamples"] == 8192
    assert design["environment"]["minPositiveSamples"] == 128
    for name, value in design["pinned"].items():
        assert digest(OLD / name) == value, name
    check_schedule(reg)
    clock, timings = check_journal(reg)
    check_clocks(clock, reg)
    check_budget(timings, reg)
    return timings


def close(timings, create):
    path = TABLES / "closure.json"
    names = ["tables/receipts.sha256", "report.mjs", "crosscheck.py"]
    hashes = {name: digest(HERE / name) for name in names}
    if create:
        stopped = int(datetime.now(timezone.utc).timestamp() * 1000)
        assert timings["halted"] <= stopped <= timings["start"] + 180 * 60000
        with path.open("x") as out:
            json.dump(dict(**timings, checked=stopped, elapsedMs=stopped-timings["start"],
                           artifacts=hashes), out, indent=2)
            out.write("\n")
    result = read(path)
    assert all(result[k] == v for k, v in timings.items())
    assert result["artifacts"] == hashes
    assert timings["halted"] <= result["checked"] <= timings["start"] + 180 * 60000
    assert result["checked"] - result["start"] == result["elapsedMs"]
    print("Budget to independent check:", result["elapsedMs"], "ms")


if __name__ == "__main__":
    if not __debug__:
        raise SystemExit("assertions required")
    mode = sys.argv[1:] or ["--check"]
    assert len(mode) == 1 and mode[0] in ("--check", "--close", "--before-close")
    times = check()
    if mode != ["--before-close"]:
        close(times, mode == ["--close"])
