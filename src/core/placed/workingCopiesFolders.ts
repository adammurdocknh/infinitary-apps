import type { WorkingCopiesFolderView } from "@shared/repos";
import { RUNS_ON_THIS_MAC } from "@shared/repos";
import type { WorkingCopiesFolder } from "../workspace/workingCopiesFolder";
import type { WorkspaceService } from "../workspace/workspaceService";
import type { PlacedCopies } from "./placedCopies";

/**
 * Where each computer keeps its working copies (Settings -> Projects,
 * "Working copies go in"): this Mac's own choice, kept in its data folder by
 * `WorkingCopiesFolder`, and the choice of each computer that runs work,
 * which that computer keeps in its own and answers over the connection.
 * A computer is `this-mac` or a device id, as a task's `runs on` is.
 */
export class WorkingCopiesFolders {
  constructor(
    private readonly options: {
      folder: WorkingCopiesFolder;
      /** This Mac's copy keeper: which task folders sit in the copies' folder, and the spares it retires. */
      workspace: Pick<WorkspaceService, "listWorktreeDirs" | "retireSpareCopies">;
      /** Where projects live on this Mac, which a working copies folder never sits inside. */
      projectFolders: () => readonly string[];
      /** A task's key, as the person reads it; the id when it has none. */
      keyOf: (task: string) => string;
      placed: Pick<PlacedCopies, "folder" | "setFolder">;
    },
  ) {}

  async view(computer: string): Promise<WorkingCopiesFolderView> {
    if (computer === RUNS_ON_THIS_MAC) return this.options.folder.view();
    return this.options.placed.folder(computer);
  }

  async set(computer: string, path: string | null): Promise<WorkingCopiesFolderView> {
    const { folder, workspace, projectFolders, keyOf, placed } = this.options;
    if (computer !== RUNS_ON_THIS_MAC) return placed.setFolder(computer, path, keyOf);
    return folder.set(path, {
      holding: () => workspace.listWorktreeDirs(),
      nameTasks: (tasks) => tasks.map(keyOf).join(", "),
      projectFolders,
      retireSpares: () => workspace.retireSpareCopies(),
    });
  }
}
