import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { build } from "esbuild";
import { rollup } from "rollup";
import { dts } from "rollup-plugin-dts";
import ts from "typescript";

const require = createRequire(import.meta.url);
const input = "scripts/parser-entry.ts";

// Cheerio's selector engine still expects the predicates removed by domutils 4.
// Re-export them only inside the bundle, without modifying installed packages.
const adapter = {
  name: "domutils-compat",
  setup(build) {
    build.onResolve({ filter: /^domutils$/ }, () => ({
      path: "domutils",
      namespace: "adapter",
    }));
    build.onLoad({ filter: /.*/, namespace: "adapter" }, () => ({
      contents: `export * from ${JSON.stringify(require.resolve("domutils"))};
        export { isTag, isCDATA, isText, isComment, isDocument, hasChildren } from "domhandler";`,
      resolveDir: process.cwd(),
    }));
  },
};

// Cheerio's browser entry keeps both parsers and omits the network clients.
const { metafile } = await build({
  entryPoints: [input],
  outfile: "parser/index.js",
  platform: "node",
  conditions: ["browser"],
  bundle: true,
  format: "cjs",
  metafile: true,
  plugins: [adapter],
});

// Keep the upstream notices and exact versions with the shipped code.
const packages = new Set();
for (const file of Object.keys(metafile.inputs)) {
  const root = file.match(/^.*node_modules\/(?:@[^/]+\/)?[^/]+/)?.[0];
  if (root) packages.add(root);
}
// A consumer audit cannot see bundled code. Check the actual input paths
// against the full lock, including development dependencies.
if (process.argv.includes("--audit")) {
  const audit = spawnSync(
    process.execPath,
    [process.env.npm_execpath, "audit", "--include=dev", "--json"],
    {
      encoding: "utf8",
      maxBuffer: 16 * 1024 * 1024,
    },
  );
  if (audit.error) throw audit.error;
  const report = JSON.parse(audit.stdout);
  if (
    ![0, 1].includes(audit.status) ||
    !report.vulnerabilities ||
    report.error
  ) {
    throw new Error("The registry could not audit the parser dependencies");
  }
  const affected = Object.values(report.vulnerabilities)
    .flatMap((finding) => finding.nodes)
    .filter((path) => packages.has(path));
  if (affected.length)
    throw new Error("Affected parser dependencies " + affected.join(", "));
  console.log(
    "Checked " + packages.size + " parser dependencies against the npm audit.",
  );
}
const notices = [...packages].sort().map((root) => {
  const { name, version } = JSON.parse(
    readFileSync(root + "/package.json", "utf8"),
  );
  // boolbase 1.0.0 omits the license file included in its upstream repository.
  const license =
    name === "boolbase" ? "scripts/boolbase-LICENSE" : root + "/LICENSE";
  return (
    name + "@" + version + "\n" + readFileSync(license, "utf8").trim() + "\n"
  );
});
writeFileSync("parser/THIRD-PARTY.txt", [...new Set(notices)].join("\n"));

// Public document helpers return Cheerio types. Ship those types too so a
// TypeScript consumer never needs to install an unpatched copy of Cheerio.
const bundle = await rollup({
  input,
  external: ["domhandler", "node:stream", "stream", "node:buffer", "buffer"],
  plugins: [
    dts({
      respectExternal: true,
      compilerOptions: {
        moduleResolution: ts.ModuleResolutionKind.Bundler,
        module: ts.ModuleKind.ESNext,
        customConditions: ["browser"],
      },
    }),
  ],
});
await bundle.write({ file: "parser/index.d.ts", format: "es" });
await bundle.close();
