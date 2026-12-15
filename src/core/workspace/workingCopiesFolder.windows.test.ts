import { mkdirSync, readdirSync } from "node:fs";
import { chmod, symlink } from "node:fs/promises";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { WorkingCopiesFolder } from "./workingCopiesFolder";

/**
 * A Windows PC keeps no mode bits and, without Developer Mode, no symbolic
 * link, so a save there must
 * not demand either: the check makes the junction the app makes there.
 */

vi.mock("../platform", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../platform")>()),
  hostPlatform: () => "win32" as const,
  hostPlatformProfile: () => ({ windows: true }),
  folderLinkType: () => "junction" as const,
}));

vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs/promises")>();
  return { ...actual, chmod: vi.fn(actual.chmod), symlink: vi.fn(actual.symlink) };
});

it("accepts a folder on a disk that keeps no file modes, since a Windows PC has none to keep", async () => {
  // A worker may keep these spies across files, so count only this test's calls.
  vi.mocked(chmod).mockClear();
  vi.mocked(symlink).mockClear();
  const root = scratchDir("infinitary-copies-folder-windows-");
  const dataDir = join(root, "data");
  const chosen = join(root, "elsewhere");
  mkdirSync(dataDir);
  mkdirSync(chosen);
  const folder = WorkingCopiesFolder.at(dataDir);
  expect(await folder.set(chosen, { holding: () => [], projectFolders: () => [] })).toEqual({
    path: chosen,
    custom: true,
  });
  // No mode is set or demanded, and the link made is a junction, which a standard account may create.
  expect(vi.mocked(chmod).mock.calls.map((call) => String(call[0]))).not.toContainEqual(
    expect.stringMatching(/\.infinitary-links-[^/]+\/file$/),
  );
  expect(vi.mocked(symlink).mock.calls.map((call) => call[2])).toEqual(["junction"]);
  expect(readdirSync(chosen).filter((name) => name.startsWith(".infinitary-links"))).toEqual([]);
});
