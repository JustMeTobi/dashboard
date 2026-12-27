# Dashboard

A private, personal dashboard. The page is one file, `index.html`, on GitHub Pages. The data is in Supabase.
This repo is public, so it holds no personal data and no secret keys. The Supabase key in the code is the public one: it opens nothing without a login.

## How login works

- Without a login you only see the sign-in box. The email and password are the same as in QuestFit.
- Only the owner's account can use the dashboard. Other QuestFit accounts are refused, by the page and by the database.
- You stay signed in on a device until you sign out. The device keeps its own copy, so the dashboard also opens offline.
- **Sign out** (press "Synced" at the top) sends your latest changes, then removes your things from the device. With no connection it says so and removes nothing.
- If a login ends by itself, the page locks, but the copy stays on the device, hidden, until you sign in again. It may hold changes that were not sent yet.
- The lock screen hides that copy, but does not encrypt it. Use a screen lock on every device, and sign out on a device you no longer use.

## Tables, and who can use them

Every table has Row Level Security on. Without a login, nothing can be read or changed.

| Table | What is in it | Who can use it |
|---|---|---|
| `dash_items` | Everything in the dashboard: blocks, tasks, jobs, projects, notes, finance, mood, settings | The owner |
| `dash_owner` | Which account is the owner | Each account can only see whether it is the owner. Changed by hand in Supabase |
| `ai_status` | The status list for Muse | The owner. Muse can read it through `dash-muse` |
| `ai_decisions` | The decision log | The owner. Muse can read the last 60 days through `dash-muse` |
| `ai_share` | A fingerprint of Muse's key, and when the list was sent and read | The owner, and the function `dash-muse` |
| `dash_google`, `dash_sonos` | The Google and Sonos logins | Only their own functions, never the page |

QuestFit has its own tables in the same Supabase project. The dashboard reads the owner's own QuestFit save. The one thing it writes back is the water counter.
The files that make the tables are in `supabase/`.

## How Muse reads the lists

Muse asks one address, with GET:

```
https://dsjlwhpassdlqxpacdyh.supabase.co/functions/v1/dash-muse
Authorization: Bearer <key>
```

The key goes in the header, never in the address. The answer is JSON:

| Field | Meaning |
|---|---|
| `last_updated`, `minutes_since_update` | When the dashboard last sent the list |
| `calendar_complete` | `false` when Google Calendar was missing, or only partly there |
| `done_today`, `overdue`, `open`, `done_earlier` | The status list, sorted. Each line has `id`, `created_at`, `updated_at`, `source`, `category`, `title`, `status`, `date` and `note` (the time) |
| `decisions` | `created_at`, `source`, `decision` and `reason`, newest first |

**What Muse sees:** Job and UGC blocks, tasks, jobs and projects with their names. Every other block is only "Busy", with its day and time. The list covers 7 days back and 14 days ahead, plus open tasks and unfinished projects.

**What Muse never gets:** notes, finance, mood, contacts, links and logins. Muse cannot change anything.

**When it updates:** when something changes, and about every 10 minutes, but only while the dashboard is open. A change made directly in Google Calendar reaches Muse the next time the dashboard is open.

**Decisions:** while Muse is on, new and moved Job and UGC blocks and changed dates are logged by themselves. Prices and other decisions are added by hand in Settings, Muse.

To see exactly what Muse sees, open **Settings, Muse**.

## How to take Muse's access away

1. Open **Settings, Muse** and press **Turn off Muse**. The key stops working at once, and the status list is deleted. The decisions stay, but Muse cannot read them.
2. If the key may have been seen by someone else, press **Replace the key** instead. The old key stops at once, and you give Muse the new one.
3. If you cannot open the dashboard, delete the row in the table `ai_share` in Supabase. That also stops the key at once.

What Muse has already read cannot be taken back here. Delete it in Muse itself.

The key is shown only once, and only a fingerprint of it is stored. Never put it in this repo or in a chat.
