# UX audit and journey redesign (December 2026)

Method: the live site and the built export were driven at phone sizes (375×667,
390×844, 430×932) with location allowed and denied, offline, and in Thai.
Research was desk reading only: published reviews and listings for
[Citymapper](https://econsultancy.com/six-features-to-appreciate-about-citymappers-ux/)
([critique](https://ixd.prattsi.org/2026/02/design-critique-citymapper-ios-app/),
[step-free routing](https://citymapper.com/news/2262/step-free-routing)),
[NAVITIME](https://apps.apple.com/us/app/id1262989655) and general
[transit UX](https://altexsoft.com/blog/best-mobile-user-experience-design-practices-for-public-transportation-apps/).
None of these apps was used hands-on.

The cause of "overwhelming": the app was a **network map with a route feature**.
It now opens on one question, "Where to?", and answers with what to do next.

## Findings and fixes

| # | Severity | Problem (how to see it on the old build) | Fix |
|---|---|---|---|
| 1 | Critical | Pick a destination with location on: no route, "now pick a start" | The trip starts from your position at once; asked for only if unknown |
| 2 | Critical | No visible "where to": search was one of 4–6 header icons | "Where to?" bar in thumb reach, outside the map |
| 3 | Critical | `~10.903457080618995 min`; "from the previous station" for your own walk | Rounded; walks from you read as your walks |
| 4 | Critical | Two different totals on one sheet (~80 and ~76 min) | One door-to-door total (walk, wait, ride, walk) |
| 5 | Critical | A route starting at a place dropped that walk | Counted, drawn and listed |
| 6 | Critical | Closed / last-train warnings checked only the first line | Every boarding is checked at its estimated time |
| 7 | Critical | "big c bang na", "Ramkhamhaeng University" returned unrelated places | Every word has to match; tighter fuzzy matching; aliases |
| 8 | Critical | Route framed on the wrong area with a station card behind the sheet | Cards close on a route; map resized before fitting |
| 9 | High | No route comparison, no "cheapest"; preference buttons changed global settings | Option chips (best, cheapest, fewer changes, less walking) |
| 10 | High | Route was a station list | "Ride N stops, get off at X", new-ticket notices, arrival time, **Start** mode with one instruction at a time and stops remaining |
| 11 | High | Crowded header, install banner on first visit, large train arrows | Header is title, language, settings; banner only after a first trip; arrows small when zoomed out |
| 12 | Medium | Legend covered map attribution and was English only | Moved, translated |
| 13 | Medium | A place card loaded a billed Google static map | Card removed |
| 14 | Medium | Gold Line fare listed as a second "BTS" fare | Named Gold Line |
| 15 | Medium | Browser back could close the wrong layer | Back-layer history rewritten |

## Before and after

| Before | After |
|---|---|
| ![home before](before/01-home.jpg) | ![home after](after/01-home.jpg) |
| ![dead end before](before/04-dead-end.jpg) | ![route after](after/02-route.jpg) |
| ![route before](before/05-raw-minutes.jpg) | ![go mode after](after/03-go.jpg) |
| ![place card before](before/02-place-card.jpg) | ![location denied after](after/04-location-denied.jpg) |

## Known limits

- Rail only: no bus, boat or BRT. A long last walk is flagged, not replaced.
- No disruption feed beyond the BTS live feed. Live times are BTS only.
- Universities and malls far from any station (for example Mega Bangna) are not
  in the bundled list.
- "Stops to go" follows GPS; underground it needs the **Next step** button.
- Recent trips remember stations, not the places at either end.
- Not covered: entrance/exit guidance and paid-area transfer rules (no verified
  data), settings regrouping, station-card and station-page polish.
- Not tested: a real iPhone, the opt-in Google map, dark mode, large text.
