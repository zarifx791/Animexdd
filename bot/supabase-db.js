'use strict';

// Shared Supabase client for the Smart Uploader bot and worker.
// Keep the service-role key in Render environment variables only.
const { createClient } = require('@supabase/supabase-js');

const url = process.env.SUPABASE_URL;
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!url || !serviceRoleKey) {
  throw new Error('Smart Uploader requires SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.');
}

module.exports = createClient(url, serviceRoleKey, {
  auth: { persistSession: false, autoRefreshToken: false }
});
