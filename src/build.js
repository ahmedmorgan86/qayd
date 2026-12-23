// Which build is answering.
//
// The endpoint answers a monitor; this line answers a person. After a deploy that looked done and a
// browser that kept showing yesterday's page, the first question is which commit the screen is
// from, and neither a screenshot nor a summary can answer it. GymEG lost an afternoon to exactly
// that question (a pre-deploy screenshot sent as live), and later to a version label typed by hand.
// So the commit is read from the environment the platform sets, never typed, and printed once where
// a person can find it - in the date format the rest of the product uses, not as an ISO stamp.
import { esc } from './html.js';
import { fmtDateTime } from './i18n.js';

const clean = (v, fallback) => String(v || '').trim() || fallback;

export const BUILD_COMMIT = clean(process.env.RENDER_GIT_COMMIT || process.env.QAYD_COMMIT, 'dev');
export const BUILD_BRANCH = clean(process.env.RENDER_GIT_BRANCH, 'local');

// The short sha, and when this process started. Both are facts about the running code, not claims.
export function buildLine(lang, startedAt) {
  const ar = lang !== 'en';
  // The same formatter every other timestamp on a screen goes through, so this line cannot be the
  // one place that prints a raw ISO stamp or a different clock.
  const since = startedAt ? fmtDateTime(startedAt, lang) : '';
  return `<p class="small muted" style="margin:24px 0 0">${ar ? 'الإصدار' : 'Build'} `
    + `<span class="mono" dir="ltr">${esc(BUILD_COMMIT.slice(0, 7))}</span>`
    + (since ? ` · ${ar ? 'اشتغل' : 'running since'} ${esc(since)}` : '')
    + '</p>';
}
