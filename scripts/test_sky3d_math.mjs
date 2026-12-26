/**
 * Automated Node checks for `src/sky3d/skyMath.js` & `src/data/sa_horizon_profiles.json`.
 * Usage: node scripts/test_sky3d_math.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {
  altAzToVec3,
  computeOceanDipDeg,
  computeSkySnapshot,
  interpolateHorizonElev,
} from '../src/sky3d/skyMath.js';

function approx(actual, expected, tol, label) {
  assert.ok(
    Math.abs(actual - expected) <= tol,
    `${label}: expected ${expected} ± ${tol}, got ${actual}`
  );
  console.log(`OK:   ${label} (${actual.toFixed(4)})`);
}

const north = altAzToVec3(0, 0);
approx(north[0], 0, 1e-6, 'North X = 0');
approx(north[2], -1, 1e-6, 'North Z = -1');

const east = altAzToVec3(0, 90);
approx(east[0], 1, 1e-6, 'East X = +1');
approx(east[2], 0, 1e-6, 'East Z = 0');

const west = altAzToVec3(0, 270);
approx(west[0], -1, 1e-6, 'West X = -1');
approx(west[2], 0, 1e-6, 'West Z = 0');

const zenith = altAzToVec3(90, 0);
approx(zenith[1], 1, 1e-6, 'Zenith Y = +1');

const signalDip = computeOceanDipDeg(340);
assert.ok(signalDip < -0.3 && signalDip > -1.0, `Signal Hill dip sane: ${signalDip}`);
console.log(`OK:   Signal Hill ocean dip = ${signalDip.toFixed(3)}°`);

const shawSnap = computeSkySnapshot(new Date('2000-12-26T18:15:00Z'), -33.9065, 18.3967, 5);
assert.ok(shawSnap.sun.alt < 0 && shawSnap.sun.alt > -10, `Shawwal 1421 twilight sun alt sane: ${shawSnap.sun.alt}`);
assert.ok(shawSnap.moon.az > 220 && shawSnap.moon.az < 300, `Shawwal 1421 moon in western sector: ${shawSnap.moon.az}`);
assert.ok(shawSnap.moon.elongationDeg > 10, `Shawwal 1421 elongation > 10°: ${shawSnap.moon.elongationDeg}`);
assert.ok(shawSnap.planets.some((p) => p.key === 'venus'), 'Shawwal 1421 includes Venus guidepost!');
console.log(
  `OK:   Shawwal 1421 snapshot: SunAlt=${shawSnap.sun.alt.toFixed(2)}° MoonAlt=${shawSnap.moon.alt.toFixed(2)}° MoonAz=${shawSnap.moon.az.toFixed(1)}° Elong=${shawSnap.moon.elongationDeg.toFixed(1)}°`
);

const ramSnap = computeSkySnapshot(new Date('2000-11-26T18:00:00Z'), -33.9065, 18.3967, 5);
assert.ok(Number.isFinite(ramSnap.moon.brightLimbZenithRad), 'Bright limb angle finite');
console.log(
  `OK:   Ramadan 1421 snapshot: SunAlt=${ramSnap.sun.alt.toFixed(2)}° MoonAlt=${ramSnap.moon.alt.toFixed(2)}° Elong=${ramSnap.moon.elongationDeg.toFixed(1)}°`
);

const profPath = path.resolve('src/data/sa_horizon_profiles.json');
const bundle = JSON.parse(fs.readFileSync(profPath, 'utf-8'));
assert.equal(bundle.schemaVersion, 1, 'horizon schemaVersion == 1');
assert.equal(bundle.profiles.length, 20, `expected 20 SA profiles, got ${bundle.profiles.length}`);
for (const p of bundle.profiles) {
  assert.equal(p.horizon_elev_deg.length, 181, `${p.station_id} should have 181 samples`);
  assert.ok(p.horizon_elev_deg.every(Number.isFinite), `${p.station_id} has NaN/Inf`);
}
const sigW = interpolateHorizonElev(bundle.profiles.find((p) => p.station_id === 'signal_hill'), 270);
const bkW = interpolateHorizonElev(bundle.profiles.find((p) => p.station_id === 'bo_kaap'), 270);
assert.ok(sigW < 0, `Signal Hill W(270°) should dip below 0°, got ${sigW}`);
assert.ok(bkW > 1.0, `Bo-Kaap W(270°) should exceed 1°, got ${bkW}`);
console.log(`OK:   DEM check: Signal Hill W(270°)=${sigW.toFixed(3)}° | Bo-Kaap W(270°)=${bkW.toFixed(3)}°`);
console.log('\nALL SKY3D CHECKS PASSED!');
