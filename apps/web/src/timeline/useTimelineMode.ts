import { useState } from 'react';

const SIMPLE_TIMELINE_KEY = 'interference.timeline-simple.v1';
const COMPACT_TIMELINE_KEY = 'interference.timeline-compact.v1';
function readCompactTimeline() {
  try { return typeof window !== 'undefined' && window.localStorage.getItem(COMPACT_TIMELINE_KEY) === 'true'; }
  catch { return false; }
}
function readSimpleTimeline() {
  try { return typeof window !== 'undefined' && window.localStorage.getItem(SIMPLE_TIMELINE_KEY) === 'true'; }
  catch { return false; }
}
export type TimelineMode = 'detail' | 'simple' | 'compact';

/** How much of the timeline is on screen. Kept for the next time. */
export function useTimelineMode() {
  const [compact, setCompact] = useState(readCompactTimeline);
  const [simple, setSimple] = useState(readSimpleTimeline);
  const change = (mode: TimelineMode) => {
    setCompact(mode === 'compact'); setSimple(mode === 'simple');
    try {
      window.localStorage.setItem(COMPACT_TIMELINE_KEY, String(mode === 'compact'));
      window.localStorage.setItem(SIMPLE_TIMELINE_KEY, String(mode === 'simple'));
    } catch { /* Display mode remains available without storage. */ }
  };
  /** One line and back to the way it was. */
  const toggleCompact = () => {
    const next = !compact;
    setCompact(next);
    try { window.localStorage.setItem(COMPACT_TIMELINE_KEY, String(next)); } catch { /* Layout still works without storage. */ }
  };
  return { compact, simple, change, toggleCompact };
}
