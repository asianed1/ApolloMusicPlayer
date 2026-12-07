import { useEffect, useRef } from 'react';
import { audioEngine } from '../services/audioEngine';

interface SpectrumVisualizerProps {
  isPlaying: boolean;
  hiFiActive: boolean;
  isMicActive: boolean;
}

export function SpectrumVisualizer({
  isPlaying,
  hiFiActive,
  isMicActive,
}: SpectrumVisualizerProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;
    let lastDraw = 0;
    const barCount = 44;
    const smoothBars = new Float32Array(barCount);
    const freqData = new Uint8Array(64);

    const draw = (now: number) => {
      rafId = requestAnimationFrame(draw);

      // Battery saver throttles visualizer refresh to ~18fps; Hi-Fi runs at full 60fps
      const minInterval = hiFiActive ? 16 : 55;
      if (now - lastDraw < minInterval) return;
      lastDraw = now;

      const dpr = window.devicePixelRatio || 1;
      const width = canvas.clientWidth;
      const height = canvas.clientHeight;
      if (width === 0 || height === 0) return;

      if (canvas.width !== Math.floor(width * dpr) || canvas.height !== Math.floor(height * dpr)) {
        canvas.width = Math.floor(width * dpr);
        canvas.height = Math.floor(height * dpr);
      }

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, width, height);

      const analyser = audioEngine.getAnalyser();
      const streamingRemote = audioEngine.isStreamingRemote();
      if (analyser && isPlaying && !isMicActive && !streamingRemote) {
        analyser.getByteFrequencyData(freqData);
      } else {
        freqData.fill(0);
      }

      const gap = 3;
      const barWidth = Math.max(2, (width - gap * (barCount - 1)) / barCount);

      for (let i = 0; i < barCount; i++) {
        let raw = 0.04;
        if (isPlaying && !isMicActive) {
          if (streamingRemote) {
            const waveA = Math.sin(now * 0.0055 + i * 0.42);
            const waveB = Math.cos(now * 0.0085 - i * 0.27);
            raw = 0.24 + ((waveA + waveB) * 0.5 + 1) * 0.28;
          } else {
            const binIndex = Math.min(freqData.length - 1, Math.floor((i / barCount) * 42));
            raw = freqData[binIndex] / 255;
          }
        }
        smoothBars[i] = smoothBars[i] * 0.72 + raw * 0.28;

        const barH = Math.max(3, smoothBars[i] * (height - 6));
        const x = i * (barWidth + gap);
        const y = height - barH;

        ctx.fillStyle =
          isPlaying && !isMicActive
            ? smoothBars[i] > 0.52
              ? '#F59E0B'
              : '#D97706'
            : '#27272A';

        ctx.beginPath();
        ctx.roundRect(x, y, barWidth, barH, 2);
        ctx.fill();
      }

      ctx.restore();
    };

    rafId = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(rafId);
  }, [isPlaying, hiFiActive, isMicActive]);

  return (
    <div className="w-full h-16 flex items-end">
      <canvas
        ref={canvasRef}
        aria-label="Live audio frequency spectrum"
        className="w-full h-full block"
      />
    </div>
  );
}
