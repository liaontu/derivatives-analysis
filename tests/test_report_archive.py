import json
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


def test_safe_archive_paths():
    with pytest.raises(ValueError):
        obsolete({"latest":{},"items":[{"id":"../../secret","archiveState":"superseded"}]})
