const button = document.querySelector("#enable-microphone");
const status = document.querySelector("#status");

button.addEventListener("click", async () => {
  button.disabled = true;
  status.textContent = "";
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ video: false, audio: true });
    for (const track of stream.getTracks()) track.stop();
    status.textContent = "Microphone enabled. Return to your page and press Record again.";
  } catch (error) {
    status.textContent = error?.name === "NotAllowedError"
      ? "Microphone is still blocked in Chrome. Allow it for Bubblegum, then try again."
      : "Chrome could not open the microphone. Check that it is available, then try again.";
    button.disabled = false;
  }
});
