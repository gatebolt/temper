# Runs a command in a real pseudo-terminal. Standard input: {"argv": [...], "steps": [{"wait", "send", "after"}]}: once
# `wait` was printed since the last step, and `after` seconds passed, `send` is typed. Prints what the terminal showed,
# the exit code, and whether its settings are what they were. With "hangup" the terminal goes away after the steps,
# and nothing is printed.
import fcntl, json, os, pty, select, signal, subprocess, sys, termios, time

job = json.load(sys.stdin)
master, slave = pty.openpty()
# A shell owns the terminal: on macOS it is gone once its first process ends.
child = subprocess.Popen(['sh', '-c', 'trap : INT; stty -g; "$@"; echo "CODE=$?"; stty -g', 'sh'] + job['argv'],
                         stdin=slave, stdout=slave, stderr=slave, start_new_session=True,
                         preexec_fn=lambda: fcntl.ioctl(0, termios.TIOCSCTTY, 0))
# Else its end is never seen here.
os.close(slave)
out = b''

# Reads all the while: an unread terminal holds up the program that writes to it.
def pump(done, limit):
    global out
    end = time.time() + limit
    while time.time() < end:
        if select.select([master], [], [], 0.01)[0]:
            try:
                read = os.read(master, 65536)
            except OSError:
                return True
            if not read:
                return True
            out += read
        elif done():
            return True
    return False

seen = 0
for step in job['steps']:
    wait = step.get('wait', '').encode()
    if not pump(lambda: wait in out[seen:], 10):
        break
    seen = out.index(wait, seen) + len(wait)
    pump(lambda: False, step.get('after', 0))
    os.write(master, step['send'].encode())
if job.get('hangup'):
    # An interactive bash passes the system's hang-up on to what it runs, so that is told twice.
    os.close(master)
    for _ in range(2):
        time.sleep(0.05)
        os.killpg(child.pid, signal.SIGHUP)
    sys.exit()
if not pump(lambda: child.poll() is not None, 15):
    child.kill()
child.wait()
text = out.decode('utf8', 'replace').replace('\r\n', '\n')
modes, rest = text.split('\n', 1)
shown, _, end = rest.rpartition('CODE=')
code, _, after = end.partition('\n')
json.dump({'shown': shown, 'code': int(code) if code.isdigit() else None, 'restored': modes == after.strip()}, sys.stdout)
