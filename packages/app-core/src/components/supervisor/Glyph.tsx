/*! Lucide via Iconify, https://github.com/lucide-icons/lucide
ISC License

Copyright (c) 2026 Lucide Icons and Contributors

Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted, provided that the above
copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF
OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.

---

The following Lucide icons are derived from the Feather project:

airplay, alert-circle, alert-octagon, alert-triangle, aperture, arrow-down-circle, arrow-down-left, arrow-down-right, arrow-down, arrow-left-circle, arrow-left, arrow-right-circle, arrow-right, arrow-up-circle, arrow-up-left, arrow-up-right, arrow-up, at-sign, calendar, cast, check, chevron-down, chevron-left, chevron-right, chevron-up, chevrons-down, chevrons-left, chevrons-right, chevrons-up, circle, clipboard, clock, code, columns, command, compass, corner-down-left, corner-down-right, corner-left-down, corner-left-up, corner-right-down, corner-right-up, corner-up-left, corner-up-right, crosshair, database, divide-circle, divide-square, dollar-sign, download, external-link, feather, frown, hash, headphones, help-circle, info, italic, key, layout, life-buoy, link-2, link, loader, lock, log-in, log-out, maximize, meh, minimize, minimize-2, minus-circle, minus-square, minus, monitor, moon, more-horizontal, more-vertical, move, music, navigation-2, navigation, octagon, pause-circle, percent, plus-circle, plus-square, plus, power, radio, rss, search, server, share, shopping-bag, sidebar, smartphone, smile, square, table-2, tablet, target, terminal, trash-2, trash, triangle, tv, type, upload, x-circle, x-octagon, x-square, x, zoom-in, zoom-out

The MIT License (MIT) (for the icons listed above)

Copyright (c) 2013-present Cole Bemis

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
*/
const rolePaths = {
  paintbrush:
    'm14.622 17.897l-10.68-2.913M18.376 2.622a1 1 0 1 1 3.002 3.002L17.36 9.643a.5.5 0 0 0 0 .707l.944.944a2.41 2.41 0 0 1 0 3.408l-.944.944a.5.5 0 0 1-.707 0L8.354 7.348a.5.5 0 0 1 0-.707l.944-.944a2.41 2.41 0 0 1 3.408 0l.944.944a.5.5 0 0 0 .707 0zM9 8c-1.804 2.71-3.97 3.46-6.583 3.948a.507.507 0 0 0-.302.819l7.32 8.883a1 1 0 0 0 1.185.204C12.735 20.405 16 16.792 16 15',
  box: 'M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z M3.3 7l8.7 5l8.7-5M12 22V12',
  compass:
    'M2 12a10 10 0 1 0 20 0a10 10 0 1 0 -20 0Z M16.24 7.76l-1.804 5.411a2 2 0 0 1-1.265 1.265L7.76 16.24l1.804-5.411a2 2 0 0 1 1.265-1.265z',
  'volume-2':
    'M11 4.702a.705.705 0 0 0-1.203-.498L6.413 7.587A1.4 1.4 0 0 1 5.416 8H3a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2.416a1.4 1.4 0 0 1 .997.413l3.383 3.384A.705.705 0 0 0 11 19.298zM16 9a5 5 0 0 1 0 6m3.364 3.364a9 9 0 0 0 0-12.728',
  server:
    'M4 2h16q2 0 2 2v4q0 2 -2 2h-16q-2 0 -2 -2v-4q0 -2 2 -2Z M4 14h16q2 0 2 2v4q0 2 -2 2h-16q-2 0 -2 -2v-4q0 -2 2 -2Z M6 6h.01M6 18h.01',
  bot: 'M12 8V4H8 M6 8h12q2 0 2 2v8q0 2 -2 2h-12q-2 0 -2 -2v-8q0 -2 2 -2Z M2 14h2m16 0h2m-7-1v2m-6-2v2',
  search: 'm21 21l-4.34-4.34 M3 11a8 8 0 1 0 16 0a8 8 0 1 0 -16 0Z',
  'layout-template':
    'M4 3h16q1 0 1 1v5q0 1 -1 1h-16q-1 0 -1 -1v-5q0 -1 1 -1Z M4 14h7q1 0 1 1v5q0 1 -1 1h-7q-1 0 -1 -1v-5q0 -1 1 -1Z M17 14h3q1 0 1 1v5q0 1 -1 1h-3q-1 0 -1 -1v-5q0 -1 1 -1Z',
  'gamepad-2':
    'M6 11h4M8 9v4m7-1h.01M18 10h.01m-.69-5H6.68a4 4 0 0 0-3.978 3.59l-.017.152C2.604 9.416 2 14.456 2 16a3 3 0 0 0 3 3c1 0 1.5-.5 2-1l1.414-1.414A2 2 0 0 1 9.828 16h4.344a2 2 0 0 1 1.414.586L17 18c.5.5 1 1 2 1a3 3 0 0 0 3-3c0-1.545-.604-6.584-.685-7.258q-.01-.075-.017-.151A4 4 0 0 0 17.32 5',
  rocket:
    'M12 15v5s3.03-.55 4-2c1.08-1.62 0-5 0-5M4.5 16.5c-1.5 1.26-2 5-2 5s3.74-.5 5-2c.71-.84.7-2.13-.09-2.91a2.18 2.18 0 0 0-2.91-.09 M9 12a22 22 0 0 1 2-3.95A12.88 12.88 0 0 1 22 2c0 2.72-.78 7.5-6 11a22.4 22.4 0 0 1-4 2z M9 12H4s.55-3.03 2-4c1.62-1.08 5 .05 5 .05',
  bug: 'M12 20v-9m2-4a4 4 0 0 1 4 4v3a6 6 0 0 1-12 0v-3a4 4 0 0 1 4-4zm.12-3.12L16 2 M21 21a4 4 0 0 0-3.81-4M21 5a4 4 0 0 1-3.55 3.97M22 13h-4M3 21a4 4 0 0 1 3.81-4M3 5a4 4 0 0 0 3.55 3.97M6 13H2M8 2l1.88 1.88M9 7.13V6a3 3 0 1 1 6 0v1.13',
  cpu: 'M12 20v2m0-20v2m5 16v2m0-20v2M2 12h2m-2 5h2M2 7h2m16 5h2m-2 5h2M20 7h2M7 20v2M7 2v2 M6 4h12q2 0 2 2v12q0 2 -2 2h-12q-2 0 -2 -2v-12q0 -2 2 -2Z M9 8h6q1 0 1 1v6q0 1 -1 1h-6q-1 0 -1 -1v-6q0 -1 1 -1Z',
  'messages-square': 'M14 9a2 2 0 0 1-2 2H6l-4 4V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2Zm4 0h2a2 2 0 0 1 2 2v11l-4-4h-6a2 2 0 0 1-2-2v-1',
  'clipboard-check': 'M9 2h6a1 1 0 0 1 1 1v2a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1ZM16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2m1 10 2 2 4-4',
  'alert-triangle': 'M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0ZM12 9v4m0 4h.01',
  users:
    'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M16 3.128a4 4 0 0 1 0 7.744M22 21v-2a4 4 0 0 0-3-3.87 M5 7a4 4 0 1 0 8 0a4 4 0 1 0 -8 0Z',
  'trending-up': 'M16 7h6v6 M22 7l-8.5 8.5l-5-5L2 17',
  wrench:
    'M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.106-3.105c.32-.322.863-.22.983.218a6 6 0 0 1-8.259 7.057l-7.91 7.91a1 1 0 0 1-2.999-3l7.91-7.91a6 6 0 0 1 7.057-8.259c.438.12.54.662.219.984z',
  sparkles:
    'M11.017 2.814a1 1 0 0 1 1.966 0l1.051 5.558a2 2 0 0 0 1.594 1.594l5.558 1.051a1 1 0 0 1 0 1.966l-5.558 1.051a2 2 0 0 0-1.594 1.594l-1.051 5.558a1 1 0 0 1-1.966 0l-1.051-5.558a2 2 0 0 0-1.594-1.594l-5.558-1.051a1 1 0 0 1 0-1.966l5.558-1.051a2 2 0 0 0 1.594-1.594zM20 2v4m2-2h-4 M2 20a2 2 0 1 0 4 0a2 2 0 1 0 -4 0Z',
  'book-open':
    'M12 5v16m8.001-2A2 2 0 0 0 22 17V5a2 2 0 0 0-1.999-2L16 3.002A5 5 0 0 0 12 5a5 5 0 0 0-4-2H4a2 2 0 0 0-2 2v12a2 2 0 0 0 1.999 2H8a5 5 0 0 1 4 2a5 5 0 0 1 4-2z',
  network:
    'M17 16h4q1 0 1 1v4q0 1 -1 1h-4q-1 0 -1 -1v-4q0 -1 1 -1Z M3 16h4q1 0 1 1v4q0 1 -1 1h-4q-1 0 -1 -1v-4q0 -1 1 -1Z M10 2h4q1 0 1 1v4q0 1 -1 1h-4q-1 0 -1 -1v-4q0 -1 1 -1Z M5 16v-3a1 1 0 0 1 1-1h12a1 1 0 0 1 1 1v3m-7-4V8',
  globe: 'M2 12a10 10 0 1 0 20 0a10 10 0 1 0 -20 0Z M12 2a14.5 14.5 0 0 0 0 20a14.5 14.5 0 0 0 0-20M2 12h20',
  binary:
    'M16 14h0q2 0 2 2v2q0 2 -2 2h0q-2 0 -2 -2v-2q0 -2 2 -2Z M8 4h0q2 0 2 2v2q0 2 -2 2h0q-2 0 -2 -2v-2q0 -2 2 -2Z M6 20h4m4-10h4M6 14h2v6m6-16h2v6',
  gavel: 'm14 13l-8.381 8.38a1 1 0 0 1-3.001-3l8.384-8.381M16 16l6-6m-.5.5l-8-8M8 8l6-6M8.5 7.5l8 8',
  'shield-check':
    'M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z M9 12l2 2l4-4',
  'calendar-clock':
    'M16 2v3m1 10.5v1.7l1 .625m3-8.889V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h3.935M3 9h9.873M8 2v3 M12 17a5 5 0 1 0 10 0a5 5 0 1 0 -10 0Z',
  clapperboard:
    'm12.296 3.464l3.02 3.956M20.2 6L3 11l-.9-2.4c-.3-1.1.3-2.2 1.3-2.5l13.5-4c1.1-.3 2.2.3 2.5 1.3zM3 11h18v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zm3.18-5.724l3.1 3.899',
  palette:
    'M12 22a1 1 0 0 1 0-20a10 9 0 0 1 10 9a5 5 0 0 1-5 5h-2.25a1.75 1.75 0 0 0-1.4 2.8l.3.4a1.75 1.75 0 0 1-1.4 2.8z M13 6.5a0.5 0.5 0 1 0 1 0a0.5 0.5 0 1 0 -1 0Z M17 10.5a0.5 0.5 0 1 0 1 0a0.5 0.5 0 1 0 -1 0Z M6 12.5a0.5 0.5 0 1 0 1 0a0.5 0.5 0 1 0 -1 0Z M8 7.5a0.5 0.5 0 1 0 1 0a0.5 0.5 0 1 0 -1 0Z',
  joystick:
    'M21 17a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v2a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2zM6 15v-2m6 2V9 M9 6a3 3 0 1 0 6 0a3 3 0 1 0 -6 0Z',
} as const
export function roleGlyph(token?: string, fallback: keyof typeof rolePaths = 'bot') {
  return token && Object.hasOwn(rolePaths, token) ? (token as keyof typeof rolePaths) : fallback
}
export function rolePath(token?: string) {
  return rolePaths[roleGlyph(token)]
}
// Original 24px outline paths from the approved Supervisor baseline.
const paths = {
  ...rolePaths,
  home: 'M3 3h7v9H3zM14 3h7v5h-7zM3 16h7v5H3zM14 12h7v9h-7z',
  chat: 'M5 4h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H9l-6 3V6a2 2 0 0 1 2-2ZM7 9h10M7 13h6',
  inbox: 'M3 14l3-10h12l3 10v6H3zM3 14h5l2 3h4l2-3h5M9 9l2 2 4-4',
  layers: 'm2 7 10-5 10 5-10 5zM2 12l10 5 10-5M2 17l10 5 10-5',
  clock: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM12 7v5l4 2',
  radar: 'M12 3a9 9 0 1 0 9 9M12 7a5 5 0 1 0 5 5M12 12 20 4M13 12a1 1 0 1 1-2 0 1 1 0 0 1 2 0ZM19 7l1 1',
  memory: 'M6 3h13v18H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2ZM4 18q0-2 2-2h13M10 3v7l2.5-2 2.5 2V3',
  gear: 'M4 7h6m4 0h6M4 17h10m4 0h2M10 7a2 2 0 1 0 4 0 2 2 0 0 0-4 0m4 10a2 2 0 1 0 4 0 2 2 0 0 0-4 0',
  terminal: 'm5 6 6 6-6 6m8 0h6',
  mark: 'M3 18V6l9 9 9-9v12M3 18l5-5m13 5-5-5M9 6l3 3 3-3',
  refresh: 'M4 9A8 8 0 0 1 18 6l2 3m0-5v5h-5m5 6a8 8 0 0 1-14 3l-2-3m0 5v-5h5',
  pin: 'M8 4h8l-1 7 3 3H6l3-3ZM12 14v7',
  send: 'M2 10 22 3l-7 19-4-9zM11 13 22 3',
  gauge: 'M12 14l4-4 M3.34 19a10 10 0 1 1 17.32 0',
  wallet: 'M19 7V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-3 M21 10h-5a2 2 0 0 0 0 4h5z',
  'panel-right-dock': 'M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Z M15 4v16 M10 9l3 3-3 3',
  'pip-float': 'M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Z M13 11h4a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1h-4a1 1 0 0 1-1-1v-4a1 1 0 0 1 1-1Z',
  'width-cycle': 'M4 12h16 M8 8l-4 4 4 4 M16 8l4 4-4 4',
  sliders: 'M4 7h6 M14 7h6 M4 17h10 M18 17h2 M12 5a2 2 0 1 0 0 4a2 2 0 1 0 0-4Z M16 15a2 2 0 1 0 0 4a2 2 0 1 0 0-4Z',
  'cloud-sync': 'M6.5 19H18a4 4 0 0 0 .5-7.97A6 6 0 0 0 7 9.5a4.5 4.5 0 0 0-.5 9.5Z M9.5 14l2.5-2.5L14.5 14 M12 11.5V16',
  'cloud-off': 'M2 2l20 20 M5.78 5.78A6 6 0 0 0 5 9a4.5 4.5 0 0 0 .5 9H16 M21.4 15.8A4 4 0 0 0 18.5 11a6 6 0 0 0-8.1-4.8',
  'stage-hunk': 'M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Z M12 8v8 M8 12h8',
  'unstage-hunk': 'M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Z M8 12h8',
  'discard-hunk': 'M3 12a9 9 0 1 0 3-6.7L3 8 M3 3v5h5 M9.5 9.5l5 5 M14.5 9.5l-5 5',
  'comment-add': 'M21 14a2 2 0 0 1-2 2H8l-5 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z M12 7v6 M9 10h6',
  'git-branch': 'M6 3.5a2.5 2.5 0 1 0 0 5a2.5 2.5 0 1 0 0-5Z M6 15.5a2.5 2.5 0 1 0 0 5a2.5 2.5 0 1 0 0-5Z M18 5.5a2.5 2.5 0 1 0 0 5a2.5 2.5 0 1 0 0-5Z M6 8.5v7 M18 10.5c0 3.5-6 3-12 5',
  'git-fork': 'M6 3.5a2.5 2.5 0 1 0 0 5a2.5 2.5 0 1 0 0-5Z M18 3.5a2.5 2.5 0 1 0 0 5a2.5 2.5 0 1 0 0-5Z M12 15.5a2.5 2.5 0 1 0 0 5a2.5 2.5 0 1 0 0-5Z M6 8.5V10a3 3 0 0 0 3 3h6a3 3 0 0 0 3-3V8.5 M12 13v2.5',
  history: 'M3 12a9 9 0 1 0 3-6.7L3 8 M3 3v5h5 M12 7v5l3 2',
  'wifi-off': 'M2 2l20 20 M8.5 16.5a5 5 0 0 1 7 0 M5 13a10 10 0 0 1 5.2-2.7 M15.8 10.8A10 10 0 0 1 19 13 M2 9a15 15 0 0 1 4.2-2.8 M10.7 5.1A15 15 0 0 1 22 9 M12 19.2a0.8 0.8 0 1 0 0 1.6a0.8 0.8 0 1 0 0-1.6Z',
  'rotate-ccw': 'M3 12a9 9 0 1 0 3-6.7L3 8 M3 3v5h5',
  'panel-bottom-close': 'M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Z M3 15h18 M9 9l3 3 3-3',
  'panel-bottom-open': 'M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Z M3 15h18 M9 11l3-3 3 3',
  'square-stop': 'M8 6h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2Z',
  'chevron-down': 'm6 9 6 6 6-6',
  'chevron-right': 'm9 6 6 6-6 6',
  'chevron-left': 'm15 6-6 6 6 6',
  'arrow-right': 'M5 12h14 m-7-7 7 7-7 7',
  crosshair: 'M12 4a8 8 0 1 0 0 16a8 8 0 1 0 0-16Z M22 12h-4 M6 12H2 M12 6V2 M12 22v-4',
  'align-left': 'M4 6h16 M4 12h11 M4 18h14',
  'alert-circle': 'M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18Z M12 8v4 M12 16h.01',
  hand: 'M18 11V6a2 2 0 0 0-4 0 M14 10V4a2 2 0 0 0-4 0v6 M10 10.5V6a2 2 0 0 0-4 0v8a6 6 0 0 0 12 0v-3a2 2 0 0 0-2-2z',
  'zoom-in': 'M11 4a7 7 0 1 0 0 14a7 7 0 1 0 0-14Z m9 16-3.5-3.5 M11 8v6 M8 11h6',
  'zoom-out': 'M11 4a7 7 0 1 0 0 14a7 7 0 1 0 0-14Z m9 16-3.5-3.5 M8 11h6',
  maximize: 'M15 3h6v6 M9 21H3v-6 M21 3l-7 7 M3 21l7-7',
  'minimize-2': 'M4 14h6v6 M20 10h-6V4 M14 10l7-7 M3 21l7-7',
  copy: 'M11 9h9a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-9a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2Z M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1',
  close: 'm18 6-12 12 M6 6l12 12',
  link: 'M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71 M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71',
  'move-to-main': 'M13 4h6a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-6 M12 12 3 3 M3 9V3h6',
  'panel-left-close': 'M5 4v16 M20 12H9 M13 8l-4 4 4 4',
  'panel-left-open': 'M5 4v16 M9 12h11 M16 8l4 4-4 4',
  'panel-right-open': 'M19 4v16 M15 12H4 M8 8l-4 4 4 4',
  'panel-right-collapse': 'M19 4v16 M4 12h11 M11 8l4 4-4 4',
  'grip-vertical':
    'M9 5.2a0.8 0.8 0 1 0 0 1.6a0.8 0.8 0 1 0 0-1.6Z M15 5.2a0.8 0.8 0 1 0 0 1.6a0.8 0.8 0 1 0 0-1.6Z M9 11.2a0.8 0.8 0 1 0 0 1.6a0.8 0.8 0 1 0 0-1.6Z M15 11.2a0.8 0.8 0 1 0 0 1.6a0.8 0.8 0 1 0 0-1.6Z M9 17.2a0.8 0.8 0 1 0 0 1.6a0.8 0.8 0 1 0 0-1.6Z M15 17.2a0.8 0.8 0 1 0 0 1.6a0.8 0.8 0 1 0 0-1.6Z',
  'more-horizontal':
    'M5 11.2a0.8 0.8 0 1 0 0 1.6a0.8 0.8 0 1 0 0-1.6Z M12 11.2a0.8 0.8 0 1 0 0 1.6a0.8 0.8 0 1 0 0-1.6Z M19 11.2a0.8 0.8 0 1 0 0 1.6a0.8 0.8 0 1 0 0-1.6Z',
}
export type GlyphName = keyof typeof paths
export function glyphPath(name: GlyphName): string {
  return paths[name]
}
export function Glyph({ name, size = 18 }: { name: GlyphName; size?: number }) {
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={paths[name]} />
    </svg>
  )
}
