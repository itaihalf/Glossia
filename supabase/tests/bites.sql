-- Run as the migration owner in a disposable database with the profile trigger.
-- All dates come from this transaction. No push request leaves the database.
BEGIN;
INSERT INTO auth.users(id,email,raw_user_meta_data) VALUES
  ('fab00000-0000-0000-0000-000000000001','bites@example.invalid','{"nickname":"Learner"}'),
  ('fab00000-0000-0000-0000-000000000002','bites-teacher@example.invalid','{"account_type":"teacher"}');
UPDATE public.user_profiles SET onboarding_complete = true, interests = ARRAY['test-sports'],
  current_learning_language = 'el', language_levels = '{"el":"beginner","es":"advanced"}'
  WHERE auth_user_id IN ('fab00000-0000-0000-0000-000000000001','fab00000-0000-0000-0000-000000000002');
SELECT set_config('test.student', id::text, true) FROM public.user_profiles
  WHERE auth_user_id = 'fab00000-0000-0000-0000-000000000001';
SELECT set_config('test.teacher', id::text, true) FROM public.user_profiles
  WHERE auth_user_id = 'fab00000-0000-0000-0000-000000000002';
INSERT INTO public.bites(id, kind, interests, content, source_name, source_url, expires_at) VALUES
  (971,'fact',ARRAY['test-sports','test-history'],'Test fact','Test','https://example.invalid/',NULL),
  (972,'news',ARRAY['test-sports'],'News','Test','https://example.invalid/',now() + interval '1 day'),
  (973,'news',ARRAY['test-other'],'Unrelated news','Test','https://example.invalid/',now() + interval '1 day');
INSERT INTO public.bites(id, kind, interests, content, source_name, source_url, published_at, expires_at) VALUES
  (974,'news',ARRAY['test-sports'],'Expired news','Test','https://example.invalid/',now()-interval '1 day',now());

SET LOCAL ROLE authenticated;
DO $$ BEGIN
  ASSERT NOT has_table_privilege(current_user,'public.bite_subscriptions','SELECT, DELETE');
  ASSERT NOT has_table_privilege(current_user,'public.bite_state','SELECT, INSERT, UPDATE');
  ASSERT NOT has_table_privilege(current_user,'public.bite_variants','SELECT, INSERT, UPDATE');
  ASSERT NOT has_function_privilege(current_user,'public.claim_bite_pushes(integer)','EXECUTE');
  ASSERT to_regprocedure('public.daily_bite(uuid,text,text,text,boolean,integer)') IS NULL;
  ASSERT NOT has_function_privilege('anon','public.daily_bite(uuid,text,text,text,boolean,integer,text)','EXECUTE');
  ASSERT NOT has_function_privilege(current_user,'public.daily_bite(uuid,text,text,text,boolean,integer,text)','EXECUTE');
  ASSERT NOT has_function_privilege(current_user,'public.set_bite_subscription(uuid,jsonb)','EXECUTE');
END $$;

SET LOCAL ROLE service_role;
DO $$
DECLARE
  student uuid := current_setting('test.student')::uuid;
  card jsonb;
  original_card jsonb;
  seen_before bit varying;
  bad_time text;
  today date := (now() AT TIME ZONE 'UTC')::date;
BEGIN
  BEGIN
    PERFORM public.daily_bite(current_setting('test.teacher')::uuid);
    RAISE EXCEPTION 'Teacher could claim a student card';
  EXCEPTION WHEN SQLSTATE 'P0403' THEN NULL;
  END;
  BEGIN
    PERFORM public.daily_bite(student,'Unknown/Zone');
    RAISE EXCEPTION 'Invalid zone reached the push scheduler';
  EXCEPTION WHEN SQLSTATE '22023' THEN NULL;
  END;
  card := public.daily_bite(student, 'UTC');
  ASSERT card->>'notification_time' = '14:00';
  FOREACH bad_time IN ARRAY ARRAY['','9:12','-1:00','05:60','24:00','23:12:00','14:00Z'] LOOP
    BEGIN
      PERFORM public.daily_bite(student, p_notification_time=>bad_time);
      RAISE EXCEPTION 'Accepted invalid time %', bad_time;
    EXCEPTION WHEN SQLSTATE '22023' THEN NULL;
    END;
  END LOOP;
  ASSERT card->>'level' = 'beginner' AND card->>'language' = 'el';
  ASSERT card #>> '{bite,id}' = '972', 'Fresh news must take priority';
  ASSERT card = public.daily_bite(student), 'Refresh changed the selected Bite';
  ASSERT (SELECT seen = B'' FROM public.bite_state WHERE user_id = student), 'Failed generation consumed a bit';
  INSERT INTO public.bite_variants (bite_id,revision,language,level,length,content,translation)
    VALUES (972,1,'el','beginner','short','Test Greek','Test English');
  BEGIN
    INSERT INTO public.bite_variants (bite_id,revision,language,level,length,content,translation)
      VALUES (972,1,'el','beginner','short','Duplicate','Duplicate');
    RAISE EXCEPTION 'Duplicate cached copy';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;
  ASSERT NOT public.confirm_bite(student,971,today);
  ASSERT NOT public.confirm_bite(student,972,today - 1);
  ASSERT public.confirm_bite(student,972,today);
  ASSERT public.confirm_bite(student,972,today);
  ASSERT (SELECT get_bit(seen,971) = 0 AND get_bit(seen,972) = 1 FROM public.bite_state WHERE user_id = student);
  original_card := card;
  SELECT seen INTO STRICT seen_before FROM public.bite_state WHERE user_id = student;
  card := public.daily_bite(student,p_dismissed=>true,p_bite_id=>972);
  ASSERT card->>'bite' IS NULL AND card->>'assigned_id' = '972' AND (card->>'dismissed')::boolean;
  ASSERT public.daily_bite(student) = card, 'Refresh lost the dismissed assignment';
  ASSERT NOT public.confirm_bite(student,972,today), 'Concurrent dismissal lost';
  BEGIN
    PERFORM public.daily_bite(student,p_dismissed=>false,p_bite_id=>971);
    RAISE EXCEPTION 'A stale action could change today''s card';
  EXCEPTION WHEN SQLSTATE 'P0409' THEN NULL;
  END;
  -- Restore using only the ID still available after a refresh. Each visible
  -- reading is confirmed by the API, including reads served from the cache.
  card := public.daily_bite(student,p_dismissed=>false,p_bite_id=>(card->>'assigned_id')::integer);
  ASSERT card = original_card, 'Restoring changed the daily assignment';
  ASSERT public.confirm_bite(student,972,today);
  ASSERT public.daily_bite(student) = original_card, 'Restoration did not survive a refresh';
  ASSERT public.confirm_bite(student,972,today);
  ASSERT (SELECT seen = seen_before FROM public.bite_state WHERE user_id = student),
    'Restoring a Bite changed the seen history';
  ASSERT (SELECT content = 'Test Greek' AND translation = 'Test English'
    FROM public.bite_variants WHERE bite_id = 972 AND revision = 1
      AND language = 'el' AND level = 'beginner' AND length = 'short'),
    'Restoration lost the original cached translation';
  ASSERT public.daily_bite(student,p_mode=>'facts')->>'bite' IS NULL, 'Mode switch rolled a second card';
  UPDATE public.bite_state SET assigned_on = today - 1 WHERE user_id = student;
  ASSERT public.daily_bite(student,p_mode=>'both') #>> '{bite,id}' = '971', 'Fact lost to news';
  ASSERT public.confirm_bite(student,971,today);
END $$;

RESET ROLE;
UPDATE public.user_profiles SET current_learning_language = 'es', interests = ARRAY['test-history']
  WHERE id = current_setting('test.student')::uuid;
UPDATE public.bites SET content = 'Corrected fact', revision = 2 WHERE id = 971;
UPDATE public.bite_state SET assigned_on = assigned_on - 1 WHERE user_id = current_setting('test.student')::uuid;
DO $$ BEGIN
  ASSERT public.daily_bite(current_setting('test.student')::uuid)->>'bite' IS NULL,
    'New language, tag, or revision reintroduced a seen fact';
END $$;
INSERT INTO public.bites(id, interests, content, source_name, source_url)
  VALUES (1010, ARRAY['test-history'], 'New fact', 'Test', 'https://example.invalid/');

-- Choose an IANA fixed-offset zone currently in the 14:00 hour, at any UTC test time.
SET LOCAL ROLE service_role;
DO $$
DECLARE
  student uuid := current_setting('test.student')::uuid;
  tz text;
  local_now timestamp;
  chosen text;
  today date;
  ticket uuid;
  card jsonb;
  sub jsonb := '{"endpoint":"https://example.invalid/bite","keys":{"p256dh":"test","auth":"secret"}}';
BEGIN
  SELECT name INTO STRICT tz FROM pg_catalog.pg_timezone_names
    WHERE name LIKE 'Etc/GMT%' AND extract(hour FROM now() AT TIME ZONE name)=14 LIMIT 1;
  local_now := now() AT TIME ZONE tz;
  today := local_now::date;
  UPDATE public.bite_state SET assigned_on = today-1 WHERE user_id = student;
  card := public.daily_bite(student,tz,'both','long');
  ASSERT card #>> '{bite,id}' = '1010' AND card->>'level' = 'advanced' AND card->>'length' = 'long';
  ASSERT public.confirm_bite(student,1010,today);
  ASSERT (SELECT get_bit(seen,971) = 1 AND get_bit(seen,1010) = 1 FROM public.bite_state WHERE user_id = student);
  PERFORM public.set_bite_subscription(student,sub);
  ASSERT (public.daily_bite(student)->>'push_enabled')::boolean;
  -- Pretend the schedule was set yesterday so the default is due, then vary opt-in time.
  UPDATE public.bite_state SET schedule_changed_at = now() - interval '1 day' WHERE user_id = student;
  UPDATE public.bite_subscriptions SET created_at = now() + interval '1 second' WHERE user_id = student;
  ASSERT NOT EXISTS (SELECT FROM public.claim_bite_pushes() WHERE user_id = student), 'Late opt-in sent immediately';
  UPDATE public.bite_subscriptions SET created_at = now() - interval '1 day' WHERE user_id = student;
  PERFORM public.daily_bite(student,p_mode=>'off');
  ASSERT NOT EXISTS (SELECT FROM public.claim_bite_pushes() WHERE user_id = student), 'Off mode sent push';
  PERFORM public.daily_bite(student,p_mode=>'both',p_dismissed=>true,p_bite_id=>1010);
  ASSERT NOT EXISTS (SELECT FROM public.claim_bite_pushes() WHERE user_id = student), 'Dismissed item pushed';
  PERFORM public.daily_bite(student,p_dismissed=>false,p_bite_id=>1010);
  UPDATE public.bite_state SET timezone = (SELECT name FROM pg_catalog.pg_timezone_names
    WHERE name LIKE 'Etc/GMT%' AND extract(hour FROM now() AT TIME ZONE name)=15 LIMIT 1)
    WHERE user_id = student;
  ASSERT NOT EXISTS (SELECT FROM public.claim_bite_pushes() WHERE user_id = student), 'Sent outside local 14:00 hour';
  UPDATE public.bite_state SET timezone = tz WHERE user_id = student;
  SELECT receipt INTO STRICT ticket FROM public.claim_bite_pushes() WHERE user_id = student AND date = today;
  ASSERT ticket IS NOT NULL;
  ASSERT public.confirm_bite(student,1010,today);
  ASSERT (SELECT push_receipt = ticket FROM public.bite_state WHERE user_id = student);
  ASSERT NOT EXISTS (SELECT FROM public.claim_bite_pushes() WHERE user_id = student), 'Duplicate claim';
  ASSERT public.retry_bite_push(student,today);
  ASSERT NOT EXISTS (SELECT FROM public.claim_bite_pushes() WHERE user_id = student), 'Retry skipped backoff';
  FOR attempt IN 2..3 LOOP
    UPDATE public.bite_state SET retry_at = now() WHERE user_id = student;
    ASSERT EXISTS (SELECT FROM public.claim_bite_pushes() WHERE user_id = student AND receipt <> ticket);
    ASSERT public.retry_bite_push(student,today) = (attempt < 3);
  END LOOP;
  -- A future choice neither sends early nor clears the already claimed local day.
  chosen := to_char(local_now + interval '1 minute','HH24:MI');
  ASSERT public.daily_bite(student,p_notification_time=>chosen)->>'notification_time' = chosen;
  ASSERT (SELECT push_date = today FROM public.bite_state WHERE user_id = student);
  UPDATE public.bite_state SET push_date = NULL WHERE user_id = student;
  ASSERT NOT EXISTS (SELECT FROM public.claim_bite_pushes() WHERE user_id = student), 'Pushed a minute early';

  -- Backdating the time into the catch-up window must not trigger an immediate push.
  chosen := to_char(local_now - interval '2 minutes','HH24:MI');
  PERFORM public.daily_bite(student,p_notification_time=>chosen);
  ASSERT public.daily_bite(student)->>'notification_time' = chosen;
  ASSERT NOT EXISTS (SELECT FROM public.claim_bite_pushes() WHERE user_id = student), 'Past edit sent immediately';
  UPDATE public.bite_state SET schedule_changed_at = now() - interval '1 day' WHERE user_id = student;
  PERFORM public.daily_bite(student,p_notification_time=>chosen);
  ASSERT EXISTS (SELECT FROM public.claim_bite_pushes() WHERE user_id = student AND date=today),
    'Saving the same time suppressed a due push';
  PERFORM public.daily_bite(student,p_notification_time=>to_char(local_now - interval '1 minute','HH24:MI'));
  UPDATE public.bite_state SET schedule_changed_at = now() - interval '1 day' WHERE user_id = student;
  ASSERT NOT EXISTS (SELECT FROM public.claim_bite_pushes() WHERE user_id = student), 'Later choice sent twice';

  -- A late-night retry must not consume tomorrow's card. A midnight alert is valid.
  SELECT name INTO STRICT tz FROM pg_catalog.pg_timezone_names
    WHERE name LIKE 'Etc/GMT%' AND extract(hour FROM now() AT TIME ZONE name)=0 LIMIT 1;
  today := (now() AT TIME ZONE tz)::date;
  UPDATE public.bite_state SET timezone=tz, notification_time='23:59',
    assigned_on=today-1, push_date=today-1, retry_at=now() WHERE user_id = student;
  ASSERT NOT EXISTS (SELECT FROM public.claim_bite_pushes() WHERE user_id = student), 'Retry crossed midnight';
  UPDATE public.bite_state SET notification_time='00:00' WHERE user_id = student;
  ASSERT EXISTS (SELECT FROM public.claim_bite_pushes() WHERE user_id = student AND date=today), 'Missed midnight';
  PERFORM public.set_bite_subscription(student,NULL);
  ASSERT NOT (public.daily_bite(student)->>'push_enabled')::boolean;
  ASSERT (SELECT push_receipt IS NULL FROM public.bite_state WHERE user_id = student);
  PERFORM public.set_bite_subscription(student,sub);
END $$;

RESET ROLE;
DELETE FROM auth.users WHERE id = 'fab00000-0000-0000-0000-000000000001';
DO $$ BEGIN
  ASSERT NOT EXISTS (SELECT FROM public.bite_state WHERE user_id = current_setting('test.student')::uuid);
  ASSERT NOT EXISTS (SELECT FROM public.bite_subscriptions WHERE user_id = current_setting('test.student')::uuid);
END $$;
ROLLBACK;
