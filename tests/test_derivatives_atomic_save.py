from pathlib import Path

import pytest

from automation.derivatives import collect


@pytest.mark.parametrize('fault,limit,expected', [(5, 2, 3), (32, 1, 2), (33, 8, 5), (13, 1, 1)])
def test_atomic_publish_keeps_previous_snapshot(tmp_path, monkeypatch, fault, limit, expected):
    path = tmp_path / 'index.json'
    path.write_bytes(b'{}')
    other = tmp_path / 'index.tmp'
    other.write_bytes(b'in progress')
    original = Path.replace
    calls = []

    def replace(source, target):
        calls.append(source)
        assert path.read_bytes() == b'{}'
        if len(calls) <= limit:
            issue = PermissionError()
            issue.winerror = fault
            raise issue
        return original(source, target)

    monkeypatch.setattr(Path, 'replace', replace)
    monkeypatch.setattr(collect.time, 'sleep', lambda _: None)
    if limit >= expected:
        with pytest.raises(PermissionError):
            collect.save(path, {'n': 1})
        assert path.read_bytes() == b'{}'
    else:
        assert collect.save(path, {'n': 1})
        assert path.read_bytes() == b'{"n":1}'
    assert not collect.save(path, {'n': 1} if limit < expected else {})
    assert len(calls) == expected
    assert other.read_bytes() == b'in progress'
    assert list(tmp_path.glob('*.tmp')) == [other]
