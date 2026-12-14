# CodeWithSiam Community API

Express API for authenticated Community media operations and social interactions. Sign-in is shared with the website's existing Firebase Authentication session; new accounts use the existing Google sign-in. There is no separate Community registration or OTP/email-verification service.

## Configure

Requires Node.js 20 or newer. Copy `server/.env.example` to `server/.env` for local development. Never commit `.env` files or service-account credentials.

The backend requires:

- Firebase Admin credentials: `FIREBASE_SERVICE_ACCOUNT` as JSON/a private file path, or all of `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, and `FIREBASE_PRIVATE_KEY`. On Vercel, use server-only environment variables; never commit the credential JSON. Escape private-key newlines as `\n`.
- `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, and `CLOUDINARY_API_SECRET`: server-side media credentials.
- `ALLOWED_ORIGINS`: exact browser origins allowed to call the API.
- `PORT`: optional; defaults to `3001` locally and is assigned by the hosting platform.

Firebase Admin verifies Firebase ID tokens for protected Community endpoints. Browser code must never receive the service-account or Cloudinary API secret.
Post/comment creation and media uploads use per-account limits; reaction and follow changes are also rate-limited server-side.

Install dependencies and run locally:

```sh
cd server
npm install
npm run dev
```

The API listens on `http://localhost:3001` by default. Start the frontend separately. Verify it is running with:

```sh
curl -i http://localhost:3001/health
```

## Production environment checklist

### Vercel frontend/API functions

- Set the existing Firebase web configuration in the frontend as required by the Firebase setup.
- Set either `FIREBASE_SERVICE_ACCOUNT` to the complete service-account JSON, or set `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, and `FIREBASE_PRIVATE_KEY` separately as sensitive/server-only Vercel environment variables. Escape private-key newlines as `\n`. Do not upload or commit the JSON file.
- Configure `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, and `CLOUDINARY_API_SECRET` as server-only secrets.
- Protected API requests use Firebase Authentication ID tokens; posting, commenting, reactions, follows, and uploads retain their server-side authorization and rate limits.
- Do not configure OTP hashing secrets or SMTP credentials; the project does not send OTP email.

### Separate Express backend (if used)

- Set `FIREBASE_SERVICE_ACCOUNT` through the host's secret store or a protected secret file.
- Set the three `CLOUDINARY_*` variables and `ALLOWED_ORIGINS` for production.
- If `ALLOWED_ORIGINS` is unset, production allows only `https://codewithsiam.vercel.app`; loopback origins are rejected in production even if configured.
- Do not configure OTP, SMTP, or Gmail app-password variables.

The frontend's Vercel API functions are the production route for Community operations. If hosting the Express API separately, update the frontend API base URL to that service and verify its `/health` endpoint. Do not deploy this project as part of this configuration change.
