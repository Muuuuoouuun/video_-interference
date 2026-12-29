# Opening a video: from "wait for the conversion" to "it plays at once"

Topic report, agent "opening". Repository at `1d21e86`, unchanged. Everything under **Measured** was run here; everything
under **Opinion** or **Design** is a proposal. The prototype is kept as `kit/reports/opening-prototype.patch`
(13 files, +366/-89 lines, applies cleanly to `1d21e86`), its test scripts in `kit/reports/opening-bench/`.

## 1. The answer in short

- Today the picture can move after **5.6 s** (12 s phone video) to **50 s** (2 minutes of talk). 85 to 98 % of that is the
  conversion into the review copy, which costs 0.27 to 0.8 s per second of video.
- None of it is needed to begin. The exact length of the review copy can be told **from the packet list alone, in 0.1 to 0.45 s**,
  and so can the exact time of every picture. Predicted length = real length for all 27 samples and 5 real videos.
- The original can be shown at once, and frame n shows **the same picture** as frame n of the review copy, if the page is given
  the list of picture times. A plain `n / 30` shows the wrong picture in up to all cases (24, 25, 29.97, 50, 59.94, 120 fps).
- The review copy can take over later at the same picture, with the playhead still, unseen. Drafts with cuts, feedback stills,
  sound levels and the MP4 export work before the copy exists. All of this ran in the prototype.
- Files the browser refuses (HEVC here, ProRes) can use the same screen: the copy is made in parts from the playhead on and
  plays while it grows. 0 of 44 compared pictures were wrong in the app, 0 of 126 in a page of its own.
- Three traps would have broken a simple version: open-GOP H.264 kills Chromium's player on a seek, HEVC with sound plays
  "successfully" with no picture and no error, and files with a late start cannot be sought to their end.
- Found on the way: **vertical videos are exported at 608x1080 instead of 1080x1920** (measured), because the project takes
  its size from the review copy.

## 2. What opening costs today (measured)

Chromium 159 headless, 4 shared cores. Milliseconds after the file was chosen; `kit/run/opening/bench/open.cjs` chooses the
file on the start screen like a person and presses play as soon as the button allows it. Runs held the lock, but other agents
kept working beside it, so read the numbers as an order of magnitude; the second line of a file is a repeat.

| File | received | conversion | project answered | first picture | **moves** | filmstrip there | original > copy |
| --- | --- | --- | --- | --- | --- | --- | --- |
| phone-hevc1080-12s | 55 | 4 788 | 5 135 | 5 421 | **5 623** | 8 972 | 0.75 > 7.8 MB |
| repeat | 45 | 5 716 | 6 074 | 6 392 | **6 591** | 9 918 | |
| talk1080-24s | 94 | 10 437 | 10 857 | 11 197 | **11 383** | 16 267 | 14.2 > 27.7 MB |
| repeat | 103 | 14 414 | 14 958 | 15 495 | **15 691** | 22 593 | |
| vertical1080x1920-30s | 87 | 8 041 | 8 438 | 8 924 | **9 110** | 10 417 | 12.3 > 17.3 MB |
| camera1080-40s-heavy | 960 | 32 038 | 33 525 | 34 002 | **34 186** | 47 613 | 304.8 > 375.7 MB |
| repeat, machine overloaded (load about 20) | 3 455 | 206 302 | 210 785 | 211 699 | **212 006** | 231 148 | |
| talk1080-2min | 259 | 49 275 | 49 883 | 50 225 | **50 429** | 55 793 | 71.0 > 138.6 MB |

Small stages: probing the source 60 to 100 ms, probing the copy 60 to 110 ms, thumbnail 120 to 290 ms, sound levels 0.34 to 1.85 s
(after the answer), filmstrip 1.8 to 13.4 s (after the answer, four runs of 12 pictures).

Where the conversion's processor time goes (one core, first 8 s of the talk, first 3 s of the others, seconds of processor time):

| | decode | + 30 fps and size | + encode superfast | + encode ultrafast | + scene scores (today) | + sound |
| --- | --- | --- | --- | --- | --- | --- |
| talk 8 s | 1.97 | 1.68 | 7.12 | 3.82 | 6.94 | 6.78 |
| camera heavy 3 s | 3.23 | 3.26 | 9.23 | 5.13 | 9.82 | 10.27 |
| phone HEVC 3 s | 0.46 | 0.46 | 2.12 | 1.19 | 2.01 | 1.95 |
| vertical 3 s (608x1080) | 0.49 | 0.65 | 1.26 | 0.98 | 1.28 | 1.50 |

The encoder is half to three quarters of it. Scene scores and sound cost nothing that can be measured.

Also measured:
- **A 10-minute video of 600.094 s is refused** (`engine.mjs:46`, "10분 이하"), and only after the whole upload: the check
  runs when the file has arrived.
- HDR (`engine.mjs:47`) is refused at the same late point. Read in the code, not run. Recent phones record HDR by default (general
  knowledge, not checked here), so this may be the first thing such a user sees.

## 3. Can the original be played at once?

### 3.1 Which files play (measured, Chromium on Linux)

Served exactly like `streamFile` does it (octet-stream, `nosniff`, Range).

| Kind | What happens |
| --- | --- |
| H.264 in MP4, MOV, MKV; VP9 in WebM; 10 bit, 4:4:4, full range, 4K, rotated | plays |
| HEVC or ProRes **with** sound | `loadeddata` fires, the sound plays, `videoWidth` is 0, **no error** |
| HEVC or ProRes without sound, MPEG-TS | error code 4 |
| AC-3 or ALAC sound | picture plays, **silent** |
| H.264 with open GOPs | plays, but **a seek ends in a fatal `PIPELINE_ERROR_DECODE`** (6 of 22 seeks; every one of 6 fresh elements died and never answered again; the same file with closed GOPs is fine) |
| Everything starts late (first time 1.35 s) | the last 1.35 s cannot be sought |

So the page has to ask `videoWidth > 0`, not wait for an error, and the worker has to look for open GOPs and late starts. Both
show in the packet list.

### 3.2 Seeks: original against review copy (measured, milliseconds until the new picture is drawn)

| File, pictures between key pictures | random seek median / p95 | one frame forward, median | first picture |
| --- | --- | --- | --- |
| talk 24 s, original (60) | 189 / 388 | 148 | 138 |
| talk 24 s, copy (15) | 115 / 241 | 113 | 160 |
| talk 2 min, original (60) | 142 / 373 | 170 | 138 |
| talk 2 min, copy (15) | 88 / 129 | 65 | 104 |
[[SEEKS]]

Playing dropped no picture in either (0 of 154, 0 of 124).

The original is good enough to begin with, and the copy is clearly quicker to scrub. So: always make the copy, never wait for it.

### 3.3 Is it the same picture? (measured)

Samples with a number coded in the picture, at 15, 23.976, 24, 25, 29.97, 30, 50, 59.94, 60 and 120 fps, three with variable rate
(phone, screen recording, uneven), trimmed with an edit list, without edit list, fragmented, sound first, picture first, late start,
MKV, WebM. The number was read back through a canvas and compared with the real review copy made by `ingest`.

| How the page asks for frame n of the original | Result |
| --- | --- |
| `n / 30 + 1 ms`, as for the copy | right only at 15, 30 and 60 fps. Of about 66 frames wrong: 24 fps 13, 25 fps 22, 23.976 fps 25, 50 fps 43, 29.97 fps 47, 59.94 fps 58, 120 fps 65, no edit list 64, fragmented 64, sound first 65 |
| start + `(n + 0.5) / 30`, just before | 0 wrong for every even rate; wrong for variable rate: screen recording 7 of 65, uneven 6 of 66, phone 1 of 66 |
| **start of that very picture + 0.5 ms, from the packet list** | **0 wrong**: 852 frames of 6 samples in the browser; and for all 25 samples *every* frame (13 737) names the picture the real copy has |

Why the second rule fails: after a seek into a picture that stays long (screen recordings), Chromium shows the next one. Asking for the
picture's own beginning avoids it.

Rule of the list: picture k with time `p` belongs to frame `round(30 * (p - first))`, halves upward; a frame shows the newest picture whose
number is not above it. That is the rounding of FFmpeg's `fps=30`. Packets marked as discarded (`D`, from edit lists) do not count.

The **sound** is in the same place too: beeps in five files (aligned, 0.33 s late, 0.35 s early, trimmed, MKV) began within 6 ms of each other in
original and copy, which is as fine as the measurement gets.

**Colours** at the hand-over: mean shift at most 0.4 of 255 for ordinary files, 1.4 for 10 bit, 2.2 in blue for full range. Not visible. What is
visible is a vertical video getting softer, because its copy has 608x1080 pixels.

### 3.4 The exact number of frames without converting (measured)

`frames = round-half-up(30 * (last time + its duration - first time))` over the shown packets.

- Equal to the real copy for 27 of 27 samples and for the five videos above (360, 720, 900, 1200, 3601).
- Reading only both ends of the file: 167 to 262 ms for the kit videos. Reading all packets (needed for the picture times): 96 to 437 ms, the
  latter for the 10-minute file.
- The container's own numbers are not good enough: `nb_frames` of the 2-minute video is 3600, the copy has 3601; one uneven file is off by one.

The list is small: even rates are 5 numbers (65 bytes); a variable-rate minute is about 5 to 8 KB of JSON.

## 4. What needs the review copy today, and what it does without it

Tested = ran in the prototype while the copy did not exist. "Read" = concluded from the code.

### Worker (`apps/worker/`)

| Where | Needs | Without the copy | Tested |
| --- | --- | --- | --- |
| `server.mjs:124-156` `importAsset` | the finished copy before a project exists | project from probe + packet list; copy behind it | yes |
| `server.mjs:53, 88` `importing` | answers 409 to every change during the conversion | only while the file arrives | yes |
| `engine.mjs:65, 67` | length and size read from the copy | length from the list, size decided first; the copy is *forced* to both (`trim=end_frame`, `scale=W:H`) | yes |
| `server.mjs:163, 165, 244` comments, markers; `drafts.mjs:48-59, 73, 118` | exact length | works, the length is exact from the start | yes |
| `version-picture.mjs:18` behind all stills: `server.mjs:437, 458`, `context-bundle.mjs:37`, `feedback-export.mjs:144-188` | the copy's path; frames found as `n / 30` | the original, numbered by its clock as `movie.mjs` already does | feedback export: 0 of 40 stills wrong |
| `interpreter.mjs:159` | reads `-ss frame/30` from the copy itself | would show a wrong picture on an original; must go through `extractVersionFrames` | no |
| `feedback-export.mjs:157-158, 182` | keys its cache by the file | stills are taken again once the copy exists; key by asset and frame instead | read |
| `overview.mjs:32-54, 93` | cuts stored per file (path, size, time) | null until the copy is there, or a full decode | read |
| `video-scan.mjs:41` sound levels | the copy | the original with `alignedAudio` **and** `aformat=48 kHz stereo`; without the second every level of a mono file is 3 dB off | yes: equal, p99 within 1 dB |
| `server.mjs:558-613`, `filmstrip.mjs:57-62` | 48 exact seeks into the copy | works, but one exact picture costs up to 1.9 s of processor time in a heavy original; use key pictures first (section 5.6) | yes |
| `server.mjs:306` `createClipRender` | looks up the copy's path **even when it then reads only the original** | fails with "Cannot read properties of undefined"; one `?.` and mode 'video' fix it | yes: export exact, 0 of 1 420 frames wrong |
| `timeline-clips.mjs:60-68` sound-only export | copies the copy's picture stream | render from the original instead | no |
| `server.mjs:942` `/media/<copy>` | the file | 404; the page must not ask yet | yes |
| `mcp-server.mjs:65-69`, `workspace-reader.mjs:38`, `npm run export` | `versionPicture`, scan | same fallback, because it sits below them | no |
| `premiere-export.mjs:14-22`, `server.mjs:635` | numbers only / reads the original | nothing to do | no |

### Web (`apps/web/src/`, `packages/core/`)

| Where | Needs | Without the copy | Tested |
| --- | --- | --- | --- |
| `App.tsx:507-528` `importFile` | waits for the answer of the upload | the answer comes in a fraction of a second | yes |
| `VersionVideo.tsx:57-76` | `src = version.mediaUrl` | the original, or the growing copy | yes |
| `timeline-player.mjs` (all `/ FPS` and `* FPS`: 78, 81, 88, 117-122, 138, 159, 172-179, 213-222, 270-287) | element time = frame / 30 | a clock per file: `begins(frame)`, `shows(frame)`, `frame(seconds)` | yes, its 17 tests pass |
| `VideoWorkspace.tsx:343-354` | resets when `version.id` or `mediaUrl` changes | both stay the same from the start, so nothing resets | yes |
| `VideoWorkspace.tsx:394-407` | `videoWidth / videoHeight` | the original's shape | yes |
| `useVideoScan.ts:7-20` | caches the first answer per asset | keeps `cuts: null` until a reload; ask again when the copy is ready | read |
| `TimelineFilmstrip.tsx:23-29, 44-69` | length, one strip per asset | fine | yes |
| `LayerPanel.tsx:117-129, 199` | a `<video>` of its own at `sourceFrame / 30` | must use the same file and clock, or wait for the copy | no |
| `useQuickEdit.ts`, `usePauses.ts:55`, `Composer.tsx`, `useTimelineClips.ts:146` | lengths, levels | work; "measuring" is already a state | drafts, comments |
| `VideoExport.tsx:20`, `ClipPlayer.tsx`, `useDrafts.ts` | nothing | nothing | - |

## 5. Design: open, and it plays (proposal; the parts marked P ran in the prototype)

### 5.1 Records

```
asset.mediaUrl            /media/<asset>_preview, known from the start and never changed (P)
asset.original            { url, type, times: { first, unit, step | steps, count, frames }, sound } or absent (P)
asset.copy                { status: 'making' | 'ready' | 'failed', error? }; absent on old projects = ready (P)
data.files[<asset>].clock { first, unit }: the original's own numbering, for stills and exports (P)
```

No version record changes when the copy arrives, so comments, drafts and undo keep their ids and nothing in the page resets.
`asset.original` can be dropped from the record once the copy is ready.

### 5.2 Worker: what happens when a file arrives

1. Receive the file as today.
2. At once and side by side: `ffprobe` for streams, `ffprobe` for the packet list of `v:0` (P, `apps/worker/source.mjs`). This gives length, size, picture
   times, sound offset, open GOPs, late start, longest run between key pictures.
3. Refuse what cannot be used (no picture, over the limit, HDR) **now**, and decode one picture as a proof that the file is sound. That picture is the
   thumbnail. (The prototype leaves the thumbnail empty until the copy is there.)
4. Create the project, answer. The page is ready (P).
5. Make the copy behind it, `quiet`, with the length and size **told** to it: `fps=30,scale=W:H,tpad=stop_mode=clone:stop_duration=1,trim=end_frame=N` (P).
   Do not predict FFmpeg's rounding of the size: my own arithmetic differed from the present filter for 7 of 56 shapes, iPhone screen recordings
   (1170x2532) among them. Decide the size once and hand it over.
6. Written under a name of its own for every attempt, checked (`nb_frames === N`), renamed, scene cuts stored under the final name, then `status: 'ready'` (P, without the check).

The size to decide: fit into 1920x1080 **or 1080x1920**, whichever way round the video is, after applying non-square pixels. That also repairs the export of
vertical and anamorphic videos (section 7).

### 5.3 Player: a clock per file (P)

`createTimelinePlayer` keeps canonical frames everywhere and asks a clock for seconds:

```
copy:      begins(n) = n/30            shows(n) = n/30 + 0.001          frame(t) = t*30
original:  begins(n) = time of the picture frame n shows (in a long-lasting picture: the share of it)
           shows(n)  = time of that picture + 0.0005                    frame(t) = binary search in the same list
```

Scene ends (`left`), the start behind a cut (`prepare`, `approach`, `leave`), the last picture (`finish`), jumps and peeks all go through it, so cuts work on the
original as on the copy. After a pause the original is sent to the exact picture of the frame the playhead names; without this 1 to 3 of 5 pauses stood on a neighbouring picture.
(The review copy has the same flaw today: in seven samples 1 to 5 of 5 pauses stood one frame beside the playhead's.)

### 5.4 The hand-over (P)

The page mounts the copy's element(s) beside the old ones. `player.replace(first, second, clock, done)` waits until nothing plays or seeks, sends the new element to the same frame
with `data-front="next"` (drawn, invisible), waits for **both** `seeked` and `requestVideoFrameCallback`, then puts it in front and removes the old one 70 ms later. If the user moves in between,
the wait starts again. While a video plays, nothing is swapped; the next pause does it.

### 5.5 Files the browser refuses (P)

`videoWidth === 0` at `loadedmetadata`, or an error, or a file the worker already knows to be unsafe (open GOP, late start): the page shows the **growing copy**.

- `MediaSource` with one buffer for pictures and one for sound; `duration = N / 30` from the start, so the timeline is right at once.
- Pictures come as parts of closed GOPs: the first 60 frames from the playhead, then 150 at a time. A jump to a place that is not there yet starts there. The parts are read
  from the original exactly like `movie.mjs` reads them (`openPictures`).
- Sound comes in one go; it is far quicker than the pictures.
- When all parts exist they are joined into the review copy without encoding again (`movie.mjs` already keeps and joins parts), and 5.4 takes over.
  In the prototype the parts are thrown away and the copy is made separately.
- Limit to respect: browsers allow roughly 100 to 150 MB per picture buffer (general knowledge, not measured). The camera video's copy is 376 MB, so far-away parts must be removed again.

On a Mac, Chrome and Safari normally play HEVC themselves, and Safari plays ProRes (general knowledge). Then these files take the ordinary way. The page decides by looking, not by a list.

### 5.6 What follows the opening

- **Filmstrip:** first from key pictures only (`-skip_frame nokey`: 1.4 s of processor time for the 2-minute talk, 1.3 s for the heavy camera file, on one core, as against 1.9 s for *one* exact picture
  there), then the exact strip as a third output of the copy's encoder, next to the scene scores. No separate decode at all.
- **Sound levels:** from the original right away, in the copy's format (P). Silence cutting is ready one or two seconds after opening.
- **Scene cuts:** come with the copy. `/api/scan` should be asked again then.
- **Progress:** one small line in the top bar (P). `/api/pulse` is asked regularly anyway and could carry it.

### 5.7 Restart, cancel, another video

| Situation | Behaviour | Measured in the prototype |
| --- | --- | --- |
| Worker stopped normally | encoder ends with it; `copy.status` stays `making`; the next start begins the copy again | yes, 0.6 s to stop, resumed |
| Worker killed hard | the encoder **lives on** and keeps writing. The new one must not share its file: a name per attempt, old partials removed at the start | yes, two encoders seen; no clash after the fix |
| Page reloaded | plays the original again | yes |
| Copy fails | `failed`, the original stays; offer to try again. For refused files say so | not run |
| Cancel | the upload can be cancelled as today. The conversion no longer needs cancelling, because nobody waits for it. "Back to the previous video" needs a way to reopen the archive that `server.mjs:138` already writes (nothing reads it today) | upload: unchanged |
| Another video opened | old copy aborted and waited for, partial removed, then the new project | yes |
| MP4 export while the copy is missing | reads the original. If both encode, the copy is `quiet`; better pause the copy while an export runs | export exact; the copy's encoder was held back in this test, so the two side by side were not measured |

### 5.8 Even earlier: before the upload has ended (opinion, one measurement)

The page holds the file already. `URL.createObjectURL(file)` can show and play it while it is being sent. It can also answer three questions before any upload: does the browser play it (`videoWidth`), is it longer than
allowed (`duration`), which shape has it.
[[BLOB]]

### 5.9 Order of work

1. Size decided once, both ways round; forced length; `describeSource` + packet list. Small, useful alone (repairs vertical export).
2. Project before the copy; stills, sound, export from the original; copy behind; resume at start.
3. Player clock and hand-over in the page. After this step H.264 opens at once.
4. Filmstrip from key pictures and from the encoder.
5. Growing copy for refused files, with parts that become the copy.
6. Picture from the chosen file before the upload ends; checks before the upload.

## 6. The prototype: what happened

Two trees, `app` (steps 1 to 3) and `app2` (plus 5). 366 lines added, 89 removed. Type check and build pass. Of the 27 existing tests around the changed parts 26 pass; the one that fails (`tests/import-api.test.mjs:15`) cuts
the connection "while the encode is running", a phase that no longer exists, and has to be rewritten. The complete test suite was not run.

[[PROTO]]

**Same picture in the running app** (number read from the element in front, compared with the real copy):

| Sample | after 17 jumps and steps, original | after 5 pauses, original | hand-over | after 17 jumps, copy |
| --- | --- | --- | --- | --- |
| 29.97 fps | 0 wrong | 1 wrong before the pause fix | 216 > 216, playhead still | 0 wrong |
| 24 fps | 0 | 3 before the fix | 175 > 175 | 0 |
| 60 fps | 0 | 0 | 414 > 414 | 0 |
| phone, variable rate | 0 | 0 | 203 > 203 | 0 |
| screen recording, variable rate | 0 | 0 | 310 > 310 | 0 |
| sound starts first | 0 | 0 | 202 > 202 | 0 |
| trimmed 29.97 fps | 0 | 0 | 298 > 298 | 0 |

**A draft with four cuts, played on the original while its copy was missing** (five samples, 20 cuts): nothing that was cut out came on screen, except one single 1/60 s picture of the 60 fps screen recording, once,
at a machine load above 20. On the copy the same test looks the same. In the four samples where it can be counted, 0 to 2 frames were missing before or after a cut, on the original as on the copy.

**Without the copy**, through the API (29.97 fps, phone, sound first, 60 fps): 40 of 40 feedback stills right, filmstrip and sound levels there, MP4 with three cuts exact to the frame (0 of 1 420 wrong) while the copy was still being made.

**Refused files in the app**: number-coded HEVC (29.97 fps) and ProRes (25 fps): workspace after about 1.0 s, picture after 2.2 to 2.5 s at a machine load of 19 to 25; 0 of 44 pictures wrong, also inside a draft with four cuts, which needs two growing elements; the
finished copy took over at the same picture (499 > 499, 411 > 411).

What did not work at first, and why it matters for the real thing:
- The hand-over never happened: the drawn picture was reported *before* `seeked`, and nobody asked again. Both must be awaited, in either order.
- `createClipRender` needs the copy's path even for exports that never read it (`server.mjs:306`).
- Mono sound measured on the original is 3 dB off without the copy's stereo format. Silence detection would have found other pauses.
- After a hard kill two encoders wrote the same partial file.

Shortcuts in the patch: thumbnail empty until the copy is ready; scene cuts not asked again; `LayerPanel` and `interpreter.mjs:159` untouched; parts of refused files not kept; no limit on buffered parts; poll of its own every 500 ms; the filmstrip still seeks
in the original; a trial-only delay (`VI_COPY_WAIT_MS`).

## 7. Found on the way (measured with the unmodified app)

- A 1080x1920 video becomes a 608x1080 project and is **exported as 608x1080**, a third of its pixels. For the planned shorts mode this comes first.
- A 1440x1080 video with 4:3 pixels (meant to be shown 1920x1080) is shown and exported squeezed, as 1440x1080 with square pixels.
- A video a fraction over 10 minutes is refused only after the complete upload.
- After a pause the picture on screen is often not the one the playhead names (1 to 5 of 5 pauses in seven samples, one frame beside it). The still in a feedback export is taken at the playhead's frame, so it can differ from what the user saw. One exact seek after a pause repairs it.

## 8. Risks

| Risk | How likely, how bad | Answer |
| --- | --- | --- |
| Safari and Firefox seek differently | not testable here; would show a neighbouring picture | asking for the beginning of a picture + 0.5 ms is the most tolerant request there is; the page can check `mediaTime` in `requestVideoFrameCallback` and fall back to the growing copy |
| Long gaps between key pictures make scrubbing slow until the copy is there | certain for phone and screen recordings | the copy follows; make it from the playhead outwards if needed |
| Encoder and playing video fight for the processor | see section 6 | `quiet`, pause the copy during exports |
| A damaged file becomes a project whose copy fails | rare | decode one picture before creating the project; check `nb_frames`; keep the original playing |
| Sound formats the browser cannot decode (AC-3, ALAC): silent until the copy is there | rare | codec is known from the probe: say so, or use the growing copy at once |
| Seek into the middle of a very long-lasting picture starts its sound from the picture's beginning when play is pressed | screen recordings | send the element to `begins(n)` on play; not done in the prototype |
| Picture buffer limit for growing copies of heavy files | certain above some 100 MB | remove distant parts |
| State row grows by the list of picture times | up to about 80 KB for ten variable-rate minutes (estimate) | drop it once the copy is ready |

## 9. Not verified

- Any browser but Chromium 159 headless on Linux; no hardware decoder, no Mac, no external disk. The upload speed there is unknown.
- Files from real phones and cameras: the kit's videos are generated.
- The complete test suite on the prototype; Premiere export, MCP server and the text CLI without a copy; a failing copy; HDR refusal (read only).
- A growing copy larger than the browser's buffer.
- Times on a quiet machine: other agents worked at the same time throughout.
