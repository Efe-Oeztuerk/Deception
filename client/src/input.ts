// Eingaben: Tastatur + Maus (Pointer Lock) am PC, Joystick + Wischen am Handy.

export class Input {
  readonly isTouch = window.matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
  private keys = new Set<string>();
  private lookDX = 0;
  private lookDY = 0;
  private stick = { x: 0, y: 0, id: -1, ox: 0, oy: 0 };
  private lookTouch = { id: -1, x: 0, y: 0 };
  touchSprint = false;
  touchSneak = false;
  enabled = true;
  sensitivity = 1;

  constructor(private canvas: HTMLElement) {
    window.addEventListener('keydown', (e) => {
      if (!this.enabled) return;
      this.keys.add(e.code);
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => this.keys.clear());
    document.addEventListener('mousemove', (e) => {
      if (document.pointerLockElement !== this.canvas) return;
      this.lookDX += e.movementX;
      this.lookDY += e.movementY;
    });
    if (this.isTouch) this.setupTouch();
  }

  get locked() { return document.pointerLockElement === this.canvas; }

  requestLock() {
    if (this.isTouch) return;
    const p = this.canvas.requestPointerLock() as unknown as Promise<void> | undefined;
    p?.catch?.(() => { /* Browser hat abgelehnt – Overlay bleibt sichtbar */ });
  }

  clearKeys() { this.keys.clear(); }

  /** Bewegungsrichtung im lokalen Raum: x = rechts, y = vorwärts. */
  move(): { x: number; y: number } {
    if (!this.enabled) return { x: 0, y: 0 };
    let x = 0, y = 0;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) y += 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) y -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) x += 1;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) x -= 1;
    x += this.stick.x;
    y += this.stick.y;
    const len = Math.hypot(x, y);
    if (len > 1) { x /= len; y /= len; }
    return { x, y };
  }

  get sprint() { return this.enabled && (this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') || this.touchSprint); }
  get sneak() { return this.enabled && (this.keys.has('KeyC') || this.keys.has('ControlLeft') || this.touchSneak); }

  consumeLook(): { dx: number; dy: number } {
    const f = 0.0022 * this.sensitivity;
    const out = { dx: this.lookDX * f, dy: this.lookDY * f };
    this.lookDX = 0; this.lookDY = 0;
    return out;
  }

  private setupTouch() {
    const base = document.getElementById('stick-base')!;
    const knob = document.getElementById('stick-knob')!;
    const radius = 50;
    const target = document.getElementById('game')!;

    target.addEventListener('touchstart', (e) => {
      for (const t of Array.from(e.changedTouches)) {
        if (t.clientX < window.innerWidth * 0.45 && this.stick.id === -1) {
          this.stick.id = t.identifier;
          this.stick.ox = t.clientX; this.stick.oy = t.clientY;
          base.style.left = `${t.clientX}px`; base.style.top = `${t.clientY}px`;
          base.classList.remove('hidden');
        } else if (this.lookTouch.id === -1) {
          this.lookTouch = { id: t.identifier, x: t.clientX, y: t.clientY };
        }
      }
      e.preventDefault();
    }, { passive: false });

    target.addEventListener('touchmove', (e) => {
      for (const t of Array.from(e.changedTouches)) {
        if (t.identifier === this.stick.id) {
          let dx = t.clientX - this.stick.ox, dy = t.clientY - this.stick.oy;
          const len = Math.hypot(dx, dy);
          if (len > radius) { dx = (dx / len) * radius; dy = (dy / len) * radius; }
          knob.style.transform = `translate(${dx}px, ${dy}px)`;
          this.stick.x = dx / radius;
          this.stick.y = -dy / radius;
        } else if (t.identifier === this.lookTouch.id) {
          this.lookDX += (t.clientX - this.lookTouch.x) * 1.6;
          this.lookDY += (t.clientY - this.lookTouch.y) * 1.6;
          this.lookTouch.x = t.clientX; this.lookTouch.y = t.clientY;
        }
      }
      e.preventDefault();
    }, { passive: false });

    const end = (e: TouchEvent) => {
      for (const t of Array.from(e.changedTouches)) {
        if (t.identifier === this.stick.id) {
          this.stick = { x: 0, y: 0, id: -1, ox: 0, oy: 0 };
          knob.style.transform = '';
          base.classList.add('hidden');
        }
        if (t.identifier === this.lookTouch.id) this.lookTouch.id = -1;
      }
    };
    target.addEventListener('touchend', end);
    target.addEventListener('touchcancel', end);
  }
}
