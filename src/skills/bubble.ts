/**
 * Speech bubble (docs/DESIGN.md §9): what `PagePet.say(text)` shows.
 * The bubble lives inside the pet overlay's Shadow DOM, follows the
 * pet, and queues messages — at most {@link MAX_QUEUED} waiting behind
 * the one on screen; extras are dropped, never stacked forever.
 * Timing is driven by the runtime's frame loop (`update`), not by
 * timers, so pausing the loop pauses the bubble too.
 */

/** Default on-screen time per message, ms. */
export const DEFAULT_SAY_DURATION_MS = 2500;
/** How many messages may wait behind the one being shown. */
export const MAX_QUEUED = 2;

export interface BubbleMessage {
  text: string;
  durationMs: number;
}

export class SpeechBubble {
  private readonly el: HTMLDivElement;
  private current: BubbleMessage | null = null;
  private remainingMs = 0;
  private readonly queue: BubbleMessage[] = [];

  constructor(container: HTMLElement) {
    this.el = document.createElement('div');
    this.el.setAttribute('data-page-pet-bubble', '');
    // Positioned by update() each frame over the pet's head; the
    // overlay must never intercept the host page's clicks.
    this.el.style.cssText = [
      'position:absolute',
      'transform:translate(-50%,-100%)',
      'max-width:220px',
      'padding:6px 10px',
      'border-radius:12px',
      'background:#fff',
      'color:#222',
      'border:1px solid rgba(0,0,0,0.18)',
      'box-shadow:0 2px 8px rgba(0,0,0,0.18)',
      'font:13px/1.4 system-ui,sans-serif',
      'text-align:center',
      'white-space:normal',
      'overflow-wrap:anywhere',
      'pointer-events:none',
      'display:none',
    ].join(';');
    container.appendChild(this.el);
  }

  /** Whether a message is on screen right now. */
  get visible(): boolean {
    return this.current !== null;
  }

  /** Text of the message on screen, or null. */
  get currentText(): string | null {
    return this.current?.text ?? null;
  }

  /** Number of messages waiting behind the current one. */
  get queuedCount(): number {
    return this.queue.length;
  }

  /**
   * Show `text` for `durationMs` (default {@link DEFAULT_SAY_DURATION_MS}).
   * Returns false when the message was dropped because the queue is full.
   */
  say(text: string, durationMs: number = DEFAULT_SAY_DURATION_MS): boolean {
    const message: BubbleMessage = {
      text,
      durationMs: durationMs > 0 ? durationMs : DEFAULT_SAY_DURATION_MS,
    };
    if (!this.current) {
      this.show(message);
      return true;
    }
    if (this.queue.length >= MAX_QUEUED) return false;
    this.queue.push(message);
    return true;
  }

  /**
   * Advance the on-screen message's timer and place the bubble over
   * the pet. (x, headY) is the viewport position of the top-center of
   * the pet's frame; the bubble floats a few px above it.
   */
  update(dtMs: number, x: number, headY: number): void {
    if (this.current) {
      this.remainingMs -= dtMs;
      if (this.remainingMs <= 0) {
        const next = this.queue.shift();
        if (next) this.show(next);
        else {
          this.current = null;
          this.el.style.display = 'none';
        }
      }
    }
    if (this.current) {
      this.el.style.left = `${x}px`;
      this.el.style.top = `${headY - 8}px`;
    }
  }

  /** Hide the bubble, drop the queue and remove the element. */
  destroy(): void {
    this.current = null;
    this.queue.length = 0;
    this.el.remove();
  }

  private show(message: BubbleMessage): void {
    this.current = message;
    this.remainingMs = message.durationMs;
    this.el.textContent = message.text;
    this.el.style.display = 'block';
  }
}
