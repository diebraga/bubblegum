import { initialState, reduceState } from "./lib/state.js";
import { isValidMessage, withPeerId } from "./lib/messages.js";

const ports = new Map();
let state = { ...initialState };
let loaded = false;
let creatingOffscreen = null;

async function loadState() {
  if (loaded) return;
  const stored = await chrome.storage.local.get("bubblegumState");
  state = { ...initialState, ...(stored.bubblegumState || {}) };
  loaded = true;
}

async function saveAndBroadcast(nextState) {
  state = nextState;
  await chrome.storage.local.set({ bubblegumState: state });
  for (const port of ports.values()) port.postMessage({ type: "STATE", state });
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

async function restartCameraForConnectedOverlays() {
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
  ports.set(peerId, port);

  loadState().then(() => port.postMessage({ type: "STATE", state, peerId }));

  port.onMessage.addListener(async (message) => {
    const routedMessage = withPeerId(message, peerId);
    if (!isValidMessage(routedMessage)) return;
    if (routedMessage.type === "GET_STATE") return port.postMessage({ type: "STATE", state, peerId });
    if (routedMessage.type === "CLOSE") return setEnabled(false);
    if (routedMessage.type === "RETRY") {
      return chrome.tabs.create({ url: chrome.runtime.getURL("permission.html") });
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
    ports.delete(peerId);
    chrome.runtime.sendMessage({ target: "offscreen", type: "PEER_CLOSED", peerId }).catch(() => {});
  });
});

chrome.runtime.onMessage.addListener((message) => {
  if (message?.target !== "worker") return;
  if (message.type === "CAMERA_GRANTED") {
    restartCameraForConnectedOverlays();
    return;
  }
  if (typeof message.peerId !== "string") return;
  const port = ports.get(message.peerId);
  if (port) port.postMessage(message);
});

chrome.runtime.onInstalled.addListener(() => loadState());
