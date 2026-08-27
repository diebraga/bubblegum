(() => {
  const HOST_ID = "bubblegum-overlay-host";
  const OVERLAY_CSS = `
    :host { all: initial; position: fixed; top: 16px; right: 16px; z-index: 2147483647; width: 284px; height: 240px; pointer-events: none; }
    * { box-sizing: border-box; }
    .shell { position: relative; width: 100%; height: 100%; pointer-events: none; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
    .viewport { position: absolute; top: 0; right: 44px; width: 240px; height: 240px; overflow: hidden; border: 3px solid rgba(255,255,255,.92); border-radius: 16px; background: #18181b; box-shadow: 0 8px 28px rgba(0,0,0,.32); pointer-events: none; }
    video { width: 100%; height: 100%; object-fit: cover; transform: scale(var(--bubblegum-zoom)); transform-origin: center; }
    .controls { position: absolute; top: 8px; right: 0; display: flex; flex-direction: column; gap: 8px; pointer-events: auto; }
    button { width: 36px; height: 36px; padding: 0; border: 2px solid rgba(255,255,255,.92); border-radius: 12px; background: rgba(24,24,27,.92); color: white; font: 600 22px/1 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; cursor: pointer; }
    button:hover { background: #2563eb; }
    button[data-action="close"]:hover { background: #dc2626; }
    .error { position: absolute; left: 12px; right: 12px; bottom: 12px; padding: 10px; border-radius: 10px; background: rgba(24,24,27,.92); color: white; font-size: 13px; line-height: 1.25; pointer-events: auto; }
    .error[hidden] { display: none; }
    .retry { width: auto; height: 28px; margin-top: 8px; padding: 0 10px; font-size: 13px; }
  `;
  globalThis.__bubblegumInstance?.dispose?.();
  document.getElementById(HOST_ID)?.remove();

  const port = chrome.runtime.connect({ name: "bubblegum-overlay" });
  let host = null;
  let shadow = null;
  let video = null;
  let peer = null;
  let disposed = false;
  let state = { enabled: false, zoom: 1 };

  function safePost(message) {
    if (disposed) return;
    try {
      port.postMessage(message);
    } catch {
      dispose();
    }
  }

  function mount() {
    if (host?.isConnected) return;
    host = document.createElement("div");
    host.id = HOST_ID;
    shadow = host.attachShadow({ mode: "closed" });
    shadow.innerHTML = `
      <style>${OVERLAY_CSS}</style>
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
      if (action === "close") safePost({ type: "CLOSE" });
      if (action === "zoom-in") safePost({ type: "ZOOM", delta: 0.25 });
      if (action === "zoom-out") safePost({ type: "ZOOM", delta: -0.25 });
      if (action === "retry") {
        hideError();
        safePost({ type: "RETRY" });
      }
    });
    (document.documentElement || document.body).append(host);
    applyZoom();
    safePost({ type: "READY" });
  }

  function unmount() {
    peer?.close();
    peer = null;
    if (video) video.srcObject = null;
    host?.remove();
    host = shadow = video = null;
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    unmount();
    try { port.disconnect(); } catch {}
    if (globalThis.__bubblegumInstance?.dispose === dispose) {
      delete globalThis.__bubblegumInstance;
    }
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
      if (candidate) safePost({ type: "ICE", candidate: candidate.toJSON() });
    };
    await peer.setRemoteDescription({ type: "offer", sdp: message.sdp });
    const answer = await peer.createAnswer();
    await peer.setLocalDescription(answer);
    safePost({ type: "ANSWER", sdp: answer.sdp });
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
  port.onDisconnect.addListener(dispose);

  globalThis.__bubblegumInstance = { dispose };
  safePost({ type: "GET_STATE" });
})();
