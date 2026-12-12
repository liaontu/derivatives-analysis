"""Read-only offline drill for the public 2026-12-11 snapshot. Run from the pinned checkout."""
from datetime import date
from hashlib import sha256
from pathlib import Path
import json
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from automation.derivatives import warrant_journal, warrant_lab
from scripts.insight_evidence import desk_ledger

DATA = ROOT/'data/derivatives'
DAY = '2026-12-11'


def load(name):
    return json.loads((DATA/(name+'.json')).read_bytes())


def require(condition, message):
    if not condition:
        raise ValueError(message)


def verify():
    # Source commit 027636b5df0d1d07d6466d6b212c0ad54c9cd5cc, public warrant-lab.json.
    raw = (ROOT/'scripts/insight_testdata/prior_20261209.json').read_bytes()
    require(sha256(raw).hexdigest() == '93219d4d7713bc450d5a35f9a2b0a8f0a0abea9ed401d4f774cb11717aced8a9', 'Prior snapshot mismatch')
    previous, reference = json.loads(raw), load('warrant-lab')
    warrant_lab.validate(previous)
    warrant_lab.validate(reference)
    entry = reference['journal'][-1]
    require(entry['marketDate']==DAY and entry['sha256']=='2fbe6a0a916730c25e234f96606bdbb3ffe54101ae349010deb9923699a7a81b',
            'Use the pinned checkout with the original 2026-12-11 data')
    prices = sorted(warrant_journal.read(DATA/'warrants.json')['rows'], key=lambda row:row['code'])
    calendar = warrant_lab.load_calendar(DATA)
    # Archive the original TWSE observations separately from later corrections to the same daily report.
    original = (ROOT/'scripts/insight_testdata/focus_20261211.json').read_bytes()
    require(sha256(original).hexdigest()=='dda78e380427fb124e3f322624f5dc369989ad6e98668b0d7aba2ed815ce856d', 'Original focus evidence mismatch')
    args = (prices, {r['id']:r for r in reference['sources']}, json.loads(original), entry['at'], date.fromisoformat(DAY), calendar)
    result = warrant_lab.build_lab(previous, *args)
    require(result['accounts']==reference['accounts'] and result['stateSha256']==reference['stateSha256'], 'Account mismatch')
    require(result['journal'][-1]['inputSha256']==entry['inputSha256'], 'Input mismatch')
    require(warrant_lab.build_lab(result,*args)['journal']==result['journal'], 'Duplicate entry')
    ranks=[]
    report,_ = warrant_journal.build(DATA,calendar,ranks)
    published = load('daily-reports/warrant-journal/'+DAY)
    require(warrant_journal.digest(report)==published['revision'] and len(ranks)==published['summary']['candidates'], 'Daily report mismatch')
    evidence = desk_ledger(DATA)
    pending = [x for x in evidence['exits']['adaptive'] if x['code']=='079364']
    require(len(pending)==18 and pending[-1]['days']==23 and pending[-1]['limit']==0, 'Exit history mismatch')
    return dict(date=DAY, priorDay=previous['lastMarketDate'], accounts=len(result['accounts']),
                inputHash=entry['inputSha256'], accountHash=result['stateSha256'], journalRevision=published['revision'],
                candidates=len(ranks), exitSessions=len(pending), datesWithoutJournal=[r['date'] for r in pending if not r['hash']],
                registeredCandidates=len(evidence['windows']), entriesAddedOnRetry=0)


if __name__=='__main__':
    print(json.dumps(verify(),indent=2))
