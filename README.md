# Nearby — the local shop

A tiny hand-made shop: secret-shopkeeper login, listings with descriptions
and auto-scanned photos, instant search, cart + checkout, and 1:1 texting.
Plain HTML/CSS/JS — no build step, no framework, no dependencies.

## Run

Double-click `index.html`, or serve the folder:

```
python -m http.server 8077
```

then open `http://127.0.0.1:8077/`.

## Sharing it with other people (GitHub Pages + free backend)

**Without any setup the shop is private to each browser** — listings,
chats and orders live in `localStorage`, so a phone and a laptop see
different shops. Fine for testing, useless for real visitors.

To make everyone see the same shop (free tier, ~2 minutes):

1. Sign up at <https://supabase.com> — free, no card needed.
2. Create a project → open **SQL Editor** → paste and run:

   ```sql
   create table if not exists public.shop_state (
     id int primary key check (id = 1),
     data jsonb not null,
     updated_at timestamptz not null default now()
   );

   alter table public.shop_state enable row level security;

   create policy "shop read"   on public.shop_state for select using (true);
   create policy "shop write"  on public.shop_state for insert with check (true);
   create policy "shop update" on public.shop_state for update using (true);
   ```

3. **Project Settings → API** → copy the *Project URL* and the *anon
   public key* into `config.js`:

   ```js
   window.NEARBY_CONFIG = {
     supabaseUrl: 'https://yyyyyyyy.supabase.co',
     supabaseAnonKey: 'eyJhbGciOi...',
     table: 'shop_state',
   }
   ```

4. Commit and push to GitHub Pages. The footer flips from
   *"data stays in this browser"* to **"live · same shop on every
   device"** when it's connected.

How it syncs: every device pushes its shop state (users, listings,
messages, orders) 400ms after any change and polls for everyone else's
every 3 seconds — messages appear on the other phone in ~3s. Deletions
travel as tombstones so an item you take down stays down everywhere.
The **cart and the login session stay per-device**, which is what you
want (your basket is yours).

### Two honest caveats

- **The admin name is not secret online.** `app.js` is public on
  GitHub Pages, so anyone with view-source can read `ADMIN_ALIASES`.
  It stops casual peeking, nothing more — don't put anything real
  behind it.
- **Names aren't accounts.** Anyone typing `bob` + `B` joins the same
  identity. For a friendly local shop that's usually fine; if you
  outgrow it, that's the point where you'd want real auth (Supabase
  Auth is free too).

## How it works

- **Login** — anyone signs in with a name + initial (e.g. `Bob` + `B`).
  One secret name (see `ADMIN_ALIASES` in `app.js`) is the shopkeeper.
  Its account is shown as **“The Shop”** everywhere so nobody knows who
  runs it — only the shopkeeper gets the *List an item* panel and a
  **Remove** button on every listing.
- **Unlimited stock** — nothing is ever marked sold out; shoppers pick
  their own quantities.
- **Checkout messages the shop** — paying drops a
  `🧾 Order #… — could we arrange a date to collect?` message straight
  into the chat and opens it, so you agree on a pick-up time there.
- **Auto photo scan** — posting searches Wikimedia Commons (then
  Wikipedia) for a photo matching the product name, scored so
  “Oak coffee table” doesn’t grab oak flooring; otherwise a coloured
  letter tile shows and the shopkeeper can hit *Scan photo* to retry.
  An image link can be pasted instead.
- **Descriptions** — clamped to three lines on cards (hover for the
  full text) and searchable.
- **Instant search** — matches names and descriptions as you type.
- **Texting** — *Message Seller* on every card; *Chats* in the header
  lists your conversations (how the shopkeeper replies).

## Look & feel

Warm speckled paper, washi-taped cards pinned up at slightly wonky
angles, sketchy hand-drawn outlines, polaroid-framed photos, marker
price tags and Segoe Print handwriting (falls back to Bradley Hand /
Comic Sans off Windows). All CSS — no image assets, no web fonts,
still loads instantly.

## Files

```
index.html   markup (login, shop, chats, cart, chat modal)
styles.css   all styling, mobile-first, breakpoints at 720px / 380px
config.js    ← paste your free Supabase keys here (optional)
app.js       state, storage, rendering, cart, chat, image scan, sync
logo.svg     the Nearby map-pin mark (also the favicon)
```
