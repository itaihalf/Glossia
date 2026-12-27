-- Optional student feedback. Use the existing profile helper and story visibility.
-- No changes to completion, progress, class membership or story cleanup.
BEGIN;

CREATE TABLE IF NOT EXISTS public.story_feedback (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id uuid NOT NULL DEFAULT public.get_my_profile_id()
    REFERENCES public.user_profiles(id) ON DELETE CASCADE,
  -- Story cleanup detaches the rating. Do not retain the title or lesson text.
  story_id uuid REFERENCES public.stories(id) ON DELETE SET NULL,
  difficulty smallint NOT NULL CHECK (difficulty BETWEEN 1 AND 5),
  comment text CHECK (char_length(comment) <= 500),
  language text NOT NULL,
  level text NOT NULL,
  length text NOT NULL,
  is_class_story boolean NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (student_id, story_id)
);
COMMENT ON COLUMN public.story_feedback.difficulty IS
  '1 Smooth cruise, 2 No big deal, 3 Sweet spot, 4 Fair challenge, 5 Tough enchilada';
COMMENT ON COLUMN public.story_feedback.story_id IS
  'Set to null when the original story is removed. Language, level, length and class status remain.';
CREATE INDEX IF NOT EXISTS story_feedback_story_idx ON public.story_feedback(story_id)
  WHERE story_id IS NOT NULL;

ALTER TABLE public.story_feedback ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.story_feedback FROM PUBLIC, anon, authenticated;
GRANT INSERT (story_id, difficulty, comment) ON public.story_feedback TO authenticated;
GRANT SELECT (story_id) ON public.story_feedback TO authenticated;

-- Keep public in the path for older get_my_profile_id() definitions used by
-- existing story policies. All lookups run with the student's own permissions.
CREATE OR REPLACE FUNCTION public.set_story_feedback_context()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  SELECT s.language, s.level, s.length, s.class_id IS NOT NULL
    INTO NEW.language, NEW.level, NEW.length, NEW.is_class_story
    FROM public.stories s
    WHERE s.id = NEW.story_id
      AND EXISTS (SELECT FROM public.user_profiles p
        WHERE p.id = NEW.student_id AND p.auth_user_id = auth.uid()
          AND p.account_type = 'student' AND p.onboarding_complete)
      AND (
        (s.user_id = NEW.student_id AND s.completed)
        -- Class stories are shared. Finishing one updates the student's aggregate
        -- counters without setting completed on the teacher's story.
        OR (s.user_id <> NEW.student_id AND EXISTS (
          SELECT FROM public.class_members m
          WHERE m.class_id = s.class_id AND m.student_user_id = NEW.student_id AND m.status = 'accepted'
        ))
      );
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Story unavailable for feedback' USING ERRCODE = 'P0404';
  END IF;
  NEW.comment := nullif(btrim(NEW.comment, E' \t\n\r\f'), '');
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.set_story_feedback_context() FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE TRIGGER set_story_feedback_context
  BEFORE INSERT ON public.story_feedback FOR EACH ROW EXECUTE FUNCTION public.set_story_feedback_context();

DROP POLICY IF EXISTS feedback_submit ON public.story_feedback;
CREATE POLICY feedback_submit ON public.story_feedback FOR INSERT TO authenticated
  WITH CHECK (student_id = public.get_my_profile_id() AND story_id IS NOT NULL);

-- Students can check whether they already responded when reopening a shared lesson.
-- The column grant above keeps ratings, comments and identities private.
DROP POLICY IF EXISTS feedback_check_own ON public.story_feedback;
CREATE POLICY feedback_check_own ON public.story_feedback FOR SELECT TO authenticated
  USING (
    student_id = public.get_my_profile_id()
    AND EXISTS (SELECT FROM public.user_profiles p
                WHERE p.id = story_feedback.student_id AND p.account_type = 'student' AND p.onboarding_complete)
    AND EXISTS (SELECT FROM public.stories s WHERE s.id = story_feedback.story_id)
  );

COMMIT;
