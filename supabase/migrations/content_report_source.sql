-- Existing installations only. Keep the site's current report policies,
-- ownership checks, throttling, and cleanup schedule unchanged.
BEGIN;
-- Source describes the UI where the reporter opened the dialog. It is client
-- supplied and must never determine report ownership or authorize access.
ALTER TABLE public.content_reports
  ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'unknown'
    CHECK (source IN (
      'unknown', 'story_reader', 'bite_explore', 'word_popup', 'bite_word_popup', 'word_bank',
      'add_word', 'flashcard', 'teacher_story_draft', 'user_card', 'blocked_users', 'invite_student',
      'class_member', 'class_invitation', 'class_detail', 'assignment', 'vocabulary_list'
    ));
GRANT INSERT (source) ON public.content_reports TO authenticated;
COMMIT;
