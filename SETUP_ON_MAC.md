# Connect the existing Notepad Chrome pin on this Mac

For Codex on the destination Mac. Do the setup for the owner. Start with the pinned Chrome extension in their usual profile. The desired result is a note saved inside the sidebar appearing on their other connected devices. New Note, Saved Notes, Vault and Prompts belong inside that same panel.

## Check the pin first

Open the owner's existing pin, then **Saved Notes**. If **Notepad sync check** from their other Mac is present, use that note for the two-way check below. If the notes match and Sync devices, both tool tiles and the Saved Notes controls already work, setup is finished. If the notebook is empty, use Sync devices to enter the owner's personal link privately. A new visitor at the ordinary address receives a separate notebook. If the panel asks for a private pairing link, shows only local saves, or opens its tools in a separate tab, identify its name, extension ID, version and loaded folder in Chrome. Preserve the current profile, extension folder, saved notes and draft. Preserve any unsaved editor text before reloading.

## Update the installed version

- **Notepad**, ID `ancejogfclhniebjlldoibabhaihdcme`. Run the installer below on the folder Chrome already uses. This updates the same pin in place, including installations loaded from Downloads. Reload its card once if the files changed, reopen the pin and verify it. A newer working version can stay in place.
- **Notepad QA**, ID `keloknphbcepnobklpbmkhjofloijobp`. Version 0.4.4 and later can copy older Mac-only saved notes into the signed-in notebook when the pin opens. Version 0.4.5 adds Reorder and Delete to the bundled QA panel. Version 0.4.6 opens without a ChatGPT login and supports personal links. Version 0.4.7 adds local draft recovery and styling shared with Daily Flow. If the pin predates 0.4.7 and the owner’s Notepad source checkout is available, use its QA installer on the existing QA folder. In a checkout with the verified release staged, run `python3 scripts/release.py verify`, then `python3 scripts/release.py install-qa "/actual/registered/QA/folder"`. In a fresh checkout, the 0.4.7 source commit is `53fb833ef67bc8debd8894a0e69f2c198e67e8cb`. Its documented `npm ci` and `npm run build:release` produce that release. Reopen the updated pin after Chrome loads it. The standard installer below is for **Notepad** only.
- **A different QA ID, or an older QA pin without an available QA build.** Keep the old pin and its data. Use the standard pin if it is already installed. Otherwise use the installer below with `~/Library/Application Support/OsanGen/Notepad/extension` expanded to the full path. Load that folder once in Chrome and pin **Notepad**. For any saved notes present only in QA, use the two Notepad interfaces on this Mac to copy the exact title and body into the owner's signed-in notebook. Compare existing text before copying, keep distinct edits as separate notes, and verify each new copy. Both originals and unfinished drafts remain in QA. A copy made through the editor receives a new save time.

Handle installation, opening and verification for the owner wherever Chrome permits. If Chrome requires an owner confirmation, request only the specific click. A personal link opens the owner's notebook without ChatGPT login. The owner can also choose Find my previous account notes in Sync devices for one-time recovery. [Chrome's unpacked extension guide](https://developer.chrome.com/docs/extensions/get-started/tutorial/hello-world#load-unpacked)

## Verify from inside the sidebar

1. Open **Saved Notes** in the pin and the same notebook using its personal link in a second view. The second view is for verification. Use **Notepad sync check** if present, or a single clearly named test note. Keep personal note contents out of reports.
2. Save a temporary line in that test note from the pin. Check that the other view receives it. Restore the test note's original text from the second view and verify that the pin picks up the edit. Normal saves and edits sync automatically. Unfinished drafts stay on the device where they were typed.
3. Choose **Reorder** in Saved Notes. Use two disposable notes to check that an arrow changes their order in both views. Tap the red **×** on one disposable note, pause, then tap again to confirm. Verify that the deletion persists in both views after reopening, then remove the other disposable note.
4. Check that **Vault** and **Prompts** open inside the pin and **Back** returns to Notepad. The usual Daily Flow sign-in or Duo screen is sufficient to verify navigation. Leave the owner in their Chrome sidebar. Report whether the existing pin needed an update, whether previous saves were recovered, and which two views actually synced.

## Installer for Codex

For a fresh install, invoke the block as `python3 install_notepad.py "$HOME/Library/Application Support/OsanGen/Notepad/extension"`. For an existing release pin, pass the path Chrome shows for it.

If this Mac has no working Python 3, Codex can do the same one-time install with the built-in macOS tools. Download the [verified 0.4.7 release](https://raw.githubusercontent.com/OsanGen/notepad/8bed8e57f371f1be239593903bb7efc4b32f621a/notepad-for-chrome.zip) to a temporary directory using `/usr/bin/curl -fL`. Verify the SHA-256 with `/usr/bin/shasum -a 256`: `881e965d4f4719a3ff1967320fe87dd2806987ade95b9299e620976978ae718f`. Stop if it differs. Extract with `/usr/bin/ditto -x -k`. The package folder is **Notepad for Chrome**. Back up package files you replace in the registered folder. Keep unrelated files and any newer installed release. Then run the sidebar verification above.

```python
import base64
import fcntl
import hashlib
import io
import json
import os
from pathlib import Path
import sys
import tempfile
from urllib.error import URLError
from urllib.request import Request, urlopen
from zipfile import ZipFile

EXTENSION_ID = "ancejogfclhniebjlldoibabhaihdcme"
PACKAGE = "notepad-for-chrome.zip"
PREFIX = "Notepad for Chrome/"
BASELINE_SHA256 = "881e965d4f4719a3ff1967320fe87dd2806987ade95b9299e620976978ae718f"
BASELINE_COMMIT = "8bed8e57f371f1be239593903bb7efc4b32f621a"


def require(ok, reason):
    if not ok:
        raise SystemExit(reason)


def download(url):
    request = Request(url, headers={"User-Agent": "Notepad-Mac-Setup"})
    with urlopen(request, timeout=20) as response:
        return response.read()


def release():
    try:
        url = "https://api.github.com/repos/OsanGen/notepad/contents/" + PACKAGE + "?ref=main"
        info = json.loads(download(url))
        require(info["type"] == "file" and info["encoding"] == "base64", "Unexpected release format.")
        data = base64.b64decode("".join(info["content"].split()), validate=True)
        header = ("blob %d\0" % len(data)).encode()
        require(hashlib.sha1(header + data).hexdigest() == info["sha"], "GitHub file verification failed.")
        return data
    except URLError:
        url = "https://raw.githubusercontent.com/OsanGen/notepad/" + BASELINE_COMMIT + "/" + PACKAGE
        data = download(url)
        require(hashlib.sha256(data).hexdigest() == BASELINE_SHA256, "Fallback checksum failed.")
        print("Using the verified 0.4.7 release because the release lookup was unavailable.")
        return data


def version(manifest):
    key = base64.b64decode(manifest.get("key", ""), validate=True)
    digits = hashlib.sha256(key).hexdigest()[:32]
    actual = digits.translate(str.maketrans("0123456789abcdef", "abcdefghijklmnop"))
    require(manifest.get("name") == "Notepad" and actual == EXTENSION_ID, "This is a different extension.")
    parts = [int(x) for x in manifest["version"].split(".")]
    require(1 <= len(parts) <= 4, "Invalid Chrome version.")
    return tuple(parts + [0] * (4 - len(parts)))


def install(target, data):
    with ZipFile(io.BytesIO(data)) as archive:
        files = {}
        for entry in archive.infolist():
            name = entry.filename[len(PREFIX):]
            require(entry.filename.startswith(PREFIX) and name and name == Path(name).name
                    and not name.startswith(".") and name not in files, "Unexpected archive member.")
            files[name] = archive.read(entry)
    manifest = json.loads(files["manifest.json"])
    new = version(manifest)
    require(new >= (0, 4, 7, 0), "The download predates the 0.4.7 draft recovery update.")
    if new == (0, 4, 7, 0):
        require(hashlib.sha256(data).hexdigest() == BASELINE_SHA256, "0.4.7 checksum failed.")
    require(manifest["side_panel"]["default_path"] in files
            and manifest["background"]["service_worker"] in files, "Missing Chrome entry point.")
    if target.exists():
        require(target.is_dir() and not target.is_symlink(), "Choose the actual extension folder.")
        prior = target / "manifest.json"
        if prior.exists():
            require(prior.is_file() and not prior.is_symlink(), "Unexpected installed manifest.")
            if version(json.loads(prior.read_bytes())) > new:
                print("A newer Notepad is already installed. Leaving it in place.")
                return
        else:
            require(not any(target.iterdir()), "This folder contains unrelated files.")
    with tempfile.TemporaryDirectory(dir=target.parent, prefix=".notepad-stage-") as work:
        staged = Path(work) / "extension"
        staged.mkdir()
        for name, contents in files.items():
            (staged / name).write_bytes(contents)
        if not target.exists():
            staged.rename(target)
        else:
            previous = {}
            for name, contents in files.items():
                dest = target / name
                require(not dest.is_symlink() and (not dest.exists() or dest.is_file()),
                        "Unexpected installed file: " + name)
                old = dest.read_bytes() if dest.exists() else None
                if old != contents:
                    previous[name] = old
            if not previous:
                print("Already installed and verified:", manifest["version"], target)
                return
            backup = Path(tempfile.mkdtemp(dir=target.parent, prefix=".notepad-code-backup-"))
            for name, old in previous.items():
                if old is not None:
                    (backup / name).write_bytes(old)
            replaced = []
            try:
                # New assets first, then entry pages, then the Chrome manifest.
                for name in sorted(previous, key=lambda n: (n == "manifest.json", n.endswith(".html"), n)):
                    os.replace(staged / name, target / name)
                    replaced.append(name)
                require(all((target / n).read_bytes() == b for n, b in files.items()), "Install verification failed.")
            except BaseException:
                for name in reversed(replaced):
                    if previous[name] is None:
                        (target / name).unlink()
                    else:
                        os.replace(backup / name, target / name)
                raise
            print("Previous extension files:", backup)
    require(all((target / n).read_bytes() == b for n, b in files.items()), "File verification failed.")
    print("Installed and verified Notepad", manifest["version"], "in", target)


if __name__ == "__main__":
    require(len(sys.argv) == 2, "Pass exactly one extension folder.")
    folder = Path(sys.argv[1]).expanduser()
    require(folder.is_absolute(), "Use the full target path.")
    package = release()
    folder.parent.mkdir(parents=True, exist_ok=True)
    fd = os.open(folder.parent, os.O_RDONLY)
    try:
        fcntl.flock(fd, fcntl.LOCK_EX)
        install(folder, package)
    finally:
        os.close(fd)
```
