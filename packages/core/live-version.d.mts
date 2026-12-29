import type { SourceRange, TimelineSegment, Version } from './types';
export interface PlaybackRun { sourceIn: number; sourceOut: number; outputIn: number; outputOut: number; segments: TimelineSegment[] }
export interface TimelineJoint { at: number; sourceIn: number; sourceOut: number }
export function wholeTimeline(durationFrames: number): TimelineSegment[];
export function fileTimeline(version: Pick<Version, 'live' | 'timelineMap' | 'durationFrames'>): TimelineSegment[];
export function segmentAt(timelineMap: TimelineSegment[], frame: number): TimelineSegment | undefined;
export function shownSourceFrame(timelineMap: TimelineSegment[], frame: number): number | null;
export function sourcePosition(timelineMap: TimelineSegment[], frame: number): number | null;
export function outputPosition(segment: TimelineSegment, source: number): number;
export function playbackRuns(timelineMap: TimelineSegment[]): PlaybackRun[];
export function timelineJoints(timelineMap: TimelineSegment[], sourceFrames: number): TimelineJoint[];
export function isShownAt(ranges: SourceRange[], frame: number): boolean;
export function mapToSource(timelineMap: TimelineSegment[], frameIn: number, frameOut: number): SourceRange[];
export function mapToOutput(timelineMap: TimelineSegment[], sourceRanges: SourceRange[]): SourceRange[];
export function placeOf(timelineMap: TimelineSegment[], sourceFrame: number): number;
