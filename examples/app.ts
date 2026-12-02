import { QwenWorkApp, type SessionStreamFrame } from '../src/app/index.js';

export async function uploadAndCreate(
  app: QwenWorkApp,
  file: Blob,
  // Absolute virtual drive path, e.g. /docs/report.txt (not a local filesystem path).
  path: string,
  idempotencyKey: string,
) {
  const uploaded = await app.drive.uploadFile({ file, path }, { idempotencyKey, timeout: 120_000 });
  return app.native.sessions.create({
    initial_prompt: { text: 'Summarize this file', files: [{ path: uploaded.path }] },
  });
}

export async function subscribe(
  app: QwenWorkApp,
  sessionId: string,
  processFrame: (frame: SessionStreamFrame) => Promise<void>,
  saveProcessedBoundary: (id: string) => Promise<void>,
  lastEventId?: string,
  signal?: AbortSignal,
) {
  const stream = await app.native.sessions.events.stream(sessionId, {}, { lastEventId, signal });
  for await (const frame of stream) {
    // The application owns increment/whole-message merging and content retraction.
    await processFrame(frame);
    if (frame.id) await saveProcessedBoundary(frame.id);
  }
}
