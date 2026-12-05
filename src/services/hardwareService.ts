import { BatteryState, OutputDeviceType, OutputRoute } from '../types/audio';

export function resolveActiveOutputRoute(routes: OutputRoute[]): OutputRoute {
  const sorted = [...routes].sort((a, b) => a.priority - b.priority);
  const connected = sorted.find((r) => r.connected);
  return connected ?? sorted[sorted.length - 1];
}

export async function probeBrowserAudioOutputs(
  currentRoutes: OutputRoute[]
): Promise<{ routes: OutputRoute[]; detectedLabels: string[] }> {
  if (
    typeof navigator === 'undefined' ||
    !navigator.mediaDevices ||
    typeof navigator.mediaDevices.enumerateDevices !== 'function'
  ) {
    return { routes: currentRoutes, detectedLabels: [] };
  }

  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    const audioOutputs = devices.filter((d) => d.kind === 'audiooutput');
    const detectedLabels = audioOutputs.map((d) => d.label).filter(Boolean);

    const updated = currentRoutes.map((route) => {
      const match = audioOutputs.find((d) => {
        const l = d.label.toLowerCase();
        if (route.id === 'headphone_jack') return l.includes('headphone') || l.includes('wired') || l.includes('analog');
        if (route.id === 'usb_c') return l.includes('usb') || l.includes('dac');
        if (route.id === 'bluetooth') return l.includes('bluetooth') || l.includes('airpods') || l.includes('buds') || l.includes('wireless');
        if (route.id === 'device_speaker') return l.includes('speaker') || d.deviceId === 'default';
        return false;
      });
      return match ? { ...route, sinkId: match.deviceId } : route;
    });

    return { routes: updated, detectedLabels };
  } catch {
    return { routes: currentRoutes, detectedLabels: [] };
  }
}

export async function subscribeBatteryStatus(
  onChange: (state: BatteryState) => void
): Promise<() => void> {
  const nav = navigator as unknown as {
    getBattery?: () => Promise<{
      level: number;
      charging: boolean;
      addEventListener: (type: string, fn: () => void) => void;
      removeEventListener: (type: string, fn: () => void) => void;
    }>;
  };

  if (typeof nav.getBattery !== 'function') {
    onChange({
      level: 86,
      charging: false,
      supported: false,
      simulatedOverride: false,
    });
    return () => {};
  }

  try {
    const battery = await nav.getBattery();
    const emit = () => {
      onChange({
        level: Math.round(battery.level * 100),
        charging: battery.charging,
        supported: true,
        simulatedOverride: false,
      });
    };
    emit();
    battery.addEventListener('levelchange', emit);
    battery.addEventListener('chargingchange', emit);
    return () => {
      battery.removeEventListener('levelchange', emit);
      battery.removeEventListener('chargingchange', emit);
    };
  } catch {
    onChange({
      level: 86,
      charging: false,
      supported: false,
      simulatedOverride: false,
    });
    return () => {};
  }
}

export function reorderRoutePriority(
  routes: OutputRoute[],
  id: OutputDeviceType,
  direction: 'up' | 'down'
): OutputRoute[] {
  const sorted = [...routes].sort((a, b) => a.priority - b.priority);
  const idx = sorted.findIndex((r) => r.id === id);
  if (idx === -1) return routes;

  const swapIdx = direction === 'up' ? idx - 1 : idx + 1;
  if (swapIdx < 0 || swapIdx >= sorted.length) return routes;

  const copy = [...sorted];
  const temp = copy[idx];
  copy[idx] = copy[swapIdx];
  copy[swapIdx] = temp;

  return copy.map((r, i) => ({ ...r, priority: i + 1 }));
}
