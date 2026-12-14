CREATE TABLE IF NOT EXISTS public.users (
  id UUID PRIMARY KEY,
  email TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('patient', 'gp', 'admin')),
  created_at TIMESTAMPTZ NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email_lower ON public.users (LOWER(email));

CREATE TABLE IF NOT EXISTS public.appointments (
  id UUID PRIMARY KEY,
  patient_id UUID REFERENCES public.users(id),
  gp_id UUID REFERENCES public.users(id),
  scheduled_at TIMESTAMPTZ NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed', 'cancelled')),
  previous_appointment_id UUID REFERENCES public.appointments(id),
  created_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS public.invite_tokens (
  id UUID PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  appointment_id UUID NOT NULL REFERENCES public.appointments(id),
  email TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS public.symptom_entries (
  id UUID PRIMARY KEY,
  appointment_id UUID NOT NULL REFERENCES public.appointments(id),
  patient_id UUID NOT NULL REFERENCES public.users(id),
  created_at TIMESTAMPTZ NOT NULL,
  medications TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  correction_of UUID REFERENCES public.symptom_entries(id),
  alert BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE TABLE IF NOT EXISTS public.symptom_ratings (
  entry_id UUID NOT NULL REFERENCES public.symptom_entries(id) ON DELETE CASCADE,
  symptom TEXT NOT NULL,
  rating INTEGER NOT NULL CHECK (rating BETWEEN 0 AND 10),
  PRIMARY KEY (entry_id, symptom)
);

CREATE TABLE IF NOT EXISTS public.clinician_reviews (
  appointment_id UUID PRIMARY KEY REFERENCES public.appointments(id) ON DELETE CASCADE,
  priority INTEGER CHECK (priority BETWEEN 0 AND 10),
  flagged BOOLEAN NOT NULL DEFAULT FALSE,
  private_notes TEXT NOT NULL DEFAULT '',
  updated_by UUID NOT NULL REFERENCES public.users(id),
  updated_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS public.audit_log (
  id UUID PRIMARY KEY,
  actor_id UUID REFERENCES public.users(id),
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_appointments_patient ON public.appointments(patient_id);
CREATE INDEX IF NOT EXISTS idx_appointments_gp ON public.appointments(gp_id);
CREATE INDEX IF NOT EXISTS idx_entries_appointment ON public.symptom_entries(appointment_id, created_at);

ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.appointments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.invite_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.symptom_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.symptom_ratings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.clinician_reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_log ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.users, public.appointments, public.invite_tokens,
  public.symptom_entries, public.symptom_ratings, public.clinician_reviews,
  public.audit_log FROM anon, authenticated;
GRANT ALL ON public.users, public.appointments, public.invite_tokens,
  public.symptom_entries, public.symptom_ratings, public.clinician_reviews,
  public.audit_log TO service_role;

CREATE OR REPLACE FUNCTION public.activate_patient(
  p_user_id UUID,
  p_email TEXT,
  p_password_hash TEXT,
  p_created_at TIMESTAMPTZ,
  p_invite_id UUID,
  p_used_at TIMESTAMPTZ
) RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_appointment_id UUID;
BEGIN
  SELECT i.appointment_id INTO v_appointment_id
  FROM public.invite_tokens i
  JOIN public.appointments a ON a.id = i.appointment_id
  WHERE i.id = p_invite_id AND i.used_at IS NULL
    AND i.expires_at > p_used_at AND a.patient_id IS NULL
  FOR UPDATE OF i, a;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'invite_not_valid' USING ERRCODE = 'P0001';
  END IF;

  INSERT INTO public.users (id, email, password_hash, role, created_at)
  VALUES (p_user_id, p_email, p_password_hash, 'patient', p_created_at);
  UPDATE public.appointments SET patient_id = p_user_id WHERE id = v_appointment_id;
  UPDATE public.invite_tokens SET used_at = p_used_at WHERE id = p_invite_id;
  INSERT INTO public.audit_log (id, actor_id, action, entity_type, entity_id, created_at)
  VALUES (gen_random_uuid(), p_user_id, 'patient_activated', 'appointment', v_appointment_id, p_created_at);
END;
$$;

CREATE OR REPLACE FUNCTION public.create_invite(
  p_appointment_id UUID,
  p_gp_id UUID,
  p_scheduled_at TIMESTAMPTZ,
  p_created_at TIMESTAMPTZ,
  p_invite_id UUID,
  p_token_hash TEXT,
  p_email TEXT,
  p_expires_at TIMESTAMPTZ
) RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  INSERT INTO public.appointments (id, gp_id, scheduled_at, status, created_at)
  VALUES (p_appointment_id, p_gp_id, p_scheduled_at, 'open', p_created_at);
  INSERT INTO public.invite_tokens (id, token_hash, appointment_id, email, expires_at)
  VALUES (p_invite_id, p_token_hash, p_appointment_id, p_email, p_expires_at);
  INSERT INTO public.audit_log (id, actor_id, action, entity_type, entity_id, created_at)
  VALUES (gen_random_uuid(), p_gp_id, 'invite_created', 'appointment', p_appointment_id, p_created_at);
END;
$$;

CREATE OR REPLACE FUNCTION public.create_symptom_entry(
  p_entry_id UUID,
  p_appointment_id UUID,
  p_patient_id UUID,
  p_created_at TIMESTAMPTZ,
  p_medications TEXT,
  p_notes TEXT,
  p_correction_of UUID,
  p_alert BOOLEAN,
  p_ratings JSONB
) RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_rating RECORD;
BEGIN
  INSERT INTO public.symptom_entries (
    id, appointment_id, patient_id, created_at, medications, notes, correction_of, alert
  ) VALUES (
    p_entry_id, p_appointment_id, p_patient_id, p_created_at, p_medications, p_notes, p_correction_of, p_alert
  );
  FOR v_rating IN SELECT key, value FROM jsonb_each_text(p_ratings)
  LOOP
    INSERT INTO public.symptom_ratings (entry_id, symptom, rating)
    VALUES (p_entry_id, v_rating.key, v_rating.value::INTEGER);
  END LOOP;
  INSERT INTO public.audit_log (id, actor_id, action, entity_type, entity_id, created_at)
  VALUES (gen_random_uuid(), p_patient_id, 'symptom_entry_created', 'symptom_entry', p_entry_id, p_created_at);
END;
$$;

CREATE OR REPLACE FUNCTION public.save_clinician_review(
  p_appointment_id UUID,
  p_priority INTEGER,
  p_flagged BOOLEAN,
  p_private_notes TEXT,
  p_updated_by UUID,
  p_updated_at TIMESTAMPTZ
) RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  INSERT INTO public.clinician_reviews (
    appointment_id, priority, flagged, private_notes, updated_by, updated_at
  ) VALUES (
    p_appointment_id, p_priority, p_flagged, p_private_notes, p_updated_by, p_updated_at
  )
  ON CONFLICT (appointment_id) DO UPDATE SET
    priority = EXCLUDED.priority,
    flagged = EXCLUDED.flagged,
    private_notes = EXCLUDED.private_notes,
    updated_by = EXCLUDED.updated_by,
    updated_at = EXCLUDED.updated_at;
  INSERT INTO public.audit_log (id, actor_id, action, entity_type, entity_id, created_at)
  VALUES (gen_random_uuid(), p_updated_by, 'clinician_review_updated', 'appointment', p_appointment_id, p_updated_at);
END;
$$;

CREATE OR REPLACE FUNCTION public.close_appointment(
  p_appointment_id UUID,
  p_actor_id UUID,
  p_closed_at TIMESTAMPTZ
) RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  UPDATE public.appointments SET status = 'closed'
  WHERE id = p_appointment_id AND status = 'open';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'appointment_not_open' USING ERRCODE = 'P0001';
  END IF;
  INSERT INTO public.audit_log (id, actor_id, action, entity_type, entity_id, created_at)
  VALUES (gen_random_uuid(), p_actor_id, 'appointment_closed', 'appointment', p_appointment_id, p_closed_at);
END;
$$;

REVOKE ALL ON FUNCTION public.activate_patient(UUID, TEXT, TEXT, TIMESTAMPTZ, UUID, TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.create_invite(UUID, UUID, TIMESTAMPTZ, TIMESTAMPTZ, UUID, TEXT, TEXT, TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.create_symptom_entry(UUID, UUID, UUID, TIMESTAMPTZ, TEXT, TEXT, UUID, BOOLEAN, JSONB) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.save_clinician_review(UUID, INTEGER, BOOLEAN, TEXT, UUID, TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.close_appointment(UUID, UUID, TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.activate_patient(UUID, TEXT, TEXT, TIMESTAMPTZ, UUID, TIMESTAMPTZ) TO service_role;
GRANT EXECUTE ON FUNCTION public.create_invite(UUID, UUID, TIMESTAMPTZ, TIMESTAMPTZ, UUID, TEXT, TEXT, TIMESTAMPTZ) TO service_role;
GRANT EXECUTE ON FUNCTION public.create_symptom_entry(UUID, UUID, UUID, TIMESTAMPTZ, TEXT, TEXT, UUID, BOOLEAN, JSONB) TO service_role;
GRANT EXECUTE ON FUNCTION public.save_clinician_review(UUID, INTEGER, BOOLEAN, TEXT, UUID, TIMESTAMPTZ) TO service_role;
GRANT EXECUTE ON FUNCTION public.close_appointment(UUID, UUID, TIMESTAMPTZ) TO service_role;
