# The preview that plays edits without rendering

Topic: sound effects, laid videos, pictures and cuts in the page's own preview, and what the MP4 makes of them. Repository at `1d21e86`, not changed. Prototypes are two patches in this folder.

## In short

1. **Short sound effects are the weakest part of the preview.** At the real output they come 53 to 113 ms late or lose their first 20 ms, which for a click is the click. Of 40 effects a tenth of a second apart only 21 are heard at all. Moving the playhead by hand is silent.
2. **A prototype fixes this with about 200 lines** in the page and nothing in the data or the MP4: 40 of 40 heard, all whole, 8 ms early to 11 ms late at the real output. Two effects stand to the sample against each other.
3. **Every cut in a draft is heard late.** 50 to 124 ms of what was cut out go on, and the first 65 to 190 ms of the next scene are missing. So a draft sounds worse than its MP4, and a cut close to a word cannot be judged by ear. Same cause as 1. A second prototype takes the scenes' sound to the mixer as well.
4. **An inserted video stops right after it starts.** It stood still for 149 and 590 ms. That is a bug in three lines, reproduced without a browser and fixed in the prototype.
5. **Page and MP4 contradict each other over captions.** A video laid over a caption leaves the caption visible in the page and hides it in the MP4. This hits the most common use of an overwrite: other pictures while the voice goes on. Fixed in the prototype.
6. **A PNG or JPG becomes a video of one frame,** transparency gone, with the notice that it was laid. In the prototype pictures are clips like the others and are moved and resized on the video itself.
7. **Overwriting works without a render,** but both sounds play unless a slider is pulled to 0. The three things a person means (picture only, picture and sound, both) already exist in the data, only not as a choice.
8. **The number of clips is not what makes the preview heavy.** 40 effects cost about the same as none. The limit of 40 clips can go.
9. The MP4 puts sounds on the exact sample. It gets their colours wrong for pictures (#3366FF becomes #2C69FE in HD), and its sound takes longer with every effect.

## 1. How this was measured

Two test videos were made whose sound is noise with a fixed seed and whose picture carries its frame number as a bar code. Any 5 to 20 ms of a recording can then be found again in the file, to the sample. A self test finds planted sounds with an error of 0 samples.

| Mark | How | What it is good for |
| --- | --- | --- |
| **O** | The page is untouched. The browser plays to a private, silent sound device and everything that comes out there is recorded. | What a person hears. |
| **R** | Inside the page all sounds are led through a recorder, each source on its own track. | Whether a sound is there, whether its first milliseconds are cut off, how much starts scatter. **Not** good for absolute times or for cuts: led through the browser's mixer, a video's sound runs ahead of its `currentTime`. |
| **P** | Every picture the page puts on screen is read by its bar code. | Which frame is shown when. |

"Late" always means later than the video's own sound at that place, not later than the key press.

Machine: 4 cores, no GPU, headless Chromium, 11.6 ms base and 40 to 48 ms output latency. Eleven other agents worked on it at the same time, partly with encodes outside the shared lock. The runs marked O were made under that load (load average 15 to 30), today's code and the prototype alike; the runs marked R were made while it was calm. A Mac has a shorter sound path and decodes video in hardware, so its numbers will be better. The causes below are in the code and stay.

## 2. What the preview can and cannot do today

### 2.1 Sound effects

| Test (repository as it is) | | Result |
| --- | --- | --- |
| 6 effects of 0.3 s, one every 2 s | O | 5 of 6 heard, 53 to 113 ms late (median 59); 3 of the 5 without their first 20 ms |
| 40 effects of 0.3 s, one every 0.1 s | O | 21 of 40 heard, 35 ms early to 77 ms late; 4 of the 21 without their first milliseconds |
| The same 40 | R | 27 heard, 13 missing, 8 without their first milliseconds |
| 40 effects of 0.7 s, one every 0.25 s | R | 40 heard, 4 without their first milliseconds |
| 12 effects of 0.7 s, each one frame after the last | R | 7 heard, one of them 117 ms late, 3 without their first milliseconds |
| Play pressed with the playhead on an effect | O | heard with a weakened first 5 ms, 9 ms early to 14 ms late (3 tries) |
| Play pressed 1 to 30 frames before an effect | O | 45 to 127 ms late; the first 20 ms gone in 3 of 5, weakened in the others |
| 1.5 s loop with 2 effects | O | 10 of 12 heard, 45 to 164 ms late, none with a whole attack; 290 to 610 ms of silence at each turn (very busy machine; 105 to 135 ms in R while it was calm) |
| Playback at 0.5, 1.5, 2 and 4 times, 6 effects each | R | all heard, 0 to 17 ms of listening late, one 61 ms late at 4 times |
| Moving the playhead with the arrow keys or on the time scale | R | **nothing is heard at all**, neither the effect nor the video |
| 10 songs at the same time | R | all play, start between 29 ms early and 81 ms late |
| More than 40 clips | | refused: "클립은 최대 40개까지 얹을 수 있습니다." |

Why (all in the repository):

1. Every effect is its own `<audio>` element that gets `play()` (`ClipPlayer.tsx:115-133`). `play()` takes 20 to 100 ms, and only a page timer can correct it afterwards.
2. To hide that, the element starts early and silent and its `volume` is raised on a page tick (`timeline-clips.mjs:183-184`, `ClipPlayer.tsx:117`). A new volume only reaches sound that has not been handed to the loudspeaker yet, so the first 20 ms or more stay silent. A click or a snare *is* its first 20 ms.
3. Only 4 clips beyond the ones playing are kept loaded (`clipsNear`, `timeline-clips.mjs:196`, `limit = 4`), and that list is refreshed from the React position, about 4 times a second (`ClipPlayer.tsx:73`). Ten effects a second do not get through that.

### 2.2 Cuts in a draft, inserted videos

| Test | | Result |
| --- | --- | --- |
| Draft with 9 cuts: sound | O | 50 to 124 ms (median 65) of what was cut out are still heard; the next scene is heard from 65 to 191 ms (median 80) into itself; silence up to 114 ms (median 23) |
| The same: picture | P | the first picture of the next scene comes 17 to 50 ms after the last one of the scene before (median 33); no picture of a removed part is shown |
| Music over the same draft | O | the song is 2 to 62 ms behind its place (median 24) and plays 5 % faster for 40 % of the time to catch up, because the draft's clock jumps forward by 7 to 138 ms at each cut |
| 3 videos inserted between scenes | R, P | silence of 335, 175, 75, 70, 620 and 85 ms at the six edges; the picture stood still for 149 ms at the first and 590 ms at the third insert |

- **Cuts.** At a cut the player mutes one video and opens the other (`swap()`, `timeline-player.mjs:145-150`). That only acts on sound that was not handed over yet, the same cause as above. So the part that was cut out goes on for a moment, and the first syllable behind the cut is lost. For the picture, leaving 36 ms early (`LEAVE_EARLY`, line 11) hides it.
- **Inserts.** `planClipPlayback` starts the insert early (`timeline-clips.mjs:184`). In the next tick the page has measured how long `play()` really took, the lead shrinks, line 184 no longer applies, and line 185 stops the element and, once it has moved more than 17 ms, sends it back. The page's event log shows play, 20 ms later seek and pause, play again, and the picture 149 or 590 ms later. `kit/run/player/bin/early-start.mjs` replays it through the function alone: with a lead of 120 ms that turns into 50 ms, today's code gives play, pause, play and 50 ms of standing still; the prototype gives play. This is a bug, not a limit, and it affects every long clip, music too.

### 2.3 Pictures over the video

| Test | | Result |
| --- | --- | --- |
| A video that covers the whole picture, 3 times | P | works without a render; first and last picture 1 frame early to 3 frames late, no flash of the video below |
| Picture in picture | P | in step, 62 pictures compared, mostly the same frame |
| Default sound of a covering video | code, R | **both sounds play** (`timeline-clips.mjs:52`: `volume: 1, originalVolume: 1`) |
| A caption under a covering video | page and MP4 | **visible in the page, missing in the MP4** (`kit/shots/player-caption-order.png`). Page: `.vi-version-graphics { z-index: 2 }` in `VersionVideo.css:6` lifts captions over laid clips, paused and playing. MP4: `encodePart` draws captions first and clips on top (`movie.mjs:77-99`) |
| PNG or JPG dropped on the video | | accepted, but turned into a **video of one frame**: at most 1/30 s long, transparency gone. The notice still says it was laid. (`apps/worker/timeline-clips.mjs:40` treats it as a video) |
| Moving or resizing on the video | code | not possible. 화면 (6 places) and 크기 in the clip bar only |
| 2 to 4 more videos of 95 MB each over a draft (4 to 6 video elements) | | the app still answers; the browser stops loading about 11 s ahead. Six connections per host are not a problem at this size |

### 2.4 The MP4

| Test | Result |
| --- | --- |
| Start of 40 effects in the finished file | **0 samples off**, all 40 |
| Where the original goes silent under a clip that replaces it (6 places) | stops 1.5 to 16 ms and returns 4 to 20.5 ms after the asked frame, in one hard step: `volume=…:enable` acts on whole blocks of 1024 samples (`clip-graph.mjs:67`) |
| Colour of a logo #3366FF in an HD file | (44, 105, 254) instead of (51, 102, 255). Computed for others: pure green would become (0, 215, 0). Pictures are converted with the matrix of old television (no `out_color_matrix` anywhere in `apps/worker`) |
| Sound of a 60 s MP4 with 1, 10, 40, 100, 200 effects | 1.9, 2.0, 2.6, 3.5, 5.7 s: one FFmpeg input and filter chain per effect (`clip-graph.mjs:49-70`) |
| Any change of one clip | the whole sound is made again (`encodeSound`, `movie.mjs:101`); for 10 minutes that is 15 to 36 s |

The preview has no limiter, the MP4 has one (`alimiter`, `clip-graph.mjs:70`). Many loud effects at once clip in the page and not in the file.

### 2.5 Load on the machine

Playing with 10 or 40 effects costs about the same as without: 54 to 68 % of one core and 307 to 423 MB, against 55 % and 281 MB (R, today).

## 3. Prototype: short sounds on the browser's mixer

In a copy of the repository (`kit/reports/player-prototype.patch`, 24 files, 1185 lines with 14 new unit tests; it applies to `1d21e86`). Sounds whose file is up to 30 s long are decoded once and handed to one `AudioContext` 1.25 s ahead, together with the moment they are due. Everything longer stays in media elements, as today.

| Part | What it does |
| --- | --- |
| `packages/core/sound-schedule.mjs` (new, 82 lines, no browser in it) | Where the timeline is on the mixer's clock, when each sound starts, from which sample, its fades, what has to be handed over again |
| `apps/web/src/soundBoard.ts` (new, 111 lines) | Decodes each file once, hands over, takes back, plays 90 ms slices while the playhead is moved by hand |
| `apps/web/src/mixer.ts` (new, 7 lines) | The one `AudioContext`, woken by the first click or key |
| `ClipPlayer.tsx`, `VideoWorkspace.tsx` | Short sounds go to the board; a loop's end is passed on |

**Result**

| Test | | Today | Prototype |
| --- | --- | --- | --- |
| 6 effects, one every 2 s | O | 5 of 6 heard, 53 to 113 ms late (median 59); 3 of the 5 without their first 20 ms | 6 of 6 heard, 8 ms early to 4 ms late (median 1 ms early), all whole |
| 40 effects, one every 0.1 s | O | 21 of 40 heard, 35 ms early to 77 ms late; 4 of the 21 without their first milliseconds | 40 of 40 heard, 1 to 11 ms late (median 4), all whole |
| 12 effects one frame apart | R | 7 heard | 12 heard |
| Play pressed on an effect | O | heard with a weakened first 5 ms, 9 ms early to 14 ms late (3 tries) | heard twice, 80 to 104 ms apart, in the first build; the cause was fixed afterwards (point 2 below), not recorded again at the real output |
| Play pressed 1 to 30 frames before | O | 45 to 127 ms late; the first 20 ms gone in 3 of 5, weakened in the others | 3 to 30 frames before: 3 ms early to 3 ms late, all whole. 1 frame before: twice, as above |
| Loop | O | 10 of 12 heard, 45 to 164 ms late, none with a whole attack; 290 to 610 ms of silence at each turn (very busy machine; 105 to 135 ms in R while it was calm) | 12 of 12 heard, 11 ms early to 17 ms late for ten of them, 28 and 151 ms late for two after the video itself had stalled; three stuttered at their start, fixed afterwards (point 6 below). The silence at the turn stays |
| Moving the playhead by hand | R | silent | heard 0 to 10 ms after the key press |
| Two effects against each other | O | up to 112 ms wrong | 0 to 9 ms while the clock settles, then 0 samples |
| Processor / memory with 40 effects | R | 68 % of a core / 413 MB | 57 % / 345 MB |

**What had to be learned** (each one cost a wrong result first)

1. *The clock.* A playing video reports its place in steps of one sound buffer. Single readings scatter by 8 to 16 ms, the middle one of the last 2 s by 2 to 5 ms. So the clock is the median of the last 120 readings; a reading more than 25 ms away means a jump and starts it again.
2. *The first readings after `play()` are 75 to 20 ms wrong*, always in the same direction. A sound that starts right at the playhead was started, and started a second time once the clock was right: it was heard twice, 80 to 104 ms apart. The prototype now learns this lag at every start. On the recorded readings the first guess is then 18 ms off at most, later ones 1 to 8 ms (calculated, not heard).
3. *Whole samples.* A start time between two samples makes the browser blend neighbours and dulls a click (level 0.5 to 0.99 instead of 1.00). Start and offset are rounded to samples.
4. *The moment that is heard* is `getOutputTimestamp()`, not `currentTime`: 40 to 48 ms apart here, more with wireless headphones (general knowledge, not measured). It fits a video that plays to the loudspeaker itself. A video that is led through the mixer (`mediaAmplifier.ts`, scenes above 100 %) runs ahead by about that much and needs the other clock. Not handled in the prototype.
5. *Attack before accuracy.* When play is pressed on an effect, the effect starts whole and a few milliseconds late instead of on time without its first part.
6. *A sound that is about to start must be left alone.* A finer clock moved waiting sounds until the last moment. When that happened less than 30 ms before the start, 10 ms of the sound had already gone out, and it began again: a stutter, found in the loop recording. Now nothing is taken back within 30 ms of its start, and a sound of up to 2 s plays on when only the picture stutters (unit test).
7. MP3, M4A, OGG, Opus and FLAC begin at the same sample in the browser and in FFmpeg (0 samples apart, one 0.7 s sound each). So **a dropped file can be heard from the page's own memory at once** (decoding took 6 to 73 ms), while the server is still storing it.

**Open:** at speeds other than 1 the pitch of short sounds changes (media elements keep it). For effects other editors do the same; for speech recorded as a short file it is wrong. Files over 30 s that are used as many short clips still go through elements.

## 4. The next step: the scenes' own sound from the same mixer

Muting one video and opening the other cannot be made exact, because the browser applies it to sound that is not handed over yet. If the sound of the scenes is scheduled like the effects, the cut is on the sample and there is nothing to switch.

It was built into the draft player of a second copy (`kit/reports/player-scene-sound.patch`, on top of the first patch): the worker hands out the original's sound as plain samples, the page schedules it 1.5 s ahead, **the sound is the clock**, and the two silent videos are steered after it by running 2 to 30 % faster or slower for a moment. Pause, jump, other speeds and the end of the draft were tried and work. At other speeds, and in drafts that contain a scene with a changed speed, it falls back to today's way.

It ran once at the end of a very busy phase: the sound led after 56 ms, both videos stayed silent, no piece of sound was handed over late, and the picture lagged behind it by up to 400 ms because the machine drew only about 15 pictures a second. The accuracy of its cuts at the real output is not measured yet.

What it needs from the worker: a stretch of 5 s taken out of a 10-minute video takes about 100 ms. With the noise video it was compared with the whole file decoded: 0 samples off and no difference from its first sample on. Decoding all 10 minutes once takes 1.3 s but leaves 115 MB. So stretches on demand, two ahead.

What it brings beside the cut itself: the timeline no longer jumps at a cut, so music under a draft has nothing to catch up; scenes above 100 % need no second way (`mediaAmplifier.ts`); the original can be lowered under a clip in a ramp on the exact sample; and page and MP4 can take the same list of sounds.

A cheap version without new sound code: switch the sound earlier than the picture by `AudioContext.outputLatency`. It would bring the error down to about one page tick, 16 ms (estimate, not tried).

**The target (opinion):** one pure function in `packages/core` that turns a timeline and its clips into a list "this file, from this sample, for this long, at this moment, with this level curve". The page hands that list to the browser's mixer, the worker mixes the same list for the MP4. Scenes, effects, music and the sound of laid videos are then the same thing. Speed changes need their stretched sound from the worker, made with the same `atempo` as the MP4.

## 5. Prototype: pictures as clips, moved on the video

Also in the first patch. A picture is a clip like the others, `kind: 'image'`, so trimming, splitting, dragging, lanes, undo, stacking and carrying over to another draft work without new code.

- **Data.** `ClipMedia.kind` gets `'image'`. Its file counts as 20 minutes long and a new clip takes 3 s from the middle, so both ends can be pulled out. No new fields in `TimelineClip`, no change of old projects.
- **Server.** `prepareClipMedia` recognises a picture first (`sharp`), turns it upright, limits it to 2560 px, keeps PNG with transparency and makes JPEG of the rest. 0.4 s from choosing the file to seeing it.
- **Preview.** `<img>` in the clip stage, visibility and opacity set by the same tick as the videos. All pictures near the playhead are kept; they need no connection and no decoder.
- **MP4.** One input, one `overlay` with `eof_action=repeat`; the picture is scaled once. Fades use the same straight lines as sound fades, and the right colour matrix. Part keys contain only what is really drawn, so untouched parts come from the cache as before.
- **On the video.** `ClipTransform.tsx`: take hold anywhere, corners keep the shape, it sticks to edges, middle and margin within 7 px (Alt switches that off), arrow keys move by 0.5 %. While dragging only styles change; it is saved once when let go, so undo takes it back in one step. It works the same for videos.

Checked: the picture is there from its first to its last frame in the preview and in the MP4 (frames 19 to 160 compared, fades included); over and under a video; pushed in between scenes (45 frames when stepping, 1.47 s when played); undo and redo; the shape after resizing (2.0000 for a 2:1 logo). `kit/shots/player-image-3-resized.png`, `kit/shots/player-image-fades.png` (upper row preview, lower row MP4), `kit/shots/player-caption-order.png` (lower row: transparent logo today, prototype preview, prototype MP4).

Not done: iPhone pictures (HEIC) were not tried; `sharp` as it comes from npm usually cannot read them, on a Mac `sips` can convert them (neither tried). Handles at the edge of the frame are cut off by the stage and must be drawn inside.

## 6. Overwrite: how it fits in

The picture part works today. The data model needs one optional field; the rest is names and defaults (opinion, except where a line is given).

**Three ways to lay a video, as one control with three buttons.** All of them are values that exist already:

| Button | `volume` | `originalVolume` | When |
| --- | --: | --: | --- |
| 그림만 | 0 | 1 | Other pictures while the voice goes on. The most common one for a solo creator. |
| 그림+소리 | 1 | 0 | A real overwrite. |
| 섞기 | 1 | as set | Both are heard. **This is what happens today without being asked.** |

- **Default** 그림만, then whatever was chosen last. Today a covering video always brings its sound on top of the voice, and the way out is a slider that has to be pulled to 0.
- **Length:** with 시작/끝 (I, O) set, the video fills exactly that stretch: `startFrame` = in, `durationFrames` = the shorter of stretch and file.
- **Shape:** a video is fitted *into* its place (`object-fit: contain`; `clipPlace`, `clip-graph.mjs:37`). A tall phone video laid over a wide one leaves the original visible left and right. New optional field `fit: 'cover'` for a video that fills the picture: `object-fit: cover` in the page, `force_original_aspect_ratio=increase,crop=w:h` in the MP4. Without the field everything stays as it is.
- **Edges of the sound:** the original is switched in one step, in the page on a page tick (`ClipPlayer.tsx:103-104`), in the MP4 up to 20 ms late. Both should be a ramp of 5 ms on the exact sample. In the page this needs the original's sound on the mixer (section 4).
- **Captions stay on top.** The page does it already. In the MP4 the two loops of `encodePart` change places for drafts; in versions that were rendered before, captions are part of the picture and stay as they are. Done in the prototype for the export in parts. The one-run fallback (`writeAtOnce`, `engine.mjs:246`) still draws clips last: there the captions' frames would have to be shifted by the inserted videos.

## 7. The MP4 side of many sounds

`apps/worker/sound-mix.mjs` in the patch mixes all short sounds in one pass in Node and pipes the samples to FFmpeg, with the same arithmetic as the page. It is **not** connected to the export yet; it was run beside today's filter graph:

| Effects | 60 s, graph | 60 s, one pass | 10 min, graph | 10 min, one pass |
| --: | --: | --: | --: | --: |
| 1 | 2.0 s | 2.9 s | | |
| 10 | 1.9 s | 2.0 s | 15.6 s | 17.2 s |
| 40 | 2.7 s | 1.9 s | 18.4 s | 18.1 s |
| 100 | 4.2 s | 1.6 s | | |
| 200 | 6.0 s | 2.1 s | 35.6 s | 18.2 s |

The samples are the same (difference 0, or below −147 dB). Time no longer grows with the number of sounds. What remains is the AAC encoder: 15 to 18 s for 10 minutes, on one core, again after every change of any clip. To get rid of that, the sound must be encoded in pieces that are kept, like the picture already is (idea, not tried here).

## 8. What each addition touches

| Addition | Shared | Page | Server and MP4 | Size |
| --- | --- | --- | --- | --- |
| Short sounds on the mixer | `sound-schedule.mjs` new; `resolveClips` passes `mediaFrames` | `soundBoard.ts`, `mixer.ts` new; `ClipPlayer.tsx`; `stopAt` in `VideoWorkspace.tsx` | nothing | about 200 lines |
| Early-start bug of inserts and long clips | `planClipPlayback`, `timeline-clips.mjs:183-185` | nothing | nothing | 3 lines |
| More than 40 clips | `CLIP_LIMIT`, `timeline-clips.mjs:13`; `INTO_MAX_FRAMES` depends on it (line 22) | lanes: 40 short effects make many rows of 26 px with bars 1 px wide; group them | graph gets slow, see 7 | 2 lines |
| Pictures as clips | `types.ts:44`; the `kind` tests in `timeline-clips.mjs:29,37,53,227` | `ClipPlayer.tsx`, `ClipBar.tsx`, `ClipLanes.tsx`, `useTimelineClips.ts:151,203`, `accept` of the file input in `VideoWorkspace.tsx:882` | `timeline-clips.mjs` (`prepareStill`), `clip-graph.mjs` (`stillPicture`), `movie.mjs:56-99,129`, `server.mjs:304` | about 90 lines |
| Moving and resizing on the video | `clip-region.mjs` new (37 lines) | `ClipTransform.tsx` new (71 lines), one line in `VideoWorkspace.tsx`, `place` in `ClipPlayer.tsx` | nothing | about 120 lines |
| Captions above clips in the MP4 | | nothing | `encodePart` and `partRecipe` in `movie.mjs`, one option through `renderVideo` (`engine.mjs`), `createClipRender` (`server.mjs`) | about 10 lines |
| Three ways to overwrite | defaults in `createClipPlacement`, `timeline-clips.mjs:52` | `ClipBar.tsx:63-68`, drop with I and O in `VideoWorkspace.tsx:679` | nothing | not built |
| `fit: 'cover'` | `validateClip`, `EDITABLE` (line 20) | `ClipPlayer.tsx` | `clipPlace`, part key | not built |
| Scenes from the mixer | `timeline-player.mjs` (optional `sound`, 36 lines) | `sceneSound.ts` new (84 lines), `VersionVideo.tsx` | one route and one PCM file per video | about 150 lines |
| A dropped sound is heard at once | | `useTimelineClips.ts:160` refuses files while others upload; local file to `soundBoard.ts` | nothing | not built |
| Effects, pictures and covers proposed by an AI | `edit-plan.mjs:101-105` knows only keep, cut, speed, volume and text | the plan's list | a named list of the sounds at hand in the handoff | not built |

## 9. What I would do, in this order (opinion)

1. **Short sounds on the mixer, and the early-start fix.** Small, separate from everything else, heard in every session.
2. **Captions above clips in the MP4.** Ten lines, and without them what was seen is not what is exported.
3. **Pictures as clips with moving on the video.** The user asked for it, and today a dropped PNG looks like a defect.
4. **Three ways to overwrite with 그림만 as the default, I and O as its length.** Mostly names.
5. **Scenes of a draft from the mixer.** The largest step and the one that makes a draft sound like its MP4. Until then every cut in a draft sounds worse than it is.
6. **A dropped sound is heard at once** from the page's memory, and files may be dropped while others are still uploading.
7. One-pass sound for the MP4 together with 5, so that page and file share one mixer.

## 10. Not verified

- Nothing was tried on a Mac, in Safari, with real speakers or with wireless headphones.
- Every number comes from a machine that others were using.
- Real sound effects were not used, only noise bursts of 0.3, 0.7 and 2 s. Whether a listener notices 5 ms was not tested; nobody listened.
- On the copy the 43 existing unit tests for clips, sequence, player and movie parts pass, and 14 new ones. `timeline-clips-api` fails at one line by design (it expects the 41st clip to be refused). `movie-parts-native` ran into its own 60 s limits on the busy machine. The rest of the suite was not run on the copy.
- The way to Premiere (`premiere-export.mjs`) carries no laid clips at all today (the word does not occur in it); what it should do with effects and pictures was not looked at.

## 11. Files

| File | What |
| --- | --- |
| `kit/reports/player-prototype.patch` | Short sounds, pictures, moving, captions above clips, early-start fix, one-pass mixer; with 14 unit tests |
| `kit/reports/player-scene-sound.patch` | Scenes from the mixer; goes on top of the first |
| `kit/shots/player-*.png` | Pictures named in the text |
| `kit/run/player/bin/` | The scripts that recorded and analysed; `harness.cjs`, `dsp.mjs`, `s1` to `s17`, `a1` to `a6`, `early-start.mjs` |
| `kit/run/player/res/quiet.txt` | How busy the machine was during the last runs |
