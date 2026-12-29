import { Download, Film, X } from 'lucide-react';
import type { Version } from '../../../../packages/core/types';
import type { ClipWorkspace } from '../useTimelineClips';

interface Props {
  version: Version;
  clips: ClipWorkspace;
  disabled: boolean;
  /** Why no file may be made yet, in the words to show. */
  blocked?: string;
}

/** The one place that makes a file. Everything can be watched without it, so it is only needed to hand the video on. */
export function VideoExport({ version, clips, disabled, blocked }: Props) {
  const { render } = clips, laid = clips.items.length > 0, fresh = render && !clips.renderStale ? render : null;
  if (render?.status === 'running') return <span className="video-export">
    <span className="video-export-progress" role="status"><i style={{ width: `${render.progress}%` }} aria-hidden="true"/><span>만드는 중 {render.progress}%</span></span>
    <button type="button" className="video-export-cancel" aria-label="MP4 만들기 취소" title="만들기 취소" onClick={clips.onCancelRender}><X size={15}/></button>
  </span>;
  if (clips.uploading || clips.startingRender) return <span className="video-export">
    <button type="button" className="secondary" disabled><Film size={15}/>{clips.uploading ? '클립 추가 중' : 'MP4 준비 중'}</button>
  </span>;
  const file = !version.live && !laid ? version.number === 1 ? null : `${version.mediaUrl}?download=1` : fresh?.status === 'completed' && fresh.mediaUrl ? `${fresh.mediaUrl}?download=1` : undefined;
  // The untouched original is the file the person already has.
  if (file === null) return null;
  if (file) return <span className="video-export"><a className="secondary" data-ready="true" href={file} download title="지금 보는 그대로의 영상 파일을 받습니다."><Download size={15}/>MP4 받기</a></span>;
  return <span className="video-export"><button type="button" className="secondary" disabled={disabled || Boolean(blocked)} onClick={clips.onRender}
    title={blocked || (render?.status === 'completed' ? '그사이 바뀐 내용으로 다시 만듭니다. 미리보기에는 필요 없습니다.' : '지금 보는 그대로 한 파일로 만듭니다. 미리보기에는 필요 없습니다.')}><Film size={15}/>MP4 만들기</button></span>;
}
