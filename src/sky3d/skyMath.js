/**
 * Pure-math topocentric sky calculations for the 3D Horizon View in `when-is-eid`.
 *
 * Coordinate Contract (Right-Handed Y-Up):
 *   North  (az =   0°) -> ( 0, 0, -1)
 *   East   (az =  90°) -> (+1, 0,  0)
 *   South  (az = 180°) -> ( 0, 0, +1)
 *   West   (az = 270°) -> (-1, 0,  0)
 *   Zenith (alt = 90°) -> ( 0, +1, 0)
 */
import * as Astronomy from 'astronomy-engine';

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;
const R_EFF_M = 6371000 / (1 - 0.13); // Standard refraction k = 0.13

const GUIDEPOST_PLANETS = [
  { key: 'venus', name: 'Venus', body: Astronomy.Body.Venus, color: '#fff3c4' },
  { key: 'mercury', name: 'Mercury', body: Astronomy.Body.Mercury, color: '#ffd9b3' },
  { key: 'jupiter', name: 'Jupiter', body: Astronomy.Body.Jupiter, color: '#ffe8b8' },
  { key: 'saturn', name: 'Saturn', body: Astronomy.Body.Saturn, color: '#f3e1a9' },
];

/**
 * Convert topocentric (altDeg, azDeg) to unit vector in right-handed Y-up space.
 */
export function altAzToVec3(altDeg, azDeg) {
  const alt = altDeg * DEG2RAD;
  const az = azDeg * DEG2RAD;
  const cosAlt = Math.cos(alt);
  return [
    Math.sin(az) * cosAlt,
    Math.sin(alt),
    -Math.cos(az) * cosAlt,
  ];
}

/**
 * Geometric refracted sea-horizon dip (negative degrees) for observer elevation.
 */
export function computeOceanDipDeg(elevM = 0) {
  const h = Math.max(0.5, Number(elevM) || 0);
  return -Math.acos(R_EFF_M / (R_EFF_M + h)) * RAD2DEG;
}

/**
 * Interpolate terrain/ridge horizon elevation angle at `azDeg` from a profile bundle entry.
 * Falls back to geometric ocean dip when no profile is provided (custom map points).
 */
export function interpolateHorizonElev(profile, azDeg, fallbackElevM = 0) {
  if (!profile || !Array.isArray(profile.horizon_elev_deg) || profile.horizon_elev_deg.length < 2) {
    return computeOceanDipDeg(fallbackElevM);
  }
  const start = profile.az_start_deg;
  const end = profile.az_end_deg;
  const step = profile.az_step_deg;
  const arr = profile.horizon_elev_deg;
  if (azDeg <= start) return arr[0];
  if (azDeg >= end) return arr[arr.length - 1];
  const f = (azDeg - start) / step;
  const i = Math.max(0, Math.min(arr.length - 2, Math.floor(f)));
  const u = f - i;
  return arr[i] + (arr[i + 1] - arr[i]) * u;
}

/**
 * Compute position angle of the Moon's bright limb relative to local zenith (radians).
 * Ensures authentic crescent horn/cusp tilt in both Southern and Northern Hemispheres.
 */
function computeBrightLimbZenithRad(moonEq, sunEq, timeObj, latDeg, lonDeg) {
  const raM = moonEq.ra * 15 * DEG2RAD;
  const decM = moonEq.dec * DEG2RAD;
  const raS = sunEq.ra * 15 * DEG2RAD;
  const decS = sunEq.dec * DEG2RAD;

  const dRa = raS - raM;
  const yChi = Math.cos(decS) * Math.sin(dRa);
  const xChi = Math.sin(decS) * Math.cos(decM) - Math.cos(decS) * Math.sin(decM) * Math.cos(dRa);
  const chi = Math.atan2(yChi, xChi);

  const gstHours = Astronomy.SiderealTime(timeObj);
  const lstHours = gstHours + lonDeg / 15;
  let haRad = ((lstHours - moonEq.ra) * 15) * DEG2RAD;
  haRad = Math.atan2(Math.sin(haRad), Math.cos(haRad));

  const latRad = latDeg * DEG2RAD;
  const yQ = Math.sin(haRad);
  const xQ = Math.tan(latRad) * Math.cos(decM) - Math.sin(decM) * Math.cos(haRad);
  const qp = Math.atan2(yQ, xQ);

  return chi - qp;
}

/**
 * Compute complete topocentric sky snapshot for a given UTC Date and observer location.
 */
export function computeSkySnapshot(dateObj, latDeg, lonDeg, elevM = 0) {
  const time = Astronomy.MakeTime(dateObj);
  const obs = new Astronomy.Observer(latDeg, lonDeg, Math.max(0, Number(elevM) || 0));

  const sunEq = Astronomy.Equator(Astronomy.Body.Sun, time, obs, true, true);
  const sunHor = Astronomy.Horizon(time, obs, sunEq.ra, sunEq.dec, 'normal');

  const moonEq = Astronomy.Equator(Astronomy.Body.Moon, time, obs, true, true);
  const moonHor = Astronomy.Horizon(time, obs, moonEq.ra, moonEq.dec, 'normal');
  const moonIllum = Astronomy.Illumination(Astronomy.Body.Moon, time);

  const moonDistKm = moonEq.dist * 149597870.7;
  const moonRadiusDeg = Math.asin(Math.min(1, 1737.4 / moonDistKm)) * RAD2DEG;
  const brightLimbZenithRad = computeBrightLimbZenithRad(moonEq, sunEq, time, latDeg, lonDeg);

  const sv = altAzToVec3(sunHor.altitude, sunHor.azimuth);
  const mv = altAzToVec3(moonHor.altitude, moonHor.azimuth);
  const dotSM = Math.max(-1, Math.min(1, sv[0] * mv[0] + sv[1] * mv[1] + sv[2] * mv[2]));
  const elongationDeg = Math.acos(dotSM) * RAD2DEG;

  const planets = [];
  for (const p of GUIDEPOST_PLANETS) {
    const eq = Astronomy.Equator(p.body, time, obs, true, true);
    const hor = Astronomy.Horizon(time, obs, eq.ra, eq.dec, 'normal');
    if (hor.altitude > -2.5) {
      const il = Astronomy.Illumination(p.body, time);
      planets.push({
        key: p.key,
        name: p.name,
        color: p.color,
        alt: hor.altitude,
        az: hor.azimuth,
        mag: il.mag,
        vec: altAzToVec3(hor.altitude, hor.azimuth),
      });
    }
  }

  return {
    utcDate: dateObj,
    sun: {
      alt: sunHor.altitude,
      az: sunHor.azimuth,
      vec: sv,
    },
    moon: {
      alt: moonHor.altitude,
      az: moonHor.azimuth,
      vec: mv,
      phaseFraction: moonIllum.phase_fraction,
      phaseAngleDeg: moonIllum.phase_angle,
      radiusDeg: moonRadiusDeg,
      brightLimbZenithRad,
      elongationDeg,
    },
    planets,
  };
}
