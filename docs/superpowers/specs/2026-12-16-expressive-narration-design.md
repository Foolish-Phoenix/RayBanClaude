# Expressive narration – design (short)

## Why
Lyra (Chatterbox on the PC) can sound excited or hushed, but every line is read with the same setting, so "Whoa!" is as
flat as "He walked to the door." Knowing *how* each line is meant is a text-understanding problem – Claude can label it.

## Goal / non-goals
- Goal: narration stays steady; spoken dialogue gets livelier or quieter line by line, like one human narrator acting it.
- Non-goal: a cast of voices (the user chose Lyra for everything – a later option), rewriting the author's words.
- Anti-goal: a wrong label must never break a chapter or change who is reading.

## Approaches considered
- **A. Lyra performs all lines (chosen by the user):** one voice, per-line expression. A wrong guess costs little.
- B. Full cast (a Chatterbox voice per character): richer, but a misattributed line plays in the wrong voice.
- C. Lyra plus one male and one female voice: in between, same misattribution risk.

## Design
1. **Find the dialogue in code.** Each paragraph is split into narration and quoted speech ("…", “…”) by a pattern –
   Claude never decides where a quote begins or ends, and never sees text it could rewrite.
2. **Label pass, once per chapter, when the chapter is voiced** (so books in progress get it): Claude (Haiku, through
   `claude -p` on the server, like the chapter pass – the user's subscription) sees the chapter with each quote marked
   `[Q12]…[/Q12]` and answers only JSON: `{"Q12": 3, …}` – how animated the line is said, 0 (flat, whispered, sad,
   tired) to 3 (shouting, shocked, delighted). Saved as `chapters/NNN.labels.json`, so Retry does not ask again.
   Bad or missing answers: that quote is read like narration. The pass failing: the chapter is read as today.
3. **Voicing:** narration at `BOOK_EXPRESSION`/`BOOK_PACE` (0.6/0.4 – steady). A quote's level sets Chatterbox's
   `exaggeration`/`cfg_weight`: 0 → 0.4/0.5, 1 → narration settings, 2 → 0.9/0.35, 3 → 1.2/0.3.
   Neighbouring pieces with the same settings stay one request (no needless short clips); pieces of one paragraph are
   joined without a pause, the paragraph pause stays.
4. Kokoro (no `BOOK_TTS_URL`) ignores labels – no expression control there.

## Left to the builder
The exact quote pattern (straight and curly quotes, a quote running over a paragraph), prompt wording, how long a
chapter may be in one label call (split long chapters into sections like the chapter pass).
