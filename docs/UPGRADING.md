# Upgrading safely

Attention 5 changes its local database the first time it opens. **Attention 4 can't open that database afterwards.** So make a way back first.

> [!CAUTION]
> Never remove the extension from Chrome to start clean. Chrome deletes all its captures with it.

## Before you upgrade

1. Close Chrome completely.
2. Copy your whole Chrome profile folder to a safe place. `chrome://version` shows it as "Profile Path".
3. Keep your build of Attention 4 next to that copy.

If you only want to look around, create a new Chrome profile and load version 5 there. Your captures aren't touched.

## Upgrade

1. Find the folder that Attention 4 was loaded from, and replace its contents with the contents of the new build.
2. Press the reload arrow on Attention's card in `chrome://extensions`. The extension keeps its identity, so your captures stay.
3. Open the Library once and wait until your captures are listed.

This was tested with a profile that version 4 had filled with captures, edits, projects and settings. Nothing was lost, even when Chrome was stopped at six different moments of the first start.

## From 5.0.0 to 5.0.1

Replace the contents of the folder and press the reload arrow. The database stays the same, so 5.0.0 can still open it.

## Going back to 4

1. Close Chrome and put the copied profile folder back.
2. Put your build of Attention 4 into the folder the extension is loaded from, then reload it.

Captures you made with version 5 aren't in that copy, so export what you want to keep first. Putting 4 over a profile that 5 has opened doesn't work, because 4 can't read the database. The attempt does no harm, and version 5 opens it again.
