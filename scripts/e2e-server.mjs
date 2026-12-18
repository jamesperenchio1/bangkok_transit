// Serves the built site for the e2e suite.
//
// `wrangler dev` runs `build.command` from wrangler.jsonc, so the plain
// `npx wrangler dev --port 8788` rebuilds the whole static export on every
// start. That is right for one run locally, but CI builds `out/` once and
// shares it with every shard, and there is no point paying for the same build
// three more times (or a fifth time in the perf job). With E2E_PREBUILT=1 we
// hand wrangler a copy of the config with the build block removed; the temp
// file has to live inside the repo so `assets.directory: "./out"` still
// resolves. Everything else - paths, headers from public/_headers - is
// unchanged, so the suite still exercises the production configuration.
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const port = process.argv[2] ?? "8788";
const CONFIG_DIR = ".wrangler";
const TEMP_CONFIG = `${CONFIG_DIR}/e2e-server.json`;

/** Wrangler's config is JSONC: strip comments and trailing commas. */
function stripJsonc(text) {
  let out = "";
  let inString = false;
  let escaped = false;
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (inString) {
      out += char;
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') {
      inString = true;
      out += char;
      continue;
    }
    if (char === "/" && text[i + 1] === "/") {
      while (i < text.length && text[i] !== "\n") i += 1;
      out += "\n";
      continue;
    }
    if (char === "/" && text[i + 1] === "*") {
      i += 2;
      while (i < text.length && !(text[i] === "*" && text[i + 1] === "/")) i += 1;
      i += 1;
      continue;
    }
    out += char;
  }
  return out.replace(/,(\s*[}\]])/g, "$1");
}

const config = JSON.parse(stripJsonc(readFileSync("wrangler.jsonc", "utf8")));
delete config.$schema;
if (process.env.E2E_PREBUILT === "1") delete config.build;
// The temp file sits in .wrangler/, so a relative assets dir would resolve
// against that folder instead of the repo root.
config.assets.directory = resolve(config.assets.directory);
// Same for the paid-API Worker's entry (`main`): left relative it would be
// looked up in .wrangler/ and wrangler would refuse to start.
if (config.main) config.main = resolve(config.main);

mkdirSync(CONFIG_DIR, { recursive: true });
writeFileSync(TEMP_CONFIG, `${JSON.stringify(config, null, 2)}\n`);

const result = spawnSync("npx", ["wrangler", "dev", "--config", TEMP_CONFIG, "--port", port], {
  stdio: "inherit",
});
process.exit(result.status ?? 1);
