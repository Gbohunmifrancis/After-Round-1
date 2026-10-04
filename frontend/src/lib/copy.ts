export const copy = {
  tagline: "Play. Connect. Relive.",
  playNow: "Play Now",
  jump: "Jump into a game",
  createRoom: "Create Room",
  hostGame: "Host a game",
  joinCode: "Join with Code",
  enterCode: "Enter a room code",
  pickNumber: "Choose your number",
  pickHint: "Pick a number you think no one else will make.",
  lockNumber: "Lock Number",
  lockFingers: "Lock Fingers",
  layFingers: "Lay your fingers",
  noRepeat: "You cannot repeat your last value.",
  ready: "Ready!",
  set: "Set!",
  drop: "Drop!",
  youWin: "You don win!",
  youLose: "Comot for here",
  betterLuck: "Better luck next time!",
  draw: "Nobody hit am",
  nextRound: "Next round",
  share: "Share your win",
  reserve: "Reserve",
  taken: "Taken",
  computer: "Computer opponent",
};

export const avatarEmoji: Record<string, string> = {
  "avatar-1": "🧑🏾",
  "avatar-2": "👩🏾",
  "avatar-3": "👨🏾",
  "avatar-4": "👩🏿‍🦱",
  "avatar-5": "👨🏾‍🦱",
  "avatar-6": "👧🏾",
  "avatar-7": "🧔🏾",
  "avatar-8": "👩🏾‍🦰",
  "avatar-bot": "🤖",
};

export const avatarColors = ["#0E9F6E", "#F6C744", "#F05D4E", "#3D8B8A", "#D9A441", "#8B5CF6", "#EC4899", "#38BDF8"];

export function colorFor(id: string): string {
  let h = 0;
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return avatarColors[h % avatarColors.length];
}

export const handSkins: Record<string, { skin: string; cuff: string; cuffAccent: string; name: string }> = {
  "hand-classic": { skin: "#8d5a3b", cuff: "#0E9F6E", cuffAccent: "#F6C744", name: "Classic Palm" },
  "hand-gold-palm": { skin: "#d9a441", cuff: "#4a1942", cuffAccent: "#f6c744", name: "Gold Palm" },
  "hand-ankara-palm": { skin: "#8d5a3b", cuff: "#f05d4e", cuffAccent: "#0E9F6E", name: "Ankara Palm" },
  "hand-chalk-dust": { skin: "#b89a86", cuff: "#3d8b8a", cuffAccent: "#f4ebd0", name: "Chalk Dust" },
  "hand-danfo-night": { skin: "#6b3f26", cuff: "#111", cuffAccent: "#f6c744", name: "Danfo Night" },
};
