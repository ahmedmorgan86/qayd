# Identity: one person, one account, and why no identity server was added

Decision taken 23 December 2026, after comparing Keycloak, authentik, Ory (Kratos/Hydra),
SuperTokens and ZITADEL against what Qayd and GymEG already run.

## The decision

**Nothing new is installed.** A person signs in with their Google account wherever Google is
available, and with email and password where it is not. GymEG already offers Google through
Supabase Auth (GoTrue); Qayd offers Google through `/auth/google`, which links the Google identity
to an account that already exists.

## Why

1. **Supabase Auth cannot be removed anyway.** Supabase's own third-party auth documentation
   (updated 19 October 2026) states: "It is not possible to disable Supabase Auth at this time."
   Any identity server would sit next to GoTrue, not replace it.
2. **GymEG's member login is not a password.** PIN login, the biometric device binding and every
   RLS policy are built on GoTrue's `auth.uid()`. Replacing it rewrites the sign-in path of three
   mobile apps for no new capability.
3. **The server we have cannot hold any of them.** Our smallest box is 1 vCPU / 1 GB and busy:
   - Keycloak: official sizing is 1250 MB of base memory per pod plus ~300 MB off-heap, about
     1.8 GB with the heap rule, plus PostgreSQL.
   - authentik: official Docker Compose requirements are at least 2 CPU cores and 2 GB of RAM,
     plus PostgreSQL and Redis.
   - ZITADEL: about 512 MB and under one core, plus PostgreSQL — the only one that would fit, and
     it still needs its own host and its own patching routine.
   - Ory: Kratos is headless, so the login, registration and consent screens are ours to build.
   - SuperTokens: the cross-application SSO feature ("Unified Login") is paid and only on their
     managed service, not in the self-hosted version.
4. **An identity server is the one service whose compromise opens everything.** On 15 December 2026
   Keycloak published CVE-2026-127227 (CVSS 9.6), an authentication bypass in identity brokering —
   exactly the federation case — with a public proof of concept and reports of exploitation.
   Adding that service buys us nothing GoTrue does not already do, and concentrates the risk.

## When this file gets reopened

- **(a) A real user needs one account across more than one product** (for example a gym owner who
  also keeps their books in Qayd). Then GoTrue becomes the identity provider: Supabase Auth ships
  an OAuth 2.1 / OIDC server (`GOTRUE_OAUTH_SERVER_ENABLED`), at no extra cost on self-hosted.
  Two caveats before that work starts: the feature is marked **Experimental** in GoTrue's OpenAPI,
  and it requires asymmetric JWT signing keys (`JWT_KEYS`), which changes the project's `sb_` API
  keys. It gets a rehearsal copy first, never production directly.
- **(b) A customer demands enterprise SSO (SAML).** Self-hosted GoTrue supports it with
  `GOTRUE_SAML_ENABLED`; on the hosted plan SAML is a paid-plan feature, self-hosted it is not.
  That comes before any external identity server.
- **(c) Only if (a) and (b) are both outgrown**, the candidate is ZITADEL (lightest full identity
  server, ~512 MB, AGPL-3.0) on its own host with a written patching routine — not on a shared box.

## What `/auth/google` does and does not do

- It signs in an **existing** account. An address with no Qayd account is refused and told to sign
  up first: accounts belong to companies, and a redirect is not a company.
- It links by Google's verified address on first use and records Google's subject id on the user
  row (`users.google_sub`, unique). An address already tied to a different Google identity is
  refused, not re-pointed.
- The state is a cookie this server writes and checks; a callback without it is never exchanged.
- Password sign-in is unchanged, and a person with a second factor still meets the code screen.
- Known limit: sign-up does not verify email yet, so an address someone else registered with a
  password would be linked to their account. Verify addresses on sign-up before Google is offered
  to anyone outside the team.

## Configuration

`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` (both required; without them the button and the routes
do not exist), and optionally `GOOGLE_REDIRECT_URI` (defaults to `<public origin>/auth/google/callback`).
Authorised redirect URI at Google: `https://qayd-w27m.onrender.com/auth/google/callback`.
