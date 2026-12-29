import type { Action } from './registry';

const FPS = 30;
export interface PlayerActionContext {
  /** Saving, recording or attaching: the scene has to stay. */
  locked: boolean;
  /** A saved feedback is on screen, so the range is not the draft's own. */
  readOnly: boolean;
  /** Places on the joined timeline. */
  lastPosition: number;
  readPosition: () => number;
  seekPosition: (position: number) => void;
  togglePlayback: () => void;
  stepPlaybackRate: (direction: number) => void;
  toggleMuted: () => void;
  openTimecode: () => void;
  isFullscreen: () => boolean;
  toggleFullscreen: () => void;
  zoomPicture: (direction: number) => void;
  fitPicture: () => void;
  toggleHand: () => void;
  toggleMarker: () => void;
  seekMarker: (direction: -1 | 1) => void;
  markRange: (edge: 'in' | 'out') => void;
  onCompose: () => void;
}

/** Everything the player and the time ruler do without a pointer. */
export function playerActions(at: PlayerActionContext): Action[] {
  const free = () => !at.locked, move = (frames: number) => () => at.seekPosition(at.readPosition() + frames);
  const actions: Action[] = [
    { id: 'play.toggle', group: 'play', label: '재생 / 일시 정지', keys: ['space', 'k'], run: at.togglePlayback },
    { id: 'play.previousFrame', group: 'play', label: '이전 프레임', row: '이전 / 다음 프레임', keys: ['arrowleft'], repeat: true, run: move(-1) },
    { id: 'play.nextFrame', group: 'play', label: '다음 프레임', row: '이전 / 다음 프레임', keys: ['arrowright'], repeat: true, run: move(1) },
    { id: 'play.backSecond', group: 'play', label: '1초 뒤로', row: '1초 이동', keys: ['shift+arrowleft'], repeat: true, run: move(-FPS) },
    { id: 'play.forwardSecond', group: 'play', label: '1초 앞으로', row: '1초 이동', keys: ['shift+arrowright'], repeat: true, run: move(FPS) },
    { id: 'play.back5', group: 'play', label: '5초 뒤로', row: '이전 / 다음 5초', keys: ['j'], repeat: true, run: move(-5 * FPS) },
    { id: 'play.forward5', group: 'play', label: '5초 앞으로', row: '이전 / 다음 5초', keys: ['l'], repeat: true, run: move(5 * FPS) },
    { id: 'play.start', group: 'play', label: '첫 프레임', row: '첫 / 마지막 프레임', keys: ['home'], run: () => at.seekPosition(0) },
    { id: 'play.end', group: 'play', label: '마지막 프레임', row: '첫 / 마지막 프레임', keys: ['end'], run: () => at.seekPosition(at.lastPosition) },
    { id: 'play.goTo', group: 'play', label: '시간 직접 입력 · 분:초 또는 초', keys: ['g'], run: at.openTimecode },
    { id: 'play.slower', group: 'play', label: '보기 배속 낮추기', row: '보기 배속 낮추기 / 높이기 (0.25–4×)', keys: ['['], run: () => at.stepPlaybackRate(-1) },
    { id: 'play.faster', group: 'play', label: '보기 배속 높이기', row: '보기 배속 낮추기 / 높이기 (0.25–4×)', keys: [']'], run: () => at.stepPlaybackRate(1) },
    { id: 'play.mute', group: 'play', label: '보기용 음소거', keys: ['m'], run: at.toggleMuted },
    { id: 'range.in', group: 'play', label: '구간 시작 지정', row: '구간 시작 / 끝 지정', keys: ['i'], when: () => !at.readOnly, run: () => at.markRange('in') },
    { id: 'range.out', group: 'play', label: '구간 끝 지정', row: '구간 시작 / 끝 지정', keys: ['o'], when: () => !at.readOnly, run: () => at.markRange('out') },
    { id: 'marker.toggle', group: 'play', label: '검수 마커 찍기 / 지우기', keys: ['b'], run: at.toggleMarker },
    { id: 'marker.previous', group: 'play', label: '이전 검수 마커', row: '이전 / 다음 검수 마커로 이동', keys: [','], run: () => at.seekMarker(-1) },
    { id: 'marker.next', group: 'play', label: '다음 검수 마커', row: '이전 / 다음 검수 마커로 이동', keys: ['.'], run: () => at.seekMarker(1) },
    { id: 'feedback.write', group: 'feedback', label: '현재 시점에 작성 · 작성 중인 초안으로 복귀', keys: ['c'], run: at.onCompose },
    { id: 'view.zoomIn', group: 'view', label: '영상 확대', row: '영상 확대 / 축소 (최대 400%)', keys: ['+', '='], repeat: true, run: () => at.zoomPicture(1) },
    { id: 'view.zoomOut', group: 'view', label: '영상 축소', row: '영상 확대 / 축소 (최대 400%)', keys: ['-'], repeat: true, run: () => at.zoomPicture(-1) },
    { id: 'view.fit', group: 'view', label: '화면 맞춤 · 이동 위치 초기화', keys: ['0'], run: at.fitPicture },
    { id: 'view.hand', group: 'view', label: '확대한 영상 이동 · 다시 눌러 그림 조작', keys: ['h'], run: at.toggleHand },
    { id: 'view.fullscreen', group: 'view', label: '전체 화면', keys: ['f'], run: at.toggleFullscreen },
    { id: 'view.leaveFullscreen', group: 'view', label: '전체 화면 종료', keys: ['escape'], when: at.isFullscreen, run: at.toggleFullscreen },
  ];
  return actions.map(action => ({ ...action, when: () => free() && action.when?.() !== false }));
}
