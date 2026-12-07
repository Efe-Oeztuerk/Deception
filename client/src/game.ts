// Spielwelt-Schleife: Rendering, eigene Bewegung (Prediction), andere Spieler (Interpolation).

import * as THREE from 'three';
import {
  EYE_HEIGHT, INPUT_RATE, PLAYER_RADIUS, SNEAK_SPEED, SPRINT_SPEED,
  STAMINA_MAX, STAMINA_REGEN_DELAY, WALK_SPEED, type AnimState,
} from '../../shared/constants';
import { resolveCollision, zoneAt } from '../../shared/map';
import type { Phase } from '../../shared/game';
import { FLAG_GHOST, FLAG_WOLF, type Body, type CorrectionMsg, type InputMsg, type RosterEntry, type SnapshotMsg } from '../../shared/protocol';
import { createAvatar, setCharacterModels, type Avatar } from './avatar';
import { CHARACTER_MODELS, WOLF_MODEL, type Assets } from './assets';
import { Input } from './input';
import { INTERIOR, buildInterior, buildWorld, type World } from './world';
import { sound } from './sound';
import { PLAZA, ROADS } from '../../shared/map';

interface Sample { t: number; x: number; z: number; yaw: number; pitch: number; anim: number }
interface Remote { stepDist: number; model: number; avatar: Avatar; samples: Sample[]; lastX: number; lastZ: number; speed: number; flags: number; seen: number; anon: boolean }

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
  private light = 0; // 0 = Tag, 1 = Dämmerung, 2 = Nacht
  private lightTarget = 0;
  private lobbyPreviewNight = false;
  private bodies = new Map<string, Avatar>();
  private snapCount = 0;
  bobEnabled = true;
  running = false;
  frozen = false;
  ghost = false;
  phase: Phase = 'lobby';
  visionFar = 0; // > 0: Sichtweite begrenzt (Sabotage)
  private interior: { light: THREE.PointLight; door: THREE.Mesh } | null = null;
  inside = false; // im eigenen Haus (Innenraum)
  private ix = 0; private iz = 0;
  private shake = 0;
  private markerGroup = new THREE.Group();
  private markerKey = '';
  private pings: { mesh: THREE.Mesh; until: number }[] = [];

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
    this.scene.add(this.markerGroup);
    this.interior = buildInterior(this.scene, null);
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
  toggleNightPreview(): boolean {
    this.lobbyPreviewNight = !this.lobbyPreviewNight;
    this.setPhase(this.phase);
    return this.lobbyPreviewNight;
  }

  private get meetingPose() { return ['discussion', 'voting', 'result', 'morning'].includes(this.phase); }

  setPhase(phase: Phase) {
    this.phase = phase;
    const targets: Partial<Record<Phase, number>> = { dusk: 1, night: 2, morning: 0.6 };
    this.lightTarget = phase === 'lobby' && this.lobbyPreviewNight ? 2 : targets[phase] ?? 0;
  }

  /** Echte Modelle verwenden: Welt neu bauen, Figuren neu erzeugen. */
  setAssets(assets: Assets) {
    setCharacterModels(CHARACTER_MODELS.map((n) => assets.get(n)).filter((g): g is NonNullable<typeof g> => !!g), assets.clips, assets.get(WOLF_MODEL) ?? null);
    this.scene.remove(this.world.group);
    this.world = buildWorld(this.scene, assets);
    this.interior = buildInterior(this.scene, assets);
    this.appliedFar = -2;
    for (const [id, r] of this.remotes) { this.scene.remove(r.avatar.root); r.avatar.dispose(); this.remotes.delete(id); }
    for (const [id, a] of this.bodies) { this.scene.remove(a.root); a.dispose(); this.bodies.delete(id); }
    if (this.lastRoster.length) this.applyRoster(this.lastRoster);
  }
  private lastRoster: RosterEntry[] = [];

  /** Geschätzte Serverzeit (ms). */
  serverNow(): number { return performance.now() + (this.serverOffset ?? (Date.now() - performance.now())); }

  /** Haus betreten/verlassen (nur Darstellung – der Server kennt die Position an der Tür). */
  setInside(on: boolean) {
    if (on === this.inside) return;
    this.inside = on;
    if (on) { this.ix = INTERIOR.x; this.iz = INTERIOR.z + INTERIOR.d / 2 - 0.9; this.yaw = 0; this.pitch = 0; }
  }

  /** Bildschirm wackeln lassen (z. B. Tür wird aufgebrochen). */
  doShake(strength = 1) { this.shake = Math.max(this.shake, strength); }

  teleport(x: number, z: number, yaw: number) {
    this.x = x; this.z = z; this.yaw = yaw; this.pitch = 0;
  }

  setBodies(list: Body[], roster: RosterEntry[]) {
    const ids = new Set(list.map((b) => b.id));
    for (const [id, a] of this.bodies) if (!ids.has(id)) { this.scene.remove(a.root); a.dispose(); this.bodies.delete(id); }
    for (const b of list) {
      if (this.bodies.has(b.id)) continue;
      const entry = roster.find((r) => r.id === b.id);
      const a = createAvatar(entry?.model);
      a.setIdentity(entry?.name ?? '', b.colorId, false);
      a.layDown(b.yaw);
      a.root.position.set(b.x, 0, b.z);
      this.scene.add(a.root);
      this.bodies.set(b.id, a);
    }
  }

  /** Schwebende Markierungen für Aufgaben (gelb) und Reparaturen (rot). */
  setMarkers(list: { x: number; z: number; color: number }[]) {
    const key = list.map((m) => `${m.x},${m.z},${m.color}`).join('|');
    if (key === this.markerKey) return;
    this.markerKey = key;
    for (const c of [...this.markerGroup.children]) { this.markerGroup.remove(c); (c as THREE.Mesh).geometry.dispose(); }
    for (const m of list) {
      const mesh = new THREE.Mesh(new THREE.OctahedronGeometry(0.28), new THREE.MeshBasicMaterial({ color: m.color, transparent: true, opacity: 0.9, depthTest: false }));
      mesh.position.set(m.x, 2.2, m.z);
      mesh.renderOrder = 10;
      this.markerGroup.add(mesh);
    }
  }

  /** Roter Lichtstrahl, z. B. Alarm des Nachtwächters. */
  addPing(x: number, z: number, seconds = 5) {
    const mesh = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.5, 30, 12, 1, true), new THREE.MeshBasicMaterial({ color: 0xff3020, transparent: true, opacity: 0.45, depthWrite: false, side: THREE.DoubleSide }));
    mesh.position.set(x, 15, z);
    this.scene.add(mesh);
    this.pings.push({ mesh, until: performance.now() + seconds * 1000 });
  }

  /** Andere Spieler, die gerade sichtbar sind. */
  visiblePlayers(): { id: string; x: number; z: number; flags: number }[] {
    const out = [];
    for (const [id, r] of this.remotes) {
      if (!r.avatar.root.visible) continue;
      out.push({ id, x: r.avatar.root.position.x, z: r.avatar.root.position.z, flags: r.flags });
    }
    return out;
  }

  applyRoster(roster: RosterEntry[]) {
    this.lastRoster = roster;
    const ids = new Set(roster.map((r) => r.id));
    for (const [id, r] of this.remotes) {
      if (!ids.has(id)) { this.scene.remove(r.avatar.root); r.avatar.dispose(); this.remotes.delete(id); }
    }
    for (const entry of roster) {
      if (entry.id === this.selfId) continue;
      let r = this.remotes.get(entry.id);
      if (r && r.model !== entry.model) { this.scene.remove(r.avatar.root); r.avatar.dispose(); this.remotes.delete(entry.id); r = undefined; }
      if (!r) {
        r = { stepDist: 0, model: entry.model, avatar: createAvatar(entry.model), samples: [], lastX: 0, lastZ: 0, speed: 0, flags: 0, seen: 0, anon: false };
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
    const n = ++this.snapCount;
    for (const [id, x, z, yaw, pitch, anim, flags = 0] of s.p) {
      if (id === this.selfId) continue;
      let r = this.remotes.get(id);
      if (!r && id.startsWith('wolf-')) {
        // anonymer Wolf: Name unbekannt
        r = { stepDist: 0, model: 1, avatar: createAvatar(1), samples: [], lastX: x, lastZ: z, speed: 0, flags: -1, seen: n, anon: true };
        r.avatar.setIdentity('???', 10, false);
        r.avatar.root.visible = false;
        this.scene.add(r.avatar.root);
        this.remotes.set(id, r);
      }
      if (!r) continue;
      r.seen = n;
      if (r.flags !== flags) {
        r.flags = flags;
        r.avatar.setForm((flags & FLAG_WOLF) !== 0, (flags & FLAG_GHOST) !== 0);
        r.avatar.setTagVisible(!r.anon);
      }
      r.samples.push({ t: s.t, x, z, yaw, pitch, anim });
      if (r.samples.length > 30) r.samples.shift();
      if (!r.avatar.root.visible) {
        r.avatar.root.visible = true;
        r.samples = [{ t: s.t, x, z, yaw, pitch, anim }];
        r.avatar.root.position.set(x, 0, z);
      }
    }
    // Wer nicht im Snapshot ist, ist gerade nicht sichtbar (Geist, im Haus …)
    for (const [id, r] of this.remotes) {
      if (r.seen === n) continue;
      r.avatar.root.visible = false;
      if (r.anon) { this.scene.remove(r.avatar.root); r.avatar.dispose(); this.remotes.delete(id); }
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
    const t = performance.now();
    for (const c of this.markerGroup.children) { c.rotation.y += dt * 2; c.position.y = 2.2 + Math.sin(t / 300 + c.position.x) * 0.15; }
    this.pings = this.pings.filter((p) => {
      if (t < p.until) return true;
      this.scene.remove(p.mesh); p.mesh.geometry.dispose();
      return false;
    });
    this.updateSelf(dt);
    this.updateRemotes(dt);
    this.updateLighting(dt);
    this.renderer.render(this.scene, this.camera);
  }

  private updateSelf(dt: number) {
    const look = this.input.consumeLook();
    this.yaw -= look.dx;
    this.pitch = Math.max(-1.45, Math.min(1.45, this.pitch - look.dy));

    if (this.inside) { this.updateInside(dt); return; }
    const mv = this.frozen ? { x: 0, y: 0 } : this.input.move();
    const moving = Math.hypot(mv.x, mv.y) > 0.05;
    let speed = this.ghost ? WALK_SPEED * 1.3 : WALK_SPEED;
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
      const res = this.ghost ? { x: Math.max(-79, Math.min(79, nx)), z: Math.max(-79, Math.min(79, nz)) } : resolveCollision(nx, nz, PLAYER_RADIUS);
      this.x = res.x; this.z = res.z;
      const before = Math.floor(this.bobPhase / Math.PI);
      this.bobPhase += dt * speed * 2.2;
      if (Math.floor(this.bobPhase / Math.PI) !== before && anim !== 'sneak' && !this.ghost) sound.step(surfaceAt(this.x, this.z), undefined, anim === 'sprint' ? 0.16 : 0.1);
    }
    sound.listener.x = this.x; sound.listener.z = this.z; sound.listener.yaw = this.yaw;
    this.anim = anim;

    const bob = this.bobEnabled && moving ? Math.sin(this.bobPhase) * 0.045 * (speed / WALK_SPEED) : 0;
    const eye = this.meetingPose ? 0.95 : EYE_HEIGHT - (anim === 'sneak' ? 0.35 : 0) + bob;
    this.camera.position.set(this.x, eye, this.z);
    this.camera.rotation.set(this.pitch, this.yaw, 0);

    const zone = zoneAt(this.x, this.z).name;
    if (zone !== this.lastZone) { this.lastZone = zone; this.cb.onZone(zone); }

    this.maybeSend();
  }

  private updateInside(dt: number) {
    const mv = this.input.move();
    const sin = Math.sin(this.yaw), cos = Math.cos(this.yaw);
    this.ix += (-sin * mv.y + cos * mv.x) * 2 * dt;
    this.iz += (-cos * mv.y - sin * mv.x) * 2 * dt;
    const hw = INTERIOR.w / 2 - 0.4, hd = INTERIOR.d / 2 - 0.4;
    this.ix = Math.max(INTERIOR.x - hw, Math.min(INTERIOR.x + hw, this.ix));
    this.iz = Math.max(INTERIOR.z - hd, Math.min(INTERIOR.z + hd, this.iz));
    const shake = this.shake > 0 ? (Math.random() - 0.5) * 0.08 * this.shake : 0;
    this.shake = Math.max(0, this.shake - dt * 1.5);
    this.camera.position.set(this.ix + shake, EYE_HEIGHT + shake, this.iz);
    this.camera.rotation.set(this.pitch, this.yaw, 0);
    if (this.interior) {
      this.interior.light.intensity = 5 + Math.sin(performance.now() / 90) * 0.6 + Math.random() * 0.4;
      this.interior.door.rotation.z = shake * 0.6;
      const win = this.scene.getObjectByName('interior-window') as THREE.Mesh | undefined;
      if (win) (win.material as THREE.MeshBasicMaterial).color.copy(this.scene.background as THREE.Color);
    }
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
      const stepLen = Math.hypot(x - r.lastX, z - r.lastZ);
      const moved = stepLen / Math.max(dt, 1e-3);
      r.stepDist += stepLen;
      if (r.stepDist > (anim === 2 ? 1.6 : 1.1) && r.avatar.root.visible) {
        r.stepDist = 0;
        const ghost = (r.flags & FLAG_GHOST) !== 0;
        if (anim !== 3 && (!ghost || this.ghost) && stepLen < 2) sound.step(surfaceAt(x, z), { x, z }, (r.flags & FLAG_WOLF) ? 0.4 : 0.22);
      }
      r.speed += (moved - r.speed) * Math.min(1, dt * 10);
      r.lastX = x; r.lastZ = z;
      r.avatar.root.position.set(x, 0, z);
      r.avatar.root.rotation.y = yaw;
      r.avatar.setPose?.(this.meetingPose ? 'Sit_Floor_Idle' : null);
      r.avatar.animate(dt, r.speed, anim, pitch);
      // Namen nur in der Nähe (nachts noch näher), Geister sehen alles
      const near = this.ghost || Math.hypot(x - this.x, z - this.z) < (this.phase === 'night' ? 7 : 14);
      r.avatar.tag.visible = !r.anon && near;
      // alte Samples verwerfen
      while (s.length > 2 && s[1].t < renderT) s.shift();
    }
  }

  private appliedFar = -1;
  private updateLighting(dt: number) {
    if (Math.abs(this.light - this.lightTarget) < 1e-3 && this.appliedFar === this.visionFar) return;
    this.appliedFar = this.visionFar;
    const step = Math.min(Math.abs(this.lightTarget - this.light), dt * 0.6);
    this.light += Math.sign(this.lightTarget - this.light) * step;
    const t = this.light;
    const k = (a: number, b: number, c: number) => (t <= 1 ? a + (b - a) * t : b + (c - b) * (t - 1));
    const kc = (a: number, b: number, c: number) => {
      const ca = new THREE.Color(a), cb = new THREE.Color(b), cc = new THREE.Color(c);
      return t <= 1 ? ca.lerp(cb, t) : cb.lerp(cc, t - 1);
    };
    const sky = kc(0x9cc7e8, 0xd99a66, 0x0b1120);
    (this.scene.background as THREE.Color).copy(sky);
    const fog = this.scene.fog as THREE.Fog;
    fog.color.copy(sky);
    fog.near = k(45, 30, 10);
    fog.far = k(160, 110, 42);
    if (this.visionFar > 0) { fog.far = Math.min(fog.far, this.visionFar); fog.near = Math.min(fog.near, this.visionFar * 0.2); }
    this.sun.intensity = k(2.2, 1.1, 0.14);
    this.sun.color.copy(kc(0xfff1d6, 0xffa860, 0x8fa6d8));
    this.hemi.intensity = k(1.1, 0.6, 0.14);
    this.world.windowMat.emissive.copy(kc(0x000000, 0x7a4a20, 0xffb85c));
  }
}

function surfaceAt(x: number, z: number): 'stone' | 'grass' {
  const inRect = (r: { x: number; z: number; w: number; d: number }) => Math.abs(x - r.x) < r.w / 2 && Math.abs(z - r.z) < r.d / 2;
  return inRect(PLAZA) || ROADS.some(inRect) ? 'stone' : 'grass';
}

function lerpAngle(a: number, b: number, t: number) {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}

