# hold-to-talk-scribe-flush

Hold-to-talk dictation on the Scribe realtime API that keeps the last words after the key is released. The [dictation docs](https://elevenlabs.io/docs/eleven-ai/dictation) ask users to pause before releasing so the sentence end isn't cut off; this handles it in code.

Built on `Scribe.connect` from [`@elevenlabs/client`](https://github.com/elevenlabs/packages) 1.42.1 in manual audio mode, compared with `useScribe` from `@elevenlabs/react` 1.26.4.

```sh
npm install
npm test          # no API key, no network
npm run compare   # prints the numbers below
```

`src/session.ts` is the state machine: idle, connecting, recording, tail, flushing, done. On release it captures 250 ms more, sends one commit and waits for `committed_transcript`. If that times out (1.5 s), errors (`commit_throttled`) or closes, it returns the last partial and flags it. `src/useHoldToDictate.ts` ignores key auto-repeat, treats window blur as release, and handles release before `session_started`.

## Output

Simulated: the server, word timelines and delays in `sim/` are not Scribe timings.

```
policy                       words  slowest release-to-insert
close on release             17/21    0 ms
commit, then wait            20/21  254 ms
250 ms tail + commit + wait  21/21  504 ms
```

## What I noticed in the public SDK

- `useScribe`'s `disconnect()` and `SpeechInput`'s `stop()` ([elevenlabs/ui](https://github.com/elevenlabs/ui)) close the socket without `commit()`, and the current-connection guard drops any later `committed_transcript`, so you get the last partial (see `test/baseline.test.tsx`).
- The [SpeechInput docs](https://github.com/elevenlabs/ui/blob/c62df5b030407f3ab37fcb6d3bdef3e73d56ac03/apps/www/content/docs/components/speech-input.mdx#L221) say `commitStrategy` defaults to `"vad"`, but nothing is sent, so the server uses its [documented default](https://elevenlabs.io/docs/eleven-api/guides/how-to/speech-to-text/realtime/transcripts-and-commit-strategies), `manual`.

Opt-in flush sketch for `useScribe`:

```ts
const disconnect = useCallback(async ({ flushMs = 0 } = {}) => {
  const c = connectionRef.current;
  if (c && flushMs) {
    const committed = new Promise(r => c.on(RealtimeEvents.COMMITTED_TRANSCRIPT, r));
    c.commit();
    await Promise.race([committed, sleep(flushMs)]);
  }
  // ...close as today
}, []);
```

## Rough edges

- No real microphone source yet (needs an AudioWorklet producing 16 kHz PCM).
- Not run against the live API; tail and timeout need tuning on real sessions.
