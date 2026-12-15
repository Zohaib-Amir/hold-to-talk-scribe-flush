export {
  DictationSession,
  CLOSE_ON_RELEASE,
  COMMIT_THEN_WAIT,
  TAIL_COMMIT_WAIT,
  type AudioSource,
  type DictationResult,
  type EndReason,
  type ReleasePolicy,
  type SessionOptions,
  type SessionState,
} from "./session.js";
export { useHoldToDictate, type HoldToDictateOptions, type HoldToDictate } from "./useHoldToDictate.js";
