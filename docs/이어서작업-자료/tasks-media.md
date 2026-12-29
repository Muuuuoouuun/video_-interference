# tasks-media: what the media jobs cost today, and the shortest way

Jobs 1, 2, 3 and 14 to 24 of `kit/tasks/JOBS.md`, on commit 1d21e86 (the built app of the repository, unchanged).
Script `kit/tasks/before-media.cjs`, one JSON line per job in `kit/tasks/before-media.jsonl`, screenshots `kit/shots/before-media-<n>.png`.
Sections 1 to 4 hold only what was run or read. Section 5 (targets) is arithmetic with the same constants; section 6 is opinion.

## 1. Answer

- **Only two things keep a person waiting: opening and the MP4.** Two minutes of video take 40 s before the first picture moves, ten minutes 177 s, the first MP4 of a 108 s draft 50 s (the second one, after a caption was changed, 5.1 s). A bare page plays the same dropped files after 0.4 to 0.7 s, also the ten-minute one.
- **Laying sounds and pictures is slow because of the hands, not the machine.** Jobs 14, 15 and 17 to 21 need 45 actions and 94 s, of which 2 % is waiting, 43 % pointing, 26 % fetching files from the Finder, 24 % thinking between steps of a different kind. A ding, a song, a film and a logo all come in the same way (whole, at full volume, over the whole screen), so length, volume and fade are set by hand every time.
- **Five times quicker is reachable for a whole video, not for every single job.** From opening to the second MP4 (jobs 1, 14, 15, 17 to 23) it is 210 s today and 40 s after the six changes in section 5 (5.3x). By themselves only opening, the logo and the first MP4 get there. One press costs at least 2.0 to 2.6 s in this model and a file from the Finder 5.4 s, so an effect, B-roll or a song stop at 1.4x to 2.2x from the Finder and at about 4x from a shelf inside the app.
- **Two jobs are impossible today:** an effect without a file of one's own (16) and a 9:16 short (24). A logo (20) is possible, but takes 19 actions through the approval of requests.
- **Several quick moves go wrong.** T on a caption writes a second one over it. Space after "끼워 넣기" does nothing. A PNG let go over the video becomes one opaque frame while the notice says it was laid. A second file during an upload is refused. A phone video marked as HDR is refused.

## 2. Today and the shortest way

"hand" is the time of the hands by `count.cjs` (constants, not a stopwatch), "wait" was measured, "total" is both.
"From the Finder" fetches a file from outside the app, which alone is 4 s + 1.35 s in the model. "From the app" uses a file the app already has.

| # | Job | Today: actions | hand s | wait s | total s | From the Finder: actions | s | quicker | From the app: actions | s | quicker |
| ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | Open the 2-minute video | 2 | 7.4 | 40 | 46.9 | 1 | 5.9 | 8.0x |  |  |  |
| 2 | Open the 10-minute video | 2 | 7.4 | 177 | 184.4 | 1 | 6.0 | 31.0x |  |  |  |
| 3 | Open the phone video (HEVC, 12 s) | 2 | 7.4 | 3.84 | 11.2 | 1 | 5.9 | 1.9x |  |  |  |
| 14 | Effect at the playhead | 2 | 7.4 | 0.23 | 7.6 | 1 | 5.5 | 1.4x | 1 | 2.1 | 3.6x |
| 15 | The same at four more places | 8 | 10.9 | 0.01 | 11.0 |  |  |  | 8 | 4.1 | 2.7x |
| 16 | Effect without a file | - | - | - | impossible |  |  |  | 1 | 2.7 | new |
| 17 | B-roll over 3 s | 4 | 11.4 | 0.28 | 11.7 | 1 | 5.7 | 2.1x | 1 | 2.9 | 4.1x |
| 18 | Overwrite 3 s | 4 | 11.4 | 0.34 | 11.7 | 1 | 5.7 | 2.1x | 1 | 2.9 | 4.1x |
| 19 | Insert between two scenes | 3 | 9.1 | 0.30 | 9.4 | 1 | 5.7 | 1.7x | 1 | 4.0 | 2.4x |
| 20 | Logo in a corner | 19 | 29.9 | 0.16 | 30.1 | 1 | 5.5 | 5.5x | 1 | 2.7 | 11.4x |
| 21 | Music under the whole video | 5 | 11.5 | 0.80 | 12.3 | 1 | 5.7 | 2.2x | 1 | 2.9 | 4.3x |
| 22 | First MP4 | 2 | 3.8 | 50 | 53.8 | 1 | 3.6 | 15.2x |  |  |  |
| 23 | Change a caption, MP4 again | 5 | 10.4 | 5.07 | 15.5 | 4 | 9.2 | 1.7x |  |  |  |
| 24 | 9:16 short | - | - | - | impossible | 1 | 2.9 | new |  |  |  |

**Laying media (14, 15, 17 to 21):** today 93.8 s with 45 actions; every file from the Finder 37.6 s (2.5x); from the app 21.4 s with 14 actions (4.4x).

**One video from opening to the second MP4 (1, 14, 15, 17 to 23):** today 210.0 s with 54 actions; every file from the Finder 56.2 s (3.7x); from the app 39.9 s with 20 actions (5.3x).

How to read "quicker": total of today divided by the shortest way, both by the same model. The waits of the shortest way are what a bare page needed on this machine (section 3), or an assumption where section 5 says so.

## 3. How it was measured

- Real input in Chromium (Playwright, headless, 1440x900, scale 1): files are let go with the browser's own drag events (CDP `Input.dispatchDragEvent`), so any size works. A file picked in the system's own window cannot be pressed from here and was not needed: dropping is quicker.
- Every job is confirmed by media that plays, not by the interface: moving frames of the video elements, an analyser on every sounding element (level every half second), pictures of captions and logos with their place, `ffprobe` and a still of the finished file. The findings are in `checked` of each line.
- Timed runs held the lock and ran in a processor group of their own with the largest share (`GROUP` in the script), because other agents kept working without the lock. `loadAtStart` is in every line. The run in the middle by total time counts: 3, 14, 15, 17, 18, 19, 21 twice; 1, 2, 16, 20, 22, 23, 24 once.
- Waiting times below 1 s are read once per drawn frame and are good to about 20 ms on a calm machine.
- Variants that were tried and are not quicker: four effects by letting the file go four times on the timeline (4 actions but 17.4 s, and up to 3 frames beside the place); B-roll by keys (Shift+→ three times, S, Delete, back, Space: 11 actions, 12.2 s, exact); the video let go on the row of scenes instead of "끼워 넣기" (1 action less, but the playhead jumps behind the insert and has to come back to see it; the same 9.1 s, and it lands 2 frames beside the place); a song of 25 s copied four times to fill two minutes (12 actions and playing, 19.9 s; the app does not repeat a song).

### Waits, one by one

| Job | what was waited for |
| --- | --- |
| 1 | the video can be played: 39373 ms; the picture moves: 126 ms |
| 2 | the video can be played: 176916 ms; the picture moves: 102 ms |
| 3 | the video can be played: 3741 ms; the picture moves: 100 ms |
| 14 | the effect is on the timeline: 142 ms; the effect is heard: 90 ms |
| 15 | five effects are on the timeline: 5 ms |
| 17 | it covers the picture: 217 ms; the other video plays: 65 ms |
| 18 | it covers the picture: 225 ms; the other video plays: 120 ms |
| 19 | it is on the timeline: 178 ms; the rest moved back: 4 ms; the inserted video plays: 115 ms |
| 20 | the logo is attached: 53 ms; the request is interpreted: 29 ms; the place is saved: 15 ms; it can be applied: 10 ms; the logo is on the video: 54 ms |
| 21 | the song is on the timeline: 696 ms; the song is heard: 107 ms |
| 22 | the MP4 is ready: 50022 ms |
| 23 | the caption can be written: 9 ms; the new caption is saved: 37 ms; the MP4 is ready: 5026 ms |

### What a bare page needs for the same files

A page with nothing of the app that uses the dropped file itself, three runs, while others kept the machine busy (load 36 on 4 cores), so these are upper bounds (`kit/run/tasks-media/try/local.cjs`):

| File let go | done when | ms (three runs) | the app today |
| --- | --- | --- | --- |
| talk1080-2min.mp4, 71 MB | picture moves | 660, 442, 522 | 40 s |
| talk1080-10min.mp4, 355 MB | picture moves | 532, 467, 532 | 177 s (9:59) |
| camera1080-40s-heavy.mp4, 305 MB | picture moves | 930, 692, 1016 | as a clip 1.7 s |
| broll720-8s.mp4, 14 MB | picture moves | 239, 246, 367 | 0.28 s |
| ding.wav | heard | 61, 75, 71 | 0.23 s |
| song-25s.mp3 | heard | 151, 149, 145 | |
| song-2min30.mp3 | heard, wholly decoded first | 467, 742, 411 | 0.80 s |
| logo-transparent.png | on screen | 43, 76, 41 | 0.16 s after the last of 19 actions |
| phone-hevc1080-12s.mov | nothing within 15 s | - | 3.8 s |

This Chromium has no HEVC. Browsers on a Mac play it in hardware as far as I know; that was not checked here.

### Files laid over the video, by kind

From letting go until it can be seen or heard at the playhead (one run each, under the lock, load about 30, `try/broll-kinds.cjs`):

| File | s | what the app does |
| --- | --- | --- |
| phone-hevc1080-12s.mov, 0.7 MB | 14.6 | converts all of it before it appears on the timeline |
| camera1080-40s-heavy.mp4, 305 MB | 1.7 | plays the file itself |
| song-2min30.mp3, 3.6 MB | 0.95 | turns it into WAV first |
| broll720-8s.mp4, 14 MB | 0.45 | plays the file itself |
| voice-10min.m4a, 9.7 MB | 0.38 | plays the file itself |

The same worker that lays a 305 MB file within 1.7 s encodes a main video from start to end before its first frame can be seen, although the browser could play it (`apps/worker/engine.mjs:41`, always libx264; `apps/worker/timeline-clips.mjs:13` `playsDirectly` exists only for clips).

## 4. The jobs one by one, and what got in the way

**1. Open the 2-minute video.** 2 actions, 7.4 s by hand, 40 s waiting. 1. drag: let talk1080-2min.mp4 go over the start screen; 2. key: play [Space]. Nearly all of it is step 2 of 3 on the screen, the conversion (from 0.9 s on until the picture is there; 119 s of processor time on 4 cores). Nothing can be watched or marked before it ends, and the video does not start by itself.

**2. Open the 10-minute video.** 2 actions, 7.4 s by hand, 177 s waiting. 1. drag: let talk1080-9min59.mp4 go over the start screen; 2. key: play [Space]. The kit's own ten-minute file is **refused**: it has 600.09 s and the limit is 600 exactly (`engine.mjs:46`), and that is said only after all 355 MB were sent (0.9 s here). Measured with a copy of 9:59 (stream copy, 354 MB): the conversion ran from 0.91 to 172.89 s and took 538.1 s of processor time.

**3. Open the HEVC phone video.** 2 actions, 7.4 s by hand, 3.8 s waiting (3.7, 3.8). 1. drag: let phone-hevc1080-12s.mov go over the start screen; 2. key: play [Space]. Quick only because it is 12 s long and light (0.7 MB, 9.1 s of processor time). Real phone footage has many times the data. **A phone video marked as HDR is refused**, as the video and as a clip ("HDR 영상은 SDR로 변환해서 열어 주세요.", `engine.mjs:47`, `timeline-clips.mjs:35`); tried with a copy of this file marked as HLG. As far as I know iPhones film HDR (HLG) unless one turns it off, so this may be the usual phone video.

**14. Sound effect at the playhead.** 2 actions, 7.4 s by hand, 0.23 s waiting (0.26, 0.23). 1. drag: let the effect go over the video; 2. key: play [Space]. The file lands exactly at the playhead and is heard on the first play. Two of the three parts are at their floor: the file has to come from somewhere, and a play is a play. The effect could simply sound when it lands.

**15. The same effect at four more places.** 8 actions, 11 s by hand, 0.01 s waiting (0.01, 0.01). 1. click: go to 45 s on the time ruler; 2. click: copy the effect to the playhead; 3. click: go to 60 s on the time ruler; 4. click: copy the effect to the playhead; 5. click: go to 75 s on the time ruler; 6. click: copy the effect to the playhead; 7. click: go to 90 s on the time ruler; 8. click: copy the effect to the playhead. There is a copy button, but no key for it and no key for "the last effect again", so every place costs two long mouse moves: one to the time ruler, one to the button. (Letting the file go again at each place is slower and stores it again.)

**16. An effect without a file.** Impossible today. The only ways to a sound are the file dialog and the speech dialog of "AI 생성" (which needs an account). The word 효과음 is nowhere in the app.

**17. B-roll over 3 s.** 4 actions, 11 s by hand, 0.28 s waiting (0.30, 0.28). 1. drag: let the video go over the video; 2. drag: pull its end in to 3 s; 3. click: silence the B-roll; 4. click: play. A dropped video comes in whole (8 s), at full volume, over the original at full volume (`packages/core/timeline-clips.mjs:48`, the same defaults for a ding, a song and a film). Shortening and silencing it are 3.5 s of the 11 s. A stretch of 3 s that was marked before with I and O is ignored.

**18. Overwrite 3 s.** 4 actions, 11 s by hand, 0.34 s waiting (0.31, 0.34). 1. drag: let the video go over the video; 2. drag: pull its end in to 3 s; 3. click: silence the original; 4. click: play. The same, with the other slider. The app has no word for "picture only" and "picture and sound": it is the position of two sliders of 64 x 16 px.

**19. Insert between two scenes.** 3 actions, 9.1 s by hand, 0.30 s waiting (0.31, 0.30). 1. drag: let the video go over the video; 2. click: put it between the scenes; 3. click: play. The insert is exact (3601 + 240 frames) and plays at once.

**20. Logo in a corner.** 19 actions, 30 s by hand, 0.16 s waiting. 1. click: open the menu; 2. click: show the interpreting of requests; 3. key: to the start [Home]; 4. key: start of the stretch [i]; 5. key: to the end [End]; 6. key: end of the stretch [o]; 7. key: write a request [c]; 8. type: the request (6 characters); 9. click: open the options; 10. click: open the list of what the picture is for; 11. click: to be put into the video; 12. drag: let the logo go over the request; 13. click: interpret when saved; 14. click: save the request; 15. click: place and size; 16. click: top right; 17. click: save the place; 18. click: approve; 19. click: apply what is approved. Possible only through the approval way for requests: open "추가 작업 옵션", "요청 해석·승인", mark the whole video, write "로고 넣어줘", attach the file, change its role, save, open place and size, choose "오른쪽 위", save, approve, apply. The result is right and plays without a render, so the player can already show it; only the short way is missing. **Letting the PNG go over the video looks as if it worked and does not**: the notice says it was laid and can be seen, but it is one frame long, fills the whole picture and has lost its transparency.

**21. Music under the whole video.** 5 actions, 12 s by hand, 0.80 s waiting (0.69, 0.80). 1. drag: let the song go over the video; 2. click: turn it down to 20 %; 3. click: open the list of fades; 4. click: fade out over 3 s; 5. click: play. The volume, the fade and its value are 3.6 s by hand and the same every time. The fade ends exactly with the video although the song is longer. The wait is the conversion of the MP3 to WAV.

**22. First MP4 of the edited draft.** 2 actions, 3.8 s by hand, 50 s waiting. 1. click: make the MP4; 2. click: take the MP4. 160.1 s of processor time. The file is made only when asked for, and taking it needs a second press after the wait.

**23. Change one caption, MP4 again.** 5 actions, 10 s by hand, 5.1 s waiting. 1. click: open the caption on the picture; 2. type: write (1 characters); 3. key: save [Enter]; 4. click: make the MP4; 5. click: take the MP4. 10.5 s of processor time. Changing the caption itself is quick. T, the key that the shortcut list gives for "자막 넣기 / 고치기", writes a second caption over the first, so the caption has to be pressed twice instead.

**24. A 9:16 short.** Impossible today. Nothing in the app changes the shape of the picture.

### Defects and friction met on the way (all reproduced)

- **T on a caption that is there writes a second one over it.** Both are saved and drawn over each other, unreadable (`kit/shots/before-media-t-on-a-caption-saved.png`). `useQuickEdit.ts:99-103` always writes a new one; the shortcut list promises "자막 넣기 / 고치기" (`WorkspaceDialogs.tsx:19`).
- **Space does nothing after 끼워 넣기.** The button keeps the focus and takes the key (4 of 4 times, and again on a second look; K plays). The clip bar is the one row without `onClick={releasePress}` (`VideoWorkspace.tsx:930`, compare `:859`, `:870`, `:931`; Space on a button is left alone at `:701`).
- **Places cannot be marked while watching.** B sets a marker but stops the video (`VideoWorkspace.tsx:505`; tried twice, still standing 1.6 s later), so every mark is B and Space, and a second B takes the marker away again. `.` and `,` go from marker to marker, but nothing can be laid at all of them.
- **A dropped picture becomes a clip of one frame,** full screen, without transparency, while the notice says it was laid and can be seen. PNG and JPG go through the video conversion (`apps/worker/timeline-clips.mjs:25`).
- **A second file during an upload is refused** ("먼저 추가 중인 파일이 끝난 뒤 다시 추가해 주세요.", `useTimelineClips.ts:160`) instead of waiting its turn. Two files let go one right after the other leave only the first.
- **The start screen takes a file on 11 % of the window** (`VideoStart.tsx:59`). Beside it nothing happens and nothing is said (`App.tsx:142-147`). The workspace takes files on 63 %: all of the player and the timeline, in the panel only the form (as an attachment), nothing on the header.
- **A video of 600.09 s is refused** (`engine.mjs:46`), although the start screen says "최대 10분". The kit's own ten-minute file is that long.
- **A file let go on the timeline does not snap.** At 3 px before, on and 3 px behind the playhead at 1500 it landed on 1487, 1498 and 1509. Moving a clip that is there does snap. One pixel is 3.7 frames at two minutes and about 19 at ten (computed), and there is no timeline zoom.
- **Effects cannot be told apart on the timeline.** A sound of 0.7 s is drawn 22 px wide instead of its true 5.6 px (`TimelineClips.css:16`, padding 0 10px) and without a name. With five of them one second apart, a press in the middle of each chose the 1st, 2nd, 3rd, 4th and again the 4th.
- **No length can be read while trimming a short clip:** the bar shows a time range that has no room (24 px wide, 0 px for the words, `kit/shots/before-media-pulling.png`).
- **The player changes its height with every kind of thing that is laid.** The picture goes from 535 to 471 px with a sound and 445 px with a video, the play button moves up by 64 and 90 px, and starting to play pushes the ruler down by 27 px. The next press has to find its target again.
- **The same file let go five times is sent and stored five times** (5 media, 5 files). What was laid before is listed nowhere; the 에셋 보관함 holds the attachments of feedbacks.
- **40 clips are the limit** (`packages/core/timeline-clips.mjs:13`). The 41st is refused. A lively ten-minute video has more effects than that.
- **An AI edit plan can hold no media.** It knows cut, keep, speed, volume and text (`packages/core/edit-plan.mjs:10`, `schema/edit-plan.schema.json:20`), so an AI cannot propose an effect, B-roll, music or a logo.

## 5. Targets

The table in section 2 has the numbers. Here is where they come from and what is honest to promise. All of it is arithmetic with the constants of `count.cjs` (`kit/run/tasks-media/targets.cjs`); waits of 0.1 to 0.6 s follow the bare page of section 3; the 1 s for a prepared MP4 is an assumption that other agents of this phase have to confirm.

| # | Target | Five times? |
| --- | --- | --- |
| 1, 2 | 1 action, 5.9 s: let go anywhere, it plays by itself from the file, the rest happens behind | yes, 8.0x and 31x |
| 3 | the same, 1 action, 5.9 s | no, 1.9x: the test file is so short that today takes only 11 s. For real phone footage yes, if the browser plays HEVC |
| 14 | first time 1 action, 5.5 s; again one key, 2.1 s | no, 1.4x and 3.6x. That is the floor: a file from the Finder is 5.4 s in the model, a first key 2.0 s |
| 15 | 8 actions, 4.1 s: one key to the next marker (`.`, exists) or cut (does not), one for "the last one again". Or one command for all cuts or markers, 2.6 s. Or one key at each place while one is watching anyway, 2.9 s without the watching | no with four places (2.7x, 4.3x, 3.8x). With more places more: 19 of them are 47 s of clicking today, 12 s with two keys each, 7 s with one, 2.6 s with one command |
| 16 | 1 action, 2.7 s: press a built-in sound (3.8 s when the shelf has to be opened) | from impossible |
| 17, 18 | 1 action, 5.7 s from the Finder, 2.9 s from the shelf | no, 2.1x and 4.1x. If the length has to be pulled as well, 2 actions and 7.7 s |
| 19 | 1 action, 5.7 s from the Finder, 4.0 s pulled from the shelf to a cut | no, 1.7x and 2.4x. Three actions today, near its floor |
| 20 | 1 action, 5.5 s from the Finder, 2.7 s from the shelf | yes, 5.5x and 11.4x |
| 21 | 1 action, 5.7 s from the Finder, 2.9 s from the shelf | no, 2.2x and 4.3x |
| 22 | 1 action, 3.6 s, of which 1 s waiting | yes, 15.2x |
| 23 | 4 actions, 9.2 s, of which 1 s waiting | no, 1.7x: opening, typing and saving the caption are 5.2 s of it and needed |
| 24 | 1 action, 2.9 s: press "9:16" | from impossible |

What each change takes away, one after the other, over one video from opening to the second MP4 (jobs 1, 14, 15, 17 to 23, one time each):

| after | actions | seconds | saved |
| --- | --- | --- | --- |
| as today | 54 | 209.9 |  |
| the MP4 is made while one edits, one press takes it | 52 | 154.4 | 55.5 |
| a file plays from where it is, before anything is sent | 52 | 114.7 | 39.7 |
| what a file becomes follows from its kind | 26 | 78.3 | 36.4 |
| the place plays by itself | 20 | 64.0 | 14.3 |
| a shelf in the app, and a key for the last one again | 20 | 40.9 | 23.2 |
| T opens the caption that is there | 20 | 39.8 | 1.0 |

The order of the rows changes the single amounts a little, not the end. The mix is JOBS.md, each job once; a video with twenty effects gains more from the shelf and less from the MP4.

## 6. What I would build (opinion, in this order)

1. **Make the MP4 while the person edits.** The parts are cached already (job 23 needed only 5 s after a caption was changed). Start when nothing was changed for two seconds, show "MP4 받기" as soon as it is there, and let one press do both (the button is `apps/web/src/components/VideoExport.tsx`, the order goes out in `apps/web/src/useTimelineClips.ts:248`, the parts are kept by `apps/worker/movie.mjs`).
2. **Play a file from where it is.** For the main video open the workspace at once on `URL.createObjectURL(file)`, start playing, and let the worker copy and index behind it (`apps/web/src/App.tsx:507`). Encode only what the browser cannot play, by the rule clips already have (`playsDirectly`). For clips place the bar and play from the local file, and swap in the stored one when it has arrived (`useTimelineClips.ts:157`). The hard part is not the playing but the frames: everything counts in 30 fps, and phone files have other or changing rates. Not tried here.
3. **Let the kind of file decide what it becomes** (`createClipPlacement`, `packages/core/timeline-clips.mjs:48`, a pure function with tests): a short sound lies at the playhead at full volume; a long one lies under the whole video at 20 %, fades out at the end and repeats when it is too short; a picture with transparency becomes a logo in the nearest corner for the whole video, one without a still of 3 s; a video covers the marked stretch or else 3 s, silent, with three words to change it: 영상만, 영상+소리, 끼워 넣기. Everything stays adjustable afterwards.
4. **Play the place by itself after laying something,** from one second before to one behind, then stand where it was. Any key stops it. It answers "does it fit?" and saves the press on play in seven jobs.
5. **A shelf in the app** ("소리·영상") with ten to twenty built-in effects, everything used before in any project, and a folder of one's own. The worker runs on the same computer and can read that folder, so nothing has to be fetched or sent. A press lays it at the playhead, pulling lays it anywhere, a key repeats the last one, also while the video plays; with markers set, one command lays it at all of them, and several files let go at once go one to each (today they follow each other, `useTimelineClips.ts:164`). B has to mark without stopping the video. V, B, E, L, A, P, T and D belong to the drawing tools and X, R, U, N were proposed by tasks-edit; ⌘D already copies a chosen drawing (`OverlayEditor.tsx:411`) and could do the same for a chosen clip.
6. **Repair the quick moves that go wrong** (list in section 4). T, Space, the PNG notice and the second file are each a few lines. HDR needs a conversion to SDR, not a refusal.
7. **A timeline one can hit:** the real length and the name of a short sound (beside the bar when there is no room), snapping when a file is let go, zoom, and rows that do not push the player around.
8. **Let an AI lay media too:** the list of the shelf with names and lengths in what an AI reads, and "sound", "cover", "insert", "picture" and "music" in the edit plan. Without that the AI can only cut and write.

## 7. Not verified

- No Mac, no Safari, no real Finder, no trackpad and no person. The seconds of the hand are a model of someone who knows the way and makes no mistakes.
- HEVC in a browser (this Chromium has none), HDR in a browser, and what iPhones film by default (from memory).
- Whether the workspace can run on the original file instead of the 30 fps copy: frame numbers, changing frame rates, seeking in files with few key frames.
- Whether a prepared MP4 is really ready within about 1 s after the last change.
- Whether playing by itself after laying something is pleasant. Whether 3 s and 20 % are the right defaults for this person.
- The waits are upper limits for a quiet machine: 4 cores, no graphics card, and others kept computing (load 17 to 32), though with a small share while my runs had their turn. Without that protection job 1 once took 142 s instead of 40 s with the same processor time.
- Jobs 1, 2, 22 and 23 were timed once with that protection, not several times.
- The ways a beginner would find were not counted. All numbers are the quickest ways, which one has to know (the copy button, a press on the time ruler, the request way for the logo).

## 8. Repeating this after the interface changed

```bash
cd kit/tasks
node before-media.cjs --app <folder of the new build> --out after-media.jsonl --shots after-media --port 4611      # all but the ten-minute video
node before-media.cjs 14 17 20 --app <folder> --out after-media.jsonl --shots after-media                           # single jobs
node before-media.cjs 2 --app <folder> --out after-media.jsonl --shots after-media                                  # ten minutes, once
node before-media.cjs 17 --try                                                                                      # steps only, no lock, times mean nothing
```

- It takes the lock by itself, once per job. Do not start it through `lock.sh`.
- All selectors are in `UI` at the top. When a job becomes shorter, take the steps out of its function in `jobs`; what counts as done looks at playing media and pictures on screen and mostly stays.
- If the app starts to play by itself, the `me.key('Space', 'play')` in `openFromStart` and the plays in 14 and 17 to 21 have to go, or they stop it.
- A project is made once per port and copied back before every job. 23 uses the state that 22 leaves and runs 22 first when it is missing.
- `node kit/run/tasks-media/targets.cjs --after after-media.jsonl` prints before, after and target side by side.
