import {
  Box3,
  type BufferGeometry,
  DataTexture,
  Float32BufferAttribute,
  FloatType,
  InstancedBufferGeometry,
  InterleavedBuffer,
  InterleavedBufferAttribute,
  type Matrix4,
  RedFormat,
  RGBAFormat,
  Sphere,
  Vector3,
} from "three";
import { ColorableMergedView } from "../ColorableMergedView.js";
import { MainThreadSlices } from "../merger/MainThreadSlices.js";

/**
 * Segments per instance. With one instance per segment, the cost per instance
 * dominates the frame time of a GPU for hundreds of thousands of segments.
 */
export const CHUNK_SEGMENTS = 256;
/** Even, so that both end points of a segment are in one row. */
export const SEGMENT_TEXTURE_WIDTH = 2048;
export const CHUNK_TEXTURE_WIDTH = 256;

const CHUNK_POINTS = CHUNK_SEGMENTS * 2;
/** The share of the viewport that a line can reach into from outside. */
const VIEWPORT_MARGIN = 0.02;

function createTexture(
  texels: Float32Array<ArrayBuffer>,
  width: number,
  format: typeof RGBAFormat | typeof RedFormat,
): DataTexture {
  const channels = format === RGBAFormat ? 4 : 1;
  const texture = new DataTexture(
    texels,
    width,
    texels.length / channels / width,
    format,
    FloatType,
  );
  texture.needsUpdate = true;
  return texture;
}

interface SegmentData {
  pointCount: number;
  /** The end points: position, and MODEL_INDEX. */
  texels: Float32Array<ArrayBuffer>;
  /** The minimum and the maximum of the positions of each chunk. */
  chunkBounds: Float32Array;
}

function allocateSegments(edges: readonly BufferGeometry[]): SegmentData {
  let pointCount = 0;
  for (const source of edges) pointCount += source.getAttribute("position").count;
  const rows = Math.max(1, Math.ceil(pointCount / SEGMENT_TEXTURE_WIDTH));
  const texels = new Float32Array(rows * SEGMENT_TEXTURE_WIDTH * 4);
  texels.fill(-1, pointCount * 4);
  return {
    pointCount,
    texels,
    chunkBounds: new Float32Array(Math.ceil(pointCount / CHUNK_POINTS) * 6),
  };
}

/** Yields after at most one chunk, so that the caller can pause. */
function* writeSegments(
  edges: readonly BufferGeometry[],
  { texels, chunkBounds }: SegmentData,
): Generator<void> {
  let point = 0;
  for (const source of edges) {
    const position = source.getAttribute("position").array;
    const modelIndex = source.getAttribute(ColorableMergedView.MODEL_INDEX).array;
    const count = modelIndex.length;
    let read = 0;
    while (read < count) {
      const pointInChunk = point % CHUNK_POINTS;
      const end = Math.min(count, read + CHUNK_POINTS - pointInChunk);
      const b = ((point - pointInChunk) / CHUNK_POINTS) * 6;
      const isNewChunk = pointInChunk === 0;
      let minX = isNewChunk ? Infinity : chunkBounds[b];
      let minY = isNewChunk ? Infinity : chunkBounds[b + 1];
      let minZ = isNewChunk ? Infinity : chunkBounds[b + 2];
      let maxX = isNewChunk ? -Infinity : chunkBounds[b + 3];
      let maxY = isNewChunk ? -Infinity : chunkBounds[b + 4];
      let maxZ = isNewChunk ? -Infinity : chunkBounds[b + 5];
      for (; read < end; read++, point++) {
        const x = position[read * 3];
        const y = position[read * 3 + 1];
        const z = position[read * 3 + 2];
        texels[point * 4] = x;
        texels[point * 4 + 1] = y;
        texels[point * 4 + 2] = z;
        texels[point * 4 + 3] = modelIndex[read];
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (z < minZ) minZ = z;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
        if (z > maxZ) maxZ = z;
      }
      chunkBounds[b] = minX;
      chunkBounds[b + 1] = minY;
      chunkBounds[b + 2] = minZ;
      chunkBounds[b + 3] = maxX;
      chunkBounds[b + 4] = maxY;
      chunkBounds[b + 5] = maxZ;
      yield;
    }
  }
}

/**
 * Edge segments in a texture, drawn by the instances of a template of
 * {@link CHUNK_SEGMENTS} quads. Each end point is one texel: the position, and
 * MODEL_INDEX in the alpha channel. The alpha of a texel without a segment is -1.
 */
export class SegmentTextureGeometry extends InstancedBufferGeometry {
  readonly segmentTexture: DataTexture;
  /** The index of the chunk that each instance draws. */
  readonly chunkTexture: DataTexture;
  /** The end points as a plain attribute that shares the texels, for raycasting. */
  readonly points: InterleavedBufferAttribute;

  private readonly chunkBounds: Float32Array;
  private readonly chunkCount: number;

  private constructor({ pointCount, texels, chunkBounds }: SegmentData) {
    super();
    this.chunkBounds = chunkBounds;
    this.chunkCount = chunkBounds.length / 6;
    this.segmentTexture = createTexture(texels, SEGMENT_TEXTURE_WIDTH, RGBAFormat);
    this.points = new InterleavedBufferAttribute(
      new InterleavedBuffer(texels.subarray(0, pointCount * 4), 4),
      3,
      0,
    );

    const chunkRows = Math.max(1, Math.ceil(this.chunkCount / CHUNK_TEXTURE_WIDTH));
    const chunks = Float32Array.from({ length: chunkRows * CHUNK_TEXTURE_WIDTH }, (_, i) => i);
    this.chunkTexture = createTexture(chunks, CHUNK_TEXTURE_WIDTH, RedFormat);

    const index: number[] = [];
    for (let i = 0; i < CHUNK_SEGMENTS * 4; i += 4) {
      index.push(i, i + 2, i + 1, i + 2, i + 3, i + 1);
    }
    this.setIndex(index);
    // The shader does not read it, but the node builder warns about a geometry without a position.
    this.setAttribute(
      "position",
      new Float32BufferAttribute(new Float32Array(CHUNK_SEGMENTS * 4 * 3), 3),
    );
    this.instanceCount = this.chunkCount;
    this.computeBoundingBox();
    this.computeBoundingSphere();
  }

  /**
   * @param edges Each has a position attribute of a Float32Array with two points per segment, and MODEL_INDEX.
   */
  static merge(edges: readonly BufferGeometry[]): SegmentTextureGeometry {
    const data = allocateSegments(edges);
    const writer = writeSegments(edges, data);
    while (!writer.next().done);
    return new SegmentTextureGeometry(data);
  }

  /** {@link merge} in short tasks, after the calling task. */
  static async mergeInSlices(edges: readonly BufferGeometry[]): Promise<SegmentTextureGeometry> {
    const slices = new MainThreadSlices();
    try {
      await slices.nextSlice();
      const data = allocateSegments(edges);
      const writer = writeSegments(edges, data);
      while (!writer.next().done) {
        if (slices.isSliceOver) await slices.nextSlice();
      }
      return new SegmentTextureGeometry(data);
    } finally {
      slices.close();
    }
  }

  override computeBoundingBox(): void {
    const box = (this.boundingBox ??= new Box3()).makeEmpty();
    const corner = new Vector3();
    for (let i = 0; i < this.chunkBounds.length; i += 3) {
      box.expandByPoint(corner.fromArray(this.chunkBounds, i));
    }
  }

  /**
   * The center is the center of the bounding box, as in BufferGeometry. The
   * sphere encloses the boxes of the chunks, so its radius can exceed the
   * radius that BufferGeometry gives.
   */
  override computeBoundingSphere(): void {
    if (this.boundingBox === null) this.computeBoundingBox();
    const center = (this.boundingBox as Box3).getCenter(new Vector3());
    this.boundingSphere = new Sphere(center, 0);
    this.moveBoundingSphere(center);
  }

  /** Moves the center of the bounding sphere, and sets the radius that encloses the chunks. */
  moveBoundingSphere(center: Vector3): void {
    if (this.boundingSphere === null) this.computeBoundingSphere();
    const { chunkBounds } = this;
    let radiusSq = 0;
    for (let i = 0; i < chunkBounds.length; i += 6) {
      let distanceSq = 0;
      for (let axis = 0; axis < 3; axis++) {
        const c = center.getComponent(axis);
        const farthest = Math.max(c - chunkBounds[i + axis], chunkBounds[i + 3 + axis] - c);
        distanceSq += farthest * farthest;
      }
      radiusSq = Math.max(radiusSq, distanceSq);
    }
    (this.boundingSphere as Sphere).set(center, Math.sqrt(radiusSq));
  }

  /**
   * Draws only the chunks whose box is in the viewport. The chunks keep their order.
   *
   * It tests the 4 sides of the frustum: the planes of the depth range differ
   * between the renderers, and the sides also reject what is behind a perspective camera.
   */
  selectChunksInViewport(localToClip: Matrix4): void {
    const m = localToClip.elements;
    const { chunkBounds } = this;
    // The plane `scale * w + sign * row >= 0`, for the rows x and y.
    const planes = [0, 1].flatMap((row) =>
      [1, -1].map((sign) =>
        [0, 4, 8, 12].map(
          (column) => (1 + VIEWPORT_MARGIN) * m[column + 3] + sign * m[column + row],
        ),
      ),
    );
    this.selectChunks((chunk) => {
      const min = chunk * 6;
      return planes.every(
        ([x, y, z, w]) =>
          x * chunkBounds[x > 0 ? min + 3 : min] +
            y * chunkBounds[y > 0 ? min + 4 : min + 1] +
            z * chunkBounds[z > 0 ? min + 5 : min + 2] +
            w >=
          0,
      );
    });
  }

  selectAllChunks(): void {
    this.selectChunks(() => true);
  }

  private selectChunks(isSelected: (chunk: number) => boolean): void {
    const chunks = this.chunkTexture.image.data as Float32Array;
    let count = 0;
    let isChanged = false;
    for (let chunk = 0; chunk < this.chunkCount; chunk++) {
      if (!isSelected(chunk)) continue;
      if (chunks[count] !== chunk) {
        chunks[count] = chunk;
        isChanged = true;
      }
      count++;
    }
    this.instanceCount = count;
    if (isChanged) this.chunkTexture.needsUpdate = true;
  }

  override dispose(): void {
    super.dispose();
    this.segmentTexture.dispose();
    this.chunkTexture.dispose();
  }
}
