import { FileAudio, Package, X } from 'lucide-react';
import type { Attachment } from '../../../../packages/core/types';

export function AssetDrawer({ attachments, editingMode, onClose }: { attachments: Attachment[]; editingMode: boolean; onClose: () => void }) {
  return <div className="drawer-scrim" onClick={onClose}><section className="asset-drawer" role="dialog" aria-modal="true" aria-label="에셋 보관함" onClick={e => e.stopPropagation()}><div className="panel-heading"><h2>에셋 보관함</h2><button className="quiet" onClick={onClose} aria-label="에셋 보관함 닫기"><X size={18}/></button></div><p className="subtle">참고 자료와 영상에 넣을 에셋을 구분합니다.</p>{attachments.length === 0 ? <p>요청 작성 영역에서 이미지를 첨부하거나 음성을 녹음하세요.</p> : attachments.map(a => <a className="asset-row" href={a.mediaUrl} target="_blank" rel="noreferrer" key={a.id}>{a.mimeType.startsWith('image/') ? <img src={a.mediaUrl} alt=""/> : a.mimeType.startsWith('audio/') ? <FileAudio size={24}/> : <Package size={24}/>}<div><strong>{a.name}</strong><small>{a.role === 'reference' ? '스타일 참고' : a.role === 'insert' ? '영상에 삽입' : editingMode ? '편집 지시 음성' : '음성 피드백'}</small></div></a>)}</section></div>;
}
