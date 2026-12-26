"""Runs one program of a coworker, inside the walls that lib/coworkers/code-box.ts puts round it: no network, no other
program to be seen, nothing of this computer but Python itself, and everything is gone at the end. It reads one JSON
line with the program and its files, and answers with one: what was printed, and the files that are new or changed.
What it answers is never trusted by Forge: the program inside could have written it itself.
"""
import base64, hashlib, json, os, resource, signal, subprocess, sys

WORK, MOST_FILES, MOST_BYTES, MOST_TEXT = '/work', 10, 20 * 1024 * 1024, 40_000
ask = json.loads(sys.stdin.buffer.read())
os.chdir(WORK)
given = {}
for f in ask['files']:
    body = base64.b64decode(f['bytes'])
    with open(os.path.basename(f['name']), 'wb') as h:
        h.write(body)
    given[os.path.basename(f['name'])] = hashlib.sha256(body).digest()
with open('/work/.program.py', 'w', encoding='utf-8') as h:
    h.write(ask['program'])


def limits():
    resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
    resource.setrlimit(resource.RLIMIT_FSIZE, (200 * 1024 * 1024,) * 2)
    # Less than the whole box has: then Python says that memory ran out, instead of being gone without a word.
    resource.setrlimit(resource.RLIMIT_DATA, (ask['memoryMb'] * 1024 * 1024,) * 2)


env = {'PATH': os.environ['PATH'], 'HOME': WORK, 'TMPDIR': WORK, 'LANG': 'C.UTF-8', 'PYTHONDONTWRITEBYTECODE': '1', 'MPLBACKEND': 'Agg', 'MPLCONFIGDIR': '/work/.cache'}
over = False
with open('/work/.printed', 'wb') as out:
    p = subprocess.Popen([sys.executable, '-X', 'utf8', '-s', '/work/.program.py'], stdin=subprocess.DEVNULL, stdout=out, stderr=subprocess.STDOUT, env=env, preexec_fn=limits, start_new_session=True)
    try:
        code = p.wait(ask['seconds'])
    except subprocess.TimeoutExpired:
        over, code = True, None
        os.killpg(p.pid, signal.SIGKILL)
        p.wait()
size = os.path.getsize('/work/.printed')
with open('/work/.printed', 'rb') as h:
    text = h.read(MOST_TEXT // 4)
    if size > MOST_TEXT:
        # The end says what went wrong, so both ends are kept.
        h.seek(size - MOST_TEXT * 3 // 4)
        text += b'\n[...]\n'
    text += h.read(MOST_TEXT)
made, left = [], []
for folder, inside, names in os.walk(WORK):
    inside[:] = sorted(d for d in inside if not d.startswith('.') and d != '__pycache__')
    for name in sorted(names):
        at = os.path.join(folder, name)
        if name.startswith('.') or os.path.islink(at) or not os.path.isfile(at):
            continue
        shown = os.path.relpath(at, WORK)
        if os.path.getsize(at) > MOST_BYTES or len(made) >= MOST_FILES:
            left.append(shown[:200])
            continue
        with open(at, 'rb') as h:
            body = h.read()
        if given.get(shown) != hashlib.sha256(body).digest():
            made.append({'name': shown.replace('/', ' - ')[:200], 'bytes': base64.b64encode(body).decode()})
sys.stdout.write(json.dumps({'ended': 'time' if over else 'ok' if code == 0 else 'error', 'printed': text.decode('utf-8', 'replace'), 'files': made, 'left': left[:20]}))
