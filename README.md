# EcoCycle Backend API

Backend service for the EcoCycle Smart Waste Collection & Recycling Platform, built with Node.js, Express, TypeScript, and the MongoDB Native Driver.

## Tech Stack

- **Runtime:** Node.js
- **Framework:** Express.js
- **Language:** TypeScript
- **Database:** MongoDB (Native Driver via `mongodb`)
- **Auth:** Better Auth & JWT (setup ready)
- **Middleware:** CORS, dotenv

## Getting Started

1. Copy `.env.example` to `.env` and fill in your environment variables:

```bash
cp .env.example .env
```

2. Install dependencies:

```bash
npm install
```

3. Run in development mode:

```bash
npm run dev
```

## Available Scripts

- `npm run dev` — Start development server with hot reload (`tsx watch`)
- `npm run build` — Compile TypeScript to `dist/`
- `npm run start` — Run compiled production server (`node dist/server.js`)
- `npm run typecheck` — Run TypeScript type checking without emitting files

## Health Check

- `GET /api/v1/health` — Returns server and database connection status.
