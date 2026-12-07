import { createContext, useContext, useMemo, useRef, type ReactNode } from 'react';
import { useFrame, type ThreeEvent } from '@react-three/fiber';
import { RoundedBox } from '@react-three/drei';
import * as THREE from 'three';
import { mliBump, panelTexture, solarTexture } from './textures';
import { healthHex } from '@/engines/satParts';

export type ViewMode = 'real' | 'heat' | 'xray' | 'exploded';

export interface TwinView {
  mode: ViewMode;
  hovered: string | null;
  selected: string | null;
  health: Record<string, number>;
  failing: string | null;
  onHover: (id: string | null, e?: ThreeEvent<PointerEvent>) => void;
  onSelect: (id: string) => void;
  onBeamHover: (beam: number | null) => void;
  beamIssue: number | null;
}

const ViewCtx = createContext<TwinView | null>(null);
const PartCtx = createContext<string>('bus');
const useView = () => useContext(ViewCtx)!;

type MatKind = 'gold' | 'silver' | 'white' | 'solar' | 'dark' | 'internal' | 'black';

function PartMat({ kind, internal = false }: { kind: MatKind; internal?: boolean }) {
  const v = useView();
  const id = useContext(PartCtx);
  const ref = useRef<THREE.MeshStandardMaterial>(null);
  const bump = useMemo(() => (kind === 'gold' || kind === 'silver' ? mliBump() : null), [kind]);
  const solar = useMemo(() => (kind === 'solar' ? solarTexture() : null), [kind]);
  const panel = useMemo(() => (kind === 'white' ? panelTexture() : null), [kind]);
  const h = v.health[id] ?? 100;
  const hc = useMemo(() => new THREE.Color(healthHex(h)), [h]);
  const isSel = v.selected === id;
  const isHov = v.hovered === id;
  const heat = v.mode === 'heat' || v.mode === 'exploded';
  const xray = v.mode === 'xray';
  const shell = id === 'bus';

  const base: Record<MatKind, { color: string; metalness: number; roughness: number }> = {
    gold: { color: '#d9a92e', metalness: 1, roughness: 0.32 },
    silver: { color: '#c8ccd4', metalness: 1, roughness: 0.28 },
    white: { color: '#e4e8ee', metalness: 0.1, roughness: 0.6 },
    solar: { color: '#ffffff', metalness: 0.6, roughness: 0.25 },
    dark: { color: '#2a2f3a', metalness: 0.6, roughness: 0.5 },
    black: { color: '#0f1218', metalness: 0.4, roughness: 0.6 },
    internal: { color: '#7d8798', metalness: 0.7, roughness: 0.4 },
  };
  const b = base[kind];

  useFrame(({ clock }) => {
    const m = ref.current;
    if (!m) return;
    const pulse = 0.5 + 0.5 * Math.sin(clock.elapsedTime * 5);
    let ei = 0;
    if (heat) ei = h < 60 ? 0.9 + pulse * 1.6 : h < 80 ? 0.55 : 0.06;
    if (isHov) ei = Math.max(ei, 0.9);
    if (isSel) ei = Math.max(ei, 1.2 + pulse * 0.8);
    if (!heat && id === v.failing && v.mode === 'real') ei = Math.max(ei, 0.35 + pulse * 0.9);
    m.emissiveIntensity = ei;
  });

  const color = heat ? new THREE.Color(b.color).lerp(hc, h < 60 ? 0.85 : h < 80 ? 0.65 : 0.3) : new THREE.Color(b.color);
  const emissive = heat || isSel || (!heat && id === v.failing) ? hc : isHov ? new THREE.Color('#4cc9ff') : new THREE.Color('#000000');
  const transparent = xray && shell ? true : xray && !internal;
  const opacity = xray ? (shell ? 0.08 : internal ? 1 : 0.35) : 1;

  return (
    <meshStandardMaterial
      ref={ref}
      color={color}
      metalness={b.metalness}
      roughness={b.roughness}
      bumpMap={bump ?? undefined}
      bumpScale={bump ? 0.6 : 0}
      map={solar ?? panel ?? undefined}
      emissive={emissive}
      emissiveIntensity={0}
      transparent={transparent}
      opacity={opacity}
      depthWrite={!transparent}
      side={kind === 'solar' ? THREE.DoubleSide : THREE.FrontSide}
      wireframe={xray && shell}
      toneMapped={!(heat || isSel)}
    />
  );
}

function Part({ id, children, explode = [0, 0, 0], internal = false, position = [0, 0, 0], rotation = [0, 0, 0] }: { id: string; children: ReactNode; explode?: [number, number, number]; internal?: boolean; position?: [number, number, number]; rotation?: [number, number, number] }) {
  const v = useView();
  const g = useRef<THREE.Group>(null);
  const base = useMemo(() => new THREE.Vector3(...position), [position]);
  const off = useMemo(() => new THREE.Vector3(...explode), [explode]);
  const showInternal = !internal || v.mode === 'xray' || v.mode === 'exploded';
  useFrame(() => {
    if (!g.current) return;
    const k = v.mode === 'exploded' ? 1 : 0;
    const target = base.clone().addScaledVector(off, k);
    g.current.position.lerp(target, 0.08);
  });
  return (
    <PartCtx.Provider value={id}>
      <group
        ref={g}
        position={position}
        rotation={rotation}
        visible={showInternal}
        onPointerOver={(e) => {
          e.stopPropagation();
          v.onHover(id, e);
          document.body.style.cursor = 'pointer';
        }}
        onPointerOut={(e) => {
          e.stopPropagation();
          v.onHover(null);
          document.body.style.cursor = 'default';
        }}
        onClick={(e) => {
          e.stopPropagation();
          v.onSelect(id);
        }}
      >
        {children}
      </group>
    </PartCtx.Provider>
  );
}

function Dish({ r = 0.32, depth = 0.12 }: { r?: number; depth?: number }) {
  const geo = useMemo(() => {
    const pts: THREE.Vector2[] = [];
    for (let i = 0; i <= 16; i++) {
      const x = (i / 16) * r;
      pts.push(new THREE.Vector2(x, (x * x * depth) / (r * r)));
    }
    return new THREE.LatheGeometry(pts, 40);
  }, [r, depth]);
  return (
    <group>
      <mesh geometry={geo}>
        <PartMat kind="white" />
      </mesh>
      <mesh position={[0, depth + 0.12, 0]}>
        <cylinderGeometry args={[0.018, 0.018, 0.28, 8]} />
        <PartMat kind="silver" />
      </mesh>
      <mesh position={[0, depth + 0.27, 0]}>
        <coneGeometry args={[0.05, 0.08, 12]} />
        <PartMat kind="dark" />
      </mesh>
    </group>
  );
}

function SolarWing({ side }: { side: 1 | -1 }) {
  const wing = useRef<THREE.Group>(null);
  useFrame(({ clock }) => {
    if (wing.current) wing.current.rotation.z = Math.sin(clock.elapsedTime * 0.12) * 0.5;
  });
  return (
    <group ref={wing}>
      <mesh position={[0, 0, side * 0.45]}>
        <cylinderGeometry args={[0.035, 0.035, 0.9, 10]} />
        <PartMat kind="silver" />
      </mesh>
      {[0, 1].map((k) => (
        <mesh key={k} position={[0, 0, side * (1.65 + k * 1.75)]}>
          <boxGeometry args={[1.5, 0.035, 1.7]} />
          <PartMat kind="solar" />
        </mesh>
      ))}
    </group>
  );
}

const BEAM_POS = (() => {
  const out: [number, number][] = [];
  const s = 0.2;
  for (let q = -4; q <= 4; q++) {
    for (let r = -4; r <= 4; r++) {
      const x = s * 1.5 * q;
      const z = s * Math.sqrt(3) * (r + q / 2);
      if (Math.abs(x) < 1.35 && Math.abs(z) < 1.0) out.push([x, z]);
    }
  }
  return out
    .sort((a, b) => Math.hypot(a[0], a[1]) - Math.hypot(b[0], b[1]))
    .slice(0, 48);
})();

function BeamArray() {
  const v = useView();
  const ref = useRef<THREE.InstancedMesh>(null);
  const tmp = useMemo(() => new THREE.Object3D(), []);
  const col = useMemo(() => new THREE.Color(), []);
  const hover = useRef<number | null>(null);
  useFrame(({ clock }) => {
    const m = ref.current;
    if (!m) return;
    const t = clock.elapsedTime;
    BEAM_POS.forEach(([x, z], i) => {
      tmp.position.set(x, -0.071, z);
      tmp.rotation.set(Math.PI / 2, 0, 0);
      tmp.scale.setScalar(hover.current === i ? 1.25 : 1);
      tmp.updateMatrix();
      m.setMatrixAt(i, tmp.matrix);
      const load = 0.5 + 0.5 * Math.sin(t * 0.7 + i * 1.7);
      if (v.beamIssue === i) col.set('#ff4d6a').multiplyScalar(1.2 + Math.sin(t * 6) * 0.8 + 0.8);
      else col.set(load > 0.8 ? '#ffd36b' : '#4cc9ff').multiplyScalar(0.6 + load * 1.8);
      m.setColorAt(i, col);
    });
    m.instanceMatrix.needsUpdate = true;
    if (m.instanceColor) m.instanceColor.needsUpdate = true;
  });
  return (
    <instancedMesh
      ref={ref}
      args={[undefined, undefined, 48]}
      onPointerMove={(e) => {
        e.stopPropagation();
        if (e.instanceId === undefined) return;
        hover.current = e.instanceId;
        v.onBeamHover(e.instanceId);
      }}
      onPointerOut={() => {
        hover.current = null;
        v.onBeamHover(null);
      }}
      onClick={(e) => {
        e.stopPropagation();
        v.onSelect('mma');
      }}
    >
      <circleGeometry args={[0.085, 6]} />
      <meshBasicMaterial toneMapped={false} side={THREE.DoubleSide} />
    </instancedMesh>
  );
}

/** Procedural StratoSignal NEXT spacecraft with named, clickable parts. Dimensions in meters (approximate). */
export function StratoSignalNextModel({ view }: { view: TwinView }) {
  return (
    <ViewCtx.Provider value={view}>
      <group rotation={[0, 0, 0]}>
        {/* Bus */}
        <Part id="bus">
          <RoundedBox args={[3.1, 1.5, 2.2]} radius={0.06} smoothness={3}>
            <PartMat kind="gold" />
          </RoundedBox>
          <mesh position={[0, 0.76, 0]}>
            <boxGeometry args={[2.9, 0.02, 2.0]} />
            <PartMat kind="silver" />
          </mesh>
        </Part>

        {/* Main Mission Antenna (nadir) */}
        <Part id="mma" position={[0, -0.86, 0]} explode={[0, -1.4, 0]}>
          <mesh>
            <boxGeometry args={[3.0, 0.12, 2.15]} />
            <PartMat kind="white" />
          </mesh>
          <BeamArray />
        </Part>

        {/* Hosted payload: AeroTrace ADS-B */}
        <Part id="adsb" position={[1.35, -1.02, 0.75]} explode={[1.2, -1.4, 0.9]}>
          <mesh>
            <boxGeometry args={[0.45, 0.22, 0.45]} />
            <PartMat kind="silver" />
          </mesh>
          <mesh position={[0, -0.13, 0]}>
            <cylinderGeometry args={[0.18, 0.18, 0.03, 24]} />
            <PartMat kind="black" />
          </mesh>
        </Part>

        {/* Solar arrays */}
        <Part id="saL" position={[0, 0.25, -1.1]} explode={[0, 0.6, -1.4]}>
          <SolarWing side={-1} />
        </Part>
        <Part id="saR" position={[0, 0.25, 1.1]} explode={[0, 0.6, 1.4]}>
          <SolarWing side={1} />
        </Part>
        <Part id="sada" position={[0, 0.25, 0]} explode={[0, 1.6, 0]}>
          {[-1, 1].map((s) => (
            <mesh key={s} position={[0, 0, s * 1.13]} rotation={[Math.PI / 2, 0, 0]}>
              <cylinderGeometry args={[0.12, 0.12, 0.12, 16]} />
              <PartMat kind="dark" />
            </mesh>
          ))}
        </Part>

        {/* Feeder link antennas (steerable Ka-band) */}
        <Part id="feeder1" position={[1.15, 0.78, -0.55]} explode={[0.9, 1.4, -0.6]}>
          <mesh position={[0, 0.12, 0]}>
            <cylinderGeometry args={[0.05, 0.07, 0.24, 10]} />
            <PartMat kind="silver" />
          </mesh>
          <group position={[0, 0.26, 0]} rotation={[0.5, 0, 0.35]}>
            <Dish />
          </group>
        </Part>
        <Part id="feeder2" position={[-1.15, 0.78, 0.55]} explode={[-0.9, 1.4, 0.6]}>
          <mesh position={[0, 0.12, 0]}>
            <cylinderGeometry args={[0.05, 0.07, 0.24, 10]} />
            <PartMat kind="silver" />
          </mesh>
          <group position={[0, 0.26, 0]} rotation={[-0.4, 0, -0.3]}>
            <Dish />
          </group>
        </Part>

        {/* Crosslinks */}
        <Part id="xlFwd" position={[1.62, 0.2, 0]} explode={[1.2, 0, 0]}>
          <mesh rotation={[0, 0, -Math.PI / 2]}>
            <coneGeometry args={[0.22, 0.38, 4, 1, true]} />
            <PartMat kind="silver" />
          </mesh>
        </Part>
        <Part id="xlAft" position={[-1.62, 0.2, 0]} explode={[-1.2, 0, 0]}>
          <mesh rotation={[0, 0, Math.PI / 2]}>
            <coneGeometry args={[0.22, 0.38, 4, 1, true]} />
            <PartMat kind="silver" />
          </mesh>
        </Part>
        <Part id="xlPort" position={[0.25, 0.78, -0.75]} explode={[0, 1.2, -0.9]}>
          <group position={[0, 0.18, 0]} rotation={[-0.9, 0, 0]} scale={0.6}>
            <Dish />
          </group>
          <mesh position={[0, 0.08, 0]}>
            <cylinderGeometry args={[0.04, 0.05, 0.16, 8]} />
            <PartMat kind="silver" />
          </mesh>
        </Part>
        <Part id="xlStbd" position={[-0.25, 0.78, 0.75]} explode={[0, 1.2, 0.9]}>
          <group position={[0, 0.18, 0]} rotation={[0.9, 0, 0]} scale={0.6}>
            <Dish />
          </group>
          <mesh position={[0, 0.08, 0]}>
            <cylinderGeometry args={[0.04, 0.05, 0.16, 8]} />
            <PartMat kind="silver" />
          </mesh>
        </Part>

        {/* TT&C */}
        <Part id="ttc" position={[-0.6, 0.78, -0.2]} explode={[-0.4, 1.0, -0.2]}>
          {[0, 1].map((k) => (
            <mesh key={k} position={[k * 0.35, 0.2, 0]}>
              <cylinderGeometry args={[0.012, 0.012, 0.4, 6]} />
              <PartMat kind="white" />
            </mesh>
          ))}
        </Part>

        {/* Star trackers */}
        <Part id="st1" position={[0.75, 0.82, 0.55]} explode={[0.5, 1.0, 0.6]}>
          <group rotation={[0.6, 0, -0.5]}>
            <mesh>
              <cylinderGeometry args={[0.08, 0.08, 0.14, 16]} />
              <PartMat kind="black" />
            </mesh>
            <mesh position={[0, 0.14, 0]}>
              <cylinderGeometry args={[0.14, 0.09, 0.14, 16, 1, true]} />
              <PartMat kind="dark" />
            </mesh>
          </group>
        </Part>
        <Part id="st2" position={[-0.9, 0.82, -0.6]} explode={[-0.5, 1.0, -0.6]}>
          <group rotation={[-0.6, 0, 0.5]}>
            <mesh>
              <cylinderGeometry args={[0.08, 0.08, 0.14, 16]} />
              <PartMat kind="black" />
            </mesh>
            <mesh position={[0, 0.14, 0]}>
              <cylinderGeometry args={[0.14, 0.09, 0.14, 16, 1, true]} />
              <PartMat kind="dark" />
            </mesh>
          </group>
        </Part>

        {/* Propulsion: tank + thrusters */}
        <Part id="prop" position={[-1.0, -0.15, 0]} explode={[-2.0, -0.4, 0]}>
          <mesh>
            <sphereGeometry args={[0.38, 24, 16]} />
            <PartMat kind="internal" internal />
          </mesh>
          {[
            [-0.62, -0.5, 0.95],
            [-0.62, -0.5, -0.95],
            [-0.62, 0.5, 0.95],
            [-0.62, 0.5, -0.95],
          ].map((p, i) => (
            <mesh key={i} position={p as [number, number, number]} rotation={[0, 0, Math.PI / 2]}>
              <coneGeometry args={[0.06, 0.14, 12, 1, true]} />
              <PartMat kind="dark" />
            </mesh>
          ))}
        </Part>

        {/* Internal: battery, processor, reaction wheels */}
        <Part id="battery" position={[0.6, -0.2, -0.45]} explode={[0.8, 0, -2.4]} internal>
          <mesh>
            <boxGeometry args={[0.9, 0.5, 0.55]} />
            <PartMat kind="internal" internal />
          </mesh>
          {[0, 1, 2, 3, 4].map((k) => (
            <mesh key={k} position={[-0.36 + k * 0.18, 0.27, 0]}>
              <boxGeometry args={[0.12, 0.04, 0.5]} />
              <PartMat kind="dark" internal />
            </mesh>
          ))}
        </Part>
        <Part id="obc" position={[0.6, -0.2, 0.5]} explode={[0.8, 0, 2.4]} internal>
          <mesh>
            <boxGeometry args={[0.8, 0.45, 0.5]} />
            <PartMat kind="internal" internal />
          </mesh>
        </Part>
        {(['rw1', 'rw2', 'rw3', 'rw4'] as const).map((id, k) => {
          const ang = (k / 4) * Math.PI * 2 + Math.PI / 4;
          const px = -0.15 + Math.cos(ang) * 0.32;
          const pz = Math.sin(ang) * 0.32;
          return (
            <Part key={id} id={id} position={[px, 0.25, pz]} explode={[Math.cos(ang) * 1.6, 2.2 + k * 0.05, Math.sin(ang) * 1.6]} internal>
              <group rotation={[Math.PI / 2, 0, ang]}>
                <mesh>
                  <cylinderGeometry args={[0.16, 0.16, 0.08, 28]} />
                  <PartMat kind="internal" internal />
                </mesh>
                <mesh>
                  <torusGeometry args={[0.16, 0.02, 8, 28]} />
                  <PartMat kind="dark" internal />
                </mesh>
              </group>
            </Part>
          );
        })}
      </group>
    </ViewCtx.Provider>
  );
}
