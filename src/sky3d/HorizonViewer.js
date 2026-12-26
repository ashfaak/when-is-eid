/**
 * Lazy-loaded Three.js 3D Horizon Viewer for `when-is-eid`.
 */
import * as THREE from 'three';
import { altAzToVec3, computeSkySnapshot, interpolateHorizonElev } from './skyMath.js';
import {
  createAzAltGridGroup,
  createCrescentMesh,
  createHorizonTerrainGroup,
  createPlanetSprite,
  createSkyDomeMesh,
} from './skyShaders.js';

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;
const SKY_RADIUS = 320;

const OPTICAL_MODES = {
  '1x': { fov: 48, moonScaleMul: 2.0, contrast: 1.0, highContrast: 0.0 },
  '5x': { fov: 32, moonScaleMul: 4.5, contrast: 1.35, highContrast: 0.45 },
  '10x': { fov: 11.5, moonScaleMul: 1.35, contrast: 1.45, highContrast: 0.25 },
};

export class HorizonViewer {
  constructor(containerEl, { labelsEl = null, onTelemetry = null } = {}) {
    this.container = containerEl;
    this.labelsEl = labelsEl;
    this.onTelemetry = onTelemetry;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(48, 16 / 9, 0.2, 800);
    this.camera.rotation.order = 'YXZ';

    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.container.appendChild(this.renderer.domElement);

    this.skyDome = createSkyDomeMesh();
    this.scene.add(this.skyDome);

    this.crescent = createCrescentMesh();
    this.scene.add(this.crescent);

    this.gridGroup = createAzAltGridGroup();
    this.scene.add(this.gridGroup);

    this.terrainGroup = null;
    this.planetSprites = new Map();
    this.planetLabelEls = new Map();
    this.compassLabelEls = [];

    this.context = null;
    this.sunsetDate = null;
    this.timeOffsetMin = 0;
    this.opticalMode = '5x';
    this.haze = 0.35;
    this.showGrid = true;

    this.camAzDeg = 270;
    this.camPitchDeg = 5.5;
    this.targetAzDeg = 270;
    this.targetPitchDeg = 5.5;

    this.lastSnapshot = null;
    this._rafId = null;
    this._destroyed = false;
    this._dragging = false;
    this._lastPtrX = 0;
    this._lastPtrY = 0;

    this._initCompassLabels();
    this._bindEvents();
    this.resize();
    this._startLoop();
  }

  _initCompassLabels() {
    if (!this.labelsEl) return;
    const markers = [
      { text: 'SW 225°', az: 225, alt: -0.6 },
      { text: '240°', az: 240, alt: -0.6 },
      { text: '255°', az: 255, alt: -0.6 },
      { text: 'W 270°', az: 270, alt: -0.6, gold: true },
      { text: '285°', az: 285, alt: -0.6 },
      { text: '300°', az: 300, alt: -0.6 },
      { text: 'NW 315°', az: 315, alt: -0.6 },
      { text: '5°', az: 270, alt: 5, small: true },
      { text: '10°', az: 270, alt: 10, small: true },
      { text: '15°', az: 270, alt: 15, small: true },
    ];
    for (const m of markers) {
      const el = document.createElement('span');
      el.className = `h3d-world-label${m.gold ? ' is-west' : ''}${m.small ? ' is-alt' : ''}`;
      el.textContent = m.text;
      this.labelsEl.appendChild(el);
      this.compassLabelEls.push({ el, ...m });
    }
  }

  _bindEvents() {
    const dom = this.renderer.domElement;
    this._onPointerDown = (e) => {
      this._dragging = true;
      this._lastPtrX = e.clientX;
      this._lastPtrY = e.clientY;
      dom.setPointerCapture?.(e.pointerId);
    };
    this._onPointerMove = (e) => {
      if (!this._dragging) return;
      const dx = e.clientX - this._lastPtrX;
      const dy = e.clientY - this._lastPtrY;
      this._lastPtrX = e.clientX;
      this._lastPtrY = e.clientY;
      const scale = this.camera.fov / 48;
      this.targetAzDeg = Math.max(218, Math.min(322, this.targetAzDeg - dx * 0.14 * scale));
      this.targetPitchDeg = Math.max(-4, Math.min(32, this.targetPitchDeg + dy * 0.12 * scale));
    };
    this._onPointerUp = () => {
      this._dragging = false;
    };
    this._onWheel = (e) => {
      e.preventDefault();
      const nextFov = Math.max(7, Math.min(62, this.camera.fov + e.deltaY * 0.025));
      this.camera.fov = nextFov;
      this.camera.updateProjectionMatrix();
    };

    dom.addEventListener('pointerdown', this._onPointerDown);
    window.addEventListener('pointermove', this._onPointerMove);
    window.addEventListener('pointerup', this._onPointerUp);
    dom.addEventListener('wheel', this._onWheel, { passive: false });

    this._resizeObserver = new ResizeObserver(() => this.resize());
    this._resizeObserver.observe(this.container);
  }

  resize() {
    if (this._destroyed) return;
    const rect = this.container.getBoundingClientRect();
    const w = Math.max(1, Math.floor(rect.width));
    const h = Math.max(1, Math.floor(rect.height));
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
  }

  setSceneContext(ctx) {
    this.context = ctx;
    this.sunsetDate = ctx.localMetrics?.sunsetTime?.date
      ? new Date(ctx.localMetrics.sunsetTime.date.getTime())
      : new Date(`${ctx.dateIso}T16:30:00Z`);

    if (this.terrainGroup) {
      this.scene.remove(this.terrainGroup);
      this.terrainGroup.traverse((o) => {
        if (o.geometry) o.geometry.dispose();
        if (o.material) o.material.dispose();
      });
      this.terrainGroup = null;
    }
    this.terrainGroup = createHorizonTerrainGroup(ctx.profile, ctx.elevation_m || 0);
    this.scene.add(this.terrainGroup);

    this.setTimeOffsetMin(this.timeOffsetMin);
    this.snapToMoon(true);
  }

  setOpticalMode(mode) {
    if (!OPTICAL_MODES[mode]) return;
    this.opticalMode = mode;
    const cfg = OPTICAL_MODES[mode];
    this.camera.fov = cfg.fov;
    this.camera.updateProjectionMatrix();
    this._applySnapshot();
  }

  setHaze(val) {
    this.haze = Math.max(0, Math.min(1, Number(val) || 0));
    this.skyDome.material.uniforms.uHaze.value = this.haze;
  }

  setGridVisible(visible) {
    this.showGrid = Boolean(visible);
    this.gridGroup.visible = this.showGrid;
  }

  setTimeOffsetMin(minutesFromSunset) {
    this.timeOffsetMin = Number(minutesFromSunset) || 0;
    if (!this.context || !this.sunsetDate) return;
    const curDate = new Date(this.sunsetDate.getTime() + this.timeOffsetMin * 60000);
    this.lastSnapshot = computeSkySnapshot(
      curDate,
      this.context.lat,
      this.context.lon,
      this.context.elevation_m || 0
    );
    this._applySnapshot();
  }

  snapToMoon(immediate = false) {
    if (!this.lastSnapshot) return;
    const az = Math.max(222, Math.min(318, this.lastSnapshot.moon.az));
    const pitch = Math.max(1.5, Math.min(26, Math.max(this.lastSnapshot.moon.alt, 2.5) + 1.0));
    this.targetAzDeg = az;
    this.targetPitchDeg = pitch;
    if (immediate) {
      this.camAzDeg = az;
      this.camPitchDeg = pitch;
    }
  }

  snapToSunset() {
    if (!this.lastSnapshot) return;
    this.targetAzDeg = Math.max(222, Math.min(318, this.lastSnapshot.sun.az));
    this.targetPitchDeg = 4.5;
  }

  _applySnapshot() {
    const snap = this.lastSnapshot;
    if (!snap || !this.context) return;

    const cfg = OPTICAL_MODES[this.opticalMode] || OPTICAL_MODES['5x'];

    const sunDir = new THREE.Vector3(...snap.sun.vec).normalize();
    this.skyDome.material.uniforms.uSunDir.value.copy(sunDir);
    this.skyDome.material.uniforms.uSunAltDeg.value = snap.sun.alt;
    this.skyDome.material.uniforms.uHaze.value = this.haze;

    const mv = snap.moon.vec;
    this.crescent.position.set(mv[0] * SKY_RADIUS, mv[1] * SKY_RADIUS, mv[2] * SKY_RADIUS);
    const angularDiaRad = Math.max(0.008, (snap.moon.radiusDeg * 2 * DEG2RAD) * cfg.moonScaleMul);
    const quadSize = 2 * SKY_RADIUS * Math.tan(angularDiaRad / 2);
    this.crescent.scale.set(quadSize, quadSize, 1);

    const horizonAtMoon = interpolateHorizonElev(
      this.context.profile,
      snap.moon.az,
      this.context.elevation_m || 0
    );
    const occluded = snap.moon.alt <= horizonAtMoon;

    const twilightVis = THREE.MathUtils.clamp((-snap.sun.alt + 0.5) / 4.5, 0.12, 1.0);
    const hazeAtten = THREE.MathUtils.clamp(1.0 - this.haze * Math.exp(-Math.max(0, snap.moon.alt) * 0.25) * 0.72, 0.15, 1.0);

    this.crescent.material.uniforms.uPhase.value = snap.moon.phaseFraction;
    this.crescent.material.uniforms.uBrightLimbRad.value = snap.moon.brightLimbZenithRad;
    this.crescent.material.uniforms.uContrastBoost.value = cfg.contrast;
    this.crescent.material.uniforms.uHighContrast.value = cfg.highContrast;
    this.crescent.material.uniforms.uOpacity.value = occluded ? 0.0 : twilightVis * hazeAtten;
    this.crescent.visible = !occluded && snap.moon.alt > -5;

    const activeKeys = new Set();
    for (const p of snap.planets) {
      activeKeys.add(p.key);
      let sp = this.planetSprites.get(p.key);
      if (!sp) {
        sp = createPlanetSprite(p.color);
        this.scene.add(sp);
        this.planetSprites.set(p.key, sp);
      }
      sp.position.set(p.vec[0] * SKY_RADIUS, p.vec[1] * SKY_RADIUS, p.vec[2] * SKY_RADIUS);
      const magScale = Math.max(3.2, Math.min(8.5, 6.2 - p.mag * 0.65));
      sp.scale.set(magScale, magScale, 1);
      const pHor = interpolateHorizonElev(this.context.profile, p.az, this.context.elevation_m || 0);
      sp.visible = p.alt > pHor;

      if (this.labelsEl && !this.planetLabelEls.has(p.key)) {
        const el = document.createElement('span');
        el.className = 'h3d-world-label is-planet';
        el.textContent = p.name;
        this.labelsEl.appendChild(el);
        this.planetLabelEls.set(p.key, el);
      }
    }
    for (const [k, sp] of this.planetSprites.entries()) {
      if (!activeKeys.has(k)) {
        sp.visible = false;
        const el = this.planetLabelEls.get(k);
        if (el) el.style.display = 'none';
      }
    }

    if (this.onTelemetry) {
      this.onTelemetry({
        utcDate: snap.utcDate,
        sunAlt: snap.sun.alt,
        sunAz: snap.sun.az,
        moonAlt: snap.moon.alt,
        moonAz: snap.moon.az,
        elongationDeg: snap.moon.elongationDeg,
        phasePct: snap.moon.phaseFraction * 100,
        horizonElevAtMoon: horizonAtMoon,
        clearanceDeg: snap.moon.alt - horizonAtMoon,
        occluded,
        planets: snap.planets,
      });
    }
  }

  _updateLabels() {
    if (!this.labelsEl) return;
    const rect = this.container.getBoundingClientRect();
    const w = rect.width;
    const h = rect.height;
    const tmp = new THREE.Vector3();

    const place = (el, vec3Arr, show, yOffset = 0) => {
      if (!show) {
        el.style.display = 'none';
        return;
      }
      tmp.set(vec3Arr[0] * 220, vec3Arr[1] * 220, vec3Arr[2] * 220);
      tmp.project(this.camera);
      if (tmp.z > 1 || tmp.x < -1.02 || tmp.x > 1.02 || tmp.y < -1.02 || tmp.y > 1.02) {
        el.style.display = 'none';
        return;
      }
      el.style.display = 'block';
      el.style.left = `${(tmp.x * 0.5 + 0.5) * w}px`;
      el.style.top = `${(-tmp.y * 0.5 + 0.5) * h + yOffset}px`;
    };

    for (const m of this.compassLabelEls) {
      place(m.el, altAzToVec3(m.alt, m.az), this.showGrid);
    }

    if (this.lastSnapshot) {
      for (const p of this.lastSnapshot.planets) {
        const el = this.planetLabelEls.get(p.key);
        const sp = this.planetSprites.get(p.key);
        if (el) place(el, p.vec, Boolean(sp && sp.visible), -14);
      }
    }
  }

  _startLoop() {
    const tick = () => {
      if (this._destroyed) return;
      this._rafId = requestAnimationFrame(tick);

      this.camAzDeg += (this.targetAzDeg - this.camAzDeg) * 0.14;
      this.camPitchDeg += (this.targetPitchDeg - this.camPitchDeg) * 0.14;
      const lookVec = altAzToVec3(this.camPitchDeg, this.camAzDeg);
      this.camera.position.set(0, 0, 0);
      this.camera.lookAt(lookVec[0] * 100, lookVec[1] * 100, lookVec[2] * 100);

      this.crescent.quaternion.copy(this.camera.quaternion);

      this.renderer.render(this.scene, this.camera);
      this._updateLabels();
    };
    tick();
  }

  destroy() {
    this._destroyed = true;
    if (this._rafId) cancelAnimationFrame(this._rafId);
    const dom = this.renderer.domElement;
    dom.removeEventListener('pointerdown', this._onPointerDown);
    window.removeEventListener('pointermove', this._onPointerMove);
    window.removeEventListener('pointerup', this._onPointerUp);
    dom.removeEventListener('wheel', this._onWheel);
    this._resizeObserver?.disconnect();

    this.scene.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      if (o.material) {
        if (o.material.map) o.material.map.dispose();
        o.material.dispose();
      }
    });
    this.renderer.dispose();
    if (dom.parentNode === this.container) this.container.removeChild(dom);
    if (this.labelsEl) this.labelsEl.innerHTML = '';
  }
}

export { RAD2DEG };
