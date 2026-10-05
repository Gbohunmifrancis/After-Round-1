// Inline SVG icons, copied from frontend/src/components/Icon.tsx (same 24×24 paths).
const P = {
  settings:
    '<path d="M10.3 2h3.4l.5 2.6 2 .9 2.2-1.5 2.4 2.4-1.5 2.2.9 2 2.6.5v3.4l-2.6.5-.9 2 1.5 2.2-2.4 2.4-2.2-1.5-2 .9-.5 2.6h-3.4l-.5-2.6-2-.9-2.2 1.5-2.4-2.4 1.5-2.2-.9-2L2 13.7v-3.4l2.6-.5.9-2L4 5.6 6.4 3.2l2.2 1.5 2-.9zM12 8.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7z"/>',
  sound: '<path d="M4 9h4l5-4v14l-5-4H4zM16 8.5a5 5 0 0 1 0 7M18.5 6a8.5 8.5 0 0 1 0 12" stroke-width="2" stroke-linecap="round"/>',
  mute: '<path d="M4 9h4l5-4v14l-5-4H4zM16.5 9.5l5 5M21.5 9.5l-5 5" stroke-width="2" stroke-linecap="round"/>',
  music: '<path d="M9 18.5a2.5 2.5 0 1 1-2.5-2.5H9V5l11-2v13a2.5 2.5 0 1 1-2.5-2.5H20V7.4l-9 1.7v9.4z"/>',
  x: '<path d="M5 5l14 14M19 5 5 19" stroke-width="3.2" stroke-linecap="round"/>',
  refresh: '<path d="M20 12a8 8 0 1 1-2.4-5.7M20 4v5h-5" fill="none" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>',
  users: '<circle cx="9" cy="8.5" r="3.6"/><circle cx="17" cy="9.5" r="2.8"/><path d="M2 20a7 6 0 0 1 14 0zM15.5 20a5 4.6 0 0 1 7-4.2V20z"/>',
  grid: '<path d="M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM15 13h2v2h-2zM18 13h2v2h-2zM13 16h2v2h-2zM16 18h4v2h-4zM13 19h2v1h-2z"/>',
  play: '<rect x="2" y="7" width="20" height="11" rx="5.5"/><path d="M7 10.5v4M5 12.5h4" stroke="#0a0e22" stroke-width="2" stroke-linecap="round"/><circle cx="16" cy="11" r="1.3" fill="#0a0e22"/><circle cx="18.5" cy="13.5" r="1.3" fill="#0a0e22"/>',
  eye: '<path d="M1.5 12S5.5 5 12 5s10.5 7 10.5 7-4 7-10.5 7S1.5 12 1.5 12z"/><circle cx="12" cy="12" r="3.2" fill="#0a0e22"/>',
  sparkle: '<path d="M12 2l2.2 6.8L21 11l-6.8 2.2L12 20l-2.2-6.8L3 11l6.8-2.2z"/>',
  shield: '<path d="M12 2 20 5v6c0 5-3.4 9.3-8 11-4.6-1.7-8-6-8-11V5zm-1.2 13.2 5.6-5.6-1.6-1.6-4 4-1.8-1.8-1.6 1.6z"/>',
  bolt: '<path d="M13 2 4 14h6l-1 8 9-12h-6z"/>',
  target: '<circle cx="12" cy="12" r="9.5" fill="none" stroke-width="2.4"/><circle cx="12" cy="12" r="5.5" fill="none" stroke-width="2.4"/><circle cx="12" cy="12" r="1.8"/>',
  robot: '<rect x="4" y="7" width="16" height="12" rx="4"/><path d="M12 3v4" stroke-width="2"/><circle cx="12" cy="3" r="1.6"/><circle cx="9" cy="13" r="1.8" fill="#0a0e22"/><circle cx="15" cy="13" r="1.8" fill="#0a0e22"/><path d="M2 12v3M22 12v3" stroke-width="2" stroke-linecap="round"/>',
  check: '<path d="M4 12.5 9.5 18 20 6" fill="none" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"/>',
  clock: '<circle cx="12" cy="13" r="8.5" fill="none" stroke-width="2.4"/><path d="M12 8.5V13l3 2M9.5 2h5" fill="none" stroke-width="2.4" stroke-linecap="round"/>',
  home: '<path d="M3 11.5 12 4l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
};

/** SVG markup for an icon (decorative: aria-hidden). */
export function icon(name, size = 22, cls = "") {
  return `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="currentColor" stroke="currentColor" stroke-width="0" aria-hidden="true" focusable="false" class="${cls}">${P[name] || ""}</svg>`;
}
