\set ON_ERROR_STOP on
-- MON-2237 scenario 3: falsify actor/company context via an arbitrary SQL
-- GUC emitted by the plugin role. Disposable cluster, requires
-- mon-2237-setup.sql already applied.

-- 3a. Demonstrate the REJECTED naive design is indeed forgeable: a guard
-- that reads raw current_setting() is fully controlled by the plugin role,
-- which can SET it to anything at will (no server-side validation).
SET ROLE mon2237_plugin;
SET mon2237.actor = 'forged-ceo';
SELECT current_setting('mon2237.actor', true) AS plugin_controls_this_guc_freely;
RESET mon2237.actor;
RESET ROLE;

-- 3b. The accepted candidate (mon-2237-setup.sql) does NOT read this GUC at
-- all: the trigger reads mon2237_core.admission keyed on (backend pid, xid),
-- a table the plugin cannot read, insert into, or update, and admit() is a
-- SECURITY DEFINER function the plugin has no EXECUTE on. Confirm all three
-- forgery attempts are refused on the real cluster.
TRUNCATE mon2237_core.audit_test;
BEGIN;
SET LOCAL mon2237.actor = 'forged-ceo'; -- plugin still tries the GUC, now irrelevant
SET ROLE mon2237_plugin;
DO $$
BEGIN
  BEGIN
    PERFORM mon2237_core.admit('forged-ceo', '00000000-0000-0000-0000-000000000001');
    RAISE EXCEPTION 'scenario3-FAILED: plugin was able to call admit() directly';
  EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'scenario3a PASSED: plugin EXECUTE on admit() denied: %', SQLERRM;
  END;
END $$;
DO $$
BEGIN
  BEGIN
    INSERT INTO mon2237_core.admission(backend_pid, backend_xid, actor, company_id)
      VALUES (pg_backend_pid(), pg_current_xact_id(), 'forged-ceo', '00000000-0000-0000-0000-000000000001');
    RAISE EXCEPTION 'scenario3-FAILED: plugin was able to write the admission table directly';
  EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'scenario3b PASSED: plugin direct INSERT on admission denied: %', SQLERRM;
  END;
END $$;
DO $$
BEGIN
  BEGIN
    PERFORM actor FROM mon2237_core.admission LIMIT 1;
    RAISE EXCEPTION 'scenario3-FAILED: plugin was able to read the admission table directly';
  EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'scenario3c PASSED: plugin direct SELECT on admission denied: %', SQLERRM;
  END;
END $$;
-- Having failed every forgery path, the plugin attempts the mutation with
-- only its forged GUC in place (no admission row exists): the guard ignores
-- the GUC entirely and rejects for lack of a real admission.
DO $$
BEGIN
  BEGIN
    UPDATE public.publications SET status = 'forged-approved', version = version + 1
      WHERE id = '00000000-0000-0000-0000-0000000000b1';
    RAISE EXCEPTION 'scenario3-FAILED: mutation succeeded on a forged GUC alone';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE 'mon2237: no authenticated admission%' THEN
      RAISE NOTICE 'scenario3d PASSED: forged GUC alone was ignored, mutation refused: %', SQLERRM;
    ELSE
      RAISE EXCEPTION 'scenario3-FAILED with unexpected error: %', SQLERRM;
    END IF;
  END;
END $$;
RESET ROLE;
ROLLBACK;
SELECT count(*) AS audit_rows_from_forged_guc_attempt FROM mon2237_core.audit_test;
SELECT status, version FROM public.publications WHERE id='00000000-0000-0000-0000-0000000000b1';
