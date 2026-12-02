#!/usr/bin/env python3
"""Compare noop-score output against NOOP's own stored computed rows.

usage: validate.py <rescored copy.sqlite> <baseline.sqlite>
baseline.sqlite holds NOOP's my-whoop-noop dailyMetric/sleepSession rows, captured from the copy
before the helper ran (see README.md). Prints per-field match rates and the largest differences.
"""
import sqlite3, sys, json

copy, base = sys.argv[1], sys.argv[2]
c = sqlite3.connect(f"file:{copy}?mode=ro", uri=True)
c.execute(f"ATTACH 'file:{base}?mode=ro' AS b")
c.row_factory = sqlite3.Row

def close(a, b, tol):
    if a is None or b is None: return a is None and b is None
    if isinstance(a, str) or isinstance(b, str): return a == b
    return abs(a - b) <= tol

DAILY = {"recovery": 0.5, "strain": 0.05, "restingHr": 0, "avgHrv": 0.05, "totalSleepMin": 0.5,
         "efficiency": 0.005, "deepMin": 0.5, "remMin": 0.5, "lightMin": 0.5, "disturbances": 0,
         "respRateBpm": 0.05, "skinTempDevC": 0.01, "spo2Pct": 0.05, "steps": 0, "activeKcalEst": 0.5,
         "exerciseCount": 0, "avgSdnn": 0.05, "skinTempC": 0.01, "sleepHrOnly": 0}
new = {r["day"]: r for r in c.execute("SELECT * FROM main.dailyMetric WHERE deviceId='my-whoop-noop'")}
old = {r["day"]: r for r in c.execute("SELECT * FROM b.dailyMetric")}
days = sorted(set(new) | set(old))
both = [d for d in days if d in new and d in old]
out = {"daily": {"noopDays": len(old), "helperDays": len(new), "common": len(both),
                 "onlyNoop": sorted(set(old) - set(new)), "onlyHelper": sorted(set(new) - set(old))}}
fields, worst = {}, {}
full = 0
for d in both:
    allok = True
    for f, tol in DAILY.items():
        a, b = new[d][f], old[d][f]
        ok = close(a, b, tol)
        m = fields.setdefault(f, [0, 0]); m[1] += 1; m[0] += ok
        if not ok:
            allok = False
            diff = abs((a or 0) - (b or 0)) if a is not None and b is not None else float("inf")
            if diff > worst.get(f, (None, -1))[1]: worst[f] = (d, diff, b, a)
    full += allok
out["daily"]["rowsAllFieldsMatch"] = full
out["daily"]["fieldMatch"] = {f: f"{m[0]}/{m[1]}" for f, m in fields.items()}
out["daily"]["largestDiff"] = {f: {"day": w[0], "noop": w[2], "helper": w[3]} for f, w in worst.items()}

ns = {r["startTs"]: r for r in c.execute("SELECT * FROM main.sleepSession WHERE deviceId='my-whoop-noop'")}
os_ = {r["startTs"]: r for r in c.execute("SELECT * FROM b.sleepSession")}
common = sorted(set(ns) & set(os_))
sf = {"endTs": 0, "efficiency": 0.005, "restingHr": 0, "avgHrv": 0.05, "stagesJSON": 0, "startTsAdjusted": 0}
sm, sworst, sfull = {}, {}, 0
for t in common:
    allok = True
    for f, tol in sf.items():
        ok = close(ns[t][f], os_[t][f], tol)
        m = sm.setdefault(f, [0, 0]); m[1] += 1; m[0] += ok
        if not ok:
            allok = False
            if f != "stagesJSON" and ns[t][f] is not None and os_[t][f] is not None:
                diff = abs(ns[t][f] - os_[t][f])
                if diff > sworst.get(f, (None, -1))[1]: sworst[f] = (t, diff, os_[t][f], ns[t][f])
    sfull += allok
out["sleep"] = {"noopSessions": len(os_), "helperSessions": len(ns), "common": len(common),
                "onlyNoop": len(set(os_) - set(ns)), "onlyHelper": len(set(ns) - set(os_)),
                "rowsAllFieldsMatch": sfull, "fieldMatch": {f: f"{m[0]}/{m[1]}" for f, m in sm.items()},
                "largestDiff": {f: {"startTs": w[0], "noop": w[2], "helper": w[3]} for f, w in sworst.items()}}
print(json.dumps(out, indent=1))
