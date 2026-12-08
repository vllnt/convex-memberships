import console from "node:console";
import { readFileSync } from "node:fs";
import process from "node:process";

// Every publish job in publish.yml must run `pnpm test:package` after
// `pnpm build` and before `npm publish`, so no tarball ships unchecked.
// Line-based on purpose: jobs are two-space keys under `jobs:`.

const file = process.argv[2] ?? ".github/workflows/publish.yml";
const lines = readFileSync(file, "utf8").split("\n");

/** @type {Map<string, string[]>} */
const jobs = new Map();
let inJobs = false;
let current = "";
lines.forEach((line) => {
  if (/^\S/.test(line)) {
    inJobs = line.startsWith("jobs:");
    current = "";
    return;
  }
  const job = inJobs ? /^ {2}([\w-]+):\s*$/.exec(line) : undefined;
  if (job?.[1] !== undefined) {
    current = job[1];
    jobs.set(current, []);
  } else if (current) {
    jobs.get(current)?.push(line);
  }
});

/** @type {string[]} */
const failures = [];
let publishJobs = 0;
jobs.forEach((body, name) => {
  /** @param {RegExp} pattern @returns {number} the first matching line, or -1 */
  const at = (pattern) => body.findIndex((line) => pattern.test(line));
  const publish = at(/\bnpm publish\b/);
  if (publish === -1) return;
  publishJobs++;
  const build = at(/^\s*- run: pnpm build\s*$/);
  const testPackage = at(/^\s*- run: pnpm test:package\s*$/);
  if (
    build === -1 ||
    testPackage === -1 ||
    !(build < testPackage && testPackage < publish)
  ) {
    failures.push(
      `${file}: job "${name}" publishes without "- run: pnpm test:package" between "- run: pnpm build" and "npm publish" (add it right after "pnpm build")`,
    );
  }
});
if (publishJobs === 0) failures.push(`${file}: no job runs "npm publish"`);

if (failures.length > 0) {
  failures.forEach((failure) => {
    console.error(`FAIL ${failure}`);
  });
  process.exitCode = 1;
} else {
  console.info(
    `OK    publish workflow: ${publishJobs} publish job(s) run pnpm test:package before npm publish`,
  );
}
