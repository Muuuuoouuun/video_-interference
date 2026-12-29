import { Keyboard, ShieldCheck } from 'lucide-react';
import type { AppState } from '../../../../packages/core/types';
import type { AppCommands } from './commands';

export function StatusBar({ state: data, editingMode, approvedCount, command }: { state: AppState; editingMode: boolean; approvedCount: number; command: AppCommands }) {
  return <footer className="status-bar"><div><ShieldCheck size={17}/>원본 보존<button className="quiet shortcut-trigger" title="단축키 (?)" onClick={command.openHelp}><Keyboard size={15}/>단축키</button></div><div className="status-shortcuts" aria-label="주요 단축키"><span><kbd>Space</kbd> 재생</span><span><kbd>J</kbd><kbd>L</kbd> 5초</span><span><kbd>←</kbd><kbd>→</kbd> 1프레임 <small>(Shift 1초)</small></span><span><kbd>I</kbd><kbd>O</kbd> 구간</span><span><kbd>↑</kbd><kbd>↓</kbd> 피드백 이동</span><span><kbd>C</kbd> 피드백 쓰기</span><span><kbd>Enter</kbd> 저장</span></div><div><span className="status-media">{data.asset.width} × {data.asset.height} · 30 fps</span><span>피드백·메모 {data.comments.length}개</span>{editingMode ? <span>승인 {approvedCount}개</span> : <span>로컬 자료 준비</span>}</div></footer>;
}
