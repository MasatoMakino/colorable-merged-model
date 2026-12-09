export interface EdgesWasmExports {
  memory: WebAssembly.Memory;
  prepare(positionCount: number, indexCount: number, indexWidth: number): void;
  positionPtr(): number;
  indexPtr(): number;
  outputPtr(): number;
  compute(thresholdDot: number, precision: number): number;
}

/**
 * Runs one edge construction in the WASM instance. The output is
 * bit-identical to the position attribute of FastEdgesGeometry for the same
 * input, threshold, and precision.
 */
export function computeEdgesWasm(
  exports: EdgesWasmExports,
  position: Float32Array,
  index: Uint16Array | Uint32Array | null,
  thresholdDot: number,
  precision: number,
): Float32Array {
  const positionCount = (position.length / 3) | 0;
  const indexCount = index ? index.length : positionCount;
  exports.prepare(positionCount, indexCount, index ? index.BYTES_PER_ELEMENT : 0);
  // prepare() may grow the memory, which detaches the earlier views of the buffer.
  const buffer = exports.memory.buffer;
  new Float32Array(buffer, exports.positionPtr(), position.length).set(position);
  if (index instanceof Uint32Array) {
    new Uint32Array(buffer, exports.indexPtr(), index.length).set(index);
  } else if (index) {
    new Uint16Array(buffer, exports.indexPtr(), index.length).set(index);
  }
  const count = exports.compute(thresholdDot, precision);
  return new Float32Array(exports.memory.buffer, exports.outputPtr(), count).slice();
}
