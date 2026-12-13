"""Regression coverage for the CBAM display, historical evidence and decision gates."""
import json
import shutil
import subprocess
import sys
import tempfile
import unittest
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'scripts'))
import cbam_windows as windows
import ensure_cbam_research as research


class DecisionTests(unittest.TestCase):
    def test_adjacent_completed_pairs_only(self):
        rows = [dict(week_start=(date(2026, 1, 5) + i * timedelta(days=7)).isoformat(),
                     complete=True, price=p, volume=10, auctions=4)
                for i, p in enumerate([77]*24+[89, 90, 85.17, 88.04, 86.03])]
        pairs = windows.replay_pairs(rows)
        self.assertEqual(len(pairs), 2)
        self.assertEqual(pairs[0]['score'], 63.1)
        self.assertEqual(pairs[0]['direction'], 'current_cheaper')
        self.assertEqual(pairs[0]['history_lower'], 24)
        self.assertEqual(pairs[1]['direction'], 'next_cheaper')
        rows[27]['complete'] = False
        self.assertEqual(windows.replay_pairs(rows), [])
        self.assertEqual(windows.replay_pairs(rows[:27] + rows[28:]), [])

    def test_only_dated_public_notes_are_archived(self):
        now = datetime(2026, 12, 13, tzinfo=timezone.utc)
        note = dict(meta=dict(status='research_note', updated_at='2026-11-29T11:00:00+00:00',
                              public_data_date='2026-11-27', research_completed=True),
                    overlay_score=None, headline='Public rule', summary='Summary',
                    sources=['https://eur-lex.europa.eu/'], bullets=['A'])
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp)/'notes'/'archive.json'
            for bad in [{}, dict(note, overlay_score=1), dict(note,sources=[]),
                        dict(note, meta=dict(note['meta'], status='public_only_fallback'))]:
                research.archive_note(bad, now, path)
            self.assertFalse(path.exists())
            research.archive_note(note, now, path)
            research.archive_note(note, now, path)
            self.assertEqual(len(json.loads(path.read_text())), 1)
            research.archive_note(dict(note, summary='New rule'), now, path)
            self.assertEqual(len(json.loads(path.read_text())), 2)

    @unittest.skipUnless(shutil.which('node'), 'node required to run browser model tests')
    def test_browser_decision_contract(self):
        subprocess.run(['node', 'tests/cbam_decision.test.js'], cwd=ROOT, check=True)
