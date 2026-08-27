const button = document.querySelector("#enable-camera");
const status = document.querySelector("#status");

button.addEventListener("click", async () => {
  button.disabled = true;
  status.textContent = "";
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
    for (const track of stream.getTracks()) track.stop();
    await chrome.runtime.sendMessage({ target: "worker", type: "CAMERA_GRANTED" });
    status.textContent = "Camera enabled. Returning to your page…";
    window.close();
  } catch (error) {
    status.textContent = error?.name === "NotAllowedError"
      ? "Camera is still blocked in Chrome. Open chrome://settings/content/camera, clear the blocked Bubblegum entry, then try again."
      : "Chrome could not open the camera. Check that the camera is available, then try again.";
    button.disabled = false;
  }
});
