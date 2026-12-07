import { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import type { SatRec } from 'satellite.js';
import { gmstAt, newState, propagateInto, simClock, type SatState } from '@/engines/orbits';

export interface CloudObject {
  rec: SatRec;
  name: string;
  norad: number;
  color: string;
  group: string;
}

const vert = /* glsl */ `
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
const frag = /* glsl */ `
  varying vec3 vColor;
  void main() {
    float d = length(gl_PointCoord - 0.5);
    float a = pow(smoothstep(0.5, 0.0, d), 1.8);
    gl_FragColor = vec4(vColor * a, a);
  }
`;

const tmp = new THREE.Object3D();
const tmpC = new THREE.Color();

/** Many small objects propagated with SGP4 every frame, drawn as glowing points with hover/click picking. */
export function ObjectCloud({
  objects,
  size = 0.045,
  highlight,
  onHover,
  onSelect,
  statesRef,
  visible = true,
}: {
  objects: CloudObject[];
  size?: number;
  highlight?: Set<number>;
  onHover?: (o: CloudObject | null) => void;
  onSelect?: (o: CloudObject) => void;
  statesRef?: React.MutableRefObject<SatState[] | null>;
  visible?: boolean;
}) {
  const n = objects.length;
  const states = useMemo(() => objects.map(() => newState()), [objects]);
  const hit = useRef<THREE.InstancedMesh>(null);
  const hovered = useRef<number | null>(null);
  const geo = useMemo(() => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3), 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('size', new THREE.BufferAttribute(new Float32Array(n), 1).setUsage(THREE.DynamicDrawUsage));
    return g;
  }, [n]);
  const mat = useMemo(() => new THREE.ShaderMaterial({ vertexShader: vert, fragmentShader: frag, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }), []);
  const colors = useMemo(() => objects.map((o) => new THREE.Color(o.color)), [objects]);

  useFrame(({ clock }) => {
    if (!visible) return;
    const date = new Date(simClock.t);
    const gmst = gmstAt(simClock.t);
    const pos = geo.attributes.position as THREE.BufferAttribute;
    const col = geo.attributes.color as THREE.BufferAttribute;
    const siz = geo.attributes.size as THREE.BufferAttribute;
    const et = clock.elapsedTime;
    for (let i = 0; i < n; i++) {
      const st = propagateInto(objects[i].rec, date, gmst, states[i]);
      const hi = highlight?.has(objects[i].norad);
      const hov = hovered.current === i;
      if (st.ok) pos.setXYZ(i, st.pos.x, st.pos.y, st.pos.z);
      tmpC.copy(colors[i]).multiplyScalar(hi || hov ? 2.4 : 1.1);
      col.setXYZ(i, tmpC.r, tmpC.g, tmpC.b);
      siz.setX(i, st.ok ? (hi ? size * (2.6 + 0.6 * Math.sin(et * 6)) : hov ? size * 2.2 : size) : 0);
      tmp.position.copy(st.pos);
      tmp.scale.setScalar(st.ok ? 1 : 0);
      tmp.updateMatrix();
      hit.current?.setMatrixAt(i, tmp.matrix);
    }
    pos.needsUpdate = true;
    col.needsUpdate = true;
    siz.needsUpdate = true;
    if (hit.current) {
      hit.current.instanceMatrix.needsUpdate = true;
      hit.current.computeBoundingSphere();
    }
    if (statesRef) statesRef.current = states;
  });

  if (!visible) return null;
  return (
    <group>
      <points geometry={geo} material={mat} raycast={() => null} frustumCulled={false} />
      <instancedMesh
        ref={hit}
        args={[undefined, undefined, n]}
        onPointerMove={(e) => {
          e.stopPropagation();
          if (e.instanceId === undefined || hovered.current === e.instanceId) return;
          hovered.current = e.instanceId;
          document.body.style.cursor = 'pointer';
          onHover?.(objects[e.instanceId]);
        }}
        onPointerOut={() => {
          hovered.current = null;
          document.body.style.cursor = 'default';
          onHover?.(null);
        }}
        onClick={(e) => {
          e.stopPropagation();
          if (e.instanceId !== undefined) onSelect?.(objects[e.instanceId]);
        }}
      >
        <sphereGeometry args={[0.018, 6, 6]} />
        <meshBasicMaterial transparent opacity={0} depthWrite={false} />
      </instancedMesh>
    </group>
  );
}
