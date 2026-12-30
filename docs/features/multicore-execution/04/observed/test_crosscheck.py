"""Lightweight checks for the independent reader. No engine or host work."""
import unittest
from decimal import Decimal as D
from crosscheck import (gc_time, duration, diagnostic, paired, counters, reduce_series,
                        schedule, verify_values, percentile, HERE)
import json


class Measurements(unittest.TestCase):
    def test_schedule_has_every_order(self):
        record = json.loads((HERE/"run.json").read_text())
        for host, n in (("node", 300), ("web", 224)):
            actual = schedule(host, record["seed"])
            self.assertEqual(actual, record["queue"][host])
            self.assertEqual(len(actual), n)
            for first, second in zip(actual[::2], actual[1::2]):
                self.assertEqual({first["order"],second["order"]},{"AB","BA"})
                for name in ["host","stage","id","role","block"]:
                    self.assertEqual(first[name],second[name])

    def test_quantiles_keep_zeros_and_ties(self):
        self.assertEqual(percentile([0]*95 + [5]*5, 95), 0)
        self.assertEqual(percentile([0]*94 + [5]*6, 95), 5)
        self.assertEqual(percentile([1, 2, 3, 4], 50), 2)
        self.assertEqual(percentile(list(range(1,24)), 95), 22)
        self.assertIsNone(percentile([], 95))

    def test_series_cannot_silently_omit_a_zero_denominator(self):
        base = dict(p50=0,p95=5,p99=10,total=300,block100=65)
        other = {**base,"p95":0,"total":0,"block100":45}
        values = [dict(**paired(x,y),a_zero=10,b_zero=100)
                  for x, y in [(base,base),(other,base),(base,other)]]
        row = reduce_series(("web","sample","AB","both"), values)
        self.assertEqual((row["wins"],row["ties"],row["losses"]), (1,1,1))
        self.assertEqual((row["pairs"],row["b_zero"],row["speed100"]), (3,300,1))
        self.assertIsNone(row["p95"])
        self.assertIsNone(row["speed"])

    def test_overlap_and_cpu_skip_warmup_only(self):
        events = [[D("1.0"),2],[D("1.1"),1],[2,3],[5,2]]
        self.assertEqual(gc_time(events, D("2.5"), 6), 3500)
        self.assertEqual(gc_time(events, 7, 9), 0)
        d = {"cfg":{"warm":1,"count":2},
             "pair":{"A":{"elapsed":[4000,1000]}},
             "trace":{"spans":{"A":[0,1,9000,0, 2,6,1000,0, 7,8,1200,0]},"gc":events}}
        s = diagnostic(d,"A")
        self.assertEqual((s["tail"],s["tail_gc"],s["tail_main_below_half"]), (1,1,1))
        self.assertEqual((s["gc_samples"],s["gc_overlap_us"],s["main_thread_cpu95"]), (1,4000,1200))
        d["pair"]["A"]["elapsed"][0] = 3900
        with self.assertRaises(AssertionError):
            diagnostic(d,"A")

    def test_worker_window_covers_concurrent_packets_once(self):
        def packet(name, start, end):
            return [0]*5+[name]+[0]*4+[start]+[0]*4+[end]
        t = {"packets":[packet("run",3,40),packet("run",9,62),packet("finish",63,69)]}
        self.assertEqual(duration(t,"run"), 59)
        self.assertEqual(duration(t,"finish"), 6)
        self.assertEqual(duration(t,"checkpoint"), 0)

    def test_host_counters_and_padded_read_do_not_change_latency(self):
        t = dict(cores=10, ms=0, user=0, system=0, busy=0, idle=0)
        b = dict(t, ms=5, user=5000, busy=20, idle=30)
        c = dict(t, ms=1000, user=5000, busy=2005, idle=7995)
        v = counters(dict(start=t,end=b,padded=c),"node")
        self.assertEqual(v["extended_cpu"],D("0.2"))
        self.assertEqual(v["other_cpu"],D("0.3"))
        self.assertEqual(v["elapsed_ms"],5)
        verify_values({"elapsed_ms":"5","other_cpu":"0.3"},dict(elapsed_ms=5,other_cpu=D(".3")))
        with self.assertRaises(AssertionError):
            verify_values({"elapsed_ms":"1000"},dict(elapsed_ms=5))


if __name__ == "__main__":
    unittest.main()
