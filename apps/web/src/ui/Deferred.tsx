import { Suspense, useRef, type ReactNode } from 'react';

/** Mounts its children the first time `when` is true and keeps them mounted, so a closed dialog keeps its state. */
export function Deferred({ when, children }: { when: boolean; children: ReactNode }) {
  const used = useRef(false);
  if (when) used.current = true;
  return used.current ? <Suspense fallback={null}>{children}</Suspense> : null;
}
