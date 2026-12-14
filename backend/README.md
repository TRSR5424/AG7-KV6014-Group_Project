## Supabase setup

1. In Supabase, create a project and open **Project Settings > API Keys**.
2. From `backend`, copy `.env.example` to `.env`. Set `SUPABASE_URL` to the project URL and `SUPABASE_SECRET_KEY` to the project's secret key. Also set a unique `JWT_SECRET` of at least 32 characters. `.env.example` is the configuration reference; `.env` holds the private values and must not be committed.
3. In the Supabase SQL Editor, run [`supabase/schema.sql`](./supabase/schema.sql) to create the backend tables.
4. Install dependencies and start the API:

```powershell
cd backend
Copy-Item .env.example .env
# Edit .env and add your Supabase project URL, secret key, and JWT secret.
npm install
npm start
```

To create a patient invite in the configured Supabase project:

```powershell
npm run seed -- patient@example.test "Password123!"
```

The seed command creates a GP account if none exists, using a randomly generated password, and prints the new GP credentials together with the single-use invite token.

## API

`POST /api/auth/activate`, `POST /api/auth/login`, and `GET /health` are public.
All other endpoints require `Authorization: Bearer <token>`.

- `GET /api/appointments`
- `GET /api/appointments/:id`
- `GET /api/appointments/:id/entries`
- `POST /api/appointments/:id/entries`
- `PATCH /api/appointments/:id/review` (GP/admin)
- `PATCH /api/appointments/:id/close` (GP/admin)
- `GET /api/appointments/:id/summary` (GP/admin)
