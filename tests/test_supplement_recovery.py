from urllib.error import HTTPError

import pytest

from automation.derivatives import supplement_sources as src, supplement_actions as actions


@pytest.mark.parametrize("error,second,expected", [
    (525, None, 'ok'), (None, None, 'ok'), (503, 525, 'retained'),
    (403, None, 'retained'), (429, None, 'retained'), (401, None, 'retained'),
    (404, None, 'retained'), ('schema', None, 'retained')
])
def test_deferred_reference_only_retries_transport(tmp_path, monkeypatch, error, second, expected):
    calls = []
    def blank(*args):
        return []
    for name in ['roster','adjustments','adjusted_contracts','fees','latest_settlement',
                 'parse_settlements','exrights','otc_prices']:
        monkeypatch.setattr(src, name, blank)
    def corporate(raw, market):
        if raw == b'bad':
            raise ValueError("schema")
        return [{'code':'1234'}]
    monkeypatch.setattr(src,'companies',corporate)
    monkeypatch.setattr(actions,'collect_all',blank)
    class Fake:
        def get(self, url, params, fresh, *, attempts=3):
            if url.endswith('mopsfin_t187ap03_O'):
                calls.append((url, attempts))
                if len(calls)==1:
                    if error is None: raise TimeoutError()
                    if error=='schema': return b'bad',{}
                    raise HTTPError(url,error,'first',{},None)
                if second: raise HTTPError(url,second,'last',{},None)
            return b'ok',{}
        def accept(self, evidence):
            pass
    key='companies-TPEX'
    src.h.save(tmp_path/'market-supplement.json',{'documents':{key:{'path':'old','status':'ok'}}})
    report=src.run(tmp_path,'2026-12-21','2026-12-21',Fake(),'2026-12-22T10:00:00Z')
    retry=error in (None,525,503)
    assert [c[1] for c in calls]==([3,1] if retry else [3])
    assert len({c[0] for c in calls})==1
    assert report['documents'][key]['status']==expected
    assert len([s for s in report['sources'] if s['id']==key])==1
    assert len(report['retries'])==int(retry)
    assert (report['status']=='ok')==(expected=='ok')
    assert len(list((tmp_path/'market-supplement/failures').glob('companies-TPEX-*.json')))==1+int(second is not None)
    if expected=='retained':
        assert report['documents'][key]['path']=='old'
        assert len([s for s in report['errors'] if s['id']==key])==1
