/* ── Nearby: shared-shop config ───────────────────────────────────
   Leave both keys blank and the shop stays private to this browser
   (localStorage) — perfectly fine for solo testing.

   To make every phone and computer see the same listings, chats and
   orders, spend two minutes on the free tier:

     1. Sign up at https://supabase.com (free, no card)
     2. New project → SQL Editor → paste the snippet from README.md
        (it creates one row your shop syncs into)
     3. Project Settings → API → copy the Project URL and the anon
        public key into here, commit, push. Done.

   Note: this file is public on GitHub Pages — the anon key is meant
   to be public; the SQL in the README locks the table down so only
   the app can read/write it.                                  */

window.NEARBY_CONFIG = {
  supabaseUrl: '', // e.g. 'https://abcdxyz.supabase.co'
  supabaseAnonKey: '', // the 'anon public' key
  table: 'shop_state',
};
