import type { AudioSource } from "../src/session.js";

// SIMULATION. 16 kHz mono PCM16 is 32 bytes per millisecond.
export const BYTES_PER_MS = 32;
const CHUNK_MS = 100;

/**
 * Stands in for a microphone: emits silent PCM16 every 100 ms on the (fake)
 * clock. The simulated server maps byte position onto the scripted word
 * timeline, so the samples themselves do not matter.
 */
export class SimulatedMic implements AudioSource {
  private onChunk: ((audioBase64: string) => void) | undefined;
  private interval: ReturnType<typeof setInterval> | undefined;
  private lastEmitAt = 0;

  start(onChunk: (audioBase64: string) => void): void {
    this.onChunk = onChunk;
    this.lastEmitAt = Date.now();
    this.interval = setInterval(() => this.emit(), CHUNK_MS);
  }

  stop(): void {
    if (!this.onChunk) return;
    clearInterval(this.interval);
    this.emit(); // whatever was captured since the last full chunk
    this.onChunk = undefined;
  }

  private emit(): void {
    const now = Date.now();
    const ms = now - this.lastEmitAt;
    this.lastEmitAt = now;
    if (ms > 0) this.onChunk?.(Buffer.alloc(ms * BYTES_PER_MS).toString("base64"));
  }
}
