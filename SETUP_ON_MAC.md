# Set up the free Notepad side panel on this Mac

For Codex on the destination Mac. Install the standard **Notepad** pin for the owner and verify it in Chrome. The notebook opens the hosted app inside the sidebar. Vault and Prompts open the owner's Daily Flow screens there. Ordinary app changes arrive when the panel is reopened online. This setup uses the public release package and requires no publisher account, payment, or GitHub sign-in.

1. Check the intended Chrome profile for **Notepad**, extension ID `ancejogfclhniebjlldoibabhaihdcme`. If that ID is already loaded unpacked, open its **Details** in Chrome and use its **actual registered folder**. If the current folder and contents are already up to date, keep the pin as it is. An older install may be in Downloads. If this is a new installation, use `~/Library/Application Support/OsanGen/Notepad/extension`. A separately named **Notepad QA** at 0.4.2 or earlier saved on that Mac. The updated QA pin can copy those notes into the shared notebook. Keep that pin and its original notes available. Install the standard release separately. Save an active draft before reloading an old panel.
2. Run the Python block below from a temporary file with the full target folder as its sole argument. It downloads the release, verifies its identity and installs its files. Keep an existing pin in the same directory to preserve its Chrome identity and storage. The script backs up just the files it replaces.
3. On an existing pin whose files changed, reload its card in `chrome://extensions` once. On a new installation, enable **Developer mode**, select **Load unpacked**, choose the installed folder and pin **Notepad**. Handle these steps for the owner wherever Chrome permits it. Ask for the specific Chrome confirmation only if manual input is required. [Chrome's local installation instructions](https://developer.chrome.com/docs/extensions/get-started/tutorial/hello-world#load-unpacked)
4. Click the pin and verify **New Note**, **Saved Notes**, **Vault** and **Prompts**. When signed in, Prompts should show **One-offs** and **Recycle** inside the panel. Vault should reach the normal Daily Flow sign-in or Duo gate. Use Back to return to Notepad. Stop at Duo. Report which steps you verified on this Mac.
5. Connect the owner's **existing notebook** before calling this Mac set up. On the device that already has the notes, use **Sync devices** and **Copy private link**. If that device is the updated QA pin and still has its old local library, choose **Start a shared notebook with my Mac notes** first. On this Mac, paste the link directly into the pin's **Connect notebook** screen, or open **Sync devices** if a different notebook is already open. Choose **Connect and bring my saved notes** if this Mac also has notes to keep. On a phone, the owner can open the same private link once in their usual browser. Keep the private link and note contents out of chat. If it must be supplied on this Mac, have the owner paste directly into Notepad.
6. Verify a saved note appears on both devices and an edit made on the second device returns to the first. Use an agreed test note or let the owner recognize an existing one. Report the pin version, pairing and cross-device verification separately. Drafts stay on the device where they were written.

For a future change to the Chrome extension files themselves, Codex can run this same installer again and reload the pin. Hosted notebook and Daily Flow changes use the installed pin as it is.

## Installer for Codex

For a fresh install, invoke the block as `python3 install_notepad.py "$HOME/Library/Application Support/OsanGen/Notepad/extension"`. For an existing release pin, pass the path Chrome shows for it.

If this Mac has no working Python 3, Codex can do the same one-time install with the built-in macOS tools. Download the [verified 0.4.3 release](https://raw.githubusercontent.com/OsanGen/notepad/832b2b7e19663d3cd04c8e24f65dfd7c16ef8062/notepad-for-chrome.zip) to a temporary directory using `/usr/bin/curl -fL`. Verify the SHA-256 with `/usr/bin/shasum -a 256`: `92ac19c0fc754f34391b038f13356cb1885db302ff7963dca277d6b14c82195d`. Stop if it differs. Extract with `/usr/bin/ditto -x -k`. The package folder is **Notepad for Chrome**. Apply steps 1 through 6, keeping the target folder in place, backing up any package files replaced and keeping unrelated files. Keep an existing newer release.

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
BASELINE_SHA256 = "92ac19c0fc754f34391b038f13356cb1885db302ff7963dca277d6b14c82195d"
BASELINE_COMMIT = "832b2b7e19663d3cd04c8e24f65dfd7c16ef8062"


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
        print("Using the verified 0.4.3 release because the release lookup was unavailable.")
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
    require(new >= (0, 4, 3, 0), "The release predates shared-notebook setup.")
    if new == (0, 4, 3, 0):
        require(hashlib.sha256(data).hexdigest() == BASELINE_SHA256, "0.4.3 checksum failed.")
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
