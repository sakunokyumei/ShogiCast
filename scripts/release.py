"""Build a source archive from an explicit manifest. No git checkout required."""
import json
import re
import shutil
import subprocess
from hashlib import sha256
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

ROOT = Path(__file__).resolve().parents[1]
ARCHIVE = ROOT / "shogi-cast-source.zip"
HTML = ROOT / "shogi-cast.html"


def main():
    version = json.loads((ROOT / "package.json").read_text(encoding="utf-8"))["version"]
    lock = json.loads((ROOT / "package-lock.json").read_text(encoding="utf-8"))
    if not re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+(?:[-+][0-9A-Za-z.+-]+)?", version) or \
            version != lock["version"] or version != lock["packages"][""]["version"]:
        raise ValueError("Check package version against lock file")
    manifest = ROOT / "scripts/release-files.txt"
    names = manifest.read_text(encoding="utf-8").splitlines()
    if not names or len(set(names)) != len(names):
        raise ValueError("Empty or duplicate archive entries")
    paths = {}
    for name in sorted(names):
        path = ROOT / name
        if ("\\" in name or path.resolve() != path or not path.is_relative_to(ROOT)
                or path.relative_to(ROOT).as_posix() != name or not path.is_file()
                or any(p in (".git", ".studio", "node_modules", "test-results") or
                       p.startswith(".env") for p in Path(name).parts)):
            raise ValueError(f"Invalid release input: {name}")
        paths[name] = path
    for folder, pattern in (("src", "*.ts"), ("tests", "*.ts"), ("scripts", "*.mjs")):
        for path in (ROOT / folder).rglob(pattern):
            if "node_modules" not in path.parts and path.relative_to(ROOT).as_posix() not in paths:
                raise ValueError(f"Review new source before adding to manifest: {path}")
    if (ROOT / "docs/app.min.js").read_text(encoding="utf-8").replace("</script", "<\\/script") not in HTML.read_text(encoding="utf-8"):
        raise ValueError("Rebuild standalone HTML before packaging")
    temp = ARCHIVE.with_suffix(".zip.tmp")
    with ZipFile(temp, "w") as archive:
        for name, path in paths.items():
            entry = ZipInfo(name, (2026, 1, 1, 0, 0, 0))
            entry.create_system = 3
            entry.external_attr = (0o100755 if name == "scripts/cli.mjs" else 0o100644) << 16
            data = path.read_bytes()
            if name.endswith(".cmd"):
                data = data.replace(b"\r\n", b"\n").replace(b"\n", b"\r\n")
            archive.writestr(entry, data, compress_type=ZIP_DEFLATED, compresslevel=9)
    with ZipFile(temp) as archive:
        if archive.testzip() or set(archive.namelist()) != set(names):
            raise ValueError("Archive verification failed")
    temp.replace(ARCHIVE)
    hashes = "".join(f"{sha256(path.read_bytes()).hexdigest()}  {path.name}\n"
                     for path in (ARCHIVE, HTML))
    (ROOT / "SHA256SUMS").write_bytes(hashes.encode("ascii"))
    folder = ROOT / "releases" / f"v{version}-{hashes[:12]}"
    folder.mkdir(parents=True, exist_ok=True)
    for artifact in (ARCHIVE, HTML, ROOT / "SHA256SUMS"):
        dest = folder / artifact.name
        shutil.copyfile(artifact, dest)
        if dest.read_bytes() != artifact.read_bytes():
            raise ValueError(f"Copy verification failed: {dest}")
    info = {"version": version, "baseCommit": None, "modified": None}
    if (ROOT / ".git").exists() and shutil.which("git"):
        def git(*args):
            return subprocess.check_output(["git", *args], cwd=ROOT).strip()
        info["baseCommit"] = git("rev-parse", "HEAD").decode("ascii")
        info["modified"] = bool(git("status", "--porcelain"))
    (folder / "build-info.json").write_text(json.dumps(info, indent=2) + "\n", encoding="utf-8")
    print(folder)
    print(hashes, end="")


if __name__ == "__main__":
    main()
