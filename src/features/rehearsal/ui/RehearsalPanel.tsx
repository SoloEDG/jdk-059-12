import { useRef } from 'react';
import { AlertTriangle, Armchair, Check, FileUp, RotateCcw, Volume2 } from 'lucide-react';
import { SHOW_LENGTH } from '../../../shared/document';
import type { Arrival, FlashStatus } from '../lib/acoustics';
import type { Rehearsal } from '../model/useRehearsal';

const HIT_COLORS = ['#9cd6ff', '#ffc59a', '#b8e6a0', '#e3a6d8'];
const STATE_TEXT: Record<FlashStatus['state'], string> = {
  ok: '同步', self: '本次鼓点偏出容差', echo: '误听成上一声回响', silent: '听不见本次鼓点',
};
const STATE_COLOR: Record<FlashStatus['state'], string> = {
  ok: '#9fe6b0', self: '#ffc46b', echo: '#ff8f7d', silent: '#b1a4a4',
};

function Strip({ rehearsal }: { rehearsal: Rehearsal }) {
  const { data, arrivals, bindings, report, seat, time, seek } = rehearsal;
  const statuses = report.seats.find(s => s.seatId === seat.id)?.statuses ?? [];
  const times = [...arrivals.map(a => a.time), ...bindings.map(b => b.flash), ...data.hits.map(h => h.time)];
  if (times.length === 0) return null;
  const t0 = Math.min(...times) - 0.1;
  const t1 = Math.max(...arrivals.filter(a => a.level >= data.threshold).map(a => a.time), ...bindings.map(b => b.flash)) + 0.12;
  const X = (t: number) => 88 + (t - t0) / (t1 - t0) * 564;
  const rowY = (i: number) => 66 + i * 44;
  const H = 66 + data.hits.length * 44 + 16;
  const offenders = statuses.filter(s => s.offender).map(s => s.offender as Arrival);
  const beats = data.hits.map(hit => arrivals.find(a => a.hitId === hit.id && a.level >= data.threshold));
  const ticks: number[] = [];
  for (let t = Math.ceil(t0 * 2) / 2; t <= t1; t += 0.5) ticks.push(t);
  return <svg className="reh-strip" viewBox={'0 0 660 ' + H} role="img" aria-label="座位到达序列与闪变对照"
    onClick={event => {
      const rect = event.currentTarget.getBoundingClientRect();
      const vx = (event.clientX - rect.left) / rect.width * 660;
      seek(Math.min(Math.max(t0 + (vx - 88) / 564 * (t1 - t0), 0), SHOW_LENGTH));
    }}>
    {ticks.map(t => <g key={t}>
      <line x1={X(t)} y1={12} x2={X(t)} y2={H - 14} className="reh-grid" />
      <text x={X(t)} y={H - 3} className="reh-tick">{t.toFixed(1)}s</text>
    </g>)}
    <text x={6} y={33} className="reh-row-label">画面闪变</text>
    {bindings.map((b, i) => {
      const status = statuses.find(s => s.binding === b);
      const cue = rehearsal.cues.find(c => c.id === b.cueId);
      return <g key={b.hitId + b.cueId}>
        <path d={'M ' + X(b.flash) + ' 20 l 6.5 11 l -13 0 z'} fill={status ? STATE_COLOR[status.state] : '#b1a4a4'}
          fillOpacity={cue?.locked ? 1 : 0.25} stroke={status ? STATE_COLOR[status.state] : '#b1a4a4'} strokeWidth={1.4} />
        {i === 0 && <text x={X(b.flash)} y={14} className="reh-tick" textAnchor="middle">{b.flash.toFixed(2)}s</text>}
      </g>;
    })}
    {data.hits.map((hit, i) => {
      const y = rowY(i);
      const color = HIT_COLORS[i % HIT_COLORS.length];
      const beat = beats[i];
      return <g key={hit.id}>
        <text x={6} y={y - 20} className="reh-row-label">{hit.name}</text>
        <text x={6} y={y - 8} className="reh-row-sub">{hit.time.toFixed(2)}s 固定</text>
        <line x1={88} y1={y + 4} x2={652} y2={y + 4} className="reh-baseline" />
        {arrivals.filter(a => a.hitId === hit.id).map((a, j) => {
          const audible = a.level >= data.threshold;
          return <line key={j} x1={X(a.time)} y1={y} x2={X(a.time)} y2={y - 8 - 30 * Math.min(1, a.level)}
            stroke={color} strokeWidth={a.kind === 'direct' ? 2.6 : 1.6}
            strokeDasharray={audible ? undefined : '3 3'} strokeOpacity={audible ? 1 : 0.35} />;
        })}
        {beat && <circle cx={X(beat.time)} cy={y - 44} r={4} fill="none" stroke="#ffaf82" strokeWidth={1.6}>
          <title>听见的节拍 {beat.time.toFixed(3)}s</title></circle>}
        {offenders.filter(o => o.hitId === hit.id).map((o, j) =>
          <circle key={j} cx={X(o.time)} cy={y - 44} r={7} fill="none" stroke="#ff8f7d" strokeWidth={1.6}>
            <title>被误听的回响 {o.time.toFixed(3)}s</title></circle>)}
      </g>;
    })}
    {time >= t0 && time <= t1 && <line x1={X(time)} y1={10} x2={X(time)} y2={H - 14} className="reh-playhead" />}
  </svg>;
}

export function RehearsalPanel({ rehearsal }: { rehearsal: Rehearsal }) {
  const r = rehearsal;
  const input = useRef<HTMLInputElement>(null);
  const statuses = r.report.seats.find(s => s.seatId === r.seat.id)?.statuses ?? [];
  const noPlan = !r.speakerPlan.feasible && !r.picturePlan.feasible;
  return <section className="panel rehearsal" aria-labelledby="rehearsal-heading">
    <div className="section-heading"><h2 id="rehearsal-heading">声画到场排练</h2>
      <div className="timeline-actions">
        <button className="subtle" onClick={r.audition}><Volume2 size={15} />试听此座</button>
        <button className="subtle" onClick={() => input.current?.click()}><FileUp size={15} />导入测量</button>
        <input ref={input} aria-label="导入测量" hidden type="file" accept="application/json,.json" onChange={event => {
          const file = event.currentTarget.files?.[0];
          if (file) void r.importMeasurement(file);
          event.currentTarget.value = '';
        }} />
        <button className="subtle" onClick={r.resetSample}><RotateCcw size={15} />恢复示例</button>
      </div>
    </div>
    <div className="reh-seats" role="group" aria-label="试听座位">
      {r.data.seats.map(seat => {
        const ok = r.report.seats.find(s => s.seatId === seat.id)?.statuses.every(s => s.state === 'ok');
        return <button key={seat.id} className="subtle" aria-pressed={seat.id === r.seat.id} onClick={() => r.selectSeat(seat.id)}>
          <Armchair size={14} />{seat.name}{ok ? ' ✓' : ' ✗'}</button>;
      })}
      <span className="reh-seat-note">同一指示点换座,画面为该处实播</span>
      <label className="reh-tolerance">听觉容差
        <input aria-label="听觉容差" type="number" min={20} max={300} step={5} value={r.data.tolerance}
          onChange={event => r.setTolerance(event.currentTarget.valueAsNumber)} />ms
      </label>
    </div>
    <Strip rehearsal={r} />
    <p className="reh-legend">△ 闪变(空心=未锁定) · 竖线=声到达(淡色低于可闻阈值) · 橙圈=听见的节拍 · 红圈=被误听的回响</p>

    <div className="reh-columns">
      <div>
        <h3 className="reh-subhead">鼓点 ↔ 需一起感知的闪变</h3>
        <ul className="reh-list">
          {r.data.hits.map(hit => {
            const cue = r.cues.find(c => c.id === hit.cueId);
            const status = statuses.find(s => s.binding.hitId === hit.id);
            const solo = r.solo.find(s => s.hit.id === hit.id)?.status;
            return <li key={hit.id} className="reh-binding">
              <strong>{hit.name} <span>{hit.time.toFixed(2)}s 固定</span></strong>
              <select aria-label={hit.name + '绑定闪变'} value={hit.cueId} onChange={event => r.rebind(hit.id, event.target.value)}>
                {r.cues.slice().sort((a, b) => a.start - b.start).map(c =>
                  <option key={c.id} value={c.id}>{r.cueName(c.id)} @{c.start.toFixed(2)}s</option>)}
              </select>
              {cue && <label className="reh-lock"><input type="checkbox" checked={!!cue.locked}
                onChange={() => r.toggleLock(cue.id)} />锁</label>}
              <span className="reh-chip" title="该鼓点单独播放时与画面的偏差">
                单独{solo?.state === 'ok' ? '✓' : '✗'}{solo ? ' Δ' + (solo.deltaMs >= 0 ? '+' : '') + solo.deltaMs + 'ms' : ''}</span>
              <span className="reh-chip" style={{ color: status ? STATE_COLOR[status.state] : undefined }}
                title="同一段内所有鼓点一起播放时">{status ? STATE_TEXT[status.state] : '未绑定'}</span>
            </li>;
          })}
        </ul>
        <h3 className="reh-subhead">扬声器录入</h3>
        <ul className="reh-list">
          {r.data.speakers.map(speaker => {
            const path = r.data.paths.find(p => p.seatId === r.seat.id && p.speakerId === speaker.id);
            return <li key={speaker.id} className="reh-speaker">
              <strong>{speaker.name}</strong>
              <select aria-label={speaker.name + '位置'} value={r.cfg.spots[speaker.id] ?? 'home'}
                onChange={event => r.setSpot(speaker.id, event.target.value as 'home' | 'alt')}>
                <option value="home">{speaker.home.name}</option>
                {speaker.alt && <option value="alt">{speaker.alt.name}</option>}
              </select>
              <label>提前量<input aria-label={speaker.name + '容许提前量'} type="number" min={0} max={200} step={5}
                value={speaker.maxLead} onChange={event => r.setMaxLead(speaker.id, event.currentTarget.valueAsNumber)} />ms</label>
              <label>偏移<input aria-label={speaker.name + '发声偏移'} type="number" step={5}
                value={r.cfg.offsets[speaker.id] ?? 0} onChange={event => r.setOffset(speaker.id, event.currentTarget.valueAsNumber)} />ms</label>
              <span className="reh-echoes">{path ? '回声 ' + path.echoes.length + ' 组 · 直达 ' + path.direct.delay.toFixed(1) + 'ms' : '此座无测量'}</span>
            </li>;
          })}
        </ul>
      </div>
      <div>
        <h3 className="reh-subhead">可行方案比较</h3>
        <div className="reh-plan">
          <strong>方案甲 · 安排扬声器发声</strong>
          {r.speakerPlan.feasible ? <>
            <p>{r.data.speakers.map(s => s.name + ' ' + (r.speakerPlan.offsets[s.id] ?? 0) + 'ms').join(',')}(提前量内),残余 ≤{r.speakerPlan.maxErr}ms</p>
            <button className="subtle" onClick={r.applySpeakerPlan}><Check size={14} />采用</button>
          </> : <p className="reh-bad">不可行:容许提前量内无法对齐。{r.speakerPlan.hint}</p>}
        </div>
        <div className="reh-plan">
          <strong>方案乙 · 挪动未锁画面提示</strong>
          {r.picturePlan.feasible ? <>
            <p>{r.picturePlan.moves.length === 0 ? '当前无需挪动。'
              : r.picturePlan.moves.map(m => r.cueName(m.cueId) + ' ' + (m.delta >= 0 ? '+' : '') + m.delta.toFixed(2) + 's').join(',')}</p>
            {r.picturePlan.moves.length > 0 && <button className="subtle" onClick={r.applyPicturePlan}><Check size={14} />采用</button>}
          </> : <p className="reh-bad">不可行:{r.picturePlan.reason}</p>}
        </div>
        {r.report.ok
          ? <p className="reh-ok"><Check size={14} />各座位声画同步,排练通过。</p>
          : r.misheard && <p className="reh-verdict"><AlertTriangle size={14} />
            {noPlan && '固定鼓点与实测容差之间无解。'}
            第一次听错 @{r.data.seats.find(s => s.id === r.misheard.seatId)?.name} {r.misheard.status.binding.flash.toFixed(2)}s:
            听到的是{r.misheard.status.state === 'echo' ? '上一声回响' : '本次鼓点'}
            {r.misheard.status.offender && '(' + (r.data.hits.find(h => h.id === r.misheard.status.offender!.hitId)?.name ?? '') +
              (r.misheard.status.offender.kind === 'direct' ? '的直达声' : '的 ' + Math.round(r.misheard.status.offender.delayMs) + 'ms 回响') + ')'}
            {r.misheard.status.state === 'self' && '(偏差 ' + r.misheard.status.deltaMs + 'ms,超出容差)'}
            {r.misheard.status.state === 'silent' && '(该座位听不见它)'}
          </p>}
      </div>
    </div>
  </section>;
}
