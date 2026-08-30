(() => {
  const HOST_ID = "bubblegum-overlay-host";
  const EDGE_MARGIN = 16;
  const OVERLAY_CSS = `
    :host { all: initial; position: fixed; top: 16px; right: 16px; z-index: 2147483647; width: 284px; height: 240px; pointer-events: none; }
    * { box-sizing: border-box; }
    .shell { position: relative; width: 100%; height: 100%; pointer-events: none; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
    .viewport { position: absolute; top: 0; right: 44px; width: 240px; height: 240px; overflow: hidden; border: 3px solid rgba(255,255,255,.92); border-radius: 16px; background: #18181b; box-shadow: 0 8px 28px rgba(0,0,0,.32); pointer-events: auto; touch-action: none; cursor: grab; }
    .viewport.dragging { cursor: grabbing; }
    video { width: 100%; height: 100%; object-fit: cover; transform: scale(var(--bubblegum-zoom)); transform-origin: center; pointer-events: none; }
    .controls { position: absolute; top: 4px; right: 0; display: flex; flex-direction: column; gap: 5px; pointer-events: auto; }
    button { width: 36px; height: 32px; padding: 0; border: 2px solid rgba(255,255,255,.92); border-radius: 10px; background: rgba(24,24,27,.92); color: white; font: 600 19px/1 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; cursor: pointer; }
    button:hover { background: #2563eb; }
    button:disabled { cursor: wait; opacity: .72; }
    button[data-action="close"]:hover { background: #dc2626; }
    button[data-action="record"] { position: relative; color: #f87171; }
    button[data-action="record"].recording { background: #dc2626; color: white; }
    button[data-action="telegram"].sent { background: #16a34a; color: white; }
    .recording-time { display: block; margin-top: -4px; color: white; font: 600 10px/1 monospace; text-align: center; }
    .recording-time[hidden] { display: none; }
    .error { position: absolute; left: 12px; right: 12px; bottom: 12px; padding: 10px; border-radius: 10px; background: rgba(24,24,27,.92); color: white; font-size: 13px; line-height: 1.25; pointer-events: auto; }
    .error[hidden] { display: none; }
    .retry { width: auto; height: 28px; margin-top: 8px; padding: 0 10px; font-size: 13px; }
  `;
  globalThis.__bubblegumInstance?.dispose?.();
  document.getElementById(HOST_ID)?.remove();

  const port = chrome.runtime.connect({ name: "bubblegum-overlay" });
  let host = null;
  let shadow = null;
  let viewport = null;
  let video = null;
  let peer = null;
  let drag = null;
  let peerId = null;
  let recordingState = { status: "idle", ownerPeerId: null, startedAt: null, error: null };
  let finishedRecordingState = { status: "unavailable", configured: false, error: null };
  let recordingTimer = null;
  let retryAction = "RETRY";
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

  function clampTop(top) {
    if (!host) return EDGE_MARGIN;
    const maximum = Math.max(
      EDGE_MARGIN,
      window.innerHeight - host.offsetHeight - EDGE_MARGIN,
    );
    return Math.min(Math.max(top, EDGE_MARGIN), maximum);
  }

  function setOverlayTop(top) {
    if (host) host.style.top = `${clampTop(top)}px`;
  }

  function clampOverlayToViewport() {
    if (host) setOverlayTop(host.getBoundingClientRect().top);
  }

  function startDrag(event) {
    if (event.button !== 0 || event.target.closest?.("button")) return;
    drag = {
      pointerId: event.pointerId,
      pointerY: event.clientY,
      hostTop: host.getBoundingClientRect().top,
    };
    viewport.setPointerCapture(event.pointerId);
    viewport.classList.add("dragging");
    event.preventDefault();
  }

  function moveDrag(event) {
    if (!drag || event.pointerId !== drag.pointerId) return;
    setOverlayTop(drag.hostTop + event.clientY - drag.pointerY);
    event.preventDefault();
  }

  function endDrag(event) {
    if (!drag || (event && event.pointerId !== drag.pointerId)) return;
    const pointerId = drag.pointerId;
    drag = null;
    viewport?.classList.remove("dragging");
    if (viewport?.hasPointerCapture(pointerId)) {
      viewport.releasePointerCapture(pointerId);
    }
  }

  function formatElapsed(milliseconds) {
    const seconds = Math.max(0, Math.floor(milliseconds / 1000));
    return `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
  }

  function stopRecordingTimer() {
    if (recordingTimer) clearInterval(recordingTimer);
    recordingTimer = null;
  }

  function renderRecordingState() {
    if (!shadow) return;
    const button = shadow.querySelector('[data-action="record"]');
    const time = shadow.querySelector(".recording-time");
    const owned = recordingState.ownerPeerId === peerId;
    const active = owned && recordingState.status === "recording";
    const busy = ["starting", "stopping"].includes(recordingState.status);
    button.disabled = busy || (!owned && recordingState.status !== "idle");
    button.classList.toggle("recording", active);
    button.textContent = active ? "■" : owned && busy ? "…" : "●";
    button.title = active ? "Stop and save recording" : "Start recording";
    button.setAttribute("aria-label", button.title);
    time.hidden = !active;
    stopRecordingTimer();
    if (active) {
      const update = () => { time.textContent = formatElapsed(Date.now() - recordingState.startedAt); };
      update();
      recordingTimer = setInterval(update, 1000);
    }
    if (recordingState.error) showError(recordingState.error);
  }

  function renderFinishedRecordingState() {
    if (!shadow) return;
    const button = shadow.querySelector('[data-action="telegram"]');
    const { status, configured, error } = finishedRecordingState;
    button.disabled = !configured || !["ready", "failed"].includes(status);
    button.classList.toggle("sent", status === "sent");
    button.textContent = status === "sending" ? "…" : status === "sent" ? "✓" : "➤";
    if (!configured) button.title = "Set up Telegram first";
    else if (status === "sending") button.title = "Sending to Telegram";
    else if (status === "sent") button.title = "Latest lesson sent";
    else if (["ready", "failed"].includes(status)) button.title = "Send latest recording to Telegram";
    else button.title = "Record a lesson before sending";
    button.setAttribute("aria-label", button.title);
    if (status === "too_large") {
      showError("Recording too large for Telegram (50 MB max), trim it first.", false);
    } else if (status === "failed" && error) {
      showError(error, false);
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
          <button data-action="record" title="Start recording" aria-label="Start recording">●</button>
          <span class="recording-time" hidden>00:00</span>
          <button data-action="telegram" title="Record a lesson before sending" aria-label="Send latest recording to Telegram">➤</button>
          <button data-action="settings" title="Telegram settings" aria-label="Telegram settings">⚙</button>
        </div>
      </div>`;
    viewport = shadow.querySelector(".viewport");
    video = shadow.querySelector("video");
    viewport.addEventListener("pointerdown", startDrag);
    viewport.addEventListener("pointermove", moveDrag);
    viewport.addEventListener("pointerup", endDrag);
    viewport.addEventListener("pointercancel", endDrag);
    shadow.addEventListener("click", ({ target }) => {
      const action = target.closest?.("button")?.dataset.action;
      if (action === "close") safePost({ type: "CLOSE" });
      if (action === "zoom-in") safePost({ type: "ZOOM", delta: 0.25 });
      if (action === "zoom-out") safePost({ type: "ZOOM", delta: -0.25 });
      if (action === "record") {
        hideError();
        safePost({ type: recordingState.status === "recording" ? "STOP_RECORDING" : "START_RECORDING" });
      }
      if (action === "telegram") {
        hideError();
        safePost({ type: "SEND_LATEST_TO_TELEGRAM" });
      }
      if (action === "settings") safePost({ type: "OPEN_OPTIONS" });
      if (action === "retry") {
        hideError();
        safePost({ type: retryAction });
      }
    });
    (document.documentElement || document.body).append(host);
    window.addEventListener("resize", clampOverlayToViewport);
    applyZoom();
    renderRecordingState();
    renderFinishedRecordingState();
    safePost({ type: "READY" });
  }

  function unmount() {
    endDrag();
    stopRecordingTimer();
    window.removeEventListener("resize", clampOverlayToViewport);
    peer?.close();
    peer = null;
    if (video) video.srcObject = null;
    host?.remove();
    host = shadow = viewport = video = null;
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

  function showError(message, showRetry = true) {
    if (!shadow) return;
    retryAction = /microphone/i.test(message) ? "RETRY_MICROPHONE" : "RETRY";
    const box = shadow.querySelector(".error");
    box.querySelector("span").textContent = message;
    box.querySelector(".retry").hidden = !showRetry;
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
      if (message.peerId) peerId = message.peerId;
      if (state.enabled) mount(); else unmount();
      applyZoom();
      renderRecordingState();
    }
    if (message.type === "RECORDING_STATE") {
      recordingState = message.state;
      renderRecordingState();
    }
    if (message.type === "FINISHED_RECORDING_STATE") {
      finishedRecordingState = message.state;
      renderFinishedRecordingState();
    }
    if (message.type === "OFFER" && state.enabled) await acceptOffer(message);
    if (message.type === "ICE" && peer) await peer.addIceCandidate(message.candidate).catch(() => {});
    if (message.type === "CAMERA_ERROR") showError(message.error);
  });
  port.onDisconnect.addListener(dispose);

  globalThis.__bubblegumInstance = { dispose };
  safePost({ type: "GET_STATE" });
})();
