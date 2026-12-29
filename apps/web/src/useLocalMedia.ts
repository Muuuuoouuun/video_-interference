import { useLayoutEffect, type RefObject } from 'react';

/** Start decoding the selected file during the first commit. No state update
 * or extra render is needed, and a server fallback keeps its own URL. */
export function useLocalMedia(ref: RefObject<HTMLMediaElement | null>, file?: File) {
  useLayoutEffect(() => {
    const media = ref.current;
    if (!media || !file) return;
    const url = URL.createObjectURL(file);
    media.src = url;
    return () => {
      if (media.getAttribute('src') === url) {
        media.pause();
        media.removeAttribute('src');
        media.load();
      }
      URL.revokeObjectURL(url);
    };
  }, [file, ref]);
}
