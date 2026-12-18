import { registerPlugin } from '@capacitor/core';
import { isNativeAndroid } from './androidAutoBridge';

export interface DirectUsbCapability {
  supported: boolean;
  isAndroid14Plus: boolean;
  usbConnected: boolean;
  deviceLabel: string;
  reason: string;
}

export interface DirectUsbStartResult {
  active: boolean;
  fallbackRequired: boolean;
  sampleRate: number;
  bitDepth: number;
  deviceLabel: string;
  reason: string;
}

export interface DirectUsbProgressEvent {
  trackId: string;
  currentTimeSec: number;
  durationSec: number;
}

interface ApolloDirectUsbPluginInterface {
  getCapability(): Promise<DirectUsbCapability>;
  play(options: { trackId: string; startAtSec: number }): Promise<DirectUsbStartResult>;
  pause(): Promise<void>;
  resume(): Promise<void>;
  seek(options: { sec: number }): Promise<void>;
  stop(): Promise<void>;
  addListener(
    eventName: 'directUsbProgress',
    listenerFunc: (data: DirectUsbProgressEvent) => void
  ): Promise<{ remove: () => Promise<void> }>;
  addListener(
    eventName: 'directUsbEnded',
    listenerFunc: (data: { trackId: string }) => void
  ): Promise<{ remove: () => Promise<void> }>;
  addListener(
    eventName: 'directUsbError',
    listenerFunc: (data: { trackId: string; reason: string }) => void
  ): Promise<{ remove: () => Promise<void> }>;
}

const ApolloDirectUsb = registerPlugin<ApolloDirectUsbPluginInterface>('ApolloDirectUsb');

export async function getDirectUsbCapability(): Promise<DirectUsbCapability> {
  if (!isNativeAndroid()) {
    return {
      supported: false,
      isAndroid14Plus: false,
      usbConnected: false,
      deviceLabel: '',
      reason: 'Available only in the Android app on Android 14+',
    };
  }
  try {
    return await ApolloDirectUsb.getCapability();
  } catch {
    return {
      supported: false,
      isAndroid14Plus: false,
      usbConnected: false,
      deviceLabel: '',
      reason: 'Direct USB-C PCM plugin unavailable',
    };
  }
}

export async function startDirectUsbPcmPlayback(
  trackId: string,
  startAtSec = 0
): Promise<DirectUsbStartResult> {
  if (!isNativeAndroid()) {
    return {
      active: false,
      fallbackRequired: true,
      sampleRate: 0,
      bitDepth: 0,
      deviceLabel: '',
      reason: 'Web browser uses standard audio engine',
    };
  }
  try {
    return await ApolloDirectUsb.play({ trackId, startAtSec });
  } catch {
    return {
      active: false,
      fallbackRequired: true,
      sampleRate: 0,
      bitDepth: 0,
      deviceLabel: '',
      reason: 'Direct USB-C PCM start failed',
    };
  }
}

export async function pauseDirectUsbPcmPlayback(): Promise<void> {
  if (!isNativeAndroid()) return;
  try {
    await ApolloDirectUsb.pause();
  } catch {
    // ignore
  }
}

export async function resumeDirectUsbPcmPlayback(): Promise<void> {
  if (!isNativeAndroid()) return;
  try {
    await ApolloDirectUsb.resume();
  } catch {
    // ignore
  }
}

export async function seekDirectUsbPcmPlayback(sec: number): Promise<void> {
  if (!isNativeAndroid()) return;
  try {
    await ApolloDirectUsb.seek({ sec });
  } catch {
    // ignore
  }
}

export async function stopDirectUsbPcmPlayback(): Promise<void> {
  if (!isNativeAndroid()) return;
  try {
    await ApolloDirectUsb.stop();
  } catch {
    // ignore
  }
}

export async function subscribeDirectUsbEvents(callbacks: {
  onProgress: (ev: DirectUsbProgressEvent) => void;
  onEnded: (trackId: string) => void;
  onError: (trackId: string, reason: string) => void;
}): Promise<() => void> {
  if (!isNativeAndroid()) return () => {};

  const handles: Array<{ remove: () => Promise<void> }> = [];
  try {
    handles.push(
      await ApolloDirectUsb.addListener('directUsbProgress', callbacks.onProgress)
    );
    handles.push(
      await ApolloDirectUsb.addListener('directUsbEnded', (d) =>
        callbacks.onEnded(d.trackId)
      )
    );
    handles.push(
      await ApolloDirectUsb.addListener('directUsbError', (d) =>
        callbacks.onError(d.trackId, d.reason)
      )
    );
  } catch {
    // ignore when running on web
  }

  return () => {
    for (const h of handles) {
      void h.remove().catch(() => {});
    }
  };
}
