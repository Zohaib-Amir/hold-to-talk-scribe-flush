// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { AudioFormat, useScribe } from "@elevenlabs/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CLOSE_ON_RELEASE, TAIL_COMMIT_WAIT } from "../src/session.js";
import { SimulatedMic } from "../sim/mic.js";
import { runRelease } from "../sim/run.js";
import { SIM_BASE_URI, SIM_TIMING, startSimulatedScribe } from "../sim/scribe-server.js";
import { UTTERANCES, fullText, type Utterance } from "../sim/utterances.js";

const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const releasedEarly = UTTERANCES[2]; // "add milk eggs and coffee to the list", released 80 ms early

beforeEach(() => {
  vi.useFakeTimers({ now: 0 });
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/**
 * Hold-to-talk on @elevenlabs/react's useScribe as SpeechInput does it: stream
 * audio while the key is down, call disconnect() on release, and read the
 * committed transcripts plus the last partial.
 */
async function releaseWithUseScribe(utterance: Utterance) {
  const sim = startSimulatedScribe(utterance.words);
  const { result, unmount } = renderHook(() =>
    useScribe({ modelId: "scribe_v2_realtime", baseUri: SIM_BASE_URI, audioFormat: AudioFormat.PCM_16000, sampleRate: 16000 })
  );
  const textNow = () =>
    [...result.current.committedTranscripts.map(segment => segment.text), result.current.partialTranscript]
      .filter(Boolean)
      .join(" ");

  await act(() => result.current.connect({ token: "sample-token" }));
  await advance(SIM_TIMING.sessionStartMs + 10); // already connected when the key goes down
  const mic = new SimulatedMic();
  mic.start(chunk => result.current.sendAudio(chunk));
  await advance(utterance.releaseAtMs);
  act(() => {
    mic.stop();
    result.current.disconnect();
  });
  const atRelease = textNow();
  await advance(2000);
  const later = textNow();
  unmount();
  sim.stop();
  return { atRelease, later, query: sim.query() };
}

describe("baseline: useScribe + disconnect() on release", () => {
  it("drops the trailing words and nothing arrives afterwards", async () => {
    const { atRelease, later } = await releaseWithUseScribe(releasedEarly);

    expect(atRelease).toBe("add milk eggs and coffee to");
    expect(later).toBe(atRelease);
  });

  it.fails("delivers every word (expected to fail: this is the bug)", async () => {
    const { atRelease } = await releaseWithUseScribe(releasedEarly);

    expect(atRelease).toBe(fullText(releasedEarly));
  });

  it("sends no commit_strategy unless one is passed, so the server default applies", async () => {
    const { query } = await releaseWithUseScribe(releasedEarly);

    expect(query?.has("commit_strategy")).toBe(false);
  });

  it.each(UTTERANCES)("matches DictationSession's close-on-release policy ($label)", async utterance => {
    const { atRelease } = await releaseWithUseScribe(utterance);
    const { result } = await runRelease({ utterance, policy: CLOSE_ON_RELEASE, advance: ms => vi.advanceTimersByTimeAsync(ms) });

    expect(result.text).toBe(atRelease);
  });
});

it("same fixture with DictationSession (250 ms tail + commit + wait) delivers every word", async () => {
  const { result } = await runRelease({ utterance: releasedEarly, policy: TAIL_COMMIT_WAIT, advance: ms => vi.advanceTimersByTimeAsync(ms) });

  expect(result.text).toBe(fullText(releasedEarly));
});
