import * as m from "@shared/i18n/messages.generated";
import { RUNS_ON_THIS_MAC } from "@shared/repos";
import { useEffect, useState } from "react";
import { useShellStore } from "../app/store";
import { Button, Input } from "../design";
import { useCutWords } from "../design/core/overflowTitle";
import { isView } from "../devices/viewWords";
import { SettingError } from "./settingRows";
import { useSettingSave } from "./useSettingSave";

/**
 * Where a computer keeps its tasks' working copies (design skill
 * `components/projects/WorkingCopiesFolder`): one line under the projects
 * folder's for this computer and one for each computer that runs work,
 * with the same buttons. This computer's folder is picked with the system's
 * picker; a view, and every other computer, take a typed path, since a
 * picker shows only the folders of the computer it runs on. A refusal is
 * shown under the line, which reads the saved folder again.
 */
export function WorkingCopiesFolderLine({
  computer,
  name,
}: {
  /** `this-mac`, or the device id of a computer that runs work. */
  computer: string;
  /** The other computer's name; absent for this one. */
  name?: string;
}) {
  const folder = useSettingSave(() => window.infinitary.workingCopies.folder(computer));
  const { refresh, save } = folder;
  const [choosing, setChoosing] = useState(false);
  const [pickError, setPickError] = useState<string | null>(null);
  const pathCut = useCutWords(folder.value?.path);
  const here = computer === RUNS_ON_THIS_MAC;
  const view = useShellStore((s) => (isView(s.thisMac) ? s.thisMac.name : null));
  // Only this computer's own window has a picker for this computer's folders.
  const typedOnly = !here || view !== null;
  const [typed, setTyped] = useState<string | null>(null);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const write = (path: string | null) =>
    save(() => window.infinitary.workingCopies.setFolder(computer, path));

  const saveTyped = () => {
    const path = typed?.trim();
    if (!path) return;
    void write(path).then((saved) => {
      if (saved) setTyped(null);
    });
  };

  const choose = () => {
    if (typedOnly) {
      setTyped(folder.value?.custom ? folder.value.path : "");
      return;
    }
    setChoosing(true);
    setPickError(null);
    void window.infinitary.app
      .chooseFolder(folder.value?.path)
      .then(
        (picked) => (picked ? write(picked) : false),
        () => setPickError(m.settingsProjectsFolderPickerFailed()),
      )
      .finally(() => setChoosing(false));
  };

  const useDefault = () => {
    setPickError(null);
    void write(null);
  };

  const label = name ? m.settingsWorkingCopiesLineOn({ name }) : m.settingsWorkingCopiesLine();
  const busy = choosing || folder.saving;
  const update = folder.value?.update === true;
  return (
    <div
      data-setting="working-copies-folder"
      data-computer={computer}
      style={{ padding: "0 var(--space-4) var(--space-4)", fontSize: "var(--text-sm)" }}
    >
      {typed !== null ? (
        <form
          style={{ display: "flex", gap: "var(--space-2)" }}
          onSubmit={(event) => {
            event.preventDefault();
            saveTyped();
          }}
        >
          <Input
            aria-label={m.settingsWorkingCopiesFolderLabel({ name: name ?? view ?? "" })}
            mono
            value={typed}
            onChange={(event) => setTyped(event.target.value)}
            disabled={folder.saving}
            autoFocus
          />
          <Button type="submit" size="sm" disabled={!typed.trim() || folder.saving}>
            {m.settingsProjectsFolderSave()}
          </Button>
          <Button variant="ghost" size="sm" onClick={() => setTyped(null)}>
            {m.settingsProjectsFolderCancel()}
          </Button>
        </form>
      ) : (
        <div style={{ display: "flex", alignItems: "center", gap: "var(--space-2)", minWidth: 0 }}>
          <span style={{ color: "var(--fg-3)", whiteSpace: "nowrap" }}>{label}</span>
          {folder.value && !update && (
            <>
              <span
                data-working-copies-folder-path
                {...pathCut}
                style={{
                  minWidth: 0,
                  fontFamily: "var(--font-mono)",
                  fontSize: "var(--text-xs)",
                  color: "var(--fg-2)",
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                }}
              >
                {folder.value.path}
              </span>
              {!folder.value.custom && (
                <span
                  style={{ color: "var(--fg-3)", fontSize: "var(--text-xs)", whiteSpace: "nowrap" }}
                >
                  {m.settingsProjectsFolderDefault()}
                </span>
              )}
            </>
          )}
          {update ? (
            <span data-working-copies-update style={{ color: "var(--fg-3)" }}>
              {m.workingCopiesFolderNeedsUpdate({ name: name ?? "" })}
            </span>
          ) : (
            <>
              <Button
                variant="ghost"
                size="sm"
                disabled={!folder.value || folder.saving}
                pending={choosing}
                pendingLabel={m.settingsProjectsFolderChoosing()}
                onClick={choose}
              >
                {m.settingsProjectsFolderChoose()}
              </Button>
              {folder.value?.custom && (
                <Button variant="ghost" size="sm" disabled={busy} onClick={useDefault}>
                  {m.settingsProjectsFolderUseDefault()}
                </Button>
              )}
            </>
          )}
        </div>
      )}
      <SettingError error={pickError ?? folder.error} />
    </div>
  );
}
