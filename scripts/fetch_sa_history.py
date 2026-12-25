"""Fetch, isolate per source, cross-validate, and export South African moonsighting
archives, observation sites, and global moonsighting jurisdiction zones for When is Eid.

Modular per-source caches live in `data/sources/`:
  - wifaq_sa.json       Wifaqul Ulama South Africa (wifaq.org.za, 1442–1448+ AH)
  - hilalwatch_za.json  HilalWatchZA confirmed SA date+length overrides & GPS logs (1443–1448+ AH)
  - icop_sa.json        IAC / ICOP South African observer reports & official starts (1419–1448 AH)
  - mcw_sa.json         Moonsighting.com / MCW South Africa archives (1429–1445 AH)
  - icouk_sa.json       Moon Sighting UK / ICOUK South African observer reports (1438–1439 AH+)

CLI flags:
  --live-only            Refresh live SA sources (wifaq_sa, hilalwatch_za, recent ICOP); reuse cache for others.
  --rebuild-from-cache   No HTTP requests; rebuild master history solely from data/sources/*.json.
  --refresh-mcw          Force re-scrape of moonsighting.com pages instead of seeding from cached JSON.
  --exclude-source <id>  Repeatable. Omit one or more sources (e.g. --exclude-source mcw) for takedown resilience.
  --dry-run              Run merge & validation summary without overwriting output files.
"""

from __future__ import annotations

import argparse
import concurrent.futures
import csv
import datetime as dt
import html as html_lib
import json
import re
import time
import urllib.request
from pathlib import Path
from typing import Any

from bs4 import BeautifulSoup

ROOT_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT_DIR / "data"
SOURCES_DIR = DATA_DIR / "sources"
USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) when-is-eid/2.0"

SOURCE_PRECEDENCE = ["wifaq_sa", "mcw", "icop", "hilalwatch_za", "icouk"]
SOURCE_FILES = {
    "wifaq_sa": "wifaq_sa.json",
    "hilalwatch_za": "hilalwatch_za.json",
    "icop": "icop_sa.json",
    "mcw": "mcw_sa.json",
    "icouk": "icouk_sa.json",
}

HIJRI_MONTHS = [
    (1, "muh", "Muharram"),
    (2, "sfr", "Safar"),
    (3, "rba", "Rabi al-Awwal"),
    (4, "rbt", "Rabi al-Thani"),
    (5, "jmo", "Jumada al-Ula"),
    (6, "jmt", "Jumada al-Akhirah"),
    (7, "rjb", "Rajab"),
    (8, "shb", "Shaban"),
    (9, "rmd", "Ramadan"),
    (10, "shw", "Shawwal"),
    (11, "zqd", "Dhul Qadah"),
    (12, "zhj", "Dhul Hijjah"),
]

ICOP_CODE_TO_MONTH = {
    "muh": 1, "saf": 2, "raa": 3, "rat": 4,
    "jua": 5, "jut": 6, "raj": 7, "sha": 8,
    "ram": 9, "shw": 10, "kea": 11, "hej": 12,
}

MONTH_ALIASES: list[tuple[re.Pattern[str], int]] = [
    (re.compile(r"\bmuh[aā]rr?am\b", re.I), 1),
    (re.compile(r"\bsafar\b", re.I), 2),
    (re.compile(r"\brab[iī][\s\-’']*(?:ul|al)?[\s\-’']*(?:awwal|awal|i\b|1\b)", re.I), 3),
    (re.compile(r"\brab[iī][\s\-’']*(?:ul|al)?[\s\-’']*(?:[aā]{1,2}khir|th[aā]n[iī]|ii\b|2\b)", re.I), 4),
    (re.compile(r"\bjum[aā]{1,2}d[aā]?(?:l|[\s\-’']*al)?[\s\-’']*(?:[uū]l[aā]|awwal|i\b|1\b)", re.I), 5),
    (re.compile(r"\bjum[aā]{1,2}d[aā]?(?:l|[\s\-’']*al)?[\s\-’']*(?:[aā]{1,2}khir(?:ah)?|th[aā]ni(?:yah)?|ii\b|2\b)", re.I), 6),
    (re.compile(r"\brajab\b", re.I), 7),
    (re.compile(r"\bsha[’']?b[aā]{1,2}n\b", re.I), 8),
    (re.compile(r"\brama[dḍ]h?[aā]{1,2}n\b", re.I), 9),
    (re.compile(r"\bshaww?[aā]{1,2}l\b", re.I), 10),
    (re.compile(r"\b[dz]h?ul[\s\-’']*qa[’']?d(?:ah)?\b", re.I), 11),
    (re.compile(r"\b[dz]h?ul[\s\-’']*hijj?(?:ah)?\b", re.I), 12),
]

MONTH_NUM_TO_NAME = {num: name for num, _, name in HIJRI_MONTHS}

GREG_MONTHS = (
    "January|February|March|April|May|June|July|August|September|Septmber|October|November|December|"
    "Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec"
)
GREG_DATE_RE = re.compile(
    rf"(?:(?P<d1>\d{{1,2}})(?:st|nd|rd|th)?\s+(?P<m1>{GREG_MONTHS})\.?\s*,?\s*(?P<y1>(?:19|20)\d{{2}})|"
    rf"(?P<m2>{GREG_MONTHS})\.?\s+(?P<d2>\d{{1,2}})(?:st|nd|rd|th)?\s*,?\s*(?P<y2>(?:19|20)\d{{2}}))",
    re.I,
)
GREG_DATE_NO_YEAR_RE = re.compile(
    rf"(?:(?P<d1>\d{{1,2}})(?:st|nd|rd|th)?\s+(?P<m1>{GREG_MONTHS})\.?|"
    rf"(?P<m2>{GREG_MONTHS})\.?\s+(?P<d2>\d{{1,2}})(?:st|nd|rd|th)?)",
    re.I,
)
SLASH_DATE_RE = re.compile(r"\b(?P<d>\d{1,2})/(?P<m>\d{1,2})/(?P<y>(?:19|20)\d{2})\b")

SA_CITIES = [
    "Cape Town", "Three Anchor Bay", "Signal Hill", "Bakoven", "Lagoon Beach",
    "Parow", "Stellenbosch", "Grabouw", "Gordon's Bay", "Durban",
    "Johannesburg", "Pretoria", "Laudium", "Azaadville", "Randburg",
    "Gqeberha", "Port Elizabeth", "Malabar", "Witbank", "eMalahleni",
    "Rustenburg", "Makhado", "Louis Trichardt", "Zeerust", "Pietermaritzburg",
    "Lenasia", "Polokwane", "Bloemfontein", "Kimberley", "George",
    "Beaufort West", "Carolina",
]

ANCHOR_LUNATION = 1447 * 12 + 10  # 1447 Shawwal
ANCHOR_START_DATE = dt.date(2026, 3, 20)
SYNODIC_DAYS = 29.530588853


def approx_month_start(hy: int, mnum: int) -> dt.date:
    """Estimate Gregorian 1st of Hijri (hy, mnum) within ~±2 days."""
    delta_lun = (hy * 12 + mnum) - ANCHOR_LUNATION
    return ANCHOR_START_DATE + dt.timedelta(days=round(delta_lun * SYNODIC_DAYS))


def is_plausible_date(iso_str: str | None, hy: int, mnum: int, max_days: int = 5) -> bool:
    if not iso_str:
        return False
    try:
        d = dt.date.fromisoformat(iso_str)
    except ValueError:
        return False
    return abs((d - approx_month_start(hy, mnum)).days) <= max_days


def http_get(url: str, timeout: int = 20, retries: int = 1) -> tuple[bytes, dict[str, str]]:
    """Fetch URL with User-Agent and simple retry."""
    last_err: Exception | None = None
    for attempt in range(retries + 1):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                headers = {k.lower(): v for k, v in resp.headers.items()}
                return resp.read(), headers
        except Exception as err:
            last_err = err
            if attempt < retries:
                time.sleep(0.8 * (attempt + 1))
    raise RuntimeError(f"Failed GET {url}: {last_err}")


def _parse_month_token(mon_s: str) -> int | None:
    mon_norm = mon_s.rstrip(".").lower()
    if mon_norm in ("sept", "septmber"):
        mon_norm = "sep"
    for fmt in ("%B", "%b"):
        try:
            return dt.datetime.strptime(mon_norm, fmt).month
        except ValueError:
            continue
    return None


def parse_greg_date(text: str, infer_near: dt.date | None = None) -> str | None:
    """Parse the first Gregorian date in text into ISO YYYY-MM-DD (optionally inferring year)."""
    m = GREG_DATE_RE.search(text)
    if m:
        day_s = m.group("d1") or m.group("d2")
        mon_s = m.group("m1") or m.group("m2")
        yr_s = m.group("y1") or m.group("y2")
        mon_i = _parse_month_token(mon_s)
        if mon_i:
            try:
                return dt.date(int(yr_s), mon_i, int(day_s)).isoformat()
            except ValueError:
                pass
    ms = SLASH_DATE_RE.search(text)
    if ms:
        try:
            return dt.date(int(ms.group("y")), int(ms.group("m")), int(ms.group("d"))).isoformat()
        except ValueError:
            pass
    if infer_near is not None:
        my = GREG_DATE_NO_YEAR_RE.search(text)
        if my:
            day_s = my.group("d1") or my.group("d2")
            mon_s = my.group("m1") or my.group("m2")
            mon_i = _parse_month_token(mon_s)
            if mon_i:
                best = None
                for yr in (infer_near.year - 1, infer_near.year, infer_near.year + 1):
                    try:
                        cand = dt.date(yr, mon_i, int(day_s))
                    except ValueError:
                        continue
                    if best is None or abs((cand - infer_near).days) < abs((best - infer_near).days):
                        best = cand
                if best and abs((best - infer_near).days) <= 10:
                    return best.isoformat()
    return None


def parse_hijri_month(text: str) -> int | None:
    for pat, num in MONTH_ALIASES:
        if pat.search(text):
            return num
    return None


NON_SA_BOUNDARY_RE = re.compile(
    r"\b(?:Nigeria|Zimbabwe|Zambia|Namibia|Libya|Malaysia|United Kingdom|UK|USA|Saudi Arabia|Oman|"
    r"Kenya|Tanzania|Mozambique|Botswana|Indonesia|Australia|New Zealand|India|Pakistan|Bangladesh|"
    r"Egypt|Morocco|Algeria|Tunisia|Mauritius|Madagascar|Trinidad|Canada|France|Germany|Spain|"
    r"Turkey|Türkiye|UAE|Qatar|Kuwait|Bahrain|Jordan|Syria|Iraq|Iran|Yemen|Sudan|Ghana|Senegal|"
    r"Cameroon|Uganda|Ethiopia|Malawi|Sweden|Bosnia|Croatia|Serbia|Slovenia|Norway|Denmark|"
    r"Switzerland|Netherlands|Belgium|Italy|Portugal|Greece|Russia|China|Japan|Singapore|Thailand|"
    r"Sri Lanka|Fiji|Guyana|Suriname|Barbados|Jamaica|Mexico|Brazil|Argentina|Chile|Reunion|"
    r"Swaziland|Eswatini|Lesotho)\b",
    re.I,
)
OBSERVER_EXTRACT_RE = re.compile(
    r"(?:(?:ICOP|MCW|ICOUK)\s+member[,\s]+(?:(?:Mr|Dr|Prof|Ms|Mrs|Sheikh|Shaykh|Ml|Molvi|Hafiz)\.?\s+)*([A-Z][A-Za-z'’.\-]+(?:\s+[A-Z][A-Za-z'’.\-]+){1,3})"
    r"|(?:Seen|Not Seen)\s*:\s*(?:(?:Mr|Dr|Prof|Ms|Mrs|Sheikh|Shaykh|Ml|Molvi|Hafiz)\.?\s+)*([A-Z][A-Za-z'’.\-]+(?:\s+[A-Z][A-Za-z'’.\-]+){1,3})\s*(?:\((?:MCW|ICOP|ICOUK)|\bfrom\b|\bsaid\b|\breported\b))"
)
OBSERVER_BAD_TOKENS = (
    "south africa", "time of", "crescent", "hilaal", "hilal", "moon", "western cape",
    "gauteng", "cape town", "durban", "sighting", "report", "committee", "council",
    "nigeria", "zambia", "zimbabwe", "libya", "malaysia", "majari", "duhhu", "dukku", "leuschen", "zainol",
)


def extract_sa_observers(text: str) -> list[str]:
    if not text:
        return []
    # Truncate at earliest foreign-country section header so neighbor reports never bleed into SA
    m_bound = NON_SA_BOUNDARY_RE.search(text, pos=15)
    scoped = text[: m_bound.start()] if m_bound else text
    scoped = re.sub(r"\b(Dr|Mr|Ms|Mrs|Prof|Ml)\.([A-Z])", r"\1. \2", scoped)

    found: list[str] = []
    seen_norm: set[str] = set()
    for m in OBSERVER_EXTRACT_RE.finditer(scoped):
        name = (m.group(1) or m.group(2) or "").strip(" ,.:;")
        name = re.sub(r"\s+(?:from|of|said|reported|mentioned|in|at|on|the|and|snr|jr)\.?$", "", name, flags=re.I).strip(" ,.:;")
        name = re.sub(r"^(?:Mr|Dr|Prof|Ms|Mrs|Sheikh|Shaykh|Ml|Molvi|Hafiz)\.?\s+", "", name, flags=re.I).strip()
        if len(name) < 6:
            continue
        low = name.lower()
        if any(tok in low for tok in OBSERVER_BAD_TOKENS):
            continue
        if re.search(r"\b(?:muh|she)$", low):
            continue
        # Canonical display forms for recurring SA observers (including snippet-truncated tails)
        if "abdurrazak eb" in low:
            name = "Dr. Abdurrazak Ebrahim"
        elif low.startswith("rashid mo"):
            name = "Rashid Motala"
        elif "john caldwell" in low:
            name = "Dr. John Caldwell"
        elif "ayyub patel" in low:
            name = "Hafiz Dr. Ayyub Patel"
        elif "ashraf dockrat" in low:
            name = "Molvi Ashraf Dockrat"
        elif "suliman gani" in low or "sulayman gani" in low:
            name = "Shaykh Suliman Gani"
        elif "muhammad choonara" in low or low == "m. choonara":
            name = "Muhammad Choonara"
        key = name.lower()
        if key not in seen_norm:
            seen_norm.add(key)
            found.append(name)
    return found


def extract_sa_cities(text: str) -> list[str]:
    found = []
    for city in SA_CITIES:
        if re.search(rf"\b{re.escape(city)}\b", text, re.I):
            found.append(city)
    return found


def save_source_cache(source_id: str, records_list: Any) -> None:
    SOURCES_DIR.mkdir(parents=True, exist_ok=True)
    path = SOURCES_DIR / SOURCE_FILES[source_id]
    path.write_text(json.dumps(records_list, indent=2, ensure_ascii=False), encoding="utf-8")


def load_source_cache(source_id: str) -> dict[tuple[int, int], dict[str, Any]]:
    path = SOURCES_DIR / SOURCE_FILES[source_id]
    if not path.exists():
        return {}
    raw = json.loads(path.read_text(encoding="utf-8"))
    items = raw.get("decisions", []) if isinstance(raw, dict) else raw
    out: dict[tuple[int, int], dict[str, Any]] = {}
    for rec in items:
        if "hijri_year" in rec and "hijri_month_num" in rec:
            out[(int(rec["hijri_year"]), int(rec["hijri_month_num"]))] = rec
    return out


# ---------------------------------------------------------------------------
# 1. Wifaqul Ulama SA (wifaq.org.za)
# ---------------------------------------------------------------------------

def fetch_wifaq_sa() -> dict[tuple[int, int], dict[str, Any]]:
    """Fetch official South African Hilal announcements & calendars from wifaq.org.za."""
    records: dict[tuple[int, int], dict[str, Any]] = {}

    def fetch_wp_endpoint(base_url: str) -> list[dict[str, Any]]:
        all_posts: list[dict[str, Any]] = []
        page = 1
        while True:
            sep = "&" if "?" in base_url else "?"
            raw, hdrs = http_get(f"{base_url}{sep}per_page=100&page={page}", timeout=20, retries=1)
            batch = json.loads(raw.decode("utf-8", "ignore"))
            if not batch:
                break
            all_posts.extend(batch)
            total_pages = int(hdrs.get("x-wp-totalpages", "1"))
            if page >= total_pages:
                break
            page += 1
        return all_posts

    hilal_posts = fetch_wp_endpoint("https://wifaq.org.za/wp-json/wp/v2/posts?search=Hilal")
    cal_posts = fetch_wp_endpoint("https://wifaq.org.za/wp-json/wp/v2/posts?categories=162")

    for source_kind, posts in [("calendar", cal_posts), ("announcement", hilal_posts)]:
        for p in posts:
            title = html_lib.unescape(p["title"]["rendered"])
            if source_kind == "announcement" and "hil" not in title.lower():
                continue
            if source_kind == "announcement" and "khilaal" in title.lower():
                continue
            body_html = p["content"]["rendered"]
            body = re.sub(r"\s+", " ", BeautifulSoup(body_html, "html.parser").get_text(" ")).strip()

            ym = re.search(r"\b(14\d{2})\b", title) or re.search(r"\b(14\d{2})\b", body)
            mnum = parse_hijri_month(title) or parse_hijri_month(body)
            if not ym or not mnum:
                continue
            hy = int(ym.group(1))
            key = (hy, mnum)
            post_date = p["date"][:10]
            is_revised = "revised" in title.lower()

            sighted: bool | None = None
            combined_w = title + " " + body
            if re.search(r"NOT\s+been\s+sighted|\(NS\)|NO\s+confirmed\s+reports|[—–\-]\s*NS\b|\b14\d{2}\s+NS\b", combined_w, re.I):
                sighted = False
            elif re.search(r"has\s+been\s+sighted|\(S\)|Subsequent\s+to\s+confirmed\s+reports|[—–\-]\s*S\b|\b14\d{2}\s+S\b", combined_w, re.I):
                sighted = True

            first_day: str | None = None
            m_start = re.search(
                r"(?:1st\s+of\s+.{3,40}?(?:will\s+be\s+on|to\s+be\s+on)\s+\w+\s*\(([^)]+)\)|"
                r"will\s+commence\s+on\s+\w+\s*,?\s*([^.;]+))",
                body,
                re.I,
            )
            if m_start:
                first_day = parse_greg_date(m_start.group(1) or m_start.group(2))
            date_estimated = False
            if not first_day and sighted is not None and source_kind == "announcement":
                d_ev = dt.date.fromisoformat(post_date)
                first_day = (d_ev + dt.timedelta(days=1 if sighted else 2)).isoformat()
                date_estimated = True

            existing = records.get(key)
            should_replace = (
                existing is None
                or is_revised
                or (source_kind == "announcement" and not existing.get("is_revised") and existing.get("kind") == "calendar")
            )
            if should_replace:
                records[key] = {
                    "hijri_year": hy,
                    "hijri_month_num": mnum,
                    "hijri_month_name": MONTH_NUM_TO_NAME[mnum],
                    "decision_evening": post_date if source_kind == "announcement" else None,
                    "sighted_on_29th": sighted,
                    "first_of_month_gregorian": first_day,
                    "observer_cities": extract_sa_cities(body),
                    "date_estimated": date_estimated,
                    "is_revised": is_revised,
                    "kind": source_kind,
                    "title": title,
                    "url": p["link"],
                    "raw_note": body[:350],
                }
    save_source_cache("wifaq_sa", [records[k] for k in sorted(records.keys())])
    return records


# ---------------------------------------------------------------------------
# 2. HilalWatchZA (hilalwatch.org.za/hilal-data.json)
# ---------------------------------------------------------------------------

def fetch_hilalwatch_za(today_iso: str) -> tuple[dict[tuple[int, int], dict[str, Any]], dict[str, Any]]:
    """Fetch HilalWatchZA confirmed SA date+length override pairs & GPS reports."""
    raw, _ = http_get("https://hilalwatch.org.za/hilal-data.json", timeout=25, retries=1)
    hw = json.loads(raw.decode("utf-8", "ignore"))
    cols = hw.get("collections", {})

    date_ov: dict[str, dict[str, Any]] = {}
    len_ov: dict[str, int] = {}
    raw_len_list: dict[str, dict[str, Any]] = {}
    raw_date_list: list[dict[str, Any]] = []

    for doc in cols.get("overrides", []):
        doc_id = doc["id"]
        data = doc["data"]
        if re.match(r"^(in|pk|weu|uk|eeu|me|tr|nam|sam|aus|caf|waf|eaf|naf)_", doc_id):
            continue
        is_zaz = doc_id.startswith("zaz_")
        clean_id = doc_id[4:] if is_zaz else doc_id
        if clean_id.endswith("-len") and data.get("len") in (29, 30):
            base = clean_id[:-4]
            if base not in len_ov or is_zaz:
                len_ov[base] = int(data["len"])
            raw_len_list[base] = {
                "month_start_gregorian": base,
                "month_length_days": int(data["len"]),
                "raw_id": doc_id,
            }
        elif not clean_id.endswith("-len") and "g" in data:
            if clean_id not in date_ov or is_zaz:
                date_ov[clean_id] = data
            raw_date_list.append({"id": doc_id, "data": data})

    decisions: dict[tuple[int, int], dict[str, Any]] = {}
    for base, dat in sorted(date_ov.items()):
        g = dat.get("g")
        day = dat.get("day")
        hy = dat.get("year")
        hm0 = dat.get("month")
        hlen = len_ov.get(base)
        if not (g and day is not None and hy is not None and hm0 is not None and hlen in (29, 30)):
            continue
        if g > today_iso:
            continue
        next_hy, next_hm = (int(hy) + 1, 1) if int(hm0) == 11 else (int(hy), int(hm0) + 2)
        first_of_month = (dt.date.fromisoformat(g) + dt.timedelta(days=(hlen - int(day) + 1))).isoformat()
        if first_of_month > today_iso:
            continue
        if not is_plausible_date(first_of_month, next_hy, next_hm, max_days=5):
            continue
        sighted = (hlen == 29)
        decision_evening = (dt.date.fromisoformat(first_of_month) - dt.timedelta(days=1 if sighted else 2)).isoformat()
        decisions[(next_hy, next_hm)] = {
            "hijri_year": next_hy,
            "hijri_month_num": next_hm,
            "hijri_month_name": MONTH_NUM_TO_NAME[next_hm],
            "decision_evening": decision_evening,
            "sighted_on_29th": sighted,
            "first_of_month_gregorian": first_of_month,
            "observer_cities": [],
            "url": "https://hilalwatch.org.za/",
            "raw_note": f"HilalWatchZA override {base}: day={day} ({g}), prev_len={hlen}d",
        }

    sa_reports: list[dict[str, Any]] = []
    for doc in cols.get("sightings", []):
        doc_id = doc["id"]
        d = doc["data"]
        items = d.get("reports", d.get("items", []))
        for item in items:
            if item.get("rg") in ("za", "zaz", None) or "South Africa" in str(item.get("loc", "")):
                entry = dict(item)
                entry["_collection_doc"] = doc_id
                sa_reports.append(entry)

    stations = []
    for doc in cols.get("sightmod", []):
        d = {k: v for k, v in doc["data"].items() if k != "asset"}
        d["id"] = doc["id"]
        stations.append(d)

    extra = {
        "exported": hw.get("exported"),
        "sa_len_overrides_count": len(raw_len_list),
        "sa_date_overrides_count": len(raw_date_list),
        "decisions_count": len(decisions),
        "decisions": [decisions[k] for k in sorted(decisions.keys())],
        "date_overrides": raw_date_list,
        "sa_reports": sa_reports,
        "sightmod_stations": stations,
    }
    save_source_cache("hilalwatch_za", extra)
    # Keep legacy file for prepare_geo_data.mjs
    with open(DATA_DIR / "hilalwatch_sa_reports.json", "w", encoding="utf-8") as f:
        json.dump(extra, f, indent=2, ensure_ascii=False)
    return decisions, extra


# ---------------------------------------------------------------------------
# 3. International Astronomical Center / ICOP (astronomycenter.net)
# ---------------------------------------------------------------------------

def _parse_icop_page(code: str, hy: int, mnum: int) -> dict[str, Any] | None:
    url = f"https://www.astronomycenter.net/icop/{code}.html?l=en"
    raw, _ = http_get(url, timeout=15, retries=1)
    html_str = raw.decode("utf-8", "ignore")
    if not re.search(r"South Africa", html_str, re.I):
        return None

    soup = BeautifulSoup(html_str, "html.parser")
    for tag in soup(["script", "style", "select"]):
        tag.decompose()
    txt = re.sub(r"[ \t\r]+", " ", soup.get_text("\n"))
    txt = re.sub(r"\n+", "\n", txt)
    lines = [ln.strip() for ln in txt.split("\n") if ln.strip()]

    approx = approx_month_start(hy, mnum)
    # Locate the last "The OFFICIAL First Day in Different Countries" section
    off_idx = max((i for i, l in enumerate(lines) if "the official first day" in l.lower()), default=-1)

    # A. Official First Day table
    official_fd: str | None = None
    if off_idx != -1:
        cur_date: str | None = None
        weekday_hdr_re = re.compile(
            r"^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)[a-z]*\s*,?\s+\d{1,2}\s+[A-Za-z]+",
            re.I,
        )
        for ln in lines[off_idx + 1 :]:
            ll = ln.lower()
            if "when to observe" in ll or "waning" in ll or "old crescent" in ll:
                break
            if weekday_hdr_re.match(ln) and len(ln) <= 45:
                d_iso = parse_greg_date(ln, infer_near=approx)
                if d_iso and is_plausible_date(d_iso, hy, mnum, max_days=5):
                    cur_date = d_iso
                    continue
            if re.match(r"^(?:\d+\s*\.?\s*)?South Africa\b", ln, re.I) and cur_date:
                official_fd = cur_date
                break

    # B. Direct South Africa Observer Reports (before official table)
    obs_lines = lines[:off_idx] if off_idx != -1 else lines
    obs_entries: list[dict[str, Any]] = []
    obs_cities: list[str] = []
    active_obs_date: str | None = None
    obs_date_hdr_re = re.compile(
        r"^(?:(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)[a-z]*\s*,?\s*)?"
        rf"(?:\d{{1,2}}(?:st|nd|rd|th)?\s+(?:{GREG_MONTHS})|(?:{GREG_MONTHS})\s+\d{{1,2}}(?:st|nd|rd|th)?)"
        r"(?:\s*,?\s*(?:19|20)\d{2})?\s*[:\-]*$",
        re.I,
    )

    for i, ln in enumerate(obs_lines):
        if len(ln) <= 50 and obs_date_hdr_re.match(ln):
            d_cand = parse_greg_date(ln, infer_near=approx)
            if d_cand and is_plausible_date(d_cand, hy, mnum, max_days=5):
                active_obs_date = d_cand
            continue
        if re.match(r"^South Africa\s*:?\s*$", ln, re.I):
            block = " ".join(obs_lines[i : min(len(obs_lines), i + 10)])
            obs_cities.extend(extract_sa_cities(block))
            e_date = active_obs_date
            if not e_date:
                d_in_blk = parse_greg_date(block, infer_near=approx)
                if d_in_blk and is_plausible_date(d_in_blk, hy, mnum, max_days=5):
                    e_date = d_in_blk
            e_sighted: bool | None = None
            m_verd = re.search(
                r"\b(no\s+(?:crescent|moon|hil[aā]l)(?:\s+moon)?\s+(?:was\s+)?sighted|Not\s+Seen|was\s+not\s+sighted|not\s+sighted|no\s+sighting|Seen\s+by\s+others|Seen\s*:|was\s+sighted)\b",
                block,
                re.I,
            )
            if m_verd:
                vl = m_verd.group(1).lower()
                e_sighted = not (vl.startswith("no") or "not " in vl)
            is_cloudy = bool(re.search(r"\b(cloudy|overcast|rain|storm|hazy|fog)\b", block, re.I))
            obs_entries.append({
                "date": e_date,
                "sighted": e_sighted,
                "cloudy": is_cloudy,
                "excerpt": block[:320],
            })

    obs_cities = sorted(set(obs_cities))
    obs_excerpt = obs_entries[0]["excerpt"] if obs_entries else ""

    # Derive first_of_month_gregorian and sighted_on_29th rigorously
    first_of_month = official_fd
    sighted_29th: bool | None = None
    decision_evening: str | None = None

    if official_fd:
        fd_dt = dt.date.fromisoformat(official_fd)
        # Only lock sighted_on_29th when observer verdict & date gap agree cleanly.
        # Otherwise leave None so exact consecutive-month (29/30d) day-gap inference resolves it!
        for ent in obs_entries:
            if not ent["date"] or ent["sighted"] is None:
                continue
            gap = (fd_dt - dt.date.fromisoformat(ent["date"])).days
            if gap == 1 and ent["sighted"] is True:
                sighted_29th = True
                decision_evening = ent["date"]
                break
            if gap == 2 and ent["sighted"] is False:
                sighted_29th = False
                decision_evening = ent["date"]
                break
        if decision_evening is None and obs_entries and obs_entries[0]["date"]:
            gap0 = (fd_dt - dt.date.fromisoformat(obs_entries[0]["date"])).days
            if gap0 in (1, 2):
                decision_evening = obs_entries[0]["date"]
    elif obs_entries:
        ent = obs_entries[0]
        m_nat = re.search(
            r"(?:begin|start(?:s|ed)?|commence|declared\s+to\s+be|will\s+be)\s+(?:the\s+)?(?:1st\s+of\s+)?[A-Za-z'’\s]{0,28}?\b(?:on\s+)?(?:(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)[a-z]*\s*,?\s*)?((?:\d{1,2}\s+[A-Za-z]+|[A-Za-z]+\s+\d{1,2})(?:\s*,?\s*(?:19|20)\d{2})?)",
            ent["excerpt"],
            re.I,
        )
        nat_fd = parse_greg_date(m_nat.group(1), infer_near=approx) if m_nat else None
        if nat_fd and is_plausible_date(nat_fd, hy, mnum, max_days=5):
            first_of_month = nat_fd
            if ent["sighted"] is not None:
                sighted_29th = ent["sighted"]
            if ent["date"]:
                gap = (dt.date.fromisoformat(nat_fd) - dt.date.fromisoformat(ent["date"])).days
                if gap == 1 and ent["sighted"] is True:
                    sighted_29th = True
                    decision_evening = ent["date"]
                elif gap == 2 and ent["sighted"] is False:
                    sighted_29th = False
                    decision_evening = ent["date"]
        elif ent["date"] and ent["sighted"] is True:
            cand_fd = (dt.date.fromisoformat(ent["date"]) + dt.timedelta(days=1)).isoformat()
            if is_plausible_date(cand_fd, hy, mnum, max_days=5):
                first_of_month = cand_fd
                sighted_29th = True
                decision_evening = ent["date"]

    if not first_of_month:
        return None

    return {
        "hijri_year": hy,
        "hijri_month_num": mnum,
        "hijri_month_name": MONTH_NUM_TO_NAME[mnum],
        "decision_evening": decision_evening,
        "sighted_on_29th": sighted_29th,
        "first_of_month_gregorian": first_of_month,
        "observer_cities": obs_cities,
        "has_official_table": official_fd is not None,
        "has_observer_report": bool(obs_excerpt),
        "url": url,
        "raw_note": obs_excerpt or f"ICOP official South Africa first day: {first_of_month}",
    }


def fetch_icop_sa(start_yr: int = 1419, end_yr: int = 1448, merge_with_cache: bool = False) -> dict[tuple[int, int], dict[str, Any]]:
    """Fetch ICOP (astronomycenter.net) South African observer reports & official first days."""
    records = load_source_cache("icop") if merge_with_cache else {}
    res_raw, _ = http_get("https://www.astronomycenter.net/res.html?l=en", timeout=20, retries=1)
    res_html = res_raw.decode("utf-8", "ignore")
    codes = sorted(set(re.findall(r"icop/([a-z]{3}\d{2})\.html", res_html, re.I)))

    tasks: list[tuple[str, int, int]] = []
    for c in codes:
        cl = c.lower()
        mon_code, yr_s = cl[:3], cl[3:]
        mnum = ICOP_CODE_TO_MONTH.get(mon_code)
        if not mnum:
            continue
        hy = 1400 + int(yr_s)
        if start_yr <= hy <= end_yr:
            tasks.append((cl, hy, mnum))

    with concurrent.futures.ThreadPoolExecutor(max_workers=10) as pool:
        futs = {pool.submit(_parse_icop_page, c, hy, mnum): (hy, mnum) for c, hy, mnum in tasks}
        for fut in concurrent.futures.as_completed(futs):
            key = futs[fut]
            try:
                rec = fut.result()
                if rec:
                    records[key] = rec
            except Exception:
                continue

    save_source_cache("icop", [records[k] for k in sorted(records.keys())])
    return records


# ---------------------------------------------------------------------------
# 4. Moonsighting.com / MCW (seed from data/mcw_sa_raw.json unless --refresh-mcw)
# ---------------------------------------------------------------------------

def parse_mcw_month_page(hy: int, mnum: int, code: str) -> dict[str, Any]:
    url = f"https://www.moonsighting.com/{hy}{code}.html"
    raw, _ = http_get(url, timeout=15, retries=1)
    html_str = raw.decode("utf-8", "ignore")
    soup = BeautifulSoup(html_str, "html.parser")
    for tag in soup(["script", "style"]):
        tag.decompose()
    text = re.sub(r"[ \t\r]+", " ", soup.get_text("\n"))
    text = re.sub(r"\n+", "\n", text)

    conj_m = re.search(
        r"(?:Astronomical New Moon|conjunction)\s*(?:\(conjunction\))?\s*is on\s*([^\n.]+?UT)",
        text, re.I,
    )
    conjunction_utc = conj_m.group(1).strip() if conj_m else None
    lines = [ln.strip() for ln in text.split("\n") if ln.strip()]
    current_date_iso: str | None = None
    sa_blocks: list[dict[str, Any]] = []

    date_heading_re = re.compile(
        rf"^(?:(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)\s*,?\s*)?"
        rf"(?:(?:\d{{1,2}}(?:st|nd|rd|th)?\s+(?:{GREG_MONTHS})|(?:{GREG_MONTHS})\s+\d{{1,2}}(?:st|nd|rd|th)?)\s*,?\s*20\d{{2}})"
        rf"(?:\s*\((?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)\))?\s*:?$",
        re.I,
    )

    i = 0
    while i < len(lines):
        ln = lines[i]
        if date_heading_re.match(ln) or (len(ln) < 55 and ln.endswith(":") and parse_greg_date(ln)):
            d_iso = parse_greg_date(ln)
            if d_iso:
                current_date_iso = d_iso
            i += 1
            continue
        if re.match(r"^South Africa\s*:", ln, re.I):
            block_lines = [ln]
            j = i + 1
            while j < len(lines):
                nxt = lines[j]
                if date_heading_re.match(nxt) or (len(nxt) < 55 and nxt.endswith(":") and parse_greg_date(nxt)):
                    break
                if re.match(r"^[A-Z][A-Za-z &.\-()/]{1,40}:\s*$", nxt) and not re.match(
                    r"^(?:DATE|LOCATION|SKY|TIME|NO\.|ORIENTATION|REMARKS|AGE|COMMENTS|SEEN|NOT\s+SEEN|"
                    r"OFFICIALLY\s+ANNOUNCED|UNCONFIRMED|REPORT|OBSERVATION|RESULT|STATUS|WEATHER|"
                    r"NOTE|NOTES|LAG|ALTITUDE|AZIMUTH|ELONGATION|DURATION)\b",
                    nxt, re.I,
                ):
                    break
                if re.match(r"^1st Day of\b", nxt, re.I):
                    break
                block_lines.append(nxt)
                j += 1
            sa_blocks.append({"date_heading": current_date_iso, "text": " ".join(block_lines)})
            i = j
            continue
        i += 1

    sighted_29th: bool | None = None
    first_of_month_greg: str | None = None
    decision_evening: str | None = None
    cities: list[str] = []
    for blk in sa_blocks:
        cities.extend(extract_sa_cities(blk["text"]))
    cities = sorted(set(cities))

    if sa_blocks:
        eid_clause = (
            r"|will\s+be\s+(?:celebrated|observed)\s+on|marks?\s+the\s+Day\s+of\s+Eid\s+in\s+South\s+Africa"
            if mnum == 10 else ""
        )
        start_pat = re.compile(
            rf"(?:will\s+commence\s+on{eid_clause}|"
            r"(?:1st|first)\s+(?:day\s+of\s+)?(?:Ramad[aā]n|Shaww[aā]l|Dhul|Zul|Muharram|Safar|Rabi|Jumada|Jamad|Rajab|Sha['’]?b[aā]{1,2}n)[^.\n]{0,45}?\b(?:is|will\s+be|corresponds\s+with)\b)"
            r"\s*(?:(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)\s*,?\s*)?([^.;\n]{6,40})",
            re.I,
        )
        rev_start_pat = re.compile(
            rf"((?:\d{{1,2}}(?:st|nd|rd|th)?\s+(?:{GREG_MONTHS})\.?\s*,?\s*20\d{{2}}|(?:{GREG_MONTHS})\.?\s+\d{{1,2}}(?:st|nd|rd|th)?\s*,?\s*20\d{{2}}))\s+(?:is|will\s+be)\s+(?:the\s+)?(?:1st|first)\s+(?:day\s+of\s+)?(?:Ramad[aā]n|Shaww[aā]l|Dhul|Zul|Muharram|Safar|Rabi|Jumada|Jamad|Rajab|Sha['’]?b[aā]{{1,2}}n)",
            re.I,
        )
        for blk in sa_blocks:
            bt = blk["text"]
            m_comm = start_pat.search(bt) or rev_start_pat.search(bt)
            if m_comm:
                d_cand = parse_greg_date(m_comm.group(1))
                if d_cand and blk["date_heading"]:
                    gap_check = (dt.date.fromisoformat(d_cand) - dt.date.fromisoformat(blk["date_heading"])).days
                    if 0 <= gap_check <= 2:
                        first_of_month_greg = d_cand
                        break
                elif d_cand:
                    first_of_month_greg = d_cand
                    break

        b0 = sa_blocks[0]
        decision_evening = b0["date_heading"]
        t0 = b0["text"]
        has_seen = bool(re.search(r"(?<!Not\s)\bSeen\s*:|\bWAS\s+sighted\b|\bHilaal\s+(?:has\s+been|was)\s+sighted\b", t0, re.I))
        has_not_seen = bool(re.search(r"\bNot\s+Seen\s*:|\bwas\s+NOT\s+sighted\b|\bnot\s+sighted\b|\bno\s+confirmed\s+moonsighting\b|\bnegative\s+sighting\b|\bno\s+sighting\b", t0, re.I))
        if has_seen and not has_not_seen:
            sighted_29th = True
        elif has_not_seen and not has_seen:
            sighted_29th = False
        elif has_seen and has_not_seen:
            if re.search(r"\bWAS\s+sighted\b|\bsighted\s+in\s+(?:many\s+locations|most|South\s+Africa)", t0, re.I):
                sighted_29th = True
            elif re.search(r"\bwas\s+NOT\s+sighted\b|\bnegative\s+sighting\b", t0, re.I):
                sighted_29th = False
            else:
                n_seen = len(re.findall(r"(?<!Not\s)\bSeen\s*:", t0, re.I))
                n_not = len(re.findall(r"\bNot\s+Seen\s*:", t0, re.I))
                sighted_29th = n_seen >= n_not

        if first_of_month_greg and decision_evening:
            gap = (dt.date.fromisoformat(first_of_month_greg) - dt.date.fromisoformat(decision_evening)).days
            if gap == 2 and sighted_29th is None:
                sighted_29th = False
            elif gap == 1 and sighted_29th is None:
                sighted_29th = True
        elif not first_of_month_greg and decision_evening and sighted_29th is not None:
            d_ev = dt.date.fromisoformat(decision_evening)
            first_of_month_greg = (d_ev + dt.timedelta(days=1 if sighted_29th else 2)).isoformat()

    raw_note = sa_blocks[0]["text"][:220] if sa_blocks else ""
    return {
        "hijri_year": hy,
        "hijri_month_num": mnum,
        "hijri_month_name": MONTH_NUM_TO_NAME[mnum],
        "conjunction_utc": conjunction_utc,
        "decision_evening": decision_evening,
        "sighted_on_29th": sighted_29th,
        "first_of_month_gregorian": first_of_month_greg,
        "observer_cities": cities,
        "url": url,
        "raw_note": raw_note,
    }


def load_or_fetch_mcw(refresh_mcw: bool = False) -> dict[tuple[int, int], dict[str, Any]]:
    cache_path = SOURCES_DIR / SOURCE_FILES["mcw"]
    raw_cache_path = DATA_DIR / "mcw_sa_raw.json"

    if not refresh_mcw:
        if cache_path.exists():
            return load_source_cache("mcw")
        if raw_cache_path.exists():
            raw_list = json.loads(raw_cache_path.read_text(encoding="utf-8"))
            records: dict[tuple[int, int], dict[str, Any]] = {}
            for r in raw_list:
                if not r.get("first_of_month_gregorian") and r.get("sighted_on_29th") is None:
                    continue
                if not r.get("sa_blocks"):
                    continue
                hy, mnum = int(r["hijri_year"]), int(r["hijri_month_num"])
                records[(hy, mnum)] = {
                    "hijri_year": hy,
                    "hijri_month_num": mnum,
                    "hijri_month_name": MONTH_NUM_TO_NAME[mnum],
                    "conjunction_utc": r.get("conjunction_utc"),
                    "decision_evening": r.get("decision_evening"),
                    "sighted_on_29th": r.get("sighted_on_29th"),
                    "first_of_month_gregorian": r.get("first_of_month_gregorian"),
                    "observer_cities": r.get("observer_cities", []),
                    "url": r.get("url"),
                    "raw_note": (r.get("sa_blocks") or [{}])[0].get("text", "")[:220],
                }
            save_source_cache("mcw", [records[k] for k in sorted(records.keys())])
            return records

    tasks = [(yr, mnum, code) for yr in range(1429, 1446) for mnum, code, _ in HIJRI_MONTHS]
    records = {}
    with concurrent.futures.ThreadPoolExecutor(max_workers=6) as pool:
        futs = {pool.submit(parse_mcw_month_page, yr, mnum, code): (yr, mnum) for yr, mnum, code in tasks}
        for fut in concurrent.futures.as_completed(futs):
            key = futs[fut]
            try:
                rec = fut.result()
                if rec.get("first_of_month_gregorian") or rec.get("sighted_on_29th") is not None:
                    records[key] = rec
            except Exception:
                continue
    save_source_cache("mcw", [records[k] for k in sorted(records.keys())])
    return records


# ---------------------------------------------------------------------------
# 5. Moon Sighting UK / ICOUK (moonsighting.org.uk)
# ---------------------------------------------------------------------------

def fetch_icouk_sa() -> dict[tuple[int, int], dict[str, Any]]:
    """Scan Moon Sighting UK (ICOUK) observation reports for South African observer entries."""
    idx_raw, _ = http_get("https://www.moonsighting.org.uk/moon/observation-results.html", timeout=20, retries=1)
    idx_html = idx_raw.decode("utf-8", "ignore")
    pairs = sorted(set(re.findall(r"/moon/sighting-reports/report-(\d{4})-(\d{2})\.html", idx_html)))

    def scan_one(pair: tuple[str, str]) -> dict[str, Any] | None:
        hy, hm = int(pair[0]), int(pair[1])
        url = f"https://www.moonsighting.org.uk/moon/sighting-reports/report-{hy}-{hm:02d}.html"
        raw, _ = http_get(url, timeout=15, retries=1)
        soup = BeautifulSoup(raw.decode("utf-8", "ignore"), "html.parser")
        for tag in soup(["select", "script", "style", "nav"]):
            tag.decompose()
        txt = re.sub(r"\s+", " ", soup.get_text(" "))
        m = re.search(
            r"(South Africa\s+[A-Za-z\s\(\)\-]{2,40}?\s+(Not\s+Seen|Seen)\b.{0,220})",
            txt, re.I,
        )
        if not m:
            return None
        snippet = m.group(1)
        sighted = "not " not in m.group(2).lower()
        approx = approx_month_start(hy, hm)
        d_obs = parse_greg_date(snippet, infer_near=approx)
        if not d_obs or not is_plausible_date(d_obs, hy, hm, max_days=5):
            return None
        d_fd = (dt.date.fromisoformat(d_obs) + dt.timedelta(days=1 if sighted else 2)).isoformat()
        return {
            "hijri_year": hy,
            "hijri_month_num": hm,
            "hijri_month_name": MONTH_NUM_TO_NAME[hm],
            "decision_evening": d_obs,
            "sighted_on_29th": sighted,
            "first_of_month_gregorian": d_fd,
            "observer_cities": extract_sa_cities(snippet),
            "url": url,
            "raw_note": snippet[:280],
        }

    records: dict[tuple[int, int], dict[str, Any]] = {}
    with concurrent.futures.ThreadPoolExecutor(max_workers=10) as pool:
        futs = {pool.submit(scan_one, p): p for p in pairs}
        for fut in concurrent.futures.as_completed(futs):
            try:
                rec = fut.result()
                if rec:
                    records[(rec["hijri_year"], rec["hijri_month_num"])] = rec
            except Exception:
                continue
    save_source_cache("icouk", [records[k] for k in sorted(records.keys())])
    return records


# ---------------------------------------------------------------------------
# 6. Merge, Cross-Validate, and Export Master History
# ---------------------------------------------------------------------------

def build_master_history(
    source_maps: dict[str, dict[tuple[int, int], dict[str, Any]]],
    exclude_sources: set[str] | None = None,
    today_iso: str | None = None,
) -> list[dict[str, Any]]:
    """Merge independent per-source archives with configurable source exclusion."""
    excluded = exclude_sources or set()
    cutoff = today_iso or dt.date.today().isoformat()
    active_order = [s for s in SOURCE_PRECEDENCE if s not in excluded]

    all_keys: set[tuple[int, int]] = set()
    for s in active_order:
        all_keys |= set(source_maps.get(s, {}).keys())

    rows: list[dict[str, Any]] = []
    for hy, mnum in sorted(all_keys):
        if hy < 1419 or mnum < 1 or mnum > 12:
            continue
        present: list[tuple[str, dict[str, Any]]] = []
        for s in active_order:
            rec = source_maps.get(s, {}).get((hy, mnum))
            if not rec:
                continue
            fd = rec.get("first_of_month_gregorian")
            if fd and fd > cutoff:
                continue
            if fd and not is_plausible_date(fd, hy, mnum, max_days=5):
                continue
            if fd or rec.get("sighted_on_29th") is not None:
                present.append((s, rec))

        if not present:
            continue

        sources = [s for s, _ in present]
        first_day = next((r.get("first_of_month_gregorian") for _, r in present if r.get("first_of_month_gregorian")), None)
        if first_day and first_day > cutoff:
            continue
        sighted = next((r.get("sighted_on_29th") for _, r in present if r.get("sighted_on_29th") is not None), None)
        decision_evening = next((r.get("decision_evening") for _, r in present if r.get("decision_evening")), None)
        conj_utc = next((r.get("conjunction_utc") for _, r in present if r.get("conjunction_utc")), None)

        cities: list[str] = []
        observers: list[str] = []
        seen_obs: set[str] = set()
        note_parts: list[str] = []
        for s, r in present:
            cities.extend(r.get("observer_cities", []))
            raw_note = r.get("raw_note") or ""
            if raw_note:
                note_parts.append(f"{s}: {raw_note[:160]}")
                for obs_name in extract_sa_observers(raw_note):
                    norm_o = obs_name.lower()
                    if norm_o not in seen_obs:
                        seen_obs.add(norm_o)
                        observers.append(obs_name)
        cities = sorted(set(cities))

        # Cross-source conflict detection
        sighted_vals = {s: r["sighted_on_29th"] for s, r in present if r.get("sighted_on_29th") is not None}
        date_vals = {s: r["first_of_month_gregorian"] for s, r in present if r.get("first_of_month_gregorian")}
        conflict_reasons: list[str] = []
        if len(set(sighted_vals.values())) > 1:
            conflict_reasons.append("sighted mismatch: " + ", ".join(f"{k}={v}" for k, v in sighted_vals.items()))
        if len(set(date_vals.values())) > 1:
            conflict_reasons.append("date mismatch: " + ", ".join(f"{k}={v}" for k, v in date_vals.items()))

        prev_month_days = 29 if sighted is True else (30 if sighted is False else None)
        eid_date = None
        if first_day:
            if mnum == 10:
                eid_date = first_day
            elif mnum == 12:
                eid_date = (dt.date.fromisoformat(first_day) + dt.timedelta(days=9)).isoformat()

        rows.append({
            "hijri_year": hy,
            "hijri_month_num": mnum,
            "hijri_month_name": MONTH_NUM_TO_NAME[mnum],
            "conjunction_utc": conj_utc,
            "decision_evening": decision_evening,
            "sighted_on_29th": sighted,
            "prev_month_days": prev_month_days,
            "first_of_month_gregorian": first_day,
            "eid_date_gregorian": eid_date,
            "observer_cities": cities,
            "observers": observers,
            "sources": sources,
            "cross_source_conflict": bool(conflict_reasons),
            "conflict_note": " | ".join(conflict_reasons),
            "raw_notes": " | ".join(note_parts),
        })

    # Post-pass: infer missing sighted_on_29th from consecutive known start dates (29 or 30 day gap)
    for idx in range(1, len(rows)):
        prev_r, cur_r = rows[idx - 1], rows[idx]
        if prev_r["first_of_month_gregorian"] and cur_r["first_of_month_gregorian"]:
            py, pm = prev_r["hijri_year"], prev_r["hijri_month_num"]
            ey, em = (py + 1, 1) if pm == 12 else (py, pm + 1)
            if (cur_r["hijri_year"], cur_r["hijri_month_num"]) == (ey, em):
                diff = (
                    dt.date.fromisoformat(cur_r["first_of_month_gregorian"])
                    - dt.date.fromisoformat(prev_r["first_of_month_gregorian"])
                ).days
                prev_r["verified_month_days"] = diff
                if cur_r["sighted_on_29th"] is None and diff in (29, 30):
                    cur_r["prev_month_days"] = diff
                    cur_r["sighted_on_29th"] = (diff == 29)
                    cur_r["decision_evening"] = (
                        dt.date.fromisoformat(cur_r["first_of_month_gregorian"])
                        - dt.timedelta(days=1 if diff == 29 else 2)
                    ).isoformat()

    # Keep only rows that have a resolved start date (or resolved sighted decision)
    return [r for r in rows if r["first_of_month_gregorian"] is not None]


# ---------------------------------------------------------------------------
# 7. South African Observation Sites & Global Jurisdictions
# ---------------------------------------------------------------------------

def build_sa_observation_sites() -> list[dict[str, Any]]:
    return [
        {"name": "Signal Hill", "city": "Cape Town", "province": "Western Cape", "lat": -33.9178, "lon": 18.4028, "elevation_m": 340, "organization": "COSSA / MJC Hilaal Forum", "source": "COSSA Constitution §1.3.1 & cossa.co.za", "notes": "Historic elevated Cape Peninsula vantage point (340 m ASL); primary COSSA station."},
        {"name": "Three Anchor Bay", "city": "Cape Town", "province": "Western Cape", "lat": -33.9065, "lon": 18.3967, "elevation_m": 5, "organization": "COSSA / MJC Hilaal Forum / VOC Broadcast", "source": "COSSA Constitution §1.3.1 & cossa.co.za", "notes": "Sea-level beachfront vantage point 4 km from CBD; primary Voice of the Cape (VOC) live outside-broadcast hub."},
        {"name": "Bakoven", "city": "Cape Town", "province": "Western Cape", "lat": -33.9598, "lon": 18.3728, "elevation_m": 15, "organization": "COSSA", "source": "COSSA Constitution §1.3.1", "notes": "Atlantic seaboard coastal horizon station."},
        {"name": "Lagoon Beach", "city": "Cape Town (Milnerton)", "province": "Western Cape", "lat": -33.8910, "lon": 18.4827, "elevation_m": 4, "organization": "MCW / COSSA", "source": "MCW Report 1435rmd (Abdullah Salie: S33°53.4585' E18°29.960')", "notes": "Coastal Table Bay beach horizon facing west over Robben Island."},
        {"name": "Parow", "city": "Cape Town", "province": "Western Cape", "lat": -33.9068, "lon": 18.5800, "elevation_m": 42, "organization": "MCW South Africa", "source": "MCW South Africa Observer Network", "notes": "Northern suburbs Cape Town observer station."},
        {"name": "Stellenbosch", "city": "Stellenbosch", "province": "Western Cape", "lat": -33.9321, "lon": 18.8602, "elevation_m": 136, "organization": "COSSA", "source": "COSSA Constitution §1.3.1", "notes": "Boland inland Western Cape station."},
        {"name": "Gordon's Bay", "city": "Gordon's Bay", "province": "Western Cape", "lat": -34.1656, "lon": 18.8669, "elevation_m": 25, "organization": "COSSA", "source": "COSSA Constitution §1.3.1", "notes": "False Bay eastern coastal station."},
        {"name": "Grabouw", "city": "Grabouw", "province": "Western Cape", "lat": -34.1514, "lon": 19.0156, "elevation_m": 315, "organization": "COSSA", "source": "COSSA Constitution §1.3.1", "notes": "Overberg high-elevation inland station."},
        {"name": "Laudium - Masjidus Salaam Minaret", "city": "Pretoria (Tshwane)", "province": "Gauteng", "lat": -25.77966, "lon": 28.1090, "elevation_m": 1380, "organization": "HilalWatchZA / MCW", "source": "hilal-data.json (sightmod hz-pmvjnz2oa)", "notes": "Highveld inland station with documented horizon profile (azimuth center 276.3°, FOV 69°)."},
        {"name": "Randburg Northcliff Tower", "city": "Johannesburg", "province": "Gauteng", "lat": -26.205994, "lon": 28.032063, "elevation_m": 1750, "organization": "HilalWatchZA / MCW", "source": "hilal-data.json (sightmod hz-pmvjobict)", "notes": "High-elevation Johannesburg ridge horizon station."},
        {"name": "Azaadville", "city": "Krugersdorp", "province": "Gauteng", "lat": -26.1708, "lon": 27.7488, "elevation_m": 1650, "organization": "HilalWatchZA / Wifaqul Ulama SA", "source": "hilal-data.json (sightings)", "notes": "West Rand Gauteng observation station."},
        {"name": "Rustenburg", "city": "Rustenburg", "province": "North West", "lat": -25.6672, "lon": 27.2421, "elevation_m": 1170, "organization": "MCW South Africa", "source": "MCW South Africa Observer Network & 1444shw", "notes": "Active MCW observer station (Tehseen Raza Hamdani)."},
        {"name": "Zeerust", "city": "Zeerust", "province": "North West", "lat": -25.5450, "lon": 26.0778, "elevation_m": 1190, "organization": "UUCSA / HilalWatchZA", "source": "hilal-data.json (sightings)", "notes": "Western North West dry-highveld observation point."},
        {"name": "Makhado (Louis Trichardt)", "city": "Makhado", "province": "Limpopo", "lat": -23.0436, "lon": 29.9047, "elevation_m": 960, "organization": "UUCSA / HilalWatchZA", "source": "hilal-data.json (sightings)", "notes": "Northernmost South African station (~23°S), low latitude advantage."},
        {"name": "eMalahleni (Witbank)", "city": "eMalahleni", "province": "Mpumalanga", "lat": -25.8728, "lon": 29.2553, "elevation_m": 1560, "organization": "MCW South Africa", "source": "MCW South Africa Observer Network", "notes": "Mpumalanga Highveld station (Shakil Vayani)."},
        {"name": "Durban (JUKZN / MCW Hub)", "city": "Durban", "province": "KwaZulu-Natal", "lat": -29.8587, "lon": 31.0218, "elevation_m": 20, "organization": "Jamiatul Ulama KZN / MCW", "source": "MCW South Africa Observer Network & jamiat.org.za", "notes": "National coordination hub (Rashid Motala, Yusuf Essack) & KZN Hilaal committee."},
        {"name": "Gqeberha (Malabar / Port Elizabeth)", "city": "Gqeberha", "province": "Eastern Cape", "lat": -33.9139, "lon": 25.5823, "elevation_m": 80, "organization": "UUCSA / MCW / HilalWatchZA", "source": "hilal-data.json & MCW 1435zhj", "notes": "Eastern Cape coastal observation station."},
    ]


def fetch_jurisdictions() -> dict[str, Any]:
    raw, _ = http_get("https://www.moonsighting.com/how-countries.html", timeout=15, retries=1)
    soup = BeautifulSoup(raw.decode("utf-8", "ignore"), "html.parser")
    zone_map = {
        "Countries that follow Saudi Arabia": ("follow_saudi", "Follow Saudi Arabia Supreme Court announcements"),
        "Countries that follow Turkey": ("follow_turkey_diyanet", "Türkiye Diyanet / ECFR 2016 global calculation (altitude > 5°, elongation > 8° anywhere)"),
        "Countries that follow Local Sighting": ("local_sighting", "Physical crescent sighting within national/regional horizon"),
        "Countries that follow their own criteria": ("regional_or_custom", "Country-specific calculation, official board, or mixed sub-community criteria"),
    }
    entries: list[dict[str, Any]] = []
    for span in soup.find_all("span", class_="red16"):
        heading = span.get_text(" ", strip=True)
        zone_id, zone_desc = zone_map.get(heading, ("other", heading))
        ol = span.find_next("ol")
        if not ol:
            continue
        for li in ol.find_all("li"):
            txt = re.sub(r"\s+", " ", li.get_text(" ", strip=True)).strip()
            if txt:
                entries.append({"raw_label": txt, "zone": zone_id, "zone_heading": heading, "zone_description": zone_desc})
    return {
        "source": "https://www.moonsighting.com/how-countries.html",
        "extracted_at": dt.datetime.now(dt.timezone.utc).isoformat(),
        "count": len(entries),
        "entries": entries,
    }


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--live-only", action="store_true")
    parser.add_argument("--rebuild-from-cache", action="store_true")
    parser.add_argument("--refresh-mcw", action="store_true")
    parser.add_argument("--exclude-source", action="append", default=[])
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()

    exclude_sources = set(args.exclude_source)
    today_iso = dt.date.today().isoformat()
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    SOURCES_DIR.mkdir(parents=True, exist_ok=True)

    source_maps: dict[str, dict[tuple[int, int], dict[str, Any]]] = {}

    if args.rebuild_from_cache:
        print("Rebuilding master history strictly from data/sources/ cache (no network)...")
        for sid in SOURCE_PRECEDENCE:
            source_maps[sid] = load_source_cache(sid)
            print(f"  - {sid:14s}: {len(source_maps[sid]):3d} cached months")
    else:
        print("1/5 Wifaqul Ulama SA (wifaq.org.za)...")
        if "wifaq_sa" not in exclude_sources:
            source_maps["wifaq_sa"] = fetch_wifaq_sa()
            print(f"    -> {len(source_maps['wifaq_sa'])} Hijri months")
        else:
            source_maps["wifaq_sa"] = {}

        print("2/5 HilalWatchZA (hilalwatch.org.za)...")
        if "hilalwatch_za" not in exclude_sources:
            hw_decisions, hw_extra = fetch_hilalwatch_za(today_iso)
            source_maps["hilalwatch_za"] = hw_decisions
            print(f"    -> {len(hw_decisions)} confirmed past SA months, {len(hw_extra['sa_reports'])} GPS reports")
        else:
            source_maps["hilalwatch_za"] = {}

        print("3/5 IAC / ICOP (astronomycenter.net)...")
        if "icop" not in exclude_sources:
            if args.live_only and (SOURCES_DIR / SOURCE_FILES["icop"]).exists():
                cur_hy = 1448
                source_maps["icop"] = fetch_icop_sa(start_yr=cur_hy - 1, end_yr=cur_hy + 1, merge_with_cache=True)
            else:
                source_maps["icop"] = fetch_icop_sa(start_yr=1419, end_yr=1448, merge_with_cache=False)
            print(f"    -> {len(source_maps['icop'])} Hijri months with SA records")
        else:
            source_maps["icop"] = {}

        print("4/5 Moonsighting.com / MCW...")
        if "mcw" not in exclude_sources:
            source_maps["mcw"] = load_or_fetch_mcw(refresh_mcw=args.refresh_mcw)
            print(f"    -> {len(source_maps['mcw'])} Hijri months")
        else:
            source_maps["mcw"] = {}

        print("5/5 Moon Sighting UK / ICOUK (moonsighting.org.uk)...")
        if "icouk" not in exclude_sources:
            if args.live_only and (SOURCES_DIR / SOURCE_FILES["icouk"]).exists():
                source_maps["icouk"] = load_source_cache("icouk")
            else:
                source_maps["icouk"] = fetch_icouk_sa()
            print(f"    -> {len(source_maps['icouk'])} Hijri months with SA observer reports")
        else:
            source_maps["icouk"] = {}

    if exclude_sources:
        print(f"Excluding sources: {sorted(exclude_sources)}")

    history = build_master_history(source_maps, exclude_sources=exclude_sources, today_iso=today_iso)

    keys = [(r["hijri_year"], r["hijri_month_num"]) for r in history]
    assert len(keys) == len(set(keys)), "Duplicate (hijri_year, hijri_month_num) found!"

    anomalies = []
    for idx in range(1, len(history)):
        p, c = history[idx - 1], history[idx]
        if p["first_of_month_gregorian"] and c["first_of_month_gregorian"]:
            py, pm = p["hijri_year"], p["hijri_month_num"]
            ey, em = (py + 1, 1) if pm == 12 else (py, pm + 1)
            if (c["hijri_year"], c["hijri_month_num"]) == (ey, em):
                diff = (dt.date.fromisoformat(c["first_of_month_gregorian"]) - dt.date.fromisoformat(p["first_of_month_gregorian"])).days
                if diff not in (29, 30):
                    anomalies.append((f"{py}-{pm:02d}", p["first_of_month_gregorian"], f"{ey}-{em:02d}", c["first_of_month_gregorian"], diff))

    resolved = [r for r in history if r["first_of_month_gregorian"] and r["sighted_on_29th"] is not None]
    multi_src = sum(1 for r in resolved if len(r["sources"]) >= 2)
    conflicts = [r for r in history if r["cross_source_conflict"]]
    sighted_cnt = sum(1 for r in resolved if r["sighted_on_29th"] is True)
    not_sighted_cnt = sum(1 for r in resolved if r["sighted_on_29th"] is False)
    min_hy = resolved[0]["hijri_year"] if resolved else None
    max_hy = resolved[-1]["hijri_year"] if resolved else None

    print("\n=== VALIDATION SUMMARY ===")
    print(f"Total merged Hijri months: {len(history)} ({resolved[0]['hijri_year']}-{resolved[0]['hijri_month_num']:02d} to {resolved[-1]['hijri_year']}-{resolved[-1]['hijri_month_num']:02d})" if resolved else "Total: 0")
    print(f"Fully resolved (date + sighted): {len(resolved)} (sighted={sighted_cnt}, not_sighted={not_sighted_cnt})")
    print(f"Multi-source corroborated (>=2 sources): {multi_src}/{len(resolved)}")
    print(f"Cross-source conflicts: {len(conflicts)}")
    for c in conflicts:
        print(f"  CONFLICT {c['hijri_year']}-{c['hijri_month_num']:02d} ({c['hijri_month_name']}): {c['conflict_note']}")
    print(f"Consecutive-month day-gap anomalies (not 29 or 30): {len(anomalies)}")
    for a in anomalies:
        print(f"  ANOMALY {a}")

    if args.dry_run:
        return

    with open(DATA_DIR / "sa_moonsighting_history.json", "w", encoding="utf-8") as f:
        json.dump(history, f, indent=2, ensure_ascii=False)

    csv_cols = [
        "hijri_year", "hijri_month_num", "hijri_month_name", "conjunction_utc",
        "decision_evening", "sighted_on_29th", "prev_month_days", "first_of_month_gregorian",
        "eid_date_gregorian", "observer_cities", "sources", "cross_source_conflict", "conflict_note",
    ]
    with open(DATA_DIR / "sa_moonsighting_history.csv", "w", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(f, fieldnames=csv_cols)
        writer.writeheader()
        for r in history:
            row_out = {k: r.get(k) for k in csv_cols}
            row_out["observer_cities"] = "; ".join(r.get("observer_cities", []))
            row_out["sources"] = "; ".join(r.get("sources", []))
            writer.writerow(row_out)

    eid_ram = [r for r in history if r["hijri_month_num"] in (9, 10, 12)]
    with open(DATA_DIR / "sa_eid_ramadan_history.json", "w", encoding="utf-8") as f:
        json.dump(eid_ram, f, indent=2, ensure_ascii=False)
    with open(DATA_DIR / "sa_eid_ramadan_history.csv", "w", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(f, fieldnames=csv_cols)
        writer.writeheader()
        for r in eid_ram:
            row_out = {k: r.get(k) for k in csv_cols}
            row_out["observer_cities"] = "; ".join(r.get("observer_cities", []))
            row_out["sources"] = "; ".join(r.get("sources", []))
            writer.writerow(row_out)

    sites = build_sa_observation_sites()
    with open(DATA_DIR / "sa_observation_sites.json", "w", encoding="utf-8") as f:
        json.dump(sites, f, indent=2, ensure_ascii=False)

    jurisdictions_path = DATA_DIR / "jurisdictions.json"
    if not (args.live_only and jurisdictions_path.exists()) and "mcw" not in exclude_sources and not jurisdictions_path.exists():
        jurisdictions = fetch_jurisdictions()
        with open(jurisdictions_path, "w", encoding="utf-8") as f:
            json.dump(jurisdictions, f, indent=2, ensure_ascii=False)

    print(f"SA observation sites: {len(sites)} | Archive span: {min_hy}–{max_hy} AH")


if __name__ == "__main__":
    main()
