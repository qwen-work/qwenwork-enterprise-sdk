import { QwenWorkApp } from '../src/app/index.js';

export async function listManagedAgents(app: QwenWorkApp) {
  for await (const agent of app.managedAgents.iterate({ limit: 20 })) {
    // Use this opaque ID unchanged, including any agent_ prefix.
    console.log(agent.id, agent.version, agent.name);
  }
}

// The server resolves the default environment and fixes the Agent snapshot.
// Do not repeat an accepted initial event or automatically retry a failed write.
export async function startManagedTask(
  app: QwenWorkApp,
  agentId: string,
  text: string,
  version?: number,
) {
  return app.managedSessions.create({
    agent: version === undefined ? agentId : { type: 'agent', id: agentId, version },
    initial_events: [{ type: 'user.message', content: [{ type: 'text', text }] }],
  });
}

export async function sendManagedMessage(app: QwenWorkApp, sessionId: string, text: string) {
  return app.managedSessions.events.send(sessionId, {
    events: [{ type: 'user.message', content: [{ type: 'text', text }] }],
  });
}

// customToolUseId is the question event's data.id, not the SSE checkpoint.
// answers contains the user's explicit answers in the original question order.
export async function answerManagedQuestion(
  app: QwenWorkApp,
  sessionId: string,
  customToolUseId: string,
  answers: string[],
) {
  return app.managedSessions.events.send(sessionId, {
    events: [
      {
        type: 'user.custom_tool_result',
        custom_tool_use_id: customToolUseId,
        content: [{ type: 'text', text: JSON.stringify({ answers }) }],
        is_error: false,
      },
    ],
  });
}

export async function watchManagedTask(
  app: QwenWorkApp,
  sessionId: string,
  signal: AbortSignal,
  checkpoint?: string,
) {
  const stream = await app.managedSessions.events.stream(
    sessionId,
    {},
    { signal, lastEventId: checkpoint },
  );
  try {
    for await (const frame of stream) {
      if (frame.kind === 'known') console.log(frame.event, frame.data);
      // Handle/persist each event before resuming iteration. The server sends
      // the checkpoint after the batch; stream.lastEventId advances accordingly.
    }
  } finally {
    await stream.close();
    // Persist this checkpoint also on interruption, then explicitly reconnect.
    console.log('Resume checkpoint:', stream.lastEventId);
  }
  // EOF is subscription closure, not proof of task success. Inspect history/state.
  return app.managedSessions.retrieve(sessionId);
}

export async function startNativeManagedTask(app: QwenWorkApp, agentId: string, text: string) {
  return app.sessions.create({ agent_id: agentId, initial_prompt: { text } });
}
