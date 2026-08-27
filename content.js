(() => {
  if (globalThis.__bubblegumLoaded) return;
  globalThis.__bubblegumLoaded = true;

  const HOST_ID = "bubblegum-overlay-host";
  const port = chrome.runtime.connect({ name: "bubblegum-overlay" });
  let host = null;
  let shadow = null;
  let video = null;
  let peer = null;
  let state = { enabled: false, zoom: 1 };

  function mount() {
    if (host?.isConnected) return;
    host = document.createElement("div");
    host.id = HOST_ID;
    shadow = host.attachShadow({ mode: "closed" });
    shadow.innerHTML = `
      <link rel="stylesheet" href="${chrome.runtime.getURL("content.css")}">
      <div class="shell">
        <div class="viewport">
          <video autoplay muted playsinline></video>
          <div class="error" hidden><span></span><br><button class="retry" data-action="retry">Retry</button></div>
        </div>
        <div class="controls">
          <button data-action="close" title="Close Bubblegum">×</button>
          <button data-action="zoom-in" title="Zoom in">+</button>
          <button data-action="zoom-out" title="Zoom out">−</button>
        </div>
      </div>`;
    video = shadow.querySelector("video");
    shadow.addEventListener("click", ({ target }) => {
      const action = target.closest?.("button")?.dataset.action;
      if (action === "close") port.postMessage({ type: "CLOSE" });
      if (action === "zoom-in") port.postMessage({ type: "ZOOM", delta: 0.25 });
      if (action === "zoom-out") port.postMessage({ type: "ZOOM", delta: -0.25 });
      if (action === "retry") {
        hideError();
        port.postMessage({ type: "RETRY" });
      }
    });
    (document.documentElement || document.body).append(host);
    applyZoom();
    port.postMessage({ type: "READY" });
  }

  function unmount() {
    peer?.close();
    peer = null;
    if (video) video.srcObject = null;
    host?.remove();
    host = shadow = video = null;
  }

  function applyZoom() {
    video?.style.setProperty("--bubblegum-zoom", String(state.zoom));
  }

  function showError(message) {
    if (!shadow) return;
    const box = shadow.querySelector(".error");
    box.querySelector("span").textContent = message;
    box.hidden = false;
  }

  function hideError() {
    const box = shadow?.querySelector(".error");
    if (box) box.hidden = true;
  }

  async function acceptOffer(message) {
    peer?.close();
    peer = new RTCPeerConnection({ iceServers: [] });
    peer.ontrack = ({ streams }) => {
      video.srcObject = streams[0];
      video.play().catch(() => {});
      hideError();
    };
    peer.onicecandidate = ({ candidate }) => {
      if (candidate) port.postMessage({ type: "ICE", candidate: candidate.toJSON() });
    };
    await peer.setRemoteDescription({ type: "offer", sdp: message.sdp });
    const answer = await peer.createAnswer();
    await peer.setLocalDescription(answer);
    port.postMessage({ type: "ANSWER", sdp: answer.sdp });
  }

  port.onMessage.addListener(async (message) => {
    if (message.type === "STATE") {
      state = message.state;
      if (state.enabled) mount(); else unmount();
      applyZoom();
    }
    if (message.type === "OFFER" && state.enabled) await acceptOffer(message);
    if (message.type === "ICE" && peer) await peer.addIceCandidate(message.candidate).catch(() => {});
    if (message.type === "CAMERA_ERROR") showError(message.error);
  });

  port.postMessage({ type: "GET_STATE" });
})();
