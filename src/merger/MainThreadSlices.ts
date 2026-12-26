/** Leaves the rest of a 60 Hz frame to rendering. */
const SLICE_MS = 8;

/** Splits work on the main thread into short tasks, so that frames can render between them. */
export class MainThreadSlices {
  // A message task, unlike a nested setTimeout, is not clamped to 4 ms.
  private readonly channel = new MessageChannel();
  private sliceStart = performance.now();

  get isSliceOver(): boolean {
    return performance.now() - this.sliceStart >= SLICE_MS;
  }

  async nextSlice(): Promise<void> {
    await new Promise<void>((resolve) => {
      this.channel.port1.onmessage = () => resolve();
      this.channel.port2.postMessage(null);
    });
    this.sliceStart = performance.now();
  }

  close(): void {
    this.channel.port1.close();
  }
}

/**
 * Runs a generator in short tasks, after the calling task. The generator
 * yields where it can pause. `checkpoint` runs at the start of each task, and
 * stops the run when it throws.
 */
export async function runInSlices<T>(
  steps: Generator<void, T>,
  checkpoint?: () => void,
): Promise<T> {
  const slices = new MainThreadSlices();
  const nextTask = async () => {
    await slices.nextSlice();
    checkpoint?.();
  };
  try {
    await nextTask();
    let step = steps.next();
    while (!step.done) {
      if (slices.isSliceOver) await nextTask();
      step = steps.next();
    }
    return step.value;
  } finally {
    slices.close();
  }
}
