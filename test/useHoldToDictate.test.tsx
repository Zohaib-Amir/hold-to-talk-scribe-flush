// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { DictationResult, SessionState } from "../src/session.js";
import { useHoldToDictate } from "../src/useHoldToDictate.js";
import { SimulatedMic } from "../sim/mic.js";
import { SIM_BASE_URI, startSimulatedScribe, type SimTiming } from "../sim/scribe-server.js";
import { fullText, speak, type Utterance } from "../sim/utterances.js";

const KEY = "F8";
const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const key = (type: "keydown" | "keyup", repeat = false) =>
  act(() => {
    window.dispatchEvent(new KeyboardEvent(type, { code: KEY, repeat }));
  });

beforeEach(() => {
  vi.useFakeTimers({ now: 0 });
  vi.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function setup(utterance: Utterance, timing?: Partial<SimTiming>) {
  const sim = startSimulatedScribe(utterance.words, { timing });
  // Called once per press that starts a session.
  const presses = vi.fn(() => ({
    getToken: async () => "sample-token",
    audio: new SimulatedMic(),
    baseUri: SIM_BASE_URI,
  }));
  const results: DictationResult[] = [];
  const states: SessionState[] = [];
  const hook = renderHook(() => {
    const dictation = useHoldToDictate({
      code: KEY,
      sessionOptions: presses,
      onResult: result => results.push(result),
    });
    if (states.at(-1) !== dictation.state) states.push(dictation.state);
    return dictation;
  });
  const done = async () => {
    // Small steps so each state change gets its own render instead of being batched.
    for (let t = 0; t < 2000; t += 50) await advance(50);
    hook.unmount();
    sim.stop();
  };
  return { presses, results, states, done };
}

it("ignores key auto-repeat: one press, one session, one result", async () => {
  const utterance = speak("ship it today", 150);
  const { presses, results, done } = setup(utterance);

  await key("keydown");
  for (let t = 0; t < utterance.releaseAtMs; t += 100) {
    await advance(100);
    await key("keydown", true);
  }
  await key("keyup");
  await done();

  expect(presses).toHaveBeenCalledTimes(1);
  expect(results.map(result => result.text)).toEqual([fullText(utterance)]);
});

it("treats window blur as the release", async () => {
  const utterance = speak("ship it today", 150);
  const { presses, results, states, done } = setup(utterance);

  await key("keydown");
  await advance(utterance.releaseAtMs);
  await act(() => {
    window.dispatchEvent(new Event("blur"));
  });
  // The key is still physically down when focus comes back: repeats must not start a new press.
  await key("keydown", true);
  await done();

  expect(presses).toHaveBeenCalledTimes(1);
  expect(states).toEqual(["idle", "connecting", "recording", "tail", "flushing", "done"]);
  expect(results).toMatchObject([{ text: fullText(utterance), reason: "committed" }]);
});

it("handles a press that ends before session_started", async () => {
  const utterance = speak("yes", 50);
  const { results, states, done } = setup(utterance, { sessionStartMs: 1000 });

  await key("keydown");
  await advance(utterance.releaseAtMs);
  await key("keyup");
  await done();

  expect(states).toEqual(["idle", "connecting", "tail", "flushing", "done"]);
  expect(results).toMatchObject([{ text: "yes", reason: "committed" }]);
});
