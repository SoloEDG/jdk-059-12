// 声画到场排练 · 声学分析
// 平面图(x-z)上计算立柱/临时挡板对直达声的遮挡,合成各座位听到的到达序列,
// 再按可闻阈值与听觉容差判定:每一下鼓点在哪个时刻被听见、是否与绑定闪变一起被感知。

import { facade } from '../../facade';
import type { RehearsalData } from '../model/rehearsal';
import { MS_PER_M } from '../model/rehearsal';

export type SpotChoice = 'home' | 'alt';
export type RehearsalConfig = {
  spots: Record<string, SpotChoice>;   // 每只扬声器当前所在位置
  offsets: Record<string, number>;     // 每只扬声器的发声偏移 ms(负=提前)
  blocker: boolean;                    // 临时挡板是否在位
};

export type Arrival = {
  hitId: string; kind: 'direct' | 'echo';
  time: number;        // 到达时刻 s(演出时间轴)
  level: number;       // 0..1,已含遮挡衰减
  delayMs: number;     // 相对发声的延迟
  blocked: boolean;    // 直达声是否被立柱/挡板遮挡
};

export type FlashBinding = { hitId: string; cueId: string; flash: number };

export type FlashState = 'ok' | 'self' | 'echo' | 'silent';
// ok: 与本次鼓点一起被感知; self: 本次鼓点落在容差之外;
// echo: 上一声回响被误听成本次鼓点; silent: 该座位听不见本次鼓点。
export type FlashStatus = {
  binding: FlashBinding; state: FlashState; deltaMs: number;
  beat?: number;       // 本次鼓点被听见的时刻
  offender?: Arrival;  // 被误听的到达(上一声回响)
};

const COLUMN_KEEP = 0.3;  // 直达声穿立柱后的残余声级
const BLOCK_KEEP = 0.25;  // 直达声穿临时挡板后的残余声级

type Rect = { x0: number; z0: number; x1: number; z1: number; keep: number };

// 从立面模型推出平面遮挡矩形:立柱柱体 + (在位的)临时挡板。
export function planRects(blocker: boolean): Rect[] {
  const groups = new Map<string, { column: boolean; block: boolean; xs: number[]; zs: number[] }>();
  for (const surface of facade) {
    const base = surface.id.replace(/-(left|right|top)$/, '');
    const group = groups.get(base) ?? { column: false, block: false, xs: [], zs: [] };
    if (surface.kind === 'column') group.column = true;
    if (surface.movableBlock) group.block = true;
    for (const c of surface.corners) { group.xs.push(c.x); group.zs.push(c.z); }
    groups.set(base, group);
  }
  const rects: Rect[] = [];
  for (const g of groups.values()) {
    if (!g.column && !(g.block && blocker)) continue;
    rects.push({
      x0: Math.min(...g.xs), x1: Math.max(...g.xs),
      z0: Math.min(...g.zs), z1: Math.max(...g.zs),
      keep: g.column ? COLUMN_KEEP : BLOCK_KEEP,
    });
  }
  return rects;
}

function crosses(ax: number, az: number, bx: number, bz: number, r: Rect): boolean {
  let t0 = 0, t1 = 1;
  const axes: [number, number, number, number][] = [[ax, bx - ax, r.x0, r.x1], [az, bz - az, r.z0, r.z1]];
  for (const [p, d, lo, hi] of axes) {
    if (Math.abs(d) < 1e-9) { if (p < lo || p > hi) return false; continue; }
    let ta = (lo - p) / d, tb = (hi - p) / d;
    if (ta > tb) [ta, tb] = [tb, ta];
    t0 = Math.max(t0, ta); t1 = Math.min(t1, tb);
    if (t0 > t1) return false;
  }
  return t1 > 0 && t0 < 1;
}

// 某座位听到的全部到达(含低于可闻阈值的微弱反射),按时刻排序。
export function arrivalsAt(data: RehearsalData, cfg: RehearsalConfig, seatId: string): Arrival[] {
  const seat = data.seats.find(s => s.id === seatId);
  if (!seat) return [];
  const rects = planRects(cfg.blocker);
  const out: Arrival[] = [];
  for (const hit of data.hits) {
    const speaker = data.speakers.find(s => s.id === hit.speakerId);
    const path = data.paths.find(p => p.seatId === seatId && p.speakerId === hit.speakerId);
    if (!speaker || !path) continue;
    const spot = cfg.spots[speaker.id] === 'alt' && speaker.alt ? speaker.alt : speaker.home;
    const keep = rects.filter(r => crosses(spot.x, spot.z, seat.x, seat.z, r)).reduce((k, r) => k * r.keep, 1);
    const dist = Math.hypot(seat.x - spot.x, seat.z - spot.z);
    const homeDist = Math.hypot(seat.x - speaker.home.x, seat.z - speaker.home.z);
    const directDelay = dist * MS_PER_M;
    const shift = directDelay - path.direct.delay; // 切换位置后,各到达整体平移
    const emit = hit.time + (cfg.offsets[speaker.id] ?? 0) / 1000;
    const directLevel = Math.min(1, path.direct.level * (homeDist / Math.max(dist, 0.3))) * keep;
    out.push({ hitId: hit.id, kind: 'direct', time: emit + directDelay / 1000, level: directLevel, delayMs: directDelay, blocked: keep < 1 });
    for (const echo of path.echoes) {
      out.push({ hitId: hit.id, kind: 'echo', time: emit + (echo.delay + shift) / 1000, level: echo.level, delayMs: echo.delay + shift, blocked: false });
    }
  }
  return out.sort((a, b) => a.time - b.time);
}

// 听见的节拍 = 第一个不低于可闻阈值的到达;最先到的微弱反射不算数。
export function beatOf(arrivals: Arrival[], hitId: string, threshold: number): number | undefined {
  return arrivals.find(a => a.hitId === hitId && a.level >= threshold)?.time;
}

// 校验一个座位:每处绑定闪变是否与对应鼓点被一起感知。soloHit 用于"单独校验"。
export function evaluateSeat(data: RehearsalData, cfg: RehearsalConfig, seatId: string,
  bindings: FlashBinding[], soloHit?: string): FlashStatus[] {
  const audible = arrivalsAt(data, cfg, seatId).filter(a => a.level >= data.threshold && (!soloHit || a.hitId === soloHit));
  const tol = data.tolerance / 1000;
  return bindings.filter(b => !soloHit || b.hitId === soloHit).map(binding => {
    const beat = beatOf(audible, binding.hitId, data.threshold);
    const near = audible.filter(a => Math.abs(a.time - binding.flash) <= tol);
    if (near.length > 0) {
      const best = near.reduce((m, a) => Math.abs(a.time - binding.flash) < Math.abs(m.time - binding.flash) ? a : m);
      const own = best.hitId === binding.hitId;
      return { binding, state: own ? 'ok' : 'echo', deltaMs: Math.round((best.time - binding.flash) * 1000), beat, offender: own ? undefined : best };
    }
    if (beat !== undefined) return { binding, state: 'self', deltaMs: Math.round((beat - binding.flash) * 1000), beat };
    return { binding, state: 'silent', deltaMs: 0 };
  });
}

export type SeatReport = { seatId: string; statuses: FlashStatus[] };

export function evaluateAll(data: RehearsalData, cfg: RehearsalConfig, bindings: FlashBinding[]) {
  const seats: SeatReport[] = data.seats.map(seat => ({ seatId: seat.id, statuses: evaluateSeat(data, cfg, seat.id, bindings) }));
  const all = seats.flatMap(s => s.statuses);
  const ok = all.every(s => s.state === 'ok');
  const maxErr = all.reduce((m, s) => Math.max(m, Math.abs(s.deltaMs)), 0);
  return { seats, ok, maxErr };
}

// 第一次听错:按闪变时刻取最早的一处非 ok 状态。
export function firstMisheard(data: RehearsalData, report: { seats: SeatReport[] }) {
  const bad: { seatId: string; status: FlashStatus }[] = [];
  for (const seat of report.seats) {
    for (const status of seat.statuses) if (status.state !== 'ok') bad.push({ seatId: seat.seatId, status });
  }
  bad.sort((a, b) => a.status.binding.flash - b.status.binding.flash);
  return bad[0];
}
