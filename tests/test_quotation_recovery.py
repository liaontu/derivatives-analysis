import pytest
from automation.derivatives import warrant_liquidity as q

DAY='2026-12-22'
def stamps(day):
    return f'<span id="LastUpdate1">{day}</span><span id="StarredLastUpdate1">{day}</span>'

def simulate(monkeypatch,pages,ids=('9200','9800')):
    client=q.Client()
    trace=[]
    def enter():
        trace.append('entry')
        client.needs_entry=False
        return ids
    def export(value,day):
        trace.append(value)
        page=next(pages)
        if isinstance(page,Exception):raise page
        q.check_dates(page,day)
        return b'validated'
    monkeypatch.setattr(client,'enter',enter)
    monkeypatch.setattr(client,'export',export)
    monkeypatch.setattr(q.time,'sleep',lambda _:None)
    enter()
    return client,trace

def test_query_refreshes_on_absent_marker(monkeypatch):
    c,t=simulate(monkeypatch,iter(['unavailable',stamps(DAY)]))
    deadline=c.deadline
    assert c.query('9200',DAY)==b'validated'
    assert t==['entry','9200','entry','9200'] and c.deadline==deadline

def test_persistent_error_does_not_poison_next_issuer(monkeypatch):
    c,t=simulate(monkeypatch,iter([q.QuotationServiceError('error document'),stamps(DAY)*2,stamps(DAY)]))
    with pytest.raises(q.QuotationServiceError,match='markers'):c.query('9200',DAY)
    assert c.query('9800',DAY)==b'validated'
    assert t==['entry','9200','entry','9200','entry','9800']

def test_real_late_day_does_not_retry(monkeypatch):
    c,t=simulate(monkeypatch,iter([stamps('2026-12-21')]))
    with pytest.raises(q.QuotationDateMismatch):c.query('9200',DAY)
    assert t==['entry','9200']

def test_transport_retry_enters_again_and_rechecks_issuer(monkeypatch):
    c,t=simulate(monkeypatch,iter([TimeoutError()]),ids=('9800',))
    with pytest.raises(TimeoutError):c.query('9200',DAY)
    with pytest.raises(ValueError,match='Issuer list'):c.query('9200',DAY)
    assert t==['entry','9200','entry']

def test_deadline_spares_publication_time():
    c=q.Client()
    c.deadline=0
    c.new_session()
    with pytest.raises(ValueError,match='time budget'):c.request(q.URL)
