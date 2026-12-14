"""Fetch Airbnb listing details + nearby towns/drive times.

Usage:
  python enrich.py ids <id> [<id> ...]      -> prints JSON for those listings
  python enrich.py firebase <database-url>  -> fills in houses with status "pending"

Only uses the Python standard library.
"""
import base64
import json
import math
import re
import sys
import time
import urllib.parse
import urllib.request

UA_BROWSER = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
              "(KHTML, like Gecko) Chrome/130.0 Safari/537.36")
UA_TOOL = "bsb-velovacances-map/1.0"
PIC = "https://a0.muscache.com/im/pictures/"


def get(url, ua=UA_BROWSER, data=None, method=None, headers=None):
    h = {"User-Agent": ua, "Accept-Language": "en-US,en;q=0.9"}
    h.update(headers or {})
    req = urllib.request.Request(url, data=data, headers=h, method=method)
    with urllib.request.urlopen(req, timeout=60) as r:
        return r.read().decode("utf-8", "replace")


def json_blobs(html):
    for b in re.findall(r'<script[^>]*type="application/json"[^>]*>(.*?)</script>', html, re.S):
        try:
            yield json.loads(b)
        except Exception:
            pass


def walk(o, fn):
    if isinstance(o, dict):
        fn(o)
        for v in o.values():
            walk(v, fn)
    elif isinstance(o, list):
        for v in o:
            walk(v, fn)


def unescape(s):
    import html as h
    return h.unescape(s or "")


def listing_id(url):
    m = re.search(r"/rooms/(?:plus/)?(\d+)", url or "")
    return m.group(1) if m else None


def scrape(lid):
    base = f"https://www.airbnb.com/rooms/{lid}"
    html = get(base + "?locale=en&currency=EUR")
    out = {"id": lid, "url": base}

    m = re.search(r"<title>(.*?)</title>", html, re.S)
    if m:
        t = unescape(m.group(1))
        parts = t.split(" - ")
        out["title"] = parts[0].strip()
        loc = re.search(r"for Rent in (.*?) - Airbnb", t)
        if loc:
            out["location"] = loc.group(1).strip()
    m = re.search(r'<meta property="og:title" content="([^"]*)"', html)
    if m:
        og = unescape(m.group(1))
        for key, pat in [("bedrooms", r"(\d+) bedrooms?"), ("beds", r"(\d+) beds?\b"),
                         ("baths", r"([\d.]+) (?:shared |private )?baths?")]:
            mm = re.search(pat, og)
            if mm:
                out[key] = float(mm.group(1)) if key == "baths" else int(mm.group(1))
        mm = re.search(r"★([\d.]+)", og)
        if mm:
            out["rating"] = float(mm.group(1))
    m = re.search(r'<meta property="og:description" content="([^"]*)"', html)
    if m and not out.get("title"):
        out["title"] = unescape(m.group(1))
    m = re.search(r'"latitude":([\d.\-]+)', html)
    n = re.search(r'"longitude":([\d.\-]+)', html)
    if m and n:
        out["lat"], out["lng"] = round(float(m.group(1)), 5), round(float(n.group(1)), 5)
    for key, pat in [("guests", r'"personCapacity":(\d+)'), ("reviews", r'"reviewCount":(\d+)')]:
        mm = re.search(pat, html)
        if mm:
            out[key] = int(mm.group(1))

    highlights = []

    def hl(o):
        if o.get("__typename") == "ListingPdpHighlight":
            head = ((o.get("headline") or {}).get("localizedContent") or "").strip()
            body = ((o.get("body") or {}).get("localizedContent") or "").strip()
            if head and not head.startswith("Hosted by") and not any(x["title"] == head for x in highlights):
                highlights.append({"title": head, "text": body})
    for b in json_blobs(html):
        walk(b, hl)
    if highlights:
        out["highlights"] = highlights[:5]

    # photos live on the /photos page
    try:
        ph = get(base + "/photos?locale=en")
        photos = []

        def hero(o):
            hm = o.get("heroMedia")
            if isinstance(hm, dict):
                for e in hm.get("edges") or []:
                    u = ((e or {}).get("node") or {}).get("image", {}).get("uri")
                    if u:
                        u = u.split("?")[0].replace(PIC, "")
                        if u not in photos:
                            photos.append(u)
        for b in json_blobs(ph):
            walk(b, hero)
        if not photos:  # fallback: any picture tied to this listing
            b64 = base64.b64encode(f"StaySupplyListing:{lid}".encode()).decode().rstrip("=")
            for u in re.findall(r'https://a0\.muscache\.com/im/pictures/([^"?\\]+?\.(?:jpe?g|png|webp))', html):
                if (f"Hosting-{lid}" in u or b64 in u) and u not in photos:
                    photos.append(u)
        out["photos"] = photos[:40]
    except Exception as e:  # photos are nice-to-have
        print("photos failed", lid, e, file=sys.stderr)
    return out


def haversine(a, b):
    R = 6371
    la1, lo1, la2, lo2 = map(math.radians, (a[0], a[1], b[0], b[1]))
    d = math.sin((la2 - la1) / 2) ** 2 + math.cos(la1) * math.cos(la2) * math.sin((lo2 - lo1) / 2) ** 2
    return 2 * R * math.asin(math.sqrt(d))


GEONAMES_URL = "https://download.geonames.org/export/dump/cities5000.zip"
_TOWNS = None


def towns_db():
    """GeoNames places with population > 5000: (name, lat, lng, population)."""
    global _TOWNS
    if _TOWNS is None:
        import io
        import os
        import zipfile
        cache = os.path.join(os.path.dirname(os.path.abspath(__file__)), ".cache", "cities5000.zip")
        if not os.path.exists(cache):
            os.makedirs(os.path.dirname(cache), exist_ok=True)
            req = urllib.request.Request(GEONAMES_URL, headers={"User-Agent": UA_TOOL})
            with urllib.request.urlopen(req, timeout=120) as r, open(cache, "wb") as f:
                f.write(r.read())
        with zipfile.ZipFile(cache) as z:
            txt = io.TextIOWrapper(z.open("cities5000.txt"), encoding="utf-8")
            _TOWNS = []
            for line in txt:
                c = line.rstrip("\n").split("\t")
                if c[6] != "P":
                    continue
                _TOWNS.append((c[1], float(c[4]), float(c[5]), int(c[14] or 0)))
    return _TOWNS


def nearby(lat, lng):
    """Main towns within ~25 km + bigger cities within ~110 km, with driving time."""
    near, mid, far = [], [], []
    for name, la, lo, popn in towns_db():
        if abs(la - lat) > 1.4 or abs(lo - lng) > 2.0:
            continue
        d = haversine((lat, lng), (la, lo))
        item = {"name": name, "lat": la, "lng": lo, "pop": popn, "km_air": d}
        if d <= 25:
            near.append(item)
        elif d <= 60 and popn >= 20000:
            mid.append(item)
        elif d <= 150 and popn >= 100000:
            far.append(item)
    picks = []

    def add(group, n):
        group.sort(key=lambda x: -x["pop"])
        k = 0
        for it in group:
            if k >= n:
                break
            # skip suburbs: anything within 10 km of a bigger place already picked
            if any(haversine((it["lat"], it["lng"]), (p["lat"], p["lng"])) < 10 for p in picks):
                continue
            picks.append(it)
            k += 1
    add(far, 2)
    add(mid, 2)
    add(near, 4)
    if not picks:
        return []
    coords = ";".join([f"{lng},{lat}"] + [f"{p['lng']},{p['lat']}" for p in picks])
    url = (f"https://router.project-osrm.org/table/v1/driving/{coords}"
           f"?sources=0&annotations=duration,distance")
    try:
        t = json.loads(get(url, ua=UA_TOOL))
        durs, dists = t["durations"][0][1:], t["distances"][0][1:]
    except Exception as e:
        print("osrm failed", e, file=sys.stderr)
        durs = [p["km_air"] * 1.3 / 70 * 3600 for p in picks]
        dists = [p["km_air"] * 1300 for p in picks]
    res = []
    for p, du, di in zip(picks, durs, dists):
        if du is None:
            continue
        res.append({"name": p["name"], "min": round(du / 60), "km": round(di / 1000)})
    res.sort(key=lambda x: x["min"])
    return res


def terrain(lat, lng):
    """How hilly is it for cycling? Samples elevation on rings around the house."""
    pts = [(lat, lng, 0)]
    for r in (4, 8, 12, 16, 25):
        for k in range(12):
            a = 2 * math.pi * k / 12
            dlat = r / 111.0 * math.cos(a)
            dlng = r / (111.0 * math.cos(math.radians(lat))) * math.sin(a)
            pts.append((lat + dlat, lng + dlng, r))
    url = ("https://api.open-meteo.com/v1/elevation?latitude="
           + ",".join(f"{p[0]:.4f}" for p in pts) + "&longitude=" + ",".join(f"{p[1]:.4f}" for p in pts))
    el = json.loads(get(url, ua=UA_TOOL))["elevation"]
    home = el[0]
    near = [e for e, p in zip(el, pts) if p[2] <= 16]
    wide = el
    relief = max(near) - min(near)
    # roughness: average height difference between neighbouring sample points on each ring
    steps = []
    for r in (4, 8, 12, 16):
        ring = [e for e, p in zip(el, pts) if p[2] == r]
        steps += [abs(ring[i] - ring[i - 1]) for i in range(len(ring))]
    rough = sum(steps) / len(steps)
    if relief < 120 and rough < 25:
        label = "Flat"
    elif relief < 350 and rough < 70:
        label = "Rolling"
    elif max(wide) < 1300 and relief < 900:
        label = "Hilly"
    else:
        label = "Mountainous"
    return {"label": label, "home": round(home), "min": round(min(near)), "max": round(max(near)),
            "max25": round(max(wide))}


def enrich(lid):
    data = scrape(lid)
    if data.get("lat") is not None:
        time.sleep(1)
        data["nearby"] = nearby(data["lat"], data["lng"])
        try:
            data["terrain"] = terrain(data["lat"], data["lng"])
        except Exception as e:
            print("terrain failed", e, file=sys.stderr)
    return data


def run_firebase(db):
    db = db.rstrip("/")
    houses = json.loads(get(f"{db}/houses.json", ua=UA_TOOL) or "null") or {}
    todo = {k: v for k, v in houses.items() if (v or {}).get("status") == "pending"}
    if todo:
        print(f"{len(todo)} pending house(s)", flush=True)
    for key, h in todo.items():
        lid = listing_id(h.get("url", ""))
        patch = {}
        try:
            if not lid:
                raise ValueError("not an Airbnb room link")
            info = enrich(lid)
            # never overwrite what the person typed in
            for k, v in info.items():
                if k in ("url",):
                    continue
                if h.get(k) in (None, "", []):
                    patch[k] = v
            patch["status"] = "ok" if info.get("lat") is not None else "failed"
            if patch["status"] == "failed":
                patch["error"] = "Could not read location from Airbnb"
        except Exception as e:
            patch = {"status": "failed", "error": str(e)[:200]}
        get(f"{db}/houses/{key}.json", ua=UA_TOOL, data=json.dumps(patch).encode(),
            method="PATCH", headers={"Content-Type": "application/json"})
        print(key, lid, patch.get("status"), patch.get("error", ""), flush=True)
        time.sleep(2)


def watch(db, seconds, every=60):
    """Keep checking for new houses for `seconds`, so they are filled in within about a minute."""
    end = time.time() + seconds
    while True:
        try:
            run_firebase(db)
        except Exception as e:
            print("check failed:", e, flush=True)
        if time.time() + every >= end:
            break
        time.sleep(every)


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    if len(sys.argv) >= 3 and sys.argv[1] == "ids":
        print(json.dumps([enrich(i) for i in sys.argv[2:]], ensure_ascii=False, indent=1))
    elif len(sys.argv) == 3 and sys.argv[1] == "firebase":
        run_firebase(sys.argv[2])
    elif len(sys.argv) == 4 and sys.argv[1] == "watch":
        watch(sys.argv[2], int(sys.argv[3]))
    else:
        print(__doc__)
        sys.exit(1)
