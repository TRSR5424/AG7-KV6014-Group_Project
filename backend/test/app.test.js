const crypto = require("node:crypto");
const request = require("supertest");
const { makeApp } = require("../src/app");
const { bcrypt, createToken, hashToken, issueJwt } = require("../src/auth");

process.env.JWT_SECRET = "test-secret-that-is-longer-than-thirty-two-characters";

function createTestRepository() {
  const state = {
    users: [],
    appointments: [],
    invites: [],
    entries: [],
    ratings: [],
    reviews: [],
    auditLog: []
  };

  return {
    state,
    getInviteForActivation(tokenHash, time) {
      const invite = state.invites.find((row) => row.token_hash === tokenHash && !row.used_at && row.expires_at > time);
      const appointment = invite && state.appointments.find((row) => row.id === invite.appointment_id);
      return appointment && !appointment.patient_id ? invite : null;
    },
    findUserByEmail(email) {
      return state.users.find((user) => user.email.toLowerCase() === email.toLowerCase());
    },
    getAppointment(id) {
      return state.appointments.find((appointment) => appointment.id === id);
    },
    getClinicianReview(appointmentId) {
      return state.reviews.find((review) => review.appointment_id === appointmentId);
    },
    listPatientAppointments(patientId) {
      return state.appointments
        .filter((appointment) => appointment.patient_id === patientId)
        .sort((left, right) => left.scheduled_at.localeCompare(right.scheduled_at))
        .map(({ id, scheduled_at, status, previous_appointment_id }) => ({ id, scheduled_at, status, previous_appointment_id }));
    },
    listGpAppointments(gpId) {
      return state.appointments
        .filter((appointment) => appointment.gp_id === gpId)
        .sort((left, right) => left.scheduled_at.localeCompare(right.scheduled_at))
        .map((appointment) => ({
          id: appointment.id,
          scheduled_at: appointment.scheduled_at,
          status: appointment.status,
          patient_id: appointment.patient_id,
          patient_email: state.users.find((user) => user.id === appointment.patient_id)?.email || null,
          previous_appointment_id: appointment.previous_appointment_id
        }));
    },
    listAllAppointments() {
      return [...state.appointments]
        .sort((left, right) => left.scheduled_at.localeCompare(right.scheduled_at))
        .map(({ id, scheduled_at, status, patient_id, gp_id, previous_appointment_id }) => ({
          id, scheduled_at, status, patient_id, gp_id, previous_appointment_id
        }));
    },
    listEntries(appointmentId) {
      return state.entries
        .filter((entry) => entry.appointment_id === appointmentId)
        .sort((left, right) => left.created_at.localeCompare(right.created_at))
        .map((entry) => ({
          id: entry.id,
          createdAt: entry.created_at,
          medications: entry.medications,
          notes: entry.notes,
          correctionOf: entry.correction_of,
          alert: entry.alert
        }));
    },
    listRatings(appointmentId) {
      const entryIds = new Set(state.entries.filter((entry) => entry.appointment_id === appointmentId).map((entry) => entry.id));
      return state.ratings.filter((rating) => entryIds.has(rating.entry_id))
        .map(({ entry_id, symptom, rating }) => ({ entryId: entry_id, symptom, rating }));
    },
    getEntry(id, appointmentId) {
      return state.entries.find((entry) => entry.id === id && entry.appointment_id === appointmentId);
    },
    getAppointmentSummary(appointmentId) {
      const entries = state.entries
        .filter((entry) => entry.appointment_id === appointmentId)
        .map(({ id, created_at, notes, medications, alert }) => ({ id, created_at, notes, medications, alert }));
      const entryIds = new Set(entries.map((entry) => entry.id));
      const ratings = state.ratings.filter((rating) => entryIds.has(rating.entry_id));
      return { entries, ratings };
    },
    async activatePatient({ userId, email, passwordHash, createdAt, invite }) {
      if (this.findUserByEmail(email)) {
        const error = new Error("UNIQUE constraint failed");
        error.code = "23505";
        throw error;
      }
      const currentInvite = state.invites.find((row) => row.id === invite.id && !row.used_at);
      const appointment = currentInvite && state.appointments.find((row) => row.id === currentInvite.appointment_id);
      if (!currentInvite || !appointment || appointment.patient_id) throw new Error("invite_not_valid");
      state.users.push({ id: userId, email, password_hash: passwordHash, role: "patient", created_at: createdAt });
      appointment.patient_id = userId;
      currentInvite.used_at = createdAt;
      state.auditLog.push({ actor_id: userId, action: "patient_activated", entity_id: appointment.id });
    },
    async createInvite({ appointmentId, gpId, scheduledAt, createdAt, inviteId, tokenHash, email, expiresAt }) {
      state.appointments.push({
        id: appointmentId, patient_id: null, gp_id: gpId, scheduled_at: scheduledAt,
        status: "open", previous_appointment_id: null, created_at: createdAt
      });
      state.invites.push({
        id: inviteId, token_hash: tokenHash, appointment_id: appointmentId,
        email, expires_at: expiresAt, used_at: null
      });
      state.auditLog.push({ actor_id: gpId, action: "invite_created", entity_id: appointmentId });
    },
    async createSymptomEntry({ entryId, appointmentId, patientId, createdAt, medications, notes, correctionOf, alert, ratings }) {
      state.entries.push({
        id: entryId, appointment_id: appointmentId, patient_id: patientId, created_at: createdAt,
        medications, notes, correction_of: correctionOf, alert
      });
      Object.entries(ratings).forEach(([symptom, rating]) => state.ratings.push({ entry_id: entryId, symptom, rating }));
      state.auditLog.push({ actor_id: patientId, action: "symptom_entry_created", entity_id: entryId });
    },
    async saveClinicianReview({ appointmentId, priority, flagged, privateNotes, updatedBy, updatedAt }) {
      const review = {
        appointment_id: appointmentId, priority, flagged, private_notes: privateNotes,
        updated_by: updatedBy, updated_at: updatedAt
      };
      const currentIndex = state.reviews.findIndex((row) => row.appointment_id === appointmentId);
      if (currentIndex === -1) state.reviews.push(review);
      else state.reviews[currentIndex] = review;
      state.auditLog.push({ actor_id: updatedBy, action: "clinician_review_updated", entity_id: appointmentId });
    },
    async closeAppointment(appointmentId, actorId, closedAt) {
      const appointment = this.getAppointment(appointmentId);
      if (!appointment || appointment.status !== "open") throw new Error("appointment_not_open");
      appointment.status = "closed";
      state.auditLog.push({ actor_id: actorId, action: "appointment_closed", entity_id: appointmentId, created_at: closedAt });
    }
  };
}

describe("CarePath API", () => {
  let db;
  let app;
  let patientId;
  let gpId;
  let appointmentId;

  beforeEach(() => {
    db = createTestRepository();
    app = makeApp(db);
    patientId = crypto.randomUUID();
    gpId = crypto.randomUUID();
    appointmentId = crypto.randomUUID();
    const timestamp = new Date().toISOString();
    db.state.users.push({
      id: gpId,
      email: "gp@example.test",
      password_hash: bcrypt.hashSync("gp-password", 4),
      role: "gp",
      created_at: timestamp
    });
    db.state.appointments.push({
      id: appointmentId,
      patient_id: null,
      gp_id: gpId,
      scheduled_at: timestamp,
      status: "open",
      previous_appointment_id: null,
      created_at: timestamp
    });
  });

  it("activates a patient invite once and rejects reuse", async () => {
    const invite = createToken();
    db.state.invites.push({
      id: crypto.randomUUID(),
      token_hash: hashToken(invite),
      appointment_id: appointmentId,
      email: "patient@example.test",
      expires_at: new Date(Date.now() + 3600000).toISOString(),
      used_at: null
    });

    const response = await request(app).post("/api/auth/activate").send({
      token: invite,
      email: "patient@example.test",
      password: "patient-password",
      consentGiven: true
    });
    expect(response.status).toBe(201);
    expect(response.body.user.role).toBe("patient");

    const reused = await request(app).post("/api/auth/activate").send({
      token: invite,
      email: "patient@example.test",
      password: "patient-password",
      consentGiven: true
    });
    expect(reused.status).toBe(400);
  });

  it("prevents a patient from reading another patient's appointment", async () => {
    const patient = { id: patientId, email: "patient@example.test", role: "patient" };
    db.state.users.push({ ...patient, password_hash: bcrypt.hashSync("patient-password", 4) });
    const token = issueJwt(patient);
    const response = await request(app)
      .get(`/api/appointments/${appointmentId}`)
      .set("Authorization", `Bearer ${token}`);
    expect(response.status).toBe(404);
  });

  it("stores an immutable symptom snapshot and blocks entries after closure", async () => {
    const patient = { id: patientId, email: "patient@example.test", role: "patient" };
    db.state.users.push({ ...patient, password_hash: bcrypt.hashSync("patient-password", 4) });
    db.getAppointment(appointmentId).patient_id = patientId;
    const patientToken = issueJwt(patient);
    const created = await request(app)
      .post(`/api/appointments/${appointmentId}/entries`)
      .set("Authorization", `Bearer ${patientToken}`)
      .send({ ratings: { pain: 8 }, notes: "Getting worse" });
    expect(created.status).toBe(201);
    expect(created.body.alert).toBe(true);

    const entries = await request(app)
      .get(`/api/appointments/${appointmentId}/entries`)
      .set("Authorization", `Bearer ${patientToken}`);
    expect(entries.status).toBe(200);
    expect(entries.body.entries).toHaveLength(1);
    expect(entries.body.entries[0].ratings.pain).toBe(8);

    const gpToken = issueJwt({ id: gpId, email: "gp@example.test", role: "gp" });
    const closed = await request(app)
      .patch(`/api/appointments/${appointmentId}/close`)
      .set("Authorization", `Bearer ${gpToken}`);
    expect(closed.status).toBe(200);
    const rejected = await request(app)
      .post(`/api/appointments/${appointmentId}/entries`)
      .set("Authorization", `Bearer ${patientToken}`)
      .send({ ratings: { pain: 2 } });
    expect(rejected.status).toBe(409);
  });

  it("does not expose clinician private review data to patients", async () => {
    const patient = { id: patientId, email: "patient@example.test", role: "patient" };
    db.state.users.push({ ...patient, password_hash: bcrypt.hashSync("patient-password", 4) });
    db.getAppointment(appointmentId).patient_id = patientId;
    db.state.reviews.push({
      appointment_id: appointmentId,
      priority: 9,
      flagged: true,
      private_notes: "Sensitive clinician note",
      updated_by: gpId,
      updated_at: new Date().toISOString()
    });
    const response = await request(app)
      .get(`/api/appointments/${appointmentId}`)
      .set("Authorization", `Bearer ${issueJwt(patient)}`);
    expect(response.status).toBe(200);
    expect(response.body.review).toBeUndefined();
  });

  it("lets a gp create a patient invite", async () => { 
    const gpToken = issueJwt({ id: gpId, email: "gp@example.test", role: "gp" });
    const response = await request(app)
      .post("/api/invites")
      .set("Authorization", `Bearer ${gpToken}`)
      .send({ email: "newpatient@example.test", scheduledAt: new Date(Date.now() + 86400000).toISOString() });
    expect(response.status).toBe(201);
    expect(typeof response.body.inviteToken).toBe("string");
    const invite = db.state.invites.find((row) => row.appointment_id === response.body.appointmentId);
    expect(invite.email).toBe("newpatient@example.test");
  });

  it("blocks patients from creating invites", async () => {
    const patientToken = issueJwt({ id: patientId, email: "patient@example.test", role: "patient" });
    const response = await request(app)
      .post("/api/invites")
      .set("Authorization", `Bearer ${patientToken}`)
      .send({ email: "someone@example.test", scheduledAt: new Date().toISOString() });
    expect(response.status).toBe(403);
  });
});
