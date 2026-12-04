-- oxy:deploy-phase=post
-- A gemie set up to remember its person can also call them (docs/calls-api.md): the `calls` family
-- joins every gemie that holds `memory`, Alia among them. Post: the previous image refuses a grant
-- it does not know when an editor saves it back.
UPDATE "agents" SET "capability_grants" = array_append("capability_grants", 'calls')
WHERE 'memory' = ANY("capability_grants") AND NOT 'calls' = ANY("capability_grants");
