#!/usr/bin/env python3
"""Condense MOTIS /map/routes responses into data/lines.json.
usage: build_lines.py OUT.json AREA.json [AREA.json ...]
Stop *order* is not recoverable from this data, so only the set of stops is kept;
the app reads the order from a live trip."""
import collections, json, re, sys

AGENCY = {"SFMTA":"Muni","BA":"BART","AC":"AC Transit","CT":"Caltrain","SC":"VTA","GG":"Golden Gate Transit","GF":"Golden Gate Ferry",
 "SM":"SamTrans","SB":"SF Bay Ferry","EM":"Emery Go-Round","AM":"Capitol Corridor","CC":"County Connection","3D":"Tri Delta Transit",
 "WC":"WestCAT","WH":"Wheels","MA":"Marin Transit","SA":"SMART","UC":"Union City Transit","ST":"SolTrans","FS":"FAST","VN":"VINE",
 "PE":"Petaluma Transit","DE":"Dumbarton Express","CE":"ACE","CM":"Commute.org","MV":"Mountain View Go","AF":"Angel Island Ferry",
 "TF":"Treasure Island Ferry","SI":"SFO AirTrain"}
FEEDS = ("us-ca-SFMTA_", "us-ca-SF-bayarea_")

def main(out, files):
    lines, seen, stops, idx = {}, set(), [], {}
    for f in files:
        d = json.load(open(f)); st = d["stops"]
        for r in d["routes"]:
            if r["routeIdx"] in seen or not r["segments"]: continue
            seen.add(r["routeIdx"])
            used = {i for s in r["segments"] for i in (s["from"], s["to"])}
            feed = next((p for p in FEEDS if st[r["segments"][0]["from"]]["stopId"].startswith(p)), None)
            if not feed: continue
            for t in r["transitRoutes"]:
                op = "SFMTA" if feed == FEEDS[0] else t["id"].split(":")[0]
                if feed != FEEDS[0] and op == "SF": continue      # Muni has its own feed
                name = t["shortName"] or t["longName"]
                if op == "BA": name = re.sub(r"-[NS]$", "", name)  # one BART line, both directions
                L = lines.setdefault((op, name), dict(n=name, l=t["longName"], a=AGENCY.get(op, "Other"),
                        c=t.get("color") or "", t=t.get("textColor") or "", m=r["mode"], i=set(), s=set()))
                L["i"].add(feed + t["id"])
                for i in used:
                    s = st[i]
                    if s["stopId"] not in idx:
                        idx[s["stopId"]] = len(stops)
                        stops.append([s["stopId"], round(s["lat"], 5), round(s["lon"], 5)])
                    L["s"].add(idx[s["stopId"]])
    natural = lambda L: (L["a"], [int(x) if x.isdigit() else 10**6 for x in re.findall(r"\d+|\D+", L["n"])[:1]], L["n"])
    res = sorted(lines.values(), key=natural)
    for L in res: L["i"], L["s"] = sorted(L["i"]), sorted(L["s"])
    json.dump(dict(stops=stops, lines=res), open(out, "w"), separators=(",", ":"), ensure_ascii=False)
    print(len(res), "lines,", len(stops), "stops;", dict(collections.Counter(L["a"] for L in res)))

if __name__ == "__main__": main(sys.argv[1], sys.argv[2:])
