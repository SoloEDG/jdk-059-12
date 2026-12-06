// 声画到场排练 · 座位试听
// 把当前座位实际会听到的到达序列(含会被误听的回响)与绑定闪变一起播放。

import type { Arrival, FlashBinding } from './acoustics';

let audio: AudioContext | undefined;

function blip(ctx: AudioContext, out: GainNode, at: number, freq: number, peak: number, decay: number, type: OscillatorType) {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.value = freq;
  gain.gain.setValueAtTime(0, at);
  gain.gain.linearRampToValueAtTime(peak, at + 0.004);
  gain.gain.exponentialRampToValueAtTime(0.0004, at + decay);
  osc.connect(gain).connect(out);
  osc.start(at);
  osc.stop(at + decay + 0.05);
}

export function auditionSeat(arrivals: Arrival[], bindings: FlashBinding[], threshold: number) {
  audio ??= new AudioContext();
  void audio.resume();
  const ctx = audio;
  const times = [...arrivals.map(a => a.time), ...bindings.map(b => b.flash)];
  if (times.length === 0) return;
  const t0 = Math.min(...times) - 0.18;
  const start = ctx.currentTime + 0.1;
  const out = ctx.createGain();
  out.gain.value = 0.85;
  out.connect(ctx.destination);
  for (const b of bindings) blip(ctx, out, start + b.flash - t0, 5200, 0.07, 0.035, 'square'); // 画面闪变参考声
  for (const a of arrivals) {
    if (a.level < threshold) continue; // 微弱反射听不见,不发声
    blip(ctx, out, start + a.time - t0, a.kind === 'direct' ? 760 : 500, Math.min(0.6, a.level * 0.55), 0.09 + 0.05 * a.level, 'sine');
  }
}
