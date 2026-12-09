import { EdgeWorkerHandler } from "./EdgeWorkerHandler.js";
import type { EdgeWorkerRequest } from "./messages.js";

const handler = new EdgeWorkerHandler((message, transfer) => {
  self.postMessage(message, { transfer });
});
self.onmessage = (event: MessageEvent<EdgeWorkerRequest>) => {
  handler.handle(event.data);
};
