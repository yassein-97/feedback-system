type CaptureWindow = Window & {
  RestrictionTarget?: { fromElement: (element: Element) => Promise<unknown> };
};
type RestrictedTrack = MediaStreamTrack & {
  restrictTo?: (target: unknown) => Promise<void>;
};

export function supportsReviewCapture() {
  return Boolean(
    (window as CaptureWindow).RestrictionTarget &&
    navigator.mediaDevices?.getDisplayMedia,
  );
}

export async function captureReviewImage(target: Element, signal: AbortSignal) {
  const restriction = (window as CaptureWindow).RestrictionTarget;
  if (!restriction)
    throw new Error(
      "This browser cannot capture the preview. Attach a screenshot instead.",
    );
  const options: DisplayMediaStreamOptions & {
    preferCurrentTab: boolean;
    surfaceSwitching: "exclude";
  } = {
    audio: false,
    video: true,
    preferCurrentTab: true,
    surfaceSwitching: "exclude",
  };
  const stream = await navigator.mediaDevices.getDisplayMedia(options);
  const video = document.createElement("video");
  video.muted = true;
  try {
    signal.throwIfAborted();
    const track: RestrictedTrack | undefined = stream.getVideoTracks()[0];
    if (!track?.restrictTo)
      throw new Error("Select this review tab to capture the preview.");
    const targetHandle = await restriction.fromElement(target);
    await track.restrictTo(targetHandle);
    signal.throwIfAborted();
    // Read frames only after the browser has restricted the stream to the preview subtree.
    video.srcObject = stream;
    await Promise.all([
      video.play(),
      nextVideoFrame(
        video,
        AbortSignal.any([signal, AbortSignal.timeout(2500)]),
      ),
    ]);
    if (!target.isConnected || !video.videoWidth || !video.videoHeight)
      throw new Error("The preview moved during capture. Try again.");
    const scale = Math.min(
      1,
      1800 / Math.max(video.videoWidth, video.videoHeight),
    );
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
    canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("The screenshot encoder is unavailable.");
    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", 0.88),
    );
    signal.throwIfAborted();
    if (!blob)
      throw new Error(
        "The screenshot could not be saved. Try attaching an image.",
      );
    return new File([blob], "review-screenshot.jpg", { type: blob.type });
  } finally {
    stream.getTracks().forEach((track) => track.stop());
    video.srcObject = null;
  }
}

function nextVideoFrame(video: HTMLVideoElement, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    signal.throwIfAborted();
    const frame = video.requestVideoFrameCallback(() => {
      signal.removeEventListener("abort", cancel);
      resolve();
    });
    function cancel() {
      video.cancelVideoFrameCallback(frame);
      reject(signal.reason);
    }
    signal.addEventListener("abort", cancel, { once: true });
  });
}
