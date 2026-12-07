// Spielfiguren: animierte KayKit-Modelle (CC0) in Signaturfarbe, nachts als Werwolf.
// Ohne geladene Modelle gibt es eine einfache Platzhalter-Figur mit derselben Schnittstelle.

import * as THREE from 'three';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { PLAYER_COLORS } from '../../shared/constants';

export interface Avatar {
  root: THREE.Group;
  setIdentity(name: string, colorId: number, sleeping: boolean): void;
  setForm(wolf: boolean, ghost: boolean): void;
  setTagVisible(v: boolean): void;
  setPose?(pose: string | null): void;
  tag: THREE.Sprite;
  layDown(yaw: number): void;
  animate(dt: number, speed: number, anim: number, pitch: number): void;
  dispose(): void;
}

// Werwolf-Form (Platzhalter): massig, dunkles Fell, rote Augen
const furMat = new THREE.MeshLambertMaterial({ color: 0x3b3430 });
const wolfEyeMat = new THREE.MeshBasicMaterial({ color: 0xff3020 });
function buildWolf(): THREE.Group {
  const g = new THREE.Group();
  const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.5, 0.9, 4, 10), furMat);
  torso.position.set(0, 1.25, 0.05);
  torso.rotation.x = 0.35;
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.34, 12, 10), furMat);
  head.position.set(0, 2.05, -0.3);
  const snout = new THREE.Mesh(new THREE.ConeGeometry(0.18, 0.5, 8), furMat);
  snout.rotation.x = -Math.PI / 2;
  snout.position.set(0, 1.98, -0.72);
  const earGeo = new THREE.ConeGeometry(0.1, 0.32, 6);
  const earL = new THREE.Mesh(earGeo, furMat), earR = new THREE.Mesh(earGeo, furMat);
  earL.position.set(-0.18, 2.4, -0.25); earR.position.set(0.18, 2.4, -0.25);
  const eyeG = new THREE.SphereGeometry(0.06, 6, 6);
  const eL = new THREE.Mesh(eyeG, wolfEyeMat), eR = new THREE.Mesh(eyeG, wolfEyeMat);
  eL.position.set(-0.13, 2.1, -0.6); eR.position.set(0.13, 2.1, -0.6);
  const legGeo2 = new THREE.CapsuleGeometry(0.15, 0.6, 3, 6);
  const lL = new THREE.Mesh(legGeo2, furMat), lR = new THREE.Mesh(legGeo2, furMat);
  lL.position.set(-0.22, 0.45, 0); lR.position.set(0.22, 0.45, 0);
  lL.name = 'legL'; lR.name = 'legR';
  for (const m of [torso, head, snout, earL, earR, lL, lR]) m.castShadow = true;
  g.add(torso, head, snout, earL, earR, eL, eR, lL, lR);
  return g;
}

const skinMat = new THREE.MeshLambertMaterial({ color: 0xe8c39e });
const eyeMat = new THREE.MeshBasicMaterial({ color: 0x1b1b1b });
const bodyGeo = new THREE.CapsuleGeometry(0.34, 0.75, 4, 10);
const headGeo = new THREE.SphereGeometry(0.26, 14, 10);
const hatGeo = new THREE.ConeGeometry(0.3, 0.38, 10);
const brimGeo = new THREE.CylinderGeometry(0.42, 0.42, 0.05, 14);
const eyeGeo = new THREE.SphereGeometry(0.04, 6, 6);
const legGeo = new THREE.CapsuleGeometry(0.11, 0.42, 3, 6);

let characterModels: GLTF[] = [];
let sharedClips: THREE.AnimationClip[] = [];
let wolfModel: GLTF | null = null;
/** Charaktermodelle und gemeinsame Animationen setzen (nach dem Laden). */
export function setCharacterModels(list: GLTF[], clips: THREE.AnimationClip[], wolf: GLTF | null) {
  characterModels = list;
  sharedClips = clips;
  wolfModel = wolf;
}

export function createAvatar(model?: number): Avatar {
  if (characterModels.length) return createModelAvatar(characterModels[(model ?? 0) % characterModels.length]);
  return createSimpleAvatar();
}

const ANIM = { idle: 'Idle_A', walk: 'Walking_A', run: 'Running_A', sneak: 'Sneaking', sit: 'Sit_Floor_Idle', lie: 'Death_A_Pose', cheer: 'Cheering', use: 'Use_Item' };

/** Modell klonen, auf Höhe skalieren, Blick nach -Z, Animationen anhängen. */
function rig(gltf: GLTF, height: number) {
  const model = SkeletonUtils.clone(gltf.scene) as THREE.Object3D;
  const size = new THREE.Box3().setFromObject(model).getSize(new THREE.Vector3());
  model.scale.setScalar(height / Math.max(size.y, 1e-3));
  model.rotation.y = Math.PI;
  const mats: THREE.MeshStandardMaterial[] = [];
  model.traverse((o) => {
    const m = o as THREE.SkinnedMesh;
    if (!m.isMesh) return;
    m.castShadow = true;
    m.frustumCulled = false;
    const mat = (m.material as THREE.MeshStandardMaterial).clone();
    m.material = mat;
    mats.push(mat);
  });
  const mixer = new THREE.AnimationMixer(model);
  const actions = new Map<string, THREE.AnimationAction>();
  for (const clip of [...sharedClips, ...gltf.animations]) if (!actions.has(clip.name)) actions.set(clip.name, mixer.clipAction(clip));
  let current: THREE.AnimationAction | null = null;
  const play = (name: string, fade = 0.2, timeScale = 1) => {
    const a = actions.get(name);
    if (!a) return;
    a.timeScale = timeScale;
    if (a === current) return;
    a.reset().fadeIn(fade).play();
    current?.fadeOut(fade);
    current = a;
  };
  return { model, mats, mixer, play };
}

/** Gangart aus Tempo und Bewegungsart wählen */
function locomotion(play: (n: string, f?: number, t?: number) => void, speed: number, anim: number) {
  if (speed > 4.2 || anim === 2) play(ANIM.run, 0.2, Math.max(0.8, speed / 5.5));
  else if (speed > 0.25) play(anim === 3 ? ANIM.sneak : ANIM.walk, 0.2, anim === 3 ? Math.max(0.7, speed / 1.6) : Math.max(0.7, speed / 3.5));
  else play(ANIM.idle);
}

/** Animierte Spielfigur aus einem KayKit-Modell, eingefärbt in der Signaturfarbe. */
function createModelAvatar(gltf: GLTF): Avatar {
  const root = new THREE.Group();
  const human = rig(gltf, 1.8);
  human.play(ANIM.idle, 0);

  // Werwolf-Form: echtes Modell, falls geladen – sonst Platzhalter
  const wolfRig = wolfModel ? rig(wolfModel, 2.35) : null;
  const wolf = wolfRig ? new THREE.Group().add(wolfRig.model) : buildWolf();
  wolf.visible = false;
  if (wolfRig) {
    wolfRig.play(ANIM.idle, 0);
    for (const m of wolfRig.mats) m.color.setRGB(0.72, 0.66, 0.66); // etwas dunkler für die Nacht
  }

  const tagCanvas = document.createElement('canvas');
  tagCanvas.width = 256; tagCanvas.height = 64;
  const tagTex = new THREE.CanvasTexture(tagCanvas);
  tagTex.colorSpace = THREE.SRGBColorSpace;
  const tag = new THREE.Sprite(new THREE.SpriteMaterial({ map: tagTex, depthTest: true, transparent: true, sizeAttenuation: false }));
  tag.scale.set(0.16, 0.04, 1);
  tag.position.y = 2.25;
  root.add(human.model, wolf, tag);

  let isWolf = false, lying = false, sleeping = false, pose: string | null = null, phase = 0;

  return {
    root, tag,
    setIdentity(name, colorId, isSleeping) {
      const c = PLAYER_COLORS[colorId] ?? PLAYER_COLORS[0];
      const col = new THREE.Color(c.hex);
      for (const m of human.mats) m.color.set(0xffffff).lerp(col, 0.38);
      sleeping = isSleeping;
      drawTag(tagCanvas, c.hex, `${c.symbol} ${name}${isSleeping ? ' (zzz)' : ''}`, isSleeping);
      tagTex.needsUpdate = true;
    },
    setForm(wolfForm, ghost) {
      isWolf = wolfForm;
      human.model.visible = !wolfForm;
      wolf.visible = wolfForm;
      for (const m of [...human.mats, ...(wolfRig?.mats ?? [])]) { m.transparent = ghost; m.opacity = ghost ? 0.35 : 1; m.depthWrite = !ghost; }
      tag.position.y = wolfForm ? 2.75 : 2.25;
    },
    setTagVisible(v) { tag.visible = v; },
    setPose(p: string | null) { pose = p; },
    layDown(yaw) {
      lying = true;
      tag.visible = false;
      root.rotation.y = yaw;
      human.play(ANIM.lie, 0);
      human.mixer.update(0.01);
    },
    animate(dt, speed, anim) {
      if (lying) return;
      if (isWolf) {
        if (wolfRig) {
          locomotion(wolfRig.play, speed, anim);
          wolfRig.mixer.update(dt);
        } else {
          phase += dt * (speed > 0.1 ? 6 + speed : 0);
          const sw = speed > 0.1 ? Math.sin(phase) * 0.6 : 0;
          wolf.getObjectByName('legL')!.rotation.x = sw;
          wolf.getObjectByName('legR')!.rotation.x = -sw;
        }
        return;
      }
      if (pose) human.play(pose);
      else if (sleeping) human.play(ANIM.sit);
      else locomotion(human.play, speed, anim);
      human.mixer.update(dt);
    },
    dispose() {
      human.mixer.stopAllAction();
      wolfRig?.mixer.stopAllAction();
      for (const m of [...human.mats, ...(wolfRig?.mats ?? [])]) m.dispose();
      tagTex.dispose();
      (tag.material as THREE.SpriteMaterial).dispose();
    },
  };
}

function drawTag(canvas: HTMLCanvasElement, hex: string, text: string, dim: boolean) {
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, 256, 64);
  ctx.fillStyle = 'rgba(12,14,20,0.72)';
  roundRect(ctx, 4, 8, 248, 48, 22);
  ctx.fill();
  ctx.strokeStyle = hex; ctx.lineWidth = 4;
  ctx.stroke();
  ctx.fillStyle = dim ? '#8d8d8d' : '#ffffff';
  ctx.font = 'bold 28px Segoe UI, sans-serif';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(text, 128, 33, 236);
}

function createSimpleAvatar(): Avatar {
  const root = new THREE.Group();
  const bodyMat = new THREE.MeshLambertMaterial({ color: 0xffffff });
  const hatMat = new THREE.MeshLambertMaterial({ color: 0x333333 });

  const body = new THREE.Mesh(bodyGeo, bodyMat);
  body.position.y = 1.05;
  const legL = new THREE.Mesh(legGeo, hatMat);
  const legR = new THREE.Mesh(legGeo, hatMat);
  legL.position.set(-0.15, 0.36, 0);
  legR.position.set(0.15, 0.36, 0);

  const head = new THREE.Group();
  head.position.y = 1.72;
  const headMesh = new THREE.Mesh(headGeo, skinMat);
  const eyeL = new THREE.Mesh(eyeGeo, eyeMat);
  const eyeR = new THREE.Mesh(eyeGeo, eyeMat);
  eyeL.position.set(-0.09, 0.04, -0.23);
  eyeR.position.set(0.09, 0.04, -0.23);
  const brim = new THREE.Mesh(brimGeo, hatMat);
  brim.position.y = 0.17;
  const hat = new THREE.Mesh(hatGeo, hatMat);
  hat.position.y = 0.36;
  head.add(headMesh, eyeL, eyeR, brim, hat);

  for (const m of [body, legL, legR, headMesh, hat, brim]) m.castShadow = true;

  const tagCanvas = document.createElement('canvas');
  tagCanvas.width = 256; tagCanvas.height = 64;
  const tagTex = new THREE.CanvasTexture(tagCanvas);
  tagTex.colorSpace = THREE.SRGBColorSpace;
  const tag = new THREE.Sprite(new THREE.SpriteMaterial({ map: tagTex, depthTest: true, transparent: true, sizeAttenuation: false }));
  tag.scale.set(0.16, 0.04, 1);
  tag.position.y = 2.45;

  const human = new THREE.Group();
  human.add(body, legL, legR, head);
  const wolf = buildWolf();
  wolf.visible = false;
  root.add(human, wolf, tag);

  let phase = 0;
  let sleeping = false;
  let isWolf = false;
  let lying = false;
  const allMats = [bodyMat, hatMat];

  return {
    root,
    tag,
    setIdentity(name, colorId, isSleeping) {
      const c = PLAYER_COLORS[colorId] ?? PLAYER_COLORS[0];
      bodyMat.color.set(c.hex);
      hatMat.color.set(c.hex).multiplyScalar(0.55);
      sleeping = isSleeping;
      const ctx = tagCanvas.getContext('2d')!;
      ctx.clearRect(0, 0, 256, 64);
      ctx.fillStyle = 'rgba(12,14,20,0.72)';
      roundRect(ctx, 4, 8, 248, 48, 22);
      ctx.fill();
      ctx.strokeStyle = c.hex; ctx.lineWidth = 4;
      ctx.stroke();
      ctx.fillStyle = isSleeping ? '#8d8d8d' : '#ffffff';
      ctx.font = 'bold 28px Segoe UI, sans-serif';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(`${c.symbol} ${name}${isSleeping ? ' (zzz)' : ''}`, 128, 33, 236);
      tagTex.needsUpdate = true;
    },
    setForm(wolfForm, ghost) {
      isWolf = wolfForm;
      human.visible = !wolfForm;
      wolf.visible = wolfForm;
      for (const m of allMats) { m.transparent = ghost; m.opacity = ghost ? 0.35 : 1; m.depthWrite = !ghost; }
      tag.position.y = wolfForm ? 2.9 : 2.45;
    },
    setTagVisible(v) { tag.visible = v; },
    layDown(yaw) {
      lying = true;
      tag.visible = false;
      human.rotation.x = -Math.PI / 2;
      human.position.y = 0.35;
      human.position.z = 1;
      root.rotation.y = yaw;
      head.rotation.x = 0;
      eyeL.scale.set(1.6, 0.4, 1); eyeR.scale.set(1.6, 0.4, 1);
    },
    animate(dt, speed, anim, pitch) {
      if (lying) return;
      if (isWolf) {
        phase += dt * (speed > 0.1 ? 6 + speed : 0);
        const sw = speed > 0.1 ? Math.sin(phase) * 0.6 : 0;
        wolf.getObjectByName('legL')!.rotation.x = sw;
        wolf.getObjectByName('legR')!.rotation.x = -sw;
        return;
      }
      if (sleeping) {
        body.rotation.x = 0; head.rotation.x = 0.4;
        return;
      }
      phase += dt * (speed > 0.1 ? 4 + speed * 1.6 : 0);
      const swing = speed > 0.1 ? Math.sin(phase) * Math.min(0.7, 0.2 + speed * 0.1) : 0;
      legL.rotation.x = swing;
      legR.rotation.x = -swing;
      body.position.y = 1.05 + (speed > 0.1 ? Math.abs(Math.sin(phase)) * 0.05 : 0);
      const crouch = anim === 3 ? 0.18 : 0;
      body.rotation.x = anim === 2 ? 0.15 : crouch;
      head.position.y = 1.72 - crouch * 0.6;
      head.rotation.x = -pitch * 0.6;
    },
    dispose() {
      bodyMat.dispose(); hatMat.dispose(); tagTex.dispose();
      (tag.material as THREE.SpriteMaterial).dispose();
    },
  };
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
