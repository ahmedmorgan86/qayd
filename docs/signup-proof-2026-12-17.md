# Signup proof, 17 December 2026 (live site)

Checked on the live database (Neon, project qayd) after each signup was submitted on
https://qayd-w27m.onrender.com in a real browser. The point of this note is that the proof
survives the deletion of the test companies: the ids and values below were read from the
database itself, not from the page.

## Why the first attempt failed

The first signup (16 Dec, 22:02) was submitted on plan pro and the browser got a Render 502
("origin_response_incomplete") instead of the redirect into the app, while the server had
already created the account. Render's own log for the service shows no crash; the free
instance is restarted/spun down between visits, so the request was answered by the app after
the proxy had given up on the connection.

## The fix (commit 95d35b0)

- The signup form posts with fetch and retries once when the answer never arrives.
- A retry that finds the account it just made signs the person in with the same password
  instead of saying the email is taken (server side, `POST /signup` on `email_taken`).
- A wrong password is still refused, and still leaves no session.
- A 10-minute keep-awake ping keeps the free instance from spinning down.

## Three signups, one cold and two warm

The service was restarted from the Render dashboard immediately before the first one, so its
first request landed on a booting instance. All three landed inside the app on `/` with no
502 at any point.

| # | when (UTC) | plan asked | user id | company id | company name | plan stored | trial_ends_at | membership |
| - | ---------- | ---------- | ------- | ---------- | ------------ | ----------- | ------------- | ---------- |
| 1 (cold) | 2026-12-16T22:07:04Z | starter | 11 | 16 | شركة الأفق التجريبية | starter | 2027-01-15 | 11 -> 16 owner |
| 2 (warm) | 2026-12-16T22:07:22Z | growth  | 12 | 17 | شركة النخبة التجريبية | growth | 2027-01-15 | 12 -> 17 owner |
| 3 (warm) | 2026-12-16T22:07:33Z | pro     | 13 | 18 | شركة الواحة التجريبية | pro | 2027-01-15 | 13 -> 18 owner |

2027-01-15 is exactly 30 days after the signup date. Each plan stored is the plan the person
clicked on the pricing page, carried through the signup form.

## The earlier attempt (kept for the record, then deleted)

| when (UTC) | plan asked | user id | company id | plan stored | trial_ends_at |
| ---------- | ---------- | ------- | ---------- | ----------- | ------------- |
| 2026-12-16T22:02:29Z | pro | 10 | 15 | pro | 2027-01-15 |

Company 15 and user 10 were deleted on 17 December 2026 after the fix above was proved.

---
**تحديث ٢٧ ديسمبر ٢٠٢٦:** الموقع الحيّ الموثّق بقى `https://qayd-1.onrender.com`. القياسات اللي فوق اتاخدت على `qayd-w27m.onrender.com` (الخدمة القديمة) وبتفضل سجل ليها زي ما هي.
