-- Google sign-in opens an account that already exists; it does not make one. The identity Google
-- issues is a stable subject id, so it is stored on the account it was proved for. The index is
-- partial because an account that never used Google holds no value there, and every such account
-- must not collide with every other one.
ALTER TABLE users ADD COLUMN IF NOT EXISTS google_sub text;
CREATE UNIQUE INDEX IF NOT EXISTS users_google_sub_uq ON users (google_sub) WHERE google_sub IS NOT NULL;
