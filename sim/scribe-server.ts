import { Server, type Client } from "mock-socket";
import { BYTES_PER_MS } from "./mic.js";
import type { TimedWord } from "./utterances.js";

// SIMULATION of the Scribe realtime WebSocket, modelled on the public event
// reference: session_started, partial_transcript, committed_transcript after a
// commit, and an error message before the socket closes. It is not Scribe.
// Every delay below is invented for the simulation, not measured.

export const SIM_BASE_URI = "wss://scribe.simulated.invalid";
const SIM_URL = `${SIM_BASE_URI}/v1/speech-to-text/realtime`;

export interface SimTiming {
  /** Socket open -> session_started. */
  sessionStartMs: number;
  /** Audio a word needs after it ends before it shows up in a partial. */
  partialLagMs: number;
  /** Audio chunk received -> partial_transcript sent. */
  partialDelayMs: number;
  /** Commit received -> committed_transcript sent. */
  commitDelayMs: number;
}

export const SIM_TIMING: SimTiming = {
  sessionStartMs: 150,
  partialLagMs: 300,
  partialDelayMs: 80,
  commitDelayMs: 250,
};

/** How the server answers a commit. */
export type CommitReply = "transcript" | "throttle" | "close" | "silence";

export interface SimulatedScribe {
  commits: () => number;
  /** Query string of the most recent connection. */
  query: () => URLSearchParams | undefined;
  stop: () => void;
}

export function startSimulatedScribe(
  words: TimedWord[],
  options: { timing?: Partial<SimTiming>; onCommit?: CommitReply } = {}
): SimulatedScribe {
  const timing = { ...SIM_TIMING, ...options.timing };
  const reply = options.onCommit ?? "transcript";
  const server = new Server(SIM_URL);
  let commits = 0;
  let query: URLSearchParams | undefined;

  // A word belongs to the segment in which its audio ends.
  const textBetween = (fromMs: number, toMs: number) =>
    words
      .filter(word => word.endMs > fromMs && word.endMs <= toMs)
      .map(word => word.text)
      .join(" ");

  server.on("connection", (socket: Client) => {
    query = new URL(socket.url).searchParams;
    let receivedMs = 0;
    let segmentStartMs = 0;
    let lastPartial = "";

    const send = (message: object) => socket.send(JSON.stringify(message));
    const later = (ms: number, action: () => void) =>
      setTimeout(() => {
        if (socket.readyState === 1) action();
      }, ms);

    later(timing.sessionStartMs, () =>
      send({
        message_type: "session_started",
        session_id: "simulated-session",
        config: { sample_rate: 16000, audio_format: "pcm_16000" },
      })
    );

    socket.on("message", raw => {
      const message = JSON.parse(String(raw));
      if (message.message_type !== "input_audio_chunk") return;
      receivedMs += Buffer.from(message.audio_base_64, "base64").length / BYTES_PER_MS;

      if (!message.commit) {
        const text = textBetween(segmentStartMs, receivedMs - timing.partialLagMs);
        if (!text || text === lastPartial) return;
        lastPartial = text;
        const segment = segmentStartMs;
        later(timing.partialDelayMs, () => {
          if (segment === segmentStartMs) send({ message_type: "partial_transcript", text });
        });
        return;
      }

      commits++;
      if (reply === "silence") return;
      if (reply === "close") return socket.close();
      if (reply === "throttle") {
        send({ message_type: "commit_throttled", error: "Commit throttled (simulated)" });
        return socket.close();
      }
      // Only words whose audio fully arrived make it into the committed text.
      const text = textBetween(segmentStartMs, receivedMs);
      segmentStartMs = receivedMs;
      lastPartial = "";
      later(timing.commitDelayMs, () => send({ message_type: "committed_transcript", text }));
    });
  });

  return {
    commits: () => commits,
    query: () => query,
    stop: () => server.stop(),
  };
}
