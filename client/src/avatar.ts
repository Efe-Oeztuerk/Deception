// Platzhalter-Spielfigur: Körper in Signaturfarbe, Kopf, Hut, Namensschild.
// Wird später durch ein echtes animiertes Modell ersetzt (gleiche Schnittstelle).

import * as THREE from 'three';
import { PLAYER_COLORS } from '../../shared/constants';

export interface Avatar {
  root: THREE.Group;
  setIdentity(name: string, colorId: number, sleeping: boolean): void;
  animate(dt: number, speed: number, anim: number, pitch: number): void;
  dispose(): void;
}

const skinMat = new THREE.MeshLambertMaterial({ color: 0xe8c39e });
const eyeMat = new THREE.MeshBasicMaterial({ color: 0x1b1b1b });
const bodyGeo = new THREE.CapsuleGeometry(0.34, 0.75, 4, 10);
const headGeo = new THREE.SphereGeometry(0.26, 14, 10);
const hatGeo = new THREE.ConeGeometry(0.3, 0.38, 10);
const brimGeo = new THREE.CylinderGeometry(0.42, 0.42, 0.05, 14);
const eyeGeo = new THREE.SphereGeometry(0.04, 6, 6);
const legGeo = new THREE.CapsuleGeometry(0.11, 0.42, 3, 6);

export function createAvatar(): Avatar {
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
  const tag = new THREE.Sprite(new THREE.SpriteMaterial({ map: tagTex, depthTest: true, transparent: true }));
  tag.scale.set(1.6, 0.4, 1);
  tag.position.y = 2.45;

  root.add(body, legL, legR, head, tag);

  let phase = 0;
  let sleeping = false;

  return {
    root,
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
    animate(dt, speed, anim, pitch) {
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
