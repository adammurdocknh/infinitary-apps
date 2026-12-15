import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { RUNS_ON_THIS_MAC } from "@shared/repos";
import { expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { WORKING_COPIES_MARKER, WorkingCopiesFolder } from "../workspace/workingCopiesFolder";
import { WorkingCopiesFolders } from "./workingCopiesFolders";

/**
 * Where this Mac keeps its working copies, as Settings sets it: with the
 * chosen disk away, nothing can be listed on it, so the task record says
 * which tasks keep a copy there, and the person is told them by key (the
 * captain's answer on INA-5's review: count copies from the task list).
 */

it("refuses a change from a missing disk naming the live tasks whose copy sat on it, by key, and allows it once they are gone", async () => {
  const root = scratchDir("infinitary-copies-folders-");
  const dataDir = join(root, "data");
  const chosen = join(root, "chosen");
  const other = join(root, "other");
  for (const dir of [dataDir, chosen, other]) mkdirSync(dir);
  const folder = WorkingCopiesFolder.at(dataDir);
  let live = [
    { id: "t-on-disk", worktreeDir: join(chosen, "worktrees", "t-on-disk") },
    { id: "t-elsewhere", worktreeDir: join(dataDir, "worktrees", "t-elsewhere") },
  ];
  const folders = new WorkingCopiesFolders({
    folder,
    workspace: { listWorktreeDirs: () => [], retireSpareCopies: async () => {} },
    projectFolders: () => [],
    liveTasks: () => live,
    keyOf: (task) => `KEY-${task}`,
    placed: {
      folder: async () => ({ path: "", custom: false }),
      setFolder: async () => ({ path: "", custom: false }),
    },
  });
  await folders.set(RUNS_ON_THIS_MAC, chosen);
  rmSync(join(chosen, WORKING_COPIES_MARKER));

  await expect(folders.set(RUNS_ON_THIS_MAC, other)).rejects.toMatchObject({
    tasks: ["t-on-disk"],
    message: expect.stringContaining("KEY-t-on-disk"),
  });
  live = live.slice(1);
  expect(await folders.set(RUNS_ON_THIS_MAC, other)).toEqual({ path: other, custom: true });
});
