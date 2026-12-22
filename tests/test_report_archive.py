import json
import subprocess
import pytest
from scripts.report_archive import DATA, pack, restore, stage, obsolete


def test_cold_storage_roundtrip(tmp_path, monkeypatch):
    folder = tmp_path / DATA
    folder.mkdir(parents=True)
    index = {"latest":{"daily":"new"},"items":[{"id":"old","archiveState":"superseded"},
                                             {"id":"new","archiveState":"current"}]}
    folder.with_suffix(".json").write_text(json.dumps(index))
    (folder / "old.json").write_bytes(b'{"id":"old"}')
    (folder / "old.html").write_bytes(b"dated edition")
    vault = tmp_path / "vault"
    assert pack(tmp_path, vault)[1]["added"] == 1
    assert pack(tmp_path, vault)[1]["added"] == 0
    out = tmp_path / "restored"
    assert restore(tmp_path, out, vault) == 2
    assert restore(tmp_path, out, vault) == 0
    assert (out / "old.json").read_bytes() == (folder / "old.json").read_bytes()
    assert not (out / "new.json").exists()
    (out / "old.html").write_bytes(b"do not replace")
    with pytest.raises(ValueError, match="differs"):
        restore(tmp_path, out, vault)
    path = next(vault.glob("*.zip"))
    path.write_bytes(path.read_bytes()[:-1])
    with pytest.raises(ValueError, match="hash"):
        restore(tmp_path, out, vault)
    monkeypatch.delenv("GITHUB_ACTIONS", raising=False)
    with pytest.raises(ValueError, match="CI archive"):
        stage(tmp_path)


def test_pinned_editions_and_media(tmp_path):
    from io import BytesIO
    from zipfile import ZipFile
    from scripts.report_archive import RECEIPT, EDITIONS, MEDIA, SOURCE, digest, hydrate
    folder = tmp_path / DATA
    folder.mkdir(parents=True)
    folder.with_suffix(".json").write_text(json.dumps(
        {"latest": {"daily": "new"}, "items": [{"id": "old", "archiveState": "superseded"}]}))
    assets = {}
    image = "media/first/file.mp4"
    for name, entries in [(EDITIONS, {(DATA / "old.json").as_posix(): b'{"id":"old"}',
                                      (DATA / "old.html").as_posix(): b"content"}),
                          (MEDIA, {image: b"video"})]:
        data = BytesIO()
        with ZipFile(data, "w") as z:
            for k, v in entries.items():
                z.writestr(k, v)
        raw = data.getvalue()
        (tmp_path / name).write_bytes(raw)
        assets[name] = {"bytes": len(raw), "sha256": digest(raw),
                        "members": {k: [len(v), digest(v)] for k, v in entries.items()}}
    receipt = tmp_path / RECEIPT
    receipt.parent.mkdir()
    receipt.write_text(json.dumps({"version": 1, "source": SOURCE, "assets": assets}))
    assert pack(tmp_path, tmp_path / "vault")[1]["added"] == 0
    assert hydrate(tmp_path, cache=tmp_path, destination=tmp_path / "copy") == 2
    assert (tmp_path / "copy/old.html").read_bytes() == b"content"
    assert not (folder / "old.html").exists()
    assert hydrate(tmp_path, cache=tmp_path) == 2
    assert not (tmp_path / image).exists()
    original = (tmp_path / MEDIA).read_bytes()
    (tmp_path / MEDIA).write_bytes(original + b"x")
    with pytest.raises(ValueError, match="checksum"):
        hydrate(tmp_path, media=True, cache=tmp_path)
    (tmp_path / MEDIA).write_bytes(original)
    assert hydrate(tmp_path, media=True, cache=tmp_path) == 1
    assert (tmp_path / image).read_bytes() == b"video"
    assert hydrate(tmp_path, media=True, cache=tmp_path) == 0
    (tmp_path / image).write_bytes(b"changed")
    with pytest.raises(ValueError, match="differs"):
        hydrate(tmp_path, media=True, cache=tmp_path)
    assets[MEDIA]["members"]["../file.mp4"] = assets[MEDIA]["members"].pop(image)
    receipt.write_text(json.dumps({"version": 1, "source": SOURCE, "assets": assets}))
    with pytest.raises(ValueError, match="media"):
        hydrate(tmp_path, media=True, cache=tmp_path)


def test_safe_archive_paths():
    with pytest.raises(ValueError):
        obsolete({"latest":{},"items":[{"id":"../../secret","archiveState":"superseded"}]})


def test_archive_rebases_over_concurrent_code_without_orphaning_reports(tmp_path, monkeypatch):
    def git(*args):
        return subprocess.check_output(["git", "-c", "user.name=Fixture", "-c",
            "user.email=fixture@example.invalid", "-c", "core.autocrlf=false",
            *args], cwd=tmp_path, stderr=subprocess.STDOUT).decode().strip()
    git("init", "-b", "main")
    folder = tmp_path / DATA
    folder.mkdir(parents=True)
    live = {"latest":{"daily":"old"},"items":[{"id":"old","archiveState":"current"}]}
    folder.with_suffix(".json").write_text(json.dumps(live))
    originals = {"old.json":b'{"id":"old"}',"old.html":b"earlier edition"}
    for n, content in originals.items():
        (folder/n).write_bytes(content)
    git("add", "data")
    git("commit", "-m", "earlier edition")
    git("checkout", "-b", "collector")
    live["latest"]["daily"] = "new"
    live["items"][0]["archiveState"] = "superseded"
    live["items"].append({"id":"new","archiveState":"current"})
    folder.with_suffix(".json").write_text(json.dumps(live))
    (folder/"new.json").write_bytes(b'{"id":"new"}')
    (folder/"new.html").write_bytes(b"current")
    git("add", "data")
    for key, value in {"GITHUB_WORKSPACE":str(tmp_path), "GITHUB_ACTIONS":"true",
                       "GITHUB_REPOSITORY":"liaontu/derivatives-analysis",
                       "GITHUB_REF":"refs/heads/main"}.items():
        monkeypatch.setenv(key,value)
    stage(tmp_path)
    git("commit", "-m", "publish new edition")
    (folder/"unrelated.txt").write_bytes(b"preserve")
    git("checkout", "main")
    (tmp_path/"update.py").write_text("# simultaneous code deployment")
    git("add", "update.py")
    git("commit", "-m", "code deployment")
    git("checkout", "collector")
    git("rebase", "main")
    assert (tmp_path/"update.py").is_file()
    assert (folder/"unrelated.txt").read_bytes()==b"preserve"
    assert (folder/"new.html").read_bytes()==b"current"
    assert not git("ls-files", ".report-check-*")
    assert restore(tmp_path,folder,tmp_path/"report-vault")==2
    for n, content in originals.items():
        assert (folder/n).read_bytes()==content
        assert next(tmp_path.glob(".report-check-*/"+n)).read_bytes()==content
