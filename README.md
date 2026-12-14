# Trivia Rush

[![Made with pollinations.ai](https://raw.githubusercontent.com/pollinations/pollinations/main/packages/ui/src/brand/badge-made-with.svg)](https://pollinations.ai/?ref=badge)

A spoken quiz in the browser: a Pollinations **realtime voice** model hosts, asks five
general-knowledge questions, hears your answer, judges it out loud and asks the next one.
You speak; it scores.

Built for the [#22483 quest](https://github.com/pollinations/pollinations/issues/22483).

![Trivia Rush](screenshot.png)

## How it works

- **Sign-in:** the documented `<polli-connect>` drop-in
  (`@pollinations/ui`) returns a scoped key for the visitor's own account, so every session is
  paid from the player's balance. The page never asks for a pasted key.
- **Voice, both ways, over one WebSocket:** `connectRealtime()` from `@pollinations/sdk` opens
  `wss://gen.pollinations.ai/v1/realtime` with `openai/gpt-realtime-2.1`. Microphone audio is
  PCM16 at 24 kHz, sent with `input_audio_buffer.append`; the reply arrives as
  `response.output_audio.delta`, is decoded with `base64ToPcm16()` and played through the
  `<audio>` element browsers use as the echo-cancellation reference. Talking over a reply drops
  what is queued.
- **The score is read from the host's own words.** The session instructions make every verdict
  begin with `Correct!` or `Wrong.`, so the page keeps score and round from the spoken
  transcript (`response.output_audio_transcript.delta`) and ends the game after five questions.
  The transcript is also shown as text, so the game is playable without sound and readable by a
  screen reader.
- **No build step, no backend:** `index.html`, `app.js`, `style.css`; the SDK and the connect
  widget load from jsDelivr.

## Run it locally

```console
$ npx serve .          # or: python3 -m http.server 8000
```

Open the page on `http://localhost:8000` (a secure context, so the microphone is allowed), press
**Sign in**, then **Start game** and answer out loud.

`index.html?selftest=1` runs the page's own scoring logic against three synthetic host lines and
exposes the result as `window.__selftest`, which is how the verifier checks it headlessly:

```js
{ afterCorrect: { score: 1, round: 1 },
  afterWrong:   { score: 1, round: 2 },   // "Wrong." counts a round, no point
  afterChatter: { score: 1, round: 2 },   // a line with no verdict changes nothing
  accuracy: "50%" }
```

## Known limitation

Every realtime model currently answers **HTTP 402 Payment Required** on the WebSocket handshake
unless the account holds a positive **paid** balance; quest credit alone is not enough, although
the quest asks for a quest-credit default. Reproduced with a quest-only key and with a key that
may spend paid balance at $0. Reported in
[pollinations/pollinations#22681](https://github.com/pollinations/pollinations/issues/22681)
with the handshake evidence. The page is otherwise complete and runs as soon as a session opens.

## Files

```
index.html   the page: hero, scoreboard, transcript, `<polli-connect>`, SDK bundle
app.js       game logic (verdict parsing, score, rounds), realtime session, audio in/out
style.css    styling
screenshot.png
```
