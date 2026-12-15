import {
  AudioFormat,
  CommitStrategy,
  RealtimeEvents,
  Scribe,
  type RealtimeConnection,
} from "@elevenlabs/client";

/**
 * idle -> connecting -> recording -> tail -> flushing -> done
 *
 * connecting: microphone is on, audio is held until session_started
 * recording:  audio streams to Scribe
 * tail:       key released, microphone stays on for policy.tailMs
 * flushing:   microphone off, one commit sent, waiting for committed_transcript
 * done:       result resolved, socket closed (any state can jump here on error or close)
 */
export type SessionState =
  | "idle"
  | "connecting"
  | "recording"
  | "tail"
  | "flushing"
  | "done";

export interface ReleasePolicy {
  /** Keep sending microphone audio for this long after the key is released. */
  tailMs: number;
  /** Send one commit and wait for committed_transcript. false closes right away, like useScribe's disconnect(). */
  commit: boolean;
  /** Stop waiting for committed_transcript after this long and fall back to the last partial. */
  timeoutMs: number;
}

export const CLOSE_ON_RELEASE: ReleasePolicy = { tailMs: 0, commit: false, timeoutMs: 0 };
export const COMMIT_THEN_WAIT: ReleasePolicy = { tailMs: 0, commit: true, timeoutMs: 1500 };
export const TAIL_COMMIT_WAIT: ReleasePolicy = { tailMs: 250, commit: true, timeoutMs: 1500 };

/** Captures 16 kHz mono PCM16 and hands it over base64-encoded. */
export interface AudioSource {
  start(onChunk: (audioBase64: string) => void): void;
  /** Stop capturing. Samples captured since the last chunk are delivered before this returns. */
  stop(): void;
}

export type EndReason =
  | "committed" // committed_transcript arrived after our commit
  | "released" // policy.commit is false: closed on release, last partial kept
  | "timeout"
  | "error"
  | "close";

export interface DictationResult {
  text: string;
  reason: EndReason;
  /** True when the text ends with a partial transcript the server never committed. */
  usedPartial: boolean;
  error?: string;
  /** Time from release() to this result. 0 if the session ended before release. */
  releaseToInsertMs: number;
}

export interface SessionOptions {
  /** Single-use Scribe token, fetched by your own backend. */
  getToken: () => Promise<string>;
  audio: AudioSource;
  policy?: ReleasePolicy;
  modelId?: string;
  baseUri?: string;
  onStateChange?: (state: SessionState) => void;
  onPartial?: (text: string) => void;
}

/** One press of the dictation key: connect, stream, release, flush, resolve `result` exactly once. */
export class DictationSession {
  state: SessionState = "idle";
  readonly result: Promise<DictationResult>;

  private readonly policy: ReleasePolicy;
  private resolveResult!: (result: DictationResult) => void;
  private connection: RealtimeConnection | null = null;
  private sessionStarted = false;
  private commitSent = false;
  private pending: string[] = [];
  private committed: string[] = [];
  private partial = "";
  private releasedAt = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly options: SessionOptions) {
    this.policy = options.policy ?? TAIL_COMMIT_WAIT;
    this.result = new Promise(resolve => (this.resolveResult = resolve));
  }

  async start(): Promise<void> {
    if (this.state !== "idle") return;
    this.setState("connecting");
    // Capture from the press, not from session_started, so the first word is kept.
    this.options.audio.start(chunk => this.onAudio(chunk));

    try {
      const token = await this.options.getToken();
      // release() or the timeout may have ended the session while the token was on its way.
      if (!this.done) this.connect(token);
    } catch (error) {
      this.finish("error", error instanceof Error ? error.message : String(error));
    }
  }

  private connect(token: string): void {
    const connection = Scribe.connect({
      token,
      modelId: this.options.modelId ?? "scribe_v2_realtime",
      baseUri: this.options.baseUri,
      audioFormat: AudioFormat.PCM_16000,
      sampleRate: 16000,
      // Manual is also the server default; sent explicitly so nothing depends on it.
      commitStrategy: CommitStrategy.MANUAL,
    });
    this.connection = connection;
    connection.on(RealtimeEvents.SESSION_STARTED, () => this.onSessionStarted());
    connection.on(RealtimeEvents.PARTIAL_TRANSCRIPT, message => {
      this.partial = message.text;
      this.options.onPartial?.(message.text);
    });
    connection.on(RealtimeEvents.COMMITTED_TRANSCRIPT, message =>
      this.onCommitted(message.text)
    );
    // Every server error (commit_throttled included) also fires ERROR, and the
    // docs say the socket closes after one, so both end the session.
    connection.on(RealtimeEvents.ERROR, message => this.finish("error", message.error));
    connection.on(RealtimeEvents.CLOSE, () => this.finish("close"));
  }

  /** Key released (or window lost focus). Safe to call in any state, any number of times. */
  release(): void {
    if (this.state !== "connecting" && this.state !== "recording") return;
    this.releasedAt = Date.now();
    if (!this.policy.commit) return this.finish("released");
    this.setState("tail");
    if (this.policy.tailMs > 0) {
      this.timer = setTimeout(() => this.flush(), this.policy.tailMs);
    } else {
      this.flush();
    }
  }

  private flush(): void {
    this.setState("flushing");
    this.options.audio.stop(); // sends the last few samples before the commit
    if (this.done) return; // sending them failed
    this.timer = setTimeout(() => this.finish("timeout"), this.policy.timeoutMs);
    // Released before session_started: onSessionStarted sends the commit.
    if (this.sessionStarted) this.sendCommit();
  }

  private get done(): boolean {
    return this.state === "done";
  }

  private onSessionStarted(): void {
    if (this.done) return;
    this.sessionStarted = true;
    for (const chunk of this.pending.splice(0)) this.send(chunk);
    if (this.state === "connecting") this.setState("recording");
    if (this.state === "flushing") this.sendCommit();
  }

  private onAudio(chunk: string): void {
    if (this.done) return;
    if (this.sessionStarted) this.send(chunk);
    else this.pending.push(chunk);
  }

  private onCommitted(text: string): void {
    if (text) this.committed.push(text);
    this.partial = "";
    if (this.commitSent) this.finish("committed");
  }

  private send(chunk: string): void {
    this.guard(() => this.connection?.send({ audioBase64: chunk }));
  }

  private sendCommit(): void {
    this.commitSent = true;
    this.guard(() => this.connection?.commit());
  }

  /** send() and commit() throw once the socket is closing; treat that as an error, not a crash. */
  private guard(action: () => void): void {
    try {
      action();
    } catch (error) {
      this.finish("error", error instanceof Error ? error.message : String(error));
    }
  }

  private finish(reason: EndReason, error?: string): void {
    if (this.done) return;
    clearTimeout(this.timer);
    const usedPartial = this.partial !== "";
    const text = [...this.committed, this.partial].filter(Boolean).join(" ");
    this.setState("done");
    this.options.audio.stop();
    this.connection?.close();
    this.resolveResult({
      text,
      reason,
      usedPartial,
      error,
      releaseToInsertMs: this.releasedAt ? Date.now() - this.releasedAt : 0,
    });
  }

  private setState(state: SessionState): void {
    this.state = state;
    this.options.onStateChange?.(state);
  }
}
