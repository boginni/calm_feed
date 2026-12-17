# Calm Feed

A Chrome extension that quiets news, politics, economy and doom content on **YouTube** and **X**, so opening YouTube to play music, or X to check on friends, doesn't turn into a doomscroll.

It works in two layers:

1. **Keywords and channels** (always on, instant): topic lists in Portuguese and English, plus a list of news and political channels.
2. **AI** (Settings → AI): an AI judges each title. It catches clickbait the keywords miss, and lets keyword false alarms through ("Total War" is not about war). The extension asks one of three judges: **this computer** (the Calm Feed service, nothing leaves it), the **Calm Feed relay** with your account (which asks a PC lending its GPU, like yours, or an AI API; you choose which ones per device), or **your own API key**. Turn the AI off and keywords decide alone. Every verdict is kept on the device, with its title, and listed under "What the AI remembered".

## Install

### Extension

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Click **Load unpacked** and pick this folder.
3. Pin the 🌿 icon. Reload any YouTube or X tab that was already open.

### The AI host and the relay (optional)

The AI host (a model on your GPU) and the Calm Feed relay live in their own folder, `calm_feed_server`
(`~/src/calm_feed_server`): see its README. The extension needs nothing from it to load.

## Protection levels

| Level  | Channels you subscribe to / accounts you follow | Everything else |
| ------ | ---------------------------- | --------------------------- |
| Low    | Card with avatar, title and channel | Card with avatar, title and channel |
| Medium | Card with title and channel  | Card with the channel only  |
| High   | Removed                      | Removed                     |

Low, Medium and High are presets. Each subject can also get its own level (Off, Low, Medium or High) under Settings → Protection & sites: the news topics, **Violence & fights**, **AI doom**, **Rage bait** (AI only), your own words, and the channels and accounts you filter. Change one and the level becomes **Custom**; pick a preset to start over.

Filtered items keep the page's own shape. On YouTube the card shows a placeholder thumbnail with the title and channel underneath (grid) or beside it (search and sidebar), and the buttons sit in the middle of the placeholder, **Not alarming** on the left and **Show** on the right, as on X. On X a **Calm Feed card covers the post at its exact size**, in Calm Feed's own look (leaf, green, its name), so it's clear the extension put it there and nothing on the page moves.

The AI works at every level; the level only decides what a filtered video looks like.

While the AI is thinking, a title the keywords flagged waits under a **"Potentially alarming · checking"** card. Other titles stay visible and disappear only if the AI flags them. Every card has **Show**. Cards the AI flagged also have **Not alarming**, which is saved as your correction and never overridden.

Opening a filtered video directly (from a link or autoplay) pauses it behind a screen with **Go back** and **Watch anyway**.

## AI options

- **Filter with the AI only** (Settings → AI): keyword lists stop filtering. A keyword hit only makes Calm Feed ask the AI first, so "a crise do meu jardim" shows if the AI says it's fine. Your channel and account lists still apply. If the AI can't answer, the item shows.
- **Also filter rage bait** (experimental, off by default): titles and posts the AI thinks are made to provoke anger, such as taunting a group or outrage over nothing. Their card says "Rage bait", with **Not rage bait** to correct it.

## Focus mode

For when you only want music (popup → 🎧, or Settings → Focus mode). On YouTube, everything that isn't music gets the same card in **blue**: not a warning, just "not now". Music is recognized by its look (playlists, mixes, "- Topic" channels, "Official Video") and by the AI's music answer. **It's music** on a card corrects it. Alarming videos keep their usual green card. Shorts and community posts are hidden while focus mode is on.

## Shorts and community posts

Settings → Extras:

- **Block Shorts** removes Shorts everywhere: shelves, search results, the Shorts tab and button. A Shorts link opened from elsewhere shows a "Shorts are off" screen.
- **Hide community posts** removes channels' "Posts" from the home page, feeds and channel pages. YouTube has no setting for this.

## Phones and other devices

Away from a computer running the service (Firefox for Android on `m.youtube.com` and `x.com`, or another browser), Calm Feed gets verdicts from **your own API key** (any OpenAI-compatible API, called from the browser) or from **your Calm Feed account**: the Calm Feed relay asks your PC, if it's lending its GPU ("Relay open" in the status-bar icon), then AI APIs, free tiers first. Titles are never stored online: verdicts stay on the device that asked. Titles are always encrypted from the browser (core/seal.js here, ai-host/src/seal.py in calm_feed_server). With nothing else allowed they're encrypted end to end for **your own PC**, and the relay passes them on without being able to read them. Friends' shared PCs and each AI provider are opt-in per account: the extension shows what the provider does with what it receives (trains on it, keeps it, region, policy) and sends nothing there before you agree. If the admin changes those terms, you're asked again. Usage, devices and sources are in the dashboard (`calm_feed_dashboard`). Setup: `calm_feed_server/docs/MOBILE.md`; the relay: `calm_feed_server/relay-server/README.md`.

## X

- Every timeline (For you, Following, search, profiles, threads, notifications) is filtered. Each post is judged on its text and its link preview. A **quoted post is judged on its own**, and the post is filtered if either part is alarming, so "look at this" quoting a political post is caught.
- **Posts are held until checked** (on by default, Settings → X). With the AI on, every post is covered by a same-size Calm Feed card saying "Checking this post…" until it's judged, about a second, instantly for posts seen before. A fine post then appears in the same space; a filtered one keeps the card, now with the warning, **Show** and **Not alarming**. On High, filtered posts vanish. A post being checked never shows its text. When the AI is off or not running, nothing is held and keywords decide instantly.
- **Card layout:** the warning label is the first line. A plain text post gets one bottom row: **Not alarming** on the left, who posted it in the middle, **Show** on the right. A post with a photo, video, link card or quote has room, so its buttons sit in the middle. Every card says where the post comes from: "↩ Reply to @x", "🔁 Reposted by …", "❝ Quotes @x", "🖼 With photo".
- **Replies, threads and reposts follow the post they come from:**
  - A reply shown under a filtered post is filtered too ("Reply to a filtered post"), and so is the rest of that thread. On a post's own page, all its replies follow it; posts under "Discover more" are judged on their own.
  - The AI judges a reply together with the post it answers ("this is terrifying" under a news post is news).
  - A reply that only says "Replying to @someone" is filtered if that account is on your filtered list, and the AI sees who it answers.
  - A repost by a filtered account is filtered ("Reposted by a filtered account"). Quote posts are judged on both parts, as before.
  - **Show** on the original reveals its thread: its replies are then judged on their own words only.
- **X's page structure:** X has two web apps in the wild: the older one, full of `data-testid` labels, and a newer one (December 2026) with almost none. Every selector lives in one place at the top of `sites/x.js` ("X's page structure"), with both versions side by side, relying mostly on what a redesign is least likely to drop: `<article>`, `lang` on post text, profile links and the like/reply bar. If X breaks again, that's the section to update.
- X redraws posts constantly, so Calm Feed marks them with `data-` attributes, which X leaves alone, and puts a card back if X rebuilds a post.
- "Subscribed" means **accounts you follow**. Calm Feed learns them from the Follow buttons it sees on profiles, hover cards and lists. Open your Following list once and scroll to the end to teach it everyone. Your own posts are never filtered.
- **Trends, "What's happening" and news boxes** are hidden by default, in the sidebar and on Explore.
- Accounts to always filter: a starter list of Brazilian and international news and political accounts. The YouTube channel list applies too, because names are compared without spaces or punctuation, so "Jovem Pan News" also matches @JovemPanNews.
- Light, Dim and Lights out themes are detected automatically.
- YouTube and X can each be switched off on their own, from the popup or in Settings → Sites.

## Instagram (experimental)

- Judges feed posts, an opened post, and the photo grids on Explore and profiles, on `www.instagram.com`.
- It reads the **caption** and the **description Instagram writes for photos** ("May be an image of text that says '…'"), so a meme's text counts even when its caption is "kkkkk". It can't see inside videos: one with no caption passes. Stories, the Reels player and comments aren't checked.
- "Subscribed" means **accounts you follow**: no Follow button on a home-feed post, or a "Following" button on a post or profile. On Medium, followed accounts show the caption on the card; others only show who posted.
- Posts are held until checked, like on X. A covered video is paused. On High, posts vanish, grid photos leave an empty square, and a post you opened yourself gets a card instead of a blank page.
- Instagram's class names are random, so `sites/instagram.js` uses none of them, only `<article>`, links, alt text, `dir="auto"` and button words in English, Portuguese and Spanish ("Instagram's page structure").

## When something slips through

Turn on **Settings → Extras → Debug outlines**. Every card then shows what Calm Feed read from it (title, channel, verdict): green passed, orange checking, red filtered, grey dashed means it couldn't read the card. A screenshot of that tells exactly what to fix.

## Layout

```
core/defaults.js   default lists, settings and tier descriptions (shared)
core/matcher.js    keyword and channel matching, tier decisions (shared, no site code)
core/runtime.js    shared site runtime: settings, judging, AI connection, the filtered-item cards
core/veil.css      card styles and light/dark colors, shared by every site
core/cover.css     the card that covers a post at its exact size (X, Instagram)
core/cloud.js      client for the Calm Feed relay: sign-in, finding the relay, sending titles
core/own_api.js    your own API key: any OpenAI-compatible API, from the browser
core/prompt.js     the AI's instructions, generated by calm_feed_server's tools/sync_prompt.py
background.js      sends titles from tabs to the local service, your API or the relay; content scripts can't reach 127.0.0.1
sites/youtube.*    YouTube adapter: finds cards, watch-page screen, news shelves, subscription sync
sites/x.*          X adapter: finds posts and quoted posts, learns follows, hides trends
sites/instagram.*  Instagram adapter: posts and photo grids, by caption and image description
tools/             build-firefox.py: the Firefox/Android package
ui/                popup and settings page
```

To add another site, write `sites/<site>.js` (and `.css`) that finds the site's items, extracts `{ title, channel, handle, aiText, id }` from each, and lets `CalmRuntime` judge them and build the cards, as `sites/x.js` does. Then register it in `manifest.json` with the shared `core/` files.
