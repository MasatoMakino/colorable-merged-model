import { Group } from "three";
import {
  ColorableMergedBody,
  type ColorableMergedBodyParam,
  ColorableMergedEdge,
  type ColorableMergedEdgeClass,
  type ColorableMergedEdgeParam,
  type IColorableMergedEdge,
} from "./index.js";

/**
 * 色変更アニメーションのパラメータ。
 * 変更後の色と、その色に変化するまでの時間とイージング関数を指定する。
 */
export interface ChangeColorParam {
  bodyColor?: [number, number, number, number];
  edgeColor?: [number, number, number, number];
  id: number;
  type?: string;
  easing?: (t: number) => number;
  duration?: number;
  now?: number;
}

/**
 * Waits for every merge, so the caller can act on the view after a rejection.
 */
async function settleAll(merges: (Promise<void> | undefined)[]): Promise<void> {
  const results = await Promise.allSettled(
    merges.filter((merge): merge is Promise<void> => merge != null),
  );
  for (const result of results) {
    if (result.status === "rejected") throw result.reason;
  }
}

/**
 * 色変更が可能なモデル。
 *
 * 半透明なモデルと、エッジの組み合わせで構成される。
 * それぞれに対して、色変更アニメーションができる。
 */
export class ColorableMergedView<
  Edge extends IColorableMergedEdge = ColorableMergedEdge,
> extends Group {
  static readonly MODEL_INDEX = "MODEL_INDEX";

  readonly body?: ColorableMergedBody;
  readonly edge?: Edge;

  /**
   * ジオメトリのグループIDを抽出する関数。
   * セパレーターなどの書式が変わったら、この関数を上書きしてください。
   *
   * @param name
   */
  public getGeometryID = (name: string): number => {
    const match = name.match(/^[^_]+_[^_]+_(\d+)$/);
    if (match == null) throw new Error(`Invalid name: ${name}`);
    return Number(match[1]);
  };

  /**
   * @param option.edgeClass The class of the edge, which selects how the lines are drawn. Default: ColorableMergedEdge.
   */
  constructor(option: {
    bodyOption?: ColorableMergedBodyParam;
    edgeOption?: ColorableMergedEdgeParam;
    edgeClass?: ColorableMergedEdgeClass<Edge>;
  }) {
    super();

    if (option.bodyOption != null) {
      this.body = new ColorableMergedBody(option.bodyOption);
      this.add(this.body);
    }
    if (option.edgeOption != null) {
      const edgeClass =
        option.edgeClass ?? (ColorableMergedEdge as unknown as ColorableMergedEdgeClass<Edge>);
      this.edge = new edgeClass(option.edgeOption);
      this.add(this.edge);
    }
  }

  /**
   * The edge geometry is set when the promise resolves, not when this method
   * returns. The promise settles after both the body and the edge merge settle.
   */
  public async merge() {
    this.assertNotPending();
    await settleAll([this.body?.geometryMerger.merge(), this.edge?.geometryMerger.merge()]);
  }

  /**
   * Merge the edges, and with a body pool also the body, after this method
   * returns.
   *
   * Without `bodyOption.edgeWorkerPool`, or with
   * `bodyOption.computeBoundsInWorker` false, the body geometry is set when
   * this method returns. Otherwise, the body leaves the view, merges in short
   * tasks after the calling task ends, and returns to the view when a worker
   * has computed its bounds. The edge leaves the view until its geometry is set, and returns
   * to the view when the promise resolves. Materials and color changes work
   * while the body and the edges are pending. The promise settles after both
   * the body and the edge merge settle. See BodyGeometryMerger.mergeDeferred
   * and EdgeGeometryMerger.mergeDeferred for the failure cases.
   */
  public async mergeWithDeferredEdges(): Promise<void> {
    this.assertNotPending();
    // Both calls run before the first await, so a body merge that computes
    // no bounds in the workers sets the geometry synchronously.
    const bodyMerged = this.body?.geometryMerger.mergeDeferred();
    const edgeMerged = this.edge?.geometryMerger.mergeDeferred();
    await settleAll([bodyMerged, edgeMerged]);
  }

  private assertNotPending(): void {
    if (this.body?.geometryMerger.isMergePending || this.edge?.geometryMerger.isMergePending) {
      throw new Error(
        "ColorableMergedView: a merge is pending; merge() and mergeWithDeferredEdges() are not allowed until it settles",
      );
    }
  }
}
