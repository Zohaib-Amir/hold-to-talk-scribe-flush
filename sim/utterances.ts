// SAMPLE DATA. Scripted word timelines, not recordings or measurements.
// Times are milliseconds of audio from the moment the key is pressed.

export interface TimedWord {
  text: string;
  startMs: number;
  endMs: number;
}

export interface Utterance {
  label: string;
  words: TimedWord[];
  releaseAtMs: number;
}

/**
 * Speech starts 300 ms after the press. Each word lasts 120 ms plus 45 ms per
 * letter, with 90 ms between words. The key is released `releaseOffsetMs` after
 * the last word ends (negative: released while the last word is still spoken).
 */
export function speak(sentence: string, releaseOffsetMs: number): Utterance {
  const words: TimedWord[] = [];
  let at = 300;
  for (const text of sentence.split(" ")) {
    const endMs = at + 120 + 45 * text.length;
    words.push({ text, startMs: at, endMs });
    at = endMs + 90;
  }
  const lastEnd = words[words.length - 1].endMs;
  const sign = releaseOffsetMs < 0 ? "-" : "+";
  return {
    label: `release ${sign}${Math.abs(releaseOffsetMs)} ms`,
    words,
    releaseAtMs: lastEnd + releaseOffsetMs,
  };
}

export const UTTERANCES: Utterance[] = [
  speak("send the draft to maya before friday", 120),
  speak("move the call to three thirty", 0),
  speak("add milk eggs and coffee to the list", -80),
];

export const fullText = (utterance: Utterance): string =>
  utterance.words.map(word => word.text).join(" ");
