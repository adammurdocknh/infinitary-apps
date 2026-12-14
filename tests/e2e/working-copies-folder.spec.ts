import { existsSync, mkdirSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { type ElectronApplication, expect, type Page, test } from "@playwright/test";
import type { OpenDialogOptions } from "electron";
import { scratchDir } from "../helpers/scratchDirs";
import { launchApp } from "./launch";
import { heroShot, regionShot } from "./pictures";
import { assertReadableSettingsFeedback, assertSettingsFits, settingRow } from "./settings";

/**
 * Where this computer keeps its tasks' working copies (Settings -> Projects,
 * docs/fleet.md, "Where working copies go"), from the keyboard alone: the
 * line under "New projects go in" shows the data folder by default, Choose
 * folder keeps a picked folder, a folder the app cannot use is refused
 * beside the line with its reason, Use default goes back, and a restart
 * reads the same choice. The picker is the system's own sheet, so the test
 * answers it in the main process.
 */

async function answerFolderPicker(app: ElectronApplication, answer: string | null) {
  await app.evaluate(({ dialog }, answer) => {
    dialog.showOpenDialog = (async (...args: unknown[]) => {
      void (args.at(-1) as OpenDialogOptions);
      return answer === null
        ? { canceled: true, filePaths: [] }
        : { canceled: false, filePaths: [answer] };
    }) as typeof dialog.showOpenDialog;
  }, answer);
}

async function openProjectsSettings(page: Page) {
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("tab", { name: "Projects", exact: true }).click();
  return settingRow(page, "working-copies-folder");
}

/** Moves focus to a button of the line with Tab alone, then presses it with Enter. */
async function pressWithKeyboard(page: Page, line: ReturnType<typeof settingRow>, name: string) {
  const button = line.getByRole("button", { name, exact: true });
  for (let step = 0; step < 40; step++) {
    if (await button.evaluate((el) => el === document.activeElement)) break;
    await page.keyboard.press("Tab");
  }
  await expect(button).toBeFocused();
  await page.keyboard.press("Enter");
}

test("working copies go in the folder chosen in Settings, from the keyboard, and the choice survives a restart", async () => {
  const chosen = realpathSync(scratchDir("infinitary-working-copies-"));
  const homeDir = scratchDir("infinitary-home-");
  let launched = await launchApp({ homeDir });
  try {
    const { app, page, userDataDir } = launched;

    // 1. The default is the app's own folder.
    let line = await openProjectsSettings(page);
    await expect(line.locator("[data-working-copies-folder-path]")).toHaveText(userDataDir);
    await expect(line.getByRole("button", { name: "Use default" })).toHaveCount(0);

    // 2. Choose folder keeps the pick and writes the marker the start looks for.
    await answerFolderPicker(app, chosen);
    await pressWithKeyboard(page, line, "Choose folder");
    await expect(line.locator("[data-working-copies-folder-path]")).toHaveText(chosen);
    await expect(line.getByRole("button", { name: "Use default" })).toBeVisible();
    expect(existsSync(join(chosen, ".infinitary-working-copies"))).toBe(true);
    expect(await page.evaluate(() => window.infinitary.workingCopies.folder("this-mac"))).toEqual({
      path: chosen,
      custom: true,
    });
    await assertSettingsFits(page);
    await page.screenshot({ path: test.info().outputPath("working-copies-chosen.png") });
    const evidence =
      test.info().repeatEachIndex === 0 ? process.env.INFINITARY_TASK_EVIDENCE_DIR : undefined;
    if (evidence) {
      const projectsLine = settingRow(page, "projects-folder");
      await regionShot(projectsLine, join(evidence, "projects-folder-line.png"));
      await regionShot(line, join(evidence, "working-copies-chosen.png"));
      // The picture shows a neutral example path in place of this run's scratch folders.
      const examples = ["/Users/you/Infinitary", "/Volumes/Work/copies"];
      await heroShot(app, page, {
        region: line,
        anchors: [
          line.locator("xpath=ancestor::*[@role='tabpanel'][1]").locator(":scope > *").first(),
          projectsLine,
        ],
        name: "working-copies-folder",
        ready: async () => {
          await page.evaluate((examples) => {
            const paths = document.querySelectorAll(
              "[data-projects-folder-path], [data-working-copies-folder-path]",
            );
            paths.forEach((node, at) => {
              if (!node.hasAttribute("data-real-path"))
                node.setAttribute("data-real-path", node.textContent ?? "");
              node.textContent = examples[at] ?? node.textContent;
            });
          }, examples);
        },
      });
      await page.evaluate(() => {
        for (const node of document.querySelectorAll("[data-real-path]"))
          node.textContent = node.getAttribute("data-real-path");
      });
    }

    // 3. A folder inside the app's own data is refused with its reason, and the line keeps the saved folder.
    const inside = join(userDataDir, "infinitary-not-here");
    mkdirSync(inside, { recursive: true });
    await answerFolderPicker(app, inside);
    await pressWithKeyboard(page, line, "Choose folder");
    await assertReadableSettingsFeedback(
      line.getByRole("alert"),
      "is inside Infinitary's own data. Choose a folder outside it.",
    );
    await expect(line.locator("[data-working-copies-folder-path]")).toHaveText(chosen);
    await page.screenshot({ path: test.info().outputPath("working-copies-refused.png") });

    // 4. A restart reads the same folder.
    await launched.close();
    launched = await launchApp({ userDataDir, homeDir });
    line = await openProjectsSettings(launched.page);
    await expect(line.locator("[data-working-copies-folder-path]")).toHaveText(chosen);

    // 5. Use default goes back to the app's own folder.
    await pressWithKeyboard(launched.page, line, "Use default");
    await expect(line.locator("[data-working-copies-folder-path]")).toHaveText(userDataDir);
    await expect(line.getByRole("button", { name: "Use default" })).toHaveCount(0);
    await launched.page.screenshot({ path: test.info().outputPath("working-copies-default.png") });
  } finally {
    await launched.close();
  }
});
