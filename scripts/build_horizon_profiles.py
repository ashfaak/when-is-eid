"""
Build real western horizon elevation profiles (azimuth 225.0..315.0 deg, step 0.5 deg)
for South African moonsighting stations using AWS Mapzen Terrarium elevation tiles
(SRTM / Copernicus global DEM, zoom z=11).

Outputs: src/data/sa_horizon_profiles.json

Usage:
    python scripts/build_horizon_profiles.py
"""
import io
import json
import math
import os
import re
import urllib.request
from PIL import Image

REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
SITES_PATH = os.path.join(REPO_ROOT, "data", "sa_observation_sites.json")
OUT_PATH = os.path.join(REPO_ROOT, "src", "data", "sa_horizon_profiles.json")

ZOOM = 11
TILE_SIZE = 256
R_EARTH = 6371000.0
R_EFF = R_EARTH / (1.0 - 0.13)

AZ_START = 225.0
AZ_END = 315.0
AZ_STEP = 0.5

ARCHETYPE_BY_NAME = {
    "Signal Hill": "elevated_summit",
    "Three Anchor Bay": "open_atlantic",
    "Bakoven": "open_atlantic",
    "Lagoon Beach": "open_atlantic",
    "Parow": "urban_coastal_inland",
    "Stellenbosch": "cross_bay_mountain",
    "Gordon's Bay": "cross_bay_mountain",
    "Grabouw": "elevated_summit",
    "Strandfontein": "cross_bay_mountain",
    "Bo-Kaap": "urban_coastal_inland",
    "Cape Point Lookout": "elevated_summit",
    "Laudium - Masjidus Salaam Minaret": "highveld_inland",
    "Randburg Northcliff Tower": "elevated_summit",
    "Azaadville": "highveld_inland",
    "Rustenburg": "highveld_inland",
    "Zeerust": "highveld_inland",
    "Makhado (Louis Trichardt)": "highveld_inland",
    "eMalahleni (Witbank)": "highveld_inland",
    "Durban (JUKZN / MCW Hub)": "urban_coastal_inland",
    "Gqeberha (Malabar / Port Elizabeth)": "urban_coastal_inland",
}

EXTRA_CT_SITES = [
    {"name": "Strandfontein", "city": "Cape Town", "province": "Western Cape", "lat": -34.0885, "lon": 18.5625, "elevation_m": 12},
    {"name": "Bo-Kaap", "city": "Cape Town", "province": "Western Cape", "lat": -33.9210, "lon": 18.4148, "elevation_m": 75},
    {"name": "Cape Point Lookout", "city": "Cape Peninsula", "province": "Western Cape", "lat": -34.3568, "lon": 18.4974, "elevation_m": 210},
]

EYE_HEIGHT_OVERRIDES = {
    "laudium_masjidus_salaam_minaret": 12.0,
    "randburg_northcliff_tower": 8.0,
}

DISTANCES_M = (
    list(range(500, 5001, 250))
    + list(range(5500, 20001, 500))
    + list(range(21500, 65001, 1500))
)

HEADERS = {"User-Agent": "when-is-eid-dem-builder/1.0"}
TILE_CACHE = {}


def slugify(name: str) -> str:
    return re.sub(r"[^a-z0-9]+", "_", name.lower().replace("'", "")).strip("_")


def latlon_to_pixel(lat: float, lon: float, z: int):
    lat_r = math.radians(lat)
    n = 2.0 ** z
    fx = (lon + 180.0) / 360.0 * n * TILE_SIZE
    fy = (1.0 - math.log(math.tan(lat_r) + 1.0 / math.cos(lat_r)) / math.pi) / 2.0 * n * TILE_SIZE
    return fx, fy


def fetch_terrarium_tile(z: int, tx: int, ty: int):
    key = (z, tx, ty)
    if key in TILE_CACHE:
        return TILE_CACHE[key]
    url = f"https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{tx}/{ty}.png"
    req = urllib.request.Request(url, headers=HEADERS)
    with urllib.request.urlopen(req, timeout=20) as r:
        data = r.read()
    img = Image.open(io.BytesIO(data)).convert("RGB")
    px = img.load()
    TILE_CACHE[key] = px
    return px


def sample_elev_m(lat: float, lon: float) -> float:
    fx, fy = latlon_to_pixel(lat, lon, ZOOM)
    ix = int(math.floor(fx))
    iy = int(math.floor(fy))
    tx, rx = divmod(ix, TILE_SIZE)
    ty, ry = divmod(iy, TILE_SIZE)
    px = fetch_terrarium_tile(ZOOM, tx, ty)
    r, g, b = px[rx, ry]
    return max(0.0, (r * 256.0 + g + b / 256.0) - 32768.0)


def dest_latlon(lat: float, lon: float, az_deg: float, dist_m: float):
    lat1 = math.radians(lat)
    lon1 = math.radians(lon)
    brng = math.radians(az_deg)
    ang = dist_m / R_EARTH
    sin_lat1, cos_lat1 = math.sin(lat1), math.cos(lat1)
    sin_ang, cos_ang = math.sin(ang), math.cos(ang)
    lat2 = math.asin(max(-1.0, min(1.0, sin_lat1 * cos_ang + cos_lat1 * sin_ang * math.cos(brng))))
    lon2 = lon1 + math.atan2(
        math.sin(brng) * sin_ang * cos_lat1,
        cos_ang - sin_lat1 * math.sin(lat2),
    )
    return math.degrees(lat2), math.degrees(lon2)


def compute_site_profile(site: dict) -> dict:
    name = site["name"]
    sid = slugify(name)
    lat = site["lat"]
    lon = site["lon"]
    dem_here = sample_elev_m(lat, lon)
    eye_m = EYE_HEIGHT_OVERRIDES.get(sid, 1.6)
    h_obs = max(float(site["elevation_m"]), dem_here) + eye_m
    dip_deg = -math.degrees(math.acos(R_EFF / (R_EFF + max(h_obs, 0.5))))

    n_steps = int(round((AZ_END - AZ_START) / AZ_STEP)) + 1
    elevs = []
    for i in range(n_steps):
        az = AZ_START + i * AZ_STEP
        max_ang = dip_deg
        for d in DISTANCES_M:
            tlat, tlon = dest_latlon(lat, lon, az, d)
            h_t = sample_elev_m(tlat, tlon)
            curv_drop = (d * d) / (2.0 * R_EFF)
            ang = math.degrees(math.atan2(h_t - h_obs - curv_drop, d))
            if ang > max_ang:
                max_ang = ang
        elevs.append(round(max_ang, 3))

    return {
        "station_id": sid,
        "name": name,
        "city": site["city"],
        "province": site["province"],
        "lat": lat,
        "lon": lon,
        "elevation_m": site["elevation_m"],
        "archetype": ARCHETYPE_BY_NAME[name],
        "az_start_deg": AZ_START,
        "az_end_deg": AZ_END,
        "az_step_deg": AZ_STEP,
        "horizon_elev_deg": elevs,
    }


def main():
    with open(SITES_PATH, encoding="utf-8") as f:
        sites = json.load(f) + EXTRA_CT_SITES

    profiles = []
    for idx, site in enumerate(sites, 1):
        prof = compute_site_profile(site)
        w_val = prof["horizon_elev_deg"][int(round((270.0 - AZ_START) / AZ_STEP))]
        print(f"[{idx:02d}/{len(sites)}] {site['name']:36s} W(270°)={w_val:+.3f}°")
        profiles.append(prof)

    out = {
        "schemaVersion": 1,
        "dem_source": "AWS Mapzen Terrarium (SRTM/Copernicus, z=11)",
        "profiles": profiles,
    }
    os.makedirs(os.path.dirname(OUT_PATH), exist_ok=True)
    with open(OUT_PATH, "w", encoding="utf-8") as f:
        json.dump(out, f, separators=(",", ":"))
    print(f"\nWrote {OUT_PATH} ({len(profiles)} profiles, {os.path.getsize(OUT_PATH)/1024:.1f} KB)")


if __name__ == "__main__":
    main()
