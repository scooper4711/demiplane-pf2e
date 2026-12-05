#!/usr/bin/env node
/**
 * Builds the module and installs it on a remote Foundry server over SSH, for
 * testing on a machine other than this one. `npm run dev` stays the local loop.
 *
 * The installed build is labeled `unreleased-<commit>` (plus `-dirty` when the
 * working tree has uncommitted changes), a version no release tag can have, so
 * it can't be mistaken for released code. Its manifest and download URLs are
 * blank, so Foundry never offers to "update" it to a release.
 *
 * Configuration comes from `.env` (gitignored), so no server details are
 * committed:
 *   DEPLOY_SSH_HOST     ssh host (a ~/.ssh/config alias works)
 *   DEPLOY_MODULES_DIR  absolute path of the server's Data/modules folder
 *   DEPLOY_CONTAINER    optional: docker container to restart afterwards, so
 *                       Foundry reads the new manifest
 *   DEPLOY_DOCKER       optional: docker binary on the server (default docker)
 *
 * Usage: npm run deploy:server
 */
import { execFileSync } from "child_process";
import { cpSync, existsSync, lstatSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "fs";
import { join, resolve } from "path";
import { config } from "dotenv";

config();

const ROOT = resolve(new URL("..", import.meta.url).pathname);
const MODULE_ID = "demiplane-pf2e";
/** What a release ships (keep in step with release.yml's module.zip). */
const PACKAGE_FILES = ["module.css", "dist", "templates", "assets", "README.md"];
const STAGE = join(ROOT, "tmp", "deploy-server", MODULE_ID);

function fail(message) {
  console.error(`deploy-server: ${message}`);
  process.exit(1);
}

function run(command, args, options = {}) {
  return execFileSync(command, args, { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"], ...options });
}

function requireEnv(name) {
  const value = process.env[name]?.trim();
  if (!value) fail(`${name} is not set (add it to .env; see .env.example)`);
  return value;
}

/** `unreleased-<short sha>`, with `-dirty` when tracked files have uncommitted changes. */
function unreleasedVersion() {
  const sha = run("git", ["rev-parse", "--short", "HEAD"]).trim();
  const dirty = run("git", ["status", "--porcelain", "--untracked-files=no"]).trim() !== "";
  return `unreleased-${sha}${dirty ? "-dirty" : ""}`;
}

function warnIfApiLinked() {
  const api = join(ROOT, "node_modules", "@scooper4711", "demiplane-api");
  if (existsSync(api) && lstatSync(api).isSymbolicLink()) {
    console.log("deploy-server: note: demiplane-api is linked, so this build bundles the local API checkout.");
  }
}

function stage(version) {
  rmSync(STAGE, { recursive: true, force: true });
  mkdirSync(STAGE, { recursive: true });
  for (const file of PACKAGE_FILES) {
    if (existsSync(join(ROOT, file))) cpSync(join(ROOT, file), join(STAGE, file), { recursive: true });
  }
  const manifest = JSON.parse(readFileSync(join(ROOT, "module.json"), "utf8"));
  Object.assign(manifest, {
    version,
    url: "https://github.com/scooper4711/demiplane-pf2e",
    manifest: "",
    download: "",
  });
  writeFileSync(join(STAGE, "module.json"), `${JSON.stringify(manifest, null, 2)}\n`);
}

function upload(host, modulesDir) {
  const target = `${host}:${modulesDir.replace(/\/$/, "")}/${MODULE_ID}/`;
  run("rsync", ["-rtz", "--delete", "--chmod=Du=rwx,Dgo=rx,Fu=rw,Fgo=r", "-e", "ssh", `${STAGE}/`, target], {
    stdio: "inherit",
  });
}

function restart(host, container) {
  const docker = process.env.DEPLOY_DOCKER?.trim() || "docker";
  run("ssh", [host, `${docker} restart ${container}`], { stdio: "inherit" });
}

const host = requireEnv("DEPLOY_SSH_HOST");
const modulesDir = requireEnv("DEPLOY_MODULES_DIR");
const container = process.env.DEPLOY_CONTAINER?.trim();

warnIfApiLinked();
run("npm", ["run", "build"], { stdio: "inherit" });
const version = unreleasedVersion();
stage(version);
upload(host, modulesDir);
if (container) restart(host, container);
rmSync(join(ROOT, "tmp", "deploy-server"), { recursive: true, force: true });
console.log(
  `deploy-server: installed ${MODULE_ID} ${version} on ${host}${container ? ` and restarted ${container}` : ""}.`
);
