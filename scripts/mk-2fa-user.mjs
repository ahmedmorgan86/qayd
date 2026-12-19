// A local user with the second factor already proved, so the code screen can be photographed.
import { openDb } from '../src/db.js';
import * as Auth from '../src/auth.js';
import * as S from '../src/security.js';
import { codeAt } from '../src/totp.js';

const db = await openDb(process.env.QAYD_DB);
const email = 'shot@qayd.local';
const password = 'ShotPassw0rd!1';
let user = await Auth.findUserByEmail(db, email);
if (!user) user = await Auth.createUser(db, { email, password, name: 'صاحب الشركة' });
const started = await S.beginTotp(db, user.id, email);
await S.confirmTotp(db, user.id, codeAt(started.secret, Date.now()), Date.now());
console.log(JSON.stringify({ email, password, state: await S.totpState(db, user.id) }));
process.exit(0);
