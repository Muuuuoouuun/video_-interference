# How quickly the interface reacts (ui-speed)

Repository measured: `1d21e86` (not changed). Prototype: a copy with its own history, exported as
`kit/reports/ui-speed-prototype.patch` (apply on `1d21e86`). All line numbers are the repository's, not the prototype's.

## 1. Answer

1. **The picture stands still while the playhead is dragged.** The ruler and the playhead follow the pointer at 55-60 fps, but the
   video shows 1 picture in a drag of 4-9 s: every move breaks off the search of the move before (`timeline-player.mjs:223`). Same for
   holding an arrow key and for pulling the side of a cut. This is the largest gap to Premiere or CapCut. About 15 lines fix it
   (1 -> 34 pictures in the same drag). With a small copy of the video as well it is (not filled in).
2. **Saving feedback waits for two requests and redraws all 150 cards twice.** (not filled in) ms until the text field is free and the
   card is there, (not filled in) ms in the prototype.
3. **Every edit, undo and draft switch waits for the server and 0.5 MB of answer** although the page could work the result out itself.
4. **One moved frame draws the whole app** (13 ms of React per frame, 0.7 ms in the prototype), one letter in a card editor draws
   150 cards (15.8 ms, 0.9 ms).
5. **What is fine:** typing in the composer (one frame), dragging a clip (60 fps), playing (no long tasks), memory (levels off),
   start (usable after 0.5-0.9 s with the heavy project).

## 2. Setup and what the numbers mean

* Heavy project (2 min talk, 1080p): 150 feedbacks, 3 drafts with 10, 20 and 60 edits (cuts, captions, speed, volume), 20 clips with
  sound (11 short effects, 4 songs, 4 videos, 1 voice), 12 markers; after creating it through the API it has 94 versions, 40 scenes and
  25 captions on the last draft. Light project: same video, 5 feedbacks, 2 markers, no draft.
* Production build, Chromium headless 1440 x 900 at scale 1, 4-core Linux VM **without a graphics card**, shared with other agents:
  load average 11-33 during the runs. Measurements ran one at a time under the lock, my browser and servers with priority. Absolute
  values are therefore worse than on a desktop Mac, video decoding in particular is done in software. Before/after pairs always ran
  directly after each other in one turn and are the reliable part.
* `first` = input event to the next painted frame (Event Timing time stamps and `requestAnimationFrame`), `timeline` = the edit is on
  the timeline, `picture` = the video has finished searching and shows the right frame. Values are `median / p95`, `n` = repeats.
* `CPU` = processor time of the page's main thread per action (thread clock), hardly affected by the other agents.
* The page plays the app's own 1080p preview (138.6 MB, a key frame every 0.5 s, `engine.mjs:41-59`), not the source.

## 3. How fast it is now (original)

| Action | Heavy | Light | Notes |
|---|---|---|---|
| Open, cold: first paint / usable | 508 / 657 ms (load ~8), 878 ms (load ~27) | 360 / 359 ms | scripts 212-328 ms, style 78 ms, layout 113 ms; long tasks 2, longest 234 ms, 320 ms in total |
| Open, warm: usable | 475-553 ms | 148 ms | long tasks 206-230 ms; light 0 |
| Letter in the feedback field | 10-13 / 22-36 ms | 6.8 / 9.7 ms | script 1-2 ms |
| Letter in a card's editor | 19-24 / 31-38 ms | 6.2 / 17.5 ms | script 10-15 ms, 150 cards drawn |
| Next feedback by arrow key: first / picture | 58-64 / 123-145 ms | 25 / 110 ms | |
| Play: first / moving | 24-37 / 116-132 ms | 11 / 35 ms | |
| Pause: first / stopped | 27-33 / 43-44 ms | 16 / 30 ms | |
| Click on the timeline: first / picture | 32-53 / 195-324 ms | 16 / 123 ms | |
| Drag on the timeline: move to paint | 12-14 / 21-35 ms, 55-60 fps | 11 / 19 ms, 60 fps | **1 picture** in 3.4-8.7 s in both |
| Hold an arrow key (60 steps in 2 s) | 21 / 35 ms | not run | 4 pictures |
| Drag a clip (sound / video) | 12 / 18-19 ms, 60 fps | no clips | drop to paint 18-21 ms |
| Cut (W): timeline / picture | 113-227 / 280-391 ms | 44 / 186 ms | server 44-53 ms, long tasks 51-63 ms per edit; light 5 ms, 0 |
| Undo: timeline / picture | 108-110 / 136-146 ms | 27 / 44 ms | |
| Redo: timeline / picture | 80-102 / 97-121 ms | 28 / 44 ms | |
| Switch draft: timeline / picture | 112-199 / 141-282 ms | 23-40 / 38-52 ms | |
| Save feedback: first / card / field free / all | 74-78 / 130-142 / 287-323 / 324-359 ms | 30 / 79 / 108 / 129 ms | |
| Open dialogs: shortcuts first / later | 113 / 68 ms | 47 / 37 ms | close 67 / 27 ms |
| AI edit plan first / later | 396 / 84 ms | 336 / 38 ms | the first time a script is fetched |
| Trash first / later | 43 / 91 ms | 26 / 33 ms | |
| Playing 6 s | 53 fps, 154 of 180 pictures, 2 dropped, main thread 30 % | 60 fps, 180, 0, 12 % | no long tasks in either |
| Memory, 279 actions in 56 s | JS heap 7.8 -> 14.0 -> 13.5 -> 13.8 MB, nodes 11,585 -> 11,356, renderer 317 -> 500 -> 565 -> 526 MB | not run | levels off, no leak seen |

An early run gave 619 ms for a cut and 858 ms for a save; my own build disturbed it, so it is left out.

### Main thread per action (CPU ms, median of 3)

| Action | Original heavy | Original light | Prototype heavy |
|---|---|---|---|
| Letter in the feedback field | 8.3 (script 1.0) | 4.9 | 7.8 |
| Letter in a card's editor | 19.5 (script 10.1) | 6.0 | 9.5 (script 1.5) |
| Next feedback | 65 (style 9.6) | 0.7 (no more cards) | 77.5 |
| One frame step | 15.7 (script 5.6) | 9.5 | 16.0 (script 3.0) |
| Click on the timeline | 53 | 11 | 41 |
| Drag 1 s (60 moves) | 607 (script 188) | 380 (112) | 561 (script 72) |
| Play 3 s | 551 (script 68) | 267 (37) | 586 (script 42) |
| Drag a clip 1 s | 257 (script 100) | - | 261 (104) |
| Cut | 125 (style 9.5, layout 11) | 32 | 127 |
| Undo | 180 (style 20) | 27 | 183 |
| Switch draft | 267 (style 42) | 7 | 237 |
| Save feedback | **291** (script 76, style 45) | 78 | **105** (script 32, style 7) |
| Open the shortcut dialog | 88 (style 26) | 52 | 70 |

(This part was not finished: the round ended here.)

Reading: the prototype makes the page **answer earlier**, it does not make an edit cheaper for the browser. After a cut about 500
elements are restyled (22 ms) and the timeline is painted again; that part is the same in both.

## 4. Causes, ordered by what the user gains

### 4.1 The picture does not follow the playhead (every session; impact 5)

* `VideoWorkspace.tsx:460-467` `moveTo` sets `currentTime` for every pointer move (:465). `timeline-player.mjs:205-223` `go` -> `send`
  (:223) hands each one straight to the element. Chrome throws away a search that is replaced by a new one, so it never shows a frame
  until the pointer rests. Checked: 0 `seeked` events during a 3 s drag, 5 of 5 screenshots identical.
* Same path for a held arrow key and for `peek()` while the side of a cut is pulled (`VideoWorkspace.tsx:645-648`): 3 pictures in 2.5 s and
  78 moves, 21 in the prototype. The user cannot see where the cut will land, which is the whole point of pulling it.
* One search in the file the page plays takes (not filled in) here; a 540p copy (not filled in).
* Change: in `timeline-player.mjs` keep only the newest wanted place while a search runs, and send it when `seeked` arrives (prototype,
  `send`/`follow`, 25 changed lines; `play()` must first take the last wanted place).
* Next step: a 540p copy with a key frame every 10 frames made at import (27 s for 2 min in software here, 9.7 MB) used while
  dragging: (This part was not finished: the round ended here.)

### 4.2 Saving feedback (every feedback; impact 5)

* `confirmed-mutation.mjs:2-6` with `App.tsx:194-201`: the write is followed by a full `GET /api/state` (526 KB) and only then `busy`
  ends and the promise resolves; `Composer.tsx:187-191` clears the field after that. Two requests in a row, 19-37 + 9-15 ms on the
  server, the rest is drawing.
* `busy` is part of `cardShared` (`RequestPanel.tsx:342-346`), and the second answer brings new objects for every feedback. So one save
  draws every card four times: 671 `FeedbackCard` and 3,440 icons in 8 commits, 98.8 ms of React. Switching `busy` changes `disabled` on
  every button in them: 4,202 and 4,220 elements restyled (27 + 25 ms), layout with 3,981 dirty objects (15 ms). Total per save: style
  100 ms, layout 45 ms, in a trace.
* Change: the page gives the feedback its id (`comment_...`), shows card and empty field at once and stores it behind; when the server
  refuses, card and text come back. `POST /api/comments` accepts that id. Checked: two quick saves, a save right after a cut, a refused
  save (text back in the field, message shown).

### 4.3 Edits, undo, redo and drafts wait for the server (every edit; impact 4)

* `useDrafts.ts:78-97` `run`: nothing changes on screen before the answer; then `loadPictures` (:56-63, up to 400 ms for a new
  caption) and only then `adoptState` (`App.tsx:155-170`).
* Server per edit: `server.mjs:816-819` -> `editDraft`, `store.mjs:12-13` writes the **whole** project as one JSON text (2.4 MB) on every
  change, then answers with `publicState()` (:79-84) = 526-548 KB. It grows with the number of steps: 5 ms / 64 KB for the first edits,
  31-37 ms / 532 KB after 90. Of the answer 467 KB are versions (captions 242 KB, scene maps 133 KB), 59 KB feedback, 5 KB clips.
* The answer is new objects throughout, so an edit draws all cards again although no feedback changed (`FeedbackCard` 167 times, 11 ms of
  the 26.5 ms of React for a cut; undo 26.3 ms, draft switch 34.4 ms, there 22 ms are cards). `share-state.mjs` in the prototype keeps
  what is equal.
* A busy server (an MP4 being made) delays every one of these; the page itself would not have to wait.
* Change: `packages/core/edit-step.mjs` works out the next step in the page with the same code as the server, the request goes out
  behind, the answer corrects it. `X-State: compact` sends a version only once (536 -> 149-162 KB).
  Checked with 120 random actions: 93 of 100 were worked out exactly like the server (the other 7 change nothing), 0 refusals;
  0.14 ms in the page against 26 ms on the server.

### 4.4 One moved frame draws the whole app (dragging, stepping, playing; impact 4)

* `currentFrame` is state of `App` (`App.tsx:91`, set through `onFrameChange` :578). Each step: `App` -> `VideoWorkspace` -> everything
  that gets `position` or `frame`. React per frame step 13.0 ms, click 22.0 ms, 3 s of playing 112 ms in 12 commits, 1 s of dragging
  286 ms in 60 commits.
* `memo` is there but broken by new values each time: `EditLanes` (`EditLanes.tsx:33`) by `points` which contains the frame
  (`VideoWorkspace.tsx:651`), 52 ms per second of dragging; `ClipLanes` (`ClipLanes.tsx:13`) has no `memo` and lays out its lanes again
  (:18), 27 ms; `RequestPanel` by `heading`, 22 ms; `reviewRange` is a new object in every render (`App.tsx:182`).
* Change: `playhead.ts`, a store outside React state (14 lines, `useSyncExternalStore`); the parts that show the place (timecode, ruler,
  playhead, composer time, reach tool) listen to it. React per step 0.7 ms, click 0.8 ms, 3 s playing 5.6 ms, 1 s dragging 37.6 ms.
* What the user sees of it on this machine: frames were already on time at 60 Hz, so the wait per frame does not change; the worst
  frames do (86 -> 70 ms, long tasks 1 -> 0 while an arrow is held). It matters on a 120 Hz display and leaves room for the picture.

### 4.5 One letter in a card draws 150 cards (editing feedback; impact 3)

* `commentDrafts` is in `cardShared` (`RequestPanel.tsx:343`): a letter gives all cards a new `shared`: 150 `FeedbackCard` and 651 icons,
  15.8 ms of React per letter, 12 ms of script in the build.
* All 150 cards are in the page although 4-6 are visible: 8,038 elements, 2,062 with cards made only near the view.
* `theme.css:591` `content-visibility: auto` with a guess of 92 px: jumping to a far card lands beside it (3 of 5).
* Change: one `CardView` per card that keeps its identity while nothing it shows changed, fixed handlers, and only cards within 900 px of the
  view are built. 0.9 ms of React per letter.

### 4.6 The browser's own work after an edit (every edit; impact 3)

* About 496 elements are restyled in 22 ms (44 us each; 2,067 rules in one 196 KB file) and 456 layout objects are laid out. Script asks for the width in the middle of
  it, so it happens inside React's commit: `VideoWorkspace.tsx:362-365` reads `timeline.clientWidth` after **every** version change
  only to notice a later resize. Removing the read saves little by itself (the work is needed for the frame anyway); it stops the page
  from doing it twice.
* `TimelineMarkers` has `key={viewKey}` (`VideoWorkspace.tsx:909`): a draft switch throws the row away and builds it with a guessed
  width of 640, reads `clientWidth` (`TimelineMarkers.tsx:69`, 51 ms of forced layout in the profile) and draws again. The key is not
  needed (prototype without it; 24 of 24 tests pass).
* `SubmitTextarea.tsx:38-45` sets `height: auto` and reads `scrollHeight` on every letter: two layouts of the whole page, 6 ms in the
  trace. `field-sizing: content` with `max-height` does it without script (Chrome 123+, Safari 26.2; keep the script as the fallback).

### 4.7 First opening of the AI dialogs (first time per session; impact 2)

* `Deferred`/`lazy` fetches the script when the button is pressed: 396 ms the first time, 84 ms later. Fetch it on hover or 2 s after
  the start (11.8 KB).
* The shortcut dialog is a DOM of 2,614 restyled elements when it opens (32 ms style, 11 ms layout): `showModal()` makes the rest of the
  page inert and restyles it. Fewer elements in the page (4.5) helps here too: 113 -> not measured, CPU 88 -> 70 ms.

### 4.8 Start (once per session; impact 1)

* `index.js` 606,706 B, one style sheet 196,536 B, font 2,057,688 B, sent uncompressed from the same computer (compression would gain nothing noticeable). Only
  210 K of 583 K characters of script and 60 K of 197 K of style are used right after the start. react-dom is the largest part.
* Cards near the view only: script 328 -> 276 ms cold, 163 -> 106 ms warm; usable 878 -> 921 (cold, no difference beyond noise),
  553 -> 506 ms (warm).

## 5. Prototype: before and after

Paired runs, heavy project, both servers in one turn. A = cards, B = edits at once, C = playhead, D = picture follows, E = feedback at once.

| | Original | Prototype | Which part |
|---|---|---|---|
| Pictures shown in one drag (181 moves, 4.3 / 4.7 s) | 1 | **34** | D |
| Pictures while an arrow is held (60 steps) | 4 | **16** | D |
| Pictures while the side of a cut is pulled for 2.5 s | 3 | **21** | D |
(This part was not finished: the round ended here.)
| Letter in a card's editor | 23.5 / 37.9 ms | **13.4 / 21.2 ms** | A |
| - React for it | 15.8 ms | **0.9 ms** | A |
| Cut on the timeline / picture | 113 / 280 ms | 106 / **196 ms** | B |
| Undo on the timeline / picture | 110 / 136 ms | **63 / 111 ms** | B |
| Redo on the timeline | 80 ms | **46 ms** | B |
| Long-task time per edit | 63 ms | **16 ms** | A, B |
| React per frame step / click / 1 s drag | 13.0 / 22.0 / 286 ms | **0.7 / 0.8 / 37.6 ms** | C |
| Script while dragging (whole drag) | 968 ms | **346 ms** | C |
| Play: first / moving | 37 / 129 ms | 30 / **73 ms** | C |
| Next feedback: first / picture | 59 / 145 ms | 59 / 103 ms | A |
| Elements in the page at start | 8,038 | **2,062** | A |
| Answer with the project | 526 KB | **162 KB** | B |
| Script of the page | 606,706 B | 618,345 B | |

Where it did not help: selecting feedback by arrow key (first paint equal, CPU 65 -> 78 ms: far cards are built when they come near),
fps while playing (53 and 53), clip dragging (60 and 60).

### What the prototype does not do yet

* `edit-step.mjs` repeats rules of the server's `editDraft`. A real change should move them into one shared function used by both.
* New or changed captions still wait for the server's picture (`createGraphic`). Drawing them in the page would remove that wait.
* After an undo the state of feedback ("applied") comes with the answer, not at once.
* Feedback saved while a request to interpret it is chosen still goes the old way.
* Type check passes; 93 of 93 tests in 10 light files pass (`video-workspace-range-markup` adapted to the changed property). (not filled in)

## 6. Suggested order

1. D (picture follows the playhead): 25 lines, no risk for data, felt at once.
2. E + the `busy` part of A: saving feedback feels immediate.
3. Small copy for dragging, made at import in the background (belongs to the import work).
4. C (playhead outside state).
5. B (edits at once) with the rules in one shared function, together with the compact answer.
6. A (cards near the view), marker row without key, dialogs fetched ahead.
7. Store: write only what changed instead of 2.4 MB of JSON per edit (`store.mjs:12-13`), so long projects do not get slower with every step.

## 7. Not verified

* Nothing was measured on a Mac, with a graphics card, a 120 Hz display or Safari.
* Selecting by clicking a card: the measurement missed far cards (positions move while the list scrolls), only 1 valid sample per side.
* Memory: 56 s with 279 actions, not 5 minutes; heavy project only; prototype not measured.
* Dialogs were not measured on the prototype. Drag of a clip in the light project not applicable.
* The first runs of B were disturbed by my own work and are not used.

## 8. Files

* Patch: `kit/reports/ui-speed-prototype.patch`
* Raw results: `kit/run/ui-speed/results/` (JSON and logs), tools: `kit/run/ui-speed/tools/`
