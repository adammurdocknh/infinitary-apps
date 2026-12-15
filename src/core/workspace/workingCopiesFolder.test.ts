import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { secondDisk } from "../../../tests/helpers/secondDisk";
import {
  type FolderSaveChecks,
  WORKING_COPIES_MARKER,
  WorkingCopiesFolder,
  WorkingCopiesFolderRefused,
} from "./workingCopiesFolder";

/**
 * Where a computer keeps its working copies, as the captain asked it
 * (issue 452, second request): a folder per computer, with the default the
 * data folder, and a save that refuses what cannot hold working copies.
 */

function world() {
  const root = scratchDir("infinitary-copies-folder-");
  const dataDir = join(root, "data");
  mkdirSync(dataDir);
  const folder = WorkingCopiesFolder.at(dataDir);
  const checks = (over: Partial<FolderSaveChecks> = {}): FolderSaveChecks => ({
    holding: () => [],
    projectFolders: () => [],
    ...over,
  });
  return { root, dataDir, folder, checks };
}

async function refusal(promise: Promise<unknown>): Promise<WorkingCopiesFolderRefused> {
  const caught = await promise.then(
    () => undefined,
    (error: unknown) => error,
  );
  expect(caught).toBeInstanceOf(WorkingCopiesFolderRefused);
  return caught as WorkingCopiesFolderRefused;
}

describe("the working copies folder's default", () => {
  it("is the data folder, with no migration and nothing written", () => {
    const { dataDir, folder } = world();
    expect(folder.view()).toEqual({ path: dataDir, custom: false });
    expect(folder.worktreesDir()).toBe(join(dataDir, "worktrees"));
    expect(folder.poolDir()).toBe(join(dataDir, "worktree-pool"));
    expect(folder.trashDir()).toBe(join(dataDir, "worktree-trash"));
    expect(folder.elsewhere()).toBe(false);
    expect(() => folder.assertReady()).not.toThrow();
    expect(existsSync(join(dataDir, "working-copies-folder.json"))).toBe(false);
  });
});

describe("a save", () => {
  it("refuses a path that is not absolute", async () => {
    const { folder, checks } = world();
    const refused = await refusal(folder.set("relative/folder", checks()));
    expect(refused.message).toContain("relative/folder");
    expect(folder.chosen()).toBeNull();
  });

  it("refuses a folder that is not there, and a file", async () => {
    const { root, folder, checks } = world();
    await refusal(folder.set(join(root, "missing"), checks()));
    writeFileSync(join(root, "file"), "x");
    await refusal(folder.set(join(root, "file"), checks()));
    expect(folder.chosen()).toBeNull();
  });

  it("refuses a folder inside Infinitary's data, and takes the data folder itself as the default", async () => {
    const { dataDir, folder, checks } = world();
    mkdirSync(join(dataDir, "inner"));
    await refusal(folder.set(join(dataDir, "inner"), checks()));
    expect(await folder.set(dataDir, checks())).toEqual({ path: dataDir, custom: false });
    expect(folder.chosen()).toBeNull();
  });

  it("refuses a folder inside a project or a clone", async () => {
    const { root, folder, checks } = world();
    const project = join(root, "project");
    mkdirSync(join(project, "sub"), { recursive: true });
    await refusal(folder.set(join(project, "sub"), checks({ projectFolders: () => [project] })));
    await refusal(folder.set(project, checks({ projectFolders: () => [project] })));
    expect(folder.chosen()).toBeNull();
  });

  it.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "refuses a folder Infinitary cannot write to",
    async () => {
      const { root, folder, checks } = world();
      const locked = join(root, "locked");
      mkdirSync(locked);
      chmodSync(locked, 0o555);
      try {
        await refusal(folder.set(locked, checks()));
      } finally {
        chmodSync(locked, 0o755);
      }
      expect(folder.chosen()).toBeNull();
    },
  );

  it("saves a folder, writes its marker and keeps the choice in the data folder", async () => {
    const { root, dataDir, folder, checks } = world();
    const chosen = join(root, "elsewhere");
    mkdirSync(chosen);
    expect(await folder.set(chosen, checks())).toEqual({ path: chosen, custom: true });
    expect(existsSync(join(chosen, WORKING_COPIES_MARKER))).toBe(true);
    expect(folder.worktreesDir()).toBe(join(chosen, "worktrees"));
    expect(folder.poolDir()).toBe(join(chosen, "worktree-pool"));
    expect(folder.trashDir()).toBe(join(chosen, "worktree-trash"));
    // Task leftovers keep the data folder's trash.
    expect(folder.leftoversTrashDir()).toBe(join(dataDir, "worktree-trash"));
    WorkingCopiesFolder.release(dataDir);
    expect(WorkingCopiesFolder.at(dataDir).view()).toEqual({ path: chosen, custom: true });
  });

  it("leaves no probe files behind in the folder it checked", async () => {
    const { root, folder, checks } = world();
    const chosen = join(root, "elsewhere");
    mkdirSync(chosen);
    await folder.set(chosen, checks());
    expect(readdirNames(chosen)).toEqual([WORKING_COPIES_MARKER]);
  });
});

describe("a change while working copies exist", () => {
  it("is refused, naming the tasks, and retires no spare", async () => {
    const { root, folder, checks } = world();
    const first = join(root, "first");
    const second = join(root, "second");
    mkdirSync(first);
    mkdirSync(second);
    await folder.set(first, checks());
    const retireSpares = vi.fn(async () => undefined);
    const refused = await refusal(
      folder.set(
        second,
        checks({
          holding: () => ["task-a", "task-b"],
          nameTasks: (tasks) => tasks.map((task) => task.toUpperCase()).join(", "),
          retireSpares,
        }),
      ),
    );
    expect(refused.tasks).toEqual(["task-a", "task-b"]);
    expect(refused.message).toContain("TASK-A, TASK-B");
    expect(retireSpares).not.toHaveBeenCalled();
    expect(folder.chosen()).toBe(first);
    expect(existsSync(join(second, WORKING_COPIES_MARKER))).toBe(false);
  });

  it("goes through once the computer holds none, retiring the spare copies first", async () => {
    const { root, folder, checks } = world();
    const first = join(root, "first");
    const second = join(root, "second");
    mkdirSync(first);
    mkdirSync(second);
    await folder.set(first, checks());
    const retireSpares = vi.fn(async () => undefined);
    await folder.set(second, checks({ retireSpares }));
    expect(retireSpares).toHaveBeenCalledOnce();
    expect(folder.chosen()).toBe(second);
    expect(folder.leftBehind()).toEqual([first]);
  });

  it("lets the same folder be saved again with copies held, and Use default needs none held", async () => {
    const { root, folder, checks } = world();
    const first = join(root, "first");
    mkdirSync(first);
    await folder.set(first, checks());
    const holding = checks({ holding: () => ["task-a"] });
    expect(await folder.set(first, holding)).toEqual({ path: first, custom: true });
    await refusal(folder.set(null, holding));
    expect(await folder.set(null, checks())).toMatchObject({ custom: false });
  });
});

describe("a start whose folder's disk is gone", () => {
  it("is refused naming the folder, and the folders still point there, never at the data folder", async () => {
    const { root, dataDir, folder, checks } = world();
    const chosen = join(root, "elsewhere");
    mkdirSync(chosen);
    await folder.set(chosen, checks());
    expect(() => folder.assertReady()).not.toThrow();
    // An unplugged disk leaves an empty mount point: the marker is not there.
    rmSync(join(chosen, WORKING_COPIES_MARKER));
    expect(() => folder.assertReady()).toThrow(chosen);
    expect(folder.worktreesDir()).toBe(join(chosen, "worktrees"));
    expect(folder.worktreesDir().startsWith(dataDir)).toBe(false);
  });
});

describe("a change and a start", () => {
  it("counts copies from the record while the chosen folder's disk is missing: refuses naming the tasks, and lets the computer leave once they are dropped", async () => {
    const { root, folder, checks } = world();
    const chosen = join(root, "elsewhere");
    const other = join(root, "other");
    mkdirSync(chosen);
    mkdirSync(other);
    await folder.set(chosen, checks());
    rmSync(join(chosen, WORKING_COPIES_MARKER));
    // The unplugged disk lists nothing, so only the record knows what it holds.
    const retireSpares = vi.fn(async () => {});
    const away = (recorded: string[]) => checks({ recorded: () => recorded, retireSpares });
    const refused = await refusal(folder.set(other, away(["task-a"])));
    expect(refused.tasks).toEqual(["task-a"]);
    await refusal(folder.set(null, away(["task-a"])));
    expect(folder.chosen()).toBe(chosen);

    expect(await folder.set(other, away([]))).toEqual({ path: other, custom: true });
    // The spare copies sit on the missing disk, so none is retired; the folder stays listed until its disk is back.
    expect(retireSpares).not.toHaveBeenCalled();
    expect(folder.leftBehind()).toEqual([chosen]);
  });

  it("writes the marker again when the same folder is saved after it went missing", async () => {
    const { root, folder, checks } = world();
    const chosen = join(root, "elsewhere");
    mkdirSync(chosen);
    await folder.set(chosen, checks());
    rmSync(join(chosen, WORKING_COPIES_MARKER));
    await folder.set(chosen, checks());
    expect(existsSync(join(chosen, WORKING_COPIES_MARKER))).toBe(true);
    expect(() => folder.assertReady()).not.toThrow();
  });

  it("refuses a folder another data folder already keeps its copies in", async () => {
    const { root, folder, checks } = world();
    const shared = join(root, "shared");
    mkdirSync(shared);
    await folder.set(shared, checks());
    const second = join(root, "second-data");
    mkdirSync(second);
    const refused = await refusal(WorkingCopiesFolder.at(second).set(shared, checks()));
    expect(refused.message).toContain(shared);
    expect(WorkingCopiesFolder.at(second).chosen()).toBeNull();
  });

  it("holds a change until a start in flight has finished, and a start that comes meanwhile waits for the change", async () => {
    const { root, folder, checks } = world();
    const chosen = join(root, "elsewhere");
    mkdirSync(chosen);
    const order: string[] = [];
    let finishStart = () => {};
    const first = folder.duringStart(async () => {
      order.push("start begins");
      await new Promise<void>((resume) => {
        finishStart = resume;
      });
      order.push("start ends");
    });
    const change = folder.set(chosen, checks()).then(() => order.push("change ends"));
    await new Promise((resume) => setTimeout(resume, 20));
    // This one asks while the change waits for the first, and must start in the folder the change picked.
    const second = folder.duringStart(async () => order.push(`second start in ${folder.chosen()}`));
    await new Promise((resume) => setTimeout(resume, 20));
    expect(order).toEqual(["start begins"]);
    expect(folder.chosen()).toBeNull();
    finishStart();
    await Promise.all([first, change, second]);
    expect(order).toEqual([
      "start begins",
      "start ends",
      "change ends",
      `second start in ${chosen}`,
    ]);
  });

  it("names the folder's owner by an id kept in the choice file, the same one through Use default and a new choice", async () => {
    const { root, dataDir, folder, checks } = world();
    const chosen = join(root, "elsewhere");
    mkdirSync(chosen);
    await folder.set(chosen, checks());
    const owner = readFileSync(join(chosen, WORKING_COPIES_MARKER), "utf8");
    expect(owner).toMatch(/^[0-9a-f-]{36}$/);
    expect(
      JSON.parse(readFileSync(join(dataDir, "working-copies-folder.json"), "utf8")).owner,
    ).toBe(owner);
    await folder.set(null, checks());
    await folder.set(chosen, checks());
    expect(readFileSync(join(chosen, WORKING_COPIES_MARKER), "utf8")).toBe(owner);
  });

  it("refuses a folder whose marker names the owner of a data folder at the same path on another computer", async () => {
    const { root, folder, checks } = world();
    const moved = join(root, "moved-disk");
    mkdirSync(moved);
    // What a disk moved here carries: another computer's id, though its data folder had this very path.
    writeFileSync(join(moved, WORKING_COPIES_MARKER), "0d0f1c2e-aaaa-bbbb-cccc-1234567890ab");
    await refusal(folder.set(moved, checks()));
    expect(folder.chosen()).toBeNull();
  });
});

describe("the folder a person moved away from", () => {
  it("is emptied at boot, its marker and empty copies folder with it, and then forgotten", async () => {
    const { root, folder, checks } = world();
    const first = join(root, "first");
    const second = join(root, "second");
    mkdirSync(first);
    mkdirSync(second);
    await folder.set(first, checks());
    mkdirSync(join(first, "worktree-pool", "key", "slot"), { recursive: true });
    mkdirSync(join(first, "worktree-trash", "old"), { recursive: true });
    mkdirSync(join(first, "worktrees"));
    await folder.set(second, checks());
    const removed: string[] = [];
    await folder.sweepLeftBehind(async (dir) => {
      removed.push(dir);
      await rm(dir, { recursive: true, force: true });
    });
    expect(removed).toEqual([join(first, "worktree-pool"), join(first, "worktree-trash")]);
    expect(readdirNames(first)).toEqual([]);
    expect(folder.leftBehind()).toEqual([]);
  });

  it("stays listed while its disk is not there", async () => {
    const { root, folder, checks } = world();
    const first = join(root, "first");
    mkdirSync(first);
    await folder.set(first, checks());
    await folder.set(null, checks());
    rmSync(first, { recursive: true });
    const remove = vi.fn(async () => undefined);
    await folder.sweepLeftBehind(remove);
    expect(remove).not.toHaveBeenCalled();
    expect(folder.leftBehind()).toEqual([first]);
  });
});

describe("a disk that cannot keep links or permissions", () => {
  const disk = secondDisk("FAT32");
  afterAll(() => disk?.close());

  it.skipIf(!disk)("is refused when the save makes both there and reads them back", async () => {
    const { folder, checks } = world();
    const refused = await refusal(folder.set(disk?.dir ?? "", checks()));
    expect(refused.message).toContain("links");
    expect(folder.chosen()).toBeNull();
    expect(existsSync(join(disk?.dir ?? "", WORKING_COPIES_MARKER))).toBe(false);
  });
});

describe("a second disk", () => {
  const disk = secondDisk();
  afterAll(() => disk?.close());

  it.skipIf(!disk)("is accepted, and reads as another disk than the data folder's", async () => {
    const { folder, checks } = world();
    const target = join(disk?.dir ?? "", "copies");
    mkdirSync(target);
    await folder.set(target, checks());
    expect(folder.elsewhere()).toBe(true);
    // The marker names the owner id the data folder keeps, not a path.
    expect(readFileSync(join(target, WORKING_COPIES_MARKER), "utf8")).toMatch(/^[0-9a-f-]{36}$/);
  });
});

function readdirNames(dir: string): string[] {
  return readdirSync(dir).sort();
}
