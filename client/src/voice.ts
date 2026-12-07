// Sprachchat: WebRTC zwischen allen Spielern mit aktivem Mikrofon (Peer-to-Peer).
// Wer wen hört, hängt von Phase, Rolle, Leben/Tod und Entfernung ab.

import type { Socket } from 'socket.io-client';
import { isWolf } from '../../shared/game';
import { FLAG_GHOST, type ClientToServer, type PrivateState, type PublicState, type RosterEntry, type ServerToClient } from '../../shared/protocol';
import { sound } from './sound';

type Sock = Socket<ServerToClient, ClientToServer>;
type Signal = { type: 'offer' | 'answer'; sdp: string } | { type: 'ice'; candidate: RTCIceCandidateInit };

interface Peer {
  pc: RTCPeerConnection;
  sender: RTCRtpSender | null;
  sending: boolean;
  el: HTMLAudioElement;
  gain: GainNode | null;
  pan: StereoPannerNode | null;
  analyser: AnalyserNode | null;
  level: number;
  pendingIce: RTCIceCandidateInit[];
}

let ICE: RTCConfiguration = { iceServers: [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }] };
// Optional TURN-Server vom eigenen Server holen (für strenge Netze)
fetch('/api/ice').then((r) => (r.ok ? r.json() : null)).then((cfg) => { if (cfg?.iceServers?.length) ICE = { iceServers: cfg.iceServers }; }).catch(() => {});
const PROX_RANGE = 15;

export interface VoiceContext {
  selfId: string;
  state: PublicState | null;
  you: PrivateState | null;
  roster: RosterEntry[];
  self: { x: number; z: number; yaw: number };
  others: () => { id: string; x: number; z: number; flags: number }[];
}

export class Voice {
  enabled = false;
  pushToTalk = false;
  pttDown = false;
  volume = 1;
  private local: MediaStream | null = null;
  private peers = new Map<string, Peer>();
  private selfId = '';
  private localAnalyser: AnalyserNode | null = null;
  speaking = new Set<string>();
  stats = { sent: 0, recv: 0, errors: [] as string[] };

  constructor(private socket: Sock) {
    socket.on('rtc', ({ from, data }) => { this.stats.recv++; this.onSignal(from, data as Signal).catch((e) => this.stats.errors.push(String(e))); });
  }

  async enable(): Promise<string | null> {
    if (this.enabled) return null;
    try {
      this.local = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    } catch {
      return 'Kein Mikrofon-Zugriff. Bitte im Browser erlauben.';
    }
    sound.unlock();
    if (sound.ctx) {
      this.localAnalyser = sound.ctx.createAnalyser();
      this.localAnalyser.fftSize = 512;
      sound.ctx.createMediaStreamSource(this.local).connect(this.localAnalyser);
    }
    this.enabled = true;
    this.socket.emit('voice', true);
    return null;
  }

  disable() {
    if (!this.enabled) return;
    this.enabled = false;
    this.socket.emit('voice', false);
    for (const id of [...this.peers.keys()]) this.closePeer(id);
    this.local?.getTracks().forEach((t) => t.stop());
    this.local = null;
    this.localAnalyser = null;
  }

  /** Verbindungen an die aktuelle Spielerliste anpassen. */
  onRoster(roster: RosterEntry[], selfId: string) {
    this.selfId = selfId;
    if (!this.enabled) return;
    const voiceIds = new Set(roster.filter((r) => r.voice && r.id !== selfId).map((r) => r.id));
    for (const id of [...this.peers.keys()]) if (!voiceIds.has(id)) this.closePeer(id);
    for (const id of voiceIds) {
      // Der Spieler mit der kleineren ID startet die Verbindung
      if (!this.peers.has(id) && selfId < id) void this.call(id);
    }
  }

  private makePeer(id: string): Peer {
    const pc = new RTCPeerConnection(ICE);
    const el = new Audio();
    el.muted = true; // Ton läuft über Web Audio (für Lautstärke/Richtung)
    const peer: Peer = { pc, sender: null, sending: false, el, gain: null, pan: null, analyser: null, level: 0, pendingIce: [] };
    // Ton wird erst gesendet, wenn der Empfänger laut Regeln zuhören darf (siehe update)
    const track = this.local?.getAudioTracks()[0];
    if (track && this.local) {
      peer.sender = pc.addTrack(track, this.local);
      void peer.sender.replaceTrack(null);
    }
    pc.onicecandidate = (e) => { if (e.candidate) this.send(id, { type: 'ice', candidate: e.candidate.toJSON() }); };
    pc.ontrack = (e) => {
      const stream = e.streams[0] ?? new MediaStream([e.track]);
      el.srcObject = stream;
      void el.play().catch(() => {});
      const ctx = sound.ctx;
      if (!ctx || !sound.destination) { el.muted = false; return; }
      const src = ctx.createMediaStreamSource(stream);
      peer.gain = ctx.createGain();
      peer.gain.gain.value = 0;
      peer.pan = ctx.createStereoPanner();
      peer.analyser = ctx.createAnalyser();
      peer.analyser.fftSize = 512;
      src.connect(peer.analyser);
      src.connect(peer.gain).connect(peer.pan).connect(ctx.destination);
    };
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed') { this.closePeer(id); if (this.selfId < id) setTimeout(() => void this.call(id), 2000); }
    };
    this.peers.set(id, peer);
    return peer;
  }

  private async call(id: string) {
    if (this.peers.has(id) || !this.enabled) return;
    const p = this.makePeer(id);
    const offer = await p.pc.createOffer();
    await p.pc.setLocalDescription(offer);
    this.send(id, { type: 'offer', sdp: offer.sdp ?? '' });
  }

  private async onSignal(from: string, s: Signal) {
    if (!this.enabled || !s || typeof s !== 'object') return;
    let p = this.peers.get(from);
    if (s.type === 'offer') {
      if (p) this.closePeer(from);
      p = this.makePeer(from);
      await p.pc.setRemoteDescription({ type: 'offer', sdp: s.sdp });
      for (const c of p.pendingIce.splice(0)) await p.pc.addIceCandidate(c).catch(() => {});
      const answer = await p.pc.createAnswer();
      await p.pc.setLocalDescription(answer);
      this.send(from, { type: 'answer', sdp: answer.sdp ?? '' });
    } else if (s.type === 'answer' && p) {
      await p.pc.setRemoteDescription({ type: 'answer', sdp: s.sdp }).catch(() => {});
      for (const c of p.pendingIce.splice(0)) await p.pc.addIceCandidate(c).catch(() => {});
    } else if (s.type === 'ice' && p) {
      if (p.pc.remoteDescription) await p.pc.addIceCandidate(s.candidate).catch(() => {});
      else p.pendingIce.push(s.candidate);
    }
  }

  private send(to: string, data: Signal) { this.stats.sent++; this.socket.emit('rtc', { to, data }); }

  private closePeer(id: string) {
    const p = this.peers.get(id);
    if (!p) return;
    p.pc.close();
    p.el.srcObject = null;
    p.gain?.disconnect();
    this.peers.delete(id);
    this.speaking.delete(id);
  }

  /** Lautstärke eines Mitspielers für mich (0..1) nach den Spielregeln. */
  private hearing(ctx: VoiceContext, id: string, pos?: { x: number; z: number; flags: number }): number {
    const s = ctx.state, y = ctx.you;
    const prox = () => (pos ? Math.max(0, 1 - Math.hypot(pos.x - ctx.self.x, pos.z - ctx.self.z) / PROX_RANGE) : 0);
    if (!s || s.phase === 'lobby' || s.phase === 'gameover' || !y?.role) return prox();
    const meAlive = y.alive;
    const otherAlive = s.alive.includes(id);
    if (s.phase === 'reveal') return 0;
    if (!otherAlive) return meAlive ? 0 : 1; // Geister hören nur Geister – Lebende hören sie nie
    if (['discussion', 'voting', 'result', 'morning'].includes(s.phase)) return 1;
    if (s.phase === 'night') {
      if (meAlive && isWolf(y.role)) return y.wolves.includes(id) ? 1 : 0;
      if (!meAlive) return y.wolves.includes(id) ? 1 : prox(); // Geister lauschen
      return 0;
    }
    if (pos && (pos.flags & FLAG_GHOST)) return 0;
    return prox();
  }

  /**
   * Darf dieser Mitspieler mich gerade hören? Wird beim SENDER geprüft:
   * Wer nicht zuhören darf, bekommt gar kein Audio – auch mit verändertem Browser nicht.
   */
  private mayHearMe(ctx: VoiceContext, id: string, pos?: { x: number; z: number }): boolean {
    const s = ctx.state, y = ctx.you;
    const near = () => !!pos && Math.hypot(pos.x - ctx.self.x, pos.z - ctx.self.z) < PROX_RANGE;
    if (!s || s.phase === 'lobby' || s.phase === 'gameover' || !y?.role) return near();
    if (s.phase === 'reveal') return false;
    const receiverAlive = s.alive.includes(id);
    if (!y.alive) return !receiverAlive; // Geister reden nur mit Geistern
    if (!receiverAlive) return true; // Geister dürfen Lebenden zuhören
    if (['discussion', 'voting', 'result', 'morning'].includes(s.phase)) return true;
    if (s.phase === 'night') return isWolf(y.role) && y.wolves.includes(id);
    if (y.home) return false;
    return near();
  }

  /** Darf ich gerade gehört werden? Sonst Mikrofon stumm. */
  private canSpeak(ctx: VoiceContext): boolean {
    const s = ctx.state, y = ctx.you;
    if (this.pushToTalk && !this.pttDown) return false;
    if (!s || !y?.role || s.phase === 'lobby' || s.phase === 'gameover') return true;
    if (s.phase === 'reveal') return false;
    if (!y.alive) return true;
    if (s.phase === 'night') return isWolf(y.role);
    if (y.home) return false;
    return true;
  }

  /** Jeden Frame: Lautstärken, Richtung, Sprech-Anzeige. */
  update(ctx: VoiceContext) {
    if (!this.enabled) { this.speaking.clear(); return; }
    const speak = this.canSpeak(ctx);
    this.local?.getAudioTracks().forEach((t) => { t.enabled = speak; });
    const others = new Map(ctx.others().map((o) => [o.id, o]));
    const buf = new Uint8Array(256);
    const levelOf = (a: AnalyserNode | null) => {
      if (!a) return 0;
      a.getByteTimeDomainData(buf);
      let sum = 0;
      for (const v of buf) sum += ((v - 128) / 128) ** 2;
      return Math.sqrt(sum / buf.length);
    };
    for (const [id, p] of this.peers) {
      const pos = others.get(id);
      const send = speak && this.mayHearMe(ctx, id, pos);
      if (p.sender && send !== p.sending) {
        p.sending = send;
        void p.sender.replaceTrack(send ? this.local?.getAudioTracks()[0] ?? null : null).catch(() => {});
      }
      const vol = this.hearing(ctx, id, pos) * this.volume;
      if (p.gain && sound.ctx) p.gain.gain.setTargetAtTime(vol, sound.ctx.currentTime, 0.08);
      if (p.pan && pos) {
        const dx = pos.x - ctx.self.x, dz = pos.z - ctx.self.z;
        const d = Math.hypot(dx, dz) || 1;
        p.pan.pan.value = vol > 0 && d > 1 ? Math.max(-1, Math.min(1, (dx * Math.cos(ctx.self.yaw) - dz * Math.sin(ctx.self.yaw)) / d)) * 0.7 : 0;
      }
      p.level = levelOf(p.analyser);
      if (p.level > 0.04 && vol > 0.05) this.speaking.add(id); else this.speaking.delete(id);
    }
    if (speak && levelOf(this.localAnalyser) > 0.04) this.speaking.add(this.selfId); else this.speaking.delete(this.selfId);
  }

  connectedCount(): number {
    let n = 0;
    for (const p of this.peers.values()) if (p.pc.connectionState === 'connected') n++;
    return n;
  }
}
