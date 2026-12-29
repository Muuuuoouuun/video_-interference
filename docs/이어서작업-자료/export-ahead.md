# Making "MP4 만들기" finish in about a second (export-ahead)

Repository measured: `1d21e86` (not changed). Prototype: a copy of the tree, exported as `kit/reports/export-ahead-prototype.patch`
(applies on `1d21e86`; everything new is behind environment switches). Line numbers are the repository's unless they say "prototype".

## 1. In short

1. **Not A or B alone, but C plus A.** The review copy the app makes when a video is opened already is a first-generation encode of the
   original, at the size and rate of the export, with a fresh picture every half second (`engine.mjs:51-52`, superfast CRF 20 `-g 15`). An
   untouched half second of it can go into the MP4 as it is. Only the few pictures around cuts and everything under a caption, picture or
   laid video is encoded, from the original as today (**idea C**). Preparing in the background (**idea A**) then does the small rest ahead,
   and all of it where the whole picture changes (9:16, speed, logo).
2. **Measured:** an export with everything prepared takes **0.03-0.07 s** for 24 s of video in the app (today's app needs 0.42 s when nothing
   changed), 0.23-0.30 s for 2 min, 0.70-0.77 s for 10 min. With nothing prepared: 24 s in 3.7 s (today 10.2 s), 2 min 6.0 s,
   10 min 19 s (nearly all of it sound).
3. **Playback does not suffer.** 0-2 of about 265 pictures dropped at 1080p with the preparer on or off, input to paint median 5-16 ms
   under every policy, in two runs. Even today's full export at normal priority did not hurt playback on this machine.
4. **A alone is not enough.** One press of "무음 자르기" puts a cut into every 240-frame part, so everything is encoded again: 100 % of the
   pictures. With C it is 11 % (10 min) to 25 % (24 s).
5. **B is not recommended.** No way of writing two sets of H.264 settings into one MP4 works everywhere: the variant Apple's documentation
   describes does not play in Chromium at all, and the ones Chromium plays have open WebKit bugs. It also saves nothing with phones (HEVC,
   uneven frame times) or with files that have a fresh picture only every 8 s.
6. **What was left of an export with everything ready** (0.40-0.45 s) is starting other programs three times: ffprobe for the clock 0.19 s,
   FFmpeg for joining 0.15 s, ffprobe for checking 0.08 s. A joiner of 144 lines inside the app does the joining in 0.02 s, with the same
   pictures and sound byte for byte.
7. **Two faults found on the way.** Tall videos are exported at **608 x 1080** instead of 1080 x 1920 (`engine.mjs:51`), and behind every
   scene of a single picture a caption in the same part comes one picture late (`movie.mjs:74`). See chapter 8.

## 2. Setup and what the numbers mean

* 4-core Xeon 2.1 GHz Linux VM without a graphics card, FFmpeg 6.1.1, Node 22, Chromium headless 1440 x 900. The user has a desktop Mac, so
  **compare rows with each other, do not read them as promises for the Mac.**
* Other agents used 0.7-3.7 of the 4 cores meanwhile (column "others", read from `/proc`). Wall times are therefore upper limits;
  CPU-seconds (own processor group) are hardly affected. Timed runs held the lock.
* Draft **few**: three cuts at uneven places, one caption of 3 s, one sound effect. Draft **silences**: the same plus a cut every 5 s, as
  "무음 자르기" leaves it. Material: `talk1080-24s.mp4` (H.264, 1080p30, a fresh picture every 2 s), 2 min and 10 min are 5 and 25 times that.
* "Ready" = every part and the sound are on disk, so an export only has to join.

## 3. Today

| Export of the 24 s draft (stock app, over HTTP) | Time |
|---|---|
| First one | 16.7 s with others busy; 10.2 s wall, 31.6 CPU-s for the engine alone in a quieter moment |
| After a changed caption | 6.2 s with others busy (`docs/이어서작업.md` says 2.8 s) |
| Nothing changed | 0.42-0.51 s (8 runs) |

Where the last row goes, and the same for 2 min (16 parts, 56 MB):

| Step | 24 s | 2 min | Where |
|---|---|---|---|
| Captions and sound list | 0.4-2 ms | 33 ms | `engine.mjs:194-238` |
| Clock of the original with ffprobe, every time, also for every laid video | 186-197 ms | 267 ms | `movie.mjs:130`, `:33-41` |
| Joining with FFmpeg | 142-170 ms | 384 ms | `movie.mjs:169-175` |
| Clearing old parts | < 2 ms | 1 ms | `movie.mjs:113` |
| Length check with ffprobe | 65-91 ms | 68 ms | `engine.mjs:240-243` |

On top of that the page asks only every 500 ms whether it is done (`useTimelineClips.ts:262`), and the user has to press a second button,
"MP4 받기" (`useTimelineClips.ts:259`, `VideoExport.tsx:10-25`). For an export of 0.05 s these two are the whole wait.

## 4. Idea A: preparing the parts in the background

Prototype `movie-ahead.mjs` (80 lines) plus `planMovie` / `missingOf` split off `writeMovie`: 1.5 s after the last edit it plans the MP4 of the
draft on screen, encodes what is missing one part after the other with `nice 19`, and halts the encoder at once when something changes.

### 4.1 Playback and input while it works

Real page, real playback of the 24 s draft at 1080p, 8 s per row, a key press about every 240 ms. Run 1 / run 2:

| Preparer | Dropped pictures | Input to paint, median (ms) | p95 (ms) | Longest (ms) | Pictures encoded per s |
|---|---|---|---|---|---|
| off | 0 of 266 / 1 of 261 | 5.5 / 7.5 | 25 / 19 | 27 / 27 | - |
| 4 threads, nice 19 | 0 of 264 / 0 of 261 | 10.7 / 9.8 | 24 / 19 | 26 / 20 | 23 / 30 |
| 2 threads, nice 19 | 0 of 262 / 0 of 259 | 11.8 / 15.9 | 26 / 20 | 31 / 25 | 20 / 28 |
| 1 thread, nice 19 | 0 of 267 / 0 of 261 | 6.4 / 8.7 | 18 / 17 | 18 / 18 | 17 / 15 |
| 4 threads, SCHED_IDLE | 0 of 262 / 2 of 265 | 11.0 / 12.3 | 21 / 30 | 23 / 52 | 24 / 9 |
| today's export at normal priority | 0 of 266 / 2 of 267 | 11.5 / 13.5 | 21 / 30 | 22 / 36 | whole export 15.8 / 17.7 s |

The page kept about 60 frames per second in every row, no long task, input delay p95 3-7 ms. The differences between rows are not larger than
those between the two runs. **On this machine nothing about playback speaks against preparing while the user works.** Lowest priority costs nothing
and is the safe choice; its other side: with the machine fully busy a preparer at nice 19 hardly moves (15 pictures in 30 s, seen once), so a
pressed export must not wait for it at that priority (4.3).

### 4.2 Until everything is ready, and what an edit costs

A alone, in the app:

| 24 s, few | Run 1 | Run 2 |
|---|---|---|
| Nothing there, until ready | 11.6 s (28.1 CPU-s) | 10.7 s (27.1 CPU-s) |
| Caption changed: answer to the page | 17 ms | 6 ms |
| ... ready again (1.5 s of waiting included) | 5.5 s | 4.8 s |
| Same part changed again 1.3 s into its encoding: ready | 5.8 s, one part thrown away | 5.0 s, one thrown away |
| Another part changed 1.3 s into an encoding: ready | 8.2 s, nothing thrown away | 6.7 s, nothing thrown away |
| Export at once after a changed caption | 4.0 s | 3.6 s |

An edit in the middle of the work costs at most the part being encoded (up to 2.8 s of work here), and only if the edit touches exactly that part.
The answer to the edit itself did not get slower.

(This part was not finished: the round ended here.)

A + C, in the app, 24 s:

| Step | Answer | Ready again (1.5 s of waiting included) | Encoded / copied pictures | Export then |
|---|---|---|---|---|
| Nothing there | 229 ms | 5.0 s (11.2 CPU-s) | 180 / 420 | 74 ms |
| Caption changed | 33 ms | 3.5 s | 128 / 420 | 56 ms |
| One cut more | 8 ms | 3.5 s | 51 / 375 | 39 ms |
| All silences cut, one press | 5 ms | 5.7 s | 175 / 315 | 30 ms |
| Undo | 7 ms | 1.5 s | 0 / 375 | 56 ms |
| Export at once after a changed caption | | 1.97 s for the whole export | | |
| Export at once after a cut | | 2.51 s for the whole export | | |

(This part was not finished: the round ended here.)

### 4.3 The export when all, or all but one, parts are ready

| 24 s | Time |
|---|---|
| Everything ready, today's way of joining | 0.42-0.51 s |
| Everything ready, clock remembered, joined in the app, still checked with ffprobe | 0.11-0.12 s |
| ... and checked by counting in the index instead (as in the table above) | 0.03-0.07 s |
| One part missing, export starts it | 3.6-4.0 s (A), 2.0-2.5 s (A + C) |
| One part missing and the preparer already 1.3 s into it | 4.85 s in both runs: the prototype stops it (0.28 s) and starts again |

The last row is a fault of the prototype: the export has to **take over the running encoder** instead of stopping it. On a Mac its background
policy can be taken off the running process (`taskpolicy -B -p <pid>`, sources 1 and 2; not tried).

**The joiner** (`mp4-join.mjs`, 144 lines, prototype): reads the index of every part, copies the pictures and packets, writes one new index. Against
FFmpeg's result: 670 of 670 pictures and all sound packets the same (framemd5), same times; 16-23 ms instead of 166-236 ms for 24 s. The
same plan can be **sent instead of written**: `sendJoin` answers a download with ranges straight from the parts. Byte for byte the written file,
40 of 40 random ranges right, first byte after 72-78 ms, 25.5 MB in 0.35-0.41 s. For the user's external disk this saves writing the MP4 there and
reading it again for the download (not measured, no such disk here).

**The sound** is one pass over the whole video (`movie.mjs:101-110`) and is made again after every cut, because everything behind the cut moves:

| | 24 s | 2 min | 10 min |
|---|---|---|---|
| One pass, one core | 0.6 s | 2.7-2.8 s | 14.6-15.0 s |
| of it filters without encoding | 0.17 s | 0.5 s | 1.9-2.0 s |

For long videos it is the longest single step. Sound in pieces side by side, joined packet by packet, has no click (largest error at a joint 82 of
32,768; mean error 4.3-5.1 against 3.9 in one pass, with 8-94 packets of lead-in). `-aac_coder fast` is slower, not faster (6.75 against 3.24 CPU-s
for 2 min). Pieces in front of a cut could be kept only if the cut length is a multiple of 16 frames (1,024 samples a packet).

### 4.4 Disk space

| | 24 s | 2 min | 10 min |
|---|---|---|---|
| Parts and sound of one draft, A | 11.2 MB | 56 MB | about 275 MB (from the 2 min) |
| ... A + C, few | | 8.0 MB | 19 MB, 13.5 MB of it sound |
| ... A + C, silences | | 19 MB | 55 MB |
| Review copy (there already) | 27.3 MB | 139 MB | 683 MB |
| MP4 with C from today's review copy | 25.5 MB | 129 MB | 648 MB |
| MP4 today | 10.7-11.7 MB | 56 MB | about 275 MB |

`KEPT_BYTES` is 2 GB (`movie.mjs:14`): room for about 7 complete drafts of 10 min with A, for more than 35 with C. The larger MP4 is the price of C with
today's review copy; chapter 6.3 shows how to get rid of it.

### 4.5 When the app ends

| Case (tried with the prototype) | What happened |
|---|---|
| Ctrl-C / SIGTERM while encoding or halted | App and encoder gone after 1.6-2.1 s, an empty `.tmp` stays (`tidy` removes it after an hour) |
| App killed while encoding | The encoder goes on as an orphan until its part is done, the finished part stays as `.tmp` |
| App killed while the encoder is **halted** (SIGSTOP) | It stays halted for good, with its memory |

So: do not halt with SIGSTOP. The lowest priority is enough (4.1); a part that is no longer needed is ended, one that is still needed goes on.

## 5. Idea B: copying untouched stretches out of an H.264 original

Built from two originals: `talk` (x264, a fresh picture every 60, 540 of 669 pictures copied) and `cam`, a file with other settings like those of a
camera (Main profile, CAVLC, one reference picture, no B pictures, colour tags, every 30; pictures carry their number; 570 of 669 copied). Encoded
pieces with this app's x264 settings lie between the copied ones, so one track needs **two sets of parameters**.

| How the two sets get into the file | FFmpeg | Chromium |
|---|---|---|
| FFmpeg's own concat | 675 instead of 669 pictures, order of times broken, pictures shifted | no result in the browser check |
| Only the first set | 130 decoder messages, 86 pictures wrong | `PIPELINE_ERROR_DECODE` |
| Two sample descriptions (`stsd` with two `avc1`) | all copied pictures equal; `cam`: 29 messages about memory management | **`PIPELINE_ERROR_DECODE`** |
| One `avcC` with both sets under different ids | clean | 72 of 72 seeks right, plays across the joints |
| Sets inside the stream (`avc3`) | clean | 72 of 72 seeks right; `cam` under load 22 pictures dropped, 1 of 121 read wrong |

What is known about Apple (read, not tried; no Mac here):

* AVFoundation documents exactly the variant Chromium cannot play: a video track may have several format descriptions, "some segments that use the
  Main profile and others that use the High profile" (source 3). A Core Media function takes several parameter sets for one description (source 4).
* For Safari there are open reports about the two variants Chromium does play: several sets in one init segment (source 5, for media source
  extensions) and `avc3` showing garbage (source 6). Apple's rules for HLS say `avc1` should be used, not `avc3` (source 7).
* Tools that do this say it themselves: LosslessCut calls its smart cut experimental (source 8), MKVToolNix has a report about decoding errors after
  joining files with different sets (source 9). I found nothing about how QuickTime Player handles it.

What it would gain: nothing for HEVC, uneven frame times, 29.97, 50 or 60 pictures a second, 4K, or files with rare fresh pictures. Two of the
kit's test files (`talk720`, `vertical`) and the phone file have one every 8.3 s; a 24 s draft then has no stretch left to copy at all. A file from
an upload site or a camera app will often be like one of these. **Not recommended.**

## 6. Idea C: copying untouched stretches out of the review copy

The review copy has none of these problems: the app made it itself, with x264, at 30 pictures a second and the size of the export, a fresh picture
every 15. Encoded with the **same** settings, the pieces between the copies have the same parameter sets (checked: 1080p30, superfast CRF 20 of the
review copy and of a piece are byte for byte the same `avcC`; CRF 18 differs unless `stitchable=1` is set).

It is no second generation: today's MP4 is one encode of the original, a copied stretch of the review copy is one encode of the original too.

### 6.1 How much is left to encode

Share of pictures to encode, for the distance between fresh pictures (arithmetic with the app's own timeline code):

| | every 15 (now) | 30 | 60 | 250 | A alone after this edit |
|---|---|---|---|---|---|
| 24 s, few | 24 % | 33 % | 37 % | 100 % | 100 % the first time, then 1-3 parts |
| 24 s, silences | 25 % | 40 % | 60 % | 100 % | 100 % |
| 2 min, few | 4 % | 5 % | 7 % | 30 % | first time 100 % |
| 2 min, silences | 15 % | 27 % | 62 % | 100 % | 100 % |
| 10 min, few | 1 % | 1 % | 2 % | 6 % | first time 100 % |
| 10 min, silences | 11 % | 22 % | 46 % | 100 % | 100 % |

### 6.2 Time and correctness

Engine without the app, with the lock (others 0.7-3.1 cores):

| | Nothing ready | CPU-s | Encoded / copied pictures | Everything ready |
|---|---|---|---|---|
| 24 s, few | 3.7 s (today 10.2 s) | 7.6 (today 31.6) | 157 / 510 | 0.12 s |
| 2 min, few | 6.0 s | 14.2 | 136 / 3,210 | 0.30 s |
| 2 min, silences | 14.1 s | 44.0 | 433 / 2,400 | 0.23 s |
| 10 min, few | 19.1 s, 18 s of it sound | 27.4 | 147 / 16,590 | 0.77 s |
| 10 min, silences | 48.1 s | 155.9 | 1,596 / 12,720 | 0.70 s |

"Everything ready" is reading and writing the file (up to 648 MB) and one ffprobe (0.09-0.11 s).
(This part was not finished: the round ended here.)

Correctness, all with my copy of the tree:

* Five kinds of originals (H.264 with a fresh picture every 300, 24 pictures/s, 29.97 with open groups and an offset, uneven frame times in MKV,
  HEVC with open groups), two drafts each: every picture number and the caption's area equal to an export in one run.
* Laid video, inserted video, speed 1.5, caption and cuts in one draft (13 pieces): 599 of 599 pictures, largest mean difference to one run 0.7 of 255.
* Five cuts placed so that single pictures are left over between two copies: 242 of 242 right.
* Chromium, a numbered 1080p file opened through the app's own import: 83 seeks and 286 played pictures across joints, none wrong, none dropped.

### 6.3 Size and quality: one copy that serves both

| Settings, 24 s talk | CPU-s | MB | SSIM to the original |
|---|---|---|---|
| Export today: veryfast CRF 18 | 28.6-33.3 | 11.6 | 0.9973 |
| Review copy today: superfast CRF 20, every 15 | 20.6 | 27.3 | 0.9984 |
| superfast CRF 20, every 15, `rc-lookahead=15:mbtree=1` | 18.9 | 10.7 | 0.9970 |
| **superfast CRF 18, every 15, `rc-lookahead=15:mbtree=1`** | 20.9 | 14.9 | 0.9976 |
| veryfast CRF 18, every 15 | 29.6-30.0 | 14.6 | 0.9976 |

x264's superfast preset switches the look-ahead off, and with it the saving in still parts of the picture. With 15 pictures of look-ahead the review
copy costs the same time, gets half the size, and looks at least as good as today's export. The MP4 with C is then about 30 % larger than today
instead of 2.3 times. The same on other pictures (SSIM / MB / CPU-s):

| | Export today | Review copy today | Recommended settings |
|---|---|---|---|
| `vertical` test file, 5 s | 0.9958 / 2.6 / 5.7 | 0.9975 / 7.1 / 3.8 | 0.9962 / 3.6 / 3.6 |
| `phone` HEVC test file, 5 s | 0.9977 / 1.2 / 4.1 | 0.9986 / 3.0 / 3.1 | 0.9981 / 1.8 / 3.1 |
(This part was not finished: the round ended here.)

## 7. Recommendation and design (opinion, built on the numbers above)

### 7.1 Order of work

| Step | What the user gets | Size | Risk |
|---|---|---|---|
| 1. Joiner in the app, clock remembered, check by index, download starts by itself | Unchanged draft: 0.42 s + up to 0.5 s of asking + a second click become one click and about 0.05-0.1 s | 1 new module, few lines in `movie.mjs`, `engine.mjs`, `useTimelineClips.ts` | small, checked packet by packet |
| 2. C: stretches of the review copy | First export 2-3 times faster and with a quarter of the processor time; after "무음 자르기" 11-25 % instead of 100 % | 1 new module (60 lines), `movie.mjs` | medium: needs the owner's word on 7.5 |
| 3. A: preparer | Normally nothing is left to do when the button is pressed | 1 new module (80 lines), `server.mjs` | small with C, because the work is small |
| 4. New settings for the review copy (6.3) | Half the space, MP4 only 30 % larger than today | 1 line in `engine.mjs:52` | small; only new videos |
| 5. Sound in pieces side by side | 10 min: 15 s of sound become a few | `movie.mjs:101-110` | medium |

Step 1 is worth doing alone and first. With 3 but without 2, "무음 자르기" on a long video still means encoding all of it again.

### 7.2 Modules

* `apps/worker/mp4-join.mjs`: `readTrack(path, kind)`, `planJoin(pieces, sound, size)` -> `{ head, copies, length, frames }`, `writeJoin(plan, path)`,
  `sendJoin(plan, req, res, { name })`. Refuses pieces with other settings and pieces that do not start and end at a fresh picture.
* `apps/worker/movie-pieces.mjs`: `moviePieces(timelineMap, sequence, { starts, sourceFrames, graphics, clips })` -> what to copy, what to encode.
* `apps/worker/movie.mjs`: split into `planMovie` (no encoding, < 10 ms once the clock is known, so it can run after every edit), `missingOf`,
  `encodePlannedPart`, `encodePlannedSound`, `joinMovie`.
* `apps/worker/movie-ahead.mjs`: `createMovieAhead({ describe, directory })` -> `touch()` after every change, `take(plan)` for the export, `status()`, `stop()`.
  `describe()` answers what an export would be made from now, or null when none may be made.
* `asset.review = { encoder: [...], settings: '<avcC>' }` stored at import. Before the first piece is encoded, one picture is encoded and its `avcC` compared;
  if it differs (FFmpeg updated, old project, import with VideoToolbox) the export goes back to today's parts. **From then on the settings of the
  review copy decide what the MP4 looks like**: an import with VideoToolbox or `VI_PROXY_PRESET=ultrafast` would show in it.

### 7.3 Interface

`GET /api/movie?versionId=` -> `{ key, state, readyFrames, frames, sound }`; asked with `&since=<key+state>` it answers when something changes (instead of every
500 ms). `GET /api/movie.mp4?versionId=&key=` sends the file; `key` is made from the names of all pieces, so a click a moment after an edit gets 409 and never the
file of the state before.

| State | Button | Line below it |
|---|---|---|
| `ready` | **MP4 받기** (one click, download starts) | MP4 준비됨 |
| `preparing` | **MP4 받기** with a thin bar; a click finishes at full speed, then the download starts by itself | 미리 준비하는 중 · 72% |
| `finishing` (pressed) | **취소** | 마무리하는 중 · 3초 정도 |
| `held` | **MP4 만들기** | 배터리 사용 중이라 누르면 만듭니다 / 저장 공간이 부족해 누르면 만듭니다 |
| `blocked` | disabled | AI 편집안을 먼저 확인하고 '이대로 쓰기'를 눌러 주세요 |
| `failed` | **MP4 만들기** | 미리 준비하지 못했습니다. 누르면 다시 만듭니다 |

The page sets `preparing` itself with every edit, so "준비됨" never stands beside a changed timeline. Nothing blinks: below 1 s the state is not shown.

### 7.4 Rules of the preparer

1. **What:** only the draft on screen. Names come from the content, so undo, a second draft with the same stretches and a switch back are ready at once.
2. **When:** 1.5 s after the last edit; only while a page has asked within the last 10 s; not while a video is being opened or another export runs.
3. **How:** one encoder at a time, lowest priority (`nice 19`; on a Mac started through `taskpolicy -b`), never SIGSTOP. An edit ends the encoder only if its
   part is not in the new plan.
4. **Order:** parts the last edit did not touch, then the sound, then the changed parts, because those change again most likely.
5. **Export pressed:** takes over the running encoder at normal priority and starts others beside it.
6. **AI proposals not accepted yet:** nothing is encoded, the same check as `server.mjs:300`; tried in the prototype. The review copy contains no edit at all, so
   nothing of a proposal is made ahead, and after "이대로 쓰기" only the joints are missing (24 s: 3.5 s including the 1.5 s of waiting).
7. **Battery:** with C the work after an edit is 4-11 CPU-s for 24 s here, which is less than playing the video for a while; only full-length work (9:16, speed, logo)
   is worth holding back until the button is pressed. `pmset -g batt` tells the source of power. The user works on a desktop Mac: do this last.
8. **App ends:** wait for the preparer in the shutdown; at the start remove every `.tmp` and end a left-over encoder whose recorded process id still belongs to a
   command with the parts folder in it.
9. **Disk:** 2 GB stay enough with C. Stop preparing below 5 GB of free space.

### 7.5 What the owner has to decide

* `server.mjs:313` says drafts are rendered "from the preserved source ..., never from a re-encode". C keeps the meaning (nothing is encoded twice, the original is not
  touched) but not the words.
* `AGENTS.md` wants immutable render snapshots. A file that is only sent leaves none. Proposal: send it and write the same bytes to `media/` at the same time, so everything
  that exists today stays.
* Larger files until step 4, and for videos opened before it: 25.5 MB instead of 11 MB for 24 s of talk.

### 7.6 Tests to add

The existing picture-by-picture comparison with a review copy given (5 originals x 2 drafts, 40 lines, in the patch); stretches of one picture; laid and inserted
videos over a joint; other settings -> today's way; joined file against FFmpeg's packet by packet; ranges of the sent file; an edit during preparing; a proposal
that is never prepared; a shutdown during preparing leaves no process.

## 8. Faults found on the way

| Fault | Evidence | Fix |
|---|---|---|
| **Tall videos lose two thirds of their pixels.** A 1080 x 1920 video is reviewed and exported at 608 x 1080 | `engine.mjs:51` fits every picture into 1920 x 1080; the export takes its size from there (`movie.mjs:58,66`). Tried with the repository's own engine: `tall.mp4 1080x1920`, `out.mp4 608x1080` | A box that turns with the picture: `w='min(if(gt(ih,iw),1080,1920),iw)':h='min(if(gt(ih,iw),1920,1080),ih)'`. Tried with 8 sizes: 1080 x 1920 and 2160 x 3840 give 1080 x 1920, 1080 x 1350 stays, wide ones as before. Only new videos; matters most for the shorts mode |
| **A caption or picture comes one picture late** for every scene of a single picture before it in the same part | `movie.mjs:74`. Planned 71-100, seen 72-101; with two such scenes 62-91 became 64-93. The one-run way (`engine.mjs:246-285`) is right | `settb=1/${FPS},setpts=N[base]`: right in the same cases |
| Two waits that are not work | Asking every 500 ms (`useTimelineClips.ts:262`), second button (`useTimelineClips.ts:259`) | 7.3 |

## 9. Not verified

* **Anything on a Mac**: speed, `taskpolicy`, efficiency cores, `pmset`, VideoToolbox (and whether its pieces would fit its own review copy), an external disk.
* **Safari, QuickTime Player, Firefox**, Finder preview and editors with the files of idea C. They hold one set of parameters and one description like any file of
  x264, so nothing unusual is expected, but nobody has opened one there yet. Chromium and FFmpeg are checked.
* Real camera footage of minutes. The test files are mostly made by a program; real pictures were compared for 8 s each (6.3).
* 9:16, logos over the whole video and speed over the whole video in the background: known to work part by part, not timed.
* The preparer over hours, with several pages open, and its memory (one encoder needs about 400 MB, `movie.mjs:19`).
* The time from an edit to the changed picture with the preparer on (4.1 measured input to paint during playback, not cuts).

## 10. Sources

1. `taskpolicy(8)`: https://keith.github.io/xcode-man-pages/taskpolicy.8.html
2. What `taskpolicy -b` and `-B` do on Apple chips: https://eclecticlight.co/2022/10/20/making-the-most-of-apple-silicon-power-5-user-control/
3. AVFoundation, format descriptions of a track: https://developer.apple.com/documentation/avfoundation/avpartialasyncproperty/formatdescriptions
4. Core Media, several H.264 parameter sets: https://developer.apple.com/documentation/coremedia/cmvideoformatdescriptioncreatefromh264parametersets(allocator:parametersetcount:parametersetpointers:parametersetsizes:nalunitheaderlength:formatdescriptionout:)
5. WebKit 160459, several SPS/PPS in an init segment: https://bugs.webkit.org/show_bug.cgi?id=160459
6. WebKit 240055, `avc3`: https://bugs.webkit.org/show_bug.cgi?id=240055
7. HLS authoring rules: https://developer.apple.com/documentation/http-live-streaming/hls-authoring-specification-for-apple-devices
8. LosslessCut smart cut: https://github.com/mifi/lossless-cut/issues/126
9. MKVToolNix 3180: https://gitlab.com/mbunkus/mkvtoolnix/-/issues/3180
