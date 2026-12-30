"""Independent offline reduction of the raw descriptive observations.

No JavaScript imports. Numbers are read as decimal microseconds; speed is the
paired ratio of times on the same workload. Never reject a pair for being slow.
"""
import csv
import gzip
import json
import sys
from collections import Counter, defaultdict
from decimal import Decimal as D
from hashlib import sha256
from pathlib import Path
from statistics import median

HERE = Path(__file__).resolve().parent
OLD = HERE.parent
TABLES = HERE / "tables"
RUN = "0f6f68d91272ccd5d992408e044eb880dd1ce30fe2bb50635a22e22c0c40ea57"
PROFILE = "worldProfile-100-4"
NODE = {"auto-32-2-prepare": ["AA"], "worldAuto-10-4-unsupported": ["AA"],
        "sync-10-0": ["BB"], "fallback-1025-0-1-division": ["AA"], PROFILE: ["AA", "BB"]}
WEB = {k: ["AA"] for k in ("batch-32-0-1", "batch-32-0-8", "batch-32-0-32", "fallback-1025-0-1-target")}
ROLES = {"node": NODE, "web": WEB}


def digest(path):
    return sha256(path.read_bytes()).hexdigest()


def table(name, folder=TABLES):
    with (folder / (name + ".tsv")).open() as file:
        return list(csv.DictReader(file, delimiter="\t"))


def raw(path):
    return json.loads(gzip.decompress(path.read_bytes()), parse_float=D)


def verify_values(row, expected):
    for k, value in expected.items():
        source = row[k]
        if value is None:
            assert source == "-", (k, source)
        elif isinstance(value, str):
            assert source == value, (k, source, value)
        else:
            assert abs(D(source)-D(value)) < D("0.00001"), (k, source, value)


def percentile(xs, p):
    return sorted(xs, reverse=True)[len(xs)*(100-p)//100] if xs else None


def med(xs):
    return None if any(x is None for x in xs) else median(xs)


def ratio(x, y):
    return D(x)/D(y) if y else None


def counters(marks, host):
    start, end = marks["start"], marks["end"]
    elapsed = end["ms"] - start["ms"]
    own = end["user"] + end["system"] - start["user"] - start["system"]

    def share(stop):
        used = stop["busy"] - start["busy"]
        total = used + stop["idle"] - start["idle"]
        child = stop["user"] + stop["system"] - start["user"] - start["system"]
        return ratio(max(0, used - D(child)/1000), total)

    capacity = end["busy"] + end["idle"] - start["busy"] - start["idle"]
    return dict(elapsed_ms=elapsed, process_cpu_ms=D(own)/1000 if host == "node" else None,
                other_cpu=share(end), extended_cpu=share(marks.get("padded", end)),
                cpu_capacity_ratio=ratio(capacity, elapsed*start["cores"]))


def gc_time(events, start, end):
    # Count time covered by one or more GC events using a boundary sweep.
    points = []
    for left, length, *_ in events:
        a, b = max(start, left), min(end, left + length)
        if b > a:
            points.extend([(a, 1), (b, -1)])
    previous, active, total = start, 0, 0
    for point, change in sorted(points):
        if active:
            total += point - previous
        active += change
        previous = point
    assert active == 0
    return total * 1000


def diagnostic(d, label):
    trace, cfg, arm = d["trace"], d["cfg"], d["pair"][label]
    spans = trace["spans"][label]
    assert len(spans) == 4*(cfg["warm"] + cfg["count"])
    measured = spans[4*cfg["warm"]:]
    cutoff = percentile(arm["elapsed"], 95)
    pauses, cpu, tail = [], [], []
    for i, latency in enumerate(arm["elapsed"]):
        begin, end, user, system = measured[4*i:4*i+4]
        assert abs((end-begin)*1000-latency) <= D(".000501")
        pauses.append(gc_time(trace["gc"], begin, end))
        cpu.append(user + system)
        if latency >= cutoff:
            tail.append(i)
    return dict(side=label, p95=cutoff, main_thread_cpu95=percentile(cpu, 95),
                gc_overlap_us=sum(pauses), gc_samples=sum(x > 0 for x in pauses),
                tail=len(tail), tail_gc=sum(pauses[i] > 0 for i in tail),
                tail_main_below_half=sum(arm["elapsed"][i] > 2*cpu[i] for i in tail))


def duration(t, name):
    rows = [p for p in t["packets"] if p[5] == name]
    return max(p[15] for p in rows) - min(p[10] for p in rows) if rows else 0


def world_cost(a):
    times, runs = a["elapsed"], a["timing"]
    total = sum(times)
    packets = [p for item in runs for p in item["packets"]]
    return dict(total_us=total, round_21_us=times[20], round_85_us=times[84],
                round_share=ratio(times[20]+times[84], total), peak_bytes=a["stopped"]["high"],
                sent_bytes=sum(p[7] for p in packets), received_bytes=sum(p[8] for p in packets),
                host_us=sum(t["host"] for t in runs), front_us=sum(t["front"] for t in runs),
                reply_us=sum(t["untilReply"] for t in runs), commit_us=sum(t["commit"] for t in runs),
                **{k+"_us": sum(duration(t, k) for t in runs) for k in ("checkpoint", "run", "finish")})


def verify_phases(d, rows):
    a, b, warm = d["pair"]["A"], d["pair"]["B"], d["cfg"]["warm"]
    for i, t in enumerate(b["timing"]):
        packets = t["packets"]
        run = [p for p in packets if p[5] == "run"]
        values = dict(tick=b["ticks"][warm+i], commit=b["commits"][warm+i],
                      a_us=a["elapsed"][i], b_us=b["elapsed"][i], front_us=t["front"],
                      reply_us=t["untilReply"], commit_us=t["commit"], host_us=t["host"],
                      checkpoint_us=duration(t, "checkpoint"), run_us=duration(t, "run"),
                      entry_max_us=max(p[12]-p[11] for p in run), work_max_us=max(p[13]-p[12] for p in run),
                      return_max_us=max(p[14]-p[13] for p in run), finish_us=duration(t, "finish"),
                      sent_bytes=sum(p[7] for p in packets), received_bytes=sum(p[8] for p in packets),
                      managed_bytes=t["managed"])
        verify_values(next(rows), dict(**d["slot"], round=i+1, **values))


def verify_villages(villages):
    if not villages:
        return
    rows = table("node-villages")
    assert len(rows) == len(villages)
    prior = table("villages", OLD / "followup/tables")
    for row in rows:
        case, i = row["id"], int(row["round"])-1
        times = villages.pop((case, i))
        a, b = zip(*times)
        expected = dict(a_median_us=med(a), b_median_us=med(b), tick=i+107, pairs=len(times),
                        paired_delta_us=med([y-x for x, y in times]),
                        checkpoint=int(case != "sync-10-0" and i in (20, 84)))
        if case != PROFILE:
            for field in ("active", "changed", "decisions"):
                expected[field] = int(prior[i][field])
        verify_values(row, expected)
    assert not villages


def schedule(host, seed):
    rows = []

    def coin(*parts):
        return sha256("/".join(map(str, [seed, *parts])).encode()).hexdigest()

    for group, rounds in [("control", 5), ("product", 23), ("diagnostic", int(host == "node"))]:
        for block in range(1, rounds+1):
            items = []
            for case, controls in ROLES[host].items():
                roles = controls if group == "control" else ["AB" if group == "product" else "trace"]
                for role in roles:
                    items.append((coin("observed", host, "queue", block, case, role), case, role))
            for _, case, role in sorted(items):
                stage = ("P3" if role == "trace" else "P1" if case == PROFILE else
                         "P2" if role == "AB" else "P0")
                key = (coin("order", stage, block, case, role) if host == "node" else
                       coin("observed", host, "order", block, case, role))
                for order in (["BA", "AB"] if int(key[0], 16) & 1 else ["AB", "BA"]):
                    rows.append(dict(host=host, no=len(rows)+1, stage=stage, id=case,
                                     block=block, order=order, role=role))
    return rows


def check_history(host):
    receipts = {(r["host"], r["id"]): r for r in table("ledger", OLD / "followup/tables")}
    originals = {(r["host"], r["case"]): r for r in table("decisions", OLD / "tables")}
    assert sum(int(r["pairs_used"]) for r in originals.values()) == 790
    assert sum(int(r["added"]) for r in receipts.values()) == 20
    references = {}
    for case in ROLES[host]:
        prev, original = receipts[host, case], originals[host, case]
        assert int(prev["total"]) == int(prev["added"]) + int(original["pairs_used"])
        assert prev["stage"] == original["evidence_build"]
        archive = raw(OLD / "data" / prev["stage"] / host / (case+".json.gz"))
        assert archive["complete"] and len(archive["pairs"]) == 5
        references[case] = (archive["cfg"], archive["pairs"][0], int(prev["total"]))
    return references


def check_arm(a, source, label, cfg):
    assert a["actual"] == label
    for key in ("hash", "proof", "steps", "ticks", "commits", "last", "oracle", "placement",
                "snapshot", "summaries", "selection", "bytes"):
        assert a.get(key) == source.get(key), (cfg["id"], key)
    xs = a["elapsed"]
    assert len(xs) == cfg["count"] and all(t >= 0 and D(t)*1000 == int(D(t)*1000) for t in xs)
    parallel = cfg["id"] == PROFILE and label == "B"
    stopped = a.get("stopped")
    if stopped is not None:
        assert stopped["launched"] == (4 if parallel else 0)
        assert all(stopped[k] == 0 for k in ("used", "alive", "pending", "retiring", "bytes"))
        assert stopped["high"] <= 256 * 1024**2
        assert len(a["timing"]) == len(xs)
        if parallel:
            assert sorted(Counter(r["slot"] for r in a["placement"]["owners"]).values()) == [25]*4
        for i, t in enumerate(a["timing"]):
            assert abs(sum(t[k] for k in ["front","untilReply","commit"])-xs[i]) < D(".005")
            packets = t["packets"]
            if parallel:
                counts = Counter(p[5] for p in packets)
                assert counts["run"] == counts["finish"] == 4
                assert counts["checkpoint"] == (4 if i in (20, 84) else 0)
                assert all(p[6] == 25 for p in packets if p[5] == "run")
                assert len(set((p[1], p[2], p[3], p[4]) for p in packets)) == len(packets)
            else:
                assert not packets
    if cfg["count"] == 500:
        assert a["steps"] == 550 and len(a["blocks"]) == 5 and min(a["blocks"]) >= 0
    decision = a.get("placement") or a.get("selection") or {}
    excluded = decision.get("excluded") or {}
    info = stopped or {}
    return {"count": len(xs), "zero": xs.count(0), "min": min(xs), "max": max(xs),
            "path": decision.get("selected") or decision.get("last") or "sync",
            "reason": decision.get("reason") or excluded.get("reason") or "-",
            "launched": info.get("launched", 0), "bytes_high": info.get("high", decision.get("peakBytes", 0)),
            "first": a["first"], "close": a["close"], "prelude": a.get("prelude", a.get("beforeSplit")),
            **{k: a.get(k) for k in ("open", "setup", "compile", "installed", "split")},
            **{"p"+str(p): percentile(xs, p) for p in (50,95,99)}, "total": sum(xs),
            "block100": 20*sum(a["blocks"]) if "blocks" in a else None, "called": label, "result": a["hash"]}


def paired(a, b):
    result = {}
    for key, name in (("p50","50"),("p95","95"),("p99","99"),("total","_total"),("block100","100")):
        x, y = a[key], b[key]
        result["a"+name], result["b"+name] = x, y
        result["d"+name] = None if x is None else y-x
    return {**result, "p95":ratio(b["p95"], a["p95"]), "speed":ratio(a["total"],b["total"]),
            "speed100":ratio(a["block100"],b["block100"])}


def reduce_series(key, observations):
    host, case, role, order = key
    kind, delta = (("speed100", "d100") if host == "web" else
                   ("speed", "d_total") if case == PROFILE else ("p95", "d95"))
    ratios = [v[kind] for v in observations]
    valid = all(v is not None for v in ratios)
    changes = [v[delta] for v in observations]
    keys = [k for k in observations[0] if k not in ("a_zero", "b_zero")]
    summary = {k: med([v[k] for v in observations]) for k in keys}
    ranked = sorted(ratios) if valid else []
    return dict(**summary, metric=kind, pairs=len(changes), wins=sum(v < 0 for v in changes),
                losses=sum(v > 0 for v in changes), ties=changes.count(0),
                median_abs_delta=median(list(map(abs, changes))), ratios=len(ratios)-ratios.count(None),
                a_zero=sum(v["a_zero"] for v in observations), b_zero=sum(v["b_zero"] for v in observations),
                ratio_min=ranked[0] if valid else None, ratio_max=ranked[-1] if valid else None,
                ratio_q25=percentile(ranked, 25), ratio_q75=percentile(ranked, 75),
                fifth=ranked[4] if len(ranked) == 23 else None,
                nineteenth=ranked[18] if len(ranked) == 23 else None)


def check_host(host, reg):
    path = HERE / ("data-"+host)
    queue = schedule(host, reg["seed"])
    assert reg["queue"][host] == queue
    lines = (path / "events.jsonl").read_bytes().splitlines()
    events = [json.loads(line) for line in lines]
    first, last = events[0], events[-1]
    assert first["kind"] == "open" and first["host"] == host and first["registry"] == RUN
    assert last["kind"] == "closed"
    n = last["count"]
    assert last["reason"] == ("planned" if n == len(queue) else "time")
    assert n <= len(queue) and len(lines) == n*3+2
    assert first["until"] == first["started"] + (reg["timing"][host]-600)*1000
    assert last["at"] <= first["started"]+reg["timing"][host]*1000
    assert {p.name for p in path.iterdir()} == {"events.jsonl"} | {f"pair-{i}.json.gz" for i in range(1,n+1)}
    for i, event in enumerate(events):
        assert event["seq"] == i and (not i or events[i-1]["at"] <= event["at"])
        assert event["previous"] == (sha256(lines[i-1]).hexdigest() if i else None)
    refs = check_history(host)
    arms, pairs, clocks, proofs = [table(host+"-"+name) for name in ("arms", "pairs","clocks","proofs")]
    assert len(arms) == len(clocks) == n*2 and len(pairs) == len(proofs) == n
    groups = defaultdict(list)
    amounts = Counter()
    seen = set()
    villages = defaultdict(list)
    for name in ("world", "phases", "traces"):
        if host == "web":
            assert not (TABLES / ("web-"+name+".tsv")).exists()
    def derived(name):
        filename = host+"-"+name
        return iter(table(filename) if (TABLES / (filename+".tsv")).exists() else [])
    world, phases, traces = map(derived, ["world", "phases", "traces"])
    windows = derived("windows")
    samples, warm = 0, 0
    for i, slot in enumerate(queue[:n]):
        seq, case, role = slot["no"], slot["id"], slot["role"]
        request, pending, complete = events[i*3+1:i*3+4]
        assert [e["kind"] for e in (request,pending,complete)] == ["request","pending","complete"]
        assert all(e["no"] == seq for e in (request,pending,complete))
        assert pending["at"] < first["until"]
        receipt = path / f"pair-{seq}.json.gz"
        assert complete["ref"] == {"file":receipt.name,"digest":digest(receipt)}
        d = raw(receipt)
        assert d["registry"] == RUN and d["slot"] == slot
        assert (d["pid"],d["origin"]) not in seen
        seen.add((d["pid"],d["origin"]))
        assert d["hashes"] == reg["programs"][d["bundle"]]["hashes"]
        verify_values(proofs[i], dict(host=host, no=seq, pid=d["pid"], origin=d["origin"],
                            started=d["before"]["at"], stopped=d["after"]["at"], program=d["bundle"],
                            main=d["hashes"]["main"], worker=d["hashes"].get("worker","-"),
                            verified=d["pair"]["A"]["hash"]))
        assert d["machine"]["cpu"] == "Apple M1 Max" and d["machine"]["cores"] == 10
        if host == "web":
            assert d["secure"] and d["isolated"] and d["cores"] == 10
            assert d["chrome"] == "159.0.8154.113"
        cfg, prev, _ = refs[case]
        assert cfg == d["cfg"] and d["pair"]["order"] == slot["order"]
        assert list(d["arms"]) == list(slot["order"])
        assert ("trace" in d) == (role == "trace")
        for position, k in enumerate(slot["order"], 1):
            if host == "web":
                arm = d["pair"][k]
                for index, mean in enumerate(arm["blocks"], 1):
                    a, b = 100*(index-1), 100*index
                    ticks = arm["elapsed"][a:b]
                    verify_values(next(windows), dict(**slot, side=k, called=arm["actual"], position=position,
                                  window=index, first_tick=a+1, last_tick=b, window_us=100*mean,
                                  per_tick_us=mean, zero=ticks.count(0), p50=percentile(ticks,50),
                                  p95=percentile(ticks,95)))
            if case == PROFILE:
                data = d["pair"][k]
                verify_values(next(world), dict(**slot,side=k,called=data["actual"],**world_cost(data)))
            if role == "trace":
                verify_values(next(traces), dict(**slot, **diagnostic(d, k)))
        if role == "trace" and case == PROFILE:
            verify_phases(d, phases)
        if role == "AB" and cfg["kind"] in ("worldAuto","worldProfile","sync"):
            for j, both in enumerate(zip(d["pair"]["A"]["elapsed"], d["pair"]["B"]["elapsed"])):
                villages[case,j].append(both)
        sides = []
        for j, label in enumerate("AB"):
            choice = label if role in ("AB","trace") else role[0]
            assert choice == d["arms"][label]["choice"]
            stats = check_arm(d["pair"][label],prev[choice],choice,cfg)
            usage = counters(d["arms"][label], host)
            verify_values(arms[2*i+j],dict(**slot,**stats,side=label,**usage))
            sides.append(stats)
        for j, name in enumerate(("pre","post")):
            clock = d[name]
            assert len(clock["empty"]) == len(clock["consecutive"]) == 8192
            xs = [x for x in clock["consecutive"] if x > 0]
            verify_values(clocks[2*i+j],dict(host=host,no=seq,point=name,positive=len(xs),
                min_ns=min(xs) if xs else None,step95_ns=percentile(xs,95),empty95_ns=percentile(clock["empty"],95)))
        values = dict(**paired(*sides),a_zero=sides[0]["zero"],b_zero=sides[1]["zero"])
        verify_values(pairs[i],dict(**slot,**values,receipt=complete["ref"]["digest"],
                      prepare_ms=pending["at"]-request["at"],pair_ms=complete["at"]-pending["at"],
                      load_start=d["startLoad"][0],load_end=d["endLoad"][0],
                      step95_before_ns=clocks[2*i]["step95_ns"],step95_after_ns=clocks[2*i+1]["step95_ns"],
                      empty95_before_ns=clocks[2*i]["empty95_ns"],empty95_after_ns=clocks[2*i+1]["empty95_ns"]))
        for order in ("both",slot["order"]):
            groups[host,case,role,order].append(values)
        amounts[case,role] += 1
        samples += 2*cfg["count"]
        warm += 2*cfg["warm"]
    verify_villages(villages)
    for rows in (world, phases, traces, windows):
        assert next(rows, None) is None
    for row in table(host+"-summary"):
        key = tuple(row[k] for k in ("host","id","role","order"))
        verify_values(row, reduce_series(key, groups.pop(key)))
    assert not groups
    ledger = table(host+"-ledger")
    assert set(r["id"] for r in ledger) == set(ROLES[host])
    for row in ledger:
        case = row["id"]
        prior = refs[case][2]
        planned = sum(s["id"] == case for s in queue)
        counts = [amounts[case,k] for k in ("AA","BB","AB","trace")]
        verify_values(row,dict(aa=counts[0],bb=counts[1],product=counts[2],diagnostic=counts[3],
            added=sum(counts),prior=prior,total=prior+sum(counts),remaining=planned-sum(counts),
            samples=sum(counts)*2*refs[case][0]["count"]))
    total, = table(host+"-totals")
    count = Counter(s["role"] for s in queue[:n])
    verify_values(total,dict(host=host,observed=n,planned=len(queue),samples=samples,warmups=warm,
        opened=first["started"],closed=last["at"],elapsed_ms=last["at"]-first["started"],
        control=count["AA"]+count["BB"],product=count["AB"],diagnostic=count["trace"],reason=last["reason"]))
    for line in (TABLES / (host+".sha256")).read_text().splitlines():
        signature, name = line.split("  ")
        assert digest(HERE / name) == signature
    print(host, n, "pairs", samples, "samples", len(ledger), "conditions independently reproduced")
    return first["started"], last["at"], n


def main(hosts):
    assert digest(HERE / "run.json") == RUN
    reg = json.loads((HERE / "run.json").read_text())
    for name, code in reg["sources"].items():
        assert digest(HERE / name) == code, name
    results = sorted(check_host(host, reg) for host in hosts)
    if len(results) == 2:
        assert results[0][1] <= results[1][0]
        current = sum(row[-1] for row in results)
        assert current + 810 <= 1334
        print("new", current, "cumulative", current+810)


if __name__ == "__main__":
    if not __debug__:
        raise SystemExit("run with assertions enabled")
    main(sys.argv[1:] or ["node","web"])
