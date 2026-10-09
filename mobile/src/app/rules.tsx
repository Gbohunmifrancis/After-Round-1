import { router } from "expo-router";
import { Text, View } from "react-native";
import { TopBar } from "@/ui/chrome";
import { Body, Btn, Panel } from "@/ui/kit";
import { Page } from "@/ui/Page";
import { C, F } from "@/ui/theme";

/** How to play (the web's app/rules/page.tsx, same text). Works offline. */
const INTRO = "After Round 1 is the finger-counting game Nigerian children have played at break time for generations, now on your phone. Everybody calls a number, everybody drops a hand, and the fingers are counted. Here is everything you need to know.";
const SECTIONS: { title: string; body: string | string[] }[] = [
  {
    "title": "Where the game comes from",
    "body": "In school compounds across Nigeria, a circle of friends would sing “After round one, original Panadol Extra, otungbede ooh, gbede ooh” and on every “gbede ooh” all the hands came down at once. Each player had called a total before the drop; whoever's number matched the fingers on the ground won the round. Every street had its own version of the song and its own house rules. After Round 1 keeps the spirit (the song, the drop, the slap at the end) and adds fair, server-checked rules so you can play anyone, anywhere."
  },
  {
    "title": "1. Pick your number",
    "body": "Every round starts with the number board. Tap the total you think all the hands will add up to. With two players the board runs from 0 to 10; with more players it grows by five for each hand at the table. Numbers are unique: once someone takes a number, it shows their face and nobody else can call it that round. Nobody is ever played for, so the table waits until everybody has picked."
  },
  {
    "title": "2. Lay your fingers",
    "body": "Next, choose how many fingers you will show, from a closed fist (zero) to an open hand (five). Your choice stays hidden until every hand is in. Think about what the others can show: if the opponent called 7 and you lay 2, they need exactly 5 from themselves."
  },
  {
    "title": "3. The no-repeat rule",
    "body": "You can never show the same count twice in a row. If you dropped three fingers last round, three is greyed out this round. It works for everybody, so watch what your opponents showed last time: it tells you one number they cannot play now. That single rule is where the mind game lives."
  },
  {
    "title": "4. Gbede ooh: the drop",
    "body": "The table sings the call while you choose, and on the “gbede ooh” every hand slams down together. The fingers are added up. If the total matches your number, you win the round. If nobody's number comes up, everyone keeps their number and drops again straight away, on the next “gbede ooh”, until someone hits."
  },
  {
    "title": "5. Winning a match",
    "body": [
      "One against one: the first player to reach the target score (for example, first to 5) wins.",
      "Group tables (elimination): whoever hits their number escapes the table and is safe. The last player left at the table loses.",
      "Group tables (fixed rounds): the best score after the agreed number of rounds wins."
    ]
  },
  {
    "title": "6. The slap duel",
    "body": "Like the playground version, the loser gets slapped, but here it is a timing duel. A needle sweeps across a gauge; each side presses once. The closer you stop it to the centre of the green, the better: the winner's precision decides how hard the slap lands, and the loser's precision decides whether they dodge. Better hands sweep the needle more slowly. In casual rooms a slap can move a few Game Coins, capped every day so nobody loses much."
  },
  {
    "title": "7. Pace",
    "body": "Each player picks a pace when they start: Relaxed (30 seconds to pick a number, 20 to lay a hand), Normal (20 and 12) or Quick (12 and 8). A table plays at the slowest pace of the people at it. If your time runs out you get a reminder first; only a player who stays away for a long while forfeits."
  },
  {
    "title": "8. Story Mode: the Count of the Gods",
    "body": "Five gods come down to earth to hold a counting tournament, and every clan must send a champion. You pick a clan and face the gods' heralds, then the gods themselves, each harder than the last. The Oracle can whisper what your opponent cannot play. Win the final Council to save your clan."
  },
  {
    "title": "9. Points, coins and fair play",
    "body": [
      "Round Points rank you on the leaderboard. They are earned only by playing and can never be bought.",
      "Game Coins buy hands, characters and outfits. They are earned by playing, from the daily chest and the daily hunt, or bought. They can't be cashed out.",
      "Every round is decided by the server, never by your phone, and computer players follow exactly the same rules as you."
    ]
  },
  {
    "title": "Tips from the compound",
    "body": [
      "Call a number your opponent can't easily block: look at what they showed last round.",
      "Big numbers need big hands from everybody. Small numbers need fists. Middle numbers are the most common.",
      "In the slap duel, don't chase the needle: wait for it to come to you, then tap."
    ]
  }
];

export default function Rules() {
  return (
    <Page>
      <TopBar title="How to play" />
      <Panel style={{ gap: 18 }}>
        <Body style={{ fontSize: 16, fontFamily: F.bodyBlack }}>{INTRO}</Body>
        {SECTIONS.map((sec) => (
          <View key={sec.title} style={{ gap: 6 }}>
            <Text style={{ fontFamily: F.heading, fontSize: 20, color: C.yellow }}>{sec.title}</Text>
            {Array.isArray(sec.body) ? (
              sec.body.map((li) => (
                <Body key={li} style={{ fontSize: 14, lineHeight: 21 }}>
                  •  {li}
                </Body>
              ))
            ) : (
              <Body style={{ fontSize: 14, lineHeight: 21, color: "rgba(244,235,208,0.9)" }}>{sec.body}</Body>
            )}
          </View>
        ))}
        <Btn label="Play now" onPress={() => router.navigate("/play")} />
      </Panel>
    </Page>
  );
}
