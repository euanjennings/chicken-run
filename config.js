// Public Supabase settings. The anon key is designed to be public: row-level security
// in supabase/schema.sql is what stops non-admins changing the zone or seeing the hider.
// Leave these blank to run in local demo mode (state is kept in this browser only).
window.PZ_CONFIG = {
  supabaseUrl: '',
  supabaseAnonKey: '',
  // No admin password lives here. The first person to open admin.html chooses it.
};
