import { formatRecordingFilename, selectRecordingMimeType } from "./lib/recording.js";
import { sendBlobToTelegram } from "./lib/telegram.js";

const peers = new Map();
let cameraStream = null;
let recording = null;
let finishedRecording = null;
let telegramSending = false;

async function getCameraStream() {
  if (cameraStream?.active) return cameraStream;
  cameraStream = await navigator.mediaDevices.getUserMedia({
    video: { facingMode: "user" },
    audio: false,
  });
  return cameraStream;
}

async function createPeer(peerId) {
  closePeer(peerId);
  try {
    const stream = await getCameraStream();
    const peer = new RTCPeerConnection({ iceServers: [] });
    peers.set(peerId, peer);
    for (const track of stream.getVideoTracks()) peer.addTrack(track, stream);
    peer.onicecandidate = ({ candidate }) => {
      if (candidate) chrome.runtime.sendMessage({
        target: "worker", type: "ICE", peerId, candidate: candidate.toJSON(),
      });
    };
    const offer = await peer.createOffer();
    await peer.setLocalDescription(offer);
    chrome.runtime.sendMessage({ target: "worker", type: "OFFER", peerId, sdp: offer.sdp });
  } catch (error) {
    chrome.runtime.sendMessage({
      target: "worker",
      type: "CAMERA_ERROR",
      peerId,
      error: error?.name === "NotAllowedError"
        ? "Camera permission is required. Press Retry to open Bubblegum's camera approval page."
        : "Bubblegum could not open the camera. Check that no restriction is blocking it.",
    });
  }
}

function closePeer(peerId) {
  peers.get(peerId)?.close();
  peers.delete(peerId);
}

function stopTracks(...streams) {
  for (const stream of streams) {
    for (const track of stream?.getTracks() || []) track.stop();
  }
}

async function startRecording(sessionId, streamId) {
  if (telegramSending) {
    chrome.runtime.sendMessage({
      target: "worker", type: "RECORDING_ERROR", sessionId,
      error: "Wait for the Telegram send to finish before recording again.",
    });
    return;
  }
  if (recording) {
    chrome.runtime.sendMessage({
      target: "worker", type: "RECORDING_ERROR", sessionId, error: "Another recording is already active.",
    });
    return;
  }
  finishedRecording = null;

  let tabStream;
  let microphoneStream;
  let audioContext;
  try {
    tabStream = await navigator.mediaDevices.getUserMedia({
      audio: { mandatory: { chromeMediaSource: "tab", chromeMediaSourceId: streamId } },
      video: { mandatory: { chromeMediaSource: "tab", chromeMediaSourceId: streamId } },
    });
    microphoneStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
    audioContext = new AudioContext();
    const mixedAudio = audioContext.createMediaStreamDestination();
    const tabSource = audioContext.createMediaStreamSource(tabStream);
    const microphoneSource = audioContext.createMediaStreamSource(microphoneStream);
    tabSource.connect(mixedAudio);
    tabSource.connect(audioContext.destination);
    microphoneSource.connect(mixedAudio);

    const output = new MediaStream([
      ...tabStream.getVideoTracks(),
      ...mixedAudio.stream.getAudioTracks(),
    ]);
    const mimeType = selectRecordingMimeType(MediaRecorder.isTypeSupported.bind(MediaRecorder));
    const recorder = new MediaRecorder(output, mimeType ? { mimeType } : undefined);
    const current = { sessionId, recorder, chunks: [], tabStream, microphoneStream, audioContext };
    recording = current;
    recorder.ondataavailable = ({ data }) => { if (data.size) current.chunks.push(data); };
    recorder.onstop = () => finalizeRecording(current);
    recorder.onerror = () => failRecording(current, "Bubblegum could not encode the recording.");
    recorder.start(1000);
    chrome.runtime.sendMessage({ target: "worker", type: "RECORDING_STARTED", sessionId });
  } catch (error) {
    stopTracks(tabStream, microphoneStream);
    await audioContext?.close().catch(() => {});
    const message = error?.name === "NotAllowedError"
      ? "Microphone permission is required to record your voice."
      : "Bubblegum could not start tab recording. Click the toolbar icon again and retry.";
    chrome.runtime.sendMessage({ target: "worker", type: "RECORDING_ERROR", sessionId, error: message });
  }
}

function stopRecording(sessionId) {
  if (recording?.sessionId === sessionId && recording.recorder.state !== "inactive") {
    recording.recorder.stop();
  }
}

async function finalizeRecording(current) {
  if (recording !== current) return;
  stopTracks(current.tabStream, current.microphoneStream);
  await current.audioContext.close().catch(() => {});
  const blob = new Blob(current.chunks, { type: current.recorder.mimeType || "video/webm" });
  const createdAt = new Date().toISOString();
  const filename = formatRecordingFilename();
  finishedRecording = { sessionId: current.sessionId, blob, createdAt, filename };
  recording = null;
  chrome.runtime.sendMessage({
    target: "worker",
    type: "RECORDING_READY",
    sessionId: current.sessionId,
    size: blob.size,
    createdAt,
    filename,
  });
}

async function sendFinishedRecording(message) {
  if (telegramSending || finishedRecording?.sessionId !== message.sessionId) return;
  telegramSending = true;
  try {
    const result = await sendBlobToTelegram({
      fetchImpl: fetch,
      blob: finishedRecording.blob,
      filename: finishedRecording.filename,
      botToken: message.botToken,
      chatId: message.chatId,
      caption: message.caption,
    });
    finishedRecording = null;
    chrome.runtime.sendMessage({
      target: "worker", type: "TELEGRAM_SEND_SUCCEEDED", sessionId: message.sessionId, ...result,
    });
  } catch (error) {
    chrome.runtime.sendMessage({
      target: "worker", type: "TELEGRAM_SEND_FAILED", sessionId: message.sessionId,
      error: error?.message || "Telegram could not send the recording.",
    });
  } finally {
    telegramSending = false;
  }
}

function discardFinishedRecording(sessionId) {
  if (!sessionId || finishedRecording?.sessionId === sessionId) finishedRecording = null;
}

function failRecording(current, error) {
  if (recording !== current) return;
  stopTracks(current.tabStream, current.microphoneStream);
  current.audioContext.close().catch(() => {});
  recording = null;
  chrome.runtime.sendMessage({
    target: "worker", type: "RECORDING_ERROR", sessionId: current.sessionId, error,
  });
}

function stopAll() {
  if (recording?.recorder.state !== "inactive") recording.recorder.stop();
  finishedRecording = null;
  for (const peer of peers.values()) peer.close();
  peers.clear();
  for (const track of cameraStream?.getTracks() || []) track.stop();
  cameraStream = null;
}

chrome.runtime.onMessage.addListener((message) => {
  if (message?.target !== "offscreen") return;
  if (message.type === "CREATE_PEER") createPeer(message.peerId);
  if (message.type === "ANSWER") {
    peers.get(message.peerId)?.setRemoteDescription({ type: "answer", sdp: message.sdp });
  }
  if (message.type === "ICE") {
    peers.get(message.peerId)?.addIceCandidate(message.candidate).catch(() => {});
  }
  if (message.type === "PEER_CLOSED") closePeer(message.peerId);
  if (message.type === "START_RECORDING") startRecording(message.sessionId, message.streamId);
  if (message.type === "STOP_RECORDING") stopRecording(message.sessionId);
  if (message.type === "SEND_RECORDING_TO_TELEGRAM") sendFinishedRecording(message);
  if (message.type === "DISCARD_FINISHED_RECORDING") discardFinishedRecording(message.sessionId);
  if (message.type === "STOP") stopAll();
});
