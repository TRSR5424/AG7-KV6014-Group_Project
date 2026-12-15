SUPABASE_URL=https://cwycouburjpttpbwqtef.supabase.co 
SUPABASE_SECRET_KEY:sb_secret_V6qPEJLFRHezNghCpyf_GQ_seeRHEJa 

## Supabase setup

1. From `backend`, copy `.env.example` to `.env`. Set `SUPABASE_URL` to the project URL and `SUPABASE_SECRET_KEY` to the project's secret key. Also set a unique `JWT_SECRET` of at least 32 characters. `.env.example` is the configuration reference; `.env` holds the private values and must not be committed.
2. In the Supabase SQL Editor, run [`supabase/schema.sql`](./supabase/schema.sql) to create the backend tables. - *Only if creating a new supabase database*
3. Install dependencies and start the API:

```powershell
cd backend
Copy-Item .env.example .env
# Edit .env and add your Supabase project URL, secret key, and JWT secret.
npm install
npm run dev
```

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
