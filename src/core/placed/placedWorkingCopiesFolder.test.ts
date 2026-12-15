import { existsSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  adoptHere,
  gitProject,
  model,
  placedWorldHooks,
  world,
} from "../../../tests/helpers/placedWorld";
import { scratchDir } from "../../../tests/helpers/scratchDirs";

/**
 * Issue 452's second request, across the connection: the home reads and
 * sets the folder a computer that runs work keeps its working copies in, and
 * a computer too old to know the setting is told to update first.
 */

vi.setConfig({ testTimeout: 25_000 });
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

let ahead = 0;
placedWorldHooks({
  now: () => Date.now() + ahead,
  reset: () => {
    ahead = 0;
  },
});

describe("the folder a computer that runs work keeps its working copies in, as the home sets it", () => {
  it("reads the default, saves a chosen folder there, and starts the next task's copy in it", async () => {
    const project = await gitProject();
    const at = await world(() => project.forge(Buffer.alloc(0)));
    const home = at.home();
    const copies = home.placed.copies;
    expect(await copies.folder(at.deviceId)).toEqual({ path: at.dataDir, custom: false });

    const chosen = realpathSync(scratchDir("infinitary-placed-chosen-"));
    expect(await copies.setFolder(at.deviceId, chosen, (task) => task)).toEqual({
      path: chosen,
      custom: true,
    });
    expect(await copies.folder(at.deviceId)).toEqual({ path: chosen, custom: true });
    // The home aims at the new folder at once, without waiting for the next reach.
    expect(home.placed.copyFolder(at.deviceId, "t-next")).toBe(join(chosen, "worktrees", "t-next"));

    const { repo } = await adoptHere(home.repos, project.home);
    model([{ text: "Started." }]);
    await at.start("t-in-chosen", "Make the footer blue.", repo.id);
    await expect.poll(() => home.tasks.get("t-in-chosen")?.activity).toBe("idle");
    expect(existsSync(join(chosen, "worktrees", "t-in-chosen"))).toBe(true);
    expect(existsSync(join(at.dataDir, "worktrees", "t-in-chosen"))).toBe(false);

    // A change waits while that computer holds the task's copy, and names the task by its key.
    const other = realpathSync(scratchDir("infinitary-placed-other-"));
    await expect(copies.setFolder(at.deviceId, other, () => "WEB-12")).rejects.toThrow(/WEB-12/);
    expect(await copies.folder(at.deviceId)).toEqual({ path: chosen, custom: true });
  });

  it("tells a computer that does not list the setting to update first, and sends it nothing", async () => {
    const project = await gitProject();
    const at = await world(() => project.forge(Buffer.alloc(0)), { changes: [] });
    const copies = at.home().placed.copies;
    expect(await copies.folder(at.deviceId)).toEqual({ path: "", custom: false, update: true });
    await expect(
      copies.setFolder(at.deviceId, scratchDir("infinitary-placed-old-"), (task) => task),
    ).rejects.toThrow(/must be updated/);
  });
});
