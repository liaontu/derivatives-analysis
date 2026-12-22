from datetime import date
import json
import pytest

from automation.derivatives import market_history as history, warrant_lab as lab, check_status


def test_shared_day_does_not_create_six_us_gaps(tmp_path):
    data = {'checkedAt': '2026-12-21T18:02:00Z', 'feeds': {}}
    for key in history.NAMES:
        through = ('2026-12-16' if key in history.COT_DATASETS else
                   '2026-12-18' if key.startswith('us-') else '2026-12-21')
        data['feeds'][key] = {day: {} for day in history.expected_days(tmp_path, key, '2026-12-16', through)}
    history.coverage(tmp_path, data, '2026-12-16', '2026-12-21')
    assert data['status'] == 'ok'
    assert sum(row['notYetDue'] == ['2026-12-21'] for row in data['coverage']) == 6
    data['checkedAt'] = '2026-12-21T23:00:00Z'
    history.coverage(tmp_path, data, '2026-12-16', '2026-12-21')
    assert {r['id'] for r in data['coverage'] if r['missingDates']} == {'us-options', 'us-futures'}
    data['checkedAt'] = '2026-12-23T20:30:00Z'
    history.coverage(tmp_path, data, '2026-12-16', '2026-12-21')
    assert sum(bool(r['missingDates']) for r in data['coverage']) == 6
    del data['feeds']['us-options']['2026-12-17']
    data['checkedAt'] = '2026-12-21T18:02:00Z'
    history.coverage(tmp_path, data, '2026-12-16', '2026-12-21')
    assert next(r for r in data['coverage'] if r['id']=='us-options')['missingDates'] == ['2026-12-17']


@pytest.mark.parametrize('day,time,source,reason', [
    ('22','02:02','21','preopen'), ('22','16:29','21','prepublication'),
    ('22','16:30','21','overdue'), ('22','02:02','18','overdue'),
    ('22','02:02','22','preopen'), ('22','17:00','23','future'), ('25','18:00','24','closed')
])
def test_paper_clock_does_not_change_accounts(tmp_path, day, time, source, reason):
    feeds = {k: {'date':'2026-12-'+source,'status':'ok'} for k in lab.SOURCES}
    result = lab.build_lab(None, [], feeds, None, '2026-12-'+day+'T'+time+':00+08:00', date(2026,12,int(day)))
    assert result['waitReason'] == reason and not result['journal'] and result['dayCount'] == 0
    if reason == 'preopen':
        (tmp_path/'warrant-lab.json').write_text(json.dumps(result))
        receipt = check_status.record(tmp_path,'market',{'lab':'success'},'88','2026-12-21T18:02:00Z')
        assert receipt['outcome'] == 'waiting' and receipt['coverage']['verified'] == 0
        assert receipt['modules']['lab']['lastSuccessAt'] is None and receipt['notices'] == []


def test_mixed_and_retained_sources_take_priority_over_clock():
    feeds = {k: {'date':'2026-12-21','status':'ok'} for k in lab.SOURCES}
    for status,expected in [('ok','date-mismatch'),('retained','source-failure')]:
        feeds['twse-volume'] = {'date':'2026-12-18','status':status}
        result = lab.build_lab(None, [], feeds, None, '2026-12-22T02:02:00+08:00', date(2026,12,22))
        assert result['waitReason'] == expected and not result['journal']
