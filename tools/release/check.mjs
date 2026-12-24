// Exercise the actual plugin pipeline and publisher without tags or registry writes.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pipeline, preparePackage, verifyRunner } from "./index.mjs";

const directory = mkdtempSync(join(tmpdir(), "extractor-test-"));
try {
  const runner = {
    GITHUB_ACTIONS: "true",
    GITHUB_REPOSITORY: "sc10ntech/site-metadata-extractor",
    GITHUB_REF: "refs/heads/main",
    GITHUB_EVENT_NAME: "push",
    GITHUB_TOKEN: "fixture",
    ACTIONS_ID_TOKEN_REQUEST_URL: "https://example.invalid/",
    ACTIONS_ID_TOKEN_REQUEST_TOKEN: "fixture",
  };
  verifyRunner(runner);
  verifyRunner({ ...runner, GITHUB_EVENT_NAME: "repository_dispatch" });
  for (const invalid of [
    { GITHUB_REF: "refs/heads/other" },
    { GITHUB_EVENT_NAME: "pull_request" },
    { GITHUB_REPOSITORY: "other/fork" },
    { ACTIONS_ID_TOKEN_REQUEST_TOKEN: "" },
  ]) {
    assert.throws(() => verifyRunner({ ...runner, ...invalid }));
  }
  const { context, plugins } = await pipeline(directory);
  assert.deepEqual(context.options.branches, ["main"]);
  const commits = [
    { hash: "1234567890abcdef", message: "fix: repair extraction" },
  ];
  assert.equal(await plugins.analyzeCommits({ ...context, commits }), "patch");
  for (const [message, expected] of [
    ["feat: add a field", "minor"],
    ["fix: change output\n\nBREAKING CHANGE: change field type", "major"],
    ["chore: refresh tools", undefined],
    ["fix: skipped [skip release]", undefined],
  ]) {
    assert.equal(
      await plugins.analyzeCommits({ ...context, commits: [{ message }] }),
      expected,
    );
  }
  const gitHead = execFileSync("git", ["rev-parse", "HEAD"], {
    encoding: "utf8",
  }).trim();
  const nextRelease = { version: "1.2.3", gitTag: "v1.2.3", gitHead };
  const notes = await plugins.generateNotes({
    ...context,
    commits,
    nextRelease,
    lastRelease: { version: "1.2.2", gitTag: "v1.2.2" },
  });
  assert.match(notes, /repair extraction/);
  const original = readFileSync("package.json");
  const [, archive] = preparePackage(process.cwd(), directory, nextRelease);
  assert.deepEqual(readFileSync("package.json"), original);
  const manifest = JSON.parse(
    execFileSync("tar", ["-xOzf", archive, "package/package.json"]),
  );
  assert.equal(manifest.version, nextRelease.version);
  assert.equal(manifest.gitHead, gitHead);
  execFileSync("npm", ["run", "test:consumer", "--", archive], {
    stdio: "inherit",
  });
} finally {
  rmSync(directory, { recursive: true, force: true });
}
