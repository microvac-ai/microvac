\set ON_ERROR_STOP on
-- Disposable database only: this script creates roles and schemas.
CREATE ROLE pub_probe NOLOGIN;
CREATE SCHEMA pub_probe_data;
CREATE SCHEMA core_probe;
CREATE TABLE pub_probe_data.publications (id integer PRIMARY KEY, version integer NOT NULL);
CREATE TABLE core_probe.audit (publication_id integer NOT NULL, actor text NOT NULL);
INSERT INTO pub_probe_data.publications VALUES (1, 1);
GRANT USAGE ON SCHEMA pub_probe_data, core_probe TO pub_probe;
GRANT SELECT, UPDATE ON pub_probe_data.publications TO pub_probe;
CREATE FUNCTION core_probe.audit_write(p_id integer, p_actor text) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, core_probe AS
$$ INSERT INTO core_probe.audit(publication_id, actor) VALUES (p_id, p_actor) $$;
REVOKE ALL ON FUNCTION core_probe.audit_write(integer, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION core_probe.audit_write(integer, text) TO pub_probe;
SELECT current_user, version();
SELECT rolname, rolsuper, rolcreaterole, rolcreatedb, rolcanlogin FROM pg_roles WHERE rolname IN (current_user, 'pub_probe') ORDER BY rolname;
SELECT has_table_privilege('pub_probe','pub_probe_data.publications','UPDATE') AS publication_update,
       has_table_privilege('pub_probe','core_probe.audit','INSERT') AS direct_audit_insert,
       has_function_privilege('pub_probe','core_probe.audit_write(integer,text)','EXECUTE') AS audit_function_execute;
SET ROLE pub_probe;
DO $$ BEGIN
  BEGIN
    INSERT INTO core_probe.audit VALUES (1, 'direct');
    RAISE EXCEPTION 'direct audit insert unexpectedly allowed';
  EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'direct audit insert denied';
  END;
END $$;
BEGIN;
UPDATE pub_probe_data.publications SET version = 2 WHERE id = 1;
SELECT core_probe.audit_write(1, 'synthetic');
ROLLBACK;
RESET ROLE;
DO $$ BEGIN
 IF (SELECT version FROM pub_probe_data.publications WHERE id=1) <> 1 OR EXISTS (SELECT 1 FROM core_probe.audit) THEN
   RAISE EXCEPTION 'rollback did not restore publication and audit';
 END IF;
 RAISE NOTICE 'rollback restored publication and audit';
END $$;
SET ROLE pub_probe;
BEGIN;
UPDATE pub_probe_data.publications SET version = 2 WHERE id = 1;
SELECT core_probe.audit_write(1, 'synthetic');
COMMIT;
RESET ROLE;
DO $$ BEGIN
 IF (SELECT version FROM pub_probe_data.publications WHERE id=1) <> 2 OR (SELECT count(*) FROM core_probe.audit) <> 1 THEN
   RAISE EXCEPTION 'commit did not persist publication and audit';
 END IF;
 RAISE NOTICE 'commit persisted publication and audit';
END $$;
SET ROLE pub_probe;
UPDATE pub_probe_data.publications SET version = 3 WHERE id = 1;
RESET ROLE;
DO $$ BEGIN
 IF (SELECT version FROM pub_probe_data.publications WHERE id=1) <> 3 OR (SELECT count(*) FROM core_probe.audit) <> 1 THEN
   RAISE EXCEPTION 'unexpected direct update result';
 END IF;
 RAISE NOTICE 'direct publication update bypassed audit';
END $$;
