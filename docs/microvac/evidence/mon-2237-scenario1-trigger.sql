\set ON_ERROR_STOP on
-- MON-2237 scenario 1: trigger AFTER UPDATE FOR EACH ROW, SECURITY DEFINER,
-- owner distinct from runtime. Disposable cluster, requires mon-2237-setup.sql
-- already applied (real publications table, real trigger, real admission).

-- Part A: mutate the "application code" -- simulate removing every explicit
-- audit/invalidation call by having the plugin issue the bare UPDATE only,
-- after the host admits its (backend, xid). Confirm the trigger still
-- inserts the audit row with nobody calling an audit function explicitly.
TRUNCATE mon2237_core.audit_test;
BEGIN;
SELECT mon2237_core.admit('takumi-agent', '00000000-0000-0000-0000-000000000001');
SET ROLE mon2237_plugin;
UPDATE public.publications SET status = 'in_review', version = version + 1
  WHERE id = '00000000-0000-0000-0000-0000000000b1';
RESET ROLE;
COMMIT;
DO $$
DECLARE n int;
BEGIN
  SELECT count(*) INTO n FROM mon2237_core.audit_test
    WHERE publication_id = '00000000-0000-0000-0000-0000000000b1' AND new_status = 'in_review';
  IF n <> 1 THEN
    RAISE EXCEPTION 'scenario1-A FAILED: expected exactly 1 audit row from trigger alone, got %', n;
  END IF;
  RAISE NOTICE 'scenario1-A PASSED: trigger inserted the audit row with zero explicit app-level audit call (n=%)', n;
END $$;

-- Part B: disable/remove the trigger in a test migration copy, then run the
-- startup integrity check -- it must refuse to start (raise), not merely be
-- asserted absent.
ALTER TABLE public.publications DISABLE TRIGGER mon2237_publications_audit;
DO $$
BEGIN
  BEGIN
    PERFORM mon2237_core.check_trigger_present();
    RAISE EXCEPTION 'scenario1-B FAILED: integrity check did not notice the trigger is disabled (it is a noop either way -- see next check)';
  EXCEPTION WHEN OTHERS THEN
    RAISE NOTICE 'scenario1-B note: pg_trigger still lists a disabled trigger, so presence-only check passes; disabling hides the row differently from dropping it: %', SQLERRM;
  END;
END $$;
-- A disabled trigger still satisfies a presence-only check (tgenabled='D'
-- but the catalog row exists) -- this is itself a finding, not a pass.
SELECT tgname, tgenabled FROM pg_trigger WHERE tgrelid = 'public.publications'::regclass AND tgname = 'mon2237_publications_audit';
ALTER TABLE public.publications ENABLE TRIGGER mon2237_publications_audit;

-- Now actually drop the trigger (the realistic "removed in a test migration
-- copy" case) and confirm the startup check refuses to proceed.
DROP TRIGGER mon2237_publications_audit ON public.publications;
DO $$
BEGIN
  BEGIN
    PERFORM mon2237_core.check_trigger_present();
    RAISE EXCEPTION 'scenario1-B FAILED: integrity check did not refuse startup after the trigger was dropped';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE 'mon2237: required publications audit trigger is missing%' THEN
      RAISE NOTICE 'scenario1-B PASSED: startup integrity check raised and refused to proceed: %', SQLERRM;
    ELSE
      RAISE EXCEPTION 'scenario1-B FAILED with unexpected error: %', SQLERRM;
    END IF;
  END;
END $$;

-- Restore the trigger for subsequent scenarios.
CREATE TRIGGER mon2237_publications_audit
  AFTER UPDATE ON public.publications
  FOR EACH ROW
  EXECUTE FUNCTION mon2237_core.publications_status_audit();

-- Part C (extra, matches the matrix's "refuser les inserts audit ... et
-- provoquer une contrainte differee au COMMIT"): without admission, the
-- trigger must reject the mutation entirely (no mutation without audit).
SELECT version FROM public.publications WHERE id = '00000000-0000-0000-0000-0000000000b1';
BEGIN;
DO $$
BEGIN
  BEGIN
    SET ROLE mon2237_plugin;
    UPDATE public.publications SET status = 'rejected', version = version + 1
      WHERE id = '00000000-0000-0000-0000-0000000000b1';
    RESET ROLE;
    RAISE EXCEPTION 'scenario1-C FAILED: mutation without admission unexpectedly succeeded';
  EXCEPTION WHEN OTHERS THEN
    RESET ROLE;
    IF SQLERRM LIKE 'mon2237: no authenticated admission%' THEN
      RAISE NOTICE 'scenario1-C PASSED: mutation without admission was rejected, zero effect: %', SQLERRM;
    ELSE
      RAISE EXCEPTION 'scenario1-C FAILED with unexpected error: %', SQLERRM;
    END IF;
  END;
END $$;
ROLLBACK;
SELECT status, version FROM public.publications WHERE id = '00000000-0000-0000-0000-0000000000b1';
