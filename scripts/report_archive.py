"""Lossless storage for superseded futures/option reports. No local file deletion."""
from pathlib import Path
import argparse
import hashlib
import json
import os
import re
import subprocess
from io import BytesIO
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED

DATA = Path("data/derivatives/derivative-reports")
VAULT = Path("report-vault")
MAX = 12 * 1024**2
ID = re.compile(r"[a-zA-Z0-9_-]{1,150}")


def digest(raw):
    return hashlib.sha256(raw).hexdigest()


def obsolete(index):
    current = set(index["latest"].values())
    result = set()
    for row in index["items"]:
        name = row["id"]
        if not ID.fullmatch(name):
            raise ValueError("Unsafe report identifier")
        if row.get("archiveState") == "superseded" and name not in current:
            result.add(name)
    return result


def check_pair(doc, name):
    report = json.loads(doc)
    if report.get("id") != name:
        raise ValueError("Report ID mismatch")


def read_pack(path, allowed):
    raw = path.read_bytes()
    if digest(raw) != path.stem:
        raise ValueError("Archive hash mismatch")
    with ZipFile(BytesIO(raw)) as z:
        seen = set()
        if len(z.infolist()) > 32:
            raise ValueError("Unexpected batch size")
        for entry in z.infolist():
            key, _, ext = entry.filename.rpartition(".")
            if (key not in allowed or ext not in ("json", "html") or entry.file_size > MAX
                    or entry.filename in seen):
                raise ValueError("Unexpected report member")
            seen.add(entry.filename)
            body = z.read(entry)
            if ext == "json":
                check_pair(body, key)
            yield entry.filename, body
        if any(key.rsplit(".", 1)[0] + "." + ext not in seen for key in seen for ext in ("html", "json")):
            raise ValueError("Incomplete pair")


def load_index(root):
    return json.loads((root / DATA.with_suffix(".json")).read_bytes())


def inventory(folder, allowed):
    seen = {}
    for path in sorted(folder.glob("*.zip")):
        if path.is_symlink():
            raise ValueError("Unexpected link")
        for name, body in read_pack(path, allowed):
            if name in seen:
                raise ValueError("Duplicate archived edition")
            seen[name] = digest(body)
    return seen


def pack(root, vault):
    allowed = obsolete(load_index(root))
    vault.mkdir(parents=True, exist_ok=True)
    known = inventory(vault, allowed)
    todo = sorted(key for key in allowed if key + ".json" not in known)
    raw_bytes = stored = 0
    for start in range(0, len(todo), 16):
        data = BytesIO()
        members = {}
        with ZipFile(data, "w") as archive:
            for key in todo[start:start+16]:
                for ext in ("json", "html"):
                    name = key + "." + ext
                    path = root / DATA / name
                    if path.is_symlink() or not 0 < path.stat().st_size <= MAX:
                        raise ValueError("Invalid report file")
                    body = path.read_bytes()
                    members[name] = digest(body)
                    raw_bytes += len(body)
                    archive.writestr(ZipInfo(name), body, compress_type=ZIP_DEFLATED, compresslevel=7)
        raw = data.getvalue()
        target = vault / (digest(raw) + ".zip")
        with target.open("xb") as stream:
            stream.write(raw)
        if members != {k: digest(v) for k, v in read_pack(target, allowed)}:
            raise ValueError("Pack roundtrip failed")
        known.update(members)
        stored += len(raw)
    return known, dict(added=len(todo), total=len(known)//2, inputBytes=raw_bytes, archiveBytes=stored)


def restore(root, destination, vault):
    if not vault.is_dir():
        return 0
    allowed = obsolete(load_index(root))
    destination.mkdir(parents=True, exist_ok=True)
    if destination.is_symlink():
        raise ValueError("Unexpected destination link")
    restored = 0
    for path in sorted(vault.glob("*.zip")):
        if path.is_symlink():
            raise ValueError("Unexpected link")
        for name, body in read_pack(path, allowed):
            target = destination / name
            if target.is_symlink():
                raise ValueError("Unexpected link")
            if target.exists():
                if target.read_bytes() != body:
                    raise ValueError("Existing report differs")
                continue
            with target.open("xb") as f:
                f.write(body)
            restored += 1
    return restored


def stage(root):
    # Only the disposable collector checkout may change its staging index.
    # Files remain available for local verification until the runner exits.
    if (os.getenv("GITHUB_ACTIONS") != "true" or os.getenv("GITHUB_REPOSITORY") != "liaontu/derivatives-analysis"
            or os.getenv("GITHUB_REF") != "refs/heads/main"
            or Path(os.environ["GITHUB_WORKSPACE"]).resolve() != root.resolve()):
        raise ValueError("CI archive staging requires the production collector")
    known, stats = pack(root, root / VAULT)
    paths = []
    for name, checksum in known.items():
        path = root / DATA / name
        if path.is_file():
            if path.is_symlink() or digest(path.read_bytes()) != checksum:
                raise ValueError("Original changed while archiving")
            paths.append((DATA/name).as_posix())
    if paths:
        subprocess.run(["git", "add", "--", str(VAULT)], cwd=root, check=True)
        subprocess.run(["git", "update-index", "--force-remove", "--stdin"], cwd=root,
                       input="".join(p+"\n" for p in paths), text=True, check=True)
    print(json.dumps(stats))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("action", choices=["pack", "restore", "stage"])
    parser.add_argument("--root", type=Path, default=Path.cwd())
    parser.add_argument("--vault", type=Path)
    parser.add_argument("--destination", type=Path)
    args = parser.parse_args()
    if args.action == "stage":
        stage(args.root)
    elif args.action == "restore":
        print(restore(args.root, args.destination or args.root / DATA, args.vault or args.root / VAULT))
    else:
        print(json.dumps(pack(args.root, args.vault or args.root / VAULT)[1]))
