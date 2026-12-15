import { randomUUID } from "node:crypto";
import {
  accessSync,
  constants,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import {
  chmod,
  link,
  lstat,
  mkdir,
  readFile,
  readlink,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import * as m from "@shared/i18n/messages.generated";
import { folderLinkType, hostPlatform, hostPlatformProfile } from "../platform";

/**
 * Where one computer keeps its tasks' working copies (docs/fleet.md,
 * "Where working copies go"). The default is the data folder, as it has
 * always been; a chosen folder holds `worktrees/`, `worktree-pool/`,
 * `worktree-trash/` and a marker file, which the three move together
 * because the pool and the trash take a copy by rename, and a rename works
 * on one disk only.
 *
 * The one owner of the choice and of the three folders under it. It keeps
 * the choice in a file of this computer's own data folder, never in the task
 * record or the settings database, which move with the first mate, and it is
 * built on every computer: the home's `AppPaths` and a computer that runs
 * work's `WorkingCopies` each hold one over their own data folder.
 */

/**
 * Written by a save and read by a start: a folder without it is a disk not
 * there, or an empty mount point. It holds the data folder that owns the
 * folder, so a second install choosing the same folder is refused.
 */
export const WORKING_COPIES_MARKER = ".infinitary-working-copies";

/** The file in a computer's data folder that keeps its choice. */
export const WORKING_COPIES_CHOICE_FILE = "working-copies-folder.json";

/** A save or a start the folder refuses, in words a person reads. `tasks` names the working copies a change waits on. */
export class WorkingCopiesFolderRefused extends Error {
  constructor(
    message: string,
    readonly tasks: readonly string[] = [],
  ) {
    super(message);
    this.name = "WorkingCopiesFolderRefused";
  }
}

export type WorkingCopiesFolderView = { path: string; custom: boolean };

/** What a save checks the folder against, which only the layer that knows projects and tasks can say. */
export type FolderSaveChecks = {
  /** The task ids holding a working copy on this computer now. */
  holding: () => readonly string[];
  /**
   * The task ids the record says keep a copy in the folder, asked only while its disk is away,
   * when the folder cannot be listed: dropping those tasks frees the computer to leave it.
   */
  recorded?: () => readonly string[];
  /** Names the tasks a refusal waits on, by key where the layer knows one. */
  nameTasks?: (tasks: readonly string[]) => string;
  /** Folders of projects and clones on this computer; a working copies folder never sits inside one. */
  projectFolders: () => readonly string[];
  /** Retires the idle spare copies of the folder being left; runs only once the change is certain. */
  retireSpares?: () => Promise<void>;
};

/** `owner` is made once per data folder and written in the marker of every folder it chooses, so no two data folders share one. */
type Saved = { path: string | null; leftBehind: string[]; owner: string };

export class WorkingCopiesFolder {
  private static readonly open = new Map<string, WorkingCopiesFolder>();

  /**
   * The one owner over a data folder in this process: the home's paths and
   * a computer's copies and conversations all read and write one choice, so
   * a save reaches every reader at once.
   */
  static at(dataDir: string): WorkingCopiesFolder {
    const key = resolve(dataDir);
    let folder = WorkingCopiesFolder.open.get(key);
    if (!folder) {
      folder = new WorkingCopiesFolder(key);
      WorkingCopiesFolder.open.set(key, folder);
    }
    return folder;
  }

  /** Drops this process's owner over a data folder, so the next `at` reads its file again: tests, and a hand-over that writes the choice file itself. */
  static release(dataDir: string): void {
    WorkingCopiesFolder.open.delete(resolve(dataDir));
  }

  private saved: Saved | undefined;
  /** Starts in flight; a change waits for them, and a start waits while one runs, so no copy lands in the folder just left. */
  private active = 0;
  private drained: (() => void)[] = [];
  private changeRuns = false;
  private changes: Promise<unknown> = Promise.resolve();

  private constructor(private readonly dataDir: string) {}

  private get file(): string {
    return join(this.dataDir, WORKING_COPIES_CHOICE_FILE);
  }

  private read(): Saved {
    if (this.saved) return this.saved;
    let saved: Saved = { path: null, leftBehind: [], owner: "" };
    try {
      const parsed: unknown = JSON.parse(readFileSync(this.file, "utf8"));
      if (parsed && typeof parsed === "object") {
        const { path, leftBehind, owner } = parsed as {
          path?: unknown;
          leftBehind?: unknown;
          owner?: unknown;
        };
        saved = {
          path: typeof path === "string" && isAbsolute(path) ? path : null,
          leftBehind: Array.isArray(leftBehind)
            ? leftBehind.filter((entry): entry is string => typeof entry === "string")
            : [],
          owner: typeof owner === "string" ? owner : "",
        };
      }
    } catch {
      // No file, or one this build cannot read: the default layout.
    }
    this.saved = saved;
    return saved;
  }

  private write(next: Saved): void {
    mkdirSync(this.dataDir, { recursive: true });
    const temp = `${this.file}.${randomUUID().slice(0, 8)}.tmp`;
    writeFileSync(temp, `${JSON.stringify(next)}\n`, { mode: 0o600 });
    renameSync(temp, this.file);
    this.saved = next;
  }

  /** The folder the person chose, or null for the data folder. */
  chosen(): string | null {
    return this.read().path;
  }

  view(): WorkingCopiesFolderView {
    const path = this.read().path;
    return { path: path ?? this.dataDir, custom: path !== null };
  }

  /** The folders a chosen folder was left for another (or for the default), not yet emptied. */
  leftBehind(): readonly string[] {
    return this.read().leftBehind;
  }

  worktreesDir(): string {
    return join(this.read().path ?? this.dataDir, "worktrees");
  }

  poolDir(): string {
    return join(this.read().path ?? this.dataDir, "worktree-pool");
  }

  trashDir(): string {
    return join(this.read().path ?? this.dataDir, "worktree-trash");
  }

  /** Where a task's leftover files and a kept task's files go; they leave by rename from the data folder, whatever is chosen. */
  leftoversTrashDir(): string {
    return join(this.dataDir, "worktree-trash");
  }

  /**
   * Whether the chosen folder is on another disk than the data folder, so a
   * copy there is locked in git: a prune while the disk is unplugged must
   * not forget it. False while the folder cannot be read.
   */
  elsewhere(): boolean {
    const path = this.read().path;
    if (path === null) return false;
    try {
      return statSync(path).dev !== statSync(this.dataDir).dev;
    } catch {
      return false;
    }
  }

  /**
   * Refuses a start whose folder is not there: the marker a save wrote
   * is missing, which an unplugged disk and an empty mount point both look
   * like. It never answers with the data folder instead.
   */
  assertReady(): void {
    const path = this.read().path;
    if (path === null) return;
    if (!existsSync(join(path, WORKING_COPIES_MARKER)))
      throw new WorkingCopiesFolderRefused(m.workingCopiesFolderDiskMissing({ path }));
  }

  /** Runs a start under the folder as it is now; a change in progress finishes first and waits for this one. */
  async duringStart<T>(work: () => Promise<T>): Promise<T> {
    while (this.changeRuns) await this.changes;
    this.active++;
    try {
      return await work();
    } finally {
      if (--this.active === 0) for (const resume of this.drained.splice(0)) resume();
    }
  }

  /**
   * Chooses the folder, or null for the default. Nothing is written until
   * every check passes; a refusal says why and leaves the choice as it was.
   * Changes run one at a time, after the starts in flight.
   */
  set(raw: string | null, checks: FolderSaveChecks): Promise<WorkingCopiesFolderView> {
    const run = async () => {
      this.changeRuns = true;
      try {
        while (this.active > 0) await new Promise<void>((resume) => this.drained.push(resume));
        return await this.change(raw, checks);
      } finally {
        this.changeRuns = false;
      }
    };
    const next = this.changes.then(run, run);
    this.changes = next.catch(() => undefined);
    return next;
  }

  private async change(
    raw: string | null,
    checks: FolderSaveChecks,
  ): Promise<WorkingCopiesFolderView> {
    const now = this.read();
    const target = raw === null ? null : await this.checked(raw, checks);
    if ((target?.path ?? null) === now.path) {
      // Saving the folder again puts back a marker that went missing.
      if (target) await this.mark(target.path);
      return this.view();
    }
    // A folder whose disk is away cannot be listed, so the record says which tasks keep a copy on it.
    const away = now.path !== null && !existsSync(join(now.path, WORKING_COPIES_MARKER));
    const holding = away ? [...(checks.recorded?.() ?? [])] : checks.holding();
    if (holding.length > 0)
      throw new WorkingCopiesFolderRefused(
        m.workingCopiesFolderHoldsCopies({
          tasks: checks.nameTasks ? checks.nameTasks(holding) : holding.join(", "),
        }),
        holding,
      );
    if (!away) await checks.retireSpares?.();
    if (target) await this.mark(target.path);
    // A save or a boot sweep may have written while this waited: build on what is kept now.
    const current = this.read();
    const leftBehind = current.leftBehind.filter((path) => path !== target?.path);
    if (current.path && !leftBehind.includes(current.path)) leftBehind.push(current.path);
    this.write({ path: target?.path ?? null, leftBehind, owner: this.ownerId() });
    return this.view();
  }

  /** This data folder's owner id, made and kept on first use. */
  private ownerId(): string {
    const saved = this.read();
    if (!saved.owner) this.write({ ...saved, owner: randomUUID() });
    return this.read().owner;
  }

  private async mark(path: string): Promise<void> {
    await writeFile(join(path, WORKING_COPIES_MARKER), this.ownerId());
  }

  private async checked(raw: string, checks: FolderSaveChecks): Promise<{ path: string } | null> {
    const typed = raw.trim();
    if (!isAbsolute(typed))
      throw new WorkingCopiesFolderRefused(m.workingCopiesFolderNotAbsolute({ path: typed }));
    const path = resolve(typed);
    let real: string;
    try {
      if (!(await stat(path)).isDirectory()) throw new Error("not a folder");
      real = realpathSync(path);
    } catch {
      throw new WorkingCopiesFolderRefused(m.workingCopiesFolderNotThere({ path }));
    }
    const data = safeReal(this.dataDir);
    // The data folder itself is the default, saved as no choice.
    if (real === data) return null;
    if (within(real, data))
      throw new WorkingCopiesFolderRefused(m.workingCopiesFolderInsideData({ path }));
    for (const project of checks.projectFolders())
      if (within(real, safeReal(project)))
        throw new WorkingCopiesFolderRefused(m.workingCopiesFolderInsideProject({ path }));
    await proveWritable(path);
    await proveLinks(path);
    const owner = await ownerOf(path);
    if (owner && owner !== this.read().owner)
      throw new WorkingCopiesFolderRefused(m.workingCopiesFolderOwned({ path }));
    return { path };
  }

  /**
   * Boot: empties the pool and the trash of each folder the person moved
   * away from, then forgets it. A folder whose disk is not there stays
   * listed for the next boot. `remove` deletes a folder below the UI.
   */
  async sweepLeftBehind(remove: (dir: string) => Promise<void>): Promise<void> {
    const state = this.read();
    if (state.leftBehind.length === 0) return;
    const remaining: string[] = [];
    for (const path of state.leftBehind) {
      if (!existsSync(join(path, WORKING_COPIES_MARKER))) {
        if (existsSync(path)) {
          // The disk is there without our marker: nothing of ours is left to empty.
          continue;
        }
        remaining.push(path);
        continue;
      }
      try {
        await remove(join(path, "worktree-pool"));
        await remove(join(path, "worktree-trash"));
        // Leftover working copies stay: only an empty `worktrees/` goes.
        const copies = join(path, "worktrees");
        if (!existsSync(copies) || readdirSync(copies).length === 0) {
          rmSync(copies, { recursive: true, force: true });
          rmSync(join(path, WORKING_COPIES_MARKER), { force: true });
        } else remaining.push(path);
      } catch {
        remaining.push(path);
      }
    }
    // A save during the sweep may have changed the list: take off only the folders emptied here.
    const emptied = new Set(state.leftBehind.filter((path) => !remaining.includes(path)));
    const current = this.read();
    const next = current.leftBehind.filter((path) => !emptied.has(path));
    if (next.length !== current.leftBehind.length) this.write({ ...current, leftBehind: next });
  }
}

function safeReal(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return resolve(path);
  }
}

/** The owner id a marker names, or "" for no marker or one an earlier build wrote empty. */
async function ownerOf(path: string): Promise<string> {
  try {
    return (await readFile(join(path, WORKING_COPIES_MARKER), "utf8")).trim();
  } catch {
    return "";
  }
}

/** Whether `child` is `parent` or under it. */
function within(child: string, parent: string): boolean {
  const rel = relative(parent, child);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel) && !rel.startsWith(`..${sep}`));
}

/** Writes and removes a file there, which says what the system's own permission check cannot (a Mac asks once for a removable disk). */
async function proveWritable(path: string): Promise<void> {
  try {
    accessSync(path, constants.W_OK);
    const probe = join(path, `.infinitary-write-${randomUUID().slice(0, 8)}`);
    await writeFile(probe, "");
    await rm(probe, { force: true });
  } catch {
    throw new WorkingCopiesFolderRefused(
      hostPlatform() === "darwin"
        ? m.workingCopiesFolderCannotWriteMac({ path })
        : m.workingCopiesFolderCannotWrite({ path }),
    );
  }
}

/**
 * A disk that cannot make a link or keep a file's permissions, as exFAT and
 * FAT cannot, cannot hold a working copy (dependencies are linked and
 * scripts are executable). Makes both there, reads them back and removes
 * them.
 */
async function proveLinks(path: string): Promise<void> {
  const dir = join(path, `.infinitary-links-${randomUUID().slice(0, 8)}`);
  // Windows keeps no mode bits and makes the link the app makes there, a junction (`folderLinkType`).
  const windows = hostPlatformProfile().windows;
  try {
    await mkdir(dir);
    const file = join(dir, "file");
    await writeFile(file, "x", { mode: 0o755 });
    if (!windows) await chmod(file, 0o750);
    const hard = join(dir, "hard");
    await link(file, hard);
    const made = await stat(file);
    let kept = (windows || (made.mode & 0o777) === 0o750) && (await stat(hard)).ino === made.ino;
    const soft = join(dir, "soft");
    if (windows) {
      const target = join(dir, "target");
      await mkdir(target);
      await symlink(target, soft, folderLinkType());
      kept = kept && (await lstat(soft)).isSymbolicLink();
    } else {
      await symlink("file", soft);
      kept = kept && (await lstat(soft)).isSymbolicLink() && (await readlink(soft)) === "file";
    }
    if (!kept) throw new Error("not kept");
  } catch {
    throw new WorkingCopiesFolderRefused(m.workingCopiesFolderNoLinks({ path }));
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}
