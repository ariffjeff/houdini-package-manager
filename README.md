# Houdini Package Manager

A desktop package manager for SideFX Houdini. Manage your plugins with ease.

Download from [houpm.com](https://houpm.com)

## Managing versions in the TypeScript app

HPM treats each Houdini package JSON file as one config. Several Houdini builds can read the same file.
The plugin files live in a separate Git checkout. One repository can have several checkouts and several configs.
Library groups known Git sources by repository and shows the version for each detected build.

1. Run a Library scan. In **Configure**, use **Open config** to search by file, folder or Houdini build.
2. For a new version, stage a repository in **Discover** or choose **From GitHub** in Configure.
   Discover opens the recommended version as a draft. The **GitHub versions** column lets you search tags, branches
   and recent commits or enter an older Git ref. HPM pins the commit before reading the manifest.
   Selecting a version while editing a GitHub-linked file opens a separate draft.
3. New versions start with the version manifest. **Use existing config** copies settings from a saved file.
   If the repository has no recognized manifest, check the generated load path against the plugin's instructions.
   **Blank config** opens the same editor for a package you write yourself.
4. Use **Enable** for whole-package conditions. Edit rules for individual paths and environment
   values in Package JSON. The sidebar marks repaired issues with a check and strikethrough.
5. New drafts default to the latest installed Houdini series, including future builds. Select specific
   builds to narrow the target. **Apply changes** validates and writes
   the current draft. **Apply all** submits the drafts together. Confirm warnings, removals and changes to
   other configs before HPM writes them. Invalid JSON blocks the entire batch. For valid JSON with
   warnings, review the affected drafts and choose **Apply anyway** or **Cancel**. You can edit other
   drafts while a write runs.
6. Restart Houdini after applying changes. Rescan Library to pick up edits made outside HPM.

### Example with two MOPS versions

Suppose v1 runs on all 21.0 builds. To try v2 on 21.0.559, select only **21.0.559** in the v2 draft.
HPM asks before changing v1. On confirmation it enables v2 for that build and excludes it from v1.
Other 21.0 builds, including future ones that read the same folder, keep v1.
Selecting **21.0** targets the whole series. A major version selection covers the detected series in that major version.
New preference folders need their own config.

To switch back later, open the v1 file, select **Activate on selected builds**, choose **21.0.559** and click **Apply changes**.
Configure previews the resulting JSON. Select **Edit base JSON** to edit the original rule.
The activation override takes precedence over that file's existing enable rule on the selected builds.
Inspect any existing platform or environment restrictions before applying.

### Removing a local source

Rescan Library to group load paths from the same Git checkout under one **Local Sources** card.
Separate clones keep separate cards even when they share a tag.
**Loaded** means hconfig listed that config in its loaded packages. **In search path** means a path
from that source also appears in the final Houdini, OTL or toolbar search paths. Another config may
override a variable after a file loads. **Unverified** means HPM lacks a current native result.
Rescan the Houdini target after editing a file to refresh these labels.

Open **Remove source…** on the card
and review the affected files before confirming. The change applies to every build that reads those files.

- **Disable configs** sets `enable` to false and keeps the files.
- **Unlink configs** removes linked user JSON files and keeps the source, even with automatic archiving on.
- **Archive source** removes linked configs and moves a clean managed checkout to HPM's archive.
- **Delete to Recycle Bin** removes linked configs and sends the clean managed checkout to the system trash.
  On Windows, use a fixed local drive. To recover, restore the checkout from the Recycle Bin first.

Use **Undo last change** in Configure before the next write to restore configs and any HPM archive move.
Edit shared or multi-source configs individually in Configure.

### GitHub request limits

Discover and Configure share GitHub API results for five minutes. Discover fetches a commit date
only for the latest tag. If GitHub limits requests, HPM shows when to retry. For more frequent use,
start HPM with `GITHUB_TOKEN` or `GH_TOKEN` in the server environment.

### Storage and recovery

- **Configure settings** opens the Configure section of Settings for storage locations and automatic archiving.
- **Local versions** in Configure lists Git checkouts under the configured storage locations, including downloads without a config.
  The Installs page tracks job history. Downloading alone leaves Houdini’s package files alone.
- **Remove config** removes the selected JSON file for every build that reads it.
  **Archive** moves an unused, clean checkout into the plugin's archive folder. Automatic archiving is optional.
- **Undo last change** restores the last applied Configure file change and associated archived versions.
  Downloads stay on disk. If a file has changed since validation or the last write, HPM stops so you can inspect it.
- **Migrate** copies or moves the original file with its existing rules. To change those rules for another series,
  duplicate the file in Configure and review the resulting JSON.

### Checking what Houdini loads

Keep variables such as `$MOPS` in the JSON. HPM's evaluation is a preview.
Complex expressions, shared package roots, and sources without a recognized Git remote may require manual inspection.
For native diagnostics, set `HOUDINI_PACKAGE_VERBOSE=1` in a shell and run the target build's `hconfig`.
See [SideFX's Houdini packages reference](https://www.sidefx.com/docs/houdini/ref/plugins.html).
Legacy `hpm` fields can be removed explicitly in Configure. HPM omits them from new files.

## Legacy Python App

- **PyPI repository**: <https://pypi.org/project/houdini-package-manager>

## License

This project is licensed under the `PolyForm Noncommercial License 1.0.0`.

You may use, modify, and share this software for noncommercial purposes.
Commercial use requires a separate license from the copyright holder.

For commercial licensing, contact the author `@ariffjeff`.
