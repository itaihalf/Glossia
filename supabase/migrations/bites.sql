-- Shared catalog, one compact progress record and at most one push device per student.
-- Run as the migration owner. All access goes through the authenticated server or worker.
BEGIN;

CREATE TABLE IF NOT EXISTS public.bites (
  -- Use dense, permanent IDs. Never recycle an ID, even for expired news.
  id integer PRIMARY KEY CHECK (id >= 0),
  kind text NOT NULL DEFAULT 'fact' CHECK (kind IN ('fact','news')),
  interests text[] NOT NULL CHECK (cardinality(interests) > 0),
  content text NOT NULL CHECK (btrim(content) <> ''),
  source_name text NOT NULL CHECK (btrim(source_name) <> ''),
  source_url text NOT NULL CHECK (source_url ~ '^https://[^[:space:]]+$'),
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  published_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz,
  active boolean NOT NULL DEFAULT true,
  CHECK (kind <> 'news' OR (expires_at IS NOT NULL AND isfinite(expires_at))),
  CHECK (expires_at > published_at)
);

CREATE OR REPLACE FUNCTION public.protect_bite_identity()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
  IF TG_OP = 'DELETE' OR NEW.id <> OLD.id OR NEW.kind <> OLD.kind THEN
    RAISE EXCEPTION 'Retire Bites with active=false. IDs and kinds are permanent.';
  END IF;
  IF NEW.revision < OLD.revision OR (NEW.content <> OLD.content AND NEW.revision = OLD.revision) THEN
    RAISE EXCEPTION 'Increase revision when correcting the English source text';
  END IF;
  RETURN NEW;
END;
$$;
CREATE OR REPLACE TRIGGER protect_bite_identity
  BEFORE UPDATE OR DELETE ON public.bites FOR EACH ROW EXECUTE FUNCTION public.protect_bite_identity();

CREATE TABLE IF NOT EXISTS public.bite_variants (
  bite_id integer NOT NULL REFERENCES public.bites(id),
  revision integer NOT NULL CHECK (revision > 0),
  language text NOT NULL,
  level text NOT NULL CHECK (level IN ('complete_beginner','beginner','novice','intermediate','advanced')),
  length text NOT NULL CHECK (length IN ('short','medium','long')),
  content text NOT NULL CHECK (btrim(content) <> ''),
  translation text NOT NULL CHECK (btrim(translation) <> ''),
  PRIMARY KEY (bite_id, revision, language, level, length)
);

CREATE TABLE IF NOT EXISTS public.bite_state (
  user_id uuid PRIMARY KEY REFERENCES public.user_profiles(id) ON DELETE CASCADE,
  mode text NOT NULL DEFAULT 'both' CHECK (mode IN ('both','facts','news','off')),
  length text NOT NULL DEFAULT 'short' CHECK (length IN ('short','medium','long')),
  timezone text NOT NULL DEFAULT 'UTC',
  seen bit varying NOT NULL DEFAULT B'',
  assigned_on date,
  assigned_id integer REFERENCES public.bites(id),
  dismissed boolean NOT NULL DEFAULT false,
  push_date date,
  push_receipt uuid,
  push_attempts integer NOT NULL DEFAULT 0,
  retry_at timestamptz
);
-- Also upgrades existing subscriptions made before notification times were editable.
ALTER TABLE public.bite_state
  ADD COLUMN IF NOT EXISTS notification_time time without time zone NOT NULL DEFAULT time '14:00'
    CHECK (notification_time < time '24:00' AND extract(second FROM notification_time) = 0),
  ADD COLUMN IF NOT EXISTS schedule_changed_at timestamptz;
CREATE UNIQUE INDEX IF NOT EXISTS bite_push_receipts ON public.bite_state(push_receipt)
  WHERE push_receipt IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.bite_subscriptions (
  user_id uuid PRIMARY KEY REFERENCES public.bite_state(user_id) ON DELETE CASCADE,
  subscription jsonb NOT NULL,
  endpoint text GENERATED ALWAYS AS (subscription->>'endpoint') STORED NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (endpoint ~ '^https://[^[:space:]]+$'
    AND coalesce(subscription #>> '{keys,auth}', '') <> ''
    AND coalesce(subscription #>> '{keys,p256dh}', '') <> '')
);

ALTER TABLE public.bites ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bite_variants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bite_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bite_subscriptions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.bites, public.bite_variants, public.bite_state, public.bite_subscriptions
  FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.bites TO service_role;
GRANT SELECT, INSERT, UPDATE ON public.bite_variants, public.bite_state TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.bite_subscriptions TO service_role;

-- Invalidate the one-use notification-close capability if its device goes away.
CREATE OR REPLACE FUNCTION public.clear_bite_receipt()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
  UPDATE public.bite_state SET push_receipt = NULL WHERE user_id = OLD.user_id;
  RETURN NULL;
END;
$$;
CREATE OR REPLACE TRIGGER clear_bite_receipt
  AFTER UPDATE OR DELETE ON public.bite_subscriptions FOR EACH ROW EXECUTE FUNCTION public.clear_bite_receipt();

-- Avoid ambiguous PostgREST calls after adding a seventh optional parameter.
DROP FUNCTION IF EXISTS public.daily_bite(uuid,text,text,text,boolean,integer);

-- A reservation survives refresh and concurrent requests. An unrenderable reservation
-- costs no bit. An expired, hidden or dismissed card never rolls a second card today.
CREATE OR REPLACE FUNCTION public.daily_bite(
  p_user_id uuid, p_timezone text DEFAULT NULL, p_mode text DEFAULT NULL,
  p_length text DEFAULT NULL, p_dismissed boolean DEFAULT NULL, p_bite_id integer DEFAULT NULL,
  p_notification_time text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  s public.bite_state%ROWTYPE;
  item public.bites%ROWTYPE;
  today date;
  lang text;
  skill text;
  topics text[];
BEGIN
  SELECT p.current_learning_language, p.language_levels ->> p.current_learning_language,
         coalesce(p.interests, ARRAY[]::text[])
    INTO lang, skill, topics
    FROM public.user_profiles p
    WHERE p.id = p_user_id AND p.account_type = 'student' AND p.onboarding_complete;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Student profile required' USING ERRCODE = 'P0403';
  END IF;

  INSERT INTO public.bite_state(user_id) VALUES (p_user_id) ON CONFLICT DO NOTHING;
  SELECT * INTO STRICT s FROM public.bite_state WHERE user_id = p_user_id FOR UPDATE;
  IF p_timezone IS NOT NULL AND p_timezone <> s.timezone AND
     NOT EXISTS (SELECT FROM pg_catalog.pg_timezone_names WHERE name = p_timezone) THEN
    RAISE EXCEPTION 'Unknown time zone' USING ERRCODE = '22023';
  END IF;
  IF p_notification_time !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' THEN
    RAISE EXCEPTION 'Notification time must use HH:MM' USING ERRCODE = '22023';
  END IF;
  IF p_notification_time::time <> s.notification_time OR p_timezone <> s.timezone THEN
    -- A new schedule cannot trigger a late push for a time that already passed.
    -- Keep push_date so a later choice never causes a second push on the same day.
    s.schedule_changed_at := now();
    s.push_receipt := NULL;
    s.retry_at := NULL;
  END IF;
  s.notification_time := coalesce(p_notification_time::time, s.notification_time);
  s.timezone := coalesce(p_timezone, s.timezone);
  s.mode := coalesce(p_mode, s.mode);
  s.length := coalesce(p_length, s.length);
  today := (now() AT TIME ZONE s.timezone)::date;

  IF p_dismissed IS NOT NULL THEN
    IF s.assigned_on IS DISTINCT FROM today OR s.assigned_id IS NULL OR
       p_bite_id IS DISTINCT FROM s.assigned_id THEN
      RAISE EXCEPTION 'This Bite is no longer current' USING ERRCODE = 'P0409';
    END IF;
    s.dismissed := p_dismissed;
  END IF;

  IF s.assigned_on IS NULL OR s.assigned_on < today THEN
    s.assigned_on := today;
    s.assigned_id := NULL;
    s.dismissed := false;
  END IF;
  IF s.push_date IS DISTINCT FROM today OR s.mode = 'off' OR p_dismissed IS NOT NULL THEN
    s.push_receipt := NULL;
  END IF;
  IF s.mode <> 'off' AND NOT s.dismissed AND s.assigned_on = today AND lang IS NOT NULL THEN
    SELECT b.* INTO item FROM public.bites b
      WHERE b.active AND b.published_at <= now() AND (b.expires_at IS NULL OR b.expires_at > now())
        AND (b.interests && topics OR (cardinality(topics) = 0 AND b.kind = 'fact'))
        AND (s.mode = 'both' OR s.mode = CASE b.kind WHEN 'fact' THEN 'facts' ELSE 'news' END)
        AND CASE
          WHEN s.assigned_id IS NOT NULL THEN b.id = s.assigned_id
          WHEN b.id >= bit_length(s.seen) THEN true
          ELSE get_bit(s.seen, b.id) = 0
        END
      ORDER BY (b.kind = 'news') DESC, CASE WHEN b.kind = 'news' THEN b.published_at END DESC,
               random() LIMIT 1;
    s.assigned_id := coalesce(s.assigned_id, item.id);
  END IF;
  UPDATE public.bite_state AS st SET
    timezone = s.timezone, mode = s.mode, length = s.length,
    notification_time = s.notification_time, schedule_changed_at = s.schedule_changed_at,
    assigned_on = s.assigned_on, assigned_id = s.assigned_id, dismissed = s.dismissed,
    push_receipt = s.push_receipt, retry_at = s.retry_at
    WHERE st.user_id = p_user_id AND st IS DISTINCT FROM s;

  RETURN jsonb_build_object(
    'date', today, 'mode', s.mode, 'length', s.length, 'timezone', s.timezone,
    'notification_time', to_char(s.notification_time, 'HH24:MI'),
    'language', lang, 'level', skill, 'interests', topics, 'dismissed', s.dismissed,
    'push_enabled', EXISTS (SELECT FROM public.bite_subscriptions WHERE user_id = p_user_id),
    'assigned_id', s.assigned_id, 'bite', CASE WHEN item.id IS NOT NULL THEN to_jsonb(item) END
  );
END;
$$;

-- Call after obtaining a complete variant. Revalidate the reservation under its row lock
-- in case it was dismissed, withdrawn or expired while the variant was being prepared.
CREATE OR REPLACE FUNCTION public.confirm_bite(p_user_id uuid, p_bite_id integer, p_date date)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  current_card jsonb := public.daily_bite(p_user_id);
BEGIN
  IF p_bite_id IS NULL OR (current_card #>> '{bite,id}')::integer IS DISTINCT FROM p_bite_id
     OR (current_card->>'date')::date IS DISTINCT FROM p_date THEN
    RETURN false;
  END IF;
  UPDATE public.bite_state
    SET seen = set_bit(seen || repeat('0', greatest(0, p_bite_id + 1 - bit_length(seen)))::varbit,
                       p_bite_id, 1)
    WHERE user_id = p_user_id AND CASE
      WHEN p_bite_id >= bit_length(seen) THEN true ELSE get_bit(seen, p_bite_id) = 0 END;
  RETURN true;
END;
$$;

-- Register one current device. Moving a shared browser to a different signed-in
-- account must not leave the previous account's pushes on that browser.
CREATE OR REPLACE FUNCTION public.set_bite_subscription(p_user_id uuid, p_subscription jsonb)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
  IF p_subscription IS NULL THEN
    DELETE FROM public.bite_subscriptions WHERE user_id = p_user_id;
    RETURN;
  END IF;
  IF NOT EXISTS (SELECT FROM public.user_profiles
                 WHERE id = p_user_id AND account_type = 'student' AND onboarding_complete) THEN
    RAISE EXCEPTION 'Student profile required' USING ERRCODE = 'P0403';
  END IF;
  INSERT INTO public.bite_state(user_id) VALUES (p_user_id) ON CONFLICT DO NOTHING;
  DELETE FROM public.bite_subscriptions
    WHERE endpoint = p_subscription->>'endpoint' AND user_id <> p_user_id
      AND subscription->'keys' = p_subscription->'keys';
  INSERT INTO public.bite_subscriptions(user_id, subscription) VALUES (p_user_id, p_subscription)
    ON CONFLICT (user_id) DO UPDATE SET
      subscription = excluded.subscription, created_at = now()
    WHERE public.bite_subscriptions.subscription IS DISTINCT FROM excluded.subscription;
END;
$$;

-- Workers poll every minute. Derive the instant from today's calendar date in the
-- subscriber's zone, so DST changes and UTC day boundaries follow local time.
-- Allow one hour for catch-up and retries, ending at local midnight at the latest.
-- Commit a claim before returning it. Concurrent invocations skip locked users and
-- only explicit transient failures can re-enter this day's queue.
CREATE OR REPLACE FUNCTION public.claim_bite_pushes(p_limit integer DEFAULT 50)
RETURNS TABLE(user_id uuid, subscription jsonb, date date, receipt uuid)
LANGUAGE sql SECURITY INVOKER SET search_path = '' AS $$
  WITH due AS (
    SELECT st.user_id, sub.subscription, t.slot
      FROM public.bite_subscriptions sub
      JOIN public.bite_state st ON st.user_id = sub.user_id
      JOIN public.user_profiles p ON p.id = st.user_id
      CROSS JOIN LATERAL (SELECT (now() AT TIME ZONE st.timezone)::date AS slot) t
      CROSS JOIN LATERAL (SELECT (t.slot + st.notification_time) AT TIME ZONE st.timezone AS due_at) d
      WHERE st.mode <> 'off' AND p.account_type = 'student' AND p.onboarding_complete
        AND p.current_learning_language IS NOT NULL
        AND now() >= d.due_at AND now() < d.due_at + interval '1 hour'
        AND sub.created_at <= d.due_at
        AND (st.schedule_changed_at IS NULL OR st.schedule_changed_at <= d.due_at)
        AND (st.assigned_on IS NULL OR st.assigned_on < t.slot
             OR (st.assigned_on = t.slot AND NOT st.dismissed))
        AND (st.push_date IS NULL OR st.push_date < t.slot
             OR (st.push_date = t.slot AND st.retry_at <= now() AND st.push_attempts < 3))
      ORDER BY st.push_date NULLS FIRST, st.user_id
      LIMIT greatest(0, least(p_limit, 200))
      FOR UPDATE OF st, sub SKIP LOCKED
  )
  UPDATE public.bite_state st SET
      push_date = due.slot, retry_at = NULL, push_receipt = gen_random_uuid(),
      push_attempts = CASE WHEN st.push_date = due.slot THEN st.push_attempts + 1 ELSE 1 END
    FROM due WHERE st.user_id = due.user_id
    RETURNING due.user_id, due.subscription, due.slot, st.push_receipt;
$$;

CREATE OR REPLACE FUNCTION public.retry_bite_push(p_user_id uuid, p_date date)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
  UPDATE public.bite_state SET retry_at = now() + interval '2 minutes'
    WHERE user_id = p_user_id AND push_date = p_date AND push_attempts < 3 AND retry_at IS NULL;
  RETURN FOUND;
END;
$$;

REVOKE ALL ON FUNCTION public.protect_bite_identity(), public.clear_bite_receipt(),
  public.daily_bite(uuid,text,text,text,boolean,integer,text), public.confirm_bite(uuid,integer,date),
  public.set_bite_subscription(uuid,jsonb), public.claim_bite_pushes(integer), public.retry_bite_push(uuid,date)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.daily_bite(uuid,text,text,text,boolean,integer,text),
  public.confirm_bite(uuid,integer,date), public.set_bite_subscription(uuid,jsonb),
  public.claim_bite_pushes(integer), public.retry_bite_push(uuid,date) TO service_role;
COMMIT;
