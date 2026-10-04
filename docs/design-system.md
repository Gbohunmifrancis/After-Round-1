# After Round 1 — Nigerian-Inspired Visual Design System

## Product direction

**After Round 1** is a fast, social Nigerian childhood-game experience. The visual identity should feel like a lively street game brought into a polished mobile product: familiar, rhythmic, expressive, and highly replayable.

The core emotional promise is:

> **Everybody gathers. Everybody chooses. Everybody drops. Somebody survives.**

## Three visual themes

### 1. Lagos Night Energy — primary theme

Use this for the core game loop and competitive moments.

- **Mood:** late-evening street football, neon shop signs, loud banter, high stakes
- **Base:** deep indigo / near-black blue
- **Accents:** Nigerian green, warm yellow, coral red
- **Texture:** low-contrast adire pattern, worn wood, soft grain
- **Lighting:** rim-lit 3D objects, glowing counters, bright reveal moments
- **Best for:** home lobby, number selection, finger-drop reveal, tournament bracket

### 2. Yard Game Day — social theme

Use this for casual rooms and friend-group play.

- **Mood:** school compound, chalk drawings, plastic chairs, sunny afternoon
- **Base:** chalk cream and sun-faded teal
- **Accents:** tomato red, palm green, orange, cobalt
- **Texture:** chalk marks, hand-painted arrows, woven mats
- **Best for:** private rooms, party mode, invite screens, shareable win cards

### 3. Owambe Gold — premium theme

Use this for cosmetics, season passes, tournaments, and sponsor-ready spaces.

- **Mood:** celebration, fabric, gold jewelry, music-video polish
- **Base:** aubergine / espresso
- **Accents:** metallic gold, emerald, hot pink
- **Texture:** Ankara-inspired geometric repeats, foil speckles, velvet shadows
- **Best for:** final round, champion screens, premium hand skins, special events

## Design tokens

| Token | Value | Use |
|---|---|---|
| Ink Night | `#11162E` | Main background and navigation |
| Nigerian Green | `#0E9F6E` | Primary action, positive state |
| Warm Yellow | `#F6C744` | Scores, highlights, countdowns |
| Coral Heat | `#F05D4E` | Danger, elimination, secondary CTA |
| Chalk Cream | `#F4EBD0` | Light theme surface, readable text |
| Owambe Gold | `#D9A441` | Premium badges and winner state |
| Muted Teal | `#3D8B8A` | Supporting surfaces |
| Soft White | `#FFF9EE` | Primary text on dark surfaces |

### Typography

- **Display:** rounded, heavy, slightly condensed sans-serif; use for round numbers, countdowns, and winner moments.
- **UI:** highly legible humanist sans-serif; prioritize low-end Android readability.
- **Voice:** concise, playful, Nigerian-flavored without requiring slang knowledge.

Suggested copy:

- `Abeg join room`
- `Pick your number`
- `Lock am`
- `Ready?`
- `Drop!`
- `You don win!`
- `Comot for here`
- `Oga, na you remain`
- `Next round`
- `Share your win`

## Screen map

### 1. Home / lobby

Purpose: get players into a game in under 10 seconds.

- Mascot-led hero panel
- Primary action: **Play Now**
- Secondary actions: **Create Room**, **Join with Code**
- Featured room / seasonal event card
- Friends currently online
- Bottom navigation: Home, Games, Friends, Profile

### 2. Number selection

Purpose: make the decision tactile and understandable before the chant.

- Large 1–10 selector
- Player avatars positioned around a wooden board
- Round indicator and countdown
- Chant cue cards: **Ready → Set → Drop!**
- Lock action that visibly seals the choice
- No camera permission required for the core mode

### 3. Finger-drop reveal

Purpose: make the signature moment feel physical.

- Circular tabletop as the main stage
- 3D hands arrive from the edges and land on the board
- Different hands show 1–5 fingers
- Large total counter animates upward
- Beat meter synchronizes to the chant
- One visually dominant **DROP** interaction
- Camera gesture mode can be a future optional novelty mode

### 4. Bracket / results

Purpose: explain who survived and keep momentum high.

- Winners bracket with avatar chips
- Clear elimination treatment
- Result copy: **You don win!** / **Comot for here**
- Streak, points, and reward summary
- Primary action: **Next Round**
- Secondary action: **Share Win Card**

### 5. Profile / cosmetics shop

Purpose: turn identity and cultural expression into retention.

- Avatar with outfit preview
- Tabs: Wardrobe, Hand Skins, Room Themes, Chant Packs
- Cosmetic examples: Ankara Palm, Gold Palm, Chalk Dust, Danfo Night
- Equip state and owned/unowned states
- Coins and seasonal-pass progress

## Signature 3D finger-drop mechanic

The hands are the hero asset family, not decoration.

### Required hand states

- 1 finger, 2 fingers, 3 fingers, 4 fingers, 5 fingers
- Palm-facing reveal pose
- Palm-down landing pose
- Fist / waiting pose
- Locked-choice pose with small glow ring
- Highlighted winning hand
- Eliminated hand with desaturated material

### Material direction

- Warm dark-brown skin tones with soft subsurface lighting
- Rounded, friendly silhouettes rather than realistic anatomy
- Slightly exaggerated fingers for readability on small screens
- Ankara-inspired cuffs as the customizable surface
- Color-coded rings or bracelets for player identity
- Soft contact shadows on the wooden board

### Motion direction

- Anticipation: hands hover and bounce lightly to the beat
- Drop: fast downward slap with squash-and-stretch
- Reveal: fingers unfold with a crisp click / clap sound
- Count: each hand gets a quick spotlight as the total increments
- Result: winning hand pulses green-gold; eliminated hands gently slide away

## Asset inventory

### Generated concept screens

- `01_home_lobby.png`
- `02_number_select.png`
- `03_finger_drop.png`
- `04_bracket_results.png`
- `05_profile_shop.png`

### Generated reusable hand assets

- `hand_1.png`
- `hand_2.png`
- `hand_3.png`
- `hand_4.png`
- `hand_5.png`

### Next production assets

1. Full 3D rigged hand model with finger bones and palm-down animation.
2. Circular wooden game board with three material variants: Yard Game, Lagos Night, Owambe Gold.
3. Adire pattern tile set: subtle background, high-contrast card, premium gold pattern.
4. Danfo-conductor mascot with idle, cheer, countdown, and elimination poses.
5. Avatar base set with inclusive hairstyles, skin tones, and outfit silhouettes.
6. UI icon pack: home, games, friends, profile, coin, crown, lock, microphone, share.
7. Audio pack: original chant-inspired beat, palm slap, lock click, crowd cheer, elimination sting.
8. Share-card templates for WhatsApp and social status.

## Product guardrails

- Avoid copying protected logos or using real brand marks without a partnership.
- Treat the chant as a cultural reference and commission an original sound treatment for commercial release.
- Keep the main interaction low-bandwidth and usable on low-end Android phones.
- Use camera hand tracking only as an optional mode; never make it the only way to play.
- Keep slang optional and pair it with clear visual meaning.

## Recommended first playable visual slice

Build one complete vertical slice using **Lagos Night Energy**:

1. Home lobby
2. Number selection
3. Finger-drop reveal with 3D hand assets
4. Winner / elimination result
5. Shareable win card

This slice proves the game’s identity before investing in the full hub, cosmetics, and additional Nigerian childhood games.


## Rewards and points economy

The strongest structure is to use **two currencies with different jobs**, rather than making one number serve as score, spendable currency, and paid purchase balance.

### 1. Round Points — competitive progression

Round Points are earned through gameplay and should determine the leaderboard.

- Award points for rounds survived, rounds won, final placement, win streaks, and fair-play bonuses.
- Never sell Round Points directly. This keeps the leaderboard meaningful and prevents players from buying rank.
- Reset or seasonally archive leaderboard rankings, while preserving a lifetime statistic such as total wins.
- Show the source of every award: `Round win +100`, `Survival +25`, `3-win streak +50`.
- Use weekly and seasonal leaderboards alongside an all-time record.

Suggested example scoring:

| Result | Round Points |
|---|---:|
| Enter a match | +10 |
| Survive a round | +25 |
| Win a head-to-head round | +50 |
| Win the match | +100 |
| Three-win streak | +75 bonus |
| Tournament champion | +250 |

The exact numbers should be tuned after playtesting; the important principle is that **winning and staying in the game are both rewarded**.

### 2. Game Coins — spendable rewards and purchases

Game Coins are the useful everyday currency. Players earn them from matches, missions, daily check-ins, events, and rewarded ads. They can also be purchased with money.

Use Game Coins for:

- Avatar outfits and accessories
- Hand skins and Ankara cuffs
- Room/table themes
- Chant and sound packs
- Emotes, reactions, and victory poses
- Profile frames and leaderboard badges
- Creating private rooms with cosmetic customization
- Small convenience items such as rerolling a daily mission or opening a reward chest

Do not sell leaderboard position, guaranteed wins, or extra fingers. Paid items should be **cosmetic, social, or convenience-based**, not direct competitive power.

### Recommended player-facing labels

Avoid calling everything simply `points`; players will not know what is spendable.

- `Round Points` — rank and leaderboard progression
- `Game Coins` — spendable soft currency
- `Wins` — permanent career statistic
- `Win Streak` — short-term competitive status
- `Season Rank` — current leaderboard position

### Reward loop

A clear loop could be:

> **Play rounds → earn Round Points and Game Coins → unlock status and cosmetics → return for streaks, missions, and seasonal rewards.**

After each match, show a compact reward breakdown:

- `+150 Round Points`
- `+80 Game Coins`
- `3-round streak maintained`
- `New reward progress: 80 / 300`

### Leaderboard design

Use several leaderboards so different player motivations are represented:

- **Weekly:** competitive and resettable; rewards the top players with badges, coins, and cosmetics.
- **Seasonal:** larger prestige rewards, such as champion frames, special hand effects, and profile titles.
- **Friends:** social comparison and easy rematch prompts.
- **Local / city:** optional location-based pride, such as Lagos, Abuja, Ibadan, or Port Harcourt, only with clear privacy controls.
- **All-time:** wins and championships rather than spendable or purchasable points.

Leaderboard rewards should be primarily cosmetic and status-based. This keeps the economy from becoming pay-to-win and makes the public ranking credible.

### Monetization guardrails

Because the game involves chance-like rounds, avoid paid entry fees, cash wagering, or purchasable advantages unless the legal model has been reviewed for the target market. The safer model is free-to-play competition with optional purchases for cosmetics, private-room customization, and non-competitive convenience.

If using random reward chests, disclose the possible contents and avoid requiring payment to continue playing. A direct shop with visible prices is easier for players to understand and safer for trust.

### Best first version

For the first playable release, implement only:

1. Round Points for the leaderboard.
2. Game Coins earned from wins, survival, missions, and daily play.
3. A small cosmetic shop with hand skins, room themes, and emotes.
4. Weekly and friends leaderboards.
5. A post-match reward screen explaining exactly what was earned.

This gives points an immediate purpose without overcomplicating the economy before real player behavior is known.
