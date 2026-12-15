import { useEffect, useRef, useState } from "react";
import {
  DictationSession,
  type DictationResult,
  type SessionOptions,
  type SessionState,
} from "./session.js";

export interface HoldToDictateOptions {
  /** KeyboardEvent.code of the hold key, for example "F8" or "AltRight". */
  code: string;
  /** Options for the session started by each press. Called once per press. */
  sessionOptions: () => Omit<SessionOptions, "onStateChange" | "onPartial">;
  /** Called once per press with the final text, in press order. */
  onResult: (result: DictationResult) => void;
}

export interface HoldToDictate {
  /** State of the most recent press. */
  state: SessionState;
  /** Latest partial transcript of the most recent press, for live display. */
  partial: string;
}

export function useHoldToDictate({ code, sessionOptions, onResult }: HoldToDictateOptions): HoldToDictate {
  const [state, setState] = useState<SessionState>("idle");
  const [partial, setPartial] = useState("");
  const latest = useRef({ sessionOptions, onResult });
  useEffect(() => {
    latest.current = { sessionOptions, onResult };
  });

  useEffect(() => {
    let held: DictationSession | null = null;
    let newest: DictationSession | null = null;
    let delivered = Promise.resolve();

    const press = (event: KeyboardEvent) => {
      if (event.code !== code) return;
      event.preventDefault();
      // Holding a key makes the OS send keydown again and again (event.repeat).
      if (event.repeat || held) return;
      // Only the most recent press drives the returned state.
      const current: DictationSession = new DictationSession({
        ...latest.current.sessionOptions(),
        onStateChange: next => {
          if (newest === current) setState(next);
        },
        onPartial: text => {
          if (newest === current) setPartial(text);
        },
      });
      held = newest = current;
      setPartial("");
      void current.start();
      // A press can start while the previous one is still flushing; insert in press order.
      delivered = delivered
        .then(() => current.result)
        .then(result => latest.current.onResult(result));
    };

    const release = () => {
      held?.release();
      held = null;
    };
    const keyUp = (event: KeyboardEvent) => {
      if (event.code === code) release();
    };

    // If focus moves to another window while the key is down, the keyup goes
    // there and never reaches us. Treat losing focus as the release.
    window.addEventListener("keydown", press);
    window.addEventListener("keyup", keyUp);
    window.addEventListener("blur", release);
    return () => {
      window.removeEventListener("keydown", press);
      window.removeEventListener("keyup", keyUp);
      window.removeEventListener("blur", release);
      release();
    };
  }, [code]);

  return { state, partial };
}
