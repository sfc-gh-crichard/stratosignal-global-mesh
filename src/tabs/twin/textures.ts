import * as THREE from 'three';

let cache: { mli?: THREE.Texture; solar?: THREE.Texture; panel?: THREE.Texture } = {};

function canvas(w: number, h: number) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')!] as const;
}

/** Crinkled multi-layer insulation bump texture. */
export function mliBump() {
  if (cache.mli) return cache.mli;
  const [c, g] = canvas(512, 512);
  g.fillStyle = '#808080';
  g.fillRect(0, 0, 512, 512);
  let seed = 7;
  const r = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 900; i++) {
    const x = r() * 512;
    const y = r() * 512;
    const len = 20 + r() * 90;
    const a = r() * Math.PI;
    g.strokeStyle = r() > 0.5 ? 'rgba(255,255,255,0.35)' : 'rgba(0,0,0,0.35)';
    g.lineWidth = 1 + r() * 3;
    g.beginPath();
    g.moveTo(x, y);
    g.quadraticCurveTo(x + Math.cos(a) * len * 0.5 + (r() - 0.5) * 30, y + Math.sin(a) * len * 0.5 + (r() - 0.5) * 30, x + Math.cos(a) * len, y + Math.sin(a) * len);
    g.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  cache.mli = t;
  return t;
}

/** Solar cell grid texture. */
export function solarTexture() {
  if (cache.solar) return cache.solar;
  const [c, g] = canvas(512, 384);
  const grad = g.createLinearGradient(0, 0, 512, 384);
  grad.addColorStop(0, '#0d2257');
  grad.addColorStop(0.5, '#122f72');
  grad.addColorStop(1, '#0a1a45');
  g.fillStyle = grad;
  g.fillRect(0, 0, 512, 384);
  const cols = 16;
  const rows = 12;
  for (let i = 0; i < cols; i++) {
    for (let j = 0; j < rows; j++) {
      const x = (i * 512) / cols;
      const y = (j * 384) / rows;
      g.fillStyle = `rgba(${40 + ((i * 7 + j * 3) % 20)}, ${70 + ((i + j) % 15)}, 160, 0.35)`;
      g.fillRect(x + 2, y + 2, 512 / cols - 4, 384 / rows - 4);
      g.strokeStyle = 'rgba(140,170,230,0.35)';
      g.lineWidth = 1;
      g.beginPath();
      g.moveTo(x + 512 / cols / 2, y + 3);
      g.lineTo(x + 512 / cols / 2, y + 384 / rows - 3);
      g.stroke();
    }
  }
  g.strokeStyle = 'rgba(200,210,230,0.8)';
  g.lineWidth = 6;
  g.strokeRect(0, 0, 512, 384);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  cache.solar = t;
  return t;
}

/** Phased array panel texture (white with fine grid). */
export function panelTexture() {
  if (cache.panel) return cache.panel;
  const [c, g] = canvas(256, 256);
  g.fillStyle = '#d9dee6';
  g.fillRect(0, 0, 256, 256);
  g.strokeStyle = 'rgba(80,90,110,0.25)';
  for (let i = 0; i <= 256; i += 16) {
    g.beginPath();
    g.moveTo(i, 0);
    g.lineTo(i, 256);
    g.moveTo(0, i);
    g.lineTo(256, i);
    g.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  cache.panel = t;
  return t;
}

export function resetTextureCache() {
  cache = {};
}
