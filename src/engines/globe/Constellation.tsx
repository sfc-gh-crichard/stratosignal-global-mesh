import { useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { Line } from '@react-three/drei';
import * as THREE from 'three';
import {
  computeLinks,
  gmstAt,
  newState,
  orbitRing,
  PLANE_COLORS,
  propagateInto,
  satHealth,
  simClock,
  STATUS_COLOR,
  type StratoSignalData,
  type Link,
  type Sat,
  type SatState,
} from '@/engines/orbits';
import { footprintAngle } from '@/lib/geo';

export type ColorMode = 'plane' | 'health';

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
    vec2 c = gl_PointCoord - 0.5;
    float d = length(c);
    float a = smoothstep(0.5, 0.0, d);
    a = pow(a, 2.2);
    gl_FragColor = vec4(vColor * a, a);
  }
`;

const linkVert = /* glsl */ `
  attribute float lineT;
  attribute vec3 color;
  varying float vT;
  varying vec3 vColor;
  void main() {
    vT = lineT;
    vColor = color;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;
const linkFrag = /* glsl */ `
  uniform float time;
  varying float vT;
  varying vec3 vColor;
  void main() {
    float p = fract(vT * 2.0 - time * 0.9);
    float pulse = smoothstep(0.0, 0.08, p) * (1.0 - smoothstep(0.08, 0.3, p));
    float base = 0.22;
    gl_FragColor = vec4(vColor * (base + pulse * 2.4), 0.25 + pulse);
  }
`;

const capVert = /* glsl */ `
  uniform float capSin;
  varying vec2 vLocal;
  varying vec3 vColor;
  void main() {
    vLocal = position.xz / capSin;
    #ifdef USE_INSTANCING_COLOR
      vColor = instanceColor;
    #else
      vColor = vec3(0.3, 0.8, 1.0);
    #endif
    gl_Position = projectionMatrix * viewMatrix * modelMatrix * instanceMatrix * vec4(position, 1.0);
  }
`;
const capFrag = /* glsl */ `
  uniform float time;
  uniform float opacity;
  varying vec2 vLocal;
  varying vec3 vColor;
  float hexDist(vec2 p) {
    p = abs(p);
    return max(dot(p, normalize(vec2(1.0, 1.732))), p.x);
  }
  vec4 hexCoords(vec2 uv) {
    vec2 r = vec2(1.0, 1.732);
    vec2 h = r * 0.5;
    vec2 a = mod(uv, r) - h;
    vec2 b = mod(uv - h, r) - h;
    vec2 gv = dot(a, a) < dot(b, b) ? a : b;
    return vec4(gv, uv - gv);
  }
  void main() {
    float r = length(vLocal);
    if (r > 1.0) discard;
    vec4 hc = hexCoords(vLocal * 6.2);
    float e = 0.5 - hexDist(hc.xy);
    float edge = 1.0 - smoothstep(0.0, 0.06, e);
    float id = fract(sin(dot(hc.zw, vec2(12.9898, 78.233))) * 43758.5453);
    float load = 0.25 + 0.75 * fract(id + time * 0.05);
    float fade = smoothstep(1.0, 0.82, r);
    float rim = smoothstep(0.93, 1.0, r) * 1.4;
    float a = (edge * 0.55 + load * 0.07 + rim * 0.5) * fade * opacity;
    gl_FragColor = vec4(vColor * (0.6 + edge * 1.2 + rim), a);
  }
`;

export interface ConstellationProps {
  data: StratoSignalData;
  colorMode?: ColorMode;
  showLinks?: boolean;
  showOrbits?: boolean;
  showFootprints?: boolean;
  planeFilter?: number[] | null;
  selected?: number | null;
  highlight?: Set<number> | null;
  onHover?: (s: Sat | null) => void;
  onSelect?: (s: Sat) => void;
  statesRef?: MutableRefObject<SatState[] | null>;
  linksRef?: MutableRefObject<Link[]>;
  revealRef?: MutableRefObject<number>;
  coreSize?: number;
}

const tmpObj = new THREE.Object3D();
const tmpColor = new THREE.Color();
const UP = new THREE.Vector3(0, 1, 0);

export function Constellation({
  data,
  colorMode = 'plane',
  showLinks = true,
  showOrbits = true,
  showFootprints = false,
  planeFilter = null,
  selected = null,
  highlight = null,
  onHover,
  onSelect,
  statesRef,
  linksRef,
  revealRef,
  coreSize = 1,
}: ConstellationProps) {
  const { sats } = data;
  const n = sats.length;
  const states = useMemo(() => sats.map(() => newState()), [sats]);
  const core = useRef<THREE.InstancedMesh>(null);
  const hit = useRef<THREE.InstancedMesh>(null);
  const caps = useRef<THREE.InstancedMesh>(null);
  const hovered = useRef<number | null>(null);
  const selRing = useRef<THREE.Mesh>(null);
  const { camera } = useThree();

  const health = useMemo(() => sats.map((s) => satHealth(s)), [sats]);
  const baseColors = useMemo(
    () =>
      sats.map((s, i) => {
        if (colorMode === 'health') return new THREE.Color(STATUS_COLOR[health[i].status]);
        if (s.role === 'spare' || s.plane === null) return new THREE.Color('#8aa0c4');
        return new THREE.Color(PLANE_COLORS[s.plane - 1]);
      }),
    [sats, colorMode, health],
  );

  // glow points
  const glow = useMemo(() => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3), 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('size', new THREE.BufferAttribute(new Float32Array(n), 1).setUsage(THREE.DynamicDrawUsage));
    return g;
  }, [n]);
  const glowMat = useMemo(
    () => new THREE.ShaderMaterial({ vertexShader: glowVert, fragmentShader: glowFrag, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }),
    [],
  );

  // links
  const maxLinks = n * 4;
  const linkGeo = useMemo(() => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(maxLinks * 6), 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(maxLinks * 6), 3).setUsage(THREE.DynamicDrawUsage));
    const t = new Float32Array(maxLinks * 2);
    for (let i = 0; i < maxLinks; i++) {
      t[i * 2] = 0;
      t[i * 2 + 1] = 1;
    }
    g.setAttribute('lineT', new THREE.BufferAttribute(t, 1));
    g.setDrawRange(0, 0);
    return g;
  }, [maxLinks]);
  const linkMat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: linkVert,
        fragmentShader: linkFrag,
        uniforms: { time: { value: 0 } },
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    [],
  );

  // footprints
  const capAngle = useMemo(() => footprintAngle(780), []);
  const capGeo = useMemo(() => new THREE.SphereGeometry(1.004, 48, 10, 0, Math.PI * 2, 0, capAngle), [capAngle]);
  const capMat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: capVert,
        fragmentShader: capFrag,
        uniforms: { time: { value: 0 }, opacity: { value: 1 }, capSin: { value: Math.sin(capAngle) } },
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        polygonOffset: true,
        polygonOffsetFactor: -2,
      }),
    [capAngle],
  );

  // orbit rings: one per plane + selected
  const [rings, setRings] = useState<{ key: string; pts: THREE.Vector3[]; color: string; width: number; opacity: number }[]>([]);
  const ringStamp = useRef(0);
  const computeRings = () => {
    const out: typeof rings = [];
    const byPlane = new Map<number, Sat>();
    for (const s of sats) if (s.role === 'active' && s.plane !== null && !byPlane.has(s.plane)) byPlane.set(s.plane, s);
    for (const [p, s] of byPlane) {
      if (planeFilter && !planeFilter.includes(p)) continue;
      out.push({ key: `p${p}`, pts: orbitRing(s.rec, simClock.t), color: PLANE_COLORS[p - 1], width: 1, opacity: 0.32 });
    }
    if (selected !== null) {
      const s = data.byNorad.get(selected);
      if (s) out.push({ key: 'sel', pts: orbitRing(s.rec, simClock.t), color: '#ffffff', width: 2, opacity: 0.85 });
    }
    ringStamp.current = simClock.t;
    setRings(out);
  };
  useEffect(() => {
    computeRings();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected, planeFilter?.join(','), data]);

  const visibleIdx = (s: Sat) => {
    if (planeFilter && (s.plane === null || !planeFilter.includes(s.plane))) return false;
    if (revealRef) {
      const r = revealRef.current;
      if (s.plane === null) return r >= 6.5;
      return s.plane <= r;
    }
    return true;
  };

  useFrame(({ clock }) => {
    const t = simClock.t;
    const date = new Date(t);
    const gmst = gmstAt(t);
    for (let i = 0; i < n; i++) propagateInto(sats[i].rec, date, gmst, states[i]);
    if (statesRef) statesRef.current = states;
    if (Math.abs(t - ringStamp.current) > 20 * 60000) computeRings();

    const pos = glow.attributes.position as THREE.BufferAttribute;
    const col = glow.attributes.color as THREE.BufferAttribute;
    const siz = glow.attributes.size as THREE.BufferAttribute;
    const et = clock.elapsedTime;
    let capCount = 0;
    for (let i = 0; i < n; i++) {
      const s = sats[i];
      const st = states[i];
      const vis = st.ok && visibleIdx(s);
      const isSel = s.norad === selected;
      const isHov = hovered.current === i;
      const isHi = highlight?.has(s.norad);
      const crit = colorMode === 'health' && health[i].status === 'critical';
      let scale = vis ? coreSize : 0;
      if (crit) scale *= 1 + 0.35 * Math.sin(et * 6);
      if (isSel || isHov || isHi) scale *= 1.7;
      tmpObj.position.copy(st.pos);
      tmpObj.scale.setScalar(scale);
      tmpObj.lookAt(0, 0, 0);
      tmpObj.updateMatrix();
      core.current?.setMatrixAt(i, tmpObj.matrix);
      tmpObj.scale.setScalar(vis ? 1 : 0);
      tmpObj.updateMatrix();
      hit.current?.setMatrixAt(i, tmpObj.matrix);
      tmpColor.copy(baseColors[i]).multiplyScalar(isSel || isHov ? 4 : crit ? 3.2 : 2.4);
      core.current?.setColorAt(i, tmpColor);
      pos.setXYZ(i, st.pos.x, st.pos.y, st.pos.z);
      const gc = tmpColor.copy(baseColors[i]).multiplyScalar(isSel || isHov ? 1.6 : 0.9);
      col.setXYZ(i, gc.r, gc.g, gc.b);
      siz.setX(i, vis ? (isSel || isHov ? 0.16 : crit ? 0.12 + 0.05 * Math.sin(et * 6) : 0.085) * coreSize : 0);

      if (showFootprints && caps.current && vis && s.role === 'active') {
        tmpObj.position.set(0, 0, 0);
        tmpObj.scale.setScalar(1);
        tmpObj.quaternion.setFromUnitVectors(UP, st.pos.clone().normalize());
        tmpObj.updateMatrix();
        caps.current.setMatrixAt(capCount, tmpObj.matrix);
        tmpColor.copy(baseColors[i]).multiplyScalar(isSel ? 1.6 : isHi ? 1.3 : 0.75);
        caps.current.setColorAt(capCount, tmpColor);
        capCount++;
      }
    }
    pos.needsUpdate = true;
    col.needsUpdate = true;
    siz.needsUpdate = true;
    if (core.current) {
      core.current.instanceMatrix.needsUpdate = true;
      if (core.current.instanceColor) core.current.instanceColor.needsUpdate = true;
    }
    if (hit.current) {
      hit.current.instanceMatrix.needsUpdate = true;
      hit.current.computeBoundingSphere();
    }
    if (caps.current) {
      caps.current.count = capCount;
      caps.current.instanceMatrix.needsUpdate = true;
      if (caps.current.instanceColor) caps.current.instanceColor.needsUpdate = true;
    }
    capMat.uniforms.time.value = et;

    // links
    const links = showLinks ? computeLinks(sats, states).filter((l) => visibleIdx(sats[l.a]) && visibleIdx(sats[l.b])) : [];
    if (linksRef) linksRef.current = links;
    const lp = linkGeo.attributes.position as THREE.BufferAttribute;
    const lc = linkGeo.attributes.color as THREE.BufferAttribute;
    links.forEach((l, k) => {
      const a = states[l.a].pos;
      const b = states[l.b].pos;
      lp.setXYZ(k * 2, a.x, a.y, a.z);
      lp.setXYZ(k * 2 + 1, b.x, b.y, b.z);
      const involved = selected !== null && (sats[l.a].norad === selected || sats[l.b].norad === selected);
      const c = involved ? tmpColor.set('#ffffff').multiplyScalar(1.6) : l.kind === 'in' ? tmpColor.set('#4cc9ff') : tmpColor.set('#9d7bff');
      lc.setXYZ(k * 2, c.r, c.g, c.b);
      lc.setXYZ(k * 2 + 1, c.r, c.g, c.b);
    });
    lp.needsUpdate = true;
    lc.needsUpdate = true;
    linkGeo.setDrawRange(0, links.length * 2);
    linkGeo.computeBoundingSphere();
    linkMat.uniforms.time.value = et;

    // selection ring
    if (selRing.current) {
      const si = selected !== null ? data.byNorad.get(selected)?.idx : undefined;
      if (si !== undefined && states[si].ok) {
        selRing.current.visible = true;
        selRing.current.position.copy(states[si].pos);
        selRing.current.quaternion.copy(camera.quaternion);
        selRing.current.scale.setScalar(1 + 0.15 * Math.sin(et * 3));
      } else selRing.current.visible = false;
    }
  });

  return (
    <group>
      <instancedMesh ref={core} args={[undefined, undefined, n]} raycast={() => null} frustumCulled={false}>
        <octahedronGeometry args={[0.009, 0]} />
        <meshBasicMaterial toneMapped={false} />
      </instancedMesh>
      <points geometry={glow} material={glowMat} raycast={() => null} frustumCulled={false} />
      <instancedMesh
        ref={hit}
        args={[undefined, undefined, n]}
        onPointerMove={(e) => {
          e.stopPropagation();
          const id = e.instanceId;
          if (id === undefined || hovered.current === id) return;
          hovered.current = id;
          document.body.style.cursor = 'pointer';
          onHover?.(sats[id]);
        }}
        onPointerOut={() => {
          hovered.current = null;
          document.body.style.cursor = 'default';
          onHover?.(null);
        }}
        onClick={(e) => {
          e.stopPropagation();
          if (e.instanceId !== undefined) onSelect?.(sats[e.instanceId]);
        }}
      >
        <sphereGeometry args={[0.03, 8, 8]} />
        <meshBasicMaterial transparent opacity={0} depthWrite={false} />
      </instancedMesh>
      {showLinks && <lineSegments geometry={linkGeo} material={linkMat} raycast={() => null} frustumCulled={false} />}
      {showFootprints && <instancedMesh ref={caps} args={[capGeo, capMat, n]} raycast={() => null} frustumCulled={false} />}
      {showOrbits && rings.map((r) => <Line key={r.key} points={r.pts} color={r.color} lineWidth={r.width} transparent opacity={r.opacity} depthWrite={false} raycast={() => null} />)}
      <mesh ref={selRing} visible={false} raycast={() => null}>
        <ringGeometry args={[0.032, 0.038, 48]} />
        <meshBasicMaterial color={new THREE.Color('#ffffff').multiplyScalar(2.5)} toneMapped={false} transparent opacity={0.9} side={THREE.DoubleSide} depthWrite={false} />
      </mesh>
    </group>
  );
}
