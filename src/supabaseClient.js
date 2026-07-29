import { createClient } from '@supabase/supabase-js';

// The URL + publishable/anon key are meant to be public -- they're safe to
// ship in a browser bundle. What actually protects the data is Row Level
// Security: these two tables only accept INSERT from anon, nothing else
// (no read, update, or delete), so even a fully public key here can't leak
// or corrupt existing data. See DEPLOYMENT.md for the exact policies.
const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
const supabaseKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

export const supabase = createClient(supabaseUrl, supabaseKey);

export async function logProcurementRequirement(args) {
  const record = { ...args, session_id: getSessionId() };
  const { error } = await supabase.from('procurement_requirements').insert(record);
  if (error) return { status: 'error', message: error.message };
  return { status: 'saved', message: 'Requirement captured. Continue the conversation.' };
}

export async function saveBuyerProfile(args) {
  const record = { ...args, session_id: getSessionId() };
  const { error } = await supabase.from('buyer_profiles').insert(record);
  if (error) return { status: 'error', message: error.message };
  return { status: 'saved' };
}

let _sessionId = null;
function getSessionId() {
  if (!_sessionId) {
    _sessionId =
      crypto.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  }
  return _sessionId;
}
