UPDATE "User" SET "claims" = NULL WHERE "role" = 'ADMIN' AND "claims" IS NOT NULL;
