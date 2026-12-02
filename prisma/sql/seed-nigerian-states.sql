-- Extend the Region table to all 36 Nigerian states + FCT.
-- Safe to re-run: uses ON CONFLICT DO NOTHING.
INSERT INTO "Region" ("id", "countryId", "name", "createdAt")
SELECT 'region_' || lower(regexp_replace(state, '[^a-zA-Z]', '', 'g')),
       'country_ng',
       state,
       now()
FROM (VALUES
  ('Abia'), ('Adamawa'), ('Akwa Ibom'), ('Anambra'), ('Bauchi'), ('Bayelsa'),
  ('Benue'), ('Borno'), ('Cross River'), ('Delta'), ('Ebonyi'), ('Edo'),
  ('Ekiti'), ('Enugu'), ('Gombe'), ('Imo'), ('Jigawa'), ('Kaduna'), ('Kano'),
  ('Katsina'), ('Kebbi'), ('Kogi'), ('Kwara'), ('Lagos'), ('Nasarawa'),
  ('Niger'), ('Ogun'), ('Ondo'), ('Osun'), ('Oyo'), ('Plateau'), ('Rivers'),
  ('Sokoto'), ('Taraba'), ('Yobe'), ('Zamfara'), ('Federal Capital Territory')
) AS t(state)
ON CONFLICT ("countryId", "name") DO NOTHING;
