-- RLS isolation: audit_chain_known_breaks.
--
-- Policy under test (sql/migrations/004_rls.sql §audit_chain_known_breaks):
--   NO RLS policies — table has REVOKE ALL FROM PUBLIC, anon, authenticated.
--   Only the SECURITY DEFINER chain verifier reads it; only migrations write it.
--
-- Bug classes this file catches:
--   1. Anon or authenticated users listing which chain breaks are allow-listed.
--   2. Any authenticated user adding an entry, which would hide a real
--      tamper event from chain verification.
--   3. service_role (Edge Functions) adding an entry: it bypasses RLS, so it
--      is left with SELECT only.
--
-- Expected behavior: every direct SQL access by anon or authenticated throws
--   SQLSTATE 42501 (permission denied for table audit_chain_known_breaks).

BEGIN;
SET LOCAL search_path = tap, public, extensions;
SELECT plan(4);

-- 1. anon SELECT is rejected (REVOKE ALL).
SELECT pgtap_test.become_anon();
SELECT throws_ok(
  $$SELECT count(*) FROM audit_chain_known_breaks$$,
  '42501',
  NULL,
  'anon SELECT on audit_chain_known_breaks is rejected (REVOKE ALL)'::text
);

-- 2. authenticated SELECT is rejected (REVOKE ALL).
SELECT pgtap_test.become_reset();
SELECT pgtap_test.become_a();
SELECT throws_ok(
  $$SELECT count(*) FROM audit_chain_known_breaks$$,
  '42501',
  NULL,
  'authenticated SELECT on audit_chain_known_breaks is rejected (REVOKE ALL)'::text
);

-- 3. authenticated INSERT is rejected (REVOKE ALL): no user can hide a break.
SELECT throws_ok(
  $i$INSERT INTO audit_chain_known_breaks (audit_log_id, stored_hash, expected_hash, reason)
     VALUES ('ab000000-0000-4000-8000-000000000001'::uuid, 'x', 'y', 'forged')$i$,
  '42501',
  NULL,
  'authenticated INSERT into audit_chain_known_breaks is rejected (REVOKE ALL)'::text
);

SELECT pgtap_test.become_reset();

-- 4. service_role holds SELECT but no write privilege (revoked in 004).
--    Checked via has_table_privilege so no tap-schema grants are needed.
SELECT ok(
  has_table_privilege('service_role', 'audit_chain_known_breaks', 'SELECT')
  AND NOT has_table_privilege('service_role', 'audit_chain_known_breaks', 'INSERT')
  AND NOT has_table_privilege('service_role', 'audit_chain_known_breaks', 'UPDATE')
  AND NOT has_table_privilege('service_role', 'audit_chain_known_breaks', 'DELETE')
  AND NOT has_table_privilege('service_role', 'audit_chain_known_breaks', 'TRUNCATE')
  AND NOT has_table_privilege('service_role', 'audit_chain_known_breaks', 'TRIGGER')
  AND NOT has_table_privilege('service_role', 'audit_chain_known_breaks', 'REFERENCES'),
  'service_role holds SELECT only on audit_chain_known_breaks'
);

SELECT pgtap_test.become_reset();
SELECT COALESCE(
  NULLIF((SELECT string_agg(t, E'\n') FROM finish() AS t), ''),
  'ALL TESTS PASSED'
) AS result;
ROLLBACK;
