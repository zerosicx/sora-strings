import { Instrument, type PluckEvent } from '../core/instrument';
import { GestureEngine, type GestureEvent } from '../input/gestures';
import type { Fixture } from './synthetic';

export interface ReplayResult {
  plucks: PluckEvent[];
  events: GestureEvent[];
  instrument: Instrument;
}

/** Run a fixture through a fresh instrument + gesture engine (the same code path the webcam uses). */
export function replayFixture(fx: Fixture, aspect = 16 / 9): ReplayResult {
  const instrument = new Instrument(aspect);
  for (const [a, b] of fx.strings) instrument.addString(a, b, 0);
  const engine = new GestureEngine(instrument);
  const plucks: PluckEvent[] = [];
  const events: GestureEvent[] = [];
  for (const frame of fx.frames) {
    const out = engine.process(frame);
    plucks.push(...out.plucks);
    events.push(...out.events);
  }
  return { plucks, events, instrument };
}
