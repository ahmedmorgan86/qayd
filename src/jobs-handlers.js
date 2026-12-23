// What each background job actually does. The work is the product's own function, unchanged: this
// file only decides which one a kind names, so a job and the route that used to run it inline do the
// same thing.
import { registerJob } from './jobs.js';
import { closePeriod } from './ledger.js';

registerJob('period_close', async ({ db, companyId, payload }) => {
  const period = String((payload && payload.period) || '');
  if (!/^\d{4}-\d{2}$/.test(period)) throw new Error(`period must be YYYY-MM, got "${period}"`);
  const out = await closePeriod(db, companyId, period, (payload && payload.actor) || 'owner');
  return { period, entry_no: out && out.entry ? out.entry.entry_no : null, unsubmitted: out ? out.unsubmitted : null };
});
