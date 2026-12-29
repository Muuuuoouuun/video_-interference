# Editing and feedback jobs today (jobs 4 to 13, 25 and 26)

Agent `tasks-edit`. Repository at `1d21e86`, not changed. Measured on 2026-12-29.

## In short

1. **The machine is not what makes these jobs slow.** In the quickest ways of all twelve jobs together, waiting is 2.7 s of 115 s (2 %). An edit is on screen 0.04 to 0.5 s after the last press, on a machine that was busy with other work. Making the machine faster brings nothing here.
2. **The hand is.** 41 % is thinking between steps of a different kind, 21 % pointing with the mouse, 18 % typing.
3. **Five times quicker is not possible for most single jobs, and nobody should promise it.** With this counter one key costs at least 2.0 s and one press 2.6 s. Only a job that takes more than 10 s today can become five times quicker, and only jobs 6 (46.3 s) and 12 (18.8 s) do.
4. **Better shortcuts alone bring little: 113 s to 101 s by hand (1.1x).** The big step is a way to get words in without typing them: ready phrases with one key, pasted or recognised captions. With them 53 s (2.1x against the quickest ways of today, 2.9x against the ways a beginner finds).
5. **Five times is reachable for a whole round of work.** Find five places while watching, carry them all out, cut the pauses, put three captions, look at the original once: today 49 actions and 67.5 s, with the targets below 12 actions and 13.3 s (**5.1x**, by hand). This holds if the caption text exists already or comes from the speech; with captions typed as today it is 27.1 s (2.5x). I suggest measuring the wish for "five times" on such a round, not on single jobs.
6. What a person feels most is not in the seconds: **almost everything stops the video, and nothing starts it again.**

Sections 1, 2 and 4 are measured or read in the code. Section 3, section 6 and every line that starts with "Build" are my opinion. The seconds in section 3 come from the same counter, applied to ways that do not exist yet.

## 1. What each job takes today

`time = hand + wait`. The hand is estimated by `count.cjs` (keystroke-level model), the wait is measured (the middle one of three runs). For every way the saved state, a screenshot and, for edits, what really plays were checked once; the other two runs repeat the same input for the waiting times.

| Job | Quickest way today | Actions | Hand | Wait | Time | Fewest actions | Way a beginner finds | Actions | Time |
| --- | --- | --: | --: | --: | --: | --- | --- | --: | --: |
| 4 Feedback while playing, go on watching | C, text, Enter, Space | 4 | 7.3 | 0.16 | **7.4 s** | 4 | button, text, send, play | 4 | 10.6 s |
| 5 Feedback about 3 s | I, Shift+→ x3, O, C, text, Enter | 8 | 8.4 | 0.11 | **8.5 s** | 5 (I, pull the end, C, text, Enter: 13.2 s) | 구간 지정, pull, button, text, send | 5 | 15.5 s |
| 6 Five feedbacks at five moments, moving counted | (button, text, send) x5, 4 presses on the time scale | 19 | 45.7 | 0.67 | **46.3 s** | 19 | the same (with C and Enter: 47.7 s) | 19 | 46.3 s |
| 7 Feedback "이 구간 삭제" becomes the edit | press the card, press 삭제 | 2 | 3.8 | 0.28 | **4.0 s** | 2 | 더 보기, 요청 해석·승인, 요청 해석, 승인, 승인한 요청 적용 | 5 | 7.7 s |
| 8 Cut 3 s out | I, Shift+→ x3, O, Delete | 6 | 3.4 | 0.21 | **3.6 s** | 3 (I, pull, Delete: 8.3 s) | 구간 지정, pull, 삭제 | 3 | 9.0 s |
| 9 Cut everything before the playhead | Q | 1 | 2.0 | 0.04 | **2.1 s** | 1 | 앞 자르기 | 1 | 2.6 s |
| 10 Cut all pauses (37 s talk: 7 pauses, 9.5 s) | 무음 자르기, 자르기 | 2 | 3.8 | 0.05 | **3.8 s** | 2 | the same | 2 | 3.8 s |
| 11 Caption at the playhead | T, text, Enter | 3 | 6.8 | 0.06 | **6.9 s** | 3 | 자막, text, press on the video | 3 | 9.1 s |
| 12 Three captions in a row | (T, text, Enter) x3, Shift+→ x3 twice | 15 | 18.6 | 0.22 | **18.8 s** | 11 | (자막, text, Enter) x3, 2 presses on the time scale | 11 | 26.9 s |
| 13 A stretch twice as fast | I, Shift+→ x3, O, 속도, 2x | 7 | 7.3 | 0.52 | **7.8 s** | 4 (I, pull, 속도, 2x: 10.1 s) | 구간 지정, pull, 속도, 2x | 4 | 10.2 s |
| 25 See the original here and return | 1, 2 | 2 | 2.3 | 0.13 | **2.4 s** | 2 | the two tabs (3.8 s), or 편집 전후 비교 twice (4.0 s) | 2 | 3.8 s |
| 26 Cut exactly 5 frames more | → x5, Q | 6 | 3.4 | 0.21 | **3.6 s** | 5 | 구간 지정, end time, text, Enter, 삭제 | 5 | 11.5 s |
| **All twelve** | | **75** | 112.8 | 2.7 | **115 s** | | | 64 | 157 s |

Remarks

- With keys jobs 5 and 8 give 91 frames, by pulling 90: `O` includes the frame on screen (`packages/core/timeline-range.mjs:2-10`). A convention, not a defect.
- Job 10 was measured on `talk720-37s.mp4`. The two-minute test video has an even tone without a single pause, so the app rightly says "자를 무음이 없습니다". Anyone testing pauses must use the other file.
- Job 26: pulling the side of the cut with the mouse is one action (3.9 s) but **cannot hit 5 frames**: 1, 2, 3, 4 px give 4, 7, 11, 15 frames. The key way is exact but leaves a second cut edit beside the first.
- Job 4: the feedback sits on exactly the frame that was on screen when the key went down (checked in the page at the key event).

## 2. Where the seconds go

The quickest ways of all twelve jobs, split with the counter's own constants (`spent.cjs`):

| | Seconds | Share |
| --- | --: | --: |
| Thinking before a step of another kind (1.35 s each) | 47.3 | 41 % |
| Pointing and pulling with the mouse | 24.0 | 21 % |
| Typing the texts | 21.2 | 18 % |
| Shortcut keys | 12.3 | 11 % |
| Hand between mouse and keyboard | 8.0 | 7 % |
| Waiting for the app | 2.7 | 2 % |

Not in these numbers, but real:

- **Typing Hangul costs about twice as much as counted.** The counter takes 0.2 s per character. "여기 조금 더 짧게" has 10 characters but about 20 key presses (counted by hand, not measured). A way that needs no typing gains more than the tables say.
- **The video stands still for about 5.4 s per feedback** (from C to Space in job 4), so 27 s of interrupted watching for five.
- While the eyes are on the text field, nobody watches the video.

## 3. The shortest imaginable way, and a target for each job (opinion)

`X` is a new key "mark the phrase under the playhead" (4.4). "Phrase key" is one key that saves a ready sentence at the playhead (4.2). Times are by hand; add about 0.1 s of waiting per step.

| Job | Target way | Actions | Time | Against the quickest | Against a beginner | Five times possible? |
| --- | --- | --: | --: | --: | --: | --- |
| 4 | phrase key; the video goes on | 1 | 2.0 s | 3.7x | 5.3x | No. This is the floor of one key. |
| 4, own words | C, text, Enter; the video goes on by itself | 3 | 7.0 s | 1.1x | 1.5x | No. The text is most of it. |
| 5 | X, phrase key | 2 | 2.3 s | 3.7x | 6.7x | Only against a beginner. |
| 5, own words | X, C, text, Enter | 4 | 7.3 s | 1.2x | 2.1x | No. |
| 6, places known | phrase key + press on the time scale, five times | 9 | 22.0 s | 2.1x | 2.1x | No. |
| 6, places known | phrase key held, five presses on the time scale | 5 | 7.4 s | **6.3x** | **6.3x** | Yes, but a trick somebody has to know. |
| 6, places found while watching | phrase key five times, the video goes on (today C, text, Enter, Space x5: 20 actions, 29.5 s) | 5 | 3.2 s | **9x** | | Yes. Watching time is counted in neither. |
| 7 | one press on the card | 1 | 2.6 s | 1.5x | 3.0x | Not for one feedback. |
| 7, five feedbacks | one press for all that can be done (today 10 presses, 13.3 s) | 1 | 2.6 s | **5.2x** | | Yes. |
| 8 | X, Delete | 2 | 2.3 s | 1.6x | 3.9x | No. |
| 9 | as today | 1 | 2.0 s | 1x | 1.3x | **Already at the minimum.** |
| 10 | one press on an offer that is already there | 1 | 2.6 s | 1.5x | 1.5x | No. Near the minimum, once per video. |
| 11 | as today | 3 | 6.8 s | 1x | 1.3x | **Already at the minimum for typed text.** |
| 12, words exist already | T, paste three lines, Enter | 3 | 2.6 s | **7.2x** | **10x** | Yes. Copying the text elsewhere is not counted. Pasting them one by one today: 15 actions, 6.0 s. |
| 12, typed | T, text, Tab, text, Tab, text, Enter | 7 | 16.4 s | 1.1x | 1.6x | No. |
| 12, from the speech | one press, then corrections | 1 | 2.6 s + corrections | up to 7x | up to 10x | Probably. The corrections decide; not measured. |
| 13 | X, R | 2 | 2.3 s | 3.4x | 4.4x | No. |
| 25 | hold one key | 1 | 2.0 s | 1.2x | 1.9x | **Already at the minimum**, leave it. |
| 26 | Shift+Alt+→ moves the cut 5 frames | 1 | 2.0 s | 1.8x | 5.7x | Only against a beginner. |

Added up (`targets.cjs`), each job under its own conditions:

| | Actions | By hand | Against the quickest | Against a beginner |
| --- | --: | --: | --: | --: |
| Today, quickest ways | 75 | 112.8 s | | |
| All new keys, but every word still typed | 47 | 100.5 s | 1.1x | 1.5x |
| The same, with words that need no typing | 29 | 53.0 s | 2.1x | 2.9x |

One round of work, put together from the jobs (the mix is my assumption): five places found while watching, all five carried out, pauses cut, three captions, one look at the original.

| | Actions | By hand |
| --- | --: | --: |
| Today, quickest ways | 49 | 67.5 s |
| With the targets, caption text at hand (pasted, or from the speech) | 12 | 13.3 s (**5.1x**) |
| With the targets, captions still typed | 16 | 27.1 s (2.5x) |

It also needs feedbacks that the app can read, that is ready sentences or clear words.

The rule behind the short ways: **one key for "what", one key for "do".** "What" is the phrase, the marked stretch, the cut, the feedback. "Do" is Delete, C, T, R, a ready sentence. Today most of the second half exists, the first half is missing, and the two do not always work together (4.3).

## 4. What stands in the way

### 4.1 Almost everything stops the video, nothing starts it again

Measured while playing, one key each (`probe9.cjs`, `probe11.cjs` and earlier probes):

| Stops the video | Lets it play |
| --- | --- |
| C, J, L, →, Shift+→, B, I, Q, W, T, a speed value, ⌘Z, ⌘⇧Z, 1 and 2 (versions), a press on the time scale | M, ], ?, opening 무음 자르기 |

- After a feedback is saved the video stays stopped. Going on costs a fourth action every time.
- J ("what did I say again?") is the most ordinary key of watching, and it costs a second key each time.
- B three times while watching leaves **one** marker: the first press stops the video, the second removes the marker on the same frame, the third sets it again.
- The code stops it in four places: every jump in `moveTo` (`apps/web/src/components/VideoWorkspace.tsx:460`, first line `pauseVideo()`), every edit, undo and version change in the effect that ends at `:354`, every chosen or saved feedback in the effect that ends at `:432`, and C, B, I and O in `pauseAndReadFrame` (`:332`).

**Build:** remember in `moveTo` and in the version effect whether it was playing, and play on afterwards. Let B read the frame without stopping. After saving (`apps/web/src/App.tsx:303`) play on when the video was playing at C. Keep the stop for single frames (→) and while a text is being written. *Not tried in code:* playing on across an edit has to be checked with the two-video player at the cuts.

### 4.2 Every feedback has to be typed

- Job 6 by hand: 45.7 s, of which 10.0 s typing, 14.8 s thinking between kinds of steps, 16.8 s pointing. This one job is 40 % of all twelve.
- A voice feedback takes five presses (현재 시점에 피드백, 옵션, 녹음, 녹음 종료, 저장), 7.4 s plus the talking, and is saved **without text**, so an AI reads nothing until it is transcribed (`probe7.cjs`, `Composer.tsx:170`).

**Build:** five ready sentences, taken from what this person writes most (count `data.comments` on this computer, no model), for example "여기 잘라 줘", "더 짧게", "소리 줄여 줘", "다른 컷으로". Shift+1 to Shift+5 save one at the playhead without opening the field and without stopping the video. These keys are free: `DraftTabs.tsx:28` ignores digits with Shift. Show them with their keys as buttons under the empty field in `Composer.tsx`, so that a beginner finds them. Each takes the phrase under the playhead (4.4) as its stretch, so it can be carried out later in one press (4.6). Second step: hold a key to talk, release to save.

### 4.3 A chosen feedback turns keys off, and nothing says so

What each key does, by what is chosen (`probe12.cjs`, `probe13.cjs`):

| Chosen | Delete | Esc | I, O | C | T | Q, W |
| --- | --- | --- | --- | --- | --- | --- |
| nothing | nothing | nothing | marks | writes | writes | cuts |
| a marked stretch | cuts it | **nothing** | marks | writes | writes | cuts |
| **a feedback** | **nothing** | **nothing** | **nothing** | writes | writes | cuts |
| a caption | removes it | leaves it | marks | writes | writes | cuts |
| a cut | brings it back | leaves it | marks | writes | writes | cuts |

- Saving a feedback chooses it (`App.tsx:303`). So right after **every** feedback `I`, `O` and `Delete` are dead. The only ways out are the button 선택 해제 and `C`.
- With a feedback about a stretch chosen, the button 삭제 is there and its tooltip says "Delete", but the key does nothing (`useQuickEdit.ts:162`, `!ofComment`).
- **The first key after saving can be lost.** `Space` pressed 0 or 30 ms after `Enter` did nothing in 5 of 5 tries, at 60 ms it worked 4 of 5 times, from 100 ms on always. The workspace is locked while saving (`App.tsx:194-201`, `VideoWorkspace.tsx:705`) and drops keys. Quick edits do not have this problem: `useDrafts.ts` puts them in a queue.

**Build:** let `I` and `O` leave the chosen feedback and start a new stretch (`VideoWorkspace.tsx:686` and `:721`), `Esc` leave a feedback and a stretch, `Delete` cut the stretch of the chosen feedback as its tooltip says, with 되돌리기 in the message. Do not lock the workspace while a feedback is saved: show it at once and save behind it, or keep the last key and run it when free.

### 4.4 There is no unit between one frame and the whole video

- Marking 3 s takes five keys or one precise pull. The five keys are 3.2 of 8.4 s in job 5, 3.2 of 3.4 s in job 8 and 3.2 of 7.3 s in job 13 (by hand).
- Pulling over the filmstrip or the time scale marks nothing, also not with Shift or Alt, and neither does a double press. All only move the playhead (`probe11.cjs`, `TimelineSeekSurface.tsx`).
- After `I` both handles lie exactly on each other. Pulling to the right works, pulling to the left does nothing (`probe7.cjs`), so "the last three seconds" cannot be pulled.
- The app already has what it needs: the sound level of every frame and the scene cuts are in the browser (`GET /api/scan` answers `levels` and `cuts`), and `findPauses` is a pure function (`packages/core/silence.mjs:50`).
- In the 37 s talk, pauses from 0.27 s on give 8 phrases of 2.1 to 4.6 s, half of them shorter than 3.5 s: the size of the stretch in these jobs. *Weak evidence:* it is one test recording. The ten-minute file is the same speech repeated and adds nothing.

**Build:** `phraseAt(levels, frame)` in `packages/core/silence.mjs`. `X` in the key handler (`VideoWorkspace.tsx:696-729`) marks the phrase under the playhead, `X` again adds the next one, Shift+X the one before. A double press on the filmstrip does the same. Everything that works on a marked stretch then works on a phrase. Shift + pull over the filmstrip marks freely (Shift does nothing there today, so nobody loses a habit). Without speech: from scene cut to scene cut. `X` marks a clip in Premiere Pro and Final Cut Pro too. *Risk:* phrases come from loudness, not from words; music under the voice hides pauses. Test with the user's own recordings first.

### 4.5 Captions neither follow each other nor take several lines

- After saving a caption the field closes and the playhead stays at the start of the caption (`useCaptionEditor.ts:64`). The next one needs moves to the end of the last one and T again: 8 of the 15 actions of job 12.
- On a two-minute video a caption of 3 s is 24 px wide and shows only an icon, no text (`before-edit-12-1.png`), so a row of captions cannot be read on the timeline.

**Build,** in this order: (a) several lines pasted into the field become one caption per line, laid over the phrases from 4.4, or 3 s each without speech. (b) `Tab` saves and opens the next caption at the end of this one; `Enter` stays as it is, so job 11 keeps its three actions. (c) captions from the speech with the local whisper.cpp that voice memos already use (`WHISPER_CPP_PATH`), started by a press, marked as automatic. (c) is worth most for a talk, needs its own test with Korean speech, and I have not measured it.

### 4.6 A feedback the app can read is not carried out in one press, and not shown as done

- The app's own rule reader turns "이 구간 삭제", "여기 삭제", "2배속", "자막: …" and "이 구간만 남겨줘" into exact edits without any AI (`rules.mjs`, `apps/worker/interpreter.mjs:60-120`). The way there is hidden: five presses, starting in 더 보기.
- It does not understand "여기 잘라줘", "이 부분 빼줘", "음소거", "소리 50%" or "소리 줄여줘" (`interpreter.mjs:82` knows 잘라 only when 내 follows).
- **Defect:** "무음 제거" is read as *cut the whole stretch* and *mute it*. Both can be approved, then applying fails (409, "새 편집 요청의 구간이 최종 영상에 남지 않습니다") and the person stands there with two approved requests (`interpreter.mjs:82` and `:94`, screenshot `kit/shots/tasks-edit-applied-silence.png`).
- After the quick way (press the card, press 삭제) the feedback keeps the status `received`. Its card shows brown warnings, "현재 버전에서 삭제된 구간" and "요청을 남긴 기준 장면은 삭제됨", instead of "done". The edit does store the feedback's id (`apps/worker/drafts.mjs:62`), but only approved requests count as applied (`drafts.mjs:83-92`).

**Build:** (a) when a feedback can be read without doubt, show the edit as a button on its card ("이 구간 자르기"); Enter does it when the card is chosen. (b) Above the list "바로 할 수 있는 3개 적용", one step to undo; `POST /api/edits` already takes `opIds`. (c) A feedback counts as done when the open draft holds an edit with its id: a green "반영됨" instead of the warnings. (d) Add the missing words, and let "무음 제거" cut the pauses *inside* the stretch with `findPauses`.

### 4.7 Tools without a key

이 구간만, 무음 자르기, 속도 and 소리 have no key (`EditTools.tsx:112, 117, 120, 121`). 속도 and 소리 need a second press on a value. In job 13 these two presses are 4.2 of 7.3 s by hand.

**Build:** `R` sets 2x on the marked stretch and 1x when pressed again (`onSpeed` exists, `useQuickEdit.ts:105`), `U` 이 구간만, `N` 무음 자르기. I found no key handler that uses N, R, U or X (searched in `apps/web/src`). V, B, E, L, A, P, T belong to the drawing tools while those are in use (`OverlayEditor.tsx:33-40`); pressing the picture alone does not take L or B away (`probe9.cjs`).

### 4.8 A cut cannot be tuned exactly, and no key goes to the next one

- One pixel is 3.7 frames on a two-minute video (964 px for 3601 frames), about 19 on a ten-minute one (computed). There is no timeline zoom.
- No key moves a cut. No key goes to the next cut: ↑ ↓ , . PageUp PageDown N S Tab all moved the playhead by 0 frames (`probe11.cjs`). To listen to each of the seven cuts after job 10, a person has to aim at them with the mouse.

**Build:** with a cut chosen or under the playhead, Alt+← → moves its later side by one frame, with Shift by five. `onTrim(edit, joint, edge, frames)` already does the work (`useQuickEdit.ts:121`), only the key is missing. Let `,` and `.` stop at cuts as well as markers (`seekMarker`, `VideoWorkspace.tsx:507`). A key that plays from 1.5 s before to 1.5 s after a cut would answer "is this cut good?" in one action.

### 4.9 The tools move away and lose their names

- Choosing a feedback pushes the time scale, the filmstrip and the tools down by 16 px, cutting it by another 19 px, the first caption by 24 px.
- 자막 is at x = 547 or 869 and 77 or 30 px wide, depending on whether a stretch is marked. 무음 자르기, 자막, 속도 and 소리 become bare icons exactly when a stretch is marked, that is, when they are needed, and the row breaks into two (`before-edit-13-1.png`).

**Build:** fixed places and names for the tools. Let the line "현재 … · 그림 0개" and the caption lane use room that is always reserved. Put 삭제 and 이 구간만 where 앞 자르기 and 뒤 자르기 are, instead of shifting everything.

## 5. Leave these alone

- **Job 9** (Q), **job 11** (T, text, Enter) and **job 25** (1, 2) are at their minimum.
- **Job 10** is two presses, once per video. The first look at the sound took 3.3 s for the ten-minute video and 0.5 to 3.0 s for two minutes, then 2 ms from the saved file. Only someone who presses within the first seconds after opening waits.
- The waiting times. Even the largest (0.9 s over 19 actions in job 6) is not worth work now. The one exception is the lock after saving a feedback (4.3), because it swallows keys.

## 6. What I would build first (opinion)

Ordered by the seconds saved in the table of section 3, and by what a person feels.

| Order | What | Jobs | Saved by hand |
| --: | --- | --- | --: |
| 1 | Ready sentences with one key at the playhead (4.2), and the video goes on (4.1) | 4, 5, 6 | 35 s of 113 |
| 2 | No dead and no lost keys (4.3) | all that follow a feedback | 0, but the first thing that feels broken |
| 3 | Pasted lines become captions, Tab goes on (4.5) | 12 | 16 s |
| 4 | X marks the phrase, Shift + pull marks freely (4.4), R for speed (4.7) | 5, 8, 13 | 6 s, more in 5 |
| 5 | "바로 할 수 있는 N개 적용", done state, missing words, the 무음 제거 defect (4.6) | 7 | 1 s for one, 11 s for five |
| 6 | Alt+← → at a cut, `,` `.` stop at cuts (4.8) | 26, checking | 1 s |
| 7 | Tools that stay where they are (4.9) | all | not measurable here |
| 8 | Captions from the speech (4.5 c) | 12 | the most for a talk, and the largest piece of work |

## 7. Measuring again after the interface changed

```bash
cd kit
./serve.sh NAME 4600 media/talk1080-2min.mp4 [source folder]
./serve.sh NAME-talk 4601 media/talk720-37s.mp4 [source folder]      # job 10 only
./lock.sh node tasks/before-edit.cjs --port 4600 --out after-edit.jsonl --tag after 4 5 7
```

- Groups that fit into about a minute each: `4 5 7`, `6 9`, `8 10 11`, `12 13`, `25 26`. A single number runs one job.
- All selectors, keys and texts are at the top of the script. A new way is one more `await way(name, how, start, act, check)` in its job. The checks use the saved state and the playing video, not the interface.
- The line of a job is its quickest correct way, so a new way takes over by itself when it is quicker.
- A way that marks a *phrase* instead of exactly 3 s needs a project with real pauses (`talk720-37s.mp4`) and a looser check: `cutOut` accepts 84 to 96 frames.

## 8. How this was measured, and what it does not say

- Headless Chromium, 1440 x 900, 4-core Linux machine without a graphics card. Everything timed ran through `lock.sh`, but other work ran at the same time: the load was 9 to 21. **The waits are upper limits.** The load is in every line of the JSON.
- The hand is a model of a practised person who makes no mistakes and knows the way. It is good for comparing two versions, not as a stopwatch. No person and no Mac were measured.
- Not tested: Safari, a Mac, a Hangul input method while typing, a trackpad, the interface with videos longer than two minutes (only their sound scan), whether the proposals in section 4 work in code.
- "Beginner" is the way the buttons suggest, chosen by me, without searching time.
- My own errors on the way, corrected and measured again: job 4 first failed its check because my script noted the picture before a slow request, and the comparison in job 25 was first counted before its second picture had loaded (0.02 s instead of 0.28 s). At the very start my server held the measuring lock for about three minutes and delayed four others.

Sources for the X key: [Adobe, Premiere Pro shortcuts for Mac](https://helpx.adobe.com/au/premiere-pro/using/print-premiere-pro-cc-shortcuts-mac.chromeless.html) (Mark Clip), [Motion Array, Final Cut Pro shortcuts](https://motionarray.com/learn/final-cut-pro/final-cut-pro-keyboard-shortcuts/) (Set Clip Range).

## 9. Files

| | |
| --- | --- |
| Script | `kit/tasks/before-edit.cjs` |
| Results, one line per job | `kit/tasks/before-edit.jsonl` |
| Screenshots of every way | `kit/shots/before-edit-<job>-<way>.png` |
| Target times with the same counter | `kit/run/tasks-edit-work/targets.cjs` |
| Split of the seconds | `kit/run/tasks-edit-work/spent.cjs` |
| Untimed probes | `kit/run/tasks-edit-work/probe1.cjs` to `probe13.cjs`, `rules.mjs`, `phrases.mjs` |
