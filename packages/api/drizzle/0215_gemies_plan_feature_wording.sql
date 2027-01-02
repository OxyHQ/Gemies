-- oxy:deploy-phase=pre
-- The pricing features were seeded while the product was called Alia. The product is Gemies, and the
-- plans page reads these rows. Only the name changes, in place: an admin's other edits stay.
UPDATE "features"
SET "description" = regexp_replace("description", '\mAlia\M', 'Gemies', 'g')
WHERE "description" ~ '\mAlia\M';
--> statement-breakpoint
UPDATE "features"
SET "label" = regexp_replace("label", '\mAlia\M', 'Gemies', 'g')
WHERE "label" ~ '\mAlia\M';
