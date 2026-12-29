import { useState } from 'react';
import type { EditOp, Region } from '../../../../packages/core/types';

export function RegionEditor({ op, busy, onSave }: { op: EditOp; busy: boolean; onSave: (region: Region) => Promise<unknown> }) {
  const [region, setRegion] = useState<Region>(op.region ?? { x: 0.12, y: 0.16, w: 0.76, h: 0.22 });
  const valid = Object.values(region).every(Number.isFinite) && region.x >= 0 && region.y >= 0 && region.w >= 0.02 && region.h >= 0.02 && region.x + region.w <= 1.000001 && region.y + region.h <= 1.000001;
  return <form className="region-editor" onSubmit={e => { e.preventDefault(); if (valid) void onSave(region); }}>
    <div className="region-presets"><button type="button" disabled={busy} onClick={() => setRegion({ x: 0.68, y: 0.05, w: 0.27, h: 0.27 })}>오른쪽 위</button><button type="button" disabled={busy} onClick={() => setRegion({ x: 0.3, y: 0.3, w: 0.4, h: 0.4 })}>가운데</button><button type="button" disabled={busy} onClick={() => setRegion({ x: 0.1, y: 0.72, w: 0.8, h: 0.2 })}>아래쪽</button></div>
    <div className="region-fields">{([['x','왼쪽'],['y','위'],['w','너비'],['h','높이']] as const).map(([key,label]) => <label key={key}>{label}<div><input aria-label={`오버레이 ${label} 비율`} type="number" min={key === 'w' || key === 'h' ? 2 : 0} max="100" step="any" disabled={busy} value={Number.isFinite(region[key]) ? +(region[key] * 100).toFixed(2) : ''} onChange={e => setRegion(previous => ({ ...previous, [key]: e.target.value === '' ? NaN : Number(e.target.value) / 100 }))}/><span>%</span></div></label>)}</div>
    {!valid ? <p className="region-warning">영상 안에 들어오도록 위치와 크기를 조절하세요.</p> : null}
    <div className="region-save"><small>변경하면 다시 승인해야 합니다.</small><button className="outline-mint" disabled={busy || !valid}>배치 저장</button></div>
  </form>;
}
