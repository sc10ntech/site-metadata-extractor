// Install outside the checkout so hoisted development dependencies cannot mask
// missing parser files, declarations or accidental consumer dependencies.
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const { mkdtempSync, writeFileSync, rmSync, readFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { overrides } = require("../package.json");
const dir = mkdtempSync(join(tmpdir(), "extractor-consumer-"));

function npm(args, cwd) {
  return execFileSync(process.execPath, [process.env.npm_execpath, ...args], {
    cwd,
    encoding: "utf8",
  });
}

try {
  const archive =
    process.argv[2] ??
    join(
      dir,
      JSON.parse(
        npm(["pack", "--pack-destination", dir, "--json"], process.cwd()),
      )[0].filename,
    );
  writeFileSync(join(dir, "package.json"), '{"private":true}');
  npm(["install", "--ignore-scripts", "--no-audit", "--no-fund", archive], dir);
  const root = join(dir, "node_modules/site-metadata-extractor");
  const notices = readFileSync(
    join(root, "parser/THIRD-PARTY.txt"),
    "utf8",
  ).split("\n");
  for (const [name, version] of Object.entries(overrides.cheerio)) {
    assert.deepEqual(
      notices.filter((line) => line.startsWith(name + "@")),
      [name + "@" + version],
    );
  }

  const { extractFromHtml, getParsedDoc } = require(root);
  const html =
    '<html><head><title>Tea &amp; cake</title></head><body><p class="menu">Lunch</p></body></html>';
  assert.equal(extractFromHtml(html).title, "Tea & cake");
  assert.equal(getParsedDoc(html)("body > p.menu:first-child").text(), "Lunch");

  writeFileSync(
    join(dir, "consumer.ts"),
    `
    import { getParsedDoc, extractFromHtml } from "site-metadata-extractor";
    const text: string = getParsedDoc("<p>Tea</p>")("p").text();
    const title: string = extractFromHtml(text).title;
  `,
  );
  execFileSync(
    process.execPath,
    [
      require.resolve("typescript/bin/tsc"),
      "--strict",
      "--noEmit",
      "--target",
      "es2020",
      "--module",
      "commonjs",
      "--typeRoots",
      join(process.cwd(), "node_modules/@types"),
      "--types",
      "node",
      "consumer.ts",
    ],
    { cwd: dir, stdio: "inherit" },
  );
  console.log("Packed consumer passed on " + process.version);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
