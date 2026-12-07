import {
  ArrowDown,
  ArrowUp,
  Battery,
  BatteryCharging,
  Bluetooth,
  Headphones,
  RefreshCw,
  Smartphone,
  Usb,
} from 'lucide-react';
import { EQ_PRESETS, EqBands, EqPresetId } from '../services/audioEngine';
import { BatteryState, OutputDeviceType, OutputRoute, PowerMode } from '../types/audio';

interface HardwareRoutingPanelProps {
  routes: OutputRoute[];
  activeRoute: OutputRoute;
  detectedBrowserOutputs: string[];
  onToggleRouteConnected: (id: OutputDeviceType) => void;
  onReorderRoute: (id: OutputDeviceType, dir: 'up' | 'down') => void;
  onRefreshOutputs: () => void;
  battery: BatteryState;
  powerMode: PowerMode;
  hiFiActive: boolean;
  onChangePowerMode: (mode: PowerMode) => void;
  onSimulateBatteryLevel: (level: number) => void;
  onResetBatteryReal: () => void;
  eq: EqBands;
  onChangeEq: (eq: EqBands) => void;
}

function RouteIcon({ id }: { id: OutputDeviceType }) {
  switch (id) {
    case 'headphone_jack':
      return <Headphones className="w-4 h-4" />;
    case 'usb_c':
      return <Usb className="w-4 h-4" />;
    case 'bluetooth':
      return <Bluetooth className="w-4 h-4" />;
    case 'device_speaker':
    default:
      return <Smartphone className="w-4 h-4" />;
  }
}

export function HardwareRoutingPanel({
  routes,
  activeRoute,
  detectedBrowserOutputs,
  onToggleRouteConnected,
  onReorderRoute,
  onRefreshOutputs,
  battery,
  powerMode,
  hiFiActive,
  onChangePowerMode,
  onSimulateBatteryLevel,
  onResetBatteryReal,
  eq,
  onChangeEq,
}: HardwareRoutingPanelProps) {
  const sortedRoutes = [...routes].sort((a, b) => a.priority - b.priority);

  return (
    <div className="space-y-8">
      {/* Android Audio Output Priority Routing */}
      <section className="space-y-4">
        <div className="flex items-center justify-between gap-4">
          <div>
            <h3 className="text-base font-semibold text-zinc-100">
              Android Output Priority Stack
            </h3>
            <p className="text-xs text-zinc-400 mt-0.5">
              Active output: <span className="text-amber-400 font-medium">{activeRoute.label}</span>
              {' · '}
              <span className="font-mono tabular-nums">
                up to {(activeRoute.maxSampleRate / 1000).toFixed(1)}kHz
              </span>
            </p>
          </div>
          <button
            type="button"
            onClick={onRefreshOutputs}
            className="min-h-[44px] px-3 py-2 rounded-lg bg-white/6 hover:bg-white/12 text-xs font-medium text-zinc-200 inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Scan Outputs</span>
          </button>
        </div>

        <div className="divide-y divide-white/8 border-y border-white/8">
          {sortedRoutes.map((route, index) => {
            const isActive = route.id === activeRoute.id;
            return (
              <div
                key={route.id}
                className="py-3 flex items-center justify-between gap-3"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span className="font-mono text-xs tabular-nums text-zinc-500 w-4 shrink-0">
                    {route.priority}.
                  </span>
                  <div
                    className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${
                      isActive
                        ? 'bg-amber-500/15 text-amber-400'
                        : route.connected
                          ? 'bg-white/8 text-zinc-200'
                          : 'bg-white/4 text-zinc-500'
                    }`}
                  >
                    <RouteIcon id={route.id} />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span
                        className={`text-sm font-medium truncate ${
                          isActive ? 'text-amber-300' : 'text-zinc-100'
                        }`}
                      >
                        {route.label}
                      </span>
                      {isActive && (
                        <span className="text-[11px] font-mono text-amber-400 shrink-0">
                          · Active
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-zinc-400 truncate">
                      {route.sublabel} · {route.supportsBitPerfect ? 'Bit-Perfect DAC' : 'Standard'}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => onToggleRouteConnected(route.id)}
                    disabled={route.id === 'device_speaker'}
                    className={`min-h-[40px] px-3 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                      route.connected
                        ? 'bg-white/10 text-zinc-100 hover:bg-white/15'
                        : 'bg-white/4 text-zinc-400 hover:bg-white/8'
                    } disabled:opacity-60`}
                  >
                    {route.id === 'device_speaker'
                      ? 'Built-in'
                      : route.connected
                        ? 'Connected'
                        : 'Unplugged'}
                  </button>

                  <button
                    type="button"
                    aria-label={`Move ${route.label} up in priority`}
                    disabled={index === 0}
                    onClick={() => onReorderRoute(route.id, 'up')}
                    className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg bg-white/4 hover:bg-white/10 text-zinc-300 disabled:opacity-30 transition-colors"
                  >
                    <ArrowUp className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    aria-label={`Move ${route.label} down in priority`}
                    disabled={index === sortedRoutes.length - 1}
                    onClick={() => onReorderRoute(route.id, 'down')}
                    className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg bg-white/4 hover:bg-white/10 text-zinc-300 disabled:opacity-30 transition-colors"
                  >
                    <ArrowDown className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>

        {detectedBrowserOutputs.length > 0 && (
          <p className="text-xs text-zinc-400">
            Browser-detected sinks: {detectedBrowserOutputs.join(' · ')}
          </p>
        )}
      </section>

      {/* Adaptive Hi-Fi & Battery Governance */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold text-zinc-100">
              Adaptive Hi-Fi & Power Governance
            </h3>
            <p className="text-xs text-zinc-400 mt-0.5">
              Defaults to maximum device fidelity unless battery falls below 20% on battery power.
            </p>
          </div>
          <div className="flex items-center gap-2 text-xs font-mono tabular-nums text-zinc-200">
            {battery.charging ? (
              <BatteryCharging className="w-4 h-4 text-amber-400" />
            ) : (
              <Battery className="w-4 h-4 text-zinc-300" />
            )}
            <span>
              {battery.level}% {battery.charging ? 'Charging' : 'Battery'}
              {battery.simulatedOverride ? ' (Simulated)' : ''}
            </span>
          </div>
        </div>

        <div className="grid grid-cols-3 gap-1.5 p-1 bg-[#14161A] rounded-xl border border-white/8">
          {(
            [
              { id: 'auto', label: 'Auto (Battery)' },
              { id: 'hifi_forced', label: 'Always Hi-Fi' },
              { id: 'battery_saver', label: 'Battery Saver' },
            ] as const
          ).map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => onChangePowerMode(opt.id)}
              className={`min-h-[40px] px-3 py-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                powerMode === opt.id
                  ? 'bg-amber-500 text-zinc-950 font-semibold'
                  : 'text-zinc-300 hover:text-white'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <div className="rounded-xl bg-[#111317] border border-white/8 p-3.5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="text-zinc-300 font-medium">
              DSP Pipeline:{' '}
              <span className={hiFiActive ? 'text-amber-400' : 'text-zinc-300'}>
                {hiFiActive
                  ? 'Hi-Fi Bit-Perfect (24-bit / 96kHz · Full EQ & 60fps Spectrum)'
                  : 'Battery Saver (16-bit / 44.1kHz · Bypassed EQ & Throttled DSP)'}
              </span>
            </span>
          </div>

          <div className="flex items-center gap-3">
            <label htmlFor="battery-sim" className="text-xs text-zinc-400 whitespace-nowrap">
              Test Battery Level
            </label>
            <input
              id="battery-sim"
              type="range"
              min={5}
              max={100}
              value={battery.level}
              onChange={(e) => onSimulateBatteryLevel(Number(e.target.value))}
              className="apollo-range flex-1 accent-amber-500 bg-white/10 rounded-full h-1"
            />
            <span className="font-mono text-xs tabular-nums text-zinc-200 w-10 text-right">
              {battery.level}%
            </span>
            {battery.simulatedOverride && (
              <button
                type="button"
                onClick={onResetBatteryReal}
                className="text-xs text-amber-400 hover:underline whitespace-nowrap"
              >
                Reset
              </button>
            )}
          </div>
        </div>

        {/* 3-Band Parametric EQ + Presets */}
        <div className="space-y-3 pt-1">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-medium text-zinc-300">
              Hardware DSP Equalizer {hiFiActive ? '' : '(Bypassed in Battery Saver)'}
            </span>
            <div className="flex flex-wrap items-center gap-1.5">
              {(Object.keys(EQ_PRESETS) as EqPresetId[]).map((presetKey) => {
                const preset = EQ_PRESETS[presetKey];
                const isSelected =
                  eq.bass === preset.bands.bass &&
                  eq.mid === preset.bands.mid &&
                  eq.treble === preset.bands.treble;
                return (
                  <button
                    key={presetKey}
                    type="button"
                    disabled={!hiFiActive}
                    onClick={() => onChangeEq({ ...preset.bands })}
                    className={`min-h-[30px] px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors disabled:opacity-40 ${
                      isSelected
                        ? 'bg-amber-500 text-zinc-950 font-semibold'
                        : 'bg-white/6 hover:bg-white/12 text-zinc-300'
                    }`}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>
          </div>
          <div className="grid grid-cols-3 gap-4">
            {(
              [
                { key: 'bass', label: 'Bass 110Hz' },
                { key: 'mid', label: 'Mid 1kHz' },
                { key: 'treble', label: 'Treble 4.8kHz' },
              ] as const
            ).map((band) => (
              <div key={band.key} className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-zinc-400">{band.label}</span>
                  <span className="font-mono tabular-nums text-zinc-200">
                    {eq[band.key] > 0 ? `+${eq[band.key]}` : eq[band.key]} dB
                  </span>
                </div>
                <input
                  type="range"
                  min={-6}
                  max={6}
                  step={1}
                  disabled={!hiFiActive}
                  value={eq[band.key]}
                  onChange={(e) =>
                    onChangeEq({ ...eq, [band.key]: Number(e.target.value) })
                  }
                  className="apollo-range w-full bg-white/10 rounded-full h-1 disabled:opacity-40"
                />
              </div>
            ))}
          </div>
        </div>
      </section>
    </div>
  );
}
