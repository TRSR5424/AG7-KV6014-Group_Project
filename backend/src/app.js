require("dotenv").config();

const crypto = require("node:crypto");
const express = require("express");
const helmet = require("helmet");
const PDFDocument = require("pdfkit");
const { createSupabaseDatabase } = require("./db");
const { bcrypt, hashToken, createToken, issueJwt, requireAuth, requireRoles } = require("./auth");
const { entrySchema, activateSchema, loginSchema, reviewSchema, inviteSchema } = require("./validation");

const URGENT_RATING = 8;
const MAX_BODY_BYTES = "32kb";

function now() {
  return new Date().toISOString();
}

function makeApp(db = createSupabaseDatabase()) {
  const app = express();
  app.disable("x-powered-by");
  app.use(helmet());
  app.use(express.json({ limit: MAX_BODY_BYTES }));

  app.get("/health", (_req, res) => res.json({ status: "ok" }));

  app.post("/api/auth/activate", async (req, res) => {
    const parsed = activateSchema.safeParse(req.body);
    if (!parsed.success) {
      const field = parsed.error.issues[0]?.path?.[0];
      const messages = {
        token: "Your invite token is missing or invalid",
        email: "Email address not valid",
        password: "Password must be at least 10 characters",
        consentGiven: "You must accept the consent notice to continue"
      };
      return res.status(400).json({ error: messages[field] || "Invalid activation details" });
    }
    const { token, email, password } = parsed.data;
    const invite = await db.getInviteForActivation(hashToken(token), now());
    if (!invite || invite.email.toLowerCase() !== email.toLowerCase()) {
      return res.status(400).json({ error: "Invite is invalid, expired, or already used" });
    }
    const userId = crypto.randomUUID();
    const passwordHash = bcrypt.hashSync(password, 12);
    try {
      await db.activatePatient({ userId, email, passwordHash, createdAt: now(), invite });
    } catch (error) {
      if (error.code === "23505" || String(error.message).includes("UNIQUE")) {
        return res.status(409).json({ error: "Account already exists" });
      }
      if (error.message === "invite_not_valid") {
        return res.status(400).json({ error: "Invite is invalid, expired, or already used" });
      }
      throw error;
    }
    const user = { id: userId, email, role: "patient" };
    return res.status(201).json({ user, token: issueJwt(user) });
  });

  app.post("/api/auth/login", async (req, res) => {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: "Invalid email or password" });
    const user = await db.findUserByEmail(parsed.data.email);
    if (!user || !bcrypt.compareSync(parsed.data.password, user.password_hash)) {
      return res.status(401).json({ error: "Invalid email or password" });
    }
    return res.json({ user: { id: user.id, email: user.email, role: user.role }, token: issueJwt(user) });
  });

  app.use("/api", requireAuth);

  async function getAppointment(id, user) {
    const appointment = await db.getAppointment(id);
    if (!appointment) return null;
    if (user.role === "patient" && appointment.patient_id !== user.sub) return null;
    if (user.role === "gp" && appointment.gp_id !== user.sub) return null;
    return appointment;
  }

  app.post("/api/invites", requireRoles("gp"), async (req, res) => {
    const parsed = inviteSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: "Invalid invite details" });
    const { email, scheduledAt } = parsed.data;
    const appointmentId = crypto.randomUUID();
    const token = createToken();
    const expiresAt = new Date(Date.now() + Number(process.env.INVITE_EXPIRES_HOURS || 72) * 3600000).toISOString();
    await db.createInvite({
      appointmentId,
      gpId: req.user.sub,
      scheduledAt,
      createdAt: now(),
      inviteId: crypto.randomUUID(),
      tokenHash: hashToken(token),
      email,
      expiresAt
    });
    return res.status(201).json({ appointmentId, inviteToken: token, expiresAt });
  });

  app.get("/api/appointments", async (req, res) => {
    let rows;
    if (req.user.role === "patient") {
      rows = await db.listPatientAppointments(req.user.sub);
    } else if (req.user.role === "gp") {
      rows = await db.listGpAppointments(req.user.sub);
    } else {
      rows = await db.listAllAppointments();
    }
    return res.json({ appointments: rows });
  });

  app.get("/api/appointments/:id", async (req, res) => {
    const appointment = await getAppointment(req.params.id, req.user);
    if (!appointment) return res.status(404).json({ error: "Appointment not found" });
    const response = {
      id: appointment.id,
      scheduledAt: appointment.scheduled_at,
      status: appointment.status,
      previousAppointmentId: appointment.previous_appointment_id
    };
    if (req.user.role !== "patient") {
      response.patientId = appointment.patient_id;
      response.gpId = appointment.gp_id;
      const review = await db.getClinicianReview(appointment.id);
      response.review = review
        ? {
            priority: review.priority,
            flagged: Boolean(review.flagged),
            privateNotes: review.private_notes,
            updatedAt: review.updated_at
          }
        : null;
    }
    return res.json(response);
  });

  app.get("/api/appointments/:id/entries", async (req, res) => {
    const appointment = await getAppointment(req.params.id, req.user);
    if (!appointment) return res.status(404).json({ error: "Appointment not found" });
    const entries = await db.listEntries(appointment.id);
    const ratings = await db.listRatings(appointment.id);
    const byEntry = new Map(entries.map((entry) => [entry.id, { ...entry, alert: Boolean(entry.alert), ratings: {} }]));
    ratings.forEach((rating) => {
      const entry = byEntry.get(rating.entryId || rating.entry_id);
      if (entry) entry.ratings[rating.symptom] = rating.rating;
    });
    return res.json({ entries: [...byEntry.values()] });
  });

  app.post("/api/appointments/:id/entries", requireRoles("patient"), async (req, res) => {
    const appointment = await getAppointment(req.params.id, req.user);
    if (!appointment) return res.status(404).json({ error: "Appointment not found" });
    if (appointment.status !== "open") return res.status(409).json({ error: "Closed or cancelled appointments do not accept new entries" });
    const parsed = entrySchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: "Invalid symptom entry" });
    const { ratings, medications, notes, correctionOf } = parsed.data;
    if (correctionOf) {
      const original = await db.getEntry(correctionOf, appointment.id);
      if (!original) return res.status(400).json({ error: "Correction must refer to an entry in this appointment" });
    }
    const entryId = crypto.randomUUID();
    const alert = Object.values(ratings).some((rating) => rating >= URGENT_RATING);
    await db.createSymptomEntry({
      entryId,
      appointmentId: appointment.id,
      patientId: req.user.sub,
      createdAt: now(),
      medications,
      notes,
      correctionOf: correctionOf || null,
      alert,
      ratings
    });
    return res.status(201).json({
      id: entryId,
      alert,
      urgentHelpMessage: alert ? "If you need urgent help, call 999. This app is not an emergency service." : null
    });
  });

  app.patch("/api/appointments/:id/review", requireRoles("gp", "admin"), async (req, res) => {
    const appointment = await getAppointment(req.params.id, req.user);
    if (!appointment) return res.status(404).json({ error: "Appointment not found" });
    const parsed = reviewSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: "Invalid clinician review" });
    const current = await db.getClinicianReview(appointment.id);
    const review = {
      priority: parsed.data.priority === undefined ? current?.priority ?? null : parsed.data.priority,
      flagged: parsed.data.flagged === undefined ? current?.flagged ?? false : parsed.data.flagged,
      privateNotes: parsed.data.privateNotes === undefined ? current?.private_notes ?? "" : parsed.data.privateNotes
    };
    await db.saveClinicianReview({
      appointmentId: appointment.id,
      priority: review.priority,
      flagged: review.flagged,
      privateNotes: review.privateNotes,
      updatedBy: req.user.sub,
      updatedAt: now()
    });
    return res.json({ priority: review.priority, flagged: Boolean(review.flagged), privateNotes: review.privateNotes });
  });

  app.patch("/api/appointments/:id/close", requireRoles("gp", "admin"), async (req, res) => {
    const appointment = await getAppointment(req.params.id, req.user);
    if (!appointment) return res.status(404).json({ error: "Appointment not found" });
    if (appointment.status !== "open") return res.status(409).json({ error: "Appointment is already closed or cancelled" });
    try {
      await db.closeAppointment(appointment.id, req.user.sub, now());
    } catch (error) {
      if (error.message === "appointment_not_open") {
        return res.status(409).json({ error: "Appointment is already closed or cancelled" });
      }
      throw error;
    }
    return res.json({ id: appointment.id, status: "closed" });
  });

  app.get("/api/appointments/:id/summary", requireRoles("gp", "admin"), async (req, res) => {
    const appointment = await getAppointment(req.params.id, req.user);
    if (!appointment) return res.status(404).json({ error: "Appointment not found" });
    const { entries, ratings } = await db.getAppointmentSummary(appointment.id);
    const doc = new PDFDocument({ margin: 50 });
    res.type("application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="appointment-${appointment.id}-summary.pdf"`);
    doc.pipe(res);
    doc.fontSize(18).text("CarePath symptom summary");
    doc.moveDown().fontSize(10).text(`Appointment: ${appointment.id}`).text(`Scheduled: ${appointment.scheduled_at}`).text(`Status: ${appointment.status}`);
    entries.forEach((entry, index) => {
      doc.moveDown().fontSize(12).text(`Entry ${index + 1} - ${entry.created_at}`);
      doc.fontSize(10).text(`Ratings: ${ratings.filter((rating) => (rating.entry_id || rating.entryId) === entry.id).map((rating) => `${rating.symptom} ${rating.rating}/10`).join(", ") || "none"}`);
      if (entry.medications) doc.text(`Medications: ${entry.medications}`);
      if (entry.notes) doc.text(`Notes: ${entry.notes}`);
      if (entry.alert) doc.text("Urgency alert: rating threshold reached.");
    });
    doc.end();
  });

  app.use((err, _req, res, _next) => {
    console.error(err);
    if (res.headersSent) return;
    res.status(500).json({ error: "An unexpected server error occurred" });
  });
  return app;
}

module.exports = { makeApp };
