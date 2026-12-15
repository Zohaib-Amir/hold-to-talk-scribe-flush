import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CLOSE_ON_RELEASE,
  COMMIT_THEN_WAIT,
  TAIL_COMMIT_WAIT,
} from "../src/session.js";
import { runRelease } from "../sim/run.js";
import { UTTERANCES, fullText, speak } from "../sim/utterances.js";

const advance = (ms: number) => vi.advanceTimersByTimeAsync(ms);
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

describe("DictationSession, 250 ms tail + commit + wait", () => {
  it.each(UTTERANCES)("delivers every word ($label)", async utterance => {
    const { result, commits, states } = await runRelease({ utterance, policy: TAIL_COMMIT_WAIT, advance });

    expect(result).toMatchObject({ text: fullText(utterance), reason: "committed", usedPartial: false });
    expect(commits).toBe(1);
    expect(states).toEqual(["connecting", "recording", "tail", "flushing", "done"]);
  });

  it("commit without a tail loses the word the key cut off", async () => {
    const { result } = await runRelease({ utterance: releasedEarly, policy: COMMIT_THEN_WAIT, advance });

    expect(result.text).toBe("add milk eggs and coffee to the");
  });

  it("close on release keeps only the last partial", async () => {
    const { result, commits } = await runRelease({ utterance: releasedEarly, policy: CLOSE_ON_RELEASE, advance });

    expect(result).toMatchObject({ text: "add milk eggs and coffee to", reason: "released", usedPartial: true });
    expect(commits).toBe(0);
  });
});

describe("release before session_started", () => {
  it("holds the audio, then sends it and the commit once the session starts", async () => {
    const quick = speak("yes", 50); // released at 605 ms
    const { result, states } = await runRelease({
      utterance: quick,
      policy: TAIL_COMMIT_WAIT,
      timing: { sessionStartMs: 1000 },
      advance,
    });

    expect(states).toEqual(["connecting", "tail", "flushing", "done"]);
    expect(result).toMatchObject({ text: "yes", reason: "committed" });
  });
});

describe("falls back to the last partial instead of losing the text", () => {
  it("commit_throttled during flush", async () => {
    const { result } = await runRelease({
      utterance: releasedEarly,
      policy: TAIL_COMMIT_WAIT,
      onCommit: "throttle",
      advance,
    });

    expect(result).toMatchObject({
      text: "add milk eggs and coffee to the",
      reason: "error",
      error: "Commit throttled (simulated)",
      usedPartial: true,
    });
  });

  it("socket closed during flush", async () => {
    const { result } = await runRelease({
      utterance: releasedEarly,
      policy: TAIL_COMMIT_WAIT,
      onCommit: "close",
      advance,
    });

    expect(result).toMatchObject({ text: "add milk eggs and coffee to the", reason: "close", usedPartial: true });
  });

  it("no committed_transcript before the timeout", async () => {
    const { result } = await runRelease({
      utterance: releasedEarly,
      policy: TAIL_COMMIT_WAIT,
      onCommit: "silence",
      advance,
    });

    expect(result).toMatchObject({ text: "add milk eggs and coffee to the", reason: "timeout", usedPartial: true });
    expect(result.releaseToInsertMs).toBe(250 + 1500);
  });
});
