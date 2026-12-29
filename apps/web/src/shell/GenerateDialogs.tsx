import { lazy } from 'react';
import { Deferred } from '../ui/Deferred';

const VertexImageDialog = lazy(() => import('../components/VertexImageDialog').then(module => ({ default: module.VertexImageDialog })));
const VertexAudioDialog = lazy(() => import('../components/VertexAudioDialog').then(module => ({ default: module.VertexAudioDialog })));
const VertexVideoDialog = lazy(() => import('../components/VertexVideoDialog').then(module => ({ default: module.VertexVideoDialog })));

export type Generated = 'image' | 'audio' | 'video' | null;
/** Pictures, voices and videos made by a model, only when asked for. */
export function GenerateDialogs({ open, onClose, onLay }: { open: Generated; onClose: () => void; onLay?: (url: string, name: string) => void }) {
  return <>
    <Deferred when={open === 'image'}><VertexImageDialog open={open === 'image'} onClose={onClose}/></Deferred>
    <Deferred when={open === 'audio'}><VertexAudioDialog open={open === 'audio'} onClose={onClose} onLay={onLay}/></Deferred>
    <Deferred when={open === 'video'}><VertexVideoDialog open={open === 'video'} onClose={onClose} onLay={onLay}/></Deferred>
  </>;
}
