import { formatRecordingFilename, selectRecordingMimeType } from "./lib/recording.js";

const peers = new Map();
let cameraStream = null;
let recording = null;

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
  if (recording) {
    chrome.runtime.sendMessage({
      target: "worker", type: "RECORDING_ERROR", sessionId, error: "Another recording is already active.",
    });
    return;
  }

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
    const current = {
      sessionId, recorder, chunks: [], tabStream, microphoneStream, audioContext, url: null,
    };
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
  current.url = URL.createObjectURL(blob);
  chrome.runtime.sendMessage({
    target: "worker",
    type: "RECORDING_READY",
    sessionId: current.sessionId,
    url: current.url,
    filename: formatRecordingFilename(),
  });
}

function releaseRecordingUrl(sessionId) {
  if (recording?.sessionId !== sessionId) return;
  if (recording.url) URL.revokeObjectURL(recording.url);
  recording = null;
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
  if (message.type === "RELEASE_RECORDING_URL") releaseRecordingUrl(message.sessionId);
  if (message.type === "STOP") stopAll();
});
