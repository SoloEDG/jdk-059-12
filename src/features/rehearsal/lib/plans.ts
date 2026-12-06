// 声画到场排练 · 可行方案比较
// 方案甲:在容许提前量内安排扬声器发声(必要时提示切换位置);
// 方案乙:挪动未锁定的画面提示去贴合实测听觉。

import type { Cue } from '../../../shared/document';
import { SHOW_LENGTH } from '../../../shared/document';
import { clamp } from '../../../shared/numeric';
import type { RehearsalData } from '../model/rehearsal';
import type { FlashBinding, RehearsalConfig, SpotChoice } from './acoustics';
import { arrivalsAt, beatOf, evaluateAll } from './acoustics';

export type SpeakerPlan = {
  feasible: boolean;
  offsets: Record<string, number>; // 采用时各扬声器的发声偏移 ms
  maxErr: number;                  // 采用后残余最大偏差 ms
  hint?: string;                   // 不可行时,切换位置的建议
};

export type PictureMove = { cueId: string; delta: number }; // 秒
export type PicturePlan = {
  feasible: boolean;
  moves: PictureMove[];
  reason?: string;
};

function offsetsSearch(data: RehearsalData, cfg: RehearsalConfig, bindings: FlashBinding[]): SpeakerPlan {
  // 候选偏移:0,以及"让某座位某鼓点正好对上画面"所需的偏移(钳到容许范围内)。
  const candidates = new Map<string, Set<number>>(data.speakers.map(s => [s.id, new Set([0])]));
  for (const b of bindings) {
    const hit = data.hits.find(h => h.id === b.hitId);
    const speaker = hit && data.speakers.find(s => s.id === hit.speakerId);
    if (!hit || !speaker) continue;
    for (const seat of data.seats) {
      const beat = beatOf(arrivalsAt(data, cfg, seat.id), hit.id, data.threshold);
      if (beat === undefined) continue;
      const need = Math.round((b.flash - beat) * 1000);
      candidates.get(speaker.id)!.add(clamp(need, -speaker.maxLead, speaker.maxDelay));
    }
  }
  const speakers = data.speakers.map(s => ({ id: s.id, options: [...candidates.get(s.id)!] }));
  let best: { offsets: Record<string, number>; maxErr: number; cost: number } | undefined;
  const walk = (i: number, offsets: Record<string, number>) => {
    if (i === speakers.length) {
      const report = evaluateAll(data, { ...cfg, offsets }, bindings);
      if (!report.ok) return;
      const cost = Object.values(offsets).reduce((sum, v) => sum + Math.abs(v), 0);
      if (!best || report.maxErr < best.maxErr || (report.maxErr === best.maxErr && cost < best.cost)) {
        best = { offsets: { ...offsets }, maxErr: report.maxErr, cost };
      }
      return;
    }
    for (const value of speakers[i].options) walk(i + 1, { ...offsets, [speakers[i].id]: value });
  };
  walk(0, {});
  return best
    ? { feasible: true, offsets: best.offsets, maxErr: best.maxErr }
    : { feasible: false, offsets: {}, maxErr: 0 };
}

// 方案甲:当前位置下只用容许提前量/延后量;无解时试切换位置并给出建议。
export function planSpeakerEmit(data: RehearsalData, cfg: RehearsalConfig, bindings: FlashBinding[]): SpeakerPlan {
  const plan = offsetsSearch(data, cfg, bindings);
  if (plan.feasible) return plan;
  const variants: { spots: Record<string, SpotChoice>; names: string[] }[] = [];
  for (const speaker of data.speakers) {
    if (!speaker.alt) continue;
    variants.push({ spots: { ...cfg.spots, [speaker.id]: 'alt' }, names: [speaker.name + '→「' + speaker.alt.name + '」'] });
  }
  const alts = data.speakers.filter(s => s.alt);
  if (alts.length > 1) {
    variants.push({
      spots: Object.fromEntries(data.speakers.map(s => [s.id, s.alt ? 'alt' : (cfg.spots[s.id] ?? 'home')])) as Record<string, SpotChoice>,
      names: alts.map(s => s.name + '→「' + s.alt!.name + '」'),
    });
  }
  for (const variant of variants) {
    const retry = offsetsSearch(data, { ...cfg, spots: variant.spots }, bindings);
    if (retry.feasible) return { ...plan, hint: '提前量不足;若 ' + variant.names.join('、') + ' 可解。' };
  }
  if (cfg.blocker) {
    const retry = offsetsSearch(data, { ...cfg, blocker: false }, bindings);
    if (retry.feasible) return { ...plan, hint: (plan.hint ?? '提前量不足') + ' 撤除临时挡板可解。' };
  }
  return plan;
}

// 方案乙:把未锁定的画面提示挪到本次鼓点实际被听见的时刻;锁定的提示不能动。
export function planPictureMoves(data: RehearsalData, cfg: RehearsalConfig, bindings: FlashBinding[], cues: Cue[]): PicturePlan {
  const report = evaluateAll(data, cfg, bindings);
  const problems = bindings.filter(b => report.seats.some(s => s.statuses.some(st => st.binding === b && st.state !== 'ok')));
  if (problems.length === 0) return { feasible: true, moves: [] };
  const perProblem: { binding: FlashBinding; options: number[] }[] = [];
  for (const binding of problems) {
    const cue = cues.find(c => c.id === binding.cueId);
    if (!cue) return { feasible: false, moves: [], reason: '绑定的画面提示已不存在。' };
    if (cue.locked) return { feasible: false, moves: [], reason: '画面提示已锁定,不能挪动。' };
    const options: number[] = [];
    for (const seat of data.seats) {
      const arrivals = arrivalsAt(data, cfg, seat.id);
      const beat = beatOf(arrivals, binding.hitId, data.threshold);
      if (beat === undefined) return { feasible: false, moves: [], reason: '「' + seat.name + '」听不见本次鼓点,画面无处可挪。' };
      const start = Math.round(beat * 100) / 100;
      if (start >= 0 && cue.end + (start - cue.start) <= SHOW_LENGTH && !options.includes(start)) options.push(start);
    }
    if (options.length === 0) return { feasible: false, moves: [], reason: '可挪位置超出演出范围。' };
    perProblem.push({ binding, options });
  }
  let best: { moves: PictureMove[]; cost: number } | undefined;
  const walk = (i: number, moved: Map<string, number>) => {
    if (i === perProblem.length) {
      const adjusted = bindings.map(b => moved.has(b.cueId) ? { ...b, flash: moved.get(b.cueId)! } : b);
      const retry = evaluateAll(data, cfg, adjusted);
      if (!retry.ok) return;
      const moves: PictureMove[] = [...moved.entries()].map(([cueId, start]) => {
        const cue = cues.find(c => c.id === cueId)!;
        return { cueId, delta: Math.round((start - cue.start) * 100) / 100 };
      });
      const cost = moves.reduce((sum, m) => sum + Math.abs(m.delta), 0);
      if (!best || cost < best.cost) best = { moves, cost };
      return;
    }
    for (const start of perProblem[i].options) walk(i + 1, new Map(moved).set(perProblem[i].binding.cueId, start));
  };
  walk(0, new Map());
  return best ? { feasible: true, moves: best.moves } : { feasible: false, moves: [], reason: '两座位的听觉需求互相冲突,单一画面无法同时贴合。' };
}
