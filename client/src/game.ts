// Spielwelt-Schleife: Rendering, eigene Bewegung (Prediction), andere Spieler (Interpolation).

import * as THREE from 'three';
import {
  EYE_HEIGHT, INPUT_RATE, PLAYER_RADIUS, SNEAK_SPEED, SPRINT_SPEED,
  STAMINA_MAX, STAMINA_REGEN_DELAY, WALK_SPEED, type AnimState,
} from '../../shared/constants';
import { resolveCollision, zoneAt } from '../../shared/map';
import type { CorrectionMsg, InputMsg, RosterEntry, SnapshotMsg } from '../../shared/protocol';
import { createAvatar, type Avatar } from './avatar';
import { Input } from './input';
import { buildWorld, type World } from './world';

interface Sample { t: number; x: number; z: number; yaw: number; pitch: number; anim: number }
interface Remote { avatar: Avatar; samples: Sample[]; lastX: number; lastZ: number; speed: number }

const INTERP_DELAY = 120; // ms

export interface GameCallbacks {
  sendInput(msg: InputMsg): void;
  onZone(name: string): void;
  onStamina(fraction: number): void;
}

export class Game {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly input: Input;
  private world: World;
  private sun: THREE.DirectionalLight;
  private hemi: THREE.HemisphereLight;
  private clock = new THREE.Clock();
  private remotes = new Map<string, Remote>();
  private selfId = '';
  private serverOffset: number | null = null; // serverZeit - lokaleZeit

  // eigener Zustand
  x = 0; z = 0; yaw = 0; pitch = 0;
  private stamina = STAMINA_MAX;
  private staminaCooldown = 0;
  private exhausted = false;
  private bobPhase = 0;
  private seq = 0;
  private lastSent = 0;
  private lastSentState = '';
  private anim: AnimState = 'idle';
  private lastZone = '';
  private night = 0; // 0 = Tag, 1 = Nacht
  private nightTarget = 0;
  bobEnabled = true;
  running = false;

  constructor(private container: HTMLElement, private cb: GameCallbacks) {
    const mobile = window.matchMedia('(pointer: coarse)').matches;
    this.renderer = new THREE.WebGLRenderer({ antialias: !mobile, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, mobile ? 1.5 : 2));
    this.renderer.setSize(container.clientWidth, container.clientHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    container.appendChild(this.renderer.domElement);

    this.camera = new THREE.PerspectiveCamera(80, container.clientWidth / container.clientHeight, 0.08, 400);
    this.camera.rotation.order = 'YXZ';

    this.scene.background = new THREE.Color(0x9cc7e8);
    this.scene.fog = new THREE.Fog(0x9cc7e8, 45, 160);

    this.hemi = new THREE.HemisphereLight(0xcfe3ff, 0x5a4a3a, 1.1);
    this.scene.add(this.hemi);
    this.sun = new THREE.DirectionalLight(0xfff1d6, 2.2);
    this.sun.position.set(40, 70, 25);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(mobile ? 1024 : 2048, mobile ? 1024 : 2048);
    const s = this.sun.shadow.camera;
    s.left = -85; s.right = 85; s.top = 85; s.bottom = -85; s.near = 1; s.far = 220;
    this.sun.shadow.bias = -0.0006;
    this.scene.add(this.sun, this.sun.target);

    this.world = buildWorld(this.scene);
    this.input = new Input(this.renderer.domElement);

    window.addEventListener('resize', () => this.resize());
  }

  start(selfId: string, spawn: { x: number; z: number; yaw: number }) {
    this.selfId = selfId;
    this.x = spawn.x; this.z = spawn.z; this.yaw = spawn.yaw; this.pitch = 0;
    this.serverOffset = null;
    if (!this.running) {
      this.running = true;
      this.clock.start();
      this.renderer.setAnimationLoop(() => this.frame());
    }
  }

  stop() {
    this.running = false;
    this.renderer.setAnimationLoop(null);
    for (const r of this.remotes.values()) { this.scene.remove(r.avatar.root); r.avatar.dispose(); }
    this.remotes.clear();
  }

  setFov(fov: number) { this.camera.fov = fov; this.camera.updateProjectionMatrix(); }
  setShadows(on: boolean) { this.sun.castShadow = on; }
  toggleNightPreview(): boolean { this.nightTarget = this.nightTarget ? 0 : 1; return this.nightTarget === 1; }

  applyRoster(roster: RosterEntry[]) {
    const ids = new Set(roster.map((r) => r.id));
    for (const [id, r] of this.remotes) {
      if (!ids.has(id)) { this.scene.remove(r.avatar.root); r.avatar.dispose(); this.remotes.delete(id); }
    }
    for (const entry of roster) {
      if (entry.id === this.selfId) continue;
      let r = this.remotes.get(entry.id);
      if (!r) {
        r = { avatar: createAvatar(), samples: [], lastX: 0, lastZ: 0, speed: 0 };
        r.avatar.root.visible = false;
        this.scene.add(r.avatar.root);
        this.remotes.set(entry.id, r);
      }
      r.avatar.setIdentity(entry.name, entry.colorId, !entry.connected);
    }
  }

  applySnapshot(s: SnapshotMsg) {
    const now = performance.now();
    const offset = s.t - now;
    // kleinster Offset = geringste Netzwerkverzögerung; langsam nachführen
    this.serverOffset = this.serverOffset === null ? offset : Math.min(offset, this.serverOffset + 2);
    for (const [id, x, z, yaw, pitch, anim] of s.p) {
      if (id === this.selfId) continue;
      const r = this.remotes.get(id);
      if (!r) continue;
      r.samples.push({ t: s.t, x, z, yaw, pitch, anim });
      if (r.samples.length > 30) r.samples.shift();
      if (!r.avatar.root.visible) { r.avatar.root.visible = true; r.avatar.root.position.set(x, 0, z); }
    }
  }

  applyCorrection(c: CorrectionMsg) {
    this.x = c.x; this.z = c.z;
  }

  private resize() {
    const w = this.container.clientWidth, h = this.container.clientHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  }

  private frame() {
    const dt = Math.min(0.05, this.clock.getDelta());
    this.updateSelf(dt);
    this.updateRemotes(dt);
    this.updateLighting(dt);
    this.renderer.render(this.scene, this.camera);
  }

  private updateSelf(dt: number) {
    const look = this.input.consumeLook();
    this.yaw -= look.dx;
    this.pitch = Math.max(-1.45, Math.min(1.45, this.pitch - look.dy));

    const mv = this.input.move();
    const moving = Math.hypot(mv.x, mv.y) > 0.05;
    let speed = WALK_SPEED;
    let anim: AnimState = moving ? 'walk' : 'idle';

    if (this.input.sneak && moving) { speed = SNEAK_SPEED; anim = 'sneak'; }
    else if (this.input.sprint && moving && !this.exhausted && this.stamina > 0) {
      speed = SPRINT_SPEED; anim = 'sprint';
    }

    if (anim === 'sprint') {
      this.stamina = Math.max(0, this.stamina - dt);
      this.staminaCooldown = STAMINA_REGEN_DELAY;
      if (this.stamina === 0) this.exhausted = true;
    } else if (this.staminaCooldown > 0) {
      this.staminaCooldown -= dt;
    } else {
      this.stamina = Math.min(STAMINA_MAX, this.stamina + dt);
      if (this.stamina > STAMINA_MAX * 0.3) this.exhausted = false;
    }
    this.cb.onStamina(this.stamina / STAMINA_MAX);

    if (moving) {
      // Vorwärts = -Z bei yaw 0
      const sin = Math.sin(this.yaw), cos = Math.cos(this.yaw);
      const fx = -sin, fz = -cos; // vorwärts
      const rx = cos, rz = -sin; // rechts
      const nx = this.x + (fx * mv.y + rx * mv.x) * speed * dt;
      const nz = this.z + (fz * mv.y + rz * mv.x) * speed * dt;
      const res = resolveCollision(nx, nz, PLAYER_RADIUS);
      this.x = res.x; this.z = res.z;
      this.bobPhase += dt * speed * 2.2;
    }
    this.anim = anim;

    const bob = this.bobEnabled && moving ? Math.sin(this.bobPhase) * 0.045 * (speed / WALK_SPEED) : 0;
    const eye = EYE_HEIGHT - (anim === 'sneak' ? 0.35 : 0) + bob;
    this.camera.position.set(this.x, eye, this.z);
    this.camera.rotation.set(this.pitch, this.yaw, 0);

    const zone = zoneAt(this.x, this.z).name;
    if (zone !== this.lastZone) { this.lastZone = zone; this.cb.onZone(zone); }

    this.maybeSend();
  }

  private maybeSend() {
    const now = performance.now();
    if (now - this.lastSent < 1000 / INPUT_RATE) return;
    const state = `${this.x.toFixed(2)},${this.z.toFixed(2)},${this.yaw.toFixed(2)},${this.pitch.toFixed(2)},${this.anim}`;
    if (state === this.lastSentState && now - this.lastSent < 500) return;
    this.lastSent = now;
    this.lastSentState = state;
    this.cb.sendInput({ x: this.x, z: this.z, yaw: this.yaw, pitch: this.pitch, anim: this.anim, seq: ++this.seq });
  }

  private updateRemotes(dt: number) {
    if (this.serverOffset === null) return;
    const renderT = performance.now() + this.serverOffset - INTERP_DELAY;
    for (const r of this.remotes.values()) {
      const s = r.samples;
      if (s.length === 0) continue;
      let a = s[0], b = s[s.length - 1];
      for (let i = 0; i < s.length - 1; i++) {
        if (s[i].t <= renderT && s[i + 1].t >= renderT) { a = s[i]; b = s[i + 1]; break; }
      }
      const span = b.t - a.t;
      const k = span > 0 ? Math.max(0, Math.min(1, (renderT - a.t) / span)) : 1;
      const x = a.x + (b.x - a.x) * k;
      const z = a.z + (b.z - a.z) * k;
      const yaw = lerpAngle(a.yaw, b.yaw, k);
      const pitch = a.pitch + (b.pitch - a.pitch) * k;
      const anim = k < 0.5 ? a.anim : b.anim;
      const moved = Math.hypot(x - r.lastX, z - r.lastZ) / Math.max(dt, 1e-3);
      r.speed += (moved - r.speed) * Math.min(1, dt * 10);
      r.lastX = x; r.lastZ = z;
      r.avatar.root.position.set(x, 0, z);
      r.avatar.root.rotation.y = yaw;
      r.avatar.animate(dt, r.speed, anim, pitch);
      // alte Samples verwerfen
      while (s.length > 2 && s[1].t < renderT) s.shift();
    }
  }

  private updateLighting(dt: number) {
    if (Math.abs(this.night - this.nightTarget) < 1e-3) return;
    this.night += Math.sign(this.nightTarget - this.night) * Math.min(Math.abs(this.nightTarget - this.night), dt * 0.5);
    const n = this.night;
    const day = new THREE.Color(0x9cc7e8), dusk = new THREE.Color(0x0d1422);
    const sky = day.clone().lerp(dusk, n);
    (this.scene.background as THREE.Color).copy(sky);
    const fog = this.scene.fog as THREE.Fog;
    fog.color.copy(sky);
    fog.near = 45 - n * 33; fog.far = 160 - n * 115;
    this.sun.intensity = 2.2 * (1 - n) + 0.18 * n;
    this.sun.color.set(0xfff1d6).lerp(new THREE.Color(0x8fa6d8), n);
    this.hemi.intensity = 1.1 * (1 - n) + 0.16 * n;
    this.world.windowMat.emissive.set(0x000000).lerp(new THREE.Color(0xffb85c), n);
  }
}

function lerpAngle(a: number, b: number, t: number) {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}

