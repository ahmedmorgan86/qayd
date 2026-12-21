-- A journal line did not name the asset it depreciates. The only link was the code at the end of the
-- description, so an asset created with a retired asset's code inherited its history: the declining
-- base started below cost and the asset was under-charged for the rest of its life, with nothing on
-- any screen to show it. Measured on 21 Dec: PC-1 read 785,909 on a used database.
--
-- The column is nullable and stays nullable: every line written before today has no asset, and the
-- reader falls back to the description marker for those, so an existing company's history keeps
-- reading the same number it read yesterday. Only a line that names an asset is matched by id.
ALTER TABLE journal_lines ADD COLUMN IF NOT EXISTS fixed_asset_id INTEGER;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'journal_lines_fixed_asset_fk') THEN
    ALTER TABLE journal_lines ADD CONSTRAINT journal_lines_fixed_asset_fk
      FOREIGN KEY (fixed_asset_id) REFERENCES fixed_assets (id);
  END IF;
END $$;
