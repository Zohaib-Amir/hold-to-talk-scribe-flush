import {
  DictationSession,
  type DictationResult,
  type ReleasePolicy,
  type SessionState,
} from "../src/session.js";
import { SimulatedMic } from "./mic.js";
import {
  SIM_BASE_URI,
  startSimulatedScribe,
  type CommitReply,
  type SimTiming,
} from "./scribe-server.js";
import type { Utterance } from "./utterances.js";

export interface RunOptions {
  utterance: Utterance;
  policy: ReleasePolicy;
  onCommit?: CommitReply;
  timing?: Partial<SimTiming>;
  /** Advances the fake clock: vi.advanceTimersByTimeAsync in tests, clock.tickAsync in the compare script. */
  advance: (ms: number) => Promise<unknown>;
}

export interface RunOutcome {
  result: DictationResult;
  commits: number;
  states: SessionState[];
}

/** Press, speak the utterance, release, and wait for the session to resolve. All on a fake clock. */
export async function runRelease(options: RunOptions): Promise<RunOutcome> {
  const sim = startSimulatedScribe(options.utterance.words, {
    timing: options.timing,
    onCommit: options.onCommit,
  });
  const states: SessionState[] = [];
  try {
    const session = new DictationSession({
      getToken: async () => "sample-token",
      audio: new SimulatedMic(),
      policy: options.policy,
      baseUri: SIM_BASE_URI,
      onStateChange: state => states.push(state),
    });
    void session.start();
    await options.advance(options.utterance.releaseAtMs);
    session.release();
    for (let i = 0; i < 1000 && session.state !== "done"; i++) await options.advance(10);
    const result = await session.result;
    await options.advance(50); // let the close reach the server
    return { result, commits: sim.commits(), states };
  } finally {
    sim.stop();
  }
}

export const countWords = (text: string): number => text.split(" ").filter(Boolean).length;
