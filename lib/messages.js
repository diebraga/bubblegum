const SIMPLE_TYPES = new Set(["GET_STATE", "TOGGLE", "CLOSE", "RETRY", "READY"]);
const SIGNAL_TYPES = new Set(["OFFER", "ANSWER"]);

export function withPeerId(message, peerId) {
  return { ...message, peerId };
}

export function isValidMessage(message) {
  if (!message || typeof message !== "object" || typeof message.type !== "string") return false;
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
