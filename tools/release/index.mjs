import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import release, {
  getLogger,
  resolveConfig,
  resolveEnvCi,
} from "@semantic-release/core";

const name = "site-metadata-extractor";
const repository = "sc10ntech/" + name;
// Use the locked native executable. With lifecycle scripts disabled, the
// generic pnpm launcher can fall back to downloading a binary at runtime.
const pnpm = join(
  import.meta.dirname,
  "node_modules/@pnpm",
  `exe.${process.platform}-${process.arch}`,
  "pnpm",
);

export function verifyRunner(env) {
  if (
    env.GITHUB_ACTIONS !== "true" ||
    env.GITHUB_REPOSITORY !== repository ||
    env.GITHUB_REF !== "refs/heads/main" ||
    !["push", "repository_dispatch"].includes(env.GITHUB_EVENT_NAME) ||
    !env.GITHUB_TOKEN ||
    !env.ACTIONS_ID_TOKEN_REQUEST_URL ||
    !env.ACTIONS_ID_TOKEN_REQUEST_TOKEN
  ) {
    throw new Error(
      "Publishing requires the main release workflow and trusted publishing credentials.",
    );
  }
}

// Semantic Release prepares before tagging. Pack the selected version, restore
// the checkout and verify the same tarball that the publish step will use.
export function preparePackage(cwd, directory, nextRelease) {
  const file = join(cwd, "package.json");
  const original = readFileSync(file);
  const pkg = JSON.parse(original);
  if (
    pkg.name !== name ||
    pkg.private ||
    pkg.publishConfig?.registry ||
    nextRelease.channel
  ) {
    throw new Error(
      "Expected a public Extractor release on the default channel.",
    );
  }
  const tarball = join(directory, name + "-" + nextRelease.version + ".tgz");
  try {
    writeFileSync(
      file,
      JSON.stringify(
        {
          ...pkg,
          version: nextRelease.version,
          gitHead: nextRelease.gitHead,
        },
        null,
        2,
      ) + "\n",
    );
    execFileSync(pnpm, ["pack", "--out", tarball], { cwd });
  } finally {
    writeFileSync(file, original);
  }
  const args = [
    "publish",
    tarball,
    "--registry",
    "https://registry.npmjs.org/",
    "--ignore-scripts",
    "--access",
    "public",
    "--tag",
    "latest",
  ];
  const result = JSON.parse(
    execFileSync(pnpm, [...args, "--dry-run", "--json"], { cwd: directory }),
  );
  if (result.name !== name || result.version !== nextRelease.version) {
    throw new Error("The packed name or version did not match the release.");
  }
  return args;
}

export async function pipeline(directory) {
  const { stdout, stderr, env } = process;
  const cwd = process.cwd();
  const context = {
    cwd,
    env,
    stdout,
    stderr,
    envCi: resolveEnvCi({ cwd, env }),
    logger: getLogger({ stdout, stderr }),
  };
  let args;
  const publisher = {
    prepare(_, { nextRelease }) {
      args = preparePackage(cwd, directory, nextRelease);
    },
    publish(_, { nextRelease }) {
      verifyRunner(env);
      execFileSync(pnpm, [...args, "--provenance"], {
        cwd: directory,
        stdio: "inherit",
      });
      return {
        name: "npm package",
        url:
          "https://www.npmjs.com/package/" + name + "/v/" + nextRelease.version,
      };
    },
  };
  const { options, plugins } = await resolveConfig(
    context,
    {
      repositoryUrl: "https://github.com/" + repository + ".git",
      branches: ["main"],
      plugins: [
        "@semantic-release/commit-analyzer",
        "@semantic-release/release-notes-generator",
        publisher,
        "@semantic-release/github",
      ],
    },
    { buildPlugins: true },
  );
  return { context: { ...context, options }, plugins };
}

if (import.meta.main) {
  verifyRunner(process.env);
  const directory = mkdtempSync(join(tmpdir(), "extractor-release-"));
  try {
    await release(await pipeline(directory));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}
