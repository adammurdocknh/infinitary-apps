import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { secondDisk } from "../../../tests/helpers/secondDisk";
import { appPathsFor } from "../paths";
import { git } from "./git";
import { WORKING_COPIES_MARKER, WorkingCopiesFolderRefused } from "./workingCopiesFolder";
import { WorkspaceService } from "./workspaceService";

// Real git on a second disk (docs/test-cohorts.md).
vi.setConfig({ testTimeout: 30_000 });

vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

/**
 * Issue 452's second request: working copies live in the folder a computer
 * chose, on another disk when the person says so. A copy there is locked in
 * git so an unplugged disk is never forgotten, a start never lands in the
 * data folder instead, and boot empties both trashes.
 */

const disk = secondDisk("APFS");
afterAll(() => disk?.close());

async function chosenWorld() {
  const userData = scratchDir("infinitary-ws-");
  const paths = appPathsFor(userData);
  const workspace = new WorkspaceService(paths, { pool: false });
  const folder = join(disk?.dir as string, `copies-${Date.now()}`);
  mkdirSync(folder);
  await paths.workingCopies.set(folder, { holding: () => [], projectFolders: () => [] });
  return { userData, paths, workspace, folder };
}

const worktrees = (repo: string) => git(repo, ["worktree", "list", "--porcelain"]);

describe.skipIf(!disk)("working copies on a chosen disk", () => {
  it("makes a copy in the chosen folder, locked in git, and unlocks it as it goes", async () => {
    const { paths, workspace, folder } = await chosenWorld();
    const made = await workspace.createTaskWorktree("aaaa1111");
    expect(made.cwd).toBe(join(folder, "worktrees", "aaaa1111"));
    expect(existsSync(join(paths.userData, "worktrees", "aaaa1111"))).toBe(false);
    const listed = await worktrees(made.repoDir);
    expect(listed).toMatch(/worktree .*aaaa1111\n(?:.*\n)*?locked Infinitary working copy/);

    await workspace.removeTaskWorktree(made);
    expect(existsSync(made.cwd)).toBe(false);
    expect(await worktrees(made.repoDir)).not.toContain("aaaa1111");
  });

  it("keeps a copy's record when git prunes while its disk is away", async () => {
    const { workspace } = await chosenWorld();
    const made = await workspace.createTaskWorktree("bbbb2222");
    // The disk unplugged: the folder is gone and git runs its housekeeping.
    rmSync(made.cwd, { recursive: true, force: true });
    await git(made.repoDir, ["worktree", "prune"]);
    expect(await worktrees(made.repoDir)).toContain("bbbb2222");
  });

  it("refuses a start whose folder lost its marker and never makes the copy in the data folder", async () => {
    const { paths, workspace, folder } = await chosenWorld();
    rmSync(join(folder, WORKING_COPIES_MARKER));
    await expect(workspace.createTaskWorktree("cccc3333")).rejects.toBeInstanceOf(
      WorkingCopiesFolderRefused,
    );
    expect(existsSync(join(paths.userData, "worktrees", "cccc3333"))).toBe(false);
    expect(existsSync(join(folder, "worktrees", "cccc3333"))).toBe(false);
  });

  it("empties the folder's trash and the data folder's leftovers at boot", async () => {
    const { paths, workspace, folder } = await chosenWorld();
    const inFolder = join(folder, "worktree-trash", "old-copy");
    const leftover = join(paths.userData, "worktree-trash", "old-files");
    for (const dir of [inFolder, leftover]) {
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, "file"), "x");
    }
    workspace.sweepTrash();
    await workspace.deletionsSettled();
    expect(readdirSync(join(folder, "worktree-trash"))).toEqual([]);
    expect(readdirSync(join(paths.userData, "worktree-trash"))).toEqual([]);
  });

  it("empties a folder the person left, and keeps it listed while it still holds copies", async () => {
    const { paths, workspace, folder } = await chosenWorld();
    const kept = await workspace.createTaskWorktree("dddd4444");
    await workspace.removeTaskWorktree(kept);
    mkdirSync(join(folder, "worktree-pool", "slot"), { recursive: true });
    mkdirSync(join(folder, "worktrees", "someone-elses"), { recursive: true });
    await paths.workingCopies.set(null, { holding: () => [], projectFolders: () => [] });
    expect(paths.workingCopies.leftBehind()).toEqual([folder]);
    workspace.sweepTrash();
    await workspace.deletionsSettled();
    // It still holds a copy the sweep did not make, so it stays listed and is not removed.
    expect(paths.workingCopies.leftBehind()).toEqual([folder]);
    expect(existsSync(join(folder, "worktrees", "someone-elses"))).toBe(true);
    rmSync(join(folder, "worktrees", "someone-elses"), { recursive: true });
    workspace.sweepTrash();
    await workspace.deletionsSettled();
    await vi.waitFor(() => expect(paths.workingCopies.leftBehind()).toEqual([]));
    expect(existsSync(join(folder, WORKING_COPIES_MARKER))).toBe(false);
    expect(existsSync(join(folder, "worktree-pool"))).toBe(false);
  });
});
