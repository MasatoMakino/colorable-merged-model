export interface FrameStats {
  frames: number;
  longestMs: number;
  /** Frames longer than two frames at 60 Hz. */
  framesOver33Ms: number;
  durationMs: number;
}

const GRAPH_FRAMES = 240;
const GRAPH_MAX_MS = 100;

/**
 * Shows the frame rate and a graph of the frame intervals, and records the
 * intervals between start() and stop(). A task that blocks the main thread
 * appears as one long interval.
 */
export class FrameMonitor {
  /** Called on each animation frame with the interval since the previous frame. */
  onFrame: ((intervalMs: number) => void) | undefined;
  private readonly label = document.createElement("div");
  private readonly graph = document.createElement("canvas");
  private readonly intervals: number[] = [];
  private last = performance.now();
  private recording: { from: number; intervals: number[] } | undefined;

  constructor() {
    const panel = document.createElement("div");
    panel.style.cssText =
      "position:fixed;left:0;top:0;padding:4px;background:rgba(0,0,0,0.7);color:#0f0;font:12px monospace";
    this.graph.width = GRAPH_FRAMES;
    this.graph.height = GRAPH_MAX_MS;
    panel.append(this.label, this.graph);
    document.body.appendChild(panel);
    requestAnimationFrame(this.tick);
  }

  start(): void {
    this.recording = { from: performance.now(), intervals: [] };
  }

  stop(): FrameStats {
    const now = performance.now();
    const recording = this.recording;
    this.recording = undefined;
    if (recording === undefined) throw new Error("FrameMonitor: stop() without start()");
    // The frame in progress counts as well: the last task may have blocked it.
    const intervals = [...recording.intervals, now - Math.max(this.last, recording.from)];
    return {
      frames: intervals.length,
      longestMs: Math.max(...intervals),
      framesOver33Ms: intervals.filter((interval) => interval > 1000 / 30).length,
      durationMs: now - recording.from,
    };
  }

  private readonly tick = (now: number) => {
    const interval = now - this.last;
    if (this.recording) {
      // Time before start() belongs to the caller, not to the recorded work.
      this.recording.intervals.push(now - Math.max(this.last, this.recording.from));
    }
    this.last = now;
    this.intervals.push(interval);
    if (this.intervals.length > GRAPH_FRAMES) this.intervals.shift();
    this.onFrame?.(interval);
    this.draw();
    requestAnimationFrame(this.tick);
  };

  private draw() {
    const recent = this.intervals.slice(-30);
    const fps = (1000 * recent.length) / recent.reduce((sum, interval) => sum + interval, 0);
    const longest = Math.max(...this.intervals);
    this.label.textContent = `${fps.toFixed(0)} FPS, longest frame of last ${this.intervals.length}: ${longest.toFixed(0)} ms`;

    const context = this.graph.getContext("2d");
    if (context == null) return;
    const { width, height } = this.graph;
    context.clearRect(0, 0, width, height);
    this.intervals.forEach((interval, i) => {
      const barHeight = Math.min(interval, GRAPH_MAX_MS);
      context.fillStyle = interval > 1000 / 30 ? "#f44" : "#0f0";
      context.fillRect(i, height - barHeight, 1, barHeight);
    });
    context.fillStyle = "#888";
    for (const ms of [1000 / 60, 1000 / 30]) {
      context.fillRect(0, height - ms, width, 1);
    }
  }
}

export const formatFrameStats = (stats: FrameStats) =>
  `${stats.frames} frames in ${stats.durationMs.toFixed(0)} ms, longest frame ${stats.longestMs.toFixed(1)} ms, frames over 33 ms: ${stats.framesOver33Ms}`;
