import { createContext, useContext, useEffect, useMemo, useRef, type ReactNode, type RefObject } from 'react';
import { Canvas, useFrame, useLoader, useThree, type ThreeEvent } from '@react-three/fiber';
import { OrbitControls, Stars } from '@react-three/drei';
import { EffectComposer, Bloom, Vignette } from '@react-three/postprocessing';
import * as THREE from 'three';
import gsap from 'gsap';
import { gmstAt, simClock, sunDirection } from '@/engines/orbits';
import { latLonToVec3, vec3ToLatLon } from '@/lib/geo';

const EarthCtx = createContext<RefObject<THREE.Group | null> | null>(null);
export const useEarthGroup = () => useContext(EarthCtx);

export const sunDirShared = new THREE.Vector3(1, 0.2, 0.3).normalize();

/** Advances the shared simulation clock every frame. */
export function ClockDriver() {
  useFrame((_, dt) => {
    if (!simClock.paused) simClock.t += Math.min(dt, 0.1) * 1000 * simClock.speed;
  });
  return null;
}

/** Pushes the camera back on narrow viewports so the whole globe stays framed; optional horizontal shift of the scene. */
function AutoFrame({ shift = 0 }: { shift?: number }) {
  const { camera, size } = useThree();
  useEffect(() => {
    const aspect = size.width / Math.max(1, size.height);
    if (aspect < 1.25) {
      const k = 1.25 / Math.max(0.45, aspect);
      camera.position.multiplyScalar(k);
      camera.updateProjectionMatrix();
    }
    // only on mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    const pc = camera as THREE.PerspectiveCamera;
    if (!shift) {
      if (pc.view?.enabled) {
        pc.clearViewOffset();
        pc.updateProjectionMatrix();
      }
      return;
    }
    pc.setViewOffset(size.width, size.height, -shift * size.width, 0, size.width, size.height);
    pc.updateProjectionMatrix();
  }, [camera, size.width, size.height, shift]);
  return null;
}

export function SpaceCanvas({
  children,
  camera = [0.6, 1.1, 3.6],
  fov = 38,
  bloom = 1.05,
  controls = true,
  minDistance = 1.35,
  maxDistance = 9,
  autoRotate = false,
  onPointerMissed,
  stars = true,
  shift = 0,
}: {
  children: ReactNode;
  camera?: [number, number, number];
  fov?: number;
  bloom?: number;
  controls?: boolean;
  minDistance?: number;
  maxDistance?: number;
  autoRotate?: boolean;
  onPointerMissed?: () => void;
  stars?: boolean;
  shift?: number;
}) {
  return (
    <Canvas
      dpr={[1, 1.75]}
      camera={{ position: camera, fov, near: 0.01, far: 2000 }}
      gl={{ antialias: true, powerPreference: 'high-performance' }}
      onPointerMissed={onPointerMissed}
      onCreated={({ gl }) => {
        gl.setClearColor('#02050c');
      }}
    >
      <ClockDriver />
      <AutoFrame shift={shift} />
      {stars && <Stars radius={400} depth={80} count={7000} factor={5} saturation={0} fade speed={0.4} />}
      <ambientLight intensity={0.25} />
      {children}
      {controls && <OrbitControls makeDefault enablePan={false} enableDamping dampingFactor={0.06} rotateSpeed={0.55} zoomSpeed={0.7} minDistance={minDistance} maxDistance={maxDistance} autoRotate={autoRotate} autoRotateSpeed={0.25} />}
      <EffectComposer multisampling={0}>
        <Bloom mipmapBlur luminanceThreshold={0.85} luminanceSmoothing={0.2} intensity={bloom} radius={0.75} />
        <Vignette eskil={false} offset={0.2} darkness={0.75} />
      </EffectComposer>
    </Canvas>
  );
}

const earthVert = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vNormalW;
  varying vec3 vPosW;
  void main() {
    vUv = uv;
    vNormalW = normalize(mat3(modelMatrix) * normal);
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vPosW = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const earthFrag = /* glsl */ `
  uniform sampler2D dayMap;
  uniform sampler2D nightMap;
  uniform sampler2D waterMap;
  uniform vec3 sunDir;
  uniform float dayStrength;
  uniform float nightStrength;
  uniform float tint;
  varying vec2 vUv;
  varying vec3 vNormalW;
  varying vec3 vPosW;
  void main() {
    vec3 n = normalize(vNormalW);
    float d = dot(n, sunDir);
    float dayMix = smoothstep(-0.18, 0.22, d);
    vec3 day = texture2D(dayMap, vUv).rgb;
    day = pow(day, vec3(1.15)) * dayStrength;
    day = mix(day, day * vec3(0.55, 0.75, 1.15), tint);
    vec3 night = texture2D(nightMap, vUv).rgb;
    night = pow(night, vec3(1.7)) * vec3(1.0, 0.78, 0.5) * nightStrength;
    float water = texture2D(waterMap, vUv).r;
    vec3 viewDir = normalize(cameraPosition - vPosW);
    vec3 h = normalize(sunDir + viewDir);
    float spec = pow(max(dot(n, h), 0.0), 140.0) * water;
    float fres = pow(1.0 - max(dot(viewDir, n), 0.0), 3.0);
    vec3 col = mix(night + vec3(0.004, 0.01, 0.025), day * (0.18 + 0.95 * max(d, 0.0)), dayMix);
    col += spec * vec3(0.7, 0.85, 1.0) * dayMix * 0.32;
    col += fres * vec3(0.2, 0.5, 1.0) * (0.25 + 0.75 * dayMix) * 0.9;
    gl_FragColor = vec4(col, 1.0);
  }
`;

const atmoVert = /* glsl */ `
  varying vec3 vNormalV;
  varying vec3 vNormalW;
  void main() {
    vNormalV = normalize(normalMatrix * normal);
    vNormalW = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;
const atmoFrag = /* glsl */ `
  uniform vec3 color;
  uniform vec3 sunDir;
  uniform float strength;
  varying vec3 vNormalV;
  varying vec3 vNormalW;
  void main() {
    float i = pow(max(0.0, 0.66 - dot(vNormalV, vec3(0.0, 0.0, 1.0))), 3.6);
    float lit = 0.35 + 0.65 * smoothstep(-0.4, 0.5, dot(normalize(vNormalW), sunDir));
    gl_FragColor = vec4(color * i * strength * lit, i);
  }
`;

/** Photoreal Earth with day/night terminator, city lights, ocean glint and atmosphere. Children are placed in the rotating Earth frame. */
export function Earth({
  children,
  dayStrength = 1.0,
  nightStrength = 2.4,
  tint = 0.25,
  realSun = true,
  rotate = true,
  clouds = true,
  onEarthClick,
  onEarthMove,
}: {
  children?: ReactNode;
  dayStrength?: number;
  nightStrength?: number;
  tint?: number;
  realSun?: boolean;
  rotate?: boolean;
  clouds?: boolean;
  onEarthClick?: (lat: number, lon: number, e: ThreeEvent<MouseEvent>) => void;
  onEarthMove?: (lat: number, lon: number) => void;
}) {
  const group = useRef<THREE.Group>(null);
  const cloudRef = useRef<THREE.Mesh>(null);
  const [day, night, water, cloudTex] = useLoader(THREE.TextureLoader, ['/textures/earth-blue-marble.jpg', '/textures/earth-night.jpg', '/textures/earth-water.png', '/textures/clouds.png']);
  useMemo(() => {
    day.colorSpace = THREE.SRGBColorSpace;
    night.colorSpace = THREE.SRGBColorSpace;
    for (const t of [day, night, water, cloudTex]) t.anisotropy = 8;
  }, [day, night, water, cloudTex]);
  const uniforms = useMemo(
    () => ({
      dayMap: { value: day },
      nightMap: { value: night },
      waterMap: { value: water },
      sunDir: { value: new THREE.Vector3(1, 0, 0) },
      dayStrength: { value: dayStrength },
      nightStrength: { value: nightStrength },
      tint: { value: tint },
    }),
    [day, night, water, dayStrength, nightStrength, tint],
  );
  const atmoUniforms = useMemo(() => ({ color: { value: new THREE.Color('#3aa8ff') }, sunDir: { value: new THREE.Vector3(1, 0, 0) }, strength: { value: 1.15 } }), []);

  useFrame((_, dt) => {
    if (realSun) sunDirection(simClock.t, sunDirShared);
    uniforms.sunDir.value.copy(sunDirShared);
    atmoUniforms.sunDir.value.copy(sunDirShared);
    if (group.current && rotate) group.current.rotation.y = gmstAt(simClock.t);
    if (cloudRef.current) cloudRef.current.rotation.y += dt * 0.004;
  });

  const toLatLon = (e: ThreeEvent<PointerEvent | MouseEvent>) => {
    if (!group.current) return null;
    const local = group.current.worldToLocal(e.point.clone());
    return vec3ToLatLon(local);
  };

  return (
    <EarthCtx.Provider value={group}>
      <group ref={group}>
        <mesh
          onClick={(e) => {
            if (!onEarthClick) return;
            e.stopPropagation();
            const ll = toLatLon(e);
            if (ll) onEarthClick(ll.lat, ll.lon, e);
          }}
          onPointerMove={(e) => {
            if (!onEarthMove) return;
            const ll = toLatLon(e);
            if (ll) onEarthMove(ll.lat, ll.lon);
          }}
        >
          <sphereGeometry args={[1, 128, 96]} />
          <shaderMaterial vertexShader={earthVert} fragmentShader={earthFrag} uniforms={uniforms} />
        </mesh>
        {clouds && (
          <mesh ref={cloudRef} scale={1.006} raycast={() => null}>
            <sphereGeometry args={[1, 96, 72]} />
            <meshLambertMaterial map={cloudTex} transparent opacity={0.16} depthWrite={false} color="#cfe6ff" />
          </mesh>
        )}
        {children}
      </group>
      <mesh scale={1.1} raycast={() => null}>
        <sphereGeometry args={[1, 96, 64]} />
        <shaderMaterial vertexShader={atmoVert} fragmentShader={atmoFrag} uniforms={atmoUniforms} side={THREE.BackSide} blending={THREE.AdditiveBlending} transparent depthWrite={false} />
      </mesh>
      <SunLight />
    </EarthCtx.Provider>
  );
}

function SunLight() {
  const ref = useRef<THREE.DirectionalLight>(null);
  useFrame(() => {
    if (ref.current) ref.current.position.copy(sunDirShared).multiplyScalar(10);
  });
  return <directionalLight ref={ref} intensity={1.6} color="#fff6e8" />;
}

/** A marker in the Earth's rotating frame. */
export function GeoMarker({
  lat,
  lon,
  color = '#4cc9ff',
  size = 0.012,
  height = 0.035,
  pulse = true,
  onClick,
  onHover,
}: {
  lat: number;
  lon: number;
  color?: string;
  size?: number;
  height?: number;
  pulse?: boolean;
  onClick?: () => void;
  onHover?: (on: boolean) => void;
}) {
  const ring = useRef<THREE.Mesh>(null);
  const { pos, quat } = useMemo(() => {
    const p = latLonToVec3(lat, lon, 1);
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), p.clone().normalize());
    return { pos: p, quat: q };
  }, [lat, lon]);
  const col = useMemo(() => new THREE.Color(color).multiplyScalar(2.2), [color]);
  useFrame(({ clock }) => {
    if (!ring.current || !pulse) return;
    const t = (clock.elapsedTime * 0.7) % 1;
    ring.current.scale.setScalar(1 + t * 3.5);
    (ring.current.material as THREE.MeshBasicMaterial).opacity = 0.8 * (1 - t);
  });
  return (
    <group position={pos} quaternion={quat}>
      <mesh
        position={[0, height / 2, 0]}
        onClick={(e) => {
          if (!onClick) return;
          e.stopPropagation();
          onClick();
        }}
        onPointerOver={(e) => {
          e.stopPropagation();
          onHover?.(true);
          document.body.style.cursor = onClick ? 'pointer' : 'default';
        }}
        onPointerOut={() => {
          onHover?.(false);
          document.body.style.cursor = 'default';
        }}
      >
        <cylinderGeometry args={[size * 0.25, size * 0.6, height, 8]} />
        <meshBasicMaterial color={col} toneMapped={false} />
      </mesh>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.002, 0]} raycast={() => null}>
        <ringGeometry args={[size * 0.9, size * 1.3, 40]} />
        <meshBasicMaterial color={col} toneMapped={false} transparent opacity={0.9} side={THREE.DoubleSide} depthWrite={false} />
      </mesh>
      {pulse && (
        <mesh ref={ring} rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.003, 0]} raycast={() => null}>
          <ringGeometry args={[size * 0.9, size * 1.15, 40]} />
          <meshBasicMaterial color={col} toneMapped={false} transparent opacity={0.6} side={THREE.DoubleSide} depthWrite={false} />
        </mesh>
      )}
    </group>
  );
}

/** Smoothly fly the default camera to look at a point from a given distance. */
export function useFlyTo() {
  const { camera, controls } = useThree();
  return (dir: THREE.Vector3, dist = 2.6, duration = 1.8) => {
    const target = dir.clone().normalize().multiplyScalar(dist);
    gsap.to(camera.position, {
      x: target.x,
      y: target.y,
      z: target.z,
      duration,
      ease: 'power3.inOut',
      onUpdate: () => {
        camera.lookAt(0, 0, 0);
        (controls as unknown as { update?: () => void })?.update?.();
      },
    });
  };
}
