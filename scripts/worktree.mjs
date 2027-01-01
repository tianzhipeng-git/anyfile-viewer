import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, symlinkSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

const USAGE = `Usage:
  node scripts/worktree.mjs new <topic>
  node scripts/worktree.mjs land [--no-push]

Commands:
  new <topic>      Fetch origin, create /tmp/anyfile-worktree-<topic> on
                   agent/<YYYY-MM-DD>-<topic> from origin/dev, install deps,
                   link/prepare public/vendor, and run generate:agent.
  land [--no-push] From inside a linked worktree: verify clean tree, rebase on
                   origin/dev, fast-forward main worktree dev, push origin/dev
                   (unless --no-push), and remove worktree + branch.
`;

function run(cmd, args, options = {}) {
  return execFileSync(cmd, args, {
    encoding: "utf8",
    stdio: options.capture ? ["ignore", "pipe", "pipe"] : "inherit",
    cwd: options.cwd,
  });
}

function git(args, options = {}) {
  return run("git", args, options);
}

function gitOut(args, cwd) {
  return git(args, { cwd, capture: true }).trim();
}

function fail(message) {
  console.error(`worktree: ${message}`);
  process.exit(1);
}

function getRepoPaths(cwd = process.cwd()) {
  const topLevel = gitOut(["rev-parse", "--show-toplevel"], cwd);
  const gitDir = resolve(cwd, gitOut(["rev-parse", "--git-dir"], cwd));
  const commonDir = resolve(cwd, gitOut(["rev-parse", "--git-common-dir"], cwd));
  const mainRepo = dirname(commonDir);
  return { topLevel, gitDir, commonDir, mainRepo, isLinkedWorktree: gitDir !== commonDir };
}

function todayIsoDate() {
  return new Date().toISOString().slice(0, 10);
}

function cmdNew(args) {
  const topic = args[0];
  if (!topic || args.length > 1) {
    fail("expected exactly one <topic> argument. Run with --help for usage.");
  }
  if (!/^[a-z0-9][a-z0-9._-]{0,63}$/.test(topic) || topic.includes("..")) {
    fail(`invalid topic "${topic}": use lowercase letters, digits, ".", "_" or "-" (no "..").`);
  }

  const { mainRepo } = getRepoPaths();
  const worktreePath = `/tmp/anyfile-worktree-${topic}`;
  const branch = `agent/${todayIsoDate()}-${topic}`;

  if (existsSync(worktreePath)) {
    fail(`target worktree path already exists: ${worktreePath}`);
  }

  console.log(`Fetching origin in ${mainRepo}...`);
  git(["fetch", "origin"], { cwd: mainRepo });

  console.log(`Creating worktree ${worktreePath} on branch ${branch} from origin/dev...`);
  git(["worktree", "add", "-b", branch, worktreePath, "origin/dev"], { cwd: mainRepo });

  console.log("Installing dependencies...");
  run("pnpm", ["install", "--frozen-lockfile"], { cwd: worktreePath });

  const mainVendorDir = join(mainRepo, "public/vendor");
  const mainVendorManifest = join(mainVendorDir, "manifest.json");
  const worktreePublicDir = join(worktreePath, "public");
  const worktreeVendorDir = join(worktreePublicDir, "vendor");

  if (existsSync(mainVendorManifest)) {
    mkdirSync(worktreePublicDir, { recursive: true });
    symlinkSync(mainVendorDir, worktreeVendorDir, "dir");
    console.log(`Symlinked public/vendor -> ${mainVendorDir}`);
  } else {
    console.log("Main repo public/vendor/manifest.json missing; running pnpm prepare:assets...");
    run("pnpm", ["prepare:assets"], { cwd: worktreePath });
  }

  console.log("Running pnpm generate:agent...");
  run("pnpm", ["generate:agent"], { cwd: worktreePath });

  console.log(`\nWorktree ready: ${worktreePath}`);
  console.log(`Branch:         ${branch}`);
}

function cmdLand(args) {
  let noPush = false;
  for (const arg of args) {
    if (arg === "--no-push") {
      noPush = true;
    } else {
      fail(`unknown option "${arg}". Run with --help for usage.`);
    }
  }

  const { topLevel, mainRepo, isLinkedWorktree } = getRepoPaths();
  if (!isLinkedWorktree) {
    fail("must be run from inside a linked git worktree, not the main repository.");
  }

  const branch = gitOut(["branch", "--show-current"], topLevel);
  if (!branch || branch === "dev" || branch === "main") {
    fail(`refusing to land from branch "${branch || "(detached HEAD)"}".`);
  }

  const dirty = gitOut(["status", "--porcelain"], topLevel);
  if (dirty) {
    fail("working tree is not clean. Commit or stash your changes before landing.");
  }

  console.log("Fetching origin/dev...");
  git(["fetch", "origin", "dev"], { cwd: topLevel });

  console.log(`Rebasing ${branch} onto origin/dev...`);
  try {
    git(["rebase", "origin/dev"], { cwd: topLevel });
  } catch {
    fail(
      `rebase onto origin/dev failed. Resolve conflicts in ${topLevel}, run "git rebase --continue", then re-run "pnpm worktree:land".`,
    );
  }

  const mainBranch = gitOut(["branch", "--show-current"], mainRepo);
  const mainDirty = gitOut(["status", "--porcelain"], mainRepo);
  if (mainBranch !== "dev" || mainDirty) {
    fail(
      [
        `cannot fast-forward main worktree (${mainRepo}): expected clean "dev" branch, found branch="${mainBranch || "(detached)"}" dirty=${Boolean(mainDirty)}.`,
        `Rebase succeeded on "${branch}". Land manually once main worktree is clean:`,
        `  git -C ${mainRepo} checkout dev && git -C ${mainRepo} merge --ff-only ${branch}`,
      ].join("\n"),
    );
  }

  if (!noPush) {
    console.log(`Pushing ${branch} to origin/dev...`);
    git(["push", "origin", `${branch}:dev`], { cwd: topLevel });
  }

  console.log(`Fast-forwarding ${mainRepo} (dev) to ${branch}...`);
  git(["merge", "--ff-only", branch], { cwd: mainRepo });

  console.log(`Removing worktree ${topLevel} and branch ${branch}...`);
  git(["worktree", "remove", topLevel], { cwd: mainRepo });
  git(["branch", "-d", branch], { cwd: mainRepo });

  console.log(`\nLanded ${branch} into dev${noPush ? " (not pushed)" : " and pushed origin/dev"}.`);
}

const [subcommand, ...rest] = process.argv.slice(2);
if (!subcommand || subcommand === "--help" || subcommand === "-h") {
  process.stdout.write(USAGE);
  process.exit(0);
}

if (subcommand === "new") {
  cmdNew(rest);
} else if (subcommand === "land") {
  cmdLand(rest);
} else {
  console.error(`Unknown subcommand: ${subcommand}\n`);
  process.stdout.write(USAGE);
  process.exit(1);
}
