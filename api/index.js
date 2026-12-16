// Vercel entry point. One Node function answers every route, including the self-hosted
// fonts, because the app is server-rendered HTML with no client-side router.
//
// The app exports a plain (req, res) handler and only binds a port when it is not running
// on Vercel, so importing it here starts nothing.
import { handler } from '../src/server.js';

export default handler;
