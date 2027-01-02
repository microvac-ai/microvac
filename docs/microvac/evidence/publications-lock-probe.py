#!/usr/bin/env python3
"""Synthetic two-session PostgreSQL lock probe. Disposable container only."""
import subprocess
import threading

NAME = "mon-2229-lock-probe"
BASE = ["docker", "exec", "-i", NAME, "psql", "-X", "-qAt", "-U", "postgres", "-d", "postgres"]


def command(sql):
    return subprocess.run(BASE + ["-v", "ON_ERROR_STOP=1", "-c", sql], check=True, text=True, capture_output=True).stdout.strip()


class Session:
    def __init__(self):
        self.proc = subprocess.Popen(BASE, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, bufsize=1)

    def run(self, sql):
        self.proc.stdin.write(sql + "\nSELECT 'BARRIER';\n")
        self.proc.stdin.flush()
        lines = []
        for line in self.proc.stdout:
            if line.strip() == "BARRIER":
                output = "\n".join(lines)
                if 'ERROR:' in output and 'deadlock detected' not in output:
                    raise RuntimeError(output)
                return output
            lines.append(line.strip())
        raise RuntimeError("psql exited: " + "\n".join(lines))

    def close(self):
        self.proc.stdin.close()
        self.proc.wait(timeout=10)


def async_run(session, sql):
    result = []
    thread = threading.Thread(target=lambda: result.append(session.run(sql)))
    thread.start()
    return thread, result


def wait_blocked(name):
    # The observer's SQL waits for an actual lock wait, bounded by 5 seconds.
    statement = """DO $$ DECLARE n int; BEGIN FOR i IN 1..100 LOOP
      SELECT count(*) INTO n FROM pg_stat_activity WHERE application_name = '%s'
        AND cardinality(pg_blocking_pids(pid)) > 0;
      IF n > 0 THEN RETURN; END IF; PERFORM pg_sleep(0.05);
      END LOOP; RAISE EXCEPTION 'wait not observed'; END $$;""" % name
    command(statement)


def main():
    command("CREATE TABLE grp (id text primary key); CREATE TABLE pub (id text primary key, pending boolean); CREATE TABLE task (id text primary key, body text); INSERT INTO grp VALUES ('g'); INSERT INTO pub VALUES ('p1', false),('p2', false); INSERT INTO task VALUES ('t','');")
    a, b = Session(), Session()
    try:
        a.run("SET application_name='probe_a'; SET deadlock_timeout='100ms'; SET statement_timeout='5s';")
        b.run("SET application_name='probe_b'; SET deadlock_timeout='100ms'; SET statement_timeout='5s';")
        a.run("BEGIN; SELECT id FROM grp WHERE id='g' FOR UPDATE; UPDATE pub SET pending=true WHERE id='p1'; UPDATE task SET body=(SELECT string_agg(id, ',' ORDER BY id) FROM pub WHERE pending) WHERE id='t';")
        tb, rb = async_run(b, "BEGIN; SELECT id FROM grp WHERE id='g' FOR UPDATE;")
        wait_blocked('probe_b')
        a.run("COMMIT;")
        tb.join(5)
        assert not tb.is_alive()
        b.run("UPDATE pub SET pending=true WHERE id='p2'; UPDATE task SET body=(SELECT string_agg(id, ',' ORDER BY id) FROM pub WHERE pending) WHERE id='t'; COMMIT;")
        assert command("SELECT body FROM task WHERE id='t'") == 'p1,p2'
        print('same-group: B wait observed; final body=p1,p2')
        a.run("BEGIN; SELECT id FROM task WHERE id='t' FOR UPDATE;")
        b.run("BEGIN; SELECT id FROM grp WHERE id='g' FOR UPDATE;")
        ta, ra = async_run(a, "SELECT id FROM grp WHERE id='g' FOR UPDATE; ROLLBACK;")
        wait_blocked('probe_a')
        tb, rb = async_run(b, "SELECT id FROM task WHERE id='t' FOR UPDATE; ROLLBACK;")
        ta.join(5); tb.join(5)
        assert not ta.is_alive() and not tb.is_alive()
        out = '\n'.join(ra + rb)
        assert 'deadlock detected' in out, out
        print('inverted-order: A waits on group, B waits on task; PostgreSQL reports deadlock detected')
        a.run('ROLLBACK;'); b.run('ROLLBACK;')
    finally:
        a.close(); b.close()


if __name__ == '__main__':
    main()
