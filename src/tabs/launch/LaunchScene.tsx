import { useMemo, useRef } from 'react';
import { useFrame, useLoader, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { altAt, pitchAt, velAt } from './profile';
import { latLonToVec3 } from '@/lib/geo';

const plumeVert = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vN;
  void main() {
    vUv = uv;
    vN = normalize(normalMatrix * normal);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;
const plumeFrag = /* glsl */ `
  uniform float time;
  uniform float power;
  uniform float vac;
  varying vec2 vUv;
  varying vec3 vN;
  float hash(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5); }
  void main() {
    float along = 1.0 - vUv.y;
    float facing = pow(abs(vN.z), 1.6);
    float flick = 0.85 + 0.15 * hash(vec2(floor(time * 30.0), floor(along * 12.0)));
    float fade = pow(1.0 - along, 1.4) * smoothstep(0.0, 0.04, along + 0.02);
    float diamonds = 0.6 + 0.4 * sin(along * 38.0 - time * 50.0);
    vec3 hot = vec3(1.0, 0.93, 0.8);
    vec3 mid = mix(vec3(1.0, 0.5, 0.12), vec3(0.45, 0.62, 1.0), vac);
    vec3 col = mix(mid, hot, facing * (1.0 - along));
    float a = facing * fade * power * flick * mix(diamonds, 1.0, vac);
    gl_FragColor = vec4(col * 3.2 * a, a);
  }
`;

const black = new THREE.MeshStandardMaterial({ color: '#15171c', metalness: 0.35, roughness: 0.42 });
const white = new THREE.MeshStandardMaterial({ color: '#e9ecf1', metalness: 0.1, roughness: 0.5 });
const metal = new THREE.MeshStandardMaterial({ color: '#7a808c', metalness: 1, roughness: 0.3 });
const band = new THREE.MeshStandardMaterial({ color: '#c8ccd4', metalness: 0.6, roughness: 0.35 });

/** Ember-class vehicle (meters). Origin at the base of the first stage. */
function Vehicle({ tRef }: { tRef: React.MutableRefObject<number> }) {
  const s1 = useRef<THREE.Group>(null);
  const fairL = useRef<THREE.Group>(null);
  const fairR = useRef<THREE.Group>(null);
  const plume1 = useRef<THREE.Mesh>(null);
  const plume2 = useRef<THREE.Mesh>(null);
  const plumeMat1 = useMemo(() => new THREE.ShaderMaterial({ vertexShader: plumeVert, fragmentShader: plumeFrag, uniforms: { time: { value: 0 }, power: { value: 0 }, vac: { value: 0 } }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide }), []);
  const plumeMat2 = useMemo(() => plumeMat1.clone(), [plumeMat1]);

  useFrame(({ clock }) => {
    const t = tRef.current;
    const alt = altAt(t);
    const vac = Math.min(1, alt / 50);
    plumeMat1.uniforms.time.value = clock.elapsedTime;
    plumeMat2.uniforms.time.value = clock.elapsedTime;
    const s1on = t > -2 && t < 150;
    const s2on = t > 156 && t < 530;
    plumeMat1.uniforms.power.value = s1on ? (t < 0 ? 0.6 + (t + 2) * 0.2 : 1) : 0;
    plumeMat1.uniforms.vac.value = vac;
    plumeMat2.uniforms.power.value = s2on ? 0.9 : 0;
    plumeMat2.uniforms.vac.value = 1;
    if (plume1.current) {
      const len = 9 + vac * 26;
      plume1.current.scale.set(1 + vac * 2.5, len, 1 + vac * 2.5);
      plume1.current.position.y = -0.5 - len / 2;
    }
    if (plume2.current) {
      plume2.current.scale.set(2.6, 22, 2.6);
      plume2.current.position.y = -0.55 - 11;
    }
    if (s1.current) {
      const dt = Math.max(0, t - 153);
      s1.current.position.y = -dt * dt * 0.9 - dt * 4;
      s1.current.position.x = dt * 1.2;
      s1.current.rotation.z = dt * 0.05;
    }
    const fdt = Math.max(0, t - 185);
    if (fairL.current) {
      fairL.current.rotation.z = Math.min(1.4, fdt * 0.25);
      fairL.current.position.x = -fdt * 2.2;
      fairL.current.position.y = 15.5 - fdt * fdt * 0.15;
    }
    if (fairR.current) {
      fairR.current.rotation.z = -Math.min(1.4, fdt * 0.25);
      fairR.current.position.x = fdt * 2.2;
      fairR.current.position.y = 15.5 - fdt * fdt * 0.15;
    }
  });

  return (
    <group>
      {/* Stage 1 + interstage */}
      <group ref={s1}>
        <mesh position={[0, 6.05, 0]} material={black}>
          <cylinderGeometry args={[0.6, 0.6, 12.1, 40]} />
        </mesh>
        <mesh position={[0, 0.25, 0]} material={band}>
          <cylinderGeometry args={[0.62, 0.62, 0.5, 40]} />
        </mesh>
        <mesh position={[0, 12.35, 0]} material={band}>
          <cylinderGeometry args={[0.61, 0.61, 0.5, 40]} />
        </mesh>
        {Array.from({ length: 9 }).map((_, i) => {
          const a = (i / 8) * Math.PI * 2;
          const r = i === 8 ? 0 : 0.38;
          return (
            <mesh key={i} position={[Math.cos(a) * r, -0.25, Math.sin(a) * r]} material={metal}>
              <cylinderGeometry args={[0.07, 0.13, 0.5, 14, 1, true]} />
            </mesh>
          );
        })}
        <mesh ref={plume1} material={plumeMat1} raycast={() => null}>
          <cylinderGeometry args={[0.45, 1.1, 1, 32, 8, true]} />
        </mesh>
      </group>
      {/* Stage 2 */}
      <group position={[0, 12.6, 0]}>
        <mesh position={[0, 1.2, 0]} material={black}>
          <cylinderGeometry args={[0.6, 0.6, 2.4, 40]} />
        </mesh>
        <mesh position={[0, -0.25, 0]} material={metal}>
          <cylinderGeometry args={[0.12, 0.42, 0.6, 20, 1, true]} />
        </mesh>
        <mesh ref={plume2} position={[0, -11.5, 0]} material={plumeMat2} raycast={() => null}>
          <cylinderGeometry args={[0.3, 1.2, 1, 32, 8, true]} />
        </mesh>
      </group>
      {/* Fairing halves */}
      <group ref={fairL} position={[0, 15.5, 0]}>
        <mesh position={[0, 1.0, 0]} material={white}>
          <cylinderGeometry args={[0.6, 0.6, 2, 32, 1, false, Math.PI / 2, Math.PI]} />
        </mesh>
        <mesh position={[0, 2.35, 0]} material={white}>
          <sphereGeometry args={[0.6, 32, 16, Math.PI / 2, Math.PI, 0, Math.PI / 2]} />
        </mesh>
      </group>
      <group ref={fairR} position={[0, 15.5, 0]}>
        <mesh position={[0, 1.0, 0]} material={white}>
          <cylinderGeometry args={[0.6, 0.6, 2, 32, 1, false, -Math.PI / 2, Math.PI]} />
        </mesh>
        <mesh position={[0, 2.35, 0]} material={white}>
          <sphereGeometry args={[0.6, 32, 16, -Math.PI / 2, Math.PI, 0, Math.PI / 2]} />
        </mesh>
      </group>
      {/* Payload (kick stage + smallsat) revealed after fairing sep */}
      <group position={[0, 15.4, 0]}>
        <mesh position={[0, 0.25, 0]} material={band}>
          <cylinderGeometry args={[0.5, 0.55, 0.5, 24]} />
        </mesh>
        <mesh position={[0, 0.95, 0]}>
          <boxGeometry args={[0.6, 0.8, 0.6]} />
          <meshStandardMaterial color="#d9a92e" metalness={1} roughness={0.35} />
        </mesh>
      </group>
    </group>
  );
}

function puffTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.5, 'rgba(255,255,255,0.45)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

/** Weather the scene reacts to; a ref so slider moves never re-render the canvas. */
export interface SceneWx {
  windMph: number;
  gustMph: number;
  precipPct: number;
  cloudLowPct: number;
}
type WxRef = React.MutableRefObject<SceneWx>;

function Smoke({ tRef, wxRef }: { tRef: React.MutableRefObject<number>; wxRef: WxRef }) {
  const N = 900;
  const data = useMemo(() => ({ pos: new Float32Array(N * 3), age: new Float32Array(N).fill(99), head: 0 }), []);
  const geo = useMemo(() => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(data.pos, 3));
    return g;
  }, [data]);
  const mat = useMemo(() => new THREE.PointsMaterial({ color: '#cfd6e2', size: 7, sizeAttenuation: true, transparent: true, opacity: 0.3, depthWrite: false, map: puffTexture(), alphaTest: 0.01 }), []);
  useFrame((_, dt) => {
    const t = tRef.current;
    const alt = altAt(t);
    const v = velAt(t);
    const climb = (v * Math.cos((pitchAt(t) * Math.PI) / 180)) * Math.min(dt, 0.05) * 0.02;
    // Exhaust cloud drifts downwind (mph -> m/s); it is left behind in the lowest few km only.
    const drift = wxRef.current.windMph * 0.447 * Math.min(dt, 0.05) * Math.max(0, 1 - alt / 8);
    for (let i = 0; i < N; i++) {
      data.age[i] += dt;
      data.pos[i * 3 + 1] -= climb + dt * 2;
      data.pos[i * 3] += (Math.random() - 0.5) * dt * 4 + drift;
      data.pos[i * 3 + 2] += (Math.random() - 0.5) * dt * 4;
    }
    if (t > 0 && t < 150 && alt < 35) {
      for (let k = 0; k < 6; k++) {
        const i = data.head;
        data.head = (data.head + 1) % N;
        data.age[i] = 0;
        data.pos.set([(Math.random() - 0.5) * 1.5, -6 - Math.random() * 6, (Math.random() - 0.5) * 1.5], i * 3);
      }
    }
    (geo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    mat.opacity = 0.35 * Math.max(0, 1 - alt / 35);
  });
  return <points geometry={geo} material={mat} raycast={() => null} frustumCulled={false} />;
}

function Ground({ tRef }: { tRef: React.MutableRefObject<number> }) {
  const g = useRef<THREE.Group>(null);
  useFrame(() => {
    const alt = altAt(tRef.current) * 1000;
    if (g.current) {
      g.current.position.y = -alt;
      g.current.visible = alt < 12000;
    }
  });
  return (
    <group ref={g}>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.6, 0]}>
        <circleGeometry args={[4000, 64]} />
        <meshStandardMaterial color="#0d1726" roughness={1} />
      </mesh>
      <gridHelper args={[400, 40, '#1f4e8c', '#12263f']} position={[0, -0.55, 0]} />
      {/* pad + strongback */}
      <mesh position={[0, -0.3, 0]}>
        <cylinderGeometry args={[6, 6.5, 0.6, 40]} />
        <meshStandardMaterial color="#2b3242" roughness={0.8} />
      </mesh>
      <mesh position={[-2.1, 9, 0]}>
        <boxGeometry args={[0.8, 18, 0.8]} />
        <meshStandardMaterial color="#3a4152" metalness={0.6} roughness={0.5} />
      </mesh>
      {[3, 8, 13].map((y) => (
        <mesh key={y} position={[-1.3, y, 0]}>
          <boxGeometry args={[1.2, 0.25, 0.4]} />
          <meshStandardMaterial color="#4a5266" metalness={0.6} />
        </mesh>
      ))}
      {[[-12, 0, 10], [12, 0, -8], [10, 0, 12], [-14, 0, -12]].map((p, i) => (
        <mesh key={i} position={p as [number, number, number]}>
          <cylinderGeometry args={[0.3, 0.3, 18, 8]} />
          <meshStandardMaterial color="#59627a" />
        </mesh>
      ))}
      <pointLight position={[0, 4, 8]} intensity={40} distance={80} color="#9fc6ff" />
    </group>
  );
}

function Planet({ tRef, lat, lon }: { tRef: React.MutableRefObject<number>; lat: number; lon: number }) {
  const g = useRef<THREE.Group>(null);
  const [day] = useLoader(THREE.TextureLoader, ['/textures/earth-blue-marble.jpg']);
  useMemo(() => {
    day.colorSpace = THREE.SRGBColorSpace;
  }, [day]);
  const R = 6371000;
  const quat = useMemo(() => new THREE.Quaternion().setFromUnitVectors(latLonToVec3(lat, lon, 1), new THREE.Vector3(0, 1, 0)), [lat, lon]);
  useFrame(() => {
    const alt = altAt(tRef.current) * 1000;
    if (g.current) g.current.position.y = -(R + alt + 6);
  });
  return (
    <group ref={g}>
      <mesh quaternion={quat}>
        <sphereGeometry args={[R, 128, 96]} />
        <meshStandardMaterial map={day} roughness={1} metalness={0} />
      </mesh>
      <mesh scale={1.012}>
        <sphereGeometry args={[R, 96, 64]} />
        <meshBasicMaterial color="#4fa3ff" transparent opacity={0.18} side={THREE.BackSide} depthWrite={false} />
      </mesh>
    </group>
  );
}

/** Rain streaks around the vehicle while it is below the cloud base; heavier with the rain/lightning setting. */
function Rain({ tRef, wxRef }: { tRef: React.MutableRefObject<number>; wxRef: WxRef }) {
  const N = 1400;
  const data = useMemo(() => {
    const pos = new Float32Array(N * 6);
    for (let i = 0; i < N; i++) {
      const x = (Math.random() - 0.5) * 140;
      const y = Math.random() * 90 - 20;
      const z = (Math.random() - 0.5) * 140;
      pos.set([x, y, z, x, y - 1.6, z], i * 6);
    }
    return pos;
  }, []);
  const geo = useMemo(() => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(data, 3));
    return g;
  }, [data]);
  const mat = useMemo(() => new THREE.LineBasicMaterial({ color: '#a9c6ee', transparent: true, opacity: 0, depthWrite: false }), []);
  const seg = useRef<THREE.LineSegments>(null);
  useFrame((_, dtRaw) => {
    const dt = Math.min(dtRaw, 0.05);
    const wx = wxRef.current;
    const alt = altAt(tRef.current);
    const amt = Math.max(0, (wx.precipPct - 25) / 75);
    mat.opacity = alt < 1.6 ? amt * 0.55 : 0;
    if (seg.current) seg.current.visible = mat.opacity > 0.01;
    if (!mat.opacity) return;
    const fall = 26 * dt;
    const slant = wx.windMph * 0.447 * dt;
    for (let i = 0; i < N; i++) {
      const o = i * 6;
      data[o + 1] -= fall;
      data[o + 4] -= fall;
      data[o] += slant;
      data[o + 3] = data[o] - wx.windMph * 0.02;
      if (data[o + 1] < -20) {
        data[o] = (Math.random() - 0.5) * 140;
        data[o + 2] = (Math.random() - 0.5) * 140;
        data[o + 1] = 70;
        data[o + 3] = data[o];
        data[o + 4] = 68.4;
        data[o + 5] = data[o + 2];
      }
    }
    (geo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
  });
  return <lineSegments ref={seg} geometry={geo} material={mat} frustumCulled={false} raycast={() => null} />;
}

function cloudTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 512;
  const g = c.getContext('2d')!;
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 260; i++) {
    const x = rnd() * 512;
    const y = rnd() * 512;
    const r = 20 + rnd() * 70;
    const grad = g.createRadialGradient(x, y, 0, x, y, r);
    grad.addColorStop(0, `rgba(255,255,255,${0.16 + rnd() * 0.2})`);
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grad;
    g.fillRect(x - r, y - r, r * 2, r * 2);
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(6, 6);
  return t;
}

/** Low cloud deck ~1.8 km up that the vehicle climbs through; thickness follows the low-cloud setting. */
function CloudDeck({ tRef, wxRef }: { tRef: React.MutableRefObject<number>; wxRef: WxRef }) {
  const g = useRef<THREE.Group>(null);
  const tex = useMemo(() => cloudTexture(), []);
  const mats = useMemo(() => [0, 1].map(() => new THREE.MeshBasicMaterial({ map: tex, color: '#dfe7f2', transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide })), [tex]);
  useFrame(({ clock }) => {
    const alt = altAt(tRef.current) * 1000;
    const amt = Math.max(0, (wxRef.current.cloudLowPct - 12) / 88);
    if (g.current) {
      g.current.position.y = 1800 - alt;
      g.current.visible = amt > 0.02 && Math.abs(1800 - alt) < 6000;
    }
    tex.offset.x = clock.elapsedTime * 0.002 * (1 + wxRef.current.windMph / 10);
    mats[0].opacity = amt * 0.8;
    mats[1].opacity = amt * 0.5;
  });
  return (
    <group ref={g}>
      <mesh rotation={[-Math.PI / 2, 0, 0]} material={mats[0]} raycast={() => null}>
        <circleGeometry args={[9000, 48]} />
      </mesh>
      <mesh rotation={[-Math.PI / 2, 0, 0.6]} position={[0, 140, 0]} material={mats[1]} raycast={() => null}>
        <circleGeometry args={[9000, 48]} />
      </mesh>
    </group>
  );
}

function SkyAndCamera({ tRef, follow, wxRef }: { tRef: React.MutableRefObject<number>; follow: boolean; wxRef: WxRef }) {
  const { scene, camera } = useThree();
  const clear = useMemo(() => new THREE.Color('#2a5a9a'), []);
  const overcast = useMemo(() => new THREE.Color('#4d5866'), []);
  const low = useMemo(() => new THREE.Color(), []);
  const high = useMemo(() => new THREE.Color('#02050c'), []);
  const bg = useMemo(() => new THREE.Color(), []);
  const vehicle = useRef<THREE.Group>(null);
  useFrame(({ clock }) => {
    const t = tRef.current;
    const alt = altAt(t);
    const gloom = Math.min(1, Math.max(wxRef.current.cloudLowPct, wxRef.current.precipPct) / 100) * 0.75 * Math.max(0, 1 - alt / 3);
    low.copy(clear).lerp(overcast, gloom);
    bg.copy(low).lerp(high, Math.min(1, alt / 45));
    scene.background = bg;
    if (follow) {
      const ang = clock.elapsedTime * 0.05;
      const dist = 58 + Math.min(70, alt * 1.2);
      const target = new THREE.Vector3(Math.sin(ang) * dist, 6 + Math.min(30, alt * 0.6), Math.cos(ang) * dist);
      camera.position.lerp(target, 0.03);
      camera.lookAt(0, 4 - Math.min(14, alt * 0.25), 0);
    }
  });
  return <group ref={vehicle} />;
}

export function LaunchScene({ tRef, follow, wxRef, site }: { tRef: React.MutableRefObject<number>; follow: boolean; wxRef: WxRef; site: { lat: number; lon: number } }) {
  const tilt = useRef<THREE.Group>(null);
  useFrame(({ clock }) => {
    if (!tilt.current) return;
    const t = tRef.current;
    tilt.current.rotation.z = -((pitchAt(t) * Math.PI) / 180) * 0.35;
    // Gust buffeting while in the dense lower atmosphere.
    const alt = altAt(t);
    const gust = Math.max(0, wxRef.current.gustMph - 10) / 40;
    const buffet = t > 0 && alt < 18 ? gust * (1 - alt / 18) : 0;
    tilt.current.rotation.x = buffet * 0.025 * Math.sin(clock.elapsedTime * 2.3) + buffet * 0.012 * Math.sin(clock.elapsedTime * 7.1);
  });
  return (
    <>
      <SkyAndCamera tRef={tRef} follow={follow} wxRef={wxRef} />
      <ambientLight intensity={0.5} />
      <directionalLight position={[40, 60, 30]} intensity={2.6} color="#fff3e0" />
      <hemisphereLight args={['#bcd7ff', '#0b1220', 0.5]} />
      <Planet tRef={tRef} lat={site.lat} lon={site.lon} />
      <Ground tRef={tRef} />
      <CloudDeck tRef={tRef} wxRef={wxRef} />
      <Rain tRef={tRef} wxRef={wxRef} />
      <group ref={tilt}>
        <Vehicle tRef={tRef} />
        <Smoke tRef={tRef} wxRef={wxRef} />
      </group>
    </>
  );
}
