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
      if (route.id === 'device_speaker') {
        const spk = audioOutputs.find(
          (d) =>
            d.label.toLowerCase().includes('speaker') ||
            d.deviceId === 'default'
        );
        return {
          ...route,
          connected: true,
          sinkId: spk?.deviceId ?? 'default',
        };
      }

      const match = audioOutputs.find((d) => {
        const l = d.label.toLowerCase();
        if (route.id === 'headphone_jack') {
          return (
            l.includes('headphone') ||
            l.includes('wired') ||
            l.includes('analog') ||
            l.includes('line out')
          );
        }
        if (route.id === 'usb_c') {
          return l.includes('usb') || l.includes('dac') || l.includes('type-c');
        }
        if (route.id === 'bluetooth') {
          return (
            l.includes('bluetooth') ||
            l.includes('airpods') ||
            l.includes('buds') ||
            l.includes('wireless') ||
            l.includes('bt ')
          );
        }
        return false;
      });

      if (match) {
        return {
          ...route,
          connected: true,
          sinkId: match.deviceId,
          sublabel: match.label || route.sublabel,
        };
      }
      // Keep any user-bound custom sinkId if that device is still present
      if (
        route.sinkId &&
        route.sinkId !== 'default' &&
        audioOutputs.some((d) => d.deviceId === route.sinkId)
      ) {
        return { ...route, connected: true };
      }
      return {
        ...route,
        connected: false,
        sinkId: undefined,
      };
    });

    return { routes: updated, detectedLabels };
  } catch {
    return { routes: currentRoutes, detectedLabels: [] };
  }
}

export async function promptBrowserAudioOutput(
  preferredLabelHint?: string
): Promise<{ deviceId: string; label: string } | null> {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices) return null;
  const mediaDevicesAny = navigator.mediaDevices as unknown as {
    selectAudioOutput?: (opts?: { deviceId?: string }) => Promise<MediaDeviceInfo>;
  };
  if (typeof mediaDevicesAny.selectAudioOutput !== 'function') {
    return null;
  }
  try {
    const selected = await mediaDevicesAny.selectAudioOutput(
      preferredLabelHint ? { deviceId: preferredLabelHint } : undefined
    );
    if (selected?.deviceId) {
      return {
        deviceId: selected.deviceId,
        label: selected.label || 'Audio Output',
      };
    }
  } catch {
    // User cancelled or browser blocked prompt
  }
  return null;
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
