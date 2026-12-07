import { useEffect, useRef } from 'react';
import { audioEngine } from '../services/audioEngine';

interface SpectrumVisualizerProps {
  isPlaying: boolean;
  hiFiActive: boolean;
}

export function SpectrumVisualizer({
  isPlaying,
  hiFiActive,
}: SpectrumVisualizerProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;
    let lastDraw = 0;
    const sampleCount = 128;
    const timeData = new Uint8Array(sampleCount);

    const draw = (now: number) => {
      rafId = requestAnimationFrame(draw);

      const minInterval = hiFiActive ? 16 : 45;
      if (now - lastDraw < minInterval) return;
      lastDraw = now;

      const dpr = window.devicePixelRatio || 1;
      const width = canvas.clientWidth;
      const height = canvas.clientHeight;
      if (width === 0 || height === 0) return;

      if (
        canvas.width !== Math.floor(width * dpr) ||
        canvas.height !== Math.floor(height * dpr)
      ) {
        canvas.width = Math.floor(width * dpr);
        canvas.height = Math.floor(height * dpr);
      }

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, width, height);

      const midY = height / 2;

      // Subtle center reference line
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, midY);
      ctx.lineTo(width, midY);
      ctx.stroke();

      const analyser = audioEngine.getAnalyser();
      const streamingRemote = audioEngine.isStreamingRemote();
      let hasWave = false;

      if (analyser && isPlaying && !streamingRemote) {
        analyser.getByteTimeDomainData(timeData);
        hasWave = true;
      }

      ctx.lineWidth = 2;
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.strokeStyle = isPlaying ? '#F59E0B' : '#3F3F46';
      ctx.beginPath();

      for (let i = 0; i < sampleCount; i++) {
        const x = (i / (sampleCount - 1)) * width;
        let norm = 0;

        if (isPlaying) {
          if (streamingRemote) {
            norm =
              Math.sin(now * 0.008 + i * 0.24) * 0.35 +
              Math.sin(now * 0.015 - i * 0.13) * 0.18;
          } else if (hasWave) {
            norm = (timeData[i] - 128) / 128;
          }
        }

        const y = midY + norm * (height * 0.42);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }

      ctx.stroke();
      ctx.restore();
    };

    rafId = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(rafId);
  }, [isPlaying, hiFiActive]);

  return (
    <div className="w-full h-16 rounded-xl bg-[#0D0F13] border border-white/6 px-2 flex items-center">
      <canvas
        ref={canvasRef}
        aria-label="Audio oscilloscope"
        className="w-full h-full block"
      />
    </div>
  );
}
