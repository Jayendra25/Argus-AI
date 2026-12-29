# Argus — Project Summary (`projectsummary.md`)

**Argus** (*"Research, with sources."*) is a full-stack AI research assistant built with **Next.js 16 (App Router)**, **TypeScript**, **LangChain.js**, **Google Gemini**, **Tavily Search**, **Auth.js v5 (Google OAuth)**, **Prisma ORM 7.10.1**, and **PostgreSQL (Neon)**.

Users sign in with Google, have their conversations isolated per account, stream responses token by token over Server-Sent Events (SSE), and inspect verifiable, deduplicated inline citations (`[S1]`, `[S2]`, …).

---

## Tech Stack

| Layer | Technology |
| --- | --- |
| Framework | Next.js 16.5.3 (App Router, Turbopack, Cache Components, Partial Prefetching) + React 19.3.1 + TypeScript 5 |
| Styling & UI | Tailwind CSS v4, shadcn/ui (Radix UI primitives), `lucide-react`, `sonner` |
| Authentication | Auth.js v5 (`next-auth@5.0.0-beta.32`), `@auth/prisma-adapter`, Google OAuth, database-backed sessions |
| Database & ORM | PostgreSQL (Neon) with Prisma ORM 7.10.1 (`@prisma/adapter-pg`, `pg`) |
| AI & Research | LangChain.js (`createAgent`), LangGraph middleware, `@langchain/google-genai` (Gemini 2.5 Flash), `@langchain/tavily` |
| Validation | Zod v4 |
| Markdown | `react-markdown`, `remark-gfm`, `rehype-highlight`, `highlight.js` |

---

## Core Features

1. **Google OAuth authentication & sessions**
   - Sign in and sign out via Google OAuth using `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`.
   - Database-backed sessions stored in PostgreSQL (`Session` table) — immediately revocable on sign-out and validated on every protected page and API request.
   - Automatic `User` + `Account` creation on first sign-in without duplicate accounts on repeat logins.
   - Next.js 16 `proxy.ts` performs fast cookie-presence redirects to `/login` (preserving safe relative `callbackUrl`s such as `/?c=<id>`), while Server Components and API Route Handlers enforce authoritative database session verification.
   - Full dark-theme `/login` page plus user profile avatar, name/email dropdown, and Sign Out button in the sidebar footer (and mobile header).

2. **Strict user-wise chat isolation**
   - Every conversation is owned by an authenticated `User` (`Conversation.userId`).
   - All DB queries and mutations in `lib/db/conversations.ts` scope strictly by the server-derived `userId` (never trusting client input).
   - Unauthorized API calls return `401 UNAUTHORIZED`; accessing another user's conversation ID (or any unassigned legacy row) returns `404`.
   - Strict Zod schemas reject unexpected fields (including client-supplied `userId` or `sources`).

3. **Agentic web research & citations**
   - Normal mode answers stable knowledge directly and searches the web only when needed (up to 2 Tavily searches).
   - Research Mode runs deeper multi-angle research (up to 5 advanced searches), optional structured evidence analysis (`analyze_research`), and outputs a structured report with **Executive Summary**, **Findings**, **Analysis**, and **References**.
   - Sources are deduplicated by canonical URL, streamed incrementally, persisted with the assistant message, and rendered as clickable `[S#]` markers + a Sources panel.
   - See [agent.md](./agent.md) for the full agent architecture.

4. **Chat experience & UI**
   - Dark-first Argus interface with responsive desktop sidebar and mobile history sheet.
   - Create, switch, rename, clear, and delete conversations; URL deep linking (`/?c=<id>`).
   - Streaming Markdown with GFM tables, syntax-highlighted code blocks with copy buttons, live phase indicator, Stop/abort, Regenerate, auto-scroll, and calm inline error cards with retry.

---

## Project Structure

```text
auth.ts                                Auth.js v5 config (Google OAuth + PrismaAdapter + DB sessions)
proxy.ts                               Next.js 16 Proxy gate redirecting unauthenticated page requests to /login
prisma.config.ts                       Prisma 7 CLI config
prisma/
  schema.prisma                        User, Account, Session, VerificationToken, Conversation, Message
  migrations/
    20261229150628_init_postgres/      Initial Conversation + Message schema
    20261229153430_add_auth_and_user_scoping/
                                       Auth.js tables + nullable Conversation.userId + FK/index
app/
  layout.tsx                           Fonts, metadata, dark theme, Toaster
  page.tsx                             Protected chat entry (`<Suspense>` + `io()` + `requirePageUser()`)
  login/page.tsx                       Dark-theme Google Sign-In page (`<Suspense>` + `io()`)
  api/
    auth/[...nextauth]/route.ts        Auth.js GET/POST route handlers
    chat/route.ts                      Authenticated SSE chat & regenerate endpoint
    conversations/route.ts             Authenticated GET (list) / POST (create)
    conversations/[id]/route.ts        Authenticated GET / PATCH (rename) / DELETE
    conversations/[id]/messages/route.ts
                                       Authenticated DELETE (clear messages)
components/
  auth/                                GoogleSignInButton, UserAvatar, UserMenu
  chat/                                ChatApp, Sidebar, Composer, EmptyState, Markdown, Sources, Activity
  ui/                                  shadcn/ui primitives
hooks/
  use-chat.ts                          Client state controller, SSE handling, 401 login redirect
lib/
  auth/                                session.ts (DAL), actions.ts (signInWithGoogle / signOutUser)
  ai/                                  agent.ts, model.ts, prompts.ts, history.ts, errors.ts, constants.ts, tools/
  api/                                 http.ts, schemas.ts
  client/                              api.ts, sse.ts, format.ts, clipboard.ts
  db/                                  prisma.ts, conversations.ts (user-scoped CRUD + transactions)
  generated/prisma/                    Generated Prisma 7 client (git-ignored)
types/
  chat.ts                              Shared API/UI/SSE types + UserProfile
  next-auth.d.ts                       Session.user.id module augmentation
scripts/
  verify-agent.ts                      Offline agent & helper test suite (22 tests)
```

---

## Database Schema

- **`User`**: `id` (CUID), `name`, `email` (unique), `emailVerified`, `image`, `createdAt`, `updatedAt`, relations to `accounts`, `sessions`, `conversations`.
- **`Account`**: Auth.js OAuth account links keyed by `[provider, providerAccountId]`, cascading delete on `User`.
- **`Session`**: Database sessions with unique `sessionToken`, `userId`, `expires`, cascading delete on `User`.
- **`VerificationToken`**: Auth.js token table keyed by `[identifier, token]`.
- **`Conversation`**: `id` (CUID), nullable `userId` (FK to `User`, cascade delete), `title`, `researchMode`, `createdAt`, `updatedAt`, `messages[]`. Indexed on `[updatedAt]` and `[userId, updatedAt]`.
- **`Message`**: `id` (serial int), `conversationId` (FK to `Conversation`, cascade delete), `role`, `content`, `researchMode`, `sources` (JSON string), `createdAt`. Indexed on `[conversationId, id]`.

### Legacy Data Note
The migration preserves pre-auth rows by keeping `Conversation.userId` nullable (`NULL` rows remain hidden from all users until manually assigned or deleted). One pre-auth conversation (2 messages) existed prior to applying the auth migration.

---

## Environment Variables

```dotenv
# AI & Search
GOOGLE_API_KEY=
TAVILY_API_KEY=

# Google OAuth (Authorized redirect URI: http://localhost:3000/api/auth/callback/google)
GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=

# Auth.js (generate AUTH_SECRET with: openssl rand -base64 32)
AUTH_SECRET=
AUTH_URL=http://localhost:3000

# PostgreSQL (Neon)
DATABASE_URL=

# Optional
# GEMINI_MODEL="gemini-2.5-flash"
```

---

## Key Commands

```bash
npm install              # Install dependencies (runs prisma generate via postinstall)
npm run db:deploy        # Apply pending Prisma migrations to PostgreSQL
npm run db:generate      # Regenerate Prisma client
npm run db:studio        # Inspect database tables
npm run dev              # Start Next.js dev server on http://localhost:3000
npm run typecheck        # Run tsc --noEmit
npm run lint             # Run ESLint
npm run verify:agent     # Run offline agent verification suite
npm run build            # Generate Prisma client and run production build
npm run start            # Serve production build
```

---

## Next.js 16 Cache Components Notes

`next.config.ts` enables `cacheComponents: true` and `partialPrefetching: true`. Dynamic server reads that invoke request APIs or crypto inside Auth.js (`getOptionalUser`, `LoginCard`, `AuthenticatedChat`) call `await io()` from `next/cache` inside a `<Suspense>` boundary so Next.js excludes them from build-time and prefetch prerenders (preventing `blocking-prerender-crypto` errors).

---

## Related Documentation

- [AGENTS.md](./AGENTS.md) — Next.js 16 auto-generated workspace rules
- [agent.md](./agent.md) — Deep dive into the LangChain.js + Gemini + Tavily agent pipeline
- [README.md](./README.md) — General repository overview and historical setup notes
