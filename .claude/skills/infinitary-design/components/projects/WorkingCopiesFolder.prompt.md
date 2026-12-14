"Working copies folder": one line under "Projects folder" at the foot of the Projects list box in Settings -> Projects, where the person chooses the folder a computer keeps its tasks' working copies in.
One line is for this computer; one more is for each other computer that runs work.
```jsx
<WorkingCopiesFolderLine folder={{path:"~/Library/Application Support/infinitary",custom:false}}/>                 // this computer, the app's own folder
<WorkingCopiesFolderLine folder={{path:"/Volumes/Work/copies",custom:true}}/>                                   // a folder she chose
<WorkingCopiesFolderLine name="Studio" folder={{path:"/srv/copies",custom:true}}/>                                // another computer's line
<WorkingCopiesFolderLine name="Studio" update/>                                                                    // an older computer: update first
<WorkingCopiesFolderLine folder={FOLDER} error="These tasks still hold working copies on this computer: nebula-3. Finish or drop them, then change the folder."/>
```
It is built from the Projects folder's line (`ProjectsFolder`) and sits right under it, with the same quiet `--text-sm --fg-3` words, "Working copies go in" for this computer and "Working copies on Studio go in" for another, then the folder on one mono `--text-xs --fg-2` line that ellipsizes rather than wraps, "default" after the app's own folder, and the same small ghost buttons "Choose folder" and, only while a folder is chosen, "Use default".
This computer's line opens the system's folder picker; a line for another computer, and every line in a view (whose picker would show the wrong computer's folders), turns into a labeled mono text field with Save and Cancel, focused on arrival, so the whole line works from the keyboard.
A computer too old for the setting shows "{name} must be updated before its working copies folder can be set here." in place of the folder and the buttons.
A refusal (not there, inside Infinitary's data or a project, one it cannot write to, a disk that cannot keep links or permissions, or tasks still holding copies, named) is an inline `--danger` error under the line, and the line keeps the saved folder.
Never a move or copy of copies already made, and never the words worktree, pool, trash, symlink or userData.
