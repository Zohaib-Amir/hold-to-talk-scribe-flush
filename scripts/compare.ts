// Runs every sample utterance through DictationSession under three release
// policies against the simulated Scribe server, on a fake clock.
import { install } from "@sinonjs/fake-timers";
import {
  CLOSE_ON_RELEASE,
  COMMIT_THEN_WAIT,
  TAIL_COMMIT_WAIT,
  type ReleasePolicy,
} from "../src/session.js";
import { countWords, runRelease } from "../sim/run.js";
import { SIM_TIMING } from "../sim/scribe-server.js";
import { UTTERANCES, fullText } from "../sim/utterances.js";

const POLICIES: [string, ReleasePolicy][] = [
  ["close on release", CLOSE_ON_RELEASE],
  ["commit, then wait (1.5 s timeout)", COMMIT_THEN_WAIT],
  ["250 ms tail + commit + wait (1.5 s timeout)", TAIL_COMMIT_WAIT],
];

const clock = install({
  now: 0,
  toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"],
});
const rows: string[][] = [];
const totals: string[][] = [];
try {
  for (const [name, policy] of POLICIES) {
    let delivered = 0;
    let spoken = 0;
    let slowest = 0;
    for (const utterance of UTTERANCES) {
      const { result } = await runRelease({ utterance, policy, advance: ms => clock.tickAsync(ms) });
      const all = fullText(utterance).split(" ");
      const got = countWords(result.text);
      delivered += got;
      spoken += all.length;
      slowest = Math.max(slowest, result.releaseToInsertMs);
      rows.push([
        name,
        utterance.label,
        `${got}/${all.length}`,
        String(result.releaseToInsertMs),
        all.slice(got).join(" ") || "-",
      ]);
    }
    totals.push([name, `${delivered}/${spoken}`, String(slowest)]);
  }
} finally {
  clock.uninstall();
}

function table(header: string[], body: string[][]): string {
  const widths = header.map((h, i) => Math.max(h.length, ...body.map(row => row[i].length)));
  const line = (cells: string[]) => `| ${cells.map((c, i) => c.padEnd(widths[i])).join(" | ")} |`;
  return [line(header), line(widths.map(w => "-".repeat(w))), ...body.map(line)].join("\n");
}

console.log("SIMULATED: mock-socket server, scripted word timelines and invented delays.");
console.log(`Delays (ms): ${JSON.stringify(SIM_TIMING)}. Not Scribe timings.\n`);
console.log(table(["policy", "sample", "words delivered", "release-to-insert ms", "missing"], rows));
console.log();
console.log(table(["policy", "words delivered", "slowest release-to-insert ms"], totals));
