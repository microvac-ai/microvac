#!/usr/bin/env python3
"""MON-2237 scenario 2: idempotency-key reservation on a disposable PG18
cluster (container mon2237-pg), via the real migrated schema plus the
mon2237_core.idempotency_receipts table from mon-2237-setup.sql. Each Session
below is its own OS process -> its own physical connection, logged in
directly as the non-superuser mon2237_plugin role (no SET ROLE trick)."""
import subprocess
import threading

CONTAINER = "mon2237-pg"
BASE = ["docker", "exec", "-i", CONTAINER, "psql", "-X", "-qAt", "-U", "mon2237_plugin", "-d", "postgres"]
ADMIN = ["docker", "exec", "-i", CONTAINER, "psql", "-X", "-qAt", "-U", "postgres", "-d", "postgres"]


def admin(sql):
    return subprocess.run(ADMIN + ["-v", "ON_ERROR_STOP=1", "-c", sql], check=True, text=True, capture_output=True).stdout.strip()


class Session:
    def __init__(self, name):
        self.proc = subprocess.Popen(BASE, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, bufsize=1)
        self.run(f"SET application_name='{name}'; SET statement_timeout='10s';")

    def run(self, sql):
        self.proc.stdin.write(sql + "\nSELECT 'BARRIER';\n")
        self.proc.stdin.flush()
        lines = []
        for line in self.proc.stdout:
            if line.strip() == "BARRIER":
                return "\n".join(lines)
            lines.append(line.strip())
        raise RuntimeError("psql exited: " + "\n".join(lines))

    def close(self):
        self.proc.stdin.close()
        self.proc.wait(timeout=10)


def async_run(session, sql):
    result = []
    t = threading.Thread(target=lambda: result.append(session.run(sql)))
    t.start()
    return t, result


def wait_blocked(name, seconds=5):
    stmt = f"""DO $$ DECLARE n int; BEGIN FOR i IN 1..{int(seconds/0.05)} LOOP
      SELECT count(*) INTO n FROM pg_stat_activity WHERE application_name = '{name}'
        AND cardinality(pg_blocking_pids(pid)) > 0;
      IF n > 0 THEN RETURN; END IF; PERFORM pg_sleep(0.05);
      END LOOP; RAISE EXCEPTION 'wait not observed for %'; END $$;""".replace("%", name)
    admin(stmt)


COMPANY = "00000000-0000-0000-0000-000000000001"
ACTOR = "takumi-agent"
CANON_A = '{"kind":"start_validation","targetId":"00000000-0000-0000-0000-0000000000b1","expectedVersion":1}'
CANON_B = '{"kind":"start_validation","targetId":"00000000-0000-0000-0000-0000000000b1","expectedVersion":2}'


def reserve_sql(cmd_id, canonical):
    return (
        f"INSERT INTO mon2237_core.idempotency_receipts(company_id, actor, command_id, canonical) "
        f"VALUES ('{COMPANY}','{ACTOR}','{cmd_id}','{canonical}'::jsonb) ON CONFLICT (company_id, actor, command_id) DO NOTHING; "
        f"SELECT command_id, canonical = '{canonical}'::jsonb AS same_params, status FROM mon2237_core.idempotency_receipts "
        f"WHERE company_id='{COMPANY}' AND actor='{ACTOR}' AND command_id='{cmd_id}';"
    )


def main():
    admin("TRUNCATE mon2237_core.idempotency_receipts;")
    results = {}

    # --- 1. Same key, same params, concurrent: T2 waits, resumes with T1's
    #        durable result after commit; exactly one mutation happens.
    a, b = Session("s2_a"), Session("s2_b")
    try:
        a.run("BEGIN;")
        r_a = a.run(reserve_sql("cmd-same-commit", CANON_A))
        results["1a_first_reserve"] = r_a
        tb, rb = async_run(b, "BEGIN;\n" + reserve_sql("cmd-same-commit", CANON_A))
        wait_blocked("s2_b")
        results["1b_concurrent_same_key_blocked"] = "observed"
        a.run(f"UPDATE mon2237_core.idempotency_receipts SET status='succeeded', result_version=2 "
              f"WHERE company_id='{COMPANY}' AND actor='{ACTOR}' AND command_id='cmd-same-commit';")
        a.run("COMMIT;")
        tb.join(5)
        assert not tb.is_alive(), "T2 still blocked after T1 committed"
        results["1c_after_commit_resume"] = rb[0]
        b.run("COMMIT;")
        count = admin(f"SELECT count(*) FROM mon2237_core.idempotency_receipts WHERE command_id='cmd-same-commit'")
        status = admin(f"SELECT status, result_version FROM mon2237_core.idempotency_receipts WHERE command_id='cmd-same-commit'")
        results["1d_single_row_no_double_effect"] = f"rows={count} status={status}"
    finally:
        a.close(); b.close()

    # --- 2. Same key, different params -> KeyConflict, zero mutation.
    c = Session("s2_c")
    try:
        c.run("BEGIN;")
        r = c.run(reserve_sql("cmd-same-commit", CANON_B))
        c.run("COMMIT;")
        results["2_key_conflict_different_params"] = r
    finally:
        c.close()

    # --- 3. Different key, concurrent with nothing held -> independent success.
    d = Session("s2_d")
    try:
        d.run("BEGIN;")
        r = d.run(reserve_sql("cmd-different-key", CANON_A))
        d.run(f"UPDATE mon2237_core.idempotency_receipts SET status='succeeded', result_version=1 "
              f"WHERE command_id='cmd-different-key'; COMMIT;")
        results["3_different_key_independent"] = r
    finally:
        d.close()

    # --- 4. Same key, concurrent, owner ROLLBACKs -> waiter acquires the key.
    e, f = Session("s2_e"), Session("s2_f")
    try:
        e.run("BEGIN;")
        r_e = e.run(reserve_sql("cmd-same-rollback", CANON_A))
        results["4a_first_reserve"] = r_e
        tf, rf = async_run(f, "BEGIN;\n" + reserve_sql("cmd-same-rollback", CANON_A))
        wait_blocked("s2_f")
        e.run("ROLLBACK;")
        tf.join(5)
        assert not tf.is_alive(), "waiter still blocked after owner rollback"
        results["4b_after_rollback_resume"] = rf[0]
        f.run(f"UPDATE mon2237_core.idempotency_receipts SET status='succeeded', result_version=1 "
              f"WHERE command_id='cmd-same-rollback'; COMMIT;")
        count = admin("SELECT count(*) FROM mon2237_core.idempotency_receipts WHERE command_id='cmd-same-rollback'")
        results["4c_single_effect_after_rollback_retry"] = f"rows={count}"
    finally:
        e.close(); f.close()

    for k, v in results.items():
        print(f"=== {k} ===\n{v}\n")


if __name__ == "__main__":
    main()
