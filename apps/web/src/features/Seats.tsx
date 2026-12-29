import { memo } from 'react';
import type { WorkspaceView } from '../workspace/view';
import { features } from './index';
import type { AppView, Seat } from './types';

/** The parts of all features at one place. Moving the playhead does not render them; a part that follows it uses usePlayhead. */
export const Seats = memo(function Seats({ at, view }: { at: Seat; view: WorkspaceView }) {
  return <>{features.map(({ id, seats }) => { const Part = seats[at]; return Part ? <Part key={id} view={view}/> : null; })}</>;
});

export const AppSeats = memo(function AppSeats(app: AppView) {
  return <>{features.map(({ id, app: Part }) => Part ? <Part key={id} {...app}/> : null)}</>;
});
