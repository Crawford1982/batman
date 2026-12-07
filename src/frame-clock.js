// Frame timing that survives stalls. Browsers throttle or suspend
// requestAnimationFrame for hidden tabs, minimised windows and long GC pauses;
// a single frame can then report seconds of elapsed time. Treat anything past
// STALL_CAP as a stall: physics, mission clocks and the FPS sampler all see the
// same capped interval, so the countdown cannot outrun the simulation.
export const STALL_CAP = 0.25;
export const PHYSICS_CAP = 0.05;

export function frameStep(frameSeconds) {
  const seconds = Math.max(0, frameSeconds || 0);
  const stalled = seconds > STALL_CAP;
  return {
    dt: Math.min(seconds, PHYSICS_CAP),
    wallDt: Math.min(seconds, STALL_CAP),
    stalled,
  };
}

// Averages frame rate over a window, discarding any window that contains a
// stall so a background tab never reads as a slow GPU.
export class FpsSampler {
  constructor(windowSeconds = 2) {
    this.window = windowSeconds;
    this.reset();
  }
  reset() {
    this.frames = 0;
    this.seconds = 0;
  }
  // Returns the measured FPS when a clean window completes, otherwise null.
  push(frameSeconds, stalled = false) {
    if (stalled) {
      this.reset();
      return null;
    }
    this.frames++;
    this.seconds += frameSeconds;
    if (this.seconds < this.window) return null;
    const fps = this.frames / this.seconds;
    this.reset();
    return fps;
  }
}

// Steps render resolution down under load and ratchets it back up when the
// device has headroom, so a transient dip is not a permanent blur.
export function nextPixelRatio(current, fps, { floor = 0.6, ceil = 1 } = {}) {
  if (fps < 28) return Math.max(floor, current * 0.85);
  if (fps > 55) return Math.min(ceil, current + 0.05);
  return current;
}

// Detect low-end hardware at startup so we start at the right quality tier
// instead of climbing down from high. Intel HD 4600, mobile GPUs, and
// low-memory devices get the lite profile immediately.
export function detectHardware() {
  const mem = navigator.deviceMemory ?? 4;
  const cores = navigator.hardwareConcurrency ?? 4;
  const ua = navigator.userAgent.toLowerCase();
  const isMobile = /android|iphone|ipad|ipod/i.test(ua);
  const isIntelHD = /intel.*hd.*4[0-9]{2}/i.test(ua) || mem <= 4;
  return {
    lite: mem <= 4 || cores <= 4 || isIntelHD,
    mobile: isMobile,
    mem,
    cores,
  };
}
