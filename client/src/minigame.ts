// Minispiele für Aufgaben: Halten, Timing, Reihenfolge, Sortieren.
// Der Server prüft zusätzlich die Mindestdauer und die Entfernung.

import type { TaskDef } from '../../shared/tasks';

const $ = (id: string) => document.getElementById(id)!;

export class MiniGame {
  private root = $('minigame');
  private body = $('mg-body');
  private cleanup: (() => void) | null = null;
  active: { taskId: string } | null = null;

  constructor() {
    $('mg-close').addEventListener('click', () => this.cancel());
  }

  open(def: TaskDef, step: number, onDone: () => void, onCancel: () => void) {
    this.close();
    this.active = { taskId: def.id };
    $('mg-title').textContent = def.steps.length > 1 ? `${def.name} (${step + 1}/${def.steps.length}: ${def.steps[step].label})` : def.name;
    $('mg-hint').textContent = def.hint;
    this.body.innerHTML = '';
    this.root.classList.remove('hidden');
    const started = performance.now();
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      // Mindestdauer abwarten (der Server prüft das auch)
      const wait = Math.max(0, def.seconds * 1000 - (performance.now() - started) + 150);
      this.body.insertAdjacentHTML('beforeend', '<div class="mg-done">✓ Erledigt</div>');
      setTimeout(() => { this.close(); onDone(); }, wait + 350);
    };
    this.onCancel = onCancel;
    switch (def.game) {
      case 'hold': this.cleanup = holdGame(this.body, def.seconds, finish); break;
      case 'timing': this.cleanup = timingGame(this.body, finish); break;
      case 'sequence': this.cleanup = sequenceGame(this.body, finish); break;
      case 'sort': this.cleanup = sortGame(this.body, def.id === 'barn' ? ['🥕', '🌾', '🍎'] : ['🌿', '🌸', '🍄'], finish); break;
    }
  }

  private onCancel: (() => void) | null = null;

  cancel() {
    if (!this.active) return;
    const cb = this.onCancel;
    this.close();
    cb?.();
  }

  close() {
    this.cleanup?.();
    this.cleanup = null;
    this.active = null;
    this.onCancel = null;
    this.root.classList.add('hidden');
  }
}

/** Gedrückt halten (Maus, Finger, E oder Leertaste). */
function holdGame(el: HTMLElement, seconds: number, done: () => void): () => void {
  el.innerHTML = `<div class="mg-hold"><div class="mg-ring"><div class="mg-fill"></div></div><button class="btn primary mg-holdbtn">Gedrückt halten</button></div>`;
  const fill = el.querySelector('.mg-fill') as HTMLElement;
  const btn = el.querySelector('.mg-holdbtn') as HTMLElement;
  let holding = false, progress = 0, last = performance.now(), raf = 0;
  const loop = () => {
    const now = performance.now();
    const dt = (now - last) / 1000; last = now;
    if (holding) progress = Math.min(1, progress + dt / seconds);
    fill.style.height = `${progress * 100}%`;
    if (progress >= 1) { done(); return; }
    raf = requestAnimationFrame(loop);
  };
  raf = requestAnimationFrame(loop);
  const down = (e: Event) => { e.preventDefault(); holding = true; btn.classList.add('active'); };
  const up = () => { holding = false; btn.classList.remove('active'); };
  const key = (e: KeyboardEvent) => { if (e.code === 'KeyE' || e.code === 'Space') { e.preventDefault(); if (e.type === 'keydown') down(e); else up(); } };
  btn.addEventListener('pointerdown', down);
  window.addEventListener('pointerup', up);
  window.addEventListener('keydown', key);
  window.addEventListener('keyup', key);
  return () => {
    cancelAnimationFrame(raf);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('keydown', key);
    window.removeEventListener('keyup', key);
  };
}

/** Marker pendelt – im grünen Bereich klicken, dreimal. */
function timingGame(el: HTMLElement, done: () => void): () => void {
  el.innerHTML = `<div class="mg-timing"><div class="mg-track"><div class="mg-zone"></div><div class="mg-marker"></div></div>
    <div class="mg-hits"><span></span><span></span><span></span></div><button class="btn primary mg-hit">Jetzt! (Leertaste)</button></div>`;
  const zone = el.querySelector('.mg-zone') as HTMLElement;
  const marker = el.querySelector('.mg-marker') as HTMLElement;
  const track = el.querySelector('.mg-track') as HTMLElement;
  const dots = el.querySelectorAll('.mg-hits span');
  let hits = 0, pos = 0, dir = 1, speed = 0.75, raf = 0, last = performance.now();
  let zStart = 0, zWidth = 0.22;
  const newZone = () => {
    zWidth = 0.22 - hits * 0.04;
    zStart = 0.1 + Math.random() * (0.8 - zWidth);
    zone.style.left = `${zStart * 100}%`;
    zone.style.width = `${zWidth * 100}%`;
  };
  newZone();
  const loop = () => {
    const now = performance.now();
    const dt = (now - last) / 1000; last = now;
    pos += dir * speed * dt;
    if (pos > 1) { pos = 1; dir = -1; }
    if (pos < 0) { pos = 0; dir = 1; }
    marker.style.left = `${pos * 100}%`;
    raf = requestAnimationFrame(loop);
  };
  raf = requestAnimationFrame(loop);
  const hit = () => {
    if (hits >= 3) return;
    if (pos >= zStart && pos <= zStart + zWidth) {
      dots[hits].classList.add('on');
      hits++;
      speed += 0.25;
      if (hits >= 3) { cancelAnimationFrame(raf); done(); return; }
      newZone();
    } else {
      track.classList.remove('shake'); void track.offsetWidth; track.classList.add('shake');
    }
  };
  const btn = el.querySelector('.mg-hit') as HTMLElement;
  btn.addEventListener('pointerdown', (e) => { e.preventDefault(); hit(); });
  const key = (e: KeyboardEvent) => { if (e.code === 'Space' || e.code === 'KeyE') { e.preventDefault(); hit(); } };
  window.addEventListener('keydown', key);
  return () => { cancelAnimationFrame(raf); window.removeEventListener('keydown', key); };
}

/** Vier Knöpfe in der Reihenfolge 1 → 4 drücken. */
function sequenceGame(el: HTMLElement, done: () => void): () => void {
  el.innerHTML = '<div class="mg-seq"></div>';
  const box = el.querySelector('.mg-seq') as HTMLElement;
  const order = [1, 2, 3, 4].sort(() => Math.random() - 0.5);
  let next = 1;
  for (const n of order) {
    const b = document.createElement('button');
    b.className = 'mg-seqbtn';
    b.textContent = String(n);
    b.addEventListener('click', () => {
      if (n === next) {
        b.classList.add('on');
        b.disabled = true;
        next++;
        if (next > 4) done();
      } else {
        next = 1;
        box.querySelectorAll('button').forEach((x) => { x.classList.remove('on'); (x as HTMLButtonElement).disabled = false; });
        box.classList.remove('shake'); void box.offsetWidth; box.classList.add('shake');
      }
    });
    box.append(b);
  }
  return () => {};
}

/** Alle Teile einer gesuchten Sorte anklicken. */
function sortGame(el: HTMLElement, kinds: string[], done: () => void): () => void {
  const target = kinds[Math.floor(Math.random() * kinds.length)];
  el.innerHTML = `<p class="mg-target">Sammle alle: <span>${target}</span></p><div class="mg-sort"></div>`;
  const box = el.querySelector('.mg-sort') as HTMLElement;
  const items: string[] = [];
  for (let i = 0; i < 4; i++) items.push(target);
  while (items.length < 12) items.push(kinds.filter((k) => k !== target)[Math.floor(Math.random() * (kinds.length - 1))]);
  items.sort(() => Math.random() - 0.5);
  let left = 4;
  for (const it of items) {
    const b = document.createElement('button');
    b.className = 'mg-item';
    b.textContent = it;
    b.addEventListener('click', () => {
      if (it === target) {
        b.disabled = true;
        b.classList.add('on');
        if (--left === 0) done();
      } else {
        b.classList.remove('shake'); void b.offsetWidth; b.classList.add('shake');
      }
    });
    box.append(b);
  }
  return () => {};
}
