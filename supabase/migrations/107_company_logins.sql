-- 107_company_logins.sql
--
-- Company logins: one person (an office contact such as Kara Harris at
-- Tennessee Valley Towing) who orders for EVERY boat under a company and sees
-- all of those boats' orders together.
--
-- How it works, so no existing policy has to change:
--   · company_logins records "this login covers the whole company".
--   · The app also puts that login on each of the company's boats as an
--     ordinary vessel_members row (role 'office'), and on every boat added
--     later. Orders, carts, the boat switcher and history all keep working
--     through vessel_members exactly as they do for crew today.
--   · The trigger below covers boats added by any path, so a new boat is
--     never missed.
--
-- Additive only. No existing table, column, or policy is altered.
-- Server only: RLS on with service_role access and no browser policy, so no
-- policy reads this table at all and nothing can recurse (see 093).

CREATE TABLE IF NOT EXISTS company_logins (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id    uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  user_id       uuid NOT NULL,
  email         text,
  display_name  text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_company_logins_user ON company_logins (user_id);
CREATE INDEX IF NOT EXISTS idx_company_logins_company ON company_logins (company_id);

ALTER TABLE company_logins ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS company_logins_service_all ON company_logins;
CREATE POLICY company_logins_service_all ON company_logins
  FOR ALL USING ((SELECT auth.role()) = 'service_role')
  WITH CHECK ((SELECT auth.role()) = 'service_role');

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.company_logins TO service_role;

-- New boat under a company → its company logins are on it too.
CREATE OR REPLACE FUNCTION public.add_company_logins_to_new_vessel()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  INSERT INTO vessel_members (vessel_id, user_id, role, display_name, email)
  SELECT NEW.id, cl.user_id, 'office', cl.display_name, cl.email
  FROM company_logins cl
  WHERE cl.company_id = NEW.company_id
  ON CONFLICT (vessel_id, user_id) DO NOTHING;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_vessels_company_logins ON vessels;
CREATE TRIGGER trg_vessels_company_logins
  AFTER INSERT ON vessels
  FOR EACH ROW EXECUTE FUNCTION public.add_company_logins_to_new_vessel();

COMMENT ON TABLE company_logins IS
  'Logins that order for every boat under a company (office contact). Mirrored onto vessel_members per boat. See 107.';
