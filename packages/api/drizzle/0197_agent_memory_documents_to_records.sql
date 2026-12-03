-- oxy:deploy-phase=post
--
-- The gemies' file memory (`agent_memory_documents`) becomes one record per remembered thing in
-- `agent_memories`: `long_term`, `user_stated`, importance 2 (docs/memory-system.md).
--
-- Post phase: the image this release replaces still writes the files, so they are copied once it is
-- gone. Nothing is deleted: the files stay as an archive the code never reads, and forgetting a
-- migrated record forgets the file it came from (`source_document_id`).
--
-- One record per top-level line, with the lines indented under it and any fenced block kept whole.
-- A record is prefixed with its topic file's name and the heading above it; a heading with nothing
-- under it is a record of its own. Rules (`---`) carry nothing and are left out. The same text
-- twice for one gemie and person is one record.
DO $migration$
DECLARE
  document record;
  line text;
  line_no integer;
  topic text;
  heading text;
  heading_level integer;
  heading_used boolean;
  block text;
  in_fence boolean;
  entries text[];
  entry text;
  level integer;
  writer text;
BEGIN
  FOR document IN
    SELECT * FROM "agent_memory_documents"
    ORDER BY "agent_id", "oxy_user_id", ("path" <> 'MEMORY.md'), "path"
  LOOP
    topic := nullif(regexp_replace(regexp_replace(document."path", '^(MEMORY\.md|memory/)', ''), '\.md$', ''), '');
    heading := NULL;
    heading_level := 0;
    heading_used := true;
    block := NULL;
    in_fence := false;
    entries := '{}';

    -- The final empty line closes whatever the last real line left open.
    FOREACH line IN ARRAY string_to_array(replace(document."content", E'\r', ''), E'\n') || ARRAY['']
    LOOP
      IF in_fence THEN
        block := block || E'\n' || line;
        in_fence := line !~ '^\s*```';
        CONTINUE;
      END IF;

      level := length(coalesce(substring(line FROM '^(#{1,6})\s+\S'), ''));

      -- Anything but an indented continuation closes the open block.
      IF block IS NOT NULL AND (level > 0 OR btrim(line, E' \t') = '' OR line !~ '^\s') THEN
        entries := entries || concat_ws(': ', topic, heading, block);
        heading_used := true;
        block := NULL;
      END IF;

      IF level > 0 THEN
        IF NOT heading_used AND level <= heading_level THEN
          entries := entries || concat_ws(': ', topic, heading);
        END IF;
        heading := btrim(regexp_replace(line, '^#{1,6}\s+', ''), E' \t');
        heading_level := level;
        heading_used := false;
      ELSIF btrim(line, E' \t') = '' OR line ~ '^\s*([-*_])(\s*\1){2,}\s*$' THEN
        CONTINUE;
      ELSE
        IF block IS NULL THEN
          block := btrim(regexp_replace(line, '^\s*[-*+]\s+', ''), E' \t');
        ELSE
          block := block || E'\n' || line;
        END IF;
        in_fence := line ~ '^\s*```' AND line !~ '```.*```';
      END IF;
    END LOOP;

    IF block IS NOT NULL THEN
      entries := entries || concat_ws(': ', topic, heading, block);
      heading_used := true;
    END IF;
    IF NOT heading_used THEN
      entries := entries || concat_ws(': ', topic, heading);
    END IF;

    SELECT j."actor_oxy_account_id" INTO writer
    FROM "agent_memory_journal" j
    WHERE j."document_id" = document."id"
    ORDER BY j."created_at" DESC
    LIMIT 1;

    line_no := 0;
    FOREACH entry IN ARRAY entries
    LOOP
      line_no := line_no + 1;
      CONTINUE WHEN btrim(entry, E' \t\n') = '';
      INSERT INTO "agent_memories" (
        "id", "agent_id", "oxy_user_id", "actor_oxy_account_id", "type", "content",
        "importance", "source", "confidence", "source_document_id", "created_at", "updated_at"
      )
      SELECT
        gen_random_uuid()::text, document."agent_id", document."oxy_user_id",
        coalesce(writer, document."agent_id"), 'long_term', entry,
        2, 'user_stated', 1, document."id",
        -- The file's own order, which a shared timestamp would lose.
        date_trunc('milliseconds', document."created_at") + line_no * interval '1 millisecond',
        document."updated_at"
      WHERE NOT EXISTS (
        SELECT 1 FROM "agent_memories" m
        WHERE m."agent_id" = document."agent_id"
          AND m."oxy_user_id" = document."oxy_user_id"
          AND m."content" = entry
      );
    END LOOP;
  END LOOP;
END
$migration$;
