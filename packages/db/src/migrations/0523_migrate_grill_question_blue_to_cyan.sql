-- paperclip:migration-compat online_compatible: an UPDATE on the small companies
-- table; old and new app code read the same jsonb shape either side of the
-- deploy, and no company could have deliberately chosen "blue" for
-- grill_question on purpose — "cyan" did not exist as an option before
-- MON-1410 round 5, so any row still at "blue" is carrying the retired
-- default, never an intentional choice.
UPDATE companies
SET decision_type_color_prefs = jsonb_set(decision_type_color_prefs, '{colors,grill_question}', '"cyan"'::jsonb)
WHERE decision_type_color_prefs->'colors'->>'grill_question' = 'blue';
