import { useEffect, useState } from 'react';

// A creator can prefer the regular layout for one orientation without losing
// the automatic default on their next video of the other orientation.
const key = (portrait: boolean) => `interference.shorts.${portrait ? 'portrait' : 'landscape'}.v1`;
function preference(portrait: boolean) {
  try {
    const saved = window.localStorage.getItem(key(portrait));
    if (saved === 'true' || saved === 'false') return saved === 'true';
  } catch { /* Storage may be unavailable. */ }
  return portrait;
}
const desktop = '(min-width: 901px)';

export function useShortsLayout(asset?: { width: number; height: number }) {
  const [wide, setWide] = useState(() => typeof window !== 'undefined' && window.matchMedia(desktop).matches);
  const [layouts, setLayouts] = useState(() => ({ portrait: preference(true), landscape: preference(false) }));
  useEffect(() => {
    const query = window.matchMedia(desktop);
    const changed = () => setWide(query.matches);
    query.addEventListener('change', changed);
    return () => query.removeEventListener('change', changed);
  }, []);
  const portrait = Boolean(asset && asset.height > asset.width);
  const orientation = portrait ? 'portrait' : 'landscape';
  const shorts = wide && layouts[orientation];
  function toggle() {
    setLayouts(previous => ({ ...previous, [orientation]: !shorts }));
    try { window.localStorage.setItem(key(portrait), String(!shorts)); } catch { /* Session only. */ }
  }
  return { shorts, toggle, wide };
}
