# Chicken Run

A pub hunt around Limerick. One person, the chicken, hides in a pub. Everyone else tries to find them inside a zone that shrinks through the night, like the circle in a battle-royale game.

- **`index.html`** is what players use. There's no sign-in. It shows the live zone, the pot, and a list of the pubs inside the zone. Players can tick off pubs as they visit them, sort the list by distance from themselves, and get directions to any pub.
- **`admin.html`** is for the chicken only. Nobody has a password until this page is first opened; whoever opens it first chooses one. From then on the admin can:
  - set the chicken's pub (hidden from everyone else)
  - shrink or move the zone, over a chosen time
  - update the pot
  - start a new game

Each new zone is placed at random, so it always contains the chicken's pub but never sits centred on it.

Maps come from OpenFreeMap and pub locations from OpenStreetMap, so no map API keys are needed.

## Try it locally (demo mode)

With `config.js` left blank, everything is kept in your own browser.

```
python -m http.server 8642
```

Open http://localhost:8642/ for the game, and http://localhost:8642/admin.html?preview for the admin page. In demo mode, `?preview` skips the password. It does nothing on the live site.

## Go live

Without Supabase, each phone has its own separate copy of the game. Supabase is what makes the admin's changes reach everyone.

1. Create a free project at supabase.com.
2. In the SQL editor, run `supabase/schema.sql`.
3. In Authentication, under Sign In / Providers, then Email, keep Email on and turn **off** "Confirm email".
4. Copy the Project URL and the anon public key (from Project Settings, then API) into `config.js`.
5. Deploy the folder to Vercel. It's a static site with no build step.
6. Send the chicken the `/admin.html` link **before** sharing the game link with anyone else, so the chicken is the one who sets the admin password.

If the chicken forgets the password, delete the user `admin@chickenrun.app` in the Supabase dashboard, under Authentication, then Users. The next person to open the admin page can then set a new one.
