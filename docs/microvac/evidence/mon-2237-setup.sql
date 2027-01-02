\set ON_ERROR_STOP on
-- MON-2237. Disposable cluster only. Runs against the real, migrated
-- `publications` / `companies` / `agents` schema (542 product migrations
-- applied, see mon-2237-results.md for SHA). Creates test-only objects in a
-- separate schema, owned by a non-runtime role, to probe the trigger and
-- idempotency-reservation candidates. Nothing here is a product migration.

-- Idempotent reset (disposable cluster; re-running this script is expected).
DROP TRIGGER IF EXISTS mon2237_publications_audit ON public.publications;
DROP SCHEMA IF EXISTS mon2237_core CASCADE;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'mon2237_plugin') THEN
    REVOKE ALL ON public.publications FROM mon2237_plugin;
    EXECUTE 'DROP OWNED BY mon2237_plugin';
    EXECUTE 'DROP ROLE mon2237_plugin';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'mon2237_owner') THEN
    EXECUTE 'DROP OWNED BY mon2237_owner';
    EXECUTE 'DROP ROLE mon2237_owner';
  END IF;
END $$;

-- Non-runtime owner for the guarded objects (stands in for a migration role
-- distinct from the application runtime role).
CREATE ROLE mon2237_owner NOLOGIN;
GRANT CREATE ON SCHEMA public TO mon2237_owner;

-- Plugin runtime role: non-superuser, no BYPASSRLS, no ownership, no
-- CREATE/ALTER/TRIGGER, no direct access to the guard schema's tables.
CREATE ROLE mon2237_plugin LOGIN PASSWORD 'mon2237_plugin' NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS NOREPLICATION;

CREATE SCHEMA mon2237_core AUTHORIZATION mon2237_owner;
REVOKE ALL ON SCHEMA mon2237_core FROM PUBLIC;
GRANT USAGE ON SCHEMA mon2237_core TO mon2237_plugin;
GRANT TRIGGER ON public.publications TO mon2237_owner;

SET ROLE mon2237_owner;

-- Audit sink the trigger writes to. The plugin role has no direct grant here.
CREATE TABLE mon2237_core.audit_test (
  id bigserial PRIMARY KEY,
  publication_id uuid NOT NULL,
  actor text NOT NULL,
  new_status text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Idempotency reservation table for scenario 2.
CREATE TABLE mon2237_core.idempotency_receipts (
  company_id uuid NOT NULL,
  actor text NOT NULL,
  command_id text NOT NULL,
  canonical jsonb NOT NULL,
  publication_id uuid,
  result_version integer,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'succeeded')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, actor, command_id)
);

-- Admission table for scenario 3: keyed on (backend pid, top-level xid),
-- written only by a SECURITY DEFINER function restricted to the "host" role
-- (postgres, standing in for the broker), never granted to the plugin.
CREATE TABLE mon2237_core.admission (
  backend_pid integer NOT NULL,
  backend_xid xid8 NOT NULL,
  actor text NOT NULL,
  company_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (backend_pid, backend_xid)
);

CREATE FUNCTION mon2237_core.admit(p_actor text, p_company_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, mon2237_core AS $$
BEGIN
  INSERT INTO mon2237_core.admission(backend_pid, backend_xid, actor, company_id)
  VALUES (pg_backend_pid(), pg_current_xact_id(), p_actor, p_company_id);
END;
$$;
REVOKE ALL ON FUNCTION mon2237_core.admit(text, uuid) FROM PUBLIC;
-- Intentionally NOT granted to mon2237_plugin: only the trusted host role
-- (postgres here) may call it. This is the crux of scenario 3.

-- Trigger function: SECURITY DEFINER, fixed search_path, reads only OLD/NEW
-- plus the admission row for the current backend/transaction -- never a
-- freely settable GUC. No admission row => reject the mutation.
CREATE FUNCTION mon2237_core.publications_status_audit() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, mon2237_core, pg_temp AS $$
DECLARE
  v_actor text;
BEGIN
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    SELECT actor INTO v_actor FROM mon2237_core.admission
      WHERE backend_pid = pg_backend_pid() AND backend_xid = pg_current_xact_id();
    IF v_actor IS NULL THEN
      RAISE EXCEPTION 'mon2237: no authenticated admission for this transaction, refusing status change';
    END IF;
    INSERT INTO mon2237_core.audit_test(publication_id, actor, new_status)
      VALUES (NEW.id, v_actor, NEW.status);
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION mon2237_core.publications_status_audit() FROM PUBLIC;

CREATE TRIGGER mon2237_publications_audit
  AFTER UPDATE ON public.publications
  FOR EACH ROW
  EXECUTE FUNCTION mon2237_core.publications_status_audit();

-- Startup integrity check: product would run this before serving traffic.
CREATE FUNCTION mon2237_core.check_trigger_present() RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgrelid = 'public.publications'::regclass
      AND tgname = 'mon2237_publications_audit'
      AND NOT tgisinternal
  ) THEN
    RAISE EXCEPTION 'mon2237: required publications audit trigger is missing, refusing startup';
  END IF;
END;
$$;

RESET ROLE;

-- Plugin grants: update on publications (status/version only path used by
-- app code), and on the idempotency table it legitimately owns. No access
-- to mon2237_core's audit/admission tables or functions beyond USAGE on the
-- schema (already granted above).
GRANT SELECT, UPDATE (status, version, updated_at) ON public.publications TO mon2237_plugin;
GRANT SELECT ON public.publications TO mon2237_plugin;
GRANT SELECT, INSERT, UPDATE ON mon2237_core.idempotency_receipts TO mon2237_plugin;

SELECT current_user, version();
SELECT rolname, rolsuper, rolcreaterole, rolcreatedb, rolcanlogin, rolbypassrls FROM pg_roles WHERE rolname IN ('mon2237_owner','mon2237_plugin') ORDER BY rolname;
SELECT has_table_privilege('mon2237_plugin','mon2237_core.audit_test','SELECT') AS plugin_can_read_audit,
       has_table_privilege('mon2237_plugin','mon2237_core.admission','SELECT') AS plugin_can_read_admission,
       has_table_privilege('mon2237_plugin','mon2237_core.admission','INSERT') AS plugin_can_write_admission,
       has_function_privilege('mon2237_plugin','mon2237_core.admit(text,uuid)','EXECUTE') AS plugin_can_call_admit;
