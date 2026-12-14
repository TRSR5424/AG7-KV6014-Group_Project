const { createClient } = require("@supabase/supabase-js");

function createSupabaseDatabase(url = process.env.SUPABASE_URL, secretKey = process.env.SUPABASE_SECRET_KEY) {
  if (!url || !secretKey) {
    throw new Error("SUPABASE_URL and SUPABASE_SECRET_KEY are required. Configure them in backend/.env.");
  }
  const supabase = createClient(url, secretKey, {
    auth: { autoRefreshToken: false, persistSession: false }
  });

  async function result(query) {
    const { data, error } = await query;
    if (error) throw error;
    return data;
  }

  async function rpc(name, parameters) {
    return result(supabase.rpc(name, parameters));
  }

  return {
    async checkConnection() {
      await result(supabase.from("users").select("id").limit(1));
    },
    async close() {},
    async getInviteForActivation(tokenHash, time) {
      const invite = await result(supabase.from("invite_tokens").select("*")
        .eq("token_hash", tokenHash).is("used_at", null).gt("expires_at", time).maybeSingle());
      if (!invite) return null;
      const appointment = await this.getAppointment(invite.appointment_id);
      return appointment && !appointment.patient_id ? invite : null;
    },
    async findUserByEmail(email) {
      return result(supabase.from("users").select("*").eq("email", email.toLowerCase()).maybeSingle());
    },
    async getAppointment(id) {
      return result(supabase.from("appointments").select("*").eq("id", id).maybeSingle());
    },
    async getClinicianReview(appointmentId) {
      return result(supabase.from("clinician_reviews").select("*").eq("appointment_id", appointmentId).maybeSingle());
    },
    async listPatientAppointments(patientId) {
      return result(supabase.from("appointments").select("id, scheduled_at, status, previous_appointment_id")
        .eq("patient_id", patientId).order("scheduled_at"));
    },
    async listGpAppointments(gpId) {
      const appointments = await result(supabase.from("appointments")
        .select("id, scheduled_at, status, patient_id, previous_appointment_id").eq("gp_id", gpId).order("scheduled_at"));
      const patientIds = [...new Set(appointments.map((appointment) => appointment.patient_id).filter(Boolean))];
      const patients = patientIds.length
        ? await result(supabase.from("users").select("id, email").in("id", patientIds))
        : [];
      const emails = new Map(patients.map((patient) => [patient.id, patient.email]));
      return appointments.map((appointment) => ({ ...appointment, patient_email: emails.get(appointment.patient_id) || null }));
    },
    async listAllAppointments() {
      return result(supabase.from("appointments").select("id, scheduled_at, status, patient_id, gp_id, previous_appointment_id").order("scheduled_at"));
    },
    async listEntries(appointmentId) {
      const entries = await result(supabase.from("symptom_entries")
        .select("id, created_at, medications, notes, correction_of, alert")
        .eq("appointment_id", appointmentId).order("created_at"));
      return entries.map((entry) => ({
        id: entry.id,
        createdAt: entry.created_at,
        medications: entry.medications,
        notes: entry.notes,
        correctionOf: entry.correction_of,
        alert: entry.alert
      }));
    },
    async listRatings(appointmentId) {
      const entries = await result(supabase.from("symptom_entries").select("id").eq("appointment_id", appointmentId));
      const entryIds = entries.map((entry) => entry.id);
      if (!entryIds.length) return [];
      const ratings = await result(supabase.from("symptom_ratings").select("entry_id, symptom, rating").in("entry_id", entryIds));
      return ratings.map((rating) => ({ ...rating, entryId: rating.entry_id }));
    },
    async getEntry(id, appointmentId) {
      return result(supabase.from("symptom_entries").select("id").eq("id", id).eq("appointment_id", appointmentId).maybeSingle());
    },
    async getAppointmentSummary(appointmentId) {
      const entries = await result(supabase.from("symptom_entries")
        .select("id, created_at, notes, medications, alert").eq("appointment_id", appointmentId).order("created_at"));
      const entryIds = entries.map((entry) => entry.id);
      const ratings = entryIds.length
        ? await result(supabase.from("symptom_ratings").select("entry_id, symptom, rating").in("entry_id", entryIds))
        : [];
      return { entries, ratings };
    },
    async activatePatient({ userId, email, passwordHash, createdAt, invite }) {
      await rpc("activate_patient", {
        p_user_id: userId,
        p_email: email.toLowerCase(),
        p_password_hash: passwordHash,
        p_created_at: createdAt,
        p_invite_id: invite.id,
        p_used_at: createdAt
      });
    },
    async createInvite({ appointmentId, gpId, scheduledAt, createdAt, inviteId, tokenHash, email, expiresAt }) {
      await rpc("create_invite", {
        p_appointment_id: appointmentId,
        p_gp_id: gpId,
        p_scheduled_at: scheduledAt,
        p_created_at: createdAt,
        p_invite_id: inviteId,
        p_token_hash: tokenHash,
        p_email: email,
        p_expires_at: expiresAt
      });
    },
    async createSymptomEntry({ entryId, appointmentId, patientId, createdAt, medications, notes, correctionOf, alert, ratings }) {
      await rpc("create_symptom_entry", {
        p_entry_id: entryId,
        p_appointment_id: appointmentId,
        p_patient_id: patientId,
        p_created_at: createdAt,
        p_medications: medications,
        p_notes: notes,
        p_correction_of: correctionOf,
        p_alert: alert,
        p_ratings: ratings
      });
    },
    async saveClinicianReview({ appointmentId, priority, flagged, privateNotes, updatedBy, updatedAt }) {
      await rpc("save_clinician_review", {
        p_appointment_id: appointmentId,
        p_priority: priority,
        p_flagged: flagged,
        p_private_notes: privateNotes,
        p_updated_by: updatedBy,
        p_updated_at: updatedAt
      });
    },
    async closeAppointment(appointmentId, actorId, closedAt) {
      await rpc("close_appointment", {
        p_appointment_id: appointmentId,
        p_actor_id: actorId,
        p_closed_at: closedAt
      });
    },
    async findGp() {
      return result(supabase.from("users").select("id, email").eq("role", "gp").limit(1).maybeSingle());
    },
    async createGp({ id, email, passwordHash, createdAt }) {
      await result(supabase.from("users").insert({ id, email: email.toLowerCase(), password_hash: passwordHash, role: "gp", created_at: createdAt }));
    }
  };
}

module.exports = { createSupabaseDatabase };
