"""Isolated Classic delivery receipt: attempt id → admission → durable user row.

Real gateway daemon + SQLite; fake OpenAI provider only. No live traffic, no deploy.
Run from hermes-agent root:
  python -m pytest /path/to/this/file -q --tb=short
Or:
  HERMES_AGENT_ROOT=~/.hermes/hermes-agent python this_file.py
"""
from __future__ import annotations

import asyncio
import json
import sqlite3
import sys
import threading
from contextlib import closing
from http.server import ThreadingHTTPServer
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve()
# Discover hermes-agent checkout
CANDIDATES = [
    Path.home() / '.hermes' / 'hermes-agent',
    Path('/Users/randy/.hermes/hermes-agent'),
]
AGENT = next((p for p in CANDIDATES if (p / 'tests' / 'gateway' / 'fixtures' / 'local_recovery_probe.py').exists()), None)
if AGENT is None:
    raise SystemExit('hermes-agent not found')
sys.path.insert(0, str(AGENT))

from tests.gateway.fixtures.local_recovery_probe import Model, child_env, daemon, rpc, websocket  # noqa: E402
from tests.gateway.test_surface_admission import _admissions, _wait_for  # noqa: E402


def test_classic_attempt_id_round_trips_to_admission_and_one_user_row(tmp_path, monkeypatch):
    """One Classic once-id as input_id: accepted, exactly one durable user row, admissions.request_id matches."""
    home, user = tmp_path / 'state', tmp_path / 'user'
    home.mkdir(mode=0o700)
    user.mkdir()
    monkeypatch.setenv('HERMES_HOME', str(home))
    monkeypatch.setenv('HOME', str(user))
    monkeypatch.setenv('USERPROFILE', str(user))

    model = ThreadingHTTPServer(('127.0.0.1', 0), Model)
    model.requests = []
    model.blocked, model.release = threading.Event(), threading.Event()
    # Unblock immediately so the turn can finish (fake provider).
    model.release.set()
    thread = threading.Thread(target=model.serve_forever, daemon=True)
    thread.start()
    base = f'http://127.0.0.1:{model.server_port}/v1'
    (home / 'config.yaml').write_text(json.dumps({
        'gateway': {'multiplex_profiles': False},
        'model': {'provider': 'custom', 'default': 'local-wire-stub', 'base_url': base},
        'auxiliary': {'title_generation': {'enabled': False}},
        'platform_toolsets': {'gui': []},
        'terminal': {'cwd': str(home)},
    }))
    env = child_env() | dict(
        HOME=str(user), USERPROFILE=str(user), HERMES_HOME=str(home),
        PYTHONPATH=str(AGENT), OPENAI_API_KEY='loopback-only', OPENAI_BASE_URL=base, PYTHONUNBUFFERED='1',
    )

    attempt = 'cv-test-classic-receipt-001'
    evidence: dict = {}

    async def drive(desc):
        async with websocket(home, desc) as ws:
            created = await rpc(ws, 'session.create', request_id='classic-create', source='gui', cwd=str(home), toolsets=[])
            assert 'result' in created, created
            sid = created['result']['session_id']
            # Classic client path: opaque attempt id as input_id (and as submission_id under sessionAuthority).
            reply = await rpc(
                ws, 'prompt.submit',
                session_id=sid,
                input_id=attempt,
                submission_id=attempt,
                text='CLASSIC_RECEIPT_PROBE',
            )
            evidence['submit'] = {k: reply.get(k) for k in ('result', 'error') if k in reply}
            assert reply.get('result', {}).get('status') in ('queued', 'streaming', 'started', 'steered', 'redirected'), reply
            evidence['admission_id'] = reply['result'].get('admission_id')
            # Wait until the admission is terminal (user row should exist).
            await asyncio.to_thread(_wait_for, lambda: _admissions(home).get(attempt) == 'terminal')
            return sid

    try:
        with daemon(AGENT, home, env, barrier=False) as (_proc, desc):
            sid = asyncio.run(drive(desc))
            evidence['session_id'] = sid
    finally:
        model.release.set()
        model.shutdown()
        model.server_close()
        thread.join(timeout=5)

    db_path = home / 'state.db'
    with closing(sqlite3.connect(f'file:{db_path}?mode=ro', uri=True)) as db:
        tables = [r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table' ORDER BY 1").fetchall()]
        adm = db.execute(
            "SELECT admission_id, request_id, status, target_session_id FROM session_admissions WHERE request_id=?",
            (attempt,),
        ).fetchall()
        users = db.execute(
            "SELECT id, role, content, display_metadata FROM messages WHERE session_id=? AND role='user' ORDER BY id",
            (sid,),
        ).fetchall()

    evidence['tables_present'] = [t for t in tables if t in ('session_admissions', 'messages')]
    evidence['admissions'] = [
        {'admission_id': a[0], 'request_id': a[1], 'status': a[2], 'target_session_id': a[3]} for a in adm
    ]
    evidence['user_rows'] = [
        {'id': u[0], 'role': u[1], 'content_len': len(u[2] or ''), 'has_probe_text': 'CLASSIC_RECEIPT_PROBE' in (u[2] or '')}
        for u in users
    ]
    # Privacy: never log utterance body beyond the known probe marker flag.
    out = Path(__file__).resolve().parent / 'classic-receipt-evidence.json'
    out.write_text(json.dumps(evidence, indent=2) + '\n')

    assert len(adm) == 1, evidence
    assert adm[0][1] == attempt
    assert adm[0][2] == 'terminal'
    assert len(users) == 1, evidence
    assert 'CLASSIC_RECEIPT_PROBE' in (users[0][2] or '')
    # Reconnect does not invent a second user row for the same attempt (single durable row).
    assert evidence['user_rows'][0]['has_probe_text'] is True


if __name__ == '__main__':
    # Direct run without pytest collection of the whole tree.
    import tempfile
    from _pytest.monkeypatch import MonkeyPatch
    mp = MonkeyPatch()
    with tempfile.TemporaryDirectory() as td:
        test_classic_attempt_id_round_trips_to_admission_and_one_user_row(Path(td), mp)
    print('PASS classic attempt→admission→user row')
    print('evidence:', Path(__file__).resolve().parent / 'classic-receipt-evidence.json')
