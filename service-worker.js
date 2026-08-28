import { initialState, reduceState } from "./lib/state.js";
import { isValidMessage, withPeerId } from "./lib/messages.js";
import {
  beginRecording,
  finishRecording,
  initialRecordingState,
  markRecordingStarted,
  markRecordingStopping,
} from "./lib/recording.js";

const ports = new Map();
let state = { ...initialState };
let loaded = false;
let creatingOffscreen = null;
let recordingState = { ...initialRecordingState };
let recordingCompletion = null;

function createDeferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

async function loadState() {
  if (loaded) return;
  const stored = await chrome.storage.local.get("bubblegumState");
  state = { ...initialState, ...(stored.bubblegumState || {}) };
  loaded = true;
}

async function saveAndBroadcast(nextState) {
  state = nextState;
  await chrome.storage.local.set({ bubblegumState: state });
  for (const { port } of ports.values()) port.postMessage({ type: "STATE", state });
}

function broadcastRecordingState() {
  for (const { port } of ports.values()) {
    port.postMessage({ type: "RECORDING_STATE", state: recordingState });
  }
}

async function hasOffscreenDocument() {
  const url = chrome.runtime.getURL("offscreen.html");
  const contexts = await chrome.runtime.getContexts({
    contextTypes: ["OFFSCREEN_DOCUMENT"],
    documentUrls: [url],
  });
  return contexts.length > 0;
}

async function ensureOffscreenDocument() {
  if (await hasOffscreenDocument()) return;
  if (!creatingOffscreen) {
    creatingOffscreen = chrome.offscreen.createDocument({
      url: "offscreen.html",
      reasons: ["USER_MEDIA", "WEB_RTC"],
      justification: "Capture the camera without microphone audio and relay it locally to page overlays.",
    }).finally(() => { creatingOffscreen = null; });
  }
  await creatingOffscreen;
}

async function stopOffscreenDocument() {
  if (await hasOffscreenDocument()) {
    chrome.runtime.sendMessage({ target: "offscreen", type: "STOP" });
    await chrome.offscreen.closeDocument();
  }
}

async function startRecording(peerId) {
  if (recordingState.status !== "idle") {
    broadcastRecordingState();
    return;
  }
  const owner = ports.get(peerId);
  if (!Number.isInteger(owner?.tabId)) return;

  const sessionId = crypto.randomUUID();
  recordingState = beginRecording(recordingState, {
    sessionId, ownerPeerId: peerId, ownerTabId: owner.tabId,
  });
  recordingCompletion = createDeferred();
  broadcastRecordingState();
  try {
    await ensureOffscreenDocument();
    const streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: owner.tabId });
    await chrome.runtime.sendMessage({
      target: "offscreen", type: "START_RECORDING", sessionId, streamId,
    });
    if (recordingState.sessionId === sessionId && recordingState.status === "stopping") {
      await chrome.runtime.sendMessage({ target: "offscreen", type: "STOP_RECORDING", sessionId });
    }
  } catch {
    recordingState = finishRecording(
      recordingState,
      sessionId,
      "Click the Bubblegum toolbar icon again on this tab, then retry recording.",
    );
    recordingCompletion.resolve();
    recordingCompletion = null;
    broadcastRecordingState();
  }
}

async function stopRecording(peerId = null) {
  if (recordingState.status === "idle") return;
  if (peerId && recordingState.ownerPeerId !== peerId) return;
  const sessionId = recordingState.sessionId;
  recordingState = markRecordingStopping(recordingState, sessionId);
  broadcastRecordingState();
  await chrome.runtime.sendMessage({ target: "offscreen", type: "STOP_RECORDING", sessionId });
}

async function stopRecordingAndWait() {
  if (recordingState.status === "idle") return;
  const completion = recordingCompletion?.promise;
  await stopRecording();
  if (!completion) return;
  await Promise.race([
    completion,
    new Promise((resolve) => setTimeout(resolve, 10_000)),
  ]);
}

async function restartCameraForConnectedOverlays() {
  await stopRecordingAndWait();
  await stopOffscreenDocument();
  await ensureOffscreenDocument();
  for (const peerId of ports.keys()) {
    chrome.runtime.sendMessage({ target: "offscreen", type: "CREATE_PEER", peerId });
  }
}

async function setEnabled(enabled) {
  await loadState();
  const next = reduceState(state, enabled ? { type: "SET_ENABLED", enabled: true } : { type: "CLOSE" });
  if (next.enabled) await ensureOffscreenDocument();
  if (!next.enabled) await stopRecordingAndWait();
  await saveAndBroadcast(next);
  if (!next.enabled) await stopOffscreenDocument();
}

async function injectIntoActivePage(tab) {
  if (!tab?.id || !/^https?:/.test(tab.url || "")) return;
  try {
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["content.js"] });
  } catch (error) {
    console.warn("Bubblegum could not run on this page.", error);
  }
}

chrome.action.onClicked.addListener(async (tab) => {
  await injectIntoActivePage(tab);
  await setEnabled(true);
});

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== "bubblegum-overlay") return;
  const peerId = crypto.randomUUID();
  ports.set(peerId, { port, tabId: port.sender?.tab?.id ?? null });

  loadState().then(() => {
    port.postMessage({ type: "STATE", state, peerId });
    port.postMessage({ type: "RECORDING_STATE", state: recordingState });
  });

  port.onMessage.addListener(async (message) => {
    const routedMessage = withPeerId(message, peerId);
    if (!isValidMessage(routedMessage)) return;
    if (routedMessage.type === "GET_STATE") return port.postMessage({ type: "STATE", state, peerId });
    if (routedMessage.type === "CLOSE") return setEnabled(false);
    if (routedMessage.type === "START_RECORDING") return startRecording(peerId);
    if (routedMessage.type === "STOP_RECORDING") return stopRecording(peerId);
    if (routedMessage.type === "RETRY") {
      return chrome.tabs.create({ url: chrome.runtime.getURL("permission.html") });
    }
    if (routedMessage.type === "RETRY_MICROPHONE") {
      return chrome.tabs.create({ url: chrome.runtime.getURL("microphone-permission.html") });
    }
    if (routedMessage.type === "ZOOM") {
      await loadState();
      return saveAndBroadcast(reduceState(state, routedMessage));
    }
    if (routedMessage.type === "READY" && state.enabled) {
      await ensureOffscreenDocument();
      return chrome.runtime.sendMessage({ target: "offscreen", type: "CREATE_PEER", peerId });
    }
    if (["ANSWER", "ICE"].includes(routedMessage.type)) {
      return chrome.runtime.sendMessage({ target: "offscreen", ...routedMessage });
    }
  });

  port.onDisconnect.addListener(() => {
    if (recordingState.ownerPeerId === peerId) stopRecording(peerId);
    ports.delete(peerId);
    chrome.runtime.sendMessage({ target: "offscreen", type: "PEER_CLOSED", peerId }).catch(() => {});
  });
});

async function handleWorkerMessage(message) {
  if (message.type === "CAMERA_GRANTED") {
    await restartCameraForConnectedOverlays();
    return;
  }
  if (message.type === "RECORDING_STARTED" && message.sessionId === recordingState.sessionId) {
    recordingState = markRecordingStarted(recordingState, message.sessionId, Date.now());
    broadcastRecordingState();
    return;
  }
  if (message.type === "RECORDING_READY" && message.sessionId === recordingState.sessionId) {
    try {
      await chrome.downloads.download({ url: message.url, filename: message.filename, saveAs: false });
      recordingState = finishRecording(recordingState, message.sessionId);
    } catch {
      recordingState = finishRecording(recordingState, message.sessionId, "Bubblegum could not save the recording.");
    } finally {
      chrome.runtime.sendMessage({
        target: "offscreen", type: "RELEASE_RECORDING_URL", sessionId: message.sessionId,
      }).catch(() => {});
      recordingCompletion?.resolve();
      recordingCompletion = null;
      broadcastRecordingState();
    }
    return;
  }
  if (message.type === "RECORDING_ERROR" && message.sessionId === recordingState.sessionId) {
    recordingState = finishRecording(recordingState, message.sessionId, message.error);
    recordingCompletion?.resolve();
    recordingCompletion = null;
    broadcastRecordingState();
    return;
  }
  if (typeof message.peerId !== "string") return;
  const entry = ports.get(message.peerId);
  if (entry) entry.port.postMessage(message);
}

chrome.runtime.onMessage.addListener((message) => {
  if (message?.target !== "worker") return;
  handleWorkerMessage(message);
});

chrome.runtime.onInstalled.addListener(() => loadState());
