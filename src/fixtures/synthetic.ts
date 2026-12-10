// Deterministic synthetic hand traces. These exercise the gesture pipeline WITHOUT a camera.
// They are not evidence that real hand tracking works - see README "Verification status".
import type { HandFrame, RawHand } from '../input/gestures';
import type { Vec2 } from '../core/geometry';

export const PALM = 0.14; // image-height units, wrist -> middle MCP

/** Build a 21-landmark hand. `pinch` puts thumb+index together at `at`; otherwise index tip is at `at`. */
export function synthHand(at: Vec2, pinch: boolean, handedness = 'Right', palm = PALM): RawHand {
  const lm = Array.from({ length: 21 }, () => ({ x: at.x, y: at.y + palm, z: 0 }));
  const wrist = { x: at.x, y: at.y + palm * 1.6, z: 0 };
  const mcp = { x: at.x, y: wrist.y - palm, z: 0 };
  let thumb: Vec2;
  let index: Vec2;
  if (pinch) {
    const g = palm * 0.08;
    thumb = { x: at.x - g / 2, y: at.y };
    index = { x: at.x + g / 2, y: at.y };
  } else {
    index = { ...at };
    thumb = { x: at.x - palm * 0.55, y: at.y + palm * 0.55 };
  }
  lm[0] = wrist;
  lm[9] = mcp;
  lm[4] = { ...thumb, z: 0 };
  lm[8] = { ...index, z: 0 };
  return { landmarks: lm, handedness, score: 0.95 };
}

const FRAME_MS = 33;

export interface Fixture {
  name: string;
  description: string;
  /** Strings that exist before the trace starts (image space). */
  strings: [Vec2, Vec2][];
  frames: HandFrame[];
  expect: { commits: number; plucks: number; pluckOrder?: number[]; editMoved?: boolean };
}

function frames(n: number, t0: number, fn: (i: number, k: number) => RawHand[]): HandFrame[] {
  return Array.from({ length: n }, (_, i) => ({ t: t0 + i * FRAME_MS, hands: fn(i, n > 1 ? i / (n - 1) : 1) }));
}

const L = (y = 0.5): Vec2 => ({ x: 0.3, y });
const R = (y = 0.5): Vec2 => ({ x: 0.7, y });

export function draftCommit(): Fixture {
  const t0 = 1000;
  const f = [
    ...frames(4, t0, () => [synthHand(L(0.45), false, 'Left'), synthHand(R(0.45), false)]),
    ...frames(10, t0 + 4 * FRAME_MS, (_, k) => [
      synthHand({ x: 0.3 - 0.1 * k, y: 0.45 }, true, 'Left'),
      synthHand({ x: 0.7 + 0.1 * k, y: 0.45 + 0.1 * k }, true),
    ]),
    ...frames(5, t0 + 14 * FRAME_MS, () => [synthHand({ x: 0.2, y: 0.45 }, false, 'Left'), synthHand({ x: 0.8, y: 0.55 }, false)]),
  ];
  return { name: 'draft-commit', description: 'Two hands pinch, stretch apart, release: exactly one string.', strings: [], frames: f, expect: { commits: 1, plucks: 0 } };
}

export function draftLostHand(): Fixture {
  const t0 = 1000;
  const f = [
    ...frames(8, t0, (_, k) => [synthHand({ x: 0.3 - 0.05 * k, y: 0.5 }, true, 'Left'), synthHand({ x: 0.7, y: 0.5 }, true)]),
    // Right hand vanishes mid-draft (tracking loss), left keeps pinching.
    ...frames(6, t0 + 8 * FRAME_MS, () => [synthHand({ x: 0.25, y: 0.5 }, true, 'Left')]),
    // Right hand reappears open, then both open.
    ...frames(6, t0 + 14 * FRAME_MS, () => [synthHand({ x: 0.25, y: 0.5 }, false, 'Left'), synthHand({ x: 0.72, y: 0.5 }, false)]),
  ];
  return { name: 'draft-lost-hand', description: 'A hand is lost mid-draft: never commits a ghost string.', strings: [], frames: f, expect: { commits: 0, plucks: 0 } };
}

export function reacquireNoPhantom(): Fixture {
  const t0 = 1000;
  const f = [
    ...frames(4, t0, () => [synthHand({ x: 0.35, y: 0.5 }, false)]),
    // 400 ms with no hands, then the hand reappears on the far side of the string.
    ...frames(4, t0 + 4 * FRAME_MS + 400, () => [synthHand({ x: 0.65, y: 0.5 }, false)]),
  ];
  return { name: 'reacquire-no-phantom', description: 'Hand lost on one side, reacquired on the other: no phantom note.', strings: [[{ x: 0.5, y: 0.2 }, { x: 0.5, y: 0.8 }]], frames: f, expect: { commits: 0, plucks: 0 } };
}

export function fastLeap(): Fixture {
  const t0 = 1000;
  const f = [
    ...frames(3, t0, () => [synthHand({ x: 0.3, y: 0.5 }, false)]),
    { t: t0 + 3 * FRAME_MS, hands: [synthHand({ x: 0.7, y: 0.52 }, false)] },
    ...frames(3, t0 + 4 * FRAME_MS, () => [synthHand({ x: 0.7, y: 0.52 }, false)]),
  ];
  return { name: 'fast-leap', description: 'One-frame leap across a string is still caught (swept test).', strings: [[{ x: 0.5, y: 0.2 }, { x: 0.5, y: 0.8 }]], frames: f, expect: { commits: 0, plucks: 1 } };
}

export function sameSideJitter(): Fixture {
  const t0 = 1000;
  // Trembles 1-9 px beside the string without ever crossing it.
  const f = frames(40, t0, (i) => [synthHand({ x: 0.493 + (i % 2 ? 0.004 : -0.004), y: 0.5 }, false)]);
  return { name: 'same-side-jitter', description: 'Fingertip trembling right next to the string (same side): no notes.', strings: [[{ x: 0.5, y: 0.2 }, { x: 0.5, y: 0.8 }]], frames: f, expect: { commits: 0, plucks: 0 } };
}

export function orderedStrum(): Fixture {
  const t0 = 1000;
  const f = [
    ...frames(3, t0, () => [synthHand({ x: 0.3, y: 0.5 }, false)]),
    { t: t0 + 3 * FRAME_MS, hands: [synthHand({ x: 0.7, y: 0.5 }, false)] },
    ...frames(2, t0 + 4 * FRAME_MS, () => [synthHand({ x: 0.7, y: 0.5 }, false)]),
  ];
  return {
    name: 'ordered-strum',
    description: 'One frame-to-frame sweep crosses three strings: three notes in crossing order.',
    strings: [
      [{ x: 0.6, y: 0.2 }, { x: 0.6, y: 0.8 }],
      [{ x: 0.4, y: 0.25 }, { x: 0.4, y: 0.75 }],
      [{ x: 0.5, y: 0.3 }, { x: 0.5, y: 0.7 }],
    ],
    frames: f,
    // string ids are assigned 1,2,3 in the order above; crossing order is x=0.4 (2), 0.5 (3), 0.6 (1)
    expect: { commits: 0, plucks: 3, pluckOrder: [2, 3, 1] },
  };
}

export function simultaneousHits(): Fixture {
  const t0 = 1000;
  const f = [
    ...frames(3, t0, () => [synthHand({ x: 0.35, y: 0.35 }, false), synthHand({ x: 0.35, y: 0.7 }, false, 'Left')]),
    ...frames(3, t0 + 3 * FRAME_MS, () => [synthHand({ x: 0.65, y: 0.35 }, false), synthHand({ x: 0.65, y: 0.7 }, false, 'Left')]),
  ];
  return {
    name: 'simultaneous-hits',
    description: 'Two fingertips cross two different strings in the same frame.',
    strings: [
      [{ x: 0.5, y: 0.2 }, { x: 0.5, y: 0.45 }],
      [{ x: 0.5, y: 0.6 }, { x: 0.5, y: 0.85 }],
    ],
    frames: f,
    expect: { commits: 0, plucks: 2 },
  };
}

export function endpointEdit(): Fixture {
  const t0 = 1000;
  const end = { x: 0.7, y: 0.3 };
  const f = [
    ...frames(3, t0, () => [synthHand({ x: 0.72, y: 0.32 }, false)]),
    // Pinch on the endpoint, hold briefly, then drag it.
    ...frames(4, t0 + 3 * FRAME_MS, () => [synthHand(end, true)]),
    ...frames(10, t0 + 7 * FRAME_MS, (_, k) => [synthHand({ x: end.x + 0.15 * k, y: end.y - 0.1 * k }, true)]),
    ...frames(4, t0 + 17 * FRAME_MS, () => [synthHand({ x: 0.85, y: 0.2 }, false)]),
  ];
  return {
    name: 'endpoint-edit',
    description: 'One-hand pinch on an endpoint drags it; the other end and other strings stay put.',
    strings: [
      [{ x: 0.3, y: 0.3 }, end],
      [{ x: 0.2, y: 0.8 }, { x: 0.8, y: 0.8 }],
    ],
    frames: f,
    expect: { commits: 0, plucks: 0, editMoved: true },
  };
}

export function zeroLengthDraft(): Fixture {
  const t0 = 1000;
  const f = [
    // Hands pinched far enough to start, then pushed together before releasing.
    ...frames(8, t0, (_, k) => [synthHand({ x: 0.4 + 0.095 * k, y: 0.5 }, true, 'Left'), synthHand({ x: 0.6 - 0.095 * k, y: 0.5 }, true)]),
    ...frames(4, t0 + 8 * FRAME_MS, () => [synthHand({ x: 0.495, y: 0.5 }, true, 'Left'), synthHand({ x: 0.505, y: 0.5 }, true)]),
    ...frames(4, t0 + 12 * FRAME_MS, () => [synthHand({ x: 0.495, y: 0.5 }, false, 'Left'), synthHand({ x: 0.505, y: 0.5 }, false)]),
  ];
  return { name: 'zero-length-draft', description: 'A draft collapsed to (almost) zero length is cancelled.', strings: [], frames: f, expect: { commits: 0, plucks: 0 } };
}

export const ALL_FIXTURES = [draftCommit, draftLostHand, reacquireNoPhantom, fastLeap, sameSideJitter, orderedStrum, simultaneousHits, endpointEdit, zeroLengthDraft];
