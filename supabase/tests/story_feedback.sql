-- Run as the migration owner in a disposable database with the signup trigger
-- and the app's non-recursive class access policies. All fixtures roll back.
BEGIN;
INSERT INTO auth.users(id,email,raw_user_meta_data) VALUES
  ('fa030000-0000-0000-0000-000000000001','reader@example.invalid','{"nickname":"Reader"}'),
  ('fa030000-0000-0000-0000-000000000002','other@example.invalid','{"nickname":"Other"}'),
  ('fa030000-0000-0000-0000-000000000003','teacher@example.invalid','{"account_type":"teacher"}');
UPDATE public.user_profiles SET onboarding_complete = true
  WHERE auth_user_id IN ('fa030000-0000-0000-0000-000000000001','fa030000-0000-0000-0000-000000000002',
                         'fa030000-0000-0000-0000-000000000003');
SELECT set_config('test.reader',id::text,true) FROM public.user_profiles
  WHERE auth_user_id = 'fa030000-0000-0000-0000-000000000001';
SELECT set_config('test.other',id::text,true) FROM public.user_profiles
  WHERE auth_user_id = 'fa030000-0000-0000-0000-000000000002';
DO $$
DECLARE
  reader uuid := current_setting('test.reader')::uuid;
  teacher uuid := (SELECT id FROM public.user_profiles
    WHERE auth_user_id = 'fa030000-0000-0000-0000-000000000003');
  lesson uuid;
BEGIN
  INSERT INTO public.classes(teacher_user_id,name,language,level)
    VALUES (teacher,'Example','es','novice') RETURNING id INTO lesson;
  INSERT INTO public.class_members(class_id,student_user_id,status) VALUES
    (lesson,reader,'accepted'),(lesson,current_setting('test.other')::uuid,'pending');
  INSERT INTO public.stories(id,user_id,class_id,teacher_user_id,title,content,language,level,length,completed) VALUES
    ('fa030001-0000-0000-0000-000000000001',reader,NULL,NULL,'Personal','Text','el','advanced','long',true),
    ('fa030001-0000-0000-0000-000000000002',reader,NULL,NULL,'Unfinished','Text','el','beginner','short',false),
    ('fa030001-0000-0000-0000-000000000003',teacher,lesson,teacher,'Shared','Text','es','novice','medium',false),
    ('fa030001-0000-0000-0000-000000000004',teacher,NULL,NULL,'Teacher','Text','el','beginner','short',true);
END $$;

SET LOCAL ROLE anon;
DO $$ BEGIN
  ASSERT NOT has_any_column_privilege(current_user,'public.story_feedback','SELECT, INSERT, UPDATE');
END $$;

SET LOCAL ROLE authenticated;
DO $$
DECLARE
  personal uuid := 'fa030001-0000-0000-0000-000000000001';
  unfinished uuid := 'fa030001-0000-0000-0000-000000000002';
  shared uuid := 'fa030001-0000-0000-0000-000000000003';
BEGIN
  PERFORM set_config('request.jwt.claim.sub','fa030000-0000-0000-0000-000000000001',true);
  ASSERT NOT has_any_column_privilege(current_user,'public.story_feedback','UPDATE');
  ASSERT NOT has_table_privilege(current_user,'public.story_feedback','DELETE, TRUNCATE');
  ASSERT NOT has_column_privilege(current_user,'public.story_feedback','language','INSERT');
  ASSERT NOT has_column_privilege(current_user,'public.story_feedback','comment','SELECT');
  ASSERT NOT has_column_privilege(current_user,'public.story_feedback','difficulty','SELECT');
  ASSERT NOT has_column_privilege(current_user,'public.story_feedback','student_id','SELECT');
  BEGIN
    INSERT INTO public.story_feedback(student_id,story_id,difficulty)
      VALUES (current_setting('test.other')::uuid,personal,3);
    RAISE EXCEPTION 'Forged student identity';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    INSERT INTO public.story_feedback(story_id,difficulty) VALUES (unfinished,3);
    RAISE EXCEPTION 'Unfinished personal story accepted';
  EXCEPTION WHEN SQLSTATE 'P0404' THEN NULL;
  END;
  BEGIN
    INSERT INTO public.story_feedback(story_id,difficulty) VALUES (NULL,3);
    RAISE EXCEPTION 'Detached submission accepted';
  EXCEPTION WHEN SQLSTATE 'P0404' THEN NULL;
  END;
  BEGIN
    INSERT INTO public.story_feedback(story_id,difficulty) VALUES (personal,6);
    RAISE EXCEPTION 'Out-of-range rating';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    INSERT INTO public.story_feedback(story_id,difficulty,comment) VALUES (personal,3,repeat('x',501));
    RAISE EXCEPTION 'Oversized comment';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  INSERT INTO public.story_feedback(story_id,difficulty,comment) VALUES (personal,1,'  A short comment  ');
  INSERT INTO public.story_feedback(story_id,difficulty,comment) VALUES (shared,5,'   ');
  ASSERT (SELECT count(story_id) = 2 FROM public.story_feedback);
  BEGIN
    INSERT INTO public.story_feedback(story_id,difficulty) VALUES (shared,2);
    RAISE EXCEPTION 'Duplicate rating';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;

  PERFORM set_config('request.jwt.claim.sub','fa030000-0000-0000-0000-000000000002',true);
  BEGIN
    INSERT INTO public.story_feedback(story_id,difficulty) VALUES (personal,2);
    RAISE EXCEPTION 'Rated another student''s story';
  EXCEPTION WHEN SQLSTATE 'P0404' THEN NULL;
  END;
  BEGIN
    INSERT INTO public.story_feedback(story_id,difficulty) VALUES (shared,2);
    RAISE EXCEPTION 'Pending invitation gave access';
  EXCEPTION WHEN SQLSTATE 'P0404' THEN NULL;
  END;
  UPDATE public.class_members SET status = 'accepted' WHERE student_user_id = current_setting('test.other')::uuid;
  ASSERT FOUND;
  ASSERT NOT EXISTS (SELECT story_id FROM public.story_feedback), 'Classmate could see another student''s submission';
  INSERT INTO public.story_feedback(story_id,difficulty) VALUES (shared,3);
  ASSERT (SELECT story_id = shared FROM public.story_feedback);
  DELETE FROM public.class_members WHERE student_user_id = current_setting('test.other')::uuid;
  ASSERT NOT EXISTS (SELECT story_id FROM public.story_feedback), 'Former student can still see shared story IDs';

  PERFORM set_config('request.jwt.claim.sub','fa030000-0000-0000-0000-000000000003',true);
  ASSERT NOT EXISTS (SELECT story_id FROM public.story_feedback), 'Teacher saw private feedback';
  BEGIN
    INSERT INTO public.story_feedback(story_id,difficulty) VALUES ('fa030001-0000-0000-0000-000000000004',2);
    RAISE EXCEPTION 'Teacher preview could submit feedback';
  EXCEPTION WHEN SQLSTATE 'P0404' THEN NULL;
  END;
END $$;

RESET ROLE;
DO $$
DECLARE
  reader uuid := current_setting('test.reader')::uuid;
BEGIN
  ASSERT EXISTS (SELECT FROM public.story_feedback WHERE student_id = reader AND difficulty = 1
    AND comment = 'A short comment' AND NOT is_class_story AND language = 'el' AND level = 'advanced' AND length = 'long');
  ASSERT EXISTS (SELECT FROM public.story_feedback WHERE student_id = reader AND difficulty = 5
    AND comment IS NULL AND is_class_story AND language = 'es' AND level = 'novice' AND length = 'medium');
  DELETE FROM public.stories WHERE id IN ('fa030001-0000-0000-0000-000000000001','fa030001-0000-0000-0000-000000000003');
  ASSERT (SELECT count(*) = 2 FROM public.story_feedback WHERE student_id = reader AND story_id IS NULL);
  DELETE FROM auth.users WHERE id = 'fa030000-0000-0000-0000-000000000001';
  ASSERT NOT EXISTS (SELECT FROM public.story_feedback WHERE student_id = reader);
  ASSERT EXISTS (SELECT FROM public.story_feedback WHERE student_id = current_setting('test.other')::uuid);
END $$;
ROLLBACK;
