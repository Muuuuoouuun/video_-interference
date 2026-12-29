/** All frame ranges are canonical 30 fps and half-open: [frameIn, frameOut). */
export type OpType = 'cut' | 'trim' | 'speed' | 'subtitle' | 'overlay' | 'audio' | 'note';
export type OpStatus = 'proposed' | 'approved' | 'rejected' | 'applied' | 'needs_clarification';
export type CommentStatus = 'received' | 'interpreted' | 'approved' | 'applied' | 'needs_clarification';
export interface Region { x: number; y: number; w: number; h: number }
export interface Point { x: number; y: number }
export type DrawingKind = 'rect' | 'ellipse' | 'line' | 'arrow' | 'pen' | 'text';
/** Coordinates are normalized. strokeWidth uses a video-width-1000 viewport, never screen pixels.
 * frame is canonical 30 fps in the authored version; legacy drawings use their comment's context frame. */
export interface Drawing { id: string; kind: DrawingKind; text?: string; color: string; points: Point[]; frame?: number; region?: Region; strokeWidth?: number; opacity?: number; fill?: string }
export interface SourceRange { frameIn: number; frameOut: number }
export interface TimelineSegment { sourceIn: number; sourceOut: number; outputIn: number; outputOut: number; speed: number; volume: number }
export interface Project { id: string; name: string; activeVersionId: string; createdAt: string }
export interface Asset { id: string; name: string; durationFrames: number; fps: 30; width: number; height: number; hasAudio: boolean; mediaUrl: string; thumbnailUrl: string; originalFps?: string; audioOffsetSeconds?: number }
/** Local automatic speech-to-text the user started explicitly. It can be wrong; the audio stays the source. */
export interface AttachmentTranscript { source: 'asr'; engine: string; model?: string; language?: string; text: string; segments: { startMs: number; endMs: number; text: string }[]; createdAt: string }
export interface Attachment { id: string; name: string; role: 'reference' | 'insert' | 'voice'; mimeType: string; mediaUrl: string; createdAt: string; transcript?: AttachmentTranscript }
export interface Version { id: string; assetId: string; number: number; parentVersionId: string | null; durationFrames: number; mediaUrl: string; thumbnailUrl: string; opIds: string[]; appliedOpIds?: string[]; timelineMap: TimelineSegment[]; createdAt: string; status: 'ready' | 'rendering' | 'failed'; label: string;
  /** Played from the original's review copy through `timelineMap`; no file was rendered for it. */ live?: true; draftId?: string; graphics?: VersionGraphic[]; /** Only on the step a draft shows now. */ edits?: DraftEdit[] }
/** A caption or picture laid over a live version: exactly the image the exported MP4 gets, placed in its pixels. */
export interface VersionGraphic { id: string; opId: string; url: string; x: number; y: number; w: number; h: number; ranges: SourceRange[] }
/** Text on a dark box, or text with an outline. */
export type CaptionLook = 'box' | 'outline';
/** One draft (시안): a chain of immutable live versions. Undo and redo move `head`; `baseVersionId` is what it started from. */
export interface Draft { id: string; number: number; label: string; baseVersionId: string; steps: string[]; head: number; createdAt: string; updatedAt: string; proposal?: DraftProposal; deletedAt?: string }
/** A draft that came from an edit plan. Until a person accepts it, it only plays; no file is made from it. */
export interface DraftProposal { title: string; editCount: number; createdAt: string; acceptedAt?: string }
/** One edit of a live version, for the list to look through, change and take back. `key` stays while its values change. */
export interface DraftEdit { id: string; key: string; type: OpType; params: EditOp['params']; region?: Region; commentId?: string; ranges: SourceRange[]; at: number; sourceRanges: SourceRange[]; by: 'user' | 'request' | 'plan'; why?: string }
/** `ranges` are places in the version being edited. */
export interface EditInput { type: 'cut' | 'trim' | 'speed' | 'audio' | 'subtitle'; ranges: SourceRange[]; factor?: number; volume?: number; text?: string; color?: string; size?: number; look?: CaptionLook; region?: Region; why?: string; commentId?: string }
export interface EditChange { id: string; factor?: number; volume?: number; text?: string; color?: string; size?: number; look?: CaptionLook; region?: Region; /** Places in the original, which stay valid whatever else is edited. */ sourceRanges?: SourceRange[] }
export interface EditRequest { versionId: string; add?: EditInput[]; change?: EditChange[]; remove?: string[]; /** Approved requests to apply. */ opIds?: string[]; /** Start another draft from here instead of continuing this one. */ newDraft?: boolean; label?: string }
export interface DraftPatch { head?: number; label?: string; deleted?: boolean; accepted?: true }
export interface LayerChange { action: 'replace' | 'remove'; targetLayerId: string; targetOpId: string }
export interface CommentSupplement { id: string; text: string; createdAt: string }
export type FeedbackCategory = 'video' | 'subtitle' | 'audio' | 'effect';
export interface CommentRevision { id: string; text: string; sceneDescription?: string; editedAt: string }
export interface Comment { id: string; versionId: string; frameIn: number; frameOut: number; contextFrame?: number; kind?: 'request' | 'note'; category?: FeedbackCategory; layerChange?: LayerChange; sceneDescription?: string; text: string; supplements?: CommentSupplement[]; revisions?: CommentRevision[]; drawings: Drawing[]; attachmentIds: string[]; voiceAssetId?: string; status: CommentStatus; createdAt: string; updatedAt?: string; deletedAt?: string; clarification?: string; sourceRanges: SourceRange[] }
export interface EditOp { id: string; layerId?: string; layerChange?: LayerChange; /** Empty for an edit made directly on a draft. */ commentId: string; versionId: string; type: OpType; frameIn: number; frameOut: number; sourceRanges: SourceRange[]; region?: Region; params: { factor?: number; text?: string; assetRef?: string; volume?: number; kind?: 'text' | 'image' | 'box' | 'drawing'; color?: string; /** Text size; 1 is normal. */ size?: number; look?: CaptionLook; drawings?: Drawing[] }; status: OpStatus; aiNote: string; createdAt: string; interpreter: 'local-rules' | 'anthropic' | 'vertex' | 'manual' | 'plan' }
/** A plain review bookmark on one version; not feedback and not exported. */
export interface ReviewMarker { id: string; versionId: string; frame: number; createdAt: string }
/** One uploaded music or video file. `prepared` says whether the file plays as uploaded or needed a local copy the browser can play. */
export interface ClipMedia { id: string; kind: 'audio' | 'video' | 'image'; name: string; mediaUrl: string; mimeType: string; /** For an image the longest time it can be shown. */ durationFrames: number; hasAudio: boolean; channels?: number; width?: number; height?: number; prepared: 'original' | 'converted' | 'builtin'; /** The built-in effect this sound is made from. */ effect?: string; createdAt: string }
/** Music or video laid over the timeline as a live layer: previewed without rendering, never part of a version's snapshot.
 * startFrame belongs to versionId; trimIn and durationFrames count frames of the clip's own media. Levels are 0..1. */
export interface TimelineClip { id: string; mediaId: string; versionId: string; startFrame: number; trimIn: number; durationFrames: number; volume: number; originalVolume: number; fadeIn: number; fadeOut: number; region?: Region; /** The video opens the version at startFrame and pushes everything behind it back, instead of lying over it. */ insert?: boolean; /** Set while the clip starts over inserted video: frames behind the front of what is inserted at startFrame. */ into?: number; createdAt: string }
/** The one explicit export that combines a version with its clips. mode 'audio' keeps the picture as is and only mixes sound. */
export interface ClipRender { id: string; versionId: string; versionNumber: number; signature: string; mode: 'audio' | 'video'; status: 'running' | 'completed' | 'failed' | 'canceled'; progress: number; mediaUrl?: string; error?: string; createdAt: string; completedAt?: string }
export interface RenderJob { id: string; versionId: string; status: 'queued' | 'running' | 'completed' | 'failed' | 'canceled'; progress: number; cancelRequested?: boolean; error?: string; createdAt: string; completedAt?: string }
export interface Capabilities { ffmpeg: boolean; interpreter: 'local-rules' | 'anthropic' | 'vertex'; interpreterLabel: string; transcription: boolean; maxDurationSeconds: number; fps: 30; supportedOps: OpType[];
  /** Name of the connected model that can be asked for an edit plan; absent while none is connected. */ planModel?: string; /** How an AI tool on this computer starts the connection to this app. */ planTool?: { command: string; args: string[] } }
export interface AppState { project: Project; asset: Asset; versions: Version[]; drafts: Draft[]; comments: Comment[]; deletedComments?: Comment[]; ops: EditOp[]; jobs: RenderJob[]; attachments: Attachment[]; markers: ReviewMarker[]; clipMedia: ClipMedia[]; clips: TimelineClip[]; clipRevision: number; clipRender: ClipRender | null; capabilities: Capabilities }
export interface EmptyState { empty: true; capabilities: Capabilities }
export type BootstrapState = AppState | EmptyState;
export interface CreateComment { versionId: string; frameIn: number; frameOut?: number; contextFrame?: number; kind?: 'request' | 'note'; category?: FeedbackCategory; sceneDescription?: string; text: string; drawings?: Drawing[]; attachmentIds?: string[]; voiceAssetId?: string }
export interface InterpretResult { comment: Comment; ops: EditOp[]; mode: 'local-rules' | 'anthropic' | 'vertex'; clarification?: string }
export interface ApiError { error: string; code?: string }

/** Effective visual layers in one immutable rendered version, ordered from back to front. */
export interface RenderLayer { id: string; op: EditOp; outputRanges: SourceRange[] }
export interface LayerChangeInput { action: 'replace' | 'remove'; targetOpId: string; params?: EditOp['params']; region?: Region }
export interface LayerChangeResult { comment: Comment; op: EditOp }

/** Locally prepared, portable feedback materials; video files are excluded. */
export interface FeedbackExportResult { manifestUrl: string; markdownUrl: string; jsonlUrl: string; vttUrl: string; archiveUrl: string; commentCount: number; sceneCount: number }
