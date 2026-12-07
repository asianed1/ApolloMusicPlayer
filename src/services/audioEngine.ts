import { SynthPresetId, Track } from '../types/audio';
import { decodeAiffFromObjectUrl } from './codecEngine';

interface SynthConfig {
  tempoBpm: number;
  notes: number[];
  bassNotes: number[];
  waveform: OscillatorType;
  subWaveform: OscillatorType;
  filterHz: number;
  attack: number;
  release: number;
}

const SYNTH_PRESETS: Record<SynthPresetId, SynthConfig> = {
  mozart_sonata: {
    tempoBpm: 126,
    notes: [523.25, 659.25, 783.99, 659.25, 587.33, 739.99, 880.0, 739.99, 523.25, 659.25, 783.99, 1046.5],
    bassNotes: [261.63, 196.0, 220.0, 196.0],
    waveform: 'triangle',
    subWaveform: 'sine',
    filterHz: 3200,
    attack: 0.015,
    release: 0.28,
  },
  mozart_requiem: {
    tempoBpm: 72,
    notes: [293.66, 349.23, 440.0, 466.16, 440.0, 349.23, 329.63, 293.66],
    bassNotes: [146.83, 116.54, 130.81, 146.83],
    waveform: 'sawtooth',
    subWaveform: 'triangle',
    filterHz: 1450,
    attack: 0.09,
    release: 0.65,
  },
  hotel_california: {
    tempoBpm: 75,
    notes: [493.88, 587.33, 739.99, 587.33, 440.0, 554.37, 659.25, 554.37, 392.0, 493.88, 587.33, 493.88, 369.99, 440.0, 554.37, 440.0],
    bassNotes: [246.94, 185.0, 220.0, 164.81, 196.0, 146.83, 164.81, 185.0],
    waveform: 'triangle',
    subWaveform: 'sawtooth',
    filterHz: 2400,
    attack: 0.02,
    release: 0.45,
  },
  taylor_pop: {
    tempoBpm: 116,
    notes: [440.0, 554.37, 659.25, 554.37, 493.88, 659.25, 739.99, 659.25, 392.0, 493.88, 587.33, 493.88],
    bassNotes: [220.0, 196.0, 164.81, 146.83],
    waveform: 'sine',
    subWaveform: 'triangle',
    filterHz: 3800,
    attack: 0.015,
    release: 0.24,
  },
  taylor_acoustic: {
    tempoBpm: 96,
    notes: [329.63, 392.0, 493.88, 587.33, 493.88, 392.0, 329.63, 440.0],
    bassNotes: [164.81, 130.81, 196.0, 146.83],
    waveform: 'triangle',
    subWaveform: 'sine',
    filterHz: 2200,
    attack: 0.02,
    release: 0.38,
  },
  jazz_midnight: {
    tempoBpm: 66,
    notes: [349.23, 440.0, 523.25, 659.25, 587.33, 493.88, 392.0, 329.63],
    bassNotes: [146.83, 196.0, 130.81, 164.81],
    waveform: 'sine',
    subWaveform: 'triangle',
    filterHz: 1700,
    attack: 0.05,
    release: 0.72,
  },
  jazz_walking: {
    tempoBpm: 132,
    notes: [293.66, 349.23, 440.0, 523.25, 587.33, 523.25, 440.0, 392.0],
    bassNotes: [146.83, 164.81, 174.61, 196.0, 146.83, 130.81, 116.54, 110.0],
    waveform: 'triangle',
    subWaveform: 'sine',
    filterHz: 2100,
    attack: 0.02,
    release: 0.3,
  },
  canyon_rock: {
    tempoBpm: 112,
    notes: [392.0, 493.88, 587.33, 493.88, 329.63, 440.0, 523.25, 440.0],
    bassNotes: [196.0, 146.83, 130.81, 196.0],
    waveform: 'triangle',
    subWaveform: 'sawtooth',
    filterHz: 2600,
    attack: 0.018,
    release: 0.32,
  },
  clair_de_lune: {
    tempoBpm: 62,
    notes: [554.37, 698.46, 830.61, 698.46, 554.37, 466.16, 415.3, 466.16],
    bassNotes: [138.59, 207.65, 174.61, 138.59],
    waveform: 'sine',
    subWaveform: 'sine',
    filterHz: 1900,
    attack: 0.06,
    release: 0.85,
  },
  canyon_strings: {
    tempoBpm: 90,
    notes: [329.63, 440.0, 493.88, 659.25, 587.33, 493.88, 440.0, 392.0],
    bassNotes: [164.81, 146.83, 130.81, 196.0],
    waveform: 'triangle',
    subWaveform: 'sine',
    filterHz: 2500,
    attack: 0.025,
    release: 0.42,
  },
};

export interface EqBands {
  bass: number;
  mid: number;
  treble: number;
}

export type EqPresetId = 'flat' | 'voice_clarity' | 'warm' | 'bright';

export const EQ_PRESETS: Record<
  EqPresetId,
  { label: string; bands: EqBands }
> = {
  flat: { label: 'Flat', bands: { bass: 0, mid: 0, treble: 0 } },
  voice_clarity: { label: 'Voice Clarity', bands: { bass: -3, mid: 4, treble: 2 } },
  warm: { label: 'Warm', bands: { bass: 3, mid: 0, treble: -2 } },
  bright: { label: 'Bright', bands: { bass: -1, mid: 1, treble: 4 } },
};

class ApolloAudioEngine {
  private ctx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private preampGain: GainNode | null = null;
  private limiter: DynamicsCompressorNode | null = null;
  private masterGain: GainNode | null = null;
  private bassFilter: BiquadFilterNode | null = null;
  private midFilter: BiquadFilterNode | null = null;
  private trebleFilter: BiquadFilterNode | null = null;
  private hifiLimiterFilter: BiquadFilterNode | null = null;

  private htmlAudio: HTMLAudioElement | null = null;
  // Separate HTMLAudioElement without crossOrigin="anonymous" so public podcast RSS MP3s & Icecast radio streams play without CORS errors
  private remoteAudio: HTMLAudioElement | null = null;
  private mediaElementSource: MediaElementAudioSourceNode | null = null;
  private bufferSource: AudioBufferSourceNode | null = null;

  private synthIntervalId: number | null = null;
  private progressIntervalId: number | null = null;
  private synthStep = 0;

  private currentTrack: Track | null = null;
  private isPlaying = false;
  private currentTimeSec = 0;
  private volume = 1.0;
  private preampDb = 0;
  private playbackSpeed = 1.0;
  private hiFiEnabled = true;
  private outputSinkId = 'default';

  private onTimeUpdateCb?: (timeSec: number) => void;
  private onEndedCb?: () => void;
  private onDurationDetectedCb?: (trackId: string, durationSec: number) => void;

  public ensureContext(): AudioContext {
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext })
          .webkitAudioContext;
      this.ctx = new AudioCtx({ latencyHint: 'playback' });

      this.bassFilter = this.ctx.createBiquadFilter();
      this.bassFilter.type = 'lowshelf';
      this.bassFilter.frequency.value = 110;

      this.midFilter = this.ctx.createBiquadFilter();
      this.midFilter.type = 'peaking';
      this.midFilter.frequency.value = 1000;
      this.midFilter.Q.value = 1.0;

      this.trebleFilter = this.ctx.createBiquadFilter();
      this.trebleFilter.type = 'highshelf';
      this.trebleFilter.frequency.value = 4800;

      this.hifiLimiterFilter = this.ctx.createBiquadFilter();
      this.hifiLimiterFilter.type = 'lowpass';
      this.hifiLimiterFilter.frequency.value = 22000;

      this.preampGain = this.ctx.createGain();
      this.preampGain.gain.value = Math.pow(10, this.preampDb / 20);

      this.limiter = this.ctx.createDynamicsCompressor();
      this.limiter.threshold.value = -2;
      this.limiter.knee.value = 6;
      this.limiter.ratio.value = 12;
      this.limiter.attack.value = 0.002;
      this.limiter.release.value = 0.12;

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.volume;

      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 128;
      this.analyser.smoothingTimeConstant = 0.82;

      this.bassFilter.connect(this.midFilter);
      this.midFilter.connect(this.trebleFilter);
      this.trebleFilter.connect(this.hifiLimiterFilter);
      this.hifiLimiterFilter.connect(this.preampGain);
      this.preampGain.connect(this.limiter);
      this.limiter.connect(this.masterGain);
      this.masterGain.connect(this.analyser);
      this.analyser.connect(this.ctx.destination);

      if (this.outputSinkId && this.outputSinkId !== 'default') {
        void this.applySinkToTarget(this.ctx, this.outputSinkId);
      }
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  public getContext(): AudioContext | null {
    return this.ctx;
  }

  public getAnalyser(): AnalyserNode | null {
    return this.analyser;
  }

  public isStreamingRemote(): boolean {
    return (
      this.isPlaying &&
      Boolean(
        this.currentTrack &&
          (this.currentTrack.sourceType === 'podcast-episode' ||
            this.currentTrack.sourceType === 'radio-stream')
      )
    );
  }

  public getCurrentTime(): number {
    return this.currentTimeSec;
  }

  public setCallbacks(
    onTimeUpdate: (t: number) => void,
    onEnded: () => void,
    onDurationDetected?: (trackId: string, durationSec: number) => void
  ) {
    this.onTimeUpdateCb = onTimeUpdate;
    this.onEndedCb = onEnded;
    this.onDurationDetectedCb = onDurationDetected;
  }

  public setVolume(vol: number) {
    this.volume = Math.max(0, Math.min(1, vol));
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.02);
    }
    if (this.remoteAudio) {
      this.remoteAudio.volume = this.volume;
    }
  }

  public setPreampDb(db: number) {
    const clamped = Math.max(0, Math.min(12, db));
    this.preampDb = clamped;
    if (this.preampGain && this.ctx) {
      this.preampGain.gain.setTargetAtTime(
        Math.pow(10, clamped / 20),
        this.ctx.currentTime,
        0.04
      );
    }
  }

  public setPlaybackSpeed(rate: number) {
    const clamped = Math.max(0.75, Math.min(2.5, Math.round(rate * 100) / 100));
    this.playbackSpeed = clamped;
    if (this.htmlAudio) {
      this.htmlAudio.playbackRate = clamped;
      this.applyPreservesPitch(this.htmlAudio);
    }
    if (this.remoteAudio) {
      this.remoteAudio.playbackRate = clamped;
      this.applyPreservesPitch(this.remoteAudio);
    }
    if (this.bufferSource && this.ctx) {
      this.bufferSource.playbackRate.setTargetAtTime(clamped, this.ctx.currentTime, 0.02);
    }
  }

  private applyPreservesPitch(el: HTMLAudioElement) {
    const pitchEl = el as unknown as {
      preservesPitch?: boolean;
      webkitPreservesPitch?: boolean;
    };
    if ('preservesPitch' in pitchEl) pitchEl.preservesPitch = true;
    if ('webkitPreservesPitch' in pitchEl) pitchEl.webkitPreservesPitch = true;
  }

  public skipBy(deltaSec: number): number {
    if (!this.currentTrack || this.currentTrack.isLiveStream) {
      return this.currentTimeSec;
    }
    const maxDur =
      this.currentTrack.durationSec > 0 ? this.currentTrack.durationSec : Number.MAX_SAFE_INTEGER;
    const next = Math.max(0, Math.min(maxDur, this.currentTimeSec + deltaSec));
    this.seek(next);
    return next;
  }

  public setEq(eq: EqBands) {
    if (!this.ctx || !this.bassFilter || !this.midFilter || !this.trebleFilter) return;
    const now = this.ctx.currentTime;
    this.bassFilter.gain.setTargetAtTime(this.hiFiEnabled ? eq.bass : 0, now, 0.04);
    this.midFilter.gain.setTargetAtTime(this.hiFiEnabled ? eq.mid : 0, now, 0.04);
    this.trebleFilter.gain.setTargetAtTime(this.hiFiEnabled ? eq.treble : 0, now, 0.04);
  }

  public setHiFiMode(enabled: boolean) {
    this.hiFiEnabled = enabled;
    if (this.hifiLimiterFilter && this.ctx) {
      this.hifiLimiterFilter.frequency.setTargetAtTime(
        enabled ? 22000 : 14000,
        this.ctx.currentTime,
        0.05
      );
    }
  }

  private async applySinkToTarget(target: unknown, sinkId: string): Promise<boolean> {
    if (!target) return false;
    try {
      const anyTarget = target as { setSinkId?: (id: string) => Promise<void> };
      if (typeof anyTarget.setSinkId === 'function') {
        await anyTarget.setSinkId(sinkId);
        return true;
      }
    } catch {
      // Ignore gracefully when browser blocks sinkId selection
    }
    return false;
  }

  public async setOutputSinkId(sinkId?: string): Promise<boolean> {
    const resolved = sinkId && sinkId.trim() ? sinkId : 'default';
    this.outputSinkId = resolved;
    let applied = false;
    if (await this.applySinkToTarget(this.ctx, resolved)) applied = true;
    if (await this.applySinkToTarget(this.htmlAudio, resolved)) applied = true;
    if (await this.applySinkToTarget(this.remoteAudio, resolved)) applied = true;
    return applied;
  }

  public loadTrack(track: Track, startAtSec = 0) {
    this.stopInternal();
    this.currentTrack = track;
    this.currentTimeSec = track.isLiveStream ? 0 : Math.max(0, startAtSec);
    this.synthStep = 0;
    this.onTimeUpdateCb?.(this.currentTimeSec);
  }

  public play(track?: Track, startAtSec?: number) {
    const targetTrack = track ?? this.currentTrack;
    if (!targetTrack) return;

    if (track && track.id !== this.currentTrack?.id) {
      this.loadTrack(track, startAtSec ?? 0);
    } else if (typeof startAtSec === 'number') {
      this.currentTimeSec = targetTrack.isLiveStream ? 0 : Math.max(0, startAtSec);
    }

    this.stopSourcesOnly();
    this.isPlaying = true;

    if (
      (targetTrack.sourceType === 'podcast-episode' ||
        targetTrack.sourceType === 'radio-stream') &&
      targetTrack.streamUrl
    ) {
      this.startRemoteStreamPlayback(targetTrack, this.currentTimeSec);
      this.startProgressTicker();
      return;
    }

    const ctx = this.ensureContext();

    if (targetTrack.sourceType === 'local-file') {
      if (targetTrack.audioBuffer) {
        this.startBufferPlayback(targetTrack.audioBuffer, this.currentTimeSec, ctx);
      } else if (targetTrack.format === 'AIFF' && targetTrack.objectUrl) {
        void this.decodeAndPlayAiff(targetTrack, this.currentTimeSec, ctx);
      } else if (targetTrack.objectUrl) {
        this.startHtmlAudioPlayback(targetTrack.objectUrl, this.currentTimeSec, ctx);
      }
    } else {
      this.startSynthLoop(targetTrack.synthPreset || 'mozart_sonata', ctx);
    }

    this.startProgressTicker();
  }

  private async decodeAndPlayAiff(
    track: Track,
    offsetSec: number,
    ctx: AudioContext
  ) {
    if (!track.objectUrl) return;
    const buffer = await decodeAiffFromObjectUrl(track.objectUrl, ctx);
    if (!buffer || !this.isPlaying || this.currentTrack?.id !== track.id) return;
    track.audioBuffer = buffer;
    this.startBufferPlayback(buffer, offsetSec, ctx);
  }

  public pause() {
    this.isPlaying = false;
    this.stopSourcesOnly();
    if (this.progressIntervalId !== null) {
      window.clearInterval(this.progressIntervalId);
      this.progressIntervalId = null;
    }
  }

  public seek(sec: number) {
    if (!this.currentTrack || this.currentTrack.isLiveStream) return;
    const clamped = Math.max(0, Math.min(this.currentTrack.durationSec, sec));
    this.currentTimeSec = clamped;
    this.onTimeUpdateCb?.(clamped);
    if (this.isPlaying) {
      if (
        this.htmlAudio &&
        this.currentTrack.sourceType === 'local-file' &&
        !this.currentTrack.audioBuffer &&
        Number.isFinite(this.htmlAudio.duration)
      ) {
        this.htmlAudio.currentTime = Math.min(clamped, Math.max(0, this.htmlAudio.duration - 0.1));
        return;
      }
      if (
        this.remoteAudio &&
        this.currentTrack.sourceType === 'podcast-episode' &&
        Number.isFinite(this.remoteAudio.duration)
      ) {
        this.remoteAudio.currentTime = Math.min(
          clamped,
          Math.max(0, this.remoteAudio.duration - 0.1)
        );
        return;
      }
      this.play(this.currentTrack, clamped);
    }
  }

  private startBufferPlayback(buffer: AudioBuffer, offsetSec: number, ctx: AudioContext) {
    if (!this.bassFilter) return;
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.playbackRate.value = this.playbackSpeed;
    src.connect(this.bassFilter);
    src.onended = () => {
      if (this.isPlaying) {
        this.pause();
        this.onEndedCb?.();
      }
    };
    const safeOffset = Math.min(Math.max(0, offsetSec), Math.max(0, buffer.duration - 0.1));
    src.start(0, safeOffset);
    this.bufferSource = src;
  }

  private startHtmlAudioPlayback(objectUrl: string, offsetSec: number, ctx: AudioContext) {
    if (!this.bassFilter) return;
    if (!this.htmlAudio) {
      this.htmlAudio = new Audio();
      this.htmlAudio.crossOrigin = 'anonymous';
      this.mediaElementSource = ctx.createMediaElementSource(this.htmlAudio);
      this.mediaElementSource.connect(this.bassFilter);
      if (this.outputSinkId && this.outputSinkId !== 'default') {
        void this.applySinkToTarget(this.htmlAudio, this.outputSinkId);
      }
    }

    const audio = this.htmlAudio;
    const needsLoad = audio.src !== objectUrl;
    if (needsLoad) {
      audio.src = objectUrl;
    }
    audio.playbackRate = this.playbackSpeed;
    this.applyPreservesPitch(audio);

    const applySeekAndPlay = () => {
      if (offsetSec > 0 && Number.isFinite(audio.duration)) {
        audio.currentTime = Math.min(offsetSec, Math.max(0, audio.duration - 0.1));
      }
      void audio.play().catch(() => {
        this.pause();
      });
    };

    audio.onended = () => {
      if (this.isPlaying) {
        this.pause();
        this.onEndedCb?.();
      }
    };
    audio.onerror = () => {
      this.pause();
    };

    if (needsLoad && audio.readyState < 1) {
      audio.onloadedmetadata = () => {
        audio.onloadedmetadata = null;
        if (this.isPlaying) applySeekAndPlay();
      };
    } else {
      applySeekAndPlay();
    }
  }

  private startRemoteStreamPlayback(track: Track, offsetSec: number) {
    if (!track.streamUrl) return;
    if (!this.remoteAudio) {
      this.remoteAudio = new Audio();
      this.remoteAudio.preload = 'metadata';
      if (this.outputSinkId && this.outputSinkId !== 'default') {
        void this.applySinkToTarget(this.remoteAudio, this.outputSinkId);
      }
    }

    const audio = this.remoteAudio;
    audio.volume = this.volume;
    audio.playbackRate = track.isLiveStream ? 1.0 : this.playbackSpeed;
    this.applyPreservesPitch(audio);

    const needsLoad = audio.src !== track.streamUrl;
    if (needsLoad) {
      audio.src = track.streamUrl;
    }

    const applySeekAndPlay = () => {
      if (!track.isLiveStream && offsetSec > 0 && Number.isFinite(audio.duration)) {
        audio.currentTime = Math.min(offsetSec, Math.max(0, audio.duration - 0.1));
      }
      if (!track.isLiveStream && Number.isFinite(audio.duration) && audio.duration > 1) {
        this.onDurationDetectedCb?.(track.id, Math.round(audio.duration));
      }
      void audio.play().catch(() => {
        this.pause();
      });
    };

    audio.onended = () => {
      if (this.isPlaying && !track.isLiveStream) {
        this.pause();
        this.onEndedCb?.();
      }
    };
    audio.onerror = () => {
      this.pause();
    };

    if (needsLoad && audio.readyState < 1) {
      audio.onloadedmetadata = () => {
        audio.onloadedmetadata = null;
        if (this.isPlaying) applySeekAndPlay();
      };
    } else {
      applySeekAndPlay();
    }
  }

  private startSynthLoop(presetId: SynthPresetId, ctx: AudioContext) {
    const cfg = SYNTH_PRESETS[presetId];
    const stepMs = Math.round((60 / cfg.tempoBpm / 2) * 1000);

    const triggerNote = () => {
      if (!this.isPlaying || !this.bassFilter) return;
      const now = ctx.currentTime;
      const freq = cfg.notes[this.synthStep % cfg.notes.length];
      const playBass = this.synthStep % 2 === 0;
      const bassFreq = cfg.bassNotes[Math.floor(this.synthStep / 2) % cfg.bassNotes.length];

      const osc = ctx.createOscillator();
      const voiceGain = ctx.createGain();
      const voiceFilter = ctx.createBiquadFilter();

      osc.type = cfg.waveform;
      osc.frequency.setValueAtTime(freq, now);

      voiceFilter.type = 'lowpass';
      voiceFilter.frequency.setValueAtTime(
        this.hiFiEnabled ? cfg.filterHz : Math.min(cfg.filterHz, 1800),
        now
      );

      voiceGain.gain.setValueAtTime(0.0001, now);
      voiceGain.gain.exponentialRampToValueAtTime(0.16, now + cfg.attack);
      voiceGain.gain.exponentialRampToValueAtTime(0.0001, now + cfg.attack + cfg.release);

      osc.connect(voiceFilter);
      voiceFilter.connect(voiceGain);
      voiceGain.connect(this.bassFilter);

      osc.start(now);
      osc.stop(now + cfg.attack + cfg.release + 0.05);

      if (playBass) {
        const bassOsc = ctx.createOscillator();
        const bassGain = ctx.createGain();
        bassOsc.type = cfg.subWaveform;
        bassOsc.frequency.setValueAtTime(bassFreq, now);

        bassGain.gain.setValueAtTime(0.0001, now);
        bassGain.gain.exponentialRampToValueAtTime(0.11, now + cfg.attack * 1.5);
        bassGain.gain.exponentialRampToValueAtTime(0.0001, now + cfg.release * 1.6);

        bassOsc.connect(bassGain);
        bassGain.connect(this.bassFilter);

        bassOsc.start(now);
        bassOsc.stop(now + cfg.release * 1.7);
      }

      this.synthStep += 1;
    };

    triggerNote();
    this.synthIntervalId = window.setInterval(triggerNote, stepMs);
  }

  private startProgressTicker() {
    if (this.progressIntervalId !== null) {
      window.clearInterval(this.progressIntervalId);
    }
    this.progressIntervalId = window.setInterval(() => {
      if (!this.isPlaying || !this.currentTrack) return;

      if (this.remoteAudio && !this.remoteAudio.paused) {
        this.currentTimeSec = this.remoteAudio.currentTime;
      } else if (this.htmlAudio && !this.htmlAudio.paused) {
        this.currentTimeSec = this.htmlAudio.currentTime;
      } else if (this.bufferSource) {
        this.currentTimeSec += 0.25 * this.playbackSpeed;
      } else {
        this.currentTimeSec += 0.25;
      }

      if (
        !this.currentTrack.isLiveStream &&
        this.currentTrack.durationSec > 0 &&
        this.currentTimeSec >= this.currentTrack.durationSec
      ) {
        this.currentTimeSec = this.currentTrack.durationSec;
        this.onTimeUpdateCb?.(this.currentTimeSec);
        this.pause();
        this.onEndedCb?.();
        return;
      }
      this.onTimeUpdateCb?.(this.currentTimeSec);
    }, 250);
  }

  private stopSourcesOnly() {
    if (this.synthIntervalId !== null) {
      window.clearInterval(this.synthIntervalId);
      this.synthIntervalId = null;
    }
    if (this.bufferSource) {
      try {
        this.bufferSource.onended = null;
        this.bufferSource.stop();
        this.bufferSource.disconnect();
      } catch {
        // ignore already stopped
      }
      this.bufferSource = null;
    }
    if (this.htmlAudio) {
      this.htmlAudio.onended = null;
      this.htmlAudio.pause();
    }
    if (this.remoteAudio) {
      this.remoteAudio.onended = null;
      this.remoteAudio.pause();
    }
  }

  private stopInternal() {
    this.isPlaying = false;
    this.stopSourcesOnly();
    if (this.progressIntervalId !== null) {
      window.clearInterval(this.progressIntervalId);
      this.progressIntervalId = null;
    }
  }

  public dispose() {
    this.stopInternal();
    if (this.ctx) {
      void this.ctx.close().catch(() => {});
      this.ctx = null;
    }
  }
}

export const audioEngine = new ApolloAudioEngine();
