// 声画到场排练 · 数据模型
// 座位、扬声器(容许提前量/切换位置)、鼓点(需固定的音乐提示)与导入的直达声/回声测量。

export type Echo = { delay: number; level: number }; // delay: 发声后毫秒; level: 0..1 相对声级

export type Seat = {
  id: string; name: string;
  x: number; z: number;          // 平面图坐标(米),立面在 z≈0,观众席在 +z
  angle: number; elevation: number; // 切换到该座位时采用的实播机位
};

export type SpeakerSpot = { name: string; x: number; z: number };

export type Speaker = {
  id: string; name: string;
  maxLead: number;               // 容许提前量 ms(可提前发声的上限)
  maxDelay: number;              // 容许延后量 ms
  home: SpeakerSpot;             // 原位
  alt?: SpeakerSpot;             // 切换位置
};

export type DrumHit = {
  id: string; name: string;
  time: number;                  // 秒,音乐提示固定不动
  speakerId: string;             // 由哪只扬声器发声
  cueId: string;                 // 要与之一同感知的投影闪变(提示起点)
};

export type MeasuredPath = {
  seatId: string; speakerId: string;
  direct: Echo;                  // 直达声测量(扬声器在原位时)
  echoes: Echo[];                // 回声/重复回声测量
};

export type RehearsalData = {
  seats: Seat[]; speakers: Speaker[]; hits: DrumHit[]; paths: MeasuredPath[];
  threshold: number;             // 可闻阈值:低于此声级的到达不作为听见的节拍
  tolerance: number;             // 听觉容差 ms:声画被感知为一起的窗口
};

export const MS_PER_M = 1000 / 343;

// 示例测量:同一记鼓点在中广场与柱后两座位的直达声与回声。
// 柱后座位紧贴右立柱,东侧主扬声器又隔着临时挡板,直达声容易被结构挡住。
export const defaultRehearsal: RehearsalData = {
  threshold: 0.3,
  tolerance: 90,
  seats: [
    { id: 'plaza', name: '中广场', x: 0, z: 9.5, angle: 0, elevation: 4 },
    { id: 'behind', name: '柱后', x: 3.7, z: 1.35, angle: 16, elevation: 1 },
  ],
  speakers: [
    {
      id: 'west', name: '西侧主扬声器', maxLead: 25, maxDelay: 60,
      home: { name: '原位 · 台口', x: -5.6, z: 0.5 },
      alt: { name: '切换位 · 挑台前移', x: -5.6, z: 1.8 },
    },
    {
      id: 'east', name: '东侧主扬声器', maxLead: 25, maxDelay: 60,
      home: { name: '原位 · 挡板后', x: 5.8, z: 0.5 },
      alt: { name: '切换位 · 挡板前', x: 4.6, z: 2 },
    },
  ],
  hits: [
    { id: 'hit-a', name: '开场鼓', time: 1.14, speakerId: 'west', cueId: 'source-window-3' },
    { id: 'hit-b', name: '回应鼓', time: 1.9, speakerId: 'east', cueId: 'source-window-5' },
  ],
  paths: [
    { seatId: 'plaza', speakerId: 'west', direct: { delay: 30.9, level: 0.75 },
      echoes: [{ delay: 36, level: 0.18 }, { delay: 80, level: 0.42 }, { delay: 380, level: 0.3 }, { delay: 760, level: 0.22 }] },
    { seatId: 'plaza', speakerId: 'east', direct: { delay: 31.2, level: 0.75 },
      echoes: [{ delay: 34, level: 0.16 }, { delay: 84, level: 0.4 }, { delay: 392, level: 0.31 }, { delay: 772, level: 0.24 }] },
    { seatId: 'behind', speakerId: 'west', direct: { delay: 27.2, level: 0.86 },
      echoes: [{ delay: 60, level: 0.5 }, { delay: 440, level: 0.34 }, { delay: 780, level: 0.33 }] },
    { seatId: 'behind', speakerId: 'east', direct: { delay: 6.6, level: 1 },
      echoes: [{ delay: 70, level: 0.55 }, { delay: 450, level: 0.36 }, { delay: 830, level: 0.28 }] },
  ],
};

function echoOf(raw: unknown, label: string): Echo {
  const e = raw as Partial<Echo> | undefined;
  if (!e || !Number.isFinite(e.delay) || !Number.isFinite(e.level)) throw new Error(label + ' 缺少 delay/level 数值。');
  return { delay: Number(e.delay), level: Math.max(0, Math.min(1, Number(e.level))) };
}

// 导入测量:JSON 可整体或部分替换当前排练数据,缺省字段沿用现有值。
export function parseRehearsal(raw: unknown, base: RehearsalData): RehearsalData {
  if (typeof raw !== 'object' || raw === null) throw new Error('测量文件不是有效的 JSON 对象。');
  const src = raw as Record<string, unknown>;
  const next: RehearsalData = { ...base, seats: base.seats.slice(), speakers: base.speakers.slice(), hits: base.hits.slice(), paths: base.paths.slice() };
  if (src.threshold !== undefined) {
    if (!Number.isFinite(src.threshold)) throw new Error('threshold 需为数值。');
    next.threshold = Number(src.threshold);
  }
  if (src.tolerance !== undefined) {
    if (!Number.isFinite(src.tolerance)) throw new Error('tolerance 需为数值(毫秒)。');
    next.tolerance = Number(src.tolerance);
  }
  if (src.seats !== undefined) {
    if (!Array.isArray(src.seats) || src.seats.length === 0) throw new Error('seats 需为非空数组。');
    next.seats = src.seats.map((s, i) => {
      const o = s as Partial<Seat>;
      if (!o?.id || !Number.isFinite(o.x) || !Number.isFinite(o.z)) throw new Error('座位 ' + (i + 1) + ' 需含 id/x/z。');
      return { id: String(o.id), name: String(o.name ?? o.id), x: Number(o.x), z: Number(o.z),
        angle: Number.isFinite(o.angle) ? Number(o.angle) : 0, elevation: Number.isFinite(o.elevation) ? Number(o.elevation) : 4 };
    });
  }
  if (src.speakers !== undefined) {
    if (!Array.isArray(src.speakers) || src.speakers.length === 0) throw new Error('speakers 需为非空数组。');
    next.speakers = src.speakers.map((s, i) => {
      const o = s as Partial<Speaker>;
      if (!o?.id || !o.home || !Number.isFinite(o.home.x) || !Number.isFinite(o.home.z)) throw new Error('扬声器 ' + (i + 1) + ' 需含 id 与 home{x,z}。');
      return {
        id: String(o.id), name: String(o.name ?? o.id),
        maxLead: Number.isFinite(o.maxLead) ? Number(o.maxLead) : 25,
        maxDelay: Number.isFinite(o.maxDelay) ? Number(o.maxDelay) : 60,
        home: { name: String(o.home.name ?? '原位'), x: Number(o.home.x), z: Number(o.home.z) },
        alt: o.alt && Number.isFinite(o.alt.x) && Number.isFinite(o.alt.z)
          ? { name: String(o.alt.name ?? '切换位'), x: Number(o.alt.x), z: Number(o.alt.z) } : undefined,
      };
    });
  }
  if (src.hits !== undefined) {
    if (!Array.isArray(src.hits)) throw new Error('hits 需为数组。');
    next.hits = src.hits.map((h, i) => {
      const o = h as Partial<DrumHit>;
      if (!o?.id || !Number.isFinite(o.time) || !o.speakerId || !o.cueId) throw new Error('鼓点 ' + (i + 1) + ' 需含 id/time/speakerId/cueId。');
      return { id: String(o.id), name: String(o.name ?? o.id), time: Number(o.time), speakerId: String(o.speakerId), cueId: String(o.cueId) };
    });
  }
  if (src.paths !== undefined) {
    if (!Array.isArray(src.paths)) throw new Error('paths 需为数组。');
    next.paths = src.paths.map((p, i) => {
      const o = p as Partial<MeasuredPath>;
      if (!o?.seatId || !o.speakerId) throw new Error('测量 ' + (i + 1) + ' 需含 seatId/speakerId。');
      return { seatId: String(o.seatId), speakerId: String(o.speakerId),
        direct: echoOf(o.direct, '测量 ' + (i + 1) + ' 直达声'),
        echoes: Array.isArray(o.echoes) ? o.echoes.map((e, j) => echoOf(e, '测量 ' + (i + 1) + ' 回声 ' + (j + 1))) : [] };
    });
  }
  for (const hit of next.hits) {
    if (!next.speakers.some(s => s.id === hit.speakerId)) throw new Error('鼓点「' + hit.name + '」指向不存在的扬声器 ' + hit.speakerId + '。');
  }
  for (const path of next.paths) {
    if (!next.seats.some(s => s.id === path.seatId)) throw new Error('测量指向不存在的座位 ' + path.seatId + '。');
    if (!next.speakers.some(s => s.id === path.speakerId)) throw new Error('测量指向不存在的扬声器 ' + path.speakerId + '。');
  }
  return next;
}
