export const initialRecordingState = Object.freeze({
  status: "idle",
  sessionId: null,
  ownerPeerId: null,
  ownerTabId: null,
  startedAt: null,
  error: null,
});

export function beginRecording(state, details) {
  if (state.status !== "idle") return state;
  return { ...initialRecordingState, ...details, status: "starting" };
}

export function markRecordingStarted(state, sessionId, startedAt) {
  if (state.sessionId !== sessionId || state.status !== "starting") return state;
  return { ...state, status: "recording", startedAt };
}

export function markRecordingStopping(state, sessionId) {
  if (state.sessionId !== sessionId || !["starting", "recording"].includes(state.status)) return state;
  return { ...state, status: "stopping" };
}

export function finishRecording(state, sessionId, error = null) {
  if (state.sessionId !== sessionId) return state;
  return error ? { ...initialRecordingState, error } : { ...initialRecordingState };
}

export function formatElapsed(milliseconds) {
  const seconds = Math.max(0, Math.floor(milliseconds / 1000));
  return `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
}

export function formatRecordingFilename(date = new Date()) {
  return `bubblegum-${date.toISOString().replace(/T/, "-").replace(/:/g, "").slice(0, 17)}.webm`;
}

export function selectRecordingMimeType(isSupported) {
  return ["video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus"].find(isSupported) || "";
}
