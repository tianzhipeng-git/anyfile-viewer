// Mirror skills/ into a local clone of github.com/tianzhipeng-git/anyfile-skills (the install source for
// `npx skills add` and the Claude Code plugin marketplace). Usage: node scripts/sync-skills-repo.mjs [cloneDir]
import { cpSync, existsSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";

const target = resolve(process.argv[2] ?? "../anyfile-skills");
if (!existsSync(join(target, ".claude-plugin/marketplace.json"))) {
  throw new Error(`${target} is not an anyfile-skills clone (missing .claude-plugin/marketplace.json).`);
}
rmSync(join(target, "skills"), { recursive: true, force: true });
cpSync("skills", join(target, "skills"), { recursive: true });
console.log(`Synced skills/ -> ${join(target, "skills")}. Review, commit, and push there.`);
