ALTER TYPE "UserRole" RENAME VALUE 'OPERATOR' TO 'DEVELOPER';
UPDATE "ProjectMember" SET "role" = 'DEVELOPER' WHERE "role" = 'OPERATOR';
DELETE FROM "RoleTemplate" WHERE "role" = 'OPERATOR';
UPDATE "Setting" SET "value" = replace("value"::text, '"OPERATOR"', '"DEVELOPER"')::jsonb WHERE "key" = 'sso' AND "value"::text LIKE '%"OPERATOR"%';
