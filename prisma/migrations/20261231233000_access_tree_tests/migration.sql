UPDATE "RoleTemplate"
SET "claims" = "claims" || '{"tests.loadTests.manage":"off","tests.chaos.run":"off","tests.chaos.manage":"off"}'::jsonb
WHERE "role" <> 'DEVELOPER' AND "claims"->>'tests' = 'configure' AND COALESCE("claims"->>'planning', '') <> 'configure';

UPDATE "RoleTemplate"
SET "claims" = "claims" || '{"tests.loadTests.manage":"on","tests.chaos.run":"on","tests.chaos.manage":"on"}'::jsonb
WHERE "role" = 'DEVELOPER' AND "claims"->>'planning' = 'configure' AND COALESCE("claims"->>'tests', 'configure') = 'configure';

UPDATE "User"
SET "claims" = "claims" || '{"tests.loadTests.manage":"off","tests.chaos.run":"off","tests.chaos.manage":"off"}'::jsonb
WHERE jsonb_typeof("claims") = 'object'
  AND (
    ("role" = 'ADMIN' AND COALESCE("claims"->>'planning', 'configure') <> 'configure' AND COALESCE("claims"->>'tests', 'configure') = 'configure')
    OR ("role" NOT IN ('OWNER', 'ADMIN', 'DEVELOPER') AND "claims"->>'tests' = 'configure' AND COALESCE("claims"->>'planning', '') <> 'configure')
  );

UPDATE "User"
SET "claims" = "claims" || '{"tests.loadTests.manage":"on","tests.chaos.run":"on","tests.chaos.manage":"on"}'::jsonb
WHERE jsonb_typeof("claims") = 'object'
  AND "role" = 'DEVELOPER' AND "claims"->>'planning' = 'configure' AND COALESCE("claims"->>'tests', 'configure') = 'configure';
