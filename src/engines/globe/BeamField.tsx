import { useEffect, useMemo, useRef, type MutableRefObject } from 'react';
import { useFrame } from '@react-three/fiber';
import { Line } from '@react-three/drei';
import * as THREE from 'three';
import { simClock, type Link, type SatState } from '@/engines/orbits';
import { BEAMS_PER_SAT, BEAM_LAYOUT, type BeamEngine, type BeamGrids } from '@/engines/beams';
import { sunDirShared } from '@/engines/globe/Globe';
import { latLonToVec3 } from '@/lib/geo';

const D = Math.PI / 180;

const beamVert = /* glsl */ `
  attribute vec3 aColor;
  attribute vec4 aState;
  attribute vec2 aTravel;
  uniform float uFocusRow;
  uniform float uFocusBeam;
  varying vec2 vUv;
  varying vec3 vColor;
  varying vec4 vState;
  varying vec2 vTravel;
  varying float vFocus;
  void main() {
    vUv = position.xy;
    vColor = aColor;
    vState = aState;
    vTravel = aTravel;
    float id = float(gl_InstanceID);
    float row = floor(id / 48.0 + 0.001);
    vFocus = abs(id - uFocusBeam) < 0.5 ? 2.0 : (abs(row - uFocusRow) < 0.5 ? 1.0 : 0.0);
    vec4 wp = instanceMatrix * vec4(position, 1.0);
    wp.xyz = normalize(wp.xyz) * 1.0045;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const beamFrag = /* glsl */ `
  uniform float uTime;
  uniform float uReveal;
  uniform float uFocusRow;
  varying vec2 vUv;
  varying vec3 vColor;
  varying vec4 vState;
  varying vec2 vTravel;
  varying float vFocus;
  void main() {
    float r = length(vUv);
    if (r > 1.0) discard;
    float tier = vState.w;
    float on = clamp(uReveal * 5.0 - (tier - 1.0) - r * 0.6, 0.0, 1.0);
    if (on <= 0.001) discard;
    float alert = vState.y;
    float emph = vState.z;
    vec3 col;
    float a;
    if (vState.x > 0.5) {
      float ang = atan(vUv.y, vUv.x);
      float ring = smoothstep(0.86, 0.93, r) * (1.0 - smoothstep(0.965, 1.0, r));
      float dash = step(0.5, fract(ang / 6.2832 * 14.0 + uTime * 0.05));
      a = ring * dash * 0.2 * (vFocus > 0.5 ? 2.6 : 1.0);
      col = vec3(0.5, 0.62, 0.85);
    } else {
      float rim = smoothstep(0.84, 0.96, r) * (1.0 - smoothstep(0.975, 1.0, r));
      float core = 1.0 - r * r;
      float wave = 0.5 + 0.5 * sin(dot(vUv, vTravel) * 5.5 - uTime * 2.6);
      float pulse = alert * (0.5 + 0.5 * sin(uTime * 7.0));
      a = (0.1 + 0.16 * core + 0.07 * wave + rim * 0.5) * emph + pulse * 0.22;
      col = vColor * (0.85 + core * 0.35 + rim * 1.2 + pulse * 1.3);
      if (vFocus > 1.5) {
        col = mix(col, vec3(1.0), 0.3) * 1.9;
        a = min(1.0, a * 2.4 + rim * 0.6);
      } else if (vFocus > 0.5) {
        a *= 1.55;
        col *= 1.2;
      }
    }
    if (uFocusRow > -0.5 && vFocus < 0.5) a *= 0.5;
    float flash = on * (1.0 - on) * 4.0;
    col += vec3(0.6, 0.9, 1.0) * flash;
    a *= on;
    gl_FragColor = vec4(col * a, a);
  }
`;

const coneVert = /* glsl */ `
  attribute float aT;
  attribute vec3 aColor;
  attribute float aFocus;
  varying float vT;
  varying vec3 vColor;
  varying float vFocus;
  void main() {
    vT = aT;
    vColor = aColor;
    vFocus = aFocus;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;
const coneFrag = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;
  varying float vT;
  varying vec3 vColor;
  varying float vFocus;
  void main() {
    float p = fract(vT * 1.4 - uTime * 0.85);
    float pulse = smoothstep(0.0, 0.05, p) * (1.0 - smoothstep(0.05, 0.24, p));
    float a = (0.025 + 0.1 * vT * vT + pulse * 0.14) * (vFocus > 0.5 ? 3.0 : 1.0) * uOpacity;
    gl_FragColor = vec4(vColor * (1.0 + pulse * 1.6) * a, a);
  }
`;

const pathVert = /* glsl */ `
  attribute float lineT;
  varying float vT;
  void main() {
    vT = lineT;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;
const pathFrag = /* glsl */ `
  uniform float uTime;
  uniform vec3 uColor;
  varying float vT;
  void main() {
    float p = fract(vT * 0.9 - uTime * 0.8);
    float pulse = smoothstep(0.0, 0.06, p) * (1.0 - smoothstep(0.06, 0.3, p));
    gl_FragColor = vec4(uColor * (0.55 + pulse * 2.6), 0.55 + pulse * 0.45);
  }
`;

const glowVert = /* glsl */ `
  attribute float size;
  attribute vec3 color;
  varying vec3 vColor;
  void main() {
    vColor = color;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = size * (300.0 / -mv.z);
    gl_Position = projectionMatrix * mv;
  }
`;
const glowFrag = /* glsl */ `
  varying vec3 vColor;
  void main() {
    float d = length(gl_PointCoord - 0.5);
    float a = pow(smoothstep(0.5, 0.0, d), 2.0);
    gl_FragColor = vec4(vColor * a, a);
  }
`;

const emberVert = /* glsl */ `
  attribute float aScore;
  attribute float aSeed;
  uniform float uTime;
  varying float vA;
  varying vec3 vColor;
  void main() {
    float f = 0.55 + 0.45 * sin(uTime * (2.0 + aSeed * 3.0) + aSeed * 40.0);
    vA = f;
    vColor = aScore > 10.0 ? vec3(1.0, 0.32, 0.38) : vec3(1.0, 0.66, 0.25);
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = (aScore > 10.0 ? 0.07 : 0.045) * (300.0 / -mv.z) * (0.8 + 0.4 * f);
    gl_Position = projectionMatrix * mv;
  }
`;
const emberFrag = /* glsl */ `
  varying float vA;
  varying vec3 vColor;
  void main() {
    float d = length(gl_PointCoord - 0.5);
    float a = pow(smoothstep(0.5, 0.0, d), 1.6) * vA;
    gl_FragColor = vec4(vColor * 1.8 * a, a);
  }
`;

const CONE_SEG = 14;

export interface BeamFieldProps {
  engine: BeamEngine;
  statesRef: MutableRefObject<SatState[] | null>;
  linksRef: MutableRefObject<Link[]>;
  focusRow: number | null;
  focusBeam: number | null;
  /** Beam whose traffic path (beam → satellites → gateway) is drawn. */
  pathBeam: number | null;
  /** Ground point (Earth-fixed) for the start of the path. */
  ground: { lat: number; lon: number } | null;
  revealKey: string | number;
  onRefresh?: () => void;
}

/** 3,168 live spot beams, light cones and the routed traffic path. Rendered in ECI space after the Constellation. */
export function BeamField({ engine, statesRef, linksRef, focusRow, focusBeam, pathBeam, ground, revealKey, onRefresh }: BeamFieldProps) {
  const B = engine.B;
  const mesh = useRef<THREE.InstancedMesh>(null);
  const reveal = useRef(0);
  const lastRefresh = useRef(0);
  const lastSim = useRef(0);

  const geo = useMemo(() => {
    const g = new THREE.CircleGeometry(1, 40);
    g.setAttribute('aColor', new THREE.InstancedBufferAttribute(engine.color, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aState', new THREE.InstancedBufferAttribute(engine.state, 4).setUsage(THREE.DynamicDrawUsage));
    const tr = new Float32Array(B * 2);
    for (let i = 0; i < B; i++) {
      const L = BEAM_LAYOUT[i % BEAMS_PER_SAT];
      tr[i * 2] = L.travel[0];
      tr[i * 2 + 1] = L.travel[1];
    }
    g.setAttribute('aTravel', new THREE.InstancedBufferAttribute(tr, 2));
    return g;
  }, [engine, B]);
  const mat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: beamVert,
        fragmentShader: beamFrag,
        uniforms: { uTime: { value: 0 }, uReveal: { value: 0 }, uFocusRow: { value: -1 }, uFocusBeam: { value: -1 } },
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
      }),
    [],
  );
  useEffect(() => {
    reveal.current = 0;
  }, [revealKey]);

  // cones from the focused satellite to each of its 48 footprints
  const coneGeo = useMemo(() => {
    const g = new THREE.BufferGeometry();
    const nv = BEAMS_PER_SAT * CONE_SEG * 3;
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(nv * 3), 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aColor', new THREE.BufferAttribute(new Float32Array(nv * 3), 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aFocus', new THREE.BufferAttribute(new Float32Array(nv), 1).setUsage(THREE.DynamicDrawUsage));
    const t = new Float32Array(nv);
    for (let i = 0; i < nv; i++) t[i] = i % 3 === 0 ? 0 : 1;
    g.setAttribute('aT', new THREE.BufferAttribute(t, 1));
    return g;
  }, []);
  const coneMat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: coneVert,
        fragmentShader: coneFrag,
        uniforms: { uTime: { value: 0 }, uOpacity: { value: 1 } },
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
      }),
    [],
  );
  const axisGeo = useMemo(() => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(BEAMS_PER_SAT * 6), 3).setUsage(THREE.DynamicDrawUsage));
    const t = new Float32Array(BEAMS_PER_SAT * 2);
    for (let i = 0; i < BEAMS_PER_SAT; i++) t[i * 2 + 1] = 1;
    g.setAttribute('lineT', new THREE.BufferAttribute(t, 1));
    return g;
  }, []);
  const axisMat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: pathVert,
        fragmentShader: pathFrag,
        uniforms: { uTime: { value: 0 }, uColor: { value: new THREE.Color('#8fe3ff').multiplyScalar(0.35) } },
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    [],
  );

  // traffic path
  const MAXN = 18;
  const pathGeo = useMemo(() => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(MAXN * 2 * 3), 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('lineT', new THREE.BufferAttribute(new Float32Array(MAXN * 2), 1).setUsage(THREE.DynamicDrawUsage));
    g.setDrawRange(0, 0);
    return g;
  }, []);
  const pathMat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: pathVert,
        fragmentShader: pathFrag,
        uniforms: { uTime: { value: 0 }, uColor: { value: new THREE.Color('#ffd36b').multiplyScalar(1.4) } },
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    [],
  );
  const PK = 4;
  const pktGeo = useMemo(() => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(PK * 3), 3).setUsage(THREE.DynamicDrawUsage));
    const c = new Float32Array(PK * 3);
    const s = new Float32Array(PK);
    for (let i = 0; i < PK; i++) {
      c.set([2.4, 2.0, 1.1], i * 3);
      s[i] = 0;
    }
    g.setAttribute('color', new THREE.BufferAttribute(c, 3));
    g.setAttribute('size', new THREE.BufferAttribute(s, 1).setUsage(THREE.DynamicDrawUsage));
    return g;
  }, []);
  const glowMat = useMemo(() => new THREE.ShaderMaterial({ vertexShader: glowVert, fragmentShader: glowFrag, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }), []);

  const nodes = useMemo(() => Array.from({ length: MAXN }, () => new THREE.Vector3()), []);
  const tmp = useMemo(() => ({ v: new THREE.Vector3(), w: new THREE.Vector3(), e: new THREE.Vector3() }), []);

  useEffect(
    () => () => {
      geo.dispose();
      mat.dispose();
      coneGeo.dispose();
      coneMat.dispose();
      pathGeo.dispose();
      pathMat.dispose();
      pktGeo.dispose();
      glowMat.dispose();
      axisGeo.dispose();
      axisMat.dispose();
    },
    [geo, mat, coneGeo, coneMat, pathGeo, pathMat, pktGeo, glowMat, axisGeo, axisMat],
  );

  useFrame(({ clock }, dt) => {
    const states = statesRef.current;
    if (!states || !mesh.current) return;
    const t = simClock.t;
    engine.geometry(states, t);
    const now = performance.now();
    if (now - lastRefresh.current > 130 || Math.abs(t - lastSim.current) > 120000) {
      engine.refresh(t, linksRef.current, sunDirShared);
      lastRefresh.current = now;
      lastSim.current = t;
      (geo.attributes.aColor as THREE.BufferAttribute).needsUpdate = true;
      (geo.attributes.aState as THREE.BufferAttribute).needsUpdate = true;
      onRefresh?.();
    }
    // instance matrices: basis (radial*sx, tangential*sy, normal) at the beam center
    const m = mesh.current.instanceMatrix.array as Float32Array;
    const { center, er, et } = engine;
    for (let g = 0; g < B; g++) {
      const L = BEAM_LAYOUT[g % BEAMS_PER_SAT];
      const sx = L.rad * L.stretch * D;
      const sy = L.rad * D;
      const o = g * 16;
      const k = g * 3;
      m[o] = er[k] * sx;
      m[o + 1] = er[k + 1] * sx;
      m[o + 2] = er[k + 2] * sx;
      m[o + 3] = 0;
      m[o + 4] = et[k] * sy;
      m[o + 5] = et[k + 1] * sy;
      m[o + 6] = et[k + 2] * sy;
      m[o + 7] = 0;
      m[o + 8] = center[k];
      m[o + 9] = center[k + 1];
      m[o + 10] = center[k + 2];
      m[o + 11] = 0;
      m[o + 12] = center[k];
      m[o + 13] = center[k + 1];
      m[o + 14] = center[k + 2];
      m[o + 15] = 1;
    }
    mesh.current.instanceMatrix.needsUpdate = true;
    reveal.current = Math.min(1, reveal.current + dt / 2.4);
    const et2 = clock.elapsedTime;
    mat.uniforms.uTime.value = et2;
    mat.uniforms.uReveal.value = reveal.current;
    mat.uniforms.uFocusRow.value = focusRow ?? -1;
    mat.uniforms.uFocusBeam.value = focusBeam ?? -1;
    coneMat.uniforms.uTime.value = et2;
    pathMat.uniforms.uTime.value = et2;
    axisMat.uniforms.uTime.value = et2;

    // cones
    const cp = coneGeo.attributes.position as THREE.BufferAttribute;
    const cc = coneGeo.attributes.aColor as THREE.BufferAttribute;
    const cf = coneGeo.attributes.aFocus as THREE.BufferAttribute;
    const ap = axisGeo.attributes.position as THREE.BufferAttribute;
    if (focusRow !== null && engine.ok[focusRow]) {
      const sp = states[engine.sats[focusRow].idx].pos;
      let vi = 0;
      for (let b = 0; b < BEAMS_PER_SAT; b++) {
        const g = focusRow * BEAMS_PER_SAT + b;
        const L = BEAM_LAYOUT[b];
        const k = g * 3;
        const off = engine.blanked[g] === 1;
        const isF = g === focusBeam ? 1 : 0;
        const sx = L.rad * L.stretch * D;
        const sy = L.rad * D;
        ap.setXYZ(b * 2, sp.x, sp.y, sp.z);
        if (off) ap.setXYZ(b * 2 + 1, sp.x, sp.y, sp.z);
        else ap.setXYZ(b * 2 + 1, center[k] * 1.004, center[k + 1] * 1.004, center[k + 2] * 1.004);
        for (let s = 0; s < CONE_SEG; s++) {
          for (const [q, ang] of [
            [0, 0],
            [1, (s / CONE_SEG) * Math.PI * 2],
            [2, ((s + 1) / CONE_SEG) * Math.PI * 2],
          ] as const) {
            if (q === 0 || off) cp.setXYZ(vi, sp.x, sp.y, sp.z);
            else {
              tmp.e
                .set(center[k], center[k + 1], center[k + 2])
                .addScaledVector(tmp.v.set(er[k], er[k + 1], er[k + 2]), Math.cos(ang) * sx)
                .addScaledVector(tmp.w.set(et[k], et[k + 1], et[k + 2]), Math.sin(ang) * sy)
                .normalize()
                .multiplyScalar(1.004);
              cp.setXYZ(vi, tmp.e.x, tmp.e.y, tmp.e.z);
            }
            cc.setXYZ(vi, engine.color[k] * 1.4, engine.color[k + 1] * 1.4, engine.color[k + 2] * 1.4);
            cf.setX(vi, isF);
            vi++;
          }
        }
      }
      cp.needsUpdate = true;
      cc.needsUpdate = true;
      cf.needsUpdate = true;
      ap.needsUpdate = true;
      coneGeo.setDrawRange(0, BEAMS_PER_SAT * CONE_SEG * 3);
      axisGeo.setDrawRange(0, BEAMS_PER_SAT * 2);
      coneGeo.computeBoundingSphere();
    } else {
      coneGeo.setDrawRange(0, 0);
      axisGeo.setDrawRange(0, 0);
    }

    // traffic path: ground -> beam satellite -> crosslink hops -> gateway satellite -> teleport
    const pp = pathGeo.attributes.position as THREE.BufferAttribute;
    const pt = pathGeo.attributes.lineT as THREE.BufferAttribute;
    const kp = pktGeo.attributes.position as THREE.BufferAttribute;
    const ks = pktGeo.attributes.size as THREE.BufferAttribute;
    let nn = 0;
    if (pathBeam !== null && pathBeam >= 0) {
      const row = (pathBeam / BEAMS_PER_SAT) | 0;
      if (ground) engine.toEci(ground.lat, ground.lon, t, nodes[nn++]).multiplyScalar(1.004);
      else nodes[nn++].set(center[pathBeam * 3], center[pathBeam * 3 + 1], center[pathBeam * 3 + 2]).multiplyScalar(1.004);
      const path = engine.pathFrom(row);
      for (const r of path.rows) if (nn < MAXN - 1) nodes[nn++].copy(states[engine.sats[r].idx].pos);
      if (path.teleport) engine.toEci(path.teleport.lat, path.teleport.lon, t, nodes[nn++]).multiplyScalar(1.004);
    }
    for (let i = 0; i < nn - 1; i++) {
      pp.setXYZ(i * 2, nodes[i].x, nodes[i].y, nodes[i].z);
      pp.setXYZ(i * 2 + 1, nodes[i + 1].x, nodes[i + 1].y, nodes[i + 1].z);
      pt.setX(i * 2, i);
      pt.setX(i * 2 + 1, i + 1);
    }
    pp.needsUpdate = true;
    pt.needsUpdate = true;
    pathGeo.setDrawRange(0, Math.max(0, nn - 1) * 2);
    pathGeo.computeBoundingSphere();
    for (let k = 0; k < PK; k++) {
      if (nn < 2) {
        ks.setX(k, 0);
        continue;
      }
      const s = ((et2 * 0.35 + k / PK) % 1) * (nn - 1);
      const i = Math.min(nn - 2, Math.floor(s));
      tmp.v.copy(nodes[i]).lerp(nodes[i + 1], s - i);
      kp.setXYZ(k, tmp.v.x, tmp.v.y, tmp.v.z);
      ks.setX(k, 0.085);
    }
    kp.needsUpdate = true;
    ks.needsUpdate = true;
  });

  return (
    <group>
      <instancedMesh ref={mesh} args={[geo, mat, B]} raycast={() => null} frustumCulled={false} renderOrder={2} />
      <mesh geometry={coneGeo} material={coneMat} raycast={() => null} frustumCulled={false} renderOrder={3} />
      <lineSegments geometry={axisGeo} material={axisMat} raycast={() => null} frustumCulled={false} renderOrder={3} />
      <lineSegments geometry={pathGeo} material={pathMat} raycast={() => null} frustumCulled={false} renderOrder={4} />
      <points geometry={pktGeo} material={glowMat} raycast={() => null} frustumCulled={false} renderOrder={5} />
    </group>
  );
}

/** Earth-frame overlays: restricted-country borders and real GNSS-jamming embers. Place inside <Earth>. */
export function BeamGroundOverlays({ grids, borders, embers }: { grids: BeamGrids; borders: boolean; embers: boolean }) {
  const borderGeo = useMemo(() => {
    const pos: number[] = [];
    const col: number[] = [];
    const v = new THREE.Vector3();
    for (const s of grids.shapes) {
      const c = new THREE.Color(s.status === 'banned' ? '#ff4d6a' : '#ffb648').multiplyScalar(1.9);
      for (const ring of s.rings) {
        for (let i = 0; i < ring.length - 1; i++) {
          const [lo1, la1] = ring[i];
          const [lo2, la2] = ring[i + 1];
          if (Math.abs(lo1 - lo2) > 180) continue;
          latLonToVec3(la1, lo1, 1.0028, v);
          pos.push(v.x, v.y, v.z);
          latLonToVec3(la2, lo2, 1.0028, v);
          pos.push(v.x, v.y, v.z);
          col.push(c.r, c.g, c.b, c.r, c.g, c.b);
        }
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    return g;
  }, [grids]);
  const emberGeo = useMemo(() => {
    const n = grids.embers.length;
    const pos = new Float32Array(n * 3);
    const sc = new Float32Array(n);
    const sd = new Float32Array(n);
    const v = new THREE.Vector3();
    grids.embers.forEach((e, i) => {
      latLonToVec3(e.lat, e.lon, 1.006, v);
      pos.set([v.x, v.y, v.z], i * 3);
      sc[i] = e.score;
      sd[i] = (Math.sin(i * 12.9898) * 43758.5453) % 1;
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('aScore', new THREE.BufferAttribute(sc, 1));
    g.setAttribute('aSeed', new THREE.BufferAttribute(sd.map(Math.abs), 1));
    return g;
  }, [grids]);
  const emberMat = useMemo(
    () => new THREE.ShaderMaterial({ vertexShader: emberVert, fragmentShader: emberFrag, uniforms: { uTime: { value: 0 } }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }),
    [],
  );
  useFrame(({ clock }) => {
    emberMat.uniforms.uTime.value = clock.elapsedTime;
  });
  return (
    <group>
      {borders && (
        <lineSegments geometry={borderGeo} raycast={() => null}>
          <lineBasicMaterial vertexColors toneMapped={false} transparent opacity={0.95} depthWrite={false} />
        </lineSegments>
      )}
      {embers && <points geometry={emberGeo} material={emberMat} raycast={() => null} />}
    </group>
  );
}

/** Route polyline on the ground, colored per sample by availability (Earth frame). */
export function GroundRoute({ rows }: { rows: { lat: number; lon: number; avail: number; blocked: boolean }[] }) {
  const { pts, colors } = useMemo(() => {
    const pts: THREE.Vector3[] = [];
    const colors: THREE.Color[] = [];
    const ok = new THREE.Color('#23e5a0');
    const mid = new THREE.Color('#ffb648');
    const bad = new THREE.Color('#ff4d6a');
    for (const r of rows) {
      pts.push(latLonToVec3(r.lat, r.lon, 1.006));
      const c = r.blocked ? bad.clone() : r.avail > 0.98 ? ok.clone() : r.avail > 0.85 ? mid.clone() : bad.clone();
      colors.push(c.multiplyScalar(2));
    }
    return { pts, colors };
  }, [rows]);
  if (pts.length < 2) return null;
  return <Line points={pts} vertexColors={colors} lineWidth={3.5} transparent opacity={0.95} depthWrite={false} toneMapped={false} raycast={() => null} />;
}

