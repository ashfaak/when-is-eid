/**
 * GLSL shaders & DEM terrain/horizon builders for the `when-is-eid` 3D Horizon View.
 */
import * as THREE from 'three';
import { altAzToVec3, interpolateHorizonElev } from './skyMath.js';

export function createSkyDomeMesh() {
  const geo = new THREE.SphereGeometry(480, 48, 32);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      uSunDir: { value: new THREE.Vector3(-1, 0, 0) },
      uSunAltDeg: { value: 0.0 },
      uHaze: { value: 0.35 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uSunDir;
      uniform float uSunAltDeg;
      uniform float uHaze;
      varying vec3 vDir;

      void main() {
        vec3 d = normalize(vDir);
        float elev = clamp(d.y, -0.15, 1.0);
        float dusk = clamp((-uSunAltDeg + 1.5) / 11.5, 0.0, 1.0);

        vec3 dayZenith   = vec3(0.18, 0.31, 0.52);
        vec3 dayHorizon  = vec3(0.96, 0.69, 0.25);
        vec3 duskZenith  = vec3(0.055, 0.095, 0.19);
        vec3 duskMid     = vec3(0.36, 0.29, 0.41);
        vec3 duskHorizon = vec3(0.88, 0.48, 0.18);
        vec3 nightZenith = vec3(0.025, 0.04, 0.09);
        vec3 nightHoriz  = vec3(0.14, 0.16, 0.26);

        float midFade = clamp(dusk * 1.4, 0.0, 1.0);
        float deepFade = clamp((dusk - 0.38) / 0.62, 0.0, 1.0);

        vec3 colZenith = mix(dayZenith, mix(duskZenith, nightZenith, deepFade), midFade);
        vec3 colHoriz  = mix(dayHorizon, mix(duskHorizon, nightHoriz, deepFade), midFade);
        vec3 colMid    = mix(vec3(0.55, 0.44, 0.48), mix(duskMid, vec3(0.06, 0.09, 0.17), deepFade), midFade);

        float hT = clamp(elev, 0.0, 1.0);
        vec3 sky = mix(colHoriz, colMid, smoothstep(0.0, 0.22 + uHaze * 0.1, hT));
        sky = mix(sky, colZenith, smoothstep(0.16, 0.72, hT));

        float sunDot = max(dot(d, normalize(uSunDir)), 0.0);
        float glowPower = mix(10.0, 4.5, uHaze);
        float horizMask = exp(-max(elev, 0.0) * (7.5 - uHaze * 3.5));
        float sunGlow = pow(sunDot, glowPower) * horizMask * (1.0 - deepFade * 0.85);
        vec3 glowCol = mix(vec3(1.0, 0.78, 0.38), vec3(0.95, 0.42, 0.16), midFade);
        sky += glowCol * sunGlow * (0.68 + uHaze * 0.25);

        float sunDisk = smoothstep(0.99962, 0.99985, sunDot) * smoothstep(-0.025, 0.01, uSunDir.y);
        sky += vec3(1.0, 0.95, 0.78) * sunDisk * 2.2;

        float hazeBand = exp(-abs(elev) * (18.0 - uHaze * 10.0)) * uHaze * 0.34;
        sky = mix(sky, colHoriz * 0.92 + vec3(0.04, 0.03, 0.02), hazeBand);

        if (elev < 0.0) {
          sky = mix(colHoriz * 0.32, vec3(0.03, 0.04, 0.07), clamp(-elev * 12.0, 0.0, 1.0));
        }

        gl_FragColor = vec4(sky, 1.0);
      }
    `,
  });
  return new THREE.Mesh(geo, mat);
}

/**
 * Physically oriented lunar crescent quad rendered with antialiased SDF GLSL.
 */
export function createCrescentMesh() {
  const geo = new THREE.PlaneGeometry(1, 1);
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uPhase: { value: 0.02 },
      uBrightLimbRad: { value: 0.0 },
      uContrastBoost: { value: 1.0 },
      uOpacity: { value: 1.0 },
      uHighContrast: { value: 0.0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uPhase;
      uniform float uBrightLimbRad;
      uniform float uContrastBoost;
      uniform float uOpacity;
      uniform float uHighContrast;
      varying vec2 vUv;

      void main() {
        vec2 p = (vUv - 0.5) * 2.0;
        float c = cos(uBrightLimbRad);
        float s = sin(uBrightLimbRad);
        vec2 rp = vec2(p.x * c - p.y * s, p.x * s + p.y * c);

        float r = length(rp);
        if (r > 1.0) discard;

        float disk = smoothstep(0.96, 0.84, r);
        float k = clamp(1.0 - 2.0 * uPhase, -1.0, 1.0);
        float rx = sqrt(max(1e-5, 1.0 - rp.x * rp.x));
        float terminatorY = k * rx * 0.90;
        float litMask = smoothstep(terminatorY - 0.08, terminatorY + 0.08, rp.y);

        float crescent = disk * litMask;
        float halo = smoothstep(1.0, 0.55, r) * smoothstep(terminatorY - 0.35, terminatorY + 0.15, rp.y) * 0.18;
        float earthshine = disk * 0.045 * (1.0 - uHighContrast * 0.5);

        vec3 litCol = mix(vec3(1.0, 0.96, 0.86), vec3(1.0, 0.99, 0.95), uHighContrast);
        vec3 col = litCol * (crescent * uContrastBoost * 1.15 + halo * uContrastBoost)
                 + vec3(0.45, 0.54, 0.72) * earthshine;

        float alpha = clamp((crescent * 0.95 + halo + earthshine) * uOpacity, 0.0, 1.0);
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });
  return new THREE.Mesh(geo, mat);
}

/**
 * Create a tiny radial glow sprite for visible guidepost planets (Venus, Mercury, etc.).
 */
export function createPlanetSprite(hexColor = '#fff3c4') {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const grad = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  grad.addColorStop(0.0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.18, hexColor);
  grad.addColorStop(0.48, 'rgba(255,230,170,0.22)');
  grad.addColorStop(1.0, 'rgba(255,230,170,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  const mat = new THREE.SpriteMaterial({
    map: tex,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  return new THREE.Sprite(mat);
}

/**
 * Build continuous 3D western horizon silhouette ribbon matched to DEM profile
 * plus lightweight stylized foreground cues per horizon archetype.
 */
export function createHorizonTerrainGroup(profile, elevM = 0) {
  const group = new THREE.Group();
  const radius = 240;
  const archetype = profile?.archetype || 'open_atlantic';

  const azStart = 180;
  const azEnd = 360;
  const step = 1.0;
  const count = Math.floor((azEnd - azStart) / step) + 1;
  const positions = [];
  const indices = [];

  for (let i = 0; i < count; i++) {
    const az = azStart + i * step;
    const hDeg = interpolateHorizonElev(profile, az, elevM);
    const vTop = altAzToVec3(hDeg, az);
    const vBot = altAzToVec3(-16, az);
    positions.push(vTop[0] * radius, vTop[1] * radius, vTop[2] * radius);
    positions.push(vBot[0] * radius, vBot[1] * radius, vBot[2] * radius);
    if (i < count - 1) {
      const a = i * 2;
      indices.push(a, a + 1, a + 2);
      indices.push(a + 2, a + 1, a + 3);
    }
  }
  const ridgeGeo = new THREE.BufferGeometry();
  ridgeGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  ridgeGeo.setIndex(indices);
  ridgeGeo.computeVertexNormals();

  const ridgeColors = {
    open_atlantic: 0x0b1626,
    cross_bay_mountain: 0x161c2e,
    elevated_summit: 0x1c202c,
    highveld_inland: 0x241d24,
    urban_coastal_inland: 0x171b28,
  };
  const ridgeMat = new THREE.MeshBasicMaterial({
    color: ridgeColors[archetype] ?? 0x151c2c,
    side: THREE.DoubleSide,
  });
  group.add(new THREE.Mesh(ridgeGeo, ridgeMat));

  const linePts = [];
  for (let i = 0; i < count; i++) {
    const az = azStart + i * step;
    const hDeg = interpolateHorizonElev(profile, az, elevM);
    const v = altAzToVec3(hDeg, az);
    linePts.push(new THREE.Vector3(v[0] * (radius - 0.5), v[1] * (radius - 0.5), v[2] * (radius - 0.5)));
  }
  const rimGeo = new THREE.BufferGeometry().setFromPoints(linePts);
  const rimMat = new THREE.LineBasicMaterial({ color: 0xf2cb6b, transparent: true, opacity: 0.35 });
  group.add(new THREE.Line(rimGeo, rimMat));

  if (archetype === 'open_atlantic' || archetype === 'cross_bay_mountain') {
    const waterGeo = new THREE.CircleGeometry(radius - 1, 64);
    waterGeo.rotateX(-Math.PI / 2);
    const waterMat = new THREE.MeshBasicMaterial({ color: 0x0f2035, transparent: true, opacity: 0.85 });
    const water = new THREE.Mesh(waterGeo, waterMat);
    water.position.y = -2.2;
    group.add(water);
  }

  if (archetype === 'elevated_summit') {
    const lightCoords = [];
    for (let i = 0; i < 65; i++) {
      const az = 225 + Math.random() * 90;
      const alt = -6.0 + Math.random() * 4.5;
      const v = altAzToVec3(alt, az);
      lightCoords.push(v[0] * 180, v[1] * 180, v[2] * 180);
    }
    const ptsGeo = new THREE.BufferGeometry();
    ptsGeo.setAttribute('position', new THREE.Float32BufferAttribute(lightCoords, 3));
    const ptsMat = new THREE.PointsMaterial({ color: 0xffe0a3, size: 1.8, sizeAttenuation: true, transparent: true, opacity: 0.72 });
    group.add(new THREE.Points(ptsGeo, ptsMat));
  }

  if (archetype === 'highveld_inland' && profile?.station_id?.includes('laudium')) {
    const pillarMat = new THREE.MeshBasicMaterial({ color: 0x0c111d });
    for (const sideAz of [222, 318]) {
      const v = altAzToVec3(0, sideAz);
      const pillar = new THREE.Mesh(new THREE.BoxGeometry(1.4, 8, 1.4), pillarMat);
      pillar.position.set(v[0] * 26, -0.5, v[2] * 26);
      group.add(pillar);
    }
  }

  if (archetype === 'urban_coastal_inland') {
    const bldgMat = new THREE.MeshBasicMaterial({ color: 0x0f1522 });
    for (let az = 228; az <= 312; az += 4.5) {
      const h = 1.6 + ((az * 13) % 5) * 0.5;
      const v = altAzToVec3(-3.8, az);
      const box = new THREE.Mesh(new THREE.BoxGeometry(6, h, 4), bldgMat);
      box.position.set(v[0] * 150, v[1] * 150 - 1.5, v[2] * 150);
      box.lookAt(0, 0, 0);
      group.add(box);
    }
  }

  return group;
}

/**
 * Create toggleable Azimuth / Altitude angular measurement grid.
 */
export function createAzAltGridGroup() {
  const group = new THREE.Group();
  const r = 220;
  const lineMat = new THREE.LineBasicMaterial({ color: 0x9fb8d9, transparent: true, opacity: 0.24 });
  const westMat = new THREE.LineBasicMaterial({ color: 0xf2cb6b, transparent: true, opacity: 0.42 });

  for (const alt of [0, 5, 10, 15, 20]) {
    const pts = [];
    for (let az = 215; az <= 325; az += 2) {
      const v = altAzToVec3(alt, az);
      pts.push(new THREE.Vector3(v[0] * r, v[1] * r, v[2] * r));
    }
    group.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), lineMat));
  }

  for (const az of [240, 255, 270, 285, 300]) {
    const pts = [];
    for (let alt = -4; alt <= 25; alt += 1) {
      const v = altAzToVec3(alt, az);
      pts.push(new THREE.Vector3(v[0] * r, v[1] * r, v[2] * r));
    }
    group.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), az === 270 ? westMat : lineMat));
  }

  return group;
}
