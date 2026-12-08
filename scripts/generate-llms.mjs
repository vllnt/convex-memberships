import console from "node:console";
import { existsSync, readFileSync } from "node:fs";

// llms.txt is curated by hand. This validates its links without generating anything:
// a relative link must resolve, and a file that ships in the npm tarball must be linked
// with a relative path, so the link matches the installed version, never as a GitHub `main` URL.
const REPO_BLOB = "https://github.com/vllnt/convex-memberships/blob/main/";
/** @type {{ files: string[] }} */
const metadata = JSON.parse(readFileSync("package.json", "utf8"));
// A "files" entry matches itself, anything below it, and `*` within one path segment.
const shipped = [
  "package.json",
  "README.md",
  "LICENSE",
  ...metadata.files.filter((file) => !file.startsWith("!")),
].map(
  (entry) =>
    new RegExp(
      `^${entry.replaceAll(/[.+?^${}()|[\]\\]/g, "\\$&").replaceAll("*", "[^/]*")}(/|$)`,
    ),
);
/** @param {string} path */
const isShipped = (path) => shipped.some((entry) => entry.test(path));

const index = readFileSync("llms.txt", "utf8");
[...index.matchAll(/\]\(([^)]+)\)/g)].forEach(([, target = ""]) => {
  const [path = ""] = target.startsWith(REPO_BLOB)
    ? target.slice(REPO_BLOB.length).split("#")
    : target.split("#");
  if (target.startsWith(REPO_BLOB)) {
    if (isShipped(path))
      throw new Error(`llms.txt links ${path} on main; link ./${path} instead`);
    return;
  }
  if (/^(?:https?:\/\/|#)/.test(target)) return;
  if (!existsSync(path)) throw new Error(`Missing llms.txt target: ${path}`);
});
console.info("Validated curated llms.txt");
