-- VERA — Audit chain: record the April 2026 known chain breaks (one-time data)
-- Depends on: 002_tables.sql (audit_chain_known_breaks), 009_audit.sql (verifier)
--
-- Why this file exists
-- --------------------
-- On vera-prod, 21 audit_logs rows in the organization-less chain
-- (organization_id IS NULL), created 2026-04-20 23:20 → 2026-04-21 17:03 UTC,
-- fail hash verification. Investigation found:
--   * each of them is the first surviving row after a chain_seq gap that no
--     surviving row of any organization fills;
--   * no surviving row's hash, used as the predecessor, reproduces their stored
--     hash, so they were not hashed against a row that still exists;
--   * every row without such a gap in the same window verifies with the
--     current formula, so the hash format did not change;
--   * the profiles created by the 17 broken profiles.insert rows no longer exist.
-- Observed fact: each row was hashed against a predecessor that is not
-- present today. The cause is NOT proven. The working hypothesis is that the
-- predecessor rows were deleted later, e.g. during test-account cleanup; no
-- deletion is recorded and Postgres logs from April are gone. (A rolled-back
-- insert cannot explain it: Postgres never exposes uncommitted rows, so no
-- row can be chained to one. The pre-May 2026 trigger race only let writers
-- share the same committed predecessor, which still exists.)
-- The 21 rows themselves are kept unchanged: no hash is recomputed.
--
-- Effect: _audit_verify_chain_internal stops reporting these 21 rows as long
-- as both their stored hash and the hash it recomputes for them are unchanged
-- (expected_hash below was recomputed in a UTC session, as the verifier runs).
-- Any other break is still reported.
--
-- Idempotent and environment-safe: a row is recorded only if an audit_logs row
-- with that exact id and stored hash exists, so on vera-demo (and on a fresh
-- database) this inserts nothing. The audit event is written only when at
-- least one entry is actually recorded.

WITH candidates (audit_log_id, stored_hash, expected_hash) AS (
  VALUES
  ('2c599e04-01fb-48d5-8910-f09f3def96fc'::uuid, '9ed87afdd70c8d6995da7584a4df1d20240778d60f334c9f577843d03749a152', 'eee79a599eef76cbaf5b149ede5844f73fcb7c49958b6491e7fc04f3cb425edc'),  -- seq 50  2026-04-20 23:20 profiles.insert
  ('636d61d4-3ad1-4213-bd92-12a9d2da19bf'::uuid, '1a1c8dd2c5745aa0243936ee1486d53d6db926f753fa8d80cd7a7135562c17be', '921fc3c605feba8794d23610a6d3ba695072e6993bd20318025bf9a1744230a0'),  -- seq 55  2026-04-20 23:23 profiles.insert
  ('d12fff22-4265-41de-b9ef-e39e14417f66'::uuid, 'f3ae6f76e115e5cbcbf9842a15af45113e623c216ff47d973a9560f29d2ee3ae', 'efd0f39c3b8a60f4b15d42320c5769241bd4bd2abe9dc65eb25abc5316d07773'),  -- seq 60  2026-04-20 23:25 profiles.insert
  ('ca31bb68-39d4-4e26-9111-5ddcb4d06c0b'::uuid, '25d836b8cb4f9b63de0c293e0d7951c1d587a3b2df5146002112b1e96be3acf5', '14a7f383befb3041249931922a87e4b210d8a8932e7a0b5a3ac54eb4e6605e6a'),  -- seq 65  2026-04-20 23:36 profiles.insert
  ('9c171075-f240-4d57-9123-6d736267464d'::uuid, '737ac4c7287c7abaebf012c713538614ca6deb321ea14591f7ac7a42b15547b5', '14e7cfdaa02fdf7462271d52a75440c1308915c6e7abc69297c7c9aece27fc1a'),  -- seq 70  2026-04-20 23:54 profiles.insert
  ('e5d28560-1e4d-44d1-b346-197832e40fae'::uuid, '063a41e85746f29f9110563e73ccf651bc43fdbf676a716d23807965fccff01f', 'c418fff69de5521e4267e16bf662c2ad77014686d0bfc5d70dbbb600631f82f1'),  -- seq 75  2026-04-21 00:01 profiles.insert
  ('309f8c40-adc5-4375-b0e2-18a3588d7810'::uuid, '73470f0622af14f4cf5195510cab7922d7ba4c7e2e578517f06f092fc36f2343', '1447c256a2986de9f2bb3390d0fc64d482be21b48371e86e33e490dd7ba6faa8'),  -- seq 80  2026-04-21 00:52 profiles.insert
  ('a9dfca47-2b78-41f1-ac15-878264d6acfc'::uuid, '7376ff0cc91e40df0d2b7b1e355753c4c16da010dfc40d6c2c4049b210956d00', 'cc67f9f03ae5e78902781671fd442a7f0e5ccff71dfeccb7abb04f2d9e494cca'),  -- seq 85  2026-04-21 01:15 profiles.insert
  ('5c08d78d-4aa2-4815-86d0-0ceaed963d05'::uuid, '3a81a3cf7510fac987df6513d95fef9aa430fef055f9bc11887b0999772de9ca', 'aca791b0e79869b1ee27159a421546f4dc4119242f3ca095c6ae4306035fabc9'),  -- seq 90  2026-04-21 01:16 profiles.insert
  ('35fab6cf-fd8d-4e7e-bf6d-1b1cd668eb48'::uuid, 'db3ddd8e30df3dfbfa98baaa530c2265624923b32c56867ab943e8a67cb3c832', '49befee8fef6fb64bdaea804663d67ebc956e345cc9d87927ed59176fd787d8d'),  -- seq 95  2026-04-21 01:17 profiles.insert
  ('7038e924-ad02-4a43-b516-52dc441818f5'::uuid, '82034321206bd26e962991aaf1847b2651c8ff4608b49b3b1905f25db362132e', '088ad9a5b0c0ae7c7f59d245a19a695f79a81559d6d6e2abacf6e98fec198e32'),  -- seq 100 2026-04-21 01:17 profiles.insert
  ('c4e60f91-9104-4ba7-a9a3-de10fd8f2dd1'::uuid, '71206ba5341c2776ac233868a4cfa2fe16749ca327ec0e5607211ea7d8db3f2f', '400b7b4bf50c13b37804a3e062f7ea49628bb63a8c4ee378c510fd7e5942049d'),  -- seq 105 2026-04-21 01:17 profiles.insert
  ('043ca153-80ca-456d-bbc0-4098ab368f49'::uuid, 'babcf43eed4f1c3832d5609316e1faf69354767f1df5eca1861cbe6a8a3154fd', 'df2b2853f9e67fd64540d377d14bc9df32780826d026530199aa63258f33a84a'),  -- seq 110 2026-04-21 01:18 profiles.insert
  ('a8f91b2d-c4ce-4479-9e0c-777229df42c3'::uuid, '29dc66e7a4e95d800f1340716d7ad98c5b853f2def6a8fa70a1a33d8116842ef', 'db62bdf1f7ee55d55a872fc865513ebf94efa226d2136b0ce86c989bb68e03bf'),  -- seq 115 2026-04-21 01:18 profiles.insert
  ('6e7495d9-814c-4f9b-b6ba-0b46ac52d332'::uuid, 'f9708b7142f6da0a0e321dc940b9fe7db1c1ca71e6993c89ab34d9e924fd78fe', 'd29b94340bd07103a16fb62a3ff3f4c43dcc14005e1cccc0e6c93b39771645db'),  -- seq 120 2026-04-21 01:18 profiles.insert
  ('9e3847a6-0f78-461b-ad7c-b4bb1eaf034e'::uuid, '598d1fda1ce7f641d58101488cad861c179e768f80b5a0cba2bd652bc2b4142f', 'e8dd9b4c296ab02184f29e48085f92423c2377b3fcc5734e300a9e04942da244'),  -- seq 125 2026-04-21 01:19 profiles.insert
  ('cd57376a-ae61-495d-bf76-093d7c34f4c8'::uuid, 'e3b5c90377122137143fe12335e4681837ef282feaf7e17d671025ce8c9465f1', 'd44db02767a6393f2cb4290b838ce9fe74ca3143dc85e6839b6225021ab9e713'),  -- seq 130 2026-04-21 09:32 auth.admin.login.failure
  ('0d00ff4f-3fb9-4bbe-ab25-fbd6ba4cc536'::uuid, 'ff42b497167e6d2ade9cf3b5f46801ccb6d3b6c1182d50a95be98cd942cad541', 'bbad88de5ca834426502bdbe45394037e14a4848af8ffa360d6f4f639b31d999'),  -- seq 157 2026-04-21 10:34 profiles.insert
  ('9a74b88e-ccc7-4a07-be91-e0d2c88c4243'::uuid, '2a7b59738f56f83429e4c6147f417e57620a893894822e0686e54b5491e51d98', '2fad3f42beb376ce88d3a3024480e7d2dc84f5a7d066c0bd5b2966e9998d462d'),  -- seq 163 2026-04-21 10:36 profiles.update
  ('44966a86-4a9e-43a1-8dbc-84f6487fcb67'::uuid, '58db2f460f478db07b1a1a4f578033b9b2bb31a9d470270e14c85f47e7e97624', '6ba528e44b34d5e73975870ea08c80d2f6a31f655b291741850d630a73ffbd84'),  -- seq 187 2026-04-21 10:44 profiles.update
  ('d9d16e71-8343-4c27-a774-09440cb69eef'::uuid, '63fbab932869b194e2911b0b4c54c43448ac02bd988041a7da10d3657344611f', '322f54503c1f1ac2222628bd996b472979b9bcb49d066d7ac430204676da652f')   -- seq 244 2026-04-21 17:03 profiles.update
),
-- Record only candidates whose audit row exists with exactly this stored hash.
-- expected_hash is what the verifier recomputed at investigation time; the
-- verifier accepts the break only while it still recomputes the same value.
recorded AS (
  INSERT INTO audit_chain_known_breaks (audit_log_id, stored_hash, expected_hash, reason)
  SELECT c.audit_log_id, c.stored_hash, c.expected_hash,
         'Chain predecessor not present (chain_seq gap before this row), April 2026. Cause not proven; working hypothesis: predecessor rows deleted later (e.g. test-account cleanup), deletion not recorded. Row kept unchanged.'
  FROM candidates c
  JOIN audit_logs a ON a.id = c.audit_log_id AND a.row_hash = c.stored_hash
  ON CONFLICT (audit_log_id) DO NOTHING
  RETURNING audit_log_id
)
-- Make the allow-list change itself part of the audit trail.
INSERT INTO audit_logs (organization_id, user_id, action, resource_type, category, severity, actor_type, actor_name, details)
SELECT NULL, NULL, 'security.chain.known_break_recorded', 'audit_chain_known_breaks',
       'security', 'high', 'system', 'migration 010_audit_known_breaks',
       jsonb_build_object(
         'recorded_count', count(*),
         'audit_log_ids',  jsonb_agg(audit_log_id ORDER BY audit_log_id),
         'reason',         'Each row is the first surviving row after a chain_seq gap; its chain predecessor is not present. Cause not proven; working hypothesis: predecessor rows deleted later (e.g. test-account cleanup), deletion not recorded. Rows kept unchanged; no hash recomputed.'
       )
FROM recorded
HAVING count(*) > 0;

-- Reason-text correction. Entries recorded before the wording was settled
-- carry an earlier reason that stated the cause too firmly. Rewrite only those
-- entries and log the correction; the original audit event stays untouched.
-- No-op on a fresh database, on vera-demo, and once already corrected.
WITH corrected AS (
  UPDATE audit_chain_known_breaks
  SET reason = 'Chain predecessor not present (chain_seq gap before this row), April 2026. Cause not proven; working hypothesis: predecessor rows deleted later (e.g. test-account cleanup), deletion not recorded. Row kept unchanged.'
  WHERE reason IS DISTINCT FROM 'Chain predecessor not present (chain_seq gap before this row), April 2026. Cause not proven; working hypothesis: predecessor rows deleted later (e.g. test-account cleanup), deletion not recorded. Row kept unchanged.'
  RETURNING audit_log_id
)
INSERT INTO audit_logs (organization_id, user_id, action, resource_type, category, severity, actor_type, actor_name, details)
SELECT NULL, NULL, 'security.chain.known_break_reason_corrected', 'audit_chain_known_breaks',
       'security', 'high', 'system', 'migration 010_audit_known_breaks',
       jsonb_build_object(
         'corrected_count', count(*),
         'audit_log_ids',   jsonb_agg(audit_log_id ORDER BY audit_log_id),
         'new_reason',      'Chain predecessor not present (chain_seq gap before this row), April 2026. Cause not proven; working hypothesis: predecessor rows deleted later (e.g. test-account cleanup), deletion not recorded. Row kept unchanged.',
         'note',            'Earlier reason text stated the cause too firmly or named a mechanism that cannot occur; cause remains not proven.'
       )
FROM corrected
HAVING count(*) > 0;
