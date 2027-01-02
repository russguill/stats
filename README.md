# stats.russguill.com

A private dashboard for Garmin watch data, built around one Overall Activity score.

It runs entirely on Cloudflare's free tier:

- **Worker** (`src/`): serves the page, answers `/api/*`, and runs two hourly jobs that pull data from the Garmin Connect Personal API (new data at :00, history at :30).
- **D1 database** (`stats-db`): one row per day, plus workouts. Tables are created automatically on the first run.
- **Static page** (`public/`): the nixie tube dashboard. No inline scripts or styles, so the Content-Security-Policy stays strict.
- **Cloudflare Access**: only your email can get in.

## How the score works

Each pillar is scored 0–100 against your own baseline (the median of the previous 30 days). Matching the baseline scores 75, 25% above it scores 100, and 25% below it scores 50.

| Pillar | Weight | Inputs |
| --- | --- | --- |
| Movement | 30% | Steps, intensity minutes, active calories |
| Workouts | 25% | Rolling 7-day load (minutes × aerobic training effect) |
| Recovery | 30% | Sleep score, HRV status, resting heart rate |
| Energy & stress | 15% | Highest Body Battery, average stress |

If a pillar has no data for a day, the other weights are rescaled. Today's running totals (steps, intensity minutes, calories) are compared against a baseline pro-rated for the time of day, so the score isn't low every morning. Weights and the scoring curve are in `src/score.js`.

## Challenges & achievements

Every Monday brings four new challenges, and the first of each month brings three monthly ones. Each week has one walking challenge and one strength challenge, plus two from other areas (steps, sleep, intensity, stress), and none repeats last week's. Running is left out.

Targets come from the twelve months before the challenge starts. A weekly target sits at the 65th percentile of your past weeks, so it's something you've done about one week in three. Monthly targets use the 60th percentile of past months. Each challenge says how often you've reached it. Challenges are saved when they're picked, so targets don't move mid-week.

Finish one and it earns a medallion on `/achievements.html`, with the challenge and its date range. Weekly medallions have a plain rim and monthly ones a notched rim.

The achievements page also holds a small profile: birthdate (for an estimated max heart rate, used by brisk-walk challenges) and height (for stride length, used to turn steps into miles). Both are stored in D1, not in this repo. Weight comes from Garmin. The logic is in `src/challenges.js`.

## Goals & Insights

Below the daily tiles:

- **Weekly goals.** Each week starts with three suggested goals based on your previous four weeks (steps, 7-hour nights, workouts, intensity minutes, step-goal days, sleep score). Accept, adjust, or skip each one, or tap Refresh for other options. Accepted goals show progress through the week, and the next week opens with a recap.
- **Insights.** Patterns in your history, like how steps relate to that night's sleep or how your resting heart rate is trending. Each one shows how many days it rests on and a strength rating, and only appears once the pattern holds across at least five days.

The suggestions, progress, and insights are worked out in the browser from data the page already loads. Only goal choices are saved, in the `goals` table through `/api/goals`.

## Setup (all in the Cloudflare dashboard)

1. **Worker from GitHub.** Workers & Pages → Create → Import a repository → `russguill/stats`.
   - Build command: `npm run build`
   - Deploy command: `npx wrangler deploy`
   - Preview builds: off
   - Protect with Cloudflare Access: on, scope **All traffic**, policy allowing only your email
2. **Database.** `stats-db` already exists, and its ID is in `wrangler.jsonc`. Nothing to apply by hand.
3. **Custom domain.** `wrangler.jsonc` attaches `stats.russguill.com` on deploy. If the deploy complains, add it under the Worker's Settings → Domains & Routes.
4. **Garmin key.** Garmin Connect (web) → Settings → Personal API Key → Create. Then, on the Worker: Settings → Variables and Secrets → Add → type **Secret**, name `GARMIN_API_KEY`, paste the key.
5. **One-time PIN.** Zero Trust → Integrations → Identity providers → make sure One-time PIN is added, so Access can email you a code.

The first sync runs at the top of the next hour. A second job at half past each hour loads four more weeks of history, back to `HISTORY_START` in `wrangler.jsonc` (Jan 1, 2026). Moving that date earlier picks up where the last load stopped. Splitting the two keeps CPU time per run low.

### Optional: stricter sign-in check

Access already blocks everyone else. For a second check inside the Worker, set two variables (Settings → Variables and Secrets, type Text):

- `ACCESS_TEAM_DOMAIN`: your team domain, like `yourteam.cloudflareaccess.com`
- `ACCESS_AUD`: the Application Audience (AUD) tag from the Access application

## Useful pages (signed in)

- `/api/days?n=60`: the stored days as JSON
- `/api/debug`: the field names Garmin sent in the latest response from each endpoint, for tuning `src/parse.js`

To pull data right away instead of waiting for the hour, tap **Sync now** on the dashboard. Manual syncs are limited to one every two minutes. Your watch has to have synced to Garmin Connect first.

## Garmin key expiry

Personal API keys expire after the period you pick (30 days to a year). When it runs out, the page shows a sync error. Create a new key and replace the `GARMIN_API_KEY` secret.

## Local testing

```sh
npm install
echo "LOCAL_DEV=1" > .dev.vars   # skips the Access check locally; never deployed
npm test
npx wrangler dev
```
