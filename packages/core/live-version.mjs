/**
 * A live version has no video file of its own. It is a list of operations on the preserved original, and it plays the
 * original's review copy through `timelineMap`. Review copy and original share canonical 30 fps frame numbers.
 */
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

/** The original as a timeline: one untouched scene. */
export const wholeTimeline = durationFrames => [{ sourceIn: 0, sourceOut: durationFrames, outputIn: 0, outputOut: durationFrames, speed: 1, volume: 1 }];

/** How the file behind a version is read: a live version through its edits, a rendered file from start to end. */
export const fileTimeline = version => version.live ? version.timelineMap : wholeTimeline(version.durationFrames);

// Edits preserve source order. On either clock, the first segment ending after a frame
// contains it or follows a cut. At a joint the frame belongs to the right-hand segment.
export function firstEndingAfter(segments, frame, source = false) {
  let low = 0, high = segments.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    const end = source ? segments[mid].sourceOut : segments[mid].outputOut;
    if (frame < end) high = mid;
    else low = mid + 1;
  }
  return low;
}

export const sourceSegment = (segments, frame) => segments[firstEndingAfter(segments, frame, true)];

/** The segment a version frame lies in, or undefined outside the version. */
export function segmentAt(timelineMap, frame) {
  const segment = timelineMap[firstEndingAfter(timelineMap, frame)];
  return segment && frame >= segment.outputIn ? segment : undefined;
}

/**
 * Which source frame a version frame shows in the exported MP4. A changed speed shows the newest frame that has started
 * by then, exactly as FFmpeg's `setpts` and `fps` pick it, so stills of a live version equal the file made from it.
 */
export function shownSourceFrame(timelineMap, frame) {
  const segment = segmentAt(timelineMap, frame);
  return segment ? shownFrameInSegment(segment, frame) : null;
}

/** As above, when the caller already knows the segment. */
export function shownFrameInSegment(segment, frame) {
  const { sourceIn, sourceOut, speed } = segment, length = sourceOut - sourceIn;
  if (speed === 1) return Math.min(sourceOut - 1, sourceIn + Math.floor(frame - segment.outputIn));
  // A scene that does not divide evenly repeats its last whole frame.
  const step = Math.min(frame - segment.outputIn, Math.max(1, Math.floor(length / speed)) - 1);
  let offset = Math.ceil((step + 1) * speed);
  while (offset > 0 && Math.trunc(offset / speed) > step) offset--;
  return sourceIn + Math.min(length - 1, offset);
}

/** Source position of a version frame in fractions of a frame, always inside the frame that is shown there. */
export function sourcePosition(timelineMap, frame) {
  const whole = Math.floor(frame), segment = segmentAt(timelineMap, whole);
  if (!segment) return null;
  const shown = shownFrameInSegment(segment, whole);
  const exact = segment.sourceIn + (frame - segment.outputIn) * (segment.sourceOut - segment.sourceIn) / (segment.outputOut - segment.outputIn);
  return clamp(exact, shown, shown + 0.95);
}

/** Version position of a source position within one segment, never outside it. */
export function outputPosition(segment, source) {
  const at = segment.outputIn + (source - segment.sourceIn) * (segment.outputOut - segment.outputIn) / (segment.sourceOut - segment.sourceIn);
  return clamp(at, segment.outputIn, segment.outputOut - 0.01);
}

/**
 * Stretches the file plays without a jump. Only between two of them does a player have to be somewhere else at once;
 * a change of speed or level inside one is a setting.
 */
export function playbackRuns(timelineMap) {
  const runs = [];
  for (const segment of timelineMap) {
    const current = runs.at(-1);
    if (current && current.sourceOut === segment.sourceIn) { current.segments.push(segment); current.sourceOut = segment.sourceOut; current.outputOut = segment.outputOut; }
    else runs.push({ sourceIn: segment.sourceIn, sourceOut: segment.sourceOut, outputIn: segment.outputIn, outputOut: segment.outputOut, segments: [segment] });
  }
  return runs;
}

/** Maps a request made on any version back onto immutable source frame ranges. */
export function mapToSource(timelineMap, frameIn, frameOut) {
  const ranges = [];
  for (let i = firstEndingAfter(timelineMap, frameIn); i < timelineMap.length; i++) {
    const segment = timelineMap[i];
    if (segment.outputIn >= frameOut) break;
    const start = Math.max(frameIn, segment.outputIn), end = Math.min(frameOut, segment.outputOut);
    if (end <= start) continue;
    const ratio = (segment.sourceOut - segment.sourceIn) / (segment.outputOut - segment.outputIn);
    const sourceIn = Math.max(segment.sourceIn, Math.min(segment.sourceOut - 1, Math.round(segment.sourceIn + (start - segment.outputIn) * ratio)));
    const sourceOut = Math.max(sourceIn + 1, Math.min(segment.sourceOut, Math.round(segment.sourceIn + (end - segment.outputIn) * ratio)));
    const previous = ranges.at(-1);
    if (previous?.frameOut === sourceIn) previous.frameOut = sourceOut;
    else ranges.push({ frameIn: sourceIn, frameOut: sourceOut });
  }
  return ranges;
}

/** Where source ranges are in a version now; nothing where they were cut. Parts that follow each other are one range. */
export function mapToOutput(timelineMap, sourceRanges) {
  const ranges = [];
  if (!sourceRanges.length) return ranges;
  // Normal requests have ordered, disjoint ranges. Keep segment-first order for
  // imported overlapping or out-of-order ranges as well.
  const sorted = sourceRanges.every((range, i) => !i || sourceRanges[i - 1].frameOut <= range.frameIn);
  let first = 0;
  const start = sorted ? firstEndingAfter(timelineMap, sourceRanges[0].frameIn, true) : 0;
  for (let i = start; i < timelineMap.length; i++) {
    const segment = timelineMap[i];
    if (sorted) {
      if (segment.sourceIn >= sourceRanges.at(-1).frameOut) break;
      while (sourceRanges[first].frameOut <= segment.sourceIn) first++;
    }
    for (let j = first; j < sourceRanges.length; j++) {
      const range = sourceRanges[j];
      if (sorted && range.frameIn >= segment.sourceOut) break;
      projectRange(ranges, segment, range);
    }
  }
  return ranges;
}

function projectRange(ranges, segment, range) {
  const start = Math.max(segment.sourceIn, range.frameIn), end = Math.min(segment.sourceOut, range.frameOut);
  if (end <= start) return;
  const ratio = (segment.outputOut - segment.outputIn) / (segment.sourceOut - segment.sourceIn);
  const frameIn = Math.round(segment.outputIn + (start - segment.sourceIn) * ratio);
  const frameOut = Math.round(segment.outputIn + (end - segment.sourceIn) * ratio);
  if (frameOut <= frameIn) return;
  const previous = ranges.at(-1);
  if (previous?.frameOut === frameIn) previous.frameOut = frameOut;
  else ranges.push({ frameIn, frameOut });
}

/** Where scenes were taken out: the version frame of the joint and how much of the original is missing there. */
export function timelineJoints(timelineMap, sourceFrames) {
  const joints = [];
  let source = 0;
  for (const segment of timelineMap) {
    if (segment.sourceIn > source) joints.push({ at: segment.outputIn, sourceIn: source, sourceOut: segment.sourceIn });
    source = segment.sourceOut;
  }
  if (source < sourceFrames) joints.push({ at: timelineMap.at(-1).outputOut, sourceIn: source, sourceOut: sourceFrames });
  return joints;
}

/** Scene changes of the original where they are in a version, plus the places where a scene was taken out. */
export function sceneChanges(timelineMap, cuts, sourceFrames) {
  const end = timelineMap.at(-1).outputOut;
  const changes = new Set(timelineJoints(timelineMap, sourceFrames).map(joint => joint.at));
  for (const cut of cuts) {
    const segment = sourceSegment(timelineMap, cut);
    if (segment && cut > segment.sourceIn) changes.add(frameInSegment(segment, cut));
  }
  return [...changes].filter(frame => frame > 0 && frame < end).sort((left, right) => left - right);
}

/** Whether a graphic is on screen at a version frame. */
export const isShownAt = (ranges, frame) => ranges.some(range => frame >= range.frameIn && frame < range.frameOut);

/** The same scene in another version of one original; where the scene is gone, the place it was taken out. */
export function followFrame(from, to, frame) {
  const source = shownSourceFrame(from.timelineMap, clamp(frame, 0, from.durationFrames - 1));
  return Math.min(to.durationFrames - 1, placeOf(to.timelineMap, source));
}
/** What is left of a range in another version, from its first scene to its last; null when nothing is. */
export function followRange(from, to, range) {
  const ranges = mapToOutput(to.timelineMap, mapToSource(from.timelineMap, range.in, range.out));
  return ranges.length ? { in: ranges[0].frameIn, out: ranges.at(-1).frameOut } : null;
}

/** The place a source frame has in a version, or where it would be if it had not been cut. */
export function placeOf(timelineMap, sourceFrame) {
  const segment = sourceSegment(timelineMap, sourceFrame);
  return segment ? frameInSegment(segment, sourceFrame) : timelineMap.at(-1).outputOut;
}

function frameInSegment(segment, sourceFrame) {
  if (sourceFrame <= segment.sourceIn) return segment.outputIn;
  return Math.min(segment.outputOut - 1, Math.round(segment.outputIn + (sourceFrame - segment.sourceIn) * (segment.outputOut - segment.outputIn) / (segment.sourceOut - segment.sourceIn)));
}
