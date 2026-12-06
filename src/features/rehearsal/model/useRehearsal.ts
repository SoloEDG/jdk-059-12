import { useEffect, useMemo, useRef, useState } from 'react';
import type { Artwork, Cue, Region, Venue } from '../../../shared/document';
import { SHOW_LENGTH } from '../../../shared/document';
import { clamp } from '../../../shared/numeric';
import type { RehearsalConfig, SpotChoice } from '../lib/acoustics';
import { arrivalsAt, evaluateAll, evaluateSeat, firstMisheard } from '../lib/acoustics';
import { auditionSeat } from '../lib/audition';
import { planPictureMoves, planSpeakerEmit } from '../lib/plans';
import type { RehearsalData } from './rehearsal';
import { defaultRehearsal, parseRehearsal } from './rehearsal';

const round2 = (v: number) => Math.round(v * 100) / 100;

export function useRehearsal({ cues, setCues, regions, artworks, clock, view, setView, setMessage }: {
  cues: Cue[]; setCues: (fn: (list: Cue[]) => Cue[]) => void;
  regions: Region[]; artworks: Artwork[];
  clock: { time: number; seek: (value: number) => void };
  view: Venue; setView: (view: Venue) => void; setMessage: (message: string) => void;
}) {
  const [data, setData] = useState<RehearsalData>(defaultRehearsal);
  const [seatId, setSeatId] = useState(defaultRehearsal.seats[0].id);
  const [spots, setSpots] = useState<Record<string, SpotChoice>>({});
  const [offsets, setOffsets] = useState<Record<string, number>>({});
  const cfg: RehearsalConfig = { spots, offsets, blocker: view.blocker };

  const seat = data.seats.find(s => s.id === seatId) ?? data.seats[0];
  const bindings = useMemo(() => data.hits.flatMap(hit => {
    const cue = cues.find(c => c.id === hit.cueId);
    return cue ? [{ hitId: hit.id, cueId: cue.id, flash: cue.start }] : [];
  }), [data.hits, cues]);
  const report = useMemo(() => evaluateAll(data, cfg, bindings), [data, spots, offsets, view.blocker, bindings]); // eslint-disable-line react-hooks/exhaustive-deps
  const arrivals = useMemo(() => arrivalsAt(data, cfg, seat.id), [data, spots, offsets, view.blocker, seat.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const solo = useMemo(() => data.hits.map(hit => ({ hit, status: evaluateSeat(data, cfg, seat.id, bindings, hit.id)[0] })),
    [data, spots, offsets, view.blocker, seat.id, bindings]); // eslint-disable-line react-hooks/exhaustive-deps
  const speakerPlan = useMemo(() => planSpeakerEmit(data, cfg, bindings), [data, spots, offsets, view.blocker, bindings]); // eslint-disable-line react-hooks/exhaustive-deps
  const picturePlan = useMemo(() => planPictureMoves(data, cfg, bindings, cues), [data, spots, offsets, view.blocker, bindings, cues]); // eslint-disable-line react-hooks/exhaustive-deps
  const misheard = firstMisheard(data, report);

  // 换掉挡板后自动重验。
  const lastBlocker = useRef(view.blocker);
  useEffect(() => {
    if (lastBlocker.current === view.blocker) return;
    lastBlocker.current = view.blocker;
    setMessage((view.blocker ? '已装回临时挡板' : '已撤除临时挡板') + ',重验:' + (report.ok ? '各座位声画同步。' : '仍存在误听,见声画排练。'));
  }, [view.blocker, report.ok, setMessage]);

  function cueName(cueId: string) {
    const cue = cues.find(c => c.id === cueId);
    if (!cue) return cueId;
    const region = regions.find(r => r.id === cue.regionId);
    const artwork = artworks.find(a => a.id === cue.artworkId);
    return (region?.name ?? cue.regionId) + ' · ' + (artwork?.name ?? cue.artworkId);
  }

  function selectSeat(id: string) {
    const target = data.seats.find(s => s.id === id);
    if (!target) return;
    setSeatId(id);
    setView({ ...view, angle: target.angle, elevation: target.elevation }); // 指示点不动,只换座位与机位
    setMessage('已切到「' + target.name + '」试听,指示点与画面保持实播。');
  }
  function setSpot(speakerId: string, spot: SpotChoice) {
    setSpots(current => ({ ...current, [speakerId]: spot }));
  }
  function setOffset(speakerId: string, value: number) {
    const speaker = data.speakers.find(s => s.id === speakerId);
    if (!speaker || !Number.isFinite(value)) return;
    setOffsets(current => ({ ...current, [speakerId]: clamp(Math.round(value), -speaker.maxLead, speaker.maxDelay) }));
  }
  function setMaxLead(speakerId: string, value: number) {
    if (!Number.isFinite(value)) return;
    setData(current => ({ ...current, speakers: current.speakers.map(s => s.id === speakerId ? { ...s, maxLead: clamp(Math.round(value), 0, 200) } : s) }));
  }
  function setTolerance(value: number) {
    if (!Number.isFinite(value)) return;
    setData(current => ({ ...current, tolerance: clamp(Math.round(value), 20, 300) }));
  }
  function rebind(hitId: string, cueId: string) {
    setData(current => ({ ...current, hits: current.hits.map(h => h.id === hitId ? { ...h, cueId } : h) }));
  }
  function toggleLock(cueId: string) {
    setCues(list => list.map(cue => cue.id === cueId ? { ...cue, locked: !cue.locked } : cue));
  }
  function applySpeakerPlan() {
    if (!speakerPlan.feasible) return;
    setOffsets(speakerPlan.offsets);
    setMessage('已按扬声器方案发声:' + data.speakers.map(s => s.name + ' ' + (speakerPlan.offsets[s.id] ?? 0) + 'ms').join(','));
  }
  function applyPicturePlan() {
    if (!picturePlan.feasible) return;
    const moves = picturePlan.moves;
    setCues(list => list.map(cue => {
      const move = moves.find(m => m.cueId === cue.id);
      if (!move) return cue;
      const start = round2(clamp(cue.start + move.delta, 0, SHOW_LENGTH - 0.1));
      return { ...cue, start, end: round2(clamp(cue.end + move.delta, start + 0.1, SHOW_LENGTH)) };
    }));
    setMessage('已挪动未锁画面提示:' + moves.map(m => cueName(m.cueId) + ' ' + (m.delta >= 0 ? '+' : '') + m.delta.toFixed(2) + 's').join(','));
  }
  async function importMeasurement(file: File) {
    try {
      const parsed = parseRehearsal(JSON.parse(await file.text()), data);
      setData(parsed);
      setSpots({});
      setOffsets({});
      if (!parsed.seats.some(s => s.id === seatId)) setSeatId(parsed.seats[0].id);
      setMessage('已导入 ' + parsed.paths.length + ' 组直达声/回声测量。');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '测量文件无法导入。');
    }
  }
  function resetSample() {
    setData(defaultRehearsal);
    setSpots({});
    setOffsets({});
    setSeatId(defaultRehearsal.seats[0].id);
    setMessage('已恢复示例测量。');
  }
  function audition() {
    auditionSeat(arrivals, bindings, data.threshold);
    setMessage('试听「' + seat.name + '」:直达声/回响与闪变参考声。');
  }

  return {
    data, seat, seatId, selectSeat, cfg, bindings, arrivals, report, solo, misheard,
    speakerPlan, picturePlan, cueName, setSpot, setOffset, setMaxLead, setTolerance, rebind, toggleLock,
    applySpeakerPlan, applyPicturePlan, importMeasurement, resetSample, audition,
    time: clock.time, seek: clock.seek, cues,
  };
}

export type Rehearsal = ReturnType<typeof useRehearsal>;
