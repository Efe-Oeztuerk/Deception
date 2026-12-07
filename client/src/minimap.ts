// Dorfkarte (Taste M): Gebäude, Straßen, Wasser, eigene Position, Aufgaben und Reparaturstellen.

import { BUILDINGS, PIER, PLAZA, ROADS, WATER, WORLD_HALF, ZONES } from '../../shared/map';

export interface MapMarker { x: number; z: number; color: string; label?: string }

export class MiniMap {
  private canvas = document.getElementById('map-canvas') as HTMLCanvasElement;
  private root = document.getElementById('map')!;
  get open() { return !this.root.classList.contains('hidden'); }

  toggle(force?: boolean) {
    this.root.classList.toggle('hidden', force === undefined ? this.open : !force);
  }

  draw(self: { x: number; z: number; yaw: number }, markers: MapMarker[], disabled: boolean) {
    if (!this.open) return;
    const c = this.canvas;
    const size = Math.min(window.innerWidth, window.innerHeight) * 0.82;
    const dpr = Math.min(2, window.devicePixelRatio);
    if (c.width !== Math.round(size * dpr)) { c.width = Math.round(size * dpr); c.height = Math.round(size * dpr); }
    c.style.width = `${size}px`; c.style.height = `${size}px`;
    const ctx = c.getContext('2d')!;
    const W = c.width;
    const half = WORLD_HALF + 4;
    const s = W / (half * 2);
    const X = (x: number) => (x + half) * s;
    const Z = (z: number) => (z + half) * s;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#3f5a2e';
    ctx.fillRect(0, 0, W, W);
    if (disabled) {
      ctx.fillStyle = 'rgba(0,0,0,.7)';
      ctx.fillRect(0, 0, W, W);
      ctx.fillStyle = '#f08a86';
      ctx.font = `${20 * dpr}px sans-serif`;
      ctx.textAlign = 'center';
      ctx.fillText('Funkstille – Karte gestört', W / 2, W / 2);
      return;
    }
    const rect = (r: { x: number; z: number; w: number; d: number }, color: string) => {
      ctx.fillStyle = color;
      ctx.fillRect(X(r.x - r.w / 2), Z(r.z - r.d / 2), r.w * s, r.d * s);
    };
    for (const w of WATER) rect(w, '#35617d');
    rect({ x: -45, z: 69, w: 50, d: 6 }, '#35617d');
    for (const r of ROADS) rect(r, '#8c7656');
    rect(PLAZA, '#a69676');
    rect(PIER, '#6b4f33');
    for (const b of BUILDINGS) rect(b, b.kind === 'house' ? '#c9b48a' : '#8e8679');
    ctx.font = `${10 * dpr}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.fillStyle = '#1c1a17';
    for (const b of BUILDINGS) if (b.kind === 'house') ctx.fillText(String((b.houseId ?? 0) + 1), X(b.x), Z(b.z) + 4 * dpr);
    ctx.font = `bold ${12 * dpr}px sans-serif`;
    ctx.fillStyle = 'rgba(255,255,255,.85)';
    for (const z of ZONES) if (z.id !== 'market') ctx.fillText(z.name, X(z.x), Z(z.z) + (z.z < 0 ? 16 : -10) * dpr);
    for (const m of markers) {
      ctx.fillStyle = m.color;
      ctx.beginPath();
      ctx.arc(X(m.x), Z(m.z), 5 * dpr, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#000'; ctx.lineWidth = 1.5 * dpr; ctx.stroke();
      if (m.label) {
        ctx.font = `${10 * dpr}px sans-serif`;
        ctx.fillStyle = '#fff';
        ctx.fillText(m.label, X(m.x), Z(m.z) - 8 * dpr);
      }
    }
    // eigene Position als Pfeil
    ctx.save();
    ctx.translate(X(self.x), Z(self.z));
    ctx.rotate(-self.yaw);
    ctx.fillStyle = '#e0a24a';
    ctx.beginPath();
    ctx.moveTo(0, -9 * dpr); ctx.lineTo(6 * dpr, 7 * dpr); ctx.lineTo(0, 3 * dpr); ctx.lineTo(-6 * dpr, 7 * dpr);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = '#000'; ctx.lineWidth = 1.5 * dpr; ctx.stroke();
    ctx.restore();
  }
}
