const peers = new Map();
let cameraStream = null;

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

function stopAll() {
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
  if (message.type === "STOP") stopAll();
});
