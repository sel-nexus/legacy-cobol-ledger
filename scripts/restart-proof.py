"""Verify persistent customer, balance, journal and retry results around an external restart."""
import json
import sys
import uuid
import subprocess
import time
from pathlib import Path
from urllib.request import Request, urlopen

BASE = 'http://127.0.0.1:8088/api/v1'
STATE = Path('/tmp/ledger-restart-proof.json')


def call(path, body=None, token=None, key=None):
    """Send a real API request and decode its successful response."""
    headers = {'Content-Type': 'application/json'}
    if token:
        headers['Authorization'] = 'Bearer ' + token
    if key:
        headers['Idempotency-Key'] = key
    request = Request(BASE + path, data=json.dumps(body).encode() if body is not None else None, headers=headers)
    with urlopen(request, timeout=30) as response:
        return json.load(response)


if sys.argv[1] == 'verify':
    subprocess.run(['docker', 'compose', '-f', 'docker-compose.yml', 'up', '-d'], check=True)
    for attempt in range(30):
        try:
            with urlopen('http://127.0.0.1:8088/api/health', timeout=2) as response:
                assert response.status == 200
            break
        except Exception:
            time.sleep(1)
    else:
        raise RuntimeError('Compose application did not become ready')
    subprocess.run([sys.executable, __file__, 'before'], check=True)
    subprocess.run(['docker', 'compose', '-f', 'docker-compose.yml', 'restart', 'backend'], check=True)
    for attempt in range(30):
        try:
            with urlopen('http://127.0.0.1:8088/api/health', timeout=2) as response:
                assert response.status == 200
            break
        except Exception:
            time.sleep(1)
    else:
        raise RuntimeError('Restarted application did not become ready')
    subprocess.run([sys.executable, __file__, 'after'], check=True)
    sys.exit(0)

if sys.argv[1] == 'before':
    email = str(uuid.uuid4()) + '@example.com'
    user = call('/auth/register', {'name': 'Restart proof', 'email': email, 'password': 'LedgerDemo!2026'})
    token = call('/auth/login', {'email': email, 'password': 'LedgerDemo!2026'})['token']
    account = call('/accounts', {'label': 'Persistent'}, token)['id']
    key = str(uuid.uuid4())
    body = {'accountId': account, 'type': 'DEPOSIT', 'amount': '12.34', 'reference': uuid.uuid4().hex[:24]}
    result = call('/transactions', body, token, key)
    STATE.write_text(json.dumps({'user': user, 'token': token, 'account': account, 'key': key, 'body': body, 'result': result}))
    print('Created persistent user, account, 1234-cent posting and retry result before restart.')
else:
    state = json.loads(STATE.read_text())
    assert call('/auth/me', token=state['token']) == state['user']
    assert call('/accounts/' + state['account'], token=state['token'])['balanceCents'] == 1234
    assert call('/transactions?accountId=' + state['account'], token=state['token'])['totalElements'] == 1
    assert call('/transactions', state['body'], state['token'], state['key']) == state['result']
    assert call('/transactions?accountId=' + state['account'], token=state['token'])['totalElements'] == 1
    print('PASS: user/session, account/balance, journal and identical retry survived application restart without duplicate movement.')
