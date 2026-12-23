export interface VirtualStudioProcessor {
  outputStream: MediaStream;
  setEnabled: (enabled: boolean) => void;
  calibrateWall: () => void;
  hasWallCalibration: () => boolean;
  stop: () => void;
}

/**
 * Renders the teacher's outgoing webcam through a real-time black-brick Vocal Mastery Voice Studio
 * backdrop canvas. Supports optional 1-click background room calibration for clean wall keying, plus
 * a natural studio frame & brick ambiance out of the box.
 */
export function createVirtualStudioBackgroundProcessor(
  rawStream: MediaStream,
  initialEnabled = true
): VirtualStudioProcessor {
  const width = 640;
  const height = 360;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });

  const offscreen = document.createElement('canvas');
  offscreen.width = width;
  offscreen.height = height;
  const offCtx = offscreen.getContext('2d', { willReadFrequently: true });

  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.srcObject = rawStream;
  void video.play().catch(() => {});

  const brickImg = new Image();
  brickImg.crossOrigin = 'anonymous';
  brickImg.src = '/assets/aistudio/Vocal_Mastery_Studio_Concert_Banner_2027_d90ab415.png';

  const logoImg = new Image();
  logoImg.crossOrigin = 'anonymous';
  logoImg.src = '/studio/logo.png';

  let enabled = initialEnabled;
  let running = true;
  let rafId = 0;
  let wallReferenceData: Uint8ClampedArray | null = null;
  let bgCachePattern: CanvasPattern | null = null;

  const drawProceduralBrickBackdrop = (target: CanvasRenderingContext2D) => {
    target.fillStyle = '#06080D';
    target.fillRect(0, 0, width, height);

    if (brickImg.complete && brickImg.naturalWidth > 0 && brickImg.naturalHeight > 0) {
      target.save();
      target.globalAlpha = 0.55;
      const imgAspect = brickImg.naturalWidth / brickImg.naturalHeight;
      const canvasAspect = width / height;
      let sx = 0;
      let sy = 0;
      let sw = brickImg.naturalWidth;
      let sh = brickImg.naturalHeight;
      if (imgAspect > canvasAspect) {
        sw = brickImg.naturalHeight * canvasAspect;
        sx = (brickImg.naturalWidth - sw) / 2;
      } else {
        sh = brickImg.naturalWidth / canvasAspect;
        sy = (brickImg.naturalHeight - sh) / 2;
      }
      target.drawImage(brickImg, sx, sy, sw, sh, 0, 0, width, height);
      target.restore();
    } else {
      // Fallback painted dark brick mortar lines
      target.strokeStyle = 'rgba(232,185,84,0.08)';
      target.lineWidth = 1;
      for (let row = 0; row < 12; row++) {
        const y = row * 30;
        target.beginPath();
        target.moveTo(0, y);
        target.lineTo(width, y);
        target.stroke();
        const offset = (row % 2) * 32;
        for (let col = -offset; col < width; col += 64) {
          target.beginPath();
          target.moveTo(col, y);
          target.lineTo(col, y + 30);
          target.stroke();
        }
      }
    }

    // Subtle dark gradient around edges with cyan/magenta spotlight tint
    const grad = target.createRadialGradient(width / 2, height * 0.45, 70, width / 2, height / 2, width * 0.65);
    grad.addColorStop(0, 'rgba(6,8,13,0.12)');
    grad.addColorStop(1, 'rgba(6,8,13,0.88)');
    target.fillStyle = grad;
    target.fillRect(0, 0, width, height);

    // Top studio corner watermark matching banner gold & ivory serif
    target.fillStyle = '#F5E7C8';
    target.font = 'bold 12px Cinzel, Georgia, serif';
    target.fillText('VOCAL MASTERY', 18, 28);
    target.fillStyle = '#E8B954';
    target.font = 'bold 10px Cinzel, Georgia, serif';
    target.fillText('VOICE STUDIO', 18, 43);
  };

  const renderFrame = () => {
    if (!running || !ctx || !offCtx) return;

    if (video.readyState >= 2) {
      if (!enabled) {
        ctx.drawImage(video, 0, 0, width, height);
      } else {
        drawProceduralBrickBackdrop(ctx);

        if (wallReferenceData) {
          offCtx.drawImage(video, 0, 0, width, height);
          const frame = offCtx.getImageData(0, 0, width, height);
          const d = frame.data;
          for (let i = 0; i < d.length; i += 4) {
            const dr = Math.abs(d[i] - wallReferenceData[i]);
            const dg = Math.abs(d[i + 1] - wallReferenceData[i + 1]);
            const db = Math.abs(d[i + 2] - wallReferenceData[i + 2]);
            const diff = (dr + dg + db) / 3;
            if (diff < 24) {
              d[i + 3] = 0; // Transparent background pixel
            } else if (diff < 36) {
              d[i + 3] = Math.round(((diff - 24) / 12) * 255);
            }
          }
          offCtx.putImageData(frame, 0, 0);
          ctx.drawImage(offscreen, 0, 0);
        } else {
          // Soft oval studio portrait cutout over the concert-lit brick backdrop
          ctx.save();
          ctx.beginPath();
          ctx.ellipse(width / 2, height * 0.56, width * 0.34, height * 0.48, 0, 0, Math.PI * 2);
          ctx.clip();
          ctx.drawImage(video, 0, 0, width, height);
          ctx.restore();

          // Subtle stage-gold rim light around foreground portrait
          ctx.save();
          ctx.strokeStyle = 'rgba(232, 185, 84, 0.45)';
          ctx.lineWidth = 2.5;
          ctx.beginPath();
          ctx.ellipse(width / 2, height * 0.56, width * 0.34, height * 0.48, 0, 0, Math.PI * 2);
          ctx.stroke();
          ctx.restore();
        }
      }
    } else if (enabled) {
      drawProceduralBrickBackdrop(ctx);
      if (bgCachePattern) {
        ctx.fillStyle = bgCachePattern;
      }
    }

    rafId = window.setTimeout(renderFrame, 33);
  };

  renderFrame();

  const capturedStream = canvas.captureStream(30);
  const outputStream = new MediaStream();
  capturedStream.getVideoTracks().forEach((t) => outputStream.addTrack(t));
  rawStream.getAudioTracks().forEach((t) => outputStream.addTrack(t));

  return {
    outputStream,
    setEnabled: (next: boolean) => {
      enabled = next;
    },
    calibrateWall: () => {
      if (!offCtx || video.readyState < 2) return;
      offCtx.drawImage(video, 0, 0, width, height);
      wallReferenceData = offCtx.getImageData(0, 0, width, height).data.slice();
    },
    hasWallCalibration: () => wallReferenceData !== null,
    stop: () => {
      running = false;
      clearTimeout(rafId);
      capturedStream.getTracks().forEach((t) => t.stop());
      video.srcObject = null;
    },
  };
}
