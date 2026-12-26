# دوري نجوم الإسكندرية للهواة — نسخة معاينة

Static preview hosted on GitHub Pages. Read-only snapshot for showing people the app look and current results. No backend, no sign-in, no personal data.

## AI assistant (مساعد الدوري)
GitHub Pages is static and cannot run the assistant backend. Deploy this repo on Vercel:
1. Import the repo in Vercel (framework preset: Other; root directory = repo root).
2. Create a Postgres DB (Neon or Supabase) and run `db/schema.sql` once.
3. Set Vercel env vars: `NVIDIA_API_KEY`, `DATABASE_URL` (optionally `ASSISTANT_ALLOWED_ORIGIN`).
4. Redeploy. The chat panel calls `/api/assistant` on the Vercel domain; on GitHub Pages it shows an honest setup-pending message.
