# A password is changed by its owner, never by us

The owner's rule, given on 23 December 2026: **no password change by the agent** — not on his
accounts, and not on any account.

If a password needs to change, the agent writes the request and the exact words for it and sends them
to him. He changes it himself. That holds for a signup that needs a password, a lockout, a leaked
credential, a site that forces a rotation, and a password the agent generated earlier.

**Allowed without asking:** internal secrets generated for a system and stored in the vault — a
signing secret, an API key, a provider token, a webhook secret. Those are not a person's password and
nobody signs in with them.

What this rules out in practice: `vault fill` on a "new password" field, `vault create
--generate-password` for a login a person signs into, and any flow that ends with somebody's password
being different from what they last chose.
