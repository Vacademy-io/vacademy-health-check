# Website visitors setup

The **Website visitors** page shows what people did on the vacademy.io homepage: what they said they run, how far they went through the eight-stop walk, which questions they tapped or typed, and the details they left. It is for the owner and the sales team.

The visits are kept in this portal's own store. It is not part of the Vacademy platform backend: no platform service reads it, and nothing here changes institutes, leads or subscriptions. A visitor who leaves details is still sent to the CRM by the homepage itself; this page only keeps the picture of the visit.

## Where the data comes from

The homepage sends a small summary of the visit (a "snapshot") to

```
POST https://health.vacademy.io/site-api/v1/visits
```

- The first snapshot goes out once the visitor has stayed a few seconds, so a bounce is not a visit. It sends again when something changes (a choice, a new stop, a question, details left) and once more when the tab is hidden. Sends are spaced about 2.5 seconds apart and capped at 40 per page view.
- A stop counts as read once the visitor has stayed on it for a moment. Skipping to the end of the walk is not finishing it.
- Each snapshot carries a random visitor id that the homepage keeps in the browser. It is not a login, a cookie from us, or anything that names the person.
- The homepage sends **nothing** when the browser is automated (`navigator.webdriver`) or asks not to be tracked (Global Privacy Control).
- The portal also skips known crawlers, link previews and test tools by their browser name: they get a normal answer and nothing is saved.

Only these sites may post from a browser: `https://vacademy.io`, `https://www.vacademy.io`, `https://preview.landing-page-1m9.pages.dev` and `http://localhost` (any port). A browser on any other site is refused, and so is a page that hides which site it is (it sends `Origin: null`). The homepage sends its site name because its referrer policy is `strict-origin-when-cross-origin`; if that policy is ever changed to `no-referrer` or `same-origin`, every post would arrive as `null` and be refused.

## What is stored

One entry per visitor id:

| Kept | Example |
|---|---|
| First seen, last seen, number of updates | 16 Dec 11:30, 16 Dec 11:42, 7 |
| What they said they run, and the second answer | Education institute → School |
| The walk: stops read, furthest stop, finished or not | 5 of 8, Finance, no |
| Questions tapped, questions typed | "Do you build our website too?" |
| Details left: name, phone, email, organisation, which form | only if they filled a form |
| Where they came from: the site that sent them (address without the part after `?`), campaign tags (`utm_…`), whether the link was a Google Ads or Meta Ads click | google, cpc, yes |
| Device type, browser language, time zone, the page path, time on the page | Phone, en-IN, Asia/Kolkata, /, 1 min 24 s |
| Country, region and city | IN, Maharashtra, Pune |

**Not stored:**

- **The IP address.** Country, region and city come from Cloudflare's own lookup of the request. The address itself is used once, to make a scrambled counter key for the limits below (a salted hash that changes every day), and that key is deleted the next day. The address is never written to the store or to the logs.
- The real ad click ids. The homepage only says "there was one".
- The full address of the page that sent them (anything after `?` is dropped).
- Anything typed on the homepage other than the questions and the details form.

## How repeat snapshots are joined

Snapshots with the same visitor id update one entry:

1. **Details are never erased.** A later snapshot without details (a new tab, cleared storage) keeps the stored name, phone and email. A snapshot with new complete details (a name with a phone or an email) replaces them.
2. **Progress never goes backwards.** The furthest stop keeps the larger value, stops read are added together, "finished" stays finished, and questions are added to the list (at most 20 tapped and 10 typed).
3. **Who they are follows the latest answer.** If a visitor changes what they run, the entry changes. A snapshot with no answer keeps the stored one.
4. First seen stays the first time; last seen is the latest snapshot. On the page a visitor is counted once, in the period and on the day of their **latest** visit.

## Limits

These keep a script from filling the store. A snapshot over a limit is answered with "too many" (429) and not saved.

| Limit | Value |
|---|---|
| Size of one snapshot | 8 KB |
| Updates for one visitor id | 80 a day |
| Updates from one network | 400 a day |
| New visitor ids from one network | 60 a day |
| New visitors in total | 20,000 a day |

Days are counted in UTC. Text is trimmed to fixed lengths and anything unexpected is dropped before saving.

Entries are kept until someone deletes them. Nothing is removed automatically.

## Who can read it

The same people as the rest of the portal: the caller must be on `PORTAL_ALLOWED_USERS` and the backend must accept their session. Only the address the homepage posts to is open to the public, and it can only add or update a visit. It can never read one.

## Local development

Nothing to set up. `npm run dev` (or `pnpm dev`) saves to `.pm-data/site-visitors.sqlite` in the repo root. Git ignores that folder. Delete the file to start fresh. It needs Node 22.13 or newer (the same Node the tests need).

To add a test visit by hand, send a browser name and an allowed site with it, otherwise the portal treats the request as a test tool and saves nothing:

```
curl -i -X POST http://localhost:5173/site-api/v1/visits \
  -H 'Origin: http://localhost:5173' \
  -H 'User-Agent: Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15' \
  -H 'Content-Type: text/plain;charset=UTF-8' \
  --data '{"v":1,"id":"test-visitor-0001","top":"education","topLabel":"Education institute","maxStop":2,"stopsSeen":["marketing","sales","academics"]}'
```

The answer is `204` with no body when the visit was saved.

## Production (Cloudflare Pages)

The store is a Cloudflare **D1** database. The tables are created automatically on first use.

- If the Pages project has a D1 binding named `SITE_DB`, visits are saved there.
- Otherwise they are saved in `PM_DB`, the PM View's database (see `PM_STORE_SETUP.md`), in their own tables. The PM tables are never touched.

So if the PM View already saves, there is nothing to do. To give the visits their own database:

1. In the Cloudflare dashboard, go to **Storage & Databases → D1 SQL Database → Create**. Name it `site-visitors` (the name doesn't matter).
2. Go to **Workers & Pages**, open the portal's Pages project, then **Settings → Bindings → Add → D1 database**.
   - Variable name: `SITE_DB` (exactly this)
   - D1 database: the one you created
3. **Redeploy** (Deployments → latest → Retry deployment). Bindings only apply to new deployments.
4. Open **Website visitors**. The "visitor store isn't connected" note disappears. Visits saved earlier in `PM_DB` stay there; they are not moved.

Optional: add a secret named `SITE_VISITS_SALT` (any long random text) under **Settings → Variables and Secrets**. It is mixed into the daily counter keys. Without it a built-in value is used.

Until a store is connected the homepage's posts are answered with "not available" (503) and dropped, and the page shows the note.

## Deleting an entry

- **One entry:** open **Website visitors**, click the visitor's row, then **Delete this entry** and confirm. The counts update at once. The portal log records who deleted it.
- **A person asks for their data to be removed:** search for their name, phone or email in the Visitors table and delete each entry found.
- **Many entries** (for example everything older than a year): in the Cloudflare dashboard open the D1 database → **Console** and run

  ```sql
  DELETE FROM site_visitors WHERE last_at < '2026-01-01';
  ```

## Tables

| Table | Holds |
|---|---|
| `site_visitors` | One row per visitor id: the columns the page filters and counts on, and the cleaned snapshot as JSON |
| `site_rate` | Today's limit counters. Rows from earlier days are deleted on the next visit or when the page is opened |

Removing the binding or deleting the database removes only the visit data. The homepage and the platform are unaffected.
