import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * A second disk for a test: a folder on another file system than the
 * temporary folder, where a rename across the two fails with EXDEV and
 * `st_dev` differs. Linux has one ready, `/dev/shm`. A Mac makes one with
 * `hdiutil`: a small disk image formatted APFS, or FAT32 for the disk that
 * cannot keep links or permissions (it refuses a hard link and keeps no mode bits). Anywhere else there is none, and a test
 * that needs one skips.
 *
 * `close()` detaches and deletes what this made; a test calls it in its
 * `afterAll`.
 */
export type SecondDisk = { dir: string; close: () => void };

export function secondDisk(format: "APFS" | "FAT32" = "APFS"): SecondDisk | null {
  if (process.platform === "linux") {
    // tmpfs keeps links and permissions, so it stands only for the ordinary disk.
    if (format === "FAT32" || !existsSync("/dev/shm")) return null;
    const dir = mkdtempSync(join("/dev/shm", "infinitary-disk-"));
    return { dir, close: () => rmSync(dir, { recursive: true, force: true }) };
  }
  if (process.platform !== "darwin") return null;
  const holder = mkdtempSync(join(tmpdir(), "infinitary-image-"));
  const image = join(holder, "disk.dmg");
  const mount = join(holder, "mount");
  mkdirSync(mount);
  const detach = () => {
    try {
      execFileSync("hdiutil", ["detach", mount, "-force"], { stdio: "ignore" });
    } catch {
      // Never attached.
    }
    rmSync(holder, { recursive: true, force: true });
  };
  try {
    execFileSync(
      "hdiutil",
      [
        "create",
        "-size",
        "64m",
        "-fs",
        format === "FAT32" ? "MS-DOS FAT32" : format,
        "-volname",
        "InfinitaryTest",
        image,
      ],
      { stdio: "ignore" },
    );
    execFileSync("hdiutil", ["attach", image, "-mountpoint", mount, "-nobrowse"], {
      stdio: "ignore",
    });
  } catch {
    // A sandboxed run may not make disk images: there is no second disk, and the test skips.
    detach();
    return null;
  }
  expectOtherDisk(mount);
  return { dir: mount, close: detach };
}

function expectOtherDisk(dir: string): void {
  if (statSync(dir).dev === statSync(tmpdir()).dev)
    throw new Error(`${dir} is on the temporary folder's own disk`);
}
