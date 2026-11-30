import { describe, expect, it, vi } from 'vitest';
import { StateMachine } from '../../src/core/index';

describe('StateMachine', () => {
  it('starts in idle', () => {
    expect(new StateMachine().state).toBe('idle');
  });

  it('set() switches state and reports the transition', () => {
    const onTransition = vi.fn();
    const machine = new StateMachine({ onTransition });
    machine.set('walk');
    expect(machine.state).toBe('walk');
    expect(onTransition).toHaveBeenCalledWith('idle', 'walk');
  });

  it('react auto-returns to idle after its duration (default defs)', () => {
    const machine = new StateMachine();
    machine.set('react');
    machine.update(599);
    expect(machine.state).toBe('react');
    machine.update(1);
    expect(machine.state).toBe('idle');
  });

  it('honours a custom react duration', () => {
    const machine = new StateMachine({
      defs: { react: { autoReturnMs: 200, returnTo: 'idle' } },
    });
    machine.set('react');
    machine.update(199);
    expect(machine.state).toBe('react');
    machine.update(1);
    expect(machine.state).toBe('idle');
  });

  it('re-setting the current state restarts its timer', () => {
    const machine = new StateMachine({
      defs: { react: { autoReturnMs: 500, returnTo: 'idle' } },
    });
    machine.set('react');
    machine.update(400);
    machine.set('react');
    machine.update(400);
    expect(machine.state).toBe('react');
    machine.update(100);
    expect(machine.state).toBe('idle');
  });

  it('tracks time in state and leaves non-timed states alone', () => {
    const machine = new StateMachine();
    machine.set('sleep');
    machine.update(60_000);
    expect(machine.state).toBe('sleep');
    expect(machine.elapsedMs).toBe(60_000);
  });
});
