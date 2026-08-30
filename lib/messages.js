const SIMPLE_TYPES = new Set(["GET_STATE", "TOGGLE", "CLOSE", "RETRY", "RETRY_MICROPHONE", "READY", "START_RECORDING", "STOP_RECORDING", "SEND_LATEST_TO_TELEGRAM", "OPEN_OPTIONS"]);
const SIGNAL_TYPES = new Set(["OFFER", "ANSWER"]);
const SESSION_TYPES = new Set(["STOP_RECORDING", "DISCARD_FINISHED_RECORDING", "RECORDING_STARTED"]);

function hasSessionId(message) {
  return typeof message.sessionId === "string" && message.sessionId.length > 0;
}

export function withPeerId(message, peerId) {
  return { ...message, peerId };
}

export function isValidMessage(message) {
  if (!message || typeof message !== "object" || typeof message.type !== "string") return false;
  if (message.type === "START_RECORDING" && "sessionId" in message) {
    return hasSessionId(message) && typeof message.streamId === "string" && message.streamId.length > 0;
  }
  if (SESSION_TYPES.has(message.type) && "sessionId" in message) return hasSessionId(message);
  if (message.type === "RECORDING_READY") {
    return hasSessionId(message)
      && Number.isFinite(message.size) && message.size >= 0
      && typeof message.createdAt === "string" && message.createdAt.length > 0
      && typeof message.filename === "string" && message.filename.endsWith(".webm");
  }
  if (["RECORDING_ERROR", "TELEGRAM_SEND_FAILED"].includes(message.type)) {
    return hasSessionId(message) && typeof message.error === "string" && message.error.length > 0;
  }
  if (message.type === "TELEGRAM_SEND_SUCCEEDED") {
    return hasSessionId(message) && Number.isInteger(message.messageId)
      && ["video", "document"].includes(message.method);
  }
  if (SIMPLE_TYPES.has(message.type)) return true;
  if (message.type === "ZOOM") return Number.isFinite(message.delta);
  if (SIGNAL_TYPES.has(message.type)) {
    return typeof message.peerId === "string" && message.peerId.length > 0
      && typeof message.sdp === "string" && message.sdp.length > 0;
  }
  if (message.type === "ICE") {
    return typeof message.peerId === "string" && message.peerId.length > 0
      && message.candidate !== null && typeof message.candidate === "object";
  }
  if (message.type === "PEER_CLOSED") {
    return typeof message.peerId === "string" && message.peerId.length > 0;
  }
  return false;
}
