import { createClient } from '@supabase/supabase-js';
import { handle } from 'hono/cloudflare-pages';
import { createAgentApi } from '../../server/agent-api';

const app = createAgentApi((env) =>
  createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { headers: { 'x-client-info': 'uba-agent-api' } },
  }),
);

export const onRequest = handle(app);
