import type { SVGProps } from "react";

import { palette } from "@/lib/palette";
export type IconName =
  | "home"
  | "play"
  | "trophy"
  | "bag"
  | "user"
  | "users"
  | "settings"
  | "sound"
  | "mute"
  | "music"
  | "lock"
  | "edit"
  | "back"
  | "share"
  | "link"
  | "chat"
  | "send"
  | "search"
  | "gift"
  | "bolt"
  | "eye"
  | "eye-off"
  | "plus"
  | "check"
  | "x"
  | "logout"
  | "sparkle"
  | "shield"
  | "target"
  | "clock"
  | "robot"
  | "refresh"
  | "grid";

const paths: Record<IconName, React.ReactNode> = {
  home: <path d="M3 11.5 12 4l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z" />,
  play: (
    <>
      <rect x="2" y="7" width="20" height="11" rx="5.5" />
      <path d="M7 10.5v4M5 12.5h4" stroke={palette.inkDeep} strokeWidth="2" strokeLinecap="round" />
      <circle cx="16" cy="11" r="1.3" fill={palette.inkDeep} />
      <circle cx="18.5" cy="13.5" r="1.3" fill={palette.inkDeep} />
    </>
  ),
  trophy: <path d="M7 3h10v3h3v2a5 5 0 0 1-4.6 5 5 5 0 0 1-2.4 2.6V18h3v3H8v-3h3v-2.4A5 5 0 0 1 8.6 13 5 5 0 0 1 4 8V6h3zm0 5V8H6a3 3 0 0 0 1 2.2zm10 0v2.2A3 3 0 0 0 18 8z" />,
  bag: <path d="M6 7h12l1.5 14h-15zM9 7a3 3 0 0 1 6 0h-1.6a1.4 1.4 0 0 0-2.8 0z" />,
  user: (
    <>
      <circle cx="12" cy="8" r="4.2" />
      <path d="M3.5 21a8.5 7 0 0 1 17 0z" />
    </>
  ),
  users: (
    <>
      <circle cx="9" cy="8.5" r="3.6" />
      <circle cx="17" cy="9.5" r="2.8" />
      <path d="M2 20a7 6 0 0 1 14 0zM15.5 20a5 4.6 0 0 1 7-4.2V20z" />
    </>
  ),
  settings: <path d="M10.3 2h3.4l.5 2.6 2 .9 2.2-1.5 2.4 2.4-1.5 2.2.9 2 2.6.5v3.4l-2.6.5-.9 2 1.5 2.2-2.4 2.4-2.2-1.5-2 .9-.5 2.6h-3.4l-.5-2.6-2-.9-2.2 1.5-2.4-2.4 1.5-2.2-.9-2L2 13.7v-3.4l2.6-.5.9-2L4 5.6 6.4 3.2l2.2 1.5 2-.9zM12 8.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7z" />,
  sound: <path d="M4 9h4l5-4v14l-5-4H4zM16 8.5a5 5 0 0 1 0 7M18.5 6a8.5 8.5 0 0 1 0 12" strokeWidth="2" strokeLinecap="round" />,
  mute: <path d="M4 9h4l5-4v14l-5-4H4zM16.5 9.5l5 5M21.5 9.5l-5 5" strokeWidth="2" strokeLinecap="round" />,
  music: <path d="M9 18.5a2.5 2.5 0 1 1-2.5-2.5H9V5l11-2v13a2.5 2.5 0 1 1-2.5-2.5H20V7.4l-9 1.7v9.4z" />,
  lock: <path d="M6 10V8a6 6 0 0 1 12 0v2h1v11H5V10zm2.5 0h7V8a3.5 3.5 0 0 0-7 0z" />,
  edit: <path d="M4 17.25V20h2.75l8.1-8.1-2.75-2.75L4 17.25zm13.7-7.45a1 1 0 0 0 0-1.4l-1.8-1.8a1 1 0 0 0-1.4 0l-1.45 1.45 2.75 2.75z" />,
  back: <path d="M15 4 7 12l8 8" fill="none" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" />,
  share: (
    <>
      <circle cx="18" cy="5" r="3" />
      <circle cx="6" cy="12" r="3" />
      <circle cx="18" cy="19" r="3" />
      <path d="M8.6 10.6 15.4 6.5M8.6 13.4l6.8 4.1" strokeWidth="2" />
    </>
  ),
  link: <path d="M10 14a4.5 4.5 0 0 0 6.4 0l3-3a4.5 4.5 0 0 0-6.4-6.4l-1 1M14 10a4.5 4.5 0 0 0-6.4 0l-3 3a4.5 4.5 0 0 0 6.4 6.4l1-1" fill="none" strokeWidth="2.4" strokeLinecap="round" />,
  chat: <path fillRule="evenodd" d="M4 4.5h16a1.5 1.5 0 0 1 1.5 1.5v10a1.5 1.5 0 0 1-1.5 1.5H10l-5 4v-4H4A1.5 1.5 0 0 1 2.5 16V6A1.5 1.5 0 0 1 4 4.5zm3.5 5.5a1.3 1.3 0 1 0 0 2.6 1.3 1.3 0 0 0 0-2.6zm4.5 0a1.3 1.3 0 1 0 0 2.6 1.3 1.3 0 0 0 0-2.6zm4.5 0a1.3 1.3 0 1 0 0 2.6 1.3 1.3 0 0 0 0-2.6z" />,
  send: <path d="M2.5 11 21 3l-8 18-2.5-7.5zM10.5 13.5 21 3" strokeWidth="1.5" strokeLinejoin="round" />,
  search: <path d="M10.5 3a7.5 7.5 0 0 1 6 12l4.7 4.7-1.8 1.8-4.7-4.7A7.5 7.5 0 1 1 10.5 3zm0 2.6a4.9 4.9 0 1 0 0 9.8 4.9 4.9 0 0 0 0-9.8z" />,
  gift: <path d="M3 9h18v4H3zM4.5 13h15v8h-15zM11 9v12h2V9zM12 9C10 4 6 4.5 6.5 7S12 9 12 9zm0 0c2-5 6-4.5 5.5-2S12 9 12 9z" />,
  bolt: <path d="M13 2 4 14h6l-1 8 9-12h-6z" />,
  eye: (
    <>
      <path d="M1.5 12S5.5 5 12 5s10.5 7 10.5 7-4 7-10.5 7S1.5 12 1.5 12z" />
      <circle cx="12" cy="12" r="3.2" fill={palette.inkDeep} />
    </>
  ),
  "eye-off": <path d="M3 3l18 18M10.6 5.1A10 10 0 0 1 12 5c6.5 0 10.5 7 10.5 7a17 17 0 0 1-3.1 3.9M6.5 6.5C3.4 8.4 1.5 12 1.5 12s4 7 10.5 7a9.7 9.7 0 0 0 4.7-1.2" fill="none" strokeWidth="2.2" strokeLinecap="round" />,
  plus: <path d="M12 4v16M4 12h16" strokeWidth="3.2" strokeLinecap="round" />,
  check: <path d="M4 12.5 9.5 18 20 6" fill="none" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round" />,
  x: <path d="M5 5l14 14M19 5 5 19" strokeWidth="3.2" strokeLinecap="round" />,
  logout: <path d="M14 4h5v16h-5M10 8l-4 4 4 4M6 12h10" fill="none" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />,
  sparkle: <path d="M12 2l2.2 6.8L21 11l-6.8 2.2L12 20l-2.2-6.8L3 11l6.8-2.2z" />,
  shield: <path d="M12 2 20 5v6c0 5-3.4 9.3-8 11-4.6-1.7-8-6-8-11V5zm-1.2 13.2 5.6-5.6-1.6-1.6-4 4-1.8-1.8-1.6 1.6z" />,
  target: (
    <>
      <circle cx="12" cy="12" r="9.5" fill="none" strokeWidth="2.4" />
      <circle cx="12" cy="12" r="5.5" fill="none" strokeWidth="2.4" />
      <circle cx="12" cy="12" r="1.8" />
    </>
  ),
  clock: (
    <>
      <circle cx="12" cy="13" r="8.5" fill="none" strokeWidth="2.4" />
      <path d="M12 8.5V13l3 2M9.5 2h5" fill="none" strokeWidth="2.4" strokeLinecap="round" />
    </>
  ),
  robot: (
    <>
      <rect x="4" y="7" width="16" height="12" rx="4" />
      <path d="M12 3v4" strokeWidth="2" />
      <circle cx="12" cy="3" r="1.6" />
      <circle cx="9" cy="13" r="1.8" fill={palette.inkDeep} />
      <circle cx="15" cy="13" r="1.8" fill={palette.inkDeep} />
      <path d="M2 12v3M22 12v3" strokeWidth="2" strokeLinecap="round" />
    </>
  ),
  refresh: <path d="M20 12a8 8 0 1 1-2.4-5.7M20 4v5h-5" fill="none" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />,
  grid: <path d="M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM15 13h2v2h-2zM18 13h2v2h-2zM13 16h2v2h-2zM16 18h4v2h-4zM13 19h2v1h-2z" />,
};

export function Icon({ name, size = 22, className = "", ...rest }: { name: IconName; size?: number } & SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="currentColor" stroke="currentColor" strokeWidth={0} aria-hidden className={className} {...rest}>
      {paths[name]}
    </svg>
  );
}
